/**
 * SAVE STORE: what the game remembers between visits (design report: Local Save).
 *
 * Two things are kept, under two separate keys so that erasing one never touches
 * the other:
 *
 *   settings   the player's choices on the settings screen (owned by the
 *              SettingsManager, which validates them; this file only stores them)
 *   progress   one GameRecord per mini-game, and the topics unlocked in the
 *              Mission Log
 *
 * Two rules shape this file:
 *
 * - Storage may be missing. Inside the portal's iframe some browsers block it, and
 *   then the engine's store keeps everything in memory for the visit. Nothing here
 *   depends on it being permanent: the data is read once at start-up, kept in
 *   memory and written through on every change.
 * - Stored data cannot be trusted. Other pages on the same web site can write to
 *   the same storage, an older version of the game may have written a different
 *   shape, and people edit it by hand. So every field is checked on its own when
 *   it is read, and whatever is unusable quietly becomes its default. Reading
 *   never throws.
 */

import { GAME_IDS, type GameId, isGameId, type Medal } from '@/content/model';
import type { KeyValueStore, ReadonlySignal } from '@/engine/api';
import { Signal } from '@/engine/signal';
import { readJson, writeJson } from '@/engine/storage';
import type { GameRecord, SaveApi, SessionOutcome, Settings } from './api';

/** Namespace of everything this game stores. Pass it to the engine's createStore(). */
export const SAVE_NAMESPACE = 'psyche-pocket-missions';

const SETTINGS_KEY = 'settings';
const PROGRESS_KEY = 'progress';

/** Upper limits for stored lists and ids, so that damaged data cannot grow without end. */
const MAX_ID_LENGTH = 100;
const MAX_TOPICS = 500;

/** Higher is better; a medal is only ever replaced by a better one. */
const MEDAL_RANK: Readonly<Record<Medal, number>> = { bronze: 1, silver: 2, gold: 3 };

/** The part of the save store that the settings manager uses. */
export interface SettingsStorage {
  /**
   * The stored settings exactly as they were found: plain data that has NOT been
   * validated. Null when nothing usable is stored.
   */
  loadSettings(): Readonly<Record<string, unknown>> | null;
  saveSettings(values: Readonly<Settings>): void;
}

/** Progress as it is kept in memory and written to storage. */
interface Progress {
  records: Record<GameId, Readonly<GameRecord>>;
  topics: readonly string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMedal(value: unknown): value is Medal {
  return value === 'bronze' || value === 'silver' || value === 'gold';
}

function isUsableId(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.length <= MAX_ID_LENGTH;
}

/** A count of something: a whole number, zero or more. Anything else counts as zero. */
function toCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function toNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** The usable ids of a stored list, without duplicates, at most `limit` of them. */
function toIdList(value: unknown, limit: number): string[] {
  const ids: string[] = [];
  if (!Array.isArray(value)) return ids;
  for (const entry of value) {
    if (ids.length >= limit) break;
    if (isUsableId(entry) && !ids.includes(entry)) ids.push(entry);
  }
  return ids;
}

function freezeRecord(record: GameRecord): Readonly<GameRecord> {
  return Object.freeze(record);
}

/**
 * Builds a valid record from whatever was stored, one field at a time. Fields
 * that are not (or no longer) part of a record, such as the quiz answers that
 * earlier versions kept, are left behind.
 */
function toRecord(value: unknown): Readonly<GameRecord> {
  const stored = isPlainObject(value) ? value : {};
  const wins = toCount(stored.wins);
  const bestSeconds = toNumberOrNull(stored.bestSeconds);
  return freezeRecord({
    // Every win was also a play, whatever the stored number says.
    plays: Math.max(toCount(stored.plays), wins),
    wins,
    bestScore: toNumberOrNull(stored.bestScore),
    bestSeconds: bestSeconds !== null && bestSeconds >= 0 ? bestSeconds : null,
    medal: isMedal(stored.medal) ? stored.medal : null,
    briefingSeen: stored.briefingSeen === true,
  });
}

/**
 * Builds valid progress from whatever was stored. Passing null gives the progress
 * of a first visit: nothing played, nothing unlocked.
 */
function toProgress(value: unknown): Progress {
  const stored = isPlainObject(value) ? value : {};
  const storedRecords = isPlainObject(stored.records) ? stored.records : {};
  // Filled in by the loop: only the known games are looked up, any other key is ignored.
  const records = {} as Record<GameId, Readonly<GameRecord>>;
  for (const id of GAME_IDS) records[id] = toRecord(storedRecords[id]);
  return { records, topics: Object.freeze(toIdList(stored.topics, MAX_TOPICS)) };
}

/**
 * Implements SaveApi (progress) and SettingsStorage (the settings manager's
 * drawer) on top of one of the engine's key/value stores.
 *
 *     const save = new SaveStore(createStore(SAVE_NAMESPACE));
 *
 * Records and the topic list are handed out as frozen objects. A change replaces
 * them with new ones, so `before !== save.record(id)` tells whether something
 * changed, and a record that a screen or a game holds on to never changes under it.
 */
export class SaveStore implements SaveApi, SettingsStorage {
  readonly changed: ReadonlySignal<void>;

  private readonly store: KeyValueStore;
  private readonly changedSignal = new Signal<void>();
  private progress: Progress;

  constructor(store: KeyValueStore) {
    this.store = store;
    this.changed = this.changedSignal;
    this.progress = readJson(store, PROGRESS_KEY, toProgress) ?? toProgress(null);
  }

  get persistent(): boolean {
    return this.store.persistent;
  }

  get topicsSeen(): readonly string[] {
    return this.progress.topics;
  }

  record(gameId: GameId): Readonly<GameRecord> {
    // An id that is not a game (possible only from untyped callers) has an empty record.
    return isGameId(gameId) ? this.progress.records[gameId] : toRecord(null);
  }

  recordOutcome(outcome: SessionOutcome): Readonly<GameRecord> {
    const { gameId } = outcome;
    if (!isGameId(gameId)) return toRecord(null);
    const old = this.progress.records[gameId];
    const next: GameRecord = { ...old, plays: old.plays + 1 };

    // Bests and medals are earned by finishing the mission; a failed run only counts as a play.
    if (outcome.result === 'success') {
      next.wins = old.wins + 1;
      const { score, elapsedSeconds, medal } = outcome;
      if (Number.isFinite(score) && (old.bestScore === null || score > old.bestScore)) {
        next.bestScore = score;
      }
      if (
        Number.isFinite(elapsedSeconds) &&
        elapsedSeconds >= 0 &&
        (old.bestSeconds === null || elapsedSeconds < old.bestSeconds)
      ) {
        next.bestSeconds = elapsedSeconds;
      }
      if (isMedal(medal) && (old.medal === null || MEDAL_RANK[medal] > MEDAL_RANK[old.medal])) {
        next.medal = medal;
      }
    }
    return this.replaceRecord(gameId, next);
  }

  markBriefingSeen(gameId: GameId): void {
    if (!isGameId(gameId)) return;
    const old = this.progress.records[gameId];
    if (old.briefingSeen) return;
    this.replaceRecord(gameId, { ...old, briefingSeen: true });
  }

  markTopicSeen(topicId: string): void {
    const { topics } = this.progress;
    if (!isUsableId(topicId) || topics.includes(topicId) || topics.length >= MAX_TOPICS) return;
    this.progress.topics = Object.freeze([...topics, topicId]);
    this.commit();
  }

  resetProgress(): void {
    this.progress = toProgress(null);
    // Removing the key (instead of writing empty progress) leaves no trace behind.
    this.store.remove(PROGRESS_KEY);
    this.changedSignal.emit();
  }

  loadSettings(): Readonly<Record<string, unknown>> | null {
    return readJson(this.store, SETTINGS_KEY, (value) => (isPlainObject(value) ? value : null));
  }

  saveSettings(values: Readonly<Settings>): void {
    writeJson(this.store, SETTINGS_KEY, values);
  }

  private replaceRecord(gameId: GameId, record: GameRecord): Readonly<GameRecord> {
    const frozen = freezeRecord(record);
    this.progress.records[gameId] = frozen;
    this.commit();
    return frozen;
  }

  /** Writes the progress through to storage and tells the listeners. */
  private commit(): void {
    writeJson(this.store, PROGRESS_KEY, this.progress);
    this.changedSignal.emit();
  }
}
