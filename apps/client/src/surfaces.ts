import * as THREE from 'three';
import { surfaceTextureId, type AssetBundle, type SurfaceSlug } from './assets.js';

/**
 * Spec 0005 AC-4: tema D (askerî üs / konteyner sahası) yüzeyleri. Kutulara dünya ölçekli UV verilir:
 * doku her yüzde `metersPerTile` metrede bir tekrar eder, böylece farklı boyuttaki kutularda doku esnemez.
 */
export type SurfaceKind = 'ground' | 'wall' | 'cover' | 'crate' | 'plate';

export interface SurfaceSpec {
  readonly slug: SurfaceSlug;
  /** Dokunun bir tekrarının dünyadaki kenar uzunluğu (m). */
  readonly metersPerTile: number;
  /** Renk çarpanı (> 1 aydınlatır); koyu dokuların sahnede okunur kalması için. */
  readonly brightness: number;
}

export const SURFACE_SPECS: Readonly<Record<SurfaceKind, SurfaceSpec>> = Object.freeze({
  ground: { slug: 'gravel_concrete_03', metersPerTile: 4, brightness: 1 },
  wall: { slug: 'concrete_block_wall', metersPerTile: 2.5, brightness: 1.15 },
  cover: { slug: 'container_side', metersPerTile: 2.5, brightness: 1 },
  // Gri ahşap dokusu çok koyu (ortalama ~%27): alçak kasalar siperlerden ayırt edilsin
  crate: { slug: 'wood_planks_grey', metersPerTile: 1.2, brightness: 2 },
  plate: { slug: 'metal_plate', metersPerTile: 2, brightness: 1 },
});

/**
 * Sahnedeki statik kutunun yüzey türü (ad ve kasa bilgisinden). `null`: düz renkli kalır
 * (ör. orta çizgi boyası).
 */
export function surfaceKindForBox(name: string, standable = false): SurfaceKind | null {
  if (name === 'arena-floor') return 'ground';
  if (name.startsWith('arena-wall-')) return 'wall';
  if (name.startsWith('spawn-zone-')) return 'plate';
  if (name.startsWith('arena-crate-') || (name.startsWith('arena-cover-') && standable)) return 'crate';
  if (name.startsWith('arena-cover-')) return 'cover';
  return null;
}

/**
 * `BoxGeometry` UV'lerini dünya ölçeğine çevirir. BoxGeometry yüz sırası: +x, -x, +y, -y, +z, -z;
 * her yüzün UV'si 0..1 aralığındadır ve (u, v) sırasıyla ±x: (z, y), ±y: (x, z), ±z: (x, y) boyunca uzanır.
 */
export function applyWorldBoxUvs(
  geometry: THREE.BufferGeometry,
  size: { readonly x: number; readonly y: number; readonly z: number },
  metersPerTile: number,
): void {
  const uv = geometry.getAttribute('uv');
  const groups = geometry.groups;
  if (!(uv instanceof THREE.BufferAttribute) || groups.length !== 6 || !(metersPerTile > 0)) {
    throw new Error('applyWorldBoxUvs yalnızca BoxGeometry ve pozitif tekrar boyu ile çalışır');
  }
  const faceSpan: ReadonlyArray<readonly [number, number]> = [
    [size.z, size.y],
    [size.z, size.y],
    [size.x, size.z],
    [size.x, size.z],
    [size.x, size.y],
    [size.x, size.y],
  ];
  const index = geometry.getIndex();
  const touched = new Set<number>();
  groups.forEach((group, face) => {
    const [su, sv] = faceSpan[face]!;
    for (let i = group.start; i < group.start + group.count; i += 1) {
      const vertex = index ? index.getX(i) : i;
      if (touched.has(vertex)) continue;
      touched.add(vertex);
      uv.setXY(vertex, (uv.getX(vertex) * su) / metersPerTile, (uv.getY(vertex) * sv) / metersPerTile);
    }
  });
  uv.needsUpdate = true;
}

/**
 * Tema D PBR malzemesi: renk (sRGB), normal (OpenGL) ve ARM (R: AO, G: pürüzlülük, B: metallik).
 * Dokular `AssetLibrary`'nindir; malzemeyi dispose etmek dokuları silmez.
 */
export function createSurfaceMaterial(
  bundle: AssetBundle,
  kind: SurfaceKind,
  tint = 0xffffff,
): THREE.MeshStandardMaterial {
  const { slug, brightness } = SURFACE_SPECS[kind];
  const arm = bundle.texture(surfaceTextureId(slug, 'arm'));
  const material = new THREE.MeshStandardMaterial({
    name: `surface-${kind}`,
    color: tint,
    map: bundle.texture(surfaceTextureId(slug, 'diff')),
    normalMap: bundle.texture(surfaceTextureId(slug, 'nor_gl')),
    aoMap: arm,
    roughnessMap: arm,
    metalnessMap: arm,
    roughness: 1,
    metalness: 1,
  });
  material.color.multiplyScalar(brightness);
  return material;
}
