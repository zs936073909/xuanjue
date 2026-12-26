/* ============================================================
   玄决 · 交互式三维罗盘
   Three.js 仅用于首页器物；盘面抽屉仍保留高密度 SVG 业务盘。
   按需导入 + WebGL 失败返回 null，由调用方显示二维降级。
   ============================================================ */
import * as THREE from './vendor/three.module.min.js';

const MOUNTAINS = ['壬','子','癸','丑','艮','寅','甲','卯','乙','辰','巽','巳','丙','午','丁','未','坤','申','庚','酉','辛','戌','乾','亥'];
const TRIGRAMS = ['☰','☱','☲','☳','☴','☵','☶','☷'];

export function mountCompass(container, options = {}) {
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lowPower = window.innerWidth < 720 || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: !lowPower, alpha: true, powerPreference: 'high-performance' });
  } catch (err) {
    console.warn('[xj] WebGL 不可用，罗盘切换为二维模式', err);
    return null;
  }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  camera.position.set(0, 4.25, 5.5);
  camera.lookAt(0, 0, 0);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 0.85 : 1.6));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = !lowPower;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'compass-canvas';
  renderer.domElement.setAttribute('aria-hidden', 'true');
  container.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xdfffe7, 0x17130d, 2.0));
  const key = new THREE.DirectionalLight(0xffe3ae, 4.2);
  key.position.set(-3.5, 6, 4);
  key.castShadow = !lowPower;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = -3; key.shadow.camera.right = 3;
  key.shadow.camera.top = 3; key.shadow.camera.bottom = -3;
  key.shadow.bias = -0.0004;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x9effce, 2.4);
  rim.position.set(4, 2.5, -4);
  scene.add(rim);
  const acid = new THREE.PointLight(0xc8ff4d, 5, 8, 2);
  acid.position.set(2.5, 1.2, 2.5);
  scene.add(acid);

  const root = new THREE.Group();
  root.rotation.x = 0.04;
  scene.add(root);
  const brass = new THREE.MeshStandardMaterial({ color: 0x9b783d, metalness: 0.88, roughness: 0.27 });
  const brassLight = new THREE.MeshStandardMaterial({ color: 0xd8b46a, metalness: 0.82, roughness: 0.23 });
  const brassDark = new THREE.MeshStandardMaterial({ color: 0x3b2c17, metalness: 0.75, roughness: 0.38 });
  const inkMat = new THREE.MeshStandardMaterial({ color: 0x101713, metalness: 0.25, roughness: 0.58 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(1.54, 1.62, 0.24, 96), [brassDark, brass, brassDark]);
  base.position.y = -0.22; base.castShadow = !lowPower; base.receiveShadow = !lowPower; root.add(base);
  const lowerRing = new THREE.Mesh(new THREE.TorusGeometry(1.56, 0.055, 12, 96), brassLight);
  lowerRing.rotation.x = Math.PI / 2; lowerRing.position.y = -0.11; root.add(lowerRing);
  const upperRing = new THREE.Mesh(new THREE.TorusGeometry(1.46, 0.04, 12, 96), brassLight);
  upperRing.rotation.x = Math.PI / 2; upperRing.position.y = 0.02; root.add(upperRing);

  const dialCanvas = document.createElement('canvas');
  dialCanvas.width = dialCanvas.height = 1024;
  const ctx = dialCanvas.getContext('2d');
  const cx = 512, cy = 512;
  const bg = ctx.createRadialGradient(cx, cy, 40, cx, cy, 510);
  bg.addColorStop(0, '#18221b'); bg.addColorStop(0.68, '#0d1511'); bg.addColorStop(1, '#060a08');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 1024, 1024);
  ctx.translate(cx, cy);
  ctx.strokeStyle = 'rgba(216,180,106,.22)'; ctx.lineWidth = 2;
  for (let r = 196; r <= 474; r += 46) { ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke(); }
  for (let i = 0; i < 96; i++) {
    const a = i / 96 * Math.PI * 2;
    const major = i % 8 === 0, mid = i % 4 === 0;
    const r1 = 468, r2 = major ? 420 : mid ? 438 : 450;
    ctx.strokeStyle = major ? '#d8b46a' : mid ? 'rgba(216,180,106,.7)' : 'rgba(216,180,106,.36)';
    ctx.lineWidth = major ? 4 : 2;
    ctx.beginPath(); ctx.moveTo(Math.sin(a) * r1, -Math.cos(a) * r1); ctx.lineTo(Math.sin(a) * r2, -Math.cos(a) * r2); ctx.stroke();
  }
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let i = 0; i < 24; i++) {
    const a = i / 24 * Math.PI * 2;
    ctx.save(); ctx.rotate(a); ctx.translate(0, -382);
    ctx.fillStyle = i % 3 === 0 ? '#e8cf96' : '#a88b53';
    ctx.font = (i % 3 === 0 ? '600 31px' : '25px') + ' "Noto Serif SC","Songti SC",serif';
    ctx.fillText(MOUNTAINS[i], 0, 0); ctx.restore();
  }
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * Math.PI * 2;
    ctx.save(); ctx.rotate(a); ctx.translate(0, -286);
    ctx.fillStyle = 'rgba(200,255,77,.72)'; ctx.font = '30px serif'; ctx.fillText(TRIGRAMS[i], 0, 0); ctx.restore();
  }
  ctx.fillStyle = 'rgba(216,180,106,.42)'; ctx.font = '600 17px sans-serif'; ctx.letterSpacing = '5px';
  ctx.fillText('XUANJUE · 玄决', 0, 205);
  ctx.fillStyle = 'rgba(216,180,106,.16)'; ctx.beginPath(); ctx.arc(0, 0, 150, 0, Math.PI * 2); ctx.fill();
  const dialTex = new THREE.CanvasTexture(dialCanvas);
  dialTex.colorSpace = THREE.SRGBColorSpace;
  dialTex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const dial = new THREE.Mesh(new THREE.CircleGeometry(1.43, 96), new THREE.MeshStandardMaterial({ map: dialTex, metalness: 0.32, roughness: 0.5 }));
  dial.rotation.x = -Math.PI / 2; dial.position.y = -0.005; dial.receiveShadow = !lowPower; root.add(dial);

  const tickGeo = new THREE.BoxGeometry(0.018, 0.014, 0.12);
  const tickMesh = new THREE.InstancedMesh(tickGeo, brassLight, 72);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 72; i++) {
    const a = i / 72 * Math.PI * 2;
    dummy.position.set(Math.sin(a) * 1.49, 0.045, -Math.cos(a) * 1.49);
    dummy.rotation.set(0, -a, 0); dummy.updateMatrix(); tickMesh.setMatrixAt(i, dummy.matrix);
  }
  root.add(tickMesh);

  const needle = new THREE.Group(); needle.position.y = 0.085; root.add(needle);
  const northShape = new THREE.Shape();
  northShape.moveTo(0, 1.13); northShape.lineTo(-0.14, 0); northShape.lineTo(0, -0.07); northShape.lineTo(0.14, 0); northShape.closePath();
  const northGeo = new THREE.ExtrudeGeometry(northShape, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.012, bevelSegments: 2, steps: 1 });
  northGeo.rotateX(-Math.PI / 2);
  const northNeedle = new THREE.Mesh(northGeo, new THREE.MeshStandardMaterial({ color: 0xd9513f, metalness: 0.55, roughness: 0.3 }));
  northNeedle.castShadow = !lowPower; needle.add(northNeedle);
  const southNeedle = new THREE.Mesh(northGeo.clone(), new THREE.MeshStandardMaterial({ color: 0xe9eee7, metalness: 0.7, roughness: 0.25 }));
  southNeedle.rotation.y = Math.PI; southNeedle.position.y = 0.008; southNeedle.castShadow = !lowPower; needle.add(southNeedle);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.09, 40), brassLight);
  hub.position.y = 0.065; needle.add(hub);
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.075, 24, 12), new THREE.MeshStandardMaterial({ color: 0xc8ff4d, metalness: 0.45, roughness: 0.22, emissive: 0x304000, emissiveIntensity: 0.55 }));
  cap.scale.y = 0.5; cap.position.y = 0.125; needle.add(cap);

  const glass = new THREE.Mesh(
    new THREE.CylinderGeometry(1.42, 1.42, 0.045, 96),
    new THREE.MeshPhysicalMaterial({ color: 0xd8fff0, metalness: 0, roughness: 0.08, transparent: true, opacity: 0.085, clearcoat: 1, clearcoatRoughness: 0.08, side: THREE.DoubleSide, depthWrite: false })
  );
  glass.position.y = 0.19; root.add(glass);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.ShadowMaterial({ opacity: lowPower ? 0 : 0.24 }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.36; ground.receiveShadow = !lowPower; scene.add(ground);

  let velocity = 0, dragging = false, lastX = 0, lastY = 0;
  let tiltX = 0.04, tiltZ = 0, targetTiltX = 0.04, targetTiltZ = 0;
  let visible = true, raf = 0, last = performance.now(), lastFrameMs = 16.7, destroyed = false;

  function resize() {
    if (!container.isConnected || destroyed) return;
    const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
  }
  const ro = new ResizeObserver(resize); ro.observe(container); resize();

  function onDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    dragging = true; lastX = e.clientX; lastY = e.clientY; velocity = 0;
    container.classList.add('is-dragging');
    if (container.setPointerCapture) { try { container.setPointerCapture(e.pointerId); } catch (_) {} }
  }
  function onMove(e) {
    const rect = container.getBoundingClientRect();
    targetTiltZ = ((e.clientX - rect.left) / rect.width - 0.5) * 0.13;
    targetTiltX = 0.04 + ((e.clientY - rect.top) / rect.height - 0.5) * 0.09;
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    velocity = dx * 0.008 + dy * 0.0015;
    needle.rotation.y += velocity; lastX = e.clientX; lastY = e.clientY;
  }
  function onUp(e) {
    dragging = false; container.classList.remove('is-dragging');
    if (container.releasePointerCapture) { try { container.releasePointerCapture(e.pointerId); } catch (_) {} }
  }
  function onKey(e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault(); velocity += e.key === 'ArrowRight' ? 0.12 : -0.12;
    } else if (e.key === 'Home') { e.preventDefault(); needle.rotation.y = 0; velocity = 0; }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); velocity += 0.3; }
  }
  function onLeave() { if (!dragging) { targetTiltX = 0.04; targetTiltZ = 0; } }
  container.addEventListener('pointerdown', onDown);
  container.addEventListener('pointermove', onMove);
  container.addEventListener('pointerup', onUp);
  container.addEventListener('pointercancel', onUp);
  container.addEventListener('pointerleave', onLeave);
  container.addEventListener('keydown', onKey);

  const io = new IntersectionObserver(entries => { visible = entries[0] ? entries[0].isIntersecting : true; }, { threshold: 0.01 });
  io.observe(container);
  function onVisibility() { last = performance.now(); }
  document.addEventListener('visibilitychange', onVisibility);

  function frame(now) {
    if (destroyed) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (document.hidden || !visible) return;
    lastFrameMs = Math.max(1, now - (frame.previous || now - 16.7));
    frame.previous = now;
    if (!dragging) {
      needle.rotation.y += velocity;
      velocity *= Math.pow(0.04, dt);
      if (!reduceMotion && Math.abs(velocity) < 0.001) needle.rotation.y += dt * 0.018;
    }
    tiltX += (targetTiltX - tiltX) * Math.min(1, dt * 5);
    tiltZ += (targetTiltZ - tiltZ) * Math.min(1, dt * 5);
    root.rotation.x = tiltX; root.rotation.z = tiltZ;
    renderer.render(scene, camera);
  }
  raf = requestAnimationFrame(frame);

  return {
    spin(amount = 0.32) { velocity += amount; },
    reset() { needle.rotation.y = 0; velocity = 0; targetTiltX = 0.04; targetTiltZ = 0; },
    getStats() {
      return {
        fps: Math.round(1000 / lastFrameMs),
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        dpr: renderer.getPixelRatio(),
        webgl2: !!renderer.capabilities.isWebGL2,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true; cancelAnimationFrame(raf); ro.disconnect(); io.disconnect();
      container.removeEventListener('pointerdown', onDown);
      container.removeEventListener('pointermove', onMove);
      container.removeEventListener('pointerup', onUp);
      container.removeEventListener('pointercancel', onUp);
      container.removeEventListener('pointerleave', onLeave);
      container.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibility);
      scene.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
      });
      renderer.dispose();
      renderer.domElement.remove();
    }
  };
}
