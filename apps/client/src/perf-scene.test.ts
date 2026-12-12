import { describe, expect, it } from 'vitest';
import { ARENA_HALF_DEPTH, ARENA_HALF_WIDTH } from '@fps/shared';
import { createPerfRoom, FpsAverager, PERF_PLAYER_COUNT, PERF_VIEWER_ID, perfPlayerSpeed } from './perf-scene.js';

describe('perf scene (spec 0005 AC-10)', () => {
  it('creates 10 fake players in two teams inside the arena, plus the viewer', () => {
    for (const t of [0, 1.7, 9.3]) {
      const room = createPerfRoom(t);
      const fakes = room.players.filter((p) => p.id !== PERF_VIEWER_ID);
      expect(fakes).toHaveLength(PERF_PLAYER_COUNT);
      expect(fakes.filter((p) => p.team === 'red')).toHaveLength(5);
      expect(fakes.filter((p) => p.team === 'blue')).toHaveLength(5);
      for (const p of room.players) {
        expect(Math.abs(p.position.x)).toBeLessThanOrEqual(ARENA_HALF_WIDTH);
        expect(Math.abs(p.position.z)).toBeLessThanOrEqual(ARENA_HALF_DEPTH);
        expect(p.alive).toBe(true);
      }
      expect(room.players.find((p) => p.id === PERF_VIEWER_ID)).toBeDefined();
    }
  });

  it('moves players at run / quiet-walk speeds and keeps some still, so all clips are exercised', () => {
    const a = createPerfRoom(1);
    const b = createPerfRoom(1 + 1 / 60);
    const speeds = a.players
      .filter((p) => p.id !== PERF_VIEWER_ID)
      .map((p, i) => {
        const q = b.players.find((x) => x.id === p.id)!;
        return { i, v: Math.hypot(q.position.x - p.position.x, q.position.z - p.position.z) * 60 };
      });
    expect(speeds.some((s) => s.v > 5)).toBe(true);
    expect(speeds.some((s) => s.v > 2 && s.v < 4.2)).toBe(true);
    expect(speeds.some((s) => s.v < 0.01)).toBe(true);
    expect(perfPlayerSpeed(3)).toBe(0);
  });

  it('averages frames over 10 s after a 1 s warm-up and reports once', () => {
    const avg = new FpsAverager();
    let result = null;
    // 1 s ısınma 60 Hz, sonra 10 s boyunca 125 Hz (8 ms)
    for (let i = 0; i < 60; i += 1) expect(avg.addFrame(1000 / 60)).toBeNull();
    for (let i = 0; i < 1300 && !result; i += 1) result = avg.addFrame(8);
    expect(result).not.toBeNull();
    expect(result!.averageFps).toBeCloseTo(125, 0);
    expect(result!.measuredMs).toBeGreaterThanOrEqual(10_000);
    expect(avg.addFrame(8)).toBeNull();
    expect(avg.getResult()).toBe(result);
    expect(avg.addFrame(Number.NaN)).toBeNull();
  });
});
