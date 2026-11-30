// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { button, iconButton, isDisabled, setDisabled } from './button';
import { card, chip } from './card';
import { configureKit, kitStrings } from './context';
import { HUD_ICONS, ICON_NAMES, icon, TONE_ICONS } from './icons';
import { medal } from './medal';
import { progressBar } from './progress';
import { segmented } from './segmented';
import { pressKey, setUpKit, TEST_KIT_STRINGS } from './testing';
import { fill, srOnly, uniqueId } from './text';
import { toggle } from './toggle';

let taps: number[];

beforeEach(() => {
  taps = setUpKit().taps;
});

describe('button', () => {
  it('is a real button with its label, variant and size', () => {
    const element = button({ label: 'Begin', variant: 'primary', size: 'lg' });
    expect(element.tagName).toBe('BUTTON');
    expect(element.type).toBe('button');
    expect(element.textContent).toBe('Begin');
    expect(element.className).toContain('pm-button--primary');
    expect(element.className).toContain('pm-button--lg');
  });

  it('defaults to a medium secondary button', () => {
    const element = button({ label: 'Back' });
    expect(element.className).toContain('pm-button--secondary');
    expect(element.className).toContain('pm-button--md');
  });

  it('puts the icon before the label, or after it when asked', () => {
    const start = button({ label: 'Play', icon: 'play' });
    expect(start.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    const end = button({ label: 'Next', icon: 'chevron-right', iconPosition: 'end' });
    expect(end.lastElementChild?.tagName.toLowerCase()).toBe('svg');
  });

  it('plays the tap sound and calls onPress', () => {
    const onPress = vi.fn();
    button({ label: 'Go', onPress }).click();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(taps).toHaveLength(1);
  });

  it('stays quiet when the action has its own sound', () => {
    button({ label: 'Go', silent: true }).click();
    expect(taps).toHaveLength(0);
  });

  it('ignores presses while disabled, but stays reachable for screen readers', () => {
    const onPress = vi.fn();
    const later = vi.fn();
    const element = button({ label: 'Go', onPress, disabled: true });
    element.addEventListener('click', later);
    element.click();
    expect(isDisabled(element)).toBe(true);
    // aria-disabled, not the disabled attribute: the button can still be focused.
    expect(element.disabled).toBe(false);
    expect(onPress).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
    expect(taps).toHaveLength(0);

    setDisabled(element, false);
    element.click();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('writes extra attributes and an aria-label', () => {
    const element = button({ label: 'OK', ariaLabel: 'Confirm', attrs: { 'data-action': 'ok' } });
    expect(element.getAttribute('aria-label')).toBe('Confirm');
    expect(element.getAttribute('data-action')).toBe('ok');
  });
});

describe('iconButton', () => {
  it('has no visible text, so its label is the aria-label', () => {
    const element = iconButton({ icon: 'pause', label: 'Pause' });
    expect(element.getAttribute('aria-label')).toBe('Pause');
    expect(element.textContent).toBe('');
    expect(element.querySelector('svg')).not.toBeNull();
  });

  it('presses like a button', () => {
    const onPress = vi.fn();
    iconButton({ icon: 'x', label: 'Close', onPress }).click();
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(taps).toHaveLength(1);
  });
});

describe('icon', () => {
  it('is decoration: hidden from screen readers and not focusable', () => {
    const drawing = icon('pause');
    expect(drawing.tagName.toLowerCase()).toBe('svg');
    expect(drawing.getAttribute('aria-hidden')).toBe('true');
    expect(drawing.getAttribute('focusable')).toBe('false');
    expect(drawing.getAttribute('class')).toBe('pm-icon');
  });

  it('takes its size from the argument, 24 px by default', () => {
    expect(icon('play').getAttribute('width')).toBe('24');
    const small = icon('play', 16);
    expect(small.getAttribute('width')).toBe('16');
    expect(small.getAttribute('height')).toBe('16');
  });

  it('returns a new element every time', () => {
    expect(icon('star')).not.toBe(icon('star'));
  });

  it('can draw every icon in the list', () => {
    for (const name of ICON_NAMES) {
      expect(icon(name).childElementCount, name).toBeGreaterThan(0);
    }
  });

  it('has an icon for every HUD resource and every tone', () => {
    for (const name of [...Object.values(HUD_ICONS), ...Object.values(TONE_ICONS)]) {
      expect(ICON_NAMES).toContain(name);
    }
  });
});

describe('card and chip', () => {
  it('wraps its children in the chosen element', () => {
    const element = card({ tag: 'article', className: 'x' }, 'Hello');
    expect(element.tagName).toBe('ARTICLE');
    expect(element.className).toBe('pm-card x');
    expect(element.textContent).toBe('Hello');
    expect(card({ padded: false }).className).toContain('pm-card--flush');
    expect(card().tagName).toBe('DIV');
  });

  it('makes a chip with an optional icon and tone', () => {
    const plain = chip('Strategy');
    expect(plain.textContent).toBe('Strategy');
    expect(plain.querySelector('svg')).toBeNull();
    const toned = chip('Low', { tone: 'warn', icon: 'triangle-alert' });
    expect(toned.className).toContain('pm-chip--warn');
    expect(toned.querySelector('svg')).not.toBeNull();
  });
});

describe('progressBar', () => {
  it('is a labelled progress bar in whole percent', () => {
    const bar = progressBar({ label: 'Journey', value: 0.424, showValue: true });
    expect(bar.el.getAttribute('role')).toBe('progressbar');
    expect(bar.el.getAttribute('aria-label')).toBe('Journey');
    expect(bar.el.getAttribute('aria-valuenow')).toBe('42');
    expect(bar.el.querySelector('.pm-progress__value')?.textContent).toBe('42 %');
    const fillElement = bar.el.querySelector('.pm-progress__fill') as HTMLElement;
    expect(fillElement.style.getPropertyValue('--pm-cut')).toBe('58%');
  });

  it('clamps and only rewrites when the percent changes', () => {
    const bar = progressBar({ label: 'Journey' });
    const setAttribute = vi.spyOn(bar.el, 'setAttribute');
    bar.set(0.001);
    expect(setAttribute).not.toHaveBeenCalled();
    bar.set(2);
    expect(bar.el.getAttribute('aria-valuenow')).toBe('100');
    bar.set(-1);
    expect(bar.el.getAttribute('aria-valuenow')).toBe('0');
    bar.set(Number.NaN);
    expect(bar.el.getAttribute('aria-valuenow')).toBe('0');
  });
});

describe('segmented', () => {
  type Quality = 'auto' | 'low' | 'high';
  const build = (onChange?: (value: Quality) => void) => {
    const control = segmented<Quality>({
      label: 'Graphics quality',
      value: 'auto',
      onChange,
      options: [
        { value: 'auto', label: 'Auto' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ],
    });
    document.body.replaceChildren(control.el);
    return { control, radios: Array.from(control.el.querySelectorAll('button')) };
  };

  it('is a radio group with one checked option and one Tab stop', () => {
    const { control, radios } = build();
    expect(control.el.getAttribute('role')).toBe('radiogroup');
    expect(control.el.getAttribute('aria-label')).toBe('Graphics quality');
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'true',
      'false',
      'false',
    ]);
    expect(radios.map((radio) => radio.tabIndex)).toEqual([0, -1, -1]);
  });

  it('selects on click and reports the change once', () => {
    const onChange = vi.fn<(value: Quality) => void>();
    const { control, radios } = build(onChange);
    (radios[2] as HTMLButtonElement).click();
    (radios[2] as HTMLButtonElement).click();
    expect(control.value).toBe('high');
    expect(onChange.mock.calls).toEqual([['high']]);
    expect(taps).toHaveLength(1);
  });

  it('moves the selection with the arrow keys, wrapping around', () => {
    const { control, radios } = build();
    pressKey(radios[0] as HTMLButtonElement, 'ArrowLeft');
    expect(control.value).toBe('high');
    expect(document.activeElement).toBe(radios[2]);
    pressKey(radios[2] as HTMLButtonElement, 'ArrowDown');
    expect(control.value).toBe('auto');
    pressKey(radios[0] as HTMLButtonElement, 'End');
    expect(control.value).toBe('high');
    pressKey(radios[2] as HTMLButtonElement, 'Home');
    expect(control.value).toBe('auto');
  });

  it('set() from code does not report a change', () => {
    const onChange = vi.fn<(value: Quality) => void>();
    const { control, radios } = build(onChange);
    control.set('low');
    expect(radios[1]?.getAttribute('aria-checked')).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('toggle', () => {
  it('is a switch named by its label and described by its hint', () => {
    const control = toggle({ label: 'Relaxed pace', hint: 'Slower action.', checked: true });
    document.body.replaceChildren(control.el);
    expect(control.el.getAttribute('role')).toBe('switch');
    expect(control.el.getAttribute('aria-checked')).toBe('true');
    const label = document.getElementById(control.el.getAttribute('aria-labelledby') ?? '');
    const hint = document.getElementById(control.el.getAttribute('aria-describedby') ?? '');
    expect(label?.textContent).toBe('Relaxed pace');
    expect(hint?.textContent).toBe('Slower action.');
  });

  it('flips on press, shows the state as a word and reports it', () => {
    const onChange = vi.fn<(checked: boolean) => void>();
    const control = toggle({ label: 'High contrast', checked: false, onChange });
    const word = (): string => control.el.querySelector('.pm-toggle__state')?.textContent ?? '';
    expect(word()).toBe(TEST_KIT_STRINGS.off);
    control.el.click();
    expect(control.checked).toBe(true);
    expect(control.el.getAttribute('aria-checked')).toBe('true');
    expect(word()).toBe(TEST_KIT_STRINGS.on);
    expect(onChange).toHaveBeenCalledWith(true);
    expect(taps).toHaveLength(1);
  });

  it('set() from code does not report a change', () => {
    const onChange = vi.fn<(checked: boolean) => void>();
    const control = toggle({ label: 'Haptics', checked: false, onChange });
    control.set(true);
    expect(control.checked).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('medal', () => {
  it('is a picture named after the medal', () => {
    const gold = medal('gold');
    expect(gold.getAttribute('role')).toBe('img');
    expect(gold.getAttribute('aria-label')).toBe(TEST_KIT_STRINGS.medals.gold);
    expect(gold.getAttribute('width')).toBe('32');
  });

  it('tells the medals apart by the number of dots, not only by colour', () => {
    const dots = (kind: 'bronze' | 'silver' | 'gold'): number =>
      medal(kind).querySelectorAll('.pm-medal__dot').length;
    expect([dots('bronze'), dots('silver'), dots('gold')]).toEqual([1, 2, 3]);
  });

  it('draws an empty outline for "no medal yet"', () => {
    const none = medal(null, 28);
    expect(none.getAttribute('aria-label')).toBe(TEST_KIT_STRINGS.medals.none);
    expect(none.getAttribute('class')).toContain('pm-medal--none');
    expect(none.querySelectorAll('.pm-medal__dot')).toHaveLength(0);
    expect(none.getAttribute('height')).toBe('28');
  });
});

describe('text helpers', () => {
  it('fills placeholders and leaves unknown ones visible', () => {
    expect(fill('{count} of {total} medals', { count: 2, total: 4 })).toBe('2 of 4 medals');
    expect(fill('Hello {name}', {})).toBe('Hello {name}');
    expect(fill('{a}{a}', { a: 'x' })).toBe('xx');
  });

  it('hands out ids that never repeat', () => {
    const first = uniqueId('pm-x');
    const second = uniqueId('pm-x');
    expect(first).toMatch(/^pm-x-\d+$/);
    expect(second).not.toBe(first);
  });

  it('makes text for screen readers only', () => {
    const element = srOnly('Gold medal');
    expect(element.className).toBe('pm-sr-only');
    expect(element.textContent).toBe('Gold medal');
  });
});

describe('kit environment', () => {
  it('hands out the configured strings', () => {
    expect(kitStrings()).toBe(TEST_KIT_STRINGS);
  });

  it('uses the newest configuration', () => {
    const playTap = vi.fn();
    configureKit({ playTap, strings: TEST_KIT_STRINGS });
    button({ label: 'Go' }).click();
    expect(playTap).toHaveBeenCalledTimes(1);
    expect(taps).toHaveLength(0);
  });
});
