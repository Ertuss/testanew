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
import {
  ArenaSceneGraph,
  ArenaViewport,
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
