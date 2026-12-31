import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { isMoving, isYang, valueFromFaces, type CoinFaces, type Line } from "../lib/yijing";
import { applySoftProfile, isSoftProfile, webglOptions } from "../../shared/quality";
import { Sound } from "./audio";
import { COIN_HT, COIN_R, createCoins, createToss, restQuaternion, TOSS_DURATION, type Toss } from "./coins";
import { HexColumn } from "./hexColumn";
import { createCandle, createCenser, createMotes, createShellStand, createTable, makeEnvironment } from "./props";
import { createShell, SHELL_A } from "./shell";
import { makeGlowTexture, makeTextSprite, rng } from "./textures";

export type Phase = "idle" | "gather" | "shaking" | "pouring" | "reading" | "complete";

export interface EngineState {
  phase: Phase;
  lines: Line[];
}

interface Pose {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
}

const pose = (x: number, y: number, z: number, yaw: number, pitch: number): Pose => ({
  pos: new THREE.Vector3(x, y, z),
  quat: new THREE.Quaternion()
    .setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pitch)),
});

const REST = pose(-2.45, 0.5, 0.05, -0.55, 0.03);
const LIFT = pose(-1.3, 2.05, 0.6, -0.2, 0.08);
const POUR = pose(-1.35, 1.95, 0.75, -0.08, -0.72);

const SLOTS = [new THREE.Vector2(-0.2, 1.35), new THREE.Vector2(0.8, 0.25), new THREE.Vector2(1.85, 1.3)];
const START_SLOTS = [new THREE.Vector2(-0.3, 1.25), new THREE.Vector2(0.8, 0.45), new THREE.Vector2(1.8, 1.35)];

const GATHER = 0.85;
const MIN_SHAKE = 1.0;
const ease = (k: number) => {
  const t = Math.min(1, Math.max(0, k));
  return t * t * (3 - 2 * t);
};

export class Engine {
  readonly sound = new Sound();
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
  private controls: OrbitControls;
  private shell = createShell();
  private coins = createCoins();
  private updaters: ((t: number) => void)[] = [];
  private primary = new HexColumn("本卦", "#ffc355");
  private changed = new HexColumn("变卦", "#5fe0c0");
  private orb: THREE.Sprite;
  private hint: THREE.Mesh;
  private faceLabels: THREE.Sprite[][];
  private raycaster = new THREE.Raycaster();
  private resizer: ResizeObserver;

  private phase: Phase = "idle";
  private lines: Line[] = [];
  private t = 0;
  private phaseStart = 0;
  private last = 0;
  private raf = 0;
  private held = false;
  private hover = false;
  private nextRattle = 0;
  private tosses: (Toss | null)[] = [null, null, null];
  private impacts = [0, 0, 0];
  private faces: CoinFaces = [false, false, false];
  private gatherFrom: Pose[] = [];
  private lineAdded = false;
  private portrait: boolean | null = null;
  private prescribed: number[] | null = null;

  constructor(private host: HTMLElement, private onState: (s: EngineState) => void) {
    this.renderer = new THREE.WebGLRenderer(webglOptions());
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.domElement.style.touchAction = "none";
    this.renderer.domElement.style.display = "block";
    host.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color("#0b0605");
    this.scene.fog = new THREE.Fog("#0b0605", 18, 34);
    if (!isSoftProfile()) {
      this.scene.environment = makeEnvironment(this.renderer);
      this.scene.environmentIntensity = 0.75;
    }

    this.scene.add(new THREE.HemisphereLight("#ffdcb8", "#180a06", 0.55));
    const key = new THREE.DirectionalLight("#ffe2bd", 1.25);
    key.position.set(2.5, 7, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 6, bottom: -6, near: 1, far: 20 });
    key.shadow.bias = -0.0005;
    key.shadow.radius = 5;
    const rim = new THREE.DirectionalLight("#8ea6ff", 0.22);
    rim.position.set(3, 5, -7);
    this.scene.add(key, rim);

    const candles = [createCandle(-4.4, -1.7, 1.25, 26, true), createCandle(-2.9, -2.7, 0.7, 11, false), createCandle(6, -3.3, 1.05, 16, false)];
    const censer = createCenser(0.1, -2.55);
    const motes = createMotes();
    for (const p of [...candles, censer, motes]) {
      this.scene.add(p.group);
      this.updaters.push(p.update);
    }
    const stand = createShellStand();
    stand.position.set(REST.pos.x, 0, REST.pos.z);
    stand.rotation.y = -0.55;
    this.scene.add(createTable(), stand, this.shell.group, ...this.coins, this.primary.group, this.changed.group);

    // pulsing affordance ring around the shell
    this.hint = new THREE.Mesh(
      new THREE.RingGeometry(1.42, 1.48, 96),
      new THREE.MeshBasicMaterial({ color: "#ffbd5c", transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.hint.rotation.x = -Math.PI / 2;
    this.hint.position.set(REST.pos.x, 0.012, REST.pos.z);
    this.scene.add(this.hint);

    this.orb = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: makeGlowTexture(), color: "#ffd27a", blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false }),
    );
    this.orb.visible = false;
    this.scene.add(this.orb);

    this.faceLabels = this.coins.map(() =>
      [makeTextSprite("字 · 二", "#ffe7b0", 0.26, "#a8661c"), makeTextSprite("背 · 三", "#bfffe9", 0.26, "#14806a")].map((s) => {
        s.visible = false;
        s.material.depthTest = false;
        this.scene.add(s);
        return s;
      }),
    );

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 4.5;
    this.controls.maxDistance = 22;
    this.controls.maxPolarAngle = Math.PI * 0.46;
    this.controls.minAzimuthAngle = -Math.PI * 0.45;
    this.controls.maxAzimuthAngle = Math.PI * 0.45;

    host.addEventListener("pointerdown", this.onPointerDown, true);
    host.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerUp);
    window.addEventListener("blur", this.onPointerUp);

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(host);
    applySoftProfile(this.renderer, this.scene);
    this.resize();
    this.placeAtRest();
    this.emit();
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* ------------------------------------------------------------ public */

  /** Begin a cast; the shell keeps shaking until release(). */
  press() {
    this.sound.unlock();
    if (this.phase !== "idle" || this.lines.length >= 6) return;
    this.held = true;
    this.faceLabels.flat().forEach((s) => (s.visible = false));
    this.gatherFrom = this.coins.map((c) => ({ pos: c.position.clone(), quat: c.quaternion.clone() }));
    this.setPhase("gather");
    this.sound.clink(0.7);
  }

  release() {
    this.held = false;
  }

  reset() {
    this.lines = [];
    this.held = false;
    this.primary.clear();
    this.changed.clear();
    this.orb.visible = false;
    this.faceLabels.flat().forEach((s) => (s.visible = false));
    this.placeAtRest();
    this.setPhase("idle");
  }

  setPrescribed(values: number[] | null) {
    this.prescribed = values ? values.slice(0, 6).map((v) => Number(v)) : null;
  }

  getSnapshot(): EngineState {
    return { phase: this.phase, lines: [...this.lines] };
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.resizer.disconnect();
    this.host.removeEventListener("pointerdown", this.onPointerDown, true);
    this.host.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerUp);
    window.removeEventListener("blur", this.onPointerUp);
    this.controls.dispose();
    const seenTex = new Set<THREE.Texture>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      for (const mat of [m.material].flat()) {
        if (!mat) continue;
        for (const v of Object.values(mat)) {
          if (v instanceof THREE.Texture && !seenTex.has(v) && !(v as any).userData?.xjShared) {
            seenTex.add(v);
            v.dispose();
          }
        }
        mat.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.sound.dispose();
  }

  /* ------------------------------------------------------------- input */

  private hitsShell(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.intersectObject(this.shell.hit, false).length > 0;
  }

  private onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !e.isPrimary || !this.hitsShell(e)) return;
    if (this.phase !== "idle") return;
    this.controls.enabled = false; // runs in capture phase, before OrbitControls
    this.press();
  };

  private onPointerUp = () => {
    this.release();
    this.controls.enabled = true;
  };

  private onPointerMove = (e: PointerEvent) => {
    this.hover = this.phase === "idle" && this.hitsShell(e);
    this.renderer.domElement.style.cursor = this.hover ? "pointer" : "grab";
  };

  /* ------------------------------------------------------------ layout */

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h);
    const aspect = w / h;
    this.camera.aspect = aspect;
    const portrait = aspect < 0.95;
    this.camera.fov = portrait ? 50 : 40;
    // keep the altar clear of the bottom HUD
    this.camera.setViewOffset(w, h, 0, portrait ? h * 0.04 : Math.min(70, h * 0.08), w, h);
    this.camera.updateProjectionMatrix();

    if (portrait) {
      // hexagrams float behind the altar
      this.primary.group.position.set(-1.25, 1.7, -2.1);
      this.changed.group.position.set(1.15, 1.7, -2.1);
    } else {
      this.primary.group.position.set(2.85, 0, -0.75);
      this.changed.group.position.set(4.85, 0, -0.45);
    }
    const target = portrait ? new THREE.Vector3(-0.3, 1.7, 0) : new THREE.Vector3(0.55, 1.05, 0);
    const halfWidth = portrait ? 3.8 : 5.5;
    const tan = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dist = THREE.MathUtils.clamp(halfWidth / (tan * aspect), 9.8, 21);
    if (this.portrait !== portrait) {
      this.camera.position.copy(target).addScaledVector(new THREE.Vector3(0, 0.55, 1).normalize(), dist);
      this.controls.target.copy(target);
      this.portrait = portrait;
    } else {
      this.camera.position.sub(this.controls.target).setLength(dist).add(this.controls.target);
    }
    const fog = this.scene.fog as THREE.Fog;
    fog.near = dist + 7;
    fog.far = dist + 24;
    this.controls.update();
  }

  /* --------------------------------------------------------- animation */

  private placeAtRest() {
    this.shell.group.position.copy(REST.pos);
    this.shell.group.quaternion.copy(REST.quat);
    this.tosses = [null, null, null];
    this.coins.forEach((c, i) => {
      c.visible = true;
      c.scale.setScalar(1);
      c.position.set(START_SLOTS[i].x, COIN_HT, START_SLOTS[i].y);
      c.quaternion.copy(restQuaternion(i === 1, [-0.2, 0.15, 0.3][i]));
    });
  }

  private setPhase(p: Phase) {
    this.phase = p;
    this.phaseStart = this.t;
    this.emit();
  }

  private emit() {
    this.onState({ phase: this.phase, lines: [...this.lines] });
  }

  private mouthPosition(out: THREE.Vector3) {
    return out.set(SHELL_A * 0.92, 0.02, 0).applyQuaternion(this.shell.group.quaternion).add(this.shell.group.position);
  }

  private lerpShell(a: Pose, b: Pose, k: number) {
    this.shell.group.position.lerpVectors(a.pos, b.pos, k);
    this.shell.group.quaternion.slerpQuaternions(a.quat, b.quat, k);
  }

  private shake(amount: number) {
    const t = this.t;
    const g = this.shell.group;
    g.position.copy(LIFT.pos);
    g.position.x += Math.sin(t * 27) * 0.17 * amount;
    g.position.y += Math.sin(t * 34 + 1) * 0.11 * amount + Math.sin(t * 2.3) * 0.05;
    g.position.z += Math.cos(t * 23) * 0.09 * amount;
    const jitter = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(Math.sin(t * 25) * 0.24 * amount, Math.sin(t * 13) * 0.12 * amount, Math.cos(t * 31) * 0.2 * amount),
    );
    g.quaternion.copy(LIFT.quat).multiply(jitter);
  }

  private startPour() {
    // the outcome is decided here; the trajectory that follows is closed-form
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const rand = rng(seed);
    const targetVal = this.prescribed ? this.prescribed[this.lines.length] : undefined;
    if (targetVal === 6 || targetVal === 7 || targetVal === 8 || targetVal === 9) {
      const nBack = targetVal - 6;
      const faces: CoinFaces = [0, 1, 2].map((i) => i < nBack) as CoinFaces;
      for (let i = faces.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        const tmp = faces[i];
        faces[i] = faces[j];
        faces[j] = tmp;
      }
      this.faces = faces;
    } else {
      this.faces = [rand() < 0.5, rand() < 0.5, rand() < 0.5];
    }
    const slots = [...SLOTS].sort(() => rand() - 0.5);
    this.shell.group.position.copy(POUR.pos);
    this.shell.group.quaternion.copy(POUR.quat);
    const mouth = this.mouthPosition(new THREE.Vector3());
    this.tosses = this.coins.map((_, i) => {
      const start = mouth.clone().add(new THREE.Vector3(0, i * 0.03, (i - 1) * 0.16));
      const end = slots[i].clone().add(new THREE.Vector2((rand() - 0.5) * 0.16, (rand() - 0.5) * 0.16));
      return createToss(start, end, this.faces[i], (rand() - 0.5) * 0.8, rand);
    });
    this.impacts = [0, 0, 0];
    this.lineAdded = false;
    this.shell.group.position.copy(LIFT.pos);
    this.shell.group.quaternion.copy(LIFT.quat);
    this.setPhase("pouring");
  }

  private paused = false;
  setPaused(v: boolean) { this.paused = v; }

  private frame = (now: number) => {
    this.raf = requestAnimationFrame(this.frame);
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    if (this.paused) return;
    this.t += dt;
    const t = this.t;
    const age = t - this.phaseStart;
    const g = this.shell.group;

    switch (this.phase) {
      case "idle":
      case "complete": {
        g.position.copy(REST.pos);
        g.position.y += Math.sin(t * 1.3) * 0.012 + (this.hover ? 0.06 : 0);
        g.quaternion.copy(REST.quat);
        break;
      }
      case "gather": {
        const k = ease(age / GATHER);
        this.lerpShell(REST, LIFT, k);
        const mouth = this.mouthPosition(new THREE.Vector3());
        this.coins.forEach((c, i) => {
          const ck = ease((age - i * 0.07) / (GATHER - 0.18));
          const from = this.gatherFrom[i];
          c.position.lerpVectors(from.pos, mouth, ck);
          c.position.y += Math.sin(Math.PI * ck) * 1.1;
          c.quaternion
            .setFromAxisAngle(new THREE.Vector3(1, 0, 0.4).normalize(), ck * Math.PI * 2)
            .multiply(from.quat);
          c.scale.setScalar(1 - ease((ck - 0.75) / 0.25) * 0.6);
          c.visible = ck < 0.98;
        });
        if (age >= GATHER) {
          this.coins.forEach((c) => (c.visible = false));
          this.nextRattle = t;
          this.setPhase("shaking");
        }
        break;
      }
      case "shaking": {
        this.shake(ease(age / 0.25));
        if (t >= this.nextRattle) {
          this.sound.rattle();
          this.nextRattle = t + 0.07 + Math.random() * 0.06;
        }
        if (!this.held && age >= MIN_SHAKE) this.startPour();
        break;
      }
      case "pouring": {
        const tilt = 0.45;
        const back = 1.25;
        if (age < tilt) this.lerpShell(LIFT, POUR, ease(age / tilt));
        else if (age < back) {
          this.lerpShell(POUR, POUR, 0);
          g.position.y += Math.sin((age - tilt) * 30) * 0.02 * (1 - (age - tilt) / (back - tilt));
        } else this.lerpShell(POUR, REST, ease((age - back) / 1.0));

        let done = age > back + 1.0;
        this.coins.forEach((c, i) => {
          const local = age - 0.34 - i * 0.14;
          const toss = this.tosses[i];
          if (!toss || local < 0) {
            done = false;
            return;
          }
          c.visible = true;
          c.scale.setScalar(Math.min(1, 0.45 + local * 3));
          const hits = toss.sample(Math.min(local, TOSS_DURATION), c);
          if (hits > this.impacts[i]) {
            this.sound.clink([1, 0.65, 0.4, 0.25][hits - 1] ?? 0.2);
            this.impacts[i] = hits;
          }
          if (local < TOSS_DURATION) done = false;
        });
        if (done) this.setPhase("reading");
        break;
      }
      case "reading": {
        g.position.copy(REST.pos);
        g.quaternion.copy(REST.quat);
        const index = this.lines.length - (this.lineAdded ? 1 : 0);
        this.faces.forEach((_, i) => {
          const label = this.faceLabels[i][this.faces[i] ? 1 : 0];
          label.visible = true;
          label.material.opacity = ease((age - i * 0.1) / 0.3);
        });
        this.placeLabels(ease(age / 0.6));
        const flyStart = 0.6;
        const flyTime = 0.75;
        if (!this.lineAdded && age > flyStart) {
          const k = ease((age - flyStart) / flyTime);
          const from = new THREE.Vector3(0.75, 0.5, 1.1);
          this.orb.visible = true;
          this.orb.position.lerpVectors(from, this.primary.slot(index), k);
          this.orb.position.y += Math.sin(Math.PI * k) * 1.2;
          this.orb.scale.setScalar(0.45 + Math.sin(Math.PI * k) * 0.45);
          if (k >= 1) this.commitLine();
        }
        if (this.lineAdded && age > flyStart + flyTime + 0.45) {
          this.orb.visible = false;
          this.setPhase(this.lines.length >= 6 ? "complete" : "idle");
        }
        break;
      }
    }

    if (this.lineAdded && this.orb.visible) this.orb.scale.multiplyScalar(Math.max(0, 1 - dt * 7));

    if ((this.phase === "idle" && this.lines.length) || this.phase === "complete") this.placeLabels(1);

    // affordances
    const ready = this.phase === "idle";
    this.hint.visible = ready;
    (this.hint.material as THREE.MeshBasicMaterial).opacity = 0.2 + 0.18 * Math.sin(t * 2.6) + (this.hover ? 0.3 : 0);
    this.hint.scale.setScalar(1 + 0.025 * Math.sin(t * 2.6));
    this.shell.material.emissiveIntensity = ready && this.hover ? 0.07 : 0;

    const hasMoving = this.lines.length === 6 && this.lines.some((l) => isMoving(l.value));
    this.changed.group.visible = hasMoving;
    this.primary.setTitleVisible(true);
    for (const col of [this.primary, this.changed]) {
      col.group.rotation.y = Math.atan2(
        this.camera.position.x - col.group.position.x,
        this.camera.position.z - col.group.position.z,
      );
      col.update(t);
    }
    this.updaters.forEach((u) => u(t));
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  /** Keep the 字 / 背 tags just "above" each coin on screen, whatever the orbit angle. */
  private placeLabels(k: number) {
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.coins.forEach((c, i) => {
      const label = this.faceLabels[i][this.faces[i] ? 1 : 0];
      label.position.copy(c.position).addScaledVector(up, COIN_R + 0.1 + k * 0.12);
    });
  }

  private commitLine() {
    const index = this.lines.length;
    const faces = [...this.faces] as CoinFaces;
    const value = valueFromFaces(faces);
    this.lines.push({ faces, value });
    this.primary.add(index, value, this.t);
    this.lineAdded = true;
    this.sound.chime();
    if (this.lines.length === 6 && this.lines.some((l) => isMoving(l.value))) {
      this.lines.forEach((l, i) => {
        const yang = isMoving(l.value) ? !isYang(l.value) : isYang(l.value);
        this.changed.add(i, yang ? 7 : 8, this.t, 0.7 + i * 0.16);
      });
    }
    this.emit();
  }
}

// Coins must never overlap once settled.
console.assert(
  SLOTS.every((a, i) => SLOTS.every((b, j) => i === j || a.distanceTo(b) > COIN_R * 2 + 0.23)),
  "coin slots too close",
);
