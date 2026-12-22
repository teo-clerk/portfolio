/**
 * One shader for every planet and moon in the map, lit only by the Sun (so
 * the blue earthshine that fills the workstation does not tint Jupiter).
 *
 * Mercury, Mars, Jupiter and the Moon wear spacecraft maps; the hazy planets
 * (Venus, Saturn, Uranus, Neptune), which have little to map, are painted from
 * 3D noise over the unit sphere: no seams, no pole pinching. A body whose map
 * has not arrived yet shows a procedural surface in the same colours.
 * The BODY define picks the surface, so each planet compiles a small program of
 * its own instead of one that holds them all.
 */
import { Color, ShaderMaterial, Vector3 } from 'three';

import { LIGHTING_GLSL, NOISE_GLSL } from './util';

export const BODY = Object.freeze({
  mercury: 0,
  venus: 1,
  mars: 2,
  jupiter: 3,
  saturn: 4,
  uranus: 5,
  neptune: 6,
  moon: 7,
  /** A small moon with no map of its own: noise in its palette. */
  moonlet: 8,
});

/** How strongly a map's shading is turned into relief at the terminator. */
const RELIEF = Object.freeze({ [BODY.mercury]: 1.5, [BODY.mars]: 0.8, [BODY.moon]: 1.2 });

/** Starlight on the night side, unless the caller says otherwise. */
const DEFAULT_FILL = 0.02;

/** How gaseous a body looks: limb darkening, and sunset colours at the terminator. */
const GAS = Object.freeze({
  [BODY.venus]: 0.6,
  [BODY.jupiter]: 1,
  [BODY.saturn]: 1,
  [BODY.uranus]: 0.8,
  [BODY.neptune]: 0.8,
});

const fragmentShader = /* glsl */ `
  uniform vec3 uPalette[3];
  uniform sampler2D uMap;
  uniform float uHasMap;
  uniform vec3 uSunPosition;
  uniform float uTime;
  uniform float uFade;
  uniform float uFill;
  uniform sampler2D uRings;
  uniform vec2 uRingRange;
  uniform float uRadius;
  varying vec3 vNormalW;
  varying vec3 vPositionW;
  varying vec3 vAxisW;
  varying vec3 vCentreW;
  varying vec3 vLocal;
  varying vec2 vUv;
  ${NOISE_GLSL}
  ${LIGHTING_GLSL}

#if BODY == ${BODY.mercury} || BODY == ${BODY.mars} || BODY == ${BODY.moon} || BODY == ${BODY.moonlet}
  vec3 rocky(vec3 p, float scale) {
    float base = fbm(p * scale);
    float dark = smoothstep(0.45, 0.65, fbm(p * scale * 0.6 + 9.0));
    return mix(mix(uPalette[1], uPalette[0], base), uPalette[2], dark * 0.6);
  }
#endif

#if BODY == ${BODY.venus}
  vec3 venus(vec3 p) {
    // The cloud tops are swept into wide sideways chevrons by the winds.
    float sweep = 1.9 * p.y * p.y + uTime * 0.004;
    float s = sin(sweep);
    float c = cos(sweep);
    vec3 q = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
    float warp = fbm(q * vec3(1.4, 3.2, 1.4) + 3.0);
    float cloud = fbm(q * vec3(1.6, 5.0, 1.6) + warp * 1.7);
    vec3 colour = mix(uPalette[2], uPalette[1], smoothstep(0.26, 0.52, cloud));
    colour = mix(colour, uPalette[0], smoothstep(0.46, 0.72, cloud));
    return mix(colour, uPalette[0], 0.45 * smoothstep(0.55, 0.95, abs(p.y)));
  }
#endif

#if BODY >= ${BODY.jupiter} && BODY <= ${BODY.neptune}
  // Belts of uneven width: noise that depends on latitude only, bent a little
  // by turbulence along each belt.
  float belts(vec3 p, float frequency, float wobble) {
    float turbulence = fbm(p * vec3(2.2, 11.0, 2.2) + vec3(uTime * 0.006, 0.0, 0.0)) - 0.5;
    float y = p.y + turbulence * wobble;
    return 0.65 * noise3(vec3(3.7, y * frequency, 1.3)) + 0.35 * noise3(vec3(8.1, y * frequency * 2.9, 5.9));
  }
#endif

#if BODY == ${BODY.jupiter}
  vec3 jupiter(vec3 p) {
    float t = belts(p, 9.0, 0.06);
    return mix(mix(uPalette[2], uPalette[1], smoothstep(0.2, 0.45, t)), uPalette[0], smoothstep(0.4, 0.65, t));
  }
#endif

#if BODY == ${BODY.saturn}
  vec3 saturn(vec3 p) {
    float t = belts(p, 11.0, 0.018);
    vec3 colour = mix(uPalette[1], uPalette[0], smoothstep(0.25, 0.75, t));
    colour = mix(colour, uPalette[2], 0.5 * smoothstep(0.42, 0.18, t));
    // Greyer and cooler towards the poles.
    return mix(colour, uPalette[2] * vec3(0.82, 0.9, 0.96), 0.6 * smoothstep(0.62, 0.98, abs(p.y)));
  }
#endif

#if BODY == ${BODY.uranus}
  vec3 uranus(vec3 p) {
    float t = belts(p, 5.0, 0.01);
    vec3 colour = mix(uPalette[1], uPalette[0], 0.35 + 0.5 * t);
    // A bright hood over the pole that faces the Sun.
    return mix(colour, vec3(0.93, 0.99, 1.0), 0.32 * smoothstep(0.45, 0.85, abs(p.y)));
  }
#endif

#if BODY == ${BODY.neptune}
  vec3 neptune(vec3 p) {
    float t = belts(p, 6.0, 0.03);
    vec3 colour = mix(uPalette[1], uPalette[0], smoothstep(0.2, 0.75, t));
    vec3 d = p - normalize(vec3(-0.5, -0.32, 0.8));
    float spot = smoothstep(0.2, 0.07, length(vec3(d.x, d.y * 1.9, d.z)));
    colour = mix(colour, uPalette[1] * 0.6, spot * 0.75);
    // Thin methane cirrus, in a few latitude bands and under the dark spot.
    float bands = smoothstep(0.5, 0.75, noise3(vec3(2.0, p.y * 7.0 + 1.0, 4.0)));
    float wisps = smoothstep(0.55, 0.78, fbm(p * vec3(3.2, 24.0, 3.2) + 5.0)) * bands;
    float rim = smoothstep(0.05, 0.0, abs(length(vec3(d.x, (d.y + 0.085) * 2.6, d.z)) - 0.15)) * step(d.y, -0.06);
    return mix(colour, uPalette[2], clamp(wisps * 0.55 + rim * 0.35, 0.0, 1.0));
  }
#endif

#if BODY == ${BODY.venus}
  vec3 surface(vec3 p) { return venus(p); }
#elif BODY == ${BODY.saturn}
  vec3 surface(vec3 p) { return saturn(p); }
#elif BODY == ${BODY.uranus}
  vec3 surface(vec3 p) { return uranus(p); }
#elif BODY == ${BODY.neptune}
  vec3 surface(vec3 p) { return neptune(p); }
#elif BODY == ${BODY.moonlet}
  vec3 surface(vec3 p) { return rocky(p, 4.0); }
#else
  // Mapped bodies. The maps thin out at the poles, so blend those away.
  vec3 surface(vec3 p) {
    vec3 colour;
    if (uHasMap > 0.5) {
      vec3 cap = BODY == ${BODY.mars} ? vec3(0.86, 0.83, 0.8) : uPalette[0];
      float pole = BODY == ${BODY.moon} ? 0.0 : smoothstep(0.985, 0.997, abs(p.y));
      colour = mix(texture2D(uMap, vUv).rgb, cap, pole);
    } else {
  #if BODY == ${BODY.jupiter}
      colour = jupiter(p);
  #else
      colour = rocky(p, 3.2);
  #endif
    }
    return colour;
  }
#endif

  float brightness(vec3 c) {
    return dot(c, vec3(0.3, 0.6, 0.1));
  }

  // Tilts the normal by the slope of the map's brightness.
  vec3 relief(vec3 normal, vec3 p) {
  #ifdef RELIEF
    if (uHasMap < 0.5) return normal;
    vec2 texel = vec2(1.0 / 1024.0, 1.0 / 512.0);
    float here = brightness(texture2D(uMap, vUv).rgb);
    float du = brightness(texture2D(uMap, vUv + vec2(texel.x, 0.0)).rgb) - here;
    float dv = brightness(texture2D(uMap, vUv + vec2(0.0, texel.y)).rgb) - here;
    vec3 east = normalize(cross(vAxisW, normal) + vec3(1e-5));
    vec3 north = cross(normal, east);
    float calm = 1.0 - smoothstep(0.8, 0.95, abs(p.y));
    return normalize(normal - (east * du + north * dv) * RELIEF * calm);
  #else
    return normal;
  #endif
  }

  // How much sunlight the rings let through to this point of the globe.
  float ringShadow(vec3 toSun) {
  #ifdef HAS_RINGS
    vec3 axis = normalize(vAxisW);
    float slope = dot(toSun, axis);
    float t = dot(vCentreW - vPositionW, axis) / (abs(slope) < 1e-4 ? 1e-4 : slope);
    if (t <= 0.0) return 1.0;
    float r = length(vPositionW + toSun * t - vCentreW) / uRadius;
    float k = (r - uRingRange.x) / (uRingRange.y - uRingRange.x);
    if (k <= 0.0 || k >= 1.0) return 1.0;
    return 1.0 - 0.8 * texture2D(uRings, vec2(k, 0.5)).a;
  #else
    return 1.0;
  #endif
  }

  void main() {
    vec3 p = normalize(vLocal);
    vec3 albedo = surface(p);
    const float gas = GAS;

    vec3 globeNormal = normalize(vNormalW);
    vec3 normal = relief(globeNormal, p);
    vec3 toSun = normalize(uSunPosition - vPositionW);
    vec3 toCamera = normalize(cameraPosition - vPositionW);
    float facing = max(dot(globeNormal, toCamera), 0.0);
    // Thick atmospheres darken towards the limb.
    float limb = mix(1.0, pow(facing, 0.38), gas);
    float light = sunlight(normal, toSun) * ringShadow(toSun);
    vec3 colour = albedo * light * limb * 1.12;
    // Sunset colours along the terminator of a planet with air.
    float ndl = dot(globeNormal, toSun);
    float dusk = smoothstep(-0.08, 0.06, ndl) * (1.0 - smoothstep(0.06, 0.38, ndl));
    colour *= mix(vec3(1.0), vec3(1.12, 0.92, 0.78), dusk * gas);
    // A thin bright rim on the lit side for bodies with an atmosphere.
    colour += albedo * pow(1.0 - facing, 4.0) * gas * 0.3 * smoothstep(-0.1, 0.4, ndl);
    // Starlight: cool and faint, so the night side reads as a sphere.
    colour += albedo * vec3(0.62, 0.76, 1.0) * uFill * (0.35 + 0.65 * facing);

    gl_FragColor = vec4(colour * uFade, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const vertexShader = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vPositionW;
  varying vec3 vAxisW;
  varying vec3 vCentreW;
  varying vec3 vLocal;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    vLocal = position;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPositionW = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vAxisW = normalize(mat3(modelMatrix) * vec3(0.0, 1.0, 0.0));
    vCentreW = modelMatrix[3].xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/** Hands a body its map once it has loaded. */
export const setBodyMap = (material, texture) => {
  material.uniforms.uMap.value = texture;
  material.uniforms.uHasMap.value = 1;
};

/**
 * @param {{
 *   body: number,
 *   palette: readonly string[],
 *   sunPosition: Vector3,
 *   detail: number,
 *   fill?: number,
 *   rings?: { texture: import('three').Texture, inner: number, outer: number } | null,
 * }} options `sunPosition` is shared by reference, so moving the Sun moves the
 *   light. `rings` (radii in planet radii) lets the rings cast their shadow.
 */
export const createBodyMaterial = ({ body, palette, sunPosition, detail, fill = DEFAULT_FILL, rings = null }) =>
  new ShaderMaterial({
    defines: {
      FBM_OCTAVES: detail,
      BODY: body,
      GAS: (GAS[body] ?? 0).toFixed(2),
      ...(RELIEF[body] ? { RELIEF: RELIEF[body].toFixed(2) } : {}),
      ...(rings ? { HAS_RINGS: 1 } : {}),
    },
    uniforms: {
      uPalette: { value: palette.map((hex) => new Color(hex)) },
      uMap: { value: null },
      uHasMap: { value: 0 },
      uSunPosition: { value: sunPosition ?? new Vector3() },
      uTime: { value: 0 },
      uFade: { value: 1 },
      uFill: { value: fill },
      uRings: { value: rings?.texture ?? null },
      uRingRange: { value: [rings?.inner ?? 1, rings?.outer ?? 2] },
      uRadius: { value: 1 },
    },
    vertexShader,
    fragmentShader,
  });
