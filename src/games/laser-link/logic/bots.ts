/**
 * LASER LINK - scripted players ("bots").
 *
 * The bots play the simulation exactly like a person would: once per step they look
 * at the state and answer with an Input. They exist to PROVE things about the rules
 * before any pixel is drawn (see balance.test.ts):
 *
 *   expert    plays near-optimally: the game can be won, on every seed
 *   casual    a plausible first-time player: the game is fair, not trivial
 *   careless  ignores the lesson (never aims ahead): the lesson is really needed
 *   idle      never touches anything: doing nothing never wins
 *
 * How each bot behaves is set by the numbers in CONFIG.bots (config.ts).
 *
 * Rules for bot code:
 * - Only use what a player can see: the receiver, the beam, the HUD numbers. The
 *   exact lead target (leadTarget) is the ghost marker of the assist mode; only the
 *   expert may read it.
 * - Randomness comes from the bot's own seeded generator, never from Math.random(),
 *   so a bot session can be replayed exactly.
 * - No Math.sin / Math.exp / rng.gaussian: their last digit may differ between
 *   browsers, which would make the same seed play out differently.
 */

import { FIXED_DT, type Rng } from '@/engine/api';
import { clamp } from '@/engine/math';
import { createRng } from '@/engine/rng';
import { CONFIG } from './config';
import {
  type Input,
  type LaserLinkSim,
  leadTarget,
  type PassPlan,
  pointingOffset,
  receiverX,
} from './sim';

/** The four scripted players. */
export type BotPolicy = 'expert' | 'casual' | 'careless' | 'idle';

/** All policies, strongest first. */
export const BOT_POLICIES: readonly BotPolicy[] = ['expert', 'casual', 'careless', 'idle'];

/**
 * A bot: call it once before every step with the simulation and pass the result
 * to sim.step(). The returned object is reused between calls; do not keep it.
 */
export type Bot = (sim: LaserLinkSim) => Input;

const SQRT_3 = Math.sqrt(3);

/**
 * A random number shaped like a bell curve around 0 with a spread of 1: the sum of
 * four evenly spread numbers. (rng.gaussian() is avoided because it uses Math.log
 * and Math.cos, whose last digit may differ between browsers.)
 */
function bell(rng: Rng): number {
  return (rng.next() + rng.next() + rng.next() + rng.next() - 2) * SQRT_3;
}

/**
 * The next value of a slowly wandering wobble (a random walk that is pulled back
 * towards 0). `size` is its typical distance from 0, `seconds` how quickly it changes.
 */
function wander(current: number, size: number, seconds: number, rng: Rng): number {
  const pull = FIXED_DT / seconds;
  return current * (1 - pull) + size * Math.sqrt(2 * pull) * bell(rng);
}

/** The step a hand makes towards a target: a fixed share of the gap per step. */
function handStep(aim: number, target: number, handSeconds: number): number {
  return (clamp(target, -1, 1) - aim) * Math.min(1, FIXED_DT / handSeconds);
}

/**
 * Where the receiver was `ago` seconds ago. A player cannot have seen the receiver
 * of a pass before that pass was announced, so the look-back stops at the lead-in.
 */
function receiverSeen(pass: PassPlan, passTime: number, ago: number): number {
  return receiverX(pass, Math.max(passTime - ago, -CONFIG.pass.leadInSeconds));
}

/**
 * Expert: aims at the lead target with a small lag and a little hand wobble, and
 * cancels the spacecraft's pointing drift by comparing the beam with the aim.
 */
function createExpert(rng: Rng): Bot {
  const tuning = CONFIG.bots.expert;
  const input: Input = { aimDelta: 0 };
  let wobble = 0;
  return (sim) => {
    const state = sim.state;
    input.aimDelta = 0;
    if (state.phase === 'over') return input;
    wobble = wander(wobble, tuning.noise, tuning.noiseSeconds, rng);
    // What a player sees: the beam leaves the spacecraft beside the aim marker.
    const drift = state.firePosition - state.aim;
    const target = leadTarget(state.pass, state.passTime + FIXED_DT) - drift + wobble;
    input.aimDelta = handStep(state.aim, target, tuning.handSeconds);
    return input;
  };
}

/**
 * Casual: a plausible first-time player. Follows the receiver with a reaction
 * delay, leads by "recent speed x the lead time learnt so far", adapts that lead
 * only gradually when the light-time grows, corrects the pointing drift late and
 * incompletely, and loses concentration now and then.
 */
function createCasual(rng: Rng): Bot {
  const tuning = CONFIG.bots.casual;
  const input: Input = { aimDelta: 0 };

  // Who is playing: one overall ability, and traits that scatter around it.
  const ability = rng.next();
  const trait = (range: { readonly weakest: number; readonly strongest: number }): number => {
    const level = clamp(ability + tuning.traitSpread * (rng.next() - 0.5), 0, 1);
    return range.weakest + (range.strongest - range.weakest) * level;
  };
  const reactionSeconds = trait(tuning.reactionSeconds);
  const noise = trait(tuning.noise);
  const leadSkill = trait(tuning.leadSkill);
  const learnSeconds = trait(tuning.learnSeconds);
  const driftGain = trait(tuning.driftGain);
  const driftSeconds = trait(tuning.driftSeconds);
  const lapseEverySeconds = trait(tuning.lapseEverySeconds);
  const lapseSeconds = trait(tuning.lapseSeconds);

  // No two lapses are alike: each time is stretched or shortened at random.
  const least = 1 - tuning.lapseJitter;
  const most = 1 + tuning.lapseJitter;

  let passSeen = 0;
  /** Seconds the player currently leads by; starts at 0 (no idea of leading yet). */
  let leadSeconds = 0;
  let leadGoal = 0;
  /** The pointing drift the player believes to see; trails behind the real one. */
  let driftBelief = 0;
  let wobble = 0;
  let lapseIn = lapseEverySeconds * rng.range(least, most);
  let lapseLeft = 0;

  return (sim) => {
    const state = sim.state;
    input.aimDelta = 0;
    if (state.phase === 'over') return input;
    const pass = state.pass;

    if (pass.passNumber !== passSeen) {
      // A new pass: the lead learnt so far is kept (habit), the goal is new.
      passSeen = pass.passNumber;
      const jitter = tuning.leadSkillJitter * (2 * rng.next() - 1);
      leadGoal = pass.lightTime * (leadSkill + jitter);
    }

    // The lead is corrected by watching where pulses land, so learning starts when
    // the first pulses of the pass have arrived.
    if (state.phase === 'pass' && state.passTime > pass.lightTime) {
      leadSeconds += (leadGoal - leadSeconds) * (FIXED_DT / learnSeconds);
    }
    driftBelief += (state.firePosition - state.aim - driftBelief) * (FIXED_DT / driftSeconds);
    wobble = wander(wobble, noise, tuning.noiseSeconds, rng);

    // Attention: counts down to the next lapse, then the hand rests for a moment.
    if (lapseLeft > 0) {
      lapseLeft -= FIXED_DT;
      return input;
    }
    lapseIn -= FIXED_DT;
    if (lapseIn <= 0) {
      lapseIn = lapseEverySeconds * rng.range(least, most);
      lapseLeft = lapseSeconds * rng.range(least, most);
      return input;
    }

    // Aim = where the receiver was seen + its recent speed x (own delay + lead),
    // shifted against the drift the player believes to see.
    const seen = receiverSeen(pass, state.passTime, reactionSeconds);
    const before = receiverSeen(pass, state.passTime, reactionSeconds + tuning.speedWindowSeconds);
    const speed = (seen - before) / tuning.speedWindowSeconds;
    const target =
      seen + speed * (reactionSeconds + leadSeconds) - driftGain * driftBelief + wobble;
    input.aimDelta = handStep(state.aim, target, tuning.handSeconds);
    return input;
  };
}

/**
 * Careless: follows the receiver well but always aims straight at where it is NOW.
 * This is the mistake the game teaches about, so this bot must not get far.
 */
function createCareless(rng: Rng): Bot {
  const tuning = CONFIG.bots.careless;
  const input: Input = { aimDelta: 0 };
  let wobble = 0;
  return (sim) => {
    const state = sim.state;
    input.aimDelta = 0;
    if (state.phase === 'over') return input;
    wobble = wander(wobble, tuning.noise, tuning.noiseSeconds, rng);
    const target = receiverX(state.pass, state.passTime) + wobble;
    input.aimDelta = handStep(state.aim, target, tuning.handSeconds);
    return input;
  };
}

/** Idle: never moves the aim. */
function createIdle(): Bot {
  const input: Input = { aimDelta: 0 };
  return () => input;
}

/**
 * A perfect player for tests and demos, NOT one of the four fair bots: it reads the
 * exact lead target and the exact pointing drift from the pass plan, which no
 * person can see, and puts the aim exactly where the next pulse has to go. Every
 * pulse it fires hits (unless a cloud is in the way), which proves that a seed is
 * winnable and shows the fastest possible download.
 */
export function createOracle(): Bot {
  const input: Input = { aimDelta: 0 };
  return (sim) => {
    const state = sim.state;
    input.aimDelta = 0;
    if (state.phase === 'over') return input;
    // The next pulse leaves during the coming step, so aim for that moment.
    const fireTime = state.passTime + FIXED_DT;
    const target = leadTarget(state.pass, fireTime) - pointingOffset(state.pass, fireTime);
    input.aimDelta = clamp(target, -1, 1) - state.aim;
    return input;
  };
}

/**
 * Creates a scripted player. The same policy and seed always give the same bot;
 * its random numbers are independent of the simulation's.
 */
export function createBot(policy: BotPolicy, seed: number): Bot {
  const rng = createRng(seed).fork(`laser-link/bot-${policy}`);
  switch (policy) {
    case 'expert':
      return createExpert(rng);
    case 'casual':
      return createCasual(rng);
    case 'careless':
      return createCareless(rng);
    case 'idle':
      return createIdle();
  }
}
