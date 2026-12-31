import * as THREE from "three";
import { BRANCHES, GENERALS, LODGED_STEMS, branchAngle, generalAt } from "./data";

export const FONT = '"Kaiti SC","STKaiti","KaiTi","BiauKai","Noto Serif CJK SC","Source Han Serif SC","Songti SC","SimSun",serif';

/** World dimensions shared by textures and geometry. */
export const EARTH_TOP = 8;
export const DISC_R = 2.75;
export const EARTH_CHAR_R = 3.34;
export const HEAVEN_BRANCH_R = DISC_R * 0.685;
export const HEAVEN_GENERAL_R = DISC_R * 0.875;
export const DIPPER_SCALE = DISC_R * 0.5;

// Cache expensive procedural textures across hero / reading / drawer / demo instances.
const _texCache = new Map<string, any>();
function keepShared<T>(t: T): T {
  if (t && typeof t === "object") {
    const ud = (t as any).userData;
    if (ud) ud.xjShared = true;
  }
  return t;
}
function keepSharedPair(pair: { map: any; orm: any }) {
  keepShared(pair.map);
  keepShared(pair.orm);
  return pair;
}

/** Big Dipper in unit coordinates (x right, y towards the top of the disc). */
export const DIPPER: { name: string; x: number; y: number; mag: number }[] = [
  { name: "天枢", x: 0.72, y: 0.34, mag: 1 },
  { name: "天璇", x: 0.66, y: -0.22, mag: 0.9 },
  { name: "天玑", x: 0.19, y: -0.27, mag: 0.85 },
  { name: "天权", x: 0.09, y: 0.17, mag: 0.7 },
  { name: "玉衡", x: -0.25, y: 0.25, mag: 1.05 },
  { name: "开阳", x: -0.54, y: 0.18, mag: 0.95 },
  { name: "摇光", x: -0.79, y: -0.15, mag: 1 },
];

function makeCanvas(size: number) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  return [c, c.getContext("2d")!] as const;
}

function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function toTexture(c: HTMLCanvasElement, color: boolean) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return t;
}

/**
 * Draw an engraved design twice: once as albedo, once as a data map
 * (R = height, G = roughness, B = metalness).
 */
type Ink = {
  ctx: CanvasRenderingContext2D;
  gold: string | CanvasGradient;
  dimGold: string;
  data: boolean;
};

function engraved(
  size: number,
  base: (ctx: CanvasRenderingContext2D) => void,
  dataBase: string,
  design: (ink: Ink) => void,
  outSize: number = size,
) {
  const [c, ctx] = makeCanvas(outSize);
  ctx.scale(outSize / size, outSize / size);
  base(ctx);
  const grad = ctx.createLinearGradient(0, 0, size, size);
  ["#f7dc94", "#c99a45", "#f3d083", "#b98a3a", "#ecc874"].forEach((col, i) => grad.addColorStop(i / 4, col));
  // dark groove behind the inlay
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.95)";
  ctx.shadowBlur = size / 500;
  ctx.shadowOffsetX = ctx.shadowOffsetY = size / 700;
  design({ ctx, gold: grad, dimGold: "#8d6e36", data: false });
  ctx.restore();

  const [d, dctx] = makeCanvas(outSize);
  dctx.scale(outSize / size, outSize / size);
  dctx.fillStyle = dataBase;
  dctx.fillRect(0, 0, size, size);
  design({ ctx: dctx, gold: "rgb(255,72,255)", dimGold: "rgb(170,105,210)", data: true });

  const map = toTexture(c, true);
  const orm = toTexture(d, false);
  return { map, orm };
}

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, px: number, rot = 0, weight = 700) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.font = `${weight} ${px}px ${FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(s, 0, px * 0.04);
  ctx.restore();
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, w: number) {
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}

/** Point at radius r, clockwise angle a from the top. */
const polar = (c: number, r: number, a: number) => [c + r * Math.sin(a), c - r * Math.cos(a)] as const;

/** 回纹 meander unit repeated along a straight band. */
function meander(ctx: CanvasRenderingContext2D, length: number, h: number) {
  const n = Math.floor(length / (h * 1.25));
  const w = length / n;
  ctx.lineWidth = h * 0.11;
  ctx.lineCap = "square";
  for (let i = 0; i < n; i++) {
    const x = i * w;
    const u = w / 5;
    const v = h / 4;
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x, 0);
    ctx.lineTo(x + 4 * u, 0);
    ctx.lineTo(x + 4 * u, 3 * v);
    ctx.lineTo(x + 2 * u, 3 * v);
    ctx.lineTo(x + 2 * u, 1.6 * v);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + w, h);
    ctx.stroke();
  }
}

export function earthTextures() {
  if (_texCache.has("earth")) return _texCache.get("earth");
  const S = 2048;
  const C = S / 2;
  const u = S / EARTH_TOP; // px per world unit
  const random = rng(11);

  const out = engraved(
    S,
    (ctx) => {
      const g = ctx.createRadialGradient(C, C, 200, C, C, S * 0.75);
      g.addColorStop(0, "#2a0f0a");
      g.addColorStop(0.65, "#1a0a07");
      g.addColorStop(1, "#0d0504");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
      // lacquer mottling and hairline crazing
      for (let i = 0; i < 2600; i++) {
        ctx.fillStyle = `rgba(${random() > 0.5 ? "120,40,22" : "0,0,0"},${random() * 0.09})`;
        ctx.beginPath();
        ctx.arc(random() * S, random() * S, 2 + random() * 22, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = "rgba(190,120,80,0.07)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 420; i++) {
        let x = random() * S;
        let y = random() * S;
        ctx.beginPath();
        ctx.moveTo(x, y);
        for (let k = 0; k < 4; k++) ctx.lineTo((x += (random() - 0.5) * 60), (y += (random() - 0.5) * 60));
        ctx.stroke();
      }
    },
    "rgb(0,108,30)",
    ({ ctx, gold, dimGold }) => {
      ctx.strokeStyle = gold;
      ctx.fillStyle = gold;

      // nested square borders with meander band
      const rect = (inset: number, w: number) => {
        ctx.lineWidth = w;
        ctx.strokeRect(inset, inset, S - inset * 2, S - inset * 2);
      };
      rect(30, 10);
      rect(50, 3);
      rect(112, 3);
      rect(128, 7);
      for (let side = 0; side < 4; side++) {
        ctx.save();
        ctx.translate(C, C);
        ctx.rotate((side * Math.PI) / 2);
        ctx.translate(-C + 112, -C + 62);
        meander(ctx, S - 224, 38);
        ctx.restore();
      }

      // rings around the heaven plate
      const inner = (DISC_R + 0.09) * u;
      circle(ctx, C, C, inner, 6);
      circle(ctx, C, C, inner + 18, 2);
      circle(ctx, C, C, 3.72 * u, 4);

      for (let i = 0; i < 12; i++) {
        const a = branchAngle(i);
        // palace dividers
        const edge = a + Math.PI / 12;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(...polar(C, inner + 18, edge));
        ctx.lineTo(...polar(C, 3.72 * u, edge));
        ctx.stroke();
        // degree ticks
        ctx.lineWidth = 2;
        for (let k = 1; k < 10; k++) {
          const t = a - Math.PI / 12 + (k * Math.PI) / 60;
          ctx.beginPath();
          ctx.moveTo(...polar(C, inner + 18, t));
          ctx.lineTo(...polar(C, inner + (k === 5 ? 44 : 32), t));
          ctx.stroke();
        }
        const [x, y] = polar(C, EARTH_CHAR_R * u, a);
        ctx.fillStyle = gold;
        text(ctx, BRANCHES[i], x, y, 142);
        const stems = LODGED_STEMS[i];
        if (stems) {
          ctx.fillStyle = dimGold;
          const [sx, sy] = polar(C, (EARTH_CHAR_R - 0.08) * u, a + 0.102);
          [...stems].forEach((s, k) => text(ctx, s, sx, sy + (k - (stems.length - 1) / 2) * 40, 38, 0, 500));
        }
      }

      // four corners (四维): south-up, so 巽 is top-left
      const corners: [string, string, number[], number, number][] = [
        ["巽", "地户", [0, 1, 1], -1, -1],
        ["坤", "人门", [0, 0, 0], 1, -1],
        ["乾", "天门", [1, 1, 1], 1, 1],
        ["艮", "鬼门", [1, 0, 0], -1, 1],
      ];
      for (const [name, gate, lines, dx, dy] of corners) {
        const x = C + dx * 760;
        const y = C + dy * 760;
        ctx.strokeStyle = gold;
        circle(ctx, x, y, 98, 4);
        circle(ctx, x, y, 86, 2);
        ctx.fillStyle = gold;
        // trigram, listed top line first
        lines.forEach((solid, k) => {
          const ly = y - 62 + k * 17;
          if (solid) ctx.fillRect(x - 30, ly, 60, 9);
          else {
            ctx.fillRect(x - 30, ly, 25, 9);
            ctx.fillRect(x + 5, ly, 25, 9);
          }
        });
        text(ctx, name, x, y + 22, 66);
        ctx.fillStyle = dimGold;
        text(ctx, gate, x, y + 70, 24, 0, 500);
      }
    },
    1024,
  );
  _texCache.set("earth", keepSharedPair(out));
  return out;
}

export function heavenTextures(generalChars?: readonly string[]) {
  const cacheKey = "heaven:" + (generalChars ? generalChars.join("") : "default");
  if (_texCache.has(cacheKey)) return _texCache.get(cacheKey);
  const S = 2048;
  const C = S / 2;
  const R = S / 2;
  const u = R / DISC_R;
  const random = rng(29);

  const out = engraved(
    S,
    (ctx) => {
      const g = ctx.createRadialGradient(C * 0.8, C * 0.7, 80, C, C, R);
      g.addColorStop(0, "#56472c");
      g.addColorStop(0.55, "#41351f");
      g.addColorStop(1, "#2d2414");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, S, S);
      // verdigris and tarnish
      for (let i = 0; i < 1900; i++) {
        const x = random() * S;
        const y = random() * S;
        const r = 3 + random() * random() * 70;
        const col = random();
        const blot = ctx.createRadialGradient(x, y, 0, x, y, r);
        const rgb = col < 0.35 ? "54,112,93" : col < 0.7 ? "12,9,4" : "150,112,55";
        blot.addColorStop(0, `rgba(${rgb},${0.06 + random() * 0.16})`);
        blot.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = blot;
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
      }
      // lathe marks
      ctx.strokeStyle = "rgba(255,220,150,0.045)";
      for (let r = 8; r < R; r += 7) circle(ctx, C, C, r + random() * 3, 1);
      // darker centre field for the sky
      ctx.fillStyle = "rgba(6,12,22,0.66)";
      ctx.beginPath();
      ctx.arc(C, C, R * 0.555, 0, Math.PI * 2);
      ctx.fill();
    },
    "rgb(0,118,190)",
    ({ ctx, gold, dimGold }) => {
      ctx.strokeStyle = gold;
      circle(ctx, C, C, R * 0.99, 10);
      circle(ctx, C, C, R * 0.965, 3);
      circle(ctx, C, C, R * 0.8, 6);
      circle(ctx, C, C, R * 0.782, 2);
      circle(ctx, C, C, R * 0.575, 6);
      circle(ctx, C, C, R * 0.555, 2);

      // beaded rim
      ctx.fillStyle = gold;
      for (let i = 0; i < 120; i++) {
        const [x, y] = polar(C, R * 0.978, (i * Math.PI) / 60);
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = 0; i < 12; i++) {
        const a = branchAngle(i);
        ctx.strokeStyle = gold;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(...polar(C, R * 0.575, a + Math.PI / 12));
        ctx.lineTo(...polar(C, R * 0.965, a + Math.PI / 12));
        ctx.stroke();
        ctx.fillStyle = gold;
        const [bx, by] = polar(C, HEAVEN_BRANCH_R * u, a);
        text(ctx, BRANCHES[i], bx, by, 168, a);
        const [gx, gy] = polar(C, HEAVEN_GENERAL_R * u, a);
        text(ctx, (generalChars && generalChars[i]) || GENERALS[generalAt(i)], gx, gy, 118, a);
      }

      // the 28 mansions suggested as a fine dotted circle
      ctx.fillStyle = dimGold;
      for (let i = 0; i < 28; i++) {
        const a = (i * Math.PI * 2) / 28;
        const [x, y] = polar(C, R * 0.528, a);
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Big Dipper
      const pt = (s: { x: number; y: number }) =>
        [C + s.x * DIPPER_SCALE * u, C - s.y * DIPPER_SCALE * u] as const;
      ctx.strokeStyle = dimGold;
      ctx.lineWidth = 6;
      ctx.beginPath();
      [6, 5, 4, 3, 2, 1, 0, 3].forEach((i, k) => (k ? ctx.lineTo(...pt(DIPPER[i])) : ctx.moveTo(...pt(DIPPER[i]))));
      ctx.stroke();
      for (const s of DIPPER) {
        const [x, y] = pt(s);
        ctx.fillStyle = gold;
        ctx.beginPath();
        ctx.arc(x, y, 20 * s.mag, 0, Math.PI * 2);
        ctx.fill();
        circle(ctx, x, y, 31 * s.mag, 3);
        ctx.fillStyle = dimGold;
        const below = s.y < 0;
        text(ctx, s.name, x, y + (below ? 62 : -62), 34, 0, 500);
      }
      ctx.fillStyle = dimGold;
      text(ctx, "北 斗", C, C + R * 0.36, 58);
    },
    1024,
  );
  _texCache.set(cacheKey, keepSharedPair(out));
  return out;
}

export function woodTexture() {
  if (_texCache.has("wood")) return _texCache.get("wood");
  const S = 2048;
  const [c, ctx] = makeCanvas(1024);
  ctx.scale(0.5, 0.5);
  const random = rng(5);
  const plank = S / 5;
  for (let p = 0; p < 5; p++) {
    const y0 = p * plank;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y0, S, plank);
    ctx.clip();
    const l = 9 + random() * 3;
    ctx.fillStyle = `hsl(20, 46%, ${l}%)`;
    ctx.fillRect(0, y0, S, plank);
    for (let i = 0; i < 150; i++) {
      const y = y0 + random() * plank;
      const amp = 2 + random() * 14;
      const freq = 0.001 + random() * 0.004;
      const phase = random() * 6.28;
      ctx.strokeStyle =
        random() > 0.4 ? `rgba(5,2,0,${0.1 + random() * 0.35})` : `rgba(150,82,40,${0.05 + random() * 0.14})`;
      ctx.lineWidth = 0.6 + random() * 3.2;
      ctx.beginPath();
      for (let x = 0; x <= S; x += 32) {
        const yy = y + Math.sin(x * freq + phase) * amp + Math.sin(x * freq * 3.7) * amp * 0.25;
        if (x) ctx.lineTo(x, yy);
        else ctx.moveTo(x, yy);
      }
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = "rgba(0,0,0,0.75)";
    ctx.fillRect(0, y0, S, 4);
  }
  const out = keepShared(toTexture(c, true));
  _texCache.set("wood", out);
  return out;
}

/** Soft radial sprite used for motes, stars and halos. */
export function glowTexture(inner = "rgba(255,244,214,1)", mid = "rgba(255,196,90,0.45)") {
  const [c, ctx] = makeCanvas(128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(0.25, mid);
  g.addColorStop(1, "rgba(255,160,40,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toTexture(c, true);
}

/** A single glyph with a golden bloom, drawn over the engraving when lit. */
export function glyphGlowTexture(glyph: string) {
  const key = "glyph:" + glyph;
  if (_texCache.has(key)) return _texCache.get(key);
  const [c, ctx] = makeCanvas(384);
  const halo = ctx.createRadialGradient(192, 192, 20, 192, 192, 190);
  halo.addColorStop(0, "rgba(255,176,50,0.42)");
  halo.addColorStop(1, "rgba(255,150,30,0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 384, 384);
  ctx.shadowColor = "#ffae2b";
  ctx.fillStyle = "#ffc44d";
  for (const blur of [48, 22, 8]) {
    ctx.shadowBlur = blur;
    text(ctx, glyph, 192, 192, 210);
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = "#fff0bd";
  text(ctx, glyph, 192, 192, 210);
  const out = keepShared(toTexture(c, true));
  _texCache.set(key, out);
  return out;
}
