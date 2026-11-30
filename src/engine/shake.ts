/**
 * Screen shake driven by "trauma".
 *
 * Game events add trauma (a small hit adds 0.3, a big explosion 0.8). Trauma drains
 * away at a steady rate, and the shake strength is trauma SQUARED: light knocks
 * stay subtle, heavy ones feel dramatic, and several hits in a row build up.
 *
 * The motion comes from smooth sine waves of the shake's own clock instead of
 * random numbers, so the same sequence of update() calls always gives the same
 * shake (deterministic rules) and the picture never jumps abruptly between frames.
 */

/** Tuning for a Shake. Every value is optional. */
export interface ShakeOptions {
  /** Largest shift along each axis, in CSS px, at full trauma. Default 12. */
  maxOffset?: number;
  /** Largest rotation, in radians, at full trauma. Default 0.02 (about 1 degree). */
  maxAngle?: number;
  /** How much trauma drains per second. Default 1.4, so a full shake lasts about 0.7 s. */
  decayPerSecond?: number;
}

const DEFAULT_MAX_OFFSET = 12;
const DEFAULT_MAX_ANGLE = 0.02;
const DEFAULT_DECAY_PER_SECOND = 1.4;

/**
 * Wave speeds in radians per second (roughly 8 to 20 shakes per second) and start
 * phases, one set for each of x, y and rotation. The sets differ so that the three
 * motions never move in step with each other.
 */
const WAVES_X = [53.0, 87.1, 129.7, 0.0] as const;
const WAVES_Y = [61.3, 79.9, 113.3, 2.1] as const;
const WAVES_ANGLE = [47.7, 71.3, 101.9, 4.2] as const;

/** Smooth, repeatable wobble between -1 and 1: three sine waves that never line up. */
function wobble(time: number, waves: readonly [number, number, number, number]): number {
  const phase = waves[3];
  return (
    0.5 * Math.sin(time * waves[0] + phase) +
    0.3 * Math.sin(time * waves[1] + phase * 1.7) +
    0.2 * Math.sin(time * waves[2] + phase * 2.9)
  );
}

/** Uses the option when it is a sensible number (zero or more), otherwise the default. */
function valueOr(option: number | undefined, fallback: number): number {
  return option !== undefined && option >= 0 && Number.isFinite(option) ? option : fallback;
}

/** Trauma-based screen shake. Call add() on impacts, update() every step, then read the offsets. */
export class Shake {
  private readonly maxOffset: number;
  private readonly maxAngle: number;
  private readonly decayPerSecond: number;

  private level = 0;
  private time = 0;
  private active = true;
  private x = 0;
  private y = 0;
  private rotation = 0;

  constructor(options: ShakeOptions = {}) {
    this.maxOffset = valueOr(options.maxOffset, DEFAULT_MAX_OFFSET);
    this.maxAngle = valueOr(options.maxAngle, DEFAULT_MAX_ANGLE);
    this.decayPerSecond = valueOr(options.decayPerSecond, DEFAULT_DECAY_PER_SECOND);
  }

  /** Current horizontal shift in CSS px. Always 0 while disabled or at rest. */
  get offsetX(): number {
    return this.x;
  }

  /** Current vertical shift in CSS px. Always 0 while disabled or at rest. */
  get offsetY(): number {
    return this.y;
  }

  /** Current rotation in radians. Always 0 while disabled or at rest. */
  get angle(): number {
    return this.rotation;
  }

  /** Remaining trauma from 0 (at rest) to 1. Useful for tying other effects to the shake. */
  get trauma(): number {
    return this.level;
  }

  /** False after setEnabled(false), for example while the player prefers reduced motion. */
  get enabled(): boolean {
    return this.active;
  }

  /**
   * Adds trauma (0..1). Trauma accumulates across calls and is capped at 1.
   * The offsets change on the next update().
   */
  add(trauma: number): void {
    if (!this.active || !(trauma > 0)) return;
    this.level = Math.min(1, this.level + trauma);
  }

  /** Advances the shake by `dt` seconds: drains trauma and recomputes the offsets. */
  update(dt: number): void {
    if (!(dt > 0)) return;
    this.time += dt;
    if (this.level === 0) return;

    this.level = Math.max(0, this.level - this.decayPerSecond * dt);
    if (this.level === 0) {
      this.rest();
      return;
    }
    const strength = this.level * this.level;
    this.x = this.maxOffset * strength * wobble(this.time, WAVES_X);
    this.y = this.maxOffset * strength * wobble(this.time, WAVES_Y);
    this.rotation = this.maxAngle * strength * wobble(this.time, WAVES_ANGLE);
  }

  /**
   * Moves and rotates the canvas by the current shake, turning around the given
   * pivot (normally the centre of the view, so the rotation does not swing the
   * corners wildly). Call it between g.save() and g.restore(), before drawing the world.
   */
  apply(g: CanvasRenderingContext2D, pivotX: number, pivotY: number): void {
    if (this.x === 0 && this.y === 0 && this.rotation === 0) return;
    g.translate(pivotX + this.x, pivotY + this.y);
    g.rotate(this.rotation);
    g.translate(-pivotX, -pivotY);
  }

  /**
   * Turns the effect on or off. The reduced-motion setting turns it off: trauma is
   * dropped, add() is ignored and the offsets stay at exactly 0.
   */
  setEnabled(enabled: boolean): void {
    this.active = enabled;
    if (!enabled) this.rest();
  }

  /** Stops any shake and rewinds the clock, so a new round starts from a known state. */
  reset(): void {
    this.time = 0;
    this.rest();
  }

  private rest(): void {
    this.level = 0;
    this.x = 0;
    this.y = 0;
    this.rotation = 0;
  }
}
