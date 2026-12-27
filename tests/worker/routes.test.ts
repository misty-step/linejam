import { describe, expect, it } from 'vitest';
import { EMBLEMS } from '../../shared/rules.ts';
import { call } from './helpers.ts';

async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function raw(path: string, accept = '*/*', range?: string): Promise<Response> {
  const { exports } = await import('cloudflare:workers');
  const worker = (exports as unknown as { default: { fetch(request: Request): Promise<Response> } }).default;
  return worker.fetch(new Request(`http://linejam.test${path}`, { headers: { accept, ...(range ? { range } : {}) } }));
}

describe('[L1-5.5] retired release feeds', () => {
  it.each(['/changelog', '/releases', '/releases.xml'])('%s answers 404', async (path) => {
    expect((await raw(path, 'text/html')).status).toBe(404);
    expect((await raw(path)).status).toBe(404);
  });

  it('links to no retired route from the shell', async () => {
    const html = await (await raw('/', 'text/html')).text();
    expect(html).not.toMatch(/changelog|releases/i);
  });
});

describe('[L1-5.2] the Worker serves the UI directly', () => {
  it.each(['/', '/join?code=ABCD', '/room/ABCD', '/poems', '/poem/p_x', '/recap/g_x', '/account'])(
    '%s is a page',
    async (path) => {
      const response = await raw(path, 'text/html');
      expect(response.status).toBe(path === '/poem/p_x' || path === '/recap/g_x' ? 404 : 200);
      expect(response.headers.get('content-type')).toContain('text/html');
      const csp = response.headers.get('content-security-policy')!;
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain('unsafe-inline');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    }
  );

  it.each(['/poem/%', '/recap/%E0%A4', '/poem/p_%ZZ?share=test', '/recap/g_%FF?share=test'])(
    '%s serves the not-found page for a malformed ID',
    async (path) => {
      const response = await raw(path, 'text/html');
      expect(response.status).toBe(404);
      expect(response.headers.get('content-type')).toContain('text/html');
    }
  );

  it('answers unknown paths and unknown API routes with 404', async () => {
    expect((await raw('/nope', 'text/html')).status).toBe(404);
    expect((await raw('/host', 'text/html')).status).toBe(404);
    expect((await raw('/api/nope')).status).toBe(401);
    expect((await call('GET', '/api/health')).body).toMatchObject({ status: 'ok', environment: 'local' });
  });
});

describe('entry waterfall', () => {
  it('preloads the fonts used by the game and only caches content-addressed copies indefinitely', async () => {
    const home = await raw('/');
    expect(home.headers.get('cache-control')).toBe('no-cache');
    const html = await home.text();
    const paths = [...html.matchAll(/(?:href|src)="(\/[^"]+\.(?:css|js|woff2))"/g)].map((m) => m[1]!);
    const fonts = paths.filter((p) => p.endsWith('.woff2'));
    expect(fonts).toHaveLength(2);
    const css = await (await raw(paths.find((p) => p.startsWith('/fonts.'))!)).text();
    for (const font of fonts) {
      expect(html).toContain(`rel="preload" href="${font}" as="font" crossorigin`);
      expect(css).toContain(font);
    }
    const aliases = new Set<string>();
    for (const path of new Set([...paths, ...css.match(/\/fonts\/[^']+\.woff2/g)!])) {
      const file = await raw(path);
      expect(file.status, path).toBe(200);
      expect(file.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
      expect(file.headers.get('etag')).toBeTruthy();
      const hash = (await sha256(await file.arrayBuffer())).slice(0, 20);
      expect(path).toContain('.' + hash + '.');
      const alias = path.replace('.' + hash, '');
      const original = await raw(alias);
      expect(original.status, alias).toBe(200);
      expect(original.headers.get('cache-control') ?? '').not.toContain('immutable');
      aliases.add(alias);
    }
    for (const name of ['/app.js', '/theme.js', '/fonts.css', '/tokens.css', '/styles.css']) {
      expect(aliases.has(name), name).toBe(true);
    }
    const missing = await raw('/app.00000000000000000000.js');
    expect(missing.status).toBe(404);
    expect(missing.headers.get('cache-control') ?? '').not.toContain('immutable');
    expect((await raw('/api/guest')).headers.get('cache-control')).toBe('no-store');
  });
});

describe('public discovery', () => {
  const site = 'https://linejam.mistystep.io';

  it('serves a plain-text guide linking only to public pages', async () => {
    const response = await raw('/llms.txt');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/plain');
    const guide = await response.text();
    expect(guide).toMatch(/^# Linejam\n\n> /);
    expect(guide.match(/https?:[^)\s]+/g)).toEqual([site + '/', site + '/privacy', site + '/terms']);
  });

  it('identifies the home page without redirecting invite or share previews to it', async () => {
    const home = await (await raw('/')).text();
    expect(home).toContain(`rel="canonical" href="${site}/"`);
    expect(home).toContain(`property="og:url" content="${site}/"`);
    expect(home).toContain('property="og:site_name" content="Linejam"');
    for (const path of ['/join?code=ABCD', '/room/ABCD', '/poem/p_private']) {
      const shell = await (await raw(path)).text();
      expect(shell).not.toMatch(/rel="canonical"|og:url|ABCD|p_private/);
    }
  });
});

describe('[D1-2] canonical assets are served byte-exact', () => {
  it('matches every SHA-256 in folio/assets/checksums.json', async () => {
    const manifest = (await (await raw('/folio/checksums.json')).json()) as Record<string, string>;
    expect(Object.keys(manifest).sort()).toEqual(
      [...EMBLEMS.map((name) => `emblem-${name}.svg`), 'mark.svg', 'wordmark.svg', 'valley.svg', 'tokens.json'].sort()
    );
    for (const [name, expected] of Object.entries(manifest)) {
      const response = await raw(`/folio/${name}`);
      expect(response.status).toBe(200);
      expect(await sha256(await response.arrayBuffer()), name).toBe(expected);
    }
  });

  it('serves raster icons derived from the mark, opaque and correctly sized', async () => {
    const size = async (path: string) => {
      const bytes = new Uint8Array(await (await raw(path)).arrayBuffer());
      const view = new DataView(bytes.buffer);
      // PNG IHDR: width, height at 16/20; color type at 25 (2 = RGB, no alpha channel).
      return { width: view.getUint32(16), height: view.getUint32(20), colorType: bytes[25] };
    };
    expect(await size('/apple-touch-icon.png')).toEqual({ width: 180, height: 180, colorType: 2 });
    expect(await size('/icon-192.png')).toEqual({ width: 192, height: 192, colorType: 2 });
    expect(await size('/icon-512.png')).toEqual({ width: 512, height: 512, colorType: 2 });
    expect(await size('/icon-maskable-512.png')).toEqual({ width: 512, height: 512, colorType: 2 });
    const ico = new DataView(await (await raw('/favicon.ico')).arrayBuffer());
    expect(ico.getUint16(2, true)).toBe(1);
    expect(ico.getUint16(4, true)).toBe(2);
    expect([ico.getUint8(6), ico.getUint8(22)]).toEqual([16, 32]);
  });

  it('self-hosts all four OFL families as woff2 with font-display: swap', async () => {
    const css = await (await raw('/fonts.css')).text();
    for (const family of ['Pixelify Sans', 'Instrument Serif', 'IBM Plex Sans', 'IBM Plex Mono'])
      expect(css).toContain(`font-family: '${family}'`);
    expect(css).not.toMatch(/https?:\/\//);
    expect(css).not.toMatch(/Inter|DynaPuff|Nunito/);
    expect(css.match(/font-display: swap/g)!.length).toBe(css.match(/@font-face/g)!.length);
    for (const url of css.match(/\/fonts\/[^']+\.woff2/g)!) {
      const font = await raw(url);
      expect(font.status).toBe(200);
      expect(new TextDecoder().decode((await font.arrayBuffer()).slice(0, 4))).toBe('wOF2');
    }
  });
});

describe('[L1-2.5a] trailer playback', () => {
  it.each(['wide', 'tall'])('can seek in the %s film', async (cut) => {
    const path = `/film/${cut}.mp4`;
    const request = (range: string) => raw(path, 'video/mp4', range);
    const probe = await request('bytes=0-1');
    expect(probe.status).toBe(206);
    expect(probe.headers.get('content-type')).toContain('video/mp4');
    expect(probe.headers.get('content-range')).toMatch(/^bytes 0-1\/\d+$/);
    expect((await probe.arrayBuffer()).byteLength).toBe(2);
    expect(await (await request('bytes=4-7')).text()).toBe('ftyp');
    expect((await (await request('bytes=-256')).arrayBuffer()).byteLength).toBe(256);
    expect((await request('bytes=999999999-')).status).toBe(416);
  });
});

describe('Player policies', () => {
  it.each([
    ['/privacy', 'Privacy Policy', '/terms', 'Sentry'],
    ['/terms', 'Terms of Service', '/privacy', 'State of Tennessee'],
  ])('serves %s as a standalone document', async (path, title, other, detail) => {
    const response = await raw(path, 'text/html');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/html');
    const page = await response.text();
    expect(page).toContain(`<h1>${title}</h1>`);
    expect(page).toContain(`rel="canonical" href="https://linejam.mistystep.io${path}"`);
    expect(page).toMatch(/name="description" content="[^"]+"/);
    expect(page).toContain(detail);
    expect(page).toContain('mailto:hello@mistystep.io');
    expect(page).toContain(`href="${other}"`);
    expect(page).not.toContain('/app.js');
  });
});
