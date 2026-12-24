---
paths:
  - "index.html"
  - "vite.config.js"
  - "vercel.json"
  - "src/main.jsx"
  - "src/App.jsx"
  - "src/index.css"
  - "src/components/Terminal.jsx"
  - "public/**"
  - "scripts/generate-cv.mjs"
  - "scripts/check-vercel.mjs"
  - "tests/deployConfig.test.js"
---
# Performance, caching and SEO: invariants

Core Web Vitals were tuned on purpose; changes here regress real metrics. Full explanations: `docs/DECISIONS.md`, "Performance model", "Security headers" and "SEO / AEO layer".

- `vercel.json`: Vercel compiles every `source` with path-to-regexp v6, and one bad pattern fails the whole deployment while the old build keeps serving. Run `npm run check:vercel` after any edit.
- `index.html` holds inline critical CSS, an LQIP background and AVIF preloads for the landing poster. Google Fonts load with `media="print"` and are switched on from `src/main.jsx`, not by an inline `onload` (the CSP forbids it).
- The terminal's hero photo (`bg-hero.*`, ~200 kB) is gated on `html[data-hero]`, set by `App.jsx`. Never put it in an unconditional `body` rule or a preload.
- `App.jsx` lazy-loads `FloatingLines` and `CustomCursor`.
- `manualChunks` isolates `react-vendor`, `@vercel` and `vendor-three`; three's postprocessing stays out of `vendor-three` so it rides in the lazy `postfx` chunk.
- `OutputLine`'s custom `React.memo` comparator permanently freezes finished lines.
- `Terminal.jsx` turns the SVG turbulence loop off on Safari and pauses it under game and matrix overlays.
- Hashed assets are cached for a year; `index.html`, `cv.html` and `CV.pdf` always revalidate. `/CV.pdf` downloads as `Teo_Clerici_CV.pdf`.
- `style-src` allows `'unsafe-inline'` because terminal output is full of `style=""`; `script-src` never does.
- `robots.txt` allows GPTBot, ClaudeBot and Google-Extended on purpose. Machine-readable CV facts live only in the JSON-LD.
