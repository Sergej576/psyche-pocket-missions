/**
 * Safe key/value storage for settings, progress and high scores.
 *
 * The browser's localStorage is the obvious place for them, but it is not always
 * there: it throws inside sandboxed or third-party iframes (how a game portal may
 * embed us), in some private-browsing modes, when the user blocked site data and
 * when the storage is full. A game must still run in all of those cases, so the
 * stores made here never throw. When nothing can be saved they keep the values in
 * memory for the current visit and say so through `persistent`.
 */

import type { KeyValueStore } from './api';

/**
 * A store that only lives in memory: everything is gone after a reload, and
 * `persistent` is false. Used as the fallback when localStorage is blocked, and
 * handy in unit tests, which then need no browser and cannot affect each other.
 */
export function createMemoryStore(): KeyValueStore {
  const values = new Map<string, string>();
  return {
    persistent: false,
    get(key: string): string | null {
      return values.get(key) ?? null;
    },
    set(key: string, value: string): void {
      values.set(key, value);
    },
    remove(key: string): void {
      values.delete(key);
    },
  };
}

/**
 * Returns the browser's localStorage if it really works, otherwise null.
 *
 * Merely checking that `window.localStorage` exists is not enough: in private
 * modes and when the storage is full the object is there but writing throws. So
 * this writes a test value and reads it back.
 */
function openLocalStorage(prefix: string): Storage | null {
  try {
    const storage = window.localStorage;
    const probeKey = `${prefix}__probe__`;
    storage.setItem(probeKey, '1');
    const works = storage.getItem(probeKey) === '1';
    storage.removeItem(probeKey);
    return works ? storage : null;
  } catch {
    // Reading `window.localStorage` itself throws when access is blocked, and
    // `window` does not exist at all in unit tests.
    return null;
  }
}

/**
 * Creates the store for one part of the game.
 *
 * Every key is saved in localStorage as `namespace + ":" + key`, so different
 * stores (and other games on the same web site) cannot overwrite each other.
 *
 * No method ever throws:
 * - If localStorage does not work when the store is created, the result is a
 *   memory store (see createMemoryStore) and `persistent` is false.
 * - If a single write fails later (storage full), that value is kept in memory
 *   and get() still returns it. `persistent` is false for as long as such a value
 *   exists, and becomes true again once the key is written successfully or removed.
 */
export function createStore(namespace: string): KeyValueStore {
  const prefix = `${namespace}:`;
  const storage = openLocalStorage(prefix);
  if (storage === null) return createMemoryStore();

  /**
   * Values that could not be written (or removed) and therefore only exist here.
   * They take precedence over what localStorage holds. `null` stands for "removed".
   */
  const unsaved = new Map<string, string | null>();

  return {
    get persistent(): boolean {
      return unsaved.size === 0;
    },

    get(key: string): string | null {
      const pending = unsaved.get(key);
      if (pending !== undefined) return pending;
      try {
        return storage.getItem(prefix + key);
      } catch {
        return null;
      }
    },

    set(key: string, value: string): void {
      try {
        storage.setItem(prefix + key, value);
        unsaved.delete(key);
      } catch {
        unsaved.set(key, value);
      }
    },

    remove(key: string): void {
      try {
        storage.removeItem(prefix + key);
        unsaved.delete(key);
      } catch {
        // The old value may still be in localStorage: remember that it is gone.
        unsaved.set(key, null);
      }
    },
  };
}

/**
 * Reads a value that was saved with writeJson().
 *
 * Saved data cannot be trusted: it may come from an older version of the game,
 * be cut off, or have been edited by hand. `validate` therefore receives the
 * parsed value as `unknown` and must return it in the expected shape, or null if
 * it is unusable. A typical validator also fills in defaults for missing fields.
 *
 * Returns null, and never throws, when the key is missing, the text is not valid
 * JSON, or the validator rejects the value or throws.
 */
export function readJson<T>(
  store: KeyValueStore,
  key: string,
  validate: (value: unknown) => T | null,
): T | null {
  const text = store.get(key);
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  try {
    return validate(parsed);
  } catch (error) {
    // A validator should return null for bad data. One that throws has probably
    // hit a shape it did not expect, which is worth knowing while developing.
    console.warn(`readJson: the validator for "${key}" threw; the saved value is ignored.`, error);
    return null;
  }
}

/**
 * Saves a value as JSON text under `key`. Never throws: a value that cannot be
 * turned into JSON (for example one that contains itself) is reported with
 * console.error and nothing is saved, so the previous value stays.
 */
export function writeJson(store: KeyValueStore, key: string, value: unknown): void {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch (error) {
    console.error(`writeJson: the value for "${key}" cannot be saved as JSON.`, error);
    return;
  }
  // JSON.stringify() returns undefined, not text, for `undefined` and functions.
  if (text === undefined) {
    console.error(`writeJson: the value for "${key}" cannot be saved as JSON.`);
    return;
  }
  store.set(key, text);
}
