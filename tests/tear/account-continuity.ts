import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { checkProperty, gen } from '@anomaly/tear/pbt';
import {
  CONTINUITY_SCHEMA,
  applyGuestLink,
  applyGuestUnlink,
  archiveStats,
  expandFavoriteSeats,
  resolveArchiveOwner,
  type SqlExec,
} from '../../src/archive-continuity.ts';

const DEVICES = ['g0', 'g1', 'g2'] as const;
const ACCOUNTS = ['account:ana', 'account:ben'] as const;
type Device = (typeof DEVICES)[number];
type Account = (typeof ACCOUNTS)[number];

type Step =
  | { kind: 'play'; a: Device; b: Device }
  | { kind: 'signIn'; device: Device; account: Account }
  | { kind: 'signOut'; device: Device }
  | { kind: 'favorite'; device: Device; poemIdx: number; on: boolean }
  | { kind: 'share'; device: Device; poemIdx: number };

const ARCHIVE_TABLES = `
CREATE TABLE participants (game_id TEXT NOT NULL, guest_id TEXT NOT NULL, PRIMARY KEY (game_id, guest_id));
CREATE TABLE favorites (guest_id TEXT NOT NULL, poem_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY (guest_id, poem_id));
CREATE TABLE poems (id TEXT PRIMARY KEY, game_id TEXT NOT NULL);
CREATE VIEW readable_games AS SELECT DISTINCT game_id AS id FROM poems;
CREATE TABLE shares (token TEXT PRIMARY KEY, kind TEXT NOT NULL, target_id TEXT NOT NULL, created_by TEXT NOT NULL, status TEXT NOT NULL);
`;

function openDb(): { db: DatabaseSync; sql: SqlExec } {
  const db = new DatabaseSync(':memory:');
  db.exec(ARCHIVE_TABLES + CONTINUITY_SCHEMA);
  const sql: SqlExec = {
    exec(query: string, ...bindings: unknown[]) {
      const stmt = db.prepare(query);
      const args = bindings as SQLInputValue[];
      if (/^\s*SELECT\b/i.test(query)) {
        const rows = stmt.all(...args) as Record<string, unknown>[];
        return { toArray: () => rows };
      }
      stmt.run(...args);
      return { toArray: () => [] };
    },
  };
  return { db, sql };
}

const deviceGen = gen.constantFrom(...DEVICES);
const accountGen = gen.constantFrom(...ACCOUNTS);

const stepGen = gen.oneOf(
  gen.record({ kind: gen.constant('play' as const), a: deviceGen, b: deviceGen }),
  gen.record({ kind: gen.constant('signIn' as const), device: deviceGen, account: accountGen }),
  gen.record({ kind: gen.constant('signOut' as const), device: deviceGen }),
  gen.record({
    kind: gen.constant('favorite' as const),
    device: deviceGen,
    poemIdx: gen.int({ min: 0, max: 5 }),
    on: gen.constantFrom(true, false),
  }),
  gen.record({
    kind: gen.constant('share' as const),
    device: deviceGen,
    poemIdx: gen.int({ min: 0, max: 5 }),
  })
);

const historyGen = gen.array(stepGen, { minLength: 2, maxLength: 24 });

export async function runAccountContinuityTear(options: { seed?: number; maxRuns?: number; replay?: string } = {}) {
  const seed = options.seed ?? 41927;
  const maxRuns = options.maxRuns ?? 300;
  return checkProperty(
    {
      name: 'account-continuity',
      seed,
      maxRuns,
      replay: options.replay,
    },
    historyGen,
    (steps) => {
      const { db, sql } = openDb();
      try {
        // Reference model: exact source-of-truth expectations for every device and account.
        const signedIn = new Map<Device, Account | null>(DEVICES.map((d) => [d, null]));
        const gamesByPrincipal = new Map<string, Set<string>>();
        const favsByPoem = new Map<string, Set<string>>();
        const shareOwner = new Map<string, string>();
        const poems: { id: string; gameId: string }[] = [];
        let tick = 1_000;

        const addGame = (principal: string, gameId: string) => {
          let set = gamesByPrincipal.get(principal);
          if (!set) gamesByPrincipal.set(principal, (set = new Set()));
          set.add(gameId);
        };
        const activePrincipal = (d: Device): string => signedIn.get(d) ?? d;
        const dbGames = (principal: string) =>
          (
            sql.exec('SELECT game_id FROM participants WHERE guest_id = ? ORDER BY game_id', principal).toArray() as {
              game_id: string;
            }[]
          ).map((r) => r.game_id);
        const dbFavOwners = (poemId: string) =>
          (
            sql.exec('SELECT guest_id FROM favorites WHERE poem_id = ? ORDER BY guest_id', poemId).toArray() as {
              guest_id: string;
            }[]
          ).map((r) => r.guest_id);

        for (const step of steps) {
          tick++;
          if (step.kind === 'play') {
            if (step.a === step.b) continue;
            const gameId = `g_${tick}`;
            const poemId = `p_${tick}`;
            poems.push({ id: poemId, gameId });
            sql.exec('INSERT INTO poems (id, game_id) VALUES (?, ?)', poemId, gameId);
            favsByPoem.set(poemId, new Set());
            for (const d of [step.a, step.b]) {
              const owner = resolveArchiveOwner(sql, d);
              sql.exec('INSERT OR IGNORE INTO participants (game_id, guest_id) VALUES (?, ?)', gameId, owner);
              addGame(activePrincipal(d), gameId);
            }
          } else if (step.kind === 'signIn') {
            const prev = signedIn.get(step.device);
            if (prev && prev !== step.account) {
              // Switching accounts signs out the old session first.
              applyGuestUnlink(sql, step.device, prev);
            }
            applyGuestLink(sql, step.device, step.account, tick);
            signedIn.set(step.device, step.account);

            // Model: migrate any unlinked guest games/favorites/shares to this account.
            const guestGames = gamesByPrincipal.get(step.device);
            if (guestGames) {
              for (const g of guestGames) addGame(step.account, g);
              guestGames.clear();
            }
            for (const set of favsByPoem.values()) {
              if (set.delete(step.device)) set.add(step.account);
            }
            for (const [tok, owner] of shareOwner.entries()) {
              if (owner === step.device) shareOwner.set(tok, step.account);
            }
          } else if (step.kind === 'signOut') {
            const prev = signedIn.get(step.device);
            if (prev) {
              applyGuestUnlink(sql, step.device, prev);
              signedIn.set(step.device, null);
            }
          } else if (step.kind === 'favorite') {
            if (!poems.length) continue;
            const poem = poems[step.poemIdx % poems.length]!;
            const principal = activePrincipal(step.device);
            const allowed = gamesByPrincipal.get(principal)?.has(poem.gameId) ?? false;
            if (!allowed && step.on) continue;
            if (step.on) {
              sql.exec(
                'INSERT OR IGNORE INTO favorites (guest_id, poem_id, created_at) VALUES (?, ?, ?)',
                principal,
                poem.id,
                tick
              );
              favsByPoem.get(poem.id)!.add(principal);
            } else {
              sql.exec('DELETE FROM favorites WHERE guest_id = ? AND poem_id = ?', principal, poem.id);
              favsByPoem.get(poem.id)!.delete(principal);
            }
          } else if (step.kind === 'share') {
            if (!poems.length) continue;
            const poem = poems[step.poemIdx % poems.length]!;
            const principal = activePrincipal(step.device);
            if (!(gamesByPrincipal.get(principal)?.has(poem.gameId) ?? false)) continue;
            const tok = `tok_${tick}`;
            sql.exec(
              "INSERT INTO shares (token, kind, target_id, created_by, status) VALUES (?, 'poem', ?, ?, 'pending')",
              tok,
              poem.id,
              principal
            );
            shareOwner.set(tok, principal);
          }

          // ── Assert ALL protocol invariants after EVERY step ──
          // 1. Every device sees exact games for its current principal (zero leak on sign-out or account switch).
          for (const d of DEVICES) {
            const principal = activePrincipal(d);
            const expected = [...(gamesByPrincipal.get(principal) ?? [])].sort();
            assert.deepEqual(dbGames(principal), expected, `Games mismatch for device ${d} (principal ${principal})`);
            // When signed out, device guestId MUST NOT resolve to any account!
            if (signedIn.get(d) === null) {
              assert.equal(resolveArchiveOwner(sql, d), d, `Signed-out device ${d} still resolves to an account`);
            } else {
              assert.equal(resolveArchiveOwner(sql, d), signedIn.get(d));
            }
          }

          // 2. Every account sees exact unified games across all its devices.
          for (const acct of ACCOUNTS) {
            const expected = [...(gamesByPrincipal.get(acct) ?? [])].sort();
            assert.deepEqual(dbGames(acct), expected, `Account ${acct} archive mismatch`);
          }

          // 3. Hearts: exact distinct owners, zero duplicate hearts, accurate RoomDO seat expansion.
          for (const poem of poems) {
            const expectedOwners = [...favsByPoem.get(poem.id)!].sort();
            const actualOwners = dbFavOwners(poem.id);
            assert.deepEqual(actualOwners, expectedOwners, `Favorites mismatch for ${poem.id}`);
            const seats = expandFavoriteSeats(sql, poem.id).sort();
            const expectedSeats = new Set<string>();
            for (const owner of expectedOwners) {
              if (owner.startsWith('account:')) {
                for (const d of DEVICES) {
                  if (signedIn.get(d) === owner) expectedSeats.add(d);
                }
              } else {
                expectedSeats.add(owner);
              }
            }
            assert.deepEqual(seats, [...expectedSeats].sort(), `Room seat heart expansion mismatch for ${poem.id}`);
          }

          // 4. Tallies count each game, poem and heart exactly once, and never another principal's.
          for (const principal of [...DEVICES, ...ACCOUNTS]) {
            const games = gamesByPrincipal.get(principal)?.size ?? 0;
            const hearted = [...favsByPoem.values()].filter((owners) => owners.has(principal)).length;
            assert.deepEqual(
              { ...archiveStats(sql, principal) },
              { games, poems: games, hearted },
              `Tally mismatch for ${principal}`
            );
          }

          // 5. Pending share ownership transfers cleanly with guest link.
          for (const [tok, expectedOwner] of shareOwner.entries()) {
            const row = sql.exec('SELECT created_by FROM shares WHERE token = ?', tok).toArray()[0] as {
              created_by: string;
            };
            assert.equal(row.created_by, expectedOwner, `Share ${tok} owner mismatch`);
          }
        }
      } finally {
        db.close();
      }
    }
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i === -1 ? undefined : args[i + 1];
  };
  const replay = flag('--replay');
  const seed = flag('--seed') ? Number(flag('--seed')) : undefined;
  const maxRuns = flag('--runs') ? Number(flag('--runs')) : undefined;
  const stringify = (value: unknown) => JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
  try {
    const report = await runAccountContinuityTear({ seed, maxRuns, replay });
    console.log(stringify({ model: 'account-continuity', ...report }));
  } catch (err) {
    const error = err as Error & Record<string, unknown>;
    console.log(
      stringify({
        model: 'account-continuity',
        status: 'fail',
        name: error.name,
        message: error.message,
        ...Object.fromEntries(Object.entries(error)),
      })
    );
    process.exit(1);
  }
}
