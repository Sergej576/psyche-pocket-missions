/**
 * The Mission Library (the LIBRARY state): three tabs under one top bar.
 *
 *   Spacecraft   the explorer (SFR-07, SFR-11): a drawing of the spacecraft whose
 *                parts can be tapped, a row of nine part buttons that do the same by
 *                touch or keyboard (the tiny parts are always reachable this way),
 *                and a card that describes the selected part.
 *   Mission log  every topic of the catalogue as a collectible tile, grouped by
 *                category, under a read-out of how many are discovered. The basics
 *                are always open; a game's topics unlock when the player meets them
 *                in that game (save.topicsSeen).
 *   About        what this is, who made it and how, the links, the licenses and the
 *                sponsor's acknowledgement in full.
 *
 * The tab that is open first comes from the state machine (snapshot.libraryTab),
 * so each of the main menu's buttons lands on its own tab. Like every screen it
 * contains no rules: it shows what the services hold and reports what was pressed.
 */

import '@/ui/styles/library.css';

import type { ComponentId, GameId, Source, Topic, TopicCategory } from '@/content/model';
import type { AppContent } from '@/content/ui';
import type { Unsubscribe } from '@/engine/api';
import { now, onVisibilityChange } from '@/engine/platform';
import type { LibraryTab } from '@/logic/api';
import { clear, h, setText } from '@/ui/dom';
import {
  card,
  fadeScrollEdges,
  fill,
  type IconName,
  icon,
  iconButton,
  progressBar,
  srOnly,
  tabs,
  uniqueId,
} from '@/ui/kit';
import type { Screen, ScreenFactory, UiContext } from '@/ui/screen';
import { openTopic } from './info-panel';

/** The drawing is redrawn this often while it animates. More would only cost battery. */
const ART_FPS = 20;
/** The moment of the animation shown as a still picture when motion is reduced. */
const STILL_TIME_SECONDS = 0;
/** The drawing is never made sharper than this, however dense the screen. */
const MAX_ART_DPR = 2;
/** Strength of the thruster plume while the thrusters are selected (0 to 1). */
const SELECTED_THRUST = 0.7;
/** How much of the part's card a tap must bring into view, at most (CSS px). */
const REVEAL_PX = 160;
/** Room kept free at the edge of the scrolling area, clear of its soft fade (CSS px). */
const REVEAL_MARGIN_PX = 28;
/** Ids of the topics that every player can read from the start. */
const CORE_PREFIX = 'core.';

/** The glyph on the tiles of each category of the mission log. */
const CATEGORY_ICONS: Readonly<Record<TopicCategory, IconName>> = {
  asteroid: 'orbit',
  journey: 'rocket',
  spacecraft: 'satellite',
  science: 'telescope',
  technology: 'satellite-dish',
  team: 'star',
};

/** The order of the mission log's groups. Categories missing here follow at the end. */
const CATEGORY_ORDER: readonly TopicCategory[] = [
  'asteroid',
  'journey',
  'spacecraft',
  'science',
  'technology',
  'team',
];

// ===========================================================================
// Mission log: which topics are open (pure, so that it can be tested alone)
// ===========================================================================

/** One topic as the mission log shows it. A locked topic always names the game that unlocks it. */
export type LogEntry =
  | {
      readonly id: string;
      readonly topic: Topic;
      readonly unlocked: true;
      /** The game whose missions teach the topic; null for the basics. */
      readonly gameId: GameId | null;
    }
  | {
      readonly id: string;
      readonly topic: Topic;
      readonly unlocked: false;
      readonly gameId: GameId;
    };

/** The topics of one category, in catalogue order. */
export interface LogGroup {
  readonly category: TopicCategory;
  readonly entries: readonly LogEntry[];
  /** How many of them are open. */
  readonly unlocked: number;
}

/** The whole mission log. */
export interface MissionLog {
  readonly groups: readonly LogGroup[];
  /** Open topics across all groups. */
  readonly unlocked: number;
  readonly total: number;
}

/**
 * Sorts the topics of the catalogue into the mission log and decides which are open.
 *
 * - Topics whose id starts with "core." are the basics: always open.
 * - A topic listed in a game's content file belongs to that game. It opens once
 *   the player has met it (its id is in `seen`, which is save.topicsSeen), and
 *   until then the log says which game to play.
 * - A topic that no game owns has no way to be unlocked, so it is open as well.
 *
 * Groups come in CATEGORY_ORDER; empty categories are left out.
 */
export function buildMissionLog(
  content: Pick<AppContent, 'games' | 'topics'>,
  seen: readonly string[],
): MissionLog {
  const owners = new Map<string, GameId>();
  for (const gameId of Object.keys(content.games) as GameId[]) {
    for (const topicId of Object.keys(content.games[gameId].topics)) owners.set(topicId, gameId);
  }
  const seenIds = new Set(seen);

  // Filled in CATEGORY_ORDER first; a category that is not listed is added when it turns up.
  const byCategory = new Map<TopicCategory, LogEntry[]>();
  for (const category of CATEGORY_ORDER) byCategory.set(category, []);

  let unlocked = 0;
  let total = 0;
  for (const [id, topic] of Object.entries(content.topics)) {
    const owner = id.startsWith(CORE_PREFIX) ? undefined : owners.get(id);
    const entry: LogEntry =
      owner === undefined || seenIds.has(id)
        ? { id, topic, unlocked: true, gameId: owner ?? null }
        : { id, topic, unlocked: false, gameId: owner };
    let entries = byCategory.get(topic.category);
    if (entries === undefined) {
      entries = [];
      byCategory.set(topic.category, entries);
    }
    entries.push(entry);
    total += 1;
    if (entry.unlocked) unlocked += 1;
  }

  const groups: LogGroup[] = [];
  byCategory.forEach((entries, category) => {
    if (entries.length === 0) return;
    const open = entries.filter((entry) => entry.unlocked).length;
    groups.push({ category, entries, unlocked: open });
  });
  return { groups, unlocked, total };
}

// ===========================================================================
// Pieces shared by the tabs
// ===========================================================================

/**
 * The sources with these ids, in the same order; unknown ids are skipped. The
 * lookup is a Map, so that an id such as "constructor" never finds a property
 * that every object has.
 */
function sourcesWithIds(sources: ReadonlyMap<string, Source>, ids: readonly string[]): Source[] {
  const found: Source[] = [];
  for (const id of ids) {
    const source = sources.get(id);
    if (source !== undefined) found.push(source);
  }
  return found;
}

/**
 * A link that opens an official page in a new tab (the game must never navigate
 * its own frame away). Screen readers are told that a new tab will open.
 */
function externalLink(
  label: string,
  detail: string | null,
  url: string,
  newTab: string,
): HTMLAnchorElement {
  return h(
    'a',
    { class: 'pm-library-link', attrs: { href: url, target: '_blank', rel: 'noopener' } },
    h(
      'span',
      { class: 'pm-library-link__text' },
      h('span', { class: 'pm-library-link__label' }, label),
      detail === null ? null : h('span', { class: 'pm-library-link__detail' }, detail),
      srOnly(` ${newTab}`),
    ),
    icon('external-link', 20),
  );
}

/** "Sources" and one link per page, for the end of a description. */
function sourceList(heading: string, sources: readonly Source[], newTab: string): HTMLElement {
  return h(
    'div',
    { class: 'pm-library-sources' },
    h('h3', { class: 'pm-library-sources__heading' }, heading),
    h(
      'ul',
      { class: 'pm-library-sources__list' },
      sources.map((source) =>
        h('li', null, externalLink(source.title, source.publisher, source.url, newTab)),
      ),
    ),
  );
}

/** A small heading above a block of the page. */
function sectionHeading(text: string, id: string): HTMLHeadingElement {
  return h('h2', { class: 'pm-library-heading', id }, text);
}

// ===========================================================================
// Spacecraft tab: the explorer
// ===========================================================================

/** The explorer tab as the screen sees it. */
interface Explorer {
  /** The tab panel. */
  readonly el: HTMLElement;
  /** Starts or stops the drawing's animation: it only runs while the tab can be seen. */
  setVisible(visible: boolean): void;
  destroy(): void;
}

function createExplorer(ui: UiContext): Explorer {
  const { services } = ui;
  const { content } = services;
  const strings = content.ui.library.spacecraft;
  const newTab = content.ui.library.newTab;
  const parts = Object.keys(content.components) as ComponentId[];
  const sourceById: ReadonlyMap<string, Source> = new Map(Object.entries(content.sources));
  let selected: ComponentId | null = null;

  // --- The drawing ------------------------------------------------------------

  const canvas = h('canvas', {
    class: 'pm-explorer__canvas',
    role: 'img',
    aria: { label: strings.drawing },
  });
  const g = canvas.getContext('2d');
  const figure = h(
    'figure',
    { class: 'pm-explorer__figure' },
    h('div', { class: 'pm-explorer__stage' }, canvas),
    h('figcaption', { class: 'pm-explorer__caption' }, strings.caption),
  );

  /** Reused on every frame, so that drawing allocates nothing. */
  const drawOptions: { highlight: ComponentId | null; time: number; thrust: number } = {
    highlight: null,
    time: 0,
    thrust: 0,
  };
  /** Size of the drawing in CSS px, measured when it changes. */
  let width = 0;
  let height = 0;
  /** Set when the drawing code threw: the explorer then works with the buttons alone. */
  let broken = false;

  const measure = (): void => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
  };

  const paint = (seconds: number): void => {
    if (g === null || broken || width === 0 || height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_ART_DPR);
    const pixelsWide = Math.round(width * dpr);
    const pixelsHigh = Math.round(height * dpr);
    // Assigning a size erases a canvas, so only do it when the size really changed.
    if (canvas.width !== pixelsWide) canvas.width = pixelsWide;
    if (canvas.height !== pixelsHigh) canvas.height = pixelsHigh;
    g.setTransform(pixelsWide / width, 0, 0, pixelsHigh / height, 0, 0);
    g.clearRect(0, 0, width, height);
    drawOptions.highlight = selected;
    drawOptions.time = seconds;
    drawOptions.thrust = selected === 'hall-thrusters' ? SELECTED_THRUST : 0;
    g.save();
    try {
      services.spacecraft.draw(g, width, height, drawOptions);
    } catch (error) {
      broken = true;
      console.error('Library: the spacecraft drawing failed and was switched off.', error);
    }
    g.restore();
  };

  // --- Animation: about 20 frames per second, only while the tab is visible -----

  let visible = false;
  let pageVisible = true;
  let frameRequest = 0;
  let lastFrameAt = 0;
  const startedAt = now();

  const animatedTime = (): number => (now() - startedAt) / 1000;
  const still = (): boolean => services.settings.game.reducedMotion;

  const onFrame = (): void => {
    frameRequest = window.requestAnimationFrame(onFrame);
    const time = now();
    if (time - lastFrameAt < 1000 / ART_FPS) return;
    lastFrameAt = time;
    paint(animatedTime());
  };

  /** Starts, stops or repaints the drawing to match what is true right now. */
  const syncAnimation = (): void => {
    if (frameRequest !== 0) window.cancelAnimationFrame(frameRequest);
    frameRequest = 0;
    if (!visible || !pageVisible) return;
    if (still()) {
      paint(STILL_TIME_SECONDS);
      return;
    }
    lastFrameAt = 0;
    frameRequest = window.requestAnimationFrame(onFrame);
  };

  /** Draws the current state at once (a new selection must not wait for the next frame). */
  const repaint = (): void => {
    if (visible) paint(still() ? STILL_TIME_SECONDS : animatedTime());
  };

  // --- The part buttons -----------------------------------------------------------

  const partButtons = parts.map((part) =>
    h(
      'button',
      {
        class: 'pm-explorer__part',
        role: 'radio',
        attrs: { type: 'button' },
        data: { part },
      },
      strings.parts[part],
    ),
  );
  const partGroup = h(
    'div',
    { class: 'pm-explorer__parts', role: 'radiogroup', aria: { label: strings.partsLabel } },
    partButtons,
  );

  // --- The card -------------------------------------------------------------------

  const info = card({ tag: 'section', className: 'pm-explorer__info' });
  const infoHeadingId = uniqueId('pm-explorer-name');
  info.setAttribute('aria-labelledby', infoHeadingId);

  const showInfo = (): void => {
    clear(info);
    if (selected === null) {
      info.classList.add('pm-explorer__info--hint');
      info.append(
        h('span', { class: 'pm-explorer__hint-icon' }, icon('satellite', 24)),
        h(
          'div',
          { class: 'pm-explorer__hint' },
          h('h2', { class: 'pm-heading', id: infoHeadingId }, strings.hintTitle),
          h('p', { class: 'pm-explorer__hint-text' }, strings.hint),
        ),
      );
      return;
    }
    info.classList.remove('pm-explorer__info--hint');
    const part = content.components[selected];
    // What it is for, in one line; the longer story and the sources are one tap away.
    const more = h(
      'details',
      { class: 'pm-explorer__more' },
      h(
        'summary',
        { class: 'pm-explorer__more-toggle' },
        h('span', null, strings.more),
        h('span', { class: 'pm-explorer__more-mark' }, icon('chevron-right', 18)),
      ),
      h('p', { class: 'pm-explorer__details pm-selectable' }, part.details),
    );
    const sources = sourcesWithIds(sourceById, part.sources);
    if (sources.length > 0) more.appendChild(sourceList(strings.sources, sources, newTab));
    info.append(
      h('h2', { class: 'pm-heading pm-explorer__name', id: infoHeadingId }, part.name),
      h('p', { class: 'pm-explorer__purpose pm-selectable' }, part.purpose),
      more,
    );
  };

  /** Shows the selection on the buttons, the drawing and the card. */
  const showSelection = (): void => {
    for (let i = 0; i < partButtons.length; i++) {
      const button = partButtons[i] as HTMLButtonElement;
      const isSelected = parts[i] === selected;
      button.setAttribute('aria-checked', isSelected ? 'true' : 'false');
      button.classList.toggle('is-selected', isSelected);
      // One Tab stop for the group: the selected part, or the first one before any is chosen.
      button.tabIndex = isSelected || (selected === null && i === 0) ? 0 : -1;
    }
    canvas.setAttribute(
      'aria-label',
      selected === null
        ? strings.drawing
        : fill(strings.drawingSelected, { part: content.components[selected].name }),
    );
    showInfo();
    repaint();
  };

  /**
   * After a part was picked by touch or mouse, scrolls just enough to show the
   * top of the card (or all of a short one): on a small phone the buttons alone
   * can fill the space under the drawing. Never after the keyboard, whose
   * focused button must stay in view.
   */
  const revealInfo = (): void => {
    const area = body.getBoundingClientRect();
    const box = info.getBoundingClientRect();
    const behavior: ScrollBehavior = still() ? 'auto' : 'smooth';
    if (box.top < area.top) {
      body.scrollBy({ top: box.top - area.top - REVEAL_MARGIN_PX, behavior });
      return;
    }
    const missing = box.top + Math.min(box.height, REVEAL_PX) - (area.bottom - REVEAL_MARGIN_PX);
    if (missing > 0) body.scrollBy({ top: missing, behavior });
  };

  /** Selects a part (from the drawing or a button); `reveal` brings its card into view. */
  const choose = (part: ComponentId, reveal: boolean): void => {
    if (part !== selected) {
      selected = part;
      ui.playTap();
      showSelection();
    }
    if (reveal) revealInfo();
  };

  // A click from Space or Enter has no click count (detail 0): it came from the keyboard.
  partGroup.addEventListener('click', (event) => {
    const target = (event.target as Element).closest('.pm-explorer__part');
    const part = parts[partButtons.indexOf(target as HTMLButtonElement)];
    if (part !== undefined) choose(part, event.detail > 0);
  });

  // Arrow keys move through the parts like a radio group; Home and End jump to the ends.
  partGroup.addEventListener('keydown', (event) => {
    const target = (event.target as Element).closest('.pm-explorer__part');
    const index = partButtons.indexOf(target as HTMLButtonElement);
    if (index === -1) return;
    const count = parts.length;
    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % count;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      next = (index - 1 + count) % count;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;
    const part = parts[next];
    if (part === undefined) return;
    event.preventDefault();
    partButtons[next]?.focus();
    choose(part, false);
  });

  // --- Tapping the drawing ------------------------------------------------------

  const partAt = (event: MouseEvent): ComponentId | null => {
    const box = canvas.getBoundingClientRect();
    return services.spacecraft.hitTest(
      event.clientX - box.left,
      event.clientY - box.top,
      box.width,
      box.height,
    );
  };
  canvas.addEventListener('click', (event) => {
    const part = partAt(event);
    if (part !== null) choose(part, true);
  });
  // A mouse shows the hand over a part, so the drawing reads as something to click.
  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'mouse')
      canvas.classList.toggle('is-pointing', partAt(event) !== null);
  });
  canvas.addEventListener('pointerleave', () => canvas.classList.remove('is-pointing'));

  // --- Panel ----------------------------------------------------------------------

  const body = h(
    'div',
    { class: 'pm-scroll pm-explorer__body' },
    h('div', { class: 'pm-page pm-explorer__page' }, partGroup, info),
  );
  const el = h('div', { class: 'pm-library__panel pm-explorer' }, figure, body);

  const resizeWatcher =
    typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(() => {
          measure();
          repaint();
        });
  resizeWatcher?.observe(canvas);

  const subscriptions: Unsubscribe[] = [
    fadeScrollEdges(body),
    services.settings.changed.connect(syncAnimation),
    onVisibilityChange((isVisible) => {
      pageVisible = isVisible;
      syncAnimation();
    }),
  ];
  showSelection();

  return {
    el,
    setVisible(next: boolean): void {
      if (next === visible) return;
      visible = next;
      if (visible) measure();
      syncAnimation();
    },
    destroy(): void {
      visible = false;
      syncAnimation();
      resizeWatcher?.disconnect();
      for (const unsubscribe of subscriptions) unsubscribe();
      // Hands the drawing's memory back straight away (matters on iOS Safari).
      canvas.width = 0;
      canvas.height = 0;
    },
  };
}

// ===========================================================================
// Mission log tab
// ===========================================================================

/** The mission log tab as the screen sees it. */
interface LogView {
  /** The tab panel (it scrolls by itself). */
  readonly el: HTMLElement;
  destroy(): void;
}

function createLogView(ui: UiContext, onOpen: (topicId: string) => void): LogView {
  const { content, save } = ui.services;
  const strings = content.ui.library.log;
  // The read-out: a big "17/85" for the eye, the sentence for screen readers.
  const totalSentence = srOnly('');
  const countNow = h('span', { class: 'pm-log__now' });
  const countAll = h('span', { class: 'pm-log__all' });
  const total = h(
    'p',
    { class: 'pm-log__total' },
    totalSentence,
    h(
      'span',
      { class: 'pm-log__readout', aria: { hidden: true } },
      h('span', { class: 'pm-log__label' }, strings.progressHeading),
      h('span', { class: 'pm-log__figure' }, countNow, countAll),
    ),
  );
  const bar = progressBar({ label: strings.progressLabel, weight: 'thin' });
  const note = h('p', { class: 'pm-log__note' });
  const summary = h('div', { class: 'pm-log__summary' }, total, bar.el, note);
  const groups = h('div', { class: 'pm-log__groups' });

  /** Number of each tile in the order of the log ("07"), for its corner; set by render(). */
  const numbers = new Map<string, string>();

  const tile = (entry: LogEntry, category: string): HTMLLIElement => {
    const number = h(
      'span',
      { class: 'pm-log__number', aria: { hidden: true } },
      numbers.get(entry.id) ?? '',
    );
    if (entry.unlocked) {
      return h(
        'li',
        { class: 'pm-log__item' },
        h(
          'button',
          {
            class: 'pm-log__topic',
            attrs: { type: 'button' },
            data: { topic: entry.id },
            on: {
              click: () => {
                ui.playTap();
                onOpen(entry.id);
              },
            },
          },
          h(
            'span',
            { class: 'pm-log__tile-top' },
            h(
              'span',
              { class: 'pm-log__glyph' },
              icon(CATEGORY_ICONS[entry.topic.category] ?? 'star', 20),
            ),
            number,
          ),
          h('span', { class: 'pm-log__title' }, entry.topic.title),
        ),
      );
    }
    // A locked tile keeps its title secret and names the game that finds it instead.
    // The group's heading already shows the category; screen readers hear it here too.
    return h(
      'li',
      { class: 'pm-log__item pm-log__item--locked', data: { topic: entry.id } },
      h(
        'span',
        { class: 'pm-log__tile-top' },
        h('span', { class: 'pm-log__lock' }, icon('lock', 18)),
        number,
      ),
      h(
        'span',
        { class: 'pm-log__locked' },
        srOnly(`${strings.locked} ${category}: `),
        h(
          'span',
          { class: 'pm-log__hint' },
          fill(strings.lockedHint, { game: content.games[entry.gameId].title }),
        ),
      ),
    );
  };

  const group = (part: LogGroup): HTMLElement => {
    const headingId = uniqueId('pm-log-heading');
    const name = strings.categories[part.category];
    const counts = { count: part.unlocked, total: part.entries.length };
    return h(
      'section',
      {
        class: 'pm-log__group',
        aria: { labelledby: headingId },
        data: { category: part.category },
      },
      h(
        'h2',
        { class: 'pm-library-heading pm-log__heading', id: headingId },
        h('span', { class: 'pm-log__heading-text' }, name),
        h(
          'span',
          { class: 'pm-log__count', aria: { hidden: true } },
          fill(strings.groupCount, counts),
        ),
        srOnly(`, ${fill(strings.groupCountLabel, counts)}`),
      ),
      h(
        'ul',
        { class: 'pm-log__tiles' },
        part.entries.map((entry) => tile(entry, name)),
      ),
    );
  };

  /** The ids of the open topics, the last time the log was built. */
  let shownKey = '';

  const render = (): void => {
    const log = buildMissionLog(content, save.topicsSeen);
    const key = log.groups
      .map((part) => part.entries.map((entry) => (entry.unlocked ? entry.id : '')).join(','))
      .join('|');
    if (key === shownKey) return;
    shownKey = key;

    setText(totalSentence, fill(strings.progress, { count: log.unlocked, total: log.total }));
    setText(countNow, String(log.unlocked));
    setText(countAll, `/${log.total}`);
    bar.set(log.total === 0 ? 0 : log.unlocked / log.total);
    const complete = log.unlocked === log.total;
    clear(note);
    note.append(
      icon(complete ? 'circle-check' : 'info', 20),
      complete ? strings.complete : strings.intro,
    );
    note.classList.toggle('is-complete', complete);

    // Rebuilding must not throw the keyboard focus out of the list.
    const focused = document.activeElement;
    const focusedTopic =
      focused instanceof HTMLElement && groups.contains(focused)
        ? focused.getAttribute('data-topic')
        : null;
    const digits = Math.max(2, String(log.total).length);
    let index = 0;
    for (const part of log.groups) {
      for (const entry of part.entries) {
        index += 1;
        numbers.set(entry.id, String(index).padStart(digits, '0'));
      }
    }
    clear(groups);
    for (const part of log.groups) groups.appendChild(group(part));
    if (focusedTopic !== null) {
      const buttons = groups.querySelectorAll<HTMLElement>('.pm-log__topic');
      for (let i = 0; i < buttons.length; i++) {
        const candidate = buttons[i] as HTMLElement;
        if (candidate.getAttribute('data-topic') === focusedTopic) {
          candidate.focus({ preventScroll: true });
          break;
        }
      }
    }
  };

  const el = h(
    'div',
    { class: 'pm-scroll pm-library__panel pm-log' },
    h('div', { class: 'pm-page pm-log__page' }, summary, groups),
  );
  render();
  const subscriptions: Unsubscribe[] = [fadeScrollEdges(el), save.changed.connect(render)];

  return {
    el,
    destroy(): void {
      for (const unsubscribe of subscriptions) unsubscribe();
    },
  };
}

// ===========================================================================
// About tab
// ===========================================================================

/** The about tab as the screen sees it. */
interface AboutView {
  /** The tab panel (it scrolls by itself). */
  readonly el: HTMLElement;
  destroy(): void;
}

function createAboutView(ui: UiContext): AboutView {
  const { content } = ui.services;
  const about = content.about;
  const strings = content.ui.library.about;
  const newTab = content.ui.library.newTab;

  /** A section of reading text: a small heading above its content. */
  const block = (title: string, ...children: Node[]): HTMLElement => {
    const headingId = uniqueId('pm-about-heading');
    return h(
      'section',
      { class: 'pm-about__section', aria: { labelledby: headingId } },
      sectionHeading(title, headingId),
      children,
    );
  };

  const paragraph = (text: string): HTMLElement =>
    h('p', { class: 'pm-about__text pm-selectable' }, text);

  const lockup = h(
    'header',
    { class: 'pm-about__hero' },
    h(
      'h2',
      { class: 'pm-about__lockup' },
      h('span', { class: 'pm-about__kicker' }, about.appKicker),
      // Read as "Psyche: Pocket Missions" instead of two unconnected words.
      srOnly(': '),
      h('span', { class: 'pm-about__title' }, about.appTitle),
    ),
    h('p', { class: 'pm-about__intro pm-selectable' }, strings.intro),
  );

  const team = block(
    strings.teamHeading,
    h(
      'ul',
      { class: 'pm-about__names pm-selectable' },
      about.team.map((name) => h('li', null, name)),
    ),
  );

  const credits = block(
    strings.creditsHeading,
    h(
      'dl',
      { class: 'pm-about__credits pm-selectable' },
      about.credits.map((credit) =>
        h(
          'div',
          { class: 'pm-about__credit' },
          h('dt', null, credit.role),
          h('dd', null, credit.name),
        ),
      ),
    ),
  );

  const links = block(
    strings.linksHeading,
    h(
      'ul',
      { class: 'pm-library-list' },
      about.links.map((link) => h('li', null, externalLink(link.label, null, link.url, newTab))),
    ),
  );

  const licenses = block(
    strings.licensesHeading,
    h(
      'ul',
      { class: 'pm-library-list' },
      about.licenses.map((item) =>
        h('li', null, externalLink(item.name, item.license, item.url, newTab)),
      ),
    ),
  );

  // The sponsor requires this text in full, at reading size, never folded away.
  const acknowledgement = block(
    strings.acknowledgementHeading,
    h('p', { class: 'pm-about__legal pm-selectable' }, about.disclaimer),
  );

  const el = h(
    'div',
    { class: 'pm-scroll pm-library__panel pm-about' },
    h(
      'div',
      { class: 'pm-page pm-about__page' },
      lockup,
      team,
      credits,
      block(strings.aiHeading, paragraph(strings.aiNote)),
      block(strings.artHeading, paragraph(about.artNote)),
      links,
      licenses,
      acknowledgement,
    ),
  );
  const stopFading = fadeScrollEdges(el);
  return { el, destroy: stopFading };
}

// ===========================================================================
// The screen
// ===========================================================================

/** Builds the Mission Library. */
export const createLibraryScreen: ScreenFactory = (ui) => {
  const { services } = ui;
  const { state } = services;
  const strings = services.content.ui.library;

  const explorer = createExplorer(ui);
  // The same Psyche Info Panel that explains topics during a mission.
  const log = createLogView(ui, (topicId) => {
    openTopic(ui, topicId);
  });
  const about = createAboutView(ui);

  /** True while the screen is the one the player sees. */
  let showing = false;
  // Names only, like a system segmented control: the row stays one calm line on every phone.
  const tabRow = tabs<LibraryTab>({
    label: strings.tabsLabel,
    tabs: [
      { id: 'spacecraft', label: strings.tabs.spacecraft },
      { id: 'log', label: strings.tabs.log },
      { id: 'about', label: strings.tabs.about },
    ],
    selected: state.snapshot.libraryTab,
    onSelect: () => syncExplorer(),
    className: 'pm-library__tabs',
  });
  const syncExplorer = (): void => {
    explorer.setVisible(showing && tabRow.selected === 'spacecraft');
  };
  tabRow.attachPanel('spacecraft', explorer.el);
  tabRow.attachPanel('log', log.el);
  tabRow.attachPanel('about', about.el);

  const el = h(
    'div',
    { class: 'pm-screen pm-library', data: { screen: 'library' } },
    h(
      'header',
      { class: 'pm-topbar' },
      iconButton({
        icon: 'arrow-left',
        label: strings.back,
        attrs: { 'data-action': 'back' },
        onPress: () => state.dispatch({ type: 'BACK' }),
      }),
      h('h1', { class: 'pm-title' }, strings.title),
    ),
    tabRow.el,
    explorer.el,
    log.el,
    about.el,
  );

  const screen: Screen = {
    el,
    onShow(): void {
      showing = true;
      syncExplorer();
    },
    onHide(): void {
      showing = false;
      syncExplorer();
    },
    destroy(): void {
      showing = false;
      explorer.destroy();
      log.destroy();
      about.destroy();
    },
  };
  return screen;
};
