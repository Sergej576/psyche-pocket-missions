/**
 * GRAVITY ASSIST view: the control deck at the bottom of the screen.
 *
 *   ┌─────────────────────────────────────────────┐
 *   │ ★★☆  +842 mph  6,100 km up                   │
 *   │ [◀ NUDGE]   NUDGE POWER 62%   [NUDGE ▶]      │
 *   │             ▮▮▮▮▮▮▯▯▯ locks in 8 s           │
 *   └─────────────────────────────────────────────┘
 *
 * The two big buttons are hold controls (bindHold): the game reads them through
 * GameInput like the keyboard. Between them, "nudge power" shows how far one
 * second of nudging moves the flyby point compared with the start of the approach:
 * the lesson of the game as a draining bar. The forecast line repeats in words
 * what the scene shows next to the flyby point.
 *
 * Every setter writes to the page only when a shown value has changed.
 */

import { gravityAssistContent } from '@/content/games/gravity-assist';
import type { Unsubscribe } from '@/engine/api';
import type { GameInput } from '@/logic/api';
import { h, setAttr, setText } from '@/ui/dom';
import { bindHold, button, fill, icon, setDisabled, srOnly } from '@/ui/kit';

const TEXT = gravityAssistContent.strings;

/** The actions of the two hold controls (also bound to keys by the game). */
export const ACTION_LEFT = 'nudge-left';
export const ACTION_RIGHT = 'nudge-right';

/** What the forecast line shows. */
export interface ForecastView {
  /** 0..3, or -1 to hide the stars (a failing forecast shows a warning instead). */
  stars: number;
  /** Main figure, e.g. "+842 mph". */
  main: string;
  /** Secondary figure, e.g. "6,100 km up". */
  detail: string;
  /** Warning word with an icon ("Wrong side"), or '' for none. */
  warning: string;
  /** 'bad' for a flyby that would be lost, 'warn' for a weaker or risky one. */
  warningTone: 'warn' | 'bad';
}

/** Builds and updates the deck. One per session; destroy() removes it. */
export class ControlDeck {
  readonly root: HTMLElement;
  readonly left: HTMLButtonElement;
  readonly right: HTMLButtonElement;
  private readonly unbinders: Unsubscribe[];
  private readonly starIcons: HTMLElement;
  private readonly starList: SVGSVGElement[] = [];
  private readonly main: HTMLElement;
  private readonly detail: HTMLElement;
  private readonly warning: HTMLElement;
  private readonly warningText: HTMLElement;
  private readonly powerValue: HTMLElement;
  private readonly powerFill: HTMLElement;
  private readonly powerNote: HTMLElement;
  private shownStars = -2;
  private shownPower = -1;
  private unavailable: string | null = null;
  private echoLeft = false;
  private echoRight = false;

  constructor(panel: HTMLElement, input: GameInput) {
    this.left = button({
      label: TEXT['control.nudge'],
      icon: 'chevron-left',
      silent: true,
      ariaLabel: TEXT['control.nudgeLeft'],
      className: 'pm-ga-nudge pm-ga-nudge--left',
      attrs: { 'aria-pressed': 'false', 'data-action': ACTION_LEFT },
    });
    this.right = button({
      label: TEXT['control.nudge'],
      icon: 'chevron-right',
      iconPosition: 'end',
      silent: true,
      ariaLabel: TEXT['control.nudgeRight'],
      className: 'pm-ga-nudge pm-ga-nudge--right',
      attrs: { 'aria-pressed': 'false', 'data-action': ACTION_RIGHT },
    });

    for (let i = 0; i < 3; i++) {
      const star = icon('star', 16);
      star.classList.add('pm-ga-star');
      this.starList.push(star);
    }
    this.starIcons = h('span', { class: 'pm-ga-stars', role: 'img' }, this.starList);
    this.main = h('span', { class: 'pm-ga-forecast__main pm-num' });
    this.detail = h('span', { class: 'pm-ga-forecast__detail pm-num' });
    this.warningText = h('span', null);
    this.warning = h(
      'span',
      { class: 'pm-ga-chip', attrs: { hidden: true } },
      icon('triangle-alert', 16),
      this.warningText,
    );
    const forecast = h(
      'div',
      { class: 'pm-ga-forecast' },
      srOnly(TEXT['forecast.label']),
      this.starIcons,
      this.warning,
      this.main,
      this.detail,
    );

    this.powerValue = h('span', { class: 'pm-ga-power__value pm-num' });
    this.powerFill = h('span', { class: 'pm-ga-power__fill' });
    this.powerNote = h('span', { class: 'pm-ga-power__note' });
    const power = h(
      'div',
      { class: 'pm-ga-power' },
      h(
        'span',
        { class: 'pm-ga-power__head' },
        h('span', { class: 'pm-ga-power__label' }, TEXT['power.label']),
        this.powerValue,
      ),
      h('span', { class: 'pm-ga-power__track', aria: { hidden: true } }, this.powerFill),
      this.powerNote,
    );

    this.root = h(
      'div',
      { class: 'pm-ga-deck' },
      forecast,
      h('div', { class: 'pm-ga-controls' }, this.left, power, this.right),
    );
    panel.appendChild(this.root);

    this.unbinders = [
      bindHold(this.left, input, ACTION_LEFT),
      bindHold(this.right, input, ACTION_RIGHT),
    ];
  }

  /**
   * Nudge power: `fraction` (0..1) of what a nudge could do at the start of the
   * approach, with a note such as "Locks in 8 s". null shows the locked state.
   */
  setPower(fraction: number | null, note: string): void {
    const percent = fraction === null ? -1 : Math.round(fraction * 100);
    if (percent !== this.shownPower) {
      this.shownPower = percent;
      setText(this.powerValue, percent < 0 ? '' : fill(TEXT['power.value'], { percent }));
      this.powerFill.style.transform = `scaleX(${Math.max(0, percent) / 100})`;
      this.root.classList.toggle('is-locked', percent < 0);
    }
    setText(this.powerNote, note);
  }

  /** The forecast line. */
  setForecast(view: Readonly<ForecastView>): void {
    if (view.stars !== this.shownStars) {
      this.shownStars = view.stars;
      this.starIcons.hidden = view.stars < 0;
      for (let i = 0; i < this.starList.length; i++) {
        (this.starList[i] as SVGSVGElement).classList.toggle('is-on', i < view.stars);
      }
      if (view.stars >= 0) {
        setAttr(this.starIcons, 'aria-label', fill(TEXT['forecast.stars'], { count: view.stars }));
      }
    }
    setText(this.main, view.main);
    setText(this.detail, view.detail);
    this.warning.hidden = view.warning === '';
    if (this.warning.classList.contains('is-warn') !== (view.warningTone === 'warn')) {
      this.warning.classList.toggle('is-warn', view.warningTone === 'warn');
    }
    setText(this.warningText, view.warning);
  }

  /**
   * Marks both nudge buttons as unavailable, with the reason read to screen
   * readers, or (null) as available again.
   */
  setUnavailable(reason: string | null): void {
    if (reason === this.unavailable) return;
    this.unavailable = reason;
    setDisabled(this.left, reason !== null);
    setDisabled(this.right, reason !== null);
    this.left.setAttribute('aria-label', this.describe(TEXT['control.nudgeLeft'], reason));
    this.right.setAttribute('aria-label', this.describe(TEXT['control.nudgeRight'], reason));
  }

  /** The reason the buttons are unavailable, or null. */
  get unavailableReason(): string | null {
    return this.unavailable;
  }

  /**
   * Shows a button as pressed while its action is held by other means (a key or
   * a finger on the canvas), so every way of nudging gives the same feedback.
   */
  setEcho(left: boolean, right: boolean): void {
    if (left !== this.echoLeft) {
      this.echoLeft = left;
      this.left.classList.toggle('is-echo', left);
      setAttr(this.left, 'aria-pressed', left ? 'true' : 'false');
    }
    if (right !== this.echoRight) {
      this.echoRight = right;
      this.right.classList.toggle('is-echo', right);
      setAttr(this.right, 'aria-pressed', right ? 'true' : 'false');
    }
  }

  destroy(): void {
    for (const unbind of this.unbinders) unbind();
    this.unbinders.length = 0;
    this.root.remove();
  }

  private describe(label: string, reason: string | null): string {
    return reason === null ? label : fill(TEXT['control.unavailable'], { label, reason });
  }
}
