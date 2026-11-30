/**
 * LASER LINK view - the control deck under the playfield.
 *
 *   [ < ]  [ picture | File name        ]  [ > ]
 *          [         | Lock ━━━──   42% ]
 *          [         | ======-------    ]
 *
 * The middle card shows the file being downloaded: its picture (revealed row by
 * row as data arrives), its name, the lock level as five pips plus a word, the
 * percentage and a thin progress bar. The two buttons steer the laser while they
 * are held, for players who prefer buttons to dragging (and for switch access).
 *
 * The deck touches the DOM only when a shown value really changes (a new percent,
 * one more lock pip ...), never just because a frame was drawn.
 */

import type { Unsubscribe } from '@/engine/api';
import type { GameInput } from '@/logic/api';
import { h, setText } from '@/ui/dom';
import { bindHold, fill, iconButton } from '@/ui/kit';
import { drawThumbnail, THUMB_ROWS } from './thumbnails';

/** Size of the file picture in CSS px. */
export const THUMB_WIDTH = 64;
export const THUMB_HEIGHT = 48;
/** Number of lock pips. */
const LOCK_PIPS = 5;
/** Most pixels per CSS pixel of the picture: more would only cost memory. */
const MAX_THUMB_DENSITY = 2;

/** The words the deck shows (from the game's content strings). */
export interface DeckText {
  readonly label: string;
  readonly lock: string;
  readonly locked: string;
  readonly received: string;
  readonly percent: string;
  readonly left: string;
  readonly right: string;
}

/** The names of the input actions the two buttons hold. */
export interface DeckActions {
  readonly left: string;
  readonly right: string;
}

/** What the card shows; the deck compares it with what is on screen. */
type CardMode = 'loading' | 'locked' | 'received';

/** The bottom control deck of Laser Link. */
export class ControlDeck {
  /** The deck's root element (appended to the game's panel). */
  readonly element: HTMLElement;
  private readonly text: DeckText;
  private readonly card: HTMLElement;
  private readonly name: HTMLElement;
  private readonly lockWord: HTMLElement;
  private readonly pips: HTMLElement[] = [];
  private readonly percent: HTMLElement;
  private readonly fillBar: HTMLElement;
  private readonly thumb: HTMLCanvasElement;
  private readonly thumbContext: CanvasRenderingContext2D | null;
  private readonly unbind: Unsubscribe[];

  // What is on screen now.
  private stage = -1;
  private shownPercent = -1;
  private shownBar = -1;
  private shownPips = -1;
  private shownRows = -1;
  private mode: CardMode | null = null;

  constructor(panel: HTMLElement, input: GameInput, text: DeckText, actions: DeckActions) {
    this.text = text;
    const left = iconButton({
      icon: 'chevron-left',
      label: text.left,
      silent: true,
      className: 'pm-ll-nudge',
    });
    const right = iconButton({
      icon: 'chevron-right',
      label: text.right,
      silent: true,
      className: 'pm-ll-nudge',
    });

    const density = Math.min(
      MAX_THUMB_DENSITY,
      Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1),
    );
    this.thumb = h('canvas', {
      class: 'pm-ll-thumb',
      attrs: {
        width: Math.round(THUMB_WIDTH * density),
        height: Math.round(THUMB_HEIGHT * density),
      },
      aria: { hidden: true },
    });
    this.thumbContext = this.thumb.getContext('2d');
    this.thumbContext?.scale(density, density);

    this.name = h('span', { class: 'pm-ll-file__name' });
    this.lockWord = h('span', { class: 'pm-ll-lock__word' }, text.lock);
    const pipRow = h('span', { class: 'pm-ll-lock__pips', aria: { hidden: true } });
    for (let i = 0; i < LOCK_PIPS; i++) {
      const pip = h('span', { class: 'pm-ll-lock__pip' });
      this.pips.push(pip);
      pipRow.appendChild(pip);
    }
    this.percent = h('span', { class: 'pm-ll-file__percent' });
    this.fillBar = h('span', { class: 'pm-ll-file__fill' });

    this.card = h(
      'div',
      { class: 'pm-ll-file', role: 'group', aria: { label: text.label } },
      this.thumb,
      h(
        'div',
        { class: 'pm-ll-file__body' },
        this.name,
        h(
          'div',
          { class: 'pm-ll-file__row' },
          h('span', { class: 'pm-ll-lock' }, this.lockWord, pipRow),
          this.percent,
        ),
        h('span', { class: 'pm-ll-file__bar', aria: { hidden: true } }, this.fillBar),
      ),
    );
    this.element = h('div', { class: 'pm-ll-deck' }, left, this.card, right);
    panel.appendChild(this.element);

    this.unbind = [bindHold(left, input, actions.left), bindHold(right, input, actions.right)];
  }

  /** Shows a new file (at the start of every pass): its name and an empty picture. */
  setFile(stage: number, name: string): void {
    this.stage = stage;
    setText(this.name, name);
    this.card.classList.remove('is-complete');
    this.shownRows = -1;
    this.shownPercent = -1;
    this.shownBar = -1;
    this.update(0, 0, false);
  }

  /**
   * Shows the download state: `fraction` of the file (0..1), the lock level (0..1)
   * and whether the lock is complete. Cheap to call every step.
   */
  update(fraction: number, lock: number, locked: boolean): void {
    const percent = Math.floor(Math.min(1, Math.max(0, fraction)) * 100 + 1e-6);
    if (percent !== this.shownPercent) {
      this.shownPercent = percent;
      setText(this.percent, fill(this.text.percent, { percent }));
    }
    // The bar moves in steps of half a percent: smooth enough, and few style changes.
    const bar = Math.round(Math.min(1, Math.max(0, fraction)) * 200) / 200;
    if (bar !== this.shownBar) {
      this.shownBar = bar;
      this.fillBar.style.transform = `scaleX(${bar})`;
    }
    const pips = locked ? LOCK_PIPS : Math.min(LOCK_PIPS - 1, Math.floor(lock * LOCK_PIPS + 1e-6));
    if (pips !== this.shownPips) {
      this.shownPips = pips;
      for (let i = 0; i < LOCK_PIPS; i++) {
        this.pips[i]?.classList.toggle('is-on', i < pips);
      }
    }
    const mode: CardMode = fraction >= 1 ? 'received' : locked ? 'locked' : 'loading';
    if (mode !== this.mode) {
      this.mode = mode;
      setText(
        this.lockWord,
        mode === 'received'
          ? this.text.received
          : mode === 'locked'
            ? this.text.locked
            : this.text.lock,
      );
      this.card.classList.toggle('is-locked', mode === 'locked');
      this.card.classList.toggle('is-received', mode === 'received');
    }
    const rows = fraction >= 1 ? THUMB_ROWS : Math.floor(Math.max(0, fraction) * THUMB_ROWS);
    if (rows !== this.shownRows) {
      this.shownRows = rows;
      this.paintThumb(rows / THUMB_ROWS);
    }
  }

  /** The file is complete: the picture pops (unless motion is reduced). */
  celebrate(reducedMotion: boolean): void {
    this.update(1, 1, true);
    if (reducedMotion) return;
    this.card.classList.remove('is-complete');
    // Reading a layout value restarts the CSS animation when the class comes back.
    void this.card.offsetWidth;
    this.card.classList.add('is-complete');
  }

  /** Removes the deck and its button bindings. */
  destroy(): void {
    for (const unbind of this.unbind) unbind();
    this.unbind.length = 0;
    this.element.remove();
  }

  private paintThumb(revealed: number): void {
    const g = this.thumbContext;
    if (g === null) return;
    g.clearRect(0, 0, THUMB_WIDTH, THUMB_HEIGHT);
    drawThumbnail(g, Math.max(0, this.stage), THUMB_WIDTH, THUMB_HEIGHT, revealed);
  }
}
