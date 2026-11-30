/**
 * CONTENT / DATA LAYER - everything the player can read in GRAVITY ASSIST.
 *
 * The game: the player aims the flyby of Mars of May 15, 2026. There are five
 * passes (four rehearsals in a simulator, then the real one). Small early pushes
 * move the point where the spacecraft passes Mars, and passing behind the planet
 * adds speed without using propellant.
 *
 * How to edit: change the text between the quotes and nothing else. The limits
 * (lengths, reading level, sources, wording) are documented in
 * src/content/model.ts and checked by src/content/content.test.ts.
 *  - Topic ids start with "gravity-assist." and are the teaching moments that the
 *    game rules raise (TEACH_TOPICS in src/games/gravity-assist/logic/sim.ts). Do
 *    not rename one without changing the rules too.
 *  - The outcome reason id attempts-exhausted is reported by the game rules.
 *  - `medals` must stay equal to CONFIG.medals in
 *    src/games/gravity-assist/logic/config.ts (a test checks it).
 *  - `strings` holds every label of the game screen. Words in {braces} are filled
 *    in by the game ({number} becomes "2"); keep them when you reword a line. The
 *    keys that end in a stage id (first-pass, wrong-side, fuzzy-fix,
 *    thin-reserves, flight-day) belong to the five flybys, in play order.
 *  - The rehearsals in a simulator are part of the game, not a record of what the
 *    real team did: never present them as a mission fact.
 *  - `briefing.realityCheck` tells the player honestly what the game simplifies
 *    or invents. Update it whenever the rules of the game change.
 *  - A source id is looked up in this file's `sources` first and then in the
 *    shared list (src/content/psyche/sources.ts).
 */

import type { GameContent } from '@/content/model';

/** All text of Gravity Assist. */
export const gravityAssistContent = {
  id: 'gravity-assist',
  title: 'Gravity Assist',
  phase: 'Mars flyby · May 2026',
  tagline: 'Aim the Mars flyby and pick up speed for free.',
  minutes: '2 to 4 min',
  tags: ['Aiming'],

  briefing: {
    story:
      'On May 15, 2026, the Psyche spacecraft flew past Mars, 2,864 miles (4,609 km) above the surface. The gravity of Mars sped it up by about 1,000 miles per hour and tilted its path, using no propellant. Navigators had spent months lining up the pass.',
    goal: 'Four practice passes, then the real one. Catch the biggest boost.',
    steps: [
      {
        title: 'Nudge early',
        text: 'Far from Mars, a small nudge moves your path a long way.',
        details:
          'Hold a nudge to shift your path. Far from Mars, a small push moves the flyby point a long way.',
        art: 'nudge-early',
      },
      {
        title: 'Pass behind Mars',
        text: 'Steer into the gold band behind Mars for free speed.',
        details:
          'Steer each pass into the gold band on the side Mars is leaving behind. Its gravity then swings you along: free speed. The better you hit the band, the bigger the boost.',
        art: 'pass-behind',
      },
      {
        title: 'Watch the ribbon',
        text: 'Keep the whole blue ribbon clear of Mars.',
        details:
          'The blue ribbon shows how sure the navigators are. It narrows as you close in. Keep all of it clear of Mars.',
        art: 'ribbon',
      },
      {
        title: 'Hands off',
        text: 'Near Mars the engine locks and the swing-by plays out.',
        details:
          'Close to Mars the engine locks. Then the swing-by plays out and the boost is measured.',
        art: 'hands-off',
      },
    ],
    controls:
      'Touch: hold the left or right NUDGE button, or hold the left or right half of the screen. Keys: hold the Left or Right arrow, or A or D. Tap or press Enter to skip a flyby intro.',
    realityCheck:
      'The four rehearsals are made up, and the engine is about 2,200 times stronger than the real one, so that a correction takes seconds instead of days. Far from Mars, distances are drawn squeezed together, and the real team lined up its pass with a 12-hour firing almost three months ahead.',
  },

  components: ['hall-thrusters', 'xenon-tanks', 'antenna', 'imager'],

  learningObjectives: [
    'A gravity assist lets a spacecraft pick up speed from a moving planet without using propellant.',
    'Where the spacecraft passes the planet decides whether it speeds up or slows down.',
    'A small course correction made early can do the work of a much bigger one made late.',
  ],

  objective: 'Hit the gold band at Mars',
  scoreLabel: 'Score',
  medals: { bronze: 3000, silver: 3300, gold: 3500 },

  outcomes: {
    success: {
      default: {
        title: 'Flyby complete',
        text: 'Mars gave the boost it needed, as on May 15, 2026.',
        tip: 'Steer early, keep the ribbon in the gold band, save xenon.',
      },
    },
    failure: {
      default: {
        title: 'Flyby missed',
        text: 'The pass did not give the spacecraft the boost it needed.',
        tip: 'Correct early, while a small push still moves the flyby far.',
      },
      'attempts-exhausted': {
        title: 'Out of attempts',
        text: 'Three passes missed the gold band. The real navigators hit theirs.',
        tip: 'Nudge early, pass behind Mars, and keep the ribbon off the planet.',
      },
    },
  },

  topics: {
    'gravity-assist.what-is-it': {
      title: 'What is a gravity assist?',
      short: 'A close pass by a moving planet can change the speed and direction of a spacecraft.',
      body: 'In a gravity assist, a spacecraft flies close to a planet and lets the gravity of the planet bend its path. The planet is moving around the Sun, so the spacecraft can pick up some of that motion too. It is a bit like a ball bouncing off a moving train: the ball flies off faster and in a new direction.',
      category: 'journey',
      sources: ['jpl-press-kit-mission', 'nasa-basics-trajectories'],
    },
    'gravity-assist.pass-behind': {
      title: 'Why pass behind the planet?',
      short: 'Passing behind a moving planet adds speed, and passing in front takes speed away.',
      body: 'A planet is always moving along its orbit around the Sun. A spacecraft that passes behind the planet gets pulled along and ends up moving faster around the Sun. A pass in front does the opposite and slows the spacecraft down. The planet gives up a tiny bit of its own motion in the trade, far too little to measure.',
      category: 'journey',
      sources: ['nasa-basics-trajectories'],
    },
    'gravity-assist.early-nudges': {
      title: 'Small pushes, made early',
      short: 'The sooner navigators correct the path, the smaller the push they need.',
      body: 'A spacecraft slowly drifts off its planned path, so navigators correct it with small thruster firings. The sooner they correct, the smaller the push they need. To line up the Mars flyby, the team fired the thrusters for 12 hours on February 23, 2026. That was almost three months before the pass.',
      category: 'journey',
      component: 'hall-thrusters',
      sources: ['nasa-basics-navigation', 'nasa-blog-flyby-preview-2026'],
    },
    'gravity-assist.navigation': {
      title: 'A sharper fix as Mars gets closer',
      short: 'The closer the target, the better navigators know exactly where the spacecraft is.',
      body: 'Navigators never know the position of a spacecraft perfectly. They track its radio signal, and they can also photograph the target against the background stars. As the target gets closer, those pictures pin down the path more and more precisely. With a sharper fix, the last small corrections can be aimed more exactly.',
      category: 'journey',
      component: 'imager',
      sources: ['nasa-basics-navigation'],
    },
    'gravity-assist.hands-off': {
      title: 'Hands off at the flyby',
      short:
        'Close to the planet it is too late to steer, so the corrections are made long before.',
      body: 'Close to Mars, a gentle thruster no longer has time to move the flyby point. Around the real flyby the thrusters stayed mostly off anyway, because coasting makes precise navigation easier. The team had loaded the flight computer in advance with everything the spacecraft would do that month. During the pass, the navigators watched its radio signal to see how it went.',
      category: 'journey',
      component: 'antenna',
      sources: ['jpl-press-kit-mission', 'nasa-blog-flyby-preview-2026', 'nasa-mars-flyby-2026'],
    },
    'gravity-assist.too-close': {
      title: 'Close, but not too close',
      short: 'The real pass was 2,864 miles (4,609 km) above Mars: safe, yet close enough to help.',
      body: 'The closer a spacecraft passes, the harder the planet pulls and the more its path bends. But a pass that is too low is dangerous, and it can bend the path too far. The planners chose a safe distance above Mars that was still close enough for a useful boost. The real pass was 2,864 miles (4,609 km) above the surface.',
      category: 'journey',
      sources: ['jpl-press-kit-mission', 'nasa-mars-flyby-2026'],
    },
    'gravity-assist.real-numbers': {
      title: 'The real flyby in numbers',
      short:
        'May 15, 2026: a pass 2,864 miles (4,609 km) above Mars added about 1,000 miles per hour.',
      body: 'The spacecraft flew past Mars on May 15, 2026. At its closest it was 2,864 miles (4,609 km) above the surface. Mars added about 1,000 miles per hour (1,600 km per hour) to its speed and tilted its path around the Sun by about 1 degree. The team confirmed the result from the radio signals of the spacecraft.',
      category: 'journey',
      component: 'antenna',
      sources: ['nasa-mars-flyby-2026'],
    },
    'gravity-assist.rehearsal': {
      title: 'Rehearsing with Mars',
      short: 'The flyby doubled as a practice run, with Mars standing in for the asteroid.',
      body: 'The team used Mars as a stand-in for the asteroid. All three science instruments were switched on, and they worked as designed. The cameras took thousands of pictures. Coming in from the night side, they first saw Mars as a thin, bright crescent, and after the pass they saw it nearly full.',
      category: 'science',
      component: 'imager',
      sources: ['nasa-mars-flyby-2026', 'nasa-mars-flyby-data-2026'],
    },
    'gravity-assist.no-propellant': {
      title: 'Why no propellant was used',
      short: 'Gravity did the work: the boost at Mars used no onboard propellant.',
      body: 'Propellant is the gas that the thrusters push out to move the spacecraft, and there is only so much of it on board. At Mars, gravity did the work instead. The boost in speed and the tilt of the path used no onboard propellant. The thrusters stayed mostly off around the flyby, because coasting makes precise navigation easier.',
      category: 'journey',
      component: 'xenon-tanks',
      sources: ['nasa-mars-flyby-2026', 'nasa-blog-flyby-preview-2026', 'jpl-press-kit-mission'],
    },
  },

  sources: {
    'nasa-basics-trajectories': {
      title: 'Chapter 4: Trajectories',
      publisher: 'NASA Science, Basics of Spaceflight',
      url: 'https://science.nasa.gov/learn/basics-of-space-flight/chapter4-1/',
    },
  },

  strings: {
    // HUD meters
    'meter.xenon': 'Xenon',
    'meter.attempts': 'Attempts',
    'unit.percent': '%',

    // HUD objective, by situation ({number} is the flyby, {total} the number of flybys)
    'objective.ready': 'Flyby {number} of {total}: get ready',
    'objective.approach': 'Flyby {number} of {total}: hit the band',
    'objective.swingBy': 'Hands off: Mars takes over',
    'objective.passed': 'Flyby {number} passed',
    'objective.missed': 'Flyby {number} missed',

    // Control deck
    'control.nudge': 'Nudge',
    'control.nudgeLeft': 'Nudge left',
    'control.nudgeRight': 'Nudge right',
    'control.unavailable': '{label}, unavailable: {reason}',
    'reason.handsOff': 'too close to Mars to steer',
    'reason.noXenon': 'no xenon left for this flyby',
    'reason.between': 'the next approach is coming up',
    'reason.over': 'the mission is over',
    'power.label': 'Power',
    'power.value': '{percent}%',
    'power.locksIn': 'Lock in {seconds} s',
    'power.locked': 'Locked',
    'power.waiting': 'Ready',
    'forecast.label': 'Forecast',
    'forecast.stars': '{count} of 3 stars',
    'forecast.wrongSide': 'Wrong side',
    'forecast.tooLow': 'Too low',
    'forecast.impact': 'Hits Mars',
    'forecast.weak': 'Too wide',
    'forecast.ribbonRisk': 'Ribbon on Mars',

    // Numbers ({sign} is + or a minus sign)
    'format.mph': '{sign}{value} mph',
    'format.kmh': '{sign}{value} km/h',
    'format.km': '{value} km',
    'format.altitude': '{value} km up',
    'format.toMars': '{value} km to Mars',
    'format.plusMinus': '± {value} km',

    // Labels drawn in the scene
    'scene.handsOff': 'Hands off',
    'scene.marsMoves': 'Mars moves',
    'scene.speedGain': 'Speed gain',
    'scene.speedLoss': 'Speed loss',
    'scene.realPass': 'Real pass',
    'scene.xenonLow': 'Xenon {percent}%',
    'scene.xenonEmpty': 'No xenon',
    'scene.moved': 'Moved {value} km',

    // Flyby intro banner ({attempt} counts the tries at one flyby)
    'banner.flyby': 'Flyby {number} of {total}',
    'banner.try': 'Try {attempt}',
    'banner.continue': 'Tap to start',
    'stage.first-pass': 'First pass',
    'stage.wrong-side': 'Wrong side',
    'stage.fuzzy-fix': 'Fuzzy fix',
    'stage.thin-reserves': 'Thin reserves',
    'stage.flight-day': 'Flight day',
    'advice.first-pass': 'Hold a nudge to slide the flyby point into the gold band.',
    'advice.wrong-side': 'Aimed in front of Mars. Cross to the side behind it.',
    'advice.fuzzy-fix': 'Rough fix. Keep the blue ribbon clear of Mars.',
    'advice.thin-reserves': 'Little xenon. One early, careful nudge.',
    'advice.flight-day': 'May 15, 2026: hit the real pass, 4,609 km up.',
    'advice.retry.atmosphere': 'Too low last time. Keep the ribbon clear of Mars.',
    'advice.retry.wrong-side': 'In front last time. Cross behind Mars.',
    'advice.retry.too-wide': 'Too wide last time. Come closer.',
    'advice.retry.too-low': 'Too low last time. Aim a little wider.',

    // Result card after each flyby
    'result.passed': 'Flyby {number} passed',
    'result.missed': 'Flyby {number} missed',
    'result.speedGained': 'Speed gained',
    'result.best': 'best {value}',
    'result.closest': 'Closest pass',
    'result.xenonLeft': 'Xenon left',
    'result.attemptsLeft': 'Attempts left',
    'result.reason.atmosphere': 'Dipped into the atmosphere.',
    'result.reason.wrong-side': 'In front of Mars: slowed down.',
    'result.reason.too-wide': 'Too wide for a useful boost.',
    'result.reason.too-low': 'So low that Mars bent the path too far.',
    'result.real': 'Real flyby: about +1,000 mph at 4,609 km (2,864 mi).',
    'swing.speedGain': 'Speed gain',

    // Milestones, toasts and refusals
    'milestone.passed': 'Flyby {number}: {stars} of 3 stars',
    'toast.halfway': 'Halfway: a nudge now moves the point half as far.',
    'toast.xenonEmpty': 'Xenon for this flyby used up.',
    'toast.ribbonRisk': 'Ribbon on Mars: some paths hit the planet.',
    'reject.handsOff': 'Hands off: too close to steer.',
    'reject.noXenon': 'No xenon left for this flyby.',
    'reject.stageOver': 'Next approach coming up.',
    'reject.sessionOver': 'The mission is over.',

    // Outcome screen
    'stat.flybys': 'Flybys passed',
    'stat.flybysValue': '{passed} of {total}',
    'stat.stars': 'Stars',
    'stat.starsValue': '{stars} of {total}',
    'stat.realBoost': 'Your real flyby',
    'stat.realBoostValue': '{mph} at {altitude}',
    'stat.xenonSaved': 'Xenon saved',
    'stat.attemptsLeft': 'Attempts left',
    'stat.lastFlyby': 'Last flyby',

    // For screen readers
    'aria.approach':
      'Flyby {number} of {total}. The spacecraft flies up towards Mars. A blue line shows its predicted path, a soft blue ribbon how uncertain it is, and a gold band behind Mars the best place to pass.',
    'aria.swingBy': 'Hands off. The spacecraft swings around Mars.',
    'aria.result': 'Flyby {number} finished: {result}',
    'aria.forecast': 'Forecast: {rating}, {boost}, {altitude}.',
  },
} satisfies GameContent;
