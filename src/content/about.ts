/**
 * CONTENT / DATA LAYER - the name of the collection, the credits, the sponsor's
 * required acknowledgement and the "learn more" links.
 *
 * The main menu shows the title lines; the "About & credits" tab of the Mission
 * Library shows everything else.
 */

import type { AboutContent } from '@/content/model';

/** The university name exactly as the capstone acknowledgement must give it. */
const UNIVERSITY = 'Pennsylvania State University, The Behrend College';

/**
 * The course number(s) for the acknowledgement. The text in square brackets is a
 * placeholder: replace it with the real course number(s) before the game is
 * released, written the way the course instructor wants it. (Teams at Arizona
 * State University, for example, write "SER 401/2" here.)
 */
const COURSE_NUMBER = '[COURSE NUMBER]';

/**
 * The acknowledgement that every Psyche capstone project must display, word for
 * word as the sponsor publishes it. Only the two values above may change. The
 * curly quotation marks, the web address and the square brackets around the
 * contract number are part of the official text: do not "tidy" them.
 */
const DISCLAIMER = `This work was created in partial fulfillment of the ${UNIVERSITY} Capstone Course “${COURSE_NUMBER}.” The work is a result of the Psyche Student Collaborations component of NASA’s Psyche Mission (https://psyche.ssl.berkeley.edu). “Psyche: A Journey to a Metal World” [Contract number NNM16AA09C] is part of the NASA Discovery Program mission to solar system targets. Trade names and trademarks of ASU and NASA are used in this work for identification only. Their usage does not constitute an official endorsement, either expressed or implied, by Arizona State University or National Aeronautics and Space Administration. The content is solely the responsibility of the authors and does not necessarily represent the official views of ASU or NASA.`;

/** Title lines, credits, acknowledgement, licences and links. */
export const ABOUT: AboutContent = {
  appKicker: 'Psyche',
  appTitle: 'Pocket Missions',
  appSubtitle: 'Four small games about a big journey to a metal-rich world.',

  team: ['Dylan Dunmire', 'Dan Vanicek', 'Sergej Stojanovic', 'Angel Zayas Valentin'],

  credits: [
    { role: 'Course instructor', name: 'Naseem Ibrahim' },
    { role: 'Faculty advisor', name: 'Aiman Munir' },
    { role: 'Project mentor', name: 'Cassie Bowman' },
    { role: 'Sponsor', name: 'NASA Psyche mission - Psyche Student Collaborations' },
  ],

  disclaimer: DISCLAIMER,

  artNote:
    "The pictures of asteroid Psyche in this game are an artist's concept, because nobody has seen the asteroid up close yet.",

  licenses: [{ name: 'Lucide icons', license: 'ISC License', url: 'https://lucide.dev' }],

  links: [
    { label: 'Psyche mission website', url: 'https://psyche.ssl.berkeley.edu' },
    { label: "NASA's Psyche page", url: 'https://science.nasa.gov/mission/psyche/' },
    { label: 'Psyche game portal', url: 'https://gameportal.missiontopsyche.org/' },
  ],
};
