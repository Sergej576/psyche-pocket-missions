/**
 * The fixed-step game loop.
 *
 * Screens refresh at different rates (60, 90, 120, 144 Hz) and slow phones skip
 * frames. If game rules advanced by "one frame" each time, the game would run
 * faster on fast screens and behave differently on every device. So this loop
 * separates the two:
 *
 * - update(dt) advances the rules, ALWAYS by exactly FIXED_DT (1/60 s). The same
 *   inputs therefore always give the same game (deterministic rules, SNFR-08).
 * - render() draws once per screen refresh, however often that is.
 *
 * In between sits the "accumulator": every frame adds the real time that passed,
 * and whole steps are taken out of it. A 30 Hz frame pays for two updates, a
 * 144 Hz frame often for none.
 *
 * One refinement to the textbook version keeps motion smooth. Browsers do not
 * report exact frame times: Safari rounds every time stamp to a whole millisecond
 * and delivers frames a millisecond or two early or late, so on a 60 Hz screen the
 * measured frame time wanders between 15 and 18 ms instead of being 16.67. Taken
 * literally, that noise produces a frame without an update followed by a frame
 * with two, which the player sees as stutter. On frame times recorded in Chrome,
 * Firefox and Safari's engine, a strict accumulator did that on up to two thirds
 * of all frames. See SYNC_WINDOW_SECONDS and SYNC_KEEP for the two rules that
 * prevent it.
 */

import { FIXED_DT, type LoopStats } from './api';

/**
 * Where the loop gets its frames from. The default asks the browser
 * (requestAnimationFrame); tests pass a fake host and decide themselves when a
 * frame happens and what time it is.
 */
export interface LoopHost {
  /**
   * Schedules `callback` to run once for the next frame, with the current time in
   * milliseconds. Returns an id that cancelFrame() accepts.
   */
  requestFrame(callback: (timeMs: number) => void): number;
  /** Cancels a frame requested with requestFrame() that has not run yet. */
  cancelFrame(id: number): void;
}

/** The two functions a game gives to the loop. */
export interface LoopCallbacks {
  /**
   * Advances the game rules by `dt` seconds. `dt` is always FIXED_DT; it is passed
   * so that the formulas read naturally (`x += speed * dt`).
   */
  update(dt: number): void;
  /**
   * Draws the current state. Called once per screen refresh, also when no update
   * ran in between.
   *
   * @param alpha How far the display is past the last update, as a fraction of one
   *   step (0 up to, but not including, 1). A game may draw moving things at
   *   `previous + (current - previous) * alpha` for extra smoothness on fast
   *   screens, or simply ignore it. It is exactly 0 whenever the screen and the
   *   simulation run in step, which is the normal case on a 60 Hz screen.
   * @param frameSeconds Real time since the previous frame, for purely visual
   *   effects that should not wait for a step. At most 0.25, and 0 on the first
   *   frame and after the page was in the background.
   */
  render(alpha: number, frameSeconds: number): void;
}

/** Options for a FixedLoop. */
export interface FixedLoopOptions {
  /** Source of frames. Default: the browser's requestAnimationFrame. */
  host?: LoopHost;
  /**
   * Most updates to run in one frame. Default 5. When a device is too slow to keep
   * up, the updates beyond this are dropped and the game runs in slow motion,
   * which is far better than freezing while it tries to catch up.
   */
  maxStepsPerFrame?: number;
  /**
   * Called when update() or render() throws, after the loop has stopped itself.
   * Without it the error is thrown on, into the browser's error log.
   */
  onError?: (error: unknown) => void;
}

const DEFAULT_MAX_STEPS_PER_FRAME = 5;

/** A slow frame counts as at most this many seconds of game time. */
const MAX_FRAME_SECONDS = 0.25;

/**
 * A frame longer than this was not a slow frame: the page was in the background,
 * where browsers stop sending frames. Its time is thrown away, so the game
 * continues where it was instead of racing to catch up.
 */
const BACKGROUND_GAP_SECONDS = 0.5;

/**
 * Rule 1: a step may start up to this many seconds early.
 *
 * A frame that arrives 2 ms early still gets its update; the accumulator then
 * goes slightly negative and the borrowed time is paid back by the next frame.
 * The same span around zero is the "in step" window: when the leftover time lies
 * inside it, frames and steps line up (a 60 Hz screen, or every second frame of a
 * 120 Hz one).
 *
 * It must stay below 2.7 ms. From there on a 72 Hz screen (13.9 ms per frame)
 * would be mistaken for a 60 Hz one and the game would run a fifth too fast.
 */
const SYNC_WINDOW_SECONDS = 0.0025;

/**
 * Rule 2: while in step, this share of the leftover time is kept from one frame
 * to the next; the rest is dropped.
 *
 * Keeping most of it means the loop does not trust a single noisy frame time:
 * errors of frames that came early and late cancel out. Dropping a little keeps
 * the leftover near zero, so a screen that is not quite 60 Hz (59.94 is common)
 * never builds up enough difference to cause a doubled or missing update.
 *
 * Both values were chosen by replaying frame times recorded in Chromium, Firefox
 * and WebKit, and simulated screens from 30 to 240 Hz. On the recordings every
 * frame of a 60 Hz screen gets exactly one update, and the other common refresh
 * rates keep real-time speed to within a third of a percent. The price: a screen
 * between about 58 and 62 Hz is treated as a 60 Hz screen, so there the game
 * follows the screen's pace (at most 3 % slower or faster) instead of doubling or
 * skipping an update now and then.
 */
const SYNC_KEEP = 0.75;

/** Length of the window over which `fps` and `worstFrameMs` are measured. */
const STATS_WINDOW_SECONDS = 1;

/** The default host: the browser's own frame timer. */
const browserHost: LoopHost = {
  requestFrame(callback) {
    if (typeof requestAnimationFrame !== 'function') {
      throw new Error(
        'FixedLoop: requestAnimationFrame is not available here. Outside a browser (for example in a unit test) pass a "host" option.',
      );
    }
    return requestAnimationFrame(callback);
  },
  cancelFrame(id) {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  },
};

/**
 * Runs a game: calls update() in fixed steps and render() once per frame.
 *
 *     const loop = new FixedLoop({ update: (dt) => game.update(dt), render: () => game.draw() });
 *     loop.start();   // and loop.stop() to pause
 */
export class FixedLoop {
  private readonly callbacks: LoopCallbacks;
  private readonly host: LoopHost;
  private readonly maxStepsPerFrame: number;
  private readonly onError: ((error: unknown) => void) | undefined;

  private isRunning = false;
  /** Id of the frame the loop is waiting for, or null when none is requested. */
  private pendingFrame: number | null = null;
  /**
   * Counts the calls to stop(). A frame compares it before and after each callback
   * to notice that the callback stopped the loop (even if it started it again).
   */
  private stopCount = 0;
  private hasPreviousTime = false;
  private previousTimeMs = 0;
  /**
   * Seconds that have passed but are not simulated yet. Less than one step between
   * frames, and slightly negative after a step that started early.
   */
  private accumulator = 0;

  /** The one stats object: updated in place, so measuring creates no garbage. */
  private readonly liveStats = { fps: 0, averageFps: 0, worstFrameMs: 0 };
  private windowFrames = 0;
  private windowSeconds = 0;
  private windowWorstMs = 0;
  private totalFrames = 0;
  private totalSeconds = 0;

  constructor(callbacks: LoopCallbacks, options: FixedLoopOptions = {}) {
    this.callbacks = callbacks;
    this.host = options.host ?? browserHost;
    const maxSteps = options.maxStepsPerFrame;
    this.maxStepsPerFrame =
      maxSteps !== undefined && maxSteps >= 1 ? Math.floor(maxSteps) : DEFAULT_MAX_STEPS_PER_FRAME;
    this.onError = options.onError;
  }

  /** True between start() and stop(). */
  get running(): boolean {
    return this.isRunning;
  }

  /**
   * Frame-rate measurements. Always the same object, updated in place: read its
   * fields when needed, do not keep copies of them.
   *
   * - `fps` and `worstFrameMs` cover the last full second and are 0 until one
   *   second has been measured.
   * - `averageFps` covers all the time the loop has been running since it was
   *   created or since resetStats(). Time between stop() and start(), and time
   *   the page spent in the background, is not counted.
   */
  get stats(): LoopStats {
    return this.liveStats;
  }

  /**
   * Starts the loop, or does nothing if it is already running. The first frame
   * after start() only draws: no time has passed yet, however long the loop was
   * stopped.
   */
  start(): void {
    if (this.isRunning) return;
    // Requested first: if the host cannot schedule a frame it throws here, and the
    // loop correctly stays stopped.
    this.pendingFrame = this.host.requestFrame(this.onFrame);
    this.isRunning = true;
    this.hasPreviousTime = false;
    this.accumulator = 0;
  }

  /**
   * Stops the loop. Safe to call from inside update() or render(): the rest of
   * that frame is skipped. start() continues the game later.
   */
  stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    this.stopCount++;
    if (this.pendingFrame !== null) {
      this.host.cancelFrame(this.pendingFrame);
      this.pendingFrame = null;
    }
  }

  /**
   * Runs exactly `steps` updates right now, without drawing and without waiting
   * for frames. Works whether the loop is running or not. Tests use it to play a
   * game forward ("advance 600 steps = ten seconds"); a game can use it to
   * fast-forward.
   */
  advance(steps: number): void {
    if (!Number.isFinite(steps)) return;
    const count = Math.floor(steps);
    try {
      for (let i = 0; i < count; i++) this.callbacks.update(FIXED_DT);
    } catch (error) {
      this.fail(error);
    }
  }

  /** Sets all measurements in `stats` back to zero, to start a new measurement. */
  resetStats(): void {
    this.liveStats.fps = 0;
    this.liveStats.averageFps = 0;
    this.liveStats.worstFrameMs = 0;
    this.windowFrames = 0;
    this.windowSeconds = 0;
    this.windowWorstMs = 0;
    this.totalFrames = 0;
    this.totalSeconds = 0;
  }

  /**
   * Called by the host for every frame. An arrow function stored once, so the very
   * same function is handed to the host each time and no new one is created per frame.
   */
  private readonly onFrame = (timeMs: number): void => {
    this.pendingFrame = null;
    if (!this.isRunning) return;
    // The next frame is requested before the callbacks run, so that stop() can
    // cancel it no matter where it is called from.
    this.pendingFrame = this.host.requestFrame(this.onFrame);
    try {
      this.runFrame(timeMs);
    } catch (error) {
      this.fail(error);
    }
  };

  private runFrame(timeMs: number): void {
    const stopsBefore = this.stopCount;
    const frameSeconds = this.measureFrame(timeMs);

    // The accumulator: put the frame's time in, take whole steps out. A step may
    // start a little early (rule 1), which leaves the accumulator between
    // -SYNC_WINDOW_SECONDS and one step minus SYNC_WINDOW_SECONDS.
    this.accumulator += frameSeconds;
    const stepsDue = Math.floor((this.accumulator + SYNC_WINDOW_SECONDS) / FIXED_DT);
    this.accumulator -= stepsDue * FIXED_DT;
    // Close to zero: screen and simulation are in step. Lean towards zero (rule 2).
    const inStep = this.accumulator <= SYNC_WINDOW_SECONDS;
    if (inStep) this.accumulator *= SYNC_KEEP;

    // The time of all due steps is already taken out above, so the steps beyond the
    // limit are simply never run: the game falls behind real time on purpose.
    const steps = Math.min(stepsDue, this.maxStepsPerFrame);
    for (let i = 0; i < steps; i++) {
      this.callbacks.update(FIXED_DT);
      if (this.stopCount !== stopsBefore) return;
    }

    // In step, the picture shows exactly the state after the last update. That also
    // keeps timer noise out of games that use alpha to interpolate.
    this.callbacks.render(inStep ? 0 : this.accumulator / FIXED_DT, frameSeconds);
  }

  /**
   * Works out how much game time this frame stands for, in seconds, and feeds the
   * frame-rate measurements with the real frame time.
   */
  private measureFrame(timeMs: number): number {
    const hadPreviousTime = this.hasPreviousTime;
    const elapsedSeconds = (timeMs - this.previousTimeMs) / 1000;
    this.previousTimeMs = timeMs;
    this.hasPreviousTime = true;

    // No game time passes on the first frame after start() (nothing to compare
    // with), after a background gap, or if the clock did not move forward.
    if (!hadPreviousTime) return 0;
    if (!(elapsedSeconds > 0) || elapsedSeconds > BACKGROUND_GAP_SECONDS) return 0;

    this.recordFrameTime(elapsedSeconds);
    return Math.min(elapsedSeconds, MAX_FRAME_SECONDS);
  }

  private recordFrameTime(seconds: number): void {
    const stats = this.liveStats;
    this.totalFrames++;
    this.totalSeconds += seconds;
    stats.averageFps = this.totalFrames / this.totalSeconds;

    this.windowFrames++;
    this.windowSeconds += seconds;
    const milliseconds = seconds * 1000;
    if (milliseconds > this.windowWorstMs) this.windowWorstMs = milliseconds;
    if (this.windowSeconds >= STATS_WINDOW_SECONDS) {
      stats.fps = this.windowFrames / this.windowSeconds;
      stats.worstFrameMs = this.windowWorstMs;
      this.windowFrames = 0;
      this.windowSeconds = 0;
      this.windowWorstMs = 0;
    }
  }

  /** A callback threw: stop, then report the error to onError or throw it on. */
  private fail(error: unknown): void {
    this.stop();
    if (this.onError === undefined) throw error;
    this.onError(error);
  }
}
