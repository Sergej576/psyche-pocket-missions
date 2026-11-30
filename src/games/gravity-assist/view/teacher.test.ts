import { describe, expect, it } from 'vitest';
import { TopicScheduler } from './teacher';

function scheduler(): TopicScheduler {
  return new TopicScheduler({
    gapSeconds: 12,
    maxWaitSeconds: 30,
    priority: { high: 9, mid: 5, low: 1 },
  });
}

describe('TopicScheduler', () => {
  it('shows the first topic at once', () => {
    const topics = scheduler();
    topics.offer('mid', 0);
    expect(topics.poll(0)).toBe('mid');
    expect(topics.poll(1)).toBeNull();
  });

  it('keeps at least the gap between two topics', () => {
    const topics = scheduler();
    topics.offer('mid', 0);
    topics.offer('low', 1);
    expect(topics.poll(1)).toBe('mid');
    expect(topics.poll(12.5)).toBeNull();
    expect(topics.poll(13)).toBe('low');
  });

  it('lets the most important waiting topic go first, the oldest among equals', () => {
    const topics = scheduler();
    topics.offer('low', 0);
    expect(topics.poll(0)).toBe('low');
    topics.offer('mid', 2);
    topics.offer('high', 5);
    expect(topics.poll(12)).toBe('high');
    expect(topics.poll(24)).toBe('mid');
  });

  it('drops a topic that waited too long', () => {
    const topics = scheduler();
    topics.offer('high', 0);
    expect(topics.poll(0)).toBe('high');
    topics.offer('low', 1);
    expect(topics.poll(40)).toBeNull();
    expect(topics.poll(80)).toBeNull();
  });

  it('never offers the same topic twice', () => {
    const topics = scheduler();
    topics.offer('mid', 0);
    expect(topics.poll(0)).toBe('mid');
    topics.offer('mid', 20);
    expect(topics.poll(20)).toBeNull();
    topics.offer('low', 21);
    expect(topics.poll(21)).toBe('low');
  });
});
