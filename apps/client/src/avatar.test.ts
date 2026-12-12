// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TEAM_YAW, type PlayerSnapshot } from '@fps/shared';
import {
  AVATAR_CROSSFADE_SEC,
  AVATAR_HEIGHT_M,
  AVATAR_TEAM_TINT,
  AvatarRig,
  findClip,
  selectAvatarAnimation,
  TeamMaterials,
} from './avatar.js';
import { createFakeAssetBundle } from './test-support/fake-asset-bundle.js';

function makePlayer(overrides: Partial<PlayerSnapshot> & Pick<PlayerSnapshot, 'id' | 'team'>): PlayerSnapshot {
  return {
    nickname: overrides.id,
    weapon: overrides.team === 'red' ? 'AK-47' : 'M4',
    health: 100,
    position: { x: 0, y: 0, z: 0 },
    yawRad: DEFAULT_TEAM_YAW[overrides.team],
    pitchRad: 0,
    ammo: 30,
    maxAmmo: 30,
    reloading: false,
    alive: true,
    respawnAtMs: null,
    kills: 0,
    deaths: 0,
    ...overrides,
  };
}

function makeRig(id = 'p-1') {
  const bundle = createFakeAssetBundle();
  const template = bundle.model('character');
  const materials = new TeamMaterials(template.scene);
  return { rig: new AvatarRig(id, template, materials), materials, template };
}

/** Oyuncuyu `speed` m/s ile x ekseninde `seconds` boyunca 60 Hz adımlarla yürütür. */
function moveFor(rig: AvatarRig, player: PlayerSnapshot, speed: number, seconds: number): PlayerSnapshot {
  let p = player;
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    p = { ...p, position: { ...p.position, x: p.position.x + speed * dt } };
    rig.sync(p, dt);
    rig.advance(dt);
  }
  return p;
}

describe('selectAvatarAnimation (spec 0005 AC-2)', () => {
  it('picks idle / walk (quiet walk 3.25 m/s) / run (6.5 m/s) from speed and death when dead', () => {
    expect(selectAvatarAnimation(true, 0, null)).toBe('Idle');
    expect(selectAvatarAnimation(true, 0.1, null)).toBe('Idle');
    expect(selectAvatarAnimation(true, 3.25, null)).toBe('Walk');
    expect(selectAvatarAnimation(true, 6.5, null)).toBe('Run');
    expect(selectAvatarAnimation(false, 6.5, 'Run')).toBe('Death');
    expect(selectAvatarAnimation(true, Number.NaN, null)).toBe('Idle');
  });

  it('uses hysteresis so speeds hovering at a threshold do not flicker between clips', () => {
    expect(selectAvatarAnimation(true, 0.35, 'Idle')).toBe('Idle');
    expect(selectAvatarAnimation(true, 0.25, 'Walk')).toBe('Walk');
    expect(selectAvatarAnimation(true, 4.3, 'Walk')).toBe('Walk');
    expect(selectAvatarAnimation(true, 4.1, 'Run')).toBe('Run');
    expect(selectAvatarAnimation(true, 4.5, 'Walk')).toBe('Run');
    expect(selectAvatarAnimation(true, 0.1, 'Walk')).toBe('Idle');
  });

  it('finds clips with the glTF armature prefix', () => {
    const clips = [new THREE.AnimationClip('CharacterArmature|Walk', 1, []), new THREE.AnimationClip('Idle', 1, [])];
    expect(findClip(clips, 'Walk')?.name).toBe('CharacterArmature|Walk');
    expect(findClip(clips, 'Idle')?.name).toBe('Idle');
    expect(findClip(clips, 'Run')).toBeNull();
  });
});

describe('AvatarRig (spec 0005 AC-1, AC-2)', () => {
  it('is about 1.8 m tall, stands on the ground and faces the player yaw', () => {
    const { rig } = makeRig();
    rig.sync(makePlayer({ id: 'p-1', team: 'red', position: { x: 3, y: 0, z: -2 }, yawRad: 1.2 }), 0);
    rig.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rig.root);
    expect(box.max.y - box.min.y).toBeCloseTo(AVATAR_HEIGHT_M, 1);
    expect(box.min.y).toBeCloseTo(0, 1);
    expect(rig.root.position.x).toBe(3);
    expect(rig.root.rotation.y).toBeCloseTo(1.2, 6);
    // Model +Z'den oyun yönüne (-Z) çevrilir
    expect(rig.root.getObjectByName('avatar-model')!.rotation.y).toBeCloseTo(Math.PI, 6);
    rig.dispose();
  });

  it('tints the Swat material per team with two cached clones and never mutates the shared template', () => {
    const { materials, template } = makeRig();
    const templateMat = (template.scene.getObjectByName('Swat_Mesh') as THREE.Mesh).material as THREE.MeshStandardMaterial;
    const before = templateMat.color.getHex();
    const a = new AvatarRig('a', template, materials);
    const b = new AvatarRig('b', template, materials);
    const c = new AvatarRig('c', template, materials);
    a.sync(makePlayer({ id: 'a', team: 'red' }), 0);
    b.sync(makePlayer({ id: 'b', team: 'red' }), 0);
    c.sync(makePlayer({ id: 'c', team: 'blue' }), 0);
    const bodyMat = (rig: AvatarRig) =>
      (rig.root.getObjectByName('Swat_Mesh') as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(bodyMat(a)).toBe(bodyMat(b));
    expect(bodyMat(a)).not.toBe(bodyMat(c));
    expect(bodyMat(a).color.getHex()).toBe(AVATAR_TEAM_TINT.red);
    expect(bodyMat(c).color.getHex()).toBe(AVATAR_TEAM_TINT.blue);
    expect(templateMat.color.getHex()).toBe(before);
    // Kask/ten gibi diğer malzemeler paylaşılmaya devam eder
    const skin = (rig: AvatarRig) => (rig.root.getObjectByName('Skin_Mesh') as THREE.Mesh).material;
    expect(skin(a)).toBe(skin(c));

    // Takım değişimi: önbellekteki diğer klon kullanılır
    a.sync(makePlayer({ id: 'a', team: 'blue' }), 0);
    expect(bodyMat(a)).toBe(bodyMat(c));
    for (const r of [a, b, c]) r.dispose();
    materials.dispose();
  });

  it('plays idle at rest, walk at quiet-walk speed, run at full speed, with a 0.2 s cross-fade', () => {
    const { rig } = makeRig();
    let p = makePlayer({ id: 'p-1', team: 'blue' });
    rig.sync(p, 0);
    expect(rig.getClip()).toBe('Idle');

    p = moveFor(rig, p, 3.25, 0.6);
    expect(rig.getClip()).toBe('Walk');
    p = moveFor(rig, p, 6.5, 0.6);
    expect(rig.getClip()).toBe('Run');
    // Geçişin başında önceki klip hâlâ ağırlıklıdır (ani kesme yok), 0,2 s sonra tamamen yeni klip
    p = { ...p };
    rig.sync(p, 1 / 60); // durdu: hız düşmeye başlar
    p = moveFor(rig, p, 0, 1.2);
    expect(rig.getClip()).toBe('Idle');
    const idle = rig.getAction('Idle')!;
    expect(idle.getEffectiveWeight()).toBeCloseTo(1, 3);
    expect(AVATAR_CROSSFADE_SEC).toBe(0.2);
    rig.dispose();
  });

  it('cross-fades instead of cutting: right after a change both clips carry weight', () => {
    const { rig } = makeRig();
    let p = makePlayer({ id: 'p-1', team: 'red' });
    rig.sync(p, 0);
    rig.advance(0.5);
    p = moveFor(rig, p, 6.5, 0.12);
    expect(rig.getClip()).not.toBe('Idle');
    const idleWeight = rig.getAction('Idle')!.getEffectiveWeight();
    expect(idleWeight).toBeGreaterThan(0);
    expect(idleWeight).toBeLessThan(1);
    rig.dispose();
  });

  it('plays death once and holds the last pose, then returns to idle after respawn', () => {
    const { rig } = makeRig();
    let p = makePlayer({ id: 'p-1', team: 'red' });
    p = moveFor(rig, p, 6.5, 0.5);
    p = { ...p, alive: false, health: 0 };
    rig.sync(p, 1 / 60);
    expect(rig.getClip()).toBe('Death');
    const death = rig.getAction('Death')!;
    expect(death.loop).toBe(THREE.LoopOnce);
    expect(death.clampWhenFinished).toBe(true);
    for (let i = 0; i < 300; i += 1) {
      rig.sync(p, 1 / 60);
      rig.advance(1 / 60);
    }
    expect(rig.getClip()).toBe('Death');
    expect(death.time).toBeCloseTo(death.getClip().duration, 3); // son pozda kalır
    expect(rig.getSmoothedSpeed()).toBe(0);

    // Yeniden doğma: başka yere ışınlanır, hız sıfırlanır, idle
    p = { ...p, alive: true, health: 100, position: { x: -14, y: 0, z: 6 } };
    rig.sync(p, 1 / 60);
    expect(rig.getSmoothedSpeed()).toBe(0);
    expect(rig.getClip()).toBe('Idle');
    rig.dispose();
  });

  it('treats a large position jump as a teleport (no run burst)', () => {
    const { rig } = makeRig();
    const p = makePlayer({ id: 'p-1', team: 'blue' });
    rig.sync(p, 0);
    rig.sync({ ...p, position: { x: 10, y: 0, z: 0 } }, 1 / 60);
    expect(rig.getSmoothedSpeed()).toBe(0);
    expect(rig.getClip()).toBe('Idle');
    rig.dispose();
  });

  it('disposes only its own skeleton clones, never the shared template skeleton, geometry or materials (review L-1)', () => {
    const { rig, template } = makeRig();
    rig.sync(makePlayer({ id: 'p-1', team: 'red' }), 0);
    const own = new Set<THREE.Skeleton>();
    rig.root.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh) own.add(o.skeleton);
    });
    const shared = new Set<THREE.Skeleton>();
    const sharedGeo: THREE.BufferGeometry[] = [];
    template.scene.traverse((o) => {
      if (o instanceof THREE.SkinnedMesh) {
        shared.add(o.skeleton);
        sharedGeo.push(o.geometry);
      }
    });
    expect(own.size).toBe(3);
    for (const sk of own) expect(shared.has(sk)).toBe(false);

    const disposed: THREE.Skeleton[] = [];
    const spy = vi.spyOn(THREE.Skeleton.prototype, 'dispose').mockImplementation(function (this: THREE.Skeleton) {
      disposed.push(this);
    });
    const geoSpy = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    rig.dispose();
    expect(new Set(disposed)).toEqual(own);
    expect(geoSpy).not.toHaveBeenCalled();
    spy.mockRestore();
    geoSpy.mockRestore();
  });
});
