import { randomUUID } from 'expo-crypto';

import { confirmDiagnose } from '@/backend/diagnose';
import { ensureScanSession } from '@/backend/session';
import { copyVerdicts, markVerdict } from '@/diagnosis/rejection';
import type { Answers, Diagnosis, PreparedPhoto, QuestionAnswer } from '@/diagnosis/types';
import { deleteStoredPhoto, persistPhoto } from '@/photos/photos';
import { validateName, validateRoom } from '@/plants/validation';
import type { Db } from '@/storage/db';
import { insertPlant, plantOfScan, saveVisit, updatePlant } from '@/storage/plantsRepo';
import {
  discardScan,
  getScan,
  insertPendingScan,
  markReady,
  persistScan,
  replaceFeedback,
  saveAnswers,
  type ScanInput,
  type UserGuess,
  type Verdict,
} from '@/storage/scansRepo';

import type { ConfirmedRecoveryAction, ScanState } from './session';

type Options = { now?: () => string; newId?: () => string };
type Saved = { photoStored: true; persisted: true };

const isoNow = () => new Date().toISOString();

// App-wide promise queue: serializes saves so concurrent attempts (e.g. feedback
// in flight while saving to My Plants, or across different scans) run one at a
// time and cannot collide with "cannot start a transaction within a transaction".
let saveQueue: Promise<unknown> = Promise.resolve();

function serializeSave<T>(op: () => Promise<T>): Promise<T> {
  const next = saveQueue.catch(() => {}).then(op);
  saveQueue = next;
  return next;
}

// A standalone check-in must commit outside any unrelated scan transaction.
export function savePlantVisit(...args: Parameters<typeof saveVisit>): ReturnType<typeof saveVisit> {
  return serializeSave(() => saveVisit(...args));
}

// Checked before anything is copied or written.
type SavableState = ScanState & {
  photo: NonNullable<ScanState['photo']>;
  diagnosis: NonNullable<ScanState['diagnosis']>;
  result: NonNullable<ScanState['result']>;
};

function assertSavable(state: ScanState): asserts state is SavableState {
  if (!state.photo) throw new Error('Scan has no photo to save');
  if (!state.diagnosis || !state.result) throw new Error('Scan has no diagnosis to save');
}

function scanInput(state: ScanState, photoPath: string, plantId: string | null): ScanInput {
  assertSavable(state);
  return {
    id: state.scanId,
    plantId,
    photoPath,
    diagnoserId: state.diagnosis.diagnoserId,
    modelResult: state.diagnosis.candidates,
    answers: state.answers,
    finalResult: state.result.candidates,
    species: state.diagnosis.species,
    treatment: state.diagnosis.treatment,
    kindwiseQuestion: state.diagnosis.question,
    questionAnswer: state.questionAnswer ?? null,
  };
}

// `state` was taken when the user tapped; a verdict saved since is only in the database. Call it in
// the save queue, or that verdict would be overwritten.
async function withStoredVerdicts(db: Db, state: SavableState): Promise<SavableState> {
  const stored = (await getScan(db, state.scanId))?.diagnosis;
  if (!stored) return state;
  return {
    ...state,
    diagnosis: copyVerdicts(state.diagnosis, stored),
    result: copyVerdicts(state.result, stored),
  };
}

// Copies the photo, then runs `write` in one transaction. If the write fails,
// the copy is removed only when this call made it and no stored scan points
// at it yet; a photo an earlier save stored is never deleted.
async function withStoredPhoto(
  db: Db,
  state: ScanState,
  write: (photoPath: string) => Promise<void>,
): Promise<void> {
  assertSavable(state);
  const { path, created } = await persistPhoto(state.photo.uri, state.scanId);
  try {
    await db.withTransactionAsync(() => write(path));
  } catch (error) {
    if (created && !state.persisted) {
      try {
        const referenced = await db.getFirstAsync<{ id: string }>(
          'SELECT id FROM scans WHERE photo_path = ? LIMIT 1',
          [path],
        );
        if (!referenced) {
          deleteStoredPhoto(path);
        }
      } catch {
        // If the DB check fails, leave the photo for sweepOrphanPhotos to decide.
      }
    }
    throw error;
  }
}

// One plant per scan: saving it again (reopened while the first save was running) renames that plant.
export async function saveAsPlant(
  db: Db,
  state: ScanState,
  input: { name: string; room: string | null },
  { now = isoNow, newId = randomUUID, firstVisit }: Options & { firstVisit?: ConfirmedRecoveryAction } = {},
): Promise<Saved & { plantId: string }> {
  const name = validateName(input.name);
  if (!name.ok) throw new Error(`Invalid plant name: ${name.reason}`);
  // No room, or a blank one, is stored as none.
  const room = input.room?.trim() ? validateRoom(input.room) : null;
  if (room && !room.ok) throw new Error(`Invalid room: ${room.reason}`);
  assertSavable(state);

  return serializeSave(async () => {
    const existing = await plantOfScan(db, state.scanId);
    const plantId = existing ?? newId();
    const at = now();
    const current = await withStoredVerdicts(db, state);
    await withStoredPhoto(db, current, async (photoPath) => {
      const plant = { id: plantId, name: name.value, room: room?.value ?? null };
      await (existing ? updatePlant : insertPlant)(db, plant, at);
      await persistScan(db, scanInput(current, photoPath, plantId), at);
      if (firstVisit) {
        await saveVisit(db, plantId, current.scanId, null, firstVisit.choice, firstVisit.confirmedAt, at);
      }
    });
    return { plantId, photoStored: true, persisted: true };
  });
}

export async function saveFeedback(
  db: Db,
  state: ScanState,
  feedback: { verdict: Verdict; userGuess: UserGuess | null },
  { now = isoNow, newId = randomUUID }: Options = {},
): Promise<Saved> {
  assertSavable(state);
  return serializeSave(async () => {
    const at = now();
    const current = await withStoredVerdicts(db, state);
    await withStoredPhoto(db, current, async (photoPath) => {
      const no = feedback.verdict === 'no';
      const marked = {
        ...current,
        diagnosis: markVerdict(current.diagnosis, current.result, no),
        result: markVerdict(current.result, current.result, no),
      };
      await persistScan(db, scanInput(marked, photoPath, null), at);
      await replaceFeedback(
        db,
        {
          id: newId(),
          scanId: state.scanId,
          verdict: feedback.verdict,
          userGuess: feedback.verdict === 'no' ? feedback.userGuess : null,
        },
        at,
      );
    });
    return { photoStored: true, persisted: true };
  });
}

// Stores the answers of a result nobody saved as a plant yet; does nothing without a row. Queued, so
// a save that began before the edit can't put the older answers back.
export function storeAnswers(
  db: Db,
  scanId: string,
  answers: Answers,
  questionAnswer: QuestionAnswer | null,
  { now = isoNow }: Options = {},
): Promise<void> {
  return serializeSave(() => saveAnswers(db, scanId, answers, questionAnswer, now()));
}

// ---- Kindwise scans (plan D5): the row and photo exist before the photo is sent ----

// Stores the photo and a pending row, so a killed app can still finish the scan. A repeat (Try
// again) keeps the one row. If the row can't be written, the copy this call made is removed.
export async function beginPendingScan(
  db: Db,
  scanId: string,
  diagnoserId: string,
  photo: PreparedPhoto,
  { now = isoNow }: Options = {},
): Promise<void> {
  // The account the photo goes out with: made now, so the row can name it (review #2).
  const session = await ensureScanSession();
  const ownerId = session.ok ? session.value.id : null;
  return serializeSave(async () => {
    const { path, created } = await persistPhoto(photo.uri, scanId);
    try {
      await insertPendingScan(db, { id: scanId, photoPath: path, diagnoserId, ownerId }, now());
    } catch (error) {
      if (created) deleteStoredPhoto(path);
      throw error;
    }
  });
}

// Names the account a pending scan is sent with, when it has none yet (it was stored offline,
// before any session existed). Never replaces an owner. Without `ownerId`, the scan session's.
export async function claimPendingScan(db: Db, scanId: string, ownerId?: string): Promise<void> {
  let owner = ownerId ?? null;
  if (!owner) {
    const session = await ensureScanSession();
    owner = session.ok ? session.value.id : null;
  }
  if (!owner) return;
  await serializeSave(() =>
    db.runAsync('UPDATE scans SET owner_id = ? WHERE id = ? AND owner_id IS NULL', [owner, scanId]),
  );
}

// The result arrived: store it, then let the server delete its copy (plan D1). Not confirmed if
// the write fails, so the result can still be fetched again.
export async function markScanReady(
  db: Db,
  scanId: string,
  diagnosis: Diagnosis,
  { now = isoNow }: Options = {},
): Promise<void> {
  await serializeSave(() => markReady(db, scanId, diagnosis, now()));
  void confirmDiagnose(scanId);
}

// The user removed an unfinished scan from My Plants: gone here, and the server's copy too.
export async function removeUnfinishedScan(db: Db, scanId: string): Promise<void> {
  await discardUnsavedScan(db, scanId);
  void confirmDiagnose(scanId);
}

// Removes a scan nobody saved, and its stored photo. Never touches a saved scan.
export async function discardUnsavedScan(
  db: Db,
  scanId: string,
  { now = isoNow }: Options = {},
): Promise<void> {
  const path = await serializeSave(() => discardScan(db, scanId, now()));
  if (path) deleteStoredPhoto(path);
}
