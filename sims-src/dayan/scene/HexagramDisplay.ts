/** The six-line hexagram that floats beside the mat, built bottom → top. */
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { hexagramOf, lineName, type Line } from "../divination/dayan";
import { makeLabel, radialTexture, type Label } from "./textures";

const GAP = 0.66;
const rowY = (i: number) => (i - 2.5) * GAP;

interface Row {
  bars: THREE.Group | null;
  glows: THREE.Mesh[];
  moving: boolean;
  age: number;
  ghost: THREE.Mesh;
  label: Label;
  mark: Label;
}

export class HexagramDisplay {
  readonly group = new THREE.Group();
  private rows: Row[] = [];
  private title = makeLabel(0.66, "#f4d99b", 7);
  private sub = makeLabel(0.42, "#b99a68", 8);
  private count = 0;
  private yangGeo = new RoundedBoxGeometry(2.4, 0.26, 0.14, 3, 0.07);
  private yinGeo = new RoundedBoxGeometry(1.04, 0.26, 0.14, 3, 0.07);
  private gold = new THREE.MeshBasicMaterial({ color: "#eabb5e", toneMapped: false, fog: false });
  private crimson = new THREE.MeshBasicMaterial({ color: "#c0142f", toneMapped: false, fog: false });
  private edge = new THREE.LineBasicMaterial({ color: "#ffd56a", toneMapped: false, fog: false });
  private goldGlowTex = radialTexture("rgba(255,196,90,0.75)", "rgba(255,160,50,0.22)");
  private redGlowTex = radialTexture("rgba(255,110,60,0.95)", "rgba(200,20,50,0.4)");

  constructor() {
    const ghostMat = new THREE.MeshBasicMaterial({
      color: "#c9a25e",
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      fog: false,
    });
    for (let i = 0; i < 6; i++) {
      const ghost = new THREE.Mesh(this.yangGeo, ghostMat);
      ghost.position.y = rowY(i);
      const label = makeLabel(0.4, "#d8bb82", 2.4);
      label.sprite.position.set(-1.75, rowY(i), 0);
      const mark = makeLabel(0.46, "#ff5a4d", 1.2);
      mark.sprite.position.set(1.55, rowY(i), 0);
      this.group.add(ghost, label.sprite, mark.sprite);
      this.rows.push({ bars: null, glows: [], moving: false, age: 0, ghost, label, mark });
    }
    this.title.sprite.position.set(0, rowY(5) + 1.25, 0);
    this.sub.sprite.position.set(0, rowY(5) + 0.68, 0);
    this.group.add(this.title.sprite, this.sub.sprite);
    this.setLines([]);
  }

  setLines(lines: Line[]) {
    if (lines.length < this.count) {
      for (const row of this.rows) this.clearRow(row);
      this.count = 0;
    }
    for (let i = this.count; i < lines.length; i++) this.addRow(i, lines[i]);
    this.count = lines.length;
    this.rows.forEach((row, i) => {
      row.ghost.visible = i >= lines.length;
      row.label.set(i < lines.length ? lineName(i, lines[i].yang) : "");
      row.mark.set(i < lines.length && lines[i].moving ? (lines[i].yang ? "○" : "✕") : "");
    });
    if (lines.length === 6) {
      const hex = hexagramOf(lines.map((l) => l.yang));
      this.title.set(hex.name);
      this.sub.set(`第${hex.number}卦 · 本卦`);
    } else {
      this.title.set("卦象");
      this.sub.set(`六爻 ${lines.length} / 6`);
    }
  }

  private addRow(i: number, line: Line) {
    const row = this.rows[i];
    const bars = new THREE.Group();
    bars.position.y = rowY(i);
    const geo = line.yang ? this.yangGeo : this.yinGeo;
    for (const x of line.yang ? [0] : [-0.68, 0.68]) {
      const bar = new THREE.Mesh(geo, line.moving ? this.crimson : this.gold);
      bar.position.x = x;
      if (line.moving) bar.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), this.edge));
      const glow = new THREE.Mesh(
        new THREE.PlaneGeometry(line.yang ? 3.6 : 1.8, 0.95),
        new THREE.MeshBasicMaterial({
          map: line.moving ? this.redGlowTex : this.goldGlowTex,
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          fog: false,
        }),
      );
      glow.position.set(x, 0, -0.1);
      bars.add(glow, bar);
      row.glows.push(glow);
    }
    bars.scale.x = 0.001;
    row.bars = bars;
    row.moving = line.moving;
    row.age = 0;
    this.group.add(bars);
  }

  private clearRow(row: Row) {
    if (!row.bars) return;
    for (const g of row.glows) {
      g.geometry.dispose();
      (g.material as THREE.Material).dispose();
    }
    row.bars.traverse((o) => {
      if (o instanceof THREE.LineSegments) o.geometry.dispose();
    });
    this.group.remove(row.bars);
    row.bars = null;
    row.glows = [];
  }

  update(dt: number, time: number, camera: THREE.Camera, anchor: THREE.Vector3) {
    this.group.position.copy(anchor);
    this.group.position.y += Math.sin(time * 0.8) * 0.09;
    this.group.quaternion.copy(camera.quaternion);
    for (const row of this.rows) {
      if (!row.bars) continue;
      row.age += dt;
      const t = Math.min(1, row.age / 0.9);
      row.bars.scale.x = Math.max(0.001, 1 - Math.pow(1 - t, 3));
      const flash = Math.max(0, 1 - row.age / 1.8);
      const pulse = row.moving ? 0.7 + 0.3 * Math.sin(time * 3) : 0.38;
      for (const g of row.glows) (g.material as THREE.MeshBasicMaterial).opacity = Math.min(1, pulse + flash);
    }
  }
}
