/** Where each heap of stalks lives on the table. */
import * as THREE from "three";
import { mulberry32 } from "./textures";

export const STALK_LENGTH = 2.9;
export const STALK_RADIUS = 0.038;
export const MAT_TOP = 0.07;
export const PILE_Z = -0.55;
export const TRAY = { x: 0, z: 2.9, w: 3.7, d: 3.3, floor: 0.16 };
export const TRAY_SLOT_X = [-1.18, 0, 1.18];
export const PILE_X = 1.55;
export const BUNDLE_START = 2.85;
export const BUNDLE_STEP = 0.475;
export const TAIJI_Z = -3.15;

export interface Pose {
  p: THREE.Vector3;
  q: THREE.Quaternion;
}

const UP = new THREE.Vector3(0, 1, 0);
const AXIS = new THREE.Vector3(0, 0, 1); // the stalk's own long axis

// Stable per-stalk imperfections: roll about its axis, slight skew and slide.
const rand = mulberry32(1234);
const personality = Array.from({ length: 50 }, () => ({
  roll: rand() * Math.PI * 2,
  yaw: (rand() - 0.5) * 0.028,
  slide: (rand() - 0.5) * 0.14,
}));

export function pose(id: number, x: number, y: number, z: number, yaw = 0, jitter = 1): Pose {
  const s = personality[id];
  const q = new THREE.Quaternion()
    .setFromAxisAngle(UP, yaw + s.yaw * jitter)
    .multiply(new THREE.Quaternion().setFromAxisAngle(AXIS, s.roll));
  const slide = s.slide * jitter;
  return { p: new THREE.Vector3(x + Math.sin(yaw) * slide, y, z + Math.cos(yaw) * slide), q };
}

const REST = MAT_TOP + STALK_RADIUS;

/** A loose, tapering heap. Slots are ordered left → right so splits stay tidy. */
export function mound(ids: number[], cx: number): [number, Pose][] {
  const n = ids.length;
  const pitch = 0.092;
  const layers = n > 30 ? 4 : n > 16 ? 3 : n > 6 ? 2 : 1;
  let base = Math.ceil(n / layers + (layers - 1) / 2);
  const slots: { x: number; y: number }[] = [];
  for (let layer = 0; slots.length < n; layer++) {
    const room = Math.max(1, base - layer);
    const count = Math.min(room, n - slots.length);
    for (let i = 0; i < count; i++) {
      slots.push({ x: cx + (i - (count - 1) / 2) * pitch, y: REST + layer * 0.07 });
    }
    if (layer > 8) base++;
  }
  slots.sort((a, b) => a.x - b.x || a.y - b.y);
  return ids.map((id, i) => [id, pose(id, slots[i].x, slots[i].y, PILE_Z)]);
}

/** A neat flat bundle of four; side is -1 (left, 天) or +1 (right, 地). */
export function bundle(ids: number[], side: -1 | 1, index: number): [number, Pose][] {
  const cx = side * (BUNDLE_START + index * BUNDLE_STEP);
  return ids.map((id, i) => [id, pose(id, cx + (i - 1.5) * 0.082, REST, PILE_Z, 0, 0.12)]);
}

export function remainder(ids: number[], side: -1 | 1): [number, Pose][] {
  return ids.map((id, i) => [
    id,
    pose(id, side * PILE_X + (i - (ids.length - 1) / 2) * 0.12, REST, PILE_Z, 0, 0.3),
  ]);
}

/** 挂一 — the single stalk laid between heaven and earth. */
export function hung(id: number): Pose {
  return pose(id, 0, REST, PILE_Z, 0, 0);
}

export function traySlot(ids: number[], slot: number): [number, Pose][] {
  return ids.map((id, i) => [
    id,
    pose(id, TRAY.x + TRAY_SLOT_X[slot] + (i - (ids.length - 1) / 2) * 0.095, TRAY.floor + STALK_RADIUS, TRAY.z, 0, 0.35),
  ]);
}

export function taiji(): Pose {
  return pose(0, 0, REST + 0.04, TAIJI_Z, Math.PI / 2, 0);
}
