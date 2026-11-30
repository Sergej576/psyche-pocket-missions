/**
 * Integrity tests for the WHOLE content catalogue.
 *
 * These tests are the safety net for everyone who edits text under src/content.
 * They do not check that a fact is true (only the cited source can do that), but
 * they do check everything a machine can check:
 *
 *   1. Structure   - ids, prefixes and references all line up.
 *   2. Sources     - every fact points at an official page.
 *   3. Lengths     - the limits documented in src/content/model.ts.
 *   4. Wording     - phrases the sponsor does not want (see WORDING RULES below).
 *   5. Reading age - short sentences and a school grade of 9.5 or lower.
 *
 * When a test fails, the message names the entry and quotes the text. Fix the
 * text, not the test. If a rule itself has to change, change it here and say why
 * in the commit message.
 *
 * Run only these tests with:  npx vitest run src/content
 */

import { describe, expect, it } from 'vitest';
import { ABOUT } from './about';
import { CONTENT, isTopicId, sourceOf, topicIds, topicsOfGame } from './index';
import { COMPONENT_IDS, GAME_IDS, type GameContent, type GameId, type Topic } from './model';
import { COMPONENTS } from './psyche/components';
import { SOURCES } from './psyche/sources';
import { CORE_TOPICS } from './psyche/topics';

// ---------------------------------------------------------------------------
// Limits (from the doc comments in src/content/model.ts)
// ---------------------------------------------------------------------------

const LIMITS = {
  topicTitleChars: 40,
  topicShortChars: 110,
  topicBodyWords: 70,
  topicBodySentences: [2, 4],
  componentDetailSentences: [2, 3],
  taglineChars: 60,
  storyWords: 45,
  /** The goal and every step are one short line on a card of the briefing. */
  goalWords: 12,
  steps: [2, 4],
  stepTitleWords: [1, 4],
  stepTitleChars: 24,
  stepTextWords: 12,
  /** The longer explanation behind a card's "More" button. */
  stepDetailsWords: 45,
  stepDetailsSentences: [1, 3],
  learningObjectives: [2, 3],
  objectiveChars: 30,
  tags: [1, 2],
  /** A sentence of reading text should average fewer words than this. */
  averageSentenceWords: 22,
  /** Highest Flesch-Kincaid grade allowed for a piece of reading text (age 13 to 15). */
  readingGrade: 9.5,
} as const;

/** Most words in the parts of a mission's outcome (the result screen reads at a glance). */
const OUTCOME_WORDS = { title: 4, text: 12, tip: 12 } as const;

/**
 * Hosts a source may live on: NASA (including science.nasa.gov and the JPL sites),
 * the Psyche mission website (new and old address) and the instrument partners we
 * actually cite. Add a partner here only together with a source that needs it.
 */
const ALLOWED_HOSTS = ['nasa.gov', 'psyche.ssl.berkeley.edu', 'psyche.asu.edu', 'jhuapl.edu'];

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/**
 * Splits text into sentences at ". ", "! " and "? ".
 *
 * This simple rule is only correct because our content never shortens a word with
 * a full stop ("Oct.", "a.m.", "e.g."): the test "has no abbreviations that end in
 * a full stop" enforces that. A decimal point ("2.3") is not followed by a space,
 * so it never splits a sentence.
 */
function sentencesOf(text: string): string[] {
  return text
    .trim()
    .split(/(?<=[.!?]["')]?)\s+/)
    .filter((sentence) => sentence.length > 0);
}

/** The words of a text: everything between spaces that contains a letter or a digit. */
function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((token) => /[A-Za-z0-9]/.test(token));
}

/**
 * Estimates the number of spoken syllables in one word.
 *
 * English spelling is too irregular for an exact count without a dictionary, so
 * this is the usual approximation: count the groups of vowels, after dropping a
 * silent ending ("made", "makes", "launched"). Parts joined by a hyphen or a slash
 * are counted separately ("metal-rich" = 2 + 1). A number counts as one syllable,
 * however long it sounds, because a number is not what makes a text hard to read.
 * The estimate is a little low for some words ("idea") and a little high for
 * others ("spacecraft"); over a whole paragraph these errors roughly cancel.
 */
function syllablesIn(word: string): number {
  let total = 0;
  for (const part of word.split(/[-/]/)) {
    if (/\d/.test(part)) {
      total += 1;
      continue;
    }
    const letters = part.toLowerCase().replace(/[^a-z]/g, '');
    if (letters.length === 0) continue;
    if (letters.length <= 3) {
      total += 1;
      continue;
    }
    const spoken = letters
      .replace(/(?:[^laeiouy]es|[^laeiouytd]ed|[^laeiouy]e)$/, '')
      .replace(/^y/, '');
    const vowelGroups = spoken.match(/[aeiouy]{1,2}/g);
    total += vowelGroups === null ? 1 : vowelGroups.length;
  }
  return Math.max(1, total);
}

interface Readability {
  sentences: number;
  words: number;
  /** Average number of words per sentence. */
  sentenceLength: number;
  /** Flesch-Kincaid grade: roughly the US school grade needed to read the text. */
  grade: number;
}

/**
 * Measures how hard a text is to read with the Flesch-Kincaid grade level:
 *
 *   grade = 0.39 x (words / sentences) + 11.8 x (syllables / words) - 15.59
 *
 * Long sentences and long words both raise the grade. Grade 8 corresponds to a
 * reader of about 13 or 14; our limit of 9.5 leaves room for the technical words
 * a space mission cannot avoid ("spectrometer", "magnetometer").
 */
function readabilityOf(text: string): Readability {
  const sentences = sentencesOf(text).length;
  const words = wordsOf(text);
  let syllables = 0;
  for (const word of words) syllables += syllablesIn(word);
  const sentenceLength = words.length / sentences;
  const grade = 0.39 * sentenceLength + 11.8 * (syllables / words.length) - 15.59;
  return { sentences, words: words.length, sentenceLength, grade };
}

// ---------------------------------------------------------------------------
// WORDING RULES
// ---------------------------------------------------------------------------

/** Words that turn a statement into its opposite: "not", "no", "never", "cannot", "isn't". */
const NEGATION = /\b(?:not|no|never|cannot|nobody)\b|n't/i;

/** Words that mark a statement as a possibility instead of a fact. */
const HEDGE =
  /\b(?:may|might|could|would|perhaps|maybe|possibl[ey]|likely|thought|thinks?|ideas?|stor(?:y|ies)|hypothes[ie]s|whether|if|not|suggest(?:s|ed)?|evidence)\b/i;

interface WordingRule {
  /** Short name used in the failure message. */
  name: string;
  /** Why the rule exists, for whoever has to fix a failure. */
  why: string;
  /** Returns true when the sentence breaks the rule. */
  broken: (sentence: string) => boolean;
}

/**
 * Wording the game must not contain. Each rule looks at one sentence at a time.
 * Sources: the sponsor's content rules and NASA's own wording (see the project's
 * brand research), and the caveats in the verified fact sheets.
 */
const WORDING_RULES: readonly WordingRule[] = [
  {
    name: 'made of metal',
    why: 'Psyche is metal-rich (an estimated 30% to 60% metal), not solid metal. Only say "made of metal" or "solid metal" to say that it is NOT.',
    broken: (sentence) =>
      /\bmade (?:\w+ ){0,2}of (?:\w+ )?metal(?!-rich)\b|\b(?:solid|pure) metal\b/i.test(sentence) &&
      !NEGATION.test(sentence),
  },
  {
    name: 'price tag',
    why: 'No official source gives the asteroid a price. Do not write what it is "worth" in dollars or use the famous quintillion figure.',
    broken: (sentence) =>
      /\bworth\b[^.!?]{0,20}\$|\$[^.!?]{0,20}\bworth\b|\b(?:quadrillion|quintillion|sextillion)\b/i.test(
        sentence,
      ),
  },
  {
    name: 'mining or treasure',
    why: 'The Psyche mission is science, not mining, and the asteroid is not a treasure. These words may only appear in a sentence that says so.',
    broken: (sentence) =>
      /\b(?:min(?:e|es|ed|ing|ers?)|treasures?|riches|gold rush)\b/i.test(sentence) &&
      !NEGATION.test(sentence),
  },
  {
    name: 'core stated as fact',
    why: 'That Psyche is (part of) a core is the leading idea, not a known fact. Add "may be", "is thought to be", "could" or "if".',
    broken: (sentence) =>
      (/\bexposed\b[^.!?]*\bcore\b|\bcore\b[^.!?]*\bexposed\b/i.test(sentence) ||
        /\bPsyche\b[^.!?]*\b(?:is|was)\b[^.!?]*\bcore\b/.test(sentence)) &&
      !HEDGE.test(sentence),
  },
  {
    name: 'catalogue name',
    why: 'NASA writes "16 Psyche" (or "(16) Psyche"), never "Psyche 16" or "16-Psyche".',
    broken: (sentence) => /\bPsyche[ -]16\b|\b16-Psyche\b/i.test(sentence),
  },
  {
    name: 'crewed, not manned',
    why: 'NASA style: write "crewed" or "robotic", not "manned" or "unmanned".',
    broken: (sentence) => /\b(?:un)?manned\b/i.test(sentence),
  },
  {
    name: 'no claim of endorsement',
    why: 'This is a student project. Nothing may suggest that NASA made, approved or endorses it, and our own wording must not be presented as NASA speaking.',
    broken: (sentence) =>
      /\bofficial NASA\b|\b(?:approved|endorsed|certified) by NASA\b|\baccording to NASA\b|\bNASA (?:says|said|states)\b/i.test(
        sentence,
      ),
  },
];

/** A piece of text that a player can read, with a path that says where it lives. */
interface TextEntry {
  path: string;
  text: string;
}

/** Fields that hold ids, keys or addresses instead of prose. */
const NON_PROSE_KEYS = new Set([
  'id',
  'topic',
  'art',
  'component',
  'components',
  'category',
  'sources',
  'url',
]);

/**
 * Collects every string a player can read from (a part of) the catalogue.
 * Skipped: ids and web addresses (NON_PROSE_KEYS), the colour and font tokens,
 * the list of sources (official page titles are quoted as they are) and the
 * sponsor's acknowledgement (which must stay word for word).
 */
function collectText(value: unknown, path: string, out: TextEntry[]): TextEntry[] {
  if (typeof value === 'string') {
    out.push({ path, text: value });
  } else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      collectText(item, `${path}[${index}]`, out);
    });
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (NON_PROSE_KEYS.has(key)) continue;
      collectText(child, path === '' ? key : `${path}.${key}`, out);
    }
  }
  return out;
}

/**
 * All player-facing prose of the catalogue: the four games (with their topics),
 * the core topics, the spacecraft parts, the credits and the interface text.
 */
function allProse(): TextEntry[] {
  const out: TextEntry[] = [];
  collectText(CONTENT.games, 'games', out);
  collectText(CORE_TOPICS, 'topics', out);
  collectText(CONTENT.components, 'components', out);
  collectText({ ...CONTENT.about, disclaimer: '' }, 'about', out);
  collectText(CONTENT.ui, 'ui', out);
  return out.filter((entry) => entry.text.length > 0);
}

/** Every broken wording rule in the given entries, as readable lines. */
function wordingProblems(entries: readonly TextEntry[]): string[] {
  const problems: string[] = [];
  for (const entry of entries) {
    for (const sentence of sentencesOf(entry.text)) {
      for (const rule of WORDING_RULES) {
        if (rule.broken(sentence)) {
          problems.push(`${entry.path}: "${sentence}" breaks the rule "${rule.name}". ${rule.why}`);
        }
      }
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------
// Catalogue helpers
// ---------------------------------------------------------------------------

const games: readonly GameContent[] = GAME_IDS.map((id) => CONTENT.games[id]);

/** All topics with their ids: core topics and the topics of the four games. */
const allTopics: readonly (readonly [string, Topic])[] = Object.entries(CONTENT.topics);

/** The reading text that carries facts: topic bodies, part descriptions and briefings. */
function factualProse(): TextEntry[] {
  const out: TextEntry[] = [];
  for (const [id, topic] of allTopics) {
    out.push({ path: `topics.${id}.short`, text: topic.short });
    out.push({ path: `topics.${id}.body`, text: topic.body });
  }
  for (const id of COMPONENT_IDS) {
    out.push({ path: `components.${id}.purpose`, text: CONTENT.components[id].purpose });
    out.push({ path: `components.${id}.details`, text: CONTENT.components[id].details });
  }
  for (const game of games) {
    out.push({ path: `games.${game.id}.briefing.story`, text: game.briefing.story });
    out.push({
      path: `games.${game.id}.briefing.realityCheck`,
      text: game.briefing.realityCheck ?? '',
    });
    for (const [index, step] of game.briefing.steps.entries()) {
      out.push({ path: `games.${game.id}.briefing.steps.${index}.details`, text: step.details });
    }
  }
  return out;
}

/** True when a host is one of ALLOWED_HOSTS or a subdomain of one (www.nasa.gov, science.nasa.gov). */
function hostAllowed(host: string): boolean {
  return ALLOWED_HOSTS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

/** Ids that appear more than once in a list. */
function duplicatesIn(values: readonly string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) !== index);
}

// ===========================================================================
// 0. The helpers themselves
// ===========================================================================

describe('text helpers', () => {
  it('splits sentences at full stops but not at decimal points', () => {
    expect(sentencesOf('They make 2.3 to 3.4 kilowatts. That is little! Is it enough?')).toEqual([
      'They make 2.3 to 3.4 kilowatts.',
      'That is little!',
      'Is it enough?',
    ]);
    expect(sentencesOf('Its year is long: one trip takes five Earth years.')).toHaveLength(1);
  });

  it('counts words, including numbers and units', () => {
    expect(wordsOf('A at 441 miles (709 km), B at 188 miles.')).toHaveLength(10);
    expect(wordsOf('metal-rich asteroid · 80%')).toHaveLength(3);
  });

  it('estimates syllables', () => {
    const expected: Record<string, number> = {
      the: 1,
      made: 1,
      makes: 1,
      launched: 1,
      tested: 2,
      metal: 2,
      'metal-rich': 3,
      asteroid: 3,
      gravity: 3,
      thrusters: 2,
      kilometers: 4,
      magnetometer: 5,
      spectrometer: 4,
      planetesimal: 5,
      '1,085': 1,
      '2029.': 1,
      '200-inch': 2,
      km: 1,
    };
    for (const [word, syllables] of Object.entries(expected)) {
      expect(syllablesIn(word), word).toBe(syllables);
    }
  });

  it('gives easy text a low grade and hard text a high grade', () => {
    const easy = readabilityOf('The cat sat on the mat. It was a warm day. The sun was out.');
    const hard = readabilityOf(
      'Differentiation of planetesimals necessitates considerable radiogenic heating, facilitating gravitational segregation of metallic constituents into a centralized configuration.',
    );
    expect(easy.grade).toBeLessThan(2);
    expect(easy.sentenceLength).toBe(5);
    expect(hard.grade).toBeGreaterThan(16);
  });
});

describe('wording rules catch what they should and nothing else', () => {
  const broken = (text: string): string[] => wordingProblems([{ path: 'example', text }]);

  it('made of metal', () => {
    expect(broken('Psyche is made of metal.')).toHaveLength(1);
    expect(broken('Psyche is made almost entirely of metal.')).toHaveLength(1);
    expect(broken('Psyche is a ball of solid metal.')).toHaveLength(1);
    expect(broken('Metal-rich does not mean made of metal.')).toHaveLength(0);
    expect(broken('It is not made of metal alone.')).toHaveLength(0);
    expect(broken('It may be made of metal-rich material.')).toHaveLength(0);
    expect(broken('The instrument shows what the surface is made of.')).toHaveLength(0);
  });

  it('price tags', () => {
    expect(broken('The asteroid is worth $10,000 quadrillion.')).toHaveLength(1);
    expect(broken('It could be worth about $700.')).toHaveLength(1);
    expect(broken('Some say it holds 10 quintillion dollars of metal.')).toHaveLength(1);
    expect(broken('Nobody knows its value, so claims are only guesses.')).toHaveLength(0);
  });

  it('mining and treasure', () => {
    expect(broken('NASA will mine the asteroid.')).toHaveLength(1);
    expect(broken('A mining mission to a metal world.')).toHaveLength(1);
    expect(broken('Psyche is a treasure in the sky.')).toHaveLength(1);
    expect(broken('The Psyche mission is science, not mining.')).toHaveLength(0);
    expect(broken('The metal will be studied, not mined.')).toHaveLength(0);
    expect(broken('Scientists determine what it is made of.')).toHaveLength(0);
  });

  it('the core idea stated as a fact', () => {
    expect(broken('Psyche is the exposed core of a dead planet.')).toHaveLength(1);
    expect(broken('Psyche is a metal core.')).toHaveLength(1);
    expect(broken('The spacecraft will visit an exposed core.')).toHaveLength(1);
    expect(broken('Psyche may be part of the core of a small early world.')).toHaveLength(0);
    expect(broken('The leading idea is that Psyche is part of a metal core.')).toHaveLength(0);
    expect(broken("We can never visit Earth's core.")).toHaveLength(0);
  });

  it('names, style and endorsement', () => {
    expect(broken('Welcome to Psyche 16.')).toHaveLength(1);
    expect(broken('It is also called 16 Psyche.')).toHaveLength(0);
    expect(broken('An unmanned spacecraft.')).toHaveLength(1);
    expect(broken('The official NASA game about Psyche.')).toHaveLength(1);
    expect(broken('According to NASA, the push is tiny.')).toHaveLength(1);
    expect(broken("NASA's Jet Propulsion Laboratory manages the mission.")).toHaveLength(0);
  });
});

// ===========================================================================
// 1. Structure
// ===========================================================================

describe('catalogue structure', () => {
  it('has the four games under their own ids, in menu order', () => {
    expect(Object.keys(CONTENT.games)).toEqual([...GAME_IDS]);
    for (const id of GAME_IDS) expect(CONTENT.games[id].id).toBe(id);
  });

  it('describes exactly the nine selectable spacecraft parts', () => {
    expect(Object.keys(CONTENT.components).sort()).toEqual([...COMPONENT_IDS].sort());
    expect(CONTENT.components).toBe(COMPONENTS);
  });

  it('gives core topics the prefix "core." and game topics the prefix of their game', () => {
    for (const id of Object.keys(CORE_TOPICS)) {
      expect(id).toMatch(/^core\.[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }
    for (const game of games) {
      for (const id of Object.keys(game.topics)) {
        expect(id.startsWith(`${game.id}.`), `${id} must start with "${game.id}."`).toBe(true);
        expect(id.slice(game.id.length + 1)).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      }
    }
  });

  it('merges topics and sources without losing one to a duplicate id', () => {
    const topicIdsWritten = [
      ...Object.keys(CORE_TOPICS),
      ...games.flatMap((game) => Object.keys(game.topics)),
    ];
    const sourceIdsWritten = [
      ...Object.keys(SOURCES),
      ...games.flatMap((game) => Object.keys(game.sources)),
    ];
    expect(duplicatesIn(topicIdsWritten), 'topic ids used twice').toEqual([]);
    expect(duplicatesIn(sourceIdsWritten), 'source ids used twice').toEqual([]);
    expect(Object.keys(CONTENT.topics)).toEqual(topicIdsWritten);
    expect(Object.keys(CONTENT.sources).sort()).toEqual([...sourceIdsWritten].sort());
  });

  it('has about 16 core topics and at least four topics per game', () => {
    expect(Object.keys(CORE_TOPICS).length).toBeGreaterThanOrEqual(12);
    for (const game of games) expect(Object.keys(game.topics).length).toBeGreaterThanOrEqual(4);
  });

  it('gives every topic its own title, so the Mission Log never lists two alike', () => {
    expect(duplicatesIn(allTopics.map(([, topic]) => topic.title.toLowerCase()))).toEqual([]);
  });

  it('uses only known categories and spacecraft parts in topics', () => {
    const categories = ['spacecraft', 'journey', 'asteroid', 'science', 'technology', 'team'];
    for (const [id, topic] of allTopics) {
      expect(categories, id).toContain(topic.category);
      if (topic.component !== undefined) expect(COMPONENT_IDS, id).toContain(topic.component);
    }
  });

  it('offers working lookup helpers', () => {
    expect(topicIds()).toEqual(Object.keys(CONTENT.topics));
    expect(isTopicId('core.mission')).toBe(true);
    expect(isTopicId('core.does-not-exist')).toBe(false);
    expect(isTopicId('constructor')).toBe(false);
    expect(isTopicId(42)).toBe(false);
    expect(isTopicId(undefined)).toBe(false);

    for (const id of GAME_IDS) {
      const entries = topicsOfGame(id);
      expect(entries.map((entry) => entry.id)).toEqual(Object.keys(CONTENT.games[id].topics));
      for (const entry of entries) expect(CONTENT.topics[entry.id]).toBe(entry.topic);
    }

    expect(sourceOf('nasa-mission-overview')).toBe(SOURCES['nasa-mission-overview']);
    expect(sourceOf('does-not-exist')).toBeUndefined();
    expect(sourceOf('toString')).toBeUndefined();
  });
});

// ===========================================================================
// 2. Sources
// ===========================================================================

describe('sources', () => {
  const sourceEntries = Object.entries(CONTENT.sources);

  it('are complete, use https and live on an official site', () => {
    expect(sourceEntries.length).toBeGreaterThan(0);
    for (const [id, source] of sourceEntries) {
      expect(id, 'source ids are written in kebab-case').toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(source.title.trim(), `${id}.title`).not.toBe('');
      expect(source.publisher.trim(), `${id}.publisher`).not.toBe('');
      const url = new URL(source.url);
      expect(url.protocol, `${id} must use https`).toBe('https:');
      expect(hostAllowed(url.hostname), `${id}: ${url.hostname} is not an allowed site`).toBe(true);
    }
  });

  it('list each page only once', () => {
    expect(duplicatesIn(sourceEntries.map(([, source]) => source.url))).toEqual([]);
  });

  it('are all cited somewhere', () => {
    const cited = new Set<string>();
    for (const [, topic] of allTopics) for (const id of topic.sources) cited.add(id);
    for (const id of COMPONENT_IDS) {
      for (const sourceId of CONTENT.components[id].sources) cited.add(sourceId);
    }
    const unused = sourceEntries.map(([id]) => id).filter((id) => !cited.has(id));
    expect(unused, 'sources that nothing cites (remove them or cite them)').toEqual([]);
  });

  it('back every topic with at least one existing source', () => {
    for (const [id, topic] of allTopics) {
      expect(topic.sources.length, `${id} cites no source`).toBeGreaterThan(0);
      expect(duplicatesIn(topic.sources), `${id} cites a source twice`).toEqual([]);
      for (const sourceId of topic.sources) {
        expect(sourceOf(sourceId), `${id} cites unknown source "${sourceId}"`).toBeDefined();
      }
    }
  });

  it('back every spacecraft part with at least one existing shared source', () => {
    for (const id of COMPONENT_IDS) {
      const part = CONTENT.components[id];
      expect(part.sources.length, `${id} cites no source`).toBeGreaterThan(0);
      expect(duplicatesIn(part.sources), `${id} cites a source twice`).toEqual([]);
      for (const sourceId of part.sources) {
        expect(Object.keys(SOURCES), `${id} cites "${sourceId}"`).toContain(sourceId);
      }
    }
  });

  it('keep shared content on shared sources and each game on its own or shared ones', () => {
    const shared = Object.keys(SOURCES);
    for (const [id, topic] of Object.entries(CORE_TOPICS)) {
      for (const sourceId of topic.sources) {
        expect(shared, `${id} cites "${sourceId}", which is not a shared source`).toContain(
          sourceId,
        );
      }
    }
    for (const game of games) {
      const reachable = [...shared, ...Object.keys(game.sources)];
      for (const [id, topic] of Object.entries(game.topics)) {
        for (const sourceId of topic.sources) {
          expect(reachable, `${id} cites "${sourceId}" from another game`).toContain(sourceId);
        }
      }
    }
  });
});

// ===========================================================================
// 3. Lengths and shapes
// ===========================================================================

describe('topics respect their limits', () => {
  it.each(allTopics.map(([id, topic]) => ({ id, topic })))('$id', ({ id, topic }) => {
    expect(topic.title.length, `${id}: title "${topic.title}"`).toBeLessThanOrEqual(
      LIMITS.topicTitleChars,
    );
    expect(topic.short.length, `${id}: short text "${topic.short}"`).toBeLessThanOrEqual(
      LIMITS.topicShortChars,
    );
    expect(sentencesOf(topic.short), `${id}: the short text is one sentence`).toHaveLength(1);
    expect(topic.title, `${id}: a title is a heading, not a sentence`).not.toMatch(/\.$/);
    expect(topic.short, `${id}: the short text ends like a sentence`).toMatch(/[.?]$/);
    expect(topic.body, `${id}: the body ends like a sentence`).toMatch(/[.?]$/);

    const sentences = sentencesOf(topic.body).length;
    expect(sentences, `${id}: sentences in the body`).toBeGreaterThanOrEqual(
      LIMITS.topicBodySentences[0],
    );
    expect(sentences, `${id}: sentences in the body`).toBeLessThanOrEqual(
      LIMITS.topicBodySentences[1],
    );
    expect(wordsOf(topic.body).length, `${id}: words in the body`).toBeLessThanOrEqual(
      LIMITS.topicBodyWords,
    );
  });
});

describe('spacecraft parts respect their limits', () => {
  it.each([...COMPONENT_IDS])('%s', (id) => {
    const part = CONTENT.components[id];
    expect(part.name.trim()).not.toBe('');
    expect(sentencesOf(part.purpose), `${id}: the purpose is one sentence`).toHaveLength(1);
    const sentences = sentencesOf(part.details).length;
    expect(sentences).toBeGreaterThanOrEqual(LIMITS.componentDetailSentences[0]);
    expect(sentences).toBeLessThanOrEqual(LIMITS.componentDetailSentences[1]);
  });
});

describe('game content respects its limits', () => {
  it.each([...GAME_IDS])('%s: menu card and briefing', (id: GameId) => {
    const game = CONTENT.games[id];
    expect(game.title.trim()).not.toBe('');
    expect(game.phase.trim()).not.toBe('');
    expect(game.minutes.trim()).not.toBe('');
    expect(game.tagline.length, `tagline "${game.tagline}"`).toBeLessThanOrEqual(
      LIMITS.taglineChars,
    );
    expect(game.tags.length).toBeGreaterThanOrEqual(LIMITS.tags[0]);
    expect(game.tags.length).toBeLessThanOrEqual(LIMITS.tags[1]);

    expect(wordsOf(game.briefing.story).length, 'words in the story').toBeLessThanOrEqual(
      LIMITS.storyWords,
    );
    expect(wordsOf(game.briefing.goal).length, 'words in the goal').toBeLessThanOrEqual(
      LIMITS.goalWords,
    );
    expect(game.briefing.controls.trim()).not.toBe('');
    expect(game.briefing.controls).not.toContain('\n');

    // Every game simplifies or invents something, and the sponsor wants that said openly.
    const realityCheck = game.briefing.realityCheck ?? '';
    expect(
      realityCheck.trim(),
      'the briefing says how the game differs from the real mission',
    ).not.toBe('');
    expect(
      sentencesOf(realityCheck).length,
      'the reality check is one or two sentences',
    ).toBeLessThanOrEqual(2);

    expect(game.briefing.steps.length).toBeGreaterThanOrEqual(LIMITS.steps[0]);
    expect(game.briefing.steps.length).toBeLessThanOrEqual(LIMITS.steps[1]);
    for (const step of game.briefing.steps) {
      expect(step.title.length, `step title "${step.title}"`).toBeLessThanOrEqual(
        LIMITS.stepTitleChars,
      );
      const titleWords = wordsOf(step.title).length;
      expect(titleWords, `words in step title "${step.title}"`).toBeGreaterThanOrEqual(
        LIMITS.stepTitleWords[0],
      );
      expect(titleWords, `words in step title "${step.title}"`).toBeLessThanOrEqual(
        LIMITS.stepTitleWords[1],
      );
      expect(wordsOf(step.text).length, `words in step "${step.title}"`).toBeLessThanOrEqual(
        LIMITS.stepTextWords,
      );
      expect(
        sentencesOf(step.text).length,
        `step "${step.title}" is one short line`,
      ).toBeLessThanOrEqual(2);
      expect(
        wordsOf(step.details).length,
        `words in the explanation of step "${step.title}"`,
      ).toBeLessThanOrEqual(LIMITS.stepDetailsWords);
      const detailSentences = sentencesOf(step.details).length;
      expect(
        detailSentences,
        `sentences in the explanation of "${step.title}"`,
      ).toBeGreaterThanOrEqual(LIMITS.stepDetailsSentences[0]);
      expect(
        detailSentences,
        `sentences in the explanation of "${step.title}"`,
      ).toBeLessThanOrEqual(LIMITS.stepDetailsSentences[1]);
      expect(step.art, `step "${step.title}" needs an art key`).toMatch(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      );
    }
    expect(
      duplicatesIn(game.briefing.steps.map((step) => step.art)),
      'art keys used twice',
    ).toEqual([]);
  });

  it.each([...GAME_IDS])('%s: hardware, objectives and score', (id: GameId) => {
    const game = CONTENT.games[id];
    expect(game.components.length).toBeGreaterThan(0);
    expect(duplicatesIn(game.components)).toEqual([]);
    for (const component of game.components) expect(COMPONENT_IDS).toContain(component);

    expect(game.learningObjectives.length).toBeGreaterThanOrEqual(LIMITS.learningObjectives[0]);
    expect(game.learningObjectives.length).toBeLessThanOrEqual(LIMITS.learningObjectives[1]);
    for (const objective of game.learningObjectives) expect(objective.trim()).not.toBe('');

    expect(game.objective.length, `objective "${game.objective}"`).toBeLessThanOrEqual(
      LIMITS.objectiveChars,
    );
    expect(game.objective.trim()).not.toBe('');
    expect(game.scoreLabel.trim()).not.toBe('');

    expect(game.medals.bronze).toBeGreaterThan(0);
    expect(game.medals.silver).toBeGreaterThan(game.medals.bronze);
    expect(game.medals.gold).toBeGreaterThan(game.medals.silver);
  });

  it.each([...GAME_IDS])('%s: outcomes and labels', (id: GameId) => {
    const game = CONTENT.games[id];
    for (const kind of ['success', 'failure'] as const) {
      const outcomes = Object.entries(game.outcomes[kind]);
      expect(
        outcomes.map(([reason]) => reason),
        `${kind} outcomes`,
      ).toContain('default');
      for (const [reason, outcome] of outcomes) {
        const where = `${kind} outcome "${reason}"`;
        expect(reason, where).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        expect(outcome.title.trim(), where).not.toBe('');
        // A game result reads at a glance: a short title, one short line, a short tip.
        expect(wordsOf(outcome.title).length, `${where}: words in the title`).toBeLessThanOrEqual(
          OUTCOME_WORDS.title,
        );
        expect(wordsOf(outcome.text).length, `${where}: words in the text`).toBeLessThanOrEqual(
          OUTCOME_WORDS.text,
        );
        const sentences = sentencesOf(outcome.text).length;
        expect(sentences, `${where}: one or two sentences`).toBeGreaterThanOrEqual(1);
        expect(sentences, `${where}: one or two sentences`).toBeLessThanOrEqual(2);
        if (outcome.tip !== undefined) {
          expect(outcome.tip.trim(), where).not.toBe('');
          expect(wordsOf(outcome.tip).length, `${where}: words in the tip`).toBeLessThanOrEqual(
            OUTCOME_WORDS.tip,
          );
        }
      }
    }
    for (const [key, text] of Object.entries(game.strings)) {
      expect(text.trim(), `string "${key}"`).not.toBe('');
    }
  });
});

// ===========================================================================
// 4. About and credits
// ===========================================================================

describe('about and credits', () => {
  it("keeps the sponsor's acknowledgement word for word", () => {
    // Only the university name and the course number may differ from the published text.
    const template =
      /^This work was created in partial fulfillment of the (.+) Capstone Course “(.+)\.” The work is a result of the Psyche Student Collaborations component of NASA’s Psyche Mission \(https:\/\/psyche\.ssl\.berkeley\.edu\)\. “Psyche: A Journey to a Metal World” \[Contract number NNM16AA09C\] is part of the NASA Discovery Program mission to solar system targets\. Trade names and trademarks of ASU and NASA are used in this work for identification only\. Their usage does not constitute an official endorsement, either expressed or implied, by Arizona State University or National Aeronautics and Space Administration\. The content is solely the responsibility of the authors and does not necessarily represent the official views of ASU or NASA\.$/;
    const match = template.exec(ABOUT.disclaimer);
    expect(match, 'the acknowledgement no longer matches the published wording').not.toBeNull();
    expect(match?.[1]).toBe('Pennsylvania State University, The Behrend College');
    expect(match?.[2]?.trim()).not.toBe('');
  });

  it('names the collection, the team and the people who helped', () => {
    expect(ABOUT.appKicker).toBe('Psyche');
    expect(ABOUT.appTitle).toBe('Pocket Missions');
    expect(sentencesOf(ABOUT.appSubtitle)).toHaveLength(1);
    expect(ABOUT.team).toHaveLength(4);
    expect(duplicatesIn(ABOUT.team)).toEqual([]);
    for (const credit of ABOUT.credits) {
      expect(credit.role.trim()).not.toBe('');
      expect(credit.name.trim()).not.toBe('');
    }
    expect(ABOUT.artNote).toContain("artist's concept");
    expect(sentencesOf(ABOUT.artNote)).toHaveLength(1);
  });

  it('gives a licence and a secure web address for all bundled material and links', () => {
    expect(ABOUT.licenses.length).toBeGreaterThan(0);
    for (const item of ABOUT.licenses) {
      expect(item.name.trim()).not.toBe('');
      expect(item.license.trim()).not.toBe('');
      expect(new URL(item.url).protocol).toBe('https:');
    }
    expect(ABOUT.links.length).toBeGreaterThan(0);
    for (const link of ABOUT.links) {
      expect(link.label.trim()).not.toBe('');
      expect(new URL(link.url).protocol).toBe('https:');
    }
  });
});

// ===========================================================================
// 5. Wording
// ===========================================================================

describe('wording', () => {
  const prose = allProse();

  it('finds text to check in every part of the catalogue', () => {
    for (const part of ['games', 'topics', 'components', 'about', 'ui']) {
      expect(
        prose.some((entry) => entry.path.startsWith(part)),
        part,
      ).toBe(true);
    }
  });

  it('contains none of the wording the sponsor asked us to avoid', () => {
    expect(wordingProblems(prose)).toEqual([]);
  });

  it('has no stray spaces', () => {
    const untidy = prose.filter(
      (entry) => entry.text !== entry.text.trim() || / {2}/.test(entry.text),
    );
    expect(untidy.map((entry) => `${entry.path}: "${entry.text}"`)).toEqual([]);
  });

  it('has no abbreviations that end in a full stop', () => {
    // "Oct." or "a.m." would be read as the end of a sentence by sentencesOf().
    const abbreviation =
      /\b(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|approx|vs|etc|e\.g|i\.e|a\.m|p\.m|Dr|U\.S)\./;
    const found = prose.filter((entry) => abbreviation.test(entry.text));
    expect(found.map((entry) => `${entry.path}: "${entry.text}"`)).toEqual([]);
  });

  it('states facts calmly, without exclamation marks', () => {
    const shouting = factualProse().filter((entry) => entry.text.includes('!'));
    expect(shouting.map((entry) => `${entry.path}: "${entry.text}"`)).toEqual([]);
  });
});

// ===========================================================================
// 6. Reading age
// ===========================================================================

describe('reading age', () => {
  const readingTexts: TextEntry[] = [
    ...allTopics.map(([id, topic]) => ({ path: `topics.${id}.body`, text: topic.body })),
    ...COMPONENT_IDS.map((id) => ({
      path: `components.${id}.details`,
      text: CONTENT.components[id].details,
    })),
    ...games.map((game) => ({
      path: `games.${game.id}.briefing.story`,
      text: game.briefing.story,
    })),
    ...games.flatMap((game) =>
      game.briefing.steps.map((step, index) => ({
        path: `games.${game.id}.briefing.steps.${index}.details`,
        text: step.details,
      })),
    ),
  ];

  it.each(readingTexts)('$path', ({ path, text }) => {
    const { sentenceLength, grade } = readabilityOf(text);
    expect(
      sentenceLength,
      `${path}: sentences average ${sentenceLength.toFixed(1)} words. Split a long sentence.`,
    ).toBeLessThan(LIMITS.averageSentenceWords);
    expect(
      grade,
      `${path}: reading grade ${grade.toFixed(1)}. Use shorter sentences or simpler words.`,
    ).toBeLessThanOrEqual(LIMITS.readingGrade);
  });
});
