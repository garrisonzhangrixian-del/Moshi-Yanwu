import { describe, expect, it } from 'vitest';
import { Sim } from '../src/game/sim';
import { emptyControl, type SimEvent } from '../src/game/types';
import { applyNetSnapshot, createNetSnapshot, type NetSnapshot } from '../src/net/snapshot';

const ZERO = [emptyControl(), emptyControl()] as const;

function activeSim(options?: { playerWeapon?: 'knives' | 'katana' | 'spear'; opponentKnifeCount?: number }): Sim {
  const sim = new Sim();
  sim.startMatch({
    playerWeapon: options?.playerWeapon ?? 'knives',
    knifeCount: 3,
    opponentWeapon: 'knives',
    difficulty: 'easy',
    opponentKnifeCount: options?.opponentKnifeCount,
  });
  sim.drainEvents();
  for (let i = 0; i < 150; i++) sim.update(1 / 60, [ZERO[0], ZERO[1]]);
  sim.drainEvents();
  return sim;
}

describe('online snapshot', () => {
  it('lets the online guest bring the knife count chosen in the lobby', () => {
    const sim = new Sim();
    sim.startMatch({
      playerWeapon: 'knives',
      knifeCount: 2,
      opponentWeapon: 'knives',
      difficulty: 'easy',
      opponentKnifeCount: 5,
    });
    sim.drainEvents();
    expect(sim.fighters[0].startAmmo).toBe(2);
    expect(sim.fighters[1].startAmmo).toBe(5);
  });

  it('round-trips active state, fighters, attacks, projectiles, pickups and events through JSON', () => {
    const host = activeSim({ opponentKnifeCount: 5 });
    expect(host.state.phase).toBe('active');

    // P1 throws a knife; P2 starts a melee attack.
    const throwControl = emptyControl();
    throwControl.throwReleased = true;
    throwControl.aimX = 0;
    throwControl.aimZ = 0;
    const p2Control = emptyControl();
    p2Control.attackHeld = true;
    p2Control.aimX = host.fighters[0].x;
    p2Control.aimZ = host.fighters[0].z;
    host.update(1 / 60, [throwControl, p2Control]);

    expect(host.projectiles.length).toBe(1);
    expect(host.fighters[1].attack?.def.id).toBe('knife_stab');
    host.fighters[0].stuckKnives = 2;
    host.fighters[1].attackModeIndex = 1;
    host.projectiles[0].bounceCount = 2;
    host.fighters[0].bleedStacks.push({ time: 1.25 });
    host.pickups.push({ id: 9001, weapon: 'knives', ammo: 1, x: 1.5, z: -0.5, age: 2.2 });

    const events: SimEvent[] = [
      { type: 'hit', amount: 8, weapon: 'knives', targetId: 1, x: 1.2, z: -0.4 },
      { type: 'roundStart' },
    ];
    const snapshot = createNetSnapshot(host, events);
    const wire = JSON.parse(JSON.stringify(snapshot)) as NetSnapshot;
    expect(wire.events).toHaveLength(2);

    const guest = new Sim();
    guest.startMatch({
      playerWeapon: 'knives',
      knifeCount: 3,
      opponentWeapon: 'knives',
      difficulty: 'easy',
      opponentKnifeCount: 5,
    });
    applyNetSnapshot(guest, wire);

    expect(guest.state.phase).toBe(host.state.phase);
    expect(guest.state.phaseTime).toBeCloseTo(host.state.phaseTime, 5);
    expect(guest.state.timer).toBeCloseTo(host.state.timer, 5);
    expect(guest.state.config?.opponentKnifeCount).toBe(5);

    for (const index of [0, 1] as const) {
      const a = host.fighters[index];
      const b = guest.fighters[index];
      expect(b.x).toBeCloseTo(a.x, 5);
      expect(b.z).toBeCloseTo(a.z, 5);
      expect(b.facingX).toBeCloseTo(a.facingX, 5);
      expect(b.facingZ).toBeCloseTo(a.facingZ, 5);
      expect(b.hp).toBeCloseTo(a.hp, 5);
      expect(b.stamina).toBeCloseTo(a.stamina, 5);
      expect(b.weapon).toBe(a.weapon);
      expect(b.ammo).toBe(a.ammo);
      expect(b.stuckKnives).toBe(a.stuckKnives);
      expect(b.bleedStacks).toEqual(a.bleedStacks);
      expect(b.attack?.def.id ?? null).toBe(a.attack?.def.id ?? null);
      expect(b.attack?.elapsed ?? 0).toBeCloseTo(a.attack?.elapsed ?? 0, 5);
      expect(b.attackModeIndex).toBe(a.attackModeIndex);
      expect(b.isAI).toBe(a.isAI);
      expect(b.ropeZone).toEqual(a.ropeZone);
      expect(b.dodge).toEqual(a.dodge);
    }

    expect(guest.projectiles).toHaveLength(1);
    expect(guest.projectiles[0].weapon).toBe(host.projectiles[0].weapon);
    expect(guest.projectiles[0].x).toBeCloseTo(host.projectiles[0].x, 5);
    expect(guest.projectiles[0].z).toBeCloseTo(host.projectiles[0].z, 5);
    expect(guest.projectiles[0].phase).toBe(host.projectiles[0].phase);
    expect(guest.projectiles[0].hitIds.size).toBe(0);
    expect(guest.projectiles[0].bounceCount).toBe(2);
    expect(guest.pickups).toEqual(host.pickups);
  });

  it('round-trips rope, dodge, shield and bleed state', () => {
    const host = activeSim({ opponentKnifeCount: 4 });
    host.fighters[0].shieldMode = 'ricochet';
    host.fighters[0].attackModeIndex = 1;
    host.fighters[0].guardPhase = 'active';
    host.fighters[0].guardTimer = 0.8;
    host.fighters[0].ropeZone = {
      x: 2,
      z: -1,
      radius: 2.25,
      elapsed: 0.7,
      duration: 1.4,
      nextTick: 0.2,
      ticks: 2,
      tether: 0.5,
    };
    host.fighters[1].dodge = {
      elapsed: 0.1,
      dirX: 1,
      dirZ: 0,
      duration: 0.24,
      speedMul: 1,
      iframeStart: 0.05,
      iframeEnd: 0.2,
    };
    host.fighters[1].bleedStacks = [{ time: 2.1 }, { time: 1.2 }];

    const guest = new Sim();
    guest.startMatch({
      playerWeapon: 'knives',
      knifeCount: 3,
      opponentWeapon: 'knives',
      difficulty: 'easy',
      opponentKnifeCount: 4,
    });
    const snapshot = createNetSnapshot(host);
    applyNetSnapshot(guest, JSON.parse(JSON.stringify(snapshot)) as NetSnapshot);

    expect(guest.fighters[0].shieldMode).toBe('ricochet');
    expect(guest.fighters[0].attackModeIndex).toBe(1);
    expect(guest.fighters[0].guardPhase).toBe('active');
    expect(guest.fighters[0].guardTimer).toBeCloseTo(0.8, 5);
    expect(guest.fighters[0].ropeZone).toEqual(host.fighters[0].ropeZone);
    expect(guest.fighters[1].dodge).toEqual(host.fighters[1].dodge);
    expect(guest.fighters[1].bleedStacks).toEqual(host.fighters[1].bleedStacks);
  });
});
