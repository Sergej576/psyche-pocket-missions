/**
 * Tweens and timers that run on game time.
 *
 * A tween moves numbers smoothly from where they are to where they should be
 * ("slide this panel to y = 0 within 0.3 s"). A timer calls a function later
 * ("spawn the next asteroid in 2 s").
 *
 * The browser has setTimeout, setInterval and CSS transitions for this, but those
 * follow the wall clock: they keep running while the game is paused, fire at
 * slightly different moments on every run, and a test cannot fast-forward them.
 * Everything in this file moves only when update(dt) is called, normally from the
 * fixed-step loop. It therefore pauses with the game and replays identically
 * (deterministic rules, SNFR-08).
 */

// ---------------------------------------------------------------------------
// Easing
// ---------------------------------------------------------------------------

/**
 * An easing function shapes a movement. It receives the progress of the movement
 * in time, from 0 (start) to 1 (end), and returns how much of the distance is
 * covered at that moment: 0 at the start, 1 at the end, and in between whatever
 * the curve says. "Out" curves start fast and settle gently, "In" curves start
 * gently, "InOut" curves do both.
 *
 * easeOutExpo and easeOutElastic use powers and sines, whose last digit differs
 * between browser engines. The other curves are plain arithmetic and give exactly
 * the same values everywhere.
 */
export type Ease = (t: number) => number;

/** Constant speed. Right for things that should look mechanical, such as progress bars. */
export function linear(t: number): number {
  return t;
}

/** Starts slowly and keeps accelerating. For things that leave the screen. */
export function easeInQuad(t: number): number {
  return t * t;
}

/** Starts fast and slows down gently. A good default for things that arrive. */
export function easeOutQuad(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

/** Gentle start and gentle stop. For things that move from one resting place to another. */
export function easeInOutQuad(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
}

/** Like easeOutQuad with a more pronounced slow-down. */
export function easeOutCubic(t: number): number {
  const rest = 1 - t;
  return 1 - rest * rest * rest;
}

/** Like easeInOutQuad with a more pronounced start and stop. */
export function easeInOutCubic(t: number): number {
  if (t < 0.5) return 4 * t * t * t;
  const rest = 1 - t;
  return 1 - 4 * rest * rest * rest;
}

/** Shoots off and then creeps towards the end. For quick, snappy interface moves. */
export function easeOutExpo(t: number): number {
  return t >= 1 ? 1 : 1 - 2 ** (-10 * t);
}

/** How far easeOutBack swings past the end: this value gives about 10 % overshoot. */
const BACK_OVERSHOOT = 1.70158;

/** Goes slightly past the end and comes back. Gives pop-ups and badges a lively "pop". */
export function easeOutBack(t: number): number {
  const rest = t - 1;
  return 1 + (BACK_OVERSHOOT + 1) * rest * rest * rest + BACK_OVERSHOOT * rest * rest;
}

/** Length of one swing of easeOutElastic, as an angle. */
const ELASTIC_SWING = (2 * Math.PI) / 3;

/** Overshoots and wobbles around the end like a spring. Use sparingly, for rewards. */
export function easeOutElastic(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * ELASTIC_SWING) + 1;
}

/** Strength and timing of the bounces of easeOutBounce. */
const BOUNCE_STRENGTH = 7.5625;
const BOUNCE_SPAN = 2.75;

/** Falls to the end and bounces a few times, like a dropped ball. Never passes the end. */
export function easeOutBounce(t: number): number {
  if (t < 1 / BOUNCE_SPAN) return BOUNCE_STRENGTH * t * t;
  if (t < 2 / BOUNCE_SPAN) {
    const shifted = t - 1.5 / BOUNCE_SPAN;
    return BOUNCE_STRENGTH * shifted * shifted + 0.75;
  }
  if (t < 2.5 / BOUNCE_SPAN) {
    const shifted = t - 2.25 / BOUNCE_SPAN;
    return BOUNCE_STRENGTH * shifted * shifted + 0.9375;
  }
  const shifted = t - 2.625 / BOUNCE_SPAN;
  return BOUNCE_STRENGTH * shifted * shifted + 0.984375;
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/**
 * One millionth of a second: the slack allowed when comparing times.
 *
 * Adding 1/60 thirty times gives 0.49999999999999994 and not 0.5, so a strict
 * "has half a second passed?" would only say yes one step late. This slack is far
 * larger than any such rounding error and far smaller than anything noticeable.
 */
const TIME_EPSILON = 1e-6;

/** Makes a duration or delay usable: negative values, NaN and "not given" count as 0. */
function cleanSeconds(seconds: number | undefined): number {
  return seconds !== undefined && seconds > 0 ? seconds : 0;
}

/**
 * True for a time step that update() can work with: zero or more, and finite. An
 * infinite step (the result of a division by zero somewhere) would keep a
 * repeating timer firing forever.
 */
function isUsableStep(dt: number): boolean {
  return dt >= 0 && Number.isFinite(dt);
}

/** Removes the finished entries from a list in place, keeping the order of the others. */
function removeDone<T extends { done: boolean }>(items: T[]): void {
  let kept = 0;
  for (let i = 0; i < items.length; i++) {
    const item = items[i] as T;
    if (!item.done) {
      items[kept] = item;
      kept++;
    }
  }
  items.length = kept;
}

function countActive(items: ReadonlyArray<{ done: boolean }>): number {
  let count = 0;
  for (let i = 0; i < items.length; i++) {
    if (!(items[i] as { done: boolean }).done) count++;
  }
  return count;
}

// ---------------------------------------------------------------------------
// Tweens
// ---------------------------------------------------------------------------

/** Optional settings for Tweens.to(). */
export interface TweenOptions {
  /** The shape of the movement. Default: linear. */
  ease?: Ease;
  /** Seconds to wait before the movement starts. Default 0. */
  delay?: number;
  /** Called after every update in which the tween changed its properties. */
  onUpdate?: () => void;
  /**
   * Called once when the end values are reached. Not called when the tween is
   * cancelled, cleared or replaced by another tween.
   */
  onComplete?: () => void;
}

/** Returned by Tweens.to() to watch or stop that one tween. */
export interface TweenHandle {
  /**
   * Stops the tween where it is: the properties keep their current values and
   * onComplete is not called. Harmless when the tween is already done.
   */
  cancel(): void;
  /** True once the tween has finished, or was cancelled, cleared or replaced. */
  readonly done: boolean;
}

/** One running tween. It doubles as the handle given to the caller. */
class Tween implements TweenHandle {
  done = false;
  /** False while the delay is running. Set when the start values have been read. */
  started = false;
  /** Seconds since the movement began; negative while the delay is still running. */
  elapsed: number;
  readonly target: Record<string, number>;
  readonly duration: number;
  readonly ease: Ease;
  readonly onUpdate: (() => void) | undefined;
  readonly onComplete: (() => void) | undefined;
  /** The tweened properties. `starts[i]` and `ends[i]` belong to `keys[i]`. */
  readonly keys: string[] = [];
  readonly starts: number[] = [];
  readonly ends: number[] = [];

  constructor(
    target: Record<string, number>,
    props: Record<string, number | undefined>,
    seconds: number,
    options: TweenOptions,
  ) {
    this.target = target;
    this.duration = cleanSeconds(seconds);
    this.elapsed = -cleanSeconds(options.delay);
    this.ease = options.ease ?? linear;
    this.onUpdate = options.onUpdate;
    this.onComplete = options.onComplete;
    for (const key of Object.keys(props)) {
      const end = props[key];
      if (typeof end === 'number' && !Number.isNaN(end)) {
        this.keys.push(key);
        this.starts.push(end);
        this.ends.push(end);
      }
    }
  }

  cancel(): void {
    this.done = true;
  }
}

/**
 * Takes the properties named in `taken` away from a tween, because another tween
 * now moves them. A tween that loses its last property has been replaced: it ends
 * without calling onComplete.
 */
function releaseProperties(tween: Tween, taken: readonly string[]): void {
  let released = false;
  for (let k = tween.keys.length - 1; k >= 0; k--) {
    if (taken.includes(tween.keys[k] as string)) {
      tween.keys.splice(k, 1);
      tween.starts.splice(k, 1);
      tween.ends.splice(k, 1);
      released = true;
    }
  }
  if (released && tween.keys.length === 0) tween.done = true;
}

/**
 * Runs all tweens of one game or screen. Create one, call update(dt) from the
 * game's update, and start movements with to().
 *
 *     const tweens = new Tweens();
 *     tweens.to(panel, { y: 0, alpha: 1 }, 0.3, { ease: easeOutCubic });
 *     // in update(dt):
 *     tweens.update(dt);
 */
export class Tweens {
  private readonly tweens: Tween[] = [];
  private updating = false;

  /** Number of tweens that are waiting for their delay or still moving. */
  get activeCount(): number {
    return countActive(this.tweens);
  }

  /**
   * Moves number properties of `target` to the values in `props` within `seconds`.
   *
   * - The movement starts from whatever the properties hold at the moment it
   *   begins: right now, or when `delay` has passed.
   * - Nothing changes until the next update(). A tween of 0 seconds jumps to the
   *   end values on that update.
   * - When a tween begins to move a property that an older tween on the same
   *   object is moving, the new one takes that property over. The older tween
   *   keeps its other properties; if it has none left it ends without onComplete.
   *   A tween with a delay takes over when its delay has passed, so two tweens
   *   on the same property can be queued one after the other.
   */
  to<T extends object>(
    target: T,
    props: Partial<Record<keyof T, number>>,
    seconds: number,
    options: TweenOptions = {},
  ): TweenHandle {
    const tween = new Tween(
      target as unknown as Record<string, number>,
      props as Record<string, number | undefined>,
      seconds,
      options,
    );
    this.tweens.push(tween);
    if (tween.elapsed >= -TIME_EPSILON) this.begin(tween);
    return tween;
  }

  /** Advances every tween by `dt` seconds of game time. Call it once per update step. */
  update(dt: number): void {
    // Ignores a time that is negative or not a real number, and an update() called
    // from inside a tween callback.
    if (!isUsableStep(dt) || this.updating) return;
    const tweens = this.tweens;
    // Tweens started by callbacks during this update are appended after `count`.
    // They are left alone now and begin with the next update.
    const count = tweens.length;
    if (count === 0) return;
    this.updating = true;
    try {
      for (let i = 0; i < count; i++) {
        const tween = tweens[i] as Tween;
        if (!tween.done) this.advance(tween, dt);
      }
    } finally {
      // Also reached when a callback throws: the list stays usable.
      this.updating = false;
      removeDone(tweens);
    }
  }

  /**
   * Stops every tween where it is, without calling onComplete. Call it when
   * leaving a screen, so that nothing keeps changing objects that are gone.
   */
  clear(): void {
    const tweens = this.tweens;
    for (let i = 0; i < tweens.length; i++) (tweens[i] as Tween).done = true;
    // During update() the loop still walks the list; it is emptied afterwards.
    if (!this.updating) tweens.length = 0;
  }

  /** The moment a tween starts to move: read the start values, take over the properties. */
  private begin(tween: Tween): void {
    tween.started = true;
    const { target, keys, starts, ends } = tween;
    for (let k = 0; k < keys.length; k++) {
      const current = target[keys[k] as string];
      // A property without a number has nowhere to start from: it sits at the end value.
      starts[k] =
        typeof current === 'number' && !Number.isNaN(current) ? current : (ends[k] as number);
    }
    const tweens = this.tweens;
    for (let i = 0; i < tweens.length; i++) {
      const other = tweens[i] as Tween;
      if (other !== tween && !other.done && other.started && other.target === target) {
        releaseProperties(other, keys);
      }
    }
  }

  private advance(tween: Tween, dt: number): void {
    tween.elapsed += dt;
    if (tween.elapsed < -TIME_EPSILON) return;
    if (!tween.started) this.begin(tween);

    const { target, keys, starts, ends, duration } = tween;
    if (tween.elapsed >= duration - TIME_EPSILON) {
      // Set the end values directly, so that they are exact whatever the easing does.
      for (let k = 0; k < keys.length; k++) target[keys[k] as string] = ends[k] as number;
      // Marked before the callbacks run: onComplete may start the next tween on
      // the same property without being mistaken for a conflict.
      tween.done = true;
      tween.onUpdate?.();
      tween.onComplete?.();
      return;
    }

    const progress = tween.ease(Math.max(0, tween.elapsed) / duration);
    for (let k = 0; k < keys.length; k++) {
      const start = starts[k] as number;
      target[keys[k] as string] = start + ((ends[k] as number) - start) * progress;
    }
    tween.onUpdate?.();
  }
}

// ---------------------------------------------------------------------------
// Timers
// ---------------------------------------------------------------------------

/** Returned by Timers.after() and Timers.every() to watch or stop that one timer. */
export interface TimerHandle {
  /** Stops the timer: its function will not be called (again). Harmless when already done. */
  cancel(): void;
  /**
   * True once the timer can no longer fire: an after() timer that has fired, or
   * any timer that was cancelled or cleared.
   */
  readonly done: boolean;
}

/**
 * Shortest interval of a repeating timer, in seconds. Browsers put a similar floor
 * under setInterval. Without it, every(0, fn) would fire without end inside a
 * single update and freeze the game.
 */
const MIN_INTERVAL_SECONDS = 0.001;

/** One scheduled call. It doubles as the handle given to the caller. */
class Timer implements TimerHandle {
  done = false;
  /** Seconds until the timer is due. Counted down by update(); negative when overdue. */
  remaining: number;
  /** Seconds between calls of a repeating timer; 0 for a timer that fires once. */
  readonly interval: number;
  readonly callback: () => void;

  constructor(seconds: number, interval: number, callback: () => void) {
    this.remaining = seconds;
    this.interval = interval;
    this.callback = callback;
  }

  cancel(): void {
    this.done = true;
  }
}

/**
 * Finds the timer to fire next among the first `count` timers: the one that has
 * been due the longest. Timers due at the same moment go in the order they were
 * created. Returns null when none is due.
 */
function findDueTimer(timers: readonly Timer[], count: number): Timer | null {
  let next: Timer | null = null;
  for (let i = 0; i < count; i++) {
    const timer = timers[i] as Timer;
    if (timer.done || timer.remaining > TIME_EPSILON) continue;
    if (next === null || timer.remaining < next.remaining - TIME_EPSILON) next = timer;
  }
  return next;
}

/**
 * Runs all timers of one game or screen: the replacement for setTimeout and
 * setInterval inside game logic.
 *
 *     const timers = new Timers();
 *     timers.after(2, spawnAsteroid);
 *     const blink = timers.every(0.5, toggleWarningLight);
 *     // in update(dt):
 *     timers.update(dt);
 */
export class Timers {
  private readonly timers: Timer[] = [];
  private updating = false;

  /** Number of timers that can still fire. */
  get activeCount(): number {
    return countActive(this.timers);
  }

  /**
   * Calls `fn` once, `seconds` of game time from now. With 0 (or less) it is
   * called on the next update().
   */
  after(seconds: number, fn: () => void): TimerHandle {
    const timer = new Timer(cleanSeconds(seconds), 0, fn);
    this.timers.push(timer);
    return timer;
  }

  /**
   * Calls `fn` again and again, every `seconds` of game time, first after one
   * interval. Stop it with the returned handle. Intervals shorter than a
   * millisecond are raised to one millisecond.
   */
  every(seconds: number, fn: () => void): TimerHandle {
    const interval = Math.max(cleanSeconds(seconds), MIN_INTERVAL_SECONDS);
    const timer = new Timer(interval, interval, fn);
    this.timers.push(timer);
    return timer;
  }

  /**
   * Advances game time by `dt` seconds and calls the functions that are due.
   *
   * - Timers due in the same update fire in the order of their due times.
   * - A repeating timer whose interval is shorter than `dt` fires several times,
   *   so it keeps its rate at any step size.
   * - A timer created by one of the called functions never fires in the same
   *   update, not even with a time of 0. It starts counting from the next update.
   */
  update(dt: number): void {
    // Ignores a time that is negative or not a real number, and an update() called
    // from inside a timer function.
    if (!isUsableStep(dt) || this.updating) return;
    const timers = this.timers;
    // Timers created during this update are appended after `count`, out of reach
    // of the two loops below.
    const count = timers.length;
    if (count === 0) return;
    this.updating = true;
    try {
      for (let i = 0; i < count; i++) (timers[i] as Timer).remaining -= dt;
      for (
        let timer = findDueTimer(timers, count);
        timer !== null;
        timer = findDueTimer(timers, count)
      ) {
        if (timer.interval > 0) {
          // Counted on from the moment it was due, not from now: the rhythm does
          // not drift, however coarse the steps are.
          timer.remaining += timer.interval;
        } else {
          timer.done = true;
        }
        timer.callback();
      }
    } finally {
      // Also reached when a function throws: the list stays usable.
      this.updating = false;
      removeDone(timers);
    }
  }

  /** Cancels every timer. Call it when leaving a screen. */
  clear(): void {
    const timers = this.timers;
    for (let i = 0; i < timers.length; i++) (timers[i] as Timer).done = true;
    // During update() the loop still walks the list; it is emptied afterwards.
    if (!this.updating) timers.length = 0;
  }
}
