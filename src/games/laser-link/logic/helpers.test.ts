/**
 * The pure helpers of Laser Link: the seeded receiver motion, the pointing drift,
 * the cloud schedule, the formulas the view shows, and a sanity check of CONFIG.
 */

import { describe, expect, it } from 'vitest';
import { FIXED_DT } from '@/engine/api';
import { TAU } from '@/engine/math';
import { createOracle } from './bots';
import { CONFIG } from './config';
import {
  bestCaseSpareSeconds,
  bestDataRate,
  cosTurns,
  createPassPlan,
  currentCloud,
  dataPerPulse,
  ghostVisible,
  hitsToFinish,
  isClouded,
  LaserLinkSim,
  leadDistance,
  leadTarget,
  medalFor,
  type PassPlan,
  pointingOffset,
  pulseAt,
  realLightSeconds,
  receiverVelocity,
  receiverX,
  requiredDataRate,
  STAGE_COUNT,
  secondsLeftInPass,
  secondsUntilLinkOpens,
  sinTurns,
  stageInfo,
} from './sim';

const DT = FIXED_DT;
const SEEDS = 60;
const PASSES = CONFIG.session.passes;
const LEAD_IN = CONFIG.pass.leadInSeconds;
const LONGEST_PASS = Math.max(CONFIG.pass.seconds, CONFIG.pass.relaxedSeconds);

/** Calls `check` for the plan of every pass of every stage over many seeds. */
function forEachPlan(check: (plan: PassPlan, label: string) => void): void {
  for (let seed = 1; seed <= SEEDS; seed++) {
    for (let stage = 0; stage < STAGE_COUNT; stage++) {
      for (let passNumber = 1; passNumber <= PASSES; passNumber++) {
        check(
          createPassPlan(seed, passNumber, stage, false),
          `seed ${seed}, stage ${stage}, pass ${passNumber}`,
        );
      }
    }
  }
}

/** Largest value of `measure` over the whole time a pass can be seen or aimed at. */
function largestOver(plan: PassPlan, stride: number, measure: (time: number) => number): number {
  let largest = Number.NEGATIVE_INFINITY;
  for (let time = -LEAD_IN; time <= LONGEST_PASS + plan.lightTime; time += stride) {
    largest = Math.max(largest, measure(time));
  }
  return largest;
}

describe('sinTurns and cosTurns', () => {
  it('agree with the built-in sine and cosine to about eleven digits', () => {
    for (let i = -4000; i <= 4000; i++) {
      const turns = i / 800 + 0.000123;
      expect(Math.abs(sinTurns(turns) - Math.sin(turns * TAU))).toBeLessThan(2e-11);
      expect(Math.abs(cosTurns(turns) - Math.cos(turns * TAU))).toBeLessThan(2e-11);
    }
  });

  it('give the textbook values at the quarter turns', () => {
    expect(sinTurns(0)).toBe(0);
    expect(sinTurns(0.5)).toBe(0);
    expect(sinTurns(1)).toBe(0);
    expect(sinTurns(0.25)).toBeCloseTo(1, 10);
    expect(sinTurns(0.75)).toBeCloseTo(-1, 10);
    expect(cosTurns(0)).toBeCloseTo(1, 10);
    expect(cosTurns(0.25)).toBeCloseTo(0, 12);
    expect(cosTurns(0.5)).toBeCloseTo(-1, 10);
  });

  it('repeat every full turn, mirror around zero and never leave -1 .. 1', () => {
    for (let i = 0; i < 500; i++) {
      const turns = i / 97 - 2.5;
      expect(sinTurns(turns + 3)).toBeCloseTo(sinTurns(turns), 9);
      expect(sinTurns(-turns)).toBeCloseTo(-sinTurns(turns), 12);
      expect(Math.abs(sinTurns(turns))).toBeLessThanOrEqual(1);
    }
  });

  it('have no visible seam where the quarters are folded', () => {
    for (const seam of [-0.75, -0.25, 0.25, 0.75, 1.25]) {
      const step = 1e-7;
      expect(Math.abs(sinTurns(seam + step) - sinTurns(seam - step))).toBeLessThan(1e-10);
      expect(Math.abs(sinTurns(seam))).toBeLessThanOrEqual(1);
    }
  });
});

describe('pass plans', () => {
  it('copy the numbers of their stage', () => {
    for (let stage = 0; stage < STAGE_COUNT; stage++) {
      const info = stageInfo(stage);
      const plan = createPassPlan(7, stage + 1, stage, false);
      expect(plan).toMatchObject({
        passNumber: stage + 1,
        stage,
        duration: CONFIG.pass.seconds,
        lightTime: info.lightTime,
        halfWidth: info.halfWidth,
        maxSpeed: info.maxSpeed,
        unitsPerPulse: info.unitsPerPulse,
        fileUnits: info.fileUnits,
        pointingAmplitude: info.pointingAmplitude,
      });
      expect(plan.motion).toHaveLength(3);
      expect(plan.pointing).toHaveLength(2);
    }
  });

  it('depend only on seed, pass number, stage and mode', () => {
    expect(createPassPlan(5, 3, 2, false)).toEqual(createPassPlan(5, 3, 2, false));
    expect(createPassPlan(5, 3, 2, true)).toEqual(createPassPlan(5, 3, 2, true));
    // A fractional or huge seed is turned into the same whole number as in the engine.
    expect(createPassPlan(4294967296 + 5, 3, 2, false)).toEqual(createPassPlan(5, 3, 2, false));
  });

  it('give every pass and every seed its own motion', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      for (let passNumber = 1; passNumber <= PASSES; passNumber++) {
        seen.add(JSON.stringify(createPassPlan(seed, passNumber, 1, false).motion));
      }
    }
    expect(seen.size).toBe(20 * PASSES);
  });

  it('are the plans the simulation plays', () => {
    const sim = new LaserLinkSim(9, { relaxed: false });
    expect(sim.state.pass).toEqual(createPassPlan(9, 1, 0, false));
    sim.step({ aimDelta: 0 }, CONFIG.pass.leadInSeconds + CONFIG.pass.seconds + 1);
    expect(sim.state.pass).toEqual(createPassPlan(9, 2, 0, false));
  });
});

describe('receiver motion', () => {
  it('is a sum of two slow waves and a slower drift whose amplitudes fit into +/-0.85', () => {
    forEachPlan((plan, label) => {
      const [main, second, drift] = plan.motion;
      if (main === undefined || second === undefined || drift === undefined) throw new Error(label);
      const reach = main.amplitude + second.amplitude + drift.amplitude;
      expect(reach, label).toBeLessThanOrEqual(0.85 + 1e-12);
      expect(reach, label).toBeGreaterThanOrEqual(CONFIG.motion.reachMin - 1e-12);
      expect(main.amplitude, label).toBeGreaterThan(second.amplitude);
      expect(second.frequency, label).toBeGreaterThan(main.frequency);
      expect(drift.frequency, label).toBeLessThan(main.frequency);
      // Slow: the main wave needs many seconds for one swing.
      expect(1 / main.frequency, label).toBeGreaterThan(8);
    });
  });

  it('stays within +/-0.85 at every moment', () => {
    forEachPlan((plan, label) => {
      const farthest = largestOver(plan, 0.05, (time) => Math.abs(receiverX(plan, time)));
      expect(farthest, label).toBeLessThanOrEqual(0.85);
    });
  });

  it('never exceeds the speed limit of its stage', () => {
    forEachPlan((plan, label) => {
      const fastest = largestOver(plan, 0.05, (time) => Math.abs(receiverVelocity(plan, time)));
      expect(fastest, label).toBeLessThanOrEqual(plan.maxSpeed * (1 + 1e-9));
      // The limit is not just theory: every pass comes close to it at some point.
      expect(fastest, label).toBeGreaterThan(plan.maxSpeed * 0.6);
    });
  });

  it('is smooth: no jump from one step to the next', () => {
    for (let stage = 0; stage < STAGE_COUNT; stage++) {
      const plan = createPassPlan(3, stage + 1, stage, false);
      const limit = plan.maxSpeed * DT * (1 + 1e-6);
      let previous = receiverX(plan, -LEAD_IN);
      for (let step = 1; step <= (LEAD_IN + LONGEST_PASS) * 60; step++) {
        const position = receiverX(plan, -LEAD_IN + step * DT);
        expect(Math.abs(position - previous)).toBeLessThanOrEqual(limit);
        previous = position;
      }
    }
  });

  it('never rests for long', () => {
    const stride = 1 / 30;
    forEachPlan((plan, label) => {
      const slow = plan.maxSpeed * CONFIG.motion.restSpeedFraction;
      let current = 0;
      let longest = 0;
      for (let time = -LEAD_IN; time <= LONGEST_PASS + plan.lightTime; time += stride) {
        if (Math.abs(receiverVelocity(plan, time)) < slow) {
          current += stride;
          longest = Math.max(longest, current);
        } else {
          current = 0;
        }
      }
      // The rules check every tenth of a second, hence the small allowance.
      expect(longest, label).toBeLessThanOrEqual(CONFIG.motion.maxRestSeconds + 0.2);
    });
  });

  it('sweeps over a good part of the axis in every pass', () => {
    forEachPlan((plan, label) => {
      let lowest = 1;
      let highest = -1;
      for (let time = 0; time <= plan.duration; time += 0.1) {
        const position = receiverX(plan, time);
        lowest = Math.min(lowest, position);
        highest = Math.max(highest, position);
      }
      expect(highest - lowest, label).toBeGreaterThan(0.5);
    });
  });

  it('reports a velocity that matches the change of position', () => {
    const plan = createPassPlan(11, 2, 1, false);
    const tiny = 1e-4;
    for (let time = -LEAD_IN; time < plan.duration; time += 0.37) {
      const measured = (receiverX(plan, time + tiny) - receiverX(plan, time - tiny)) / (2 * tiny);
      expect(receiverVelocity(plan, time)).toBeCloseTo(measured, 5);
    }
  });

  it('moves faster in stage 2 than in stage 1', () => {
    expect(stageInfo(1).maxSpeed).toBeGreaterThan(stageInfo(0).maxSpeed);
  });
});

describe('lead target', () => {
  it('is the position of the receiver one light-time ahead', () => {
    forEachPlan((plan) => {
      for (const time of [-2, 0, 3.3, 17.5, plan.duration]) {
        expect(leadTarget(plan, time)).toBe(receiverX(plan, time + plan.lightTime));
        expect(leadDistance(plan, time)).toBe(leadTarget(plan, time) - receiverX(plan, time));
      }
    });
  });

  it('is never farther ahead than top speed times light-time', () => {
    forEachPlan((plan, label) => {
      const farthest = largestOver(plan, 0.1, (time) => Math.abs(leadDistance(plan, time)));
      expect(farthest, label).toBeLessThanOrEqual(plan.maxSpeed * plan.lightTime * (1 + 1e-9));
    });
  });

  it('is learnable: leading by "current speed x light-time" lands on the receiver', () => {
    // The motion is slow and regular enough that a simple rule of thumb works; no
    // player has to know the exact future position.
    for (let stage = 0; stage < STAGE_COUNT; stage++) {
      let onReceiver = 0;
      let samples = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const plan = createPassPlan(seed, stage + 1, stage, false);
        for (let time = 0; time <= plan.duration; time += 0.25) {
          const ruleOfThumb = receiverX(plan, time) + receiverVelocity(plan, time) * plan.lightTime;
          samples += 1;
          if (Math.abs(leadTarget(plan, time) - ruleOfThumb) <= plan.halfWidth) onReceiver += 1;
        }
      }
      expect(onReceiver / samples).toBeGreaterThan(0.95);
    }
  });

  it('has to be used: from stage 2 on the receiver often outruns its own width', () => {
    for (let stage = 1; stage < STAGE_COUNT; stage++) {
      let needed = 0;
      let samples = 0;
      for (let seed = 1; seed <= SEEDS; seed++) {
        const plan = createPassPlan(seed, stage + 1, stage, false);
        for (let time = 0; time <= plan.duration; time += 0.25) {
          samples += 1;
          if (Math.abs(leadDistance(plan, time)) > plan.halfWidth) needed += 1;
        }
      }
      expect(needed / samples).toBeGreaterThan(0.25);
    }
  });
});

describe('pointing drift', () => {
  it('is zero in stages 1 and 2 and bounded by the stage amplitude afterwards', () => {
    forEachPlan((plan, label) => {
      const largest = largestOver(plan, 0.1, (time) => Math.abs(pointingOffset(plan, time)));
      if (plan.stage < 2) expect(largest, label).toBe(0);
      else expect(largest, label).toBeLessThanOrEqual(plan.pointingAmplitude * (1 + 1e-9));
    });
  });

  it('grows from about 0.05 in stage 3 to about 0.09 in stage 4', () => {
    expect(stageInfo(2).pointingAmplitude).toBeCloseTo(0.05, 2);
    expect(stageInfo(3).pointingAmplitude).toBeCloseTo(0.09, 2);
  });

  it('changes slowly', () => {
    const shape = CONFIG.pointing;
    forEachPlan((plan, label) => {
      if (plan.pointingAmplitude === 0) return;
      // Fastest possible change of the two waves together, per second.
      const limit =
        plan.pointingAmplitude *
        TAU *
        (shape.primaryShare / shape.primaryPeriodMin +
          (1 - shape.primaryShare) / shape.secondaryPeriodMin);
      const fastest = largestOver(
        plan,
        0.1,
        (time) => Math.abs(pointingOffset(plan, time + DT) - pointingOffset(plan, time)) / DT,
      );
      expect(fastest, label).toBeLessThanOrEqual(limit * (1 + 1e-6));
      expect(limit).toBeLessThan(0.06);
    });
  });
});

describe('cloud schedule', () => {
  it('holds clouds of about two seconds with clear sky in between, inside the pass', () => {
    const shape = CONFIG.clouds;
    for (let seed = 1; seed <= 200; seed++) {
      for (const relaxed of [false, true]) {
        const plan = createPassPlan(seed, 4, 3, relaxed);
        expect(plan.clouds.length).toBeGreaterThanOrEqual(2);
        expect(plan.clouds.length).toBeLessThanOrEqual(5);
        let previousEnd = 0;
        plan.clouds.forEach((cloud, index) => {
          const length = cloud.end - cloud.start;
          expect(length).toBeGreaterThanOrEqual(shape.minSeconds);
          expect(length).toBeLessThanOrEqual(shape.maxSeconds);
          expect(length).toBeCloseTo(2, 0);
          if (index === 0) {
            expect(cloud.start).toBeGreaterThanOrEqual(shape.firstStartMin);
            expect(cloud.start).toBeLessThanOrEqual(shape.firstStartMax);
            // The announcement always comes after the link has opened.
            expect(cloud.start - shape.warnSeconds).toBeGreaterThan(0);
          } else {
            expect(cloud.start - previousEnd).toBeGreaterThanOrEqual(shape.gapMin - 1e-9);
            expect(cloud.start - previousEnd).toBeLessThanOrEqual(shape.gapMax + 1e-9);
          }
          expect(cloud.end).toBeLessThan(plan.duration);
          previousEnd = cloud.end;
        });
      }
    }
  });

  it('is what isClouded() reports', () => {
    const plan = createPassPlan(4, 4, 3, false);
    const first = plan.clouds[0];
    if (first === undefined) throw new Error('No cloud.');
    expect(isClouded(plan, first.start - 0.001)).toBe(false);
    expect(isClouded(plan, first.start)).toBe(true);
    expect(isClouded(plan, (first.start + first.end) / 2)).toBe(true);
    expect(isClouded(plan, first.end)).toBe(false);
    expect(isClouded(createPassPlan(4, 1, 0, false), 10)).toBe(false);
  });

  it('is exposed through currentCloud() while the pass runs', () => {
    const sim = new LaserLinkSim(4, { relaxed: false });
    const oracle = createOracle();
    expect(currentCloud(sim.state)).toBeNull();
    while (sim.state.stage < 3) sim.step(oracle(sim), DT);
    expect(currentCloud(sim.state)).toEqual(sim.state.pass.clouds[0]);
    while (sim.state.cloud.index === 0 && sim.state.phase !== 'over') sim.step(oracle(sim), DT);
    expect(currentCloud(sim.state)).toEqual(sim.state.pass.clouds[1] ?? null);
    sim.step({ aimDelta: 0 }, 1000);
    expect(currentCloud(sim.state)).toBeNull();
  });
});

describe('formulas for the HUD', () => {
  const plan = createPassPlan(1, 1, 0, false);

  it('dataPerPulse: the base value, doubled at full lock', () => {
    expect(dataPerPulse(plan, 0)).toBe(plan.unitsPerPulse);
    expect(dataPerPulse(plan, 0.5)).toBe(plan.unitsPerPulse * 1.5);
    expect(dataPerPulse(plan, 1)).toBe(plan.unitsPerPulse * 2);
    expect(dataPerPulse(plan, 7)).toBe(plan.unitsPerPulse * 2);
    expect(dataPerPulse(plan, -1)).toBe(plan.unitsPerPulse);
  });

  it('bestDataRate: every pulse received at full lock', () => {
    expect(bestDataRate(plan)).toBe(CONFIG.pulses.perSecond * plan.unitsPerPulse * 2);
    // The farther the stage, the less data each second can deliver.
    const rates = [0, 1, 2, 3].map((stage) =>
      bestDataRate(createPassPlan(1, stage + 1, stage, false)),
    );
    expect(rates[2]).toBeLessThan(rates[1] as number);
    expect(rates[3]).toBeLessThan(rates[2] as number);
  });

  it('hitsToFinish: counts the hits a perfect player really needs', () => {
    const sim = new LaserLinkSim(2, { relaxed: false });
    const oracle = createOracle();
    const predicted = hitsToFinish(sim.state.pass, 0, 0);
    let halfway = 0;
    while (sim.state.stage === 0) {
      sim.step(oracle(sim), DT);
      if (halfway === 0 && sim.state.fileFraction >= 0.5) {
        halfway =
          sim.state.stats.pulsesReceived +
          hitsToFinish(sim.state.pass, sim.state.data, sim.state.lock);
      }
    }
    expect(sim.state.stats.pulsesReceived).toBe(predicted);
    expect(halfway).toBe(predicted);
    expect(hitsToFinish(plan, plan.fileUnits, 1)).toBe(0);
    expect(hitsToFinish(plan, plan.fileUnits - 1, 1)).toBe(1);
    expect(hitsToFinish(plan, 0, 1)).toBe(Math.ceil(plan.fileUnits / (plan.unitsPerPulse * 2)));
    expect(hitsToFinish(plan, 0, 0)).toBeGreaterThan(hitsToFinish(plan, 0, 1));
  });

  it('bestCaseSpareSeconds: predicts the time a perfect player banks', () => {
    const sim = new LaserLinkSim(2, { relaxed: false });
    const oracle = createOracle();
    expect(bestCaseSpareSeconds(sim.state)).toBe(0);
    const predictions: number[] = [];
    while (sim.state.stage === 0) {
      sim.step(oracle(sim), DT);
      if (sim.state.stage === 0 && sim.state.phase === 'pass') {
        predictions.push(bestCaseSpareSeconds(sim.state));
      }
    }
    const banked = sim.state.files[0]?.bankedSeconds ?? 0;
    for (const prediction of predictions) expect(Math.abs(prediction - banked)).toBeLessThan(0.15);
  });

  it('bestCaseSpareSeconds: turns negative once the file can no longer be completed', () => {
    const sim = new LaserLinkSim(2, { relaxed: false });
    const idle = { aimDelta: 0 };
    sim.step(idle, CONFIG.pass.leadInSeconds + 1);
    expect(bestCaseSpareSeconds(sim.state)).toBeGreaterThan(0);
    expect(requiredDataRate(sim.state)).toBeLessThan(bestDataRate(sim.state.pass));
    sim.step(idle, CONFIG.pass.seconds - 6);
    expect(sim.state.phase).toBe('pass');
    expect(bestCaseSpareSeconds(sim.state)).toBeLessThan(0);
    expect(requiredDataRate(sim.state)).toBeGreaterThan(bestDataRate(sim.state.pass));
  });

  it('requiredDataRate: what is missing divided by the time that is left', () => {
    const sim = new LaserLinkSim(2, { relaxed: false });
    expect(requiredDataRate(sim.state)).toBe(0);
    sim.step({ aimDelta: 0 }, CONFIG.pass.leadInSeconds + 12);
    const { pass, data, passTime } = sim.state;
    expect(requiredDataRate(sim.state)).toBeCloseTo(
      (pass.fileUnits - data) / (pass.duration - passTime),
      9,
    );
    sim.step({ aimDelta: 0 }, 1000);
    expect(requiredDataRate(sim.state)).toBe(0);
  });

  it('clocks: count down to the link and through the pass', () => {
    const sim = new LaserLinkSim(2, { relaxed: false });
    expect(secondsUntilLinkOpens(sim.state)).toBe(CONFIG.pass.leadInSeconds);
    expect(secondsLeftInPass(sim.state)).toBe(CONFIG.pass.seconds);
    sim.step({ aimDelta: 0 }, 1);
    expect(secondsUntilLinkOpens(sim.state)).toBeCloseTo(CONFIG.pass.leadInSeconds - 1, 9);
    sim.step({ aimDelta: 0 }, CONFIG.pass.leadInSeconds + 4);
    expect(secondsUntilLinkOpens(sim.state)).toBe(0);
    expect(secondsLeftInPass(sim.state)).toBeCloseTo(CONFIG.pass.seconds - 5, 9);
    sim.step({ aimDelta: 0 }, 1000);
    expect(secondsLeftInPass(sim.state)).toBe(0);
  });

  it('pulseAt: reads the ring oldest first and stays inside it', () => {
    const sim = new LaserLinkSim(2, { relaxed: false });
    sim.step({ aimDelta: 0 }, CONFIG.pass.leadInSeconds + 5);
    const { pulses } = sim.state;
    expect(pulses.count).toBeGreaterThan(5);
    for (let i = 1; i < pulses.count; i++) {
      expect(pulseAt(sim.state, i).firedAt).toBeGreaterThan(pulseAt(sim.state, i - 1).firedAt);
    }
    expect(pulseAt(sim.state, 0)).toBe(pulses.slots[pulses.head]);
    expect(pulseAt(sim.state, -1)).toBe(pulseAt(sim.state, 0));
    expect(pulseAt(sim.state, pulses.count)).toBe(pulseAt(sim.state, 0));
  });

  it('ghostVisible: always in relaxed mode, in stage 1 for first-time players', () => {
    const normal = new LaserLinkSim(2, { relaxed: false });
    const relaxed = new LaserLinkSim(2, { relaxed: true });
    const oracle = createOracle();
    expect(ghostVisible(normal.state, true)).toBe(true);
    expect(ghostVisible(normal.state, false)).toBe(false);
    expect(ghostVisible(relaxed.state, false)).toBe(true);
    while (normal.state.stage === 0) normal.step(oracle(normal), DT);
    while (relaxed.state.stage === 0) relaxed.step(oracle(relaxed), DT);
    expect(ghostVisible(normal.state, true)).toBe(false);
    expect(ghostVisible(relaxed.state, false)).toBe(true);
    relaxed.step({ aimDelta: 0 }, 1000);
    expect(ghostVisible(relaxed.state, true)).toBe(false);
  });

  it('medalFor: bronze, silver and gold by score, and nothing without a success', () => {
    const { bronze, silver, gold } = CONFIG.medals;
    expect(medalFor(bronze - 1, true)).toBeNull();
    expect(medalFor(bronze, true)).toBe('bronze');
    expect(medalFor(silver - 1, true)).toBe('bronze');
    expect(medalFor(silver, true)).toBe('silver');
    expect(medalFor(gold - 1, true)).toBe('silver');
    expect(medalFor(gold, true)).toBe('gold');
    expect(medalFor(gold + 1000, false)).toBeNull();
  });
});

describe('stage descriptors', () => {
  it('stageInfo: returns the nearest stage for any index', () => {
    expect(stageInfo(0).id).toBe('first-light');
    expect(stageInfo(1).id).toBe('cat-video');
    expect(stageInfo(2).id).toBe('deep-space');
    expect(stageInfo(3).id).toBe('farthest-link');
    expect(stageInfo(-5)).toBe(stageInfo(0));
    expect(stageInfo(99)).toBe(stageInfo(3));
    expect(stageInfo(Number.NaN)).toBe(stageInfo(0));
    expect(stageInfo(1.7)).toBe(stageInfo(1));
  });

  it('carry the real figures of the fact sheets (change them only together with a source)', () => {
    const real = CONFIG.stages.map((stage) => ({
      title: stage.title,
      date: stage.date,
      km: stage.distanceMillionKm,
      miles: stage.distanceMillionMiles,
      mbps: stage.dataRateMbps,
      light: stage.quotedLightSeconds,
    }));
    expect(real).toEqual([
      // fact: dsoc-first-light-nov-2023
      { title: 'First light', date: 'November 14, 2023', km: 16, miles: 10, mbps: null, light: 50 },
      // fact: dsoc-cat-video-dec-2023
      { title: 'Cat video', date: 'December 11, 2023', km: 31, miles: 19, mbps: 267, light: 101 },
      // fact: dsoc-april-2024-140-million-miles
      {
        title: '140 million miles',
        date: 'April 8, 2024',
        km: 226,
        miles: 140,
        mbps: 25,
        light: null,
      },
      // fact: dsoc-farthest-records-2024
      {
        title: 'Farthest link',
        date: 'December 3, 2024',
        km: 494,
        miles: 307,
        mbps: null,
        light: null,
      },
    ]);
  });

  it('name the fact-sheet entries behind their real figures', () => {
    for (const stage of CONFIG.stages) {
      expect(stage.factIds.length).toBeGreaterThanOrEqual(1);
      for (const id of stage.factIds) expect(id).toMatch(/^dsoc-[a-z0-9-]+$/);
      expect(stage.file.length).toBeGreaterThan(0);
      expect(stage.distanceLabel).toContain(String(stage.distanceMillionMiles));
      expect(stage.distanceLabel).toContain(String(stage.distanceMillionKm));
    }
  });

  it('realLightSeconds: quoted where NASA gives a figure, calculated otherwise', () => {
    expect(realLightSeconds(stageInfo(0))).toBe(50);
    expect(realLightSeconds(stageInfo(1))).toBe(101);
    // 226 million km and 494 million km at 299,792.458 km/s: about 12.6 and 27.5 minutes.
    expect(realLightSeconds(stageInfo(2))).toBeCloseTo(753.9, 0);
    expect(realLightSeconds(stageInfo(3))).toBeCloseTo(1647.8, 0);
    // The quoted figures agree with the same calculation to within a few seconds.
    expect(16e6 / CONFIG.lightSpeedKmPerSecond).toBeCloseTo(50, -1);
    expect(31e6 / CONFIG.lightSpeedKmPerSecond).toBeCloseTo(101, -1);
  });
});

describe('CONFIG', () => {
  const stages = CONFIG.stages;

  it('orders the stages by distance: longer light-time, narrower receiver, weaker link', () => {
    expect(stages).toHaveLength(4);
    expect(new Set(stages.map((stage) => stage.id)).size).toBe(4);
    for (let i = 1; i < stages.length; i++) {
      const near = stages[i - 1];
      const far = stages[i];
      if (near === undefined || far === undefined) throw new Error('Missing stage.');
      expect(far.distanceMillionKm).toBeGreaterThan(near.distanceMillionKm);
      expect(far.lightTime).toBeGreaterThan(near.lightTime);
      expect(far.halfWidth).toBeLessThan(near.halfWidth);
      expect(far.unitsPerPulse).toBeLessThanOrEqual(near.unitsPerPulse);
      expect(far.pointingAmplitude).toBeGreaterThanOrEqual(near.pointingAmplitude);
    }
  });

  it('keeps the stage numbers close to the design brief', () => {
    expect(stages.map((stage) => stage.lightTime)).toEqual([0.7, 1.0, 1.5, 2.0]);
    expect(stages.map((stage) => stage.halfWidth)).toEqual([0.17, 0.14, 0.11, 0.09]);
    expect(stages.map((stage) => stage.cloudy)).toEqual([false, false, false, true]);
    expect(stages.map((stage) => stage.pointingAmplitude > 0)).toEqual([false, false, true, true]);
    expect(CONFIG.pulses.perSecond).toBe(15);
    expect(CONFIG.session.passes).toBe(6);
    expect(CONFIG.receiver.relaxedWidthFactor).toBeCloseTo(1.2, 2);
    expect(CONFIG.lock.buildSeconds).toBeCloseTo(1.5, 1);
    expect(CONFIG.lock.holdSeconds).toBeCloseTo(0.4, 1);
    expect(CONFIG.clouds.warnSeconds).toBe(1.5);
    expect(CONFIG.score).toMatchObject({
      perFile: 250,
      perBankedSecond: 8,
      lockBonus: 150,
      perUnusedPass: 200,
    });
  });

  it('guarantees that no session can last longer than 300 seconds', () => {
    const perPass = CONFIG.pass.leadInSeconds + LONGEST_PASS;
    expect(CONFIG.session.passes * perPass).toBeLessThan(300);
    expect(CONFIG.pass.relaxedSeconds).toBeGreaterThan(CONFIG.pass.seconds);
  });

  it('gives every file a size that a perfect player can download within the pass', () => {
    for (let stage = 0; stage < STAGE_COUNT; stage++) {
      const plan = createPassPlan(1, stage + 1, stage, false);
      const seconds = plan.lightTime + hitsToFinish(plan, 0, 0) / CONFIG.pulses.perSecond;
      expect(seconds).toBeLessThan(plan.duration * 0.75);
      expect(seconds).toBeGreaterThan(plan.duration * 0.5);
    }
  });

  it('has medal thresholds in ascending order that a good session can reach', () => {
    const { bronze, silver, gold } = CONFIG.medals;
    expect(bronze).toBeGreaterThan(CONFIG.score.perFile * STAGE_COUNT);
    expect(silver).toBeGreaterThan(bronze);
    expect(gold).toBeGreaterThan(silver);
    const best =
      STAGE_COUNT * (CONFIG.score.perFile + CONFIG.score.lockBonus) +
      CONFIG.score.perUnusedPass * (CONFIG.session.passes - STAGE_COUNT) +
      CONFIG.score.perBankedSecond * CONFIG.pass.seconds;
    expect(gold).toBeLessThan(best);
  });

  it('cannot be changed while the game runs', () => {
    expect(Object.isFrozen(CONFIG)).toBe(true);
    expect(Object.isFrozen(CONFIG.pass)).toBe(true);
    expect(Object.isFrozen(CONFIG.stages)).toBe(true);
    expect(Object.isFrozen(CONFIG.stages[0])).toBe(true);
    expect(() => {
      (CONFIG.pass as { seconds: number }).seconds = 1;
    }).toThrow();
    expect(CONFIG.pass.seconds).toBeGreaterThan(1);
  });
});
