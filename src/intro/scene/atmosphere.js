/**
 * The air around a planet: haze on the limb and a glow beyond it, both lit
 * from the day side and reddening along the terminator. Two additive shells,
 * no textures. Used for the Earth, Venus, Mars and the ice giants.
 */
import { AdditiveBlending, BackSide, Color, FrontSide, Mesh, ShaderMaterial, SphereGeometry } from 'three';

const HAZE_SCALE = 1.004;

const vertexShader = /* glsl */ `
  varying vec3 vNormalW;
  varying vec3 vPositionW;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vPositionW = world.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const shellMaterial = ({ side, strength, color, dusk, nightGlow, sunPosition }) =>
  new ShaderMaterial({
    side,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uColor: { value: new Color(color) },
      uDusk: { value: new Color(dusk) },
      uNightGlow: { value: nightGlow },
      uSunPosition: { value: sunPosition },
      uFade: { value: 1 },
    },
    vertexShader,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uDusk;
      uniform float uNightGlow;
      uniform vec3 uSunPosition;
      uniform float uFade;
      varying vec3 vNormalW;
      varying vec3 vPositionW;
      void main() {
        vec3 normal = normalize(vNormalW);
        float facing = dot(normal, normalize(cameraPosition - vPositionW));
        float sunSide = dot(normal, normalize(uSunPosition - vPositionW));
        ${strength}
        float day = uNightGlow + (1.0 - uNightGlow) * smoothstep(-0.3, 0.45, sunSide);
        float dusk = smoothstep(-0.25, 0.0, sunSide) * (1.0 - smoothstep(0.0, 0.3, sunSide));
        vec3 colour = mix(uColor, uDusk, dusk * 0.55) * strength * day * uFade;
        gl_FragColor = vec4(colour, strength * day * uFade);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

/**
 * @param {{
 *   radius: number,
 *   color: string,
 *   dusk: string,
 *   scale?: number,
 *   haze?: number,
 *   glow?: number,
 *   nightGlow?: number,
 *   sunPosition: import('three').Vector3,
 * }} options `scale` is how far out the glow reaches (in planet radii), `haze`
 *   and `glow` the brightness of each shell. `sunPosition` is shared by reference.
 * @returns {{ shells: Mesh[], setFade: (fade: number) => void }}
 */
export const buildAtmosphere = ({ radius, color, dusk, scale = 1.06, haze = 0.55, glow = 0.6, nightGlow = 0.12, sunPosition }) => {
  const shared = { color, dusk, nightGlow, sunPosition };
  // Glow outside the limb, on the back faces of a larger shell. `facing` runs
  // from -limb at the planet's edge to 0 at the shell's own edge, so the glow
  // is brightest against the surface and fades to nothing outward.
  const limb = Math.sqrt(1 - 1 / scale ** 2).toFixed(4);
  const shells = [
    new Mesh(
      new SphereGeometry(radius * HAZE_SCALE, 96, 64),
      shellMaterial({
        ...shared,
        side: FrontSide,
        strength: `float strength = pow(1.0 - clamp(facing, 0.0, 1.0), 3.0) * ${haze.toFixed(3)};`,
      })
    ),
    new Mesh(
      new SphereGeometry(radius * scale, 96, 64),
      shellMaterial({
        ...shared,
        side: BackSide,
        strength: `float strength = pow(clamp(-facing / ${limb}, 0.0, 1.0), 2.6) * ${glow.toFixed(3)};`,
      })
    ),
  ];
  const setFade = (fade) => {
    for (const shell of shells) shell.material.uniforms.uFade.value = fade;
  };
  return { shells, setFade };
};
