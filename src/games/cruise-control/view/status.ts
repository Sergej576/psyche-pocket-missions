/**
 * CRUISE CONTROL - what the game says about the state of the cruise.
 *
 * Small pure functions that look at the state of the rules and choose the words:
 * the objective in the HUD, the arrival forecast on the timeline, the status
 * notes' numbers, the lines of the outcome screen and the label of a tapped part.
 * Kept apart from the game class so that they are easy to read and to test.
 */

import type { ComponentId } from '@/content/model';
import type { StatLine } from '@/logic/api';
import { CONFIG } from '../logic/config';
import type { CruiseState, OpportunityId, Phase } from '../logic/sim';
import { enginePowerAt } from '../logic/sim';
import { dateLabel, kw, kwExact, STRINGS, say } from './text';

/** The objectives the HUD can show, by content key. */
export type ObjectiveKey =
  | 'objective.start'
  | 'objective.cruise1'
  | 'objective.anomaly'
  | 'objective.flybyAnnounced'
  | 'objective.flyby'
  | 'objective.cruise2'
  | 'objective.coast'
  | 'objective.safe'
  | 'objective.approach';

/** The states of the arrival forecast. */
export type EtaKind = 'onTime' | 'late' | 'tooLate' | 'coast' | 'arrived';

/** All forecast states, in a fixed order (for a numeric key of what is shown). */
export const ETA_KINDS: readonly EtaKind[] = ['onTime', 'late', 'tooLate', 'coast', 'arrived'];

/**
 * The forecast (bestCaseArrivalMonth) is an estimate that wanders by a few tenths
 * of a month even under perfect play, which arrives in the last days of July 2029.
 * Up to half a month past the due date it is shown as "On track", so that good play
 * never flickers between "on time" and "late".
 */
export const ON_TRACK_SLACK_MONTHS = 0.5;

const CHANCE_NAMES: Readonly<Record<OpportunityId, string>> = {
  'laser-comm': STRINGS['chance.laser-comm'],
  'first-light': STRINGS['chance.first-light'],
  'solar-eruption': STRINGS['chance.solar-eruption'],
  'earth-moon': STRINGS['chance.earth-moon'],
  comet: STRINGS['chance.comet'],
  mars: STRINGS['chance.mars'],
  'asteroid-speck': STRINGS['chance.asteroid-speck'],
  'routine-check': STRINGS['chance.routine-check'],
};

const PHASE_WORDS: Readonly<Record<Phase, string>> = {
  'cruise-1': STRINGS['phase.cruise-1'],
  'mars-flyby': STRINGS['phase.mars-flyby'],
  'cruise-2': STRINGS['phase.cruise-2'],
  approach: STRINGS['phase.approach'],
  arrived: STRINGS['phase.arrived'],
  lost: STRINGS['phase.lost'],
};

/** Average days in a month, for "12 days late". */
const DAYS_PER_MONTH = 30.44;

/** The name of a science chance. */
export function chanceName(id: OpportunityId): string {
  return CHANCE_NAMES[id];
}

/** What the canvas shows, for screen readers, in the present chapter of the cruise. */
export function canvasLabel(phase: Phase): string {
  return say('canvas.label', { phase: PHASE_WORDS[phase] });
}

/**
 * The objective for the HUD: the most pressing thing to do right now.
 *
 * @param engineStarted False until the player has started the engine once.
 */
export function objectiveFor(state: CruiseState, engineStarted: boolean): ObjectiveKey {
  if (state.safeMode.active) return 'objective.safe';
  if (state.anomaly.status === 'active') return 'objective.anomaly';
  if (!engineStarted && state.throttle === 0) return 'objective.start';
  if (state.flyby.stage === 'announced') return 'objective.flybyAnnounced';
  if (state.flyby.stage === 'aiming' || state.flyby.stage === 'departing') return 'objective.flyby';
  if (state.phase === 'approach') return 'objective.approach';
  if (state.phase === 'cruise-2') {
    return state.etaStatus === 'on-time' ? 'objective.coast' : 'objective.cruise2';
  }
  return 'objective.cruise1';
}

/** The arrival forecast as the timeline shows it. */
export interface Eta {
  kind: EtaKind;
  /** The month the words refer to (0 when they name none). */
  month: number;
}

/**
 * Works out the arrival forecast from the state and the latest best-case
 * forecast (bestCaseArrivalMonth). Writes into `out` and returns it.
 */
export function etaFor(state: CruiseState, forecast: number, out: Eta): Eta {
  if (state.result === 'success') {
    out.kind = 'arrived';
    out.month = state.arrivalMonth;
  } else if (state.etaStatus === 'on-time' && state.flyby.stage === 'done') {
    // Coasting from here arrives on time: the engine may rest to save xenon.
    out.kind = 'coast';
    out.month = 0;
  } else if (forecast <= CONFIG.clock.onTimeMonth + ON_TRACK_SLACK_MONTHS) {
    out.kind = 'onTime';
    out.month = 0;
  } else if (forecast <= CONFIG.clock.deadlineMonth) {
    out.kind = 'late';
    out.month = forecast;
  } else {
    out.kind = 'tooLate';
    out.month = 0;
  }
  return out;
}

/** The words of an arrival forecast. */
export function etaText(eta: Eta): string {
  switch (eta.kind) {
    case 'arrived':
      return say('eta.arrived', { date: dateLabel(eta.month) });
    case 'coast':
      return STRINGS['eta.coast'];
    case 'onTime':
      return STRINGS['eta.onTime'];
    case 'late':
      return say('eta.late', { date: dateLabel(eta.month) });
    default:
      return STRINGS['eta.tooLate'];
  }
}

/** Index of an open science chance that still needs data, or -1. */
export function openChanceIndex(state: CruiseState): number {
  for (let i = state.cursors.opportunityFirst; i < state.cursors.opportunityNext; i++) {
    const item = state.opportunities[i];
    if (item !== undefined && item.status === 'open' && !item.captured) return i;
  }
  return -1;
}

/** How much of the data a science chance needs is on the recorder, 0 to 99 percent. */
export function chancePercent(state: CruiseState, index: number): number {
  const item = state.opportunities[index];
  if (item === undefined) return 0;
  const needed = item.dataTotal * CONFIG.science.captureFraction;
  return Math.max(0, Math.min(99, Math.floor((100 * item.dataCaptured) / needed)));
}

/** The arrival line of the outcome: "Jul 2029 · on time", "Aug 2029 · 12 days late". */
function arrivalLine(state: CruiseState): string {
  const late = Math.max(0, state.arrivalMonth - CONFIG.clock.onTimeMonth);
  const date = dateLabel(state.arrivalMonth);
  if (late <= 0) return say('stat.onTime', { date });
  if (late < 1) {
    const days = Math.max(1, Math.round(late * DAYS_PER_MONTH));
    return days === 1 ? say('stat.lateDay', { date }) : say('stat.lateDays', { date, days });
  }
  const months = Math.round(late);
  return months === 1 ? say('stat.lateOne', { date }) : say('stat.late', { date, months });
}

/** The five lines of the outcome screen for a finished session. */
export function statLines(state: CruiseState): StatLine[] {
  const lines: StatLine[] = [];
  if (state.result === 'success') {
    lines.push({ label: STRINGS['stat.arrival'], value: arrivalLine(state) });
  } else {
    lines.push({
      label: STRINGS['stat.flown'],
      value: `${Math.floor(state.progress * 100)}${STRINGS['unit.percent']}`,
    });
  }
  lines.push({
    label: STRINGS['stat.xenonLeft'],
    value: `${Math.round(state.xenon)} ${STRINGS['unit.kg']}`,
  });
  lines.push({
    label: STRINGS['stat.science'],
    value: say('stat.scienceValue', {
      caught: state.opportunitiesCaptured,
      offered: state.cursors.opportunityNext,
    }),
  });
  lines.push({ label: STRINGS['stat.data'], value: String(Math.round(state.dataDownlinked)) });
  lines.push({ label: STRINGS['stat.safeModes'], value: String(state.safeMode.count) });
  return lines;
}

/** The words for a tapped part of the spacecraft, with what it is doing right now. */
export function partText(state: CruiseState, part: ComponentId): string {
  const science = state.science ? STRINGS['science.on'] : STRINGS['science.off'];
  switch (part) {
    case 'solar-arrays':
      return say('part.solar-arrays', { kw: kw(state.solarPower) });
    case 'hall-thrusters':
      return say('part.hall-thrusters', {
        state:
          state.throttle === 0
            ? STRINGS['engine.off']
            : say('engine.level', {
                level: state.throttle,
                kw: kwExact(enginePowerAt(state.throttle)),
              }),
      });
    case 'xenon-tanks':
      return say('part.xenon-tanks', { kg: Math.round(state.xenon) });
    case 'antenna':
      return say('part.antenna', { fix: Math.round(state.navFix * 100) });
    case 'bus':
      return say('part.bus', {
        battery: Math.round(state.battery),
        warmth: Math.round(state.warmth),
      });
    case 'imager':
      return say('part.imager', { state: science });
    case 'spectrometer':
      return say('part.spectrometer', { state: science });
    case 'magnetometer':
      return say('part.magnetometer', { state: science });
    default:
      return STRINGS['part.laser'];
  }
}
