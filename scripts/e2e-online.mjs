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

const errors = [];
function watch(page, name) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[${name} console] ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`[${name} pageerror] ${err.message}`));
}

const hostContext = await browser.newContext({ viewport: { width: 1180, height: 720 }, deviceScaleFactor: 1 });
const guestContext = await browser.newContext({ viewport: { width: 1180, height: 720 }, deviceScaleFactor: 1 });
const host = await hostContext.newPage();
const guest = await guestContext.newPage();
watch(host, 'host');
watch(guest, 'guest');

await host.goto(url, { waitUntil: 'networkidle' });
await guest.goto(url, { waitUntil: 'networkidle' });
await host.waitForFunction(() => Boolean(window.__MOSHI__?.ui));
await guest.waitForFunction(() => Boolean(window.__MOSHI__?.ui));
// Both pages are software-rendered and very slow. Freeze their live loops and
// drive simulation/input deterministically through the dev hook.
await host.evaluate(() => window.__MOSHI__.freeze());
await guest.evaluate(() => window.__MOSHI__.freeze());

// Host selects the default katana. Guest brings a spear.
await guest.locator('.weapon-card[data-weapon="spear"]').click();
await guest.waitForTimeout(80);

await host.locator('#friend-btn').click();
await host.locator('#online-overlay.visible').waitFor({ timeout: 5000 });
await host.locator('#online-create-btn').click();
await host.locator('#online-room-code').waitFor({ timeout: 30000 });
const roomCode = (await host.locator('#online-room-code').innerText()).trim();
assert(/^[A-Z0-9]{4}$/.test(roomCode), `room code is four characters (got ${roomCode})`);
await host.screenshot({ path: path.join(outDir, 'online-room.png') });
console.log(`room ${roomCode}`);

await guest.locator('#friend-btn').click();
await guest.locator('#online-code-input').fill(roomCode);
await guest.locator('#online-join-btn').click();
await host.locator('#online-start-btn').waitFor({ timeout: 30000 });
await guest.getByText('等待房主开始对战').waitFor({ timeout: 30000 });
assert((await host.locator('#online-start-btn').isVisible()), 'host sees the start button after the guest joined');
await host.screenshot({ path: path.join(outDir, 'online-lobby.png') });

await host.locator('#online-start-btn').click();
await host.waitForFunction(() => window.__MOSHI__.netMode === 'host' && window.__MOSHI__.appMode === 'playing', { timeout: 10000 });
await guest.waitForFunction(() => window.__MOSHI__.netMode === 'guest' && window.__MOSHI__.appMode === 'playing', { timeout: 15000 });
await guest.waitForFunction(() => window.__MOSHI__.sim.state.phase === 'intro', { timeout: 10000 });
const guestLoadout = await host.evaluate(() => {
  const f = window.__MOSHI__.sim.fighters[1];
  return { weapon: f.startWeapon, ammo: f.startAmmo };
});
assert(guestLoadout.weapon === 'spear' && guestLoadout.ammo === 0, 'guest spear is sent as the opponent weapon');

// Let the host fast-forward the intro and stream snapshots to the guest.
await host.evaluate(() => window.__MOSHI__.advance(150, false));
await host.waitForFunction(
  () => window.__MOSHI__.sim.state.phase === 'active' && window.__MOSHI__.input.enabled,
  { timeout: 10000 },
);
await guest.waitForFunction(
  () => window.__MOSHI__.sim.state.phase === 'active' && window.__MOSHI__.input.enabled,
  { timeout: 20000 },
);
await host.screenshot({ path: path.join(outDir, 'online-match.png') });

// ---- Host -> guest ----------------------------------------------------------
let hostInfo = await host.evaluate(() => {
  const g = window.__MOSHI__;
  return { hostX: g.sim.fighters[0].x, guestX: g.sim.fighters[1].x, timer: g.sim.state.timer };
});
let guestInfo = await guest.evaluate(() => {
  const g = window.__MOSHI__;
  return { hostX: g.sim.fighters[0].x, guestX: g.sim.fighters[1].x, timer: g.sim.state.timer };
});
assert(Math.abs(hostInfo.hostX - guestInfo.hostX) < 0.001, 'initial guest mirror tracks host position');

await host.keyboard.down('d');
await host.evaluate(() => window.__MOSHI__.advance(30, true));
await host.keyboard.up('d');
await host.waitForFunction(
  (startX) => window.__MOSHI__.sim.fighters[0].x > startX + 1.0,
  hostInfo.hostX,
  { timeout: 5000 },
);
const hostX = await host.evaluate(() => window.__MOSHI__.sim.fighters[0].x);
await guest.waitForFunction((target) => Math.abs(window.__MOSHI__.sim.fighters[0].x - target) < 0.0001, hostX, { timeout: 20000 });
const guestX = await guest.evaluate(() => window.__MOSHI__.sim.fighters[0].x);
console.log(`host->guest sync: hostX=${hostX.toFixed(3)} guestX=${guestX.toFixed(3)}`);
assert(Math.abs(hostX - guestX) < 0.0001, 'guest mirror receives host movement');

// ---- Guest -> host ----------------------------------------------------------
hostInfo = await host.evaluate(() => {
  const g = window.__MOSHI__;
  return { guestX: g.sim.fighters[1].x, phase: g.sim.state.phase, queued: g.online?.pendingInputs ?? -1 };
});
guestInfo = await guest.evaluate(() => {
  const g = window.__MOSHI__;
  return { guestX: g.sim.fighters[1].x, queued: g.online?.pendingInputs ?? -1 };
});
assert(hostInfo.phase === 'active', 'host is still active before guest input');
assert(guestInfo.guestX > 8.5 && guestInfo.guestX < 9.1, 'guest starts near the right-hand spawn');

await guest.keyboard.down('a');
// The host input queue is capped (jitter buffer), so send in small batches.
for (let batch = 0; batch < 3; batch++) {
  await guest.evaluate(() => window.__MOSHI__.advance(10, true));
  await host.waitForFunction(() => window.__MOSHI__.online?.pendingInputs === 10, { timeout: 10000 });
  await host.evaluate(() => window.__MOSHI__.advance(10, false));
}
await guest.keyboard.up('a');
// Send neutral held state after release so the host stops moving the guest.
await guest.evaluate(() => window.__MOSHI__.advance(2, true));
await host.waitForFunction(() => window.__MOSHI__.online?.pendingInputs === 2, { timeout: 10000 });
await host.evaluate(() => window.__MOSHI__.advance(2, false));
const hostGuestX = await host.evaluate(() => window.__MOSHI__.sim.fighters[1].x);
assert(hostGuestX < hostInfo.guestX - 0.03, 'guest input moves the guest on the host simulation');
await guest.waitForFunction((target) => Math.abs(window.__MOSHI__.sim.fighters[1].x - target) < 0.0001, hostGuestX, { timeout: 20000 });
const guestGuestX = await guest.evaluate(() => window.__MOSHI__.sim.fighters[1].x);
console.log(`guest->host sync: hostSees=${hostGuestX.toFixed(3)} guestSees=${guestGuestX.toFixed(3)}`);
assert(Math.abs(hostGuestX - guestGuestX) < 0.0001, 'guest input reaches the host and results stream back');

// ---- In-match Esc dialog and host leave -------------------------------------
const beforeDisconnect = await host.evaluate(() => window.__MOSHI__.appMode);
assert(beforeDisconnect === 'playing', 'host is in a live match before leaving');
await host.keyboard.press('Escape');
await host.locator('#online-quit-overlay.visible').waitFor({ timeout: 5000 });
await host.waitForFunction(() => window.__MOSHI__.input.enabled === false, { timeout: 5000 });
await host.screenshot({ path: path.join(outDir, 'online-quit.png') });
await host.locator('#online-quit-continue').click();
await host.waitForFunction(() => !document.querySelector('#online-quit-overlay')?.classList.contains('visible'));
await host.waitForFunction(() => window.__MOSHI__.input.enabled === true, { timeout: 5000 });
const afterContinue = await host.evaluate(() => ({
  mode: window.__MOSHI__.appMode,
  netMode: window.__MOSHI__.netMode,
  phase: window.__MOSHI__.sim.state.phase,
}));
assert(afterContinue.mode === 'playing' && afterContinue.netMode === 'host' && afterContinue.phase === 'active', 'continue returns to the live match');

await host.keyboard.press('Escape');
await host.locator('#online-quit-overlay.visible').waitFor({ timeout: 5000 });
await host.locator('#online-quit-leave').click();
await host.waitForFunction(
  () => window.__MOSHI__.appMode === 'menu' && window.__MOSHI__.netMode === 'local' && window.__MOSHI__.sim.state.phase === 'menu',
  { timeout: 10000 },
);
const hostAfterLeave = await host.evaluate(() => ({
  onlineOverlay: document.querySelector('#online-overlay')?.classList.contains('visible'),
  quitOverlay: document.querySelector('#online-quit-overlay')?.classList.contains('visible'),
}));
assert(!hostAfterLeave.onlineOverlay && !hostAfterLeave.quitOverlay, 'host returns cleanly to the menu');

await guest.waitForFunction(() => document.querySelector('#online-overlay')?.classList.contains('visible'), { timeout: 20000 });
const disconnectMessage = await guest.locator('#online-body').innerText();
assert(disconnectMessage.includes('与房主的连接已断开'), `guest shows the host-left message (got: ${disconnectMessage})`);
const guestAfterDisconnect = await guest.evaluate(() => ({
  mode: window.__MOSHI__.appMode,
  netMode: window.__MOSHI__.netMode,
  phase: window.__MOSHI__.sim.state.phase,
}));
assert(
  guestAfterDisconnect.mode === 'menu' && guestAfterDisconnect.netMode === 'local' && guestAfterDisconnect.phase === 'menu',
  'guest returns to local menu after the host leaves',
);
await guest.screenshot({ path: path.join(outDir, 'online-disconnected.png') });

console.log(JSON.stringify({ roomCode, errors }, null, 2));
if (errors.length) throw new Error(`Browser errors: ${errors.join(' | ')}`);
await browser.close();
console.log('ONLINE E2E OK');
