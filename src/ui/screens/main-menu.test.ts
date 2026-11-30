// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameState } from '@/logic/api';
import { mountShell, type Shell } from '@/ui/app';
import type { Screen } from '@/ui/screen';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import { createMainMenu } from './main-menu';

describe('main menu', () => {
  let mocks: MockServices;
  let shell: Shell;
  let menu: Screen;

  const mount = (options: Parameters<typeof createMockServices>[0] = {}): void => {
    mocks = createMockServices(options);
    shell = mountShell(document.body, mocks);
    menu = createMainMenu(shell.ui);
    shell.show(menu);
  };
  const cards = (): HTMLButtonElement[] => Array.from(menu.el.querySelectorAll('.pm-mission'));
  const textOf = (selector: string): string =>
    (menu.el.querySelector(selector) as HTMLElement).textContent ?? '';
  const describedBy = (card: HTMLElement): string =>
    (card.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' | ');

  beforeEach(() => {
    mount();
  });

  afterEach(() => {
    menu.onHide?.();
    menu.destroy();
    shell.destroy();
  });

  it('shows the title lock-up from the content', () => {
    const heading = menu.el.querySelector('h1') as HTMLElement;
    expect(heading.textContent).toBe('Psyche: Pocket Missions');
    expect(textOf('.pm-menu__subtitle')).toBe(mocks.content.about.appSubtitle);
  });

  it('shows one card per game, in content order', () => {
    expect(cards().map((card) => card.getAttribute('data-game'))).toEqual([
      'cruise-control',
      'gravity-assist',
      'laser-link',
      'orbit-ops',
    ]);
  });

  it('names each card by its title and describes it with everything else on it', () => {
    const card = cards()[0] as HTMLButtonElement;
    const game = mocks.content.games['cruise-control'];
    expect(document.getElementById(card.getAttribute('aria-labelledby') ?? '')?.textContent).toBe(
      game.title,
    );
    expect(describedBy(card)).toBe(
      [game.phase, game.tagline, game.minutes, game.tags.join(' · '), 'Not played yet'].join(' | '),
    );
  });

  it('starts the game of the card that is pressed, with a tap sound', () => {
    const sfx = vi.spyOn(mocks.audio, 'sfx');
    (cards()[2] as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.INSTRUCTIONS);
    expect(mocks.state.snapshot.gameId).toBe('laser-link');
    expect(sfx).toHaveBeenCalledWith('ui.tap');
  });

  it.each([
    ['spacecraft', GameState.LIBRARY, 'spacecraft'],
    ['log', GameState.LIBRARY, 'log'],
    ['about', GameState.LIBRARY, 'about'],
    ['settings', GameState.SETTINGS, 'spacecraft'],
  ] as const)('the "%s" control opens the right place', (action, state, tab) => {
    (menu.el.querySelector(`[data-action="${action}"]`) as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(state);
    expect(mocks.state.snapshot.libraryTab).toBe(tab);
  });

  it('greets a first-time player with a hint, and drops it after the first play', () => {
    const hint = menu.el.querySelector('.pm-menu__hint') as HTMLElement;
    expect(hint.hidden).toBe(false);
    expect(hint.textContent).toBe(mocks.content.ui.menu.menu.firstVisitHint);
    mocks.mock.setRecord('orbit-ops', { plays: 1 });
    expect(hint.hidden).toBe(true);
  });

  it('counts the missions with a medal', () => {
    expect(textOf('.pm-menu__tally span[aria-hidden="true"]')).toBe('0 of 4 medals');
    mocks.mock.setRecord('cruise-control', { plays: 2, medal: 'gold', bestScore: 1240 });
    mocks.mock.setRecord('laser-link', { plays: 1, medal: 'bronze', bestScore: 300 });
    expect(textOf('.pm-menu__tally span[aria-hidden="true"]')).toBe('2 of 4 medals');
    expect(textOf('.pm-menu__tally .pm-sr-only')).toBe('Medals earned in 2 of 4 missions');
  });

  it('shows medal and best score on the card, and says both to screen readers', () => {
    mocks.mock.setRecord('cruise-control', { plays: 2, medal: 'gold', bestScore: 1240 });
    const card = cards()[0] as HTMLButtonElement;
    expect(card.querySelector('.pm-medal--gold')).not.toBeNull();
    expect(card.querySelector('.pm-mission__best')?.textContent).toBe('1,240');
    expect(describedBy(card)).toContain('Gold medal. Best score 1,240');
  });

  it('shows the empty medal outline for a game that was played without winning one', () => {
    mocks.mock.setRecord('gravity-assist', { plays: 3 });
    const card = cards()[1] as HTMLButtonElement;
    expect(card.querySelector('.pm-medal--none')).not.toBeNull();
    expect(card.querySelector('.pm-mission__best')).toBeNull();
    expect(describedBy(card)).toContain('No medal yet');
  });

  it('mentions that progress is not saved only when the browser refuses to save', () => {
    const note = menu.el.querySelector('.pm-menu__storage') as HTMLElement;
    expect(note.hidden).toBe(true);
    mocks.mock.setPersistent(false);
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe(mocks.content.ui.menu.menu.storageNote);
  });

  it('stops listening to the save data when it is destroyed', () => {
    const tally = menu.el.querySelector('.pm-menu__tally span[aria-hidden="true"]') as HTMLElement;
    menu.destroy();
    mocks.mock.setRecord('cruise-control', { plays: 1, medal: 'gold' });
    expect(tally.textContent).toBe('0 of 4 medals');
  });

  it('keeps working when a card picture throws', () => {
    menu.destroy();
    shell.destroy();
    mocks = createMockServices({ settings: { reducedMotion: 'on' } });
    const fine = vi.fn();
    const broken = vi.fn(() => {
      throw new Error('broken picture');
    });
    const services = {
      ...mocks,
      cardArt: {
        'cruise-control': fine,
        'gravity-assist': fine,
        'laser-link': broken,
        'orbit-ops': fine,
      },
    };
    // The test DOM has no canvas: give the tiles a context and a size to draw with.
    const context = { setTransform: vi.fn(), clearRect: vi.fn(), save: vi.fn(), restore: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(72);
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    shell = mountShell(document.body, services);
    menu = createMainMenu(shell.ui);
    shell.show(menu);
    // Shown twice: the faulty picture is tried once and then left alone.
    menu.onHide?.();
    menu.onShow?.();

    expect(broken).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledTimes(1);
    // The three healthy pictures were drawn both times.
    expect(fine).toHaveBeenCalledTimes(6);
    expect(cards()).toHaveLength(4);
  });
});
