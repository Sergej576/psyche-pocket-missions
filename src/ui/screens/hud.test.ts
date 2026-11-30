// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { ResourceDef } from '@/logic/api';
import { mountShell, type Shell } from '@/ui/app';
import type { UiContext } from '@/ui/screen';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import {
  ALERT_MS,
  clockText,
  createHud,
  type Hud,
  MILESTONE_MS,
  REJECT_TOAST_MS,
  trayColumns,
  warningAnnouncement,
} from './hud';

const STRINGS = { low: '{label} low', critical: '{label} critically low' };

describe('HUD text helpers', () => {
  it('announces low levels politely and critical levels at once', () => {
    expect(warningAnnouncement(STRINGS, 'Xenon', 'low')).toEqual({
      text: 'Xenon low',
      urgency: 'polite',
    });
    expect(warningAnnouncement(STRINGS, 'Xenon', 'critical')).toEqual({
      text: 'Xenon critically low',
      urgency: 'assertive',
    });
  });

  it('shows the clock as m:ss, cutting off fractions', () => {
    expect(clockText(0)).toBe('0:00');
    expect(clockText(59.9)).toBe('0:59');
    expect(clockText(75)).toBe('1:15');
    expect(clockText(3725)).toBe('1:02:05');
  });

  it('puts up to four meters in one row and never stretches one meter across the HUD', () => {
    expect([0, 1, 2, 3, 4, 5, 8].map(trayColumns)).toEqual([0, 2, 2, 3, 4, 4, 4]);
  });
});

describe('HUD', () => {
  let mocks: MockServices;
  let shell: Shell;
  let ui: UiContext;
  let announce: Mock<UiContext['announce']>;
  let onPause: Mock<() => void>;
  let hud: Hud;

  const text = (selector: string): string =>
    (hud.el.querySelector(selector) as HTMLElement | null)?.textContent ?? '';
  const meterEl = (id: string): HTMLElement =>
    hud.el.querySelector(`[data-meter="${id}"]`) as HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    mocks = createMockServices({ settings: { reducedMotion: 'off' } });
    shell = mountShell(document.body, mocks);
    announce = vi.fn<UiContext['announce']>();
    ui = { ...shell.ui, announce };
    onPause = vi.fn<() => void>();
    hud = createHud(ui, { onPause });
    document.body.appendChild(hud.el);
    hud.bind(mocks.mock.session.view);
  });

  afterEach(() => {
    hud.destroy();
    hud.el.remove();
    shell.destroy();
    vi.useRealTimers();
  });

  it('shows the objective, the progress as a percentage and the clock', () => {
    expect(text('.pm-hud__goal-text')).toBe('Reach asteroid Psyche');
    expect(text('.pm-progress__value')).toBe('42%');
    expect(text('.pm-hud__clock .pm-hud__value')).toBe('1:35');

    mocks.mock.session.setObjective('Cross the asteroid belt');
    mocks.mock.session.setProgress(0.5);
    mocks.mock.session.setElapsed(130);
    expect(text('.pm-hud__goal-text')).toBe('Cross the asteroid belt');
    expect(text('.pm-progress__value')).toBe('50%');
    expect(text('.pm-hud__clock .pm-hud__value')).toBe('2:10');
  });

  it("shows the game's own objective from the content until the game sets one", () => {
    mocks.mock.session.setObjective('');
    expect(text('.pm-hud__goal-text')).toBe(mocks.content.games['cruise-control'].objective);
  });

  it('shows the score only once the game has set one', () => {
    const fresh = createHud(ui, { onPause });
    const view = { ...mocks.mock.session.view, score: 0 };
    fresh.bind(view);
    expect((fresh.el.querySelector('.pm-hud__score') as HTMLElement).hidden).toBe(true);
    mocks.mock.session.setScore(1240);
    expect((fresh.el.querySelector('.pm-hud__score') as HTMLElement).hidden).toBe(false);
    expect(fresh.el.querySelector('.pm-hud__score')?.textContent).toBe('Score1,240');
    fresh.destroy();
  });

  it('touches the page only when a shown text really changes', () => {
    const records: MutationRecord[] = [];
    const watcher = new MutationObserver((found) => records.push(...found));
    watcher.observe(hud.el, { subtree: true, childList: true, characterData: true });
    mocks.mock.session.setElapsed(95);
    mocks.mock.session.setProgress(0.42);
    mocks.mock.session.setObjective('Reach asteroid Psyche');
    mocks.mock.session.setResource('power', 72);
    records.push(...watcher.takeRecords());
    watcher.disconnect();
    expect(records).toEqual([]);
  });

  it('builds one meter per resource and maps each level to the meter', () => {
    const meters = hud.el.querySelectorAll('.pm-hud__meter');
    expect(meters).toHaveLength(3);
    expect(hud.el.querySelector('.pm-hud__tray')?.getAttribute('data-columns')).toBe('3');
    expect(meterEl('power').getAttribute('data-level')).toBe('ok');

    mocks.mock.session.setResource('xenon', 200);
    expect(meterEl('xenon').getAttribute('data-level')).toBe('low');
    mocks.mock.session.setResource('xenon', 100);
    expect(meterEl('xenon').getAttribute('data-level')).toBe('critical');
    mocks.mock.session.setResource('xenon', 0);
    expect(meterEl('xenon').getAttribute('data-level')).toBe('empty');
    expect(meterEl('xenon').getAttribute('aria-valuetext')).toBe('0 kg, empty');
  });

  it('leaves out the tray when the game defines no meters', () => {
    mocks.mock.session.defineResources([]);
    expect((hud.el.querySelector('.pm-hud__tray') as HTMLElement).hidden).toBe(true);
    expect(hud.el.getAttribute('data-meters')).toBe('0');
  });

  it('announces a warning and lets the meter pulse for a moment', () => {
    // The mock's xenon starts out low: it recovers first.
    mocks.mock.session.setResource('xenon', 1000);
    mocks.mock.session.setResource('xenon', 200);
    expect(announce).toHaveBeenLastCalledWith('Xenon low', 'polite');
    expect(meterEl('xenon').classList.contains('is-alerting')).toBe(true);
    vi.advanceTimersByTime(ALERT_MS);
    expect(meterEl('xenon').classList.contains('is-alerting')).toBe(false);

    mocks.mock.session.setResource('xenon', 100);
    expect(announce).toHaveBeenLastCalledWith('Xenon critically low', 'assertive');
  });

  it('does not pulse with reduced motion, but still announces', () => {
    mocks.settings.set('reducedMotion', 'on');
    mocks.mock.session.setResource('xenon', 1000);
    mocks.mock.session.setResource('xenon', 200);
    expect(meterEl('xenon').classList.contains('is-alerting')).toBe(false);
    expect(announce).toHaveBeenLastCalledWith('Xenon low', 'polite');
  });

  it('shows a milestone banner for a moment and announces it', () => {
    const banner = hud.el.querySelector('.pm-hud__milestone') as HTMLElement;
    mocks.mock.session.milestone('Halfway there');
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toBe('Halfway there');
    expect(announce).toHaveBeenLastCalledWith('Milestone: Halfway there');
    vi.advanceTimersByTime(MILESTONE_MS);
    expect(banner.classList.contains('is-leaving')).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(banner.hidden).toBe(true);
  });

  it('sends the game toasts and the reason for a refused action to its toast lane', () => {
    const show = vi.spyOn(hud.toasts, 'show');
    mocks.mock.session.toast('Earth is in view.', 'good');
    mocks.mock.session.rejectAction('The engine is locked.');
    mocks.mock.session.rejectAction();
    expect(show.mock.calls).toEqual([
      [{ text: 'Earth is in view.', tone: 'good' }],
      [{ text: 'The engine is locked.', tone: 'warn', duration: REJECT_TOAST_MS }],
    ]);
  });

  it('pauses with its pause button', () => {
    (hud.el.querySelector('[data-action="pause"]') as HTMLButtonElement).click();
    expect(onPause).toHaveBeenCalledTimes(1);
  });

  it('follows a new session and ignores the old one', () => {
    const view = mocks.mock.session.view;
    hud.bind(null);
    mocks.mock.session.setElapsed(200);
    expect(text('.pm-hud__clock .pm-hud__value')).toBe('1:35');
    hud.bind(view);
    expect(text('.pm-hud__clock .pm-hud__value')).toBe('3:20');
  });

  it('uses meters of every kind: pips for small counts', () => {
    const pips: ResourceDef = {
      id: 'tries',
      label: 'Tries',
      icon: 'attempts',
      max: 3,
      initial: 2,
      display: 'pips',
    };
    mocks.mock.session.defineResources([pips]);
    expect(meterEl('tries').querySelectorAll('.pm-meter__pip.is-filled')).toHaveLength(2);
    expect(hud.el.querySelector('.pm-hud__tray')?.getAttribute('data-columns')).toBe('2');
  });
});
