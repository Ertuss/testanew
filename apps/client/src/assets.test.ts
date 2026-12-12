import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { AssetLibrary, AssetLoadError, type AssetEntry, type AssetLoaders, type LoadedModel } from './assets.js';

const MANIFEST: readonly AssetEntry[] = [
  { id: 'character', label: 'Karakter modeli', url: '/assets/models/a.glb', kind: 'gltf', bytes: 100 },
  { id: 'tex:ground:diff', label: 'Zemin dokusu', url: '/assets/textures/g.jpg', kind: 'texture', bytes: 300, srgb: true },
  { id: 'sky', label: 'Gökyüzü', url: '/assets/hdri/s.hdr', kind: 'hdr', bytes: 600 },
];

interface Deferred {
  resolve: () => void;
  reject: (err: unknown) => void;
}

function controllableLoaders() {
  const calls: string[] = [];
  const pending = new Map<string, Deferred>();
  const failNext = new Set<string>();
  const srgbFlags = new Map<string, boolean>();
  const make = <T>(url: string, value: () => T): Promise<T> => {
    calls.push(url);
    return new Promise<T>((resolve, reject) => {
      pending.set(url, {
        resolve: () => resolve(value()),
        reject,
      });
      if (failNext.has(url)) {
        failNext.delete(url);
        queueMicrotask(() => reject(new Error('404')));
      }
    });
  };
  const loaders: AssetLoaders = {
    gltf: (url) => make<LoadedModel>(url, () => ({ scene: new THREE.Group(), animations: [] })),
    texture: (url, srgb) => {
      srgbFlags.set(url, srgb);
      return make(url, () => new THREE.Texture());
    },
    hdr: (url) => make(url, () => new THREE.Texture()),
  };
  return { loaders, calls, pending, failNext, srgbFlags };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('AssetLibrary (spec 0005 AC-7, AC-8)', () => {
  it('reports byte-weighted progress rising monotonically from 0 to 100 and resolves a bundle', async () => {
    const { loaders, pending, srgbFlags } = controllableLoaders();
    const lib = new AssetLibrary(MANIFEST, loaders);
    const seen: number[] = [];
    const done = lib.load((p) => seen.push(p));
    expect(seen).toEqual([0]);
    expect(lib.isReady()).toBe(false);

    pending.get('/assets/models/a.glb')!.resolve();
    await flush();
    pending.get('/assets/hdri/s.hdr')!.resolve();
    await flush();
    pending.get('/assets/textures/g.jpg')!.resolve();
    const bundle = await done;

    expect(seen).toEqual([0, 10, 70, 100]);
    for (let i = 1; i < seen.length; i += 1) expect(seen[i]!).toBeGreaterThan(seen[i - 1]!);
    expect(lib.isReady()).toBe(true);
    expect(bundle.model('character').scene).toBeInstanceOf(THREE.Group);
    expect(bundle.texture('sky')).toBeInstanceOf(THREE.Texture);
    expect(() => bundle.texture('character')).toThrow();
    expect(srgbFlags.get('/assets/textures/g.jpg')).toBe(true);
  });

  it('downloads each asset only once per session: a second load reuses the cached bundle', async () => {
    const { loaders, pending, calls } = controllableLoaders();
    const lib = new AssetLibrary(MANIFEST, loaders);
    const first = lib.load();
    const concurrent = lib.load();
    for (const d of pending.values()) d.resolve();
    const a = await first;
    const b = await concurrent;
    const seen: number[] = [];
    const c = await lib.load((p) => seen.push(p));
    expect(a).toBe(b);
    expect(a).toBe(c);
    expect(seen).toEqual([100]);
    expect(calls).toHaveLength(MANIFEST.length);
  });

  it('fails with the label of the asset that could not load, and a retry re-tries only the failed asset', async () => {
    const { loaders, pending, calls, failNext } = controllableLoaders();
    failNext.add('/assets/hdri/s.hdr');
    const lib = new AssetLibrary(MANIFEST, loaders);
    const first = lib.load();
    pending.get('/assets/models/a.glb')!.resolve();
    pending.get('/assets/textures/g.jpg')!.resolve();

    const err = await first.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AssetLoadError);
    expect((err as AssetLoadError).label).toBe('Gökyüzü');
    expect((err as AssetLoadError).message).toContain('Gökyüzü');
    expect(lib.isReady()).toBe(false);
    await flush();
    expect(lib.getProgress()).toBe(40);

    const retry = lib.load();
    pending.get('/assets/hdri/s.hdr')!.resolve();
    const bundle = await retry;
    expect(bundle.has('sky')).toBe(true);
    expect(calls.filter((u) => u === '/assets/models/a.glb')).toHaveLength(1);
    expect(calls.filter((u) => u === '/assets/hdri/s.hdr')).toHaveLength(2);
  });

  it('stops reporting progress once a run has failed, so later downloads cannot hide the error screen (review H-1)', async () => {
    const { loaders, pending, calls, failNext } = controllableLoaders();
    failNext.add('/assets/textures/g.jpg'); // hızlı 404
    const lib = new AssetLibrary(MANIFEST, loaders);
    const seen: number[] = [];
    const first = lib.load((p) => seen.push(p));
    const err = await first.catch((e: unknown) => e);
    expect((err as AssetLoadError).label).toBe('Zemin dokusu');
    const afterError = [...seen];

    // Büyük dosyalar hatadan sonra iner: başarısız çalışma ilerleme bildirmez
    pending.get('/assets/hdri/s.hdr')!.resolve();
    await flush();
    pending.get('/assets/models/a.glb')!.resolve();
    await flush();
    expect(seen).toEqual(afterError);
    expect(lib.getProgress()).toBe(70);

    // Yeniden deneme yalnızca başarısız dokuyu ister; inmiş olanlar tekrar istenmez
    const retrySeen: number[] = [];
    const retry = lib.load((p) => retrySeen.push(p));
    pending.get('/assets/textures/g.jpg')!.resolve();
    await retry;
    expect(retrySeen).toEqual([70, 100]);
    expect(calls.filter((u) => u === '/assets/hdri/s.hdr')).toHaveLength(1);
    expect(calls.filter((u) => u === '/assets/models/a.glb')).toHaveLength(1);
    expect(calls.filter((u) => u === '/assets/textures/g.jpg')).toHaveLength(2);
  });

  it('reuses still-downloading assets when retrying right after an error (no second request)', async () => {
    const { loaders, pending, calls, failNext } = controllableLoaders();
    failNext.add('/assets/textures/g.jpg');
    const lib = new AssetLibrary(MANIFEST, loaders);
    await lib.load().catch(() => undefined);
    // HDRI ve model hâlâ iniyor; hemen yeniden dene
    const retrySeen: number[] = [];
    const retry = lib.load((p) => retrySeen.push(p));
    expect(calls.filter((u) => u === '/assets/hdri/s.hdr')).toHaveLength(1);
    expect(calls.filter((u) => u === '/assets/models/a.glb')).toHaveLength(1);
    pending.get('/assets/hdri/s.hdr')!.resolve();
    pending.get('/assets/models/a.glb')!.resolve();
    pending.get('/assets/textures/g.jpg')!.resolve();
    const bundle = await retry;
    expect(bundle.has('sky')).toBe(true);
    expect(retrySeen[0]).toBe(0);
    expect(retrySeen[retrySeen.length - 1]).toBe(100);
    expect(calls).toHaveLength(MANIFEST.length + 1);
  });
});
