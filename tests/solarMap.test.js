import { describe, it, expect } from 'vitest';

import { resolveDeepLink } from '../src/commands/deepLink.js';
import { existsSync } from 'node:fs';

import { cvData } from '../src/data/cvData.js';
import { AI_NOTE, FEATURED_PROJECTS } from '../src/data/featuredProjects.js';
import {
  ASSESS_MAX_MS,
  ASSESS_WINDOW_MS,
  QUALITY_LADDER,
  QUALITY_SETTINGS,
  assessFrames,
  getIntroMode,
  getPixelRatio,
  getSceneQuality,
  isAssessmentComplete,
  nextQuality,
} from '../src/intro/scenePolicy.js';
import { glideOffset, layoutLabels, leaderLine } from '../src/intro/labelLayout.js';
import { EARTH_ORBIT_RADIUS, STOPS, findStop, neighbourStop, stopCommand, stopExtent, stopForCommand } from '../src/intro/stops.js';
import { toSemantic, wrapList } from '../src/utils/sectionHtml.js';

describe('getIntroMode', () => {
  it('runs the live scene on desktops and capable phones', () => {
    expect(getIntroMode('high')).toBe('scene');
    expect(getIntroMode('low')).toBe('scene');
  });

  it('uses the still image once the scene has given up in this tab', () => {
    expect(getIntroMode('high', { hasFailed: true })).toBe('poster');
    expect(getIntroMode('low', { hasFailed: true })).toBe('poster');
  });

  it('uses the static landing for reduced motion, Save-Data and slow connections', () => {
    expect(getIntroMode('none')).toBe('static');
    expect(getIntroMode('none', { hasFailed: true })).toBe('static');
    expect(getIntroMode(undefined)).toBe('static');
  });
});

describe('scene quality', () => {
  it('starts desktops on the top rung and everything else on the lighter one', () => {
    expect(getSceneQuality('high')).toBe('high');
    expect(getSceneQuality('low')).toBe('lite');
  });

  it('keeps the glow pass off every rung a phone can be on', () => {
    expect(QUALITY_SETTINGS.lite.bloom).toBe(false);
    expect(QUALITY_SETTINGS.minimal.bloom).toBe(false);
    expect(QUALITY_SETTINGS.lite.earthMap).toBe('small');
  });

  it('only ever steps down, and stops at the bottom', () => {
    expect(QUALITY_LADDER).toEqual(['high', 'lite', 'minimal']);
    expect(nextQuality('high')).toBe('lite');
    expect(nextQuality('lite')).toBe('minimal');
    expect(nextQuality('minimal')).toBe(null);
    expect(nextQuality('unknown')).toBe(null);
  });
});

describe('getPixelRatio', () => {
  it('uses the screen ratio within the rung limit', () => {
    expect(getPixelRatio('high', { width: 1000, height: 700, devicePixelRatio: 1 })).toBe(1);
    expect(getPixelRatio('high', { width: 1000, height: 700, devicePixelRatio: 3 })).toBe(2);
    expect(getPixelRatio('lite', { width: 390, height: 844, devicePixelRatio: 3 })).toBe(1.5);
  });

  it('draws large windows a little softer instead of slower', () => {
    const screen = { width: 3840, height: 2160, devicePixelRatio: 1 };
    const ratio = getPixelRatio('high', screen);
    expect(ratio).toBeLessThan(1);
    expect(ratio ** 2 * screen.width * screen.height).toBeLessThanOrEqual(QUALITY_SETTINGS.high.maxPixels * 1.0001);
  });

  it('copes with missing measurements', () => {
    expect(getPixelRatio('high', { width: 0, height: 0, devicePixelRatio: undefined })).toBe(1);
  });
});

describe('layoutLabels', () => {
  const bounds = { left: 0, right: 1000, top: 0, bottom: 600 };
  const label = (id, x, y, radius = 12) => ({ id, x, y, radius, width: 60, height: 18 });
  const boxOf = (item, { dx, dy }) => ({
    left: item.x + dx - item.width / 2,
    right: item.x + dx + item.width / 2,
    top: item.y + dy - item.height / 2,
    bottom: item.y + dy + item.height / 2,
  });
  const overlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

  it('puts a lone name to the right of its planet', () => {
    const { dx, dy } = layoutLabels([label('mars', 500, 300)], bounds).get('mars');
    expect(dx).toBeGreaterThan(12 + 30);
    expect(dy).toBe(0);
  });

  it('moves to the other side at the edge of the screen', () => {
    expect(layoutLabels([label('mars', 980, 300)], bounds).get('mars').dx).toBeLessThan(0);
  });

  it('keeps a name where it was while that place is free', () => {
    const first = layoutLabels([label('mars', 980, 300)], bounds);
    const slots = new Map([...first].map(([id, { slot }]) => [id, slot]));
    expect(layoutLabels([label('mars', 500, 300)], bounds, slots).get('mars').slot).toBe(first.get('mars').slot);
  });

  it('leaves out a name that fits nowhere', () => {
    expect(layoutLabels([label('mars', 30, 10)], { left: 0, right: 40, top: 0, bottom: 20 }).size).toBe(0);
  });

  // Planets on their orbits as the map shows them, over many years: no name
  // may cover another name or any planet.
  it.each([
    ['desktop', { width: 1190, height: 800, a: 540, b: 300 }],
  ])('never overlaps on a %s', (_name, { width, height, a, b }) => {
    const area = { left: 10, right: width - 10, top: 80, bottom: height - 110 };
    let slots = new Map();
    for (let t = 0; t < 400; t += 1) {
      const items = STOPS.map((stop) => {
        const angle = (stop.phaseDeg * Math.PI) / 180 + (stop.periodYears ? (t * 0.05 * 2 * Math.PI) / stop.periodYears : 0);
        const k = stop.orbitRadius / 1370;
        return {
          id: stop.id,
          x: width / 2 + Math.cos(angle) * k * a,
          y: height / 2 - 20 - Math.sin(angle) * k * b,
          radius: Math.max(9, (stopExtent(stop) * a) / 1370),
          width: stop.name.length * 8,
          height: 17,
        };
      });
      const places = layoutLabels(items, area, slots);
      slots = new Map([...places].map(([id, { slot }]) => [id, slot]));
      const boxes = items.filter((item) => places.has(item.id)).map((item) => [item.id, boxOf(item, places.get(item.id))]);
      for (const [id, box] of boxes) {
        for (const [other, otherBox] of boxes) if (id !== other) expect(overlap(box, otherBox), `${id}/${other} at ${t}`).toBe(false);
        for (const disc of items) {
          const dx = disc.x - Math.max(box.left, Math.min(disc.x, box.right));
          const dy = disc.y - Math.max(box.top, Math.min(disc.y, box.bottom));
          expect(Math.hypot(dx, dy), `${id} over ${disc.id} at ${t}`).toBeGreaterThanOrEqual(disc.radius);
        }
      }
      expect(places.size, `names shown at ${t}`).toBeGreaterThanOrEqual(8);
    }
  });
});

// The room the names really have on a phone, measured in the browser: the free
// area, and an ellipse fitted to where the scene draws the planets (within 4 px).
describe('layoutLabels on phones', () => {
  const NAME_WIDTHS = { sun: 52, mercury: 52, venus: 45, earth: 82, mars: 60, jupiter: 75, saturn: 67, uranus: 45, neptune: 67 };
  const NAME_HEIGHT = 16;
  const SMALL = { gap: 6, margin: 2 };
  const EDGE = 6;
  const INNER = ['sun', 'mercury', 'venus', 'earth', 'mars'];

  const planetsAt = (years, { a, b, sun }) =>
    STOPS.map((stop) => {
      const angle = ((stop.phaseDeg + 36) * Math.PI) / 180 + (stop.periodYears ? (years * 2 * Math.PI) / stop.periodYears : 0);
      const k = stop.orbitRadius / 1370;
      const nearer = 1 / (1 + 0.15 * k * Math.sin(angle));
      return {
        id: stop.id,
        x: sun.x + Math.cos(angle) * k * a * nearer,
        y: sun.y - Math.sin(angle) * k * b * nearer,
        radius: stop.id === 'saturn' ? a / 10 : 9,
        width: NAME_WIDTHS[stop.id],
        height: NAME_HEIGHT,
      };
    });

  /** The names shown at each moment of twelve years. */
  const shownOverTime = ({ area, ...scene }) => {
    const bounds = { left: area.left + EDGE, right: area.right - EDGE, top: area.top + EDGE, bottom: area.bottom - EDGE };
    let slots = new Map();
    return Array.from({ length: 1200 }, (_, index) => {
      const places = layoutLabels(planetsAt(index / 100, scene), bounds, slots, SMALL);
      slots = new Map([...places].map(([id, { slot }]) => [id, slot]));
      return places;
    });
  };

  it.each([
    ['390 × 844', 9, { a: 164, b: 92, sun: { x: 195, y: 239.8 }, area: { left: 10, right: 380, top: 139, bottom: 341 } }],
    ['360 × 740', 8, { a: 148, b: 84, sun: { x: 180, y: 190.9 }, area: { left: 10, right: 350, top: 98, bottom: 283 } }],
    // The smallest phones have 130 pixels for nine names: the inner ones come first.
    ['320 × 640', 6, { a: 108, b: 60, sun: { x: 160, y: 163.4 }, area: { left: 10, right: 310, top: 98, bottom: 228 } }],
  ])('shows at least the promised number of names at %s', (_name, minimum, scene) => {
    const moments = shownOverTime(scene);
    expect(Math.min(...moments.map((places) => places.size))).toBeGreaterThanOrEqual(minimum);
    for (const id of INNER) {
      const shown = moments.filter((places) => places.has(id)).length / moments.length;
      expect(shown, id).toBeGreaterThan(0.95);
    }
  });
});

describe('glideOffset', () => {
  const bounds = { left: 0, right: 400, top: 0, bottom: 200 };
  const name = { x: 200, y: 100, width: 60, height: 16 };

  it('moves part of the way, and all of it at step 1', () => {
    expect(glideOffset(name, { dx: 50, dy: 0 }, { dx: -50, dy: 10 }, bounds, 0.5)).toEqual({ dx: 0, dy: 5 });
    expect(glideOffset(name, { dx: 50, dy: 0 }, { dx: -50, dy: 10 }, bounds, 1)).toEqual({ dx: -50, dy: 10 });
  });

  // Dragging the system used to carry "Interests" over the edge while it glided to its other side.
  it('keeps a name inside however fast its planet is dragged to an edge', () => {
    for (const [x, y] of [[395, 100], [5, 100], [200, 2], [200, 198], [460, 260]]) {
      const { dx, dy } = glideOffset({ ...name, x, y }, { dx: 50, dy: 0 }, { dx: -50, dy: 0 }, bounds, 0.1);
      expect(x + dx - 30).toBeGreaterThanOrEqual(0);
      expect(x + dx + 30).toBeLessThanOrEqual(400);
      expect(y + dy - 8).toBeGreaterThanOrEqual(0);
      expect(y + dy + 8).toBeLessThanOrEqual(200);
    }
  });
});

describe('leaderLine', () => {
  const name = { width: 60, height: 16 };

  it('is left out for a name right next to its ring', () => {
    expect(leaderLine(name, { dx: 50, dy: 0 }, 15).length).toBe(0);
    expect(leaderLine(name, { dx: 0, dy: 0 }, 15).length).toBe(0);
  });

  it('ends just before a name further out, and points at it', () => {
    const { angle, length } = leaderLine(name, { dx: -90, dy: 0 }, 15);
    expect(Math.abs(angle)).toBeCloseTo(Math.PI);
    expect(length).toBeGreaterThan(30);
    expect(15 + length).toBeLessThan(60);
  });
});

describe('assessFrames', () => {
  const frames = (ms, count = 60) => Array.from({ length: count }, () => ms);

  it('keeps a rung the device renders smoothly', () => {
    expect(assessFrames(frames(16.7), 'high')).toBe('keep');
    expect(assessFrames(frames(33), 'lite')).toBe('keep');
  });

  it('steps down when the median frame is too slow', () => {
    expect(assessFrames(frames(40), 'high')).toBe('down');
    expect(assessFrames(frames(50), 'lite')).toBe('down');
  });

  // A 30 Hz display or an OS power saver throttles requestAnimationFrame;
  // that is not the scene being too heavy.
  it('keeps every rung on a device locked to 30 Hz', () => {
    for (const quality of QUALITY_LADDER) expect(assessFrames(frames(33.4), quality)).toBe('keep');
  });

  it('gives up when even the lowest rung is too slow', () => {
    expect(assessFrames(frames(80), 'minimal')).toBe('give-up');
  });

  it('judges by the median, so a few stalls on a fast device do not count', () => {
    expect(assessFrames([...frames(16.7, 40), 900, 1500, 2400], 'high')).toBe('keep');
  });

  it('says nothing when nothing was drawn', () => {
    expect(assessFrames([], 'high')).toBe('keep');
    expect(assessFrames([0, NaN], 'minimal')).toBe('keep');
  });

  // A device at 5-6 fps yields only a handful of frames; it is exactly the
  // one that has to fall back, and its long frames are the evidence.
  it('judges a very slow device from the few frames it manages, long ones included', () => {
    expect(assessFrames(frames(170, 8), 'lite')).toBe('down');
    expect(assessFrames(frames(170, 8), 'minimal')).toBe('give-up');
    expect(assessFrames([1200, 1400, 1100], 'minimal')).toBe('give-up');
  });
});

describe('isAssessmentComplete', () => {
  const frames = (ms, count) => Array.from({ length: count }, () => ms);

  it('samples a fast device for the short window only', () => {
    expect(ASSESS_WINDOW_MS).toBeGreaterThanOrEqual(1000);
    expect(ASSESS_WINDOW_MS).toBeLessThanOrEqual(2000);
    expect(isAssessmentComplete(frames(16.7, 60), ASSESS_WINDOW_MS - 1)).toBe(false);
    expect(isAssessmentComplete(frames(16.7, 90), ASSESS_WINDOW_MS)).toBe(true);
  });

  // The old rule ended the check after 1.5 s whatever it had, and called too
  // few frames "keep": a janky phone could slip through for good.
  it('keeps sampling a slow device until it has enough frames', () => {
    expect(isAssessmentComplete(frames(400, 3), ASSESS_WINDOW_MS)).toBe(false);
    expect(isAssessmentComplete(frames(400, 6), 2400)).toBe(true);
  });

  it('stops at the hard limit, however few frames there are', () => {
    expect(isAssessmentComplete(frames(2000, 2), ASSESS_MAX_MS)).toBe(true);
    expect(ASSESS_MAX_MS).toBeLessThanOrEqual(8000);
  });
});

describe('solar-system stops', () => {
  it('has the Sun and the eight planets, in order, with unique ids', () => {
    expect(STOPS.map((stop) => stop.id)).toEqual([
      'sun',
      'mercury',
      'venus',
      'earth',
      'mars',
      'jupiter',
      'saturn',
      'uranus',
      'neptune',
    ]);
  });

  // A stop's sections are the commands it runs in the terminal.
  it.each(STOPS.map((stop) => [stop.id, stop]))('%s holds real, link-safe CV sections', (_id, stop) => {
    expect(stop.sections.length).toBeGreaterThan(0);
    for (const { key, title } of stop.sections) {
      expect(typeof cvData[key], key).toBe('string');
      expect(cvData[key].length, key).toBeGreaterThan(40);
      expect(resolveDeepLink(key), key).toBe(key);
      expect(title.length).toBeGreaterThan(0);
    }
    expect(resolveDeepLink(stopCommand(stop))).toBe(stopCommand(stop));
  });

  it('finds the planet of every CV command, and none for the others', () => {
    for (const stop of STOPS) {
      for (const { key } of stop.sections) expect(stopForCommand(key), key).toBe(stop);
    }
    for (const name of ['help', 'theme', 'constructor', '']) expect(stopForCommand(name), name).toBe(undefined);
  });

  it('covers every section on the static /cv page, plus contact', () => {
    const covered = new Set(STOPS.flatMap((stop) => stop.sections.map((section) => section.key)));
    for (const key of ['about', 'education', 'experience', 'projects', 'floodfusion', 'terra-incerta', 'skills', 'publications', 'certifications', 'awards', 'languages', 'interests', 'contact']) {
      expect(covered.has(key), key).toBe(true);
    }
  });

  it('orders orbits and periods outward, like the real system', () => {
    const planets = STOPS.slice(1);
    for (let i = 1; i < planets.length; i += 1) {
      expect(planets[i].orbitRadius).toBeGreaterThan(planets[i - 1].orbitRadius);
      expect(planets[i].periodYears).toBeGreaterThan(planets[i - 1].periodYears);
    }
    expect(findStop('earth').orbitRadius).toBe(EARTH_ORBIT_RADIUS);
    expect(findStop('earth').periodYears).toBe(1);
  });

  it('never lets a body (or its rings) overlap the Sun or a neighbouring orbit', () => {
    const [sun, ...planets] = STOPS;
    expect(sun.radius * 1.5).toBeLessThan(planets[0].orbitRadius - stopExtent(planets[0]));
    for (let i = 1; i < planets.length; i += 1) {
      const gap = planets[i].orbitRadius - planets[i - 1].orbitRadius;
      expect(stopExtent(planets[i]) + stopExtent(planets[i - 1]), planets[i].id).toBeLessThan(gap);
    }
  });

  // In the overview the small planets are drawn larger; they still must not touch.
  it.each(['landscape', 'portrait'])('keeps enlarged planets apart in the %s overview', (layout) => {
    const [sun, ...planets] = STOPS;
    const size = (stop) => stopExtent(stop) * stop.overviewScale[layout];
    expect(sun.overviewScale[layout]).toBe(1);
    expect(sun.radius * 1.3).toBeLessThan(planets[0].orbitRadius - size(planets[0]));
    for (let i = 1; i < planets.length; i += 1) {
      const gap = planets[i].orbitRadius - planets[i - 1].orbitRadius;
      expect(size(planets[i]) + size(planets[i - 1]), planets[i].id).toBeLessThan(gap);
    }
    for (const id of ['mercury', 'venus', 'earth', 'mars']) expect(findStop(id).overviewScale[layout], id).toBeGreaterThan(1.5);
  });

  it('keeps the real orientation quirks: Venus and Uranus', () => {
    expect(findStop('venus').tiltDeg).toBeGreaterThan(90);
    expect(findStop('uranus').tiltDeg).toBeGreaterThan(90);
    expect(findStop('saturn').rings).toBeTruthy();
  });

  it('steps between stops and wraps around', () => {
    expect(neighbourStop('sun', 1).id).toBe('mercury');
    expect(neighbourStop('sun', -1).id).toBe('neptune');
    expect(neighbourStop('neptune', 1).id).toBe('sun');
    expect(neighbourStop(null, 1).id).toBe('sun');
    expect(neighbourStop(null, -1).id).toBe('neptune');
  });
});

describe('sectionHtml', () => {
  const sample =
    '\n<span class="section-title">PROJECTS</span>\n' +
    '<span class="list-item"><strong>FloodFusion</strong>&nbsp;— see <span class="command-highlight" data-cmd="floodfusion">floodfusion</span></span>\n' +
    '<span class="list-item">Second</span>\n';

  it('drops the title and turns list items into <li>', () => {
    const html = toSemantic(sample);
    expect(html).not.toContain('PROJECTS');
    expect(html).not.toContain('<span');
    expect(html.match(/<li>/g)).toHaveLength(2);
    expect(html).toContain('<strong>FloodFusion</strong> — see floodfusion</li>');
  });

  it('lets the caller decide what a terminal command becomes, without closing the list item early', () => {
    const html = toSemantic(sample, { command: (cmd, label) => `<button data-cmd="${cmd}">${label}</button>` });
    expect(html).toContain('<button data-cmd="floodfusion">floodfusion</button></li>');
    expect(html.match(/<\/li>/g)).toHaveLength(2);
  });

  it('wraps list items in a list, and plain lines in paragraphs', () => {
    expect(wrapList('<li>a</li>')).toBe('<ul><li>a</li></ul>');
    expect(wrapList('one\ntwo')).toBe('<p>one</p>\n<p>two</p>');
  });

  it('produces non-empty panel content for every stop section', () => {
    for (const stop of STOPS) {
      for (const { key } of stop.sections) {
        const html = wrapList(toSemantic(cvData[key]));
        expect(html.replace(/<[^>]+>/g, '').trim().length, key).toBeGreaterThan(20);
        expect(html, key).not.toMatch(/<span class="(section-title|list-item)"/);
      }
    }
  });
});

describe('the project pictures', () => {
  it('shows every project on Mars, the flagship first, and the Earth observation work on Earth', () => {
    const idsAt = (stopId) => FEATURED_PROJECTS.filter(({ stops }) => stops.includes(stopId)).map(({ id }) => id);
    expect(idsAt('mars')).toEqual(['floodfusion', 'terra-incerta', 'lacasitaos', 'mdlearn', 'scinet']);
    expect(idsAt('earth')).toEqual(['floodfusion', 'terra-incerta']);
    const withPictures = STOPS.filter((stop) => stop.hasFeaturedProjects).map((stop) => stop.id);
    expect(new Set(FEATURED_PROJECTS.flatMap(({ stops }) => stops))).toEqual(new Set(withPictures));
  });

  it.each(FEATURED_PROJECTS.map((project) => [project.id, project]))('%s has a screenshot, alt text, one sentence and a link', (id, project) => {
    expect(existsSync(new URL(`../src/intro/assets/projects/${id}.webp`, import.meta.url))).toBe(true);
    expect(project.alt.length).toBeGreaterThan(30);
    expect(project.sentence.match(/[.!?](?=\s|$)/g)).toHaveLength(1);
    expect(project.url).toMatch(/^https:\/\//);
  });

  it('has every pictured project in the terminal output next to it', () => {
    for (const { name } of FEATURED_PROJECTS) expect(cvData.projects, name).toContain(name);
  });

  it('says plainly who writes the code', () => {
    expect(AI_NOTE).toMatch(/AI coding agents write most of my code/);
    expect(cvData.about).toMatch(/AI coding agents write most of my code/);
  });
});
