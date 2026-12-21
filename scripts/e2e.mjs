import { chromium } from 'playwright-core';
import fs from 'fs';
import path from 'path';

const url = process.env.GAME_URL || 'http://127.0.0.1:5173/';
const outDir = path.resolve('screenshots');
fs.mkdirSync(outDir, { recursive: true });
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function assert(condition, message) {
  if (!condition) throw new Error(`ASSERTION FAILED: ${message}`);
}

const browser = await chromium.launch({
  executablePath: chromePath,
  headless: true,
  args: [
    '--use-angle=swiftshader',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
    '--hide-scrollbars',
  ],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`[console] ${msg.text()}`);
});
page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));

await page.goto(url, { waitUntil: 'networkidle' });
await page.waitForTimeout(1200);
await page.screenshot({ path: path.join(outDir, 'menu.png') });

// ---- Audio mute control -----------------------------------------------------
assert((await page.locator('#menu-audio-btn').innerText()).includes('音效：开'), 'audio starts enabled');
await page.locator('#menu-audio-btn').click();
await page.waitForTimeout(80);
let audioState = await page.evaluate(() => {
  const g = window.__MOSHI__;
  const labels = Array.from(document.querySelectorAll('.audio-btn')).map((b) => b.textContent?.trim());
  return { enabled: g.audio.enabled, labels, pressed: document.querySelector('#menu-audio-btn')?.getAttribute('aria-pressed') };
});
assert(!audioState.enabled, 'menu audio button mutes the synthesizer');
assert(audioState.labels.every((label) => label === '♪ 音效：关'), 'all audio buttons show the muted label');
assert(audioState.pressed === 'false', 'audio button aria-pressed reflects mute');
await page.locator('#menu-audio-btn').click();
await page.waitForTimeout(80);
audioState = await page.evaluate(() => ({ enabled: window.__MOSHI__.audio.enabled }));
assert(audioState.enabled, 'menu audio button unmutes the synthesizer');

// ---- Menu flow -------------------------------------------------------------
assert((await page.locator('.weapon-card').count()) === 6, 'six weapon cards on the menu');
await page.locator('.weapon-card[data-weapon="knives"]').click();
await page.waitForTimeout(120);
assert((await page.locator('#weapon-detail h2').innerText()) === '飞刀', 'weapon detail switches to throwing knives');
await page.locator('.count-btn[data-count="4"]').click();
await page.locator('#opponent-select').selectOption('dagger');
await page.locator('.diff-btn[data-diff="easy"]').click();
await page.screenshot({ path: path.join(outDir, 'menu-knives.png') });

await page.locator('#start-btn').click();
await page.waitForTimeout(350);
let state = await page.evaluate(() => {
  const g = window.__MOSHI__;
  const p1 = g.sim.fighters[0];
  const p2 = g.sim.fighters[1];
  return {
    mode: document.querySelector('#app')?.getAttribute('data-mode'),
    phase: g.sim.state.phase,
    p1: { weapon: p1.weapon, ammo: p1.ammo, x: p1.x, z: p1.z },
    p2: { weapon: p2.weapon, x: p2.x, z: p2.z },
    hudVisible: document.querySelector('#hud')?.classList.contains('visible'),
    audioEnabled: g.audio.enabled,
    audioReady: g.audio.contextReady,
  };
});
assert(state.mode === 'game', 'app enters game mode after Start');
assert(state.phase === 'intro', 'match begins in intro phase');
assert(state.p1.weapon === 'knives' && state.p1.ammo === 4, 'selected weapon and four knives are used');
assert(state.p2.weapon === 'dagger', 'selected opponent weapon is used');
assert(state.hudVisible, 'HUD is visible');
assert(state.audioEnabled && state.audioReady, 'starting the game unlocks the WebAudio context');

// Fast-forward through the intro (the software renderer is very slow).
await page.evaluate(() => window.__MOSHI__.advance(150));
await page.waitForTimeout(300);
state = await page.evaluate(() => {
  const g = window.__MOSHI__;
  return {
    phase: g.sim.state.phase,
    p1x: g.sim.fighters[0].x,
    timer: g.sim.state.timer,
    inputEnabled: g.input.enabled,
  };
});
assert(state.phase === 'active', 'match is active after intro');
assert(state.inputEnabled, 'human input is enabled during the round');

// M toggles the same global mute state from inside the arena.
await page.keyboard.press('m');
await page.waitForTimeout(80);
audioState = await page.evaluate(() => ({
  enabled: window.__MOSHI__.audio.enabled,
  pressed: document.querySelector('#pause-audio-btn')?.getAttribute('aria-pressed'),
}));
assert(!audioState.enabled && audioState.pressed === 'false', 'M mutes audio during gameplay');
await page.keyboard.press('m');
await page.waitForTimeout(80);
audioState = await page.evaluate(() => ({
  enabled: window.__MOSHI__.audio.enabled,
  pressed: document.querySelector('#pause-audio-btn')?.getAttribute('aria-pressed'),
}));
assert(audioState.enabled && audioState.pressed === 'true', 'M unmutes audio during gameplay');

await page.screenshot({ path: path.join(outDir, 'gameplay.png') });

// ---- Hold the AI still for deterministic input checks ----------------------
await page.evaluate(() => {
  const g = window.__MOSHI__;
  g.__aiUpdate = g.ai.update;
  g.ai.update = () => ({
    moveX: 0, moveZ: 0, aimX: 0, aimZ: 0,
    attackHeld: false, modePressed: false, specialPressed: false,
    throwHeld: false, throwReleased: false,
    guardHeld: false, dodgePressed: false,
    interactPressed: false, pullPressed: false,
  });
  for (const f of g.sim.fighters) {
    f.attack = null;
    f.dodge = null;
    f.stunTimer = 0;
    f.knockTime = 0;
    f.pullElapsed = null;
    f.ropeZone = null;
    f.ropeRetract = 0;
    f.throwRecover = 0;
    f.facingX = f.index === 0 ? 1 : -1;
    f.facingZ = 0;
  }
});
await page.waitForTimeout(100);

// ---- Human movement through real keyboard input ----------------------------
const beforeX = state.p1x;
await page.keyboard.down('d');
await page.evaluate(() => window.__MOSHI__.advance(45, true));
await page.keyboard.up('d');
await page.waitForTimeout(100);
state = await page.evaluate(() => {
  const g = window.__MOSHI__;
  const p1 = g.sim.fighters[0];
  const p2 = g.sim.fighters[1];
  const screen = g.renderer.worldToScreen(p2.x, 0.65, p2.z);
  return {
    p1x: p1.x,
    p1z: p1.z,
    ammo: p1.ammo,
    throwHeld: p1.throwHeld,
    enemyScreen: screen,
    phase: g.sim.state.phase,
  };
});
assert(state.p1x > beforeX + 1.5, 'holding D moves the player to the right');
assert(state.phase === 'active', 'round continues after movement');

// ---- Right-click aim preview ------------------------------------------------
await page.mouse.move(state.enemyScreen.x, state.enemyScreen.y);
await page.mouse.down({ button: 'right' });
await page.evaluate(() => window.__MOSHI__.advance(3, true));
// Software WebGL renders at only a few frames per second; wait for a live render
// frame to update the preview instead of relying on a fixed sleep.
await page.waitForFunction(
  () => window.__MOSHI__.renderer.preview.group.visible && window.__MOSHI__.renderer.preview.line.visible,
  { timeout: 5000 },
);
await page.waitForTimeout(100);
const aimState = await page.evaluate(() => {
  const g = window.__MOSHI__;
  return {
    throwHeld: g.sim.fighters[0].throwHeld,
    previewVisible: g.renderer.preview.group.visible,
    lineVisible: g.renderer.preview.line.visible,
    ammo: g.sim.fighters[0].ammo,
    phase: g.sim.state.phase,
  };
});
assert(aimState.throwHeld, 'holding RMB sets the sim aim state');
assert(aimState.previewVisible && aimState.lineVisible, 'aim trajectory preview is visible');
await page.screenshot({ path: path.join(outDir, 'aim-preview.png') });

// ---- Release to throw -------------------------------------------------------
await page.mouse.up({ button: 'right' });
await page.evaluate(() => window.__MOSHI__.advance(30, true));
await page.waitForTimeout(150);
state = await page.evaluate(() => {
  const g = window.__MOSHI__;
  return {
    ammo: g.sim.fighters[0].ammo,
    projectiles: g.sim.projectiles.map((p) => ({ weapon: p.weapon, phase: p.phase })),
    pickups: g.sim.pickups.length,
    p2Stuck: g.sim.fighters[1].stuckKnives,
    p2Hp: g.sim.fighters[1].hp,
    phase: g.sim.state.phase,
  };
});
assert(state.ammo === 3, 'releasing RMB throws exactly one knife');
assert(state.projectiles.length === 0 || state.projectiles.every((p) => p.weapon === 'knives'), 'only knives are in flight');

// ---- Real LMB melee and Space dodge ----------------------------------------
const meleeInfo = await page.evaluate(() => {
  const g = window.__MOSHI__;
  const p1 = g.sim.fighters[0];
  const p2 = g.sim.fighters[1];
  p1.x = -2; p1.z = 0; p2.x = -0.9; p2.z = 0;
  for (const f of [p1, p2]) {
    f.attack = null;
    f.dodge = null;
    f.knockTime = 0;
    f.knockVX = 0;
    f.knockVZ = 0;
    f.pullElapsed = null;
    f.ropeZone = null;
    f.ropeRetract = 0;
    f.throwRecover = 0;
    f.stunTimer = 0;
    f.staminaDelay = 0;
    f.stuckKnives = 0;
    f.bleedStacks = [];
    f.hp = 100;
    f.stamina = 100;
    f.alive = true;
  }
  p2.weapon = 'none';
  p2.ammo = 0;
  p2.hp = 100;
  return { enemyScreen: g.renderer.worldToScreen(p2.x, 0.6, p2.z), ammo: p1.ammo };
});
await page.mouse.move(meleeInfo.enemyScreen.x, meleeInfo.enemyScreen.y);
await page.mouse.down({ button: 'left' });
await page.evaluate(() => window.__MOSHI__.advance(25, true));
await page.mouse.up({ button: 'left' });
await page.evaluate(() => window.__MOSHI__.advance(30, true));
const meleeState = await page.evaluate(() => {
  const g = window.__MOSHI__;
  return {
    p2hp: g.sim.fighters[1].hp,
    p1attack: g.sim.fighters[0].attack?.def.id ?? null,
    p1weapon: g.sim.fighters[0].weapon,
  };
});
assert(meleeState.p2hp < 100, `LMB melee should damage the adjacent target (got ${meleeState.p2hp})`);

// F cycles the current melee stance through real keyboard input.
await page.keyboard.press('f');
await page.evaluate(() => window.__MOSHI__.advance(2, true));
let stanceInfo = await page.evaluate(() => ({
  index: window.__MOSHI__.sim.fighters[0].attackModeIndex,
}));
assert(stanceInfo.index === 1, 'F switches to the second melee stance');
await page.keyboard.press('f');
await page.evaluate(() => window.__MOSHI__.advance(2, true));
stanceInfo = await page.evaluate(() => ({ index: window.__MOSHI__.sim.fighters[0].attackModeIndex }));
assert(stanceInfo.index === 0, 'F cycles back to the first melee stance');

await page.keyboard.press('Space');
await page.evaluate(() => window.__MOSHI__.advance(2, true));
const dodgeState = await page.evaluate(() => {
  const g = window.__MOSHI__;
  const p1 = g.sim.fighters[0];
  return { dodge: p1.dodge !== null, stamina: p1.stamina };
});
assert(dodgeState.dodge, 'Space triggers a dodge through the real keyboard');
assert(dodgeState.stamina < 100, 'the dodge consumed stamina');
await page.evaluate(() => {
  const g = window.__MOSHI__;
  const cfg = g.sim.state.config;
  g.ai.update = g.__aiUpdate;
  g.ai.reset(cfg?.difficulty ?? 'easy');
  const [p1, p2] = g.sim.fighters;
  for (const f of [p1, p2]) {
    f.attack = null;
    f.dodge = null;
    f.stunTimer = 0;
    f.knockTime = 0;
    f.knockVX = 0;
    f.knockVZ = 0;
    f.pullElapsed = null;
    f.ropeZone = null;
    f.ropeRetract = 0;
    f.throwRecover = 0;
    f.throwHeld = false;
    f.aimHeld = false;
    f.guarding = false;
    f.guardHeld = false;
    f.stuckKnives = 0;
    f.bleedStacks = [];
    f.staminaDelay = 0;
    f.hp = 100;
    f.stamina = 100;
    f.alive = true;
  }
  p1.x = -6.2; p1.z = 0;
  p2.x = 6.2; p2.z = 0;
  p1.weapon = cfg?.playerWeapon ?? 'knives';
  p1.ammo = p1.weapon === 'knives' ? (cfg?.knifeCount ?? 4) : 0;
  p2.weapon = g.sim.state.resolvedOpponent ?? 'dagger';
  p2.ammo = 0;
  g.sim.projectiles = [];
  g.sim.pickups = [];
});

// ---- Pause and resume -------------------------------------------------------
await page.keyboard.press('Escape');
await page.waitForTimeout(250);
let pause = await page.evaluate(() => ({
  paused: document.querySelector('#pause-overlay')?.classList.contains('visible'),
  attr: document.querySelector('#app')?.getAttribute('data-paused'),
  uiPaused: window.__MOSHI__.ui.isPaused(),
}));
assert(pause.paused && pause.attr === 'true' && pause.uiPaused, 'Escape opens the pause overlay');
await page.screenshot({ path: path.join(outDir, 'paused.png') });
await page.locator('#resume-btn').click();
await page.waitForTimeout(200);
pause = await page.evaluate(() => ({
  paused: document.querySelector('#pause-overlay')?.classList.contains('visible'),
  attr: document.querySelector('#app')?.getAttribute('data-paused'),
}));
assert(!pause.paused && pause.attr === 'false', 'Resume closes the pause overlay');
await page.waitForTimeout(150);

// ---- Finish the match against the idle player, then test result buttons ----
const endInfo = await page.evaluate(() => {
  const g = window.__MOSHI__;
  let guard = 0;
  while (g.sim.state.phase !== 'matchEnd' && guard < 100) {
    g.advance(600, false);
    guard++;
  }
  return {
    phase: g.sim.state.phase,
    wins: [...g.sim.state.wins],
    winner: g.sim.state.matchWinner,
    resultVisible: document.querySelector('#result-overlay')?.classList.contains('visible'),
    resultText: document.querySelector('#result-winner')?.textContent,
  };
});
assert(endInfo.phase === 'matchEnd', 'match reaches matchEnd');
assert(endInfo.resultVisible, 'result overlay appears');
assert((endInfo.resultText || '').includes('胜'), 'result overlay names the winner');
await page.screenshot({ path: path.join(outDir, 'result.png') });

await page.locator('#rematch-btn').click();
await page.waitForTimeout(300);
let rematch = await page.evaluate(() => {
  const g = window.__MOSHI__;
  return {
    mode: document.querySelector('#app')?.getAttribute('data-mode'),
    phase: g.sim.state.phase,
    round: g.sim.state.round,
    resultVisible: document.querySelector('#result-overlay')?.classList.contains('visible'),
    wins: [...g.sim.state.wins],
  };
});
assert(rematch.mode === 'game' && !rematch.resultVisible, 'rematch returns to the game view');
assert(rematch.phase === 'intro' && rematch.round === 1 && rematch.wins[0] === 0, 'rematch starts a fresh match');

// Start the round, open pause, then return to the weapon menu.
await page.evaluate(() => window.__MOSHI__.advance(150));
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
await page.locator('#pause-menu-btn').click();
await page.waitForTimeout(250);
const menuInfo = await page.evaluate(() => ({
  mode: document.querySelector('#app')?.getAttribute('data-mode'),
  menuVisible: document.querySelector('#menu-overlay')?.classList.contains('visible'),
  hudVisible: document.querySelector('#hud')?.classList.contains('visible'),
  phase: window.__MOSHI__.sim.state.phase,
}));
assert(menuInfo.mode === 'menu' && menuInfo.menuVisible && !menuInfo.hudVisible, 'pause menu returns to the weapon menu');
assert(menuInfo.phase === 'menu', 'simulation returns to menu preview');

console.log('E2E OK');
console.log(JSON.stringify({ endInfo, rematch, menuInfo }, null, 2));
console.log('ERRORS:', errors.length ? errors.join('\n') : '(none)');
if (errors.length) process.exitCode = 1;
await browser.close();
