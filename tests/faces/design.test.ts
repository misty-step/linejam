import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ROUND_WORDS,
  checkLine,
  countWords,
  isRoomCode,
  normalizeCode,
  normalizeLine,
  poemForSeat,
  readerSeat,
} from '../../shared/rules.ts';
import { root } from './helpers.ts';

const read = (path: string) => readFileSync(join(root, path), 'utf8');
const css = read('web/static/styles.css').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = JSON.parse(read('folio/assets/tokens.json'));
const clientSource = readdirSync(join(root, 'web/src'))
  .filter((file) => file.endsWith('.ts'))
  .map((file) => read(`web/src/${file}`))
  .join('\n');

describe('[L1-1] shared rules', () => {
  it('counts whitespace-separated words and normalizes pasted whitespace', () => {
    expect(countWords('  well,\t then...\n')).toBe(2);
    expect(countWords("don't-stop")).toBe(1);
    expect(countWords('   ')).toBe(0);
    expect(normalizeLine(' a\t\tb \n c ')).toBe('a b c');
    expect(checkLine('one two', 0)).toEqual({ code: 'wrong_word_count', message: 'Use 1 word' });
    expect(checkLine('one two three', 2)).toBeNull();
    expect(checkLine(`${'x'.repeat(500)}`, 0)).toBeNull();
    expect(checkLine(`${'x'.repeat(501)}`, 0)?.code).toBe('line_too_long');
  });

  it('normalizes typed room codes and refuses 0, 1, O and I', () => {
    expect(normalizeCode(' ab-2c ')).toBe('AB2C');
    expect(isRoomCode('AB2C')).toBe(true);
    for (const bad of ['AB0C', 'AB1C', 'ABOC', 'ABIC', 'ABC', 'ABCDE']) expect(isRoomCode(bad)).toBe(false);
  });

  it('only lets ASCII letters and digits contribute to a room code', () => {
    for (const input of ['ß23', 'ſ23', 'ﬀ23', 'ＳＳ23']) {
      expect(normalizeCode(input)).toBe('23');
      expect(isRoomCode(normalizeCode(input))).toBe(false);
    }
    expect(normalizeCode('aßb–2 c')).toBe('AB2C');
  });

  it('deals one poem per writer and preserves the rotation for older games', () => {
    expect([...ROUND_WORDS]).toEqual([1, 2, 3, 4, 5, 4, 3, 2, 1]);
    for (let writers = 2; writers <= 8; writers++) {
      const seats = Array.from({ length: writers }, (_, seat) => seat);
      for (const round of ROUND_WORDS.keys()) {
        const poems = seats.map((seat) => poemForSeat(seat, { id: 'g2_current', round }, writers));
        expect(new Set(poems)).toEqual(new Set(seats));
        for (const seat of seats) {
          const old = poemForSeat(seat, { id: 'g_previous', round }, writers);
          expect((old + round) % writers).toBe(seat);
          if (round === 0) expect(readerSeat(poems[seat]!, writers)).not.toBe(seat);
        }
      }
    }
  });
});

describe('[D1-1] [D1-2.5] [D1-6] the stylesheet uses tokens only', () => {
  it('contains no color literal: every color is a token', () => {
    expect(css.match(/#[0-9a-fA-F]{3,8}\b/g)).toBeNull();
    expect(css.match(/\b(rgb|rgba|hsl|hsla|oklch|color-mix)\(/g)).toBeNull();
  });

  it('uses only the token radii, type stacks and motion durations', () => {
    for (const value of css.match(/border-radius:\s*[^;]+;/g) ?? [])
      expect(value).toMatch(/var\(--radius-(sheet|control|tag|stamp)\)/);
    for (const value of css.match(/font-family:\s*[^;]+;/g) ?? [])
      expect(value).toMatch(/var\(--font-(serif|sans|display|mono)\)|inherit/);
    // 120ms is the reduced-motion crossfade ceiling in DESIGN.md [D1-6.3]; everything else is a token.
    const durations = (css.match(/\b\d+(\.\d+)?m?s\b/g) ?? []).filter((d) => d !== '120ms');
    expect(durations).toEqual([]);
    expect(css).toMatch(/prefers-reduced-motion: reduce/);
  });

  it('animates only transform, opacity and color', () => {
    const transitions = (css.match(/transition(-property)?:[^;]+;/g) ?? []).join(' ');
    const properties = new Set(
      transitions.match(
        /\b(transform|opacity|color|background-color|border-color|all|width|height|margin|padding|top|left|box-shadow|outline[a-z-]*)\b/g
      )
    );
    for (const property of properties)
      expect(['transform', 'opacity', 'color', 'background-color', 'border-color']).toContain(property);
    for (const frames of css.match(/@keyframes[^{]+\{([^{}]*\{[^{}]*\})+/g) ?? []) {
      for (const declaration of frames.match(/[a-z-]+(?=:\s)/g) ?? [])
        expect(['opacity', 'transform']).toContain(declaration);
    }
  });

  it('keeps raised pixel keys crisp and reserves soft shadows for floating layers', () => {
    expect(css).not.toMatch(/backdrop-filter|999px|9999px|text-shadow|filter:|Inter|DynaPuff|Nunito/);
    expect(css).toContain('radial-gradient(var(--dots)');
    expect(tokens.radii.control).toBe('7px');
    expect(css).toContain('0 5px var(--b-edge)');
    expect(css).toContain('inset 0 3px 0 var(--finish-bevel)');
    const shadows = css.match(/[^{}]+\{[^{}]*box-shadow:[^;]+;/g) ?? [];
    const floating = shadows.filter((rule) => rule.includes('var(--shadow-float)'));
    expect(floating).toHaveLength(2);
    for (const rule of floating) expect(rule).toMatch(/^\s*\.(menu|dialog)\s*\{/);
    for (const rule of shadows) {
      if (floating.includes(rule)) continue;
      const value = rule.split('box-shadow:')[1]!.split(';')[0]!;
      for (const layer of value.split(','))
        expect(layer).toMatch(/^(?:\s*inset)?\s*0 (?:0|-?\d+px) (?:0 (?:\d+px )?)?var\(--(b|finish)-[a-z0-9]+\)\s*$/);
    }
  });

  it('gives the trailer recovery link a full-height tap target', () => {
    const link = css.match(/\.cinema a\s*\{([^}]*)\}/)?.[1];
    expect(link).toContain('display: inline-flex');
    expect(link).toContain('min-height: 44px');
  });

  it('keeps theme-color in step with the token canvas colors', () => {
    const html = read('web/static/index.html');
    expect(html).toContain(`content="${tokens.light.bg}" media="(prefers-color-scheme: light)"`);
    expect(html).toContain(`content="${tokens.dark.bg}" media="(prefers-color-scheme: dark)"`);
    // Social previews require an absolute URL. Only the first-party poster is allowed.
    const poster = '<meta property="og:image" content="https://linejam.mistystep.io/film/cover.png" />';
    expect(html).toContain(poster);
    expect(html.replace(poster, '')).not.toMatch(/https?:\/\//);
    expect(html).not.toMatch(/<style|style=|onclick=|<script>(?!<)/);
  });
});

describe('[L1-7.2] [D1-5] zero narrator copy', () => {
  it('uses the canonical labels', () => {
    for (const label of [
      'Pen name',
      'Emblem',
      'New room',
      'Room code',
      'Join',
      'Share invite',
      'Start game',
      'Passed to you',
      'Pass it on',
      'Line passed',
      'Open my poem',
      'Read aloud',
      'Done reading',
      'Play again',
    ]) {
      expect(clientSource, label).toContain(label);
    }
    expect(clientSource).not.toMatch(/play-poem|playPoem|Play the poem|Stop music/);
    expect(clientSource).toContain('Anyone with this link can read this poem');
  });

  it('has none of the forbidden patterns, no legacy third-party auth chrome and no emoji', () => {
    expect(clientSource).not.toMatch(
      /the only line you get to see|click below|tap below|welcome to|let's|get started|simply|just enter/i
    );
    expect(clientSource).not.toMatch(/clerk|auth0|firebase|supabase|sign up|log in/i);
    expect(clientSource).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(clientSource).not.toMatch(/countdown|setInterval\([^)]*1000|seconds left/i);
  });
});

describe('[L1-5] one runtime', () => {
  it('has no trace of the retired stack', () => {
    for (const gone of [
      'app',
      'components',
      'convex',
      'crates',
      'dagger',
      'site',
      'vendor',
      'Cargo.toml',
      'Cargo.lock',
      'rust-toolchain.toml',
      'next.config.ts',
      'open-next.config.ts',
      'middleware.ts',
      'dagger.json',
    ]) {
      expect(existsSync(join(root, gone)), gone).toBe(false);
    }
    const pkg = JSON.parse(read('package.json'));
    expect(Object.keys(pkg.dependencies ?? {}).sort()).toEqual(['@better-auth/passkey', 'better-auth']);
    const dev = Object.keys(pkg.devDependencies);
    for (const name of dev)
      expect(name).not.toMatch(/^(next|react|react-dom|convex|@opennextjs|@clerk|@sentry|tailwindcss|@dagger\.io)/);
    const wrangler = read('wrangler.jsonc');
    expect(wrangler).toContain('"main": "src/worker.ts"');
    expect(wrangler).toMatch(/"new_sqlite_classes": \["RoomDO", "ArchiveDO"\]/);
    expect(wrangler).not.toMatch(/open-next|convex|nodejs_compat/i);
  });
});
