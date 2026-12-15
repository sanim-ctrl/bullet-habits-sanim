import { describe, expect, it } from 'vitest';
import {
  deleteHabit,
  deleteRecord,
  deleteTodo,
  deleteTodos,
  getAllHabits,
  getAllRecords,
  getAllTodos,
  getBackupPayload,
  getMeta,
  getRecordsForMonth,
  makeRecordKey,
  mergeBackupData,
  saveHabit,
  saveTodo,
  setMeta,
  setRecord,
  validateBackupPayload,
} from '../src/js/db.js';

function createLegacyV1Database() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('bullethabits-db', 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      const habitStore = db.createObjectStore('habits', { keyPath: 'id' });
      habitStore.createIndex('createdAt', 'createdAt');
      const recordStore = db.createObjectStore('records', { keyPath: 'key' });
      recordStore.createIndex('month', 'month');
      recordStore.createIndex('habitId', 'habitId');
      const todoStore = db.createObjectStore('todos', { keyPath: 'id' });
      todoStore.createIndex('createdAt', 'createdAt');
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(['habits', 'records', 'todos'], 'readwrite');
      tx.objectStore('habits').put({ id: 'v1-h1', name: 'Legacy Habit', createdAt: 100 });
      tx.objectStore('records').put({
        key: 'v1-h1__2026-12-01',
        habitId: 'v1-h1',
        date: '2026-12-01',
        month: '2026-12',
        status: 'done',
      });
      tx.objectStore('todos').put({
        id: 'v1-t1',
        text: 'Legacy Todo',
        done: false,
        createdAt: 200,
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
    req.onerror = () => reject(req.error);
  });
}

function inspectDatabaseMetadata() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('bullethabits-db');
    req.onsuccess = () => {
      const db = req.result;
      const info = {
        version: db.version,
        stores: Array.from(db.objectStoreNames).sort(),
      };
      db.close();
      resolve(info);
    };
    req.onerror = () => reject(req.error);
  });
}

describe('IndexedDB storage, schema migration, and backup', () => {
  it('initializes bullethabits-db v2 with habits, records, todos, and meta stores', async () => {
    await saveHabit({ id: 'h1', name: 'Read', createdAt: 1000 });
    const info = await inspectDatabaseMetadata();
    expect(info.version).toBe(2);
    expect(info.stores).toEqual(['habits', 'meta', 'records', 'todos']);
  });

  it('migrates an existing v1 database to v2 without losing habits, records, or todos', async () => {
    await createLegacyV1Database();

    const habits = await getAllHabits();
    const records = await getAllRecords();
    const todos = await getAllTodos();
    const info = await inspectDatabaseMetadata();

    expect(info.version).toBe(2);
    expect(info.stores).toEqual(['habits', 'meta', 'records', 'todos']);
    expect(habits).toEqual([{ id: 'v1-h1', name: 'Legacy Habit', createdAt: 100 }]);
    expect(records).toEqual([
      {
        key: 'v1-h1__2026-12-01',
        habitId: 'v1-h1',
        date: '2026-12-01',
        month: '2026-12',
        status: 'done',
      },
    ]);
    expect(todos).toEqual([{ id: 'v1-t1', text: 'Legacy Todo', done: false, createdAt: 200 }]);
  });

  it('saves, updates, and cascade-deletes habits and their records', async () => {
    await saveHabit({ id: 'h2', name: 'Second', createdAt: 2000 });
    await saveHabit({ id: 'h1', name: 'First', createdAt: 1000 });
    expect((await getAllHabits()).map((h) => h.name)).toEqual(['First', 'Second']);

    await saveHabit({ id: 'h1', name: 'First Renamed', createdAt: 1000 });
    expect((await getAllHabits()).find((h) => h.id === 'h1')?.name).toBe('First Renamed');

    await setRecord({
      key: makeRecordKey('h1', '2026-12-02'),
      habitId: 'h1',
      date: '2026-12-02',
      month: '2026-12',
      status: 'done',
    });
    await setRecord({
      key: makeRecordKey('h2', '2026-12-02'),
      habitId: 'h2',
      date: '2026-12-02',
      month: '2026-12',
      status: 'missed',
    });

    await deleteHabit('h1');

    expect((await getAllHabits()).map((h) => h.id)).toEqual(['h2']);
    expect(await getAllRecords()).toEqual([
      {
        key: 'h2__2026-12-02',
        habitId: 'h2',
        date: '2026-12-02',
        month: '2026-12',
        status: 'missed',
      },
    ]);
  });

  it('saves, queries by month, and deletes records', async () => {
    await setRecord({
      key: makeRecordKey('h1', '2026-11-30'),
      habitId: 'h1',
      date: '2026-11-30',
      month: '2026-11',
      status: 'done',
    });
    await setRecord({
      key: makeRecordKey('h1', '2026-12-05'),
      habitId: 'h1',
      date: '2026-12-05',
      month: '2026-12',
      status: 'missed',
    });

    const decRecords = await getRecordsForMonth('2026-12');
    expect(decRecords).toHaveLength(1);
    expect(decRecords[0].date).toBe('2026-12-05');

    await deleteRecord(makeRecordKey('h1', '2026-12-05'));
    expect(await getRecordsForMonth('2026-12')).toEqual([]);
    expect(await getAllRecords()).toHaveLength(1);
  });

  it('saves, updates, retrieves in creation order, and deletes todos and meta', async () => {
    await saveTodo({ id: 't2', text: 'Second', done: false, createdAt: 200 });
    await saveTodo({ id: 't1', text: 'First', done: false, createdAt: 100 });
    expect((await getAllTodos()).map((t) => t.id)).toEqual(['t1', 't2']);

    await saveTodo({ id: 't1', text: 'First', done: true, createdAt: 100 });
    expect((await getAllTodos()).find((t) => t.id === 't1')?.done).toBe(true);

    await deleteTodo('t1');
    expect((await getAllTodos()).map((t) => t.id)).toEqual(['t2']);

    await saveTodo({ id: 't3', text: 'Third', done: true, createdAt: 300 });
    await saveTodo({ id: 't4', text: 'Fourth', done: true, createdAt: 400 });
    await deleteTodos(['t3', 't4']);
    expect((await getAllTodos()).map((t) => t.id)).toEqual(['t2']);

    expect(await getMeta('seeded')).toBeUndefined();
    await setMeta('seeded', true);
    expect(await getMeta('seeded')).toBe(true);
  });

  it('exports valid backup payloads and merges validated imports into IndexedDB', async () => {
    await saveHabit({ id: 'h1', name: 'Meditate', createdAt: 100 });
    await setRecord({
      key: 'h1__2024-02-29',
      habitId: 'h1',
      date: '2024-02-29',
      month: '2024-02',
      status: 'done',
    });
    await saveTodo({ id: 't1', text: 'Buy notebook', done: true, createdAt: 100 });

    const payload = await getBackupPayload();
    expect(payload.format).toBe('bullethabits-backup');
    expect(payload.version).toBe(1);
    expect(payload.data.habits).toHaveLength(1);
    expect(payload.data.records).toHaveLength(1);
    expect(payload.data.todos).toHaveLength(1);

    const validated = validateBackupPayload(payload);
    expect(validated.ok).toBe(true);
    expect(validated.summary).toEqual({ habits: 1, records: 1, todos: 1 });

    // Merge into a fresh DB
    await mergeBackupData(validated.data);
    expect((await getAllHabits()).map((h) => h.name)).toEqual(['Meditate']);
    expect((await getAllRecords())[0].date).toBe('2024-02-29');
    expect((await getAllTodos())[0].text).toBe('Buy notebook');
  });

  it('normalizes omitted month and key when record date and habitId are valid', () => {
    const res = validateBackupPayload({
      habits: [{ id: 'h1', name: '  Read  ', createdAt: 500 }],
      records: [{ habitId: 'h1', date: '2026-12-15', status: 'done' }],
      todos: [{ id: 't1', text: '  Write tests  ', done: 1, createdAt: 600 }],
    });

    expect(res.ok).toBe(true);
    expect(res.data.habits[0].name).toBe('Read');
    expect(res.data.records[0]).toEqual({
      key: 'h1__2026-12-15',
      habitId: 'h1',
      date: '2026-12-15',
      month: '2026-12',
      status: 'done',
    });
    expect(res.data.todos[0]).toEqual({
      id: 't1',
      text: 'Write tests',
      done: true,
      createdAt: 600,
    });
  });

  it('rejects invalid calendar dates, mismatched months, and records referencing nonexistent habits', () => {
    const habit = { id: 'h1', name: 'Read', createdAt: 100 };

    for (const badDate of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', '2026-12-5']) {
      const res = validateBackupPayload({
        habits: [habit],
        records: [{ habitId: 'h1', date: badDate, status: 'done' }],
        todos: [],
      });
      expect(res.ok).toBe(false);
    }

    const mismatchedMonth = validateBackupPayload({
      habits: [habit],
      records: [
        {
          key: 'h1__2026-12-15',
          habitId: 'h1',
          date: '2026-12-15',
          month: '2026-11',
          status: 'done',
        },
      ],
      todos: [],
    });
    expect(mismatchedMonth.ok).toBe(false);

    const nonexistentHabit = validateBackupPayload({
      habits: [habit],
      records: [
        {
          key: 'missing__2026-12-15',
          habitId: 'missing',
          date: '2026-12-15',
          month: '2026-12',
          status: 'done',
        },
      ],
      todos: [],
    });
    expect(nonexistentHabit.ok).toBe(false);
    expect(nonexistentHabit.error).toMatch(/nonexistent habit/i);
  });
});
