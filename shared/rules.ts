// Game rules shared verbatim by the Worker, the browser client, the CLI and
// the MCP server. One definition; no face gets its own copy of a rule.

export const ROUND_WORDS = [1, 2, 3, 4, 5, 4, 3, 2, 1] as const;
export const ROUNDS = ROUND_WORDS.length;
export const MAX_LINE_CHARS = 500;
export const ROOM_CAPACITY = 8;
export const MIN_PLAYERS = 2;
export const MAX_PEN_NAME_CHARS = 40;

export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 4;

export const EMBLEMS = ['loom', 'vesper', 'prism', 'clover', 'orrery', 'arch', 'pinwheel', 'lattice'] as const;
export type Emblem = (typeof EMBLEMS)[number];

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export function isEmblem(value: unknown): value is Emblem {
  return typeof value === 'string' && (EMBLEMS as readonly string[]).includes(value);
}

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && (THEMES as readonly string[]).includes(value);
}

// IDs also live in saved seats and guest preferences. Change only the display names.
const CAST: Record<Emblem, string> = {
  loom: 'Gilly',
  vesper: 'Turnip',
  prism: 'Kindle',
  clover: 'Wisp',
  orrery: 'Fang',
  arch: 'Orbit',
  pinwheel: 'Boba',
  lattice: 'Morel',
};
export function emblemName(emblem: Emblem): string {
  return CAST[emblem];
}

export function emblemCatalog(): { id: Emblem; name: string }[] {
  return EMBLEMS.map((id) => ({ id, name: CAST[id] }));
}

/** Leading/trailing whitespace is ignored; tabs and newlines collapse to single spaces. */
export function normalizeLine(text: string): string {
  return text.trim().split(/\s+/).filter(Boolean).join(' ');
}

/** A word is a nonempty whitespace-separated group; attached punctuation stays part of it. */
export function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function wordCountMessage(target: number): string {
  return `Use ${target} ${target === 1 ? 'word' : 'words'}`;
}

/** Filter before casing: Unicode expansion (e.g. ß → SS) must never supply code characters. */
export function normalizeCode(input: string): string {
  return input.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
}

/** A malformed escape invalidates the link on both the client and the Worker. */
export function decodePathSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

export function roomCodeFromPath(segment: string): string {
  return normalizeCode(decodePathSegment(segment) ?? '');
}

export function isRoomCode(code: string): boolean {
  if (code.length !== CODE_LENGTH) return false;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return false;
  return true;
}

export function normalizePenName(input: string): string {
  return input.trim().replace(/\s+/g, ' ');
}

export type LineProblem = { code: 'line_too_long'; message: string } | { code: 'wrong_word_count'; message: string };

/** The single line-acceptance rule. `round` is 0-based. */
export function checkLine(text: string, round: number): LineProblem | null {
  const target = ROUND_WORDS[round]!;
  const normalized = normalizeLine(text);
  if (normalized.length > MAX_LINE_CHARS) {
    return { code: 'line_too_long', message: `Use ${MAX_LINE_CHARS} characters or fewer` };
  }
  if (countWords(normalized) !== target) {
    return {
      code: 'wrong_word_count',
      message: wordCountMessage(target),
    };
  }
  return null;
}

// For each room size, these are the seats that write poem zero. Shift the
// row by one seat for each subsequent poem. The seats balance contributions,
// and the gaps between consecutive seats (modulo room size) balance replies.
// Keep these rows fixed for games in progress.
const DEAL: Record<number, readonly number[]> = {
  2: [0, 1, 0, 1, 0, 1, 0, 1, 0],
  3: [0, 1, 2, 0, 2, 1, 2, 1, 0],
  4: [0, 1, 3, 2, 3, 1, 2, 0, 3],
  5: [0, 1, 3, 4, 2, 1, 3, 2, 0],
  6: [0, 1, 5, 2, 4, 3, 0, 1, 5],
  7: [0, 1, 3, 4, 2, 6, 5, 1, 0],
  8: [0, 1, 3, 6, 2, 7, 5, 4, 0],
};

export function poemForSeat(seat: number, game: { id: string; round: number }, writers: number): number {
  // A game started under the original straight rotation must finish that way.
  const offset = game.id.startsWith('g_') ? game.round : DEAL[writers]![game.round]!;
  return (((seat - offset) % writers) + writers) % writers;
}

/** The reader of a poem is the seat after the one that started it. */
export function readerSeat(poem: number, writers: number): number {
  return (poem + 1) % writers;
}
