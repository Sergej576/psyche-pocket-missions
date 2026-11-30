/**
 * GRAVITY ASSIST: the playable game.
 *
 * This class connects the rule simulation (../logic/sim.ts) with everything the
 * player sees, hears and touches:
 *
 *   input      the two NUDGE buttons, the left and right halves of the canvas and
 *              the keys (Left/Right, A/D) become one "push left / push right";
 *   rules      GravityAssistSim.step() runs once per fixed step, except while the
 *              intro banner of a flyby is up (the approach waits for the player);
 *   reporting  xenon and attempts as HUD meters, progress, score, objective text,
 *              milestones, refusals and the end of the session go to the SessionApi;
 *   teaching   the rules' teaching moments are passed on one at a time (teacher.ts);
 *   feedback   sounds.ts, a few faint particles, haptics;
 *   picture    geometry.ts works out the scene, scene.ts paints it, deck.ts and
 *              overlay.ts show the real text.
 *
 * Gameplay depends only on the seed and the inputs; cosmetic randomness comes from
 * context.fxRng.
 */

import './gravity-assist.css';
import { gravityAssistContent } from '@/content/games/gravity-assist';
import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { PointerSample, Unsubscribe, Vec2, Viewport } from '@/engine/api';
import { angleDelta, clamp01, smoothstep } from '@/engine/math';
import { type EmitSpec, Particles } from '@/engine/particles';
import { Shake } from '@/engine/shake';
import type { ActionEvent, GameContext, MiniGame, RenderFrame } from '@/logic/api';
import { fill } from '@/ui/kit';
import { type Bot, createBot } from '../logic/bots';
import { CONFIG } from '../logic/config';
import {
  advanceShip,
  closestPointForAim,
  createInput,
  describeOutcome,
  type ForecastRating,
  type GravityAssistEvent,
  GravityAssistSim,
  type Input,
  kmPerHourToMph,
  kmPerSecondToMph,
  MARS_RADIUS_KM,
  type Phase,
  predictFlyby,
  type RejectReason,
  type ShipKinematics,
  STAGE_COUNT,
  type StageId,
  type StageResult,
  secondsToHandsOff,
  type TeachTopic,
  trueAimKm,
  xenonFraction,
} from '../logic/sim';
import { ACTION_LEFT, ACTION_RIGHT, ControlDeck, type ForecastView } from './deck';
import {
  formatAltitude,
  formatKm,
  formatKmh,
  formatMph,
  formatPercent,
  groupDigits,
  roundStep,
} from './format';
import { SceneGeometry } from './geometry';
import { type ResultFact, type ResultView, StageOverlay } from './overlay';
import { ScenePainter, type SceneView } from './scene';
import { GravityAssistSounds } from './sounds';
import { TopicScheduler } from './teacher';

const TEXT = gravityAssistContent.strings;

/** Seconds the intro banner of a flyby stays up (the first one longer for a first-time player). */
const BANNER_SECONDS = 2.4;
const FIRST_BANNER_SECONDS = 3.2;
/** Seconds the end of the session keeps animating before the outcome screen. */
const OUTRO_SUCCESS_SECONDS = 3;
const OUTRO_FAILURE_SECONDS = 2.2;
/** Teaching moments: at most one per this many seconds of play, dropped after waiting this long. */
const TOPIC_GAP_SECONDS = 12;
const TOPIC_MAX_WAIT_SECONDS = 30;
/** Importance of each teaching moment when several are waiting (higher goes first). */
const TOPIC_PRIORITY: Readonly<Record<TeachTopic, number>> = {
  'gravity-assist.early-nudges': 9,
  'gravity-assist.pass-behind': 8,
  'gravity-assist.navigation': 8,
  'gravity-assist.real-numbers': 8,
  'gravity-assist.what-is-it': 7,
  'gravity-assist.too-close': 6,
  'gravity-assist.no-propellant': 6,
  'gravity-assist.hands-off': 5,
  'gravity-assist.rehearsal': 4,
};
/** The content topic for each teaching moment of the rules (they share their ids). */
const TOPIC_FOR: Readonly<Record<TeachTopic, string>> = {
  'gravity-assist.early-nudges': 'gravity-assist.early-nudges',
  'gravity-assist.hands-off': 'gravity-assist.hands-off',
  'gravity-assist.what-is-it': 'gravity-assist.what-is-it',
  'gravity-assist.pass-behind': 'gravity-assist.pass-behind',
  'gravity-assist.navigation': 'gravity-assist.navigation',
  'gravity-assist.no-propellant': 'gravity-assist.no-propellant',
  'gravity-assist.too-close': 'gravity-assist.too-close',
  'gravity-assist.real-numbers': 'gravity-assist.real-numbers',
  'gravity-assist.rehearsal': 'gravity-assist.rehearsal',
};
/** A first approach without any nudge for this long earns the "nudge early" lesson anyway. */
const IDLE_HINT_SECONDS = 5;
/** How quickly the drawn spacecraft turns towards where it wants to point (per second). */
const TURN_RATE = 16;
/** Seconds of the "camera leans in" moment at closest approach: slow, and back again. */
const ZOOM_SECONDS = 1.6;
/** How much the picture leans in at its peak: just enough to be felt. */
const ZOOM_AMOUNT = 0.02;
/** Mars turns this fast on screen (radians per second of play): slow and calm. */
const MARS_SPIN_RATE = 0.05;
/** Seconds after a nudge ends before the forecast is read out to screen readers. */
const ANNOUNCE_DELAY = 0.7;
/** Least time between two forecast sounds, so sliding across the bands does not chatter. */
const FORECAST_SOUND_GAP = 0.3;
/** Seconds the ribbon must keep touching Mars before the one warning toast is given. */
const RISK_TOAST_SECONDS = 1.5;
/** Seconds the "moved ... km" line stays beside the flyby point after a nudge ends. */
const MOVED_SECONDS = 1.6;
/** Below this share of the allowance (percent: the rules' "xenon low" level) xenon is also tagged in the scene. */
const XENON_TAG_PERCENT = CONFIG.xenon.lowFraction * 100;
/** Share of the allowance below which the HUD's xenon meter turns urgent. */
const XENON_CRITICAL = 0.1;
/** Below this half-width (km) the ribbon gets no "± km" label: it hardly matters any more. */
const MIN_LABELLED_UNCERTAINTY_KM = 500;
/** Simulated seconds per play second after the rules stop: the spacecraft coasts on as fast as it swung by. */
const COAST_TIME_SCALE = CONFIG.timeScale.swingBy;

/** The phases of a flyby in order (their index keys the canvas description). */
const PHASE_ORDER: readonly Phase[] = ['approach', 'swing-by', 'result', 'done'];

/** Ratings that mean the flyby would be lost. */
function failing(rating: ForecastRating): boolean {
  return rating === 'atmosphere' || rating === 'wrong-side' || rating === 'weak-boost';
}

/** Rank of a rating, for "better" and "worse" sounds. */
function rank(rating: ForecastRating): number {
  switch (rating) {
    case 'atmosphere':
      return 0;
    case 'wrong-side':
      return 1;
    case 'weak-boost':
      return 2;
    case 'one-star':
      return 3;
    case 'two-stars':
      return 4;
    case 'three-stars':
      return 5;
  }
}

/*
 * Particles are few, small, slow and faint: they hint at what happens and never
 * light up the picture.
 */
/** A thin stream of xenon while a nudge is held (one spec, moved before every emit). */
const PLUME: EmitSpec = {
  x: 0,
  y: 0,
  count: 0.4,
  speed: [16, 30],
  angle: 0,
  spread: 0.4,
  life: [0.3, 0.6],
  size: [1.6, 0.4],
  colors: WORLD_COLORS.ion,
  drag: 1.5,
};
/** The slingshot moment: a few faint motes drift away from the closest point (no ring, no flash). */
const SPARKS: EmitSpec = {
  x: 0,
  y: 0,
  count: 7,
  speed: [20, 55],
  life: [0.6, 1.2],
  size: [1.4, 0.3],
  colors: [UI_COLORS.text1, WORLD_COLORS.ion],
  drag: 1.6,
};
/** Burning up in the atmosphere: a few embers that drift and go out. */
const FIRE: EmitSpec = {
  x: 0,
  y: 0,
  count: 12,
  speed: [12, 46],
  life: [0.6, 1.4],
  size: [2.2, 0.4],
  colors: [UI_COLORS.warn, UI_COLORS.highlight],
  drag: 1.4,
};

/** One session of Gravity Assist. */
export class GravityAssistGame implements MiniGame {
  private readonly context: GameContext;
  private readonly sim: GravityAssistSim;
  private readonly simInput: Input = createInput();
  private readonly geometry = new SceneGeometry();
  private readonly painter: ScenePainter;
  private readonly scene: SceneView;
  private readonly deck: ControlDeck;
  private readonly overlay: StageOverlay;
  private readonly sounds: GravityAssistSounds;
  private readonly teacher: TopicScheduler;
  private readonly particles: Particles;
  /** A lost flyby nudges the picture by about a pixel: felt rather than seen. */
  private readonly shake = new Shake({ maxOffset: 3, maxAngle: 0 });
  private readonly disconnectors: Unsubscribe[] = [];
  /** Fingers on the canvas: -1 holds the left half, 1 the right half. */
  private readonly pointerSides = new Map<number, -1 | 1>();
  /** How many of those fingers hold each half (kept so that no step has to walk the map). */
  private leftPointers = 0;
  private rightPointers = 0;
  private readonly originalCanvasLabel: string | null;
  private bot: Bot | null = null;

  /** Seconds of play so far (including intro banners): the clock of teaching and cosmetics. */
  private clock = 0;
  /** Seconds the intro banner stays up; 0 while it is down. */
  private bannerLeft = 0;
  /** Stage and attempt of the last banner (stage * 10 + attempt), so none is shown twice. */
  private bannerKey = 0;
  private continueRequested = false;
  private finished = false;
  private started = false;

  /** Direction of the player's push at the previous step, and how the current hold began. */
  private lastRequest = 0;
  private holdBeganLocked = false;
  private holdBeganDry = false;
  /** Seconds of approach without any nudge (for the idle hint) and whether one was given. */
  private quietSeconds = 0;
  private nudgedThisSession = false;
  private hintShown = false;
  private riskToastShown = false;
  /** Play time since which the ribbon has touched the atmosphere, or -1. */
  private riskSince = -1;
  private lastForecastSound = Number.NEGATIVE_INFINITY;
  private announceAt = -1;
  /** Forecast height (km) when the current nudge began, and until when its "moved" line shows. */
  private nudgeFromKm = 0;
  private movedUntil = -1;
  private movedKey = Number.NaN;
  /** Seconds left before the next hands-off countdown tick, or -1 when not counting. */
  private countdownNext = -1;

  // The swing-by: the true flyby (known once the engine locks) and how far round Mars it is.
  private swingBoostKmS = 0;
  private readonly swingPeri: Vec2 = { x: 0, y: -1 };
  private swingStart = 1;
  private swingEnd = 1;
  private shownSwingMph = Number.NaN;

  // After a flyby the spacecraft coasts on (only for the eye), then fades.
  private readonly coast: ShipKinematics = { x: 0, y: 0, vx: 0, vy: 0 };
  private coasting = false;
  private zoomTime = ZOOM_SECONDS;
  private marsSpin = 0;
  private lastResult: StageResult | null = null;
  /** True when the last flyby passed lower than the best height of its stage (bent too far). */
  private lastTooLow = false;

  // Values last reported to the HUD and shown in the deck, so nothing is sent twice.
  private reportedXenon = -1;
  private reportedAttempts = -1;
  private reportedProgress = -1;
  private reportedScore = -1;
  private reportedObjective = '';
  /** Phase, flyby and attempt the canvas description was written for (as one number). */
  private canvasPhase = -1;
  private readonly forecast: ForecastView = {
    stars: 0,
    main: '',
    detail: '',
    warning: '',
    warningTone: 'bad',
  };
  private forecastKey = Number.NaN;
  private uncertaintyKey = Number.NaN;
  private distanceKey = Number.NaN;
  private xenonKey = -1;
  /** The "locks in N s" note of the deck, rebuilt only when N changes. */
  private lockSeconds = -1;
  private lockNote = '';
  private readonly point: Vec2 = { x: 0, y: 0 };

  constructor(context: GameContext) {
    this.context = context;
    const { session, input, settings, audio } = context;
    this.sim = new GravityAssistSim(context.seed, { relaxed: settings.relaxedPace });
    this.painter = new ScenePainter(context.seed);
    this.particles = new Particles({ rng: context.fxRng.fork('particles'), capacity: 320 });
    this.sounds = new GravityAssistSounds(audio);
    this.teacher = new TopicScheduler({
      gapSeconds: TOPIC_GAP_SECONDS,
      maxWaitSeconds: TOPIC_MAX_WAIT_SECONDS,
      priority: TOPIC_PRIORITY,
    });
    this.scene = {
      geometry: this.geometry,
      phase: 'approach',
      time: 0,
      alpha: 0,
      thrust: 0,
      craftRotation: 0,
      rating: 'weak-boost',
      atRisk: false,
      ringPulse: 0,
      markerLines: ['', '', ''],
      markerTone: 'good',
      movedText: '',
      ghost: { x: 0, y: 0 },
      uncertaintyText: '',
      distanceText: '',
      xenonText: '',
      xenonEmpty: false,
      showRealPass: false,
      zoom: 1,
      marsSpin: 0,
      marsLight: 0,
      shipAlpha: 1,
      coverTop: Number.NaN,
      coverBottom: Number.NaN,
      highContrast: settings.highContrast,
      reducedMotion: settings.reducedMotion,
      lowQuality: settings.quality === 'low',
      particles: this.particles,
      shake: this.shake,
    };

    session.defineResources([
      {
        id: 'xenon',
        label: TEXT['meter.xenon'],
        icon: 'xenon',
        max: 100,
        initial: 100,
        unit: TEXT['unit.percent'],
        warnBelow: CONFIG.xenon.lowFraction,
        criticalBelow: XENON_CRITICAL,
      },
      {
        id: 'attempts',
        label: TEXT['meter.attempts'],
        icon: 'attempts',
        max: 3,
        initial: 3,
        display: 'pips',
        warnBelow: 0.5,
      },
    ]);

    this.deck = new ControlDeck(context.panel, input);
    this.overlay = new StageOverlay(context.overlay, this.onBannerTap);
    this.originalCanvasLabel = context.canvas.getAttribute('aria-label');

    input.bindKeys({
      [ACTION_LEFT]: ['ArrowLeft', 'KeyA'],
      [ACTION_RIGHT]: ['ArrowRight', 'KeyD'],
      continue: ['Enter', 'NumpadEnter'],
    });
    this.disconnectors.push(
      input.pointerDown.connect(this.onPointerDown),
      input.pointerUp.connect(this.onPointerUp),
      input.onAction('continue', this.onContinueAction),
      input.onAction(ACTION_LEFT, this.onNudgeAction),
      input.onAction(ACTION_RIGHT, this.onNudgeAction),
    );
    this.deck.left.addEventListener('pointerdown', this.onDeckPointerDown);
    this.deck.right.addEventListener('pointerdown', this.onDeckPointerDown);

    // The starting picture, drawn behind the briefing.
    this.geometry.layout(context.view.safe);
    this.beginStageView();
    this.updateTexts();
    this.syncDeck();
    this.deck.root.classList.toggle('is-hinting', context.firstPlay);
  }

  // =========================================================================
  // MiniGame
  // =========================================================================

  start(): void {
    if (this.started) return;
    this.started = true;
    this.sounds.start();
    this.context.audio.setMusic('pulse');
    this.showBanner(this.context.firstPlay ? FIRST_BANNER_SECONDS : BANNER_SECONDS);
  }

  update(dt: number): void {
    this.clock += dt;
    const settings = this.context.settings;
    this.scene.reducedMotion = settings.reducedMotion;
    this.scene.highContrast = settings.highContrast;
    this.scene.lowQuality = settings.quality === 'low';
    this.shake.setEnabled(!settings.reducedMotion);
    this.particles.setBudget(settings.quality === 'low' ? 0.4 : settings.reducedMotion ? 0.5 : 1);
    this.particles.update(dt);
    this.shake.update(dt);
    this.zoomTime += dt;

    if (this.finished || this.sim.state.phase === 'done') {
      this.coastOn(dt);
      return;
    }

    const request = this.readRequest();
    if (this.bannerLeft > 0) {
      this.bannerLeft -= dt;
      const playerWants = this.bot === null && (request !== 0 || this.continueRequested);
      if (this.bannerLeft > 0 && !playerWants) {
        this.syncDeck();
        return;
      }
      this.hideBanner();
    }
    this.continueRequested = false;

    // Note how a hold began, so a hold carried into a locked phase is not "refused".
    const state = this.sim.state;
    if (request !== 0 && request !== this.lastRequest) {
      this.holdBeganLocked = state.phase !== 'approach';
      this.holdBeganDry = state.xenon <= 0;
      if (state.phase === 'approach' && state.xenon > 0) this.beginMoved();
    }
    if (request === 0 && this.lastRequest !== 0) {
      this.announceAt = this.clock + ANNOUNCE_DELAY;
      if (this.movedUntil === Number.POSITIVE_INFINITY)
        this.movedUntil = this.clock + MOVED_SECONDS;
    }
    this.lastRequest = request;

    const input = this.bot !== null ? this.bot(this.sim) : this.playerInput(request);
    const events = this.sim.step(input, dt);
    for (let i = 0; i < events.length; i++) this.onEvent(events[i] as GravityAssistEvent);
    if (this.finished) return;

    if (state.phase === 'approach' || state.phase === 'swing-by') {
      this.marsSpin += dt * MARS_SPIN_RATE;
      this.geometry.update(state, true);
      this.emitPlume();
    } else {
      this.coastOn(dt);
    }
    if (state.phase === 'approach') this.trackApproach(dt);
    if (state.phase === 'swing-by') this.trackSwing();

    this.report();
    this.updateTexts();
    this.updateMoved();
    this.syncDeck();
    const topic = this.teacher.poll(this.clock);
    if (topic !== null) this.context.session.psycheEvent(topic);
    if (this.announceAt >= 0 && this.clock >= this.announceAt) {
      this.announceAt = -1;
      this.announceForecast();
    }
  }

  render(frame: RenderFrame): void {
    const scene = this.scene;
    const state = this.sim.state;
    scene.time = frame.time;
    scene.alpha = frame.alpha;
    scene.phase = state.phase;
    scene.thrust = state.phase === 'approach' ? state.ship.thrust : 0;
    scene.rating = state.estimate.rating;
    scene.atRisk = state.estimate.atmosphereRisk;
    scene.marsSpin = scene.reducedMotion || scene.lowQuality ? 0.6 : 0.6 + this.marsSpin;
    scene.zoom = this.zoomFactor();
    scene.coverTop = this.overlay.coverTop;
    scene.coverBottom = this.overlay.coverBottom;

    // The spacecraft points along its motion, and swings round to push while a nudge is held.
    const target = this.geometry.shipHeading + Math.PI / 2 + scene.thrust * (Math.PI / 2);
    if (scene.reducedMotion) scene.craftRotation = target;
    else {
      const step = 1 - Math.exp(-TURN_RATE * Math.min(frame.dt, 0.1));
      scene.craftRotation += angleDelta(scene.craftRotation, target) * step;
    }
    this.painter.draw(this.context.g, scene);
  }

  resize(view: Viewport): void {
    this.painter.resize(this.context.g, view);
    this.geometry.layout(view.safe);
    this.geometry.update(this.sim.state, false);
    this.placeOverlay(view);
  }

  onPause(): void {
    this.sounds.pause();
  }

  onResume(): void {
    this.sounds.resume();
  }

  debugAutoplay(policy: 'win' | 'lose'): void {
    this.bot = createBot(policy === 'win' ? 'expert' : 'idle', this.context.seed);
  }

  destroy(): void {
    for (const disconnect of this.disconnectors) disconnect();
    this.disconnectors.length = 0;
    this.deck.left.removeEventListener('pointerdown', this.onDeckPointerDown);
    this.deck.right.removeEventListener('pointerdown', this.onDeckPointerDown);
    this.deck.destroy();
    this.overlay.destroy();
    this.sounds.destroy();
    this.particles.clear();
    this.pointerSides.clear();
    this.leftPointers = 0;
    this.rightPointers = 0;
    const canvas = this.context.canvas;
    if (this.originalCanvasLabel === null) canvas.removeAttribute('aria-label');
    else canvas.setAttribute('aria-label', this.originalCanvasLabel);
  }

  // =========================================================================
  // Input
  // =========================================================================

  /** The push the player asks for right now: -1 left, 1 right, 0 none (both cancel out). */
  private readRequest(): number {
    const input = this.context.input;
    const left = input.isHeld(ACTION_LEFT) || this.leftPointers > 0;
    const right = input.isHeld(ACTION_RIGHT) || this.rightPointers > 0;
    this.deck.setEcho(left, right);
    return (right ? 1 : 0) - (left ? 1 : 0);
  }

  private playerInput(request: number): Input {
    this.simInput.thrustLeft = request < 0;
    this.simInput.thrustRight = request > 0;
    return this.simInput;
  }

  private readonly onPointerDown = (sample: PointerSample): void => {
    const safe = this.context.view.safe;
    const side: -1 | 1 = sample.x < safe.x + safe.width / 2 ? -1 : 1;
    if (this.pointerSides.has(sample.id)) this.forgetPointer(sample.id);
    this.pointerSides.set(sample.id, side);
    if (side < 0) this.leftPointers += 1;
    else this.rightPointers += 1;
    if (this.bannerLeft > 0) this.continueRequested = true;
    // Visible at once: the matching button shows as pressed.
    this.readRequest();
  };

  private readonly onPointerUp = (sample: PointerSample): void => {
    this.forgetPointer(sample.id);
    this.readRequest();
  };

  private forgetPointer(id: number): void {
    const side = this.pointerSides.get(id);
    if (side === undefined) return;
    this.pointerSides.delete(id);
    if (side < 0) this.leftPointers -= 1;
    else this.rightPointers -= 1;
  }

  private readonly onNudgeAction = (event: ActionEvent): void => {
    if (event.phase === 'press' && this.bannerLeft > 0) this.continueRequested = true;
    this.readRequest();
  };

  private readonly onContinueAction = (event: ActionEvent): void => {
    if (event.phase !== 'release' && this.bannerLeft > 0) this.continueRequested = true;
  };

  private readonly onBannerTap = (): void => {
    if (this.bannerLeft > 0 && this.context.input.enabled) this.continueRequested = true;
  };

  /** A tap on a nudge button that is unavailable still gets an answer: why not. */
  private readonly onDeckPointerDown = (): void => {
    const reason = this.deck.unavailableReason;
    if (reason === null || !this.context.input.enabled || this.finished) return;
    this.context.session.reject(this.refusalText(this.lockedReason()));
  };

  // =========================================================================
  // Events of the rules
  // =========================================================================

  private onEvent(event: GravityAssistEvent): void {
    const { session, haptics } = this.context;
    switch (event.type) {
      case 'stage-start':
        this.onStageStart(event.stage, event.attempt);
        break;
      case 'thrust-start':
        this.sounds.thrust(true);
        this.nudgedThisSession = true;
        if (this.deck.root.classList.contains('is-hinting'))
          this.deck.root.classList.remove('is-hinting');
        break;
      case 'thrust-stop':
        this.sounds.thrust(false);
        break;
      case 'xenon-empty':
        this.sounds.sputter();
        haptics.pulse('warning');
        session.toast(TEXT['toast.xenonEmpty'], 'warn');
        break;
      case 'forecast':
        this.onForecastChange(event.rating, event.previous);
        break;
      case 'ribbon-risk':
        // Noted here, told only if it lasts (crossing over Mars on purpose touches it briefly).
        this.riskSince = event.atmosphere ? this.clock : -1;
        break;
      case 'nav-fix':
        this.sounds.ping();
        break;
      case 'leverage':
        // The lesson in words, once: halfway through the first approach of the session.
        if (
          event.costFactor === 2 &&
          this.sim.state.stage.number === 1 &&
          this.sim.state.stage.attempt === 1
        ) {
          session.toast(TEXT['toast.halfway'], 'info');
        }
        break;
      case 'hands-off-soon':
        this.countdownNext = 0;
        break;
      case 'hands-off':
        this.onHandsOff();
        break;
      case 'closest-approach':
        this.onClosestApproach();
        break;
      case 'atmosphere-entry':
        this.onAtmosphereEntry();
        break;
      case 'stage-result':
        this.onStageResult(event.result);
        break;
      case 'session-end':
        this.onSessionEnd(event.result);
        break;
      case 'teach':
        this.teacher.offer(TOPIC_FOR[event.topic], this.clock);
        break;
      case 'rejected':
        this.onRejected(event.reason);
        break;
      case 'xenon-low':
      case 'attempt-lost':
        // Shown by the HUD meters (warnings and pips) without extra help.
        break;
    }
  }

  private onStageStart(stage: number, attempt: number): void {
    if (stage * 10 + attempt === this.bannerKey) return;
    this.beginStageView();
    this.showBanner(BANNER_SECONDS);
    this.context.audio.setMusic(stage === STAGE_COUNT ? 'wonder' : 'pulse');
  }

  /** Resets the picture for a new approach. */
  private beginStageView(): void {
    const state = this.sim.state;
    this.geometry.startStage(state);
    this.coasting = false;
    this.scene.shipAlpha = 1;
    this.scene.showRealPass = state.stage.id === 'flight-day';
    this.quietSeconds = 0;
    this.riskSince = -1;
    this.countdownNext = -1;
    this.shownSwingMph = Number.NaN;
    this.forecastKey = Number.NaN;
    // Sunlight falls on Mars from above, square to its direction of travel, so the
    // spacecraft comes in over the night side, as the real one did.
    const travel = this.geometry.travel;
    const lightX = state.stage.marsSide === 1 ? travel.y : -travel.y;
    const lightY = state.stage.marsSide === 1 ? -travel.x : travel.x;
    this.scene.marsLight = Math.atan2(lightY, lightX);
    this.scene.craftRotation = this.geometry.shipHeading + Math.PI / 2;
  }

  private showBanner(seconds: number): void {
    const stage = this.sim.state.stage;
    this.bannerKey = stage.number * 10 + stage.attempt;
    this.bannerLeft = seconds;
    let kicker = fill(TEXT['banner.flyby'], { number: stage.number, total: STAGE_COUNT });
    if (stage.attempt > 1) kicker += ` · ${fill(TEXT['banner.try'], { attempt: stage.attempt })}`;
    const title = TEXT[`stage.${stage.id}` as `stage.${StageId}`];
    this.overlay.showBanner(kicker, title, this.adviceFor(stage.id, stage.attempt), seconds);
    this.sounds.intro();
    this.setObjective(fill(TEXT['objective.ready'], { number: stage.number, total: STAGE_COUNT }));
  }

  private hideBanner(): void {
    this.bannerLeft = 0;
    this.overlay.hideBanner();
    const stage = this.sim.state.stage;
    this.setObjective(
      fill(TEXT['objective.approach'], { number: stage.number, total: STAGE_COUNT }),
    );
  }

  /** The advice line of a banner: the stage's own, or a tip from the last lost try. */
  private adviceFor(id: StageId, attempt: number): string {
    const last = this.lastResult;
    if (attempt > 1 && last !== null && !last.passed) {
      if (last.outcome === 'atmosphere') return TEXT['advice.retry.atmosphere'];
      if (last.outcome === 'wrong-side') return TEXT['advice.retry.wrong-side'];
      return TEXT[this.lastTooLow ? 'advice.retry.too-low' : 'advice.retry.too-wide'];
    }
    return TEXT[`advice.${id}` as `advice.${StageId}`];
  }

  private onForecastChange(rating: ForecastRating, previous: ForecastRating): void {
    if (this.clock - this.lastForecastSound < FORECAST_SOUND_GAP) return;
    if (rating === 'three-stars' && previous !== 'three-stars') {
      this.lastForecastSound = this.clock;
      this.sounds.better();
    } else if (failing(rating) && rank(rating) < rank(previous) && !failing(previous)) {
      this.lastForecastSound = this.clock;
      this.sounds.worse();
    }
  }

  private onHandsOff(): void {
    const state = this.sim.state;
    this.sounds.lock();
    this.context.haptics.pulse('tap');
    this.countdownNext = -1;
    // The true flyby is settled now: remember it for the speed figure that rolls up.
    const truth = predictFlyby(state);
    this.swingBoostKmS = truth.boostKmS;
    const aim = trueAimKm(state.ship, state.stage.marsSide);
    const peri = closestPointForAim(state, aim, this.point);
    const length = Math.sqrt(peri.x * peri.x + peri.y * peri.y) || 1;
    this.swingPeri.x = peri.x / length;
    this.swingPeri.y = peri.y / length;
    this.swingStart = Math.max(0.2, Math.abs(this.angleFromPeri()));
    this.swingEnd = this.swingStart;
    this.overlay.showSwing();
    this.trackSwing();
    this.setObjective(TEXT['objective.swingBy']);
  }

  private onClosestApproach(): void {
    const { reducedMotion } = this.context.settings;
    this.sounds.whoosh();
    if (!reducedMotion) this.zoomTime = 0;
    if (!reducedMotion) {
      const at = this.geometry.shipScreen(1, this.point);
      SPARKS.x = at.x;
      SPARKS.y = at.y;
      this.particles.emit(SPARKS);
    }
  }

  private onAtmosphereEntry(): void {
    this.sounds.thud();
    this.shake.add(0.55);
    const at = this.geometry.shipScreen(1, this.point);
    FIRE.x = at.x;
    FIRE.y = at.y;
    this.particles.emit(FIRE);
    this.scene.shipAlpha = 0;
  }

  private onStageResult(result: StageResult): void {
    const { session, haptics } = this.context;
    const state = this.sim.state;
    this.lastResult = result;
    // Judged against this flyby's own best height (the next attempt is drawn afresh).
    this.lastTooLow = result.altitudeKm < state.stage.bestAltitudeKm;
    this.startCoast();
    const final = result.passed && result.stage === STAGE_COUNT;
    const exhausted = !result.passed && state.attemptsLeft <= 0;
    if (result.passed) {
      this.sounds.stars(result.stars);
      if (!final) {
        haptics.pulse('success');
        session.milestone(
          fill(TEXT['milestone.passed'], { number: result.stage, stars: result.stars }),
        );
      }
    } else {
      if (result.outcome !== 'atmosphere') this.sounds.thud();
      if (!exhausted) haptics.pulse('failure');
    }
    this.overlay.showResult(this.resultView(result));
    this.setObjective(
      fill(TEXT[result.passed ? 'objective.passed' : 'objective.missed'], { number: result.stage }),
    );
  }

  private resultView(result: StageResult): ResultView {
    const state = this.sim.state;
    const closest: ResultFact = {
      icon: 'target',
      label: TEXT['result.closest'],
      value: formatAltitude(result.altitudeKm, 10),
    };
    const facts: ResultFact[] = [closest];
    let detail = formatKmh(result.boostKmh);
    let note = '';
    if (result.passed) {
      const best = formatMph(kmPerHourToMph(result.bestBoostKmh));
      detail += ` · ${fill(TEXT['result.best'], { value: best })}`;
      facts.push({
        icon: 'fuel',
        label: TEXT['result.xenonLeft'],
        value: formatPercent(result.xenonLeft),
      });
      if (result.stage === STAGE_COUNT) note = TEXT['result.real'];
    } else {
      facts.push({
        icon: 'heart',
        label: TEXT['result.attemptsLeft'],
        value: String(state.attemptsLeft),
      });
      if (result.outcome === 'atmosphere') note = TEXT['result.reason.atmosphere'];
      else if (result.outcome === 'wrong-side') note = TEXT['result.reason.wrong-side'];
      else note = TEXT[this.lastTooLow ? 'result.reason.too-low' : 'result.reason.too-wide'];
    }
    return {
      passed: result.passed,
      title: fill(TEXT[result.passed ? 'result.passed' : 'result.missed'], {
        number: result.stage,
      }),
      stars: result.stars,
      speed: formatMph(result.boostMph),
      detail,
      facts,
      note,
      // As in onStageResult: every flyby passed before the last one gets a milestone.
      milestone: result.passed && result.stage !== STAGE_COUNT,
    };
  }

  private onSessionEnd(result: 'success' | 'failure'): void {
    const { session } = this.context;
    const state = this.sim.state;
    this.finished = true;
    this.sounds.thrust(false);
    this.deck.setUnavailable(TEXT['reason.over']);
    this.deck.setPower(null, TEXT['power.locked']);
    this.report();
    const outcome = describeOutcome(state);
    const stats: { label: string; value: string }[] = [
      {
        label: TEXT['stat.flybys'],
        value: fill(TEXT['stat.flybysValue'], { passed: state.stagesPassed, total: STAGE_COUNT }),
      },
      {
        label: TEXT['stat.stars'],
        value: fill(TEXT['stat.starsValue'], {
          stars: outcome?.stars ?? 0,
          total: STAGE_COUNT * 3,
        }),
      },
    ];
    const flightDay = outcome?.flightDay ?? null;
    if (flightDay !== null) {
      stats.push({
        label: TEXT['stat.realBoost'],
        value: fill(TEXT['stat.realBoostValue'], {
          mph: formatMph(flightDay.boostMph),
          altitude: formatKm(flightDay.altitudeKm, 10),
        }),
      });
    }
    stats.push({ label: TEXT['stat.xenonSaved'], value: formatPercent(outcome?.xenonSaved ?? 0) });
    if (result === 'success') {
      stats.push({ label: TEXT['stat.attemptsLeft'], value: String(state.attemptsLeft) });
      session.complete({
        score: state.score,
        stats,
        reasonId: 'default',
        outroSeconds: OUTRO_SUCCESS_SECONDS,
      });
    } else {
      const last = this.lastResult;
      if (last !== null) stats.push({ label: TEXT['stat.lastFlyby'], value: this.failWord(last) });
      session.fail('attempts-exhausted', {
        score: state.score,
        stats,
        outroSeconds: OUTRO_FAILURE_SECONDS,
      });
    }
  }

  /** A short word for how a flyby was lost. */
  private failWord(result: StageResult): string {
    if (result.outcome === 'atmosphere') return TEXT['forecast.tooLow'];
    if (result.outcome === 'wrong-side') return TEXT['forecast.wrongSide'];
    return TEXT[this.lastTooLow ? 'forecast.tooLow' : 'forecast.weak'];
  }

  private onRejected(reason: RejectReason): void {
    // A hold carried over from a moment when it was allowed is not a new request.
    if ((reason === 'hands-off' || reason === 'stage-over') && !this.holdBeganLocked) return;
    if (reason === 'no-xenon' && !this.holdBeganDry) return;
    if (reason === 'session-over') return;
    this.context.session.reject(this.refusalText(reason));
  }

  private refusalText(reason: RejectReason): string {
    switch (reason) {
      case 'hands-off':
        return TEXT['reject.handsOff'];
      case 'no-xenon':
        return TEXT['reject.noXenon'];
      case 'stage-over':
        return TEXT['reject.stageOver'];
      case 'session-over':
        return TEXT['reject.sessionOver'];
    }
  }

  /** Why the engine cannot be used right now, as a refusal reason of the rules. */
  private lockedReason(): RejectReason {
    const phase = this.sim.state.phase;
    if (phase === 'swing-by') return 'hands-off';
    if (phase === 'result') return 'stage-over';
    if (phase === 'done') return 'session-over';
    return 'no-xenon';
  }

  // =========================================================================
  // Per-step bookkeeping
  // =========================================================================

  private trackApproach(dt: number): void {
    const state = this.sim.state;
    // A player who has not touched anything yet gets the key lesson as a nudge.
    if (!this.nudgedThisSession && !this.hintShown) {
      this.quietSeconds += dt;
      if (this.quietSeconds >= IDLE_HINT_SECONDS) {
        this.hintShown = true;
        this.teacher.offer(TOPIC_FOR['gravity-assist.early-nudges'], this.clock);
      }
    }
    // A ribbon that keeps touching Mars earns one warning per session.
    if (
      this.riskSince >= 0 &&
      !this.riskToastShown &&
      this.clock - this.riskSince >= RISK_TOAST_SECONDS
    ) {
      this.riskToastShown = true;
      this.context.session.toast(TEXT['toast.ribbonRisk'], 'warn');
    }
    // A tick for each of the last three seconds before the engine locks.
    if (this.countdownNext >= 0) {
      const left = secondsToHandsOff(state);
      if (left <= 3 - this.countdownNext && this.countdownNext < 3) {
        this.countdownNext += 1;
        this.sounds.tick();
      }
      this.scene.ringPulse = clamp01(1 - left / 3);
    } else {
      this.scene.ringPulse = 0;
    }
  }

  /** A nudge begins: remember where the flyby point is, to show how far this nudge moves it. */
  private beginMoved(): void {
    this.nudgeFromKm = this.sim.state.estimate.altitudeKm;
    this.movedUntil = Number.POSITIVE_INFINITY;
    this.movedKey = Number.NaN;
    const marker = this.geometry.marker;
    this.scene.ghost.x = marker.x;
    this.scene.ghost.y = marker.y;
  }

  /** "Moved 6,200 km" beside the flyby point while a nudge is held and briefly after. */
  private updateMoved(): void {
    const state = this.sim.state;
    if (state.phase !== 'approach' || this.clock > this.movedUntil) {
      this.scene.movedText = '';
      this.movedUntil = -1;
      return;
    }
    const moved = roundStep(Math.abs(state.estimate.altitudeKm - this.nudgeFromKm), 100);
    if (moved === this.movedKey) return;
    this.movedKey = moved;
    this.scene.movedText = fill(TEXT['scene.moved'], { value: groupDigits(moved) });
  }

  /** The speed gained so far in the swing-by: grows as Mars bends the path round. */
  private trackSwing(): void {
    const angle = this.angleFromPeri();
    if (angle > this.swingEnd) this.swingEnd = angle;
    const share = smoothstep(-this.swingStart, Math.max(this.swingStart, 0.4), angle);
    const mph = roundStep(kmPerSecondToMph(this.swingBoostKmS * share), 10);
    if (mph === this.shownSwingMph) return;
    this.shownSwingMph = mph;
    this.overlay.setSpeed(formatMph(mph, 10));
  }

  /** Angle of the spacecraft round Mars from the closest point (negative before it). */
  private angleFromPeri(): number {
    const ship = this.sim.state.ship;
    const p = this.swingPeri;
    const along = ship.x * p.x + ship.y * p.y;
    const across = Math.abs(ship.x * p.y - ship.y * p.x);
    const angle = Math.atan2(across, along);
    const inbound = ship.x * ship.vx + ship.y * ship.vy < 0;
    return inbound ? -angle : angle;
  }

  /** After the rules stopped the spacecraft, it coasts on for the eye and fades out. */
  private startCoast(): void {
    const ship = this.sim.state.ship;
    this.coast.x = ship.x;
    this.coast.y = ship.y;
    this.coast.vx = ship.vx;
    this.coast.vy = ship.vy;
    this.coasting = true;
  }

  private coastOn(dt: number): void {
    if (!this.coasting) return;
    advanceShip(this.coast, dt * COAST_TIME_SCALE, 0);
    this.geometry.coastTo(this.coast.x, this.coast.y);
    this.scene.shipAlpha = Math.max(0, this.scene.shipAlpha - dt / 1.6);
  }

  private emitPlume(): void {
    const state = this.sim.state;
    if (state.phase !== 'approach' || state.ship.thrust === 0) return;
    const heading = this.geometry.shipHeading;
    const push = state.ship.thrust;
    // The xenon streams out on the side away from the push.
    const px = -Math.sin(heading) * push;
    const py = Math.cos(heading) * push;
    const at = this.geometry.shipScreen(1, this.point);
    PLUME.x = at.x - px * 9;
    PLUME.y = at.y - py * 9;
    PLUME.angle = Math.atan2(-py, -px);
    this.particles.emit(PLUME);
  }

  private zoomFactor(): number {
    if (this.zoomTime >= ZOOM_SECONDS || this.context.settings.reducedMotion) return 1;
    return 1 + ZOOM_AMOUNT * Math.sin((Math.PI * this.zoomTime) / ZOOM_SECONDS);
  }

  /** HUD meters, progress, score: sent only when they change. */
  private report(): void {
    const { session } = this.context;
    const state = this.sim.state;
    const xenon = Math.round(xenonFraction(state) * 100);
    if (xenon !== this.reportedXenon) {
      this.reportedXenon = xenon;
      session.setResource('xenon', xenon);
    }
    if (state.attemptsLeft !== this.reportedAttempts) {
      this.reportedAttempts = state.attemptsLeft;
      session.setResource('attempts', state.attemptsLeft);
    }
    // Small steps are skipped (the HUD shows whole percent), the end values never are.
    const progressDone = state.progress === 1 || state.phase === 'done';
    if (
      Math.abs(state.progress - this.reportedProgress) >= 0.001 ||
      (progressDone && state.progress !== this.reportedProgress)
    ) {
      this.reportedProgress = state.progress;
      session.setProgress(state.progress);
    }
    if (state.score !== this.reportedScore) {
      this.reportedScore = state.score;
      session.setScore(state.score);
    }
  }

  private setObjective(text: string): void {
    if (text === this.reportedObjective) return;
    this.reportedObjective = text;
    this.context.session.setObjective(text);
  }

  // =========================================================================
  // Text on the canvas, in the deck and for screen readers
  // =========================================================================

  /** Rebuilds the forecast texts when a shown (rounded) value changes. */
  private updateTexts(): void {
    const state = this.sim.state;
    const estimate = state.estimate;
    const scene = this.scene;

    const mph = roundStep(estimate.boostMph, 10);
    const altitude = roundStep(estimate.altitudeKm, 10);
    const key =
      mph * 1e7 + altitude * 10 + rank(estimate.rating) + (estimate.atmosphereRisk ? 0.5 : 0);
    if (key !== this.forecastKey) {
      this.forecastKey = key;
      const boost = formatMph(estimate.boostMph, 10);
      const height = formatAltitude(estimate.altitudeKm, 10);
      const impact = estimate.periapsisKm < MARS_RADIUS_KM;
      const lines = scene.markerLines;
      const forecast = this.forecast;
      forecast.main = boost;
      forecast.detail = height;
      forecast.warning = '';
      forecast.warningTone = 'bad';
      forecast.stars = estimate.stars;
      scene.markerTone = 'good';
      lines[0] = boost;
      // The km/h figure waits for the result card: the read-out keeps to two lines.
      lines[1] = '';
      lines[2] = height;
      if (estimate.rating === 'atmosphere') {
        const word = TEXT[impact ? 'forecast.impact' : 'forecast.tooLow'];
        forecast.warning = word;
        forecast.stars = -1;
        forecast.detail = impact ? '' : height;
        forecast.main = impact ? '' : boost;
        scene.markerTone = 'bad';
        lines[0] = word;
        lines[1] = impact ? '' : boost;
        lines[2] = impact ? '' : height;
      } else if (estimate.rating === 'wrong-side') {
        forecast.warning = TEXT['forecast.wrongSide'];
        forecast.stars = -1;
        scene.markerTone = 'bad';
        lines[0] = TEXT['forecast.wrongSide'];
        lines[1] = boost;
        lines[2] = height;
      } else if (estimate.rating === 'weak-boost') {
        forecast.warning =
          TEXT[altitude < state.stage.bestAltitudeKm ? 'forecast.tooLow' : 'forecast.weak'];
        forecast.warningTone = 'warn';
        forecast.stars = -1;
        scene.markerTone = 'warn';
        lines[0] = forecast.warning;
        lines[1] = boost;
        lines[2] = height;
      } else if (estimate.atmosphereRisk) {
        forecast.warning = TEXT['forecast.ribbonRisk'];
        forecast.warningTone = 'warn';
      }
    }

    const halfWidth = roundStep(estimate.halfWidthKm, 50);
    if (halfWidth !== this.uncertaintyKey) {
      this.uncertaintyKey = halfWidth;
      // Only worth a label while the uncertainty is still large enough to matter.
      scene.uncertaintyText =
        halfWidth >= MIN_LABELLED_UNCERTAINTY_KM
          ? fill(TEXT['format.plusMinus'], { value: groupDigits(halfWidth) })
          : '';
    }
    // The xenon tag under the spacecraft, from the moment the allowance runs low.
    const xenon = Math.round(xenonFraction(state) * 100);
    const xenonKey = state.phase === 'approach' && xenon < XENON_TAG_PERCENT ? xenon : -1;
    if (xenonKey !== this.xenonKey) {
      this.xenonKey = xenonKey;
      scene.xenonEmpty = xenonKey === 0;
      if (xenonKey < 0) scene.xenonText = '';
      else if (xenonKey === 0) scene.xenonText = TEXT['scene.xenonEmpty'];
      else scene.xenonText = fill(TEXT['scene.xenonLow'], { percent: xenonKey });
    }
    const distance = roundStep(state.ship.distanceKm, 1000);
    if (distance !== this.distanceKey) {
      this.distanceKey = distance;
      scene.distanceText = fill(TEXT['format.toMars'], { value: groupDigits(distance) });
    }

    // The canvas tells screen readers what it shows, once per phase.
    const phaseKey =
      PHASE_ORDER.indexOf(state.phase) * 100 + state.stage.number * 10 + state.stage.attempt;
    if (phaseKey !== this.canvasPhase) {
      this.canvasPhase = phaseKey;
      this.context.canvas.setAttribute('aria-label', this.canvasLabel());
    }
  }

  private canvasLabel(): string {
    const state = this.sim.state;
    const values = { number: state.stage.number, total: STAGE_COUNT };
    if (state.phase === 'swing-by') return TEXT['aria.swingBy'];
    if (state.phase === 'result' || state.phase === 'done') {
      const last = this.lastResult;
      const result =
        last === null ? '' : last.passed ? TEXT['objective.passed'] : TEXT['objective.missed'];
      return fill(TEXT['aria.result'], {
        number: state.stage.number,
        result: fill(result, values),
      });
    }
    return fill(TEXT['aria.approach'], values);
  }

  /** Reads the forecast out to screen readers (after a nudge ends). */
  private announceForecast(): void {
    const forecast = this.forecast;
    const rating =
      forecast.stars >= 0
        ? fill(TEXT['forecast.stars'], { count: forecast.stars })
        : forecast.warning;
    this.overlay.announce(
      fill(TEXT['aria.forecast'], {
        rating,
        boost: forecast.main,
        altitude: formatKm(this.sim.state.estimate.altitudeKm, 10),
      }),
    );
  }

  /** The deck: nudge power, lock state and forecast. */
  private syncDeck(): void {
    const state = this.sim.state;
    const deck = this.deck;
    if (this.finished || state.phase === 'done') {
      deck.setUnavailable(TEXT['reason.over']);
      deck.setPower(null, TEXT['power.locked']);
    } else if (this.bannerLeft > 0 && state.phase === 'approach') {
      deck.setUnavailable(null);
      deck.setPower(1, TEXT['power.waiting']);
    } else if (state.phase === 'approach') {
      deck.setUnavailable(state.xenon > 0 ? null : TEXT['reason.noXenon']);
      const share = state.stage.startToGoKm > 0 ? state.ship.toGoKm / state.stage.startToGoKm : 0;
      const seconds = Math.ceil(secondsToHandsOff(state));
      if (seconds !== this.lockSeconds) {
        this.lockSeconds = seconds;
        this.lockNote = fill(TEXT['power.locksIn'], { seconds });
      }
      deck.setPower(clamp01(share), this.lockNote);
    } else {
      deck.setUnavailable(TEXT[state.phase === 'swing-by' ? 'reason.handsOff' : 'reason.between']);
      deck.setPower(null, TEXT['power.locked']);
    }
    deck.setForecast(this.forecast);
  }

  /**
   * Positions the overlay: the intro banner and the swing-by card between Mars and
   * the start of the approach, the result card over Mars (by then the spacecraft
   * has left it), clear of the toasts that dock above the deck.
   */
  private placeOverlay(view: Viewport): void {
    const projection = this.geometry.projection;
    const start = projection.cy + projection.radius(200_000);
    const top = projection.cy + this.geometry.marsRadius;
    const center = Math.min((top + start) / 2 + 12, view.safe.y + view.safe.height - 120);
    const bottom = view.height - (view.safe.y + view.safe.height);
    this.overlay.place(center, projection.cy, view.safe.y, bottom);
  }
}
