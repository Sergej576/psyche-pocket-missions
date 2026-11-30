/**
 * The briefing: what the player sees before every mission (the INSTRUCTIONS
 * state, UFR-09 and SFR-14). It is a deck of cards over the live preview of the
 * game, one card at a time, each with a picture, a heading and one short line:
 *
 *   MISSION      the phase, the game's title and the goal; "More" tells the real
 *                story and how this game differs from the real mission
 *   HOW TO PLAY  one card per step with its looping picture; "More" explains the
 *                step in full and lists the controls
 *   HARDWARE     the spacecraft drawing, its parts in this mission lit one after
 *                another (a tap on the drawing picks one); "More" lists each part
 *                with what it is for (SFR-07, SFR-11). It also carries "Start mission".
 *
 * The player taps the card or Next to go on, swipes left and right, or uses the
 * arrow keys. "Skip" at the top right starts the mission at once.
 *
 * Three modes, with the same cards:
 *   first      the player has never started a mission from this briefing
 *   returning  the player has (they will usually Skip)
 *   review     opened from the pause menu: "Done" instead of "Skip", and "Back to
 *              mission" (BACK) instead of "Start mission"
 *
 * Like every screen it contains no rules: it shows content and dispatches BACK
 * and BEGIN_PLAY to the state machine.
 */

import type { ComponentId, GameContent, GameId, HowToStep } from '@/content/model';
import type { Unsubscribe } from '@/engine/api';
import type { SessionStatus } from '@/logic/api';
import { clear, h, setAttr, setText } from '@/ui/dom';
import { button, fill, icon, iconButton, setDisabled, srOnly, uniqueId } from '@/ui/kit';
import { animateCanvas, type CanvasAnimation } from '@/ui/kit/canvas-animation';
import type { UiContext } from '@/ui/screen';
import { hasOwnEntry } from './info-panel';

/** The three ways the briefing is shown (see the top of this file). */
export type BriefingMode = 'first' | 'returning' | 'review';

/** One card of the deck. */
export type BriefingCard =
  | { readonly kind: 'mission' }
  | { readonly kind: 'step'; readonly step: HowToStep; readonly number: number }
  | { readonly kind: 'hardware' };

/** The pictures are slow loops: 15 frames per second are plenty. */
const ART_FPS = 15;
/** Seconds each featured part stays lit on the hardware card. */
const PART_SECONDS = 2.4;
/** A horizontal move of at least this many px (and more sideways than up or down) is a swipe. */
const SWIPE_PX = 40;

/** The cards of a game's briefing, in order: mission, the steps, hardware. */
export function briefingCards(game: GameContent): BriefingCard[] {
  return [
    { kind: 'mission' },
    ...game.briefing.steps.map((step, index) => ({
      kind: 'step' as const,
      step,
      number: index + 1,
    })),
    { kind: 'hardware' },
  ];
}

/** The part lit on the hardware card at a moment of its loop. */
export function partAt(parts: readonly ComponentId[], seconds: number): ComponentId | null {
  if (parts.length === 0) return null;
  const index = Math.floor(Math.max(0, seconds) / PART_SECONDS) % parts.length;
  return parts[index] ?? null;
}

/** What the game screen needs from the briefing. */
export interface Briefing {
  readonly el: HTMLElement;
  /** True while the briefing is shown. */
  readonly isOpen: boolean;
  /** The mode it is shown in, or null while it is closed. */
  readonly mode: BriefingMode | null;
  /** The position of the card on screen (0 is the first), or -1 while closed. */
  readonly card: number;
  /** Shows the briefing of a game, starting on its first card. */
  open(gameId: GameId, mode: BriefingMode): void;
  /** Hides the briefing and stops its pictures. */
  close(): void;
  /** Moves the keyboard focus to the heading of the card on screen. */
  focus(): void;
  /** The game screen became visible (true) or was covered (false): pictures run only while seen. */
  setVisible(visible: boolean): void;
  destroy(): void;
}

/** One card while it is on screen. */
interface BuiltCard {
  readonly el: HTMLElement;
  readonly heading: HTMLElement;
  /** What screen readers hear when the card comes up: where it is, its heading and line. */
  readonly announcement: string;
  /** The card can be seen: its picture runs. */
  start(): void;
  stop(): void;
  destroy(): void;
}

/** Builds the briefing. It starts closed; the game screen calls open(). */
export function createBriefing(ui: UiContext): Briefing {
  const { services } = ui;
  const { content, sessions, state, save } = services;
  const strings = content.ui.session.briefing;
  const reducedMotion = (): boolean => services.settings.game.reducedMotion;

  // --- The parts that stay: back arrow, Skip, the deck and its footer ----------

  const back = iconButton({
    icon: 'arrow-left',
    label: strings.back,
    className: 'pm-brief__back',
    attrs: { 'data-action': 'back' },
    onPress: () => state.dispatch({ type: 'BACK' }),
  });

  const skipLabel = h('span', { class: 'pm-brief__skip-label' });
  const skipHint = srOnly('');
  const skip = h(
    'button',
    { class: 'pm-brief__skip', attrs: { type: 'button' } },
    skipLabel,
    skipHint,
  );
  skip.addEventListener('click', () => {
    ui.playTap();
    if (mode === 'review') {
      state.dispatch({ type: 'BACK' });
    } else if (sessions.status === 'ready') {
      startMission();
    } else {
      // Not loaded yet: the last card shows "Getting ready…" on the start button.
      show(built.length - 1, 'forward', false);
      startButton.focus({ preventScroll: true });
    }
  });

  // Screen readers name the deck "Mission briefing, <game title>".
  const label = srOnly(strings.label);
  label.id = uniqueId('pm-brief-label');
  const gameName = srOnly('');
  gameName.id = uniqueId('pm-brief-game');

  // All cards lie on top of each other, so the deck keeps the height of the
  // tallest one; only the current one can be seen.
  const stage = h('div', { class: 'pm-brief__stage' });
  /** Says which card came up when the player moves on without the focus moving. */
  const announcer = h('p', { class: 'pm-sr-only', aria: { live: 'polite' } });

  const previous = iconButton({
    icon: 'chevron-left',
    label: '',
    className: 'pm-brief__previous',
    attrs: { 'data-action': 'previous' },
    onPress: () => show(current - 1, 'back', false),
  });
  const dots = h('div', { class: 'pm-brief__dots', aria: { hidden: true } });
  const next = button({
    label: strings.next,
    icon: 'chevron-right',
    iconPosition: 'end',
    variant: 'primary',
    className: 'pm-brief__next',
    attrs: { 'data-action': 'next' },
    onPress: () => show(current + 1, 'forward', false),
  });

  const startLabel = h('span', { class: 'pm-button__label' });
  const startButton = button({
    label: '',
    variant: 'primary',
    icon: 'rocket',
    className: 'pm-brief__start',
    attrs: { 'data-action': 'start' },
    onPress: () => startMission(),
  });
  // The kit's label element is replaced by one whose text follows the loading state,
  // and the rocket gives way to a turning ring while the game loads.
  startButton.querySelector('.pm-button__label')?.replaceWith(startLabel);
  startButton.querySelector('.pm-icon')?.classList.add('pm-brief__rocket');
  startButton.insertBefore(h('span', { class: 'pm-spinner', aria: { hidden: true } }), startLabel);

  const returnButton = button({
    label: strings.return,
    icon: 'play',
    variant: 'primary',
    className: 'pm-brief__return',
    attrs: { 'data-action': 'return' },
    onPress: () => state.dispatch({ type: 'BACK' }),
  });

  const foot = h(
    'div',
    { class: 'pm-brief__foot' },
    previous,
    dots,
    next,
    startButton,
    returnButton,
  );
  const deck = h(
    'section',
    {
      class: 'pm-brief__deck',
      aria: { labelledby: `${label.id} ${gameName.id}` },
    },
    label,
    gameName,
    stage,
    announcer,
    foot,
  );
  const el = h('div', { class: 'pm-brief', data: { layer: 'briefing' } }, back, skip, deck);
  el.hidden = true;

  // --- State of the open briefing ---------------------------------------------

  let isOpen = false;
  /** True while the game screen can be seen; the pictures only run then. */
  let visible = false;
  let mode: BriefingMode | null = null;
  let gameId: GameId | null = null;
  let current = -1;
  /** The cards of the open briefing, in order. */
  let built: BuiltCard[] = [];

  const showStatus = (status: SessionStatus): void => {
    const ready = status === 'ready';
    setDisabled(startButton, !ready);
    startButton.classList.toggle('is-busy', !ready);
    setText(startLabel, ready ? strings.start : strings.preparing);
  };

  const startMission = (): void => {
    if (gameId === null || mode === 'review' || sessions.status !== 'ready') return;
    if (mode === 'first') save.markBriefingSeen(gameId);
    state.dispatch({ type: 'BEGIN_PLAY' });
  };

  /** Only the picture of the card on screen runs, and only while the screen can be seen. */
  const runPictures = (): void => {
    built.forEach((card, index) => {
      if (index === current && isOpen && visible) card.start();
      else card.stop();
    });
  };

  const restartPicture = (): void => {
    built[current]?.stop();
    runPictures();
  };

  const dropCards = (): void => {
    for (const card of built) {
      card.stop();
      card.destroy();
      card.el.remove();
    }
    built = [];
  };

  // --- Moving between cards ------------------------------------------------------

  /**
   * Shows the card at `index`. `direction` picks the side it slides in from;
   * `first` is true for the first card of a freshly opened briefing.
   */
  const show = (index: number, direction: 'forward' | 'back', first: boolean): void => {
    if (index < 0 || index >= built.length) return;
    if (!first && index === current) return;
    const old = built[current];
    const card = built[index] as BuiltCard;
    const active = document.activeElement;
    const focusWasInCard = old !== undefined && active !== null && old.el.contains(active);
    const focusWasOnFoot = active === next || active === startButton || active === returnButton;
    const focusWasOnPrevious = active === previous;

    current = index;
    built.forEach((other, i) => {
      const isCurrent = i === index;
      other.el.classList.toggle('is-current', isCurrent);
      other.el.classList.remove('is-in-forward', 'is-in-back');
      setAttr(other.el, 'aria-hidden', isCurrent ? null : 'true');
    });
    if (!first && !reducedMotion()) {
      void card.el.offsetWidth;
      card.el.classList.add(`is-in-${direction}`);
    }
    runPictures();

    const last = index === built.length - 1;
    previous.classList.toggle('is-hidden', index === 0);
    next.hidden = last;
    startButton.hidden = !last || mode === 'review';
    returnButton.hidden = !last || mode !== 'review';
    dots.hidden = last;
    for (let i = 0; i < dots.children.length; i++) {
      (dots.children[i] as HTMLElement).classList.toggle('is-current', i === index);
    }

    // Focus that would be lost with the old card goes to the new heading (which
    // screen readers then read); otherwise the live region says what came up.
    setText(announcer, first || focusWasInCard ? '' : card.announcement);
    if (focusWasInCard) {
      card.heading.focus({ preventScroll: true });
    } else if (focusWasOnFoot || (focusWasOnPrevious && index === 0)) {
      const target = !last ? next : mode === 'review' ? returnButton : startButton;
      target.focus({ preventScroll: true });
    }
  };

  const cardTools: CardTools = {
    ui,
    reducedMotion,
    advance: () => show(current + 1, 'forward', false),
    setCovered: (covered) => el.classList.toggle('is-covered', covered),
  };

  // Tap the card to go on, or swipe it sideways.
  let swipeFrom: { x: number; y: number; id: number } | null = null;
  let swiped = false;
  stage.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary) return;
    swipeFrom = { x: event.clientX, y: event.clientY, id: event.pointerId };
    swiped = false;
  });
  stage.addEventListener('pointerup', (event) => {
    if (swipeFrom === null || event.pointerId !== swipeFrom.id) return;
    const dx = event.clientX - swipeFrom.x;
    const dy = event.clientY - swipeFrom.y;
    swipeFrom = null;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    swiped = true;
    if (dx < 0) show(current + 1, 'forward', false);
    else show(current - 1, 'back', false);
  });
  stage.addEventListener('pointercancel', () => {
    swipeFrom = null;
  });
  stage.addEventListener('click', (event) => {
    if (swiped) {
      swiped = false;
      return;
    }
    const target = event.target as Element;
    if (target.closest('button, a, [data-no-advance]') !== null) return;
    if (current < built.length - 1) {
      ui.playTap();
      show(current + 1, 'forward', false);
    }
  });

  // The arrow keys move through the deck while the focus is in it (or nowhere).
  const onKeyDown = (event: KeyboardEvent): void => {
    if (!isOpen || !visible || el.hidden || event.defaultPrevented) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    const inDeck =
      target === document.body ||
      (target instanceof Node && el.contains(target)) ||
      (target instanceof HTMLElement && target.contains(el));
    if (!inDeck) return;
    event.preventDefault();
    if (event.key === 'ArrowRight') show(current + 1, 'forward', false);
    else show(current - 1, 'back', false);
  };
  document.addEventListener('keydown', onKeyDown);

  // --- Opening and closing ------------------------------------------------------

  const open = (id: GameId, nextMode: BriefingMode): void => {
    dropCards();
    gameId = id;
    mode = nextMode;
    isOpen = true;
    const game = content.games[id];
    const cards = briefingCards(game);
    current = -1;
    built = cards.map((spec, index) => buildCard(cardTools, game, spec, index, cards.length));
    for (const card of built) stage.appendChild(card.el);

    el.hidden = false;
    setAttr(el, 'data-mode', nextMode);
    setText(gameName, game.title);
    setAttr(back, 'aria-label', nextMode === 'review' ? strings.backToPause : strings.back);
    const review = nextMode === 'review';
    setText(skipLabel, review ? strings.done : strings.skip);
    setText(skipHint, review ? '' : ` ${strings.skipHint}`);
    skipHint.hidden = review;
    setAttr(skip, 'data-action', review ? 'return' : 'skip');
    setAttr(previous, 'aria-label', strings.previous);

    clear(dots);
    for (let i = 0; i < cards.length; i++) {
      dots.appendChild(h('span', { class: 'pm-brief__dot' }));
    }
    showStatus(sessions.status);
    show(0, 'forward', true);

    // A fresh deck rises in; reduced motion skips the movement.
    deck.classList.remove('is-entering');
    if (!reducedMotion()) {
      void deck.offsetWidth;
      deck.classList.add('is-entering');
    }
  };

  const close = (): void => {
    if (!isOpen) return;
    el.classList.remove('is-covered');
    dropCards();
    isOpen = false;
    mode = null;
    gameId = null;
    current = -1;
    setText(announcer, '');
    el.hidden = true;
    el.removeAttribute('data-mode');
  };

  deck.addEventListener('animationend', (event) => {
    if (event.target === deck) deck.classList.remove('is-entering');
  });

  const subscriptions: Unsubscribe[] = [
    sessions.statusChanged.connect((status) => {
      showStatus(status);
      // The game's pictures arrive with the game module.
      if (status === 'ready') restartPicture();
    }),
    services.settings.changed.connect(({ key }) => {
      if (key === 'reducedMotion') restartPicture();
    }),
  ];

  return {
    el,
    get isOpen(): boolean {
      return isOpen;
    },
    get mode(): BriefingMode | null {
      return mode;
    },
    get card(): number {
      return current;
    },
    open,
    close,
    focus(): void {
      built[current]?.heading.focus({ preventScroll: true });
    },
    setVisible(next: boolean): void {
      if (next === visible) return;
      visible = next;
      runPictures();
    },
    destroy(): void {
      for (const unsubscribe of subscriptions) unsubscribe();
      document.removeEventListener('keydown', onKeyDown);
      dropCards();
    },
  };
}

// ---------------------------------------------------------------------------
// The cards
// ---------------------------------------------------------------------------

/** What every card builder gets from the briefing. */
interface CardTools {
  readonly ui: UiContext;
  readonly reducedMotion: () => boolean;
  /** Goes on to the next card. */
  advance(): void;
  /** A sheet lies over the deck (true) or has gone (false): the deck steps back meanwhile. */
  setCovered(covered: boolean): void;
}

/** The parts every card shares; `visual` is the picture at the top. */
interface CardFrame {
  readonly el: HTMLElement;
  readonly heading: HTMLElement;
  readonly visual: HTMLElement;
  readonly line: HTMLElement;
  readonly announcement: string;
}

/** Builds the frame of a card: picture window, small label with the count, heading, line, More. */
function cardFrame(
  tools: CardTools,
  options: {
    kind: BriefingCard['kind'];
    index: number;
    total: number;
    kicker: string;
    heading: string;
    line: Node[];
    /** Opens the longer explanation. */
    more: () => void;
  },
): CardFrame {
  const strings = tools.ui.services.content.ui.session.briefing;
  const heading = h('h2', { class: 'pm-brief__heading', attrs: { tabindex: -1 } }, options.heading);
  const visual = h('div', { class: 'pm-brief__visual' });
  const line = h('p', { class: 'pm-brief__line' }, options.line);
  const more = button({
    label: strings.more,
    icon: 'info',
    size: 'sm',
    variant: 'ghost',
    className: 'pm-brief__more',
    attrs: { 'data-action': 'more' },
    onPress: options.more,
  });
  more.appendChild(srOnly(` ${fill(strings.moreAbout, { title: options.heading })}`));
  const el = h(
    'article',
    {
      class: ['pm-brief__card', `pm-brief__card--${options.kind}`],
      role: 'group',
      aria: {
        roledescription: strings.card,
        label: fill(strings.position, { number: options.index + 1, total: options.total }),
      },
      data: { card: options.kind },
    },
    visual,
    h(
      'div',
      { class: 'pm-brief__text' },
      h(
        'div',
        { class: 'pm-brief__meta' },
        h('p', { class: 'pm-brief__kicker' }, options.kicker),
        h(
          'p',
          { class: 'pm-brief__counter', aria: { hidden: true } },
          `${options.index + 1} / ${options.total}`,
        ),
      ),
      heading,
      line,
      more,
    ),
  );
  const position = fill(strings.position, { number: options.index + 1, total: options.total });
  const announcement = `${position}: ${options.heading}. ${line.textContent ?? ''}`;
  return { el, heading, visual, line, announcement };
}

/** A canvas picture inside the card's window. */
function picture(
  tools: CardTools,
  className: string,
  draw: (g: CanvasRenderingContext2D, width: number, height: number, time: number) => void,
  stillTime: number,
): CanvasAnimation {
  const canvas = h('canvas', { class: className, aria: { hidden: true } });
  return animateCanvas(canvas, draw, {
    fps: ART_FPS,
    reducedMotion: tools.reducedMotion,
    stillTime,
  });
}

/** Opens the longer explanation behind a card as a bottom sheet. */
function openMore(tools: CardTools, title: string, body: Node[]): void {
  const strings = tools.ui.services.content.ui.session.briefing;
  // The card fades back while the sheet is open, so that its words never show
  // through the glass of the sheet.
  tools.setCovered(true);
  tools.ui.openDialog({
    title,
    body,
    presentation: 'sheet',
    className: 'pm-brief-more',
    actions: [{ id: 'got-it', label: strings.gotIt, variant: 'primary' }],
    onClose: () => tools.setCovered(false),
  });
}

/** A section of the explanation: a small heading and its text. */
function moreSection(heading: string, text: string): HTMLElement {
  return h(
    'section',
    { class: 'pm-brief-more__section' },
    h('h3', { class: 'pm-brief-more__heading' }, heading),
    h('p', { class: 'pm-brief-more__text pm-selectable' }, text),
  );
}

function buildCard(
  tools: CardTools,
  game: GameContent,
  spec: BriefingCard,
  index: number,
  total: number,
): BuiltCard {
  switch (spec.kind) {
    case 'mission':
      return missionCard(tools, game, index, total);
    case 'step':
      return stepCard(tools, game, spec.step, index, total);
    default:
      return hardwareCard(tools, game, index, total);
  }
}

/** MISSION: the game's picture from the menu, its title and the goal in one line. */
function missionCard(tools: CardTools, game: GameContent, index: number, total: number): BuiltCard {
  const { services } = tools.ui;
  const strings = services.content.ui.session.briefing;
  const goalIcon = icon('target', 20);
  goalIcon.classList.add('pm-brief__goal-icon');
  const frame = cardFrame(tools, {
    kind: 'mission',
    index,
    total,
    kicker: game.phase,
    heading: game.title,
    line: [goalIcon, srOnly(`${strings.goal} `), document.createTextNode(game.briefing.goal)],
    more: () => {
      const body = [moreSection(strings.story, game.briefing.story)];
      if (game.briefing.realityCheck) {
        const note = moreSection(strings.realityCheck, game.briefing.realityCheck);
        note.classList.add('pm-brief-more__reality');
        body.push(note);
      }
      openMore(tools, game.title, body);
    },
  });
  const draw = services.cardArt[game.id];
  const art = picture(
    tools,
    'pm-brief__badge',
    (g, width, height, time) => {
      if (draw) draw(g, width, height, time);
    },
    3,
  );
  frame.visual.appendChild(art.canvas);
  return {
    el: frame.el,
    heading: frame.heading,
    announcement: frame.announcement,
    start: () => art.start(),
    stop: () => art.stop(),
    destroy: () => art.destroy(),
  };
}

/** HOW TO PLAY: one step with its looping picture. */
function stepCard(
  tools: CardTools,
  game: GameContent,
  step: HowToStep,
  index: number,
  total: number,
): BuiltCard {
  const { sessions } = tools.ui.services;
  const strings = tools.ui.services.content.ui.session.briefing;
  const frame = cardFrame(tools, {
    kind: 'step',
    index,
    total,
    kicker: strings.howTo,
    heading: step.title,
    line: [document.createTextNode(step.text)],
    more: () =>
      openMore(tools, step.title, [
        h('p', { class: 'pm-brief-more__lead pm-selectable' }, step.details),
        moreSection(strings.controls, game.briefing.controls),
      ]),
  });
  const art = picture(
    tools,
    'pm-brief__art',
    (g, width, height, time) => {
      const drawing = sessions.illustrations?.[step.art];
      if (drawing) drawing(g, width, height, time);
    },
    1.5,
  );
  frame.visual.appendChild(art.canvas);
  const available = (): boolean =>
    sessions.illustrations !== null && hasOwnEntry(sessions.illustrations, step.art);
  return {
    el: frame.el,
    heading: frame.heading,
    announcement: frame.announcement,
    start: () => {
      art.canvas.hidden = !available();
      if (available()) art.start();
    },
    stop: () => art.stop(),
    destroy: () => art.destroy(),
  };
}

/** HARDWARE: the spacecraft drawing with this mission's parts lit one after another. */
function hardwareCard(
  tools: CardTools,
  game: GameContent,
  index: number,
  total: number,
): BuiltCard {
  const { content, spacecraft } = tools.ui.services;
  const strings = content.ui.session.briefing;
  const parts = game.components.filter((id) => hasOwnEntry(content.components, id));
  /** A part the player picked by tapping the drawing; it stops the cycle. */
  let picked: ComponentId | null = null;
  let shown: ComponentId | null = null;

  const caption = h('p', { class: 'pm-brief__lit', aria: { hidden: true } });
  const frame = cardFrame(tools, {
    kind: 'hardware',
    index,
    total,
    kicker: strings.hardware,
    heading: strings.hardwareTitle,
    line: [document.createTextNode(fill(strings.hardwareLine, { count: parts.length }))],
    more: () =>
      openMore(tools, strings.hardwareTitle, [
        h(
          'ul',
          { class: 'pm-brief-more__parts' },
          parts.map((id) =>
            h(
              'li',
              { class: 'pm-brief-more__part' },
              h('h3', { class: 'pm-brief-more__heading' }, content.components[id].name),
              h(
                'p',
                { class: 'pm-brief-more__text pm-selectable' },
                content.components[id].purpose,
              ),
            ),
          ),
        ),
      ]),
  });

  const label = (id: ComponentId | null): void => {
    if (id === shown) return;
    shown = id;
    const name = id === null ? '' : content.components[id].name;
    setText(caption, name);
    caption.hidden = id === null;
    art.canvas.setAttribute('aria-label', fill(strings.diagram, { part: name }));
  };

  const art = picture(
    tools,
    'pm-brief__diagram',
    (g, width, height, time) => {
      const highlight = picked ?? partAt(parts, time);
      label(highlight);
      spacecraft.draw(g, width, height, { highlight, time });
    },
    0,
  );
  // The drawing describes itself (the lit part changes), the caption is for the eye.
  art.canvas.removeAttribute('aria-hidden');
  art.canvas.setAttribute('role', 'img');
  art.canvas.setAttribute('data-no-advance', '');
  label(parts[0] ?? null);

  // A tap on a part lights that part (at once, SFR-11); a tap beside the
  // spacecraft, or on a part that is not in this mission, goes on like the rest of the card.
  art.canvas.addEventListener('click', (event) => {
    const box = art.canvas.getBoundingClientRect();
    const hit = spacecraft.hitTest(
      event.clientX - box.left,
      event.clientY - box.top,
      box.width,
      box.height,
    );
    if (hit !== null && parts.indexOf(hit) !== -1) {
      tools.ui.playTap();
      picked = hit;
      art.paint();
      return;
    }
    tools.advance();
  });

  frame.visual.append(art.canvas, caption);
  return {
    el: frame.el,
    heading: frame.heading,
    announcement: frame.announcement,
    start: () => art.start(),
    stop: () => art.stop(),
    destroy: () => art.destroy(),
  };
}
