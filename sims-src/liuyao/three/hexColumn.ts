import * as THREE from "three";
import { isMoving, isYang, lineTitle, type LineValue } from "../lib/yijing";
import { makeGlowTexture, makeTextSprite } from "./textures";

const WIDTH = 1.3;
const GAP = 0.3;
const BASE = 0.55;
const STEP = 0.44;
const THICK = 0.13;

interface Entry {
  group: THREE.Group;
  glows: THREE.Sprite[];
  marker: THREE.Object3D | null;
  born: number;
  index: number;
}

export class HexColumn {
  readonly group = new THREE.Group();
  private glow = makeGlowTexture();
  private ghosts: THREE.Mesh[] = [];
  private entries: Entry[] = [];
  private title: THREE.Sprite;

  constructor(label: string, private color: string, ghost = true) {
    this.title = makeTextSprite(label, "#f4d79a", 0.4, "#b5651d");
    this.title.position.y = BASE + STEP * 6 + 0.12;
    this.group.add(this.title);
    if (ghost) {
      const mat = new THREE.MeshBasicMaterial({ color: "#d9a85c", transparent: true, opacity: 0.09, depthWrite: false });
      for (let i = 0; i < 6; i++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, THICK * 0.7, 0.04), mat);
        m.position.y = BASE + STEP * i;
        this.ghosts.push(m);
        this.group.add(m);
      }
    }
  }

  /** World position of a line slot. */
  slot(index: number, out = new THREE.Vector3()) {
    this.group.updateMatrixWorld();
    return this.group.localToWorld(out.set(0, BASE + STEP * index, 0));
  }

  add(index: number, value: LineValue, now: number, delay = 0) {
    const yang = isYang(value);
    const moving = isMoving(value);
    const color = moving ? "#ff6a3d" : this.color;
    const g = new THREE.Group();
    g.position.y = BASE + STEP * index;
    const core = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.08),
      toneMapped: false,
    });
    const glows: THREE.Sprite[] = [];
    const glowAt = (x: number, w: number, h: number, c: string, opacity: number) => {
      const s = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: this.glow,
          color: c,
          opacity,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      s.position.set(x, 0, -0.28);
      s.scale.set(w, h, 1);
      s.userData.opacity = opacity;
      glows.push(s);
      g.add(s);
    };
    const seg = (x: number, w: number) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, THICK, 0.08), core);
      m.position.x = x;
      g.add(m);
      glowAt(x, w * 1.75, THICK * 4.2, color, 0.6);
    };
    if (yang) seg(0, WIDTH);
    else {
      const w = (WIDTH - GAP) / 2;
      seg(-(GAP + w) / 2, w);
      seg((GAP + w) / 2, w);
    }

    let marker: THREE.Object3D | null = null;
    if (moving) {
      const red = new THREE.MeshBasicMaterial({ color: "#ffd0b0", toneMapped: false });
      marker = new THREE.Group();
      if (yang) {
        // 老阳 ○
        const backing = new THREE.Mesh(new THREE.CircleGeometry(0.16, 32), new THREE.MeshBasicMaterial({ color: "#3a0d05" }));
        backing.position.z = 0.05;
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.028, 12, 48), red);
        ring.position.z = 0.07;
        marker.add(backing, ring);
      } else {
        // 老阴 ✕
        for (const a of [Math.PI / 4, -Math.PI / 4]) {
          const bar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.052, 0.05), red);
          bar.rotation.z = a;
          marker.add(bar);
        }
      }
      g.add(marker);
      glowAt(0, 0.8, 0.8, "#ff3b14", 0.65);
    }

    const label = makeTextSprite(lineTitle(index, yang), moving ? "#ffb08a" : "#f1d9a6", 0.27, moving ? "#d8360f" : "#8a5a1e");
    label.position.x = WIDTH / 2 + 0.34;
    g.add(label);

    g.visible = false;
    this.group.add(g);
    if (this.ghosts[index]) this.ghosts[index].visible = false;
    this.entries.push({ group: g, glows, marker, born: now + delay, index });
  }

  update(t: number) {
    for (const e of this.entries) {
      const age = t - e.born;
      if (age < 0) continue;
      e.group.visible = true;
      const k = Math.min(1, age / 0.7);
      const ease = 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2; // gentle overshoot
      e.group.scale.set(Math.max(0.001, ease), 1, 1);
      e.group.position.y = BASE + STEP * e.index + Math.sin(t * 1.4 + e.index * 0.7) * 0.018;
      const flash = 1 + (1 - k) * 1.6;
      const pulse = 0.88 + 0.12 * Math.sin(t * 2.2 + e.index);
      for (const s of e.glows) s.material.opacity = Math.min(1, s.userData.opacity * flash * pulse);
      if (e.marker) e.marker.scale.setScalar(1 + 0.08 * Math.sin(t * 3.4));
    }
  }

  setTitleVisible(v: boolean) {
    this.title.visible = v;
  }

  clear() {
    for (const e of this.entries) {
      this.group.remove(e.group);
      e.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
        if (o instanceof THREE.Sprite) {
          if (o.material.map !== this.glow) o.material.map?.dispose();
          o.material.dispose();
        }
      });
    }
    this.entries = [];
    this.ghosts.forEach((g) => (g.visible = true));
  }
}
