/**
 * ORBIT OPS - the three small looping pictures of the briefing ("how to play").
 *
 *   step-1  Pick an orbit: a finger taps B, ring B turns blue (the player's
 *           choice) and the spacecraft spirals down from A to B, then its
 *           cameras get to work.
 *   step-2  Follow the sunlight: the season's light sweeps over Psyche while a
 *           cursor runs along the 13-block forecast; in the dark the lit part of
 *           the asteroid and the maps gauge shrink together.
 *   step-3  Read the clues: four goal gauges climb past the 80% mark, each drops
 *           a clue into one of three story cards, and the card most clues point
 *           to is picked.
 *
 * They are drawn like the game itself: hairline rings, the selected orbit in the
 * blue tint, soft white gauges, quiet fills for controls, and amber only for
 * sunlight and found clues.
 *
 * Each draws into (0, 0)-(width, height) from the time alone (no state kept
 * between frames except cached drawings), and looks right from 280 x 150 up.
 */

import { drawSpacecraft, drawSun, type SpacecraftPose, type SpacecraftStyle } from '@/content/art';
import { FONTS, UI_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { fillRoundRect, setFont } from '@/engine/draw';
import { clamp, clamp01, lerp, smoothstep, TAU } from '@/engine/math';
import { easeInOutCubic } from '@/engine/tween';
import type { Illustration } from '@/logic/api';
import { CONFIG } from '../logic/config';
import { GOALS, ORBITS, type Orbit } from '../logic/sim';
import { LitAsteroid } from './lit-asteroid';
import {
  BADGE_PLAIN,
  BADGE_SELECTED,
  drawBadge,
  OUTER_RING,
  RING_FACTORS,
  RING_FAR,
  RING_PLAIN,
  RING_SELECTED,
  RING_SELECTED_WIDTH,
  RING_WIDTH,
  traceRingHalf,
} from './orbit-art';

const FLAT = 0.4;

/** Controls, as the fills of the control deck: a button, and a selected one. */
const FILL_BUTTON = rgba(UI_COLORS.text1, 0.08);
const FILL_SELECTED = rgba(UI_COLORS.text1, 0.17);
/** Gauges: a quiet track and a soft white fill, with a fine mark at 80%. */
const TRACK = rgba(UI_COLORS.text1, 0.12);
const GAUGE = rgba(UI_COLORS.fill, 0.82);
const MARK = rgba(UI_COLORS.text1, 0.9);
/** The baseline of the forecast and the bars of the dark season. */
const BASELINE = rgba(UI_COLORS.text1, 0.16);
const DARK_BAR = rgba(UI_COLORS.text1, 0.3);
/** Forecast bars: rounded at the top only. */
const BAR_CORNERS = [1.5, 1.5, 0, 0] as const;
/** A finger: a soft white disc with a fine edge, and the ring its tap leaves. */
const FINGER = rgba(UI_COLORS.text1, 0.3);
const FINGER_EDGE = rgba(UI_COLORS.text1, 0.7);
/** The cameras' field of view. */
const VIEW = rgba(UI_COLORS.text1, 0.08);
/** A title on a story card, drawn as a line (the real cards carry the words). */
const TITLE_LINE = rgba(UI_COLORS.text1, 0.34);

/** Step 3: three of the four clues point to the same story (the second card), one elsewhere. */
const CLUE_TARGETS: readonly number[] = [1, 1, 0, 1];
const cardCounts: number[] = [0, 0, 0];

const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
const craftStyle: SpacecraftStyle = { thrust: 0, arrayLight: 1, time: 0, detail: 'low' };
let asteroids: LitAsteroid[] | null = null;

/** One lit asteroid per picture, made on first use (they need the DOM). */
function asteroidFor(index: number): LitAsteroid {
  if (asteroids === null) asteroids = [new LitAsteroid(), new LitAsteroid(), new LitAsteroid()];
  return asteroids[index] as LitAsteroid;
}

function pixelRatio(): number {
  return typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
}

function background(g: CanvasRenderingContext2D, width: number, height: number): void {
  g.fillStyle = UI_COLORS.space1;
  g.fillRect(0, 0, width, height);
}

/** The four rings as hairlines; the selected one in the blue tint. The far half is fainter. */
function strokeRings(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  near: boolean,
  selected: Orbit | null,
): void {
  g.globalAlpha = near ? 1 : RING_FAR;
  for (const orbit of ORBITS) {
    const rx = RING_FACTORS[orbit] * r;
    const hot = orbit === selected;
    g.lineWidth = hot ? RING_SELECTED_WIDTH : RING_WIDTH;
    g.strokeStyle = hot ? RING_SELECTED : RING_PLAIN;
    traceRingHalf(g, cx, cy, rx, rx * FLAT, near);
    g.stroke();
  }
  g.globalAlpha = 1;
}

function drawCraft(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  rotation: number,
  thrust: number,
): void {
  pose.x = x;
  pose.y = y;
  pose.scale = scale;
  pose.rotation = rotation;
  craftStyle.thrust = thrust;
  drawSpacecraft(g, pose, craftStyle);
}

/** A small blue dot: the mark of what the player has selected. */
function selectionDot(g: CanvasRenderingContext2D, x: number, y: number): void {
  g.fillStyle = UI_COLORS.accentText;
  g.beginPath();
  g.arc(x, y, 2.5, 0, TAU);
  g.fill();
}

/** Step 1: tap an orbit, the spacecraft moves there. */
const pickAnOrbit: Illustration = (g, width, height, time) => {
  background(g, width, height);
  const loop = 5;
  const t = time % loop;
  const buttonsH = clamp(height * 0.2, 28, 34);
  const sceneH = height - buttonsH - 16;
  const r = Math.min((width / 2 - 14) / OUTER_RING, sceneH / (2 * OUTER_RING * FLAT) - 1);
  const cx = width / 2;
  const cy = 6 + sceneH / 2;

  // Timeline of the loop: idle on A, tap B, move, then science on B.
  const tapAt = 1.1;
  const moveFrom = 1.5;
  const moveTo = 2.9;
  const onB = t >= tapAt;
  const selected: Orbit = onB ? 'B' : 'A';
  const move = easeInOutCubic(clamp01((t - moveFrom) / (moveTo - moveFrom)));
  const factor = lerp(RING_FACTORS.A, RING_FACTORS.B, move);
  const angle = 0.5 + time * 0.7;
  const craftX = cx + factor * r * Math.cos(angle);
  const craftY = cy + factor * r * FLAT * Math.sin(angle);
  const behind = Math.sin(angle) < 0;
  const rotation = Math.atan2(FLAT * Math.cos(angle), -Math.sin(angle)) + Math.PI / 2;
  const scale = (r * 0.42) / 24.76;
  const thrust = move > 0 && move < 1 ? 0.5 : 0;

  drawSun(g, 14, cy - r * 1.1, Math.max(4, r * 0.13));
  strokeRings(g, cx, cy, r, false, selected);
  if (behind) drawCraft(g, craftX, craftY, scale * 0.9, rotation, thrust);
  asteroidFor(0).draw(g, cx, cy, r, time * 0.12, Math.PI * 1.1, 1, -0.18, pixelRatio());
  strokeRings(g, cx, cy, r, true, selected);
  if (!behind) {
    if (t > moveTo + 0.2) {
      g.fillStyle = VIEW;
      g.beginPath();
      g.moveTo(craftX, craftY);
      g.lineTo(cx - r * 0.25, cy + r * 0.12);
      g.lineTo(cx + r * 0.25, cy - r * 0.12);
      g.closePath();
      g.fill();
    }
    drawCraft(g, craftX, craftY, scale, rotation, thrust);
  }

  // The four orbit buttons: quiet fills, the selected one lighter with a blue dot.
  const gap = 8;
  const buttonW = Math.min(52, (width - 2 * 16 - 3 * gap) / 4);
  const rowW = 4 * buttonW + 3 * gap;
  const top = height - buttonsH - 6;
  setFont(g, 14, 600, FONTS.body);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let i = 0; i < ORBITS.length; i++) {
    const orbit = ORBITS[i] as Orbit;
    const x = (width - rowW) / 2 + i * (buttonW + gap);
    const on = orbit === selected;
    g.fillStyle = on ? FILL_SELECTED : FILL_BUTTON;
    fillRoundRect(g, x, top, buttonW, buttonsH, 10);
    const middle = x + buttonW / 2;
    if (on) selectionDot(g, middle - 9, top + buttonsH / 2);
    g.fillStyle = on ? UI_COLORS.text1 : UI_COLORS.text2;
    g.fillText(orbit, on ? middle + 3 : middle, top + buttonsH / 2 + 0.5);
  }
  const bX = (width - rowW) / 2 + (buttonW + gap) + buttonW / 2;
  const fingerIn = smoothstep(0.3, tapAt, t) * (1 - smoothstep(moveFrom + 0.3, moveFrom + 0.8, t));
  if (fingerIn > 0.01) {
    const press = t > tapAt - 0.08 && t < tapAt + 0.25;
    const fx = bX + 10;
    const fy = top + buttonsH * 0.62 + (press ? 0 : 3);
    g.globalAlpha = fingerIn;
    g.fillStyle = FINGER;
    g.beginPath();
    g.arc(fx, fy, press ? 8 : 9, 0, TAU);
    g.fill();
    g.lineWidth = 1;
    g.strokeStyle = FINGER_EDGE;
    g.stroke();
    if (t > tapAt && t < tapAt + 0.7) {
      const ring = (t - tapAt) / 0.7;
      g.globalAlpha = (1 - ring) * 0.6 * fingerIn;
      g.beginPath();
      g.arc(fx, top + buttonsH * 0.62, 9 + ring * 10, 0, TAU);
      g.stroke();
    }
    g.globalAlpha = 1;
  }
};

/** Step 2: the season's light changes, and with it what the cameras can map. */
const followTheSunlight: Illustration = (g, width, height, time) => {
  background(g, width, height);
  const season = CONFIG.sunlight.example;
  const blocks = season.length;
  const position = (time * 1.2) % blocks;
  const index = Math.floor(position);
  const next = (index + 1) % blocks;
  const light = lerp(season[index] as number, season[next] as number, position - index);

  // The forecast along the bottom, as on the deck: one fine bar per block on a
  // hairline, and a lighter column behind the current block.
  const stripH = clamp(height * 0.18, 20, 28);
  const stripBottom = height - 12;
  const gap = 3;
  const cellW = (width - 32 - gap * (blocks - 1)) / blocks;
  const barW = Math.max(3, Math.min(8, cellW * 0.5));
  const cursorX = 16 + index * (cellW + gap);
  g.fillStyle = FILL_BUTTON;
  fillRoundRect(g, cursorX - 1, stripBottom - stripH - 5, cellW + 2, stripH + 10, 6);
  g.fillStyle = BASELINE;
  g.fillRect(16, stripBottom, width - 32, 1);
  for (let b = 0; b < blocks; b++) {
    const middle = 16 + b * (cellW + gap) + cellW / 2;
    const sun = season[b] as number;
    const barH = Math.max(2, (stripH - 2) * sun);
    g.fillStyle = sun < CONFIG.sunlight.darkBelow ? DARK_BAR : UI_COLORS.highlight;
    fillRoundRect(g, middle - barW / 2, stripBottom - 1 - barH, barW, barH, BAR_CORNERS);
  }

  // Psyche, lit by the season, with the Sun to its left.
  const sceneH = stripBottom - stripH - 10;
  const cx = width * 0.5;
  const cy = sceneH * 0.55;
  const r = Math.min(sceneH * 0.42, width * 0.2);
  drawSun(g, cx - r * 2.6, cy - r * 0.5, Math.max(4, r * 0.16));
  asteroidFor(1).draw(g, cx, cy, r, time * 0.4, Math.PI * 1.08, light, -0.18, pixelRatio());

  // On the right: the maps gauge this block would get from orbit B.
  const barX = cx + r * 1.7;
  const gaugeW = Math.max(6, r * 0.16);
  const barMax = r * 1.4;
  const barH = barMax * light;
  const bottom = cy + barMax / 2;
  g.fillStyle = TRACK;
  fillRoundRect(g, barX, bottom - barMax, gaugeW, barMax, gaugeW / 2);
  g.fillStyle = GAUGE;
  fillRoundRect(g, barX, bottom - barH, gaugeW, barH, gaugeW / 2);
  drawBadge(g, barX + gaugeW / 2, bottom + 13, 17, 'B', BADGE_PLAIN);
};

/** Step 3: goals pass 80%, their clues go to a story, the best-supported story is picked. */
const readTheClues: Illustration = (g, width, height, time) => {
  background(g, width, height);
  const loop = 6.5;
  const t = time % loop;
  const leftW = width * 0.48;
  const rowH = (height - 24) / GOALS.length;
  const barX = 18;
  const barW = leftW - 32;
  const target = CLUE_TARGETS;
  const cardX = leftW + 6;
  const cardW = width - cardX - 16;
  const cardH = (height - 24 - 2 * 8) / 3;
  const counts = cardCounts;
  counts[0] = 0;
  counts[1] = 0;
  counts[2] = 0;

  // The story cards first: the clues land on top of them.
  const picked = t > 4.8;
  for (let c = 0; c < 3; c++) {
    const y = 12 + c * (cardH + 8);
    const chosen = picked && c === 1;
    g.fillStyle = chosen ? FILL_SELECTED : FILL_BUTTON;
    fillRoundRect(g, cardX, y, cardW, cardH, 10);
    const lineX = chosen ? cardX + 20 : cardX + 12;
    if (chosen) selectionDot(g, cardX + 12, y + 10);
    g.fillStyle = TITLE_LINE;
    fillRoundRect(g, lineX, y + 8.5, cardW * 0.5, 3, 1.5);
  }
  for (let i = 0; i < GOALS.length; i++) {
    const y = 12 + i * rowH + rowH / 2 - 2;
    const level = clamp01((t - 0.3 - i * 0.55) / 1.6) * 0.92;
    g.fillStyle = TRACK;
    fillRoundRect(g, barX, y, barW, 4, 2);
    if (level > 0) {
      g.fillStyle = GAUGE;
      fillRoundRect(g, barX, y, Math.max(4, barW * level), 4, 2);
    }
    g.fillStyle = MARK;
    g.fillRect(barX + barW * 0.8 - 0.5, y - 3, 1, 10);
    // When the gauge passes 80%, its clue drifts to a story card.
    const reached = 0.3 + i * 0.55 + 1.6 * (0.8 / 0.92);
    const fly = clamp01((t - reached) / 0.8);
    if (t >= reached) {
      const card = target[i] as number;
      const toX = cardX + 16 + (counts[card] as number) * 12;
      const toY = 12 + card * (cardH + 8) + cardH - 11;
      const x = lerp(barX + barW * 0.8, toX, easeInOutCubic(fly));
      const yy = lerp(y + 2, toY, easeInOutCubic(fly));
      g.fillStyle = UI_COLORS.highlight;
      g.beginPath();
      g.arc(x, yy, 3.5, 0, TAU);
      g.fill();
      if (fly >= 1) counts[card] = (counts[card] as number) + 1;
    }
  }

  if (picked) {
    drawBadge(g, cardX + cardW - 15, 12 + (cardH + 8) + cardH / 2, 18, '3', BADGE_SELECTED);
  }
};

/** The briefing pictures by the `art` key of the steps in the content. */
export const ILLUSTRATIONS: Readonly<Record<string, Illustration>> = {
  'step-1': pickAnOrbit,
  'step-2': followTheSunlight,
  'step-3': readTheClues,
};
