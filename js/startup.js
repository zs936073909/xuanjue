// startup.js — 启动引导：容器环境检测 + 离线缓存注册 + 全局错误留痕（外置于 index.html，容器 CSP 禁止内联脚本）
(function () {
  // 小工具容器环境标记：容器内禁联网、禁 Service Worker，供全应用降级判断
  try {
    var isMiniTool = !!(window.xhs && window.xhs.miniTool) || /miniTool|RedSkill/i.test(navigator.userAgent || '');
  } catch (e) {
    isMiniTool = false;
  }
  window.XUANJUE_CONTAINER = isMiniTool;

  // ---------- 全局错误留痕 ----------
  // 现状：全应用有 60+ 处空 catch，引擎抛错、存储写满、云同步失败都被静默吞掉，
  // 用户只看到「没反应」，开发者也拿不到任何现场。这里挂两个全局监听，把最近 50 条
  // 错误（消息 + 源位置 + 时间）留在 localStorage 环形缓冲里；
  // 需要排查时在控制台执行 XJ_DIAG.list() 查看、XJ_DIAG.clear() 清空。零依赖、不上报服务器。
  var DIAG_KEY = 'xuanjue_diag';
  var DIAG_MAX = 50;
  function pushDiag(kind, msg, src) {
    try {
      var arr = [];
      try { arr = JSON.parse(localStorage.getItem(DIAG_KEY) || '[]') || []; } catch (e) { arr = []; }
      arr.push({ t: Date.now(), k: kind, m: String(msg || '').slice(0, 300), s: String(src || '').slice(0, 200) });
      while (arr.length > DIAG_MAX) arr.shift();
      localStorage.setItem(DIAG_KEY, JSON.stringify(arr));
    } catch (e) { /* 存储不可用时放弃留痕，不影响主流程 */ }
  }
  window.addEventListener('error', function (ev) {
    pushDiag('error', ev && ev.message, ev && (ev.filename + ':' + ev.lineno));
  });
  window.addEventListener('unhandledrejection', function (ev) {
    var r = ev && ev.reason;
    pushDiag('rejection', (r && (r.message || r)) || 'unhandledrejection', '');
  });
  window.XJ_DIAG = {
    list: function () {
      try { return JSON.parse(localStorage.getItem(DIAG_KEY) || '[]') || []; } catch (e) { return []; }
    },
    clear: function () { try { localStorage.removeItem(DIAG_KEY); } catch (e) {} }
  };

  // 注册 PWA Service Worker（离线缓存 + 系统通知通道）
  // 容器环境：SW 不可用且禁联网，跳过注册
  if (!isMiniTool && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('./service-worker.js').then(function (reg) {
      // 新版本就绪提示：不提示的话用户会一直跑旧缓存，代码修好了却「更新了没生效」。
      // 这里用自包含的横幅（不依赖 app.js 的 toast，startup.js 先于应用加载）。
      function notifyUpdate() {
        if (document.getElementById('xjSwUpdateBar')) return;
        var bar = document.createElement('div');
        bar.id = 'xjSwUpdateBar';
        bar.setAttribute('role', 'status');
        bar.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);bottom:18px;z-index:99999;' +
          'display:flex;gap:12px;align-items:center;max-width:92vw;padding:11px 16px;border-radius:12px;' +
          'background:#2B2820;color:#F6F1E7;font-size:13.5px;line-height:1.5;box-shadow:0 6px 24px rgba(0,0,0,.28)';
        var txt = document.createElement('span');
        txt.textContent = '有新版本可用';
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = '刷新';
        btn.style.cssText = 'border:0;border-radius:8px;padding:5px 12px;cursor:pointer;' +
          'background:#D97757;color:#1F1C18;font-size:13px;font-weight:600';
        btn.onclick = function () { location.reload(); };
        var close = document.createElement('button');
        close.type = 'button';
        close.textContent = '×';
        close.setAttribute('aria-label', '稍后再说');
        close.style.cssText = 'border:0;background:transparent;color:inherit;font-size:17px;line-height:1;cursor:pointer;opacity:.65';
        close.onclick = function () { bar.remove(); };
        bar.appendChild(txt); bar.appendChild(btn); bar.appendChild(close);
        document.body.appendChild(bar);
      }
      reg.addEventListener('updatefound', function () {
        var sw = reg.installing;
        if (!sw) return;
        sw.addEventListener('statechange', function () {
          // 只有「已有页面由旧 SW 控制」时才提示；首次安装不该弹
          if (sw.state === 'installed' && navigator.serviceWorker.controller) notifyUpdate();
        });
      });
      // 页面已由 SW 控制时，下次打开若发现等待中的新版本，也提示一次
      if (reg.waiting && navigator.serviceWorker.controller) notifyUpdate();
    }).catch(function () {});
  }
})();
