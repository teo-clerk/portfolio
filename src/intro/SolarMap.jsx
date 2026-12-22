import { useEffect, useMemo, useRef } from 'react';

import { resolveDeepLink } from '../commands/deepLink';
import { cvData } from '../data/cvData';
import { EARTH_PROJECT, FEATURED_PROJECTS } from '../data/featuredProjects';
import { useLatestRef } from '../hooks/useLatestRef';
import { escapeHtml } from '../utils/escapeHtml';
import { toSemantic, withoutItems, wrapList } from '../utils/sectionHtml';
import FeaturedProjects from './FeaturedProjects';
import { layoutLabels } from './labelLayout';
import { findStop, neighbourStop, STOPS, stopCommand } from './stops';

import './solarMap.css';

/**
 * A clickable terminal command inside a panel becomes a button that docks and
 * runs it, but only if it is a command a link may run (the same allow-list as
 * `?cmd=`). Anything else is left as plain text.
 */
const commandButton = (cmd, label) =>
  resolveDeepLink(cmd) ? `<button type="button" class="map-cmd" data-cmd="${escapeHtml(cmd)}">${label}</button>` : label;

/**
 * Panel markup for one CV section. The source is this site's own static
 * cvData (no visitor input reaches it), cleaned by the same function as the
 * /cv page.
 */
const sectionMarkup = (key, hiddenItems = []) =>
  wrapList(withoutItems(toSemantic(cvData[key] ?? '', { command: commandButton }), hiddenItems));

/** Projects the Mars panel shows above the list, so the list leaves them out. */
const FEATURED_NAMES = [EARTH_PROJECT, ...FEATURED_PROJECTS.map((project) => project.match)];

const STOP_IDS = STOPS.map((stop) => stop.id);
const LABEL_RING_MIN = 9;
const LABEL_RING_MAX = 140;
/** Names keep this far from the screen's edges and the bars above and below. */
const LABEL_EDGE = 10;
const ringSize = (radius) => Math.min(LABEL_RING_MAX, Math.max(LABEL_RING_MIN, radius));

/** The order in which names pick their place: the crowded middle first, then outwards. */
const LABEL_ORDER = ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'];

const pad = (value) => String(value).padStart(2, '0');

/**
 * The solar-system map's HTML layer: a top bar, a strip with one button per
 * stop, labels that follow the planets, and the panel for the selected stop.
 * The 3D scene owns the camera; this component only reports choices back.
 *
 * Keyboard: Tab moves through the strip, Enter opens a stop, ← / → step
 * between stops, Esc closes the panel and then the map.
 *
 * @param {{
 *   stopId: string | null,
 *   onSelect: (id: string) => void,
 *   onClose: () => void,
 *   onExit: () => void,
 *   onDock: (command: string | null) => void,
 *   registerLabels: (listener: ((labels: { id: string, x: number, y: number, radius: number, visible: boolean }[]) => void) | null) => void,
 *   isFlat?: boolean,
 * }} props `isFlat`: there is no 3D scene behind the map; a drawn disc stands in for the planet.
 */
const SolarMap = ({ stopId, onSelect, onClose, onExit, onDock, registerLabels, isFlat = false }) => {
  const labelRefs = useRef(new Map());
  const stripRefs = useRef(new Map());
  const headingRef = useRef(null);
  const barRef = useRef(null);
  const navRef = useRef(null);
  const previousStopRef = useRef(null);

  const stop = stopId ? findStop(stopId) : null;
  // Read out by the live region whenever it changes.
  const announcement = stop
    ? `${stop.name}: ${stop.sections.map((section) => section.title).join(', ')}.`
    : 'Solar system map. Nine stops, one per part of the CV. Left and right arrow keys move between them, Escape goes back.';
  const markup = useMemo(
    () =>
      stop
        ? Object.fromEntries(
            stop.sections.map(({ key }) => [key, sectionMarkup(key, stop.hasFeaturedProjects ? FEATURED_NAMES : [])])
          )
        : {},
    [stop]
  );

  const stopIdRef = useLatestRef(stopId);
  const onSelectRef = useLatestRef(onSelect);
  const onCloseRef = useLatestRef(onClose);
  const onExitRef = useLatestRef(onExit);

  // Labels follow the planets every frame. The scene writes their positions
  // straight to the DOM, so React does not re-render sixty times a second.
  useEffect(() => {
    // Text sizes and free space only change with the window or the font, so
    // the per-frame work never reads layout.
    const sizes = new Map();
    let bounds = { left: 0, right: 0, top: 0, bottom: 0 };
    let slots = new Map();
    let places = new Map();
    const measure = () => {
      for (const [id, node] of labelRefs.current) {
        const text = node.querySelector('.map-label-text strong');
        sizes.set(id, { width: text.offsetWidth, height: text.offsetHeight });
      }
      bounds = {
        left: LABEL_EDGE,
        right: window.innerWidth - LABEL_EDGE,
        top: barRef.current.getBoundingClientRect().bottom + LABEL_EDGE,
        bottom: navRef.current.getBoundingClientRect().top - LABEL_EDGE,
      };
    };
    measure();
    window.addEventListener('resize', measure);
    document.fonts?.addEventListener?.('loadingdone', measure);

    registerLabels((labels) => {
      const visible = labels.filter((label) => label.visible);
      if (visible.length > 0) {
        const shown = visible
          .map((label) => ({ ...label, radius: ringSize(label.radius), ...sizes.get(label.id) }))
          .sort((a, b) => LABEL_ORDER.indexOf(a.id) - LABEL_ORDER.indexOf(b.id));
        places = layoutLabels(shown, bounds, slots);
        slots = new Map([...places].map(([id, { slot }]) => [id, slot]));
      }
      for (const label of labels) {
        const node = labelRefs.current.get(label.id);
        if (!node) continue;
        // Names glide to a new place, but never from a stale one as they appear.
        node.dataset.settled = label.visible ? node.dataset.visible : 'false';
        node.dataset.visible = label.visible ? 'true' : 'false';
        if (!label.visible) continue;
        const place = places.get(label.id);
        node.style.transform = `translate3d(${label.x.toFixed(1)}px, ${label.y.toFixed(1)}px, 0)`;
        node.style.setProperty('--ring', `${ringSize(label.radius).toFixed(1)}px`);
        node.dataset.crowded = place ? 'false' : 'true';
        if (!place) continue;
        node.style.setProperty('--dx', `${place.dx.toFixed(1)}px`);
        node.style.setProperty('--dy', `${place.dy.toFixed(1)}px`);
      }
    });
    return () => {
      window.removeEventListener('resize', measure);
      document.fonts?.removeEventListener?.('loadingdone', measure);
      registerLabels(null);
    };
  }, [registerLabels]);

  useEffect(() => {
    stripRefs.current.get(STOP_IDS[0])?.focus({ preventScroll: true });
  }, []);

  // Focus follows the panel: its heading when a stop opens, the stop's own
  // strip button when the panel closes.
  useEffect(() => {
    if (stopId) {
      headingRef.current?.focus({ preventScroll: true });
    } else if (previousStopRef.current) {
      stripRefs.current.get(previousStopRef.current)?.focus({ preventScroll: true });
    }
    previousStopRef.current = stopId;
  }, [stopId]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (stopIdRef.current) onCloseRef.current();
        else onExitRef.current();
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        onSelectRef.current(neighbourStop(stopIdRef.current, event.key === 'ArrowRight' ? 1 : -1).id);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stopIdRef, onSelectRef, onCloseRef, onExitRef]);

  const handleBodyClick = (event) => {
    const button = event.target.closest?.('[data-cmd]');
    if (!button) return;
    const command = resolveDeepLink(button.dataset.cmd);
    if (command) onDock(command);
  };

  const index = stop ? STOP_IDS.indexOf(stop.id) : -1;
  const previous = stop ? neighbourStop(stop.id, -1) : null;
  const next = stop ? neighbourStop(stop.id, 1) : null;

  return (
    <div className="map" data-stop={stopId ?? undefined} data-flat={isFlat ? 'true' : undefined}>
      {isFlat && stop && (
        <div className="map-disc" data-body={stop.id} style={{ '--tint': stop.color }} aria-hidden="true" />
      )}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {/* Pointer shortcuts only: the strip below is the keyboard and screen-reader path. */}
      <div className="map-labels" aria-hidden="true">
        {STOPS.map((entry) => (
          <button
            key={entry.id}
            ref={(node) => {
              if (node) labelRefs.current.set(entry.id, node);
              else labelRefs.current.delete(entry.id);
            }}
            type="button"
            tabIndex={-1}
            className="map-label"
            data-visible="false"
            style={{ '--tint': entry.color }}
            onClick={() => onSelect(entry.id)}
          >
            <span className="map-label-ring" />
            <span className="map-label-text">
              <strong>{entry.name}</strong>
              <span>{entry.tagline}</span>
            </span>
          </button>
        ))}
      </div>

      <header ref={barRef} className="map-bar">
        <button type="button" className="map-btn map-btn--ghost" onClick={onExit}>
          <span aria-hidden="true">←</span> Back to orbit
        </button>
        <p className="map-title">
          The solar system <span>{isFlat ? 'still version' : 'not to scale'}</span>
        </p>
        <button type="button" className="map-btn map-btn--primary" onClick={() => onDock(null)}>
          Enter terminal
        </button>
      </header>

      <nav ref={navRef} className="map-strip" aria-label="Stops in the solar system">
        <ol>
          {STOPS.map((entry, position) => (
            <li key={entry.id}>
              <button
                ref={(node) => {
                  if (node) stripRefs.current.set(entry.id, node);
                  else stripRefs.current.delete(entry.id);
                }}
                type="button"
                className="map-stop"
                aria-current={entry.id === stopId ? 'true' : undefined}
                style={{ '--tint': entry.color }}
                onClick={() => onSelect(entry.id)}
              >
                <span className="map-stop-index" aria-hidden="true">
                  {pad(position + 1)}
                </span>
                <span className="map-stop-name">{entry.name}</span>
                {/* The first section only: the full list made the strip wider than most screens. */}
                <span className="map-stop-section">{entry.stripLabel ?? entry.sections[0].title}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      {stop && (
        <section className="map-panel" aria-labelledby="map-panel-title" style={{ '--tint': stop.color }}>
          <header className="map-panel-head">
            <p className="map-panel-kicker">
              <span>{pad(index + 1)} / {pad(STOPS.length)}</span> {stop.name}
            </p>
            {/* One section: its name. Several: the stop's tagline, with a heading per section below. */}
            <h2 id="map-panel-title" ref={headingRef} tabIndex={-1}>
              {stop.sections.length === 1 ? stop.sections[0].title : stop.tagline}
            </h2>
            <button type="button" className="map-panel-close" onClick={onClose} aria-label="Close panel">
              <span aria-hidden="true">×</span>
            </button>
          </header>

          {/* Keyed by stop, so a new panel starts at the top instead of keeping the last one's scroll. */}
          <div key={stop.id} className="map-panel-body" onClick={handleBodyClick}>
            {stop.hasFeaturedProjects && <FeaturedProjects onSelect={onSelect} />}
            {stop.sections.map((section) => (
              <article key={section.key} className="map-section">
                {stop.sections.length > 1 && <h3>{section.title}</h3>}
                {stop.hasFeaturedProjects && <h3>More projects</h3>}
                <div className="map-section-body" dangerouslySetInnerHTML={{ __html: markup[section.key] }} />
              </article>
            ))}
          </div>

          <footer className="map-panel-foot">
            <button type="button" className="map-btn map-btn--primary map-open" onClick={() => onDock(stopCommand(stop))}>
              Open in terminal <kbd>{stopCommand(stop)}</kbd>
            </button>
            <div className="map-panel-nav">
              <button type="button" className="map-btn map-btn--ghost" onClick={() => onSelect(previous.id)} aria-label={`Previous stop: ${previous.name}`}>
                <span aria-hidden="true">‹</span> {previous.name}
              </button>
              <button type="button" className="map-btn map-btn--ghost" onClick={() => onSelect(next.id)} aria-label={`Next stop: ${next.name}`}>
                {next.name} <span aria-hidden="true">›</span>
              </button>
            </div>
          </footer>
        </section>
      )}
    </div>
  );
};

export default SolarMap;
