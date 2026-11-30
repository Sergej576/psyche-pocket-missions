// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentId, SpacecraftDiagram, Topic } from '@/content/model';
import { GameState, type LibraryTab } from '@/logic/api';
import { mountShell, type Shell } from '@/ui/app';
import { pressKey } from '@/ui/kit/testing';
import type { Screen } from '@/ui/screen';
import { createMockContent } from '../../../tests/e2e/fixtures/ui-gallery/mock-content';
import {
  createMockServices,
  type MockOptions,
  type MockServices,
} from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import { buildMissionLog, createLibraryScreen } from './library';

// ---------------------------------------------------------------------------
// Which topics are open
// ---------------------------------------------------------------------------

describe('buildMissionLog', () => {
  const content = createMockContent();
  const coreIds = Object.keys(content.topics).filter((id) => id.startsWith('core.'));
  const total = Object.keys(content.topics).length;

  const entry = (log: ReturnType<typeof buildMissionLog>, id: string) =>
    log.groups.flatMap((group) => group.entries).find((candidate) => candidate.id === id);

  it('opens the basics and locks every game topic for a new player', () => {
    const log = buildMissionLog(content, []);
    expect(log.total).toBe(total);
    expect(log.unlocked).toBe(coreIds.length);
    for (const group of log.groups) {
      for (const item of group.entries) {
        expect(item.unlocked).toBe(item.id.startsWith('core.'));
      }
    }
  });

  it('names the game that unlocks a locked topic', () => {
    const locked = entry(buildMissionLog(content, []), 'laser-link.cat-video');
    expect(locked).toMatchObject({ unlocked: false, gameId: 'laser-link' });
    const core = entry(buildMissionLog(content, []), 'core.launch');
    expect(core).toMatchObject({ unlocked: true, gameId: null });
  });

  it('opens a game topic once the player has met it', () => {
    const log = buildMissionLog(content, ['laser-link.cat-video', 'orbit-ops.order']);
    expect(entry(log, 'laser-link.cat-video')).toMatchObject({
      unlocked: true,
      gameId: 'laser-link',
    });
    expect(entry(log, 'orbit-ops.order')?.unlocked).toBe(true);
    expect(entry(log, 'orbit-ops.low-orbit')?.unlocked).toBe(false);
    expect(log.unlocked).toBe(coreIds.length + 2);
  });

  it('ignores seen ids that are not in the catalogue', () => {
    const log = buildMissionLog(content, ['laser-link.no-such-topic', 'core.not-here']);
    expect(log.unlocked).toBe(coreIds.length);
    expect(log.total).toBe(total);
  });

  it('keeps a topic that no game owns open, because nothing could unlock it', () => {
    const stray: Topic = {
      title: 'A stray topic',
      short: 'Nobody owns it.',
      body: 'No game lists this topic.',
      category: 'team',
      sources: [],
    };
    const log = buildMissionLog({ ...content, topics: { ...content.topics, stray } }, []);
    expect(entry(log, 'stray')).toMatchObject({ unlocked: true, gameId: null });
  });

  it('groups by category in a fixed order, leaves out empty ones and counts each group', () => {
    const log = buildMissionLog(content, ['cruise-control.sunlight']);
    expect(log.groups.map((group) => group.category)).toEqual([
      'asteroid',
      'journey',
      'spacecraft',
      'science',
      'technology',
    ]);
    const spacecraft = log.groups.find((group) => group.category === 'spacecraft');
    expect(spacecraft?.entries.map((item) => item.id)).toEqual(['cruise-control.sunlight']);
    expect(spacecraft?.unlocked).toBe(1);
    const all = log.groups.flatMap((group) => group.entries.map((item) => item.id));
    expect(all.slice().sort()).toEqual(Object.keys(content.topics).sort());
  });
});

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------

describe('library screen', () => {
  let mocks: MockServices;
  let shell: Shell;
  let screen: Screen | null = null;

  const mount = (
    tab: LibraryTab = 'spacecraft',
    options: MockOptions = {},
    spacecraft?: SpacecraftDiagram,
    content?: MockServices['content'],
  ): Screen => {
    const base = createMockServices(options);
    const withArt = spacecraft === undefined ? base : { ...base, spacecraft };
    mocks = content === undefined ? withArt : { ...withArt, content };
    mocks.state.dispatch({ type: 'OPEN_LIBRARY', tab });
    shell = mountShell(document.body, mocks);
    const created = createLibraryScreen(shell.ui);
    shell.show(created);
    screen = created;
    return created;
  };

  afterEach(() => {
    screen?.onHide?.();
    screen?.destroy();
    screen = null;
    shell.destroy();
  });

  const tabNamed = (el: HTMLElement, label: string): HTMLElement => {
    const found = Array.from(el.querySelectorAll<HTMLElement>('[role="tab"]')).find(
      (tab) => tab.textContent === label,
    );
    if (found === undefined) throw new Error(`No tab "${label}".`);
    return found;
  };
  const panelOf = (el: HTMLElement, tab: HTMLElement): HTMLElement =>
    el.querySelector(`#${tab.getAttribute('aria-controls')}`) as HTMLElement;
  const parts = (el: HTMLElement): HTMLButtonElement[] =>
    Array.from(el.querySelectorAll<HTMLButtonElement>('.pm-explorer__part'));
  const checkedPart = (el: HTMLElement): string | null =>
    el.querySelector('.pm-explorer__part[aria-checked="true"]')?.getAttribute('data-part') ?? null;
  const cardHeading = (el: HTMLElement): string =>
    el.querySelector('.pm-explorer__info h2')?.textContent ?? '';

  it.each([
    ['spacecraft', 'Spacecraft'],
    ['log', 'Mission log'],
    ['about', 'About'],
  ] as const)('opens on the tab the snapshot names (%s)', (tab, label) => {
    const { el } = mount(tab);
    const selected = tabNamed(el, label);
    expect(selected.getAttribute('aria-selected')).toBe('true');
    const panels = Array.from(el.querySelectorAll<HTMLElement>('[role="tabpanel"]'));
    expect(panels).toHaveLength(3);
    expect(panels.filter((panel) => !panel.hidden)).toEqual([panelOf(el, selected)]);
  });

  it('goes back to the main menu', () => {
    const { el } = mount();
    (el.querySelector('[data-action="back"]') as HTMLElement).click();
    expect(mocks.state.snapshot.state).toBe(GameState.MAIN_MENU);
  });

  describe('spacecraft explorer', () => {
    it('offers one button per part and invites the player before anything is selected', () => {
      const { el } = mount();
      expect(parts(el).map((part) => part.getAttribute('data-part'))).toEqual(
        Object.keys(mocks.content.components),
      );
      expect(checkedPart(el)).toBeNull();
      expect(cardHeading(el)).toBe(mocks.content.ui.library.spacecraft.hintTitle);
      // The first part is the group's one Tab stop until a part is chosen.
      expect(parts(el).map((part) => part.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1, -1, -1]);
    });

    it('describes the part that is pressed, with its sources as new-tab links', () => {
      const { el } = mount();
      (el.querySelector('[data-part="antenna"]') as HTMLElement).click();
      const antenna = mocks.content.components.antenna;
      expect(checkedPart(el)).toBe('antenna');
      expect(cardHeading(el)).toBe(antenna.name);
      expect(el.querySelector('.pm-explorer__purpose')?.textContent).toBe(antenna.purpose);
      expect(el.querySelector('.pm-explorer__details')?.textContent).toBe(antenna.details);
      const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('.pm-explorer__info a'));
      expect(links.length).toBe(antenna.sources.length);
      for (const link of links) {
        expect(link.target).toBe('_blank');
        expect(link.rel).toBe('noopener');
      }
      expect(el.querySelector('.pm-explorer__canvas')?.getAttribute('aria-label')).toContain(
        antenna.name,
      );
    });

    it('moves the selection with the arrow keys, Home and End, like a radio group', () => {
      const { el } = mount();
      const buttons = parts(el);
      const ids = Object.keys(mocks.content.components) as ComponentId[];
      const first = buttons[0] as HTMLButtonElement;
      first.focus();

      pressKey(first, 'ArrowRight');
      expect(checkedPart(el)).toBe(ids[1]);
      expect(document.activeElement).toBe(buttons[1]);
      expect(cardHeading(el)).toBe(mocks.content.components[ids[1] as ComponentId].name);

      pressKey(document.activeElement as HTMLElement, 'End');
      expect(checkedPart(el)).toBe(ids[ids.length - 1]);
      pressKey(document.activeElement as HTMLElement, 'ArrowDown');
      expect(checkedPart(el)).toBe(ids[0]);
      pressKey(document.activeElement as HTMLElement, 'ArrowLeft');
      expect(checkedPart(el)).toBe(ids[ids.length - 1]);
      pressKey(document.activeElement as HTMLElement, 'Home');
      expect(checkedPart(el)).toBe(ids[0]);
      expect(document.activeElement).toBe(first);

      // Only the selected part stays a Tab stop.
      expect(buttons.filter((part) => part.tabIndex === 0)).toEqual([first]);
    });

    it('scrolls the card into view after a tap, but never after the keyboard', () => {
      const { el } = mount();
      const area = el.querySelector('.pm-explorer__body') as HTMLElement;
      const info = el.querySelector('.pm-explorer__info') as HTMLElement;
      const box = (top: number, height: number): DOMRect =>
        ({ top, bottom: top + height, height, left: 0, right: 320, width: 320 }) as DOMRect;
      vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(box(300, 260));
      vi.spyOn(info, 'getBoundingClientRect').mockReturnValue(box(500, 400));
      const scroll = vi.spyOn(area, 'scrollBy');

      // Space or Enter on a part: a click without a click count.
      (el.querySelector('[data-part="imager"]') as HTMLElement).click();
      expect(scroll).not.toHaveBeenCalled();

      // A finger: the top 160 px of the card must clear the fade at the bottom (28 px).
      (el.querySelector('[data-part="laser"]') as HTMLElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true, detail: 1 }),
      );
      expect(scroll).toHaveBeenCalledWith({ top: 500 + 160 - (560 - 28), behavior: 'smooth' });
    });

    it('selects the part the player taps on the drawing', () => {
      const diagram: SpacecraftDiagram = {
        draw: vi.fn(),
        hitTest: vi.fn(() => 'laser' as const),
        anchor: vi.fn(() => ({ x: 0, y: 0 })),
      };
      const { el } = mount('spacecraft', {}, diagram);
      (el.querySelector('.pm-explorer__canvas') as HTMLElement).dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: 40, clientY: 20 }),
      );
      expect(diagram.hitTest).toHaveBeenCalled();
      expect(checkedPart(el)).toBe('laser');
    });

    it('highlights the selection on the drawing at once, and draws a still picture with reduced motion', () => {
      const context = {
        setTransform: vi.fn(),
        clearRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
      };
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
        context as unknown as CanvasRenderingContext2D,
      );
      vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(320);
      vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(128);
      const frames = vi.spyOn(window, 'requestAnimationFrame');
      const draw = vi.fn();
      const diagram: SpacecraftDiagram = {
        draw,
        hitTest: vi.fn(() => null),
        anchor: vi.fn(() => ({ x: 0, y: 0 })),
      };
      const { el } = mount('spacecraft', { settings: { reducedMotion: 'on' } }, diagram);

      expect(draw).toHaveBeenLastCalledWith(context, 320, 128, {
        highlight: null,
        time: 0,
        thrust: 0,
      });
      (el.querySelector('[data-part="hall-thrusters"]') as HTMLElement).click();
      expect(draw).toHaveBeenLastCalledWith(
        context,
        320,
        128,
        expect.objectContaining({ highlight: 'hall-thrusters', time: 0 }),
      );
      expect(frames).not.toHaveBeenCalled();
    });

    it('only animates while the spacecraft tab can be seen', () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
        setTransform: vi.fn(),
        clearRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
      const frames = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(7);
      const cancels = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
      const created = mount('spacecraft', { settings: { reducedMotion: 'off' } });
      expect(frames).toHaveBeenCalledTimes(1);

      tabNamed(created.el, 'About').click();
      expect(cancels).toHaveBeenCalledWith(7);
      tabNamed(created.el, 'Spacecraft').click();
      expect(frames).toHaveBeenCalledTimes(2);
      created.onHide?.();
      expect(cancels).toHaveBeenCalledTimes(2);
    });
  });

  describe('mission log', () => {
    it('counts the open topics and shows the basics open and the rest locked', () => {
      const { el } = mount('log');
      const strings = mocks.content.ui.library.log;
      const total = Object.keys(mocks.content.topics).length;
      const core = Object.keys(mocks.content.topics).filter((id) => id.startsWith('core.')).length;
      // The sentence for screen readers, and the big read-out for the eye.
      expect(el.querySelector('.pm-log__total .pm-sr-only')?.textContent).toBe(
        strings.progress.replace('{count}', String(core)).replace('{total}', String(total)),
      );
      expect(el.querySelector('.pm-log__readout')?.getAttribute('aria-hidden')).toBe('true');
      expect(el.querySelector('.pm-log__figure')?.textContent).toBe(`${core}/${total}`);
      expect(el.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe(
        String(Math.round((core / total) * 100)),
      );
      expect(el.querySelectorAll('.pm-log__topic')).toHaveLength(core);
      expect(el.querySelectorAll('.pm-log__item--locked')).toHaveLength(total - core);
    });

    it('shows every topic as a tile: open ones are buttons named by their title', () => {
      const { el } = mount('log');
      const launch = el.querySelector('button[data-topic="core.launch"]') as HTMLElement;
      const topic = mocks.content.topics['core.launch'] as Topic;
      expect(launch.querySelector('.pm-log__title')?.textContent).toBe(topic.title);
      // The glyph and the tile number are decoration: the name is the title alone.
      expect(launch.querySelector('.pm-log__number')?.getAttribute('aria-hidden')).toBe('true');
      expect(launch.querySelector('.pm-log__glyph .pm-icon')).not.toBeNull();
      const numbers = Array.from(el.querySelectorAll('.pm-log__number')).map((n) => n.textContent);
      expect(numbers[0]).toBe('01');
      expect(new Set(numbers).size).toBe(numbers.length);
    });

    it('hides the title of a locked topic and says which game to play', () => {
      const { el } = mount('log');
      const locked = el.querySelector('[data-topic="laser-link.cat-video"]') as HTMLElement;
      const topic = mocks.content.topics['laser-link.cat-video'] as Topic;
      expect(locked.tagName).toBe('LI');
      expect(locked.querySelector('button')).toBeNull();
      expect(locked.querySelector('.pm-icon')).not.toBeNull();
      expect(locked.textContent).not.toContain(topic.title);
      expect(locked.textContent).toContain(
        mocks.content.ui.library.log.lockedHint.replace('{game}', 'Laser Link'),
      );
      expect(locked.textContent).toContain(mocks.content.ui.library.log.locked);
      expect(locked.textContent).toContain(mocks.content.ui.library.log.categories.technology);
    });

    it('opens a topic as soon as it is discovered, and keeps the count right', () => {
      const { el } = mount('log');
      mocks.mock.setTopicsSeen(['laser-link.cat-video']);
      const open = el.querySelector('button[data-topic="laser-link.cat-video"]') as HTMLElement;
      expect(open.querySelector('.pm-log__title')?.textContent).toBe(
        (mocks.content.topics['laser-link.cat-video'] as Topic).title,
      );
      expect(el.querySelector('.pm-log__total')?.textContent).toContain(
        String(Object.keys(mocks.content.topics).filter((id) => id.startsWith('core.')).length + 1),
      );
    });

    it('opens an open topic in the Psyche Info Panel, and returns the focus afterwards', () => {
      const { el } = mount('log');
      const launch = el.querySelector('button[data-topic="core.launch"]') as HTMLElement;
      launch.focus();
      launch.click();
      const dialog = shell.layers.modal.querySelector('[role="dialog"]') as HTMLElement;
      const topic = mocks.content.topics['core.launch'] as Topic;
      expect(dialog.querySelector('.pm-dialog__title')?.textContent).toBe(topic.title);
      expect(dialog.textContent).toContain(topic.body);

      pressKey(dialog, 'Escape');
      expect(document.activeElement).toBe(launch);
    });

    it('celebrates when every topic is discovered', () => {
      const { el } = mount('log');
      mocks.mock.setTopicsSeen(Object.keys(mocks.content.topics));
      expect(el.querySelectorAll('.pm-log__item--locked')).toHaveLength(0);
      expect(el.querySelector('.pm-log__note')?.textContent).toBe(
        mocks.content.ui.library.log.complete,
      );
    });

    it('keeps the keyboard focus on a topic when the log is rebuilt', () => {
      const { el } = mount('log');
      const launch = el.querySelector('button[data-topic="core.launch"]') as HTMLElement;
      launch.focus();
      mocks.mock.setTopicsSeen(['orbit-ops.order']);
      const rebuilt = el.querySelector('button[data-topic="core.launch"]');
      expect(rebuilt).not.toBe(launch);
      expect(document.activeElement).toBe(rebuilt);
    });

    it('stops following the save data when it is destroyed', () => {
      const created = mount('log');
      created.destroy();
      mocks.mock.setTopicsSeen(['laser-link.cat-video']);
      expect(created.el.querySelector('button[data-topic="laser-link.cat-video"]')).toBeNull();
    });
  });

  describe('about', () => {
    it('shows the credits, the AI note and the acknowledgement in full', () => {
      const { el } = mount('about');
      const text = el.textContent ?? '';
      const { about } = mocks.content;
      for (const name of about.team) expect(text).toContain(name);
      for (const credit of about.credits) expect(text).toContain(credit.name);
      expect(text).toContain(mocks.content.ui.library.about.aiNote);
      expect(text).toContain(about.artNote);
      expect(el.querySelector('.pm-about__legal')?.textContent).toBe(about.disclaimer);
    });

    it('opens every link in a new tab', () => {
      const { el } = mount('about');
      const { about } = mocks.content;
      const links = Array.from(el.querySelectorAll<HTMLAnchorElement>('.pm-about a'));
      expect(links.map((link) => link.getAttribute('href'))).toEqual([
        ...about.links.map((link) => link.url),
        ...about.licenses.map((item) => item.url),
      ]);
      for (const link of links) {
        expect(link.target).toBe('_blank');
        expect(link.rel).toBe('noopener');
        expect(link.textContent).toContain(mocks.content.ui.library.newTab);
      }
    });
  });
});
