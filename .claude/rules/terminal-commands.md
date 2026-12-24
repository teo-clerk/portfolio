---
paths:
  - "src/commands/**"
  - "src/hooks/useTerminal.js"
  - "src/hooks/useTypewriter.js"
  - "src/components/Terminal.jsx"
  - "src/components/Command*.jsx"
  - "src/services/**"
  - "src/data/cvData.js"
  - "src/data/randomArt.js"
  - "src/utils/escapeHtml.js"
  - "src/utils/themes.js"
  - "src/utils/calc.js"
  - "src/utils/htmlToText.js"
  - "src/index.css"
  - "scripts/generate-cv.mjs"
  - "api/**"
  - "tests/commands.test.js"
  - "tests/escapeHtml.test.js"
---
# Terminal and commands: invariants

Full explanations: `docs/DECISIONS.md`, from "Command pipeline" to "AI integration".

## Pipeline

- `runCommand()` (`useTerminal.js`) → `resolveCommand()` (`registry.js`): exact names in `registry`, then `dynamicRegistry` in order, then "Command not found".
- `match()` gets the lowercased input; `runDynamic()` gets it **as typed**. A keyword argument goes through `keywordArg()` (phones capitalise the first letter). Matchers use `isCommand()`, so `sudo` does not swallow `sudoku`.
- Executors return optional fields: `outputContent` (HTML string), `shouldAnimate`, `specialAction` (side effect fired before the output is pushed), `earlyReturn: true` (the executor has taken over history and state). `ctx` carries the terminal's state surface (contract in `types.js`).

## New command

- One object in the right module. It appears in `help` when it has a `description`; registering a name twice throws in development.
- A CV section is `fromCvData('name', 'description', ['alias'])` plus its `cvData` key; add the key to `SECTIONS` in `scripts/generate-cv.mjs` if it belongs on `/cv`.

## Async commands

1. Push a placeholder entry with a unique `id` into `ctx.newHistory`, commit it with `ctx.setHistory`, clear the input, `setIsTyping(true)`.
2. `return { earlyReturn: true }`.
3. On resolve, patch that entry immutably by `id` (`{ ...i, content, isAnimated: true }`) and `setIsTyping(true)` again.

This is `weather`, and the pattern for a new command. `ask` **streams** instead: its entry has `isStreaming: true` (or `OutputLine`'s memo would freeze it after the first token), every patch keeps `isAnimated: false`, the last one sets `isStreaming: false`, and `.finally()` calls `setIsTyping(false)`.

## Output

- Clickable commands are `<span class="command-highlight" data-cmd="help">help</span>`, handled by `handleWrapperClick`. No onClick handlers.
- **ASCII art needs `class="ascii-art"`**: `useTypewriter` prints it at once; typed out, it froze the browser.
- In these template literals `\\s` in a regex matches a backslash and `\\n` prints as text.

## Typing state

- While `isTyping`, the input is **not** `disabled` (that dropped focus and closed phone keyboards): the handlers in `useTerminal.js` swallow keys, and a printable key, Enter or Escape skips the typewriter.
- `handleLineComplete(id)` keeps a stable identity and reads history through a ref: `OutputLine`'s memo freezes finished lines, so a closure over `history` goes stale.

## Themes

- `THEMES` in `src/utils/themes.js` recolours the terminal (inline `--accent-color` / `--terminal-bg` plus `data-theme`); the `[data-theme="…"]` blocks in `src/index.css` only add extras. Keep both in step.

## AI (`ask`)

- `src/services/systemPrompt.js` is shared by both paths and embeds the CV through `htmlToText()`. `api/ask.js` loads that chain under native Node ESM, so **every relative import in it needs an explicit `.js` extension** (`check:api` catches it).
- `aiService.js`: production posts `{ question }` to `/api/ask`; dev calls x.ai directly behind `import.meta.env.DEV`. The limit is 8 per minute per IP, in memory, best effort.
- `htmlToText` formats prompts; it is not a sanitiser. `sanitizeAiHtml()` allows only `strong/em/b/i/br/code`.
