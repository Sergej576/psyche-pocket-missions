// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountShell, type Shell } from '@/ui/app';
import { createMockServices } from '../../../tests/e2e/fixtures/ui-gallery/mock-services';
import { createCompactCard } from './compact-card';

describe('compact card', () => {
  let shell: Shell;

  beforeEach(() => {
    shell = mountShell(document.body, createMockServices());
  });

  afterEach(() => {
    shell.destroy();
  });

  it.each([
    ['embedded', 'Tap the full-screen button to play'],
    ['rotate', 'Rotate your phone upright to play'],
    ['enlarge', 'Make this window taller to play'],
  ] as const)('says what to do when the reason is "%s"', (reason, sentence) => {
    const card = createCompactCard(shell.ui, reason);
    expect(card.querySelector('.pm-compact__text')?.textContent).toBe(sentence);
    expect(card.querySelector('.pm-compact__icon svg')).not.toBeNull();
    expect(card.getAttribute('data-reason')).toBe(reason);
  });

  it('points at the portal button only when it is embedded', () => {
    expect(
      createCompactCard(shell.ui, 'embedded').querySelector('.pm-compact__arrow'),
    ).not.toBeNull();
    expect(createCompactCard(shell.ui, 'rotate').querySelector('.pm-compact__arrow')).toBeNull();
    expect(createCompactCard(shell.ui, 'enlarge').querySelector('.pm-compact__arrow')).toBeNull();
  });

  it('contains no controls', () => {
    const card = createCompactCard(shell.ui, 'embedded');
    expect(card.querySelector('button, a, input')).toBeNull();
  });
});
