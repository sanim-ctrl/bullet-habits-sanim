import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { beforeEach, vi } from 'vitest';

export function resetIndexedDB() {
  const factory = new IDBFactory();
  globalThis.indexedDB = factory;
  globalThis.IDBKeyRange = IDBKeyRange;
  if (typeof window !== 'undefined') {
    window.indexedDB = factory;
    window.IDBKeyRange = IDBKeyRange;
  }
  return factory;
}

beforeEach(() => {
  resetIndexedDB();
  if (typeof window !== 'undefined') {
    window.prompt = vi.fn(() => null);
    window.confirm = vi.fn(() => false);
    window.alert = vi.fn();
    globalThis.prompt = window.prompt;
    globalThis.confirm = window.confirm;
    globalThis.alert = window.alert;
  }
});
