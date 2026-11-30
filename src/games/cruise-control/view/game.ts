/**
 * CRUISE CONTROL - the game: rules, picture, controls and sound joined together.
 *
 * Every fixed step (update):
 *   1. turn what the player pressed since the last step into the rules' Input
 *      (levels the player did not touch are sent back unchanged: holdInput);
 *   2. let the rules advance (sim.step) and react to each event they report:
 *      sounds, effects, notices, refused actions, teaching moments, the end;
 *   3. report the HUD values (meters, progress, score, objective).
 * Every frame (render): animate and draw the canvas picture, then bring the
 * control deck and the text overlay up to date (they touch the page only when a
 * shown value changes).
 *
 * The rules live in ../logic and decide everything; this file decides nothing
 * about the outcome. Its only randomness is cosmetic (context.fxRng).
 */

import { UI_COLORS, WORLD_COLORS } from '@/content/theme';
import type { MusicTrack, PointerSample, Unsubscribe, Viewport } from '@/engine/api';
import { rgba } from '@/engine/color';
import type { ActionEvent, GameContext, MiniGame, RenderFrame } from '@/logic/api';
import { type Bot, createBot } from '../logic/bots';
import { CONFIG } from '../logic/config';
import {
  bestCaseArrivalMonth,
  CruiseControlSim,
  type CruiseEvent,
  type CruiseInput,
  type CruiseState,
  createInput,
  describeOutcome,
  holdInput,
  type LoadBreakdown,
  loadBreakdown,
  MAX_HEATERS,
  MAX_THROTTLE,
  maxThrottleWithinBudget,
  type ScoreBreakdown,
  scoreBreakdown,
} from '../logic/sim';
import './cruise-control.css';
import { ACTIONS, Deck, type DeckDensity } from './deck';
import { Overlay } from './overlay';
import { Scene, type SceneLook } from './scene';
import { CruiseSounds } from './sounds';
import {
  canvasLabel,
  chanceName,
  chancePercent,
  ETA_KINDS,
  type Eta,
  etaFor,
  etaText,
  type ObjectiveKey,
  objectiveFor,
  openChanceIndex,
  partText,
  statLines,
} from './status';
import { SUNLIGHT_MARGIN_KW, TEACH_PLAN, TopicScheduler } from './teaching';
import { dateLabel, STRINGS, say } from './text';

/** Keys of the keyboard, by action. */
const KEYS: Readonly<Record<string, readonly string[]>> = {
  [ACTIONS.throttleUp]: ['ArrowUp', 'Equal', 'NumpadAdd'],
  [ACTIONS.throttleDown]: ['ArrowDown', 'Minus', 'NumpadSubtract'],
  [ACTIONS.heaters]: ['KeyH'],
  [ACTIONS.science]: ['KeyS'],
  [ACTIONS.checkIn]: ['KeyC'],
  [ACTIONS.backupLine]: ['KeyB'],
};

/** Steps between two arrival forecasts (a forecast takes a few hundred small steps). */
const FORECAST_EVERY_STEPS = 15;
/** Text scale above which the deck is told that the large-text setting is on. */
const LARGE_TEXT_FROM = 1.05;
/** Seconds of play the "captured" note stays up, and of frame time a tapped part's label. */
const CAPTURED_SECONDS = 2.6;
const LABEL_SECONDS = 2.6;
/** Seconds the outcome screen waits for the closing animation. */
const OUTRO_SUCCESS = 3;
const OUTRO_FAILURE = 2.4;
/** Longest frame time used for cosmetic animation (a long stall must not jump). */
const MAX_FRAME_DT = 0.05;

const MILESTONE_TEXT: Readonly<Record<string, string>> = {
  '0.25': STRINGS['milestone.quarter'],
  '0.5': STRINGS['milestone.half'],
  '0.75': STRINGS['milestone.threeQuarters'],
};

/** Text size of the page relative to the normal 16 px (the large-text setting makes it 1.18). */
function pageTextScale(): number {
  const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  return size > 0 ? size / 16 : 1;
}

/** The deck's view of the state, kept in one object that is refilled every frame. */
interface DeckInfo {
  loads: LoadBreakdown;
  maxFit: number;
  scienceCalling: boolean;
  engineCalling: boolean;
}

/** One session of Cruise Control. */
export class CruiseControlGame implements MiniGame {
  private readonly ctx: GameContext;
  private readonly sim: CruiseControlSim;
  private readonly state: CruiseState;
  private readonly input: CruiseInput = createInput();
  private readonly loads: LoadBreakdown = {
    flight: 0,
    engine: 0,
    heaters: 0,
    science: 0,
    radio: 0,
    total: 0,
  };
  private readonly score: ScoreBreakdown = {
    arrival: 0,
    onTime: 0,
    xenon: 0,
    data: 0,
    opportunities: 0,
    safeModes: 0,
    total: 0,
  };
  private readonly deckInfo: DeckInfo;
  private readonly deck: Deck;
  private readonly overlay: Overlay;
  private readonly scene: Scene;
  private readonly sounds: CruiseSounds;
  private readonly topics = new TopicScheduler();
  private readonly disconnectors: Unsubscribe[] = [];
  private view: Viewport;
  private readonly look: { reducedMotion: boolean; highContrast: boolean; lowQuality: boolean } = {
    reducedMotion: false,
    highContrast: false,
    lowQuality: false,
  };

  // What the player asked for since the last step.
  private throttleDelta = 0;
  private heaterPresses = 0;
  private sciencePresses = 0;
  private checkInPressed = false;
  private switchPressed = false;

  private bot: Bot | null = null;
  private started = false;
  private ended = false;
  /** True once the player (or a bot) has started the engine. */
  private engineStarted = false;
  private blockingUsed = false;
  private sunlightWaiting = false;
  private budgetToastShown = false;
  private navLostToastShown = false;
  private music: MusicTrack | null = null;
  private objective: ObjectiveKey | '' = '';
  private phaseLabelled = '';
  private readonly eta: Eta = { kind: 'onTime', month: 0 };
  private forecast = 0;
  private stepsToForecast = 0;

  // Last values reported to the HUD.
  private shownBattery = -1;
  private shownXenon = -1;
  private shownWarmth = -1;
  private shownNav = -1;
  private shownProgress = -1;

  // Timers of the notes and the part label.
  private capturedIndex = -1;
  /** Play second until which the "captured" note stays up. */
  private capturedUntil = 0;
  private labelLeft = 0;

  constructor(ctx: GameContext) {
    this.ctx = ctx;
    this.view = ctx.view;
    this.sim = new CruiseControlSim(ctx.seed, { relaxed: ctx.settings.relaxedPace });
    this.state = this.sim.state;
    this.forecast = bestCaseArrivalMonth(this.state);
    this.deckInfo = {
      loads: this.loads,
      maxFit: MAX_THROTTLE,
      scienceCalling: false,
      engineCalling: true,
    };

    ctx.session.defineResources([
      {
        id: 'battery',
        label: STRINGS['meter.battery'],
        icon: 'battery',
        max: CONFIG.battery.capacity,
        initial: CONFIG.battery.start,
        unit: STRINGS['unit.percent'],
        warnBelow: CONFIG.warnings.batteryLow / CONFIG.battery.capacity,
        criticalBelow: CONFIG.warnings.batteryCritical / CONFIG.battery.capacity,
      },
      {
        id: 'xenon',
        label: STRINGS['meter.xenon'],
        icon: 'xenon',
        max: CONFIG.engine.xenonTankKg,
        initial: CONFIG.engine.xenonTankKg,
        unit: STRINGS['unit.kg'],
        warnBelow: CONFIG.warnings.xenonLowFraction,
        criticalBelow: CONFIG.engine.lowReserveFraction,
      },
      {
        id: 'warmth',
        label: STRINGS['meter.warmth'],
        icon: 'temperature',
        max: CONFIG.heat.max,
        initial: CONFIG.heat.start,
        unit: STRINGS['unit.percent'],
        warnBelow: CONFIG.warnings.warmthLow / CONFIG.heat.max,
        criticalBelow: CONFIG.warnings.warmthCritical / CONFIG.heat.max,
      },
      {
        id: 'nav',
        label: STRINGS['meter.nav'],
        icon: 'signal',
        max: 100,
        initial: 100,
        unit: STRINGS['unit.percent'],
        warnBelow: CONFIG.warnings.navStale,
      },
    ]);

    this.scene = new Scene(ctx.fxRng);
    this.deck = new Deck(ctx.input);
    ctx.panel.appendChild(this.deck.el);
    this.overlay = new Overlay(ctx.overlay, this.scene.stripCanvas);
    this.sounds = new CruiseSounds(ctx.audio);

    ctx.input.bindKeys(KEYS);
    this.disconnectors.push(
      ctx.input.onAction(ACTIONS.throttleUp, this.onThrottleUp),
      ctx.input.onAction(ACTIONS.throttleDown, this.onThrottleDown),
      ctx.input.onAction(ACTIONS.heaters, this.onHeaters),
      ctx.input.onAction(ACTIONS.science, this.onScience),
      ctx.input.onAction(ACTIONS.checkIn, this.onCheckIn),
      ctx.input.onAction(ACTIONS.backupLine, this.onBackupLine),
      ctx.input.pointerDown.connect(this.onPointerDown),
    );
    this.labelPhase();
    this.syncDom();
  }

  // -------------------------------------------------------------------------
  // MiniGame
  // -------------------------------------------------------------------------

  start(): void {
    this.started = true;
    this.sounds.start();
    this.chooseMusic();
    this.updateObjective();
  }

  update(dt: number): void {
    if (this.ended) return;
    const state = this.state;
    const input = this.bot !== null ? this.bot(this.sim) : this.playerInput(state);
    const events = this.sim.step(input, dt);
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event !== undefined) this.handle(event);
      if (this.ended) return;
    }
    this.stepsToForecast -= 1;
    if (this.stepsToForecast <= 0) {
      this.stepsToForecast = FORECAST_EVERY_STEPS;
      this.forecast = bestCaseArrivalMonth(state);
    }
    this.report(state);
    this.teach(state);
    this.sounds.engine(state.engineFiring, state.throttle);
  }

  render(frame: RenderFrame): void {
    const dt = Math.min(MAX_FRAME_DT, Math.max(0, frame.dt));
    const settings = this.ctx.settings;
    const look = this.look;
    look.reducedMotion = settings.reducedMotion;
    look.highContrast = settings.highContrast;
    look.lowQuality = settings.quality === 'low';
    this.scene.animate(this.state, dt, look as SceneLook, this.ended);
    this.scene.draw(this.ctx.g, this.state, frame.time, look as SceneLook);
    if (this.labelLeft > 0) {
      this.labelLeft -= dt;
      if (this.labelLeft <= 0) this.overlay.hideLabel();
    }
    this.syncDom();
  }

  resize(view: Viewport): void {
    this.view = view;
    const density: DeckDensity =
      view.height >= 780 ? 'roomy' : view.height >= 640 ? 'regular' : 'compact';
    const textScale = pageTextScale();
    this.deck.setDensity(density);
    this.deck.setLargeText(textScale > LARGE_TEXT_FROM);
    const rows = this.scene.resize(view, density === 'compact', textScale);
    this.overlay.layout(this.scene.layout, rows);
  }

  onPause(): void {
    this.sounds.pause();
  }

  onResume(): void {
    this.sounds.resume();
  }

  debugAutoplay(policy: 'win' | 'lose'): void {
    // 'lose': full throttle, never a check-in, never the heaters - it freezes far out.
    this.bot = createBot(policy === 'win' ? 'expert' : 'careless', this.ctx.seed);
    this.throttleDelta = 0;
    this.heaterPresses = 0;
    this.sciencePresses = 0;
    this.checkInPressed = false;
    this.switchPressed = false;
  }

  destroy(): void {
    for (const disconnect of this.disconnectors) disconnect();
    this.disconnectors.length = 0;
    this.sounds.stop();
    this.deck.destroy();
    this.overlay.destroy();
    this.scene.dispose();
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  private readonly onThrottleUp = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.throttleDelta += 1;
  };

  private readonly onThrottleDown = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.throttleDelta -= 1;
  };

  private readonly onHeaters = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.heaterPresses += 1;
  };

  private readonly onScience = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.sciencePresses += 1;
  };

  private readonly onCheckIn = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.checkInPressed = true;
  };

  private readonly onBackupLine = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.switchPressed = true;
  };

  /** A tap on the spacecraft names the part and shows what it is doing right now. */
  private readonly onPointerDown = (sample: PointerSample): void => {
    const part = this.scene.craft.hitTest(sample.x, sample.y);
    if (part === null) return;
    this.scene.craft.highlight(part);
    this.overlay.showLabel(partText(this.state, part), sample.x, sample.y - 54, this.view.width);
    this.labelLeft = LABEL_SECONDS;
    this.ctx.haptics.pulse('tap');
  };

  /** The Input for this step: what is in force, changed only where the player acted. */
  private playerInput(state: CruiseState): CruiseInput {
    const input = holdInput(state, this.input);
    if (this.throttleDelta !== 0) {
      const wanted = state.throttle + this.throttleDelta;
      this.throttleDelta = 0;
      const target = Math.max(0, Math.min(MAX_THROTTLE, wanted));
      if (target !== state.throttle) input.throttle = target;
      else if (state.engineLock !== 'none') this.rejectEngine(state.engineLock);
    }
    if (this.heaterPresses > 0) {
      input.heaters = (state.heaters + this.heaterPresses) % (MAX_HEATERS + 1);
      this.heaterPresses = 0;
    }
    if (this.sciencePresses > 0) {
      if (this.sciencePresses % 2 === 1) input.science = !state.science;
      this.sciencePresses = 0;
    }
    if (this.checkInPressed) {
      input.checkIn = true;
      this.checkInPressed = false;
    }
    if (this.switchPressed) {
      input.switchLine = true;
      this.switchPressed = false;
    }
    return input;
  }

  private rejectEngine(lock: CruiseState['engineLock']): void {
    if (lock === 'safe-mode') this.ctx.session.reject(STRINGS['reject.engine.safe-mode']);
    else if (lock === 'anomaly') this.ctx.session.reject(STRINGS['reject.engine.anomaly']);
    else if (lock === 'flyby') this.ctx.session.reject(STRINGS['reject.engine.flyby']);
  }

  // -------------------------------------------------------------------------
  // Events of the rules
  // -------------------------------------------------------------------------

  private handle(event: CruiseEvent): void {
    const { session, haptics } = this.ctx;
    const state = this.state;
    switch (event.type) {
      case 'rejected':
        if (this.bot !== null) return;
        if (event.reason === 'engine-locked') {
          this.rejectEngine(event.detail === 'safe-mode' ? 'safe-mode' : state.engineLock);
        } else if (event.reason === 'controls-locked') {
          session.reject(STRINGS['reject.controls']);
        } else if (event.reason === 'checkin-unavailable') {
          if (event.detail === 'conjunction') session.reject(STRINGS['reject.checkin.conjunction']);
          else if (event.detail === 'in-progress')
            session.reject(STRINGS['reject.checkin.in-progress']);
          else session.reject(STRINGS['reject.checkin.safe-mode']);
        } else if (event.reason === 'no-anomaly') {
          session.reject(STRINGS['reject.backup']);
        } else {
          session.reject();
        }
        return;
      case 'teach':
        this.offerTopic(event.topic);
        return;
      case 'month':
        this.sounds.monthTick();
        return;
      case 'phase':
        this.labelPhase();
        this.updateObjective();
        this.chooseMusic();
        return;
      case 'milestone': {
        const text = MILESTONE_TEXT[String(event.progress)];
        if (text !== undefined) session.milestone(text);
        return;
      }
      case 'eta-status':
        if (event.status === 'on-time' && state.flyby.stage === 'done') {
          session.toast(STRINGS['toast.coast'], 'good');
        }
        this.updateObjective();
        return;
      case 'setting':
        if (event.by !== 'player') return;
        if (event.control === 'throttle') {
          this.sounds.latch(event.value);
          if (event.value > 0) this.engineStarted = true;
          this.updateObjective();
        } else if (event.control === 'heaters') {
          this.sounds.heaters(event.value);
        } else {
          this.sounds.toggle(event.value === 1);
        }
        return;
      case 'engine':
        if (event.firing) this.engineStarted = true;
        this.updateObjective();
        return;
      case 'solar-budget':
        if (!this.budgetToastShown) {
          this.budgetToastShown = true;
          session.toast(say('toast.budget', { level: event.maxThrottle }), 'warn');
        }
        return;
      case 'warning':
        this.onWarning(event.id, event.active);
        return;
      case 'safe-mode-enter':
        this.sounds.powerDown();
        haptics.pulse('warning');
        session.toast(
          event.cause === 'storm' ? STRINGS['toast.safeStorm'] : STRINGS['toast.safeBattery'],
          'bad',
        );
        this.updateObjective();
        this.chooseMusic();
        return;
      case 'safe-mode-exit':
        this.sounds.spoolUp();
        this.updateObjective();
        this.chooseMusic();
        return;
      case 'check-in-start':
        this.sounds.radioStart();
        return;
      case 'check-in-complete':
        this.sounds.radioDone();
        if (event.dataSent >= 1) {
          this.scene.float(
            `+${Math.round(event.dataSent * CONFIG.score.perDataUnit)}`,
            UI_COLORS.text1,
          );
        }
        if (event.correctionKg >= CONFIG.teach.correctionKg) {
          session.toast(say('toast.correction', { kg: Math.round(event.correctionKg) }), 'warn');
        }
        return;
      case 'check-in-aborted':
        session.toast(STRINGS['toast.aborted'], 'warn');
        return;
      case 'opportunity-captured':
        this.capturedIndex = event.index;
        this.capturedUntil = state.seconds + CAPTURED_SECONDS;
        this.sounds.capture();
        haptics.pulse('tap');
        this.scene.sparkle(SPARKLE_GOOD, 18);
        this.scene.float(`+${CONFIG.score.perOpportunity}`, UI_COLORS.text1);
        return;
      case 'anomaly-start':
        this.sounds.alarm();
        haptics.pulse('warning');
        session.toast(STRINGS['toast.anomaly'], 'bad');
        this.updateObjective();
        return;
      case 'anomaly-resolved':
        this.sounds.spoolUp();
        session.toast(STRINGS['toast.backup'], 'good');
        this.updateObjective();
        return;
      case 'flyby-announce':
        session.toast(STRINGS['toast.flybyAnnounce'], 'info');
        this.updateObjective();
        return;
      case 'flyby-lock':
        this.updateObjective();
        return;
      case 'flyby-boost':
        this.sounds.whoosh();
        haptics.pulse('success');
        this.scene.nudge(0.55);
        this.scene.sparkle(SPARKLE_MARS, 26, 1.4);
        session.milestone(event.full ? STRINGS['milestone.flyby'] : STRINGS['milestone.flybyHalf']);
        if (!event.full) session.toast(STRINGS['toast.flybyHalf'], 'warn');
        return;
      case 'flyby-unlock':
        this.updateObjective();
        return;
      case 'conjunction-announce':
        session.toast(
          say('toast.conjunction', {
            start: dateLabel(event.startMonth),
            end: dateLabel(event.endMonth),
          }),
          'info',
        );
        return;
      case 'storm-announce':
        session.toast(say('toast.storm', { date: dateLabel(event.month) }), 'warn');
        return;
      case 'storm-hit':
        this.sounds.storm();
        this.scene.storm();
        if (event.outcome === 'survived') session.toast(STRINGS['toast.stormSurvived'], 'good');
        return;
      case 'ended':
        this.finish(event.result, event.reason);
        return;
      default:
        return;
    }
  }

  private onWarning(id: string, active: boolean): void {
    if (!active) {
      if (id === 'battery-critical' || id === 'warmth-critical') this.chooseMusic();
      return;
    }
    if (id === 'battery-critical' || id === 'warmth-critical') this.chooseMusic();
    if (id === 'recorder-full') this.ctx.session.toast(STRINGS['toast.recorderFull'], 'warn');
    if (id === 'nav-lost' && !this.navLostToastShown) {
      this.navLostToastShown = true;
      this.ctx.session.toast(STRINGS['toast.navLost'], 'warn');
    }
  }

  /** The session is over: report it once, with up to five stat lines, and play the ending. */
  private finish(result: 'success' | 'failure', reason: string): void {
    this.ended = true;
    this.sounds.engine(false, 0);
    const outcome = describeOutcome(this.state);
    const score = outcome?.score ?? scoreBreakdown(this.state, this.score).total;
    const stats = statLines(this.state);
    if (result === 'success') {
      this.scene.craft.end('arrived');
      this.scene.sparkle(SPARKLE_ARRIVAL, 30, 1.2);
      this.sounds.arrival();
      this.ctx.session.complete({
        score,
        stats,
        reasonId: reason,
        outroSeconds: OUTRO_SUCCESS,
      });
    } else {
      const ending =
        reason === 'frozen' ? 'frozen' : reason === 'xenon-empty' ? 'xenon-empty' : 'late';
      this.scene.craft.end(ending);
      if (ending === 'frozen') this.sounds.freeze();
      else if (ending === 'xenon-empty') this.sounds.sputter();
      this.ctx.session.fail(reason, { score, stats, outroSeconds: OUTRO_FAILURE });
    }
    this.chooseMusic();
  }

  // -------------------------------------------------------------------------
  // Teaching
  // -------------------------------------------------------------------------

  private offerTopic(topic: keyof typeof TEACH_PLAN): void {
    const plan = TEACH_PLAN[topic];
    const now = this.state.seconds;
    const session = this.ctx.session;
    if (plan.mode === 'later') {
      this.sunlightWaiting = true;
      return;
    }
    if (plan.mode === 'now') {
      session.psycheEvent(topic);
      this.topics.markRaised(topic, now);
      return;
    }
    if (plan.mode === 'block' && !this.blockingUsed && this.ctx.firstPlay && this.bot === null) {
      // The engine is locked until the backup line is chosen: a natural pause to read.
      this.blockingUsed = true;
      session.psycheEvent(topic, { blocking: true });
      this.topics.markRaised(topic, now);
      return;
    }
    this.topics.offer(topic, plan.priority, now, plan.ttl);
  }

  private teach(state: CruiseState): void {
    if (
      this.sunlightWaiting &&
      state.solarPower < CONFIG.power.usableLimitKw - SUNLIGHT_MARGIN_KW
    ) {
      this.sunlightWaiting = false;
      const plan = TEACH_PLAN['cruise-control.sunlight'];
      this.topics.offer('cruise-control.sunlight', plan.priority, state.seconds, plan.ttl);
    }
    const topic = this.topics.poll(state.seconds);
    if (topic !== null) this.ctx.session.psycheEvent(topic);
  }

  // -------------------------------------------------------------------------
  // HUD
  // -------------------------------------------------------------------------

  private report(state: CruiseState): void {
    const session = this.ctx.session;
    const battery = Math.ceil(state.battery - 1e-6);
    if (battery !== this.shownBattery) {
      this.shownBattery = battery;
      session.setResource('battery', battery);
    }
    const xenon = Math.ceil(state.xenon - 1e-6);
    if (xenon !== this.shownXenon) {
      this.shownXenon = xenon;
      session.setResource('xenon', xenon);
    }
    const warmth = Math.ceil(state.warmth - 1e-6);
    if (warmth !== this.shownWarmth) {
      this.shownWarmth = warmth;
      session.setResource('warmth', warmth);
    }
    const nav = Math.round(state.navFix * 100);
    if (nav !== this.shownNav) {
      this.shownNav = nav;
      session.setResource('nav', nav);
    }
    const progress = Math.floor(state.progress * 1000);
    if (progress !== this.shownProgress) {
      this.shownProgress = progress;
      session.setProgress(progress / 1000);
    }
    session.setScore(scoreBreakdown(state, this.score).total);
  }

  private updateObjective(): void {
    // Once the rules have ended the session the last objective stays (the phase
    // event of the arrival comes in the same step as the end).
    if (!this.started || this.ended || this.state.ended) return;
    const key = objectiveFor(this.state, this.engineStarted);
    if (key === this.objective) return;
    this.objective = key;
    this.ctx.session.setObjective(STRINGS[key]);
  }

  private chooseMusic(): void {
    if (!this.started) return;
    const state = this.state;
    let track: MusicTrack;
    if (
      !this.ended &&
      (state.safeMode.active ||
        state.warnings['battery-critical'] ||
        state.warnings['warmth-critical'])
    ) {
      track = 'tension';
    } else if (state.phase === 'approach' || state.phase === 'arrived') {
      track = 'wonder';
    } else {
      track = 'drift';
    }
    if (track === this.music) return;
    this.music = track;
    this.ctx.audio.setMusic(track);
  }

  /** The canvas tells screen readers what it shows; updated when the chapter changes. */
  private labelPhase(): void {
    const phase = this.state.phase;
    if (phase === this.phaseLabelled) return;
    this.phaseLabelled = phase;
    this.ctx.canvas.setAttribute('aria-label', canvasLabel(phase));
  }

  // -------------------------------------------------------------------------
  // Deck and overlay
  // -------------------------------------------------------------------------

  private syncDom(): void {
    const state = this.state;
    const info = this.deckInfo;
    loadBreakdown(state, this.loads);
    info.maxFit = maxThrottleWithinBudget(state);
    info.scienceCalling = !state.science && openChanceIndex(state) >= 0;
    info.engineCalling = !this.engineStarted && this.started && !this.ended;
    this.deck.sync(state, info);

    const overlay = this.overlay;
    overlay.setDate(state.monthIndex);
    this.syncEta(state);
    this.syncNotes(state);
  }

  private syncEta(state: CruiseState): void {
    const eta = etaFor(state, this.forecast, this.eta);
    const key = ETA_KINDS.indexOf(eta.kind) * 1000 + Math.floor(eta.month);
    if (this.overlay.etaChanged(key)) this.overlay.writeEta(eta.kind, etaText(eta));
  }

  private syncNotes(state: CruiseState): void {
    const overlay = this.overlay;
    if (overlay.showNote('anomaly', state.anomaly.status === 'active')) {
      overlay.writeNote('anomaly', STRINGS['note.anomaly']);
    }
    if (overlay.showNote('safe', state.safeMode.active)) {
      overlay.writeNote('safe', STRINGS['note.safe']);
    }
    const blackout = state.conjunctions[state.cursors.conjunction];
    const blackoutEnd = blackout !== undefined ? blackout.endMonth : 0;
    if (overlay.showNote('blackout', state.inConjunction, blackoutEnd)) {
      overlay.writeNote('blackout', say('note.blackout', { date: dateLabel(blackoutEnd) }));
    }
    const flying = state.flyby.stage === 'aiming' || state.flyby.stage === 'departing';
    if (overlay.showNote('flyby', flying)) overlay.writeNote('flyby', STRINGS['note.flyby']);
    if (overlay.showNote('checkin', state.checkIn.active)) {
      overlay.writeNote('checkin', STRINGS['note.checkin']);
    }
    const storm = state.storms[state.cursors.storm];
    const stormDue = storm !== undefined && storm.status === 'announced';
    if (overlay.showNote('storm', stormDue, storm !== undefined ? storm.month : 0) && storm) {
      overlay.writeNote('storm', say('note.storm', { date: dateLabel(storm.month) }));
    }
    const open = openChanceIndex(state);
    const chance = open >= 0 ? state.opportunities[open] : undefined;
    const percent = open >= 0 ? chancePercent(state, open) : 0;
    if (overlay.showNote('science', chance !== undefined, open * 1000 + percent) && chance) {
      overlay.writeNote('science', say('note.science', { name: chanceName(chance.id), percent }));
    }
    const captured =
      state.seconds < this.capturedUntil ? state.opportunities[this.capturedIndex] : undefined;
    if (overlay.showNote('captured', captured !== undefined, this.capturedIndex) && captured) {
      overlay.writeNote('captured', say('note.captured', { name: chanceName(captured.id) }));
    }
    overlay.flushNotes();
  }
}

// Soft, partly see-through motes: green for a science catch, Mars and amber for the
// flyby, amber (the goal) for the arrival.
const SPARKLE_GOOD: readonly string[] = [rgba(UI_COLORS.good, 0.6), rgba(UI_COLORS.text1, 0.5)];
const SPARKLE_MARS: readonly string[] = [
  rgba(WORLD_COLORS.mars, 0.6),
  rgba(UI_COLORS.highlight, 0.5),
  rgba(UI_COLORS.text1, 0.45),
];
const SPARKLE_ARRIVAL: readonly string[] = [
  rgba(UI_COLORS.highlight, 0.6),
  rgba(UI_COLORS.text1, 0.5),
];
