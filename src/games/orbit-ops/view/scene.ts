/**
 * ORBIT OPS - the canvas scene.
 *
 * Asteroid Psyche in the middle (an artist's concept), lit by the season's
 * sunlight: in the dark season only a thin crescent is lit, which is the visual
 * reason why the order of the orbits matters. Around it the four orbit rings
 * (not to scale), the spacecraft on its ring, the ring the player is looking at
 * in the blue tint, and while a block plays: a quicker orbit, the transfer
 * spiral with a faint blue plume, and the instruments at work (the cameras'
 * field of view, radio waves to Earth, magnetometer field lines, spectrometer
 * data rising from the surface).
 *
 * THE LOOK is a quiet instrument view: hairlines in white at a low opacity, one
 * blue for what the player selected, small sentence-case labels, slow motion and
 * only a few faint particles. Nothing flashes, glows brightly or shakes.
 *
 * The scene only READS the simulation state and a small "focus" object kept by
 * the game. Cosmetic motion (spin, orbit, waves) runs on render time; particles
 * run on the fixed update steps. Nothing is allocated per frame: every object
 * used while drawing lives in a field of this class.
 */

import {
  createSpaceBackdrop,
  drawSpacecraft,
  drawSun,
  type SpaceBackdrop,
  type SpaceBackdropDrawOptions,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { Rng, Viewport } from '@/engine/api';
import { rgba } from '@/engine/color';
import { fillRoundRect, measureCached, setFont, strokeRoundRect } from '@/engine/draw';
import { clamp, clamp01, damp, lerp, TAU } from '@/engine/math';
import { type EmitSpec, Particles } from '@/engine/particles';
import { drawGlow } from '@/engine/sprites';
import { easeInOutCubic } from '@/engine/tween';
import type { GameSettings } from '@/logic/api';
import { CONFIG } from '../logic/config';
import { ORBITS, type Orbit, type State } from '../logic/sim';
import { LitAsteroid } from './lit-asteroid';
import { TEXT } from './model';
import {
  BADGE_CURRENT,
  BADGE_LOCKED,
  BADGE_PLAIN,
  BADGE_SELECTED,
  type BadgeLook,
  drawBadge,
  drawPadlock,
  INSTRUMENT_COLORS,
  LOCKED_DASH,
  NO_DASH,
  OUTER_RING,
  RING_CURRENT,
  RING_FACTORS,
  RING_FAR,
  RING_LOCKED,
  RING_PLAIN,
  RING_SELECTED,
  RING_SELECTED_HALO,
  RING_SELECTED_WIDTH,
  RING_WIDTH,
  traceRingHalf,
} from './orbit-art';

/** What the game tells the scene about the player's view of the plan. */
export interface SceneFocus {
  /** The orbit the player is looking at (highlighted ring), or null (verdict, end). */
  selected: Orbit | null;
  /** Whether that orbit can be chosen. */
  selectedOpen: boolean;
  /** Rings that are locked for the next decision. */
  locked: Record<Orbit, boolean>;
}

/** Space kept free at the bottom of the scene for the date and sunlight chips (DOM). */
export const CHIP_ROW = 34;
/**
 * Below this scene height (the shortest phones) the chips are left out, so the
 * rings keep some room; the forecast strip still shows the sunlight.
 */
const COMPACT_SCENE = 140;

/** True when the scene is too short for the chips (see COMPACT_SCENE). */
export function isCompactScene(safeHeight: number): boolean {
  return safeHeight < COMPACT_SCENE;
}

const SIDE_MARGIN = 12;
const TOP_MARGIN = 10;
/** The planner's top corners are rounded: the sky must reach this far below its top edge. */
const DECK_CORNER = 24;
/** The Sun's centre stays this many of its radii below the HUD, so its corona does too. */
const SUN_CLEARANCE = 2.6;
/** Largest asteroid radius, so tablets do not get a giant rock. */
const MAX_RADIUS = 86;
/** The ellipses are this flat at least / at most (ry / rx). */
const FLAT_MIN = 0.3;
const FLAT_MAX = 0.62;

/** Cosmetic speeds in radians per second (decision, block playing). */
const SPIN_IDLE = 0.08;
const SPIN_BUSY = 0.42;
const ORBIT_IDLE = 0.22;
const ORBIT_BUSY = 1.25;
/** How quickly the shown sunlight follows a change (per second). */
const LIGHT_FOLLOW = 2.4;

/** Rings in high contrast: thicker lines in solid colours. */
const RING_WIDTH_HC = 2;
const RING_SELECTED_WIDTH_HC = 2.5;
/** Width of the faint line under the selected ring. */
const RING_HALO_WIDTH = 5;
/** The dashed spiral to the selected orbit: the player's plan, so the tint, quietly. */
const GHOST_PATH = rgba(UI_COLORS.accentText, 0.6);
const GHOST_DASH: readonly number[] = [2, 4];

const FIELD_DASH: readonly number[] = [1.5, 6];
/** The small label next to the spacecraft ("Safe mode", "No radio link"). */
const LABEL_TEXT = UI_COLORS.text1;
const LABEL_BACK = rgba(UI_COLORS.space0, 0.74);
const LABEL_EDGE = rgba(UI_COLORS.text1, 0.14);
const LABEL_LEADER = rgba(UI_COLORS.text1, 0.28);
const LABEL_HEIGHT = 22;
/** The ring that spreads when the answer is shown: amber, the colour of the goal. */
const REVEAL_STROKE = UI_COLORS.highlight;

/** Spectrometer data: a few pale motes rising from the surface towards the spacecraft. */
const MOTE_COLORS: readonly string[] = [
  rgba(INSTRUMENT_COLORS.data, 0.7),
  rgba(UI_COLORS.text1, 0.45),
];
const PLUME_COLORS: readonly string[] = [
  rgba(WORLD_COLORS.ion, 0.5),
  rgba(WORLD_COLORS.ionCore, 0.38),
];
/** A clue was found: a few warm and white specks drift away from the asteroid. */
const SPECK_COLORS: readonly string[] = [
  rgba(UI_COLORS.highlight, 0.75),
  rgba(UI_COLORS.text1, 0.55),
];

/** Strength of the thruster plume while moving between orbits (1 would be full thrust). */
const THRUST = 0.5;
/** One mote per this many seconds while the spectrometer works. */
const MOTE_INTERVAL = 0.22;
/** One plume puff per this many seconds while moving between orbits. */
const PLUME_INTERVAL = 0.08;
/** Seconds the truth-reveal ring needs to spread out. */
const REVEAL_SECONDS = 2;

/** Specks when a clue is found and motes of a discovery (fewer with reduced motion). */
const SPECK_COUNT = 9;
const SPECK_COUNT_CALM = 4;
const DISCOVERY_COUNT = 7;
const DISCOVERY_COUNT_CALM = 3;

/** Particle budget for the low graphics quality setting (and calmer motion). */
const LOW_BUDGET = 0.4;
const CALM_BUDGET = 0.25;

/** The canvas scene of Orbit Ops. */
export class OrbitScene {
  // --- layout (recomputed in resize) ---------------------------------------
  private cx = 0;
  private cy = 0;
  private r = 40;
  private flat = 0.42;
  private dpr = 1;
  private width = 0;
  private height = 0;
  private safeTop = 0;
  private safeLeft = 0;
  private safeBottom = 0;
  private sunR = 12;
  private craftScale = 1;
  private badgeSize = 16;

  // --- animation state ------------------------------------------------------
  private spin = 0.7;
  private craftAngle = 0.6;
  private sunShown = 1;
  private clock = 0;
  private revealAge = REVEAL_SECONDS;
  private moteTimer = 0;
  private plumeTimer = 0;
  private first = true;

  // --- reused objects -------------------------------------------------------
  private readonly backdrop: SpaceBackdrop;
  private readonly backdropOptions: SpaceBackdropDrawOptions = { twinkle: false, dim: 0 };
  /**
   * The backdrop (sky and stars) painted once per canvas size into a canvas with
   * the same pixel grid, then copied 1:1 every frame. Stretching the shared sky
   * image over the whole canvas every frame was the most expensive part of a
   * frame on slow phones. Null where no 2D canvas can be made (unit tests).
   */
  private sky: HTMLCanvasElement | null = null;
  private skyPossible = true;
  private readonly asteroid = new LitAsteroid();
  private readonly particles: Particles;
  private readonly pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
  private readonly craftStyle: SpacecraftStyle = { thrust: 0, arrayLight: 1, time: 0 };
  private readonly craft = { x: 0, y: 0, behind: false, angle: 0, factor: 1 };
  /** One spec per effect, made once; only positions and directions change per emission. */
  private readonly moteSpeed: [number, number] = [40, 60];
  private readonly moteSpec: EmitSpec = {
    x: 0,
    y: 0,
    count: 1,
    speed: this.moteSpeed,
    life: [0.7, 0.95],
    size: [1.6, 0.6],
    colors: MOTE_COLORS,
    angle: 0,
    spread: 0.2,
    fade: 'inout',
  };
  private readonly plumeSpec: EmitSpec = {
    x: 0,
    y: 0,
    count: 1,
    speed: [10, 20],
    life: [0.45, 0.75],
    size: [1.8, 0.4],
    colors: PLUME_COLORS,
    angle: 0,
    spread: 0.4,
    additive: true,
  };
  private readonly speckSpec: EmitSpec = {
    x: 0,
    y: 0,
    count: SPECK_COUNT,
    speed: [12, 34],
    life: [1.2, 1.9],
    size: [1.8, 0.5],
    colors: SPECK_COLORS,
    spread: TAU,
    drag: 0.9,
    fade: 'inout',
  };
  private readonly discoverySpec: EmitSpec = {
    x: 0,
    y: 0,
    count: DISCOVERY_COUNT,
    speed: [8, 24],
    life: [0.9, 1.4],
    size: [1.6, 0.4],
    colors: MOTE_COLORS,
    spread: TAU,
    fade: 'inout',
  };
  private readonly fxRng: Rng;
  private readonly settings: Readonly<GameSettings>;

  constructor(seed: number, fxRng: Rng, settings: Readonly<GameSettings>) {
    this.fxRng = fxRng;
    this.settings = settings;
    this.backdrop = createSpaceBackdrop({ seed, tint: 'violet' });
    this.particles = new Particles({ rng: fxRng, capacity: 96 });
  }

  /** Recomputes the layout for a new canvas size. */
  resize(view: Viewport): void {
    const safe = view.safe;
    this.width = view.width;
    this.height = view.height;
    this.dpr = view.dpr;
    this.safeTop = safe.y;
    this.safeLeft = safe.x;
    this.safeBottom = safe.y + safe.height;
    const w = Math.max(1, safe.width - 2 * SIDE_MARGIN);
    const chips = isCompactScene(safe.height) ? 0 : CHIP_ROW;
    const h = Math.max(1, safe.height - TOP_MARGIN - chips);
    let r = Math.min((w / 2 - 10) / OUTER_RING, MAX_RADIUS);
    // The flattest allowed ellipse must still fit the height.
    r = Math.min(r, h / (2 * FLAT_MIN * OUTER_RING));
    this.r = Math.max(10, r);
    this.flat = clamp((h * 0.94) / (2 * OUTER_RING * this.r), FLAT_MIN, FLAT_MAX);
    this.cx = safe.x + safe.width / 2;
    this.cy = safe.y + TOP_MARGIN + h / 2;
    this.sunR = clamp(this.r * 0.17, 5, 9);
    this.craftScale = clamp(this.r * 0.56, 16, 36) / 24.76;
    this.badgeSize = clamp(this.r * 0.36, 16, 19);
  }

  /** Called once per fixed step: particles and the steady emitters. */
  update(dt: number, state: Readonly<State>): void {
    const settings = this.settings;
    this.particles.setBudget(
      settings.reducedMotion ? CALM_BUDGET : settings.quality === 'low' ? LOW_BUDGET : 1,
    );
    this.particles.update(dt);
    this.revealAge += dt;

    if (state.phase !== 'busy') return;
    const transferring = this.transferProgress(state) < 1;
    if (transferring) {
      this.plumeTimer += dt;
      while (this.plumeTimer >= PLUME_INTERVAL) {
        this.plumeTimer -= PLUME_INTERVAL;
        this.emitPlume();
      }
      return;
    }
    const info = state.blocks[state.block];
    if (info === undefined || info.gains.elements <= 0) return;
    this.moteTimer += dt;
    while (this.moteTimer >= MOTE_INTERVAL) {
      this.moteTimer -= MOTE_INTERVAL;
      this.emitMote();
    }
  }

  /**
   * The orbit whose ring passes closest to a point (CSS px), or null when the
   * point is on the asteroid or far from every ring. Rings are thin, so the
   * tolerance is generous: half the gap between neighbouring rings.
   */
  ringAt(x: number, y: number): Orbit | null {
    const dx = (x - this.cx) / this.r;
    const dy = (y - this.cy) / (this.r * this.flat);
    const factor = Math.hypot(dx, dy);
    if (factor < 1.15) return null;
    let best: Orbit | null = null;
    let bestDistance = 0.28;
    for (let i = 0; i < ORBITS.length; i++) {
      const orbit = ORBITS[i] as Orbit;
      const distance = Math.abs(factor - RING_FACTORS[orbit]);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = orbit;
      }
    }
    return best;
  }

  /** A few specks drifting away from the asteroid: a clue was found. */
  celebrate(): void {
    const e = this.speckSpec;
    e.x = this.cx;
    e.y = this.cy;
    e.count = this.settings.reducedMotion ? SPECK_COUNT_CALM : SPECK_COUNT;
    this.particles.emit(e);
  }

  /** A few motes on the surface: a discovery. */
  discovery(): void {
    const e = this.discoverySpec;
    e.x = this.cx + this.r * 0.35;
    e.y = this.cy - this.r * 0.15;
    e.count = this.settings.reducedMotion ? DISCOVERY_COUNT_CALM : DISCOVERY_COUNT;
    this.particles.emit(e);
  }

  /** The ring that spreads from the asteroid when the answer of the game is shown. */
  reveal(): void {
    this.revealAge = 0;
  }

  /** Draws the scene. `time` and `dt` are render seconds (cosmetic motion only). */
  render(
    g: CanvasRenderingContext2D,
    state: Readonly<State>,
    focus: Readonly<SceneFocus>,
    time: number,
    dt: number,
  ): void {
    const settings = this.settings;
    const calm = settings.reducedMotion;
    const busy = state.phase === 'busy';
    const step = Math.min(dt, 0.1);
    this.clock += step;

    // Cosmetic motion: the asteroid turns, the spacecraft circles, the light follows.
    if (!calm) {
      this.spin += step * (busy ? SPIN_BUSY : SPIN_IDLE);
      this.craftAngle += step * (busy ? ORBIT_BUSY : ORBIT_IDLE) * this.orbitRate(state);
    } else if (busy) {
      this.craftAngle += step * ORBIT_IDLE;
    }
    const target = targetSunlight(state);
    this.sunShown = calm || this.first ? target : damp(this.sunShown, target, LIGHT_FOLLOW, step);
    this.first = false;

    this.drawSky(g, time);

    const light = this.sunShown;
    const sun = this.sunPosition(light);
    drawSun(g, sun.x, sun.y, this.sunR * lerp(0.85, 1, light), calm ? 0 : time);
    const lightAngle = Math.atan2(sun.y - this.cy, sun.x - this.cx);

    this.placeCraft(state);
    const science = busy && this.transferProgress(state) >= 1;

    // Far halves of the rings, then whatever is behind the asteroid.
    for (let i = 0; i < ORBITS.length; i++)
      this.strokeRing(g, ORBITS[i] as Orbit, false, focus, state);
    if (focus.selected !== null && !busy && state.phase === 'decision') {
      this.drawGhostPath(g, state, focus);
    }
    if (this.craft.behind) this.drawCraftAndInstruments(g, state, science, time);

    this.asteroid.draw(g, this.cx, this.cy, this.r, this.spin, lightAngle, light, -0.18, this.dpr);
    if (science) this.drawFieldLines(g, state);

    for (let i = 0; i < ORBITS.length; i++)
      this.strokeRing(g, ORBITS[i] as Orbit, true, focus, state);
    if (!this.craft.behind) this.drawCraftAndInstruments(g, state, science, time);

    // Badges sit on the right ends of the rings; when the rings are too close for
    // all four, only the selected one and the spacecraft's own are labelled.
    const roomy = (RING_FACTORS.C - RING_FACTORS.D) * this.r >= this.badgeSize + 2;
    for (let i = ORBITS.length - 1; i >= 0; i--) {
      const orbit = ORBITS[i] as Orbit;
      if (roomy || orbit === focus.selected || orbit === state.orbit) {
        this.drawRingBadge(g, orbit, focus, state);
      }
    }

    this.particles.draw(g);
    this.drawReveal(g);
    this.drawStateLabel(g, state);
  }

  /** Releases cached images. */
  dispose(): void {
    this.backdrop.dispose();
    this.asteroid.dispose();
    this.sky = null;
  }

  /**
   * The background: the cached sky copied 1:1. The planner is frosted glass, so
   * the sky continues underneath it; where the glass is drawn solid (low graphics
   * quality, high contrast) only the rows down to the planner's rounded top
   * corners are copied. Falls back to drawing the shared backdrop directly when
   * no cache can be made.
   */
  private drawSky(g: CanvasRenderingContext2D, time: number): void {
    const canvas = g.canvas;
    const sky = this.prepareSky(canvas.width, canvas.height);
    if (sky === null) {
      this.backdrop.draw(g, this.width, this.height, 0, 0, time, this.backdropOptions);
      return;
    }
    const solidDeck = this.settings.quality === 'low' || this.settings.highContrast;
    const visible = solidDeck ? Math.min(this.height, this.safeBottom + DECK_CORNER) : this.height;
    const rows = Math.min(sky.height, Math.ceil((visible / this.height) * sky.height));
    g.drawImage(sky, 0, 0, sky.width, rows, 0, 0, this.width, (rows / sky.height) * this.height);
  }

  /** Paints the sky cache for a pixel grid (only when the grid changed). */
  private prepareSky(pixelWidth: number, pixelHeight: number): HTMLCanvasElement | null {
    if (!this.skyPossible || !(pixelWidth > 0) || !(pixelHeight > 0)) return null;
    const known = this.sky;
    if (known !== null && known.width === pixelWidth && known.height === pixelHeight) return known;
    const canvas = known ?? document.createElement('canvas');
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    let context: CanvasRenderingContext2D | null = null;
    try {
      context = canvas.getContext('2d');
    } catch {
      context = null;
    }
    if (context === null || !(this.width > 0) || !(this.height > 0)) {
      this.skyPossible = context !== null;
      return null;
    }
    context.setTransform(pixelWidth / this.width, 0, 0, pixelHeight / this.height, 0, 0);
    this.backdrop.draw(context, this.width, this.height, 0, 0, 0, this.backdropOptions);
    this.sky = canvas;
    return canvas;
  }

  // -------------------------------------------------------------------------
  // Positions
  // -------------------------------------------------------------------------

  /** Inner orbits are faster (a hint of Kepler), relative to orbit A. */
  private orbitRate(state: Readonly<State>): number {
    const factor = RING_FACTORS[state.orbit];
    return Math.min(2.2, (OUTER_RING / factor) ** 1.1);
  }

  /** 0..1: how far the move between orbits has come (1 when there is none). */
  private transferProgress(state: Readonly<State>): number {
    if (state.phase !== 'busy' || state.busy.steps === 0) return 1;
    const seconds = state.busy.steps * CONFIG.transfer.timePerStep * CONFIG.time.blockSeconds;
    return seconds > 0 ? clamp01(state.phaseTime / seconds) : 1;
  }

  /**
   * Where the Sun stands: in front and low in the bright season, further back in
   * the dark. It is a small disc near the left edge, and it keeps its corona
   * clear of the HUD above the scene.
   */
  private readonly sunPoint = { x: 0, y: 0 };
  private sunPosition(light: number): { x: number; y: number } {
    const ryOuter = OUTER_RING * this.r * this.flat;
    const p = this.sunPoint;
    p.x = this.safeLeft + this.sunR + lerp(10, 16, light);
    p.y = Math.max(
      this.safeTop + this.sunR * SUN_CLEARANCE,
      this.cy - ryOuter * lerp(1.25, 0.55, light),
    );
    return p;
  }

  /** Puts the spacecraft on its ring (or on the way between two). */
  private placeCraft(state: Readonly<State>): void {
    const progress = this.transferProgress(state);
    const to = RING_FACTORS[state.orbit];
    const from = state.phase === 'busy' ? RING_FACTORS[state.busy.from] : to;
    const factor = lerp(from, to, easeInOutCubic(progress));
    const rx = factor * this.r;
    const ry = rx * this.flat;
    const a = this.craftAngle;
    const c = this.craft;
    c.factor = factor;
    c.x = this.cx + rx * Math.cos(a);
    c.y = this.cy + ry * Math.sin(a);
    c.behind = Math.sin(a) < 0;
    // Along the direction of flight, so the plume trails behind during a move.
    c.angle = Math.atan2(ry * Math.cos(a), -rx * Math.sin(a)) + Math.PI / 2;
  }

  // -------------------------------------------------------------------------
  // Rings
  // -------------------------------------------------------------------------

  private strokeRing(
    g: CanvasRenderingContext2D,
    orbit: Orbit,
    near: boolean,
    focus: Readonly<SceneFocus>,
    state: Readonly<State>,
  ): void {
    const hc = this.settings.highContrast;
    const rx = RING_FACTORS[orbit] * this.r;
    const ry = rx * this.flat;
    const selected =
      focus.selected === orbit && state.phase !== 'verdict' && state.phase !== 'over';
    const locked = focus.locked[orbit];
    // The far half is a little fainter: the ring reads as lying around the asteroid.
    const depth = near || hc ? 1 : RING_FAR;
    if (selected) {
      const open = focus.selectedOpen;
      if (open && !hc) {
        g.lineWidth = RING_HALO_WIDTH;
        g.strokeStyle = RING_SELECTED_HALO;
        traceRingHalf(g, this.cx, this.cy, rx, ry, near);
        g.stroke();
      }
      // An orbit that cannot be chosen keeps the tint (it is what the player is
      // looking at) but is drawn dashed, like every locked ring.
      g.setLineDash(open ? NO_DASH : LOCKED_DASH);
      g.lineWidth = hc ? RING_SELECTED_WIDTH_HC : RING_SELECTED_WIDTH;
      g.strokeStyle = RING_SELECTED;
    } else if (locked) {
      g.setLineDash(LOCKED_DASH);
      g.lineWidth = hc ? RING_WIDTH_HC : RING_WIDTH;
      g.strokeStyle = hc ? UI_COLORS.lineStrong : RING_LOCKED;
    } else if (orbit === state.orbit) {
      g.lineWidth = hc ? RING_WIDTH_HC : RING_WIDTH;
      g.strokeStyle = hc ? UI_COLORS.text1 : RING_CURRENT;
    } else {
      g.lineWidth = hc ? RING_WIDTH_HC : RING_WIDTH;
      g.strokeStyle = hc ? UI_COLORS.lineStrong : RING_PLAIN;
    }
    g.globalAlpha = depth;
    traceRingHalf(g, this.cx, this.cy, rx, ry, near);
    g.stroke();
    g.globalAlpha = 1;
    g.setLineDash(NO_DASH);
  }

  /** The letter of each ring at its right end; a padlock above a locked selected ring. */
  private drawRingBadge(
    g: CanvasRenderingContext2D,
    orbit: Orbit,
    focus: Readonly<SceneFocus>,
    state: Readonly<State>,
  ): void {
    const x = this.cx + RING_FACTORS[orbit] * this.r;
    const y = this.cy;
    const planning = state.phase === 'decision' || state.phase === 'busy';
    let look: BadgeLook = BADGE_PLAIN;
    if (planning && focus.selected === orbit) look = BADGE_SELECTED;
    else if (orbit === state.orbit) look = BADGE_CURRENT;
    else if (focus.locked[orbit]) look = BADGE_LOCKED;
    drawBadge(g, x, y, this.badgeSize, orbit, look, this.settings.highContrast ? 2 : 1);
    if (focus.locked[orbit] && planning && focus.selected === orbit) {
      g.fillStyle = UI_COLORS.text1;
      drawPadlock(g, x, y - this.badgeSize * 1.1, this.badgeSize * 0.62);
    }
  }

  /** The dashed spiral from the spacecraft to the orbit the player is looking at. */
  private drawGhostPath(
    g: CanvasRenderingContext2D,
    state: Readonly<State>,
    focus: Readonly<SceneFocus>,
  ): void {
    const target = focus.selected;
    if (target === null || target === state.orbit || !focus.selectedOpen) return;
    const from = RING_FACTORS[state.orbit];
    const to = RING_FACTORS[target];
    const start = this.craftAngle;
    const sweep = 1.7;
    const points = 18;
    g.setLineDash(GHOST_DASH);
    g.lineWidth = this.settings.highContrast ? 2 : 1;
    g.strokeStyle = this.settings.highContrast ? RING_SELECTED : GHOST_PATH;
    g.beginPath();
    for (let i = 0; i <= points; i++) {
      const t = i / points;
      const factor = lerp(from, to, easeInOutCubic(t)) * this.r;
      const a = start + sweep * t;
      const x = this.cx + factor * Math.cos(a);
      const y = this.cy + factor * this.flat * Math.sin(a);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
    g.setLineDash(NO_DASH);
  }

  // -------------------------------------------------------------------------
  // Spacecraft and instruments
  // -------------------------------------------------------------------------

  private drawCraftAndInstruments(
    g: CanvasRenderingContext2D,
    state: Readonly<State>,
    science: boolean,
    time: number,
  ): void {
    const c = this.craft;
    const info = science ? state.blocks[state.block] : undefined;
    const safeMode = info !== undefined && info.incident === 'safe-mode';
    const strength = safeMode ? 0.45 : 1;
    if (info !== undefined) {
      if (info.gains.maps > 0) this.drawCameraCone(g, strength);
      if (info.gains.gravity > 0) this.drawRadioWaves(g, strength);
      if (info.gains.elements > 0) {
        drawGlow(g, c.x, c.y, this.r * 0.28, INSTRUMENT_COLORS.data, 0.12 * strength, true);
      }
    }
    const depth = 1 + 0.1 * Math.sin(this.craftAngle);
    const pose = this.pose;
    pose.x = c.x;
    pose.y = c.y;
    pose.scale = this.craftScale * depth;
    pose.rotation = c.angle;
    const style = this.craftStyle;
    style.thrust = state.phase === 'busy' && this.transferProgress(state) < 1 ? THRUST : 0;
    style.arrayLight = 0.35 + 0.65 * this.sunShown;
    style.time = time;
    g.globalAlpha = c.behind ? 0.85 : 1;
    drawSpacecraft(g, pose, style);
    g.globalAlpha = 1;
  }

  /** The cameras at work: a faint field of view from the spacecraft to the surface, clearer in good light. */
  private drawCameraCone(g: CanvasRenderingContext2D, strength: number): void {
    const c = this.craft;
    const dx = this.cx - c.x;
    const dy = this.cy - c.y;
    const length = Math.hypot(dx, dy) || 1;
    // Perpendicular to the line of sight, for the width of the cone's foot.
    const px = -dy / length;
    const py = dx / length;
    const sweep = this.settings.reducedMotion ? 0 : Math.sin(this.clock * 0.8) * 0.24 * this.r;
    const half = this.r * 0.3;
    const footX = this.cx + px * sweep;
    const footY = this.cy + py * sweep * this.flat;
    g.globalAlpha = (0.03 + 0.07 * this.sunShown) * strength;
    g.fillStyle = INSTRUMENT_COLORS.view;
    g.beginPath();
    g.moveTo(c.x, c.y);
    g.lineTo(footX + px * half, footY + py * half);
    g.lineTo(footX - px * half, footY - py * half);
    g.closePath();
    g.fill();
    g.globalAlpha = 1;
  }

  /** Radio tracking: waves leaving the spacecraft towards Earth (upper right). */
  private drawRadioWaves(g: CanvasRenderingContext2D, strength: number): void {
    const c = this.craft;
    const calm = this.settings.reducedMotion;
    g.strokeStyle = INSTRUMENT_COLORS.radio;
    g.lineWidth = 1;
    for (let i = 0; i < 3; i++) {
      const phase = calm ? (i + 1) / 4 : (this.clock * 0.45 + i / 3) % 1;
      const radius = 6 + phase * this.r * 0.7;
      g.globalAlpha = 0.5 * (1 - phase) * strength;
      g.beginPath();
      g.arc(c.x, c.y, radius, -0.8 - 0.45, -0.8 + 0.45);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  /** The magnetometer listening: faint field lines around the asteroid. */
  private drawFieldLines(g: CanvasRenderingContext2D, state: Readonly<State>): void {
    const info = state.blocks[state.block];
    if (info === undefined || info.gains.magnetism <= 0 || this.settings.quality === 'low') return;
    g.setLineDash(FIELD_DASH);
    g.lineDashOffset = this.settings.reducedMotion ? 0 : -this.clock * 4;
    g.lineWidth = 1;
    g.strokeStyle = INSTRUMENT_COLORS.field;
    for (let i = -1; i <= 1; i += 2) {
      g.beginPath();
      g.ellipse(this.cx, this.cy, this.r * 1.25, this.r * 0.52, i * 0.55, 0, TAU);
      g.stroke();
    }
    g.setLineDash(NO_DASH);
    g.lineDashOffset = 0;
  }

  private emitMote(): void {
    const c = this.craft;
    const rng = this.fxRng;
    const sx = this.cx + (rng.next() - 0.5) * this.r * 1.2;
    const sy = this.cy + (rng.next() - 0.5) * this.r * 0.6;
    const e = this.moteSpec;
    e.x = sx;
    e.y = sy;
    e.angle = Math.atan2(c.y - sy, c.x - sx);
    // Fast enough to reach the spacecraft within the mote's short life.
    const distance = Math.hypot(c.x - sx, c.y - sy);
    this.moteSpeed[0] = distance * 1.1;
    this.moteSpeed[1] = distance * 1.4;
    this.particles.emit(e);
  }

  private emitPlume(): void {
    const c = this.craft;
    const e = this.plumeSpec;
    // Out of the back of the spacecraft (its rotation points the nose along the flight).
    const back = c.angle + Math.PI / 2;
    e.x = c.x + Math.cos(back) * 7 * this.craftScale;
    e.y = c.y + Math.sin(back) * 7 * this.craftScale;
    e.angle = back;
    this.particles.emit(e);
  }

  // -------------------------------------------------------------------------
  // Overlays drawn on the canvas
  // -------------------------------------------------------------------------

  /** One fine amber ring that spreads slowly from the asteroid and fades: the answer is shown. */
  private drawReveal(g: CanvasRenderingContext2D): void {
    if (this.revealAge >= REVEAL_SECONDS || this.settings.reducedMotion) return;
    const t = this.revealAge / REVEAL_SECONDS;
    const rx = this.r * lerp(1.1, OUTER_RING * 1.05, easeInOutCubic(t));
    g.globalAlpha = 0.5 * (1 - t);
    g.lineWidth = 1.25;
    g.strokeStyle = REVEAL_STROKE;
    g.beginPath();
    g.ellipse(this.cx, this.cy, rx, rx * this.flat, 0, 0, TAU);
    g.stroke();
    g.globalAlpha = 1;
  }

  /**
   * "Safe mode" or "No radio link" above the spacecraft while that block plays: a
   * small capsule with a status dot, on a thin leader line.
   */
  private drawStateLabel(g: CanvasRenderingContext2D, state: Readonly<State>): void {
    if (state.phase !== 'busy') return;
    const info = state.blocks[state.block];
    if (info === undefined) return;
    let text: string | null = null;
    let dot: string = UI_COLORS.info;
    if (info.incident === 'safe-mode') {
      text = TEXT['scene.safeMode'];
      dot = UI_COLORS.warn;
    } else if (info.conjunction) {
      text = TEXT['scene.conjunction'];
    }
    if (text === null) return;
    setFont(g, 12, 600, FONTS.body);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    const width = measureCached(g, text) + 29;
    const half = LABEL_HEIGHT / 2;
    const x = clamp(this.craft.x, this.safeLeft + width / 2 + 6, this.width - width / 2 - 6);
    const y = Math.max(this.safeTop + half + 6, this.craft.y - this.craftScale * 18 - 16);
    // The leader: from the capsule down towards the spacecraft.
    const gap = this.craft.y - this.craftScale * 9 - (y + half);
    if (gap > 3) {
      g.lineWidth = 1;
      g.strokeStyle = LABEL_LEADER;
      g.beginPath();
      g.moveTo(x, y + half);
      g.lineTo(x, y + half + gap);
      g.stroke();
    }
    g.fillStyle = LABEL_BACK;
    fillRoundRect(g, x - width / 2, y - half, width, LABEL_HEIGHT, half);
    g.lineWidth = 1;
    g.strokeStyle = this.settings.highContrast ? UI_COLORS.lineStrong : LABEL_EDGE;
    strokeRoundRect(g, x - width / 2, y - half, width, LABEL_HEIGHT, half);
    g.fillStyle = dot;
    g.beginPath();
    g.arc(x - width / 2 + 12, y, 3, 0, TAU);
    g.fill();
    g.fillStyle = LABEL_TEXT;
    g.fillText(text, x - width / 2 + 20, y + 0.5);
  }
}

/** The sunlight the scene shows: the forecast of the block being decided, or what the block got. */
export function targetSunlight(state: Readonly<State>): number {
  if (state.phase === 'decision') return state.blocks[state.block]?.sunlightForecast ?? 1;
  if (state.phase === 'busy') return state.blocks[state.block]?.sunlight ?? 1;
  const last = state.blocks[Math.min(state.block, state.blocks.length) - 1];
  return last === undefined ? 1 : last.sunlight;
}
