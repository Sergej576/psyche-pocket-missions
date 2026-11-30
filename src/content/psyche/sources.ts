/**
 * CONTENT / DATA LAYER - the official pages our facts come from.
 *
 * Every topic, spacecraft part and fact in the game points at one or more
 * of these pages through its `sources` list, so that players (and the sponsor)
 * can check where a statement comes from.
 *
 * This file holds the SHARED sources: pages cited by the core topics, by the
 * spacecraft parts or by more than one game. A page that only one game cites
 * lives in that game's own file (src/content/games/<id>.ts, field `sources`).
 * The composition in src/content/index.ts merges both into `CONTENT.sources`.
 *
 * Rules for adding a source (checked by src/content/content.test.ts):
 *  - Use official pages only: NASA, NASA/JPL, the Psyche mission website, or the
 *    website of an instrument partner. No news sites, no Wikipedia.
 *  - The id is stable and written in kebab-case; it must not exist anywhere else.
 *  - `title` is the page title as shown to the player, `publisher` says who
 *    published it (with the date for dated articles), `url` starts with https://.
 *  - One page, one entry: never add the same URL under two ids.
 */

import type { Source } from '@/content/model';

/** Shared sources by id. Game-specific sources live in the game content files. */
export const SOURCES: Record<string, Source> = {
  // --- NASA Science: the mission's standing pages -------------------------------
  'nasa-mission-overview': {
    title: 'Psyche Mission Overview',
    publisher: 'NASA Science',
    url: 'https://science.nasa.gov/mission/psyche/mission-overview/',
  },
  'nasa-asteroid-psyche': {
    title: 'Asteroid Psyche',
    publisher: 'NASA Science',
    url: 'https://science.nasa.gov/solar-system/asteroids/16-psyche/',
  },
  'nasa-spacecraft': {
    title: 'Psyche Spacecraft',
    publisher: 'NASA Science',
    url: 'https://science.nasa.gov/mission/psyche/spacecraft/',
  },
  'nasa-science-goals': {
    title: 'Psyche Science (Goals & Objectives)',
    publisher: 'NASA Science',
    url: 'https://science.nasa.gov/mission/psyche/science/',
  },
  'nasa-dsn': {
    title: 'Deep Space Network',
    publisher: 'NASA',
    url: 'https://www.nasa.gov/communicating-with-missions/dsn/',
  },
  'nasa-basics-navigation': {
    title: 'Chapter 13: Navigation',
    publisher: 'NASA Science, Basics of Spaceflight',
    url: 'https://science.nasa.gov/learn/basics-of-space-flight/chapter13-1/',
  },

  // --- The Psyche mission website -------------------------------------------------
  'mission-faq': {
    title: 'Psyche FAQ',
    publisher: 'Psyche mission website',
    url: 'https://psyche.ssl.berkeley.edu/mission/faq/',
  },
  'mission-science': {
    title: 'Science',
    publisher: 'Psyche mission website',
    url: 'https://psyche.ssl.berkeley.edu/science/',
  },
  'mission-instruments': {
    title: 'Instruments & Science Investigations',
    publisher: 'Psyche mission website',
    url: 'https://psyche.ssl.berkeley.edu/mission/instruments-science-investigations/',
  },

  // --- The NASA/JPL press kit written for the launch -----------------------------
  'jpl-press-kit': {
    title: 'Psyche Press Kit',
    publisher: 'NASA/JPL, September 2023',
    url: 'https://www.jpl.nasa.gov/press-kits/psyche/',
  },
  'jpl-press-kit-mission': {
    title: 'Psyche Press Kit - Mission: Overview',
    publisher: 'NASA/JPL, September 2023',
    url: 'https://www.jpl.nasa.gov/press-kits/psyche/mission/',
  },
  'jpl-press-kit-science': {
    title: 'Psyche Press Kit - Mission: Science',
    publisher: 'NASA/JPL, September 2023',
    url: 'https://www.jpl.nasa.gov/press-kits/psyche/mission/science/',
  },
  'jpl-press-kit-spacecraft': {
    title: 'Psyche Press Kit - Mission: Spacecraft',
    publisher: 'NASA/JPL, September 2023',
    url: 'https://www.jpl.nasa.gov/press-kits/psyche/mission/spacecraft/',
  },

  // --- News and blog posts, oldest first -----------------------------------------
  'nasa-podcast-heavy-metal': {
    title: 'On a Mission podcast, Season Two, Episode 6: The Prospects of Heavy Metal',
    publisher: 'NASA/JPL, November 12, 2019 (transcript)',
    url: 'https://www.nasa.gov/podcasts/on-a-mission/season-two-episode-6-the-prospects-of-heavy-metal/',
  },
  'nasa-science-of-psyche-2021': {
    title: 'Science of Psyche: Unique Asteroid Holds Clues to Early Solar System',
    publisher: 'NASA/JPL, October 4, 2021',
    url: 'https://www.nasa.gov/missions/asteroid-initiative/science-of-psyche-unique-asteroid-holds-clues-to-early-solar-system/',
  },
  'nasa-blog-mission-plan-2023': {
    title: "The Road to October 2023: NASA's Psyche Has an Updated Mission Plan",
    publisher: 'NASA Psyche blog, March 29, 2023',
    url: 'https://science.nasa.gov/blogs/psyche/2023/03/29/the-road-to-october-2023-nasas-psyche-has-an-updated-mission-plan/',
  },
  'nasa-ready-to-launch-2023': {
    title: "Journey to a Metal-Rich World: NASA's Psyche Is Ready to Launch",
    publisher: 'NASA/JPL, October 11, 2023',
    url: 'https://www.nasa.gov/missions/psyche-mission/journey-to-a-metal-rich-world-nasas-psyche-is-ready-to-launch/',
  },
  'nasa-dsoc-first-light-2023': {
    title: "NASA's Deep Space Optical Comm Demo Sends, Receives First Data",
    publisher: 'NASA/JPL, November 16, 2023',
    url: 'https://www.nasa.gov/missions/psyche-mission/nasas-deep-space-optical-comm-demo-sends-receives-first-data/',
  },
  'nasa-first-images-2023': {
    title: "NASA's Psyche Delivers First Images and Other Data",
    publisher: 'NASA/JPL, December 5, 2023',
    url: 'https://www.nasa.gov/missions/psyche-mission/nasas-psyche-delivers-first-images-and-other-data/',
  },
  'nasa-dsoc-cat-video-2023': {
    title: "NASA's Tech Demo Streams First Video From Deep Space via Laser",
    publisher: 'NASA/JPL, December 18, 2023',
    url: 'https://www.nasa.gov/directorates/stmd/tech-demo-missions-program/deep-space-optical-communications-dsoc/nasas-tech-demo-streams-first-video-from-deep-space-via-laser/',
  },
  'nasa-dsoc-final-2025': {
    title: "NASA's Deep Space Communications Demo Exceeds Project Expectations",
    publisher: 'NASA/JPL, September 18, 2025',
    url: 'https://www.nasa.gov/directorates/stmd/tech-demo-missions-program/deep-space-optical-communications-dsoc/nasas-deep-space-communications-demo-exceeds-project-expectations/',
  },
  'nasa-blog-flyby-preview-2026': {
    title: "NASA's Psyche Mission to Fly by Mars for Gravity Assist",
    publisher: 'NASA Psyche blog, May 8, 2026',
    url: 'https://science.nasa.gov/blogs/psyche/2026/05/08/nasas-psyche-mission-to-fly-by-mars-for-gravity-assist/',
  },
  'nasa-mars-flyby-2026': {
    title: "NASA's Psyche Mission Aces Mars Flyby, Targets Metal-Rich Asteroid",
    publisher: 'NASA/JPL, May 19, 2026',
    url: 'https://www.nasa.gov/missions/psyche-mission/nasas-psyche-mission-aces-mars-flyby-targets-metal-rich-asteroid/',
  },
  'nasa-mars-flyby-data-2026': {
    title: "NASA's Psyche Mission Delivers Mars Flyby Data, Time-lapse Video",
    publisher: 'NASA Psyche blog, July 17, 2026',
    url: 'https://science.nasa.gov/blogs/psyche/2026/07/17/nasas-psyche-mission-delivers-mars-flyby-data-time-lapse-video/',
  },
  'nasa-blog-pedal-2026': {
    title: "Pedal to the Metal: NASA's Psyche Heads Toward Asteroid Belt",
    publisher: 'NASA Psyche blog, October 22, 2026',
    url: 'https://science.nasa.gov/blogs/psyche/2026/10/22/pedal-to-the-metal-nasas-psyche-heads-toward-asteroid-belt/',
  },

  // --- Instrument partner -----------------------------------------------------------
  'apl-spectrometer-2021': {
    title:
      "Psyche's Gamma Ray and Neutron Detection Instrument Arrives in California for Spacecraft Installation",
    publisher: 'Johns Hopkins Applied Physics Laboratory, September 2, 2021',
    url: 'https://www.jhuapl.edu/news/news-releases/210902-psyche-gamma-ray-neutron-instrument-arrives-in-california',
  },
};
