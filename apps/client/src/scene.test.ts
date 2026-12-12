import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  applyRecoilShot,
  ARENA_OBSTACLES,
  createRecoilState,
  DEFAULT_TEAM_YAW,
  PLAYER_EYE_HEIGHT,
  type PlayerSnapshot,
  type RoomSnapshot,
} from '@fps/shared';
import { ArenaSceneGraph, BLUE_TEAM_COLOR, RED_TEAM_COLOR } from './scene.js';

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

    graph.dispose();
  });
});
