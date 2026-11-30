/**
 * Laser Link's text must match its rules: the same medals, an outcome for every
 * reason the rules can report, a topic for every teaching moment, a picture for
 * every briefing step and honest labels for the light-times.
 */

import { describe, expect, it } from 'vitest';
import { laserLinkContent } from '@/content/games/laser-link';
import { CONFIG } from '../logic/config';
import { OUTCOME_REASONS, realLightSeconds, TEACH_TOPICS } from '../logic/sim';
import { ILLUSTRATIONS } from './illustrations';

const TEXT: Readonly<Record<string, string>> = laserLinkContent.strings;

describe('laser link content and rules agree', () => {
  it('gives the same medals as the rules', () => {
    expect(laserLinkContent.medals).toEqual({ ...CONFIG.medals });
  });

  it('has an outcome text for every reason the rules report', () => {
    for (const reason of OUTCOME_REASONS.success) {
      expect(laserLinkContent.outcomes.success, reason).toHaveProperty(reason);
    }
    for (const reason of OUTCOME_REASONS.failure) {
      expect(laserLinkContent.outcomes.failure, reason).toHaveProperty(reason);
    }
  });

  it('has a topic for every teaching moment, and for the light-time the view raises', () => {
    for (const topic of [...TEACH_TOPICS, 'laser-link.light-time']) {
      expect(laserLinkContent.topics, topic).toHaveProperty([topic]);
    }
  });

  it('has a picture for every briefing step', () => {
    for (const step of laserLinkContent.briefing.steps) {
      expect(ILLUSTRATIONS, step.art).toHaveProperty(step.art);
    }
  });

  it('names every stage, its date, file, distance and light-time', () => {
    for (const stage of CONFIG.stages) {
      for (const prefix of ['stage', 'date', 'file', 'miles', 'km', 'light', 'milestone']) {
        expect(TEXT[`${prefix}.${stage.id}`], `${prefix}.${stage.id}`).toBeTruthy();
      }
    }
  });

  it('rounds the calculated light-times honestly', () => {
    for (const stage of CONFIG.stages) {
      const text = TEXT[`light.${stage.id}`] ?? '';
      const seconds = realLightSeconds(stage);
      const minutes = /(\d+) min\b/.exec(text);
      const wholeSeconds = /(\d+) s\b/.exec(text);
      if (minutes !== null) expect(Number(minutes[1])).toBe(Math.round(seconds / 60));
      else expect(Number(wholeSeconds?.[1])).toBe(Math.round(seconds));
    }
  });

  it('says in the briefing that the beam is drawn although the real laser was invisible', () => {
    const check = laserLinkContent.briefing.realityCheck;
    expect(check).toMatch(/invisible/);
    expect(check).toMatch(/near-infrared/);
  });
});
