// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountShell, type Shell } from '@/ui/app';
import { button, createToastLane, type ToastLane } from '@/ui/kit';
import { pressKey } from '@/ui/kit/testing';
import {
  createMockServices,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import {
  createTopicPresenter,
  FACT_TOAST_MS,
  hasOwnEntry,
  openTopic,
  sourcesOf,
  type TopicPresenter,
  topicOf,
} from './info-panel';

describe('topic lookups', () => {
  const mocks = createMockServices();

  it('finds topics by id and nothing for unknown ids or names every object has', () => {
    expect(topicOf(mocks.content, 'core.metal-rich')?.title).toBe('A metal-rich asteroid');
    expect(topicOf(mocks.content, 'core.nothing')).toBeNull();
    expect(topicOf(mocks.content, 'constructor')).toBeNull();
    expect(hasOwnEntry({ a: 1 }, 'a')).toBe(true);
    expect(hasOwnEntry({ a: 1 }, 'toString')).toBe(false);
  });

  it('lists the sources of a topic and skips ids that do not exist', () => {
    const topic = topicOf(mocks.content, 'core.launch');
    expect(topic).not.toBeNull();
    if (topic === null) return;
    expect(sourcesOf(mocks.content, topic).map((source) => source.publisher)).toEqual(['NASA']);
    expect(sourcesOf(mocks.content, { ...topic, sources: ['missing', 'nasa-asteroid'] })).toEqual([
      mocks.content.sources['nasa-asteroid'],
    ]);
  });
});

describe('the Psyche Info Panel', () => {
  let mocks: MockServices;
  let shell: Shell;
  let opener: HTMLButtonElement;

  const dialog = (): HTMLElement | null => document.querySelector('.pm-info');

  beforeEach(() => {
    mocks = createMockServices({ settings: { reducedMotion: 'on' } });
    shell = mountShell(document.body, mocks);
    opener = button({ label: 'Open' });
    shell.layers.screens.appendChild(opener);
    opener.focus();
  });

  afterEach(() => {
    shell.destroy();
  });

  it('leads with the kind of fact, the title, a drawing of its part and the fact in one line', () => {
    openTopic(shell.ui, 'cruise-control.sunlight');
    const panel = dialog() as HTMLElement;
    expect(panel.getAttribute('role')).toBe('dialog');
    expect(panel.getAttribute('aria-modal')).toBe('true');
    const parts = Array.from(panel.children).map((child) => child.className);
    // The tag (an icon and the kind of fact) comes before the title.
    expect(parts.indexOf('pm-info__tag')).toBeLessThan(parts.indexOf('pm-dialog__title'));
    expect(panel.querySelector('.pm-info__tag')?.textContent).toBe('Spacecraft');
    expect(panel.querySelector('.pm-info__tag svg')).not.toBeNull();
    expect(panel.querySelector('.pm-dialog__title')?.textContent).toBe('Fading sunlight');
    expect(panel.querySelector('.pm-info__canvas')?.getAttribute('aria-label')).toBe(
      'Drawing of the Psyche spacecraft. Highlighted: Solar arrays.',
    );
    expect(panel.querySelector('.pm-info__short')?.textContent).toBe(
      'Near the asteroid the arrays make far less power than near Earth.',
    );
    // Reading text may be selected and copied.
    expect(panel.querySelector('.pm-dialog__body')?.classList.contains('pm-selectable')).toBe(true);
  });

  it('draws nothing for a topic without a part', () => {
    openTopic(shell.ui, 'core.launch');
    expect(document.querySelector('.pm-info__figure')).toBeNull();
    expect(document.querySelector('.pm-info__short')?.textContent).toBe(
      'The Psyche mission launched on October 13, 2023.',
    );
  });

  it('keeps the full text behind "More"', () => {
    openTopic(shell.ui, 'cruise-control.sunlight');
    const [more] = Array.from(document.querySelectorAll<HTMLButtonElement>('.pm-info__toggle'));
    const text = document.querySelector('.pm-info__more') as HTMLElement;
    expect(more?.textContent).toBe('More');
    expect(more?.getAttribute('aria-controls')).toBe(text.id);
    expect(text.hidden).toBe(true);
    expect(text.textContent).toContain('21 kilowatts');
    more?.click();
    expect(text.hidden).toBe(false);
    expect(more?.getAttribute('aria-expanded')).toBe('true');
  });

  it('cites its sources behind "Source", as links that open in a new tab', () => {
    openTopic(shell.ui, 'cruise-control.sunlight');
    const toggle = document.querySelectorAll<HTMLButtonElement>('.pm-info__toggle')[1];
    expect(toggle?.textContent).toBe('Source');
    const list = document.querySelector('.pm-info__sources') as HTMLElement;
    expect(toggle?.getAttribute('aria-controls')).toBe(list.id);
    expect(list.hidden).toBe(true);
    toggle?.click();
    expect(list.hidden).toBe(false);
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>('.pm-info__link'));
    expect(links).toHaveLength(1);
    const link = links[0] as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://science.nasa.gov/mission/psyche/spacecraft/');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.textContent).toBe('The Psyche spacecraft, NASA(opens in a new tab)');
  });

  it('starts on "Got it", keeps the focus inside, closes on Escape and gives the focus back', () => {
    const onClose = vi.fn();
    const handle = openTopic(shell.ui, 'core.launch', { onClose });
    const gotIt = document.querySelector('[role="dialog"] .pm-button--primary') as HTMLElement;
    expect(gotIt.textContent).toBe('Got it');
    expect(document.activeElement).toBe(gotIt);

    // "More", "Source" and "Got it" are the stops: Tab and Shift+Tab go round between them.
    pressKey(document, 'Tab');
    expect(document.activeElement?.textContent).toBe('More');
    pressKey(document, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(gotIt);

    pressKey(document, 'Escape');
    expect(handle?.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
  });

  it('closes with "Got it"', () => {
    const handle = openTopic(shell.ui, 'core.launch');
    (document.querySelector('[role="dialog"] .pm-button--primary') as HTMLElement).click();
    expect(handle?.isOpen).toBe(false);
    expect(dialog()).toBeNull();
  });

  it('opens nothing for an unknown topic', () => {
    expect(openTopic(shell.ui, 'core.unknown')).toBeNull();
    expect(dialog()).toBeNull();
  });
});

describe('topics raised during play', () => {
  let mocks: MockServices;
  let shell: Shell;
  let lane: ToastLane;
  let presenter: TopicPresenter;
  let holds: boolean[];

  beforeEach(() => {
    vi.useFakeTimers();
    mocks = createMockServices({ settings: { reducedMotion: 'on' } });
    holds = [];
    mocks.sessions.holdForModal = (held: boolean) => {
      holds.push(held);
    };
    shell = mountShell(document.body, mocks);
    lane = createToastLane({});
    document.body.appendChild(lane.el);
    presenter = createTopicPresenter(shell.ui, lane);
    presenter.bind(mocks.mock.session.view);
  });

  afterEach(() => {
    presenter.destroy();
    lane.destroy();
    shell.destroy();
    vi.useRealTimers();
  });

  it('shows a non-blocking topic as a short "New log entry" toast, without holding the game', () => {
    const show = vi.spyOn(lane, 'show');
    mocks.mock.session.raiseTopic('cruise-control.gentle-push');
    expect(show).toHaveBeenCalledTimes(1);
    const toast = show.mock.calls[0]?.[0];
    expect(toast?.text).toBe('New log entry: A gentle push');
    expect(toast?.tone).toBe('info');
    expect(toast?.duration).toBe(FACT_TOAST_MS);
    expect(toast?.action?.label).toBe('Open');
    expect(holds).toEqual([]);
    expect(document.querySelector('.pm-info')).toBeNull();
  });

  it('opens the panel from the toast and holds the game until it is closed', () => {
    mocks.mock.session.raiseTopic('cruise-control.gentle-push');
    (lane.el.querySelector('.pm-toast__action') as HTMLButtonElement).click();
    expect(document.querySelector('.pm-info .pm-dialog__title')?.textContent).toBe('A gentle push');
    expect(holds).toEqual([true]);
    (document.querySelector('.pm-info .pm-button--primary') as HTMLElement).click();
    expect(holds).toEqual([true, false]);
  });

  it('opens a blocking topic at once and holds the game', () => {
    mocks.mock.session.raiseTopic('cruise-control.sunlight', true);
    expect(document.querySelector('.pm-info .pm-dialog__title')?.textContent).toBe(
      'Fading sunlight',
    );
    expect(holds).toEqual([true]);
    presenter.closePanels();
    expect(holds).toEqual([true, false]);
  });

  it('ignores unknown topics and topics of a session it no longer follows', () => {
    const show = vi.spyOn(lane, 'show');
    mocks.mock.session.raiseTopic('nothing.here');
    presenter.bind(null);
    mocks.mock.session.raiseTopic('cruise-control.sunlight', true);
    expect(show).not.toHaveBeenCalled();
    expect(holds).toEqual([]);
  });

  it('does not release a hold for a session that has been replaced', () => {
    mocks.mock.session.raiseTopic('cruise-control.sunlight', true);
    presenter.bind(null);
    (document.querySelector('.pm-info .pm-button--primary') as HTMLElement).click();
    expect(holds).toEqual([true]);
  });
});
