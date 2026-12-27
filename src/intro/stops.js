/**
 * The stops of the solar-system map: one body per stop, each holding one or
 * more CV sections. Pure data, shared by the 3D scene (sizes, orbits, colours)
 * and the map UI (names, sections, commands). No DOM, no `three`.
 *
 * Scene units are compressed: the order of the planets, their relative sizes
 * within each group, their axial tilts and their orbital periods are real; the
 * sizes and distances are not (the map says "not to scale"). Earth sits at
 * EARTH_ORBIT_RADIUS from the Sun, which is how far scene/layout.js places the
 * Sun from the globe the workstation floats above.
 *
 * Section keys must exist in `cvData` and be link-safe terminal commands
 * (tests/solarMap.test.js checks both). Choosing a planet runs the first
 * section's command; running any section's command flies to its planet.
 */

export const EARTH_ORBIT_RADIUS = 400;

/** One Earth orbit takes this long while the map is open; other periods follow the real ratios. */
export const MAP_YEAR_SECONDS = 220;

/**
 * How much larger a body is drawn when the whole system is in view, where the
 * inner planets would otherwise be specks. It eases back to 1 on the way to a
 * planet, and never lets neighbours touch (tests/solarMap.test.js).
 */
const OVERVIEW_SCALE = Object.freeze({
  inner: Object.freeze({ landscape: 1.75, portrait: 2.2 }),
  ice: Object.freeze({ landscape: 1.2, portrait: 1.45 }),
  none: Object.freeze({ landscape: 1, portrait: 1 }),
});
const overviewScale = (kind) => {
  if (kind === 'ice') return OVERVIEW_SCALE.ice;
  return kind === 'star' || kind === 'gas' ? OVERVIEW_SCALE.none : OVERVIEW_SCALE.inner;
};

/** Which face a planet shows first (radians), so the Great Red Spot and Syrtis Major are in view. */
const SPIN_PHASE = Object.freeze({ jupiter: 0, mars: 0, mercury: 0, neptune: 0 });

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   kind: 'star' | 'rocky' | 'cloudy' | 'gas' | 'ice' | 'earth',
 *   radius: number,
 *   orbitRadius: number,
 *   periodYears: number,
 *   phaseDeg: number,
 *   tiltDeg: number,
 *   dayHours: number,
 *   spinPhase: number,
 *   overviewScale: { landscape: number, portrait: number },
 *   color: string,
 *   palette: readonly string[],
 *   rings?: { inner: number, outer: number },
 *   tagline: string,
 *   sections: readonly { key: string, title: string }[],
 *   hasFeaturedProjects?: boolean,
 *   stripLabel?: string,
 * }} Stop
 *   `stripLabel`: shorter text for the strip, when the first section's title does not fit a phone.
 *   `hasFeaturedProjects`: the card shows this stop's pictures from data/featuredProjects.js.
 *   `phaseDeg` is where the body starts on its orbit, measured from Earth's
 *   position around the Sun. `dayHours` is negative for retrograde rotation.
 *   `palette` feeds the surface shader.
 */

const section = (key, title) => Object.freeze({ key, title });

/** @type {readonly Stop[]} */
export const STOPS = Object.freeze(
  [
    {
      id: 'sun',
      name: 'Sun',
      kind: 'star',
      radius: 70,
      orbitRadius: 0,
      periodYears: 0,
      phaseDeg: 0,
      tiltDeg: 7.25,
      dayHours: 609.1,
      color: '#ffb547',
      palette: ['#fff1c4', '#ffb547', '#e2531d'],
      tagline: 'Who I am',
      sections: [section('about', 'Profile')],
    },
    {
      id: 'mercury',
      name: 'Mercury',
      kind: 'rocky',
      radius: 13,
      orbitRadius: 170,
      periodYears: 0.2408,
      phaseDeg: 172,
      tiltDeg: 0.03,
      dayHours: 1407.6,
      color: '#b3aca3',
      palette: ['#8f877e', '#b9b0a4', '#5d5852'],
      tagline: 'Get in touch',
      sections: [section('contact', 'Contact')],
    },
    {
      id: 'venus',
      name: 'Venus',
      kind: 'cloudy',
      radius: 24,
      orbitRadius: 280,
      periodYears: 0.6152,
      phaseDeg: -38,
      tiltDeg: 177.4,
      dayHours: -5832.5,
      color: '#e9c77f',
      palette: ['#f7ecd2', '#e6cd9c', '#c9a56a'],
      tagline: 'What I work with',
      sections: [section('skills', 'Skills'), section('languages', 'Languages')],
    },
    {
      id: 'earth',
      name: 'Earth',
      kind: 'earth',
      radius: 26,
      orbitRadius: EARTH_ORBIT_RADIUS,
      periodYears: 1,
      phaseDeg: 0,
      tiltDeg: 23.44,
      dayHours: 23.93,
      color: '#5b9cf0',
      palette: ['#1d4f8f', '#3f7f4a', '#f2f5fa'],
      tagline: 'What I build for Earth observation',
      sections: [section('floodfusion', 'FloodFusion'), section('terra-incerta', 'Terra Incerta')],
      hasFeaturedProjects: true,
    },
    {
      id: 'mars',
      name: 'Mars',
      kind: 'rocky',
      radius: 18,
      orbitRadius: 520,
      periodYears: 1.8808,
      phaseDeg: 78,
      tiltDeg: 25.19,
      dayHours: 24.62,
      color: '#e0703f',
      palette: ['#c98660', '#a86240', '#6b3d29'],
      tagline: 'Things I have built',
      sections: [section('projects', 'Projects')],
      hasFeaturedProjects: true,
    },
    {
      id: 'jupiter',
      name: 'Jupiter',
      kind: 'gas',
      radius: 78,
      orbitRadius: 720,
      periodYears: 11.862,
      phaseDeg: 150,
      tiltDeg: 3.13,
      dayHours: 9.93,
      color: '#dcb990',
      palette: ['#efe2c8', '#c08a5a', '#8c5a3a'],
      tagline: 'Where I have worked',
      sections: [section('experience', 'Experience')],
    },
    {
      id: 'saturn',
      name: 'Saturn',
      kind: 'gas',
      radius: 62,
      orbitRadius: 960,
      periodYears: 29.457,
      phaseDeg: 14,
      tiltDeg: 26.73,
      dayHours: 10.66,
      color: '#e6d3a0',
      palette: ['#f3e4bd', '#d8bd88', '#a98f66'],
      rings: { inner: 1.22, outer: 2.3 },
      tagline: 'What I have studied',
      sections: [section('education', 'Education'), section('certifications', 'Certifications'), section('awards', 'Awards')],
    },
    {
      id: 'uranus',
      name: 'Uranus',
      kind: 'ice',
      radius: 36,
      orbitRadius: 1160,
      periodYears: 84.02,
      phaseDeg: 100,
      tiltDeg: 97.77,
      dayHours: -17.24,
      color: '#a6e0e6',
      palette: ['#bfeef0', '#8ed3dc', '#6fb3c4'],
      tagline: 'What I have written',
      sections: [section('publications', 'Publications')],
      stripLabel: 'Papers',
    },
    {
      id: 'neptune',
      name: 'Neptune',
      kind: 'ice',
      radius: 34,
      orbitRadius: 1310,
      periodYears: 164.8,
      phaseDeg: -72,
      tiltDeg: 28.32,
      dayHours: 16.11,
      color: '#5c7cf0',
      palette: ['#4f83ea', '#2b52bd', '#e6eeff'],
      tagline: 'Away from the keyboard',
      sections: [section('interests', 'Interests')],
    },
  ].map((stop) => Object.freeze({ ...stop, spinPhase: SPIN_PHASE[stop.id] ?? 0, overviewScale: overviewScale(stop.kind), palette: Object.freeze(stop.palette), sections: Object.freeze(stop.sections) }))
);

/** The command that choosing a stop runs in the terminal. */
export const stopCommand = (stop) => stop.sections[0].key;

/** @returns {Stop | undefined} The stop a terminal command belongs to. */
export const stopForCommand = (name) => STOPS.find((stop) => stop.sections.some(({ key }) => key === name));

/** @returns {Stop | undefined} */
export const findStop = (id) => STOPS.find((stop) => stop.id === id);

/** The stop before or after `id`, wrapping around (Neptune → Sun). */
export const neighbourStop = (id, step) => {
  const index = STOPS.findIndex((stop) => stop.id === id);
  const from = index === -1 ? (step > 0 ? -1 : 0) : index;
  return STOPS[(from + step + STOPS.length) % STOPS.length];
};

/** Radius that encloses the body and its rings, for framing the camera. */
export const stopExtent = (stop) => stop.radius * (stop.rings ? stop.rings.outer : 1);
