/**
 * LASER LINK view - real text laid over the playfield.
 *
 *   banner   shown while a pass is being set up: "Pass 2/6 · File 2/4", the
 *            stage title, its date and a big countdown number. A screen reader
 *            hears one short sentence about the new pass.
 *   chips    two small read-outs beside the beam, just above the spacecraft,
 *            each an icon, a word and a number: how far away the spacecraft
 *            really was, and how long its light really took (with the much
 *            shorter delay the game uses).
 *
 * Positions come from the layout and are set in layout() (on resize only). The
 * text changes only at the start of a pass and once per countdown second.
 */

import { h, setText } from '@/ui/dom';
import { icon } from '@/ui/kit';
import type { SceneLayout } from './layout';

/** Widest the banner gets, in CSS px. */
const BANNER_MAX_WIDTH = 360;

/** The fixed words of the overlay (from the game's content strings). */
export interface OverlayLabels {
  readonly distance: string;
  readonly lightTime: string;
  /** Shown small above the countdown number ("Link opens in"). */
  readonly countdown: string;
}

/** The words of one stage, as the overlay shows them. */
export interface StageText {
  readonly kicker: string;
  readonly title: string;
  readonly date: string;
  /** One sentence for screen readers about the new pass. */
  readonly announce: string;
  readonly miles: string;
  readonly km: string;
  readonly light: string;
  /** Empty, or a short note such as "Worked out from the distance". */
  readonly lightNote: string;
  readonly here: string;
}

/** The overlay of Laser Link. */
export class SceneOverlay {
  private readonly root: HTMLElement;
  private readonly banner: HTMLElement;
  private readonly kicker: HTMLElement;
  private readonly title: HTMLElement;
  private readonly date: HTMLElement;
  private readonly countdown: HTMLElement;
  private readonly live: HTMLElement;
  private readonly leftChip: HTMLElement;
  private readonly rightChip: HTMLElement;
  private readonly miles: HTMLElement;
  private readonly km: HTMLElement;
  private readonly light: HTMLElement;
  private readonly lightNote: HTMLElement;
  private readonly here: HTMLElement;
  private bannerShown = false;
  private chipsShown = false;

  constructor(parent: HTMLElement, labels: OverlayLabels) {
    this.kicker = h('div', { class: 'pm-ll-banner__kicker' });
    this.title = h('div', { class: 'pm-ll-banner__title' });
    this.date = h('div', { class: 'pm-ll-banner__date' });
    this.countdown = h('div', { class: 'pm-ll-banner__count' });
    this.banner = h(
      'div',
      { class: 'pm-ll-banner', aria: { hidden: true } },
      this.kicker,
      this.title,
      this.date,
      h('div', { class: 'pm-ll-banner__rule' }),
      h('div', { class: 'pm-ll-banner__count-label' }, labels.countdown),
      this.countdown,
    );
    // Screen readers hear the new pass once; the countdown itself is not read out.
    this.live = h('div', { class: 'pm-sr-only', role: 'status' });

    this.miles = h('div', { class: 'pm-ll-chip__value' });
    this.km = h('div', { class: 'pm-ll-chip__line' });
    this.leftChip = h(
      'div',
      { class: 'pm-ll-chip pm-ll-chip--left' },
      h('div', { class: 'pm-ll-chip__kicker' }, icon('satellite', 14), labels.distance),
      this.miles,
      this.km,
    );
    this.light = h('div', { class: 'pm-ll-chip__value' });
    this.lightNote = h('div', { class: 'pm-ll-chip__line pm-ll-chip__note' });
    this.here = h('div', { class: 'pm-ll-chip__line' });
    this.rightChip = h(
      'div',
      { class: 'pm-ll-chip pm-ll-chip--right' },
      h('div', { class: 'pm-ll-chip__kicker' }, icon('clock', 14), labels.lightTime),
      this.light,
      this.lightNote,
      this.here,
    );

    this.root = h(
      'div',
      { class: 'pm-ll-overlay' },
      this.leftChip,
      this.rightChip,
      this.banner,
      this.live,
    );
    parent.appendChild(this.root);
  }

  /** Places the banner and the labels for a new layout. */
  layout(layout: SceneLayout): void {
    this.root.classList.toggle('is-compact', layout.compact);
    const bannerWidth = Math.max(0, Math.min(BANNER_MAX_WIDTH, layout.safeWidth - 32));
    this.banner.style.top = `${Math.round(layout.middleY)}px`;
    this.banner.style.left = `${Math.round(layout.safeX + (layout.safeWidth - bannerWidth) / 2)}px`;
    this.banner.style.width = `${Math.round(bannerWidth)}px`;
    const bottom = Math.round(layout.height - layout.chipBottom);
    const width = `${Math.round(layout.chipWidth)}px`;
    this.leftChip.style.bottom = `${bottom}px`;
    this.leftChip.style.left = `${Math.round(layout.safeX + 12)}px`;
    this.leftChip.style.width = width;
    this.rightChip.style.bottom = `${bottom}px`;
    this.rightChip.style.right = `${Math.round(layout.width - layout.safeX - layout.safeWidth + 12)}px`;
    this.rightChip.style.width = width;
  }

  /** Shows the banner for a new pass and fills the labels with its stage. */
  showStage(text: StageText, countdown: string): void {
    setText(this.kicker, text.kicker);
    setText(this.title, text.title);
    setText(this.date, text.date);
    setText(this.countdown, countdown);
    setText(this.live, text.announce);
    setText(this.miles, text.miles);
    setText(this.km, text.km);
    setText(this.light, text.light);
    setText(this.lightNote, text.lightNote);
    this.lightNote.hidden = text.lightNote === '';
    setText(this.here, keepUnitWithNumber(text.here));
    this.setBanner(true);
    this.setChips(true);
  }

  /** Changes the countdown line ("Link opens in 2"). */
  setCountdown(text: string): void {
    setText(this.countdown, text);
  }

  /** Hides or shows the banner. */
  setBanner(visible: boolean): void {
    if (visible === this.bannerShown) return;
    this.bannerShown = visible;
    this.banner.classList.toggle('is-visible', visible);
    this.root.classList.toggle('is-banner-visible', visible);
  }

  /** Hides or shows the two labels beside the beam. */
  setChips(visible: boolean): void {
    if (visible === this.chipsShown) return;
    this.chipsShown = visible;
    this.root.classList.toggle('is-chips-visible', visible);
  }

  destroy(): void {
    this.root.remove();
  }
}

/**
 * Joins a short unit at the end of a line to the number before it with a
 * no-break space ("0.7 s"), so that a narrow label never leaves the unit alone
 * on a line of its own. The words stay exactly as written.
 */
export function keepUnitWithNumber(text: string): string {
  return text.replace(/(\d) ([a-z]{1,3})$/i, '$1\u00a0$2');
}
