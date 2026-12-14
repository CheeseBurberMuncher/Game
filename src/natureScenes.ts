export interface NatureScene {
  id: string;
  label: string;
  canvas: HTMLCanvasElement;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function valueNoise1D(x: number, randTable: number[]): number {
  const len = randTable.length;
  const xi = Math.floor(x);
  const t = x - xi;
  const u = t * t * (3 - 2 * t);
  const a = randTable[((xi % len) + len) % len];
  const b = randTable[(((xi + 1) % len) + len) % len];
  return a + (b - a) * u;
}

function fbm1D(x: number, randTable: number[], octaves = 4): number {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * valueNoise1D(x * freq, randTable);
    norm += amp;
    amp *= 0.5;
    freq *= 2.05;
  }
  return value / norm;
}

function makeNoiseTable(seed: number, size = 256): number[] {
  const r = seededRand(seed);
  const arr: number[] = [];
  for (let i = 0; i < size; i++) arr.push(r());
  return arr;
}

function drawSoftClouds(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  count: number,
  yMin: number,
  yMax: number,
  colorTop: string,
  colorBottom: string,
) {
  const rand = seededRand(seed);
  for (let i = 0; i < count; i++) {
    const cx = rand() * w;
    const cy = yMin * h + rand() * (yMax - yMin) * h;
    const rx = (0.14 + rand() * 0.24) * w;
    const ry = (0.025 + rand() * 0.045) * h;
    const grad = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry);
    grad.addColorStop(0, colorTop);
    grad.addColorStop(1, colorBottom);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, (rand() - 0.5) * 0.14, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawMountainRidge(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseY: number,
  amp: number,
  freq: number,
  seed: number,
  fillStyle: string | CanvasGradient,
  snowCapColor?: string,
) {
  const table = makeNoiseTable(seed);
  ctx.beginPath();
  ctx.moveTo(0, h);
  const pts: Array<{ x: number; y: number }> = [];
  for (let x = 0; x <= w; x += 4) {
    const n = fbm1D((x / w) * freq, table, 5);
    const ridge = 1 - Math.abs(n * 2 - 1);
    const y = baseY * h - ridge * amp * h;
    pts.push({ x, y });
    ctx.lineTo(x, y);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();

  if (snowCapColor) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = snowCapColor;
    ctx.beginPath();
    const snowLimit = (baseY - amp * 0.52) * h;
    ctx.moveTo(0, snowLimit);
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const wobble = Math.sin(p.x * 0.05 + seed) * 10 + Math.cos(p.x * 0.13) * 5;
      ctx.lineTo(p.x, Math.max(p.y, snowLimit + wobble));
    }
    ctx.lineTo(w, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();

    // Subtle ridge crevice shading
    const rand = seededRand(seed + 77);
    ctx.strokeStyle = 'rgba(10, 14, 28, 0.14)';
    for (let i = 4; i < pts.length - 4; i += 6) {
      if (rand() < 0.55) {
        const p = pts[i];
        ctx.lineWidth = 1.5 + rand() * 3.5;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + (rand() - 0.3) * 28, p.y + (0.06 + rand() * 0.12) * h);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Valley mist softening near the ridge base
  const valleyMist = ctx.createLinearGradient(0, (baseY - 0.06) * h, 0, (baseY + 0.09) * h);
  valleyMist.addColorStop(0, 'rgba(220, 210, 215, 0)');
  valleyMist.addColorStop(0.55, 'rgba(220, 210, 215, 0.10)');
  valleyMist.addColorStop(1, 'rgba(220, 210, 215, 0)');
  ctx.fillStyle = valleyMist;
  ctx.fillRect(0, (baseY - 0.06) * h, w, 0.15 * h);
}

function drawPineTreeRow(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  baseY: number,
  scale: number,
  seed: number,
  color: string,
) {
  const rand = seededRand(seed);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  let x = -12;
  while (x < w + 18) {
    const treeH = (26 + rand() * 38) * scale;
    const treeW = treeH * (0.28 + rand() * 0.14);
    const y = baseY * h + (rand() - 0.5) * 9 * scale;

    // Central trunk taper
    ctx.beginPath();
    ctx.moveTo(x, y - treeH);
    ctx.lineTo(x - Math.max(1.2, 2.2 * scale), y);
    ctx.lineTo(x + Math.max(1.2, 2.2 * scale), y);
    ctx.closePath();
    ctx.fill();

    // Irregular organic conifer boughs instead of flat vector triangles
    const boughs = 7;
    for (let b = 0; b < boughs; b++) {
      const t = b / (boughs - 1);
      const by = y - treeH * (0.14 + t * 0.8);
      const bw = treeW * (1 - t * 0.82) * (0.85 + rand() * 0.35);
      const droop = (3 + rand() * 5) * scale;
      ctx.lineWidth = Math.max(1.5, (3.2 - t * 1.6) * scale);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x - bw, by + droop);
      ctx.quadraticCurveTo(x - bw * 0.35, by - droop * 0.35, x, by - droop * 0.55);
      ctx.quadraticCurveTo(x + bw * 0.35, by - droop * 0.35, x + bw, by + droop);
      ctx.stroke();
    }
    x += (8 + rand() * 13) * scale;
  }
}

function applyAtmosphericGrain(ctx: CanvasRenderingContext2D, size: number, seed: number) {
  const imgData = ctx.getImageData(0, 0, size, size);
  const data = imgData.data;
  let s = seed >>> 0;
  for (let i = 0; i < data.length; i += 4) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const n = (((s >>> 24) & 0xff) / 255 - 0.5) * 14;
    data[i] = Math.max(0, Math.min(255, data[i] + n));
    data[i + 1] = Math.max(0, Math.min(255, data[i + 1] + n));
    data[i + 2] = Math.max(0, Math.min(255, data[i + 2] + n));
  }
  ctx.putImageData(imgData, 0, 0);
}

function createAlpineSunsetLake(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, size * 0.62);
  sky.addColorStop(0, '#182442');
  sky.addColorStop(0.35, '#463f6b');
  sky.addColorStop(0.68, '#b9655c');
  sky.addColorStop(1, '#f4b672');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size);

  const sunX = size * 0.52;
  const sunY = size * 0.49;
  const sunGlow = ctx.createRadialGradient(sunX, sunY, 6, sunX, sunY, size * 0.34);
  sunGlow.addColorStop(0, 'rgba(255, 247, 214, 0.95)');
  sunGlow.addColorStop(0.18, 'rgba(255, 206, 128, 0.72)');
  sunGlow.addColorStop(0.55, 'rgba(240, 130, 88, 0.24)');
  sunGlow.addColorStop(1, 'rgba(240, 130, 88, 0)');
  ctx.fillStyle = sunGlow;
  ctx.fillRect(0, 0, size, size);

  drawSoftClouds(ctx, size, size, 17, 14, 0.14, 0.44, 'rgba(255, 198, 152, 0.28)', 'rgba(130, 74, 96, 0.08)');

  const farGrad = ctx.createLinearGradient(0, size * 0.25, 0, size * 0.65);
  farGrad.addColorStop(0, '#4f466b');
  farGrad.addColorStop(1, '#2f2c48');
  drawMountainRidge(ctx, size, size, 0.59, 0.23, 3.6, 101, farGrad, 'rgba(255, 226, 200, 0.42)');

  const midGrad = ctx.createLinearGradient(0, size * 0.35, 0, size * 0.68);
  midGrad.addColorStop(0, '#2a2640');
  midGrad.addColorStop(1, '#191b2d');
  drawMountainRidge(ctx, size, size, 0.64, 0.19, 4.8, 205, midGrad, 'rgba(245, 200, 174, 0.28)');

  // Lake water
  const waterY = size * 0.63;
  const lake = ctx.createLinearGradient(0, waterY, 0, size);
  lake.addColorStop(0, '#cf8967');
  lake.addColorStop(0.28, '#534565');
  lake.addColorStop(0.7, '#1d253d');
  lake.addColorStop(1, '#0e1324');
  ctx.fillStyle = lake;
  ctx.fillRect(0, waterY, size, size - waterY);

  // Shimmering sun reflection on lake
  const rand = seededRand(88);
  for (let i = 0; i < 65; i++) {
    const t = i / 65;
    const ry = waterY + 6 + t * (size - waterY - 12);
    const spread = (0.04 + t * 0.22) * size;
    const rx = sunX + (rand() - 0.5) * spread;
    const rw = (16 + rand() * 54) * (1 - t * 0.45);
    ctx.fillStyle = `rgba(255, 220, 155, ${(0.34 * (1 - t * 0.65)).toFixed(3)})`;
    ctx.fillRect(rx - rw * 0.5, ry, rw, 2 + rand() * 2);
  }

  drawPineTreeRow(ctx, size, size, 0.645, 0.8, 303, '#111624');
  drawPineTreeRow(ctx, size, size, 0.96, 1.85, 404, '#080b13');
  return c;
}

function createMistyPineForest(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, size);
  sky.addColorStop(0, '#1f3b3a');
  sky.addColorStop(0.4, '#4c7b6f');
  sky.addColorStop(0.72, '#9ec4aa');
  sky.addColorStop(1, '#10241f');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size);

  // Golden morning mist sunbeams
  const beamOriginX = size * 0.72;
  const beamOriginY = size * 0.12;
  for (let i = 0; i < 6; i++) {
    ctx.save();
    const angle = 0.25 + i * 0.14;
    ctx.fillStyle = 'rgba(255, 240, 185, 0.11)';
    ctx.beginPath();
    ctx.moveTo(beamOriginX, beamOriginY);
    ctx.lineTo(beamOriginX - Math.sin(angle) * size * 1.1, size);
    ctx.lineTo(beamOriginX - Math.sin(angle + 0.09) * size * 1.1, size);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const ridgeColors = ['#3c675d', '#2b5249', '#1e3e37', '#132a24'];
  const baseYs = [0.46, 0.57, 0.69, 0.82];
  for (let i = 0; i < 4; i++) {
    drawMountainRidge(ctx, size, size, baseYs[i], 0.11, 3.2 + i, 510 + i * 31, ridgeColors[i]);
    drawPineTreeRow(ctx, size, size, baseYs[i] - 0.01, 0.55 + i * 0.35, 610 + i * 17, ridgeColors[i]);
    const mist = ctx.createLinearGradient(0, (baseYs[i] - 0.08) * size, 0, (baseYs[i] + 0.12) * size);
    mist.addColorStop(0, 'rgba(205, 232, 214, 0)');
    mist.addColorStop(0.5, 'rgba(205, 232, 214, 0.24)');
    mist.addColorStop(1, 'rgba(205, 232, 214, 0)');
    ctx.fillStyle = mist;
    ctx.fillRect(0, (baseYs[i] - 0.08) * size, size, size * 0.2);
  }

  // Mossy floor & ferns
  const floor = ctx.createLinearGradient(0, size * 0.82, 0, size);
  floor.addColorStop(0, '#132a23');
  floor.addColorStop(1, '#091612');
  ctx.fillStyle = floor;
  ctx.fillRect(0, size * 0.84, size, size * 0.16);
  drawPineTreeRow(ctx, size, size, 0.99, 2.2, 777, '#07110e');

  return c;
}

function createAuroraFjord(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, size * 0.68);
  sky.addColorStop(0, '#040917');
  sky.addColorStop(0.55, '#0b1c2d');
  sky.addColorStop(1, '#123244');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size);

  const rand = seededRand(909);
  for (let i = 0; i < 120; i++) {
    const sx = rand() * size;
    const sy = rand() * size * 0.52;
    const sr = 0.6 + rand() * 1.4;
    ctx.fillStyle = `rgba(225, 240, 255, ${(0.25 + rand() * 0.65).toFixed(2)})`;
    ctx.beginPath();
    ctx.arc(sx, sy, sr, 0, Math.PI * 2);
    ctx.fill();
  }

  // Aurora ribbons
  const table = makeNoiseTable(950);
  for (let band = 0; band < 3; band++) {
    ctx.save();
    for (let x = 0; x < size; x += 6) {
      const wave = fbm1D(x * 0.004 + band * 1.7, table, 3);
      const yTop = size * (0.09 + band * 0.07) + wave * size * 0.18;
      const height = size * (0.16 + wave * 0.12);
      const grad = ctx.createLinearGradient(x, yTop, x, yTop + height);
      grad.addColorStop(0, 'rgba(60, 245, 185, 0)');
      grad.addColorStop(0.35, band === 1 ? 'rgba(130, 120, 255, 0.24)' : 'rgba(56, 238, 168, 0.30)');
      grad.addColorStop(0.8, 'rgba(34, 196, 175, 0.12)');
      grad.addColorStop(1, 'rgba(34, 196, 175, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(x, yTop, 7, height);
    }
    ctx.restore();
  }

  const mountainGrad = ctx.createLinearGradient(0, size * 0.36, 0, size * 0.66);
  mountainGrad.addColorStop(0, '#1b2e44');
  mountainGrad.addColorStop(1, '#09111d');
  drawMountainRidge(ctx, size, size, 0.63, 0.22, 4.1, 912, mountainGrad, 'rgba(170, 232, 235, 0.36)');

  const fjordY = size * 0.62;
  const fjord = ctx.createLinearGradient(0, fjordY, 0, size);
  fjord.addColorStop(0, '#103443');
  fjord.addColorStop(0.45, '#0b2232');
  fjord.addColorStop(1, '#050d17');
  ctx.fillStyle = fjord;
  ctx.fillRect(0, fjordY, size, size - fjordY);

  // Aurora water reflections
  for (let i = 0; i < 45; i++) {
    const ry = fjordY + 8 + rand() * (size - fjordY - 16);
    const rx = size * 0.2 + rand() * size * 0.6;
    const rw = 20 + rand() * 75;
    ctx.fillStyle = `rgba(68, 235, 176, ${(0.08 + rand() * 0.14).toFixed(3)})`;
    ctx.fillRect(rx - rw * 0.5, ry, rw, 2 + rand() * 2);
  }
  drawPineTreeRow(ctx, size, size, 0.635, 0.68, 944, '#050b13');
  return c;
}

function createGoldenOceanDawn(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const horizon = size * 0.54;
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#22416a');
  sky.addColorStop(0.45, '#59829d');
  sky.addColorStop(0.8, '#e0a97c');
  sky.addColorStop(1, '#fde1a3');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, horizon);

  const sunX = size * 0.45;
  const sunY = horizon - 8;
  const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, size * 0.36);
  glow.addColorStop(0, '#fffce6');
  glow.addColorStop(0.14, 'rgba(255, 224, 152, 0.85)');
  glow.addColorStop(0.55, 'rgba(255, 168, 108, 0.24)');
  glow.addColorStop(1, 'rgba(255, 168, 108, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  drawSoftClouds(ctx, size, size, 42, 12, 0.12, 0.42, 'rgba(255, 232, 198, 0.35)', 'rgba(195, 130, 120, 0.08)');

  const sea = ctx.createLinearGradient(0, horizon, 0, size);
  sea.addColorStop(0, '#e3a57a');
  sea.addColorStop(0.24, '#2d687b');
  sea.addColorStop(0.68, '#134054');
  sea.addColorStop(1, '#0a2533');
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizon, size, size - horizon);

  // Sun reflection & rolling waves
  const rand = seededRand(121);
  for (let i = 0; i < 85; i++) {
    const t = i / 85;
    const wy = horizon + 4 + t * (size - horizon - 10);
    const isSunColumn = Math.abs(rand() - 0.5) < 0.35;
    const wx = isSunColumn ? sunX + (rand() - 0.5) * (0.08 + t * 0.28) * size : rand() * size;
    const ww = (18 + rand() * 72) * (0.5 + t * 0.8);
    ctx.fillStyle = isSunColumn
      ? `rgba(255, 232, 172, ${(0.42 * (1 - t * 0.5)).toFixed(3)})`
      : `rgba(175, 225, 235, ${(0.12 + rand() * 0.12).toFixed(3)})`;
    ctx.fillRect(wx - ww * 0.5, wy, ww, 1.5 + t * 2.5);
  }

  // Headland cliff silhouette on right
  ctx.fillStyle = '#182430';
  ctx.beginPath();
  ctx.moveTo(size * 0.72, horizon + 6);
  ctx.quadraticCurveTo(size * 0.84, horizon - size * 0.12, size, horizon - size * 0.08);
  ctx.lineTo(size, horizon + 12);
  ctx.closePath();
  ctx.fill();

  return c;
}

function createCanyonWaterfall(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, size * 0.4);
  sky.addColorStop(0, '#3e77a8');
  sky.addColorStop(1, '#b7dbdc');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size);

  // Sunlit misty canyon walls
  const leftWall = ctx.createLinearGradient(0, 0, size * 0.5, size);
  leftWall.addColorStop(0, '#5d6b52');
  leftWall.addColorStop(0.5, '#3b4a3e');
  leftWall.addColorStop(1, '#1c2a24');
  ctx.fillStyle = leftWall;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(size * 0.42, size * 0.16);
  ctx.lineTo(size * 0.36, size * 0.72);
  ctx.lineTo(0, size);
  ctx.closePath();
  ctx.fill();

  const rightWall = ctx.createLinearGradient(size, 0, size * 0.5, size);
  rightWall.addColorStop(0, '#6a7859');
  rightWall.addColorStop(0.5, '#384b3e');
  rightWall.addColorStop(1, '#1a2721');
  ctx.fillStyle = rightWall;
  ctx.beginPath();
  ctx.moveTo(size, 0);
  ctx.lineTo(size * 0.58, size * 0.14);
  ctx.lineTo(size * 0.64, size * 0.72);
  ctx.lineTo(size, size);
  ctx.closePath();
  ctx.fill();

  // Turquoise plunge pool
  const pool = ctx.createLinearGradient(0, size * 0.68, 0, size);
  pool.addColorStop(0, '#369c9b');
  pool.addColorStop(0.5, '#1d6973');
  pool.addColorStop(1, '#0d3642');
  ctx.fillStyle = pool;
  ctx.fillRect(0, size * 0.68, size, size * 0.32);

  // Waterfall cascade
  const rand = seededRand(515);
  const fallGrad = ctx.createLinearGradient(0, size * 0.14, 0, size * 0.74);
  fallGrad.addColorStop(0, 'rgba(235, 250, 255, 0.92)');
  fallGrad.addColorStop(0.7, 'rgba(210, 244, 250, 0.8)');
  fallGrad.addColorStop(1, 'rgba(235, 252, 255, 0.96)');
  ctx.fillStyle = fallGrad;
  ctx.fillRect(size * 0.43, size * 0.15, size * 0.14, size * 0.57);

  for (let i = 0; i < 40; i++) {
    const fx = size * (0.435 + rand() * 0.13);
    const fy = size * (0.16 + rand() * 0.52);
    const fh = 18 + rand() * 48;
    ctx.fillStyle = `rgba(255, 255, 255, ${(0.25 + rand() * 0.45).toFixed(2)})`;
    ctx.fillRect(fx, fy, 2 + rand() * 3, fh);
  }

  // Rising mist cloud at plunge pool base
  for (let i = 0; i < 16; i++) {
    const mx = size * (0.3 + rand() * 0.4);
    const my = size * (0.68 + rand() * 0.1);
    const mr = size * (0.07 + rand() * 0.08);
    const mg = ctx.createRadialGradient(mx, my, 4, mx, my, mr);
    mg.addColorStop(0, 'rgba(235, 252, 255, 0.38)');
    mg.addColorStop(1, 'rgba(235, 252, 255, 0)');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function createBlossomValley(size: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  const sky = ctx.createLinearGradient(0, 0, 0, size * 0.65);
  sky.addColorStop(0, '#5d7ca6');
  sky.addColorStop(0.5, '#c6b5cb');
  sky.addColorStop(1, '#fbe0d6');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, size, size);

  drawMountainRidge(ctx, size, size, 0.6, 0.24, 2.8, 801, '#6f7796', 'rgba(255, 244, 246, 0.55)');
  drawMountainRidge(ctx, size, size, 0.68, 0.14, 4.2, 805, '#465668');

  const meadow = ctx.createLinearGradient(0, size * 0.67, 0, size);
  meadow.addColorStop(0, '#4f7a5b');
  meadow.addColorStop(1, '#203b2a');
  ctx.fillStyle = meadow;
  ctx.fillRect(0, size * 0.67, size, size * 0.33);

  // Soft sakura clusters in foreground
  const rand = seededRand(822);
  for (let i = 0; i < 42; i++) {
    const cx = (i < 21 ? rand() * 0.42 : 0.58 + rand() * 0.42) * size;
    const cy = size * (0.28 + rand() * 0.42);
    const r = size * (0.04 + rand() * 0.06);
    const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, r);
    g.addColorStop(0, 'rgba(255, 224, 232, 0.92)');
    g.addColorStop(0.65, 'rgba(244, 168, 189, 0.78)');
    g.addColorStop(1, 'rgba(244, 168, 189, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

export function createBuiltinNatureScenes(size = 720): NatureScene[] {
  const scenes: NatureScene[] = [
    { id: 'alpine-sunset', label: 'Alpine Sunset Lake', canvas: createAlpineSunsetLake(size) },
    { id: 'misty-forest', label: 'Misty Pine Forest', canvas: createMistyPineForest(size) },
    { id: 'aurora-fjord', label: 'Aurora Fjord', canvas: createAuroraFjord(size) },
    { id: 'ocean-dawn', label: 'Golden Ocean Dawn', canvas: createGoldenOceanDawn(size) },
    { id: 'canyon-waterfall', label: 'Canyon Waterfall', canvas: createCanyonWaterfall(size) },
    { id: 'blossom-valley', label: 'Blossom Valley', canvas: createBlossomValley(size) },
  ];
  scenes.forEach((sc, idx) => {
    const ctx = sc.canvas.getContext('2d');
    if (ctx) applyAtmosphericGrain(ctx, size, 1337 + idx * 97);
  });
  return scenes;
}

export function loadImageFileToScene(file: File, size = 720): Promise<NatureScene> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const minSide = Math.min(img.width, img.height);
      if (minSide <= 0) {
        URL.revokeObjectURL(url);
        reject(new Error('Image has zero dimensions.'));
        return;
      }
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d')!;
      const sx = (img.width - minSide) * 0.5;
      const sy = (img.height - minSide) * 0.5;
      ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve({
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: file.name.replace(/\.[^.]+$/, '') || 'Custom Photo',
        canvas: c,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not decode image file.'));
    };
    img.src = url;
  });
}
