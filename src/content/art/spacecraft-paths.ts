/**
 * The spacecraft as shapes: every part of the model traced once into Path2D
 * objects (in metres), ready to be filled and stroked by spacecraft.ts.
 *
 * Path2D exists only in browsers, so nothing is built until the first draw asks
 * for it. All sizes and positions come from spacecraft-model.ts.
 *
 * This file is internal to src/content/art: games import from '@/content/art'.
 */

import type { ComponentId } from '@/content/model';
import { TAU } from '@/engine/math';
import { addCircle, addPill, addPolygon, addRoundRect, addTurnedRect } from './shapes';
import {
  BODY_CORNER,
  BODY_EDGE,
  BODY_HALF_L,
  BODY_HALF_W,
  BOOM_LENGTH,
  BOOM_SIN,
  boomCos,
  boomX,
  boomY,
  CAMERA_X,
  CAMERA_YS,
  DISH_R,
  DISH_X,
  DISH_Y,
  DRIVE_END,
  GRID_FINE_COLS,
  GRID_FINE_ROWS,
  HALF_LENGTH,
  HALF_WIDTH,
  IMAGER_H,
  IMAGER_W,
  IMAGER_X,
  IMAGER_Y,
  LASER_BASE_BOTTOM,
  LASER_BASE_TOP,
  LASER_SHADE_TIP,
  LASER_TUBE_TOP,
  LASER_W,
  LASER_X,
  LENS_R,
  MAG_SENSOR_DISTANCES,
  MAG_SENSOR_HALF,
  PANEL_CORNER,
  PANEL_FRAME,
  PANEL_GAP,
  PANEL_H,
  PANEL_W,
  PARTS,
  SOLAR_PANELS_M,
  SPEC_HEAD_AT,
  SPEC_HEAD_HALF_LENGTH,
  SPEC_HEAD_HALF_WIDTH,
  TANK_CENTRES,
  TANK_R,
  TANK_WINDOW_R,
  TANK_WINDOW_X,
  TANK_WINDOW_Y,
  THRUSTER_EXIT,
  THRUSTER_HALF_SPAN,
  THRUSTER_TOP,
  THRUSTER_XS,
  YOKE_END,
} from './spacecraft-model';

/** Every shape of the spacecraft as a Path2D in model metres. See getSpacecraftPaths(). */
export interface SpacecraftPaths {
  /** All ten panels, each as a rounded rectangle. */
  panels: Path2D;
  /** Full detail: the cell areas inside the frames, and the grid lines between the cells. */
  cells: Path2D;
  gridFine: Path2D;
  /** Diagonal "glint" bands on the cells (restrained two-tone shading). */
  sheen: Path2D;
  hinges: Path2D;
  yokes: Path2D;
  yokeBars: Path2D;
  yokesSimple: Path2D;
  drives: Path2D;
  magSensors: Path2D;
  magSensorCaps: Path2D;
  specHead: Path2D;
  specDetector: Path2D;
  thrusterPlate: Path2D;
  thrusterNozzles: Path2D;
  thrusterThroats: Path2D;
  thrusterBlock: Path2D;
  imagerBracket: Path2D;
  imagerCameras: Path2D;
  imagerLenses: Path2D;
  imagerGlints: Path2D;
  laserBase: Path2D;
  laserTube: Path2D;
  laserTubeShade: Path2D;
  laserHood: Path2D;
  laserAperture: Path2D;
  laserSimple: Path2D;
  bodyOuter: Path2D;
  bodyInner: Path2D;
  bodyGlint: Path2D;
  radiators: Path2D;
  louvres: Path2D;
  tankWindow: Path2D;
  tanks: Path2D;
  tankGlints: Path2D;
  dishShadow: Path2D;
  dish: Path2D;
  dishBowl: Path2D;
  dishBowlLit: Path2D;
  dishStruts: Path2D;
  dishFeed: Path2D;
  dishFeedTip: Path2D;
  /** Selection outline of every part, and the same outline cut out of a huge rectangle. */
  outlines: Record<ComponentId, Path2D>;
  haloClips: Record<ComponentId, Path2D>;
}

let cachedPaths: SpacecraftPaths | null = null;

/** The outline of one cross-shaped wing, `margin` metres outside its panels. */
function addWingOutline(path: Path2D, side: number, margin: number): void {
  const x0 = side * (YOKE_END - margin);
  const x1 = side * (YOKE_END + PANEL_W + PANEL_GAP - margin);
  const x2 = side * (YOKE_END + 2 * PANEL_W + PANEL_GAP + margin);
  const x3 = side * (HALF_LENGTH + margin);
  const y0 = -HALF_WIDTH - margin;
  const y1 = -PANEL_H / 2 - margin;
  const y2 = PANEL_H / 2 + margin;
  const y3 = HALF_WIDTH + margin;
  addPolygon(path, [
    [x0, y1],
    [x1, y1],
    [x1, y0],
    [x2, y0],
    [x2, y1],
    [x3, y1],
    [x3, y2],
    [x2, y2],
    [x2, y3],
    [x1, y3],
    [x1, y2],
    [x0, y2],
  ]);
}

/**
 * Adds the selection outline of one part to `path`: a simple shape around the
 * part. Small parts get a little air (about 0.2 m), so that a thick outline does
 * not cover the very thing it points at.
 */
function addOutline(path: Path2D, component: ComponentId): void {
  const air = 0.2;
  switch (component) {
    case 'solar-arrays':
      addWingOutline(path, 1, 0.1);
      addWingOutline(path, -1, 0.1);
      break;
    case 'hall-thrusters':
      addRoundRect(
        path,
        -THRUSTER_HALF_SPAN - air,
        THRUSTER_TOP - air,
        THRUSTER_HALF_SPAN * 2 + 2 * air,
        THRUSTER_EXIT - THRUSTER_TOP + 2 * air,
        air,
      );
      break;
    case 'xenon-tanks':
      addCircle(path, TANK_WINDOW_X, TANK_WINDOW_Y, TANK_WINDOW_R + 0.15);
      break;
    case 'antenna':
      addCircle(path, DISH_X, DISH_Y, DISH_R + 0.15);
      break;
    case 'imager':
      addRoundRect(
        path,
        IMAGER_X - air,
        IMAGER_Y - air,
        IMAGER_W + 2 * air,
        IMAGER_H + 2 * air,
        air,
      );
      break;
    case 'laser':
      addRoundRect(
        path,
        LASER_X - air,
        LASER_SHADE_TIP - air,
        LASER_W + 2 * air,
        LASER_BASE_BOTTOM - LASER_SHADE_TIP + 2 * air,
        air,
      );
      break;
    case 'spectrometer':
      addPill(
        path,
        boomX(1, 0.25),
        boomY(0.25),
        boomX(1, BOOM_LENGTH),
        boomY(BOOM_LENGTH),
        SPEC_HEAD_HALF_WIDTH + air,
      );
      break;
    case 'magnetometer':
      addPill(
        path,
        boomX(-1, 0.25),
        boomY(0.25),
        boomX(-1, BOOM_LENGTH - 0.05),
        boomY(BOOM_LENGTH - 0.05),
        MAG_SENSOR_HALF + air,
      );
      break;
    case 'bus':
      addRoundRect(
        path,
        -BODY_HALF_W - 0.13,
        -BODY_HALF_L - 0.13,
        BODY_HALF_W * 2 + 0.26,
        BODY_HALF_L * 2 + 0.26,
        BODY_CORNER + 0.13,
      );
      break;
  }
}

function buildPaths(): SpacecraftPaths {
  // --- Wings ---------------------------------------------------------------
  const panels = new Path2D();
  const cells = new Path2D();
  const gridFine = new Path2D();
  const sheen = new Path2D();
  for (const panel of SOLAR_PANELS_M) {
    addRoundRect(panels, panel.x, panel.y, panel.width, panel.height, PANEL_CORNER);

    const left = panel.x + PANEL_FRAME;
    const top = panel.y + PANEL_FRAME;
    const width = panel.width - 2 * PANEL_FRAME;
    const height = panel.height - 2 * PANEL_FRAME;
    cells.rect(left, top, width, height);
    for (let column = 1; column < GRID_FINE_COLS; column++) {
      const x = left + (width * column) / GRID_FINE_COLS;
      gridFine.moveTo(x, top);
      gridFine.lineTo(x, top + height);
    }
    for (let row = 1; row < GRID_FINE_ROWS; row++) {
      const y = top + (height * row) / GRID_FINE_ROWS;
      gridFine.moveTo(left, y);
      gridFine.lineTo(left + width, y);
    }
    // One slanted band of lighter blue per panel, the same way round on every panel.
    addPolygon(sheen, [
      [left + width * 0.5, top],
      [left + width * 0.74, top],
      [left + width * 0.44, top + height],
      [left + width * 0.2, top + height],
    ]);
  }

  const hinges = new Path2D();
  const yokes = new Path2D();
  const yokeBars = new Path2D();
  const yokesSimple = new Path2D();
  const drives = new Path2D();
  for (const side of [1, -1]) {
    // Small hinge tabs that bridge the gaps between neighbouring panels.
    const centreLeft = YOKE_END + PANEL_W;
    const outboardLeft = YOKE_END + 2 * PANEL_W + PANEL_GAP;
    for (const gapLeft of [centreLeft, outboardLeft]) {
      for (const y of [-0.62, 0.62]) {
        hinges.rect(side * (gapLeft + PANEL_GAP / 2) - 0.11, y - 0.09, 0.22, 0.18);
      }
    }
    const columnCentre = YOKE_END + PANEL_W + PANEL_GAP + PANEL_W / 2;
    for (const gapTop of [-PANEL_H / 2 - PANEL_GAP, PANEL_H / 2]) {
      for (const offset of [-0.85, 0.85]) {
        hinges.rect(
          side * (columnCentre + offset) - 0.09,
          gapTop + PANEL_GAP / 2 - 0.11,
          0.18,
          0.22,
        );
      }
    }

    // Yoke: two struts fanning out from the array drive on the body to the first
    // panel, with a cross bar (drawn at full detail only).
    yokes.moveTo(side * (DRIVE_END - 0.04), -0.1);
    yokes.lineTo(side * (YOKE_END + 0.02), -0.55);
    yokes.moveTo(side * (DRIVE_END - 0.04), 0.1);
    yokes.lineTo(side * (YOKE_END + 0.02), 0.55);
    yokeBars.moveTo(side * (YOKE_END - 0.32), -0.42);
    yokeBars.lineTo(side * (YOKE_END - 0.32), 0.42);
    yokesSimple.moveTo(side * BODY_HALF_W, 0);
    yokesSimple.lineTo(side * YOKE_END, 0);
    // The array drive: a small block on the side of the body that the yoke turns on.
    const driveWidth = 0.3;
    addRoundRect(
      drives,
      side > 0 ? DRIVE_END - driveWidth + 0.02 : -DRIVE_END - 0.02,
      -0.2,
      driveWidth,
      0.4,
      0.06,
    );
  }

  // --- Boom sensors ----------------------------------------------------------
  const magSensors = new Path2D();
  const magSensorCaps = new Path2D();
  for (const distance of MAG_SENSOR_DISTANCES) {
    const x = boomX(-1, distance);
    const y = boomY(distance);
    addTurnedRect(magSensors, x, y, MAG_SENSOR_HALF, MAG_SENSOR_HALF, boomCos(-1), BOOM_SIN);
    const cap = MAG_SENSOR_HALF - 0.05;
    addTurnedRect(magSensorCaps, x, y, cap, cap, boomCos(-1), BOOM_SIN);
  }
  const specHead = new Path2D();
  addTurnedRect(
    specHead,
    boomX(1, SPEC_HEAD_AT),
    boomY(SPEC_HEAD_AT),
    SPEC_HEAD_HALF_LENGTH,
    SPEC_HEAD_HALF_WIDTH,
    boomCos(1),
    BOOM_SIN,
  );
  const specDetector = new Path2D();
  addCircle(specDetector, boomX(1, SPEC_HEAD_AT + 0.02), boomY(SPEC_HEAD_AT + 0.02), 0.13);

  // --- Thrusters -------------------------------------------------------------
  const thrusterPlate = new Path2D();
  addRoundRect(
    thrusterPlate,
    -THRUSTER_HALF_SPAN,
    THRUSTER_TOP - 0.03,
    THRUSTER_HALF_SPAN * 2,
    0.16,
    0.04,
  );
  const thrusterNozzles = new Path2D();
  const thrusterThroats = new Path2D();
  for (const x of THRUSTER_XS) {
    addPolygon(thrusterNozzles, [
      [x - 0.13, THRUSTER_TOP + 0.1],
      [x + 0.13, THRUSTER_TOP + 0.1],
      [x + 0.21, THRUSTER_EXIT],
      [x - 0.21, THRUSTER_EXIT],
    ]);
    thrusterThroats.rect(x - 0.21, THRUSTER_EXIT - 0.1, 0.42, 0.1);
  }
  const thrusterBlock = new Path2D();
  addRoundRect(thrusterBlock, -1.0, THRUSTER_TOP, 2.0, THRUSTER_EXIT - THRUSTER_TOP, 0.06);

  // --- Imager ----------------------------------------------------------------
  const imagerBracket = new Path2D();
  addRoundRect(imagerBracket, IMAGER_X, IMAGER_Y, IMAGER_W, IMAGER_H, 0.07);
  const imagerCameras = new Path2D();
  const imagerLenses = new Path2D();
  const imagerGlints = new Path2D();
  for (const y of CAMERA_YS) {
    addRoundRect(imagerCameras, CAMERA_X - 0.19, y - 0.17, 0.38, 0.34, 0.05);
    addCircle(imagerLenses, CAMERA_X, y, LENS_R);
    addCircle(imagerGlints, CAMERA_X - 0.04, y - 0.04, 0.035);
  }

  // --- Laser transceiver -------------------------------------------------------
  const laserBase = new Path2D();
  addRoundRect(
    laserBase,
    LASER_X,
    LASER_BASE_TOP,
    LASER_W,
    LASER_BASE_BOTTOM - LASER_BASE_TOP,
    0.06,
  );
  const tubeLeft = LASER_X + 0.1;
  const tubeRight = LASER_X + LASER_W - 0.1;
  const tubeLength = LASER_BASE_TOP - LASER_TUBE_TOP + 0.04;
  const laserTube = new Path2D();
  laserTube.rect(tubeLeft, LASER_TUBE_TOP, tubeRight - tubeLeft, tubeLength);
  const laserTubeShade = new Path2D();
  const shadeLeft = tubeLeft + (tubeRight - tubeLeft) * 0.62;
  laserTubeShade.rect(shadeLeft, LASER_TUBE_TOP, tubeRight - shadeLeft, tubeLength);
  // The sunshade: a wider collar whose opening is cut at a slant.
  const laserHood = new Path2D();
  addPolygon(laserHood, [
    [tubeLeft - 0.05, LASER_TUBE_TOP + 0.06],
    [tubeRight + 0.05, LASER_TUBE_TOP + 0.06],
    [tubeRight + 0.05, LASER_SHADE_TIP],
    [tubeLeft - 0.05, LASER_SHADE_TIP + 0.17],
  ]);
  const laserAperture = new Path2D();
  addCircle(laserAperture, LASER_X + LASER_W / 2, LASER_TUBE_TOP - 0.1, 0.075);
  const laserSimple = new Path2D();
  addPolygon(laserSimple, [
    [LASER_X, LASER_BASE_BOTTOM],
    [LASER_X + LASER_W, LASER_BASE_BOTTOM],
    [LASER_X + LASER_W, LASER_SHADE_TIP],
    [LASER_X, LASER_SHADE_TIP + 0.17],
  ]);

  // --- Body --------------------------------------------------------------------
  const bodyOuter = new Path2D();
  addRoundRect(
    bodyOuter,
    -BODY_HALF_W,
    -BODY_HALF_L,
    BODY_HALF_W * 2,
    BODY_HALF_L * 2,
    BODY_CORNER,
  );
  const bodyInner = new Path2D();
  const innerLeft = -BODY_HALF_W + BODY_EDGE;
  const innerTop = -BODY_HALF_L + BODY_EDGE;
  addRoundRect(
    bodyInner,
    innerLeft,
    innerTop,
    (BODY_HALF_W - BODY_EDGE) * 2,
    (BODY_HALF_L - BODY_EDGE) * 2,
    BODY_CORNER - 0.05,
  );
  // A lighter facet of foil along the front-left: the second tone of the body.
  const bodyGlint = new Path2D();
  addPolygon(bodyGlint, [
    [innerLeft, innerTop],
    [-0.2, innerTop],
    [innerLeft, 0.35],
  ]);
  const radiators = new Path2D();
  const louvres = new Path2D();
  for (const side of [1, -1]) {
    const left = side > 0 ? 0.8 : -1.02;
    addRoundRect(radiators, left, 0.2, 0.22, 1.18, 0.04);
    for (let i = 1; i < 6; i++) {
      const y = 0.2 + (1.18 * i) / 6;
      louvres.moveTo(left + 0.035, y);
      louvres.lineTo(left + 0.185, y);
    }
  }

  // --- Xenon tanks ---------------------------------------------------------------
  const tankWindow = new Path2D();
  addCircle(tankWindow, TANK_WINDOW_X, TANK_WINDOW_Y, TANK_WINDOW_R);
  const tanks = new Path2D();
  const tankGlints = new Path2D();
  for (let i = 0; i + 1 < TANK_CENTRES.length; i += 2) {
    const x = TANK_CENTRES[i] as number;
    const y = TANK_CENTRES[i + 1] as number;
    addCircle(tanks, x, y, TANK_R);
    addCircle(tankGlints, x - 0.055, y - 0.06, 0.065);
  }

  // --- Dish --------------------------------------------------------------------
  const dishShadow = new Path2D();
  addCircle(dishShadow, DISH_X + 0.07, DISH_Y + 0.1, DISH_R);
  const dish = new Path2D();
  addCircle(dish, DISH_X, DISH_Y, DISH_R);
  const dishBowl = new Path2D();
  addCircle(dishBowl, DISH_X, DISH_Y, DISH_R * 0.87);
  const dishBowlLit = new Path2D();
  addCircle(dishBowlLit, DISH_X + 0.06, DISH_Y + 0.07, DISH_R * 0.8);
  const dishStruts = new Path2D();
  for (let i = 0; i < 3; i++) {
    const angle = Math.PI / 2 + (i * TAU) / 3;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    dishStruts.moveTo(DISH_X + cos * DISH_R * 0.88, DISH_Y + sin * DISH_R * 0.88);
    dishStruts.lineTo(DISH_X + cos * 0.12, DISH_Y + sin * 0.12);
  }
  const dishFeed = new Path2D();
  addCircle(dishFeed, DISH_X, DISH_Y, 0.18);
  const dishFeedTip = new Path2D();
  addCircle(dishFeedTip, DISH_X, DISH_Y, 0.09);

  // --- Selection outlines ----------------------------------------------------------
  const outlines = {} as Record<ComponentId, Path2D>;
  const haloClips = {} as Record<ComponentId, Path2D>;
  for (const part of PARTS) {
    const outline = new Path2D();
    addOutline(outline, part.id);
    outlines[part.id] = outline;
    // A huge rectangle plus the outline: clipped with the "evenodd" rule this
    // leaves everything EXCEPT the part, so the halo never tints the part itself.
    const clip = new Path2D();
    clip.rect(-60, -60, 120, 120);
    addOutline(clip, part.id);
    haloClips[part.id] = clip;
  }

  return {
    panels,
    cells,
    gridFine,
    sheen,
    hinges,
    yokes,
    yokeBars,
    yokesSimple,
    drives,
    magSensors,
    magSensorCaps,
    specHead,
    specDetector,
    thrusterPlate,
    thrusterNozzles,
    thrusterThroats,
    thrusterBlock,
    imagerBracket,
    imagerCameras,
    imagerLenses,
    imagerGlints,
    laserBase,
    laserTube,
    laserTubeShade,
    laserHood,
    laserAperture,
    laserSimple,
    bodyOuter,
    bodyInner,
    bodyGlint,
    radiators,
    louvres,
    tankWindow,
    tanks,
    tankGlints,
    dishShadow,
    dish,
    dishBowl,
    dishBowlLit,
    dishStruts,
    dishFeed,
    dishFeedTip,
    outlines,
    haloClips,
  };
}

/**
 * The Path2D objects of the spacecraft. They are built on the first call, which
 * must therefore happen in a browser, and reused ever after.
 */
export function getSpacecraftPaths(): SpacecraftPaths {
  if (cachedPaths === null) cachedPaths = buildPaths();
  return cachedPaths;
}
