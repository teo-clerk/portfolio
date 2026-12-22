/**
 * The Sun: a boiling, darkening-at-the-edge surface and a soft corona with
 * faint streamers. The colours stay below pure white so the granulation shows;
 * the glow pass (desktop) and the corona (everywhere) carry the brightness.
 */
import { AdditiveBlending, Group, Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry } from 'three';

import { NOISE_GLSL } from './util';

/** Half-width of the corona's square, in solar radii. */
const CORONA_REACH = 2.3;

const surfaceMaterial = (detail) =>
  new ShaderMaterial({
    defines: { FBM_OCTAVES: detail },
    uniforms: { uTime: { value: 0 }, uFade: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vPositionW;
      void main() {
        vLocal = normalize(position);
        vec4 world = modelMatrix * vec4(position, 1.0);
        vPositionW = world.xyz;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFade;
      varying vec3 vLocal;
      varying vec3 vNormalW;
      varying vec3 vPositionW;
      ${NOISE_GLSL}
      void main() {
        vec3 drift = vec3(0.0, uTime * 0.012, uTime * 0.009);
        float warp = fbm(vLocal * 4.0 + drift);
        float plasma = fbm(vLocal * 7.0 + warp * 2.4 - drift);
        float cells = fbm(vLocal * 30.0 + warp * 3.0 + drift * 4.0);
        float heat = plasma * 0.62 + cells * 0.38;
        // Sunspots keep to two belts either side of the equator.
        float belt = smoothstep(0.08, 0.2, abs(vLocal.y)) * (1.0 - smoothstep(0.42, 0.6, abs(vLocal.y)));
        float spots = smoothstep(0.6, 0.7, fbm(vLocal * 5.2 + 4.0)) * belt;
        // Bright filaments where the plasma folds.
        float filaments = pow(1.0 - abs(2.0 * plasma - 1.0), 9.0);

        vec3 colour = mix(vec3(0.62, 0.1, 0.008), vec3(1.25, 0.46, 0.07), smoothstep(0.28, 0.5, heat));
        colour = mix(colour, vec3(1.45, 0.82, 0.28), smoothstep(0.47, 0.7, heat));
        colour += vec3(0.7, 0.42, 0.16) * filaments * 0.5;
        colour *= 1.0 - spots * 0.72;

        float mu = max(dot(normalize(vNormalW), normalize(cameraPosition - vPositionW)), 0.0);
        colour *= mix(vec3(0.9, 0.5, 0.26), vec3(1.0), pow(mu, 0.55));
        colour += vec3(1.3, 0.5, 0.12) * pow(1.0 - mu, 3.5) * 0.9;
        gl_FragColor = vec4(colour * uFade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

const coronaMaterial = (radius) =>
  new ShaderMaterial({
    defines: { FBM_OCTAVES: 3 },
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uFade: { value: 1 } },
    vertexShader: /* glsl */ `
      varying vec2 vPlane;
      varying float vAway;
      void main() {
        // The card must not hang in front of a camera that is near the Sun.
        vAway = smoothstep(${(radius * 2.6).toFixed(1)}, ${(radius * 6).toFixed(1)}, distance(cameraPosition, modelMatrix[3].xyz));
        vPlane = (uv - 0.5) * ${(CORONA_REACH * 2).toFixed(2)};
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFade;
      varying vec2 vPlane;
      varying float vAway;
      ${NOISE_GLSL}
      void main() {
        float r = length(vPlane);
        vec2 dir = vPlane / max(r, 1e-4);
        float streamers = fbm(vec3(dir * 1.7, uTime * 0.02)) * 0.8 + fbm(vec3(dir * 4.0, r * 0.7 - uTime * 0.03)) * 0.2;
        float away = max(r - 0.94, 0.0);
        float inner = exp(-away * 5.6) * 0.5;
        float outer = exp(-away * 2.3) * (0.16 + 0.2 * smoothstep(0.3, 0.7, streamers));
        float edge = 1.0 - smoothstep(${(CORONA_REACH * 0.55).toFixed(2)}, ${CORONA_REACH.toFixed(2)}, r);
        vec3 colour = vec3(1.0, 0.62, 0.26) * inner + vec3(1.0, 0.46, 0.17) * outer;
        gl_FragColor = vec4(colour * edge * vAway * uFade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

/**
 * @param {{ radius: number, detail: number }} options
 * @returns {{
 *   group: Group,
 *   surface: Mesh,
 *   update: (seconds: number, fade: number, cameraQuaternion: import('three').Quaternion) => void,
 * }} The corona is a flat card that `update` turns to face the camera.
 */
export const buildSun = ({ radius, detail }) => {
  const group = new Group();
  const surface = new Mesh(new SphereGeometry(radius, 96, 64), surfaceMaterial(detail));
  const corona = new Mesh(new PlaneGeometry(radius * CORONA_REACH * 2, radius * CORONA_REACH * 2), coronaMaterial(radius));
  group.add(surface, corona);

  const update = (seconds, fade, cameraQuaternion) => {
    for (const { material } of [surface, corona]) {
      material.uniforms.uTime.value = seconds;
      material.uniforms.uFade.value = fade;
    }
    // The group carries the ecliptic's orientation; undo it.
    group.getWorldQuaternion(corona.quaternion).invert().multiply(cameraQuaternion);
  };
  return { group, surface, update };
};
