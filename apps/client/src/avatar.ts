import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { PlayerSnapshot, Team } from '@fps/shared';
import type { LoadedModel } from './assets.js';

/**
 * Spec 0005 AC-1, AC-2: SWAT karakter avatarı. Animasyon, yumuşatılmış yatay hızdan seçilir
 * (protokolde yürüyüş bayrağı yok); takım tonu takım başına önbelleğe alınmış malzeme klonuyla verilir.
 */
export type AvatarClip = 'Idle' | 'Walk' | 'Run' | 'Death';

/** `< 0,3 m/s` idle, `≤ 4,2 m/s` walk (sessiz yürüme 3,25 m/s), üstü run (koşu 6,5 m/s). */
export const AVATAR_IDLE_MAX_SPEED = 0.3;
export const AVATAR_WALK_MAX_SPEED = 4.2;
/** Eşiklerde titremeyi önleyen histerezis payı (m/s). */
export const AVATAR_SPEED_HYSTERESIS = 0.15;
/** Bu mesafeden büyük konum değişimi ışınlanma (doğma) sayılır; hız sıfırlanır. */
export const AVATAR_TELEPORT_DISTANCE_M = 2.5;
/** Hız EMA zaman sabiti (s). */
export const AVATAR_SPEED_SMOOTHING_SEC = 0.12;
export const AVATAR_CROSSFADE_SEC = 0.2;
export const AVATAR_HEIGHT_M = 1.8;
/** Karakter gövde malzemesi; takım tonu buna uygulanır. */
export const AVATAR_TEAM_MATERIAL_NAME = 'Swat';
export const AVATAR_TEAM_TINT: Readonly<Record<Team, number>> = Object.freeze({
  red: 0x9b2c2c,
  blue: 0x2c4f9b,
});

export function selectAvatarAnimation(alive: boolean, speed: number, previous: AvatarClip | null): AvatarClip {
  if (!alive) return 'Death';
  const s = Number.isFinite(speed) ? Math.max(0, speed) : 0;
  const h = AVATAR_SPEED_HYSTERESIS;
  const prev = previous === 'Death' ? null : previous;
  // Önceki klibe göre eşikler kaydırılır: mevcut durumda kalmak, değişmekten kolaydır
  const idleLimit = prev === 'Idle' ? AVATAR_IDLE_MAX_SPEED + h : prev ? AVATAR_IDLE_MAX_SPEED - h : AVATAR_IDLE_MAX_SPEED;
  if (s < idleLimit) return 'Idle';
  const walkLimit = prev === 'Run' ? AVATAR_WALK_MAX_SPEED - h : prev === 'Walk' ? AVATAR_WALK_MAX_SPEED + h : AVATAR_WALK_MAX_SPEED;
  return s <= walkLimit ? 'Walk' : 'Run';
}

/** `CharacterArmature|Idle` gibi önekli adlar da kabul edilir. */
export function findClip(clips: readonly THREE.AnimationClip[], name: AvatarClip): THREE.AnimationClip | null {
  return clips.find((c) => c.name === name || c.name.endsWith(`|${name}`)) ?? null;
}

/**
 * Takım başına tek malzeme klonu. Klonlanan avatarlar şablonun malzemesini paylaştığı için renk
 * doğrudan yazılmaz; `Swat` malzemesi bu iki klondan biriyle değiştirilir. Sahibi sahne grafiğidir.
 */
export class TeamMaterials {
  private readonly cache = new Map<Team, THREE.Material>();

  constructor(private readonly template: THREE.Object3D) {}

  get(team: Team): THREE.Material | null {
    const cached = this.cache.get(team);
    if (cached) return cached;
    let source: THREE.Material | null = null;
    this.template.traverse((obj) => {
      if (source || !(obj instanceof THREE.Mesh)) return;
      const mat = obj.material as THREE.Material | THREE.Material[];
      const found = (Array.isArray(mat) ? mat : [mat]).find((m) => m.name === AVATAR_TEAM_MATERIAL_NAME);
      if (found) source = found;
    });
    if (!source) return null;
    const material = (source as THREE.Material).clone();
    material.name = `${AVATAR_TEAM_MATERIAL_NAME}-${team}`;
    if (material instanceof THREE.MeshStandardMaterial) {
      material.color.setHex(AVATAR_TEAM_TINT[team]);
    }
    this.cache.set(team, material);
    return material;
  }

  dispose(): void {
    for (const m of this.cache.values()) m.dispose();
    this.cache.clear();
  }
}

/**
 * Bir oyuncunun SWAT rig'i: kök grup (konum + bakış), ölçeklenmiş ve +Z'den -Z'ye çevrilmiş model,
 * karıştırıcı ve hız takibi. Geometri, doku ve takım malzemeleri paylaşılır; rig yalnızca kendi
 * karıştırıcısını temizler.
 */
export class AvatarRig {
  readonly root: THREE.Group;
  private readonly model: THREE.Object3D;
  private readonly mixer: THREE.AnimationMixer;
  private readonly actions = new Map<AvatarClip, THREE.AnimationAction>();
  private current: AvatarClip | null = null;
  private team: Team | null = null;
  private lastPos: THREE.Vector3 | null = null;
  private lastAlive: boolean | null = null;
  private smoothedSpeed = 0;

  constructor(
    playerId: string,
    template: LoadedModel,
    private readonly teamMaterials: TeamMaterials,
  ) {
    this.root = new THREE.Group();
    this.root.name = `player-${playerId}`;
    this.model = cloneSkinned(template.scene);
    this.model.name = 'avatar-model';
    const box = new THREE.Box3().setFromObject(template.scene);
    const height = Math.max(0.01, box.max.y - box.min.y);
    const scale = AVATAR_HEIGHT_M / height;
    this.model.scale.multiplyScalar(scale);
    this.model.position.y = -box.min.y * scale;
    // glTF karakterleri +Z'ye bakar; oyunda yaw 0 = -Z
    this.model.rotation.y = Math.PI;
    this.model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        // Kemik animasyonu sınırlayıcı kutuyu taşır; görünmez kırpmayı önle
        obj.frustumCulled = false;
      }
    });
    this.root.add(this.model);

    this.mixer = new THREE.AnimationMixer(this.model);
    for (const name of ['Idle', 'Walk', 'Run', 'Death'] as const) {
      const clip = findClip(template.animations, name);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      if (name === 'Death') {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      }
      this.actions.set(name, action);
    }
  }

  getClip(): AvatarClip | null {
    return this.current;
  }

  getSmoothedSpeed(): number {
    return this.smoothedSpeed;
  }

  getTeam(): Team | null {
    return this.team;
  }

  getAction(name: AvatarClip): THREE.AnimationAction | undefined {
    return this.actions.get(name);
  }

  /**
   * Anlık görüntüyle eşitler; `dtSec > 0` ise hızı konum farkından günceller. `instant`: statik mod
   * (testMode / reduced-motion) — zaman ilerlemediği için klip değişimi çapraz geçişsiz hemen uygulanır,
   * ölümde doğrudan son poz gösterilir (review round 1 M-1).
   */
  sync(player: PlayerSnapshot, dtSec: number, instant = false): void {
    this.setTeam(player.team);
    const pos = new THREE.Vector3(player.position.x, player.position.y, player.position.z);
    const respawned = this.lastAlive === false && player.alive;
    const died = this.lastAlive === true && !player.alive;
    if (this.lastPos && dtSec > 0) {
      const dist = Math.hypot(pos.x - this.lastPos.x, pos.z - this.lastPos.z);
      if (dist >= AVATAR_TELEPORT_DISTANCE_M || respawned || died) {
        this.smoothedSpeed = 0;
      } else {
        const instant = dist / dtSec;
        const alpha = 1 - Math.exp(-dtSec / AVATAR_SPEED_SMOOTHING_SEC);
        this.smoothedSpeed += (instant - this.smoothedSpeed) * alpha;
      }
    } else if (respawned || died) {
      this.smoothedSpeed = 0;
    }
    this.lastPos = pos;
    this.lastAlive = player.alive;

    this.root.position.copy(pos);
    this.root.rotation.y = player.yawRad;
    this.play(selectAvatarAnimation(player.alive, this.smoothedSpeed, respawned ? null : this.current), instant);
  }

  /** Karışımı ilerletir; statik modda `0` ile çağrılır (bind pozu yerine idle / son ölüm pozu). */
  advance(dtSec: number): void {
    this.mixer.update(Math.max(0, dtSec));
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    // İskelet klonları rig'e aittir (SkeletonUtils.clone): GPU kemik dokularını serbest bırak (review L-1).
    // Geometri ve malzemeler paylaşılır, dokunulmaz.
    this.model.traverse((obj) => {
      if (obj instanceof THREE.SkinnedMesh) obj.skeleton.dispose();
    });
    this.actions.clear();
    this.root.remove(this.model);
  }

  private setTeam(team: Team): void {
    if (this.team === team) return;
    this.team = team;
    const material = this.teamMaterials.get(team);
    if (!material) return;
    this.model.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (Array.isArray(obj.material)) {
        obj.material = obj.material.map((m: THREE.Material) => (isTeamMaterial(m) ? material : m));
      } else if (isTeamMaterial(obj.material)) {
        obj.material = material;
      }
    });
  }

  private play(next: AvatarClip, instant: boolean): void {
    if (this.current === next) return;
    const nextAction = this.actions.get(next);
    if (!nextAction) {
      this.current = next;
      return;
    }
    const prevAction = this.current ? this.actions.get(this.current) : undefined;
    nextAction.reset();
    nextAction.enabled = true;
    nextAction.setEffectiveWeight(1);
    nextAction.play();
    if (instant) {
      if (prevAction && prevAction !== nextAction) prevAction.stop();
      if (next === 'Death') nextAction.time = nextAction.getClip().duration;
      this.current = next;
      this.mixer.update(0);
      return;
    }
    if (prevAction && prevAction !== nextAction) {
      prevAction.crossFadeTo(nextAction, AVATAR_CROSSFADE_SEC, false);
    }
    this.current = next;
  }
}

function isTeamMaterial(m: THREE.Material): boolean {
  return m.name === AVATAR_TEAM_MATERIAL_NAME || m.name.startsWith(`${AVATAR_TEAM_MATERIAL_NAME}-`);
}
