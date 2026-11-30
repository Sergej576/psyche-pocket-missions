/**
 * The main menu: the hub from which the player picks one of the four missions.
 *
 * One scrolling column: the title and the medal tally, then one card per
 * mission, in content order (each card is a single big button), then a small
 * link to the credits. A glass bar floats over its bottom edge with Spacecraft,
 * Mission log and Settings; the column scrolls underneath it.
 *
 * Like every screen it contains no rules: it shows what the services tell it
 * (content, save data) and reports what the player pressed by dispatching an
 * event to the state machine.
 */

import '@/ui/styles/menu.css';

import type { GameContent, GameId } from '@/content/model';
import type { Unsubscribe } from '@/engine/api';
import { formatNumber } from '@/engine/math';
import { now, onVisibilityChange } from '@/engine/platform';
import type { GameRecord, Illustration } from '@/logic/api';
import { clear, h, setText } from '@/ui/dom';
import { button, fadeScrollEdges, fill, icon, medal, srOnly, uniqueId } from '@/ui/kit';
import type { Screen, ScreenFactory } from '@/ui/screen';

/** The card pictures are redrawn this often. They are slow loops; more would only cost battery. */
const ART_FPS = 12;
/** The moment of each loop that is shown as a still picture when motion is reduced. */
const STILL_TIME_SECONDS = 1.5;
/** Card pictures are never drawn sharper than this, however dense the screen. */
const MAX_ART_DPR = 2;

/** One card's animated picture. */
interface ArtTile {
  readonly canvas: HTMLCanvasElement;
  readonly g: CanvasRenderingContext2D | null;
  readonly draw: Illustration;
  /** False while the card is scrolled out of view. */
  onScreen: boolean;
  /** Set when the drawing code threw: the tile is then left alone. */
  broken: boolean;
}

/** The parts of a card that change when the save data changes. */
interface CardRecordView {
  readonly gameId: GameId;
  readonly record: HTMLElement;
}

/** Builds the main menu. */
export const createMainMenu: ScreenFactory = (ui) => {
  const { services } = ui;
  const { content, save, state } = services;
  const strings = content.ui.menu.menu;
  const kitWords = content.ui.menu.kit;
  const games = Object.keys(content.games) as GameId[];

  // ---------------------------------------------------------------------------
  // Title lock-up
  // ---------------------------------------------------------------------------

  // The short count is for the eye; screen readers get the full phrase instead.
  const tallyText = h('span', { aria: { hidden: true } });
  const tallyPhrase = srOnly('');
  const tally = h('p', { class: 'pm-menu__tally' }, icon('award', 16), tallyText, tallyPhrase);

  const hero = h(
    'header',
    { class: 'pm-menu__hero' },
    h(
      'h1',
      { class: 'pm-menu__lockup' },
      h('span', { class: 'pm-menu__kicker' }, content.about.appKicker),
      // Read as "Psyche: Pocket Missions" instead of two unconnected words.
      srOnly(': '),
      h('span', { class: 'pm-hero pm-menu__title' }, content.about.appTitle),
    ),
    tally,
    h('p', { class: 'pm-menu__subtitle' }, content.about.appSubtitle),
  );

  // ---------------------------------------------------------------------------
  // Mission cards
  // ---------------------------------------------------------------------------

  const tiles: ArtTile[] = [];
  const recordViews: CardRecordView[] = [];

  const buildCard = (game: GameContent): HTMLLIElement => {
    const titleId = uniqueId('pm-mission-title');
    const phaseId = uniqueId('pm-mission-phase');
    const taglineId = uniqueId('pm-mission-tagline');
    const timeId = uniqueId('pm-mission-time');
    const tagsId = uniqueId('pm-mission-tags');
    const recordId = uniqueId('pm-mission-record');

    const canvas = h('canvas', { class: 'pm-mission__art', aria: { hidden: true } });
    tiles.push({
      canvas,
      g: canvas.getContext('2d'),
      draw: services.cardArt[game.id],
      onScreen: true,
      broken: false,
    });

    const record = h('span', { class: 'pm-mission__record', id: recordId });
    recordViews.push({ gameId: game.id, record });

    const card = h(
      'button',
      {
        class: 'pm-mission',
        attrs: { type: 'button' },
        data: { game: game.id },
        // The name is the game's title; everything else on the card is its description.
        aria: {
          labelledby: titleId,
          describedby: `${phaseId} ${taglineId} ${timeId} ${tagsId} ${recordId}`,
        },
        on: {
          click: () => {
            ui.playTap();
            state.dispatch({ type: 'START_GAME', gameId: game.id });
          },
        },
      },
      h(
        'span',
        { class: 'pm-mission__aside' },
        canvas,
        h('span', { class: 'pm-mission__time', id: timeId }, game.minutes),
      ),
      h(
        'span',
        { class: 'pm-mission__main' },
        h(
          'span',
          { class: 'pm-mission__head' },
          h(
            'span',
            { class: 'pm-mission__names' },
            h('span', { class: 'pm-mission__phase', id: phaseId }, game.phase),
            h('span', { class: 'pm-mission__title', id: titleId }, game.title),
          ),
          record,
        ),
        h('span', { class: 'pm-mission__tagline', id: taglineId }, game.tagline),
        h('span', { class: 'pm-mission__tags', id: tagsId }, game.tags.join(' · ')),
      ),
    );
    return h('li', { class: 'pm-menu__item' }, card);
  };

  const list = h(
    'ul',
    { class: 'pm-menu__list', aria: { label: strings.missionsHeading } },
    games.map((id) => buildCard(content.games[id])),
  );

  const hint = h('p', { class: 'pm-menu__hint' }, strings.firstVisitHint);

  // ---------------------------------------------------------------------------
  // Bottom bar
  // ---------------------------------------------------------------------------

  const storageNote = h(
    'p',
    { class: 'pm-menu__storage' },
    icon('info', 16),
    h('span', null, strings.storageNote),
  );
  const extras = h(
    'div',
    { class: 'pm-menu__extras' },
    storageNote,
    h(
      'button',
      {
        class: 'pm-menu__about',
        attrs: { type: 'button' },
        data: { action: 'about' },
        on: {
          click: () => {
            ui.playTap();
            state.dispatch({ type: 'OPEN_LIBRARY', tab: 'about' });
          },
        },
      },
      strings.about,
    ),
  );
  const body = h('div', { class: 'pm-scroll pm-menu__body' }, hero, hint, list, extras);

  const footer = h(
    'footer',
    { class: 'pm-menu__footer' },
    h(
      'nav',
      { class: 'pm-menu__nav', aria: { label: strings.navLabel } },
      button({
        label: strings.spacecraft,
        icon: 'satellite',
        iconPosition: 'top',
        attrs: { 'data-action': 'spacecraft' },
        onPress: () => state.dispatch({ type: 'OPEN_LIBRARY', tab: 'spacecraft' }),
      }),
      button({
        label: strings.missionLog,
        icon: 'book-open',
        iconPosition: 'top',
        attrs: { 'data-action': 'log' },
        onPress: () => state.dispatch({ type: 'OPEN_LIBRARY', tab: 'log' }),
      }),
      button({
        label: strings.settings,
        icon: 'settings',
        iconPosition: 'top',
        attrs: { 'data-action': 'settings' },
        onPress: () => state.dispatch({ type: 'OPEN_SETTINGS' }),
      }),
    ),
  );

  const el = h('div', { class: 'pm-screen pm-menu', data: { screen: 'main-menu' } }, body, footer);

  // ---------------------------------------------------------------------------
  // Save data -> medals, best scores, tally, hints
  // ---------------------------------------------------------------------------

  const describeRecord = (record: Readonly<GameRecord>): string => {
    if (record.plays === 0) return strings.notPlayed;
    const medalName = kitWords.medals[record.medal ?? 'none'];
    if (record.bestScore === null) return medalName;
    return `${medalName}. ${fill(strings.bestLabel, { score: formatNumber(record.bestScore) })}`;
  };

  const showRecords = (): void => {
    let plays = 0;
    let medals = 0;
    for (const view of recordViews) {
      const record = save.record(view.gameId);
      plays += record.plays;
      if (record.medal !== null) medals += 1;

      // Sighted players get the picture and the number; screen readers get one sentence.
      const picture = medal(record.medal, 28);
      picture.setAttribute('aria-hidden', 'true');
      clear(view.record);
      view.record.appendChild(picture);
      if (record.bestScore !== null) {
        view.record.appendChild(
          h(
            'span',
            { class: 'pm-mission__best', aria: { hidden: true } },
            formatNumber(record.bestScore),
          ),
        );
      }
      view.record.appendChild(srOnly(describeRecord(record)));
    }

    const counts = { count: medals, total: recordViews.length };
    setText(tallyText, fill(strings.tally, counts));
    setText(tallyPhrase, fill(strings.tallyLabel, counts));
    hint.hidden = plays > 0;
    storageNote.hidden = save.persistent;
  };

  // ---------------------------------------------------------------------------
  // Card pictures: about 12 frames per second, and only while they can be seen
  // ---------------------------------------------------------------------------

  let frameRequest = 0;
  let lastFrameAt = 0;
  let startedAt = 0;
  let showing = false;
  let pageVisible = true;

  const paint = (tile: ArtTile, timeSeconds: number): void => {
    const { canvas, g } = tile;
    if (g === null || tile.broken) return;
    const size = canvas.clientWidth;
    if (size === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_ART_DPR);
    const pixels = Math.round(size * dpr);
    // Assigning a size erases a canvas, so only do it when the size really changed.
    if (canvas.width !== pixels) canvas.width = pixels;
    if (canvas.height !== pixels) canvas.height = pixels;
    g.setTransform(pixels / size, 0, 0, pixels / size, 0, 0);
    g.clearRect(0, 0, size, size);
    // save/restore: whatever a picture leaves set (a dash pattern, an opacity)
    // must not leak into its next frame.
    g.save();
    try {
      tile.draw(g, size, size, timeSeconds);
    } catch (error) {
      // One faulty picture must not take the menu down with it.
      tile.broken = true;
      console.error('Main menu: a card illustration failed and was switched off.', error);
    }
    g.restore();
  };

  const paintAll = (timeSeconds: number): void => {
    for (const tile of tiles) {
      if (tile.onScreen) paint(tile, timeSeconds);
    }
  };

  const onFrame = (): void => {
    frameRequest = window.requestAnimationFrame(onFrame);
    const time = now();
    if (time - lastFrameAt < 1000 / ART_FPS) return;
    lastFrameAt = time;
    paintAll((time - startedAt) / 1000);
  };

  const stopAnimating = (): void => {
    if (frameRequest !== 0) window.cancelAnimationFrame(frameRequest);
    frameRequest = 0;
  };

  /** Starts, stops or repaints the pictures to match what is true right now. */
  const syncAnimation = (): void => {
    stopAnimating();
    if (!showing || !pageVisible) return;
    if (services.settings.game.reducedMotion) {
      paintAll(STILL_TIME_SECONDS);
      return;
    }
    lastFrameAt = 0;
    frameRequest = window.requestAnimationFrame(onFrame);
  };

  const watcher =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              const tile = tiles.find((candidate) => candidate.canvas === entry.target);
              if (tile) tile.onScreen = entry.isIntersecting;
            }
          },
          { root: body },
        );
  if (watcher) {
    for (const tile of tiles) watcher.observe(tile.canvas);
  }

  // A still picture has to be redrawn when its size changes (rotation, text size).
  const onResize = (): void => {
    if (showing && services.settings.game.reducedMotion) paintAll(STILL_TIME_SECONDS);
  };
  window.addEventListener('resize', onResize);

  const subscriptions: Unsubscribe[] = [
    fadeScrollEdges(body),
    save.changed.connect(showRecords),
    services.settings.changed.connect(syncAnimation),
    onVisibilityChange((visible) => {
      pageVisible = visible;
      syncAnimation();
    }),
  ];
  showRecords();

  const screen: Screen = {
    el,
    onShow(): void {
      showing = true;
      startedAt = now();
      syncAnimation();
    },
    onHide(): void {
      showing = false;
      syncAnimation();
    },
    destroy(): void {
      showing = false;
      stopAnimating();
      window.removeEventListener('resize', onResize);
      watcher?.disconnect();
      for (const unsubscribe of subscriptions) unsubscribe();
      // Hands the pictures' memory back straight away (matters on iOS Safari).
      for (const tile of tiles) {
        tile.canvas.width = 0;
        tile.canvas.height = 0;
      }
    },
  };
  return screen;
};
