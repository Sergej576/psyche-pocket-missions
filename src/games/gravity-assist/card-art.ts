/**
 * Gravity Assist: the picture on its mission card in the main menu.
 *
 * The game in one glance, drawn like its scene: Mars with its direction of
 * travel, the amber corridor behind it where a pass earns the boost, and the
 * spacecraft coming up from below on a fine blue course inside its soft
 * uncertainty band, which narrows as it closes in, before Mars swings it on.
 * Thin lines and quiet colours; one calm loop every few seconds.
 *
 * This file loads with the main menu, so it stays small and does not import the
 * game itself; the shapes match the game's scene (src/games/gravity-assist/view).
 */

import {
  drawMars,
  drawSpacecraft,
  type MarsOptions,
  SPACECRAFT_SIZE_M,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import { UI_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import {
  arrowHead,
  cachedLinearGradient,
  cachedRadialGradient,
  type GradientStop,
} from '@/engine/draw';
import { smoothstep, TAU } from '@/engine/math';
import type { Illustration } from '@/logic/api';

/** Seconds of one flyby. */
const LOOP_SECONDS = 6;

const SKY: readonly GradientStop[] = [
  [0, UI_COLORS.space1],
  [1, UI_COLORS.space2],
];
/** The side where a pass gains speed: a faint green wash without edges. */
const GAIN: readonly GradientStop[] = [
  [0, rgba(UI_COLORS.good, 0.1)],
  [1, rgba(UI_COLORS.good, 0)],
];
const BAND = rgba(UI_COLORS.accentText, 0.14);
const BAND_EDGE = rgba(UI_COLORS.accentText, 0.4);
const CORRIDOR = rgba(UI_COLORS.highlight, 0.24);
const FLOWN = rgba(UI_COLORS.text1, 0.28);
const HALO = rgba(UI_COLORS.space0, 0.7);
const DASHES = [2, 3];
const NO_DASHES: number[] = [];

const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
const style: SpacecraftStyle = { thrust: 0, detail: 'low' };
const mars: MarsOptions = { lightAngle: -2.5, spin: 0.6, phase: 0.45 };
/** Scratch points (pairs), so that drawing a frame creates no objects. */
const at = [0, 0];
const ahead = [0, 0];
const start = [0, 0];
const end = [0, 0];

/** A point on a quadratic curve: written into `out` (a pair), no objects created. */
function onCurve(
  t: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  out: number[],
): void {
  const u = 1 - t;
  out[0] = u * u * ax + 2 * u * t * bx + t * t * cx;
  out[1] = u * u * ay + 2 * u * t * by + t * t * cy;
}

/**
 * Traces the part of a quadratic curve between `from` and `to` (0..1) as a new
 * path. A piece of a quadratic curve is itself one, with these end and control points.
 */
function tracePart(
  g: CanvasRenderingContext2D,
  from: number,
  to: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
): void {
  onCurve(from, ax, ay, bx, by, cx, cy, start);
  onCurve(to, ax, ay, bx, by, cx, cy, end);
  // The tangent at `from`, carried along for the length of the piece.
  const span = to - from;
  const u = 1 - from;
  const controlX = (start[0] as number) + span * (u * (bx - ax) + from * (cx - bx));
  const controlY = (start[1] as number) + span * (u * (by - ay) + from * (cy - by));
  g.beginPath();
  g.moveTo(start[0] as number, start[1] as number);
  g.quadraticCurveTo(controlX, controlY, end[0] as number, end[1] as number);
}

export const cardArt: Illustration = (g, width, height, timeSeconds) => {
  const size = Math.min(width, height);
  /** A hairline: about 1 px on the card, never more than 1.5. */
  const fine = Math.min(1.5, Math.max(1, size / 64));
  g.fillStyle = cachedLinearGradient(g, 'ga-card-sky', 0, 0, 0, height, SKY);
  g.fillRect(0, 0, width, height);

  const mx = width * 0.6;
  const my = height * 0.4;
  const radius = size * 0.19;

  // The path: in from the lower left, past the corridor, round Mars and out to the upper right.
  const passX = mx - radius * 1.85;
  const passY = my + radius * 0.05;
  const startX = width * 0.16;
  const startY = height * 1.04;
  const ctrl1X = passX - size * 0.02;
  const ctrl1Y = passY + size * 0.42;
  const exitX = width * 0.98;
  const exitY = -height * 0.02;
  const ctrl2X = passX + size * 0.02;
  const ctrl2Y = passY - size * 0.4;

  // Behind Mars, where the pass gains speed: a faint wash.
  g.fillStyle = cachedRadialGradient(
    g,
    'ga-card-gain',
    passX,
    passY,
    0,
    passX,
    passY,
    size * 0.42,
    GAIN,
  );
  g.fillRect(0, 0, width, height);

  // The amber corridor behind Mars: a soft band with a fine line along its middle.
  const c1x = mx - radius * 1.3;
  const c1y = my + radius * 0.08;
  const c2x = mx - radius * 2.5;
  const c2y = my;
  g.lineCap = 'round';
  g.strokeStyle = CORRIDOR;
  g.lineWidth = Math.max(3, size * 0.05);
  g.beginPath();
  g.moveTo(c1x, c1y);
  g.lineTo(c2x, c2y);
  g.stroke();
  g.strokeStyle = UI_COLORS.highlight;
  g.lineWidth = fine;
  g.stroke();

  const t = (timeSeconds % LOOP_SECONDS) / LOOP_SECONDS;
  // Approach for the first two thirds, then the quick swing round Mars.
  const approach = smoothstep(0, 0.66, t) * 0.999;
  const swing = smoothstep(0.66, 0.92, t);
  const approaching = swing <= 0;
  if (approaching) {
    onCurve(approach, startX, startY, ctrl1X, ctrl1Y, passX, passY, at);
    onCurve(Math.min(1, approach + 0.02), startX, startY, ctrl1X, ctrl1Y, passX, passY, ahead);
  } else {
    onCurve(swing, passX, passY, ctrl2X, ctrl2Y, exitX, exitY, at);
    onCurve(Math.min(1, swing + 0.02), passX, passY, ctrl2X, ctrl2Y, exitX, exitY, ahead);
  }
  const sx = at[0] as number;
  const sy = at[1] as number;

  // The uncertainty band: from the spacecraft to the flyby point, narrowing as it closes in.
  if (approaching) {
    const spread = size * (0.03 + 0.15 * (1 - approach));
    g.fillStyle = BAND;
    g.beginPath();
    g.moveTo(sx, sy);
    g.lineTo(passX - spread, passY + size * 0.01);
    g.lineTo(passX + spread * 0.7, passY - size * 0.01);
    g.closePath();
    g.fill();
    g.strokeStyle = BAND_EDGE;
    g.lineWidth = 1;
    g.lineJoin = 'round';
    g.stroke();
  }

  // The way flown so far: a faint hairline.
  g.strokeStyle = FLOWN;
  g.lineWidth = 1;
  tracePart(g, 0, approaching ? approach : 1, startX, startY, ctrl1X, ctrl1Y, passX, passY);
  g.stroke();
  if (!approaching) {
    tracePart(g, 0, swing, passX, passY, ctrl2X, ctrl2Y, exitX, exitY);
    g.stroke();
  }

  // The course ahead: a fine blue line up to the flyby point, short dashes after it.
  g.strokeStyle = UI_COLORS.accentText;
  g.lineWidth = fine;
  if (approaching) {
    tracePart(g, approach, 1, startX, startY, ctrl1X, ctrl1Y, passX, passY);
    g.stroke();
  }
  g.globalAlpha = 0.6;
  g.lineCap = 'butt';
  g.setLineDash(DASHES);
  tracePart(g, approaching ? 0 : swing, 1, passX, passY, ctrl2X, ctrl2Y, exitX, exitY);
  g.stroke();
  g.setLineDash(NO_DASHES);
  g.globalAlpha = 1;
  g.lineCap = 'round';

  drawMars(g, mx, my, radius, mars);
  // Mars's direction of travel: up and to the right, the way the spacecraft leaves.
  g.strokeStyle = UI_COLORS.text2;
  g.fillStyle = UI_COLORS.text2;
  g.globalAlpha = 0.85;
  g.lineWidth = fine;
  const ax = 0.5;
  const ay = -0.87;
  g.beginPath();
  g.moveTo(mx + ax * (radius + size * 0.04), my + ay * (radius + size * 0.04));
  g.lineTo(mx + ax * (radius + size * 0.13), my + ay * (radius + size * 0.13));
  g.stroke();
  arrowHead(
    g,
    mx + ax * (radius + size * 0.17),
    my + ay * (radius + size * 0.17),
    Math.atan2(ay, ax),
    size * 0.055,
    size * 0.05,
  );
  g.fill();
  g.globalAlpha = 1;

  // The flyby point: a small blue ring, while there is still a point to aim.
  if (approaching) {
    const r = Math.max(2.5, size * 0.035);
    g.strokeStyle = HALO;
    g.lineWidth = 3;
    g.beginPath();
    g.arc(passX, passY, r, 0, TAU);
    g.stroke();
    g.strokeStyle = UI_COLORS.accentText;
    g.lineWidth = fine;
    g.stroke();
  }

  pose.x = sx;
  pose.y = sy;
  pose.scale = (size * 0.22) / SPACECRAFT_SIZE_M.length;
  pose.rotation = Math.atan2((ahead[1] as number) - sy, (ahead[0] as number) - sx) + Math.PI / 2;
  drawSpacecraft(g, pose, style);
};
