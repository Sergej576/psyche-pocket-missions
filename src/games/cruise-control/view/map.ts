/**
 * CRUISE CONTROL - the journey map at the top of the picture.
 *
 * A schematic of the inner solar system, seen from above, drawn like a quiet
 * instrument: the Sun glows softly off the left edge, and the orbits of Earth,
 * Mars and asteroid Psyche sweep across as white hairlines around it. The route
 * spirals out from Earth (left, low) past Mars to the asteroid (right, high),
 * using the rules' own distance curve (sunDistanceAt), so the farther right the
 * spacecraft is, the less sunlight reaches it. A faint warm wash around the Sun
 * fades with distance to make that visible.
 *
 * Colour carries meaning only: the flown part of the route is blue (the player's
 * own path), the asteroid's ring amber (the goal), everything else white at a low
 * opacity.
 *
 * Not to scale (the briefing says so): the arcs are spread out so that all three
 * fit on a phone. Planets stay where the route meets them.
 */

import {
  drawEarth,
  drawMars,
  drawPsyche,
  drawSpacecraft,
  drawSun,
  SPACECRAFT_POINTS_M,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { cachedLinearGradient, type GradientStop, setFont } from '@/engine/draw';
import { TAU } from '@/engine/math';
import { createRng } from '@/engine/rng';
import { drawGlow, makeCanvas } from '@/engine/sprites';
import { CONFIG } from '../logic/config';
import type { CruiseState } from '../logic/sim';
import { sunDistanceAt } from '../logic/sim';
import type { Box } from './layout';
import { drawPlume } from './paint';
import { STRINGS } from './text';

/** Points along the route; enough for a smooth curve on the widest stage. */
const SAMPLES = 120;
/** Dots of the asteroid belt (decoration). */
const BELT_DOTS = 56;
const LABEL_SIZE = 12;
const FUTURE_DASH: number[] = [2, 4];
const RING_DASH: number[] = [2, 3];
const NO_DASH: number[] = [];
/** Height of the soft fade at the bottom of the map, where it meets the ribbon. */
const FADE_PX = 28;

// Colours, worked out once.
const ORBIT = rgba(UI_COLORS.fill, 0.13);
const ORBIT_GOAL = rgba(UI_COLORS.fill, 0.2);
const BELT = rgba(UI_COLORS.fill, 0.2);
const ROUTE_AHEAD = rgba(UI_COLORS.fill, 0.34);
const FLYBY_RING = rgba(UI_COLORS.highlight, 0.7);
/** Fades the bottom of the painted layer out (only the opacity of these counts). */
const FADE_STOPS: readonly GradientStop[] = [
  [0, rgba(UI_COLORS.space0, 0)],
  [1, rgba(UI_COLORS.space0, 1)],
];
/** Where the route meets Mars: the flyby happens at this share of the journey. */
const FLYBY_PROGRESS = CONFIG.sun.flybyProgress;
/** Distance of the thruster exit behind the centre of the craft, in metres. */
const NOZZLE_M = SPACECRAFT_POINTS_M.thrusterExit.y;
const CRAFT_STYLE: SpacecraftStyle = { detail: 'low', arrayLight: 1 };

/** Live settings the map reacts to. */
export interface MapLook {
  readonly reducedMotion: boolean;
  readonly highContrast: boolean;
}

/** A point of the route, with the direction of travel there. */
interface RoutePoint {
  x: number;
  y: number;
}

/** The journey map. layout() on resize, draw() every frame. */
export class JourneyMap {
  private box: Box = { x: 0, y: 0, w: 0, h: 0 };
  private paint: Box = { x: 0, y: 0, w: 0, h: 0 };
  private sunX = 0;
  private sunY = 0;
  private sunR = 0;
  private r1 = 0;
  private r3 = 0;
  private theta0 = 0;
  private theta1 = 0;
  private readonly pathX = new Float32Array(SAMPLES + 1);
  private readonly pathY = new Float32Array(SAMPLES + 1);
  private readonly beltX = new Float32Array(BELT_DOTS);
  private readonly beltY = new Float32Array(BELT_DOTS);
  private readonly beltSize = new Float32Array(BELT_DOTS);
  private glowStops: readonly GradientStop[] = [];
  private readonly mars: RoutePoint = { x: 0, y: 0 };
  private readonly craft: RoutePoint = { x: 0, y: 0 };
  private readonly ahead: RoutePoint = { x: 0, y: 0 };
  private readonly pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
  /**
   * Everything that never moves (sunlight, belt, orbits, the Sun, the dashed route
   * and the names), painted once per layout: a frame only copies it.
   */
  private layer: HTMLCanvasElement | null = null;
  private layerContrast = false;
  private density = 1;

  /**
   * Fits the map into `box`. The sunlight and the orbits may paint beyond it into
   * `paint` (the whole width, up to the timeline), so that no hard edge shows.
   * `density` is the canvas's pixel density. Called on resize; may create objects.
   */
  layout(box: Box, paint: Box, density: number): void {
    this.box = box;
    this.paint = paint;
    this.density = Math.max(1, Math.min(2, density));
    this.releaseLayer();
    const { x, y, w, h } = box;
    // The Sun sits off the left edge; the route runs from low left to high right.
    this.sunX = x - w * 0.16;
    this.sunY = y + h * 0.52;
    this.sunR = Math.max(8, Math.min(h * 0.11, 18));
    const earthX = x + w * 0.15;
    const earthY = y + h * 0.8;
    const psycheX = x + w * 0.87;
    const psycheY = y + h * 0.24;
    this.r1 = Math.hypot(earthX - this.sunX, earthY - this.sunY);
    this.r3 = Math.hypot(psycheX - this.sunX, psycheY - this.sunY);
    this.theta0 = Math.atan2(earthY - this.sunY, earthX - this.sunX);
    this.theta1 = Math.atan2(psycheY - this.sunY, psycheX - this.sunX);
    for (let i = 0; i <= SAMPLES; i++) {
      this.point(i / SAMPLES, this.craft);
      this.pathX[i] = this.craft.x;
      this.pathY[i] = this.craft.y;
    }
    this.point(FLYBY_PROGRESS, this.mars);

    // The main belt: a loose ring of dots around the asteroid's orbit.
    const rng = createRng(1852);
    for (let i = 0; i < BELT_DOTS; i++) {
      const r = this.radiusAt(rng.range(2.25, 3.35));
      const a = rng.range(-1.2, 1.2);
      this.beltX[i] = this.sunX + Math.cos(a) * r;
      this.beltY[i] = this.sunY + Math.sin(a) * r;
      this.beltSize[i] = rng.range(0.6, 1.2);
    }

    // Sunlight spreads out: a faint wash near the Sun, nothing at the asteroid.
    const far = this.r3 * 1.05;
    this.glowStops = [
      [0, rgba(WORLD_COLORS.sun, 0.15)],
      [this.r1 / far, rgba(WORLD_COLORS.sun, 0.05)],
      [this.radiusAt(1.5) / far, rgba(WORLD_COLORS.sun, 0.022)],
      [this.radiusAt(2.2) / far, rgba(WORLD_COLORS.sun, 0.008)],
      [1, rgba(WORLD_COLORS.sun, 0)],
    ];
  }

  /** Draws the map for the present state. */
  draw(g: CanvasRenderingContext2D, state: CruiseState, _time: number, look: MapLook): void {
    const { w, h } = this.box;
    if (!(w > 0) || !(h > 0)) return;
    const area = this.paint;
    if (this.layer === null || this.layerContrast !== look.highContrast) this.paintLayer(look);
    g.save();
    g.beginPath();
    g.rect(area.x, area.y, area.w, area.h);
    g.clip();
    if (this.layer !== null) g.drawImage(this.layer, area.x, area.y, area.w, area.h);

    // The flown part of the route: the player's own path, a thin blue line over the dashes.
    this.point(state.progress, this.craft);
    const last = Math.min(SAMPLES, Math.floor(state.progress * SAMPLES));
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    g.moveTo(this.pathX[0] as number, this.pathY[0] as number);
    for (let i = 1; i <= last; i++) g.lineTo(this.pathX[i] as number, this.pathY[i] as number);
    g.lineTo(this.craft.x, this.craft.y);
    g.strokeStyle = UI_COLORS.accentText;
    g.lineWidth = look.highContrast ? 2.5 : 1.5;
    g.stroke();

    // Planets on top of the route.
    const small = h < 130;
    drawEarth(g, this.pathX[0] as number, this.pathY[0] as number, small ? 4 : 5);
    drawMars(g, this.mars.x, this.mars.y, small ? 4 : 5, MARS_LOOK);
    drawPsyche(
      g,
      this.pathX[SAMPLES] as number,
      this.pathY[SAMPLES] as number,
      small ? 5 : 7,
      PSYCHE_LOOK,
    );
    if (state.flyby.stage !== 'departing' && state.flyby.stage !== 'done') {
      // The flyby: a target on the way, a fine dashed amber ring until it has happened.
      g.setLineDash(RING_DASH);
      g.strokeStyle = look.highContrast ? UI_COLORS.highlight : FLYBY_RING;
      g.lineWidth = look.highContrast ? 1.5 : 1;
      g.beginPath();
      g.arc(this.mars.x, this.mars.y, 10, 0, TAU);
      g.stroke();
      g.setLineDash(NO_DASH);
    }

    this.drawCraft(g, state);
    g.restore();
  }

  /** Frees the painted layer (call when the game ends). */
  dispose(): void {
    this.releaseLayer();
  }

  // -------------------------------------------------------------------------

  private releaseLayer(): void {
    if (this.layer !== null) {
      // A zero-size canvas gives its pixel memory back at once.
      this.layer.width = 0;
      this.layer.height = 0;
    }
    this.layer = null;
  }

  /** Paints the parts of the map that never move into the cached layer. */
  private paintLayer(look: MapLook): void {
    this.releaseLayer();
    const area = this.paint;
    if (!(area.w > 0) || !(area.h > 0)) return;
    this.layerContrast = look.highContrast;
    this.layer = makeCanvas(
      area.w,
      area.h,
      (c) => {
        c.translate(-area.x, -area.y);
        this.paintStatic(c, look);
      },
      this.density,
    );
  }

  private paintStatic(c: CanvasRenderingContext2D, look: MapLook): void {
    const { x, w } = this.box;
    const area = this.paint;
    const contrast = look.highContrast;
    // Sunlight, fading with distance.
    const glow = c.createRadialGradient(
      this.sunX,
      this.sunY,
      0,
      this.sunX,
      this.sunY,
      this.r3 * 1.05,
    );
    for (const [offset, color] of this.glowStops) glow.addColorStop(offset, color);
    c.fillStyle = glow;
    c.fillRect(area.x, area.y, area.w, area.h);

    // Asteroid belt.
    c.fillStyle = BELT;
    for (let i = 0; i < BELT_DOTS; i++) {
      const size = this.beltSize[i] as number;
      c.fillRect(this.beltX[i] as number, this.beltY[i] as number, size, size);
    }

    // Orbits: hairlines; the asteroid's, where the journey ends, a little clearer.
    c.lineWidth = contrast ? 1.5 : 1;
    c.strokeStyle = contrast ? UI_COLORS.lineStrong : ORBIT;
    this.orbit(c, this.r1);
    this.orbit(c, this.radiusAt(1.5));
    c.strokeStyle = contrast ? UI_COLORS.lineStrong : ORBIT_GOAL;
    this.orbit(c, this.r3);
    drawSun(c, this.sunX, this.sunY, this.sunR);

    // The whole route, in fine dashes: the flown part is drawn over it every frame.
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(this.pathX[0] as number, this.pathY[0] as number);
    for (let i = 1; i <= SAMPLES; i++) c.lineTo(this.pathX[i] as number, this.pathY[i] as number);
    c.setLineDash(FUTURE_DASH);
    c.strokeStyle = contrast ? UI_COLORS.text2 : ROUTE_AHEAD;
    c.lineWidth = contrast ? 1.5 : 1;
    c.stroke();
    c.setLineDash(NO_DASH);

    // Everything above fades out softly towards the ribbon instead of ending in an edge.
    const bottom = area.y + area.h;
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = cachedLinearGradient(
      c,
      'cc-map-fade',
      0,
      bottom - FADE_PX,
      0,
      bottom,
      FADE_STOPS,
    );
    c.fillRect(area.x, bottom - FADE_PX, area.w, FADE_PX);
    c.globalCompositeOperation = 'source-over';

    // The goal: a thin amber ring around the asteroid. Then the names.
    const earthX = this.pathX[0] as number;
    const earthY = this.pathY[0] as number;
    const psycheX = this.pathX[SAMPLES] as number;
    const psycheY = this.pathY[SAMPLES] as number;
    c.strokeStyle = UI_COLORS.highlight;
    c.lineWidth = contrast ? 1.5 : 1;
    c.beginPath();
    c.arc(psycheX, psycheY, 12, 0, TAU);
    c.stroke();
    setFont(c, LABEL_SIZE, 500, FONTS.body);
    c.textAlign = 'left';
    c.textBaseline = 'top';
    c.fillStyle = contrast ? UI_COLORS.text1 : UI_COLORS.text2;
    c.fillText(STRINGS['map.earth'], earthX - 11, earthY + 9);
    c.fillText(STRINGS['map.mars'], this.mars.x - 10, this.mars.y + 12);
    c.textBaseline = 'bottom';
    const psycheLabel = STRINGS['map.psyche'];
    const labelWidth = c.measureText(psycheLabel).width;
    c.fillText(psycheLabel, Math.min(psycheX - labelWidth / 2, x + w - labelWidth), psycheY - 15);
  }

  /** Screen radius of an orbit at `au` (1 = Earth, 3 = the asteroid). */
  private radiusAt(au: number): number {
    return this.r1 + ((this.r3 - this.r1) * (au - 1)) / 2;
  }

  /** Screen position of the route after `progress` of the journey. */
  private point(progress: number, out: RoutePoint): void {
    const p = Math.min(1, Math.max(0, progress));
    const r = this.radiusAt(sunDistanceAt(p));
    const a = this.theta0 + (this.theta1 - this.theta0) * p;
    out.x = this.sunX + Math.cos(a) * r;
    out.y = this.sunY + Math.sin(a) * r;
  }

  private orbit(g: CanvasRenderingContext2D, radius: number): void {
    g.beginPath();
    g.arc(this.sunX, this.sunY, radius, -1.4, 1.4);
    g.stroke();
  }

  /** The spacecraft on the route, nose along the direction of travel. */
  private drawCraft(g: CanvasRenderingContext2D, state: CruiseState): void {
    const at = this.craft;
    this.point(state.progress + 0.01, this.ahead);
    const heading = Math.atan2(this.ahead.y - at.y, this.ahead.x - at.x);
    // A faint, steady halo in the player's blue, so the small craft is easy to find.
    drawGlow(g, at.x, at.y, 10, WORLD_COLORS.ion, 0.16);
    const pose = this.pose;
    pose.x = at.x;
    pose.y = at.y;
    pose.scale = this.box.h < 130 ? 0.85 : 1;
    // rotation 0 flies up the screen; the heading angle is measured from "right".
    const rotation = heading + Math.PI / 2;
    pose.rotation = rotation;
    if (state.thrustFactor > 0) {
      const back = NOZZLE_M * pose.scale;
      drawPlume(
        g,
        at.x - Math.sin(rotation) * back,
        at.y + Math.cos(rotation) * back,
        rotation,
        2.5,
        5 + 6 * state.thrustFactor,
        0.6,
      );
    }
    drawSpacecraft(g, pose, CRAFT_STYLE);
  }
}

const MARS_LOOK = { lightAngle: Math.PI, phase: 0.3 };
const PSYCHE_LOOK = { lightAngle: Math.PI, detail: 'low' as const };
