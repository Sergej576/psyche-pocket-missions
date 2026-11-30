/**
 * LASER LINK view - the playfield, drawn on the canvas every frame.
 *
 * From back to front:
 *   1. deep space (the shared backdrop) and Earth's edge, painted together into
 *      one picture per screen size (the playfield does not scroll), plus a few
 *      slowly twinkling stars on top
 *   2. the dashed landing line, the marks where missed pulses landed
 *   3. the ground telescope: dome, catch window, lock trace, and the dashed
 *      "ghost" where it WILL be when the light arrives (first pass, relaxed mode)
 *   4. the spacecraft and the small glow of its laser
 *   5. the pulses in flight, joined into one fine stream like water from a
 *      swinging hose: this is where the delay becomes visible
 *   6. clouds, the aim marker, a few sparks, the "aim ahead" callout, the drag hint
 *
 * The picture is a quiet instrument view: marks are hairlines, glows are small,
 * nothing flashes or shakes. Colour carries meaning (see art.ts): amber is the
 * telescope and the spot to aim for, blue is the player's aim, pink is the light
 * on its way.
 *
 * The scene reads the rules' state (read-only) and a few view values that the game
 * keeps in a SceneLook. It owns the cosmetic effects (particles, miss marks, soft
 * rings), which never feed back into the rules.
 *
 * Performance: everything that only changes with the screen size is prepared in
 * resize(); a frame allocates nothing (positions go into typed arrays, colours
 * and particle settings are constants).
 */

import {
  createSpaceBackdrop,
  drawSpacecraft,
  type SpaceBackdrop,
  type SpaceBackdropDrawOptions,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { Rng, Viewport } from '@/engine/api';
import { rgba } from '@/engine/color';
import { setFont } from '@/engine/draw';
import { clamp, smoothstep, TAU } from '@/engine/math';
import { type EmitSpec, Particles } from '@/engine/particles';
import { drawGlow, makeCanvas } from '@/engine/sprites';
import { CONFIG } from '../logic/config';
import {
  type CloudInterval,
  type LaserLinkState,
  leadTarget,
  type PassPlan,
  pulseAt,
  pulseTravel,
  receiverX,
} from '../logic/sim';
import {
  type DomeLook,
  drawCatchTicks,
  drawDome,
  drawDomeGhost,
  drawDragHint,
  drawPulseDash,
  drawReticle,
  hairline,
  LL_COLORS,
  paintEarth,
} from './art';
import {
  axisToX,
  computeLayout,
  createLayout,
  landingY,
  type SceneLayout,
  surfaceAngle,
  surfaceY,
} from './layout';

/** View values the game updates before every draw. Keep one object and change its fields. */
export interface SceneLook {
  /** Seconds since the last simulation step: pulses move smoothly between steps. */
  ahead: number;
  /** Aim to draw: the rules' aim plus a drag that has not reached the rules yet. */
  aim: number;
  /** A finger is steering right now. */
  grabbed: boolean;
  /** Cosmetic clock in seconds (twinkles, the slow breath of the lead marker). */
  time: number;
  /** Draw the dashed dome where the telescope will be when the light arrives. */
  showGhost: boolean;
  /** 0..1: the "drag here" hint. */
  dragHint: number;
  /** Seconds left of the "aim ahead" callout (0 = hidden). */
  callout: number;
  /** The side the callout points to: -1 left, +1 right. */
  calloutSide: number;
  /** 0..1, smoothed: light is arriving at the telescope. */
  domeGlow: number;
  /** Seconds since the session ended (0 while it runs). */
  outro: number;
  /** True when the session ended with all files received. */
  won: boolean;
  /** Where the latest touch went down, and how long ago (seconds). */
  touchX: number;
  touchY: number;
  touchAge: number;
  reducedMotion: boolean;
  highContrast: boolean;
  lowQuality: boolean;
}

/** A SceneLook with neutral values. */
export function createSceneLook(): SceneLook {
  return {
    ahead: 0,
    aim: 0,
    grabbed: false,
    time: 0,
    showGhost: false,
    dragHint: 0,
    callout: 0,
    calloutSide: 1,
    domeGlow: 0,
    outro: 0,
    won: false,
    touchX: 0,
    touchY: 0,
    touchAge: 99,
    reducedMotion: false,
    highContrast: false,
    lowQuality: false,
  };
}

/** Seconds a miss mark stays visible. */
const MARK_SECONDS = 0.9;
/** Number of miss marks kept (older ones are overwritten). */
const MARK_SLOTS = 40;
/** Misses closer than this (CSS px) to the previous cross renew it instead of adding one. */
const MARK_SPACING_PX = 6;
/** Most pulses in flight (the rules size their ring for the longest light-time). */
const MAX_PULSES = 64;
/** Seconds the "aim ahead" callout stays up. */
export const CALLOUT_SECONDS = 2.8;
/** Seconds the callout fades in and out. */
const CALLOUT_FADE = 0.4;
/** Seconds a cloud keeps drifting away after it has passed. */
const CLOUD_LEAVE_SECONDS = 1;
/** Seconds a soft ring (lock gained, file received) takes to spread and fade. */
const RING_SECONDS = 1.4;
/** Number of soft rings kept (older ones are overwritten). */
const RING_SLOTS = 4;
/** Seconds the picture stays a little dimmer after a pass ended without its file. */
const DIP_SECONDS = 1.4;
/** Seconds the touch mark needs to spread and fade. */
const TOUCH_SECONDS = 0.45;

const STILL_SKY: SpaceBackdropDrawOptions = { twinkle: false };
/** Stars that slowly brighten and fade over the painted sky (cheap: a few tiny glows). */
const TWINKLE_COUNT = 8;
const TWINKLE_COLORS: readonly string[] = [WORLD_COLORS.starWarm, WORLD_COLORS.starCool];
const TRACK_DASH: number[] = [2, 5];
const AIM_DASH: number[] = [2, 6];
const LEAD_DASH: number[] = [2, 4];
const SOLID: number[] = [];

const CATCH_TICK = rgba(LL_COLORS.target, 0.85);
const PIN_KEYLINE = rgba(LL_COLORS.keyline, 0.6);
const CALLOUT_HALO = rgba(LL_COLORS.keyline, 0.72);

/** A received pulse: one or two small sparks at the dome's doorway. */
const HIT_SPARKS: EmitSpec = {
  x: 0,
  y: 0,
  count: 0.5,
  speed: [12, 36],
  angle: -Math.PI / 2,
  spread: 1.7,
  life: [0.25, 0.5],
  size: [1.6, 0.4],
  colors: [rgba(LL_COLORS.laser, 0.8), rgba(LL_COLORS.laserCore, 0.8)],
};
/** Data: now and then a small square rises from the telescope into Earth. */
const DATA_BITS: EmitSpec = {
  x: 0,
  y: 0,
  count: 0.25,
  speed: [9, 18],
  angle: -Math.PI / 2,
  spread: 0.6,
  life: [0.8, 1.2],
  size: [1.8, 1],
  colors: [rgba(UI_COLORS.text1, 0.6), rgba(LL_COLORS.laserCore, 0.6)],
  shape: 'square',
  fade: 'inout',
};
const MISS_PUFF: EmitSpec = {
  x: 0,
  y: 0,
  count: 0.3,
  speed: [5, 13],
  angle: -Math.PI / 2,
  spread: 1.3,
  life: [0.3, 0.5],
  size: [1.6, 0.4],
  colors: rgba(UI_COLORS.text2, 0.45),
};
const CLOUD_PUFF: EmitSpec = {
  x: 0,
  y: 0,
  count: 0.2,
  speed: [4, 10],
  angle: -Math.PI / 2,
  spread: 2.2,
  life: [0.5, 0.8],
  size: [3, 6],
  colors: rgba(LL_COLORS.cloud, 0.4),
  fade: 'inout',
};
/** A file is complete: a few slow motes drift away from the telescope. */
const FILE_MOTES: EmitSpec = {
  x: 0,
  y: 0,
  count: 9,
  speed: [14, 46],
  life: [0.9, 1.5],
  size: [1.8, 0.4],
  colors: [rgba(LL_COLORS.target, 0.75), rgba(UI_COLORS.text1, 0.6)],
  drag: 1.6,
};

/** The playfield of Laser Link. */
export class LaserScene {
  /** The current layout (read by the game to turn finger movement into aim). */
  readonly layout: SceneLayout = createLayout();
  private readonly particles: Particles;
  private readonly backdrop: SpaceBackdrop;
  private readonly calloutText: string;
  /** Sky, stars and Earth, painted once per screen size. */
  private background: HTMLCanvasElement | null = null;
  /** Twinkling stars: position (fractions of the open space), speed and phase. */
  private readonly twinkles = new Float32Array(TWINKLE_COUNT * 4);
  private cloudImage: HTMLCanvasElement | null = null;
  private cloudWidth = 0;
  private cloudHeight = 0;

  // Miss marks: axis position and age in seconds.
  private readonly markX = new Float32Array(MARK_SLOTS);
  private readonly markAge = new Float32Array(MARK_SLOTS).fill(MARK_SECONDS);
  private markNext = 0;

  // Soft rings: axis position, age in seconds and how far each spreads (in `unit`s).
  private readonly ringX = new Float32Array(RING_SLOTS);
  private readonly ringAge = new Float32Array(RING_SLOTS).fill(RING_SECONDS);
  private readonly ringReach = new Float32Array(RING_SLOTS);
  private ringNext = 0;

  /** 1 right after a pass ended without its file, falling to 0: the picture dips. */
  private dip = 0;

  // Pulse positions of the current frame.
  private readonly pulseX = new Float32Array(MAX_PULSES);
  private readonly pulseY = new Float32Array(MAX_PULSES);
  private readonly pulseDirX = new Float32Array(MAX_PULSES);
  private readonly pulseDirY = new Float32Array(MAX_PULSES);

  private readonly pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
  private readonly craftStyle: SpacecraftStyle = { time: 0, detail: 'auto' };
  private readonly dome: DomeLook = {
    halfWidth: 10,
    height: 10,
    base: 4,
    unit: 1,
    glow: 0,
    lock: 0,
    highContrast: false,
  };

  /**
   * @param seed        picks the stars of the backdrop
   * @param fxRng       cosmetic randomness for the particles (never the rules' generator)
   * @param calloutText the words of the "aim ahead" callout
   */
  constructor(seed: number, fxRng: Rng, calloutText: string) {
    this.particles = new Particles({ rng: fxRng, capacity: 120 });
    this.backdrop = createSpaceBackdrop({ seed, tint: 'violet' });
    this.calloutText = calloutText;
    for (let i = 0; i < TWINKLE_COUNT; i++) {
      this.twinkles[i * 4] = fxRng.next();
      this.twinkles[i * 4 + 1] = fxRng.next();
      this.twinkles[i * 4 + 2] = fxRng.range(0.35, 0.9);
      this.twinkles[i * 4 + 3] = fxRng.range(0, Math.PI * 2);
    }
  }

  /** Lays the scene out for a new canvas size and repaints the cached pictures. */
  resize(view: Viewport): void {
    const layout = computeLayout(this.layout, view);
    const u = layout.unit;
    this.pose.x = layout.craftX;
    this.pose.y = layout.craftY;
    this.pose.scale = layout.craftScale;
    this.background = tryMakeCanvas(layout.width, layout.height, view.dpr, (g) => {
      this.paintBackground(g);
    });
    // The cloud itself is about 112 x 50 units; its picture has room around it for the soft edge.
    this.cloudWidth = (112 / CLOUD_SCALE) * u;
    this.cloudHeight = (50 / CLOUD_SCALE) * u;
    this.cloudImage = tryMakeCanvas(this.cloudWidth, this.cloudHeight, view.dpr, (g) => {
      paintCloud(g, this.cloudWidth, this.cloudHeight);
    });
  }

  /** Advances the cosmetic effects by one fixed step. */
  update(dt: number, look: SceneLook): void {
    this.particles.setBudget(look.lowQuality ? 0.4 : look.reducedMotion ? 0.6 : 1);
    this.particles.update(dt);
    for (let i = 0; i < MARK_SLOTS; i++) {
      const age = this.markAge[i] as number;
      if (age < MARK_SECONDS) this.markAge[i] = age + dt;
    }
    for (let i = 0; i < RING_SLOTS; i++) {
      const age = this.ringAge[i] as number;
      if (age < RING_SECONDS) this.ringAge[i] = age + dt;
    }
    if (this.dip > 0) this.dip = Math.max(0, this.dip - dt / DIP_SECONDS);
  }

  // -------------------------------------------------------------------------
  // Effects, triggered by the game's events (positions on the rules' axis)
  // -------------------------------------------------------------------------

  /** A pulse was received at axis position x. */
  hit(x: number): void {
    const sx = axisToX(this.layout, x);
    const sy = landingY(this.layout, sx);
    HIT_SPARKS.x = sx;
    HIT_SPARKS.y = sy;
    this.particles.emit(HIT_SPARKS);
    DATA_BITS.x = sx;
    DATA_BITS.y = sy - this.layout.landDepth;
    this.particles.emit(DATA_BITS);
  }

  /** A pulse arrived beside the telescope (or in a cloud) at axis position x. */
  miss(x: number, clouded: boolean): void {
    const sx = axisToX(this.layout, x);
    const sy = landingY(this.layout, sx);
    if (clouded) {
      CLOUD_PUFF.x = sx;
      CLOUD_PUFF.y = sy;
      this.particles.emit(CLOUD_PUFF);
      return;
    }
    // A pulse landing right on the previous cross renews it instead of piling up.
    const previous = (this.markNext + MARK_SLOTS - 1) % MARK_SLOTS;
    const spacing = (MARK_SPACING_PX * this.layout.unit) / this.layout.axisScale;
    if (
      (this.markAge[previous] as number) < MARK_SECONDS &&
      Math.abs((this.markX[previous] as number) - x) < spacing
    ) {
      this.markAge[previous] = 0;
    } else {
      this.markX[this.markNext] = x;
      this.markAge[this.markNext] = 0;
      this.markNext = (this.markNext + 1) % MARK_SLOTS;
    }
    MISS_PUFF.x = sx;
    MISS_PUFF.y = sy;
    this.particles.emit(MISS_PUFF);
  }

  /** The lock is complete: one soft ring spreads from the telescope at axis position x. */
  locked(x: number): void {
    this.addRing(x, 30);
  }

  /** A file is complete: a wider soft ring and a few slow motes at axis position x. */
  fileComplete(x: number): void {
    this.addRing(x, 58);
    const sx = axisToX(this.layout, x);
    FILE_MOTES.x = sx;
    FILE_MOTES.y = landingY(this.layout, sx);
    this.particles.emit(FILE_MOTES);
  }

  /** A pass ended without its file: the picture dips for a moment and comes back. */
  passFailed(): void {
    this.dip = 1;
  }

  /** Clears the miss marks (a new pass starts with a clean landing line). */
  clearMarks(): void {
    this.markAge.fill(MARK_SECONDS);
  }

  /** Releases the cached pictures. */
  dispose(): void {
    this.backdrop.dispose();
    this.background = null;
    this.cloudImage = null;
    this.particles.clear();
  }

  private addRing(x: number, reach: number): void {
    this.ringX[this.ringNext] = x;
    this.ringAge[this.ringNext] = 0;
    this.ringReach[this.ringNext] = reach;
    this.ringNext = (this.ringNext + 1) % RING_SLOTS;
  }

  // -------------------------------------------------------------------------
  // Drawing
  // -------------------------------------------------------------------------

  /** Draws one frame of the playfield. Reads the rules' state; changes nothing. */
  draw(g: CanvasRenderingContext2D, state: LaserLinkState, look: SceneLook): void {
    const layout = this.layout;
    if (layout.width <= 0) return;
    const u = layout.unit;
    if (this.background !== null) {
      g.drawImage(this.background, 0, 0, layout.width, layout.height);
    } else {
      this.paintBackground(g);
    }
    if (!look.reducedMotion && !look.lowQuality) this.drawTwinkles(g, look.time);

    // Whatever the parts below leave set (a dash pattern, a line cap) ends with them.
    g.save();
    const over = state.phase === 'over';
    const pass = state.pass;
    const time = state.passTime + (over ? 0 : look.ahead);
    const receiver = receiverX(pass, time);
    const domeX = axisToX(layout, receiver);
    const halfWidth = pass.halfWidth * layout.axisScale;

    this.drawTrack(g, look);
    this.drawMarks(g, look);

    const dome = this.dome;
    dome.halfWidth = halfWidth;
    dome.height = clamp(halfWidth * 0.72, 10 * u, layout.domeMaxHeight);
    dome.base = layout.baseHeight;
    dome.unit = u;
    dome.glow = look.domeGlow;
    dome.lock = over ? (look.won ? 1 : 0) : state.lock;
    dome.highContrast = look.highContrast;

    if (look.showGhost && !over) this.drawGhost(g, pass, time, domeX, look);
    drawDome(g, domeX, surfaceY(layout, domeX), surfaceAngle(layout, domeX), dome);
    drawCatchTicks(
      g,
      domeX,
      landingY(layout, domeX),
      halfWidth,
      u,
      look.highContrast ? LL_COLORS.target : CATCH_TICK,
      hairline(look.highContrast ? 2.2 : 1.25, u),
    );

    this.drawCraft(g, state, look);
    if (!over) this.drawPulses(g, state, look);
    this.drawClouds(g, pass.clouds, time, domeX, look);
    this.drawAim(g, state, look);
    this.particles.draw(g);
    if (!look.reducedMotion) this.drawRings(g);
    if (look.callout > 0 && !over) this.drawCallout(g, domeX, halfWidth, look);
    g.restore();

    if (look.touchAge < TOUCH_SECONDS && !look.reducedMotion) {
      const p = look.touchAge / TOUCH_SECONDS;
      g.strokeStyle = rgba(LL_COLORS.text, 0.3 * (1 - p));
      g.lineWidth = hairline(1.25, u);
      g.beginPath();
      g.arc(look.touchX, look.touchY, (14 + 12 * p) * u, 0, TAU);
      g.stroke();
    }
    if (look.dragHint > 0.01) {
      drawDragHint(
        g,
        layout.axisCenterX,
        layout.craftTop - 34 * u,
        u,
        look.reducedMotion ? 0.6 : look.time,
        look.dragHint,
      );
    }
    if (this.dip > 0 && !over) {
      // A pass ended without its file: the picture dips softly and comes back.
      g.fillStyle = rgba(UI_COLORS.space0, 0.3 * this.dip * this.dip);
      g.fillRect(0, 0, layout.width, layout.height);
    }
    if (over && !look.won && look.outro > 0) {
      // After a lost session the picture dims a little: the link has gone quiet.
      g.fillStyle = rgba(UI_COLORS.space0, Math.min(0.35, look.outro * 0.25));
      g.fillRect(0, 0, layout.width, layout.height);
    }
  }

  /** Deep space and Earth's edge: the part of the picture that never moves. */
  private paintBackground(g: CanvasRenderingContext2D): void {
    const layout = this.layout;
    this.backdrop.draw(g, layout.width, layout.height, 0, 0, 0, STILL_SKY);
    paintEarth(
      g,
      layout.earthX,
      layout.earthY,
      layout.earthRadius,
      layout.safeWidth / 2,
      layout.unit,
      'll-earth',
    );
  }

  /** A few stars in the open space that slowly brighten and fade. */
  private drawTwinkles(g: CanvasRenderingContext2D, time: number): void {
    const layout = this.layout;
    const top = layout.surfaceTop + 40 * layout.unit;
    const height = Math.max(0, layout.craftTop - top);
    for (let i = 0; i < TWINKLE_COUNT; i++) {
      const x = layout.safeX + (this.twinkles[i * 4] as number) * layout.safeWidth;
      const y = top + (this.twinkles[i * 4 + 1] as number) * height;
      const wave = Math.sin(
        time * (this.twinkles[i * 4 + 2] as number) + (this.twinkles[i * 4 + 3] as number),
      );
      drawGlow(
        g,
        x,
        y,
        2.4 * layout.unit,
        TWINKLE_COLORS[i % 2] as string,
        0.1 + 0.2 * (wave * wave),
        true,
      );
    }
  }

  /** The dashed line where pulses arrive, from one end of the axis to the other. */
  private drawTrack(g: CanvasRenderingContext2D, look: SceneLook): void {
    const layout = this.layout;
    const left = axisToX(layout, -1);
    const right = axisToX(layout, 1);
    const step = 10 * layout.unit;
    g.strokeStyle = rgba(LL_COLORS.track, look.highContrast ? 0.6 : 0.2);
    g.lineWidth = hairline(look.highContrast ? 1.5 : 1, layout.unit);
    g.lineCap = 'butt';
    g.setLineDash(TRACK_DASH);
    g.lineDashOffset = 0;
    g.beginPath();
    g.moveTo(left, landingY(layout, left));
    for (let x = left + step; x < right; x += step) g.lineTo(x, landingY(layout, x));
    g.lineTo(right, landingY(layout, right));
    g.stroke();
    g.setLineDash(SOLID);
  }

  /** Small crosses where recent pulses arrived beside the telescope. */
  private drawMarks(g: CanvasRenderingContext2D, look: SceneLook): void {
    const layout = this.layout;
    const u = layout.unit;
    const arm = 3 * u;
    g.lineCap = 'round';
    g.lineWidth = hairline(look.highContrast ? 2 : 1.25, u);
    for (let i = 0; i < MARK_SLOTS; i++) {
      const age = this.markAge[i] as number;
      if (age >= MARK_SECONDS) continue;
      const x = axisToX(layout, this.markX[i] as number);
      const y = landingY(layout, x);
      g.strokeStyle = rgba(
        LL_COLORS.miss,
        (look.highContrast ? 1 : 0.75) * (1 - age / MARK_SECONDS),
      );
      g.beginPath();
      g.moveTo(x - arm, y - arm);
      g.lineTo(x + arm, y + arm);
      g.moveTo(x + arm, y - arm);
      g.lineTo(x - arm, y + arm);
      g.stroke();
    }
  }

  /** The dashed dome where the telescope will be one light-time from now, and a leader to it. */
  private drawGhost(
    g: CanvasRenderingContext2D,
    pass: PassPlan,
    time: number,
    domeX: number,
    look: SceneLook,
  ): void {
    const layout = this.layout;
    const u = layout.unit;
    const ghostX = axisToX(layout, leadTarget(pass, time));
    // A slow breath (one cycle in about 2.4 s), so the marker is noticed without blinking.
    const breath = look.reducedMotion ? 0.85 : 0.72 + 0.2 * Math.sin(look.time * 2.6);
    // The marker turns solid while the aim sits inside it: "this is the spot".
    const aimX = axisToX(layout, look.aim);
    const inside = Math.abs(aimX - ghostX) <= this.dome.halfWidth;
    drawDomeGhost(
      g,
      ghostX,
      surfaceY(layout, ghostX),
      surfaceAngle(layout, ghostX),
      this.dome,
      inside ? 1 : breath,
      inside,
    );
    const gap = ghostX - domeX;
    const room = this.dome.halfWidth + 7 * u;
    if (Math.abs(gap) > room * 2) {
      const side = gap > 0 ? 1 : -1;
      const fromX = domeX + side * room;
      const toX = ghostX - side * room;
      const y = landingY(layout, domeX) + this.dome.height + 9 * u;
      g.strokeStyle = rgba(LL_COLORS.target, 0.7 * breath);
      g.lineWidth = hairline(look.highContrast ? 1.8 : 1.1, u);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.setLineDash(LEAD_DASH);
      g.lineDashOffset = 0;
      g.beginPath();
      g.moveTo(fromX, y);
      g.lineTo(toX, y);
      g.stroke();
      g.setLineDash(SOLID);
      g.beginPath();
      g.moveTo(toX - side * 4 * u, y - 3.2 * u);
      g.lineTo(toX, y);
      g.lineTo(toX - side * 4 * u, y + 3.2 * u);
      g.stroke();
    }
  }

  /** The spacecraft at the bottom and the small glow of its laser. */
  private drawCraft(g: CanvasRenderingContext2D, state: LaserLinkState, look: SceneLook): void {
    const layout = this.layout;
    this.craftStyle.time = look.reducedMotion ? 0 : look.time;
    drawSpacecraft(g, this.pose, this.craftStyle);
    const firing = state.phase === 'pass';
    drawGlow(
      g,
      layout.apertureX,
      layout.apertureY,
      (firing ? 5.5 : 4) * layout.unit,
      LL_COLORS.laser,
      firing ? 0.3 + 0.15 * state.lock : 0.16,
      true,
    );
  }

  /** The pulses in flight, joined into a stream from the newest (at the laser) to the oldest. */
  private drawPulses(g: CanvasRenderingContext2D, state: LaserLinkState, look: SceneLook): void {
    const layout = this.layout;
    const count = Math.min(state.pulses.count, MAX_PULSES);
    if (count === 0) return;
    const u = layout.unit;
    const startX = layout.apertureX;
    const startY = layout.apertureY;
    const ahead = look.ahead;
    for (let i = 0; i < count; i++) {
      const pulse = pulseAt(state, i);
      const travel = pulseTravel(state, pulse, ahead);
      const endX = axisToX(layout, pulse.x);
      const endY = landingY(layout, endX);
      const dx = endX - startX;
      const dy = endY - startY;
      const length = Math.sqrt(dx * dx + dy * dy) || 1;
      this.pulseX[i] = startX + dx * travel;
      this.pulseY[i] = startY + dy * travel;
      this.pulseDirX[i] = dx / length;
      this.pulseDirY[i] = dy / length;
    }

    const lock = state.lock;
    // The stream: one fine line through every pulse, ending at the laser.
    g.strokeStyle = rgba(LL_COLORS.laser, (look.highContrast ? 0.6 : 0.34) + 0.2 * lock);
    g.lineWidth = hairline(look.highContrast ? 1.6 : 1, u);
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(this.pulseX[0] as number, this.pulseY[0] as number);
    for (let i = 1; i < count; i++) g.lineTo(this.pulseX[i] as number, this.pulseY[i] as number);
    if (state.phase === 'pass') g.lineTo(startX, startY);
    g.stroke();
    // Fainter, the rest of the way of the oldest pulse: where it is about to land.
    const oldest = pulseAt(state, 0);
    const landX = axisToX(layout, oldest.x);
    g.strokeStyle = rgba(LL_COLORS.laser, look.highContrast ? 0.4 : 0.16);
    g.beginPath();
    g.moveTo(this.pulseX[0] as number, this.pulseY[0] as number);
    g.lineTo(landX, landingY(layout, landX));
    g.stroke();

    if (!look.lowQuality) {
      for (let i = 0; i < count; i++) {
        drawGlow(
          g,
          this.pulseX[i] as number,
          this.pulseY[i] as number,
          4.5 * u,
          LL_COLORS.laser,
          0.28 + 0.14 * lock,
          true,
        );
      }
    }
    // The pulses themselves: short bright dashes along their way.
    g.strokeStyle = LL_COLORS.laserCore;
    g.lineWidth = hairline(look.highContrast ? 2.8 : 1.8, u);
    g.beginPath();
    const dash = 8 * u;
    for (let i = 0; i < count; i++) {
      drawPulseDash(
        g,
        this.pulseX[i] as number,
        this.pulseY[i] as number,
        this.pulseDirX[i] as number,
        this.pulseDirY[i] as number,
        dash,
      );
    }
    g.stroke();
  }

  /** Clouds over the telescope: they drift in when announced and leave after they pass. */
  private drawClouds(
    g: CanvasRenderingContext2D,
    clouds: readonly CloudInterval[],
    time: number,
    domeX: number,
    look: SceneLook,
  ): void {
    if (clouds.length === 0) return;
    const layout = this.layout;
    const warn = CONFIG.clouds.warnSeconds;
    const slide = 96 * layout.unit;
    for (let i = 0; i < clouds.length; i++) {
      const cloud = clouds[i] as CloudInterval;
      if (time < cloud.start - warn || time > cloud.end + CLOUD_LEAVE_SECONDS) continue;
      let offset: number;
      let alpha: number;
      if (time < cloud.start) {
        const arrive = smoothstep(0, 1, (time - (cloud.start - warn)) / warn);
        offset = -(1 - arrive) * slide;
        alpha = arrive;
      } else if (time <= cloud.end) {
        offset = Math.sin((time - cloud.start) * 1.1) * 2 * layout.unit;
        alpha = 1;
      } else {
        const leave = smoothstep(0, 1, (time - cloud.end) / CLOUD_LEAVE_SECONDS);
        offset = leave * slide;
        alpha = 1 - leave;
      }
      if (look.reducedMotion) offset = 0;
      const x = domeX + offset;
      const y = landingY(layout, domeX) + this.dome.height * 0.3;
      g.save();
      g.globalAlpha *= alpha * (look.highContrast ? 1 : 0.86);
      if (this.cloudImage !== null) {
        g.drawImage(
          this.cloudImage,
          x - this.cloudWidth / 2,
          y - this.cloudHeight / 2,
          this.cloudWidth,
          this.cloudHeight,
        );
      } else {
        g.translate(x - this.cloudWidth / 2, y - this.cloudHeight / 2);
        paintCloud(g, this.cloudWidth, this.cloudHeight);
      }
      g.restore();
    }
  }

  /** The aim marker, the faint aim line and (in later stages) where the beam really goes. */
  private drawAim(g: CanvasRenderingContext2D, state: LaserLinkState, look: SceneLook): void {
    const layout = this.layout;
    const u = layout.unit;
    const aimX = axisToX(layout, look.aim);
    const aimY = landingY(layout, aimX);
    const drifting = state.pass.pointingAmplitude > 0 && state.phase !== 'over';
    const fireX = drifting ? axisToX(layout, look.aim + state.pointingOffset) : aimX;
    const fireY = landingY(layout, fireX);

    // The line the laser points along right now, from the spacecraft to where it will land.
    g.strokeStyle = rgba(LL_COLORS.aim, look.highContrast ? 0.55 : 0.3);
    g.lineWidth = hairline(look.highContrast ? 1.5 : 1, u);
    g.lineCap = 'butt';
    g.setLineDash(AIM_DASH);
    g.lineDashOffset = 0;
    g.beginPath();
    g.moveTo(layout.apertureX, layout.apertureY);
    g.lineTo(fireX, fireY);
    g.stroke();
    g.setLineDash(SOLID);

    if (drifting) {
      // The spacecraft's own wobble pushes the beam away from the aim. A small pink
      // pin just below the aim marker shows where the beam really lands, and a
      // fine bar joins it to the marker.
      const top = aimY + 13 * u;
      const pin = fireY + 20 * u;
      const width = hairline(look.highContrast ? 2 : 1.25, u);
      g.lineCap = 'round';
      g.lineJoin = 'round';
      g.beginPath();
      g.moveTo(aimX, top);
      g.lineTo(fireX, top);
      g.lineTo(fireX, pin);
      g.strokeStyle = PIN_KEYLINE;
      g.lineWidth = width + 2 * u;
      g.stroke();
      g.strokeStyle = LL_COLORS.laserCore;
      g.lineWidth = width;
      g.stroke();
      const r = 3.4 * u;
      g.fillStyle = LL_COLORS.laserCore;
      g.beginPath();
      g.moveTo(fireX, pin - r);
      g.lineTo(fireX + r, pin);
      g.lineTo(fireX, pin + r);
      g.lineTo(fireX - r, pin);
      g.closePath();
      g.fill();
    }
    drawReticle(g, aimX, aimY, u, look.grabbed, look.highContrast);
  }

  /** Soft rings that spread from the telescope and fade: the lock is complete, a file is in. */
  private drawRings(g: CanvasRenderingContext2D): void {
    const layout = this.layout;
    const u = layout.unit;
    g.lineWidth = hairline(1, u);
    for (let i = 0; i < RING_SLOTS; i++) {
      const age = this.ringAge[i] as number;
      if (age >= RING_SECONDS) continue;
      const t = age / RING_SECONDS;
      const rest = 1 - t;
      // Fast at first, then slower and slower, while it fades.
      const spread = 1 - rest * rest;
      const x = axisToX(layout, this.ringX[i] as number);
      g.strokeStyle = rgba(LL_COLORS.target, 0.5 * rest * rest);
      g.beginPath();
      g.arc(x, landingY(layout, x), (12 + (this.ringReach[i] as number) * spread) * u, 0, TAU);
      g.stroke();
    }
  }

  /** "Aim ahead" with a fine arrow from the telescope in the direction it moves. */
  private drawCallout(
    g: CanvasRenderingContext2D,
    domeX: number,
    halfWidth: number,
    look: SceneLook,
  ): void {
    const layout = this.layout;
    const u = layout.unit;
    const remaining = look.callout;
    const alpha = clamp(
      Math.min(remaining / CALLOUT_FADE, (CALLOUT_SECONDS - remaining) / CALLOUT_FADE + 0.05),
      0,
      1,
    );
    if (alpha <= 0.01) return;
    const side = look.calloutSide >= 0 ? 1 : -1;
    const y = landingY(layout, domeX) + this.dome.height + 20 * u;
    // The arrow drifts a little and slowly (one cycle in about 1.6 s).
    const nudge = look.reducedMotion ? 0 : Math.sin(look.time * 4) * 2 * u;
    // The arrow stays on screen: near an edge it gets shorter.
    const left = layout.safeX + 8 * u;
    const right = layout.safeX + layout.safeWidth - 8 * u;
    const fromX = clamp(domeX + side * (halfWidth * 0.4), left, right);
    const toX = clamp(domeX + side * (halfWidth + 40 * u) + side * nudge, left, right);
    const hasArrow = Math.abs(toX - fromX) > 18 * u;

    g.save();
    g.globalAlpha *= alpha;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (hasArrow) {
      g.strokeStyle = LL_COLORS.target;
      g.lineWidth = hairline(look.highContrast ? 2.2 : 1.4, u);
      g.beginPath();
      g.moveTo(fromX, y);
      g.lineTo(toX, y);
      g.moveTo(toX - side * 5 * u, y - 4 * u);
      g.lineTo(toX, y);
      g.lineTo(toX - side * 5 * u, y + 4 * u);
      g.stroke();
    }
    setFont(g, Math.max(11, 13 * u), 600, FONTS.body);
    g.textBaseline = 'top';
    g.textAlign = 'center';
    const textX = clamp(
      (fromX + toX) / 2,
      layout.safeX + 48 * u,
      layout.safeX + layout.safeWidth - 48 * u,
    );
    const textY = y + 9 * u;
    // A dark halo keeps the words readable where the beam passes behind them.
    g.lineWidth = 3 * u;
    g.strokeStyle = CALLOUT_HALO;
    g.strokeText(this.calloutText, textX, textY);
    g.fillStyle = LL_COLORS.text;
    g.fillText(this.calloutText, textX, textY);
    g.restore();
  }
}

/**
 * Paints a soft grey cloud into (0, 0)-(width, height): a faint halo around the
 * puffs first, so the edge fades out instead of ending in a hard outline, then a
 * shaded underside and the body. Painted once per screen size.
 */
function paintCloud(g: CanvasRenderingContext2D, width: number, height: number): void {
  const puffs: readonly (readonly [number, number, number])[] = CLOUD_PUFFS;
  g.save();
  // The puffs fill the middle of the picture; the faint halo needs the margin around them.
  g.translate((width * (1 - CLOUD_SCALE)) / 2, (height * (1 - CLOUD_SCALE)) / 2);
  g.scale(CLOUD_SCALE, CLOUD_SCALE);
  for (let layer = 0; layer < CLOUD_LAYERS.length; layer++) {
    const [color, grow, drop] = CLOUD_LAYERS[layer] as readonly [string, number, number];
    g.fillStyle = color;
    for (const [x, y, r] of puffs) {
      g.beginPath();
      g.arc(x * width, (y + drop) * height, r * height * grow, 0, TAU);
      g.fill();
    }
  }
  g.restore();
}

/** Share of the cloud picture taken by the puffs themselves (the rest is room for the halo). */
const CLOUD_SCALE = 0.88;

/** The layers of a cloud, back to front: colour, size of the puffs, how far down they sit. */
const CLOUD_LAYERS: readonly (readonly [string, number, number])[] = [
  [rgba(LL_COLORS.cloud, 0.22), 1.16, 0.02],
  [rgba(LL_COLORS.cloud, 0.3), 1.07, 0.01],
  [LL_COLORS.cloudShade, 1, 0.06],
  [LL_COLORS.cloud, 1, 0],
];

/** The puffs of a cloud: centre x and y as fractions of the picture, radius as a fraction of its height. */
const CLOUD_PUFFS: readonly (readonly [number, number, number])[] = [
  [0.2, 0.58, 0.26],
  [0.36, 0.42, 0.34],
  [0.55, 0.38, 0.38],
  [0.72, 0.5, 0.3],
  [0.84, 0.6, 0.22],
  [0.5, 0.62, 0.3],
];

/** makeCanvas(), or null where the browser (or a test) cannot make a canvas. */
function tryMakeCanvas(
  width: number,
  height: number,
  density: number,
  paint: (g: CanvasRenderingContext2D) => void,
): HTMLCanvasElement | null {
  if (!(width >= 1) || !(height >= 1)) return null;
  try {
    return makeCanvas(width, height, paint, Math.min(2, Math.max(1, density)));
  } catch {
    return null;
  }
}
