/**
 * CRUISE CONTROL - when to teach what.
 *
 * The rules raise a 'teach' event whenever an explanation fits (26 of them in a
 * three-minute session). Shown as they come, they would bury the player in "Did you
 * know?" notes, so the game passes them through a TopicScheduler:
 *
 *   - at most one topic per MIN_GAP_SECONDS of play (12 s: a three-minute session
 *     has room for about fifteen);
 *   - while one waits, the most important waiting topic goes first;
 *   - a topic that waited too long (its moment has passed) is dropped;
 *   - no topic is ever raised twice.
 *
 * TEACH_PLAN says how important each teaching moment is and how long it stays
 * relevant. Everything runs on play time (the simulation's clock), so fast-forwarded
 * test runs and real play behave the same.
 */

import type { TeachTopic } from '../logic/sim';

/** Seconds of play between two non-blocking topics (the spec asks for about 15). */
export const MIN_GAP_SECONDS = 12;

/** How a teaching moment of the rules is handled. */
export interface TeachPlan {
  /**
   * 'queue'   wait for a free slot (the normal case);
   * 'later'   the rules raise it too early: the game offers it itself at a better moment;
   * 'block'   the one blocking panel of a session (the engine is locked anyway);
   * 'now'     raised at once, ignoring the gap (the last word of a session).
   */
  mode: 'queue' | 'later' | 'block' | 'now';
  /** 1 (nice to know) to 5 (needed right now); see TEACH_PLAN. */
  priority: number;
  /** Seconds of play after which a waiting topic is no longer worth showing. */
  ttl: number;
}

/**
 * How each teaching moment of the rules is shown.
 *
 * Priorities: 5 = a major event or a mechanic needed right now, 4 = a key idea of
 * the game that can wait a little, 3 = a real event of the flight worth seeing,
 * 2 = a useful detail, 1 = nice to know. A session has room for about a dozen
 * topics, so the low ones are often dropped; every topic stays readable in the
 * Mission Log once it has been met.
 */
export const TEACH_PLAN: Readonly<Record<TeachTopic, TeachPlan>> = {
  'cruise-control.thrust': { mode: 'queue', priority: 5, ttl: 30 },
  'cruise-control.laser-comm': { mode: 'queue', priority: 3, ttl: 25 },
  'cruise-control.first-light': { mode: 'queue', priority: 3, ttl: 25 },
  // The deck's "Fix" readout teaches the check-in itself; the topic is its background
  // (the Deep Space Network) and may wait for a quiet moment later in the cruise.
  'cruise-control.check-in': { mode: 'queue', priority: 3, ttl: 120 },
  'cruise-control.space-weather': { mode: 'queue', priority: 3, ttl: 25 },
  'cruise-control.full-cruise': { mode: 'queue', priority: 1, ttl: 15 },
  'cruise-control.conjunction': { mode: 'queue', priority: 5, ttl: 14 },
  // Raised by the rules when the arrays dim, long before it matters: the game offers
  // it when the usable sunlight first starts to shrink (see SUNLIGHT_MARGIN_KW).
  'cruise-control.sunlight': { mode: 'later', priority: 4, ttl: 40 },
  'cruise-control.pressure-anomaly': { mode: 'block', priority: 5, ttl: 12 },
  'cruise-control.backup-line': { mode: 'queue', priority: 5, ttl: 25 },
  'cruise-control.earth-moon': { mode: 'queue', priority: 3, ttl: 25 },
  'cruise-control.comet': { mode: 'queue', priority: 3, ttl: 25 },
  'cruise-control.keeping-warm': { mode: 'queue', priority: 2, ttl: 20 },
  'cruise-control.xenon': { mode: 'queue', priority: 2, ttl: 20 },
  'cruise-control.flyby-approach': { mode: 'queue', priority: 1, ttl: 15 },
  'cruise-control.gravity-assist': { mode: 'queue', priority: 5, ttl: 25 },
  'cruise-control.mars-rehearsal': { mode: 'queue', priority: 3, ttl: 25 },
  'cruise-control.small-pushes': { mode: 'queue', priority: 2, ttl: 20 },
  'cruise-control.instrument-checks': { mode: 'queue', priority: 2, ttl: 20 },
  'cruise-control.solar-storm': { mode: 'queue', priority: 4, ttl: 6 },
  'cruise-control.throttle-down': { mode: 'queue', priority: 4, ttl: 30 },
  'cruise-control.battery': { mode: 'queue', priority: 4, ttl: 30 },
  'cruise-control.safe-mode': { mode: 'queue', priority: 5, ttl: 10 },
  'cruise-control.course-correction': { mode: 'queue', priority: 2, ttl: 20 },
  'cruise-control.approach': { mode: 'queue', priority: 3, ttl: 25 },
  'cruise-control.arrival': { mode: 'now', priority: 5, ttl: 0 },
};

/**
 * The sunlight topic is offered once the usable solar power has dropped this far
 * below the limit of the power electronics: the moment the yellow box starts to shrink.
 */
export const SUNLIGHT_MARGIN_KW = 0.05;

interface Waiting {
  topic: string;
  priority: number;
  /** Play second after which it is dropped. */
  expires: number;
  /** Arrival order, to keep equal priorities first come, first served. */
  order: number;
}

/** A rate-limited queue of teaching topics. Pure: it only counts play seconds. */
export class TopicScheduler {
  private readonly gap: number;
  private readonly waiting: Waiting[] = [];
  private readonly raised = new Set<string>();
  private lastRaisedAt = Number.NEGATIVE_INFINITY;
  private offers = 0;

  /** @param minGapSeconds Seconds of play between two topics. */
  constructor(minGapSeconds: number = MIN_GAP_SECONDS) {
    this.gap = minGapSeconds;
  }

  /** True once a topic has been raised (by poll() or markRaised()). */
  wasRaised(topic: string): boolean {
    return this.raised.has(topic);
  }

  /** True while a topic waits for its slot. */
  isWaiting(topic: string): boolean {
    for (const entry of this.waiting) if (entry.topic === topic) return true;
    return false;
  }

  /**
   * Puts a topic in line. Ignored when it was raised before or is already waiting.
   *
   * @param now Play seconds right now.
   * @param ttl Seconds it may wait before it is dropped.
   */
  offer(topic: string, priority: number, now: number, ttl: number): void {
    if (this.raised.has(topic) || this.isWaiting(topic)) return;
    this.offers += 1;
    this.waiting.push({ topic, priority, expires: now + ttl, order: this.offers });
  }

  /**
   * Records a topic that was raised outside the queue (a blocking panel, the arrival).
   * It counts for the gap like any other, and is never raised again.
   */
  markRaised(topic: string, now: number): void {
    this.raised.add(topic);
    this.lastRaisedAt = now;
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      if (this.waiting[i]?.topic === topic) this.waiting.splice(i, 1);
    }
  }

  /** Returns the topic to raise right now, or null. Drops topics whose moment has passed. */
  poll(now: number): string | null {
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      const entry = this.waiting[i];
      if (entry !== undefined && entry.expires < now) this.waiting.splice(i, 1);
    }
    if (this.waiting.length === 0 || now - this.lastRaisedAt < this.gap) return null;
    let best: Waiting | null = null;
    for (const entry of this.waiting) {
      if (
        best === null ||
        entry.priority > best.priority ||
        (entry.priority === best.priority && entry.order < best.order)
      ) {
        best = entry;
      }
    }
    if (best === null) return null;
    this.markRaised(best.topic, now);
    return best.topic;
  }
}
