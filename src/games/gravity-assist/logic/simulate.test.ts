/**
 * GRAVITY ASSIST: tests of runSession(), the one-call "play a whole session"
 * used by the balance tests and by the in-game test hook.
 */

import { describe, expect, it } from 'vitest';
import { CONFIG } from './config';
import { medalForScore } from './sim';
import { runSession } from './simulate';

describe('runSession', () => {
  it('reports a won session', () => {
    const summary = runSession(7, 'expert');
    expect(summary.seed).toBe(7);
    expect(summary.policy).toBe('expert');
    expect(summary.relaxed).toBe(false);
    expect(summary.result).toBe('success');
    expect(summary.reasonId).toBe('default');
    expect(summary.progress).toBe(1);
    expect(summary.score).toBeGreaterThan(CONFIG.medals.gold);
    expect(summary.medal).toBe('gold');
    expect(summary.medal).toBe(medalForScore(summary.score));
    expect(summary.seconds).toBeGreaterThan(120);
    expect(summary.seconds).toBeLessThan(240);
    expect(summary.hash).toMatch(/^[0-9a-f]{8}$/);
    expect(summary.stats).toMatchObject({
      stagesPassed: 5,
      attemptsLeft: 3,
      stars: 15,
      flybys: 5,
      atmosphere: 0,
      weakBoost: 0,
      wrongSide: 0,
      rejected: 0,
    });
    expect(summary.stats.xenonSaved).toBeGreaterThan(0.3);
    expect(summary.stats.xenonSaved).toBeLessThan(1);
    expect(summary.stats.thrustSeconds).toBeGreaterThan(3);
    expect(summary.stats.teachMoments).toBeGreaterThanOrEqual(8);
    expect(summary.stats.longestFlybySeconds).toBeGreaterThan(20);
    expect(summary.stats.longestFlybySeconds).toBeLessThan(CONFIG.maxStageSeconds);
    // The model's version of the real flyby: about +1,000 mph.
    expect(summary.stats.flightDayBoostMph).toBeGreaterThan(950);
    expect(summary.stats.flightDayBoostMph).toBeLessThan(1050);
  });

  it('reports a lost session', () => {
    const summary = runSession(7, 'idle');
    expect(summary.result).toBe('failure');
    expect(summary.reasonId).toBe('attempts-exhausted');
    expect(summary.score).toBe(0);
    expect(summary.medal).toBeNull();
    expect(summary.progress).toBe(0);
    expect(summary.stats).toMatchObject({
      stagesPassed: 0,
      attemptsLeft: 0,
      stars: 0,
      flybys: 3,
      weakBoost: 3,
      thrustSeconds: 0,
      flightDayBoostMph: null,
    });
  });

  it('is repeatable, and the fingerprint tells sessions apart', () => {
    expect(runSession(3, 'casual')).toEqual(runSession(3, 'casual'));
    expect(runSession(3, 'casual').hash).not.toBe(runSession(4, 'casual').hash);
    expect(runSession(3, 'casual').hash).not.toBe(runSession(3, 'expert').hash);
  });

  it('applies the relaxed setting', () => {
    const normal = runSession(9, 'expert');
    const relaxed = runSession(9, 'expert', { relaxed: true });
    expect(relaxed.relaxed).toBe(true);
    expect(relaxed.result).toBe('success');
    // The same five approaches take about 30 % longer.
    expect(relaxed.seconds).toBeGreaterThan(normal.seconds * 1.15);
    expect(relaxed.hash).not.toBe(normal.hash);
  });

  it('stops at maxSeconds and says so', () => {
    const summary = runSession(7, 'expert', { maxSeconds: 30 });
    expect(summary.result).toBe('unfinished');
    expect(summary.reasonId).toBe('unfinished');
    expect(summary.medal).toBeNull();
    expect(summary.seconds).toBeCloseTo(30, 1);
    expect(summary.progress).toBeGreaterThan(0);
    expect(summary.progress).toBeLessThan(1);
  });
});
