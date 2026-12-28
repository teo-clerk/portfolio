/**
 * Where the next slice of typed text ends: `size` UTF-16 units on, or a little
 * further where that would cut an emoji in two (half of one is drawn as "\uFFFD").
 *
 * @param {string} text
 * @param {number} start
 * @param {number} size
 * @returns {number}
 */
export const chunkEnd = (text, start, size) => {
  if (start >= text.length) return text.length;
  let end = Math.min(text.length, start + Math.max(1, size));
  while (end < text.length) {
    const next = text.charCodeAt(end);
    const prev = text.charCodeAt(end - 1);
    const cuts =
      (next >= 0xdc00 && next <= 0xdfff) ||
      (next >= 0xfe00 && next <= 0xfe0f) ||
      next === 0x200d ||
      next === 0x20e3 ||
      prev === 0x200d;
    if (!cuts) break;
    end += 1;
  }
  return end;
};
