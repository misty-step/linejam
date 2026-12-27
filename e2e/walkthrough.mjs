// Headed Chrome walkthrough against a live local `wrangler dev` (workerd +
// SQLite Durable Objects). Two real concurrent browser contexts — Host and
// Guest — play a whole game; a third, signed-out context reads the shared link.
//
//   xvfb-run -a node e2e/walkthrough.mjs            # all 9 viewport × mode runs
//   xvfb-run -a node e2e/walkthrough.mjs --only desktop-light
//   node e2e/walkthrough.mjs --headless --only desktop-light,desktop-dark,phone-light,phone-dark
//
// Every run asserts as it goes and fails loudly. Evidence lands in e2e/out/.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import jsQR from 'jsqr';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { root, startLocalWorker } from '../scripts/local.mjs';

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : null);
const only = flag('--only');
const headless = args.includes('--headless');
const browserMode = headless ? 'headless' : 'headed';
const out = flag('--out') ?? join(root, 'e2e/out');
const port = Number(flag('--port') ?? 8791);

const VIEWPORTS = {
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 },
  small: { width: 320, height: 568 },
};
const MODES = {
  light: { colorScheme: 'light', reducedMotion: 'no-preference' },
  dark: { colorScheme: 'dark', reducedMotion: 'no-preference' },
  reduced: { colorScheme: 'light', reducedMotion: 'reduce' },
};
const RECORD = new Set(['desktop-light', 'phone-light']);
const SPREADS = { lobby: 960, writing: 1080, reveal: 1120 };

const tokens = JSON.parse(readFileSync(join(root, 'folio/assets/tokens.json'), 'utf8'));
const checksums = JSON.parse(readFileSync(join(root, 'folio/assets/checksums.json'), 'utf8'));

// What the two players write. Word counts follow 1-2-3-4-5-4-3-2-1.
const LINES = {
  host: [
    'Lanterns',
    'drift upstream',
    'past sleeping orchards',
    'where the river forgets',
    'every name it ever carried',
    'and the reeds answer',
    'in small hours',
    'quietly, then',
    'gone',
  ],
  guest: [
    'Morning',
    'spills over',
    'the kitchen table',
    'crumbs keep their secrets',
    'until the kettle starts singing',
    'something about the tide',
    'coming back slowly',
    'for us',
    'again',
  ],
};

class Failure extends Error {}
function check(condition, message) {
  if (!condition) throw new Failure(message);
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

// WCAG relative luminance for the opaque sRGB faces and lettering of the entry keys.
function contrast(foreground, background) {
  const luminance = (rgb) => {
    const [r, g, b] = rgb.match(/\d+/g).map((part) => {
      const value = Number(part) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Collects everything the acceptance bar counts, per browser context. */
function watch(context, label, ledger, origin) {
  context.on('page', (page) => {
    page.on('console', (message) => {
      if (message.type() === 'error') ledger.consoleErrors.push(`${label}: ${message.text()}`);
      if (/content security policy/i.test(message.text())) ledger.cspViolations.push(`${label}: ${message.text()}`);
    });
    page.on('pageerror', (error) => ledger.pageErrors.push(`${label}: ${error.message}`));
    page.on('request', (request) => {
      ledger.requests++;
      const url = request.url();
      if (
        !url.startsWith(origin) &&
        !url.startsWith(origin.replace('http', 'ws')) &&
        !/^(data|blob|about):/.test(url)
      ) {
        ledger.externalRequests.push(`${label}: ${url}`);
      }
    });
    page.on('requestfailed', (request) => {
      // A navigation away aborts in-flight requests of the page being left.
      if (request.failure()?.errorText === 'net::ERR_ABORTED') return;
      ledger.failedRequests.push(`${label}: ${request.method()} ${request.url()} ${request.failure()?.errorText}`);
    });
    page.on('response', (response) => {
      if (response.status() >= 400)
        ledger.badResponses.push(`${label}: ${response.status()} ${response.request().method()} ${response.url()}`);
    });
    page.on('websocket', (socket) => {
      ledger.sockets++;
      socket.on('framereceived', (frame) => {
        if (typeof frame.payload === 'string') ledger.frames[label].push(frame.payload);
      });
    });
  });
  return context.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (event) =>
      window.__csp.push(`${event.violatedDirective} ${event.blockedURI}`)
    );
  });
}

/** Layout, target-size, type and overflow facts for whatever screen is showing. */
async function audit(page, name, viewportName, ledger) {
  const facts = await page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
    };
    const doc = document.documentElement;
    const targets = [
      ...document.querySelectorAll('button, a[href], input, textarea, [role="radio"], [role="menuitem"]'),
    ]
      .filter(visible)
      .map((el) => {
        const r = el.getBoundingClientRect();
        return {
          what: (el.getAttribute('aria-label') || el.textContent || el.id || el.tagName).trim().slice(0, 40),
          w: Math.round(r.width * 10) / 10,
          h: Math.round(r.height * 10) / 10,
        };
      });
    const inputs = [...document.querySelectorAll('input, textarea')]
      .filter(visible)
      .map((el) => parseFloat(getComputedStyle(el).fontSize));
    // Paths in a cropped viewBox can extend outside the SVG. Audit the rendered
    // viewport and every control, rather than off-camera scenery.
    const beyond = [...document.querySelectorAll('#app :not(svg *)')]
      .filter(
        (el) => !(el.matches('svg.b-land') && ['hidden', 'clip'].includes(getComputedStyle(el.parentElement).overflowX))
      )
      .filter(visible)
      .filter(
        (el) => el.getBoundingClientRect().right > doc.clientWidth + 0.5 || el.getBoundingClientRect().left < -0.5
      )
      .map((el) => el.className || el.tagName);
    const families = new Set();
    for (const el of document.querySelectorAll('#app :not(svg *)')) {
      if (
        visible(el) &&
        el.childNodes.length &&
        [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())
      ) {
        // 'Linejam Digits' is IBM Plex Mono narrowed to 0-9; judge the face behind it.
        const stack = getComputedStyle(el)
          .fontFamily.split(',')
          .map((f) => f.trim().replace(/["']/g, ''));
        families.add(stack.find((f) => f !== 'Linejam Digits'));
      }
    }
    const unnamed = [...document.querySelectorAll('button, a[href]')]
      .filter(visible)
      .filter((el) => !(el.getAttribute('aria-label') || el.textContent).trim())
      .map((el) => el.outerHTML.slice(0, 80));
    const spread = document.querySelector('.spread');
    const topbar = document.querySelector('.topbar');
    return {
      overflow: doc.scrollWidth - doc.clientWidth,
      beyond,
      targets,
      inputs,
      families: [...families],
      unnamed,
      spreadWidth: spread ? Math.round(spread.getBoundingClientRect().width) : null,
      columns: spread ? getComputedStyle(spread).gridTemplateColumns.split(' ').length : null,
      footer: Boolean(document.querySelector('footer')),
      topbarBackground: getComputedStyle(topbar).backgroundColor,
      topbarHeight: Math.round(topbar.getBoundingClientRect().height),
      topbarBackdrop: getComputedStyle(topbar).backdropFilter,
      csp: window.__csp,
    };
  });
  const where = `${ledger.config} ${name}`;
  check(facts.overflow === 0, `${where}: horizontal overflow ${facts.overflow}px`);
  check(facts.beyond.length === 0, `${where}: elements beyond the viewport: ${facts.beyond.join(', ')}`);
  check(facts.csp.length === 0, `${where}: CSP violations ${facts.csp.join('; ')}`);
  check(facts.unnamed.length === 0, `${where}: controls without an accessible name: ${facts.unnamed.join(' | ')}`);
  check(
    facts.inputs.every((size) => size >= 16),
    `${where}: input text below 16px: ${facts.inputs}`
  );
  const allowed = ['Pixelify Sans', 'Instrument Serif', 'IBM Plex Sans', 'IBM Plex Mono'];
  check(
    facts.families.every((f) => allowed.includes(f)),
    `${where}: unexpected font families: ${facts.families}`
  );
  check(facts.topbarHeight <= 60, `${where}: top bar wrapped (${facts.topbarHeight}px)`);
  check(facts.topbarBackdrop === 'none', `${where}: top bar uses backdrop-filter`);
  check(
    facts.footer === (name === 'landing' || name === 'invite'),
    `${where}: only the welcome screen should have a footer`
  );
  if (name === 'lobby') {
    const palette = ledger.config.endsWith('-dark') ? tokens.dark : tokens.light;
    check(facts.topbarBackground === hexToRgb(palette.bg), `${where}: in-game top bar is not opaque --bg`);
  }
  if (viewportName !== 'desktop') {
    const small = facts.targets.filter((t) => t.w < 44 || t.h < 44);
    check(small.length === 0, `${where}: touch targets under 44×44: ${JSON.stringify(small)}`);
    check(facts.columns === null || facts.columns === 1, `${where}: phone layout is not one column`);
  } else if (SPREADS[name]) {
    check(
      Math.abs(facts.spreadWidth - SPREADS[name]) <= 2,
      `${where}: spread is ${facts.spreadWidth}px, expected ~${SPREADS[name]}px`
    );
    check(facts.columns === 2, `${where}: desktop spread has ${facts.columns} columns`);
  }
  ledger.audits.push({
    screen: name,
    overflow: facts.overflow,
    minTarget: Math.min(...facts.targets.map((t) => Math.min(t.w, t.h))),
    targets: facts.targets.length,
    fonts: facts.families,
    spreadWidth: facts.spreadWidth,
  });
}

/** [L1-7.5] At 200% text the screen still has no horizontal overflow. */
async function auditLargeText(page, name, ledger) {
  const overflow = await page.evaluate(async () => {
    const rootEl = document.documentElement;
    rootEl.style.fontSize = '200%';
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const result = rootEl.scrollWidth - rootEl.clientWidth;
    rootEl.style.fontSize = '';
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return result;
  });
  check(overflow === 0, `${ledger.config} ${name}: ${overflow}px horizontal overflow at 200% text`);
  ledger.largeText.push({ screen: name, overflowAt200: overflow });
}

async function shot(page, config, name, shots, { fullPage = false } = {}) {
  const file = `${config}-${name}.png`;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(280); // let the 220ms screen transition finish
  await page.screenshot({ path: join(out, file), fullPage });
  shots.push(file);
}

async function qrDecode(page) {
  const png = PNG.sync.read(await page.locator('.qr-plate').screenshot());
  const result = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  check(result, 'QR did not decode');
  return result.data;
}

/** The tokens, the canonical assets and the inline SVG geometry, checked in the page. */
async function auditIdentity(page, mode, ledger, origin) {
  const set = mode.colorScheme === 'dark' ? tokens.dark : tokens.light;
  const seen = await page.evaluate(() => {
    const css = getComputedStyle(document.documentElement);
    const names = [
      '--bg',
      '--bg-desk',
      '--surface',
      '--ink',
      '--ink-muted',
      '--hairline',
      '--accent',
      '--accent-ink',
      '--danger',
      '--heart',
      '--gold',
      '--b-key',
      '--b-edge',
    ];
    return {
      vars: Object.fromEntries(names.map((n) => [n, css.getPropertyValue(n).trim()])),
      body: getComputedStyle(document.body).backgroundColor,
      theme: document.documentElement.dataset.theme ?? 'system',
    };
  });
  const expected = {
    '--bg': set.bg,
    '--bg-desk': set.bgDesk,
    '--surface': set.surface,
    '--ink': set.ink,
    '--ink-muted': set.inkMuted,
    '--hairline': set.hairline,
    '--accent': set.accent,
    '--accent-ink': set.accentInk,
    '--danger': set.danger,
    '--heart': set.heartActive,
    '--gold': set.gold,
    '--b-key': set.key,
    '--b-edge': set.edge,
  };
  for (const [name, value] of Object.entries(expected)) {
    check(seen.vars[name] === value, `${ledger.config}: ${name} is ${seen.vars[name]}, tokens.json says ${value}`);
  }
  check(seen.body === hexToRgb(set.bg), `${ledger.config}: body background ${seen.body}`);
  check(seen.theme === 'system', `${ledger.config}: first visit should follow System, got ${seen.theme}`);

  // Served bytes match folio/assets/checksums.json exactly.
  const served = await page.evaluate(async (names) => {
    const out = {};
    for (const name of names) {
      const bytes = await (await fetch(`/folio/${name}`)).arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      out[name] = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    }
    return out;
  }, Object.keys(checksums));
  for (const [name, expectedHash] of Object.entries(checksums)) {
    check(served[name] === expectedHash, `${ledger.config}: /folio/${name} sha256 ${served[name]} != ${expectedHash}`);
    const local = createHash('sha256')
      .update(readFileSync(join(root, 'folio/assets', name)))
      .digest('hex');
    check(local === expectedHash, `folio/assets/${name} itself does not match checksums.json`);
  }
  ledger.checksums = Object.keys(served).length;

  // Inline SVG reproduces each file's elements and attributes exactly.
  const drift = await page.evaluate(async () => {
    const shape = (el) => ({
      tag: el.tagName.toLowerCase(),
      attrs: Object.fromEntries([...el.attributes].map((a) => [a.name, a.value]).sort()),
      kids: [...el.children].map(shape),
    });
    const problems = [];
    const pairs = [
      ['.brand .mark svg', 'mark'],
      ['.b-intro h1 svg', 'wordmark'],
      ['.b-world svg.b-land', 'valley'],
    ];
    for (const option of document.querySelectorAll('[data-emblem]'))
      pairs.push([`[data-emblem="${option.dataset.emblem}"] svg`, `emblem-${option.dataset.emblem}`]);
    for (const [selector, file] of pairs) {
      const inline = document.querySelector(selector);
      const text = await (await fetch(`/folio/${file}.svg`)).text();
      const canonical = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
      if (
        !inline ||
        !inline.getBoundingClientRect().width ||
        !inline.getBoundingClientRect().height ||
        JSON.stringify(shape(inline)) !== JSON.stringify(shape(canonical))
      )
        problems.push(file);
    }
    return { problems, compared: pairs.length };
  });
  check(drift.problems.length === 0, `${ledger.config}: inline SVG differs from folio file: ${drift.problems}`);
  check(
    drift.compared === 11,
    `${ledger.config}: expected heart, wordmark, valley and 8 emblems, compared ${drift.compared}`
  );
  ledger.inlineSvgCompared = drift.compared;

  for (const path of [
    '/favicon.ico',
    '/apple-touch-icon.png',
    '/icon-192.png',
    '/icon-512.png',
    '/icon-maskable-512.png',
  ]) {
    const response = await page.request.get(origin + path);
    check(response.status() === 200, `${path} answered ${response.status()}`);
  }
}

/** [D1-1] A scene above the controls, a different pair of creatures below the fold. */
async function auditWelcome(page, config, palette) {
  const cover = await page.evaluate(async () => {
    await document.fonts.ready;
    // Guest readiness changes New room from disabled to gold. Measure the
    // exact resting tokens after that transition, even on a fast local load.
    const create = document.querySelector('.b-deck [data-action="create"]');
    await Promise.all(create.getAnimations().map((animation) => animation.finished));
    const world = document.querySelector('.landing .b-world').getBoundingClientRect();
    const deck = document.querySelector('.landing .b-deck').getBoundingClientRect();
    const footer = document.querySelector('footer');
    const actions = ['create', 'join-form'].map((id) => {
      const style = getComputedStyle(document.querySelector(`.b-deck [data-action="${id}"]`));
      return { id, color: style.color, background: style.backgroundColor, font: style.fontFamily };
    });
    const keys = [...document.querySelectorAll('.b-deck [data-emblem]')];
    const sprites = Object.fromEntries(keys.map((el) => [el.dataset.emblem, el.querySelector('svg').innerHTML]));
    const cast = (selector) =>
      [...document.querySelectorAll(`${selector} .b-land [data-cast]`)].map((el) =>
        el.innerHTML === sprites[el.dataset.cast] ? el.dataset.cast : 'unknown'
      );
    return {
      fullWidth: Math.abs(world.width - document.documentElement.clientWidth) <= 1,
      aboveDeck: world.height > 0 && world.bottom <= deck.top + 1,
      belowFold: footer.getBoundingClientRect().top + scrollY >= innerHeight - 1,
      studio: [...footer.querySelectorAll('a[href]')].some((el) => el.origin === 'https://mistystep.io'),
      navigation: Boolean(footer.querySelector('[data-action="help"]') && footer.querySelector('a[href="/poems"]')),
      actions,
      home: cast('.b-world'),
      footer: cast('footer'),
      labels: keys.map((el) => el.getAttribute('aria-label')),
      sprites,
    };
  });
  check(cover.fullWidth && cover.aboveDeck, `${config}: the valley should span the screen above the keys`);
  check(cover.belowFold && cover.studio, `${config}: missing studio credit below the first viewport`);
  check(
    cover.home.join() === 'loom,vesper' && cover.footer.join() === 'pinwheel,lattice',
    `${config}: incorrect valley sprites on cover (${cover.home}) or footer (${cover.footer})`
  );
  check(
    cover.labels.join() === 'Gilly,Turnip,Kindle,Wisp,Fang,Orbit,Boba,Morel',
    `${config}: incorrect cast labels ${cover.labels}`
  );
  check(cover.navigation, `${config}: footer is missing help or Your poems`);
  for (const { id, font, color, background } of cover.actions) {
    check(font.includes('Pixelify Sans'), `${config}: ${id} uses ${font}`);
    check(contrast(color, background) >= 4.5, `${config}: ${id} has low contrast (${color} on ${background})`);
    if (id === 'create')
      check(
        color === hexToRgb(palette.goldInk) && background === hexToRgb(palette.gold),
        `${config}: New room lost its gold palette (${color} on ${background})`
      );
  }
  return cover.sprites;
}

async function auditKeys(page, config, palette) {
  await page.locator('[data-emblem="orrery"]').click();
  await page.waitForTimeout(240);
  const keys = await page.locator('[data-emblem]').evaluateAll((options) =>
    options.map((el) => {
      const style = getComputedStyle(el);
      return {
        id: el.dataset.emblem,
        selected: el.getAttribute('aria-checked') === 'true',
        background: style.backgroundColor,
        border: style.borderTopColor,
        width: parseFloat(style.borderTopWidth),
        shadow: style.boxShadow,
      };
    })
  );
  const pressed = keys.find((key) => key.id === 'orrery');
  for (const key of keys) {
    const selected = key.id === 'orrery';
    check(
      key.selected === selected && key.background === hexToRgb(selected ? palette.gold : palette.key),
      `${config}: ${key.id} selection and key face do not match: ${key.background}`
    );
    check(key.width > 0 && key.border === hexToRgb(palette.edge), `${config}: ${key.id} lacks a visible outline`);
    if (!selected) check(key.shadow !== 'none' && key.shadow !== pressed.shadow, `${config}: ${key.id} is not raised`);
  }
}

async function motionFacts(page, selector) {
  return page.evaluate((sel) => {
    const s = getComputedStyle(document.querySelector(sel));
    return { name: s.animationName, duration: s.animationDuration, easing: s.animationTimingFunction };
  }, selector);
}

async function type(page, selector, text, slow) {
  if (slow) {
    await page.locator(selector).click();
    await page.locator(selector).pressSequentially(text, { delay: 28 });
  } else {
    await page.locator(selector).fill(text);
  }
}

async function runConfig(browser, origin, viewportName, modeName) {
  const config = `${viewportName}-${modeName}`;
  const viewport = VIEWPORTS[viewportName];
  const mode = MODES[modeName];
  const recording = !headless && RECORD.has(config);
  const ledger = {
    config,
    viewport: `${viewport.width}x${viewport.height}`,
    mode: modeName,
    consoleErrors: [],
    pageErrors: [],
    cspViolations: [],
    failedRequests: [],
    badResponses: [],
    externalRequests: [],
    requests: 0,
    sockets: 0,
    frames: { host: [], guest: [], spectator: [] },
    audits: [],
    largeText: [],
    steps: [],
    screenshots: [],
  };
  const step = (text) => {
    ledger.steps.push(text);
    console.log(`  [${config}] ${text}`);
  };
  const options = {
    viewport,
    colorScheme: mode.colorScheme,
    reducedMotion: mode.reducedMotion,
    deviceScaleFactor: 1,
    hasTouch: viewportName !== 'desktop',
    isMobile: viewportName !== 'desktop',
    permissions: ['clipboard-read', 'clipboard-write'],
    ...(recording ? { recordVideo: { dir: join(out, 'video-raw', config), size: viewport } } : {}),
  };
  const hostContext = await browser.newContext(options);
  const guestContext = await browser.newContext(options);
  const readerContext = await browser.newContext({
    viewport,
    colorScheme: mode.colorScheme,
    reducedMotion: mode.reducedMotion,
  });
  // A late arrival: joins mid-game and watches. Nothing hidden may ever reach this context.
  const spectatorContext = await browser.newContext({
    viewport,
    colorScheme: mode.colorScheme,
    reducedMotion: mode.reducedMotion,
    hasTouch: viewportName !== 'desktop',
    isMobile: viewportName !== 'desktop',
  });
  await watch(hostContext, 'host', ledger, origin);
  await watch(guestContext, 'guest', ledger, origin);
  await watch(spectatorContext, 'spectator', ledger, origin);
  const readerLedger = {
    ...ledger,
    consoleErrors: [],
    pageErrors: [],
    cspViolations: [],
    failedRequests: [],
    badResponses: [],
    externalRequests: [],
    frames: { reader: [] },
  };
  await watch(readerContext, 'reader', readerLedger, origin);
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  const spectator = await spectatorContext.newPage();
  const slow = recording;

  try {
    // ── Landing ──
    await host.goto(origin + '/');
    await host.locator('[data-action="create"]:not([disabled])').waitFor();
    await auditIdentity(host, mode, ledger, origin);
    for (const label of ['Pen name', 'Emblem', 'New room', 'Join']) {
      check(
        await host.getByText(label, { exact: true }).first().isVisible(),
        `${config}: landing label "${label}" missing`
      );
    }
    check((await host.locator('[data-emblem]').count()) === 8, `${config}: emblem picker does not offer 8 emblems`);
    check((await host.locator('[data-emblem][aria-checked="true"]').count()) === 1, `${config}: no emblem preselected`);
    check(!(await host.locator('#room-code').isVisible()), `${config}: room code shown before Join`);
    const set = mode.colorScheme === 'dark' ? tokens.dark : tokens.light;
    const sprites = await auditWelcome(host, config, set);
    await auditKeys(host, config, set);
    check(
      await host.evaluate(() => !performance.getEntriesByType('resource').some((r) => r.name.endsWith('.mp4'))),
      `${config}: loaded video before request`
    );
    await host.locator('.watch').click();
    await host.waitForFunction(() => document.querySelector('video')?.currentTime > 0.1);
    const film = host.locator('video');
    const cut = viewport.height >= viewport.width ? 'tall' : 'wide';
    check(
      await film.evaluate((v, name) => v.currentSrc.endsWith(`/film/${name}.mp4`) && v.textTracks.length === 1, cut),
      `${config}: trailer cut or captions`
    );
    // Check the same recovery control a player sees if the video fails to decode.
    await film.dispatchEvent('error', { bubbles: false });
    const fallback = await host.locator('.cinema a').boundingBox();
    check(fallback && fallback.width >= 44 && fallback.height >= 44, `${config}: small trailer recovery link`);
    await host.keyboard.press('Escape');
    await film.waitFor({ state: 'detached' });
    check(
      (await host.locator('[data-emblem="orrery"]').getAttribute('aria-checked')) === 'true',
      `${config}: lost emblem after trailer`
    );
    await host.evaluate(() => window.scrollTo(0, 0));
    const screenMotion = await motionFacts(host, '.screen');
    if (mode.reducedMotion === 'reduce') {
      const animations = await host
        .locator('svg.b-land')
        .evaluateAll(
          (scenes) =>
            scenes.flatMap((scene) => scene.getAnimations({ subtree: true })).filter((a) => a.playState === 'running')
              .length
        );
      check(animations === 0, `${config}: the reduced-motion valley still moves`);
      check(
        screenMotion.name === 'crossfade' && parseFloat(screenMotion.duration) <= 0.12,
        `${config}: reduced motion still animates: ${JSON.stringify(screenMotion)}`
      );
    } else {
      check(
        screenMotion.name === 'screen-in' && screenMotion.duration === '0.22s',
        `${config}: screen transition is ${JSON.stringify(screenMotion)}, expected 220ms`
      );
      check(screenMotion.easing === 'cubic-bezier(0.23, 1, 0.32, 1)', `${config}: easing is ${screenMotion.easing}`);
    }
    ledger.motion = screenMotion;

    // A blank pen name is refused at the control, with a reason.
    await host.locator('[data-action="create"]').click();
    await host.locator('#pen-name-error:has-text("Enter a pen name")').waitFor();
    await type(host, '#pen-name', 'Marlowe', slow);
    // Keyboard: the emblem picker is one radio group moved with the arrow keys.
    await host.locator('[data-emblem="orrery"]').focus();
    await host.keyboard.press('ArrowRight');
    check(
      (await host.locator('[data-emblem="arch"]').getAttribute('aria-checked')) === 'true',
      `${config}: ArrowRight did not move the emblem selection`
    );
    check(
      await host.locator('[data-emblem="arch"]').evaluate((el) => el === document.activeElement),
      `${config}: focus did not follow the selection`
    );
    await host.keyboard.press('ArrowLeft');
    check(
      (await host.locator('[data-emblem="orrery"]').getAttribute('aria-checked')) === 'true',
      `${config}: ArrowLeft did not move the emblem selection`
    );
    check(
      (await host.locator('[data-emblem][tabindex="0"]').count()) === 1,
      `${config}: the radio group has more than one tab stop`
    );
    await host.waitForTimeout(240);
    await audit(host, 'landing', viewportName, ledger);
    await auditLargeText(host, 'landing', ledger);
    await shot(host, config, 'landing', ledger.screenshots);
    if (modeName === 'light') await shot(host, config, 'footer', ledger.screenshots, { fullPage: true });
    await host.locator('footer [data-action="to-top"]').click();
    check(
      await host.evaluate(() => scrollY === 0 && document.activeElement.matches('.brand')),
      `${config}: Back to top did not return focus to the home link`
    );
    step('Pixel Pass welcome: two valleys, eight keys, blank pen name refused');

    // ── Create room → lobby ──
    await host.locator('[data-action="create"]').click();
    await host.waitForURL(/\/room\/[2-9A-HJ-NP-Z]{4}$/);
    const code = new URL(host.url()).pathname.split('/').pop();
    await host.locator('.code-big').waitFor();
    check((await host.locator('.code-big').innerText()) === code, `${config}: lobby shows a different code`);
    check((await host.locator('.code-badge').innerText()) === code, `${config}: top bar badge missing the code`);
    step(`room ${'····'} created (4-char Parlor-alphabet code)`);

    // One player: the start control is disabled and says another is needed.
    const start = host.locator('[data-action="start"]');
    check(await start.isDisabled(), `${config}: Start game enabled with one player`);
    check((await host.locator('#start-note').innerText()) === 'Need 2 players', `${config}: start note missing`);
    check((await host.locator('.count').innerText()) === '1/8', `${config}: player count is not 1/8`);

    // The QR encodes the live join URL, with a 4-module quiet zone, on a white plate.
    const joinUrl = `${origin}/join?code=${code}`;
    const decoded = await qrDecode(host);
    check(decoded === joinUrl, `${config}: QR encodes ${decoded}, expected ${joinUrl}`);
    const qr = await host.locator('.qr-plate').evaluate((el) => {
      const svg = el.querySelector('svg');
      const size = Number(svg.getAttribute('viewBox').split(' ')[2]);
      const path = svg.querySelector('path').getAttribute('d');
      const xs = [...path.matchAll(/M(\d+) (\d+)h(\d+)/g)].flatMap((m) => [Number(m[1]), Number(m[1]) + Number(m[3])]);
      const ys = [...path.matchAll(/M(\d+) (\d+)h/g)].map((m) => Number(m[2]));
      return {
        size,
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys) + 1,
        width: el.getBoundingClientRect().width,
        plate: getComputedStyle(svg.querySelector('rect')).fill,
        ink: getComputedStyle(svg.querySelector('path')).fill,
      };
    });
    check(
      qr.minX === 4 && qr.minY === 4 && qr.maxX === qr.size - 4 && qr.maxY === qr.size - 4,
      `${config}: QR quiet zone is not 4 modules: ${JSON.stringify(qr)}`
    );
    check(
      qr.plate === 'rgb(255, 255, 255)' && qr.ink === hexToRgb(tokens.light.ink),
      `${config}: QR colors ${qr.plate} / ${qr.ink}`
    );
    if (viewportName === 'desktop')
      check(Math.abs(qr.width - 216) <= 1, `${config}: QR is ${qr.width}px, expected ~216px`);
    ledger.qr = { decodes: true, modules: qr.size - 8, quietZone: 4, widthPx: Math.round(qr.width) };

    // Tap-to-copy on the code; Share invite copies the join link.
    await host.locator('[data-action="copy-code"]').click();
    await host.locator('[data-flash="copy-code"]:has-text("Code copied")').waitFor();
    check(
      (await host.evaluate(() => navigator.clipboard.readText())) === code,
      `${config}: clipboard does not hold the code`
    );
    await host.locator('[data-action="share-invite"]').click();
    await host.locator('[data-flash="share-invite"]:has-text("Link copied")').waitFor();
    check(
      (await host.evaluate(() => navigator.clipboard.readText())) === joinUrl,
      `${config}: clipboard does not hold the join link`
    );
    check((await host.locator('[aria-label="Invitation"]').count()) === 1, `${config}: more than one invitation area`);
    step('lobby: start disabled at 1 player; QR decodes to the live join URL; copy + share invite');

    // ── Guest joins through the URL the QR encodes ──
    await guest.goto(decoded);
    await guest.locator('#room-code').waitFor();
    check((await guest.locator('#room-code').inputValue()) === code, `${config}: join link did not prefill the code`);
    check((await guest.locator('#pen-name').inputValue()) === '', `${config}: join link prefilled a pen name`);
    check(!(await guest.locator('[data-action="create"]').count()), 'An invite offered a different room');
    await audit(guest, 'invite', viewportName, ledger);
    await auditLargeText(guest, 'invite', ledger);
    if (modeName === 'light')
      await shot(guest, config, 'invite', ledger.screenshots, { fullPage: viewportName === 'small' });
    await type(guest, '#pen-name', 'Ines', slow);
    await guest.locator('[data-emblem="vesper"]').click();
    if (modeName === 'dark') await guest.locator('#pen-name').press('Enter');
    else await guest.locator('[data-form="join"] button[type="submit"]').click();
    await guest.waitForURL(new RegExp(`/room/${code}$`));
    await guest.locator('.roster .member:not(.is-open)').nth(1).waitFor();
    await host.locator('.roster .member:not(.is-open)').nth(1).waitFor();
    check(
      (await host.locator('.count').innerText()) === '2/8',
      `${config}: host did not see the guest arrive in real time`
    );
    check(
      (await guest.locator('#start-note').innerText()) === 'Waiting for host',
      `${config}: guest is not told they wait for the host`
    );
    check((await guest.locator('[data-action="start"]').count()) === 0, `${config}: guest sees a start control`);
    const rosterText = await host.locator('.roster').innerText();
    check(
      /Marlowe/.test(rosterText) && /Ines/.test(rosterText) && /Host/.test(rosterText) && /You/.test(rosterText),
      `${config}: roster is missing names or the host mark: ${rosterText}`
    );
    // Stored IDs must resolve to the chosen sprites from both seats.
    for (const [seat, page] of [host, guest].entries()) {
      const roster = await page
        .locator('.roster .member:not(.is-open) .emblem')
        .evaluateAll((els) =>
          els.map((el) => ({ sprite: el.querySelector('svg').innerHTML, you: el.classList.contains('is-you') }))
        );
      check(
        roster.length === 2 && roster[0].sprite === sprites.orrery && roster[1].sprite === sprites.vesper,
        `${config}: wrong creatures in seat ${seat}'s roster`
      );
      check(roster[seat].you && !roster[1 - seat].you, `${config}: roster marks the wrong player as You`);
    }
    await host.locator('[data-action="start"]:not([disabled])').waitFor();
    if (viewportName === 'desktop') {
      // Compact, balanced: Start game sits directly under the roster, not across a void.
      const gap = await host.evaluate(
        () =>
          document.querySelector('[data-action="start"]').getBoundingClientRect().top -
          document.querySelector('.roster').getBoundingClientRect().bottom
      );
      check(gap >= 0 && gap <= 40, `${config}: ${Math.round(gap)}px gap above Start game`);
      ledger.startGapPx = Math.round(gap);
    } else {
      const visible = await start.evaluate((button) => {
        const { top, bottom } = button.getBoundingClientRect();
        const rosterTop = document.querySelector('.roster').getBoundingClientRect().top;
        return top >= 0 && bottom <= Math.min(innerHeight, rosterTop);
      });
      check(visible, `${config}: Start game is below the screen or the growing roster`);
    }
    await audit(host, 'lobby', viewportName, ledger);
    await auditLargeText(host, 'lobby', ledger);
    await host.locator('[data-flash="share-invite"]:empty').waitFor({ state: 'attached' }); // resting state
    await shot(host, config, 'lobby', ledger.screenshots);
    step('guest joined via the QR URL; both rosters live; guest waits for host');

    // Identity survives refresh: same seat, still the host, no second seat.
    await host.reload();
    await host.locator('.roster .member:not(.is-open)').nth(1).waitFor();
    check((await host.locator('.count').innerText()) === '2/8', `${config}: refresh changed the seat count`);
    check((await host.locator('[data-action="start"]').count()) === 1, `${config}: refresh lost host authority`);

    // ── Start: two players ──
    await host.locator('[data-action="start"]:not([disabled])').click();
    await host.locator('#line-input').waitFor();
    await guest.locator('#line-input').waitFor();
    step('host started the game with 2 players');

    const pages = { host, guest };
    const hidden = []; // every line accepted so far
    for (let round = 0; round < 9; round++) {
      const words = [1, 2, 3, 4, 5, 4, 3, 2, 1][round];
      for (const who of ['host', 'guest']) {
        const page = pages[who];
        const other = who === 'host' ? 'guest' : 'host';
        await page.locator(`.round[aria-label="Round ${round + 1} of 9"]`).waitFor();
        check(
          (await page.locator('.cadence-step.is-current').innerText()) === String(words),
          `${config}: cadence does not mark ${words} for round ${round + 1}`
        );
        check(
          (await page.locator('.cadence').innerText()).replace(/\s+/g, '') === '123454321',
          `${config}: cadence track is not 1-2-3-4-5-4-3-2-1`
        );
        check(
          (await page.locator('label[for="line-input"]').innerText()).toLowerCase() ===
            `write ${words} ${words === 1 ? 'word' : 'words'}`,
          `${config}: composer does not state the target`
        );
        // Round 1 has no preceding line. Later rounds show exactly the line before — the other player's.
        if (round === 0) {
          check((await page.locator('.previous').count()) === 0, `${config}: round 1 shows a preceding line`);
        } else {
          const previous = await page.locator('.previous-line').innerText();
          check(
            previous === LINES[other][round - 1],
            `${config}: ${who} round ${round + 1} sees "${previous}", expected only "${LINES[other][round - 1]}"`
          );
          const text = await page.locator('#app').innerText();
          for (const earlier of hidden) {
            if (earlier !== previous)
              check(!text.includes(earlier), `${config}: ${who} can see an earlier line: "${earlier}"`);
          }
        }
      }

      if (round === 0 && viewportName === 'phone') {
        await host.setViewportSize({ width: 390, height: 500 });
        const input = host.locator('#line-input');
        await input.focus();
        await input.fill('two words');
        await host.locator('#line-error:has-text("Use 1 word")').waitFor();
        const pass = host.locator('[data-pass]');
        const box = await pass.boundingBox();
        check(
          (await pass.isDisabled()) && box.y >= 0 && box.y + box.height <= 500,
          `${config}: keyboard hides Pass or over-count is enabled`
        );
        await shot(host, config, 'keyboard', ledger.screenshots);
        await input.fill('');
        await host.setViewportSize(viewport);
      }

      if (round === 1) {
        // Over-count: three words where two are asked. Refused with the reason, draft kept.
        await type(host, '#line-input', 'drift far upstream', slow);
        check((await host.locator('#tally').innerText()) === '3/2', `${config}: live tally did not count 3/2`);
        check(
          await host.locator('#tally').evaluate((el) => el.classList.contains('is-over')),
          `${config}: over-count tally is not marked`
        );
        // Said as the writer types, with the pass key closed; Enter cannot force it.
        await host.locator('#line-error:has-text("Use 2 words")').waitFor();
        check(await host.locator('[data-pass]').isDisabled(), `${config}: over-count left Pass it on enabled`);
        await host.locator('#line-input').press('Enter');
        check(
          (await host.locator('#line-input').inputValue()) === 'drift far upstream',
          `${config}: rejection lost the draft`
        );
        if (viewportName === 'desktop' && modeName === 'light')
          await shot(host, config, 'writing-overcount', ledger.screenshots);
        // The server enforces the same rule for any client.
        const assignment = await host.evaluate(
          async (c) => (await (await fetch(`/api/rooms/${c}/assignment`)).json()).assignment,
          code
        );
        const refused = await hostContext.request.post(`${origin}/api/rooms/${code}/lines`, {
          data: { poemId: assignment.poemId, lineIndex: 1, text: 'drift far upstream' },
        });
        check(
          refused.status() === 422 && (await refused.json()).error.message === 'Use 2 words',
          `${config}: server accepted an over-count line`
        );
        // The draft survives a refresh in the same session.
        await host.reload();
        await host.locator('#line-input').waitFor();
        check(
          (await host.locator('#line-input').inputValue()) === 'drift far upstream',
          `${config}: draft did not survive refresh`
        );
        await host.locator('#line-input').fill('');
        step('round 2: over-count warned with "Use 2 words" and refused (client and server); draft survived refresh');
      }

      // Host tucks first, then waits calmly.
      await type(host, '#line-input', LINES.host[round], slow);
      check(
        (await host.locator('#tally').innerText()) === `${words}/${words}`,
        `${config}: tally is not ${words}/${words}`
      );
      check((await host.locator('.word-marks .filled').count()) === words, `${config}: ink did not track the words`);
      if (round === 2) {
        await audit(host, 'writing', viewportName, ledger);
        const compose = await host.evaluate(() => {
          const monitor = document.querySelector('.b-unit .b-monitor').getBoundingClientRect();
          const letter = document.querySelector('.b-unit .b-letter').getBoundingClientRect();
          const area = getComputedStyle(document.querySelector('.b-letter .compose #line-input'));
          const sprite = document.querySelector('.b-monitor .b-land .b-left');
          const partner = document.querySelector('.b-monitor .b-land .b-right');
          return {
            sideBySide: monitor.right <= letter.left,
            stacked: monitor.bottom <= letter.top,
            id: sprite.dataset.cast,
            sprite: sprite.innerHTML,
            partner: partner.innerHTML,
            wholeHeart:
              document.querySelector('.b-monitor .b-heart').getBoundingClientRect().top >=
              document.querySelector('.b-closeup').getBoundingClientRect().top,
            incoming: Boolean(document.querySelector('.b-monitor .previous-line')),
            inset: parseFloat(area.borderTopWidth) > 0 && area.backgroundColor !== 'rgba(0, 0, 0, 0)',
            controls: Boolean(
              document.querySelector('.b-letter .compose #tally') &&
              document.querySelector('.b-letter .compose [data-pass] .pass-arrow .mark svg')
            ),
          };
        });
        check(
          viewportName === 'desktop' ? compose.sideBySide : compose.stacked,
          `${config}: writing monitor and composer are not paired correctly`
        );
        check(compose.wholeHeart, `${config}: the top of the heart is clipped`);
        check(compose.id === 'orrery' && compose.sprite === sprites.orrery, `${config}: the player's creature changed`);
        check(compose.partner === sprites.vesper, `${config}: the partner's creature changed`);
        check(
          compose.incoming && compose.inset && compose.controls,
          `${config}: writing needs a previous line, inset reply, tally and heart pass handle`
        );
        await auditLargeText(host, 'writing', ledger);
        await shot(host, config, 'writing', ledger.screenshots);
      }
      if (round === 0 && config === 'phone-dark') {
        check(
          (await host.locator('.compose-foot .hint').innerText()).includes('right'),
          `${config}: missing flick direction`
        );
        await host.bringToFront();
        const pass = host.locator('[data-pass].is-ready');
        await pass.scrollIntoViewIfNeeded();
        const box = await pass.boundingBox();
        const arrow = await pass.locator('.pass-arrow').boundingBox();
        const x = arrow.x + arrow.width / 2;
        const y = arrow.y + arrow.height / 2;
        for (const distance of [0.15, 0.6]) {
          await host.mouse.move(x, y);
          await host.mouse.down();
          await host.mouse.move(x + distance * box.width, y, { steps: 6 });
          check(
            (await pass.evaluate((button) => button.classList.contains('is-armed'))) === distance >= 1 / 3,
            `${config}: flick feedback did not match the release threshold`
          );
          await host.mouse.up();
          if (distance < 0.3) {
            check(await pass.isEnabled(), `${config}: short drag submitted the line`);
            check((await host.locator('#line-input').inputValue()) === LINES.host[round], `${config}: lost the draft`);
          }
        }
      } else if (viewportName === 'desktop') await host.locator('#line-input').press('Enter');
      else await host.locator('[data-form="line"] button[type="submit"]').click();
      await host.locator('.tucked:has-text("Line passed")').waitFor();
      const waiting = await host.locator('.compose').innerText();
      check(waiting.includes(LINES.host[round]), `${config}: acknowledgement does not show the stored line`);
      check(
        /Ines\s*Writing/.test(waiting) && /Marlowe\s*Passed/.test(waiting),
        `${config}: waiting does not show who has submitted: ${waiting}`
      );
      // A room code such as 272S is valid. Exclude only the code from
      // the prose check, keeping the entire screen in the role check.
      check(
        !/\d+:\d\d|\b\d+\s*(s|sec|seconds)\b|\btimer\b|hurry|countdown|time left/i.test(
          (await host.locator('#app').innerText()).replace(code, '')
        ),
        `${config}: waiting shows a timer`
      );
      check(
        (await host.locator('progress, [role="timer"], [role="progressbar"]').count()) === 0,
        `${config}: waiting has a timer element`
      );
      if (round === 2 && viewportName !== 'small') {
        await audit(host, 'waiting', viewportName, ledger);
        if (modeName === 'light') await shot(host, config, 'waiting', ledger.screenshots);
      }
      // The guest, still writing, is told that the host submitted — not what.
      check(
        !(await guest.locator('#app').innerText()).includes(LINES.host[round]),
        `${config}: guest can see the host's fresh line`
      );

      await type(guest, '#line-input', LINES.guest[round], slow);
      await guest.locator('[data-form="line"] button[type="submit"]').click();
      check(
        (await guest
          .locator('#line-error')
          .innerText()
          .catch(() => '')) === '',
        `${config}: guest line refused in round ${round + 1}`
      );
      hidden.push(LINES.host[round], LINES.guest[round]);

      if (round === 3) {
        // A late arrival joins the running game as a spectator.
        await spectator.goto(origin + '/');
        await spectator.locator('#pen-name').fill('Odile');
        await spectator.locator('[data-action="join-form"]').click();
        check(
          await spectator.locator('#room-code').evaluate((el) => el === document.activeElement),
          `${config}: Join did not focus Room code`
        );
        check((await spectator.locator('#pen-name').inputValue()) === 'Odile', `${config}: Join lost the pen name`);
        await spectator.getByLabel('Room code', { exact: true }).fill(code);
        await spectator.locator('[data-form="join"] button[type="submit"]:not([disabled])').click();
        await spectator.waitForURL(new RegExp(`/room/${code}$`));
        await spectator.getByRole('heading', { name: 'Spectating' }).waitFor();
        check(
          (await spectator.locator('#line-input, [data-form="line"], .previous').count()) === 0,
          `${config}: a spectator has a composer or a preceding line`
        );
        check(
          (await spectator.locator('.progress .member').count()) === 2,
          `${config}: the spectator was added to the frozen writers`
        );
        await audit(spectator, 'spectating', viewportName, ledger);
        if (viewportName === 'phone' && modeName === 'light')
          await shot(spectator, config, 'spectating', ledger.screenshots);
        // The game goes on without them: the writers are already in the next round.
        await host.locator('.round[aria-label="Round 5 of 9"]').waitFor();
      }
      if (round >= 3) {
        const seen = await spectator.locator('#app').innerText();
        for (const line of hidden) check(!seen.includes(line), `${config}: the spectator can see "${line}"`);
      }
    }
    step(
      'nine rounds written 1-2-3-4-5-4-3-2-1; each round showed only the immediately preceding line; waiting had no timer'
    );

    // The sockets never carried hidden text: each frame holds at most the viewer's own line and one preceding line.
    for (const who of ['host', 'guest']) {
      const other = who === 'host' ? 'guest' : 'host';
      for (const payload of ledger.frames[who]) {
        if (payload === 'pong') continue;
        const state = JSON.parse(payload).state;
        if (state.phase !== 'writing') continue;
        const round = state.game.round;
        const allowed = new Set([LINES[who][round], round > 0 ? LINES[other][round - 1] : null]);
        for (const line of [...LINES.host, ...LINES.guest]) {
          if (!allowed.has(line))
            check(
              !payload.includes(JSON.stringify(line)),
              `${config}: a ${who} socket frame in round ${round + 1} carried "${line}"`
            );
        }
      }
    }
    check(ledger.sockets >= 3, `${config}: expected live WebSockets for both players and the spectator`);
    // Nothing a writer wrote ever reached the spectator's socket while it was hidden.
    check(ledger.frames.spectator.length > 0, `${config}: the spectator received no live updates`);
    for (const payload of ledger.frames.spectator) {
      for (const line of [...LINES.host, ...LINES.guest]) {
        check(!payload.includes(JSON.stringify(line)), `${config}: a spectator socket frame carried "${line}"`);
      }
      if (payload !== 'pong') {
        check(JSON.parse(payload).state.game?.assignment == null, `${config}: a spectator was given an assignment`);
      }
    }

    // ── Reading circle ──
    await host.locator('.rail').waitFor();
    await guest.locator('.rail').waitFor();
    check((await host.locator('.order-item').count()) === 2, `${config}: reading order does not list 2 poems`);
    check(
      (await host.locator('.order-item.is-next .order-state').innerText()) === 'up next',
      `${config}: no "up next" entry`
    );
    check((await host.locator('.poem .verse').count()) === 0, `${config}: poem text shown before reveal`);
    for (const frames of [ledger.frames.host, ledger.frames.guest]) {
      const last = JSON.parse(frames.filter((f) => f !== 'pong').at(-1)).state;
      check(
        last.game.circle.poems.every((p) => p.lines === null),
        `${config}: unrevealed poem text reached a client`
      );
    }
    // The spectator sees the reading order, no poem text and no reveal control.
    await spectator.locator('.rail').waitFor();
    check(
      (await spectator.locator('.poem .verse').count()) === 0 &&
        (await spectator.locator('[data-action="reveal"]').count()) === 0,
      `${config}: the spectator has poem text or a reveal control before reveal`
    );
    // The assigned reader has the control; the other player is told who reads.
    const firstReader = (await host.locator('[data-action="reveal"]').count()) === 1 ? 'host' : 'guest';
    const listener = firstReader === 'host' ? 'guest' : 'host';
    check(
      (await pages[listener].locator('[data-action="reveal"]').count()) === 0,
      `${config}: both players can reveal`
    );
    check(
      (await pages[listener].locator('.up-next-name').innerText()) === (firstReader === 'host' ? 'Marlowe' : 'Ines'),
      `${config}: next reader not announced`
    );
    check(
      /Up next: (Marlowe|Ines)/.test(await host.locator('.rail [role="status"]').innerText()),
      `${config}: next reader is not announced to assistive tech`
    );
    if (viewportName === 'desktop' && modeName === 'light')
      await shot(pages[firstReader], config, 'circle-up-next', ledger.screenshots);
    const speaker = pages[firstReader];
    const audience = pages[listener];
    const open = '[data-action="reveal"]';
    const done = '[data-action="finish-reading"]';
    const ownerButtons =
      '[data-action="share"], [data-action="heart"], [data-action="save-image"], [data-action="play-poem"], [data-action="play-again"]';
    async function privateReading(who, other, number) {
      await who.locator(open).click();
      await who.locator('.verse').nth(8).waitFor();
      await who.locator(done).waitFor();
      check(
        (await who.locator('.verse').count()) === 9 && (await who.locator('.byline').count()) === 9,
        `${config}: incomplete reading`
      );
      for (const page of [host, guest, spectator]) {
        await page.locator('.order-item.is-reading').waitFor();
        check(
          (await page.locator('.order-item.is-reading .order-state').innerText()) === 'reading now',
          `${config}: no active reader`
        );
        check((await page.locator(ownerButtons).count()) === 0, `${config}: collecting controls before the end`);
      }
      for (const p of [other, spectator]) {
        await p
          .getByText(/Listen to /)
          .first()
          .waitFor();
        check(
          (await p.locator(`.verse,.byline,${open},${done}`).count()) === 0,
          `${config}: listener has verse or turn controls`
        );
        const words = await p.locator('#app').innerText();
        check(!hidden.some((line) => words.includes(line)), `${config}: listener sees text`);
      }
      for (const page of [host, guest]) {
        check(
          (await page.evaluate(async () => (await (await fetch('/api/poems')).json()).length)) === 0,
          `${config}: reading leaked into archive`
        );
      }
      if (number === 1) {
        check(
          (await who.locator('.order-item.is-next .order-state').innerText()) === 'up next',
          `${config}: no next reader`
        );
        if (viewportName !== 'desktop') {
          const order = await who.evaluate(() =>
            ['.verse', '.poem-line:last-child', '[data-action="finish-reading"]', '.rail'].map(
              (q) => document.querySelector(q).getBoundingClientRect().top
            )
          );
          check(
            order[0] < 300 && order.every((y, i) => !i || y > order[i - 1]),
            `${config}: reading order buried the poem or handoff: ${order}`
          );
        }
        await audit(who, 'reveal', viewportName, ledger);
        await audit(other, 'listening', viewportName, ledger);
        await auditLargeText(who, 'reveal', ledger);
        await auditLargeText(other, 'listening', ledger);
        await shot(who, config, 'reveal', ledger.screenshots, { fullPage: viewportName !== 'desktop' });
        if (modeName === 'light')
          await shot(other, config, 'listener', ledger.screenshots, { fullPage: viewportName !== 'desktop' });
        if (config === 'phone-dark') {
          await who.context().setOffline(true);
          try {
            await who.getByRole('heading', { name: 'Reading paused' }).waitFor();
            check((await who.locator('.verse').count()) === 0, `${config}: disconnected reader sees stale text`);
          } finally {
            await who.context().setOffline(false);
          }
          await who.locator(done).waitFor();
          await who.reload();
          await who.locator(done).waitFor();
          check((await who.locator('.verse').count()) === 9, `${config}: lost the active reading on refresh`);
        }
      }
    }
    await privateReading(speaker, audience, 1);
    const poem = await speaker.locator('.poem .verse').allInnerTexts();
    const bylines = await speaker.locator('.poem .byline').allInnerTexts();
    const expectedPoem =
      poem[0] === LINES.host[0]
        ? LINES.host.map((l, i) => (i % 2 ? LINES.guest[i] : l))
        : LINES.guest.map((l, i) => (i % 2 ? LINES.host[i] : l));
    check(
      JSON.stringify(poem) === JSON.stringify(expectedPoem),
      `${config}: revealed poem is not the nine accepted lines in order`
    );
    check(
      bylines.every((b, i) => b === ((poem[0] === LINES.host[0]) === (i % 2 === 0) ? 'Marlowe' : 'Ines')),
      `${config}: bylines do not match the writers: ${bylines}`
    );
    const verse = await speaker
      .locator('.poem .verse')
      .first()
      .evaluate((el) => {
        const s = getComputedStyle(el);
        return {
          size: parseFloat(s.fontSize),
          family: s.fontFamily.split(',')[0].replace(/["']/g, ''),
          align: s.textAlign,
          opacity: getComputedStyle(el.closest('.poem-sheet')).opacity,
        };
      });
    check(
      verse.family === 'Instrument Serif' && (verse.align === 'left' || verse.align === 'start'),
      `${config}: verse is ${verse.family}, ${verse.align}`
    );
    if (viewportName === 'desktop')
      check(verse.size >= 32 && verse.size <= 40, `${config}: desktop verse is ${verse.size}px, expected 32–40px`);
    else check(verse.size >= 20, `${config}: phone verse is ${verse.size}px, expected >= 20px`);
    ledger.verse = verse;
    step(
      `reading circle: ${firstReader} revealed poem 1 — nine lines together with bylines; rail shows reading now / up next`
    );

    const typeButton = speaker.locator('[data-action="type-size"]');
    await typeButton.click();
    const enlarged = await speaker
      .locator('.verse')
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    check(
      enlarged > verse.size && (await speaker.locator('.verse').count()) === 9,
      `${config}: reading size did not increase`
    );
    await audit(speaker, 'large type', viewportName, ledger);
    await typeButton.click();
    await speaker.locator(done).click();
    await audience.locator(open).waitFor();
    await speaker.locator('.verse').first().waitFor({ state: 'detached' });
    check((await speaker.locator(open).count()) === 0, `${config}: the first reader can open both poems`);
    await privateReading(audience, speaker, 2);
    const secondPoem = await audience.locator('.verse').allInnerTexts();
    check(secondPoem[0] !== poem[0], `${config}: the second reader got the same poem`);
    await audience.locator(done).click();
    for (const page of [host, guest, spectator]) {
      await page.locator('.circle-actions').waitFor();
      check((await page.locator('.order-item.is-read').count()) === 2, `${config}: the circle did not finish`);
    }
    check(
      (await spectator
        .locator('.verse, .byline, [data-action="heart"], [data-action="share"], [data-action="save-image"]')
        .count()) === 0,
      `${config}: spectator saw a recap`
    );
    for (const name of ['host', 'guest', 'spectator']) {
      for (const frame of ledger.frames[name]) {
        if (frame === 'pong') continue;
        const game = JSON.parse(frame).state.game;
        if (!game?.circle) continue;
        for (const entry of game.circle.poems) {
          const allowed =
            name !== 'spectator' && (game.status === 'complete' || (entry.readerIsYou && entry.state === 'reading'));
          check(
            allowed ? entry.lines?.length === 9 : entry.lines === null,
            `${config}: unexpected socket visibility for ${name} in ${game.status}`
          );
        }
      }
    }
    check((await host.locator('[data-action="play-poem"]').count()) === 0, `${config}: poem playback remains`);
    step('only the active reader got verse on either turn, then the writers got their private recap');

    check((await spectator.locator('[data-action=studio]').count()) === 0, `${config}: spectator received keepsakes`);
    await host.locator('[data-action=studio]').click();
    const studio = host.locator('.studio[open]');
    await studio.locator('canvas').waitFor();
    const palette = new Set();
    for (const ink of ['Dawn', 'Dusk', 'Midnight']) {
      await studio.getByRole('button', { name: ink }).click();
      await studio.locator('[data-save]:enabled').waitFor();
      const preview = studio.locator('canvas');
      const swatches = await preview.evaluate((el) => {
        const ctx = el.getContext('2d');
        const sample = (x, y) => {
          const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
          return `rgb(${r}, ${g}, ${b})`;
        };
        // Sample the paper and an unobstructed sky pixel inside the illustrated header.
        return { paper: sample(1, 1), sky: sample(5, 163) };
      });
      const edition = tokens.editions.find((item) => item.name === ink);
      check(
        swatches.paper === hexToRgb(edition.paper) && swatches.sky === hexToRgb(edition.sky[1] ?? '#87deff'),
        `${config}: ${ink} print paper or valley is incorrect: ${JSON.stringify(swatches)}`
      );
      palette.add(swatches.paper);
    }
    check(palette.size === 3, `${config}: print inks did not change`);
    await audit(host, 'studio', viewportName, ledger);
    if (modeName === 'light') await shot(host, config, 'studio', ledger.screenshots);
    await studio.locator('[data-close]').click();
    step('large type stayed private, writer previewed three print inks');

    // ── Heart (a private save) ──
    await host.locator('.poem-actions [data-action="share"]').waitFor();
    await host.locator('[data-action="heart"]').click();
    await host.locator('[data-action="heart"][aria-pressed="true"]').waitFor();
    await guest.locator('.heart-count:has-text("1")').waitFor();
    check(
      (await guest.locator('[data-action="heart"]').getAttribute('aria-pressed')) === 'false',
      `${config}: the host's heart shows as the guest's`
    );
    await host.waitForTimeout(240); // the 160ms heart settle
    const heartColor = await host.locator('[data-action="heart"]').evaluate((el) => getComputedStyle(el).color);
    check(heartColor === hexToRgb(set.heartActive), `${config}: active heart is ${heartColor}, expected --heart`);
    const poemId = await host.evaluate(
      () => document.querySelector('.poem-actions [data-action="share"]').dataset.share
    );
    // Saving changed nothing about visibility: a signed-out reader gets nothing.
    const privateRead = await readerContext.request.get(`${origin}/api/poems/${poemId}`);
    check(
      privateRead.status() === 404,
      `${config}: a hearted poem is readable without a link (${privateRead.status()})`
    );
    step('heart toggled: personal, counted for the room, and not a publication');

    // ── Share: disclosed, explicit, live, reversible ──
    check(
      (await host.locator('.poem-actions .share .disclosure').innerText()) ===
        'Anyone with this link can read this poem',
      `${config}: share disclosure missing before publication`
    );
    check((await host.locator('[data-share-link]').count()) === 0, `${config}: a link exists before sharing`);
    await audit(host, 'reveal', viewportName, ledger);
    await host.locator('.poem-actions [data-action="share"]').click();
    await host.locator('[data-share-link]').waitFor();
    const sharePath = await host.locator('[data-share-link]').getAttribute('href');
    const shareUrl = origin + sharePath;
    check(
      (await host.evaluate(() => navigator.clipboard.readText())) === shareUrl,
      `${config}: the copied link is not the published link`
    );
    check(
      new RegExp(`^/poem/${poemId}\\?share=[\\w-]{32}$`).test(sharePath),
      `${config}: share link shape ${sharePath.replace(/share=.*/, 'share=…')}`
    );
    check(
      (await host.locator('.poem-actions .share .disclosure').innerText()) ===
        'Anyone with this link can read this poem',
      `${config}: disclosure missing after publication`
    );
    // A signed-out stranger opens the live link.
    const reader = await readerContext.newPage();
    const opened = await reader.goto(shareUrl);
    check(opened.status() === 200, `${config}: shared link answered ${opened.status()}`);
    await reader.locator('.poem .verse').nth(8).waitFor();
    const explanationLines = await reader.locator('.invitation p').evaluate(async (el) => {
      await document.fonts.ready;
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length;
    });
    check(explanationLines === 1, `${config}: shared poem explanation spans ${explanationLines} lines`);
    const play = reader.getByRole('link', { name: /Play Linejam/ });
    check((await play.isVisible()) && (await play.getAttribute('href')) === '/', `${config}: missing play link`);
    check(
      JSON.stringify(await reader.locator('.poem .verse').allInnerTexts()) === JSON.stringify(expectedPoem),
      `${config}: shared page shows a different poem`
    );
    check(
      (await reader
        .locator(
          '[data-action="share"], [data-action="revoke-share"], [data-action="copy-text"], [data-action="play-poem"], [data-action="save-image"]'
        )
        .count()) === 0,
      `${config}: a link reader has owner controls`
    );
    // [L1-3.11] No available action, no footer: no empty rule or spacing under the last line.
    const readerFooter = await reader.evaluate(() => {
      const sheet = document.querySelector('.poem-sheet');
      const last = sheet.querySelector('.poem-line:last-child');
      return {
        footers: document.querySelectorAll('.poem-actions').length,
        trailing: Math.round(sheet.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom),
        padding: parseFloat(getComputedStyle(sheet).paddingBottom),
        edge: parseFloat(getComputedStyle(sheet).borderBottomWidth),
      };
    });
    check(
      readerFooter.footers === 0 && readerFooter.trailing === readerFooter.padding + readerFooter.edge,
      `${config}: a signed-out reader sees an empty action footer: ${JSON.stringify(readerFooter)}`
    );
    await audit(reader, 'shared', viewportName, readerLedger);
    if (modeName === 'light' && viewportName !== 'small') await shot(reader, config, 'shared-link', ledger.screenshots);
    // The link opens that poem only.
    const bare = await readerContext.request.get(`${origin}/api/poems/${poemId}`);
    check(bare.status() === 404, `${config}: the poem id alone is readable`);
    check(
      readerLedger.consoleErrors.length + readerLedger.pageErrors.length + readerLedger.badResponses.length === 0,
      `${config}: errors on the shared page: ${JSON.stringify([readerLedger.consoleErrors, readerLedger.badResponses])}`
    );
    step('share: disclosure shown, link published on copy, opened by a signed-out reader');

    // Revoke: the same link is a not-found page from then on.
    await host.locator('[data-action="revoke-share"]').click();
    await host.locator('.poem-actions [data-action="share"]').waitFor();
    const afterRevoke = await reader.goto(shareUrl);
    check(afterRevoke.status() === 404, `${config}: revoked link answered ${afterRevoke.status()}`);
    await reader.getByRole('heading', { name: 'Poem not found' }).waitFor();
    check(
      !(await reader.locator('#app').innerText()).includes(expectedPoem[0]),
      `${config}: revoked link still shows the poem`
    );
    check((await reader.title()) === 'Linejam', `${config}: not-found page leaks through its title`);
    check(
      (
        await readerContext.request.get(
          `${origin}/api/poems/${poemId}?share=${new URL(shareUrl).searchParams.get('share')}`
        )
      ).status() === 404,
      `${config}: revoked link still reads over the API`
    );
    step('revoke: the shared link now answers 404 and shows nothing');

    // ── Replay and rematch ──
    await host.locator('.order-button').nth(1).click();
    check(
      JSON.stringify(await host.locator('.poem .verse').allInnerTexts()) === JSON.stringify(secondPoem),
      `${config}: replay did not reopen poem 2`
    );
    check(
      (await host.locator('.order-item .tag:has-text("Most hearts")').count()) === 1,
      `${config}: recap does not mark the hearted poem`
    );
    // Replay: an earlier poem opens again from the rail.
    await host.locator('.order-item.is-read .order-button').first().click();
    check(
      JSON.stringify(await host.locator('.poem .verse').allInnerTexts()) === JSON.stringify(expectedPoem),
      `${config}: replay did not reopen poem 1`
    );
    check(
      (await host.locator('[data-action="play-again"]').innerText()) === 'Play again',
      `${config}: host has no "Play again"`
    );
    check(
      (await guest.locator('[data-action="play-again"]').count()) === 0,
      `${config}: guest can start the next game`
    );
    check(
      /Waiting for host/.test(await guest.locator('.circle-actions').innerText()),
      `${config}: guest not told to wait for host at recap`
    );
    await audit(host, 'recap', viewportName, ledger);
    if (viewportName !== 'small' && modeName !== 'reduced') await shot(host, config, 'recap', ledger.screenshots);

    if (config === 'small-light') {
      // Interrupt just the initial read, outside the clean-session network ledger.
      const probe = await browser.newPage({ viewport, storageState: await guestContext.storageState() });
      try {
        const key = await host.locator('[data-share^="recap:"]').first().getAttribute('data-share');
        for (const [kind, id, count] of [
          ['poem', poemId, 9],
          ['recap', key.slice(6), 18],
        ]) {
          await probe.route(origin + '/api/' + kind + 's/' + id, (route) => route.abort(), { times: 1 });
          await probe.goto(origin + '/' + kind + '/' + id);
          await probe.getByRole('button', { name: 'Retry' }).click({ timeout: 3000 });
          await probe
            .locator('.verse')
            .nth(count - 1)
            .waitFor();
        }
        step('interrupted poem and recap reads recover on Retry');
      } finally {
        await probe.close();
      }
    }

    // The private archive holds both poems, the hearted one first.
    const archive = await host.evaluate(async () => (await fetch('/api/poems')).json());
    check(
      archive.length === 2 && archive[0].favorited && !archive[1].favorited && !archive[0].shared,
      `${config}: archive is not favorites-first: ${JSON.stringify(archive.map((p) => [p.favorited, p.shared]))}`
    );

    await host.locator('[data-action="play-again"]').click();
    for (const page of [host, guest]) {
      await page.locator('.round[aria-label="Round 1 of 9"]').waitFor();
      check(
        (await page.locator('#line-input').inputValue()) === '',
        `${config}: the new game starts with an old draft`
      );
      check((await page.locator('.previous').count()) === 0, `${config}: the new game's first round shows a line`);
    }
    const after = await host.evaluate(async () => (await fetch('/api/poems')).json());
    check(after.length === 2, `${config}: playing again changed the earlier poems`);
    // The late arrival writes normally in the next game, and has no archive from the one they watched.
    await spectator.locator('#line-input').waitFor();
    const watched = await spectator.evaluate(async () => (await fetch('/api/poems')).json());
    check(
      Array.isArray(watched) && watched.length === 0,
      `${config}: the spectator has archive entries from a game they only watched`
    );
    step('next poem → recap (replay, most hearts) → Play again started game 2; earlier poems intact');

    // ── Top bar: persistent Light / Dark / System, room options, focus handling ──
    if (modeName !== 'reduced') {
      const themeKey = host.locator('[data-action="theme"]');
      const themeIcons = new Set();
      for (const mode of ['System', 'Light', 'Dark']) {
        if (mode !== 'System') await themeKey.click();
        const key = await themeKey.evaluate((el) => ({
          name: el.getAttribute('aria-label'),
          title: el.title,
          text: el.textContent.trim(),
          icon: el.querySelector('svg').innerHTML,
        }));
        check(
          key.name === `Theme: ${mode}` && key.title === key.name && key.text === '',
          `${config}: the theme key should be icon only and named for ${mode}: ${JSON.stringify(key)}`
        );
        themeIcons.add(key.icon);
      }
      check(themeIcons.size === 3, `${config}: the theme key does not show a different icon for each mode`);
      check(
        (await host.evaluate(() => document.documentElement.dataset.theme)) === 'dark',
        `${config}: theme toggle did not reach Dark`
      );
      await host.reload();
      await host.locator('#line-input').waitFor();
      const persisted = await host.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        bg: getComputedStyle(document.body).backgroundColor,
      }));
      check(
        persisted.theme === 'dark' && persisted.bg === hexToRgb(tokens.dark.bg),
        `${config}: explicit Dark did not persist across reload: ${JSON.stringify(persisted)}`
      );
      await host.locator('[data-action="theme"]').click(); // Dark → System
      check(
        (await host.evaluate(() => document.documentElement.dataset.theme)) === undefined,
        `${config}: toggle did not return to System`
      );
    }
    await host.locator('#menu-button').click();
    await host.locator('.menu').waitFor();
    const menuText = await host.locator('.menu').innerText();
    for (const item of ['How to play', 'Your poems', 'End game', 'Leave room'])
      check(menuText.includes(item), `${config}: room options is missing "${item}"`);
    await audit(host, 'menu', viewportName, ledger);
    await host.locator('.menu [data-action="end-game"]').click();
    const dialog = host.locator('dialog[open]');
    await dialog.waitFor();
    check(
      await dialog.getByRole('button', { name: 'Keep playing' }).evaluate((el) => el === document.activeElement),
      `${config}: the safe exit is not focused`
    );
    await audit(host, 'confirm', viewportName, ledger);
    if (viewportName === 'phone' && modeName === 'dark')
      await shot(host, config, 'confirm-end-game', ledger.screenshots);
    await host.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await host.locator('.round[aria-label="Round 1 of 9"]').waitFor();
    check((await host.locator('#line-input').count()) === 1, `${config}: Escape ended the game`);
    check(
      await host.evaluate(() => document.activeElement?.id === 'menu-button'),
      `${config}: focus did not return to the control that opened the dialog`
    );
    step('theme toggle persists across reload; End game asks first; Escape is the safe exit and focus returns');

    // ── Your poems: the private archive, private exports ──
    await guest.locator('#menu-button').click();
    await guest.locator('.menu a[href="/poems"]').click();
    await guest.getByRole('heading', { name: 'Your poems' }).waitFor();
    await guest.locator('.poem-row').nth(1).waitFor();
    check((await guest.locator('.poem-row').count()) === 2, `${config}: the guest's archive does not list both poems`);
    check(
      (await guest.locator('.poem-row .heart[aria-pressed="true"]').count()) === 0,
      `${config}: the host's heart shows as the guest's favorite`
    );
    await audit(guest, 'archive', viewportName, ledger);
    if (viewportName === 'phone' && modeName === 'light') await shot(guest, config, 'your-poems', ledger.screenshots);
    await guest.locator('.poem-row-link').first().click();
    await guest.locator('.poem .verse').nth(8).waitFor();
    const archived = await guest.locator('.poem .verse').allInnerTexts();
    await guest.locator('[data-action="copy-text"]').click();
    await guest.locator('[data-flash="export"]:has-text("Text copied")').waitFor();
    check(
      (await guest.evaluate(() => navigator.clipboard.readText())) === archived.join('\n'),
      `${config}: Copy text did not copy the poem`
    );
    const [download] = await Promise.all([
      guest.waitForEvent('download'),
      guest.locator('[data-action="save-image"]').click(),
    ]);
    check(
      download.suggestedFilename() === 'linejam-poem.png',
      `${config}: Save image produced ${download.suggestedFilename()}`
    );
    await guest.locator('[data-flash="export"]:has-text("Image saved")').waitFor();
    // Copying and exporting are private: the poem is still unreadable without a link.
    const exportedId = new URL(guest.url()).pathname.split('/').pop();
    check(
      (await readerContext.request.get(`${origin}/api/poems/${exportedId}`)).status() === 404,
      `${config}: exporting made the poem public`
    );
    await audit(guest, 'poem', viewportName, ledger);
    // Back to the room: the same seat, mid-game.
    await guest.goto(`${origin}/room/${code}`);
    await guest.locator('#line-input').waitFor();
    step('Your poems: both poems listed privately; Copy text and Save image stay private; the seat is kept');

    // ── End the stalled game, then close the room ──
    await host.locator('#menu-button').click();
    await host.locator('.menu [data-action="end-game"]').click();
    await host.locator('dialog[open]').getByRole('button', { name: 'End game' }).click();
    for (const page of [host, guest, spectator]) await page.locator('.roster').waitFor();
    check((await host.locator('.count').innerText()) === '3/8', `${config}: ending the game changed the roster`);
    const afterEnd = await host.evaluate(async () => (await fetch('/api/poems')).json());
    check(afterEnd.length === 2, `${config}: an ended game reached the archive`);
    await host.locator('#menu-button').click();
    await host.locator('.menu [data-action="close-room"]').click();
    const closing = host.locator('dialog[open]');
    check(
      await closing.getByRole('button', { name: 'Keep open' }).evaluate((el) => el === document.activeElement),
      `${config}: Close room's safe exit is not focused`
    );
    await closing.getByRole('button', { name: 'Close room' }).click();
    for (const page of [host, guest, spectator]) await page.getByRole('heading', { name: 'Room closed' }).waitFor();
    // A closed room rejects new arrivals with a visible reason.
    check(
      (await readerContext.request.post(`${origin}/api/guest`, { data: {} })).ok(),
      `${config}: could not mint a guest`
    );
    const refusedJoin = await readerContext.request.post(`${origin}/api/rooms/${code}/join`, {
      data: { penName: 'Late', emblem: 'arch' },
    });
    check(
      refusedJoin.status() === 410 && (await refusedJoin.json()).error.message === 'Room is closed',
      `${config}: a closed room admitted an arrival`
    );
    step('host ended the stalled game (lobby, nothing archived) and closed the room; a new arrival is refused');

    // ── Optional passwordless accounts: quiet UI, zero clutter, accessible across modes ──
    await reader.goto(origin + '/account');
    await reader.getByRole('heading', { name: 'Account' }).waitFor();
    await reader.locator('#account-email').waitFor();
    check(
      await reader.getByRole('button', { name: 'Email sign-in link' }).isVisible(),
      `${config}: email sign-in button missing`
    );
    check(
      await reader.getByRole('button', { name: 'Sign in with passkey' }).isVisible(),
      `${config}: passkey sign-in button missing`
    );
    check(
      !(await reader.locator('#app').innerText()).match(/clerk/i),
      `${config}: legacy Clerk chrome present on /account`
    );
    await audit(reader, 'account', viewportName, ledger);
    await auditLargeText(reader, 'account', ledger);
    if (viewportName !== 'small' && modeName !== 'reduced') {
      await shot(reader, config, 'account-guest', ledger.screenshots);
    }

    // ── Damaged links ──
    for (const path of ['/poem/%', '/recap/%FF?share=test']) {
      const response = await reader.goto(origin + path);
      check(response.status() === 404, `${config}: ${path} answered ${response.status()}`);
      await reader.getByRole('heading', { name: 'Page not found' }).waitFor();
    }
    check(readerLedger.pageErrors.length === 0, `${config}: reader errors: ${readerLedger.pageErrors.join(' | ')}`);
    step('malformed poem and recap links show Page not found');

    // ── Retired routes ──
    for (const path of ['/changelog', '/releases', '/releases.xml']) {
      const response = await readerContext.request.get(origin + path, { headers: { accept: 'text/html' } });
      check(response.status() === 404, `${config}: ${path} answered ${response.status()}`);
    }
    const gone = await reader.goto(origin + '/changelog');
    check(gone.status() === 404, `${config}: /changelog page answered ${gone.status()}`);
    await reader.getByRole('heading', { name: 'Page not found' }).waitFor();
    for (const page of [host, guest, spectator, reader]) {
      check(
        (await page.locator('a[href*="changelog"], a[href*="releases"]').count()) === 0,
        `${config}: a retired release link is present`
      );
    }
    step('/changelog, /releases, /releases.xml answer 404; no release links');

    // ── The acceptance counts ──
    const expected404 = (line) => /404 GET .*\/(poem\/[^?]+\?share=|changelog)/.test(line);
    const bad = ledger.badResponses.filter((line) => !expected404(line));
    check(ledger.consoleErrors.length === 0, `${config}: console errors: ${ledger.consoleErrors.join(' | ')}`);
    check(ledger.pageErrors.length === 0, `${config}: page errors: ${ledger.pageErrors.join(' | ')}`);
    check(ledger.cspViolations.length === 0, `${config}: CSP violations: ${ledger.cspViolations.join(' | ')}`);
    check(ledger.failedRequests.length === 0, `${config}: failed requests: ${ledger.failedRequests.join(' | ')}`);
    check(bad.length === 0, `${config}: 4xx/5xx responses: ${bad.join(' | ')}`);
    check(
      ledger.externalRequests.length + readerLedger.externalRequests.length === 0,
      `${config}: external requests: ${ledger.externalRequests.join(' | ')}`
    );
    ledger.result = 'pass';
  } catch (error) {
    ledger.result = 'fail';
    ledger.error = error.message;
    try {
      await host.screenshot({ path: join(out, `FAIL-${config}-host.png`) });
      await guest.screenshot({ path: join(out, `FAIL-${config}-guest.png`) });
    } catch {
      // The page may already be gone.
    }
  }

  const videos = recording ? { host: await host.video()?.path(), guest: await guest.video()?.path() } : null;
  await hostContext.close();
  await guestContext.close();
  await spectatorContext.close();
  await readerContext.close();
  if (videos?.host && videos?.guest && ledger.result === 'pass') {
    // Host and Guest side by side, as one playable H.264 file.
    const target = join(out, `walkthrough-${viewportName}.mp4`);
    const scale = viewportName === 'desktop' ? 'scale=960:600' : `scale=${viewport.width}:${viewport.height}`;
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      videos.host,
      '-i',
      videos.guest,
      '-filter_complex',
      `[0:v]${scale},setsar=1[a];[1:v]${scale},setsar=1[b];[a][b]hstack=inputs=2,pad=ceil(iw/2)*2:ceil(ih/2)*2[v]`,
      '-map',
      '[v]',
      '-c:v',
      'libx264',
      '-preset',
      'slow',
      '-crf',
      '30',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-r',
      '20',
      target,
    ]);
    ledger.video = `walkthrough-${viewportName}.mp4`;
  }
  const { frames, ...report } = ledger;
  report.socketFrames = { host: frames.host.length, guest: frames.guest.length, spectator: frames.spectator.length };
  return report;
}

/**
 * The HTTP fallback, in a real browser: the guest's WebSocket is refused, so
 * their room stays live by polling the same state route. The host stays on a
 * socket. Both must see each other and the game start.
 */
async function fallbackScenario(browser, origin) {
  const report = { result: 'fail', consoleErrors: [], guestSockets: 0, polls: 0 };
  const hostContext = await browser.newContext({ viewport: VIEWPORTS.phone });
  const guestContext = await browser.newContext({ viewport: VIEWPORTS.phone });
  try {
    const host = await hostContext.newPage();
    const guest = await guestContext.newPage();
    for (const page of [host, guest]) page.on('pageerror', (error) => report.consoleErrors.push(error.message));
    await guest.routeWebSocket(/\/api\/rooms\/.*\/ws$/, (socket) => {
      report.guestSockets++;
      socket.close({ code: 1011, reason: 'blocked by test' });
    });
    guest.on('request', (request) => {
      if (/\/api\/rooms\/[A-Z0-9]{4}\?v=/.test(request.url())) report.polls++;
    });
    await host.goto(origin + '/');
    await host.locator('#pen-name').fill('Marlowe');
    await host.locator('[data-action="create"]:not([disabled])').click();
    await host.waitForURL(/\/room\//);
    const code = new URL(host.url()).pathname.split('/').pop();
    await guest.goto(`${origin}/join?code=${code}`);
    await guest.locator('#pen-name').fill('Ines');
    await guest.locator('[data-form="join"] button[type="submit"]:not([disabled])').click();
    await guest.waitForURL(/\/room\//);
    await guest.locator('.roster .member:not(.is-open)').nth(1).waitFor();
    // The polling guest counts as present, so the host can start.
    await host.locator('[data-action="start"]:not([disabled])').waitFor();
    check(
      (await host.locator('.roster .member:not(.is-open) .presence').count()) === 0,
      'fallback: the polling guest is not shown as present'
    );
    await host.locator('[data-action="start"]').click();
    // The guest learns of the game without any socket.
    await guest.locator('#line-input').waitFor({ timeout: 15_000 });
    await guest.locator('#line-input').fill('Morning');
    await guest.locator('[data-form="line"] button[type="submit"]').click();
    await guest.locator('.tucked:has-text("Line passed")').waitFor();
    await host.locator('.progress, #line-input').first().waitFor();
    check(report.guestSockets >= 2, `fallback: expected the guest's sockets to be refused, saw ${report.guestSockets}`);
    check(report.polls >= 2, `fallback: expected HTTP polling, saw ${report.polls} polls`);
    check(report.consoleErrors.length === 0, `fallback: page errors ${report.consoleErrors.join(' | ')}`);
    report.result = 'pass';
  } catch (error) {
    report.error = error.message;
  }
  await hostContext.close();
  await guestContext.close();
  return report;
}

/**
 * [L1-2.3] A browser holding a credential the server refuses is shown
 * recovery. It is not silently given a new identity.
 */
async function recoveryScenario(browser, origin) {
  const report = { result: 'fail' };
  const context = await browser.newContext({ viewport: VIEWPORTS.phone });
  try {
    await context.addCookies([{ name: 'linejam_guest_token', value: 'bm90LWEtdG9rZW4.forged', url: origin }]);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await page.goto(origin + '/');
    await page.locator('.recovery:has-text("Session expired")').waitFor();
    check(
      await page.locator('[data-action="create"]').isDisabled(),
      'recovery: New room is enabled with a refused credential'
    );
    await page.locator('[data-action="join-form"]').click();
    check(
      await page.locator('[data-form="join"] button[type="submit"]').isDisabled(),
      'recovery: Join is enabled with a refused credential'
    );
    await page.keyboard.press('Escape');
    check(
      !(await page.locator('#room-code').isVisible()) &&
        (await page.locator('#pen-name').evaluate((el) => el === document.activeElement)),
      'recovery: Escape did not close Join and restore pen name focus'
    );
    const before = (await context.cookies()).find((c) => c.name === 'linejam_guest_token').value;
    check(before === 'bm90LWEtdG9rZW4.forged', 'recovery: the refused credential was replaced without asking');
    await page.locator('[data-action="fresh-guest"]').click();
    await page.locator('[data-action="create"]:not([disabled])').waitFor();
    check((await page.locator('.recovery').count()) === 0, 'recovery: the notice stayed after starting fresh');
    await page.locator('#pen-name').fill('Marlowe');
    await page.locator('[data-action="create"]').click();
    await page.waitForURL(/\/room\//);
    await page.locator('.code-big').waitFor();
    check(errors.length === 0, `recovery: errors ${errors.join(' | ')}`);
    report.result = 'pass';
  } catch (error) {
    report.error = error.message;
  }
  await context.close();
  return report;
}

/**
 * [L1-3.10] Submit state is scoped to one assignment. The guest's round-1
 * line is accepted and the round advances over the socket while that submit
 * is still settling (its follow-up state read is held back). An Enter on the
 * round-2 line must be sent at once, not dropped.
 */
async function rapidSubmitScenario(browser, origin) {
  const release = Promise.withResolvers();
  const report = { result: 'fail', heldReads: 0, inFlightAtEnter: 0, round2SentMs: null, errors: [] };
  const hostContext = await browser.newContext({ viewport: VIEWPORTS.desktop });
  const guestContext = await browser.newContext({ viewport: VIEWPORTS.desktop });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  try {
    for (const page of [host, guest]) {
      page.on('pageerror', (error) => report.errors.push(error.message));
      page.on('console', (message) => message.type() === 'error' && report.errors.push(message.text()));
    }
    await host.goto(origin + '/');
    await host.locator('#pen-name').fill('Marlowe');
    await host.locator('[data-action="create"]:not([disabled])').click();
    await host.waitForURL(/\/room\//);
    const code = new URL(host.url()).pathname.split('/').pop();
    await guest.goto(`${origin}/join?code=${code}`);
    await guest.locator('#pen-name').fill('Ines');
    await guest.locator('[data-form="join"] button[type="submit"]:not([disabled])').click();
    await guest.waitForURL(/\/room\//);
    await host.locator('[data-action="start"]:not([disabled])').click();
    await host.locator('#line-input').waitFor();
    await guest.locator('#line-input').waitFor();

    await host.locator('#line-input').fill('Dawn');
    await host.locator('#line-input').press('Enter');
    await host.locator('.tucked:has-text("Line passed")').waitFor();

    // Hold the submit's follow-up read, excluding background refreshes (?v=...).
    const held = Promise.withResolvers();
    let inFlight = 0;
    await guest.route(
      (url) => url.pathname === `/api/rooms/${code}` && !url.search,
      async (route) => {
        if (route.request().method() !== 'GET') return route.continue();
        report.heldReads++;
        inFlight++;
        held.resolve();
        await release.promise;
        inFlight--;
        await route.continue().catch(() => undefined);
      }
    );
    await guest.locator('#line-input').fill('Moss');
    await guest.locator('#line-input').press('Enter');
    // The round advances over the socket while the round-1 submit is still settling.
    await guest.locator('.round[aria-label="Round 2 of 9"]').waitFor({ timeout: 3000 });
    await guest.locator('#line-input').fill('cold river');
    // The socket can paint round 2 before Chrome has intercepted the HTTP read.
    await Promise.race([held.promise, guest.waitForTimeout(3000)]);
    report.inFlightAtEnter = inFlight;
    check(report.inFlightAtEnter > 0, 'rapid-submit: round-1 read was not held; race not exercised');
    const enterAt = Date.now();
    const sent = guest.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        request.url().endsWith(`/api/rooms/${code}/lines`) &&
        request.postDataJSON()?.lineIndex === 1,
      { timeout: 2000 }
    );
    await guest.locator('#line-input').press('Enter');
    await sent.catch(() => {
      throw new Failure('rapid-submit: Enter on the round-2 line was dropped while round 1 was settling');
    });
    report.round2SentMs = Date.now() - enterAt;
    release.resolve();
    await guest.locator('.tucked:has-text("Line passed")').waitFor({ timeout: 10_000 });
    const assignment = await guest.evaluate(
      async (c) => (await (await fetch(`/api/rooms/${c}/assignment`)).json()).assignment,
      code
    );
    check(
      assignment.lineIndex === 1 && assignment.submitted === 'cold river',
      `rapid-submit: round 2 stored ${JSON.stringify(assignment)}`
    );
    check(report.errors.length === 0, `rapid-submit: errors ${report.errors.join(' | ')}`);
    report.result = 'pass';
  } catch (error) {
    report.error = error.message;
    await host.screenshot({ path: join(out, 'rapid-submit-failure-host.png') }).catch(() => undefined);
    await guest.screenshot({ path: join(out, 'rapid-submit-failure-guest.png') }).catch(() => undefined);
  } finally {
    release.resolve();
  }
  await hostContext.close();
  await guestContext.close();
  return report;
}

/**
 * [L1-8.2]–[L1-8.8] Error capture on the real path: a second local Worker with
 * a loopback Sentry DSN. Headed Chrome raises an uncaught error, an unhandled
 * rejection and a CSP violation; each becomes a same-origin beacon, and the
 * Worker forwards each as one scrubbed, tagged Sentry envelope.
 */
async function telemetryScenario(browser, origin) {
  const report = { result: 'fail', beacons: [], envelopes: [], external: [], health: null, plainHealth: null };
  const received = [];
  const sink = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push({ path: request.url, auth: request.headers['x-sentry-auth'] ?? '', body });
      response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise((resolve) => sink.listen(0, '127.0.0.1', resolve));
  const sinkPort = sink.address().port;
  const wired = await startLocalWorker({
    port: port + 1,
    vars: { SENTRY_DSN: `http://e2ekey@127.0.0.1:${sinkPort}/7` },
  });
  const context = await browser.newContext({ viewport: VIEWPORTS.phone });
  try {
    report.plainHealth = await (await fetch(`${origin}/api/health`)).json();
    report.health = await (await fetch(`${wired.url}/api/health`)).json();
    check(
      report.plainHealth.sentryConfigured === false && report.health.sentryConfigured === true,
      `telemetry: sentryConfigured ${JSON.stringify([report.plainHealth, report.health])}`
    );
    check(
      typeof report.health.release === 'string' && report.health.release === report.plainHealth.release,
      'telemetry: health does not report one release identity'
    );
    check(!JSON.stringify(report.health).includes('e2ekey'), 'telemetry: health exposes the DSN');

    const page = await context.newPage();
    page.on('request', (request) => {
      const url = request.url();
      if (url.startsWith(wired.url) && url.endsWith('/api/telemetry/error'))
        report.beacons.push({ body: request.postDataJSON(), cookie: Boolean(request.headers().cookie) });
    });
    page.on('response', (response) => {
      if (!response.url().startsWith(wired.url) && !/^(data|blob):/.test(response.url()))
        report.external.push(response.url());
    });
    // A page with an identifier and a share slug in the URL: neither may leave the Worker.
    await page.goto(`${wired.url}/poem/p_0123456789abcdef01234567?share=secret-share-slug-0123456789abcdef`);
    await page.locator('#app').waitFor();
    const beaconResponses = [];
    page.on('response', (response) => {
      if (response.url().endsWith('/api/telemetry/error')) beaconResponses.push(response.status());
    });
    await page.evaluate(() => {
      setTimeout(() => {
        throw new TypeError('probe room K7QM failed for ada@example.com: Sylvia wrote lanterns high above');
      });
      Promise.reject(new Error('probe rejection /poem/p_0123456789abcdef01234567?share=leak'));
      const img = document.createElement('img');
      img.src = 'https://cdn.example.test/probe.png';
      document.body.append(img);
    });
    const deadline = Date.now() + 10_000;
    while (received.length < 3 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));

    report.envelopes = received.map(({ path, auth, body }) => {
      const [, , event] = body
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line));
      return { path, auth: auth.replace(/sentry_key=[^,]+/, 'sentry_key=…'), event, raw: body };
    });
    const kinds = report.envelopes.map((e) => e.event.tags.kind).sort();
    check(
      JSON.stringify(kinds) === JSON.stringify(['browser_error', 'csp_violation', 'unhandled_rejection']),
      `telemetry: forwarded kinds ${JSON.stringify(kinds)}`
    );
    const privateText = [
      'K7QM',
      'ada@example.com',
      'secret-share-slug',
      'share=leak',
      'p_0123456789abcdef01234567',
      'Sylvia',
      'lanterns high above',
    ];
    for (const leak of privateText)
      check(!JSON.stringify(report.beacons).includes(leak), 'telemetry: private data left the browser');
    for (const { path, auth, event, raw } of report.envelopes) {
      check(path === '/api/7/envelope/', `telemetry: envelope sent to ${path}`);
      check(auth.startsWith('Sentry sentry_version=7'), 'telemetry: no Sentry auth header');
      check(
        event.environment === 'local' && event.release === report.health.release && event.tags.route === '/poem/:id',
        `telemetry: event tags ${JSON.stringify(event.tags)}`
      );
      for (const leak of privateText) check(!raw.includes(leak), `telemetry: "${leak}" left the Worker`);
    }
    check(report.beacons.length === 3, `telemetry: ${report.beacons.length} beacons, expected 3`);
    check(
      report.beacons.every((b) => !b.cookie && b.body.route === '/poem/:id'),
      'telemetry: a beacon carried a cookie or the raw path'
    );
    check(
      beaconResponses.every((status) => status === 204),
      `telemetry: beacon answers ${beaconResponses}`
    );
    check(report.external.length === 0, `telemetry: requests to another origin: ${report.external.join(' | ')}`);
    report.result = 'pass';
  } catch (error) {
    report.error = error.message;
  }
  await context.close();
  await wired.stop();
  await new Promise((resolve) => sink.close(resolve));
  // The envelopes are scrubbed; keep them as evidence without the raw text.
  report.envelopes = report.envelopes.map(({ raw, ...rest }) => rest);
  return report;
}

/**
 * Optional passwordless accounts end-to-end: guest plays a full game, creates
 * a passkey account via real WebAuthn (CDP virtual authenticator), verifies
 * automatic guest poem continuity & profile sync, signs out (zero leak), and
 * signs back in with the passkey.
 */
async function accountScenario(browser, rawOrigin) {
  // WebAuthn requires a registrable hostname (`localhost`, never raw `127.0.0.1`).
  const origin = rawOrigin.replace('://127.0.0.1:', '://localhost:');
  const report = { result: 'fail', consoleErrors: [], pageErrors: [], external: [], steps: [] };
  const playerContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  const friendContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  const player = await playerContext.newPage();
  const friend = await friendContext.newPage();
  for (const page of [player, friend]) {
    page.on('console', (m) => {
      if (m.type() === 'error') report.consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => report.pageErrors.push(e.message));
    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith(origin) && !u.startsWith(origin.replace('http', 'ws')) && !/^(data|blob|about):/.test(u)) {
        report.external.push(u);
      }
    });
  }
  try {
    // 1. Play a full 9-round game purely as guests first (instant 3-second entry).
    await player.goto(origin + '/');
    await player.locator('[data-action="create"]:not([disabled])').waitFor();
    await player.locator('#pen-name').fill('Marlowe');
    await player.locator('[data-emblem="orrery"]').click();
    await player.locator('[data-action="create"]').click();
    await player.waitForURL(/\/room\/[2-9A-HJ-NP-Z]{4}$/);
    const code = new URL(player.url()).pathname.split('/').pop();

    await friend.goto(`${origin}/join?code=${code}`);
    await friend.locator('#pen-name').fill('Ines');
    await friend.locator('[data-emblem="vesper"]').click();
    const locationState = (page) =>
      page.evaluate(() => ({ document: performance.timeOrigin, y: scrollY, time: performance.now() }));
    const beforeJoin = await locationState(friend);
    await friend.locator('[data-form="join"] button[type="submit"]').click();
    await friend.waitForURL(new RegExp(`/room/${code}$`));
    await friend.locator('.roster').waitFor();
    const joined = await locationState(friend);
    report.joinMs = Math.round(joined.time - beforeJoin.time);
    check(beforeJoin.document === joined.document && joined.y === 0, 'entry: joining reloaded or shifted the lobby');
    await player.locator('[data-action="start"]:not([disabled])').click();
    await player.locator('#line-input').waitFor();
    await friend.locator('#line-input').waitFor();

    for (let round = 0; round < 9; round++) {
      await player.locator('#line-input').waitFor();
      await player.locator('#line-input').fill(LINES.host[round]);
      const beforePass = await locationState(player);
      await player.locator('[data-pass]:not([disabled])').click();
      // The round heading is already visible before the first writer submits.
      await player.locator('.tucked:has-text("Line passed")').waitFor();
      const passed = await locationState(player);
      check(
        beforePass.document === passed.document && beforePass.y === passed.y,
        'entry: pass changed document or scroll'
      );
      await friend.locator('#line-input').waitFor();
      await friend.locator('#line-input').fill(LINES.guest[round]);
      await friend.locator('[data-pass]:not([disabled])').click();
      if (round < 8) {
        await player.locator(`.round-now:has-text("${round + 2}")`).waitFor();
        await friend.locator(`.round-now:has-text("${round + 2}")`).waitFor();
      }
    }
    for (let turn = 0; turn < 2; turn++) {
      await Promise.race([
        player.locator('[data-action="reveal"]').waitFor(),
        friend.locator('[data-action="reveal"]').waitFor(),
      ]);
      const reader = (await player.locator('[data-action="reveal"]').count()) ? player : friend;
      await reader.locator('[data-action="reveal"]').click();
      await reader.locator('[data-action="finish-reading"]').click();
    }
    await player.locator('[data-action="play-again"]').waitFor();
    await player.locator('[data-action="heart"]').click();
    await player.locator('[data-action="heart"][aria-pressed="true"]').waitFor();
    report.steps.push('guest completed full game and hearted a poem');

    // Keep an unfinished second game open through the cross-tab identity changes.
    await player.locator('[data-action="play-again"]').click();
    const roomTab = await playerContext.newPage();
    await roomTab.goto(player.url());
    await roomTab.locator('#line-input').fill('Unfinished');
    const accountGate = Promise.withResolvers();
    await roomTab.route(
      '**/api/account',
      async (route) => {
        await accountGate.promise;
        await route.continue();
      },
      { times: 1 }
    );
    try {
      await roomTab.reload();
      await roomTab.waitForFunction(() => document.querySelector('#line-input')?.value === 'Unfinished', null, {
        timeout: 5000,
      });
    } finally {
      accountGate.resolve();
    }

    // 2. Navigate to /account from home header and create a passkey-only account.
    await player.goto(origin + '/');
    await player.locator('.quick-account').click();
    await player.waitForURL(/\/account$/);
    await player.getByRole('button', { name: 'Create account with passkey only' }).waitFor();

    await player.bringToFront();
    const cdp = await playerContext.newCDPSession(player);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    await player.getByRole('button', { name: 'Create account with passkey only' }).click();
    await player.getByText('Signed in with passkey').waitFor();
    await player.locator('.account-stats').waitFor();
    report.steps.push('created passkey account and linked both guest poems automatically');
    const tally = await player.locator('.account-stats').innerText();
    check(
      /^Games\s*1\s*Poems\s*2\s*Hearted\s*1$/i.test(tally.trim()),
      `account: stats did not carry over from guest play: ${JSON.stringify(tally)}`
    );

    await roomTab.waitForFunction(() => document.querySelector('#line-input')?.value === '');
    await roomTab.reload();
    await roomTab.locator('#line-input').waitFor();
    check((await roomTab.locator('#line-input').inputValue()) === '', 'account: inherited a guest draft');
    await roomTab.locator('#line-input').fill('Private');
    await roomTab.reload();
    await roomTab.waitForFunction(() => document.querySelector('#line-input')?.value === 'Private');
    report.steps.push('same seat, separate drafts on sign-in and refresh');

    // 3. Save updated profile and verify persistence + archive continuity.
    await player.locator('#account-pen-name').fill('Sylvia');
    await player.locator('[data-emblem="clover"]').click();
    await player.getByRole('button', { name: 'Save profile' }).click();
    await player.locator('[data-flash="account-profile"]:has-text("Profile saved")').waitFor();
    await player.locator('.quick-account:has-text("Sylvia")').waitFor();

    // While the tally is still loading it must not claim an empty history.
    await player.goto(origin + '/');
    await player.locator('.quick-account:has-text("Sylvia")').waitFor();
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await player.route('**/api/account?detail=1', async (route) => {
      await held;
      await route.continue();
    });
    await player.locator('.quick-account').click();
    await player.locator('.account-stats').waitFor();
    const pending = await player.locator('.account-stats').innerText();
    check(!/\d/.test(pending), `account: tally showed numbers before they loaded: ${JSON.stringify(pending)}`);
    release();
    await player.locator('.account-stats', { hasText: /Poems\s*2/i }).waitFor();
    await player.unroute('**/api/account?detail=1');

    await player.goto(origin + '/poems');
    await player.locator('.poem-row').nth(1).waitFor();
    check((await player.locator('.poem-row').count()) === 2, 'account: expected 2 poems in archive');
    check(
      (await player.locator('.poem-row [data-action="archive-heart"][aria-pressed="true"]').count()) === 1,
      'account: guest heart did not carry over to account archive'
    );
    report.steps.push('saved profile and verified archive + heart continuity');

    // 4. Sign out -> zero poem leak on this browser, including tabs already open.
    const poemTab = await playerContext.newPage();
    await poemTab.goto(origin + '/poems');
    await poemTab.locator('.poem-row').nth(1).waitFor();
    await poemTab.locator('.poem-row-link').first().click();
    await poemTab.waitForURL(/\/poem\//);
    const accountTab = await playerContext.newPage();
    await accountTab.goto(origin + '/account');
    await accountTab.locator('.account-stats').waitFor();
    await player.goto(origin + '/account');
    await player.getByRole('button', { name: 'Sign out' }).click();
    await player.getByRole('button', { name: 'Sign in with passkey' }).waitFor();
    await poemTab.getByText('Poem not found').waitFor({ timeout: 5_000 });
    await accountTab.getByRole('button', { name: 'Sign in with passkey' }).waitFor({ timeout: 5_000 });
    await player.goto(origin + '/poems');
    await player.getByText(/No poems/i).waitFor();
    check((await player.locator('.poem-row').count()) === 0, 'account: signed-out browser still saw account poems');
    await roomTab.waitForFunction(() => document.querySelector('#line-input')?.value === 'Unfinished');
    report.steps.push('signed out with zero poem leak');

    // 5. Sign back in with passkey -> profile & poems return immediately.
    await player.goto(origin + '/account');
    await player.bringToFront();
    await player.getByRole('button', { name: 'Sign in with passkey' }).click();
    await player.getByText('Signed in with passkey').waitFor();
    check((await player.locator('#account-pen-name').inputValue()) === 'Sylvia', 'account: saved pen name lost');
    // A tab that was waiting signed out (as one waiting on an emailed link is) catches up by itself.
    await accountTab.locator('.account-stats').waitFor({ timeout: 5_000 });
    await roomTab.waitForFunction(() => document.querySelector('#line-input')?.value === 'Private');
    report.steps.push('other open tabs followed sign-out and sign-in without a reload');
    await player.goto(origin + '/poems');
    await player.locator('.poem-row').nth(1).waitFor();
    report.steps.push('signed back in with passkey; profile and archive restored');

    check(report.consoleErrors.length === 0, `account: console errors: ${report.consoleErrors.join(' | ')}`);
    check(report.pageErrors.length === 0, `account: page errors: ${report.pageErrors.join(' | ')}`);
    check(report.external.length === 0, `account: external requests: ${report.external.join(' | ')}`);
    report.result = 'pass';
  } catch (error) {
    report.error = error.message;
  }
  await playerContext.close();
  await friendContext.close();
  return report;
}

// Use a clean Chrome context before installing interception (routing disables
// the browser cache). Record timings, but never make a busy machine a failure.
async function entryTimings(browser, origin) {
  const page = await browser.newPage({ viewport: VIEWPORTS.phone, isMobile: true, hasTouch: true });
  const result = {};
  try {
    for (const visit of ['cold', 'warm']) {
      const response = await page.goto(origin);
      await page.locator('[data-action="create"]:enabled').waitFor();
      const sample = await page.evaluate(async () => {
        const nav = performance.getEntriesByType('navigation')[0];
        const bundle = document.querySelector('script[type="module"]').src;
        const parallel = await Promise.all(
          [bundle, '/api/health', '/api/v1/rules'].map(async (path) => {
            const start = performance.now();
            const response = await fetch(path);
            const ttfbMs = Math.round(performance.now() - start);
            await response.arrayBuffer();
            return { ttfbMs, status: response.status, cache: response.headers.get('cache-control') };
          })
        );
        return { ttfbMs: Math.round(nav.responseStart - nav.startTime), parallel };
      });
      result[visit] = { ...sample, cache: response.headers()['cache-control'] };
      const [bundle, health, rules] = sample.parallel;
      check(
        sample.parallel.every((r) => r.status === 200),
        'entry: parallel requests failed'
      );
      check(
        result[visit].cache === 'no-cache' &&
          bundle.cache.includes('immutable') &&
          health.cache === 'no-store' &&
          rules.cache === 'no-cache',
        `entry: unexpected cache policy ${JSON.stringify(result)}`
      );
    }
    return result;
  } finally {
    await page.close();
  }
}

// A slow identity read used to close a Join form opened during boot.
async function earlyJoinScenario(browser, origin) {
  const page = await browser.newPage({ viewport: VIEWPORTS.phone, isMobile: true, hasTouch: true });
  const report = { result: 'fail', documents: 0 };
  const gate = Promise.withResolvers();
  try {
    report.timings = await entryTimings(browser, origin);
    page.on('request', (request) => {
      if (request.resourceType() === 'document') report.documents++;
    });
    await page.route('**/api/guest', async (route) => {
      await gate.promise;
      await route.continue();
    });
    await page.goto(origin);
    await page.evaluate(() => window.scrollTo(0, 100));
    // A locator click can scroll a moving button into position before
    // pointerdown. Tap its actual on-screen coordinates like a phone user.
    const join = page.locator('[data-action="join-form"]');
    await join.waitFor();
    const box = await join.boundingBox();
    report.beforeOpen = await page.evaluate(() => scrollY);
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    const code = page.locator('#room-code');
    await code.waitFor({ timeout: 3000 });
    report.afterOpen = await page.evaluate(() => scrollY);
    check(report.afterOpen === report.beforeOpen, 'entry: opening Join moved the page');
    await code.fill('WXYZ');
    await page.evaluate(() => document.fonts.ready);
    const submit = page.locator('[data-action="join"]');
    check(await submit.isDisabled(), 'early join: guest check should still be pending');
    report.before = await page.evaluate(() => scrollY);
    gate.resolve();
    await page.locator('[data-action="join"]:enabled').waitFor({ timeout: 5000 });
    report.after = await page.evaluate(() => scrollY);
    check(report.documents === 1 && report.before === report.after, 'early join: document or scroll changed');
    check(
      await code.evaluate((el) => el.value === 'WXYZ' && el === document.activeElement),
      'early join: lost code or focus'
    );
    report.result = 'pass';
  } catch (error) {
    report.error = error.message;
  } finally {
    gate.resolve();
    await page.close();
  }
  return report;
}

// ───────────────────────── main ─────────────────────────

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const worker = flag('--url') ? { url: flag('--url'), stop: async () => {} } : await startLocalWorker({ port });
const origin = worker.url;
check(
  /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin),
  `Refusing to run the walkthrough against ${origin}: local targets only`
);
console.log(`walkthrough: ${browserMode} Chrome against ${origin} (wrangler dev, workerd + SQLite Durable Objects)`);

const { release } = await (await fetch(origin + '/api/health')).json();
const configs = [];
for (const viewportName of Object.keys(VIEWPORTS))
  for (const modeName of Object.keys(MODES)) configs.push([viewportName, modeName]);
const selected = configs.filter(([v, m]) => !only || only.split(',').includes(`${v}-${m}`));

const browser = await chromium.launch({ channel: 'chrome', headless, args: ['--window-size=1500,1000'] });
const version = browser.version();
const reports = [];
let earlyJoin = null;
let fallback = null;
let recovery = null;
let rapidSubmit = null;
let telemetry = null;
let account = null;
const extra = (name) => !only || only.split(',').includes(name);
try {
  for (const [viewportName, modeName] of selected) {
    console.log(`▶ ${viewportName}-${modeName}`);
    const report = await runConfig(browser, origin, viewportName, modeName);
    console.log(`${report.result === 'pass' ? '✔' : '✘'} ${report.config}${report.error ? ` — ${report.error}` : ''}`);
    reports.push(report);
  }
  if (extra('early-join')) {
    earlyJoin = await earlyJoinScenario(browser, origin);
    console.log(`early-join: ${earlyJoin.result} ${earlyJoin.error ?? ''}`);
  }
  if (extra('rapid-submit')) {
    console.log('▶ rapid-submit');
    rapidSubmit = await rapidSubmitScenario(browser, origin);
    console.log(
      `${rapidSubmit.result === 'pass' ? '✔' : '✘'} rapid-submit${rapidSubmit.error ? ` — ${rapidSubmit.error}` : ''}`
    );
  }
  if (extra('telemetry')) {
    console.log('▶ telemetry');
    telemetry = await telemetryScenario(browser, origin);
    console.log(
      `${telemetry.result === 'pass' ? '✔' : '✘'} telemetry${telemetry.error ? ` — ${telemetry.error}` : ''}`
    );
  }
  if (extra('account')) {
    console.log('▶ account');
    account = await accountScenario(browser, origin);
    console.log(`${account.result === 'pass' ? '✔' : '✘'} account${account.error ? ` — ${account.error}` : ''}`);
  }
  if (!only) {
    console.log('▶ http-fallback');
    fallback = await fallbackScenario(browser, origin);
    console.log(
      `${fallback.result === 'pass' ? '✔' : '✘'} http-fallback${fallback.error ? ` — ${fallback.error}` : ''}`
    );
    console.log('▶ credential-recovery');
    recovery = await recoveryScenario(browser, origin);
    console.log(
      `${recovery.result === 'pass' ? '✔' : '✘'} credential-recovery${recovery.error ? ` — ${recovery.error}` : ''}`
    );
  }
} finally {
  await browser.close();
  await worker.stop();
}
rmSync(join(out, 'video-raw'), { recursive: true, force: true });

const failed = reports.filter((r) => r.result !== 'pass');
const sum = (key) => reports.reduce((n, r) => n + r[key].length, 0);
const summary = {
  target: 'local wrangler dev (workerd + SQLite Durable Objects)',
  browser: `Google Chrome ${version} (${browserMode})`,
  release,
  commit: process.env.LINEJAM_RELEASE ? null : execFileSync('git', ['-C', root, 'rev-parse', 'HEAD']).toString().trim(),
  dirty: process.env.LINEJAM_RELEASE ? null : release.endsWith('-dirty'),
  ranAt: new Date().toISOString(),
  runs: reports.length,
  passed: reports.length - failed.length,
  totals: {
    consoleErrors: sum('consoleErrors'),
    pageErrors: sum('pageErrors'),
    cspViolations: sum('cspViolations'),
    failedRequests: sum('failedRequests'),
    externalRequests: sum('externalRequests'),
    unexpected4xx5xx: reports.reduce(
      (n, r) => n + r.badResponses.filter((l) => !/404 GET .*\/(poem\/[^?]+\?share=|changelog)/.test(l)).length,
      0
    ),
    maxOverflowPx: Math.max(0, ...reports.flatMap((r) => r.audits.map((a) => a.overflow))),
    minPhoneTouchTargetPx: Math.min(
      ...reports.filter((r) => !r.config.startsWith('desktop')).flatMap((r) => r.audits.map((a) => a.minTarget))
    ),
    requests: reports.reduce((n, r) => n + r.requests, 0),
    maxOverflowAt200PercentTextPx: Math.max(0, ...reports.flatMap((r) => r.largeText.map((a) => a.overflowAt200))),
  },
  earlyJoin,
  httpFallback: fallback,
  credentialRecovery: recovery,
  rapidSubmit,
  telemetry,
  account,
  // Share tokens are credentials to a public page; keep them out of evidence.
  reports: JSON.parse(JSON.stringify(reports).replace(/share=[\w-]+/g, 'share=…')),
};
writeFileSync(join(out, 'walkthrough.json'), JSON.stringify(summary, null, 2) + '\n');
console.log(`\n${summary.passed}/${summary.runs} runs passed · ${JSON.stringify(summary.totals)}`);
console.log(`evidence: ${out} (${readdirSync(out).length} files)`);
const extras = [earlyJoin, fallback, recovery, rapidSubmit, telemetry, account].filter(Boolean);
if (failed.length || reports.length + extras.length === 0 || extras.some((e) => e.result !== 'pass')) process.exit(1);
