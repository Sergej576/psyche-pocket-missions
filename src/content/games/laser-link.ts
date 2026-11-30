/**
 * CONTENT / DATA LAYER - everything the player can read in LASER LINK.
 *
 * The game: the player keeps a laser beam on a moving ground telescope and has to
 * aim ahead of it, because light needs time to cross space. Four files have to
 * arrive in at most six passes. The game retells NASA's Deep Space Optical
 * Communications experiment, which rode on the Psyche spacecraft from 2023 to
 * 2025. The experiment is over: write about it in the past tense.
 *
 * How to edit: change the text between the quotes and nothing else. The limits
 * (lengths, reading level, sources, wording) are documented in
 * src/content/model.ts and checked by src/content/content.test.ts.
 *  - Topic ids start with "laser-link." and are the teaching moments that the
 *    game raises (TEACH_TOPICS in src/games/laser-link/logic/sim.ts, plus
 *    "laser-link.light-time", which the game view raises when the first link
 *    opens). Do not rename one without changing the game too.
 *  - Outcome reason ids (flawless, all-files, passes-exhausted) are reported by
 *    the game rules in the same way.
 *  - `medals` must stay equal to CONFIG.medals in
 *    src/games/laser-link/logic/config.ts (a test checks it).
 *  - `strings` holds every label of the game screen. Words in {braces} are filled
 *    in by the game ({pass} becomes "2"); keep them when you reword a line. The
 *    keys that end in a stage id (first-light, cat-video, deep-space,
 *    farthest-link) belong to the four files of the game, in play order.
 *  - `briefing.realityCheck` tells the player honestly what the game simplifies
 *    or invents. Update it whenever the rules of the game change.
 *  - A source id is looked up in this file's `sources` first and then in the
 *    shared list (src/content/psyche/sources.ts).
 */

import type { GameContent } from '@/content/model';

/** All text of Laser Link. */
export const laserLinkContent = {
  id: 'laser-link',
  title: 'Laser Link',
  phase: 'Laser demo · 2023 to 2025',
  tagline: 'Keep a laser beam on Earth from millions of miles away.',
  minutes: '2 to 4 min',
  tags: ['Reflex'],

  briefing: {
    story:
      'From 2023 to 2025 the Psyche spacecraft carried a NASA test that sent data to Earth by laser instead of radio. It streamed a cat video from 19 million miles (31 million km) away and set distance records. The hard part was aiming.',
    goal: 'Send four files to the telescope on Earth within six passes.',
    steps: [
      {
        title: 'Lock on',
        text: 'Drag to keep your laser on the telescope dome.',
        details:
          'Drag anywhere to steer your laser onto the telescope dome. Stay on it to lock on: then data flows twice as fast.',
        art: 'step-1',
      },
      {
        title: 'Aim ahead',
        text: 'Aim where the telescope will be, not where it is.',
        details:
          'Your light takes time to arrive. Each pulse lands where you aimed when it left. Aim where the telescope will be, not where it is now.',
        art: 'step-2',
      },
      {
        title: 'Farther every file',
        text: 'Each file comes from farther away, so it gets harder.',
        details:
          'Each file comes from farther away. The delay grows, the telescope shrinks and the data slows down.',
        art: 'step-3',
      },
    ],
    controls:
      'Drag left or right anywhere on the screen, or hold the arrow buttons, to steer the laser. Keyboard: Left and Right arrows or A and D; hold Shift for fine moves.',
    realityCheck:
      'The real laser used invisible near-infrared light, and computers did the aiming. Its light took from about 50 seconds to over 20 minutes to arrive, so the game draws the beam and shrinks each delay to a second or two.',
  },

  components: ['laser', 'antenna', 'bus'],

  learningObjectives: [
    'Laser light can carry far more data than radio, but the beam has to be aimed with great care.',
    'Light takes time to travel, so a beam must be aimed at where its target will be.',
    'The farther away the spacecraft is, the weaker the signal and the slower the data.',
  ],

  objective: 'Keep the beam on the telescope',
  scoreLabel: 'Score',
  // Must equal CONFIG.medals in src/games/laser-link/logic/config.ts.
  medals: { bronze: 1850, silver: 2175, gold: 2250 },

  outcomes: {
    success: {
      default: {
        title: 'All files received',
        text: 'Link held to record distance. The real test beat every goal.',
        tip: 'Stay locked on longer and finish each file with time to spare.',
      },
      flawless: {
        title: 'A flawless link',
        text: 'Four passes, four files, no retries. The real test beat its goals.',
        tip: 'Lock on early and stay locked: every second saved counts.',
      },
      'all-files': {
        title: 'All files received',
        text: 'Every file arrived, with retries. Storms and fires cost real passes too.',
        tip: 'Finish every file on its first pass.',
      },
    },
    failure: {
      default: {
        title: 'Link lost',
        text: 'The beam slipped off the telescope too often to finish.',
        tip: 'Watch where pulses land. Behind the dome? Aim farther ahead.',
      },
      'passes-exhausted': {
        title: 'Out of passes',
        text: 'Passes ran out before every file arrived. Storms cost real passes too.',
        tip: 'Watch where pulses land. Behind the dome? Aim farther ahead.',
      },
    },
  },

  topics: {
    'laser-link.dsoc': {
      title: 'A laser test in deep space',
      short: 'From 2023 to 2025 the spacecraft carried a NASA test of laser communication.',
      body: 'The spacecraft carried a NASA test called Deep Space Optical Communications. Optical means that it used light: a laser beam that our eyes cannot see. It was the first test of laser communication from far beyond the Moon. It ran from 2023 to 2025 and was kept separate from the science of the Psyche mission.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-spacecraft', 'nasa-dsoc-final-2025'],
    },
    'laser-link.first-light': {
      title: 'First light',
      short:
        'On November 14, 2023, laser data crossed nearly 10 million miles (16 million km) for the first time.',
      body: 'The first success came on November 14, 2023. The laser unit on the spacecraft locked on to a laser beacon sent up from California and beamed test data back. The spacecraft was nearly 10 million miles (16 million km) away, about 40 times farther than the Moon. No laser link had ever reached so far before.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-first-light-2023'],
    },
    'laser-link.point-ahead': {
      title: 'Aim where Earth will be',
      short: 'The laser had to point at where its target would be when the light arrived.',
      body: 'A laser beam is very narrow, so it must be aimed with great care. It is like using a laser pointer to follow a moving dime from a mile away. And while the light is on its way, Earth and the spacecraft both keep moving. So each side aimed ahead, at the place where the other would be when the light arrived.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-first-light-2023', 'nasa-dsoc-5-things-2023'],
    },
    'laser-link.light-time': {
      title: 'Light takes time',
      short:
        'Even at the speed of light, the signal needed 101 seconds to cross 19 million miles (31 million km).',
      body: 'Laser light travels at the speed of light, but space is huge. In November 2023, from nearly 10 million miles (16 million km) away, the light took about 50 seconds to reach Earth. A month later, from 19 million miles (31 million km), it took 101 seconds. At the farthest distances of the test, the delay was more than 20 minutes.',
      category: 'technology',
      component: 'laser',
      sources: [
        'nasa-dsoc-first-light-2023',
        'nasa-dsoc-cat-video-2023',
        'nasa-dsoc-5-things-2023',
      ],
    },
    'laser-link.cat-video': {
      title: 'Taters the cat, from deep space',
      short: 'On December 11, 2023, a cat video crossed 19 million miles (31 million km) by laser.',
      body: 'On December 11, 2023, the experiment streamed a 15-second video from 19 million miles (31 million km) away, about 80 times the distance to the Moon. It showed an orange tabby cat named Taters chasing a laser pointer. The clip had been loaded onto the spacecraft before launch. It arrived at 267 megabits per second, the top speed of the system.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-cat-video-2023'],
    },
    'laser-link.ground-stations': {
      title: 'Two stations in California',
      short:
        'One station sent a laser beacon up, and a giant telescope caught the light coming down.',
      body: 'The test used two sites in Southern California. A powerful laser on Table Mountain sent a beacon up to the spacecraft, so it had something to lock on to. The faint light coming back was caught by the 200-inch (5.1-meter) Hale Telescope at Palomar Observatory. Its sensor can count single particles of light, called photons.',
      category: 'technology',
      component: 'laser',
      sources: ['jpl-press-kit-dsoc', 'nasa-dsoc-first-light-2023'],
    },
    'laser-link.laser-vs-radio': {
      title: 'Laser versus radio',
      short: 'Laser light can carry 10 to 100 times more data than the radio links used today.',
      body: 'Radio waves and laser light both carry data across space. Laser light packs the data into much tighter waves, so more fits into every second. The test aimed for 10 to 100 times the data rate of the best radio systems on spacecraft today. The step is a bit like replacing old telephone lines with fiber optics.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-first-light-2023', 'nasa-dsoc-5-things-2023'],
    },
    'laser-link.distance': {
      title: 'Farther means slower',
      short: 'The top data rate fell from 267 megabits per second to 25 as the distance grew.',
      body: 'The farther laser light travels, the weaker it is when it arrives, so less data gets through each second. From 19 million miles (31 million km) the top rate was 267 megabits per second. From 140 million miles (226 million km) it was 25. That was still far better than the goal of 1 megabit per second at that distance.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-140-million-2024', 'nasa-dsoc-first-phase-2024'],
    },
    'laser-link.pointing': {
      title: 'Holding the beam steady',
      short: 'Tiny shakes of the spacecraft could knock the narrow beam off target.',
      body: 'Even tiny shakes of the spacecraft could nudge a narrow laser beam off its target. So the laser unit sat on struts that kept its small telescope steady. To aim, the whole spacecraft first turned roughly toward Earth. Then the laser unit found the beacon from Earth, locked on to it and fine-tuned its own aim.',
      category: 'technology',
      component: 'laser',
      sources: ['jpl-press-kit-dsoc', 'nasa-dsoc-5-things-2023'],
    },
    'laser-link.record-distance': {
      title: 'The farthest link',
      short:
        'On December 3, 2024, the laser sent data from 307 million miles (about 494 million km) away.',
      body: 'The test set its distance record on December 3, 2024. That day it sent data to Earth from 307 million miles (about 494 million km) away. That is farther than the average distance between Earth and Mars. Across such distances, laser light needs many minutes to arrive.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-final-2025'],
    },
    'laser-link.clouds': {
      title: 'Lasers need clear skies',
      short: 'Radio works in most weather, but a laser link needs fairly clear skies.',
      body: 'Radio works in most weather, but a laser link needs fairly clear skies. Storms and wildfires interrupted some sessions of the test. Engineers tried out one answer: several stations listen for the same signal at once. If clouds block one of them, the others can still catch it.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-140-million-2024', 'nasa-dsoc-final-2025'],
    },
    'laser-link.demo-complete': {
      title: 'How the test ended',
      short:
        'After 65 sessions over about two years, the laser test was complete by September 2025.',
      body: 'The laser test ran for about two years and beat all of its technical goals. Over 65 sessions it sent 13.6 terabits of data to Earth. A terabit is a million megabits. The test was complete by September 2025, and the Psyche mission still sends its own data by radio.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-final-2025', 'nasa-spacecraft'],
    },
  },

  sources: {
    'jpl-press-kit-dsoc': {
      title: 'Psyche Press Kit - Deep Space Optical Communications',
      publisher: 'NASA/JPL, September 2023',
      url: 'https://www.jpl.nasa.gov/press-kits/psyche/dsoc/',
    },
    'nasa-dsoc-5-things-2023': {
      title: "5 Things to Know About NASA's Deep Space Optical Communications",
      publisher: 'NASA/JPL, October 10, 2023',
      url: 'https://www.nasa.gov/directorates/stmd/tech-demo-missions-program/deep-space-optical-communications-dsoc/5-things-to-know-about-nasas-deep-space-optical-communications/',
    },
    'nasa-dsoc-140-million-2024': {
      title: "NASA's Optical Comms Demo Transmits Data Over 140 Million Miles",
      publisher: 'NASA/JPL, April 25, 2024',
      url: 'https://www.nasa.gov/missions/psyche-mission/nasas-optical-comms-demo-transmits-data-over-140-million-miles/',
    },
    'nasa-dsoc-first-phase-2024': {
      title: "NASA's Laser Comms Demo Makes Deep Space Record, Completes First Phase",
      publisher: 'NASA/JPL, October 3, 2024',
      url: 'https://www.nasa.gov/directorates/stmd/tech-demo-missions-program/deep-space-optical-communications-dsoc/nasas-laser-comms-demo-makes-deep-space-record-completes-first-phase/',
    },
  },

  strings: {
    // HUD meters.
    'meter.passes': 'Passes left',
    'meter.time': 'Pass time',
    'unit.seconds': 's',

    // HUD objective line (at most about 30 characters once filled in).
    'objective.acquire': 'Link opens in {seconds}',
    'objective.pass': 'Download file {file} of {files}',
    'objective.success': 'All four files received',
    'objective.failure': 'Out of passes',

    // The banner shown while a pass is being set up.
    'banner.kicker': 'Pass {pass}/{passes} · File {file}/{files}',
    'banner.retry': 'Pass {pass}/{passes} · Retry file {file}',
    'banner.countdown': '{seconds}',
    'banner.countdownLabel': 'Link opens in',
    'banner.announce': 'Pass {pass} of {passes}. File {file} of {files}: {title}. {date}.',

    // The four files, in play order: title, date and the distance of the real pass.
    'stage.first-light': 'First light',
    'stage.cat-video': 'Cat video',
    'stage.deep-space': '140 million miles',
    'stage.farthest-link': 'Farthest link',
    'date.first-light': 'November 14, 2023',
    'date.cat-video': 'December 11, 2023',
    'date.deep-space': 'April 8, 2024',
    'date.farthest-link': 'December 3, 2024',
    'file.first-light': 'Test data',
    'file.cat-video': 'Taters the cat',
    'file.deep-space': 'Engineering data',
    'file.farthest-link': 'Psyche data',
    'miles.first-light': '≈ 10 million mi',
    'miles.cat-video': '19 million mi',
    'miles.deep-space': '140 million mi',
    'miles.farthest-link': '307 million mi',
    'km.first-light': '16 million km',
    'km.cat-video': '31 million km',
    'km.deep-space': '226 million km',
    'km.farthest-link': '≈ 494 million km',
    // Real one-way light time of each pass ("≈" = about). The last two are calculated
    // from the distance (distance divided by the speed of light): say so on screen.
    'light.first-light': '≈ 50 s',
    'light.cat-video': '101 s',
    'light.deep-space': '≈ 13 min',
    'light.farthest-link': '≈ 27 min',
    'lightNote.calculated': 'Calculated',

    // The two small labels beside the beam.
    'chip.distance': 'Distance',
    'chip.lightTime': 'Light time',
    'chip.here': 'In game: {seconds} s',

    // The download card under the playfield.
    'deck.label': 'File download',
    'deck.lock': 'Lock',
    'deck.locked': 'Locked',
    'deck.waiting': 'Waiting',
    'deck.received': 'Received',
    'deck.percent': '{percent}%',

    // Controls.
    'control.left': 'Steer left',
    'control.right': 'Steer right',

    // Words drawn in the playfield.
    'callout.aimAhead': 'Aim ahead',

    // Notices during play.
    'toast.locked': 'Locked on: 2× data per pulse',
    'toast.passFailed': 'Pass over at {percent}% · {left} passes left',
    'toast.passFailedLast': 'Pass over at {percent}% · Last pass',
    'toast.lastPass': 'Last pass',
    'milestone.first-light': 'Test data received',
    'milestone.cat-video': 'Cat video received',
    'milestone.deep-space': 'Engineering data received',
    'milestone.farthest-link': 'Record link complete',

    // What screen readers hear about the playfield (the canvas).
    'aria.scene':
      'Laser link. A ground telescope moves along the edge of Earth at the top. Your laser fires up from the spacecraft at the bottom. {status}',
    'aria.pass': 'Pass {pass} of {passes}, file {file} of {files}: {title}.',
    'aria.success': 'All four files received.',
    'aria.failure': 'The passes ran out.',

    // Lines of the outcome screen.
    'stat.files': 'Files received',
    'stat.passesUsed': 'Passes used',
    'stat.hitRate': 'Pulses received',
    'stat.lock': 'Average lock',
    'stat.banked': 'Time to spare',
    'stat.countOf': '{count} of {total}',
    'stat.percent': '{percent}%',
    'stat.seconds': '{seconds} s',
  },
} satisfies GameContent;
