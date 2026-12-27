import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computePosterZoom, coverPoints, readDeepLink } from '../src/intro/introState.js';
import { resolveDeepLink } from '../src/commands/deepLink.js';
import { STOPS } from '../src/intro/stops.js';

describe('readDeepLink', () => {
  it('reads the command of a deep link, also next to campaign parameters', () => {
    expect(readDeepLink('?cmd=recruiter')).toBe('recruiter');
    expect(readDeepLink('?utm_source=cv&cmd=floodfusion')).toBe('floodfusion');
  });

  it('finds none on a plain visit or a campaign link', () => {
    expect(readDeepLink('')).toBe(null);
    expect(readDeepLink(undefined)).toBe(null);
    expect(readDeepLink('?utm_source=cv')).toBe(null);
  });
});

describe('coverPoints', () => {
  const image = { width: 2000, height: 1000 };
  const points = [{ id: 'sun', x: 0.25, y: 0.5, radius: 0.1 }];

  it('scales points with the image when nothing is cropped', () => {
    const [sun] = coverPoints({ viewport: { width: 1000, height: 500 }, image, anchor: { x: 0, y: 0.5 }, points });
    expect(sun).toEqual({ id: 'sun', x: 250, y: 250, radius: 50 });
  });

  it('follows the side the image is anchored to when the sides are cropped', () => {
    // Shown at 2000 x 1000 in a square viewport: 1000 px do not fit.
    const viewport = { width: 1000, height: 1000 };
    const at = (x) => coverPoints({ viewport, image, anchor: { x, y: 0.5 }, points })[0];
    expect(at(0)).toEqual({ id: 'sun', x: 500, y: 500, radius: 100 });
    expect(at(0.5).x).toBe(0);
    expect(at(1).x).toBe(-500);
  });

  it('follows a top-anchored image when the bottom is cropped', () => {
    const [sun] = coverPoints({ viewport: { width: 2000, height: 600 }, image, anchor: { x: 0.5, y: 0 }, points });
    expect(sun).toEqual({ id: 'sun', x: 500, y: 500, radius: 100 });
  });
});

describe('computePosterZoom', () => {
  const screen = { x: 0.7, y: 0.4, width: 0.2, height: 0.25 };

  it('centres the monitor screen and scales it to cover the viewport', () => {
    // Same aspect ratio: no crop, the image is shown at 1000 x 500.
    const zoom = computePosterZoom({
      viewport: { width: 1000, height: 500 },
      image: { width: 2000, height: 1000 },
      screen,
    });
    // Cover needs max(1000 / 200, 500 / 125) = 5.
    expect(zoom.scale).toBeCloseTo(5);
    expect(zoom.translateX).toBeCloseTo(-(0.2 * 1000) * 5);
    expect(zoom.translateY).toBeCloseTo(-(-0.1 * 500) * 5);
  });

  it('accounts for the crop that object-fit: cover applies', () => {
    // A square viewport shows the 2:1 image at 1000 x 500 scaled to 2000 x 1000.
    const zoom = computePosterZoom({
      viewport: { width: 1000, height: 1000 },
      image: { width: 2000, height: 1000 },
      screen,
    });
    expect(zoom.translateX / zoom.scale).toBeCloseTo(-(0.2 * 2000));
    expect(zoom.translateY / zoom.scale).toBeCloseTo(0.1 * 1000);
  });

  it('follows the image when it is anchored to the top instead of centred', () => {
    // 1:2 image in a 3:4 viewport: shown at 900 x 1800, so 600 px are cropped.
    const input = {
      viewport: { width: 900, height: 1200 },
      image: { width: 900, height: 1800 },
      screen: { x: 0.5, y: 0.2, width: 0.4, height: 0.15 },
    };
    const centred = computePosterZoom(input);
    const top = computePosterZoom({ ...input, anchor: { x: 0.5, y: 0 } });

    // Centred: the crop is split, the screen sits at 360 - 300 = 60 px.
    expect(centred.translateY / centred.scale).toBeCloseTo(-(60 - 600));
    // Top-anchored: nothing is cropped above, the screen sits at 360 px.
    expect(top.translateY / top.scale).toBeCloseTo(-(360 - 600));
    expect(top.translateX).toBeCloseTo(0);
  });

  it('never zooms out and caps how far it zooms in', () => {
    const tiny = computePosterZoom({
      viewport: { width: 1000, height: 500 },
      image: { width: 2000, height: 1000 },
      screen: { x: 0.5, y: 0.5, width: 0.001, height: 0.001 },
    });
    expect(tiny.scale).toBe(9);

    const huge = computePosterZoom({
      viewport: { width: 1000, height: 500 },
      image: { width: 2000, height: 1000 },
      screen: { x: 0.5, y: 0.5, width: 2, height: 2 },
    });
    expect(huge.scale).toBe(1);
  });

  it('returns the identity transform for unusable measurements', () => {
    const identity = { translateX: 0, translateY: 0, scale: 1 };
    expect(computePosterZoom({ viewport: { width: 0, height: 0 }, image: { width: 2000, height: 1000 }, screen })).toEqual(identity);
    expect(computePosterZoom({ viewport: { width: 100, height: 100 }, image: { width: NaN, height: 1 }, screen })).toEqual(identity);
    expect(computePosterZoom({})).toEqual(identity);
  });
});

describe('shortcuts', () => {
  // The summary button and the satellite run these. They must stay real
  // commands, or the visitor would land on "Command not found".
  it.each(['recruiter', 'floodfusion'])('%s is a registered, link-safe command', (cmd) => {
    expect(resolveDeepLink(cmd)).toBe(cmd);
  });
});

describe('the 3D scene stays in its lazy chunk', () => {
  const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const SRC = join(ROOT, 'src');
  const walk = (dir) =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : /\.jsx?$/.test(name) ? [path] : [];
    });
  const sources = walk(SRC).map((path) => ({ file: relative(ROOT, path), code: readFileSync(path, 'utf8') }));

  // three is ~133 kB gzipped. It is affordable only because nothing on the
  // critical path can reach it: only the scene's own modules import it, and
  // the scene is only ever loaded with a dynamic import().
  const SCENE_FILES = (file) => file === 'src/intro/orbitScene.js' || file.startsWith('src/intro/scene/');
  const staticImportsOf = (code) => [...code.matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((match) => match[1]);

  it('imports three only from the scene modules', () => {
    const importers = sources.filter(({ code }) => /from\s+['"]three(\/[^'"]*)?['"]/.test(code)).map(({ file }) => file);
    expect(importers.length).toBeGreaterThan(0);
    expect(importers.filter((file) => !SCENE_FILES(file))).toEqual([]);
  });

  it('never imports the scene modules statically from outside them', () => {
    const leaks = sources
      .filter(({ file }) => !SCENE_FILES(file))
      .filter(({ code }) => staticImportsOf(code).some((path) => /(^|\/)(orbitScene|scene\/[^/]+)(\.js)?$/.test(path)))
      .map(({ file }) => file);
    expect(leaks).toEqual([]);

    const staticImporters = sources
      .filter(({ code }) => /^\s*import\s[^;]*from\s+['"][^'"]*orbitScene(\.js)?['"]/m.test(code))
      .map(({ file }) => file);
    expect(staticImporters).toEqual([]);

    const dynamicImporters = sources
      .filter(({ code }) => /import\(\s*['"][^'"]*orbitScene(\.js)?['"]\s*\)/.test(code))
      .map(({ file }) => file);
    expect(dynamicImporters).toEqual(['src/intro/useOrbitScene.js']);
  });

  it('loads the glow pass only on demand, from the scene', () => {
    const postfxImporters = sources.filter(({ code }) => /postfx/.test(code) && /import\(/.test(code)).map(({ file }) => file);
    expect(postfxImporters).toEqual(['src/intro/orbitScene.js']);
    const staticPostfx = sources.filter(({ code }) => staticImportsOf(code).some((path) => /postfx/.test(path))).map(({ file }) => file);
    expect(staticPostfx).toEqual([]);
  });

  // What the landing downloads before the visitor does anything: the day map
  // for the quality rung, the night lights and the Moon.
  it('keeps the home view textures within budget', () => {
    const size = (name) => statSync(join(SRC, `intro/assets/${name}`)).size;
    const desktop = size('earth.webp') + size('earth-night.webp') + size('moon.webp');
    const phones = size('earth-2k.webp') + size('earth-night-1k.webp') + size('moon.webp');
    expect(desktop).toBeLessThan(500_000);
    expect(phones).toBeLessThan(150_000);
  });

  // Fetched after the landing is live, for the map.
  it('keeps the planet maps within budget', () => {
    const names = ['jupiter', 'mars', 'mercury'];
    const total = (suffix) => names.reduce((sum, name) => sum + statSync(join(SRC, `intro/assets/planets/${name}${suffix}.webp`)).size, 0);
    expect(total('')).toBeLessThan(400_000);
    expect(total('-1k')).toBeLessThan(150_000);
  });

  it('keeps the poster metadata in step with the rendered posters', async () => {
    const { POSTER_META } = await import('../src/intro/posterMeta.js');
    const sizeOf = (file) => statSync(join(SRC, `intro/assets/${file}`)).size;
    for (const name of ['landscape', 'portrait']) {
      const { width, height, screen } = POSTER_META[name];
      expect(width > 0 && height > 0, name).toBe(true);
      for (const key of ['x', 'y', 'width', 'height']) {
        expect(screen[key], `${name}.screen.${key}`).toBeGreaterThan(0);
        expect(screen[key], `${name}.screen.${key}`).toBeLessThan(1);
      }
      expect(sizeOf(`orbit-poster-${name}.webp`)).toBeLessThan(120_000);
      // The largest paint of the first screen.
      for (const ext of ['avif', 'webp']) expect(sizeOf(`system-poster-${name}.${ext}`)).toBeLessThan(80_000);
    }
    expect(POSTER_META.portrait.height).toBeGreaterThan(POSTER_META.portrait.width);
  });

  // Without WebGL the planets in the picture are the click targets.
  it.each([
    ['systemLandscape', { left: 0, right: 0.57, top: 0.2, bottom: 0.92 }],
    ['systemPortrait', { left: 0, right: 1, top: 0.12, bottom: 0.45 }],
  ])('has every planet in the free part of the %s still image', async (key, area) => {
    const { POSTER_META } = await import('../src/intro/posterMeta.js');
    const { stops } = POSTER_META[key];
    expect(stops.map(({ id }) => id)).toEqual(STOPS.map(({ id }) => id));
    for (const { id, x, y, radius } of stops) {
      expect(x, id).toBeGreaterThan(area.left);
      expect(x, id).toBeLessThan(area.right);
      expect(y, id).toBeGreaterThan(area.top);
      expect(y, id).toBeLessThan(area.bottom);
      expect(radius, id).toBeGreaterThan(0);
    }
  });
});
