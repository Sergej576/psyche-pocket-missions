/**
 * Gallery stories of the UI foundation: the kit, the main menu, the compact card,
 * the error dialog and the whole app.
 */

import type { GameInput } from '@/logic/api';
import { mountApp, mountShell, type Shell } from '@/ui/app';
import { type Child, h } from '@/ui/dom';
import {
  bindHold,
  bindTap,
  button,
  card,
  chip,
  fadeScrollEdges,
  HUD_ICONS,
  ICON_NAMES,
  icon,
  iconButton,
  medal,
  meter,
  progressBar,
  segmented,
  slider,
  tabs,
  toggle,
} from '@/ui/kit';
import type { Screen } from '@/ui/screen';
import { type CompactReason, createCompactCard } from '@/ui/screens/compact-card';
import {
  applyReturningPlayer,
  createMockServices,
  type MockServices,
  mockOptionsFromUrl,
  type StoryMap,
} from '../mock-services';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** A screen made of one scrolling column, for pages that just list things. */
function pageScreen(...children: Child[]): Screen {
  const area = h('div', { class: 'pm-scroll' }, h('div', { class: 'pm-page' }, children));
  const stopFading = fadeScrollEdges(area);
  return { el: h('div', { class: 'pm-screen' }, area), destroy: stopFading };
}

function section(title: string, ...children: Child[]): HTMLElement {
  return h('section', { class: 'gal-section' }, h('h2', { class: 'pm-label' }, title), children);
}

function row(...children: Child[]): HTMLElement {
  return h('div', { class: 'gal-row' }, children);
}

/** The smallest GameInput that bindHold() and bindTap() need; it reports to `log`. */
function loggingInput(log: (line: string) => void): GameInput {
  const never = { connect: () => () => undefined, once: () => () => undefined };
  return {
    enabled: true,
    pointerDown: never,
    pointerMove: never,
    pointerUp: never,
    pointers: new Map(),
    onAction: () => () => undefined,
    isHeld: () => false,
    bindKeys: () => undefined,
    press: (action) => log(`press ${action}`),
    release: (action) => log(`release ${action}`),
    trigger: (action, value) => log(`trigger ${action} ${value ?? 1}`),
  };
}

// ---------------------------------------------------------------------------
// The kit, every component in every state
// ---------------------------------------------------------------------------

function kitPage(shell: Shell): Screen {
  const { ui } = shell;

  const typography = section(
    'Typography',
    h(
      'div',
      { class: 'gal-type' },
      h('p', { class: 'pm-hero' }, 'Hero title'),
      h('p', { class: 'pm-title' }, 'Screen title'),
      h('p', { class: 'pm-heading' }, 'Section heading'),
      h('p', { class: 'pm-label' }, 'Label · a small quiet word'),
      h('p', { class: 'pm-body' }, 'Body text: the spacecraft flies for nearly six years.'),
      h('p', { class: 'pm-secondary' }, 'Secondary text: a quieter line under the body.'),
      h('p', { class: 'pm-caption' }, 'Caption: the smallest size we use.'),
      h('p', { class: 'pm-num pm-title' }, '1,234,567 · 02:45'),
    ),
  );

  const buttons = section(
    'Buttons',
    row(
      button({ label: 'Primary', variant: 'primary' }),
      button({ label: 'Secondary' }),
      button({ label: 'Ghost', variant: 'ghost' }),
      button({ label: 'Danger', variant: 'danger' }),
    ),
    row(
      button({ label: 'Small', size: 'sm' }),
      button({ label: 'Medium', size: 'md' }),
      button({ label: 'Large', size: 'lg', variant: 'primary' }),
    ),
    row(
      button({ label: 'Play', icon: 'play', variant: 'primary' }),
      button({ label: 'Next', icon: 'chevron-right', iconPosition: 'end' }),
      button({ label: 'Restart', icon: 'rotate-ccw', variant: 'ghost' }),
    ),
    row(
      button({ label: 'Primary', variant: 'primary', disabled: true }),
      button({ label: 'Secondary', disabled: true }),
      button({ label: 'Danger', variant: 'danger', disabled: true }),
    ),
    h(
      'div',
      { class: 'gal-grid' },
      button({ label: 'Spacecraft', icon: 'satellite', iconPosition: 'top' }),
      button({ label: 'Mission log', icon: 'book-open', iconPosition: 'top' }),
      button({ label: 'Settings', icon: 'settings', iconPosition: 'top' }),
    ),
    button({ label: 'Block button', variant: 'primary', size: 'lg', block: true, icon: 'rocket' }),
    row(
      iconButton({ icon: 'pause', label: 'Pause' }),
      iconButton({ icon: 'arrow-left', label: 'Back' }),
      iconButton({ icon: 'x', label: 'Close', variant: 'ghost' }),
      iconButton({ icon: 'circle-help', label: 'Help', variant: 'ghost' }),
      iconButton({ icon: 'pause', label: 'Pause (unavailable)', disabled: true }),
    ),
  );

  const cards = section(
    'Card and chips',
    card(
      { tag: 'article' },
      h('h3', { class: 'pm-heading' }, 'Card'),
      h('p', { class: 'pm-secondary' }, 'A panel on surface1 with a hairline border.'),
    ),
    row(
      chip('Strategy'),
      chip('3–4 min', { icon: 'clock' }),
      chip('New', { tone: 'accent', icon: 'sparkles' }),
      chip('Done', { tone: 'good', icon: 'check' }),
      chip('Low', { tone: 'warn', icon: 'triangle-alert' }),
      chip('Failed', { tone: 'bad', icon: 'circle-alert' }),
      chip('Fact', { tone: 'info', icon: 'info' }),
    ),
  );

  const progress = section(
    'Progress bars',
    progressBar({ label: 'Not started', value: 0, showValue: true }).el,
    progressBar({ label: 'Under way', value: 0.42, showValue: true }).el,
    progressBar({ label: 'Complete', value: 1, showValue: true }).el,
    progressBar({ label: 'Thin', value: 0.64, weight: 'thin' }).el,
  );

  const meters = section(
    'Meters',
    h(
      'div',
      { class: 'gal-grid' },
      meter({ icon: 'power', label: 'Power', max: 100, value: 72, unit: '%' }).el,
      meter({ icon: 'xenon', label: 'Xenon', max: 1085, value: 310, unit: 'kg', level: 'low' }).el,
      meter({
        icon: 'temperature',
        label: 'Heat',
        max: 100,
        value: 9,
        unit: '%',
        level: 'critical',
      }).el,
      meter({ icon: 'data', label: 'Data', max: 64, value: 0, unit: 'GB', level: 'empty' }).el,
      meter({ icon: 'signal', label: 'Signal', max: 1, value: 0.84, decimals: 2 }).el,
      meter({ icon: 'time', label: 'Time', max: 120, value: 75, unit: 's' }).el,
      meter({ icon: 'attempts', label: 'Tries', max: 5, value: 4, display: 'pips' }).el,
      meter({ icon: 'target', label: 'Passes', max: 5, value: 1, display: 'pips', level: 'low' })
        .el,
      meter({
        icon: 'battery',
        label: 'Battery',
        max: 3,
        value: 0,
        display: 'pips',
        level: 'empty',
      }).el,
    ),
    row(
      (Object.keys(HUD_ICONS) as (keyof typeof HUD_ICONS)[]).map((name) =>
        chip(name, { icon: HUD_ICONS[name] }),
      ),
    ),
  );

  const percent = (value: number): string => `${value}%`;
  const inputs = section(
    'Slider, segmented control, switch',
    slider({
      label: 'Music volume',
      icon: 'volume-2',
      min: 0,
      max: 100,
      step: 5,
      value: 60,
      format: percent,
    }).el,
    slider({
      label: 'Brightness (at minimum)',
      icon: 'sun',
      min: 60,
      max: 140,
      step: 5,
      value: 60,
      format: percent,
    }).el,
    slider({
      label: 'Sound effects (at maximum)',
      min: 0,
      max: 100,
      step: 5,
      value: 100,
      format: percent,
    }).el,
    // 100 steps: segments are shared between steps (at most 24 are drawn).
    slider({
      label: 'Fine steps',
      min: 0,
      max: 100,
      step: 1,
      value: 37,
      format: percent,
    }).el,
    segmented({
      label: 'Graphics quality',
      value: 'auto',
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ],
    }).el,
    segmented({
      label: 'Sound',
      value: 'off',
      options: [
        { value: 'on', label: 'Sound on', icon: 'volume-2' },
        { value: 'off', label: 'Sound off', icon: 'volume-x' },
      ],
    }).el,
    toggle({ label: 'High contrast', checked: false }).el,
    toggle({ label: 'Larger text', checked: true }).el,
    toggle({
      label: 'Relaxed pace',
      hint: 'Slower action and more generous time limits.',
      checked: true,
    }).el,
  );

  const tabRow = tabs({
    label: 'Library sections',
    selected: 'spacecraft',
    tabs: [
      { id: 'spacecraft', label: 'Spacecraft', icon: 'satellite' },
      { id: 'log', label: 'Log', icon: 'book-open' },
      { id: 'about', label: 'About', icon: 'info' },
    ],
  });
  const panelNames = { spacecraft: 'Spacecraft', log: 'Mission log', about: 'About' } as const;
  const panels = (Object.keys(panelNames) as (keyof typeof panelNames)[]).map((id) => {
    const panel = h('div', null, h('p', { class: 'pm-secondary' }, `Panel: ${panelNames[id]}`));
    tabRow.attachPanel(id, panel);
    return panel;
  });
  const tabSection = section('Tabs', tabRow.el, panels);

  const medals = section(
    'Medals',
    row(medal(null), medal('bronze'), medal('silver'), medal('gold')),
    row(medal(null, 64), medal('bronze', 64), medal('silver', 64), medal('gold', 64)),
  );

  const overlays = section(
    'Dialogs, sheets and toasts',
    row(
      button({ label: 'Dialog', onPress: () => openSampleDialog(shell) }),
      button({ label: 'Sheet', onPress: () => openSampleSheet(shell) }),
      button({
        label: 'Confirm',
        variant: 'danger',
        onPress: () => {
          void askSampleQuestion(shell);
        },
      }),
    ),
    row(
      button({ label: 'Info', size: 'sm', onPress: () => ui.toasts.show(SAMPLE_TOASTS.info) }),
      button({ label: 'Good', size: 'sm', onPress: () => ui.toasts.show(SAMPLE_TOASTS.good) }),
      button({ label: 'Warn', size: 'sm', onPress: () => ui.toasts.show(SAMPLE_TOASTS.warn) }),
      button({ label: 'Bad', size: 'sm', onPress: () => ui.toasts.show(SAMPLE_TOASTS.bad) }),
      button({ label: 'Action', size: 'sm', onPress: () => ui.toasts.show(SAMPLE_TOASTS.fact) }),
    ),
  );

  const log = h('p', { class: 'pm-caption pm-num', data: { role: 'input-log' } }, 'No input yet');
  const input = loggingInput((line) => {
    log.textContent = line;
  });
  const hold = button({ label: 'Hold', icon: 'zap', silent: true });
  const tap = button({ label: 'Tap', icon: 'target', silent: true });
  const instant = button({ label: 'Tap (instant)', icon: 'zap', silent: true });
  bindHold(hold, input, 'thrust');
  bindTap(tap, input, 'fire');
  bindTap(instant, input, 'fire', { immediate: true });
  const binding = section('Game buttons (bindHold, bindTap)', row(hold, tap, instant), log);

  const icons = section(
    'Icons',
    h(
      'div',
      { class: 'gal-icons' },
      ICON_NAMES.map((name) =>
        h('div', { class: 'gal-icon' }, icon(name), h('span', { class: 'pm-caption' }, name)),
      ),
    ),
  );

  return pageScreen(
    h('h1', { class: 'pm-title' }, 'UI kit'),
    typography,
    buttons,
    cards,
    progress,
    meters,
    inputs,
    tabSection,
    medals,
    overlays,
    binding,
    icons,
  );
}

const LONG_TOAST_MS = 600000;

const SAMPLE_TOASTS = {
  info: { text: 'The spacecraft checks in with Earth once a week.', tone: 'info' },
  good: { text: 'Halfway there. The thruster is running smoothly.', tone: 'good' },
  warn: { text: 'Xenon is running low.', tone: 'warn' },
  bad: { text: 'Power is critically low.', tone: 'bad' },
  fact: {
    text: 'A running Hall thruster glows blue.',
    tone: 'info',
    action: { label: 'Read', onPress: () => undefined },
  },
} as const;

function openSampleDialog(shell: Shell): void {
  shell.ui.openDialog({
    title: 'A gentle push',
    icon: 'sparkles',
    body: 'The push of the thruster is tiny: about the weight of one AA battery resting in your hand. In space nothing slows the spacecraft down, so the speed keeps building for months.',
    actions: [{ label: 'Later' }, { label: 'Got it', variant: 'primary' }],
  });
}

function openSampleSheet(shell: Shell): void {
  shell.ui.openDialog({
    presentation: 'sheet',
    title: 'Solar arrays',
    icon: 'sun',
    body: [
      h('p', null, 'They turn sunlight into the electricity that runs everything on board.'),
      h(
        'p',
        null,
        'There are two arrays, each made of five panels in a cross shape. With the arrays open, the spacecraft is about the size of a singles tennis court.',
      ),
    ],
    actions: [{ label: 'Close', variant: 'primary' }],
  });
}

function askSampleQuestion(shell: Shell): Promise<boolean> {
  return shell.ui.confirm({
    title: 'Erase progress?',
    message: 'Your medals, best scores and the mission log will be cleared. Settings are kept.',
    confirmLabel: 'Erase',
    cancelLabel: 'Keep',
    danger: true,
    icon: 'triangle-alert',
  });
}

/** Mounts the shell with the kit page on it. */
function mountKit(root: HTMLElement, mocks: MockServices): Shell {
  const shell = mountShell(root, mocks);
  shell.show(kitPage(shell));
  return shell;
}

// ---------------------------------------------------------------------------
// Compact card
// ---------------------------------------------------------------------------

/** Shows the compact card for a reason, whatever the size of the window really is. */
function mountCompact(root: HTMLElement, mocks: MockServices, reason: CompactReason): void {
  const shell = mountShell(root, mocks);
  if (reason === 'embedded') shell.el.setAttribute('data-embedded', '');
  shell.stage.classList.add('is-compact');
  shell.layers.compact.hidden = false;
  shell.layers.compact.appendChild(createCompactCard(shell.ui, reason));
}

// ---------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------

export const stories: StoryMap = {
  /** Every kit component in every state. Use a tall window (e.g. 390 x 3400) to see it all. */
  kit: (root, mocks) => {
    mountKit(root, mocks);
  },
  'kit-dialog': (root, mocks) => openSampleDialog(mountKit(root, mocks)),
  'kit-sheet': (root, mocks) => openSampleSheet(mountKit(root, mocks)),
  'kit-confirm': (root, mocks) => {
    void askSampleQuestion(mountKit(root, mocks));
  },
  'kit-toasts': (root, mocks) => {
    const shell = mountKit(root, mocks);
    shell.ui.toasts.show({ ...SAMPLE_TOASTS.warn, duration: LONG_TOAST_MS });
    shell.ui.toasts.show({ ...SAMPLE_TOASTS.fact, duration: LONG_TOAST_MS });
    // Waits in the queue until one of the two above has gone.
    shell.ui.toasts.show({ ...SAMPLE_TOASTS.good, duration: LONG_TOAST_MS });
  },

  /** The main menu as a first-time player sees it. */
  'menu-first': (root, mocks) => {
    mountApp(root, mocks);
  },
  /** A returning player with medals, and the longest titles and taglines the content rules allow. */
  'menu-returning': (root) => {
    const mocks = createMockServices({ ...mockOptionsFromUrl(), longText: true });
    applyReturningPlayer(mocks);
    mountApp(root, mocks);
  },
  /** The browser refuses to save (as Safari does inside the portal's frame). */
  'menu-no-storage': (root) => {
    const mocks = createMockServices({ ...mockOptionsFromUrl(), persistent: false });
    applyReturningPlayer(mocks);
    mountApp(root, mocks);
  },

  'compact-embedded': (root, mocks) => mountCompact(root, mocks, 'embedded'),
  'compact-rotate': (root, mocks) => mountCompact(root, mocks, 'rotate'),
  'compact-enlarge': (root, mocks) => mountCompact(root, mocks, 'enlarge'),

  /** The dialog that appears when the game hits an unexpected error during a mission. */
  'error-dialog': (root, mocks) => {
    mountApp(root, mocks);
    mocks.state.dispatch({ type: 'START_GAME', gameId: 'laser-link' });
    mocks.state.dispatch({ type: 'BEGIN_PLAY' });
    window.dispatchEvent(new ErrorEvent('error', { message: 'Gallery: simulated failure' }));
  },
  /** The message on the main menu after the logic layer had to stop a mission. */
  notice: (root, mocks) => {
    mountApp(root, mocks);
    mocks.state.dispatch({ type: 'START_GAME', gameId: 'orbit-ops' });
    mocks.state.dispatch({
      type: 'ABORT',
      message: 'This mission could not be loaded. Please check your connection and try again.',
    });
  },

  /** The whole app with the stub screens, to click through the navigation. */
  app: (root, mocks) => {
    applyReturningPlayer(mocks);
    mountApp(root, mocks);
  },
};
