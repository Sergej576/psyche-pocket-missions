/**
 * CONTENT / DATA LAYER - the core topics: what every player should be able to
 * read about the asteroid, the mission and the journey, whichever game they play.
 *
 * The Mission Log lists these topics and the Psyche Info Panel shows them
 * (SFR-04). The four games add their own topics in src/content/games/<id>.ts.
 *
 * How to edit (src/content/content.test.ts checks all of this):
 *  - Ids start with "core." and never change once players have unlocked them.
 *  - `title`: at most 40 characters.
 *  - `short`: ONE sentence of at most 110 characters, shown in the in-game toast.
 *  - `body`: two to four short sentences, at most 70 words, reading age 13.
 *    Explain a technical word the first time it appears. Do not shorten words
 *    with a full stop (write "October", not "Oct."), because the reading-level
 *    check splits sentences at full stops.
 *  - `sources`: ids from src/content/psyche/sources.ts. Every fact must be on one
 *    of the listed pages.
 *  - Say "metal-rich", never that the asteroid is solid metal. Ideas about what
 *    Psyche is are possibilities: write "may be" or "is thought to be".
 *  - Give miles and kilometers for distances that matter.
 */

import type { Topic } from '@/content/model';

/** Topics that belong to no single game, by id. */
export const CORE_TOPICS: Record<string, Topic> = {
  'core.mission': {
    title: 'What is the Psyche mission?',
    short: 'A NASA spacecraft is flying to a metal-rich asteroid, and both are named Psyche.',
    body: 'Psyche is a NASA mission to study a metal-rich asteroid of the same name. The asteroid circles the Sun between Mars and Jupiter. The spacecraft launched in October 2023 and is due to arrive in summer 2029. It will then orbit the asteroid for about two years, taking pictures and measuring what it is made of.',
    category: 'journey',
    sources: ['nasa-mission-overview', 'nasa-mars-flyby-2026'],
  },

  'core.why-psyche': {
    title: 'Why visit this asteroid?',
    short: "We can never visit Earth's core, so scientists look to Psyche for clues instead.",
    body: "Earth's metal core lies more than 1,800 miles (3,000 km) below our feet. The deepest hole ever drilled reaches only about 7.5 miles (12 km), and the core is far too hot to visit. Psyche may contain metal from the core of a small early world. Studying it could show how rocky planets like Earth were built.",
    category: 'science',
    sources: ['mission-science', 'nasa-mission-overview'],
  },

  'core.what-is-psyche': {
    title: 'What may Psyche be?',
    short: 'Psyche may be part of the metal core of a small early world, but other ideas are open.',
    body: 'The leading idea is that Psyche is part of the metal core of a planetesimal, a small early world that was a building block of planets. Violent crashes long ago may have knocked off its rocky outer layers. Psyche could also be something else: a different kind of iron-rich body, formed from metal-rich material. Finding out is the main job of the mission.',
    category: 'asteroid',
    sources: ['nasa-asteroid-psyche', 'nasa-mission-overview', 'jpl-press-kit'],
  },

  'core.metal-rich': {
    title: 'Metal-rich, not solid metal',
    short:
      'Psyche is likely a mix of rock and metal, with metal making up 30% to 60% of its volume.',
    body: 'Metal-rich does not mean solid metal. The best estimate today is that Psyche is a mix of rock and metal, with metal making up 30% to 60% of its volume. Older studies suggested as much as 90% metal, but newer measurements lowered that number. The clues still disagree in places, so the spacecraft will have to check.',
    category: 'asteroid',
    sources: ['nasa-asteroid-psyche', 'nasa-science-of-psyche-2021'],
  },

  'core.planetesimals': {
    title: 'How young worlds sort into layers',
    short:
      'In a hot young world, heavy metal sinks to the middle and lighter rock rises to the top.',
    body: 'Rocky planets grew from planetesimals: small early worlds that crashed and stuck together. The crashes kept the growing worlds hot enough to melt. Heavy metals such as iron and nickel sank to the middle and made a core, while lighter rock floated up to make the outer layers. Scientists call this sorting differentiation.',
    category: 'science',
    sources: ['nasa-podcast-heavy-metal', 'nasa-science-goals'],
  },

  'core.discovery': {
    title: 'Found in 1852, named for a goddess',
    short: 'Psyche was the 16th asteroid ever found, so it is also called 16 Psyche.',
    body: 'The Italian astronomer Annibale de Gasparis discovered Psyche on March 17, 1852. It was the 16th asteroid ever found, so it is sometimes called 16 Psyche. He named it for the goddess of the soul in ancient Greek stories, who is often shown with butterfly wings. The mission and its spacecraft share her name.',
    category: 'asteroid',
    sources: ['nasa-asteroid-psyche', 'nasa-mission-overview'],
  },

  'core.size-shape': {
    title: 'Shaped like a potato',
    short: 'Psyche is lumpy like a potato and about 173 miles (280 km) across at its widest point.',
    body: 'Psyche is not round. It has a lumpy shape like a potato and is about 173 miles (280 km) across at its widest point. Its surface covers about 64,000 square miles (165,800 square km). Gravity there is even weaker than on the Moon: lifting a car would feel like lifting a large dog.',
    category: 'asteroid',
    sources: ['nasa-mission-overview', 'nasa-asteroid-psyche'],
  },

  'core.day-year': {
    title: 'A fast day and a long year',
    short:
      'A day on Psyche lasts about 4 hours and 12 minutes, but its year lasts five Earth years.',
    body: 'Psyche spins fast. One day there lasts about 4 hours and 12 minutes, so almost six Psyche days fit into one Earth day. Its year is long: one trip around the Sun takes about five Earth years. Psyche is also tipped over and spins on its side, which changes which parts get sunlight.',
    category: 'asteroid',
    sources: ['mission-faq', 'nasa-blog-mission-plan-2023'],
  },

  'core.distance': {
    title: 'How far away is Psyche?',
    short: 'Psyche is about three times farther from the Sun than Earth is.',
    body: 'Psyche circles the Sun in the outer part of the main asteroid belt, between Mars and Jupiter. It is about three times farther from the Sun than Earth is. Its distance from Earth keeps changing, because the two travel around the Sun at different speeds. The gap ranges from less than 186 million miles to more than 372 million miles (about 300 to 600 million km).',
    category: 'asteroid',
    sources: ['nasa-mission-overview', 'mission-science'],
  },

  'core.launch': {
    title: 'Liftoff: October 13, 2023',
    short:
      'The spacecraft launched on a SpaceX Falcon Heavy rocket from Florida on October 13, 2023.',
    body: "The spacecraft lifted off on October 13, 2023, from NASA's Kennedy Space Center in Florida. It rode into space on a SpaceX Falcon Heavy rocket. About an hour later it separated from the rocket and unfolded its solar arrays. About 90 minutes after launch, NASA's radio dishes in Australia made contact with it.",
    category: 'journey',
    sources: ['nasa-mission-overview', 'jpl-press-kit-mission'],
  },

  'core.journey': {
    title: 'The journey in numbers',
    short: 'The trip covers about 2.2 billion miles (3.6 billion km) and takes nearly six years.',
    body: 'The trip to the asteroid covers about 2.2 billion miles (3.6 billion km) and takes nearly six years. The path is a long spiral around the Sun, not a straight line. On May 15, 2026, a close pass by Mars added about 1,000 miles per hour of speed. That boost used no propellant, the gas that the thrusters push out.',
    category: 'journey',
    sources: ['jpl-press-kit-mission', 'nasa-mission-overview', 'nasa-mars-flyby-2026'],
  },

  'core.orbits': {
    title: 'Four orbits, flown out of order',
    short: 'The science orbits are named A to D by height, but flown in the order A, B, D, C, B.',
    body: 'At the asteroid, the spacecraft will work from four circular orbits. They are named from highest to lowest: A at 441 miles (709 km), B at 188 miles (303 km), C at 118 miles (190 km) and D at 47 miles (75 km). They are not flown in that order. The plan is A, B, D, C and then B again, following the sunlight on the surface.',
    category: 'science',
    sources: ['jpl-press-kit-mission', 'nasa-blog-mission-plan-2023'],
  },

  'core.team': {
    title: 'Who is on the team?',
    short: 'Universities, NASA centers and companies work together on the Psyche mission.',
    body: "It takes a lot of people to fly to an asteroid, and they do not all work in one place. Arizona State University leads the Psyche mission. Its lead scientist is Lindy Elkins-Tanton, who works at the University of California, Berkeley. NASA's Jet Propulsion Laboratory runs the mission and flies the spacecraft.",
    category: 'team',
    sources: ['nasa-mars-flyby-2026', 'mission-faq'],
  },

  'core.not-mining': {
    title: 'A science mission, not mining',
    short:
      'The Psyche mission is not a mining mission: it studies the asteroid to learn how planets form.',
    body: "The Psyche mission is about science, not mining. The asteroid's metal will be studied, not mined, to learn more about Earth's core and how rocky planets formed. The spacecraft is an orbiter: it will not land, dig or bring anything back. Nobody yet knows exactly what Psyche is made of, so claims about its value are only guesses.",
    category: 'science',
    sources: [
      'nasa-ready-to-launch-2023',
      'jpl-press-kit-science',
      'nasa-podcast-heavy-metal',
      'nasa-mission-overview',
    ],
  },

  'core.artists-concept': {
    title: 'Nobody has seen it yet',
    short: "Every close-up picture of Psyche, in this game too, is an artist's concept.",
    body: "No one has seen asteroid Psyche up close. Telescopes show only its rough shape. So every close-up picture of it, including the ones in this game, is an artist's concept: a picture based on the best guesses of scientists. The first real close-ups should come as the spacecraft nears the asteroid in 2029.",
    category: 'asteroid',
    sources: ['nasa-asteroid-psyche', 'jpl-press-kit-mission'],
  },

  'core.how-we-know': {
    title: 'Clues gathered from Earth',
    short:
      'Radar, reflected light and heat measurements from Earth give the first clues about Psyche.',
    body: 'Scientists already study Psyche from far away. They bounce radar off it, measure the light it reflects, and track how quickly its surface heats up and cools down. From these clues they estimated how much metal it holds and built a rough 3D model. The model shows two dents that look like craters and hints that the surface changes from place to place.',
    category: 'science',
    sources: ['nasa-asteroid-psyche', 'jpl-press-kit-science'],
  },

  'core.end-of-mission': {
    title: 'What happens at the end?',
    short:
      'When its work is done, the spacecraft will stay in orbit around Psyche, like a tiny moon.',
    body: 'The main mission at the asteroid is planned to last at least 26 months, until about November 2031. The spacecraft will not land and will not come home. When the mission is over, it will stay in orbit around Psyche, like a moon.',
    category: 'journey',
    sources: ['mission-faq', 'jpl-press-kit-mission'],
  },
};
