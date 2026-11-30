import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Rng } from './api';
import { createRng, hashString, randomSeed } from './rng';

const UINT32_MAX = 4294967295;

/** The next `count` numbers of a stream. */
function take(rng: Rng, count: number): number[] {
  const values: number[] = [];
  for (let i = 0; i < count; i++) values.push(rng.next());
  return values;
}

/**
 * Chi-square statistic for `counts` against equal expected counts. With k buckets
 * the value is about k - 1 for a uniform source; a broken one gives a far larger
 * number.
 */
function chiSquare(counts: readonly number[], total: number): number {
  const expected = total / counts.length;
  let sum = 0;
  for (const count of counts) sum += ((count - expected) * (count - expected)) / expected;
  return sum;
}

function isUint32(value: number): boolean {
  return Number.isInteger(value) && value >= 0 && value <= UINT32_MAX;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createRng: determinism', () => {
  it('gives the same sequence for the same seed', () => {
    expect(take(createRng(12345), 50)).toEqual(take(createRng(12345), 50));
  });

  it('gives different sequences for different seeds', () => {
    const a = take(createRng(1), 20);
    const b = take(createRng(2), 20);
    expect(a).not.toEqual(b);
    // Not merely shifted by one position either.
    expect(a.slice(1)).not.toEqual(b.slice(0, -1));
  });

  it('matches the frozen known-answer vector for seed 1', () => {
    // First five outputs of mulberry32 with state 1, as 32-bit integers divided by
    // 2^32. Computed with an independent C implementation of the published
    // algorithm. If this test fails, the generator changed and every seeded level,
    // replay and test in the project changes with it.
    expect(take(createRng(1), 5)).toEqual([
      0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741,
      0.9683778982143849,
    ]);
  });

  it('matches the reference implementation for other seeds as well', () => {
    const asIntegers = (seed: number): number[] =>
      take(createRng(seed), 5).map((value) => value * 4294967296);
    expect(asIntegers(0)).toEqual([1144304738, 1416247, 958946056, 627933444, 2007157716]);
    expect(asIntegers(42)).toEqual([2581720956, 1925393290, 3661312704, 2876485805, 750819978]);
    expect(asIntegers(UINT32_MAX)).toEqual([
      3850105811, 813802916, 3073704848, 4054706436, 3630262831,
    ]);
  });

  it('stays exact over a long run', () => {
    // Value number 100,000 of seed 1 according to the reference implementation: a
    // port that lets its state grow past 32 bits drifts away long before this.
    const rng = createRng(1);
    let value = 0;
    for (let i = 0; i < 100000; i++) value = rng.next();
    expect(value * 4294967296).toBe(2346085445);
  });

  it('reports the seed it was created from', () => {
    expect(createRng(77).seed).toBe(77);
    expect(createRng(0).seed).toBe(0);
    expect(createRng(UINT32_MAX).seed).toBe(UINT32_MAX);
  });

  it('does not change its seed while numbers are drawn', () => {
    const rng = createRng(5);
    take(rng, 100);
    expect(rng.seed).toBe(5);
  });

  it('has methods that work without the object (no hidden `this`)', () => {
    const { next, int, pick, shuffle, range, chance, gaussian, fork } = createRng(9);
    const reference = createRng(9);
    expect(next()).toBe(reference.next());
    expect(int(1, 6)).toBe(reference.int(1, 6));
    expect(range(2, 3)).toBe(reference.range(2, 3));
    expect(chance(0.5)).toBe(reference.chance(0.5));
    expect(pick(['a', 'b', 'c'])).toBe(reference.pick(['a', 'b', 'c']));
    expect(shuffle([1, 2, 3, 4])).toEqual(reference.shuffle([1, 2, 3, 4]));
    expect(gaussian()).toBe(reference.gaussian());
    expect(fork('x').next()).toBe(reference.fork('x').next());
  });
});

describe('createRng: seed normalisation', () => {
  it('wraps negative whole numbers into the unsigned 32-bit range', () => {
    expect(createRng(-1).seed).toBe(UINT32_MAX);
    expect(createRng(-2).seed).toBe(UINT32_MAX - 1);
    expect(take(createRng(-1), 5)).toEqual(take(createRng(UINT32_MAX), 5));
  });

  it('wraps whole numbers beyond 32 bits', () => {
    expect(createRng(4294967296).seed).toBe(0);
    expect(createRng(4294967296 + 7).seed).toBe(7);
    expect(isUint32(createRng(Number.MAX_SAFE_INTEGER).seed)).toBe(true);
    expect(isUint32(createRng(1e300).seed)).toBe(true);
  });

  it('treats NaN and infinity as seed 0', () => {
    expect(createRng(Number.NaN).seed).toBe(0);
    expect(createRng(Number.POSITIVE_INFINITY).seed).toBe(0);
    expect(createRng(Number.NEGATIVE_INFINITY).seed).toBe(0);
    expect(take(createRng(Number.NaN), 5)).toEqual(take(createRng(0), 5));
  });

  it('treats negative zero as zero', () => {
    expect(Object.is(createRng(-0).seed, 0)).toBe(true);
  });

  it('gives fractional seeds a valid seed of their own', () => {
    const seeds = [0.1, 0.25, 0.5, 0.75, 1.5, -1.5, 3.999, Math.PI].map(
      (seed) => createRng(seed).seed,
    );
    for (const seed of seeds) expect(isUint32(seed)).toBe(true);
    // Fractions below 1 must not all collapse into the same stream.
    expect(new Set(seeds).size).toBe(seeds.length);
  });

  it('is repeatable for fractional seeds', () => {
    expect(take(createRng(0.5), 10)).toEqual(take(createRng(0.5), 10));
  });

  it('can always be restarted from its reported seed', () => {
    for (const seed of [3, -3, 0.3, Number.NaN, 1e12]) {
      const original = createRng(seed);
      const restarted = createRng(original.seed);
      expect(restarted.seed).toBe(original.seed);
      expect(take(restarted, 10)).toEqual(take(original, 10));
    }
  });
});

describe('createRng: bounds', () => {
  it('keeps next() in [0, 1)', () => {
    const rng = createRng(2024);
    let lowest = 1;
    let highest = 0;
    for (let i = 0; i < 200000; i++) {
      const value = rng.next();
      if (value < lowest) lowest = value;
      if (value > highest) highest = value;
    }
    expect(lowest).toBeGreaterThanOrEqual(0);
    expect(highest).toBeLessThan(1);
    // And it really does use the whole interval.
    expect(lowest).toBeLessThan(0.001);
    expect(highest).toBeGreaterThan(0.999);
  });

  it('keeps range() in [min, max)', () => {
    const rng = createRng(11);
    for (let i = 0; i < 20000; i++) {
      const value = rng.range(-3, 7.5);
      expect(value).toBeGreaterThanOrEqual(-3);
      expect(value).toBeLessThan(7.5);
    }
  });

  it('accepts swapped range() arguments', () => {
    const rng = createRng(12);
    for (let i = 0; i < 2000; i++) {
      const value = rng.range(10, 4);
      expect(value).toBeGreaterThanOrEqual(4);
      expect(value).toBeLessThan(10);
    }
    expect(createRng(5).range(10, 4)).toBe(createRng(5).range(4, 10));
  });

  it('returns the only possible value for an empty range()', () => {
    expect(createRng(1).range(3, 3)).toBe(3);
  });

  it('stays below max even when the range is tiny next to the numbers', () => {
    const rng = createRng(13);
    const min = 1e15;
    const max = 1e15 + 0.25;
    for (let i = 0; i < 20000; i++) {
      const value = rng.range(min, max);
      expect(value).toBeGreaterThanOrEqual(min);
      expect(value).toBeLessThan(max);
    }
  });

  it('keeps int() inclusive on both ends and reaches both ends', () => {
    const rng = createRng(14);
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) {
      const value = rng.int(3, 8);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(3);
      expect(value).toBeLessThanOrEqual(8);
      seen.add(value);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('accepts swapped int() arguments', () => {
    const rng = createRng(15);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(rng.int(2, -2));
    expect([...seen].sort((a, b) => a - b)).toEqual([-2, -1, 0, 1, 2]);
    expect(createRng(6).int(9, 1)).toBe(createRng(6).int(1, 9));
  });

  it('returns the single value of a one-value int() range', () => {
    const rng = createRng(16);
    for (let i = 0; i < 100; i++) expect(rng.int(4, 4)).toBe(4);
  });

  it('tightens fractional int() limits to the whole numbers between them', () => {
    const rng = createRng(17);
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(rng.int(0.5, 3.5));
    expect([...seen].sort((a, b) => a - b)).toEqual([1, 2, 3]);
    // No whole number between the limits: the result is still a whole number.
    expect(rng.int(0.2, 0.8)).toBe(1);
    expect(Object.is(rng.int(-0.5, 0.5), 0)).toBe(true);
  });

  it('handles large int() ranges', () => {
    const rng = createRng(18);
    for (let i = 0; i < 5000; i++) {
      const value = rng.int(-1000000, 1000000);
      expect(Number.isInteger(value)).toBe(true);
      expect(Math.abs(value)).toBeLessThanOrEqual(1000000);
    }
  });

  it('uses exactly one number per int(), range() and chance() call', () => {
    const calls: Array<(rng: Rng) => unknown> = [
      (rng) => rng.int(1, 6),
      (rng) => rng.int(5, 5),
      (rng) => rng.int(0.2, 0.8),
      (rng) => rng.range(0, 10),
      (rng) => rng.range(3, 3),
      (rng) => rng.chance(0),
      (rng) => rng.chance(1),
      (rng) => rng.pick([1, 2, 3]),
    ];
    for (const call of calls) {
      const used = createRng(31);
      const reference = createRng(31);
      call(used);
      reference.next();
      expect(used.next()).toBe(reference.next());
    }
  });
});

describe('createRng: distribution', () => {
  it('spreads next() evenly over 20 buckets', () => {
    for (const seed of [1, 99, 123456789]) {
      const rng = createRng(seed);
      const counts = new Array<number>(20).fill(0);
      const total = 100000;
      for (let i = 0; i < total; i++) {
        const bucket = Math.floor(rng.next() * counts.length);
        counts[bucket] = (counts[bucket] ?? 0) + 1;
      }
      // 19 degrees of freedom: a healthy generator gives about 19, and values above
      // 50 have a probability of roughly 1 in 10,000. The seeds are fixed, so this
      // can never fail at random.
      expect(chiSquare(counts, total)).toBeLessThan(50);
    }
  });

  it('has a mean of one half and no correlation between neighbours', () => {
    const rng = createRng(555);
    const total = 100000;
    let sum = 0;
    let sumOfSquares = 0;
    let sumOfProducts = 0;
    let previous = rng.next();
    for (let i = 0; i < total; i++) {
      const value = rng.next();
      sum += value;
      sumOfSquares += value * value;
      sumOfProducts += value * previous;
      previous = value;
    }
    const mean = sum / total;
    const variance = sumOfSquares / total - mean * mean;
    const correlation = (sumOfProducts / total - mean * mean) / variance;
    expect(mean).toBeCloseTo(0.5, 2);
    expect(variance).toBeCloseTo(1 / 12, 2);
    expect(Math.abs(correlation)).toBeLessThan(0.02);
  });

  it('rolls a fair die with int(1, 6)', () => {
    const rng = createRng(6);
    const counts = new Array<number>(6).fill(0);
    const total = 60000;
    for (let i = 0; i < total; i++) {
      const face = rng.int(1, 6) - 1;
      counts[face] = (counts[face] ?? 0) + 1;
    }
    for (const count of counts) {
      expect(count).toBeGreaterThan(9500);
      expect(count).toBeLessThan(10500);
    }
  });

  it('makes chance(p) come true about p of the time', () => {
    const rng = createRng(7);
    const total = 50000;
    let hits = 0;
    for (let i = 0; i < total; i++) if (rng.chance(0.25)) hits++;
    expect(hits / total).toBeGreaterThan(0.24);
    expect(hits / total).toBeLessThan(0.26);
  });

  it('never succeeds with chance(0) and always with chance(1)', () => {
    const rng = createRng(8);
    for (let i = 0; i < 5000; i++) {
      expect(rng.chance(0)).toBe(false);
      expect(rng.chance(-1)).toBe(false);
      expect(rng.chance(Number.NaN)).toBe(false);
      expect(rng.chance(1)).toBe(true);
      expect(rng.chance(2)).toBe(true);
    }
  });

  it('draws gaussian() values with the requested mean and spread', () => {
    const rng = createRng(21);
    const total = 50000;
    let sum = 0;
    let sumOfSquares = 0;
    let withinOneSigma = 0;
    for (let i = 0; i < total; i++) {
      const value = rng.gaussian(10, 2);
      expect(Number.isFinite(value)).toBe(true);
      sum += value;
      sumOfSquares += value * value;
      if (Math.abs(value - 10) < 2) withinOneSigma++;
    }
    const mean = sum / total;
    const stdDev = Math.sqrt(sumOfSquares / total - mean * mean);
    expect(mean).toBeGreaterThan(9.95);
    expect(mean).toBeLessThan(10.05);
    expect(stdDev).toBeGreaterThan(1.95);
    expect(stdDev).toBeLessThan(2.05);
    // About 68.3 % of a normal distribution lies within one standard deviation.
    expect(withinOneSigma / total).toBeGreaterThan(0.67);
    expect(withinOneSigma / total).toBeLessThan(0.695);
  });

  it('defaults gaussian() to mean 0 and standard deviation 1', () => {
    const a = createRng(22);
    const b = createRng(22);
    for (let i = 0; i < 20; i++) expect(a.gaussian()).toBe(b.gaussian(0, 1));
  });

  it('uses exactly two numbers per gaussian() call', () => {
    const used = createRng(23);
    const reference = createRng(23);
    used.gaussian();
    take(reference, 2);
    expect(used.next()).toBe(reference.next());
  });
});

describe('createRng: pick and shuffle', () => {
  it('picks only elements of the array, and all of them over time', () => {
    const rng = createRng(40);
    const items = ['a', 'b', 'c', 'd'] as const;
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const item = rng.pick(items);
      expect(items).toContain(item);
      seen.add(item);
    }
    expect(seen.size).toBe(items.length);
  });

  it('returns the only element of a one-element array', () => {
    expect(createRng(41).pick([undefined])).toBeUndefined();
    expect(createRng(41).pick(['only'])).toBe('only');
  });

  it('throws a clear error when picking from an empty array', () => {
    expect(() => createRng(42).pick([])).toThrow('Rng.pick: cannot pick from an empty array.');
  });

  it('shuffles in place and returns the same array', () => {
    const rng = createRng(43);
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const result = rng.shuffle(items);
    expect(result).toBe(items);
  });

  it('produces a permutation: same elements, nothing lost or duplicated', () => {
    const rng = createRng(44);
    for (let round = 0; round < 200; round++) {
      const items = Array.from({ length: 30 }, (_, index) => index);
      rng.shuffle(items);
      expect([...items].sort((a, b) => a - b)).toEqual(Array.from({ length: 30 }, (_, i) => i));
    }
  });

  it('actually changes the order', () => {
    const items = Array.from({ length: 20 }, (_, index) => index);
    createRng(45).shuffle(items);
    expect(items).not.toEqual(Array.from({ length: 20 }, (_, index) => index));
  });

  it('shuffles the same way for the same seed', () => {
    const a = createRng(46).shuffle([1, 2, 3, 4, 5, 6]);
    const b = createRng(46).shuffle([1, 2, 3, 4, 5, 6]);
    expect(a).toEqual(b);
  });

  it('puts every element in every position about equally often', () => {
    const rng = createRng(47);
    const size = 4;
    const rounds = 24000;
    const counts = Array.from({ length: size }, () => new Array<number>(size).fill(0));
    for (let round = 0; round < rounds; round++) {
      const items = [0, 1, 2, 3];
      rng.shuffle(items);
      items.forEach((item, position) => {
        const row = counts[item] as number[];
        row[position] = (row[position] ?? 0) + 1;
      });
    }
    for (const row of counts) {
      for (const count of row) {
        expect(count).toBeGreaterThan(rounds / size - 400);
        expect(count).toBeLessThan(rounds / size + 400);
      }
    }
  });

  it('leaves empty and one-element arrays alone without using the stream', () => {
    const rng = createRng(48);
    const reference = createRng(48);
    expect(rng.shuffle([])).toEqual([]);
    expect(rng.shuffle(['x'])).toEqual(['x']);
    expect(rng.next()).toBe(reference.next());
  });
});

describe('createRng: fork', () => {
  it('gives the same fork however many numbers the parent has produced', () => {
    const fresh = createRng(42);
    const used = createRng(42);
    take(used, 1000);
    used.shuffle([1, 2, 3, 4, 5]);
    used.gaussian();
    expect(used.fork('fx').seed).toBe(fresh.fork('fx').seed);
    expect(take(used.fork('fx'), 20)).toEqual(take(fresh.fork('fx'), 20));
  });

  it('does not disturb the parent when a fork is created or used', () => {
    const untouched = createRng(42);
    const parent = createRng(42);
    const before = take(parent, 3);
    const fork = parent.fork('fx');
    take(fork, 500);
    fork.fork('nested').next();
    expect(before).toEqual(take(untouched, 3));
    expect(take(parent, 20)).toEqual(take(untouched, 20));
  });

  it('gives different streams for different labels', () => {
    const parent = createRng(42);
    const a = take(parent.fork('particles'), 10);
    const b = take(parent.fork('twinkle'), 10);
    expect(a).not.toEqual(b);
    expect(parent.fork('particles').seed).not.toBe(parent.fork('twinkle').seed);
  });

  it('gives different streams for the same label under different parents', () => {
    expect(take(createRng(1).fork('fx'), 10)).not.toEqual(take(createRng(2).fork('fx'), 10));
  });

  it('differs from the parent stream', () => {
    const parent = createRng(42);
    expect(parent.fork('fx').seed).not.toBe(parent.seed);
    expect(take(parent.fork('fx'), 10)).not.toEqual(take(createRng(42), 10));
    expect(take(parent.fork(''), 10)).not.toEqual(take(createRng(42), 10));
  });

  it('is a stream of its own: its seed restarts it', () => {
    const fork = createRng(42).fork('fx');
    expect(isUint32(fork.seed)).toBe(true);
    expect(take(createRng(fork.seed), 10)).toEqual(take(fork, 10));
  });

  it('keeps nested forks stable too', () => {
    const a = createRng(7).fork('level').fork('enemies');
    const parent = createRng(7);
    take(parent, 50);
    const level = parent.fork('level');
    take(level, 50);
    const b = level.fork('enemies');
    expect(take(b, 10)).toEqual(take(a, 10));
    expect(take(createRng(7).fork('level').fork('pickups'), 10)).not.toEqual(
      take(createRng(7).fork('level').fork('enemies'), 10),
    );
  });

  it('matches the frozen fork seeds', () => {
    // scramble(seed XOR fnv1a(label)), checked against a C implementation. Changing
    // the derivation would silently change every cosmetic stream in the games.
    expect(createRng(1).fork('fx').seed).toBe(3392424046);
    expect(createRng(42).fork('starfield-bright').seed).toBe(2630743500);
  });

  it('produces forks that are not correlated with their parent', () => {
    const parent = createRng(2718);
    const fork = parent.fork('fx');
    const total = 50000;
    let sumA = 0;
    let sumB = 0;
    let sumAB = 0;
    for (let i = 0; i < total; i++) {
      const a = parent.next();
      const b = fork.next();
      sumA += a;
      sumB += b;
      sumAB += a * b;
    }
    const covariance = sumAB / total - (sumA / total) * (sumB / total);
    // Divided by the variance of a uniform number (1/12) to get a correlation.
    expect(Math.abs(covariance * 12)).toBeLessThan(0.02);
  });
});

describe('hashString', () => {
  it('matches the published FNV-1a test vectors', () => {
    expect(hashString('')).toBe(0x811c9dc5);
    expect(hashString('a')).toBe(0xe40c292c);
    expect(hashString('foobar')).toBe(0xbf9cf968);
    expect(hashString('hello world')).toBe(0xd58b3fa7);
  });

  it('always returns an unsigned 32-bit whole number', () => {
    for (const text of ['', 'x', 'level-12', 'ü', '日本語', '🚀 launch', 'a'.repeat(1000)]) {
      expect(isUint32(hashString(text))).toBe(true);
    }
  });

  it('is repeatable and sensitive to small changes', () => {
    expect(hashString('asteroid')).toBe(hashString('asteroid'));
    expect(hashString('asteroid')).not.toBe(hashString('asteroie'));
    expect(hashString('ab')).not.toBe(hashString('ba'));
    expect(hashString('a')).not.toBe(hashString('a '));
  });

  it('tells apart characters outside ASCII', () => {
    expect(hashString('é')).not.toBe(hashString('e'));
    expect(hashString('日')).not.toBe(hashString('本'));
  });

  it('rarely collides on similar labels', () => {
    const hashes = new Set<number>();
    for (let i = 0; i < 5000; i++) hashes.add(hashString(`starfield-layer-${i}`));
    expect(hashes.size).toBe(5000);
  });
});

describe('randomSeed', () => {
  it('returns an unsigned 32-bit whole number', () => {
    for (let i = 0; i < 100; i++) expect(isUint32(randomSeed())).toBe(true);
  });

  it('returns different seeds on different calls', () => {
    const seeds = new Set<number>();
    for (let i = 0; i < 50; i++) seeds.add(randomSeed());
    expect(seeds.size).toBeGreaterThan(45);
  });

  it('uses the crypto source when there is one', () => {
    const getRandomValues = vi.fn((buffer: Uint32Array) => {
      buffer[0] = 123456;
      return buffer;
    });
    vi.stubGlobal('crypto', { getRandomValues });
    const fallback = vi.spyOn(Math, 'random');
    expect(randomSeed()).toBe(123456);
    expect(getRandomValues).toHaveBeenCalledTimes(1);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('falls back when crypto is missing', () => {
    vi.stubGlobal('crypto', undefined);
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    expect(randomSeed()).toBe(2147483648);
  });

  it('falls back when crypto throws', () => {
    vi.stubGlobal('crypto', {
      getRandomValues: () => {
        throw new Error('blocked');
      },
    });
    vi.spyOn(Math, 'random').mockReturnValue(0.25);
    expect(randomSeed()).toBe(1073741824);
  });

  it('stays in range at the extremes of the fallback', () => {
    vi.stubGlobal('crypto', undefined);
    const random = vi.spyOn(Math, 'random');
    random.mockReturnValue(0);
    expect(randomSeed()).toBe(0);
    random.mockReturnValue(1 - Number.EPSILON / 2);
    expect(randomSeed()).toBe(UINT32_MAX);
  });
});
