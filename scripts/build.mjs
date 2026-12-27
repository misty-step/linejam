// One build produces everything the Worker serves, from sources of truth:
//   folio/assets/**        → /folio/* (byte-exact, checksum-verified), tokens.css,
//                            inline SVG strings, raster icons derived from mark.svg
//   node_modules fonts     → /fonts/*.woff2 + fonts.css (self-hosted, OFL)
//   web/static, web/src    → index.html, styles.css, app.js, theme.js
//   git HEAD               → src/generated/release.ts (the release /api/health reports)
// A checksum mismatch fails the build. Nothing here is hand-copied.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import sharp from 'sharp';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const folio = join(root, 'folio/assets');
const out = join(root, 'dist/public');
const generated = join(root, 'web/src/generated');

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// ── 1. Canonical assets: verify every checksum, then copy the exact bytes ──
const manifest = JSON.parse(await readFile(join(folio, 'checksums.json'), 'utf8'));
const assets = {};
for (const [name, expected] of Object.entries(manifest)) {
  const bytes = await readFile(join(folio, name));
  const actual = sha256(bytes);
  if (actual !== expected) {
    throw new Error(`folio/assets/${name}: sha256 ${actual} does not match checksums.json ${expected}`);
  }
  assets[name] = bytes;
}

await rm(out, { recursive: true, force: true });
await mkdir(join(out, 'folio'), { recursive: true });
await mkdir(join(out, 'fonts'), { recursive: true });
await mkdir(generated, { recursive: true });
for (const [name, bytes] of Object.entries(assets)) await writeFile(join(out, 'folio', name), bytes);
await cp(join(folio, 'checksums.json'), join(out, 'folio/checksums.json'));

// ── 2. Tokens → CSS custom properties (the only colors, radii and motion in the UI) ──
const tokens = JSON.parse(assets['tokens.json'].toString('utf8'));
const cssName = {
  bg: '--bg',
  bgDesk: '--bg-desk',
  surface: '--surface',
  surfaceSubtle: '--surface-subtle',
  surfaceElevated: '--surface-elevated',
  ink: '--ink',
  inkSecondary: '--ink-secondary',
  inkMuted: '--ink-muted',
  hairline: '--hairline',
  hairlineStrong: '--hairline-strong',
  accent: '--accent',
  accentHover: '--accent-hover',
  accentInk: '--accent-ink',
  accentSoft: '--accent-soft',
  accentBorder: '--accent-border',
  danger: '--danger',
  dangerSoft: '--danger-soft',
  dangerBorder: '--danger-border',
  heartActive: '--heart',
  heartSoft: '--heart-soft',
  print: '--print',
  dots: '--dots',
  gold: '--gold',
  goldInk: '--gold-ink',
  shell: '--b-shell',
  edge: '--b-edge',
  groove: '--b-groove',
  key: '--b-key',
  coverText: '--b-text',
  trim: '--b-trim',
  sky: '--b-0',
};
const mode = (set, indent) =>
  [
    Object.entries(cssName)
      .map(([token, name]) => {
        if (!(token in set)) throw new Error(`tokens.json is missing ${token}`);
        return `${indent}${name}: ${set[token]};`;
      })
      .join('\n'),
    ...(set === tokens.dark
      ? tokens.editions[2].sky.slice(1).map((value, i) => `${indent}--b-${i + 1}: ${value};`)
      : []),
  ].join('\n');
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ');
const tokensCss = `/* Generated from folio/assets/tokens.json by scripts/build.mjs. Do not edit. */
:root {
  color-scheme: light;
${mode(tokens.light, '  ')}
${Object.entries(tokens.finishes)
  .map(([k, v]) => `  --finish-${k}: ${v};`)
  .join('\n')}
  --hop: ${tokens.motion.hop};
  --glimmer: ${tokens.motion.glimmer};
  --float: ${tokens.motion.float};
  --font-serif: ${tokens.typography.serif};
  --font-sans: 'Linejam Digits', ${tokens.typography.sans};
  --font-mono: ${tokens.typography.mono};
  --font-display: 'Linejam Digits', ${tokens.typography.display};
  --radius-sheet: ${tokens.radii.sheet};
  --radius-control: ${tokens.radii.control};
  --radius-tag: ${tokens.radii.tag};
  --radius-stamp: ${tokens.radii.stamp};
  --ease-out: ${tokens.motion.easeOut};
  --tap: ${tokens.motion.tapMs}ms;
  --micro: ${tokens.motion.microMs}ms;
  --screen: ${tokens.motion.screenMs}ms;
  /* The QR is always light-mode ink on the light elevated plate, in both modes. */
  --qr-ink: ${tokens.light.ink};
  --qr-plate: ${tokens.light.surfaceElevated};
  /* The one soft shadow (floating layers only) and the dialog scrim, from light ink. */
  --shadow-float: 0 12px 32px rgba(${rgb(tokens.light.ink)}, 0.16);
  --scrim: rgba(${rgb(tokens.light.ink)}, 0.42);
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
    color-scheme: dark;
${mode(tokens.dark, '    ')}
  }
}
:root[data-theme='dark'] {
  color-scheme: dark;
${mode(tokens.dark, '  ')}
}
`;
await writeFile(join(out, 'tokens.css'), tokensCss);

// ── 3. Inline SVG: the file text itself, so geometry and attributes are exact ──
const svgEntries = Object.entries(assets)
  .filter(([name]) => name.endsWith('.svg'))
  .map(
    ([name, bytes]) =>
      `  ${JSON.stringify(name.replace(/\.svg$/, ''))}: ${JSON.stringify(bytes.toString('utf8').trim())},`
  )
  .join('\n');
await writeFile(
  join(generated, 'folio.ts'),
  `// Generated from folio/assets/*.svg by scripts/build.mjs. Do not edit.\nexport const EDITIONS = ${JSON.stringify(tokens.editions)};\nexport const FOLIO_SVG: Record<string, string> = {\n${svgEntries}\n};\n`
);

// ── 4. Raster icons, all derived from mark.svg: ink on archival paper ──
const markSvg = assets['mark.svg'].toString('utf8');
const paper = tokens.light.bg;
const ink = tokens.light.ink;
function iconSvg(size, markFraction) {
  const mark = Math.round(size * markFraction);
  const offset = (size - mark) / 2;
  const placed = markSvg.replace(
    '<svg ',
    `<svg x="${offset}" y="${offset}" width="${mark}" height="${mark}" color="${ink}" `
  );
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><rect width="${size}" height="${size}" fill="${paper}"/>${placed}</svg>`
  );
}
async function png(size, markFraction) {
  // flatten + removeAlpha: an RGB PNG with no alpha channel at all.
  return sharp(iconSvg(size, markFraction), { density: 72 })
    .resize(size, size)
    .flatten({ background: paper })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}
await writeFile(join(out, 'apple-touch-icon.png'), await png(180, 0.68));
await writeFile(join(out, 'icon-192.png'), await png(192, 0.72));
await writeFile(join(out, 'icon-512.png'), await png(512, 0.72));
// Maskable: the whole mark sits well inside the central 80% safe zone.
await writeFile(join(out, 'icon-maskable-512.png'), await png(512, 0.56));
// favicon.ico: 16 px and 32 px PNG frames in one ICO container.
const frames = [await png(16, 0.94), await png(32, 0.9)];
const header = Buffer.alloc(6 + 16 * frames.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(frames.length, 4);
let offset = header.length;
frames.forEach((frame, i) => {
  const size = [16, 32][i];
  const at = 6 + 16 * i;
  header.writeUInt8(size, at);
  header.writeUInt8(size, at + 1);
  header.writeUInt8(0, at + 2);
  header.writeUInt8(0, at + 3);
  header.writeUInt16LE(1, at + 4);
  header.writeUInt16LE(24, at + 6);
  header.writeUInt32LE(frame.length, at + 8);
  header.writeUInt32LE(offset, at + 12);
  offset += frame.length;
});
await writeFile(join(out, 'favicon.ico'), Buffer.concat([header, ...frames]));

// ── 5. Self-hosted OFL fonts ──
const manaburn = join(root, 'node_modules/@misty-step/manaburn/src');
await cp(join(manaburn, 'mark.svg'), join(out, 'studio.svg'));
await cp(join(manaburn, 'mark-dark.svg'), join(out, 'studio-night.svg'));
await cp(join(manaburn, 'fonts'), join(out, 'fonts'), { recursive: true });
await writeFile(
  join(out, 'fonts.css'),
  `${await readFile(join(manaburn, 'manaburn.css'), 'utf8')}
@font-face {
  font-family: 'Pixelify Sans';
  src: url('/fonts/pixelify-sans-latin-600-normal.woff2') format('woff2');
  font-display: swap;
  font-style: normal;
  font-weight: 600;
}
/* Digits only: every count in the interface is mono, wherever its words sit. */
@font-face {
  font-family: 'Linejam Digits';
  src: url('/fonts/ibm-plex-mono-latin-500-normal.woff2') format('woff2');
  font-display: swap;
  font-weight: 100 900;
  unicode-range: U+0030-0039;
}
`
);
await cp(join(manaburn, '../LICENSE'), join(out, 'manaburn-license.txt'));
await cp(join(root, 'node_modules/parlor/LICENSE'), join(out, 'parlor-license.txt'));

// ── 6. Static files and the client bundle ──
await cp(join(root, 'web/static'), out, { recursive: true });

// Only the public home page has a canonical URL. An invitation or shared
// poem must keep its own destination when a messaging app previews it.
const site = 'https://linejam.mistystep.io';
const shell = await readFile(join(out, 'index.html'), 'utf8');
await writeFile(
  join(out, 'home.html'),
  shell.replace(
    '<head>',
    `<head>
    <link rel="canonical" href="${site}/" />
    <meta property="og:url" content="${site}/" />`
  )
);

// Real documents: reading either policy never boots the game or needs a session.
const policies = { privacy: 'Privacy Policy', terms: 'Terms of Service' };
const descriptions = {
  privacy: 'How Linejam handles guest sessions, accounts, saved poems and shared links.',
  terms: 'The rules for playing Linejam, your rights to your lines and how to share poems with other writers.',
};
for (const [slug, title] of Object.entries(policies)) {
  const other = slug === 'privacy' ? 'terms' : 'privacy';
  const content = await readFile(join(root, 'web/legal', slug + '.html'), 'utf8');
  const links = `<a href="/">Back to Linejam</a><a href="/${other}">${policies[other]}</a>`;
  await writeFile(
    join(out, slug + '.html'),
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Linejam</title>
  <meta name="description" content="${descriptions[slug]}">
  <link rel="canonical" href="${site}/${slug}">
  <link rel="icon" href="/favicon.ico">
  <link rel="preload" href="/fonts/pixelify-sans-latin-600-normal.woff2" as="font" crossorigin>
  <link rel="preload" href="/fonts/ibm-plex-sans-latin-400-normal.woff2" as="font" crossorigin>
  <link rel="stylesheet" href="/fonts.css">
  <link rel="stylesheet" href="/tokens.css">
  <link rel="stylesheet" href="/styles.css">
  <script src="/theme.js"></script>
</head>
<body class="policy">
  <header><a class="brand" href="/">${assets['wordmark.svg']}</a><a href="/${other}">${policies[other]}</a></header>
  <main>
    ${assets['valley.svg']}
    <article>
      <h1>${title}</h1>
      ${content}
      <a class="policy-contact" href="mailto:hello@mistystep.io">hello@mistystep.io</a>
      <p class="policy-date">Updated December 20, 2026</p>
    </article>
  </main>
  <footer>${links}</footer>
</body>
</html>`
  );
}

const common = {
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  legalComments: 'none',
  logLevel: 'warning',
};
await build({
  ...common,
  splitting: true,
  entryPoints: { app: join(root, 'web/src/main.ts') },
  outdir: out,
  chunkNames: 'chunks/[name]-[hash]',
});
await build({
  ...common,
  format: 'iife',
  entryPoints: [join(root, 'web/src/theme-boot.ts')],
  outfile: join(out, 'theme.js'),
});

// Keep the original paths available to old tabs and API clients. Only the
// byte-addressed copies can skip revalidation. Hash leaves before parents so
// changing a font also updates its stylesheet and the document's preload.
const versioned = new Map();
async function fingerprint(path, bytes) {
  const name = path.replace(/\.[^.]+$/, (ext) => `.${sha256(bytes).slice(0, 20)}${ext}`);
  await writeFile(join(out, name), bytes);
  versioned.set(path, name);
}
function versionedLinks(source) {
  return source.replace(/(["'])\.?(\/[^"'\s]+\.(?:woff2|js|css))\1/g, (match, quote, path) =>
    versioned.has(path) ? quote + versioned.get(path) + quote : match
  );
}
for (const font of await readdir(join(out, 'fonts'))) {
  if (font.endsWith('.woff2')) await fingerprint('/fonts/' + font, await readFile(join(out, 'fonts', font)));
}
await fingerprint('/fonts.css', versionedLinks(await readFile(join(out, 'fonts.css'), 'utf8')));
for (const name of ['styles.css', 'tokens.css', 'theme.js', 'app.js']) {
  await fingerprint('/' + name, await readFile(join(out, name)));
}
for (const page of ['home', 'index', 'privacy', 'terms']) {
  const file = join(out, page + '.html');
  await writeFile(file, versionedLinks(await readFile(file, 'utf8')));
}

// ── 7. Release identity: the commit this Worker is built from ([L1-8.5], [L1-8.8]) ──
// `LINEJAM_RELEASE` names it explicitly (a build without git metadata must);
// otherwise it is git HEAD, marked `-dirty` when the tree has uncommitted changes.
function release() {
  if (process.env.LINEJAM_RELEASE) return process.env.LINEJAM_RELEASE;
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  let head;
  try {
    head = git('rev-parse', 'HEAD');
  } catch {
    throw new Error('build: no git metadata; set LINEJAM_RELEASE to the release identity');
  }
  return git('status', '--porcelain') === '' ? head : `${head}-dirty`;
}
const releaseId = release();
if (!/^[\w.+-]{1,80}$/.test(releaseId))
  throw new Error(`build: release identity ${JSON.stringify(releaseId)} is not valid`);
// Written only when it changes: `wrangler dev` watches src/ and rebuilds on every write.
const releaseFile = join(root, 'src/generated/release.ts');
// The asset binding may omit Content-Length. Byte ranges need the exact size of each published cut.
const trailerBytes = {};
for (const name of ['tall', 'wide']) {
  const path = `/film/${name}.mp4`;
  trailerBytes[path] = (await stat(join(out, path))).size;
}
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const releaseSource = `// Generated by scripts/build.mjs. Do not edit.\nexport const VERSION = "v${version}";\nexport const RELEASE = ${JSON.stringify(releaseId)};\nexport const TRAILER_BYTES: Record<string, number> = ${JSON.stringify(trailerBytes)};\n`;
if ((await readFile(releaseFile, 'utf8').catch(() => null)) !== releaseSource) {
  await mkdir(dirname(releaseFile), { recursive: true });
  await writeFile(releaseFile, releaseSource);
}

console.log(`build: ${Object.keys(manifest).length} folio checksums verified → dist/public · release ${releaseId}`);
