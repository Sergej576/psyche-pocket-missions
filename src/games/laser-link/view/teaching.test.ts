import { describe, expect, it } from 'vitest';
import { TEACH_TOPICS } from '../logic/sim';
import { GAP, QUIET_START, TOPIC_PLAN, TopicPacer, URGENT_GAP } from './teaching';

/** Runs the pacer in steps of a tenth of a second and records what it shows, and when. */
function run(pacer: TopicPacer, from: number, to: number, shown: [string, number][]): void {
  for (let tenth = Math.round(from * 10); tenth <= Math.round(to * 10); tenth++) {
    const now = tenth / 10;
    const topic = pacer.next(now);
    if (topic !== null) shown.push([topic, now]);
  }
}

describe('topic pacing', () => {
  it('has a plan for every topic the rules raise', () => {
    for (const topic of TEACH_TOPICS) expect(TOPIC_PLAN[topic], topic).toBeDefined();
    expect(TOPIC_PLAN['laser-link.light-time']).toBeDefined();
  });

  it('keeps the first seconds quiet, except for something urgent', () => {
    const pacer = new TopicPacer();
    pacer.offer('laser-link.laser-vs-radio', 0);
    expect(pacer.next(1)).toBeNull();
    pacer.offer('laser-link.point-ahead', 2);
    expect(pacer.next(2)).toBe('laser-link.point-ahead');
    expect(pacer.next(QUIET_START + 1)).toBeNull();
    expect(pacer.next(2 + GAP)).toBe('laser-link.laser-vs-radio');
  });

  it('shows at most one topic per gap, the most important first', () => {
    const pacer = new TopicPacer();
    const shown: [string, number][] = [];
    pacer.offer('laser-link.ground-stations', 10);
    pacer.offer('laser-link.cat-video', 10);
    pacer.offer('laser-link.laser-vs-radio', 10);
    run(pacer, 10, 60, shown);
    expect(shown.map(([id]) => id)).toEqual([
      'laser-link.cat-video',
      'laser-link.laser-vs-radio',
      'laser-link.ground-stations',
    ]);
    expect(shown.map(([, at]) => at)).toEqual([10, 10 + GAP, 10 + 2 * GAP]);
  });

  it('lets an urgent topic through after the shorter gap', () => {
    const pacer = new TopicPacer();
    pacer.offer('laser-link.cat-video', 10);
    expect(pacer.next(10)).toBe('laser-link.cat-video');
    pacer.offer('laser-link.clouds', 12);
    expect(pacer.next(10 + URGENT_GAP - 0.5)).toBeNull();
    expect(pacer.next(10 + URGENT_GAP)).toBe('laser-link.clouds');
  });

  it('holds a topic back for a moment so that a more urgent one can take the slot', () => {
    const pacer = new TopicPacer();
    const shown: [string, number][] = [];
    pacer.offer('laser-link.first-light', 3.7);
    run(pacer, 3.7, 6.9, shown);
    pacer.offer('laser-link.point-ahead', 7);
    run(pacer, 7, 30, shown);
    expect(shown[0]).toEqual(['laser-link.point-ahead', 7]);
    expect(shown[1]).toEqual(['laser-link.first-light', 7 + GAP]);
  });

  it('drops a topic about a passing moment when it waited too long', () => {
    const pacer = new TopicPacer();
    pacer.offer('laser-link.cat-video', 10);
    expect(pacer.next(10)).toBe('laser-link.cat-video');
    pacer.offer('laser-link.clouds', 11);
    const keep = TOPIC_PLAN['laser-link.clouds']?.keepFor ?? 0;
    // Nothing is asked until long after the cloud has gone.
    expect(pacer.next(11 + keep + 1)).toBeNull();
  });

  it('never shows a topic twice, also when it is offered again or forced', () => {
    const pacer = new TopicPacer();
    pacer.offer('laser-link.point-ahead', 1);
    expect(pacer.next(1)).toBe('laser-link.point-ahead');
    pacer.offer('laser-link.point-ahead', 40);
    expect(pacer.next(40)).toBeNull();
    expect(pacer.force('laser-link.point-ahead', 50)).toBe(false);
    expect(pacer.force('laser-link.demo-complete', 50)).toBe(true);
    expect(pacer.shown).toEqual(['laser-link.point-ahead', 'laser-link.demo-complete']);
  });
});
