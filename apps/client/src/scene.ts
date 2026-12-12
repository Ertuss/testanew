import * as THREE from 'three';
import {
  ARENA_HALF_DEPTH,
  ARENA_HALF_WIDTH,
  ARENA_OBSTACLES,
  ARENA_WALL_HEIGHT,
  clampPitch,
  PLAYER_EYE_HEIGHT,
  type PlayerSnapshot,
  type RecoilState,
  type RoomSnapshot,
  type Vec3,
  type WeaponId,
} from '@fps/shared';
import { FramePacer, MAX_FPS } from './motion.js';

export const RED_TEAM_COLOR = 0xef4444;
export const BLUE_TEAM_COLOR = 0x3b82f6;

export interface FirstPersonViewState {
  readonly localPlayerId: string | null;
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly recoil: RecoilState;
  readonly predictedPosition?: Vec3 | null;
}


export const COVER_COLOR = 0x475569;
export const CRATE_COLOR = 0x8b5a2b;
/**
 * WebGL bağlamı gerektirmeyen saf Three.js 3B arena sahne grafiği.
 * Ortak ARENA_OBSTACLES geometrisini, 1. şahıs kamerasını ve AK-47/M4 silah modelini yönetir.
 */
export class ArenaSceneGraph {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private readonly staticDisposables: Array<{ dispose(): void }> = [];
  private readonly playerGroups = new Map<string, THREE.Group>();
  private readonly weaponRig: THREE.Group;
  private readonly akModel: THREE.Group;
  private readonly m4Model: THREE.Group;
  private activeWeaponId: WeaponId | null = null;

  constructor(aspect = 16 / 9) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b1120);
    this.scene.fog = new THREE.Fog(0x0b1120, 26, 56);

    this.camera = new THREE.PerspectiveCamera(75, aspect, 0.08, 120);
    this.camera.rotation.order = 'YXZ';
    this.setLobbyCamera();
    this.scene.add(this.camera);

    const hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    const sun = new THREE.DirectionalLight(0xfffbeb, 1.1);
    sun.position.set(14, 24, 12);
    this.scene.add(hemi, sun);

    const width = ARENA_HALF_WIDTH * 2;
    const depth = ARENA_HALF_DEPTH * 2;
    this.addStaticBox('arena-floor', [width, 0.4, depth], [0, -0.2, 0], 0x1e293b);

    // Taktiksel merkez çizgisi ve zemin kılavuzları
    this.addStaticBox('arena-midline', [0.18, 0.02, depth], [0, 0.01, 0], 0x475569);

    this.addStaticBox(
      'arena-wall-north',
      [width, ARENA_WALL_HEIGHT, 0.6],
      [0, ARENA_WALL_HEIGHT / 2, -(ARENA_HALF_DEPTH + 0.3)],
      0x334155,
    );
    this.addStaticBox(
      'arena-wall-south',
      [width, ARENA_WALL_HEIGHT, 0.6],
      [0, ARENA_WALL_HEIGHT / 2, ARENA_HALF_DEPTH + 0.3],
      0x334155,
    );
    this.addStaticBox(
      'arena-wall-west',
      [0.6, ARENA_WALL_HEIGHT, depth + 0.6],
      [-(ARENA_HALF_WIDTH + 0.3), ARENA_WALL_HEIGHT / 2, 0],
      0x334155,
    );
    this.addStaticBox(
      'arena-wall-east',
      [0.6, ARENA_WALL_HEIGHT, depth + 0.6],
      [ARENA_HALF_WIDTH + 0.3, ARENA_WALL_HEIGHT / 2, 0],
      0x334155,
    );

    this.addStaticBox('spawn-zone-red', [6, 0.06, 16], [-14, 0.03, 0], 0x7f1d1d);
    this.addStaticBox('spawn-zone-blue', [6, 0.06, 16], [14, 0.03, 0], 0x1e3a8a);

    // Ortak sunucu-istemci siper kutuları ve alçak kasalar (packages/shared ARENA_OBSTACLES);
    // üstünde durulabilen kasalar ahşap tonuyla siperlerden ayrılır.
    for (const box of ARENA_OBSTACLES) {
      this.addStaticBox(
        box.id,
        [box.size.x, box.size.y, box.size.z],
        [box.center.x, box.center.y, box.center.z],
        box.standable ? CRATE_COLOR : COVER_COLOR,
      );
    }

    // 1. şahıs silah modeli tutucusu (kameraya bağlı)
    this.weaponRig = new THREE.Group();
    this.weaponRig.name = 'weapon-rig';
    this.weaponRig.position.set(0.26, -0.24, -0.45);
    this.weaponRig.visible = false;

    this.akModel = this.buildAk47Viewmodel();
    this.m4Model = this.buildM4Viewmodel();
    this.akModel.visible = false;
    this.m4Model.visible = false;
    this.weaponRig.add(this.akModel, this.m4Model);
    this.camera.add(this.weaponRig);
  }

  syncPlayers(players: readonly PlayerSnapshot[], localPlayerId: string | null = null): void {
    const activeIds = new Set<string>();

    for (const player of players) {
      activeIds.add(player.id);
      let group = this.playerGroups.get(player.id);
      const color = player.team === 'red' ? RED_TEAM_COLOR : BLUE_TEAM_COLOR;

      if (!group) {
        group = this.createPlayerAvatar(player.id, color);
        this.scene.add(group);
        this.playerGroups.set(player.id, group);
      } else {
        const torso = group.getObjectByName('torso');
        if (torso instanceof THREE.Mesh && torso.material instanceof THREE.MeshStandardMaterial) {
          torso.material.color.setHex(color);
        }
      }

      group.position.set(player.position.x, player.position.y, player.position.z);
      group.rotation.y = player.yawRad;
      // Yerel oyuncunun kendi gövdesi ve ölü oyuncular gizlenir
      group.visible = player.alive && player.id !== localPlayerId;
    }

    for (const [id, group] of this.playerGroups.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(group);
        this.disposeObject3D(group);
        this.playerGroups.delete(id);
      }
    }
  }

  syncFirstPersonView(room: RoomSnapshot | null, view: FirstPersonViewState): void {
    if (!room || !view.localPlayerId) {
      this.setLobbyCamera();
      this.weaponRig.visible = false;
      this.activeWeaponId = null;
      return;
    }

    const self = room.players.find((p) => p.id === view.localPlayerId);
    if (!self) {
      this.setLobbyCamera();
      this.weaponRig.visible = false;
      this.activeWeaponId = null;
      return;
    }

    if (!self.alive) {
      // Ölü oyuncu için yüksekten kısa ölüm kamerası
      this.camera.position.set(self.position.x, 4.2, self.position.z + 3.2);
      this.camera.lookAt(self.position.x, 0.5, self.position.z);
      this.weaponRig.visible = false;
      this.activeWeaponId = null;
      return;
    }

    const camPos = view.predictedPosition ?? self.position;
    // Kamera gerçek yüksekliği izler: zıplama, kasa üstü, düşme (spec 0004 AC-5)
    this.camera.position.set(camPos.x, camPos.y + PLAYER_EYE_HEIGHT, camPos.z);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = view.yawRad + view.recoil.yawRad;
    this.camera.rotation.x = clampPitch(view.pitchRad + view.recoil.pitchRad);
    this.camera.rotation.z = 0;

    // 1. şahıs silah modeli + geri tepme tepkisi
    this.weaponRig.visible = true;
    this.activeWeaponId = self.weapon;
    this.akModel.visible = self.weapon === 'AK-47';
    this.m4Model.visible = self.weapon === 'M4';

    const kickRatio = Math.min(1, view.recoil.pitchRad / 0.25);
    this.weaponRig.position.set(0.26, -0.24 - kickRatio * 0.02, -0.45 + kickRatio * 0.08);
    this.weaponRig.rotation.x = kickRatio * 0.18;
  }

  getActiveWeaponViewmodel(): WeaponId | null {
    return this.weaponRig.visible ? this.activeWeaponId : null;
  }

  getPlayerMesh(playerId: string): THREE.Object3D | undefined {
    return this.playerGroups.get(playerId);
  }

  getPlayerMeshCount(): number {
    return this.playerGroups.size;
  }

  dispose(): void {
    this.syncPlayers([]);
    for (const resource of this.staticDisposables) {
      resource.dispose();
    }
    this.staticDisposables.length = 0;
  }

  private setLobbyCamera(): void {
    this.camera.position.set(0, 15, 20);
    this.camera.lookAt(0, 0, 0);
  }

  private createPlayerAvatar(playerId: string, teamColor: number): THREE.Group {
    const group = new THREE.Group();
    group.name = `player-${playerId}`;

    const torsoGeo = new THREE.CapsuleGeometry(0.36, 0.72, 4, 8);
    const torsoMat = new THREE.MeshStandardMaterial({ color: teamColor });
    const torso = new THREE.Mesh(torsoGeo, torsoMat);
    torso.name = 'torso';
    torso.position.y = 0.85;

    const headGeo = new THREE.SphereGeometry(0.24, 10, 10);
    const headMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0 });
    const head = new THREE.Mesh(headGeo, headMat);
    head.name = 'head';
    head.position.y = 1.58;

    const visorGeo = new THREE.BoxGeometry(0.3, 0.1, 0.14);
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x0f172a });
    const visor = new THREE.Mesh(visorGeo, visorMat);
    visor.position.set(0, 1.59, -0.2);

    group.add(torso, head, visor);
    return group;
  }

  private buildAk47Viewmodel(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'weapon-viewmodel-AK-47';
    // Gövde (koyu çelik), ahşap el kundağı, kavisli şarjör, uzun namlu
    group.add(
      this.makeWeaponPart([0.07, 0.08, 0.36], [0, 0, 0], 0x1f2937),
      this.makeWeaponPart([0.065, 0.06, 0.24], [0, -0.005, -0.28], 0x92400e),
      this.makeWeaponPart([0.025, 0.025, 0.26], [0, 0.015, -0.5], 0x111827),
      this.makeWeaponPart([0.045, 0.16, 0.08], [0, -0.11, -0.06], 0x78350f, 0.22),
      this.makeWeaponPart([0.05, 0.07, 0.18], [0, -0.02, 0.24], 0x92400e),
    );
    return group;
  }

  private buildM4Viewmodel(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'weapon-viewmodel-M4';
    // Taktiksel mat siyah gövde, raylı el kundağı, üst nişangâh, düz şarjör, susturuculu namlu
    group.add(
      this.makeWeaponPart([0.068, 0.08, 0.34], [0, 0, 0], 0x0f172a),
      this.makeWeaponPart([0.06, 0.065, 0.26], [0, 0, -0.28], 0x334155),
      this.makeWeaponPart([0.03, 0.03, 0.28], [0, 0.005, -0.52], 0x1e293b),
      this.makeWeaponPart([0.042, 0.14, 0.07], [0, -0.1, -0.05], 0x1e293b, 0.05),
      this.makeWeaponPart([0.04, 0.05, 0.12], [0, 0.06, -0.02], 0x475569),
    );
    return group;
  }

  private makeWeaponPart(
    size: readonly [number, number, number],
    pos: readonly [number, number, number],
    color: number,
    rotX = 0,
  ): THREE.Mesh {
    const geo = new THREE.BoxGeometry(size[0], size[1], size[2]);
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.35 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.x = rotX;
    this.staticDisposables.push(geo, mat);
    return mesh;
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

  private disposeObject3D(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.geometry.dispose();
        if (Array.isArray(child.material)) {
          for (const m of child.material) m.dispose();
        } else {
          child.material.dispose();
        }
      }
    });
  }
}

export interface ArenaViewportOptions {
  readonly container: HTMLElement;
  readonly testMode: boolean;
  readonly reducedMotion?: boolean;
  readonly maxFps?: number;
  readonly onFrame?: (elapsedMs: number) => void;
  readonly onFpsChange?: (fps: number) => void;
  readonly createRenderer?: (antialias: boolean) => THREE.WebGLRenderer | null;
}

/**
 * Tarayıcı GPU'su üzerinde (WebGL2) 3B arenayı ve 1. şahıs silahı en fazla 120 FPS hızda çizer.
 * testMode veya prefers-reduced-motion açıkken sürekli animasyon döngüsü yerine tek kare deterministik çizim yapar.
 */
export class ArenaViewport {
  readonly graph: ArenaSceneGraph;
  private readonly renderer: THREE.WebGLRenderer | null;
  private readonly pacer: FramePacer;
  private readonly staticMode: boolean;
  private rafId: number | null = null;
  private readonly handleResizeBound: () => void;

  constructor(private readonly options: ArenaViewportOptions) {
    const width = Math.max(options.container.clientWidth || window.innerWidth, 1);
    const height = Math.max(options.container.clientHeight || window.innerHeight, 1);
    this.graph = new ArenaSceneGraph(width / height);
    this.pacer = new FramePacer(options.maxFps ?? MAX_FPS);
    this.staticMode = options.testMode || Boolean(options.reducedMotion);

    let createdRenderer: THREE.WebGLRenderer | null = null;
    try {
      createdRenderer = options.createRenderer
        ? options.createRenderer(!this.staticMode)
        : new THREE.WebGLRenderer({ antialias: !this.staticMode });
      if (createdRenderer) {
        createdRenderer.setSize(width, height);
        createdRenderer.setPixelRatio(
          this.staticMode ? 1 : Math.min(window.devicePixelRatio || 1, 2),
        );
        options.container.replaceChildren(createdRenderer.domElement);
      }
    } catch {
      createdRenderer = null;
    }
    this.renderer = createdRenderer;

    this.handleResizeBound = () => this.handleResize();
    window.addEventListener('resize', this.handleResizeBound);

    this.renderOnce();
    if (!this.staticMode && this.renderer) {
      this.startLoop();
    }
  }

  getCanvas(): HTMLCanvasElement | null {
    return this.renderer?.domElement ?? null;
  }

  isLoopRunning(): boolean {
    return this.rafId !== null;
  }

  syncRenderedFrame(
    renderedPlayers: readonly PlayerSnapshot[],
    room: RoomSnapshot | null,
    view: FirstPersonViewState,
  ): void {
    this.graph.syncPlayers(renderedPlayers, view.localPlayerId);
    this.graph.syncFirstPersonView(room, view);
    // H-1: Normal modda WebGL çizimini tek noktadan startLoop rAF döngüsüne bırak; yalnızca staticMode veya rAF kapalıyken senkron çiz
    if (this.staticMode || this.rafId === null) {
      this.renderOnce();
    }
  }

  renderOnce(): void {
    if (this.renderer) {
      this.renderer.render(this.graph.scene, this.graph.camera);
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
    this.pacer.reset();
    const tick = (nowMs: number) => {
      const step = this.pacer.tryConsumeFrame(nowMs);
      if (step.render) {
        if (step.fpsChanged) {
          this.options.onFpsChange?.(step.fps);
        }
        this.options.onFrame?.(step.dtMs);
        this.renderOnce();
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private handleResize(): void {
    if (!this.renderer) return;
    const width = Math.max(this.options.container.clientWidth || window.innerWidth, 1);
    const height = Math.max(this.options.container.clientHeight || window.innerHeight, 1);
    this.graph.camera.aspect = width / height;
    this.graph.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    this.renderOnce();
  }
}
