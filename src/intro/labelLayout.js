/**
 * Places the planets' names in the map so that no name ever covers another
 * name, a planet, or the controls. Pure geometry, no DOM (unit-tested).
 */

const direction = (sixteenth) => Object.freeze([Math.cos((sixteenth * Math.PI) / 8), Math.sin((sixteenth * Math.PI) / 8)]);
/** Where a name may sit around its planet, in order of preference: sixteenths of a turn from the right (unit vectors, y down). */
const SIDES = Object.freeze([0, 8, 4, 12, 14, 2, 10, 6, 15, 1, 9, 7, 13, 3, 11, 5].map(direction));
/** Extra distance to try, in pixels, once every side is taken up close. */
const REACH = Object.freeze([0, 10, 20, 32, 46, 62]);
/** Space between a planet and its name, and around every name. */
const GAP = 10;
const MARGIN = 4;
/** A name closer to its ring than this needs no line to say whose it is. */
const LEADER_MIN = 8;
const LEADER_END_GAP = 2;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const boxesOverlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const boxHitsDisc = (box, disc) => {
  const dx = disc.x - Math.max(box.left, Math.min(disc.x, box.right));
  const dy = disc.y - Math.max(box.top, Math.min(disc.y, box.bottom));
  return dx * dx + dy * dy < disc.radius * disc.radius;
};

/** Offset of a name's centre from its planet's centre for one candidate slot. */
const slotOffset = (label, slot, gap) => {
  const [sx, sy] = SIDES[slot % SIDES.length];
  const reach = label.radius + gap + REACH[Math.floor(slot / SIDES.length)];
  return { dx: sx * (reach + label.width / 2), dy: sy * (reach + label.height / 2) };
};

const SLOTS = Object.freeze(Array.from({ length: SIDES.length * REACH.length }, (_, index) => index));

/**
 * @param {readonly { id: string, x: number, y: number, radius: number, width: number, height: number }[]} labels
 *   Planet centres and ring radii on screen, and the size of each name, in pixels.
 *   Earlier entries choose first.
 * @param {{ left: number, right: number, top: number, bottom: number }} bounds Names stay inside.
 * @param {{ gap?: number, margin?: number }} [options] Tighter spacing for a small space, where every pixel counts.
 * @param {ReadonlyMap<string, number>} [previous] The slots of the last call: a
 *   name keeps its place while that place is free, so names do not flicker.
 * @returns {Map<string, { slot: number, dx: number, dy: number }>} A planet
 *   missing from the map has no free place; hide its name.
 */
export const layoutLabels = (labels, bounds, previous = new Map(), { gap = GAP, margin = MARGIN } = {}) => {
  const placed = [];
  const result = new Map();

  const boxFor = (label, slot) => {
    const { dx, dy } = slotOffset(label, slot, gap);
    const x = label.x + dx;
    const y = label.y + dy;
    return {
      left: x - label.width / 2 - margin,
      right: x + label.width / 2 + margin,
      top: y - label.height / 2 - margin,
      bottom: y + label.height / 2 + margin,
    };
  };
  const isFree = (box) =>
    box.left >= bounds.left &&
    box.right <= bounds.right &&
    box.top >= bounds.top &&
    box.bottom <= bounds.bottom &&
    !placed.some((other) => boxesOverlap(box, other)) &&
    !labels.some((disc) => boxHitsDisc(box, disc));

  for (const label of labels) {
    const kept = previous.get(label.id);
    const order = kept === undefined ? SLOTS : [kept, ...SLOTS.filter((slot) => slot !== kept)];
    const slot = order.find((candidate) => isFree(boxFor(label, candidate)));
    if (slot === undefined) continue;
    placed.push(boxFor(label, slot));
    result.set(label.id, { slot, ...slotOffset(label, slot, gap) });
  }
  return result;
};

/**
 * One step of a name's way to its place. Whatever the planet does meanwhile
 * (someone may be dragging the whole system), the name stays inside the bounds.
 *
 * @param {{ x: number, y: number, width: number, height: number }} label
 * @param {{ dx: number, dy: number }} from
 * @param {{ dx: number, dy: number }} to
 * @param {{ left: number, right: number, top: number, bottom: number }} bounds
 * @param {number} step 0 stays, 1 arrives.
 * @returns {{ dx: number, dy: number }}
 */
export const glideOffset = ({ x, y, width, height }, from, to, bounds, step) => ({
  dx: clamp(from.dx + (to.dx - from.dx) * step, bounds.left + width / 2 - x, bounds.right - width / 2 - x),
  dy: clamp(from.dy + (to.dy - from.dy) * step, bounds.top + height / 2 - y, bounds.bottom - height / 2 - y),
});

/**
 * The line from a planet's ring to a name that had to move further out.
 *
 * @param {{ width: number, height: number }} label
 * @param {{ dx: number, dy: number }} offset
 * @param {number} ring Radius of the ring as drawn.
 * @returns {{ angle: number, length: number }} `length` is 0 when the name is close enough without one.
 */
export const leaderLine = ({ width, height }, { dx, dy }, ring) => {
  const distance = Math.hypot(dx, dy);
  // How much of the way from the name's centre back to the planet is still inside the name.
  const covered = Math.min(width / 2 / Math.abs(dx), height / 2 / Math.abs(dy), 1);
  const length = distance * (1 - covered) - ring - LEADER_END_GAP;
  return { angle: Math.atan2(dy, dx), length: length >= LEADER_MIN ? length : 0 };
};
