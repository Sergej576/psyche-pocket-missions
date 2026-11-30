// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameState, type GameStateSnapshot } from '@/logic/api';
import { mountApp } from '@/ui/app';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import { LOADING_DELAY_MS, phaseOf } from './game-screen';

/** Lets the promise callbacks that are due run (the pause menu opens in one). */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 3; turn++) await Promise.resolve();
}

describe('game phases', () => {
  const snapshot = (partial: Partial<GameStateSnapshot>): GameStateSnapshot => ({
    state: GameState.MAIN_MENU,
    gameId: 'laser-link',
    sessionSerial: 1,
    instructionsMode: 'briefing',
    settingsReturnTo: GameState.MAIN_MENU,
    libraryTab: 'spacecraft',
    outcome: null,
    notice: null,
    ...partial,
  });

  it('maps each state to the layer it shows', () => {
    expect(phaseOf(snapshot({ state: GameState.INSTRUCTIONS }))).toBe('briefing');
    expect(phaseOf(snapshot({ state: GameState.INSTRUCTIONS, instructionsMode: 'review' }))).toBe(
      'review',
    );
    expect(phaseOf(snapshot({ state: GameState.PLAYING }))).toBe('playing');
    expect(phaseOf(snapshot({ state: GameState.PAUSED }))).toBe('paused');
    expect(phaseOf(snapshot({ state: GameState.OUTCOME }))).toBe('outcome');
    expect(phaseOf(snapshot({ state: GameState.SETTINGS }))).toBe('away');
  });
});

describe('the game screen', () => {
  let mocks: MockServices;
  let root: HTMLElement;
  let app: { destroy(): void };

  const screen = (): HTMLElement => root.querySelector('[data-screen="game"]') as HTMLElement;
  const layer = (name: string): HTMLElement =>
    screen().querySelector(`[data-layer="${name}"]`) as HTMLElement;
  const dispatch = (event: Parameters<MockServices['state']['dispatch']>[0]): void => {
    mocks.state.dispatch(event);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    mocks = createMockServices({ settings: { reducedMotion: 'on' } });
    root = document.createElement('div');
    document.body.appendChild(root);
    app = mountApp(root, mocks);
    dispatch({ type: 'START_GAME', gameId: 'cruise-control' });
  });

  afterEach(() => {
    app.destroy();
    root.remove();
    vi.useRealTimers();
  });

  it('hands its canvas, panel and overlay to the session controller, and takes them back', () => {
    const surface = mocks.mock.surface;
    expect(surface?.canvas).toBe(screen().querySelector('.pm-game__canvas'));
    expect(surface?.panel).toBe(screen().querySelector('.pm-game__panel'));
    expect(surface?.overlay).toBe(screen().querySelector('.pm-game__overlay'));
    dispatch({ type: 'BACK' });
    expect(mocks.mock.surface).toBeNull();
  });

  it('reports the heights of the HUD and the panel as the insets of the game', () => {
    const hud = screen().querySelector('.pm-hud') as HTMLElement;
    const panel = screen().querySelector('.pm-game__panel') as HTMLElement;
    Object.defineProperty(screen(), 'offsetHeight', { configurable: true, value: 800 });
    Object.defineProperty(hud, 'offsetHeight', { configurable: true, value: 104 });
    Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 88 });
    window.dispatchEvent(new Event('resize'));
    expect(mocks.mock.insets).toEqual({ top: 104, right: 0, bottom: 88, left: 0 });
    expect(screen().style.getPropertyValue('--pm-hud-height')).toBe('104px');
  });

  it('shows the briefing first, with the HUD hidden', () => {
    expect(screen().getAttribute('data-phase')).toBe('briefing');
    expect(layer('briefing').hidden).toBe(false);
    expect(layer('briefing').getAttribute('data-mode')).toBe('first');
    expect(layer('pause').hidden).toBe(true);
    expect(layer('outcome').hidden).toBe(true);
    expect(screen().querySelector('.pm-hud')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows the HUD during play and makes its pause button reachable', () => {
    dispatch({ type: 'BEGIN_PLAY' });
    expect(screen().getAttribute('data-phase')).toBe('playing');
    expect(layer('briefing').hidden).toBe(true);
    const hud = screen().querySelector('.pm-hud') as HTMLElement;
    expect(hud.getAttribute('aria-hidden')).toBeNull();
    expect((hud.querySelector('[data-action="pause"]') as HTMLElement).tabIndex).toBe(0);
    expect(hud.querySelector('.pm-hud__goal-text')?.textContent).toBe('Reach asteroid Psyche');
  });

  it('pauses with the pause button and resumes', async () => {
    dispatch({ type: 'BEGIN_PLAY' });
    (screen().querySelector('[data-action="pause"]') as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    // The menu opens once the pausing event has been handled.
    await settle();
    expect(layer('pause').hidden).toBe(false);
    expect(screen().querySelector('.pm-game__canvas')?.getAttribute('aria-hidden')).toBe('true');
    expect(document.activeElement?.getAttribute('data-action')).toBe('resume');
    (layer('pause').querySelector('[data-action="resume"]') as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.PLAYING);
    expect(layer('pause').hidden).toBe(true);
  });

  it('shows the briefing for review from the pause menu and returns to the menu', async () => {
    dispatch({ type: 'BEGIN_PLAY' });
    dispatch({ type: 'PAUSE' });
    await settle();
    (layer('pause').querySelector('[data-action="howto"]') as HTMLButtonElement).click();
    expect(screen().getAttribute('data-phase')).toBe('review');
    expect(layer('briefing').getAttribute('data-mode')).toBe('review');
    expect(layer('pause').hidden).toBe(true);
    (layer('briefing').querySelector('[data-action="return"]') as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    await settle();
    expect(layer('pause').hidden).toBe(false);
    expect(document.activeElement?.getAttribute('data-action')).toBe('howto');
  });

  it('shows the outcome when the session ends, and a fresh briefing on Play again', () => {
    mocks.mock.setRecord('cruise-control', { briefingSeen: true });
    dispatch({ type: 'BEGIN_PLAY' });
    dispatch({ type: 'SESSION_ENDED', outcome: mocks.mock.outcome('cruise-control', 'success') });
    expect(screen().getAttribute('data-phase')).toBe('outcome');
    expect(layer('outcome').hidden).toBe(false);
    expect(layer('outcome').querySelector('.pm-outcome__title')?.textContent).toBe(
      'Arrived at the asteroid',
    );
    (layer('outcome').querySelector('[data-action="play-again"]') as HTMLButtonElement).click();
    expect(screen().getAttribute('data-phase')).toBe('briefing');
    expect(layer('outcome').hidden).toBe(true);
    expect(layer('briefing').getAttribute('data-mode')).toBe('returning');
  });

  it('keeps everything in place while the settings are opened from the pause menu', async () => {
    dispatch({ type: 'BEGIN_PLAY' });
    dispatch({ type: 'PAUSE' });
    await settle();
    const game = screen();
    (layer('pause').querySelector('[data-action="settings"]') as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.SETTINGS);
    expect(game.isConnected).toBe(true);
    expect(game.getAttribute('data-phase')).toBe('paused');
    // No dialog is left behind under the settings.
    expect(layer('pause').hidden).toBe(true);
    dispatch({ type: 'BACK' });
    await settle();
    expect(screen()).toBe(game);
    expect(layer('pause').hidden).toBe(false);
    expect(document.activeElement?.getAttribute('data-action')).toBe('settings');
  });

  it('keeps the pause menu closed behind an alert, such as the error dialog', async () => {
    dispatch({ type: 'BEGIN_PLAY' });
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom' }));
    expect(mocks.state.snapshot.state).toBe(GameState.PAUSED);
    await settle();
    expect(layer('pause').hidden).toBe(true);
    expect(root.querySelectorAll('[role="dialog"], [role="alertdialog"]')).toHaveLength(1);
  });

  it('shows a small loading notice only when loading takes a moment', () => {
    mocks.mock.setSessionStatus('loading');
    const notice = screen().querySelector('.pm-game__loading') as HTMLElement;
    expect(notice.hidden).toBe(true);
    vi.advanceTimersByTime(LOADING_DELAY_MS - 1);
    expect(notice.hidden).toBe(true);
    vi.advanceTimersByTime(1);
    expect(notice.hidden).toBe(false);
    mocks.mock.setSessionStatus('ready');
    expect(notice.hidden).toBe(true);
    expect(screen().getAttribute('data-status')).toBe('ready');
  });

  it('opens the Psyche Info Panel for a blocking topic during play', () => {
    dispatch({ type: 'BEGIN_PLAY' });
    mocks.mock.session.raiseTopic('core.launch', true);
    expect(document.querySelector('.pm-info .pm-dialog__title')?.textContent).toBe('Launch day');
  });
});
