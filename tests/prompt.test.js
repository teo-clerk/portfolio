import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PROMPT } from '../src/utils/prompt.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(ROOT, 'src');

const walkJsFiles = (dir) => {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkJsFiles(full));
    } else if (/\.jsx?$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
};

describe('prompt', () => {
  it('exports the expected PROMPT string', () => {
    expect(PROMPT).toBe('visitor@teoclerici:~$');
  });

  it('keeps the visitor@teoclerici literal only in src/utils/prompt.js', () => {
    const files = walkJsFiles(SRC_DIR);
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const rel = relative(ROOT, file).replace(/\\/g, '/');
      if (rel === 'src/utils/prompt.js') continue;
      const content = readFileSync(file, 'utf8');
      expect(content, rel).not.toContain('visitor@teoclerici');
    }
  });
});
