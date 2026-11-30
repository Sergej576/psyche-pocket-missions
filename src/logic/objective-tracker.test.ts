import { describe, expect, it, vi } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import type { GameRecord, ResourceDef, ResourceState, SessionOutcome } from './api';
import {
  DEFAULT_OUTRO_SECONDS,
  MAX_OUTRO_SECONDS,
  MAX_STAT_LINES,
  medalFor,
  ObjectiveTracker,
  type ObjectiveTrackerOptions,
  type SessionEnd,
} from './objective-tracker';

const MEDALS = { bronze: 100, silver: 200, gold: 300 } as const;

const EMPTY_RECORD: Readonly<GameRecord> = Object.freeze({
  plays: 0,
  wins: 0,
  bestScore: null,
  bestSeconds: null,
  medal: null,
  briefingSeen: false,
});

const KNOWN_TOPICS = ['laser-link.dsoc', 'laser-link.photons', 'core.asteroid'];

function makeTracker(overrides: Partial<ObjectiveTrackerOptions> = {}): ObjectiveTracker {
  return new ObjectiveTracker({
    gameId: 'laser-link',
    seed: 1234,
    medals: MEDALS,
    record: EMPTY_RECORD,
    isKnownTopic: (id) => KNOWN_TOPICS.includes(id),
    ...overrides,
  });
}

/** A bar meter from 0 to 100 that warns below 30% and is critical below 10%. */
const POWER: ResourceDef = {
  id: 'power',
  label: 'Power',
  icon: 'power',
  max: 100,
  initial: 100,
  warnBelow: 0.3,
  criticalBelow: 0.1,
};

/** A meter whose depletion ends the session. */
const XENON: ResourceDef = {
  id: 'xenon',
  label: 'Xenon',
  icon: 'xenon',
  max: 50,
  initial: 50,
  unit: 'kg',
  warnBelow: 0.25,
  criticalBelow: 0.1,
  failWhenEmpty: 'out-of-xenon',
};

/** Writes down everything a tracker emits, in order. */
function record(tracker: ObjectiveTracker): { log: string[]; ends: SessionEnd[] } {
  const log: string[] = [];
  const ends: SessionEnd[] = [];
  tracker.resourcesDefined.connect((states) =>
    log.push(`defined ${states.map((s) => s.def.id).join(',')}`),
  );
  tracker.resourceChanged.connect((s) => log.push(`resource ${s.def.id}=${s.value} ${s.level}`));
  tracker.warning.connect((w) => log.push(`warning ${w.resource.def.id} ${w.level}`));
  tracker.progressChanged.connect((p) => log.push(`progress ${p}`));
  tracker.scoreChanged.connect((s) => log.push(`score ${s}`));
  tracker.objectiveChanged.connect((o) => log.push(`objective ${o}`));
  tracker.clock.connect((c) => log.push(`clock ${c}`));
  tracker.milestoneReached.connect((m) => log.push(`milestone ${m}`));
  tracker.toastRequested.connect((t) => log.push(`toast ${t.tone} ${t.text}`));
  tracker.topicRaised.connect((t) => log.push(`topic ${t.topicId} ${t.blocking}`));
  tracker.actionRejected.connect((r) => log.push(`rejected ${r}`));
  tracker.sessionEnded.connect((end) => {
    log.push(`ended ${end.outcome.result}`);
    ends.push(end);
  });
  return { log, ends };
}

function endOf(tracker: ObjectiveTracker, act: () => void): SessionEnd {
  const ends: SessionEnd[] = [];
  tracker.sessionEnded.connect((end) => ends.push(end));
  act();
  const [end] = ends;
  if (ends.length !== 1 || end === undefined) {
    throw new Error(`expected one ended signal, got ${ends.length}`);
  }
  return end;
}

function outcomeOf(tracker: ObjectiveTracker, act: () => void): SessionOutcome {
  return endOf(tracker, act).outcome;
}

describe('ObjectiveTracker: a fresh session', () => {
  it('starts empty', () => {
    const tracker = makeTracker();
    expect(tracker.gameId).toBe('laser-link');
    expect(tracker.seed).toBe(1234);
    expect(tracker.resources).toEqual([]);
    expect(tracker.progress).toBe(0);
    expect(tracker.score).toBe(0);
    expect(tracker.objective).toBe('');
    expect(tracker.elapsed).toBe(0);
    expect(tracker.ended).toBe(false);
  });
});

describe('ObjectiveTracker: defining meters', () => {
  it('announces the meters with their initial values', () => {
    const tracker = makeTracker();
    const defined: (readonly ResourceState[])[] = [];
    tracker.resourcesDefined.connect((states) => defined.push(states));

    tracker.defineResources([POWER, XENON]);

    expect(defined).toHaveLength(1);
    expect(defined[0]).toBe(tracker.resources);
    expect(tracker.resources).toEqual([
      { def: POWER, value: 100, level: 'ok' },
      { def: XENON, value: 50, level: 'ok' },
    ]);
    expect(tracker.getResource('power')).toBe(100);
    expect(tracker.getResource('xenon')).toBe(50);
  });

  it('clamps the initial value into 0..max', () => {
    const tracker = makeTracker();
    tracker.defineResources([
      { ...POWER, id: 'over', initial: 250 },
      { ...POWER, id: 'under', initial: -3 },
    ]);
    expect(tracker.getResource('over')).toBe(100);
    expect(tracker.getResource('under')).toBe(0);
    expect(tracker.resources[1]?.level).toBe('empty');
  });

  it('keeps its own frozen copy of every definition', () => {
    const tracker = makeTracker();
    const mine = { ...POWER };
    tracker.defineResources([mine]);
    mine.max = 5;
    const state = tracker.resources[0];
    expect(state?.def.max).toBe(100);
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(state?.def)).toBe(true);
  });

  it('replaces the meters when they are defined again', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    tracker.setResource('power', 40);
    const { log } = record(tracker);

    tracker.defineResources([XENON]);

    expect(log).toEqual(['defined xenon']);
    expect(tracker.resources.map((s) => s.def.id)).toEqual(['xenon']);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(tracker.getResource('power')).toBe(0);
  });

  it('refuses definitions that cannot work, naming the meter', () => {
    const tracker = makeTracker();
    expect(() => tracker.defineResources([{ ...POWER, id: '' }])).toThrow(/non-empty id/);
    expect(() => tracker.defineResources([POWER, { ...POWER }])).toThrow(
      /"power" is defined twice/,
    );
    expect(() => tracker.defineResources([{ ...POWER, max: 0 }])).toThrow(/"power" needs a "max"/);
    expect(() => tracker.defineResources([{ ...POWER, max: Number.NaN }])).toThrow(/"max"/);
    expect(() => tracker.defineResources([{ ...POWER, initial: Number.NaN }])).toThrow(/"initial"/);
    // A refused definition leaves the tracker as it was.
    expect(tracker.resources).toEqual([]);
  });

  it('does not end the session for a failWhenEmpty meter that starts at zero', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.defineResources([{ ...XENON, initial: 0 }]);
    expect(log).toEqual(['defined xenon']);
    expect(tracker.ended).toBe(false);
  });
});

describe('ObjectiveTracker: meter values', () => {
  it('stores a value and announces it', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const changes: ResourceState[] = [];
    tracker.resourceChanged.connect((state) => changes.push(state));

    tracker.setResource('power', 64.5);

    expect(tracker.getResource('power')).toBe(64.5);
    expect(changes).toEqual([{ def: POWER, value: 64.5, level: 'ok' }]);
    expect(changes[0]).toBe(tracker.resources[0]);
    expect(Object.isFrozen(changes[0])).toBe(true);
  });

  it('clamps values to 0..max', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    tracker.setResource('power', 50);
    tracker.setResource('power', 180);
    expect(tracker.getResource('power')).toBe(100);
    tracker.setResource('power', -20);
    expect(tracker.getResource('power')).toBe(0);
    tracker.setResource('power', Number.POSITIVE_INFINITY);
    expect(tracker.getResource('power')).toBe(100);
    tracker.setResource('power', Number.NEGATIVE_INFINITY);
    expect(tracker.getResource('power')).toBe(0);
  });

  it('says nothing when the value did not change', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const { log } = record(tracker);
    tracker.setResource('power', 100);
    tracker.setResource('power', 140); // clamps to the 100 it already has
    expect(log).toEqual([]);
    const before = tracker.resources[0];
    tracker.setResource('power', 100);
    expect(tracker.resources[0]).toBe(before);
  });

  it('replaces the state object on a change, leaving the old one as it was', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const before = tracker.resources[0];
    const list = tracker.resources;
    tracker.setResource('power', 20);
    expect(before).toEqual({ def: POWER, value: 100, level: 'ok' });
    expect(tracker.resources[0]).not.toBe(before);
    expect(tracker.resources).toBe(list);
  });

  it('keeps the last good value when given NaN', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const { log } = record(tracker);
    tracker.setResource('power', Number.NaN);
    tracker.setResource('power', undefined as unknown as number);
    expect(tracker.getResource('power')).toBe(100);
    expect(log).toEqual([]);
  });

  it('ignores a meter that was never defined, with one console warning per id', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const { log } = record(tracker);

    tracker.setResource('fuel', 10);
    tracker.setResource('fuel', 9);
    expect(tracker.getResource('fuel')).toBe(0);
    tracker.setResource('heat', 1);

    expect(log).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[0]?.[0])).toContain('"fuel"');
    expect(String(warn.mock.calls[1]?.[0])).toContain('"heat"');
  });
});

describe('ObjectiveTracker: levels', () => {
  function levelAt(value: number, def: ResourceDef = POWER): string | undefined {
    const tracker = makeTracker();
    tracker.defineResources([{ ...def, initial: value }]);
    return tracker.resources[0]?.level;
  }

  it('follows warnBelow and criticalBelow', () => {
    expect(levelAt(100)).toBe('ok');
    expect(levelAt(30)).toBe('ok'); // exactly at the threshold is not yet below it
    expect(levelAt(29.9)).toBe('low');
    expect(levelAt(10)).toBe('low');
    expect(levelAt(9.9)).toBe('critical');
    expect(levelAt(0.01)).toBe('critical');
    expect(levelAt(0)).toBe('empty');
  });

  it('is only ok or empty for a meter without thresholds', () => {
    const plain: ResourceDef = { id: 'data', label: 'Data', icon: 'data', max: 8, initial: 8 };
    expect(levelAt(8, plain)).toBe('ok');
    expect(levelAt(0.5, plain)).toBe('ok');
    expect(levelAt(0, plain)).toBe('empty');
  });

  it('updates the level with the value', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const levels: string[] = [];
    tracker.resourceChanged.connect((state) => levels.push(state.level));
    for (const value of [50, 25, 5, 0, 5, 25, 50]) tracker.setResource('power', value);
    expect(levels).toEqual(['ok', 'low', 'critical', 'empty', 'critical', 'low', 'ok']);
  });
});

describe('ObjectiveTracker: warnings', () => {
  function warningsFor(values: readonly number[], def: ResourceDef = POWER): string[] {
    const tracker = makeTracker();
    tracker.defineResources([def]);
    const warnings: string[] = [];
    tracker.warning.connect((w) => warnings.push(`${w.level}@${w.resource.value}`));
    for (const value of values) tracker.setResource(def.id, value);
    return warnings;
  }

  it('warns once when a meter drops into low', () => {
    expect(warningsFor([80, 31, 30, 29, 25, 20])).toEqual(['low@29']);
  });

  it('warns again, urgently, when it drops into critical', () => {
    expect(warningsFor([29, 15, 9, 5])).toEqual(['low@29', 'critical@9']);
  });

  it('gives only the urgent warning for a drop straight into critical', () => {
    expect(warningsFor([5])).toEqual(['critical@5']);
  });

  it('does not repeat a warning while the value flickers around the threshold', () => {
    expect(warningsFor([29, 31, 29, 34.9, 29, 30, 29])).toEqual(['low@29']);
    expect(warningsFor([29, 9, 11, 9, 14.9, 9])).toEqual(['low@29', 'critical@9']);
  });

  it('warns again after the value recovered to 5 points above the threshold', () => {
    // 35 is exactly "at least 5 percentage points above" the 30% threshold.
    expect(warningsFor([29, 35, 29])).toEqual(['low@29', 'low@29']);
    expect(warningsFor([29, 9, 15, 9])).toEqual(['low@29', 'critical@9', 'critical@9']);
  });

  it('re-arms the critical warning without re-arming the low one', () => {
    // Up to 20%: far enough above "critical" (10%), not above "low" (30%).
    expect(warningsFor([5, 20, 5, 20, 29])).toEqual(['critical@5', 'critical@5']);
  });

  it('gives no low warning right after a critical one for the same dip', () => {
    // 5 (critical), 31 (ok, but not recovered by 5 points), 29 (low again): silent.
    expect(warningsFor([5, 31, 29])).toEqual(['critical@5']);
    // After a real recovery the low warning is back.
    expect(warningsFor([5, 36, 29])).toEqual(['critical@5', 'low@29']);
  });

  it('never warns while a value rises', () => {
    const start = { ...POWER, initial: 0 };
    expect(warningsFor([5, 15, 29, 50, 100], start)).toEqual([]);
  });

  it('does not warn for a meter that starts out low until it has recovered once', () => {
    const start = { ...POWER, initial: 20 };
    expect(warningsFor([19, 31, 29], start)).toEqual([]);
    expect(warningsFor([40, 29], start)).toEqual(['low@29']);
    // "Critical" is still armed for a meter that merely starts out low.
    expect(warningsFor([9], start)).toEqual(['critical@9']);
  });

  it('never warns for a meter without thresholds', () => {
    const plain: ResourceDef = {
      id: 'tries',
      label: 'Tries',
      icon: 'attempts',
      max: 3,
      initial: 3,
    };
    expect(warningsFor([2, 1, 0, 3, 0], plain)).toEqual([]);
  });

  it('treats running empty as critical when the meter does not end the session', () => {
    expect(warningsFor([0])).toEqual(['critical@0']);
    const warnOnly: ResourceDef = { ...POWER, criticalBelow: undefined };
    expect(warningsFor([0], warnOnly)).toEqual(['low@0']);
  });

  it('can re-arm a threshold that lies within 5 points of full', () => {
    const fussy: ResourceDef = { ...POWER, warnBelow: 0.98, criticalBelow: undefined };
    expect(warningsFor([97, 99, 97, 100, 97], fussy)).toEqual(['low@97', 'low@97']);
  });

  it('announces the new value before the warning', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const { log } = record(tracker);
    tracker.setResource('power', 20);
    expect(log).toEqual(['resource power=20 low', 'warning power low']);
  });

  it('passes the current state of the meter with the warning', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const seen: ResourceState[] = [];
    tracker.warning.connect((w) => seen.push(w.resource));
    tracker.setResource('power', 8);
    expect(seen).toEqual([{ def: POWER, value: 8, level: 'critical' }]);
    expect(seen[0]).toBe(tracker.resources[0]);
  });
});

describe('ObjectiveTracker: a meter that must not run out', () => {
  it('fails the session with its reason the moment it reaches zero', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER, XENON]);
    tracker.setScore(40);
    tracker.setProgress(0.6);
    tracker.tick(12);
    const { log, ends } = record(tracker);

    tracker.setResource('xenon', 0);

    expect(tracker.ended).toBe(true);
    // The warning that the step would otherwise have caused is left out.
    expect(log).toEqual(['resource xenon=0 empty', 'ended failure']);
    expect(ends[0]?.outcome).toMatchObject({
      result: 'failure',
      reasonId: 'out-of-xenon',
      score: 40,
      progress: 0.6,
      elapsedSeconds: 12,
      medal: null,
      stats: [],
    });
    expect(ends[0]?.outroSeconds).toBe(DEFAULT_OUTRO_SECONDS);
  });

  it('also fails when a negative value is clamped to zero', () => {
    const tracker = makeTracker();
    tracker.defineResources([XENON]);
    const outcome = outcomeOf(tracker, () => tracker.setResource('xenon', -5));
    expect(outcome.reasonId).toBe('out-of-xenon');
  });

  it('does not fail while anything is left', () => {
    const tracker = makeTracker();
    tracker.defineResources([XENON]);
    tracker.setResource('xenon', 0.001);
    expect(tracker.ended).toBe(false);
  });

  it('does not end the session for other meters', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    tracker.setResource('power', 0);
    expect(tracker.ended).toBe(false);
  });
});

describe('ObjectiveTracker: progress, score and objective', () => {
  it('clamps progress to 0..1 and announces changes only', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.setProgress(0.4);
    tracker.setProgress(0.4);
    tracker.setProgress(1.7);
    tracker.setProgress(1);
    tracker.setProgress(-2);
    tracker.setProgress(Number.NaN);
    expect(tracker.progress).toBe(0);
    expect(log).toEqual(['progress 0.4', 'progress 1', 'progress 0']);
  });

  it('stores the score and ignores values that are not numbers', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.setScore(150);
    tracker.setScore(150);
    tracker.setScore(Number.NaN);
    tracker.setScore(Number.POSITIVE_INFINITY);
    tracker.setScore(-20);
    expect(tracker.score).toBe(-20);
    expect(log).toEqual(['score 150', 'score -20']);
  });

  it('replaces the objective text', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.setObjective('Hold the beam on Earth');
    tracker.setObjective('Hold the beam on Earth');
    tracker.setObjective('Send the last packet');
    expect(tracker.objective).toBe('Send the last packet');
    expect(log).toEqual(['objective Hold the beam on Earth', 'objective Send the last packet']);
  });
});

describe('ObjectiveTracker: messages', () => {
  it('passes on milestones, toasts and rejected actions', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.milestone('Halfway there');
    tracker.toast('Solar storm ahead', 'warn');
    tracker.toast('Tip: tap and hold');
    tracker.toast('Odd tone', 'purple' as unknown as 'info');
    tracker.reject('Thrusters are still cooling');
    tracker.reject();
    expect(log).toEqual([
      'milestone Halfway there',
      'toast warn Solar storm ahead',
      'toast info Tip: tap and hold',
      'toast info Odd tone',
      'rejected Thrusters are still cooling',
      'rejected undefined',
    ]);
  });
});

describe('ObjectiveTracker: topics', () => {
  it('raises a known topic once per session', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.psycheEvent('laser-link.dsoc');
    tracker.psycheEvent('laser-link.dsoc');
    tracker.psycheEvent('laser-link.dsoc', { blocking: true });
    expect(log).toEqual(['topic laser-link.dsoc false']);
  });

  it('ignores ids that are not in the catalogue', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.psycheEvent('laser-link.made-up');
    tracker.psycheEvent('');
    expect(log).toEqual([]);
    expect(outcomeOf(tracker, () => tracker.fail('default')).topics).toEqual([]);
  });

  it('says whether the topic should block the game', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.psycheEvent('core.asteroid', { blocking: true });
    tracker.psycheEvent('laser-link.photons', { blocking: false });
    tracker.psycheEvent('laser-link.dsoc', {});
    expect(log).toEqual([
      'topic core.asteroid true',
      'topic laser-link.photons false',
      'topic laser-link.dsoc false',
    ]);
  });

  it('lists the raised topics in the outcome, in order and without duplicates', () => {
    const tracker = makeTracker();
    tracker.psycheEvent('laser-link.photons');
    tracker.psycheEvent('unknown.topic');
    tracker.psycheEvent('core.asteroid');
    tracker.psycheEvent('laser-link.photons');
    const outcome = outcomeOf(tracker, () => tracker.complete({ score: 0, stats: [] }));
    expect(outcome.topics).toEqual(['laser-link.photons', 'core.asteroid']);
  });
});

describe('ObjectiveTracker: play time', () => {
  it('adds up the simulated steps', () => {
    const tracker = makeTracker();
    tracker.tick(0.25);
    tracker.tick(0.5);
    expect(tracker.elapsed).toBeCloseTo(0.75, 10);
  });

  it('emits the clock once per whole second', () => {
    const tracker = makeTracker();
    const clock: number[] = [];
    tracker.clock.connect((seconds) => clock.push(seconds));

    for (let step = 0; step < 59; step++) tracker.tick(FIXED_DT);
    expect(clock).toEqual([]);
    tracker.tick(FIXED_DT);
    expect(clock).toEqual([1]);
    for (let step = 0; step < 60 * 9; step++) tracker.tick(FIXED_DT);
    expect(clock).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(tracker.elapsed).toBeCloseTo(10, 9);
  });

  it('stays exact over a long session', () => {
    const tracker = makeTracker();
    let emissions = 0;
    let last = 0;
    tracker.clock.connect((seconds) => {
      emissions++;
      last = seconds;
    });
    // Thirty minutes of play (SNFR-07).
    for (let step = 0; step < 60 * 60 * 30; step++) tracker.tick(FIXED_DT);
    expect(emissions).toBe(1800);
    expect(last).toBe(1800);
    const outcome = outcomeOf(tracker, () => tracker.complete({ score: 0, stats: [] }));
    expect(outcome.elapsedSeconds).toBe(1800);
  });

  it('announces only the latest second after a long step', () => {
    const tracker = makeTracker();
    const clock: number[] = [];
    tracker.clock.connect((seconds) => clock.push(seconds));
    tracker.tick(3.5);
    expect(clock).toEqual([3]);
  });

  it('ignores steps that are not positive numbers', () => {
    const tracker = makeTracker();
    tracker.tick(0);
    tracker.tick(-1);
    tracker.tick(Number.NaN);
    expect(tracker.elapsed).toBe(0);
  });

  it('stops counting when the session has ended', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.tick(0.9);
    tracker.fail('default');
    tracker.tick(5);
    expect(tracker.elapsed).toBeCloseTo(0.9, 10);
    expect(log).toEqual(['ended failure']);
  });

  it('rounds the mission time in the outcome to milliseconds', () => {
    const tracker = makeTracker();
    for (let step = 0; step < 60; step++) tracker.tick(FIXED_DT);
    tracker.tick(0.0004);
    const outcome = outcomeOf(tracker, () => tracker.complete({ score: 0, stats: [] }));
    expect(outcome.elapsedSeconds).toBe(1);
  });
});

describe('ObjectiveTracker: completing a session', () => {
  it('produces the outcome and announces it once', () => {
    const tracker = makeTracker({ seed: 99 });
    tracker.defineResources([POWER]);
    tracker.setProgress(1);
    tracker.setScore(250);
    tracker.psycheEvent('laser-link.dsoc');
    tracker.tick(75.5);
    const stats = [
      { label: 'Data returned', value: '48 MB' },
      { label: 'Longest lock', value: '0:31' },
    ];

    const end = endOf(tracker, () => tracker.complete({ score: 250, stats }));

    expect(end).toEqual({
      outroSeconds: DEFAULT_OUTRO_SECONDS,
      outcome: {
        gameId: 'laser-link',
        result: 'success',
        reasonId: 'default',
        elapsedSeconds: 75.5,
        progress: 1,
        score: 250,
        medal: 'silver',
        stats,
        topics: ['laser-link.dsoc'],
        newBest: true,
        previousBest: null,
        seed: 99,
      },
    });
    expect(tracker.ended).toBe(true);
  });

  it('uses the reason the game gives', () => {
    const tracker = makeTracker();
    const outcome = outcomeOf(tracker, () =>
      tracker.complete({ score: 0, stats: [], reasonId: 'perfect-lock' }),
    );
    expect(outcome.reasonId).toBe('perfect-lock');
  });

  it('makes the score of the result the score of the session', () => {
    const tracker = makeTracker();
    tracker.setScore(10);
    const { log } = record(tracker);
    tracker.complete({ score: 320, stats: [] });
    expect(tracker.score).toBe(320);
    expect(log).toEqual(['score 320', 'ended success']);
  });

  it('keeps the progress the game reported', () => {
    const tracker = makeTracker();
    tracker.setProgress(0.8);
    const outcome = outcomeOf(tracker, () => tracker.complete({ score: 0, stats: [] }));
    expect(outcome.progress).toBe(0.8);
  });

  it('awards the best medal whose threshold the score reaches', () => {
    const cases: readonly [number, string | null][] = [
      [0, null],
      [99, null],
      [100, 'bronze'],
      [199, 'bronze'],
      [200, 'silver'],
      [299, 'silver'],
      [300, 'gold'],
      [5000, 'gold'],
    ];
    for (const [score, medal] of cases) {
      const tracker = makeTracker();
      const outcome = outcomeOf(tracker, () => tracker.complete({ score, stats: [] }));
      expect(outcome.medal, `score ${score}`).toBe(medal);
      expect(medalFor(score, MEDALS), `score ${score}`).toBe(medal);
    }
  });

  it('compares the score with the saved best', () => {
    const cases: readonly [number | null, number, boolean][] = [
      [null, 0, true],
      [null, 150, true],
      [150, 151, true],
      [150, 150, false],
      [150, 20, false],
    ];
    for (const [bestScore, score, newBest] of cases) {
      const tracker = makeTracker({ record: { ...EMPTY_RECORD, bestScore } });
      const outcome = outcomeOf(tracker, () => tracker.complete({ score, stats: [] }));
      expect(outcome.newBest, `best ${bestScore}, score ${score}`).toBe(newBest);
      expect(outcome.previousBest).toBe(bestScore);
    }
  });

  it('keeps at most five stat lines', () => {
    const tracker = makeTracker();
    const stats = Array.from({ length: 8 }, (_, i) => ({ label: `Line ${i}`, value: `${i}` }));
    const outcome = outcomeOf(tracker, () => tracker.complete({ score: 0, stats }));
    expect(outcome.stats).toEqual(stats.slice(0, MAX_STAT_LINES));
    expect(MAX_STAT_LINES).toBe(5);
  });

  it('freezes the outcome all the way down', () => {
    const tracker = makeTracker();
    tracker.psycheEvent('core.asteroid');
    const stats = [{ label: 'Hits', value: '3' }];
    const end = endOf(tracker, () => tracker.complete({ score: 0, stats }));
    expect(Object.isFrozen(end)).toBe(true);
    expect(Object.isFrozen(end.outcome)).toBe(true);
    expect(Object.isFrozen(end.outcome.stats)).toBe(true);
    expect(Object.isFrozen(end.outcome.stats[0])).toBe(true);
    expect(Object.isFrozen(end.outcome.topics)).toBe(true);
    // The game's own array is copied, not frozen.
    expect(Object.isFrozen(stats)).toBe(false);
  });

  it('uses the outro the game asks for, within 0..4 seconds', () => {
    const cases: readonly [number | undefined, number][] = [
      [undefined, DEFAULT_OUTRO_SECONDS],
      [0, 0],
      [2.5, 2.5],
      [4, 4],
      [9, MAX_OUTRO_SECONDS],
      [-1, 0],
      [Number.NaN, DEFAULT_OUTRO_SECONDS],
    ];
    for (const [outroSeconds, expected] of cases) {
      const tracker = makeTracker();
      const end = endOf(tracker, () => tracker.complete({ score: 0, stats: [], outroSeconds }));
      expect(end.outroSeconds, `asked for ${outroSeconds}`).toBe(expected);
    }
    expect(DEFAULT_OUTRO_SECONDS).toBe(1.2);
    expect(MAX_OUTRO_SECONDS).toBe(4);
  });
});

describe('ObjectiveTracker: failing a session', () => {
  it('produces a failure without a medal or a new best', () => {
    const tracker = makeTracker({ record: { ...EMPTY_RECORD, bestScore: 10 } });
    tracker.setScore(900);
    tracker.setProgress(0.35);
    const outcome = outcomeOf(tracker, () => tracker.fail('beam-lost'));
    expect(outcome).toMatchObject({
      result: 'failure',
      reasonId: 'beam-lost',
      score: 900,
      progress: 0.35,
      medal: null,
      newBest: false,
      previousBest: 10,
      stats: [],
    });
  });

  it('accepts a partial result', () => {
    const tracker = makeTracker();
    tracker.setScore(5);
    const end = endOf(tracker, () =>
      tracker.fail('beam-lost', {
        score: 60,
        stats: [{ label: 'Data returned', value: '2 MB' }],
        outroSeconds: 2,
      }),
    );
    expect(end.outroSeconds).toBe(2);
    expect(end.outcome.score).toBe(60);
    expect(end.outcome.stats).toEqual([{ label: 'Data returned', value: '2 MB' }]);
  });

  it('falls back to the default reason for an empty id', () => {
    const tracker = makeTracker();
    expect(outcomeOf(tracker, () => tracker.fail('')).reasonId).toBe('default');
  });
});

describe('ObjectiveTracker: after the session ended', () => {
  function endedTracker(): ObjectiveTracker {
    const tracker = makeTracker();
    tracker.defineResources([POWER, XENON]);
    tracker.setProgress(0.5);
    tracker.setScore(120);
    tracker.setObjective('Reach the asteroid');
    tracker.complete({ score: 120, stats: [] });
    return tracker;
  }

  it('ignores every call and emits nothing more', () => {
    const tracker = endedTracker();
    const { log } = record(tracker);

    tracker.defineResources([POWER]);
    tracker.setResource('power', 5);
    tracker.setResource('xenon', 0);
    tracker.setProgress(1);
    tracker.setScore(999);
    tracker.setObjective('Something else');
    tracker.milestone('Too late');
    tracker.psycheEvent('core.asteroid', { blocking: true });
    tracker.toast('Too late', 'bad');
    tracker.reject('Too late');
    tracker.complete({ score: 1, stats: [] });
    tracker.fail('late');
    tracker.tick(10);

    expect(log).toEqual([]);
    expect(tracker.getResource('power')).toBe(100);
    expect(tracker.getResource('xenon')).toBe(50);
    expect(tracker.resources).toHaveLength(2);
    expect(tracker.progress).toBe(0.5);
    expect(tracker.score).toBe(120);
    expect(tracker.objective).toBe('Reach the asteroid');
    expect(tracker.elapsed).toBe(0);
    expect(tracker.ended).toBe(true);
  });

  it('ends only once, whoever is first', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.fail('first');
    tracker.complete({ score: 500, stats: [] });
    expect(log).toEqual(['ended failure']);
  });

  it('ignores calls made by a listener of the ended signal', () => {
    const tracker = makeTracker();
    const { log } = record(tracker);
    tracker.sessionEnded.connect(() => {
      tracker.milestone('From inside');
      tracker.fail('again');
    });
    tracker.complete({ score: 0, stats: [] });
    expect(log).toEqual(['ended success']);
  });
});

describe('ObjectiveTracker: dispose', () => {
  it('cuts off listeners at once, even those still waiting for an announcement under way', () => {
    // The session is thrown away by a listener while the tracker is announcing something.
    const viaMilestone = makeTracker();
    const lateMilestone = vi.fn();
    viaMilestone.milestoneReached.connect(() => viaMilestone.dispose());
    viaMilestone.milestoneReached.connect(lateMilestone);
    viaMilestone.milestone('Halfway');
    expect(lateMilestone).not.toHaveBeenCalled();

    const viaEnd = makeTracker();
    const lateEnd = vi.fn();
    viaEnd.sessionEnded.connect(() => viaEnd.dispose());
    viaEnd.sessionEnded.connect(lateEnd);
    viaEnd.fail('default');
    expect(lateEnd).not.toHaveBeenCalled();
  });

  it('disconnects all listeners and ignores later calls', () => {
    const tracker = makeTracker();
    tracker.defineResources([POWER]);
    const { log } = record(tracker);

    tracker.dispose();
    tracker.setResource('power', 1);
    tracker.milestone('Nobody hears this');
    tracker.complete({ score: 0, stats: [] });

    expect(log).toEqual([]);
    expect(tracker.ended).toBe(true);
    expect(tracker.getResource('power')).toBe(100);
  });
});
