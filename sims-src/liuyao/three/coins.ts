import * as THREE from "three";
import { COIN_HOLE_RATIO, makeCoinMaps, makeNoiseTexture, type CoinMaps } from "./textures";

export const COIN_R = 0.52;
const DEPTH = 0.058;
const BEVEL = 0.014;
export const COIN_HT = DEPTH / 2 + BEVEL; // half thickness

function coinGeometry() {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, COIN_R, 0, Math.PI * 2, false);
  const h = COIN_R * COIN_HOLE_RATIO + BEVEL;
  const hole = new THREE.Path();
  hole.moveTo(-h, -h);
  hole.lineTo(-h, h);
  hole.lineTo(h, h);
  hole.lineTo(h, -h);
  hole.lineTo(-h, -h);
  shape.holes.push(hole);

  const g = new THREE.ExtrudeGeometry(shape, {
    depth: DEPTH,
    bevelEnabled: true,
    bevelThickness: BEVEL,
    bevelSize: BEVEL,
    bevelOffset: -BEVEL,
    bevelSegments: 3,
    curveSegments: 72,
  });
  g.translate(0, 0, -DEPTH / 2);

  // Group 0 holds both lids: first half = bottom (背), second half = top (字).
  const lids = g.groups[0].count;
  const sides = g.groups[1].count;
  const half = lids / 2;
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < lids; i++) {
    const mirror = i < half ? -1 : 1;
    uv.setXY(i, 0.5 + (mirror * p.getX(i)) / (2 * COIN_R), 0.5 + p.getY(i) / (2 * COIN_R));
  }
  g.clearGroups();
  g.addGroup(0, half, 1);
  g.addGroup(half, half, 0);
  g.addGroup(lids, sides, 2);
  g.rotateX(-Math.PI / 2); // 字 faces +Y
  return g;
}

function faceMaterial(m: CoinMaps) {
  return new THREE.MeshStandardMaterial({
    map: m.map,
    bumpMap: m.bump,
    bumpScale: 3.5,
    roughnessMap: m.rough,
    roughness: 0.85,
    metalness: 0.75,
    emissive: "#ffffff",
    emissiveMap: m.map,
    emissiveIntensity: 0.1,
  });
}

export function createCoins() {
  const geometry = coinGeometry();
  const edge = new THREE.MeshStandardMaterial({
    color: "#8a6530",
    metalness: 0.88,
    roughness: 0.55,
    roughnessMap: makeNoiseTexture(9, 170, 80, 128),
  });
  return [0, 1, 2].map((i) => {
    const front = faceMaterial(makeCoinMaps("front", 11 + i * 7));
    const back = faceMaterial(makeCoinMaps("back", 40 + i * 5));
    const mesh = new THREE.Mesh(geometry, [front, back, edge]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  });
}

/* ------------------------------------------------ deterministic toss path */

const UP = new THREE.Vector3(0, 1, 0);

/** Height the centre must have so that a tilted disc just touches the table. */
export function clearance(q: THREE.Quaternion) {
  const ny = Math.abs(new THREE.Vector3(0, 1, 0).applyQuaternion(q).y);
  return COIN_R * Math.sqrt(Math.max(0, 1 - ny * ny)) + COIN_HT * ny;
}

export function restQuaternion(back: boolean, yaw: number) {
  const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
  if (back) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
  return q;
}

const AIR = [0.46, 0.36, 0.25, 0.16];
const BOUNCE = [0.3, 0.55, 0.21, 0.07]; // first entry: upward kick out of the shell
const TRAVEL = [0, 0.6, 0.83, 0.95, 1];
const SETTLE = 0.85;
export const TOSS_DURATION = AIR.reduce((a, b) => a + b, 0) + SETTLE;

export interface Toss {
  /** Writes the coin pose at time t; returns the number of impacts so far. */
  sample(t: number, mesh: THREE.Object3D): number;
}

/** Closed-form multi-bounce trajectory, fully determined by its arguments. */
export function createToss(
  start: THREE.Vector3,
  end: THREE.Vector2,
  back: boolean,
  yaw: number,
  rand: () => number,
): Toss {
  const travelAngle = Math.atan2(end.y - start.z, end.x - start.x);
  const azimuth = travelAngle + Math.PI / 2 + (rand() - 0.5) * 1.2;
  const axis = new THREE.Vector3(Math.cos(azimuth), 0, Math.sin(azimuth));
  const flips = 2 + Math.floor(rand() * 2);
  // tumble angle at each impact; finishes at the wobble amplitude
  const WOBBLE = 0.22;
  const theta = [-(flips * 2 * Math.PI + rand() * 2), -(Math.PI * 1.5 + rand()), -(1.1 + rand() * 0.4), 0.45, WOBBLE];
  const spin = (rand() - 0.5) * 9;
  const base = restQuaternion(back, 0);
  const tilt = new THREE.Quaternion();
  const turn = new THREE.Quaternion();
  const wobbleAxis = new THREE.Vector3();
  const airTotal = AIR.reduce((a, b) => a + b, 0);
  const startHeight = Math.max(0, start.y - COIN_R);

  return {
    sample(t, mesh) {
      let local = Math.max(0, t);
      let seg = 0;
      while (seg < AIR.length && local >= AIR[seg]) local -= AIR[seg++];

      let travel = 1;
      let height = 0;
      if (seg < AIR.length) {
        const s = local / AIR[seg];
        travel = TRAVEL[seg] + (TRAVEL[seg + 1] - TRAVEL[seg]) * s;
        const arc = 4 * BOUNCE[seg] * s * (1 - s);
        height = seg === 0 ? startHeight * (1 - s * s) + arc : arc;
        tilt.setFromAxisAngle(axis, theta[seg] + (theta[seg + 1] - theta[seg]) * s);
      } else {
        // damped rattle: the lean precesses faster and faster as it dies away
        const s = Math.min(1, local / SETTLE);
        const lean = WOBBLE * (1 - s) ** 2;
        const phi = azimuth + 9 * s + 16 * s * s;
        wobbleAxis.set(Math.cos(phi), 0, Math.sin(phi));
        tilt.setFromAxisAngle(wobbleAxis, lean);
      }
      const remaining = 1 - Math.min(1, Math.max(0, t) / (airTotal + SETTLE * 0.5));
      turn.setFromAxisAngle(UP, yaw + spin * remaining * remaining);
      mesh.quaternion.copy(turn).multiply(tilt).multiply(base);
      mesh.position.set(
        start.x + (end.x - start.x) * travel,
        clearance(mesh.quaternion) + height,
        start.z + (end.y - start.z) * travel,
      );
      return seg;
    },
  };
}
