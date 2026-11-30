// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { GameState } from '@/logic/api';
import { mountShell, type Shell } from '@/ui/app';
import { pressKey, setUpKit } from '@/ui/kit/testing';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import {
  CONFIRM_MS,
  type ConfirmInPlace,
  confirmInPlace,
  createPauseMenu,
  type PauseMenu,
} from './pause-menu';

describe('confirm in place', () => {
  let onConfirm: Mock<() => void>;
  let slot: ConfirmInPlace;

  const trigger = (): HTMLButtonElement =>
    slot.el.querySelector('.pm-confirm__trigger') as HTMLButtonElement;
  const question = (): HTMLElement => slot.el.querySelector('.pm-confirm__question') as HTMLElement;
  const answer = (which: 'yes' | 'no'): HTMLButtonElement =>
    slot.el.querySelector(`[data-answer="${which}"]`) as HTMLButtonElement;

  beforeEach(() => {
    vi.useFakeTimers();
    setUpKit();
    onConfirm = vi.fn<() => void>();
    slot = confirmInPlace({
      label: 'Restart',
      icon: 'rotate-ccw',
      question: 'Really restart?',
      yes: 'Yes',
      no: 'No',
      onConfirm,
    });
    document.body.appendChild(slot.el);
  });

  afterEach(() => {
    slot.destroy();
    slot.el.remove();
    vi.useRealTimers();
  });

  it('asks in place instead of acting at once, and moves the focus to the harmless answer', () => {
    trigger().click();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(slot.asking).toBe(true);
    expect(trigger().hidden).toBe(true);
    expect(question().hidden).toBe(false);
    expect(question().textContent).toContain('Really restart?');
    expect(document.activeElement).toBe(answer('no'));
  });

  it('takes the question back after a few seconds without an answer', () => {
    trigger().click();
    vi.advanceTimersByTime(CONFIRM_MS - 1);
    expect(slot.asking).toBe(true);
    vi.advanceTimersByTime(1);
    expect(slot.asking).toBe(false);
    expect(trigger().hidden).toBe(false);
    expect(question().hidden).toBe(true);
    // The focus was in the question, so it goes back to the button.
    expect(document.activeElement).toBe(trigger());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('acts on Yes, once', () => {
    trigger().click();
    answer('yes').click();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(slot.asking).toBe(false);
    vi.advanceTimersByTime(CONFIRM_MS * 2);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('goes back to the button on No', () => {
    trigger().click();
    answer('no').click();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(slot.asking).toBe(false);
    expect(document.activeElement).toBe(trigger());
  });

  it('can be reset from outside, e.g. when the menu closes', () => {
    trigger().click();
    slot.reset();
    expect(slot.asking).toBe(false);
    vi.advanceTimersByTime(CONFIRM_MS);
    expect(trigger().hidden).toBe(false);
  });
});

describe('pause menu', () => {
  let mocks: MockServices;
  let shell: Shell;
  let menu: PauseMenu;

  const action = (name: string): HTMLButtonElement =>
    menu.el.querySelector(`[data-action="${name}"]`) as HTMLButtonElement;
  const dialog = (): HTMLElement => menu.el.querySelector('[role="dialog"]') as HTMLElement;

  beforeEach(() => {
    vi.useFakeTimers();
    mocks = createMockServices({ settings: { reducedMotion: 'on' } });
    shell = mountShell(document.body, mocks);
    mocks.mock.setState({ state: GameState.PAUSED, gameId: 'cruise-control' });
    menu = createPauseMenu(shell.ui);
    shell.layers.game.appendChild(menu.el);
    menu.open({ objective: 'Reach asteroid Psyche', progress: 0.42, elapsed: 95 });
  });

  afterEach(() => {
    menu.destroy();
    shell.destroy();
    vi.useRealTimers();
  });

  it('is a modal dialog titled "Paused" that shows where the mission stands', () => {
    expect(menu.el.hidden).toBe(false);
    expect(dialog().getAttribute('aria-modal')).toBe('true');
    const title = document.getElementById(dialog().getAttribute('aria-labelledby') ?? '');
    expect(title?.textContent).toBe('Paused');
    expect(menu.el.querySelector('.pm-pause__objective-text')?.textContent).toBe(
      'Reach asteroid Psyche',
    );
    expect(menu.el.querySelector('.pm-progress')?.getAttribute('aria-valuenow')).toBe('42');
    expect(menu.el.querySelector('.pm-pause__time-value')?.textContent).toBe('1:35');
  });

  it('has no paragraphs: Resume, then four tiles with an icon and a word each', () => {
    expect(action('resume').classList.contains('pm-button--lg')).toBe(true);
    const tiles = Array.from(menu.el.querySelectorAll<HTMLElement>('.pm-pause__tile'));
    expect(tiles.map((tile) => tile.textContent)).toEqual([
      'How to play',
      'Settings',
      'Restart',
      'Exit',
    ]);
    for (const tile of tiles) expect(tile.querySelector('svg')).not.toBeNull();
  });

  it('lets a question take the whole row: the other tile of the row steps aside', () => {
    const restart = action('restart').closest('.pm-confirm') as HTMLElement;
    const exit = action('exit').closest('.pm-confirm') as HTMLElement;
    action('restart').click();
    expect(restart.classList.contains('is-asking')).toBe(true);
    expect(exit.hidden).toBe(true);
    (menu.el.querySelector('[data-answer="no"]') as HTMLButtonElement).click();
    expect(restart.classList.contains('is-asking')).toBe(false);
    expect(exit.hidden).toBe(false);
    action('exit').click();
    expect(restart.hidden).toBe(true);
    menu.close();
    expect(restart.hidden).toBe(false);
  });

  it('starts with the focus on Resume', () => {
    expect(document.activeElement).toBe(action('resume'));
  });

  it('gives the focus back to the button the player left through', () => {
    menu.close();
    menu.open({ objective: '', progress: 0, elapsed: 0 }, 'settings');
    expect(document.activeElement).toBe(action('settings'));
    menu.close();
    menu.open({ objective: '', progress: 0, elapsed: 0 }, 'howto');
    expect(document.activeElement).toBe(action('howto'));
  });

  it('keeps the focus inside while it is open', () => {
    const exit = action('exit');
    exit.focus();
    const forward = pressKey(dialog(), 'Tab');
    expect(forward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(action('resume'));
    const backward = pressKey(dialog(), 'Tab', { shiftKey: true });
    expect(backward.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(exit);
  });

  it.each([
    ['resume', GameState.PLAYING],
    ['howto', GameState.INSTRUCTIONS],
    ['settings', GameState.SETTINGS],
  ])('%s leads on at once', (name, target) => {
    action(name).click();
    expect(mocks.state.snapshot.state).toBe(target);
  });

  it('restarts and exits only after Yes', () => {
    action('restart').click();
    expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    (menu.el.querySelector('[data-answer="yes"]') as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.INSTRUCTIONS);

    mocks.mock.setState({ state: GameState.PAUSED });
    action('exit').click();
    expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    const yes = menu.el.querySelectorAll<HTMLButtonElement>('[data-answer="yes"]')[1];
    yes?.click();
    expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
  });

  it('withdraws an open question when it closes', () => {
    action('restart').click();
    menu.close();
    expect(menu.el.hidden).toBe(true);
    menu.open({ objective: '', progress: 0, elapsed: 0 });
    expect(action('restart').hidden).toBe(false);
  });
});
