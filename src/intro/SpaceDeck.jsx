import { useCallback, useEffect, useRef, useState } from 'react';

import Terminal from '../components/Terminal';
import { useLatestRef } from '../hooks/useLatestRef';
import { computePosterZoom, coverPoints, PORTRAIT_MEDIA, POSTER_DOCK_MS, SCENE_DOCK_MS } from './introState';
import { computeMagneticOffset, lerp } from './mouseMath';
import PlanetLabels from './PlanetLabels';
import PlanetStrip from './PlanetStrip';
import { POSTER_META } from './posterMeta';
import StopCard from './StopCard';
import { findStop, stopCommand, stopForCommand } from './stops';
import { useOrbitScene } from './useOrbitScene';

import orbitLandscape from './assets/orbit-poster-landscape.webp';
import orbitPortrait from './assets/orbit-poster-portrait.webp';
import systemLandscapeAvif from './assets/system-poster-landscape.avif';
import systemLandscapeWebp from './assets/system-poster-landscape.webp';
import systemPortraitAvif from './assets/system-poster-portrait.avif';
import systemPortraitWebp from './assets/system-poster-portrait.webp';

import './spaceDeck.css';
import './planets.css';

/** `object-position` of the still images in each composition (see .deck-poster in spaceDeck.css). */
const ANCHOR_LANDSCAPE = Object.freeze({ x: 0, y: 0.5 });
const ANCHOR_PORTRAIT = Object.freeze({ x: 0.5, y: 0 });

/** If the fly-in has not reported back this long after it should have, carry on anyway. */
const DOCK_GRACE_MS = 600;

const isInteractive = (target) => Boolean(target?.closest?.('a, button, input, textarea, select'));
const isPortraitScreen = () => window.matchMedia(PORTRAIT_MEDIA).matches;

/**
 * The whole site on one screen: the solar system, and the terminal docked
 * beside it. Every planet holds a part of the CV. Choosing one flies there and
 * runs its command in the terminal; running a CV command flies to its planet.
 * The buttons under the name are the way in for someone who types nothing.
 *
 * Behind it all is a still image on every device, with the live scene faded in
 * over it where the device can afford one. The planets in the still image can
 * be clicked as well.
 *
 * `exit` leaves the terminal for the orbit view: the retro workstation above
 * the Earth. Entering its monitor starts a fresh terminal.
 *
 * @param {{
 *   mode: 'scene' | 'poster' | 'static',
 *   quality: 'high' | 'lite',
 *   initialCommand: string | null,
 * }} props `initialCommand` is an already validated `?cmd=` command.
 */
const SpaceDeck = ({ mode, quality, initialCommand }) => {
  /** @type {['system' | 'orbit', Function]} */
  const [view, setView] = useState('system');
  /** What the terminal does when it mounts: first from the link, later from the way it was entered. */
  const [arrival, setArrival] = useState({ command: initialCommand, isShortcut: false, shouldFocus: false });
  const [stopId, setStopId] = useState(null);
  /** The command the terminal ran last: which button and which section are the current ones. */
  const [section, setSection] = useState(null);
  const [isDocking, setIsDocking] = useState(false);
  const [posterZoom, setPosterZoom] = useState(null);
  const [isExpanded, setIsExpanded] = useState(false);
  const [hasOverlay, setHasOverlay] = useState(false);

  const canvasRef = useRef(null);
  const backdropRef = useRef(null);
  const areaRef = useRef(null);
  const terminalRef = useRef(null);
  const enterRef = useRef(null);
  const cursorLightRef = useRef(null);
  const actionsRef = useRef(null);
  const hoverListenerRef = useRef(null);
  const timerRef = useRef(0);
  const isDockingRef = useRef(false);

  const registerHover = useCallback((listener) => {
    hoverListenerRef.current = listener;
  }, []);

  const scene = useOrbitScene({
    canvasRef,
    isEnabled: mode === 'scene',
    quality,
    startView: view === 'orbit' ? 'home' : 'map',
    // FloodFusion is built on Sentinel-1 radar: the satellite opens it.
    onActivate: (target) => dock(target === 'satellite' ? 'floodfusion' : null),
    onStopSelect: (id) => selectStop(id),
    onStopHover: (id) => hoverListenerRef.current?.(id),
  });
  const { isLive, exitMap, focusStop, setFrame, setPaused, setHoveredStop } = scene;

  const isOrbit = view === 'orbit';
  // A game or a full-screen effect gets the room it had before the planets moved in.
  const isTerminalLarge = isExpanded || hasOverlay;

  function flyTo(id) {
    setStopId(id);
    focusStop(id);
  }

  function run(command) {
    if (isOrbit) dock(command);
    else terminalRef.current?.run(command);
  }

  function selectStop(id) {
    if (isDocking) return;
    const command = stopCommand(findStop(id));
    // From the orbit view the way there is through the monitor; the command then flies on to the planet.
    if (!isOrbit) flyTo(id);
    run(command);
  }

  function showSystem() {
    // The card is about to go: hand its focus to the planet's button in the strip.
    if (document.activeElement?.closest('.stop-card')) document.querySelector('.planet-stop[aria-current="true"]')?.focus();
    setSection(null);
    flyTo(null);
  }

  /** A command ran in the terminal, typed or not: fly to the planet it belongs to. */
  function handleCommand(name) {
    setSection(name);
    const stop = stopForCommand(name);
    if (stop && stop.id !== stopId) flyTo(stop.id);
  }

  /** `exit`: out of the terminal, to the workstation above the Earth. */
  function undock() {
    // Never leave inside the event that asked for it. `exit` runs from an Enter
    // keydown, and the orbit view listens for Enter: the same key press would
    // dock straight back in.
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setIsExpanded(false);
      setHasOverlay(false);
      setStopId(null);
      setSection(null);
      setView('orbit');
      scene.exitMap();
    }, 0);
  }

  function dock(command = null) {
    if (!isOrbit || isDockingRef.current) return;
    isDockingRef.current = true;
    window.clearTimeout(timerRef.current);
    let isFinished = false;
    const finish = () => {
      if (isFinished) return;
      isFinished = true;
      isDockingRef.current = false;
      window.clearTimeout(timerRef.current);
      // With a mouse and no command, the visitor came to type.
      setArrival({ command, isShortcut: true, shouldFocus: command === null && window.matchMedia('(pointer: fine)').matches });
      setIsDocking(false);
      setPosterZoom(null);
      setView('system');
      scene.enterMap();
    };

    if (mode === 'static') {
      finish();
      return;
    }
    setIsDocking(true);

    const flight = isLive ? scene.dock() : null;
    if (flight) {
      flight.then(finish);
      // The fly-in is driven by animation frames, which stop in a hidden tab.
      timerRef.current = window.setTimeout(finish, (scene.getDockMs() ?? SCENE_DOCK_MS) + DOCK_GRACE_MS);
      return;
    }
    setPosterZoom(zoomIntoMonitor());
    timerRef.current = window.setTimeout(finish, POSTER_DOCK_MS);
  }

  function zoomIntoMonitor() {
    const meta = isPortraitScreen() ? POSTER_META.portrait : POSTER_META.landscape;
    const { clientWidth: width = 0, clientHeight: height = 0 } = backdropRef.current ?? {};
    // The orbit images are centred, unlike the system's (see spaceDeck.css).
    const anchor = isPortraitScreen() ? ANCHOR_PORTRAIT : undefined;
    return computePosterZoom({ viewport: { width, height }, image: meta, screen: meta.screen, anchor });
  }

  const getStillPoints = () => {
    const isPortrait = isPortraitScreen();
    const meta = isPortrait ? POSTER_META.systemPortrait : POSTER_META.systemLandscape;
    const { clientWidth: width = 0, clientHeight: height = 0 } = backdropRef.current ?? {};
    return coverPoints({
      viewport: { width, height },
      image: meta,
      anchor: isPortrait ? ANCHOR_PORTRAIT : ANCHOR_LANDSCAPE,
      points: meta.stops,
    });
  };

  // The scene frames the system in whatever room the page leaves between the
  // name, the planet strip and the terminal.
  useEffect(() => {
    const area = areaRef.current;
    const backdrop = backdropRef.current;
    const report = () => {
      const { left, top, width, height } = area.getBoundingClientRect();
      const { clientWidth, clientHeight } = backdrop;
      if (!clientWidth || !clientHeight || !width || !height) return;
      setFrame({ x: left / clientWidth, y: top / clientHeight, width: width / clientWidth, height: height / clientHeight });
    };
    const observer = new ResizeObserver(report);
    observer.observe(area);
    observer.observe(backdrop);
    report();
    return () => observer.disconnect();
  }, [setFrame]);

  // A planet chosen, or the terminal left, before the scene was ready: catch up now that it is.
  const stopIdRef = useLatestRef(stopId);
  const isOrbitRef = useLatestRef(isOrbit);
  useEffect(() => {
    if (!isLive) return;
    if (isOrbitRef.current) exitMap();
    else if (stopIdRef.current) focusStop(stopIdRef.current);
  }, [isLive, exitMap, focusStop, stopIdRef, isOrbitRef]);

  // Nothing to draw while a game or a full-screen effect is up.
  useEffect(() => setPaused(hasOverlay), [hasOverlay, setPaused]);

  const dockRef = useLatestRef(dock);
  const showSystemRef = useLatestRef(showSystem);
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === 'Escape' && stopIdRef.current && !document.querySelector('[role="dialog"]')) {
        showSystemRef.current();
        return;
      }
      if (event.key !== 'Enter' || !isOrbitRef.current) return;
      // A held key must never dock: `exit` is run with Enter.
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (isInteractive(event.target)) return;
      event.preventDefault();
      dockRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stopIdRef, showSystemRef, isOrbitRef, dockRef]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  // Soft radial cursor light behind the UI (fine pointer, no reduced-motion).
  useEffect(() => {
    const el = cursorLightRef.current;
    if (!el || isTerminalLarge) return undefined;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    const target = { x: -400, y: -400 };
    const cur = { x: -400, y: -400 };
    let raf = 0;
    let visible = false;

    const tick = () => {
      raf = 0;
      if (document.hidden) return;
      cur.x = lerp(cur.x, target.x, 0.14);
      cur.y = lerp(cur.y, target.y, 0.14);
      el.style.transform = `translate3d(${cur.x.toFixed(1)}px, ${cur.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
      if (Math.abs(target.x - cur.x) > 0.25 || Math.abs(target.y - cur.y) > 0.25) {
        raf = requestAnimationFrame(tick);
      }
    };

    const wake = () => {
      if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
    };

    const onMove = (e) => {
      target.x = e.clientX;
      target.y = e.clientY;
      if (!visible) {
        visible = true;
        cur.x = target.x;
        cur.y = target.y;
        el.style.opacity = '1';
      }
      wake();
    };

    const onLeave = () => {
      visible = false;
      el.style.opacity = '0';
    };

    const onVisibility = () => {
      if (document.hidden && raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.documentElement.addEventListener('mouseleave', onLeave);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointermove', onMove);
      document.documentElement.removeEventListener('mouseleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      if (raf) cancelAnimationFrame(raf);
      el.style.opacity = '0';
    };
  }, [isTerminalLarge]);

  // Subtle magnetic pull on primary recruiter action buttons (fine pointer only).
  useEffect(() => {
    const container = actionsRef.current;
    if (!container) return undefined;
    if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return undefined;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined;

    let activeBtn = null;
    const clearBtn = (btn) => {
      if (!btn) return;
      btn.style.removeProperty('--mag-x');
      btn.style.removeProperty('--mag-y');
    };

    const onMove = (e) => {
      const btn = e.target?.closest?.('.deck-btn');
      if (activeBtn && activeBtn !== btn) clearBtn(activeBtn);
      activeBtn = btn || null;
      if (!btn) return;
      const { x, y } = computeMagneticOffset(e.clientX, e.clientY, btn.getBoundingClientRect());
      btn.style.setProperty('--mag-x', `${x.toFixed(2)}px`);
      btn.style.setProperty('--mag-y', `${y.toFixed(2)}px`);
    };

    const onLeave = () => {
      clearBtn(activeBtn);
      activeBtn = null;
    };

    container.addEventListener('pointermove', onMove, { passive: true });
    container.addEventListener('pointerleave', onLeave);
    return () => {
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerleave', onLeave);
      clearBtn(activeBtn);
    };
  }, []);

  useEffect(() => {
    if (isOrbit) enterRef.current?.focus({ preventScroll: true });
  }, [isOrbit]);

  // The summary is the suggested way in until something is chosen; from then on
  // only the button whose content is showing stands out.
  const isSummarySuggested = !isOrbit && !stopId && section !== 'recruiter';
  const currentIf = (command) => (section === command ? 'true' : undefined);

  const handleToggleExpand = useCallback(() => setIsExpanded((current) => !current), []);

  const backdropStyle = posterZoom
    ? { transform: `translate(${posterZoom.translateX}px, ${posterZoom.translateY}px) scale(${posterZoom.scale})` }
    : undefined;

  return (
    <main
      className="deck"
      data-mode={mode}
      data-view={view}
      data-stop={stopId ?? undefined}
      data-expanded={isTerminalLarge ? 'true' : undefined}
      data-docking={isDocking ? 'true' : undefined}
    >
      <div className="deck-backdrop" ref={backdropRef} style={backdropStyle}>
        <picture aria-hidden="true">
          <source media={PORTRAIT_MEDIA} type="image/avif" srcSet={systemPortraitAvif} />
          <source media={PORTRAIT_MEDIA} type="image/webp" srcSet={systemPortraitWebp} />
          <source type="image/avif" srcSet={systemLandscapeAvif} />
          <img className="deck-poster" src={systemLandscapeWebp} alt="" decoding="async" fetchPriority="high" draggable="false" />
        </picture>
        {isOrbit && !isLive && (
          <picture aria-hidden="true">
            <source media={PORTRAIT_MEDIA} srcSet={orbitPortrait} />
            <img className="deck-poster deck-poster--orbit" src={orbitLandscape} alt="" decoding="async" draggable="false" />
          </picture>
        )}
        {mode === 'scene' && (
          <canvas ref={canvasRef} className="deck-canvas" data-live={isLive ? 'true' : undefined} aria-hidden="true" />
        )}
      </div>
      <div className="deck-scrim" aria-hidden="true" />
      <div ref={cursorLightRef} className="deck-cursor-light" aria-hidden="true" />

      {!isOrbit && (
        <PlanetLabels
          areaRef={areaRef}
          stopId={stopId}
          onSelect={selectStop}
          onHover={setHoveredStop}
          registerHover={registerHover}
          registerLabels={scene.setLabelListener}
          isLive={isLive}
          getStillPoints={getStillPoints}
        />
      )}

      <div className="deck-side" inert={isDocking || isTerminalLarge}>
        <header className="deck-head">
          <h1>Teo Clerici</h1>
          <p className="deck-role">AI &amp; Data Science student building AI for Earth observation and AI learning tools.</p>
          <div className="deck-actions" ref={actionsRef}>
            {isOrbit && (
              <button ref={enterRef} type="button" className="deck-btn deck-btn--primary" onClick={() => dock()}>
                Enter terminal
              </button>
            )}
            <button type="button" className={`deck-btn ${isSummarySuggested ? 'deck-btn--primary' : ''}`} aria-current={currentIf('recruiter')} onClick={() => run('recruiter')}>
              <span className="when-wide">60-second summary</span>
              <span className="when-narrow">Summary</span>
            </button>
            <button type="button" className="deck-btn" aria-current={currentIf('projects')} onClick={() => selectStop('mars')}>
              Projects
            </button>
            <button type="button" className="deck-btn" aria-current={currentIf('contact')} onClick={() => selectStop('mercury')}>
              Contact
            </button>
            <a className="deck-btn" href="/CV.pdf" download="Teo_Clerici_CV.pdf">
              <span className="when-wide">Download CV</span>
              <span className="when-narrow">CV (PDF)</span>
            </a>
            <a className="deck-link when-wide" href="/cv">
              Read it as a page
            </a>
          </div>
          <p className="deck-hint">
            {isOrbit ? 'Press Enter to go back into the terminal.' : 'Every planet holds a part of my CV. Pick one, or type in the terminal.'}
          </p>
        </header>

        <div className="deck-area" ref={areaRef} />

        {!isOrbit && stopId && (
          <StopCard stopId={stopId} section={section} onSelect={selectStop} onRun={run} onClose={showSystem} />
        )}
        {!isOrbit && <PlanetStrip stopId={stopId} onSelect={selectStop} />}
      </div>

      {!isOrbit && (
        <div className="deck-terminal">
          <Terminal
            ref={terminalRef}
            initialCommand={arrival.command}
            isInitialShortcut={arrival.isShortcut}
            shouldFocus={arrival.shouldFocus}
            onCommand={handleCommand}
            onUndock={undock}
            onOverlayChange={setHasOverlay}
            isExpanded={isExpanded}
            onToggleExpand={handleToggleExpand}
          />
        </div>
      )}

      {isExpanded && (
        <a href="/CV.pdf" download="Teo_Clerici_CV.pdf" className="download-cv-btn" aria-label="Download Teo Clerici's CV" title="Download CV (PDF)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" />
          </svg>
          <span className="download-cv-label">Download CV</span>
        </a>
      )}
    </main>
  );
};

export default SpaceDeck;
