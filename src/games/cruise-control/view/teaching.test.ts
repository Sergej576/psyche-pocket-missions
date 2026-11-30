import { describe, expect, it } from 'vitest';
import { TEACH_TOPICS } from '../logic/sim';
import { MIN_GAP_SECONDS, TEACH_PLAN, TopicScheduler } from './teaching';

describe('TopicScheduler', () => {
  it('raises the first topic at once and then waits for the gap', () => {
    const topics = new TopicScheduler(10);
    topics.offer('a', 1, 0, 30);
    topics.offer('b', 1, 0, 30);
    expect(topics.poll(0)).toBe('a');
    expect(topics.poll(5)).toBeNull();
    expect(topics.poll(9.9)).toBeNull();
    expect(topics.poll(10)).toBe('b');
    expect(topics.poll(30)).toBeNull();
  });

  it('lets the most important waiting topic go first, then the oldest', () => {
    const topics = new TopicScheduler(10);
    topics.markRaised('x', 0);
    topics.offer('low', 1, 1, 60);
    topics.offer('high-late', 3, 3, 60);
    topics.offer('high-early', 3, 2, 60);
    expect(topics.poll(10)).toBe('high-late');
    expect(topics.poll(20)).toBe('high-early');
    expect(topics.poll(30)).toBe('low');
  });

  it('drops a topic whose moment has passed', () => {
    const topics = new TopicScheduler(10);
    topics.markRaised('x', 0);
    topics.offer('short', 2, 1, 4);
    expect(topics.isWaiting('short')).toBe(true);
    expect(topics.poll(10)).toBeNull();
    expect(topics.isWaiting('short')).toBe(false);
  });

  it('never raises a topic twice, also when it is offered again', () => {
    const topics = new TopicScheduler(1);
    topics.offer('a', 1, 0, 10);
    expect(topics.poll(0)).toBe('a');
    topics.offer('a', 1, 5, 10);
    expect(topics.poll(5)).toBeNull();
    expect(topics.wasRaised('a')).toBe(true);
  });

  it('counts a topic raised outside the queue for the gap and forgets its queued copy', () => {
    const topics = new TopicScheduler(10);
    topics.offer('blocking', 3, 0, 30);
    topics.markRaised('blocking', 2);
    topics.offer('next', 1, 3, 30);
    expect(topics.poll(11)).toBeNull();
    expect(topics.poll(12)).toBe('next');
  });
});

describe('TEACH_PLAN', () => {
  it('has a plan for every teaching moment of the rules', () => {
    expect(Object.keys(TEACH_PLAN).sort()).toEqual([...TEACH_TOPICS].sort());
  });

  it('uses exactly one blocking panel and one closing topic', () => {
    const modes = Object.values(TEACH_PLAN).map((plan) => plan.mode);
    expect(modes.filter((mode) => mode === 'block')).toHaveLength(1);
    expect(modes.filter((mode) => mode === 'now')).toHaveLength(1);
    expect(TEACH_PLAN['cruise-control.pressure-anomaly'].mode).toBe('block');
  });

  it('keeps the gap close to the 15 seconds the design asks for', () => {
    expect(MIN_GAP_SECONDS).toBeGreaterThanOrEqual(10);
    expect(MIN_GAP_SECONDS).toBeLessThanOrEqual(15);
  });
});
