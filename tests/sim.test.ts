import { describe, expect, it } from 'vitest';
import { Sim } from '../src/game/sim';
import { shieldFreeLaps, shieldDamageRatio } from '../src/game/shieldFlight';
import { TUNING } from '../src/game/tuning';
import {
  DAMAGE_FLOOR,
  MAX_KNIVES,
  WEAPON_DEFS,
  WEAPON_ORDER,
  knifeCarrySpeed,
  throwDamageMultiplier,
  throwSpeedRatio,
  type WeaponId,
} from '../src/game/weapons';
import {
  DODGE_COST,
  emptyControl,
  type FighterControl,
  type SimEvent,
} from '../src/game/types';

const DT = 1 / 60;

function makeActive(
  playerWeapon: WeaponId,
  enemyWeapon: WeaponId,
  knifeCount = 5,
): Sim {
  const sim = new Sim();
  sim.startMatch({
    playerWeapon,
    knifeCount,
    opponentWeapon: enemyWeapon,
    difficulty: 'normal',
  });
  sim.drainEvents();
  for (let i = 0; i < 200 && sim.state.phase !== 'active'; i++) {
    sim.update(DT, [emptyControl(), emptyControl()]);
  }
  if (sim.state.phase !== 'active') throw new Error('Round did not start');
  sim.drainEvents();
  return sim;
}

function stepSim(
  sim: Sim,
  p1: Partial<FighterControl> = {},
  p2: Partial<FighterControl> = {},
): SimEvent[] {
  const c1 = emptyControl();
  const c2 = emptyControl();
  c1.aimX = sim.fighters[1].x;
  c1.aimZ = sim.fighters[1].z;
  c2.aimX = sim.fighters[0].x;
  c2.aimZ = sim.fighters[0].z;
  Object.assign(c1, p1);
  Object.assign(c2, p2);
  sim.update(DT, [c1, c2]);
  return sim.drainEvents();
}

function runSteps(
  sim: Sim,
  steps: number,
  p1: Partial<FighterControl> = {},
  p2: Partial<FighterControl> = {},
): SimEvent[] {
  const events: SimEvent[] = [];
  for (let i = 0; i < steps; i++) events.push(...stepSim(sim, p1, p2));
  return events;
}

function place(sim: Sim, p1x: number, p1z: number, p2x: number, p2z: number): void {
  const [a, b] = sim.fighters;
  a.x = p1x;
  a.z = p1z;
  b.x = p2x;
  b.z = p2z;
  a.attack = null;
  a.dodge = null;
  a.pullElapsed = null;
  a.knockTime = 0;
  b.knockTime = 0;
}

function hasType(events: SimEvent[], type: string): boolean {
  return events.some((e) => e.type === type);
}

describe('weapon data', () => {
  it('makes lighter, lower-damage weapons faster to carry', () => {
    expect(knifeCarrySpeed(1)).toBeGreaterThan(knifeCarrySpeed(5));
    expect(knifeCarrySpeed(5)).toBeGreaterThan(WEAPON_DEFS.shield.carrySpeed);
    expect(WEAPON_DEFS.dagger.carrySpeed).toBeGreaterThan(WEAPON_DEFS.katana.carrySpeed);
    expect(WEAPON_DEFS.katana.carrySpeed).toBeGreaterThan(WEAPON_DEFS.spear.carrySpeed);
    expect(WEAPON_DEFS.spear.carrySpeed).toBeGreaterThan(WEAPON_DEFS.shield.carrySpeed);
    // The gaps are deliberately large enough to read at a glance.
    expect(WEAPON_DEFS.none.carrySpeed - WEAPON_DEFS.shield.carrySpeed).toBeGreaterThan(0.3);
    expect(WEAPON_DEFS.dagger.carrySpeed - WEAPON_DEFS.katana.carrySpeed).toBeGreaterThan(0.1);
    expect(WEAPON_DEFS.none.carrySpeed - WEAPON_DEFS.spear.carrySpeed).toBeGreaterThan(0.25);
  });

  it('gives every weapon melee modes with recovery windows and a blade capsule', () => {
    for (const id of WEAPON_ORDER) {
      const def = WEAPON_DEFS[id];
      expect(def.melee.recovery, id).toBeGreaterThan(0);
      expect(def.melee.bladeStart, id).toBeLessThan(def.melee.reach);
      if (id !== 'rope') expect(def.throwDef, id).toBeDefined();
      if (def.special) {
        expect(def.special.recovery, id).toBeGreaterThan(0);
        expect(def.special.bladeStart, id).toBeLessThan(def.special.reach);
      }
    }
    // The rope cannot be thrown as a projectile; its long mode is a one-ended lash.
    expect(WEAPON_DEFS.rope.throwDef).toBeUndefined();
    expect(WEAPON_DEFS.rope.special!.reach).toBeGreaterThan(
      Math.max(
        WEAPON_DEFS.katana.melee.reach,
        WEAPON_DEFS.katana.special!.reach,
        WEAPON_DEFS.spear.melee.reach,
        WEAPON_DEFS.dagger.melee.reach,
        WEAPON_DEFS.rope.melee.reach,
      ),
    );
    expect(WEAPON_DEFS.rope.special!.recovery).toBeGreaterThan(
      WEAPON_DEFS.rope.melee.recovery,
    );
    for (const id of ['katana', 'spear', 'dagger', 'shield', 'rope', 'knives'] as WeaponId[]) {
      expect(WEAPON_DEFS[id].special, id).toBeDefined();
    }
  });

  it('clamps flying-knife loadout to one through five', () => {
    const sim = new Sim();
    sim.startMatch({ playerWeapon: 'knives', knifeCount: 99, opponentWeapon: 'dagger', difficulty: 'normal' });
    expect(sim.fighters[0].startAmmo).toBe(MAX_KNIVES);
    sim.startMatch({ playerWeapon: 'knives', knifeCount: 0, opponentWeapon: 'dagger', difficulty: 'normal' });
    expect(sim.fighters[0].startAmmo).toBe(1);
  });
});

describe('throw physics', () => {
  it('uses inverse-proportional speed decay and clamps damage falloff', () => {
    expect(throwSpeedRatio(2, 0)).toBe(1);
    expect(throwSpeedRatio(2, 2)).toBeCloseTo(0.5, 6);
    expect(throwSpeedRatio(2, 4)).toBeCloseTo(1 / 3, 6);
    expect(throwDamageMultiplier(1, 0)).toBe(1);
    expect(throwDamageMultiplier(1, 10)).toBe(DAMAGE_FLOOR);
    expect(throwDamageMultiplier(1, 0.5)).toBeGreaterThan(throwDamageMultiplier(1, 1.5));
  });

  it('deals less damage when a thrown katana hits at long range', () => {
    const measure = (distance: number): number => {
      const sim = makeActive('katana', 'dagger');
      place(sim, -4, 0, -4 + distance, 0);
      stepSim(sim, { throwHeld: true, throwReleased: true });
      for (let i = 0; i < 260; i++) {
        const events = stepSim(sim);
        const hit = events.find(
          (e) => e.type === 'hit' && e.targetId === sim.fighters[1].id && e.kind === 'thrown',
        );
        if (hit) return hit.amount as number;
      }
      return 0;
    };

    const closeDamage = measure(1.6);
    const farDamage = measure(4.2);
    expect(closeDamage).toBeGreaterThan(0);
    expect(farDamage).toBeGreaterThan(0);
    expect(closeDamage).toBeGreaterThan(farDamage);
    expect(closeDamage).toBeLessThan(WEAPON_DEFS.katana.throwDef!.damage);
  });

  it('drops katana, spear, dagger and knives within their range as pickups', () => {
    for (const weapon of ['katana', 'spear', 'dagger', 'knives'] as WeaponId[]) {
      const sim = makeActive(weapon, 'dagger');
      place(sim, -2, 0, 5, 4);
      const first = stepSim(sim, { throwHeld: true, throwReleased: true, aimX: 12, aimZ: 0 });
      expect(hasType(first, 'throw'), weapon).toBe(true);
      const maxRange = WEAPON_DEFS[weapon].throwDef!.maxRange;
      let maxTravel = 0;
      let landed = false;
      for (let i = 0; i < 300; i++) {
        const p = sim.projectiles[0];
        if (p) maxTravel = Math.max(maxTravel, p.travel);
        const events = stepSim(sim, { aimX: 12, aimZ: 0 });
        if (hasType(events, 'land')) {
          landed = true;
          break;
        }
      }
      expect(landed, weapon).toBe(true);
      expect(maxTravel, weapon).toBeLessThanOrEqual(maxRange + 0.05);
      expect(sim.pickups.some((p) => p.weapon === weapon), weapon).toBe(true);
    }
  });
});

describe('shield modes', () => {
  it('never passes through a wall: it bounces or drops, and does not fly back to the hand', () => {
    const sim = makeActive('shield', 'dagger');
    place(sim, 11.9, 0, -8, 4);
    stepSim(sim, { throwHeld: true, throwReleased: true, aimX: 30, aimZ: 0 });
    let sawReturn = false;
    let landed = false;
    for (let i = 0; i < 120; i++) {
      const events = stepSim(sim, { aimX: 30, aimZ: 0 });
      if (hasType(events, 'shieldReturnStart')) sawReturn = true;
      if (hasType(events, 'land')) {
        landed = true;
        break;
      }
    }
    expect(landed).toBe(true);
    expect(sawReturn).toBe(false);
    expect(sim.fighters[0].weapon).toBe('none');
    expect(sim.pickups.some((p) => p.weapon === 'shield')).toBe(true);
  });

  it('switches shield mode with Q', () => {
    const sim = makeActive('shield', 'dagger');
    place(sim, -3, 0, 3, 0);
    stepSim(sim, { specialPressed: true });
    expect(sim.fighters[0].shieldMode).toBe('ricochet');
    stepSim(sim, { specialPressed: true });
    expect(sim.fighters[0].shieldMode).toBe('arc');
  });

  it('blocks frontal melee damage while guarding', () => {
    const sim = makeActive('shield', 'dagger');
    place(sim, -2, 0, -0.8, 0);
    const p2 = sim.fighters[1];
    for (let i = 0; i < 24; i++) stepSim(sim, { guardHeld: true });
    expect(sim.fighters[0].guarding).toBe(true);
    for (let i = 0; i < 45; i++) {
      stepSim(sim, { guardHeld: true }, { attackHeld: true });
    }
    const p1 = sim.fighters[0];
    expect(p2.hp).toBe(100);
    expect(p1.stamina).toBeLessThan(TUNING.stamina.max);
  });

  it('does not block a strike from outside the narrow guard cone', () => {
    const sim = makeActive('shield', 'dagger');
    place(sim, 0, 0, 0, -1.2);
    const p1 = sim.fighters[0];
    const p2 = sim.fighters[1];
    // Keep the shield facing +X while the dagger attacks from -Z.
    for (let i = 0; i < 24; i++) stepSim(sim, { guardHeld: true, aimX: 5, aimZ: 0 });
    for (let i = 0; i < 50; i++) {
      stepSim(sim, { guardHeld: true, aimX: 5, aimZ: 0 }, { attackHeld: true });
    }
    expect(p1.hp).toBeLessThan(100);
  });
});

describe('dodge, stamina and flying knives', () => {
  it('spends stamina and charges 2 HP per embedded knife on dodge', () => {
    const sim = makeActive('knives', 'dagger');
    place(sim, -4, 0, -6, 4);
    const p = sim.fighters[0];
    p.stuckKnives = 2;
    p.hp = 100;
    p.stamina = TUNING.stamina.max;
    p.staminaDelay = 0;
    const events = stepSim(sim, { dodgePressed: true, moveX: 1, moveZ: 0 });
    expect(hasType(events, 'dodge')).toBe(true);
    expect(p.stamina).toBeCloseTo(TUNING.stamina.max - DODGE_COST, 4);
    expect(p.hp).toBeCloseTo(96, 4);
    expect(p.dodge).not.toBeNull();
  });

  it('refuses to dodge only at zero stamina and does not charge HP', () => {
    const sim = makeActive('knives', 'dagger');
    place(sim, -4, 0, -6, 4);
    const p = sim.fighters[0];
    p.stuckKnives = 3;
    p.stamina = 0;
    p.staminaDelay = 5;
    p.hp = 100;
    const events = stepSim(sim, { dodgePressed: true, moveX: 1, moveZ: 0 });
    expect(hasType(events, 'noStamina')).toBe(true);
    expect(p.dodge).toBeNull();
    expect(p.hp).toBe(100);
  });

  it('grants invulnerability frames in the middle of a dodge', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -4, 0, -6, 4);
    const p = sim.fighters[0];
    stepSim(sim, { dodgePressed: true, moveX: 1, moveZ: 0 });
    expect(sim.isInvulnerable(p)).toBe(false);
    runSteps(sim, 6, { moveX: 1 });
    expect(sim.isInvulnerable(p)).toBe(true);
    runSteps(sim, 30, { moveX: 1 });
    expect(p.dodge).toBeNull();
    expect(sim.isInvulnerable(p)).toBe(false);
  });

  it('slows movement more with five embedded knives than with none', () => {
    const measure = (knives: number): number => {
      const sim = makeActive('katana', 'dagger');
      place(sim, -4, 0, 5, 4);
      sim.fighters[0].stuckKnives = knives;
      runSteps(sim, 30, { moveX: 1, moveZ: 0 });
      return sim.fighters[0].x + 4;
    };
    expect(measure(5)).toBeLessThan(measure(0));
  });

  it('sticks thrown knives, deals mid-low damage and does not spin', () => {
    const sim = makeActive('knives', 'dagger');
    place(sim, -3, 0, 0, 0);
    const p1 = sim.fighters[0];
    const p2 = sim.fighters[1];
    p1.ammo = 3;
    stepSim(sim, { throwHeld: true, throwReleased: true });
    expect(sim.projectiles[0].spin).toBe(false);
    expect(sim.projectiles[0].mode).toBe('knife');
    expect(p1.ammo).toBe(2);
    let stuck = false;
    for (let i = 0; i < 120; i++) {
      const events = stepSim(sim);
      if (hasType(events, 'knifeStick')) {
        stuck = true;
        break;
      }
    }
    expect(stuck).toBe(true);
    expect(p2.stuckKnives).toBe(1);
    expect(p2.hp).toBeLessThan(100);
    expect(p2.hp).toBeGreaterThan(88);
  });

  it('pulling a knife drops it, removes one stack and causes three seconds of bleed', () => {
    const sim = makeActive('knives', 'dagger');
    place(sim, -4, 0, -6, 4);
    const p = sim.fighters[0];
    p.stuckKnives = 2;
    p.hp = 100;
    stepSim(sim, { pullPressed: true });
    expect(p.pullElapsed).not.toBeNull();
    stepSim(sim, { attackHeld: true });
    expect(p.attack).toBeNull();
    runSteps(sim, 30);
    expect(p.stuckKnives).toBe(1);
    expect(sim.pickups.some((pk) => pk.weapon === 'knives')).toBe(true);
    expect(p.bleedStacks.length).toBe(1);
    runSteps(sim, 200);
    expect(p.bleedStacks.length).toBe(0);
    expect(p.hp).toBeCloseTo(100 - 1.5 * 3, 1);
  });

  it('unarmed push knocks back and costs 2 HP per embedded knife', () => {
    const sim = makeActive('shield', 'dagger');
    place(sim, -2, 0, -1.1, 0);
    const p1 = sim.fighters[0];
    const p2 = sim.fighters[1];
    p1.weapon = 'none';
    p1.ammo = 0;
    p2.stuckKnives = 2;
    p2.hp = 100;
    let pushed = false;
    for (let i = 0; i < 30; i++) {
      const events = stepSim(sim, { attackHeld: true });
      if (events.some((e) => e.type === 'knockback' && e.targetId === p2.id)) {
        pushed = true;
        break;
      }
    }
    expect(pushed).toBe(true);
    expect(p2.hp).toBeCloseTo(96, 4);
    expect(p2.knockTime).toBeGreaterThan(0);
    expect(p2.stuckKnives).toBe(2);
  });

  it('throws an unarmed target noticeably farther than a spear thrust does', () => {
    const measureKnock = (weapon: WeaponId): number => {
      const sim = makeActive(weapon, 'dagger');
      place(sim, -1.4, 0, 0, 0);
      let pushed = false;
      for (let i = 0; i < 40; i++) {
        const events = stepSim(sim, { attackHeld: true });
        if (events.some((e) => e.type === 'knockback')) {
          pushed = true;
          break;
        }
      }
      expect(pushed, weapon).toBe(true);
      runSteps(sim, 50);
      return sim.fighters[1].x;
    };
    const pushDistance = measureKnock('none');
    const spearDistance = measureKnock('spear');
    expect(pushDistance).toBeGreaterThan(spearDistance + 0.4);
  });

  it('lets a knife user pick up a loose knife but not exceed five', () => {
    const sim = makeActive('knives', 'dagger');
    place(sim, 0, 0, -6, 4);
    const p1 = sim.fighters[0];
    p1.ammo = 3;
    stepSim(sim, { throwHeld: true, throwReleased: true, aimX: 12, aimZ: 0 });
    for (let i = 0; i < 300 && sim.pickups.length === 0; i++) {
      stepSim(sim, { aimX: 12, aimZ: 0 });
    }
    const pickup = sim.pickups.find((p) => p.weapon === 'knives');
    expect(pickup).toBeTruthy();
    if (!pickup) return;
    p1.x = pickup.x - 0.5;
    p1.z = pickup.z;
    const beforeAmmo = p1.ammo;
    stepSim(sim, { interactPressed: true });
    expect(p1.ammo).toBe(beforeAmmo + 1);
    expect(sim.pickups.some((p) => p.id === pickup.id)).toBe(false);

    p1.ammo = 5;
    const secondSim = makeActive('knives', 'dagger');
    secondSim.fighters[0].ammo = 5;
    secondSim.pickups.push({ id: 9999, weapon: 'knives', ammo: 1, x: -4, z: 0, age: 0 });
    secondSim.fighters[0].x = -4.5;
    secondSim.fighters[0].z = 0;
    stepSim(secondSim, { interactPressed: true });
    expect(secondSim.fighters[0].ammo).toBe(5);
    expect(secondSim.pickups.some((p) => p.id === 9999)).toBe(true);
  });

  it('auto-collects a loose matching weapon when you walk close to it', () => {
    const unarmed = makeActive('none', 'dagger');
    place(unarmed, -4, 0, 4, 0);
    unarmed.pickups.push({ id: 9001, weapon: 'katana', ammo: 0, x: -3.5, z: 0, age: 0 });
    stepSim(unarmed);
    expect(unarmed.fighters[0].weapon).toBe('katana');
    expect(unarmed.fighters[0].attackModeIndex).toBe(0);
    expect(unarmed.pickups.some((p) => p.id === 9001)).toBe(false);

    const knifeUser = makeActive('knives', 'dagger');
    place(knifeUser, -4, 0, 4, 0);
    knifeUser.fighters[0].ammo = 3;
    knifeUser.pickups.push({ id: 9002, weapon: 'knives', ammo: 1, x: -3.5, z: 0, age: 0 });
    stepSim(knifeUser);
    expect(knifeUser.fighters[0].ammo).toBe(4);

    knifeUser.fighters[0].ammo = 5;
    knifeUser.pickups.push({ id: 9003, weapon: 'knives', ammo: 1, x: -3.5, z: 0, age: 0 });
    stepSim(knifeUser);
    expect(knifeUser.fighters[0].ammo).toBe(5);
    expect(knifeUser.pickups.some((p) => p.id === 9003)).toBe(true);
  });
});

describe('melee windows and weapon specials', () => {
  it('only allows dodge out of a rope lash recall (weakened); other attacks cannot be cancelled', () => {
    const sim = makeActive('rope', 'dagger');
    place(sim, -4, 0, 5, 4);
    const p = sim.fighters[0];
    stepSim(sim, { modePressed: true, attackHeld: true });
    expect(p.attack?.def.id).toBe('rope_lash');
    runSteps(sim, 8);
    expect(hasType(stepSim(sim, { dodgePressed: true }), 'dodge')).toBe(false);
    runSteps(sim, 30);
    expect(p.attack).not.toBeNull();
    const events = stepSim(sim, { dodgePressed: true, moveX: -1 });
    expect(hasType(events, 'dodge')).toBe(true);
    expect(p.dodge?.speedMul).toBeCloseTo(TUNING.rope.recallDodgeMul, 5);
    expect(p.attack).toBeNull();

    const katana = makeActive('katana', 'dagger');
    place(katana, -1, 0, 1, 0);
    stepSim(katana, { attackHeld: true });
    runSteps(katana, 12);
    expect(hasType(stepSim(katana, { dodgePressed: true }), 'dodge')).toBe(false);
  });

  it('hits at 4.5m with the rope lash and cannot be matched by other melees', () => {
    const lashSim = makeActive('rope', 'dagger');
    place(lashSim, -2, 0, 2.5, 0);
    const p1 = lashSim.fighters[0];
    const p2 = lashSim.fighters[1];
    stepSim(lashSim, { modePressed: true, attackHeld: true });
    runSteps(lashSim, 80);
    expect(p2.hp).toBeLessThan(100);
    expect(p2.hp).toBeLessThanOrEqual(100 - WEAPON_DEFS.rope.special!.damage);
    expect(p2.hp).toBeGreaterThan(100 - WEAPON_DEFS.rope.special!.damage - 4); // 长甩会附带流血

    const katanaSim = makeActive('katana', 'dagger');
    place(katanaSim, -2, 0, 2.5, 0);
    runSteps(katanaSim, 80, { attackHeld: true });
    expect(katanaSim.fighters[1].hp).toBe(100);
    expect(WEAPON_DEFS.katana.melee.reach).toBeLessThan(4.5);
  });

  it('offers both spear thrust and spear sweep', () => {
    const thrustSim = makeActive('spear', 'dagger');
    place(thrustSim, -2, 0, 1.0, 0);
    const p = thrustSim.fighters[0];
    stepSim(thrustSim, { attackHeld: true });
    expect(p.attack?.def.id).toBe('spear_thrust');
    const thrustEvents = runSteps(thrustSim, 60, { attackHeld: true });
    expect(thrustEvents.some((e) => e.type === 'hit' && e.targetId === thrustSim.fighters[1].id)).toBe(true);

    const sweepSim = makeActive('spear', 'dagger');
    place(sweepSim, -2, 0, -0.2, 0);
    const q = sweepSim.fighters[0];
    stepSim(sweepSim, { modePressed: true, attackHeld: true });
    expect(q.attack?.def.id).toBe('spear_sweep');
    const sweepEvents = runSteps(sweepSim, 60);
    expect(sweepEvents.some((e) => e.type === 'hit' && e.targetId === sweepSim.fighters[1].id)).toBe(true);
    expect(sweepEvents.some((e) => e.type === 'knockback' && e.targetId === sweepSim.fighters[1].id)).toBe(true);
  });

  it('repurposes the throw button for a single-ended rope lash with no spinning zone', () => {
    const sim = makeActive('rope', 'dagger');
    place(sim, -4, 0, 0, 0);
    const p1 = sim.fighters[0];
    const p2 = sim.fighters[1];
    const first = stepSim(sim, { throwHeld: true, throwReleased: true });
    expect(hasType(first, 'ropeDeploy')).toBe(false);
    expect(sim.projectiles).toHaveLength(0);
    expect(p1.ropeZone).toBeNull();
    expect(p1.attack?.def.id).toBe('rope_lash');
    const lash = WEAPON_DEFS.rope.special!;
    runSteps(sim, 40);
    expect(p1.attack).not.toBeNull();
    expect(p2.hp).toBeLessThan(100);
    expect(p1.hp).toBe(100);
    expect(lash.recovery).toBeGreaterThan(lash.active);
  });

  it('shows the current attack mode in the weapon data and cycles spear modes with F', () => {
    const sim = makeActive('spear', 'dagger');
    place(sim, -2, 0, 2.5, 0);
    const p = sim.fighters[0];
    expect(p.attackModeIndex).toBe(0);
    stepSim(sim, { modePressed: true });
    expect(p.attackModeIndex).toBe(1);
    stepSim(sim, { attackHeld: true });
    expect(p.attack?.def.id).toBe('spear_sweep');
  });

  it('does not let a spear thrust pass through a stone lantern', () => {
    const blocked = makeActive('spear', 'dagger');
    // The western lantern sits at (7.2, 4.7) directly between these two fighters.
    place(blocked, 5.2, 4.7, 8.8, 4.7);
    for (let i = 0; i < 70; i++) stepSim(blocked, { attackHeld: true });
    expect(blocked.fighters[1].hp).toBe(100);

    const clear = makeActive('spear', 'dagger');
    place(clear, 5.2, 2.9, 8.8, 2.9);
    for (let i = 0; i < 70; i++) stepSim(clear, { attackHeld: true });
    expect(clear.fighters[1].hp).toBeLessThan(100);
  });

  it('resets weapons and health between rounds and ends the match at two wins', () => {
    const sim = makeActive('katana', 'dagger');
    const [p1, p2] = sim.fighters;
    place(sim, -2, 0, -1, 0);
    p2.hp = 1;
    for (let i = 0; i < 80 && sim.state.phase === 'active'; i++) {
      stepSim(sim, { attackHeld: true });
    }
    expect(sim.state.phase).toBe('roundEnd');
    expect(sim.state.wins[0]).toBe(1);
    expect(sim.state.roundWinner).toBe(0);

    for (let i = 0; i < 500 && sim.state.phase !== 'active'; i++) stepSim(sim);
    expect(sim.state.phase).toBe('active');
    expect(sim.state.round).toBe(2);
    expect(p1.hp).toBe(100);
    expect(p2.hp).toBe(100);
    expect(p1.stuckKnives).toBe(0);
    expect(p2.stuckKnives).toBe(0);
    expect(p1.weapon).toBe('katana');
    expect(p2.weapon).toBe('dagger');
    expect(p1.attack).toBeNull();

    place(sim, -2, 0, -1, 0);
    p2.hp = 1;
    for (let i = 0; i < 80 && sim.state.phase === 'active'; i++) {
      stepSim(sim, { attackHeld: true });
    }
    expect(sim.state.phase).toBe('roundEnd');
    expect(sim.state.wins[0]).toBe(2);
    for (let i = 0; i < 400 && sim.state.phase !== 'matchEnd'; i++) stepSim(sim);
    expect(sim.state.phase).toBe('matchEnd');
    expect(sim.state.matchWinner).toBe(0);
  });

  it('judges a timeout by remaining health', () => {
    const sim = makeActive('katana', 'dagger');
    sim.fighters[0].hp = 70;
    sim.fighters[1].hp = 40;
    sim.state.timer = 0.001;
    const events = stepSim(sim);
    expect(sim.state.phase).toBe('roundEnd');
    expect(sim.state.roundWinner).toBe(0);
    expect(sim.state.roundReason).toBe('time');
    expect(hasType(events, 'roundEnd')).toBe(true);
  });
});


describe('stamina, guard and exhaustion rules', () => {
  const frames = (seconds: number) => Math.round(seconds / DT);

  it('gives every melee attack the same 0.1s startup', () => {
    for (const id of WEAPON_ORDER) {
      const d = WEAPON_DEFS[id];
      expect(d.melee.windup).toBe(TUNING.melee.windup);
      if (d.special) expect(d.special.windup).toBe(TUNING.melee.windup);
    }
    expect(TUNING.melee.windup).toBe(0.1);
  });

  it('only damages once the weapon is moving: nothing lands during the 0.1s startup', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -1, 0, 1, 0);
    const p2 = sim.fighters[1];
    for (let i = 0; i < 5; i++) stepSim(sim, { attackHeld: true });
    expect(p2.hp).toBe(100);
    for (let i = 0; i < 30; i++) stepSim(sim, {});
    expect(p2.hp).toBeLessThan(100);
  });

  it('waits 0.8s after spending stamina, then regenerates slowly', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -4, 0, -6, 4);
    const p = sim.fighters[0];
    p.stamina = TUNING.stamina.max;
    p.staminaDelay = 0;
    stepSim(sim, { dodgePressed: true, moveX: 1, moveZ: 0 });
    const after = p.stamina;
    expect(after).toBeCloseTo(TUNING.stamina.max - DODGE_COST, 3);
    for (let i = 0; i < frames(0.7); i++) stepSim(sim);
    expect(p.stamina).toBeCloseTo(after, 3);
    for (let i = 0; i < frames(0.1 + 1); i++) stepSim(sim);
    const gained = p.stamina - after;
    expect(gained).toBeGreaterThan(TUNING.stamina.regenPerSec * 0.8);
    expect(gained).toBeLessThan(TUNING.stamina.regenPerSec * 1.3);
  });

  it('runs the guard as startup 0.3s, active while held, release 0.2s', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -4, 0, 6, 4);
    const p = sim.fighters[0];
    stepSim(sim, { guardHeld: true });
    expect(p.guardPhase).toBe('startup');
    expect(p.guarding).toBe(false);
    let n = 1;
    while (p.guardPhase === 'startup' && n < 60) {
      stepSim(sim, { guardHeld: true });
      n += 1;
    }
    expect(n).toBeGreaterThanOrEqual(frames(TUNING.guard.startup) - 1);
    expect(n).toBeLessThanOrEqual(frames(TUNING.guard.startup) + 2);
    expect(p.guardPhase).toBe('active');
    expect(p.guarding).toBe(true);
    const before = p.stamina;
    for (let i = 0; i < 30; i++) stepSim(sim, { guardHeld: true });
    expect(p.guardPhase).toBe('active');
    expect(p.stamina).toBeLessThan(before);
    stepSim(sim, { guardHeld: false });
    expect(p.guardPhase).toBe('release');
    expect(p.guarding).toBe(false);
    let r = 1;
    while (p.guardPhase === 'release' && r < 60) {
      stepSim(sim, { guardHeld: false });
      r += 1;
    }
    expect(r).toBeGreaterThanOrEqual(frames(TUNING.guard.release) - 1);
    expect(r).toBeLessThanOrEqual(frames(TUNING.guard.release) + 2);
    expect(p.guardPhase).toBe('idle');
  });

  it('works with any weapon: a successful block costs little, and the attacker is knocked back and drained', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -0.8, 0, 0.6, 0);
    const p1 = sim.fighters[0];
    const p2 = sim.fighters[1];
    for (let i = 0; i < 24; i++) stepSim(sim, { guardHeld: true });
    expect(p1.guarding).toBe(true);
    const defenderBefore = p1.stamina;
    const attackerBefore = p2.stamina;
    const events: SimEvent[] = [];
    for (let i = 0; i < 30 && !hasType(events, 'block'); i++) {
      events.push(...stepSim(sim, { guardHeld: true }, { attackHeld: true }));
    }
    expect(hasType(events, 'block')).toBe(true);
    expect(p1.hp).toBe(100);
    const defenderLoss = defenderBefore - p1.stamina;
    const attackerLoss = attackerBefore - p2.stamina;
    expect(defenderLoss).toBeGreaterThan(0);
    expect(defenderLoss).toBeLessThan(20);
    expect(attackerLoss).toBeGreaterThanOrEqual(TUNING.guard.attackerStaminaPenalty - 1);
    expect(attackerLoss).toBeGreaterThan(defenderLoss);
    expect(p2.attack).toBeNull();
    expect(p2.stunTimer).toBeGreaterThan(0);
  });

  it('at zero stamina: no throwing', () => {
    const sim = makeActive('spear', 'dagger');
    place(sim, -4, 0, 4, 0);
    const p = sim.fighters[0];
    p.stamina = 0;
    p.staminaDelay = 5;
    stepSim(sim, { throwHeld: true });
    const events = stepSim(sim, { throwReleased: true });
    expect(sim.projectiles.length).toBe(0);
    expect(hasType(events, 'noStamina')).toBe(true);
  });

  it('at zero stamina: 0.3s startup, longer swing, less damage', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -1, 0, 1, 0);
    const p1 = sim.fighters[0];
    const p2 = sim.fighters[1];
    p1.stamina = 0;
    p1.staminaDelay = 5;
    stepSim(sim, { attackHeld: true });
    const base = WEAPON_DEFS.katana.melee;
    expect(p1.attack?.exhausted).toBe(true);
    expect(p1.attack?.def.windup).toBe(TUNING.exhausted.attackWindup);
    const total = p1.attack!.def.windup + p1.attack!.def.active + p1.attack!.def.recovery;
    expect(total).toBeGreaterThan(base.windup + base.active + base.recovery);
    for (let i = 0; i < 80; i++) stepSim(sim);
    expect(p2.hp).toBeCloseTo(100 - base.damage * TUNING.exhausted.damageMul, 1);
  });

  it('at zero stamina: guard starts in 0.5s and still takes 20% of the weapon damage', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -0.8, 0, 0.6, 0);
    const p1 = sim.fighters[0];
    p1.stamina = 0;
    p1.staminaDelay = 99;
    let n = 0;
    while (!p1.guarding && n < 80) {
      stepSim(sim, { guardHeld: true });
      n += 1;
    }
    expect(n).toBeGreaterThanOrEqual(frames(TUNING.exhausted.guardStartup) - 1);
    expect(n).toBeLessThanOrEqual(frames(TUNING.exhausted.guardStartup) + 2);
    const events: SimEvent[] = [];
    for (let i = 0; i < 30 && !hasType(events, 'block'); i++) {
      p1.staminaDelay = 99;
      events.push(...stepSim(sim, { guardHeld: true }, { attackHeld: true }));
    }
    expect(hasType(events, 'block')).toBe(true);
    expect(p1.hp).toBeCloseTo(100 - WEAPON_DEFS.dagger.melee.damage * TUNING.exhausted.guardChipDamage, 1);
  });

  it('lets the touch UI pick an attack mode directly', () => {
    const sim = makeActive('spear', 'dagger');
    place(sim, -4, 0, 6, 4);
    stepSim(sim, { selectAttackMode: 1 });
    expect(sim.fighters[0].attackModeIndex).toBe(1);
    stepSim(sim, { selectAttackMode: 0 });
    expect(sim.fighters[0].attackModeIndex).toBe(0);
  });
});


describe('shield rework, rope rework, bleed and low-stamina actions', () => {
  it('arc shield: free flight turns more than one lap and less than one and a half', () => {
    expect(shieldFreeLaps(1.08)).toBeGreaterThan(1);
    expect(shieldFreeLaps(1.08)).toBeLessThan(1.5);
    expect(shieldFreeLaps(0.6)).toBeLessThan(shieldFreeLaps(1.08)); // 高度决定圈数
    const sim = makeActive('shield', 'dagger');
    place(sim, 0, 0, -9, 6);
    stepSim(sim, { throwHeld: true, throwReleased: true, aimX: 12, aimZ: 0 });
    let last = 0;
    let turned = 0;
    let first = true;
    for (let i = 0; i < 400 && sim.projectiles.length > 0; i++) {
      const pr = sim.projectiles[0];
      const ang = Math.atan2(pr.dirZ, pr.dirX);
      if (!first) {
        let d = ang - last;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        turned += d;
      }
      first = false;
      last = ang;
      sim.fighters[0].x = -9; // 主人跑开：盾牌不会追着他
      sim.fighters[0].z = 6;
      stepSim(sim, {});
    }
    const laps = Math.abs(turned) / (Math.PI * 2);
    expect(laps).toBeGreaterThan(0.85);
    expect(laps).toBeLessThan(1.5);
    expect(sim.fighters[0].weapon).toBe('none');
    expect(sim.pickups.some((x) => x.weapon === 'shield')).toBe(true);
  });

  it('ricochet is faster, bounces more, and slower shields hit softer', () => {
    expect(TUNING.shield.ricochet.speed).toBeGreaterThan(TUNING.shield.arc.speed);
    expect(TUNING.shield.ricochet.bounce.max).toBeGreaterThan(TUNING.shield.arc.bounce.max);
    expect(shieldDamageRatio(5)).toBeLessThan(shieldDamageRatio(12));
    const sim = makeActive('shield', 'dagger');
    place(sim, 11.2, 0, -8, 5);
    sim.fighters[0].shieldMode = 'ricochet';
    stepSim(sim, { throwHeld: true, throwReleased: true, aimX: 30, aimZ: 0 });
    let bounces = 0;
    for (let i = 0; i < 200; i++) {
      sim.fighters[0].x = 11.2;
      sim.fighters[0].z = 0;
      bounces += stepSim(sim, {}).filter((e) => e.type === 'shieldBounce').length;
    }
    expect(bounces).toBeGreaterThanOrEqual(1);
  });

  it('a slow flying shield can be knocked down by a guard', () => {
    const sim = makeActive('shield', 'dagger');
    place(sim, -8, 0, 2, 0);
    sim.fighters[0].shieldMode = 'ricochet';
    stepSim(sim, { throwHeld: true, throwReleased: true, aimX: 30, aimZ: 0 });
    const pr = sim.projectiles[0];
    const opp = sim.fighters[1];
    for (let i = 0; i < 40; i++) stepSim(sim, {}, { guardHeld: true, aimX: -30, aimZ: 0 });
    expect(opp.guarding).toBe(true);
    pr.speed = TUNING.shield.flight.knockdownSpeed - 1;
    pr.x = opp.x - 0.9;
    pr.z = opp.z;
    pr.dirX = 1;
    pr.dirZ = 0;
    pr.y = 0.9;
    const events = stepSim(sim, {}, { guardHeld: true, aimX: -30, aimZ: 0 });
    expect(hasType(events, 'shieldKnockdown')).toBe(true);
    expect(sim.projectiles.length).toBe(0);
  });

  it('shield charge: fast stamina drain, slow turning, hits once and ends', () => {
    const sim = makeActive('shield', 'dagger');
    place(sim, -3, 0, 2.6, 0);
    const p1 = sim.fighters[0];
    const p2 = sim.fighters[1];
    stepSim(sim, { modePressed: true });
    expect(p1.attackModeIndex).toBe(1);
    const s0 = p1.stamina;
    stepSim(sim, { attackHeld: true, aimX: 5, aimZ: 0 });
    expect(p1.charge).not.toBeNull();
    for (let i = 0; i < 6; i++) stepSim(sim, { attackHeld: true, aimX: 5, aimZ: 0 });
    expect(p1.staminaDelay).toBeGreaterThan(0);
    expect(s0 - p1.stamina).toBeGreaterThan(TUNING.guard.drainPerSec * 7 * DT * 2);
    const before = Math.atan2(p1.charge!.dirZ, p1.charge!.dirX);
    stepSim(sim, { attackHeld: true, aimX: -5, aimZ: 0 });
    const after = Math.atan2(p1.charge?.dirZ ?? 0, p1.charge?.dirX ?? 1);
    expect(Math.abs(after - before)).toBeLessThanOrEqual(TUNING.shield.charge.turnRate * DT + 1e-6);
    for (let i = 0; i < 60; i++) stepSim(sim, { attackHeld: true, aimX: 5, aimZ: 0 });
    expect(p2.hp).toBeLessThan(100);
    expect(p1.charge).toBeNull();
  });

  it('large motions bleed; small ones do not; exhausted swings are too slow to bleed', () => {
    const katana = makeActive('katana', 'dagger');
    place(katana, -1, 0, 1, 0);
    stepSim(katana, { attackHeld: true });
    runSteps(katana, 30);
    expect(katana.fighters[1].bleedStacks.length).toBeGreaterThanOrEqual(1);

    const dagger = makeActive('dagger', 'katana');
    place(dagger, -0.8, 0, 0.4, 0);
    stepSim(dagger, { attackHeld: true });
    runSteps(dagger, 20);
    expect(dagger.fighters[1].hp).toBeLessThan(100);
    expect(dagger.fighters[1].bleedStacks.length).toBe(0);

    const tired = makeActive('katana', 'dagger');
    place(tired, -1, 0, 1, 0);
    tired.fighters[0].stamina = 0;
    tired.fighters[0].staminaDelay = 9;
    stepSim(tired, { attackHeld: true });
    runSteps(tired, 90);
    expect(tired.fighters[1].hp).toBeLessThan(100);
    expect(tired.fighters[1].bleedStacks.length).toBe(0);
  });

  it('rope: both ends alternate, and running backwards stretches the lash', () => {
    const sim = makeActive('rope', 'dagger');
    place(sim, -3, 0, 6, 5);
    const p = sim.fighters[0];
    const e0 = p.ropeEnd;
    stepSim(sim, { modePressed: true, attackHeld: true });
    expect(p.ropeEnd).not.toBe(e0);
    expect(p.attack?.end).toBe(e0);
    for (let i = 0; i < 40; i++) stepSim(sim, { moveX: -1, aimX: 20, aimZ: 0 });
    expect(p.ropeStretch).toBeGreaterThan(0.3);
    expect(p.ropeStretch).toBeLessThanOrEqual(TUNING.rope.stretch.max + 1e-6);
  });

  it('allows dodging with leftover stamina and spends all of it', () => {
    const sim = makeActive('katana', 'dagger');
    place(sim, -4, 0, 6, 4);
    const p = sim.fighters[0];
    p.stamina = 12;
    p.staminaDelay = 0;
    const events = stepSim(sim, { dodgePressed: true, moveX: 1 });
    expect(hasType(events, 'dodge')).toBe(true);
    expect(p.stamina).toBe(0);
  });
});
