/**
 * A small, fast particle system for sparks, dust, smoke puffs and shockwave rings.
 *
 * All particles live in a pool of fixed size that is created once. Emitting,
 * updating and drawing reuse that memory and create no objects, so effects never
 * cause the garbage-collection pauses that show up as stutter on low-end phones.
 *
 * Particles are cosmetic. Give the system its own random stream (rng.fork('fx'))
 * so that turning effects down can never change how a game plays out.
 */

import type { Rng, Vec2 } from './api';
import { TAU } from './math';

/** How one particle is drawn. */
export type ParticleShape = 'dot' | 'spark' | 'square' | 'ring';

/** 'out' fades from solid to nothing; 'inout' fades in first, then out again. */
export type ParticleFade = 'out' | 'inout';

/**
 * Describes one burst of particles.
 *
 * For an effect that emits every frame (an engine trail, say) keep ONE spec in a
 * constant and only change its `x` and `y` before each emit(); writing the object
 * literal inside the game loop would create a new object every frame.
 */
export interface EmitSpec {
  /** Where the particles start, in CSS px. */
  x: number;
  y: number;
  /** How many particles. May be a fraction: 0.5 emits one particle on average every other call. */
  count: number;
  /** Starting speed in px per second: one number, or `[min, max]` to vary it per particle. */
  speed: number | readonly [min: number, max: number];
  /** Middle direction in radians: 0 is right, positive turns clockwise. Default 0. */
  angle?: number;
  /** Total width of the fan of directions around `angle`, in radians. Default: a full circle. */
  spread?: number;
  /** Lifetime range in seconds; every particle gets a random value in it. */
  life: readonly [min: number, max: number];
  /** Size in CSS px at birth and at death; particles grow or shrink between the two. */
  size: readonly [start: number, end: number];
  /** One colour, or a list from which every particle picks at random. */
  colors: string | readonly string[];
  /** Constant acceleration in px per second squared (for example `{ x: 0, y: 300 }` to fall). */
  gravity?: Vec2;
  /**
   * Air resistance per second: 0 or absent means none. With 1 a particle keeps
   * roughly a third of its speed after one second, with 3 about a twentieth.
   */
  drag?: number;
  /**
   * 'dot' (default) is a filled circle and 'square' a filled square, both `size`
   * across; 'square' is the cheapest to draw. 'ring' is a circle outline `size`
   * across. 'spark' is a streak `size` thick whose length follows its speed.
   */
  shape?: ParticleShape;
  /** How opacity changes over the lifetime. Default 'out'. */
  fade?: ParticleFade;
  /** Overlapping particles add up towards white, for fire, sparks and glows. Default false. */
  additive?: boolean;
}

/** Settings for a particle system. */
export interface ParticlesOptions {
  /** The only source of randomness used. Pass a cosmetic fork, never the gameplay stream. */
  rng: Rng;
  /** Most particles alive at once. Default 256. */
  capacity?: number;
}

const DEFAULT_CAPACITY = 256;
const FALLBACK_COLOR = '#ffffff';

const SHAPE_DOT = 0;
const SHAPE_SPARK = 1;
const SHAPE_SQUARE = 2;
const SHAPE_RING = 3;
const SHAPE_CODES: Record<ParticleShape, number> = {
  dot: SHAPE_DOT,
  spark: SHAPE_SPARK,
  square: SHAPE_SQUARE,
  ring: SHAPE_RING,
};

/** Shortest lifetime in seconds. A lifetime of 0 is how a free slot is marked. */
const MIN_LIFE = 0.001;
/** Particles fainter than this cannot be seen, so they are not drawn at all. */
const MIN_VISIBLE_ALPHA = 0.01;
/** Below this size a dot is drawn as a square: it looks the same and costs far less. */
const TINY_DOT_SIZE = 2;
/** A spark's tail reaches back to where it was this many seconds ago. */
const SPARK_TRAIL_SECONDS = 0.05;
/** Ring outlines get thicker as the ring grows, up to this many px. */
const RING_MAX_LINE_WIDTH = 3;

/**
 * Returns `value`, or `floor` when the value is smaller or not a number. Written
 * as a comparison because Math.max() would let not-a-number through.
 */
function atLeast(value: number, floor: number): number {
  if (value > floor) return value;
  return floor;
}

function pickColor(colors: readonly string[], rng: Rng): string {
  return colors[Math.floor(rng.next() * colors.length)] ?? colors[0] ?? FALLBACK_COLOR;
}

/**
 * A pool of particles: emit() bursts on game events, update() once per fixed
 * step and draw() once per frame.
 */
export class Particles {
  /** Most particles that can be alive at once. */
  readonly capacity: number;

  private readonly rng: Rng;

  // One array per property, indexed by slot ("struct of arrays"). A slot is free
  // when its lifetime is 0.
  private readonly posX: Float32Array;
  private readonly posY: Float32Array;
  private readonly velX: Float32Array;
  private readonly velY: Float32Array;
  private readonly gravX: Float32Array;
  private readonly gravY: Float32Array;
  private readonly drags: Float32Array;
  private readonly ages: Float32Array;
  private readonly lifetimes: Float32Array;
  private readonly startSizes: Float32Array;
  private readonly endSizes: Float32Array;
  private readonly shapes: Uint8Array;
  private readonly fadesInOut: Uint8Array;
  private readonly additives: Uint8Array;
  private readonly colors: string[];

  private live = 0;
  /** Where the next search for a free slot starts. */
  private cursor = 0;
  private budget = 1;

  constructor(options: ParticlesOptions) {
    const wanted = options.capacity ?? DEFAULT_CAPACITY;
    const capacity = wanted >= 1 && Number.isFinite(wanted) ? Math.floor(wanted) : DEFAULT_CAPACITY;
    this.capacity = capacity;
    this.rng = options.rng;
    this.posX = new Float32Array(capacity);
    this.posY = new Float32Array(capacity);
    this.velX = new Float32Array(capacity);
    this.velY = new Float32Array(capacity);
    this.gravX = new Float32Array(capacity);
    this.gravY = new Float32Array(capacity);
    this.drags = new Float32Array(capacity);
    this.ages = new Float32Array(capacity);
    this.lifetimes = new Float32Array(capacity);
    this.startSizes = new Float32Array(capacity);
    this.endSizes = new Float32Array(capacity);
    this.shapes = new Uint8Array(capacity);
    this.fadesInOut = new Uint8Array(capacity);
    this.additives = new Uint8Array(capacity);
    this.colors = new Array<string>(capacity).fill(FALLBACK_COLOR);
  }

  /** Number of particles alive right now. */
  get count(): number {
    return this.live;
  }

  /**
   * Scales every later emit() count by `fraction` (0..1). The low graphics-quality
   * setting uses 0.4, so effects stay recognisable but cost less than half.
   */
  setBudget(fraction: number): void {
    if (Number.isNaN(fraction)) return;
    this.budget = Math.min(1, Math.max(0, fraction));
  }

  /** Emits a burst of particles. When the pool is full the oldest particles are replaced. */
  emit(spec: EmitSpec): void {
    const rng = this.rng;
    const wanted = spec.count * this.budget;
    if (!(wanted > 0)) return;

    // A fractional count is rounded up or down at random. With the budget at 0.4, a
    // trail that emits 1 particle per frame keeps 40% of its particles instead of
    // being rounded down to nothing.
    let count = Math.floor(wanted);
    const remainder = wanted - count;
    if (remainder > 0 && rng.next() < remainder) count += 1;
    if (count > this.capacity) count = this.capacity;

    const speed = spec.speed;
    const speedMin = typeof speed === 'number' ? speed : speed[0];
    const speedMax = typeof speed === 'number' ? speed : speed[1];
    const angle = spec.angle ?? 0;
    const spread = spec.spread ?? TAU;
    const lifeMin = spec.life[0];
    const lifeMax = spec.life[1];
    const startSize = atLeast(spec.size[0], 0);
    const endSize = atLeast(spec.size[1], 0);
    const gravityX = spec.gravity?.x ?? 0;
    const gravityY = spec.gravity?.y ?? 0;
    const drag = atLeast(spec.drag ?? 0, 0);
    const shape = SHAPE_CODES[spec.shape ?? 'dot'];
    const fadeInOut = spec.fade === 'inout' ? 1 : 0;
    const additive = spec.additive === true ? 1 : 0;
    const colors = spec.colors;

    for (let n = 0; n < count; n++) {
      const i = this.acquireSlot();
      const direction = angle + (rng.next() - 0.5) * spread;
      const velocity = speedMin + (speedMax - speedMin) * rng.next();
      const lifetime = lifeMin + (lifeMax - lifeMin) * rng.next();
      this.posX[i] = spec.x;
      this.posY[i] = spec.y;
      this.velX[i] = Math.cos(direction) * velocity;
      this.velY[i] = Math.sin(direction) * velocity;
      this.gravX[i] = gravityX;
      this.gravY[i] = gravityY;
      this.drags[i] = drag;
      this.ages[i] = 0;
      this.lifetimes[i] = atLeast(lifetime, MIN_LIFE);
      this.startSizes[i] = startSize;
      this.endSizes[i] = endSize;
      this.shapes[i] = shape;
      this.fadesInOut[i] = fadeInOut;
      this.additives[i] = additive;
      this.colors[i] = typeof colors === 'string' ? colors : pickColor(colors, rng);
    }
  }

  /** Moves and ages every particle by `dt` seconds and frees the ones whose life is over. */
  update(dt: number): void {
    if (this.live === 0 || !(dt > 0)) return;
    const { posX, posY, velX, velY, gravX, gravY, drags, ages, lifetimes, capacity } = this;

    for (let i = 0; i < capacity; i++) {
      const lifetime = lifetimes[i] as number;
      if (lifetime === 0) continue;

      const age = (ages[i] as number) + dt;
      if (age >= lifetime) {
        lifetimes[i] = 0;
        this.live -= 1;
        continue;
      }
      ages[i] = age;

      // Dividing by (1 + drag * dt) slows the particle smoothly and, unlike
      // subtracting, can never reverse its direction however long the step is.
      const damping = 1 / (1 + (drags[i] as number) * dt);
      const vx = ((velX[i] as number) + (gravX[i] as number) * dt) * damping;
      const vy = ((velY[i] as number) + (gravY[i] as number) * dt) * damping;
      velX[i] = vx;
      velY[i] = vy;
      posX[i] = (posX[i] as number) + vx * dt;
      posY[i] = (posY[i] as number) + vy * dt;
    }
  }

  /**
   * Draws every live particle. The context's current globalAlpha fades the whole
   * system, and the context state is left exactly as it was.
   *
   * Styles are only sent to the canvas when they differ from the previous
   * particle's, which keeps a burst of same-coloured particles cheap. Particles
   * are deliberately NOT merged into one big path: overlapping see-through
   * particles must build up brightness, and a merged path would paint them flat.
   */
  draw(g: CanvasRenderingContext2D): void {
    if (this.live === 0) return;
    const { posX, posY, velX, velY, ages, lifetimes, startSizes, endSizes, capacity } = this;
    const { shapes, fadesInOut, additives, colors } = this;

    g.save();
    g.lineCap = 'round';
    const baseAlpha = g.globalAlpha;
    let fillColor = '';
    let strokeColor = '';
    let blend = -1;

    for (let i = 0; i < capacity; i++) {
      const lifetime = lifetimes[i] as number;
      if (lifetime === 0) continue;

      const t = (ages[i] as number) / lifetime;
      const alpha = fadesInOut[i] === 1 ? 4 * t * (1 - t) : 1 - t;
      const startSize = startSizes[i] as number;
      const size = startSize + ((endSizes[i] as number) - startSize) * t;
      if (alpha < MIN_VISIBLE_ALPHA || !(size > 0)) continue;

      const wantedBlend = additives[i] as number;
      if (wantedBlend !== blend) {
        blend = wantedBlend;
        g.globalCompositeOperation = blend === 1 ? 'lighter' : 'source-over';
      }
      g.globalAlpha = baseAlpha * alpha;

      const color = colors[i] as string;
      const x = posX[i] as number;
      const y = posY[i] as number;
      const shape = shapes[i];

      if (shape === SHAPE_SPARK || shape === SHAPE_RING) {
        if (color !== strokeColor) {
          strokeColor = color;
          g.strokeStyle = color;
        }
        g.beginPath();
        if (shape === SHAPE_SPARK) {
          // With round caps a spark that has stopped moving still shows as a dot.
          g.lineWidth = size;
          g.moveTo(x, y);
          g.lineTo(
            x - (velX[i] as number) * SPARK_TRAIL_SECONDS,
            y - (velY[i] as number) * SPARK_TRAIL_SECONDS,
          );
        } else {
          g.lineWidth = Math.min(RING_MAX_LINE_WIDTH, 1 + size * 0.03);
          g.arc(x, y, size / 2, 0, TAU);
        }
        g.stroke();
        continue;
      }

      if (color !== fillColor) {
        fillColor = color;
        g.fillStyle = color;
      }
      if (shape === SHAPE_SQUARE || size < TINY_DOT_SIZE) {
        g.fillRect(x - size / 2, y - size / 2, size, size);
      } else {
        g.beginPath();
        g.arc(x, y, size / 2, 0, TAU);
        g.fill();
      }
    }
    g.restore();
  }

  /** Removes every particle at once, for example when a round restarts. */
  clear(): void {
    this.lifetimes.fill(0);
    this.live = 0;
    this.cursor = 0;
  }

  /** Finds the slot for a new particle: a free one, or the oldest particle when full. */
  private acquireSlot(): number {
    const capacity = this.capacity;
    let slot = this.cursor;
    if (this.live < capacity) {
      // At least one slot is free, so this walk always ends. Starting where the
      // previous search stopped keeps it short.
      const lifetimes = this.lifetimes;
      while ((lifetimes[slot] as number) > 0) slot = slot + 1 === capacity ? 0 : slot + 1;
      this.live += 1;
    } else {
      // Full: take over the particle that has been alive the longest. Starting at
      // the cursor spreads the choice among particles of exactly the same age, so
      // one large burst does not keep overwriting a single slot.
      const ages = this.ages;
      let i = slot;
      for (let n = 1; n < capacity; n++) {
        i = i + 1 === capacity ? 0 : i + 1;
        if ((ages[i] as number) > (ages[slot] as number)) slot = i;
      }
    }
    this.cursor = slot + 1 === capacity ? 0 : slot + 1;
    return slot;
  }
}
