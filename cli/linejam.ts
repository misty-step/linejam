#!/usr/bin/env node
// linejam — the command-line face. A thin argv-to-HTTP adapter over the same
// versioned Worker API (`/api/v1/*`) every other client uses.
//
//   Success:   the result as JSON on stdout, exit 0.
//   Rejection: {"error":{code,message,status}} on stderr, nothing on stdout, exit 1.
//   Usage:     the same shape on stderr, exit 2.
//   A minted guest credential is reported on stderr only — never on stdout.
import { EMBLEMS, THEMES, isEmblem, isTheme } from '../shared/rules.ts';
import { Linejam, Rejection, baseUrl, type ShareKind } from './client.ts';

const USAGE = `linejam <group> <action> [args] [flags]

  system health
  system rules
  guest mint
  guest status
  account get [--detail]
  prefs get
  prefs set [--pen-name NAME] [--emblem ID] [--theme THEME] [--muted true|false] [--large-type true|false]
  room create <penName> [--emblem ID]
  room join <code> <penName> [--emblem ID]
  room state <code>
  room leave <code>
  room lobby <code>
  room close <code>
  game start <code>
  game assignment <code>
  game submit-line <code> <poemId> <lineIndex> <text...>
  game reveal <code> <poemId>
  game finish-reading <code> <poemId>
  game end <code>
  poems list
  poems get <poemId> [--share TOKEN]
  recaps list
  recaps get <gameId> [--share TOKEN]
  favorites toggle <poemId> [--on true|false] [--share TOKEN]
  favorites list
  share begin <poem|recap> <id>
  share confirm <poem|recap> <id> <token>
  share cancel <poem|recap> <id> <token>
  share revoke <poem|recap> <id>

Target:   LINEJAM_URL (for example http://127.0.0.1:8787)
Identity: --guest-token TOKEN or LINEJAM_GUEST_TOKEN. \`room create\` and \`room join\`
          mint a guest when none is given and report it on stderr.
Emblems:  ${EMBLEMS.join(', ')}
Themes:   ${THEMES.join(', ')}
`;

class Usage extends Error {}

interface ParsedArgs {
  words: string[];
  token: string | null;
  emblem: string;
  emblemGiven: boolean;
  penName: string | null;
  theme: string | null;
  muted: boolean | null;
  largeType: boolean | null;
  share: string | null;
  on: boolean | null;
  detail: boolean;
}

function parseBool(flag: string, value: string): boolean {
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Usage(`${flag} must be true or false`);
}

function parse(argv: string[]): ParsedArgs {
  const words: string[] = [];
  let token = process.env.LINEJAM_GUEST_TOKEN ?? null;
  let emblem: string = EMBLEMS[0];
  let emblemGiven = false;
  let penName: string | null = null;
  let theme: string | null = null;
  let muted: boolean | null = null;
  let largeType: boolean | null = null;
  let share: string | null = null;
  let on: boolean | null = null;
  let detail = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--detail') {
      detail = true;
      continue;
    }
    if (
      arg === '--guest-token' ||
      arg === '--emblem' ||
      arg === '--pen-name' ||
      arg === '--theme' ||
      arg === '--muted' ||
      arg === '--large-type' ||
      arg === '--share' ||
      arg === '--on'
    ) {
      const value = argv[++i];
      if (value === undefined) throw new Usage(`${arg} needs a value`);
      if (arg === '--guest-token') token = value;
      else if (arg === '--emblem') {
        emblem = value;
        emblemGiven = true;
      } else if (arg === '--pen-name') penName = value;
      else if (arg === '--theme') theme = value;
      else if (arg === '--muted') muted = parseBool(arg, value);
      else if (arg === '--large-type') largeType = parseBool(arg, value);
      else if (arg === '--share') share = value;
      else if (arg === '--on') on = parseBool(arg, value);
    } else {
      words.push(arg);
    }
  }
  if (!isEmblem(emblem)) throw new Usage(`Unknown emblem "${emblem}". Emblems: ${EMBLEMS.join(', ')}`);
  if (theme !== null && !isTheme(theme)) throw new Usage(`Unknown theme "${theme}". Themes: ${THEMES.join(', ')}`);
  return { words, token, emblem, emblemGiven, penName, theme, muted, largeType, share, on, detail };
}

function shareKind(raw: string | undefined): ShareKind {
  if (raw === 'poem' || raw === 'recap') return raw;
  throw new Usage('Share kind must be "poem" or "recap"');
}

async function run(argv: string[]): Promise<unknown> {
  const parsed = parse(argv);
  const { words, token, emblem } = parsed;
  const [group, action, ...rest] = words;
  const need = (count: number, shape: string) => {
    if (rest.length < count) throw new Usage(`usage: linejam ${shape}`);
  };
  let client = new Linejam(baseUrl(), token);
  const identified = () => {
    if (!token) throw new Usage(`${group} ${action} needs --guest-token or LINEJAM_GUEST_TOKEN`);
  };
  const mintIfNeeded = async () => {
    if (token) return;
    const minted = await client.mintGuest();
    // Keep credentials off stdout. Game results may still contain private verse.
    process.stderr.write(JSON.stringify({ minted }) + '\n');
    client = client.as(minted.guestToken);
  };

  switch (`${group} ${action}`) {
    case 'system health':
      return client.health();
    case 'system rules':
      return client.rules();
    case 'guest mint': {
      const minted = await client.mintGuest();
      process.stderr.write(JSON.stringify({ minted }) + '\n');
      return { guestId: minted.guestId };
    }
    case 'guest status':
      return client.guestStatus();
    case 'account get':
      return client.account(parsed.detail);
    case 'prefs get':
      identified();
      return client.getPreferences();
    case 'prefs set': {
      identified();
      const patch: Record<string, unknown> = {};
      if (parsed.penName !== null) patch.penName = parsed.penName;
      if (parsed.emblemGiven) patch.emblem = emblem;
      if (parsed.theme !== null) patch.theme = parsed.theme;
      if (parsed.muted !== null) patch.muted = parsed.muted;
      if (parsed.largeType !== null) patch.largeType = parsed.largeType;
      if (Object.keys(patch).length === 0) {
        throw new Usage('prefs set needs at least one of --pen-name, --emblem, --theme, --muted, --large-type');
      }
      return client.setPreferences(patch);
    }
    case 'room create':
      need(1, 'room create <penName>');
      await mintIfNeeded();
      return client.createRoom(rest.join(' '), emblem);
    case 'room join':
      need(2, 'room join <code> <penName>');
      await mintIfNeeded();
      return client.joinRoom(rest[0]!, rest.slice(1).join(' '), emblem);
    case 'room state':
      need(1, 'room state <code>');
      identified();
      return client.roomState(rest[0]!);
    case 'room leave':
      need(1, 'room leave <code>');
      identified();
      return client.leaveRoom(rest[0]!);
    case 'room lobby':
      need(1, 'room lobby <code>');
      identified();
      return client.toLobby(rest[0]!);
    case 'room close':
      need(1, 'room close <code>');
      identified();
      return client.closeRoom(rest[0]!);
    case 'game start':
      need(1, 'game start <code>');
      identified();
      return client.startGame(rest[0]!);
    case 'game assignment':
      need(1, 'game assignment <code>');
      identified();
      return client.assignment(rest[0]!);
    case 'game submit-line': {
      need(4, 'game submit-line <code> <poemId> <lineIndex> <text...>');
      identified();
      const lineIndex = Number(rest[2]);
      if (!Number.isInteger(lineIndex)) throw new Usage('lineIndex must be an integer');
      return client.submitLine(rest[0]!, rest[1]!, lineIndex, rest.slice(3).join(' '));
    }
    case 'game reveal':
      need(2, 'game reveal <code> <poemId>');
      identified();
      return client.revealPoem(rest[0]!, rest[1]!);
    case 'game finish-reading':
      need(2, 'game finish-reading <code> <poemId>');
      identified();
      return client.finishReading(rest[0]!, rest[1]!);
    case 'game end':
      need(1, 'game end <code>');
      identified();
      return client.endGame(rest[0]!);
    case 'poems list':
      identified();
      return client.listPoems();
    case 'poems get':
      need(1, 'poems get <poemId>');
      if (!parsed.share) identified();
      return client.getPoem(rest[0]!, parsed.share ?? undefined);
    case 'recaps list':
      identified();
      return client.listRecaps();
    case 'recaps get':
      need(1, 'recaps get <gameId>');
      if (!parsed.share) identified();
      return client.getRecap(rest[0]!, parsed.share ?? undefined);
    case 'favorites toggle':
      need(1, 'favorites toggle <poemId>');
      identified();
      return client.toggleFavorite(rest[0]!, {
        ...(parsed.on !== null ? { on: parsed.on } : {}),
        ...(parsed.share !== null ? { share: parsed.share } : {}),
      });
    case 'favorites list':
      identified();
      return client.listFavorites();
    case 'share begin':
      need(2, 'share begin <poem|recap> <id>');
      identified();
      return client.beginShare(shareKind(rest[0]), rest[1]!);
    case 'share confirm':
      need(3, 'share confirm <poem|recap> <id> <token>');
      identified();
      return client.confirmShare(shareKind(rest[0]), rest[1]!, rest[2]!);
    case 'share cancel':
      need(3, 'share cancel <poem|recap> <id> <token>');
      identified();
      return client.cancelShare(shareKind(rest[0]), rest[1]!, rest[2]!);
    case 'share revoke':
      need(2, 'share revoke <poem|recap> <id>');
      identified();
      return client.revokeShare(shareKind(rest[0]), rest[1]!);
    default:
      throw new Usage(`Unknown command "${words.join(' ')}"`);
  }
}

const argv = process.argv.slice(2);
if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
  process.stdout.write(USAGE);
  process.exit(0);
}

try {
  const result = await run(argv);
  process.stdout.write(JSON.stringify(result) + '\n');
} catch (error) {
  if (error instanceof Usage) {
    process.stderr.write(JSON.stringify({ error: { code: 'usage', message: error.message, status: 0 } }) + '\n');
    process.exit(2);
  }
  if (error instanceof Rejection) {
    process.stderr.write(
      JSON.stringify({ error: { code: error.code, message: error.message, status: error.status } }) + '\n'
    );
    process.exit(1);
  }
  process.stderr.write(
    JSON.stringify({ error: { code: 'internal', message: (error as Error)?.message ?? String(error), status: 0 } }) +
      '\n'
  );
  process.exit(1);
}
