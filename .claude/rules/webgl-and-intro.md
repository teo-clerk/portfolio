---
paths:
  - "src/intro/**"
  - "src/components/FloatingLines.jsx"
  - "src/components/CssFallback.jsx"
  - "src/utils/deviceTier.js"
  - "src/App.jsx"
  - "index.html"
  - "src/data/bootLines.js"
  - "src/data/featuredProjects.js"
  - "scripts/render-poster.mjs"
  - "tests/introState.test.js"
  - "tests/solarMap.test.js"
---
# WebGL background and orbit landing: invariants

Full explanations: `docs/DECISIONS.md`, "Background rendering tiers" and "Orbit landing".

## Terminal background (`FloatingLines.jsx`, raw WebGL2)

- `deviceTier.js` returns `none` (CSS gradient, no WebGL context), `low` (one wave, DPR 1.25, ~30 fps) or `high`. It is mounted **only while the terminal is docked**: do not move it out of that branch of `App.jsx`.
- The context is made in a **create-once effect with empty deps**; prop changes go through a second effect into a plain uniform object. Never add props to the first effect (it leaked a context on every render). Object and array props need a stable identity: module-scope constants.
- One oversized clip-space triangle, not a quad.
- The shader is **GLSL ES 1.00**, so it compiles on `webgl2` and `webgl`: no integer `min`/`max`, no uniform array indexed by anything but a constant or loop counter.
- `drawFrame` uses only locations cached by `createPipeline(gl)`. On `webglcontextrestored`, rebuild with `createPipeline`; never reuse a GL object.
- Teardown deletes buffer, shaders and program, then calls `loseContext()`.
- Time is wall-clock. The loop is gated on `IntersectionObserver`, `visibilitychange` and `paused` (from `onOverlayChange`).

## Landing

- `App.jsx` holds `session = { view, command }`. `Terminal` is mounted only while docked. `shouldShowIntro()` skips the landing for `?cmd=` or a tab that has already docked.
- `Landing.jsx` is real HTML and stays usable with no JS visuals. With no live scene, the same button opens the flat map (`isFlat` in `SolarMap.jsx`). Enter docks only from the home view.
- `scenePolicy.js` decides the 3D: `scene`, `poster` (the scene gave up in this tab) or `static`. `assessFrames()` keeps, steps down a rung, or gives up (from the landing only). Long frames count as evidence; a hidden tab restarts the check; every limit stays above 33.3 ms.
- **Docking** calls `onDock(command)` after the fly-in. **Undocking** happens in a later task, never inside the keydown that ran the command, or the same key press docks again.

## Scene

- `three` is reached only through the `import()` in `useOrbitScene.js`, after first contentful paint. The glow pass (`scene/postfx.js`) is a further dynamic import, on the `high` rung only: phones never request it. No React Three Fiber. `tests/introState.test.js` enforces this and the texture budgets.
- One context per mount, no rendering while hidden, clamped DPR. Dispose every geometry, material, texture (also those held only as uniforms), render target and the composer, then `forceContextLoss()`.
- Custom `ShaderMaterial`s end with three's `tonemapping_fragment` / `colorspace_fragment` includes. `BODY` is a define, not a uniform.
- Shaders compile before they are needed (`warmUp`), against the target frames are drawn into; the planets only after the first frame check says `keep`. `enterMap` waits for them, up to 1.2 s.
- One world at compressed scale (`scene/layout.js`). Planets orbit only while the map is open.
- **The poster is a render of the scene at t = 0.** Every motion is zero at t = 0, the star field is seeded, and nothing that differs between rungs may change the picture. **Never use `Math.random()` in the scene.** After any visible change, run `node scripts/render-poster.mjs` and commit the images.
- **Five places share the 23/20 portrait split**: `PORTRAIT_MAX_ASPECT`, the `<source media>` queries in `Landing.jsx`, `intro.css`, `solarMap.css` and the two poster preloads in `index.html`. The portrait poster is anchored `center top` there and in `computePosterZoom()`.

## Map

- `stops.js` maps the Sun and eight planets to CV sections. Panel text is `cvData` cleaned by `src/utils/sectionHtml.js`: never a second copy of a CV fact. The strip shows all nine stops without scrolling.
- Mars opens with cards (`FeaturedProjects.jsx`, `src/data/featuredProjects.js`): one plain sentence and a link each, no figures; `withoutItems()` keeps them out of the list below.
- **Open in terminal** and in-panel command buttons go through `resolveDeepLink()`.
- Planet names never overlap (`labelLayout.js`).
- Image textures are NASA public domain: list any new one in `src/intro/assets/CREDITS.md`.
