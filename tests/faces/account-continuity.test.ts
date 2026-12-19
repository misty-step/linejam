import { describe, expect, it } from 'vitest';
import { runAccountContinuityTear } from '../tear/account-continuity.ts';

describe('Tear: guest↔account continuity, heart deduplication, and sign-out isolation', () => {
  it('holds all protocol invariants across 300 randomized multi-device histories', async () => {
    const report = await runAccountContinuityTear({ seed: 41927, maxRuns: 300 });
    expect(report.status).toBe('passed');
    expect(report.runs).toBe(300);
  });
});
