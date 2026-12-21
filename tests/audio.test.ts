import { describe, expect, it } from 'vitest';
import { GameAudio, requestForSimEvent } from '../src/audio';

describe('audio mapping', () => {
  it('maps the important simulation events to sound requests', () => {
    expect(requestForSimEvent({ type: 'swing', kind: 'slash' })).toEqual({
      name: 'swing',
      variant: 'slash',
    });
    expect(requestForSimEvent({ type: 'hit', weapon: 'none', amount: 0 })).toEqual({
      name: 'push',
    });
    expect(requestForSimEvent({ type: 'hit', kind: 'rope_tick' })).toEqual({ name: 'ropeTick' });
    expect(requestForSimEvent({ type: 'hit', weapon: 'katana', heavy: true })).toEqual({
      name: 'hit',
      heavy: true,
      variant: undefined,
    });
    expect(requestForSimEvent({ type: 'knifeStick' })).toEqual({ name: 'knifeStick' });
    expect(requestForSimEvent({ type: 'throw', mode: 'knife' })).toEqual({
      name: 'throw',
      variant: 'knife',
    });
    expect(requestForSimEvent({ type: 'shieldMode', mode: 'ricochet' })).toEqual({
      name: 'shieldMode',
      variant: 'ricochet',
    });
    expect(requestForSimEvent({ type: 'ropeDeploy' })).toEqual({ name: 'ropeDeploy' });
    expect(requestForSimEvent({ type: 'roundStart' })).toEqual({ name: 'roundStart' });
    expect(requestForSimEvent({ type: 'matchEnd' })).toEqual({ name: 'matchEnd' });
    expect(requestForSimEvent({ type: 'mystery' })).toBeNull();
  });

  it('gracefully no-ops when WebAudio is unavailable (Node tests)', () => {
    const audio = new GameAudio();
    expect(audio.enabled).toBe(true);
    expect(audio.contextReady).toBe(false);
    audio.unlock();
    expect(audio.contextReady).toBe(false);
    expect(() => audio.play('hit', { heavy: true })).not.toThrow();
    expect(() => audio.playSimEvent({ type: 'swing', kind: 'thrust' })).not.toThrow();
    expect(audio.toggle()).toBe(false);
    expect(audio.enabled).toBe(false);
    expect(audio.toggle()).toBe(true);
  });
});
