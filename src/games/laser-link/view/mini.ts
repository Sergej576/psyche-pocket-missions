/**
 * LASER LINK view - a pocket version of the playfield for small pictures: the
 * briefing illustrations (illustrations.ts) and the menu card (../card-art.ts).
 *
 * Instead of the real rules it uses one simple motion: the telescope swings on
 * a sine wave, receiver(t) = amplitude x sin(speed x t), and the "player" either
 * aims exactly where it WILL be one light-time later (leading, every pulse hits)
 * or exactly where it IS (following, every pulse lands behind it). Everything is
 * worked out from the clock alone, so a picture needs no memory between frames.
 *
 * This file imports no game rules, which keeps the menu card small.
 */

import { drawSpacecraft, SPACECRAFT_POINTS_M, type SpacecraftPose } from '@/content/art';
import { UI_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { clamp, TAU } from '@/engine/math';
import { drawGlow } from '@/engine/sprites';
import {
  type DomeLook,
  drawCatchTicks,
  drawDome,
  drawDomeGhost,
  drawPulseDash,
  drawReticle,
  hairline,
  LL_COLORS,
  paintEarth,
} from './art';

/** Where things sit in a small picture. */
export interface MiniLayout {
  width: number;
  height: number;
  unit: number;
  earthX: number;
  earthY: number;
  earthRadius: number;
  axisCenterX: number;
  axisScale: number;
  pose: SpacecraftPose;
  apertureX: number;
  apertureY: number;
}

/** How the telescope moves and how the player aims in a picture. */
export interface MiniMotion {
  /** Largest swing of the telescope, in axis units (the axis runs from -1 to +1). */
  amplitude: number;
  /** Radians per second of the swing. */
  speed: number;
  /** Seconds a pulse is on its way. */
  lightTime: number;
  /** True: aim where the telescope will be (hits). False: aim where it is (misses). */
  lead: boolean;
  /** Half the width of the catch window, in axis units. */
  halfWidth: number;
}

/** Pulses fired per second in the pictures (fewer than in the game, so they read clearly). */
const MINI_RATE = 11;
/** Seconds a miss mark stays in a picture. */
const MINI_MARK_SECONDS = 0.7;

/** Lays out a picture of width x height CSS px. Writes into `out` and returns it. */
export function miniLayout(out: MiniLayout, width: number, height: number): MiniLayout {
  out.width = width;
  out.height = height;
  // Wide briefing pictures scale with their size; the small square menu card is
  // drawn a little larger, so that it still reads at 60 to 100 px.
  const square = width < height * 1.4;
  const unit = square
    ? clamp(width / 150, 0.6, 1.2)
    : clamp(Math.min(width / 320, height / 170), 0.4, 1.2);
  out.unit = unit;
  out.earthRadius = width * 2.4;
  const surface = Math.max(18, height * 0.23);
  out.earthX = width / 2;
  out.earthY = surface - out.earthRadius;
  out.axisCenterX = width / 2;
  out.axisScale = width * 0.4;
  const craftWidth = width * (square ? 0.62 : 0.34);
  out.pose.scale = craftWidth / 24.76;
  out.pose.x = width / 2;
  out.pose.y = height - 3.67 * out.pose.scale - Math.max(4, height * 0.05);
  out.pose.rotation = 0;
  out.apertureX = out.pose.x + SPACECRAFT_POINTS_M.laserAperture.x * out.pose.scale;
  out.apertureY = out.pose.y + SPACECRAFT_POINTS_M.laserAperture.y * out.pose.scale;
  return out;
}

/** A fresh layout object for one picture. */
export function createMiniLayout(): MiniLayout {
  return {
    width: 0,
    height: 0,
    unit: 1,
    earthX: 0,
    earthY: 0,
    earthRadius: 1,
    axisCenterX: 0,
    axisScale: 1,
    pose: { x: 0, y: 0, scale: 1, rotation: 0 },
    apertureX: 0,
    apertureY: 0,
  };
}

/** Screen x of an axis position. */
export function miniX(layout: MiniLayout, axis: number): number {
  return layout.axisCenterX + axis * layout.axisScale;
}

/** Screen y of Earth's edge at screen x. */
export function miniSurfaceY(layout: MiniLayout, x: number): number {
  const dx = x - layout.earthX;
  return layout.earthY + Math.sqrt(Math.max(0, layout.earthRadius ** 2 - dx * dx));
}

/** Screen y where a pulse lands at screen x. */
export function miniLandingY(layout: MiniLayout, x: number): number {
  return miniSurfaceY(layout, x) + 9 * layout.unit;
}

/** The telescope's axis position at time t. */
export function miniReceiver(motion: MiniMotion, t: number): number {
  return motion.amplitude * Math.sin(motion.speed * t);
}

/** Where a pulse fired at time t was aimed. */
export function miniAim(motion: MiniMotion, t: number): number {
  return miniReceiver(motion, motion.lead ? t + motion.lightTime : t);
}

/** Paints the dark sky and Earth's edge. */
export function drawMiniBackground(g: CanvasRenderingContext2D, layout: MiniLayout): void {
  g.fillStyle = UI_COLORS.space1;
  g.fillRect(0, 0, layout.width, layout.height);
  paintEarth(
    g,
    layout.earthX,
    layout.earthY,
    layout.earthRadius,
    layout.width / 2,
    layout.unit,
    'll-mini-earth',
  );
}

const MINI_DOME: DomeLook = {
  halfWidth: 10,
  height: 8,
  base: 3,
  unit: 1,
  glow: 0,
  lock: 0,
  highContrast: false,
};

/** Draws the telescope at axis position `axis`, glowing by `glow` with lock level `lock`. */
export function drawMiniDome(
  g: CanvasRenderingContext2D,
  layout: MiniLayout,
  axis: number,
  halfWidth: number,
  glow: number,
  lock: number,
): void {
  const x = miniX(layout, axis);
  const dome = setMiniDome(layout, halfWidth, glow, lock);
  drawDome(g, x, miniSurfaceY(layout, x), 0, dome);
  drawCatchTicks(
    g,
    x,
    miniLandingY(layout, x),
    dome.halfWidth,
    layout.unit,
    MINI_TICK,
    hairline(1.2, layout.unit),
  );
}

const MINI_TICK = rgba(LL_COLORS.target, 0.85);

/** Draws the dashed "ghost" telescope at axis position `axis`. */
export function drawMiniGhost(
  g: CanvasRenderingContext2D,
  layout: MiniLayout,
  axis: number,
  halfWidth: number,
  alpha: number,
): void {
  const x = miniX(layout, axis);
  drawDomeGhost(
    g,
    x,
    miniSurfaceY(layout, x),
    0,
    setMiniDome(layout, halfWidth, 0, 0),
    alpha,
    false,
  );
}

function setMiniDome(layout: MiniLayout, halfWidth: number, glow: number, lock: number): DomeLook {
  const u = layout.unit;
  MINI_DOME.halfWidth = halfWidth * layout.axisScale;
  MINI_DOME.height = clamp(MINI_DOME.halfWidth * 0.72, 7 * u, 15 * u);
  MINI_DOME.base = 3.5 * u;
  MINI_DOME.unit = u;
  MINI_DOME.glow = glow;
  MINI_DOME.lock = lock;
  return MINI_DOME;
}

/** Draws the spacecraft and the small glow of its laser. */
export function drawMiniCraft(g: CanvasRenderingContext2D, layout: MiniLayout): void {
  drawSpacecraft(g, layout.pose, MINI_CRAFT_STYLE);
  drawGlow(g, layout.apertureX, layout.apertureY, 4.5 * layout.unit, LL_COLORS.laser, 0.35, true);
}

const MINI_CRAFT_STYLE = { detail: 'auto' as const };

/**
 * Draws the pulses in flight at time t, joined into a stream, plus crosses where
 * recent pulses landed beside the telescope. Returns true when the latest pulse to
 * arrive was received (it landed within the catch window).
 */
export function drawMiniPulses(
  g: CanvasRenderingContext2D,
  layout: MiniLayout,
  motion: MiniMotion,
  t: number,
): boolean {
  const u = layout.unit;
  const interval = 1 / MINI_RATE;
  const newest = Math.floor(t / interval) * interval;
  const count = Math.ceil(motion.lightTime / interval) + 1;
  const ax = layout.apertureX;
  const ay = layout.apertureY;

  // Crosses where the pulses of the last moment landed beside the telescope.
  g.lineWidth = hairline(1.25, u);
  g.lineCap = 'round';
  let lastHit = false;
  const marks = Math.ceil(MINI_MARK_SECONDS / interval);
  for (let k = marks; k >= 1; k--) {
    const fired = newest - (count - 1 + k) * interval;
    const age = t - (fired + motion.lightTime);
    if (age < 0 || age > MINI_MARK_SECONDS) continue;
    const landed = miniAim(motion, fired);
    const offset = landed - miniReceiver(motion, fired + motion.lightTime);
    const hit = Math.abs(offset) <= motion.halfWidth;
    if (k === 1) lastHit = hit;
    if (hit) continue;
    const x = miniX(layout, landed);
    const y = miniLandingY(layout, x);
    const arm = 3 * u;
    g.strokeStyle = rgba(LL_COLORS.miss, 0.85 * (1 - age / MINI_MARK_SECONDS));
    g.beginPath();
    g.moveTo(x - arm, y - arm);
    g.lineTo(x + arm, y + arm);
    g.moveTo(x + arm, y - arm);
    g.lineTo(x - arm, y + arm);
    g.stroke();
  }

  // The stream and the pulses, oldest first.
  g.strokeStyle = MINI_STREAM;
  g.lineWidth = hairline(1, u);
  g.lineJoin = 'round';
  g.beginPath();
  for (let k = count - 1; k >= 0; k--) {
    const fired = newest - k * interval;
    const travel = clamp((t - fired) / motion.lightTime, 0, 1);
    const x = miniX(layout, miniAim(motion, fired));
    const y = miniLandingY(layout, x);
    const px = ax + (x - ax) * travel;
    const py = ay + (y - ay) * travel;
    if (k === count - 1) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.lineTo(ax, ay);
  g.stroke();

  g.strokeStyle = LL_COLORS.laserCore;
  g.lineWidth = hairline(1.6, u);
  for (let k = count - 1; k >= 0; k--) {
    const fired = newest - k * interval;
    const travel = clamp((t - fired) / motion.lightTime, 0, 1);
    const x = miniX(layout, miniAim(motion, fired));
    const y = miniLandingY(layout, x);
    const dx = x - ax;
    const dy = y - ay;
    const length = Math.sqrt(dx * dx + dy * dy) || 1;
    const px = ax + dx * travel;
    const py = ay + dy * travel;
    drawGlow(g, px, py, 3.5 * u, LL_COLORS.laser, 0.3, true);
    g.beginPath();
    drawPulseDash(g, px, py, dx / length, dy / length, 6.5 * u);
    g.stroke();
  }
  return lastHit;
}

const MINI_STREAM = rgba(LL_COLORS.laser, 0.42);

/** Draws the aim marker at the landing point of a pulse fired now. */
export function drawMiniReticle(
  g: CanvasRenderingContext2D,
  layout: MiniLayout,
  motion: MiniMotion,
  t: number,
): void {
  const x = miniX(layout, miniAim(motion, t));
  drawReticle(g, x, miniLandingY(layout, x), layout.unit, false, false);
}

/** Small squares of data rising from the telescope into Earth while light arrives. */
export function drawMiniData(
  g: CanvasRenderingContext2D,
  layout: MiniLayout,
  axis: number,
  t: number,
  strength: number,
): void {
  if (strength <= 0.01) return;
  const u = layout.unit;
  const x = miniX(layout, axis);
  const top = miniSurfaceY(layout, x);
  for (let i = 0; i < 3; i++) {
    const phase = (t * 0.7 + i / 3) % 1;
    const size = Math.max(1, 1.8 * u);
    // Each square fades in, rises and fades out again.
    g.fillStyle = rgba(
      i % 2 === 0 ? UI_COLORS.text1 : LL_COLORS.laserCore,
      0.7 * strength * 4 * phase * (1 - phase),
    );
    g.fillRect(x + (i - 1) * 4 * u - size / 2, top - phase * 18 * u - size / 2, size, size);
  }
}

/** A small round pip row (filled up to `filled`), for counting files in a picture. */
export function drawMiniPips(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  total: number,
  filled: number,
  unit: number,
): void {
  for (let i = 0; i < total; i++) {
    g.beginPath();
    g.arc(x + i * 10 * unit, y, 2.6 * unit, 0, TAU);
    g.fillStyle = i < filled ? UI_COLORS.fill : PIP_EMPTY;
    g.fill();
  }
}

const PIP_EMPTY = rgba(UI_COLORS.text1, 0.22);
