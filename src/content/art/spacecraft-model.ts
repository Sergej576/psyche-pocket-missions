/**
 * The spacecraft as numbers: every dimension of the model in METRES, plus the hit
 * areas and label anchors of its nine selectable parts.
 *
 * Coordinates: the origin is the centre of the body, the solar arrays run along
 * the x axis and the thrusters sit on the +y side (so -y is "forward").
 *
 * Nothing in this file needs a canvas, which is why hit-testing works in unit
 * tests. To move or resize a part, change its numbers here: the drawing
 * (spacecraft-paths.ts), the selection outlines and the hit areas all follow.
 *
 * This file is internal to src/content/art: games import from '@/content/art'.
 */

import type { ComponentId } from '@/content/model';
import { clamp01, TAU } from '@/engine/math';

// ---------------------------------------------------------------------------
// Overall size
// ---------------------------------------------------------------------------

/** Real size of the spacecraft with its solar arrays unfolded, in metres. */
export const SPACECRAFT_SIZE_M = { length: 24.76, width: 7.34 } as const;

/** Half of the overall length: the wing tips are this far from the centre. */
export const HALF_LENGTH = SPACECRAFT_SIZE_M.length / 2;
/** Half of the overall width: the upper and lower panels reach this far from the centre line. */
export const HALF_WIDTH = SPACECRAFT_SIZE_M.width / 2;

// ---------------------------------------------------------------------------
// Body
// ---------------------------------------------------------------------------

/** Half the width of the body ("bus"): it is about 2.4 m across ... */
export const BODY_HALF_W = 1.2;
/** ... and about 3.1 m long when seen from above: the size of a small van. */
export const BODY_HALF_L = 1.55;
/** Corner radius of the body. */
export const BODY_CORNER = 0.14;
/** Width of the darker edge of the body at full detail. */
export const BODY_EDGE = 0.11;

// ---------------------------------------------------------------------------
// Solar arrays
// ---------------------------------------------------------------------------

/** One solar panel as a rectangle in model metres (see SOLAR_PANELS_M). */
export interface SolarPanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Which wing the panel belongs to: 'left' is the -x side, 'right' the +x side. */
  wing: 'left' | 'right';
}

/** Gap between neighbouring panels of a wing (their hinge lines). */
export const PANEL_GAP = 0.1;
/** Height of a panel: three panels stacked across the wing make up the full 7.34 m width. */
export const PANEL_H = (SPACECRAFT_SIZE_M.width - 2 * PANEL_GAP) / 3;
/** Distance from the centre line to the inner edge of the first panel (body plus yoke). */
export const YOKE_END = 2.45;
/** Width of a panel: three in a row, plus the yoke and the body, make up the 24.76 m length. */
export const PANEL_W = (HALF_LENGTH - YOKE_END - 2 * PANEL_GAP) / 3;
/** Width of the pale frame around the cells of a panel at full detail. */
export const PANEL_FRAME = 0.12;
/** Corner radius of a panel. */
export const PANEL_CORNER = 0.07;
/** Columns of the cell grid of one panel at full detail. */
export const GRID_FINE_COLS = 6;
/** Rows of the cell grid of one panel at full detail. */
export const GRID_FINE_ROWS = 4;
/** Columns of the simpler cell grid used at medium detail. */
export const GRID_COARSE_COLS = 3;
/** Rows of the simpler cell grid used at medium detail. */
export const GRID_COARSE_ROWS = 2;
/** Distance from the centre line to the outer end of the array drive, where the yoke struts start. */
export const DRIVE_END = 1.44;

function buildPanels(): SolarPanelRect[] {
  const panels: SolarPanelRect[] = [];
  const inboard = YOKE_END;
  const centre = inboard + PANEL_W + PANEL_GAP;
  const outboard = centre + PANEL_W + PANEL_GAP;
  const middleRow = -PANEL_H / 2;
  const upperRow = middleRow - PANEL_GAP - PANEL_H;
  const lowerRow = middleRow + PANEL_H + PANEL_GAP;
  // [left edge on the right-hand wing, top edge] of the five panels of one wing.
  const layout: readonly (readonly [number, number])[] = [
    [inboard, middleRow],
    [centre, middleRow],
    [outboard, middleRow],
    [centre, upperRow],
    [centre, lowerRow],
  ];
  for (const [x, y] of layout) {
    panels.push({ x, y, width: PANEL_W, height: PANEL_H, wing: 'right' });
  }
  for (const [x, y] of layout) {
    // The left wing is the mirror image of the right one.
    panels.push({ x: -x - PANEL_W, y, width: PANEL_W, height: PANEL_H, wing: 'left' });
  }
  return panels;
}

/**
 * The ten solar panels (five per wing) as rectangles in model metres: origin at
 * the centre of the body, x along the arrays. Useful for effects that follow the
 * arrays, and checked by the unit tests against the real proportions.
 */
export const SOLAR_PANELS_M: readonly SolarPanelRect[] = buildPanels();

// ---------------------------------------------------------------------------
// Dish and tanks (on top of the body)
// ---------------------------------------------------------------------------

/** Centre of the high-gain antenna, a fixed 2 m dish on the front half of the body: x ... */
export const DISH_X = 0;
/** ... and y. */
export const DISH_Y = -0.95;
/** Radius of the dish. */
export const DISH_R = 1.0;

/** Centre of the round cut-away "window" on the rear deck that shows the xenon tanks: x ... */
export const TANK_WINDOW_X = 0;
/** ... and y. */
export const TANK_WINDOW_Y = 0.8;
/** Radius of the tank window. */
export const TANK_WINDOW_R = 0.66;
/** Radius of one tank as drawn. */
export const TANK_R = 0.185;
/** Distance from the middle tank to each of the six tanks around it. */
export const TANK_SPACING = 0.42;

function buildTankCentres(): number[] {
  const centres: number[] = [TANK_WINDOW_X, TANK_WINDOW_Y];
  for (let i = 0; i < 6; i++) {
    const angle = (i * TAU) / 6;
    centres.push(
      TANK_WINDOW_X + Math.cos(angle) * TANK_SPACING,
      TANK_WINDOW_Y + Math.sin(angle) * TANK_SPACING,
    );
  }
  return centres;
}

/** Centres of the seven xenon tanks as x, y pairs: one in the middle and six around it. */
export const TANK_CENTRES: readonly number[] = buildTankCentres();

// ---------------------------------------------------------------------------
// Booms (magnetometer on the left, spectrometer on the right)
// ---------------------------------------------------------------------------

/** Length of each boom: both are 2 m long. */
export const BOOM_LENGTH = 2.0;
/** Angle between a boom and the forward direction, in radians: the two booms form a V. */
const BOOM_ANGLE = 0.66;
/** Where the right-hand boom leaves the body (the left one is its mirror image): x ... */
const BOOM_ROOT_X = 0.95;
/** ... and y. */
const BOOM_ROOT_Y = -1.42;
/** Direction of the right-hand boom as a vector of length 1: x ... */
const BOOM_DIR_X = Math.sin(BOOM_ANGLE);
/** ... and y. */
const BOOM_DIR_Y = -Math.cos(BOOM_ANGLE);

/** x of the point `distance` metres along a boom; `side` is -1 for the left boom, +1 for the right. */
export function boomX(side: number, distance: number): number {
  return side * (BOOM_ROOT_X + BOOM_DIR_X * distance);
}

/** y of the point `distance` metres along a boom (the same for both booms). */
export function boomY(distance: number): number {
  return BOOM_ROOT_Y + BOOM_DIR_Y * distance;
}

/** Cosine of the direction in which a boom points (`side` as in boomX). */
export function boomCos(side: number): number {
  return side * BOOM_DIR_X;
}

/** Sine of the direction in which a boom points (the same for both booms). */
export const BOOM_SIN = BOOM_DIR_Y;

/** Half the side of one magnetometer sensor box. */
export const MAG_SENSOR_HALF = 0.14;
/** Distance of the mid-boom magnetometer sensor from the root of its boom. */
export const MAG_SENSOR_MID = 1.0;
/** Distance of the magnetometer sensor at the tip from the root of its boom. */
export const MAG_SENSOR_TIP = 1.9;
/** Both magnetometer sensor distances, for loops. */
export const MAG_SENSOR_DISTANCES: readonly number[] = [MAG_SENSOR_MID, MAG_SENSOR_TIP];

/** Distance of the spectrometer's sensor head from the root of its boom. */
export const SPEC_HEAD_AT = 1.88;
/** Half the length (along the boom) of the spectrometer's sensor head. */
export const SPEC_HEAD_HALF_LENGTH = 0.27;
/** Half the width (across the boom) of the spectrometer's sensor head. */
export const SPEC_HEAD_HALF_WIDTH = 0.23;

// ---------------------------------------------------------------------------
// Thrusters, imager and laser (on the edges of the body)
// ---------------------------------------------------------------------------

/** x positions of the four Hall thrusters, which sit in a row on the rear face. */
export const THRUSTER_XS: readonly number[] = [-0.81, -0.27, 0.27, 0.81];
/** y where the thrusters start (just inside the rear edge of the body). */
export const THRUSTER_TOP = 1.5;
/** y of the nozzle exits, where the xenon leaves. */
export const THRUSTER_EXIT = 1.9;
/** Half the width of the plate that carries the four thrusters. */
export const THRUSTER_HALF_SPAN = 1.06;

/** Left edge of the bracket that carries the two cameras of the multispectral imager. */
export const IMAGER_X = -1.68;
/** Front edge of the imager bracket. */
export const IMAGER_Y = -1.2;
/** Width of the imager bracket. */
export const IMAGER_W = 0.54;
/** Length of the imager bracket. */
export const IMAGER_H = 0.84;
/** x of the centre of both cameras. */
export const CAMERA_X = -1.43;
/** y of the centre of each of the two cameras. */
export const CAMERA_YS: readonly number[] = [-0.99, -0.57];
/** Radius of a camera lens. */
export const LENS_R = 0.115;

/** Left edge of the laser transceiver, which sits on the right side of the body. */
export const LASER_X = 1.14;
/** Width of the laser transceiver. */
export const LASER_W = 0.5;
/** y where the base of the laser transceiver ends and its telescope tube begins. */
export const LASER_BASE_TOP = -0.78;
/** Rear edge of the laser transceiver's base. */
export const LASER_BASE_BOTTOM = -0.34;
/** y where the telescope tube ends and the sunshade begins. */
export const LASER_TUBE_TOP = -1.14;
/** y of the foremost tip of the slanted sunshade. */
export const LASER_SHADE_TIP = -1.46;

/** y where the plume starts: just inside the nozzles, so no gap shows. */
export const PLUME_START_Y = THRUSTER_EXIT - 0.06;
/** Length of the plume at full thrust. */
export const PLUME_LENGTH = 5.6;
/** Width of the plume sprite at full thrust (the visible plume is about half as wide). */
export const PLUME_WIDTH = 3.1;

/**
 * Named points of the model in metres, for attaching effects to the craft: turn
 * one into a screen position with spacecraftToScreen().
 */
export const SPACECRAFT_POINTS_M = {
  /** Where the laser beam leaves the transceiver's telescope. */
  laserAperture: { x: LASER_X + LASER_W / 2, y: LASER_TUBE_TOP - 0.1 },
  /** Middle of the row of thrusters, where the plume starts. */
  thrusterExit: { x: 0, y: THRUSTER_EXIT },
  /** Centre of the high-gain dish, where radio signals leave and arrive. */
  dishCentre: { x: DISH_X, y: DISH_Y },
} as const;

// ---------------------------------------------------------------------------
// The nine selectable parts: hit areas and label anchors
// ---------------------------------------------------------------------------

/** One simple shape of a hit area, in model metres. */
export type HitShape =
  | {
      kind: 'box';
      cx: number;
      cy: number;
      halfX: number;
      halfY: number;
      /** Cosine and sine of the box's own rotation. */
      cos: number;
      sin: number;
    }
  | { kind: 'circle'; cx: number; cy: number; r: number }
  | { kind: 'capsule'; x0: number; y0: number; x1: number; y1: number; r: number };

/** One selectable part of the spacecraft: where it is and where its label points. */
export interface Part {
  id: ComponentId;
  /** Where labels point to, in model metres. Always inside the part's own hit area. */
  anchorX: number;
  anchorY: number;
  /** The hit area: the part is hit when the point lies in any of these shapes. */
  shapes: readonly HitShape[];
  /** Rough area in square metres: decides which part wins where hit areas overlap. */
  area: number;
}

/** A box with its sides along the axes, given by its top-left corner and size. */
function box(x: number, y: number, width: number, height: number): HitShape {
  return {
    kind: 'box',
    cx: x + width / 2,
    cy: y + height / 2,
    halfX: width / 2,
    halfY: height / 2,
    cos: 1,
    sin: 0,
  };
}

/** A box turned about its own centre by the angle with the given cosine and sine. */
function turnedBox(
  cx: number,
  cy: number,
  halfLength: number,
  halfWidth: number,
  cos: number,
  sin: number,
): HitShape {
  return { kind: 'box', cx, cy, halfX: halfLength, halfY: halfWidth, cos, sin };
}

function shapeArea(shape: HitShape): number {
  if (shape.kind === 'box') return 4 * shape.halfX * shape.halfY;
  if (shape.kind === 'circle') return Math.PI * shape.r * shape.r;
  const length = Math.hypot(shape.x1 - shape.x0, shape.y1 - shape.y0);
  return 2 * shape.r * length + Math.PI * shape.r * shape.r;
}

function makePart(
  id: ComponentId,
  anchorX: number,
  anchorY: number,
  shapes: readonly HitShape[],
): Part {
  let area = 0;
  for (const shape of shapes) area += shapeArea(shape);
  return { id, anchorX, anchorY, shapes, area };
}

/** The boom itself: everything within 9 cm of its centre line. */
function boomShape(side: number): HitShape {
  return {
    kind: 'capsule',
    x0: boomX(side, 0),
    y0: boomY(0),
    x1: boomX(side, BOOM_LENGTH),
    y1: boomY(BOOM_LENGTH),
    r: 0.09,
  };
}

function buildParts(): Part[] {
  const arrayShapes: HitShape[] = [];
  for (const panel of SOLAR_PANELS_M) {
    arrayShapes.push(box(panel.x, panel.y, panel.width, panel.height));
  }
  // The yokes that join the wings to the body count as part of the arrays.
  arrayShapes.push(box(DRIVE_END, -0.3, YOKE_END - DRIVE_END, 0.6));
  arrayShapes.push(box(-YOKE_END, -0.3, YOKE_END - DRIVE_END, 0.6));
  const centrePanel = SOLAR_PANELS_M[1] as SolarPanelRect;
  const magSensor = (distance: number): HitShape =>
    turnedBox(
      boomX(-1, distance),
      boomY(distance),
      MAG_SENSOR_HALF,
      MAG_SENSOR_HALF,
      boomCos(-1),
      BOOM_SIN,
    );

  return [
    // The label of the arrays points at the middle panel of the right-hand wing.
    makePart(
      'solar-arrays',
      centrePanel.x + centrePanel.width / 2,
      centrePanel.y + centrePanel.height / 2,
      arrayShapes,
    ),
    makePart('hall-thrusters', 0, (THRUSTER_TOP + THRUSTER_EXIT) / 2 + 0.04, [
      box(
        -THRUSTER_HALF_SPAN,
        THRUSTER_TOP,
        THRUSTER_HALF_SPAN * 2,
        THRUSTER_EXIT - THRUSTER_TOP + 0.06,
      ),
    ]),
    makePart('xenon-tanks', TANK_WINDOW_X, TANK_WINDOW_Y, [
      { kind: 'circle', cx: TANK_WINDOW_X, cy: TANK_WINDOW_Y, r: TANK_WINDOW_R },
    ]),
    makePart('antenna', DISH_X, DISH_Y, [{ kind: 'circle', cx: DISH_X, cy: DISH_Y, r: DISH_R }]),
    makePart('imager', CAMERA_X, IMAGER_Y + IMAGER_H / 2, [
      box(IMAGER_X, IMAGER_Y, IMAGER_W, IMAGER_H),
    ]),
    // The label of a boom instrument points at its sensor.
    makePart('spectrometer', boomX(1, SPEC_HEAD_AT), boomY(SPEC_HEAD_AT), [
      boomShape(1),
      turnedBox(
        boomX(1, SPEC_HEAD_AT),
        boomY(SPEC_HEAD_AT),
        SPEC_HEAD_HALF_LENGTH,
        SPEC_HEAD_HALF_WIDTH,
        boomCos(1),
        BOOM_SIN,
      ),
    ]),
    makePart('magnetometer', boomX(-1, MAG_SENSOR_MID), boomY(MAG_SENSOR_MID), [
      boomShape(-1),
      magSensor(MAG_SENSOR_MID),
      magSensor(MAG_SENSOR_TIP),
    ]),
    makePart('laser', LASER_X + LASER_W / 2, (LASER_SHADE_TIP + LASER_BASE_BOTTOM) / 2 + 0.04, [
      box(LASER_X, LASER_SHADE_TIP, LASER_W, LASER_BASE_BOTTOM - LASER_SHADE_TIP),
    ]),
    // The label of the bus points at the bare deck beside the tank window.
    makePart('bus', 0.92, TANK_WINDOW_Y, [
      box(-BODY_HALF_W, -BODY_HALF_L, BODY_HALF_W * 2, BODY_HALF_L * 2),
    ]),
  ];
}

/** The nine selectable parts, in the order of COMPONENT_IDS. */
export const PARTS: readonly Part[] = buildParts();
/** The same parts, smallest first: where hit areas overlap, the smaller part wins. */
export const PARTS_SMALLEST_FIRST: readonly Part[] = [...PARTS].sort((a, b) => a.area - b.area);

/** Looks up a part by its component id; throws a clear error for an unknown id. */
export function partOf(component: ComponentId): Part {
  for (const part of PARTS) {
    if (part.id === component) return part;
  }
  throw new Error(`Unknown spacecraft component "${String(component)}".`);
}

/** Distance in metres from a model point to a hit shape; 0 when the point is inside. */
function distanceToShape(shape: HitShape, x: number, y: number): number {
  if (shape.kind === 'circle') {
    return Math.max(0, Math.hypot(x - shape.cx, y - shape.cy) - shape.r);
  }
  if (shape.kind === 'box') {
    const dx = x - shape.cx;
    const dy = y - shape.cy;
    // Into the box's own, unrotated frame.
    const localX = Math.abs(dx * shape.cos + dy * shape.sin) - shape.halfX;
    const localY = Math.abs(-dx * shape.sin + dy * shape.cos) - shape.halfY;
    return Math.hypot(Math.max(0, localX), Math.max(0, localY));
  }
  const ax = shape.x1 - shape.x0;
  const ay = shape.y1 - shape.y0;
  const lengthSq = ax * ax + ay * ay;
  const along = lengthSq > 0 ? clamp01(((x - shape.x0) * ax + (y - shape.y0) * ay) / lengthSq) : 0;
  const nearestX = shape.x0 + ax * along;
  const nearestY = shape.y0 + ay * along;
  return Math.max(0, Math.hypot(x - nearestX, y - nearestY) - shape.r);
}

/** Distance in metres from a model point to the hit area of a part; 0 when the point is on the part. */
export function distanceToPart(part: Part, x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const shape of part.shapes) {
    const distance = distanceToShape(shape, x, y);
    if (distance < best) best = distance;
  }
  return best;
}
