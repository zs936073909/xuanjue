import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { applySoftProfile, isSoftProfile, webglOptions } from "../shared/quality";
import type { Dun, Offsets, RingKey } from "./data";
import {
  DIM,
  TEX,
  createSurface,
  drawCenter,
  drawEarth,
  drawHeaven,
  drawHuman,
  drawSpirit,
  drawStems,
  drawWood,
  type Surface,
} from "./textures";

const STEP = Math.PI / 4;
const RING_KEYS: RingKey[] = ["heaven", "stem", "human", "spirit"];

export interface SceneCallbacks {
  onRotate: (ring: RingKey, position: number) => void;
  onSelect: (palace: number | null) => void;
}

interface RingState {
  group: THREE.Group;
  trim: THREE.MeshStandardMaterial;
  pos: number; // in 45° steps, clockwise
  vel: number;
  target: number;
  delay: number;
}

interface Drag {
  id: number;
  x: number;
  y: number;
  ring: RingKey | null;
  palace: number | null | undefined;
  moved: boolean;
  last: number;
  start: number;
  acc: number;
}

export class QimenScene {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  private controls: OrbitControls;
  private rings = {} as Record<RingKey, RingState>;
  private pickables: THREE.Object3D[] = [];
  private surfaces: Record<"earth" | "heaven" | "stem" | "human" | "spirit" | "center", Surface>;
  private raycaster = new THREE.Raycaster();
  private time = { value: 0 };
  private timer = new THREE.Timer();
  private raf = 0;
  private drag: Drag | null = null;
  private observer: ResizeObserver;

  private centerMat!: THREE.MeshPhysicalMaterial;
  private centerHalo!: THREE.Sprite;
  private centerLight!: THREE.PointLight;

  private beam = new THREE.Group();
  private beamStrength = { value: 0 };
  private beamLight = new THREE.PointLight(0xffc765, 0, 7, 1.6);
  private selected: number | null = null;
  private shown: number | null = null;

  private fit = 0;
  private framed = false;
  private shift = new THREE.Vector2();
  private shiftTarget = new THREE.Vector2();
  private insets = { right: 0, bottom: 0, top: 0 };
  private dun: Dun;
  private ju: number;
  linked = true;

  constructor(
    private host: HTMLElement,
    private cb: SceneCallbacks,
    init: { dun: Dun; ju: number; offsets: Offsets },
  ) {
    this.dun = init.dun;
    this.ju = init.ju;
    const renderer = new THREE.WebGLRenderer(webglOptions());
    this.renderer = renderer;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";
    host.appendChild(renderer.domElement);

    this.scene.background = new THREE.Color(0x0a0605);
    this.scene.fog = new THREE.Fog(0x0a0605, 30, 70);
    if (!isSoftProfile()) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const room = new RoomEnvironment();
      this.scene.environment = pmrem.fromScene(room, 0.04).texture;
      this.scene.environmentIntensity = 0.38;
      room.dispose();
      pmrem.dispose();
    }

    const aniso = renderer.capabilities.getMaxAnisotropy();
    const make = () => createSurface(aniso);
    this.surfaces = { earth: make(), heaven: make(), stem: make(), human: make(), spirit: make(), center: make() };
    drawEarth(this.surfaces.earth, this.dun, this.ju);
    drawHeaven(this.surfaces.heaven);
    drawStems(this.surfaces.stem, this.dun, this.ju);
    drawHuman(this.surfaces.human);
    drawSpirit(this.surfaces.spirit, this.dun);

    this.buildLights();
    this.buildTable(aniso);
    this.buildPlate();
    this.buildRings(init.offsets);
    this.buildCenter(aniso);
    this.buildBeam();
    this.buildMotes();

    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.enablePan = false;
    this.controls.minDistance = 8;
    this.controls.maxDistance = 60;
    this.controls.maxPolarAngle = 1.32;
    this.controls.target.set(0, 0.4, 0);

    const el = renderer.domElement;
    el.addEventListener("pointerdown", this.onDown, { capture: true });
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointercancel", this.onCancel);
    el.addEventListener("contextmenu", this.onContext);

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    applySoftProfile(renderer, this.scene);
    this.resize();
    this.tick();
  }

  /* ───────────────────────── construction ───────────────────────── */

  private buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xffe4c0, 0x190b05, 0.45));
    const key = new THREE.DirectionalLight(0xffdcaa, 2.1);
    key.position.set(-8, 11, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    const sc = key.shadow.camera;
    sc.left = sc.bottom = -11;
    sc.right = sc.top = 11;
    sc.far = 40;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x9fc4ff, 0.7);
    rim.position.set(9, 5, -8);
    this.scene.add(rim);
    const spec = new THREE.PointLight(0xffb866, 11, 30, 1.8);
    spec.position.set(7, 6, 1);
    this.scene.add(spec);
    this.scene.add(this.beamLight);
  }

  private buildTable(aniso: number) {
    const wood = drawWood(aniso);
    wood.repeat.set(2.4, 2.4);
    const table = new THREE.Mesh(
      new THREE.CircleGeometry(48, 96),
      new THREE.MeshStandardMaterial({ map: wood, roughness: 0.42, metalness: 0.08, envMapIntensity: 0.6 }),
    );
    table.rotation.x = -Math.PI / 2;
    table.receiveShadow = true;
    this.scene.add(table);
  }

  private surfaceMaterial(s: Surface, extra: THREE.MeshPhysicalMaterialParameters = {}) {
    return new THREE.MeshPhysicalMaterial({
      map: s.map,
      bumpMap: s.bumpMap,
      bumpScale: 2.2,
      roughnessMap: s.rmMap,
      metalnessMap: s.rmMap,
      roughness: 1,
      metalness: 1,
      ...extra,
    });
  }

  private goldMat() {
    return new THREE.MeshStandardMaterial({ color: 0xc99d4e, metalness: 1, roughness: 0.26, emissive: 0x000000 });
  }

  private buildPlate() {
    const half = DIM.plateHalf - 0.15;
    const shape = new THREE.Shape();
    shape.moveTo(-half, -half);
    shape.lineTo(half, -half);
    shape.lineTo(half, half);
    shape.lineTo(-half, half);
    shape.closePath();
    const bt = 0.1;
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: DIM.plateTop - bt * 2,
      bevelThickness: bt,
      bevelSize: 0.14,
      bevelSegments: 1,
    });
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, bt, 0);
    const lacquer = new THREE.MeshPhysicalMaterial({
      color: 0x1a0b07,
      roughness: 0.28,
      metalness: 0.15,
      clearcoat: 1,
      clearcoatRoughness: 0.12,
    });
    const body = new THREE.Mesh(geo, lacquer);
    body.castShadow = body.receiveShadow = true;
    this.scene.add(body);

    const top = new THREE.Mesh(
      new THREE.PlaneGeometry(half * 2, half * 2),
      this.surfaceMaterial(this.surfaces.earth, { clearcoat: 0.55, clearcoatRoughness: 0.18 }),
    );
    top.rotation.x = -Math.PI / 2;
    top.position.y = DIM.plateTop + 0.002;
    top.receiveShadow = true;
    top.userData.plate = true;
    this.scene.add(top);
    this.pickables.push(top);

    // brass inlay and corner studs
    const gold = this.goldMat();
    const bar = new THREE.BoxGeometry(half * 2 + 0.03, 0.025, 0.035);
    for (let i = 0; i < 4; i++) {
      const m = new THREE.Mesh(bar, gold);
      const a = (i * Math.PI) / 2;
      m.position.set(Math.sin(a) * half, DIM.plateTop, Math.cos(a) * half);
      m.rotation.y = a;
      this.scene.add(m);
    }
    const stud = new THREE.SphereGeometry(0.16, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const m = new THREE.Mesh(stud, gold);
        m.position.set(sx * (half - 0.33), DIM.plateTop, sz * (half - 0.33));
        m.scale.y = 0.6;
        m.castShadow = true;
        this.scene.add(m);
      }
  }

  private lathe(points: [number, number][], mat: THREE.Material) {
    const m = new THREE.Mesh(
      new THREE.LatheGeometry(
        points.map(([r, y]) => new THREE.Vector2(r, y)),
        180,
      ),
      mat,
    );
    m.castShadow = m.receiveShadow = true;
    return m;
  }

  private torus(r: number, y: number, mat: THREE.Material) {
    const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.014, 8, 200), mat);
    m.rotation.x = Math.PI / 2;
    m.position.y = y;
    return m;
  }

  private buildRings(offsets: Offsets) {
    const sides: Record<RingKey, THREE.MeshPhysicalMaterialParameters> = {
      heaven: { color: 0x8a6431, metalness: 0.95, roughness: 0.32 },
      stem: { color: 0x172b27, metalness: 0.25, roughness: 0.14, clearcoat: 1 },
      human: { color: 0x77532a, metalness: 0.95, roughness: 0.3 },
      spirit: { color: 0x2b7a5d, metalness: 0.15, roughness: 0.12, clearcoat: 1 },
    };
    const b = DIM.bevel;
    for (const key of RING_KEYS) {
      const { ri, ro, h } = DIM[key];
      const group = new THREE.Group();
      group.position.y = DIM.plateTop;

      const body = this.lathe(
        [
          [ro, 0.012],
          [ro, h - b],
          [ro - b, h],
          [ri + b, h],
          [ri, h - b],
          [ri, 0.012],
        ],
        new THREE.MeshPhysicalMaterial({ ...sides[key], flatShading: true }),
      );
      const face = new THREE.Mesh(
        new THREE.RingGeometry(ri + b, ro - b, 192, 1),
        this.surfaceMaterial(
          this.surfaces[key],
          key === "spirit" || key === "stem" ? { clearcoat: 0.7, clearcoatRoughness: 0.1 } : {},
        ),
      );
      face.rotation.x = -Math.PI / 2;
      face.position.y = h + 0.002;
      face.receiveShadow = true;

      const trim = this.goldMat();
      group.add(body, face, this.torus(ro - b, h, trim), this.torus(ri + b, h, trim));
      body.userData.ring = face.userData.ring = key;
      this.pickables.push(body, face);
      this.scene.add(group);

      const pos = offsets[key];
      group.rotation.y = -pos * STEP;
      this.rings[key] = { group, trim, pos, vel: 0, target: pos, delay: 0 };
    }
  }

  private buildCenter(aniso: number) {
    const glow = document.createElement("canvas");
    drawCenter(this.surfaces.center, glow);
    const glowMap = new THREE.CanvasTexture(glow);
    glowMap.colorSpace = THREE.SRGBColorSpace;
    glowMap.anisotropy = aniso;

    const { ro, h } = DIM.center;
    const b = 0.07;
    const group = new THREE.Group();
    group.position.y = DIM.plateTop;
    const body = this.lathe(
      [
        [ro, 0],
        [ro, h - b],
        [ro - b, h],
        [0, h],
      ],
      new THREE.MeshPhysicalMaterial({ color: 0x1d5a45, roughness: 0.12, clearcoat: 1, flatShading: true }),
    );
    this.centerMat = this.surfaceMaterial(this.surfaces.center, {
      clearcoat: 1,
      clearcoatRoughness: 0.08,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: glowMap,
    });
    const face = new THREE.Mesh(new THREE.CircleGeometry(ro - b, 128), this.centerMat);
    face.rotation.x = -Math.PI / 2;
    face.position.y = h + 0.002;
    face.userData.center = body.userData.center = true;
    group.add(body, face, this.torus(ro - b, h, this.goldMat()));
    this.pickables.push(body, face);
    this.scene.add(group);

    this.centerHalo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: radialSprite(),
        color: 0xffb547,
        transparent: true,
        opacity: 0.2,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.centerHalo.position.y = DIM.plateTop + h + 0.15;
    this.centerHalo.scale.setScalar(3);
    this.centerHalo.raycast = () => {};
    this.centerLight = new THREE.PointLight(0xffb04a, 2, 5, 1.5);
    this.centerLight.position.y = DIM.plateTop + h + 0.55;
    this.scene.add(this.centerHalo, this.centerLight);
  }

  private buildBeam() {
    const vertex = /* glsl */ `
      varying vec2 vUv; varying vec3 vPos;
      void main() {
        vUv = uv; vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`;
    const additive = {
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      vertexShader: vertex,
    };

    // volumetric wedge walls
    const wall = (opacity: number) =>
      new THREE.ShaderMaterial({
        ...additive,
        uniforms: { uTime: this.time, uStrength: this.beamStrength, uOpacity: { value: opacity } },
        fragmentShader: /* glsl */ `
          uniform float uTime, uStrength, uOpacity;
          varying vec2 vUv;
          void main() {
            float fall = pow(1.0 - vUv.y, 1.7);
            float edge = smoothstep(0.0, 0.3, vUv.x) * smoothstep(0.0, 0.3, 1.0 - vUv.x);
            float streak = 0.82 + 0.18 * sin(vUv.x * 38.0 + uTime * 0.7) * sin(vUv.x * 17.0 - uTime * 1.1);
            float rise = 0.9 + 0.1 * sin(vUv.y * 24.0 - uTime * 2.4);
            gl_FragColor = vec4(1.0, 0.72, 0.28, fall * edge * streak * rise * uOpacity * uStrength);
            #include <colorspace_fragment>
          }`,
      });

    const H = 4.2;
    const r0 = DIM.center.ro + 0.08;
    const r1 = 5.85;
    for (const [half, opacity] of [
      [0.34, 0.17],
      [0.2, 0.15],
    ]) {
      const mat = wall(opacity);
      for (const r of [r0, (r0 + r1) / 2, r1]) {
        const arc = new THREE.Mesh(
          new THREE.CylinderGeometry(r, r, H, 32, 1, true, Math.PI - half, half * 2),
          mat,
        );
        arc.position.y = DIM.plateTop + H / 2;
        this.beam.add(arc);
      }
      for (const s of [-1, 1]) {
        const a = s * half;
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(r1 - r0, H), mat);
        const m = (r0 + r1) / 2;
        plane.position.set(Math.sin(a) * m, DIM.plateTop + H / 2, -Math.cos(a) * m);
        plane.rotation.y = Math.PI / 2 - a;
        this.beam.add(plane);
      }
    }

    // soft golden shaft at the heart of the wedge (a camera-facing glow column)
    const shaftMat = new THREE.ShaderMaterial({
      ...additive,
      uniforms: { uTime: this.time, uStrength: this.beamStrength },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec4 base = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec3 toCam = cameraPosition - base.xyz;
          vec3 right = normalize(vec3(toCam.z, 0.0, -toCam.x));
          vec3 world = base.xyz + right * position.x + vec3(0.0, position.y, 0.0);
          gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime, uStrength;
        varying vec2 vUv;
        void main() {
          float x = (vUv.x - 0.5) * 2.0;
          float core = exp(-x * x * 5.0) * (1.0 - x * x);
          float fall = pow(1.0 - vUv.y, 1.5) * smoothstep(0.0, 0.08, vUv.y);
          float flicker = 0.9 + 0.1 * sin(vUv.y * 18.0 - uTime * 2.6);
          gl_FragColor = vec4(1.0, 0.76, 0.34, core * fall * flicker * 0.3 * uStrength);
          #include <colorspace_fragment>
        }`,
    });
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 5), shaftMat);
    shaft.position.set(0, DIM.plateTop + 2.45, -3.4);
    shaft.frustumCulled = false;
    this.beam.add(shaft);

    // light pooled on each of the four layers
    const half = STEP / 2 - 0.012;
    const layers: [number, number, number][] = [
      [DIM.heaven.ro + 0.05, 6.0, 0.006],
      ...RING_KEYS.map((k): [number, number, number] => [DIM[k].ri, DIM[k].ro, DIM[k].h + 0.008]),
    ];
    for (const [a, b, y] of layers) {
      const geo = new THREE.RingGeometry(a, b, 48, 1, Math.PI / 2 - half, half * 2);
      geo.rotateX(-Math.PI / 2);
      const mesh = new THREE.Mesh(
        geo,
        new THREE.ShaderMaterial({
          ...additive,
          uniforms: {
            uTime: this.time,
            uStrength: this.beamStrength,
            uR: { value: new THREE.Vector2(a, b) },
            uHalf: { value: half },
          },
          fragmentShader: /* glsl */ `
            uniform float uTime, uStrength, uHalf;
            uniform vec2 uR;
            varying vec3 vPos;
            void main() {
              float r = length(vPos.xz);
              float ang = abs(atan(vPos.x, -vPos.z));
              float side = (uHalf - ang) * r;
              float border = min(min(side, r - uR.x), uR.y - r);
              float line = 1.0 - smoothstep(0.015, 0.06, border);
              float fill = 0.24 * (1.0 - 0.55 * ang / uHalf);
              float pulse = 0.88 + 0.12 * sin(uTime * 2.2 - r * 2.0);
              gl_FragColor = vec4(1.0, 0.74, 0.3, (fill + line * 0.75) * pulse * uStrength);
              #include <colorspace_fragment>
            }`,
        }),
      );
      mesh.position.y = DIM.plateTop + y;
      this.beam.add(mesh);
    }
    this.beam.visible = false;
    this.beam.traverse((o) => (o.renderOrder = 2));
    this.scene.add(this.beam);
  }

  private buildMotes() {
    const N = 520;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const r = Math.sqrt(Math.random()) * 11;
      const a = Math.random() * Math.PI * 2;
      pos.set([Math.cos(a) * r, Math.random() * 7, Math.sin(a) * r], i * 3);
      seed[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("seed", new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: this.time, uScale: { value: Math.min(window.devicePixelRatio, 2) } },
      vertexShader: /* glsl */ `
        attribute float seed;
        uniform float uTime, uScale;
        varying float vA;
        void main() {
          vec3 p = position;
          p.y = mod(p.y + uTime * (0.07 + seed * 0.14), 7.0) + 0.4;
          p.x += sin(uTime * 0.21 + seed * 40.0) * 0.55;
          p.z += cos(uTime * 0.17 + seed * 71.0) * 0.55;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = uScale * (22.0 + seed * seed * 70.0) / -mv.z;
          float life = smoothstep(0.4, 1.4, p.y) * (1.0 - smoothstep(5.0, 7.4, p.y));
          vA = life * (0.45 + 0.55 * sin(uTime * (0.6 + seed) + seed * 20.0));
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = pow(max(0.0, 1.0 - d), 1.6);
          gl_FragColor = vec4(1.0, 0.78, 0.36, a * max(vA, 0.0) * 0.8);
          #include <colorspace_fragment>
        }`,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.scene.add(points);
  }

  /* ───────────────────────── public API ───────────────────────── */

  setOffsets(offsets: Offsets) {
    let order = 0;
    for (const key of RING_KEYS) {
      const ring = this.rings[key];
      if (ring.target === offsets[key]) continue;
      ring.target = offsets[key];
      ring.delay = order++ * 0.14;
    }
  }

  setJu(dun: Dun, ju: number) {
    if (dun === this.dun && ju === this.ju) return;
    const dunChanged = dun !== this.dun;
    this.dun = dun;
    this.ju = ju;
    drawEarth(this.surfaces.earth, dun, ju);
    drawStems(this.surfaces.stem, dun, ju);
    if (dunChanged) drawSpirit(this.surfaces.spirit, dun);
  }

  select(palace: number | null) {
    this.selected = palace;
  }

  /** Screen space (CSS px) covered by HUD panels, so the dial stays centred in what is left. */
  setInsets(top: number, right: number, bottom: number) {
    this.insets = { top, right, bottom };
    this.resize();
    if (!this.framed) {
      // first framing is immediate, later panel changes glide
      this.framed = true;
      this.shift.copy(this.shiftTarget);
      this.applyShift();
    }
  }

  resetView() {
    this.controls.target.set(0, 0.4, 0);
    this.place(this.fit, this.host.clientWidth < this.host.clientHeight ? 0.45 : 0.66, 0);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    this.controls.dispose();
    const el = this.renderer.domElement;
    el.removeEventListener("pointerdown", this.onDown, { capture: true });
    el.removeEventListener("pointermove", this.onMove);
    el.removeEventListener("pointerup", this.onUp);
    el.removeEventListener("pointercancel", this.onCancel);
    el.removeEventListener("contextmenu", this.onContext);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      for (const mat of mats) {
        for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
        mat.dispose();
      }
    });
    this.scene.environment?.dispose();
    this.renderer.dispose();
    el.remove();
  }

  /* ───────────────────────── view ───────────────────────── */

  private place(distance: number, polar: number, azimuth: number) {
    this.camera.position
      .setFromSpherical(new THREE.Spherical(distance, polar, azimuth))
      .add(this.controls?.target ?? new THREE.Vector3(0, 0.4, 0));
    this.camera.lookAt(0, 0.4, 0);
  }

  private resize() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;

    const { top, right, bottom } = this.insets;
    const freeW = Math.max(w - right, w * 0.4);
    const freeH = Math.max(h - top - bottom, h * 0.35);
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    // distance that fits the dial (plate corners may bleed slightly) into the free area
    const portrait = freeW < freeH * 0.8;
    const byWidth = portrait ? (6.6 * h) / (t * freeW) + 1 : (6.5 * h) / (t * freeW) + 2.5;
    const byHeight = (5.9 * h) / (t * freeH) + 1.5;
    const fit = THREE.MathUtils.clamp(Math.max(byWidth, byHeight), 12, 55);

    if (!this.fit) this.place(fit, w < h ? 0.45 : 0.66, 0);
    else {
      const offset = this.camera.position.clone().sub(this.controls.target).multiplyScalar(fit / this.fit);
      this.camera.position.copy(this.controls.target).add(offset);
    }
    this.fit = fit;
    this.shiftTarget.set(right / 2, (bottom - top) / 2 + h * 0.025);
    this.applyShift();
  }

  private applyShift() {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    this.camera.setViewOffset(w, h, this.shift.x, this.shift.y, w, h);
  }

  /* ───────────────────────── interaction ───────────────────────── */

  private ray(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster;
  }

  private pick(e: PointerEvent): { ring: RingKey | null; palace: number | null | undefined } {
    const hit = this.ray(e).intersectObjects(this.pickables, false)[0];
    if (!hit) return { ring: null, palace: undefined };
    const data = hit.object.userData;
    if (data.ring) return { ring: data.ring as RingKey, palace: undefined };
    if (data.center) return { ring: null, palace: null };
    const { x, z } = hit.point;
    if (Math.hypot(x, z) < DIM.heaven.ro) return { ring: null, palace: undefined };
    const palace = (Math.round(Math.atan2(x, -z) / STEP) + 8) % 8;
    return { ring: null, palace };
  }

  /** Clockwise angle of the pointer around the dial axis. */
  private angle(e: PointerEvent, ring: RingKey) {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(DIM.plateTop + DIM[ring].h));
    const p = this.ray(e).ray.intersectPlane(plane, new THREE.Vector3());
    return p ? Math.atan2(p.x, -p.z) : null;
  }

  private partner(ring: RingKey): RingKey | null {
    if (!this.linked) return null;
    return ring === "heaven" ? "stem" : ring === "stem" ? "heaven" : null;
  }

  private onContext = (e: Event) => e.preventDefault();

  private onDown = (e: PointerEvent) => {
    if (this.drag || (e.button !== 0 && e.button !== 2)) return;
    const { ring, palace } = this.pick(e);
    this.drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      ring,
      palace,
      moved: false,
      last: ring ? (this.angle(e, ring) ?? 0) : 0,
      start: ring ? this.rings[ring].pos : 0,
      acc: 0,
    };
    if (ring) {
      this.controls.enabled = false;
      this.renderer.domElement.setPointerCapture(e.pointerId);
    }
  };

  private onMove = (e: PointerEvent) => {
    const d = this.drag;
    if (!d) {
      if (e.pointerType === "mouse") this.hover(e);
      return;
    }
    if (e.pointerId !== d.id) return;
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) d.moved = true;
    if (!d.ring) return;
    const a = this.angle(e, d.ring);
    if (a === null) return;
    let delta = a - d.last;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    d.last = a;
    d.acc += delta;
    if (!d.moved) return;
    this.renderer.domElement.style.cursor = "grabbing";
    const ring = this.rings[d.ring];
    const next = d.start + d.acc / STEP;
    const change = next - ring.pos;
    ring.pos = ring.target = next;
    ring.vel = 0;
    ring.delay = 0;
    const other = this.partner(d.ring);
    if (other) {
      const o = this.rings[other];
      o.pos += change;
      o.target = o.pos;
      o.vel = 0;
    }
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    this.controls.enabled = true;
    if (d.ring) {
      const ring = this.rings[d.ring];
      let next: number;
      if (d.moved) next = Math.round(ring.pos);
      else next = Math.round(ring.target) + (e.shiftKey || e.button === 2 ? -1 : 1);
      // snap (the partner keeps its relative offset, so it lands on a detent too)
      const other = this.partner(d.ring);
      if (other) this.rings[other].target = Math.round(this.rings[other].target + next - ring.target);
      ring.target = next;
      this.cb.onRotate(d.ring, next);
    } else if (!d.moved && e.button === 0 && d.palace !== undefined) {
      this.cb.onSelect(d.palace);
    }
  };

  private onCancel = (e: PointerEvent) => {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    this.drag = null;
    this.controls.enabled = true;
    if (d.ring) {
      const ring = this.rings[d.ring];
      ring.target = Math.round(ring.pos);
      const other = this.partner(d.ring);
      if (other) this.rings[other].target = Math.round(this.rings[other].pos);
      this.cb.onRotate(d.ring, ring.target);
    }
  };

  private hovered: RingKey | null = null;
  private hover(e: PointerEvent) {
    const { ring, palace } = this.pick(e);
    this.hovered = ring;
    this.renderer.domElement.style.cursor = ring ? "grab" : palace !== undefined ? "pointer" : "";
  }

  /* ───────────────────────── loop ───────────────────────── */

  private paused = false;
  setPaused(v: boolean) { this.paused = v; }

  private tick = () => {
    this.raf = requestAnimationFrame(this.tick);
    this.timer.update();
    if (this.paused) return;
    const dt = Math.min(this.timer.getDelta(), 0.05);
    const t = (this.time.value += dt);

    for (const key of RING_KEYS) {
      const r = this.rings[key];
      if (r.delay > 0) r.delay -= dt;
      else if (this.drag?.ring !== key) {
        // lightly under-damped spring: a soft mechanical "click" into the detent
        for (let i = 0; i < 4; i++) {
          r.vel += ((r.target - r.pos) * 70 - r.vel * 13.5) * (dt / 4);
          r.pos += r.vel * (dt / 4);
        }
      }
      r.group.rotation.y = -r.pos * STEP;
      const lit = this.hovered === key || this.drag?.ring === key;
      r.trim.emissive.lerp(new THREE.Color(lit ? 0x6b4610 : 0x000000), 0.15);
    }

    const breath = 0.5 + 0.5 * Math.sin(t * 1.35);
    this.centerMat.emissiveIntensity = 0.12 + breath * 0.75;
    this.centerHalo.material.opacity = 0.05 + breath * 0.2;
    this.centerHalo.scale.setScalar(2.6 + breath * 0.8);
    this.centerLight.intensity = 0.6 + breath * 3;

    // fade out, hop to the new palace, fade in
    const want = this.selected !== null && this.selected === this.shown ? 1 : 0;
    this.beamStrength.value += (want - this.beamStrength.value) * Math.min(1, dt * (want ? 5 : 12));
    if (this.selected !== this.shown && this.beamStrength.value < 0.05) {
      this.shown = this.selected;
      if (this.shown !== null) {
        const a = this.shown * STEP;
        this.beam.rotation.y = -a;
        this.beamLight.position.set(Math.sin(a) * 3.6, 2, -Math.cos(a) * 3.6);
      }
    }
    this.beam.visible = this.beamStrength.value > 0.01;
    this.beamLight.intensity = this.beamStrength.value * 9;

    if (this.shift.distanceToSquared(this.shiftTarget) > 0.05) {
      this.shift.lerp(this.shiftTarget, Math.min(1, dt * 5));
      this.applyShift();
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };
}

function radialSprite() {
  const c = document.createElement("canvas");
  c.width = c.height = TEX / 8;
  const x = c.getContext("2d")!;
  const r = c.width / 2;
  const g = x.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.35)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  x.fillStyle = g;
  x.fillRect(0, 0, c.width, c.height);
  return new THREE.CanvasTexture(c);
}
