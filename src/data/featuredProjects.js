/**
 * The projects Mars opens with (src/intro/FeaturedProjects.jsx), in order.
 *
 * One plain sentence each: the problem, and who it helps. Numbers, versions
 * and stacks stay in cvData.projects, so no figure is written twice.
 * `match` is how the project's own entry in cvData.projects is recognised, so
 * the list under the cards does not repeat it.
 *
 * Pure data, no imports: unit-tested under Node.
 */
export const FEATURED_PROJECTS = Object.freeze(
  [
    {
      id: 'lacasitaos',
      name: 'LaCasitaOS',
      match: 'LaCasitaOS',
      sentence:
        'Splitting a supermarket receipt evenly is unfair when not everyone ate the same, so people who share a flat scan it, swipe what they had and see who owes whom.',
      url: 'https://lacasitaos.app/',
      linkLabel: 'lacasitaos.app',
      alt: 'Two LaCasitaOS phone screens with demo data: a scanned receipt split into items, and the balances of a four-person household.',
    },
    {
      id: 'mdlearn',
      name: 'MDlearn',
      match: 'MDlearn',
      sentence:
        'Rereading slides before an exam does not stick, so students turn their class files into notes with exercises that come back just before they would forget them.',
      url: 'https://md-learn.github.io/MD-Learn/',
      linkLabel: 'md-learn.github.io',
      alt: 'An MDlearn study card asking a multiple-choice question about a steam engine, then asking how sure the student is.',
    },
    {
      id: 'scinet',
      name: 'SciNet',
      match: 'SciNet',
      sentence:
        'Past a hundred PDFs, a folder no longer tells you what is in it, so researchers and thesis students see their papers as a 3D map grouped by topic, without uploading them.',
      url: 'https://github.com/teo-clerk/SciNet',
      linkLabel: 'github.com/teo-clerk/SciNet',
      alt: 'SciNet’s 3D map of a public 85-paper aerospace library: four coloured clusters named by topic, from remote sensing to spacecraft trajectories.',
    },
  ].map(Object.freeze)
);

/** Has its own planet, so Mars only links to it. */
export const EARTH_PROJECT = 'FloodFusion';

/** How the code gets written. Shown under the cards; the profile says the same at more length. */
export const AI_NOTE = 'AI coding agents write most of my code. I decide what to build, design the tests and review the result.';
