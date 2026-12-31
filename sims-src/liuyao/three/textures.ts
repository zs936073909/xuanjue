import * as THREE from "three";

const KAI = '"KaiTi", "Kaiti SC", "STKaiti", "BiauKai", "TW-Kai", "AR PL UKai CN", "Noto Serif CJK SC", "Songti SC", "SimSun", serif';

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h = w) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}

function toTexture(c: HTMLCanvasElement, color = true) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------------ coins */

export const COIN_HOLE_RATIO = 0.25; // half side of square hole / radius

/** Draws the raised (relief) parts of a coin face in the current fill / stroke style. */
function drawRelief(ctx: CanvasRenderingContext2D, S: number, face: "front" | "back") {
  const c = S / 2;
  const R = S / 2;
  const hole = R * COIN_HOLE_RATIO;

  // outer rim (郭)
  ctx.lineWidth = R * 0.11;
  ctx.beginPath();
  ctx.arc(c, c, R * 0.935, 0, Math.PI * 2);
  ctx.stroke();

  // inner square rim (好郭)
  const hr = hole + R * 0.04;
  ctx.lineWidth = R * 0.065;
  ctx.strokeRect(c - hr, c - hr, hr * 2, hr * 2);

  if (face === "front") {
    // 直读: top → bottom → right → left
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `bold ${Math.round(R * 0.43)}px ${KAI}`;
    ctx.lineWidth = R * 0.012;
    ctx.lineJoin = "round";
    const d = R * 0.61;
    const glyphs: [string, number, number][] = [
      ["乾", 0, -d],
      ["隆", 0, d],
      ["通", d, 0],
      ["寶", -d, 0],
    ];
    for (const [g, x, y] of glyphs) {
      ctx.fillText(g, c + x, c + y);
      ctx.strokeText(g, c + x, c + y);
    }
  } else {
    drawManchu(ctx, c - R * 0.58, c, R, 0);
    drawManchu(ctx, c + R * 0.58, c, R, 1);
    // 祥云 cloud scroll on top
    drawCloud(ctx, c, c - R * 0.61, R * 0.2);
    // 星月: crescent & star below
    ctx.beginPath();
    ctx.arc(c, c + R * 0.54, R * 0.17, 0.05 * Math.PI, 0.95 * Math.PI, false);
    ctx.quadraticCurveTo(c, c + R * 0.66, c + R * 0.168, c + R * 0.567);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c, c + R * 0.49, R * 0.055, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Stylised Manchu mint script (宝泉) — vertical spine with teeth and loops. */
function drawManchu(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, variant: number) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = R * 0.055;
  const u = R * 0.1;
  ctx.beginPath();
  ctx.moveTo(x, y - u * 3.4);
  ctx.lineTo(x, y + u * 2.6);
  ctx.quadraticCurveTo(x, y + u * 3.5, x + u * 1.3, y + u * 3.3);
  if (variant === 0) {
    ctx.moveTo(x, y - u * 2.5);
    ctx.quadraticCurveTo(x - u * 1.7, y - u * 2.6, x - u * 1.2, y - u * 1.3);
    ctx.lineTo(x, y - u * 1.1);
    ctx.moveTo(x, y + u * 0.2);
    ctx.lineTo(x - u * 1.3, y - u * 0.3);
    ctx.moveTo(x, y + u * 1.4);
    ctx.lineTo(x - u * 1.3, y + u * 0.9);
    ctx.moveTo(x + u * 1.1, y - u * 0.6);
    ctx.lineTo(x + u * 1.15, y - u * 0.5);
  } else {
    ctx.moveTo(x, y - u * 2.8);
    ctx.lineTo(x - u * 1.3, y - u * 3.2);
    ctx.moveTo(x, y - u * 1.2);
    ctx.bezierCurveTo(x - u * 2, y - u * 1.4, x - u * 2, y + u * 0.6, x, y + u * 0.4);
    ctx.moveTo(x, y + u * 1.6);
    ctx.lineTo(x - u * 1.2, y + u * 1.3);
    ctx.moveTo(x + u * 0.1, y - u * 2.2);
    ctx.quadraticCurveTo(x + u * 1.4, y - u * 2, x + u * 1.2, y - u * 1);
  }
  ctx.stroke();
  ctx.restore();
}

function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, s: number) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = s * 0.22;
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    for (let i = 0; i <= 50; i++) {
      const t = i / 50;
      const a = Math.PI * 2.4 * t;
      const r = s * 0.55 * (1 - t * 0.75);
      const px = x + dir * (s * 0.65 - Math.sin(a) * r);
      const py = y + Math.cos(a) * r - s * 0.05;
      if (i === 0) {
        ctx.moveTo(x, y + s * 0.62);
        ctx.quadraticCurveTo(x + dir * s * 0.3, y + s * 0.55, px, py);
      } else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(x, y - s * 0.15, s * 0.17, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export interface CoinMaps {
  map: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  rough: THREE.CanvasTexture;
}

const _coinCache = new Map<string, CoinMaps>();
export function makeCoinMaps(face: "front" | "back", seed: number): CoinMaps {
  const key = face + ":" + seed;
  if (_coinCache.has(key)) return _coinCache.get(key)!;
  const S = 512;
  const rand = rng(seed);

  // --- height / bump
  const [hc, h] = canvas(S);
  h.fillStyle = "#404040";
  h.fillRect(0, 0, S, S);
  h.filter = "blur(3px)";
  h.fillStyle = h.strokeStyle = "#e8e8e8";
  drawRelief(h, S, face);
  h.filter = "none";
  for (let i = 0; i < 2600; i++) {
    const v = rand() > 0.5 ? 255 : 0;
    h.fillStyle = `rgba(${v},${v},${v},0.12)`;
    h.beginPath();
    h.arc(rand() * S, rand() * S, rand() * 4 + 1, 0, Math.PI * 2);
    h.fill();
  }

  // --- colour: dark oxidised field, polished raised parts
  const [cc, x] = canvas(S);
  x.fillStyle = "#6b4a24";
  x.fillRect(0, 0, S, S);
  const blotch = (color: string, n: number, min: number, max: number) => {
    for (let i = 0; i < n; i++) {
      const px = rand() * S;
      const py = rand() * S;
      const r = min + rand() * (max - min);
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(${color},${0.2 + rand() * 0.35})`);
      g.addColorStop(1, `rgba(${color},0)`);
      x.fillStyle = g;
      x.fillRect(px - r, py - r, r * 2, r * 2);
    }
  };
  blotch("38,24,10", 70, 30, 170);
  blotch("62,104,82", 34, 20, 120); // verdigris
  blotch("112,56,30", 24, 20, 100); // red rust

  const [rc, rl] = canvas(S);
  rl.fillStyle = "#d9a95a";
  rl.strokeStyle = "#d9a95a";
  drawRelief(rl, S, face);
  rl.globalCompositeOperation = "source-atop";
  for (let i = 0; i < 90; i++) {
    const px = rand() * S;
    const py = rand() * S;
    const r = 15 + rand() * 80;
    const g = rl.createRadialGradient(px, py, 0, px, py, r);
    const col = rand() < 0.3 ? "72,100,70" : rand() < 0.5 ? "110,70,30" : "246,206,128";
    g.addColorStop(0, `rgba(${col},0.55)`);
    g.addColorStop(1, `rgba(${col},0)`);
    rl.fillStyle = g;
    rl.fillRect(px - r, py - r, r * 2, r * 2);
  }
  x.shadowColor = "rgba(20,10,0,0.95)";
  x.shadowBlur = 16;
  x.drawImage(rc, 0, 0);
  x.shadowBlur = 0;
  for (let i = 0; i < 5000; i++) {
    x.fillStyle = rand() > 0.6 ? "rgba(255,225,160,0.16)" : "rgba(20,12,4,0.25)";
    x.fillRect(rand() * S, rand() * S, 1 + rand() * 3, 1 + rand() * 3);
  }

  // --- roughness (green channel): polished relief, matte field
  const [qc, q] = canvas(S);
  q.fillStyle = "#909090";
  q.fillRect(0, 0, S, S);
  q.fillStyle = q.strokeStyle = "#4a4a4a";
  drawRelief(q, S, face);

  const out = { map: toTexture(cc), bump: toTexture(hc, false), rough: toTexture(qc, false) };
  out.map.userData.xjShared = true;
  out.bump.userData.xjShared = true;
  out.rough.userData.xjShared = true;
  _coinCache.set(key, out);
  return out;
}

/* ---------------------------------------------------------------- generic */

export function makeNoiseTexture(seed: number, base: number, spread: number, size = 512) {
  const rand = rng(seed);
  const [c, x] = canvas(size);
  x.fillStyle = `rgb(${base},${base},${base})`;
  x.fillRect(0, 0, size, size);
  for (let i = 0; i < 2400; i++) {
    const v = Math.max(0, Math.min(255, base + (rand() - 0.5) * spread * 2));
    x.fillStyle = `rgba(${v},${v},${v},0.6)`;
    x.beginPath();
    x.arc(rand() * size, rand() * size, 1 + rand() * rand() * 16, 0, Math.PI * 2);
    x.fill();
  }
  const t = toTexture(c, false);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Dark lacquer top with a faded gold 八卦 and 回纹 border. */
export function makeTableTexture(w: number, d: number) {
  const W = 2048;
  const H = Math.round((W * d) / w);
  const [c, x] = canvas(W, H);
  const rand = rng(77);
  const bg = x.createRadialGradient(W / 2, H / 2, 100, W / 2, H / 2, W * 0.6);
  bg.addColorStop(0, "#2a0f0a");
  bg.addColorStop(1, "#100605");
  x.fillStyle = bg;
  x.fillRect(0, 0, W, H);
  // lacquer grain
  for (let i = 0; i < 900; i++) {
    x.strokeStyle = rand() > 0.5 ? "rgba(120,40,20,0.07)" : "rgba(0,0,0,0.15)";
    x.lineWidth = 1 + rand() * 3;
    const y = rand() * H;
    const sx = rand() * W;
    const len = 100 + rand() * 600;
    x.beginPath();
    x.moveTo(sx, y);
    x.bezierCurveTo(sx + len * 0.3, y + rand() * 8 - 4, sx + len * 0.6, y + rand() * 8 - 4, sx + len, y);
    x.stroke();
  }

  const gold = "rgba(196,148,70,";
  x.strokeStyle = gold + "0.55)";
  x.lineWidth = 5;
  x.strokeRect(50, 50, W - 100, H - 100);
  x.lineWidth = 2;
  x.strokeRect(112, 112, W - 224, H - 224);

  // 回纹 meander
  const meander = (len: number) => {
    const u = 8;
    for (let p = 0; p + u * 7 <= len; p += u * 7) {
      x.beginPath();
      x.moveTo(p, u * 5);
      for (const [a, b] of [[0, 0], [5, 0], [5, 4], [2, 4], [2, 2], [3, 2]]) x.lineTo(p + a * u, b * u);
      x.stroke();
    }
  };
  x.lineWidth = 3;
  const edge = (tx: number, ty: number, rot: number, len: number) => {
    x.save();
    x.translate(tx, ty);
    x.rotate(rot);
    meander(len);
    x.restore();
  };
  edge(118, 62, 0, W - 230);
  edge(W - 118, H - 62, Math.PI, W - 230);
  edge(62, H - 118, -Math.PI / 2, H - 230);
  edge(W - 62, 118, Math.PI / 2, H - 230);

  // 八卦 centred under the coin landing area
  const cx = W / 2 + (0.45 / w) * W;
  const cy = H / 2 + (0.8 / d) * H;
  const unit = W / w;
  x.strokeStyle = gold + "0.3)";
  x.fillStyle = gold + "0.3)";
  for (const r of [1.72, 1.82, 2.55]) {
    x.lineWidth = r === 1.82 ? 2 : 4;
    x.beginPath();
    x.arc(cx, cy, r * unit, 0, Math.PI * 2);
    x.stroke();
  }
  // 先天八卦 (bits inner → outer)
  const trig = ["111", "011", "010", "001", "000", "100", "101", "110"];
  const names = ["乾", "巽", "坎", "艮", "坤", "震", "离", "兑"];
  for (let i = 0; i < 8; i++) {
    x.save();
    x.translate(cx, cy);
    x.rotate((i * Math.PI) / 4);
    const bw = 0.72 * unit;
    for (let k = 0; k < 3; k++) {
      const y = -(1.93 + k * 0.17) * unit;
      if (trig[i][k] === "1") x.fillRect(-bw / 2, y, bw, 0.085 * unit);
      else {
        x.fillRect(-bw / 2, y, bw * 0.43, 0.085 * unit);
        x.fillRect(bw * 0.07, y, bw * 0.43, 0.085 * unit);
      }
    }
    x.font = `${0.24 * unit}px ${KAI}`;
    x.textAlign = "center";
    x.textBaseline = "middle";
    x.fillText(names[i], 0, -2.73 * unit);
    x.restore();
  }
  return toTexture(c);
}

export function makeGlowTexture() {
  const [c, x] = canvas(256);
  const g = x.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.2, "rgba(255,255,255,0.55)");
  g.addColorStop(0.5, "rgba(255,255,255,0.14)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  return toTexture(c);
}

export function makeTextSprite(text: string, color: string, height: number, glow = color) {
  const fs = 96;
  const font = `bold ${fs}px ${KAI}`;
  const [measure, m] = canvas(8);
  m.font = font;
  const w = Math.ceil(m.measureText(text).width) + 60;
  measure.width = w;
  measure.height = fs + 56;
  m.font = font;
  m.textAlign = "center";
  m.textBaseline = "middle";
  m.shadowColor = glow;
  m.shadowBlur = 22;
  m.fillStyle = color;
  m.fillText(text, w / 2, measure.height / 2 + 4);
  m.fillText(text, w / 2, measure.height / 2 + 4);
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: toTexture(measure), transparent: true, depthWrite: false, toneMapped: false }),
  );
  sprite.scale.set((height * w) / measure.height, height, 1);
  return sprite;
}
