import { describe, expect, it } from 'vitest';
import { TOPIC_GAP_SECONDS, TopicQueue } from './teacher';

function queue() {
  const raised: string[] = [];
  const blocking: string[] = [];
  const q = new TopicQueue((id, isBlocking) => {
    raised.push(id);
    if (isBlocking) blocking.push(id);
  });
  return { q, raised, blocking };
}

describe('TopicQueue', () => {
  it('raises the first topic at once and waits the gap before the next', () => {
    const { q, raised } = queue();
    q.request('a', 1, 0);
    q.request('b', 1, 0);
    q.update(0);
    expect(raised).toEqual(['a']);
    q.update(TOPIC_GAP_SECONDS - 0.1);
    expect(raised).toEqual(['a']);
    q.update(TOPIC_GAP_SECONDS);
    expect(raised).toEqual(['a', 'b']);
  });

  it('lets the more important topic go first, and the older one on a tie', () => {
    const { q, raised } = queue();
    q.request('first', 1, 0);
    q.update(0);
    q.request('low', 1, 1);
    q.request('high', 5, 2);
    q.request('high-later', 5, 3);
    q.update(15);
    q.update(30);
    q.update(45);
    expect(raised).toEqual(['first', 'high', 'high-later', 'low']);
  });

  it('drops a topic that waited too long', () => {
    const { q, raised } = queue();
    q.request('now', 1, 0);
    q.update(0);
    q.request('stale', 1, 1, 10);
    q.request('fresh', 0, 5, 60);
    q.update(16);
    expect(raised).toEqual(['now', 'fresh']);
    expect(q.size).toBe(0);
  });

  it('never raises a topic twice', () => {
    const { q, raised } = queue();
    expect(q.request('a', 1, 0)).toBe(true);
    q.update(0);
    expect(q.request('a', 9, 1)).toBe(false);
    expect(q.raiseNow('a', 30)).toBe(false);
    q.update(60);
    expect(raised).toEqual(['a']);
  });

  it('raises at once outside the queue (blocking or last notes) and restarts the gap', () => {
    const { q, raised, blocking } = queue();
    q.request('waiting', 1, 0);
    expect(q.raiseNow('waiting', 0, true)).toBe(true);
    expect(blocking).toEqual(['waiting']);
    q.request('next', 1, 1);
    q.update(10);
    expect(raised).toEqual(['waiting']);
    q.update(15);
    expect(raised).toEqual(['waiting', 'next']);
  });
});
