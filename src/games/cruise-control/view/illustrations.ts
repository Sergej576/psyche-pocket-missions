/**
 * CRUISE CONTROL - the little looping pictures of the briefing's "How to play" page,
 * one per step of the content (art keys step-1 to step-4). Each draws into
 * (0, 0)-(width, height), about 320 x 170 CSS px (it also works at 280 x 150), and
 * shows its step without words, reusing the game's own drawing pieces.
 *
 *   step-1  Fit the power: the warm sunlight wash of the gauge shrinks, its amber
 *           mark moving left; the soft white loads stick out and the overflow
 *           turns red (battery draining) until a tap on "minus" turns the engine
 *           down and everything fits again.
 *   step-2  Push, then coast: the plume pushes the craft along, the xenon tank
 *           empties; once the flag is in reach the plume stops and the tank holds.
 *   step-3  Check in with Earth: the craft turns, radio waves reach Earth, and the
 *           navigation gauge fills up again.
 *   step-4  Handle surprises: a timeline slides by with a science chance, a blackout
 *           and a storm, then the button for the backup line fades in.
 *
 * They follow the game's quiet look: thin lines, soft white for what is in use,
 * blue for the player's own craft and path, amber for sunlight and the goal, and
 * green, orange and red only for status.
 */

import { drawEarth, drawSpacecraft, drawSun, type SpacecraftPose } from '@/content/art';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { fillRoundRect, roundRectPath, strokeRoundRect } from '@/engine/draw';
import { clamp01, smoothstep, TAU } from '@/engine/math';
import { drawGlow } from '@/engine/sprites';
import { easeInOutCubic } from '@/engine/tween';
import type { Illustration } from '@/logic/api';
import { drawPlume, traceBolt, traceCheck, traceFlag } from './paint';

const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
const NOZZLE_Y = 1.9;
const THRUSTER_X = -0.27;
const DASH: number[] = [2, 4];
const NO_DASH: number[] = [];

// Colours, worked out once.
const TRACK = rgba(UI_COLORS.fill, 0.1);
const SUNLIGHT = rgba(UI_COLORS.highlight, 0.2);
const BASE_LOAD = rgba(UI_COLORS.fill, 0.55);
const HAIRLINE = rgba(UI_COLORS.fill, 0.14);
const TICK = rgba(UI_COLORS.fill, 0.26);
const ROUTE_AHEAD = rgba(UI_COLORS.fill, 0.32);
const HATCH = rgba(UI_COLORS.fill, 0.34);
const HATCH_WASH = rgba(UI_COLORS.fill, 0.05);
const CHANCE_TRACK = rgba(UI_COLORS.good, 0.26);
const CARD = rgba(UI_COLORS.fill, 0.05);
const BUTTON = rgba(UI_COLORS.fill, 0.1);
const BUTTON_DOWN = rgba(UI_COLORS.fill, 0.18);
const BUTTON_TEXT = rgba(UI_COLORS.textOnLight, 0.55);

/** Repeating time in 0..1 for a loop of `seconds`. */
function loop(time: number, seconds: number): number {
  const t = time / seconds;
  return t - Math.floor(t);
}

/** A round step button with a plus or minus, a little lighter while `down`. */
function drawStepButton(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  minus: boolean,
  down: boolean,
): void {
  g.fillStyle = down ? BUTTON_DOWN : BUTTON;
  g.beginPath();
  g.arc(x, y, size / 2, 0, TAU);
  g.fill();
  g.strokeStyle = UI_COLORS.text1;
  g.lineWidth = 1.75;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x - size * 0.18, y);
  g.lineTo(x + size * 0.18, y);
  if (!minus) {
    g.moveTo(x, y - size * 0.18);
    g.lineTo(x, y + size * 0.18);
  }
  g.stroke();
}

/** A fingertip: a soft disc with a fine ring that spreads while it presses. */
function drawFinger(g: CanvasRenderingContext2D, x: number, y: number, press: number): void {
  g.fillStyle = UI_COLORS.text1;
  g.globalAlpha = 0.22 + 0.22 * press;
  g.beginPath();
  g.arc(x, y, 9, 0, TAU);
  g.fill();
  if (press > 0) {
    g.strokeStyle = UI_COLORS.text1;
    g.globalAlpha = 0.45 * (1 - press);
    g.lineWidth = 1;
    g.beginPath();
    g.arc(x, y, 10 + 10 * press, 0, TAU);
    g.stroke();
  }
  g.globalAlpha = 1;
}

/** A check mark in the status green: "this is fine now". */
function drawCheck(g: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  g.strokeStyle = UI_COLORS.good;
  g.lineWidth = 2;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  traceCheck(g, x, y, size);
  g.stroke();
}

/** The craft with one working thruster. */
function drawCraft(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  rotation: number,
  thrust: number,
  time: number,
): void {
  pose.x = x;
  pose.y = y;
  pose.scale = scale;
  pose.rotation = rotation;
  if (thrust > 0.02) {
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    const shimmer = 1 + Math.sin(time * 5) * 0.025;
    drawPlume(
      g,
      x + (THRUSTER_X * cos - NOZZLE_Y * sin) * scale,
      y + (THRUSTER_X * sin + NOZZLE_Y * cos) * scale,
      rotation,
      scale * (0.8 + 0.25 * thrust),
      scale * (1.4 + 3.4 * thrust) * shimmer,
      0.4 + 0.35 * thrust,
    );
  }
  drawSpacecraft(g, pose, CRAFT_STYLE);
}

const CRAFT_STYLE = { detail: 'auto' as const, arrayLight: 1 };

// ---------------------------------------------------------------------------

/** Step 1: keep the loads inside the shrinking sunlight. */
const fitThePower: Illustration = (g, width, height, time) => {
  const t = loop(time, 7);
  const barX = width * 0.2;
  const barW = width * 0.72;
  const barH = Math.max(6, Math.round(height * 0.045));
  const barY = Math.round(height * 0.42 - barH / 2);
  // The sunlight shrinks for 3 s, then stays.
  const sun = 1 - 0.55 * easeInOutCubic(clamp01(t / 0.45));
  // The engine steps down after the tap at 60% of the loop.
  const tapped = t > 0.62;
  const engine = tapped ? 0.22 : 0.42;
  const systems = 0.07;
  const heaters = 0.09;
  const fade = 0.25 + 0.75 * sun;
  const gap = 1.5;

  const sunY = barY + barH / 2;
  drawGlow(g, width * 0.07, sunY, height * 0.3, WORLD_COLORS.sun, 0.12 * fade);
  drawSun(g, width * 0.07, sunY, Math.max(7, height * 0.05));

  g.fillStyle = TRACK;
  fillRoundRect(g, barX, barY, barW, barH, barH / 2);
  g.fillStyle = SUNLIGHT;
  g.fillRect(barX, barY, barW * sun, barH);
  // Loads, from the left: the base load a little dimmer, then engine and heaters.
  let x = barX;
  g.fillStyle = BASE_LOAD;
  g.fillRect(x, barY, barW * systems - gap, barH);
  x += barW * systems;
  g.fillStyle = UI_COLORS.fill;
  g.fillRect(x, barY, barW * engine - gap, barH);
  x += barW * engine;
  g.fillRect(x, barY, barW * heaters - gap, barH);
  x += barW * heaters - gap;
  // What reaches past the sunlight comes from the battery: red.
  const edge = barX + barW * sun;
  if (x > edge) {
    g.fillStyle = UI_COLORS.bad;
    g.fillRect(edge, barY, x - edge, barH);
  }
  g.fillStyle = UI_COLORS.highlight;
  g.fillRect(edge - 1, barY - 5, 2, barH + 10);

  // The minus button and a finger that taps it.
  const buttonX = width * 0.56;
  const buttonY = height * 0.76;
  const size = Math.max(30, height * 0.22);
  const press = t > 0.55 && t < 0.68 ? Math.sin(((t - 0.55) / 0.13) * Math.PI) : 0;
  drawStepButton(g, buttonX, buttonY, size, true, press > 0.3);
  const approach = smoothstep(0.4, 0.58, t) * (1 - smoothstep(0.75, 0.9, t));
  if (approach > 0.01) {
    drawFinger(g, buttonX + 4 + (1 - approach) * 30, buttonY + 6 + (1 - approach) * 20, press);
  }
  // A check mark once everything fits again.
  if (tapped && x <= edge + 0.5) {
    drawCheck(g, barX + barW - 8, barY - height * 0.11, 14);
  }
};

/** Step 2: push early, then coast and keep the xenon. */
const pushThenCoast: Illustration = (g, width, height, time) => {
  const t = loop(time, 7);
  const thrusting = t < 0.55;
  const thrust = thrusting ? 1 : Math.max(0, 1 - (t - 0.55) * 8);
  const lineY = Math.round(height * 0.8) + 0.5;
  const startX = width * 0.08;
  const endX = width * 0.76;
  // Distance grows fast while pushing, keeps going while coasting.
  const travel = t < 0.55 ? 0.6 * (t / 0.55) ** 1.3 : 0.6 + 0.4 * ((t - 0.55) / 0.45);
  const craftX = startX + (endX - startX) * travel;

  g.strokeStyle = ROUTE_AHEAD;
  g.lineWidth = 1;
  g.lineCap = 'round';
  g.setLineDash(DASH);
  g.beginPath();
  g.moveTo(startX, lineY);
  g.lineTo(endX, lineY);
  g.stroke();
  g.setLineDash(NO_DASH);
  g.strokeStyle = UI_COLORS.accentText;
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(startX, lineY);
  g.lineTo(craftX, lineY);
  g.stroke();
  g.fillStyle = UI_COLORS.highlight;
  g.strokeStyle = UI_COLORS.highlight;
  g.lineWidth = 1.25;
  g.lineJoin = 'round';
  traceFlag(g, endX, lineY, 15);
  g.stroke();
  g.fill();
  g.fillStyle = WORLD_COLORS.earth;
  g.beginPath();
  g.arc(startX, lineY, 3.5, 0, TAU);
  g.fill();

  // The craft flies along the line, nose to the right (its wings then stand upright).
  const scale = Math.min(height * 0.024, width * 0.016);
  drawCraft(g, craftX, height * 0.42, scale, Math.PI / 2, thrust, time);

  // Xenon tank: empties while pushing, holds while coasting.
  const tankX = width * 0.9;
  const tankY = height * 0.2;
  const tankW = Math.max(14, width * 0.05);
  const tankH = height * 0.48;
  const level = 1 - 0.55 * Math.min(1, t / 0.55);
  const inner = tankH - 6;
  g.fillStyle = TRACK;
  fillRoundRect(g, tankX - tankW / 2, tankY, tankW, tankH, 6);
  g.fillStyle = UI_COLORS.fill;
  roundRectPath(
    g,
    tankX - tankW / 2 + 3,
    tankY + 3 + inner * (1 - level),
    tankW - 6,
    inner * level,
    3,
  );
  g.fill();
  g.strokeStyle = HAIRLINE;
  g.lineWidth = 1;
  strokeRoundRect(g, tankX - tankW / 2 + 0.5, tankY + 0.5, tankW - 1, tankH - 1, 6);
  if (!thrusting) drawCheck(g, tankX, tankY - 12, 12);
};

/** Step 3: turn the dish to Earth, send the data, renew the fix. */
const checkIn: Illustration = (g, width, height, time) => {
  const t = loop(time, 5);
  const earthX = width * 0.13;
  const earthY = height * 0.22;
  drawEarth(g, earthX, earthY, Math.max(8, height * 0.065));
  const turn = -0.45 * smoothstep(0.05, 0.2, t) * (1 - smoothstep(0.8, 0.95, t));
  const craftX = width * 0.58;
  const craftY = height * 0.5;
  const scale = Math.min(width * 0.024, height * 0.045);
  drawCraft(g, craftX, craftY, scale, turn, t > 0.85 ? smoothstep(0.85, 1, t) : 0, time);

  // Radio waves to Earth: fine arcs that fade as they travel.
  const talking = smoothstep(0.18, 0.25, t) * (1 - smoothstep(0.72, 0.8, t));
  if (talking > 0.01) {
    const toward = Math.atan2(earthY - craftY, earthX - craftX);
    const reach = Math.hypot(earthX - craftX, earthY - craftY);
    g.strokeStyle = WORLD_COLORS.radio;
    g.lineWidth = 1.25;
    g.lineCap = 'round';
    for (let wave = 0; wave < 3; wave++) {
      const phase = loop(time * 0.7 + wave / 3, 1);
      g.globalAlpha = talking * (1 - phase) * 0.7 * Math.min(1, phase * 6);
      g.beginPath();
      g.arc(craftX, craftY, 10 + phase * (reach - 14), toward - 0.3, toward + 0.3);
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  // The navigation fix: low (orange) before, full after.
  const barX = width * 0.36;
  const barY = Math.round(height * 0.88);
  const barW = width * 0.44;
  const fix = 0.25 + 0.75 * smoothstep(0.3, 0.7, t) * (1 - smoothstep(0.95, 1, t));
  g.fillStyle = TRACK;
  fillRoundRect(g, barX, barY - 2, barW, 4, 2);
  g.fillStyle = fix < 0.4 ? UI_COLORS.warn : UI_COLORS.fill;
  roundRectPath(g, barX, barY - 2, Math.max(4, barW * fix), 4, 2);
  g.fill();
};

/** Step 4: events on the timeline, and the button for the backup line. */
const surprises: Illustration = (g, width, height, time) => {
  const t = loop(time, 8);
  // A small timeline card: months tick by under a fixed "now" line.
  const cardX = width * 0.05;
  const cardY = height * 0.08;
  const cardW = width * 0.9;
  const cardH = Math.max(40, height * 0.34);
  g.fillStyle = CARD;
  fillRoundRect(g, cardX, cardY, cardW, cardH, 14);
  g.strokeStyle = HAIRLINE;
  g.lineWidth = 1;
  strokeRoundRect(g, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 14);
  const month = cardW / 9;
  const shift = (t * 8 * month) % month;
  const band = cardY + cardH * 0.42;
  const nowX = cardX + cardW * 0.22;
  g.save();
  g.beginPath();
  g.rect(cardX + 6, cardY, cardW - 12, cardH);
  g.clip();
  g.strokeStyle = TICK;
  g.beginPath();
  for (let i = 0; i < 11; i++) {
    const tx = Math.round(cardX + i * month - shift) + 0.5;
    g.moveTo(tx, cardY + cardH - 10);
    g.lineTo(tx, cardY + cardH - 6);
  }
  g.stroke();
  // The events, drifting towards "now" as the months pass.
  const drift = t * 8 * month;
  const chanceX = cardX + cardW * 0.45 - drift * 0.55;
  g.fillStyle = CHANCE_TRACK;
  roundRectPath(g, chanceX, band - 3, month * 2.4, 6, 3);
  g.fill();
  g.fillStyle = UI_COLORS.good;
  roundRectPath(g, chanceX, band - 3, month * 1.5, 6, 3);
  g.fill();
  const blackoutX = chanceX + month * 3.4;
  const hatchW = month * 1.8;
  g.fillStyle = HATCH_WASH;
  g.fillRect(blackoutX, band - 4, hatchW, 8);
  g.save();
  g.beginPath();
  g.rect(blackoutX, band - 4, hatchW, 8);
  g.clip();
  g.strokeStyle = HATCH;
  g.lineWidth = 1;
  g.beginPath();
  for (let hx = -8; hx < hatchW + 8; hx += 4) {
    g.moveTo(blackoutX + hx, band + 4);
    g.lineTo(blackoutX + hx + 8, band - 4);
  }
  g.stroke();
  g.restore();
  g.fillStyle = WORLD_COLORS.sun;
  g.beginPath();
  g.arc(blackoutX, band, 3.5, 0, TAU);
  g.fill();
  g.fillStyle = UI_COLORS.warn;
  traceBolt(g, blackoutX + month * 3.2, band, Math.max(12, cardH * 0.3));
  g.fill();
  g.restore();
  g.fillStyle = UI_COLORS.accentText;
  g.fillRect(nowX - 0.75, cardY + 6, 1.5, cardH - 12);

  // The button for the backup line fades in during the second half of the loop:
  // the one soft white capsule, with a warning sign and a line of "words".
  const show = smoothstep(0.5, 0.6, t) * (1 - smoothstep(0.94, 1, t));
  if (show > 0.01) {
    const buttonW = width * 0.7;
    const buttonH = Math.max(30, height * 0.24);
    const bx = (width - buttonW) / 2;
    const by = height * 0.6;
    g.globalAlpha = show;
    g.fillStyle = UI_COLORS.fill;
    fillRoundRect(g, bx, by, buttonW, buttonH, buttonH / 2);
    const s = buttonH * 0.24;
    const cx = bx + buttonH * 0.62;
    const cy = by + buttonH / 2;
    g.strokeStyle = UI_COLORS.textOnLight;
    g.lineWidth = 1.5;
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(cx, cy - s);
    g.lineTo(cx + s * 1.1, cy + s * 0.8);
    g.lineTo(cx - s * 1.1, cy + s * 0.8);
    g.closePath();
    g.stroke();
    g.fillStyle = BUTTON_TEXT;
    for (let i = 0; i < 3; i++) {
      fillRoundRect(g, bx + buttonH * 1.15 + i * buttonW * 0.19, cy - 2, buttonW * 0.14, 4, 2);
    }
    g.globalAlpha = 1;
  }
};

/** Briefing pictures, by the art key of the content's how-to steps. */
export const ILLUSTRATIONS: Readonly<Record<string, Illustration>> = {
  'step-1': fitThePower,
  'step-2': pushThenCoast,
  'step-3': checkIn,
  'step-4': surprises,
};
