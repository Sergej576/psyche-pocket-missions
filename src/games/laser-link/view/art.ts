/**
 * LASER LINK view - the drawings of the game: Earth's edge, the ground telescope,
 * the aim marker, the laser pulses and the finger hint.
 *
 * They are small functions shared by three users: the playfield (scene.ts), the
 * briefing pictures (illustrations.ts) and the menu card (../card-art.ts). This
 * file imports no game rules, so the menu card stays small.
 *
 * The look is a quiet instrument view: Earth is seen on its night side (a dark
 * planet under a thin line of air), marks are hairlines, glows are small. Colour
 * carries meaning and nothing else:
 *   amber (target)  the telescope's catch window, its lock trace and the spot to aim for
 *   blue  (aim)     where the player's laser points right now
 *   pink  (laser)   the light itself, on its way (the real beam was near-infrared
 *                   light, which eyes cannot see; the briefing's reality check says so)
 *
 * Every colour comes from the theme (src/content/theme.ts); the few blends are
 * worked out once, when this file is loaded.
 */

import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { mix, rgba } from '@/engine/color';
import { cachedLinearGradient, cachedRadialGradient, type GradientStop } from '@/engine/draw';
import { TAU } from '@/engine/math';
import { drawGlow } from '@/engine/sprites';

/** The colours of the game, blended once from the theme tokens. */
export const LL_COLORS = {
  laser: WORLD_COLORS.laser,
  laserCore: mix(WORLD_COLORS.laser, UI_COLORS.text1, 0.6),
  /** Earth at night: the sea near the edge, and far from it. */
  sea: mix(WORLD_COLORS.earth, UI_COLORS.space0, 0.7),
  seaDeep: mix(WORLD_COLORS.earth, UI_COLORS.space0, 0.93),
  land: mix(WORLD_COLORS.earthLand, UI_COLORS.space0, 0.72),
  air: WORLD_COLORS.radio,
  dome: mix(WORLD_COLORS.bodyPanel, UI_COLORS.space2, 0.34),
  domeLight: mix(WORLD_COLORS.bodyPanel, UI_COLORS.space2, 0.1),
  domeShade: mix(WORLD_COLORS.bodyPanel, UI_COLORS.space2, 0.72),
  building: mix(WORLD_COLORS.boom, UI_COLORS.space2, 0.5),
  keyline: UI_COLORS.space0,
  slit: UI_COLORS.space1,
  /** Guides: the landing line and the crosses of missed pulses. */
  track: UI_COLORS.text1,
  miss: UI_COLORS.text2,
  /** Amber: the telescope's catch window, its lock trace and the spot to aim for. */
  target: UI_COLORS.highlight,
  /** Blue: where the player's laser points. */
  aim: UI_COLORS.accentText,
  cloud: mix(UI_COLORS.text2, UI_COLORS.space2, 0.42),
  cloudShade: mix(UI_COLORS.text3, UI_COLORS.space2, 0.66),
  text: UI_COLORS.text1,
  space: UI_COLORS.space1,
} as const;

/** A stroke width that scales with the picture but never gets thinner than one pixel. */
export function hairline(width: number, unit: number): number {
  return Math.max(width * unit, 1);
}

// ---------------------------------------------------------------------------
// Earth's edge
// ---------------------------------------------------------------------------

/** How far the faint glow of the air reaches below Earth's edge, in units of the layout's `unit`. */
export const AIR_DEPTH = 14;

const AIR_STOPS: readonly GradientStop[] = [
  [0, rgba(WORLD_COLORS.radio, 0.2)],
  [0.35, rgba(WORLD_COLORS.earth, 0.08)],
  [1, rgba(WORLD_COLORS.earth, 0)],
];
const HAZE_STOPS: readonly GradientStop[] = [
  [0, rgba(WORLD_COLORS.radio, 0)],
  [1, rgba(WORLD_COLORS.radio, 0.2)],
];
const SEA_STOPS: readonly GradientStop[] = [
  [0, LL_COLORS.seaDeep],
  [0.62, mix(WORLD_COLORS.earth, UI_COLORS.space0, 0.84)],
  [1, LL_COLORS.sea],
];
const LAND_FILL = rgba(LL_COLORS.land, 0.3);
const CLOUD_FILL = rgba(UI_COLORS.text1, 0.03);
/**
 * Land and cloud are painted as a few nested shapes of low opacity, so that
 * their edges fade out softly instead of ending in a hard outline.
 */
const LAND_STEPS: readonly number[] = [1.16, 1, 0.84];
const CLOUD_STEPS: readonly number[] = [1.2, 1, 0.8];
const RIM = rgba(mix(WORLD_COLORS.radio, UI_COLORS.text1, 0.5), 0.55);
const CITY_LIGHT = rgba(WORLD_COLORS.sun, 0.5);

/**
 * Land and cloud patches near Earth's edge: [x as a fraction of the half width,
 * height above the edge, half width, half height, tilt], sizes in `unit`s.
 * Hand-placed, so Earth looks the same in every session.
 */
const LAND: readonly (readonly [number, number, number, number, number])[] = [
  [-0.66, 30, 54, 12, 0.1],
  [0.16, 50, 100, 20, -0.05],
  [0.88, 24, 44, 10, 0.18],
];
const CLOUDS: readonly (readonly [number, number, number, number, number])[] = [
  [-0.34, 15, 66, 4.5, 0.03],
  [0.42, 22, 84, 5, -0.04],
  [-0.9, 44, 70, 6, 0.08],
  [0.02, 70, 96, 7, 0],
  [0.7, 62, 60, 5, -0.05],
];
/**
 * The lights of a few towns on the land: [x as a fraction of the half width,
 * height above the edge, size], sizes in `unit`s. Small and dim: this is the
 * night side, where telescopes work.
 */
const CITIES: readonly (readonly [number, number, number])[] = [
  [-0.78, 27, 1.1],
  [-0.71, 33, 0.8],
  [-0.62, 25, 1],
  [-0.56, 31, 0.7],
  [-0.03, 44, 0.8],
  [0.06, 52, 1.1],
  [0.13, 41, 0.7],
  [0.22, 47, 1],
  [0.31, 56, 0.8],
  [0.38, 43, 0.7],
  [0.8, 22, 0.8],
  [0.87, 27, 1],
  [0.94, 21, 0.7],
];

/**
 * Paints Earth: the lower edge of a circle at (earthX, earthY) with `radius`,
 * seen on its night side. A dark sea, land that is barely lighter, thin streaks
 * of cloud, the lights of a few towns, a faint haze along the edge and the thin
 * line of the air below it. `halfWidth` is half the width of the picture (it
 * places the patches) and `key` names the cached gradients (one key per picture
 * size).
 *
 * The picture stays dark on purpose: in the game the top of it lies under the
 * frosted glass of the HUD, which needs a calm, dim backdrop.
 */
export function paintEarth(
  g: CanvasRenderingContext2D,
  earthX: number,
  earthY: number,
  radius: number,
  halfWidth: number,
  unit: number,
  key: string,
): void {
  const edge = earthY + radius;
  // The faint glow of the air below the edge.
  const airDepth = AIR_DEPTH * unit;
  g.beginPath();
  g.arc(earthX, earthY, radius + airDepth, 0, TAU);
  g.fillStyle = cachedRadialGradient(
    g,
    `${key}-air`,
    earthX,
    earthY,
    radius,
    earthX,
    earthY,
    radius + airDepth,
    AIR_STOPS,
  );
  g.fill();

  // The sea at night: nearly black far from the edge, a deep blue close to it.
  g.save();
  g.beginPath();
  g.arc(earthX, earthY, radius, 0, TAU);
  g.fillStyle = cachedLinearGradient(g, `${key}-sea`, 0, edge - 110 * unit, 0, edge, SEA_STOPS);
  g.fill();
  g.clip();

  g.fillStyle = LAND_FILL;
  for (let step = 0; step < LAND_STEPS.length; step++) {
    const grow = LAND_STEPS[step] as number;
    for (let i = 0; i < LAND.length; i++) {
      fillEarthPatch(g, LAND[i], earthX, earthY, radius, halfWidth, unit, grow);
    }
  }
  g.fillStyle = CLOUD_FILL;
  for (let step = 0; step < CLOUD_STEPS.length; step++) {
    const grow = CLOUD_STEPS[step] as number;
    for (let i = 0; i < CLOUDS.length; i++) {
      fillEarthPatch(g, CLOUDS[i], earthX, earthY, radius, halfWidth, unit, grow);
    }
  }
  g.fillStyle = CITY_LIGHT;
  for (let i = 0; i < CITIES.length; i++) {
    const city = CITIES[i];
    if (city === undefined) continue;
    const x = earthX + city[0] * halfWidth;
    const size = Math.max(1, city[2] * unit);
    g.fillRect(
      x - size / 2,
      edgeAt(earthX, earthY, radius, x) - city[1] * unit - size / 2,
      size,
      size,
    );
  }

  // Haze: the air seen edge-on makes the last few pixels of the planet paler.
  g.beginPath();
  g.arc(earthX, earthY, radius, 0, TAU);
  g.fillStyle = cachedRadialGradient(
    g,
    `${key}-haze`,
    earthX,
    earthY,
    radius - 12 * unit,
    earthX,
    earthY,
    radius,
    HAZE_STOPS,
  );
  g.fill();
  g.restore();

  // The edge itself: one thin, soft line.
  g.beginPath();
  g.arc(earthX, earthY, radius, 0, TAU);
  g.strokeStyle = RIM;
  g.lineWidth = hairline(1, unit);
  g.stroke();
}

/** Screen y of Earth's edge at screen x. */
function edgeAt(earthX: number, earthY: number, radius: number, x: number): number {
  const dx = x - earthX;
  return earthY + Math.sqrt(Math.max(0, radius * radius - dx * dx));
}

/** Fills one land or cloud patch, its size multiplied by `grow`. */
function fillEarthPatch(
  g: CanvasRenderingContext2D,
  patch: readonly [number, number, number, number, number] | undefined,
  earthX: number,
  earthY: number,
  radius: number,
  halfWidth: number,
  unit: number,
  grow: number,
): void {
  if (patch === undefined) return;
  const x = earthX + patch[0] * halfWidth;
  const edge = edgeAt(earthX, earthY, radius, x);
  g.beginPath();
  g.ellipse(
    x,
    edge - patch[1] * unit,
    patch[2] * unit * grow,
    patch[3] * unit * grow,
    patch[4],
    0,
    TAU,
  );
  g.fill();
}

// ---------------------------------------------------------------------------
// The ground telescope
// ---------------------------------------------------------------------------

/** How the telescope dome is drawn in one frame. Keep one object and change its fields. */
export interface DomeLook {
  /** Half the width of the dome: exactly the half-width of the catch window. */
  halfWidth: number;
  /** Height of the dome below the building. */
  height: number;
  /** Height of the building between Earth's edge and the dome. */
  base: number;
  unit: number;
  /** 0..1: how brightly the open slit glows (light is arriving). */
  glow: number;
  /** 0..1: the lock level, traced along the dome's outline from both sides. */
  lock: number;
  /** Thicker outlines for the high-contrast setting. */
  highContrast: boolean;
}

/** How far outside the dome its target ring runs, in `unit`s. */
const RING_PAD = 3.5;
const RING_REST = rgba(LL_COLORS.target, 0.32);
const RING_REST_STRONG = rgba(LL_COLORS.target, 0.6);

/**
 * Draws the ground telescope standing on Earth's edge at (x, y), tilted by `angle`
 * so that it stands upright on the curve. The dome hangs below the edge because
 * the screen looks at Earth from space: the telescope points down at the spacecraft.
 *
 * Around the dome runs its target ring, a hairline in amber. The lock level is
 * traced over it, brighter, from both ends towards the middle.
 */
export function drawDome(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  look: DomeLook,
): void {
  const rx = look.halfWidth;
  const ry = look.height;
  const base = look.base;
  const u = look.unit;
  g.save();
  g.translate(x, y);
  if (angle !== 0) g.rotate(angle);

  // The building, slightly narrower than the dome.
  g.fillStyle = LL_COLORS.building;
  g.fillRect(-rx * 0.84, -3 * u, rx * 1.68, base + 3 * u);

  // The dome: the lower half of an ellipse.
  g.beginPath();
  g.ellipse(0, base, rx, ry, 0, 0, Math.PI);
  g.closePath();
  g.fillStyle = cachedRadialGradient(
    g,
    'll-dome',
    -rx * 0.35,
    base + ry * 0.15,
    0,
    -rx * 0.2,
    base,
    rx * 1.15,
    DOME_STOPS,
  );
  g.fill();

  // The open slit down the middle of the dome, glowing when light comes in.
  const slit = Math.max(2 * u, rx * 0.16);
  g.save();
  g.clip();
  g.fillStyle = look.glow > 0.02 ? mixSlit(look.glow) : LL_COLORS.slit;
  g.fillRect(-slit / 2, base, slit, ry + 1);
  g.restore();

  g.beginPath();
  g.ellipse(0, base, rx, ry, 0, 0, Math.PI);
  g.closePath();
  g.lineJoin = 'round';
  g.strokeStyle = LL_COLORS.keyline;
  g.lineWidth = hairline(look.highContrast ? 2 : 1, u);
  g.stroke();

  // The target ring: always there, faint ...
  const pad = RING_PAD * u;
  g.lineCap = 'round';
  g.strokeStyle = look.highContrast ? RING_REST_STRONG : RING_REST;
  g.lineWidth = hairline(look.highContrast ? 1.6 : 1, u);
  g.beginPath();
  g.ellipse(0, base, rx + pad, ry + pad, 0, 0, Math.PI);
  g.stroke();
  // ... and the lock level, a brighter line that grows along it from both ends.
  if (look.lock > 0.01) {
    const reach = (Math.PI / 2) * Math.min(1, look.lock);
    g.strokeStyle = LL_COLORS.target;
    g.lineWidth = hairline(look.highContrast ? 2.6 : 1.5, u);
    g.beginPath();
    g.ellipse(0, base, rx + pad, ry + pad, 0, Math.PI - reach, Math.PI);
    g.stroke();
    g.beginPath();
    g.ellipse(0, base, rx + pad, ry + pad, 0, 0, reach);
    g.stroke();
  }

  if (look.glow > 0.02) {
    drawGlow(g, 0, base + ry * 0.8, ry * 0.7 + 6 * u, LL_COLORS.laser, look.glow * 0.4, true);
  }
  g.restore();
}

const DOME_STOPS: readonly GradientStop[] = [
  [0, LL_COLORS.domeLight],
  [0.45, LL_COLORS.dome],
  [1, LL_COLORS.domeShade],
];

/** Slit colours from dark to laser-bright in 8 steps, so a glow creates no new strings. */
const SLIT_RAMP: readonly string[] = [0, 1, 2, 3, 4, 5, 6, 7].map((step) =>
  mix(LL_COLORS.slit, LL_COLORS.laserCore, (step / 7) * 0.85),
);

function mixSlit(glow: number): string {
  const index = Math.min(SLIT_RAMP.length - 1, Math.max(0, Math.round(glow * 7)));
  return SLIT_RAMP[index] ?? LL_COLORS.slit;
}

/**
 * The outline of the dome where the telescope WILL be when the light arrives (the
 * "ghost" lead marker of the first pass and of relaxed mode): a dashed hairline
 * in amber, drawn solid while the aim sits inside it.
 */
export function drawDomeGhost(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  look: DomeLook,
  alpha: number,
  solid: boolean,
): void {
  const rx = look.halfWidth;
  const u = look.unit;
  g.save();
  g.translate(x, y);
  if (angle !== 0) g.rotate(angle);
  g.globalAlpha *= alpha;
  if (!solid) g.setLineDash(GHOST_DASH);
  g.lineDashOffset = 0;
  g.lineCap = 'butt';
  g.lineJoin = 'round';
  g.lineWidth = hairline(look.highContrast ? 2.2 : 1.25, u);
  g.strokeStyle = LL_COLORS.target;
  g.beginPath();
  g.ellipse(0, look.base, rx, look.height, 0, 0, Math.PI);
  g.closePath();
  g.stroke();
  g.restore();
}

const GHOST_DASH: number[] = [3, 3];

/**
 * The edges of the catch window: two small ticks at the landing line, `halfWidth`
 * to each side of x. A pulse landing between them is received.
 */
export function drawCatchTicks(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  halfWidth: number,
  unit: number,
  color: string,
  lineWidth: number,
): void {
  const h = 4 * unit;
  g.strokeStyle = color;
  g.lineWidth = lineWidth;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(x - halfWidth, y - h);
  g.lineTo(x - halfWidth, y + h);
  g.moveTo(x + halfWidth, y - h);
  g.lineTo(x + halfWidth, y + h);
  g.stroke();
}

// ---------------------------------------------------------------------------
// Aim marker, pulses, hints
// ---------------------------------------------------------------------------

const RETICLE_KEYLINE = rgba(LL_COLORS.keyline, 0.6);

/**
 * The aim marker: a thin blue ring with four ticks where the next pulse will
 * land. `grabbed` makes it a little larger while a finger is steering.
 */
export function drawReticle(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  unit: number,
  grabbed: boolean,
  highContrast: boolean,
): void {
  const r = (grabbed ? 9 : 7.5) * unit;
  const tick = 4 * unit;
  const gap = 1.5 * unit;
  const width = hairline(highContrast ? 2.4 : 1.4, unit);
  g.lineCap = 'round';
  // A dark keyline first, so the marker stays readable over the dome.
  for (let pass = 0; pass < 2; pass++) {
    g.strokeStyle = pass === 0 ? RETICLE_KEYLINE : LL_COLORS.aim;
    g.lineWidth = pass === 0 ? width + 2 * unit : width;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.moveTo(x - r - tick, y);
    g.lineTo(x - r + gap, y);
    g.moveTo(x + r - gap, y);
    g.lineTo(x + r + tick, y);
    g.moveTo(x, y + r - gap);
    g.lineTo(x, y + r + tick);
    g.moveTo(x, y - r + gap);
    g.lineTo(x, y - r - tick);
    g.stroke();
  }
  g.fillStyle = LL_COLORS.aim;
  g.beginPath();
  g.arc(x, y, Math.max(1, 1.3 * unit), 0, TAU);
  g.fill();
}

/**
 * One laser pulse: a short bright dash at (x, y) pointing along (dirX, dirY), a
 * unit vector. The caller sets lineCap and decides about the glow.
 */
export function drawPulseDash(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  dirX: number,
  dirY: number,
  length: number,
): void {
  const half = length / 2;
  g.moveTo(x - dirX * half, y - dirY * half);
  g.lineTo(x + dirX * half, y + dirY * half);
}

/**
 * The "drag here" hint: a fingertip sliding left and right with arrows to both
 * sides. `phase` (seconds) drives the slide; pass a constant for a still picture.
 */
export function drawDragHint(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  unit: number,
  phase: number,
  alpha: number,
): void {
  if (!(alpha > 0.01)) return;
  const travel = 32 * unit;
  const offset = Math.sin(phase * 1.8) * travel;
  const r = 11 * unit;
  g.save();
  g.globalAlpha *= alpha;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.lineWidth = hairline(1.25, unit);
  const reach = travel + r + 10 * unit;
  const head = 5 * unit;
  // A faint double arrow for the way to slide ...
  g.strokeStyle = HINT_ARROW;
  g.beginPath();
  g.moveTo(x - reach + head, y - head);
  g.lineTo(x - reach, y);
  g.lineTo(x - reach + head, y + head);
  g.moveTo(x + reach - head, y - head);
  g.lineTo(x + reach, y);
  g.lineTo(x + reach - head, y + head);
  g.moveTo(x - reach, y);
  g.lineTo(x + reach, y);
  g.stroke();
  // ... and the fingertip sliding along it.
  g.fillStyle = HINT_FINGER;
  g.strokeStyle = HINT_EDGE;
  g.beginPath();
  g.arc(x + offset, y, r, 0, TAU);
  g.fill();
  g.stroke();
  g.restore();
}

const HINT_ARROW = rgba(UI_COLORS.text1, 0.32);
const HINT_FINGER = rgba(UI_COLORS.text1, 0.14);
const HINT_EDGE = rgba(UI_COLORS.text1, 0.7);
