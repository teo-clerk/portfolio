import { describe, it, expect } from 'vitest';
import { chunkEnd } from '../src/utils/typeChunk.js';

const SAMPLES = [
  'Play Snake 🐍',
  'Enter the Matrix 🕶️',
  'family 👨‍👩‍👧 ok',
  '1️⃣ first',
  'plain text',
];

const isLowSurrogate = (code) => code >= 0xdc00 && code <= 0xdfff;
const isHighSurrogate = (code) => code >= 0xd800 && code <= 0xdbff;

describe('chunkEnd', () => {
  for (const sample of SAMPLES) {
    for (let size = 1; size <= 8; size += 1) {
      it(`slices ${JSON.stringify(sample)} cleanly at size ${size}`, () => {
        const slices = [];
        let i = 0;
        let steps = 0;

        while (i < sample.length) {
          steps += 1;
          expect(steps).toBeLessThanOrEqual(sample.length + 1);

          const end = chunkEnd(sample, i, size);
          expect(end).toBeGreaterThan(i);
          expect(end).toBeLessThanOrEqual(sample.length);

          const slice = sample.slice(i, end);
          const first = slice.charCodeAt(0);
          const last = slice.charCodeAt(slice.length - 1);

          expect(isLowSurrogate(first)).toBe(false);
          expect(first).not.toBe(0xfe0f);
          expect(first).not.toBe(0x200d);

          expect(isHighSurrogate(last)).toBe(false);
          expect(last).not.toBe(0x200d);

          slices.push(slice);
          i = end;
        }

        expect(slices.join('')).toBe(sample);
      });
    }
  }
});
