import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { PlayerSnapshot } from '@fps/shared';
import { ArenaSceneGraph, BLUE_TEAM_COLOR, RED_TEAM_COLOR } from './scene.js';

describe('ArenaSceneGraph (3D arena & player sync / AC-3)', () => {
  it('builds floor, 4 boundary walls, and red/blue spawn zones', () => {
    const graph = new ArenaSceneGraph();

    expect(graph.scene.getObjectByName('arena-floor')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-north')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-south')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-east')).toBeDefined();
    expect(graph.scene.getObjectByName('arena-wall-west')).toBeDefined();
    expect(graph.scene.getObjectByName('spawn-zone-red')).toBeDefined();
    expect(graph.scene.getObjectByName('spawn-zone-blue')).toBeDefined();

    graph.dispose();
  });

  it('syncs team-colored player markers and removes meshes when players leave or on dispose', () => {
    const graph = new ArenaSceneGraph();
    const players: PlayerSnapshot[] = [
      {
        id: 'p-red',
        nickname: 'Kirmizi1',
        team: 'red',
        weapon: 'AK-47',
        health: 100,
        position: { x: -14, y: 0, z: -6 },
      },
      {
        id: 'p-blue',
        nickname: 'Mavi1',
        team: 'blue',
        weapon: 'M4',
        health: 100,
        position: { x: 14, y: 0, z: -6 },
      },
    ];

    graph.syncPlayers(players);
    expect(graph.getPlayerMeshCount()).toBe(2);

    const redMesh = graph.getPlayerMesh('p-red');
    const blueMesh = graph.getPlayerMesh('p-blue');
    expect(redMesh).toBeDefined();
    expect(blueMesh).toBeDefined();

    expect((redMesh!.material as THREE.MeshStandardMaterial).color.getHex()).toBe(RED_TEAM_COLOR);
    expect((blueMesh!.material as THREE.MeshStandardMaterial).color.getHex()).toBe(BLUE_TEAM_COLOR);
    expect(redMesh!.position.x).toBe(-14);
    expect(blueMesh!.position.x).toBe(14);

    // One player leaves
    graph.syncPlayers([players[1]!]);
    expect(graph.getPlayerMeshCount()).toBe(1);
    expect(graph.getPlayerMesh('p-red')).toBeUndefined();
    expect(graph.getPlayerMesh('p-blue')).toBeDefined();

    // Dispose cleans remaining meshes
    graph.dispose();
    expect(graph.getPlayerMeshCount()).toBe(0);
  });
});
