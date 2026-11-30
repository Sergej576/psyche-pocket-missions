/**
 * CRUISE CONTROL - the whole canvas picture, put together.
 *
 *   deep-space backdrop (stars drift past with the spacecraft's speed)
 *   journey map      (map.ts)
 *   timeline strip   (ribbon.ts; on a small canvas of its own that the overlay
 *                    lays over the ribbon's glass card)
 *   spacecraft area  (craft.ts) with a few particles, floating numbers and a
 *                    barely noticeable nudge for the big moments
 *
 * The scene is cosmetic: it reads the state of the rules and the game tells it
 * about events through the small effect methods at the bottom. Its randomness
 * comes from the session's cosmetic stream, never from the rules' stream.
 */

import { createSpaceBackdrop, type SpaceBackdrop } from '@/content/art';
import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { Rng, Viewport } from '@/engine/api';
import { rgba } from '@/engine/color';
import { setFont } from '@/engine/draw';
import { type EmitSpec, Particles } from '@/engine/particles';
import { Shake } from '@/engine/shake';
import type { CruiseState } from '../logic/sim';
import { type CraftLook, CraftView, THRUSTER_X_M } from './craft';
import { type Box, computeLayout, createLayout, type SceneLayout } from './layout';
import { JourneyMap } from './map';
import { Timeline } from './ribbon';

/** Live settings the picture reacts to (read from the game settings every frame). */
export type SceneLook = CraftLook;

/** Where the xenon sparks start, in metres from the centre of the craft: just behind the working thruster. */
const SPARK_X_M = THRUSTER_X_M;
const SPARK_Y_M = 3.2;

/** Height of one status note over the spacecraft (a glass capsule), with its gap. */
const NOTE_ROW = 34;
const FLOAT_SLOTS = 5;
/** Floating numbers younger than this push a new one upwards by FLOAT_STACK_PX. */
const FLOAT_STACK_SECONDS = 0.5;
const FLOAT_STACK_PX = 18;
const FLOAT_SECONDS = 2;
const FLOAT_RISE = 22;
/** Most particles a burst may have: a few quiet sparks, never a firework. */
const MAX_BURST = 12;

// Particle colours, worked out once: soft, partly see-through.
const PLUME_COLORS: readonly string[] = [
  rgba(WORLD_COLORS.ion, 0.7),
  rgba(WORLD_COLORS.ionCore, 0.6),
];
const DATA_COLORS: readonly string[] = [
  rgba(WORLD_COLORS.ionCore, 0.6),
  rgba(UI_COLORS.good, 0.55),
];
const STORM_COLORS: readonly string[] = [
  rgba(WORLD_COLORS.starWarm, 0.4),
  rgba(UI_COLORS.warn, 0.3),
];

interface FloatText {
  text: string;
  color: string;
  x: number;
  y: number;
  age: number;
}

const BACKDROP_OPTIONS = { twinkle: false };
const BACKDROP_TWINKLE = { twinkle: true };

/** The canvas picture of Cruise Control. */
export class Scene {
  readonly layout: SceneLayout = createLayout();
  readonly craft = new CraftView();

  private readonly map = new JourneyMap();
  private readonly timeline = new Timeline();
  /** The timeline's own canvas, for the overlay to lay over the ribbon's glass. */
  readonly stripCanvas: HTMLCanvasElement = this.timeline.canvas;
  private readonly backdrop: SpaceBackdrop;
  private readonly particles: Particles;
  /** A barely noticeable nudge for the big moments (none with reduced motion). */
  private readonly shake = new Shake({ maxOffset: 2.5, maxAngle: 0, decayPerSecond: 1.4 });
  private readonly rng: Rng;
  private readonly floats: FloatText[] = [];
  private readonly mapPaint: Box = { x: 0, y: 0, w: 0, h: 0 };
  private width = 0;
  private height = 0;
  /** Top edge of the control deck: nothing below it is painted. */
  private visibleBottom = 0;
  /** Distance the stars have drifted, in CSS px. */
  private drift = 0;
  private stormLeft = 0;

  // Emit specs are kept and only their position is changed (no objects per frame).
  private readonly plumeSpec: EmitSpec = {
    x: 0,
    y: 0,
    count: 0.2,
    speed: [30, 65],
    angle: Math.PI / 2,
    spread: 0.3,
    life: [0.3, 0.6],
    size: [1.5, 0],
    colors: PLUME_COLORS,
    shape: 'dot',
    additive: true,
  };
  private readonly dataSpec: EmitSpec = {
    x: 0,
    y: 0,
    count: 1,
    speed: [60, 90],
    angle: 0,
    spread: 0.1,
    life: [0.6, 0.9],
    size: [1.8, 0.8],
    colors: DATA_COLORS,
    shape: 'dot',
    fade: 'inout',
  };
  private readonly burstSpec: EmitSpec = {
    x: 0,
    y: 0,
    count: 8,
    speed: [25, 80],
    life: [0.6, 1.1],
    size: [1.6, 0],
    colors: DATA_COLORS,
    shape: 'dot',
    drag: 2.4,
    fade: 'inout',
    additive: true,
  };
  private readonly stormSpec: EmitSpec = {
    x: 0,
    y: 0,
    count: 1,
    speed: [240, 380],
    angle: 0.08,
    spread: 0.1,
    life: [0.8, 1.3],
    size: [1.2, 0.6],
    colors: STORM_COLORS,
    shape: 'spark',
  };

  constructor(fxRng: Rng) {
    this.rng = fxRng;
    this.backdrop = createSpaceBackdrop({ seed: 2023, tint: 'violet' });
    this.particles = new Particles({ rng: fxRng.fork('particles'), capacity: 320 });
    for (let i = 0; i < FLOAT_SLOTS; i++) {
      this.floats.push({ text: '', color: UI_COLORS.text1, x: 0, y: 0, age: FLOAT_SECONDS });
    }
  }

  /**
   * Lays the three areas out for a new canvas size and text size (1 = normal).
   * Returns how many status notes fit over the spacecraft (their band is kept free
   * of the craft).
   */
  resize(view: Viewport, compact: boolean, textScale: number): number {
    this.width = view.width;
    this.height = view.height;
    this.visibleBottom = Math.min(view.height, view.safe.y + view.safe.height);
    computeLayout(view.safe, this.layout, textScale);
    if (this.layout.showMap) {
      const paint = this.mapPaint;
      paint.x = 0;
      paint.y = 0;
      paint.w = view.width;
      paint.h = Math.max(0, this.layout.ribbon.y - 2);
      this.map.layout(this.layout.map, paint, view.dpr);
    }
    this.timeline.layout(this.layout.ribbon, this.layout.ribbonHeader, view.dpr);
    const rows = compact || this.layout.craft.h < 200 ? 1 : 2;
    this.craft.layout(this.layout.craft, 6 + rows * NOTE_ROW);
    return rows;
  }

  /** Advances everything that moves for the eye only, by `dt` seconds of frame time. */
  animate(state: CruiseState, dt: number, look: SceneLook, ending: boolean): void {
    this.particles.setBudget(look.lowQuality ? 0.4 : look.reducedMotion ? 0.5 : 1);
    this.shake.setEnabled(!look.reducedMotion);
    this.craft.animate(state, dt, look);
    if (!look.reducedMotion) this.drift += dt * (5 + state.speed * 8);

    const pose = this.craft.pose;
    if (state.thrustFactor > 0 && !ending) {
      // A few sparks of xenon leaving the one working thruster.
      const spec = this.plumeSpec;
      const s = pose.scale;
      const turn = this.craft.rotation;
      const cos = Math.cos(turn);
      const sin = Math.sin(turn);
      spec.x = pose.x + (SPARK_X_M * cos - SPARK_Y_M * sin) * s;
      spec.y = pose.y + (SPARK_X_M * sin + SPARK_Y_M * cos) * s;
      spec.angle = Math.PI / 2 + turn;
      spec.count = 0.1 + 0.15 * state.thrustFactor;
      this.particles.emit(spec);
    }
    if (state.science && this.openChance(state) && !ending) {
      // Data drifting in from the target while an opportunity is open.
      const spec = this.dataSpec;
      const angle = this.rng.range(-2.6, -0.5);
      const reach = pose.scale * 7;
      spec.x = pose.x + Math.cos(angle) * reach;
      spec.y = pose.y + Math.sin(angle) * reach;
      spec.angle = angle + Math.PI;
      spec.speed = reach / 0.85;
      spec.count = 0.1;
      this.particles.emit(spec);
    }
    if (this.stormLeft > 0) {
      this.stormLeft -= dt;
      const box = this.layout.craft;
      const spec = this.stormSpec;
      spec.x = box.x - 8;
      spec.y = box.y + this.rng.range(0.05, 0.95) * box.h;
      spec.count = 0.3;
      this.particles.emit(spec);
    }
    this.particles.update(dt);
    this.shake.update(dt);
    for (const item of this.floats) if (item.age < FLOAT_SECONDS) item.age += dt;
  }

  /** Draws the whole picture. */
  draw(g: CanvasRenderingContext2D, state: CruiseState, time: number, look: SceneLook): void {
    const width = this.width;
    const height = this.height;
    // Nothing below the top of the control deck is ever seen (the deck, the briefing
    // or the outcome sheet covers it), so it is not painted. The top stays painted:
    // the HUD is hidden while the briefing shows the picture.
    g.save();
    g.beginPath();
    g.rect(0, 0, width, this.visibleBottom);
    g.clip();
    this.backdrop.draw(
      g,
      width,
      height,
      0,
      -this.drift,
      time,
      look.lowQuality || look.reducedMotion ? BACKDROP_OPTIONS : BACKDROP_TWINKLE,
    );
    if (this.layout.showMap) this.map.draw(g, state, time, look);
    this.timeline.draw(state, look);

    // The spacecraft area. Its clip starts behind the ribbon's glass card, not at
    // the area's own top, so that a large Mars passing by is never cut off flat.
    const box = this.layout.craft;
    const top = Math.min(box.y, this.layout.ribbon.y + 8);
    g.save();
    g.beginPath();
    g.rect(0, top, width, this.visibleBottom - top);
    g.clip();
    g.translate(this.shake.offsetX, this.shake.offsetY);
    this.craft.draw(g, state, time, look);
    this.particles.draw(g);
    this.drawFloats(g);
    g.restore();
    g.restore();
  }

  /** Releases the cached sky and map images and the timeline's canvas. */
  dispose(): void {
    this.backdrop.dispose();
    this.map.dispose();
    this.timeline.dispose();
    this.particles.clear();
  }

  // -------------------------------------------------------------------------
  // Effects the game asks for
  // -------------------------------------------------------------------------

  /**
   * A few soft motes drifting out from the spacecraft (capture, arrival, flyby):
   * about half of `count`, and never more than MAX_BURST.
   */
  sparkle(colors: readonly string[], count: number, spread = 1): void {
    const spec = this.burstSpec;
    const pose = this.craft.pose;
    spec.x = pose.x;
    spec.y = pose.y;
    spec.colors = colors;
    spec.count = Math.min(MAX_BURST, Math.ceil(count / 2));
    spec.speed = spread === 1 ? BURST_SPEED : BURST_SPEED_WIDE;
    this.particles.emit(spec);
  }

  /**
   * A number or word that rises from the spacecraft and fades. Numbers that come
   * at the same moment stack upwards instead of covering each other.
   */
  float(text: string, color: string): void {
    let slot = this.floats[0] as FloatText;
    let stacked = 0;
    for (const item of this.floats) {
      if (item.age > slot.age) slot = item;
      if (item.age < FLOAT_STACK_SECONDS) stacked += 1;
    }
    const pose = this.craft.pose;
    slot.text = text;
    slot.color = color;
    slot.x = pose.x + (stacked % 2 === 0 ? -1 : 1) * Math.min(stacked, 1) * pose.scale * 2;
    slot.y = pose.y - pose.scale * 3.4 - stacked * FLOAT_STACK_PX;
    slot.age = 0;
  }

  /** A solar storm sweeps across the picture. */
  storm(): void {
    this.stormLeft = 1.6;
    this.craft.storm();
    this.shake.add(0.35);
  }

  /** The camera nudge of a big moment (does nothing with reduced motion). */
  nudge(trauma: number): void {
    this.shake.add(trauma);
  }

  // -------------------------------------------------------------------------

  private openChance(state: CruiseState): boolean {
    for (let i = state.cursors.opportunityFirst; i < state.cursors.opportunityNext; i++) {
      const item = state.opportunities[i];
      if (item !== undefined && item.status === 'open' && !item.captured) return true;
    }
    return false;
  }

  private drawFloats(g: CanvasRenderingContext2D): void {
    setFont(g, 15, 600, FONTS.display);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const item of this.floats) {
      if (item.age >= FLOAT_SECONDS) continue;
      const t = item.age / FLOAT_SECONDS;
      // Fades in, rises a little, and fades out slowly.
      g.globalAlpha = t < 0.15 ? t / 0.15 : 1 - (t - 0.15) / 0.85;
      g.fillStyle = FLOAT_SHADOW;
      const y = item.y - FLOAT_RISE * t;
      g.fillText(item.text, item.x, y + 1);
      g.fillStyle = item.color;
      g.fillText(item.text, item.x, y);
    }
    g.globalAlpha = 1;
    g.textBaseline = 'alphabetic';
  }
}

const BURST_SPEED: readonly [number, number] = [25, 80];
const BURST_SPEED_WIDE: readonly [number, number] = [35, 110];
/** A soft dark edge under the floating numbers, so they read over the bright arrays. */
const FLOAT_SHADOW = rgba(UI_COLORS.space0, 0.6);
