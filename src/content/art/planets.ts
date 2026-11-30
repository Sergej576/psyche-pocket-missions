/**
 * The Sun, Earth and Mars: simple, handsome discs for the journey maps.
 *
 * Earth and Mars are balls that really turn: their continents and markings are
 * patches on a sphere (see globe.ts), so they slide across the disc as `spin`
 * grows. On top come a darker edge, a soft day/night line and a thin lit rim.
 *
 * Every body draws less as it gets smaller and ends up as a plain shaded dot at
 * a radius of a few pixels, where details would only flicker.
 *
 * The geography is stylised: the continents sit roughly where they belong, but
 * these are icons of planets, not maps.
 */

import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { mix, rgba } from '@/engine/color';
import { cachedLinearGradient, cachedRadialGradient, type GradientStop } from '@/engine/draw';
import { TAU } from '@/engine/math';
import { drawGlow } from '@/engine/sprites';
import {
  createGlobeView,
  fillNightSide,
  type GlobeView,
  makePatch,
  type NightStops,
  nightStops,
  type Patch,
  setGlobeView,
  tracePatch,
} from './globe';

// ---------------------------------------------------------------------------
// Public option types
// ---------------------------------------------------------------------------

/** Options for drawEarth(). Every field may be left out. */
export interface EarthOptions {
  /**
   * Radians. The direction the sunlight comes FROM, in canvas angles (0 = from
   * the right, PI/2 = from below). Default: upper left.
   */
  lightAngle?: number;
  /** Radians. Rotation about the planet's axis; 2 PI is one day. Default 0 (the Americas). */
  spin?: number;
}

/** Options for drawMars(). Every field may be left out. */
export interface MarsOptions {
  /** Radians. The direction the sunlight comes FROM (see EarthOptions). Default: upper left. */
  lightAngle?: number;
  /** Radians. Rotation about the planet's axis; 2 PI is one day. Default 0. */
  spin?: number;
  /**
   * How much of the disc is in shadow: 0 = fully lit disc, 0.5 = half lit,
   * 1 = thin crescent. Default 0.25.
   */
  phase?: number;
}

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

const DEFAULT_LIGHT_ANGLE = -0.75 * Math.PI;
/** Below this radius a planet is drawn as a shaded dot without surface features. */
const DOT_BELOW_RADIUS = 9;

/** One scratch view, refilled by whichever planet is being drawn. */
const view: GlobeView = createGlobeView();

/** A ball looks round because it gets darker towards its edge. */
const LIMB_DARKENING: readonly GradientStop[] = [
  [0, rgba(UI_COLORS.space0, 0)],
  [0.55, rgba(UI_COLORS.space0, 0.08)],
  [1, rgba(UI_COLORS.space0, 0.42)],
];

function fillPatches(
  g: CanvasRenderingContext2D,
  patches: readonly Patch[],
  radius: number,
  color: string,
): void {
  g.beginPath();
  let any = false;
  for (let i = 0; i < patches.length; i++) {
    if (tracePatch(g, patches[i] as Patch, view, radius)) any = true;
  }
  if (!any) return;
  g.fillStyle = color;
  g.fill();
}

/**
 * Paints the shading of a planet. The context must be clipped to the disc, with
 * the origin at its centre. Leaves the context in "light space".
 */
function shadePlanet(
  g: CanvasRenderingContext2D,
  radius: number,
  lightAngle: number,
  elevation: number,
  nightKey: string,
  night: NightStops,
  rimKey: string,
  rimStops: readonly GradientStop[],
): void {
  g.rotate(lightAngle);
  g.scale(radius, radius);
  g.fillStyle = cachedRadialGradient(g, 'art-planet-limb', 0, 0, 0.5, 0, 0, 1.02, LIMB_DARKENING);
  g.fillRect(-1.1, -1.1, 2.2, 2.2);
  fillNightSide(g, nightKey, elevation, 0.22, night);
  // A thin bright rim on the sunlit edge: the atmosphere catching the light.
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.strokeStyle = cachedLinearGradient(g, rimKey, 1, 0, -0.1, 0, rimStops);
  g.lineWidth = Math.min(0.3, Math.max(0.07, 2.4 / radius));
  g.stroke();
}

// ---------------------------------------------------------------------------
// Sun
// ---------------------------------------------------------------------------

const SUN_STOPS: readonly GradientStop[] = [
  [0, WORLD_COLORS.sunCore],
  [0.55, mix(WORLD_COLORS.sunCore, WORLD_COLORS.sun, 0.55)],
  [0.9, WORLD_COLORS.sun],
  [1, mix(WORLD_COLORS.sun, WORLD_COLORS.sunEdge, 0.5)],
];
const SUN_CORONA_INNER = WORLD_COLORS.sun;
const SUN_CORONA_OUTER = mix(WORLD_COLORS.sun, WORLD_COLORS.sunEdge, 0.7);

/**
 * Draws the Sun: a bright disc of `radius` CSS px inside a soft corona that
 * reaches out to about three radii. Pass game time in seconds as
 * `time` to let the corona breathe slowly; leave it out for a still picture.
 */
export function drawSun(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  time = 0,
): void {
  if (!(radius > 0) || !Number.isFinite(radius)) return;
  const breath = Math.sin(time * 0.9) * 0.5 + Math.sin(time * 0.37 + 1.3) * 0.5;
  // Tiny suns get a relatively larger glow so they still read as a light source.
  const reach = radius < 12 ? 3.4 : 2.6;
  // A quiet corona: the Sun is a light source, not an effect.
  drawGlow(g, x, y, radius * reach * (1 + 0.03 * breath), SUN_CORONA_OUTER, 0.26);
  drawGlow(g, x, y, radius * 1.8 * (1 - 0.02 * breath), SUN_CORONA_INNER, 0.5);

  g.save();
  g.translate(x, y);
  g.scale(radius, radius);
  g.beginPath();
  g.arc(0, 0, 1, 0, TAU);
  g.fillStyle = cachedRadialGradient(g, 'art-sun-disc', 0, 0, 0, 0, 0, 1, SUN_STOPS);
  g.fill();
  g.restore();
}

// ---------------------------------------------------------------------------
// Earth
// ---------------------------------------------------------------------------

/** The north pole leans towards the viewer and a little to the right. */
const EARTH_INCLINATION = 0.3;
const EARTH_LEAN = 0.3;
/** How far the Sun stands in front of the screen: about three quarters of the disc lit. */
const EARTH_LIGHT_ELEVATION = 0.62;

const EARTH_LAND: readonly Patch[] = [
  // North America, Mexico and Central America
  makePatch(-102, 50, 0.44, { stretch: 1.2, turn: -10, wobble: [0.18, 60, 0.12, 200] }),
  makePatch(-99, 22, 0.16, { stretch: 0.75, turn: 30 }),
  // South America
  makePatch(-60, -9, 0.3, { stretch: 0.85, wobble: [0.15, 250, 0.1, 100] }),
  makePatch(-67, -37, 0.15, { stretch: 0.6 }),
  // Africa
  makePatch(18, 9, 0.36, { wobble: [0.18, 20, 0.1, 140] }),
  makePatch(24, -20, 0.22, { stretch: 0.9 }),
  // Europe and Asia
  makePatch(18, 52, 0.2, { stretch: 1.6, wobble: [0.15, 100] }),
  makePatch(90, 52, 0.48, { stretch: 1.4, wobble: [0.14, 30, 0.1, 220] }),
  makePatch(78, 21, 0.15, { stretch: 0.8 }),
  makePatch(104, 17, 0.14, { stretch: 0.9, wobble: [0.2, 60] }),
  // Australia
  makePatch(134, -25, 0.2, { stretch: 1.3, wobble: [0.15, 200] }),
];
/** Deserts and dry land, painted over the green. */
const EARTH_DRY: readonly Patch[] = [
  makePatch(8, 22, 0.16, { stretch: 2.2 }),
  makePatch(46, 23, 0.11, {}),
  makePatch(84, 42, 0.13, { stretch: 2.2 }),
  makePatch(133, -25, 0.12, { stretch: 1.3 }),
  makePatch(-110, 35, 0.1, { stretch: 1.2 }),
  makePatch(-68, -28, 0.06, { stretch: 0.5 }),
];
const EARTH_ICE: readonly Patch[] = [
  makePatch(0, 90, 0.2, { wobble: [0.12, 40] }),
  makePatch(0, -90, 0.33, { wobble: [0.08, 200] }),
  makePatch(-42, 73, 0.15, { stretch: 1.2 }),
];
/**
 * Cloud wisps: [longitude, latitude, thickness, stretch, turn, lopsidedness phase].
 * The last number shifts the three-lobed wobble that keeps a wisp from being a plain oval.
 */
const EARTH_CLOUD_SPECS: readonly (readonly [number, number, number, number, number, number])[] = [
  [-125, 38, 0.075, 4, 15, 40],
  [-104, 44, 0.05, 3.2, 22, 200],
  [-58, 31, 0.06, 4.5, -10, 120],
  [-30, -30, 0.075, 4, 12, 300],
  [-12, -37, 0.045, 3.5, 20, 80],
  [-96, -4, 0.05, 5, 5, 10],
  [-150, -35, 0.07, 4.5, -8, 250],
  [-80, 60, 0.06, 4, 10, 170],
  [32, 36, 0.06, 4, 8, 330],
  [60, -35, 0.075, 4.5, -12, 60],
  [110, 0, 0.05, 5, 6, 220],
  [150, 30, 0.07, 4, -10, 140],
  [100, -50, 0.07, 5, 5, 20],
  [176, -15, 0.06, 4, 12, 280],
  [-10, 10, 0.05, 4.5, -6, 100],
  [0, -55, 0.07, 5, 8, 190],
];
const EARTH_CLOUDS: readonly Patch[] = EARTH_CLOUD_SPECS.map(
  ([longitude, latitude, thickness, stretch, turn, phase]) =>
    makePatch(longitude, latitude, thickness, {
      stretch,
      turn,
      points: 16,
      wobble: [0.12, phase * 2, 0.3, phase],
    }),
);

const EARTH_OCEAN = WORLD_COLORS.earth;
const EARTH_LAND_COLOR = WORLD_COLORS.earthLand;
const EARTH_DRY_COLOR = mix(WORLD_COLORS.earthLand, WORLD_COLORS.psycheMetal, 0.62);
const EARTH_ICE_COLOR = WORLD_COLORS.dish;
const EARTH_CLOUD_COLOR = rgba(UI_COLORS.text1, 0.82);
const EARTH_NIGHT = nightStops(mix(WORLD_COLORS.earth, UI_COLORS.space0, 0.86), 0.88);
const EARTH_RIM: readonly GradientStop[] = [
  [0, rgba(WORLD_COLORS.starCool, 0.85)],
  [0.5, rgba(WORLD_COLORS.starCool, 0.3)],
  [1, rgba(WORLD_COLORS.starCool, 0)],
];
const DEFAULT_EARTH: EarthOptions = {};

/**
 * Draws Earth as a disc of `radius` CSS px centred on (x, y): blue oceans, green
 * and tan land, white ice and cloud wisps, with a soft blue glow of atmosphere.
 * Below a radius of 9 px it becomes a plain blue, shaded dot.
 */
export function drawEarth(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  options: EarthOptions = DEFAULT_EARTH,
): void {
  if (!(radius > 0) || !Number.isFinite(radius)) return;
  const lightAngle = options.lightAngle ?? DEFAULT_LIGHT_ANGLE;
  // The glow of the atmosphere: mostly hidden by the disc, a thin halo outside it.
  drawGlow(g, x, y, radius * 1.36, WORLD_COLORS.earth, 0.36);

  g.save();
  g.translate(x, y);
  g.beginPath();
  g.arc(0, 0, radius, 0, TAU);
  g.fillStyle = EARTH_OCEAN;
  g.fill();
  g.clip();

  if (radius >= DOT_BELOW_RADIUS) {
    g.rotate(EARTH_LEAN);
    setGlobeView(view, options.spin ?? 0, EARTH_INCLINATION, 1, 1, 1);
    fillPatches(g, EARTH_LAND, radius, EARTH_LAND_COLOR);
    if (radius >= 22) fillPatches(g, EARTH_DRY, radius, EARTH_DRY_COLOR);
    fillPatches(g, EARTH_ICE, radius, EARTH_ICE_COLOR);
    if (radius >= 14) fillPatches(g, EARTH_CLOUDS, radius, EARTH_CLOUD_COLOR);
    g.rotate(-EARTH_LEAN);
  }
  shadePlanet(
    g,
    radius,
    lightAngle,
    EARTH_LIGHT_ELEVATION,
    'art-earth-night',
    EARTH_NIGHT,
    'art-earth-rim',
    EARTH_RIM,
  );
  g.restore();
}

// ---------------------------------------------------------------------------
// Mars
// ---------------------------------------------------------------------------

const MARS_INCLINATION = 0.36;
const MARS_LEAN = -0.26;
const DEFAULT_MARS_PHASE = 0.25;
/** At phase 1 the lit crescent is this fraction of the radius wide at its thickest. */
const MARS_THINNEST_CRESCENT = 0.2;

/** Paler, dusty highlands. */
const MARS_LIGHT: readonly Patch[] = [
  makePatch(-110, 6, 0.42, { stretch: 1.2, wobble: [0.18, 80, 0.1, 300] }),
  makePatch(24, 22, 0.3, { stretch: 1.3, wobble: [0.2, 200, 0.1, 40] }),
  makePatch(68, -43, 0.19, { stretch: 1.3, wobble: [0.12, 10] }),
  makePatch(160, 20, 0.3, { stretch: 1.4, wobble: [0.15, 20, 0.1, 250] }),
];
/**
 * The classic dark markings, loosely where telescopes show them: a broken belt
 * south of the equator, a wedge (Syrtis Major) and darker ground in the north.
 */
const MARS_DARK: readonly Patch[] = [
  makePatch(68, 10, 0.2, { stretch: 0.55, turn: -8, wobble: [0.3, 80, 0.15, 200] }),
  makePatch(20, -8, 0.085, { stretch: 4.2, turn: -6, wobble: [0.2, 30] }),
  makePatch(-32, 46, 0.22, { stretch: 1.25, turn: 15, wobble: [0.22, 40, 0.15, 160] }),
  makePatch(-33, 29, 0.1, { stretch: 0.9, wobble: [0.2, 120] }),
  makePatch(-42, -24, 0.17, { stretch: 2.4, turn: 12, wobble: [0.2, 120, 0.12, 20] }),
  makePatch(-88, -27, 0.09, { stretch: 1.6, wobble: [0.2, 300] }),
  makePatch(-152, -32, 0.13, { stretch: 3, turn: 10, wobble: [0.18, 60, 0.1, 190] }),
  makePatch(138, -27, 0.14, { stretch: 3.2, turn: -14, wobble: [0.18, 250, 0.1, 30] }),
  makePatch(102, -18, 0.12, { stretch: 1.8, turn: -30, wobble: [0.2, 140] }),
  makePatch(105, 48, 0.2, { stretch: 1.7, wobble: [0.22, 300, 0.12, 100] }),
  // Valles Marineris: a thin dark scar near the equator.
  makePatch(-66, -11, 0.035, { stretch: 6, turn: 6, points: 12 }),
];
const MARS_ICE: readonly Patch[] = [
  makePatch(0, 90, 0.23, { wobble: [0.1, 40, 0.06, 200] }),
  makePatch(0, -90, 0.12, {}),
];

const MARS_BASE = WORLD_COLORS.mars;
const MARS_LIGHT_COLOR = mix(WORLD_COLORS.mars, WORLD_COLORS.sun, 0.17);
const MARS_DARK_COLOR = mix(WORLD_COLORS.mars, WORLD_COLORS.marsDark, 0.85);
const MARS_ICE_COLOR = mix(WORLD_COLORS.dish, WORLD_COLORS.mars, 0.1);
const MARS_NIGHT = nightStops(mix(WORLD_COLORS.marsDark, UI_COLORS.space0, 0.82), 0.88);
const MARS_RIM_COLOR = mix(WORLD_COLORS.mars, WORLD_COLORS.sunCore, 0.6);
const MARS_RIM: readonly GradientStop[] = [
  [0, rgba(MARS_RIM_COLOR, 0.7)],
  [0.5, rgba(MARS_RIM_COLOR, 0.22)],
  [1, rgba(MARS_RIM_COLOR, 0)],
];
const DEFAULT_MARS: MarsOptions = {};

/**
 * Draws Mars as a disc of `radius` CSS px centred on (x, y): rust-coloured with
 * darker markings, paler highlands and a small polar cap. `options.phase` moves
 * the day/night line from a fully lit disc (0) to a thin crescent (1). Below a
 * radius of 9 px it becomes a plain rust-coloured, shaded dot.
 */
export function drawMars(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  options: MarsOptions = DEFAULT_MARS,
): void {
  if (!(radius > 0) || !Number.isFinite(radius)) return;
  const lightAngle = options.lightAngle ?? DEFAULT_LIGHT_ANGLE;
  const rawPhase = options.phase ?? DEFAULT_MARS_PHASE;
  const phase = rawPhase > 0 ? Math.min(1, rawPhase) : 0;
  // The day/night line moves evenly across the disc: it sits on the far edge at
  // phase 0, in the middle at 0.5 and close to the sunlit edge at 1. `reach` is its
  // position along the light axis (1 = far edge, -1 = sunlit edge), which is the
  // sine of the angle by which the Sun stands in front of the screen.
  const reach = phase <= 0.5 ? 1 - 2 * phase : -(2 * phase - 1) * (1 - MARS_THINNEST_CRESCENT);
  const elevation = Math.asin(reach);

  g.save();
  g.translate(x, y);
  g.beginPath();
  g.arc(0, 0, radius, 0, TAU);
  g.fillStyle = MARS_BASE;
  g.fill();
  g.clip();

  if (radius >= DOT_BELOW_RADIUS) {
    g.rotate(MARS_LEAN);
    setGlobeView(view, options.spin ?? 0, MARS_INCLINATION, 1, 1, 1);
    fillPatches(g, MARS_LIGHT, radius, MARS_LIGHT_COLOR);
    fillPatches(g, MARS_DARK, radius, MARS_DARK_COLOR);
    fillPatches(g, MARS_ICE, radius, MARS_ICE_COLOR);
    g.rotate(-MARS_LEAN);
  }
  shadePlanet(
    g,
    radius,
    lightAngle,
    elevation,
    'art-mars-night',
    MARS_NIGHT,
    'art-mars-rim',
    MARS_RIM,
  );
  g.restore();
}
