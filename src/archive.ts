import { DurableObject } from 'cloudflare:workers';
import { MAX_PEN_NAME_CHARS, isEmblem, isTheme, normalizePenName, type Emblem, type Theme } from '../shared/rules.ts';
import type {
  ArchiveEntry,
  ArchiveStats,
  FavoriteEntry,
  PlayerPreferences,
  PoemLine,
  PoemView,
  RecapSummary,
  RecapView,
  ShareAttempt,
} from '../shared/types.ts';
import {
  CONTINUITY_SCHEMA,
  applyGuestLink,
  applyGuestUnlink,
  archiveStats,
  expandFavoriteSeats,
  resolveArchiveOwner,
} from './archive-continuity.ts';
import type { Env } from './env.ts';
import { Reject, attempt, attemptAsync, type Result } from './http.ts';
import { exceptionCapture, report } from './telemetry.ts';
import { measure } from './measure.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Private completed work becomes eligible for cleanup after 90 days. */
export const PRIVATE_RETENTION_MS = 90 * DAY_MS;
/** Once a poem is no longer public or favorited, it keeps a 30-day grace period. */
export const PROTECTION_GRACE_MS = 30 * DAY_MS;
/** A share link that is not confirmed within 30 seconds stays inactive. */
export const SHARE_PENDING_MS = 30_000;
const SWEEP_INTERVAL_MS = DAY_MS;
const ARCHIVE_WINDOW = 200;

type Row = Record<string, SqlStorageValue>;
export type ShareKind = 'poem' | 'recap';

interface PoemRow extends Row {
  id: string;
  game_id: string;
  ord: number;
  reader_name: string;
  completed_at: number;
  revealed_at: number | null;
  unprotected_at: number | null;
}

interface GameRow extends Row {
  id: string;
  room_code: string | null;
  completed_at: number;
  writers_json: string;
}

interface PreferenceRow extends Row {
  guest_id: string;
  pen_name: string | null;
  emblem: string | null;
  theme: string;
  muted: number;
  large_type: number;
  updated_at: number;
}

const PREF_KEYS = new Set(['penName', 'emblem', 'theme', 'muted', 'largeType']);

interface ShareRow extends Row {
  token: string;
  kind: ShareKind;
  target_id: string;
  created_by: string;
  status: 'pending' | 'active' | 'cancelled' | 'revoked' | 'expired';
  open: number;
  created_at: number;
  expires_at: number | null;
}

export interface ArchiveGameInput {
  gameId: string;
  roomCode: string | null;
  completedAt: number;
  participants: string[];
  writers: string[];
  poems: {
    id: string;
    ord: number;
    readerName: string;
    revealedAt: number | null;
    lines: { idx: number; text: string; authorName: string }[];
  }[];
}

export interface LegacyBatch {
  games?: ArchiveGameInput[];
  favorites?: { guestId: string; poemId: string; createdAt: number }[];
  shares?: { kind: ShareKind; targetId: string; token: string | null; createdBy: string; activatedAt: number }[];
}

const SCHEMA =
  `
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  room_code TEXT,
  completed_at INTEGER NOT NULL,
  writers_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS poems (
  id TEXT PRIMARY KEY,
  game_id TEXT NOT NULL,
  ord INTEGER NOT NULL,
  reader_name TEXT NOT NULL,
  completed_at INTEGER NOT NULL,
  revealed_at INTEGER,
  unprotected_at INTEGER
);
CREATE INDEX IF NOT EXISTS poems_by_game ON poems (game_id, ord);
-- Older rooms archived the whole game before the first reading.
-- Imported historical games have no live room and retain their original access.
CREATE VIEW IF NOT EXISTS readable_games AS
  SELECT g.* FROM games g
  WHERE g.room_code IS NULL OR NOT EXISTS (
    SELECT 1 FROM poems p WHERE p.game_id = g.id AND p.revealed_at IS NULL
  );
CREATE TABLE IF NOT EXISTS lines (
  poem_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  text TEXT NOT NULL,
  author_name TEXT NOT NULL,
  PRIMARY KEY (poem_id, idx)
);
CREATE TABLE IF NOT EXISTS participants (
  game_id TEXT NOT NULL,
  guest_id TEXT NOT NULL,
  PRIMARY KEY (game_id, guest_id)
);
CREATE INDEX IF NOT EXISTS participants_by_guest ON participants (guest_id);
CREATE TABLE IF NOT EXISTS favorites (
  guest_id TEXT NOT NULL,
  poem_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guest_id, poem_id)
);
CREATE INDEX IF NOT EXISTS favorites_by_poem ON favorites (poem_id);
CREATE TABLE IF NOT EXISTS shares (
  token TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  status TEXT NOT NULL,
  open INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  activated_at INTEGER,
  ended_at INTEGER
);
CREATE INDEX IF NOT EXISTS shares_by_target ON shares (kind, target_id, created_at);
CREATE TABLE IF NOT EXISTS player_preferences (
  guest_id TEXT PRIMARY KEY,
  pen_name TEXT,
  emblem TEXT,
  theme TEXT NOT NULL DEFAULT 'system',
  muted INTEGER NOT NULL DEFAULT 0,
  large_type INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
` + CONTINUITY_SCHEMA;

function shareToken(): string {
  const raw = crypto.getRandomValues(new Uint8Array(24));
  let binary = '';
  for (const b of raw) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

export function sharePath(kind: ShareKind, targetId: string, token: string): string {
  return `/${kind}/${encodeURIComponent(targetId)}?share=${encodeURIComponent(token)}`;
}

/**
 * Completed poems, who may read them, favorites, share links and retention.
 * This object's SQLite database is the only authority for all of it. A poem
 * is private until a participant confirms a share link, and private again the
 * moment that link is revoked.
 */
export class ArchiveDO extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(SCHEMA);
  }

  private all<T extends Row>(query: string, ...bindings: SqlStorageValue[]): T[] {
    return this.sql.exec(query, ...bindings).toArray() as T[];
  }

  private one<T extends Row>(query: string, ...bindings: SqlStorageValue[]): T | null {
    return (this.sql.exec(query, ...bindings).toArray()[0] as T | undefined) ?? null;
  }

  // ───────────────────────── access ─────────────────────────

  private readable(gameId: string): boolean {
    return this.one('SELECT 1 AS x FROM readable_games WHERE id = ?', gameId) !== null;
  }

  private isParticipant(gameId: string, guestId: string | null): boolean {
    if (!guestId) return false;
    return this.one('SELECT 1 AS x FROM participants WHERE game_id = ? AND guest_id = ?', gameId, guestId) !== null;
  }

  private activeShare(kind: ShareKind, targetId: string): ShareRow | null {
    return this.one<ShareRow>(
      "SELECT * FROM shares WHERE kind = ? AND target_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1",
      kind,
      targetId
    );
  }

  /**
   * The single public-read decision. A supplied link authorizes only itself:
   * an unknown, pending, expired or revoked token never falls back to some
   * other link. With no token, only a link imported as an open legacy
   * publication (the pre-recompile `/poem/<id>` form) authorizes a read.
   */
  private shareAuthorizes(kind: ShareKind, targetId: string, token: string | null | undefined): boolean {
    if (token != null) {
      const row = this.one<ShareRow>('SELECT * FROM shares WHERE token = ?', token);
      return row !== null && row.kind === kind && row.target_id === targetId && row.status === 'active';
    }
    return (
      this.one(
        "SELECT 1 AS x FROM shares WHERE kind = ? AND target_id = ? AND status = 'active' AND open = 1",
        kind,
        targetId
      ) !== null
    );
  }

  // A supplied link must stand on its own, even for a writer.
  private canRead(kind: ShareKind, id: string, token: string | null | undefined, participant: boolean): boolean {
    return (token == null && participant) || this.shareAuthorizes(kind, id, token);
  }

  private poemRow(poemId: unknown): PoemRow {
    const row = typeof poemId === 'string' ? this.one<PoemRow>('SELECT * FROM poems WHERE id = ?', poemId) : null;
    // One answer for "does not exist" and "not yours": an identifier alone reveals nothing.
    if (!row) throw new Reject(404, 'poem_not_found', 'Poem not found');
    return row;
  }

  private participantPoem(poemId: unknown, guestId: string): PoemRow {
    const poem = this.poemRow(poemId);
    if (!this.isParticipant(poem.game_id, guestId)) throw new Reject(404, 'poem_not_found', 'Poem not found');
    return poem;
  }

  private linesOf(poemId: string): PoemLine[] {
    return this.all<{ text: string; author_name: string }>(
      'SELECT text, author_name FROM lines WHERE poem_id = ? ORDER BY idx',
      poemId
    ).map((l) => ({ text: l.text, by: l.author_name }));
  }

  private hearts(poemId: string): number {
    return this.one<{ n: number }>('SELECT COUNT(*) AS n FROM favorites WHERE poem_id = ?', poemId)!.n;
  }

  // ───────────────────────── intake from rooms ─────────────────────────

  private resolveOwner(guestId: string): string {
    return resolveArchiveOwner(this.sql, guestId);
  }

  private insertGame(input: ArchiveGameInput): void {
    this.sql.exec(
      'INSERT OR IGNORE INTO games (id, room_code, completed_at, writers_json) VALUES (?, ?, ?, ?)',
      input.gameId,
      input.roomCode,
      input.completedAt,
      JSON.stringify(input.writers)
    );
    for (const guestId of input.participants) {
      const owner = this.resolveOwner(guestId);
      this.sql.exec('INSERT OR IGNORE INTO participants (game_id, guest_id) VALUES (?, ?)', input.gameId, owner);
    }
    for (const poem of input.poems) {
      this.sql.exec(
        'INSERT OR IGNORE INTO poems (id, game_id, ord, reader_name, completed_at, revealed_at) VALUES (?, ?, ?, ?, ?, ?)',
        poem.id,
        input.gameId,
        poem.ord,
        poem.readerName,
        input.completedAt,
        poem.revealedAt
      );
      for (const line of poem.lines) {
        this.sql.exec(
          'INSERT OR IGNORE INTO lines (poem_id, idx, text, author_name) VALUES (?, ?, ?, ?)',
          poem.id,
          line.idx,
          line.text,
          line.authorName
        );
      }
    }
  }

  /** Only after the final reader finishes. Also unlocks old room copies atomically. */
  async archiveGame(input: ArchiveGameInput): Promise<void> {
    this.ctx.storage.transactionSync(() => {
      this.insertGame(input);
      for (const p of input.poems) {
        this.sql.exec(
          'UPDATE poems SET revealed_at = ?, reader_name = ? WHERE id = ? AND game_id = ? AND revealed_at IS NULL',
          p.revealedAt,
          p.readerName,
          p.id,
          input.gameId
        );
      }
    });
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
    }
  }

  // ───────────────────────── account linking ─────────────────────────

  /**
   * Links a browser's guest identity to an optional player account and transfers
   * its archived poems, favorites and pending share ownership atomically with
   * zero duplicate hearts or rows.
   */
  linkGuest(input: {
    guestId: string;
    accountId: string;
  }): Result<{ migratedGames: number; migratedFavorites: number }> {
    return attempt(() => {
      if (!input.guestId || !input.accountId.startsWith('account:')) {
        throw new Reject(400, 'bad_request', 'Invalid link request');
      }
      let summary = { migratedGames: 0, migratedFavorites: 0 };
      this.ctx.storage.transactionSync(() => {
        summary = applyGuestLink(this.sql, input.guestId, input.accountId, Date.now());
        const guestPref = this.one<PreferenceRow>('SELECT * FROM player_preferences WHERE guest_id = ?', input.guestId);
        const acctPref = this.one<PreferenceRow>(
          'SELECT * FROM player_preferences WHERE guest_id = ?',
          input.accountId
        );
        if (guestPref && !acctPref) {
          this.sql.exec(
            `INSERT OR IGNORE INTO player_preferences (guest_id, pen_name, emblem, theme, muted, large_type, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            input.accountId,
            guestPref.pen_name,
            guestPref.emblem,
            guestPref.theme,
            guestPref.muted,
            guestPref.large_type,
            guestPref.updated_at
          );
        }
      });
      return summary;
    });
  }

  /** Stops future games from this browser from attributing to the signed-out account. */
  unlinkGuest(input: { guestId: string; accountId: string }): Result<{ unlinked: boolean }> {
    return attempt(() => {
      applyGuestUnlink(this.sql, input.guestId, input.accountId);
      return { unlinked: true };
    });
  }

  /** Games, poems and hearts for an archive principal (guest or account). */
  statsFor(input: { guestId: string }): Result<ArchiveStats> {
    return attempt(() => archiveStats(this.sql, input.guestId));
  }

  // ───────────────────────── private archive ─────────────────────────

  list(input: { guestId: string }): Result<ArchiveEntry[]> {
    return attempt(() => {
      const rows = this.all<PoemRow & { writers_json: string; fav: number | null }>(
        `SELECT p.*, g.writers_json, f.created_at AS fav
           FROM participants pa
           JOIN poems p ON p.game_id = pa.game_id
           JOIN readable_games g ON g.id = p.game_id
           LEFT JOIN favorites f ON f.poem_id = p.id AND f.guest_id = pa.guest_id
          WHERE pa.guest_id = ?
          ORDER BY (f.created_at IS NULL), p.completed_at DESC, p.ord
          LIMIT ?`,
        input.guestId,
        ARCHIVE_WINDOW
      );
      return rows.map((p) => ({
        id: p.id,
        completedAt: p.completed_at,
        firstLine: this.one<{ text: string }>('SELECT text FROM lines WHERE poem_id = ? AND idx = 0', p.id)?.text ?? '',
        writers: JSON.parse(p.writers_json) as string[],
        favorited: p.fav !== null,
        shared: this.activeShare('poem', p.id) !== null,
      }));
    });
  }

  listRecaps(input: { guestId: string }): Result<RecapSummary[]> {
    return attempt(() => {
      const rows = this.all<GameRow & { poem_count: number }>(
        `SELECT g.*, (SELECT COUNT(*) FROM poems p WHERE p.game_id = g.id) AS poem_count
           FROM participants pa
           JOIN readable_games g ON g.id = pa.game_id
          WHERE pa.guest_id = ?
          ORDER BY g.completed_at DESC
          LIMIT ?`,
        input.guestId,
        ARCHIVE_WINDOW
      );
      return rows.map((g) => ({
        gameId: g.id,
        completedAt: g.completed_at,
        writers: JSON.parse(g.writers_json) as string[],
        poemCount: Number(g.poem_count),
        shared: this.activeShare('recap', g.id) !== null,
      }));
    });
  }

  // ───────────────────────── player preferences ─────────────────────────

  private preferenceView(row: PreferenceRow | null): PlayerPreferences {
    if (!row) {
      return { penName: null, emblem: null, theme: 'system', muted: false, largeType: false, updatedAt: null };
    }
    return {
      penName: row.pen_name,
      emblem: isEmblem(row.emblem) ? row.emblem : null,
      theme: isTheme(row.theme) ? row.theme : 'system',
      muted: row.muted === 1,
      largeType: row.large_type === 1,
      updatedAt: row.updated_at,
    };
  }

  getPreferences(input: { guestId: string }): Result<PlayerPreferences> {
    return attempt(() => {
      const row = this.one<PreferenceRow>('SELECT * FROM player_preferences WHERE guest_id = ?', input.guestId);
      return this.preferenceView(row);
    });
  }

  setPreferences(input: { guestId: string; patch: Record<string, unknown> }): Result<PlayerPreferences> {
    return attempt(() => {
      for (const key of Object.keys(input.patch)) {
        if (!PREF_KEYS.has(key)) throw new Reject(400, 'bad_request', `Unknown preference: ${key}`);
      }
      const existing = this.preferenceView(
        this.one<PreferenceRow>('SELECT * FROM player_preferences WHERE guest_id = ?', input.guestId)
      );
      let penName: string | null = existing.penName;
      if ('penName' in input.patch) {
        const raw = input.patch.penName;
        if (raw === null) penName = null;
        else if (typeof raw !== 'string')
          throw new Reject(400, 'bad_request', 'Expected penName to be a string or null');
        else {
          const clean = normalizePenName(raw);
          if (!clean) throw new Reject(422, 'pen_name_required', 'Enter a pen name');
          if (clean.length > MAX_PEN_NAME_CHARS) {
            throw new Reject(422, 'pen_name_too_long', `Use ${MAX_PEN_NAME_CHARS} characters or fewer`);
          }
          penName = clean;
        }
      }
      let emblem: Emblem | null = existing.emblem;
      if ('emblem' in input.patch) {
        const raw = input.patch.emblem;
        if (raw === null) emblem = null;
        else if (typeof raw !== 'string')
          throw new Reject(400, 'bad_request', 'Expected emblem to be a string or null');
        else if (!isEmblem(raw)) throw new Reject(422, 'invalid_emblem', 'Choose an emblem');
        else emblem = raw;
      }
      let theme: Theme = existing.theme;
      if ('theme' in input.patch) {
        const raw = input.patch.theme;
        if (!isTheme(raw)) throw new Reject(422, 'invalid_theme', 'Choose system, light, or dark');
        theme = raw;
      }
      let muted: boolean = existing.muted;
      if ('muted' in input.patch) {
        if (typeof input.patch.muted !== 'boolean') {
          throw new Reject(422, 'invalid_preference', 'Expected muted to be a boolean');
        }
        muted = input.patch.muted;
      }
      let largeType: boolean = existing.largeType;
      if ('largeType' in input.patch) {
        if (typeof input.patch.largeType !== 'boolean') {
          throw new Reject(422, 'invalid_preference', 'Expected largeType to be a boolean');
        }
        largeType = input.patch.largeType;
      }
      const now = Date.now();
      this.sql.exec(
        `INSERT INTO player_preferences (guest_id, pen_name, emblem, theme, muted, large_type, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (guest_id) DO UPDATE SET
           pen_name = ?2, emblem = ?3, theme = ?4, muted = ?5, large_type = ?6, updated_at = ?7`,
        input.guestId,
        penName,
        emblem,
        theme,
        muted ? 1 : 0,
        largeType ? 1 : 0,
        now
      );
      return { penName, emblem, theme, muted, largeType, updatedAt: now };
    });
  }

  poem(input: { guestId: string | null; poemId: string; shareToken?: string | null }): Result<PoemView> {
    return attempt(() => {
      const poem = this.poemRow(input.poemId);
      const participant = this.isParticipant(poem.game_id, input.guestId);
      const allowed = this.canRead('poem', poem.id, input.shareToken, participant);
      if (!allowed || !this.readable(poem.game_id)) throw new Reject(404, 'poem_not_found', 'Poem not found');
      const active = participant ? this.activeShare('poem', poem.id) : null;
      return {
        id: poem.id,
        gameId: participant ? poem.game_id : '',
        completedAt: poem.completed_at,
        lines: this.linesOf(poem.id),
        hearts: this.hearts(poem.id),
        favorited:
          input.guestId !== null &&
          this.one('SELECT 1 AS x FROM favorites WHERE guest_id = ? AND poem_id = ?', input.guestId, poem.id) !== null,
        participant,
        revealed: poem.revealed_at !== null,
        share: { active: active !== null, path: active ? sharePath('poem', poem.id, active.token) : null },
      };
    });
  }

  recap(input: { guestId: string | null; gameId: string; shareToken?: string | null }): Result<RecapView> {
    return attempt(() => {
      const game = this.one<GameRow>('SELECT * FROM readable_games WHERE id = ?', input.gameId);
      const participant = game !== null && this.isParticipant(game.id, input.guestId);
      if (!game || !this.canRead('recap', game.id, input.shareToken, participant))
        throw new Reject(404, 'recap_not_found', 'Recap not found');
      const poems = this.all<PoemRow>('SELECT * FROM poems WHERE game_id = ? ORDER BY ord', game.id);
      const active = participant ? this.activeShare('recap', game.id) : null;
      return {
        gameId: game.id,
        completedAt: game.completed_at,
        writers: JSON.parse(game.writers_json) as string[],
        poems: poems.map((p) => ({
          id: p.id,
          ord: p.ord,
          readerName: p.reader_name,
          lines: this.linesOf(p.id),
          hearts: this.hearts(p.id),
        })),
        share: { active: active !== null, path: active ? sharePath('recap', game.id, active.token) : null },
        participant,
      };
    });
  }

  // ───────────────────────── favorites ─────────────────────────

  /**
   * A heart is a personal favorite: private, and never a publication. `on`
   * omitted toggles. Participants can favorite their poems; another reader can
   * favorite a poem only through its active share link; anyone can always
   * remove their own favorite.
   */
  async setFavorite(input: {
    guestId: string;
    poemId: string;
    on?: boolean | null;
    shareToken?: string | null;
  }): Promise<Result<{ poemId: string; favorited: boolean; hearts: number }>> {
    return attemptAsync(async () => {
      const now = Date.now();
      const existing = this.one(
        'SELECT 1 AS x FROM favorites WHERE guest_id = ? AND poem_id = ?',
        input.guestId,
        input.poemId
      );
      const poem =
        typeof input.poemId === 'string' ? this.one<PoemRow>('SELECT * FROM poems WHERE id = ?', input.poemId) : null;
      const want = typeof input.on === 'boolean' ? input.on : existing === null;
      if (!want) {
        if (existing) {
          this.sql.exec('DELETE FROM favorites WHERE guest_id = ? AND poem_id = ?', input.guestId, input.poemId);
          if (poem) this.sql.exec('UPDATE poems SET unprotected_at = ? WHERE id = ?', now, poem.id);
          measure('artifact_action', { action: 'unfavorite' });
        } else if (!poem) {
          throw new Reject(404, 'poem_not_found', 'Poem not found');
        }
      } else {
        const allowed =
          poem !== null &&
          this.readable(poem.game_id) &&
          (this.isParticipant(poem.game_id, input.guestId) ||
            this.shareAuthorizes('poem', poem.id, input.shareToken ?? null));
        if (!poem || !allowed) throw new Reject(404, 'poem_not_found', 'Poem not found');
        if (!existing) {
          this.sql.exec(
            'INSERT INTO favorites (guest_id, poem_id, created_at) VALUES (?, ?, ?)',
            input.guestId,
            poem.id,
            now
          );
          this.sql.exec('UPDATE poems SET unprotected_at = NULL WHERE id = ?', poem.id);
          measure('artifact_action', { action: 'favorite' });
        }
      }
      if (poem) await this.tellRoom(poem);
      return { poemId: input.poemId, favorited: want, hearts: poem ? this.hearts(poem.id) : 0 };
    });
  }

  private async tellRoom(poem: PoemRow): Promise<void> {
    const game = this.one<GameRow>('SELECT * FROM games WHERE id = ?', poem.game_id);
    if (!game?.room_code) return;
    const guestIds = expandFavoriteSeats(this.sql, poem.id);
    await this.env.ROOM.get(this.env.ROOM.idFromName(game.room_code)).heartsChanged({
      poemId: poem.id,
      guestIds,
    });
  }

  favorites(input: { guestId: string }): Result<FavoriteEntry[]> {
    return attempt(() =>
      this.all<{ poem_id: string; created_at: number }>(
        'SELECT poem_id, created_at FROM favorites WHERE guest_id = ? ORDER BY created_at DESC',
        input.guestId
      ).map((f) => {
        const poem = this.one<PoemRow>('SELECT * FROM poems WHERE id = ?', f.poem_id);
        const available =
          poem !== null &&
          this.readable(poem.game_id) &&
          (this.isParticipant(poem.game_id, input.guestId) || this.activeShare('poem', poem.id) !== null);
        return {
          id: f.poem_id,
          favoritedAt: f.created_at,
          available,
          // A favorite on a poem that is private again exposes no text; it can still be removed.
          firstLine: available
            ? (this.one<{ text: string }>('SELECT text FROM lines WHERE poem_id = ? AND idx = 0', f.poem_id)?.text ??
              null)
            : null,
        };
      })
    );
  }

  // ───────────────────────── sharing ─────────────────────────

  private shareTarget(kind: ShareKind, id: unknown, guestId: string): string {
    if (kind === 'poem') {
      const poem = this.participantPoem(id, guestId);
      if (poem.revealed_at === null || !this.readable(poem.game_id))
        throw new Reject(409, 'not_revealed', 'Finish the reading circle first');
      return poem.id;
    }
    const game = typeof id === 'string' ? this.one<GameRow>('SELECT * FROM games WHERE id = ?', id) : null;
    if (!game || !this.isParticipant(game.id, guestId)) throw new Reject(404, 'recap_not_found', 'Recap not found');
    const hidden = this.one('SELECT 1 AS x FROM poems WHERE game_id = ? AND revealed_at IS NULL LIMIT 1', game.id);
    if (hidden) throw new Reject(409, 'not_revealed', 'Finish the reading circle first');
    return game.id;
  }

  private expirePending(now: number): void {
    this.sql.exec(
      "UPDATE shares SET status = 'expired', ended_at = ? WHERE status = 'pending' AND expires_at <= ?",
      now,
      now
    );
  }

  /**
   * Step one of publishing: an unpredictable link that exposes nothing yet.
   * If the target is already public, the existing link is returned to copy again.
   */
  beginShare(input: { guestId: string; kind: ShareKind; id: unknown }): Result<ShareAttempt> {
    return attempt(() => {
      const targetId = this.shareTarget(input.kind, input.id, input.guestId);
      const now = Date.now();
      this.expirePending(now);
      const active = this.activeShare(input.kind, targetId);
      if (active && !active.open) {
        return {
          token: active.token,
          path: sharePath(input.kind, targetId, active.token),
          active: true,
          expiresAt: null,
        };
      }
      const token = shareToken();
      this.sql.exec(
        "INSERT INTO shares (token, kind, target_id, created_by, status, created_at, expires_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)",
        token,
        input.kind,
        targetId,
        input.guestId,
        now,
        now + SHARE_PENDING_MS
      );
      return { token, path: sharePath(input.kind, targetId, token), active: false, expiresAt: now + SHARE_PENDING_MS };
    });
  }

  /**
   * Step two: the copy or native share completed, so the link becomes public.
   * Only the newest unexpired attempt can win; a late or stale completion
   * cannot replace or cancel a newer one.
   */
  confirmShare(input: { guestId: string; kind: ShareKind; id: unknown; token: unknown }): Result<ShareAttempt> {
    return attempt(() => {
      if (typeof input.token !== 'string' || !input.token.trim()) {
        throw new Reject(400, 'bad_request', 'Expected token');
      }
      const targetId = this.shareTarget(input.kind, input.id, input.guestId);
      const now = Date.now();
      this.expirePending(now);
      const row =
        typeof input.token === 'string'
          ? this.one<ShareRow>('SELECT * FROM shares WHERE token = ?', input.token)
          : null;
      if (!row || row.kind !== input.kind || row.target_id !== targetId || row.created_by !== input.guestId) {
        throw new Reject(404, 'share_not_found', 'Share link not found');
      }
      if (row.status === 'active') {
        return { token: row.token, path: sharePath(input.kind, targetId, row.token), active: true, expiresAt: null };
      }
      if (row.status !== 'pending') throw new Reject(409, 'share_inactive', 'Link expired. Share again');
      // SQLite serializes inserts in this object. Wall-clock milliseconds can tie.
      const newer = this.one(
        `SELECT 1 FROM shares WHERE kind = ? AND target_id = ? AND open = 0
         AND status IN ('pending', 'active') AND rowid > (SELECT rowid FROM shares WHERE token = ?)`,
        input.kind,
        targetId,
        row.token
      );
      if (newer) {
        this.sql.exec("UPDATE shares SET status = 'cancelled', ended_at = ? WHERE token = ?", now, row.token);
        throw new Reject(409, 'share_stale', 'Link expired. Share again');
      }
      this.ctx.storage.transactionSync(() => {
        this.sql.exec(
          "UPDATE shares SET status = 'cancelled', ended_at = ? WHERE kind = ? AND target_id = ? AND status = 'pending' AND token != ?",
          now,
          input.kind,
          targetId,
          row.token
        );
        this.sql.exec(
          "UPDATE shares SET status = 'active', activated_at = ?, expires_at = NULL WHERE token = ?",
          now,
          row.token
        );
      });
      measure('artifact_action', { action: input.kind === 'poem' ? 'share' : 'recap_share' });
      return { token: row.token, path: sharePath(input.kind, targetId, row.token), active: true, expiresAt: null };
    });
  }

  /** Cancellation or clipboard failure: this attempt, and only this attempt, stays inactive. */
  cancelShare(input: { guestId: string; token: unknown }): Result<{ cancelled: boolean }> {
    return attempt(() => {
      if (typeof input.token !== 'string' || !input.token.trim()) {
        throw new Reject(400, 'bad_request', 'Expected token');
      }
      const now = Date.now();
      const row =
        typeof input.token === 'string'
          ? this.one<ShareRow>('SELECT * FROM shares WHERE token = ?', input.token)
          : null;
      if (!row || row.created_by !== input.guestId || row.status !== 'pending') return { cancelled: false };
      this.sql.exec("UPDATE shares SET status = 'cancelled', ended_at = ? WHERE token = ?", now, row.token);
      return { cancelled: true };
    });
  }

  /** Revocation stops future reads. It cannot recall copies already taken. */
  revokeShare(input: { guestId: string; kind: ShareKind; id: unknown }): Result<{ active: false }> {
    return attempt(() => {
      let targetId: string;
      if (input.kind === 'poem') targetId = this.participantPoem(input.id, input.guestId).id;
      else {
        const game =
          typeof input.id === 'string' ? this.one<GameRow>('SELECT * FROM games WHERE id = ?', input.id) : null;
        if (!game || !this.isParticipant(game.id, input.guestId))
          throw new Reject(404, 'recap_not_found', 'Recap not found');
        targetId = game.id;
      }
      const now = Date.now();
      this.sql.exec(
        "UPDATE shares SET status = CASE status WHEN 'active' THEN 'revoked' ELSE 'cancelled' END, ended_at = ? WHERE kind = ? AND target_id = ? AND status IN ('active', 'pending')",
        now,
        input.kind,
        targetId
      );
      measure('artifact_action', { action: input.kind === 'poem' ? 'revoke' : 'recap_revoke' });
      return { active: false as const };
    });
  }

  /** Decide the HTML status without loading lines, bylines or other private data. */
  pageAvailable(input: { kind: ShareKind; id: string; token: string | null; principals: string[] }): boolean {
    const gameId =
      input.kind === 'poem' ? this.one<PoemRow>('SELECT game_id FROM poems WHERE id = ?', input.id)?.game_id : input.id;
    if (gameId === undefined || !this.readable(gameId)) return false;
    const participant = input.principals.some((id) => this.isParticipant(gameId, id));
    return this.canRead(input.kind, input.id, input.token, participant);
  }

  // ───────────────────────── retention ─────────────────────────

  /**
   * Private completed poems are eligible 90 days after completion; a poem that
   * was public or favorited is protected while that lasts and for 30 days
   * after. Deletion runs only when RETENTION_GC_ENABLED is "1"; otherwise the
   * sweep reports what is eligible and deletes nothing.
   */
  sweep(): { eligible: number; deleted: number; dryRun: boolean } {
    const now = Date.now();
    this.expirePending(now);
    this.sql.exec("DELETE FROM shares WHERE status IN ('cancelled', 'expired') AND ended_at < ?", now - DAY_MS);
    // Revoked rows record the actual end of publication, including old recap
    // revocations. Retrying DELETE or cancelling a pending copy grants no extra time.
    const candidates = this.all<{ id: string }>(
      `SELECT p.id FROM poems p
       WHERE p.completed_at <= ?1 AND (p.unprotected_at IS NULL OR p.unprotected_at <= ?2)
         AND NOT EXISTS (SELECT 1 FROM favorites WHERE poem_id = p.id)
         AND NOT EXISTS (
           SELECT 1 FROM shares WHERE kind = 'poem' AND target_id = p.id
             AND (status = 'active' OR (status = 'revoked' AND ended_at > ?2))
         )
         AND NOT EXISTS (
           SELECT 1 FROM shares WHERE kind = 'recap' AND target_id = p.game_id
             AND (status = 'active' OR (status = 'revoked' AND ended_at > ?2))
         )`,
      now - PRIVATE_RETENTION_MS,
      now - PROTECTION_GRACE_MS
    );
    const dryRun = this.env.RETENTION_GC_ENABLED !== '1';
    if (dryRun) return { eligible: candidates.length, deleted: 0, dryRun };
    this.ctx.storage.transactionSync(() => {
      for (const p of candidates) {
        this.sql.exec('DELETE FROM lines WHERE poem_id = ?', p.id);
        this.sql.exec("DELETE FROM shares WHERE kind = 'poem' AND target_id = ?", p.id);
        this.sql.exec('DELETE FROM poems WHERE id = ?', p.id);
      }
      for (const g of this.all<{ id: string }>(
        'SELECT id FROM games WHERE id NOT IN (SELECT DISTINCT game_id FROM poems)'
      )) {
        this.sql.exec('DELETE FROM participants WHERE game_id = ?', g.id);
        this.sql.exec("DELETE FROM shares WHERE kind = 'recap' AND target_id = ?", g.id);
        this.sql.exec('DELETE FROM games WHERE id = ?', g.id);
      }
    });
    return { eligible: candidates.length, deleted: candidates.length, dryRun };
  }

  override async alarm(): Promise<void> {
    // [L1-8.4] A failing alarm is forwarded, then rethrown so the runtime retries it.
    try {
      await this.runAlarm();
    } catch (error) {
      this.ctx.waitUntil(report(this.env, exceptionCapture(error, { route: 'alarm:archive', status: 500 })));
      throw error;
    }
  }

  private async runAlarm(): Promise<void> {
    const report = this.sweep();
    console.log(JSON.stringify({ app: 'linejam', event: 'retention_sweep', ...report }));
    await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
  }

  // ───────────────────────── legacy import ─────────────────────────

  /**
   * Operator import of pre-recompile data (see scripts/import-legacy.mjs).
   * Idempotent: identifiers are preserved and existing rows are never
   * overwritten, so a re-run adds nothing and resets nothing.
   */
  async importLegacy(batch: LegacyBatch): Promise<{ games: number; poems: number; favorites: number; shares: number }> {
    const before = this.counts();
    this.ctx.storage.transactionSync(() => {
      for (const game of batch.games ?? []) this.insertGame(game);
      for (const f of batch.favorites ?? []) {
        this.sql.exec(
          'INSERT OR IGNORE INTO favorites (guest_id, poem_id, created_at) VALUES (?, ?, ?)',
          f.guestId,
          f.poemId,
          f.createdAt
        );
      }
      for (const s of batch.shares ?? []) {
        this.sql.exec(
          "INSERT OR IGNORE INTO shares (token, kind, target_id, created_by, status, open, created_at, activated_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?)",
          s.token ?? `legacy-open:${s.kind}:${s.targetId}`,
          s.kind,
          s.targetId,
          s.createdBy,
          s.token ? 0 : 1,
          s.activatedAt,
          s.activatedAt
        );
      }
    });
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
    const after = this.counts();
    return {
      games: after.games - before.games,
      poems: after.poems - before.poems,
      favorites: after.favorites - before.favorites,
      shares: after.shares - before.shares,
    };
  }

  private counts(): { games: number; poems: number; favorites: number; shares: number } {
    const n = (table: string) => this.one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)!.n;
    return { games: n('games'), poems: n('poems'), favorites: n('favorites'), shares: n('shares') };
  }
}
