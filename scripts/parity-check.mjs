import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROMIUM_PATH = process.env.CHROMIUM_PATH ?? '/usr/bin/chromium';
const PLAYWRIGHT_FROM = process.env.PLAYWRIGHT_FROM ?? join(ROOT, 'package.json');
const LAUNCH_ARGS = [
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
  '--autoplay-policy=no-user-gesture-required',
];

const parseArgs = (argv) => {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--') && i + 1 < argv.length) {
      out[arg.slice(2)] = argv[++i];
    }
  }
  return out;
};

const hashText = (text) => {
  const normalized = String(text ?? '')
    .replace(/\b[A-Z][a-z]{2},\s+\d{1,2}\s+[A-Z][a-z]{2}\s+\d{4}\s+\d{2}:\d{2}:\d{2}\s+GMT\b/g, '<DATE>')
    .replace(/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)?\b/g, '<DATE>')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, '<TIME>')
    .replace(/\b[0-9a-f]{24,}\b/gi, '<HEX>')
    .replace(/\b\d+(?:\.\d+)?\b/g, '<N>')
    .replace(/\s+/g, ' ')
    .trim();
  return createHash('sha256').update(normalized).digest('hex').slice(0, 12);
};

const finishTyping = async (page, timeout = 20000) => {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const body = page.locator('#terminal-body');
    if ((await body.count()) === 0) return;
    const busy = await body.getAttribute('aria-busy').catch(() => 'false');
    if (busy !== 'true') return;
    const input = page.locator('#terminal-body input[type=text]');
    if ((await input.count()) > 0 && (await input.isEnabled().catch(() => false))) {
      await input.focus().catch(() => {});
    }
    await page.keyboard.press('Escape').catch(() => {});
    await page.waitForTimeout(40);
  }
  throw new Error('Timed out waiting for aria-busy="false"');
};

const openTerminal = async (page, baseUrl, path = '/') => {
  const target = new URL(path, baseUrl).toString();
  await page.goto(target, { waitUntil: 'domcontentloaded' });
  const body = page.locator('#terminal-body');
  const present = await body.waitFor({ state: 'attached', timeout: 1500 }).then(() => true).catch(() => false);
  if (!present) {
    const enterBtn = page.getByRole('button', { name: /enter terminal/i });
    await enterBtn.click({ timeout: 5000 });
  }
  await page.locator('#terminal-body input[type=text]').waitFor({ state: 'visible', timeout: 15000 });
  await finishTyping(page, 15000);
};

const run = async (page, cmd) => {
  await finishTyping(page, 20000);
  const lines = page.locator('#terminal-body .output-line');
  const beforeCount = await lines.count();
  const input = page.locator('#terminal-body input[type=text]');
  await input.focus();
  await input.fill(cmd);
  await input.press('Enter');
  await page.waitForTimeout(60);
  await finishTyping(page, 20000);
  if ((await page.locator('#terminal-body').count()) === 0) {
    return { text: '', html: '', addedLines: 0 };
  }
  const afterCount = await lines.count();
  const last = afterCount > 0 ? lines.nth(afterCount - 1) : null;
  const text = last ? await last.innerText() : '';
  const html = last ? await last.innerHTML() : '';
  return { text, html, addedLines: afterCount - beforeCount };
};

const installWindowOpenSpy = async (context) => {
  await context.addInitScript(() => {
    window.__openedUrls = [];
    window.open = (url) => {
      window.__openedUrls.push(String(url ?? ''));
      return { closed: false, close: () => {} };
    };
  });
};

const setupBulkRoutes = async (context, baseOrigin) => {
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (url.startsWith('mailto:')) return route.abort();
    if (url.startsWith(baseOrigin) || url.startsWith('data:') || url.startsWith('blob:')) {
      return route.continue();
    }
    return route.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' });
  });
};

const loadStaticInventory = async () => {
  const vite = await createServer({
    root: ROOT,
    logLevel: 'error',
    server: { middlewareMode: true },
    appType: 'custom',
    // Only the registry is loaded: scanning dependencies would outlive this server and log errors.
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const mod = await vite.ssrLoadModule('/src/commands/registry.js');
    const exactNames = [...mod.registry.keys()];
    const dynamicNames = mod.dynamicRegistry.map((c) => c.name);
    const aliases = [...mod.registry.entries()]
      .filter(([key, cmd]) => key !== cmd.name || cmd.aliasOf)
      .map(([key]) => key);
    return { exactNames, dynamicNames, aliases };
  } finally {
    await vite.close();
  }
};

const extractValidLangs = () => {
  const src = readFileSync(join(ROOT, 'src/commands/dynamic.commands.js'), 'utf8');
  const matches = [...src.matchAll(/lang === '([a-z]{2})'/g)].map((m) => m[1]);
  return matches.length > 0 ? [...new Set(matches)] : ['en', 'es', 'it', 'ca'];
};

const closeOverlayIfPresent = async (page) => {
  const dialog = page.locator('[role="dialog"]').first();
  if ((await dialog.count()) === 0) return false;
  await page.keyboard.press('Escape');
  await page.waitForTimeout(80);
  if ((await dialog.count()) > 0) {
    const closeBtn = dialog.locator('button').first();
    if ((await closeBtn.count()) > 0) await closeBtn.click().catch(() => {});
  }
  await dialog.waitFor({ state: 'detached', timeout: 3000 });
  const input = page.locator('#terminal-body input[type=text]');
  await input.waitFor({ state: 'visible', timeout: 3000 });
  return true;
};

const runBulkCommand = async (page, baseUrl, name, errors) => {
  const beforeErrors = errors.length;
  await page.evaluate(() => { window.__openedUrls = []; });
  const beforeTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));

  if (name === 'clear') {
    await run(page, 'pwd');
    const res = await run(page, 'clear');
    const remaining = await page.locator('#terminal-body .output-line').count();
    const ok = errors.length === beforeErrors && remaining === 0;
    return { name, ok, textHash: hashText(res.text), textStart: 'cleared' };
  }

  const res = await run(page, name);

  if (name === 'exit' || name === 'quit') {
    const gone = await page.locator('#terminal-body').waitFor({ state: 'detached', timeout: 5000 })
      .then(() => true).catch(() => false);
    return { name, ok: errors.length === beforeErrors && gone, textHash: hashText('undocked'), textStart: 'undocked' };
  }

  if (['game', 'pong', 'snake', 'matrix', 'doom'].includes(name)) {
    const closed = await closeOverlayIfPresent(page);
    const enabled = await page.locator('#terminal-body input[type=text]').isEnabled().catch(() => false);
    return {
      name,
      ok: errors.length === beforeErrors && closed && enabled,
      textHash: hashText(name),
      textStart: `[overlay:${name}]`,
    };
  }

  if (name === 'tour') {
    await page.waitForFunction(
      () => document.querySelectorAll('#terminal-body .output-line').length >= 3,
      null,
      { timeout: 5000 }
    );
    await finishTyping(page, 10000);
    const ok = errors.length === beforeErrors && res.addedLines > 0;
    await openTerminal(page, baseUrl);
    return { name, ok, textHash: hashText(res.text), textStart: res.text.slice(0, 60).replace(/\s+/g, ' ') };
  }

  const openedCount = await page.evaluate(() => window.__openedUrls.length);
  const afterTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
  const notFound = /command not found/i.test(res.text);
  const changed = res.addedLines > 0 || openedCount > 0 || beforeTheme !== afterTheme;
  const ok = errors.length === beforeErrors && !notFound && changed;
  return {
    name,
    ok,
    textHash: hashText(res.text),
    textStart: res.text.slice(0, 60).replace(/\s+/g, ' '),
  };
};

const collectInventoryCheck = async (page, baseUrl, staticInv) => {
  await openTerminal(page, baseUrl);
  const cmdOut = await run(page, 'commands');
  const cmdHighlights = await page.locator('#terminal-body .output-line').last()
    .locator('.command-highlight[data-cmd]').evaluateAll((els) => els.map((e) => e.getAttribute('data-cmd')));
  const helpOut = await run(page, 'help');
  const helpHighlights = await page.locator('#terminal-body .output-line').last()
    .locator('.command-highlight[data-cmd]').evaluateAll((els) => els.map((e) => e.getAttribute('data-cmd')));

  const missingInCommands = staticInv.exactNames.filter((n) => !cmdHighlights.includes(n));
  const ok = cmdOut.addedLines > 0 && helpOut.addedLines > 0 && helpHighlights.length > 0 && missingInCommands.length === 0;
  return {
    id: 'inventory',
    ok,
    note: `exact=${staticInv.exactNames.length}, dynamic=${staticInv.dynamicNames.length}, help=${helpHighlights.length}`,
  };
};

const recordCheck = async (checks, id, fn) => {
  try {
    const note = await fn();
    checks.push({ id, ok: true, note: note ?? 'ok' });
  } catch (err) {
    checks.push({ id, ok: false, note: err?.message ?? String(err) });
  }
};

const runDynamicChecks = async (context, baseUrl, checks) => {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openTerminal(page, baseUrl);

  await recordCheck(checks, 'dyn:calc-valid', async () => {
    const r = await run(page, 'calc 2+3*4');
    if (!r.text.includes('14')) throw new Error(`Expected 14, got: ${r.text}`);
    return '14';
  });

  await recordCheck(checks, 'dyn:calc-invalid', async () => {
    const before = errors.length;
    const r = await run(page, 'calc (1');
    if (errors.length > before) throw new Error('Page error on invalid calc');
    if (!/error/i.test(r.text)) throw new Error(`Expected error message, got: ${r.text}`);
    return 'handled';
  });

  for (const themeName of ['green', 'amber', 'purple', 'spiderman']) {
    await recordCheck(checks, `dyn:theme-${themeName}`, async () => {
      await run(page, `theme ${themeName}`);
      const actual = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      if (actual !== themeName) throw new Error(`Expected ${themeName}, got ${actual}`);
      return actual;
    });
  }

  await recordCheck(checks, 'dyn:theme-invalid', async () => {
    const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    const r = await run(page, 'theme nope');
    const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    if (before !== after) throw new Error(`Theme changed from ${before} to ${after}`);
    if (!/unknown theme/i.test(r.text)) throw new Error(`Unexpected output: ${r.text}`);
    return `stayed ${after}`;
  });

  const validLangs = extractValidLangs();
  const testLang = validLangs.find((l) => l !== 'en') ?? validLangs[0];
  await recordCheck(checks, `dyn:lang-${testLang}`, async () => {
    const r = await run(page, `lang ${testLang}`);
    if (/not fully supported/i.test(r.text) || r.addedLines === 0) throw new Error(`Unexpected: ${r.text}`);
    return testLang;
  });

  await recordCheck(checks, 'dyn:man-calc', async () => {
    const r = await run(page, 'man calc');
    if (!r.text.includes('MANUAL') || !r.text.includes('calc')) throw new Error(`Unexpected: ${r.text}`);
    return 'manual shown';
  });

  for (const cmd of ['open linkedin', 'Open LinkedIn']) {
    await recordCheck(checks, `dyn:${cmd}`, async () => {
      await page.evaluate(() => { window.__openedUrls = []; });
      let popupUrl = null;
      const onPopup = (p) => { popupUrl = p.url(); p.close().catch(() => {}); };
      page.once('popup', onPopup);
      await run(page, cmd);
      page.off('popup', onPopup);
      const urls = await page.evaluate(() => window.__openedUrls);
      const hit = popupUrl || urls.find((u) => u.includes('linkedin'));
      if (!hit || !hit.includes('linkedin')) throw new Error('LinkedIn not opened');
      return hit;
    });
  }

  await recordCheck(checks, 'dyn:sudo-ls', async () => {
    const r = await run(page, 'sudo ls');
    if (!/permission denied/i.test(r.text)) throw new Error(`Unexpected: ${r.text}`);
    return 'denied';
  });

  await recordCheck(checks, 'dyn:cowsay-caps', async () => {
    const r = await run(page, 'cowsay Hello World');
    if (!r.text.includes('Hello World')) throw new Error(`Capitals lost: ${r.text}`);
    return 'kept capitals';
  });

  await recordCheck(checks, 'dyn:volume-40', async () => {
    const r = await run(page, 'volume 40');
    if (!r.text.includes('40%')) throw new Error(`Unexpected: ${r.text}`);
    return '40%';
  });

  await page.close();
};

const runNetworkServiceChecks = async (browser, baseUrl, checks) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();

  const wttrFixture = {
    current_condition: [{ temp_C: '18', weatherDesc: [{ value: 'Sunny' }] }],
    nearest_area: [{ areaName: [{ value: 'Venice' }], country: [{ value: 'Italy' }] }],
  };

  let weatherStatus = 200;
  await ctx.route('https://wttr.in/**', (route) => {
    if (weatherStatus !== 200) return route.fulfill({ status: weatherStatus, body: 'err' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(wttrFixture) });
  });

  let askStatus = 200;
  await ctx.route('**/api/ask', (route) => {
    if (askStatus !== 200) return route.fulfill({ status: askStatus, contentType: 'application/json', body: JSON.stringify({ error: 'Server error' }) });
    const sse = 'data: {"delta":"Hello from "}\n\ndata: {"delta":"Grok!"}\n\ndata: [DONE]\n\n';
    return route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse });
  });

  await openTerminal(page, baseUrl);

  await recordCheck(checks, 'dyn:weather-ok', async () => {
    weatherStatus = 200;
    const r = await run(page, 'weather Venice');
    if (!r.text.includes('Venice, Italy: Sunny, 18°C')) throw new Error(`Got: ${r.text}`);
    return 'Venice, Italy: Sunny, 18°C';
  });

  await recordCheck(checks, 'dyn:weather-500', async () => {
    weatherStatus = 500;
    const r = await run(page, 'weather Venice');
    const usable = await page.locator('#terminal-body input[type=text]').isEnabled();
    if (!/failed to fetch weather/i.test(r.text) || !usable) throw new Error(`Got: ${r.text}`);
    return 'error handled, input usable';
  });

  await recordCheck(checks, 'dyn:ask-ok', async () => {
    askStatus = 200;
    const r = await run(page, 'ask hello');
    if (!r.text.includes('Hello from Grok!')) throw new Error(`Got: ${r.text}`);
    return 'streamed reply';
  });

  await recordCheck(checks, 'dyn:ask-500', async () => {
    askStatus = 500;
    const r = await run(page, 'ask hello');
    const usable = await page.locator('#terminal-body input[type=text]').isEnabled();
    if (!/server error|error/i.test(r.text) || !usable) throw new Error(`Got: ${r.text}`);
    return 'error handled, input usable';
  });

  await ctx.close();
};

const runBehaviorChecks = async (browser, baseUrl, checks) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  await installWindowOpenSpy(ctx);
  await setupBulkRoutes(ctx, new URL(baseUrl).origin);
  const page = await ctx.newPage();
  await openTerminal(page, baseUrl);

  await recordCheck(checks, 'beh:unknown-xss', async () => {
    const r = await run(page, 'nope <img src=x onerror="window.__xss=1">');
    const xss = await page.evaluate(() => Boolean(window.__xss));
    const imgCount = await page.locator('#terminal-body .output-line').last().locator('img').count();
    if (!/command not found/i.test(r.text) || xss || imgCount > 0) throw new Error('XSS or missing error');
    return 'escaped';
  });

  await recordCheck(checks, 'beh:arrow-up', async () => {
    await run(page, 'pwd');
    const input = page.locator('#terminal-body input[type=text]');
    await input.focus();
    await input.press('ArrowUp');
    const val = await input.inputValue();
    if (val !== 'pwd') throw new Error(`Expected pwd, got ${val}`);
    await input.fill('');
    return 'recalled pwd';
  });

  await recordCheck(checks, 'beh:tab-complete', async () => {
    const input = page.locator('#terminal-body input[type=text]');
    await input.focus();
    await input.fill('flo');
    await input.press('Tab');
    const val = await input.inputValue();
    if (val.length <= 3 || !val.startsWith('flo')) throw new Error(`Expected completion, got ${val}`);
    await input.fill('');
    return val;
  });

  await recordCheck(checks, 'beh:welcome-highlight-click', async () => {
    const p2 = await ctx.newPage();
    await openTerminal(p2, baseUrl);
    const before = await p2.locator('#terminal-body .output-line').count();
    await p2.locator('#terminal-body .output-line .command-highlight[data-cmd]').first().click();
    await finishTyping(p2, 10000);
    const after = await p2.locator('#terminal-body .output-line').count();
    await p2.close();
    if (after <= before) throw new Error('Click produced no output');
    return 'ran command';
  });

  await recordCheck(checks, 'beh:konami-god-mode', async () => {
    const seq = ['ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowLeft', 'ArrowRight', 'b', 'a'];
    for (const k of seq) await page.keyboard.press(k);
    await finishTyping(page, 5000);
    const text = await page.locator('#terminal-body').innerText();
    if (!text.includes('GOD MODE')) throw new Error('GOD MODE not found');
    return 'activated';
  });

  await recordCheck(checks, 'beh:palette', async () => {
    await page.keyboard.press('Control+k');
    await page.locator('.palette').waitFor({ state: 'visible', timeout: 3000 });
    await page.locator('.palette-input').fill('exper');
    await page.locator('.palette-input').press('Enter');
    await finishTyping(page, 10000);
    const lastText = await page.locator('#terminal-body .output-line').last().innerText();
    if (!/experience|h-farm|audi|essilorluxottica/i.test(lastText)) throw new Error('Experience did not run');
    await page.keyboard.press('Control+k');
    await page.locator('.palette').waitFor({ state: 'visible', timeout: 3000 });
    // The palette takes the focus in the next frame; no person is faster than that.
    await page.locator('.palette-input:focus').waitFor({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await page.locator('.palette').waitFor({ state: 'detached', timeout: 3000 });
    return 'open/run/esc ok';
  });

  await ctx.close();

  const motionCtx = await browser.newContext();
  const motionPage = await motionCtx.newPage();
  await recordCheck(checks, 'beh:type-to-skip-motion', async () => {
    await openTerminal(motionPage, baseUrl);
    const input = motionPage.locator('#terminal-body input[type=text]');
    await input.focus();
    await input.fill('help');
    await input.press('Enter');
    await motionPage.waitForFunction(
      () => document.querySelector('#terminal-body')?.getAttribute('aria-busy') === 'true',
      null,
      { timeout: 3000 }
    );
    await motionPage.keyboard.type('a');
    await motionPage.waitForFunction(
      () => document.querySelector('#terminal-body')?.getAttribute('aria-busy') === 'false',
      null,
      { timeout: 2000 }
    );
    return 'skipped';
  });
  await motionCtx.close();
};

const runChipAndDeepLinkAndPersistChecks = async (browser, baseUrl, checks) => {
  const mobileCtx = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 412, height: 915 },
    reducedMotion: 'reduce',
  });
  await setupBulkRoutes(mobileCtx, new URL(baseUrl).origin);
  await installWindowOpenSpy(mobileCtx);
  const mobilePage = await mobileCtx.newPage();

  await recordCheck(checks, 'chips:mobile-tap', async () => {
    await openTerminal(mobilePage, baseUrl);
    const chips = mobilePage.locator('.command-chip');
    const count = await chips.count();
    if (count === 0) throw new Error('No .command-chip elements found');
    const labels = await chips.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent));
    for (let i = 0; i < count; i++) {
      if (/tour/i.test(labels[i])) continue;
      const before = await mobilePage.locator('#terminal-body .output-line').count();
      await chips.nth(i).tap();
      await finishTyping(mobilePage, 10000);
      const after = await mobilePage.locator('#terminal-body .output-line').count();
      if (after <= before) throw new Error(`Chip ${labels[i]} produced no output`);
    }
    const tourIdx = labels.findIndex((l) => /tour/i.test(l));
    if (tourIdx !== -1) {
      const before = await mobilePage.locator('#terminal-body .output-line').count();
      await chips.nth(tourIdx).tap();
      await finishTyping(mobilePage, 10000);
      const after = await mobilePage.locator('#terminal-body .output-line').count();
      if (after <= before) throw new Error('Chip tour produced no output');
    }
    return `${count} chips tapped`;
  });
  await mobileCtx.close();

  const dlCtx = await browser.newContext({ reducedMotion: 'reduce' });
  await installWindowOpenSpy(dlCtx);
  let askCalls = 0;
  await dlCtx.route('**/*', (route) => {
    const url = route.request().url();
    if (url.includes('/api/ask')) { askCalls++; return route.abort(); }
    if (url.startsWith('mailto:')) return route.abort();
    return route.continue();
  });

  for (const cmd of ['recruiter', 'projects', 'help']) {
    await recordCheck(checks, `deeplink:allow-${cmd}`, async () => {
      const p = await dlCtx.newPage();
      await openTerminal(p, baseUrl, `/?cmd=${encodeURIComponent(cmd)}`);
      await p.waitForFunction(
        () => document.querySelectorAll('#terminal-body .output-line').length >= 2,
        null,
        { timeout: 5000 }
      );
      await finishTyping(p, 10000);
      await p.close();
      return 'ran';
    });
  }

  for (const raw of ['ask hi', 'email', 'theme green']) {
    await recordCheck(checks, `deeplink:block-${raw}`, async () => {
      const beforeAsk = askCalls;
      const p = await dlCtx.newPage();
      await openTerminal(p, baseUrl, `/?cmd=${encodeURIComponent(raw)}`);
      await p.waitForTimeout(1400);
      const lines = await p.locator('#terminal-body .output-line').count();
      const theme = await p.evaluate(() => document.documentElement.getAttribute('data-theme'));
      const opened = await p.evaluate(() => window.__openedUrls.length);
      await p.close();
      if (lines > 1 || askCalls > beforeAsk || theme === 'green' || opened > 0) {
        throw new Error(`Blocked deep link executed: lines=${lines}, ask=${askCalls - beforeAsk}, theme=${theme}`);
      }
      return 'blocked';
    });
  }

  await recordCheck(checks, 'theme:persists-reload', async () => {
    const p = await dlCtx.newPage();
    await openTerminal(p, baseUrl);
    await run(p, 'theme amber');
    await p.reload({ waitUntil: 'domcontentloaded' });
    await openTerminal(p, baseUrl);
    const theme = await p.evaluate(() => document.documentElement.getAttribute('data-theme'));
    await p.close();
    if (theme !== 'amber') throw new Error(`Expected amber after reload, got ${theme}`);
    return 'amber persisted';
  });

  await dlCtx.close();
};

const printTable = (checks, commands) => {
  const rows = [...checks, ...commands.map((c) => ({ id: `cmd:${c.name}`, ok: c.ok, note: c.textStart }))];
  for (const r of rows) {
    const status = r.ok ? 'PASS' : 'FAIL';
    process.stdout.write(`${r.id.padEnd(32)} ${status}  ${r.note}\n`);
  }
  const passed = rows.filter((r) => r.ok).length;
  process.stdout.write(`\nTotal: ${passed}/${rows.length} passed (${rows.length - passed} failed)\n`);
};

const compareReports = (current, otherPath) => {
  const other = JSON.parse(readFileSync(otherPath, 'utf8'));
  const curMap = new Map(current.commands.map((c) => [c.name, c]));
  const othMap = new Map(other.commands.map((c) => [c.name, c]));
  const onlyCurrent = [...curMap.keys()].filter((k) => !othMap.has(k));
  const onlyOther = [...othMap.keys()].filter((k) => !curMap.has(k));
  const diff = [...curMap.keys()].filter((k) => {
    const o = othMap.get(k);
    const c = curMap.get(k);
    return o && (c.ok !== o.ok || c.textHash !== o.textHash);
  });
  process.stdout.write('\n--- Compare ---\n');
  process.stdout.write(`Only in current: ${onlyCurrent.join(', ') || 'none'}\n`);
  process.stdout.write(`Only in other:   ${onlyOther.join(', ') || 'none'}\n`);
  process.stdout.write(`Changed (ok/hash): ${diff.join(', ') || 'none'}\n`);
};

/** Commands are split over this many pages that run side by side. */
const BULK_SHARDS = 4;

/** By name, not by position: adding a command must not move the others to a different page. */
const shardOf = (name) => createHash('sha256').update(name).digest()[0] % BULK_SHARDS;

const openBulkContext = async (browser, baseUrl) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await installWindowOpenSpy(context);
  await setupBulkRoutes(context, new URL(baseUrl).origin);
  return context;
};

const runCommandShard = async (browser, baseUrl, names) => {
  const context = await openBulkContext(browser, baseUrl);
  const errors = [];
  const openPage = async () => {
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('popup', (popup) => popup.close().catch(() => {}));
    await openTerminal(page, baseUrl);
    return page;
  };

  const results = [];
  let page = await openPage();
  for (const name of names) {
    try {
      results.push(await runBulkCommand(page, baseUrl, name, errors));
      if (name === 'exit' || name === 'quit') {
        await page.close();
        page = await openPage();
      } else if (name !== 'clear') {
        await run(page, 'clear');
      }
    } catch (err) {
      results.push({ name, ok: false, textHash: '', textStart: err?.message ?? String(err) });
    }
  }
  await context.close();
  return results;
};

const runInventoryAndDynamicChecks = async (browser, baseUrl, staticInv, checks) => {
  const context = await openBulkContext(browser, baseUrl);
  const page = await context.newPage();
  checks.push(await collectInventoryCheck(page, baseUrl, staticInv));
  await page.close();
  await runDynamicChecks(context, baseUrl, checks);
  await context.close();
};

const main = async () => {
  const args = parseArgs(process.argv.slice(2));
  const baseUrl = args.url ?? 'http://127.0.0.1:4173';
  const outPath = args.out ?? 'report.json';
  const { chromium } = createRequire(PLAYWRIGHT_FROM)('playwright-core');

  const staticInv = await loadStaticInventory();
  const browser = await chromium.launch({ executablePath: CHROMIUM_PATH, headless: true, args: LAUNCH_ARGS });
  const groups = [
    (checks) => runInventoryAndDynamicChecks(browser, baseUrl, staticInv, checks),
    (checks) => runNetworkServiceChecks(browser, baseUrl, checks),
    (checks) => runBehaviorChecks(browser, baseUrl, checks),
    (checks) => runChipAndDeepLinkAndPersistChecks(browser, baseUrl, checks),
  ];
  const shards = Array.from({ length: BULK_SHARDS }, (_, i) => staticInv.exactNames.filter((name) => shardOf(name) === i));

  let checks;
  let commands;
  try {
    // Every group has its own browser context, so none sees another's storage or history.
    const [checkLists, commandLists] = await Promise.all([
      Promise.all(groups.map(async (runGroup) => {
        const list = [];
        await runGroup(list);
        return list;
      })),
      Promise.all(shards.map((names) => runCommandShard(browser, baseUrl, names))),
    ]);
    checks = checkLists.flat();
    const byName = new Map(commandLists.flat().map((command) => [command.name, command]));
    commands = staticInv.exactNames.map((name) => byName.get(name));
  } finally {
    await browser.close();
  }

  const report = { url: baseUrl, commands, checks };
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  printTable(checks, commands);
  if (args.compare) compareReports(report, args.compare);

  const anyFailed = checks.some((c) => !c.ok) || commands.some((c) => !c.ok);
  if (anyFailed) process.exit(1);
};

main().catch((err) => {
  process.stderr.write(`${err.stack ?? err}\n`);
  process.exit(1);
});
