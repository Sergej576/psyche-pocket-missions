/**
 * GRAVITY ASSIST view: real text laid over the scene.
 *
 *  - The INTRO banner before each flyby ("Flyby 3 of 5 · Fuzzy fix" and one line
 *    of advice). Tapping it starts the approach; it also goes away by itself.
 *  - The SWING-BY card: the speed gained, rolling up while Mars swings the
 *    spacecraft round, which becomes the RESULT card: stars, the speed gained as
 *    one big number, and the rest as small icon-and-number chips.
 *  - A hidden live region, so screen readers hear the forecast after a nudge and
 *    how each flyby ended.
 *
 * The banner and the swing-by card sit in the lower middle of the play area,
 * between Mars and the start of the approach, where nothing important is drawn at
 * those moments (on short screens the swing-by card is a capsule at the top of the
 * play area instead). The result card comes up over Mars (the spacecraft has left
 * by then), clear of the session's milestone below the HUD and of the toasts that
 * dock above the control deck. All of them float over the scene as thick glass
 * (gravity-assist.css).
 */

import { gravityAssistContent } from '@/content/games/gravity-assist';
import { h, setText } from '@/ui/dom';
import { fill, type IconName, icon } from '@/ui/kit';

const TEXT = gravityAssistContent.strings;

/** One small figure of the result card: an icon and a number (the label is for screen readers). */
export interface ResultFact {
  readonly icon: IconName;
  /** "Closest pass". */
  readonly label: string;
  /** "3,450 km up". */
  readonly value: string;
}

/** What the result card shows after a flyby. */
export interface ResultView {
  passed: boolean;
  /** "Flyby 2 passed". */
  title: string;
  stars: number;
  /** The speed gained, the big number: "+933 mph". */
  speed: string;
  /** One quiet line under it: "+1,501 km/h · best +933 mph". */
  detail: string;
  /** Two or three small figures. */
  facts: readonly ResultFact[];
  /** Why a flyby was lost, or a note about the real flyby; '' for none. */
  note: string;
  /** True when the session shows a milestone below the HUD with this result: the card leaves room for it. */
  milestone: boolean;
}

/** The overlay elements of one session. */
export class StageOverlay {
  private readonly root: HTMLElement;
  private readonly banner: HTMLButtonElement;
  private readonly bannerKicker: HTMLElement;
  private readonly bannerTitle: HTMLElement;
  private readonly bannerAdvice: HTMLElement;
  private readonly bannerTimer: HTMLElement;
  private readonly card: HTMLElement;
  private readonly cardTitle: HTMLElement;
  private readonly cardIconSlot: HTMLElement;
  private readonly cardStars: HTMLElement;
  private readonly cardStarList: SVGSVGElement[] = [];
  private readonly cardSpeed: HTMLElement;
  private readonly cardSpeedLabel: HTMLElement;
  private readonly cardSpeedValue: HTMLElement;
  private readonly cardDetail: HTMLElement;
  private readonly cardFacts: HTMLElement;
  private readonly cardNote: HTMLElement;
  private readonly live: HTMLElement;
  /** The band of the canvas (px from its top) that the banner or the card covers; NaN when none. */
  coverTop = Number.NaN;
  coverBottom = Number.NaN;
  /** Where the banner and the swing-by card are centred, and where the result card is (px). */
  private center = 0;
  private resultCenter = 0;
  /** What is (about to be) up: it decides where the layer centres its content. */
  private mode: 'banner' | 'swing' | 'result' = 'banner';
  private readonly passIcon = icon('circle-check', 22);
  private readonly failIcon = icon('circle-x', 22);

  constructor(overlay: HTMLElement, onContinue: () => void) {
    this.bannerKicker = h('span', { class: 'pm-ga-banner__kicker' });
    this.bannerTitle = h('span', { class: 'pm-ga-banner__title' });
    this.bannerAdvice = h('span', { class: 'pm-ga-banner__advice' });
    this.bannerTimer = h('span', { class: 'pm-ga-banner__timer', aria: { hidden: true } });
    this.banner = h(
      'button',
      {
        class: 'pm-ga-banner',
        attrs: { type: 'button', hidden: true },
        on: { click: onContinue },
      },
      this.bannerKicker,
      this.bannerTitle,
      this.bannerAdvice,
      h('span', { class: 'pm-ga-banner__hint' }, TEXT['banner.continue']),
      this.bannerTimer,
    );

    for (let i = 0; i < 3; i++) {
      const star = icon('star', 26);
      star.classList.add('pm-ga-star');
      this.cardStarList.push(star);
    }
    this.cardIconSlot = h('span', { class: 'pm-ga-card__icon' });
    this.cardTitle = h('span', { class: 'pm-ga-card__title' });
    this.cardStars = h('span', { class: 'pm-ga-card__stars' }, this.cardStarList);
    this.cardSpeedLabel = h('span', { class: 'pm-ga-card__speed-label' });
    this.cardSpeedValue = h('span', { class: 'pm-ga-card__speed-value pm-num' });
    this.cardDetail = h('span', { class: 'pm-ga-card__detail pm-num' });
    this.cardSpeed = h(
      'span',
      { class: 'pm-ga-card__speed' },
      this.cardSpeedLabel,
      this.cardSpeedValue,
      this.cardDetail,
    );
    this.cardFacts = h('span', { class: 'pm-ga-card__facts' });
    this.cardNote = h('p', { class: 'pm-ga-card__note' });
    this.card = h(
      'div',
      { class: 'pm-ga-card', attrs: { hidden: true }, aria: { hidden: true } },
      h('span', { class: 'pm-ga-card__head' }, this.cardIconSlot, this.cardTitle),
      this.cardStars,
      this.cardSpeed,
      this.cardFacts,
      this.cardNote,
    );
    this.live = h('div', { class: 'pm-sr-only', aria: { live: 'polite', atomic: true } });
    this.root = h('div', { class: 'pm-ga-overlay' }, this.banner, this.card, this.live);
    overlay.appendChild(this.root);
  }

  /**
   * Where the banner and the cards go: the banner and the swing-by card centred
   * on `centerY`, the result card on `resultCenterY` (px from the top of the
   * canvas), always inside the play area that starts `safeTop` px below the top
   * of the canvas and ends `safeBottom` px above its bottom (see .pm-ga-overlay).
   */
  place(centerY: number, resultCenterY: number, safeTop: number, safeBottom: number): void {
    this.center = Math.round(centerY);
    this.resultCenter = Math.round(resultCenterY);
    this.root.style.setProperty('--pm-ga-top', `${Math.round(safeTop)}px`);
    this.root.style.setProperty('--pm-ga-bottom', `${Math.round(safeBottom)}px`);
    this.setMode(this.mode, this.root.classList.contains('is-reserve'));
    // A banner or card that is up has moved with it.
    if (!this.banner.hidden) this.measure(this.banner);
    else if (!this.card.hidden) this.measure(this.card);
  }

  /**
   * Places the layer's content for what is (about to be) up. The classes let the
   * style sheet do the rest: room for the session's milestone above the result
   * card (`reserve`), and the swing-by card as a capsule at the top on short screens.
   */
  private setMode(mode: 'banner' | 'swing' | 'result', reserve = false): void {
    this.mode = mode;
    this.root.classList.toggle('is-swing', mode === 'swing');
    this.root.classList.toggle('is-reserve', mode === 'result' && reserve);
    const center = mode === 'result' ? this.resultCenter : this.center;
    this.root.style.setProperty('--pm-ga-center', `${center}px`);
  }

  /** Shows the intro of a flyby for `seconds` (the shrinking bar shows the time). */
  showBanner(kicker: string, title: string, advice: string, seconds: number): void {
    this.hideCard();
    setText(this.bannerKicker, kicker);
    setText(this.bannerTitle, title);
    setText(this.bannerAdvice, advice);
    this.bannerTimer.style.animationDuration = `${seconds}s`;
    // Restarts the bar's animation for a new banner.
    this.bannerTimer.classList.remove('is-running');
    void this.bannerTimer.offsetWidth;
    this.bannerTimer.classList.add('is-running');
    this.setMode('banner');
    this.banner.hidden = false;
    this.measure(this.banner);
    this.announce(`${kicker}. ${title}. ${advice}`);
  }

  hideBanner(): void {
    if (!this.banner.hidden) this.clearCover();
    this.banner.hidden = true;
    this.bannerTimer.classList.remove('is-running');
  }

  /** The swing-by has begun: the card shows the speed gained so far. */
  showSwing(): void {
    this.hideBanner();
    this.card.classList.remove('is-result', 'is-passed', 'is-missed');
    setText(this.cardTitle, '');
    this.cardIconSlot.textContent = '';
    this.cardStars.hidden = true;
    setText(this.cardSpeedLabel, TEXT['swing.speedGain']);
    this.cardDetail.hidden = true;
    this.cardFacts.textContent = '';
    this.cardNote.hidden = true;
    this.setMode('swing');
    this.card.hidden = false;
    this.measure(this.card);
  }

  /** Updates the rolling speed figure of the swing-by card. */
  setSpeed(text: string): void {
    setText(this.cardSpeedValue, text);
  }

  /** The flyby was judged: the card shows how it went. */
  showResult(view: Readonly<ResultView>): void {
    this.hideBanner();
    // The swing-by card goes and the result comes in at its own place, with the
    // same short entrance (reading the layout makes the browser see the card gone).
    this.hideCard();
    void this.card.offsetWidth;
    this.setMode('result', view.milestone);
    this.card.classList.add('is-result');
    this.card.classList.toggle('is-passed', view.passed);
    this.card.classList.toggle('is-missed', !view.passed);
    setText(this.cardTitle, view.title);
    this.cardIconSlot.textContent = '';
    this.cardIconSlot.appendChild(view.passed ? this.passIcon : this.failIcon);
    this.cardStars.hidden = !view.passed;
    for (let i = 0; i < this.cardStarList.length; i++) {
      (this.cardStarList[i] as SVGSVGElement).classList.toggle('is-on', i < view.stars);
    }
    setText(this.cardSpeedLabel, TEXT['result.speedGained']);
    setText(this.cardSpeedValue, view.speed);
    setText(this.cardDetail, view.detail);
    this.cardDetail.hidden = view.detail === '';
    this.cardFacts.textContent = '';
    let facts = '';
    for (const fact of view.facts) {
      this.cardFacts.appendChild(
        h(
          'span',
          { class: 'pm-ga-card__fact' },
          icon(fact.icon, 16),
          h('span', { class: 'pm-num' }, fact.value),
        ),
      );
      facts += ` ${fact.label}: ${fact.value}.`;
    }
    this.cardNote.hidden = view.note === '';
    setText(this.cardNote, view.note);
    this.card.hidden = false;
    this.measure(this.card);
    const stars = view.passed ? ` ${fill(TEXT['forecast.stars'], { count: view.stars })}.` : '';
    this.announce(
      `${view.title}.${stars} ${TEXT['result.speedGained']}: ${view.speed}.${facts} ${view.note}`,
    );
  }

  hideCard(): void {
    if (!this.card.hidden) this.clearCover();
    this.card.hidden = true;
  }

  /** Says something to screen readers (politely, after what they are reading). */
  announce(text: string): void {
    // Changing the text is what makes the live region speak; the same text twice needs a reset.
    if (this.live.textContent === text) this.live.textContent = '';
    this.live.textContent = text;
  }

  /**
   * Remembers which band of the canvas `element` covers (read once, when it
   * appears). The layout box is read, not the box on screen: the element may still
   * be sliding in. This layer starts below the HUD, so its own offset is added.
   */
  private measure(element: HTMLElement): void {
    const height = element.offsetHeight;
    if (height > 0) {
      this.coverTop = this.root.offsetTop + element.offsetTop;
      this.coverBottom = this.coverTop + height;
    } else this.clearCover();
  }

  private clearCover(): void {
    this.coverTop = Number.NaN;
    this.coverBottom = Number.NaN;
  }

  destroy(): void {
    this.root.remove();
  }
}
