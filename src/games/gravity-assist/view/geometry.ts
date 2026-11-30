/**
 * GRAVITY ASSIST view: everything the scene draws, worked out in screen pixels.
 *
 * Once per simulation step the game calls update() with the rules' state. This
 * class turns it into ready-to-draw numbers: the predicted path, the two edges of
 * the uncertainty ribbon, the star bands next to Mars, the flyby point and the
 * spacecraft. The painter (scene.ts) only reads these fields, so drawing a frame
 * computes nothing about orbits.
 *
 * All buffers are created once; update() creates no objects.
 */

import type { Vec2 } from '@/engine/api';
import { clamp } from '@/engine/math';
import {
  type AimBands,
  ATMOSPHERE_RADIUS_KM,
  aimBands,
  closestPointForAim,
  HANDS_OFF_DISTANCE_KM,
  MARS_RADIUS_KM,
  marsTravelDirection,
  type State,
  sampleDisplayedPath,
} from '../logic/sim';
import { Projection } from './projection';

/** Points along the predicted path. */
const PATH_POINTS = 72;
/** Points along each edge of the uncertainty ribbon. */
const EDGE_POINTS = 48;
/** Points along each star band. */
const BAND_POINTS = 14;
/** Points of the flown path that are remembered (one every TRAIL_EVERY steps). */
const TRAIL_POINTS = 420;
/** One point of the flown path is kept every this many steps. */
const TRAIL_EVERY = 4;
/** Below this half-width (km) the ribbon is too thin to be worth drawing. */
const MIN_RIBBON_KM = 25;
/** Aim offsets beyond this (km) are cut off when sampling a band: far off any phone screen. */
const BAND_CAP_KM = 60_000;
/** The bands follow the approach while the spacecraft is farther out than this many aim offsets. */
const BAND_FREEZE_RATIO = 4;
/** Recent flyby-point positions kept for its motion trail. */
const MARKER_TRAIL = 18;

/** A polyline in screen px: x0, y0, x1, y1, ... with `count` points. */
export interface Polyline {
  readonly points: Float32Array;
  count: number;
}

function polyline(points: number): Polyline {
  return { points: new Float32Array(points * 2), count: 0 };
}

/** Index of the point of a km polyline that is closest to Mars. */
function closestIndex(points: readonly number[], count: number): number {
  let best = 0;
  let bestSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const x = points[i * 2] as number;
    const y = points[i * 2 + 1] as number;
    const sq = x * x + y * y;
    if (sq < bestSq) {
      bestSq = sq;
      best = i;
    }
  }
  return best;
}

/** Screen-space picture of the current moment of a flyby. */
export class SceneGeometry {
  readonly projection = new Projection();

  // --- Mars and the fixed rings ---------------------------------------------------
  marsRadius = 0;
  atmosphereRadius = 0;
  handsOffRadius = 0;
  /** Mars's direction of travel on screen (unit vector). */
  readonly travel: Vec2 = { x: 0, y: -1 };
  /** 1 when "behind Mars" (the good side) is screen left, -1 when it is screen right. */
  goodSide: 1 | -1 = 1;

  // --- Paths ------------------------------------------------------------------------
  /** The predicted path from the spacecraft on (empty when there is none). */
  readonly path = polyline(PATH_POINTS);
  /** Index of the point of `path` nearest to Mars (the predicted flyby point). */
  pathClosest = 0;
  /** True when the predicted path ends on the ground. */
  pathHitsGround = false;
  /** The two edges of the uncertainty ribbon, each cut off at its own flyby point. */
  readonly ribbonLow = polyline(EDGE_POINTS);
  readonly ribbonHigh = polyline(EDGE_POINTS);
  ribbonVisible = false;
  /** Ends of the ribbon at Mars: where its two edges come closest. */
  readonly mouthLow: Vec2 = { x: 0, y: 0 };
  readonly mouthHigh: Vec2 = { x: 0, y: 0 };

  // --- Bands ------------------------------------------------------------------------
  readonly band3 = polyline(BAND_POINTS);
  readonly band2 = polyline(BAND_POINTS);
  readonly band1 = polyline(BAND_POINTS);
  /** Where the stage's target pass lies (the best one, or the real one on flight day). */
  readonly target: Vec2 = { x: 0, y: 0 };
  bands: AimBands | null = null;
  /** The bands stop following the approach once the engine is locked. */
  bandsFrozen = false;

  // --- Flyby point --------------------------------------------------------------------
  /** Predicted flyby point (clamped into the safe area when it lies off screen). */
  readonly marker: Vec2 = { x: 0, y: 0 };
  /** True when the real flyby point lies outside the safe area. */
  markerOffscreen = false;
  /** Direction from Mars towards the flyby point (unit vector), for placing its label. */
  readonly markerOut: Vec2 = { x: 1, y: 0 };
  /** Recent marker positions, newest first. */
  readonly markerTrail = new Float32Array(MARKER_TRAIL * 2);
  markerTrailCount = 0;

  // --- Spacecraft ---------------------------------------------------------------------
  /** The spacecraft at the last two steps (km), for smooth drawing between steps. */
  readonly shipKm: Vec2 = { x: 0, y: 0 };
  readonly shipKmBefore: Vec2 = { x: 0, y: 0 };
  /** Direction of motion on screen at the latest step, radians (0 = right, clockwise). */
  shipHeading = -Math.PI / 2;

  // --- Flown path -------------------------------------------------------------------
  /** Km positions of the flown path, oldest first. */
  readonly trailKm = new Float64Array(TRAIL_POINTS * 2);
  trailCount = 0;
  private trailTick = 0;

  // --- Scratch ------------------------------------------------------------------------
  private readonly kmPath: number[] = new Array<number>(PATH_POINTS * 2).fill(0);
  private readonly kmEdge: number[] = new Array<number>(EDGE_POINTS * 2).fill(0);
  private readonly point: Vec2 = { x: 0, y: 0 };
  private readonly other: Vec2 = { x: 0, y: 0 };
  private safeLeft = 0;
  private safeTop = 0;
  private safeRight = 0;
  private safeBottom = 0;

  /** The drawable area changed: places Mars and sizes everything again. */
  layout(safe: { x: number; y: number; width: number; height: number }): void {
    this.projection.fit(safe);
    this.safeLeft = safe.x;
    this.safeTop = safe.y;
    this.safeRight = safe.x + safe.width;
    this.safeBottom = safe.y + safe.height;
    this.marsRadius = this.projection.radius(MARS_RADIUS_KM);
    this.atmosphereRadius = this.projection.radius(ATMOSPHERE_RADIUS_KM);
    this.handsOffRadius = this.projection.radius(HANDS_OFF_DISTANCE_KM);
    this.markerTrailCount = 0;
  }

  /** A new approach: forgets the flown path and works out the stage's bands. */
  startStage(state: Readonly<State>): void {
    this.bands = aimBands(state.stage);
    this.bandsFrozen = false;
    marsTravelDirection(state.stage, this.travel);
    this.goodSide = state.stage.marsSide === 1 ? 1 : -1;
    this.trailCount = 0;
    this.trailTick = 0;
    this.markerTrailCount = 0;
    this.shipKm.x = state.ship.x;
    this.shipKm.y = state.ship.y;
    this.shipKmBefore.x = state.ship.x;
    this.shipKmBefore.y = state.ship.y;
    this.update(state, true);
  }

  /**
   * Recomputes the picture from the state after a simulation step. `stepped` is
   * false when nothing moved (a fresh layout): the flown path then gets no point.
   */
  update(state: Readonly<State>, stepped: boolean): void {
    const ship = state.ship;
    if (stepped) {
      this.shipKmBefore.x = this.shipKm.x;
      this.shipKmBefore.y = this.shipKm.y;
      this.shipKm.x = ship.x;
      this.shipKm.y = ship.y;
      this.recordTrail(ship.x, ship.y);
    }
    this.updateHeading(state);

    const live = state.phase === 'approach' || state.phase === 'swing-by';
    if (!live) {
      this.path.count = 0;
      this.ribbonVisible = false;
      return;
    }
    if (state.phase !== 'approach') this.bandsFrozen = true;
    // The bands are worked out from where the spacecraft is now. Once it is no longer
    // far out compared with its aim (late in the approach, or abeam of Mars after a
    // very wide miss) they would swing about, so they stay where they last were.
    const reach = Math.max(Math.abs(state.estimate.aimKm), state.stage.bestAimKm);
    if (!this.bandsFrozen && ship.distanceKm > BAND_FREEZE_RATIO * reach) this.updateBands(state);

    // The predicted path (during the swing-by the estimate is exact, so it is the true path).
    const count = sampleDisplayedPath(state, this.kmPath, PATH_POINTS, 0);
    this.pathClosest = closestIndex(this.kmPath, count);
    this.pathHitsGround = state.estimate.periapsisKm < MARS_RADIUS_KM;
    this.path.count = this.projection.projectAll(this.kmPath, count, this.path.points);

    this.updateRibbon(state);
    this.updateMarker(state, count);
  }

  /** Writes the spacecraft's screen position between the last two steps (0 <= alpha < 1). */
  shipScreen(alpha: number, out: Vec2): Vec2 {
    const x = this.shipKmBefore.x + (this.shipKm.x - this.shipKmBefore.x) * alpha;
    const y = this.shipKmBefore.y + (this.shipKm.y - this.shipKmBefore.y) * alpha;
    return this.projection.toScreen(x, y, out);
  }

  /** Writes the screen position of point `index` of the flown path. */
  trailScreen(index: number, out: Vec2): Vec2 {
    return this.projection.toScreen(
      this.trailKm[index * 2] as number,
      this.trailKm[index * 2 + 1] as number,
      out,
    );
  }

  /** Moves the cosmetic spacecraft after the rules have stopped it (the outro). */
  coastTo(xKm: number, yKm: number): void {
    this.shipKmBefore.x = this.shipKm.x;
    this.shipKmBefore.y = this.shipKm.y;
    this.shipKm.x = xKm;
    this.shipKm.y = yKm;
  }

  private recordTrail(x: number, y: number): void {
    this.trailTick += 1;
    if (this.trailTick < TRAIL_EVERY && this.trailCount > 0) return;
    this.trailTick = 0;
    if (this.trailCount >= TRAIL_POINTS) {
      this.trailKm.copyWithin(0, 2);
      this.trailCount -= 1;
    }
    this.trailKm[this.trailCount * 2] = x;
    this.trailKm[this.trailCount * 2 + 1] = y;
    this.trailCount += 1;
  }

  /** Direction of motion as it appears on screen (the fisheye bends directions far out). */
  private updateHeading(state: Readonly<State>): void {
    const ship = state.ship;
    const speed = Math.sqrt(ship.vx * ship.vx + ship.vy * ship.vy);
    if (!(speed > 0)) return;
    // Look 150 km ahead along the motion and see where that lands on screen.
    const ahead = 150 / speed;
    const here = this.projection.toScreen(ship.x, ship.y, this.point);
    const hx = here.x;
    const hy = here.y;
    const there = this.projection.toScreen(
      ship.x + ship.vx * ahead,
      ship.y + ship.vy * ahead,
      this.other,
    );
    const dx = there.x - hx;
    const dy = there.y - hy;
    if (dx * dx + dy * dy > 1e-8) this.shipHeading = Math.atan2(dy, dx);
  }

  private updateBands(state: Readonly<State>): void {
    const bands = this.bands;
    if (bands === null) return;
    this.sampleBand(state, bands.threeStarsNearKm, bands.threeStarsFarKm, this.band3);
    this.sampleBand(state, bands.twoStarsNearKm, bands.twoStarsFarKm, this.band2);
    this.sampleBand(state, bands.oneStarNearKm, bands.oneStarFarKm, this.band1);
    const target = closestPointForAim(state, state.stage.targetAimKm, this.point);
    this.projection.toScreen(target.x, target.y, this.target);
  }

  private sampleBand(state: Readonly<State>, nearKm: number, farKm: number, out: Polyline): void {
    const far = Math.min(farKm, BAND_CAP_KM);
    const points = out.points;
    for (let i = 0; i < BAND_POINTS; i++) {
      // Spaced more tightly near Mars, where the band is drawn large.
      const t = i / (BAND_POINTS - 1);
      const aim = nearKm + (far - nearKm) * t * t;
      const at = closestPointForAim(state, aim, this.point);
      const screen = this.projection.toScreen(at.x, at.y, this.other);
      points[i * 2] = screen.x;
      points[i * 2 + 1] = screen.y;
    }
    out.count = BAND_POINTS;
  }

  private updateRibbon(state: Readonly<State>): void {
    const halfWidth = state.estimate.halfWidthKm;
    this.ribbonVisible = state.phase === 'approach' && halfWidth >= MIN_RIBBON_KM;
    if (!this.ribbonVisible) return;
    const aim = state.estimate.aimKm;
    this.sampleEdge(state, aim - halfWidth, this.ribbonLow, this.mouthLow);
    this.sampleEdge(state, aim + halfWidth, this.ribbonHigh, this.mouthHigh);
  }

  /** One edge of the ribbon, from the spacecraft to that edge's own flyby point. */
  private sampleEdge(state: Readonly<State>, aimKm: number, out: Polyline, mouth: Vec2): void {
    const shown = state.estimate.aimKm;
    const count = sampleDisplayedPath(state, this.kmEdge, EDGE_POINTS, aimKm - shown);
    const closest = closestIndex(this.kmEdge, count);
    out.count = this.projection.projectAll(this.kmEdge, closest + 1, out.points);
    mouth.x = out.points[closest * 2] as number;
    mouth.y = out.points[closest * 2 + 1] as number;
  }

  private updateMarker(state: Readonly<State>, count: number): void {
    const marker = this.marker;
    if (this.pathHitsGround || count < 2) {
      // On a collision course the flyby point is where the path meets the ground.
      const last = Math.max(0, this.path.count - 1);
      marker.x = this.path.points[last * 2] as number;
      marker.y = this.path.points[last * 2 + 1] as number;
    } else {
      const at = closestPointForAim(state, state.estimate.aimKm, this.point);
      this.projection.toScreen(at.x, at.y, marker);
    }
    const dx = marker.x - this.projection.cx;
    const dy = marker.y - this.projection.cy;
    const length = Math.sqrt(dx * dx + dy * dy);
    if (length > 1e-6) {
      this.markerOut.x = dx / length;
      this.markerOut.y = dy / length;
    }

    // Keep the marker on screen: an arrow at the edge then points towards it.
    const margin = 14;
    const clampedX = clamp(marker.x, this.safeLeft + margin, this.safeRight - margin);
    const clampedY = clamp(marker.y, this.safeTop + margin, this.safeBottom - margin);
    this.markerOffscreen = clampedX !== marker.x || clampedY !== marker.y;
    marker.x = clampedX;
    marker.y = clampedY;

    if (state.phase !== 'approach') return;
    const trail = this.markerTrail;
    const kept = Math.min(this.markerTrailCount, MARKER_TRAIL - 1);
    trail.copyWithin(2, 0, kept * 2);
    trail[0] = marker.x;
    trail[1] = marker.y;
    this.markerTrailCount = kept + 1;
  }
}
