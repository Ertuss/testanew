import * as THREE from 'three';
import type { PlayerSnapshot, RoomSnapshot } from '@fps/shared';

export const RED_TEAM_COLOR = 0xef4444;
export const BLUE_TEAM_COLOR = 0x3b82f6;

/**
 * WebGL bağlamı gerektirmeyen saf Three.js 3B arena sahne grafiği.
 * Zemin, 4 sınır duvarı, Kırmızı/Mavi doğma bölgeleri, siperler ve oyuncu temsilleri.
 */
export class ArenaSceneGraph {
  readonly scene: THREE.Scene;
  private readonly staticDisposables: Array<{ dispose(): void }> = [];
  private readonly playerMeshes = new Map<string, THREE.Mesh>();

  constructor() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0f172a);

    const ambient = new THREE.AmbientLight(0xffffff, 0.75);
    const directional = new THREE.DirectionalLight(0xffffff, 0.9);
    directional.position.set(12, 22, 10);
    this.scene.add(ambient, directional);

    this.addStaticBox('arena-floor', [36, 0.4, 20], [0, -0.2, 0], 0x1e293b);
    this.addStaticBox('arena-wall-north', [36, 3.5, 0.6], [0, 1.75, -10.3], 0x334155);
    this.addStaticBox('arena-wall-south', [36, 3.5, 0.6], [0, 1.75, 10.3], 0x334155);
    this.addStaticBox('arena-wall-west', [0.6, 3.5, 20.6], [-18.3, 1.75, 0], 0x334155);
    this.addStaticBox('arena-wall-east', [0.6, 3.5, 20.6], [18.3, 1.75, 0], 0x334155);

    this.addStaticBox('spawn-zone-red', [6, 0.08, 16], [-14, 0.04, 0], 0x7f1d1d);
    this.addStaticBox('spawn-zone-blue', [6, 0.08, 16], [14, 0.04, 0], 0x1e3a8a);

    this.addStaticBox('arena-cover-center', [2.2, 2.2, 5], [0, 1.1, 0], 0x475569);
    this.addStaticBox('arena-cover-left', [2, 1.8, 3], [-6, 0.9, -4], 0x475569);
    this.addStaticBox('arena-cover-right', [2, 1.8, 3], [6, 0.9, 4], 0x475569);
  }

  syncPlayers(players: readonly PlayerSnapshot[]): void {
    const activeIds = new Set<string>();

    for (const player of players) {
      activeIds.add(player.id);
      let mesh = this.playerMeshes.get(player.id);
      const color = player.team === 'red' ? RED_TEAM_COLOR : BLUE_TEAM_COLOR;

      if (!mesh) {
        const geometry = new THREE.CapsuleGeometry(0.42, 1.0, 4, 8);
        const material = new THREE.MeshStandardMaterial({ color });
        mesh = new THREE.Mesh(geometry, material);
        mesh.name = `player-${player.id}`;
        this.scene.add(mesh);
        this.playerMeshes.set(player.id, mesh);
      } else {
        const mat = mesh.material;
        if (mat instanceof THREE.MeshStandardMaterial) {
          mat.color.setHex(color);
        }
      }

      mesh.position.set(player.position.x, player.position.y + 0.92, player.position.z);
    }

    for (const [id, mesh] of this.playerMeshes.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(mesh);
        mesh.geometry.dispose();
        if (Array.isArray(mesh.material)) {
          for (const m of mesh.material) m.dispose();
        } else {
          mesh.material.dispose();
        }
        this.playerMeshes.delete(id);
      }
    }
  }

  getPlayerMesh(playerId: string): THREE.Mesh | undefined {
    return this.playerMeshes.get(playerId);
  }

  getPlayerMeshCount(): number {
    return this.playerMeshes.size;
  }

  dispose(): void {
    this.syncPlayers([]);
    for (const resource of this.staticDisposables) {
      resource.dispose();
    }
    this.staticDisposables.length = 0;
  }

  private addStaticBox(
    name: string,
    size: readonly [number, number, number],
    pos: readonly [number, number, number],
    color: number,
  ): void {
    const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
    const material = new THREE.MeshStandardMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(pos[0], pos[1], pos[2]);
    this.scene.add(mesh);
    this.staticDisposables.push(geometry, material);
  }
}

export interface ArenaViewportOptions {
  readonly container: HTMLElement;
  readonly testMode: boolean;
}

/**
 * Tarayıcı GPU'su üzerinde (WebGL2) 3B arenayı çizer.
 * testMode açıkken sürekli animasyon döngüsü yerine tek kare deterministik çizim yapar.
 */
export class ArenaViewport {
  readonly graph: ArenaSceneGraph;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderer: THREE.WebGLRenderer | null;
  private rafId: number | null = null;
  private readonly handleResizeBound: () => void;

  constructor(private readonly options: ArenaViewportOptions) {
    this.graph = new ArenaSceneGraph();
    const width = Math.max(options.container.clientWidth || window.innerWidth, 1);
    const height = Math.max(options.container.clientHeight || window.innerHeight, 1);

    this.camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 120);
    this.camera.position.set(0, 17, 22);
    this.camera.lookAt(0, 0, 0);

    let createdRenderer: THREE.WebGLRenderer | null = null;
    try {
      createdRenderer = new THREE.WebGLRenderer({ antialias: !options.testMode });
      createdRenderer.setSize(width, height);
      createdRenderer.setPixelRatio(options.testMode ? 1 : Math.min(window.devicePixelRatio, 2));
      options.container.replaceChildren(createdRenderer.domElement);
    } catch {
      createdRenderer = null;
    }
    this.renderer = createdRenderer;

    this.handleResizeBound = () => this.handleResize();
    window.addEventListener('resize', this.handleResizeBound);

    this.renderOnce();
    if (!options.testMode && this.renderer) {
      this.startLoop();
    }
  }

  updateFromRoom(room: RoomSnapshot | null): void {
    this.graph.syncPlayers(room ? room.players : []);
    this.renderOnce();
  }

  renderOnce(): void {
    if (this.renderer) {
      this.renderer.render(this.graph.scene, this.camera);
    }
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResizeBound);
    this.graph.dispose();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
    }
  }

  private startLoop(): void {
    const tick = () => {
      this.renderOnce();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private handleResize(): void {
    if (!this.renderer) return;
    const width = Math.max(this.options.container.clientWidth || window.innerWidth, 1);
    const height = Math.max(this.options.container.clientHeight || window.innerHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.renderOnce();
  }
}
