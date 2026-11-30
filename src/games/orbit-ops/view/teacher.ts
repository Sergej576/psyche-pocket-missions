/**
 * ORBIT OPS - when to teach what.
 *
 * The rules raise a teaching moment ('teach' event) whenever something worth
 * explaining happens, and in a busy stretch several come at once. Showing every
 * one immediately would bury the player in "Did you know?" toasts, so they pass
 * through this queue:
 *
 *  - at most one topic per GAP seconds of play;
 *  - while waiting, the most important topic goes first (ties: the oldest);
 *  - a topic that has waited too long is dropped, because the moment it explained
 *    is over (it can still be read later in the Mission Log if it comes up again);
 *  - a topic is never raised twice in one session.
 *
 * Play time is passed in by the caller (the sum of the update steps), so the
 * queue never reads a clock and stands still while the game is paused.
 */

/** Seconds of play between two topics. */
export const TOPIC_GAP_SECONDS = 15;
/** Default seconds a topic may wait in the queue before it is dropped. */
export const TOPIC_MAX_WAIT_SECONDS = 45;

interface Waiting {
  id: string;
  priority: number;
  requestedAt: number;
  expiresAt: number;
}

/** Raises one topic: (topic id, blocking). */
export type RaiseTopic = (topicId: string, blocking: boolean) => void;

/** The rate-limited, prioritised queue of teaching topics of one session. */
export class TopicQueue {
  private readonly raise: RaiseTopic;
  private readonly gap: number;
  private readonly waiting: Waiting[] = [];
  /** Topics already raised or waiting: none is ever queued twice. */
  private readonly seen = new Set<string>();
  private lastRaisedAt = Number.NEGATIVE_INFINITY;

  constructor(raise: RaiseTopic, gapSeconds = TOPIC_GAP_SECONDS) {
    this.raise = raise;
    this.gap = gapSeconds;
  }

  /** True once the topic has been raised or is waiting. */
  has(topicId: string): boolean {
    return this.seen.has(topicId);
  }

  /** How many topics are waiting. */
  get size(): number {
    return this.waiting.length;
  }

  /**
   * Asks for a topic. It is raised by update() once the gap since the last topic
   * has passed and nothing more important is waiting. Returns false when the
   * topic was raised or queued before.
   */
  request(
    topicId: string,
    priority: number,
    now: number,
    maxWait = TOPIC_MAX_WAIT_SECONDS,
  ): boolean {
    if (this.seen.has(topicId)) return false;
    this.seen.add(topicId);
    this.waiting.push({ id: topicId, priority, requestedAt: now, expiresAt: now + maxWait });
    return true;
  }

  /**
   * Raises a topic at once, outside the queue: for a blocking topic at a natural
   * pause, or for the last notes of a session that is about to end. The gap starts
   * again from here. Returns false when the topic was raised before; a topic that
   * was only waiting is taken out of the queue and raised.
   */
  raiseNow(topicId: string, now: number, blocking = false): boolean {
    const index = this.waiting.findIndex((entry) => entry.id === topicId);
    if (index !== -1) this.waiting.splice(index, 1);
    else if (this.seen.has(topicId)) return false;
    this.seen.add(topicId);
    this.lastRaisedAt = now;
    this.raise(topicId, blocking);
    return true;
  }

  /** Call once per update step with the play time; raises at most one topic. */
  update(now: number): void {
    if (this.waiting.length === 0 || now - this.lastRaisedAt < this.gap) return;
    let best = -1;
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      const entry = this.waiting[i] as Waiting;
      if (entry.expiresAt < now) {
        this.waiting.splice(i, 1);
        if (best > i) best -= 1;
        continue;
      }
      const current = best === -1 ? undefined : this.waiting[best];
      if (
        current === undefined ||
        entry.priority > current.priority ||
        (entry.priority === current.priority && entry.requestedAt <= current.requestedAt)
      ) {
        best = i;
      }
    }
    if (best === -1) return;
    const [chosen] = this.waiting.splice(best, 1);
    if (chosen === undefined) return;
    this.lastRaisedAt = now;
    this.raise(chosen.id, false);
  }
}
