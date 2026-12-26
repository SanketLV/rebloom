import { isDemoDiagnoser } from '@/diagnosis/confidence';
import { treatmentFrom } from '@/diagnosis/kindwiseMap';
import { isRejected } from '@/diagnosis/rejection';
import type { Answer, Candidate, Treatment } from '@/diagnosis/types';
import { careContext, nextVisit, recordVisit } from '@/plants/recovery';

import type { Db } from './db';
import { serializeSave } from './saveQueue';
import { answersFrom, parseCandidates, parseJson, type ScanStatus } from './scansRepo';

// The newest scan of plant `p` that hasn't been removed.
const LATEST_SCAN = `SELECT id FROM scans
  WHERE plant_id = p.id AND deleted_at IS NULL
  ORDER BY created_at DESC, id DESC
  LIMIT 1`;

export type PlantInput = { id: string; name: string; room: string | null };

// One row of the My Plants list: the plant plus its latest scan.
export type PlantSummary = {
  id: string;
  name: string;
  room: string | null;
  createdAt: string;
  photoPath: string | null;
  // The latest scan's top result.
  candidate: Candidate | null;
  diagnoserId: string | null;
};

// Call inside a transaction together with the plant's scan.
export async function insertPlant(db: Db, plant: PlantInput, now: string): Promise<void> {
  await db.runAsync(
    'INSERT INTO plants (id, name, room, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    [plant.id, plant.name, plant.room, now, now],
  );
}

// The plant and journal state for this exact scan, which may no longer be its latest scan.
export async function plantOfScan(
  db: Db,
  scanId: string,
): Promise<{ id: string; hasRecovery: boolean } | null> {
  const row = await db.getFirstAsync<{ id: string; has_recovery: number }>(
    `SELECT p.id, s.recovery IS NOT NULL AS has_recovery
     FROM scans s JOIN plants p ON p.id = s.plant_id
     WHERE s.id = ? AND s.deleted_at IS NULL AND p.deleted_at IS NULL`,
    [scanId],
  );
  return row ? { id: row.id, hasRecovery: row.has_recovery === 1 } : null;
}

export async function updatePlant(db: Db, plant: PlantInput, now: string): Promise<void> {
  await db.runAsync('UPDATE plants SET name = ?, room = ?, updated_at = ? WHERE id = ?', [
    plant.name,
    plant.room,
    now,
    plant.id,
  ]);
}

type Row = {
  id: string;
  name: string;
  room: string | null;
  created_at: string;
  photo_path: string | null;
  final_result: string | null;
  diagnoser_id: string | null;
};

export async function listPlants(db: Db): Promise<PlantSummary[]> {
  const rows = await db.getAllAsync<Row>(
    `SELECT p.id, p.name, p.room, p.created_at, s.photo_path, s.final_result, s.diagnoser_id
     FROM plants p
     LEFT JOIN scans s ON s.id = (${LATEST_SCAN})
     WHERE p.deleted_at IS NULL
     ORDER BY p.created_at DESC, p.id DESC`,
    [],
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    room: row.room,
    createdAt: row.created_at,
    photoPath: row.photo_path,
    candidate: row.final_result ? (parseCandidates(row.final_result)[0] ?? null) : null,
    diagnoserId: row.diagnoser_id,
  }));
}

// What the treatment plan of a saved plant is built from.
export type PlantPlan = {
  scanId: string;
  recovery: string | null;
  name: string;
  photoPath: string;
  scannedAt: string;
  diagnoserId: string;
  candidate: Candidate;
  treatment: Record<string, Treatment>;
  unsure: boolean;
  // The user said "No" to the problem on top.
  rejected: boolean;
  // "Where is it growing?"; undefined on scans saved before it was asked.
  location?: Answer;
};

// Null when there is nothing to show: unknown or removed plant, no scan, or an unreadable result.
export async function getPlantPlan(db: Db, id: string): Promise<PlantPlan | null> {
  const row = await db.getFirstAsync<{
    scan_id: string;
    recovery: string | null;
    name: string;
    photo_path: string;
    created_at: string;
    diagnoser_id: string;
    final_result: string;
    treatment: string | null;
    low_confidence: number;
    verdict: string | null;
    answers: string | null;
  }>(
    `SELECT p.name, s.id AS scan_id, s.recovery, s.photo_path, s.created_at, s.diagnoser_id, s.final_result, s.treatment,
       s.low_confidence, f.verdict, s.answers
     FROM plants p
     JOIN scans s ON s.id = (${LATEST_SCAN})
     LEFT JOIN scan_feedback f ON f.scan_id = s.id AND f.deleted_at IS NULL
     WHERE p.id = ? AND p.deleted_at IS NULL`,
    [id],
  );
  const candidates = row ? parseCandidates(row.final_result) : [];
  const candidate = candidates[0];
  if (!row || !candidate) return null;
  return {
    scanId: row.scan_id,
    recovery: row.recovery,
    name: row.name,
    photoPath: row.photo_path,
    scannedAt: row.created_at,
    diagnoserId: row.diagnoser_id,
    candidate,
    treatment: treatmentFrom(parseJson(row.treatment)),
    // Anything but a clear "no" counts as unsure.
    unsure: row.low_confidence !== 0,
    rejected: isRejected(candidates, row.verdict === 'no'),
    location: answersFrom(parseJson(row.answers)).location,
  };
}

export async function saveVisit(
  db: Db,
  plantId: string,
  scanId: string,
  previous: string | null,
  choice: string,
  at: string,
  updatedAt = at,
): Promise<string> {
  const plan = await getPlantPlan(db, plantId);
  if (!plan || plan.scanId !== scanId || plan.recovery !== previous) throw new Error('Stale plan');
  const ctx = careContext(
    plan.candidate,
    plan.location,
    plan.unsure,
    isDemoDiagnoser(plan.diagnoserId),
    plan.rejected,
  );
  if (!ctx) throw new Error('Ineligible plan');
  const recovery = recordVisit(ctx, previous, choice, at);
  // A late write from a previous screen must never replace someone else's check-in.
  const result = await db.runAsync(
    `UPDATE scans SET recovery = ?, updated_at = ?
     WHERE id = ? AND plant_id = ? AND deleted_at IS NULL AND recovery IS ?
     AND id = (SELECT (${LATEST_SCAN}) FROM plants p WHERE p.id = ? AND p.deleted_at IS NULL)`,
    [recovery, updatedAt, scanId, plantId, previous, plantId],
  );
  if (result.changes !== 1) throw new Error('Stale check-in');
  return recovery;
}

// Standalone check-ins share the queue with scan saves and removals.
export function savePlantVisit(...args: Parameters<typeof saveVisit>): ReturnType<typeof saveVisit> {
  return serializeSave(() => saveVisit(...args));
}

type CheckPlant = {
  id: string;
  name: string;
  photoPath: string;
};

export type ScheduledCheck = CheckPlant & { dueAt: string; watch: string };
export type UnreadableCheck = CheckPlant & { dueAt: null };

export async function scheduledChecks(db: Db, now: string): Promise<(ScheduledCheck | UnreadableCheck)[]> {
  const rows = await db.getAllAsync<{
    id: string;
    name: string;
    photo_path: string;
    final_result: string;
    answers: string;
    low_confidence: number;
    diagnoser_id: string;
    recovery: string;
    verdict: string | null;
  }>(
    `SELECT p.id, p.name, s.photo_path, s.final_result, s.answers, s.low_confidence,
      s.diagnoser_id, s.recovery, f.verdict FROM plants p
     JOIN scans s ON s.id = (${LATEST_SCAN})
     LEFT JOIN scan_feedback f ON f.scan_id = s.id AND f.deleted_at IS NULL
     WHERE p.deleted_at IS NULL AND s.recovery IS NOT NULL`,
    [],
  );
  return rows
    .flatMap<ScheduledCheck | UnreadableCheck>((row) => {
      const candidates = parseCandidates(row.final_result);
      const plant = { id: row.id, name: row.name, photoPath: row.photo_path };
      if (!candidates.length) return [{ ...plant, dueAt: null }];
      const ctx = careContext(
        candidates[0],
        answersFrom(parseJson(row.answers)).location,
        row.low_confidence !== 0,
        isDemoDiagnoser(row.diagnoser_id),
        isRejected(candidates, row.verdict === 'no'),
      );
      if (!ctx) return [];
      const visit = nextVisit(ctx, row.recovery, now);
      if (!visit) return [{ ...plant, dueAt: null }];
      return visit.dueAt
        ? [
            {
              ...plant,
              dueAt: visit.dueAt,
              watch: visit.hint,
            },
          ]
        : [];
    })
    .sort((a, b) => (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999'));
}

// Rooms already used, for the Save sheet's chips.
export async function listRooms(db: Db): Promise<string[]> {
  const rows = await db.getAllAsync<{ room: string }>(
    'SELECT DISTINCT room FROM plants WHERE deleted_at IS NULL AND room IS NOT NULL ORDER BY room',
    [],
  );
  return rows.map((r) => r.room);
}

export type UnfinishedScan = {
  id: string;
  photoPath: string;
  status: Exclude<ScanStatus, 'done'>;
  createdAt: string;
  ownerId: string | null;
};

// Scans sent but not saved as a plant: still waiting for a result, or with a result to look at.
export async function listUnfinishedScans(db: Db): Promise<UnfinishedScan[]> {
  const rows = await db.getAllAsync<{
    id: string;
    photo_path: string;
    status: 'pending' | 'ready';
    created_at: string;
    owner_id: string | null;
  }>(
    `SELECT id, photo_path, status, created_at, owner_id FROM scans
     WHERE deleted_at IS NULL AND plant_id IS NULL AND status IN ('pending', 'ready')
     ORDER BY created_at DESC, id DESC`,
    [],
  );
  return rows.map((r) => ({
    id: r.id,
    photoPath: r.photo_path,
    status: r.status,
    createdAt: r.created_at,
    ownerId: r.owner_id,
  }));
}
