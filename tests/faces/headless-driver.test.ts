import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, inject, it } from 'vitest';
import { cli, root, stderrJson } from './helpers.ts';

const url = inject('linejamUrl');

function runDriver(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, 'scripts/headless-game.mjs'), ...args], {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

describe('Headless end-to-end HTTP smoke driver & CLI lifecycle parity', () => {
  it('plays a complete 3-player game end-to-end purely via /api/v1/* HTTP JSON with zero browser DOM', async () => {
    const res = await runDriver(['--url', url, '--players', '3', '--quiet']);
    expect(res.code, res.stderr).toBe(0);
    const summary = JSON.parse(res.stdout);
    expect(summary).toMatchObject({
      ok: true,
      apiVersion: 1,
      players: 3,
      rounds: 9,
    });
    expect(summary.poems).toHaveLength(3);
    expect(summary.poems.every((p: { lineCount: number }) => p.lineCount === 9)).toBe(true);
    expect(summary.verified).toEqual(
      expect.arrayContaining([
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
      ])
    );
    // Guest tokens must never leak to stdout or stderr.
    expect(res.stdout).not.toMatch(/guestToken|Bearer\s+/);
    expect(res.stderr).not.toMatch(/guestToken|Bearer\s+/);
  });

  it('exposes full system, preferences, account, room lifecycle, recaps, and share commands in the CLI', async () => {
    const health = await cli(url, ['system', 'health']);
    expect(health.code).toBe(0);
    expect(JSON.parse(health.stdout)).toMatchObject({ status: 'ok' });

    const rules = await cli(url, ['system', 'rules']);
    expect(rules.code).toBe(0);
    expect(JSON.parse(rules.stdout)).toMatchObject({ apiVersion: 1, rounds: 9 });

    const hostMint = await cli(url, ['guest', 'mint']);
    const host = stderrJson(hostMint)[0].minted;
    const hostEnv = { LINEJAM_GUEST_TOKEN: host.guestToken };

    const status = await cli(url, ['guest', 'status'], hostEnv);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout)).toEqual({ status: 'ready', guestId: host.guestId });

    const prefsSet = await cli(
      url,
      [
        'prefs',
        'set',
        '--pen-name',
        'Ada',
        '--emblem',
        'prism',
        '--theme',
        'dark',
        '--muted',
        'true',
        '--large-type',
        'true',
      ],
      hostEnv
    );
    expect(prefsSet.code).toBe(0);
    expect(JSON.parse(prefsSet.stdout)).toMatchObject({
      penName: 'Ada',
      emblem: 'prism',
      theme: 'dark',
      muted: true,
      largeType: true,
    });

    const prefsGet = await cli(url, ['prefs', 'get'], hostEnv);
    expect(prefsGet.code).toBe(0);
    expect(JSON.parse(prefsGet.stdout)).toMatchObject({ penName: 'Ada', theme: 'dark', muted: true });

    const acct = await cli(url, ['account', 'get', '--detail'], hostEnv);
    expect(acct.code).toBe(0);
    expect(JSON.parse(acct.stdout)).toMatchObject({ guestId: host.guestId, stats: { games: 0, poems: 0, hearted: 0 } });

    // Create, join, start, end early, leave, and close via CLI
    const created = await cli(url, ['room', 'create', 'Ada', '--emblem', 'loom'], hostEnv);
    expect(created.code).toBe(0);
    const code = JSON.parse(created.stdout).code;

    const guestJoin = await cli(url, ['room', 'join', code, 'Bea', '--emblem', 'vesper']);
    expect(guestJoin.code).toBe(0);
    const guest = stderrJson(guestJoin)[0].minted;
    const guestEnv = { LINEJAM_GUEST_TOKEN: guest.guestToken };

    expect((await cli(url, ['game', 'start', code], hostEnv)).code).toBe(0);
    const ended = await cli(url, ['game', 'end', code], hostEnv);
    expect(ended.code).toBe(0);
    expect(JSON.parse(ended.stdout).phase).toBe('lobby');

    const left = await cli(url, ['room', 'leave', code], guestEnv);
    expect(left.code).toBe(0);
    expect(JSON.parse(left.stdout)).toEqual({ left: true });

    const closed = await cli(url, ['room', 'close', code], hostEnv);
    expect(closed.code).toBe(0);
    expect(JSON.parse(closed.stdout)).toEqual({ closed: true });

    const recaps = await cli(url, ['recaps', 'list'], hostEnv);
    expect(recaps.code).toBe(0);
    expect(JSON.parse(recaps.stdout)).toEqual([]);
  });
});
