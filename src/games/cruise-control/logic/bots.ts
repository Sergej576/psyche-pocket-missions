/**
 * CRUISE CONTROL - scripted players.
 *
 * Bots play the simulation the way a person would: they look at the state and
 * answer with an Input. The balance tests let them play hundreds of sessions to
 * prove that the game is winnable (expert), fair to a first-time player (casual),
 * and that ignoring the lesson really loses (careless, idle).
 *
 * Rules for writing a bot:
 *   - Use only what a player can see. Entries of `state.opportunities`,
 *     `state.conjunctions` and `state.storms` that are still 'upcoming' or 'hidden'
 *     are the future and must not be read.
 *   - Randomness comes from the bot's own seeded stream, never from the browser's random numbers.
 *   - A bot keeps its memory in its own closure, so two bots never share anything.
 */

import type { Rng } from '@/engine/api';
import { createRng } from '@/engine/rng';
import { CONFIG } from './config';
import type { CruiseControlSim, Input, State } from './sim';
import {
  createInput,
  enginePowerAt,
  heaterPowerAt,
  holdInput,
  lowReserveKg,
  MAX_HEATERS,
  MAX_THROTTLE,
  pendingCorrectionKg,
  sunDistanceAt,
  warmthRateAt,
} from './sim';

/** The four scripted players. */
export type BotPolicy = 'expert' | 'casual' | 'careless' | 'idle';

/** All policies, in the order used by reports. */
export const BOT_POLICIES: readonly BotPolicy[] = ['expert', 'casual', 'careless', 'idle'];

/**
 * A bot: call it once per step with the simulation and pass the result to
 * `sim.step()`. The returned Input object is reused between calls.
 */
export type Bot = (sim: CruiseControlSim) => Input;

/** How the expert plays. All values are gameplay values of the bot, not rules of the game. */
const EXPERT = {
  /** Seconds between two looks at the power panel. */
  planSeconds: 0.2,
  /** Seconds until it reacts to an alarm (shortest, longest). */
  reactionSeconds: [0.5, 1.2],
  /** Months of thrusting between two check-ins: short enough to keep the fix fresh. */
  checkInEveryMonths: 3,
  /** While coasting only the recorder matters: check in this often, and only with this much data. */
  coastCheckInMonths: 4,
  coastCheckInData: 10,
  /** Check in at once when the recorder is this full (fraction of its capacity). */
  recorderTrigger: 0.82,
  /**
   * Shortly before a blackout or the flyby lock it waits for that moment instead of
   * checking in twice: this many months ahead, while the fix is still above holdOffFix.
   */
  holdOffMonths: 1.6,
  holdOffFix: 0.35,
  /** Checks in right before a blackout only when the last check-in is at least this old. */
  blackoutCheckInGapMonths: 1.2,
  /** "Right before" a blackout: the check-in is started so that it ends at most this long before it. */
  blackoutLeadMonths: 0.3,
  /** While the flyby locks the engine, check-ins are free: it repeats them when the last one is this old. */
  flybyCheckInGapMonths: 0.7,
  /** Safety margin for anything that has to be finished before a fixed moment. */
  timingMarginMonths: 0.03,
  /** The last downlink before arrival is started within this window before the last possible moment. */
  finalDownlinkWindowMonths: 0.12,
  /** Stops thrusting once the estimated arrival is this many months ahead of the on-time month. */
  etaMarginMonths: 0.1,
  /** Xenon kept above the low-reserve line, in kg. */
  xenonMarginKg: 15,
  /** ... unless the arrival estimate is closer than this to the deadline. */
  deadlineMarginMonths: 0.5,
  /** Draws on the battery for an uncaptured opportunity only while the charge is above this. */
  scienceBatteryFloor: 68,
  /** Leaves spare power to the battery while the charge is below this. */
  rechargeBelow: 85,
  /** With a storm on its way and the charge below this, it throttles down to charge. */
  stormBattery: 62,
  /** Warmth it wants to have left on arrival. */
  warmthMargin: 12,
  /** Half-width of the thermostat's dead band. */
  warmthBand: 3,
  /** Below this warmth the heaters go to high whatever the plan says. */
  warmthEmergency: 18,
  /**
   * Spare power goes to the heaters: switched on when the warmth has dropped
   * below the first value, off again when it has recovered to the second.
   */
  topUpBelow: 93,
  topUpUntil: 99.5,
  /** Seconds it waits before turning the heaters up again: nobody flips a switch all the time. */
  heaterDwellSeconds: 2,
  /** Power it leaves unused, in kW, so that the fading sunlight does not cause a deficit between two looks. */
  powerMarginKw: 0.03,
  /** Sends the recorder home before arrival when it holds more than this. */
  finalDownlinkData: 2,
} as const;

/** How the casual first-time player behaves. Gameplay values of the bot. */
const CASUAL = {
  /** Personal slowness factor, drawn once per session (shortest, longest). */
  paceRange: [0.85, 1.5],
  /** Seconds until it reacts to something new: "1 to 2 months" at normal pace. */
  reactionSeconds: [2.6, 5.2],
  /** Seconds it spends reading the screen before touching anything. */
  firstLookSeconds: [3, 7],
  /** The first touch sets the throttle to one of these steps; later looks raise it one step at a time. */
  firstThrottle: [2, 4],
  /** Chance that it starts timidly, never above throttle 3, and until which month (earliest, latest). */
  timidChance: 0.35,
  timidUntilMonth: [6, 20],
  /** Months between check-ins (shortest, longest). */
  checkInEveryMonths: [4, 6],
  /** Chance that it notices a science opportunity while the instruments are off. */
  noticeChance: 0.72,
  /** Chance that it switches the instruments off again after an opportunity. */
  tidyChance: 0.35,
  /** Chance that it remembers to check in before the Mars flyby. */
  flybyCheckInChance: 0.65,
  /** Chance that it prepares for an announced solar storm. */
  stormPrepChance: 0.6,
  /** Battery charge it tries to reach before a storm. */
  stormBattery: 65,
  /**
   * Chance that it remembers to send the recorder home before arrival, how many
   * months ahead the thought comes, and how much data makes it worth a thought.
   */
  finalDownlinkChance: 0.6,
  finalDownlinkMonths: 1.6,
  finalDownlinkData: 5,
  /**
   * Reacting late to the fading sunlight: a throttle setting that was fine a while
   * ago is left alone until the battery charge has dropped below a personal worry
   * level, drawn once per session (lowest, highest).
   */
  batteryWorry: [5, 65],
  /** After a safe mode the lesson is learned: the worry level is at least this. */
  batteryWorryAfterSafeMode: 70,
  /** Below this battery charge it throttles down one step further to recharge. */
  rechargeBelow: 30,
  /** Below this battery charge it switches something off when not even the basics fit the budget. */
  shedBelow: 50,
  /** Chance per look that it leaves the throttle one step too low. */
  slipChance: 0.08,
  /** Heaters: high below, at least low below, off above these warmth values. */
  heatHighBelow: 40,
  heatLowBelow: 62,
  heatOffAbove: 88,
  /** Stops the engine when less than this fraction of the xenon is left. */
  xenonPanicFraction: 0.06,
  /** Stops thrusting once the estimated arrival is this many months ahead of the on-time month. */
  etaMarginMonths: 0.3,
} as const;

/** How the careless player behaves. Gameplay values of the bot. */
const CARELESS = {
  /** Seconds until it presses the big flashing "backup line" button (shortest, longest). */
  reactionSeconds: [2.6, 7.8],
} as const;

/**
 * The settings of the bots, exposed so that tuning scripts and tests can look at
 * them. They describe players, not rules: changing them changes how well the bots
 * play, never what the game allows.
 */
export const BOT_SETTINGS = { expert: EXPERT, casual: CASUAL, careless: CARELESS } as const;

/**
 * Creates a scripted player.
 *
 * @param policy  'expert'   plays near-optimally: highest throttle that fits the solar
 *                           budget, heaters by need, regular check-ins, science during
 *                           opportunities, quick reactions.
 *                'casual'   a plausible first-time player: the same ideas, but late,
 *                           with small mistakes and missed opportunities.
 *                'careless' ignores the lesson: full throttle always, never checks in,
 *                           never touches heaters or science.
 *                'idle'     never touches anything.
 * @param seed    Seed of the bot's own randomness (reaction times, mistakes).
 */
export function createBot(policy: BotPolicy, seed: number): Bot {
  const rng = createRng(seed).fork(`cruise-control/bot/${policy}`);
  switch (policy) {
    case 'expert':
      return createExpert(rng);
    case 'casual':
      return createCasual(rng);
    case 'careless':
      return createCareless(rng);
    default:
      return createIdle();
  }
}

// ---------------------------------------------------------------------------
// What a player can see
// ---------------------------------------------------------------------------

/** True while at least one science opportunity is open. */
function anyOpportunityOpen(s: State): boolean {
  for (let i = s.cursors.opportunityFirst; i < s.cursors.opportunityNext; i++) {
    if (s.opportunities[i]?.status === 'open') return true;
  }
  return false;
}

/** True while an open science opportunity has not been captured yet. */
function uncapturedOpportunityOpen(s: State): boolean {
  for (let i = s.cursors.opportunityFirst; i < s.cursors.opportunityNext; i++) {
    const item = s.opportunities[i];
    if (item !== undefined && item.status === 'open' && !item.captured) return true;
  }
  return false;
}

/** Months until the announced solar conjunction starts; Infinity when none is announced. */
function monthsToAnnouncedConjunction(s: State): number {
  const next = s.conjunctions[s.cursors.conjunction];
  if (next === undefined || next.status !== 'announced') return Number.POSITIVE_INFINITY;
  return next.startMonth - s.month;
}

/** Month in which the announced solar storm hits; -1 when none is announced. */
function announcedStormMonth(s: State): number {
  const next = s.storms[s.cursors.storm];
  if (next === undefined || next.status !== 'announced') return -1;
  return next.month;
}

/** The highest throttle step whose power fits into `budgetKw`. */
function throttleFitting(budgetKw: number): number {
  let throttle = MAX_THROTTLE;
  while (throttle > 0 && enginePowerAt(throttle) > budgetKw) throttle--;
  return throttle;
}

// ---------------------------------------------------------------------------
// idle
// ---------------------------------------------------------------------------

function createIdle(): Bot {
  const input = createInput();
  return () => input;
}

// ---------------------------------------------------------------------------
// careless
// ---------------------------------------------------------------------------

function createCareless(rng: Rng): Bot {
  const input = createInput();
  input.throttle = MAX_THROTTLE;
  const reaction = rng.range(CARELESS.reactionSeconds[0], CARELESS.reactionSeconds[1]);
  let switchAt = -1;
  return (sim) => {
    const s = sim.state;
    input.switchLine = false;
    // The one thing even a careless player does: press the button the game asks for.
    if (s.anomaly.status === 'active' && !s.safeMode.active) {
      if (switchAt < 0) switchAt = s.seconds + reaction;
      else if (s.seconds >= switchAt) input.switchLine = true;
    }
    return input;
  };
}

// ---------------------------------------------------------------------------
// expert
// ---------------------------------------------------------------------------

function createExpert(rng: Rng): Bot {
  const input = createInput();
  const reaction = rng.range(EXPERT.reactionSeconds[0], EXPERT.reactionSeconds[1]);
  /** Second at which it answers the pressure anomaly (-1: no alarm seen). */
  let switchAt = -1;
  /** Second of the next look at the power panel. */
  let nextPlan = 0;
  /** Levels chosen at the last look. */
  let throttle = 0;
  let heaters = 0;
  let science = false;
  /** Heater level the thermostat asks for. */
  let heatNeed = 0;
  /** True while spare power is being used to top up the warmth. */
  let toppingUp = false;
  /** Second at which the heaters were last turned up. */
  let heatersRaisedAt = Number.NEGATIVE_INFINITY;
  /** True while the plan is to keep thrusting. */
  let wantThrust = true;

  /** Decides throttle, heaters and science for the present power budget. */
  function plan(s: State): void {
    const power = CONFIG.power;
    const clock = CONFIG.clock;
    const solar = s.solarPower - EXPERT.powerMarginKw;

    // --- Thrust: push until the arrival estimate is on time, then save xenon.
    // Before the flyby the estimate does not contain Mars's free push yet, and
    // thrust is at its most valuable, so it always thrusts then.
    const flybyAhead = s.flyby.stage !== 'done' && s.flyby.stage !== 'departing';
    wantThrust = flybyAhead || s.etaMonth > clock.onTimeMonth - EXPERT.etaMarginMonths;
    const reserve = lowReserveKg() + pendingCorrectionKg(s) + EXPERT.xenonMarginKg;
    if (s.xenon <= reserve && s.etaMonth <= clock.deadlineMonth - EXPERT.deadlineMarginMonths) {
      wantThrust = false;
    }

    // --- Warmth: let the reserve sag as far as is safe. The floor is what it
    // takes to reach the asteroid with the heaters on low from here on.
    const monthsLeft = Math.max(0, Math.min(s.etaMonth, clock.deadlineMonth) - s.month);
    const lossNow = Math.max(0, -warmthRateAt(s.sunDistance, 1, 0));
    const lossAtArrival = Math.max(0, -warmthRateAt(sunDistanceAt(1), 1, 0));
    const floor = EXPERT.warmthMargin + (monthsLeft * (lossNow + lossAtArrival)) / 2;
    if (s.warmth < EXPERT.warmthEmergency) heatNeed = MAX_HEATERS;
    else if (s.warmth < floor - EXPERT.warmthBand) heatNeed = 1;
    else if (s.warmth > floor + EXPERT.warmthBand) heatNeed = 0;
    else if (heatNeed > 1) heatNeed = 1;

    // --- Science: an uncaptured opportunity comes before the last throttle step.
    const recorderFull = s.recorder >= CONFIG.science.recorderCapacity - 0.5;
    science = !recorderFull && uncapturedOpportunityOpen(s);

    // --- Throttle: the highest step that fits the solar budget. The battery is
    // only touched briefly for an opportunity, and never with a storm on its way.
    const stormMonth = announcedStormMonth(s);
    const base =
      power.flightSystemsKw +
      heaterPowerAt(heatNeed) +
      (science ? power.scienceKw : 0) +
      (s.checkIn.active ? power.radioKw : 0);
    let budget = solar - base;
    if (science && stormMonth < 0 && s.battery > EXPERT.scienceBatteryFloor) {
      budget += power.scienceKw;
    }
    throttle = wantThrust ? throttleFitting(budget) : 0;
    if (stormMonth >= 0 && s.battery < EXPERT.stormBattery && throttle > 0) throttle -= 1;

    // --- Spare power, in order of value: science (even the trickle adds up), then
    // warmth for later.
    let spare = solar - base - enginePowerAt(throttle);
    let wanted = heatNeed;
    if (s.warmth < EXPERT.topUpBelow) toppingUp = true;
    else if (s.warmth >= EXPERT.topUpUntil) toppingUp = false;
    if (s.battery >= EXPERT.rechargeBelow) {
      if (!science && !recorderFull && spare >= power.scienceKw) {
        science = true;
        spare -= power.scienceKw;
      }
      if (toppingUp) {
        while (wanted < MAX_HEATERS && spare >= heaterPowerAt(wanted + 1) - heaterPowerAt(wanted)) {
          spare -= heaterPowerAt(wanted + 1) - heaterPowerAt(wanted);
          wanted += 1;
        }
      }
    }
    // Turning the heaters down is always safe; turning them up again waits a
    // moment, unless the thermostat itself asks for it.
    if (wanted > heaters && wanted > heatNeed) {
      if (s.seconds - heatersRaisedAt < EXPERT.heaterDwellSeconds)
        wanted = Math.max(heaters, heatNeed);
    }
    if (wanted > heaters) heatersRaisedAt = s.seconds;
    heaters = wanted;
  }

  /** Decides whether to start a check-in in this step. */
  function wantsCheckIn(s: State): boolean {
    if (s.checkIn.active || s.inConjunction) return false;
    const duration = CONFIG.navigation.checkInMonths;
    const month = s.month;

    // Never start a check-in that the next blackout would cut off.
    const margin = EXPERT.timingMarginMonths;
    const toBlackout = monthsToAnnouncedConjunction(s);
    if (toBlackout < duration + margin) return false;

    // Last chance to send the recorder home: data on board at arrival does not count.
    const toArrival = s.etaMonth - month;
    if (toArrival <= duration + margin + EXPERT.finalDownlinkWindowMonths) {
      return toArrival > duration + margin && s.recorder > EXPERT.finalDownlinkData;
    }

    const since = month - s.checkIn.lastMonth;

    // Around the flyby the engine is locked off anyway: check-ins cost no thrust.
    // The one before the flyby also earns the full gravity-assist bonus.
    if (s.flyby.stage === 'aiming') {
      return since > EXPERT.flybyCheckInGapMonths && month + duration < CONFIG.flyby.month - margin;
    }
    if (s.flyby.stage === 'departing') {
      return (
        since > EXPERT.flybyCheckInGapMonths && month + duration < CONFIG.flyby.lockToMonth - margin
      );
    }

    // Enter a blackout with a fresh fix, unless the last check-in was only just done.
    if (toBlackout <= duration + EXPERT.blackoutLeadMonths) {
      return since > EXPERT.blackoutCheckInGapMonths;
    }

    if (s.recorder >= EXPERT.recorderTrigger * CONFIG.science.recorderCapacity) return true;

    // Hold off when a better moment is about to come: every check-in costs thrust.
    const toFlybyLock =
      s.flyby.stage === 'announced' ? CONFIG.flyby.lockFromMonth - month : Number.POSITIVE_INFINITY;
    if (
      (toBlackout < EXPERT.holdOffMonths || toFlybyLock < EXPERT.holdOffMonths) &&
      s.navFix > EXPERT.holdOffFix
    ) {
      return false;
    }

    // The regular rhythm. While coasting a stale fix costs nothing, so only data matters.
    if (wantThrust) return since >= EXPERT.checkInEveryMonths;
    return since >= EXPERT.coastCheckInMonths && s.recorder >= EXPERT.coastCheckInData;
  }

  return (sim) => {
    const s = sim.state;
    input.checkIn = false;
    input.switchLine = false;
    if (s.ended) return input;
    // Safe mode: every control is locked, so ask for nothing.
    if (s.safeMode.active) {
      nextPlan = 0;
      return holdInput(s, input);
    }

    // Even an expert needs a moment to take in the screen at the start.
    if (s.seconds < reaction) return input;

    if (s.anomaly.status === 'active') {
      if (switchAt < 0) switchAt = s.seconds + reaction;
      else if (s.seconds >= switchAt) input.switchLine = true;
    }

    if (s.seconds >= nextPlan) {
      nextPlan = s.seconds + EXPERT.planSeconds;
      plan(s);
    }
    if (wantsCheckIn(s)) input.checkIn = true;

    // A locked throttle cannot be moved: leave it alone until the lock is gone.
    input.throttle = s.engineLock === 'none' ? throttle : s.throttle;
    input.heaters = heaters;
    input.science = science;
    return input;
  };
}

// ---------------------------------------------------------------------------
// casual
// ---------------------------------------------------------------------------

function createCasual(rng: Rng): Bot {
  const input = createInput();
  const pace = rng.range(CASUAL.paceRange[0], CASUAL.paceRange[1]);
  /** A fresh reaction time in seconds. */
  function delay(): number {
    return rng.range(CASUAL.reactionSeconds[0], CASUAL.reactionSeconds[1]) * pace;
  }

  /** The controls as this player has left them. */
  let throttle = 0;
  let heaters = 0;
  let science = false;

  /** Second of the next look at the power panel; the first one comes after reading the screen. */
  let nextLook = rng.range(CASUAL.firstLookSeconds[0], CASUAL.firstLookSeconds[1]) * pace;
  /** Until this month it does not dare to use full throttle (0: not timid). */
  const timidUntil = rng.chance(CASUAL.timidChance)
    ? rng.range(CASUAL.timidUntilMonth[0], CASUAL.timidUntilMonth[1])
    : 0;
  /** Seconds at which pending intentions are carried out (-1: none). */
  let switchAt = -1;
  let scienceOnAt = -1;
  let scienceOffAt = -1;
  let extraCheckInAt = -1;
  /** Month of the next routine check-in. */
  let nextCheckInMonth = rng.range(CASUAL.checkInEveryMonths[0], CASUAL.checkInEveryMonths[1]);
  /** What it has already noticed. */
  let opportunitiesSeen = 0;
  let opportunitiesClosedSeen = 0;
  let flybySeen = false;
  let stormsSeen = 0;
  let finalDownlinkConsidered = false;
  /** Month until which it tries to charge the battery for a storm (-1: not preparing). */
  let stormPrepUntil = -1;
  let wasInSafeMode = false;
  /** Battery charge below which this player starts to care about a power deficit. */
  let batteryWorry = rng.range(CASUAL.batteryWorry[0], CASUAL.batteryWorry[1]);
  /** What it last saw of the check-in, to notice one that was cut off. */
  let checkInRunning = false;
  let checkInsDone = 0;
  /** False until the first touch of the throttle; rampedUp once it has reached what fits. */
  let started = false;
  let rampedUp = false;

  /** A look at the power panel: heaters by warning, then the throttle that seems to fit. */
  function look(s: State): void {
    const power = CONFIG.power;

    if (s.warmth < CASUAL.heatHighBelow) heaters = MAX_HEATERS;
    else if (s.warmth < CASUAL.heatLowBelow) heaters = Math.max(heaters, 1);
    else if (s.warmth > CASUAL.heatOffAbove) heaters = 0;

    const budget =
      s.solarPower -
      power.flightSystemsKw -
      heaterPowerAt(heaters) -
      (science ? power.scienceKw : 0);
    const fit = throttleFitting(budget);
    const preparing = s.month < stormPrepUntil && s.battery < CASUAL.stormBattery;
    let choice = fit;
    if (throttle > fit && s.battery > batteryWorry && !preparing) {
      // The Sun no longer covers this throttle setting, but the battery still looks fine.
      choice = throttle;
    } else if (s.battery < CASUAL.rechargeBelow || preparing) {
      choice = Math.max(0, fit - 1);
    }
    if (choice > 0 && rng.chance(CASUAL.slipChance)) choice -= 1;
    if (s.month < timidUntil && choice > MAX_THROTTLE - 1) choice = MAX_THROTTLE - 1;
    // Feeling its way in: the first touch is a guess, then one step up per look.
    if (!started) {
      started = true;
      choice = Math.min(choice, rng.int(CASUAL.firstThrottle[0], CASUAL.firstThrottle[1]));
    } else if (choice > throttle + 1 && !rampedUp) {
      choice = throttle + 1;
    }
    if (choice >= fit) rampedUp = true;
    // Nearly out of xenon: stop the engine rather than run the tank dry.
    if (s.xenon < CONFIG.engine.xenonTankKg * CASUAL.xenonPanicFraction) choice = 0;
    // On schedule: no need to keep pushing.
    if (
      s.flyby.stage === 'done' &&
      s.etaMonth <= CONFIG.clock.onTimeMonth - CASUAL.etaMarginMonths
    ) {
      choice = 0;
    }
    throttle = choice;

    // Not even the basics fit and the battery is going down: drop something.
    if (budget < 0 && s.battery < CASUAL.shedBelow) {
      if (science && !anyOpportunityOpen(s)) science = false;
      else if (heaters === MAX_HEATERS && s.warmth > CASUAL.heatHighBelow) heaters = 1;
    }
  }

  return (sim) => {
    const s = sim.state;
    const now = s.seconds;
    input.checkIn = false;
    input.switchLine = false;
    if (s.ended) return input;

    // Safe mode: nothing can be done. Afterwards it takes a while to sort things out.
    if (s.safeMode.active) {
      wasInSafeMode = true;
      return holdInput(s, input);
    }
    if (wasInSafeMode) {
      wasInSafeMode = false;
      // Lesson learned: keep an eye on the battery from now on.
      batteryWorry = Math.max(batteryWorry, CASUAL.batteryWorryAfterSafeMode);
      throttle = s.throttle;
      heaters = s.heaters;
      science = s.science;
      nextLook = now + delay();
    }

    // The pressure anomaly: finds the button after a while.
    if (s.anomaly.status === 'active') {
      if (switchAt < 0) switchAt = now + delay();
      else if (now >= switchAt) input.switchLine = true;
    }

    // A new science opportunity: noticed or not.
    while (opportunitiesSeen < s.cursors.opportunityNext) {
      opportunitiesSeen += 1;
      scienceOffAt = -1;
      if (!science && scienceOnAt < 0 && rng.chance(CASUAL.noticeChance)) {
        scienceOnAt = now + delay();
      }
    }
    // An opportunity closed: some players switch the instruments off again.
    while (opportunitiesClosedSeen < s.cursors.opportunityFirst) {
      opportunitiesClosedSeen += 1;
      if (science && rng.chance(CASUAL.tidyChance)) scienceOffAt = now + delay();
    }
    if (scienceOnAt >= 0 && now >= scienceOnAt) {
      scienceOnAt = -1;
      science = true;
    }
    if (scienceOffAt >= 0 && now >= scienceOffAt) {
      scienceOffAt = -1;
      if (!anyOpportunityOpen(s)) science = false;
    }

    // The flyby announcement: "check in first" is remembered or not.
    if (!flybySeen && s.flyby.stage !== 'upcoming') {
      flybySeen = true;
      if (rng.chance(CASUAL.flybyCheckInChance)) extraCheckInAt = now + delay();
    }

    // A storm announcement: charging up is a decision some players make.
    if (stormsSeen <= s.cursors.storm) {
      const stormMonth = announcedStormMonth(s);
      if (stormMonth >= 0) {
        stormsSeen = s.cursors.storm + 1;
        if (rng.chance(CASUAL.stormPrepChance)) {
          stormPrepUntil = stormMonth;
          nextLook = Math.min(nextLook, now + delay());
        }
      }
    }

    // Shortly before arrival: send the recorder home, if it comes to mind.
    const toArrival = s.etaMonth - s.month;
    if (
      !finalDownlinkConsidered &&
      toArrival < CASUAL.finalDownlinkMonths &&
      s.recorder > CASUAL.finalDownlinkData
    ) {
      finalDownlinkConsidered = true;
      // With the asteroid in view it acts faster than usual.
      if (rng.chance(CASUAL.finalDownlinkChance)) extraCheckInAt = now + delay() * 0.3;
    }

    if (now >= nextLook) {
      nextLook = now + delay();
      look(s);
    }

    // A check-in that was cut off (blackout or safe mode) is tried again a while later.
    if (checkInRunning && !s.checkIn.active && s.checkIn.completed === checkInsDone) {
      const blackout = s.conjunctions[s.cursors.conjunction];
      const from = s.inConjunction && blackout !== undefined ? blackout.endMonth : s.month;
      nextCheckInMonth = from + delay() / s.secondsPerMonth;
    }
    checkInRunning = s.checkIn.active;
    checkInsDone = s.checkIn.completed;

    // Check-ins: every few months, later when the Sun is in the way.
    if (!s.checkIn.active) {
      const due = s.month >= nextCheckInMonth || (extraCheckInAt >= 0 && now >= extraCheckInAt);
      if (due) {
        extraCheckInAt = -1;
        if (s.inConjunction) {
          const blackout = s.conjunctions[s.cursors.conjunction];
          const end = blackout !== undefined ? blackout.endMonth : s.month;
          nextCheckInMonth = end + delay() / s.secondsPerMonth;
        } else {
          input.checkIn = true;
          nextCheckInMonth =
            s.month +
            CONFIG.navigation.checkInMonths +
            rng.range(CASUAL.checkInEveryMonths[0], CASUAL.checkInEveryMonths[1]);
        }
      }
    }

    input.throttle = s.engineLock === 'none' ? throttle : s.throttle;
    input.heaters = heaters;
    input.science = science;
    return input;
  };
}
