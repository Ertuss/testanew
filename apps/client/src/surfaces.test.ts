import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ARENA_OBSTACLES } from '@fps/shared';
import { SURFACE_SLUGS, surfaceTextureId } from './assets.js';
import {
  applyWorldBoxUvs,
  createSurfaceMaterial,
  SURFACE_SPECS,
  surfaceKindForBox,
} from './surfaces.js';
import { createFakeAssetBundle } from './test-support/fake-asset-bundle.js';

/** Bir yüzün (grup) UV aralığının genişlik ve yüksekliği. */
function faceUvSpan(geometry: THREE.BufferGeometry, face: number): [number, number] {
  const uv = geometry.getAttribute('uv');
  const index = geometry.getIndex()!;
  const group = geometry.groups[face]!;
  const us: number[] = [];
  const vs: number[] = [];
  for (let i = group.start; i < group.start + group.count; i += 1) {
    us.push(uv.getX(index.getX(i)));
    vs.push(uv.getY(index.getX(i)));
  }
  return [Math.max(...us) - Math.min(...us), Math.max(...vs) - Math.min(...vs)];
}

describe('theme D surfaces (spec 0005 AC-4)', () => {
  it('maps every arena box to the theme D surface for its role', () => {
    expect(surfaceKindForBox('arena-floor')).toBe('ground');
    expect(surfaceKindForBox('arena-wall-north')).toBe('wall');
    expect(surfaceKindForBox('arena-wall-east')).toBe('wall');
    expect(surfaceKindForBox('spawn-zone-red')).toBe('plate');
    expect(surfaceKindForBox('arena-midline')).toBeNull();
    for (const box of ARENA_OBSTACLES) {
      expect(surfaceKindForBox(box.id, box.standable)).toBe(box.standable ? 'crate' : 'cover');
    }
    expect(new Set(Object.values(SURFACE_SPECS).map((s) => s.slug))).toEqual(new Set(SURFACE_SLUGS));
  });

  it('gives each face world-scaled UVs so the texture repeats every metersPerTile metres without stretching', () => {
    const size = { x: 2.2, y: 1.8, z: 5 };
    const geometry = new THREE.BoxGeometry(size.x, size.y, size.z);
    applyWorldBoxUvs(geometry, size, 2.5);
    const expected: Array<[number, number]> = [
      [5 / 2.5, 1.8 / 2.5], // +x: z, y
      [5 / 2.5, 1.8 / 2.5], // -x
      [2.2 / 2.5, 5 / 2.5], // +y: x, z
      [2.2 / 2.5, 5 / 2.5], // -y
      [2.2 / 2.5, 1.8 / 2.5], // +z: x, y
      [2.2 / 2.5, 1.8 / 2.5], // -z
    ];
    expected.forEach(([u, v], face) => {
      const [su, sv] = faceUvSpan(geometry, face);
      expect(su).toBeCloseTo(u, 6);
      expect(sv).toBeCloseTo(v, 6);
    });

    // Aynı tekrar boyunda iki farklı kutunun metre başına UV yoğunluğu eşittir (esneme yok)
    const small = new THREE.BoxGeometry(0.9, 0.9, 0.9);
    applyWorldBoxUvs(small, { x: 0.9, y: 0.9, z: 0.9 }, 2.5);
    const [smallU] = faceUvSpan(small, 4);
    const [bigU] = faceUvSpan(geometry, 4);
    expect(smallU / 0.9).toBeCloseTo(bigU / 2.2, 6);
    expect(() => applyWorldBoxUvs(new THREE.PlaneGeometry(1, 1), size, 2)).toThrow();
  });

  it('builds PBR materials from the bundle: sRGB colour, normal and ARM maps', () => {
    const bundle = createFakeAssetBundle();
    for (const kind of ['ground', 'wall', 'cover', 'crate', 'plate'] as const) {
      const material = createSurfaceMaterial(bundle, kind);
      const slug = SURFACE_SPECS[kind].slug;
      expect(material.map).toBe(bundle.texture(surfaceTextureId(slug, 'diff')));
      expect(material.normalMap).toBe(bundle.texture(surfaceTextureId(slug, 'nor_gl')));
      const arm = bundle.texture(surfaceTextureId(slug, 'arm'));
      expect(material.aoMap).toBe(arm);
      expect(material.roughnessMap).toBe(arm);
      expect(material.metalnessMap).toBe(arm);
      material.dispose();
    }
    expect(createSurfaceMaterial(bundle, 'plate', 0x7f1d1d).color.getHex()).toBe(0x7f1d1d);
  });
});
