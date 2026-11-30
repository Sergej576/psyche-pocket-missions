import { describe, expect, it } from 'vitest';
import { cruiseControlContent } from '@/content/games/cruise-control';
import { CONFIG } from '../logic/config';
import { CruiseControlSim, type CruiseState } from '../logic/sim';
import {
  chancePercent,
  type Eta,
  etaFor,
  etaText,
  ON_TRACK_SLACK_MONTHS,
  objectiveFor,
  openChanceIndex,
  partText,
  statLines,
} from './status';

type Writable<T> = { -readonly [K in keyof T]: T[K] extends object ? Writable<T[K]> : T[K] };

/** A copy of a fresh session's state that a test may change. */
function freshState(): Writable<CruiseState> {
  return JSON.parse(JSON.stringify(new CruiseControlSim(3, { relaxed: false }).state));
}

const S = cruiseControlContent.strings;

describe('objectiveFor', () => {
  it('asks for the engine first, then follows the chapters of the cruise', () => {
    const state = freshState();
    expect(objectiveFor(state, false)).toBe('objective.start');
    expect(objectiveFor(state, true)).toBe('objective.cruise1');
    state.flyby.stage = 'announced';
    expect(objectiveFor(state, true)).toBe('objective.flybyAnnounced');
    state.flyby.stage = 'aiming';
    expect(objectiveFor(state, true)).toBe('objective.flyby');
    state.flyby.stage = 'done';
    state.phase = 'cruise-2';
    expect(objectiveFor(state, true)).toBe('objective.cruise2');
    state.etaStatus = 'on-time';
    expect(objectiveFor(state, true)).toBe('objective.coast');
    state.phase = 'approach';
    expect(objectiveFor(state, true)).toBe('objective.approach');
  });

  it('puts safe mode and the valve problem before everything else', () => {
    const state = freshState();
    state.anomaly.status = 'active';
    expect(objectiveFor(state, false)).toBe('objective.anomaly');
    state.safeMode.active = true;
    expect(objectiveFor(state, false)).toBe('objective.safe');
  });
});

describe('etaFor', () => {
  const eta: Eta = { kind: 'onTime', month: 0 };

  it('calls a forecast up to half a month past the due date "on track"', () => {
    const state = freshState();
    const due = CONFIG.clock.onTimeMonth;
    expect(etaFor(state, due - 1, eta).kind).toBe('onTime');
    expect(etaFor(state, due + ON_TRACK_SLACK_MONTHS, eta).kind).toBe('onTime');
    expect(etaFor(state, due + 2, eta)).toEqual({ kind: 'late', month: due + 2 });
    expect(etaText(eta)).toBe('Late · Oct 2029');
    expect(etaFor(state, CONFIG.clock.deadlineMonth + 1, eta).kind).toBe('tooLate');
    expect(etaText(eta)).toBe(S['eta.tooLate']);
  });

  it('says when coasting is enough, and when the spacecraft has arrived', () => {
    const state = freshState();
    state.etaStatus = 'on-time';
    state.flyby.stage = 'done';
    expect(etaFor(state, 80, eta).kind).toBe('coast');
    state.result = 'success';
    state.arrivalMonth = 69.5;
    expect(etaFor(state, 80, eta)).toEqual({ kind: 'arrived', month: 69.5 });
    expect(etaText(eta)).toBe('Arrived · Jul 2029');
  });
});

describe('science chances', () => {
  it('finds the open chance that still needs data and how far it has come', () => {
    const state = freshState();
    expect(openChanceIndex(state)).toBe(-1);
    const first = state.opportunities[0];
    if (first === undefined) throw new Error('no opportunity');
    first.status = 'open';
    state.cursors.opportunityNext = 1;
    first.dataCaptured = first.dataTotal * CONFIG.science.captureFraction * 0.5;
    expect(openChanceIndex(state)).toBe(0);
    expect(chancePercent(state, 0)).toBe(50);
    first.captured = true;
    expect(openChanceIndex(state)).toBe(-1);
  });
});

describe('statLines', () => {
  it('reports an arrival in days when it is less than a month late', () => {
    const state = freshState();
    state.result = 'success';
    state.arrivalMonth = CONFIG.clock.onTimeMonth - 0.2;
    expect(statLines(state)[0]?.value).toBe('Jul 2029 · on time');
    state.arrivalMonth = CONFIG.clock.onTimeMonth + 0.02;
    expect(statLines(state)[0]?.value).toBe('Aug 2029 · 1 day late');
    state.arrivalMonth = CONFIG.clock.onTimeMonth + 0.4;
    expect(statLines(state)[0]?.value).toBe('Aug 2029 · 12 days late');
    state.arrivalMonth = CONFIG.clock.onTimeMonth + 2.2;
    expect(statLines(state)[0]?.value).toBe('Oct 2029 · 2 months late');
  });

  it('gives five lines, and the distance flown for a failed cruise', () => {
    const state = freshState();
    state.result = 'failure';
    state.progress = 0.876;
    state.xenon = 412.4;
    const lines = statLines(state);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toEqual({ label: S['stat.flown'], value: '87%' });
    expect(lines[1]).toEqual({ label: S['stat.xenonLeft'], value: '412 kg' });
  });
});

describe('partText', () => {
  it('names a tapped part with what it is doing right now', () => {
    const state = freshState();
    state.throttle = 3;
    expect(partText(state, 'hall-thrusters')).toBe('Thruster · Level 3 · 3.4 kW');
    expect(partText(state, 'xenon-tanks')).toBe('Xenon tanks · 1085 kg');
    expect(partText(state, 'solar-arrays')).toBe('Solar arrays · 9.5 kW');
  });
});
