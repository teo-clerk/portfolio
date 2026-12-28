import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { FEATURED_PROJECTS } from '../src/data/featuredProjects.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEAD_HOST = 'terra-incerta.' + 'vercel.app';
const TEXT_EXTENSIONS = new Set(['.js', '.jsx', '.mjs', '.json', '.css', '.html', '.txt', '.xml', '.webmanifest']);

const walkTextFiles = (dir) => {
  if (!existsSync(dir)) return [];
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkTextFiles(full));
    } else if (TEXT_EXTENSIONS.has(extname(entry.name))) {
      results.push(full);
    }
  }
  return results;
};

describe('links', () => {
  it('contains no references to the retired terra-incerta host', () => {
    const files = [
      ...['src', 'scripts', 'api', 'public'].flatMap((dir) => walkTextFiles(join(ROOT, dir))),
      ...['index.html', 'README.md']
        .map((name) => join(ROOT, name))
        .filter((file) => existsSync(file)),
    ];

    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      expect(readFileSync(file, 'utf8'), rel).not.toContain(DEAD_HOST);
    }
  });

  it('points FEATURED_PROJECTS terra-incerta to GitHub Pages', () => {
    const terra = FEATURED_PROJECTS.find((p) => p.id === 'terra-incerta');
    expect(terra?.url).toBe('https://teo-clerk.github.io/terra-incerta/');
  });
});
