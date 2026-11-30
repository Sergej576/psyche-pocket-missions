/**
 * CRUISE CONTROL - real text laid over the picture.
 *
 *   RIBBON   a card of thick glass under the map. Its top line is the header:
 *            today's date and the arrival forecast ("On track", "Late · Oct 2029",
 *            "On time even coasting"); its bottom line is the timeline strip, a
 *            small canvas of its own (ribbon.ts) laid over the glass here.
 *   NOTES    up to three short status lines over the spacecraft for what is going
 *            on right now: an engine problem, safe mode, a blackout, a check-in, a
 *            storm on its way, an open science chance. Icon + words, never colour alone.
 *   LABEL    the name and a live value of a spacecraft part the player tapped.
 *
 * The overlay layer lets taps through to the canvas, so nothing here is a control.
 * Text is rewritten only when it changes: callers pass a number that stands for
 * what they want to show and build the words only when show() says it changed.
 */

import { h, setAttr, setText } from '@/ui/dom';
import { type IconName, icon } from '@/ui/kit';
import { type CruiseIconName, cruiseIcon, isCruiseIcon } from './icons';
import type { SceneLayout } from './layout';
import type { EtaKind } from './status';
import { dateLabel, STRINGS } from './text';

/** The situations a note can describe, in order of importance. */
export const NOTE_KINDS = [
  'anomaly',
  'safe',
  'blackout',
  'flyby',
  'checkin',
  'storm',
  'science',
  'captured',
] as const;

/** One kind of note. */
export type NoteKind = (typeof NOTE_KINDS)[number];

const NOTE_LOOK: Readonly<
  Record<NoteKind, { tone: 'bad' | 'warn' | 'info' | 'good'; icon: IconName | CruiseIconName }>
> = {
  anomaly: { tone: 'bad', icon: 'triangle-alert' },
  safe: { tone: 'warn', icon: 'circle-pause' },
  blackout: { tone: 'warn', icon: 'sun' },
  flyby: { tone: 'info', icon: 'orbit' },
  checkin: { tone: 'info', icon: 'satellite-dish' },
  storm: { tone: 'warn', icon: 'cloud-lightning' },
  science: { tone: 'good', icon: 'microscope' },
  captured: { tone: 'good', icon: 'circle-check' },
};

const ETA_ICONS: Readonly<Record<EtaKind, IconName>> = {
  onTime: 'circle-check',
  late: 'clock',
  tooLate: 'circle-x',
  coast: 'circle-check',
  arrived: 'star',
};
const ETA_TONES: Readonly<Record<EtaKind, 'good' | 'warn' | 'bad'>> = {
  onTime: 'good',
  late: 'warn',
  tooLate: 'bad',
  coast: 'good',
  arrived: 'good',
};

/** Side margin of the ribbon's header inside the card (the strip uses the same). */
const RIBBON_INSET = 14;

interface Note {
  readonly el: HTMLDivElement;
  readonly text: HTMLSpanElement;
  active: boolean;
  key: number;
}

function anyIcon(name: IconName | CruiseIconName, size: number): SVGSVGElement {
  return isCruiseIcon(name) ? cruiseIcon(name, size) : icon(name, size);
}

function noteIcon(name: IconName | CruiseIconName): SVGSVGElement {
  const drawing = anyIcon(name, 15);
  drawing.classList.add('pm-cc-note__icon');
  return drawing;
}

/** The text layer of the game. */
export class Overlay {
  readonly el: HTMLDivElement;

  private readonly ribbon: HTMLDivElement;
  private readonly header: HTMLDivElement;
  private readonly date: HTMLSpanElement;
  private readonly eta: HTMLSpanElement;
  private readonly etaValue: HTMLSpanElement;
  private readonly etaIcons: Readonly<Record<EtaKind, SVGSVGElement>>;
  private readonly noteBox: HTMLDivElement;
  private readonly notes: Readonly<Record<NoteKind, Note>>;
  private readonly label: HTMLDivElement;
  private maxNotes = 3;
  private notesChanged = true;
  private shownDate = -1;
  private shownEta = Number.NaN;

  /** `strip` is the timeline's canvas: it lies on the ribbon's glass, under the header. */
  constructor(parent: HTMLElement, strip: HTMLCanvasElement) {
    this.date = h('span', { class: 'pm-cc-head__date pm-num' });
    this.etaValue = h('span', { class: 'pm-cc-head__value' });
    const icons = {} as Record<EtaKind, SVGSVGElement>;
    const iconBox = h('span', { class: 'pm-cc-head__icons', aria: { hidden: true } });
    for (const kind of Object.keys(ETA_ICONS) as EtaKind[]) {
      const drawing = icon(ETA_ICONS[kind], 15);
      drawing.setAttribute('data-for', kind);
      icons[kind] = drawing;
      iconBox.appendChild(drawing);
    }
    this.etaIcons = icons;
    this.eta = h(
      'span',
      { class: 'pm-cc-head__eta', data: { tone: 'good', kind: 'onTime' } },
      h('span', { class: 'pm-cc-head__label' }, STRINGS['eta.label']),
      iconBox,
      this.etaValue,
    );
    this.header = h('div', { class: 'pm-cc-head' }, this.date, this.eta);

    const notes = {} as Record<NoteKind, Note>;
    this.noteBox = h('div', { class: 'pm-cc-notes' });
    for (const kind of NOTE_KINDS) {
      const look = NOTE_LOOK[kind];
      const text = h('span', { class: 'pm-cc-note__text' });
      const el = h(
        'div',
        { class: 'pm-cc-note', data: { tone: look.tone, kind }, attrs: { hidden: true } },
        noteIcon(look.icon),
        text,
      );
      notes[kind] = { el, text, active: false, key: Number.NaN };
      this.noteBox.appendChild(el);
    }
    this.notes = notes;
    this.label = h('div', { class: 'pm-cc-label', attrs: { hidden: true } });

    this.ribbon = h('div', { class: 'pm-cc-ribbon' });
    this.el = h(
      'div',
      { class: 'pm-cc-overlay' },
      this.ribbon,
      strip,
      this.header,
      this.noteBox,
      this.label,
    );
    parent.appendChild(this.el);
  }

  /** Places the ribbon card and its header, and up to `rows` notes over the spacecraft. */
  layout(layout: SceneLayout, rows: number): void {
    const ribbon = layout.ribbon;
    const card = this.ribbon.style;
    card.left = `${ribbon.x}px`;
    card.top = `${ribbon.y}px`;
    card.width = `${ribbon.w}px`;
    card.height = `${ribbon.h}px`;
    const style = this.header.style;
    style.left = `${ribbon.x + RIBBON_INSET}px`;
    style.top = `${ribbon.y + 2}px`;
    style.width = `${Math.max(0, ribbon.w - 2 * RIBBON_INSET)}px`;
    style.height = `${layout.ribbonHeader}px`;
    const craft = layout.craft;
    const notes = this.noteBox.style;
    notes.left = `${craft.x + layout.pad}px`;
    notes.right = `${layout.pad}px`;
    notes.top = `${craft.y + 4}px`;
    // Where only one note fits, it keeps to one line (see the style sheet).
    setAttr(this.noteBox, 'data-rows', String(rows));
    this.maxNotes = rows;
    this.notesChanged = true;
  }

  /** Shows today's date; `month` is the whole month index. */
  setDate(month: number): void {
    if (month === this.shownDate) return;
    this.shownDate = month;
    setText(this.date, dateLabel(month));
  }

  /**
   * True when the arrival forecast must be rewritten with writeEta(): `key` stands
   * for what it shows (kind and month together) and changed since the last time.
   */
  etaChanged(key: number): boolean {
    if (key === this.shownEta) return false;
    this.shownEta = key;
    return true;
  }

  /** Writes the arrival forecast. */
  writeEta(kind: EtaKind, text: string): void {
    this.eta.setAttribute('data-kind', kind);
    this.eta.setAttribute('data-tone', ETA_TONES[kind]);
    setText(this.etaValue, text);
    for (const name of Object.keys(this.etaIcons) as EtaKind[]) {
      (this.etaIcons[name] as SVGSVGElement).style.display = name === kind ? 'block' : 'none';
    }
  }

  /**
   * Turns a note on or off. Returns true when its words have to be (re)written with
   * writeNote(): the note just appeared, or `key` (what it shows) changed.
   */
  showNote(kind: NoteKind, on: boolean, key = 0): boolean {
    const note = this.notes[kind];
    if (on !== note.active) {
      note.active = on;
      this.notesChanged = true;
      if (!on) note.key = Number.NaN;
    }
    if (!on || key === note.key) return false;
    note.key = key;
    return true;
  }

  /** Writes the words of a note. */
  writeNote(kind: NoteKind, text: string): void {
    setText(this.notes[kind].text, text);
  }

  /** Applies the note changes of this frame: only the most important ones are shown. */
  flushNotes(): void {
    if (!this.notesChanged) return;
    this.notesChanged = false;
    let shown = 0;
    for (const kind of NOTE_KINDS) {
      const note = this.notes[kind];
      const visible = note.active && shown < this.maxNotes;
      if (visible) shown += 1;
      if (note.el.hidden === visible) note.el.hidden = !visible;
    }
  }

  /** Shows the label of a tapped part centred over (x, y) of the canvas, kept inside its width. */
  showLabel(text: string, x: number, y: number, width: number): void {
    setText(this.label, text);
    const style = this.label.style;
    style.maxWidth = `${Math.max(120, width - 24)}px`;
    this.label.hidden = false;
    // Measured once per tap: the label's own width keeps both of its edges on screen.
    const half = this.label.offsetWidth / 2;
    style.left = `${Math.max(12 + half, Math.min(x, width - 12 - half))}px`;
    style.top = `${y}px`;
  }

  /** Hides the part label. */
  hideLabel(): void {
    this.label.hidden = true;
  }

  /** Removes the layer. */
  destroy(): void {
    this.el.remove();
  }
}
