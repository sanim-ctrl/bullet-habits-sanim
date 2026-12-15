const DB_NAME = 'bullethabits-db';
const DB_VERSION = 2;
const STORE_HABITS = 'habits';
const STORE_RECORDS = 'records';
const STORE_TODOS = 'todos';
const STORE_META = 'meta';

function openDB() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_HABITS)) {
        const habitStore = db.createObjectStore(STORE_HABITS, { keyPath: 'id' });
        habitStore.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        const recordStore = db.createObjectStore(STORE_RECORDS, { keyPath: 'key' });
        recordStore.createIndex('month', 'month');
        recordStore.createIndex('habitId', 'habitId');
      }
      if (!db.objectStoreNames.contains(STORE_TODOS)) {
        const todoStore = db.createObjectStore(STORE_TODOS, { keyPath: 'id' });
        todoStore.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error || new Error('Failed to open IndexedDB.'));
    request.onblocked = () => reject(new Error('Database upgrade was blocked by another open tab.'));
  });
}

async function runTx(storeNames, mode, fn) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    let settled = false;
    let closed = false;
    let getResult = () => undefined;

    const closeDb = () => {
      if (!closed) {
        closed = true;
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      }
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      closeDb();
      reject(err instanceof Error ? err : new Error(err ? String(err) : 'IndexedDB transaction failed.'));
    };

    let tx;
    try {
      tx = db.transaction(storeNames, mode);
    } catch (err) {
      closeDb();
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      closeDb();
      try {
        resolve(getResult());
      } catch (err) {
        reject(err);
      }
    };
    tx.onerror = () => fail(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => fail(tx.error || new Error('IndexedDB transaction was aborted.'));

    try {
      const res = fn(tx, (getter) => {
        getResult = getter;
      });
      if (res !== undefined) {
        getResult = () => res;
      }
    } catch (err) {
      try {
        tx.abort();
      } catch {
        // ignore abort errors if transaction already finished
      }
      fail(err);
    }
  });
}

async function withStore(storeName, mode, fn) {
  return runTx(storeName, mode, (tx, setResult) => fn(tx.objectStore(storeName), tx, setResult));
}

export async function getMeta(key) {
  return withStore(STORE_META, 'readonly', (store, _tx, setResult) => {
    let value;
    const req = store.get(key);
    req.onsuccess = () => {
      value = req.result ? req.result.value : undefined;
    };
    setResult(() => value);
  });
}

export async function setMeta(key, value) {
  return withStore(STORE_META, 'readwrite', (store) => {
    store.put({ key, value });
  });
}

export async function getAllHabits() {
  return withStore(STORE_HABITS, 'readonly', (store, _tx, setResult) => {
    let items = [];
    const req = store.getAll();
    req.onsuccess = () => {
      items = (req.result || []).sort((a, b) => a.createdAt - b.createdAt);
    };
    setResult(() => items);
  });
}

export async function saveHabit(habit) {
  return withStore(STORE_HABITS, 'readwrite', (store) => {
    store.put(habit);
  });
}

export async function deleteHabit(habitId) {
  return runTx([STORE_HABITS, STORE_RECORDS], 'readwrite', (tx) => {
    const habitStore = tx.objectStore(STORE_HABITS);
    const recordStore = tx.objectStore(STORE_RECORDS);
    habitStore.delete(habitId);

    // delete related records
    const index = recordStore.index('habitId');
    const req = index.openCursor(IDBKeyRange.only(habitId));
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };
  });
}

export function makeRecordKey(habitId, dateStr) {
  return `${habitId}__${dateStr}`;
}

export async function getRecordsForMonth(monthKey) {
  // monthKey: YYYY-MM
  return withStore(STORE_RECORDS, 'readonly', (store, _tx, setResult) => {
    let items = [];
    const index = store.index('month');
    const req = index.getAll(IDBKeyRange.only(monthKey));
    req.onsuccess = () => {
      items = req.result || [];
    };
    setResult(() => items);
  });
}

export async function setRecord(record) {
  return withStore(STORE_RECORDS, 'readwrite', (store) => {
    store.put(record);
  });
}

export async function deleteRecord(key) {
  return withStore(STORE_RECORDS, 'readwrite', (store) => {
    store.delete(key);
  });
}

export async function getAllRecords() {
  return withStore(STORE_RECORDS, 'readonly', (store, _tx, setResult) => {
    let items = [];
    const req = store.getAll();
    req.onsuccess = () => {
      items = req.result || [];
    };
    setResult(() => items);
  });
}

// Todos
export async function getAllTodos() {
  return withStore(STORE_TODOS, 'readonly', (store, _tx, setResult) => {
    let items = [];
    const req = store.getAll();
    req.onsuccess = () => {
      items = (req.result || []).sort((a, b) => a.createdAt - b.createdAt);
    };
    setResult(() => items);
  });
}

export async function saveTodo(todo) {
  return withStore(STORE_TODOS, 'readwrite', (store) => {
    store.put(todo);
  });
}

export async function deleteTodo(id) {
  return withStore(STORE_TODOS, 'readwrite', (store) => {
    store.delete(id);
  });
}

export async function deleteTodos(ids) {
  if (!ids || ids.length === 0) return;
  return withStore(STORE_TODOS, 'readwrite', (store) => {
    for (const id of ids) {
      store.delete(id);
    }
  });
}

// Backup / restore
export async function getBackupPayload() {
  const [habits, records, todos] = await Promise.all([
    getAllHabits(),
    getAllRecords(),
    getAllTodos(),
  ]);
  return {
    format: 'bullethabits-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: { habits, records, todos },
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isDateStr(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizeHabit(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id) || !isNonEmptyString(raw.name)) return null;
  const createdAt = isFiniteNumber(raw.createdAt) ? raw.createdAt : Date.now();
  return {
    id: String(raw.id),
    name: String(raw.name).trim().slice(0, 40),
    createdAt,
  };
}

function normalizeRecord(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.habitId) || !isDateStr(raw.date)) return null;
  const status = raw.status === 'done' || raw.status === 'missed' ? raw.status : null;
  if (!status) return null;

  const expectedMonth = raw.date.slice(0, 7);
  if (raw.month !== undefined && raw.month !== expectedMonth) return null;

  const expectedKey = makeRecordKey(String(raw.habitId), raw.date);
  if (raw.key !== undefined && raw.key !== expectedKey) return null;

  return {
    key: expectedKey,
    habitId: String(raw.habitId),
    date: raw.date,
    month: expectedMonth,
    status,
  };
}

function normalizeTodo(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isNonEmptyString(raw.id) || typeof raw.text !== 'string') return null;
  const text = raw.text.trim();
  if (!text) return null;
  return {
    id: String(raw.id),
    text: text.slice(0, 120),
    done: Boolean(raw.done),
    createdAt: isFiniteNumber(raw.createdAt) ? raw.createdAt : Date.now(),
  };
}

export function validateBackupPayload(payload) {
  const source = isPlainObject(payload) && isPlainObject(payload.data) ? payload.data : payload;
  if (!isPlainObject(source)) {
    return { ok: false, error: 'Backup file must be a JSON object.' };
  }

  const habitsRaw = source.habits;
  const recordsRaw = source.records;
  const todosRaw = source.todos;

  if (!Array.isArray(habitsRaw) || !Array.isArray(recordsRaw) || !Array.isArray(todosRaw)) {
    return { ok: false, error: 'Backup must include habits, records, and todos arrays.' };
  }

  const habits = [];
  const habitIds = new Set();
  for (const item of habitsRaw) {
    const normalized = normalizeHabit(item);
    if (!normalized) return { ok: false, error: 'Backup contains an invalid habit entry.' };
    if (habitIds.has(normalized.id)) continue; // dedupe within backup
    habitIds.add(normalized.id);
    habits.push(normalized);
  }

  const records = [];
  const recordKeys = new Set();
  for (const item of recordsRaw) {
    const normalized = normalizeRecord(item);
    if (!normalized) {
      return { ok: false, error: 'Backup contains an invalid record entry (date, month, key, or status).' };
    }
    if (!habitIds.has(normalized.habitId)) {
      return { ok: false, error: 'Backup contains a record referencing a nonexistent habit.' };
    }
    if (recordKeys.has(normalized.key)) continue; // dedupe within backup
    recordKeys.add(normalized.key);
    records.push(normalized);
  }

  const todos = [];
  const todoIds = new Set();
  for (const item of todosRaw) {
    const normalized = normalizeTodo(item);
    if (!normalized) return { ok: false, error: 'Backup contains an invalid todo entry.' };
    if (todoIds.has(normalized.id)) continue; // dedupe within backup
    todoIds.add(normalized.id);
    todos.push(normalized);
  }

  return {
    ok: true,
    data: { habits, records, todos },
    summary: {
      habits: habits.length,
      records: records.length,
      todos: todos.length,
    },
  };
}

export async function mergeBackupData({ habits, records, todos }) {
  return runTx([STORE_HABITS, STORE_RECORDS, STORE_TODOS], 'readwrite', (tx) => {
    const habitStore = tx.objectStore(STORE_HABITS);
    const recordStore = tx.objectStore(STORE_RECORDS);
    const todoStore = tx.objectStore(STORE_TODOS);

    for (const habit of habits) habitStore.put(habit);
    for (const record of records) recordStore.put(record);
    for (const todo of todos) todoStore.put(todo);
  });
}
