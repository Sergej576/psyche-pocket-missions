/**
 * Stand-in pictures for the UI gallery: the four card illustrations of the main
 * menu and the ambient background, built from the shared art library.
 *
 * The real card illustrations belong to the games. These only have to look
 * believable in screenshots and move a little, so that the menu can be judged.
 */

import {
  createSpaceBackdrop,
  drawEarth,
  drawMars,
  drawPsyche,
  drawSpacecraft,
  drawSun,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import type { GameId } from '@/content/model';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { TAU } from '@/engine/math';
import type { Illustration } from '@/logic/api';

/** Length of the spacecraft across its solar arrays, in metres (sets the drawing scale). */
const CRAFT_LENGTH_M = 24.76;

/** A few fixed stars per picture, as fractions of the tile: [x, y, radius in px]. */
const STARS: readonly (readonly [number, number, number])[] = [
  [0.12, 0.18, 0.8],
  [0.82, 0.1, 1],
  [0.66, 0.3, 0.6],
  [0.3, 0.42, 0.6],
  [0.9, 0.62, 0.8],
  [0.18, 0.74, 0.7],
  [0.52, 0.9, 0.9],
  [0.74, 0.82, 0.6],
];

const STAR_COLOR = rgba(WORLD_COLORS.starCool, 0.7);
const PATH_COLOR = rgba(UI_COLORS.text2, 0.55);

// Reused on every frame, so that drawing creates no objects.
const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
const craftStyle: SpacecraftStyle = { thrust: 0, time: 0, detail: 'low' };

function drawStars(g: CanvasRenderingContext2D, width: number, height: number): void {
  g.fillStyle = STAR_COLOR;
  for (const [x, y, radius] of STARS) {
    g.beginPath();
    g.arc(x * width, y * height, radius, 0, TAU);
    g.fill();
  }
}

function drawCraft(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  lengthPx: number,
  rotation: number,
  thrust: number,
  time: number,
): void {
  pose.x = x;
  pose.y = y;
  pose.scale = lengthPx / CRAFT_LENGTH_M;
  pose.rotation = rotation;
  craftStyle.thrust = thrust;
  craftStyle.time = time;
  drawSpacecraft(g, pose, craftStyle);
}

function dashed(g: CanvasRenderingContext2D, color: string): void {
  g.strokeStyle = color;
  g.lineWidth = 1;
  g.setLineDash([2, 4]);
}

/** The long cruise: the Sun falling behind, the spacecraft thrusting away from it. */
const cruiseControl: Illustration = (g, width, height, time) => {
  drawStars(g, width, height);
  drawSun(g, width * 0.1, height * 0.92, width * 0.13, time);
  g.save();
  dashed(g, PATH_COLOR);
  g.beginPath();
  g.arc(width * 0.1, height * 0.92, width * 0.74, -0.52 * Math.PI, -0.05 * Math.PI);
  g.stroke();
  g.restore();
  const bob = Math.sin(time * 0.8) * height * 0.012;
  drawCraft(
    g,
    width * 0.6,
    height * 0.4 + bob,
    width * 0.56,
    0.62,
    0.65 + 0.2 * Math.sin(time * 2.3),
    time,
  );
};

/** The Mars flyby: a path that bends around the planet, with the spacecraft moving along it. */
const gravityAssist: Illustration = (g, width, height, time) => {
  drawStars(g, width, height);
  const marsX = width * 0.4;
  const marsY = height * 0.6;
  drawMars(g, marsX, marsY, width * 0.23, { phase: 0.3, spin: time * 0.05 });

  const startX = width * 0.02;
  const startY = height * 0.12;
  const bendX = width * 0.86;
  const bendY = height * 0.26;
  const endX = width * 0.9;
  const endY = height * 0.98;
  g.save();
  dashed(g, PATH_COLOR);
  g.beginPath();
  g.moveTo(startX, startY);
  g.quadraticCurveTo(bendX, bendY, endX, endY);
  g.stroke();
  g.restore();

  // The same curve as a formula, to find the spacecraft's place on it.
  const u = (time / 7) % 1;
  const v = 1 - u;
  const x = v * v * startX + 2 * v * u * bendX + u * u * endX;
  const y = v * v * startY + 2 * v * u * bendY + u * u * endY;
  const heading = Math.atan2(
    2 * v * (bendY - startY) + 2 * u * (endY - bendY),
    2 * v * (bendX - startX) + 2 * u * (endX - bendX),
  );
  drawCraft(g, x, y, width * 0.34, heading + Math.PI / 2, 0, time);
};

/** The laser test: a beam from the spacecraft to a small, distant Earth. */
const laserLink: Illustration = (g, width, height, time) => {
  drawStars(g, width, height);
  const earthX = width * 0.78;
  const earthY = height * 0.22;
  const craftX = width * 0.3;
  const craftY = height * 0.7;
  const wobble = Math.sin(time * 1.4) * width * 0.015;

  g.save();
  g.lineCap = 'round';
  g.strokeStyle = rgba(WORLD_COLORS.laser, 0.28);
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(craftX, craftY);
  g.lineTo(earthX + wobble, earthY + wobble);
  g.stroke();
  g.strokeStyle = WORLD_COLORS.laser;
  g.lineWidth = 1.5;
  g.stroke();
  g.restore();

  drawEarth(g, earthX, earthY, width * 0.13, { spin: time * 0.08 });
  drawCraft(g, craftX, craftY, width * 0.5, -0.5, 0, time);
};

/** The science orbits: asteroid Psyche (an artist's concept) with the spacecraft circling it. */
const orbitOps: Illustration = (g, width, height, time) => {
  drawStars(g, width, height);
  const centerX = width * 0.5;
  const centerY = height * 0.52;
  const orbitWidth = width * 0.44;
  const orbitHeight = height * 0.16;
  const angle = time * 0.7;
  const craftX = centerX + Math.cos(angle) * orbitWidth;
  const craftY = centerY + Math.sin(angle) * orbitHeight;
  const behind = Math.sin(angle) < 0;

  const strokeOrbit = (from: number, to: number): void => {
    g.save();
    g.translate(centerX, centerY);
    g.rotate(-0.35);
    dashed(g, PATH_COLOR);
    g.beginPath();
    g.ellipse(0, 0, orbitWidth, orbitHeight, 0, from, to);
    g.stroke();
    g.restore();
  };
  const strokeCraft = (): void => {
    g.save();
    g.translate(centerX, centerY);
    g.rotate(-0.35);
    g.fillStyle = WORLD_COLORS.bodyFoil;
    g.beginPath();
    g.arc(craftX - centerX, craftY - centerY, 2.2, 0, TAU);
    g.fill();
    g.restore();
  };

  // The far half of the orbit goes behind the asteroid, the near half in front of it.
  strokeOrbit(Math.PI, TAU);
  if (behind) strokeCraft();
  drawPsyche(g, centerX, centerY, width * 0.27, { spin: time * 0.25, detail: 'low' });
  strokeOrbit(0, Math.PI);
  if (!behind) strokeCraft();
};

/** Card illustrations for the main menu, by game. */
export const MOCK_CARD_ART: Readonly<Record<GameId, Illustration>> = {
  'cruise-control': cruiseControl,
  'gravity-assist': gravityAssist,
  'laser-link': laserLink,
  'orbit-ops': orbitOps,
};

const AMBIENT_OPTIONS = { twinkle: true };
/** CSS px per second that the stars drift sideways. */
const AMBIENT_DRIFT = 3;

/** Creates the ambient background of the menu screens: a slowly drifting starry sky. */
export function createMockAmbient(): Illustration {
  const backdrop = createSpaceBackdrop({ seed: 16, tint: 'violet' });
  return (g, width, height, time) => {
    backdrop.draw(g, width, height, time * AMBIENT_DRIFT, 0, time, AMBIENT_OPTIONS);
  };
}
