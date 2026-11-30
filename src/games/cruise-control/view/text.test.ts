import { describe, expect, it } from 'vitest';
import { monthLabel } from '../logic/sim';
import { dateLabel, heaterWord, kw, kwExact, say } from './text';

describe('text helpers', () => {
  it('label months like the rules do, with the words of the content', () => {
    expect(dateLabel(0)).toBe('Oct 2023');
    expect(dateLabel(18)).toBe('Apr 2025');
    expect(dateLabel(31.6)).toBe('May 2026');
    expect(dateLabel(69.99)).toBe('Jul 2029');
    for (let month = 0; month < 80; month += 0.5) expect(dateLabel(month)).toBe(monthLabel(month));
  });

  it('format powers in kilowatts', () => {
    expect(kw(9.5)).toBe('9.5');
    expect(kw(2.3456)).toBe('2.3');
    expect(kwExact(0.35)).toBe('0.35');
    expect(kwExact(4.5)).toBe('4.5');
    expect(kwExact(1.2)).toBe('1.2');
  });

  it('fill templates and name heater levels', () => {
    expect(say('engine.level', { level: 3, kw: '3.4' })).toBe('Level 3 · 3.4 kW');
    expect([0, 1, 2].map(heaterWord)).toEqual(['Off', 'Low', 'High']);
  });
});
