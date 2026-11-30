/**
 * CRUISE CONTROL - the timeline strip of the date ribbon.
 *
 * The ribbon under the map is a card of thick glass (DOM, see Overlay) with two
 * lines. The top line is DOM text: today's date and the arrival forecast. The
 * bottom line, drawn here, is a sliding window of the coming year: hairline month
 * ticks with the year at each January, a blue "now" mark, and the events the
 * player has been told about:
 *
 *   science chance   a slim green bar over its months, filled as data comes in
 *   blackout         fine hatching (the Sun blocks the radio), with a little sun
 *   solar storm      a small lightning bolt in its month
 *   Mars flyby       a Mars dot, with the "engine off" months underlined
 *   arrival due      an amber flag in July 2029, and a red cross at the last month
 *
 * Opportunities that have not opened and blackouts or storms that have not been
 * announced are never drawn: the timeline only shows what the flight team knows.
 *
 * The strip has a small canvas of its own, laid over the glass by the overlay:
 * drawn on the game's canvas it would lie UNDER the glass and be blurred away.
 */

import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { rgba } from '@/engine/color';
import { cachedLinearGradient, type GradientStop, roundRectPath, setFont } from '@/engine/draw';
import { TAU } from '@/engine/math';
import { CONFIG } from '../logic/config';
import type { CruiseState } from '../logic/sim';
import type { Box } from './layout';
import { traceBolt, traceCross, traceFlag } from './paint';

/** Months shown before the present one. */
const MONTHS_BEHIND = 1.5;
/** Side margin of the strip inside the card. */
const SIDE = 14;
const YEAR_SIZE = 12;
/** Middle of the band where the events are drawn, below the top of the strip. */
const EVENT_Y = 9;
/** Bottom end of the month ticks, above the bottom of the strip. */
const TICK_BOTTOM = 7;
const HATCH_SPACING = 4;
/** Width of the soft fade at each end of the strip, where months slide in and out. */
const EDGE_FADE = 18;

// Colours, worked out once (nothing is built while drawing).
const TICK = rgba(UI_COLORS.fill, 0.26);
const CHANCE_TRACK = rgba(UI_COLORS.good, 0.26);
const HATCH = rgba(UI_COLORS.fill, 0.34);
const HATCH_WASH = rgba(UI_COLORS.fill, 0.05);
const FLYBY_LINE = rgba(UI_COLORS.fill, 0.42);
/** Rubs out part of what was drawn left of "now": the past fades into the glass. */
const PAST_VEIL = rgba(UI_COLORS.space0, 0.5);
/** Rub-out gradients for the two ends of the strip (only their opacity counts). */
const ERASE_LEFT: readonly GradientStop[] = [
  [0, rgba(UI_COLORS.space0, 1)],
  [1, rgba(UI_COLORS.space0, 0)],
];
const ERASE_RIGHT: readonly GradientStop[] = [
  [0, rgba(UI_COLORS.space0, 0)],
  [1, rgba(UI_COLORS.space0, 1)],
];

/** Live settings the ribbon reacts to. */
export interface RibbonLook {
  readonly highContrast: boolean;
}

/** The timeline strip. layout() on resize, draw() every frame. */
export class Timeline {
  /** The strip's own canvas; the overlay lays it over the ribbon's glass. */
  readonly canvas: HTMLCanvasElement;

  private context: CanvasRenderingContext2D | null = null;
  /** Size of the strip in CSS px, and canvas pixels per CSS px. */
  private width = 0;
  private height = 0;
  private density = 1;
  /** Months visible in the strip. */
  private span = 14;
  /** First month visible (fraction) in this frame. */
  private from = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pm-cc-ribbon__strip';
    this.canvas.setAttribute('aria-hidden', 'true');
  }

  /**
   * Places the strip in the ribbon `box`, below a DOM header of `header` px, and
   * sizes its canvas for `dpr` (canvas pixels per CSS px). Called on resize.
   */
  layout(box: Box, header: number, dpr: number): void {
    const width = Math.max(0, Math.round(box.w));
    const height = Math.max(0, Math.round(box.h - header));
    const style = this.canvas.style;
    style.left = `${box.x}px`;
    style.top = `${box.y + header}px`;
    style.width = `${width}px`;
    style.height = `${height}px`;
    this.density = Math.max(1, Math.min(2, dpr));
    const pixelsWide = Math.max(1, Math.round(width * this.density));
    const pixelsHigh = Math.max(1, Math.round(height * this.density));
    // Assigning a size erases a canvas, so only do it when the size really changed.
    if (this.canvas.width !== pixelsWide) this.canvas.width = pixelsWide;
    if (this.canvas.height !== pixelsHigh) this.canvas.height = pixelsHigh;
    this.width = width;
    this.height = height;
    this.span = Math.max(10, Math.min(18, Math.round((width - 2 * SIDE) / 24)));
  }

  /** Draws the strip for the present state. */
  draw(state: CruiseState, look: RibbonLook): void {
    if (!(this.width > 2 * SIDE) || !(this.height > 0)) return;
    if (this.context === null) this.context = this.canvas.getContext('2d');
    const g = this.context;
    if (g === null) return;
    const contrast = look.highContrast;
    g.setTransform(this.density, 0, 0, this.density, 0, 0);
    g.clearRect(0, 0, this.width, this.height);

    const month = state.month;
    this.from = month - MONTHS_BEHIND;
    const bottom = this.height - TICK_BOTTOM;

    g.save();
    g.beginPath();
    g.rect(SIDE, 0, this.width - 2 * SIDE, this.height);
    g.clip();

    // Months: a short hairline at the start of each; at each January a taller one
    // and the year beside it. The year takes the place of the February tick.
    const first = Math.ceil(this.from);
    const last = Math.floor(this.from + this.span);
    g.strokeStyle = contrast ? UI_COLORS.lineStrong : TICK;
    g.lineWidth = 1;
    g.beginPath();
    for (let m = first; m <= last; m++) {
      if (isJanuary(m - 1)) continue;
      const tx = Math.round(this.xOf(m)) + 0.5;
      g.moveTo(tx, bottom - (isJanuary(m) ? 9 : 4));
      g.lineTo(tx, bottom);
    }
    g.stroke();
    setFont(g, YEAR_SIZE, 500, FONTS.body);
    g.textBaseline = 'alphabetic';
    g.textAlign = 'left';
    g.fillStyle = contrast ? UI_COLORS.text1 : UI_COLORS.text2;
    for (let m = first - 1; m <= last; m++) {
      if (!isJanuary(m)) continue;
      const label = YEAR_TEXT[Math.floor((CONFIG.clock.launchMonth - 1 + m) / 12)] ?? '';
      g.fillText(label, this.xOf(m) + 4, bottom + 1);
    }

    this.drawFixedMarks(g, state, contrast);
    this.drawOpportunities(g, state);
    this.drawConjunctions(g, state, contrast);
    this.drawStorms(g, state);

    // The past fades into the glass, and the months slide softly in and out at the ends.
    const nowX = this.xOf(month);
    const right = this.width - SIDE;
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = PAST_VEIL;
    g.fillRect(SIDE, 0, nowX - SIDE, this.height);
    g.fillStyle = cachedLinearGradient(
      g,
      'cc-strip-left',
      SIDE,
      0,
      SIDE + EDGE_FADE,
      0,
      ERASE_LEFT,
    );
    g.fillRect(SIDE, 0, EDGE_FADE, this.height);
    g.fillStyle = cachedLinearGradient(
      g,
      'cc-strip-right',
      right - EDGE_FADE,
      0,
      right,
      0,
      ERASE_RIGHT,
    );
    g.fillRect(right - EDGE_FADE, 0, EDGE_FADE, this.height);
    g.globalCompositeOperation = 'source-over';
    // "Now": a thin blue line with a small notch.
    g.fillStyle = UI_COLORS.accentText;
    g.fillRect(nowX - 0.75, 3, 1.5, bottom - 3);
    g.beginPath();
    g.moveTo(nowX - 3.5, 1);
    g.lineTo(nowX + 3.5, 1);
    g.lineTo(nowX, 5.5);
    g.closePath();
    g.fill();
    g.restore();
  }

  /** Hands the canvas memory back (matters on iOS Safari). */
  dispose(): void {
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.context = null;
  }

  // -------------------------------------------------------------------------

  private xOf(month: number): number {
    return SIDE + ((month - this.from) / this.span) * (this.width - 2 * SIDE);
  }

  private visible(start: number, end: number): boolean {
    return end >= this.from && start <= this.from + this.span;
  }

  /** The Mars flyby (once announced), the arrival due date and the deadline. */
  private drawFixedMarks(g: CanvasRenderingContext2D, state: CruiseState, contrast: boolean): void {
    const band = EVENT_Y;
    const flyby = CONFIG.flyby;
    if (state.flyby.stage !== 'upcoming' && this.visible(flyby.lockFromMonth, flyby.lockToMonth)) {
      g.fillStyle = contrast ? UI_COLORS.text2 : FLYBY_LINE;
      const x0 = this.xOf(flyby.lockFromMonth);
      g.fillRect(x0, band + 6, this.xOf(flyby.lockToMonth) - x0, 1);
      g.fillStyle = WORLD_COLORS.mars;
      g.beginPath();
      g.arc(this.xOf(flyby.month), band, 3.5, 0, TAU);
      g.fill();
    }
    const due = CONFIG.clock.onTimeMonth;
    if (this.visible(due, due)) {
      g.strokeStyle = UI_COLORS.highlight;
      g.fillStyle = UI_COLORS.highlight;
      g.lineWidth = contrast ? 1.5 : 1.25;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      traceFlag(g, this.xOf(due), band + 6, 11);
      g.stroke();
      g.fill();
    }
    const deadline = CONFIG.clock.deadlineMonth;
    if (this.visible(deadline, deadline)) {
      g.strokeStyle = UI_COLORS.bad;
      g.lineWidth = contrast ? 2 : 1.5;
      g.lineCap = 'round';
      traceCross(g, this.xOf(deadline), band, 3.5);
      g.stroke();
    }
  }

  /** Science chances that have opened: a slim bar each, filled as the data comes in. */
  private drawOpportunities(g: CanvasRenderingContext2D, state: CruiseState): void {
    const top = EVENT_Y - 3;
    const need = CONFIG.science.captureFraction;
    for (let i = 0; i < state.cursors.opportunityNext; i++) {
      const item = state.opportunities[i];
      if (item === undefined || !this.visible(item.startMonth, item.endMonth)) continue;
      const x0 = this.xOf(item.startMonth) + 1;
      const width = Math.max(6, this.xOf(item.endMonth) - x0 - 1);
      g.globalAlpha = item.status === 'open' || item.captured ? 1 : 0.5;
      roundRectPath(g, x0, top, width, 6, 3);
      g.fillStyle = CHANCE_TRACK;
      g.fill();
      const share = item.captured ? 1 : Math.min(1, item.dataCaptured / (item.dataTotal * need));
      if (share > 0) {
        roundRectPath(g, x0, top, Math.max(6, width * share), 6, 3);
        g.fillStyle = UI_COLORS.good;
        g.fill();
      }
      g.globalAlpha = 1;
    }
  }

  /** Blackouts that have been announced: fine hatching with a small sun. */
  private drawConjunctions(
    g: CanvasRenderingContext2D,
    state: CruiseState,
    contrast: boolean,
  ): void {
    const top = EVENT_Y - 4;
    for (let i = 0; i < state.conjunctions.length; i++) {
      const item = state.conjunctions[i];
      if (item === undefined || item.status === 'hidden') continue;
      if (!this.visible(item.startMonth, item.endMonth)) continue;
      const x0 = this.xOf(item.startMonth);
      const x1 = this.xOf(item.endMonth);
      g.save();
      g.beginPath();
      g.rect(x0, top, x1 - x0, 8);
      g.clip();
      g.fillStyle = HATCH_WASH;
      g.fillRect(x0, top, x1 - x0, 8);
      g.strokeStyle = contrast ? UI_COLORS.text2 : HATCH;
      g.lineWidth = 1;
      g.beginPath();
      for (let hx = x0 - 8; hx < x1 + 8; hx += HATCH_SPACING) {
        g.moveTo(hx, top + 8);
        g.lineTo(hx + 8, top);
      }
      g.stroke();
      g.restore();
      g.fillStyle = WORLD_COLORS.sun;
      g.beginPath();
      g.arc(x0, EVENT_Y, 3, 0, TAU);
      g.fill();
    }
  }

  /** Solar storms that have been announced: a small lightning bolt in their month. */
  private drawStorms(g: CanvasRenderingContext2D, state: CruiseState): void {
    for (let i = 0; i < state.storms.length; i++) {
      const item = state.storms[i];
      if (item === undefined || item.status === 'hidden') continue;
      if (!this.visible(item.month, item.month + 1)) continue;
      g.fillStyle = UI_COLORS.warn;
      traceBolt(g, this.xOf(item.month + 0.5), EVENT_Y, 11);
      g.fill();
    }
  }
}

/** True when mission month `m` is a January. */
function isJanuary(m: number): boolean {
  return (CONFIG.clock.launchMonth - 1 + m) % 12 === 0;
}

/** Year labels, built once ("2023" to "2031"), by years since launch. */
const YEAR_TEXT: readonly string[] = Array.from({ length: 9 }, (_, i) =>
  String(CONFIG.clock.launchYear + i),
);
