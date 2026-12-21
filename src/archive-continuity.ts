// Pure SQLite continuity engine for optional player accounts, shared by
// ArchiveDO (workerd) and Tear property-based tests (Node sqlite).
// One owner of guest↔account linking, ownership attribution, deduplicated
// hearts, share ownership transfer, and sign-out isolation.

export interface SqlCursor {
  toArray(): Record<string, unknown>[];
}

export interface SqlExec {
  exec(query: string, ...bindings: unknown[]): SqlCursor;
}

export const CONTINUITY_SCHEMA = `
CREATE TABLE IF NOT EXISTS account_links (
  guest_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  linked_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS account_links_by_account ON account_links (account_id);
`;

/** Resolves a browser guest id to its currently linked account principal, or keeps the guest id. */
export function resolveArchiveOwner(sql: SqlExec, guestId: string): string {
  const row = sql.exec('SELECT account_id FROM account_links WHERE guest_id = ?', guestId).toArray()[0] as
    { account_id: string } | undefined;
  return row?.account_id ?? guestId;
}

/**
 * Links a browser guest id to an account principal and migrates its archived
 * participation, favorites and share ownership atomically with zero duplicate
 * rows or duplicate heart counts.
 */
export function applyGuestLink(
  sql: SqlExec,
  guestId: string,
  accountId: string,
  now: number
): { migratedGames: number; migratedFavorites: number } {
  sql.exec(
    'INSERT OR REPLACE INTO account_links (guest_id, account_id, linked_at) VALUES (?, ?, ?)',
    guestId,
    accountId,
    now
  );
  const games = sql.exec('SELECT game_id FROM participants WHERE guest_id = ?', guestId).toArray() as {
    game_id: string;
  }[];
  for (const row of games) {
    sql.exec('INSERT OR IGNORE INTO participants (game_id, guest_id) VALUES (?, ?)', row.game_id, accountId);
  }
  if (games.length) {
    sql.exec('DELETE FROM participants WHERE guest_id = ?', guestId);
  }
  const favs = sql.exec('SELECT poem_id, created_at FROM favorites WHERE guest_id = ?', guestId).toArray() as {
    poem_id: string;
    created_at: number;
  }[];
  for (const row of favs) {
    sql.exec(
      'INSERT OR IGNORE INTO favorites (guest_id, poem_id, created_at) VALUES (?, ?, ?)',
      accountId,
      row.poem_id,
      row.created_at
    );
  }
  if (favs.length) {
    sql.exec('DELETE FROM favorites WHERE guest_id = ?', guestId);
  }
  sql.exec('UPDATE shares SET created_by = ? WHERE created_by = ?', accountId, guestId);
  return { migratedGames: games.length, migratedFavorites: favs.length };
}

/** Stops future archived games from this browser from attributing to the signed-out account. */
export function applyGuestUnlink(sql: SqlExec, guestId: string, accountId: string): void {
  sql.exec('DELETE FROM account_links WHERE guest_id = ? AND account_id = ?', guestId, accountId);
}

/**
 * What one archive principal has played and kept: finished games, the poems in
 * them, and the poems they hearted. A personal tally, never a ranking.
 */
export function archiveStats(sql: SqlExec, principal: string): { games: number; poems: number; hearted: number } {
  const played = sql
    .exec(
      `SELECT COUNT(DISTINCT p.game_id) AS games, COUNT(*) AS poems
         FROM participants pa
         JOIN poems p ON p.game_id = pa.game_id
         JOIN readable_games g ON g.id = p.game_id
        WHERE pa.guest_id = ?`,
      principal
    )
    .toArray()[0] as { games: number; poems: number };
  const kept = sql
    .exec('SELECT COUNT(*) AS n FROM favorites f JOIN poems p ON p.id = f.poem_id WHERE f.guest_id = ?', principal)
    .toArray()[0] as { n: number };
  return { games: played.games, poems: played.poems, hearted: kept.n };
}

/** Expands account favorite principals to currently linked guest seat ids for RoomDO recap sync. */
export function expandFavoriteSeats(sql: SqlExec, poemId: string): string[] {
  const raw = sql.exec('SELECT guest_id FROM favorites WHERE poem_id = ?', poemId).toArray() as {
    guest_id: string;
  }[];
  const expanded = new Set<string>();
  for (const { guest_id: id } of raw) {
    if (id.startsWith('account:')) {
      const links = sql.exec('SELECT guest_id FROM account_links WHERE account_id = ?', id).toArray() as {
        guest_id: string;
      }[];
      for (const row of links) expanded.add(row.guest_id);
    } else {
      expanded.add(id);
    }
  }
  return [...expanded];
}
