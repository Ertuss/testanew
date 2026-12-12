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

/** Spec 0005 tema D yüzey dokuları (Poly Haven slug'ları). */
export const SURFACE_SLUGS = [
  'gravel_concrete_03',
  'concrete_block_wall',
  'container_side',
  'wood_planks_grey',
  'metal_plate',
] as const;
export type SurfaceSlug = (typeof SURFACE_SLUGS)[number];
export type SurfaceMap = 'diff' | 'nor_gl' | 'arm';

export function surfaceTextureId(slug: SurfaceSlug, map: SurfaceMap): string {
  return `tex:${slug}:${map}`;
}

/**
 * Oyunun yüklediği tüm görsel asset'ler. `bytes` gerçek dosya boyutudur (`asset-files.test.ts` doğrular)
 * ve ilerleme yüzdesinin ağırlığı olarak kullanılır. Sesler `audio.ts` `AUDIO_FILES` içindedir.
 */
export const ASSET_MANIFEST: readonly AssetEntry[] = Object.freeze([
  {
    id: 'character',
    label: 'Karakter modeli (SWAT)',
    url: '/assets/models/swat.glb',
    kind: 'gltf',
    bytes: 1560900,
  },
  {
    id: 'weapon:AK-47',
    label: 'AK-47 modeli',
    url: '/assets/models/ak47-soviet.glb',
    kind: 'gltf',
    bytes: 402904,
  },
  {
    id: 'weapon:M4',
    label: 'M4 modeli',
    url: '/assets/models/m4a1-nisu.glb',
    kind: 'gltf',
    bytes: 1198612,
  },
  {
    id: 'sky',
    label: 'Gökyüzü (HDRI)',
    url: '/assets/hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr',
    kind: 'hdr',
    bytes: 5451493,
  },
  {
    id: 'tex:gravel_concrete_03:diff',
    label: 'Zemin (çakıllı beton) — renk dokusu',
    url: '/assets/textures/gravel_concrete_03_diff_2k.jpg',
    kind: 'texture',
    bytes: 3495448,
    srgb: true,
  },
  {
    id: 'tex:gravel_concrete_03:nor_gl',
    label: 'Zemin (çakıllı beton) — normal dokusu',
    url: '/assets/textures/gravel_concrete_03_nor_gl_2k.jpg',
    kind: 'texture',
    bytes: 3365934,
  },
  {
    id: 'tex:gravel_concrete_03:arm',
    label: 'Zemin (çakıllı beton) — AO/pürüz/metal dokusu',
    url: '/assets/textures/gravel_concrete_03_arm_2k.jpg',
    kind: 'texture',
    bytes: 1713932,
  },
  {
    id: 'tex:concrete_block_wall:diff',
    label: 'Duvar (beton blok) — renk dokusu',
    url: '/assets/textures/concrete_block_wall_diff_2k.jpg',
    kind: 'texture',
    bytes: 3501045,
    srgb: true,
  },
  {
    id: 'tex:concrete_block_wall:nor_gl',
    label: 'Duvar (beton blok) — normal dokusu',
    url: '/assets/textures/concrete_block_wall_nor_gl_2k.jpg',
    kind: 'texture',
    bytes: 4302780,
  },
  {
    id: 'tex:concrete_block_wall:arm',
    label: 'Duvar (beton blok) — AO/pürüz/metal dokusu',
    url: '/assets/textures/concrete_block_wall_arm_2k.jpg',
    kind: 'texture',
    bytes: 2095785,
  },
  {
    id: 'tex:container_side:diff',
    label: 'Siper (konteyner) — renk dokusu',
    url: '/assets/textures/container_side_diff_2k.jpg',
    kind: 'texture',
    bytes: 1833036,
    srgb: true,
  },
  {
    id: 'tex:container_side:nor_gl',
    label: 'Siper (konteyner) — normal dokusu',
    url: '/assets/textures/container_side_nor_gl_2k.jpg',
    kind: 'texture',
    bytes: 2632795,
  },
  {
    id: 'tex:container_side:arm',
    label: 'Siper (konteyner) — AO/pürüz/metal dokusu',
    url: '/assets/textures/container_side_arm_2k.jpg',
    kind: 'texture',
    bytes: 1856806,
  },
  {
    id: 'tex:wood_planks_grey:diff',
    label: 'Kasa (gri ahşap) — renk dokusu',
    url: '/assets/textures/wood_planks_grey_diff_2k.jpg',
    kind: 'texture',
    bytes: 998333,
    srgb: true,
  },
  {
    id: 'tex:wood_planks_grey:nor_gl',
    label: 'Kasa (gri ahşap) — normal dokusu',
    url: '/assets/textures/wood_planks_grey_nor_gl_2k.jpg',
    kind: 'texture',
    bytes: 647815,
  },
  {
    id: 'tex:wood_planks_grey:arm',
    label: 'Kasa (gri ahşap) — AO/pürüz/metal dokusu',
    url: '/assets/textures/wood_planks_grey_arm_2k.jpg',
    kind: 'texture',
    bytes: 691036,
  },
  {
    id: 'tex:metal_plate:diff',
    label: 'Metal levha — renk dokusu',
    url: '/assets/textures/metal_plate_diff_2k.jpg',
    kind: 'texture',
    bytes: 2670774,
    srgb: true,
  },
  {
    id: 'tex:metal_plate:nor_gl',
    label: 'Metal levha — normal dokusu',
    url: '/assets/textures/metal_plate_nor_gl_2k.jpg',
    kind: 'texture',
    bytes: 2516654,
  },
  {
    id: 'tex:metal_plate:arm',
    label: 'Metal levha — AO/pürüz/metal dokusu',
    url: '/assets/textures/metal_plate_arm_2k.jpg',
    kind: 'texture',
    bytes: 3926194,
  },
]);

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
  private readonly entryPromises = new Map<string, Promise<LoadedAsset>>();
  private generation = 0;
  private inFlight: Promise<AssetBundle> | null = null;
  private bundle: AssetBundle | null = null;
  private readonly totalBytes: number;

  constructor(
    private readonly manifest: readonly AssetEntry[],
    private readonly loaders: AssetLoaders,
  ) {
    this.totalBytes = manifest.reduce(
      (sum, e) => sum + Math.max(1, e.bytes),
      0,
    );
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

    // Çalışma başına nesil: reddedilmiş (veya yerine yenisi başlamış) bir çalışma, hâlâ inen
    // asset'ler bitse bile ilerleme bildirmez — hata ekranı ezilmez (review round 1 H-1).
    const generation = ++this.generation;
    let failed = false;
    const report = () => {
      if (!failed && generation === this.generation) onProgress?.(this.getProgress());
    };
    report();
    const pending = this.manifest.filter((entry) => !this.done.has(entry.id));
    const run = Promise.all(pending.map((entry) => this.entryPromise(entry).then(report))).then(
      () => {
        this.bundle = new AssetBundle(new Map(this.done));
        this.inFlight = null;
        return this.bundle;
      },
      (err: unknown) => {
        failed = true;
        this.inFlight = null;
        throw err instanceof AssetLoadError
          ? err
          : new AssetLoadError('unknown', 'bilinmeyen asset', err);
      },
    );
    this.inFlight = run;
    return run;
  }

  /**
   * Giriş başına tek indirme sözü: yeniden denemede hâlâ inen asset yeniden istenmez; başarıyla
   * inen asset önbelleğe girer, başarısız olanın sözü düşer (yeniden denenebilir).
   */
  private entryPromise(entry: AssetEntry): Promise<LoadedAsset> {
    const existing = this.entryPromises.get(entry.id);
    if (existing) return existing;
    const promise = this.loadEntry(entry).then(
      (asset) => {
        this.done.set(entry.id, asset);
        return asset;
      },
      (err: unknown) => {
        this.entryPromises.delete(entry.id);
        throw new AssetLoadError(entry.id, entry.label, err);
      },
    );
    this.entryPromises.set(entry.id, promise);
    return promise;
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
