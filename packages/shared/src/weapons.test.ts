import { describe, expect, it } from 'vitest';
import {
  applyRecoilShot,
  createRecoilState,
  getTeamWeapon,
  getWeaponDefinition,
  recoverRecoil,
  WEAPON_POOL,
} from './weapons.js';

describe('WEAPON_POOL & deterministic recoil (BR-3 / AC-7)', () => {
  it('defines AK-47 for red team and M4 for blue team with distinct stats', () => {
    const redWeapon = getTeamWeapon('red');
    const blueWeapon = getTeamWeapon('blue');

    expect(redWeapon.id).toBe('AK-47');
    expect(blueWeapon.id).toBe('M4');
    expect(redWeapon.damage).toBeGreaterThan(blueWeapon.damage);
    expect(blueWeapon.fireIntervalMs).toBeLessThan(redWeapon.fireIntervalMs);
    expect(WEAPON_POOL['AK-47']).toEqual(getWeaponDefinition('AK-47'));
    expect(WEAPON_POOL.M4).toEqual(getWeaponDefinition('M4'));
  });

  it('produces distinct, deterministic recoil sequences for AK-47 and M4', () => {
    const runBurst = (weaponId: 'AK-47' | 'M4', shots: number) => {
      let state = createRecoilState();
      const history = [];
      for (let i = 0; i < shots; i += 1) {
        state = applyRecoilShot(weaponId, state);
        history.push(state);
      }
      return history;
    };

    const akRun1 = runBurst('AK-47', 6);
    const akRun2 = runBurst('AK-47', 6);
    const m4Run1 = runBurst('M4', 6);

    expect(akRun1).toEqual(akRun2);
    expect(akRun1).not.toEqual(m4Run1);
    expect(akRun1[5]!.pitchRad).toBeGreaterThan(m4Run1[5]!.pitchRad);
  });

  it('clamps pitch at weapon maxPitchRad on sustained fire', () => {
    let state = createRecoilState();
    for (let i = 0; i < 30; i += 1) {
      state = applyRecoilShot('AK-47', state);
    }
    expect(state.pitchRad).toBe(WEAPON_POOL['AK-47'].maxPitchRad);
  });

  it('recovers recoil back to zero pitch, yaw, and shotIndex when firing stops', () => {
    let state = createRecoilState();
    for (let i = 0; i < 5; i += 1) {
      state = applyRecoilShot('AK-47', state);
    }

    const partial = recoverRecoil('AK-47', state, 150);
    expect(partial.pitchRad).toBeLessThan(state.pitchRad);
    expect(partial.pitchRad).toBeGreaterThan(0);

    const recovered = recoverRecoil('AK-47', partial, 2000);
    expect(recovered).toEqual({ shotIndex: 0, pitchRad: 0, yawRad: 0 });
  });
});
