// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { KeyValueStore } from './api';
import { createMemoryStore, createStore, readJson, writeJson } from './storage';

/** A stand-in for localStorage whose operations can be made to fail on demand. */
class FakeStorage {
  readonly items = new Map<string, string>();
  failReads = false;
  failWrites = false;
  failRemoves = false;
  /** When true, writes are silently dropped, as a broken storage might do. */
  dropWrites = false;
  writeAttempts = 0;

  getItem(key: string): string | null {
    if (this.failReads) throw new Error('reading is blocked');
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writeAttempts++;
    if (this.failWrites) throw new Error('QuotaExceededError');
    if (!this.dropWrites) this.items.set(key, String(value));
  }

  removeItem(key: string): void {
    if (this.failRemoves) throw new Error('removing is blocked');
    this.items.delete(key);
  }
}

/** Replaces `window` with an object that only has the given fake localStorage. */
function useFakeStorage(fake: FakeStorage = new FakeStorage()): FakeStorage {
  vi.stubGlobal('window', { localStorage: fake });
  return fake;
}

/** A validator that accepts `{ score: number }` and nothing else. */
function validateScore(value: unknown): { score: number } | null {
  if (typeof value !== 'object' || value === null) return null;
  const score = (value as { score?: unknown }).score;
  return typeof score === 'number' ? { score } : null;
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createStore with a working localStorage', () => {
  it('saves values under "namespace:key"', () => {
    const store = createStore('psyche');
    store.set('volume', '0.5');
    expect(window.localStorage.getItem('psyche:volume')).toBe('0.5');
    expect(store.get('volume')).toBe('0.5');
  });

  it('reports that it is persistent', () => {
    expect(createStore('psyche').persistent).toBe(true);
  });

  it('reads values saved during an earlier visit', () => {
    window.localStorage.setItem('psyche:best', '1200');
    expect(createStore('psyche').get('best')).toBe('1200');
  });

  it('returns null for a key that was never set', () => {
    expect(createStore('psyche').get('missing')).toBeNull();
  });

  it('overwrites and removes values', () => {
    const store = createStore('psyche');
    store.set('level', '1');
    store.set('level', '2');
    expect(store.get('level')).toBe('2');
    store.remove('level');
    expect(store.get('level')).toBeNull();
    expect(window.localStorage.getItem('psyche:level')).toBeNull();
    expect(() => store.remove('level')).not.toThrow();
  });

  it('keeps an empty string apart from a missing value', () => {
    const store = createStore('psyche');
    store.set('name', '');
    expect(store.get('name')).toBe('');
  });

  it('keeps namespaces apart', () => {
    const settings = createStore('psyche.settings');
    const progress = createStore('psyche.progress');
    settings.set('value', 'a');
    progress.set('value', 'b');
    expect(settings.get('value')).toBe('a');
    expect(progress.get('value')).toBe('b');
    settings.remove('value');
    expect(progress.get('value')).toBe('b');
  });

  it('does not see keys of other code on the same site', () => {
    window.localStorage.setItem('volume', 'someone else');
    window.localStorage.setItem('other:volume', 'another game');
    expect(createStore('psyche').get('volume')).toBeNull();
  });

  it('shares data between two stores of the same namespace', () => {
    createStore('psyche').set('seen', 'yes');
    expect(createStore('psyche').get('seen')).toBe('yes');
  });

  it('leaves no test value behind after checking that storage works', () => {
    createStore('psyche');
    expect(window.localStorage.length).toBe(0);
  });

  it('handles keys and values with unusual characters', () => {
    const store = createStore('psyche');
    store.set('a:b c/ü', '{"text":"日本語 🚀"}');
    expect(store.get('a:b c/ü')).toBe('{"text":"日本語 🚀"}');
  });
});

describe('createStore when localStorage cannot be used', () => {
  it('falls back to memory when reading window.localStorage throws', () => {
    vi.stubGlobal('window', {
      get localStorage(): Storage {
        throw new Error('SecurityError: access is denied for this document');
      },
    });
    const store = createStore('psyche');
    expect(store.persistent).toBe(false);
    store.set('volume', '0.3');
    expect(store.get('volume')).toBe('0.3');
    store.remove('volume');
    expect(store.get('volume')).toBeNull();
  });

  it('falls back to memory when the test write throws', () => {
    const fake = useFakeStorage();
    fake.failWrites = true;
    const store = createStore('psyche');
    expect(fake.writeAttempts).toBe(1);
    expect(store.persistent).toBe(false);

    store.set('volume', '0.3');
    expect(store.get('volume')).toBe('0.3');
    expect(fake.items.size).toBe(0);
    // A memory store does not keep knocking on the broken storage.
    expect(fake.writeAttempts).toBe(1);
  });

  it('falls back to memory when the test value does not read back', () => {
    const fake = useFakeStorage();
    fake.dropWrites = true;
    const store = createStore('psyche');
    expect(store.persistent).toBe(false);
    store.set('a', '1');
    expect(store.get('a')).toBe('1');
  });

  it('falls back to memory when reading throws during the check', () => {
    const fake = useFakeStorage();
    fake.failReads = true;
    const store = createStore('psyche');
    expect(store.persistent).toBe(false);
    store.set('a', '1');
    expect(store.get('a')).toBe('1');
  });

  it('falls back to memory when there is no localStorage object', () => {
    vi.stubGlobal('window', {});
    const missing = createStore('psyche');
    expect(missing.persistent).toBe(false);
    missing.set('a', '1');
    expect(missing.get('a')).toBe('1');

    vi.stubGlobal('window', { localStorage: null });
    expect(createStore('psyche').persistent).toBe(false);
  });

  it('falls back to memory when there is no window at all (Node, unit tests)', () => {
    vi.stubGlobal('window', undefined);
    const store = createStore('psyche');
    expect(store.persistent).toBe(false);
    store.set('a', '1');
    expect(store.get('a')).toBe('1');
    store.remove('a');
    expect(store.get('a')).toBeNull();
  });

  it('gives every fallback store its own memory', () => {
    vi.stubGlobal('window', undefined);
    const first = createStore('psyche');
    const second = createStore('psyche');
    first.set('a', '1');
    expect(second.get('a')).toBeNull();
  });
});

describe('createStore when storage fails later', () => {
  it('keeps a value in memory when its write fails', () => {
    const fake = useFakeStorage();
    const store = createStore('psyche');
    store.set('best', '100');
    expect(store.persistent).toBe(true);

    fake.failWrites = true;
    expect(() => store.set('best', '250')).not.toThrow();
    // The new value wins over the stale one that is still in storage.
    expect(fake.items.get('psyche:best')).toBe('100');
    expect(store.get('best')).toBe('250');
    expect(store.persistent).toBe(false);
  });

  it('still reads the other keys from storage', () => {
    const fake = useFakeStorage();
    const store = createStore('psyche');
    store.set('name', 'Ada');
    fake.failWrites = true;
    store.set('best', '250');
    expect(store.get('name')).toBe('Ada');
    expect(store.get('never-set')).toBeNull();
  });

  it('becomes persistent again once the value is written successfully', () => {
    const fake = useFakeStorage();
    const store = createStore('psyche');
    fake.failWrites = true;
    store.set('best', '250');
    store.set('level', '3');
    expect(store.persistent).toBe(false);

    fake.failWrites = false;
    store.set('best', '300');
    expect(fake.items.get('psyche:best')).toBe('300');
    // "level" is still only in memory.
    expect(store.persistent).toBe(false);
    store.set('level', '3');
    expect(store.persistent).toBe(true);
    expect(store.get('best')).toBe('300');
    expect(store.get('level')).toBe('3');
  });

  it('forgets an unsaved value when the key is removed', () => {
    const fake = useFakeStorage();
    const store = createStore('psyche');
    store.set('best', '100');
    fake.failWrites = true;
    store.set('best', '250');
    store.remove('best');
    expect(store.get('best')).toBeNull();
    expect(fake.items.has('psyche:best')).toBe(false);
    expect(store.persistent).toBe(true);
  });

  it('returns null instead of throwing when reading fails', () => {
    const fake = useFakeStorage();
    const store = createStore('psyche');
    store.set('best', '100');
    fake.failReads = true;
    expect(store.get('best')).toBeNull();
    fake.failReads = false;
    expect(store.get('best')).toBe('100');
  });

  it('treats a key as removed even when removing it from storage fails', () => {
    const fake = useFakeStorage();
    const store = createStore('psyche');
    store.set('best', '100');
    fake.failRemoves = true;
    expect(() => store.remove('best')).not.toThrow();
    expect(fake.items.get('psyche:best')).toBe('100');
    expect(store.get('best')).toBeNull();
    expect(store.persistent).toBe(false);

    store.set('best', '500');
    expect(store.get('best')).toBe('500');
    expect(store.persistent).toBe(true);
  });

  it('never throws, whatever fails', () => {
    const fake = useFakeStorage();
    const store = createStore('psyche');
    store.set('a', '1');
    fake.failReads = true;
    fake.failWrites = true;
    fake.failRemoves = true;
    expect(() => {
      store.set('a', '2');
      store.set('b', '3');
      store.get('a');
      store.get('c');
      store.remove('a');
      store.remove('c');
      void store.persistent;
    }).not.toThrow();
    expect(store.get('a')).toBeNull();
    expect(store.get('b')).toBe('3');
  });
});

describe('createMemoryStore', () => {
  it('stores, overwrites and removes values', () => {
    const store = createMemoryStore();
    expect(store.get('a')).toBeNull();
    store.set('a', '1');
    store.set('a', '2');
    store.set('empty', '');
    expect(store.get('a')).toBe('2');
    expect(store.get('empty')).toBe('');
    store.remove('a');
    expect(store.get('a')).toBeNull();
    expect(() => store.remove('a')).not.toThrow();
  });

  it('is not persistent and never touches localStorage', () => {
    const store = createMemoryStore();
    store.set('a', '1');
    expect(store.persistent).toBe(false);
    expect(window.localStorage.length).toBe(0);
  });

  it('keeps every store separate', () => {
    const first = createMemoryStore();
    const second = createMemoryStore();
    first.set('a', '1');
    expect(second.get('a')).toBeNull();
  });
});

describe('readJson and writeJson', () => {
  let store: KeyValueStore;

  beforeEach(() => {
    store = createMemoryStore();
  });

  it('round-trips a value', () => {
    writeJson(store, 'best', { score: 1200 });
    expect(store.get('best')).toBe('{"score":1200}');
    expect(readJson(store, 'best', validateScore)).toEqual({ score: 1200 });
  });

  it('round-trips every kind of JSON value', () => {
    const anything = (value: unknown): { value: unknown } => ({ value });
    for (const value of [
      0,
      -1.5,
      'text',
      '',
      true,
      false,
      null,
      [1, 'two', [3]],
      { a: { b: [] } },
    ]) {
      writeJson(store, 'value', value);
      expect(readJson(store, 'value', anything)).toEqual({ value });
    }
  });

  it('works with a store backed by localStorage', () => {
    const real = createStore('psyche');
    writeJson(real, 'best', { score: 7 });
    expect(window.localStorage.getItem('psyche:best')).toBe('{"score":7}');
    expect(readJson(createStore('psyche'), 'best', validateScore)).toEqual({ score: 7 });
  });

  it('returns null for a missing key without calling the validator', () => {
    const validate = vi.fn(validateScore);
    expect(readJson(store, 'missing', validate)).toBeNull();
    expect(validate).not.toHaveBeenCalled();
  });

  it('returns null for text that is not JSON', () => {
    const validate = vi.fn(validateScore);
    for (const corrupt of ['', '{"score":12', 'undefined', '{score: 1}', 'hello']) {
      store.set('best', corrupt);
      expect(readJson(store, 'best', validate)).toBeNull();
    }
    expect(validate).not.toHaveBeenCalled();
  });

  it('returns null when the validator rejects the value', () => {
    for (const wrongShape of ['{"score":"12"}', '[]', '"text"', '42', 'null', '{}']) {
      store.set('best', wrongShape);
      expect(readJson(store, 'best', validateScore)).toBeNull();
    }
  });

  it('returns what the validator made of the value', () => {
    store.set('settings', '{"volume":0.4,"unknown":true}');
    const result = readJson(store, 'settings', (value) => {
      const saved = value as { volume?: unknown; music?: unknown };
      return {
        volume: typeof saved.volume === 'number' ? saved.volume : 1,
        music: typeof saved.music === 'boolean' ? saved.music : true,
      };
    });
    expect(result).toEqual({ volume: 0.4, music: true });
  });

  it('returns null and warns when the validator throws', () => {
    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    store.set('best', 'null');
    const result = readJson(store, 'best', (value) => {
      // Careless on purpose: `value` is null here.
      return { score: (value as { score: number }).score };
    });
    expect(result).toBeNull();
    expect(warnings).toHaveBeenCalledTimes(1);
    expect(String(warnings.mock.calls[0]?.[0])).toContain('"best"');
  });

  it('does not throw for a value that cannot be turned into JSON', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeJson(store, 'best', { score: 1 });

    const circular: { self?: unknown } = {};
    circular.self = circular;
    expect(() => writeJson(store, 'best', circular)).not.toThrow();
    expect(() => writeJson(store, 'best', { big: BigInt(1) })).not.toThrow();
    expect(errors).toHaveBeenCalledTimes(2);
    // The previous value is still there.
    expect(readJson(store, 'best', validateScore)).toEqual({ score: 1 });
  });

  it('saves nothing for undefined or a function', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    writeJson(store, 'a', undefined);
    writeJson(store, 'b', () => 1);
    expect(store.get('a')).toBeNull();
    expect(store.get('b')).toBeNull();
    expect(errors).toHaveBeenCalledTimes(2);
  });

  it('survives a full round trip through a store whose writes fail', () => {
    const fake = useFakeStorage();
    const failing = createStore('psyche');
    fake.failWrites = true;
    writeJson(failing, 'best', { score: 9 });
    expect(readJson(failing, 'best', validateScore)).toEqual({ score: 9 });
    expect(failing.persistent).toBe(false);
  });
});
