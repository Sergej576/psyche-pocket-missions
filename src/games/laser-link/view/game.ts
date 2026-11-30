/**
 * LASER LINK - the playable game: it connects the rules (../logic) to the screen,
 * the speakers, the controls and the session services.
 *
 * Every fixed step, update():
 *   1. turns the player's intent into the rules' Input: the finger's horizontal
 *      movement since the last step (1 px of finger = 1 px of aim), plus the
 *      steady motion of a held key or deck button;
 *   2. calls sim.step() and handles the events it returns at once (the array is
 *      reused by the next step): sounds, sparks, toasts, milestones, topics;
 *   3. reports to the HUD only what changed (passes left, seconds left in the
 *      pass, progress, score, objective);
 *   4. ends the session exactly once, when the rules say it is over.
 *
 * render() only draws (scene.ts); it never changes the rules' state.
 *
 * The lesson of the game is the delay: a pulse lands where the laser pointed when
 * it left, one light-time earlier, so the player has to aim ahead of the moving
 * telescope. The view makes that visible (pulses flying in a stream, crosses where
 * they land beside the dome, an "aim ahead" callout after a run of late pulses)
 * so that it can be discovered without reading.
 */

import './laser-link.css';
import { laserLinkContent } from '@/content/games/laser-link';
import { FIXED_DT, type PointerSample, type Unsubscribe, type Viewport } from '@/engine/api';
import { clamp } from '@/engine/math';
import type { GameContext, MiniGame, RenderFrame, StatLine } from '@/logic/api';
import { fill } from '@/ui/kit';
import { type Bot, createBot } from '../logic/bots';
import { CONFIG, type StageId } from '../logic/config';
import {
  describeOutcome,
  ghostVisible,
  type LaserLinkEvent,
  type LaserLinkInput,
  LaserLinkSim,
  type LaserLinkState,
  type OutcomeReason,
  receiverVelocity,
  STAGE_COUNT,
  secondsLeftInPass,
  secondsUntilLinkOpens,
  stageInfo,
} from '../logic/sim';
import { ControlDeck } from './deck';
import { axisPerPixel } from './layout';
import { SceneOverlay, type StageText } from './overlay';
import { CALLOUT_SECONDS, createSceneLook, LaserScene, type SceneLook } from './scene';
import { LaserSounds } from './sounds';
import { TopicPacer } from './teaching';

const TEXT = laserLinkContent.strings;

/** Input action names (keyboard keys and the deck's hold buttons feed them). */
const ACTIONS = {
  left: 'steer-left',
  right: 'steer-right',
  fine: 'steer-fine',
} as const;

/** Keyboard codes for each action. */
const KEYS: Readonly<Record<string, readonly string[]>> = {
  [ACTIONS.left]: ['ArrowLeft', 'KeyA'],
  [ACTIONS.right]: ['ArrowRight', 'KeyD'],
  [ACTIONS.fine]: ['ShiftLeft', 'ShiftRight'],
};

/**
 * Steering with a held key or button, in axis units per second: it starts slowly
 * (for small corrections), speeds up while held, and Shift keeps it slow.
 */
const STEER = { start: 0.3, top: 0.85, rampSeconds: 0.35, fine: 0.14 } as const;

/** Seconds the outcome screen waits while the end of the session plays out. */
const OUTRO_SUCCESS = 3;
const OUTRO_FAILURE = 2.2;
/** Seconds between two "aim ahead" callouts. */
const CALLOUT_COOLDOWN = 12;
/** Seconds the drag hint stays after the first link opens (if the player has not moved). */
const HINT_SECONDS_FIRST_PLAY = 6;
const HINT_SECONDS = 2;
/** How fast the dome's glow follows the light arriving (per second, up and down). */
const GLOW_RISE = 9;
const GLOW_FALL = 3.5;
/** Seconds a received file stays on the download card before the next one replaces it. */
const RECEIVED_SECONDS = 1.6;
/** The HUD progress moves in steps of a quarter percent. */
const PROGRESS_STEPS = 400;
/** The topic the view itself raises when the first link opens: why the pulses take time. */
const LIGHT_TIME_TOPIC = 'laser-link.light-time';
const CLOSING_TOPIC = 'laser-link.demo-complete';

/** The id of each stage, in play order, for the content keys ("stage.cat-video" ...). */
const STAGE_IDS: readonly StageId[] = CONFIG.stages.map((stage) => stage.id);

/** The content text of a stage: `${prefix}.${stageId}`. */
function stageText(prefix: string, stage: number): string {
  const id = STAGE_IDS[clamp(stage, 0, STAGE_IDS.length - 1)] ?? 'first-light';
  return (TEXT as Readonly<Record<string, string>>)[`${prefix}.${id}`] ?? '';
}

/** One session of Laser Link. */
export class LaserLinkGame implements MiniGame {
  private readonly ctx: GameContext;
  private readonly sim: LaserLinkSim;
  private readonly scene: LaserScene;
  private readonly look: SceneLook = createSceneLook();
  private readonly deck: ControlDeck;
  private readonly overlay: SceneOverlay;
  private readonly sounds: LaserSounds;
  private readonly pacer = new TopicPacer();
  private readonly input: LaserLinkInput = { aimDelta: 0 };
  private readonly disconnectors: Unsubscribe[];
  private readonly previousCanvasLabel: string | null;

  private bot: Bot | null = null;
  private started = false;
  /** Set when the rules end the session; complete()/fail() follows after the event loop. */
  private ending: 'success' | 'failure' | null = null;
  private ended = false;

  // Steering.
  private steerPointer = -1;
  private lastPointerX = 0;
  private pendingDrag = 0;
  private keyHeldSeconds = 0;
  /** The player has steered at least once (hides the drag hint). */
  private steered = false;

  // What the HUD shows now, so that it is only told about changes.
  private shownPasses = -1;
  private shownSeconds = -1;
  private shownProgress = -1;
  private shownScore = -1;
  private shownObjective = -1;
  private shownCountdown = -1;

  // Cosmetic timing.
  private renderTime = 0;
  private lastCalloutAt = Number.NEGATIVE_INFINITY;
  private lockToastShown = false;
  /** The last pass has been announced together with the end of the pass before it. */
  private lastPassAnnounced = false;
  private linkOpenedOnce = false;
  private touchStartedAt = Number.NEGATIVE_INFINITY;
  /** Seconds left showing a received file on the card, and the file to show after it. */
  private receivedHold = 0;
  private nextCardStage = -1;

  constructor(ctx: GameContext) {
    this.ctx = ctx;
    this.sim = new LaserLinkSim(ctx.seed, { relaxed: ctx.settings.relaxedPace });
    this.previousCanvasLabel = ctx.canvas.getAttribute('aria-label');
    const state = this.sim.state;

    ctx.session.defineResources([
      {
        id: 'passes',
        label: TEXT['meter.passes'],
        icon: 'attempts',
        max: CONFIG.session.passes,
        initial: CONFIG.session.passes,
        display: 'pips',
        // Warn on the last pass (1 of 6 is below a quarter).
        warnBelow: 0.25,
      },
      {
        id: 'time',
        label: TEXT['meter.time'],
        icon: 'time',
        max: state.pass.duration,
        initial: state.pass.duration,
        unit: TEXT['unit.seconds'],
        // Warn when fewer than 8 seconds of the pass are left.
        warnBelow: 8 / state.pass.duration,
      },
    ]);

    this.scene = new LaserScene(ctx.seed, ctx.fxRng, TEXT['callout.aimAhead']);
    this.scene.resize(ctx.view);
    this.overlay = new SceneOverlay(ctx.overlay, {
      distance: TEXT['chip.distance'],
      lightTime: TEXT['chip.lightTime'],
      countdown: TEXT['banner.countdownLabel'],
    });
    this.overlay.layout(this.scene.layout);
    this.deck = new ControlDeck(
      ctx.panel,
      ctx.input,
      {
        label: TEXT['deck.label'],
        lock: TEXT['deck.lock'],
        locked: TEXT['deck.locked'],
        received: TEXT['deck.received'],
        percent: TEXT['deck.percent'],
        left: TEXT['control.left'],
        right: TEXT['control.right'],
      },
      { left: ACTIONS.left, right: ACTIONS.right },
    );
    this.deck.setFile(0, stageText('file', 0));
    this.sounds = new LaserSounds(ctx.audio);

    ctx.input.bindKeys(KEYS);
    this.disconnectors = [
      ctx.input.pointerDown.connect(this.onPointerDown),
      ctx.input.pointerMove.connect(this.onPointerMove),
      ctx.input.pointerUp.connect(this.onPointerUp),
    ];
    this.describeCanvas();
  }

  /** The rules' state, read-only (for tests and debugging tools). */
  get state(): Readonly<LaserLinkState> {
    return this.sim.state;
  }

  // -------------------------------------------------------------------------
  // MiniGame
  // -------------------------------------------------------------------------

  start(): void {
    if (this.started) return;
    this.started = true;
    this.ctx.audio.setMusic('pulse');
    this.sounds.start();
  }

  update(dt: number): void {
    const look = this.look;
    if (this.ended) {
      // The outro: the rules stand still, the effects play out.
      look.outro += dt;
      this.sounds.setLink(false, 0, false);
      this.updateLook(dt);
      return;
    }

    const state = this.sim.state;
    const input = this.bot !== null ? this.bot(this.sim) : this.playerInput(dt);
    const events = this.sim.step(input, dt);
    for (let i = 0; i < events.length; i++) {
      const event = events[i];
      if (event !== undefined) this.handle(event);
    }

    const topic = this.pacer.next(state.time);
    if (topic !== null) this.ctx.session.psycheEvent(topic);

    if (
      state.phase === 'pass' &&
      state.trailingMisses >= CONFIG.teach.trailingMisses &&
      look.callout <= 0 &&
      state.time - this.lastCalloutAt >= CALLOUT_COOLDOWN
    ) {
      // A run of pulses landed behind the moving telescope: point the way.
      this.lastCalloutAt = state.time;
      look.callout = CALLOUT_SECONDS;
      look.calloutSide = receiverVelocity(state.pass, state.passTime) >= 0 ? 1 : -1;
    }

    this.syncHud();
    this.updateCard(dt);
    this.sounds.setLink(
      state.phase === 'pass',
      state.lock,
      state.phase === 'pass' && state.cloud.active,
    );
    this.updateLook(dt);

    if (this.ending !== null) this.finish(this.ending);
  }

  render(frame: RenderFrame): void {
    this.renderTime = frame.time;
    const look = this.look;
    const state = this.sim.state;
    const settings = this.ctx.settings;
    look.time = frame.time;
    look.ahead = this.ended || !this.started ? 0 : frame.alpha * FIXED_DT;
    look.aim = clamp(state.aim + this.pendingDrag, -1, 1);
    look.touchAge = frame.time - this.touchStartedAt;
    look.reducedMotion = settings.reducedMotion;
    look.highContrast = settings.highContrast;
    look.lowQuality = settings.quality === 'low';
    this.scene.draw(this.ctx.g, state, look);
  }

  resize(view: Viewport): void {
    this.scene.resize(view);
    this.overlay.layout(this.scene.layout);
  }

  onPause(): void {
    this.sounds.pause();
    this.steerPointer = -1;
    this.look.grabbed = false;
  }

  debugAutoplay(policy: 'win' | 'lose'): void {
    // 'win': the expert bot of the balance tests. 'lose': the careless bot never
    // aims ahead and runs out of passes on every seed in normal mode; in relaxed
    // mode it can occasionally win, so there the idle bot (which never moves) loses.
    const loser = this.sim.state.relaxed ? 'idle' : 'careless';
    this.bot = createBot(policy === 'win' ? 'expert' : loser, this.ctx.seed);
    this.pendingDrag = 0;
    this.steered = true;
  }

  destroy(): void {
    for (const disconnect of this.disconnectors) disconnect();
    this.disconnectors.length = 0;
    this.sounds.stop();
    this.deck.destroy();
    this.overlay.destroy();
    this.scene.dispose();
    if (this.previousCanvasLabel === null) this.ctx.canvas.removeAttribute('aria-label');
    else this.ctx.canvas.setAttribute('aria-label', this.previousCanvasLabel);
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------

  /** The player's Input for this step: the finger's movement plus held keys or buttons. */
  private playerInput(dt: number): LaserLinkInput {
    const input = this.ctx.input;
    const direction = (input.isHeld(ACTIONS.right) ? 1 : 0) - (input.isHeld(ACTIONS.left) ? 1 : 0);
    let keyDelta = 0;
    if (direction !== 0) {
      this.keyHeldSeconds += dt;
      const ramp = Math.min(1, this.keyHeldSeconds / STEER.rampSeconds);
      const speed = input.isHeld(ACTIONS.fine)
        ? STEER.fine
        : STEER.start + (STEER.top - STEER.start) * ramp;
      keyDelta = direction * speed * dt;
      this.steered = true;
    } else {
      this.keyHeldSeconds = 0;
    }
    // Nothing may move the aim once the session is over (the rules would refuse it).
    const over = this.sim.state.phase === 'over';
    this.input.aimDelta = over ? 0 : this.pendingDrag + keyDelta;
    this.pendingDrag = 0;
    return this.input;
  }

  private readonly onPointerDown = (sample: PointerSample): void => {
    if (this.bot !== null) return;
    // The newest finger steers; there is no need to touch the aim marker itself.
    this.steerPointer = sample.id;
    this.lastPointerX = sample.x;
    this.look.grabbed = true;
    this.look.touchX = sample.x;
    this.look.touchY = sample.y;
    this.touchStartedAt = this.renderTime;
  };

  private readonly onPointerMove = (sample: PointerSample): void => {
    if (sample.id !== this.steerPointer || this.bot !== null) return;
    const dx = sample.x - this.lastPointerX;
    this.lastPointerX = sample.x;
    if (dx === 0) return;
    this.pendingDrag += dx * axisPerPixel(this.scene.layout);
    this.steered = true;
  };

  private readonly onPointerUp = (sample: PointerSample): void => {
    if (sample.id !== this.steerPointer) return;
    this.steerPointer = -1;
    this.look.grabbed = false;
  };

  // -------------------------------------------------------------------------
  // Events from the rules
  // -------------------------------------------------------------------------

  private handle(event: LaserLinkEvent): void {
    const { session, haptics } = this.ctx;
    const state = this.sim.state;
    switch (event.type) {
      case 'stage-intro':
        this.introduceStage(event.stage, event.passNumber, event.attempt);
        break;
      case 'pass-start':
        this.overlay.setBanner(false);
        this.sounds.linkOpen();
        if (!this.linkOpenedOnce) {
          this.linkOpenedOnce = true;
          this.pacer.offer(LIGHT_TIME_TOPIC, state.time);
        }
        break;
      case 'pulse-fired':
        break;
      case 'pulse-received':
        this.scene.hit(event.x);
        this.sounds.received(event.lock, state.locked);
        break;
      case 'pulse-missed':
        this.scene.miss(event.x, event.cause === 'cloud');
        break;
      case 'lock-gained':
        this.scene.locked(state.receiverX);
        this.sounds.lockGained();
        haptics.pulse('tap');
        if (!this.lockToastShown) {
          // The first time only: what a full lock is good for.
          this.lockToastShown = true;
          session.toast(TEXT['toast.locked'], 'good');
        }
        break;
      case 'lock-lost':
        this.sounds.lockLost();
        break;
      case 'cloud-warning':
        this.sounds.cloudComing();
        break;
      case 'cloud-start':
      case 'cloud-end':
      case 'file-progress':
      case 'time-warning':
        // Shown by the scene (clouds) and the HUD (time); nothing extra to do.
        break;
      case 'last-pass':
        // After a failed pass the "pass over" notice has already said it.
        if (!this.lastPassAnnounced) session.toast(TEXT['toast.lastPass'], 'warn');
        haptics.pulse('warning');
        break;
      case 'file-complete':
        this.completeFile(event.stage);
        break;
      case 'pass-failed': {
        const percent = Math.floor(event.fraction * 100);
        if (event.passesLeft === 1) {
          this.lastPassAnnounced = true;
          session.toast(fill(TEXT['toast.passFailedLast'], { percent }), 'warn');
        } else if (event.passesLeft > 1) {
          session.toast(
            fill(TEXT['toast.passFailed'], { percent, left: event.passesLeft }),
            'warn',
          );
        }
        this.sounds.passFailed();
        this.scene.passFailed();
        haptics.pulse('warning');
        break;
      }
      case 'teach':
        if (event.topic === CLOSING_TOPIC) {
          // Raised right after the last file, before the session is closed below.
          if (this.pacer.force(event.topic, state.time)) session.psycheEvent(event.topic);
        } else {
          this.pacer.offer(event.topic, state.time);
        }
        break;
      case 'session-over':
        this.ending = event.result;
        break;
      case 'rejected':
        // The rules only refuse an aim that is not a number, a broken time step or
        // an aim after the end. None of these can come from the player: input is
        // switched off when the session ends and every aim is a finite number.
        break;
    }
  }

  /** A pass was announced: banner, file card, labels and a ping. */
  private introduceStage(stage: number, passNumber: number, attempt: number): void {
    const values = {
      pass: passNumber,
      passes: CONFIG.session.passes,
      file: stage + 1,
      files: STAGE_COUNT,
      title: stageText('stage', stage),
      date: stageText('date', stage),
    };
    const seconds = Math.ceil(CONFIG.pass.leadInSeconds);
    const config = stageInfo(stage);
    const text: StageText = {
      kicker: fill(attempt > 1 ? TEXT['banner.retry'] : TEXT['banner.kicker'], values),
      title: values.title,
      date: values.date,
      announce: fill(TEXT['banner.announce'], values),
      miles: stageText('miles', stage),
      km: stageText('km', stage),
      light: stageText('light', stage),
      // Without a light-time quoted by NASA, the label says it is worked out.
      lightNote: config.quotedLightSeconds === null ? TEXT['lightNote.calculated'] : '',
      here: fill(TEXT['chip.here'], { seconds: config.lightTime.toFixed(1) }),
    };
    this.overlay.showStage(text, fill(TEXT['banner.countdown'], { seconds }));
    this.shownCountdown = seconds;
    // A file that has just arrived stays on the card for a moment before this one.
    if (this.receivedHold > 0) this.nextCardStage = stage;
    else this.deck.setFile(stage, stageText('file', stage));
    this.scene.clearMarks();
    this.sounds.stageIntro();
    this.describeCanvas();
  }

  private completeFile(stage: number): void {
    const { session, haptics, settings } = this.ctx;
    session.milestone(stageText('milestone', stage));
    this.deck.celebrate(settings.reducedMotion);
    this.receivedHold = RECEIVED_SECONDS;
    this.scene.fileComplete(this.sim.state.receiverX);
    this.sounds.fileComplete();
    haptics.pulse('success');
  }

  // -------------------------------------------------------------------------
  // HUD and the end of the session
  // -------------------------------------------------------------------------

  /** Tells the session services about every shown value that changed. */
  private syncHud(): void {
    const { session } = this.ctx;
    const state = this.sim.state;
    if (state.passesLeft !== this.shownPasses) {
      this.shownPasses = state.passesLeft;
      session.setResource('passes', state.passesLeft);
    }
    const seconds = Math.ceil(secondsLeftInPass(state) - 1e-6);
    if (seconds !== this.shownSeconds) {
      this.shownSeconds = seconds;
      session.setResource('time', seconds);
    }
    const progress = Math.floor(state.progress * PROGRESS_STEPS + 1e-6) / PROGRESS_STEPS;
    if (progress !== this.shownProgress) {
      this.shownProgress = progress;
      session.setProgress(progress);
    }
    if (state.score !== this.shownScore) {
      this.shownScore = state.score;
      session.setScore(state.score);
    }

    // The objective line, and the countdown in the banner while the link opens.
    let key: number;
    let countdown = 0;
    if (state.phase === 'acquire') {
      countdown = Math.max(1, Math.ceil(secondsUntilLinkOpens(state) - 1e-6));
      key = 100 + countdown;
    } else if (state.phase === 'pass') {
      key = 200 + state.stage;
    } else {
      key = state.result === 'success' ? 300 : 301;
    }
    if (key !== this.shownObjective) {
      this.shownObjective = key;
      session.setObjective(this.objectiveText(state.phase, countdown, state.stage, state.result));
    }
    if (state.phase === 'acquire' && countdown !== this.shownCountdown) {
      this.shownCountdown = countdown;
      this.overlay.setCountdown(fill(TEXT['banner.countdown'], { seconds: countdown }));
      this.sounds.countdown();
    }
  }

  private objectiveText(
    phase: 'acquire' | 'pass' | 'over',
    countdown: number,
    stage: number,
    result: 'playing' | 'success' | 'failure',
  ): string {
    if (phase === 'acquire') return fill(TEXT['objective.acquire'], { seconds: countdown });
    if (phase === 'pass') {
      return fill(TEXT['objective.pass'], { file: stage + 1, files: STAGE_COUNT });
    }
    return result === 'success' ? TEXT['objective.success'] : TEXT['objective.failure'];
  }

  /** Reports the end of the session to the services (exactly once). */
  private finish(result: 'success' | 'failure'): void {
    if (this.ended) return;
    this.ended = true;
    this.ending = null;
    const { session } = this.ctx;
    const state = this.sim.state;
    this.syncHud();
    // The exact final value, not the quarter-percent step shown during play.
    session.setProgress(state.progress);
    const reasonId: OutcomeReason = state.reasonId ?? 'passes-exhausted';
    const stats = this.statLines();
    this.look.won = result === 'success';
    this.overlay.setBanner(false);
    this.overlay.setChips(false);
    this.describeCanvas();
    if (result === 'success') {
      session.complete({ score: state.score, stats, reasonId, outroSeconds: OUTRO_SUCCESS });
    } else {
      session.fail(reasonId, { score: state.score, stats, outroSeconds: OUTRO_FAILURE });
    }
  }

  /** Up to five lines for the outcome screen. */
  private statLines(): StatLine[] {
    const state = this.sim.state;
    const outcome = describeOutcome(state);
    const hitRate = outcome === null ? 0 : outcome.hitRate;
    const averageLock = outcome === null ? 0 : outcome.averageLock;
    const passesUsed = CONFIG.session.passes - state.passesLeft;
    return [
      {
        label: TEXT['stat.files'],
        value: fill(TEXT['stat.countOf'], { count: state.filesDone, total: STAGE_COUNT }),
      },
      {
        label: TEXT['stat.passesUsed'],
        value: fill(TEXT['stat.countOf'], { count: passesUsed, total: CONFIG.session.passes }),
      },
      {
        label: TEXT['stat.hitRate'],
        value: fill(TEXT['stat.percent'], { percent: Math.round(hitRate * 100) }),
      },
      {
        label: TEXT['stat.lock'],
        value: fill(TEXT['stat.percent'], { percent: Math.round(averageLock * 100) }),
      },
      {
        label: TEXT['stat.banked'],
        value: fill(TEXT['stat.seconds'], { seconds: Math.round(state.bankedSeconds) }),
      },
    ];
  }

  /** The canvas's label for screen readers, updated when a pass starts and at the end. */
  private describeCanvas(): void {
    const state = this.sim.state;
    let status: string;
    if (state.phase === 'over') {
      status = state.result === 'success' ? TEXT['aria.success'] : TEXT['aria.failure'];
    } else {
      status = fill(TEXT['aria.pass'], {
        pass: state.passNumber,
        passes: CONFIG.session.passes,
        file: state.stage + 1,
        files: STAGE_COUNT,
        title: stageText('stage', state.stage),
      });
    }
    this.ctx.canvas.setAttribute('aria-label', fill(TEXT['aria.scene'], { status }));
  }

  // -------------------------------------------------------------------------
  // Cosmetic state
  // -------------------------------------------------------------------------

  /** The download card: the current file, or for a moment the file that just arrived. */
  private updateCard(dt: number): void {
    if (this.receivedHold > 0) {
      this.receivedHold -= dt;
      if (this.receivedHold > 0) return;
      if (this.nextCardStage >= 0) {
        this.deck.setFile(this.nextCardStage, stageText('file', this.nextCardStage));
        this.nextCardStage = -1;
      }
    }
    const state = this.sim.state;
    this.deck.update(state.fileFraction, state.lock, state.locked);
  }

  /** Moves the view-only values on by one step (glow, callout, hint, effects). */
  private updateLook(dt: number): void {
    const look = this.look;
    const state = this.sim.state;
    const settings = this.ctx.settings;

    const glowTarget = this.ended
      ? look.won
        ? 1
        : 0
      : state.receiving
        ? 0.45 + 0.55 * state.lock
        : 0;
    const rate = glowTarget > look.domeGlow ? GLOW_RISE : GLOW_FALL;
    look.domeGlow += (glowTarget - look.domeGlow) * Math.min(1, rate * dt);

    if (look.callout > 0) look.callout = Math.max(0, look.callout - dt);

    // The dashed "ghost" where the telescope will be: in relaxed mode, and on the
    // first file for a player who has never finished the briefing.
    look.showGhost = !this.ended && ghostVisible(state, this.ctx.firstPlay);
    const hintSeconds = this.ctx.firstPlay ? HINT_SECONDS_FIRST_PLAY : HINT_SECONDS;
    // On a short screen the banner fills the open space, so the hint waits for it to go.
    const roomForHint = state.phase === 'pass' || !this.scene.layout.compact;
    const hintWanted =
      this.started &&
      !this.steered &&
      !this.ended &&
      roomForHint &&
      state.passNumber === 1 &&
      (state.phase === 'acquire' || state.passTime < hintSeconds);
    look.dragHint = clamp(look.dragHint + (hintWanted ? dt * 3 : -dt * 4), 0, 1);

    look.lowQuality = settings.quality === 'low';
    look.reducedMotion = settings.reducedMotion;
    this.scene.update(dt, look);
  }
}
