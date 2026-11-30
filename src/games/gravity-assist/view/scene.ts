/**
 * GRAVITY ASSIST view: draws one frame of the flyby on the canvas.
 *
 * The picture is a quiet instrument view of space: hairlines, small sentence-case
 * read-outs and two colours that mean something.
 *   blue   (accentText)   what the player flies: the predicted course as one fine
 *                         line, the navigation uncertainty as a soft band around
 *                         it, and the flyby point
 *   amber  (highlight)    the goal: the corridor behind Mars where a pass earns stars
 *   green, orange, red    status only: a small dot next to a word, or a thin line
 *
 * What is on screen, back to front:
 *   space        a dark gradient and a few stars
 *   sides        a faint wash beside Mars where a pass ADDS speed (behind Mars) and
 *                a fainter one where it costs speed, each with a small label
 *   ring         the "hands off" distance: a dashed hairline around Mars
 *   corridor     where a pass earns one, two or three stars (the fine amber line
 *                inside the soft band is three)
 *   band         the navigation uncertainty: a soft blue band from the spacecraft
 *                to Mars that narrows as the estimate sharpens (THE picture of the game)
 *   Mars         large, half lit, slowly turning, with its direction of travel
 *   course       the predicted path: a fine line up to the flyby point, dashed after it
 *   flyby point  a small ring, with the forecast (boost, height and how far off the
 *                height may still be) on a plate beside it
 *   spacecraft   turned along its motion, swinging round to push when a nudge is held
 *
 * The painter only reads what SceneGeometry and the game have prepared; it keeps
 * its gradients and sprites between frames and creates no objects while drawing.
 */

import {
  drawMars,
  drawSpacecraft,
  type MarsOptions,
  SPACECRAFT_SIZE_M,
  type SpacecraftPose,
  type SpacecraftStyle,
} from '@/content/art';
import { gravityAssistContent } from '@/content/games/gravity-assist';
import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { Vec2, Viewport } from '@/engine/api';
import { rgba } from '@/engine/color';
import { arrowHead, fillRoundRect, fontString, measureCached, star } from '@/engine/draw';
import { clamp, TAU } from '@/engine/math';
import type { Particles } from '@/engine/particles';
import type { Shake } from '@/engine/shake';
import { createStarfield, type Starfield, type StarfieldDrawOptions } from '@/engine/starfield';
import type { ForecastRating, Phase } from '../logic/sim';
import type { Polyline, SceneGeometry } from './geometry';

const TEXT = gravityAssistContent.strings;

/** Everything the painter needs besides the geometry; the game keeps one and updates it. */
export interface SceneView {
  readonly geometry: SceneGeometry;
  phase: Phase;
  /** Seconds of cosmetic time (stops while paused). */
  time: number;
  /** Position between the last two simulation steps, 0..1. */
  alpha: number;
  /** Engine during the last step: -1 pushing left, 1 right, 0 off. */
  thrust: -1 | 0 | 1;
  /** Drawn rotation of the spacecraft (radians, 0 = flying up the screen). */
  craftRotation: number;
  /** Forecast of the shown flyby. */
  rating: ForecastRating;
  /** True while the uncertainty band touches the atmosphere. */
  atRisk: boolean;
  /** 0..1: how near the lock is in its last seconds (the hands-off ring warms up towards orange). */
  ringPulse: number;
  /** Flyby read-out, three lines (empty lines are skipped), and the tone of its first line. */
  readonly markerLines: [string, string, string];
  markerTone: 'good' | 'warn' | 'bad';
  /**
   * "Moved 6,200 km" while a nudge is held and shortly after, '' otherwise: how far
   * this nudge has moved the flyby point (the lesson of the game, in numbers).
   */
  movedText: string;
  /** Where the flyby point was when the current nudge began (shown as a faint ring with movedText). */
  readonly ghost: Vec2;
  /** "± 1,200 km": how far off the flyby point may still be, shown in its read-out ('' for none). */
  uncertaintyText: string;
  /** "182,000 km to Mars" beside the spacecraft. */
  distanceText: string;
  /** "Xenon low · 12%" (or "No xenon left") beside the spacecraft while the allowance runs low; '' otherwise. */
  xenonText: string;
  /** True when the xenon of this flyby is used up (the tag turns from a warning into a stop). */
  xenonEmpty: boolean;
  /** True on flight day: the real pass is marked on the corridor. */
  showRealPass: boolean;
  /** The picture leans in at closest approach: 1 = normal. */
  zoom: number;
  /** Rotation of Mars about its axis, radians. */
  marsSpin: number;
  /** Direction the sunlight comes from (canvas angle). */
  marsLight: number;
  /** 0..1: the spacecraft fades out at the end of a flyby. */
  shipAlpha: number;
  /** Band of the canvas (px) hidden by the intro banner or the flyby card; NaN when none. */
  coverTop: number;
  coverBottom: number;
  highContrast: boolean;
  reducedMotion: boolean;
  lowQuality: boolean;
  readonly particles: Particles;
  readonly shake: Shake;
}

/** Canvas text: the system font in sentence case, small and quiet. */
const FONT_LABEL = fontString(12, 500, FONTS.body);
const FONT_LABEL_STRONG = fontString(12, 600, FONTS.body);
const FONT_VALUE = fontString(15, 600, FONTS.display);

/** Dash patterns, made once: short and subtle. */
const NO_DASH: number[] = [];
const DASH_RING = [2, 5];
const DASH_AFTER = [3, 5];
const DASH_FAINT_BAND = [1, 5];
const DASH_GHOST = [2, 3];

/** Colours with transparency, worked out once (building them per frame would create strings). */
const PLATE = rgba(UI_COLORS.surface1, 0.9);
const PLATE_EDGE = rgba(UI_COLORS.text1, 0.1);
const LEADER = rgba(UI_COLORS.text1, 0.3);
const HALO = rgba(UI_COLORS.space0, 0.7);
const COURSE_BAND = rgba(UI_COLORS.accentText, 0.13);
const COURSE_BAND_STRONG = rgba(UI_COLORS.accentText, 0.32);
const RISK_BAND = rgba(UI_COLORS.bad, 0.13);
const RISK_BAND_STRONG = rgba(UI_COLORS.bad, 0.32);
const GOOD_ZONE_OUTER = rgba(UI_COLORS.good, 0);
const BAD_ZONE_OUTER = rgba(UI_COLORS.bad, 0);

/**
 * The washes beside Mars: half their opening (radians), how strong each is where
 * it touches the planet, and in how many slices it fades towards its two edges.
 */
const WEDGE_HALF_ANGLE = 1.1;
const GOOD_ZONE_ALPHA = 0.1;
const BAD_ZONE_ALPHA = 0.055;
const WEDGE_SLICES = 32;

/** How large the spacecraft is drawn: its width across the arrays, in px. */
const SHIP_WIDTH_PX = 30;
/** Room between the middle of the spacecraft and the words beside it, px. */
const SHIP_LABEL_GAP = 24;
/**
 * Strength of the drawn thruster plume while a nudge is held (1 would be full
 * thrust): about half as long and a little over half as bright as at full thrust.
 */
const PLUME_STRENGTH = 0.25;

/** The flyby point: radius of its ring, px. */
const MARKER_RADIUS = 6.5;
/** The read-out plate beside the flyby point: padding, corner radius and row heights, px. */
const PLATE_PAD_X = 10;
const PLATE_PAD_Y = 7;
const PLATE_RADIUS = 10;
const PLATE_FIRST_ROW = 20;
const PLATE_ROW = 16;
/** A status dot before a word: its radius, and the room it takes with the gap after it. */
const DOT_RADIUS = 3;
const DOT_SPACE = 11;
/** How quickly a label gives way while the course crosses it, and comes back (opacity per second). */
const LABEL_FADE_PER_SECOND = 4;

/** The labels of the scene, as written in the content (sentence case). */
const LABEL = {
  handsOff: TEXT['scene.handsOff'],
  marsMoves: TEXT['scene.marsMoves'],
  speedGain: TEXT['scene.speedGain'],
  speedLoss: TEXT['scene.speedLoss'],
  realPass: TEXT['scene.realPass'],
};

// --- Text with digits of equal width -----------------------------------------------------

/**
 * A canvas cannot ask a font for digits of equal width ("tabular numbers"), so a
 * figure that changes would make its label jitter. Text is therefore laid out once
 * per wording: every digit gets a cell as wide as the widest digit of the font,
 * and whatever stands between the digits keeps its own width. Drawing a label is
 * then one fillText per piece, at positions that do not move while the digits change.
 */
interface TextLayout {
  /** Single digits, and the runs of other characters between them. */
  readonly pieces: readonly string[];
  /** The middle of each piece, in px from the left end of the text. */
  readonly centres: readonly number[];
  readonly width: number;
}

const DIGITS = '0123456789';
/** Most wordings remembered at once, over all fonts. Reaching it empties the cache. */
const LAYOUT_LIMIT = 600;
const layouts = new Map<string, Map<string, TextLayout>>();
let layoutCount = 0;

/** The layout of `text` in `font` (made once, then remembered). Sets the context's font when it measures. */
function layoutText(g: CanvasRenderingContext2D, font: string, text: string): TextLayout {
  let byText = layouts.get(font);
  const known = byText?.get(text);
  if (known !== undefined) return known;
  if (layoutCount >= LAYOUT_LIMIT) {
    layouts.clear();
    layoutCount = 0;
    byText = undefined;
  }
  if (byText === undefined) {
    byText = new Map();
    layouts.set(font, byText);
  }

  g.font = font;
  let cell = 0;
  for (const digit of DIGITS) cell = Math.max(cell, measureCached(g, digit));
  const pieces: string[] = [];
  const centres: number[] = [];
  let width = 0;
  let run = '';
  for (const character of `${text}0`) {
    if (!DIGITS.includes(character)) {
      run += character;
      continue;
    }
    if (run !== '') {
      const runWidth = measureCached(g, run);
      pieces.push(run);
      centres.push(width + runWidth / 2);
      width += runWidth;
      run = '';
    }
    pieces.push(character);
    centres.push(width + cell / 2);
    width += cell;
  }
  // The digit added above only closed the last run: it is not part of the text.
  pieces.pop();
  centres.pop();
  width -= cell;

  const layout: TextLayout = { pieces, centres, width };
  byText.set(text, layout);
  layoutCount += 1;
  return layout;
}

/**
 * True when the segment from (x1, y1) to (x2, y2) touches the box: the two do not
 * lie apart along x, along y, or on the two sides of the segment's line.
 */
function segmentTouchesBox(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  left: number,
  top: number,
  right: number,
  bottom: number,
): boolean {
  if (Math.max(x1, x2) < left || Math.min(x1, x2) > right) return false;
  if (Math.max(y1, y2) < top || Math.min(y1, y2) > bottom) return false;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const a = dx * (top - y1) - dy * (left - x1);
  const b = dx * (top - y1) - dy * (right - x1);
  const c = dx * (bottom - y1) - dy * (left - x1);
  const d = dx * (bottom - y1) - dy * (right - x1);
  return !((a > 0 && b > 0 && c > 0 && d > 0) || (a < 0 && b < 0 && c < 0 && d < 0));
}

/** True when the polyline runs through the box. */
function lineTouchesBox(
  line: Polyline,
  left: number,
  top: number,
  right: number,
  bottom: number,
): boolean {
  const p = line.points;
  for (let i = 1; i < line.count; i++) {
    const x1 = p[i * 2 - 2] as number;
    const y1 = p[i * 2 - 1] as number;
    if (
      segmentTouchesBox(
        x1,
        y1,
        p[i * 2] as number,
        p[i * 2 + 1] as number,
        left,
        top,
        right,
        bottom,
      )
    )
      return true;
  }
  return false;
}

/** True when this browser (or test environment) can paint into a hidden canvas. */
function canPaintOffscreen(): boolean {
  try {
    return document.createElement('canvas').getContext('2d') !== null;
  } catch {
    return false;
  }
}

/** Draws the Gravity Assist scene. One per session. */
export class ScenePainter {
  private readonly offscreen: boolean;
  private readonly starfield: Starfield | null;
  private readonly starOptions: StarfieldDrawOptions = { twinkle: false, alpha: 0.7 };
  private viewport: Viewport | null = null;
  private sky: CanvasGradient | null = null;
  /** Sky, stars and the washes beside Mars, painted once (see drawBackground). */
  private background: HTMLCanvasElement | null = null;
  /** The good side and the position of Mars the background was painted for (0: not yet). */
  private backgroundSide = 0;
  private backgroundCx = Number.NaN;

  // Mars is painted into its own small canvas and only repainted when it turns visibly.
  private marsCanvas: HTMLCanvasElement | null = null;
  private marsContext: CanvasRenderingContext2D | null = null;
  private marsRadius = 0;
  private marsSpin = Number.NaN;
  private marsLight = Number.NaN;
  private marsDpr = 1;
  private readonly marsOptions: MarsOptions = { lightAngle: 0, spin: 0, phase: 0.45 };

  private readonly pose: SpacecraftPose = { x: 0, y: 0, scale: 1, rotation: 0 };
  private readonly style: SpacecraftStyle = { thrust: 0, time: 0, detail: 'auto' };
  private readonly point: Vec2 = { x: 0, y: 0 };
  private readonly ship: Vec2 = { x: 0, y: 0 };
  /** The band hidden by the banner or card this frame (comparisons with NaN are false). */
  private coverTop = Number.NaN;
  private coverBottom = Number.NaN;
  /** Where the "hands off" label went this frame (the side labels keep clear of it). */
  private readonly ringLabel = { x: 0, y: 0, width: 0, height: 0, shown: false };
  /** Where the flyby read-out goes this frame (worked out first, so other labels can keep clear). */
  private readonly labelBox = { x: 0, y: 0, width: 0, height: 0, shown: false };
  /** Opacity of the labels that give way while the course or its band runs through them. */
  private readonly labelAlpha = { gain: 1, loss: 1, ring: 1 };
  /** Cosmetic time of the previous frame, and the seconds since then (for those fades). */
  private lastTime = Number.NaN;
  private frameSeconds = 0;

  constructor(seed: number) {
    this.offscreen = canPaintOffscreen();
    this.starfield = this.offscreen ? createStarfield({ seed, layers: 2, density: 0.5 }) : null;
  }

  /** The canvas changed size: rebuilds what depends on it. */
  resize(g: CanvasRenderingContext2D, viewport: Viewport): void {
    this.viewport = viewport;
    this.sky = g.createLinearGradient(0, 0, 0, viewport.height);
    this.sky.addColorStop(0, UI_COLORS.space1);
    this.sky.addColorStop(1, UI_COLORS.space2);
    this.backgroundSide = 0;
    this.marsRadius = 0;
  }

  /**
   * Sky, stars and the two washes never move during a flyby, so they are painted
   * once into a hidden canvas (again after a resize, or when a new flyby puts the
   * good side on the other side) and copied in one step each frame.
   */
  private drawBackground(
    g: CanvasRenderingContext2D,
    viewport: Viewport,
    geo: SceneGeometry,
  ): void {
    if (!this.offscreen) {
      g.fillStyle = this.sky ?? UI_COLORS.space1;
      g.fillRect(0, 0, viewport.width, viewport.height);
      this.paintWedges(g, geo);
      return;
    }
    const dpr = viewport.dpr;
    const width = Math.ceil(viewport.width * dpr);
    const height = Math.ceil(viewport.height * dpr);
    let canvas = this.background;
    if (canvas === null || canvas.width !== width || canvas.height !== height) {
      canvas ??= document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      this.background = canvas;
      this.backgroundSide = 0;
    }
    if (this.backgroundSide !== geo.goodSide || this.backgroundCx !== geo.projection.cx) {
      const context = canvas.getContext('2d');
      if (context === null) return;
      this.backgroundSide = geo.goodSide;
      this.backgroundCx = geo.projection.cx;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const sky = context.createLinearGradient(0, 0, 0, viewport.height);
      sky.addColorStop(0, UI_COLORS.space1);
      sky.addColorStop(1, UI_COLORS.space2);
      context.fillStyle = sky;
      context.fillRect(0, 0, viewport.width, viewport.height);
      this.starfield?.draw(context, viewport, 0, 0, 0, this.starOptions);
      // The stars are now part of the picture: their tiles can go.
      this.starfield?.dispose();
      this.paintWedges(context, geo);
    }
    g.drawImage(canvas, 0, 0, viewport.width, viewport.height);
  }

  /** Draws a whole frame. */
  draw(g: CanvasRenderingContext2D, view: SceneView): void {
    const viewport = this.viewport;
    if (viewport === null) return;
    const geo = view.geometry;
    const { cx, cy } = geo.projection;

    this.drawBackground(g, viewport, geo);
    const elapsed = view.time - this.lastTime;
    this.frameSeconds = elapsed > 0 ? Math.min(elapsed, 0.1) : 0;
    this.lastTime = view.time;

    g.save();
    view.shake.apply(g, viewport.width / 2, viewport.height / 2);
    if (view.zoom !== 1) {
      g.translate(cx, cy);
      g.scale(view.zoom, view.zoom);
      g.translate(-cx, -cy);
    }
    this.coverTop = view.coverTop;
    this.coverBottom = view.coverBottom;
    this.placeMarkerLabel(g, view);
    this.drawRing(g, view);
    this.drawSides(g, view);
    const live = view.phase === 'approach' || view.phase === 'swing-by';
    if (live) this.drawBands(g, view);
    if (geo.ribbonVisible) this.drawRibbon(g, view);
    this.drawMarsBody(g, view);
    this.drawTravelArrow(g, view);
    this.drawFlownPath(g, view);
    if (live && geo.path.count > 1) this.drawPath(g, view);
    if (live && view.phase === 'approach') this.drawMarker(g, view);
    this.drawShip(g, view);
    view.particles.draw(g);
    g.restore();
  }

  // --- Text ---------------------------------------------------------------------------

  /**
   * Draws `text` in `font`, with digits of equal width. `anchor` says which point
   * of the text `x` is: -1 its left end, 0 its middle, 1 its right end; `y` is its
   * vertical middle. With `halo` a thin dark edge keeps the words readable where
   * they cross a line or a tint.
   */
  private text(
    g: CanvasRenderingContext2D,
    font: string,
    text: string,
    x: number,
    y: number,
    anchor: -1 | 0 | 1,
    color: string,
    halo: boolean,
  ): void {
    const layout = layoutText(g, font, text);
    const left = x - (layout.width * (anchor + 1)) / 2;
    const { pieces, centres } = layout;
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (halo) {
      g.lineWidth = 3;
      g.lineJoin = 'round';
      g.strokeStyle = HALO;
      for (let i = 0; i < pieces.length; i++) {
        g.strokeText(pieces[i] as string, left + (centres[i] as number), y);
      }
    }
    g.fillStyle = color;
    for (let i = 0; i < pieces.length; i++) {
      g.fillText(pieces[i] as string, left + (centres[i] as number), y);
    }
  }

  /** A label's opacity one frame on: towards 0 while the course crosses it, else back to 1. */
  private fade(current: number, crossed: boolean, reducedMotion: boolean): number {
    const target = crossed ? 0 : 1;
    if (reducedMotion) return target;
    const step = this.frameSeconds * LABEL_FADE_PER_SECOND;
    return current < target ? Math.min(target, current + step) : Math.max(target, current - step);
  }

  /** True when the predicted course or an edge of the uncertainty band runs through the box. */
  private courseCrosses(
    geo: SceneGeometry,
    left: number,
    top: number,
    right: number,
    bottom: number,
  ): boolean {
    if (lineTouchesBox(geo.path, left, top, right, bottom)) return true;
    if (!geo.ribbonVisible) return false;
    return (
      lineTouchesBox(geo.ribbonLow, left, top, right, bottom) ||
      lineTouchesBox(geo.ribbonHigh, left, top, right, bottom)
    );
  }

  /** A status dot: the colour of a warning sits here, the word next to it stays white. */
  private dot(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    g.fillStyle = HALO;
    g.beginPath();
    g.arc(x, y, DOT_RADIUS + 1.5, 0, TAU);
    g.fill();
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, DOT_RADIUS, 0, TAU);
    g.fill();
  }

  // --- The two sides of Mars ---------------------------------------------------------

  /**
   * Behind Mars (the side the planet is moving away from) a faint wash of "speed
   * gain", in front a fainter one of "speed loss". Each is strongest in its middle
   * and fades towards Mars's line of travel and towards the hands-off ring, so no
   * edge runs across the picture. Painted into the cached background (or straight
   * onto the canvas where no cache can be made).
   */
  private paintWedges(g: CanvasRenderingContext2D, geo: SceneGeometry): void {
    const { cx, cy } = geo.projection;
    const reach = geo.handsOffRadius;
    const goodZone = g.createRadialGradient(cx, cy, geo.marsRadius, cx, cy, reach);
    goodZone.addColorStop(0, UI_COLORS.good);
    goodZone.addColorStop(1, GOOD_ZONE_OUTER);
    const badZone = g.createRadialGradient(cx, cy, geo.marsRadius, cx, cy, reach);
    badZone.addColorStop(0, UI_COLORS.bad);
    badZone.addColorStop(1, BAD_ZONE_OUTER);
    const good = geo.goodSide === 1 ? Math.PI : 0;
    // Narrow slices, each painted once: a raised cosine across the opening, full in
    // the middle and nothing at the two edges, in steps too small to see.
    const slice = (2 * WEDGE_HALF_ANGLE) / WEDGE_SLICES;
    for (let i = 0; i < WEDGE_SLICES; i++) {
      const across = (i + 0.5) / WEDGE_SLICES - 0.5;
      const weight = Math.cos(across * Math.PI) ** 2;
      const from = -WEDGE_HALF_ANGLE + i * slice;
      g.globalAlpha = GOOD_ZONE_ALPHA * weight;
      g.fillStyle = goodZone;
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, reach, good + from, good + from + slice);
      g.closePath();
      g.fill();
      g.globalAlpha = BAD_ZONE_ALPHA * weight;
      g.fillStyle = badZone;
      g.beginPath();
      g.moveTo(cx, cy);
      g.arc(cx, cy, reach, good + Math.PI + from, good + Math.PI + from + slice);
      g.closePath();
      g.fill();
    }
    g.globalAlpha = 1;
  }

  /** The labels of the two sides. */
  private drawSides(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const { cx, cy } = geo.projection;
    const good = geo.goodSide === 1 ? Math.PI : 0;

    // Labels in the outer corners of the two sides, where neither the course nor
    // the flyby read-out goes: high on the good side, low on the other.
    const out = geo.handsOffRadius * 0.86;
    const viewport = this.viewport;
    const safe = viewport === null ? null : viewport.safe;
    const minX = 52;
    const maxX = (viewport?.width ?? 0) - 52;
    const minY = (safe?.y ?? 0) + 24;
    const maxY = (safe === null ? 0 : safe.y + safe.height) - 24;
    const lift = 0.78;
    const gx = clamp(cx + Math.cos(good + geo.goodSide * lift) * out, minX, maxX);
    const gy = clamp(cy + Math.sin(good + geo.goodSide * lift) * out, minY, maxY);
    const bad = good + Math.PI;
    const bx = clamp(cx + Math.cos(bad + geo.goodSide * lift) * out, minX, maxX);
    const by = clamp(cy + Math.sin(bad + geo.goodSide * lift) * out, minY, maxY);
    if (view.phase !== 'approach' && view.phase !== 'swing-by') return;
    // Each label gives way while the course runs through it, and comes back after.
    const alpha = this.labelAlpha;
    const gainCrossed = this.sideCrossed(g, geo, gx, gy, LABEL.speedGain);
    const lossCrossed = this.sideCrossed(g, geo, bx, by, LABEL.speedLoss);
    alpha.gain = this.fade(alpha.gain, gainCrossed, view.reducedMotion);
    alpha.loss = this.fade(alpha.loss, lossCrossed, view.reducedMotion);
    if (alpha.gain > 0.01 && !this.hitsLabelBox(gx, gy, 96)) {
      g.globalAlpha = alpha.gain;
      this.sideLabel(g, gx, gy, LABEL.speedGain, UI_COLORS.good);
    }
    if (alpha.loss > 0.01 && !this.hitsLabelBox(bx, by, 96)) {
      g.globalAlpha = alpha.loss;
      this.sideLabel(g, bx, by, LABEL.speedLoss, UI_COLORS.bad);
    }
    g.globalAlpha = 1;
  }

  /** True when the course runs through the side label centred on (x, y). */
  private sideCrossed(
    g: CanvasRenderingContext2D,
    geo: SceneGeometry,
    x: number,
    y: number,
    word: string,
  ): boolean {
    const half = (layoutText(g, FONT_LABEL_STRONG, word).width + DOT_SPACE) / 2 + 3;
    return this.courseCrosses(geo, x - half, y - 9, x + half, y + 9);
  }

  /** One centred line: a status dot and its word (the wash around it shows where). */
  private sideLabel(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    word: string,
    dotColor: string,
  ): void {
    const width = layoutText(g, FONT_LABEL_STRONG, word).width + DOT_SPACE;
    const left = x - width / 2;
    this.dot(g, left + DOT_RADIUS, y, dotColor);
    this.text(g, FONT_LABEL_STRONG, word, left + DOT_SPACE, y, -1, UI_COLORS.text1, true);
  }

  // --- The hands-off ring ---------------------------------------------------------------

  private drawRing(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const { cx, cy } = geo.projection;
    const radius = geo.handsOffRadius;
    // A quiet guide. In the last seconds before the lock it warms up towards orange,
    // steadily (nothing blinks), and it stays orange while the engine is locked for
    // the swing-by. Between flybys it is only a faint guide again.
    const locked = view.phase === 'swing-by';
    const resting = view.phase === 'result' || view.phase === 'done';
    const soon = view.phase === 'approach' ? view.ringPulse : 0;
    const warm = locked || soon > 0;
    g.strokeStyle = warm ? UI_COLORS.warn : UI_COLORS.text1;
    if (view.highContrast) g.globalAlpha = warm ? 1 : 0.7;
    else g.globalAlpha = locked ? 0.5 : soon > 0 ? 0.26 + 0.4 * soon : resting ? 0.14 : 0.22;
    g.lineWidth = view.highContrast ? 2 : 1;
    g.lineCap = 'butt';
    g.setLineDash(locked ? NO_DASH : DASH_RING);
    g.beginPath();
    g.arc(cx, cy, radius, 0, TAU);
    g.stroke();
    g.setLineDash(NO_DASH);
    g.globalAlpha = 1;
    this.ringLabel.shown = false;
    if (resting) return;

    // Its label: just outside the ring, low on the side away from the good half.
    const angle = Math.PI / 2 - geo.goodSide * 0.62;
    const width = layoutText(g, FONT_LABEL, LABEL.handsOff).width + 14;
    const viewportWidth = this.viewport?.width ?? 0;
    const lx = clamp(
      cx + Math.cos(angle) * (radius + 16) - width / 2,
      6,
      viewportWidth - width - 6,
    );
    const ly = cy + Math.sin(angle) * (radius + 16);
    const crossed = this.courseCrosses(geo, lx - 3, ly - 10, lx + width + 3, ly + 10);
    const alpha = this.fade(this.labelAlpha.ring, crossed, view.reducedMotion);
    this.labelAlpha.ring = alpha;
    if (alpha <= 0.01 || this.hitsLabelBox(lx + width / 2, ly, width)) return;
    const ring = this.ringLabel;
    ring.shown = true;
    ring.x = lx;
    ring.y = ly - 9;
    ring.width = width;
    ring.height = 18;
    const quiet = view.highContrast ? UI_COLORS.text1 : UI_COLORS.text2;
    g.globalAlpha = alpha;
    this.lockGlyph(g, lx + 4.5, ly, locked ? UI_COLORS.warn : quiet);
    this.text(
      g,
      FONT_LABEL,
      LABEL.handsOff,
      lx + 14,
      ly,
      -1,
      locked ? UI_COLORS.text1 : quiet,
      true,
    );
    g.globalAlpha = 1;
  }

  /** A small padlock: body and shackle. */
  private lockGlyph(g: CanvasRenderingContext2D, x: number, y: number, color: string): void {
    g.fillStyle = color;
    g.fillRect(x - 3.5, y - 1, 7, 5.5);
    g.strokeStyle = color;
    g.lineWidth = 1.25;
    g.beginPath();
    g.arc(x, y - 2, 2.25, Math.PI, 0);
    g.lineTo(x + 2.25, y - 1);
    g.moveTo(x - 2.25, y - 1);
    g.lineTo(x - 2.25, y - 2);
    g.stroke();
  }

  // --- Mars ---------------------------------------------------------------------------

  private drawMarsBody(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const { cx, cy } = geo.projection;
    const radius = geo.marsRadius;
    this.paintMars(g, cx, cy, radius, view);

    // The atmosphere limit: a hairline, which turns red (steadily) while the band touches it.
    const risk = view.atRisk && view.phase === 'approach';
    g.strokeStyle = risk ? UI_COLORS.bad : WORLD_COLORS.mars;
    g.globalAlpha = risk ? 0.9 : view.highContrast ? 0.9 : 0.5;
    g.lineWidth = risk || view.highContrast ? 1.5 : 1;
    g.beginPath();
    g.arc(cx, cy, Math.max(geo.atmosphereRadius, radius + 1.5), 0, TAU);
    g.stroke();
    g.globalAlpha = 1;
  }

  /** Mars from its sprite (repainted only when it has turned visibly), or directly. */
  private paintMars(
    g: CanvasRenderingContext2D,
    x: number,
    y: number,
    radius: number,
    view: SceneView,
  ): void {
    const options = this.marsOptions;
    options.spin = view.marsSpin;
    options.lightAngle = view.marsLight;
    if (!this.offscreen) {
      drawMars(g, x, y, radius, options);
      return;
    }
    const dpr = this.viewport?.dpr ?? 1;
    const size = Math.ceil(radius * 2 + 4);
    if (this.marsCanvas === null || this.marsRadius !== radius || this.marsDpr !== dpr) {
      this.marsCanvas ??= document.createElement('canvas');
      this.marsCanvas.width = Math.ceil(size * dpr);
      this.marsCanvas.height = Math.ceil(size * dpr);
      this.marsContext = this.marsCanvas.getContext('2d');
      this.marsRadius = radius;
      this.marsDpr = dpr;
      this.marsSpin = Number.NaN;
    }
    const context = this.marsContext;
    if (context === null) {
      drawMars(g, x, y, radius, options);
      return;
    }
    if (!(Math.abs(view.marsSpin - this.marsSpin) < 0.012) || view.marsLight !== this.marsLight) {
      this.marsSpin = view.marsSpin;
      this.marsLight = view.marsLight;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, size, size);
      drawMars(context, size / 2, size / 2, radius, options);
    }
    g.drawImage(this.marsCanvas, x - size / 2, y - size / 2, size, size);
  }

  /** Mars's direction of travel around the Sun: a thin arrow from the planet with a label. */
  private drawTravelArrow(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const { cx, cy } = geo.projection;
    const tx = geo.travel.x;
    const ty = geo.travel.y;
    const start = geo.marsRadius + 7;
    const length = clamp(geo.marsRadius * 0.8, 22, 40);
    const x1 = cx + tx * start;
    const y1 = cy + ty * start;
    const x2 = cx + tx * (start + length);
    const y2 = cy + ty * (start + length);
    const color = view.highContrast ? UI_COLORS.text1 : UI_COLORS.text2;
    g.strokeStyle = color;
    g.globalAlpha = view.highContrast ? 1 : 0.8;
    g.lineWidth = view.highContrast ? 2 : 1.25;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2 - tx * 4, y2 - ty * 4);
    g.stroke();
    g.fillStyle = color;
    arrowHead(g, x2 + tx * 2, y2 + ty * 2, Math.atan2(ty, tx), 8, 7);
    g.fill();
    g.globalAlpha = 1;

    const lx = x2 + tx * 8 + (tx >= 0 ? 4 : -4);
    const ly = y2 + ty * 8;
    const width = layoutText(g, FONT_LABEL, LABEL.marsMoves).width;
    if (!this.hitsLabelBox(tx >= 0 ? lx + width / 2 : lx - width / 2, ly, width)) {
      this.text(g, FONT_LABEL, LABEL.marsMoves, lx, ly, tx >= 0 ? -1 : 1, color, true);
    }
  }

  // --- The corridor: where a pass earns stars -------------------------------------------

  private drawBands(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const strong = view.highContrast;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // One star: a dotted hairline far out.
    g.strokeStyle = UI_COLORS.text1;
    g.globalAlpha = strong ? 0.85 : 0.3;
    g.lineWidth = strong ? 2 : 1.25;
    g.setLineDash(DASH_FAINT_BAND);
    this.strokeLine(g, geo.band1);
    g.setLineDash(NO_DASH);
    // Two stars: a soft amber band.
    g.strokeStyle = UI_COLORS.highlight;
    g.globalAlpha = strong ? 0.4 : 0.14;
    g.lineWidth = 8;
    this.strokeLine(g, geo.band2);
    // Three stars: the same band, a little clearer, with a fine line along its middle.
    g.globalAlpha = strong ? 0.6 : 0.22;
    g.lineWidth = 10;
    this.strokeLine(g, geo.band3);
    g.globalAlpha = 1;
    g.lineWidth = strong ? 2.5 : 1.5;
    this.strokeLine(g, geo.band3);

    // Small stars: three beside the fine line, two beside the softer band beyond it.
    this.starsAt(g, geo.band3, 3, 0.55);
    this.starsAt(g, geo.band2, 2, 0.86);

    if (view.showRealPass) {
      // The real pass of May 2026: a small amber ring on the corridor, named above
      // it on the side towards Mars (the flyby read-out sits above and away from it).
      const t = geo.target;
      g.fillStyle = UI_COLORS.space0;
      g.beginPath();
      g.arc(t.x, t.y, 4.5, 0, TAU);
      g.fill();
      g.strokeStyle = UI_COLORS.highlight;
      g.lineWidth = 1.5;
      g.stroke();
      const outward = t.x < geo.projection.cx ? -1 : 1;
      let lx = t.x - outward * 12;
      const ly = t.y - 18;
      // Near the edge of the screen the read-out can reach back over the target: the
      // name then moves along, towards Mars, to stay clear of it.
      const box = this.labelBox;
      if (box.shown && ly + 9 > box.y && ly - 9 < box.y + box.height) {
        lx = outward > 0 ? Math.min(lx, box.x - 8) : Math.max(lx, box.x + box.width + 8);
      }
      g.strokeStyle = view.highContrast ? UI_COLORS.text1 : LEADER;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(t.x - outward * 4, t.y - 6);
      g.lineTo(lx + outward * 3, ly + 7);
      g.stroke();
      this.text(
        g,
        FONT_LABEL_STRONG,
        LABEL.realPass,
        lx,
        ly,
        outward < 0 ? -1 : 1,
        UI_COLORS.text1,
        true,
      );
    }
  }

  /**
   * `count` small stars beside a band, below it, at `along` (0 = the end nearest
   * Mars, 1 = the far end). Nothing is drawn when that spot is off screen.
   */
  private starsAt(g: CanvasRenderingContext2D, band: Polyline, count: number, along: number): void {
    if (band.count < 2) return;
    const i = Math.min(band.count - 2, Math.round((band.count - 1) * along));
    const x = band.points[i * 2] as number;
    const y = band.points[i * 2 + 1] as number;
    const width = this.viewport?.width ?? 0;
    if (x < 24 || x > width - 24) return;
    let dx = (band.points[i * 2 + 2] as number) - x;
    let dy = (band.points[i * 2 + 3] as number) - y;
    const length = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= length;
    dy /= length;
    // Across the band, on its lower side.
    let nx = -dy;
    let ny = dx;
    if (ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const baseX = x + nx * 15;
    const baseY = y + ny * 15;
    g.fillStyle = UI_COLORS.highlight;
    for (let s = 0; s < count; s++) {
      const offset = (s - (count - 1) / 2) * 10;
      star(g, baseX + dx * offset, baseY + dy * offset, 4.4, 1.9);
      g.fill();
    }
  }

  private strokeLine(g: CanvasRenderingContext2D, line: Polyline): void {
    if (line.count < 2) return;
    const p = line.points;
    g.beginPath();
    g.moveTo(p[0] as number, p[1] as number);
    for (let i = 1; i < line.count; i++) g.lineTo(p[i * 2] as number, p[i * 2 + 1] as number);
    g.stroke();
  }

  // --- The uncertainty band -------------------------------------------------------------

  private drawRibbon(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const low = geo.ribbonLow;
    const high = geo.ribbonHigh;
    if (low.count < 2 || high.count < 2) return;
    const strong = view.highContrast;
    const color = view.atRisk ? UI_COLORS.bad : UI_COLORS.accentText;
    const fill = view.atRisk
      ? strong
        ? RISK_BAND_STRONG
        : RISK_BAND
      : strong
        ? COURSE_BAND_STRONG
        : COURSE_BAND;
    g.beginPath();
    const lp = low.points;
    g.moveTo(lp[0] as number, lp[1] as number);
    for (let i = 1; i < low.count; i++) g.lineTo(lp[i * 2] as number, lp[i * 2 + 1] as number);
    const hp = high.points;
    for (let i = high.count - 1; i >= 0; i--)
      g.lineTo(hp[i * 2] as number, hp[i * 2 + 1] as number);
    g.closePath();
    g.fillStyle = fill;
    g.fill();

    // Its two edges: hairlines, barely there.
    g.strokeStyle = color;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.globalAlpha = strong ? 1 : 0.38;
    g.lineWidth = strong ? 1.5 : 1;
    this.strokeLine(g, low);
    this.strokeLine(g, high);

    // The mouth: how far off the flyby point may still be, as a fine error bar.
    g.globalAlpha = strong ? 1 : 0.9;
    g.lineWidth = strong ? 2 : 1.25;
    g.beginPath();
    g.moveTo(geo.mouthLow.x, geo.mouthLow.y);
    g.lineTo(geo.mouthHigh.x, geo.mouthHigh.y);
    g.stroke();
    this.tick(g, geo.mouthLow, geo.mouthHigh);
    this.tick(g, geo.mouthHigh, geo.mouthLow);
    g.globalAlpha = 1;
  }

  /** A short bar across the end `at` of the segment from `other` to `at`. */
  private tick(g: CanvasRenderingContext2D, at: Vec2, other: Vec2): void {
    const dx = at.x - other.x;
    const dy = at.y - other.y;
    const length = Math.sqrt(dx * dx + dy * dy);
    if (!(length > 0.5)) return;
    const nx = (-dy / length) * 4;
    const ny = (dx / length) * 4;
    g.beginPath();
    g.moveTo(at.x - nx, at.y - ny);
    g.lineTo(at.x + nx, at.y + ny);
    g.stroke();
  }

  // --- Paths --------------------------------------------------------------------------

  private drawFlownPath(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    if (geo.trailCount < 2) return;
    g.strokeStyle = UI_COLORS.text1;
    g.globalAlpha = (view.highContrast ? 0.6 : 0.22) * view.shipAlpha + 0.08;
    g.lineWidth = 1;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.beginPath();
    const p = geo.trailScreen(0, this.point);
    g.moveTo(p.x, p.y);
    for (let i = 1; i < geo.trailCount; i++) {
      const q = geo.trailScreen(i, this.point);
      g.lineTo(q.x, q.y);
    }
    // ...and on to the spacecraft itself, so the line never lags behind it.
    const ship = geo.shipScreen(view.alpha, this.ship);
    g.lineTo(ship.x, ship.y);
    g.stroke();
    g.globalAlpha = 1;
  }

  private drawPath(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const path = geo.path;
    const p = path.points;
    const closest = Math.min(geo.pathClosest, path.count - 1);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // One fine line up to the flyby point: blue, the player's own course (red when it would be lost).
    const width = view.highContrast ? 2.5 : 1.5;
    g.strokeStyle =
      view.rating === 'wrong-side' || view.rating === 'atmosphere'
        ? UI_COLORS.bad
        : UI_COLORS.accentText;
    g.lineWidth = width;
    this.strokeRange(g, p, 0, closest);
    // After the flyby point: where Mars throws the spacecraft (short dashes, fainter).
    if (closest < path.count - 1) {
      g.globalAlpha = view.highContrast ? 0.9 : 0.6;
      g.lineWidth = width - 0.25;
      g.lineCap = 'butt';
      g.setLineDash(DASH_AFTER);
      this.strokeRange(g, p, closest, path.count - 1);
      g.setLineDash(NO_DASH);
      g.globalAlpha = 1;
    }
  }

  private strokeRange(
    g: CanvasRenderingContext2D,
    p: Float32Array,
    from: number,
    to: number,
  ): void {
    if (to <= from) return;
    g.beginPath();
    g.moveTo(p[from * 2] as number, p[from * 2 + 1] as number);
    for (let i = from + 1; i <= to; i++) g.lineTo(p[i * 2] as number, p[i * 2 + 1] as number);
    g.stroke();
  }

  // --- The flyby point ------------------------------------------------------------------

  private drawMarker(g: CanvasRenderingContext2D, view: SceneView): void {
    const geo = view.geometry;
    const m = geo.marker;
    const tone = this.toneColor(view.markerTone);

    // Where the flyby point was when this nudge began: the distance to it is the lesson.
    if (view.movedText !== '' && !geo.markerOffscreen) {
      g.strokeStyle = UI_COLORS.text1;
      g.globalAlpha = view.highContrast ? 0.9 : 0.45;
      g.lineWidth = 1;
      g.lineCap = 'butt';
      g.setLineDash(DASH_GHOST);
      g.beginPath();
      g.arc(view.ghost.x, view.ghost.y, MARKER_RADIUS, 0, TAU);
      g.stroke();
      g.setLineDash(NO_DASH);
      g.globalAlpha = 1;
    }
    // Motion trail: long when a nudge moves the point fast, invisible when it barely moves.
    const trail = geo.markerTrail;
    g.lineCap = 'round';
    g.strokeStyle = UI_COLORS.accentText;
    for (let i = 0; i + 1 < geo.markerTrailCount; i++) {
      g.globalAlpha = 0.4 * (1 - i / geo.markerTrailCount);
      g.lineWidth = 2 - (1.25 * i) / geo.markerTrailCount;
      g.beginPath();
      g.moveTo(trail[i * 2] as number, trail[i * 2 + 1] as number);
      g.lineTo(trail[i * 2 + 2] as number, trail[i * 2 + 3] as number);
      g.stroke();
    }
    g.globalAlpha = 1;

    if (geo.markerOffscreen) {
      // A small arrow at the edge of the screen, pointing towards the far-away flyby point.
      g.fillStyle = tone;
      arrowHead(
        g,
        m.x + geo.markerOut.x * 5,
        m.y + geo.markerOut.y * 5,
        Math.atan2(geo.markerOut.y, geo.markerOut.x),
        10,
        9,
      );
      g.fill();
    } else {
      // A small ring: blue (the player's aim), or the colour of the warning named beside it.
      g.strokeStyle = HALO;
      g.lineWidth = 4;
      g.beginPath();
      g.arc(m.x, m.y, MARKER_RADIUS, 0, TAU);
      g.stroke();
      g.strokeStyle = tone;
      g.lineWidth = view.highContrast ? 2.5 : 1.75;
      g.stroke();
      g.fillStyle = UI_COLORS.text1;
      g.beginPath();
      g.arc(m.x, m.y, 1.75, 0, TAU);
      g.fill();
    }
    this.drawMarkerLabel(g, view, tone);
  }

  private toneColor(tone: 'good' | 'warn' | 'bad'): string {
    if (tone === 'bad') return UI_COLORS.bad;
    return tone === 'warn' ? UI_COLORS.warn : UI_COLORS.accentText;
  }

  /** Places the flyby read-out: above the flyby point, reaching away from Mars. */
  private placeMarkerLabel(g: CanvasRenderingContext2D, view: SceneView): void {
    const box = this.labelBox;
    const lines = view.markerLines;
    box.shown = view.phase === 'approach' && lines[0] !== '';
    if (!box.shown) return;
    const geo = view.geometry;
    const m = geo.marker;
    // Digits take equal widths, so the plate keeps its size while the figures change.
    let width = layoutText(g, FONT_VALUE, lines[0]).width;
    if (view.markerTone !== 'good') width += DOT_SPACE;
    if (lines[1] !== '') width = Math.max(width, layoutText(g, FONT_LABEL, lines[1]).width);
    if (lines[2] !== '') width = Math.max(width, layoutText(g, FONT_LABEL, lines[2]).width);
    const uncertain = geo.ribbonVisible && view.uncertaintyText !== '';
    if (uncertain) width = Math.max(width, layoutText(g, FONT_LABEL, view.uncertaintyText).width);
    if (view.movedText !== '') {
      width = Math.max(width, layoutText(g, FONT_LABEL_STRONG, view.movedText).width);
    }
    const rows =
      (lines[1] !== '' ? 1 : 0) +
      (lines[2] !== '' ? 1 : 0) +
      (uncertain ? 1 : 0) +
      (view.movedText !== '' ? 1 : 0);
    box.width = Math.ceil(width) + 2 * PLATE_PAD_X;
    box.height = 2 * PLATE_PAD_Y + PLATE_FIRST_ROW + rows * PLATE_ROW;
    const viewportWidth = this.viewport?.width ?? 0;
    const safeTop = (this.viewport?.safe.y ?? 0) + 4;
    const outward = m.x < geo.projection.cx ? -1 : 1;
    box.x = clamp(outward < 0 ? m.x - 14 - box.width : m.x + 14, 4, viewportWidth - box.width - 4);
    box.y = m.y - 18 - box.height;
    if (box.y < safeTop) box.y = m.y + 18;
  }

  /**
   * True when a label centred on (x, y), `width` wide and two lines high, would
   * touch the flyby read-out or sit under the banner or card: then it is left out.
   */
  private hitsLabelBox(x: number, y: number, width: number): boolean {
    if (y + 18 > this.coverTop && y - 18 < this.coverBottom) return true;
    const ring = this.ringLabel;
    if (
      ring.shown &&
      x + width / 2 > ring.x - 4 &&
      x - width / 2 < ring.x + ring.width + 4 &&
      y + 18 > ring.y - 2 &&
      y - 18 < ring.y + ring.height + 2
    ) {
      return true;
    }
    const box = this.labelBox;
    if (!box.shown) return false;
    return (
      x + width / 2 > box.x - 6 &&
      x - width / 2 < box.x + box.width + 6 &&
      y + 18 > box.y - 4 &&
      y - 18 < box.y + box.height + 4
    );
  }

  /**
   * The forecast beside the flyby point: a small dark plate with a hairline edge
   * (the look of the glass panels, as far as a canvas can), joined to the point by
   * a thin leader. A warning is a coloured dot before its word; the words stay white.
   * Under the height comes how far off it may still be ("± 1,200 km": the width of
   * the band's mouth), while that is large enough to matter.
   */
  private drawMarkerLabel(g: CanvasRenderingContext2D, view: SceneView, tone: string): void {
    const box = this.labelBox;
    if (!box.shown) return;
    const geo = view.geometry;
    const lines = view.markerLines;
    // On whole pixels, so the hairline stays crisp.
    const x = Math.round(box.x) + 0.5;
    const y = Math.round(box.y) + 0.5;

    if (!geo.markerOffscreen) {
      const m = geo.marker;
      const ax = clamp(m.x, x + PLATE_RADIUS, x + box.width - PLATE_RADIUS);
      const ay = y > m.y ? y : y + box.height;
      const dx = ax - m.x;
      const dy = ay - m.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      if (length > MARKER_RADIUS + 5) {
        const from = (MARKER_RADIUS + 3) / length;
        g.strokeStyle = view.highContrast ? UI_COLORS.text1 : LEADER;
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(m.x + dx * from, m.y + dy * from);
        g.lineTo(ax, ay);
        g.stroke();
      }
    }

    g.fillStyle = PLATE;
    fillRoundRect(g, x, y, box.width, box.height, PLATE_RADIUS);
    g.strokeStyle = view.highContrast ? UI_COLORS.lineStrong : PLATE_EDGE;
    g.lineWidth = view.highContrast ? 2 : 1;
    g.stroke();

    const quiet = view.highContrast ? UI_COLORS.text1 : UI_COLORS.text2;
    let left = x + PLATE_PAD_X;
    let row = y + PLATE_PAD_Y + PLATE_FIRST_ROW / 2;
    if (view.markerTone !== 'good') {
      g.fillStyle = tone;
      g.beginPath();
      g.arc(left + DOT_RADIUS, row, DOT_RADIUS, 0, TAU);
      g.fill();
      left += DOT_SPACE;
    }
    this.text(g, FONT_VALUE, lines[0], left, row, -1, UI_COLORS.text1, false);
    left = x + PLATE_PAD_X;
    row += (PLATE_FIRST_ROW + PLATE_ROW) / 2;
    for (let i = 1; i < 3; i++) {
      const text = lines[i] as string;
      if (text === '') continue;
      this.text(g, FONT_LABEL, text, left, row, -1, quiet, false);
      row += PLATE_ROW;
    }
    if (geo.ribbonVisible && view.uncertaintyText !== '') {
      this.text(g, FONT_LABEL, view.uncertaintyText, left, row, -1, quiet, false);
      row += PLATE_ROW;
    }
    if (view.movedText !== '') {
      this.text(g, FONT_LABEL_STRONG, view.movedText, left, row, -1, UI_COLORS.text1, false);
    }
  }

  // --- The spacecraft -----------------------------------------------------------------

  private drawShip(g: CanvasRenderingContext2D, view: SceneView): void {
    if (!(view.shipAlpha > 0.01)) return;
    const geo = view.geometry;
    const at = geo.shipScreen(view.alpha, this.ship);
    const pose = this.pose;
    pose.x = at.x;
    pose.y = at.y;
    pose.scale = SHIP_WIDTH_PX / SPACECRAFT_SIZE_M.length;
    pose.rotation = view.craftRotation;
    const style = this.style;
    // The glow of the plume needs an offscreen sprite; without one the craft is drawn plain.
    style.thrust = view.thrust !== 0 && this.offscreen ? PLUME_STRENGTH : 0;
    style.time = view.reducedMotion ? 0 : view.time;
    g.globalAlpha = view.shipAlpha;
    drawSpacecraft(g, pose, style);

    if (view.thrust !== 0) {
      // A small chevron on the side the spacecraft is pushed towards.
      const heading = geo.shipHeading;
      const px = -Math.sin(heading) * view.thrust;
      const py = Math.cos(heading) * view.thrust;
      g.fillStyle = WORLD_COLORS.ion;
      g.globalAlpha = 0.85 * view.shipAlpha;
      arrowHead(g, at.x + px * 25, at.y + py * 25, Math.atan2(py, px), 6, 7);
      g.fill();
    }
    g.globalAlpha = 1;

    const viewportWidth = this.viewport?.width ?? 0;
    const onScreen = at.x > 0 && at.x < viewportWidth;
    const tagged = view.xenonText !== '';
    // Half the height of the one or two lines beside the spacecraft, with a little room.
    const reach = tagged ? 18 : 10;
    const covered = at.y + reach > this.coverTop && at.y - reach < this.coverBottom;
    if (view.phase === 'approach' && view.distanceText !== '' && onScreen && !covered) {
      // Beside the spacecraft, clear of its own path (which runs up and down the
      // screen here): on the side with more room, or on the other one when the
      // hands-off label or the flyby read-out is in the way there; else not at all.
      const width = Math.max(
        layoutText(g, FONT_LABEL, view.distanceText).width,
        tagged ? layoutText(g, FONT_LABEL_STRONG, view.xenonText).width + DOT_SPACE : 0,
      );
      let side: -1 | 1 = at.x > viewportWidth / 2 ? -1 : 1;
      if (!this.labelFits(at.x, at.y, side, width, reach)) {
        side = side > 0 ? -1 : 1;
        if (!this.labelFits(at.x, at.y, side, width, reach)) return;
      }
      const x = at.x + side * SHIP_LABEL_GAP;
      const quiet = view.highContrast ? UI_COLORS.text1 : UI_COLORS.text2;
      this.text(
        g,
        FONT_LABEL,
        view.distanceText,
        x,
        tagged ? at.y - 8 : at.y,
        side > 0 ? -1 : 1,
        quiet,
        true,
      );
      if (tagged) {
        // Low xenon, in the scene as well as in the HUD: a dot and the words, steady.
        const tagWidth = layoutText(g, FONT_LABEL_STRONG, view.xenonText).width;
        const left = side > 0 ? x + DOT_SPACE : x - tagWidth;
        this.dot(
          g,
          left - DOT_SPACE + DOT_RADIUS,
          at.y + 8,
          view.xenonEmpty ? UI_COLORS.bad : UI_COLORS.warn,
        );
        this.text(g, FONT_LABEL_STRONG, view.xenonText, left, at.y + 8, -1, UI_COLORS.text1, true);
      }
    }
  }

  /**
   * True when a label `width` wide, beside the spacecraft at (x, y) on `side`
   * (-1 left, 1 right) and `reach` px above and below its middle, stays on screen
   * and clear of the hands-off label and the flyby read-out.
   */
  private labelFits(x: number, y: number, side: -1 | 1, width: number, reach: number): boolean {
    const left = side > 0 ? x + SHIP_LABEL_GAP : x - SHIP_LABEL_GAP - width;
    const right = left + width;
    if (left < 4 || right > (this.viewport?.width ?? 0) - 4) return false;
    const top = y - reach;
    const bottom = y + reach;
    const ring = this.ringLabel;
    if (
      ring.shown &&
      right > ring.x - 6 &&
      left < ring.x + ring.width + 6 &&
      bottom > ring.y &&
      top < ring.y + ring.height
    ) {
      return false;
    }
    const box = this.labelBox;
    return !(
      box.shown &&
      right > box.x - 6 &&
      left < box.x + box.width + 6 &&
      bottom > box.y &&
      top < box.y + box.height
    );
  }
}
