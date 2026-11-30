/**
 * ORBIT OPS - the playable game: the simulation (../logic) brought to the screen.
 *
 * Each turn the player looks at the four orbits (every look is a free preview of
 * what that orbit would bring THIS block, given the season's sunlight), picks one
 * and flies the block; at the end they weigh the clues and give a verdict. This
 * class wires the pieces together:
 *
 *   OrbitOpsSim   the rules (pure, deterministic: seed + inputs = session)
 *   OrbitScene    the canvas: asteroid, sunlight, rings, spacecraft, instruments
 *   Planner       the control deck (forecast, goals, orbit buttons, Fly, verdict)
 *   SceneOverlay  real text over the scene (chips, clue card, answer card)
 *   OrbitSounds   synthesized cues
 *   TopicQueue    when to teach which real-world fact
 *
 * Input: the planner's buttons and the keyboard send named actions through
 * GameInput; a tap on a ring in the canvas also picks it. A confirmed choice is
 * stored and handed to the simulation exactly once, in the next update().
 */

import './orbit-ops.css';
import type { PointerSample, Unsubscribe, Viewport } from '@/engine/api';
import type { ActionEvent, GameContext, MiniGame, RenderFrame } from '@/logic/api';
import { setAttr } from '@/ui/dom';
import { fill } from '@/ui/kit';
import { type Bot, createBot } from '../logic/bots';
import { CONFIG } from '../logic/config';
import {
  type BlockPreview,
  type ClueId,
  createInput,
  GOALS,
  type GoalId,
  type Goals,
  type IncidentKind,
  ORBITS,
  type Orbit,
  type OrbitOpsEvent,
  type OrbitOpsInput,
  OrbitOpsSim,
  previewBlock,
  STORIES,
  type Story,
  type TeachTopic,
  type WarningKind,
} from '../logic/sim';
import {
  availability,
  flyText,
  GOAL_NAMES,
  gainsText,
  isDark,
  matchesRealOrder,
  monthsLabel,
  objectiveText,
  outcomeStats,
  percent,
  planningBlock,
  rejectText,
  sceneLabel,
  statusParts,
  TEXT,
  unlockText,
} from './model';
import { SceneOverlay } from './overlay';
import { FLY_ACTION, ORBIT_ACTION, Planner, STORY_ACTION } from './planner';
import { OrbitScene, type SceneFocus, targetSunlight } from './scene';
import { OrbitSounds } from './sound';
import { TopicQueue } from './teacher';

/** How important each teaching moment is when several wait (higher goes first). */
const TOPIC_PRIORITY: Readonly<Record<TeachTopic, number>> = {
  'orbit-a': 6,
  'safety-gate': 8,
  'orbit-b': 6,
  'electric-transfer': 4,
  'sideways-spin': 10,
  'orbit-d': 6,
  'orbit-c': 6,
  'out-of-order': 8,
  'safe-mode': 5,
  conjunction: 5,
  'forecast-uncertainty': 3,
  discovery: 3,
  'mapping-requirement': 7,
  'light-elements': 6,
  'density-puzzle': 6,
  'magnetic-test': 7,
  'three-stories': 9,
  'mission-margin': 2,
  'weigh-the-evidence': 0,
  'stays-in-orbit': 0,
};

/** The content topic of a teaching moment of the rules. */
function topicId(topic: TeachTopic | 'instruments'): string {
  return `orbit-ops.${topic}`;
}

/** Seconds of play after the "goal reached" moment before its clue card appears. */
const CLUE_DELAY = 0.7;
/** Seconds a clue card stays up. */
const CLUE_SECONDS = 7;
/** The seconds left of a decision are shown from this many on. */
const TIMER_VISIBLE = 15;
/** A countdown tick sounds for each of the last seconds. */
const TICK_FROM = 5;
/** Length of the outro after the end, in seconds (the answer card is on screen). */
const OUTRO_SUCCESS = 2.8;
const OUTRO_FAILURE = 2.2;
/** A goal bar ticks every this many points while it grows. */
const TICK_POINTS = 5;

interface QueuedClue {
  goal: GoalId;
  clue: ClueId;
  at: number;
}

function emptyPreview(orbit: Orbit): BlockPreview {
  return {
    orbit,
    allowed: false,
    reason: null,
    steps: 0,
    xenonCost: 0,
    xenonAfter: 0,
    scienceTime: 1,
    sunlight: 1,
    conjunction: false,
    gains: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
    after: { maps: 0, elements: 0, gravity: 0, magnetism: 0 },
  };
}

/** One session of Orbit Ops. */
export class OrbitOpsGame implements MiniGame {
  private readonly ctx: GameContext;
  private readonly sim: OrbitOpsSim;
  private readonly simInput: OrbitOpsInput = createInput();
  private readonly scene: OrbitScene;
  private readonly planner: Planner;
  private readonly overlay: SceneOverlay;
  private readonly sounds: OrbitSounds;
  private readonly topics: TopicQueue;
  private readonly disconnectors: Unsubscribe[];
  private readonly previews: Record<Orbit, BlockPreview> = {
    A: emptyPreview('A'),
    B: emptyPreview('B'),
    C: emptyPreview('C'),
    D: emptyPreview('D'),
  };
  private readonly focus: SceneFocus = {
    selected: 'A',
    selectedOpen: true,
    locked: { A: false, B: false, C: false, D: false },
  };
  /** Goal values at the last growth tick, to pace the ticking sound. */
  private readonly tickLevels: Goals = { maps: 0, elements: 0, gravity: 0, magnetism: 0 };
  private readonly clueQueue: QueuedClue[] = [];
  private readonly unlockedNow: Orbit[] = [];

  private bot: Bot | null = null;
  private selected: Orbit;
  private story: Story | null = null;
  private pendingOrbit: Orbit | null = null;
  private pendingVerdict: Story | null = null;
  /** Seconds of play (sum of update steps); the clock of the topic queue. */
  private playTime = 0;
  private dirty = true;
  private ended = false;
  private allRequiredNow = false;
  private clueHideAt = Number.POSITIVE_INFINITY;
  private humStopAt = Number.POSITIVE_INFINITY;
  private lastCountdownSecond = -1;
  private blockingUsed = false;
  /** First-time players see how to play in the status line until they first pick an orbit. */
  private showHint = false;
  private shownXenon = -1;
  private shownProgress = -1;
  private shownScore = -1;

  constructor(context: GameContext) {
    this.ctx = context;
    const { session, input, settings } = context;
    this.sim = new OrbitOpsSim(context.seed, { relaxed: settings.relaxedPace });
    const state = this.sim.state;
    this.selected = state.orbit;

    session.defineResources([
      {
        id: 'xenon',
        label: TEXT['meter.xenon'],
        icon: 'xenon',
        max: state.xenonTank,
        initial: state.xenon,
        display: 'pips',
        // "Low" from CONFIG.xenon.warnAt units down (the meter compares fractions with "<").
        warnBelow: (CONFIG.xenon.warnAt + 0.5) / state.xenonTank,
      },
    ]);
    this.shownXenon = state.xenon;

    this.scene = new OrbitScene(context.seed, context.fxRng, settings);
    this.planner = new Planner(input);
    this.overlay = new SceneOverlay();
    this.sounds = new OrbitSounds(context.audio);
    this.topics = new TopicQueue((id, blocking) => session.psycheEvent(id, { blocking }));
    context.panel.appendChild(this.planner.el);
    context.overlay.appendChild(this.overlay.el);

    input.bindKeys({
      'pick-1': ['Digit1', 'Numpad1'],
      'pick-2': ['Digit2', 'Numpad2'],
      'pick-3': ['Digit3', 'Numpad3'],
      'pick-4': ['Digit4', 'Numpad4'],
      [ORBIT_ACTION.A]: ['KeyA'],
      [ORBIT_ACTION.B]: ['KeyB'],
      [ORBIT_ACTION.C]: ['KeyC'],
      [ORBIT_ACTION.D]: ['KeyD'],
      'fly-key': ['Enter', 'NumpadEnter'],
      'verdict-key': ['KeyV'],
    });
    this.disconnectors = [
      input.onAction(ORBIT_ACTION.A, this.onOrbitA),
      input.onAction(ORBIT_ACTION.B, this.onOrbitB),
      input.onAction(ORBIT_ACTION.C, this.onOrbitC),
      input.onAction(ORBIT_ACTION.D, this.onOrbitD),
      input.onAction('pick-1', this.onPick1),
      input.onAction('pick-2', this.onPick2),
      input.onAction('pick-3', this.onPick3),
      input.onAction('pick-4', this.onPick4),
      input.onAction(STORY_ACTION.core, this.onStoryCore),
      input.onAction(STORY_ACTION.unmelted, this.onStoryUnmelted),
      input.onAction(STORY_ACTION.mixed, this.onStoryMixed),
      input.onAction(FLY_ACTION, this.onFly),
      input.onAction('fly-key', this.onFlyKey),
      input.onAction('verdict-key', this.onVerdictKey),
      input.pointerDown.connect(this.onPointerDown),
    ];

    this.showHint = context.firstPlay;
    this.refresh();
  }

  // -------------------------------------------------------------------------
  // MiniGame
  // -------------------------------------------------------------------------

  start(): void {
    this.ctx.audio.setMusic('drift');
    this.ctx.session.setObjective(objectiveText(this.sim.state));
  }

  update(dt: number): void {
    this.playTime += dt;
    const state = this.sim.state;
    const input = this.simInput;
    let fromPlayer = false;
    if (this.bot !== null) {
      const choice = this.bot(this.sim);
      input.chooseOrbit = choice.chooseOrbit;
      input.chooseVerdict = choice.chooseVerdict;
    } else {
      input.chooseOrbit = this.pendingOrbit;
      input.chooseVerdict = this.pendingVerdict;
      fromPlayer = this.pendingOrbit !== null || this.pendingVerdict !== null;
    }
    this.pendingOrbit = null;
    this.pendingVerdict = null;

    const events = this.sim.step(input, dt);
    this.unlockedNow.length = 0;
    this.allRequiredNow = false;
    for (let i = 0; i < events.length; i++) {
      this.handle(events[i] as OrbitOpsEvent, fromPlayer);
    }
    this.afterEvents();

    if (state.phase === 'busy') {
      this.planner.setGoalValues(state.goals);
      this.tickGoals(state.goals);
      if (this.playTime >= this.humStopAt) {
        this.humStopAt = Number.POSITIVE_INFINITY;
        this.sounds.stopHum();
      }
    }
    this.updateCountdown();
    this.showQueuedClue();
    if (this.dirty) this.refresh();
    this.syncSession();
    this.scene.update(dt, state);
    if (!this.ended) this.topics.update(this.playTime);
  }

  render(frame: RenderFrame): void {
    this.scene.render(this.ctx.g, this.sim.state, this.focus, frame.time, frame.dt);
  }

  resize(view: Viewport): void {
    this.scene.resize(view);
    this.overlay.place(view.safe);
  }

  onPause(): void {
    this.sounds.pause();
  }

  onResume(): void {
    this.sounds.resume();
  }

  debugAutoplay(policy: 'win' | 'lose'): void {
    // 'win': the expert bot plans with the forecast. 'lose': the idle bot never
    // chooses, so the safe orbit A is kept and the goals stay out of reach.
    this.bot = createBot(policy === 'win' ? 'expert' : 'idle', this.ctx.seed);
    this.showHint = false;
    this.dirty = true;
  }

  destroy(): void {
    for (const disconnect of this.disconnectors) disconnect();
    this.disconnectors.length = 0;
    this.planner.destroy();
    this.overlay.destroy();
    this.sounds.destroy();
    this.scene.dispose();
  }

  // -------------------------------------------------------------------------
  // Simulation events
  // -------------------------------------------------------------------------

  private handle(event: OrbitOpsEvent, fromPlayer: boolean): void {
    const { session, haptics } = this.ctx;
    const state = this.sim.state;
    switch (event.type) {
      case 'phase':
        this.dirty = true;
        if (event.phase === 'decision') this.onDecision(event.block);
        else if (event.phase === 'verdict') this.onVerdictPhase();
        break;
      case 'block-started': {
        this.selected = event.orbit;
        this.dirty = true;
        this.showHint = false;
        if (event.steps > 0) {
          const seconds = event.steps * CONFIG.transfer.timePerStep * CONFIG.time.blockSeconds;
          this.sounds.transfer(seconds);
          this.humStopAt = this.playTime + seconds;
        }
        for (const goal of GOALS) this.tickLevels[goal] = state.busy.start[goal];
        break;
      }
      case 'auto-stay':
        session.toast(fill(TEXT['toast.autoStay'], { orbit: state.orbit }), 'warn');
        this.sounds.autoStay();
        haptics.pulse('warning');
        break;
      case 'incident':
        this.onIncident(event.kind);
        break;
      case 'orbit-unlocked':
        this.unlockedNow.push(event.orbit);
        this.dirty = true;
        break;
      case 'milestone':
        if (event.kind === 'goal-required' && event.goal !== null) {
          this.sounds.goalReached();
          haptics.pulse('success');
          // The last goal's banner is replaced by the "all four" one (see afterEvents).
          if (state.clueCount < GOALS.length) {
            session.milestone(fill(TEXT['milestone.goal'], { goal: GOAL_NAMES[event.goal] }));
          }
        } else if (event.kind === 'all-required') {
          this.allRequiredNow = true;
        } else if (event.kind === 'all-complete') {
          session.milestone(TEXT['milestone.complete']);
        }
        this.dirty = true;
        break;
      case 'clue':
        this.clueQueue.push({ goal: event.goal, clue: event.clue, at: this.playTime + CLUE_DELAY });
        break;
      case 'block-finished': {
        this.sounds.blockDone();
        const gains = gainsText(event);
        this.overlay.announce(
          fill(TEXT['announce.block'], {
            block: event.block + 1,
            gains: gains ?? TEXT['announce.none'],
          }),
        );
        if (event.block === 0) this.topics.request(topicId('instruments'), 4, this.playTime);
        this.dirty = true;
        break;
      }
      case 'warning':
        this.onWarning(event.kind, event.goal);
        break;
      case 'opportunity':
        session.toast(TEXT['toast.lightReturns'], 'good');
        break;
      case 'verdict':
        this.story = event.choice;
        this.overlay.hideClueList();
        this.overlay.showTruth(event.truth, event.choice, event.right);
        this.scene.reveal();
        this.sounds.verdict(event.right);
        haptics.pulse(event.right ? 'success' : 'tap');
        this.dirty = true;
        break;
      case 'result':
        this.finish(event.result, event.reasonId, event.score);
        break;
      case 'teach':
        if (event.topic === 'weigh-the-evidence' || event.topic === 'stays-in-orbit') break;
        this.topics.request(topicId(event.topic), TOPIC_PRIORITY[event.topic], this.playTime);
        break;
      case 'rejected':
        if (fromPlayer) session.reject(rejectText(state, event.reason, this.selected));
        break;
    }
  }

  /** Things that are said once per step even when several events caused them. */
  private afterEvents(): void {
    const { session } = this.ctx;
    const unlocked = unlockText(this.unlockedNow);
    if (unlocked !== null) {
      session.toast(unlocked, 'good');
      this.sounds.unlocked();
    }
    if (this.allRequiredNow) session.milestone(TEXT['milestone.all']);
  }

  /** A new decision opens. */
  private onDecision(block: number): void {
    this.lastCountdownSecond = -1;
    if (block !== 1 || this.topics.has(topicId('sideways-spin'))) return;
    // The forecast now shows the dark season ahead: the moment to explain why the
    // light changes. First-time players get it as the one blocking topic.
    if (this.ctx.firstPlay && this.bot === null && !this.blockingUsed) {
      this.blockingUsed = true;
      this.topics.raiseNow(topicId('sideways-spin'), this.playTime, true);
    } else {
      this.topics.request(topicId('sideways-spin'), TOPIC_PRIORITY['sideways-spin'], this.playTime);
    }
  }

  private onVerdictPhase(): void {
    const { audio, session } = this.ctx;
    const state = this.sim.state;
    this.story = null;
    this.overlay.hideClue();
    this.clueQueue.length = 0;
    this.overlay.showClueList(state);
    audio.setMusic('wonder');
    this.sounds.setDark(false);
    if (matchesRealOrder(state)) {
      session.milestone(TEXT['milestone.realPlan']);
      this.topics.request(topicId('out-of-order'), 11, this.playTime);
    }
  }

  private onIncident(kind: IncidentKind): void {
    const { session, haptics } = this.ctx;
    this.sounds.incident(kind);
    switch (kind) {
      case 'safe-mode':
        session.toast(TEXT['toast.safeMode'], 'warn');
        haptics.pulse('warning');
        break;
      case 'conjunction':
        session.toast(TEXT['toast.conjunction'], 'info');
        break;
      case 'haze':
        session.toast(TEXT['toast.haze'], 'warn');
        break;
      case 'clear-view':
        session.toast(TEXT['toast.clearView'], 'good');
        break;
      default:
        session.toast(TEXT['toast.discovery'], 'good');
        this.scene.discovery();
    }
  }

  private onWarning(kind: WarningKind, goal: GoalId | null): void {
    const { session } = this.ctx;
    const state = this.sim.state;
    switch (kind) {
      case 'xenon-empty':
        session.toast(TEXT['toast.xenonEmpty'], 'bad');
        break;
      case 'goal-at-risk':
        if (goal !== null)
          session.toast(fill(TEXT['toast.goalAtRisk'], { goal: GOAL_NAMES[goal] }), 'bad');
        break;
      case 'timer-low':
        if (state.phase === 'decision') {
          this.overlay.announce(
            fill(TEXT['status.timer'], {
              orbit: state.orbit,
              seconds: Math.ceil(state.phaseLimit - state.phaseTime),
            }),
          );
        }
        break;
      default:
        // 'xenon-low' is shown by the HUD meter, 'dark-season' by the scene (crescent,
        // chip, drone) and its topic, 'final-block' by the objective: no extra toasts.
        break;
    }
  }

  /** The session is over: the last notes, then the result for the outcome screen. */
  private finish(result: 'success' | 'failure', reasonId: string, score: number): void {
    const { session } = this.ctx;
    const state = this.sim.state;
    this.ended = true;
    this.sounds.stopHum();
    this.syncSession();
    this.topics.raiseNow(topicId('weigh-the-evidence'), this.playTime);
    if (!this.topics.has(topicId('out-of-order'))) {
      this.topics.raiseNow(topicId('out-of-order'), this.playTime);
    }
    const stats = outcomeStats(state);
    if (result === 'success') {
      session.complete({ score, stats, reasonId, outroSeconds: OUTRO_SUCCESS });
    } else {
      session.fail(reasonId, { score, stats, outroSeconds: OUTRO_FAILURE });
    }
  }

  // -------------------------------------------------------------------------
  // Player actions
  // -------------------------------------------------------------------------

  /** The player looks at an orbit (a free preview). */
  private select(orbit: Orbit): void {
    if (this.bot !== null || this.ended) return;
    const state = this.sim.state;
    if (state.phase !== 'decision' && state.phase !== 'busy') return;
    this.selected = orbit;
    this.showHint = false;
    this.sounds.select();
    this.dirty = true;
    const open = availability(state, orbit);
    if (open !== 'ok') {
      this.ctx.session.reject(
        rejectText(state, open === 'locked' ? 'orbit-locked' : 'no-xenon', orbit),
      );
      if (open === 'locked') {
        this.topics.request(topicId('safety-gate'), TOPIC_PRIORITY['safety-gate'], this.playTime);
      }
    }
    // The preview is visible in the same frame (the DOM is updated now, not next step).
    this.refresh();
  }

  private selectStory(story: Story): void {
    if (this.bot !== null || this.ended || this.sim.state.phase !== 'verdict') return;
    this.story = story;
    this.sounds.select();
    this.refresh();
  }

  /** Fly the selected orbit, or give the selected verdict. */
  private confirm(): void {
    if (this.bot !== null || this.ended) return;
    const { session, haptics } = this.ctx;
    const state = this.sim.state;
    if (state.phase === 'decision') {
      if (this.pendingOrbit !== null) return;
      const open = availability(state, this.selected);
      if (open !== 'ok') {
        session.reject(
          rejectText(state, open === 'locked' ? 'orbit-locked' : 'no-xenon', this.selected),
        );
        return;
      }
      this.pendingOrbit = this.selected;
      this.sounds.commit();
      haptics.pulse('tap');
    } else if (state.phase === 'busy') {
      session.reject(TEXT['reject.busy']);
    } else if (state.phase === 'verdict') {
      if (this.story === null) {
        session.reject(TEXT['reject.pickStory']);
        return;
      }
      if (this.pendingVerdict !== null) return;
      this.pendingVerdict = this.story;
      this.sounds.commit();
      haptics.pulse('tap');
    }
  }

  private pick(index: number): void {
    const phase = this.sim.state.phase;
    if (phase === 'verdict') {
      const story = STORIES[index];
      if (story !== undefined) this.selectStory(story);
      return;
    }
    const orbit = ORBITS[index];
    if (orbit !== undefined) this.select(orbit);
  }

  private readonly onOrbitA = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.select('A');
  };
  private readonly onOrbitB = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.select('B');
  };
  private readonly onOrbitC = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.select('C');
  };
  private readonly onOrbitD = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.select('D');
  };
  private readonly onPick1 = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.pick(0);
  };
  private readonly onPick2 = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.pick(1);
  };
  private readonly onPick3 = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.pick(2);
  };
  private readonly onPick4 = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.pick(3);
  };
  private readonly onStoryCore = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.selectStory('core');
  };
  private readonly onStoryUnmelted = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.selectStory('unmelted');
  };
  private readonly onStoryMixed = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.selectStory('mixed');
  };
  private readonly onFly = (event: ActionEvent): void => {
    if (event.phase !== 'release') this.confirm();
  };
  /** Enter: a focused button gets Enter as its own click, so the key only acts elsewhere. */
  private readonly onFlyKey = (event: ActionEvent): void => {
    if (event.phase === 'release' || this.planner.hasFocus()) return;
    if (this.overlay.el.contains(document.activeElement)) return;
    this.confirm();
  };
  /** V: jump to the story cards. */
  private readonly onVerdictKey = (event: ActionEvent): void => {
    if (event.phase === 'release' || this.sim.state.phase !== 'verdict') return;
    this.planner.storyButton(this.story ?? 'core').focus();
  };
  /** A tap on a ring picks that orbit. */
  private readonly onPointerDown = (sample: PointerSample): void => {
    const orbit = this.scene.ringAt(sample.x, sample.y);
    if (orbit !== null) this.select(orbit);
  };

  // -------------------------------------------------------------------------
  // Keeping the screen and the HUD in step
  // -------------------------------------------------------------------------

  /** Updates the planner, the scene focus, the chips and the labels after a change. */
  private refresh(): void {
    const state = this.sim.state;
    const { canvas, session } = this.ctx;
    this.dirty = false;
    for (const orbit of ORBITS) previewBlock(state, orbit, this.previews[orbit]);
    const planning = state.phase === 'decision' || state.phase === 'busy';
    const deciding = state.phase === 'decision';
    const selectedPreview = this.previews[this.selected];
    const open = availability(state, this.selected);

    this.planner.setMode(planning ? 'plan' : 'verdict');
    this.planner.setTimeline(state, planning ? this.selected : null);
    this.planner.setGoalValues(state.goals);
    this.planner.setOrbits(
      state,
      this.previews,
      planning ? this.selected : null,
      planningBlock(state),
    );
    this.planner.setPreview(state.goals, deciding && open === 'ok' ? selectedPreview.gains : null);
    this.planner.setStatus(
      this.showHint && deciding
        ? { main: TEXT['hint.first'], note: null, kind: null }
        : statusParts(state, this.selected, selectedPreview, this.story),
    );
    const fly = flyText(state, this.selected, this.story);
    this.planner.setFly(fly.label, fly.enabled && this.bot === null && !this.ended);
    if (!planning) this.planner.setVerdict(state, this.story);

    const focus = this.focus;
    focus.selected = planning ? this.selected : null;
    focus.selectedOpen = open === 'ok';
    for (const orbit of ORBITS) focus.locked[orbit] = availability(state, orbit) === 'locked';

    const sunlight = targetSunlight(state);
    const chipBlock = planning ? state.block : Math.max(0, state.block - 1);
    this.overlay.setChips(monthsLabel(chipBlock), percent(sunlight), isDark(sunlight));
    setAttr(canvas, 'aria-label', sceneLabel(state, sunlight));
    session.setObjective(objectiveText(state));
    this.sounds.setDark(planning && isDark(sunlight));
  }

  /** Meters, progress and score: only when a value changed. */
  private syncSession(): void {
    const { session } = this.ctx;
    const state = this.sim.state;
    if (state.xenon !== this.shownXenon) {
      this.shownXenon = state.xenon;
      session.setResource('xenon', state.xenon);
    }
    if (state.progress !== this.shownProgress) {
      this.shownProgress = state.progress;
      session.setProgress(state.progress);
    }
    if (state.score !== this.shownScore) {
      this.shownScore = state.score;
      session.setScore(state.score);
    }
  }

  /** The decision countdown in the planner, with soft ticks in the last seconds. */
  private updateCountdown(): void {
    const state = this.sim.state;
    if (state.phase !== 'decision' || this.ended) {
      this.planner.setCountdown(-1, null);
      return;
    }
    const left = Math.max(0, state.phaseLimit - state.phaseTime);
    const fraction = state.phaseLimit > 0 ? left / state.phaseLimit : 0;
    this.planner.setCountdown(fraction, left <= TIMER_VISIBLE ? left : null);
    const second = Math.ceil(left);
    if (second !== this.lastCountdownSecond) {
      this.lastCountdownSecond = second;
      if (second > 0 && second <= TICK_FROM && this.bot === null) this.sounds.countdown();
    }
  }

  /** Soft ticks while the goal bars grow during a block. */
  private tickGoals(goals: Readonly<Goals>): void {
    for (let i = 0; i < GOALS.length; i++) {
      const goal = GOALS[i] as GoalId;
      if (goals[goal] - this.tickLevels[goal] >= TICK_POINTS) {
        this.tickLevels[goal] = goals[goal];
        this.sounds.tick(i, goals[goal], this.playTime);
      }
    }
  }

  /** Shows the next clue card when its moment has come, and hides an old one. */
  private showQueuedClue(): void {
    // A card whose explanation the player has opened stays until they close it.
    if (this.overlay.clueVisible && this.playTime >= this.clueHideAt && !this.overlay.clueOpen) {
      this.overlay.hideClue();
    }
    const next = this.clueQueue[0];
    if (next === undefined || this.playTime < next.at || this.overlay.clueVisible) return;
    this.clueQueue.shift();
    if (this.sim.state.phase === 'verdict' || this.sim.state.phase === 'over') return;
    this.overlay.showClue(next.goal, next.clue);
    this.clueHideAt = this.playTime + CLUE_SECONDS;
    this.sounds.clue();
    this.scene.celebrate();
  }
}
