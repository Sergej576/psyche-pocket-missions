import { describe, expect, it } from 'vitest';
import type { Rect, Vec2 } from './api';
import {
  add,
  addInto,
  addScaledInto,
  angleDelta,
  approach,
  clamp,
  clamp01,
  DEG_TO_RAD,
  damp,
  distance,
  distanceSq,
  dot,
  formatClock,
  formatNumber,
  fromAngle,
  fromAngleInto,
  insetRect,
  insetRectInto,
  inverseLerp,
  length,
  lengthSq,
  lerp,
  lerpAngle,
  normalize,
  normalizeInto,
  RAD_TO_DEG,
  rectCenter,
  rectCenterInto,
  rectContains,
  remap,
  rotate,
  rotateInto,
  roundTo,
  scale,
  scaleInto,
  sign0,
  smoothstep,
  sub,
  subInto,
  TAU,
  vec,
  wrapAngle,
} from './math';

const PI = Math.PI;

describe('constants', () => {
  it('defines a full turn and the degree conversions', () => {
    expect(TAU).toBe(2 * PI);
    expect(180 * DEG_TO_RAD).toBeCloseTo(PI, 12);
    expect(90 * DEG_TO_RAD).toBeCloseTo(PI / 2, 12);
    expect(PI * RAD_TO_DEG).toBeCloseTo(180, 10);
    expect(DEG_TO_RAD * RAD_TO_DEG).toBeCloseTo(1, 12);
  });
});

describe('clamp and clamp01', () => {
  it('limits a value to a range', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp(0, 0, 10)).toBe(0);
    expect(clamp(10, 0, 10)).toBe(10);
    expect(clamp(-7, -5, -2)).toBe(-5);
    expect(clamp(3, 3, 3)).toBe(3);
  });

  it('handles infinities', () => {
    expect(clamp(Number.POSITIVE_INFINITY, 0, 10)).toBe(10);
    expect(clamp(Number.NEGATIVE_INFINITY, 0, 10)).toBe(0);
    expect(clamp(5, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(5);
  });

  it('limits a value to 0..1', () => {
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(-0.1)).toBe(0);
    expect(clamp01(1.1)).toBe(1);
    expect(clamp01(0)).toBe(0);
    expect(clamp01(1)).toBe(1);
  });
});

describe('lerp, inverseLerp and remap', () => {
  it('interpolates between two numbers', () => {
    expect(lerp(10, 20, 0)).toBe(10);
    expect(lerp(10, 20, 1)).toBe(20);
    expect(lerp(10, 20, 0.5)).toBe(15);
    expect(lerp(20, 10, 0.25)).toBe(17.5);
    expect(lerp(-4, 4, 0.5)).toBe(0);
  });

  it('extrapolates outside 0..1', () => {
    expect(lerp(10, 20, 1.5)).toBe(25);
    expect(lerp(10, 20, -0.5)).toBe(5);
  });

  it('finds the fraction of a value between two numbers', () => {
    expect(inverseLerp(10, 20, 10)).toBe(0);
    expect(inverseLerp(10, 20, 20)).toBe(1);
    expect(inverseLerp(10, 20, 15)).toBe(0.5);
    expect(inverseLerp(20, 10, 12.5)).toBe(0.75);
    expect(inverseLerp(10, 20, 25)).toBe(1.5);
  });

  it('returns 0 instead of dividing by zero', () => {
    expect(inverseLerp(5, 5, 5)).toBe(0);
    expect(inverseLerp(5, 5, 99)).toBe(0);
  });

  it('is the inverse of lerp', () => {
    for (const t of [0, 0.1, 0.5, 0.9, 1]) {
      expect(inverseLerp(-3, 9, lerp(-3, 9, t))).toBeCloseTo(t, 12);
    }
  });

  it('converts a value from one range to another', () => {
    expect(remap(5, 0, 10, 100, 200)).toBe(150);
    expect(remap(0, 0, 10, 100, 200)).toBe(100);
    expect(remap(10, 0, 10, 100, 200)).toBe(200);
    expect(remap(2, 0, 10, 1, 0)).toBeCloseTo(0.8, 12);
    expect(remap(75, 50, 100, -1, 1)).toBe(0);
  });

  it('extrapolates by default and clamps on request', () => {
    expect(remap(15, 0, 10, 100, 200)).toBe(250);
    expect(remap(-5, 0, 10, 100, 200)).toBe(50);
    expect(remap(15, 0, 10, 100, 200, true)).toBe(200);
    expect(remap(-5, 0, 10, 100, 200, true)).toBe(100);
    expect(remap(15, 0, 10, 200, 100, true)).toBe(100);
    expect(remap(5, 0, 10, 100, 200, true)).toBe(150);
  });

  it('maps everything to the start of the output when the input range is empty', () => {
    expect(remap(3, 7, 7, 100, 200)).toBe(100);
  });
});

describe('smoothstep', () => {
  it('is 0 before the first edge and 1 after the second', () => {
    expect(smoothstep(2, 4, 1)).toBe(0);
    expect(smoothstep(2, 4, 2)).toBe(0);
    expect(smoothstep(2, 4, 4)).toBe(1);
    expect(smoothstep(2, 4, 9)).toBe(1);
  });

  it('follows the S-curve in between', () => {
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
    expect(smoothstep(0, 1, 0.25)).toBeCloseTo(0.15625, 12);
    expect(smoothstep(0, 1, 0.75)).toBeCloseTo(0.84375, 12);
    expect(smoothstep(10, 20, 15)).toBe(0.5);
  });

  it('rises steadily and starts and ends flat', () => {
    let previous = 0;
    for (let i = 1; i <= 100; i++) {
      const value = smoothstep(0, 1, i / 100);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    expect(smoothstep(0, 1, 0.01)).toBeLessThan(0.001);
    expect(smoothstep(0, 1, 0.99)).toBeGreaterThan(0.999);
  });

  it('works as a falling edge when the edges are swapped', () => {
    expect(smoothstep(4, 2, 5)).toBe(0);
    expect(smoothstep(4, 2, 1)).toBe(1);
    expect(smoothstep(4, 2, 3)).toBe(0.5);
  });

  it('becomes a hard step when both edges are equal', () => {
    expect(smoothstep(3, 3, 2.9)).toBe(0);
    expect(smoothstep(3, 3, 3)).toBe(1);
    expect(smoothstep(3, 3, 3.1)).toBe(1);
  });
});

describe('damp', () => {
  it('closes about 63 % of the gap after 1 / lambda seconds', () => {
    expect(damp(0, 100, 4, 0.25)).toBeCloseTo(100 * (1 - Math.exp(-1)), 10);
  });

  it('gives the same result for one big step and many small ones', () => {
    const lambda = 6;
    const oneStep = damp(10, 50, lambda, 0.5);
    let manySteps = 10;
    for (let i = 0; i < 30; i++) manySteps = damp(manySteps, 50, lambda, 1 / 60);
    let fewSteps = 10;
    for (let i = 0; i < 15; i++) fewSteps = damp(fewSteps, 50, lambda, 1 / 30);
    expect(manySteps).toBeCloseTo(oneStep, 9);
    expect(fewSteps).toBeCloseTo(oneStep, 9);
  });

  it('does not move when no time passes or the speed is zero', () => {
    expect(damp(3, 8, 5, 0)).toBe(3);
    expect(damp(3, 8, 0, 1)).toBe(3);
  });

  it('arrives at the target, without overshooting, for a huge step', () => {
    expect(damp(3, 8, 5, 1000)).toBe(8);
    expect(damp(8, 3, 5, 1000)).toBe(3);
  });

  it('never overshoots on the way', () => {
    let value = 0;
    for (let i = 0; i < 200; i++) {
      const next = damp(value, 10, 9, 1 / 60);
      expect(next).toBeGreaterThanOrEqual(value);
      expect(next).toBeLessThanOrEqual(10);
      value = next;
    }
    expect(value).toBeCloseTo(10, 6);
  });
});

describe('approach', () => {
  it('moves towards the target by the given amount', () => {
    expect(approach(0, 10, 3)).toBe(3);
    expect(approach(10, 0, 3)).toBe(7);
    expect(approach(-5, -9, 1.5)).toBe(-6.5);
  });

  it('stops exactly at the target', () => {
    expect(approach(8, 10, 3)).toBe(10);
    expect(approach(12, 10, 3)).toBe(10);
    expect(approach(7, 10, 3)).toBe(10);
    expect(approach(10, 10, 3)).toBe(10);
  });

  it('stays put with a step of zero', () => {
    expect(approach(4, 10, 0)).toBe(4);
    expect(approach(10, 10, 0)).toBe(10);
  });

  it('reaches the target in the expected number of steps', () => {
    let value = 0;
    let steps = 0;
    while (value !== 1 && steps < 1000) {
      value = approach(value, 1, 0.3);
      steps++;
    }
    expect(steps).toBe(4);
  });
});

describe('roundTo', () => {
  it('rounds to the nearest multiple of a whole step', () => {
    expect(roundTo(37, 5)).toBe(35);
    expect(roundTo(38, 5)).toBe(40);
    expect(roundTo(-37, 5)).toBe(-35);
    expect(roundTo(100, 16)).toBe(96);
    expect(roundTo(7.4, 1)).toBe(7);
    expect(roundTo(7.5, 1)).toBe(8);
  });

  it('gives clean decimals for decimal steps', () => {
    expect(roundTo(0.34, 0.1)).toBe(0.3);
    expect(roundTo(0.36, 0.1)).toBe(0.4);
    expect(roundTo(0.07, 0.01)).toBe(0.07);
    expect(roundTo(1.2345, 0.01)).toBe(1.23);
    expect(roundTo(2.68, 0.05)).toBe(2.7);
    expect(roundTo(2.66, 0.05)).toBe(2.65);
    expect(roundTo(0.71, 0.2)).toBe(0.8);
    expect(roundTo(-0.34, 0.1)).toBe(-0.3);
    expect(roundTo(9.87654, 0.001)).toBe(9.877);
  });

  it('handles steps that are exact in binary', () => {
    expect(roundTo(0.3, 0.25)).toBe(0.25);
    expect(roundTo(0.4, 0.25)).toBe(0.5);
    expect(roundTo(6, 2.5)).toBe(5);
    expect(roundTo(7, 2.5)).toBe(7.5);
  });

  it('handles steps that are not one over a whole number', () => {
    expect(roundTo(1, 0.3)).toBeCloseTo(0.9, 12);
    expect(roundTo(1, 0.75)).toBe(0.75);
  });

  it('returns the value unchanged for an unusable step', () => {
    expect(roundTo(3.7, 0)).toBe(3.7);
    expect(roundTo(3.7, -1)).toBe(3.7);
    expect(roundTo(3.7, Number.NaN)).toBe(3.7);
    expect(roundTo(3.7, Number.POSITIVE_INFINITY)).toBe(3.7);
  });
});

describe('sign0', () => {
  it('returns -1, 0 or 1', () => {
    expect(sign0(12.5)).toBe(1);
    expect(sign0(-0.001)).toBe(-1);
    expect(sign0(0)).toBe(0);
    expect(sign0(Number.POSITIVE_INFINITY)).toBe(1);
    expect(sign0(Number.NEGATIVE_INFINITY)).toBe(-1);
  });

  it('returns a plain 0 for negative zero and NaN, unlike Math.sign', () => {
    expect(Object.is(sign0(-0), 0)).toBe(true);
    expect(Object.is(sign0(Number.NaN), 0)).toBe(true);
  });
});

describe('wrapAngle', () => {
  it('leaves angles that are already in range untouched', () => {
    for (const angle of [0, 0.1, -0.1, 1, -3, PI, -PI, PI / 2]) {
      expect(wrapAngle(angle)).toBe(angle);
    }
  });

  it('brings larger angles back into -PI..PI', () => {
    expect(wrapAngle(PI + 0.5)).toBeCloseTo(-PI + 0.5, 12);
    expect(wrapAngle(-PI - 0.5)).toBeCloseTo(PI - 0.5, 12);
    expect(wrapAngle(TAU)).toBeCloseTo(0, 12);
    expect(wrapAngle(-TAU)).toBeCloseTo(0, 12);
    expect(wrapAngle(TAU + 1)).toBeCloseTo(1, 12);
    expect(wrapAngle(5 * TAU - 2)).toBeCloseTo(-2, 10);
    expect(wrapAngle(-7 * TAU + 3)).toBeCloseTo(3, 10);
  });

  it('always lands in range and keeps the direction', () => {
    for (let i = -2000; i <= 2000; i++) {
      const angle = i * 0.0371;
      const wrapped = wrapAngle(angle);
      expect(wrapped).toBeGreaterThanOrEqual(-PI);
      expect(wrapped).toBeLessThanOrEqual(PI);
      expect(Math.cos(wrapped)).toBeCloseTo(Math.cos(angle), 9);
      expect(Math.sin(wrapped)).toBeCloseTo(Math.sin(angle), 9);
    }
  });

  it('gives the same result when applied twice', () => {
    for (const angle of [10, -10, 3 * PI, -3 * PI, 100.5, PI + 1e-9]) {
      const once = wrapAngle(angle);
      expect(wrapAngle(once)).toBe(once);
    }
  });
});

describe('angleDelta and lerpAngle', () => {
  it('finds the shortest turn between two angles', () => {
    expect(angleDelta(0, 1)).toBe(1);
    expect(angleDelta(1, 0)).toBe(-1);
    expect(angleDelta(350 * DEG_TO_RAD, 10 * DEG_TO_RAD)).toBeCloseTo(20 * DEG_TO_RAD, 12);
    expect(angleDelta(10 * DEG_TO_RAD, 350 * DEG_TO_RAD)).toBeCloseTo(-20 * DEG_TO_RAD, 12);
    expect(angleDelta(-3, 3)).toBeCloseTo(6 - TAU, 12);
  });

  it('ignores whole turns', () => {
    expect(angleDelta(0.5, 0.5 + 3 * TAU)).toBeCloseTo(0, 10);
    expect(angleDelta(0.5 - 4 * TAU, 1.5)).toBeCloseTo(1, 10);
  });

  it('never reports more than half a turn', () => {
    for (let i = 0; i < 200; i++) {
      const delta = angleDelta(i * 0.731, i * -1.913);
      expect(Math.abs(delta)).toBeLessThanOrEqual(PI);
    }
  });

  it('interpolates along the shorter way round', () => {
    const from = 350 * DEG_TO_RAD;
    const to = 10 * DEG_TO_RAD;
    expect(lerpAngle(from, to, 0)).toBe(from);
    expect(lerpAngle(from, to, 0.5) * RAD_TO_DEG).toBeCloseTo(360, 9);
    expect(lerpAngle(from, to, 1) * RAD_TO_DEG).toBeCloseTo(370, 9);
    expect(lerpAngle(to, from, 0.5) * RAD_TO_DEG).toBeCloseTo(0, 9);
  });

  it('behaves like lerp when no wrap is involved', () => {
    expect(lerpAngle(0.2, 1.2, 0.25)).toBeCloseTo(0.45, 12);
    expect(lerpAngle(1.2, 0.2, 0.25)).toBeCloseTo(0.95, 12);
  });
});

describe('vectors that return a new object', () => {
  it('creates vectors', () => {
    expect(vec(3, 4)).toEqual({ x: 3, y: 4 });
    expect(vec()).toEqual({ x: 0, y: 0 });
    expect(vec(5)).toEqual({ x: 5, y: 0 });
    expect(vec()).not.toBe(vec());
  });

  it('adds, subtracts and scales', () => {
    const a: Vec2 = { x: 1, y: 2 };
    const b: Vec2 = { x: 10, y: -4 };
    expect(add(a, b)).toEqual({ x: 11, y: -2 });
    expect(sub(a, b)).toEqual({ x: -9, y: 6 });
    expect(scale(a, 3)).toEqual({ x: 3, y: 6 });
    expect(scale(b, -0.5)).toEqual({ x: -5, y: 2 });
  });

  it('does not change its inputs', () => {
    const a = Object.freeze({ x: 3, y: 4 });
    const b = Object.freeze({ x: 1, y: 1 });
    add(a, b);
    sub(a, b);
    scale(a, 2);
    normalize(a);
    rotate(a, 1);
    expect(a).toEqual({ x: 3, y: 4 });
    expect(add(a, b)).not.toBe(a);
    expect(normalize(a)).not.toBe(a);
  });

  it('measures lengths and distances', () => {
    expect(length({ x: 3, y: 4 })).toBe(5);
    expect(lengthSq({ x: 3, y: 4 })).toBe(25);
    expect(length({ x: 0, y: 0 })).toBe(0);
    expect(distance({ x: 1, y: 1 }, { x: 4, y: 5 })).toBe(5);
    expect(distanceSq({ x: 1, y: 1 }, { x: 4, y: 5 })).toBe(25);
    expect(distance({ x: -2, y: 7 }, { x: -2, y: 7 })).toBe(0);
    expect(distance({ x: 1, y: 2 }, { x: 5, y: 9 })).toBe(distance({ x: 5, y: 9 }, { x: 1, y: 2 }));
  });

  it('normalizes to length 1 and keeps the direction', () => {
    const unit = normalize({ x: 3, y: 4 });
    expect(unit.x).toBeCloseTo(0.6, 12);
    expect(unit.y).toBeCloseTo(0.8, 12);
    expect(length(normalize({ x: -123.4, y: 0.001 }))).toBeCloseTo(1, 12);
  });

  it('normalizes the zero vector to zero, not NaN', () => {
    expect(normalize({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(normalize({ x: Number.NaN, y: 1 })).toEqual({ x: 0, y: 0 });
  });

  it('computes the dot product', () => {
    expect(dot({ x: 1, y: 2 }, { x: 3, y: 4 })).toBe(11);
    expect(dot({ x: 1, y: 0 }, { x: 0, y: 1 })).toBe(0);
    expect(dot({ x: 1, y: 0 }, { x: -1, y: 0 })).toBe(-1);
  });

  it('rotates clockwise on screen (x towards y)', () => {
    const quarter = rotate({ x: 1, y: 0 }, PI / 2);
    expect(quarter.x).toBeCloseTo(0, 12);
    expect(quarter.y).toBeCloseTo(1, 12);
    const half = rotate({ x: 2, y: 3 }, PI);
    expect(half.x).toBeCloseTo(-2, 12);
    expect(half.y).toBeCloseTo(-3, 12);
    expect(rotate({ x: 2, y: 3 }, 0)).toEqual({ x: 2, y: 3 });
  });

  it('keeps the length when rotating', () => {
    for (let i = 0; i < 50; i++) {
      expect(length(rotate({ x: 3, y: -4 }, i * 0.37))).toBeCloseTo(5, 10);
    }
  });

  it('builds a vector from an angle', () => {
    expect(fromAngle(0)).toEqual({ x: 1, y: 0 });
    const down = fromAngle(PI / 2, 3);
    expect(down.x).toBeCloseTo(0, 12);
    expect(down.y).toBeCloseTo(3, 12);
    const diagonal = fromAngle(PI / 4, Math.SQRT2);
    expect(diagonal.x).toBeCloseTo(1, 12);
    expect(diagonal.y).toBeCloseTo(1, 12);
    expect(Math.atan2(fromAngle(2.2).y, fromAngle(2.2).x)).toBeCloseTo(2.2, 12);
  });
});

describe('vectors that write into `out`', () => {
  it('writes the result into out and returns out', () => {
    const out = vec();
    expect(addInto(out, { x: 1, y: 2 }, { x: 3, y: 4 })).toBe(out);
    expect(out).toEqual({ x: 4, y: 6 });
    expect(subInto(out, { x: 1, y: 2 }, { x: 3, y: 5 })).toBe(out);
    expect(out).toEqual({ x: -2, y: -3 });
    expect(scaleInto(out, { x: 1, y: 2 }, 4)).toBe(out);
    expect(out).toEqual({ x: 4, y: 8 });
    expect(addScaledInto(out, { x: 1, y: 2 }, { x: 10, y: 20 }, 0.5)).toBe(out);
    expect(out).toEqual({ x: 6, y: 12 });
    expect(normalizeInto(out, { x: 0, y: -7 })).toBe(out);
    expect(out).toEqual({ x: 0, y: -1 });
    expect(fromAngleInto(out, 0, 5)).toBe(out);
    expect(out).toEqual({ x: 5, y: 0 });
    expect(rotateInto(out, { x: 0, y: 1 }, PI)).toBe(out);
    expect(out.x).toBeCloseTo(0, 12);
    expect(out.y).toBeCloseTo(-1, 12);
  });

  it('matches the versions that return a new object', () => {
    const a = { x: 2.5, y: -1.25 };
    const b = { x: -7, y: 3 };
    expect(addInto(vec(), a, b)).toEqual(add(a, b));
    expect(subInto(vec(), a, b)).toEqual(sub(a, b));
    expect(scaleInto(vec(), a, 1.7)).toEqual(scale(a, 1.7));
    expect(normalizeInto(vec(), a)).toEqual(normalize(a));
    expect(rotateInto(vec(), a, 0.9)).toEqual(rotate(a, 0.9));
    expect(fromAngleInto(vec(), 0.9, 4)).toEqual(fromAngle(0.9, 4));
    expect(fromAngleInto(vec(), 0.9)).toEqual(fromAngle(0.9));
  });

  it('works when out is one of the inputs', () => {
    const position = { x: 1, y: 2 };
    addInto(position, position, { x: 10, y: 10 });
    expect(position).toEqual({ x: 11, y: 12 });
    subInto(position, position, position);
    expect(position).toEqual({ x: 0, y: 0 });

    const doubled = { x: 3, y: 4 };
    addInto(doubled, doubled, doubled);
    expect(doubled).toEqual({ x: 6, y: 8 });

    const scaled = { x: 3, y: 4 };
    scaleInto(scaled, scaled, 2);
    expect(scaled).toEqual({ x: 6, y: 8 });

    const unit = { x: 3, y: 4 };
    normalizeInto(unit, unit);
    expect(unit.x).toBeCloseTo(0.6, 12);
    expect(unit.y).toBeCloseTo(0.8, 12);

    const turned = { x: 1, y: 0 };
    rotateInto(turned, turned, PI / 2);
    expect(turned.x).toBeCloseTo(0, 12);
    expect(turned.y).toBeCloseTo(1, 12);
  });

  it('integrates a position with addScaledInto', () => {
    const position = { x: 100, y: 50 };
    const velocity = { x: 60, y: -120 };
    for (let i = 0; i < 60; i++) addScaledInto(position, position, velocity, 1 / 60);
    expect(position.x).toBeCloseTo(160, 9);
    expect(position.y).toBeCloseTo(-70, 9);
    expect(velocity).toEqual({ x: 60, y: -120 });
  });

  it('does not change the inputs it only reads', () => {
    const a = Object.freeze({ x: 1, y: 2 });
    const b = Object.freeze({ x: 3, y: 4 });
    const out = vec();
    addInto(out, a, b);
    subInto(out, a, b);
    scaleInto(out, a, 2);
    addScaledInto(out, a, b, 2);
    normalizeInto(out, a);
    rotateInto(out, a, 1);
    expect(a).toEqual({ x: 1, y: 2 });
    expect(b).toEqual({ x: 3, y: 4 });
  });
});

describe('rectangles', () => {
  const rect: Rect = { x: 10, y: 20, width: 100, height: 50 };

  it('tests whether a point is inside', () => {
    expect(rectContains(rect, 50, 40)).toBe(true);
    expect(rectContains(rect, 9.9, 40)).toBe(false);
    expect(rectContains(rect, 50, 19.9)).toBe(false);
    expect(rectContains(rect, 110.1, 40)).toBe(false);
    expect(rectContains(rect, 50, 70.1)).toBe(false);
  });

  it('counts the left and top edges as inside, the right and bottom as outside', () => {
    expect(rectContains(rect, 10, 20)).toBe(true);
    expect(rectContains(rect, 109.999, 69.999)).toBe(true);
    expect(rectContains(rect, 110, 40)).toBe(false);
    expect(rectContains(rect, 50, 70)).toBe(false);
  });

  it('gives a shared edge to exactly one of two neighbouring rectangles', () => {
    const left: Rect = { x: 0, y: 0, width: 50, height: 50 };
    const right: Rect = { x: 50, y: 0, width: 50, height: 50 };
    expect(rectContains(left, 50, 10)).toBe(false);
    expect(rectContains(right, 50, 10)).toBe(true);
  });

  it('contains nothing when it has no size', () => {
    expect(rectContains({ x: 5, y: 5, width: 0, height: 10 }, 5, 6)).toBe(false);
    expect(rectContains({ x: 5, y: 5, width: 10, height: 0 }, 6, 5)).toBe(false);
  });

  it('finds the centre', () => {
    expect(rectCenter(rect)).toEqual({ x: 60, y: 45 });
    const out = vec();
    expect(rectCenterInto(out, rect)).toBe(out);
    expect(out).toEqual({ x: 60, y: 45 });
  });

  it('shrinks a rectangle on all sides', () => {
    expect(insetRect(rect, 10)).toEqual({ x: 20, y: 30, width: 80, height: 30 });
    expect(insetRect(rect, 0)).toEqual(rect);
    expect(insetRect(rect, 0)).not.toBe(rect);
  });

  it('takes separate horizontal and vertical amounts', () => {
    expect(insetRect(rect, 10, 5)).toEqual({ x: 20, y: 25, width: 80, height: 40 });
    expect(insetRect(rect, 0, 20)).toEqual({ x: 10, y: 40, width: 100, height: 10 });
  });

  it('grows a rectangle with negative amounts', () => {
    expect(insetRect(rect, -10)).toEqual({ x: 0, y: 10, width: 120, height: 70 });
  });

  it('collapses to the centre instead of turning inside out', () => {
    expect(insetRect(rect, 30)).toEqual({ x: 40, y: 45, width: 40, height: 0 });
    expect(insetRect(rect, 500)).toEqual({ x: 60, y: 45, width: 0, height: 0 });
  });

  it('writes into out, which may be the rectangle itself', () => {
    const out: Rect = { x: 0, y: 0, width: 0, height: 0 };
    expect(insetRectInto(out, rect, 10, 5)).toBe(out);
    expect(out).toEqual(insetRect(rect, 10, 5));

    const own: Rect = { x: 10, y: 20, width: 100, height: 50 };
    insetRectInto(own, own, 10);
    expect(own).toEqual({ x: 20, y: 30, width: 80, height: 30 });
  });

  it('accepts a frozen rectangle such as viewport.safe as input', () => {
    const frozen = Object.freeze({ x: 0, y: 0, width: 300, height: 600 });
    expect(insetRect(frozen, 16)).toEqual({ x: 16, y: 16, width: 268, height: 568 });
    expect(rectCenter(frozen)).toEqual({ x: 150, y: 300 });
  });
});

describe('formatClock', () => {
  it('formats minutes and seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(5)).toBe('0:05');
    expect(formatClock(59)).toBe('0:59');
    expect(formatClock(60)).toBe('1:00');
    expect(formatClock(75)).toBe('1:15');
    expect(formatClock(600)).toBe('10:00');
    expect(formatClock(3599)).toBe('59:59');
  });

  it('switches to hours from one hour on', () => {
    expect(formatClock(3600)).toBe('1:00:00');
    expect(formatClock(3725)).toBe('1:02:05');
    expect(formatClock(36000 + 59 * 60 + 59)).toBe('10:59:59');
    expect(formatClock(100 * 3600)).toBe('100:00:00');
  });

  it('cuts off fractions like a stopwatch', () => {
    expect(formatClock(59.999)).toBe('0:59');
    expect(formatClock(0.4)).toBe('0:00');
    expect(formatClock(61.5)).toBe('1:01');
    expect(formatClock(Math.ceil(0.4))).toBe('0:01');
  });

  it('shows 0:00 for negative and unusable input', () => {
    expect(formatClock(-1)).toBe('0:00');
    expect(formatClock(-0.5)).toBe('0:00');
    expect(formatClock(Number.NaN)).toBe('0:00');
    expect(formatClock(Number.POSITIVE_INFINITY)).toBe('0:00');
    expect(formatClock(Number.NEGATIVE_INFINITY)).toBe('0:00');
  });
});

describe('formatNumber', () => {
  it('groups digits in threes', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(7)).toBe('7');
    expect(formatNumber(999)).toBe('999');
    expect(formatNumber(1000)).toBe('1,000');
    expect(formatNumber(12345)).toBe('12,345');
    expect(formatNumber(123456)).toBe('123,456');
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(1234567890123)).toBe('1,234,567,890,123');
  });

  it('rounds to whole numbers by default', () => {
    expect(formatNumber(1234.4)).toBe('1,234');
    expect(formatNumber(1234.5)).toBe('1,235');
    expect(formatNumber(999.6)).toBe('1,000');
    expect(formatNumber(0.4)).toBe('0');
  });

  it('keeps the requested number of decimals', () => {
    expect(formatNumber(1234567.891, 2)).toBe('1,234,567.89');
    expect(formatNumber(1234.5, 2)).toBe('1,234.50');
    expect(formatNumber(0.126, 2)).toBe('0.13');
    expect(formatNumber(3, 1)).toBe('3.0');
    expect(formatNumber(999.999, 2)).toBe('1,000.00');
    expect(formatNumber(0.000012346, 8)).toBe('0.00001235');
  });

  it('does not put separators into the decimals', () => {
    expect(formatNumber(1.123456, 6)).toBe('1.123456');
    expect(formatNumber(1234.123456, 6)).toBe('1,234.123456');
  });

  it('formats negative numbers', () => {
    expect(formatNumber(-1)).toBe('-1');
    expect(formatNumber(-1234567)).toBe('-1,234,567');
    expect(formatNumber(-1234.567, 1)).toBe('-1,234.6');
    expect(formatNumber(-999)).toBe('-999');
  });

  it('never shows a negative zero', () => {
    expect(formatNumber(-0)).toBe('0');
    expect(formatNumber(-0.2)).toBe('0');
    expect(formatNumber(-0.001, 2)).toBe('0.00');
    expect(formatNumber(-0.006, 2)).toBe('-0.01');
  });

  it('treats unusable decimal counts as sensible ones', () => {
    expect(formatNumber(1234.567, -2)).toBe('1,235');
    expect(formatNumber(1234.567, Number.NaN)).toBe('1,235');
    expect(formatNumber(1234.567, 1.9)).toBe('1,234.6');
    expect(() => formatNumber(1.5, 500)).not.toThrow();
    expect(formatNumber(1.5, 500).startsWith('1.5')).toBe(true);
  });

  it('passes through values that are not finite numbers', () => {
    expect(formatNumber(Number.NaN)).toBe('NaN');
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('Infinity');
    expect(formatNumber(Number.NEGATIVE_INFINITY)).toBe('-Infinity');
  });

  it('handles numbers too large for fixed notation', () => {
    expect(formatNumber(1e21)).toBe('1e+21');
    expect(formatNumber(-1e21)).toBe('-1e+21');
    expect(formatNumber(1e20)).toBe('100,000,000,000,000,000,000');
  });

  it('does not depend on the locale', () => {
    // toLocaleString() would give "1.234.567,89" in German and "1 234 567,89" in French.
    expect(formatNumber(1234567.89, 2)).toBe('1,234,567.89');
  });
});
