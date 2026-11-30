import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from './api';
import { FixedLoop, type FixedLoopOptions, type LoopCallbacks, type LoopHost } from './loop';
import { createRng } from './rng';

const FRAME_60 = 1000 / 60;
const FRAME_30 = 1000 / 30;
const FRAME_144 = 1000 / 144;

/** A frame source driven by the test: nothing happens until the test asks for a frame. */
class FakeHost implements LoopHost {
  timeMs = 0;
  requested = 0;
  cancelled = 0;
  /** Every callback ever passed to requestFrame, to check that no new one is made per frame. */
  readonly callbacks: Array<(timeMs: number) => void> = [];

  private nextId = 1;
  private readonly waiting = new Map<number, (timeMs: number) => void>();

  requestFrame(callback: (timeMs: number) => void): number {
    this.requested++;
    this.callbacks.push(callback);
    const id = this.nextId++;
    this.waiting.set(id, callback);
    return id;
  }

  cancelFrame(id: number): void {
    if (this.waiting.delete(id)) this.cancelled++;
  }

  /** Number of frames requested and not yet run or cancelled. */
  get pending(): number {
    return this.waiting.size;
  }

  /** Moves the clock forward by `deltaMs` and runs the waiting frame. */
  frame(deltaMs: number): void {
    this.frameAt(this.timeMs + deltaMs);
  }

  /** Sets the clock to `timeMs` and runs the waiting frame. */
  frameAt(timeMs: number): void {
    this.timeMs = timeMs;
    const due = [...this.waiting.values()];
    this.waiting.clear();
    for (const callback of due) callback(timeMs);
  }
}

/** A game that only records how it was called. */
function setup(options: Omit<FixedLoopOptions, 'host'> = {}) {
  const host = new FakeHost();
  const record = {
    updates: 0,
    renders: 0,
    dts: [] as number[],
    alphas: [] as number[],
    frameSeconds: [] as number[],
  };
  const callbacks: LoopCallbacks = {
    update(dt) {
      record.updates++;
      record.dts.push(dt);
    },
    render(alpha, frameSeconds) {
      record.renders++;
      record.alphas.push(alpha);
      record.frameSeconds.push(frameSeconds);
    },
  };
  const loop = new FixedLoop(callbacks, { ...options, host });
  /** Runs one frame and returns how many updates happened in it. */
  const updatesIn = (run: () => void): number => {
    const before = record.updates;
    run();
    return record.updates - before;
  };
  return { host, record, callbacks, loop, updatesIn };
}

/** Starts the loop and runs the first frame, which only establishes the time base. */
function startWithFirstFrame(loop: FixedLoop, host: FakeHost): void {
  loop.start();
  host.frame(0);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('FixedLoop: starting and stopping', () => {
  it('is stopped until start() is called', () => {
    const { loop, host } = setup();
    expect(loop.running).toBe(false);
    expect(host.requested).toBe(0);
  });

  it('requests a frame on start()', () => {
    const { loop, host } = setup();
    loop.start();
    expect(loop.running).toBe(true);
    expect(host.pending).toBe(1);
  });

  it('only draws on the first frame, because no time has passed yet', () => {
    const { loop, host, record } = setup();
    host.timeMs = 123456;
    loop.start();
    host.frame(0);
    expect(record.updates).toBe(0);
    expect(record.renders).toBe(1);
    expect(record.alphas).toEqual([0]);
    expect(record.frameSeconds).toEqual([0]);
    expect(host.pending).toBe(1);
  });

  it('ignores a second start()', () => {
    const { loop, host } = setup();
    loop.start();
    loop.start();
    expect(host.requested).toBe(1);
    expect(host.pending).toBe(1);
  });

  it('cancels the waiting frame on stop()', () => {
    const { loop, host, record } = setup();
    startWithFirstFrame(loop, host);
    loop.stop();
    expect(loop.running).toBe(false);
    expect(host.pending).toBe(0);
    expect(host.cancelled).toBe(1);
    host.frame(FRAME_60);
    expect(record.renders).toBe(1);
  });

  it('ignores stop() when it is not running', () => {
    const { loop, host } = setup();
    expect(() => loop.stop()).not.toThrow();
    loop.start();
    loop.stop();
    loop.stop();
    expect(host.cancelled).toBe(1);
    expect(loop.running).toBe(false);
  });

  it('keeps exactly one frame requested while running', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 50; i++) {
      host.frame(FRAME_60);
      expect(host.pending).toBe(1);
    }
  });

  it('hands the host the same callback every frame', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 10; i++) host.frame(FRAME_60);
    expect(new Set(host.callbacks).size).toBe(1);
  });

  it('can be restarted, and does not catch up on the time it was stopped', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 10; i++) host.frame(FRAME_60);
    expect(record.updates).toBe(10);
    loop.stop();

    host.timeMs += 60000;
    loop.start();
    expect(loop.running).toBe(true);
    expect(updatesIn(() => host.frame(0))).toBe(0);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
  });

  it('does not carry leftover time over a stop()', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    host.frame(10);
    expect(record.alphas[record.alphas.length - 1]).toBeCloseTo(0.6, 9);
    loop.stop();
    loop.start();
    host.frame(0);
    expect(record.alphas[record.alphas.length - 1]).toBe(0);
    // 10 ms were left over before the stop; with them, this frame would reach a step.
    expect(updatesIn(() => host.frame(10))).toBe(0);
  });

  it('ignores a frame that arrives after stop() from a host that failed to cancel it', () => {
    const { callbacks, record } = setup();
    let stale: ((timeMs: number) => void) | null = null;
    const forgetfulHost: LoopHost = {
      requestFrame(callback) {
        stale = callback;
        return 1;
      },
      cancelFrame() {},
    };
    const loop = new FixedLoop(callbacks, { host: forgetfulHost });
    loop.start();
    loop.stop();
    (stale as unknown as (timeMs: number) => void)(100);
    expect(record.renders).toBe(0);
    expect(loop.running).toBe(false);
  });
});

describe('FixedLoop: steps per frame', () => {
  it('runs exactly one update per frame at a steady 60 Hz', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    for (let frame = 1; frame <= 600; frame++) {
      expect(updatesIn(() => host.frameAt(frame * FRAME_60))).toBe(1);
    }
    expect(record.updates).toBe(600);
    expect(record.renders).toBe(601);
  });

  it('runs one update per frame at 60 Hz with time stamps rounded to milliseconds', () => {
    // Safari reports whole milliseconds, so the frame times seen are 16, 17, 17, ...
    for (const phase of [0, 0.2, 0.4, 0.5, 0.6, 0.8]) {
      const { loop, host, updatesIn } = setup();
      loop.start();
      host.frameAt(Math.round(phase));
      for (let frame = 1; frame <= 300; frame++) {
        expect(updatesIn(() => host.frameAt(Math.round(phase + frame * FRAME_60)))).toBe(1);
      }
    }
  });

  it('runs one update per frame at 60 Hz with jittery time stamps', () => {
    for (const noise of [0.1, 0.45, 1, 1.5]) {
      const { loop, host, record, updatesIn } = setup();
      const jitter = createRng(1);
      startWithFirstFrame(loop, host);
      for (let frame = 1; frame <= 1200; frame++) {
        const time = frame * FRAME_60 + jitter.range(-noise, noise);
        expect(updatesIn(() => host.frameAt(time))).toBe(1);
      }
      // In step with the screen: the picture is never drawn "between" two updates.
      expect(record.alphas.every((alpha) => alpha === 0)).toBe(true);
    }
  });

  it('runs one update per frame on frame times recorded in the engine of Safari', () => {
    // 180 consecutive frame times in milliseconds, recorded with requestAnimationFrame
    // in WebKit on a 60 Hz screen (three seconds). WebKit reports whole milliseconds
    // and its frames arrive up to 2 ms early or late. A strict accumulator runs no
    // update on 53 of these frames and two updates on 53 others.
    const recorded = [
      16, 17, 16, 18, 16, 17, 17, 16, 17, 17, 16, 17, 16, 17, 17, 16, 17, 17, 17, 16, 17, 17, 16,
      17, 17, 17, 16, 17, 16, 17, 17, 17, 16, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17,
      16, 17, 17, 17, 16, 17, 15, 18, 17, 17, 15, 18, 16, 17, 17, 16, 16, 18, 17, 16, 17, 16, 17,
      17, 17, 16, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 15, 18, 17, 15, 18, 17, 16, 17, 17, 16,
      17, 17, 17, 15, 18, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17,
      16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 17, 16, 17, 16, 17, 17, 16, 17,
      17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16, 17, 17, 16,
      17, 17, 17, 15, 17, 17, 17, 16, 16, 18, 16, 18, 16, 17, 16, 17, 15, 17, 18,
    ];
    expect(recorded).toHaveLength(180);

    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    for (const frameTime of recorded) {
      expect(updatesIn(() => host.frame(frameTime))).toBe(1);
    }
    expect(record.updates).toBe(180);
    expect(record.alphas.every((alpha) => alpha === 0)).toBe(true);

    // The comparison quoted above, so that the number stays honest.
    let strictAccumulator = 0;
    let framesWithoutUpdate = 0;
    let framesWithTwoUpdates = 0;
    for (const frameTime of recorded) {
      strictAccumulator += frameTime / 1000;
      let updates = 0;
      while (strictAccumulator >= FIXED_DT) {
        strictAccumulator -= FIXED_DT;
        updates++;
      }
      if (updates === 0) framesWithoutUpdate++;
      if (updates === 2) framesWithTwoUpdates++;
    }
    expect(framesWithoutUpdate).toBe(53);
    expect(framesWithTwoUpdates).toBe(53);
  });

  it('lets a frame that came early borrow time from the next one', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    // 15 ms is less than a step, 18 ms more: together exactly two frames of 16.5 ms.
    expect(updatesIn(() => host.frame(15))).toBe(1);
    expect(updatesIn(() => host.frame(18))).toBe(1);
    expect(updatesIn(() => host.frame(18.5))).toBe(1);
    expect(updatesIn(() => host.frame(14.5))).toBe(1);
    expect(record.alphas.every((alpha) => alpha === 0)).toBe(true);
  });

  it('stays at one update per frame when the screen is slightly off 60 Hz', () => {
    for (const hertz of [59, 59.94, 60.05, 61]) {
      const { loop, host, updatesIn } = setup();
      startWithFirstFrame(loop, host);
      for (let frame = 1; frame <= 2000; frame++) {
        expect(updatesIn(() => host.frameAt((frame * 1000) / hertz))).toBe(1);
      }
    }
  });

  it('stays at one update per frame on a 59.94 Hz screen with rounded, jittery time stamps', () => {
    const { loop, host, updatesIn } = setup();
    const jitter = createRng(5);
    startWithFirstFrame(loop, host);
    for (let frame = 1; frame <= 3000; frame++) {
      const time = Math.round((frame * 1000) / 59.94 + jitter.range(-0.5, 0.5));
      expect(updatesIn(() => host.frameAt(time))).toBe(1);
    }
  });

  it('keeps real-time speed on screens with other refresh rates', () => {
    for (const hertz of [45, 50, 72, 75, 90, 100, 120, 144, 165, 240]) {
      const { loop, host, record } = setup();
      startWithFirstFrame(loop, host);
      // Ten seconds of frames must give ten seconds (600 steps) of game time.
      for (let frame = 1; frame <= hertz * 10; frame++) host.frameAt((frame * 1000) / hertz);
      expect(Math.abs(record.updates - 600)).toBeLessThanOrEqual(1);
    }
  });

  it('keeps real-time speed on those screens with rounded time stamps too', () => {
    for (const hertz of [50, 75, 90, 120, 144, 165, 240]) {
      const { loop, host, record } = setup();
      startWithFirstFrame(loop, host);
      for (let frame = 1; frame <= hertz * 20; frame++) {
        host.frameAt(Math.round((frame * 1000) / hertz));
      }
      // Twenty seconds are 1200 steps; allow half a percent.
      expect(Math.abs(record.updates - 1200)).toBeLessThanOrEqual(6);
    }
  });

  it('does not mistake a 72 Hz screen for a 60 Hz one', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    let framesWithoutUpdate = 0;
    for (let frame = 1; frame <= 720; frame++) {
      if (updatesIn(() => host.frameAt((frame * 1000) / 72)) === 0) framesWithoutUpdate++;
    }
    // Five updates for every six frames.
    expect(record.updates).toBe(600);
    expect(framesWithoutUpdate).toBe(120);
  });

  it('runs two updates per frame at 30 Hz', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    for (let frame = 1; frame <= 300; frame++) {
      expect(updatesIn(() => host.frameAt(frame * FRAME_30))).toBe(2);
    }
    expect(record.updates).toBe(600);
    expect(record.renders).toBe(301);
  });

  it('runs two updates per frame at 30 Hz with rounded time stamps', () => {
    const { loop, host, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    for (let frame = 1; frame <= 300; frame++) {
      expect(updatesIn(() => host.frameAt(Math.round(frame * FRAME_30)))).toBe(2);
    }
  });

  it('runs fewer updates than frames at 144 Hz, with a changing alpha', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    const frames = 1440;
    for (let frame = 1; frame <= frames; frame++) {
      const updates = updatesIn(() => host.frameAt(frame * FRAME_144));
      expect(updates === 0 || updates === 1).toBe(true);
    }
    // Ten seconds of real time are ten seconds of game time.
    expect(record.updates).toBe(600);
    expect(record.renders).toBe(frames + 1);
    expect(record.updates).toBeLessThan(record.renders);

    const distinctAlphas = new Set(record.alphas.map((alpha) => alpha.toFixed(3)));
    expect(distinctAlphas.size).toBeGreaterThan(5);
    for (const alpha of record.alphas) {
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThan(1);
    }
  });

  it('reports alpha as the fraction of a step that is left over', () => {
    const { loop, host, record } = setup();
    startWithFirstFrame(loop, host);
    host.frameAt(FRAME_144);
    expect(record.alphas[1]).toBeCloseTo(60 / 144, 9);
    host.frameAt(2 * FRAME_144);
    expect(record.alphas[2]).toBeCloseTo(120 / 144, 9);
    // The third frame completes a step: 180/144 of a step, minus the one that ran.
    host.frameAt(3 * FRAME_144);
    expect(record.updates).toBe(1);
    expect(record.alphas[3]).toBeCloseTo(36 / 144, 9);
  });

  it('runs an update every other frame at 120 Hz', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    const pattern: number[] = [];
    for (let frame = 1; frame <= 240; frame++) {
      pattern.push(updatesIn(() => host.frameAt((frame * 1000) / 120)));
    }
    expect(record.updates).toBe(120);
    for (let i = 0; i < pattern.length; i += 2) {
      expect(pattern[i]).toBe(0);
      expect(pattern[i + 1]).toBe(1);
    }
  });

  it('always passes FIXED_DT to update()', () => {
    const { loop, host, record } = setup();
    const times = createRng(3);
    startWithFirstFrame(loop, host);
    for (let frame = 0; frame < 300; frame++) host.frame(times.range(2, 70));
    expect(record.updates).toBeGreaterThan(100);
    expect(record.dts.every((dt) => dt === FIXED_DT)).toBe(true);
  });

  it('draws once per frame and after the updates of that frame', () => {
    const host = new FakeHost();
    const order: string[] = [];
    const loop = new FixedLoop(
      { update: () => order.push('update'), render: () => order.push('render') },
      { host },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_30);
    host.frame(FRAME_60);
    expect(order).toEqual(['render', 'update', 'update', 'render', 'update', 'render']);
  });

  it('keeps alpha in [0, 1) and game time close to real time for irregular frames', () => {
    const { loop, host, record } = setup();
    const times = createRng(77);
    startWithFirstFrame(loop, host);
    let totalMs = 0;
    for (let frame = 0; frame < 5000; frame++) {
      const delta = times.range(1, 60);
      totalMs += delta;
      host.frame(delta);
    }
    for (const alpha of record.alphas) {
      expect(alpha).toBeGreaterThanOrEqual(0);
      expect(alpha).toBeLessThan(1);
    }
    const gameSeconds = record.updates * FIXED_DT;
    expect(gameSeconds / (totalMs / 1000)).toBeGreaterThan(0.98);
    expect(gameSeconds / (totalMs / 1000)).toBeLessThan(1.02);
  });

  it('passes the real frame time to render()', () => {
    const { loop, host, record } = setup();
    startWithFirstFrame(loop, host);
    host.frame(20);
    host.frame(7);
    expect(record.frameSeconds[1]).toBeCloseTo(0.02, 12);
    expect(record.frameSeconds[2]).toBeCloseTo(0.007, 12);
  });
});

describe('FixedLoop: slow frames and gaps', () => {
  it('limits the updates of one frame to maxStepsPerFrame and drops the rest', () => {
    const { loop, host, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    // 100 ms is six steps; only five may run.
    expect(updatesIn(() => host.frame(100))).toBe(5);
    // The sixth is not made up for later.
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
  });

  it('counts a long frame as at most a quarter of a second', () => {
    const { loop, host, record, updatesIn } = setup({ maxStepsPerFrame: 100 });
    startWithFirstFrame(loop, host);
    // 300 ms would be 18 steps; clamped to 250 ms it is 15.
    expect(updatesIn(() => host.frame(300))).toBe(15);
    expect(record.frameSeconds[1]).toBe(0.25);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
  });

  it('runs every due step when the limit allows it', () => {
    const { loop, host, updatesIn } = setup({ maxStepsPerFrame: 100 });
    startWithFirstFrame(loop, host);
    expect(updatesIn(() => host.frame(100))).toBe(6);
    expect(updatesIn(() => host.frame(200))).toBe(12);
    expect(updatesIn(() => host.frame(250))).toBe(15);
  });

  it('applies both limits to a spike with the default settings', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    expect(updatesIn(() => host.frame(400))).toBe(5);
    expect(record.alphas[1]).toBeLessThan(1);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
  });

  it('throws the time away after a background gap instead of catching up', () => {
    const { loop, host, record, updatesIn } = setup({ maxStepsPerFrame: 100 });
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 5; i++) host.frame(FRAME_60);

    expect(updatesIn(() => host.frame(30000))).toBe(0);
    expect(record.frameSeconds[record.frameSeconds.length - 1]).toBe(0);
    expect(record.renders).toBe(7);
    expect(loop.running).toBe(true);

    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
  });

  it('treats exactly half a second as a slow frame and anything longer as a gap', () => {
    const slow = setup({ maxStepsPerFrame: 100 });
    startWithFirstFrame(slow.loop, slow.host);
    expect(slow.updatesIn(() => slow.host.frame(500))).toBe(15);

    const gap = setup({ maxStepsPerFrame: 100 });
    startWithFirstFrame(gap.loop, gap.host);
    expect(gap.updatesIn(() => gap.host.frame(501))).toBe(0);
  });

  it('keeps the leftover fraction of a step across a gap', () => {
    const { loop, host, record } = setup();
    startWithFirstFrame(loop, host);
    host.frame(10);
    const before = record.alphas[record.alphas.length - 1];
    host.frame(5000);
    expect(record.alphas[record.alphas.length - 1]).toBe(before);
  });

  it('does not advance when the clock stands still or runs backwards', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    host.frame(FRAME_60);
    expect(updatesIn(() => host.frame(0))).toBe(0);
    expect(updatesIn(() => host.frame(-500))).toBe(0);
    expect(record.frameSeconds.slice(-2)).toEqual([0, 0]);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
  });

  it('survives a host that reports a nonsense time', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    expect(updatesIn(() => host.frameAt(Number.NaN))).toBe(0);
    expect(record.alphas.every((alpha) => alpha >= 0 && alpha < 1)).toBe(true);
    expect(loop.running).toBe(true);
  });
});

describe('FixedLoop: maxStepsPerFrame option', () => {
  it('can be lowered to one', () => {
    const { loop, host, updatesIn } = setup({ maxStepsPerFrame: 1 });
    startWithFirstFrame(loop, host);
    for (let frame = 0; frame < 20; frame++) {
      expect(updatesIn(() => host.frame(FRAME_30))).toBe(1);
    }
  });

  it('falls back to 5 for unusable values', () => {
    for (const value of [0, -3, Number.NaN, 0.5]) {
      const { loop, host, updatesIn } = setup({ maxStepsPerFrame: value });
      startWithFirstFrame(loop, host);
      expect(updatesIn(() => host.frame(200))).toBe(5);
    }
  });

  it('rounds a fractional limit down', () => {
    const { loop, host, updatesIn } = setup({ maxStepsPerFrame: 3.9 });
    startWithFirstFrame(loop, host);
    expect(updatesIn(() => host.frame(200))).toBe(3);
  });
});

describe('FixedLoop: stopping from inside a callback', () => {
  it('skips the rest of the frame when update() stops the loop', () => {
    const host = new FakeHost();
    let updates = 0;
    let renders = 0;
    const loop: FixedLoop = new FixedLoop(
      {
        update() {
          updates++;
          if (updates === 3) loop.stop();
        },
        render() {
          renders++;
        },
      },
      { host },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_30);
    expect(updates).toBe(2);
    // Two more updates are due; the first of them stops the loop.
    host.frame(FRAME_30);
    expect(updates).toBe(3);
    expect(renders).toBe(2);
    expect(loop.running).toBe(false);
    expect(host.pending).toBe(0);

    host.frame(FRAME_30);
    expect(updates).toBe(3);
    expect(renders).toBe(2);
  });

  it('requests no further frame when render() stops the loop', () => {
    const host = new FakeHost();
    let renders = 0;
    const loop: FixedLoop = new FixedLoop(
      {
        update() {},
        render() {
          renders++;
          if (renders === 2) loop.stop();
        },
      },
      { host },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_60);
    expect(loop.running).toBe(false);
    expect(host.pending).toBe(0);
    host.frame(FRAME_60);
    expect(renders).toBe(2);
  });

  it('continues normally after being stopped in update() and started again later', () => {
    const host = new FakeHost();
    let updates = 0;
    let stopNext = true;
    const loop: FixedLoop = new FixedLoop(
      {
        update() {
          updates++;
          if (stopNext) {
            stopNext = false;
            loop.stop();
          }
        },
        render() {},
      },
      { host },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_30);
    expect(updates).toBe(1);

    loop.start();
    host.frame(0);
    // The update that was skipped when the loop stopped is not run late.
    expect(updates).toBe(1);
    host.frame(FRAME_60);
    expect(updates).toBe(2);
  });

  it('ends the frame, and keeps a single frame requested, when update() restarts the loop', () => {
    const host = new FakeHost();
    let updates = 0;
    let renders = 0;
    const loop: FixedLoop = new FixedLoop(
      {
        update() {
          updates++;
          if (updates === 1) {
            loop.stop();
            loop.start();
          }
        },
        render() {
          renders++;
        },
      },
      { host },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_30);
    expect(updates).toBe(1);
    expect(renders).toBe(1);
    expect(loop.running).toBe(true);
    expect(host.pending).toBe(1);

    host.frame(0);
    expect(renders).toBe(2);
    host.frame(FRAME_60);
    expect(updates).toBe(2);
    expect(host.pending).toBe(1);
  });
});

describe('FixedLoop: advance', () => {
  it('runs exactly the requested number of updates, without drawing', () => {
    const { loop, host, record } = setup();
    loop.advance(600);
    expect(record.updates).toBe(600);
    expect(record.renders).toBe(0);
    expect(record.dts.every((dt) => dt === FIXED_DT)).toBe(true);
    expect(host.requested).toBe(0);
    expect(loop.running).toBe(false);
  });

  it('works while the loop is running, without disturbing the frame timing', () => {
    const { loop, host, record, updatesIn } = setup();
    startWithFirstFrame(loop, host);
    host.frame(FRAME_60);
    loop.advance(10);
    expect(record.updates).toBe(11);
    expect(record.renders).toBe(2);
    expect(updatesIn(() => host.frame(FRAME_60))).toBe(1);
    expect(host.pending).toBe(1);
  });

  it('rounds fractions down and ignores unusable counts', () => {
    const { loop, record } = setup();
    loop.advance(2.9);
    expect(record.updates).toBe(2);
    loop.advance(0);
    loop.advance(-5);
    loop.advance(Number.NaN);
    loop.advance(Number.POSITIVE_INFINITY);
    expect(record.updates).toBe(2);
  });

  it('keeps going when update() stops the loop, because it does not depend on frames', () => {
    const host = new FakeHost();
    let updates = 0;
    const loop: FixedLoop = new FixedLoop(
      {
        update() {
          updates++;
          loop.stop();
        },
        render() {},
      },
      { host },
    );
    loop.start();
    loop.advance(5);
    expect(updates).toBe(5);
    expect(loop.running).toBe(false);
  });
});

describe('FixedLoop: errors in callbacks', () => {
  it('stops and reports to onError when update() throws', () => {
    const host = new FakeHost();
    const failure = new Error('update failed');
    const onError = vi.fn();
    let updates = 0;
    let renders = 0;
    const loop = new FixedLoop(
      {
        update() {
          updates++;
          if (updates === 2) throw failure;
        },
        render() {
          renders++;
        },
      },
      { host, onError },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_60);
    expect(() => host.frame(FRAME_30)).not.toThrow();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith(failure);
    expect(loop.running).toBe(false);
    expect(host.pending).toBe(0);
    // Neither the second update of that frame nor its render happened.
    expect(updates).toBe(2);
    expect(renders).toBe(2);

    host.frame(FRAME_60);
    expect(updates).toBe(2);
  });

  it('stops and reports to onError when render() throws', () => {
    const host = new FakeHost();
    const failure = new Error('render failed');
    const onError = vi.fn();
    let renders = 0;
    const loop = new FixedLoop(
      {
        update() {},
        render() {
          renders++;
          if (renders === 2) throw failure;
        },
      },
      { host, onError },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_60);
    expect(onError).toHaveBeenCalledWith(failure);
    expect(loop.running).toBe(false);
    expect(host.pending).toBe(0);
  });

  it('throws the error on when there is no onError', () => {
    const host = new FakeHost();
    const failure = new Error('nobody listens');
    const loop = new FixedLoop(
      {
        update() {
          throw failure;
        },
        render() {},
      },
      { host },
    );
    startWithFirstFrame(loop, host);
    expect(() => host.frame(FRAME_60)).toThrow(failure);
    expect(loop.running).toBe(false);
    expect(host.pending).toBe(0);
  });

  it('reports values that are not Error objects unchanged', () => {
    const host = new FakeHost();
    const onError = vi.fn();
    const loop = new FixedLoop(
      {
        update() {
          throw 'just a string';
        },
        render() {},
      },
      { host, onError },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_60);
    expect(onError).toHaveBeenCalledWith('just a string');
  });

  it('can be started again after an error', () => {
    const host = new FakeHost();
    const onError = vi.fn();
    let broken = true;
    let updates = 0;
    const loop = new FixedLoop(
      {
        update() {
          if (broken) throw new Error('first try');
          updates++;
        },
        render() {},
      },
      { host, onError },
    );
    startWithFirstFrame(loop, host);
    host.frame(FRAME_60);
    expect(loop.running).toBe(false);

    broken = false;
    loop.start();
    host.frame(0);
    host.frame(FRAME_60);
    host.frame(FRAME_60);
    expect(loop.running).toBe(true);
    expect(updates).toBe(2);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('handles an error during advance() the same way', () => {
    const host = new FakeHost();
    const failure = new Error('advance failed');
    const onError = vi.fn();
    let updates = 0;
    const callbacks: LoopCallbacks = {
      update() {
        updates++;
        if (updates === 3) throw failure;
      },
      render() {},
    };

    const reporting = new FixedLoop(callbacks, { host, onError });
    reporting.start();
    reporting.advance(10);
    expect(updates).toBe(3);
    expect(onError).toHaveBeenCalledWith(failure);
    expect(reporting.running).toBe(false);

    updates = 0;
    const throwing = new FixedLoop(callbacks, { host });
    expect(() => throwing.advance(10)).toThrow(failure);
    expect(updates).toBe(3);
  });
});

describe('FixedLoop: stats', () => {
  it('starts at zero', () => {
    const { loop } = setup();
    expect(loop.stats).toEqual({ fps: 0, averageFps: 0, worstFrameMs: 0 });
  });

  it('measures 60 frames per second on a 60 Hz screen', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let frame = 1; frame <= 30; frame++) host.frameAt(frame * FRAME_60);
    // The first window is not complete yet.
    expect(loop.stats.fps).toBe(0);
    expect(loop.stats.worstFrameMs).toBe(0);
    expect(loop.stats.averageFps).toBeCloseTo(60, 6);

    for (let frame = 31; frame <= 200; frame++) host.frameAt(frame * FRAME_60);
    expect(loop.stats.fps).toBeCloseTo(60, 6);
    expect(loop.stats.averageFps).toBeCloseTo(60, 6);
    expect(loop.stats.worstFrameMs).toBeCloseTo(FRAME_60, 6);
  });

  it('measures 30 frames per second on a slow device', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let frame = 1; frame <= 100; frame++) host.frameAt(frame * FRAME_30);
    expect(loop.stats.fps).toBeCloseTo(30, 6);
    expect(loop.stats.averageFps).toBeCloseTo(30, 6);
    expect(loop.stats.worstFrameMs).toBeCloseTo(FRAME_30, 6);
  });

  it('reports the slowest frame of the last second, then forgets it', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 30; i++) host.frame(FRAME_60);
    host.frame(120);
    for (let i = 0; i < 30; i++) host.frame(FRAME_60);
    expect(loop.stats.worstFrameMs).toBeCloseTo(120, 6);
    expect(loop.stats.fps).toBeLessThan(60);

    for (let i = 0; i < 70; i++) host.frame(FRAME_60);
    expect(loop.stats.worstFrameMs).toBeCloseTo(FRAME_60, 6);
    expect(loop.stats.fps).toBeCloseTo(60, 6);
    // The average still remembers the slow frame.
    expect(loop.stats.averageFps).toBeLessThan(60);
  });

  it('reports the real length of a slow frame, not the clamped one', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    host.frame(400);
    for (let i = 0; i < 40; i++) host.frame(FRAME_60);
    expect(loop.stats.worstFrameMs).toBeCloseTo(400, 6);
  });

  it('counts only the time the loop was running in the average', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 120; i++) host.frame(FRAME_60);
    expect(loop.stats.averageFps).toBeCloseTo(60, 6);

    loop.stop();
    host.timeMs += 60000;
    loop.start();
    host.frame(0);
    expect(loop.stats.averageFps).toBeCloseTo(60, 6);

    // Two seconds at 60 fps plus two seconds at 30 fps: 180 frames in 4 seconds.
    for (let i = 0; i < 60; i++) host.frame(FRAME_30);
    expect(loop.stats.averageFps).toBeCloseTo(45, 6);
  });

  it('leaves a background gap out of every measurement', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 90; i++) host.frame(FRAME_60);
    host.frame(45000);
    for (let i = 0; i < 90; i++) host.frame(FRAME_60);
    expect(loop.stats.averageFps).toBeCloseTo(60, 6);
    expect(loop.stats.fps).toBeCloseTo(60, 6);
    expect(loop.stats.worstFrameMs).toBeCloseTo(FRAME_60, 6);
  });

  it('is not changed by advance()', () => {
    const { loop } = setup();
    loop.advance(500);
    expect(loop.stats).toEqual({ fps: 0, averageFps: 0, worstFrameMs: 0 });
  });

  it('starts over after resetStats()', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 100; i++) host.frame(FRAME_30);
    loop.resetStats();
    expect(loop.stats).toEqual({ fps: 0, averageFps: 0, worstFrameMs: 0 });

    for (let i = 0; i < 100; i++) host.frame(FRAME_60);
    expect(loop.stats.fps).toBeCloseTo(60, 6);
    expect(loop.stats.averageFps).toBeCloseTo(60, 6);
    expect(loop.stats.worstFrameMs).toBeCloseTo(FRAME_60, 6);
  });

  it('keeps its measurements over stop() and start()', () => {
    const { loop, host } = setup();
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 100; i++) host.frame(FRAME_60);
    loop.stop();
    loop.start();
    expect(loop.stats.fps).toBeCloseTo(60, 6);
    expect(loop.stats.averageFps).toBeCloseTo(60, 6);
  });

  it('updates one object in place instead of creating new ones', () => {
    const { loop, host } = setup();
    const stats = loop.stats;
    startWithFirstFrame(loop, host);
    for (let i = 0; i < 100; i++) host.frame(FRAME_60);
    expect(loop.stats).toBe(stats);
    expect(stats.fps).toBeCloseTo(60, 6);
    loop.resetStats();
    expect(loop.stats).toBe(stats);
    expect(stats.fps).toBe(0);
  });
});

describe('FixedLoop: default host', () => {
  it('explains what to do when there is no requestAnimationFrame', () => {
    const { callbacks } = setup();
    const loop = new FixedLoop(callbacks);
    expect(() => loop.start()).toThrow(/requestAnimationFrame is not available/);
    expect(loop.running).toBe(false);
    expect(() => loop.stop()).not.toThrow();
  });

  it('still lets advance() work without a browser', () => {
    const { callbacks, record } = setup();
    new FixedLoop(callbacks).advance(3);
    expect(record.updates).toBe(3);
  });

  it('uses requestAnimationFrame and cancelAnimationFrame when they exist', () => {
    const requested: Array<(timeMs: number) => void> = [];
    const request = vi.fn((callback: (timeMs: number) => void) => {
      requested.push(callback);
      return 40 + requested.length;
    });
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);

    const { callbacks, record } = setup();
    const loop = new FixedLoop(callbacks);
    loop.start();
    expect(request).toHaveBeenCalledTimes(1);

    (requested[0] as (timeMs: number) => void)(1000);
    (requested[1] as (timeMs: number) => void)(1000 + FRAME_60);
    expect(record.updates).toBe(1);
    expect(record.renders).toBe(2);
    expect(request).toHaveBeenCalledTimes(3);

    loop.stop();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledWith(43);
  });
});
