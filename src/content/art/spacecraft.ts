/**
 * The Psyche spacecraft, seen from above: one drawing shared by all four games,
 * the menus and the Spacecraft Explorer.
 *
 * HOW IT IS BUILT
 *  - The craft is modelled in METRES in its own coordinate system. The origin is
 *    the centre of the body, the solar arrays run along the x axis and the
 *    thrusters sit on the +y side. With rotation 0 the craft therefore flies "up"
 *    the screen and its plume points down.
 *  - A SpacecraftPose says where that model goes on screen: a position, a scale in
 *    CSS pixels per metre and a rotation.
 *  - Shapes that never change are stored as Path2D objects, created once on the
 *    first draw. A frame only fills and strokes them, which is why a draw is cheap.
 *  - There are three levels of detail. Small versions leave out what would turn
 *    into mush (grid lines, tanks, lenses) and keep every line at least about one
 *    pixel wide.
 *
 * PROPORTIONS (public NASA figures): 24.76 m x 7.34 m with the arrays unfolded,
 * a body the size of a small van (about 3.1 m x 2.4 m from above), two
 * cross-shaped wings of five panels each, a 2 m dish and two 2 m booms. The layout
 * of the smaller parts is simplified so that every part can be seen and tapped.
 */

import type { ComponentId, SpacecraftDiagram } from '@/content/model';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { mix, parseColor } from '@/engine/color';
import { clamp, clamp01, smoothstep } from '@/engine/math';
import { drawGlow, makeCanvas } from '@/engine/sprites';
import { addCircle, addTurnedRect } from './shapes';
import {
  BODY_EDGE,
  BODY_HALF_L,
  BODY_HALF_W,
  BOOM_LENGTH,
  BOOM_SIN,
  boomCos,
  boomX,
  boomY,
  DISH_X,
  DISH_Y,
  distanceToPart,
  GRID_COARSE_COLS,
  GRID_COARSE_ROWS,
  HALF_LENGTH,
  HALF_WIDTH,
  MAG_SENSOR_DISTANCES,
  MAG_SENSOR_HALF,
  MAG_SENSOR_TIP,
  PANEL_FRAME,
  PARTS_SMALLEST_FIRST,
  type Part,
  PLUME_LENGTH,
  PLUME_START_Y,
  PLUME_WIDTH,
  partOf,
  SOLAR_PANELS_M,
  type SolarPanelRect,
  SPACECRAFT_SIZE_M,
  SPEC_HEAD_AT,
  SPEC_HEAD_HALF_LENGTH,
  SPEC_HEAD_HALF_WIDTH,
  THRUSTER_EXIT,
  THRUSTER_TOP,
  THRUSTER_XS,
} from './spacecraft-model';
import { getSpacecraftPaths, type SpacecraftPaths } from './spacecraft-paths';

export {
  SOLAR_PANELS_M,
  type SolarPanelRect,
  SPACECRAFT_POINTS_M,
  SPACECRAFT_SIZE_M,
} from './spacecraft-model';

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

/** Where and how large the spacecraft is drawn. */
export interface SpacecraftPose {
  /** Screen position of the centre of the body, in CSS px. */
  x: number;
  y: number;
  /** CSS px per metre. The craft is `24.76 * scale` px across its arrays. */
  scale: number;
  /** Radians, clockwise positive on screen. 0 = flying up the screen. Default 0. */
  rotation?: number;
}

/** Optional looks of one spacecraft draw. Every field may be left out. */
export interface SpacecraftStyle {
  /** Strength of the thruster plume, 0 (off, default) to 1 (full thrust). */
  thrust?: number;
  /** How brightly the solar arrays are lit, 0 (dark) to 1 (full sunlight, default). */
  arrayLight?: number;
  /** Part to outline with a bright line and a soft halo, or null (default) for none. */
  highlight?: ComponentId | null;
  /** With a highlight: draw every other part dimmed. Default false. */
  dimOthers?: boolean;
  /** Seconds. Drives the plume flicker and the slow pulse of the highlight. Default 0. */
  time?: number;
  /**
   * 'auto' (default) simplifies the drawing when the craft is narrower than about
   * 70 px on screen. 'low' always simplifies, 'high' never uses the simplest level.
   */
  detail?: 'auto' | 'low' | 'high';
}

// ---------------------------------------------------------------------------
// Hit-testing, anchors and bounds (plain numbers: usable without a canvas)
// ---------------------------------------------------------------------------

/**
 * In the empty space around the craft a small part may be up to this many pixels
 * farther from the finger than a large one and still win: small parts are hard to
 * hit, large ones can be tapped anywhere else.
 */
const SMALL_PART_BONUS_PX = 6;

function smallPartBonus(part: Part): number {
  return SMALL_PART_BONUS_PX / (1 + part.area / 2);
}

/**
 * Which part of the spacecraft is under the screen point (px, py)?
 *
 * 1. A point that lies ON one or more parts picks the smallest of them (the dish
 *    wins over the body it sits on).
 * 2. Otherwise the nearest part within `slopPx` pixels wins, with a small bonus
 *    for small parts, so thin booms and tiny instruments are finger-friendly.
 *
 * Returns null when nothing is within reach.
 */
export function hitTestSpacecraft(
  px: number,
  py: number,
  pose: SpacecraftPose,
  slopPx = 14,
): ComponentId | null {
  const scale = pose.scale;
  if (!(scale > 0) || !Number.isFinite(scale)) return null;
  const rotation = pose.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  const dx = px - pose.x;
  const dy = py - pose.y;
  // Screen point -> model metres: undo the rotation, then the scale.
  const x = (dx * cos + dy * sin) / scale;
  const y = (-dx * sin + dy * cos) / scale;

  for (const part of PARTS_SMALLEST_FIRST) {
    if (distanceToPart(part, x, y) <= 0) return part.id;
  }

  let best: ComponentId | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const part of PARTS_SMALLEST_FIRST) {
    const distancePx = distanceToPart(part, x, y) * scale;
    if (distancePx > slopPx) continue;
    const score = distancePx - smallPartBonus(part);
    if (score < bestScore) {
      bestScore = score;
      best = part.id;
    }
  }
  return best;
}

/**
 * Turns a point of the model (in metres: origin at the centre of the body, x
 * along the arrays, +y towards the thrusters) into a screen position for a pose.
 * Use it to attach effects to the craft, for example a laser beam that starts at
 * `SPACECRAFT_POINTS_M.laserAperture`.
 */
export function spacecraftToScreen(
  x: number,
  y: number,
  pose: SpacecraftPose,
): { x: number; y: number } {
  const rotation = pose.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  return {
    x: pose.x + (x * cos - y * sin) * pose.scale,
    y: pose.y + (x * sin + y * cos) * pose.scale,
  };
}

/**
 * On-screen point to attach a label or pointer to. It always lies on the part
 * itself. For the solar arrays it is the centre of the right-hand (+x) wing, for
 * a boom instrument its sensor, and for the bus the bare deck beside the tanks.
 */
export function componentAnchor(
  component: ComponentId,
  pose: SpacecraftPose,
): { x: number; y: number } {
  const part = partOf(component);
  return spacecraftToScreen(part.anchorX, part.anchorY, pose);
}

/**
 * Axis-aligned on-screen box around a part, for focus rings. For the solar arrays
 * the box spans both wings.
 */
export function componentBounds(
  component: ComponentId,
  pose: SpacecraftPose,
): { x: number; y: number; width: number; height: number } {
  const part = partOf(component);
  const rotation = pose.rotation ?? 0;
  const cos = Math.cos(rotation);
  const sin = Math.sin(rotation);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  /** Grows the box by a model point, padded by `pad` metres on every side. */
  const include = (mx: number, my: number, pad: number): void => {
    const sx = mx * cos - my * sin;
    const sy = mx * sin + my * cos;
    if (sx - pad < minX) minX = sx - pad;
    if (sx + pad > maxX) maxX = sx + pad;
    if (sy - pad < minY) minY = sy - pad;
    if (sy + pad > maxY) maxY = sy + pad;
  };

  for (const shape of part.shapes) {
    if (shape.kind === 'circle') {
      include(shape.cx, shape.cy, shape.r);
    } else if (shape.kind === 'capsule') {
      include(shape.x0, shape.y0, shape.r);
      include(shape.x1, shape.y1, shape.r);
    } else {
      for (let corner = 0; corner < 4; corner++) {
        const along = corner < 2 ? shape.halfX : -shape.halfX;
        const across = corner % 2 === 0 ? shape.halfY : -shape.halfY;
        include(
          shape.cx + along * shape.cos - across * shape.sin,
          shape.cy + along * shape.sin + across * shape.cos,
          0,
        );
      }
    }
  }
  return {
    x: pose.x + minX * pose.scale,
    y: pose.y + minY * pose.scale,
    width: (maxX - minX) * pose.scale,
    height: (maxY - minY) * pose.scale,
  };
}

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

/**
 * Steps of the solar-cell colour between "in shadow" and "in full sunlight". The
 * colours are prepared once per step; enough steps that a slow fade looks smooth.
 */
const LIGHT_STEPS = 32;

interface Palette {
  frame: string;
  /** Softer frame colour for the smallest size, where a pale frame would glare. */
  frameSoft: string;
  /** Cell colour by light level, 0..LIGHT_STEPS. */
  cells: readonly string[];
  /** Brighter cells for the smallest size, so tiny wings stay visible on the dark sky. */
  cellsSmall: readonly string[];
  grid: string;
  foil: string;
  foilDark: string;
  foilLight: string;
  panel: string;
  dish: string;
  dishShade: string;
  boom: string;
  /** Mid-grey metal of the thruster nozzles. */
  metal: string;
  /** Dark metal: lens glass, thruster throats, the detector of the spectrometer. */
  dark: string;
  tankWindow: string;
  lens: string;
  glint: string;
  laser: string;
}

/**
 * Builds a palette. `dim` (0..1) blends every colour towards the night sky; the
 * dimmed palette is used for the parts that are NOT highlighted.
 */
function buildPalette(dim: number): Palette {
  const tone = (color: string): string => mix(color, UI_COLORS.space1, dim);
  const cellDark = mix(WORLD_COLORS.solarCell, UI_COLORS.space0, 0.62);
  const cells: string[] = [];
  const cellsSmall: string[] = [];
  for (let step = 0; step <= LIGHT_STEPS; step++) {
    const lit = mix(cellDark, WORLD_COLORS.solarCell, step / LIGHT_STEPS);
    cells.push(tone(lit));
    cellsSmall.push(tone(mix(lit, WORLD_COLORS.solarCellLight, 0.4 * (step / LIGHT_STEPS))));
  }
  return {
    frame: tone(WORLD_COLORS.solarFrame),
    frameSoft: tone(mix(WORLD_COLORS.solarFrame, WORLD_COLORS.solarCell, 0.35)),
    cells,
    cellsSmall,
    grid: tone(WORLD_COLORS.solarCellLight),
    foil: tone(WORLD_COLORS.bodyFoil),
    foilDark: tone(WORLD_COLORS.bodyFoilDark),
    foilLight: tone(mix(WORLD_COLORS.bodyFoil, WORLD_COLORS.sunCore, 0.35)),
    panel: tone(WORLD_COLORS.bodyPanel),
    dish: tone(WORLD_COLORS.dish),
    dishShade: tone(mix(WORLD_COLORS.dish, WORLD_COLORS.boom, 0.6)),
    boom: tone(WORLD_COLORS.boom),
    metal: tone(mix(WORLD_COLORS.boom, WORLD_COLORS.psycheDark, 0.45)),
    dark: tone(mix(WORLD_COLORS.psycheDark, UI_COLORS.space0, 0.45)),
    tankWindow: tone(mix(WORLD_COLORS.bodyFoilDark, UI_COLORS.space0, 0.5)),
    lens: tone(mix(WORLD_COLORS.solarCell, UI_COLORS.space0, 0.55)),
    glint: tone(WORLD_COLORS.starCool),
    laser: tone(WORLD_COLORS.laser),
  };
}

const LIT = buildPalette(0);
const DIMMED = buildPalette(0.64);

/**
 * Highlight: a fine line in the tint (blue marks what is selected), a dark keyline
 * under it and a faint halo of the same blue.
 */
const HIGHLIGHT_LINE = UI_COLORS.accentText;
const HIGHLIGHT_KEYLINE = UI_COLORS.space0;
const HIGHLIGHT_HALO = UI_COLORS.accentText;
/** Radians per second of the highlight pulse: one slow breath about every 2.6 s. */
const HIGHLIGHT_PULSE_RATE = 2.4;
/** The halo is built from this many wide, faint strokes; more rings look softer. */
const HALO_RINGS = 6;

// ---------------------------------------------------------------------------
// The plume sprite (painted once, pixel by pixel, then stretched to size)
// ---------------------------------------------------------------------------

const PLUME_SPRITE_W = 48;
const PLUME_SPRITE_H = 128;
let plumeSprite: HTMLCanvasElement | null = null;

/**
 * Paints the plume: widest a little behind the nozzles, then tapering to a point,
 * with soft edges and a whiter core. The nozzle end is at the top of the sprite.
 */
function buildPlumeSprite(): HTMLCanvasElement {
  const outer = parseColor(WORLD_COLORS.ion);
  const core = parseColor(WORLD_COLORS.ionCore);
  return makeCanvas(
    PLUME_SPRITE_W,
    PLUME_SPRITE_H,
    (g) => {
      const width = g.canvas.width;
      const height = g.canvas.height;
      const image = g.createImageData(width, height);
      const data = image.data;
      for (let row = 0; row < height; row++) {
        // 0 at the nozzles, 1 at the tip of the plume.
        const along = (row + 0.5) / height;
        const swell = smoothstep(0, 0.2, along);
        const taper = (1 - along) ** 0.8;
        const halfWidth = (0.36 + 0.4 * swell) * (0.1 + 0.9 * taper);
        const fade = (1 - along) ** 1.4 * smoothstep(0, 0.03, along);
        for (let column = 0; column < width; column++) {
          const across = (((column + 0.5) / width) * 2 - 1) / halfWidth;
          const body = Math.exp(-across * across * 1.5) * fade;
          const hot = Math.exp(-across * across * 7) * (1 - along) ** 3;
          const whiteness = Math.min(1, hot * 1.15 + body * 0.12);
          const alpha = Math.min(1, body * 0.9 + hot * 0.45);
          const index = (row * width + column) * 4;
          data[index] = outer.r + (core.r - outer.r) * whiteness;
          data[index + 1] = outer.g + (core.g - outer.g) * whiteness;
          data[index + 2] = outer.b + (core.b - outer.b) * whiteness;
          data[index + 3] = alpha * 255;
        }
      }
      g.putImageData(image, 0, 0);
    },
    2,
  );
}

function drawPlume(
  g: CanvasRenderingContext2D,
  thrust: number,
  time: number,
  dimmed: boolean,
): void {
  if (plumeSprite === null) plumeSprite = buildPlumeSprite();
  // Two sine waves that never line up: a gentle, irregular flicker.
  const flicker = Math.sin(time * 31) * 0.045 + Math.sin(time * 19.3 + 1.7) * 0.035;
  const length = PLUME_LENGTH * (0.28 + 0.72 * thrust) * (1 + flicker);
  const width = PLUME_WIDTH * (0.72 + 0.28 * thrust);
  const previousAlpha = g.globalAlpha;
  g.globalAlpha =
    previousAlpha * Math.min(1, 0.45 + 0.55 * thrust) * (0.94 + flicker) * (dimmed ? 0.4 : 1);
  g.drawImage(plumeSprite, -width / 2, PLUME_START_Y, width, length);
  g.globalAlpha = previousAlpha;
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

/** 0 = simplest (tiny sprites), 1 = medium, 2 = full detail. */
type Tier = 0 | 1 | 2;

/** 'auto' switches to the simplest drawing below this on-screen width in CSS px. */
const LOW_DETAIL_BELOW_PX = 70;
/** Full detail (cell grid, tanks, lenses) from this on-screen width in CSS px. */
const FULL_DETAIL_FROM_PX = 210;

const DEFAULT_STYLE: SpacecraftStyle = {};
const TANK_DASH: number[] = [0.13, 0.1];
const NO_DASH: number[] = [];

function pickTier(acrossPx: number, detail: SpacecraftStyle['detail']): Tier {
  if (detail === 'low') return 0;
  if (detail !== 'high' && acrossPx < LOW_DETAIL_BELOW_PX) return 0;
  return acrossPx >= FULL_DETAIL_FROM_PX ? 2 : 1;
}

function drawWings(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  px: number,
  colors: Palette,
  light: number,
): void {
  const step = Math.round(light * LIGHT_STEPS);
  const previousAlpha = g.globalAlpha;

  // Yokes first: they disappear under the body and under the first panel.
  g.strokeStyle = colors.boom;
  if (tier === 0) {
    g.lineWidth = Math.max(0.2, px);
    g.stroke(paths.yokesSimple);
  } else {
    g.lineWidth = Math.max(0.09, px);
    g.stroke(paths.yokes);
    if (tier === 2) g.stroke(paths.yokeBars);
    g.fillStyle = colors.panel;
    g.fill(paths.drives);
  }

  if (tier === 2) {
    g.fillStyle = colors.frame;
    g.fill(paths.panels);
    g.fill(paths.hinges);
    g.fillStyle = colors.cells[step] as string;
    g.fill(paths.cells);
    g.fillStyle = colors.grid;
    g.globalAlpha = previousAlpha * 0.2 * light;
    g.fill(paths.sheen);
    // Grid lines a little under half a CSS pixel wide. Staying below one DEVICE
    // pixel matters: browsers that draw in software paint such "hairlines" many
    // times faster than wider strokes (0.2 ms less per craft on a 2x screen).
    g.globalAlpha = previousAlpha * (0.35 + 0.6 * light);
    g.strokeStyle = colors.grid;
    g.lineWidth = Math.max(0.03, 0.45 * px);
    g.lineCap = 'butt';
    g.stroke(paths.gridFine);
    g.lineCap = 'round';
    g.globalAlpha = previousAlpha;
    return;
  }

  // Simpler levels: whole panels in the frame colour, then the cells on top, set
  // in by about one pixel so that the frame never becomes a hairline.
  g.fillStyle = tier === 0 ? colors.frameSoft : colors.frame;
  g.fill(paths.panels);
  const inset = tier === 0 ? clamp(0.6 * px, 0.2, 0.42) : clamp(px, PANEL_FRAME, 0.4);
  g.fillStyle = (tier === 0 ? colors.cellsSmall[step] : colors.cells[step]) as string;
  for (let i = 0; i < SOLAR_PANELS_M.length; i++) {
    const panel = SOLAR_PANELS_M[i] as SolarPanelRect;
    g.fillRect(panel.x + inset, panel.y + inset, panel.width - 2 * inset, panel.height - 2 * inset);
  }
  // Medium detail adds a coarse grid, but only while its cells stay a few pixels wide.
  if (tier === 0 || px > 0.22) return;
  g.globalAlpha = previousAlpha * (0.3 + 0.5 * light);
  g.strokeStyle = colors.grid;
  g.lineWidth = Math.max(0.03, 0.7 * px);
  g.lineCap = 'butt';
  g.beginPath();
  for (let i = 0; i < SOLAR_PANELS_M.length; i++) {
    const panel = SOLAR_PANELS_M[i] as SolarPanelRect;
    const left = panel.x + inset;
    const top = panel.y + inset;
    const width = panel.width - 2 * inset;
    const height = panel.height - 2 * inset;
    for (let column = 1; column < GRID_COARSE_COLS; column++) {
      const x = left + (width * column) / GRID_COARSE_COLS;
      g.moveTo(x, top);
      g.lineTo(x, top + height);
    }
    for (let row = 1; row < GRID_COARSE_ROWS; row++) {
      const y = top + (height * row) / GRID_COARSE_ROWS;
      g.moveTo(left, y);
      g.lineTo(left + width, y);
    }
  }
  g.stroke();
  g.lineCap = 'round';
  g.globalAlpha = previousAlpha;
}

/** One boom with its sensors. `side` is -1 for the magnetometer, +1 for the spectrometer. */
function drawBoom(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  px: number,
  colors: Palette,
  side: number,
): void {
  g.strokeStyle = colors.boom;
  g.lineWidth = Math.max(0.075, tier === 0 ? 0.9 * px : px);
  g.beginPath();
  g.moveTo(boomX(side, 0), boomY(0));
  g.lineTo(boomX(side, BOOM_LENGTH), boomY(BOOM_LENGTH));
  g.stroke();

  if (side < 0) {
    // Magnetometer: two small foil-wrapped sensors, mid-boom and at the tip.
    if (tier === 2) {
      g.fillStyle = colors.foilDark;
      g.fill(paths.magSensors);
      g.fillStyle = colors.foil;
      g.fill(paths.magSensorCaps);
      return;
    }
    g.fillStyle = colors.foil;
    g.beginPath();
    if (tier === 0) {
      // Too small for two boxes: one dot at the tip keeps the "sensor on a stick" look.
      addCircle(g, boomX(-1, MAG_SENSOR_TIP), boomY(MAG_SENSOR_TIP), Math.max(0.16, 0.95 * px));
    } else {
      const half = Math.max(MAG_SENSOR_HALF, 1.2 * px);
      for (let i = 0; i < MAG_SENSOR_DISTANCES.length; i++) {
        const distance = MAG_SENSOR_DISTANCES[i] as number;
        addTurnedRect(g, boomX(-1, distance), boomY(distance), half, half, boomCos(-1), BOOM_SIN);
      }
    }
    g.fill();
    return;
  }

  // Spectrometer: one larger sensor head with a round detector.
  if (tier === 2) {
    g.fillStyle = colors.panel;
    g.fill(paths.specHead);
    g.strokeStyle = colors.boom;
    g.lineWidth = Math.max(0.035, 0.6 * px);
    g.stroke(paths.specHead);
    g.fillStyle = colors.dark;
    g.fill(paths.specDetector);
    return;
  }
  g.fillStyle = colors.panel;
  g.beginPath();
  if (tier === 0) {
    addCircle(g, boomX(1, SPEC_HEAD_AT), boomY(SPEC_HEAD_AT), Math.max(0.24, 1.25 * px));
  } else {
    const minHalf = 1.6 * px;
    addTurnedRect(
      g,
      boomX(1, SPEC_HEAD_AT),
      boomY(SPEC_HEAD_AT),
      Math.max(SPEC_HEAD_HALF_LENGTH, minHalf),
      Math.max(SPEC_HEAD_HALF_WIDTH, minHalf),
      boomCos(1),
      BOOM_SIN,
    );
  }
  g.fill();
}

function drawThrusters(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  px: number,
  colors: Palette,
): void {
  if (tier === 0) {
    g.fillStyle = colors.metal;
    g.fillRect(-0.85, THRUSTER_TOP, 1.7, Math.max(0.4, 1.1 * px));
    return;
  }
  g.fillStyle = colors.metal;
  if (tier === 1) {
    g.fill(paths.thrusterBlock);
    return;
  }
  g.fill(paths.thrusterNozzles);
  g.fillStyle = colors.dark;
  g.fill(paths.thrusterThroats);
  g.fillStyle = colors.panel;
  g.fill(paths.thrusterPlate);
}

function drawImager(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  px: number,
  colors: Palette,
): void {
  if (tier === 0) return;
  g.fillStyle = colors.panel;
  g.fill(paths.imagerBracket);
  if (tier === 2) {
    g.fillStyle = colors.boom;
    g.fill(paths.imagerCameras);
    g.fillStyle = colors.lens;
    g.fill(paths.imagerLenses);
    g.fillStyle = colors.glint;
    g.fill(paths.imagerGlints);
    return;
  }
  // Medium detail: just the two lenses, and only once they are about a pixel wide.
  if (px > 0.26) return;
  g.fillStyle = colors.lens;
  g.fill(paths.imagerLenses);
}

function drawLaser(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  colors: Palette,
): void {
  if (tier === 0) return;
  if (tier === 1) {
    g.fillStyle = colors.dish;
    g.fill(paths.laserSimple);
    g.fillStyle = colors.panel;
    g.fill(paths.laserBase);
    return;
  }
  g.fillStyle = colors.dish;
  g.fill(paths.laserTube);
  g.fillStyle = colors.dishShade;
  g.fill(paths.laserTubeShade);
  g.fillStyle = colors.foil;
  g.fill(paths.laserHood);
  g.fillStyle = colors.panel;
  g.fill(paths.laserBase);
  g.fillStyle = colors.laser;
  g.fill(paths.laserAperture);
}

function drawBody(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  px: number,
  colors: Palette,
): void {
  if (tier === 0) {
    g.fillStyle = colors.foil;
    g.fill(paths.bodyOuter);
    return;
  }
  g.fillStyle = colors.foilDark;
  g.fill(paths.bodyOuter);
  g.fillStyle = colors.foil;
  if (tier === 2) {
    g.fill(paths.bodyInner);
    g.fillStyle = colors.foilLight;
    g.fill(paths.bodyGlint);
    g.fillStyle = colors.panel;
    g.fill(paths.radiators);
    g.strokeStyle = colors.boom;
    g.lineWidth = Math.max(0.025, 0.5 * px);
    g.stroke(paths.louvres);
    return;
  }
  const edge = clamp(px, BODY_EDGE, 0.3);
  g.fillRect(
    -BODY_HALF_W + edge,
    -BODY_HALF_L + edge,
    (BODY_HALF_W - edge) * 2,
    (BODY_HALF_L - edge) * 2,
  );
  if (px > 0.2) return;
  g.fillStyle = colors.panel;
  g.fill(paths.radiators);
}

function drawTanks(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  px: number,
  colors: Palette,
): void {
  if (tier === 0) return;
  g.fillStyle = colors.tankWindow;
  g.fill(paths.tankWindow);
  // The seven tanks appear once each of them is at least about 2.5 px wide.
  if (px > 0.15) return;
  g.fillStyle = colors.panel;
  g.fill(paths.tanks);
  if (tier !== 2) return;
  g.fillStyle = colors.dish;
  g.fill(paths.tankGlints);
  // A dashed rim: the drawing convention for "cut away to show the inside".
  g.strokeStyle = colors.dish;
  g.lineWidth = Math.max(0.035, 0.6 * px);
  g.lineCap = 'butt';
  g.setLineDash(TANK_DASH);
  g.stroke(paths.tankWindow);
  g.setLineDash(NO_DASH);
  g.lineCap = 'round';
}

function drawDish(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  tier: Tier,
  px: number,
  colors: Palette,
): void {
  if (tier === 0) {
    g.fillStyle = colors.dish;
    g.fill(paths.dish);
    return;
  }
  const previousAlpha = g.globalAlpha;
  g.globalAlpha = previousAlpha * 0.3;
  g.fillStyle = UI_COLORS.space0;
  g.fill(paths.dishShadow);
  g.globalAlpha = previousAlpha;

  g.fillStyle = colors.dish;
  g.fill(paths.dish);
  g.fillStyle = colors.dishShade;
  g.fill(paths.dishBowl);
  g.fillStyle = colors.dish;
  g.fill(paths.dishBowlLit);
  if (tier === 2) {
    g.strokeStyle = colors.boom;
    g.lineWidth = Math.max(0.04, 0.7 * px);
    g.stroke(paths.dishStruts);
    g.fillStyle = colors.boom;
    g.fill(paths.dishFeed);
    g.fillStyle = colors.dish;
    g.fill(paths.dishFeedTip);
    return;
  }
  g.fillStyle = colors.boom;
  g.beginPath();
  addCircle(g, DISH_X, DISH_Y, Math.max(0.18, 1.1 * px));
  g.fill();
}

function drawHighlight(
  g: CanvasRenderingContext2D,
  paths: SpacecraftPaths,
  component: ComponentId,
  px: number,
  time: number,
): void {
  const outline = paths.outlines[component];
  const pulse = 0.5 + 0.5 * Math.sin(time * HIGHLIGHT_PULSE_RATE);
  const linePx = clamp(0.16 / px, 1.5, 2.25);
  const previousAlpha = g.globalAlpha;

  // Everything except the bright line itself is kept outside the part by a clip,
  // so the part stays crisp and fully visible inside its outline.
  g.save();
  g.clip(paths.haloClips[component], 'evenodd');
  // Halo: a stack of wide, faint strokes that add up to a soft glow.
  g.strokeStyle = HIGHLIGHT_HALO;
  g.globalAlpha = previousAlpha * (0.04 + 0.02 * pulse);
  const reachPx = linePx * (3.2 + 1.2 * pulse);
  for (let ring = HALO_RINGS; ring >= 1; ring--) {
    g.lineWidth = (linePx + (2 * reachPx * ring) / HALO_RINGS) * px;
    g.stroke(outline);
  }
  // A dark keyline around the bright line keeps it visible on pale backgrounds.
  g.globalAlpha = previousAlpha * 0.85;
  g.strokeStyle = HIGHLIGHT_KEYLINE;
  g.lineWidth = (linePx + 2) * px;
  g.stroke(outline);
  g.restore();

  g.globalAlpha = previousAlpha;
  g.strokeStyle = HIGHLIGHT_LINE;
  g.lineWidth = linePx * px;
  g.stroke(outline);
}

/**
 * Draws the spacecraft.
 *
 * `pose` places the model on screen; `style` switches on the plume, the highlight
 * and so on. The context is left exactly as it was found. Keep the pose and style
 * objects in variables and change their fields, rather than writing new object
 * literals every frame.
 */
export function drawSpacecraft(
  g: CanvasRenderingContext2D,
  pose: SpacecraftPose,
  style: SpacecraftStyle = DEFAULT_STYLE,
): void {
  const scale = pose.scale;
  if (!(scale > 0) || !Number.isFinite(scale)) return;
  const tier = pickTier(SPACECRAFT_SIZE_M.length * scale, style.detail);
  const highlight = style.highlight ?? null;
  const dimOthers = highlight !== null && style.dimOthers === true;
  const time = style.time ?? 0;
  const thrust = clamp01(style.thrust ?? 0);
  const light = clamp01(style.arrayLight ?? 1);
  const paths = getSpacecraftPaths();
  /** One CSS pixel, expressed in metres: keeps thin lines from becoming hairlines. */
  const px = 1 / scale;
  /** Palette of every part that is NOT highlighted. */
  const others = dimOthers ? DIMMED : LIT;

  g.save();
  g.translate(pose.x, pose.y);
  const rotation = pose.rotation ?? 0;
  if (rotation !== 0) g.rotate(rotation);
  g.scale(scale, scale);
  g.lineCap = 'round';
  g.lineJoin = 'round';

  // Back to front.
  const thrustersDimmed = dimOthers && highlight !== 'hall-thrusters';
  if (thrust > 0.01) drawPlume(g, thrust, time, thrustersDimmed);
  drawWings(g, paths, tier, px, highlight === 'solar-arrays' ? LIT : others, light);
  drawBoom(g, paths, tier, px, highlight === 'magnetometer' ? LIT : others, -1);
  drawBoom(g, paths, tier, px, highlight === 'spectrometer' ? LIT : others, 1);
  drawThrusters(g, paths, tier, px, highlight === 'hall-thrusters' ? LIT : others);
  drawImager(g, paths, tier, px, highlight === 'imager' ? LIT : others);
  drawLaser(g, paths, tier, highlight === 'laser' ? LIT : others);
  drawBody(g, paths, tier, px, highlight === 'bus' ? LIT : others);
  drawTanks(g, paths, tier, px, highlight === 'xenon-tanks' ? LIT : others);
  drawDish(g, paths, tier, px, highlight === 'antenna' ? LIT : others);

  if (thrust > 0.01 && tier > 0) {
    // The two inner thrusters glow where the xenon leaves them.
    const glow = (0.35 + 0.65 * thrust) * (thrustersDimmed ? 0.4 : 1);
    drawGlow(g, THRUSTER_XS[1] as number, THRUSTER_EXIT, 0.42, WORLD_COLORS.ionCore, glow);
    drawGlow(g, THRUSTER_XS[2] as number, THRUSTER_EXIT, 0.42, WORLD_COLORS.ionCore, glow);
  }

  if (highlight !== null) drawHighlight(g, paths, highlight, px, time);
  g.restore();
}

// ---------------------------------------------------------------------------
// The menu diagram
// ---------------------------------------------------------------------------

/**
 * Works out the pose that fits and centres the craft in a box of the given size:
 * arrays left-to-right in a wide box, top-to-bottom (craft turned a quarter turn)
 * in a box that is taller than it is wide. Writes into `out` and returns it.
 */
function fitPose(out: SpacecraftPose, width: number, height: number): SpacecraftPose {
  const tall = height > width;
  const margin = clamp(Math.min(width, height) * 0.08, 10, 32);
  const along = Math.max(1, (tall ? height : width) - 2 * margin);
  const across = Math.max(1, (tall ? width : height) - 2 * margin);
  out.x = width / 2;
  out.y = height / 2;
  out.scale = Math.min(along / SPACECRAFT_SIZE_M.length, across / SPACECRAFT_SIZE_M.width);
  out.rotation = tall ? Math.PI / 2 : 0;
  return out;
}

/**
 * The pose used by the menu diagram for a box of `width` x `height` CSS px. Pass
 * it to componentBounds() or componentAnchor() to line other things up with the
 * diagram (for example a focus ring around the selected part).
 */
export function spacecraftDiagramPose(width: number, height: number): SpacecraftPose {
  return fitPose({ x: 0, y: 0, scale: 1, rotation: 0 }, width, height);
}

/** Seconds between two glints of sunlight on the arrays of the menu diagram. */
const GLINT_PERIOD = 7;
/** The part of that period during which a glint is crossing the craft. */
const GLINT_SHARE = 0.36;
/** How far the top of the glint band leans to the right, in metres (like the fixed sheen). */
const GLINT_LEAN = 1.1;

/** Traces a slanted band across the whole width of the craft, centred on x = `centre`. */
function traceGlintBand(g: CanvasRenderingContext2D, centre: number, halfWidth: number): void {
  g.beginPath();
  g.moveTo(centre - halfWidth + GLINT_LEAN, -HALF_WIDTH);
  g.lineTo(centre + halfWidth + GLINT_LEAN, -HALF_WIDTH);
  g.lineTo(centre + halfWidth - GLINT_LEAN, HALF_WIDTH);
  g.lineTo(centre - halfWidth - GLINT_LEAN, HALF_WIDTH);
  g.closePath();
}

/**
 * The idle animation of the menu diagram: every few seconds a band of reflected
 * sunlight slides over the solar cells from one wing tip to the other.
 *
 * Nothing is drawn at time 0 (nor for most of each period), so a caller that
 * passes a fixed time, for example for reduced motion, gets a still picture.
 */
function drawGlint(g: CanvasRenderingContext2D, pose: SpacecraftPose, time: number): void {
  const cycle = time / GLINT_PERIOD;
  const phase = cycle - Math.floor(cycle);
  const start = 1 - GLINT_SHARE;
  if (!(phase > start)) return;
  const progress = (phase - start) / GLINT_SHARE;
  const centre = (progress * 2 - 1) * (HALF_LENGTH + 2);
  const rotation = pose.rotation ?? 0;

  g.save();
  g.translate(pose.x, pose.y);
  if (rotation !== 0) g.rotate(rotation);
  g.scale(pose.scale, pose.scale);
  // Only the cells reflect: frames, body and booms are left alone.
  g.clip(getSpacecraftPaths().cells);
  g.fillStyle = WORLD_COLORS.starCool;
  // Fades in and out at the wing tips; a wide faint band with a brighter core.
  g.globalAlpha = g.globalAlpha * 0.16 * Math.sin(progress * Math.PI);
  traceGlintBand(g, centre, 1.5);
  g.fill();
  traceGlintBand(g, centre, 0.5);
  g.fill();
  g.restore();
}

/**
 * Creates the selectable spacecraft drawing used by the Spacecraft Explorer and
 * the briefings (the SpacecraftDiagram contract from src/content/model.ts).
 *
 * The craft is fitted and centred in the box with a comfortable margin. In a box
 * that is taller than wide it is turned a quarter turn, so that the arrays run
 * top to bottom and the drawing stays large. draw(), hitTest() and anchor() all
 * use the same placement, so they always agree.
 *
 * `time` animates gently: the highlight pulses, the plume flickers and now and
 * then sunlight glints across the arrays. Pass a constant time for a still picture.
 */
export function createSpacecraftDiagram(): SpacecraftDiagram {
  // Reused on every call, so drawing a frame creates no objects.
  const pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
  const style: SpacecraftStyle = { dimOthers: true, detail: 'high' };

  return {
    draw(g, width, height, options) {
      if (!(width > 0) || !(height > 0)) return;
      fitPose(pose, width, height);
      style.highlight = options.highlight;
      style.time = options.time;
      style.thrust = options.thrust ?? 0;
      drawSpacecraft(g, pose, style);
      // The glint needs brightly lit arrays: skip it while another part is in the spotlight.
      if (options.highlight === null || options.highlight === 'solar-arrays') {
        drawGlint(g, pose, options.time);
      }
    },
    hitTest(x, y, width, height) {
      if (!(width > 0) || !(height > 0)) return null;
      return hitTestSpacecraft(x, y, fitPose(pose, width, height));
    },
    anchor(component, width, height) {
      return componentAnchor(component, fitPose(pose, width, height));
    },
  };
}
