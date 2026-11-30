/**
 * Seeded random numbers.
 *
 * Math.random() cannot be replayed: every run is different. Game rules need the
 * opposite, where the same seed always gives the same asteroid field, the same
 * quiz order and the same test result (deterministic rules, SNFR-08). Everything
 * random in a game therefore comes from an Rng made by createRng(seed).
 *
 * The generator is "mulberry32": a few integer operations on one 32-bit number.
 * It is fast, well tested for games, and behaves identically in every browser.
 * It is NOT suitable for anything security related.
 */

import type { Rng } from './api';

/** Number of different 32-bit values: 2 to the power of 32. */
const UINT32_RANGE = 4294967296;

/** Constants of the FNV-1a hash (32-bit version). */
const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/**
 * Turns a text into a 32-bit number (0 .. 4294967295) with the FNV-1a hash. The
 * same text always gives the same number, in every browser and on every run.
 *
 * Used to derive a seed from a name, for example a level id or a fork label.
 * Plain ASCII text gives the standard FNV-1a result; other characters are mixed
 * in as whole UTF-16 code units.
 */
export function hashString(text: string): number {
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME);
  }
  return hash >>> 0;
}

/**
 * A fresh, unpredictable seed for a new game session. Store the seed if the
 * session must be replayable.
 *
 * This is the ONLY place in the project that may use the browser's own random
 * sources. Everything else takes an Rng, so that it stays repeatable.
 */
export function randomSeed(): number {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const buffer = new Uint32Array(1);
      crypto.getRandomValues(buffer);
      return buffer[0] as number;
    }
  } catch {
    // Some locked-down pages block the crypto object: use the fallback below.
  }
  return Math.floor(Math.random() * UINT32_RANGE);
}

/**
 * Scrambles a 32-bit number so that similar inputs give unrelated outputs (the
 * final mixing step of the MurmurHash3 hash). Two different inputs never give the
 * same output.
 */
function scramble(value: number): number {
  let h = value | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Turns any number into a valid seed: a whole number from 0 to 4294967295. */
function toSeed(value: number): number {
  // Whole numbers wrap around: -1 becomes 4294967295, 4294967296 becomes 0.
  if (Number.isInteger(value)) return value >>> 0;
  if (!Number.isFinite(value)) return 0;
  // Cutting off the fraction would turn every seed between 0 and 1 into 0 (a classic
  // mistake is to seed with another generator's 0..1 output), so hash the digits.
  return hashString(String(value));
}

/**
 * Creates a stream of random numbers that is completely determined by `seed`.
 *
 * Any number works as a seed. Whole numbers are used as they are (wrapped into
 * 0 .. 4294967295), fractions are hashed, and NaN or infinity count as 0. The
 * `seed` property of the result holds the value actually used, so
 * `createRng(rng.seed)` always restarts the same stream.
 *
 * The methods do not use `this`, so they can be passed around on their own
 * (`const { next } = rng`).
 *
 * Every method returns exactly the same numbers in every browser, with one
 * exception: gaussian() needs Math.log() and Math.cos(), whose last digit differs
 * between browser engines. Within one browser it is still fully repeatable.
 */
export function createRng(seed: number): Rng {
  const startSeed = toSeed(seed);
  let state = startSeed | 0;

  /** One step of mulberry32. Returns a float in [0, 1) with 32 bits of randomness. */
  function next(): number {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / UINT32_RANGE;
  }

  return {
    seed: startSeed,
    next,

    range(min: number, max: number): number {
      const low = Math.min(min, max);
      const high = Math.max(min, max);
      const value = low + (high - low) * next();
      // Rounding can land exactly on `high` when the range is tiny compared with the
      // numbers themselves. Fold that rare case back so the result stays below it.
      return value < high ? value : low;
    },

    int(min: number, max: number): number {
      // Fractional limits are tightened to the whole numbers between them.
      const low = Math.ceil(Math.min(min, max));
      const high = Math.floor(Math.max(min, max));
      // At least one choice, so int(0.2, 0.8), which has no whole number in it, gives
      // `low`. One number of the stream is used whatever the arguments are.
      const choices = Math.max(1, high - low + 1);
      return low + Math.floor(next() * choices);
    },

    chance(p: number): boolean {
      return next() < p;
    },

    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('Rng.pick: cannot pick from an empty array.');
      }
      return items[Math.floor(next() * items.length)] as T;
    },

    shuffle<T>(items: T[]): T[] {
      // Fisher-Yates: walk from the back and swap each item with a random one at or
      // before it. Every possible order is equally likely.
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        const held = items[i] as T;
        items[i] = items[j] as T;
        items[j] = held;
      }
      return items;
    },

    gaussian(mean = 0, stdDev = 1): number {
      // Box-Muller transform. 1 - next() lies in (0, 1], which keeps Math.log() away
      // from zero. Always uses exactly two numbers of the stream.
      const radius = Math.sqrt(-2 * Math.log(1 - next()));
      const angle = 2 * Math.PI * next();
      return mean + stdDev * radius * Math.cos(angle);
    },

    fork(label: string): Rng {
      // Computed from the seed and the label only, never from `state`: the fork is
      // the same however many numbers this stream has already produced.
      return createRng(scramble(startSeed ^ hashString(label)));
    },
  };
}
