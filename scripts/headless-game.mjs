#!/usr/bin/env node
// Zero-dependency headless Linejam driver & smoke verifier.
// Plays a complete multi-player game end-to-end purely over the versioned
// `/api/v1/*` HTTP JSON API (zero browser DOM), checking every state
// transition, privacy boundary, preference, recap, favorite, and share link.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const USAGE = `Usage: node scripts/headless-game.mjs [--url http://127.0.0.1:8787] [--players 3] [--quiet]

Drives a complete multi-player Linejam game end-to-end purely via /api/v1/* HTTP JSON.
Exits 0 with a JSON summary on stdout (never prints guest tokens).
`;

async function requestJson(
  baseUrl,
  method,
  path,
  { token = null, body = undefined, accept = 'application/json' } = {}
) {
  const headers = { accept };
  if (token) headers.authorization = `Bearer ${token}`;
  const hasBody = body !== undefined;
  if (hasBody) headers['content-type'] = 'application/json';
  const response = await fetch(baseUrl + path, {
    method,
    headers,
    body: hasBody ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json = null;
  if (text && (response.headers.get('content-type') ?? '').includes('application/json')) {
    json = JSON.parse(text);
  }
  return { status: response.status, headers: response.headers, text, json };
}

function makeLine(tag, wordCount) {
  return Array.from({ length: wordCount }, (_, i) => `${tag}w${i + 1}`).join(' ');
}

export async function runHeadlessGame({
  url = process.env.LINEJAM_URL ?? 'http://127.0.0.1:8787',
  players: playerCount = 3,
  quiet = false,
} = {}) {
  const baseUrl = url.replace(/\/+$/, '');
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 8) {
    throw new Error(`players must be an integer between 2 and 8 (got ${playerCount})`);
  }
  const log = (msg) => {
    if (!quiet) process.stderr.write(`[headless] ${msg}\n`);
  };

  // ── 1. Discovery: /openapi.json, /llms.txt, /api/v1/health, /api/v1/rules ──
  log(`Checking discovery & health at ${baseUrl}`);
  const openapi = await requestJson(baseUrl, 'GET', '/openapi.json');
  assert.equal(openapi.status, 200, 'GET /openapi.json must succeed');
  assert.equal(openapi.json?.openapi, '3.1.0', 'OpenAPI version must be 3.1.0');
  assert.ok(openapi.json?.paths?.['/api/v1/rooms'], 'OpenAPI must document /api/v1/rooms');
  assert.ok(
    openapi.json?.paths?.['/api/auth/passkey/generate-register-options'],
    'OpenAPI must document passkey registration options'
  );
  assert.ok(
    openapi.json?.paths?.['/api/auth/passkey/verify-registration'],
    'OpenAPI must document passkey registration verification'
  );

  const llms = await requestJson(baseUrl, 'GET', '/llms.txt', { accept: 'text/plain' });
  assert.equal(llms.status, 200, 'GET /llms.txt must succeed');
  assert.ok(llms.text.includes('/openapi.json'), '/llms.txt must reference /openapi.json');
  assert.ok(llms.text.includes('/api/v1/'), '/llms.txt must document /api/v1/ endpoints');

  const health = await requestJson(baseUrl, 'GET', '/api/v1/health');
  assert.equal(health.status, 200, 'GET /api/v1/health must succeed');
  assert.equal(health.headers.get('x-linejam-api-version'), '1', 'v1 responses must set X-Linejam-API-Version: 1');
  assert.equal(health.json?.status, 'ok');

  const rulesRes = await requestJson(baseUrl, 'GET', '/api/v1/rules');
  assert.equal(rulesRes.status, 200, 'GET /api/v1/rules must succeed');
  const rules = rulesRes.json;
  assert.equal(rules.apiVersion, 1);
  assert.equal(rules.rounds, rules.roundWords.length);
  assert.ok(rules.emblems.length >= playerCount);

  // ── 2. Mint guests & exercise preferences/account endpoints ──
  log(`Minting ${playerCount} guests and verifying preferences`);
  const players = [];
  for (let i = 0; i < playerCount; i++) {
    const minted = await requestJson(baseUrl, 'POST', '/api/v1/guest', { body: { fresh: true } });
    assert.equal(minted.status, 201, `Guest ${i + 1} mint failed`);
    const { guestId, token } = minted.json;
    const status = await requestJson(baseUrl, 'GET', '/api/v1/guest', { token });
    assert.equal(status.status, 200);
    assert.deepEqual(status.json, { status: 'ready', guestId });

    const penName = `Poet${i + 1}`;
    const emblem = rules.emblems[i % rules.emblems.length].id;
    const theme = rules.themes[i % rules.themes.length];

    const savedPrefs = await requestJson(baseUrl, 'PUT', '/api/v1/preferences', {
      token,
      body: { penName, emblem, theme, muted: i % 2 === 1, largeType: i === 0 },
    });
    assert.equal(savedPrefs.status, 200);
    assert.equal(savedPrefs.json.penName, penName);
    assert.equal(savedPrefs.json.emblem, emblem);
    assert.equal(savedPrefs.json.theme, theme);

    const loadedPrefs = await requestJson(baseUrl, 'GET', '/api/v1/preferences', { token });
    assert.equal(loadedPrefs.status, 200);
    assert.deepEqual(loadedPrefs.json, savedPrefs.json);

    players.push({ index: i, penName, emblem, guestId, token });
  }

  // Strict validation check on preferences
  const badPref = await requestJson(baseUrl, 'PUT', '/api/v1/preferences', {
    token: players[0].token,
    body: { theme: 'neon' },
  });
  assert.equal(badPref.status, 422);
  assert.equal(badPref.json?.error?.code, 'invalid_theme');

  const initialAccount = await requestJson(baseUrl, 'GET', '/api/v1/account?detail=1', { token: players[0].token });
  assert.equal(initialAccount.status, 200);
  assert.deepEqual(initialAccount.json.stats, { games: 0, poems: 0, hearted: 0 });

  // ── 3. Create room, join players, check polling ──
  const host = players[0];
  const created = await requestJson(baseUrl, 'POST', '/api/v1/rooms', {
    token: host.token,
    body: { penName: host.penName, emblem: host.emblem },
  });
  assert.equal(created.status, 201, 'Create room failed');
  const code = created.json.code;
  assert.equal(created.json.phase, 'lobby');
  assert.equal(created.json.startBlocker, 'need_players');
  log(`Created room ${code}`);

  for (const player of players.slice(1)) {
    const joined = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/join`, {
      token: player.token,
      body: { penName: player.penName, emblem: player.emblem },
    });
    assert.equal(joined.status, 200, `${player.penName} join failed`);
    assert.equal(joined.json.startBlocker, 'not_host');
  }

  const lobbyView = await requestJson(baseUrl, 'GET', `/api/v1/rooms/${code}`, { token: host.token });
  assert.equal(lobbyView.status, 200);
  assert.equal(lobbyView.json.members.length, playerCount);
  assert.equal(lobbyView.json.startBlocker, null);

  // Versioned polling (204 when unchanged) + strict validation on ?v=
  const unchanged = await requestJson(baseUrl, 'GET', `/api/v1/rooms/${code}?v=${lobbyView.json.version}`, {
    token: host.token,
  });
  assert.equal(unchanged.status, 204, 'Unchanged ?v= poll must return 204');
  const badPoll = await requestJson(baseUrl, 'GET', `/api/v1/rooms/${code}?v=nope`, { token: host.token });
  assert.equal(badPoll.status, 400);
  assert.equal(badPoll.json?.error?.code, 'bad_request');

  // ── 4. Start game & play all 9 rounds ──
  const started = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/start`, { token: host.token });
  assert.equal(started.status, 200, 'Start game failed');
  assert.equal(started.json.phase, 'writing');
  assert.equal(started.json.game.round, 0);
  const gameId = started.json.game.id;
  log(`Started game ${gameId} (${rules.rounds} rounds)`);

  for (let round = 0; round < rules.rounds; round++) {
    const targetWords = rules.roundWords[round];
    for (const player of players) {
      const assignRes = await requestJson(baseUrl, 'GET', `/api/v1/rooms/${code}/assignment`, { token: player.token });
      assert.equal(assignRes.status, 200);
      const { phase, assignment } = assignRes.json;
      assert.equal(phase, 'writing');
      assert.ok(assignment, `${player.penName} missing assignment on round ${round}`);
      assert.equal(assignment.lineIndex, round);
      assert.equal(assignment.words, targetWords);
      if (round === 0) assert.equal(assignment.previous, null);
      else assert.equal(typeof assignment.previous, 'string');

      if (round === 0 && player.index === 0) {
        const wrong = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/lines`, {
          token: player.token,
          body: { poemId: assignment.poemId, lineIndex: round, text: 'two words' },
        });
        assert.equal(wrong.status, 422);
        assert.equal(wrong.json?.error?.code, 'wrong_word_count');
      }

      const text = makeLine(`p${player.index + 1}r${round + 1}`, targetWords);
      const submit = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/lines`, {
        token: player.token,
        body: { poemId: assignment.poemId, lineIndex: round, text },
      });
      assert.equal(submit.status, 200, `Line submit failed for ${player.penName} round ${round}`);
      assert.deepEqual(submit.json, { poemId: assignment.poemId, lineIndex: round, text, created: true });

      if (round === 0 && player.index === 0) {
        const retry = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/lines`, {
          token: player.token,
          body: { poemId: assignment.poemId, lineIndex: round, text: 'different' },
        });
        assert.equal(retry.status, 200);
        assert.deepEqual(retry.json, { poemId: assignment.poemId, lineIndex: round, text, created: false });
      }
    }
  }

  // ── 5. Reading circle: reveal & finish-reading every poem ──
  let roomView = (await requestJson(baseUrl, 'GET', `/api/v1/rooms/${code}`, { token: host.token })).json;
  assert.equal(roomView.phase, 'reading', 'Room must enter reading phase after round 9');
  log(`Entered reading circle (${playerCount} poems)`);

  for (let turn = 0; turn < playerCount; turn++) {
    const views = await Promise.all(
      players.map(async (p) => ({
        player: p,
        view: (await requestJson(baseUrl, 'GET', `/api/v1/rooms/${code}`, { token: p.token })).json,
      }))
    );
    const readerEntry = views.find((v) => v.view.game.circle.canReveal);
    assert.ok(readerEntry, `No player has canReveal on reading turn ${turn}`);
    const listenerEntry = views.find((v) => v.player.guestId !== readerEntry.player.guestId);
    const poemId = readerEntry.view.game.circle.nextPoemId;
    assert.ok(poemId, `Missing nextPoemId on turn ${turn}`);

    const revealed = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/reveal`, {
      token: readerEntry.player.token,
      body: { poemId },
    });
    assert.equal(revealed.status, 200);
    const activePoem = revealed.json.game.circle.poems.find((p) => p.id === poemId);
    assert.equal(activePoem.state, 'reading');
    assert.equal(activePoem.lines.length, rules.rounds);

    // Privacy: listener cannot see lines while reader is reading and cannot finish the turn
    const listenerState = (
      await requestJson(baseUrl, 'GET', `/api/v1/rooms/${code}`, { token: listenerEntry.player.token })
    ).json;
    assert.ok(listenerState.game.circle.poems.every((p) => p.lines === null));
    const stealFinish = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/finish-reading`, {
      token: listenerEntry.player.token,
      body: { poemId },
    });
    assert.equal(stealFinish.status, 403);
    assert.equal(stealFinish.json?.error?.code, 'not_reader');

    const finished = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/finish-reading`, {
      token: readerEntry.player.token,
      body: { poemId },
    });
    assert.equal(finished.status, 200);
    roomView = finished.json;
  }

  assert.equal(roomView.phase, 'complete', 'Room must enter complete phase after final reading');
  log(`Game ${gameId} completed and archived`);

  // ── 6. Recap, poems, favorites, and two-step share links ──
  const recapsList = await requestJson(baseUrl, 'GET', '/api/v1/recaps', { token: host.token });
  assert.equal(recapsList.status, 200);
  assert.ok(recapsList.json.some((r) => r.gameId === gameId && r.poemCount === playerCount));

  const recap = await requestJson(baseUrl, 'GET', `/api/v1/recaps/${gameId}`, { token: host.token });
  assert.equal(recap.status, 200);
  assert.equal(recap.json.gameId, gameId);
  assert.equal(recap.json.poems.length, playerCount);
  for (const poem of recap.json.poems) {
    assert.equal(poem.lines.length, rules.rounds);
    assert.deepEqual(
      poem.lines.map((l) => l.text.split(' ').length),
      rules.roundWords
    );
  }

  const poemsList = await requestJson(baseUrl, 'GET', '/api/v1/poems', { token: host.token });
  assert.equal(poemsList.status, 200);
  assert.equal(poemsList.json.length, playerCount);
  const firstPoemId = recap.json.poems[0].id;

  const poemView = await requestJson(baseUrl, 'GET', `/api/v1/poems/${firstPoemId}`, { token: host.token });
  assert.equal(poemView.status, 200);
  assert.equal(poemView.json.participant, true);
  assert.equal(poemView.json.lines.length, rules.rounds);

  // Outsider blocked before sharing
  assert.equal((await requestJson(baseUrl, 'GET', `/api/v1/poems/${firstPoemId}`)).status, 404);
  assert.equal((await requestJson(baseUrl, 'GET', `/api/v1/recaps/${gameId}`)).status, 404);

  // Heart / favorite poem
  const favOn = await requestJson(baseUrl, 'POST', `/api/v1/poems/${firstPoemId}/favorite`, {
    token: host.token,
    body: { on: true },
  });
  assert.equal(favOn.status, 200);
  assert.deepEqual(favOn.json, { poemId: firstPoemId, favorited: true, hearts: 1 });

  const favorites = await requestJson(baseUrl, 'GET', '/api/v1/favorites', { token: host.token });
  assert.equal(favorites.status, 200);
  assert.equal(favorites.json.length, 1);
  assert.equal(favorites.json[0].id, firstPoemId);

  const afterAccount = await requestJson(baseUrl, 'GET', '/api/v1/account?detail=1', { token: host.token });
  assert.equal(afterAccount.status, 200);
  assert.deepEqual(afterAccount.json.stats, { games: 1, poems: playerCount, hearted: 1 });

  // Two-step poem share -> public read -> revoke
  const poemShareBegin = await requestJson(baseUrl, 'POST', `/api/v1/poems/${firstPoemId}/share`, {
    token: host.token,
  });
  assert.equal(poemShareBegin.status, 201);
  assert.equal(poemShareBegin.json.active, false);
  assert.equal(
    (await requestJson(baseUrl, 'GET', `/api/v1/poems/${firstPoemId}?share=${poemShareBegin.json.token}`)).status,
    404,
    'Unconfirmed share link must stay private'
  );
  const poemShareConfirm = await requestJson(baseUrl, 'POST', `/api/v1/poems/${firstPoemId}/share/confirm`, {
    token: host.token,
    body: { token: poemShareBegin.json.token },
  });
  assert.equal(poemShareConfirm.status, 200);
  assert.equal(poemShareConfirm.json.active, true);

  const publicPoem = await requestJson(
    baseUrl,
    'GET',
    `/api/v1/poems/${firstPoemId}?share=${poemShareConfirm.json.token}`
  );
  assert.equal(publicPoem.status, 200);
  assert.equal(publicPoem.json.participant, false);
  assert.equal(publicPoem.json.lines.length, rules.rounds);

  const poemShareRevoke = await requestJson(baseUrl, 'DELETE', `/api/v1/poems/${firstPoemId}/share`, {
    token: host.token,
  });
  assert.equal(poemShareRevoke.status, 200);
  assert.deepEqual(poemShareRevoke.json, { active: false });
  assert.equal(
    (await requestJson(baseUrl, 'GET', `/api/v1/poems/${firstPoemId}?share=${poemShareConfirm.json.token}`)).status,
    404,
    'Revoked poem share must return 404'
  );

  // Two-step recap share -> public read -> revoke
  const recapShareBegin = await requestJson(baseUrl, 'POST', `/api/v1/recaps/${gameId}/share`, { token: host.token });
  assert.equal(recapShareBegin.status, 201);
  const recapShareConfirm = await requestJson(baseUrl, 'POST', `/api/v1/recaps/${gameId}/share/confirm`, {
    token: host.token,
    body: { token: recapShareBegin.json.token },
  });
  assert.equal(recapShareConfirm.status, 200);
  const publicRecap = await requestJson(
    baseUrl,
    'GET',
    `/api/v1/recaps/${gameId}?share=${recapShareConfirm.json.token}`
  );
  assert.equal(publicRecap.status, 200);
  assert.equal(publicRecap.json.participant, false);
  assert.equal(publicRecap.json.poems.length, playerCount);

  const recapShareRevoke = await requestJson(baseUrl, 'DELETE', `/api/v1/recaps/${gameId}/share`, {
    token: host.token,
  });
  assert.equal(recapShareRevoke.status, 200);
  assert.equal(
    (await requestJson(baseUrl, 'GET', `/api/v1/recaps/${gameId}?share=${recapShareConfirm.json.token}`)).status,
    404
  );

  // ── 7. Post-game room lifecycle: lobby -> leave -> close ──
  const lobbyAgain = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/lobby`, { token: host.token });
  assert.equal(lobbyAgain.status, 200);
  assert.equal(lobbyAgain.json.phase, 'lobby');
  assert.equal(lobbyAgain.json.game, null);

  const left = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/leave`, { token: players[1].token });
  assert.equal(left.status, 200);
  assert.deepEqual(left.json, { left: true });

  const closed = await requestJson(baseUrl, 'POST', `/api/v1/rooms/${code}/close`, { token: host.token });
  assert.equal(closed.status, 200);
  assert.deepEqual(closed.json, { closed: true });
  log(`Verified lobby, leave, and close on room ${code}`);

  return {
    ok: true,
    apiVersion: 1,
    release: health.json.release,
    version: health.json.version,
    roomCode: code,
    gameId,
    players: playerCount,
    rounds: rules.rounds,
    poems: recap.json.poems.map((p) => ({ id: p.id, ord: p.ord, readerName: p.readerName, lineCount: p.lines.length })),
    verified: [
      'openapi_3_1',
      'llms_txt',
      'rules',
      'guest_identity',
      'preferences',
      'account_stats',
      'room_create_join_poll',
      'nine_round_writing',
      'reading_circle_privacy',
      'recaps_and_poems',
      'favorites',
      'two_step_share_and_revoke',
      'lobby_leave_close',
    ],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    process.stderr.write(USAGE);
    process.exit(0);
  }
  let url = process.env.LINEJAM_URL ?? 'http://127.0.0.1:8787';
  let players = 3;
  let quiet = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--url') url = args[++i];
    else if (args[i] === '--players') players = Number(args[++i]);
    else if (args[i] === '--quiet') quiet = true;
    else {
      process.stderr.write(`Unknown argument: ${args[i]}\n${USAGE}`);
      process.exit(2);
    }
  }
  try {
    const summary = await runHeadlessGame({ url, players, quiet });
    process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(`headless-game failed: ${error?.stack ?? error}\n`);
    process.exit(1);
  }
}
