/* ============================================================
   玄决 · Three.js 推演场景宿主（webapp/js/sims-host.js）
   负责：
   - 按需懒加载 xj-sims.min.js（共享一份 three），仅在有 WebGL 的环境实例化 3D；
   - 无 WebGL / jsdom / 加载失败时给出同样数据一致、可交互的 2D 视图；
   - 统一卡片外框、工具栏、全屏放大、宫位/地支点选详情；
   - 定时器、RAF（由上游 dispose 管理）、事件与 WebGL 资源的完整清理。
   ============================================================ */
(function (global) {
'use strict';

const BUNDLE_SRC = 'js/sims/xj-sims.min.js?v=20261230-3';
const KIND_META = {
  liuren: { name: '大六壬', badge: '天地式盘 · 三维推演' },
  qimen: { name: '奇门遁甲', badge: '四层转盘 · 三维推演' },
  liuyao: { name: '六爻', badge: '龟甲铜钱 · 摇卦成象' },
  dayan: { name: '大衍筮法', badge: '四十九蓍 · 十八变成卦' }
};
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
const TJ_SHORT_FALLBACK = { 贵人: '贵', 螣蛇: '蛇', 腾蛇: '蛇', 朱雀: '雀', 六合: '合', 勾陈: '勾', 青龙: '龙', 天空: '空', 白虎: '虎', 太常: '常', 玄武: '玄', 太阴: '阴', 天后: '后' };
const PALACE_QM = [
  { gua: '离', num: 9, dir: '南' }, { gua: '坤', num: 2, dir: '西南' }, { gua: '兑', num: 7, dir: '西' }, { gua: '乾', num: 6, dir: '西北' },
  { gua: '坎', num: 1, dir: '北' }, { gua: '艮', num: 8, dir: '东北' }, { gua: '震', num: 3, dir: '东' }, { gua: '巽', num: 4, dir: '东南' }
];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');

const active = new Set();
const pauserSet = new Set();
let bundlePromise = null;
let observerStarted = false;
let fsState = null; // { root, handle, prevFocus, keyHandler }

// 离屏或被全屏/排盘演示弹窗遮住的 3D 场景暂停绘制，避免空耗 GPU 与电量；时钟照常推进，恢复时无 dt 跳变。
function bindViewportPause(handle, sceneObj) {
  if (!sceneObj || typeof sceneObj.setPaused !== 'function') return;
  const r0 = handle.root.getBoundingClientRect();
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  let inView = !!(r0.width > 0 && r0.height > 0 && r0.bottom > 0 && r0.right > 0 && r0.top < vh && r0.left < vw);
  const apply = () => {
    if (handle.disposed) return;
    const modalOpen = !!fsState || (typeof document !== 'undefined' && !!document.querySelector('#modalRoot.lr-open'));
    const insideTopModal = !!(fsState && fsState.root.contains(handle.root)) || (!fsState && !!handle.root.closest('#modalRoot'));
    const shouldRender = inView && !(modalOpen && !insideTopModal);
    try { sceneObj.setPaused(!shouldRender); } catch (e) {}
  };
  pauserSet.add(apply);
  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(entries => {
      for (const en of entries) {
        if (handle.disposed) return;
        inView = en.isIntersecting && en.intersectionRatio > 0.01;
        apply();
      }
    }, { threshold: [0, 0.02] });
    io.observe(handle.root);
    const prevExtra = handle._extra;
    handle._extra = () => {
      try { io.disconnect(); } catch (e) {}
      pauserSet.delete(apply);
      try { sceneObj.setPaused(false); } catch (e) {}
      if (prevExtra) prevExtra();
    };
  } else {
    const prevExtra = handle._extra;
    handle._extra = () => { pauserSet.delete(apply); if (prevExtra) prevExtra(); };
  }
  apply();
}
function refreshPauses() { Array.from(pauserSet).forEach(fn => fn()); }

/* ---------------- 环境与包加载 ---------------- */
let _canWebGLCache = null;
function canWebGL() {
  if (window.__XJ_FORCE_2D_SIM) return false;
  if (_canWebGLCache !== null) return _canWebGLCache;
  try {
    if (typeof window.WebGLRenderingContext === 'undefined') { _canWebGLCache = false; return false; }
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    if (!gl) { _canWebGLCache = false; return false; }
    const ext = gl.getExtension && gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
    _canWebGLCache = true;
  } catch (e) { _canWebGLCache = false; }
  return _canWebGLCache;
}
function ensureBundle() {
  if (window.XJSims) return Promise.resolve(window.XJSims);
  if (bundlePromise) return bundlePromise;
  bundlePromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = BUNDLE_SRC;
    s.async = true;
    s.onload = () => { if (window.XJSims) resolve(window.XJSims); else reject(new Error('模拟场景包未正确初始化')); };
    s.onerror = () => { bundlePromise = null; reject(new Error('模拟场景包加载失败')); };
    document.head.appendChild(s);
  });
  return bundlePromise;
}

/* ---------------- 生命周期 ---------------- */
function startObserver() {
  if (observerStarted || typeof MutationObserver === 'undefined') return;
  observerStarted = true;
  let scheduled = false;
  const mo = new MutationObserver(() => {
    if (scheduled) return;
    scheduled = true;
    Promise.resolve().then(() => { scheduled = false; cleanupDetached(); });
  });
  mo.observe(document.documentElement || document.body, { childList: true, subtree: true });
}
function cleanupDetached() {
  Array.from(active).forEach(h => {
    if (!h.root || !document.documentElement.contains(h.root)) h.dispose();
  });
}
function makeHandle(root, kind, mode, disposer) {
  const h = {
    root, kind, mode, disposed: false,
    _extra: null,
    _partials: [],
    dispose() {
      if (h.disposed) return;
      h.disposed = true;
      try { disposer(); } catch (e) {}
      (h._partials || []).forEach(fn => { try { fn(); } catch (e) {} });
      h._partials = [];
      active.delete(h);
      if (h._extra) { try { h._extra(); } catch (e) {} }
      h.root.removeAttribute('data-sim-mounted');
      h.root.dataset.simState = 'disposed';
    }
  };
  active.add(h);
  root.dataset.simMounted = '1';
  root._simHandle = h;
  startObserver();
  return h;
}
function disposeScope(scope) {
  if (!scope) return;
  Array.from(active).forEach(h => { if (h.root && scope.contains(h.root)) h.dispose(); });
}
function disposeAll() {
  if (fsState) closeFullscreen();
  Array.from(active).forEach(h => h.dispose());
}
window.addEventListener('pagehide', disposeAll);

/* ---------------- 全屏弹层 ---------------- */
function isFullscreenOpen() { return !!fsState; }
function closeFullscreen() {
  if (!fsState) return;
  const st = fsState;
  fsState = null;
  window.removeEventListener('keydown', st.keyHandler, true);
  if (st.handle) st.handle.dispose();
  st.root.remove();
  refreshPauses();
  if (st.prevFocus && document.contains(st.prevFocus) && st.prevFocus.focus) st.prevFocus.focus();
}
function openFullscreen(opts) {
  if (fsState) closeFullscreen();
  const meta = KIND_META[opts.kind] || { name: opts.name || '推演盘' };
  const prevFocus = document.activeElement;
  const root = document.createElement('div');
  root.className = 'sim-fs-root';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', meta.name + ' 全屏推演');
  root.innerHTML = '<div class="sim-fs-box"><div class="sim-fs-head"><div><b>' + esc(meta.name) + '</b><span>全屏推演 · 数据与当前测算一致</span></div>' +
    '<button type="button" class="sim-btn" data-fs-close aria-label="关闭全屏">关闭 ✕</button></div>' +
    '<div class="sim-fs-body" data-fs-body></div></div>';
  document.body.appendChild(root);
  const keyHandler = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFullscreen(); return; }
    if (e.key === 'Tab') {
      const list = Array.from(root.querySelectorAll('button:not([disabled]), [tabindex="0"]')).filter(el => el.offsetParent !== null || !window.getComputedStyle || getComputedStyle(el).position !== 'fixed');
      if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };
  window.addEventListener('keydown', keyHandler, true);
  root.addEventListener('pointerdown', e => { if (e.target === root) closeFullscreen(); });
  root.querySelector('[data-fs-close]').onclick = closeFullscreen;
  fsState = { root, prevFocus, keyHandler, handle: null };
  const body = root.querySelector('[data-fs-body]');
  const slot = document.createElement('div');
  slot.className = 'sim-slot sim-slot-fs';
  body.appendChild(slot);
  const h = mountInto(slot, Object.assign({}, opts, { fs: true, compact: false, isFullscreen: true }));
  if (fsState) fsState.handle = h;
  refreshPauses();
  const cb = root.querySelector('[data-fs-close]');
  if (cb) cb.focus();
  return fsState;
}

/* ---------------- 通用卡片壳 ---------------- */
function shellHTML(kind, opts) {
  const meta = KIND_META[kind];
  const fsBtn = opts.fs ? '' : '<button type="button" class="sim-btn" data-sim-act="fs" title="全屏查看">⤢ 放大</button>';
  let tools = '';
  if (kind === 'liuren') {
    tools = '<button type="button" class="sim-btn" data-sim-act="resetView">重置视角</button>' +
      (opts.mode !== 'demo' && !opts.fs && !opts.compact ? '<button type="button" class="sim-btn" data-sim-act="demo">六步排盘演示</button>' : '') + fsBtn;
  } else if (kind === 'qimen') {
    tools = '<button type="button" class="sim-btn" data-sim-act="restoreQm">回到本局</button>' +
      '<button type="button" class="sim-btn" data-sim-act="resetView">重置视角</button>' + fsBtn;
  } else if (kind === 'liuyao') {
    if (opts.freshCast) {
      tools = '<button type="button" class="sim-btn primary" data-sim-act="tossOnce">摇一爻</button>' +
        '<button type="button" class="sim-btn" data-sim-act="autoToss">自动摇完</button>' +
        '<button type="button" class="sim-btn ghost" data-sim-act="resetCast">重摇</button>' + fsBtn;
    } else {
      tools = '<button type="button" class="sim-btn primary" data-sim-act="autoCast">重演本卦摇钱</button>' +
        '<button type="button" class="sim-btn" data-sim-act="manualCast">亲手摇一卦</button>' +
        '<button type="button" class="sim-btn" data-sim-act="resetCast">复位</button>' + fsBtn;
    }
  } else if (kind === 'dayan') {
    tools = fsBtn;
  }
  return '<div class="sim-card sim-kind-' + kind + (opts.compact ? ' is-compact' : '') + (opts.mode === 'demo' ? ' is-demo' : '') + '" data-sim-card="' + kind + '">' +
    '<div class="sim-bar"><div class="sim-bar-l"><span class="sim-dot"></span><b>' + esc(meta.name) + '</b><span class="sim-badge">' + esc(meta.badge) + '</span></div>' +
    '<div class="sim-tools">' + tools + '</div></div>' +
    '<div class="sim-stage-wrap"><div class="sim-stage" data-sim-stage></div><div class="sim-overlay-note" data-sim-overlay hidden></div></div>' +
    '<div class="sim-subbar" data-sim-subbar></div>' +
    '<div class="sim-detail" data-sim-detail hidden></div>' +
    '<div class="sim-note" data-sim-note></div>' +
    '</div>';
}

function mount(el, opts) {
  return mountInto(el, opts);
}
function mountInto(el, opts) {
  const kind = opts.kind;
  opts = Object.assign({}, opts);
  const mode = canWebGL() ? '3d' : '2d';
  let innerDispose = () => {};
  const handle = makeHandle(el, kind, mode, () => innerDispose());
  handle.api = {};
  el.dataset.simState = 'loading';
  // 先建外框，3D 与 2D 共用工具栏与详情区
  el.innerHTML = shellHTML(kind, opts);
  const card = el.querySelector('[data-sim-card]');
  card.dataset.mode = mode;

  // 全屏按钮与演示按钮统一委托在卡片上，随卡片移除自动失效
  card.addEventListener('click', e => {
    const btn = e.target.closest('[data-sim-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.simAct;
    if (act === 'fs') openFullscreen(opts);
    else if (act === 'demo' && typeof opts.onOpenDemo === 'function') opts.onOpenDemo();
  });

  const finish2d = () => {
    if (handle.disposed || !document.documentElement.contains(el)) return;
    el.dataset.simState = 'fallback';
    if (kind === 'liuren') innerDispose = mountLiuren2D(el, opts, handle) || innerDispose;
    else if (kind === 'qimen') innerDispose = mountQimen2D(el, opts, handle) || innerDispose;
    else if (kind === 'liuyao') innerDispose = mountLiuyao2D(el, opts, handle) || innerDispose;
    else if (kind === 'dayan') innerDispose = mountDayan2D(el, opts, handle) || innerDispose;
  };

  if (mode === '2d') {
    finish2d();
    return handle;
  }

  let started3D = false;
  const start3D = () => {
    if (started3D || handle.disposed || !document.documentElement.contains(el)) return;
    started3D = true;
    el.dataset.simState = 'loading';
    ensureBundle().then(S => {
      if (handle.disposed || !document.documentElement.contains(el)) return;
      handle._partials = [];
      try {
        el.dataset.simState = 'ready';
        if (kind === 'liuren') innerDispose = mountLiuren3D(el, S, opts, handle) || innerDispose;
        else if (kind === 'qimen') innerDispose = mountQimen3D(el, S, opts, handle) || innerDispose;
        else if (kind === 'liuyao') innerDispose = mountLiuyao3D(el, S, opts, handle) || innerDispose;
        else if (kind === 'dayan') innerDispose = mountDayan3D(el, S, opts, handle) || innerDispose;
        handle._partials = []; // 挂载成功，清理由 innerDispose 接管
      } catch (err) {
        (handle._partials || []).forEach(fn => { try { fn(); } catch (e) {} });
        handle._partials = [];
        if (handle._extra) { try { handle._extra(); } catch (e) {} handle._extra = null; }
        finish2d();
        const note = el.querySelector('[data-sim-note]');
        if (note) note.textContent = '三维场景初始化失败，已切换为二维等效盘（数据一致）：' + ((err && err.message) || err);
      }
    }).catch(err => {
      if (handle.disposed || !document.documentElement.contains(el)) return;
      finish2d();
      const note = el.querySelector('[data-sim-note]');
      if (note) note.textContent = '三维场景资源未能加载，已切换为二维等效盘（数据一致）。';
    });
  };

  // 首屏外/抽屉未露出的卡片先不建 WebGL 上下文（每个 3D 场景都要编译自己的 shader），
  // 进入视口附近（含 220px 预加载边距）时再实例化 3D；全屏与弹窗演示始终立即实例化。
  const rInit = el.getBoundingClientRect();
  const vhInit = window.innerHeight || document.documentElement.clientHeight || 800;
  const immediatelyVisible = opts.fs || opts.isFullscreen || opts.mode === 'demo' || opts.context === 'board' ||
    (rInit.width > 0 && rInit.height > 0 && rInit.bottom > 40 && rInit.top < vhInit - 40);
  if (immediatelyVisible || typeof IntersectionObserver === 'undefined') {
    start3D();
  } else {
    el.dataset.simState = 'deferred';
    const stageEl = el.querySelector('[data-sim-stage]');
    if (stageEl) stageEl.innerHTML = '<div class="sim-lazy-hint">三维推演场景已就绪 · 滚动到此处自动展开</div>';
    const noteEl = el.querySelector('[data-sim-note]');
    if (noteEl) noteEl.textContent = '为避免同时编译多套三维场景占用显卡资源，本盘将在滚动到附近时自动加载（数据已排定）。';
    const io = new IntersectionObserver(entries => {
      if (handle.disposed) return;
      if (entries.some(en => en.isIntersecting)) {
        io.disconnect();
        const st = el.querySelector('[data-sim-stage]');
        if (st) st.innerHTML = '';
        start3D();
      }
    }, { rootMargin: '220px 0px' });
    io.observe(el);
    handle._partials.push(() => { try { io.disconnect(); } catch (e) {} });
  }
  return handle;
}

/* ============================================================
   大六壬：三维 CosmicBoard + 二维 SVG 式盘
   ============================================================ */
function generalCharsOf(S, ke) {
  if (S && S.generalShortsFromTjByShen) return S.generalShortsFromTjByShen(ke.tjByShen || {});
  return ZHI.map((_, i) => TJ_SHORT_FALLBACK[(ke.tjByShen || {})[i]] || '·');
}

function demoHighlights(ke, step) {
  const yj = ke.yueJiang.idx, zs = ke.zhanShi.idx;
  const lsUp = (ke.lessons || []).map(l => l.up), lsDown = (ke.lessons || []).map(l => l.down);
  const chu = ke.sanChuan.chu.idx, zh = ke.sanChuan.zhong.idx, mo = ke.sanChuan.mo.idx;
  const chengIdx = ZHI.indexOf(ke.guiRen.chengShen);
  switch (step) {
    case 1: return { rot: 'base', earth: [zs], heaven: [], generals: [] };
    case 2: return { rot: 'align', earth: [zs], heaven: [yj], generals: [] };
    case 3: return { rot: 'align', earth: [ke.guiRen.idx], heaven: chengIdx >= 0 ? [chengIdx] : [], generals: chengIdx >= 0 ? [chengIdx] : [] };
    case 4: return { rot: 'align', earth: lsDown, heaven: lsUp, generals: lsUp };
    case 5: return { rot: 'align', earth: [chu, zh, mo], heaven: [chu, zh, mo], generals: [chu, zh, mo] };
    default: return { rot: 'align', earth: ke.kongWang || [], heaven: [chu, zh, mo], generals: [chu, zh, mo] };
  }
}

function mountLiuren3D(el, S, opts, handle) {
  const comp = opts.comp, ke = comp.ke;
  const stage = el.querySelector('[data-sim-stage]');
  const detail = el.querySelector('[data-sim-detail]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const note = el.querySelector('[data-sim-note]');
  const initChars = generalCharsOf(S, ke);
  const board = new S.CosmicBoard(stage, onPick, initChars);
  handle._partials.push(() => { try { board.dispose(); } catch (e) {} });
  board.setGeneralChars(initChars);
  board.setAlignment(ke.yueJiang.idx, ke.zhanShi.idx);
  board.setInsets({ top: 8, right: 8, bottom: 8, left: 8 });

  subbar.innerHTML = '<div class="sim-chip-row" role="group" aria-label="点选地支查看宫位">' +
    ZHI.map((z, i) => '<button type="button" class="sim-zhi-btn" data-lr-earth="' + i + '" title="查看地盘' + z + '宫">' + z + '</button>').join('') + '</div>';

  function showPick(pick) {
    const info = window.XJExplain.liurenBranchInfo(comp, pick.plate, pick.branch);
    detail.hidden = false;
    detail.innerHTML = info.html + '<button type="button" class="sim-link" data-sim-clear-hi>收起详情并清除高亮</button>';
    subbar.querySelectorAll('.sim-zhi-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.lrEarth) === info.earthBranch));
    board.setHighlights({ earth: info.earth, heaven: info.heaven, generals: info.generals });
  }
  function onPick(pick) {
    if (handle.disposed) return;
    if (opts.mode === 'demo' && typeof opts.onAdvanceStep === 'function') { opts.onAdvanceStep(); return; }
    showPick(pick);
  }
  const card = el.querySelector('[data-sim-card]');
  const onCardClick = e => {
    const zb = e.target.closest('[data-lr-earth]');
    if (zb) { onPick({ plate: 'earth', branch: Number(zb.dataset.lrEarth) }); return; }
    if (e.target.closest('[data-sim-clear-hi]')) {
      detail.hidden = true; detail.innerHTML = '';
      subbar.querySelectorAll('.sim-zhi-btn').forEach(b => b.classList.remove('active'));
      board.setHighlights(null);
      return;
    }
    const act = e.target.closest('[data-sim-act]');
    if (act && !act.disabled && act.dataset.simAct === 'resetView') {
      board.resetView();
      board.setAlignment(ke.yueJiang.idx, ke.zhanShi.idx);
    }
  };
  card.addEventListener('click', onCardClick);
  handle._partials.push(() => { try { card.removeEventListener('click', onCardClick); } catch (e) {} });

  if (opts.mode === 'demo') {
    note.textContent = '演示模式：点击圆盘任意位置或「下一步」推进；木色方盘为固定地盘，铜色圆盘为旋转天盘，外圈刻字为真实天将。';
    handle.applyDemoStep = step => {
      if (handle.disposed) return;
      const spec = demoHighlights(ke, step);
      if (spec.rot === 'base') board.setBaseRotation();
      else board.setAlignment(ke.yueJiang.idx, ke.zhanShi.idx);
      board.setHighlights({ earth: spec.earth, heaven: spec.heaven, generals: spec.generals });
      handle.lastDemoStep = step;
    };
    handle.applyDemoStep(opts.initialStep || 1);
    if (typeof opts.registerStepApplier === 'function') opts.registerStepApplier(handle.applyDemoStep);
  } else {
    note.textContent = '拖动旋转视角 · 滚轮缩放 · 点击盘中地支或下方地支按钮，可查看该宫天地盘、所乘天将与生克（只查看，不改变本课月将占时）。';
  }

  handle.api = { board };
  bindViewportPause(handle, board);
  return () => {
    try { board.dispose(); } catch (e) {}
    subbar.innerHTML = ''; detail.innerHTML = ''; detail.hidden = true;
  };
}

function mountLiuren2D(el, opts, handle) {
  const comp = opts.comp, ke = comp.ke;
  const stage = el.querySelector('[data-sim-stage]');
  const detail = el.querySelector('[data-sim-detail]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const note = el.querySelector('[data-sim-note]');
  const generalShorts = generalCharsOf(null, ke);
  const initStep = opts.mode === 'demo' ? (opts.initialStep || 1) : 6;
  stage.innerHTML = liurenSvgHTML(ke, generalShorts, initStep);
  subbar.innerHTML = '<div class="sim-chip-row" role="group" aria-label="点选地支查看宫位">' +
    ZHI.map((z, i) => '<button type="button" class="sim-zhi-btn" data-lr-earth="' + i + '">' + z + '</button>').join('') + '</div>';

  function showBranch(p) {
    const info = window.XJExplain.liurenBranchInfo(comp, 'earth', p);
    detail.hidden = false;
    detail.innerHTML = info.html + '<button type="button" class="sim-link" data-sim-clear-hi>收起详情</button>';
    stage.querySelectorAll('[data-lr-branch]').forEach(g => g.classList.toggle('is-picked', Number(g.dataset.lrBranch) === p));
    subbar.querySelectorAll('.sim-zhi-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.lrEarth) === p));
  }
  const card = el.querySelector('[data-sim-card]');
  const onClick = e => {
    if (e.target.closest('.sim-tools')) return;
    if (opts.mode === 'demo') {
      const chip = e.target.closest('[data-lr-earth]');
      if (chip) { showBranch(Number(chip.dataset.lrEarth)); return; }
      if (e.target.closest('[data-sim-clear-hi]')) { detail.hidden = true; return; }
      if (e.target.closest('.sim-fallback-liuren') && typeof opts.onAdvanceStep === 'function') opts.onAdvanceStep();
      return;
    }
    const zb = e.target.closest('[data-lr-earth]');
    if (zb) { showBranch(Number(zb.dataset.lrEarth)); return; }
    const gb = e.target.closest('[data-lr-branch]');
    if (gb) { showBranch(Number(gb.dataset.lrBranch)); return; }
    if (e.target.closest('[data-sim-clear-hi]')) {
      detail.hidden = true; detail.innerHTML = '';
      stage.querySelectorAll('.is-picked').forEach(x => x.classList.remove('is-picked'));
      subbar.querySelectorAll('.sim-zhi-btn').forEach(b => b.classList.remove('active'));
    }
  };
  card.addEventListener('click', onClick);

  note.textContent = opts.mode === 'demo' ? '点击式盘任意位置可推进演示步骤。' : '当前展示二维等效式盘（浏览器未启用三维 WebGL）：月将、占时、天盘偏移、十二天将与三传均与真实课盘一致，点击地支可查详情。';
  handle.applyDemoStep = step => {
    stage.querySelectorAll('.sp-layer').forEach(g => g.classList.toggle('is-visible', Number(g.dataset.layer) <= step));
    const deg = step >= 2 ? -(((ke.offset % 12) + 12) % 12) * 30 : 0;
    stage.querySelectorAll('.sp-heaven-rot').forEach(g => g.setAttribute('transform', 'rotate(' + deg + ' 180 180)'));
    const svg = stage.querySelector('svg');
    if (svg) svg.classList.toggle('is-spun', step >= 2);
    handle.lastDemoStep = step;
  };
  if (typeof opts.registerStepApplier === 'function') opts.registerStepApplier(handle.applyDemoStep);
  handle.applyDemoStep(initStep);

  return () => { card.removeEventListener('click', onClick); };
}

let _svgSeq = 0;
function liurenSvgHTML(ke, generalShorts, visibleStep) {
  const C = 180;
  const off = ((ke.offset % 12) + 12) % 12;
  const rotDeg = -off * 30;
  const pos = (i, r) => { const a = (i - 6) * Math.PI / 6; return [+(C + r * Math.sin(a)).toFixed(1), +(C - r * Math.cos(a)).toFixed(1)]; };
  const layer = n => ' class="sp-layer' + (n <= visibleStep ? ' is-visible' : '') + '" data-layer="' + n + '"';
  let l1 = '<rect x="22" y="22" width="316" height="316" rx="22" fill="#e9dcc4" stroke="#b99c68" stroke-width="2.5"/>' +
    '<rect x="34" y="34" width="292" height="292" rx="16" fill="none" stroke="#c8ad79" stroke-width="1.2"/>';
  for (let i = 0; i < 12; i++) {
    const [x, y] = pos(i, 150);
    const isZs = i === ke.zhanShi.idx;
    l1 += '<g data-lr-branch="' + i + '" class="sp-e' + (isZs ? ' is-zs' : '') + '" style="cursor:pointer">' +
      '<circle cx="' + x + '" cy="' + y + '" r="15" fill="' + (isZs ? '#f3d9c8' : '#f8f2e6') + '" stroke="' + (isZs ? '#a64832' : '#b99c68') + '"/>' +
      '<text x="' + x + '" y="' + (y + 5) + '" text-anchor="middle" font-size="14" fill="#18232f" font-weight="600">' + ZHI[i] + '</text></g>';
  }
  let l2 = '<g class="sp-heaven-rot" transform="rotate(' + rotDeg + ' 180 180)">' +
    '<circle cx="180" cy="180" r="122" fill="#1d2d3d" stroke="#c49a52" stroke-width="3"/>' +
    '<circle cx="180" cy="180" r="105" fill="none" stroke="#8b7447" stroke-width="1"/>' +
    '<circle cx="180" cy="180" r="72" fill="#253a4f" stroke="#c49a52" stroke-width="1.5"/></g>';
  let l3 = '<g class="sp-heaven-rot" transform="rotate(' + rotDeg + ' 180 180)">';
  for (let i = 0; i < 12; i++) {
    const [x, y] = pos(i, 88);
    l3 += '<g data-lr-hbranch="' + i + '"><circle cx="' + x + '" cy="' + y + '" r="12.5" fill="#2d435b" stroke="#9e8350" stroke-width=".8"/>' +
      '<text x="' + x + '" y="' + (y + 4.5) + '" text-anchor="middle" font-size="13" fill="#f2e3c4">' + ZHI[i] + '</text></g>';
    const [gx, gy] = pos(i, 113);
    l3 += '<text x="' + gx + '" y="' + (gy + 4) + '" text-anchor="middle" font-size="10.5" fill="#f3c969">' + generalShorts[i] + '</text>';
  }
  l3 += '</g>';

  let l4 = '';
  const cPos = [[88, 88], [272, 88], [88, 272], [272, 272]];
  (ke.lessons || []).forEach((l, i) => {
    const [x, y] = cPos[i];
    l4 += '<g class="sp-lesson"><rect x="' + (x - 21) + '" y="' + (y - 16) + '" width="42" height="32" rx="6" fill="#fbf7ee" stroke="#a64832" stroke-width="1"/>' +
      '<text x="' + x + '" y="' + (y + 5) + '" text-anchor="middle" font-size="13" fill="#a64832" font-weight="700">' + ZHI[l.up] + '</text></g>';
  });

  let l5 = '';
  const chs = [ke.sanChuan.chu.idx, ke.sanChuan.zhong.idx, ke.sanChuan.mo.idx];
  chs.forEach((ci, k) => {
    const [x, y] = pos(ci, 48 + k * 11);
    l5 += '<circle cx="' + x + '" cy="' + y + '" r="8" fill="#d99b32" stroke="#fff4d6" stroke-width="1.5"/>' +
      '<text x="' + x + '" y="' + (y + 3.5) + '" text-anchor="middle" font-size="9" fill="#1d2d3d" font-weight="700">' + (k + 1) + '</text>';
  });

  let l6 = '';
  (ke.kongWang || []).forEach(ki => {
    const [x, y] = pos(ki, 150);
    l6 += '<circle cx="' + x + '" cy="' + y + '" r="18" fill="none" stroke="#a64832" stroke-dasharray="3 3" stroke-width="1.8"/>';
  });
  l6 += '<text x="180" y="173" text-anchor="middle" font-size="11" fill="#f3d69b">月将 ' + ZHI[ke.yueJiang.idx] + '</text>' +
    '<text x="180" y="191" text-anchor="middle" font-size="11" fill="#f3d69b">占时 ' + ZHI[ke.zhanShi.idx] + '</text>';

  return '<svg class="sim-fallback-liuren shipan" viewBox="0 0 360 360" role="img" aria-label="大六壬天地式盘（二维等效）">' +
    '<g' + layer(1) + '>' + l1 + '</g>' +
    '<g' + layer(2) + '>' + l2 + '</g>' +
    '<g' + layer(3) + '>' + l3 + '</g>' +
    '<g' + layer(4) + '>' + l4 + '</g>' +
    '<g' + layer(5) + '>' + l5 + '</g>' +
    '<g' + layer(6) + '>' + l6 + '</g>' +
    '</svg>';
}

/* ============================================================
   奇门遁甲：三维四层转盘 QimenScene + 二维洛书九宫
   ============================================================ */
const QM_LUOSHU_ORDER = [4, 9, 2, 3, 5, 7, 8, 1, 6];
const QM_RING_NAME = { spirit: '神盘八神', human: '人盘八门', stem: '奇仪天干', heaven: '天盘九星' };

function qimenDefaultNum(comp) {
  const r = (comp && comp.result) || {};
  if (r.targetPal && r.targetPal.num) return Number(r.targetPal.num);
  if (r.targetName === '值符') {
    const zf = (r.palaces || []).find(p => p.god === '值符');
    if (zf) return Number(zf.num);
  }
  return 9;
}

function mountQimen3D(el, S, opts, handle) {
  let comp = opts.comp;
  const stage = el.querySelector('[data-sim-stage]');
  const detail = el.querySelector('[data-sim-detail]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const note = el.querySelector('[data-sim-note]');
  const overlay = el.querySelector('[data-sim-overlay]');

  const info = (comp.result && comp.result.info) || {};
  const palaces = (comp.result && comp.result.palaces) || [];
  const parsed = S.parseQimenJu(info);
  const derived = S.offsetsFromEnginePalaces(palaces, parsed.dun);
  const realOffsets = derived.offsets;
  let curOffsets = Object.assign({}, realOffsets);
  let manual = false;
  let selectedNum = qimenDefaultNum(comp);

  const scene = new S.QimenScene(stage, {
    onRotate(ring, position) {
      if (handle.disposed || !ring || curOffsets[ring] == null) return;
      const prev = curOffsets[ring];
      const delta = position - prev;
      curOffsets[ring] = position;
      if ((ring === 'heaven' || ring === 'stem') && scene.linked) {
        const other = ring === 'heaven' ? 'stem' : 'heaven';
        curOffsets[other] = (curOffsets[other] + delta);
      }
      manual = true;
      overlay.hidden = false;
      overlay.innerHTML = '已拨动「' + esc(QM_RING_NAME[ring] || ring) + '」· 当前为手动自由推演盘，非本局原盘 ' +
        '<button type="button" class="sim-btn sm" data-sim-act="restoreQm">恢复本局原盘</button>';
      showPalace(selectedNum);
    },
    onSelect(palaceIdx) {
      if (handle.disposed) return;
      const num = palaceIdx == null ? 5 : PALACE_QM[palaceIdx].num;
      showPalace(num);
    }
  }, { dun: parsed.dun, ju: parsed.ju, offsets: realOffsets });
  handle._partials.push(() => { try { scene.dispose(); } catch (e) {} });
  scene.setInsets(opts.compact ? 0 : 6, opts.compact ? 0 : 6, opts.compact ? 0 : 6);

  function renderChips() {
    subbar.innerHTML = '<div class="qm-chip-wrap"><span class="sim-sub-label">洛书九宫速查</span><div class="qm-chip-grid">' +
      QM_LUOSHU_ORDER.map(num => {
        const p = palaces.find(x => Number(x.num) === num) || {};
        const tag = num === 5 ? '中宫' : (p.gate || (num + '宫'));
        return '<button type="button" class="qm-chip' + (num === selectedNum ? ' active' : '') + '" data-pal-num="' + num + '">' +
          '<b>' + num + '</b><span>' + esc(tag) + '</span></button>';
      }).join('') + '</div></div>';
  }

  function showPalace(num) {
    selectedNum = Number(num);
    const inf = window.XJExplain.qimenPalaceInfo(comp, selectedNum);
    scene.select(inf.slotIndex);
    detail.hidden = false;
    let extra = '';
    if (manual && selectedNum !== 5 && inf.slotIndex != null) {
      const rp = S.readPalace(inf.slotIndex, curOffsets, parsed.dun, parsed.ju);
      extra = '<div class="sim-manual-box"><b>手动转盘后的这一宫（按当前圆环位置读出）</b>' +
        '星 ' + esc(rp.star.full) + ' · 门 ' + esc(rp.door.full) + ' · 神 ' + esc(rp.spirit.full) + ' · 天盘干 ' + esc(rp.heavenStem) + ' / 地盘干 ' + esc(rp.earthStem) + '</div>';
    }
    detail.innerHTML = '<div class="sim-detail-topline">' + (manual ? '<span class="sim-warn-pill">手动推演中</span>' : '<span class="sim-ok-pill">本局原盘</span>') +
      '<button type="button" class="sim-link" data-sim-fold-detail>收起</button></div>' + inf.html + extra;
    subbar.querySelectorAll('.qm-chip').forEach(b => b.classList.toggle('active', Number(b.dataset.palNum) === selectedNum));
  }

  const card = el.querySelector('[data-sim-card]');
  const onClick = e => {
    const chip = e.target.closest('[data-pal-num]');
    if (chip) { showPalace(Number(chip.dataset.palNum)); return; }
    const act = e.target.closest('[data-sim-act]');
    if (act && !act.disabled) {
      if (act.dataset.simAct === 'restoreQm') {
        manual = false;
        curOffsets = Object.assign({}, realOffsets);
        scene.setOffsets(realOffsets);
        overlay.hidden = true;
        showPalace(qimenDefaultNum(comp));
      } else if (act.dataset.simAct === 'resetView') scene.resetView();
    }
    if (e.target.closest('[data-sim-fold-detail]')) { detail.hidden = true; scene.select(null); }
  };
  card.addEventListener('click', onClick);
  handle._partials.push(() => { try { card.removeEventListener('click', onClick); } catch (e) {} });

  renderChips();
  showPalace(selectedNum);
  note.textContent = juText(info, parsed) + '由内向外四圈为：神盘八神、人盘八门、奇仪天干、天盘九星。点圆环外空白宫位或下方九宫格可看详情；点圆环本身可拨动该环（联动天盘星与奇仪干），点「回到本局」恢复真实排盘。';

  handle.api = { scene };
  bindViewportPause(handle, scene);
  return () => {
    try { scene.dispose(); } catch (e) {}
    subbar.innerHTML = ''; detail.innerHTML = ''; detail.hidden = true;
  };
}

function juText(info, parsed) {
  return '当前局：' + (info.ju || (parsed.dun + '遁' + parsed.ju + '局')) + ' · ' + String(info.jieqi || '').replace(/^节气：?/, '') + '。';
}

function mountQimen2D(el, opts, handle) {
  const comp = opts.comp;
  const stage = el.querySelector('[data-sim-stage]');
  const detail = el.querySelector('[data-sim-detail]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const note = el.querySelector('[data-sim-note]');
  const r = comp.result || {}, palaces = r.palaces || [], info = r.info || {};
  const kong = String(info.kong || '').replace(/\s+/g, '');
  const KONG_ZHI = { 1: ['子'], 2: ['未', '申'], 3: ['卯'], 4: ['辰', '巳'], 5: [], 6: ['戌', '亥'], 7: ['酉'], 8: ['丑', '寅'], 9: ['午'] };
  let selected = qimenDefaultNum(comp);

  function draw() {
    stage.innerHTML = '<div class="qm9-grid">' + [4, 9, 2, 3, 5, 7, 8, 1, 6].map(num => {
      const p = palaces.find(x => Number(x.num) === num) || {};
      const isKong = KONG_ZHI[num].some(z => kong.includes(z));
      const cls = ['qm9-cell'];
      if (num === selected) cls.push('is-selected');
      if (r.targetPal && Number(r.targetPal.num) === num) cls.push('is-target');
      if (num === 5) cls.push('is-center');
      return '<button type="button" class="' + cls.join(' ') + '" data-pal-num="' + num + '">' +
        '<span class="qm9-top"><i>' + num + '</i><em>' + esc(p.god || '中宫') + '</em></span>' +
        (num !== 5 ? '<span class="qm9-star">' + esc(p.star || '') + '</span><span class="qm9-stem">' + esc(String(p.tianpan || '').replace(/\s+/g, '/')) + '/' + esc(String(p.base || '').replace(/\s+/g, '/')) + '</span><b class="qm9-gate">' + esc(p.gate || '') + '</b>' : '<span class="qm9-stem">寄坤二宫</span>') +
        (isKong ? '<span class="qm9-kong">空</span>' : '') + '</button>';
    }).join('') + '</div>';
  }
  function show(num) {
    selected = Number(num);
    draw();
    const inf = window.XJExplain.qimenPalaceInfo(comp, selected);
    detail.hidden = false;
    detail.innerHTML = inf.html;
  }
  const card = el.querySelector('[data-sim-card]');
  const onClick = e => {
    const b = e.target.closest('[data-pal-num]');
    if (b) show(Number(b.dataset.palNum));
  };
  card.addEventListener('click', onClick);
  draw();
  show(selected);
  note.textContent = '当前展示洛书九宫二维盘（未启用三维 WebGL）：神、星、门、天地盘干与本局引擎完全一致；用神宫以朱砂框标出，「空」为旬空宫，点任意宫格看详细解释。';
  handle.api = {};
  return () => { card.removeEventListener('click', onClick); };
}

/* ============================================================
   六爻：三维龟甲铜钱 CoinEngine + 二维铜钱结果条
   ============================================================ */
const PHASE_CN = { idle: '待摇', gather: '纳钱入甲', shaking: '摇卦中', pouring: '铜钱落盘', reading: '读爻成象', complete: '六爻已成' };
const VAL_NAME = { 6: '老阴 6', 7: '少阳 7', 8: '少阴 8', 9: '老阳 9' };
function coinDescOf(v) {
  const back = v - 6;
  if (v === 6) return '三字 · 老阴';
  if (v === 9) return '三背 · 老阳';
  if (v === 7) return '一背两字 · 少阳';
  return '两背一字 · 少阴';
}
function yaoBarHTML(yang, dong) {
  return '<span class="ly-mini-bar' + (yang ? ' yang' : ' yin') + (dong ? ' dong' : '') + '">' + (yang ? '<i></i>' : '<i></i><i></i>') + '</span>';
}
function resultStripHTML(r) {
  const yaos = (r && r.yaos) || [];
  const ben = r ? r.benGua : '', bian = r ? r.bianGua : '';
  return '<div class="ly-strip-head"><span>本次卦象：<b>' + esc(ben) + '</b>' + (bian && bian !== ben ? ' → <b>' + esc(bian) + '</b>' : '') + '</span><span class="sim-muted">按摇卦顺序：初爻 → 上爻</span></div>' +
    '<div class="ly-strip-grid">' + yaos.map((y, i) =>
      '<div class="ly-strip-item' + (y.dong ? ' is-dong' : '') + '"><span class="ly-idx">' + ['初', '二', '三', '四', '五', '上'][i] + '</span>' +
      yaoBarHTML(y.yang, y.dong) + '<b>' + esc(VAL_NAME[y.val] || y.val) + '</b><small>' + esc(coinDescOf(y.val)) + '</small></div>'
    ).join('') + '</div>';
}

function freshLyProgressHTML(lines) {
  const got = lines || [];
  return '<div class="ly-strip-head"><span>摇卦进行中：<b>已成 ' + got.length + ' / 6 爻</b></span><span class="sim-muted">初爻 → 上爻</span></div>' +
    '<div class="ly-strip-grid">' + [0, 1, 2, 3, 4, 5].map(i => {
      const v = got[i];
      return v ? '<div class="ly-strip-item' + (v === 6 || v === 9 ? ' is-dong' : '') + '"><span class="ly-idx">' + ['初', '二', '三', '四', '五', '上'][i] + '</span>' +
        yaoBarHTML(v === 7 || v === 9, v === 6 || v === 9) + '<b>' + esc(VAL_NAME[v]) + '</b><small>' + esc(coinDescOf(v)) + '</small></div>'
        : '<div class="ly-strip-item is-pending"><span class="ly-idx">' + ['初', '二', '三', '四', '五', '上'][i] + '</span><i class="ly-pending-bar"></i><small>待摇</small></div>';
    }).join('') + '</div>';
}
function tossOneNow(engine, setTimer, isHeld, setHeld) {
  if (!engine) return;
  const s = engine.getSnapshot();
  if (s.phase !== 'idle' || s.lines.length >= 6 || isHeld()) return;
  setHeld(true);
  try { engine.press(); } catch (e) {}
  const t = setTimeout(() => { try { engine.release(); } catch (err) {} setHeld(false); }, 120);
  setTimer(t);
}

function mountLiuyao3D(el, S, opts, handle) {
  let comp = opts.comp;
  const origComp = comp;
  const fresh = !!opts.freshCast;
  let vals = (comp.result.yaos || []).map(y => Number(y.val));
  const stage = el.querySelector('[data-sim-stage]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const detail = el.querySelector('[data-sim-detail]');
  const note = el.querySelector('[data-sim-note]');
  const overlay = el.querySelector('[data-sim-overlay]');

  let runMode = fresh ? 'manual' : 'rest'; // rest | auto | manual | autoRest
  let autoTimer = null, releaseTimer = null, manualDone = false, pressPending = false, lastReported = 0;

  function renderSubbar() {
    const s = engine.getSnapshot();
    const doneCount = s.lines.length;
    if (fresh) {
      const strip = doneCount >= 6 ? resultStripHTML(comp.result) : freshLyProgressHTML(s.lines.map(l => Number(l.value)));
      subbar.innerHTML = '<div class="ly-result-box" data-ly-result>' + strip + '</div>' +
        '<div class="ly-live-row"><span data-ly-progress>已摇 ' + doneCount + ' / 6 爻 · ' + (doneCount >= 6 ? '已成卦' : (PHASE_CN[s.phase] || s.phase)) + '</span>' +
        '<span class="sim-muted">也可直接点击盘中龟甲摇卦</span></div>';
      return;
    }
    const extra = runMode === 'manual'
      ? '<button type="button" class="sim-btn primary sm" data-sim-act="tossOnce">摇下一爻（点龟甲亦可）</button>'
      : '';
    const restore = comp !== origComp ? '<button type="button" class="sim-link" data-sim-act="restoreOrig">恢复起初测算卦</button>' : '';
    subbar.innerHTML = '<div class="ly-result-box" data-ly-result>' + resultStripHTML(comp.result) + '</div>' +
      '<div class="ly-live-row"><span data-ly-progress>已完成 0 / 6 爻 · 待摇</span>' + extra + restore + '</div>';
  }

  const engine = new S.CoinEngine(stage, s => {
    if (handle.disposed) return;
    const pg = subbar.querySelector('[data-ly-progress]');
    if (pg) {
      let txt = PHASE_CN[s.phase] || s.phase;
      pg.textContent = (fresh ? '已摇 ' : '3D 铜钱进度：') + s.lines.length + ' / 6 爻 · ' + txt + (s.lines.length ? '（最近一爻 ' + (VAL_NAME[s.lines[s.lines.length - 1].value] || '') + '）' : '');
    }
    detail.hidden = false;
    if (!s.lines.length) {
      detail.innerHTML = fresh
        ? '<div class="sim-detail-k">准备摇卦</div><p class="sim-live-p">点上方「摇一爻」抛出三枚铜钱，也可直接点击 3D 龟甲。每摇一次多一爻，满六爻自动成卦解读。</p>'
        : '<div class="sim-detail-k">本卦六爻与下方解释一致</div><p class="sim-live-p">上方 3D 盘静置展示摇卦现场；点「重演本卦摇钱」可看这六爻如何一爻爻摇出来，点「亲手摇一卦」可用真实随机铜钱起一卦新卦。</p>';
    } else {
      detail.innerHTML = '<div class="sim-detail-k">3D 已摇出 ' + s.lines.length + ' 爻（自下而上）</div><div class="ly-live-lines">' +
        s.lines.map((l, i) => '<div class="ly-live-cell"><small>' + ['初', '二', '三', '四', '五', '上'][i] + '</small>' +
          yaoBarHTML(l.value === 7 || l.value === 9, l.value === 6 || l.value === 9) + '<b>' + esc(VAL_NAME[l.value]) + '</b><span>' + esc(coinDescOf(l.value)) + '</span></div>').join('') + '</div>';
    }
    if (fresh && s.lines.length !== lastReported) {
      lastReported = s.lines.length;
      const gotVals = s.lines.map(l => Number(l.value));
      if (s.lines.length < 6) {
        renderSubbar();
        if (typeof opts.onProgress === 'function') opts.onProgress(gotVals);
      }
    }
    if (fresh && s.lines.length === 6 && !manualDone) {
      manualDone = true;
      if (runMode !== 'autoRest') clearTimers();
      runMode = 'rest';
      applyNewVals(s.lines.map(l => Number(l.value)), 'fresh');
      return;
    }
    if (runMode === 'manual' && s.phase === 'complete' && !manualDone && s.lines.length === 6) {
      manualDone = true;
      const newVals = s.lines.map(l => Number(l.value));
      applyNewVals(newVals, 'manual');
    }
  });
  handle._partials.push(() => { try { clearTimers(); } catch (e) {} try { engine.dispose(); } catch (e) {} });
  engine.sound.muted = true;
  if (fresh) { engine.setPrescribed(null); engine.reset(); runMode = 'manual'; }
  else engine.setPrescribed(vals);
  renderSubbar();

  function clearTimers() {
    clearTimeout(autoTimer); autoTimer = null;
    clearTimeout(releaseTimer); releaseTimer = null;
    pressPending = false;
  }
  function autoTossTick() {
    if (handle.disposed || runMode !== 'autoRest') return;
    const s = engine.getSnapshot();
    if (s.lines.length >= 6) { runMode = 'rest'; clearTimers(); return; }
    if (s.phase === 'idle' && !pressPending) {
      pressPending = true;
      try { engine.press(); } catch (e) {}
      releaseTimer = setTimeout(() => { try { engine.release(); } catch (err) {} pressPending = false; }, 120);
    }
    autoTimer = setTimeout(autoTossTick, 180);
  }
  function applyNewVals(newVals, source) {
    if (typeof opts.recomputeFromVals !== 'function') return;
    try {
      const nc = opts.recomputeFromVals(newVals, { source: 'liuyao-' + source });
      if (nc) {
        comp = nc;
        vals = newVals;
        if (typeof opts.onRecompute === 'function') opts.onRecompute(nc, { source: 'liuyao-' + source, values: newVals.slice() });
        if (fresh) {
          overlay.hidden = true;
        } else {
          overlay.hidden = false;
          overlay.innerHTML = '已按新摇出的六爻（' + newVals.join('·') + '）更新下方解释：本卦 ' + esc(nc.result.benGua) + ' → ' + esc(nc.result.bianGua || nc.result.benGua) +
            ' <button type="button" class="sim-btn sm" data-sim-act="restoreOrig">恢复起初卦</button>';
        }
      }
    } catch (e) {}
    renderSubbar();
  }
  function autoTick() {
    if (handle.disposed || runMode !== 'auto') return;
    const s = engine.getSnapshot();
    if (s.phase === 'complete' || s.lines.length >= 6) {
      runMode = 'rest';
      clearTimers();
      const got = s.lines.map(l => Number(l.value));
      const same = got.length === vals.length && got.every((v, i) => v === vals[i]);
      overlay.hidden = false;
      overlay.innerHTML = (same ? '✓ 摇卦完成，六爻与本卦结果完全吻合：' : '摇卦结束：') +
        esc(comp.result.benGua) + (comp.result.bianGua && comp.result.bianGua !== comp.result.benGua ? ' → ' + esc(comp.result.bianGua) : '') +
        '（点击下方任一爻位或上方「亲手摇一卦」可继续互动）';
      renderSubbar();
      return;
    }
    if (s.phase === 'idle' && !pressPending) {
      pressPending = true;
      engine.press();
      releaseTimer = setTimeout(() => { try { engine.release(); } catch (e) {} pressPending = false; }, 1000);
    }
    autoTimer = setTimeout(autoTick, 200);
  }

  const card = el.querySelector('[data-sim-card]');
  const onClick = e => {
    const act = e.target.closest('[data-sim-act]');
    if (!act || act.disabled) return;
    const a = act.dataset.simAct;
    if (a === 'autoCast') {
      clearTimers();
      engine.reset();
      engine.setPrescribed(vals);
      runMode = 'auto';
      overlay.hidden = false;
      overlay.textContent = '正在按本卦六爻（' + vals.join('·') + '）逐爻摇钱复现，约需三十秒，可随时点「亲手摇一卦」或「复位」中断…';
      renderSubbar();
      autoTimer = setTimeout(autoTick, 120);
    } else if (a === 'manualCast') {
      clearTimers();
      engine.reset();
      engine.setPrescribed(null);
      manualDone = false;
      runMode = 'manual';
      overlay.hidden = false;
      overlay.textContent = '亲手摇卦：点击 3D 龟甲（按住或点一下均可）或下方「摇下一爻」按钮，共摇满 6 次。每次三枚铜钱按真实随机落面，摇满后自动重排下方解释。';
      renderSubbar();
    } else if (a === 'tossOnce') {
      if (fresh) {
        if (engine.getSnapshot().phase !== 'idle' || engine.getSnapshot().lines.length >= 6) return;
        tossOneNow(engine, t => { releaseTimer = t; }, () => pressPending, v => { pressPending = v; });
        renderSubbar();
      } else if (engine.getSnapshot().phase === 'idle') {
        pressPending = true;
        engine.press();
        releaseTimer = setTimeout(() => { try { engine.release(); } catch (err) {} pressPending = false; }, 1000);
      }
    } else if (a === 'autoToss' && fresh) {
      if (engine.getSnapshot().lines.length >= 6) return;
      clearTimers();
      engine.setPrescribed(null);
      runMode = 'autoRest';
      overlay.hidden = true;
      autoTossTick();
    } else if (a === 'resetCast') {
      clearTimers();
      manualDone = false;
      if (fresh) {
        runMode = 'manual';
        lastReported = 0;
        engine.setPrescribed(null);
        engine.reset();
        if (typeof opts.onProgress === 'function') opts.onProgress([]);
      } else {
        runMode = 'rest';
        engine.setPrescribed(vals);
        engine.reset();
      }
      overlay.hidden = true;
      renderSubbar();
    } else if (a === 'restoreOrig') {
      clearTimers();
      runMode = 'rest';
      manualDone = false;
      comp = origComp;
      vals = (origComp.result.yaos || []).map(y => Number(y.val));
      engine.setPrescribed(vals);
      engine.reset();
      overlay.hidden = true;
      if (typeof opts.onRecompute === 'function') opts.onRecompute(origComp, { source: 'restore-original' });
      renderSubbar();
    }
  };
  card.addEventListener('click', onClick);
  handle._partials.push(() => { try { card.removeEventListener('click', onClick); } catch (e) {} });
  note.textContent = fresh
    ? '三枚铜钱按真实概率落面（3背9老阳、3字6老阴、1背7少阳、2背8少阴）。点「摇一爻」逐爻摇出六爻，成卦后下方自动更新白话解读。'
    : '龟甲三枚乾隆通宝：3背为老阳9（动）、3字为老阴6（动）、1背2字少阳7、2背1字少阴8。3D 落钱面数与下方排盘纳甲严格一致。';

  handle.api = { engine };
  bindViewportPause(handle, engine);
  return () => {
    clearTimers();
    try { engine.dispose(); } catch (e) {}
    subbar.innerHTML = ''; detail.innerHTML = '';
  };
}

function randomCoinVal() {
  if (window.XJExplain && window.XJExplain.coinCastSix) return window.XJExplain.coinCastSix()[0];
  let back = 0; for (let c = 0; c < 3; c++) if (Math.random() < 0.5) back++;
  return 6 + back;
}
function mountLiuyao2D(el, opts, handle) {
  let comp = opts.comp;
  const origComp = comp;
  const fresh = !!opts.freshCast;
  const stage = el.querySelector('[data-sim-stage]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const note = el.querySelector('[data-sim-note]');
  let showVals = fresh ? [] : (comp.result.yaos || []).map(y => Number(y.val));
  let timer = null;

  function draw() {
    const names = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
    const doneFresh = !fresh || showVals.length >= 6;
    const headTxt = fresh && !doneFresh ? ('摇卦中 · 已成 ' + showVals.length + ' / 6 爻') : esc(comp.result.benGua) + (comp.result.bianGua ? ' → ' + esc(comp.result.bianGua) : '');
    stage.innerHTML = '<div class="ly2d-board"><div class="ly2d-ben">' + headTxt + '</div>' +
      names.map((nm, i) => {
        const v = showVals[i];
        if (!v) {
          return '<div class="ly2d-row is-dim" data-ly-row="' + i + '"><span class="ly2d-lab">' + nm + '</span>' +
            '<span class="ly2d-coins"><span class="ly-pending-bar"></span></span><b>待摇</b><small>点「摇一爻」</small></div>';
        }
        const back = v - 6;
        const coins = [0, 1, 2].map(c => '<span class="ly2d-coin ' + (c < back ? 'bei' : 'zi') + '">' + (c < back ? '背' : '字') + '</span>').join('');
        const dong = v === 6 || v === 9;
        return '<div class="ly2d-row' + (dong ? ' is-dong' : '') + '" data-ly-row="' + i + '"><span class="ly2d-lab">' + nm + '</span>' +
          '<span class="ly2d-coins">' + coins + '</span>' + yaoBarHTML(v === 7 || v === 9, dong) +
          '<b>' + VAL_NAME[v] + '</b><small>' + coinDescOf(v) + '</small></div>';
      }).join('') + '</div>';
    subbar.innerHTML = '<div class="ly-live-row"><span data-ly-progress>' +
      (fresh ? (doneFresh ? '六爻已成 · 下方解释已同步' : '已摇 ' + showVals.length + ' / 6 爻（2D 等效视图）') : '共 6 爻已排定（2D 等效视图）') + '</span>' +
      (!fresh && comp !== origComp ? '<button type="button" class="sim-link" data-sim-act="restoreOrig">恢复起初测算卦</button>' : '') + '</div>';
  }

  function applyVals(vals, label) {
    showVals = vals.slice();
    if (typeof opts.recomputeFromVals === 'function') {
      const nc = opts.recomputeFromVals(showVals, { source: 'liuyao-2d' });
      if (nc) {
        comp = nc;
        if (typeof opts.onRecompute === 'function') opts.onRecompute(nc, { source: 'liuyao-2d', values: showVals.slice() });
      }
    }
    draw();
    note.textContent = label + '：已按新六爻（' + showVals.join('·') + '）同步更新下方解释。';
  }
  function tossOne2D() {
    if (showVals.length >= 6) return;
    const next = showVals.concat([randomCoinVal()]);
    if (next.length === 6) applyVals(next, '六爻摇成');
    else {
      showVals = next;
      draw();
      if (typeof opts.onProgress === 'function') opts.onProgress(showVals.slice());
    }
  }

  const card = el.querySelector('[data-sim-card]');
  const onClick = e => {
    const act = e.target.closest('[data-sim-act]');
    if (!act || act.disabled) return;
    const a = act.dataset.simAct;
    if (a === 'tossOnce' && fresh) {
      clearInterval(timer);
      tossOne2D();
    } else if (a === 'autoToss' && fresh) {
      clearInterval(timer);
      while (showVals.length < 6) showVals = showVals.concat([randomCoinVal()]);
      applyVals(showVals, '自动摇卦成卦');
    } else if (a === 'autoCast') {
      clearInterval(timer);
      const target = showVals.slice();
      let step = 0;
      const pg = () => subbar.querySelector('[data-ly-progress]');
      timer = setInterval(() => {
        step++;
        if (pg()) pg().textContent = '摇卦演示：已摇 ' + Math.min(6, step) + ' / 6 爻 · ' + coinDescOf(target[Math.min(5, step - 1)]);
        stage.querySelectorAll('[data-ly-row]').forEach((row, i) => row.classList.toggle('is-dim', i >= step));
        if (step >= 6) { clearInterval(timer); timer = null; note.textContent = '摇卦演示完成：六爻与下方解释完全一致。'; }
      }, opts.reduced ? 20 : 350);
      stage.querySelectorAll('[data-ly-row]').forEach(row => row.classList.add('is-dim'));
    } else if (a === 'manualCast') {
      clearInterval(timer);
      const vals = window.XJExplain ? window.XJExplain.coinCastSix() : [7, 8, 7, 8, 7, 8];
      applyVals(vals, '亲手摇卦完成');
    } else if (a === 'resetCast') {
      clearInterval(timer);
      if (fresh) {
        showVals = [];
        draw();
        if (typeof opts.onProgress === 'function') opts.onProgress([]);
      } else {
        showVals = (comp.result.yaos || []).map(y => Number(y.val));
        draw();
      }
    } else if (a === 'restoreOrig') {
      clearInterval(timer);
      comp = origComp;
      showVals = (origComp.result.yaos || []).map(y => Number(y.val));
      if (typeof opts.onRecompute === 'function') opts.onRecompute(origComp, { source: 'restore-original' });
      draw();
      note.textContent = '已恢复起初测算的本卦。';
    }
  };
  card.addEventListener('click', onClick);
  draw();
  note.textContent = fresh
    ? '当前为二维铜钱等效视图（未启用 WebGL）：点「摇一爻」或「自动摇完」，三枚钱字/背按真实概率生成，摇满六爻后下方自动给出解释。'
    : '当前为二维铜钱等效视图（未启用 WebGL）：每爻三枚钱的字/背面数、阴阳与动爻均严格对应本卦六爻，点「重演本卦摇钱」或「亲手摇一卦」可交互。';
  return () => { clearInterval(timer); card.removeEventListener('click', onClick); };
}

/* ============================================================
   大衍筮法：三维 49 蓍草 Stage + RitualController / 二维纯算法四营器
   ============================================================ */
const DY_STEPS = ['分二', '挂一', '揲四', '归奇'];
const DY_STEP_SUB = ['分二以象两', '挂一以象三', '揲四以象四时', '归奇以象闰'];
const DY_LINE_NAME = { 6: '老阴 6', 7: '少阳 7', 8: '少阴 8', 9: '老阳 9' };
const DY_GLOSS_HTML = '<div class="dy-rule-strip"><span>大衍之数五十，其用四十有九</span><span>四营成一变：分二 → 挂一 → 揲四 → 归奇</span><span>三变成一爻 · 十八变成一卦</span></div>';

function dayanProgressHTML(lines, summaryComp) {
  const yn = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
  let h = '<div class="dy-lines-grid">' + yn.map((n, i) => {
    const l = lines && lines[i];
    const val = l ? (typeof l === 'number' ? l : l.value) : 0;
    const yang = val === 7 || val === 9, moving = val === 6 || val === 9;
    return '<div class="dy-yao-slot' + (l ? ' is-done' : '') + '"><small>' + n + '</small>' +
      (l ? yaoBarHTML(yang, moving) + '<b>' + DY_LINE_NAME[val] + '</b>' : '<i class="dy-empty-bar"></i><b>未成</b>') + '</div>';
  }).join('') + '</div>';
  if (summaryComp && summaryComp.result && lines && lines.length >= 6) {
    h += '<div class="dy-current-gua">当前解读卦象：<b>' + esc(summaryComp.result.benGua) + '</b> → <b>' + esc(summaryComp.result.bianGua || summaryComp.result.benGua) + '</b></div>';
  }
  return h;
}

function mountDayan3D(el, S, opts, handle) {
  let comp = opts.comp;
  const stageEl = el.querySelector('[data-sim-stage]');
  const detail = el.querySelector('[data-sim-detail]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const note = el.querySelector('[data-sim-note]');

  subbar.innerHTML = DY_GLOSS_HTML + '<div class="dy-steps-bar">' +
    DY_STEPS.map((s, i) => '<button type="button" class="dy-step-btn" data-dy-step-idx="' + i + '" disabled><b>' + s + '</b><small>' + DY_STEP_SUB[i] + '</small></button>').join('') +
    '</div><div class="dy-controls">' +
    '<button type="button" class="sim-btn primary" data-dy-act="line">抽一爻</button>' +
    '<button type="button" class="sim-btn" data-dy-act="step">下一步：分二</button>' +
    '<button type="button" class="sim-btn" data-dy-act="hex">一键成卦</button>' +
    '<button type="button" class="sim-btn" data-dy-act="stop" disabled>停止自动</button>' +
    '<button type="button" class="sim-btn ghost" data-dy-act="reset">重新起蓍</button>' +
    '</div><div class="dy-lines-box" data-dy-lines></div>';

  const stage = new S.Stage(stageEl);
  let ctrl = null, finishedForRound = false;
  handle._partials.push(() => { try { if (ctrl && ctrl.dispose) ctrl.dispose(); } catch (e) {} });
  handle._partials.push(() => { try { stage.dispose(); } catch (e) {} });
  bindViewportPause(handle, stage);

  function onSnap(snap) {
    if (handle.disposed) return;
    const box = subbar.querySelector('[data-dy-lines]');
    if (box) box.innerHTML = dayanProgressHTML(snap.lines, comp);
    const done = snap.lines.length >= 6;
    subbar.querySelectorAll('.dy-step-btn').forEach((btn, i) => {
      btn.classList.toggle('active', !done && snap.nextStep === i);
      btn.classList.toggle('done', !done && i < snap.nextStep);
      btn.disabled = true; // 点击「执行下一步」统一驱动，避免用户误解跳步
    });
    const btnStep = subbar.querySelector('[data-dy-act="step"]');
    const btnLine = subbar.querySelector('[data-dy-act="line"]');
    const btnHex = subbar.querySelector('[data-dy-act="hex"]');
    const btnStop = subbar.querySelector('[data-dy-act="stop"]');
    if (btnStep) { btnStep.disabled = snap.busy || done; btnStep.textContent = done ? '六爻已成' : '下一步：' + DY_STEPS[snap.nextStep]; }
    if (btnLine) { btnLine.disabled = snap.busy || done; btnLine.textContent = done ? '六爻已成' : '抽一爻'; }
    if (btnHex) btnHex.disabled = snap.busy || done;
    if (btnStop) btnStop.disabled = !snap.auto || snap.stopping;

    detail.hidden = false;
    const chTxt = snap.history.length
      ? snap.history.map((c, i) => '<span class="dy-ch-chip">第' + (i + 1) + '变：去 ' + c.removed + ' 余 ' + c.remaining + '</span>').join('') : '<span class="sim-muted">本次爻尚未完成一变</span>';
    detail.innerHTML = '<div class="sim-detail-k">已成 ' + snap.lines.length + ' / 6 爻 · 当前第 ' + Math.min(3, snap.change + 1) + ' 变</div>' +
      '<p class="dy-snap-title"><b>' + esc(snap.title) + '</b>　' + esc(snap.detail) + '</p>' +
      '<div class="dy-ch-row">' + chTxt + '</div>';

    if (snap.lines.length < 6 && typeof opts.onProgress === 'function') {
      opts.onProgress(snap.lines.map(l => Number(l.value)));
    }
    if (snap.lines.length < 6) finishedForRound = false;
    else if (!finishedForRound) {
      finishedForRound = true;
      const vals = snap.lines.map(l => Number(l.value));
      if (typeof opts.recomputeFromVals === 'function') {
        try {
          const nc = opts.recomputeFromVals(vals, { source: 'dayan-ritual' });
          if (nc) {
            comp = nc;
            if (box) box.innerHTML = dayanProgressHTML(snap.lines, comp);
            if (typeof opts.onRecompute === 'function') opts.onRecompute(nc, { source: 'dayan-ritual', values: vals.slice() });
            note.textContent = '蓍草成卦完成：本卦「' + nc.result.benGua + '」' + (nc.result.bianGua ? '→「' + nc.result.bianGua + '」' : '') +
              '，六爻值（' + vals.join('·') + '）全部来自上方三变余数，下方解释已同步更新。点「重置蓍草」可再占一局。';
          }
        } catch (e) {}
      }
    }
  }
  ctrl = new S.RitualController(stage, onSnap);
  handle.applyRitualState = s => onSnap(s);

  const card = el.querySelector('[data-sim-card]');
  const onClick = e => {
    const b = e.target.closest('[data-dy-act]');
    if (!b || b.disabled || !ctrl) return;
    const a = b.dataset.dyAct;
    if (a === 'step') ctrl.step().catch(() => {});
    else if (a === 'line') ctrl.castLine().catch(() => {});
    else if (a === 'hex') ctrl.castHexagram().catch(() => {});
    else if (a === 'stop') ctrl.stop();
    else if (a === 'reset') { finishedForRound = false; ctrl.reset().catch(() => {}); }
  };
  card.addEventListener('click', onClick);
  handle._partials.push(() => { try { card.removeEventListener('click', onClick); } catch (e) {} });
  note.textContent = '点「抽一爻」由蓍草自动完成三变成一爻（点 6 次成卦），也可点「一键成卦」；想细看分二、挂一、揲四、归奇可点「下一步」逐营体验。六爻成卦后下方自动给出白话解读。';

  return () => {
    try { if (ctrl && ctrl.dispose) ctrl.dispose(); } catch (e) {}
    try { stage.dispose(); } catch (e) {}
    subbar.innerHTML = ''; detail.innerHTML = '';
  };
}

function mountDayan2D(el, opts, handle) {
  let comp = opts.comp;
  const detail = el.querySelector('[data-sim-detail]');
  const subbar = el.querySelector('[data-sim-subbar]');
  const note = el.querySelector('[data-sim-note]');
  const XE = window.XJExplain;

  // 状态：当前变的剩余总数 start、当前变分堆 left、当前变步骤 step(0..3)、当前爻已完成变 history、已成爻 lines
  let start = 49, left = 0, ch = null, step = 0, history = [], lines = [];
  let animTimer = null, _lastLyLen = 0;

  function resetState() {
    clearTimeout(animTimer);
    start = 49; left = 0; ch = null; step = 0; history = []; lines = [];
    render();
  }
  function doOneStep() {
    if (lines.length >= 6) return;
    if (step === 0) {
      left = XE.splitStalks(start);
      ch = XE.computeChange(start, left);
    }
    if (step < 3) { step++; render(); return; }
    // 归奇完成：结算这一变
    history.push(ch);
    start = ch.remaining;
    ch = null; left = 0; step = 0;
    if (history.length >= 3) {
      const val = Math.round(start / 4);
      lines.push(val);
      start = 49; history = [];
    }
    render();
    if (lines.length >= 6) finishLines();
  }
  function runUntilLineOrEnd(targetLines, targetChangesDone) {
    clearTimeout(animTimer);
    if (opts.reduced) {
      while (lines.length < targetLines && lines.length < 6) doOneStep();
      return;
    }
    const tick = () => {
      if (handle.disposed || lines.length >= 6) return;
      const beforeLines = lines.length;
      doOneStep();
      if (handle.disposed || lines.length >= 6) return;
      if (lines.length >= targetLines || (lines.length === beforeLines && history.length >= targetChangesDone)) return;
      animTimer = setTimeout(tick, opts.reduced ? 15 : 90);
    };
    animTimer = setTimeout(tick, opts.reduced ? 10 : 40);
  }
  function finishLines() {
    clearTimeout(animTimer);
    const vals = lines.slice();
    if (typeof opts.recomputeFromVals === 'function') {
      try {
        const nc = opts.recomputeFromVals(vals, { source: 'dayan-2d' });
        if (nc) {
          comp = nc;
          if (typeof opts.onRecompute === 'function') opts.onRecompute(nc, { source: 'dayan-2d', values: vals.slice() });
        }
      } catch (e) {}
    }
    render();
    note.textContent = '蓍草成卦完成：本卦「' + comp.result.benGua + '」' + (comp.result.bianGua ? '→「' + comp.result.bianGua + '」' : '') + '（六爻值 ' + vals.join('·') + '），下方解释已同步更新。';
  }

  function render() {
    subbar.innerHTML = DY_GLOSS_HTML + '<div class="dy-steps-bar">' +
      DY_STEPS.map((s, i) => {
        const done = lines.length >= 6;
        const cls = !done && step === i ? ' active' : (!done && i < step ? ' done' : '');
        return '<button type="button" class="dy-step-btn' + cls + '" data-dy-manual-step="' + i + '"' + (!done && step === i ? '' : ' disabled') + '><b>' + s + '</b><small>' + DY_STEP_SUB[i] + '</small></button>';
      }).join('') + '</div><div class="dy-controls">' +
      '<button type="button" class="sim-btn primary" data-dy-act="line"' + (lines.length >= 6 ? ' disabled' : '') + '>' + (lines.length >= 6 ? '六爻已成' : '抽一爻') + '</button>' +
      '<button type="button" class="sim-btn" data-dy-act="step"' + (lines.length >= 6 ? ' disabled' : '') + '>下一步：' + (lines.length >= 6 ? '已成卦' : DY_STEPS[step]) + '</button>' +
      '<button type="button" class="sim-btn" data-dy-act="hex"' + (lines.length >= 6 ? ' disabled' : '') + '>一键成卦</button>' +
      '<button type="button" class="sim-btn ghost" data-dy-act="reset">重置蓍草</button></div>' +
      '<div class="dy-lines-box">' + dayanProgressHTML(lines, comp) + '</div>';

    let desc = '';
    if (lines.length >= 6) desc = '<p>十八变已成，六爻自下而上为 <b>' + lines.join(' · ') + '</b>。</p>';
    else if (!ch && step === 0) desc = '<p>当前这一爻取 ' + start + ' 策，点击「分二」将蓍草随机分为左右两堆（每堆不少于四策）。</p>';
    else if (ch) {
      if (step >= 1) desc += '<p><b>分二：</b>左堆 ' + ch.left + ' 策，右堆 ' + ch.right + ' 策（共 ' + ch.start + ' 策）。</p>';
      if (step >= 2) desc += '<p><b>挂一：</b>从右堆抽出 1 策挂于指间，右堆计 ' + (ch.right - 1) + ' 策。</p>';
      if (step >= 3) desc += '<p><b>揲四：</b>左右以四策一组数之，左余 ' + ch.remLeft + '、右余 ' + ch.remRight + '。</p>';
      if (step >= 3 && step === 3) desc += '<p><b>归奇（点归奇后结算）：</b>本变去策 = 挂一1 + 左余' + ch.remLeft + ' + 右余' + ch.remRight + ' = <b>' + ch.removed + '</b> 策，本变余 <b>' + ch.remaining + '</b> 策。</p>';
    }
    detail.hidden = false;
    detail.innerHTML = '<div class="sim-detail-k">四营推演 · 已成 ' + lines.length + ' / 6 爻 · 当前第 ' + (history.length + 1) + ' 变 / 3</div>' +
      desc + (history.length ? '<div class="dy-ch-row">' + history.map((c, i) => '<span class="dy-ch-chip">第' + (i + 1) + '变余 ' + c.remaining + '</span>').join('') + '</div>' : '');
    if (lines.length < 6 && lines.length !== _lastLyLen && typeof opts.onProgress === 'function') {
      _lastLyLen = lines.length;
      opts.onProgress(lines.slice());
    }
  }

  const card = el.querySelector('[data-sim-card]');
  const onClick = e => {
    if (e.target.closest('[data-dy-manual-step]')) { doOneStep(); return; }
    const b = e.target.closest('[data-dy-act]');
    if (!b || b.disabled) return;
    const a = b.dataset.dyAct;
    if (a === 'step') doOneStep();
    else if (a === 'line') runUntilLineOrEnd(lines.length + 1, 3);
    else if (a === 'hex') {
      clearTimeout(animTimer);
      while (lines.length < 6) {
        left = XE.splitStalks(start);
        const c = XE.computeChange(start, left);
        history.push(c); start = c.remaining;
        if (history.length >= 3) { lines.push(Math.round(start / 4)); start = 49; history = []; }
      }
      ch = null; step = 0;
      finishLines();
    } else if (a === 'reset') resetState();
  };
  card.addEventListener('click', onClick);
  render();
  note.textContent = '当前为二维蓍草推演器（未启用三维 WebGL），采用完全相同的真实随机分堆与四营去策算法。点「抽一爻」成一爻，亲手推满六爻后下方自动给出这一局的卦与白话解读。';
  return () => { clearTimeout(animTimer); card.removeEventListener('click', onClick); };
}

/* ---------------- 导出 ---------------- */
global.XJSimsHost = {
  mount,
  canWebGL,
  ensureBundle,
  disposeAll,
  disposeScope,
  cleanupDetached,
  activeCount: () => active.size,
  isFullscreenOpen,
  closeFullscreen,
  openFullscreen,
  refreshPauses,
  KIND_META
};
})(typeof window !== 'undefined' ? window : globalThis);
