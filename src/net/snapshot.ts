import type {
  ShieldChargeState,
  AttackState,
  BleedStack,
  DodgeState,
  Fighter,
  MatchState,
  Pickup,
  Projectile,
  RopeZoneState,
  SimEvent,
} from '../game/types';
import { WEAPON_DEFS, type AttackDef } from '../game/weapons';
import type { Sim } from '../game/sim';
import { exhaustedAttackDef } from '../game/combat';

interface AttackSnapshot {
  defId: string;
  exhausted: boolean;
  end: 0 | 1;
  reachBonus: number;
  elapsed: number;
  dirX: number;
  dirZ: number;
  swingEmitted: boolean;
  isSpecial: boolean;
}

export type FighterSnapshot = Omit<Fighter, 'attack' | 'dodge' | 'ropeZone' | 'bleedStacks' | 'charge'> & {
  charge: ShieldChargeState | null;
  attack: AttackSnapshot | null;
  dodge: DodgeState | null;
  ropeZone: RopeZoneState | null;
  bleedStacks: BleedStack[];
};

export type ProjectileSnapshot = Omit<Projectile, 'hitIds'>;

export interface NetSnapshot {
  state: MatchState;
  fighters: FighterSnapshot[];
  projectiles: ProjectileSnapshot[];
  pickups: Pickup[];
  events: SimEvent[];
}

const ATTACK_DEFS = new Map<string, AttackDef>();
for (const def of Object.values(WEAPON_DEFS)) {
  ATTACK_DEFS.set(def.melee.id, def.melee);
  if (def.special) ATTACK_DEFS.set(def.special.id, def.special);
}

/** Host -> guest state. Everything except transient event effects is included. */
export function createNetSnapshot(sim: Sim, events: SimEvent[] = []): NetSnapshot {
  const state = sim.state;
  return {
    state: {
      ...state,
      wins: [state.wins[0], state.wins[1]],
      config: state.config ? { ...state.config } : null,
    },
    fighters: sim.fighters.map((fighter) => {
      const { attack, dodge, ropeZone, bleedStacks, charge, ...rest } = fighter;
      return {
        ...rest,
        charge: charge ? { ...charge } : null,
        attack: attack
          ? {
              defId: attack.def.id,
              exhausted: attack.exhausted,
              end: attack.end,
              reachBonus: attack.reachBonus,
              elapsed: attack.elapsed,
              dirX: attack.dirX,
              dirZ: attack.dirZ,
              swingEmitted: attack.swingEmitted,
              isSpecial: attack.isSpecial,
            }
          : null,
        dodge: dodge ? { ...dodge } : null,
        ropeZone: ropeZone ? { ...ropeZone } : null,
        bleedStacks: bleedStacks.map((stack) => ({ ...stack })),
      };
    }),
    projectiles: sim.projectiles.map((projectile) => {
      const { hitIds, ...rest } = projectile;
      void hitIds;
      return { ...rest };
    }),
    pickups: sim.pickups.map((pickup) => ({ ...pickup })),
    events: events.map((event) => ({ ...event })),
  };
}

/** Restore a host snapshot into the guest's mirror simulation. */
export function applyNetSnapshot(sim: Sim, snapshot: NetSnapshot): void {
  const state = snapshot.state;
  sim.state = {
    ...state,
    wins: [state.wins[0], state.wins[1]],
    config: state.config ? { ...state.config } : null,
  };

  for (const saved of snapshot.fighters) {
    if (saved.index !== 0 && saved.index !== 1) continue;
    const fighter = sim.fighters[saved.index];
    const { attack, dodge, ropeZone, bleedStacks, charge, ...rest } = saved;
    Object.assign(fighter, rest);

    const attackDef = attack ? ATTACK_DEFS.get(attack.defId) : undefined;
    const restoredAttack: AttackState | null =
      attack && attackDef
        ? {
            def: attack.exhausted ? exhaustedAttackDef(attackDef) : attackDef,
            exhausted: attack.exhausted === true,
            end: attack.end === 1 ? 1 : 0,
            reachBonus: typeof attack.reachBonus === 'number' ? attack.reachBonus : 0,
            elapsed: attack.elapsed,
            dirX: attack.dirX,
            dirZ: attack.dirZ,
            hitIds: new Set<number>(),
            swingEmitted: attack.swingEmitted,
            isSpecial: attack.isSpecial,
          }
        : null;
    fighter.attack = restoredAttack;
    fighter.dodge = dodge ? { ...dodge, speedMul: typeof dodge.speedMul === 'number' ? dodge.speedMul : 1 } : null;
    fighter.charge = charge ? { ...charge } : null;
    fighter.ropeZone = ropeZone ? { ...ropeZone } : null;
    fighter.bleedStacks = bleedStacks.map((stack) => ({ ...stack }));
  }

  sim.projectiles = snapshot.projectiles.map((projectile) => ({
    ...projectile,
    hitIds: new Set<number>(),
  }));
  sim.pickups = snapshot.pickups.map((pickup) => ({ ...pickup }));
  sim.events = [];
}
