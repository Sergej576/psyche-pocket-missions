import { describe, expect, it, vi } from 'vitest';
import { Shake } from './shake';

const DT = 1 / 60;

/** Runs `steps` fixed updates and records the offsets after each one. */
function record(shake: Shake, steps: number): Array<[number, number, number]> {
  const samples: Array<[number, number, number]> = [];
  for (let i = 0; i < steps; i++) {
    shake.update(DT);
    samples.push([shake.offsetX, shake.offsetY, shake.angle]);
  }
  return samples;
}

describe('Shake', () => {
  it('is at rest until trauma is added', () => {
    const shake = new Shake();
    shake.update(DT);
    expect(shake.trauma).toBe(0);
    expect(shake.offsetX).toBe(0);
    expect(shake.offsetY).toBe(0);
    expect(shake.angle).toBe(0);
  });

  it('accumulates trauma and caps it at 1', () => {
    const shake = new Shake();
    shake.add(0.3);
    shake.add(0.3);
    expect(shake.trauma).toBeCloseTo(0.6, 10);
    shake.add(0.9);
    expect(shake.trauma).toBe(1);
  });

  it('ignores negative and not-a-number trauma', () => {
    const shake = new Shake();
    shake.add(0.5);
    shake.add(-2);
    shake.add(Number.NaN);
    expect(shake.trauma).toBe(0.5);
  });

  it('moves once updated after an impact', () => {
    const shake = new Shake();
    shake.add(1);
    expect(shake.offsetX).toBe(0);
    const samples = record(shake, 10);
    expect(samples.some(([x]) => x !== 0)).toBe(true);
    expect(samples.some(([, y]) => y !== 0)).toBe(true);
    expect(samples.some(([, , angle]) => angle !== 0)).toBe(true);
  });

  it('drains trauma at the configured rate and comes to a complete rest', () => {
    const shake = new Shake({ decayPerSecond: 2 });
    shake.add(1);
    shake.update(0.25);
    expect(shake.trauma).toBeCloseTo(0.5, 10);
    shake.update(0.25);
    expect(shake.trauma).toBe(0);
    expect(Object.is(shake.offsetX, 0)).toBe(true);
    expect(Object.is(shake.offsetY, 0)).toBe(true);
    expect(Object.is(shake.angle, 0)).toBe(true);
  });

  it('scales the motion with trauma squared', () => {
    const full = new Shake({ decayPerSecond: 0 });
    const half = new Shake({ decayPerSecond: 0 });
    full.add(1);
    half.add(0.5);
    for (let i = 0; i < 20; i++) {
      full.update(DT);
      half.update(DT);
      expect(half.offsetX).toBeCloseTo(full.offsetX * 0.25, 10);
      expect(half.offsetY).toBeCloseTo(full.offsetY * 0.25, 10);
      expect(half.angle).toBeCloseTo(full.angle * 0.25, 10);
    }
  });

  it('never exceeds the configured maximums', () => {
    const shake = new Shake({ maxOffset: 8, maxAngle: 0.05, decayPerSecond: 0 });
    shake.add(1);
    for (const [x, y, angle] of record(shake, 600)) {
      expect(Math.abs(x)).toBeLessThanOrEqual(8);
      expect(Math.abs(y)).toBeLessThanOrEqual(8);
      expect(Math.abs(angle)).toBeLessThanOrEqual(0.05);
    }
  });

  it('uses most of the allowed range at full trauma', () => {
    const shake = new Shake({ maxOffset: 10, decayPerSecond: 0 });
    shake.add(1);
    const peak = Math.max(...record(shake, 600).map(([x]) => Math.abs(x)));
    expect(peak).toBeGreaterThan(7);
  });

  it('is deterministic and never touches the global random generator', () => {
    const random = vi.spyOn(Math, 'random');
    const a = new Shake();
    const b = new Shake();
    a.add(0.8);
    b.add(0.8);
    expect(record(a, 60)).toEqual(record(b, 60));
    expect(random).not.toHaveBeenCalled();
  });

  it('moves smoothly from one step to the next', () => {
    const shake = new Shake({ maxOffset: 10, decayPerSecond: 0 });
    shake.add(1);
    const samples = record(shake, 240);
    for (let i = 1; i < samples.length; i++) {
      const previous = samples[i - 1];
      const current = samples[i];
      if (previous === undefined || current === undefined) throw new Error('missing sample');
      // The fastest wave turns about 2 radians per step, so a step can never jump
      // by anything close to the full 20 px swing.
      expect(Math.abs(current[0] - previous[0])).toBeLessThan(13);
    }
  });

  it('moves x, y and rotation independently', () => {
    const shake = new Shake({ maxOffset: 1, maxAngle: 1, decayPerSecond: 0 });
    shake.add(1);
    const samples = record(shake, 120);
    expect(samples.some(([x, y]) => Math.abs(x - y) > 0.2)).toBe(true);
    expect(samples.some(([x, , angle]) => Math.abs(x - angle) > 0.2)).toBe(true);
  });

  it('stays at zero while disabled', () => {
    const shake = new Shake();
    shake.add(1);
    shake.update(DT);
    shake.setEnabled(false);
    expect(shake.enabled).toBe(false);
    expect(shake.trauma).toBe(0);
    expect(shake.offsetX).toBe(0);
    shake.add(1);
    for (const [x, y, angle] of record(shake, 30)) {
      expect(x).toBe(0);
      expect(y).toBe(0);
      expect(angle).toBe(0);
    }
  });

  it('works again after being re-enabled', () => {
    const shake = new Shake();
    shake.setEnabled(false);
    shake.setEnabled(true);
    shake.add(1);
    expect(record(shake, 10).some(([x]) => x !== 0)).toBe(true);
  });

  it('reset() stops the shake and rewinds the clock', () => {
    const shake = new Shake();
    shake.add(1);
    const first = record(shake, 30);
    shake.reset();
    expect(shake.trauma).toBe(0);
    expect(shake.offsetX).toBe(0);
    shake.add(1);
    expect(record(shake, 30)).toEqual(first);
  });

  it('ignores zero, negative and not-a-number time steps', () => {
    const shake = new Shake();
    shake.add(1);
    shake.update(DT);
    const before = [shake.offsetX, shake.offsetY, shake.angle, shake.trauma];
    shake.update(0);
    shake.update(-1);
    shake.update(Number.NaN);
    expect([shake.offsetX, shake.offsetY, shake.angle, shake.trauma]).toEqual(before);
  });

  it('falls back to defaults for unusable options', () => {
    const shake = new Shake({ maxOffset: Number.NaN, decayPerSecond: -1 });
    shake.add(1);
    const samples = record(shake, 120);
    expect(samples.every(([x]) => Number.isFinite(x) && Math.abs(x) <= 12)).toBe(true);
    expect(shake.trauma).toBe(0);
  });

  describe('apply', () => {
    function fakeContext() {
      const calls: Array<[string, ...number[]]> = [];
      const g = {
        translate: (x: number, y: number) => calls.push(['translate', x, y]),
        rotate: (angle: number) => calls.push(['rotate', angle]),
      } as unknown as CanvasRenderingContext2D;
      return { g, calls };
    }

    it('does nothing at rest', () => {
      const { g, calls } = fakeContext();
      new Shake().apply(g, 100, 200);
      expect(calls).toEqual([]);
    });

    it('rotates around the pivot and shifts by the offsets', () => {
      const { g, calls } = fakeContext();
      const shake = new Shake();
      shake.add(1);
      shake.update(DT);
      shake.apply(g, 100, 200);
      expect(calls).toEqual([
        ['translate', 100 + shake.offsetX, 200 + shake.offsetY],
        ['rotate', shake.angle],
        ['translate', -100, -200],
      ]);
    });
  });
});
