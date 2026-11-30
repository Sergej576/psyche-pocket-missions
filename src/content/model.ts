/**
 * CONTENT / DATA LAYER — data model.
 *
 * Everything the player can read lives under src/content/ so that the sponsor can
 * review all NASA Psyche text in one place (SNFR-13, SNFR-14). This file only
 * defines the shapes of that data; it contains no text itself.
 *
 * Content is plain data. It never imports from logic, games or ui.
 */

// ---------------------------------------------------------------------------
// Games
// ---------------------------------------------------------------------------

/** The four mini-games, in the order they appear in the main menu. */
export const GAME_IDS = ['cruise-control', 'gravity-assist', 'laser-link', 'orbit-ops'] as const;
export type GameId = (typeof GAME_IDS)[number];

export function isGameId(value: unknown): value is GameId {
  return typeof value === 'string' && (GAME_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Spacecraft components (selectable in the Spacecraft Explorer and in briefings)
// ---------------------------------------------------------------------------

export const COMPONENT_IDS = [
  'solar-arrays',
  'hall-thrusters',
  'xenon-tanks',
  'antenna',
  'imager',
  'spectrometer',
  'magnetometer',
  'laser',
  'bus',
] as const;
export type ComponentId = (typeof COMPONENT_IDS)[number];

export interface ComponentInfo {
  /** Display name, e.g. "Solar arrays". */
  name: string;
  /** One sentence: what this part is for (SFR-07). */
  purpose: string;
  /** Two or three short sentences with the most interesting verified facts. */
  details: string;
  /** Sources backing the text. */
  sources: readonly string[];
}

/**
 * Shared drawing of the spacecraft with selectable components (SFR-11, SNFR-17).
 * Implemented by src/content/art and used by the Spacecraft Explorer and briefings.
 */
export interface SpacecraftDiagram {
  /**
   * Draw the spacecraft centred and fitted inside (0,0)-(width,height).
   * `highlight` outlines one component; `time` (seconds) drives gentle idle animation.
   */
  draw(
    g: CanvasRenderingContext2D,
    width: number,
    height: number,
    options: { highlight: ComponentId | null; time: number; thrust?: number },
  ): void;
  /** The component under a point (same coordinate space as draw), or null. */
  hitTest(x: number, y: number, width: number, height: number): ComponentId | null;
  /** Centre of a component's hit area, for placing labels and focus rings. */
  anchor(component: ComponentId, width: number, height: number): { x: number; y: number };
}

// ---------------------------------------------------------------------------
// Sources and educational topics
// ---------------------------------------------------------------------------

/** A public, official page that backs one or more statements in the game. */
export interface Source {
  /** Page title as shown to the player. */
  title: string;
  /** Publisher, e.g. "NASA", "NASA/JPL", "Psyche mission website". */
  publisher: string;
  url: string;
}

export type TopicCategory =
  | 'spacecraft'
  | 'journey'
  | 'asteroid'
  | 'science'
  | 'technology'
  | 'team';

/**
 * One piece of educational content. Games trigger topics by id
 * (session.psycheEvent) and the Psyche Info Panel displays them (SFR-04).
 */
export interface Topic {
  /** Short heading (max ~40 characters). */
  title: string;
  /** One sentence shown in the in-game toast (max ~110 characters). */
  short: string;
  /** Two to four plain-language sentences (max ~70 words, reading age 13+). */
  body: string;
  category: TopicCategory;
  /** Keys into the same content file's `sources` (or the shared sources). At least one. */
  sources: readonly string[];
  /** Related spacecraft component, if any. */
  component?: ComponentId;
}

// ---------------------------------------------------------------------------
// Per-game content
// ---------------------------------------------------------------------------

/** One card of the briefing's "how to play" part: a picture, a heading and one line. */
export interface HowToStep {
  /** One to four words (max 24 characters). */
  title: string;
  /** The one line on the card (max 12 words). */
  text: string;
  /**
   * The fuller explanation behind the card's "More" button: one to three short
   * sentences (max 45 words). Every fact of the step lives here.
   */
  details: string;
  /** Key of the looping illustration the game module provides for this step. */
  art: string;
}

export interface OutcomeText {
  /** Headline, e.g. "Arrived at Psyche!" */
  title: string;
  /** One or two sentences explaining what happened. */
  text: string;
  /** Optional advice for the next attempt (shown on failures and low medals). */
  tip?: string;
}

export type Medal = 'bronze' | 'silver' | 'gold';

/** Everything the player can read that belongs to one mini-game. */
export interface GameContent {
  id: GameId;
  /** Game name, e.g. "Cruise Control". */
  title: string;
  /** Mission phase label for the menu card, e.g. "The long cruise · 2023-2029". */
  phase: string;
  /** One line for the menu card (max ~60 characters). */
  tagline: string;
  /** Typical session length, e.g. "3-4 min". */
  minutes: string;
  /** One or two short tags, e.g. ["Strategy"]. */
  tags: readonly string[];
  briefing: {
    /** The real mission moment this game is about (max ~45 words). */
    story: string;
    /** What the player has to achieve, the one line on the first card (max 12 words). */
    goal: string;
    /** Two to four "how to play" steps, one card each. */
    steps: readonly HowToStep[];
    /** One-line summary of the controls (also read by screen readers). */
    controls: string;
    /**
     * "How this game differs from the real mission": one or two honest sentences
     * about what is simplified or invented (compressed time, made-up rehearsal
     * scenarios, simulated answers). The sponsor asks that anything beyond
     * real-world accuracy is labelled so players know it is not a true depiction.
     * Shown behind the "More" button of the briefing's first card.
     */
    realityCheck?: string;
  };
  /** Spacecraft parts featured in this game's "Meet the hardware" card (SFR-07, SFR-11). */
  components: readonly ComponentId[];
  /** Two or three things the player should understand after playing. */
  learningObjectives: readonly string[];
  /** Short objective shown in the HUD (max ~30 characters). */
  objective: string;
  /** What the score counts, e.g. "Score" or "Data returned". */
  scoreLabel: string;
  /** Minimum score for each medal (only awarded on success). */
  medals: Readonly<Record<Medal, number>>;
  outcomes: {
    /** Keyed by reason id. Must contain "default". */
    success: Readonly<Record<string, OutcomeText>>;
    /** Keyed by reason id. Must contain "default". */
    failure: Readonly<Record<string, OutcomeText>>;
  };
  /** Educational topics owned by this game. Keys must start with the game id, e.g. "cruise-control.sunlight". */
  topics: Readonly<Record<string, Topic>>;
  /** Sources cited by this game's topics and components. */
  sources: Readonly<Record<string, Source>>;
  /** Every other player-facing string of the game (labels, hints, event text), by key. */
  strings: Readonly<Record<string, string>>;
}

// ---------------------------------------------------------------------------
// About / credits
// ---------------------------------------------------------------------------

export interface AboutContent {
  /** Collection title shown on the main menu, e.g. "Pocket Missions". */
  appTitle: string;
  /** Small line above the title, e.g. "PSYCHE". */
  appKicker: string;
  /** One line under the title. */
  appSubtitle: string;
  /** Who made it (shown in the credits). */
  team: readonly string[];
  /** Other credits, e.g. { role: 'Project mentor', name: '...' }. */
  credits: readonly { role: string; name: string }[];
  /** The sponsor's required acknowledgement text, verbatim. */
  disclaimer: string;
  /** Reminder that pictures of the asteroid are an artist's concept. */
  artNote: string;
  /** Third-party material bundled with the game. */
  licenses: readonly { name: string; license: string; url: string }[];
  /** "Learn more" links to official pages. */
  links: readonly { label: string; url: string }[];
}

// ---------------------------------------------------------------------------
// The whole catalogue, handed to the presentation layer by the composition root
// ---------------------------------------------------------------------------

/**
 * Everything the screens display. The presentation layer receives this object
 * (it never imports content files itself, see the design report section 6.1.1).
 * `Ui` is the type of the shell's own interface texts (src/content/ui).
 */
export interface ContentCatalog<Ui> {
  readonly theme: {
    /** UI colour tokens by name (become CSS custom properties --c-<name>). */
    readonly ui: Readonly<Record<string, string>>;
    readonly world: Readonly<Record<string, string>>;
    readonly fonts: { readonly display: string; readonly body: string; readonly mono: string };
    /**
     * Everything above (and the glass materials) as CSS custom properties, by
     * name: the presentation layer copies them onto the page (see theme-css.ts).
     */
    readonly css: Readonly<Record<string, string>>;
  };
  readonly about: AboutContent;
  readonly games: Readonly<Record<GameId, GameContent>>;
  readonly components: Readonly<Record<ComponentId, ComponentInfo>>;
  /** Core topics plus the topics of all four games, by id. */
  readonly topics: Readonly<Record<string, Topic>>;
  /** All sources, by id. */
  readonly sources: Readonly<Record<string, Source>>;
  readonly ui: Ui;
}
