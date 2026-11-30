/**
 * Orbit Ops: the picture on its mission card in the main menu.
 *
 * Asteroid Psyche inside its four orbit rings (fine hairlines), the mapping orbit
 * B in the blue tint with the spacecraft circling on it, and the season's
 * sunlight slowly sweeping across the asteroid from full light to a thin crescent
 * and back: the whole game in one calm loop. This file loads with the main menu,
 * so it uses only the small shared drawing helpers of the game (never the game
 * itself).
 */

import { drawSpacecraft, drawSun, type SpacecraftPose, type SpacecraftStyle } from '@/content/art';
import { UI_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import type { Illustration } from '@/logic/api';
import { LitAsteroid } from './view/lit-asteroid';
import { RING_FACTORS, RING_FAR, RING_SELECTED, traceRingHalf } from './view/orbit-art';

/** ry / rx of the rings. */
const FLAT = 0.4;
/** Order in which the rings are drawn (outside in) and the one the spacecraft flies. */
const RINGS = ['A', 'B', 'C', 'D'] as const;
const HIGHLIGHT = 'B';
/** The other rings: hairlines, a touch clearer than in the game because the picture is small. */
const RING = rgba(UI_COLORS.text1, 0.22);
/** One sweep of the light from full to a crescent and back, in seconds. */
const SEASON_SECONDS = 14;
/** One trip of the spacecraft around its ring, in seconds. */
const ORBIT_SECONDS = 11;

const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
const style: SpacecraftStyle = { arrayLight: 1, detail: 'low' };
let asteroid: LitAsteroid | null = null;

function strokeRings(
  g: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  near: boolean,
): void {
  g.globalAlpha = near ? 1 : RING_FAR;
  for (const orbit of RINGS) {
    const rx = RING_FACTORS[orbit] * r;
    const hot = orbit === HIGHLIGHT;
    g.lineWidth = hot ? 1.25 : 1;
    g.strokeStyle = hot ? RING_SELECTED : RING;
    traceRingHalf(g, cx, cy, rx, rx * FLAT, near);
    g.stroke();
  }
  g.globalAlpha = 1;
}

export const cardArt: Illustration = (g, width, height, time) => {
  g.fillStyle = UI_COLORS.space1;
  g.fillRect(0, 0, width, height);
  const size = Math.min(width, height);
  const cx = width / 2;
  const cy = height * 0.56;
  // Orbit A runs a little past the edges: the asteroid gets the space.
  const r = size * 0.18;

  // The season: full light, then a crescent, then full light again.
  const light = 0.6 + 0.4 * Math.cos((time / SEASON_SECONDS) * Math.PI * 2);
  drawSun(g, size * 0.12, size * 0.16, size * 0.04);

  const angle = (time / ORBIT_SECONDS) * Math.PI * 2;
  const rx = RING_FACTORS[HIGHLIGHT] * r;
  const x = cx + rx * Math.cos(angle);
  const y = cy + rx * FLAT * Math.sin(angle);
  pose.x = x;
  pose.y = y;
  pose.scale = (size * 0.18) / 24.76;
  pose.rotation = Math.atan2(FLAT * Math.cos(angle), -Math.sin(angle)) + Math.PI / 2;
  const behind = Math.sin(angle) < 0;

  strokeRings(g, cx, cy, r, false);
  if (behind) drawSpacecraft(g, pose, style);
  if (asteroid === null) asteroid = new LitAsteroid();
  const dpr = typeof window === 'undefined' ? 1 : Math.min(2, window.devicePixelRatio || 1);
  asteroid.draw(g, cx, cy, r, time * 0.1, Math.PI * 1.15, light, -0.18, dpr);
  strokeRings(g, cx, cy, r, true);
  if (!behind) drawSpacecraft(g, pose, style);
};
