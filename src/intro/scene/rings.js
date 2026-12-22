/**
 * Saturn's rings. Their structure (the thin C ring, the dense B ring, the
 * Cassini Division, the A ring with the Encke Gap) sits at the real radii, in
 * a one-row texture: the GPU's mipmaps then keep the fine ringlets from
 * shimmering when Saturn is small, which a formula in the shader cannot do.
 */
import {
  DataTexture,
  DoubleSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  RGBAFormat,
  RingGeometry,
  ShaderMaterial,
  SRGBColorSpace,
} from 'three';

import { clamp01, seededRandom, smoothstep } from './util';

const TEXELS = 1024;
const RING_SEED = 6;

/** Edges in planet radii, density (0..1), how grainy it is, and its colour. */
const ZONES = Object.freeze([
  { from: 1.239, to: 1.527, density: [0.1, 0.26], grain: 0.1, color: [150, 136, 118] },
  { from: 1.527, to: 1.951, density: [0.78, 0.94], grain: 0.26, color: [226, 206, 172] },
  { from: 1.951, to: 2.027, density: [0.1, 0.14], grain: 0.05, color: [140, 130, 118] },
  { from: 2.027, to: 2.267, density: [0.68, 0.56], grain: 0.12, color: [186, 172, 148] },
]);
const ENCKE_GAP = Object.freeze({ at: 2.214, halfWidth: 0.005 });

/** Smooth 1D noise, a few octaves, from the seeded generator. */
const createGrain = (random) => {
  const lattice = Array.from({ length: 512 }, random);
  const sample = (x) => {
    const i = Math.floor(x);
    const f = smoothstep(0, 1, x - i);
    return lattice[i & 511] * (1 - f) + lattice[(i + 1) & 511] * f;
  };
  return (x) => 0.5 * sample(x) + 0.3 * sample(x * 3.1 + 40) + 0.2 * sample(x * 8.7 + 90) - 0.5;
};

const densityAt = (radius, zone, grain) => {
  const k = (radius - zone.from) / (zone.to - zone.from);
  const base = zone.density[0] + (zone.density[1] - zone.density[0]) * k;
  const edge = smoothstep(0, 0.012, radius - zone.from) * smoothstep(0, 0.012, zone.to - radius);
  const gap = smoothstep(0, ENCKE_GAP.halfWidth, Math.abs(radius - ENCKE_GAP.at) - ENCKE_GAP.halfWidth);
  return clamp01((base + grain(radius * 70) * zone.grain * 2) * (0.35 + 0.65 * edge) * gap);
};

/** @param {{ inner: number, outer: number }} range In planet radii. */
export const createRingTexture = ({ inner, outer }) => {
  const grain = createGrain(seededRandom(RING_SEED));
  const data = new Uint8Array(TEXELS * 4);
  for (let i = 0; i < TEXELS; i += 1) {
    const radius = inner + ((outer - inner) * (i + 0.5)) / TEXELS;
    const zone = ZONES.find(({ from, to }) => radius >= from && radius < to);
    if (!zone) continue;
    const shade = 1 + grain(radius * 45 + 200) * 0.5;
    data.set(
      [...zone.color.map((value) => Math.min(255, value * shade)), densityAt(radius, zone, grain) * 255],
      i * 4
    );
  }
  const texture = new DataTexture(data, TEXELS, 1, RGBAFormat);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
};

const vertexShader = /* glsl */ `
  varying vec3 vPositionW;
  varying vec3 vAxisW;
  varying vec3 vCentreW;
  varying vec2 vPlane;
  void main() {
    vPlane = position.xy;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPositionW = world.xyz;
    vAxisW = normalize(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0));
    vCentreW = modelMatrix[3].xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uProfile;
  uniform vec2 uRange;
  uniform float uPlanetRadius;
  uniform vec3 uSunPosition;
  uniform float uFade;
  varying vec3 vPositionW;
  varying vec3 vAxisW;
  varying vec3 vCentreW;
  varying vec2 vPlane;
  void main() {
    float k = (length(vPlane) - uRange.x) / (uRange.y - uRange.x);
    vec4 ring = texture2D(uProfile, vec2(k, 0.5));

    // Seen from the lit side the dense rings are bright; from below, only the
    // thin ones let the light through.
    vec3 toSun = normalize(uSunPosition - vPositionW);
    vec3 toCamera = normalize(cameraPosition - vPositionW);
    float sameSide = smoothstep(-0.04, 0.04, dot(toSun, vAxisW) * dot(toCamera, vAxisW));
    float light = mix(0.5 - 0.38 * ring.a, 1.0, sameSide);
    // Ice scatters light forward: the rings glow a little against the Sun.
    light *= 1.0 + 0.5 * pow(max(dot(-toSun, toCamera), 0.0), 6.0);

    // The planet's shadow across the rings, with a soft edge.
    vec3 oc = vPositionW - vCentreW;
    float along = dot(oc, toSun);
    float miss = sqrt(max(dot(oc, oc) - along * along, 0.0)) / uPlanetRadius;
    float shadow = along < 0.0 ? smoothstep(0.97, 1.03, miss) : 1.0;

    gl_FragColor = vec4(ring.rgb * light * mix(0.045, 1.0, shadow) * uFade, ring.a * uFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * @param {{ radius: number, inner: number, outer: number, texture: DataTexture, sunPosition: Vector3 }} options
 *   `inner` and `outer` in planet radii.
 */
export const buildRings = ({ radius, inner, outer, texture, sunPosition }) => {
  const mesh = new Mesh(
    new RingGeometry(radius * inner, radius * outer, 192, 1),
    new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: {
        uProfile: { value: texture },
        uRange: { value: [radius * inner, radius * outer] },
        uPlanetRadius: { value: radius },
        uSunPosition: { value: sunPosition },
        uFade: { value: 1 },
      },
      vertexShader,
      fragmentShader,
    })
  );
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
};
