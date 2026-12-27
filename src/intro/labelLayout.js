/**
 * Places the planets' names in the map so that no name ever covers another
 * name, a planet, or the controls. Pure geometry, no DOM (unit-tested).
 */

/** Where a name may sit around its planet, in order of preference (unit vectors, y down). */
const DIAGONAL = Math.SQRT1_2;
const SIDES = Object.freeze([
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [DIAGONAL, -DIAGONAL],
  [DIAGONAL, DIAGONAL],
  [-DIAGONAL, -DIAGONAL],
  [-DIAGONAL, DIAGONAL],
]);
/** Extra distance to try, in pixels, once every side is taken up close. */
const REACH = Object.freeze([0, 14, 30, 50]);
/** Space between a planet and its name, and around every name. */
const GAP = 10;
const MARGIN = 4;

const boxesOverlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const boxHitsDisc = (box, disc) => {
  const dx = disc.x - Math.max(box.left, Math.min(disc.x, box.right));
  const dy = disc.y - Math.max(box.top, Math.min(disc.y, box.bottom));
  return dx * dx + dy * dy < disc.radius * disc.radius;
};

/** Offset of a name's centre from its planet's centre for one candidate slot. */
const slotOffset = (label, slot) => {
  const [sx, sy] = SIDES[slot % SIDES.length];
  const reach = label.radius + GAP + REACH[Math.floor(slot / SIDES.length)];
  return { dx: sx * (reach + label.width / 2), dy: sy * (reach + label.height / 2) };
};

const SLOTS = Object.freeze(Array.from({ length: SIDES.length * REACH.length }, (_, index) => index));

/**
 * @param {readonly { id: string, x: number, y: number, radius: number, width: number, height: number }[]} labels
 *   Planet centres and ring radii on screen, and the size of each name, in pixels.
 *   Earlier entries choose first.
 * @param {{ left: number, right: number, top: number, bottom: number }} bounds Names stay inside.
 * @param {{ maxReach?: number }} [options] The furthest a name may move out, in
 *   pixels. In a small space a far name reads as its neighbour's.
 * @param {ReadonlyMap<string, number>} [previous] The slots of the last call: a
 *   name keeps its place while that place is free, so names do not flicker.
 * @returns {Map<string, { slot: number, dx: number, dy: number }>} A planet
 *   missing from the map has no free place; hide its name.
 */
export const layoutLabels = (labels, bounds, previous = new Map(), { maxReach = Infinity } = {}) => {
  const slots = SLOTS.filter((slot) => REACH[Math.floor(slot / SIDES.length)] <= maxReach);
  const placed = [];
  const result = new Map();

  const boxFor = (label, slot) => {
    const { dx, dy } = slotOffset(label, slot);
    const x = label.x + dx;
    const y = label.y + dy;
    return {
      left: x - label.width / 2 - MARGIN,
      right: x + label.width / 2 + MARGIN,
      top: y - label.height / 2 - MARGIN,
      bottom: y + label.height / 2 + MARGIN,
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
    const order = kept === undefined ? slots : [kept, ...slots.filter((slot) => slot !== kept)];
    const slot = order.find((candidate) => isFree(boxFor(label, candidate)));
    if (slot === undefined) continue;
    placed.push(boxFor(label, slot));
    result.set(label.id, { slot, ...slotOffset(label, slot) });
  }
  return result;
};
