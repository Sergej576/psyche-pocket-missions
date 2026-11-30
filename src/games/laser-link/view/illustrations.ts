/**
 * LASER LINK view - the looping pictures of the briefing, one per how-to step
 * (the `art` keys of the content's briefing.steps):
 *
 *   step-1  Lock on            a finger slides, the laser follows it onto the
 *                              telescope, the lock grows and data rises into Earth
 *   step-2  Aim ahead          first the laser follows the telescope and every
 *                              pulse lands behind it (crosses); then it aims at
 *                              the dashed spot ahead and every pulse is caught
 *   step-3  Farther every file four files in turn: the delay grows, the telescope
 *                              shrinks and less data rises
 *
 * Each picture is drawn from the clock alone into (0, 0)-(width, height) and looks
 * right from about 280 x 150 to 320 x 170 CSS px.
 */

import { UI_COLORS } from '@/content/theme';
import { clamp } from '@/engine/math';
import type { Illustration } from '@/logic/api';
import { drawDragHint } from './art';
import {
  createMiniLayout,
  drawMiniBackground,
  drawMiniCraft,
  drawMiniData,
  drawMiniDome,
  drawMiniGhost,
  drawMiniPips,
  drawMiniPulses,
  drawMiniReticle,
  type MiniMotion,
  miniLayout,
  miniReceiver,
  miniX,
} from './mini';

const layout = createMiniLayout();
const motion: MiniMotion = {
  amplitude: 0.5,
  speed: 0.8,
  lightTime: 0.6,
  lead: true,
  halfWidth: 0.16,
};

/** Step 1: drag to steer, stay on the telescope, the lock grows. */
const lockOn: Illustration = (g, width, height, time) => {
  miniLayout(layout, width, height);
  motion.amplitude = 0.5;
  motion.speed = 0.8;
  motion.lightTime = 0.6;
  motion.lead = true;
  motion.halfWidth = 0.16;
  const loop = time % 6;
  drawMiniBackground(g, layout);
  const receiver = miniReceiver(motion, time);
  const lock = clamp((loop - motion.lightTime) / 1.6, 0, 1);
  drawMiniDome(g, layout, receiver, motion.halfWidth, 0.5 + 0.5 * lock, lock);
  drawMiniData(g, layout, receiver, time, lock);
  drawMiniCraft(g, layout);
  drawMiniPulses(g, layout, motion, time);
  drawMiniReticle(g, layout, motion, time);
  // The finger, sliding with the aim.
  const aimNow = miniReceiver(motion, time + motion.lightTime);
  const fingerY = layout.pose.y - 3.67 * layout.pose.scale - 16 * layout.unit;
  drawFinger(g, miniX(layout, aimNow * 0.6), fingerY, layout.unit);
};

/** Step 2: follow and miss, then lead and hit. */
const aimAhead: Illustration = (g, width, height, time) => {
  miniLayout(layout, width, height);
  motion.amplitude = 0.6;
  motion.speed = 1.15;
  motion.lightTime = 0.8;
  motion.halfWidth = 0.12;
  const loop = time % 8;
  motion.lead = loop >= 4;
  drawMiniBackground(g, layout);
  const receiver = miniReceiver(motion, time);
  if (motion.lead) {
    drawMiniGhost(g, layout, miniReceiver(motion, time + motion.lightTime), motion.halfWidth, 0.85);
  }
  // Pulses fired before the switch still follow the old way of aiming.
  const settled = motion.lead ? clamp((loop - 4 - motion.lightTime) / 0.3, 0, 1) : 0;
  drawMiniDome(
    g,
    layout,
    receiver,
    motion.halfWidth,
    settled,
    settled * clamp((loop - 4.7) / 1.5, 0, 1),
  );
  drawMiniData(g, layout, receiver, time, settled);
  drawMiniCraft(g, layout);
  drawMiniPulses(g, layout, motion, time);
  drawMiniReticle(g, layout, motion, time);
  drawVerdict(g, layout.unit, height, motion.lead);
};

/** Step 3: four files, each farther away. */
const fartherEveryFile: Illustration = (g, width, height, time) => {
  miniLayout(layout, width, height);
  const file = Math.floor((time % 10) / 2.5);
  motion.amplitude = 0.42;
  motion.speed = 0.7;
  motion.lightTime = LIGHT_TIMES[file] ?? 0.5;
  motion.halfWidth = HALF_WIDTHS[file] ?? 0.16;
  motion.lead = true;
  drawMiniBackground(g, layout);
  const receiver = miniReceiver(motion, time);
  drawMiniDome(g, layout, receiver, motion.halfWidth, 0.7, 1);
  drawMiniData(g, layout, receiver, time, 1 - file * 0.25);
  drawMiniCraft(g, layout);
  drawMiniPulses(g, layout, motion, time);
  drawMiniPips(g, 14 * layout.unit, height - 14 * layout.unit, 4, file + 1, layout.unit);
};

/** Light-times and catch windows of the four files in the picture (shorter than in the game). */
const LIGHT_TIMES: readonly number[] = [0.45, 0.7, 1, 1.35];
const HALF_WIDTHS: readonly number[] = [0.2, 0.16, 0.13, 0.1];

/** A fingertip with arrows to both sides. */
function drawFinger(g: CanvasRenderingContext2D, x: number, y: number, unit: number): void {
  drawDragHint(g, x, y, unit * 0.8, 0, 1);
}

/**
 * A small badge in the bottom-left corner: a cross while the pulses land behind
 * the telescope, a tick once they are caught. Shapes, not colour, carry the meaning.
 */
function drawVerdict(
  g: CanvasRenderingContext2D,
  unit: number,
  height: number,
  good: boolean,
): void {
  const r = 8.5 * unit;
  const x = 17 * unit;
  const y = height - 17 * unit;
  g.fillStyle = good ? UI_COLORS.good : UI_COLORS.bad;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = UI_COLORS.textOnLight;
  g.lineWidth = Math.max(1.5, 1.8 * unit);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.beginPath();
  if (good) {
    g.moveTo(x - r * 0.45, y + r * 0.02);
    g.lineTo(x - r * 0.1, y + r * 0.38);
    g.lineTo(x + r * 0.5, y - r * 0.35);
  } else {
    g.moveTo(x - r * 0.38, y - r * 0.38);
    g.lineTo(x + r * 0.38, y + r * 0.38);
    g.moveTo(x + r * 0.38, y - r * 0.38);
    g.lineTo(x - r * 0.38, y + r * 0.38);
  }
  g.stroke();
}

/** The briefing pictures by art key (see briefing.steps in the content). */
export const ILLUSTRATIONS: Readonly<Record<string, Illustration>> = {
  'step-1': lockOn,
  'step-2': aimAhead,
  'step-3': fartherEveryFile,
};
