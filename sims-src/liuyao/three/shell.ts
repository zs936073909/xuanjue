import * as THREE from "three";
import { makeNoiseTexture } from "./textures";

export const SHELL_A = 1.35; // half length (+x = mouth)
const SHELL_B = 1.02;
const SHELL_H = 0.74;
const BELLY = 0.3;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

const SEEDS: [number, number][] = [
  ...[-0.62, -0.31, 0, 0.31, 0.62].map((u) => [u, 0] as [number, number]),
  ...[-0.47, -0.155, 0.155, 0.47].flatMap((u) => [[u, 0.5], [u, -0.5]] as [number, number][]),
];

/** Returns distance to nearest groove and to the centre of the scute. */
function scute(u: number, w: number) {
  const rho = Math.hypot(u, w);
  if (rho > 0.8) {
    const n = 22;
    const a = (Math.atan2(w, u) / (Math.PI * 2)) * n;
    const seg = Math.abs(a - Math.round(a - 0.5) - 0.5);
    const edge = Math.min((0.5 - seg) * ((Math.PI * 2 * rho) / n), rho - 0.8);
    return { edge, centre: 1 };
  }
  let d1 = 9;
  let d2 = 9;
  for (const [su, sw] of SEEDS) {
    const d = Math.hypot((u - su) * 1.12, w - sw);
    if (d < d1) {
      d2 = d1;
      d1 = d;
    } else if (d < d2) d2 = d;
  }
  return { edge: Math.min((d2 - d1) * 0.55, 0.8 - rho), centre: d1 };
}

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
function vnoise(x: number, y: number) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(0, 1, x - ix);
  const fy = smooth(0, 1, y - iy);
  const a = hash(ix, iy) + (hash(ix + 1, iy) - hash(ix, iy)) * fx;
  const b = hash(ix, iy + 1) + (hash(ix + 1, iy + 1) - hash(ix, iy + 1)) * fx;
  return a + (b - a) * fy;
}

const mouth = (theta: number) => {
  const t = Math.atan2(Math.sin(theta), Math.cos(theta));
  return Math.exp(-((t / 0.48) ** 2));
};

const C = {
  groove: new THREE.Color("#141a10"),
  plate: new THREE.Color("#6e4f24"),
  high: new THREE.Color("#c29550"),
  patina: new THREE.Color("#39665a"),
};

function surface(top: boolean) {
  const NR = 110;
  const NT = 260;
  const pos: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const c = new THREE.Color();

  for (let i = 0; i <= NR; i++) {
    // denser towards the rim where curvature is high
    const rho = Math.sin((i / NR) * Math.PI * 0.5);
    for (let j = 0; j < NT; j++) {
      const th = (j / NT) * Math.PI * 2;
      const u = rho * Math.cos(th);
      const w = rho * Math.sin(th);
      const lift = mouth(th) * rho ** 3 * (top ? 0.22 : -0.13);
      let y: number;
      const noise = vnoise(u * 7 + 3, w * 7) * 0.65 + vnoise(u * 23, w * 23 + 9) * 0.35;

      if (top) {
        const s = scute(u, w);
        const plate = smooth(0.004, 0.05, s.edge);
        const rings = s.edge < 0.15 && rho < 0.8 ? Math.sin(s.edge * 150) * smooth(0.02, 0.05, s.edge) : 0;
        const boss = rho < 0.8 ? Math.max(0, 1 - s.centre / 0.14) : 0;
        const keel = Math.exp(-((w / 0.07) ** 2)) * (rho < 0.8 ? 1 : 0) * 0.03;
        y = SHELL_H * Math.pow(Math.max(0, 1 - Math.pow(rho, 2.3)), 0.62);
        y += (plate * 0.05 + rings * 0.008 + boss * 0.03 + keel) * (1 - smooth(0.96, 1, rho));
        c.copy(C.groove).lerp(C.plate, plate);
        c.lerp(C.high, clamp01(boss * 0.8 + Math.max(0, rings) * 0.55 * plate + keel * 12 + smooth(0.95, 1, rho) * 0.6));
        c.lerp(C.patina, smooth(0.52, 0.78, noise) * (0.85 - plate * 0.35));
      } else {
        const line = Math.min(
          Math.abs(w),
          ...[-0.5, -0.12, 0.3, 0.62].map((k) => Math.abs(u - k + Math.abs(w) * 0.12)),
        );
        const plate = smooth(0.003, 0.035, line);
        y = -BELLY * Math.pow(Math.max(0, 1 - rho * rho), 0.5) - plate * 0.02 * (1 - rho);
        c.copy(C.groove).lerp(C.plate, plate * 0.85);
        c.lerp(C.patina, smooth(0.55, 0.8, noise) * 0.6);
      }
      c.multiplyScalar(0.85 + noise * 0.3);
      pos.push(u * SHELL_A, y + lift, w * SHELL_B * (1 - 0.08 * Math.max(0, u)));
      col.push(c.r, c.g, c.b);
      uv.push(u * 1.5, w * 1.5);
    }
  }
  const at = (i: number, j: number) => i * NT + (j % NT);
  for (let i = 0; i < NR; i++) {
    for (let j = 0; j < NT; j++) {
      const a = at(i, j);
      const b = at(i + 1, j);
      const d = at(i, j + 1);
      const e = at(i + 1, j + 1);
      if (top) idx.push(a, d, b, b, d, e);
      else idx.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const rim = Array.from({ length: NT }, (_, j) => {
    const k = at(NR, j) * 3;
    return new THREE.Vector3(pos[k], pos[k + 1], pos[k + 2]);
  });
  return { geometry: g, rim };
}

export function createShell() {
  const group = new THREE.Group();
  const rough = makeNoiseTexture(5, 190, 90);
  const bronze = new THREE.MeshStandardMaterial({
    vertexColors: true,
    metalness: 0.78,
    roughness: 0.52,
    roughnessMap: rough,
    bumpMap: rough,
    bumpScale: 0.6,
    emissive: new THREE.Color("#ff9a3c"),
    emissiveIntensity: 0,
  });
  const inner = new THREE.MeshStandardMaterial({ color: "#1a0f06", roughness: 0.9, side: THREE.BackSide });
  const edge = new THREE.MeshStandardMaterial({ color: "#a57c3c", metalness: 0.9, roughness: 0.34, roughnessMap: rough });

  for (const top of [true, false]) {
    const { geometry, rim } = surface(top);
    const mesh = new THREE.Mesh(geometry, bronze);
    const lining = new THREE.Mesh(geometry, inner);
    lining.scale.set(0.955, 0.9, 0.955);
    const trim = new THREE.Mesh(
      new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rim, true), 300, top ? 0.036 : 0.028, 10, true),
      edge,
    );
    mesh.castShadow = trim.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh, lining, trim);
  }

  // generous invisible hit target
  const hit = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ visible: false }));
  hit.scale.set(SHELL_A * 1.08, 0.75, SHELL_B * 1.1);
  hit.position.y = 0.2;
  group.add(hit);

  return { group, hit, material: bronze };
}
