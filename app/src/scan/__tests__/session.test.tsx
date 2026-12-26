import { act, renderHook } from '@testing-library/react-native';
import * as fc from 'fast-check';
import type { ReactNode } from 'react';

import type { Answer, Diagnosis, PreparedPhoto } from '@/diagnosis/types';
import { CACHE, fakeFs } from '@/testing/fileSystemFake';

import { ScanSessionProvider, useScanSession } from '../session';

const wrapper = ({ children }: { children: ReactNode }) => (
  <ScanSessionProvider>{children}</ScanSessionProvider>
);

const shot = (name: string) => {
  const uri = `${CACHE}/Camera/${name}.jpg`;
  fakeFs.put(uri, { size: 3_000_000, width: 4032, height: 3024 });
  return uri;
};

const prepared = (scanId: string): PreparedPhoto => {
  const uri = `${CACHE}/scans/${scanId}.jpg`;
  fakeFs.put(uri, { size: 90_000, width: 800, height: 600 });
  return { uri, width: 800, height: 600, sizeBytes: 90_000 };
};

const diagnosis: Diagnosis = {
  diagnoserId: 'fake-v1',
  candidates: [
    { conditionId: 'underwatering', confidence: 0.45 },
    { conditionId: 'overwatering', confidence: 0.35 },
    { conditionId: 'low_light', confidence: 0.1 },
  ],
};

async function setup() {
  const hook = await renderHook(() => useScanSession(), { wrapper });
  return { ...hook, session: () => hook.result.current };
}

const firstVisit = { choice: 'wet', confirmedAt: '2026-12-26T08:00:00.000Z' };

async function setupRecovery() {
  const { session } = await setup();
  await act(async () => {
    session().setDiagnosis({
      diagnoserId: 'kindwise-v1',
      candidates: [{ conditionId: 'overwatering', confidence: 0.8 }],
    });
    session().answer('location', 'location_indoor_pot');
    session().finish();
  });
  const shown = session().state;
  await act(async () => session().confirmFirstVisit(shown.scanId, firstVisit));
  return { session, shown };
}

test('resubmitting answers with the same care context keeps the action and original timestamp', async () => {
  const { session, shown } = await setupRecovery();
  await act(async () => {
    session().answer('light', 'not_sure');
    session().finish();
  });
  expect(session().state.firstVisit).toMatchObject(firstVisit);
  expect(session().pendingVisitRef.current).toBe(shown.scanId);
});

test('changing the growing location clears the action and its save request', async () => {
  const { session } = await setupRecovery();
  await act(async () => {
    session().answer('location', 'location_ground');
    session().finish();
  });
  expect(session().state.firstVisit).toBeUndefined();
  expect(session().pendingVisitRef.current).toBeNull();
});

test.each([false, true])('feedback keeps the save request only while the diagnosis is eligible (%s)', async (rejected) => {
  const { session, shown } = await setupRecovery();
  await act(async () => session().setRejected(shown, rejected));
  if (rejected) {
    expect(session().state.firstVisit).toBeUndefined();
    expect(session().pendingVisitRef.current).toBeNull();
  } else {
    expect(session().state.firstVisit).toMatchObject(firstVisit);
    expect(session().pendingVisitRef.current).toBe(shown.scanId);
  }
});

test('a new scan is dated at the shutter, a retake dates again', async () => {
  jest.useFakeTimers({ now: new Date('2026-12-19T08:00:00.000Z') });
  try {
    const { session } = await setup();
    expect(session().state.scannedAt).toBeUndefined();
    await act(async () => session().startScan(shot('a')));
    expect(session().state.scannedAt).toBe('2026-12-19T08:00:00.000Z');
    jest.setSystemTime(new Date('2026-12-19T08:02:00.000Z'));
    await act(async () => session().startScan(shot('b')));
    expect(session().state.scannedAt).toBe('2026-12-19T08:02:00.000Z');
  } finally {
    jest.useRealTimers();
  }
});

test('starts empty', async () => {
  const { session } = await setup();
  expect(session().state).toMatchObject({
    sourceUri: null,
    photo: null,
    diagnosis: null,
    result: null,
    answers: {},
  });
});

test('a new photo starts a new scan with a new id', async () => {
  const { session } = await setup();
  await act(async () => session().startScan(shot('a')));
  const first = session().state.scanId;
  await act(async () => session().startScan(shot('b')));
  expect(session().state.scanId).not.toBe(first);
  expect(session().state.sourceUri).toBe(`${CACHE}/Camera/b.jpg`);
});

test('a new photo deletes the previous temp photo and source', async () => {
  const { session } = await setup();
  const first = shot('a');
  await act(async () => session().startScan(first));
  const firstPhoto = prepared(session().state.scanId);
  await act(async () => session().setPrepared(firstPhoto));
  await act(async () => session().startScan(shot('b')));
  expect(fakeFs.has(firstPhoto.uri)).toBe(false);
  expect(fakeFs.has(first)).toBe(false);
});

test('a new photo clears the diagnosis, answers and saved flags, even after a save', async () => {
  const { session } = await setup();
  await act(async () => session().startScan(shot('a')));
  await act(async () => {
    session().setPrepared(prepared(session().state.scanId));
    session().setDiagnosis(diagnosis);
    session().answer('watering', 'water_2_3_days');
    session().finish();
    session().markPhotoStored(session().state.scanId);
    session().markPersisted(session().state.scanId);
  });
  expect(session().state).toMatchObject({ persisted: true, photoStored: true });

  await act(async () => session().startScan(shot('b')));
  expect(session().state).toMatchObject({
    photo: null,
    diagnosis: null,
    result: null,
    answers: {},
    persisted: false,
    photoStored: false,
  });
});

// PR #51 review: a save can finish after the user took another photo.
test('a save that finishes after a retake changes nothing in the new scan', async () => {
  const { session } = await setup();
  await act(async () => session().startScan(shot('a')));
  await act(async () => {
    session().setDiagnosis(diagnosis);
    session().finish();
  });
  const sent = session().state;
  await act(async () => session().startScan(shot('b')));
  await act(async () => {
    session().setDiagnosis(diagnosis);
    session().finish();
  });
  const before = session().state;

  await act(async () => {
    session().setRejected(sent, true);
    session().markPhotoStored(sent.scanId);
    session().markPersisted(sent.scanId, 'ready');
  });
  expect(session().state).toEqual(before);
});

test('whatever order saves, edits and retakes land in, a verdict stays with its scan and problem', async () => {
  type Sent = { shown: ReturnType<typeof useScanSession>['state']; no: boolean };
  const step = fc.oneof(
    fc.record({ t: fc.constant('edit' as const), v: fc.constantFrom('water_2_3_days', 'water_2_weeks', 'not_sure') }),
    fc.record({ t: fc.constant('send' as const), no: fc.boolean() }),
    fc.record({ t: fc.constant('land' as const), pick: fc.nat(5) }),
    fc.record({ t: fc.constant('retake' as const) }),
  );
  let moved = 0;
  await fc.assert(
    fc.asyncProperty(fc.array(step, { maxLength: 15 }), async (steps) => {
      const { session, unmount } = await setup();
      const open = () =>
        act(async () => {
          session().startScan(shot('p'));
          session().setDiagnosis(diagnosis);
          session().finish();
        });
      await open();
      const sent: Sent[] = [];
      let rejected = new Set<string>();
      for (const s of steps) {
        if (s.t === 'edit') {
          await act(async () => {
            session().answer('watering', s.v as Answer);
            session().finish();
          });
        } else if (s.t === 'send') sent.push({ shown: session().state, no: s.no });
        else if (s.t === 'retake') {
          await open();
          rejected = new Set();
        } else if (sent.length > 0) {
          const [{ shown, no }] = sent.splice(s.pick % sent.length, 1);
          await act(async () => session().setRejected(shown, no));
          if (shown.scanId === session().state.scanId) {
            const id = shown.result!.candidates[0].conditionId!;
            if (id !== session().state.result!.candidates[0].conditionId) moved += 1;
            if (no) rejected.add(id);
            else rejected.delete(id);
          }
        }
        for (const list of [session().state.diagnosis!, session().state.result!]) {
          const marked = list.candidates.filter((c) => c.rejected).map((c) => c.conditionId!);
          expect(new Set(marked)).toEqual(rejected);
        }
      }
      await unmount();
    }),
    { numRuns: 1000 },
  );
  // The race this is about was reached. How often depends on the random seed: over 20 seeds it
  // was 16 to 42 times (mean 25), so "> 20" failed 1 run in 5. At least 5 still proves the race
  // and fails about once in 4 million runs.
  expect(moved).toBeGreaterThanOrEqual(5);
}, 120_000);

test('finish re-ranks the diagnosis with the answers', async () => {
  const { session } = await setup();
  await act(async () => session().startScan(shot('a')));
  await act(async () => {
    session().setDiagnosis(diagnosis);
    session().answer('watering', 'water_2_3_days');
    session().answer('light', 'not_sure');
    session().finish();
  });
  expect(session().state.answers).toEqual({ watering: 'water_2_3_days', light: 'not_sure' });
  expect(session().state.result?.candidates[0].conditionId).toBe('overwatering');
  expect(session().state.diagnosis).toEqual(diagnosis);
});

test('changing an answer and finishing again updates the result', async () => {
  const { session } = await setup();
  await act(async () => session().startScan(shot('a')));
  await act(async () => {
    session().setDiagnosis(diagnosis);
    session().answer('watering', 'water_2_3_days');
    session().finish();
  });
  await act(async () => {
    session().answer('watering', 'water_2_weeks');
    session().finish();
  });
  expect(session().state.result?.candidates[0].conditionId).toBe('underwatering');
});

test('closing the scan deletes the temp photo and the source', async () => {
  const { session, unmount } = await setup();
  const source = shot('a');
  await act(async () => session().startScan(source));
  const photo = prepared(session().state.scanId);
  await act(async () => session().setPrepared(photo));
  await unmount();
  expect(fakeFs.has(photo.uri)).toBe(false);
  expect(fakeFs.has(source)).toBe(false);
});

test('using the session outside the scan flow is a clear error', async () => {
  await expect(renderHook(() => useScanSession())).rejects.toThrow(/ScanSessionProvider/);
});

test('never deletes a source outside the app cache, such as a gallery original', async () => {
  const { session, unmount } = await setup();
  const original = 'file:///document/DCIM/mine.jpg';
  fakeFs.put(original, { size: 1, width: 10, height: 10 });
  await act(async () => session().startScan(original));
  await act(async () => session().startScan(shot('b')));
  await unmount();
  expect(fakeFs.has(original)).toBe(true);
});

// ---- kindwise-diagnosis: pending/ready scans and the Kindwise question ----

describe('Kindwise scans', () => {
  const kw: Diagnosis = {
    diagnoserId: 'kindwise-v1',
    candidates: [
      { conditionId: null, confidence: 0.4, disease: { id: 'wet', name: 'wet', commonNames: [], description: null } },
      { conditionId: null, confidence: 0.35, disease: { id: 'fungus', name: 'fungus', commonNames: [], description: null } },
    ],
    question: { text: 'Wet?', yes: { id: 'wet', name: 'wet' }, no: { id: 'fungus', name: 'fungus' } },
  };

  async function withDiscard() {
    const onDiscard = jest.fn();
    const hook = await renderHook(() => useScanSession(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <ScanSessionProvider onDiscard={onDiscard}>{children}</ScanSessionProvider>
      ),
    });
    return { ...hook, onDiscard, session: () => hook.result.current };
  }

  test('the Kindwise answer re-ranks before our answers; the result keeps the question', async () => {
    const { session } = await setup();
    await act(async () => session().setDiagnosis(kw));
    await act(async () => session().answerQuestion('no'));
    await act(async () => session().finish());
    expect(session().state.questionAnswer).toBe('no');
    expect(session().state.result?.candidates[0].disease?.id).toBe('fungus');
    expect(session().state.result?.question).toEqual(kw.question);
  });

  test('a new photo forgets the question answer', async () => {
    const { session } = await setup();
    await act(async () => session().answerQuestion('yes'));
    await act(async () => session().startScan(shot('a')));
    expect(session().state.questionAnswer).toBeUndefined();
  });

  test('closing keeps an unsaved scan, ready or pending', async () => {
    const ready = await withDiscard();
    await act(async () => ready.session().markPending(ready.session().state.scanId));
    await act(async () => ready.session().markReady());
    await ready.unmount();
    expect(ready.onDiscard).not.toHaveBeenCalled();

    const pending = await withDiscard();
    await act(async () => pending.session().markPending(pending.session().state.scanId));
    await pending.unmount();
    expect(pending.onDiscard).not.toHaveBeenCalled();
  });

  test('whatever happened in the scan, closing drops nothing and a retake drops no result', async () => {
    const photo = { uri: 'file:///document/photos/s9.jpg', width: 0, height: 0, sizeBytes: 0 };
    type Session = ReturnType<typeof useScanSession>;
    const steps: Record<string, (s: Session) => void> = {
      startScan: (s) => s.startScan(shot('p')),
      setDiagnosis: (s) => s.setDiagnosis(kw),
      finish: (s) => s.finish(),
      markPending: (s) => s.markPending(s.state.scanId),
      markReady: (s) => s.markReady(),
      markPersisted: (s) => s.markPersisted(s.state.scanId),
      discard: (s) => s.discard(),
      resumeReady: (s) => s.resume({ scanId: 's9', photo, diagnosis: kw }),
      resumePending: (s) => s.resume({ scanId: 's9', photo, diagnosis: null }),
    };
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(...Object.keys(steps)), { maxLength: 12 }),
        async (names) => {
          const { session, unmount, onDiscard } = await withDiscard();
          for (const name of names) {
            const hadResult = session().state.diagnosis !== null;
            const calls = onDiscard.mock.calls.length;
            await act(async () => steps[name](session()));
            // A retake never drops a result.
            if (name === 'startScan' && hadResult) expect(onDiscard.mock.calls.length).toBe(calls);
          }
          const before = onDiscard.mock.calls.length;
          await unmount();
          expect(onDiscard.mock.calls.length).toBe(before);
        },
      ),
      { numRuns: 300 },
    );
  }, 120_000);

  test('a saved scan is never discarded', async () => {
    const { session, unmount, onDiscard } = await withDiscard();
    await act(async () => session().markPending(session().state.scanId));
    await act(async () => session().markReady());
    await act(async () => session().markPersisted(session().state.scanId));
    await unmount();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  test('a retake keeps a scan that already has its result', async () => {
    const ready = await withDiscard();
    await act(async () => ready.session().markPending(ready.session().state.scanId));
    await act(async () => ready.session().markReady());
    await act(async () => ready.session().setDiagnosis(kw));
    await act(async () => ready.session().startScan(shot('b')));
    expect(ready.onDiscard).not.toHaveBeenCalled();

    // The result arrived but marking the row ready failed.
    const unmarked = await withDiscard();
    await act(async () => unmarked.session().markPending(unmarked.session().state.scanId));
    await act(async () => unmarked.session().setDiagnosis(kw));
    await act(async () => unmarked.session().startScan(shot('c')));
    expect(unmarked.onDiscard).not.toHaveBeenCalled();
  });

  test('a retake discards a scan still waiting for its result', async () => {
    const { session, onDiscard } = await withDiscard();
    await act(async () => session().markPending(session().state.scanId));
    const first = session().state.scanId;
    await act(async () => session().startScan(shot('b')));
    expect(onDiscard).toHaveBeenCalledWith(first);
    expect(session().state.stage).toBe('none');
  });

  test('discard on purpose (not a plant) runs once and forgets the stage', async () => {
    const { session, unmount, onDiscard } = await withDiscard();
    await act(async () => session().markPending(session().state.scanId));
    await act(async () => session().discard());
    await unmount();
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  test('a late markPending for a scan that was replaced leaves the new scan alone', async () => {
    const { session } = await setup();
    const old = session().state.scanId;
    await act(async () => session().startScan(shot('b')));
    await act(async () => session().markPending(old));
    expect(session().state).toMatchObject({ stage: 'none', photoStored: false, persisted: false });
  });

  test('pending marks the photo as stored and the row as written', async () => {
    const { session } = await setup();
    await act(async () => session().markPending(session().state.scanId));
    expect(session().state).toMatchObject({ stage: 'pending', photoStored: true, persisted: true });
  });

  test('resume loads a stored ready scan at its stage', async () => {
    const { session } = await setup();
    const photo = { uri: 'file:///document/photos/s9.jpg', width: 800, height: 600, sizeBytes: 0 };
    await act(async () => session().resume({ scanId: 's9', photo, diagnosis: kw }));
    expect(session().state).toMatchObject({
      scanId: 's9',
      photo,
      diagnosis: kw,
      stage: 'ready',
      photoStored: true,
      persisted: true,
      sourceUri: null,
    });
  });

  test('closing a scan opened from My Plants keeps it (review #5)', async () => {
    const { session, unmount, onDiscard } = await withDiscard();
    const photo = { uri: 'file:///document/photos/s9.jpg', width: 0, height: 0, sizeBytes: 0 };
    await act(async () => session().resume({ scanId: 's9', photo, diagnosis: kw }));
    await unmount();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  test('resume keeps when the stored scan was taken', async () => {
    const { session } = await setup();
    const photo = { uri: 'file:///document/photos/s9.jpg', width: 0, height: 0, sizeBytes: 0 };
    const scannedAt = '2026-12-07T09:00:00.000Z';
    await act(async () => session().resume({ scanId: 's9', photo, diagnosis: kw, scannedAt }));
    expect(session().state.scannedAt).toBe(scannedAt);
  });

  test('resume without a result is a pending scan to send again', async () => {
    const { session } = await setup();
    const photo = { uri: 'file:///document/photos/s9.jpg', width: 0, height: 0, sizeBytes: 0 };
    await act(async () => session().resume({ scanId: 's9', photo, diagnosis: null }));
    expect(session().state).toMatchObject({ scanId: 's9', diagnosis: null, stage: 'pending' });
  });
});
