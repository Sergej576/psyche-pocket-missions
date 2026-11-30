/**
 * CONTENT / DATA LAYER - everything the player can read in CRUISE CONTROL.
 *
 * The game: on the long cruise to the asteroid, the player shares the fading solar
 * power between the engine, the heaters, the instruments and the radio, watches
 * the xenon tank, checks in with Earth and reacts to real events of the flight.
 *
 * How to edit: change the text between the quotes and nothing else. The limits
 * (lengths, reading level, sources, wording) are documented in
 * src/content/model.ts and checked by src/content/content.test.ts.
 *  - Topic ids start with "cruise-control." and are the teaching moments that the
 *    game rules raise (TEACH_TOPICS in src/games/cruise-control/logic/sim.ts). Do
 *    not rename one without changing the rules too.
 *  - Outcome reason ids (low-reserve, xenon-empty, frozen, late) are reported by
 *    the game rules in the same way.
 *  - `medals` must stay equal to CONFIG.medals in
 *    src/games/cruise-control/logic/config.ts (a test of the game checks this).
 *  - Where the game invents something (for example what a solar storm does to the
 *    spacecraft), the text says so. Keep it that way.
 *  - `briefing.realityCheck` tells the player honestly what the game simplifies
 *    or invents. Update it whenever the rules of the game change.
 *  - A source id is looked up in this file's `sources` first and then in the
 *    shared list (src/content/psyche/sources.ts).
 *  - `strings` holds every label, hint and notice the game screen shows. Words in
 *    {curly brackets} are filled in by the game (numbers, dates, names): keep them.
 *    "months" holds the twelve short month names, separated by spaces.
 */

import type { GameContent } from '@/content/model';

/** All text of Cruise Control. */
export const cruiseControlContent = {
  id: 'cruise-control',
  title: 'Cruise Control',
  phase: 'The long cruise · 2023 to 2029',
  tagline: 'Share out sunlight and xenon on the way to the asteroid.',
  minutes: '3 to 4 min',
  tags: ['Strategy'],

  briefing: {
    story:
      'The trip to asteroid Psyche takes nearly six years. The spacecraft runs on sunlight, and sunlight fades as it flies farther from the Sun. Its thruster sips xenon gas all the way. Mission controllers have to make both last until arrival in 2029.',
    goal: 'Reach Psyche by July 2029, powered and warm, with xenon to spare.',
    steps: [
      {
        title: 'Fit the power',
        text: 'Keep every load inside your box of sunlight.',
        details:
          'The yellow box is your sunlight. Keep the loads inside it or the battery drains. The box shrinks as you fly.',
        art: 'step-1',
      },
      {
        title: 'Push, then coast',
        text: 'Push hard early, then ease off once you are on time.',
        details:
          'More engine means more speed but uses more xenon. Push hard early, then ease off once you are on time.',
        art: 'step-2',
      },
      {
        title: 'Check in with Earth',
        text: 'Check in every few months, with science switched on.',
        details:
          'Check in every few months to renew the navigation fix and send science home. Switch science on for each chance. Staying in touch with Earth is part of your goal.',
        art: 'step-3',
      },
      {
        title: 'Handle surprises',
        text: 'Watch the timeline for blackouts, storms and pressure drops.',
        details:
          'Watch the timeline for blackouts and storms. If the xenon pressure drops, switch to the backup line.',
        art: 'step-4',
      },
    ],
    controls:
      'Touch: tap minus and plus to set the engine, then tap Heaters, Science and Check in; tap a part of the spacecraft to see what it is doing. Keys: Up and Down arrows set the engine, H heaters, S science, C check in, B backup line.',
    realityCheck:
      'The real cruise takes nearly six years and runs on commands planned weeks ahead, while this game squeezes it into minutes and lets you decide on the spot. Most power numbers, the storms, some event dates and the map are simplified or made up.',
  },

  components: ['solar-arrays', 'hall-thrusters', 'xenon-tanks', 'antenna', 'bus'],

  learningObjectives: [
    'Sunlight gets weaker with distance, so a solar-powered spacecraft has less and less power to share.',
    'An electric thruster pushes very gently, but for so long that the speed adds up.',
    'Backup parts and regular check-ins keep a spacecraft safe when Earth is far away.',
  ],

  objective: 'Reach asteroid Psyche on time',
  scoreLabel: 'Score',
  // Must equal CONFIG.medals of the game rules.
  medals: { bronze: 2120, silver: 2580, gold: 2780 },

  outcomes: {
    success: {
      default: {
        title: 'Arrived at Psyche',
        text: 'Sunlight and xenon lasted the whole way. Science can begin.',
        tip: 'Arrive on time, catch science, send data home, save xenon.',
      },
      'low-reserve': {
        title: 'Arrived, nearly empty',
        text: 'You arrived with little xenon left for the science orbits.',
        tip: 'Ease off the engine once the timeline shows you are on time.',
      },
    },
    failure: {
      default: {
        title: 'Cruise cut short',
        text: 'The spacecraft could not finish the trip this time.',
        tip: 'Fit loads to the sunlight, keep heaters on, watch the xenon.',
      },
      'xenon-empty': {
        title: 'Out of xenon',
        text: 'The tank ran dry. Without xenon, the thruster has nothing to push.',
        tip: 'Ease off once on time, and check in often to save xenon.',
      },
      frozen: {
        title: 'Too cold to work',
        text: 'The heaters lacked power, and the electronics got too cold.',
        tip: 'Far from the Sun, turn the heaters up before warmth runs low.',
      },
      late: {
        title: 'Too late for Psyche',
        text: 'The spacecraft fell too far behind to meet the asteroid.',
        tip: 'Run the engine as hard as sunlight allows, and check in often.',
      },
    },
  },

  topics: {
    'cruise-control.thrust': {
      title: 'How the thruster pushes',
      short:
        'The thruster shoots out charged xenon atoms and pushes as hard as an AA battery weighs.',
      body: 'Hall thrusters use electric and magnetic fields to shoot out charged atoms of xenon gas. The stream glows blue. The push is tiny: about the weight of one AA battery resting in your hand. The spacecraft has four thrusters and fires one at a time.',
      category: 'technology',
      component: 'hall-thrusters',
      sources: ['nasa-spacecraft', 'nasa-blog-pedal-2026', 'jpl-press-kit-spacecraft'],
    },
    'cruise-control.laser-comm': {
      title: 'First light for the laser',
      short:
        'On November 14, 2023, a laser link reached Earth from nearly 10 million miles (16 million km) away.',
      body: 'On November 14, 2023, the laser experiment on board traded test data with Earth for the first time. The spacecraft was nearly 10 million miles (16 million km) away, about 40 times farther than the Moon. Engineers call a first success like this first light. It was the farthest laser link ever made at that time.',
      category: 'technology',
      component: 'laser',
      sources: ['nasa-dsoc-first-light-2023'],
    },
    'cruise-control.first-light': {
      title: 'The cameras open their eyes',
      short: 'On December 4, 2023, the two cameras took their first pictures: 68 images of stars.',
      body: 'On December 4, 2023, the two cameras took their first pictures. They captured 68 images of stars in the constellation Pisces. The spacecraft was already 16 million miles (26 million km) from Earth. Testing the cameras early leaves years to fine-tune them before the asteroid comes into view.',
      category: 'spacecraft',
      component: 'imager',
      sources: ['nasa-first-images-2023'],
    },
    'cruise-control.check-in': {
      title: 'Checking in with Earth',
      short: 'About once a week the spacecraft pauses its thruster to check in with Earth.',
      body: "During the cruise, the spacecraft pauses its thruster about once a week to check in with mission controllers. The signals travel through NASA's Deep Space Network: giant radio dishes in California, Spain and Australia. The three sites are spread around the globe, so one of them can always reach a distant spacecraft as Earth turns.",
      category: 'journey',
      component: 'antenna',
      sources: ['nasa-blog-pedal-2026', 'nasa-dsn', 'jpl-press-kit-spacecraft'],
    },
    'cruise-control.space-weather': {
      title: 'A surprise from the Sun',
      short: 'Soon after it was switched on, the magnetometer caught an eruption from the Sun.',
      body: 'The Sun sometimes throws out huge clouds of magnetized gas. Scientists call such an eruption a coronal mass ejection. Soon after it was switched on in late October 2023, the magnetometer caught one, and it has recorded several more since. The catches show that the instrument can sense very small magnetic fields.',
      category: 'science',
      component: 'magnetometer',
      sources: ['nasa-first-images-2023', 'nasa-mars-flyby-data-2026'],
    },
    'cruise-control.full-cruise': {
      title: 'Full cruise mode',
      short: 'In spring 2024 the spacecraft began firing its thrusters almost non-stop.',
      body: 'The first 100 days after launch were a checkout of every system on board. In spring 2024 the spacecraft moved into what planners call full cruise mode, with its thrusters firing almost non-stop. By late May 2024 it was more than 190 million miles (300 million km) from Earth. It was moving at about 84,000 miles per hour (135,000 km per hour) relative to Earth.',
      category: 'journey',
      component: 'hall-thrusters',
      sources: ['nasa-thrusters-2024'],
    },
    'cruise-control.conjunction': {
      title: 'When the Sun gets in the way',
      short:
        'When the Sun sits between Earth and the spacecraft, radio contact drops out for days.',
      body: 'Sometimes the spacecraft passes behind the Sun as seen from Earth. This is called solar conjunction. For several days the Sun blocks the view, and the spacecraft cannot communicate reliably with mission controllers. It is programmed to carry on by itself until the link returns.',
      category: 'journey',
      component: 'antenna',
      sources: ['jpl-press-kit-mission'],
    },
    'cruise-control.sunlight': {
      title: 'Sunlight fades with distance',
      short: 'The arrays can make 21 kilowatts near Earth, but only 2.3 to 3.4 at the asteroid.',
      body: 'The spacecraft runs on sunlight, and sunlight gets weaker with distance from the Sun. Near Earth the solar arrays can make 21 kilowatts of electricity. In orbit around the asteroid they will make only about 2.3 to 3.4 kilowatts. At the low end, that is a little more than a hair dryer needs.',
      category: 'spacecraft',
      component: 'solar-arrays',
      sources: ['nasa-spacecraft', 'jpl-press-kit-spacecraft'],
    },
    'cruise-control.pressure-anomaly': {
      title: 'A drop in xenon pressure',
      short:
        'On April 1, 2025, the xenon pressure dropped and the spacecraft shut its thrusters off.',
      body: 'On April 1, 2025, the spacecraft noticed a drop in pressure in the line that feeds xenon to its thrusters. The pressure fell from 36 to about 26 pounds per square inch. As designed, the spacecraft switched its thrusters off by itself. The flight plan had room for a pause: thrusting could wait until at least mid-June before the path to the asteroid suffered.',
      category: 'spacecraft',
      component: 'xenon-tanks',
      sources: ['nasa-blog-propulsion-2025'],
    },
    'cruise-control.backup-line': {
      title: 'A backup line saves the day',
      short:
        'In 2025 a faulty valve held back the xenon, and a backup line got the thrusters going again.',
      body: 'Engineers concluded that a part inside a valve was blocking the flow of xenon. The spacecraft has two identical xenon lines, so the team switched to the backup line. Full thrusting resumed on June 16, 2025, and the mission stayed on schedule. The team plans to leave the valve of the backup line open from now on.',
      category: 'spacecraft',
      component: 'xenon-tanks',
      sources: ['nasa-blog-backup-line-2025', 'nasa-blog-resumes-2025'],
    },
    'cruise-control.earth-moon': {
      title: 'A look back at home',
      short: 'In July 2025 the cameras photographed Earth and the Moon as two tiny dots.',
      body: 'In July 2025 the spacecraft looked back and photographed Earth and the Moon. From about 180 million miles (290 million km) away, they showed up as two dots among the stars. The pictures were a test of the cameras. Earth and the Moon shine with reflected sunlight, just as asteroid Psyche does.',
      category: 'spacecraft',
      component: 'imager',
      sources: ['nasa-earth-moon-2025'],
    },
    'cruise-control.comet': {
      title: 'A comet from outside our solar system',
      short:
        'In September 2025 the cameras tracked 3I/ATLAS, a comet from outside our solar system.',
      body: "In September 2025 the cameras followed comet 3I/ATLAS for eight hours. This comet comes from outside our solar system and is only passing through. It was about 33 million miles (53 million km) from the spacecraft. The pictures helped astronomers work out the comet's path.",
      category: 'science',
      component: 'imager',
      sources: ['nasa-blog-comet-2025'],
    },
    'cruise-control.keeping-warm': {
      title: 'Keeping warm far from the Sun',
      short: 'Blankets, heaters and radiator covers keep the spacecraft at a safe temperature.',
      body: 'Far from the Sun, space is cold and dark. The spacecraft keeps a safe temperature with blankets, heaters and about 300 temperature sensors. It also has covers over its radiators that open and close like window blinds. They let heat out when the spacecraft is warm and hold it in when it is cold.',
      category: 'spacecraft',
      component: 'bus',
      sources: ['jpl-press-kit-spacecraft'],
    },
    'cruise-control.xenon': {
      title: 'Xenon, the gas in the tanks',
      short: 'The spacecraft left Earth with 2,392 pounds (1,085 kg) of xenon gas in seven tanks.',
      body: 'Xenon is a gas found in tiny amounts in the air we breathe. The spacecraft launched with 2,392 pounds (1,085 kg) of it in seven tanks. The thrusters do not burn xenon: they give its atoms an electric charge and push them out. By October 2026, three years into the flight, about one third of it had been used.',
      category: 'spacecraft',
      component: 'xenon-tanks',
      sources: ['jpl-press-kit-spacecraft', 'nasa-blog-pedal-2026'],
    },
    'cruise-control.flyby-approach': {
      title: 'Lining up for Mars',
      short: 'On February 23, 2026, a 12-hour thruster firing lined the spacecraft up for Mars.',
      body: 'To get a boost from Mars, the spacecraft had to pass the planet at just the right place. On February 23, 2026, the team fired the thrusters for 12 hours to refine the approach. Around the flyby the thrusters stayed mostly off, because coasting makes precise navigation easier. In early May 2026 the cameras saw Mars as a thin, bright crescent.',
      category: 'journey',
      component: 'hall-thrusters',
      sources: ['nasa-blog-flyby-preview-2026', 'jpl-press-kit-mission'],
    },
    'cruise-control.gravity-assist': {
      title: 'A free boost from Mars',
      short:
        'On May 15, 2026, the gravity of Mars sped the spacecraft up by about 1,000 miles per hour.',
      body: 'On May 15, 2026, the spacecraft flew past Mars, 2,864 miles (4,609 km) above the surface. The gravity of Mars sped it up by about 1,000 miles per hour (1,600 km per hour) and tilted its path by about 1 degree. No propellant was used. The flyby was planned to save xenon by letting the planet do some of the work.',
      category: 'journey',
      sources: ['nasa-mars-flyby-2026', 'nasa-blog-pedal-2026'],
    },
    'cruise-control.mars-rehearsal': {
      title: 'Practice run at Mars',
      short: 'During the Mars flyby, all three science instruments were switched on and tested.',
      body: 'The Mars flyby in May 2026 was also a practice run, with Mars standing in for the asteroid. The cameras took thousands of pictures. The magnetometer sensed the place where particles streaming from the Sun slam into the magnetic field of Mars. The neutron sensor picked up neutrons from the planet, and all the instruments worked as designed.',
      category: 'science',
      sources: ['nasa-mars-flyby-data-2026', 'nasa-mars-flyby-2026'],
    },
    'cruise-control.small-pushes': {
      title: 'Small pushes add up',
      short: 'A tiny push that lasts for months builds up to more than 100,000 miles per hour.',
      body: 'The push of the thruster is tiny, about the weight of one AA battery, but it can go on for months. Space has no air to slow the spacecraft down, so the speed keeps building. At its fastest, the spacecraft travels more than 100,000 miles per hour (160,900 km per hour) as seen from Earth. And it uses far less propellant than an ordinary rocket engine would.',
      category: 'technology',
      component: 'hall-thrusters',
      sources: ['nasa-blog-pedal-2026', 'jpl-press-kit-spacecraft', 'jpl-press-kit'],
    },
    'cruise-control.instrument-checks': {
      title: 'Check-ups for the instruments',
      short: 'About every six months the team switches the science instruments on and tests them.',
      body: 'The science instruments are built for the asteroid, but the team does not leave them alone until then. About every six months it tests them. The cameras practice on targets that shine with reflected sunlight, as the asteroid does, such as Jupiter, Mars, Earth and the Moon. Comparing the tests shows whether anything has changed.',
      category: 'spacecraft',
      component: 'imager',
      sources: ['nasa-earth-moon-2025'],
    },
    'cruise-control.solar-storm': {
      title: 'Storms from the Sun',
      short:
        'Clouds of charged particles from the Sun have washed over the spacecraft several times.',
      body: 'The Sun sometimes hurls out huge clouds of charged particles. Several of them have washed over the spacecraft on its way, and its instruments recorded them. In this game, a storm is also a danger to a spacecraft that is low on power. That part is made up for the game, to make you plan ahead.',
      category: 'science',
      component: 'magnetometer',
      sources: ['nasa-thrusters-2024', 'nasa-mars-flyby-data-2026'],
    },
    'cruise-control.throttle-down': {
      title: 'Less sunlight, less thrust',
      short: 'As the solar power drops, the thruster has to be turned down to about half power.',
      body: 'The thruster runs on electricity from the solar arrays. Close to the Sun there is enough power to run it at full strength. Farther out the arrays make less power, so engineers slowly turn the thruster down, to about half power. On September 28, 2026, the spacecraft began thrusting nearly all the time, pausing about once a week.',
      category: 'technology',
      component: 'hall-thrusters',
      sources: ['nasa-blog-pedal-2026'],
    },
    'cruise-control.battery': {
      title: 'A battery for the gaps',
      short: 'A rechargeable battery helps out when the solar arrays cannot supply enough power.',
      body: 'The spacecraft carries a rechargeable battery. It supplies power when the solar arrays are not in sunlight. It also helps when the spacecraft needs more power than the arrays can give at that moment. The arrays charge it up again afterwards.',
      category: 'spacecraft',
      component: 'bus',
      sources: ['jpl-press-kit-spacecraft', 'nasa-blog-pedal-2026'],
    },
    'cruise-control.safe-mode': {
      title: 'Safe mode: stop and wait',
      short:
        'In safe mode the spacecraft does only the basics and waits for instructions from Earth.',
      body: 'Safe mode is a careful standby. The spacecraft does only its most basic tasks, points a small antenna at Earth and waits for instructions. It is not always an emergency. The spacecraft put itself into a planned safe mode soon after launch, while it waited to hear from Earth.',
      category: 'spacecraft',
      component: 'bus',
      sources: ['jpl-press-kit-mission', 'jpl-press-kit-spacecraft'],
    },
    'cruise-control.course-correction': {
      title: 'Staying on course',
      short:
        'Navigators track the spacecraft by radio and correct its path with small thruster firings.',
      body: 'A spacecraft slowly drifts off its planned path. Navigators on Earth track its radio signal to work out where it really is. Then they command a small thruster firing to steer it back, called a trajectory correction maneuver. The team made one on February 23, 2026, to line up the flyby of Mars.',
      category: 'journey',
      component: 'antenna',
      sources: ['nasa-basics-navigation', 'nasa-blog-flyby-preview-2026'],
    },
    'cruise-control.approach': {
      title: 'First sight of the asteroid',
      short:
        'In the first navigation pictures, the asteroid will be a speck only a few pixels wide.',
      body: 'The slow, careful approach to the asteroid is expected to begin in May 2029. In the first navigation pictures, Psyche should be a speck of light only a few pixels wide. By late July 2029, when its gravity is due to capture the spacecraft, it should be about 500 pixels across. Those will be the first close-up pictures of this world.',
      category: 'journey',
      component: 'imager',
      sources: ['jpl-press-kit-mission'],
    },
    'cruise-control.arrival': {
      title: 'Arriving at the asteroid',
      short: 'The gravity of the asteroid is expected to capture the spacecraft in late July 2029.',
      body: 'The gravity of the asteroid is expected to capture the spacecraft in late July 2029. Over the following 20 days the spacecraft will move into the first of its four science orbits. The main science mission starts in August 2029 and is planned to last at least 26 months.',
      category: 'journey',
      sources: ['jpl-press-kit-mission'],
    },
  },

  sources: {
    'nasa-thrusters-2024': {
      title: "NASA's Psyche Fires Up Its Sci-Fi-Worthy Thrusters",
      publisher: 'NASA/JPL, May 22, 2024',
      url: 'https://www.nasa.gov/missions/psyche-mission/nasas-psyche-fires-up-its-sci-fi-worthy-thrusters/',
    },
    'nasa-blog-propulsion-2025': {
      title: "NASA's Psyche Mission Looking Into Propulsion System",
      publisher: 'NASA Psyche blog, April 29, 2025',
      url: 'https://science.nasa.gov/blogs/psyche/2025/04/29/nasas-psyche-mission-looking-into-propulsion-system/',
    },
    'nasa-blog-backup-line-2025': {
      title: "NASA's Psyche Spacecraft Using Backup Fuel Line",
      publisher: 'NASA Psyche blog, May 28, 2025',
      url: 'https://science.nasa.gov/blogs/psyche/2025/05/28/nasas-psyche-spacecraft-using-backup-fuel-line/',
    },
    'nasa-blog-resumes-2025': {
      title: "NASA's Psyche Spacecraft Resumes Full-Time Propulsion",
      publisher: 'NASA Psyche blog, June 20, 2025',
      url: 'https://science.nasa.gov/blogs/psyche/2025/06/20/nasas-psyche-spacecraft-resumes-full-time-propulsion/',
    },
    'nasa-earth-moon-2025': {
      title: "NASA's Psyche Captures Images of Earth, Moon",
      publisher: 'NASA/JPL, August 19, 2025',
      url: 'https://www.nasa.gov/missions/psyche-mission/nasas-psyche-captures-images-of-earth-moon/',
    },
    'nasa-blog-comet-2025': {
      title: "NASA's Psyche Mission Tracks Interstellar Comet 3I/ATLAS",
      publisher: 'NASA Psyche blog, December 3, 2025',
      url: 'https://science.nasa.gov/blogs/psyche/2025/12/03/nasas-psyche-mission-tracks-interstellar-comet-3i-atlas/',
    },
  },

  strings: {
    // Short month names for dates such as "Mar 2025", separated by spaces.
    months: 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec',
    date: '{month} {year}',

    // HUD meters
    'meter.battery': 'Battery',
    'meter.xenon': 'Xenon',
    'meter.warmth': 'Warmth',
    'meter.nav': 'Nav fix',
    'unit.percent': '%',
    'unit.kg': 'kg',
    'unit.kw': 'kW',

    // HUD objective, by situation
    'objective.start': 'Tap + to start the engine',
    'objective.cruise1': 'On to Mars',
    'objective.anomaly': 'Switch to backup line',
    'objective.flybyAnnounced': 'Check in before Mars',
    'objective.flyby': 'Coast past Mars',
    'objective.cruise2': 'On to Psyche',
    'objective.coast': 'Ease off: save xenon',
    'objective.safe': 'Safe mode: wait',
    'objective.approach': 'Psyche ahead',

    // Power budget panel
    'power.group': 'Power budget',
    'power.sunlight': 'Sunlight',
    'power.using': 'Using',
    'power.charging': 'Charging',
    'power.full': 'Battery full',
    'power.draining': 'Battery draining',
    'power.safe': 'Safe mode',
    'power.summary': 'Sunlight {sun} kW, using {use} kW. {state}.',

    // Systems and their controls
    'engine.title': 'Engine',
    'engine.down': 'Engine down',
    'engine.up': 'Engine up',
    'engine.level': 'Level {level} · {kw} kW',
    'engine.off': 'Off',
    'engine.paused': 'Paused',
    'engine.lock.safe-mode': 'Safe mode',
    'engine.lock.anomaly': 'Low pressure',
    'engine.lock.flyby': 'Mars flyby',
    'engine.announce': 'Engine: {state}',
    'engine.fits': 'Sunlight powers up to level {level}.',
    'engine.fitsNone': 'Sunlight cannot power the engine right now.',
    'backup.label': 'Backup line',
    'backup.hint': 'Xenon pressure low',
    'heaters.title': 'Heaters',
    'heaters.level0': 'Off',
    'heaters.level1': 'Low',
    'heaters.level2': 'High',
    'science.title': 'Science',
    'science.on': 'On',
    'science.off': 'Off',
    'checkin.title': 'Check in',
    'checkin.fix': 'Fix {fix}%',
    'checkin.sending': 'Sending',
    'checkin.noRadio': 'No radio',
    'checkin.safe': 'Safe mode',
    'state.draw': '· {kw} kW',

    // Timeline header
    'eta.label': 'Arrival',
    'eta.onTime': 'On track',
    'eta.late': 'Late · {date}',
    'eta.tooLate': 'Too slow',
    'eta.coast': 'Can coast',
    'eta.arrived': 'Arrived · {date}',

    // Map labels
    'map.earth': 'Earth',
    'map.mars': 'Mars',
    'map.psyche': 'Psyche',

    // Status notes over the scene
    'note.science': '{name} · {percent}%',
    'note.captured': '{name} · caught',
    'note.anomaly': 'Xenon pressure low',
    'note.safe': 'Safe mode',
    'note.flyby': 'Mars flyby · coasting',
    'note.blackout': 'No radio until {date}',
    'note.storm': 'Storm {date} · battery 50%+',
    'note.checkin': 'Checking in',

    // Science chances
    'chance.laser-comm': 'Laser link test',
    'chance.first-light': 'First pictures',
    'chance.solar-eruption': 'Solar eruption',
    'chance.earth-moon': 'Earth and Moon',
    'chance.comet': 'Comet 3I/ATLAS',
    'chance.mars': 'Mars rehearsal',
    'chance.asteroid-speck': 'First look at Psyche',
    'chance.routine-check': 'Instrument check',

    // Parts of the spacecraft, when tapped
    'part.solar-arrays': 'Solar arrays · {kw} kW',
    'part.hall-thrusters': 'Thruster · {state}',
    'part.xenon-tanks': 'Xenon tanks · {kg} kg',
    'part.antenna': 'Dish antenna · fix {fix}%',
    'part.bus': 'Body · battery {battery}% · warmth {warmth}%',
    'part.imager': 'Cameras · {state}',
    'part.spectrometer': 'Spectrometer · {state}',
    'part.magnetometer': 'Magnetometer · {state}',
    'part.laser': 'Laser test · 2023 to 2025',

    // Notices
    'toast.anomaly': 'Engine stopped: xenon pressure low. Tap Backup line.',
    'toast.backup': 'Backup line open. Engine running.',
    'toast.flybyAnnounce': 'Mars flyby in May 2026. Check in first.',
    'toast.flybyHalf': 'Old navigation fix: half boost from Mars.',
    'toast.conjunction': 'No radio {start} to {end}: the Sun is in the way. Check in first.',
    'toast.storm': 'Solar storm in {date}. Keep the battery above half.',
    'toast.stormSurvived': 'Storm passed. The battery held.',
    'toast.safeBattery': 'Battery empty: safe mode. Controls locked.',
    'toast.safeStorm': 'Storm hit a weak battery: safe mode.',
    'toast.budget': 'Less sunlight: engine up to level {level} now.',
    'toast.recorderFull': 'Recorder full. Check in to send data home.',
    'toast.correction': 'Course fix used {kg} kg of xenon. Check in more often.',
    'toast.aborted': 'Check-in cut off. Try again later.',
    'toast.coast': 'On time even coasting. Ease off to save xenon.',
    'toast.navLost': 'No navigation fix: half the push is wasted. Check in.',

    // Refused actions
    'reject.engine.safe-mode': 'Safe mode: engine locked.',
    'reject.engine.anomaly': 'Switch to the backup line first.',
    'reject.engine.flyby': 'Engine off for the Mars flyby.',
    'reject.controls': 'Safe mode: wait.',
    'reject.checkin.conjunction': 'No radio: the Sun is in the way.',
    'reject.checkin.safe-mode': 'Safe mode: no check-ins.',
    'reject.checkin.in-progress': 'Already checking in.',
    'reject.backup': 'The xenon line is fine.',

    // Milestones
    'milestone.quarter': '25% of the way',
    'milestone.half': 'Halfway to Psyche',
    'milestone.threeQuarters': '75% of the way',
    'milestone.flyby': 'Mars flyby: free boost',
    'milestone.flybyHalf': 'Mars flyby: half boost',

    // Outcome lines
    'stat.arrival': 'Arrival',
    'stat.onTime': '{date} · on time',
    'stat.lateDay': '{date} · 1 day late',
    'stat.lateDays': '{date} · {days} days late',
    'stat.lateOne': '{date} · 1 month late',
    'stat.late': '{date} · {months} months late',
    'stat.flown': 'Journey flown',
    'stat.xenonLeft': 'Xenon left',
    'stat.science': 'Science chances caught',
    'stat.scienceValue': '{caught} of {offered}',
    'stat.data': 'Data sent home',
    'stat.safeModes': 'Safe modes',

    // Description of the game picture for screen readers
    'canvas.label':
      'Map of the cruise from Earth past Mars to asteroid Psyche, a timeline of events and the spacecraft. {phase}',
    'phase.cruise-1': 'Cruise 1, from Earth to Mars.',
    'phase.mars-flyby': 'The Mars flyby.',
    'phase.cruise-2': 'Cruise 2, from Mars to the asteroid.',
    'phase.approach': 'The approach to the asteroid.',
    'phase.arrived': 'The spacecraft has arrived at the asteroid.',
    'phase.lost': 'The cruise has ended early.',
  },
} satisfies GameContent;
