import type { Vec3 } from '@fps/shared';

export type SoundId =
  | 'ak47_shot'
  | 'ak47_shot_2'
  | 'ak47_shot_3'
  | 'm4_shot'
  | 'footstep'
  | 'reload'
  | 'empty_click'
  | 'hit_marker'
  | 'kill'
  | 'damage_taken'
  | 'land';

export const AUDIO_FILES: Readonly<Record<SoundId, string>> = Object.freeze({
  // Spec 0005: AK-47 atışı 3 varyant (serøutōnin, CC0); `ak47_shot` 1. varyanttır
  ak47_shot: '/assets/audio/ak47-shot-1.wav',
  ak47_shot_2: '/assets/audio/ak47-shot-2.wav',
  ak47_shot_3: '/assets/audio/ak47-shot-3.wav',
  m4_shot: '/assets/audio/m4-shot.wav',
  footstep: '/assets/audio/footstep.wav',
  reload: '/assets/audio/reload.wav',
  empty_click: '/assets/audio/empty-click.wav',
  hit_marker: '/assets/audio/hit-marker.wav',
  kill: '/assets/audio/kill.wav',
  damage_taken: '/assets/audio/damage-taken.wav',
  land: '/assets/audio/land.wav',
});

export interface AudioBufferLike {
  readonly duration: number;
}

export interface AudioGainNodeLike {
  readonly gain: { value: number };
  connect(dest: unknown): void;
}

export interface AudioBufferSourceLike {
  buffer: AudioBufferLike | null;
  connect(dest: unknown): void;
  start(when?: number): void;
}

export interface AudioContextLike {
  readonly state: string;
  readonly destination: unknown;
  resume(): Promise<void>;
  close(): Promise<void>;
  decodeAudioData(data: ArrayBuffer): Promise<AudioBufferLike>;
  createBufferSource(): AudioBufferSourceLike;
  createGain(): AudioGainNodeLike;
}

export type AudioContextFactory = () => AudioContextLike | null;
export type AudioFetcher = (url: string) => Promise<ArrayBuffer>;

/**
 * Spec 0005 AC-6: bir ses kimliği çalındığında bu gruplardan rastgele bir varyant seçilir.
 * Grubun ilk öğesi kimliğin kendisidir; yüklenemeyen varyantlar atlanır.
 */
export const SOUND_VARIANTS: Readonly<Partial<Record<SoundId, readonly SoundId[]>>> = Object.freeze({
  ak47_shot: Object.freeze(['ak47_shot', 'ak47_shot_2', 'ak47_shot_3'] as const),
});

export interface SoundEngineOptions {
  readonly disabled?: boolean;
  readonly volume?: number;
  readonly muted?: boolean;
  readonly createContext?: AudioContextFactory;
  readonly fetcher?: AudioFetcher;
  /** Varyant seçimi için [0, 1) rastgele kaynak (test için enjekte edilir). */
  readonly random?: () => number;
}

const DEFAULT_MAX_HEAR_DISTANCE_M = 36;

function defaultCreateContext(): AudioContextLike | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor() as unknown as AudioContextLike;
  } catch {
    return null;
  }
}

async function defaultFetcher(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Audio fetch failed (${response.status}): ${url}`);
  }
  return response.arrayBuffer();
}

/**
 * Dosya tabanlı (CC0 .wav) Web Audio taktiksel ses motoru.
 * İlk kullanıcı etkileşiminde kilit açar; eksik/hatalı ses dosyası oyunu asla çökertmez (AC-4).
 */
export class SoundEngine {
  private readonly disabled: boolean;
  private readonly createContext: AudioContextFactory;
  private readonly fetcher: AudioFetcher;
  private readonly random: () => number;
  /** Grup başına son çalınan varyant: art arda aynı varyant çalınmaz (spec 0005 AC-6). */
  private readonly lastVariant = new Map<SoundId, SoundId>();
  private ctx: AudioContextLike | null = null;
  private readonly buffers = new Map<SoundId, AudioBufferLike>();
  private preloadStarted = false;
  private volume: number;
  private muted: boolean;

  constructor(options: SoundEngineOptions = {}) {
    this.disabled = options.disabled ?? false;
    this.volume = clamp01(options.volume ?? 0.7);
    this.muted = options.muted ?? false;
    this.createContext = options.createContext ?? defaultCreateContext;
    this.fetcher = options.fetcher ?? defaultFetcher;
    this.random = options.random ?? Math.random;
  }

  setVolume(volume: number): void {
    this.volume = clamp01(volume);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  getVolume(): number {
    return this.volume;
  }

  isMuted(): boolean {
    return this.muted;
  }

  isLoaded(id: SoundId): boolean {
    return this.buffers.has(id);
  }

  /**
   * Tarayıcı otomatik oynatma kısıtını ilk kullanıcı etkileşiminde açar ve ses dosyalarını önyükler.
   */
  async unlock(): Promise<void> {
    if (this.disabled) return;
    if (!this.ctx) {
      this.ctx = this.createContext();
    }
    if (!this.ctx) return;

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Otomatik oynatma reddedilirse sessiz devam et
      }
    }

    if (!this.preloadStarted) {
      this.preloadStarted = true;
      await this.preloadAll();
    }
  }

  async preloadAll(): Promise<void> {
    if (this.disabled || !this.ctx) return;
    const ctx = this.ctx;
    const entries = Object.entries(AUDIO_FILES) as Array<[SoundId, string]>;

    await Promise.all(
      entries.map(async ([id, url]) => {
        if (this.buffers.has(id)) return;
        try {
          const raw = await this.fetcher(url);
          const decoded = await ctx.decodeAudioData(raw);
          this.buffers.set(id, decoded);
        } catch {
          // AC-4: Eksik veya çözülemeyen ses dosyası oyunu çökertmez
        }
      }),
    );
  }

  play(id: SoundId, gainScale = 1): boolean {
    if (this.disabled || this.muted || this.volume <= 0 || !this.ctx) {
      return false;
    }
    const variant = this.pickVariant(id);
    const buffer = this.buffers.get(variant);
    if (!buffer) {
      return false;
    }

    const finalGain = clamp01(this.volume * clamp01(gainScale));
    if (finalGain <= 0) {
      return false;
    }

    try {
      const source = this.ctx.createBufferSource();
      const gainNode = this.ctx.createGain();
      source.buffer = buffer;
      gainNode.gain.value = finalGain;
      source.connect(gainNode);
      gainNode.connect(this.ctx.destination);
      source.start(0);
      if (SOUND_VARIANTS[id]) this.lastVariant.set(id, variant);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Varyant grubundan yüklenmiş bir kimlik seçer (birden fazla varsa son çalınan hariç); grup yoksa
   * kimliğin kendisi. Seçim kaydedilmez — kayıt yalnızca gerçekten çalınınca yapılır.
   */
  pickVariant(id: SoundId): SoundId {
    const group = SOUND_VARIANTS[id];
    if (!group) return id;
    const available = group.filter((v) => this.buffers.has(v));
    const last = this.lastVariant.get(id);
    const loaded = available.length > 1 ? available.filter((v) => v !== last) : available;
    if (loaded.length === 0) return id;
    const r = this.random();
    const idx = Math.min(loaded.length - 1, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * loaded.length)));
    return loaded[idx]!;
  }

  playAtDistance(
    id: SoundId,
    listenerPos: Vec3,
    sourcePos: Vec3,
    maxDistanceM = DEFAULT_MAX_HEAR_DISTANCE_M,
  ): boolean {
    const dist = Math.hypot(sourcePos.x - listenerPos.x, sourcePos.z - listenerPos.z);
    if (!Number.isFinite(dist) || dist >= maxDistanceM) {
      return false;
    }
    const attenuation = Math.max(0.08, 1 - dist / maxDistanceM) * 0.75;
    return this.play(id, attenuation);
  }

  dispose(): void {
    this.buffers.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}
