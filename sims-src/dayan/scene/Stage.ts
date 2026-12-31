/** Three.js stage: table, lights, dust, the 50 instanced stalks and their tweens. */
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { applySoftProfile, isSoftProfile, webglOptions } from "../../shared/quality";
import { HexagramDisplay } from "./HexagramDisplay";
import {
  BUNDLE_START,
  MAT_TOP,
  PILE_X,
  STALK_LENGTH,
  STALK_RADIUS,
  TAIJI_Z,
  TRAY,
  TRAY_SLOT_X,
  mound,
  taiji,
  type Pose,
} from "./layout";
import {
  NODE_POSITIONS,
  bambooTexture,
  brocadeTexture,
  linenTexture,
  makeLabel,
  mulberry32,
  radialTexture,
  rosewoodTexture,
} from "./textures";

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface MoveOptions {
  duration: number;
  delay?: number;
  stagger?: number;
  arc?: number;
}

export type MarkerKey = "heaven" | "earth" | "human" | "countL" | "countR" | "tray0" | "tray1" | "tray2";

interface Tween {
  fromP: THREE.Vector3;
  fromQ: THREE.Quaternion;
  to: Pose;
  start: number;
  duration: number;
  arc: number;
}

const easeCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const FOV = 36;
const VIEW_DIR = new THREE.Vector3(0, Math.sin(THREE.MathUtils.degToRad(52)), Math.cos(THREE.MathUtils.degToRad(52)));

export class Stage {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(FOV, 1, 0.5, 400);
  private controls: OrbitControls;
  private timer = new THREE.Timer();
  private time = 0;
  private stalks!: THREE.InstancedMesh;
  private poses: Pose[] = [];
  private tweens = new Map<number, Tween>();
  private waits: { at: number; resolve: () => void }[] = [];
  private dummy = new THREE.Object3D();
  private aura!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private innerAura!: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private flare = 0;
  private dust!: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private markers = {} as Record<MarkerKey, ReturnType<typeof makeLabel>>;
  private hexAnchor = new THREE.Vector3(11, 2.3, -0.4);
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private observer: ResizeObserver;
  readonly hexagram = new HexagramDisplay();

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer(webglOptions());
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    host.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color("#0b0706");
    this.scene.fog = new THREE.Fog("#0b0706", 40, 80);

    if (!isSoftProfile()) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      this.scene.environment = pmrem.fromScene(room, 0.04).texture;
      this.scene.environmentIntensity = 0.22;
      room.dispose();
      pmrem.dispose();
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.maxPolarAngle = Math.PI * 0.44;
    this.controls.minDistance = 7;

    this.buildLights();
    this.buildTable();
    this.buildTray();
    this.buildStalks();
    this.buildDust();
    this.buildLabels();
    this.scene.add(this.hexagram.group);

    this.observer = new ResizeObserver(() => this.layoutCamera(false));
    this.observer.observe(host);
    applySoftProfile(this.renderer, this.scene);
    this.layoutCamera(true);
    this.renderer.setAnimationLoop(this.frame);
  }

  /* ───────────── construction ───────────── */

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight("#ffe8c8", "#1a0c08", 0.55));
    const spot = new THREE.SpotLight("#ffd7a3", 2.7, 0, Math.PI / 4.6, 0.85, 0);
    spot.position.set(-1.5, 17, 3);
    spot.target.position.set(0, 0, 0.3);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.camera.near = 8;
    spot.shadow.camera.far = 30;
    spot.shadow.bias = -0.0002;
    spot.shadow.normalBias = 0.012;
    spot.shadow.radius = 4;
    const fill = new THREE.DirectionalLight("#9fb4d8", 0.3);
    fill.position.set(-10, 6, -4);
    this.scene.add(spot, spot.target, fill);
  }

  private box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    this.scene.add(m);
    return m;
  }

  private buildTable() {
    const woodTex = rosewoodTexture();
    const wood = new THREE.MeshPhysicalMaterial({ map: woodTex, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.3 });
    // rosewood desk with up-turned ends (翘头案)
    this.box(27, 0.7, 12.4, wood, 0, -0.35, 0.45);
    for (const s of [-1, 1]) {
      this.box(0.55, 0.45, 12.4, wood, s * 13.45, 0.2, 0.45).castShadow = true;
      this.box(25, 0.55, 0.3, wood, 0, -0.95, 0.45 + s * 5.6);
      for (const z of [-4.8, 5.7]) this.box(0.9, 5, 0.9, wood, s * 12, -3.2, z);
    }
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshStandardMaterial({ color: "#120b09", roughness: 1 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -5.7;
    this.scene.add(floor);

    const linen = linenTexture();
    linen.repeat.set(7, 3.7);
    const bump = linen.clone();
    bump.colorSpace = THREE.NoColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: linen, bumpMap: bump, bumpScale: 1.4, roughness: 0.96 });
    this.box(17.4, MAT_TOP, 9.1, mat, 0, MAT_TOP / 2, 0.45);

    // brocade border
    const strip = (w: number, d: number, x: number, z: number, vertical: boolean) => {
      const tex = brocadeTexture();
      tex.repeat.set((vertical ? d : w) / 0.34, 1);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, metalness: 0.15 }));
      // side strips: swap UVs so the meander runs along the length
      if (vertical) {
        const uv = m.geometry.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
      }
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, MAT_TOP + 0.002, z);
      m.receiveShadow = true;
      this.scene.add(m);
    };
    strip(17.4, 0.34, 0, 0.45 - 4.38, false);
    strip(17.4, 0.34, 0, 0.45 + 4.38, false);
    strip(0.34, 8.42, -8.53, 0.45, true);
    strip(0.34, 8.42, 8.53, 0.45, true);
  }

  private buildTray() {
    const lacquer = new THREE.MeshPhysicalMaterial({ color: "#160405", roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.12 });
    const red = new THREE.MeshPhysicalMaterial({ color: "#240406", roughness: 0.42, clearcoat: 0.7 });
    const gold = new THREE.MeshStandardMaterial({ color: "#c79a4b", metalness: 0.85, roughness: 0.32 });
    const { x, z, w, d, floor } = TRAY;
    this.box(w, floor - MAT_TOP, d, red, x, (floor + MAT_TOP) / 2, z);
    const t = 0.13;
    const top = floor + 0.14;
    const h = top - MAT_TOP;
    const y = MAT_TOP + h / 2;
    for (const s of [-1, 1]) {
      this.box(w + t * 2, h, t, lacquer, x, y, z + (s * (d + t)) / 2).castShadow = true;
      this.box(t, h, d, lacquer, x + (s * (w + t)) / 2, y, z).castShadow = true;
      this.box(w + t * 1.3, 0.012, 0.028, gold, x, top + 0.006, z + (s * (d + t)) / 2);
      this.box(0.028, 0.012, d + t, gold, x + (s * (w + t)) / 2, top + 0.006, z);
      this.box(0.018, 0.008, d - 0.2, gold, x + s * 0.59, floor + 0.002, z);
    }

    const glowTex = radialTexture("rgba(255,190,80,0.9)", "rgba(230,140,40,0.34)");
    const glow = (gw: number, gd: number, gy: number) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(gw, gd),
        new THREE.MeshBasicMaterial({ map: glowTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, gy, z);
      this.scene.add(m);
      return m;
    };
    this.aura = glow(w * 2.1, d * 2, MAT_TOP + 0.006);
    this.innerAura = glow(w * 1.05, d * 1.05, floor + 0.004);
  }

  private buildStalks() {
    const geo = new THREE.CylinderGeometry(STALK_RADIUS * 0.84, STALK_RADIUS, STALK_LENGTH, 10, 140);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const v = pos.getY(i) / STALK_LENGTH + 0.5;
      let swell = 1;
      for (const n of NODE_POSITIONS) swell += 0.24 * Math.exp(-(((v - n) / 0.007) ** 2));
      pos.setX(i, pos.getX(i) * swell);
      pos.setZ(i, pos.getZ(i) * swell);
    }
    geo.computeVertexNormals();
    geo.rotateX(Math.PI / 2); // long axis → Z

    const tex = bambooTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, bumpMap: tex, bumpScale: 0.6, roughness: 0.48, metalness: 0.04 });
    this.stalks = new THREE.InstancedMesh(geo, mat, 50);
    this.stalks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.stalks.castShadow = true;
    this.stalks.receiveShadow = true;
    this.stalks.frustumCulled = false;

    const r = mulberry32(5);
    const color = new THREE.Color();
    for (let i = 0; i < 50; i++) {
      color.setHSL(0.09 + r() * 0.025, 0.2 + r() * 0.25, 0.74 + r() * 0.24, THREE.SRGBColorSpace);
      if (i === 0) color.set("#ffd98a");
      this.stalks.setColorAt(i, color);
    }
    this.scene.add(this.stalks);

    this.poses[0] = taiji();
    for (const [id, p] of mound(Array.from({ length: 49 }, (_, i) => i + 1), 0)) this.poses[id] = p;
    this.poses.forEach((_, i) => this.writeInstance(i));
  }

  private buildDust() {
    const count = 650;
    const r = mulberry32(77);
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const h = r() * 9;
      const rad = Math.sqrt(r()) * (10 - h * 0.6);
      const a = r() * Math.PI * 2;
      positions.set([Math.cos(a) * rad, 0.3 + h, Math.sin(a) * rad * 0.7], i * 3);
      seeds[i] = r();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("seed", new THREE.BufferAttribute(seeds, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 500 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float seed;
        uniform float uTime;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          vec3 p = position;
          float t = uTime * (0.08 + seed * 0.1);
          p.x += sin(t * 2.0 + seed * 40.0) * 0.7;
          p.z += cos(t * 1.6 + seed * 23.0) * 0.6;
          p.y = 0.3 + mod(p.y - 0.3 - t * 0.9, 9.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = (0.025 + seed * 0.05) * uScale / -mv.z;
          gl_Position = projectionMatrix * mv;
          float fade = smoothstep(0.3, 1.5, p.y) * (1.0 - smoothstep(7.0, 9.3, p.y));
          vAlpha = fade * (0.2 + 0.25 * sin(uTime * (0.5 + seed) + seed * 60.0));
        }`,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(1.0, 0.82, 0.55, smoothstep(0.5, 0.0, d) * max(vAlpha, 0.0));
        }`,
    });
    this.dust = new THREE.Points(geo, mat);
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
  }

  private buildLabels() {
    const add = (h: number, x: number, y: number, z: number, color?: string) => {
      const l = makeLabel(h, color);
      l.sprite.position.set(x, y, z);
      l.set("");
      this.scene.add(l.sprite);
      return l;
    };
    add(0.5, 0, 0.5, TAIJI_Z - 0.5).set("太极 · 不用");
    this.markers.heaven = add(0.55, -PILE_X, 0.3, -2.4);
    this.markers.earth = add(0.55, PILE_X, 0.3, -2.4);
    this.markers.human = add(0.5, 0, 0.3, -2.4, "#ff9a70");
    this.markers.countL = add(0.55, -(BUNDLE_START + 1.9), 0.3, 1.4);
    this.markers.countR = add(0.55, BUNDLE_START + 1.9, 0.3, 1.4);
    TRAY_SLOT_X.forEach((sx, i) => {
      this.markers[`tray${i}` as MarkerKey] = add(0.36, TRAY.x + sx, 0.55, TRAY.z + TRAY.d / 2 + 0.05);
    });
  }

  /* ───────────── public API ───────────── */

  setMarker(key: MarkerKey, text: string) {
    this.markers[key].set(text);
  }

  /** Ease stalks from wherever they are to their new poses. */
  move(targets: [number, Pose][], { duration, delay = 0, stagger = 0, arc = 0.6 }: MoveOptions): Promise<void> {
    let end = delay;
    targets.forEach(([id, to], i) => {
      const from = this.poses[id];
      const start = this.time + delay + i * stagger;
      const travel = from.p.distanceTo(to.p);
      this.tweens.set(id, {
        fromP: from.p.clone(),
        fromQ: from.q.clone(),
        to,
        start,
        duration,
        arc: travel < 0.25 ? 0 : arc * Math.min(1, travel / 2),
      });
      end = Math.max(end, delay + i * stagger + duration);
    });
    return this.wait(end);
  }

  wait(seconds: number): Promise<void> {
    return new Promise((resolve) => this.waits.push({ at: this.time + seconds, resolve }));
  }

  /** Drop pending timers (their promises resolve so callers can bail out). */
  cancel() {
    this.tweens.clear();
    const pending = this.waits;
    this.waits = [];
    pending.forEach((w) => w.resolve());
  }

  flash() {
    this.flare = 1;
  }

  setInsets(insets: Insets) {
    this.insets = insets;
    this.layoutCamera(false);
  }

  resetView() {
    this.layoutCamera(true);
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.cancel();
    this.observer.disconnect();
    this.controls.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
        o.geometry.dispose();
        for (const m of [o.material].flat()) m.dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  /* ───────────── internals ───────────── */

  /** Fit the table into the part of the window the HUD leaves free. */
  private layoutCamera(reset: boolean) {
    const W = this.host.clientWidth || 1;
    const H = this.host.clientHeight || 1;
    const { top, right, bottom, left } = this.insets;
    const freeW = Math.max(200, W - left - right);
    const freeH = Math.max(200, H - top - bottom);
    this.renderer.setSize(W, H);
    this.camera.aspect = W / H;
    this.camera.setViewOffset(W, H, (right - left) / 2, (bottom - top) / 2, W, H);

    // Wide screens float the hexagram to the right; tall ones place it behind the mat.
    const tall = freeW / freeH < 1.15;
    this.hexAnchor.set(tall ? 0 : 10.3, tall ? 3.4 : 2.3, tall ? -5.6 : -0.4);
    const target = tall ? new THREE.Vector3(0, 0, -1.2) : new THREE.Vector3(1.7, 0, 0.3);
    const halfW = tall ? 9 : 11.7;
    const halfH = tall ? 7 : 4.9;
    const tan = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
    const dist = Math.max((halfH * H) / (freeH * tan), (halfW * H) / (freeW * tan));

    const dir = reset ? VIEW_DIR.clone() : this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.controls.maxDistance = dist * 1.7;
    const fog = this.scene.fog as THREE.Fog;
    fog.near = dist + 6;
    fog.far = dist + 45;
    this.camera.updateProjectionMatrix();
    this.controls.update();
    if (this.dust) this.dust.material.uniforms.uScale.value = (H * this.renderer.getPixelRatio()) / (2 * tan);
  }

  private writeInstance(id: number) {
    const { p, q } = this.poses[id];
    this.dummy.position.copy(p);
    this.dummy.quaternion.copy(q);
    this.dummy.updateMatrix();
    this.stalks.setMatrixAt(id, this.dummy.matrix);
    this.stalks.instanceMatrix.needsUpdate = true;
  }

  private paused = false;
  setPaused(v: boolean) { this.paused = v; }

  private frame = () => {
    this.timer.update();
    if (this.paused) return;
    const dt = Math.min(this.timer.getDelta(), 0.1);
    this.time += dt;
    const now = this.time;

    for (const [id, tw] of this.tweens) {
      if (now < tw.start) continue;
      const raw = Math.min(1, (now - tw.start) / tw.duration);
      const e = easeCubic(raw);
      const pose = this.poses[id];
      pose.p.lerpVectors(tw.fromP, tw.to.p, e);
      pose.p.y += Math.sin(Math.PI * e) * tw.arc;
      pose.q.slerpQuaternions(tw.fromQ, tw.to.q, e);
      this.writeInstance(id);
      if (raw >= 1) this.tweens.delete(id);
    }

    if (this.waits.length) {
      const due = this.waits.filter((w) => w.at <= now);
      if (due.length) {
        this.waits = this.waits.filter((w) => w.at > now);
        due.forEach((w) => w.resolve());
      }
    }

    this.flare = Math.max(0, this.flare - dt * 0.6);
    const breathe = Math.sin(now * 1.4);
    this.aura.material.opacity = 0.2 + breathe * 0.05 + this.flare * 0.45;
    this.innerAura.material.opacity = 0.1 + breathe * 0.03 + this.flare * 0.3;
    this.dust.material.uniforms.uTime.value = now;
    this.hexagram.update(dt, now, this.camera, this.hexAnchor);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}
