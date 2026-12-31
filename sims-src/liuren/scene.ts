import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { applySoftProfile, isSoftProfile, webglOptions } from "../shared/quality";
import { BRANCHES, GENERALS, branchAngle, generalAt, mod } from "./data";
import {
  DIPPER,
  DIPPER_SCALE,
  DISC_R,
  EARTH_CHAR_R,
  EARTH_TOP,
  HEAVEN_BRANCH_R,
  HEAVEN_GENERAL_R,
  earthTextures,
  glowTexture,
  glyphGlowTexture,
  heavenTextures,
  woodTexture,
} from "./textures";

export type Pick = { plate: "earth" | "heaven"; branch: number };
export type Insets = { top: number; right: number; bottom: number; left: number };

const STEP = Math.PI / 6;
const SLAB_H = 0.5;
const DISC_H = 0.22;
const DISC_TOP = SLAB_H + DISC_H + 0.004;

const additive = (map: THREE.Texture, color = 0xffffff) =>
  new THREE.MeshBasicMaterial({
    map,
    color,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });

/** Horizontal plane whose texture "up" points away from the viewer (-Z). */
const flat = (w: number, h: number) => new THREE.PlaneGeometry(w, h).rotateX(-Math.PI / 2);

function roundedSquare(half: number, r: number) {
  const s = new THREE.Shape();
  s.moveTo(-half + r, -half);
  s.lineTo(half - r, -half);
  s.quadraticCurveTo(half, -half, half, -half + r);
  s.lineTo(half, half - r);
  s.quadraticCurveTo(half, half, half - r, half);
  s.lineTo(-half + r, half);
  s.quadraticCurveTo(-half, half, -half, half - r);
  s.lineTo(-half, -half + r);
  s.quadraticCurveTo(-half, -half, -half + r, -half);
  return s;
}

export class CosmicBoard {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(36, 1, 0.1, 120);
  private controls: OrbitControls;
  private timer = new THREE.Timer();
  private raycaster = new THREE.Raycaster();
  private observer: ResizeObserver;
  private disc = new THREE.Group();
  private heavenMat: THREE.MeshStandardMaterial | null = null;
  private generalChars: string[] | null = null;
  private customHi: { earth?: number[]; heaven?: number[]; generals?: number[] } | null = null;
  private paused = false;
  setPaused(v: boolean) { this.paused = v; }

  private earthGlows: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private heavenGlows: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private generalGlows: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>[] = [];
  private sector = new THREE.Group();
  private sectorMat: THREE.MeshBasicMaterial;
  private hoverMesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  private glowLight = new THREE.PointLight(0xffb84a, 0, 4.5, 1.6);
  private stars: { halo: THREE.Sprite; core: THREE.Mesh; mag: number; phase: number }[] = [];
  private motes!: THREE.Points;
  private moteSeeds!: Float32Array;

  private yuejiang = 0;
  private hour = 0;
  /** Disc position in 30° steps (clockwise); raw value before detent easing. */
  private pos = 0;
  private anim: { from: number; to: number; t: number; dur: number } | null = null;
  private lit = 0;
  private hover: Pick | null = null;
  private pointer = { x: 0, y: 0, id: -1, moved: false };
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private userMoved = false;

  private host: HTMLElement;
  private onPick: (p: Pick) => void;

  constructor(host: HTMLElement, onPick: (p: Pick) => void, generalChars?: readonly string[]) {
    this.host = host;
    this.onPick = onPick;
    this.generalChars = generalChars ? generalChars.slice(0, 12) : null;

    this.renderer = new THREE.WebGLRenderer(webglOptions());
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    host.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.touchAction = "none";

    this.scene.background = new THREE.Color(0x0a0605);
    this.scene.fog = new THREE.Fog(0x0a0605, 22, 48);
    if (!isSoftProfile()) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      this.scene.environment = pmrem.fromScene(room, 0.04).texture;
      this.scene.environmentIntensity = 0.32;
      room.dispose();
      pmrem.dispose();
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0.35, 0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = false;
    this.controls.minDistance = 7;
    this.controls.maxDistance = 40;
    this.controls.maxPolarAngle = Math.PI * 0.43;
    this.controls.rotateSpeed = 0.7;
    this.controls.addEventListener("start", () => (this.userMoved = true));

    this.sectorMat = new THREE.MeshBasicMaterial({
      color: 0xffa62e,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.hoverMesh = new THREE.Mesh(new THREE.CircleGeometry(0.42, 48).rotateX(-Math.PI / 2), additive(glowTexture()));

    this.buildLights();
    this.buildTable();
    this.buildEarthPlate();
    this.buildHeavenPlate();
    this.buildHighlights();
    this.buildMotes();

    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointerleave", this.onLeave);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    applySoftProfile(this.renderer, this.scene);
    this.resize();
    this.renderer.setAnimationLoop(this.tick);
  }

  /* ---------------------------------------------------------------- build */

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xffe2bd, 0x1a0c06, 0.55));

    const key = new THREE.SpotLight(0xffd6a0, 420, 45, 0.62, 0.75, 2);
    key.position.set(-6, 12, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 5;
    this.scene.add(key);

    // low grazing lights give the gold its moving glints
    const fill = new THREE.DirectionalLight(0xffc27a, 0.8);
    fill.position.set(7, 5, -6);
    const rim = new THREE.DirectionalLight(0x8fa6d8, 0.45);
    rim.position.set(-4, 3, -8);
    const soft = new THREE.PointLight(0xffe0b0, 28, 30, 2);
    soft.position.set(3, 6, 4);
    this.scene.add(fill, rim, soft);
  }

  private buildTable() {
    const wood = woodTexture();
    const table = new THREE.Mesh(
      flat(36, 36),
      new THREE.MeshStandardMaterial({ map: wood, roughness: 0.52, metalness: 0.05, envMapIntensity: 0.4 }),
    );
    table.receiveShadow = true;
    this.scene.add(table);
  }

  private buildEarthPlate() {
    const half = EARTH_TOP / 2;
    const lacquer = new THREE.MeshPhysicalMaterial({
      color: 0x1c0906,
      roughness: 0.3,
      metalness: 0.05,
      clearcoat: 0.7,
      clearcoatRoughness: 0.25,
    });
    const bevel = 0.12;
    const body = new THREE.ExtrudeGeometry(roundedSquare(half, 0.16), {
      depth: SLAB_H - bevel * 2,
      bevelThickness: bevel,
      bevelSize: 0.18,
      bevelSegments: 4,
      curveSegments: 8,
    })
      .rotateX(-Math.PI / 2)
      .translate(0, bevel, 0);
    const slab = new THREE.Mesh(body, lacquer);
    slab.castShadow = slab.receiveShadow = true;

    const tex = earthTextures();
    const top = new THREE.Mesh(
      flat(EARTH_TOP - 0.06, EARTH_TOP - 0.06),
      new THREE.MeshStandardMaterial({
        map: tex.map,
        roughnessMap: tex.orm,
        metalnessMap: tex.orm,
        bumpMap: tex.orm,
        bumpScale: 0.6,
        roughness: 1,
        metalness: 1,
        envMapIntensity: 1.6,
      }),
    );
    top.position.y = SLAB_H + 0.002;
    top.receiveShadow = true;
    this.scene.add(slab, top);

    // gilt fillet along the bevel
    const gilt = new THREE.MeshStandardMaterial({ color: 0xd4a650, metalness: 1, roughness: 0.28 });
    const len = EARTH_TOP - 0.3;
    for (let i = 0; i < 4; i++) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, len, 10).rotateZ(Math.PI / 2), gilt);
      const holder = new THREE.Group();
      rod.position.set(0, SLAB_H - 0.005, half + 0.02);
      holder.rotation.y = (i * Math.PI) / 2;
      holder.add(rod);
      this.scene.add(holder);
    }

    const well = new THREE.Mesh(new THREE.TorusGeometry(DISC_R + 0.05, 0.035, 12, 160).rotateX(Math.PI / 2), gilt);
    well.position.y = SLAB_H + 0.01;
    this.scene.add(well);
  }

  private buildHeavenPlate() {
    const bronze = new THREE.MeshStandardMaterial({ color: 0x6e5630, metalness: 0.85, roughness: 0.42 });
    const profile = [
      [0, 0],
      [DISC_R - 0.05, 0],
      [DISC_R, 0.04],
      [DISC_R, DISC_H - 0.08],
      [DISC_R - 0.015, DISC_H - 0.035],
      [DISC_R - 0.07, DISC_H],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    const body = new THREE.Mesh(new THREE.LatheGeometry(profile, 160), bronze);
    body.position.y = SLAB_H;
    body.castShadow = body.receiveShadow = true;
    this.disc.add(body);

    const tex = heavenTextures(this.generalChars || undefined);
    const faceGeo = new THREE.CircleGeometry(DISC_R - 0.065, 160);
    // map the circle onto the full-radius canvas
    const uv = faceGeo.attributes.uv as THREE.BufferAttribute;
    const k = (DISC_R - 0.065) / DISC_R;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + (uv.getX(i) - 0.5) * k, 0.5 + (uv.getY(i) - 0.5) * k);
    faceGeo.rotateX(-Math.PI / 2);
    const face = new THREE.Mesh(
      faceGeo,
      new THREE.MeshStandardMaterial({
        map: tex.map,
        roughnessMap: tex.orm,
        metalnessMap: tex.orm,
        bumpMap: tex.orm,
        bumpScale: 0.7,
        roughness: 1,
        metalness: 1,
        envMapIntensity: 1.5,
      }),
    );
    face.position.y = SLAB_H + DISC_H + 0.001;
    face.receiveShadow = true;
    this.heavenMat = face.material as THREE.MeshStandardMaterial;
    this.disc.add(face);

    // knurled rim studs, so rotation reads from the side
    const gilt = new THREE.MeshStandardMaterial({ color: 0xc99d4c, metalness: 1, roughness: 0.3 });
    const studs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.028, 10, 8), gilt, 60);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 60; i++) {
      const a = (i * Math.PI) / 30;
      m.makeTranslation(Math.sin(a) * DISC_R, SLAB_H + DISC_H * 0.48, -Math.cos(a) * DISC_R);
      studs.setMatrixAt(i, m);
    }
    this.disc.add(studs);

    // central pivot
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.022, 12, 48).rotateX(Math.PI / 2), gilt);
    collar.position.y = DISC_TOP + 0.01;
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.085, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), gilt);
    dome.position.y = DISC_TOP;
    dome.castShadow = true;
    this.disc.add(collar, dome);

    // living starlight over the engraved Dipper
    const halo = glowTexture("rgba(255,255,255,1)", "rgba(150,195,255,0.35)");
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xeaf3ff, toneMapped: false });
    DIPPER.forEach((s, i) => {
      const x = s.x * DIPPER_SCALE;
      const z = -s.y * DIPPER_SCALE;
      const core = new THREE.Mesh(new THREE.SphereGeometry(0.028 * s.mag, 16, 10), coreMat);
      core.position.set(x, DISC_TOP + 0.01, z);
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: halo, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }),
      );
      sprite.position.set(x, DISC_TOP + 0.05, z);
      this.disc.add(core, sprite);
      this.stars.push({ halo: sprite, core, mag: s.mag, phase: i * 0.85 });
    });

    this.scene.add(this.disc);
  }

  private buildHighlights() {
    const place = (mesh: THREE.Mesh, r: number, a: number, y: number) =>
      mesh.position.set(r * Math.sin(a), y, -r * Math.cos(a));

    for (let i = 0; i < 12; i++) {
      const a = branchAngle(i);
      const glyph = glyphGlowTexture(BRANCHES[i]);

      const earth = new THREE.Mesh(flat(1.05, 1.05), additive(glyph));
      place(earth, EARTH_CHAR_R, a, SLAB_H + 0.012);
      this.earthGlows.push(earth);
      this.scene.add(earth);

      const heaven = new THREE.Mesh(flat(0.9, 0.9), additive(glyph));
      place(heaven, HEAVEN_BRANCH_R, a, DISC_TOP + 0.006);
      heaven.rotation.y = -a;
      this.heavenGlows.push(heaven);

      const gChar = (this.generalChars && this.generalChars[i]) || GENERALS[generalAt(i)];
      const general = new THREE.Mesh(flat(0.62, 0.62), additive(glyphGlowTexture(gChar)));
      place(general, HEAVEN_GENERAL_R, a, DISC_TOP + 0.008);
      general.rotation.y = -a;
      this.generalGlows.push(general);

      this.disc.add(heaven, general);
    }

    // a golden wedge tying the heaven branch to its earth palace
    const wedge = (r0: number, r1: number, y: number) => {
      const geo = new THREE.RingGeometry(r0, r1, 24, 1, Math.PI / 2 - STEP / 2, STEP).rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(geo, this.sectorMat);
      mesh.position.y = y;
      this.sector.add(mesh);
    };
    wedge(DISC_R * 0.575, DISC_R * 0.965, DISC_TOP + 0.003);
    wedge(DISC_R + 0.14, 3.72, SLAB_H + 0.008);
    this.scene.add(this.sector, this.glowLight, this.hoverMesh);
  }

  private buildMotes() {
    const N = 420;
    const pos = new Float32Array(N * 3);
    this.moteSeeds = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      this.moteSeeds.set(
        [(Math.random() - 0.5) * 14, Math.random() * 5, (Math.random() - 0.5) * 14, Math.random() * Math.PI * 2],
        i * 4,
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.motes = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        map: glowTexture(),
        color: 0xffcf7a,
        size: 0.085,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.motes.frustumCulled = false;
    this.scene.add(this.motes);
  }

  /* ---------------------------------------------------------------- state */

  setAlignment(yuejiang: number, hour: number) {
    this.yuejiang = yuejiang;
    this.hour = hour;
    const target = mod(hour - yuejiang, 12);
    // shortest way round, landing on an exact 30° detent
    const delta = mod(target - this.pos + 6, 12) - 6;
    const to = Math.round(this.pos + delta);
    const steps = Math.abs(to - this.pos);
    this.anim = steps < 1e-4 ? null : { from: this.pos, to, t: 0, dur: 0.25 + steps * 0.3 };
  }

  setInsets(insets: Insets) {
    this.insets = insets;
    this.resize();
  }

  resetView() {
    this.userMoved = false;
    this.frame();
  }

  setGeneralChars(chars: string[]) {
    const key = chars.join("");
    if (this.generalChars && this.generalChars.join("") === key) return;
    this.generalChars = chars.slice(0, 12);
    if (this.heavenMat) {
      const tex = heavenTextures(this.generalChars);
      const oldMap = this.heavenMat.map;
      const oldOrm = this.heavenMat.roughnessMap;
      this.heavenMat.map = tex.map;
      this.heavenMat.roughnessMap = tex.orm;
      this.heavenMat.metalnessMap = tex.orm;
      this.heavenMat.bumpMap = tex.orm;
      this.heavenMat.needsUpdate = true;
      if (oldMap && !oldMap.userData.xjShared) oldMap.dispose();
      if (oldOrm && oldOrm !== oldMap && !oldOrm.userData.xjShared) oldOrm.dispose();
    }
    this.generalGlows.forEach((m, i) => {
      const gChar = this.generalChars?.[i] || GENERALS[generalAt(i)];
      const old = m.material.map;
      m.material.map = glyphGlowTexture(gChar);
      m.material.needsUpdate = true;
      if (old && !old.userData.xjShared) old.dispose();
    });
  }

  setHighlights(spec: { earth?: number[]; heaven?: number[]; generals?: number[] } | null) {
    this.customHi = spec;
  }

  setBaseRotation() {
    const to = Math.round(this.pos / 12) * 12;
    this.anim = { from: this.pos, to, t: 0, dur: 0.7 };
  }

  /* ------------------------------------------------------------ viewport */

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // centre the board in the area left free by the floating panels
    const { top, right, bottom, left } = this.insets;
    this.camera.setViewOffset(w, h, (right - left) / 2, (bottom - top) / 2, w, h);
    this.camera.updateProjectionMatrix();
    if (!this.userMoved) this.frame();
  }

  /** Choose the camera distance at which the whole board fits the free area. */
  private frame() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    const { top, right, bottom, left } = this.insets;
    const limX = Math.max(0.3, (w - left - right) / w);
    const limY = Math.max(0.3, (h - top - bottom) / h);
    const elevation = limX * w < limY * h ? 1.16 : 0.95; // steeper on tall screens
    const dir = new THREE.Vector3(0, Math.sin(elevation), Math.cos(elevation));
    const cam = this.camera.clone();
    cam.clearViewOffset();
    const corners = [-4.15, 4.15].flatMap((x) => [-4.15, 4.15].map((z) => new THREE.Vector3(x, SLAB_H, z)));
    let lo = 7;
    let hi = 40;
    for (let i = 0; i < 24; i++) {
      const d = (lo + hi) / 2;
      cam.position.copy(this.controls.target).addScaledVector(dir, d);
      cam.lookAt(this.controls.target);
      cam.updateMatrixWorld();
      const fits = corners.every((c) => {
        const p = c.clone().project(cam);
        return Math.abs(p.x) <= limX * 0.98 && Math.abs(p.y) <= limY * 0.98;
      });
      if (fits) hi = d;
      else lo = d;
    }
    this.camera.position.copy(this.controls.target).addScaledVector(dir, hi);
    this.controls.update();
  }

  /* ------------------------------------------------------------- picking */

  private pickAt(e: PointerEvent): Pick | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const ray = this.raycaster.ray;
    const at = (y: number) => ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    const branchOf = (x: number, z: number) => mod(Math.round(Math.atan2(x, -z) / STEP) + 6, 12);

    const d = at(DISC_TOP);
    if (d) {
      const r = Math.hypot(d.x, d.z);
      if (r <= DISC_R) {
        if (r < DISC_R * 0.565) return null;
        // undo the disc rotation to find which inscribed branch was hit
        const local = d.applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.disc.rotation.y);
        return { plate: "heaven", branch: branchOf(local.x, local.z) };
      }
    }
    const p = at(SLAB_H);
    if (p) {
      const r = Math.hypot(p.x, p.z);
      const half = EARTH_TOP / 2;
      if (r > DISC_R && r < 4.15 && Math.abs(p.x) < half && Math.abs(p.z) < half)
        return { plate: "earth", branch: branchOf(p.x, p.z) };
    }
    return null;
  }

  private onDown = (e: PointerEvent) => {
    if (!e.isPrimary) {
      this.pointer.moved = true; // pinch gesture, not a tap
      return;
    }
    this.pointer = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
  };

  private onMove = (e: PointerEvent) => {
    if (e.pointerId === this.pointer.id && Math.hypot(e.clientX - this.pointer.x, e.clientY - this.pointer.y) > 6)
      this.pointer.moved = true;
    if (e.pointerType === "mouse") {
      this.hover = e.buttons ? null : this.pickAt(e);
      this.renderer.domElement.style.cursor = this.hover ? "pointer" : e.buttons ? "grabbing" : "grab";
    }
  };

  private onUp = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer.id) return;
    this.pointer.id = -1;
    if (this.pointer.moved || e.button !== 0) return;
    const pick = this.pickAt(e);
    if (pick) this.onPick(pick);
  };

  private onLeave = () => {
    this.hover = null;
  };

  /* ----------------------------------------------------------- animation */

  private tick = (now: number) => {
    this.timer.update(now);
    if (this.paused) return;
    const dt = Math.min(this.timer.getDelta(), 0.1);
    const t = this.timer.getElapsed();

    if (this.anim) {
      const a = this.anim;
      a.t = Math.min(1, a.t + dt / a.dur);
      const eased = 0.5 - 0.5 * Math.cos(Math.PI * a.t);
      this.pos = a.from + (a.to - a.from) * eased;
      if (a.t >= 1) {
        this.pos = mod(a.to, 12);
        this.anim = null;
      }
    }
    // detent: linger at each 30° notch
    const base = Math.floor(this.pos);
    const f = this.pos - base;
    const notch = base + f * 0.3 + f * f * f * (f * (f * 6 - 15) + 10) * 0.7;
    this.disc.rotation.y = -notch * STEP;

    this.updateHighlights(dt, t);
    this.updateAmbient(t);
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

  private updateHighlights(dt: number, t: number) {
    const goal = this.anim ? 0 : 1;
    this.lit += (goal - this.lit) * Math.min(1, dt * (goal ? 4 : 9));
    const breathe = 0.88 + 0.12 * Math.sin(t * 2.1);
    const { hour, yuejiang } = this;

    const hi = this.customHi;
    this.earthGlows.forEach((m, i) => {
      const target = hi
        ? (hi.earth?.includes(i) ? 0.75 : 0) * this.lit * breathe
        : i === hour ? (0.55 + 0.45 * this.lit) * breathe : 0;
      m.material.opacity += (target - m.material.opacity) * Math.min(1, dt * 10);
    });
    this.heavenGlows.forEach((m, i) => {
      const target = hi
        ? (hi.heaven?.includes(i) ? 0.78 : 0) * this.lit * breathe
        : i === yuejiang ? (0.5 + 0.5 * this.lit) * breathe : 0;
      m.material.opacity += (target - m.material.opacity) * Math.min(1, dt * 10);
    });
    this.generalGlows.forEach((m, i) => {
      m.material.opacity = hi
        ? (hi.generals?.includes(i) ? 0.85 : 0) * this.lit * breathe
        : i === yuejiang ? 0.75 * this.lit * breathe : 0;
    });

    const a = branchAngle(hour);
    this.sector.rotation.y = -a;
    this.sectorMat.opacity = 0.2 * this.lit * breathe;
    this.glowLight.position.set(2.6 * Math.sin(a), 1.5, -2.6 * Math.cos(a));
    this.glowLight.intensity = 4 * this.lit * breathe;

    const h = this.hover;
    const hoverMat = this.hoverMesh.material;
    hoverMat.opacity += ((h ? 0.4 : 0) - hoverMat.opacity) * Math.min(1, dt * 12);
    if (h) {
      const onDisc = h.plate === "heaven";
      const angle = branchAngle(h.branch) + (onDisc ? -this.disc.rotation.y : 0);
      const r = onDisc ? HEAVEN_BRANCH_R : EARTH_CHAR_R;
      this.hoverMesh.position.set(r * Math.sin(angle), (onDisc ? DISC_TOP : SLAB_H) + 0.02, -r * Math.cos(angle));
    }
  }

  private updateAmbient(t: number) {
    for (const s of this.stars) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.25 - s.phase);
      const size = (0.22 + 0.16 * pulse * pulse) * s.mag;
      s.halo.scale.set(size, size, 1);
      s.halo.material.opacity = 0.35 + 0.5 * pulse;
      s.core.scale.setScalar(0.85 + 0.25 * pulse);
    }

    const attr = this.motes.geometry.attributes.position as THREE.BufferAttribute;
    const seeds = this.moteSeeds;
    for (let i = 0; i < attr.count; i++) {
      const [x, y, z, p] = [seeds[i * 4], seeds[i * 4 + 1], seeds[i * 4 + 2], seeds[i * 4 + 3]];
      attr.setXYZ(
        i,
        x + Math.sin(t * 0.13 + p) * 0.7,
        0.15 + mod(y + t * (0.05 + (p % 1) * 0.06), 5),
        z + Math.cos(t * 0.1 + p * 1.7) * 0.7,
      );
    }
    attr.needsUpdate = true;
  }

  dispose() {
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.controls.dispose();
    this.timer.dispose();
    this.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const mats = ([] as THREE.Material[]).concat(mesh.material ?? []);
      for (const m of mats) {
        for (const v of Object.values(m)) if (v instanceof THREE.Texture && !v.userData.xjShared) v.dispose();
        m.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
