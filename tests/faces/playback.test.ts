import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPlayback } from '../../web/src/playback.ts';

function suspended() {
  vi.useFakeTimers();
  const audio = {
    state: 'suspended',
    resume: vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
      audio.state = 'running';
    }),
  };
  const strike = vi.fn();
  const silent = vi.fn(() => false);
  const player = createPlayback(() => ({ audio, strike, stop: vi.fn() }), silent);
  return { ...player, audio, strike, silent };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('first gesture on a suspended audio device', () => {
  it('plays one tap after a slow resume without replaying the press or a passing hover', async () => {
    const { play, audio, strike } = suspended();
    const pending = [play('press', 0, 0), play('tap', 0, 0.2), play('brush', 0, -0.3)];
    expect(audio.resume).toHaveBeenCalledTimes(1);
    expect(strike).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(350);
    await Promise.all(pending);
    expect(strike).toHaveBeenCalledExactlyOnceWith('tap', 0, 0.2);
  });

  it.each(['stop', 'hide'])('cancels pending sound on %s', async (action) => {
    const { play, stop, silent, strike } = suspended();
    const pending = play('tap', 0, 0);
    if (action === 'stop') stop();
    else silent.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(350);
    await pending;
    expect(strike).not.toHaveBeenCalled();
  });

  it('allows a new gesture to retry after a rejected resume', async () => {
    const { play, audio, strike } = suspended();
    audio.resume.mockRejectedValueOnce(new Error('device unavailable'));
    await play('tap', 0, 0);
    expect(strike).not.toHaveBeenCalled();
    const retry = play('turn', 0, 0);
    await vi.advanceTimersByTimeAsync(350);
    await retry;
    expect(strike).toHaveBeenCalledExactlyOnceWith('turn', 0, 0);
  });
});
