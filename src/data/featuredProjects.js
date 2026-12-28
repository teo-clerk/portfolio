/**
 * The projects shown as pictures at their planet (src/intro/FeaturedProjects.jsx),
 * the most important first: all of them on Mars ("Projects"), and the Earth
 * observation work on Earth as well.
 *
 * One plain sentence each: the problem, and who it helps. Numbers, versions
 * and stacks stay in cvData, so no figure is written twice. The terminal next
 * to the pictures shows those details.
 *
 * Pure data, no imports: unit-tested under Node.
 */
export const FEATURED_PROJECTS = Object.freeze(
  [
    {
      id: 'floodfusion',
      stops: ['earth', 'mars'],
      name: 'FloodFusion',
      sentence: 'Clouds hide floods from normal satellite pictures, so this maps them from radar and marks where the map should not be trusted.',
      url: 'https://teo-clerk.github.io/floodfusion/arena.html',
      alt: 'The FloodFusion Arena page: every model on the same floods, with Copernicus’s own maps as referee.',
    },
    {
      id: 'terra-incerta',
      stops: ['earth', 'mars'],
      name: 'Terra Incerta',
      sentence: 'A live globe of the satellites that watch the Earth, where everything on it says how old it is, where it comes from and how wrong it can be.',
      url: 'https://teo-clerk.github.io/terra-incerta/',
      alt: 'The Terra Incerta globe with satellite orbits around the Earth.',
    },
    {
      id: 'lacasitaos',
      stops: ['mars'],
      name: 'LaCasitaOS',
      sentence:
        'Splitting a supermarket receipt evenly is unfair when not everyone ate the same, so people who share a flat scan it, swipe what they had and see who owes whom.',
      url: 'https://lacasitaos.app/',
      alt: 'Two LaCasitaOS phone screens with demo data: a scanned receipt split into items, and the balances of a four-person household.',
    },
    {
      id: 'mdlearn',
      stops: ['mars'],
      name: 'MDlearn',
      sentence:
        'Rereading slides before an exam does not stick, so students turn their class files into notes with exercises that come back just before they would forget them.',
      url: 'https://md-learn.github.io/MD-Learn/',
      alt: 'An MDlearn study card asking a multiple-choice question about a steam engine, then asking how sure the student is.',
    },
    {
      id: 'scinet',
      stops: ['mars'],
      name: 'SciNet',
      sentence:
        'Past a hundred PDFs, a folder no longer tells you what is in it, so researchers and thesis students see their papers as a 3D map grouped by topic, without uploading them.',
      url: 'https://github.com/teo-clerk/SciNet',
      alt: 'SciNet’s 3D map of a public 85-paper aerospace library: four coloured clusters named by topic, from remote sensing to spacecraft trajectories.',
    },
  ].map(Object.freeze)
);

/** How the code gets written. Shown under the pictures; the profile says the same at more length. */
export const AI_NOTE = 'AI coding agents write most of my code. I decide what to build, design the tests and review the result.';
