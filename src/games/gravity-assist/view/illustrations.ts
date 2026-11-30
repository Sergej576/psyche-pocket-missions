/**
 * GRAVITY ASSIST view: the looping pictures of the "How to play" steps.
 *
 * One illustration per HowToStep.art key in the content (nudge-early,
 * pass-behind, ribbon, hands-off). Each draws into (0,0)-(width,height), about
 * 320 x 170 CSS px (and still reads at 280 x 150), and SHOWS its step in a few
 * seconds of animation, with the same shapes and colours as the game scene: Mars,
 * the amber corridor behind it, the fine blue course inside its soft uncertainty
 * band, hairline guides and the soft white controls of the deck.
 *
 * The paths here are drawn with simple curves rather than the real orbit
 * formulas: these are diagrams, small and fast to draw.
 */

import {
  drawMars,
  drawSpacecraft,
  type MarsOptions,
  SPACECRAFT_SIZE_M,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import { FILLS, UI_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { arrowHead, cachedRadialGradient, fillRoundRect, type GradientStop } from '@/engine/draw';
import { clamp01, smoothstep, TAU } from '@/engine/math';
import type { Illustration } from '@/logic/api';

const BAND_FILL = rgba(UI_COLORS.accentText, 0.14);
const BAND_EDGE = rgba(UI_COLORS.accentText, 0.4);
const CORRIDOR = rgba(UI_COLORS.highlight, 0.24);
/** The two sides of Mars, as in the game: faint washes that fade out towards every edge. */
const GAIN_WASH: readonly GradientStop[] = [
  [0, rgba(UI_COLORS.good, 1)],
  [1, rgba(UI_COLORS.good, 0)],
];
const LOSS_WASH: readonly GradientStop[] = [
  [0, rgba(UI_COLORS.bad, 1)],
  [1, rgba(UI_COLORS.bad, 0)],
];
const WASH_SLICES = 24;
const GUIDE = rgba(UI_COLORS.text1, 0.24);
const HALO = rgba(UI_COLORS.space0, 0.7);
/** The controls of the deck: white fills, a little stronger while pressed. */
const BUTTON = rgba(UI_COLORS.text1, FILLS.fill2);
const BUTTON_PRESSED = rgba(UI_COLORS.text1, FILLS.fill3);
const TRACK = rgba(UI_COLORS.text1, FILLS.fill3);
const DASH = [2, 5];
const DASH_AFTER = [3, 5];
const NO_DASH: number[] = [];
/** The drawn plume while a nudge is held, as in the game scene: a quiet one. */
const PLUME = 0.25;

const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
const style: SpacecraftStyle = { thrust: 0, time: 0, detail: 'low' };
const mars: MarsOptions = { lightAngle: -2.4, spin: 0.6, phase: 0.45 };

/** The size of the drawing, so every picture scales with its box. */
function unit(width: number, height: number): number {
  return Math.min(width / 320, height / 170);
}

function background(g: CanvasRenderingContext2D, width: number, height: number): void {
  g.fillStyle = UI_COLORS.space1;
  g.fillRect(0, 0, width, height);
}

/** A quadratic curve from the spacecraft past Mars: in from below, out bent towards `exitX`. */
function flybyCurve(
  g: CanvasRenderingContext2D,
  fromX: number,
  fromY: number,
  passX: number,
  passY: number,
  exitX: number,
  exitY: number,
): void {
  g.beginPath();
  g.moveTo(fromX, fromY);
  g.quadraticCurveTo(passX, passY + (fromY - passY) * 0.35, passX, passY);
  g.quadraticCurveTo(passX, passY - (passY - exitY) * 0.45, exitX, exitY);
}

/**
 * The predicted course as in the game: a fine blue line up to the flyby point
 * (red when it would be lost), short faint dashes after it.
 */
function course(
  g: CanvasRenderingContext2D,
  u: number,
  fromX: number,
  fromY: number,
  passX: number,
  passY: number,
  exitX: number,
  exitY: number,
  color: string,
): void {
  g.strokeStyle = color;
  g.lineWidth = 1.5 * u;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(fromX, fromY);
  g.quadraticCurveTo(passX, passY + (fromY - passY) * 0.35, passX, passY);
  g.stroke();
  g.globalAlpha = 0.6;
  g.lineCap = 'butt';
  g.setLineDash(DASH_AFTER);
  g.beginPath();
  g.moveTo(passX, passY);
  g.quadraticCurveTo(passX, passY - (passY - exitY) * 0.45, exitX, exitY);
  g.stroke();
  g.setLineDash(NO_DASH);
  g.globalAlpha = 1;
  g.lineCap = 'round';
}

function ship(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotation: number,
  size: number,
  thrust: boolean,
  time: number,
): void {
  pose.x = x;
  pose.y = y;
  pose.rotation = rotation;
  pose.scale = size / SPACECRAFT_SIZE_M.length;
  style.thrust = thrust ? PLUME : 0;
  style.time = time;
  drawSpacecraft(g, pose, style);
}

/** A nudge button of the deck: a soft white capsule with a line chevron, blue while it pushes. */
function nudgeButton(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  pressed: boolean,
  right: boolean,
): void {
  g.fillStyle = pressed ? BUTTON_PRESSED : BUTTON;
  fillRoundRect(g, x, y, size * 1.6, size, size / 2);
  const mx = x + size * 0.8;
  const my = y + size / 2;
  const reach = size * 0.17;
  const point = right ? reach * 0.5 : -reach * 0.5;
  g.strokeStyle = pressed ? UI_COLORS.accentText : UI_COLORS.text2;
  g.lineWidth = Math.max(1.25, size * 0.07);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(mx - point, my - reach);
  g.lineTo(mx + point, my);
  g.lineTo(mx - point, my + reach);
  g.stroke();
}

/**
 * A soft wash beside Mars, centred on `angle`: `strength` (opacity) at the planet
 * and along its middle, gone towards its edges, so that no line runs across the
 * picture. Narrow slices, each painted once, in steps too small to see.
 */
function wash(
  g: CanvasRenderingContext2D,
  key: string,
  cx: number,
  cy: number,
  inner: number,
  reach: number,
  angle: number,
  halfAngle: number,
  stops: readonly GradientStop[],
  strength: number,
): void {
  g.fillStyle = cachedRadialGradient(g, key, cx, cy, inner, cx, cy, reach, stops);
  const slice = (2 * halfAngle) / WASH_SLICES;
  for (let i = 0; i < WASH_SLICES; i++) {
    const across = (i + 0.5) / WASH_SLICES - 0.5;
    g.globalAlpha = strength * Math.cos(across * Math.PI) ** 2;
    const from = angle - halfAngle + i * slice;
    g.beginPath();
    g.moveTo(cx, cy);
    g.arc(cx, cy, reach, from, from + slice);
    g.closePath();
    g.fill();
  }
  g.globalAlpha = 1;
}

/** The amber corridor: a soft band beside Mars with a fine line along its middle. */
function band(
  g: CanvasRenderingContext2D,
  u: number,
  cx: number,
  cy: number,
  angle: number,
  near: number,
  far: number,
): void {
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx + Math.cos(angle) * near, cy + Math.sin(angle) * near);
  g.lineTo(cx + Math.cos(angle) * far, cy + Math.sin(angle) * far);
  g.strokeStyle = CORRIDOR;
  g.lineWidth = 8 * u;
  g.stroke();
  g.strokeStyle = UI_COLORS.highlight;
  g.lineWidth = 1.5 * u;
  g.stroke();
}

/** The flyby point: a small blue ring with a dark halo. */
function marker(g: CanvasRenderingContext2D, x: number, y: number, size: number, u: number): void {
  g.strokeStyle = HALO;
  g.lineWidth = 4 * u;
  g.beginPath();
  g.arc(x, y, size, 0, TAU);
  g.stroke();
  g.strokeStyle = UI_COLORS.accentText;
  g.lineWidth = 1.5 * u;
  g.stroke();
}

/** Mars's direction of travel: a thin arrow from the planet. */
function travelArrow(
  g: CanvasRenderingContext2D,
  u: number,
  cx: number,
  cy: number,
  radius: number,
  ax: number,
  ay: number,
): void {
  g.strokeStyle = UI_COLORS.text2;
  g.fillStyle = UI_COLORS.text2;
  g.globalAlpha = 0.85;
  g.lineWidth = 1.25 * u;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx + ax * (radius + 6 * u), cy + ay * (radius + 6 * u));
  g.lineTo(cx + ax * (radius + 26 * u), cy + ay * (radius + 26 * u));
  g.stroke();
  arrowHead(
    g,
    cx + ax * (radius + 32 * u),
    cy + ay * (radius + 32 * u),
    Math.atan2(ay, ax),
    8 * u,
    7 * u,
  );
  g.fill();
  g.globalAlpha = 1;
}

/** A small padlock: body and shackle. */
function padlock(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  u: number,
  color: string,
): void {
  g.fillStyle = color;
  g.fillRect(x - 4.5 * u, y - 1 * u, 9 * u, 7 * u);
  g.strokeStyle = color;
  g.lineWidth = 1.5 * u;
  g.beginPath();
  g.arc(x, y - 2 * u, 3 * u, Math.PI, 0);
  g.lineTo(x + 3 * u, y - 1 * u);
  g.moveTo(x - 3 * u, y - 1 * u);
  g.lineTo(x - 3 * u, y - 2 * u);
  g.stroke();
}

/**
 * NUDGE EARLY: the same short press moves the flyby point a long way while the
 * spacecraft is far out, and only a little when it is close.
 */
const nudgeEarly: Illustration = (g, width, height, time) => {
  background(g, width, height);
  const u = unit(width, height);
  const cx = width * 0.66;
  const cy = height * 0.36;
  const radius = 24 * u;
  const loop = 5;
  const t = time % loop;
  const progress = t / loop;
  // Two equal presses: an early one and a late one. The early one moves the flyby
  // point four times as far, because the spacecraft is four times as far out.
  const press1 = t > 0.7 && t < 1.3;
  const press2 = t > 3.2 && t < 3.8;
  const along = (time: number): number =>
    1.15 - clamp01((time - 0.7) / 0.6) * 0.62 - clamp01((time - 3.2) / 0.6) * 0.62 * 0.25;
  const angle = Math.PI + 0.25;
  const passAt = (time: number): number => radius * (1.45 + along(time) * 1.4);
  const pass = passAt(t);
  const px = cx + Math.cos(angle) * pass;
  const py = cy + Math.sin(angle) * pass;

  band(g, u, cx, cy, angle, radius * 1.55, radius * 2.35);
  drawMars(g, cx, cy, radius, mars);

  const sx = width * 0.2 + (px - width * 0.2) * progress * 0.75;
  const sy = height * 0.95 + (py - height * 0.95) * progress * 0.75;
  course(g, u, sx, sy, px, py, cx + radius * 0.4, cy - radius * 2.6, UI_COLORS.accentText);

  // The flyby point drags a faint trail while it moves: long early, short late.
  g.strokeStyle = UI_COLORS.accentText;
  g.lineCap = 'round';
  for (let i = 1; i <= 6; i++) {
    const back = passAt(t - i * 0.06);
    g.globalAlpha = 0.4 * (1 - i / 7);
    g.lineWidth = (2 - i * 0.2) * u;
    g.beginPath();
    g.moveTo(
      cx + Math.cos(angle) * passAt(t - (i - 1) * 0.06),
      cy + Math.sin(angle) * passAt(t - (i - 1) * 0.06),
    );
    g.lineTo(cx + Math.cos(angle) * back, cy + Math.sin(angle) * back);
    g.stroke();
  }
  g.globalAlpha = 1;
  marker(g, px, py, 5 * u, u);
  ship(g, sx, sy, Math.atan2(py - sy, px - sx) + Math.PI / 2, 22 * u, press1 || press2, time);

  // The button, and under it the nudge power draining as the spacecraft closes in.
  const bx = width - 52 * u;
  const by = height - 40 * u;
  const bw = 41.6 * u;
  nudgeButton(g, bx, by, 26 * u, press1 || press2, true);
  g.fillStyle = TRACK;
  fillRoundRect(g, bx, by + 31 * u, bw, 3 * u, 1.5 * u);
  g.fillStyle = UI_COLORS.fill;
  fillRoundRect(g, bx, by + 31 * u, bw * (1 - progress * 0.85), 3 * u, 1.5 * u);
};

/**
 * PASS BEHIND MARS: Mars moves (arrow); a pass behind it bends the path along with
 * it and speeds the spacecraft up (+), a pass in front slows it down (-).
 */
const passBehind: Illustration = (g, width, height, time) => {
  background(g, width, height);
  const u = unit(width, height);
  const cx = width * 0.5;
  const cy = height * 0.46;
  const radius = 26 * u;
  const reach = 92 * u;

  // The two sides, as in the game: speed gain behind Mars (left), speed loss in front (right).
  wash(g, 'ga-brief-gain', cx, cy, radius, reach, Math.PI, 1.1, GAIN_WASH, 0.13);
  wash(g, 'ga-brief-loss', cx, cy, radius, reach, 0, 1.1, LOSS_WASH, 0.07);

  band(g, u, cx, cy, Math.PI + 0.2, radius * 1.5, radius * 2.3);
  drawMars(g, cx, cy, radius, mars);
  travelArrow(g, u, cx, cy, radius, 0.47, -0.88);

  // Alternate: behind (good) for 3 s, then in front (bad) for 3 s.
  const loop = 6;
  const t = time % loop;
  const behind = t < 3;
  const local = (t % 3) / 3;
  const side = behind ? -1 : 1;
  const passX = cx + side * radius * 1.9;
  const passY = cy - radius * 0.2;
  const exitX = behind ? cx + reach * 0.7 : cx - reach * 0.7;
  const exitY = cy - reach * 1.05;
  const fromX = cx + side * radius * 1.7;
  const fromY = height + 6 * u;
  g.strokeStyle = behind ? UI_COLORS.accentText : UI_COLORS.bad;
  g.lineWidth = 1.5 * u;
  g.lineCap = 'round';
  flybyCurve(g, fromX, fromY, passX, passY, exitX, exitY);
  g.stroke();

  // The spacecraft flies the path: up to the pass, then out.
  const s = smoothstep(0, 1, local);
  const first = s < 0.55;
  const k = first ? s / 0.55 : (s - 0.55) / 0.45;
  const x = first ? fromX + (passX - fromX) * k : passX + (exitX - passX) * k;
  const y = first ? fromY + (passY - fromY) * k : passY + (exitY - passY) * k;
  const rotation = first ? 0 : Math.atan2(exitY - passY, exitX - passX) + Math.PI / 2;
  ship(g, x, y, rotation, 20 * u, false, time);

  // + or - beside the exit, fading in: speed gained or lost.
  if (!first) {
    g.globalAlpha = clamp01(k * 2);
    g.strokeStyle = behind ? UI_COLORS.good : UI_COLORS.bad;
    g.lineWidth = 2 * u;
    g.lineCap = 'round';
    const gx = exitX + (behind ? 18 : -18) * u;
    const gy = exitY + 10 * u;
    g.beginPath();
    g.moveTo(gx - 6 * u, gy);
    g.lineTo(gx + 6 * u, gy);
    if (behind) {
      g.moveTo(gx, gy - 6 * u);
      g.lineTo(gx, gy + 6 * u);
    }
    g.stroke();
    g.globalAlpha = 1;
  }
};

/**
 * WATCH THE RIBBON: the soft blue band of uncertainty narrows as the spacecraft
 * closes in; it must stay clear of Mars.
 */
const ribbon: Illustration = (g, width, height, time) => {
  background(g, width, height);
  const u = unit(width, height);
  const cx = width * 0.6;
  const cy = height * 0.36;
  const radius = 24 * u;
  const loop = 4.5;
  const progress = (time % loop) / loop;
  const angle = Math.PI + 0.2;
  const pass = radius * 1.95;
  const px = cx + Math.cos(angle) * pass;
  const py = cy + Math.sin(angle) * pass;
  const sx = width * 0.22 + (px - width * 0.22) * progress * 0.7;
  const sy = height * 0.97 + (py - height * 0.97) * progress * 0.7;
  const spread = (1 - progress) * 26 * u + 2 * u;

  band(g, u, cx, cy, angle, radius * 1.5, radius * 2.4);
  // The band from the spacecraft to the flyby point: a soft fill with hairline edges.
  const nx = Math.cos(angle);
  const ny = Math.sin(angle);
  g.fillStyle = BAND_FILL;
  g.beginPath();
  g.moveTo(sx, sy);
  g.lineTo(px - nx * spread, py - ny * spread);
  g.lineTo(px + nx * spread, py + ny * spread);
  g.closePath();
  g.fill();
  g.strokeStyle = BAND_EDGE;
  g.lineWidth = 1 * u;
  g.lineJoin = 'round';
  g.stroke();
  // Its mouth: how far off the flyby point may still be, as a fine error bar.
  g.strokeStyle = UI_COLORS.accentText;
  g.lineWidth = 1.25 * u;
  g.beginPath();
  g.moveTo(px - nx * spread, py - ny * spread);
  g.lineTo(px + nx * spread, py + ny * spread);
  g.stroke();

  drawMars(g, cx, cy, radius, mars);
  course(g, u, sx, sy, px, py, cx + radius * 0.5, cy - radius * 2.6, UI_COLORS.accentText);
  marker(g, px, py, 5 * u, u);
  ship(g, sx, sy, Math.atan2(py - sy, px - sx) + Math.PI / 2, 22 * u, false, time);
};

/**
 * HANDS OFF: inside the dashed ring the engine locks (padlock, dimmed button),
 * and the swing round Mars plays out by itself.
 */
const handsOff: Illustration = (g, width, height, time) => {
  background(g, width, height);
  const u = unit(width, height);
  const cx = width * 0.5;
  const cy = height * 0.42;
  const radius = 22 * u;
  const ring = 62 * u;
  const loop = 4;
  const t = (time % loop) / loop;
  const locked = t > 0.42;

  // The ring: a quiet dashed hairline, solid orange once the engine is locked.
  g.strokeStyle = locked ? UI_COLORS.warn : GUIDE;
  g.globalAlpha = locked ? 0.7 : 1;
  g.lineWidth = 1 * u;
  g.setLineDash(locked ? NO_DASH : DASH);
  g.beginPath();
  g.arc(cx, cy, ring, 0, TAU);
  g.stroke();
  g.setLineDash(NO_DASH);
  g.globalAlpha = 1;
  drawMars(g, cx, cy, radius, mars);

  // In from below on the left, round Mars, out to the upper right.
  const passX = cx - radius * 1.8;
  const passY = cy - radius * 0.1;
  const fromX = cx - radius * 1.5;
  const fromY = height + 4 * u;
  const exitX = cx + ring * 1.2;
  const exitY = cy - ring * 1.2;
  g.strokeStyle = UI_COLORS.accentText;
  g.globalAlpha = 0.55;
  g.lineWidth = 1.25 * u;
  g.lineCap = 'round';
  flybyCurve(g, fromX, fromY, passX, passY, exitX, exitY);
  g.stroke();
  g.globalAlpha = 1;
  const s = smoothstep(0, 1, t);
  const first = s < 0.6;
  const k = first ? s / 0.6 : (s - 0.6) / 0.4;
  const x = first ? fromX + (passX - fromX) * k : passX + (exitX - passX) * k;
  const y = first ? fromY + (passY - fromY) * k : passY + (exitY - passY) * k;
  const rotation = first ? 0 : Math.atan2(exitY - passY, exitX - passX) + Math.PI / 2;
  ship(g, x, y, rotation, 20 * u, false, time);

  // The padlock on the ring, and the nudge button dimmed once locked.
  padlock(g, cx + ring * 0.72, cy + ring * 0.7, u, locked ? UI_COLORS.warn : UI_COLORS.text2);
  g.globalAlpha = locked ? 0.4 : 1;
  nudgeButton(g, width - 52 * u, height - 34 * u, 26 * u, false, true);
  g.globalAlpha = 1;
};

/** Briefing pictures by the `art` key of the how-to steps in the content. */
export const ILLUSTRATIONS: Readonly<Record<string, Illustration>> = {
  'nudge-early': nudgeEarly,
  'pass-behind': passBehind,
  ribbon,
  'hands-off': handsOff,
};
