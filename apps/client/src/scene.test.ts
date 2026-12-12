// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyRecoilShot,
  ARENA_OBSTACLES,
  createRecoilState,
  DEFAULT_TEAM_YAW,
  PLAYER_EYE_HEIGHT,
  type PlayerSnapshot,
  type RoomSnapshot,
} from '@fps/shared';
import { AVATAR_TEAM_TINT } from './avatar.js';
import { surfaceTextureId } from './assets.js';
import { SURFACE_SPECS } from './surfaces.js';
import { createFakeAssetBundle } from './test-support/fake-asset-bundle.js';
import {
  ArenaSceneGraph,
  ArenaViewport,
  ASSET_FOG_FAR,
  ASSET_FOG_NEAR,
  BLUE_TEAM_COLOR,
  COVER_COLOR,
  CRATE_COLOR,
  RED_TEAM_COLOR,
} from './scene.js';

function makePlayer(overrides: Partial<PlayerSnapshot> & Pick<PlayerSnapshot, 'id' | 'team'>): PlayerSnapshot {
  return {
    nickname: overrides.id,
    weapon: overrides.team === 'red' ? 'AK-47' : 'M4',
    health: 100,
    position: { x: overrides.team === 'red' ? -14 : 14, y: 0, z: -6 },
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

describe('ArenaSceneGraph (3D arena, first-person camera, weapon viewmodel / AC-3, AC-7)', () => {
  it('builds floor, 4 boundary walls, shared ARENA_OBSTACLES, and red/blue spawn zones', () => {
    const graph = new ArenaSceneGraph();

    expect(graph.scene.getObjectByName('arena-floor')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-north')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-south')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-east')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-west')).toBeDefined();
    expect(graph.scene.getObjectByName('spawn-zone-red')).toBeDefined();
    expect(graph.scene.getObjectByName('spawn-zone-blue')).toBeDefined();
    for (const box of ARENA_OBSTACLES) {
      expect(graph.scene.getObjectByName(box.id)).toBeDefined();
    }

    graph.dispose();
  });

  it('syncs team-colored player markers, hides local and dead players, and cleans up on dispose', () => {
    const graph = new ArenaSceneGraph();
    const players: PlayerSnapshot[] = [
      makePlayer({ id: 'p-red', team: 'red', position: { x: -14, y: 0, z: -6 } }),
      makePlayer({ id: 'p-blue', team: 'blue', position: { x: 14, y: 0, z: -6 } }),
    ];

    graph.syncPlayers(players, 'p-red');
    expect(graph.getPlayerMeshCount()).toBe(2);

    const redGroup = graph.getPlayerMesh('p-red')!;
    const blueGroup = graph.getPlayerMesh('p-blue')!;
    expect(redGroup.visible).toBe(false); // local player hidden in 1st-person view
    expect(blueGroup.visible).toBe(true);

    const redTorso = redGroup.getObjectByName('torso') as THREE.Mesh;
    const blueTorso = blueGroup.getObjectByName('torso') as THREE.Mesh;
    expect((redTorso.material as THREE.MeshStandardMaterial).color.getHex()).toBe(RED_TEAM_COLOR);
    expect((blueTorso.material as THREE.MeshStandardMaterial).color.getHex()).toBe(BLUE_TEAM_COLOR);
    expect(redGroup.position.x).toBe(-14);
    expect(blueGroup.position.x).toBe(14);

    // Dead enemy is hidden
    graph.syncPlayers([players[0]!, { ...players[1]!, alive: false, health: 0 }], 'p-red');
    expect(graph.getPlayerMesh('p-blue')?.visible).toBe(false);

    // One player leaves
    graph.syncPlayers([players[1]!], null);
    expect(graph.getPlayerMeshCount()).toBe(1);
    expect(graph.getPlayerMesh('p-red')).toBeUndefined();

    graph.dispose();
    expect(graph.getPlayerMeshCount()).toBe(0);
  });

  it('positions first-person camera at eye height, shows AK-47/M4 viewmodel, and applies recoil pitch (AC-3, AC-7)', () => {
    const graph = new ArenaSceneGraph();
    const redPlayer = makePlayer({ id: 'p-red', team: 'red', position: { x: -10, y: 0, z: -4 } });
    const bluePlayer = makePlayer({ id: 'p-blue', team: 'blue', position: { x: 10, y: 0, z: -4 } });
    const room: RoomSnapshot = {
      roomCode: 'FPS123',
      maxPlayers: 10,
      players: [redPlayer, bluePlayer],
      scores: { red: 0, blue: 0 },
      scoreLimit: 30,
      matchStatus: 'active',
      winnerTeam: null,
      matchResetAtMs: null,
      serverTimeMs: 1000,
      killFeed: [],
    };

    const recoil = applyRecoilShot('AK-47', createRecoilState());
    graph.syncFirstPersonView(room, {
      localPlayerId: 'p-red',
      yawRad: DEFAULT_TEAM_YAW.red,
      pitchRad: 0,
      recoil,
    });

    expect(graph.camera.position.x).toBe(-10);
    expect(graph.camera.position.y).toBe(PLAYER_EYE_HEIGHT);
    expect(graph.camera.position.z).toBe(-4);
    expect(graph.camera.rotation.x).toBeCloseTo(recoil.pitchRad, 5);
    expect(graph.getActiveWeaponViewmodel()).toBe('AK-47');

    // Switch to blue player -> M4 viewmodel shown
    graph.syncFirstPersonView(room, {
      localPlayerId: 'p-blue',
      yawRad: DEFAULT_TEAM_YAW.blue,
      pitchRad: 0,
      recoil: createRecoilState(),
    });
    expect(graph.getActiveWeaponViewmodel()).toBe('M4');

    // Predicted local position overrides raw snapshot position for smooth 120 FPS camera (Spec 0003 AC-2)
    graph.syncFirstPersonView(room, {
      localPlayerId: 'p-red',
      yawRad: DEFAULT_TEAM_YAW.red,
      pitchRad: 0,
      recoil: createRecoilState(),
      predictedPosition: { x: -9.25, y: 0, z: -3.5 },
    });
    expect(graph.camera.position.x).toBeCloseTo(-9.25, 5);
    expect(graph.camera.position.y).toBe(PLAYER_EYE_HEIGHT);
    expect(graph.camera.position.z).toBeCloseTo(-3.5, 5);

    graph.dispose();
  });
});

function createFakeRenderer(): {
  renderer: THREE.WebGLRenderer;
  renderCount: () => number;
} {
  let renders = 0;
  const canvas = document.createElement('canvas');
  const fake = {
    domElement: canvas,
    setSize: vi.fn(),
    setPixelRatio: vi.fn(),
    render: vi.fn(() => {
      renders += 1;
    }),
    dispose: vi.fn(),
    shadowMap: { enabled: false, type: THREE.PCFShadowMap },
  } as unknown as THREE.WebGLRenderer;

  return { renderer: fake, renderCount: () => renders };
}

describe('ArenaViewport (120 FPS cap, testMode, prefers-reduced-motion / Spec 0003 AC-1, AC-3, AC-8)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('disables continuous rAF loop when testMode=true or reducedMotion=true (AC-8)', () => {
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
    const container1 = document.createElement('div');
    const fake1 = createFakeRenderer();
    const vpTest = new ArenaViewport({
      container: container1,
      testMode: true,
      createRenderer: () => fake1.renderer,
    });
    expect(vpTest.isLoopRunning()).toBe(false);
    expect(fake1.renderCount()).toBe(1);
    expect(rafSpy).not.toHaveBeenCalled();
    vpTest.dispose();

    const container2 = document.createElement('div');
    const fake2 = createFakeRenderer();
    const vpReduced = new ArenaViewport({
      container: container2,
      testMode: false,
      reducedMotion: true,
      createRenderer: () => fake2.renderer,
    });
    expect(vpReduced.isLoopRunning()).toBe(false);
    expect(fake2.renderCount()).toBe(1);
    expect(rafSpy).not.toHaveBeenCalled();
    vpReduced.dispose();
  });

  it('paces 240 Hz rAF ticks down to <= 120 FPS and reports FPS updates (AC-1)', () => {
    const raf: { cb: FrameRequestCallback | null } = { cb: null };
    let nextId = 1;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      raf.cb = cb;
      return nextId++;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
      raf.cb = null;
    });

    const container = document.createElement('div');
    const fake = createFakeRenderer();
    const reportedFps: number[] = [];
    let onFrameCalls = 0;

    const viewport = new ArenaViewport({
      container,
      testMode: false,
      onFrame: () => {
        onFrameCalls += 1;
      },
      onFpsChange: (fps) => {
        reportedFps.push(fps);
      },
      createRenderer: () => fake.renderer,
    });

    expect(viewport.isLoopRunning()).toBe(true);
    const rendersAfterBoot = fake.renderCount();

    // Simulate 1 second of 240 Hz rAF callbacks (4.167 ms step)
    const stepMs = 1000 / 240;
    for (let i = 0; i < 240; i++) {
      const cb = raf.cb;
      raf.cb = null;
      cb?.(i * stepMs);
    }

    const loopRenders = fake.renderCount() - rendersAfterBoot;
    expect(onFrameCalls).toBe(loopRenders);
    expect(loopRenders).toBeGreaterThanOrEqual(115);
    expect(loopRenders).toBeLessThanOrEqual(121);
    expect(reportedFps.length).toBeGreaterThan(0);
    for (const fps of reportedFps) {
      expect(fps).toBeLessThanOrEqual(120);
    }

    // Interpolated remote player positions apply cleanly via syncRenderedFrame (AC-3)
    const interpolatedEnemy = makePlayer({
      id: 'p-blue',
      team: 'blue',
      position: { x: 11.5, y: 0, z: -5.2 },
      yawRad: 0.75,
    });
    viewport.syncRenderedFrame([interpolatedEnemy], null, {
      localPlayerId: 'p-red',
      yawRad: 0,
      pitchRad: 0,
      recoil: createRecoilState(),
    });
    expect(viewport.graph.getPlayerMesh('p-blue')?.position.x).toBeCloseTo(11.5, 5);
    expect(viewport.graph.getPlayerMesh('p-blue')?.rotation.y).toBeCloseTo(0.75, 5);

    viewport.dispose();
    expect(viewport.isLoopRunning()).toBe(false);
  });

  it('draws standable crates distinctly from covers and raises the camera with the player height (spec 0004 AC-4, AC-5)', () => {
    const graph = new ArenaSceneGraph();
    const crates = ARENA_OBSTACLES.filter((b) => b.standable);
    expect(crates.length).toBeGreaterThan(0);
    for (const box of ARENA_OBSTACLES) {
      const mesh = graph.scene.getObjectByName(box.id) as THREE.Mesh;
      expect(mesh.position.y).toBeCloseTo(box.center.y, 6);
      const color = (mesh.material as THREE.MeshStandardMaterial).color.getHex();
      expect(color).toBe(box.standable ? CRATE_COLOR : COVER_COLOR);
    }

    const room: RoomSnapshot = {
      roomCode: 'JMP123',
      maxPlayers: 10,
      players: [makePlayer({ id: 'p-red', team: 'red', position: { x: -10, y: 0.9, z: 1 } })],
      scores: { red: 0, blue: 0 },
      scoreLimit: 30,
      matchStatus: 'active',
      winnerTeam: null,
      matchResetAtMs: null,
      serverTimeMs: 1000,
      killFeed: [],
    };
    graph.syncFirstPersonView(room, {
      localPlayerId: 'p-red',
      yawRad: 0,
      pitchRad: 0,
      recoil: createRecoilState(),
    });
    expect(graph.camera.position.y).toBeCloseTo(0.9 + PLAYER_EYE_HEIGHT, 6);

    graph.syncFirstPersonView(room, {
      localPlayerId: 'p-red',
      yawRad: 0,
      pitchRad: 0,
      recoil: createRecoilState(),
      predictedPosition: { x: -10, y: 1.4, z: 1 },
    });
    expect(graph.camera.position.y).toBeCloseTo(1.4 + PLAYER_EYE_HEIGHT, 6);

    // Uzak oyuncu işaretçisi gerçek yükseklikte çizilir
    graph.syncPlayers([makePlayer({ id: 'p-blue', team: 'blue', position: { x: 10, y: 0.7, z: -6 } })], 'p-red');
    expect(graph.getPlayerMesh('p-blue')?.position.y).toBeCloseTo(0.7, 6);
    graph.dispose();
  });
});

function makeRoom(players: readonly PlayerSnapshot[]): RoomSnapshot {
  return {
    roomCode: 'AST123',
    maxPlayers: 10,
    players,
    scores: { red: 0, blue: 0 },
    scoreLimit: 30,
    matchStatus: 'active',
    winnerTeam: null,
    matchResetAtMs: null,
    serverTimeMs: 1000,
    killFeed: [],
  };
}

function bodyMaterial(group: THREE.Object3D): THREE.MeshStandardMaterial {
  return (group.getObjectByName('Swat_Mesh') as THREE.Mesh).material as THREE.MeshStandardMaterial;
}

describe('ArenaSceneGraph with real assets (spec 0005 AC-1, AC-3, AC-4, AC-5)', () => {
  it('textures the same layout: every box keeps its position and size and gets its theme D PBR surface', () => {
    const graph = new ArenaSceneGraph();
    const bundle = createFakeAssetBundle();
    const before = new Map(
      ['arena-floor', 'arena-wall-north', 'spawn-zone-red', ...ARENA_OBSTACLES.map((b) => b.id)].map((name) => {
        const mesh = graph.scene.getObjectByName(name) as THREE.Mesh;
        return [name, { pos: mesh.position.clone(), params: { ...(mesh.geometry as THREE.BoxGeometry).parameters } }];
      }),
    );
    graph.applyAssets(bundle);
    expect(graph.hasAssets()).toBe(true);

    for (const [name, prev] of before) {
      const mesh = graph.scene.getObjectByName(name) as THREE.Mesh;
      expect(mesh.position.equals(prev.pos)).toBe(true);
      expect((mesh.geometry as THREE.BoxGeometry).parameters).toEqual(prev.params);
    }
    for (const box of ARENA_OBSTACLES) {
      const mesh = graph.scene.getObjectByName(box.id) as THREE.Mesh;
      expect(mesh.position.x).toBe(box.center.x);
      expect(mesh.position.z).toBe(box.center.z);
      const kind = box.standable ? 'crate' : 'cover';
      const material = mesh.material as THREE.MeshStandardMaterial;
      expect(material.map).toBe(bundle.texture(surfaceTextureId(SURFACE_SPECS[kind].slug, 'diff')));
      expect(material.normalMap).not.toBeNull();
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
    }
    const floor = graph.scene.getObjectByName('arena-floor') as THREE.Mesh;
    expect((floor.material as THREE.MeshStandardMaterial).map).toBe(
      bundle.texture(surfaceTextureId('gravel_concrete_03', 'diff')),
    );
    expect(floor.receiveShadow).toBe(true);
    const wall = graph.scene.getObjectByName('arena-wall-west') as THREE.Mesh;
    expect((wall.material as THREE.MeshStandardMaterial).map).toBe(
      bundle.texture(surfaceTextureId('concrete_block_wall', 'diff')),
    );
    graph.dispose();
  });

  it('uses the HDRI as background and environment, a shadow-casting sun covering the arena and sky-tone fog', () => {
    const graph = new ArenaSceneGraph();
    const bundle = createFakeAssetBundle();
    graph.applyAssets(bundle);
    expect(graph.scene.background).toBe(bundle.texture('sky'));
    expect(graph.scene.environment).toBe(bundle.texture('sky'));
    const fog = graph.scene.fog as THREE.Fog;
    expect(fog.near).toBe(ASSET_FOG_NEAR);
    expect(fog.far).toBe(ASSET_FOG_FAR);
    expect(ASSET_FOG_NEAR).toBeGreaterThanOrEqual(40);
    expect(ASSET_FOG_FAR).toBeLessThanOrEqual(90);

    const suns: THREE.DirectionalLight[] = [];
    graph.scene.traverse((o) => {
      if (o instanceof THREE.DirectionalLight) suns.push(o);
    });
    expect(suns).toHaveLength(1);
    const cam = suns[0]!.shadow.camera;
    expect(suns[0]!.castShadow).toBe(true);
    expect(cam.left).toBeLessThanOrEqual(-18);
    expect(cam.right).toBeGreaterThanOrEqual(18);
    expect(cam.bottom).toBeLessThanOrEqual(-10);
    expect(cam.top).toBeGreaterThanOrEqual(10);
    graph.dispose();
  });

  it('rebuilds players as ~1.8 m SWAT avatars with clearly different team tints, hides only the local body and keeps the dead visible', () => {
    const graph = new ArenaSceneGraph();
    const red = makePlayer({ id: 'p-red', team: 'red', position: { x: -10, y: 0, z: 0 } });
    const blue = makePlayer({ id: 'p-blue', team: 'blue', position: { x: 10, y: 0, z: 0 }, yawRad: 0.6 });
    graph.syncPlayers([red, blue], 'p-red');
    expect(graph.getPlayerMesh('p-blue')!.getObjectByName('torso')).toBeDefined();

    graph.applyAssets(createFakeAssetBundle());
    const blueGroup = graph.getPlayerMesh('p-blue')!;
    expect(blueGroup.getObjectByName('torso')).toBeUndefined();
    expect(blueGroup.getObjectByName('avatar-model')).toBeDefined();
    expect(blueGroup.rotation.y).toBeCloseTo(0.6, 6);
    blueGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(blueGroup);
    expect(box.max.y - box.min.y).toBeCloseTo(1.8, 1);
    expect(graph.getPlayerMesh('p-red')!.visible).toBe(false);
    expect(blueGroup.visible).toBe(true);
    expect(bodyMaterial(graph.getPlayerMesh('p-red')!).color.getHex()).toBe(AVATAR_TEAM_TINT.red);
    expect(bodyMaterial(blueGroup).color.getHex()).toBe(AVATAR_TEAM_TINT.blue);
    expect(AVATAR_TEAM_TINT.red).not.toBe(AVATAR_TEAM_TINT.blue);
    // Karakterler gölge atar ve alır (AC-5, verify round 1 L-1)
    const avatarMeshes: THREE.Mesh[] = [];
    blueGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) avatarMeshes.push(o);
    });
    expect(avatarMeshes.length).toBeGreaterThan(0);
    for (const mesh of avatarMeshes) {
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
    }

    graph.syncPlayers([red, { ...blue, alive: false, health: 0 }], 'p-red', 1 / 60);
    expect(graph.getPlayerMesh('p-blue')!.visible).toBe(true);
    expect(graph.getAvatarRig('p-blue')!.getClip()).toBe('Death');

    graph.syncPlayers([red], 'p-red');
    expect(graph.getPlayerMesh('p-blue')).toBeUndefined();
    graph.dispose();
    expect(graph.getPlayerMeshCount()).toBe(0);
  });

  it('shows the GLB AK for red and the GLB M4 for blue, keeps recoil, and hides the weapon when dead', () => {
    const graph = new ArenaSceneGraph();
    graph.applyAssets(createFakeAssetBundle());
    const red = makePlayer({ id: 'p-red', team: 'red' });
    const blue = makePlayer({ id: 'p-blue', team: 'blue' });
    const room = makeRoom([red, blue]);
    const rig = graph.camera.getObjectByName('weapon-rig')!;
    const ak = graph.camera.getObjectByName('weapon-viewmodel-AK-47')!;
    const m4 = graph.camera.getObjectByName('weapon-viewmodel-M4')!;
    expect(ak.getObjectByName('ak47-soviet')).toBeDefined();
    expect(m4.getObjectByName('m4a1-nisu')).toBeDefined();

    graph.syncFirstPersonView(room, { localPlayerId: 'p-red', yawRad: 0, pitchRad: 0, recoil: createRecoilState() });
    expect(graph.getActiveWeaponViewmodel()).toBe('AK-47');
    expect(ak.visible).toBe(true);
    expect(m4.visible).toBe(false);
    const restZ = rig.position.z;
    graph.syncFirstPersonView(room, {
      localPlayerId: 'p-red',
      yawRad: 0,
      pitchRad: 0,
      recoil: applyRecoilShot('AK-47', createRecoilState()),
    });
    expect(rig.position.z).toBeGreaterThan(restZ);
    expect(rig.rotation.x).toBeGreaterThan(0);

    graph.syncFirstPersonView(room, { localPlayerId: 'p-blue', yawRad: 0, pitchRad: 0, recoil: createRecoilState() });
    expect(graph.getActiveWeaponViewmodel()).toBe('M4');
    expect(m4.visible).toBe(true);
    expect(ak.visible).toBe(false);

    // Duraklatma ve maç sonunda silah gizlenir (verify round 1 M-1)
    graph.syncFirstPersonView(room, {
      localPlayerId: 'p-blue',
      yawRad: 0,
      pitchRad: 0,
      recoil: createRecoilState(),
      paused: true,
    });
    expect(graph.getActiveWeaponViewmodel()).toBeNull();
    expect(rig.visible).toBe(false);
    graph.syncFirstPersonView({ ...room, matchStatus: 'match_end', winnerTeam: 'red' }, {
      localPlayerId: 'p-red',
      yawRad: 0,
      pitchRad: 0,
      recoil: createRecoilState(),
    });
    expect(graph.getActiveWeaponViewmodel()).toBeNull();
    expect(rig.visible).toBe(false);
    // Oyuna dönünce yeniden görünür
    graph.syncFirstPersonView(room, { localPlayerId: 'p-red', yawRad: 0, pitchRad: 0, recoil: createRecoilState() });
    expect(graph.getActiveWeaponViewmodel()).toBe('AK-47');
    expect(rig.visible).toBe(true);

    graph.syncFirstPersonView(makeRoom([red, { ...blue, alive: false, health: 0 }]), {
      localPlayerId: 'p-blue',
      yawRad: 0,
      pitchRad: 0,
      recoil: createRecoilState(),
    });
    expect(graph.getActiveWeaponViewmodel()).toBeNull();
    graph.dispose();
  });

  it('ArenaViewport.applyAssets turns on shadows only when the renderer has a shadow map, and advances avatars with frame time (0 in static mode)', () => {
    const fake = createFakeRenderer();
    const viewport = new ArenaViewport({
      container: document.createElement('div'),
      testMode: true,
      createRenderer: () => fake.renderer,
    });
    const renders = fake.renderCount();
    viewport.applyAssets(createFakeAssetBundle());
    expect(fake.renderer.shadowMap.enabled).toBe(true);
    expect(fake.renderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(fake.renderCount()).toBe(renders + 1);

    const blue = makePlayer({ id: 'p-blue', team: 'blue' });
    viewport.syncRenderedFrame([blue], null, { localPlayerId: null, yawRad: 0, pitchRad: 0, recoil: createRecoilState() });
    const idle = viewport.graph.getAvatarRig('p-blue')!.getAction('Idle')!;
    viewport.syncRenderedFrame([blue], null, { localPlayerId: null, yawRad: 0, pitchRad: 0, recoil: createRecoilState() });
    expect(idle.time).toBe(0); // statik mod: poz uygulanır, zaman ilerlemez

    // Statik modda (reduced-motion) ölüm geçişi beklemeden uygulanır: Death tam ağırlıkta, son pozda (review M-1)
    viewport.syncRenderedFrame([{ ...blue, alive: false, health: 0 }], null, {
      localPlayerId: null,
      yawRad: 0,
      pitchRad: 0,
      recoil: createRecoilState(),
    });
    const rig = viewport.graph.getAvatarRig('p-blue')!;
    const death = rig.getAction('Death')!;
    expect(rig.getClip()).toBe('Death');
    expect(death.getEffectiveWeight()).toBe(1);
    expect(death.time).toBeCloseTo(death.getClip().duration, 6);
    expect(idle.isRunning()).toBe(false);
    expect(viewport.graph.getPlayerMesh('p-blue')!.visible).toBe(true);
    viewport.dispose();

    // shadowMap olmayan renderer çökmeden çalışır
    const bare = createFakeRenderer();
    delete (bare.renderer as unknown as { shadowMap?: unknown }).shadowMap;
    const vp2 = new ArenaViewport({
      container: document.createElement('div'),
      testMode: true,
      createRenderer: () => bare.renderer,
    });
    expect(() => vp2.applyAssets(createFakeAssetBundle())).not.toThrow();
    vp2.dispose();
  });

  it('keeps the asset-less (testMode) look unchanged when no assets are applied', () => {
    const graph = new ArenaSceneGraph();
    expect(graph.hasAssets()).toBe(false);
    expect(graph.scene.background).toBeInstanceOf(THREE.Color);
    expect(graph.scene.environment).toBeNull();
    graph.dispose();
  });
});
