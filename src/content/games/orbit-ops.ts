/**
 * CONTENT / DATA LAYER - everything the player can read in ORBIT OPS.
 *
 * The game: the player plans the 26 months of science at the asteroid in thirteen
 * two-month blocks. Each block they choose one of the four orbits (A, B, C, D).
 * Cameras need sunlight, each instrument has a best height, and at the end the
 * player weighs the clues and gives a verdict on what Psyche may be.
 *
 * IMPORTANT: nobody knows yet what the spacecraft will find. The clues and the
 * "truth" of a session are invented by the game. Never present a finding of the
 * game as a result of the real mission, and keep every statement about what
 * Psyche is as a possibility ("may be", "would be evidence").
 *
 * How to edit: change the text between the quotes and nothing else. The limits
 * (lengths, reading level, sources, wording) are documented in
 * src/content/model.ts and checked by src/content/content.test.ts.
 *  - Topic ids are "orbit-ops." plus the id of a teaching moment that the game
 *    rules raise (TeachTopic in src/games/orbit-ops/logic/sim.ts). Do not rename
 *    one without changing the rules too. "orbit-ops.instruments" is raised by the
 *    game view after the first block (no rule raises it).
 *  - Outcome reason ids (verdict-right, verdict-wrong, verdict-none, goals-unmet)
 *    are reported by the game rules in the same way.
 *  - `medals` must equal CONFIG.medals in src/games/orbit-ops/logic/config.ts
 *    (a test checks it).
 *  - `briefing.realityCheck` tells the player honestly what the game simplifies
 *    or invents. Update it whenever the rules of the game change.
 *  - In `strings`, words in {curly brackets} are filled in by the game (numbers,
 *    orbit letters, goal names). Keep them, and keep the key names.
 *  - The clue texts ("clue.*") are invented findings of the game, not results of
 *    the real mission: phrase what they mean as a possibility ("would fit").
 *  - A source id is looked up in this file's `sources` first and then in the
 *    shared list (src/content/psyche/sources.ts).
 */

import type { GameContent } from '@/content/model';

/** All text of Orbit Ops. */
export const orbitOpsContent = {
  id: 'orbit-ops',
  title: 'Orbit Ops',
  phase: 'Science orbits · 2029 to 2031',
  tagline: 'Plan the orbits and work out what Psyche may be.',
  minutes: '3 to 5 min',
  tags: ['Planning', 'Puzzle'],

  briefing: {
    story:
      'In August 2029 the spacecraft is due to begin its science at asteroid Psyche. For at least 26 months it will circle the asteroid at four heights. Each height suits other instruments, and the sunlight keeps changing. Nobody knows what it will find.',
    goal: 'Raise four science goals to 80%, then say what Psyche may be.',
    steps: [
      {
        title: 'Pick an orbit',
        text: 'Tap an orbit to see what it brings, then tap Fly.',
        details:
          'You plan 13 two-month blocks. Tap A, B, C or D to see what each orbit would bring this block, then tap Fly.',
        art: 'step-1',
      },
      {
        title: 'Follow the sunlight',
        text: 'Cameras can only map ground that is lit.',
        details:
          'Psyche spins on its side, so the lit part keeps changing. Cameras can only map ground that is lit.',
        art: 'step-2',
      },
      {
        title: 'Read the clues',
        text: 'Goals at 80% reveal clues. Pick the story they point to.',
        details:
          'Raise all four science goals to 80%: the mission must map 80% of the surface. Each goal that reaches 80% reveals a clue. At the end, pick the story that most clues point to.',
        art: 'step-3',
      },
    ],
    controls:
      'Tap an orbit (or press 1 to 4, or A to D) to see what it would bring, then tap Fly (or press Enter). For the verdict, tap a story (or press V, then 1 to 3) and confirm.',
    realityCheck:
      'The clues and the answer are made up for each game, because nobody knows yet what Psyche is: the real answer will come from the spacecraft after it arrives in 2029. The orbits are not drawn to scale, and the sunlight curve and the surprises are invented.',
  },

  components: ['imager', 'spectrometer', 'magnetometer', 'antenna'],

  learningObjectives: [
    'Different instruments work best at different heights above the asteroid.',
    'Cameras need sunlight, so the plan has to follow which parts of Psyche are lit.',
    'Scientists weigh several kinds of evidence before they decide what Psyche may be.',
  ],

  objective: 'Raise all four goals to 80%',
  scoreLabel: 'Score',
  medals: { bronze: 1500, silver: 1540, gold: 1600 },

  outcomes: {
    success: {
      default: {
        title: 'Science plan complete',
        text: 'Goals met. This answer is made up; the real one comes later.',
        tip: 'Finish the goals early and keep some xenon in reserve.',
      },
      'verdict-right': {
        title: 'Verdict fits the clues',
        text: 'You read the clues well. The real answer comes after 2029.',
        tip: 'Finish the goals early and keep some xenon in reserve.',
      },
      'verdict-wrong': {
        title: 'Goals met, verdict off',
        text: 'Most clues pointed to another story. The real answer comes after 2029.',
        tip: 'Before you decide, count the clues for each story.',
      },
      'verdict-none': {
        title: 'Goals met, no verdict',
        text: 'Time ran out before your verdict. The real answer comes after 2029.',
        tip: 'When the last block is done, pick the story most clues back.',
      },
    },
    failure: {
      default: {
        title: 'Goals not met',
        text: 'The 26 months ran out before every goal reached 80%.',
        tip: 'Map from orbit B when lit; fly low in D when dark.',
      },
      'goals-unmet': {
        title: 'Not enough science',
        text: 'Time ran out below 80%. The clues are too thin to judge.',
        tip: 'Map from orbit B when lit; fly low in D when dark.',
      },
    },
  },

  topics: {
    'orbit-ops.orbit-a': {
      title: 'Orbit A: the first look',
      short: 'Orbit A is the highest orbit, about 441 miles (709 km) above the surface.',
      body: 'Orbit A is the first and the highest orbit, about 441 miles (709 km) above the surface. It is planned to last about 56 days. From here the spacecraft gets to know the asteroid. It takes pictures and makes first maps while it measures the magnetic field and the gravity.',
      category: 'science',
      sources: ['jpl-press-kit-mission'],
    },
    'orbit-ops.orbit-b': {
      title: 'Orbit B: the mapping orbit',
      short: 'From orbit B, 188 miles (303 km) up, the cameras map the shape of the surface.',
      body: 'Orbit B is about 188 miles (303 km) above the surface. Its main job is to map the shape and the geology of at least 80% of the asteroid. It is flown in two parts, because sunlight covers less and less of the surface during the first part. The spacecraft comes back later, when more of the asteroid is lit again.',
      category: 'science',
      component: 'imager',
      sources: ['jpl-press-kit-mission'],
    },
    'orbit-ops.orbit-c': {
      title: 'Orbit C: gravity and magnetism',
      short: 'Orbit C, 118 miles (190 km) up, is for the key gravity and magnetic measurements.',
      body: 'Orbit C is about 118 miles (190 km) above the surface. In the real plan it comes after the low orbit D, on the way back up. Here the spacecraft measures the heights of the surface. It also makes the most important magnetic field and gravity measurements of the main mission.',
      category: 'science',
      component: 'magnetometer',
      sources: ['jpl-press-kit-mission'],
    },
    'orbit-ops.orbit-d': {
      title: 'Orbit D: down low',
      short: 'Orbit D is the lowest orbit, only about 47 miles (75 km) above the surface.',
      body: 'Orbit D is the lowest orbit, only about 47 miles (75 km) above the surface. This is where the spacecraft measures what the asteroid is made of. The gamma-ray and neutron spectrometer must be within about 60 miles (100 km) of the ground. Even then, it needs about 100 days to collect enough data.',
      category: 'science',
      component: 'spectrometer',
      sources: ['jpl-press-kit-mission', 'apl-spectrometer-2021'],
    },
    'orbit-ops.out-of-order': {
      title: 'Why the order is A, B, D, C, B',
      short: 'The orbits are flown out of order so the cameras get sunlight when they need it.',
      body: 'The orbits are named by height, but they are not flown from top to bottom. The plan is A, then B, down to D, back up to C, and B again. Sunlight covers less and less of the surface during the first visit to B. So the spacecraft does other work in D and C and returns to B when more of the surface is lit.',
      category: 'science',
      sources: ['jpl-press-kit-mission', 'nasa-blog-mission-plan-2023'],
    },
    'orbit-ops.sideways-spin': {
      title: 'A world that spins on its side',
      short: 'Psyche spins on its side, so the part of it that is lit by the Sun keeps changing.',
      body: 'Asteroid Psyche is tipped over, so it spins on its side. As it travels around the Sun, the part of its surface in sunlight changes. For long stretches one half is lit and the other half is dark. Cameras can only map ground that is lit, so the whole orbit plan follows the sunlight.',
      category: 'asteroid',
      component: 'imager',
      sources: ['nasa-blog-mission-plan-2023', 'jpl-press-kit-mission'],
    },
    'orbit-ops.instruments': {
      title: 'A job for each instrument',
      short:
        'Cameras map, one sensor reads elements, one hunts old magnetism, and radio measures gravity.',
      body: 'The cameras map the surface and its colors. The gamma-ray and neutron spectrometer finds out which chemical elements are there. The magnetometer searches for magnetism left from long ago. And tiny changes in the radio signal reveal the gravity of the asteroid, which hints at what lies inside.',
      category: 'science',
      sources: ['nasa-spacecraft'],
    },
    'orbit-ops.safety-gate': {
      title: 'Gravity first, then go low',
      short: "The team must know the asteroid's gravity before the spacecraft can safely fly low.",
      body: 'Psyche is lumpy, not round, so its pull changes from place to place. To fly close to it safely, the navigators need a good map of its gravity. The spacecraft starts that map from high up: tiny changes in its radio signal show how the asteroid pulls on it. That is why the low orbits come later.',
      category: 'science',
      component: 'antenna',
      sources: ['jpl-press-kit-science', 'nasa-spacecraft'],
    },
    'orbit-ops.electric-transfer': {
      title: 'Slow moves between orbits',
      short:
        'The spacecraft changes orbit with its gentle electric thrusters, so each move takes time.',
      body: 'The spacecraft uses its electric thrusters and its xenon to move from one orbit to the next. The push is gentle, so a move takes a while. The first step down, from orbit A to orbit B, is planned to take 17 days. The move to the lowest orbit, D, may take up to 98 days.',
      category: 'spacecraft',
      sources: ['jpl-press-kit-mission', 'jpl-press-kit-spacecraft'],
    },
    'orbit-ops.safe-mode': {
      title: 'Safe mode in orbit',
      short:
        'If something goes wrong, the spacecraft can pause its work and wait for help from Earth.',
      body: 'If something goes wrong, the spacecraft can put itself into safe mode. In this careful standby it does only its most basic tasks, points a small antenna at Earth and waits for instructions. The orbit plan has spare time built in for problems like this.',
      category: 'spacecraft',
      sources: ['jpl-press-kit-mission', 'jpl-press-kit-spacecraft'],
    },
    'orbit-ops.conjunction': {
      title: 'Out of touch behind the Sun',
      short: 'For several days at a time, the Sun can block the radio link with the spacecraft.',
      body: 'From time to time the Sun comes between Earth and the spacecraft. This is called solar conjunction. For several days the spacecraft cannot communicate reliably with mission controllers. It is programmed to carry on by itself until the link returns.',
      category: 'journey',
      component: 'antenna',
      sources: ['jpl-press-kit-mission'],
    },
    'orbit-ops.forecast-uncertainty': {
      title: 'Plans meet a new world',
      short: 'The orbit plan rests on estimates made from Earth, so the team expects to adjust it.',
      body: 'Nobody has visited Psyche before, so the orbit plan rests on estimates made from Earth. On the way in, the spacecraft will measure the spin, the shape and the gravity of the asteroid for itself. The team will then refine its plans. Even the planned dates are only approximate until the spacecraft gets there.',
      category: 'science',
      sources: ['jpl-press-kit-mission'],
    },
    'orbit-ops.discovery': {
      title: 'Science expects surprises',
      short: "The mission's lead scientist expects Psyche to surprise everyone.",
      body: "The clues gathered from Earth do not yet add up to one neat story. The mission's lead scientist has said the only sure thing is that Psyche will surprise us. Even before the first orbit, the cameras should start to show big craters and maybe mountain ranges. Surprises are welcome: they are how science learns something new.",
      category: 'science',
      sources: ['nasa-podcast-heavy-metal', 'nasa-science-of-psyche-2021'],
    },
    'orbit-ops.mapping-requirement': {
      title: 'Mapping 80% of a new world',
      short:
        'From orbit B the mission plans to map the shape and geology of at least 80% of the surface.',
      body: 'From orbit B, the mission plans to map the shape and the geology of at least 80% of the asteroid. Geology here means features such as craters, valleys and cliffs, and the story they tell. The pictures are also used to build 3D maps. Orbit B is split into two visits so that sunlight can reach more of the surface.',
      category: 'science',
      component: 'imager',
      sources: ['jpl-press-kit-mission', 'jpl-press-kit-science'],
    },
    'orbit-ops.light-elements': {
      title: 'Looking for light elements',
      short: "The mission will check whether Psyche's metal holds light elements such as sulfur.",
      body: "Earth's core is expected to hold some lighter elements mixed into its metal. One aim of the mission is to find out whether small metal bodies hold the same ones. Sulfur, potassium and silicon are examples. The gamma-ray and neutron spectrometer reads the chemical elements at the surface of the asteroid.",
      category: 'science',
      component: 'spectrometer',
      sources: ['nasa-science-goals', 'jpl-press-kit-science', 'nasa-spacecraft'],
    },
    'orbit-ops.density-puzzle': {
      title: 'The density puzzle',
      short: 'Newer density measurements suggest that Psyche is far from all metal.',
      body: 'Density tells how much material is packed into a space. Psyche has a high density. Yet newer density measurements cut the estimate of its metal from as much as 90% to between 30% and 60%. From orbit, tiny changes in the radio signal will reveal the mass of the asteroid and give clues about what it is like inside.',
      category: 'science',
      component: 'antenna',
      sources: ['nasa-science-of-psyche-2021', 'nasa-spacecraft'],
    },
    'orbit-ops.magnetic-test': {
      title: 'The magnetic field test',
      short: 'Leftover magnetism would be strong evidence that Psyche formed from a core.',
      body: 'Earth makes its magnetic field in its liquid metal core. A small, cold asteroid cannot make one today. But if Psyche was once part of a molten core, some magnetism may still be frozen into it. Finding that would be strong evidence that Psyche formed from the core of a planet-like body.',
      category: 'science',
      component: 'magnetometer',
      sources: ['nasa-spacecraft', 'jpl-press-kit-science'],
    },
    'orbit-ops.three-stories': {
      title: 'Three stories about Psyche',
      short: 'Part of a core, metal that never melted, or a mix that needs a new story?',
      body: 'There are three main stories. Psyche may be part of the metal core of a small early world that lost its rocky outside. It may be metal-rich material that never melted and never was part of a planet. Or it may be a jumbled mix of metal and rock that needs a new explanation, perhaps a kind of object never seen before.',
      category: 'asteroid',
      sources: [
        'nasa-science-goals',
        'nasa-podcast-heavy-metal',
        'jpl-press-kit',
        'nasa-science-of-psyche-2021',
      ],
    },
    'orbit-ops.mission-margin': {
      title: 'Spare time in the plan',
      short: 'The plan includes spare days in case something takes longer than expected.',
      body: 'The team knows that not everything will go to plan, so it builds in spare time, called margin. The orbit plan has buffers in case engineers need to fix a problem. There are also 67 extra days at the end of the main mission. They can be used for surprises or for more science.',
      category: 'journey',
      sources: ['jpl-press-kit-mission'],
    },
    'orbit-ops.weigh-the-evidence': {
      title: 'Weighing the evidence',
      short: 'No single measurement settles what Psyche is, so scientists compare all the clues.',
      body: 'One measurement is rarely proof. Leftover magnetism would be strong evidence for the core story, but the other clues matter too: what the surface is made of, what the gravity says about the inside, and what the maps show. Scientists compare them all before they decide. Even the clues gathered from Earth still disagree in places.',
      category: 'science',
      sources: ['nasa-spacecraft', 'nasa-mission-overview'],
    },
    'orbit-ops.stays-in-orbit': {
      title: 'After the mission',
      short: 'The spacecraft will not come home: it will stay in orbit around Psyche.',
      body: 'The main mission at the asteroid is planned to end around November 2031. The spacecraft will not land and will not come home. It will stay in orbit around Psyche, like a tiny moon.',
      category: 'journey',
      sources: ['mission-faq', 'jpl-press-kit-mission'],
    },
  },

  sources: {},

  strings: {
    // HUD
    'meter.xenon': 'Xenon',
    'objective.decide': 'Block {block} of {total} · pick an orbit',
    'objective.busy': 'Block {block} of {total} · orbit {orbit}',
    'objective.verdict': 'Weigh the clues · give a verdict',
    'objective.over': 'Mission complete',

    // Orbits and their jobs
    'orbit.km': '{km} km',
    'job.A': 'Survey',
    'job.B': 'Mapping',
    'job.C': 'Gravity',
    'job.D': 'Elements',
    'orbit.locked': 'Locked',
    'orbit.noXenon': 'No xenon',
    'orbit.group': 'Orbit for block {block}',
    'orbit.aria': 'Orbit {orbit}, {km} kilometres up, for {job}.',
    'orbit.ariaHere': 'The spacecraft is here.',
    'orbit.ariaLocked': 'Locked until gravity reaches {gate}%.',
    'orbit.ariaNoXenon': 'Not enough xenon to get there.',
    'orbit.ariaGains': 'This block: {gains}.',
    'orbit.ariaNoGain': 'This block: no new science.',

    // Goals
    'goal.maps': 'Maps',
    'goal.elements': 'Elements',
    'goal.gravity': 'Gravity',
    'goal.magnetism': 'Magnetism',
    'goal.value': '{value}%',
    'goal.gain': '+{gain}',
    'goals.label': 'Science goals',

    // Sunlight forecast
    'timeline.label': 'Sunlight forecast for the 13 blocks',
    'timeline.cell': 'Block {block}, {months}: {sun}% of the surface lit.',
    'timeline.conjunction': 'Solar conjunction: no gravity data.',
    'timeline.flown': 'Flown in orbit {orbit}.',
    'timeline.now': 'This block.',
    'month.1': 'Jan',
    'month.2': 'Feb',
    'month.3': 'Mar',
    'month.4': 'Apr',
    'month.5': 'May',
    'month.6': 'Jun',
    'month.7': 'Jul',
    'month.8': 'Aug',
    'month.9': 'Sep',
    'month.10': 'Oct',
    'month.11': 'Nov',
    'month.12': 'Dec',
    'months.sameYear': '{from}–{to} {year}',
    'months.twoYears': '{from} {fromYear}–{to} {toYear}',
    'chip.lit': '{sun}% lit',
    'chip.dark': 'Dark season · {sun}% lit',

    // The line above the Fly button
    'status.stay': 'Stay in {orbit} · no xenon, full science',
    'status.move': 'Move to {orbit} · {xenon} xenon · {time} in transit',
    'status.join': '{main} · {note}',
    'time.1': '25%',
    'time.2': '50%',
    'time.3': '75%',
    'status.dark': 'Only {sun}% lit · little to map',
    'status.conjunction': 'Sun blocks the radio · no gravity data',
    'status.xenonLow': '{left} xenon left after',
    'status.locked': '{orbit} locked · needs gravity {gate}% (now {gravity}%)',
    'status.noXenon': '{orbit} needs {cost} xenon · you have {xenon}',
    'status.busy': 'Flying block {block} in {orbit} · plan the next one',
    'status.lastBusy': 'Flying the last block in {orbit}',
    'status.timer': 'Staying in orbit {orbit} in {seconds} s.',
    'status.verdict': 'Pick the story most clues point to',
    'status.verdictShort': 'Some goals fell short of 80% · make your best guess',
    'status.verdictPicked': 'Your pick: {story}',
    'status.over': 'Science phase complete',

    // The Fly button
    'fly.go': 'Fly orbit {orbit}',
    'fly.busy': 'Flying block {block}',
    'fly.locked': 'Orbit {orbit} locked',
    'fly.noXenon': 'Not enough xenon',
    'fly.pick': 'Pick a story',
    'fly.verdict': 'Give verdict',
    'fly.done': 'Mission complete',
    'timer.seconds': '{seconds} s',

    // Verdict
    'verdict.prompt': 'What may Psyche be?',
    'verdict.core': 'Part of a core',
    'verdict.unmelted': 'Metal that never melted',
    'verdict.mixed': 'A mix that needs a new story',
    'story.core': 'Part of the metal core of a small early world.',
    'story.unmelted': 'Metal-rich material that never melted.',
    'story.mixed': 'A jumbled mix of metal and rock, a new kind of world.',
    'verdict.pointsMany': '{count} clues',
    'verdict.pointsOne': '1 clue',
    'verdict.pointsNone': 'No clues',
    'verdict.note': 'A game answer: nobody knows the real one yet.',
    'verdict.cluesTitle': 'Findings',
    'verdict.noClue': '{goal} · no clue (under 80%)',
    'clue.found': '{goal} clue',
    'clue.pointsTo': 'Points to {story}',
    'clue.more': 'Why?',
    'clue.close': 'Close',

    // The invented findings (one per goal and story)
    'clue.maps.layered-metal.title': 'Metal under a rocky skin',
    'clue.maps.layered-metal.text': 'Crater walls show metal below a thin layer of rock.',
    'clue.maps.uniform-plains.title': 'Plains without layers',
    'clue.maps.uniform-plains.text': 'Wide plains look the same everywhere, with no layers.',
    'clue.maps.patchwork.title': 'A patchwork surface',
    'clue.maps.patchwork.text': 'Metal-rich and rocky patches lie side by side.',
    'clue.elements.iron-meteorite.title': 'Iron with nickel',
    'clue.elements.iron-meteorite.text':
      'The metal holds iron and nickel, the mix that sinks into a core.',
    'clue.elements.unlike-core.title': 'Never sorted by melting',
    'clue.elements.unlike-core.text':
      'Metal and rock are mixed grain by grain, as if they never melted.',
    'clue.elements.varied.title': 'Changes from place to place',
    'clue.elements.varied.text': 'Some areas are rich in metal, others are mostly rock.',
    'clue.gravity.dense-centre.title': 'Heavy in the middle',
    'clue.gravity.dense-centre.text':
      'The mass is packed toward the centre, as a metal core would be.',
    'clue.gravity.even.title': 'Mass spread evenly',
    'clue.gravity.even.text': 'The mass is spread evenly, with no dense centre.',
    'clue.gravity.porous.title': 'Full of gaps',
    'clue.gravity.porous.text': 'The pull is weak for its size: the inside may hold empty space.',
    'clue.magnetism.strong.title': 'Strong leftover magnetism',
    'clue.magnetism.strong.text': 'Frozen magnetism would be strong evidence for a core.',
    'clue.magnetism.none.title': 'No leftover magnetism',
    'clue.magnetism.none.text':
      'No frozen magnetism. That fits unmelted metal, but proves nothing alone.',
    'clue.magnetism.weak-patchy.title': 'Weak, patchy magnetism',
    'clue.magnetism.weak-patchy.text':
      'Faint magnetism in scattered patches, as if pieces came from different places.',

    // The answer of this game, shown after the verdict
    'truth.title': 'Game answer',
    'truth.right': 'Your verdict fits',
    'truth.wrong': 'You said: {story}',
    'truth.none': 'No verdict given',
    'truth.real': 'The real answer comes after arrival in 2029.',

    // Notices
    'toast.unlockedOne': 'Orbit {orbit} is open now.',
    'toast.unlockedTwo': 'Orbits {first} and {second} are open now.',
    'toast.lightReturns': 'Light is back: time to map.',
    'toast.safeMode': 'Safe mode: science time lost.',
    'toast.conjunction': 'Solar conjunction: no gravity data.',
    'toast.haze': 'Deep shadows: less light to map.',
    'toast.clearView': 'Better light than forecast.',
    'toast.discovery': 'Striking feature: extra maps.',
    'toast.xenonEmpty': 'Xenon used up: staying in this orbit.',
    'toast.goalAtRisk': '{goal} can no longer reach 80%.',
    'toast.autoStay': 'Time ran out: staying in orbit {orbit}.',

    // Milestones
    'milestone.goal': '{goal} reached 80%: clue found',
    'milestone.all': 'All four goals reached',
    'milestone.complete': 'Every goal at 100%',
    'milestone.realPlan': 'Same order as the real mission',

    // Refused actions
    'reject.locked': 'Orbit {orbit} is locked until gravity reaches {gate}%.',
    'reject.noXenon': 'Not enough xenon for orbit {orbit}.',
    'reject.busy': 'Wait until this block is done.',
    'reject.pickStory': 'Pick a story first.',
    'reject.verdictPending': 'All blocks are done: give your verdict.',
    'reject.verdictNotOpen': 'The verdict comes after the last block.',
    'reject.over': 'The mission is over.',
    'reject.invalid': 'That choice is not possible.',

    // Outcome screen
    'stat.plan': 'Your order',
    'stat.real': 'Real mission',
    'stat.realValue': 'A, B, D, C, B',
    'stat.lowest': 'Lowest goal',
    'stat.lowestValue': '{goal} {value}%',
    'stat.clues': 'Clues found',
    'stat.cluesValue': '{count} of 4',
    'stat.xenon': 'Xenon left',
    'stat.xenonValue': '{left} of {tank}',
    'stat.answer': 'Answer in this game',

    // Labels on the scene
    'scene.safeMode': 'Safe mode',
    'scene.conjunction': 'No radio link',

    // Screen readers and hints
    'aria.scene':
      "Asteroid Psyche (artist's concept) with four orbit rings, not to scale. The spacecraft is in orbit {orbit}. {sun}% of the surface is lit.",
    'aria.sceneBusy': 'Flying block {block} in orbit {orbit}.',
    'aria.sceneVerdict': 'All blocks are done.',
    'announce.block': 'Block {block} done: {gains}.',
    'announce.gain': '{goal} +{gain}',
    'announce.none': 'no new science',
    'hint.first': 'Tap an orbit to preview it, then Fly',
    'deck.label': 'Mission planner',
    'list.join': '{list}, {item}',
  },
} satisfies GameContent;
