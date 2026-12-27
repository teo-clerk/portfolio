/**
 * The Sun, the planets (except the Earth, which belongs to the home rig),
 * Jupiter's large moons, the asteroid belt and the orbit lines.
 *
 * Built in the ecliptic frame (scene/layout.js): the group sits at the Sun
 * with local +Y along the ecliptic normal, so an orbit is a circle in the
 * local XZ plane. Positions follow `systemTime`, which only advances while the
 * map is open, so the home shot at t = 0 is always the same.
 *
 * Everything here fades out as the camera comes home: from the workstation
 * the planets would be distracting discs in the sky.
 */
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineLoop,
  Mesh,
  Points,
  PointsMaterial,
  Quaternion,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';

import { MAP_YEAR_SECONDS, STOPS, findStop } from '../stops';
import { buildAtmosphere } from './atmosphere';
import { BODY, createBodyMaterial, setBodyMap } from './bodyMaterial';
import { ECLIPTIC_QUATERNION, SUN_POSITION } from './layout';
import { buildRings, createRingTexture } from './rings';
import { buildSun } from './sun';
import { seededRandom } from './util';

const ORBIT_SEGMENTS = 256;
const ORBIT_COLOR = 0x89aee0;
const ORBIT_OPACITY = 0.5;
const ORBIT_SELECTED_OPACITY = 0.95;

/** Radians per second a body with a 24-hour day turns while the map is open. */
const SPIN_PER_EARTH_DAY = 0.06;
const MIN_SPIN = 0.004;
const MAX_SPIN = 0.14;

/** Starlight on night sides, up close and in the overview, where discs are small and need it more. */
const FILL_CLOSE = 0.05;
const FILL_OVERVIEW = 0.2;

const BELT_SEED = 1801;
const BELT_COUNT = 1700;
const BELT = Object.freeze({ from: 556, to: 634, thickness: 12 });
/** One turn of the belt, in Earth years (about Ceres's period). */
const BELT_PERIOD_YEARS = 4.6;

/**
 * The air of each planet that has some. The Earth's is built with the home
 * rig; Jupiter and Saturn have no surface, so their limb is in the shader.
 */
const ATMOSPHERES = Object.freeze({
  venus: { color: '#ffe2a6', dusk: '#ffb060', scale: 1.055, haze: 0.5, glow: 0.5, nightGlow: 0.07 },
  mars: { color: '#e8a37a', dusk: '#9fb4d8', scale: 1.025, haze: 0.22, glow: 0.24, nightGlow: 0.05 },
  uranus: { color: '#b6f2f4', dusk: '#8fd0db', scale: 1.045, haze: 0.32, glow: 0.4, nightGlow: 0.08 },
  neptune: { color: '#6f9bff', dusk: '#7fb0ff', scale: 1.06, haze: 0.6, glow: 0.62, nightGlow: 0.1 },
});

/** Io, Europa, Ganymede and Callisto: real order, compressed distances (in Jupiter radii). */
const JUPITER_MOONS = Object.freeze([
  { radius: 3.4, orbit: 1.38, periodSeconds: 34, phase: 0.9, palette: ['#ead27a', '#c99a45', '#8d6a33'] },
  { radius: 3, orbit: 1.56, periodSeconds: 55, phase: 3.9, palette: ['#e6ddcd', '#c2ad92', '#937459'] },
  { radius: 4.6, orbit: 1.78, periodSeconds: 90, phase: 5.35, palette: ['#a99c8b', '#7d7063', '#544a42'] },
  { radius: 4.2, orbit: 2.02, periodSeconds: 150, phase: 2.6, palette: ['#7f7469', '#5b524a', '#3b352f'] },
]);

/** Angle along the orbit at `systemTime`, anticlockwise from the Sun–Earth line at t = 0. */
export const orbitAngle = (stop, systemTime) =>
  stop.periodYears > 0 ? (stop.phaseDeg * Math.PI) / 180 + (2 * Math.PI * systemTime) / (stop.periodYears * MAP_YEAR_SECONDS) : 0;

/**
 * An orbit drawn as a trail: brightest just behind the planet, fading around
 * the circle. It stops short of the planet, so it never cuts across its disc.
 */
const buildOrbitLine = (radius) => {
  const points = [];
  for (let i = 0; i < ORBIT_SEGMENTS; i += 1) {
    const angle = (i / ORBIT_SEGMENTS) * Math.PI * 2;
    points.push(Math.cos(angle) * radius, 0, -Math.sin(angle) * radius);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(points, 3));
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uColor: { value: new Color(ORBIT_COLOR) },
      uOpacity: { value: 0 },
      uHead: { value: 0 },
      uClear: { value: 1 },
      uPlanet: { value: new Vector3() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uHead;
      uniform float uClear;
      uniform vec3 uPlanet;
      varying vec3 vLocal;
      void main() {
        float behind = fract((uHead - atan(-vLocal.z, vLocal.x)) / 6.28318531);
        float trail = 0.24 + 0.76 * pow(1.0 - behind, 2.6);
        float clear = smoothstep(1.15, 2.6, distance(vLocal, uPlanet) / uClear);
        gl_FragColor = vec4(uColor * trail * clear * uOpacity, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  return new LineLoop(geometry, material);
};

/** Main-belt asteroids: seeded points in a thin torus between Mars and Jupiter. */
const buildBelt = () => {
  const random = seededRandom(BELT_SEED);
  const positions = [];
  const colors = [];
  for (let i = 0; i < BELT_COUNT; i += 1) {
    const angle = random() * Math.PI * 2;
    // The mean of three draws gathers the belt towards its middle.
    const spread = (random() + random() + random()) / 3;
    const radius = BELT.from + (BELT.to - BELT.from) * spread;
    positions.push(Math.cos(angle) * radius, (random() + random() - 1) * BELT.thickness, Math.sin(angle) * radius);
    const shade = 0.12 + 0.6 * random() ** 2;
    colors.push(shade, shade * 0.88, shade * 0.74);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  return new Points(
    geometry,
    new PointsMaterial({ size: 1.2, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false })
  );
};

const spinRate = (dayHours) => Math.min(MAX_SPIN, Math.max(MIN_SPIN, (SPIN_PER_EARTH_DAY * 24) / Math.abs(dayHours)));

/** One planet: `carrier` moves along the orbit, `tilt` holds the axial tilt, `mesh` spins. */
const buildPlanet = (stop, { detail, sunPosition }) => {
  const carrier = new Group();
  const tilt = new Group();
  tilt.rotation.z = (stop.tiltDeg * Math.PI) / 180;
  carrier.add(tilt);

  const ringTexture = stop.rings ? createRingTexture(stop.rings) : null;
  const material = createBodyMaterial({
    body: BODY[stop.id],
    palette: stop.palette,
    sunPosition,
    detail,
    rings: stop.rings ? { texture: ringTexture, ...stop.rings } : null,
  });
  const mesh = new Mesh(new SphereGeometry(stop.radius, 96, 64), material);
  mesh.userData.stopId = stop.id;
  tilt.add(mesh);

  const rings = stop.rings ? buildRings({ radius: stop.radius, ...stop.rings, texture: ringTexture, sunPosition }) : null;
  if (rings) tilt.add(rings);

  const air = ATMOSPHERES[stop.id] ? buildAtmosphere({ radius: stop.radius, sunPosition, ...ATMOSPHERES[stop.id] }) : null;
  if (air) carrier.add(...air.shells);

  return { stop, carrier, tilt, mesh, material, rings, ringTexture, air, spin: spinRate(stop.dayHours) };
};

const buildMoons = (planet, { detail, sunPosition }) =>
  JUPITER_MOONS.map((moon) => {
    const material = createBodyMaterial({ body: BODY.moonlet, palette: moon.palette, sunPosition, detail: Math.min(detail, 3) });
    const mesh = new Mesh(new SphereGeometry(moon.radius, 32, 20), material);
    planet.tilt.add(mesh);
    return { ...moon, mesh, material, distance: planet.stop.radius * moon.orbit };
  });

/**
 * @param {{ detail: number, getEarthPosition: (out: Vector3) => Vector3 }} options
 *   `getEarthPosition` reports where the home rig's Earth is (world).
 * @returns {{
 *   group: Group,
 *   update: (state: {
 *     systemTime: number,
 *     fade: number,
 *     overview: number,
 *     isPortrait: boolean,
 *     selectedId: string | null,
 *     hoveredId?: string | null,
 *     cameraQuaternion: Quaternion,
 *   }) => void,
 *   scaleOf: (stop: object, overview: number, isPortrait: boolean) => number,
 *   setMap: (id: string, texture: import('three').Texture) => void,
 *   positionOf: (id: string, out: Vector3) => Vector3,
 *   axisOf: (id: string, out: Vector3) => Vector3,
 *   hitTargets: Mesh[],
 *   dispose: () => void,
 * }}
 *   `overview` runs from 0 (at a planet, or home) to 1 (the whole system in
 *   view); the small planets are drawn larger towards 1.
 */
export const buildSolarSystem = ({ detail, getEarthPosition }) => {
  const group = new Group();
  group.position.copy(SUN_POSITION);
  group.quaternion.copy(ECLIPTIC_QUATERNION);

  // Shared by reference with every body material: the light is where the Sun is.
  const sunPosition = SUN_POSITION.clone();

  const sun = buildSun({ radius: findStop('sun').radius, detail });
  sun.surface.userData.stopId = 'sun';
  const belt = buildBelt();
  group.add(sun.group, belt);

  const planets = new Map();
  const orbits = new Map();
  for (const stop of STOPS) {
    if (stop.orbitRadius === 0) continue;
    const line = buildOrbitLine(stop.orbitRadius);
    orbits.set(stop.id, { stop, line, highlight: new Color(stop.color) });
    group.add(line);
    if (stop.kind === 'earth') continue;
    const planet = buildPlanet(stop, { detail, sunPosition });
    planets.set(stop.id, planet);
    group.add(planet.carrier);
  }
  const moons = buildMoons(planets.get('jupiter'), { detail, sunPosition });
  const orbitColor = new Color(ORBIT_COLOR);

  const scaleOf = (stop, overview, isPortrait) => {
    const full = stop.overviewScale[isPortrait ? 'portrait' : 'landscape'];
    return 1 + (full - 1) * overview;
  };

  const placeOnOrbit = (out, stop, systemTime) => {
    const angle = orbitAngle(stop, systemTime);
    return out.set(Math.cos(angle) * stop.orbitRadius, 0, -Math.sin(angle) * stop.orbitRadius);
  };

  const update = ({ systemTime, fade, overview, isPortrait, selectedId, hoveredId = null, cameraQuaternion }) => {
    group.visible = fade > 0.001;
    if (!group.visible) return;

    sun.update(systemTime, fade, cameraQuaternion);
    belt.rotation.y = (2 * Math.PI * systemTime) / (BELT_PERIOD_YEARS * MAP_YEAR_SECONDS);
    belt.material.opacity = fade * (0.9 - 0.3 * overview);
    const fill = FILL_CLOSE + (FILL_OVERVIEW - FILL_CLOSE) * overview;

    for (const { stop, carrier, mesh, material, rings, air, spin } of planets.values()) {
      const scale = scaleOf(stop, overview, isPortrait);
      placeOnOrbit(carrier.position, stop, systemTime);
      carrier.scale.setScalar(scale);
      mesh.rotation.y = stop.spinPhase + systemTime * spin;
      material.uniforms.uTime.value = systemTime;
      material.uniforms.uFade.value = fade;
      material.uniforms.uFill.value = fill;
      material.uniforms.uRadius.value = stop.radius * scale;
      air?.setFade(fade);
      if (rings) {
        rings.material.uniforms.uFade.value = fade;
        rings.material.uniforms.uPlanetRadius.value = stop.radius * scale;
      }
    }
    for (const { mesh, material, distance, phase, periodSeconds } of moons) {
      const angle = phase + (2 * Math.PI * systemTime) / periodSeconds;
      mesh.position.set(Math.cos(angle) * distance, 0, -Math.sin(angle) * distance);
      material.uniforms.uFade.value = fade;
      material.uniforms.uFill.value = fill;
    }
    for (const [id, { stop, line, highlight }] of orbits) {
      const { uOpacity, uColor, uHead, uClear, uPlanet } = line.material.uniforms;
      const isSelected = id === selectedId;
      const isHovered = id === hoveredId;
      uOpacity.value = (isSelected ? ORBIT_SELECTED_OPACITY : isHovered ? 0.78 : ORBIT_OPACITY) * fade;
      if (isSelected || isHovered) {
        uColor.value.copy(highlight);
      } else {
        uColor.value.copy(orbitColor);
      }
      uHead.value = orbitAngle(stop, systemTime);
      uClear.value = stop.radius * scaleOf(stop, overview, isPortrait) * (stop.rings?.outer ?? 1);
      placeOnOrbit(uPlanet.value, stop, systemTime);
    }
  };

  const setMap = (id, texture) => {
    const planet = planets.get(id);
    if (planet) setBodyMap(planet.material, texture);
  };

  /** Spin axis (world) of a planet, for framing its rings. */
  const axisQuaternion = new Quaternion();
  const axisOf = (id, out) => {
    const planet = planets.get(id);
    out.set(0, 1, 0);
    return planet ? out.applyQuaternion(planet.tilt.getWorldQuaternion(axisQuaternion)) : out;
  };

  const positionOf = (id, out) => {
    if (id === 'earth') return getEarthPosition(out);
    const planet = planets.get(id);
    return planet ? planet.mesh.getWorldPosition(out) : out.copy(SUN_POSITION);
  };

  // The ring profile is only bound as a shader uniform, so nothing else frees it.
  const dispose = () => {
    for (const { ringTexture } of planets.values()) ringTexture?.dispose();
  };

  const hitTargets = [sun.surface, ...[...planets.values()].map((planet) => planet.mesh)];
  return { group, update, scaleOf, setMap, positionOf, axisOf, hitTargets, dispose };
};
