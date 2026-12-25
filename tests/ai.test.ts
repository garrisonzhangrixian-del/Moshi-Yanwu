import { AI_PARAMS } from '../src/game/ai';
import { describe, expect, it } from 'vitest';
import { Sim } from '../src/game/sim';
import { AIController } from '../src/game/ai';
import { emptyControl } from '../src/game/types';
import { WEAPON_ORDER } from '../src/game/weapons';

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

describe('AI can finish matches', () => {
  it('beats an idle player with every opponent weapon', () => {
    const originalRandom = Math.random;
    const results: string[] = [];
    try {
      for (const weapon of WEAPON_ORDER) {
        for (const seed of [3, 17, 29]) {
          Math.random = mulberry32(seed * 101 + WEAPON_ORDER.indexOf(weapon));
          const sim = new Sim();
          const ai = new AIController();
          sim.startMatch({
            playerWeapon: 'katana',
            knifeCount: 3,
            opponentWeapon: weapon,
            difficulty: 'normal',
          });
          ai.reset('normal');
          sim.drainEvents();
          let steps = 0;
          for (; steps < 30000; steps++) {
            if (sim.state.phase === 'matchEnd') break;
            const p1 = emptyControl();
            p1.aimX = sim.fighters[1].x;
            p1.aimZ = sim.fighters[1].z;
            const aiControl = ai.update(1 / 60, sim);
            if (sim.state.phase === 'active') {
              sim.update(1 / 60, [p1, aiControl]);
            } else {
              sim.update(1 / 60, [emptyControl(), emptyControl()]);
            }
            const events = sim.drainEvents();
            if (events.some((e) => e.type === 'roundStart')) ai.reset('normal');
            for (const f of sim.fighters) {
              if (!Number.isFinite(f.x) || !Number.isFinite(f.z) || !Number.isFinite(f.hp)) {
                throw new Error(`Non-finite fighter state vs ${weapon}, seed ${seed}, step ${steps}`);
              }
            }
          }
          results.push(
            `${weapon}/seed${seed}: phase=${sim.state.phase} steps=${steps} wins=${sim.state.wins.join('-')} hp=${sim.fighters[0].hp.toFixed(0)}/${sim.fighters[1].hp.toFixed(0)}`,
          );
          expect(sim.state.phase, `${weapon} seed ${seed} did not finish`).toBe('matchEnd');
          expect(sim.state.matchWinner, `${weapon} seed ${seed} AI did not win`).toBe(1);
        }
      }
    } finally {
      Math.random = originalRandom;
    }
    // Helpful when a failure message is not enough during tuning.
    const nodeProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    if (nodeProcess?.env?.AI_TEST_VERBOSE) console.log(results.join('\n'));
  });
});


describe('AI difficulty tiers', () => {
  it('get faster, more accurate and more opportunistic with each tier', () => {
    const { easy, normal, hard } = AI_PARAMS;
    expect(easy.reaction).toBeGreaterThan(normal.reaction);
    expect(normal.reaction).toBeGreaterThan(hard.reaction);
    expect(easy.turnRate).toBeLessThan(normal.turnRate);
    expect(normal.turnRate).toBeLessThan(hard.turnRate);
    expect(easy.aimError).toBeGreaterThan(hard.aimError);
    expect(easy.exploit).toBeLessThan(hard.exploit);
    expect(easy.retreatChance).toBeGreaterThan(hard.retreatChance);
    expect(easy.guardAny).toBe(false);
    expect(hard.guardAny).toBe(true);
  });
});
