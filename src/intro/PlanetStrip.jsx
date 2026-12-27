import { useRef } from 'react';

import { neighbourStop, STOPS } from './stops';

/**
 * One button per planet: the part of the CV it holds, and its name. This is
 * the keyboard and screen-reader path to everything a click on a planet does.
 * ← and → step between planets.
 *
 * @param {{ stopId: string | null, onSelect: (id: string) => void }} props
 */
const PlanetStrip = ({ stopId, onSelect }) => {
  const buttonRefs = useRef(new Map());

  const handleKeyDown = (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const focusedId = STOPS.find((stop) => buttonRefs.current.get(stop.id) === document.activeElement)?.id;
    const next = neighbourStop(focusedId ?? stopId, event.key === 'ArrowRight' ? 1 : -1);
    buttonRefs.current.get(next.id)?.focus({ preventScroll: true });
    onSelect(next.id);
  };

  return (
    <nav className="planet-strip" aria-label="The CV, by planet" onKeyDown={handleKeyDown}>
      <ol>
        {STOPS.map((stop) => (
          <li key={stop.id}>
            <button
              ref={(node) => {
                if (node) buttonRefs.current.set(stop.id, node);
                else buttonRefs.current.delete(stop.id);
              }}
              type="button"
              className="planet-stop"
              aria-current={stop.id === stopId ? 'true' : undefined}
              style={{ '--tint': stop.color }}
              onClick={() => onSelect(stop.id)}
            >
              <span className="planet-stop-section">{stop.stripLabel ?? stop.sections[0].title}</span>
              <span className="planet-stop-name">{stop.name}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
};

export default PlanetStrip;
