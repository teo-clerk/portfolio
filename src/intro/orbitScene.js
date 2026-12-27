/**
 * The 3D scene behind the terminal: the solar system, with a planet per part of
 * the CV, and, one long zoom in, a retro workstation above the Earth with a
 * radar satellite and the Moon. A visit starts on the system (`startView:
 * 'map'`); `exit` flies to the workstation, and docking flies into its monitor.
 *
 * This module owns the renderer, the frame loop, input and the public API.
 * The pieces live in ./scene/. It is the single entry point to `three`: only
 * this file and ./scene/* import it, and useOrbitScene.js reaches this file
 * through a dynamic import after first paint (tests/introState.test.js).
 *
 * Lifecycle rules, the same ones FloatingLines.jsx follows:
 *  - one WebGL context, created once, released with forceContextLoss() on
 *    dispose (browsers cap live contexts at about 16);
 *  - no rendering while the tab is hidden;
 *  - the device pixel ratio is clamped (per quality rung);
 *  - every geometry, material, texture and render target is disposed.
 *
 * Determinism: at t = 0 the scene draws exactly the still posters
 * (scripts/render-poster.mjs renders them from here). Nothing moves at t = 0,
 * random values are seeded, and the planets only move while the map is open.
 *
 * The page puts the terminal over part of the canvas. `setFrame` says which
 * part is left free; the system and the planets are framed inside it.
 */
import {
  ACESFilmicToneMapping,
  AmbientLight,
  CanvasTexture,
  DirectionalLight,
  Group,
  HalfFloatType,
  MathUtils,
  PerspectiveCamera,
  PointLight,
  Quaternion,
  Raycaster,
  SRGBColorSpace,
  Scene,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
} from 'three';

import { BOOT_LINES } from '../data/bootLines';
import earthLargeUrl from './assets/earth.webp';
import earthSmallUrl from './assets/earth-2k.webp';
import nightLargeUrl from './assets/earth-night.webp';
import nightSmallUrl from './assets/earth-night-1k.webp';
import moonUrl from './assets/moon.webp';
import jupiterLargeUrl from './assets/planets/jupiter.webp';
import jupiterSmallUrl from './assets/planets/jupiter-1k.webp';
import marsLargeUrl from './assets/planets/mars.webp';
import marsSmallUrl from './assets/planets/mars-1k.webp';
import mercuryLargeUrl from './assets/planets/mercury.webp';
import mercurySmallUrl from './assets/planets/mercury-1k.webp';
import { MAP_DOCK_MS, PORTRAIT_MAX_ASPECT, SCENE_DOCK_MS } from './introState';
import { stepDragInertia, stepZoomScale } from './mouseMath';
import { QUALITY_SETTINGS, assessFrames, getPixelRatio, isAssessmentComplete, nextQuality } from './scenePolicy';
import { createScreenTexture } from './screenTexture';
import { MAP_YEAR_SECONDS, STOPS, findStop, stopExtent } from './stops';
import { applyPose, copyPose, createFlight, createPose, stepFlight } from './scene/cameraRig';
import { setBodyMap } from './scene/bodyMaterial';
import { buildEarth } from './scene/earth';
import { EARTH_CENTER, ECLIPTIC_NORMAL, SUN_POSITION } from './scene/layout';
import { buildSatellite } from './scene/satellite';
import { buildSky } from './scene/sky';
import { buildSolarSystem } from './scene/solarSystem';
import { clamp01, smoothstep } from './scene/util';
import { buildWorkstation, SCREEN_CENTER, SCREEN_HEIGHT, SCREEN_WIDTH } from './scene/workstation';

// ── Tunables ────────────────────────────────────────────────────────────────
const FIELD_OF_VIEW = 38;
const TAN_HALF_FOV = Math.tan(MathUtils.degToRad(FIELD_OF_VIEW / 2));
const SPACE_COLOR = 0x04060c;
const SCREEN_REFRESH_MS = 110;

/** Landscape camera distance, and the aspect ratio below which it starts pulling back. */
const LANDSCAPE_DISTANCE = 8.2;
const LANDSCAPE_FULL_ASPECT = 1.6;
/** Portrait: half-width that must stay in frame, and how far below the workstation the camera aims. */
const PORTRAIT_FIT = 2.55;
const PORTRAIT_LOOK_DOWN = 0.18;

/**
 * The map fits this radius (past Neptune) in the free part of the screen. It
 * looks down on the ecliptic from the height at which the ellipse of the orbits
 * has the free area's own proportions, within these limits, so the system
 * fills whatever room the terminal leaves.
 */
const MAP_FIT_RADIUS = 1370;
const MAP_MIN_ELEVATION = MathUtils.degToRad(32);
const MAP_MAX_ELEVATION = MathUtils.degToRad(64);
const MAP_MAX_DISTANCE = 14000;
/** Perspective makes the near half of the system larger than the far half. */
const MAP_FIT_MARGIN = 1.12;
/** A stop frames its planet at this fraction of the free area's shorter side. */
const STOP_FILL = 0.68;
/** The Sun is framed smaller: up close it is a wall of light. */
const SUN_FILL_SCALE = 0.62;
/** How far a ringed planet's view is tipped toward its pole, so the rings never sit edge-on. */
const RING_VIEW_TILT = 0.8;
/** The whole canvas is free until the page says otherwise. */
const FULL_FRAME = Object.freeze({ x: 0, y: 0, width: 1, height: 1 });

const HOME_TO_MAP_MS = 3000;
const MAP_TO_HOME_MS = 2500;
const STOP_MS = 2100;
/** Longest the first flight out waits for the planets' shaders. */
const MAP_WAIT_MS = 1200;
/** Lets a frame through between two planets' shaders. */
const WARM_UP_PAUSE_MS = 20;
/**
 * The longest wait for shaders to compile in the background. Now and then, on a
 * cold start, Chrome never reports them as finished and three would poll for
 * ever. Drawing finishes them in any case, at the cost of a short pause.
 */
const COMPILE_WAIT_MS = 4000;
/** The wait once that has happened: the rest of the shaders will not report either. */
const COMPILE_WAIT_AFTER_TIMEOUT_MS = 250;
/** How far (radians) flights bow upwards on their way between planets. */
const FLIGHT_ARC = 0.42;

/** Every body with an image map. The small ones are enough for the system view. */
const PLANET_MAPS = Object.freeze({
  jupiter: { large: jupiterLargeUrl, small: jupiterSmallUrl },
  mars: { large: marsLargeUrl, small: marsSmallUrl },
  mercury: { large: mercuryLargeUrl, small: mercurySmallUrl },
});

const EARTH_STOP = findStop('earth');

/** Drag-to-look limits at home (radians); the view springs back on release. */
const HOME_YAW_LIMIT = 0.55;
const HOME_PITCH_LIMIT = 0.28;
const MAP_PITCH_LIMIT = 0.5;
/** How far (radians) the system leans with the pointer. */
const MAP_PARALLAX = 0.035;
const DRAG_SPEED = 0.005;
const DRAG_THRESHOLD_PX = 6;

const SUN_INTENSITY = 2.9;

const Y_AXIS = new Vector3(0, 1, 0);
const Z_AXIS = new Vector3(0, 0, 1);

/** Direction the map looks from: above the ecliptic, on the side the home camera faces from. */
const MAP_LEVEL = (() => {
  const home = new Vector3(0.9, 0.85, LANDSCAPE_DISTANCE).normalize();
  return home.addScaledVector(ECLIPTIC_NORMAL, -home.dot(ECLIPTIC_NORMAL)).normalize();
})();
const mapDirection = (out, elevation) =>
  out.copy(MAP_LEVEL).multiplyScalar(Math.cos(elevation)).addScaledVector(ECLIPTIC_NORMAL, Math.sin(elevation)).normalize();

const loadTexture = (loader, url, { onLoad, onSettle }) =>
  loader.load(
    url,
    (texture) => {
      texture.colorSpace = SRGBColorSpace;
      onLoad(texture);
      onSettle();
    },
    undefined,
    // A missing texture leaves a plainer globe; the scene is still usable.
    onSettle
  );

// ── Public API ──────────────────────────────────────────────────────────────
/**
 * @param {HTMLCanvasElement} canvas
 * @param {{
 *   quality?: 'high' | 'lite' | 'minimal',
 *   startView?: 'home' | 'map',
 *   frame?: { x: number, y: number, width: number, height: number },
 *   bootLines?: readonly string[],
 *   onReady?: () => void,
 *   onActivate?: (target: 'workstation' | 'satellite') => void,
 *   onStopSelect?: (id: string) => void,
 *   onStopHover?: (id: string | null) => void,
 *   onGiveUp?: () => void,
 * }} options
 *   `frame` is the part of the canvas the page leaves free, as fractions from
 *   the top left. `onReady` fires after the first frame with every texture (and the glow
 *   pass, where used) in place: that frame matches the poster.
 *   `onGiveUp` fires if the device cannot keep up even on the lowest rung.
 * @returns {{
 *   dock: () => Promise<void>,
 *   getDockMs: () => number,
 *   enterMap: () => Promise<void>,
 *   exitMap: () => Promise<void>,
 *   focusStop: (id: string | null) => Promise<void>,
 *   setFrame: (frame: { x: number, y: number, width: number, height: number }) => void,
 *   setPaused: (isPaused: boolean) => void,
 *   setLabelListener: (listener: ((labels: object[]) => void) | null) => void,
 *   freeze: () => void,
 *   getScreenRect: () => { x: number, y: number, width: number, height: number },
 *   getStopPoints: () => { id: string, x: number, y: number, radius: number }[],
 *   dispose: () => void,
 * }}
 * @throws If a WebGL context cannot be created.
 */
export const createOrbitScene = (canvas, options = {}) => {
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  try {
    return buildOrbitScene(renderer, canvas, options);
  } catch (error) {
    // The context exists by now; without this a failed build would leak it.
    renderer.dispose();
    renderer.forceContextLoss();
    throw error;
  }
};

const buildOrbitScene = (
  renderer,
  canvas,
  { quality: initialQuality = 'high', startView = 'home', frame: initialFrame = FULL_FRAME, bootLines = BOOT_LINES, onReady, onActivate, onStopSelect, onStopHover, onGiveUp }
) => {
  let quality = QUALITY_SETTINGS[initialQuality] ? initialQuality : 'high';
  let settings = QUALITY_SETTINGS[quality];

  // Reading a program's log makes the main thread wait for the shader compiler.
  renderer.debug.checkShaderErrors = import.meta.env.DEV;
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor(SPACE_COLOR, 1);

  const scene = new Scene();
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.05, 1000);

  // ── Light: the Sun is a real point in the world (no falloff), so every
  // planet gets the right phase; blue earthshine fills the workstation.
  const sunLight = new PointLight(0xfff4e2, SUN_INTENSITY, 0, 0);
  sunLight.position.copy(SUN_POSITION);
  scene.add(sunLight, new AmbientLight(0xaab8d8, 0.3));

  const sky = buildSky(renderer, { detail: settings.detail });
  scene.add(sky.group);

  // ── The home rig: everything that travels with the Earth around the Sun.
  // The pivot sits at the Sun and turns about the ecliptic normal; the rig
  // undoes its offset, so at t = 0 the rig's coordinates are world coordinates.
  const homePivot = new Group();
  homePivot.position.copy(SUN_POSITION);
  const homeRig = new Group();
  homeRig.position.copy(SUN_POSITION).negate();
  homePivot.add(homeRig);
  scene.add(homePivot);

  const earthshine = new DirectionalLight(0x86b4ff, 0.55);
  earthshine.position.set(3, -6, 2);
  homeRig.add(earthshine, earthshine.target);

  const sunWorld = SUN_POSITION.clone();
  const earth = buildEarth({ sunPosition: sunWorld, detail: settings.detail });
  const earthSurface = earth.earth.children[0];
  earthSurface.userData.stopId = 'earth';
  const satellite = buildSatellite();

  const screenTexture = createScreenTexture(bootLines);
  const screenMap = new CanvasTexture(screenTexture.canvas);
  screenMap.colorSpace = SRGBColorSpace;
  const { workstation, screenMaterial, pressKeys } = buildWorkstation(screenMap);

  homeRig.add(earth.earth, earth.moon, satellite.satellite, satellite.beam, satellite.footprint, workstation);

  const earthWorld = new Vector3();
  const getEarthPosition = (out) => homeRig.localToWorld(out.copy(EARTH_CENTER));
  const solar = buildSolarSystem({ detail: settings.detail, getEarthPosition });
  scene.add(solar.group);

  // ── State ────────────────────────────────────────────────────────────────
  /** @type {'home' | 'map' | 'stop' | 'docked'} */
  let view = startView;
  const startsOnMap = startView === 'map';
  /** The part of the canvas the page leaves free (see setFrame). */
  let free = initialFrame;
  let selectedId = null;
  let flight = null;
  let disposed = false;
  let frozen = false;
  let paused = false;
  let readyReported = false;
  /** Every shader compiled and every texture uploaded: frames may be drawn. */
  let isPrepared = false;
  /** The home textures, the planets' (when they are the first thing seen), and the shaders. */
  let pendingAssets = 4 + (startsOnMap ? Object.keys(PLANET_MAPS).length : 0);
  let frame = 0;
  let aspect = 1;
  let isPortrait = false;
  let bloom = null;
  let labelListener = null;
  let labelsShown = false;
  /** Counts camera requests, so a flight that waited for the planets can tell it is out of date. */
  let mapRequest = 0;

  let startedAt = performance.now();
  let lastNow = startedAt;
  let lastRenderAt = 0;
  let lastScreenRefresh = -Infinity;
  let systemTime = 0;
  let mapFade = startsOnMap ? 1 : 0;
  /** 0 at home or at a planet, 1 with the whole system in view: how much the small planets are enlarged. */
  let overview = startsOnMap ? 1 : 0;

  let dockStartedAt = 0;
  let dockDurationMs = SCENE_DOCK_MS;
  let assessing = null;

  const pose = createPose();
  const display = createPose();
  const homeLocalPosition = new Vector3();
  const homeLocalTarget = new Vector3();
  const rigQuaternion = new Quaternion();
  const dockFromRotation = new Quaternion();
  const dockFromOffset = new Vector3();
  const restRotation = new Quaternion();
  const scratch = new Vector3();
  const scratch2 = new Vector3();

  const pointer = new Vector2();
  const parallax = new Vector2();
  const drag = {
    yaw: 0,
    pitch: 0,
    velYaw: 0,
    velPitch: 0,
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastTime: 0,
    id: null,
  };
  let zoomScale = 1;
  let hoveredId = null;
  let externalHoveredId = null;
  const prefersReducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const isFinePointer = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  const raycaster = new Raycaster();
  let textures = [];

  // ── Poses ────────────────────────────────────────────────────────────────
  /** Home shot for the current aspect ratio, in the rig's (moving) frame. */
  const homePose = (out) => {
    if (isPortrait) {
      const distance = Math.max(10.5, PORTRAIT_FIT / (TAN_HALF_FOV * aspect));
      homeLocalPosition.set(0.4, -0.3, distance);
      homeLocalTarget.set(0, -0.3 - distance * PORTRAIT_LOOK_DOWN, 0);
    } else {
      const distance = Math.max(LANDSCAPE_DISTANCE, (LANDSCAPE_DISTANCE * LANDSCAPE_FULL_ASPECT) / aspect);
      homeLocalPosition.set(-1.4, 0.5, distance);
      homeLocalTarget.set(-2.3, -0.35, 0);
    }
    homeRig.localToWorld(out.target.copy(homeLocalTarget));
    homeRig.localToWorld(scratch.copy(homeLocalPosition));
    out.direction.copy(scratch).sub(out.target);
    out.distance = out.direction.length();
    out.direction.divideScalar(out.distance);
    out.up.copy(Y_AXIS).applyQuaternion(rigQuaternion);
    out.shift.set(0, 0);
    return out;
  };

  /** Puts a pose's target in the middle of the free part of the screen (NDC). */
  const centreInFrame = (out) => out.shift.set((free.x + free.width / 2) * 2 - 1, 1 - (free.y + free.height / 2) * 2);

  const mapPose = (out) => {
    const frameAspect = (aspect * free.width) / free.height;
    const elevation = Math.asin(MathUtils.clamp(1 / frameAspect, Math.sin(MAP_MIN_ELEVATION), Math.sin(MAP_MAX_ELEVATION)));
    // A circle seen from this height is as wide as its radius and sin(elevation) as tall.
    const reach = Math.max(1 / (aspect * free.width), Math.sin(elevation) / free.height);
    out.target.copy(SUN_POSITION);
    mapDirection(out.direction, elevation);
    out.distance = Math.min(MAP_MAX_DISTANCE, (MAP_FIT_RADIUS / TAN_HALF_FOV) * reach * MAP_FIT_MARGIN);
    out.up.copy(ECLIPTIC_NORMAL);
    centreInFrame(out);
    return out;
  };

  const stopPose = (out, id) => {
    const stop = findStop(id);
    solar.positionOf(id, out.target);
    if (id === 'sun') {
      mapDirection(out.direction, MAP_MIN_ELEVATION);
    } else {
      // Three-quarters lit: between the Sun and the planet, above the ecliptic.
      const sunward = scratch.copy(SUN_POSITION).sub(out.target).normalize();
      const along = scratch2.crossVectors(ECLIPTIC_NORMAL, sunward).normalize();
      out.direction.copy(sunward).multiplyScalar(0.62).addScaledVector(along, 0.58).addScaledVector(ECLIPTIC_NORMAL, 0.42).normalize();
      if (stop.rings) {
        const axis = solar.axisOf(id, scratch);
        out.direction.addScaledVector(axis, RING_VIEW_TILT * (Math.sign(out.direction.dot(axis)) || 1)).normalize();
      }
    }
    const extent = stopExtent(stop);
    const fill = id === 'sun' ? SUN_FILL_SCALE : 1;
    out.distance = extent / (STOP_FILL * fill * TAN_HALF_FOV * Math.min(free.height, free.width * aspect));
    out.up.copy(ECLIPTIC_NORMAL);
    centreInFrame(out);
    return out;
  };

  /** Where the camera must be for the CRT glass to fill the viewport exactly. */
  const dockPose = (out) => {
    const fitHeight = SCREEN_HEIGHT / 2 / TAN_HALF_FOV;
    const fitWidth = SCREEN_WIDTH / 2 / (TAN_HALF_FOV * aspect);
    homeRig.localToWorld(out.target.copy(SCREEN_CENTER));
    out.direction.copy(Z_AXIS).applyQuaternion(rigQuaternion);
    out.distance = Math.min(fitHeight, fitWidth) * 0.96;
    out.up.copy(Y_AXIS).applyQuaternion(rigQuaternion);
    out.shift.set(0, 0);
    return out;
  };

  const restingPose = (out) => {
    if (view === 'map') return mapPose(out);
    if (view === 'stop') return stopPose(out, selectedId);
    if (view === 'docked') return dockPose(out);
    return homePose(out);
  };

  /** Drag offsets (and, at home, pointer parallax and a slow drift) on top of a resting pose. */
  const withViewMotion = (out, from, seconds) => {
    copyPose(out, from);
    if ((view === 'map' || view === 'stop') && zoomScale !== 1) {
      out.distance = Math.min(MAP_MAX_DISTANCE, out.distance * zoomScale);
    }
    let yaw = drag.yaw;
    let pitch = drag.pitch;
    if (view === 'home' && !frozen) {
      yaw += parallax.x * 0.055 + Math.sin(seconds * 0.17) * 0.01;
      pitch += parallax.y * 0.035 + Math.sin(seconds * 0.13) * 0.006;
    } else if (view === 'map' && !frozen) {
      yaw += parallax.x * MAP_PARALLAX;
      pitch += parallax.y * MAP_PARALLAX;
    }
    if (yaw !== 0 || pitch !== 0) {
      // In the map the view turns around the system's own axis, however the camera is rolled.
      const axis = view === 'home' ? scratch2.copy(out.up) : scratch2.copy(ECLIPTIC_NORMAL);
      out.direction.applyAxisAngle(axis, -yaw);
      out.up.applyAxisAngle(axis, -yaw);
      const right = scratch.crossVectors(axis, out.direction).normalize();
      out.direction.applyAxisAngle(right, pitch).normalize();
    }
    return out;
  };

  // ── Flights ──────────────────────────────────────────────────────────────
  /** Fly from wherever the camera is now; `arrive` is the view once there. */
  const flyTo = (arrive, durationMs, { onStart } = {}) =>
    new Promise((resolve) => {
      if (disposed) {
        resolve();
        return;
      }
      flight?.resolve();
      const now = performance.now();
      const fromFade = mapFade;
      const fromOverview = overview;
      assessing = null;
      const toFade = arrive === 'map' || arrive === 'stop' ? 1 : 0;
      const target = createPose();
      flight = {
        ...createFlight({
          from: display,
          now,
          durationMs,
          arc: (view === 'map' || view === 'stop') && toFade === 1 ? FLIGHT_ARC : 0,
          to: () => {
            if (arrive === 'map') return mapPose(target);
            if (arrive === 'stop') return stopPose(target, selectedId);
            if (arrive === 'docked') return dockPose(target);
            return homePose(target);
          },
        }),
        arrive,
        fromFade,
        toFade,
        fromOverview,
        toOverview: arrive === 'map' ? 1 : 0,
        resolve,
      };
      drag.yaw = 0;
      drag.pitch = 0;
      drag.velYaw = 0;
      drag.velPitch = 0;
      zoomScale = 1;
      onStart?.(now);
    });

  const finishFlight = () => {
    const done = flight;
    flight = null;
    view = done.arrive;
    if (view === 'home' || view === 'map') parallax.set(0, 0);
    // The planets cost differently from the landing: check the frame rate here too.
    if ((view === 'map' || view === 'stop') && !frozen) startAssessment(performance.now());
    done.resolve();
  };

  // ── Resize ───────────────────────────────────────────────────────────────
  const resize = () => {
    const width = canvas.clientWidth || canvas.parentElement?.clientWidth || window.innerWidth;
    const height = canvas.clientHeight || canvas.parentElement?.clientHeight || window.innerHeight;
    if (width === 0 || height === 0) return;
    renderer.setPixelRatio(getPixelRatio(quality, { width, height, devicePixelRatio: window.devicePixelRatio }));
    renderer.setSize(width, height, false);
    bloom?.setSize(width, height);
    aspect = width / height;
    isPortrait = aspect < PORTRAIT_MAX_ASPECT;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  };

  // ── Animation ────────────────────────────────────────────────────────────
  const poseWorkstation = (seconds) => {
    workstation.rotation.set(
      0.05 + Math.sin(seconds * 0.31) * 0.03,
      -0.38 + Math.sin(seconds * 0.25) * 0.06,
      Math.sin(seconds * 0.2) * 0.02
    );
    workstation.position.set(0, Math.sin(seconds * 0.5) * 0.08, 0);
  };

  const isMapBound = () => (flight ? flight.toFade === 1 : view === 'map' || view === 'stop');

  const update = (now) => {
    const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;
    const seconds = frozen ? 0 : (now - startedAt) / 1000;

    // Planets (and the Earth with everything near it) move only in the map.
    if (!frozen && isMapBound()) systemTime += dt;
    homePivot.quaternion.setFromAxisAngle(ECLIPTIC_NORMAL, (2 * Math.PI * systemTime) / MAP_YEAR_SECONDS);
    rigQuaternion.copy(homePivot.quaternion);
    homePivot.updateMatrixWorld(true);
    getEarthPosition(earthWorld);

    if (frozen || now - lastScreenRefresh >= SCREEN_REFRESH_MS) {
      lastScreenRefresh = now;
      if (screenTexture.tick(frozen ? 0 : now)) screenMap.needsUpdate = true;
    }
    earth.update(seconds);
    satellite.update(seconds);

    // Workstation: idle float, straightening during the fly-in, square once docked.
    const docking = flight?.arrive === 'docked';
    if (docking || view === 'docked') {
      const k = docking ? clamp01((now - dockStartedAt) / dockDurationMs) : 1;
      const eased = k * k * (3 - 2 * k);
      workstation.quaternion.slerpQuaternions(dockFromRotation, restRotation, eased);
      workstation.position.copy(dockFromOffset).multiplyScalar(1 - eased);
      pressKeys(docking ? now - dockStartedAt : null);
    } else {
      poseWorkstation(seconds);
      pressKeys(null);
    }

    // Camera.
    if (!frozen && !drag.active && (view === 'home' || view === 'map')) {
      if (prefersReducedMotion()) {
        parallax.set(0, 0);
      } else {
        parallax.x += (pointer.x - parallax.x) * 0.04;
        parallax.y += (pointer.y - parallax.y) * 0.04;
      }
    }
    if (!frozen && !drag.active && view === 'home') {
      // Spring back after a drag.
      const spring = Math.exp(-dt * 5);
      drag.yaw *= spring;
      drag.pitch *= spring;
      drag.velYaw = 0;
      drag.velPitch = 0;
    } else if (!frozen && !drag.active && (view === 'map' || view === 'stop') && (drag.velYaw !== 0 || drag.velPitch !== 0)) {
      if (prefersReducedMotion()) {
        drag.velYaw = 0;
        drag.velPitch = 0;
      } else {
        const next = stepDragInertia({
          yaw: drag.yaw,
          pitch: drag.pitch,
          velYaw: drag.velYaw,
          velPitch: drag.velPitch,
          dt,
          pitchLimit: MAP_PITCH_LIMIT,
        });
        drag.yaw = next.yaw;
        drag.pitch = next.pitch;
        drag.velYaw = next.velYaw;
        drag.velPitch = next.velPitch;
      }
    }

    if (flight) {
      const k = clamp01((now - flight.startedAt) / flight.durationMs);
      const rising = flight.toFade > flight.fromFade;
      const blend = rising ? smoothstep(0.05, 0.5, k) : smoothstep(0.5, 0.95, k);
      mapFade = MathUtils.lerp(flight.fromFade, flight.toFade, blend);
      overview = MathUtils.lerp(flight.fromOverview, flight.toOverview, smoothstep(0.25, 0.95, k));
      if (stepFlight(flight, now, pose)) finishFlight();
      copyPose(display, pose);
    } else {
      mapFade = view === 'map' || view === 'stop' ? 1 : 0;
      overview = view === 'map' ? 1 : 0;
      withViewMotion(display, restingPose(pose), seconds);
    }
    applyPose(camera, display);
    sky.follow(camera);
    earth.earth.scale.setScalar(solar.scaleOf(EARTH_STOP, overview, isPortrait));
    solar.update({
      systemTime,
      fade: mapFade,
      overview,
      isPortrait,
      selectedId,
      hoveredId: hoveredId ?? externalHoveredId,
      cameraQuaternion: camera.quaternion,
    });

    satellite.setVisible(!isPortrait && mapFade < 0.5);
  };

  // ── Labels for the map's HTML overlay ────────────────────────────────────
  /** Where every stop is on the canvas, in units of `width` and `height`, and how large. */
  const projectStops = (width, height) =>
    STOPS.map((stop) => {
      solar.positionOf(stop.id, scratch);
      const distance = scratch.distanceTo(camera.position);
      scratch.project(camera);
      return {
        id: stop.id,
        x: ((scratch.x + 1) / 2) * width,
        y: ((1 - scratch.y) / 2) * height,
        radius: ((stopExtent(stop) * solar.scaleOf(stop, overview, isPortrait)) / (distance * TAN_HALF_FOV)) * (height / 2),
        isOnScreen: scratch.z < 1 && Math.abs(scratch.x) < 1.1 && Math.abs(scratch.y) < 1.1,
      };
    });

  const reportLabels = () => {
    if (!labelListener) return;
    const show = view === 'map' && !flight;
    if (!show && !labelsShown) return;
    labelsShown = show;
    const points = projectStops(canvas.clientWidth || 1, canvas.clientHeight || 1);
    labelListener(points.map((point) => ({ ...point, visible: show && point.isOnScreen })));
  };

  /** Start judging the frame rate (see assess). */
  function startAssessment(now) {
    assessing = { startedAt: now, last: now, intervals: [] };
  }

  let compileWaitMs = COMPILE_WAIT_MS;
  const settledInTime = async (compiling) => {
    let timer = 0;
    const timeout = new Promise((resolve) => {
      timer = window.setTimeout(() => {
        compileWaitMs = COMPILE_WAIT_AFTER_TIMEOUT_MS;
        resolve();
      }, compileWaitMs);
    });
    await Promise.race([compiling, timeout]);
    window.clearTimeout(timer);
  };

  /**
   * Compile shaders for the way frames will be drawn, off the main thread
   * where the browser can, then draw them once out of sight: drivers put some
   * of the work off until first use. Programs differ between the canvas and
   * the linear target the glow pass draws into, so the target must match.
   */
  const warmUp = async (planets, withBloom) => {
    const target = withBloom ? new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 }) : null;
    /** Runs `action` with exactly `planets` shown and nothing culled. */
    const inScene = (action) => {
      const { children } = solar.group;
      const wasShown = [solar.group, ...children].map((object) => object.visible);
      const culled = [];
      solar.group.visible = planets.length > 0;
      for (const child of children) child.visible = planets.includes(child);
      scene.traverse((object) => {
        if (object.frustumCulled) culled.push(object);
        object.frustumCulled = false;
      });
      // Only the canvas itself (no target) gets tone mapping, which is part of a program.
      renderer.setRenderTarget(target);
      const result = action();
      renderer.setRenderTarget(null);
      for (const object of culled) object.frustumCulled = true;
      [solar.group, ...children].forEach((object, index) => {
        object.visible = wasShown[index];
      });
      return result;
    };
    await settledInTime(inScene(() => renderer.compileAsync(scene, camera)));
    if (disposed) return;
    inScene(() => renderer.render(scene, camera));
    // Without a target that went to the canvas: cover it before the browser shows it.
    if (!target && readyReported) draw();
    target?.dispose();
  };

  /** The last step before going live, once every asset and shader is in: the poster is still showing. */
  const finishPreparing = () => {
    for (const texture of textures) renderer.initTexture(texture);
    // The glow pass has shaders of its own; the canvas is still hidden.
    draw();
    isPrepared = true;
  };

  /**
   * What the first flight out needs. Left to that flight, the planets' shaders
   * froze it for half a second or more. `enterMap` waits for this, briefly.
   */
  let planetsPrepared = null;
  const warmUpPlanets = async (withBloom) => {
    // One at a time, with a frame in between, so the landing keeps moving.
    for (const planet of [...solar.group.children]) {
      if (disposed) return;
      await warmUp([planet], withBloom);
      await new Promise((resolve) => window.setTimeout(resolve, WARM_UP_PAUSE_MS));
    }
  };
  const preparePlanets = () => {
    planetsPrepared ??= warmUpPlanets(usesBloom()).catch(() => undefined).then(loadPlanetMaps);
    return planetsPrepared;
  };

  // ── Rendering ────────────────────────────────────────────────────────────
  const usesBloom = () => Boolean(bloom && settings.bloom && !isPortrait);

  const draw = () => {
    const useBloom = usesBloom();
    // The composer tone-maps the screen too; lift it so it reads the same.
    screenMaterial.color.setScalar(useBloom ? 1.35 : 1);
    if (useBloom) bloom.render();
    else renderer.render(scene, camera);
  };

  const render = (now) => {
    const isFirstVisible = !readyReported;
    // The visitor first sees the scene on this frame, so its clock starts now
    // and this frame is drawn at t = 0, the moment the poster shows.
    if (isFirstVisible) startedAt = now;
    update(now);
    draw();
    reportLabels();
    lastRenderAt = now;

    if (isFirstVisible) {
      readyReported = true;
      onReady?.();
      if (!frozen) {
        startAssessment(now);
      }
    }
  };

  /**
   * Step down a rung. Pixel ratio, glow and frame cap change now; the Earth
   * map and the noise octaves stay those of the rung the scene started on.
   */
  const setQuality = async (next) => {
    if (bloom && !QUALITY_SETTINGS[next].bloom) {
      // Without the glow pass frames go straight to the canvas, which needs other programs.
      await warmUp([...solar.group.children], false).catch(() => undefined);
      if (disposed) return;
    }
    quality = next;
    settings = QUALITY_SETTINGS[quality];
    if (!settings.bloom && bloom) {
      bloom.dispose();
      bloom = null;
    }
    resize();
  };

  /**
   * After going live, on arriving at each view and after each step down: is
   * this device keeping up? Flights are not judged (flyTo ends the check).
   */
  const assess = (now) => {
    if (!assessing) return;
    assessing.intervals.push(now - assessing.last);
    assessing.last = now;
    if (!isAssessmentComplete(assessing.intervals, now - assessing.startedAt)) return;

    const verdict = assessFrames(assessing.intervals, quality);
    assessing = null;
    // Only now, so the work does not count against the device.
    if (verdict === 'keep') preparePlanets().then(loadLargeMaps);
    if (verdict === 'down') {
      // A flight that starts meanwhile is judged when it arrives.
      setQuality(nextQuality(quality)).then(() => {
        if (!disposed && !flight) startAssessment(performance.now());
      });
    } else if (verdict === 'give-up') {
      // The page keeps working on the still image: the terminal holds everything the planets do.
      onGiveUp?.();
    }
  };

  const loop = (now) => {
    if (disposed) return;
    frame = requestAnimationFrame(loop);
    if (!isPrepared) return;
    const capped = settings.fpsCap > 0 && !flight && !assessing && readyReported;
    if (capped && now - lastRenderAt < 1000 / settings.fpsCap - 2) return;
    render(now);
    assess(now);
  };

  const start = () => {
    if (disposed || frozen || paused || frame || document.hidden) return;
    lastNow = performance.now();
    // A check cut short by a hidden tab starts over on return; the time away
    // says nothing about the device.
    if (assessing) assessing = { startedAt: lastNow, last: lastNow, intervals: [] };
    frame = requestAnimationFrame(loop);
  };

  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  // ── Input ────────────────────────────────────────────────────────────────
  const handleVisibility = () => (document.hidden ? stop() : start());

  const toPointer = (event, out = new Vector2()) => {
    const rect = canvas.getBoundingClientRect();
    return out.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -(((event.clientY - rect.top) / rect.height) * 2 - 1));
  };

  /** What is under the pointer: a home-shot object, or a stop id in the map. */
  const pick = (event) => {
    raycaster.setFromCamera(toPointer(event), camera);
    if (view === 'home' && !flight) {
      if (satellite.satellite.visible && raycaster.intersectObject(satellite.hitTarget, false).length > 0) return 'satellite';
      if (raycaster.intersectObject(workstation, true).length > 0) return 'workstation';
      return null;
    }
    if ((view === 'map' || view === 'stop') && !flight) {
      const hit = raycaster.intersectObjects([...solar.hitTargets, earthSurface], false)[0];
      return hit ? `stop:${hit.object.userData.stopId}` : null;
    }
    return null;
  };

  const setHoveredStop = (id) => {
    externalHoveredId = id ?? null;
  };

  const updateHover = (nextId) => {
    if (nextId === hoveredId) return;
    hoveredId = nextId;
    onStopHover?.(hoveredId);
  };

  const handlePointerDown = (event) => {
    if (event.button !== 0 || drag.id !== null) return;
    drag.id = event.pointerId;
    drag.active = true;
    drag.moved = false;
    drag.velYaw = 0;
    drag.velPitch = 0;
    drag.startX = drag.lastX = event.clientX;
    drag.startY = drag.lastY = event.clientY;
    drag.lastTime = performance.now();
    // Capture now, not once the drag starts: a press released outside the
    // window would otherwise never end, and every later press be ignored.
    canvas.setPointerCapture?.(event.pointerId);
  };

  const handlePointerMove = (event) => {
    toPointer(event, pointer);
    if (drag.active && event.pointerId === drag.id) {
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > DRAG_THRESHOLD_PX) {
        drag.moved = true;
        canvas.style.cursor = 'grabbing';
        updateHover(null);
      }
      if (drag.moved && !flight && view !== 'docked') {
        const home = view === 'home';
        const now = performance.now();
        const dt = Math.max(0.004, (now - drag.lastTime) / 1000);
        const dYaw = (event.clientX - drag.lastX) * DRAG_SPEED;
        const dPitch = (event.clientY - drag.lastY) * DRAG_SPEED;
        drag.yaw += dYaw;
        drag.pitch += dPitch;
        if (home) drag.yaw = MathUtils.clamp(drag.yaw, -HOME_YAW_LIMIT, HOME_YAW_LIMIT);
        drag.pitch = MathUtils.clamp(drag.pitch, -(home ? HOME_PITCH_LIMIT : MAP_PITCH_LIMIT), home ? HOME_PITCH_LIMIT : MAP_PITCH_LIMIT);
        // Smooth velocity for release inertia in map/stop view.
        drag.velYaw = drag.velYaw * 0.4 + (dYaw / dt) * 0.6;
        drag.velPitch = drag.velPitch * 0.4 + (dPitch / dt) * 0.6;
        drag.lastTime = now;
      }
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
      return;
    }
    if (event.pointerType === 'mouse') {
      const target = pick(event);
      canvas.style.cursor = target ? 'pointer' : '';
      updateHover(target?.startsWith('stop:') ? target.slice(5) : null);
    }
  };

  const handleWindowPointerMove = (event) => {
    if (drag.active || !isFinePointer() || prefersReducedMotion()) return;
    toPointer(event, pointer);
  };

  const handlePointerLeave = () => {
    if (!drag.active) updateHover(null);
  };

  const handleWheel = (event) => {
    if (view !== 'map' && view !== 'stop') return;
    if (flight) return;
    event.preventDefault();
    zoomScale = stepZoomScale(zoomScale, event.deltaY);
  };

  const endDrag = (event) => {
    if (event.pointerId !== drag.id) return false;
    const wasClick = drag.active && !drag.moved;
    if (wasClick) {
      drag.velYaw = 0;
      drag.velPitch = 0;
    }
    drag.active = false;
    drag.id = null;
    canvas.releasePointerCapture?.(event.pointerId);
    canvas.style.cursor = '';
    return wasClick;
  };

  const handlePointerUp = (event) => {
    if (!endDrag(event)) return;
    const target = pick(event);
    if (target === 'satellite' || target === 'workstation') onActivate?.(target);
    else if (target?.startsWith('stop:')) onStopSelect?.(target.slice(5));
  };

  const handlePointerCancel = (event) => endDrag(event);

  // After a lost WebGL context three rebuilds its own state, but render
  // targets come back empty: paint the Milky Way again.
  const handleContextRestored = () => sky.rebake();

  // The monitor's text is drawn on a canvas, which keeps whatever font was
  // available when it was drawn. Redraw it when a web font finishes loading.
  const handleFontsLoaded = () => screenTexture.invalidate();

  const observer = new ResizeObserver(resize);
  observer.observe(canvas.parentElement ?? canvas);
  document.fonts?.addEventListener?.('loadingdone', handleFontsLoaded);
  document.addEventListener('visibilitychange', handleVisibility);
  canvas.addEventListener('pointerdown', handlePointerDown);
  canvas.addEventListener('pointermove', handlePointerMove);
  canvas.addEventListener('pointerup', handlePointerUp);
  canvas.addEventListener('pointercancel', handlePointerCancel);
  canvas.addEventListener('pointerleave', handlePointerLeave);
  canvas.addEventListener('lostpointercapture', handlePointerCancel);
  canvas.addEventListener('wheel', handleWheel, { passive: false });
  canvas.addEventListener('webglcontextrestored', handleContextRestored);
  window.addEventListener('pointermove', handleWindowPointerMove, { passive: true });

  // ── Assets ───────────────────────────────────────────────────────────────
  const settle = () => {
    pendingAssets -= 1;
    if (pendingAssets === 0 && !disposed) finishPreparing();
  };
  const loader = new TextureLoader();
  const keep = (texture) => {
    if (disposed) {
      texture.dispose();
      return false;
    }
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    textures.push(texture);
    return true;
  };
  const wantsLargeMaps = settings.earthMap === 'large';
  const setEarthMap = (name) => (texture) => {
    earth.surfaceMaterial.uniforms[`u${name}`].value = texture;
    earth.surfaceMaterial.uniforms[`uHas${name}`].value = 1;
  };
  /** Bodies with a small and a large image. */
  const MAPS = [
    { small: earthSmallUrl, large: earthLargeUrl, apply: setEarthMap('Day'), isHome: true },
    { small: nightSmallUrl, large: nightLargeUrl, apply: setEarthMap('Night'), isHome: true },
    ...Object.entries(PLANET_MAPS).map(([id, urls]) => ({ ...urls, apply: (texture) => solar.setMap(id, texture), isHome: false })),
  ];
  const loadMap = ({ url, apply, replaces = null, onLoaded, onSettle = () => undefined }) =>
    loadTexture(loader, url, {
      // Without its map a body keeps its procedural surface.
      onSettle,
      onLoad: (texture) => {
        if (!keep(texture)) return;
        if (isPrepared) renderer.initTexture(texture);
        apply(texture);
        if (replaces) {
          textures = textures.filter((entry) => entry !== replaces);
          replaces.dispose();
        }
        onLoaded?.(texture);
      },
    });

  // Starting on the system, every body is small on screen: the small maps get it
  // live sooner, and the large ones replace them once the device has kept up.
  // Starting at home, the Earth fills the screen and the planets come later.
  const smallMaps = new Map();
  const loadFirst = (map, onSettle) => {
    const isLarge = wantsLargeMaps && !startsOnMap;
    loadMap({ url: isLarge ? map.large : map.small, apply: map.apply, onSettle, onLoaded: (texture) => !isLarge && smallMaps.set(map, texture) });
  };
  for (const map of MAPS.filter((entry) => startsOnMap || entry.isHome)) loadFirst(map, settle);
  loadMap({ url: moonUrl, apply: (texture) => setBodyMap(earth.moon.material, texture), onSettle: settle });

  function loadPlanetMaps() {
    if (disposed || startsOnMap) return;
    for (const map of MAPS.filter((entry) => !entry.isHome)) loadFirst(map);
  }

  let hasLargeMaps = false;
  function loadLargeMaps() {
    // `settings` is what the device runs on now, which may be lower than what it started with.
    if (disposed || hasLargeMaps || settings.earthMap !== 'large') return;
    hasLargeMaps = true;
    for (const [map, texture] of smallMaps) loadMap({ url: map.large, apply: map.apply, replaces: texture });
    smallMaps.clear();
  }

  const loadBloom = async () => {
    try {
      const { createBloom } = await import('./scene/postfx.js');
      if (disposed) return;
      bloom = createBloom(renderer, scene, camera);
      resize();
    } catch {
      // No glow is fine: the scene renders directly.
    }
  };
  /** Alongside the textures: neither waits for the other. If it fails, shaders compile when first drawn. */
  const compileHome = async () => {
    if (settings.bloom) await loadBloom();
    if (!disposed) await warmUp([], usesBloom());
    // The planets are the first thing seen: the poster stays up until they are ready.
    if (!disposed && startsOnMap) await preparePlanets();
  };

  resize();
  compileHome().catch(() => undefined).finally(settle);
  start();

  // ── API ──────────────────────────────────────────────────────────────────
  const dock = () => {
    if (disposed || view === 'docked' || flight?.arrive === 'docked') return Promise.resolve();
    mapRequest += 1;
    dockDurationMs = view === 'home' && !flight ? SCENE_DOCK_MS : MAP_DOCK_MS;
    selectedId = null;
    return flyTo('docked', dockDurationMs, {
      onStart: (now) => {
        dockStartedAt = now;
        dockFromRotation.copy(workstation.quaternion);
        dockFromOffset.copy(workstation.position);
        screenTexture.startBoot(now);
        canvas.style.cursor = '';
      },
    });
  };

  const enterMap = () => {
    selectedId = null;
    const ready = Promise.race([preparePlanets(), new Promise((resolve) => window.setTimeout(resolve, MAP_WAIT_MS))]);
    const request = ++mapRequest;
    // Left the map, or chose a planet, while waiting: that flight has the camera now.
    return ready.then(() => (request === mapRequest ? flyTo('map', HOME_TO_MAP_MS) : undefined));
  };

  const exitMap = () => {
    mapRequest += 1;
    if (view === 'home' && !flight) return Promise.resolve();
    selectedId = null;
    return flyTo('home', MAP_TO_HOME_MS);
  };

  const focusStop = (id) => {
    mapRequest += 1;
    if (id === null || !findStop(id)) {
      selectedId = null;
      return flyTo('map', STOP_MS);
    }
    selectedId = id;
    return flyTo('stop', STOP_MS);
  };

  /** The page's layout changed: what part of the canvas is free now. */
  const setFrame = (next) => {
    if (next.width > 0 && next.height > 0) free = next;
  };

  /** Stop drawing while something covers the whole scene. */
  const setPaused = (isPaused) => {
    paused = isPaused;
    if (paused) stop();
    else start();
  };

  const setLabelListener = (listener) => {
    labelListener = listener;
    labelsShown = false;
  };

  /** Hold the t = 0 pose and render it once. Used by scripts/render-poster.mjs. */
  const freeze = () => {
    frozen = true;
    stop();
    resize();
    render(performance.now());
  };

  /** Bounding box of the CRT glass as fractions of the canvas (origin top-left). */
  const getScreenRect = () => {
    workstation.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    const xs = [];
    const ys = [];
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      scratch
        .set(SCREEN_CENTER.x + (sx * SCREEN_WIDTH) / 2, SCREEN_CENTER.y + (sy * SCREEN_HEIGHT) / 2, SCREEN_CENTER.z)
        .applyMatrix4(workstation.matrixWorld)
        .project(camera);
      xs.push((scratch.x + 1) / 2);
      ys.push((1 - scratch.y) / 2);
    }
    const left = Math.min(...xs);
    const top = Math.min(...ys);
    const width = Math.max(...xs) - left;
    const height = Math.max(...ys) - top;
    return { x: left + width / 2, y: top + height / 2, width, height };
  };

  /** Every stop's centre and radius as fractions of the canvas (the radius of its height). */
  const getStopPoints = () => projectStops(1, 1).map(({ id, x, y, radius }) => ({ id, x, y, radius }));

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    stop();
    observer.disconnect();
    document.fonts?.removeEventListener?.('loadingdone', handleFontsLoaded);
    document.removeEventListener('visibilitychange', handleVisibility);
    // Never leave a caller waiting on a flight that can no longer finish.
    flight?.resolve();
    flight = null;
    canvas.removeEventListener('pointerdown', handlePointerDown);
    canvas.removeEventListener('pointermove', handlePointerMove);
    canvas.removeEventListener('pointerup', handlePointerUp);
    canvas.removeEventListener('pointercancel', handlePointerCancel);
    canvas.removeEventListener('pointerleave', handlePointerLeave);
    canvas.removeEventListener('lostpointercapture', handlePointerCancel);
    canvas.removeEventListener('wheel', handleWheel);
    canvas.removeEventListener('webglcontextrestored', handleContextRestored);
    window.removeEventListener('pointermove', handleWindowPointerMove);
    canvas.style.cursor = '';
    labelListener = null;

    scene.traverse((object) => {
      object.geometry?.dispose();
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) {
        material?.map?.dispose();
        material?.dispose();
      }
    });
    // Textures bound as shader uniforms are not `material.map`.
    for (const texture of textures) texture.dispose();
    sky.dispose();
    solar.dispose();
    bloom?.dispose();
    renderer.dispose();
    // A detached canvas keeps its context alive until garbage collection.
    renderer.forceContextLoss();
  };

  return {
    dock,
    getDockMs: () => dockDurationMs,
    enterMap,
    exitMap,
    focusStop,
    setFrame,
    setPaused,
    setHoveredStop,
    setLabelListener,
    freeze,
    getScreenRect,
    getStopPoints,
    dispose,
  };
};
