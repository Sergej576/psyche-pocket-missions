/**
 * Gallery stories of the session screens: the HUD, the Psyche Info Panel, the
 * briefing, the pause menu, the outcome screen and the frame-rate readout.
 *
 * Every story mounts the whole app on the mock services, with a session of its
 * own that the story can script (meters, objective, score, clock, milestones,
 * toasts, topics) and a painted stand-in for the game picture, and then walks
 * the fake state machine to the state it wants to show.
 *
 *   ?story=session-hud-four&contrast=high&text=large
 */

import { createSpaceBackdrop, drawPsyche, drawSpacecraft } from '@/content/art';
import type { GameId } from '@/content/model';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { AppContent } from '@/content/ui';
import type { ReadonlySignal } from '@/engine/api';
import { TAU } from '@/engine/math';
import { Signal } from '@/engine/signal';
import type {
  AppServices,
  GameSurface,
  Illustration,
  Insets,
  ResourceDef,
  ResourceLevel,
  ResourceState,
  SessionControllerApi,
  SessionOutcome,
  SessionStatus,
  SessionView,
  ToastTone,
} from '@/logic/api';
import { mountApp } from '@/ui/app';
import {
  createMockServices,
  type MockServices,
  mockOptionsFromUrl,
  type StoryMap,
} from '../mock-services';

// ---------------------------------------------------------------------------
// A session the story can script
// ---------------------------------------------------------------------------

/** A SessionView whose values and signals a story sets by hand. */
class ScriptedView implements SessionView {
  readonly resourcesDefined = new Signal<readonly ResourceState[]>();
  readonly resourceChanged = new Signal<ResourceState>();
  readonly warning = new Signal<{ resource: ResourceState; level: 'low' | 'critical' }>();
  readonly progressChanged = new Signal<number>();
  readonly scoreChanged = new Signal<number>();
  readonly objectiveChanged = new Signal<string>();
  readonly clock = new Signal<number>();
  readonly milestoneReached = new Signal<string>();
  readonly toastRequested = new Signal<{ text: string; tone: ToastTone }>();
  readonly topicRaised = new Signal<{ topicId: string; blocking: boolean }>();
  readonly actionRejected = new Signal<string | undefined>();

  resources: readonly ResourceState[] = [];
  progress = 0;
  score = 0;
  elapsed = 0;
  objective = '';
  ended = false;

  constructor(
    readonly gameId: GameId,
    readonly seed = 2026,
  ) {}

  define(defs: readonly ResourceDef[]): void {
    this.resources = defs.map((def) => stateOf(def, def.initial));
    this.resourcesDefined.emit(this.resources);
  }

  set(id: string, value: number): void {
    const index = this.resources.findIndex((resource) => resource.def.id === id);
    const previous = this.resources[index];
    if (previous === undefined) return;
    const next = stateOf(previous.def, value);
    const list = this.resources.slice();
    list[index] = next;
    this.resources = list;
    this.resourceChanged.emit(next);
    if (next.level !== previous.level && (next.level === 'low' || next.level === 'critical')) {
      this.warning.emit({ resource: next, level: next.level });
    }
  }

  setProgress(fraction: number): void {
    this.progress = fraction;
    this.progressChanged.emit(fraction);
  }

  setScore(score: number): void {
    this.score = score;
    this.scoreChanged.emit(score);
  }

  setElapsed(seconds: number): void {
    this.elapsed = seconds;
    this.clock.emit(seconds);
  }

  setObjective(text: string): void {
    this.objective = text;
    this.objectiveChanged.emit(text);
  }
}

function levelOf(def: ResourceDef, value: number): ResourceLevel {
  if (value <= 0) return 'empty';
  const fraction = value / def.max;
  if (def.criticalBelow !== undefined && fraction < def.criticalBelow) return 'critical';
  if (def.warnBelow !== undefined && fraction < def.warnBelow) return 'low';
  return 'ok';
}

function stateOf(def: ResourceDef, value: number): ResourceState {
  const clamped = Math.min(def.max, Math.max(0, value));
  return { def, value: clamped, level: levelOf(def, clamped) };
}

/** The session controller as the screens see it, with handles for the story. */
interface ScriptedSessions extends SessionControllerApi {
  setStatus(status: SessionStatus): void;
  /** How many holds the info panel has asked for and not released yet. */
  readonly holds: number;
  readonly surface: GameSurface | null;
  readonly insets: Readonly<Insets>;
}

function createScriptedSessions(view: ScriptedView): ScriptedSessions {
  const statusChanged = new Signal<SessionStatus>();
  const currentChanged: ReadonlySignal<SessionView | null> = new Signal<SessionView | null>();
  let status: SessionStatus = 'ready';
  let holds = 0;
  let surface: GameSurface | null = null;
  let insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    attachSurface(next) {
      surface = next;
    },
    setInsets(next) {
      insets = { ...next };
    },
    get status() {
      return status;
    },
    statusChanged,
    current: view,
    currentChanged,
    illustrations: STEP_ART,
    holdForModal(held) {
      holds = Math.max(0, holds + (held ? 1 : -1));
    },
    stats: { fps: 60, averageFps: 58.7, worstFrameMs: 22 },
    setStatus(next) {
      status = next;
      statusChanged.emit(next);
    },
    get holds() {
      return holds;
    },
    get surface() {
      return surface;
    },
    get insets() {
      return insets;
    },
  };
}

// ---------------------------------------------------------------------------
// Pictures: the how-to-play loops and a stand-in for the game
// ---------------------------------------------------------------------------

const craftPose = { x: 0, y: 0, scale: 1, rotation: 0 };

/** Small looping pictures for every `art` key the mock content uses. */
const loop: Illustration = (g, width, height, time) => {
  g.fillStyle = UI_COLORS.space1;
  g.fillRect(0, 0, width, height);
  drawPsyche(g, width * 0.72, height * 0.5, Math.min(width, height) * 0.24, { spin: time * 0.4 });
  craftPose.x = width * 0.28 + Math.sin(time * 1.2) * 10;
  craftPose.y = height * 0.5;
  craftPose.scale = Math.min(width, height) / 70;
  craftPose.rotation = TAU / 4;
  drawSpacecraft(g, craftPose, { thrust: (Math.sin(time * 2) + 1) / 2, time });
};
const STEP_ART: Readonly<Record<string, Illustration>> = {
  sunlight: loop,
  thrust: loop,
  heat: loop,
  aim: loop,
  flyby: loop,
  lead: loop,
  steady: loop,
  orbits: loop,
  instruments: loop,
  light: loop,
};

const backdrop = createSpaceBackdrop({ seed: 7, tint: 'violet' });

/** Paints a still game scene into the game canvas once it has a size. */
function paintScene(root: HTMLElement): void {
  const canvas = root.querySelector<HTMLCanvasElement>('.pm-game__canvas');
  const g = canvas?.getContext('2d');
  if (!canvas || !g) return;
  const draw = (): void => {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width === 0 || height === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    backdrop.draw(g, width, height, 0, 0, 0);
    drawPsyche(g, width * 0.62, height * 0.52, Math.min(width, height) * 0.2, { spin: 1.2 });
    g.strokeStyle = WORLD_COLORS.boom;
    g.globalAlpha = 0.45;
    g.setLineDash([4, 6]);
    g.beginPath();
    g.ellipse(width * 0.62, height * 0.52, width * 0.38, height * 0.14, -0.2, 0, TAU);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
    craftPose.x = width * 0.3;
    craftPose.y = height * 0.6;
    craftPose.scale = Math.min(width, height) / 40;
    craftPose.rotation = 0.6;
    drawSpacecraft(g, craftPose, { thrust: 0.6, time: 1 });
  };
  window.requestAnimationFrame(draw);
  window.addEventListener('resize', () => window.requestAnimationFrame(draw));
}

// ---------------------------------------------------------------------------
// Meters
// ---------------------------------------------------------------------------

const XENON: ResourceDef = {
  id: 'xenon',
  label: 'Xenon',
  icon: 'xenon',
  max: 1085,
  initial: 1085,
  unit: 'kg',
  warnBelow: 0.3,
  criticalBelow: 0.12,
};
const BATTERY: ResourceDef = {
  id: 'battery',
  label: 'Battery',
  icon: 'battery',
  max: 100,
  initial: 100,
  unit: '%',
  warnBelow: 0.35,
  criticalBelow: 0.15,
};
const WARMTH: ResourceDef = {
  id: 'warmth',
  label: 'Warmth',
  icon: 'temperature',
  max: 100,
  initial: 100,
  unit: '%',
  warnBelow: 0.3,
  criticalBelow: 0.15,
};
const NAV_FIX: ResourceDef = {
  id: 'nav',
  label: 'Nav fix',
  icon: 'signal',
  max: 100,
  initial: 100,
  unit: '%',
  warnBelow: 0.3,
};
const PASSES: ResourceDef = {
  id: 'passes',
  label: 'Passes left',
  icon: 'attempts',
  max: 5,
  initial: 5,
  display: 'pips',
  warnBelow: 0.4,
};

// ---------------------------------------------------------------------------
// Setting the scene
// ---------------------------------------------------------------------------

interface SceneOptions {
  gameId?: GameId;
  meters?: readonly ResourceDef[];
  /** Values to set after the meters are defined, by meter id. */
  values?: Readonly<Record<string, number>>;
  objective?: string;
  progress?: number;
  score?: number;
  elapsed?: number;
  /** Mock options (settings, storage) on top of the flags in the address. */
  services?: Parameters<typeof createMockServices>[0];
  /** The player has finished this game's briefing before. */
  returning?: boolean;
  /** Status of the session when the story starts. Default 'ready'. */
  status?: SessionStatus;
  /** Pretend to be inside the game portal's frame. */
  embedded?: boolean;
}

interface Scene {
  readonly mocks: MockServices;
  readonly services: AppServices<AppContent>;
  readonly view: ScriptedView;
  readonly sessions: ScriptedSessions;
  readonly root: HTMLElement;
}

/** Mounts the app with a scripted session and opens the briefing of the game. */
function setScene(root: HTMLElement, given: MockServices, options: SceneOptions = {}): Scene {
  const mocks =
    options.services === undefined
      ? given
      : createMockServices({
          ...mockOptionsFromUrl(),
          ...options.services,
          settings: { ...mockOptionsFromUrl().settings, ...options.services.settings },
        });
  const gameId = options.gameId ?? 'cruise-control';
  const view = new ScriptedView(gameId);
  view.define(options.meters ?? []);
  for (const [id, value] of Object.entries(options.values ?? {})) view.set(id, value);
  view.objective = options.objective ?? '';
  view.progress = options.progress ?? 0.42;
  view.score = options.score ?? 0;
  view.elapsed = options.elapsed ?? 95;
  const sessions = createScriptedSessions(view);
  if (options.status !== undefined) sessions.setStatus(options.status);
  if (options.returning) {
    mocks.mock.setRecord(gameId, { briefingSeen: true, plays: 3 });
  }
  const services: AppServices<AppContent> = { ...mocks, sessions };
  mountApp(root, services);
  if (options.embedded) root.querySelector('.pm-app')?.setAttribute('data-embedded', '');
  services.state.dispatch({ type: 'START_GAME', gameId });
  paintScene(root);
  return { mocks, services, view, sessions, root };
}

/** Goes on from the briefing into play. */
function play(scene: Scene): Scene {
  scene.services.state.dispatch({ type: 'BEGIN_PLAY' });
  return scene;
}

/** Presses a button of the game screen by its data-action. */
function press(scene: Scene, action: string, times = 1): void {
  for (let i = 0; i < times; i++) {
    // The briefing keeps all its cards in the page: "More" is the one on the card on screen.
    const scope = action === 'more' ? '.pm-brief__card.is-current ' : '';
    scene.root.querySelector<HTMLButtonElement>(`${scope}[data-action="${action}"]`)?.click();
  }
}

// ---------------------------------------------------------------------------
// Outcomes
// ---------------------------------------------------------------------------

function outcome(gameId: GameId, overrides: Partial<SessionOutcome>): SessionOutcome {
  return {
    gameId,
    result: 'success',
    reasonId: 'default',
    elapsedSeconds: 187,
    progress: 1,
    score: 940,
    medal: 'silver',
    stats: [
      { label: 'Xenon left', value: '212 kg' },
      { label: 'Lowest battery', value: '18%' },
    ],
    topics: ['cruise-control.sunlight', 'cruise-control.gentle-push', 'core.metal-rich'],
    newBest: false,
    previousBest: 720,
    seed: 4,
    ...overrides,
  };
}

function showOutcome(root: HTMLElement, mocks: MockServices, result: SessionOutcome): Scene {
  const scene = play(setScene(root, mocks, { gameId: result.gameId, returning: true }));
  scene.services.state.dispatch({ type: 'SESSION_ENDED', outcome: result });
  return scene;
}

// ---------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------

export const stories: StoryMap = {
  // --- HUD ---------------------------------------------------------------------

  /** A game without meters: the HUD is the top bar alone. */
  'session-hud-none': (root, mocks) => {
    play(setScene(root, mocks, { gameId: 'gravity-assist', progress: 0.18, elapsed: 42 }));
  },
  /** Two meters: a bar running low and pips. */
  'session-hud-two': (root, mocks) => {
    play(
      setScene(root, mocks, {
        gameId: 'laser-link',
        meters: [XENON, PASSES],
        values: { xenon: 280, passes: 3 },
        score: 340,
        elapsed: 61,
      }),
    );
  },
  /** Four meters in every state (ok, low, critical, empty), a long objective and a score. */
  'session-hud-four': (root, mocks) => {
    play(
      setScene(root, mocks, {
        meters: [BATTERY, XENON, WARMTH, NAV_FIX],
        values: { battery: 82, xenon: 250, warmth: 9, nav: 0 },
        objective: 'Reach asteroid Psyche before the solar conjunction ends',
        progress: 0.64,
        score: 12480,
        elapsed: 754,
      }),
    );
  },
  /** A milestone banner under the meters. */
  'session-hud-milestone': (root, mocks) => {
    const scene = play(
      setScene(root, mocks, { meters: [BATTERY, XENON, WARMTH], score: 1200, progress: 0.5 }),
    );
    // The banner leaves after 1.6 s: it is raised once the page is ready for its picture.
    const raise = (): void => scene.view.milestoneReached.emit('Halfway to asteroid Psyche');
    document.fonts.ready.then(raise, raise);
  },
  /** Game toasts: info and good. */
  'session-toasts-info': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON], score: 300 }));
    scene.view.toastRequested.emit({ text: 'Earth is in view of the antenna.', tone: 'info' });
    scene.view.toastRequested.emit({ text: 'Check-in complete. Navigation fixed.', tone: 'good' });
  },
  /** Game toasts: warn and bad (a refused action shows as warn). */
  'session-toasts-warn': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON], score: 300 }));
    scene.view.toastRequested.emit({ text: 'A solar storm is on its way.', tone: 'bad' });
    scene.view.actionRejected.emit('The engine is locked while in safe mode.');
  },
  /** A "New log entry" toast from a non-blocking topic. */
  'session-info-toast': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON, WARMTH], score: 520 }));
    scene.view.topicRaised.emit({ topicId: 'cruise-control.gentle-push', blocking: false });
  },
  /** The Psyche Info Panel, opened by a blocking topic: a drawing of the part and one line. */
  'session-info-panel': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON, WARMTH], score: 520 }));
    scene.view.topicRaised.emit({ topicId: 'cruise-control.sunlight', blocking: true });
  },
  /** The Psyche Info Panel with "More" and "Sources" open. */
  'session-info-panel-open': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON, WARMTH], score: 520 }));
    scene.view.topicRaised.emit({ topicId: 'cruise-control.sunlight', blocking: true });
    for (const toggle of Array.from(document.querySelectorAll<HTMLElement>('.pm-info__toggle'))) {
      toggle.click();
    }
  },
  /** The HUD inside the game portal's frame: the top-right 60 px stay free. */
  'session-embedded': (root, mocks) => {
    play(
      setScene(root, mocks, {
        meters: [BATTERY, XENON, WARMTH],
        values: { xenon: 300 },
        objective: 'Reach asteroid Psyche on time',
        score: 2480,
        elapsed: 312,
        embedded: true,
      }),
    );
  },
  /** The pause menu inside the game portal's frame. */
  'session-embedded-pause': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON], embedded: true }));
    scene.services.state.dispatch({ type: 'PAUSE' });
  },
  /** The frame-rate readout (Settings, "Show frame rate"). */
  'session-fps': (root, mocks) => {
    play(
      setScene(root, mocks, {
        meters: [BATTERY, XENON],
        services: { settings: { showFps: true } },
      }),
    );
  },

  // --- Briefing ----------------------------------------------------------------

  /** The first card: phase, title and goal. */
  'session-briefing-first': (root, mocks) => {
    setScene(root, mocks, {});
  },
  /** A how-to-play card with its looping picture. */
  'session-briefing-first-howto': (root, mocks) => {
    press(setScene(root, mocks, {}), 'next');
  },
  /** The last card: the spacecraft with this mission's parts, and "Start mission". */
  'session-briefing-first-hardware': (root, mocks) => {
    press(setScene(root, mocks, {}), 'next', 4);
  },
  /** The longer explanation behind "More" on the first card (story and reality check). */
  'session-briefing-more': (root, mocks) => {
    press(setScene(root, mocks, { gameId: 'orbit-ops' }), 'more');
  },
  /** The explanation behind a how-to-play card: the step in full and the controls. */
  'session-briefing-more-howto': (root, mocks) => {
    const scene = setScene(root, mocks, { gameId: 'orbit-ops' });
    press(scene, 'next');
    press(scene, 'more');
  },
  /** The explanation behind the hardware card: each part and what it is for. */
  'session-briefing-more-hardware': (root, mocks) => {
    const scene = setScene(root, mocks, { gameId: 'orbit-ops' });
    press(scene, 'next', 4);
    press(scene, 'more');
  },
  /** A returning player gets the same deck (and will usually Skip). */
  'session-briefing-returning': (root, mocks) => {
    setScene(root, mocks, { returning: true });
  },
  /** Opened from the pause menu: "Done" at the top right, no "Start mission". */
  'session-briefing-review': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON], returning: true }));
    scene.services.state.dispatch({ type: 'PAUSE' });
    scene.services.state.dispatch({ type: 'OPEN_INSTRUCTIONS' });
  },
  /** The game is still loading: "Start mission" waits and a small notice appears. */
  'session-briefing-loading': (root, mocks) => {
    press(setScene(root, mocks, { returning: true, status: 'loading' }), 'next', 4);
  },
  /** Inside the portal's frame: "Skip" keeps clear of the frame's corner button. */
  'session-briefing-embedded': (root, mocks) => {
    setScene(root, mocks, { embedded: true });
  },

  // --- Pause menu --------------------------------------------------------------

  'session-pause': (root, mocks) => {
    const scene = play(
      setScene(root, mocks, {
        meters: [BATTERY, XENON, WARMTH],
        objective: 'Reach asteroid Psyche on time',
        progress: 0.37,
        elapsed: 263,
      }),
    );
    scene.services.state.dispatch({ type: 'PAUSE' });
  },
  /** Restart asks "Really restart? Yes / No" in its own place. */
  'session-pause-confirm': (root, mocks) => {
    const scene = play(setScene(root, mocks, { meters: [BATTERY, XENON, WARMTH] }));
    scene.services.state.dispatch({ type: 'PAUSE' });
    // The pause menu opens once the PAUSE event has been handled.
    window.setTimeout(() => press(scene, 'restart'), 0);
  },

  // --- Outcome -----------------------------------------------------------------

  'session-outcome-gold': (root, mocks) => {
    showOutcome(
      root,
      mocks,
      outcome('cruise-control', { medal: 'gold', score: 1340, newBest: true }),
    );
  },
  'session-outcome-silver': (root, mocks) => {
    showOutcome(root, mocks, outcome('cruise-control', {}));
  },
  'session-outcome-bronze': (root, mocks) => {
    showOutcome(
      root,
      mocks,
      outcome('laser-link', {
        medal: 'bronze',
        score: 310,
        newBest: true,
        previousBest: null,
        topics: ['laser-link.first-light'],
      }),
    );
  },
  /** A success below the bronze score: no medal, the score for bronze, and the tip. */
  'session-outcome-no-medal': (root, mocks) => {
    showOutcome(root, mocks, outcome('orbit-ops', { medal: null, score: 380, topics: [] }));
  },
  /** A failure: "Mission failed", the reason's own text and tip, no medal. */
  'session-outcome-failure': (root, mocks) => {
    showOutcome(
      root,
      mocks,
      outcome('cruise-control', {
        result: 'failure',
        reasonId: 'xenon-empty',
        medal: null,
        score: 410,
        progress: 0.64,
        newBest: false,
      }),
    );
  },
  /** Five stat lines, long values and many log entries, with "More" open. */
  'session-outcome-long': (root, mocks) => {
    const scene = showOutcome(
      root,
      mocks,
      outcome('orbit-ops', {
        medal: 'gold',
        score: 1820,
        newBest: true,
        stats: [
          { label: 'Your order of orbits', value: 'A, B, C, D, B' },
          { label: 'Real mission', value: 'A, B, D, C, B' },
          { label: 'Lowest goal', value: 'Maps 100%' },
          { label: 'Xenon left', value: '3 of 8' },
          { label: 'Answer in this game', value: 'Metal that never melted' },
        ],
        topics: [
          'orbit-ops.order',
          'orbit-ops.low-orbit',
          'core.metal-rich',
          'core.where',
          'core.day',
          'core.science-not-mining',
        ],
      }),
    );
    press(scene, 'report');
  },
};
