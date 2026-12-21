import * as THREE from 'three';

function canvas2d(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return [canvas, ctx];
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function paperNoise(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  rng: () => number,
  count: number,
): void {
  for (let i = 0; i < count; i++) {
    const dark = rng() > 0.45;
    const a = 0.012 + rng() * 0.035;
    ctx.fillStyle = dark ? `rgba(72,58,38,${a})` : `rgba(255,248,228,${a})`;
    const r = 0.5 + rng() * 2.6;
    ctx.beginPath();
    ctx.arc(rng() * width, rng() * height, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function makeGlowTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = canvas2d(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.82)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.26)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Soft dark splotch used for ink blooms on the arena floor. */
export function makeInkBlotTexture(): THREE.CanvasTexture {
  const size = 256;
  const [canvas, ctx] = canvas2d(size, size);
  const rng = seeded(8417);
  for (let i = 0; i < 22; i++) {
    const a = rng() * Math.PI * 2;
    const d = rng() * 58;
    const x = size / 2 + Math.cos(a) * d;
    const y = size / 2 + Math.sin(a) * d;
    const r = 28 + rng() * 62;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(16,18,20,${0.08 + rng() * 0.1})`);
    g.addColorStop(0.55, `rgba(16,18,20,${0.04 + rng() * 0.07})`);
    g.addColorStop(1, 'rgba(16,18,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const core = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size * 0.46);
  core.addColorStop(0, 'rgba(14,16,18,0.5)');
  core.addColorStop(0.48, 'rgba(14,16,18,0.24)');
  core.addColorStop(1, 'rgba(14,16,18,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Rice-paper surroundings around the ink pond. */
export function makeOuterGroundTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 1024;
  const [canvas, ctx] = canvas2d(W, H);
  const rng = seeded(173);
  ctx.fillStyle = '#e4dac4';
  ctx.fillRect(0, 0, W, H);

  for (let i = 0; i < 60; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const r = 40 + rng() * 190;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rng() > 0.45;
    g.addColorStop(0, dark ? `rgba(45,52,52,${0.025 + rng() * 0.05})` : `rgba(255,250,236,${0.04 + rng() * 0.08})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  paperNoise(ctx, W, H, rng, 3800);
  for (let i = 0; i < 80; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const l = 20 + rng() * 90;
    ctx.strokeStyle = `rgba(32,32,30,${0.03 + rng() * 0.04})`;
    ctx.lineWidth = 0.6 + rng() * 1.8;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + l * 0.4, y + (rng() - 0.5) * 16, x + l, y + (rng() - 0.5) * 8);
    ctx.stroke();
  }
  const vignette = ctx.createRadialGradient(W / 2, H / 2, H * 0.28, W / 2, H / 2, H * 0.72);
  vignette.addColorStop(0, 'rgba(90,72,44,0)');
  vignette.addColorStop(1, 'rgba(90,72,44,0.16)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Ink pond: pale water, dark washes, brush border and an enso seal. */
export function makeFloorTexture(): THREE.CanvasTexture {
  const W = 1400;
  const H = 880;
  const [canvas, ctx] = canvas2d(W, H);
  const rng = seeded(3119);
  const cx = W / 2;
  const cy = H / 2;

  const base = ctx.createRadialGradient(cx, cy, 40, cx, cy, W * 0.68);
  base.addColorStop(0, '#a8b7b2');
  base.addColorStop(0.48, '#899b98');
  base.addColorStop(0.82, '#5f7375');
  base.addColorStop(1, '#46595d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, W, H);

  // Broad ink wash clouds suspended in the water.
  for (let i = 0; i < 80; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const r = 40 + rng() * 230;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rng() > 0.38;
    g.addColorStop(0, dark ? `rgba(9,15,19,${0.06 + rng() * 0.13})` : `rgba(242,246,235,${0.03 + rng() * 0.07})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Faint water flow lines.
  for (let i = 0; i < 70; i++) {
    const x = 60 + rng() * (W - 120);
    const y = 60 + rng() * (H - 120);
    const l = 40 + rng() * 160;
    ctx.strokeStyle = `rgba(255,250,238,${0.025 + rng() * 0.035})`;
    ctx.lineWidth = 0.7 + rng() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + l * 0.5, y + (rng() - 0.5) * 28, x + l, y + (rng() - 0.5) * 18);
    ctx.stroke();
  }

  // Central enso: pale paper ink strokes over a softer dark wash, with dry gaps.
  ctx.save();
  ctx.lineCap = 'round';
  const ensoR = 255;
  const segments = 84;
  const start = -1.25;
  const sweep = Math.PI * 2 * 0.92;
  ctx.strokeStyle = 'rgba(15,21,24,0.16)';
  ctx.lineWidth = 26;
  ctx.beginPath();
  ctx.arc(cx + 4, cy + 6, ensoR + 3, start + 0.08, start + sweep - 0.3);
  ctx.stroke();
  for (let i = 0; i < segments; i++) {
    if (i > 10 && i < 18) continue;
    if (i > 52 && i < 55) continue;
    const a0 = start + sweep * (i / segments);
    const a1 = start + sweep * ((i + 1.01) / segments);
    const weight = 1.8 + 15 * Math.pow(Math.sin((i / segments) * Math.PI), 0.8) + rng() * 4;
    ctx.strokeStyle = `rgba(243,237,220,${0.1 + rng() * 0.2})`;
    ctx.lineWidth = weight;
    ctx.beginPath();
    ctx.arc(cx + (rng() - 0.5) * 6, cy + (rng() - 0.5) * 6, ensoR + (rng() - 0.5) * 10, a0, a1);
    ctx.stroke();
  }
  ctx.restore();

  paperNoise(ctx, W, H, rng, 2600);

  // Brush-stroke border, layered to feel dry and uneven.
  const strokeBorder = (inset: number, width: number, alpha: number) => {
    const pts: [number, number][] = [];
    const step = 48;
    for (let x = inset; x < W - inset; x += step) pts.push([x, inset + (rng() - 0.5) * 10]);
    for (let y = inset; y < H - inset; y += step) pts.push([W - inset + (rng() - 0.5) * 10, y]);
    for (let x = W - inset; x > inset; x -= step) pts.push([x, H - inset + (rng() - 0.5) * 10]);
    for (let y = H - inset; y > inset; y -= step) pts.push([inset + (rng() - 0.5) * 10, y]);
    ctx.strokeStyle = `rgba(18,22,24,${alpha})`;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.stroke();
  };
  strokeBorder(16, 16, 0.5);
  strokeBorder(27, 5, 0.3);
  strokeBorder(38, 2, 0.2);

  // Paper-colored edge mist so the pond reads as an ink painting on a scroll.
  const edgeMist = ctx.createRadialGradient(cx, cy, H * 0.3, cx, cy, W * 0.63);
  edgeMist.addColorStop(0, 'rgba(239,231,211,0)');
  edgeMist.addColorStop(0.84, 'rgba(239,231,211,0.035)');
  edgeMist.addColorStop(1, 'rgba(239,231,211,0.16)');
  ctx.fillStyle = edgeMist;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/** Rice-paper panoramic backdrop with a red sun, ink mountains and bamboo. */
export function makeBackdropTexture(): THREE.CanvasTexture {
  const W = 2048;
  const H = 448;
  const [canvas, ctx] = canvas2d(W, H);
  const rng = seeded(1337);

  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#f2ead8');
  sky.addColorStop(0.55, '#e9dfc9');
  sky.addColorStop(1, '#ded3bb');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);

  // Vermilion sun with soft layered edges.
  const sx = W * 0.77;
  const sy = H * 0.33;
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = `rgba(181,48,31,${0.055 + i * 0.035})`;
    ctx.beginPath();
    ctx.arc(sx + (rng() - 0.5) * 5, sy + (rng() - 0.5) * 5, 74 - i * 9, 0, Math.PI * 2);
    ctx.fill();
  }
  const sunCore = ctx.createRadialGradient(sx - 8, sy - 10, 4, sx, sy, 74);
  sunCore.addColorStop(0, 'rgba(202,72,48,0.85)');
  sunCore.addColorStop(0.7, 'rgba(181,48,31,0.78)');
  sunCore.addColorStop(1, 'rgba(140,35,24,0.4)');
  ctx.fillStyle = sunCore;
  ctx.beginPath();
  ctx.arc(sx, sy, 66, 0, Math.PI * 2);
  ctx.fill();

  const drawRidge = (baseY: number, amp: number, color: string, alpha: number, seed: number) => {
    const rand = seeded(seed);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, H);
    ctx.lineTo(0, baseY + amp * 0.25);
    let x = 0;
    while (x < W) {
      const peakX = x + 90 + rand() * 180;
      const peakY = baseY - amp * (0.25 + rand() * 0.8);
      ctx.quadraticCurveTo(x + 55, baseY - amp * 0.12, peakX, peakY);
      x = peakX + 50 + rand() * 100;
      ctx.quadraticCurveTo(peakX + 95, peakY + amp * (0.12 + rand() * 0.2), x, baseY + amp * 0.08);
    }
    ctx.lineTo(W, H);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  };

  // Distant ridges fade into the paper; nearer ones carry more ink.
  drawRidge(H * 0.78, 92, '#9dafb2', 0.38, 31);
  drawRidge(H * 0.85, 118, '#788e93', 0.48, 733);
  drawRidge(H * 0.94, 120, '#52666b', 0.6, 1997);
  drawRidge(H * 1.04, 94, '#2f3d42', 0.72, 3671);

  // Bands of paper-colored mist between the ridge layers.
  for (const [y, h, a] of [
    [H * 0.79, H * 0.1, 0.44],
    [H * 0.89, H * 0.1, 0.34],
    [H * 0.98, H * 0.09, 0.24],
  ] as [number, number, number][]) {
    const mist = ctx.createLinearGradient(0, y - h / 2, 0, y + h / 2);
    mist.addColorStop(0, 'rgba(239,231,211,0)');
    mist.addColorStop(0.5, `rgba(239,231,211,${a})`);
    mist.addColorStop(1, 'rgba(239,231,211,0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, y - h / 2, W, h);
  }

  // Bamboo groves at both edges, kept in monochrome ink.
  const drawBamboo = (xBase: number, direction: number, scale: number) => {
    for (let s = 0; s < 4; s++) {
      const x = xBase + direction * s * 26 * scale;
      const top = H * (0.13 + rng() * 0.08);
      const bottom = H * 1.02;
      ctx.strokeStyle = `rgba(30,40,38,${0.48 + rng() * 0.18})`;
      ctx.lineWidth = 7 * scale;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, bottom);
      ctx.quadraticCurveTo(x + direction * 14 * scale, (top + bottom) / 2, x + direction * 28 * scale, top);
      ctx.stroke();
      for (let k = 1; k < 8; k++) {
        const y = bottom - ((bottom - top) * k) / 8;
        ctx.strokeStyle = 'rgba(22,28,27,0.65)';
        ctx.lineWidth = 2.2 * scale;
        ctx.beginPath();
        ctx.moveTo(x - 10 * scale + direction * (k * 2) * scale, y);
        ctx.lineTo(x + 12 * scale + direction * (k * 2) * scale, y);
        ctx.stroke();
      }
      for (let k = 0; k < 7; k++) {
        const y = top + rng() * (bottom - top) * 0.78;
        const lean = (rng() > 0.5 ? 1 : -1) * direction;
        ctx.strokeStyle = `rgba(28,40,35,${0.4 + rng() * 0.25})`;
        ctx.lineWidth = 3 * scale;
        ctx.beginPath();
        ctx.moveTo(x + direction * 8, y);
        ctx.quadraticCurveTo(x + lean * 48 * scale, y - 12 * scale, x + lean * 88 * scale, y + 16 * scale);
        ctx.stroke();
      }
    }
  };
  drawBamboo(72, 1, 1.0);
  drawBamboo(W - 72, -1, 1.0);

  paperNoise(ctx, W, H, rng, 3600);
  const vignette = ctx.createLinearGradient(0, 0, 0, H);
  vignette.addColorStop(0, 'rgba(95,73,42,0.08)');
  vignette.addColorStop(0.5, 'rgba(95,73,42,0)');
  vignette.addColorStop(1, 'rgba(65,49,29,0.2)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, W, H);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
