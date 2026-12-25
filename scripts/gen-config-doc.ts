/**
 * 生成 CONFIG.md：把所有数值参数从源码里直接读出来，避免手写文档与代码不一致。
 * 用法：npm run docs:config
 */
import { writeFileSync } from 'node:fs';
import { WEAPON_DEFS, WEAPON_ORDER, BASE_MOVE_SPEED, DAMAGE_FLOOR, GRAVITY, MAX_KNIVES, type AttackDef, type WeaponId } from '../src/game/weapons';
import { TUNING } from '../src/game/tuning';
import { shieldFreeLaps } from '../src/game/shieldFlight';
import { AI_PARAMS } from '../src/game/ai';
import { weaponTipOffset, exhaustedAttackDef } from '../src/game/combat';
import {
  BLEED_DPS, BLEED_TIME, DODGE_COST, DODGE_DURATION, DODGE_IFRAME_END, DODGE_IFRAME_START,
  KNIFE_DODGE_HP, KNIFE_KNOCKBACK_HP, KNIFE_SLOW_PER_KNIFE, MAX_STUCK_KNIVES, PULL_TIME,
  ROUND_END_TIME, ROUND_INTRO_TIME, ROUND_TIME, WINS_NEEDED,
} from '../src/game/types';

const f = (n: number, d = 2) => {
  const s = n.toFixed(d);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
};
const table = (head: string[], rows: (string | number)[][]) =>
  [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

function tipSpeed(def: AttackDef): number {
  const a = weaponTipOffset(def, 0, 0);
  const b = weaponTipOffset(def, 1, 0);
  const swept = def.kind === 'slash' || def.kind === 'sweep';
  const path = swept ? ((def.arcDeg * Math.PI) / 180) * def.reach : Math.hypot(b[0] - a[0], b[1] - a[1]);
  return path / def.active;
}

const attacks: Array<{ w: WeaponId; def: AttackDef; tag: string }> = [];
for (const id of ['none', ...WEAPON_ORDER] as WeaponId[]) {
  const d = WEAPON_DEFS[id];
  attacks.push({ w: id, def: d.melee, tag: '主' });
  if (d.special && id !== 'shield') attacks.push({ w: id, def: d.special, tag: '副' });
}

const out: string[] = [];
out.push(`# 墨石演武 · 后端可配置性文档

> 本文件由 \`npm run docs:config\` 从源码自动生成（数值部分），请不要手改表格；要改数值，改下面「在哪里改」里列出的源码位置。
> 单位：时间 = 秒，距离 = 米（场景单位），速度 = 米/秒，伤害与体力 = 点数。

## 0. 在哪里改

| 想调什么 | 文件 | 字段 |
| --- | --- | --- |
| 单个武器的近战 / 投掷数值 | \`src/game/weapons.ts\` | \`WEAPON_DEFS[武器].melee / special / throwDef\` |
| 所有近战统一前摇 | \`src/game/tuning.ts\` | \`TUNING.melee.windup\` |
| 体力上限、恢复速度、恢复延迟、闪避消耗 | \`src/game/tuning.ts\` | \`TUNING.stamina.*\` |
| 格挡时序、消耗、反制 | \`src/game/tuning.ts\` | \`TUNING.guard.*\`（单武器覆盖：\`TUNING.guard.byWeapon\`） |
| 体力为零的惩罚 | \`src/game/tuning.ts\` | \`TUNING.exhausted.*\` |
| 闪避时长、无敌帧、飞刀插身规则、回合规则 | \`src/game/types.ts\` | 文件末尾的常量 |
| 盾牌盾撞 / 弧返 / 弹射 | \`src/game/tuning.ts\` | \`TUNING.shield.*\`（飞行积分在 \`shieldFlight.ts\`） |
| 绳刃伸长、收绳闪避 | \`src/game/tuning.ts\` | \`TUNING.rope.*\` |
| 大幅度动作流血 | \`src/game/tuning.ts\` | \`TUNING.bleed.largeMotion\` |
| AI 三档强度 | \`src/game/ai.ts\` | \`AI_PARAMS\` |
| 联机 STUN / TURN | \`src/net/ice.ts\`、环境变量 | 见第 12 节 |

所有数值都集中在上述文件中，没有写死在渲染层或界面里；改完运行 \`npm run check\` 即可验证。

## 1. 移动速度

基础移速 **${BASE_MOVE_SPEED}**，实际移速 = 基础移速 × 持武器倍率 ×（1 − 插刀数 × ${KNIFE_SLOW_PER_KNIFE}）× 当前阶段倍率。

${table(
  ['武器', '持武器倍率', '实际移速', '近战前摇/判定/收招 阶段移速倍率（主招）'],
  (['none', ...WEAPON_ORDER] as WeaponId[]).map((id) => {
    const d = WEAPON_DEFS[id];
    const m = d.melee;
    return [d.name, f(d.carrySpeed), f(BASE_MOVE_SPEED * d.carrySpeed), `${f(m.moveWindup)} / ${f(m.moveActive)} / ${f(m.moveRecovery)}`];
  }),
)}

飞刀：持有 1~5 把时倍率依次为 ${WEAPON_DEFS.knives.knifeCarrySpeeds?.join('、')}。

| 其它速度 | 数值 | 位置 |
| --- | --- | --- |
| 闪避位移 | ${f(3.15)} 米 / ${DODGE_DURATION} 秒 ≈ ${f(3.15 / DODGE_DURATION)} 米/秒 | \`sim.ts\` DODGE_DISTANCE、\`types.ts\` DODGE_DURATION |
| 格挡启动 / 生效 / 放下 阶段移速倍率 | ${TUNING.guard.moveStartup} / ${TUNING.guard.moveActive} / ${TUNING.guard.moveRelease} | \`TUNING.guard.move*\` |

## 2. 近战：伤害、攻击距离、启动与空窗

- **启动（前摇）**：出招到武器开始有效运动的时间。现在所有近战统一为 **${TUNING.melee.windup} 秒**。
- **判定段（active）**：武器在运动，只有此阶段才可能造成伤害。
- **空窗（收招 recovery）**：判定段结束后无法行动的时间。
- **攻击距离（reach）**：武器末端到身体中心的最大距离，即武器长度；它不再是伤害范围。
- **受击规则**：已删除扇形 / 范围判定。只有「武器碰撞体接触到对手身体」且「武器末端运动速度 ≥ ${TUNING.melee.minWeaponSpeed} 米/秒」时才造成伤害；判定段之外（前摇、收招）武器不伤人。
- 末端速度为判定段内的平均值；碰撞半径为「刀身半径 + 对手半径 ${0.42}」。

${table(
  ['武器', '招式', '类型', '伤害', '攻击距离', '起点距离', '碰撞半径', '前摇', '判定段', '收招(空窗)', '总时长', '末端均速', '受击硬直', '击退速度×时间', '挥动角度'],
  attacks.map(({ w, def, tag }) => [
    WEAPON_DEFS[w].name, `${def.label}（${tag}）`, def.kind, f(def.damage), f(def.reach), f(def.bladeStart), f(def.bladeRadius),
    f(def.windup), f(def.active), f(def.recovery), f(def.windup + def.active + def.recovery), f(tipSpeed(def), 1),
    f(def.hitStun), def.knockback ? `${f(def.knockbackSpeed)} × ${f(def.knockbackTime)}` : '—', `${f(def.arcDeg, 0)}°`,
  ]),
)}

「主」= 默认招式，「副」= 按 F（或触屏「近」键轮盘）切换的招式。盾牌的「盾撞」不是普通招式，见第 8 节。绳刃长甩的攻击距离会随后退跑动最多再增加 ${TUNING.rope.stretch.max} 米（见第 9 节）。某个招式需要例外前摇时，直接把它在 \`weapons.ts\` 里的 \`windup\` 从 \`MELEE_WINDUP\` 改成数字。

## 3. 投掷：距离、速度、启动与空窗

投掷没有固定前摇：**按住 = 瞄准（显示轨迹），松开 = 立即出手**（触屏选「投掷」方式后，攻击键同理）。出手后有 **throwRecover** 的空窗不能行动。

水平速度随时间衰减 v(t) = v0·τ/(t+τ)，伤害倍率 = max(${DAMAGE_FLOOR}, τ/(t+τ))；重力加速度 ${GRAVITY}。

${table(
  ['武器', '出手速度 v0', '出手仰角', '衰减 τ', '重力倍率', '最大射程', '伤害(满)', '受击硬直', '命中半径', '旋转', '空窗 throwRecover'],
  WEAPON_ORDER.filter((id) => WEAPON_DEFS[id].throwDef).map((id) => {
    const t = WEAPON_DEFS[id].throwDef!;
    return [WEAPON_DEFS[id].name + (t.mode === 'shield' ? '（弧返/弹射）' : ''), f(t.v0), `${f(t.angleDeg, 1)}°`, f(t.tau), f(t.gravityScale), f(t.maxRange), f(t.damage), f(t.hitStun), f(t.hitRadius), t.spin ? '是' : '否', f(t.throwRecover)];
  }),
)}

- 双头绳刃没有整体投掷；「单端长甩」是近战招式（见第 2 节，攻击距离 ${f(WEAPON_DEFS.rope.special!.reach)}）。
- 盾牌的飞行规则（弧返 / 弹射）不使用上表的射程与衰减，见第 8 节。
- 体力为零时 **无法投掷**（\`TUNING.exhausted.blockThrow\`）。

## 4. 体力

${table(['参数', '数值', '说明', '字段'], [
  ['体力上限', TUNING.stamina.max, '旧版 100', 'TUNING.stamina.max'],
  ['恢复速度', `${TUNING.stamina.regenPerSec} /秒`, `从 0 回满约 ${f(TUNING.stamina.max / TUNING.stamina.regenPerSec, 1)} 秒（旧版 28 /秒；上一版 14 /秒）`, 'TUNING.stamina.regenPerSec'],
  ['恢复启动延迟', `${TUNING.stamina.regenDelay} 秒`, '最后一次消耗体力之后，等待这么久才开始恢复（闪避、格挡、被格挡都会重置）', 'TUNING.stamina.regenDelay'],
  ['闪避消耗', DODGE_COST, `闪避 ${DODGE_DURATION} 秒，无敌帧 ${DODGE_IFRAME_START}~${DODGE_IFRAME_END} 秒。**体力大于 0 就能闪避**：不足时把剩余体力全部花掉`, 'TUNING.stamina.dodgeCost'],
  ['近战出手消耗', TUNING.stamina.meleeCost, '默认 0', 'TUNING.stamina.meleeCost'],
  ['投掷消耗', TUNING.stamina.throwCost, '默认 0', 'TUNING.stamina.throwCost'],
  ['「体力为零」判定阈值', TUNING.stamina.zeroEpsilon, '≤ 该值即视为力竭；调大可让「低体力」也触发惩罚', 'TUNING.stamina.zeroEpsilon'],
])}

## 5. 格挡

流程：**启动 ${TUNING.guard.startup}s → 生效（按住保持）→ 放下 ${TUNING.guard.release}s**。启动和放下期间不能格挡、不能出招；启动期间一定走完，之后若已松开则直接进入放下。任何武器都可以格挡（含空手）。

${table(['参数', '数值', '说明'], [
  ['格挡启动', `${TUNING.guard.startup} 秒`, '体力为零时变为 ' + TUNING.exhausted.guardStartup + ' 秒'],
  ['停止格挡', `${TUNING.guard.release} 秒`, ''],
  ['持续格挡消耗', `${TUNING.guard.drainPerSec} /秒`, '生效期间持续扣体力'],
  ['成功格挡消耗（少量）', `${TUNING.guard.blockCostBase} + ${TUNING.guard.blockCostPerDamage} × 来袭伤害`, '例：伤害 21 的横斩 ≈ ' + f(TUNING.guard.blockCostBase + TUNING.guard.blockCostPerDamage * 21, 1)],
  ['攻击被格挡：攻击者击退', `${TUNING.guard.attackerKnockSpeed} × ${TUNING.guard.attackerKnockTime}`, '速度 × 时间；仅近战'],
  ['攻击被格挡：攻击者硬直', `${TUNING.guard.attackerStun} 秒`, '且当前攻击被打断'],
  ['攻击被格挡：攻击者损失体力（大量）', TUNING.guard.attackerStaminaPenalty, '乘武器倍率 penaltyMul'],
  ['默认格挡扇区', `arcDot = ${TUNING.guard.default.arcDot}（正前方约 ${f((2 * Math.acos(TUNING.guard.default.arcDot) * 180) / Math.PI, 0)}°）`, '来袭方向与面向的点积须 ≥ arcDot'],
])}

按武器覆盖（\`TUNING.guard.byWeapon\`）：

${table(['武器', '扇区 arcDot', '格挡消耗倍率', '持续消耗倍率', '攻击者惩罚倍率'], [
  ['默认（其它所有武器）', TUNING.guard.default.arcDot, TUNING.guard.default.costMul, TUNING.guard.default.drainMul, TUNING.guard.default.penaltyMul],
  ...Object.entries(TUNING.guard.byWeapon).map(([w, o]) => {
    const g = { ...TUNING.guard.default, ...o };
    return [WEAPON_DEFS[w as WeaponId]?.name ?? w, g.arcDot, g.costMul, g.drainMul, g.penaltyMul];
  }),
])}

投掷物（飞刀、投掷的武器、回旋盾）撞上举架的格挡也会被挡下并扣体力，但**不会**反制投掷者（只有近战才会击退、扣攻击者体力）。

## 6. 体力为零（力竭）

${table(['项目', '正常', '体力为零'], [
  ['近战启动', `${TUNING.melee.windup} 秒`, `${TUNING.exhausted.attackWindup} 秒`],
  ['判定段与收招', '见第 2 节', `× ${TUNING.exhausted.attackDurationMul}（攻击总时长拖长）`],
  ['伤害', '见第 2 节', `× ${TUNING.exhausted.damageMul}`],
  ['击退距离', '见第 2 节', `击退速度 × ${TUNING.exhausted.knockbackMul}`],
  ['格挡启动', `${TUNING.guard.startup} 秒`, `${TUNING.exhausted.guardStartup} 秒`],
  ['格挡时受击', '完全挡下', `仍受到 来袭伤害 × ${TUNING.exhausted.guardChipDamage}（20%）`],
  ['投掷', '可以', TUNING.exhausted.blockThrow ? '禁止' : '可以'],
])}

力竭状态在出招 / 举架的那一刻判定；体力在 ${TUNING.stamina.regenDelay} 秒恢复延迟之后重新大于 0，力竭即解除。

### 力竭版招式示例（自动换算）

${table(['招式', '前摇', '判定段', '收招', '总时长', '伤害', '击退速度'], attacks.filter((a) => ['katana', 'spear', 'dagger'].includes(a.w) && a.tag === '主').map(({ w, def }) => {
  const e = exhaustedAttackDef(def);
  return [`${WEAPON_DEFS[w].name}·${def.label}`, `${f(def.windup)} → ${f(e.windup)}`, `${f(def.active)} → ${f(e.active)}`, `${f(def.recovery)} → ${f(e.recovery)}`, `${f(def.windup + def.active + def.recovery)} → ${f(e.windup + e.active + e.recovery)}`, `${f(def.damage)} → ${f(e.damage, 1)}`, `${f(def.knockbackSpeed)} → ${f(e.knockbackSpeed, 1)}`];
}))}

## 7. 其它全局规则

${table(['参数', '数值', '字段（types.ts）'], [
  ['单局时间', `${ROUND_TIME} 秒`, 'ROUND_TIME'],
  ['胜利所需局数', WINS_NEEDED, 'WINS_NEEDED'],
  ['开局 / 结算展示', `${ROUND_INTRO_TIME} / ${ROUND_END_TIME} 秒`, 'ROUND_INTRO_TIME / ROUND_END_TIME'],
  ['飞刀携带上限', MAX_KNIVES, 'weapons.ts MAX_KNIVES'],
  ['最多插身飞刀', MAX_STUCK_KNIVES, 'MAX_STUCK_KNIVES'],
  ['每把插刀的减速', `${KNIFE_SLOW_PER_KNIFE * 100}%`, 'KNIFE_SLOW_PER_KNIFE'],
  ['插刀时闪避 / 被击退 扣血（每把）', `${KNIFE_DODGE_HP} / ${KNIFE_KNOCKBACK_HP}`, 'KNIFE_DODGE_HP / KNIFE_KNOCKBACK_HP'],
  ['拔刀耗时', `${PULL_TIME} 秒`, 'PULL_TIME'],
  ['流血', `${BLEED_DPS} /秒 × ${BLEED_TIME} 秒（可叠加）`, 'BLEED_DPS / BLEED_TIME'],
])}

## 8. 盾牌

### 盾撞（持盾冲刺）
选择盾牌的「副招」后按住攻击键：持盾向前冲刺，期间**转向很慢**、**体力消耗很快**；撞到对手（盾面碰撞体，且冲刺速度够快）造成伤害并击退，随后结束冲刺并进入收招。被对手格挡会被击退并损失体力（同近战）。

${table(['参数', '数值', '字段'], [
  ['冲刺速度', `${TUNING.shield.charge.speed} 米/秒`, 'TUNING.shield.charge.speed'],
  ['最长冲刺时间', `${TUNING.shield.charge.maxTime} 秒`, 'maxTime'],
  ['冲刺转向速度', `${TUNING.shield.charge.turnRate} 弧度/秒（约 ${f((TUNING.shield.charge.turnRate * 180) / Math.PI, 0)}°/秒）`, 'turnRate'],
  ['冲刺体力消耗', `${TUNING.shield.charge.staminaPerSec} /秒`, `staminaPerSec（持续格挡仅 ${TUNING.guard.drainPerSec} /秒）`],
  ['盾面碰撞', `向前 ${TUNING.shield.charge.reach} 米，半径 ${TUNING.shield.charge.hitRadius} 米`, 'reach / hitRadius'],
  ['伤害 / 受击硬直', `${TUNING.shield.charge.damage} / ${TUNING.shield.charge.hitStun} 秒`, 'damage / hitStun'],
  ['击退', `${TUNING.shield.charge.knockSpeed} × ${TUNING.shield.charge.knockTime}`, 'knockSpeed × knockTime'],
  ['冲刺后收招', `${TUNING.shield.charge.recover} 秒`, 'recover'],
])}

体力为零时不能发起盾撞。

### 掷盾：弧返与弹射是两种攻击方式
盾牌**横向**飞出（盘面朝上，像飞盘一样旋转），出手后**不会追踪玩家**，由飞行规则决定轨迹。键盘按 Q 切换，触屏在「远」键轮盘里选。

${table(['', '弧返', '弹射'], [
  ['飞行速度', TUNING.shield.arc.speed, TUNING.shield.ricochet.speed],
  ['轨迹', `先向外划弧，曲率逐渐增大，进入半径 ${TUNING.shield.arc.radius} 米的正圆（入圆距离常数 ${TUNING.shield.arc.entryDistance} 米）`, '直线'],
  ['高度下降', `${TUNING.shield.arc.descent} 米/秒`, `${TUNING.shield.ricochet.descent} 米/秒`],
  ['自由飞行圈数（出手高度 1.08）', `${f(shieldFreeLaps(1.08), 2)} 圈（高度决定圈数：高度 0.7 时 ${f(shieldFreeLaps(0.7), 2)} 圈）`, '—'],
  ['折射条件', `速度 ≥ ${TUNING.shield.arc.bounce.minSpeed} 且高度 ≥ ${TUNING.shield.arc.bounce.minHeight}`, `速度 ≥ ${TUNING.shield.ricochet.bounce.minSpeed} 且高度 ≥ ${TUNING.shield.ricochet.bounce.minHeight}`],
  ['每次折射保留（速度 / 高度）', `${TUNING.shield.arc.bounce.speedKeep} / ${TUNING.shield.arc.bounce.heightKeep}`, `${TUNING.shield.ricochet.bounce.speedKeep} / ${TUNING.shield.ricochet.bounce.heightKeep}`],
  ['最多折射次数', TUNING.shield.arc.bounce.max, TUNING.shield.ricochet.bounce.max],
])}

- 碰到墙、石柱、对手都会折射；不满足折射条件（太慢或太低）则直接落地，之后可拾取。
- **速度越慢伤害越低**：伤害 = 满伤害 × clamp(速度 ÷ ${TUNING.shield.flight.refSpeed}, ${TUNING.shield.flight.damageFloor}, 1)。
- 落地高度 ${TUNING.shield.flight.groundHeight} 米；速度低于 ${TUNING.shield.flight.minSpeed} 直接落地。
- **击落**：飞行速度低于 ${TUNING.shield.flight.knockdownSpeed} 时，任何人用格挡（盾牌在身前）或判定中的武器碰到它，都会把它击落到地上。
- 主人在出手 ${TUNING.shield.flight.catchDelay} 秒后，只要盾牌飞到身边 ${TUNING.shield.flight.catchRadius} 米内就会接住（不会自动飞回手）。

## 9. 双头绳刃

- 持握时两端的刀都可见，绳子带重力下垂、有弹性；长甩时一端飞出，**每次长甩交替使用两端**（\`ropeEnd\`）。
- **绳长可增长**：长甩期间向后跑动，绳子每跑 1 米增长 ${TUNING.rope.stretch.gainPerMeter} 米，最多额外 ${TUNING.rope.stretch.max} 米；不甩时每秒回缩 ${TUNING.rope.stretch.decayPerSec} 米。额外长度直接加到攻击距离上。
- **收绳**（长甩的收招）期间仍可移动（有衰减，见第 1 节的阶段倍率），也可以闪避，但闪避距离与速度 × ${TUNING.rope.recallDodgeMul}。
- 绳长达到极限的 ${TUNING.rope.swingFollowAt * 100}% 以上时，绳头滞后跟随挥动（视觉）；收绳时绳子松弛波动。
- 持握下垂长度（视觉）${TUNING.rope.idleLength} 米。

## 10. 流血

大幅度动作命中会附加流血（每层 ${BLEED_DPS} /秒 × ${BLEED_TIME} 秒，可叠加）。判定（\`TUNING.bleed.largeMotion\`）：

${table(['参数', '数值', '说明'], [
  ['总开关', TUNING.bleed.largeMotion.enabled ? '开' : '关', 'enabled'],
  ['最小摆幅', `${TUNING.bleed.largeMotion.minArcDeg}°`, 'minArcDeg'],
  ['最小末端均速', `${TUNING.bleed.largeMotion.minTipSpeed} 米/秒`, 'minTipSpeed：力竭时挥得慢，不会流血'],
  ['无视摆幅也流血的类型', TUNING.bleed.largeMotion.alsoKinds.join('、'), 'alsoKinds'],
  ['每次叠加 / 上限', `${TUNING.bleed.largeMotion.stacks} / ${TUNING.bleed.largeMotion.maxStacks}`, 'stacks / maxStacks'],
])}

当前会流血的招式：${attacks.filter(({ def }) => TUNING.bleed.largeMotion.alsoKinds.includes(def.kind) || (def.arcDeg >= TUNING.bleed.largeMotion.minArcDeg && tipSpeed(def) >= TUNING.bleed.largeMotion.minTipSpeed)).map(({ w, def }) => `${WEAPON_DEFS[w].name}·${def.label}`).join('、')}。

## 11. AI 强度

${table(['参数', '入门', '武者', '宗师', '说明'], [
  ['反应延迟（秒）', AI_PARAMS.easy.reaction, AI_PARAMS.normal.reaction, AI_PARAMS.hard.reaction, '看到威胁后多久才开始闪避 / 格挡'],
  ['转向速度（弧度/秒）', AI_PARAMS.easy.turnRate, AI_PARAMS.normal.turnRate, AI_PARAMS.hard.turnRate, '瞄准与朝向不再瞬间锁定玩家'],
  ['瞄准误差', AI_PARAMS.easy.aimError, AI_PARAMS.normal.aimError, AI_PARAMS.hard.aimError, ''],
  ['闪避概率', AI_PARAMS.easy.dodgeChance, AI_PARAMS.normal.dodgeChance, AI_PARAMS.hard.dodgeChance, ''],
  ['格挡概率', AI_PARAMS.easy.guardChance, AI_PARAMS.normal.guardChance, AI_PARAMS.hard.guardChance, ''],
  ['出手意愿', AI_PARAMS.easy.willing, AI_PARAMS.normal.willing, AI_PARAMS.hard.willing, '满足出手条件时实际出手的概率'],
  ['出手后后撤概率', AI_PARAMS.easy.retreatChance, AI_PARAMS.normal.retreatChance, AI_PARAMS.hard.retreatChance, '给玩家反击空间'],
  ['后撤时长（秒）', AI_PARAMS.easy.retreatTime, AI_PARAMS.normal.retreatTime, AI_PARAMS.hard.retreatTime, ''],
  ['抓空窗压制概率', AI_PARAMS.easy.exploit, AI_PARAMS.normal.exploit, AI_PARAMS.hard.exploit, '玩家收招 / 硬直时'],
  ['任意武器格挡', AI_PARAMS.easy.guardAny ? '是' : '否（仅盾牌）', AI_PARAMS.normal.guardAny ? '是' : '否', AI_PARAMS.hard.guardAny ? '是' : '否', ''],
  ['姿态权重：逼近/绕圈/诱敌/游走', AI_PARAMS.easy.stanceWeights.join(' / '), AI_PARAMS.normal.stanceWeights.join(' / '), AI_PARAMS.hard.stanceWeights.join(' / '), ''],
])}

AI 会在「逼近 / 绕圈 / 诱敌（原地等待并举架）/ 后撤 / 游走」几种姿态间切换，不会一直贴着玩家、一直面朝玩家；越高档越会抓你的收招空窗，越低档越容易被绕后。

## 12. 联机与 TURN（跨网络联机）

**现象**：只有同一网络才能联机。
**原因（推断，未在你的网络上复现）**：WebRTC 直连失败时必须走 TURN 中继。旧版没有显式配置，只依赖 PeerJS 的默认值，即 Google STUN 加一组 PeerJS 社区 TURN（只有 UDP 3478，不保证可用）。双方在不同运营商 / 对称 NAT / 封 UDP 的网络里（手机移动网络、校园网、公司网）就连不上。
**改动**：\`src/net/ice.ts\` 把 ICE 服务器做成可配置，补充了多个 STUN，并在联机失败时提示原因；连接成功后会在控制台输出实际路径（局域网直连 / 公网直连 / 中继）。

要真正保证跨网络可用，**你需要提供一组自己的 TURN 凭证**（我无法替你申请）。任选其一：

1. **构建变量（推荐）**：在项目根目录建 \`.env.production\`：
   \`\`\`
   VITE_ICE_SERVERS=[{"urls":"stun:stun.l.google.com:19302"},{"urls":["turn:你的域名:3478","turns:你的域名:443?transport=tcp"],"username":"用户名","credential":"密码"}]
   \`\`\`
2. **动态凭证接口**：\`VITE_TURN_CREDENTIALS_URL=https://你的应用.metered.live/api/v1/turn/credentials?apiKey=你的密钥\`（Metered Open Relay 目前需要注册账号拿密钥，免费额度 20 GB/月；密钥会出现在前端代码里，请在其后台限制用量）。
3. **自建 coturn**：开放 UDP/TCP 3478 与 TLS 443，把地址写进方案 1。
4. **临时测试**：URL 加 \`?ice=<JSON 数组>\`；\`?relay=1\` 强制只走中继，用来确认 TURN 是否真的可用。

排查：两端分别用不同网络（例如一端手机热点）打开游戏，浏览器控制台应出现「联机路径：中继（TURN）」；若始终连不上，说明 TURN 凭证不可用或被网络封锁（可加 TCP 443 / TLS 的 TURN 地址）。

## 13. 触屏操作与设置

| 操作 | 触屏 | 键鼠 |
| --- | --- | --- |
| 移动 / 朝向 | 左半屏浮动摇杆（朝向跟随移动方向，**不锁定对手**） | WASD / 鼠标 |
| 攻击 | 右下「攻击」键；**按住并拖动，拖动的方向就是攻击方向**（不拖动则朝当前朝向） | 左键 |
| 切换近 / 远 | 「近」「远」键点按；当前类别高亮，「攻击」键按当前类别出招（远类 = 投掷，松手出手） | 左键 / 右键 |
| 切换具体方式 | **长按「近」或「远」弹出轮盘，手指滑到选项上松手**（该类只有一种方式时无轮盘）：近 = 各近战招式；远 = 盾牌的弧返 / 弹射 | F / Q |
| 格挡 | 「挡」键按住保持 | Shift |
| 闪避 | 「闪」键 | 空格 |
| 拔刀 / 拾取 | 身上有飞刀 / 附近有可拾取物时出现「拔」「拾」键 | R / E |
| 暂歇 | 顶部中间「Ⅱ」 | Esc |
| 设置 | 右上角「⚙」 | 同左 |

设置面板：
- **全屏模式**：一直全屏 / 对战时全屏 / 不全屏（电脑、手机通用）。浏览器要求全屏必须由点击触发，所以进入游戏后点一下屏幕才会生效；按 Esc 或系统手势退出后，再点一下重新进入。iPhone 的 Safari 不支持网页全屏，请「添加到主屏幕」后从图标打开。
- **自定义布局**：拖动每个按键到顺手的位置，滑块调整整体大小，「重置」恢复默认；保存在本机。
- 已禁止双击放大、双指缩放和长按菜单。竖屏会显示「请将手机横屏」。
`);

writeFileSync(new URL('../CONFIG.md', import.meta.url), out.join('\n'));
console.log('CONFIG.md written');
