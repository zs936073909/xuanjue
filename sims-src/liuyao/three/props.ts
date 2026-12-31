import * as THREE from "three";
import { makeGlowTexture, makeNoiseTexture, makeTableTexture } from "./textures";

const bronzeMat = (color: string, roughness = 0.42) =>
  new THREE.MeshStandardMaterial({ color, metalness: 0.85, roughness, roughnessMap: makeNoiseTexture(21, 200, 80, 256) });

/** Soft studio built from emissive panels, used only for reflections. */
export function makeEnvironment(renderer: THREE.WebGLRenderer) {
  const env = new THREE.Scene();
  env.background = new THREE.Color("#140c08");
  const panel = (color: string, power: number, w: number, h: number, pos: [number, number, number]) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }),
    );
    m.position.set(...pos);
    m.lookAt(0, 0, 0);
    env.add(m);
  };
  panel("#ffd9a0", 2.6, 8, 5, [0, 8, 3]);
  panel("#ff8a3a", 3.5, 2, 4, [-8, 2, -1]);
  panel("#8fb4ff", 1.1, 2, 5, [8, 3, -3]);
  panel("#fff1d6", 1.4, 9, 1.5, [1, 3, 9]);
  panel("#c4602a", 0.8, 10, 2, [0, 2, -9]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(env, 0.03).texture;
  pmrem.dispose();
  return tex;
}

export function createTable() {
  const g = new THREE.Group();
  const W = 13;
  const D = 8;
  const lacquer = (extra: THREE.MeshPhysicalMaterialParameters) =>
    new THREE.MeshPhysicalMaterial({ roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.42, envMapIntensity: 0.4, ...extra });
  const side = lacquer({ color: "#1c0906" });
  const slab = new THREE.Mesh(new THREE.BoxGeometry(W, 0.45, D), side);
  slab.position.y = -0.235;
  slab.receiveShadow = true;
  const top = new THREE.Mesh(new THREE.PlaneGeometry(W, D), lacquer({ map: makeTableTexture(W, D) }));
  top.rotation.x = -Math.PI / 2;
  top.position.y = -0.006;
  top.receiveShadow = true;
  g.add(slab, top);

  const gilt = bronzeMat("#8d6a32", 0.38);
  for (const [w, d, x, z] of [
    [W + 0.14, 0.09, 0, D / 2],
    [W + 0.14, 0.09, 0, -D / 2],
    [0.09, D, W / 2, 0],
    [0.09, D, -W / 2, 0],
  ]) {
    const trim = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, d), gilt);
    trim.position.set(x, -0.055, z);
    g.add(trim);
  }
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.2, 2.6, 16), side);
      leg.position.set(x * (W / 2 - 0.55), -1.7, z * (D / 2 - 0.55));
      g.add(leg);
    }
  return g;
}

export function createShellStand() {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: "#3a160b", roughness: 0.45, metalness: 0.1 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.82, 0.11, 16, 72), wood);
  ring.rotation.x = Math.PI / 2;
  ring.scale.set(1.15, 0.85, 1);
  ring.position.y = 0.15;
  ring.castShadow = ring.receiveShadow = true;
  g.add(ring);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), wood);
    foot.position.set(Math.cos(a) * 0.94, 0.07, Math.sin(a) * 0.7);
    foot.scale.y = 0.7;
    g.add(foot);
  }
  return g;
}

export function createCandle(x: number, z: number, height: number, intensity: number, shadows: boolean) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const brass = bronzeMat("#8a6428", 0.35);
  const holder = new THREE.Mesh(
    new THREE.LatheGeometry(
      [[0, 0], [0.42, 0], [0.44, 0.07], [0.2, 0.14], [0.08, 0.3], [0.1, 0.5], [0.32, 0.56], [0.34, 0.63], [0, 0.63]].map(
        ([r, y]) => new THREE.Vector2(r, y),
      ),
      40,
    ),
    brass,
  );
  holder.castShadow = true;
  const wax = new THREE.Mesh(
    new THREE.CylinderGeometry(0.15, 0.16, height, 24),
    new THREE.MeshStandardMaterial({ color: "#8e1d12", roughness: 0.55, emissive: "#3a0802", emissiveIntensity: 0.7 }),
  );
  wax.position.y = 0.63 + height / 2;
  const flameY = 0.63 + height + 0.2;
  const glow = makeGlowTexture();
  const sprite = (color: string, opacity: number) => {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glow, color, opacity, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    s.position.y = flameY;
    group.add(s);
    return s;
  };
  const halo = sprite("#ff8a2a", 0.3);
  const flame = sprite("#ffa033", 1);
  const core = sprite("#fff3c8", 1);
  const light = new THREE.PointLight("#ff9a45", intensity, 22, 1.8);
  light.position.y = flameY + 0.15;
  if (shadows) {
    light.castShadow = true;
    light.shadow.mapSize.set(1024, 1024);
    light.shadow.bias = -0.004;
    light.shadow.radius = 6;
  }
  group.add(holder, wax, light);
  const phase = x * 3.7;

  const update = (t: number) => {
    const f =
      1 + 0.09 * Math.sin(t * 11 + phase) + 0.06 * Math.sin(t * 23.7 + phase * 2) + 0.04 * Math.sin(t * 5.3) * Math.sin(t * 31);
    light.intensity = intensity * f;
    light.position.x = Math.sin(t * 7.1 + phase) * 0.025;
    flame.scale.set(0.3 * (2 - f), 0.56 * f, 1);
    core.scale.set(0.13, 0.24 * f, 1);
    core.position.y = flameY - 0.06;
    flame.position.x = Math.sin(t * 9 + phase) * 0.012;
    halo.scale.setScalar(2.1 * f);
  };
  update(0);
  return { group, update };
}

/** Bronze tripod censer with three incense sticks and drifting smoke. */
export function createCenser(x: number, z: number) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const mat = bronzeMat("#5d5030", 0.46);
  const bowl = new THREE.Mesh(
    new THREE.LatheGeometry(
      [[0, 0.3], [0.45, 0.34], [0.68, 0.55], [0.72, 0.75], [0.62, 0.95], [0.72, 1.04], [0.7, 1.1], [0.56, 1.02], [0, 0.98]].map(
        ([r, y]) => new THREE.Vector2(r, y),
      ),
      48,
    ),
    mat,
  );
  bowl.castShadow = bowl.receiveShadow = true;
  group.add(bowl);
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + (i * Math.PI * 2) / 3;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.07, 0.48, 12), mat);
    leg.position.set(Math.cos(a) * 0.45, 0.22, Math.sin(a) * 0.45);
    leg.castShadow = true;
    group.add(leg);
  }
  for (const s of [-1, 1]) {
    const ear = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.05, 10, 24, Math.PI), mat);
    ear.position.set(s * 0.66, 1.08, 0);
    group.add(ear);
  }
  const glow = makeGlowTexture();
  const tips: THREE.Vector3[] = [];
  for (const s of [-1, 0, 1]) {
    const len = 0.9 - Math.abs(s) * 0.1;
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, len, 6), new THREE.MeshStandardMaterial({ color: "#7a4a2a" }));
    stick.position.set(s * 0.17, 0.98 + len / 2, 0);
    stick.rotation.z = -s * 0.1;
    const tip = new THREE.Vector3(s * (0.17 + len * 0.05), 0.98 + len, 0);
    const ember = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glow, color: "#ff5a1f", blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    ember.position.copy(tip);
    ember.scale.setScalar(0.14);
    tips.push(tip);
    group.add(stick, ember);
  }
  const smoke = Array.from({ length: 54 }, (_, i) => {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: glow, color: "#b9aa9a", transparent: true, depthWrite: false, opacity: 0 }),
    );
    group.add(s);
    return { s, tip: tips[i % 3], offset: (i / 54) * 1, seed: (i % 3) * 2.1 };
  });
  const update = (t: number) => {
    for (const p of smoke) {
      const k = (t * 0.17 + p.offset) % 1;
      p.s.position.set(
        p.tip.x + Math.sin(k * 8 - t * 0.9 + p.seed) * 0.26 * k,
        p.tip.y + k * 2.3,
        p.tip.z + Math.cos(k * 6 - t * 0.7 + p.seed) * 0.18 * k,
      );
      p.s.scale.setScalar(0.06 + k * 0.5);
      p.s.material.opacity = Math.sin(Math.PI * k) * 0.085;
    }
  };
  return { group, update };
}

/** Floating dust motes catching the candlelight. */
export function createMotes() {
  const n = 140;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    pos[i * 3] = Math.sin(i * 12.9) * 7;
    pos[i * 3 + 1] = 0.3 + Math.abs(Math.sin(i * 4.7)) * 4;
    pos[i * 3 + 2] = Math.cos(i * 7.3) * 4.5;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const points = new THREE.Points(
    geo,
    new THREE.PointsMaterial({
      map: makeGlowTexture(),
      color: "#ffc77a",
      size: 0.055,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const update = (t: number) => {
    points.position.y = Math.sin(t * 0.23) * 0.12;
    points.rotation.y = Math.sin(t * 0.05) * 0.08;
  };
  return { group: points, update };
}
