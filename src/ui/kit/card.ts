/**
 * Static containers: the card (a raised panel) and the chip (a small tag).
 */

import type { ToastTone } from '@/logic/api';
import { type Child, h } from '@/ui/dom';
import { type IconName, icon } from './icons';

export interface CardOptions {
  /** HTML element to use. Default 'div'; use 'section' or 'article' for content with a heading. */
  tag?: 'div' | 'section' | 'article' | 'li';
  /** Extra class names for screen-specific layout. */
  className?: string;
  /** False removes the standard 16 px padding (for cards that manage their own). Default true. */
  padded?: boolean;
}

/**
 * Creates a card: a panel on the "surface1" colour with a hairline border and
 * 16 px corners. Pass the content as further arguments.
 */
export function card(options?: CardOptions | null, ...children: Child[]): HTMLElement {
  return h(
    options?.tag ?? 'div',
    {
      class: ['pm-card', options?.padded === false && 'pm-card--flush', options?.className],
    },
    children,
  );
}

export interface ChipOptions {
  icon?: IconName;
  /**
   * Marks the chip for a meaning with a coloured icon (or a coloured dot when it
   * has no icon); the words stay white. Because colour alone must never carry
   * the meaning, give a toned chip an icon or a label that says the same thing.
   */
  tone?: ToastTone | 'accent';
  className?: string;
}

/** Creates a chip: a small capsule with a short label, for tags and states. */
export function chip(label: string, options?: ChipOptions): HTMLSpanElement {
  return h(
    'span',
    {
      class: [
        'pm-chip',
        options?.tone && `pm-chip--${options.tone}`,
        // A toned chip shows its colour in the icon, or in a small dot when it has none.
        options?.icon && 'pm-chip--icon',
        options?.className,
      ],
    },
    options?.icon ? icon(options.icon, 16) : null,
    label,
  );
}
