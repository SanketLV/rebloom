import * as fc from 'fast-check';

import { createTestDb } from '@/testing/sqljs';

import { migrate, MIGRATIONS, SCHEMA_VERSION } from '../migrations';

const tables = async (db: Awaited<ReturnType<typeof createTestDb>>) =>
  (
    await db.getAllAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      [],
    )
  ).map((r) => r.name);

const columns = async (db: Awaited<ReturnType<typeof createTestDb>>, table: string) =>
  db.getAllAsync<{ name: string; type: string; notnull: number; pk: number }>(
    `SELECT name, type, "notnull", pk FROM pragma_table_info(?)`,
    [table],
  );

test('creates plants, scans and scan_feedback and sets user_version', async () => {
  const db = await createTestDb();
  await migrate(db);
  expect(await tables(db)).toEqual(['plants', 'scan_feedback', 'scans']);
  expect(await db.getFirstAsync('PRAGMA user_version', [])).toEqual({
    user_version: SCHEMA_VERSION,
  });
  expect(SCHEMA_VERSION).toBe(4);
});

test('every table has a TEXT id primary key, timestamps and a soft-delete column', async () => {
  const db = await createTestDb();
  await migrate(db);
  for (const table of ['plants', 'scans', 'scan_feedback']) {
    const cols = await columns(db, table);
    const byName = Object.fromEntries(cols.map((c) => [c.name, c]));
    expect(byName.id).toMatchObject({ type: 'TEXT', pk: 1, notnull: 1 });
    expect(byName.created_at).toMatchObject({ type: 'TEXT', notnull: 1 });
    expect(byName.updated_at).toMatchObject({ type: 'TEXT', notnull: 1 });
    expect(byName.deleted_at).toMatchObject({ type: 'TEXT', notnull: 0 });
    // Project rule: TEXT, never VARCHAR.
    for (const col of cols) expect(col.type).not.toMatch(/CHAR/i);
  }
});

test('scans has the columns the spec lists', async () => {
  const db = await createTestDb();
  await migrate(db);
  expect((await columns(db, 'scans')).map((c) => c.name)).toEqual([
    'id',
    'plant_id',
    'photo_path',
    'diagnoser_id',
    'model_result',
    'answers',
    'final_result',
    'low_confidence',
    'created_at',
    'updated_at',
    'deleted_at',
    'species',
    'treatment',
    'kindwise_question',
    'question_answer',
    'status',
    'owner_id',
    'recovery',
  ]);
});

test('lookups have partial indexes that skip soft-deleted rows', async () => {
  const db = await createTestDb();
  await migrate(db);
  const indexes = await db.getAllAsync<{ name: string; sql: string }>(
    "SELECT name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY name",
    [],
  );
  expect(indexes.map((i) => i.name)).toEqual([
    'idx_scan_feedback_scan_id',
    'idx_scans_plant_id',
    'idx_scans_unfinished',
  ]);
  for (const index of indexes) expect(index.sql).toMatch(/WHERE deleted_at IS NULL/);
});

test('no foreign keys (project rule)', async () => {
  const db = await createTestDb();
  await migrate(db);
  for (const table of ['plants', 'scans', 'scan_feedback']) {
    expect(await db.getAllAsync('SELECT * FROM pragma_foreign_key_list(?)', [table])).toEqual([]);
  }
});

test('running it again changes nothing and keeps data', async () => {
  const db = await createTestDb();
  await migrate(db);
  await db.runAsync(
    'INSERT INTO plants (id, name, room, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    ['p1', 'Fern', null, '2026-10-24T10:00:00.000Z', '2026-10-24T10:00:00.000Z'],
  );
  await migrate(db);
  expect(await db.getAllAsync('SELECT id FROM plants', [])).toEqual([{ id: 'p1' }]);
  expect(await db.getFirstAsync('PRAGMA user_version', [])).toEqual({ user_version: SCHEMA_VERSION });
});

test('a scan can have only one live feedback row; soft-deleted ones do not count', async () => {
  const db = await createTestDb();
  await migrate(db);
  const insert = (id: string, deletedAt: string | null) =>
    db.runAsync(
      `INSERT INTO scan_feedback (id, scan_id, verdict, user_guess, created_at, updated_at, deleted_at)
       VALUES (?, 'scan-1', 'wrong', NULL, 't', 't', ?)`,
      [id, deletedAt],
    );
  await insert('f1', 't');
  await insert('f2', 't');
  await insert('f3', null);
  await expect(insert('f4', null)).rejects.toThrow(/UNIQUE/);
});

// Migration 2 (kindwise-diagnosis): scans made before it keep working.
test('scans saved under version 1 survive migration 2 unchanged, as done', async () => {
  const db = await createTestDb();
  await db.execAsync(MIGRATIONS[0]);
  await db.execAsync('PRAGMA user_version = 1');
  await db.runAsync(
    `INSERT INTO scans (id, plant_id, photo_path, diagnoser_id, model_result, answers, final_result, low_confidence, created_at, updated_at)
     VALUES ('s1', 'p1', 'photos/s1.jpg', 'fake-v1', '[{"condition_id":"sunburn","confidence":0.74}]', '{}',
             '[{"condition_id":"sunburn","confidence":0.74}]', 0, 't', 't')`,
    [],
  );
  await migrate(db);
  expect(await db.getFirstAsync('SELECT * FROM scans', [])).toEqual({
    id: 's1',
    plant_id: 'p1',
    photo_path: 'photos/s1.jpg',
    diagnoser_id: 'fake-v1',
    model_result: '[{"condition_id":"sunburn","confidence":0.74}]',
    answers: '{}',
    final_result: '[{"condition_id":"sunburn","confidence":0.74}]',
    low_confidence: 0,
    created_at: 't',
    updated_at: 't',
    deleted_at: null,
    species: null,
    treatment: null,
    kindwise_question: null,
    question_answer: null,
    status: 'done',
    owner_id: null,
    recovery: null,
  });
});

// A database as version 2 left it: feedback on an unsaved scan marked it done, which hid it.
async function atVersion2() {
  const db = await createTestDb();
  await db.execAsync(MIGRATIONS[0]);
  await db.execAsync(MIGRATIONS[1]);
  await db.execAsync('PRAGMA user_version = 2');
  return db;
}

type Seed = { plant: string | null; status: string; deleted: string | null };

async function seed(db: Awaited<ReturnType<typeof atVersion2>>, rows: Seed[]) {
  for (const [i, row] of rows.entries()) {
    await db.runAsync(
      `INSERT INTO scans (id, plant_id, photo_path, diagnoser_id, model_result, answers, final_result,
         low_confidence, status, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, 'kindwise-v1', '[]', '{}', '[]', 0, ?, 't', 't', ?)`,
      [`s${i}`, row.plant, `photos/s${i}.jpg`, row.status, row.deleted],
    );
  }
}

const all = (db: Awaited<ReturnType<typeof atVersion2>>) =>
  db.getAllAsync<Record<string, unknown>>('SELECT * FROM scans ORDER BY id', []);

test('migration 3 brings back unsaved scans that feedback had hidden', async () => {
  const db = await atVersion2();
  await seed(db, [{ plant: null, status: 'done', deleted: null }]);
  await migrate(db);
  expect((await all(db))[0].status).toBe('ready');
});

test('property: migration 3 changes only the status of live, plant-less, done scans', async () => {
  const row = fc.record({
    plant: fc.constantFrom('p1', null),
    status: fc.constantFrom('pending', 'ready', 'done'),
    deleted: fc.constantFrom('t', null),
  });
  await fc.assert(
    fc.asyncProperty(fc.array(row, { maxLength: 12 }), async (rows) => {
      const db = await atVersion2();
      await seed(db, rows);
      const before = await all(db);
      await migrate(db);
      const hidden = (r: Record<string, unknown>) =>
        r.status === 'done' && r.plant_id === null && r.deleted_at === null;
      expect(await all(db)).toEqual(
        before.map((r) => ({ ...r, status: hidden(r) ? 'ready' : r.status, recovery: null })),
      );
    }),
    { numRuns: 200 },
  );
}, 60_000);

test('v3 scans survive with no assumed treatment history', async () => {
  const db = await atVersion2();
  await db.execAsync(MIGRATIONS[2]);
  await db.execAsync('PRAGMA user_version = 3');
  await seed(db, [{ plant: 'p1', status: 'done', deleted: null }]);
  const [before] = await all(db);
  await migrate(db);
  expect(await all(db)).toEqual([{ ...before, recovery: null }]);
});
