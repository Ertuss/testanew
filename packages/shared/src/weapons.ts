export type Team = 'red' | 'blue';
export type WeaponId = 'AK-47' | 'M4';

export interface RecoilStep {
  readonly pitchRad: number;
  readonly yawRad: number;
}

export interface WeaponDefinition {
  readonly id: WeaponId;
  readonly displayName: string;
  readonly team: Team;
  readonly damage: number;
  readonly fireIntervalMs: number;
  readonly magazineSize: number;
  readonly reloadMs: number;
  readonly maxPitchRad: number;
  readonly recoveryRateRadPerSec: number;
  readonly recoilPattern: readonly RecoilStep[];
}

export interface RecoilState {
  readonly shotIndex: number;
  readonly pitchRad: number;
  readonly yawRad: number;
}

/**
 * Merkezi silah havuzu (BR-3).
 * Tüm açılar radyan, tüm süreler milisaniye cinsindendir.
 */
export const WEAPON_POOL: Readonly<Record<WeaponId, WeaponDefinition>> = Object.freeze({
  'AK-47': Object.freeze({
    id: 'AK-47',
    displayName: 'AK-47',
    team: 'red',
    damage: 36,
    fireIntervalMs: 100,
    magazineSize: 30,
    reloadMs: 2500,
    maxPitchRad: 0.32,
    recoveryRateRadPerSec: 0.42,
    recoilPattern: Object.freeze([
      { pitchRad: 0.032, yawRad: 0.004 },
      { pitchRad: 0.038, yawRad: -0.008 },
      { pitchRad: 0.044, yawRad: 0.014 },
      { pitchRad: 0.042, yawRad: -0.018 },
      { pitchRad: 0.036, yawRad: 0.022 },
      { pitchRad: 0.030, yawRad: -0.024 },
      { pitchRad: 0.024, yawRad: 0.020 },
      { pitchRad: 0.018, yawRad: -0.016 },
    ]),
  }),
  M4: Object.freeze({
    id: 'M4',
    displayName: 'M4',
    team: 'blue',
    damage: 29,
    fireIntervalMs: 90,
    magazineSize: 30,
    reloadMs: 2200,
    maxPitchRad: 0.22,
    recoveryRateRadPerSec: 0.56,
    recoilPattern: Object.freeze([
      { pitchRad: 0.020, yawRad: 0.002 },
      { pitchRad: 0.024, yawRad: -0.004 },
      { pitchRad: 0.026, yawRad: 0.006 },
      { pitchRad: 0.024, yawRad: -0.008 },
      { pitchRad: 0.020, yawRad: 0.010 },
      { pitchRad: 0.016, yawRad: -0.010 },
      { pitchRad: 0.014, yawRad: 0.008 },
      { pitchRad: 0.012, yawRad: -0.006 },
    ]),
  }),
});

export const TEAM_DEFAULT_WEAPON: Readonly<Record<Team, WeaponId>> = Object.freeze({
  red: 'AK-47',
  blue: 'M4',
});

export function getWeaponDefinition(weaponId: WeaponId): WeaponDefinition {
  return WEAPON_POOL[weaponId];
}

export function getTeamWeapon(team: Team): WeaponDefinition {
  return WEAPON_POOL[TEAM_DEFAULT_WEAPON[team]];
}

export function createRecoilState(): RecoilState {
  return { shotIndex: 0, pitchRad: 0, yawRad: 0 };
}

/**
 * Tek bir atışın silaha özgü deterministik geri tepme sapmasını uygular.
 */
export function applyRecoilShot(weaponId: WeaponId, state: RecoilState): RecoilState {
  const weapon = WEAPON_POOL[weaponId];
  const patternIndex = Math.min(state.shotIndex, weapon.recoilPattern.length - 1);
  const step = weapon.recoilPattern[patternIndex];
  if (!step) {
    return state;
  }

  const nextPitch = Math.min(weapon.maxPitchRad, state.pitchRad + step.pitchRad);
  const nextYaw = state.yawRad + step.yawRad;

  return {
    shotIndex: state.shotIndex + 1,
    pitchRad: roundRad(nextPitch),
    yawRad: roundRad(nextYaw),
  };
}

/**
 * Ateş kesildiğinde geçen süreye (ms) göre geri tepmeyi başlangıç açısına (0, 0) toparlar.
 */
export function recoverRecoil(
  weaponId: WeaponId,
  state: RecoilState,
  elapsedMs: number,
): RecoilState {
  if (elapsedMs <= 0) {
    return state;
  }

  const weapon = WEAPON_POOL[weaponId];
  const maxStep = weapon.recoveryRateRadPerSec * (elapsedMs / 1000);

  const nextPitch = moveTowardZero(state.pitchRad, maxStep);
  const nextYaw = moveTowardZero(state.yawRad, maxStep);
  const fullyRecovered = nextPitch === 0 && nextYaw === 0;

  return {
    shotIndex: fullyRecovered ? 0 : state.shotIndex,
    pitchRad: roundRad(nextPitch),
    yawRad: roundRad(nextYaw),
  };
}

function moveTowardZero(value: number, delta: number): number {
  if (Math.abs(value) <= delta) {
    return 0;
  }
  return value > 0 ? value - delta : value + delta;
}

function roundRad(value: number): number {
  const rounded = Math.round(value * 1_000_000) / 1_000_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}
