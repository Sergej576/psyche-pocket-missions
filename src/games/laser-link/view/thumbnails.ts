/**
 * LASER LINK view - the little picture of each file in the download card.
 *
 * Each of the four files gets a tiny drawing that hints at what it was:
 *   0  test data         a television test card
 *   1  the cat video     Taters, an orange tabby, chasing a laser dot
 *   2  engineering data  a chart of spacecraft readings
 *   3  Psyche data       a star field with the asteroid (an artist's concept)
 *
 * While the file downloads, the picture is revealed from the top, row by row,
 * like a slow image loading over a weak connection. Everything is drawn with
 * shapes; there are no image files. The colours are the quiet ones of the theme,
 * toned down a little more, so that the small picture sits calmly in the deck.
 */

import { drawPsyche } from '@/content/art';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { mix, rgba } from '@/engine/color';
import { TAU } from '@/engine/math';
import { LL_COLORS } from './art';

/** Number of rows the picture is revealed in. */
export const THUMB_ROWS = 12;

/** The bars of the test card: the theme's colours, each blended a little into grey. */
const TEST_BARS: readonly string[] = [
  UI_COLORS.text2,
  UI_COLORS.highlight,
  WORLD_COLORS.ion,
  UI_COLORS.good,
  WORLD_COLORS.laser,
  UI_COLORS.bad,
  WORLD_COLORS.solarCellLight,
].map((color) => mix(color, UI_COLORS.surface3, 0.34));
const TEST_RING = rgba(UI_COLORS.space0, 0.8);
const HIDDEN = UI_COLORS.space2;
const HIDDEN_BLOCK = UI_COLORS.surface1;
const SCAN_LINE = rgba(WORLD_COLORS.laser, 0.8);
/** Taters is an orange tabby. */
const TABBY = UI_COLORS.bronze;
const TABBY_DARK = mix(UI_COLORS.bronze, UI_COLORS.space0, 0.4);
const ROOM = mix(WORLD_COLORS.nebulaA, UI_COLORS.surface2, 0.35);
const FLOOR = mix(WORLD_COLORS.nebulaA, UI_COLORS.surface3, 0.6);
const CHART_GRID = rgba(UI_COLORS.text1, 0.1);
const CHART_LINE = WORLD_COLORS.ion;
const CHART_LINE_B = rgba(UI_COLORS.text2, 0.8);
const STAR = WORLD_COLORS.starCool;

/** Star positions as fractions of the picture, fixed so the picture never changes. */
const STARS: readonly (readonly [number, number, number])[] = [
  [0.08, 0.14, 1.1],
  [0.22, 0.62, 0.8],
  [0.31, 0.24, 1.4],
  [0.44, 0.84, 0.9],
  [0.57, 0.1, 0.8],
  [0.66, 0.7, 1.2],
  [0.78, 0.36, 0.9],
  [0.9, 0.84, 1.3],
  [0.94, 0.18, 0.8],
  [0.14, 0.88, 1],
  [0.36, 0.5, 0.7],
  [0.72, 0.92, 0.7],
];

/** Readings of the engineering chart, as heights from 0 to 1. */
const READINGS: readonly number[] = [0.42, 0.55, 0.48, 0.7, 0.64, 0.8, 0.58, 0.66, 0.5, 0.74];
const READINGS_B: readonly number[] = [0.2, 0.26, 0.3, 0.24, 0.36, 0.32, 0.4, 0.34, 0.44, 0.38];
/** The grey ramp under the bars of the test card, from dark to light. */
const GREY_RAMP: readonly string[] = [0, 1, 2, 3, 4, 5].map((step) =>
  mix(UI_COLORS.space0, UI_COLORS.text2, step / 5),
);

/**
 * Draws the picture of file `stage` (0..3) into (0, 0)-(width, height). `revealed`
 * (0..1) is how much of it has arrived; the rest shows as grey blocks.
 */
export function drawThumbnail(
  g: CanvasRenderingContext2D,
  stage: number,
  width: number,
  height: number,
  revealed: number,
): void {
  g.save();
  g.beginPath();
  g.rect(0, 0, width, height);
  g.clip();
  if (stage <= 0) drawTestCard(g, width, height);
  else if (stage === 1) drawCat(g, width, height);
  else if (stage === 2) drawChart(g, width, height);
  else drawStarField(g, width, height);
  coverMissingRows(g, width, height, revealed);
  g.restore();
}

/** Dark blocks over the rows that have not arrived yet, and a fine line at the edge. */
function coverMissingRows(
  g: CanvasRenderingContext2D,
  width: number,
  height: number,
  revealed: number,
): void {
  const shown = revealed >= 1 ? THUMB_ROWS : Math.floor(Math.max(0, revealed) * THUMB_ROWS);
  if (shown >= THUMB_ROWS) return;
  const rowHeight = height / THUMB_ROWS;
  const top = shown * rowHeight;
  g.fillStyle = HIDDEN;
  g.fillRect(0, top, width, height - top);
  // A fixed pattern of slightly lighter blocks, like data that is still scrambled.
  g.fillStyle = HIDDEN_BLOCK;
  const columns = 8;
  const blockWidth = width / columns;
  for (let row = shown; row < THUMB_ROWS; row++) {
    for (let column = 0; column < columns; column++) {
      if ((row * 7 + column * 3) % 5 === 0) {
        g.fillRect(column * blockWidth, row * rowHeight, blockWidth, rowHeight);
      }
    }
  }
  if (shown > 0) {
    g.fillStyle = SCAN_LINE;
    g.fillRect(0, top - 1, width, 1);
  }
}

function drawTestCard(g: CanvasRenderingContext2D, width: number, height: number): void {
  const barHeight = height * 0.66;
  const barWidth = width / TEST_BARS.length;
  for (let i = 0; i < TEST_BARS.length; i++) {
    g.fillStyle = TEST_BARS[i] ?? UI_COLORS.text1;
    g.fillRect(i * barWidth, 0, barWidth + 0.5, barHeight);
  }
  // A grey ramp underneath.
  const steps = 6;
  for (let i = 0; i < steps; i++) {
    g.fillStyle = GREY_RAMP[i] ?? UI_COLORS.space0;
    g.fillRect((i * width) / steps, barHeight, width / steps + 0.5, height - barHeight);
  }
  g.strokeStyle = TEST_RING;
  g.lineWidth = Math.max(1, width * 0.02);
  g.beginPath();
  g.arc(width / 2, height / 2, height * 0.3, 0, TAU);
  g.stroke();
  g.beginPath();
  g.moveTo(width / 2 - height * 0.3, height / 2);
  g.lineTo(width / 2 + height * 0.3, height / 2);
  g.stroke();
}

function drawCat(g: CanvasRenderingContext2D, width: number, height: number): void {
  g.fillStyle = ROOM;
  g.fillRect(0, 0, width, height);
  g.fillStyle = FLOOR;
  g.fillRect(0, height * 0.8, width, height * 0.2);

  const u = Math.min(width / 64, height / 48);
  const bodyX = width * 0.42;
  const bodyY = height * 0.64;
  // Tail, curling up behind the cat.
  g.strokeStyle = TABBY;
  g.lineCap = 'round';
  g.lineWidth = 3.4 * u;
  g.beginPath();
  g.moveTo(bodyX - 11 * u, bodyY);
  g.quadraticCurveTo(bodyX - 22 * u, bodyY - 2 * u, bodyX - 19 * u, bodyY - 15 * u);
  g.stroke();
  // Legs.
  g.fillStyle = TABBY;
  g.fillRect(bodyX - 9 * u, bodyY + 3 * u, 3.2 * u, 9 * u);
  g.fillRect(bodyX + 6 * u, bodyY + 3 * u, 3.2 * u, 9 * u);
  // Body, crouched to pounce.
  g.beginPath();
  g.ellipse(bodyX, bodyY, 13 * u, 7.5 * u, -0.08, 0, TAU);
  g.fill();
  // Head and ears.
  const headX = bodyX + 14 * u;
  const headY = bodyY - 5 * u;
  g.beginPath();
  g.arc(headX, headY, 6.5 * u, 0, TAU);
  g.fill();
  g.beginPath();
  g.moveTo(headX - 5.5 * u, headY - 3 * u);
  g.lineTo(headX - 4 * u, headY - 11 * u);
  g.lineTo(headX - 0.5 * u, headY - 5.5 * u);
  g.moveTo(headX + 1 * u, headY - 5.5 * u);
  g.lineTo(headX + 5 * u, headY - 11 * u);
  g.lineTo(headX + 6 * u, headY - 2.5 * u);
  g.fill();
  // Tabby stripes.
  g.strokeStyle = TABBY_DARK;
  g.lineWidth = 1.6 * u;
  g.beginPath();
  for (let i = -1; i <= 1; i++) {
    g.moveTo(bodyX + i * 5 * u - 1.5 * u, bodyY - 7 * u);
    g.lineTo(bodyX + i * 5 * u + 1 * u, bodyY - 1 * u);
  }
  g.stroke();
  // Eye, looking at the dot.
  g.fillStyle = UI_COLORS.space0;
  g.beginPath();
  g.arc(headX + 2.6 * u, headY - 0.5 * u, 1.2 * u, 0, TAU);
  g.fill();
  // The laser dot on the floor.
  const dotX = width * 0.88;
  const dotY = height * 0.86;
  g.fillStyle = rgba(WORLD_COLORS.laser, 0.28);
  g.beginPath();
  g.arc(dotX, dotY, 3.2 * u, 0, TAU);
  g.fill();
  g.fillStyle = LL_COLORS.laserCore;
  g.beginPath();
  g.arc(dotX, dotY, 1.6 * u, 0, TAU);
  g.fill();
}

function drawChart(g: CanvasRenderingContext2D, width: number, height: number): void {
  g.fillStyle = UI_COLORS.space0;
  g.fillRect(0, 0, width, height);
  g.strokeStyle = CHART_GRID;
  g.lineWidth = 1;
  g.beginPath();
  for (let i = 1; i < 4; i++) {
    const y = (i * height) / 4;
    g.moveTo(0, y);
    g.lineTo(width, y);
  }
  for (let i = 1; i < 6; i++) {
    const x = (i * width) / 6;
    g.moveTo(x, 0);
    g.lineTo(x, height);
  }
  g.stroke();
  plotLine(g, READINGS, width, height, CHART_LINE);
  plotLine(g, READINGS_B, width, height, CHART_LINE_B);
}

function plotLine(
  g: CanvasRenderingContext2D,
  values: readonly number[],
  width: number,
  height: number,
  color: string,
): void {
  g.strokeStyle = color;
  g.lineWidth = Math.max(1.25, height * 0.03);
  g.lineJoin = 'round';
  g.beginPath();
  for (let i = 0; i < values.length; i++) {
    const x = (i / (values.length - 1)) * width;
    const y = height * (1 - (values[i] ?? 0) * 0.9);
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke();
}

function drawStarField(g: CanvasRenderingContext2D, width: number, height: number): void {
  g.fillStyle = UI_COLORS.space0;
  g.fillRect(0, 0, width, height);
  g.fillStyle = STAR;
  for (const [x, y, size] of STARS) {
    g.fillRect(x * width, y * height, size * 1.2, size * 1.2);
  }
  drawPsyche(g, width * 0.62, height * 0.52, Math.min(width, height) * 0.27, { spin: 0.6 });
}
