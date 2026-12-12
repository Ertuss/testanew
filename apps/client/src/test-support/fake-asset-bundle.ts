import * as THREE from 'three';
import { ASSET_MANIFEST, AssetBundle, type LoadedAsset, type LoadedModel } from '../assets.js';

/**
 * Testler için sentetik asset paketi (jsdom'da gerçek GLB/HDR çözülmez). Gerçek SWAT modelinin
 * yapısını taklit eder: `Swat` / `Swat_Black` / `Skin` malzemeli SkinnedMesh, 1,82 m boy,
 * `Idle` / `Walk` / `Run` / `Death` klipleri; silah modelleri iki malzemeli küçük gruplar.
 */
export const FAKE_CHARACTER_HEIGHT_M = 1.82;

function fakeCharacter(): LoadedModel {
  const root = new THREE.Group();
  root.name = 'CharacterArmature';
  const hips = new THREE.Bone();
  hips.name = 'Hips';
  const spine = new THREE.Bone();
  spine.name = 'Spine';
  spine.position.y = 0.9;
  hips.add(spine);
  const skeleton = new THREE.Skeleton([hips, spine]);

  const parts: Array<[string, number, number]> = [
    ['Swat', 0x474a51, 0.9],
    ['Swat_Black', 0x111111, 0.3],
    ['Skin', 0xd0a080, 1.6],
  ];
  for (const [name, color, y] of parts) {
    const geometry = new THREE.BoxGeometry(0.5, name === 'Skin' ? 0.44 : 0.9, 0.3);
    geometry.translate(0, y, 0);
    const count = geometry.getAttribute('position').count;
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(count * 4).fill(0), 4));
    geometry.setAttribute(
      'skinWeight',
      new THREE.Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)), 4),
    );
    const material = new THREE.MeshStandardMaterial({ name, color });
    const mesh = new THREE.SkinnedMesh(geometry, material);
    mesh.name = `${name}_Mesh`;
    mesh.add(hips);
    mesh.bind(skeleton);
    root.add(mesh);
  }
  // Boy: gerçek modelle aynı (0 → 1,82 m)
  const top = new THREE.Object3D();
  top.name = 'HeadTop';
  top.position.y = FAKE_CHARACTER_HEIGHT_M;
  root.add(top);
  const marker = new THREE.Mesh(
    new THREE.BoxGeometry(0.01, 0.01, 0.01),
    new THREE.MeshStandardMaterial({ name: 'Visor' }),
  );
  marker.position.y = FAKE_CHARACTER_HEIGHT_M - 0.005;
  root.add(marker);

  const clip = (name: string, duration: number) =>
    new THREE.AnimationClip(name, duration, [
      new THREE.NumberKeyframeTrack('Spine.position[y]', [0, duration], [0.9, 0.85]),
    ]);
  return {
    scene: root,
    animations: [clip('CharacterArmature|Idle', 2), clip('CharacterArmature|Walk', 1), clip('CharacterArmature|Run', 0.7), clip('CharacterArmature|Death', 1.2), clip('CharacterArmature|Run_Shoot', 0.7)],
  };
}

function fakeWeapon(name: string): LoadedModel {
  const group = new THREE.Group();
  group.name = name;
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.06, 0.2, 0.86),
    new THREE.MeshStandardMaterial({ name: `${name}-metal` }),
  );
  body.name = `${name}-body`;
  group.add(body);
  return { scene: group, animations: [] };
}

export function createFakeAssetBundle(): AssetBundle {
  const items = new Map<string, LoadedAsset>();
  for (const entry of ASSET_MANIFEST) {
    if (entry.kind === 'gltf') continue;
    const texture = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    texture.name = entry.id;
    if (entry.kind === 'hdr') texture.mapping = THREE.EquirectangularReflectionMapping;
    items.set(entry.id, texture);
  }
  items.set('character', fakeCharacter());
  items.set('weapon:AK-47', fakeWeapon('ak47-soviet'));
  items.set('weapon:M4', fakeWeapon('m4a1-nisu'));
  return new AssetBundle(items);
}
