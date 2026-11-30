import { describe, expect, it, vi } from 'vitest';
import { GAME_IDS, type GameId } from '@/content/model';
import type { KeyValueStore } from '@/engine/api';
import { createMemoryStore } from '@/engine/storage';
import type { GameRecord, SessionOutcome } from './api';
import { SAVE_NAMESPACE, SaveStore } from './save';
import { DEFAULT_SETTINGS } from './settings-manager';

const EMPTY_RECORD: GameRecord = {
  plays: 0,
  wins: 0,
  bestScore: null,
  bestSeconds: null,
  medal: null,
  briefingSeen: false,
};

function outcome(overrides: Partial<SessionOutcome> = {}): SessionOutcome {
  return {
    gameId: 'cruise-control',
    result: 'success',
    reasonId: 'default',
    elapsedSeconds: 120,
    progress: 1,
    score: 500,
    medal: 'bronze',
    stats: [],
    topics: [],
    newBest: true,
    previousBest: null,
    seed: 1,
    ...overrides,
  };
}

/** A store that already holds `progress` (any JSON value, or raw text). */
function storeWith(progress: unknown, raw = false): KeyValueStore {
  const store = createMemoryStore();
  store.set('progress', raw ? String(progress) : JSON.stringify(progress));
  return store;
}

function storedProgress(store: KeyValueStore): unknown {
  const text = store.get('progress');
  return text === null ? null : JSON.parse(text);
}

describe('SaveStore: a first visit', () => {
  it('uses the namespace of this game', () => {
    expect(SAVE_NAMESPACE).toBe('psyche-pocket-missions');
  });

  it('has an empty record for every game and no topics', () => {
    const save = new SaveStore(createMemoryStore());
    for (const id of GAME_IDS) expect(save.record(id)).toEqual(EMPTY_RECORD);
    expect(save.topicsSeen).toEqual([]);
  });

  it('writes nothing until something happens', () => {
    const store = createMemoryStore();
    const save = new SaveStore(store);
    save.record('laser-link');
    expect(store.get('progress')).toBeNull();
    expect(store.get('settings')).toBeNull();
  });

  it('says whether storage is permanent', () => {
    expect(new SaveStore(createMemoryStore()).persistent).toBe(false);
    const permanent: KeyValueStore = { ...createMemoryStore(), persistent: true };
    expect(new SaveStore(permanent).persistent).toBe(true);
  });

  it('follows a store that stops being permanent later', () => {
    let persistent = true;
    const memory = createMemoryStore();
    const store: KeyValueStore = {
      get: memory.get,
      set: memory.set,
      remove: memory.remove,
      get persistent() {
        return persistent;
      },
    };
    const save = new SaveStore(store);
    expect(save.persistent).toBe(true);
    persistent = false;
    expect(save.persistent).toBe(false);
  });
});

describe('SaveStore: recording outcomes', () => {
  it('counts a successful session as a play and a win', () => {
    const save = new SaveStore(createMemoryStore());
    const record = save.recordOutcome(
      outcome({ score: 500, elapsedSeconds: 120, medal: 'bronze' }),
    );
    expect(record).toEqual({
      ...EMPTY_RECORD,
      plays: 1,
      wins: 1,
      bestScore: 500,
      bestSeconds: 120,
      medal: 'bronze',
    });
    expect(save.record('cruise-control')).toBe(record);
  });

  it('counts a failed session as a play only', () => {
    const save = new SaveStore(createMemoryStore());
    const record = save.recordOutcome(
      outcome({ result: 'failure', score: 9000, elapsedSeconds: 3, medal: null }),
    );
    expect(record).toEqual({ ...EMPTY_RECORD, plays: 1 });
  });

  it('does not let a failure touch earlier bests', () => {
    const save = new SaveStore(createMemoryStore());
    save.recordOutcome(outcome({ score: 500, elapsedSeconds: 120, medal: 'silver' }));
    const record = save.recordOutcome(
      outcome({ result: 'failure', score: 9000, elapsedSeconds: 3, medal: null }),
    );
    expect(record).toMatchObject({
      plays: 2,
      wins: 1,
      bestScore: 500,
      bestSeconds: 120,
      medal: 'silver',
    });
  });

  it('only ever improves the best score', () => {
    const save = new SaveStore(createMemoryStore());
    save.recordOutcome(outcome({ score: 500 }));
    expect(save.recordOutcome(outcome({ score: 300 })).bestScore).toBe(500);
    expect(save.recordOutcome(outcome({ score: 500 })).bestScore).toBe(500);
    expect(save.recordOutcome(outcome({ score: 501 })).bestScore).toBe(501);
    expect(save.record('cruise-control')).toMatchObject({ plays: 4, wins: 4 });
  });

  it('only ever improves the best time', () => {
    const save = new SaveStore(createMemoryStore());
    save.recordOutcome(outcome({ elapsedSeconds: 120 }));
    expect(save.recordOutcome(outcome({ elapsedSeconds: 150 })).bestSeconds).toBe(120);
    expect(save.recordOutcome(outcome({ elapsedSeconds: 90.5 })).bestSeconds).toBe(90.5);
  });

  it('only ever upgrades the medal', () => {
    const save = new SaveStore(createMemoryStore());
    expect(save.recordOutcome(outcome({ medal: null })).medal).toBeNull();
    expect(save.recordOutcome(outcome({ medal: 'silver' })).medal).toBe('silver');
    expect(save.recordOutcome(outcome({ medal: 'bronze' })).medal).toBe('silver');
    expect(save.recordOutcome(outcome({ medal: null })).medal).toBe('silver');
    expect(save.recordOutcome(outcome({ medal: 'gold' })).medal).toBe('gold');
    expect(save.recordOutcome(outcome({ medal: 'silver' })).medal).toBe('gold');
  });

  it('keeps the games apart', () => {
    const save = new SaveStore(createMemoryStore());
    save.recordOutcome(outcome({ gameId: 'orbit-ops', score: 70 }));
    expect(save.record('orbit-ops')).toMatchObject({ plays: 1, bestScore: 70 });
    expect(save.record('cruise-control')).toEqual(EMPTY_RECORD);
  });

  it('accepts a negative score as a first best', () => {
    const save = new SaveStore(createMemoryStore());
    expect(save.recordOutcome(outcome({ score: -5 })).bestScore).toBe(-5);
  });

  it('ignores numbers that are not usable', () => {
    const save = new SaveStore(createMemoryStore());
    const record = save.recordOutcome(
      outcome({ score: Number.NaN, elapsedSeconds: Number.POSITIVE_INFINITY }),
    );
    expect(record).toMatchObject({ plays: 1, wins: 1, bestScore: null, bestSeconds: null });
    expect(save.recordOutcome(outcome({ elapsedSeconds: -4 })).bestSeconds).toBeNull();
  });

  it('ignores an outcome for a game that does not exist', () => {
    const store = createMemoryStore();
    const save = new SaveStore(store);
    const record = save.recordOutcome(outcome({ gameId: 'asteroid-miner' as GameId }));
    expect(record).toEqual(EMPTY_RECORD);
    expect(store.get('progress')).toBeNull();
  });

  it('hands out frozen records and replaces them on a change', () => {
    const save = new SaveStore(createMemoryStore());
    const before = save.record('cruise-control');
    save.recordOutcome(outcome());
    const after = save.record('cruise-control');

    expect(after).not.toBe(before);
    expect(before).toEqual(EMPTY_RECORD);
    expect(Object.isFrozen(after)).toBe(true);
  });
});

describe('SaveStore: briefing and topics', () => {
  it('remembers that the briefing was seen', () => {
    const save = new SaveStore(createMemoryStore());
    save.markBriefingSeen('gravity-assist');
    expect(save.record('gravity-assist').briefingSeen).toBe(true);
    expect(save.record('laser-link').briefingSeen).toBe(false);
  });

  it('remembers topics once each, in order', () => {
    const save = new SaveStore(createMemoryStore());
    const before = save.topicsSeen;
    save.markTopicSeen('core.asteroid');
    save.markTopicSeen('laser-link.dsoc');
    save.markTopicSeen('core.asteroid');
    expect(save.topicsSeen).toEqual(['core.asteroid', 'laser-link.dsoc']);
    expect(Object.isFrozen(save.topicsSeen)).toBe(true);
    expect(before).toEqual([]);
  });

  it('ignores ids that are not usable', () => {
    const store = createMemoryStore();
    const save = new SaveStore(store);
    save.markTopicSeen('');
    save.markTopicSeen('x'.repeat(101));
    save.markTopicSeen(42 as unknown as string);
    save.markBriefingSeen('asteroid-miner' as GameId);
    expect(save.topicsSeen).toEqual([]);
    expect(store.get('progress')).toBeNull();
  });

  it('stops growing at its limits', () => {
    const save = new SaveStore(createMemoryStore());
    for (let i = 0; i < 600; i++) save.markTopicSeen(`topic-${i}`);
    expect(save.topicsSeen).toHaveLength(500);
  });
});

describe('SaveStore: the changed signal', () => {
  it('fires once for every real change and not otherwise', () => {
    const save = new SaveStore(createMemoryStore());
    const heard = vi.fn();
    save.changed.connect(heard);

    save.recordOutcome(outcome());
    expect(heard).toHaveBeenCalledTimes(1);
    save.markBriefingSeen('cruise-control');
    expect(heard).toHaveBeenCalledTimes(2);
    save.markBriefingSeen('cruise-control');
    expect(heard).toHaveBeenCalledTimes(2);
    save.markTopicSeen('core.asteroid');
    save.markTopicSeen('core.asteroid');
    expect(heard).toHaveBeenCalledTimes(3);
    save.resetProgress();
    expect(heard).toHaveBeenCalledTimes(4);
    save.saveSettings(DEFAULT_SETTINGS);
    expect(heard).toHaveBeenCalledTimes(4);
  });
});

describe('SaveStore: across visits', () => {
  it('finds everything again in a new store object on the same storage', () => {
    const store = createMemoryStore();
    const first = new SaveStore(store);
    first.recordOutcome(
      outcome({ gameId: 'laser-link', score: 640, elapsedSeconds: 88, medal: 'gold' }),
    );
    first.recordOutcome(outcome({ gameId: 'laser-link', result: 'failure' }));
    first.markBriefingSeen('laser-link');
    first.markTopicSeen('laser-link.dsoc');

    const second = new SaveStore(store);
    expect(second.record('laser-link')).toEqual({
      plays: 2,
      wins: 1,
      bestScore: 640,
      bestSeconds: 88,
      medal: 'gold',
      briefingSeen: true,
    });
    expect(second.record('orbit-ops')).toEqual(EMPTY_RECORD);
    expect(second.topicsSeen).toEqual(['laser-link.dsoc']);
  });

  it('works the same when storage only lives in memory', () => {
    const save = new SaveStore(createMemoryStore());
    expect(save.persistent).toBe(false);
    save.recordOutcome(outcome());
    save.markTopicSeen('core.asteroid');
    expect(save.record('cruise-control').plays).toBe(1);
    expect(save.topicsSeen).toEqual(['core.asteroid']);
    save.resetProgress();
    expect(save.record('cruise-control')).toEqual(EMPTY_RECORD);
  });
});

describe('SaveStore: resetting progress', () => {
  it('erases records and topics but keeps settings', () => {
    const store = createMemoryStore();
    const save = new SaveStore(store);
    const settings = { ...DEFAULT_SETTINGS, musicVolume: 15, highContrast: true };
    save.saveSettings(settings);
    save.recordOutcome(outcome());
    save.markTopicSeen('core.asteroid');

    save.resetProgress();

    for (const id of GAME_IDS) expect(save.record(id)).toEqual(EMPTY_RECORD);
    expect(save.topicsSeen).toEqual([]);
    expect(store.get('progress')).toBeNull();
    expect(save.loadSettings()).toEqual(settings);
    expect(new SaveStore(store).loadSettings()).toEqual(settings);
  });

  it('can be followed by new progress', () => {
    const store = createMemoryStore();
    const save = new SaveStore(store);
    save.recordOutcome(outcome({ score: 900 }));
    save.resetProgress();
    save.recordOutcome(outcome({ score: 100 }));
    expect(new SaveStore(store).record('cruise-control')).toMatchObject({
      plays: 1,
      bestScore: 100,
    });
  });
});

describe('SaveStore: settings storage', () => {
  it('has no settings on a first visit', () => {
    expect(new SaveStore(createMemoryStore()).loadSettings()).toBeNull();
  });

  it('stores settings under their own key', () => {
    const store = createMemoryStore();
    const save = new SaveStore(store);
    save.saveSettings({ ...DEFAULT_SETTINGS, brightness: 120 });
    expect(JSON.parse(store.get('settings') ?? 'null')).toMatchObject({ brightness: 120 });
    expect(store.get('progress')).toBeNull();
  });

  it('returns stored settings as they are, without judging the fields', () => {
    const store = createMemoryStore();
    store.set('settings', JSON.stringify({ masterVolume: 'loud', extra: 1 }));
    expect(new SaveStore(store).loadSettings()).toEqual({ masterVolume: 'loud', extra: 1 });
  });

  it('returns null for stored settings that are not an object', () => {
    for (const text of ['[1,2]', '"text"', '12', 'null', 'true', '{broken', '']) {
      const store = createMemoryStore();
      store.set('settings', text);
      expect(new SaveStore(store).loadSettings(), text).toBeNull();
    }
  });
});

describe('SaveStore: damaged or foreign data', () => {
  it('starts fresh when the stored text is not JSON', () => {
    const save = new SaveStore(storeWith('{"records": {"laser-link": {"plays": 3', true));
    expect(save.record('laser-link')).toEqual(EMPTY_RECORD);
    expect(save.topicsSeen).toEqual([]);
  });

  it('starts fresh when the stored value is not an object', () => {
    for (const value of [null, 7, 'progress', true, [1, 2, 3], []]) {
      const save = new SaveStore(storeWith(value));
      for (const id of GAME_IDS) expect(save.record(id)).toEqual(EMPTY_RECORD);
      expect(save.topicsSeen).toEqual([]);
    }
  });

  it('checks every field of a record on its own', () => {
    const save = new SaveStore(
      storeWith({
        records: {
          'laser-link': {
            plays: 'many',
            wins: 2,
            bestScore: '900',
            bestSeconds: 61.5,
            medal: 'platinum',
            briefingSeen: 'yes',
            quizCorrect: ['q1', 7, null, 'q1', '', 'q2', { id: 'q3' }],
          },
        },
      }),
    );
    expect(save.record('laser-link')).toEqual({
      // Two wins were stored, so there must have been at least two plays.
      plays: 2,
      wins: 2,
      bestScore: null,
      bestSeconds: 61.5,
      medal: null,
      briefingSeen: false,
    });
  });

  it('accepts the quiz answers that earlier versions stored, and keeps no new ones', () => {
    const store = storeWith({
      records: {
        'cruise-control': {
          plays: 3,
          wins: 1,
          briefingSeen: true,
          quizCorrect: ['cruise-control.sunlight', 'cruise-control.thrust'],
        },
      },
      topics: ['core.asteroid'],
    });
    const save = new SaveStore(store);
    expect(save.record('cruise-control')).toEqual({
      ...EMPTY_RECORD,
      plays: 3,
      wins: 1,
      briefingSeen: true,
    });
    expect(save.topicsSeen).toEqual(['core.asteroid']);
    save.markTopicSeen('core.mission');
    expect(store.get('progress')).not.toContain('quizCorrect');
  });

  it('keeps the good records when another one is damaged', () => {
    const good = { ...EMPTY_RECORD, plays: 4, wins: 3, bestScore: 77, medal: 'silver' };
    const save = new SaveStore(
      storeWith({
        records: { 'cruise-control': 'oops', 'gravity-assist': good, 'laser-link': [good] },
        topics: 'none',
      }),
    );
    expect(save.record('cruise-control')).toEqual(EMPTY_RECORD);
    expect(save.record('gravity-assist')).toEqual(good);
    expect(save.record('laser-link')).toEqual(EMPTY_RECORD);
    expect(save.topicsSeen).toEqual([]);
  });

  it('keeps the topics when the records are damaged', () => {
    const save = new SaveStore(storeWith({ records: 12, topics: ['core.asteroid'] }));
    expect(save.record('orbit-ops')).toEqual(EMPTY_RECORD);
    expect(save.topicsSeen).toEqual(['core.asteroid']);
  });

  it('cleans up numbers', () => {
    const save = new SaveStore(
      storeWith({
        records: {
          'orbit-ops': { plays: 7.9, wins: -3, bestScore: -12.5, bestSeconds: -1 },
          'laser-link': {
            plays: Number.POSITIVE_INFINITY,
            wins: null,
            bestScore: null,
            bestSeconds: 'fast',
          },
        },
      }),
    );
    expect(save.record('orbit-ops')).toMatchObject({
      plays: 7,
      wins: 0,
      bestScore: -12.5,
      bestSeconds: null,
    });
    // Infinity is not a number JSON can hold; it is stored as null.
    expect(save.record('laser-link')).toMatchObject({ plays: 0, wins: 0, bestSeconds: null });
  });

  it('drops unusable topic ids, duplicates and anything beyond the limit', () => {
    const many = Array.from({ length: 700 }, (_, i) => `topic-${i}`);
    const save = new SaveStore(
      storeWith({ topics: ['a', 'a', 5, null, '', 'x'.repeat(101), ['b'], ...many] }),
    );
    expect(save.topicsSeen).toHaveLength(500);
    expect(save.topicsSeen.slice(0, 3)).toEqual(['a', 'topic-0', 'topic-1']);
  });

  it('ignores games and fields it does not know', () => {
    const store = storeWith({
      records: {
        'asteroid-miner': { plays: 99 },
        __proto__: { plays: 5 },
        'laser-link': { plays: 1, wins: 1, cheats: true },
      },
      topics: [],
      version: 99,
    });
    const save = new SaveStore(store);
    expect(save.record('laser-link')).toEqual({ ...EMPTY_RECORD, plays: 1, wins: 1 });
    expect(save.record('orbit-ops')).toEqual(EMPTY_RECORD);
    expect(({} as { plays?: number }).plays).toBeUndefined();

    // What is written back contains only what the game understands.
    save.markTopicSeen('core.asteroid');
    expect(storedProgress(store)).toEqual({
      records: {
        'cruise-control': EMPTY_RECORD,
        'gravity-assist': EMPTY_RECORD,
        'laser-link': { ...EMPTY_RECORD, plays: 1, wins: 1 },
        'orbit-ops': EMPTY_RECORD,
      },
      topics: ['core.asteroid'],
    });
  });

  it('never throws, whatever the store returns', () => {
    const texts = [
      'undefined',
      '{"records":{"laser-link":{"quizCorrect":{"length":3}}}}',
      '{"records":{"laser-link":null},"topics":{"0":"a"}}',
      '{"records":[],"topics":[[[[]]]]}',
      '\u0000',
      '{"__proto__":{"records":1}}',
    ];
    for (const text of texts) {
      const store = createMemoryStore();
      store.set('progress', text);
      store.set('settings', text);
      const save = new SaveStore(store);
      expect(() => save.record('laser-link'), text).not.toThrow();
      expect(save.record('laser-link'), text).toEqual(EMPTY_RECORD);
      expect(() => save.loadSettings(), text).not.toThrow();
      expect(() => save.recordOutcome(outcome({ gameId: 'laser-link' })), text).not.toThrow();
      expect(save.record('laser-link').plays, text).toBe(1);
    }
  });
});
