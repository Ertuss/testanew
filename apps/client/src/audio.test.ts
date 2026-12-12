import { describe, expect, it } from 'vitest';
import {
  AUDIO_FILES,
  SOUND_VARIANTS,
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

  it('ships a land sound in the manifest, plays it, attenuates remote footstep/land by distance, and stays silent if land.wav is missing (spec 0004 AC-6, AC-8)', async () => {
    expect(AUDIO_FILES.land).toBe('/assets/audio/land.wav');

    const ctx = new FakeAudioContext();
    const engine = new SoundEngine({
      volume: 1.0,
      createContext: () => ctx,
      fetcher: async () => new ArrayBuffer(200),
    });
    await engine.unlock();
    expect(engine.isLoaded('land')).toBe(true);
    expect(engine.play('land')).toBe(true);
    expect(engine.playAtDistance('footstep', { x: 0, y: 0, z: 0 }, { x: 3, y: 0, z: 0 })).toBe(true);
    expect(engine.playAtDistance('footstep', { x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 })).toBe(true);
    expect(ctx.played[1]!.gain).toBeGreaterThan(ctx.played[2]!.gain);
    expect(engine.playAtDistance('land', { x: 0, y: 0, z: 0 }, { x: 5, y: 0.9, z: 0 })).toBe(true);
    engine.setMuted(true);
    expect(engine.playAtDistance('land', { x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 })).toBe(false);

    const missingCtx = new FakeAudioContext();
    const missing = new SoundEngine({
      createContext: () => missingCtx,
      fetcher: async (url) => {
        if (url === AUDIO_FILES.land) throw new Error('404 Not Found');
        return new ArrayBuffer(200);
      },
    });
    await missing.unlock();
    expect(missing.isLoaded('land')).toBe(false);
    expect(() => missing.play('land')).not.toThrow();
    expect(missing.play('land')).toBe(false);
    expect(missingCtx.played).toHaveLength(0);
  });
});

describe('AK-47 shot variants (spec 0005 AC-6)', () => {
  // Her varyant farklı bayt uzunluğunda "çözülür" → çalınan tamponun süresinden hangi dosya olduğu anlaşılır
  const SIZES: Record<string, number> = {
    [AUDIO_FILES.ak47_shot]: 1100,
    [AUDIO_FILES.ak47_shot_2]: 1200,
    [AUDIO_FILES.ak47_shot_3]: 1300,
  };

  it('maps the three AK-47 variants and the new M4 shot to their own files', () => {
    expect(AUDIO_FILES.ak47_shot).toBe('/assets/audio/ak47-shot-1.wav');
    expect(AUDIO_FILES.ak47_shot_2).toBe('/assets/audio/ak47-shot-2.wav');
    expect(AUDIO_FILES.ak47_shot_3).toBe('/assets/audio/ak47-shot-3.wav');
    expect(AUDIO_FILES.m4_shot).toBe('/assets/audio/m4-shot.wav');
    expect(SOUND_VARIANTS.ak47_shot).toEqual(['ak47_shot', 'ak47_shot_2', 'ak47_shot_3']);
    expect(SOUND_VARIANTS.m4_shot).toBeUndefined();
  });

  it('picks a random loaded variant for ak47_shot (local and distance) and always the single file for m4_shot', async () => {
    const ctx = new FakeAudioContext();
    const rolls = [0, 0.4, 0.99, 0.5];
    const engine = new SoundEngine({
      volume: 1,
      createContext: () => ctx,
      fetcher: async (url) => new ArrayBuffer(SIZES[url] ?? 500),
      random: () => rolls.shift() ?? 0,
    });
    await engine.unlock();

    expect(engine.play('ak47_shot')).toBe(true);
    expect(engine.play('ak47_shot')).toBe(true);
    expect(engine.play('ak47_shot')).toBe(true);
    expect(engine.playAtDistance('ak47_shot', { x: 0, y: 0, z: 0 }, { x: 5, y: 0, z: 0 })).toBe(true);
    expect(engine.play('m4_shot')).toBe(true);
    expect(ctx.played.map((p) => p.buffer?.duration)).toEqual([1.1, 1.2, 1.3, 1.2, 0.5]);
  });

  it('skips variants that failed to load, and stays silent when muted', async () => {
    const ctx = new FakeAudioContext();
    const engine = new SoundEngine({
      volume: 1,
      createContext: () => ctx,
      fetcher: async (url) => {
        if (url === AUDIO_FILES.ak47_shot_2) throw new Error('404');
        return new ArrayBuffer(SIZES[url] ?? 500);
      },
      random: () => 0.6,
    });
    await engine.unlock();
    expect(engine.pickVariant('ak47_shot')).toBe('ak47_shot_3');
    expect(engine.play('ak47_shot')).toBe(true);
    expect(ctx.played[0]!.buffer?.duration).toBe(1.3);
    // Art arda aynı varyant yok: kalan tek yüklü varyant seçilir
    expect(engine.play('ak47_shot')).toBe(true);
    expect(ctx.played[1]!.buffer?.duration).toBe(1.1);

    engine.setMuted(true);
    expect(engine.play('ak47_shot')).toBe(false);
    expect(ctx.played).toHaveLength(2);
  });

  it('never plays the same AK-47 variant twice in a row, even with a constant random source', async () => {
    const ctx = new FakeAudioContext();
    const engine = new SoundEngine({
      volume: 1,
      createContext: () => ctx,
      fetcher: async (url) => new ArrayBuffer(SIZES[url] ?? 500),
      random: () => 0,
    });
    await engine.unlock();
    for (let i = 0; i < 12; i += 1) expect(engine.play('ak47_shot')).toBe(true);
    const seq = ctx.played.map((p) => p.buffer?.duration);
    for (let i = 1; i < seq.length; i += 1) expect(seq[i]).not.toBe(seq[i - 1]);
    expect(new Set(seq).size).toBeGreaterThanOrEqual(2);
  });
});
