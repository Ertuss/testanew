import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

/**
 * Spec 0005: oyunun gerçek asset'leri (CC0) — manifest, tek seferlik yükleme, ilerleme ve yeniden deneme.
 * Ağ ve çözücü fonksiyonları enjekte edilir; birim testleri gerçek dosya indirmez.
 */
export type AssetKind = 'gltf' | 'texture' | 'hdr';

export interface AssetEntry {
  /** Paket içindeki anahtar (ör. `character`, `tex:gravel_concrete_03:diff`). */
  readonly id: string;
  /** Hata ekranında gösterilen okunur ad. */
  readonly label: string;
  /** `public/` köküne göre yol (ör. `/assets/models/swat.glb`). */
  readonly url: string;
  readonly kind: AssetKind;
  /** Dosya boyutu (bayt); ilerleme ağırlığı. `asset-files.test.ts` gerçek boyutla doğrular. */
  readonly bytes: number;
  /** Renk dokusu (sRGB) mi; normal / arm haritaları doğrusal kalır. */
  readonly srgb?: boolean;
}

export interface LoadedModel {
  readonly scene: THREE.Group;
  readonly animations: readonly THREE.AnimationClip[];
}

export type LoadedAsset = LoadedModel | THREE.Texture;

export interface AssetLoaders {
  readonly gltf: (url: string) => Promise<LoadedModel>;
  readonly texture: (url: string, srgb: boolean) => Promise<THREE.Texture>;
  readonly hdr: (url: string) => Promise<THREE.Texture>;
}

/** Yüklenmiş asset'ler: kimliğe göre erişim. */
export class AssetBundle {
  constructor(private readonly items: ReadonlyMap<string, LoadedAsset>) {}

  has(id: string): boolean {
    return this.items.has(id);
  }

  model(id: string): LoadedModel {
    const item = this.items.get(id);
    if (!item || item instanceof THREE.Texture) {
      throw new Error(`Asset model değil veya yok: ${id}`);
    }
    return item;
  }

  texture(id: string): THREE.Texture {
    const item = this.items.get(id);
    if (!(item instanceof THREE.Texture)) {
      throw new Error(`Asset doku değil veya yok: ${id}`);
    }
    return item;
  }
}

/** Yüklenemeyen asset; `label` hata ekranında gösterilir. */
export class AssetLoadError extends Error {
  constructor(
    readonly assetId: string,
    readonly label: string,
    cause?: unknown,
  ) {
    super(`Asset yüklenemedi: ${label}`);
    this.name = 'AssetLoadError';
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

export type AssetProgressListener = (percent: number) => void;

/**
 * Manifestteki asset'leri bir kez yükler. Başarılı asset'ler önbellekte kalır (aynı oturumda tekrar
 * indirilmez); yüklenemeyen asset önbellekten düşer ve `load()` yeniden çağrılınca yalnızca o denenir.
 * İlerleme, tamamlanan asset'lerin bayt ağırlığıyla `0 → 100` artar.
 */
export class AssetLibrary {
  private readonly done = new Map<string, LoadedAsset>();
  private inFlight: Promise<AssetBundle> | null = null;
  private bundle: AssetBundle | null = null;
  private readonly totalBytes: number;

  constructor(
    private readonly manifest: readonly AssetEntry[],
    private readonly loaders: AssetLoaders,
  ) {
    this.totalBytes = manifest.reduce((sum, e) => sum + Math.max(1, e.bytes), 0);
  }

  /** Şimdiye kadar tamamlanan asset'lerin bayt ağırlıklı yüzdesi (0–100, tam sayı). */
  getProgress(): number {
    if (this.totalBytes <= 0) return 100;
    let doneBytes = 0;
    for (const entry of this.manifest) {
      if (this.done.has(entry.id)) doneBytes += Math.max(1, entry.bytes);
    }
    return Math.round((doneBytes / this.totalBytes) * 100);
  }

  isReady(): boolean {
    return this.bundle !== null;
  }

  load(onProgress?: AssetProgressListener): Promise<AssetBundle> {
    if (this.bundle) {
      onProgress?.(100);
      return Promise.resolve(this.bundle);
    }
    if (this.inFlight) return this.inFlight;

    onProgress?.(this.getProgress());
    const pending = this.manifest.filter((entry) => !this.done.has(entry.id));
    const run = Promise.all(
      pending.map(async (entry) => {
        let asset: LoadedAsset;
        try {
          asset = await this.loadEntry(entry);
        } catch (err) {
          throw new AssetLoadError(entry.id, entry.label, err);
        }
        this.done.set(entry.id, asset);
        onProgress?.(this.getProgress());
      }),
    ).then(
      () => {
        this.bundle = new AssetBundle(new Map(this.done));
        this.inFlight = null;
        return this.bundle;
      },
      (err: unknown) => {
        this.inFlight = null;
        throw err instanceof AssetLoadError ? err : new AssetLoadError('unknown', 'bilinmeyen asset', err);
      },
    );
    this.inFlight = run;
    return run;
  }

  private loadEntry(entry: AssetEntry): Promise<LoadedAsset> {
    switch (entry.kind) {
      case 'gltf':
        return this.loaders.gltf(entry.url);
      case 'texture':
        return this.loaders.texture(entry.url, Boolean(entry.srgb));
      case 'hdr':
        return this.loaders.hdr(entry.url);
    }
  }
}

/** Tarayıcıdaki gerçek Three.js yükleyicileri (testlerde kullanılmaz). */
export function createThreeLoaders(): AssetLoaders {
  const gltfLoader = new GLTFLoader();
  const textureLoader = new THREE.TextureLoader();
  const rgbeLoader = new RGBELoader();
  return {
    gltf: async (url) => {
      const gltf = await gltfLoader.loadAsync(url);
      return { scene: gltf.scene, animations: gltf.animations };
    },
    texture: async (url, srgb) => {
      const tex = await textureLoader.loadAsync(url);
      tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.anisotropy = 4;
      return tex;
    },
    hdr: async (url) => {
      const tex = await rgbeLoader.loadAsync(url);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      return tex;
    },
  };
}
