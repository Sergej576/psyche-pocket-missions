import { describe, expect, it, vi } from 'vitest';
import type { Rng } from './api';
import { type EmitSpec, Particles } from './particles';

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

/** A complete Rng built on any next() function, so a test can script the "random" numbers. */
function rngFrom(next: () => number): Rng {
  const rng: Rng = {
    seed: 0,
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (p) => next() < p,
    pick<T>(items: readonly T[]): T {
      return items[Math.floor(next() * items.length)] as T;
    },
    shuffle: (items) => items,
    gaussian: (mean = 0) => mean,
    fork: () => rng,
  };
  return rng;
}

/** Always returns the same number: 0.5 picks the middle of every range. */
function constantRng(value: number): Rng {
  return rngFrom(() => value);
}

/** A small repeatable generator for tests that need many different numbers. */
function variedRng(): Rng {
  let state = 12345;
  return rngFrom(() => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  });
}

/** One particle as it reached the canvas. */
interface Drawn {
  kind: 'dot' | 'square' | 'ring' | 'spark';
  x: number;
  y: number;
  /** Diameter of a dot or ring, side of a square, thickness of a spark. */
  size: number;
  alpha: number;
  color: string;
  blend: string;
  lineWidth: number;
  lineCap: string;
  /** Far end of a spark's streak. */
  tailX?: number;
  tailY?: number;
}

interface CanvasState {
  globalAlpha: number;
  globalCompositeOperation: string;
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  lineCap: string;
}

interface FakeContext {
  g: CanvasRenderingContext2D;
  drawn: Drawn[];
  /** How often each canvas property was assigned. */
  assignments: Partial<Record<keyof CanvasState, number>>;
  state: CanvasState;
  saves: number;
  restores: number;
}

/**
 * A stand-in 2D context that understands just enough to turn canvas calls back
 * into "a dot was drawn here". Any canvas method the particle system is not
 * expected to use is missing, so calling it fails the test.
 */
function fakeContext(globalAlpha = 1): FakeContext {
  const state: CanvasState = {
    globalAlpha,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
  };
  const stack: CanvasState[] = [];
  let circle: [x: number, y: number, radius: number] | null = null;
  let from: [x: number, y: number] | null = null;
  let to: [x: number, y: number] | null = null;

  const fake: FakeContext = {
    g: undefined as unknown as CanvasRenderingContext2D,
    drawn: [],
    assignments: {},
    state,
    saves: 0,
    restores: 0,
  };

  function record(kind: Drawn['kind'], x: number, y: number, size: number, color: string): Drawn {
    const drawn: Drawn = {
      kind,
      x,
      y,
      size,
      color,
      alpha: state.globalAlpha,
      blend: state.globalCompositeOperation,
      lineWidth: state.lineWidth,
      lineCap: state.lineCap,
    };
    fake.drawn.push(drawn);
    return drawn;
  }

  const methods: Record<string, (...args: number[]) => void> = {
    save() {
      stack.push({ ...state });
      fake.saves += 1;
    },
    restore() {
      const previous = stack.pop();
      if (previous !== undefined) Object.assign(state, previous);
      fake.restores += 1;
    },
    beginPath() {
      circle = null;
      from = null;
      to = null;
    },
    arc(x = 0, y = 0, radius = 0) {
      circle = [x, y, radius];
    },
    moveTo(x = 0, y = 0) {
      from = [x, y];
    },
    lineTo(x = 0, y = 0) {
      to = [x, y];
    },
    fill() {
      if (circle !== null) record('dot', circle[0], circle[1], circle[2] * 2, state.fillStyle);
    },
    stroke() {
      if (circle !== null) {
        record('ring', circle[0], circle[1], circle[2] * 2, state.strokeStyle);
      } else if (from !== null && to !== null) {
        const spark = record('spark', from[0], from[1], state.lineWidth, state.strokeStyle);
        spark.tailX = to[0];
        spark.tailY = to[1];
      }
    },
    fillRect(x = 0, y = 0, width = 0, height = 0) {
      expect(height).toBe(width);
      record('square', x + width / 2, y + height / 2, width, state.fillStyle);
    },
  };

  fake.g = new Proxy(state as unknown as Record<string, unknown>, {
    get(target, property: string) {
      return property in methods ? methods[property] : target[property];
    },
    set(target, property: string, value: unknown) {
      target[property] = value;
      const key = property as keyof CanvasState;
      fake.assignments[key] = (fake.assignments[key] ?? 0) + 1;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return fake;
}

/** A motionless white particle that lives for 10 seconds; tests override what they study. */
const BASE: EmitSpec = {
  x: 0,
  y: 0,
  count: 1,
  speed: 0,
  life: [10, 10],
  size: [4, 4],
  colors: '#ffffff',
};

function spec(overrides: Partial<EmitSpec>): EmitSpec {
  return { ...BASE, ...overrides };
}

function drawAll(particles: Particles, globalAlpha = 1): Drawn[] {
  const fake = fakeContext(globalAlpha);
  particles.draw(fake.g);
  return fake.drawn;
}

/** Draws the system and returns the single particle it contains. */
function drawOne(particles: Particles): Drawn {
  const drawn = drawAll(particles);
  expect(drawn.length).toBe(1);
  return drawn[0] as Drawn;
}

/** The x positions of all live particles, sorted: a simple way to tell which ones exist. */
function livingXs(particles: Particles): number[] {
  return drawAll(particles)
    .map((drawn) => drawn.x)
    .sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Particles pool', () => {
  it('starts empty with room for 256 particles by default', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    expect(particles.count).toBe(0);
    expect(particles.capacity).toBe(256);
  });

  it('accepts a capacity and falls back to the default for unusable ones', () => {
    expect(new Particles({ rng: constantRng(0.5), capacity: 32 }).capacity).toBe(32);
    expect(new Particles({ rng: constantRng(0.5), capacity: 10.9 }).capacity).toBe(10);
    for (const capacity of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(new Particles({ rng: constantRng(0.5), capacity }).capacity).toBe(256);
    }
  });

  it('counts the particles it emits', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 100 });
    particles.emit(spec({ count: 7 }));
    expect(particles.count).toBe(7);
    particles.emit(spec({ count: 5 }));
    expect(particles.count).toBe(12);
  });

  it('emits nothing for a count of zero, below zero or not-a-number', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ count: 0 }));
    particles.emit(spec({ count: -3 }));
    particles.emit(spec({ count: Number.NaN }));
    expect(particles.count).toBe(0);
  });

  it('never holds more particles than its capacity', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 16 });
    for (let burst = 0; burst < 10; burst++) {
      particles.emit(spec({ count: 5 }));
      expect(particles.count).toBeLessThanOrEqual(16);
    }
    expect(particles.count).toBe(16);
    particles.emit(spec({ count: 1000 }));
    expect(particles.count).toBe(16);
    expect(drawAll(particles).length).toBe(16);
  });

  it('does no more work for a huge burst than for one pool-full', () => {
    const next = vi.fn(() => 0.5);
    const particles = new Particles({ rng: rngFrom(next), capacity: 16 });
    particles.emit(spec({ count: 1_000_000, colors: ['#ff0000', '#00ff00'] }));
    expect(particles.count).toBe(16);
    // A handful of random numbers per particle, not per particle asked for.
    expect(next.mock.calls.length).toBeLessThanOrEqual(16 * 8);
  });

  it('removes particles when their life is over', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ count: 3, life: [0.5, 0.5] }));
    particles.emit(spec({ count: 2, life: [2, 2] }));
    particles.update(0.25);
    expect(particles.count).toBe(5);
    particles.update(0.25);
    expect(particles.count).toBe(2);
    particles.update(2);
    expect(particles.count).toBe(0);
    expect(drawAll(particles)).toEqual([]);
  });

  it('lets a particle with a lifetime of zero live for one step, then removes it', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 4 });
    particles.emit(spec({ count: 3, life: [0, 0] }));
    particles.emit(spec({ life: [Number.NaN, Number.NaN] }));
    expect(particles.count).toBe(4);
    particles.update(1 / 60);
    expect(particles.count).toBe(0);
    particles.emit(spec({ count: 4 }));
    expect(particles.count).toBe(4);
  });

  it('reuses the slots of dead particles before touching live ones', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 3 });
    particles.emit(spec({ x: 1, life: [0.1, 0.1] }));
    particles.emit(spec({ x: 2 }));
    particles.emit(spec({ x: 3 }));
    particles.update(0.2);
    expect(livingXs(particles)).toEqual([2, 3]);

    particles.emit(spec({ x: 4 }));
    expect(particles.count).toBe(3);
    expect(livingXs(particles)).toEqual([2, 3, 4]);
  });

  it('recycles the oldest particle when the pool is full', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 4 });
    for (let x = 1; x <= 4; x++) {
      particles.emit(spec({ x }));
      particles.update(0.1);
    }
    expect(livingXs(particles)).toEqual([1, 2, 3, 4]);

    particles.emit(spec({ x: 5 }));
    expect(livingXs(particles)).toEqual([2, 3, 4, 5]);
    particles.update(0.1);
    particles.emit(spec({ x: 6 }));
    expect(livingXs(particles)).toEqual([3, 4, 5, 6]);
    particles.update(0.1);
    particles.emit(spec({ x: 7, count: 2 }));
    expect(livingXs(particles)).toEqual([5, 6, 7, 7]);
    expect(particles.count).toBe(4);
  });

  it('recycles by age, not by the order of the slots', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 4 });
    particles.emit(spec({ x: 1 })); // will become the oldest by far
    particles.emit(spec({ x: 2, life: [0.1, 0.1] }));
    particles.update(1); // 2 dies and leaves a gap in the middle of the pool
    particles.emit(spec({ x: 3 }));
    particles.emit(spec({ x: 4 }));
    particles.update(0.1);
    particles.emit(spec({ x: 5 })); // fills the gap
    particles.update(0.1);
    expect(livingXs(particles)).toEqual([1, 3, 4, 5]);

    // The pool is full. Wherever the next slot happens to be, 1 is the oldest.
    particles.emit(spec({ x: 6 }));
    expect(livingXs(particles)).toEqual([3, 4, 5, 6]);
    // Then 3 and 4, which were emitted together.
    particles.update(0.1);
    particles.emit(spec({ x: 7, count: 2 }));
    expect(livingXs(particles)).toEqual([5, 6, 7, 7]);
  });

  it('replaces a different old particle for every particle of one burst', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 4 });
    particles.emit(spec({ x: 1, count: 4 }));
    particles.update(0.1);
    particles.emit(spec({ x: 2, count: 3 }));
    expect(livingXs(particles)).toEqual([1, 2, 2, 2]);
  });

  it('clear() removes everything and the pool can be used again', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 8 });
    particles.emit(spec({ count: 8 }));
    particles.clear();
    expect(particles.count).toBe(0);
    expect(drawAll(particles)).toEqual([]);

    particles.emit(spec({ x: 9, count: 8 }));
    expect(particles.count).toBe(8);
    expect(livingXs(particles)).toEqual(new Array(8).fill(9));
  });

  it('keeps working through many rounds of emitting and dying', () => {
    const particles = new Particles({ rng: variedRng(), capacity: 64 });
    for (let step = 0; step < 2000; step++) {
      if (step % 3 === 0) particles.emit(spec({ count: 5, speed: [10, 50], life: [0.05, 0.6] }));
      particles.update(1 / 60);
      expect(particles.count).toBeGreaterThanOrEqual(0);
      expect(particles.count).toBeLessThanOrEqual(64);
      if (step % 100 === 0) expect(drawAll(particles).length).toBeLessThanOrEqual(particles.count);
    }
    for (let step = 0; step < 60; step++) particles.update(1 / 60);
    expect(particles.count).toBe(0);
  });

  it('does not change the spec, so one spec object can be reused every frame', () => {
    const particles = new Particles({ rng: variedRng() });
    const trail = spec({ count: 3, speed: [10, 20], colors: ['#ff0000', '#00ff00'] });
    const before = JSON.stringify(trail);
    for (let frame = 0; frame < 10; frame++) {
      trail.x = frame;
      particles.emit(trail);
    }
    expect(JSON.stringify({ ...trail, x: 0 })).toBe(before);
    expect(particles.count).toBe(30);
  });

  it('takes all its randomness from the supplied stream', () => {
    const globalRandom = vi.spyOn(Math, 'random');
    const next = vi.fn(() => 0.5);
    const particles = new Particles({ rng: rngFrom(next) });
    particles.emit(spec({ count: 20, speed: [1, 2], colors: ['#ff0000', '#00ff00'] }));
    particles.update(1 / 60);
    particles.draw(fakeContext().g);
    expect(next).toHaveBeenCalled();
    expect(globalRandom).not.toHaveBeenCalled();
  });

  it('gives the same particles for the same random numbers', () => {
    const run = (): Drawn[] => {
      const particles = new Particles({ rng: variedRng() });
      particles.emit(
        spec({ count: 40, speed: [20, 90], life: [0.5, 2], gravity: { x: 0, y: 50 } }),
      );
      for (let step = 0; step < 20; step++) particles.update(1 / 60);
      return drawAll(particles);
    };
    expect(run()).toEqual(run());
  });
});

describe('Particles budget', () => {
  it('scales emit counts by the budget', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 1000 });
    particles.setBudget(0.4);
    particles.emit(spec({ count: 10 }));
    expect(particles.count).toBe(4);
    particles.setBudget(1);
    particles.emit(spec({ count: 10 }));
    expect(particles.count).toBe(14);
  });

  it('emits nothing at a budget of zero', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.setBudget(0);
    particles.emit(spec({ count: 50 }));
    expect(particles.count).toBe(0);
  });

  it('keeps the budget between 0 and 1 and ignores not-a-number', () => {
    const particles = new Particles({ rng: constantRng(0.5), capacity: 1000 });
    particles.setBudget(7);
    particles.emit(spec({ count: 10 }));
    expect(particles.count).toBe(10);

    particles.setBudget(0.5);
    particles.setBudget(Number.NaN);
    particles.emit(spec({ count: 10 }));
    expect(particles.count).toBe(15);

    particles.setBudget(-3);
    particles.emit(spec({ count: 10 }));
    expect(particles.count).toBe(15);
  });

  it('rounds a fractional count up or down at random', () => {
    const lucky = new Particles({ rng: constantRng(0.3) });
    lucky.setBudget(0.4);
    lucky.emit(spec({ count: 1 }));
    expect(lucky.count).toBe(1);

    const unlucky = new Particles({ rng: constantRng(0.5) });
    unlucky.setBudget(0.4);
    unlucky.emit(spec({ count: 1 }));
    expect(unlucky.count).toBe(0);
  });

  it('keeps a one-per-frame trail alive at a low budget instead of rounding it to nothing', () => {
    const particles = new Particles({ rng: variedRng(), capacity: 4096 });
    particles.setBudget(0.4);
    for (let frame = 0; frame < 2000; frame++) particles.emit(spec({ count: 1 }));
    // 40% of 2000, give or take chance.
    expect(particles.count).toBeGreaterThan(700);
    expect(particles.count).toBeLessThan(900);
  });

  it('accepts fractional counts directly', () => {
    const particles = new Particles({ rng: constantRng(0.3) });
    particles.emit(spec({ count: 2.5 }));
    expect(particles.count).toBe(3);
  });
});

describe('Particles motion', () => {
  it('sends particles along `angle` at `speed`', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 10, y: 20, speed: 100, angle: 0 }));
    particles.update(0.5);
    const right = drawOne(particles);
    expect(right.x).toBeCloseTo(60, 3);
    expect(right.y).toBeCloseTo(20, 3);

    particles.clear();
    particles.emit(spec({ x: 10, y: 20, speed: 100, angle: Math.PI / 2 }));
    particles.update(0.5);
    const down = drawOne(particles);
    expect(down.x).toBeCloseTo(10, 3);
    expect(down.y).toBeCloseTo(70, 3);
  });

  it('fans directions out over `spread`, centred on `angle`', () => {
    // The lowest random number gives one edge of the fan: a quarter turn before `angle`.
    const edge = new Particles({ rng: constantRng(0) });
    edge.emit(spec({ speed: 100, angle: 0, spread: Math.PI }));
    edge.update(0.5);
    const up = drawOne(edge);
    expect(up.x).toBeCloseTo(0, 3);
    expect(up.y).toBeCloseTo(-50, 3);

    const narrow = new Particles({ rng: variedRng() });
    narrow.emit(spec({ count: 100, speed: 100, angle: 0, spread: 0.2 }));
    narrow.update(0.5);
    for (const drawn of drawAll(narrow)) {
      expect(Math.abs(Math.atan2(drawn.y, drawn.x))).toBeLessThanOrEqual(0.1 + 1e-6);
    }
  });

  it('emits in every direction by default', () => {
    const particles = new Particles({ rng: variedRng() });
    particles.emit(spec({ count: 200, speed: 100 }));
    particles.update(0.5);
    const quadrants = new Set(drawAll(particles).map((d) => `${d.x > 0}/${d.y > 0}`));
    expect(quadrants.size).toBe(4);
  });

  it('picks speed and lifetime from their ranges', () => {
    const slowShort = new Particles({ rng: constantRng(0) });
    slowShort.emit(spec({ speed: [100, 200], angle: 0, spread: 0, life: [1, 3] }));
    slowShort.update(0.5);
    expect(drawOne(slowShort).x).toBeCloseTo(50, 3);
    slowShort.update(0.5);
    expect(slowShort.count).toBe(0);

    const middle = new Particles({ rng: constantRng(0.5) });
    middle.emit(spec({ speed: [100, 200], angle: 0, spread: 0, life: [1, 3] }));
    middle.update(0.5);
    expect(drawOne(middle).x).toBeCloseTo(75, 3);
    middle.update(1);
    expect(middle.count).toBe(1);
    middle.update(0.5);
    expect(middle.count).toBe(0);
  });

  it('accelerates particles with gravity', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ gravity: { x: 0, y: 100 } }));
    for (let step = 0; step < 60; step++) particles.update(1 / 60);
    const fallen = drawOne(particles);
    // Half of 100 px/s^2 times one second squared; stepping adds a little.
    expect(fallen.y).toBeGreaterThan(49);
    expect(fallen.y).toBeLessThan(52);
    expect(fallen.x).toBeCloseTo(0, 3);
  });

  it('applies gravity along both axes', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ gravity: { x: -40, y: 100 } }));
    for (let step = 0; step < 60; step++) particles.update(1 / 60);
    const blown = drawOne(particles);
    expect(blown.x).toBeGreaterThan(-21);
    expect(blown.x).toBeLessThan(-19.5);
    expect(blown.y).toBeGreaterThan(49);
  });

  it('slows particles down with drag without ever reversing them', () => {
    const free = new Particles({ rng: constantRng(0.5) });
    const dragged = new Particles({ rng: constantRng(0.5) });
    const heavy = new Particles({ rng: constantRng(0.5) });
    free.emit(spec({ speed: 100 }));
    dragged.emit(spec({ speed: 100, drag: 1 }));
    heavy.emit(spec({ speed: 100, drag: 1000 }));
    let previousHeavyX = 0;
    for (let step = 0; step < 60; step++) {
      free.update(1 / 60);
      dragged.update(1 / 60);
      heavy.update(1 / 60);
      const heavyX = drawOne(heavy).x;
      expect(heavyX).toBeGreaterThanOrEqual(previousHeavyX);
      previousHeavyX = heavyX;
    }
    expect(drawOne(free).x).toBeCloseTo(100, 2);
    // Exponential decay: 100 * (1 - 1/e) is about 63.
    expect(drawOne(dragged).x).toBeGreaterThan(60);
    expect(drawOne(dragged).x).toBeLessThan(66);
    expect(previousHeavyX).toBeLessThan(1);
  });

  it('ignores zero, negative and not-a-number time steps', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ speed: 100, life: [1, 1] }));
    particles.update(0);
    particles.update(-1);
    particles.update(Number.NaN);
    expect(particles.count).toBe(1);
    expect(drawOne(particles).x).toBe(0);
  });
});

describe('Particles drawing', () => {
  it('draws a dot as a circle `size` across', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 10, y: 20, size: [8, 8], colors: '#ff8800' }));
    expect(drawOne(particles)).toMatchObject({
      kind: 'dot',
      x: 10,
      y: 20,
      size: 8,
      color: '#ff8800',
      alpha: 1,
      blend: 'source-over',
    });
  });

  it('draws a dot too small to look round as a cheaper square', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 10, y: 20, size: [1.5, 1.5] }));
    expect(drawOne(particles)).toMatchObject({ kind: 'square', x: 10, y: 20, size: 1.5 });
  });

  it('draws a square centred on the particle', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 10, y: 20, size: [6, 6], shape: 'square' }));
    expect(drawOne(particles)).toMatchObject({ kind: 'square', x: 10, y: 20, size: 6 });
  });

  it('draws a ring as a circle outline', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 10, y: 20, size: [40, 40], shape: 'ring', colors: '#00ffff' }));
    const ring = drawOne(particles);
    expect(ring).toMatchObject({ kind: 'ring', x: 10, y: 20, size: 40, color: '#00ffff' });
    expect(ring.lineWidth).toBeGreaterThan(1);
    expect(ring.lineWidth).toBeLessThanOrEqual(3);
  });

  it('draws a spark as a round-capped streak that trails behind its motion', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 10, y: 20, speed: 100, angle: 0, size: [3, 3], shape: 'spark' }));
    const spark = drawOne(particles);
    expect(spark).toMatchObject({ kind: 'spark', x: 10, y: 20, size: 3, lineCap: 'round' });
    expect(spark.tailX).toBeLessThan(10);
    expect(spark.tailX).toBeGreaterThan(0);
    expect(spark.tailY).toBeCloseTo(20, 3);
  });

  it('changes size from start to end over the lifetime', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ size: [10, 2], life: [1, 1] }));
    expect(drawOne(particles).size).toBe(10);
    particles.update(0.5);
    expect(drawOne(particles).size).toBeCloseTo(6, 4);
    particles.update(0.25);
    expect(drawOne(particles).size).toBeCloseTo(4, 4);
  });

  it('treats a negative size as zero', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ size: [-10, 10], life: [1, 1], shape: 'square' }));
    particles.update(0.5);
    // Half-way from 0 (not from -10) to 10.
    expect(drawOne(particles).size).toBeCloseTo(5, 4);
  });

  it('fades out over the lifetime by default', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ life: [1, 1] }));
    expect(drawOne(particles).alpha).toBe(1);
    particles.update(0.25);
    expect(drawOne(particles).alpha).toBeCloseTo(0.75, 5);
    particles.update(0.5);
    expect(drawOne(particles).alpha).toBeCloseTo(0.25, 5);
  });

  it("fades in and out again with fade 'inout'", () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ life: [1, 1], fade: 'inout' }));
    expect(drawAll(particles)).toEqual([]); // fully transparent at birth
    particles.update(0.25);
    expect(drawOne(particles).alpha).toBeCloseTo(0.75, 5);
    particles.update(0.25);
    expect(drawOne(particles).alpha).toBeCloseTo(1, 5);
    particles.update(0.25);
    expect(drawOne(particles).alpha).toBeCloseTo(0.75, 5);
  });

  it('skips particles that are too faint or too small to see', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ life: [1, 1] }));
    particles.emit(spec({ size: [0, 0] }));
    particles.emit(spec({ size: [-4, -4] }));
    particles.update(0.995);
    expect(particles.count).toBe(3);
    expect(drawAll(particles)).toEqual([]);
  });

  it('multiplies its fade with the globalAlpha already set on the context', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ life: [1, 1] }));
    particles.update(0.5);
    const drawn = drawAll(particles, 0.5);
    expect(drawn[0]?.alpha).toBeCloseTo(0.25, 5);
  });

  it('draws additive particles with the "lighter" blend mode', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 1, additive: true }));
    particles.emit(spec({ x: 2 }));
    particles.emit(spec({ x: 3, additive: true }));
    const blends = drawAll(particles).map((drawn) => [drawn.x, drawn.blend]);
    expect(blends).toEqual([
      [1, 'lighter'],
      [2, 'source-over'],
      [3, 'lighter'],
    ]);
  });

  it('leaves the context exactly as it found it', () => {
    const particles = new Particles({ rng: variedRng() });
    particles.emit(spec({ count: 5, additive: true, colors: '#ff0000' }));
    particles.emit(spec({ count: 5, shape: 'spark', speed: 50, colors: '#00ff00' }));
    particles.emit(spec({ count: 5, shape: 'ring', size: [30, 60], colors: '#0000ff' }));
    const fake = fakeContext(0.8);
    const before = { ...fake.state };
    particles.draw(fake.g);
    expect(fake.drawn.length).toBe(15);
    expect(fake.state).toEqual(before);
    expect(fake.saves).toBe(1);
    expect(fake.restores).toBe(1);
  });

  it('does not touch the context at all when there is nothing to draw', () => {
    const fake = fakeContext();
    new Particles({ rng: constantRng(0.5) }).draw(fake.g);
    expect(fake.saves).toBe(0);
    expect(fake.assignments).toEqual({});
  });

  it('sets a colour or blend mode only when it differs from the previous particle', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ count: 20, shape: 'square', colors: '#ff0000' }));
    particles.emit(spec({ count: 20, shape: 'square', colors: '#00ff00' }));
    particles.emit(spec({ count: 20, shape: 'ring', size: [20, 20], colors: '#0000ff' }));
    const fake = fakeContext();
    particles.draw(fake.g);
    expect(fake.drawn.length).toBe(60);
    expect(fake.assignments.fillStyle).toBe(2);
    expect(fake.assignments.strokeStyle).toBe(1);
    expect(fake.assignments.globalCompositeOperation).toBe(1);
  });

  it('picks a colour for every particle from a list', () => {
    const palette = ['#ff0000', '#00ff00', '#0000ff'];
    const particles = new Particles({ rng: variedRng() });
    particles.emit(spec({ count: 90, colors: palette }));
    const used = new Set(drawAll(particles).map((drawn) => drawn.color));
    expect([...used].sort()).toEqual([...palette].sort());

    const first = new Particles({ rng: constantRng(0) });
    first.emit(spec({ colors: palette }));
    expect(drawOne(first).color).toBe('#ff0000');

    const last = new Particles({ rng: constantRng(0.999) });
    last.emit(spec({ colors: palette }));
    expect(drawOne(last).color).toBe('#0000ff');
  });

  it('draws every outlined particle in its own colour', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 1, shape: 'ring', size: [20, 20], colors: '#ff0000' }));
    particles.emit(spec({ x: 2, shape: 'ring', size: [20, 20], colors: '#00ff00' }));
    particles.emit(spec({ x: 3, shape: 'spark', speed: 50, colors: '#0000ff' }));
    particles.emit(spec({ x: 4, shape: 'dot', colors: '#ffff00' }));
    particles.emit(spec({ x: 5, shape: 'spark', speed: 50, colors: '#ff0000' }));
    expect(drawAll(particles).map((drawn) => [drawn.x, drawn.kind, drawn.color])).toEqual([
      [1, 'ring', '#ff0000'],
      [2, 'ring', '#00ff00'],
      [3, 'spark', '#0000ff'],
      [4, 'dot', '#ffff00'],
      [5, 'spark', '#ff0000'],
    ]);
  });

  it('falls back to white for an empty colour list', () => {
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ colors: [] }));
    expect(drawOne(particles).color).toBe('#ffffff');
  });

  it('draws a full circle for dots and rings', () => {
    const arcs: number[][] = [];
    const fake = fakeContext();
    const g = new Proxy(fake.g, {
      get(target, property: string) {
        if (property === 'arc') {
          return (...args: number[]) => {
            arcs.push(args);
          };
        }
        return (target as unknown as Record<string, unknown>)[property];
      },
    });
    const particles = new Particles({ rng: constantRng(0.5) });
    particles.emit(spec({ x: 1, y: 2, size: [8, 8] }));
    particles.draw(g);
    expect(arcs).toEqual([[1, 2, 4, 0, TAU]]);
  });
});
