/**
 * CONTENT / DATA LAYER - the nine parts of the Psyche spacecraft that players can
 * select in the Spacecraft Explorer and meet in the briefings (SFR-07, SFR-11).
 *
 * How to edit: change the text between the quotes and nothing else.
 *  - `name` is the label next to the part.
 *  - `purpose` is ONE sentence that a 13-year-old could repeat.
 *  - `details` is two or three short sentences with the most memorable facts.
 *  - `sources` lists ids from src/content/psyche/sources.ts. Every fact must be on
 *    one of the listed pages. Use "may" or "would" for anything scientists are not
 *    sure about, and give both miles/feet and metric units.
 *
 * The keys are fixed by COMPONENT_IDS in src/content/model.ts: the drawing of the
 * spacecraft (src/content/art) uses the same ids for its selectable areas.
 */

import type { ComponentId, ComponentInfo } from '@/content/model';

/** Name, purpose and key facts of each selectable spacecraft part. */
export const COMPONENTS: Record<ComponentId, ComponentInfo> = {
  'solar-arrays': {
    name: 'Solar arrays',
    purpose:
      'They turn sunlight into the electricity that runs everything on board, including the thrusters.',
    details:
      'Each of the two arrays has five panels arranged in a cross. Unfolded, they make the spacecraft about as big as a singles tennis court. They can make 21 kilowatts near Earth, but only about 2.3 to 3.4 kilowatts at the asteroid, where sunlight is much weaker.',
    sources: ['nasa-spacecraft', 'jpl-press-kit-spacecraft'],
  },

  'hall-thrusters': {
    name: 'Hall thrusters',
    purpose: 'They push the spacecraft by shooting out a stream of electrically charged xenon gas.',
    details:
      'The spacecraft has four and fires one at a time, with a blue glow. The push is tiny, about the weight of one AA battery in your hand, but it adds up over months. No spacecraft had used this kind of thruster beyond the Moon before.',
    sources: ['nasa-spacecraft', 'jpl-press-kit-spacecraft', 'nasa-blog-pedal-2026'],
  },

  'xenon-tanks': {
    name: 'Xenon tanks',
    purpose: 'They hold the xenon gas that the thrusters push out to move the spacecraft.',
    details:
      'Seven tanks held 2,392 pounds (1,085 kg) of xenon at launch. No space mission before it had carried so much. Xenon is a gas found in tiny amounts in the air we breathe, and it is also used in car headlights.',
    sources: ['jpl-press-kit-spacecraft', 'nasa-spacecraft'],
  },

  antenna: {
    name: 'High-gain antenna',
    purpose: 'This big radio dish sends data to Earth and receives commands from mission control.',
    details:
      "The dish is 6.5 feet (2 meters) wide and fixed to the spacecraft's body. It talks to the Deep Space Network, NASA's giant radio dishes in California, Spain and Australia. At the asteroid, scientists will also study small changes in its radio signal to measure the gravity there.",
    sources: ['nasa-spacecraft', 'jpl-press-kit-spacecraft', 'nasa-dsn'],
  },

  imager: {
    name: 'Multispectral imager',
    purpose: 'Its two cameras photograph the asteroid for science and help the team find the way.',
    details:
      'Multispectral means it takes pictures in several colors of light, including near-infrared light that our eyes cannot see. Color filters help show where the surface is metal and where it is rock. The second camera is a backup, because the team also steers by these pictures.',
    sources: ['nasa-spacecraft', 'mission-instruments', 'jpl-press-kit-mission'],
  },

  spectrometer: {
    name: 'Gamma-ray and neutron spectrometer',
    purpose: "It finds out which chemical elements make up the asteroid's surface.",
    details:
      'Fast particles from space, called cosmic rays, keep hitting the asteroid. The surface answers with gamma rays, a powerful kind of light, and with tiny particles called neutrons. Each chemical element gives off its own pattern, like a fingerprint.',
    sources: ['nasa-spacecraft', 'apl-spectrometer-2021'],
  },

  magnetometer: {
    name: 'Magnetometer',
    purpose: 'It searches for magnetism left in the asteroid from long ago.',
    details:
      'A small, cold asteroid cannot make a magnetic field today. If the instrument still finds one, that would be strong evidence that Psyche formed from the core of a planet-like body. Its two sensors sit on a 6-foot (2-meter) boom.',
    sources: ['nasa-spacecraft', 'mission-instruments'],
  },

  laser: {
    name: 'Laser communication demo',
    purpose: 'It tested sending data to Earth by laser instead of radio, from far beyond the Moon.',
    details:
      'This NASA test is called Deep Space Optical Communications. In December 2023 it streamed a 15-second cat video from 19 million miles (31 million km) away. The test was complete by September 2025, and the mission still sends its own data by radio.',
    sources: ['nasa-spacecraft', 'nasa-dsoc-cat-video-2023', 'nasa-dsoc-final-2025'],
  },

  bus: {
    name: 'Spacecraft body',
    purpose: 'The body holds every part together and carries the main computer and the battery.',
    details:
      'The body is about the size of a small van. Blankets, heaters and radiator covers that open and close like window blinds keep it at a safe temperature. If something goes wrong, the spacecraft can put itself into safe mode and wait for instructions from Earth.',
    sources: [
      'nasa-mission-overview',
      'nasa-spacecraft',
      'jpl-press-kit-spacecraft',
      'jpl-press-kit-mission',
    ],
  },
};
