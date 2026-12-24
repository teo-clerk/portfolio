# Terminal portfolio

Teo Clerici's portfolio: a React 19 + Vite SPA on Vercel. The site is one fake terminal where visitors type commands to read the CV, play and ask an AI. A first visit opens on the orbit landing (`src/intro`), an ordinary page with buttons that leads into the terminal. No routing, no scrolling page.

Rules for one area load from `.claude/rules/` when you touch its files: `webgl-and-intro.md`, `terminal-commands.md`, `performance-and-seo.md`. How each part works and why each rule exists: `docs/DECISIONS.md`. Read the matching section before changing a rule.

## Commands

```bash
npm run dev          # Vite dev server
npm run build        # production bundle; `prebuild` runs every gate below first
npm run preview      # serve the bundle (does NOT apply vercel.json headers)
npm run lint         # ESLint; clean today, keep it at 0 errors and 0 warnings
npm test             # Vitest unit tests (Node environment, no DOM)
npm run check:vercel # compile every vercel.json route pattern as Vercel does
npm run check:api    # load api/*.js under native Node ESM
node scripts/render-poster.mjs   # re-render landing posters + og-card.jpg (by hand)
```

`npm run build` runs `check:vercel`, `npm test`, `generate:cv` and `check:api` before Vite. Each gate catches a failure that once shipped silently: never skip or loosen one.

## Deployment

- **A failed Vercel deploy is silent**: the previous build keeps serving (production once froze for weeks on a rejected `vercel.json` pattern). After any push, check `gh api repos/teo-clerk/portfolio/commits/<sha>/status`.
- `api/ask.js` is a serverless function and does not run under `vite dev`. Use `vercel dev` to exercise the real AI path.
- `vite preview` does not send the security headers: test the CSP on a Vercel preview deployment.

## Security

- **CSP on every route** (`vercel.json`): `script-src 'self'`, with no `'unsafe-inline'` and no `'unsafe-eval'`. No inline event handlers, no `eval` / `new Function` (`calc` has its own parser in `src/utils/calc.js`). A third-party origin must be added to its directive, and `tests/deployConfig.test.js` pins the list.
- **Deep links are untrusted.** `?cmd=` runs only through `resolveDeepLink()` (`src/commands/deepLink.js`): exact registry commands with `category: 'cv'`, plus `help`, `tour` and `recruiter`. Never pattern commands (`?cmd=ask …` once fired billed AI requests), never anything with a side effect.
- **Terminal output is raw HTML.** Escape everything user-derived with `escapeHtml()` at every interpolation; AI replies go through `sanitizeAiHtml()`. `htmlToText()` is not a sanitiser.
- **Never look user input up in an object literal** (`THEMES[name]`): `({})['constructor']` is truthy. Use a `Map`.
- **The AI proxy takes `{ question }` only.** `api/ask.js` builds the prompt server-side, ignores any model, temperature or messages from the client, rate-limits per IP and never forwards upstream error bodies.
- `VITE_XAI_API_KEY` (`.env.local`) is used only behind `import.meta.env.DEV`, so it never reaches `dist/`. Keep it that way.
- Third-party iframes are sandboxed; every `target="_blank"` link has `rel="noopener noreferrer"` (a test checks).

## Content

- **CV facts come from the owner's knowledge base and dated CVs, not from this repo.** Work that was planned but not built must not be listed (a test guards the known cases).
- When a fact changes in `src/data/cvData.js`, update the JSON-LD (`alumniOf`, `worksFor`, `knowsAbout`, `knowsLanguage`) and the meta, OG and Twitter descriptions in `index.html` to match. Job titles must not drift.
- No hidden text aimed at crawlers: it was removed once as cloaking.

## Everywhere rules

- **`three` never reaches the critical path.** Only `src/intro/orbitScene.js` and `src/intro/scene/*` import it, behind the dynamic `import()` in `useOrbitScene.js`. The terminal background stays raw WebGL2.
- **One WebGL context at a time**: the landing's scene or the docked terminal's background, never both.
- **Never write a ref during render** (`react-hooks/refs` enforces it).
- Add a command as one object in its `src/commands/` module; `help`, Tab completion and `commands` derive from the registry.

## Layout

- `src/intro/`: the orbit landing. `introState.js`, `scenePolicy.js`, `labelLayout.js` and `stops.js` are pure and unit-tested: keep DOM and `three` out of them.
- `src/commands/`: the command registry. `src/hooks/useTerminal.js` runs it; `src/components/Terminal.jsx` draws it.
- `src/data/cvData.js`: the content store (CV, ASCII art, easter eggs). Like `eastereggs.commands.js`, it is long by design: keep additions beside their neighbours.
- `src/services/`: AI, weather and the shared system prompt. `src/utils/`: `escapeHtml`, `calc`, `themes`, `deviceTier`, `storage` (never throws), `sfx` (one shared `AudioContext`: never make your own).
- `AUDIT_AND_OPTIMIZATION.md`: the standing technical audit. It holds a few NUL bytes: use `grep -a`.
- `legacy/`: the pre-React version, reference only, not in the build.
- Do not recreate `portfolio.md` or another parallel context document.
