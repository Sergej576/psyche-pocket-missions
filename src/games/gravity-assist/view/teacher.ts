/**
 * GRAVITY ASSIST view: when to show which teaching moment.
 *
 * The rules raise a teaching moment ('teach' events) whenever something worth
 * explaining happens. Shown at once, several could pile up within seconds (the
 * first flyby ends, the engine locks and the next flyby starts all close
 * together), so the view passes them through this scheduler:
 *  - at most one topic per `gapSeconds` of play;
 *  - when several wait, the most important goes first (ties: the oldest);
 *  - a topic that has waited longer than `maxWaitSeconds` is dropped, because the
 *    moment it explains is over;
 *  - a topic is never offered twice.
 *
 * Pure and clock-free: the caller passes the play time. That keeps it easy to test
 * and keeps the game repeatable.
 */

/** Settings of a TopicScheduler. */
export interface TopicSchedulerOptions {
  /** Least play time in seconds between two topics. */
  readonly gapSeconds: number;
  /** A topic that waited longer than this many seconds is dropped. */
  readonly maxWaitSeconds: number;
  /** Importance by topic id: higher goes first. Unlisted topics count as 0. */
  readonly priority: Readonly<Record<string, number>>;
}

interface Waiting {
  id: string;
  since: number;
  priority: number;
}

/** Queues teaching moments and releases them one at a time. */
export class TopicScheduler {
  private readonly options: TopicSchedulerOptions;
  private readonly waiting: Waiting[] = [];
  /** Every id ever offered: none is offered twice. */
  private readonly seen = new Set<string>();
  private lastShown = Number.NEGATIVE_INFINITY;

  constructor(options: TopicSchedulerOptions) {
    this.options = options;
  }

  /** Adds a topic at play time `now` (seconds). A topic offered before is ignored. */
  offer(id: string, now: number): void {
    if (this.seen.has(id)) return;
    this.seen.add(id);
    this.waiting.push({ id, since: now, priority: this.options.priority[id] ?? 0 });
  }

  /**
   * The topic to show now, or null. Call it once per update; a returned topic
   * counts as shown.
   */
  poll(now: number): string | null {
    const waiting = this.waiting;
    for (let i = waiting.length - 1; i >= 0; i--) {
      if (now - (waiting[i] as Waiting).since > this.options.maxWaitSeconds) waiting.splice(i, 1);
    }
    if (waiting.length === 0 || now - this.lastShown < this.options.gapSeconds) return null;
    let best = 0;
    for (let i = 1; i < waiting.length; i++) {
      const candidate = waiting[i] as Waiting;
      const leader = waiting[best] as Waiting;
      if (
        candidate.priority > leader.priority ||
        (candidate.priority === leader.priority && candidate.since < leader.since)
      ) {
        best = i;
      }
    }
    const chosen = waiting[best] as Waiting;
    waiting.splice(best, 1);
    this.lastShown = now;
    return chosen.id;
  }
}
