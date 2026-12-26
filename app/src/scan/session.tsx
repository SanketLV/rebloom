import { randomUUID } from 'expo-crypto';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { isDemoDiagnoser, isUnsure } from '@/diagnosis/confidence';
import { isRejected, markVerdict } from '@/diagnosis/rejection';
import { applyAnswers, applyQuestionAnswer } from '@/diagnosis/rerank';
import type {
  Answer,
  Answers,
  Diagnosis,
  PreparedPhoto,
  QuestionAnswer,
  QuestionId,
} from '@/diagnosis/types';
import { deleteCachedPhoto } from '@/photos/photos';
import { careContext, type CareContext } from '@/plants/recovery';

// Where the scan's row stands (kindwise-diagnosis plan D5): none (nothing written), pending (sent,
// no result yet), ready (result here, not saved), done (saved as a plant).
export type ScanStage = 'none' | 'pending' | 'ready' | 'done';

// One scan, from the shutter to Save. Lives only while the scan modal is open.
export type ScanState = {
  scanId: string;
  // The full-size capture or picker copy, until it's prepared.
  sourceUri: string | null;
  // The resized temp photo in cache/scans/, or the stored copy for a resumed scan.
  photo: PreparedPhoto | null;
  // Straight from the diagnoser.
  diagnosis: Diagnosis | null;
  answers: Answers;
  // Kindwise's follow-up question, when it sent one.
  questionAnswer?: QuestionAnswer;
  // The diagnosis re-ranked by the answers.
  result: Diagnosis | null;
  // The scan row exists in the database.
  persisted: boolean;
  // The photo has been copied to document/photos/.
  photoStored: boolean;
  stage: ScanStage;
  // The user answered "No" to "Was this right?". Only the treatment plan reads it.
  rejected?: boolean;
  // When the photo was taken (UTC ISO), so the treatment plan can say which scan it is from.
  scannedAt?: string;
  firstVisit?: ConfirmedRecoveryAction & { context: FirstVisitContext };
};

export type ConfirmedRecoveryAction = { choice: string; confirmedAt: string };
type FirstVisitContext = CareContext & { diseaseId: string | null };

export type ScanSession = {
  state: ScanState;
  // One request for the Result screen's save sheet, consumed when it regains focus.
  pendingVisitRef: { current: string | null };
  confirmFirstVisit(scanId: string, visit: ConfirmedRecoveryAction): void;
  startScan(sourceUri: string): void;
  setPrepared(photo: PreparedPhoto): void;
  setDiagnosis(diagnosis: Diagnosis): void;
  answer(question: QuestionId, answer: Answer): void;
  answerQuestion(answer: QuestionAnswer): void;
  finish(): void;
  // Puts earlier answers back (an edit the user backed out of).
  restoreAnswers(answers: Answers, questionAnswer?: QuestionAnswer): void;
  // What a finished save changed. These, and markPending, are only for the scan that was saved: a
  // late call for a scan the user already replaced changes nothing.
  markPhotoStored(scanId: string): void;
  // 'ready': the scan is stored but is not a plant yet (feedback).
  markPersisted(scanId: string, stage?: 'ready' | 'done'): void;
  // `shown`: the state the user answered about. Its top problem gets the verdict, even if the
  // answers have moved another one to the top since.
  setRejected(shown: ScanState, rejected: boolean): void;
  // The stored photo and pending row exist (written before the photo is sent).
  markPending(scanId: string): void;
  markReady(): void;
  // Drops this scan's row now (e.g. not a plant).
  discard(): void;
  // Opens a scan stored earlier from My Plants: with its result ("Diagnosis ready"), or without one
  // to send it again ("Try again").
  resume(scan: {
    scanId: string;
    photo: PreparedPhoto;
    diagnosis: Diagnosis | null;
    answers?: Answers;
    questionAnswer?: QuestionAnswer;
    rejected?: boolean;
    scannedAt?: string;
  }): void;
};

function rerank(diagnosis: Diagnosis, answers: Answers, questionAnswer?: QuestionAnswer): Diagnosis {
  return applyAnswers(applyQuestionAnswer(diagnosis, questionAnswer), answers);
}

function firstVisitContext(state: ScanState): FirstVisitContext | null {
  const { result, diagnosis, answers } = state;
  const top = result?.candidates[0];
  if (!result || !top) return null;
  const context = careContext(
    top,
    answers.location,
    isUnsure(result, diagnosis),
    isDemoDiagnoser(result.diagnoserId),
    isRejected(result.candidates, state.rejected ?? false),
  );
  return context && { ...context, diseaseId: top.disease?.id ?? null };
}

function reconcileFirstVisit(state: ScanState): ScanState {
  const previous = state.firstVisit?.context;
  if (!previous) return state;
  const current = firstVisitContext(state);
  // An answer edit can change the guidance behind the same choice ID.
  if (
    current &&
    current.topic === previous.topic &&
    current.setting === previous.setting &&
    current.unsure === previous.unsure &&
    current.diseaseId === previous.diseaseId
  ) return state;
  return { ...state, firstVisit: undefined };
}

const emptyScan = (): ScanState => ({
  scanId: randomUUID(),
  sourceUri: null,
  photo: null,
  diagnosis: null,
  answers: {},
  result: null,
  persisted: false,
  photoStored: false,
  stage: 'none',
});

// Temp files belong to the session: whatever it drops, it deletes. Only
// app-cache files, never a user's own photo or a stored one.
function deleteTempFiles(state: ScanState) {
  if (state.photo) deleteCachedPhoto(state.photo.uri);
  if (state.sourceUri) deleteCachedPhoto(state.sourceUri);
}

const SessionContext = createContext<ScanSession | null>(null);

type Props = {
  children: ReactNode;
  // Removes a replaced or not-a-plant scan's row and stored photo (the layout does it with the database).
  onDiscard?: (scanId: string) => void;
  // Stores the answers of a result nobody saved yet.
  onAnswered?: (scanId: string, answers: Answers, questionAnswer: QuestionAnswer | null) => void;
};

export function ScanSessionProvider({ children, onDiscard, onAnswered }: Props) {
  const [state, setState] = useState(emptyScan);
  const pendingVisitRef = useRef<ScanSession['pendingVisitRef']['current']>(null);
  // The latest state for event handlers and cleanup, which can run before a re-render.
  const latest = useRef<ScanState>(null);
  const discardRef = useRef(onDiscard);
  useEffect(() => {
    discardRef.current = onDiscard;
  });

  const update = (change: (current: ScanState) => ScanState) => {
    const next = change(latest.current ?? state);
    if (!next.firstVisit) pendingVisitRef.current = null;
    latest.current = next;
    setState(next);
  };

  // Closing the scan keeps its row, saved or not: the scan was counted, so My Plants shows it
  // ("Diagnosis ready" or still finishing) until the user saves or removes it.
  useEffect(
    () => () => {
      const last = latest.current;
      if (!last) return;
      deleteTempFiles(last);
    },
    [],
  );

  const session: ScanSession = {
    state,
    pendingVisitRef,
    confirmFirstVisit(scanId, visit) {
      update((current) => {
        if (current.scanId !== scanId) return current;
        const context = firstVisitContext(current);
        if (!context) return current;
        pendingVisitRef.current = scanId;
        return { ...current, firstVisit: { ...visit, context } };
      });
    },
    startScan(sourceUri) {
      update((current) => {
        deleteTempFiles(current);
        // A retake abandons a scan still waiting for its result. One that has its result stays.
        if (current.stage === 'pending' && !current.diagnosis) {
          discardRef.current?.(current.scanId);
        }
        return { ...emptyScan(), sourceUri, scannedAt: new Date().toISOString() };
      });
    },
    setPrepared(photo) {
      update((current) => ({ ...current, photo }));
    },
    setDiagnosis(diagnosis) {
      update((current) => ({ ...current, diagnosis }));
    },
    answer(question, answer) {
      update((current) => ({ ...current, answers: { ...current.answers, [question]: answer } }));
    },
    answerQuestion(questionAnswer) {
      update((current) => ({ ...current, questionAnswer }));
    },
    finish() {
      update((current) => {
        if (!current.diagnosis) return current;
        // Whatever the stage: a save still running may be making the row (no row, nothing stored).
        onAnswered?.(current.scanId, current.answers, current.questionAnswer ?? null);
        return reconcileFirstVisit({
          ...current,
          result: rerank(current.diagnosis, current.answers, current.questionAnswer),
        });
      });
    },
    restoreAnswers(answers, questionAnswer) {
      update((current) => ({ ...current, answers, questionAnswer }));
    },
    markPhotoStored(scanId) {
      update((current) => (current.scanId === scanId ? { ...current, photoStored: true } : current));
    },
    setRejected(shown, rejected) {
      update((current) => {
        const { diagnosis, result } = current;
        if (current.scanId !== shown.scanId || !shown.result || !diagnosis || !result) return current;
        return reconcileFirstVisit({
          ...current,
          rejected,
          diagnosis: markVerdict(diagnosis, shown.result, rejected),
          result: markVerdict(result, shown.result, rejected),
        });
      });
    },
    markPersisted(scanId, stage = 'done') {
      update((current) =>
        current.scanId === scanId ? { ...current, persisted: true, stage } : current,
      );
    },
    markPending(scanId) {
      update((current) =>
        current.scanId === scanId
          ? { ...current, persisted: true, photoStored: true, stage: 'pending' }
          : current,
      );
    },
    markReady() {
      update((current) => (current.stage === 'pending' ? { ...current, stage: 'ready' } : current));
    },
    discard() {
      update((current) => {
        if (current.stage === 'pending' || current.stage === 'ready') {
          discardRef.current?.(current.scanId);
        }
        return { ...current, stage: 'none', persisted: false, photoStored: false, firstVisit: undefined };
      });
    },
    resume({ scanId, photo, diagnosis, answers = {}, questionAnswer, rejected, scannedAt }) {
      // Answered before: the result is ready to show.
      const answered = Object.keys(answers).length > 0 || questionAnswer !== undefined;
      update((current) => {
        deleteTempFiles(current);
        return {
          ...emptyScan(),
          scanId,
          photo,
          diagnosis,
          answers,
          questionAnswer,
          rejected,
          scannedAt,
          result: diagnosis && answered ? rerank(diagnosis, answers, questionAnswer) : null,
          persisted: true,
          photoStored: true,
          stage: diagnosis ? 'ready' : 'pending',
        };
      });
    },
  };

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useScanSession(): ScanSession {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useScanSession must be used inside <ScanSessionProvider>');
  return session;
}
