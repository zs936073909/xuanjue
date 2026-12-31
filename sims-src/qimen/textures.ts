import * as THREE from "three";
import { DOORS, Dun, PALACES, SPIRITS, STARS, earthStems, spiritSlot, type Luck } from "./data";

export const TEX = 2048;
const SERIF = `"Songti SC","STSong","Noto Serif CJK SC","Noto Serif SC","Source Han Serif SC","SimSun","KaiTi",serif`;
const STEP = Math.PI / 4;

export const DIM = {
  plateHalf: 6.7,
  plateTop: 0.5,
  bevel: 0.035,
  center: { ro: 1.08, h: 0.56 },
  spirit: { ri: 1.12, ro: 1.9, h: 0.44 },
  human: { ri: 1.94, ro: 2.72, h: 0.33 },
  stem: { ri: 2.76, ro: 3.32, h: 0.23 },
  heaven: { ri: 3.36, ro: 4.36, h: 0.14 },
};

/** Deterministic PRNG so textures look identical across redraws. */
function rng(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

type Ctx = CanvasRenderingContext2D;

export interface Surface {
  color: HTMLCanvasElement;
  bump: HTMLCanvasElement;
  rough: HTMLCanvasElement; // G = roughness, B = metalness
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  rmMap: THREE.CanvasTexture;
}

export function createSurface(anisotropy: number): Surface {
  // Painter transforms by (canvas.width / TEX), so halving physical bitmap size keeps logical coordinates exact.
  const make = (logicalSize: number = TEX) => {
    const c = document.createElement("canvas");
    c.width = c.height = Math.max(1, Math.round(logicalSize / 2));
    return c;
  };
  const color = make(TEX);
  // relief / roughness need less resolution than the lettering
  const bump = make(TEX / 2);
  const rough = make(TEX / 2);
  const tex = (c: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(c);
    t.anisotropy = anisotropy;
    return t;
  };
  const map = tex(color);
  map.colorSpace = THREE.SRGBColorSpace;
  return { color, bump, rough, map, bumpMap: tex(bump), rmMap: tex(rough) };
}

export function flush(s: Surface) {
  s.map.needsUpdate = s.bumpMap.needsUpdate = s.rmMap.needsUpdate = true;
}

/** Paints the three channels (colour, relief, roughness/metalness) in lockstep. */
class Painter {
  c: Ctx;
  b: Ctx;
  r: Ctx;
  constructor(s: Surface, rough: number, metal: number) {
    this.c = s.color.getContext("2d")!;
    this.b = s.bump.getContext("2d")!;
    this.r = s.rough.getContext("2d")!;
    for (const x of [this.c, this.b, this.r]) {
      const k = x.canvas.width / TEX;
      x.setTransform(k, 0, 0, k, 0, 0);
      x.clearRect(0, 0, TEX, TEX);
      x.textAlign = "center";
      x.textBaseline = "middle";
      x.lineCap = "round";
    }
    this.b.fillStyle = "#808080";
    this.b.fillRect(0, 0, TEX, TEX);
    this.r.fillStyle = rm(rough, metal);
    this.r.fillRect(0, 0, TEX, TEX);
  }
  each(fn: (x: Ctx) => void) {
    for (const x of [this.c, this.b, this.r]) {
      x.save();
      fn(x);
      x.restore();
    }
  }
  /** Inlaid metal stroke. */
  stroke(path: (x: Ctx) => void, color: string | CanvasGradient, width: number, raise = true) {
    const layer = (x: Ctx, style: string | CanvasGradient, w: number) => {
      x.save();
      x.strokeStyle = style;
      x.lineWidth = w;
      x.beginPath();
      path(x);
      x.stroke();
      x.restore();
    };
    layer(this.c, "rgba(0,0,0,0.65)", width + 5);
    layer(this.c, color, width);
    layer(this.b, raise ? "#d8d8d8" : "#303030", width);
    layer(this.r, rm(0.26, 0.95), width);
  }
  text(t: string, x: number, y: number, size: number, color: string, weight = 700, metal = 0.85) {
    const font = `${weight} ${size}px ${SERIF}`;
    const c = this.c;
    c.save();
    c.font = font;
    c.shadowColor = "rgba(0,0,0,0.85)";
    c.shadowBlur = size * 0.09;
    c.shadowOffsetY = size * 0.035;
    c.lineWidth = size * 0.07;
    c.strokeStyle = "rgba(10,6,2,0.8)";
    c.strokeText(t, x, y);
    c.shadowColor = "transparent";
    c.fillStyle = color;
    c.fillText(t, x, y);
    c.restore();
    for (const [ctx, style] of [
      [this.b, "#e8e8e8"],
      [this.r, rm(0.3, metal)],
    ] as const) {
      ctx.save();
      ctx.font = font;
      ctx.fillStyle = style;
      ctx.fillText(t, x, y);
      ctx.restore();
    }
  }
}

const rm = (rough: number, metal: number) =>
  `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`;

function gold(x: Ctx, cx = TEX / 2, cy = TEX / 2, r = TEX / 2) {
  const g = x.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, "#8c6a2c");
  g.addColorStop(0.25, "#f3d58a");
  g.addColorStop(0.5, "#b88d3e");
  g.addColorStop(0.75, "#f7e0a0");
  g.addColorStop(1, "#8a672a");
  return g;
}

/* ───────────────────────── material grounds ───────────────────────── */

function mottle(x: Ctx, seed: number, colors: string[], count: number, min: number, max: number) {
  const rand = rng(seed);
  for (let i = 0; i < count; i++) {
    const px = rand() * TEX;
    const py = rand() * TEX;
    const r = min + rand() * (max - min);
    const col = colors[Math.floor(rand() * colors.length)];
    const g = x.createRadialGradient(px, py, 0, px, py, r);
    g.addColorStop(0, col);
    g.addColorStop(1, col.replace(/[\d.]+\)$/, "0)"));
    x.fillStyle = g;
    x.fillRect(px - r, py - r, r * 2, r * 2);
  }
}

function speckle(x: Ctx, seed: number, count: number, light: string, dark: string) {
  const rand = rng(seed);
  for (let i = 0; i < count; i++) {
    x.fillStyle = rand() > 0.5 ? light : dark;
    const s = 1 + rand() * 3;
    x.fillRect(rand() * TEX, rand() * TEX, s, s);
  }
}

function bronze(p: Painter, base: string, seed: number) {
  const x = p.c;
  x.fillStyle = base;
  x.fillRect(0, 0, TEX, TEX);
  mottle(x, seed, ["rgba(58,110,92,0.38)", "rgba(30,18,6,0.45)", "rgba(168,126,62,0.28)"], 520, 20, 150);
  speckle(x, seed + 1, 16000, "rgba(235,200,130,0.16)", "rgba(20,12,4,0.3)");
  // lathe-turned hairlines
  const rand = rng(seed + 2);
  for (let r = 60; r < TEX / 2; r += 3 + rand() * 7) {
    x.strokeStyle = rand() > 0.5 ? "rgba(255,225,160,0.07)" : "rgba(0,0,0,0.12)";
    x.lineWidth = 1.5;
    x.beginPath();
    x.arc(TEX / 2, TEX / 2, r, 0, Math.PI * 2);
    x.stroke();
  }
}

function jade(p: Painter, base: string, seed: number) {
  const x = p.c;
  x.fillStyle = base;
  x.fillRect(0, 0, TEX, TEX);
  mottle(x, seed, ["rgba(110,180,140,0.30)", "rgba(4,30,22,0.55)", "rgba(190,225,190,0.14)"], 420, 30, 200);
  const rand = rng(seed + 3);
  for (let i = 0; i < 90; i++) {
    let px = rand() * TEX;
    let py = rand() * TEX;
    x.strokeStyle = `rgba(205,240,210,${0.05 + rand() * 0.12})`;
    x.lineWidth = 0.8 + rand() * 3;
    x.beginPath();
    x.moveTo(px, py);
    for (let s = 0; s < 5; s++) {
      const nx = px + (rand() - 0.5) * 180;
      const ny = py + (rand() - 0.5) * 180;
      x.quadraticCurveTo(px + (rand() - 0.5) * 120, py + (rand() - 0.5) * 120, nx, ny);
      px = nx;
      py = ny;
    }
    x.stroke();
  }
}

/* ───────────────────────── ring furniture ───────────────────────── */

/** Runs `fn` in a frame where palace `slot` points straight up and (0,0) sits at radius `r`. */
function atSlot(p: Painter, slot: number, r: number, fn: () => void) {
  for (const x of [p.c, p.b, p.r]) {
    x.save();
    x.translate(TEX / 2, TEX / 2);
    x.rotate(slot * STEP);
    x.translate(0, -r);
  }
  fn();
  for (const x of [p.c, p.b, p.r]) x.restore();
}

function circle(p: Painter, r: number, width: number, raise = true) {
  p.stroke((x) => x.arc(TEX / 2, TEX / 2, r, 0, Math.PI * 2), gold(p.c), width, raise);
}

/** Ornate double borders, 回纹 style teeth, palace dividers and diamond studs. */
function ringFrame(p: Painter, inner: number, outer: number, fret: boolean) {
  const c = TEX / 2;
  circle(p, outer - 10, 9);
  circle(p, outer - 28, 3);
  circle(p, inner + 10, 8);
  circle(p, inner + 25, 3);
  if (fret) {
    const n = 144;
    const r0 = outer - 52;
    const r1 = outer - 34;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const b = a + (Math.PI * 2) / n;
      p.stroke(
        (x) => {
          x.arc(c, c, r1, a, a + (b - a) * 0.66);
          x.lineTo(c + Math.cos(a + (b - a) * 0.66) * r0, c + Math.sin(a + (b - a) * 0.66) * r0);
          x.lineTo(c + Math.cos(a + (b - a) * 0.25) * r0, c + Math.sin(a + (b - a) * 0.25) * r0);
        },
        "#b8924a",
        2.5,
      );
    }
    circle(p, r0 - 8, 2.5);
  } else {
    const n = 96;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      p.each((x) => {
        x.beginPath();
        x.arc(c + Math.cos(a) * (outer - 42), c + Math.sin(a) * (outer - 42), 4.5, 0, Math.PI * 2);
        x.fillStyle = x === p.c ? "#d4ac5c" : x === p.b ? "#e0e0e0" : rm(0.25, 1);
        x.fill();
      });
    }
  }
  for (let i = 0; i < 8; i++) {
    const a = i * STEP + STEP / 2 - Math.PI / 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    for (const off of [-6, 6]) {
      p.stroke(
        (x) => {
          x.moveTo(c + cos * (inner + 12) - sin * off, c + sin * (inner + 12) + cos * off);
          x.lineTo(c + cos * (outer - 12) - sin * off, c + sin * (outer - 12) + cos * off);
        },
        gold(p.c),
        3.5,
      );
    }
    const m = (inner + outer) / 2;
    p.each((x) => {
      x.translate(c + cos * m, c + sin * m);
      x.rotate(a);
      x.beginPath();
      x.moveTo(20, 0);
      x.lineTo(0, 11);
      x.lineTo(-20, 0);
      x.lineTo(0, -11);
      x.closePath();
      x.fillStyle = x === p.c ? "#e8c573" : x === p.b ? "#f0f0f0" : rm(0.2, 1);
      x.fill();
    });
  }
}

const LUCK_COLOR: Record<Luck, string> = { 吉: "#ffe29a", 平: "#e9e2cc", 凶: "#ff8a66" };

const px = (world: number, outerWorld: number) => (world / outerWorld) * (TEX / 2);

/* ───────────────────────── individual layers ───────────────────────── */

export function drawHeaven(s: Surface) {
  const p = new Painter(s, 0.48, 0.72);
  bronze(p, "#5d4322", 11);
  const { ri, ro } = DIM.heaven;
  const inner = px(ri + DIM.bevel, ro - DIM.bevel);
  const outer = TEX / 2;
  ringFrame(p, inner, outer, true);
  STARS.forEach((star, i) => {
    const r = (inner + outer) / 2 - 22;
    atSlot(p, i, r, () => {
      p.text(star.name, 0, 0, 142, LUCK_COLOR[star.luck], 900);
      p.text("天", -135, 6, 60, "#d9bd7e");
      p.text("星", 135, 6, 60, "#d9bd7e");
      p.text(star.element, -225, 18, 38, "#9fc7b4", 600, 0.3);
      p.text(star.name === "芮" ? "禽" : star.luck, 225, 18, star.name === "芮" ? 52 : 38, star.name === "芮" ? "#ffcf8a" : "#9fc7b4", 600, 0.3);
    });
  });
  flush(s);
}

export function drawStems(s: Surface, dun: Dun, ju: number) {
  const p = new Painter(s, 0.3, 0.3);
  jade(p, "#14211f", 23);
  const { ri, ro } = DIM.stem;
  const inner = px(ri + DIM.bevel, ro - DIM.bevel);
  const outer = TEX / 2;
  ringFrame(p, inner, outer, false);
  const stems = earthStems(dun, ju);
  PALACES.forEach((pal, i) => {
    const main = stems[pal.num];
    const colour = (t: string) => ("乙丙丁".includes(t) ? "#ffd56e" : "#e4ecdf");
    atSlot(p, i, (inner + outer) / 2 - 8, () => {
      if (pal.num === 2) {
        p.text(main, -52, 0, 92, colour(main), 900);
        p.text(stems[5], 56, 4, 76, colour(stems[5]), 700);
      } else p.text(main, 0, 0, 108, colour(main), 900);
      p.text("奇仪", -190, 6, 34, "#86ab9c", 500, 0.3);
      p.text("天盘", 190, 6, 34, "#86ab9c", 500, 0.3);
    });
  });
  flush(s);
}

export function drawHuman(s: Surface) {
  const p = new Painter(s, 0.45, 0.75);
  bronze(p, "#4a331b", 37);
  const { ri, ro } = DIM.human;
  const inner = px(ri + DIM.bevel, ro - DIM.bevel);
  const outer = TEX / 2;
  ringFrame(p, inner, outer, true);
  DOORS.forEach((door, i) => {
    atSlot(p, i, (inner + outer) / 2 - 22, () => {
      p.text(door.name, -68, 0, 142, LUCK_COLOR[door.luck], 900);
      p.text("门", 78, 8, 112, "#d9bd7e", 700);
    });
  });
  flush(s);
}

export function drawSpirit(s: Surface, dun: Dun) {
  const p = new Painter(s, 0.22, 0.18);
  jade(p, "#1d5240", 51);
  const { ri, ro } = DIM.spirit;
  const inner = px(ri + DIM.bevel, ro - DIM.bevel);
  const outer = TEX / 2;
  ringFrame(p, inner, outer, false);
  SPIRITS.forEach((sp, j) => {
    atSlot(p, spiritSlot(j, dun), (inner + outer) / 2 - 12, () => {
      p.text(sp.name, 0, 0, 152, LUCK_COLOR[sp.luck], 900);
    });
  });
  flush(s);
}

/** Central 中宫 boss. Also returns an emissive mask holding only the glyphs. */
export function drawCenter(s: Surface, emissive: HTMLCanvasElement) {
  const p = new Painter(s, 0.2, 0.2);
  jade(p, "#0f3a2e", 71);
  const c = TEX / 2;
  circle(p, c - 16, 26);
  circle(p, c - 62, 8);
  circle(p, c * 0.56, 8);

  const e = emissive.getContext("2d")!;
  emissive.width = emissive.height = TEX;
  e.fillStyle = "#000";
  e.fillRect(0, 0, TEX, TEX);
  const halo = e.createRadialGradient(c, c, 0, c, c, c);
  halo.addColorStop(0, "rgba(255,190,80,0.5)");
  halo.addColorStop(0.55, "rgba(180,120,30,0.12)");
  halo.addColorStop(1, "rgba(0,0,0,0)");
  e.fillStyle = halo;
  e.fillRect(0, 0, TEX, TEX);
  e.textAlign = "center";
  e.textBaseline = "middle";
  e.strokeStyle = "#c99a45";
  for (const [r, w] of [
    [c - 16, 22],
    [c * 0.56, 8],
  ]) {
    e.lineWidth = w;
    e.beginPath();
    e.arc(c, c, r, 0, Math.PI * 2);
    e.stroke();
  }

  // eight trigrams around the heart
  PALACES.forEach((pal, i) => {
    atSlot(p, i, c * 0.73, () => {
      pal.lines.forEach((yang, k) => {
        const y = 52 - k * 52; // bottom line nearest the centre
        const segs = yang ? [[-105, 105]] : [[-105, -24], [24, 105]];
        for (const [a, b] of segs)
          p.stroke(
            (x) => {
              x.moveTo(a, y);
              x.lineTo(b, y);
            },
            "#e9c673",
            26,
          );
      });
    });
  });

  const glyphs: [string, number, number, number][] = [
    ["中", c, c - 270, 300],
    ["五", c, c + 30, 260],
    ["宫", c, c + 320, 270],
  ];
  for (const [t, x, y, size] of glyphs) {
    p.text(t, x, y, size, "#ffdf94", 900, 0.95);
    e.font = `900 ${size}px ${SERIF}`;
    e.fillStyle = "#ffd57a";
    e.fillText(t, x, y);
  }
  flush(s);
}

/** Stationary square Earth Plate (地盘九宫). */
export function drawEarth(s: Surface, dun: Dun, ju: number) {
  const p = new Painter(s, 0.3, 0.12);
  const x = p.c;
  const c = TEX / 2;
  const u = TEX / (DIM.plateHalf * 2 - 0.3); // px per world unit on the top face
  x.fillStyle = "#160b08";
  x.fillRect(0, 0, TEX, TEX);
  mottle(x, 91, ["rgba(90,22,12,0.28)", "rgba(0,0,0,0.5)", "rgba(70,35,14,0.2)"], 260, 60, 340);
  speckle(x, 92, 5000, "rgba(230,180,90,0.22)", "rgba(0,0,0,0.3)");

  const rect = (inset: number, w: number) =>
    p.stroke((k) => k.rect(inset, inset, TEX - inset * 2, TEX - inset * 2), gold(x), w);
  rect(24, 12);
  rect(48, 3);
  rect(84, 6);

  // 回纹 meander between the two outer rules
  for (let side = 0; side < 4; side++) {
    for (let i = 100; i < TEX - 120; i += 34) {
      for (const ctx of [p.c, p.b, p.r]) {
        ctx.save();
        ctx.translate(c, c);
        ctx.rotate((side * Math.PI) / 2);
        ctx.translate(-c, -c);
      }
      p.stroke(
        (k) => {
          k.moveTo(i, 76);
          k.lineTo(i, 56);
          k.lineTo(i + 24, 56);
          k.lineTo(i + 24, 70);
          k.lineTo(i + 12, 70);
          k.lineTo(i + 12, 64);
        },
        "#a8843f",
        3,
      );
      for (const ctx of [p.c, p.b, p.r]) ctx.restore();
    }
  }

  const ringEdge = (DIM.heaven.ro + 0.06) * u;
  circle(p, ringEdge, 8);
  circle(p, ringEdge + 16, 2.5);
  // fine degree ticks
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2;
    const r1 = ringEdge + (i % 5 === 0 ? 38 : 28);
    p.stroke(
      (k) => {
        k.moveTo(c + Math.cos(a) * (ringEdge + 20), c + Math.sin(a) * (ringEdge + 20));
        k.lineTo(c + Math.cos(a) * r1, c + Math.sin(a) * r1);
      },
      "#b38f48",
      2,
    );
  }

  // palace dividers
  for (let i = 0; i < 8; i++) {
    const a = i * STEP + STEP / 2 - Math.PI / 2;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const end = (c - 92) / Math.max(Math.abs(cos), Math.abs(sin));
    p.stroke(
      (k) => {
        k.moveTo(c + cos * (ringEdge + 16), c + sin * (ringEdge + 16));
        k.lineTo(c + cos * end, c + sin * end);
      },
      gold(x),
      5,
    );
  }

  const stems = earthStems(dun, ju);
  PALACES.forEach((pal, i) => {
    const diagonal = i % 2 === 1;
    const r = (diagonal ? 5.36 : 5.28) * u;
    atSlot(p, i, r, () => {
      // trigram (outermost)
      pal.lines.forEach((yang, k) => {
        const y = -68 - k * 19 + (diagonal ? -24 : 0);
        const segs = yang ? [[-58, 58]] : [[-58, -13], [13, 58]];
        for (const [a, b] of segs)
          p.stroke(
            (q) => {
              q.moveTo(a, y);
              q.lineTo(b, y);
            },
            "#e2bd68",
            10,
          );
      });
      const lift = diagonal ? -18 : 0;
      p.text(`${pal.gua}${pal.numCn}宫`, 0, -12 + lift, 82, "#f4d68c", 900);
      const stem = stems[pal.num] + (pal.num === 2 ? stems[5] : "");
      p.text(`${pal.dir} · ${pal.element}　地${stem}`, 0, 52 + lift, 43, "#cdb482", 600);
    });
  });

  // corner seals
  const corners: [string, number, number][] = [
    ["奇门", -1, -1],
    ["遁甲", 1, -1],
    [`${dun}遁`, -1, 1],
    [`${"一二三四五六七八九"[ju - 1]}局`, 1, 1],
  ];
  for (const [t, sx, sy] of corners) {
    const qx = c + sx * (c - 215);
    const qy = c + sy * (c - 215);
    p.stroke((k) => k.arc(qx, qy, 112, 0, Math.PI * 2), gold(x, qx, qy, 120), 7);
    p.stroke((k) => k.arc(qx, qy, 96, 0, Math.PI * 2), "#a8843f", 2);
    p.text(t, qx, qy + 3, 74, "#f0cf83", 900);
  }
  flush(s);
}

/** Dark hardwood table. */
export function drawWood(anisotropy: number) {
  const c = document.createElement("canvas");
  c.width = c.height = TEX / 2;
  const x = c.getContext("2d")!;
  x.scale(0.5, 0.5);
  const rand = rng(1234);
  const planks = 5;
  const h = TEX / planks;
  for (let i = 0; i < planks; i++) {
    const l = 9 + rand() * 4;
    x.fillStyle = `hsl(${18 + rand() * 6},48%,${l}%)`;
    x.fillRect(0, i * h, TEX, h);
    for (let g = 0; g < 150; g++) {
      const y0 = i * h + rand() * h;
      const amp = 2 + rand() * 9;
      const freq = 1 + Math.floor(rand() * 3);
      const phase = rand() * 6.28;
      x.strokeStyle =
        rand() > 0.42 ? `rgba(0,0,0,${0.1 + rand() * 0.3})` : `rgba(160,95,48,${0.05 + rand() * 0.14})`;
      x.lineWidth = 0.6 + rand() * 3.5;
      x.beginPath();
      for (let px0 = 0; px0 <= TEX; px0 += 32) {
        const y = y0 + Math.sin((px0 / TEX) * Math.PI * 2 * freq + phase) * amp;
        if (px0 === 0) x.moveTo(px0, y);
        else x.lineTo(px0, y);
      }
      x.stroke();
    }
    x.fillStyle = "rgba(0,0,0,0.7)";
    x.fillRect(0, i * h, TEX, 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  return t;
}
