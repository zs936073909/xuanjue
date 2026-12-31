import * as THREE from "three";

/** 软件光栅（SwiftShader / llvmpipe 等）专用的降级渲染档位：硬件 GPU 上完全不启用。 */
let cachedSoftware: boolean | null = null;
let nextSoftDrawAt = 0;

function probeSoftwareRenderer(): boolean {
  try {
    if (typeof document === "undefined") return false;
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return false;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || "");
    cachedSoftware = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  } catch {
    cachedSoftware = false;
  }
  return cachedSoftware === true;
}

export function isSoftProfile(): boolean {
  if (typeof window !== "undefined") {
    const forced = (window as unknown as { __XJ_FORCE_SOFT_GL?: unknown }).__XJ_FORCE_SOFT_GL;
    if (forced === true) return true;
    if (forced === false) return false;
    try {
      const q = new URLSearchParams(window.location.search);
      if (q.get("softgl") === "1") return true;
      if (q.get("softgl") === "0") return false;
    } catch {
      /* ignore */
    }
  }
  return cachedSoftware !== null ? cachedSoftware : probeSoftwareRenderer();
}

export function webglOptions(): WebGLContextAttributes {
  const soft = isSoftProfile();
  return { antialias: !soft, powerPreference: soft ? "default" : "high-performance" };
}

const SOFT_SCALE = 0.5;
const SOFT_GLOBAL_DRAW_INTERVAL = 170; // ms，全页所有 3D 场景共享的渲染预算：GPU 总量绝不过载

export function applySoftProfile(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  if (!isSoftProfile()) return;
  renderer.shadowMap.enabled = false;
  renderer.debug.checkShaderErrors = false;
  scene.environment = null;

  renderer.setPixelRatio(SOFT_SCALE);
  const origSetSize = renderer.setSize.bind(renderer);
  renderer.setSize = ((width: number, height: number) => {
    origSetSize(width, height, false);
    const style = renderer.domElement.style;
    style.width = "100%";
    style.height = "100%";
    style.display = "block";
  }) as typeof renderer.setSize;

  // 软件光栅下，PBR (Standard/Physical) 每个变体都要经 LLVM 编译上千行 BRDF 代码，启动可阻塞主线程数十秒。
  // 换成保留贴图、颜色与透明参数的轻量 Lambert（共享实例，让 three 自动复用极少的几个 shader program），
  // 木纹、铜盘刻字与天将字符等贴图细节完整保留，着色器编译量下降一个数量级。
  const lambertCache = new Map<string, THREE.MeshLambertMaterial>();
  const converted = new WeakSet<THREE.Material>();
  const litAdjusted = new WeakSet<THREE.Light>();
  const toLambert = (src: THREE.Material): THREE.Material => {
    const m = src as THREE.MeshStandardMaterial & { clearcoat?: number };
    if (!m.isMeshStandardMaterial) return src;
    if (converted.has(src)) return src;
    const emissive = m.emissive ? m.emissive.getHex() : 0;
    const alphaMap = (m as unknown as { alphaMap?: THREE.Texture | null }).alphaMap || null;
    const key = [
      m.map ? m.map.uuid : "", m.color ? m.color.getHex() : 0xffffff, emissive,
      m.emissiveMap ? m.emissiveMap.uuid : "", alphaMap ? alphaMap.uuid : "",
      m.transparent ? 1 : 0, m.opacity ?? 1, m.alphaTest ?? 0, m.side, m.depthWrite ? 1 : 0,
      m.blending, m.vertexColors ? 1 : 0, (m as unknown as { fog?: boolean }).fog === false ? 0 : 1,
    ].join("|");
    let next = lambertCache.get(key);
    if (!next) {
      next = new THREE.MeshLambertMaterial({
        map: m.map || null,
        color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
        emissive: m.emissive ? m.emissive.clone() : new THREE.Color(0x000000),
        emissiveMap: m.emissiveMap || null,
        alphaMap,
        transparent: m.transparent,
        opacity: m.opacity ?? 1,
        alphaTest: m.alphaTest ?? 0,
        side: m.side,
        depthWrite: m.depthWrite,
        blending: m.blending,
        vertexColors: !!m.vertexColors,
        fog: (m as unknown as { fog?: boolean }).fog !== false,
      });
      next.name = (m.name || m.type) + "·soft";
      lambertCache.set(key, next);
    }
    converted.add(src);
    return next;
  };

  const prepareScene = (root: THREE.Object3D) => {
    root.traverse(obj => {
      const light = obj as THREE.Light;
      if (light && light.isLight && !litAdjusted.has(light)) {
        litAdjusted.add(light);
        if ((light as THREE.HemisphereLight).isHemisphereLight) light.intensity *= 1.2;
        else if ((light as THREE.DirectionalLight).isDirectionalLight) light.intensity *= 1.05;
        else light.intensity *= 0.6;
        light.castShadow = false;
      }
      const mesh = obj as THREE.Mesh;
      if (!mesh.material) return;
      if (Array.isArray(mesh.material)) mesh.material = mesh.material.map(toLambert);
      else mesh.material = toLambert(mesh.material);
    });
  };

  const ambient = new THREE.AmbientLight(0xffe6c8, 0.25);
  litAdjusted.add(ambient);
  scene.add(ambient);
  prepareScene(scene);

  const origRender = renderer.render.bind(renderer);
  renderer.render = ((sceneArg: THREE.Scene, cameraArg: THREE.Camera) => {
    const now = performance.now();
    if (now < nextSoftDrawAt) return;
    prepareScene(sceneArg);
    origRender(sceneArg, cameraArg);
    nextSoftDrawAt = performance.now() + SOFT_GLOBAL_DRAW_INTERVAL;
  }) as typeof renderer.render;
}
