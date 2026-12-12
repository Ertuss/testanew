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
import type { AssetBundle } from './assets.js';
import { AvatarRig, TeamMaterials } from './avatar.js';
import { FramePacer, MAX_FPS } from './motion.js';
import { applyWorldBoxUvs, createSurfaceMaterial, SURFACE_SPECS, surfaceKindForBox, type SurfaceKind } from './surfaces.js';

export const RED_TEAM_COLOR = 0xef4444;
export const BLUE_TEAM_COLOR = 0x3b82f6;

export interface FirstPersonViewState {
  readonly localPlayerId: string | null;
  readonly yawRad: number;
  readonly pitchRad: number;
  readonly recoil: RecoilState;
  readonly predictedPosition?: Vec3 | null;
  /** Oyun duraklatıldı (pointer lock yok): 1. şahıs silah gizlenir (spec 0005 AC-3). */
  readonly paused?: boolean;
}


export const COVER_COLOR = 0x475569;
export const CRATE_COLOR = 0x8b5a2b;

/** Spec 0005 AC-5: gökyüzü tonunda hafif sis (HDRI ufkuna yakın). */
export const ASSET_FOG_COLOR = 0xc5d2df;
export const ASSET_FOG_NEAR = 40;
export const ASSET_FOG_FAR = 90;
export const SHADOW_MAP_SIZE = 2048;
/** Doğma bölgesi metal levhalarının takım tonu. */
const SPAWN_PLATE_TINT: Readonly<Record<string, number>> = Object.freeze({
  'spawn-zone-red': 0xd28a8a,
  'spawn-zone-blue': 0x8aa2d2,
});
/** 1. şahıs GLB silah yerleşimi (weapon-rig içinde, metre). */
const VIEWMODEL_GLB_OFFSET: readonly [number, number, number] = [0, -0.02, -0.1];

interface StaticBox {
  readonly mesh: THREE.Mesh;
  readonly size: { readonly x: number; readonly y: number; readonly z: number };
  readonly standable: boolean;
}
/**
 * WebGL bağlamı gerektirmeyen saf Three.js 3B arena sahne grafiği.
 * Ortak ARENA_OBSTACLES geometrisini, 1. şahıs kamerasını ve AK-47/M4 silah modelini yönetir.
 */
export class ArenaSceneGraph {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private readonly staticDisposables: Array<{ dispose(): void }> = [];
  private readonly playerGroups = new Map<string, THREE.Group>();
  private readonly avatarRigs = new Map<string, AvatarRig>();
  private readonly staticBoxes: StaticBox[] = [];
  private readonly hemi: THREE.HemisphereLight;
  private readonly sun: THREE.DirectionalLight;
  private assets: AssetBundle | null = null;
  private teamMaterials: TeamMaterials | null = null;
  private lastPlayers: readonly PlayerSnapshot[] = [];
  private lastLocalPlayerId: string | null = null;
  /** Statik mod (testMode / reduced-motion): avatar klipleri geçişsiz, anında uygulanır. */
  private instantAnimations = false;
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

    this.hemi = new THREE.HemisphereLight(0xdbeafe, 0x1e293b, 0.85);
    this.sun = new THREE.DirectionalLight(0xfffbeb, 1.1);
    this.sun.position.set(14, 24, 12);
    this.scene.add(this.hemi, this.sun);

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
        Boolean(box.standable),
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

  /**
   * Oyuncu gruplarını eşitler. Asset'ler yüklüyse SWAT rig'leri kullanılır (`dtSec` hız takibi için);
   * yoksa (testMode) ilkel kapsül görünümü aynen korunur.
   */
  syncPlayers(players: readonly PlayerSnapshot[], localPlayerId: string | null = null, dtSec = 0): void {
    this.lastPlayers = players;
    this.lastLocalPlayerId = localPlayerId;
    const activeIds = new Set<string>();

    if (this.assets && this.teamMaterials) {
      const template = this.assets.model('character');
      for (const player of players) {
        activeIds.add(player.id);
        let rig = this.avatarRigs.get(player.id);
        if (!rig) {
          rig = new AvatarRig(player.id, template, this.teamMaterials);
          this.avatarRigs.set(player.id, rig);
          this.playerGroups.set(player.id, rig.root);
          this.scene.add(rig.root);
        }
        rig.sync(player, dtSec, this.instantAnimations);
        // Asset modunda ölü oyuncu ölüm animasyonu için görünür kalır; yerel oyuncunun gövdesi gizli
        rig.root.visible = player.id !== localPlayerId;
      }
      this.removeInactivePlayers(activeIds);
      return;
    }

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

    this.removeInactivePlayers(activeIds);
  }

  /** Avatar karışımlarını ilerletir; statik modda `0` ile (poz uygulanır, zaman ilerlemez). */
  advanceAnimations(dtSec: number): void {
    for (const rig of this.avatarRigs.values()) rig.advance(dtSec);
  }

  setInstantAnimations(instant: boolean): void {
    this.instantAnimations = instant;
  }

  hasAssets(): boolean {
    return this.assets !== null;
  }

  getAvatarRig(playerId: string): AvatarRig | undefined {
    return this.avatarRigs.get(playerId);
  }

  /**
   * Spec 0005: yüklenen asset'leri sahneye bir kez uygular — doku kaplı harita, HDRI gökyüzü ve çevre
   * ışığı, gölgeli güneş, gökyüzü tonunda sis, GLB silahlar ve SWAT avatarları. Yerleşim ve çarpışma
   * kutuları değişmez (aynı ad, konum ve boyut).
   */
  applyAssets(bundle: AssetBundle): void {
    if (this.assets) return;
    this.assets = bundle;

    // Harita yüzeyleri
    const materialCache = new Map<string, THREE.MeshStandardMaterial>();
    for (const box of this.staticBoxes) {
      const kind: SurfaceKind | null = surfaceKindForBox(box.mesh.name, box.standable);
      box.mesh.receiveShadow = true;
      box.mesh.castShadow = kind !== 'ground' && kind !== 'plate';
      if (!kind) continue;
      applyWorldBoxUvs(box.mesh.geometry, box.size, SURFACE_SPECS[kind].metersPerTile);
      const tint = SPAWN_PLATE_TINT[box.mesh.name] ?? 0xffffff;
      const key = `${kind}:${tint}`;
      let material = materialCache.get(key);
      if (!material) {
        material = createSurfaceMaterial(bundle, kind, tint);
        materialCache.set(key, material);
        this.staticDisposables.push(material);
      }
      (box.mesh.material as THREE.Material).dispose();
      box.mesh.material = material;
    }

    // Gökyüzü, çevre ışığı ve sis
    const sky = bundle.texture('sky');
    this.scene.background = sky;
    this.scene.environment = sky;
    this.scene.environmentIntensity = 0.85;
    this.scene.fog = new THREE.Fog(ASSET_FOG_COLOR, ASSET_FOG_NEAR, ASSET_FOG_FAR);

    // Işık ve gölge: yalnızca güneş gölge atar; gölge kamerası 36 × 20 m arenayı kapsar
    this.hemi.intensity = 0.35;
    this.sun.intensity = 2.6;
    this.sun.color.setHex(0xfff1dc);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
    const cam = this.sun.shadow.camera;
    cam.left = -(ARENA_HALF_WIDTH + 6);
    cam.right = ARENA_HALF_WIDTH + 6;
    cam.top = ARENA_HALF_WIDTH + 6;
    cam.bottom = -(ARENA_HALF_WIDTH + 6);
    cam.near = 1;
    cam.far = 80;
    cam.updateProjectionMatrix();
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;

    // Birinci şahıs GLB silahlar: ilkel parçalar GLB modelle değiştirilir; grup adları aynı kalır
    this.replaceViewmodel(this.akModel, bundle.model('weapon:AK-47').scene);
    this.replaceViewmodel(this.m4Model, bundle.model('weapon:M4').scene);

    // Avatarlar: var olan ilkel oyuncu grupları SWAT rig'leriyle yeniden kurulur
    this.teamMaterials = new TeamMaterials(bundle.model('character').scene);
    const players = this.lastPlayers;
    const localId = this.lastLocalPlayerId;
    this.removeInactivePlayers(new Set());
    this.syncPlayers(players, localId, 0);
    this.advanceAnimations(0);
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

    // Duraklatma ve maç sonu ekranlarında silah gizlenir (spec 0005 AC-3, verify round 1 M-1)
    if (view.paused || room.matchStatus === 'match_end') {
      this.weaponRig.visible = false;
      this.activeWeaponId = null;
      return;
    }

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
    this.teamMaterials?.dispose();
    this.teamMaterials = null;
    for (const resource of this.staticDisposables) {
      resource.dispose();
    }
    this.staticDisposables.length = 0;
  }

  private setLobbyCamera(): void {
    this.camera.position.set(0, 15, 20);
    this.camera.lookAt(0, 0, 0);
  }

  private removeInactivePlayers(activeIds: ReadonlySet<string>): void {
    for (const [id, group] of this.playerGroups.entries()) {
      if (activeIds.has(id)) continue;
      this.scene.remove(group);
      const rig = this.avatarRigs.get(id);
      if (rig) {
        // Paylaşılan geometri/doku/malzeme AssetLibrary'nindir: genel disposeObject3D kullanılmaz
        rig.dispose();
        this.avatarRigs.delete(id);
      } else {
        this.disposeObject3D(group);
      }
      this.playerGroups.delete(id);
    }
  }

  private replaceViewmodel(holder: THREE.Group, model: THREE.Object3D): void {
    holder.clear();
    const instance = model.clone(true);
    instance.position.set(VIEWMODEL_GLB_OFFSET[0], VIEWMODEL_GLB_OFFSET[1], VIEWMODEL_GLB_OFFSET[2]);
    instance.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
      }
    });
    holder.add(instance);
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
    standable = false,
  ): void {
    const geometry = new THREE.BoxGeometry(size[0], size[1], size[2]);
    const material = new THREE.MeshStandardMaterial({ color });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(pos[0], pos[1], pos[2]);
    this.scene.add(mesh);
    this.staticDisposables.push(geometry, material);
    this.staticBoxes.push({ mesh, size: { x: size[0], y: size[1], z: size[2] }, standable });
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
  /** Son çizilen karenin henüz avatar karışımına uygulanmamış süresi (s); bir kez tüketilir. */
  private pendingDtSec = 0;
  private readonly handleResizeBound: () => void;

  constructor(private readonly options: ArenaViewportOptions) {
    const width = Math.max(options.container.clientWidth || window.innerWidth, 1);
    const height = Math.max(options.container.clientHeight || window.innerHeight, 1);
    this.graph = new ArenaSceneGraph(width / height);
    this.pacer = new FramePacer(options.maxFps ?? MAX_FPS);
    this.staticMode = options.testMode || Boolean(options.reducedMotion);
    this.graph.setInstantAnimations(this.staticMode);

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
    // Kare süresi bir kez tüketilir: aynı karede birden fazla senkronizasyon animasyonu hızlandırmaz.
    // Statik modda (testMode / reduced-motion) 0: poz uygulanır, zaman ilerlemez.
    const dtSec = this.staticMode ? 0 : this.pendingDtSec;
    this.pendingDtSec = 0;
    this.graph.syncPlayers(renderedPlayers, view.localPlayerId, dtSec);
    this.graph.advanceAnimations(dtSec);
    this.graph.syncFirstPersonView(room, view);
    // H-1: Normal modda WebGL çizimini tek noktadan startLoop rAF döngüsüne bırak; yalnızca staticMode veya rAF kapalıyken senkron çiz
    if (this.staticMode || this.rafId === null) {
      this.renderOnce();
    }
  }

  /** Spec 0005: asset'leri sahneye uygular ve gölge / ton eşleme ayarlarını açar. */
  applyAssets(bundle: AssetBundle): void {
    this.graph.applyAssets(bundle);
    const renderer = this.renderer;
    if (renderer) {
      // Sahte (test) renderer'da shadowMap yoktur: yalnızca varsa ayarlanır
      if (renderer.shadowMap) {
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      }
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1;
    }
    this.renderOnce();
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
        this.pendingDtSec = Math.min(0.1, step.dtMs / 1000);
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
