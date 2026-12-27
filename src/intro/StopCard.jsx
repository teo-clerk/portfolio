import FeaturedProjects from './FeaturedProjects';
import { findStop, neighbourStop } from './stops';

/**
 * Where the visitor is: the planet, the sections it holds (each one runs its
 * command in the terminal), and the way on or back. Earth and Mars also
 * show their projects as pictures, which a terminal cannot.
 *
 * @param {{
 *   stopId: string,
 *   section: string | null,
 *   onSelect: (id: string) => void,
 *   onRun: (command: string) => void,
 *   onClose: () => void,
 * }} props `section` is the section the terminal is showing.
 */
const StopCard = ({ stopId, section, onSelect, onRun, onClose }) => {
  const stop = findStop(stopId);
  const previous = neighbourStop(stopId, -1);
  const next = neighbourStop(stopId, 1);

  return (
    <section className="stop-card" aria-label={`${stop.name}: ${stop.tagline}`} style={{ '--tint': stop.color }}>
      {stop.hasFeaturedProjects && <FeaturedProjects stopId={stopId} />}
      <div className="stop-card-row" data-sections={stop.sections.length}>
        <p className="stop-card-title">
          <strong>{stop.name}</strong>
          <span>{stop.tagline}</span>
        </p>
        {stop.sections.length > 1 && (
          <div className="stop-card-sections">
            {stop.sections.map(({ key, title }) => (
              <button key={key} type="button" className="deck-btn" aria-pressed={key === section} onClick={() => onRun(key)}>
                {title}
              </button>
            ))}
          </div>
        )}
        <div className="stop-card-nav">
          <button type="button" className="deck-btn deck-btn--icon stop-card-step" onClick={() => onSelect(previous.id)} aria-label={`Previous planet: ${previous.name}`}>
            <span aria-hidden="true">‹</span>
          </button>
          <button type="button" className="deck-btn" onClick={onClose}>
            All planets
          </button>
          <button type="button" className="deck-btn deck-btn--icon stop-card-step" onClick={() => onSelect(next.id)} aria-label={`Next planet: ${next.name}`}>
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>
    </section>
  );
};

export default StopCard;
