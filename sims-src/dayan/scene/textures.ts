import * as THREE from "three";

export const CJK_FONT = `"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif`;

/** Fractions along the stalk where bamboo nodes sit (shared with the geometry). */
export const NODE_POSITIONS = [0.21, 0.55, 0.83];

/** Small seeded PRNG so the textures look the same on every visit. */
export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number) {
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

/** u wraps around the stalk, v runs along its length. */
export function bambooTexture() {
  const W = 128;
  const H = 1024;
  const [c, g] = canvas(W, H);
  const r = mulberry32(7);
  g.fillStyle = "#c39c62";
  g.fillRect(0, 0, W, H);
  // longitudinal fibres
  for (let i = 0; i < 260; i++) {
    g.fillStyle = r() < 0.5 ? `rgba(92,58,24,${0.05 + r() * 0.18})` : `rgba(255,228,170,${0.04 + r() * 0.14})`;
    g.fillRect(r() * W, r() * H - 100, 0.6 + r() * 1.8, 80 + r() * 500);
  }
  // patina blotches and freckles
  for (let i = 0; i < 40; i++) {
    const x = r() * W;
    const y = r() * H;
    const rad = 10 + r() * 45;
    const grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, `rgba(84,46,16,${0.1 + r() * 0.2})`);
    grd.addColorStop(1, "rgba(84,46,16,0)");
    g.fillStyle = grd;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  for (let i = 0; i < 700; i++) {
    g.fillStyle = `rgba(55,28,8,${r() * 0.5})`;
    g.fillRect(r() * W, r() * H, 1 + r(), 1 + r() * 3);
  }
  // nodes
  for (const p of NODE_POSITIONS) {
    const y = (1 - p) * H; // canvas y is flipped relative to v
    const grd = g.createLinearGradient(0, y - 22, 0, y + 22);
    grd.addColorStop(0, "rgba(70,38,12,0)");
    grd.addColorStop(0.42, "rgba(70,38,12,0.55)");
    grd.addColorStop(0.5, "rgba(245,215,150,0.75)");
    grd.addColorStop(0.6, "rgba(48,24,6,0.85)");
    grd.addColorStop(1, "rgba(70,38,12,0)");
    g.fillStyle = grd;
    g.fillRect(0, y - 22, W, 44);
  }
  // handled, darkened ends
  for (const [y0, y1] of [
    [0, 90],
    [H, H - 90],
  ]) {
    const grd = g.createLinearGradient(0, y0, 0, y1);
    grd.addColorStop(0, "rgba(50,24,8,0.85)");
    grd.addColorStop(1, "rgba(50,24,8,0)");
    g.fillStyle = grd;
    g.fillRect(0, Math.min(y0, y1), W, 90);
  }
  return toTexture(c);
}

export function linenTexture() {
  const S = 256;
  const [c, g] = canvas(S, S);
  const r = mulberry32(21);
  g.fillStyle = "#1b1a1d";
  g.fillRect(0, 0, S, S);
  const step = 4;
  for (let y = 0; y < S; y += step) {
    for (let x = 0; x < S; x += step) {
      const over = (x / step + y / step) % 2 === 0;
      const l = 30 + r() * 26;
      g.fillStyle = `rgb(${l + 6},${l + 2},${l})`;
      if (over) g.fillRect(x, y + 0.6, step, step - 1.4);
      else g.fillRect(x + 0.6, y, step - 1.4, step);
    }
  }
  // slubs — the irregular thick threads of real linen
  for (let i = 0; i < 90; i++) {
    g.fillStyle = `rgba(150,130,105,${0.08 + r() * 0.14})`;
    if (r() < 0.5) g.fillRect(r() * S, Math.floor(r() * 64) * 4, 12 + r() * 40, 2);
    else g.fillRect(Math.floor(r() * 64) * 4, r() * S, 2, 12 + r() * 40);
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function rosewoodTexture() {
  const W = 1024;
  const H = 512;
  const [c, g] = canvas(W, H);
  const r = mulberry32(99);
  g.fillStyle = "#3a140d";
  g.fillRect(0, 0, W, H);
  for (let i = 0; i < 340; i++) {
    const y = r() * H;
    const amp = 2 + r() * 12;
    const f = 0.003 + r() * 0.008;
    const ph = r() * 10;
    g.strokeStyle =
      r() < 0.6 ? `rgba(12,3,2,${0.1 + r() * 0.4})` : `rgba(150,62,32,${0.05 + r() * 0.22})`;
    g.lineWidth = 0.6 + r() * 3.5;
    g.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const yy = y + Math.sin(x * f + ph) * amp;
      if (x === 0) g.moveTo(x, yy);
      else g.lineTo(x, yy);
    }
    g.stroke();
  }
  return toTexture(c);
}

/** Meander (回纹) strip used on the mat's brocade edge. */
export function brocadeTexture() {
  const [c, g] = canvas(64, 64);
  g.fillStyle = "#3b0f12";
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = "#a8834a";
  g.lineWidth = 5;
  g.beginPath();
  g.moveTo(0, 52);
  g.lineTo(52, 52);
  g.lineTo(52, 12);
  g.lineTo(14, 12);
  g.lineTo(14, 39);
  g.lineTo(38, 39);
  g.lineTo(38, 25);
  g.lineTo(26, 25);
  g.moveTo(52, 52);
  g.lineTo(64, 52);
  g.stroke();
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function radialTexture(inner: string, mid: string) {
  const [c, g] = canvas(128, 128);
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, inner);
  grd.addColorStop(0.45, mid);
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  return toTexture(c);
}

export interface Label {
  sprite: THREE.Sprite;
  set(text: string, color?: string): void;
}

/** A text sprite whose content can be rewritten in place. */
export function makeLabel(height: number, color = "#e9c987", widthRatio = 4): Label {
  const H = 96;
  const [c, g] = canvas(H * widthRatio, H);
  const tex = toTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(height * widthRatio, height, 1);
  sprite.renderOrder = 5;
  let last = "";
  return {
    sprite,
    set(text, col = color) {
      const key = text + col;
      sprite.visible = text !== "";
      if (key === last) return;
      last = key;
      g.clearRect(0, 0, c.width, c.height);
      g.font = `600 58px ${CJK_FONT}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.shadowColor = "rgba(0,0,0,0.95)";
      g.shadowBlur = 10;
      g.fillStyle = col;
      g.fillText(text, c.width / 2, H / 2 + 3, c.width - 12);
      g.fillText(text, c.width / 2, H / 2 + 3, c.width - 12);
      tex.needsUpdate = true;
    },
  };
}
