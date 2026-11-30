import { describe, expect, it } from 'vitest';
import { FIXED_DT } from './api';
import { FixedLoop, type LoopHost } from './loop';
import { createRng } from './rng';

/** A host whose frames are fired by hand. */
function manualHost() {
  let callback: ((timeMs: number) => void) | null = null;
  const host: LoopHost = {
    requestFrame(cb) {
      callback = cb;
      return 1;
    },
    cancelFrame() {
      callback = null;
    },
  };
  return {
    host,
    frame(timeMs: number): void {
      const cb = callback;
      callback = null;
      if (cb) cb(timeMs);
    },
  };
}

interface Run {
  steps: number;
  seconds: number;
  zero: number;
  double: number;
  frames: number;
}

function simulate(hz: number, seconds: number, jitterMs: number, wholeMs: boolean): Run {
  const m = manualHost();
  let stepsThisFrame = 0;
  let steps = 0;
  let zero = 0;
  let double = 0;
  let frames = 0;
  const loop = new FixedLoop(
    {
      update() {
        steps++;
        stepsThisFrame++;
      },
      render() {
        frames++;
        if (stepsThisFrame === 0) zero++;
        if (stepsThisFrame >= 2) double++;
        stepsThisFrame = 0;
      },
    },
    { host: m.host },
  );
  const rng = createRng(hz * 1000 + jitterMs * 10);
  loop.start();
  const frameMs = 1000 / hz;
  let t = 1000;
  m.frame(t);
  frames = 0;
  zero = 0;
  const end = 1000 + seconds * 1000;
  let last = t;
  let i = 1;
  while (t < end) {
    const ideal = 1000 + i * frameMs;
    t = ideal + (jitterMs > 0 ? rng.range(-jitterMs, jitterMs) : 0);
    if (wholeMs) t = Math.round(t);
    if (t <= last) t = last + (wholeMs ? 1 : 0.01);
    last = t;
    m.frame(t);
    i++;
  }
  return { steps, seconds: (last - 1000) / 1000, zero, double, frames };
}

describe('review: loop speed over refresh rates (exploration)', () => {
  it('prints the table', () => {
    const lines: string[] = [];
    for (const hz of [
      30, 48, 50, 55, 56, 57, 57.5, 58, 59, 59.94, 60, 61, 62, 62.5, 63, 64, 65, 70, 72, 75, 90,
      100, 120, 144, 165, 240,
    ]) {
      const exact = simulate(hz, 60, 0, false);
      const noisy = simulate(hz, 60, 1.5, true);
      const speed = (r: Run) => ((r.steps * FIXED_DT) / r.seconds - 1) * 100;
      lines.push(
        `${String(hz).padStart(6)} Hz  exact: speed ${speed(exact).toFixed(2).padStart(6)}%  zero ${String(exact.zero).padStart(5)} double ${String(exact.double).padStart(5)} of ${exact.frames}   | 1.5ms jitter + whole ms: speed ${speed(noisy).toFixed(2).padStart(6)}%  zero ${String(noisy.zero).padStart(5)} double ${String(noisy.double).padStart(5)} of ${noisy.frames}`,
      );
    }
    console.info(`\n${lines.join('\n')}`);
    expect(lines.length).toBeGreaterThan(0);
  });
});
