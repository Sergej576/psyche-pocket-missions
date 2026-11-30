/**
 * Cruise Control: the picture on its mission card in the main menu.
 *
 * The spacecraft rides its route outwards from the Sun (top left) towards the
 * asteroid and its thin amber ring (top right), one blue thruster burning. The
 * flown part of the route is a fine blue line, the way ahead fine dashes. Under
 * it, the game's power gauge as a slim line: the warm sunlight wash and its amber
 * mark shrink as the craft flies out, and the soft white loads step down to fit.
 * Calm, slow motion; drawn at about 56 to 104 px and 12 frames per second by the
 * menu.
 *
 * This file is loaded with the main menu, so it imports only the shared art and a
 * tiny drawing helper of the game, never the game itself or its rules.
 */

import { drawPsyche, drawSpacecraft, drawSun, type SpacecraftPose } from '@/content/art';
import { UI_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { cachedLinearGradient, fillRoundRect, type GradientStop } from '@/engine/draw';
import { TAU } from '@/engine/math';
import type { Illustration } from '@/logic/api';
import { drawPlume } from './view/paint';

/** Seconds for one trip along the visible stretch of the route. */
const TRIP_SECONDS = 12;
const SKY: readonly GradientStop[] = [
  [0, UI_COLORS.space1],
  [1, UI_COLORS.surface1],
];
const DASH: number[] = [1.5, 2.5];
const NO_DASH: number[] = [];
const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
const CRAFT = { detail: 'low' as const, arrayLight: 1 };
const PSYCHE = { lightAngle: Math.PI * 1.15, detail: 'low' as const };

// Colours, worked out once.
const ROUTE_AHEAD = rgba(UI_COLORS.fill, 0.38);
const TRACK = rgba(UI_COLORS.fill, 0.12);
const SUNLIGHT = rgba(UI_COLORS.highlight, 0.24);
const BASE_LOAD = rgba(UI_COLORS.fill, 0.55);

/** A point of the route (a gentle quadratic curve), t from 0 to 1. */
function routeX(size: number, t: number): number {
  const a = size * 0.06;
  const b = size * 0.42;
  const c = size * 0.84;
  return (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
}

function routeY(size: number, t: number): number {
  const a = size * 0.64;
  const b = size * 0.6;
  const c = size * 0.22;
  return (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
}

/** The menu card picture of Cruise Control. */
export const cardArt: Illustration = (g, width, height, time) => {
  const size = Math.min(width, height);
  g.fillStyle = cachedLinearGradient(g, 'cc-card-sky', 0, 0, 0, height, SKY);
  g.fillRect(0, 0, width, height);

  // Where the craft is: it loops calmly over the middle of the route.
  const loop = (time / TRIP_SECONDS) % 1;
  const along = 0.22 + 0.5 * loop;
  const fade = 1 - 0.55 * loop;

  drawSun(g, size * 0.01, size * 0.03, size * 0.085);

  // The route: the flown part a fine blue line, the rest fine dashes.
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(0.75, size * 0.011);
  g.strokeStyle = ROUTE_AHEAD;
  g.setLineDash(DASH);
  g.beginPath();
  g.moveTo(routeX(size, along), routeY(size, along));
  for (let i = 1; i <= 12; i++) {
    const t = along + ((1 - along) * i) / 12;
    g.lineTo(routeX(size, t), routeY(size, t));
  }
  g.stroke();
  g.setLineDash(NO_DASH);
  g.lineWidth = Math.max(1, size * 0.015);
  g.strokeStyle = UI_COLORS.accentText;
  g.beginPath();
  g.moveTo(routeX(size, 0), routeY(size, 0));
  for (let i = 1; i <= 12; i++) {
    const t = (along * i) / 12;
    g.lineTo(routeX(size, t), routeY(size, t));
  }
  g.stroke();

  // The goal: the asteroid inside a thin amber ring.
  const goalX = routeX(size, 1);
  const goalY = routeY(size, 1);
  drawPsyche(g, goalX, goalY, Math.max(3, size * 0.06), PSYCHE);
  g.strokeStyle = UI_COLORS.highlight;
  g.lineWidth = 1;
  g.beginPath();
  g.arc(goalX, goalY, Math.max(5.5, size * 0.1), 0, TAU);
  g.stroke();

  // The spacecraft, nose along the route, one thruster burning.
  const x = routeX(size, along);
  const y = routeY(size, along);
  const heading = Math.atan2(routeY(size, along + 0.02) - y, routeX(size, along + 0.02) - x);
  pose.x = x;
  pose.y = y;
  pose.scale = size * 0.017;
  pose.rotation = heading + Math.PI / 2;
  const s = pose.scale;
  const cos = Math.cos(pose.rotation);
  const sin = Math.sin(pose.rotation);
  drawPlume(
    g,
    x + (-0.27 * cos - 1.9 * sin) * s,
    y + (-0.27 * sin + 1.9 * cos) * s,
    pose.rotation,
    s * 0.9,
    s * (4 + 0.25 * Math.sin(time * 2.2)),
    0.65,
  );
  CRAFT.arrayLight = 0.35 + 0.65 * fade;
  drawSpacecraft(g, pose, CRAFT);

  // The power gauge: the sunlight shrinks; the engine steps down to fit.
  const barX = size * 0.12;
  const barW = size * 0.76;
  const barH = Math.max(3, size * 0.042);
  const barY = size * 0.86;
  g.fillStyle = TRACK;
  fillRoundRect(g, barX, barY, barW, barH, barH / 2);
  g.fillStyle = SUNLIGHT;
  g.fillRect(barX, barY, barW * fade, barH);
  const engine = fade > 0.7 ? 0.5 : fade > 0.55 ? 0.36 : 0.2;
  const gap = Math.max(0.75, size * 0.008);
  g.fillStyle = BASE_LOAD;
  g.fillRect(barX, barY, barW * 0.06 - gap, barH);
  g.fillStyle = UI_COLORS.fill;
  g.fillRect(barX + barW * 0.06, barY, barW * engine - gap, barH);
  g.fillRect(barX + barW * (0.06 + engine), barY, barW * 0.08, barH);
  g.fillStyle = UI_COLORS.highlight;
  g.fillRect(barX + barW * fade - 0.75, barY - barH * 0.6, 1.5, barH * 2.2);
};
