/**
 * LASER LINK view - when to show the teaching moments.
 *
 * The rules raise a teaching topic at the moment it fits (a run of pulses landing
 * behind the telescope, the first cloud, a new stage ...). Showing every one of
 * them at once would bury the player in reading, so they pass through this pacer:
 *
 *   - At most one topic per GAP seconds of play. A topic about what is happening
 *     right now ("urgent": aiming ahead, clouds) may come after URGENT_GAP.
 *   - When several topics wait, the most important goes first (TOPIC_PLAN).
 *   - A topic about a passing moment is dropped when it waited too long
 *     (`keepFor`), and some wait a little before they may show (`holdFor`), so
 *     that a more important topic that is about to come can take the slot.
 *   - The first seconds of play stay quiet (QUIET_START): the player is looking
 *     at the scene for the first time. Only an urgent topic may come earlier.
 *   - Nothing is ever shown twice.
 *
 * Time is play time in seconds (the simulation's clock), so pauses do not count.
 */

/** How one topic is paced. */
export interface TopicPlan {
  /** Higher goes first when several topics are waiting. */
  readonly priority: number;
  /** Seconds a waiting topic stays worth showing; after that it is dropped. */
  readonly keepFor: number;
  /** Seconds a topic waits before it may be shown at all. */
  readonly holdFor: number;
  /** About what is happening right now: needs only URGENT_GAP since the last topic. */
  readonly urgent: boolean;
}

/** Seconds of play between two topics. */
export const GAP = 15;
/** Seconds since the last topic after which an urgent topic may already show. */
export const URGENT_GAP = 8;
/** Seconds of play before the first topic that is not urgent. */
export const QUIET_START = 6;

const FOREVER = Number.POSITIVE_INFINITY;

/** The plan of every topic the game raises. Unknown ids get DEFAULT_PLAN. */
export const TOPIC_PLAN: Readonly<Record<string, TopicPlan>> = {
  // The lesson of the game, the moment the pulses land behind the telescope.
  'laser-link.point-ahead': { priority: 100, keepFor: 60, holdFor: 0, urgent: true },
  'laser-link.clouds': { priority: 90, keepFor: 30, holdFor: 0, urgent: true },
  // The real milestone behind each new stage, while that stage is played.
  'laser-link.cat-video': { priority: 80, keepFor: 40, holdFor: 0, urgent: false },
  'laser-link.distance': { priority: 80, keepFor: 40, holdFor: 0, urgent: false },
  'laser-link.record-distance': { priority: 80, keepFor: 40, holdFor: 0, urgent: false },
  'laser-link.pointing': { priority: 70, keepFor: 40, holdFor: 0, urgent: false },
  // The first hit: waits a moment in case the aiming lesson is about to be needed.
  'laser-link.first-light': { priority: 60, keepFor: 90, holdFor: 4, urgent: false },
  // Background that fits any calm moment; laser versus radio first, because it
  // is a learning goal of the game. The two general ones wait a while, so that
  // the topics about what the player is doing come first.
  'laser-link.light-time': { priority: 50, keepFor: FOREVER, holdFor: 12, urgent: false },
  'laser-link.laser-vs-radio': { priority: 55, keepFor: FOREVER, holdFor: 0, urgent: false },
  'laser-link.ground-stations': { priority: 40, keepFor: FOREVER, holdFor: 0, urgent: false },
  'laser-link.dsoc': { priority: 20, keepFor: FOREVER, holdFor: 30, urgent: false },
  'laser-link.demo-complete': { priority: 10, keepFor: FOREVER, holdFor: 0, urgent: false },
};

const DEFAULT_PLAN: TopicPlan = { priority: 30, keepFor: FOREVER, holdFor: 0, urgent: false };

function planOf(topicId: string): TopicPlan {
  return TOPIC_PLAN[topicId] ?? DEFAULT_PLAN;
}

/** Decides which waiting topic to show, and when. */
export class TopicPacer {
  /** Waiting topics and the play time at which each was offered (same index). */
  private readonly waiting: string[] = [];
  private readonly offeredAt: number[] = [];
  private readonly done = new Set<string>();
  private lastShownAt = Number.NEGATIVE_INFINITY;

  /** Topics shown so far, in order. */
  readonly shown: string[] = [];

  /** A topic fits now. It waits until pacing allows it (or it goes stale). */
  offer(topicId: string, now: number): void {
    if (this.done.has(topicId) || this.waiting.includes(topicId)) return;
    this.waiting.push(topicId);
    this.offeredAt.push(now);
  }

  /**
   * The topic to show now, or null. Call once per step; a returned topic counts as
   * shown. Creates no objects unless a stale topic has to be dropped.
   */
  next(now: number): string | null {
    let best = -1;
    let bestPriority = Number.NEGATIVE_INFINITY;
    for (let i = this.waiting.length - 1; i >= 0; i--) {
      const id = this.waiting[i] as string;
      const plan = planOf(id);
      const age = now - (this.offeredAt[i] as number);
      if (age > plan.keepFor) {
        this.drop(i);
        if (best > i) best -= 1;
        continue;
      }
      if (age < plan.holdFor) continue;
      if (!plan.urgent && now < QUIET_START) continue;
      const gap = plan.urgent ? URGENT_GAP : GAP;
      if (now - this.lastShownAt < gap) continue;
      // Ties go to the topic offered first (the loop runs backwards, so >=).
      if (plan.priority >= bestPriority) {
        best = i;
        bestPriority = plan.priority;
      }
    }
    if (best < 0) return null;
    const id = this.waiting[best] as string;
    this.drop(best);
    this.markShown(id, now);
    return id;
  }

  /**
   * Shows a topic now, whatever the pacing (the closing topic at the end of a
   * session). Returns false when it was shown before.
   */
  force(topicId: string, now: number): boolean {
    if (this.done.has(topicId)) return false;
    const index = this.waiting.indexOf(topicId);
    if (index >= 0) this.drop(index);
    this.markShown(topicId, now);
    return true;
  }

  private markShown(topicId: string, now: number): void {
    this.done.add(topicId);
    this.shown.push(topicId);
    this.lastShownAt = now;
  }

  private drop(index: number): void {
    this.waiting.splice(index, 1);
    this.offeredAt.splice(index, 1);
  }
}
