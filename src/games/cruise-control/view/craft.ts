/**
 * CRUISE CONTROL - the spacecraft, large, in the lower part of the picture.
 *
 * What the picture says, from back to front:
 *   - Sunlight comes from the left. Its glow, and the light on the solar arrays,
 *     fade month by month as the spacecraft flies away from the Sun.
 *   - Mars swings past in May 2026; the asteroid appears ahead in the last months.
 *   - ONE thruster glows blue (the real spacecraft fires one of its four at a time),
 *     its plume as long as the engine level is high.
 *   - The science instruments glow while they are switched on.
 *   - During a check-in the whole spacecraft turns to point its fixed dish at Earth
 *     (that is why the engine pauses) and radio waves travel to the little Earth.
 *   - Low warmth draws frost and a snowflake; a weak battery draws a battery sign;
 *     safe mode dims the craft inside a thin, slowly breathing orange ring. Shapes,
 *     never colour alone.
 *
 * The look is a quiet instrument view: glows are soft and small, lines thin, and
 * anything that pulses does so slowly (a cycle of 1.6 s or more).
 *
 * All motion here is cosmetic and smoothed with the frame time; the rules decide
 * nothing in this file.
 */

import {
  componentAnchor,
  drawMars,
  drawPsyche,
  drawSpacecraft,
  hitTestSpacecraft,
  SPACECRAFT_POINTS_M,
  SPACECRAFT_SIZE_M,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import type { ComponentId } from '@/content/model';
import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { setFont } from '@/engine/draw';
import { damp, TAU } from '@/engine/math';
import { drawGlow } from '@/engine/sprites';
import { CONFIG } from '../logic/config';
import type { CruiseState } from '../logic/sim';
import type { Box } from './layout';
import { drawPlume, traceBattery, traceCross, traceSnowflake } from './paint';
import { STRINGS } from './text';

/**
 * Which thruster fires: the inner one left of the centre line. The shared drawing
 * puts the inner pair of the four nozzles 0.27 m either side of it.
 */
export const THRUSTER_X_M = -0.27;
const NOZZLE_Y_M = SPACECRAFT_POINTS_M.thrusterExit.y;
const DISH = SPACECRAFT_POINTS_M.dishCentre;
/** How far the craft is drawn above and below its centre, in metres (arrays and plume). */
const TOP_M = SPACECRAFT_SIZE_M.width / 2;
const BOTTOM_M = 7.2;
/** Largest turn towards Earth during a check-in, in radians. */
const MAX_TURN = 0.42;
/** Months around the flyby during which Mars is in the picture. */
const MARS_FROM = CONFIG.flyby.month - 2.6;
const MARS_TO = CONFIG.flyby.month + 2.6;
/** Below this height the craft area is a thin strip: no band for the notes, no little Earth. */
const TINY_AREA = 80;
/** Share of the journey after which the asteroid shows up ahead. */
const ASTEROID_FROM = 0.93;
const SCIENCE_PARTS: readonly ComponentId[] = ['imager', 'spectrometer', 'magnetometer'];
/** One slow breath of the warning signs, in radians per second (a 2.4 s cycle). */
const BREATH = TAU / 2.4;

// Colours, worked out once.
const EARTH_RING = rgba(WORLD_COLORS.earth, 0.45);

/** Live settings the picture reacts to. */
export interface CraftLook {
  readonly reducedMotion: boolean;
  readonly highContrast: boolean;
  readonly lowQuality: boolean;
}

/** How the session ended, for the closing animation. */
export type Ending = 'none' | 'arrived' | 'frozen' | 'xenon-empty' | 'late';

/** The spacecraft area. layout() on resize, animate() and draw() every frame. */
export class CraftView {
  /** Where the craft is drawn right now (read by the scene for effects). */
  readonly pose: SpacecraftPose = { x: 0, y: 0, scale: 10, rotation: 0 };
  /** The craft's turn right now, in radians (the same as pose.rotation). */
  get rotation(): number {
    return this.turn;
  }
  /** Where the radio waves go: the little Earth in the corner. */
  readonly earth = { x: 0, y: 0 };

  private box: Box = { x: 0, y: 0, w: 0, h: 0 };
  private readonly style: SpacecraftStyle = { arrayLight: 1, thrust: 0, time: 0, highlight: null };
  private baseY = 0;
  private turnTo = 0;
  /** True when the area is a thin strip (the smallest screens). */
  private tiny = false;
  /** Model coordinates (metres) of the three instruments, for their glow. */
  private readonly scienceX = new Float32Array(SCIENCE_PARTS.length);
  private readonly scienceY = new Float32Array(SCIENCE_PARTS.length);

  // Smoothed, cosmetic values.
  private turn = 0;
  private thrust = 0;
  private science = 0;
  private safe = 0;
  private frost = 0;
  private radio = 0;
  private radioPhase = 0;
  private stormGlow = 0;
  private endingTime = 0;
  private ending: Ending = 'none';
  private highlightLeft = 0;

  /**
   * Fits the craft into `box`, below a band of `topReserve` px kept free for the
   * status notes, with room at the sides for the little Earth.
   */
  layout(box: Box, topReserve: number): void {
    this.box = box;
    // On the smallest screens the area is a thin strip: the craft then fills its
    // height on the right, and the notes may cover the strip's left part.
    this.tiny = box.h < TINY_AREA;
    const reserve = this.tiny ? 0 : topReserve;
    const side = Math.max(40, box.w * 0.11);
    const room = Math.max(1, box.h - reserve - 8);
    const scale = Math.max(
      2,
      Math.min((box.w - 2 * side) / SPACECRAFT_SIZE_M.length, room / (TOP_M + BOTTOM_M)),
    );
    this.pose.scale = scale;
    const halfWidth = (SPACECRAFT_SIZE_M.length / 2) * scale;
    this.pose.x = this.tiny ? box.x + box.w - halfWidth - 12 : box.x + box.w / 2;
    const used = (TOP_M + BOTTOM_M) * scale;
    this.baseY = box.y + reserve + Math.max(4, (room - used) * 0.4) + TOP_M * scale;
    this.pose.y = this.baseY;
    // Earth sits beside the left wing, a little above the middle of the arrays.
    this.earth.x = box.x + side / 2;
    this.earth.y = this.baseY - TOP_M * scale * 0.45;
    // Turning the dish towards Earth: to the left, but not too far.
    const toward = Math.atan2(this.earth.x - this.pose.x, this.pose.y - this.earth.y);
    this.turnTo = Math.max(-MAX_TURN, Math.min(MAX_TURN, toward * 0.5));
    // The instruments in model metres (a pose of scale 1 at the origin gives metres).
    const unit: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
    for (let i = 0; i < SCIENCE_PARTS.length; i++) {
      const at = componentAnchor(SCIENCE_PARTS[i] as ComponentId, unit);
      this.scienceX[i] = at.x;
      this.scienceY[i] = at.y;
    }
  }

  /** Shows a part with a bright outline for a moment (a tap on the craft). */
  highlight(part: ComponentId): void {
    this.style.highlight = part;
    this.highlightLeft = 2.6;
  }

  /** The part of the craft under a point of the canvas, or null. */
  hitTest(x: number, y: number): ComponentId | null {
    return hitTestSpacecraft(x, y, this.pose, 10);
  }

  /** A flash of light when a solar storm hits. */
  storm(): void {
    this.stormGlow = 1;
  }

  /** Starts the closing animation. */
  end(kind: Ending): void {
    this.ending = kind;
    this.endingTime = 0;
  }

  /** Advances the cosmetic animation by `dt` seconds of frame time. */
  animate(state: CruiseState, dt: number, look: CraftLook): void {
    const quick = look.reducedMotion ? 60 : 7;
    this.turn = damp(
      this.turn,
      state.checkIn.active ? this.turnTo : 0,
      look.reducedMotion ? 60 : 5,
      dt,
    );
    const firing = this.ending === 'none' ? state.thrustFactor : 0;
    this.thrust = damp(this.thrust, firing, quick, dt);
    this.science = damp(this.science, state.science ? 1 : 0, quick, dt);
    this.safe = damp(this.safe, state.safeMode.active ? 1 : 0, quick, dt);
    const cold = Math.min(1, Math.max(0, (CONFIG.warnings.warmthLow - state.warmth) / 25));
    this.frost = damp(this.frost, this.ending === 'frozen' ? 1 : cold, 3, dt);
    this.radio = damp(this.radio, state.checkIn.active ? 1 : 0, 9, dt);
    this.radioPhase = (this.radioPhase + dt * 0.9) % 1;
    this.stormGlow = Math.max(0, this.stormGlow - dt * 1.6);
    if (this.ending !== 'none') this.endingTime += dt;
    if (this.highlightLeft > 0) {
      this.highlightLeft -= dt;
      if (this.highlightLeft <= 0) this.style.highlight = null;
    }
  }

  /** Draws the area. `time` is cosmetic seconds (for flicker and pulses). */
  draw(g: CanvasRenderingContext2D, state: CruiseState, time: number, look: CraftLook): void {
    const box = this.box;
    if (!(box.w > 0) || !(box.h > 0)) return;
    const distance = state.sunDistance;
    const fade = 1 / (distance * distance);
    const pose = this.pose;
    const still = look.reducedMotion;

    // Sunlight from the left, weaker every month: a faint wash that has faded to
    // nothing before it reaches the top of the area (no edge under the ribbon).
    const reach = Math.max(box.h, box.w * 0.6) * 0.72;
    drawGlow(
      g,
      box.x - box.w * 0.1,
      box.y + Math.max(box.h * 0.5, reach * 0.92),
      reach,
      WORLD_COLORS.sun,
      0.03 + 0.15 * fade,
    );

    this.drawMars(g, state);
    this.drawAsteroid(g, state, time, look);
    if (!this.tiny) this.drawEarth(g, state, time, look);

    // The craft: rises gently towards the asteroid at the end.
    let lift = 0;
    if (this.ending === 'arrived') lift = Math.min(1, this.endingTime / 2.4) * box.h * 0.08;
    pose.y = this.baseY - lift;
    pose.rotation = this.turn;

    // One thruster, its plume as long as the engine level is high.
    const thrust = this.endingThrust(still);
    if (thrust > 0.01) {
      const cos = Math.cos(this.turn);
      const sin = Math.sin(this.turn);
      const s = pose.scale;
      // A slow shimmer of a few percent, not a flicker.
      const flicker = still ? 0 : Math.sin(time * 5.3) * 0.025 + Math.sin(time * 3.1 + 1) * 0.015;
      const nx = pose.x + (THRUSTER_X_M * cos - NOZZLE_Y_M * sin) * s;
      const ny = pose.y + (THRUSTER_X_M * sin + NOZZLE_Y_M * cos) * s;
      const length = s * (1.4 + 3.6 * thrust) * (1 + flicker);
      drawPlume(g, nx, ny, this.turn, s * (0.8 + 0.3 * thrust), length, 0.4 + 0.35 * thrust);
      drawGlow(g, nx, ny + 2, s * 0.5, WORLD_COLORS.ionCore, 0.25 + 0.2 * thrust, true);
    }

    const style = this.style;
    // Arrays: bright near the Sun, dim at the asteroid (never fully dark: the asteroid is 3 times farther).
    style.arrayLight = 0.22 + 0.78 * Math.min(1, fade) ** 0.6;
    style.time = time;
    style.detail = look.lowQuality ? 'auto' : 'high';
    const dimmed = this.ending === 'frozen' ? 0.45 + 0.55 * (1 - Math.min(1, this.endingTime)) : 1;
    const previous = g.globalAlpha;
    g.globalAlpha = previous * dimmed * (1 - 0.3 * this.safe);
    drawSpacecraft(g, pose, style);
    g.globalAlpha = previous;

    this.drawScience(g, time, still);
    this.drawRadio(g, state);
    this.drawWarnings(g, state, time, look);

    if (this.stormGlow > 0 && !still) {
      // The storm washes over the craft: a soft, short brightening, not a flash.
      drawGlow(
        g,
        pose.x,
        pose.y,
        pose.scale * 4.5,
        WORLD_COLORS.starCool,
        this.stormGlow * 0.16,
        true,
      );
    }
  }

  // -------------------------------------------------------------------------

  /** Thrust shown at the end: a sputter when the xenon runs out. */
  private endingThrust(still: boolean): number {
    if (this.ending !== 'xenon-empty') return this.thrust;
    const t = this.endingTime;
    if (t > 1.4) return 0;
    if (still) return 0.4 * (1 - t / 1.4);
    return Math.max(0, Math.sin(t * 40) * 0.6 * (1 - t / 1.4));
  }

  private drawMars(g: CanvasRenderingContext2D, state: CruiseState): void {
    const month = state.month;
    if (month < MARS_FROM || month > MARS_TO) return;
    const box = this.box;
    const t = (month - MARS_FROM) / (MARS_TO - MARS_FROM);
    const radius = Math.min(box.h * 0.42, box.w * 0.34);
    const x = box.x + box.w + radius - t * (box.w + 2 * radius);
    const y = box.y + box.h * 0.32;
    // Seen from the night side on the way in (a crescent), almost full on the way out.
    MARS_STYLE.phase = 0.88 - 0.8 * t;
    MARS_STYLE.spin = t * 1.2;
    drawMars(g, x, y, radius, MARS_STYLE);
  }

  private drawAsteroid(
    g: CanvasRenderingContext2D,
    state: CruiseState,
    time: number,
    look: CraftLook,
  ): void {
    const box = this.box;
    let grow = (state.progress - ASTEROID_FROM) / (1 - ASTEROID_FROM);
    if (this.ending === 'arrived') grow = 1 + Math.min(1, this.endingTime / 2.4) * 0.5;
    if (this.ending === 'late') grow = Math.max(0, 0.5 - this.endingTime * 0.2);
    if (grow <= 0) return;
    const size = Math.min(1.5, grow);
    const radius = 2 + size * size * Math.min(box.h * 0.24, box.w * 0.22);
    const x = box.x + box.w * (0.84 - 0.12 * Math.max(0, size - 1) * 2);
    const y = box.y + Math.max(radius + 4, box.h * 0.2);
    if (radius < 6) {
      drawGlow(g, x, y, 6, WORLD_COLORS.psycheLight, 0.3);
    }
    ASTEROID_STYLE.spin = look.reducedMotion ? 0.6 : time * 0.35;
    ASTEROID_STYLE.detail = radius < 40 ? 'low' : 'high';
    drawPsyche(g, x, y, radius, ASTEROID_STYLE);
  }

  /** The little Earth the radio talks to; hidden behind the Sun's glare in a blackout. */
  private drawEarth(
    g: CanvasRenderingContext2D,
    state: CruiseState,
    time: number,
    look: CraftLook,
  ): void {
    const { x, y } = this.earth;
    g.fillStyle = WORLD_COLORS.earth;
    g.beginPath();
    g.arc(x, y, 4.5, 0, TAU);
    g.fill();
    g.strokeStyle = look.highContrast ? WORLD_COLORS.earth : EARTH_RING;
    g.lineWidth = 1;
    g.beginPath();
    g.arc(x, y, 7.5, 0, TAU);
    g.stroke();
    setFont(g, 12, 500, FONTS.body);
    g.fillStyle = look.highContrast ? UI_COLORS.text1 : UI_COLORS.text2;
    g.textAlign = 'center';
    g.textBaseline = 'top';
    g.fillText(STRINGS['map.earth'], x, y + 11);
    g.textBaseline = 'alphabetic';
    if (state.inConjunction) {
      // The Sun stands in the way: its glare over Earth, breathing slowly, and a red cross.
      const breath = look.reducedMotion ? 0.8 : 0.8 + 0.2 * Math.sin(time * BREATH);
      drawGlow(g, x + 3, y + 1, 20, WORLD_COLORS.sun, 0.4 * breath);
      g.strokeStyle = UI_COLORS.bad;
      g.lineWidth = 1.5;
      g.lineCap = 'round';
      traceCross(g, x, y + 32, 4);
      g.stroke();
    }
  }

  private drawScience(g: CanvasRenderingContext2D, time: number, still: boolean): void {
    if (this.science < 0.02) return;
    const pose = this.pose;
    const cos = Math.cos(this.turn);
    const sin = Math.sin(this.turn);
    // A small, soft green light at each instrument while it runs, breathing slowly.
    const breath = still ? 0.85 : 0.8 + 0.2 * Math.sin(time * BREATH);
    for (let i = 0; i < SCIENCE_PARTS.length; i++) {
      const mx = this.scienceX[i] as number;
      const my = this.scienceY[i] as number;
      const x = pose.x + (mx * cos - my * sin) * pose.scale;
      const y = pose.y + (mx * sin + my * cos) * pose.scale;
      drawGlow(g, x, y, pose.scale * 0.7, UI_COLORS.good, 0.3 * this.science * breath, true);
    }
  }

  /** Radio waves from the dish to Earth while a check-in runs. */
  private drawRadio(g: CanvasRenderingContext2D, state: CruiseState): void {
    if (this.radio < 0.02 || state.inConjunction) return;
    const pose = this.pose;
    const cos = Math.cos(this.turn);
    const sin = Math.sin(this.turn);
    const dx = pose.x + (DISH.x * cos - DISH.y * sin) * pose.scale;
    const dy = pose.y + (DISH.x * sin + DISH.y * cos) * pose.scale;
    const toward = Math.atan2(this.earth.y - dy, this.earth.x - dx);
    const reach = Math.hypot(this.earth.x - dx, this.earth.y - dy);
    g.strokeStyle = WORLD_COLORS.radio;
    g.lineCap = 'round';
    // Three fine arcs travelling slowly towards Earth, fading as they go.
    for (let wave = 0; wave < 3; wave++) {
      const phase = (this.radioPhase + wave / 3) % 1;
      const radius = 8 + phase * (reach - 8);
      g.globalAlpha = this.radio * (1 - phase) * 0.6 * Math.min(1, phase * 6);
      g.lineWidth = 1.25;
      g.beginPath();
      g.arc(dx, dy, radius, toward - 0.3, toward + 0.3);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  /** Frost when cold, a battery sign when power runs low, an amber ring in safe mode. */
  private drawWarnings(
    g: CanvasRenderingContext2D,
    state: CruiseState,
    time: number,
    look: CraftLook,
  ): void {
    const pose = this.pose;
    const s = pose.scale;
    if (this.frost > 0.02) {
      drawGlow(g, pose.x, pose.y, s * 3, WORLD_COLORS.starCool, 0.25 * this.frost, true);
      g.strokeStyle = WORLD_COLORS.starCool;
      g.globalAlpha = Math.min(1, this.frost * 1.6);
      g.lineWidth = look.highContrast ? 2 : 1.5;
      g.lineCap = 'round';
      traceSnowflake(g, pose.x + s * 3.4, pose.y - s * 2.6, Math.max(7, s * 0.8));
      g.stroke();
      g.globalAlpha = 1;
    }
    const lowBattery = state.battery < CONFIG.warnings.batteryLow && !state.safeMode.active;
    if (lowBattery && this.ending === 'none') {
      const critical = state.battery < CONFIG.warnings.batteryCritical;
      // Critical: a slow breath (2.4 s), never a blink; steady with reduced motion.
      const breath = critical && !look.reducedMotion ? 0.65 + 0.35 * Math.sin(time * BREATH) : 1;
      const bx = pose.x - s * 3.4;
      const by = pose.y - s * 2.6;
      const bw = Math.max(15, s * 1.4);
      const bh = bw * 0.55;
      const tone = critical ? UI_COLORS.bad : UI_COLORS.warn;
      g.globalAlpha = breath;
      g.strokeStyle = tone;
      g.lineWidth = look.highContrast ? 2 : 1.5;
      g.lineJoin = 'round';
      traceBattery(g, bx, by, bw, bh);
      g.stroke();
      g.fillStyle = tone;
      const level = Math.max(0.08, state.battery / CONFIG.warnings.batteryLow);
      g.fillRect(bx - bw / 2 + 2, by - bh / 2 + 2, (bw - 4) * Math.min(1, level), bh - 4);
      g.globalAlpha = 1;
    }
    if (this.safe > 0.02) {
      // Safe mode: a thin ring that breathes slowly around the dimmed craft.
      const breath = look.reducedMotion ? 0.8 : 0.7 + 0.3 * Math.sin(time * BREATH);
      g.strokeStyle = UI_COLORS.warn;
      g.globalAlpha = this.safe * 0.6 * breath;
      g.lineWidth = look.highContrast ? 2 : 1.25;
      g.beginPath();
      g.arc(pose.x, pose.y, s * 3.2, 0, TAU);
      g.stroke();
      g.globalAlpha = 1;
    }
  }
}

const MARS_STYLE = { lightAngle: Math.PI, phase: 0.5, spin: 0 };
const ASTEROID_STYLE: { lightAngle: number; spin: number; detail: 'low' | 'high' } = {
  lightAngle: Math.PI,
  spin: 0,
  detail: 'low',
};
