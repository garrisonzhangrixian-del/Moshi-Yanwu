import { describe, expect, it } from 'vitest';
import { Sim } from '../src/game/sim';
import { AIController } from '../src/game/ai';
import { emptyControl, type FighterControl } from '../src/game/types';
import { WEAPON_ORDER, type WeaponId } from '../src/game/weapons';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('simulation stability', () => {
  it('keeps all fighters and projectiles finite across 30 seeded matches', () => {
    const originalRandom = Math.random;
    try {
      for (let seed = 1; seed <= 30; seed++) {
        Math.random = mulberry32(seed);
        const sim = new Sim();
        const ai = new AIController();
        const player: WeaponId = WEAPON_ORDER[seed % WEAPON_ORDER.length];
        sim.startMatch({
          playerWeapon: player,
          knifeCount: 3,
          opponentWeapon: 'random',
          difficulty: 'normal',
        });
        ai.reset('normal');
        sim.drainEvents();

        for (let step = 0; step < 7000; step++) {
          const human: FighterControl = emptyControl();
          human.aimX = sim.fighters[1].x;
          human.aimZ = sim.fighters[1].z;
          const aiControl = ai.update(1 / 60, sim);

          if (sim.state.phase === 'intro' || sim.state.phase === 'roundEnd') {
            sim.update(1 / 60, [emptyControl(), emptyControl()]);
          } else if (sim.state.phase === 'active') {
            sim.update(1 / 60, [human, aiControl]);
          } else {
            break;
          }
          sim.drainEvents();

          for (const f of sim.fighters) {
            if (!Number.isFinite(f.x) || !Number.isFinite(f.z) || !Number.isFinite(f.hp)) {
              throw new Error(
                `Non-finite fighter at seed ${seed}, step ${step}: ` +
                  `player=${player}, enemy=${sim.state.resolvedOpponent}, phase=${sim.state.phase}, ` +
                  `fighter=${f.index}, x=${f.x}, z=${f.z}, hp=${f.hp}, ` +
                  `weapon=${f.weapon}, attack=${f.attack?.def.id}`,
              );
            }
          }
          for (const p of sim.projectiles) {
            if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
              throw new Error(
                `Non-finite projectile at seed ${seed}, step ${step}: ` +
                  `player=${player}, enemy=${sim.state.resolvedOpponent}, weapon=${p.weapon}, ` +
                  `phase=${p.phase}, age=${p.age}, dir=${p.dirX},${p.dirZ}, xyz=${p.x},${p.y},${p.z}`,
              );
            }
          }
        }
      }
    } finally {
      Math.random = originalRandom;
    }
    expect(true).toBe(true);
  });
});
