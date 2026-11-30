/**
 * Stand-in content for the UI gallery: four games, the nine spacecraft parts,
 * topics, sources and credits, in the same shape as the real catalogue.
 *
 * The gallery must work before (and without) the real content files, so it brings
 * its own. The texts are short but true to the verified fact sheets, because they
 * show up in the screenshots that the team and the sponsor look at.
 */

import type {
  AboutContent,
  ComponentId,
  ComponentInfo,
  GameContent,
  GameId,
  Source,
  Topic,
} from '@/content/model';
import { FONTS, UI_COLORS, WORLD_COLORS } from '@/content/theme';
import { themeCssVariables } from '@/content/theme-css';
import { type AppContent, uiStrings } from '@/content/ui';

const SOURCES: Record<string, Source> = {
  'nasa-mission': {
    title: 'Psyche mission overview',
    publisher: 'NASA',
    url: 'https://science.nasa.gov/mission/psyche/mission-overview/',
  },
  'nasa-spacecraft': {
    title: 'The Psyche spacecraft',
    publisher: 'NASA',
    url: 'https://science.nasa.gov/mission/psyche/spacecraft/',
  },
  'nasa-asteroid': {
    title: 'Asteroid 16 Psyche',
    publisher: 'NASA',
    url: 'https://science.nasa.gov/solar-system/asteroids/16-psyche/',
  },
  'nasa-mars-flyby': {
    title: "NASA's Psyche mission aces Mars flyby",
    publisher: 'NASA',
    url: 'https://www.nasa.gov/missions/psyche-mission/nasas-psyche-mission-aces-mars-flyby-targets-metal-rich-asteroid/',
  },
  'nasa-dsoc': {
    title: "NASA's deep space communications demo exceeds project expectations",
    publisher: 'NASA',
    url: 'https://www.nasa.gov/directorates/stmd/tech-demo-missions-program/deep-space-optical-communications-dsoc/nasas-deep-space-communications-demo-exceeds-project-expectations/',
  },
  'jpl-press-kit': {
    title: 'Psyche press kit: mission',
    publisher: 'NASA/JPL',
    url: 'https://www.jpl.nasa.gov/press-kits/psyche/mission/',
  },
};

const CORE_TOPICS: Record<string, Topic> = {
  'core.metal-rich': {
    title: 'A metal-rich asteroid',
    short: 'Asteroid Psyche is likely a mix of rock and metal.',
    body: 'The best estimate is that metal makes up about 30% to 60% of asteroid Psyche. Nobody has seen it up close yet, so every picture of it is an artist’s concept.',
    category: 'asteroid',
    sources: ['nasa-asteroid'],
  },
  'core.where': {
    title: 'Where the asteroid is',
    short: 'Asteroid Psyche orbits the Sun between Mars and Jupiter.',
    body: 'Asteroid Psyche travels around the Sun in the main asteroid belt, between Mars and Jupiter. It is about three times farther from the Sun than Earth is.',
    category: 'asteroid',
    sources: ['nasa-asteroid'],
  },
  'core.day': {
    title: 'A very short day',
    short: 'One day on asteroid Psyche lasts about 4 hours and 12 minutes.',
    body: 'Asteroid Psyche spins fast. One day there lasts about 4 hours and 12 minutes, so almost six of its days fit into one Earth day.',
    category: 'asteroid',
    sources: ['nasa-asteroid'],
  },
  'core.launch': {
    title: 'Launch day',
    short: 'The Psyche mission launched on October 13, 2023.',
    body: 'The spacecraft lifted off on October 13, 2023, on a SpaceX Falcon Heavy rocket from NASA’s Kennedy Space Center in Florida.',
    category: 'journey',
    sources: ['nasa-mission'],
  },
  'core.science-not-mining': {
    title: 'Science, not mining',
    short: 'The metal of asteroid Psyche will be studied, not mined.',
    body: 'The Psyche mission is a science mission. It will study the asteroid from orbit to learn how planets formed. Nothing will be mined or brought back.',
    category: 'science',
    sources: ['jpl-press-kit'],
  },
  'core.inside-planets': {
    title: 'A look inside planets',
    short: 'The asteroid may hold metal from the core of an early world.',
    body: 'Scientists think asteroid Psyche may contain metal from the core of a planetesimal, a building block of planets. If so, studying it is the closest we can get to seeing inside a rocky planet.',
    category: 'science',
    sources: ['nasa-asteroid'],
  },
};

const COMPONENTS: Record<ComponentId, ComponentInfo> = {
  'solar-arrays': {
    name: 'Solar arrays',
    purpose: 'They turn sunlight into the electricity that runs everything on board.',
    details:
      'There are two arrays, each made of five panels in a cross shape. With the arrays open, the spacecraft is about the size of a singles tennis court.',
    sources: ['nasa-spacecraft'],
  },
  'hall-thrusters': {
    name: 'Hall-effect thrusters',
    purpose: 'They push the spacecraft by shooting out electrically charged xenon.',
    details:
      'There are four thrusters, but only one fires at a time. A running thruster glows blue.',
    sources: ['nasa-spacecraft'],
  },
  'xenon-tanks': {
    name: 'Xenon tanks',
    purpose: 'They store the xenon gas that the thrusters use as propellant.',
    details: 'Seven tanks held about 1,085 kilograms of xenon at launch.',
    sources: ['nasa-spacecraft'],
  },
  antenna: {
    name: 'High-gain antenna',
    purpose: 'The big dish sends data to Earth and receives commands by radio.',
    details:
      'The dish is 2 meters wide and must be aimed at Earth. Three small antennas work from almost any direction, but slowly.',
    sources: ['nasa-spacecraft'],
  },
  imager: {
    name: 'Multispectral imager',
    purpose: 'A pair of cameras that photograph the asteroid through color filters.',
    details:
      'The two cameras are identical, so one is a backup. Their pictures also show navigators where the spacecraft is.',
    sources: ['nasa-spacecraft'],
  },
  spectrometer: {
    name: 'Gamma-ray and neutron spectrometer',
    purpose: 'It finds out which chemical elements the surface is made of.',
    details:
      'It sits on a 2-meter boom, away from the spacecraft body, and works best when the spacecraft flies low.',
    sources: ['nasa-spacecraft'],
  },
  magnetometer: {
    name: 'Magnetometer',
    purpose: 'It looks for a magnetic field left over from long ago.',
    details:
      'Two sensors sit on a 2-meter boom. Leftover magnetism would be strong evidence that the asteroid was once part of a metal core.',
    sources: ['nasa-spacecraft'],
  },
  laser: {
    name: 'Laser transceiver',
    purpose: 'An experiment that sent data to Earth with laser light instead of radio.',
    details:
      'The test was called Deep Space Optical Communications. It ended in 2025 after beating all of its goals.',
    sources: ['nasa-dsoc'],
  },
  bus: {
    name: 'Spacecraft body',
    purpose: 'The box in the middle holds the computer, the tanks and the electronics.',
    details: 'The body alone is slightly bigger than a small van.',
    sources: ['nasa-spacecraft'],
  },
};

const GAMES: Record<GameId, GameContent> = {
  'cruise-control': {
    id: 'cruise-control',
    title: 'Cruise Control',
    phase: 'The long cruise · 2023–2029',
    tagline: 'Balance power, xenon and heat on the way out.',
    minutes: '3–4 min',
    tags: ['Strategy'],
    briefing: {
      story:
        'The spacecraft flies for nearly six years to reach its asteroid. It has no chemical rocket engines. Solar arrays make electricity, and a thruster uses it to push out xenon gas.',
      goal: 'Reach asteroid Psyche before the xenon runs out, and keep the spacecraft at a safe temperature.',
      steps: [
        {
          title: 'Follow the sunlight',
          text: 'Sunlight fades as you fly out, so the arrays make less and less power.',
          details:
            'Sunlight fades as you fly out, so the arrays make less and less power. The longer explanation lives behind More.',
          art: 'sunlight',
        },
        {
          title: 'Thrust gently',
          text: 'Hold the thrust button to speed up. Thrusting uses xenon and power.',
          details:
            'Hold the thrust button to speed up. Thrusting uses xenon and power. The longer explanation lives behind More.',
          art: 'thrust',
        },
        {
          title: 'Mind the heat',
          text: 'Open the louvers to cool down. Close them to stay warm.',
          details:
            'Open the louvers to cool down. Close them to stay warm. The longer explanation lives behind More.',
          art: 'heat',
        },
      ],
      controls: 'Hold Thrust to fire the thruster. Tap Louvers to open or close them.',
    },
    components: ['solar-arrays', 'hall-thrusters', 'xenon-tanks'],
    learningObjectives: [
      'Solar electric propulsion pushes gently but for a very long time.',
      'Power from the solar arrays drops as the spacecraft flies away from the Sun.',
    ],
    objective: 'Reach asteroid Psyche',
    scoreLabel: 'Score',
    medals: { bronze: 400, silver: 800, gold: 1200 },
    outcomes: {
      success: {
        default: {
          title: 'Arrived at the asteroid',
          text: 'You reached asteroid Psyche with xenon to spare.',
        },
      },
      failure: {
        default: {
          title: 'Not this time',
          text: 'The spacecraft could not finish the trip.',
          tip: 'Thrust in short bursts while power is low.',
        },
        'xenon-empty': {
          title: 'Out of xenon',
          text: 'The tanks ran dry before the asteroid came into reach.',
          tip: 'Coast for a while when you are ahead of schedule.',
        },
      },
    },
    topics: {
      'cruise-control.sunlight': {
        title: 'Fading sunlight',
        short: 'Near the asteroid the arrays make far less power than near Earth.',
        body: 'Near Earth the solar arrays can make about 21 kilowatts. At asteroid Psyche they make only about 2.3 to 3.4 kilowatts, because sunlight is much weaker that far from the Sun.',
        category: 'spacecraft',
        sources: ['nasa-spacecraft'],
        component: 'solar-arrays',
      },
      'cruise-control.gentle-push': {
        title: 'A gentle push',
        short: 'The thruster pushes about as hard as the weight of one AA battery.',
        body: 'The push of the thruster is tiny: about the weight of one AA battery resting in your hand. In space nothing slows the spacecraft down, so the speed keeps building for months.',
        category: 'technology',
        sources: ['nasa-spacecraft'],
        component: 'hall-thrusters',
      },
    },
    sources: {},
    strings: { thrust: 'Thrust', louvers: 'Louvers' },
  },

  'gravity-assist': {
    id: 'gravity-assist',
    title: 'Gravity Assist',
    phase: 'Mars flyby · May 2026',
    tagline: 'Aim the Mars flyby for a free boost of speed.',
    minutes: '2–3 min',
    tags: ['Aiming'],
    briefing: {
      story:
        'On May 15, 2026, the spacecraft flew past Mars. The planet’s gravity gave it a free boost of about 1,000 miles per hour and tilted its path, without using any propellant.',
      goal: 'Pass Mars at the right distance to pick up speed and leave on course for the asteroid.',
      steps: [
        {
          title: 'Set the aim',
          text: 'Drag to choose where the spacecraft passes Mars.',
          details:
            'Drag to choose where the spacecraft passes Mars. The longer explanation lives behind More.',
          art: 'aim',
        },
        {
          title: 'Fly by',
          text: 'Too far away gives little boost. Too close is not safe.',
          details:
            'Too far away gives little boost. Too close is not safe. The longer explanation lives behind More.',
          art: 'flyby',
        },
      ],
      controls: 'Drag on the picture to aim. Press Go to fly past Mars.',
    },
    components: ['hall-thrusters', 'imager'],
    learningObjectives: ['A planet’s gravity can change the speed and direction of a spacecraft.'],
    objective: 'Get a boost from Mars',
    scoreLabel: 'Score',
    medals: { bronze: 300, silver: 600, gold: 900 },
    outcomes: {
      success: {
        default: {
          title: 'On course',
          text: 'Mars sent the spacecraft on its way to the asteroid.',
        },
      },
      failure: {
        default: {
          title: 'Off course',
          text: 'The spacecraft left Mars heading the wrong way.',
          tip: 'Aim a little closer to the planet for a stronger pull.',
        },
      },
    },
    topics: {
      'gravity-assist.boost': {
        title: 'A free boost',
        short: 'The gravity of Mars sped the spacecraft up by about 1,000 miles per hour.',
        body: 'On May 15, 2026, the gravity of Mars gave the spacecraft a boost of about 1,000 miles per hour and tilted its path around the Sun, all without using any propellant.',
        category: 'journey',
        sources: ['nasa-mars-flyby'],
      },
      'gravity-assist.rehearsal': {
        title: 'A dress rehearsal',
        short: 'At Mars the team tried out all three science instruments.',
        body: 'The flyby doubled as a rehearsal, with Mars standing in for the asteroid. The cameras, the magnetometer and the spectrometer were all switched on and worked as designed.',
        category: 'science',
        sources: ['nasa-mars-flyby'],
        component: 'imager',
      },
    },
    sources: {},
    strings: { go: 'Go' },
  },

  'laser-link': {
    id: 'laser-link',
    title: 'Laser Link',
    phase: 'Laser test · 2023–2025',
    tagline: 'Keep a laser beam locked on a moving Earth.',
    minutes: '2–3 min',
    tags: ['Reflexes'],
    briefing: {
      story:
        'The spacecraft carried an experiment that sent data to Earth by laser instead of radio. A laser beam is very narrow, so it had to be aimed with great care.',
      goal: 'Keep the beam on Earth long enough to send the whole message.',
      steps: [
        {
          title: 'Aim ahead',
          text: 'Light takes time to arrive. Point at where Earth will be.',
          details:
            'Light takes time to arrive. Point at where Earth will be. The longer explanation lives behind More.',
          art: 'lead',
        },
        {
          title: 'Hold steady',
          text: 'Small nudges keep the beam on target.',
          details:
            'Small nudges keep the beam on target. The longer explanation lives behind More.',
          art: 'steady',
        },
      ],
      controls: 'Tap the left or right side to nudge the beam.',
    },
    components: ['laser', 'antenna'],
    learningObjectives: ['Laser light can carry far more data than radio, but is harder to aim.'],
    objective: 'Send the message',
    scoreLabel: 'Data sent',
    medals: { bronze: 250, silver: 500, gold: 750 },
    outcomes: {
      success: {
        default: {
          title: 'Message received',
          text: 'The whole message reached Earth.',
        },
      },
      failure: {
        default: {
          title: 'Link lost',
          text: 'The beam drifted off Earth for too long.',
          tip: 'Nudge early and gently instead of late and hard.',
        },
      },
    },
    topics: {
      'laser-link.first-light': {
        title: 'First light',
        short: 'In November 2023 a laser sent test data across nearly 10 million miles.',
        body: 'On November 14, 2023, a laser carried test data across nearly 10 million miles, about 40 times farther than the Moon. The light took about 50 seconds to arrive.',
        category: 'technology',
        sources: ['nasa-dsoc'],
        component: 'laser',
      },
      'laser-link.cat-video': {
        title: 'A cat video from space',
        short: 'The first ultra-HD video from deep space starred a cat named Taters.',
        body: 'On December 11, 2023, the experiment streamed a 15-second video of a cat named Taters from 19 million miles away. It took 101 seconds to reach Earth.',
        category: 'technology',
        sources: ['nasa-dsoc'],
        component: 'laser',
      },
    },
    sources: {},
    strings: { nudgeLeft: 'Nudge left', nudgeRight: 'Nudge right' },
  },

  'orbit-ops': {
    id: 'orbit-ops',
    title: 'Orbit Ops',
    phase: 'Science orbits · 2029–2031',
    tagline: 'Plan the science orbits around asteroid Psyche.',
    minutes: '4–5 min',
    tags: ['Planning'],
    briefing: {
      story:
        'From August 2029 the spacecraft is planned to circle asteroid Psyche for at least 26 months. It will use four orbits, named A to D, at different heights above the surface.',
      goal: 'Give every instrument the orbit it needs before the mission time runs out.',
      steps: [
        {
          title: 'Pick an orbit',
          text: 'High orbits see the whole asteroid. Low orbits see detail.',
          details:
            'High orbits see the whole asteroid. Low orbits see detail. The longer explanation lives behind More.',
          art: 'orbits',
        },
        {
          title: 'Run the instruments',
          text: 'Each instrument works best at its own height.',
          details:
            'Each instrument works best at its own height. The longer explanation lives behind More.',
          art: 'instruments',
        },
        {
          title: 'Follow the light',
          text: 'Cameras only see ground that is in sunlight.',
          details:
            'Cameras only see ground that is in sunlight. The longer explanation lives behind More.',
          art: 'light',
        },
      ],
      controls: 'Tap an orbit to move there. Tap an instrument to switch it on.',
    },
    components: ['imager', 'spectrometer', 'magnetometer', 'antenna'],
    learningObjectives: ['Different measurements need different orbits.'],
    objective: 'Map the asteroid',
    scoreLabel: 'Science returned',
    medals: { bronze: 500, silver: 1000, gold: 1500 },
    outcomes: {
      success: {
        default: {
          title: 'Mission complete',
          text: 'Every instrument got the time it needed.',
        },
      },
      failure: {
        default: {
          title: 'Out of time',
          text: 'The mission ended before the map was finished.',
          tip: 'Start with the high orbit to see the whole asteroid first.',
        },
      },
    },
    topics: {
      'orbit-ops.order': {
        title: 'Down, then back up',
        short: 'The orbits are flown in the order A, B, D, C and B again.',
        body: 'The four orbits are named A to D from highest to lowest, but they are not flown in that order. The plan follows the sunlight on the asteroid: A, then B, then D, back up to C, and finally B again.',
        category: 'journey',
        sources: ['jpl-press-kit'],
      },
      'orbit-ops.low-orbit': {
        title: 'Flying low',
        short: 'Orbit D is only about 47 miles above the surface.',
        body: 'In Orbit D the spacecraft flies about 47 miles (75 km) above the surface. It has to be that low for the gamma-ray and neutron spectrometer to work well.',
        category: 'science',
        sources: ['jpl-press-kit'],
        component: 'spectrometer',
      },
    },
    sources: {},
    strings: { moveTo: 'Move to orbit {orbit}' },
  },
};

const ABOUT: AboutContent = {
  appTitle: 'Pocket Missions',
  appKicker: 'Psyche',
  appSubtitle: 'Four small missions to a metal-rich asteroid.',
  team: ['Team member one', 'Team member two', 'Team member three', 'Team member four'],
  credits: [{ role: 'Project sponsor', name: 'Psyche Student Collaborations' }],
  disclaimer:
    'This work was created in partial fulfillment of the Penn State Behrend Capstone Course “SWENG 480/481.” The work is a result of the Psyche Student Collaborations component of NASA’s Psyche Mission (https://psyche.ssl.berkeley.edu). “Psyche: A Journey to a Metal World” [Contract number NNM16AA09C] is part of the NASA Discovery Program mission to solar system targets. Trade names and trademarks of ASU and NASA are used in this work for identification only. Their usage does not constitute an official endorsement, either expressed or implied, by Arizona State University or National Aeronautics and Space Administration. The content is solely the responsibility of the authors and does not necessarily represent the official views of ASU or NASA.',
  artNote:
    'Nobody has seen asteroid Psyche up close yet. Every picture of it in this game is an artist’s concept.',
  licenses: [
    { name: 'Lucide icons', license: 'ISC', url: 'https://lucide.dev/license' },
    // A second entry, so that the list in the gallery shows more than one row.
    {
      name: 'Example typeface',
      license: 'SIL Open Font License 1.1',
      url: 'https://openfontlicense.org',
    },
  ],
  links: [
    {
      label: 'NASA: Psyche mission',
      url: 'https://science.nasa.gov/mission/psyche/',
    },
    { label: 'Psyche mission website', url: 'https://psyche.ssl.berkeley.edu' },
  ],
};

/** Titles, phases and taglines at the longest the content rules allow, to stress the layout. */
const LONG_TEXT: Record<GameId, Pick<GameContent, 'title' | 'phase' | 'tagline' | 'tags'>> = {
  'cruise-control': {
    title: 'Cruise Control: The Long Way Out',
    phase: 'Cruise to the asteroid belt · 2023–2029',
    tagline: 'Balance power, xenon and heat for six years of gentle thrust.',
    tags: ['Strategy', 'Resources'],
  },
  'gravity-assist': {
    title: 'Gravity Assist at the Red Planet',
    phase: 'Mars gravity assist · May 15, 2026',
    tagline: 'Thread the flyby past Mars and steal a little of its speed.',
    tags: ['Aiming', 'Timing'],
  },
  'laser-link': {
    title: 'Laser Link',
    phase: 'Deep Space Optical Communications · 2023–2025',
    tagline: 'Keep an invisible laser beam locked on a moving, distant Earth.',
    tags: ['Reflexes'],
  },
  'orbit-ops': {
    title: 'Orbit Operations',
    phase: 'Science orbits A to D · 2029–2031',
    tagline: 'Plan four orbits so every instrument gets the view it needs.',
    tags: ['Planning', 'Puzzle'],
  },
};

/** Options for createMockContent(). */
export interface MockContentOptions {
  /** Use the longest allowed titles, phases and taglines on the mission cards. */
  longText?: boolean;
}

/** Builds a complete content catalogue for the gallery. */
export function createMockContent(options: MockContentOptions = {}): AppContent {
  const games = {} as Record<GameId, GameContent>;
  const topics: Record<string, Topic> = { ...CORE_TOPICS };
  for (const id of Object.keys(GAMES) as GameId[]) {
    const game = GAMES[id];
    games[id] = options.longText ? { ...game, ...LONG_TEXT[id] } : game;
    Object.assign(topics, game.topics);
  }
  return {
    theme: { ui: UI_COLORS, world: WORLD_COLORS, fonts: FONTS, css: themeCssVariables() },
    about: ABOUT,
    games,
    components: COMPONENTS,
    topics,
    sources: SOURCES,
    ui: uiStrings,
  };
}
