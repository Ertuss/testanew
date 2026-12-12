import { describe, expect, it } from 'vitest';
import {
  AUDIO_FILES,
  SoundEngine,
  type AudioBufferLike,
  type AudioContextLike,
  type SoundId,
} from './audio.js';

interface PlayedEvent {
  readonly buffer: AudioBufferLike | null;
  readonly gain: number;
}

class FakeAudioContext implements AudioContextLike {
  state = 'suspended';
  readonly destination = {};
  resumedCount = 0;
  closedCount = 0;
  readonly played: PlayedEvent[] = [];

  async resume(): Promise<void> {
    this.resumedCount += 1;
    this.state = 'running';
  }

  async close(): Promise<void> {
    this.closedCount += 1;
    this.state = 'closed';
  }

  async decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike> {
    if (data.byteLength === 0) {
      throw new Error('corrupt audio');
    }
    return { duration: data.byteLength / 1000 };
  }

  createBufferSource() {
    let attachedGain: { gain: { value: number } } | null = null;
    const src = {
      buffer: null as AudioBufferLike | null,
      connect: (dest: unknown) => {
        attachedGain = dest as { gain: { value: number } };
      },
      start: () => {
        this.played.push({
          buffer: src.buffer,
          gain: attachedGain ? attachedGain.gain.value : 1,
        });
      },
    };
    return src;
  }

  createGain() {
    return {
      gain: { value: 1 },
      connect: () => {},
    };
  }
}

describe('SoundEngine (AC-4, AC-5, AC-7, AC-8)', () => {
  it('unlocks on first gesture, preloads all manifest files, and tolerates missing/broken files without crashing (AC-4)', async () => {
    const ctx = new FakeAudioContext();
    const fetched: string[] = [];

    const engine = new SoundEngine({
      volume: 0.8,
      createContext: () => ctx,
      fetcher: async (url) => {
        fetched.push(url);
        if (url === AUDIO_FILES.kill) {
          throw new Error('404 Not Found');
        }
        return new ArrayBuffer(250);
      },
    });

    await engine.unlock();
    expect(ctx.resumedCount).toBe(1);
    expect(fetched).toHaveLength(Object.keys(AUDIO_FILES).length);
    expect(engine.isLoaded('ak47_shot')).toBe(true);
    expect(engine.isLoaded('kill')).toBe(false);

    // Playing a loaded sound succeeds; playing missing sound returns false without throwing
    expect(engine.play('ak47_shot')).toBe(true);
    expect(engine.play('kill')).toBe(false);
    expect(ctx.played).toHaveLength(1);
    expect(ctx.played[0]!.gain).toBeCloseTo(0.8, 5);

    engine.dispose();
    expect(ctx.closedCount).toBe(1);
  });

  it('produces zero output when muted, volume=0, or disabled (testMode / reduced motion) (AC-7, AC-8)', async () => {
    const ctx = new FakeAudioContext();
    const engine = new SoundEngine({
      volume: 0.7,
      createContext: () => ctx,
      fetcher: async () => new ArrayBuffer(200),
    });
    await engine.unlock();

    engine.setMuted(true);
    expect(engine.play('m4_shot')).toBe(false);
    expect(ctx.played).toHaveLength(0);

    engine.setMuted(false);
    engine.setVolume(0);
    expect(engine.play('footstep')).toBe(false);
    expect(ctx.played).toHaveLength(0);

    // Disabled mode (testMode / prefers-reduced-motion) does not even create AudioContext
    let created = false;
    const disabledEngine = new SoundEngine({
      disabled: true,
      createContext: () => {
        created = true;
        return new FakeAudioContext();
      },
      fetcher: async () => new ArrayBuffer(200),
    });
    await disabledEngine.unlock();
    expect(created).toBe(false);
    expect(disabledEngine.play('ak47_shot')).toBe(false);
  });

  it('attenuates remote gunshot volume by distance (AC-5)', async () => {
    const ctx = new FakeAudioContext();
    const engine = new SoundEngine({
      volume: 1.0,
      createContext: () => ctx,
      fetcher: async () => new ArrayBuffer(200),
    });
    await engine.unlock();

    const nearPlayed = engine.playAtDistance(
      'ak47_shot' as SoundId,
      { x: 0, y: 0, z: 0 },
      { x: 4, y: 0, z: 0 },
    );
    const farPlayed = engine.playAtDistance(
      'ak47_shot' as SoundId,
      { x: 0, y: 0, z: 0 },
      { x: 24, y: 0, z: 0 },
    );
    const outOfRange = engine.playAtDistance(
      'ak47_shot' as SoundId,
      { x: 0, y: 0, z: 0 },
      { x: 50, y: 0, z: 0 },
    );

    expect(nearPlayed).toBe(true);
    expect(farPlayed).toBe(true);
    expect(outOfRange).toBe(false);
    expect(ctx.played[0]!.gain).toBeGreaterThan(ctx.played[1]!.gain);
  });
});
