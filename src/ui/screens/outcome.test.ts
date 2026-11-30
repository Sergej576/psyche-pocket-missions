// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { GameContent } from '@/content/model';
import { GameState, type SessionOutcome } from '@/logic/api';
import { mountShell, type Shell } from '@/ui/app';
import type { UiContext } from '@/ui/screen';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import {
  createOutcome,
  nextMedalGoal,
  type OutcomeScreen,
  outcomeTextFor,
  showsTip,
} from './outcome';

const THRESHOLDS = { bronze: 400, silver: 800, gold: 1200 };

describe('outcome helpers', () => {
  const mocks = createMockServices();
  const game: GameContent = mocks.content.games['cruise-control'];
  const success = mocks.mock.outcome('cruise-control', 'success');
  const failure = mocks.mock.outcome('cruise-control', 'failure');

  it('names the next medal and the score it needs', () => {
    expect(nextMedalGoal(null, THRESHOLDS)).toEqual({ medal: 'bronze', score: 400 });
    expect(nextMedalGoal('bronze', THRESHOLDS)).toEqual({ medal: 'silver', score: 800 });
    expect(nextMedalGoal('silver', THRESHOLDS)).toEqual({ medal: 'gold', score: 1200 });
    expect(nextMedalGoal('gold', THRESHOLDS)).toBeNull();
  });

  it("uses the text of the game's reason, or its default text", () => {
    expect(outcomeTextFor(game, { ...failure, reasonId: 'xenon-empty' }).title).toBe(
      'Out of xenon',
    );
    expect(outcomeTextFor(game, { ...failure, reasonId: 'no-such-reason' }).title).toBe(
      'Not this time',
    );
    expect(outcomeTextFor(game, { ...failure, reasonId: 'constructor' }).title).toBe(
      'Not this time',
    );
    expect(outcomeTextFor(game, success).title).toBe('Arrived at the asteroid');
  });

  it('shows the tip after every failure and after a success below gold', () => {
    const tip = { title: 'T', text: 'X', tip: 'Do better' };
    expect(showsTip(failure, tip)).toBe(true);
    expect(showsTip({ ...success, medal: 'silver' }, tip)).toBe(true);
    expect(showsTip({ ...success, medal: null }, tip)).toBe(true);
    expect(showsTip({ ...success, medal: 'gold' }, tip)).toBe(false);
    expect(showsTip(failure, { title: 'T', text: 'X' })).toBe(false);
  });
});

describe('the outcome screen', () => {
  let mocks: MockServices;
  let shell: Shell;
  let ui: UiContext;
  let announce: Mock<UiContext['announce']>;
  let screen: OutcomeScreen;

  const text = (selector: string): string =>
    (screen.el.querySelector(selector) as HTMLElement | null)?.textContent ?? '';
  const show = (overrides: Partial<SessionOutcome>, result: 'success' | 'failure'): void => {
    screen.open({ ...mocks.mock.outcome('cruise-control', result), ...overrides });
  };

  beforeEach(() => {
    mocks = createMockServices({ settings: { reducedMotion: 'on' } });
    shell = mountShell(document.body, mocks);
    announce = vi.fn<UiContext['announce']>();
    ui = { ...shell.ui, announce };
    mocks.mock.setState({ state: GameState.OUTCOME, gameId: 'cruise-control' });
    screen = createOutcome(ui);
    shell.layers.game.appendChild(screen.el);
  });

  afterEach(() => {
    screen.destroy();
    shell.destroy();
  });

  /** The text of one read-out (icon and number, then its label), by name. */
  const readout = (name: string): string => text(`[data-readout="${name}"]`);

  it('puts the medal first, then the result, the title and one line of why', () => {
    show({ medal: 'silver', score: 940 }, 'success');
    expect(screen.el.hidden).toBe(false);
    expect(screen.el.getAttribute('data-result')).toBe('success');
    expect(screen.el.querySelector('.pm-outcome__medal .pm-medal--silver')).not.toBeNull();
    expect(text('.pm-outcome__medal-name')).toBe('Silver medal');
    expect(text('.pm-outcome__status')).toBe('Mission success');
    expect(screen.el.querySelector('.pm-outcome__status svg')).not.toBeNull();
    expect(text('.pm-outcome__title')).toBe('Arrived at the asteroid');
    expect(text('.pm-outcome__text')).not.toBe('');
    expect(announce).toHaveBeenCalledWith('Mission success. Arrived at the asteroid');
  });

  it('shows the score big, with "New best" and the old best', () => {
    show({ score: 1340, medal: 'gold', newBest: true, previousBest: 720 }, 'success');
    // Reduced motion: the number stands at its value at once.
    expect(text('.pm-outcome__count')).toBe('1,340');
    expect(text('.pm-outcome__score-line .pm-sr-only:last-child')).toBe('1,340');
    expect(text('.pm-outcome__best')).toBe('New bestOld best 720');
    // Nothing above gold: no read-out for the next medal.
    expect(screen.el.querySelector('[data-readout="next-medal"]')).toBeNull();
  });

  it('counts the score up when motion is allowed, and lands on the value', () => {
    mocks.settings.set('reducedMotion', 'off');
    screen.setVisible(true);
    show({ score: 940 }, 'success');
    expect(text('.pm-outcome__count')).toBe('0');
    // Screen readers get the value at once, and the hidden sizer keeps the width.
    expect(text('.pm-outcome__score-line .pm-sr-only:last-child')).toBe('940');
    expect(text('.pm-outcome__sizer')).toBe('940');
    screen.close();
    expect(text('.pm-outcome__count')).toBe('940');
  });

  it('gives the time, the score for the next medal and the log entries as read-outs', () => {
    show({ medal: 'silver', score: 940 }, 'success');
    expect(readout('time')).toBe('3:07 Time');
    expect(readout('next-medal')).toBe('1,200 For gold');
    expect(readout('entries')).toBe('2 Log entries');
    expect(screen.el.querySelectorAll('.pm-outcome__readout svg')).toHaveLength(3);
  });

  it('shows an empty medal and the score for bronze after a success without a medal', () => {
    show({ medal: null, score: 120, newBest: false }, 'success');
    expect(text('.pm-outcome__medal-name')).toBe('No medal yet');
    expect(readout('next-medal')).toBe('400 For bronze');
    expect(screen.el.querySelector('.pm-medal--none')).not.toBeNull();
    expect(screen.el.querySelector('.pm-outcome__best')).toBeNull();
  });

  it('marks a failure clearly, shows how far it got and always gives the tip', () => {
    show({ reasonId: 'xenon-empty' }, 'failure');
    expect(screen.el.getAttribute('data-result')).toBe('failure');
    expect(text('.pm-outcome__status')).toBe('Mission failed');
    expect(text('.pm-outcome__title')).toBe('Out of xenon');
    expect(text('.pm-outcome__medal-name')).toBe('Finish to earn a medal');
    expect(readout('progress')).toBe('64% Done');
    expect(screen.el.querySelector('[data-readout="next-medal"]')).toBeNull();
    expect(text('.pm-outcome__tip')).toBe('Tip: Coast for a while when you are ahead of schedule.');
    expect(text('.pm-outcome__tip-text')).toBe('Coast for a while when you are ahead of schedule.');
  });

  it('keeps the stat lines, what the player practised and the log entries behind "More"', () => {
    show({}, 'success');
    const more = screen.el.querySelector('[data-action="report"]') as HTMLButtonElement;
    const region = screen.el.querySelector('.pm-outcome__more') as HTMLElement;
    expect(more.getAttribute('aria-controls')).toBe(region.id);
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(region.hidden).toBe(true);
    more.click();
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(region.hidden).toBe(false);
    const stats = Array.from(screen.el.querySelectorAll('.pm-outcome__stat')).map(
      (line) => line.textContent,
    );
    expect(stats).toEqual(['Xenon left212 kg', 'Lowest power18%', 'Facts found2 of 3']);
    expect(screen.el.querySelectorAll('.pm-outcome__check')).toHaveLength(2);
    const notes = Array.from(screen.el.querySelectorAll<HTMLButtonElement>('.pm-outcome__note'));
    expect(notes.map((note) => note.textContent)).toEqual(['Fading sunlight', 'A gentle push']);
    notes[1]?.click();
    expect(document.querySelector('.pm-info .pm-dialog__title')?.textContent).toBe('A gentle push');
    more.click();
    expect(region.hidden).toBe(true);
  });

  it('leaves out the log entries when no fact was met', () => {
    show({ topics: [] }, 'success');
    expect(screen.el.querySelector('.pm-outcome__notes')).toBeNull();
    expect(screen.el.querySelector('[data-readout="entries"]')).toBeNull();
  });

  it('plays again or goes back to the missions', () => {
    show({}, 'success');
    (screen.el.querySelector('[data-action="play-again"]') as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.INSTRUCTIONS);
    mocks.mock.setState({ state: GameState.OUTCOME });
    (screen.el.querySelector('[data-action="missions"]') as HTMLButtonElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
  });

  it('puts the focus on the headline, where screen readers start reading', () => {
    show({}, 'failure');
    screen.focus();
    expect(document.activeElement?.classList.contains('pm-outcome__heading')).toBe(true);
    expect(document.activeElement?.textContent).toBe('Mission failed.Not this time');
  });

  it('closes again', () => {
    show({}, 'success');
    screen.close();
    expect(screen.el.hidden).toBe(true);
    expect(screen.isOpen).toBe(false);
  });
});
