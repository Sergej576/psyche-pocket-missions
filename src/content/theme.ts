/**
 * Design tokens: the single source of truth for colour, materials and type.
 *
 * The look is calm and reserved: deep neutral blacks, the dark system greys of
 * Apple's Human Interface Guidelines, frosted-glass materials for everything that
 * floats above the picture, the system font, one quiet blue tint and one warm
 * highlight. Colour is information, never decoration.
 *
 * The presentation layer copies UI_COLORS into CSS custom properties (--c-<name>)
 * and MATERIALS into --m-<name> at start-up; canvas code imports the same
 * constants, so menus and gameplay always match. tests/unit/theme.test.ts checks
 * every text/background pair listed here against WCAG 2.2 AA (4.5:1, SNFR-03),
 * including text on glass over the brightest picture a material may cover.
 *
 * Rules for using colour in this project:
 *  - Never use colour as the only signal: pair it with an icon, a label or a shape.
 *  - Blue (accent) marks what the player controls or has selected. Amber
 *    (highlight) marks the goal: targets, sunlight, what to aim for. Green, orange
 *    and red are for status only, and the words next to them stay white.
 *  - Which text colour may go on which glass is listed in MATERIAL_TEXT and
 *    FILL_TEXT. In short: text1 and text2 anywhere; text3 not on the HUD or deck.
 */

export const UI_COLORS = {
  /** App backdrop outside the phone-shaped stage. */
  space0: '#040406',
  /** Stage background, top. */
  space1: '#07080c',
  /** Stage background, bottom. */
  space2: '#0c0d13',

  /** Solid surfaces: Apple's dark system greys. Also what glass falls back to without blur. */
  surface1: '#1c1c1e',
  /** Raised or pressed surfaces. */
  surface2: '#2c2c2e',
  /** Selected surfaces. */
  surface3: '#3a3a3c',
  /** Hairline separators. */
  line: '#38383a',
  /** Borders that carry meaning (inputs, meters): at least 3:1 on surfaces. */
  lineStrong: '#8e8e93',

  /** Primary text. */
  text1: '#f5f5f7',
  /** Secondary text. */
  text2: '#c9c9d1',
  /** Captions and hints: on solid backgrounds and thin glass only. */
  text3: '#a1a1aa',
  /** Text on light fills (the white primary button, status colours, highlight). */
  textOnLight: '#0b0b0f',

  /** Fill of the primary button and of progress on glass: a soft white. */
  fill: '#f5f5f7',
  /** The tint, as a fill on solid or dim backgrounds: selection, sliders, the player's own things. */
  accent: '#0a84ff',
  /** The tint for text, thin lines and anything on glass. */
  accentText: '#7cc0ff',
  /** The warm counterpoint: goals, targets, sunlight. */
  highlight: '#f2c56b',
  /** The bronze medal (gold is the highlight, silver is text2). */
  bronze: '#cf9a72',

  /** Status colours (always with an icon or a word; the word itself stays white). */
  good: '#30d158',
  warn: '#ff9f0a',
  bad: '#ff8f87',
  info: '#64d2ff',

  /** Keyboard focus ring. */
  focus: '#7cc0ff',
} as const;

export type UiColorName = keyof typeof UI_COLORS;

/**
 * Frosted-glass materials: a translucent neutral over a blurred picture.
 *
 *  - thin:    cards and tiles that lie directly on the dim ambient background of
 *             the menus. Never over other content, never in a game.
 *  - regular: sheets and dialogs. They are modal, so a dark scrim (SCRIM_ALPHA)
 *             always lies between them and the picture.
 *  - thick:   chrome that floats over moving content: the HUD and the control deck
 *             over a live game scene, the bars of the menus, toasts.
 *
 * `tint` is the colour of the glass, `alpha` how much of it covers the picture,
 * `blur` (CSS px) and `saturate` what happens to the picture behind it. Where the
 * browser cannot blur what is behind an element (Firefox before 103), when the
 * graphics quality is low or high contrast is on, a material is drawn as its
 * tint, solid.
 */
export const MATERIALS = {
  thin: { tint: '#22222a', alpha: 0.5, blur: 20, saturate: 1.6 },
  regular: { tint: '#1e1e23', alpha: 0.78, blur: 36, saturate: 1.8 },
  thick: { tint: '#141418', alpha: 0.74, blur: 24, saturate: 1.6 },
} as const;

export type MaterialName = keyof typeof MATERIALS;

/** How dark the scrim behind modal sheets is (black at this opacity). */
export const SCRIM_ALPHA = 0.55;

/**
 * Fills: white at a low opacity, laid on a material or a surface to mark a
 * control (fill1: resting, fill2: a button, fill3: selected or pressed).
 */
export const FILLS = { fill1: 0.06, fill2: 0.1, fill3: 0.16 } as const;

export type FillName = keyof typeof FILLS;

/**
 * Opacity of the soft tints (--c-<colour>-soft): a quiet wash of a colour behind
 * an icon, or behind a destructive button whose words stay white.
 */
export const SOFT_TINT_ALPHA = 0.16;

/** Opacity of the white hairline around glass and between rows. */
export const HAIRLINE_ALPHA = 0.1;

/**
 * The brightest picture each material may cover, as relative luminance (0 = black,
 * 1 = white). This is what makes text contrast on glass a guarantee instead of a
 * hope:
 *  - thin glass only lies on the ambient background, which is checked to stay
 *    under its limit (ambientPeakLuminance() in art/ambient.ts);
 *  - regular glass lies on the scrim, which darkens even a white picture to less
 *    than its limit;
 *  - under the HUD and the control deck a game scene stays under the thick limit
 *    (measured in the browser by tests/e2e/glass.spec.ts): no Sun, no white flash.
 */
export const BACKDROP_LIMITS: Readonly<Record<MaterialName, number>> = {
  thin: 0.035,
  regular: 0.2,
  thick: 0.5,
};

/**
 * Text colours allowed directly on the ambient background of the menus, without
 * any glass in between (titles, captions, the medal tally). Fills may lie on it
 * too, with the text colours of FILL_TEXT.
 */
export const AMBIENT_TEXT: readonly UiColorName[] = [
  'text1',
  'text2',
  'text3',
  'accentText',
  'highlight',
  'good',
  'warn',
  'bad',
  'info',
];

/** Text colours allowed directly on each material (each reaches 4.5:1 in the worst case). */
export const MATERIAL_TEXT: Readonly<Record<MaterialName, readonly UiColorName[]>> = {
  thin: ['text1', 'text2', 'text3', 'accentText', 'highlight', 'good', 'warn', 'bad', 'info'],
  regular: ['text1', 'text2', 'text3', 'accentText', 'highlight', 'good', 'warn', 'bad', 'info'],
  thick: ['text1', 'text2', 'accentText', 'highlight', 'good', 'warn', 'bad', 'info'],
};

/**
 * Text colours allowed on a fill that lies on a material. Coloured words do not
 * go on fills: inside a filled control the colour sits in an icon or a dot and
 * the word stays white.
 */
export const FILL_TEXT: Readonly<Record<FillName, readonly UiColorName[]>> = {
  fill1: ['text1', 'text2'],
  fill2: ['text1', 'text2'],
  fill3: ['text1'],
};

/**
 * Colours of icons, bars and outlines that carry meaning on each material (each
 * reaches the 3:1 that WCAG asks of graphics in the worst case).
 */
export const MATERIAL_GRAPHICS: Readonly<Record<MaterialName, readonly UiColorName[]>> = {
  thin: [
    'fill',
    'accent',
    'accentText',
    'highlight',
    'bronze',
    'good',
    'warn',
    'bad',
    'info',
    'lineStrong',
  ],
  regular: [
    'fill',
    'accent',
    'accentText',
    'highlight',
    'bronze',
    'good',
    'warn',
    'bad',
    'info',
    'lineStrong',
  ],
  thick: ['fill', 'accentText', 'highlight', 'bronze', 'good', 'warn', 'bad', 'info'],
};

/** Colours used when drawing the game worlds on canvas: detailed, but quiet. */
export const WORLD_COLORS = {
  starWarm: '#f3ead9',
  starCool: '#dfe8f5',
  /** The two very dim colour fields of deep space. */
  nebulaA: '#141a33',
  nebulaB: '#0f2a33',
  /** The faint band of the Milky Way across the menus' star field (see art/ambient.ts). */
  milkyWay: '#c9d2e6',
  /** A dim plum, for one of the nebula clouds of the warm game sky. */
  nebulaPlum: '#5a2f6e',

  sun: '#ffdf9e',
  sunCore: '#fff5e0',
  /** The deeper warm colour at the Sun's rim and in its outer corona. */
  sunEdge: '#f2b672',
  earth: '#5f8fbd',
  earthLand: '#7fa58b',
  mars: '#b9674c',
  marsDark: '#7b4335',

  /** Asteroid Psyche (an artist's concept: nobody has seen its surface yet). */
  psycheLight: '#c3c5cd',
  psycheMid: '#878a95',
  psycheDark: '#4b4e59',
  psycheMetal: '#d6c59d',

  /** Spacecraft. */
  bodyFoil: '#c9b27f',
  bodyFoilDark: '#8f7c55',
  bodyPanel: '#d9dae0',
  solarCell: '#22304d',
  solarCellLight: '#5b719e',
  solarFrame: '#aeb9d1',
  dish: '#e9eaee',
  boom: '#a8acb7',
  /** Hall thruster plume (xenon glows blue). */
  ion: '#9fd4ff',
  ionCore: '#eef7ff',
  /** Laser communication beam (drawn visibly; the real beam is invisible near-infrared). */
  laser: '#ff8fa3',
  /** Radio link. */
  radio: '#7cc0ff',
} as const;

export type WorldColorName = keyof typeof WORLD_COLORS;

/**
 * Text/background combinations on SOLID backgrounds that the interface may use.
 * Each pair must reach 4.5:1 (checked by a unit test). Text on glass is covered
 * by MATERIAL_TEXT.
 */
export const TEXT_PAIRS: readonly (readonly [UiColorName, UiColorName])[] = [
  ['text1', 'space0'],
  ['text1', 'space1'],
  ['text1', 'space2'],
  ['text1', 'surface1'],
  ['text1', 'surface2'],
  ['text1', 'surface3'],
  ['text2', 'space1'],
  ['text2', 'space2'],
  ['text2', 'surface1'],
  ['text2', 'surface2'],
  ['text2', 'surface3'],
  ['text3', 'space1'],
  ['text3', 'space2'],
  ['text3', 'surface1'],
  ['text3', 'surface2'],
  ['accentText', 'space1'],
  ['accentText', 'space2'],
  ['accentText', 'surface1'],
  ['accentText', 'surface2'],
  ['highlight', 'space1'],
  ['highlight', 'space2'],
  ['highlight', 'surface1'],
  ['highlight', 'surface2'],
  ['textOnLight', 'fill'],
  ['textOnLight', 'highlight'],
  ['textOnLight', 'accentText'],
  ['textOnLight', 'good'],
  ['textOnLight', 'warn'],
  ['textOnLight', 'bad'],
  ['textOnLight', 'info'],
  ['good', 'surface1'],
  ['warn', 'surface1'],
  ['bad', 'surface1'],
  ['info', 'surface1'],
  ['good', 'space2'],
  ['warn', 'space2'],
  ['bad', 'space2'],
];

/**
 * Font stacks: the system font everywhere (San Francisco on Apple devices, Roboto
 * on Android, Segoe UI on Windows). Nothing is downloaded, and the game looks at
 * home on each device. `display` is for titles and numbers, `body` for reading.
 */
export const FONTS = {
  display:
    '-apple-system, BlinkMacSystemFont, "SF Pro Display", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  body: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
} as const;
