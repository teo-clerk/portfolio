import { useEffect, useRef } from 'react';

import { useLatestRef } from '../hooks/useLatestRef';
import { glideOffset, layoutLabels, leaderLine } from './labelLayout';
import { STOPS } from './stops';

const LABEL_RING_MIN = 9;
const LABEL_RING_MAX = 140;
/** Names keep this far from the edges of the free part of the screen. */
const LABEL_EDGE = 6;
/** The ring is drawn this far outside its planet. */
const RING_PADDING = 6;
/** A free area narrower than this (phones) gets tighter spacing, so all the names still fit. */
const SMALL_AREA_PX = 560;
const SMALL_AREA = Object.freeze({ gap: 6, margin: 2 });
const SMALL_RING_PADDING = 3;
/** How fast a name glides to a new side: two thirds of the way in this many milliseconds. */
const GLIDE_MS = 110;
const NO_OFFSET = Object.freeze({ dx: 0, dy: 0 });
const ringSize = (radius) => Math.min(LABEL_RING_MAX, Math.max(LABEL_RING_MIN, radius));

/** The order in which names pick their place: the crowded middle first, then outwards. */
const LABEL_ORDER = ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];

/**
 * A name on every planet, saying which part of the CV it holds. With the live
 * scene the names follow the planets; over the still image they sit on the
 * planets in the picture, so clicking a planet works without WebGL too.
 *
 * Pointer shortcuts only: the planet strip is the keyboard and screen-reader
 * path. That is why these are not buttons: a click on a button moves the focus
 * to it, and the focus must never land in something hidden from screen readers.
 *
 * @param {{
 *   areaRef: { current: HTMLElement | null },
 *   stopId: string | null,
 *   onSelect: (id: string) => void,
 *   registerLabels: (listener: Function | null) => void,
 *   isLive: boolean,
 *   getStillPoints: () => { id: string, x: number, y: number, radius: number }[],
 * }} props `areaRef` is the free part of the screen; names stay inside it.
 *   `getStillPoints` says where the planets are in the still image, in pixels.
 */
const PlanetLabels = ({ areaRef, stopId, onSelect, onHover, registerHover, registerLabels, isLive, getStillPoints }) => {
  const labelRefs = useRef(new Map());
  const getStillPointsRef = useLatestRef(getStillPoints);

  useEffect(() => {
    if (!registerHover) return undefined;
    const applyHover = (hoveredId) => {
      for (const [id, node] of labelRefs.current) {
        if (id === hoveredId) node.dataset.hovered = 'true';
        else delete node.dataset.hovered;
      }
    };
    registerHover(applyHover);
    return () => registerHover(null);
  }, [registerHover]);

  // Positions are written straight to the DOM, so React does not re-render
  // sixty times a second. Text sizes and free space only change with the
  // layout or the font, so the per-frame work never reads layout.
  useEffect(() => {
    const nodes = labelRefs.current;
    const sizes = new Map();
    let bounds = { left: 0, right: 0, top: 0, bottom: 0 };
    let slots = new Map();
    let options = {};
    let ringPadding = RING_PADDING;
    const offsets = new Map();
    let lastPlacedAt = 0;

    const place = (labels) => {
      const now = performance.now();
      const step = isLive ? 1 - Math.exp((lastPlacedAt - now) / GLIDE_MS) : 1;
      lastPlacedAt = now;
      const shown = labels
        .filter((label) => label.visible)
        .map((label) => ({ ...label, radius: ringSize(label.radius), ...sizes.get(label.id) }))
        .sort((a, b) => LABEL_ORDER.indexOf(a.id) - LABEL_ORDER.indexOf(b.id));
      const places = layoutLabels(shown, bounds, slots, options);
      if (shown.length > 0) slots = new Map([...places].map(([id, { slot }]) => [id, slot]));

      for (const { id, visible } of labels) {
        const node = labelRefs.current.get(id);
        if (!node) continue;
        node.dataset.visible = visible ? 'true' : 'false';
        if (!visible) offsets.delete(id);
      }
      for (const label of shown) {
        const node = labelRefs.current.get(label.id);
        if (!node) continue;
        const spot = places.get(label.id);
        // Names glide to a new side, but never from a stale one as they appear.
        // One without a free place stays where it was, for when it is hovered.
        const from = offsets.get(label.id) ?? spot ?? NO_OFFSET;
        const offset = glideOffset(label, from, spot ?? from, bounds, step);
        offsets.set(label.id, offset);
        const ring = label.radius + ringPadding;
        const leader = leaderLine(label, offset, ring);
        node.dataset.crowded = spot ? 'false' : 'true';
        node.style.transform = `translate3d(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px, 0)`;
        node.style.setProperty('--ring', `${ring.toFixed(1)}px`);
        node.style.setProperty('--dx', `${offset.dx.toFixed(1)}px`);
        node.style.setProperty('--dy', `${offset.dy.toFixed(1)}px`);
        node.style.setProperty('--leader', `${leader.length.toFixed(1)}px`);
        node.style.setProperty('--leader-angle', `${leader.angle.toFixed(3)}rad`);
      }
    };

    const measure = () => {
      for (const [id, node] of labelRefs.current) {
        const text = node.querySelector('.planet-label-text');
        sizes.set(id, { width: text.offsetWidth, height: text.offsetHeight });
      }
      const area = areaRef.current.getBoundingClientRect();
      const isSmall = area.width < SMALL_AREA_PX;
      options = isSmall ? SMALL_AREA : {};
      ringPadding = isSmall ? SMALL_RING_PADDING : RING_PADDING;
      bounds = {
        left: area.left + LABEL_EDGE,
        right: area.right - LABEL_EDGE,
        top: area.top + LABEL_EDGE,
        bottom: area.bottom - LABEL_EDGE,
      };
      if (!isLive) place(getStillPointsRef.current().map((point) => ({ ...point, visible: true })));
    };

    const observer = new ResizeObserver(measure);
    observer.observe(areaRef.current);
    document.fonts?.addEventListener?.('loadingdone', measure);
    measure();
    if (isLive) registerLabels(place);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', measure);
      if (isLive) registerLabels(null);
      // Names placed on the still image must not stay behind over the live scene.
      for (const node of nodes.values()) node.dataset.visible = 'false';
    };
  }, [areaRef, registerLabels, isLive, getStillPointsRef]);

  return (
    <div className="planet-labels" aria-hidden="true">
      {STOPS.map((stop) => (
        <div
          key={stop.id}
          ref={(node) => {
            if (node) labelRefs.current.set(stop.id, node);
            else labelRefs.current.delete(stop.id);
          }}
          className="planet-label"
          data-visible="false"
          data-selected={stop.id === stopId ? 'true' : undefined}
          style={{ '--tint': stop.color }}
          onClick={() => onSelect(stop.id)}
          onPointerEnter={() => onHover?.(stop.id)}
          onPointerLeave={() => onHover?.(null)}
        >
          <span className="planet-label-leader" />
          <span className="planet-label-ring" />
          <span className="planet-label-text">
            <strong>{stop.stripLabel ?? stop.sections[0].title}</strong>
            <span>{stop.name}</span>
          </span>
        </div>
      ))}
    </div>
  );
};

export default PlanetLabels;
