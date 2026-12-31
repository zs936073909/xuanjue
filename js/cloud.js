// cloud.js — 云端同步（明文落库，纯令牌账号）
//
// 【2026-10 变更】站长决策：业务数据不再端到端加密，改为**明文 JSON 落库**，
// 以便站点管理员能直接查看与管理（客服 / 测试 / 违规处理）。
// 代价已如实告知用户：数据库管理员与平台侧人员都能看到同步内容。
// 因此本文件已移除全部加解密链路（PBKDF2 / AES-GCM / 恢复包裹体）：
//   - 同步令牌只用于身份认证（服务端存 SHA-256 与前 6 位前缀）；
//   - 恢复口令只用于找回时确认身份；
//   - 同步 payload 就是明文 JSON（{kind 数据本体}），服务端直接落 jsonb。
//
// 账号即「同步令牌」：用户自选一串 16-64 位口令，不收邮箱、不存密码、不接第三方 OAuth ——
// 「注册」本身完全免费，没有任何外部依赖。
//
// 协议：GET 拉取 → 本地合并 → PUT 推送（带 base_rev，落后则 409，重拉后重试）。
// 不同步的本地数据：settings 里的 aiApiKey/aiBaseUrl/aiProvider/aiProtocol/aiModel、
// lock.*（应用锁 PIN、生物识别）、offlineMode —— 这些只属于本机，不进任何同步类别。
(function (global) {
  'use strict';

  // 同步的数据类别，须与服务端 SYNC_KINDS 一致
  const KINDS = ['cases', 'chats', 'profile', 'important'];

  const KEY_SESSION = 'xuanjue_cloud_session'; // access/refresh/userId/prefix/各 kind 的 rev
  const KEY_CONFIG = 'xuanjue_cloud_config';  // 服务器地址
  const KEY_DIRTY = 'xuanjue_cloud_dirty';    // 本机有改动的时刻
  const KEY_DEVICE = 'xuanjue_cloud_device';  // 本机设备名，生成后固定不变
  const KEY_TOKEN = 'xuanjue_cloud_token';    // 找回后服务端换发的新同步令牌（必须落盘：旧令牌已失效）
  const KEY_CHAT_TOMB = 'xuanjue_cloud_chat_tomb'; // 已删除对话的墓碑：{ threadId: 删除时刻 }

  // ---------- 存储（localStorage，缺省降级内存，与 store.js 同策略） ----------
  const _mem = new Map();
  const _ls = (function () {
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem) return localStorage;
    } catch (e) { /* 隐私模式等场景 */ }
    return {
      getItem(k) { return _mem.has(k) ? _mem.get(k) : null; },
      setItem(k, v) { _mem.set(String(k), String(v)); },
      removeItem(k) { _mem.delete(k); }
    };
  })();
  function lsGet(k) { try { return _ls.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { _ls.setItem(k, v); return true; } catch (e) { return false; } }
  function lsDel(k) { try { _ls.removeItem(k); } catch (e) { /* 忽略 */ } }
  function lsJson(k, dft) {
    const raw = lsGet(k);
    if (!raw) return dft;
    try {
      const v = JSON.parse(raw);
      return v === null || v === undefined ? dft : v;
    } catch (e) { return dft; }
  }
  function lsSaveJson(k, v) { return lsSet(k, JSON.stringify(v)); }

  // ---------- 运行时状态 ----------
  const state = {
    server: '',       // 后端地址，空 = 未配置
    userId: null,
    prefix: '',       // 令牌前 6 位，找回时要填
    token: '',        // 找回时服务端换发的新同步令牌（仅找回流程写入）
    deviceName: 'web',
    access: null,     // 15 分钟有效
    refresh: null,     // 30 天有效，用于换发 access
    status: 'idle',   // idle | busy | ready
    lastSyncAt: 0,
    lastError: '',    // 最近一次同步失败的可读原因（成功时清空）
    revs: {},         // kind -> 本机已知的服务端 rev，PUT 时作 base_rev
    recoverNote: ''   // 找回后的附加说明
  };

  // ---------- 工具 ----------
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function randomBytes(n) {
    const c = global.crypto || global.msCrypto;
    if (!c || !c.getRandomValues) throw new Error('当前环境无法生成安全随机数');
    const a = new Uint8Array(n);
    c.getRandomValues(a);
    return a;
  }

  // 环境能力探测：无 fetch 时云同步整体不可用（本地功能不受影响）
  function fetchOk() { return typeof global.fetch === 'function'; }
  // 兼容旧调用点：不再需要 WebCrypto（没有加解密了），恒为 true
  function cryptoOk() { return true; }

  // ---------- 后端地址与会话持久化 ----------
  // 默认地址取「当前页面同源」：网页端与后端部署在同一个 Render 服务下，
  // 用相对地址 '' 表达同源，fetch 会自己解析成 origin，省掉一次 origin 拼接。
  // 用户在设置里显式填过地址时，始终以用户填的为准（覆盖默认）。
  //
  // 【2026-10 修复】App（Capacitor 原生壳）里页面 origin 是 https://localhost，
  //   相对路径会被打到 WebView 本机端口，后端必然连不上 —— 这正是「App 里 API 总连不上」的根因。
  //   因此原生壳必须换成明确的线上后端地址（渲染服务端 CORS 已放行 https://localhost）。
  //   注意只精确匹配 https://localhost：本地开发用的 http://localhost:4173 不受影响，仍走同源。
  const NATIVE_API_BASE = 'https://xuanjue-server.onrender.com';

  // 是否运行在原生壳里（Capacitor Android/iOS），或页面根本不在 http(s) 域名下。
  function inNativeShell() {
    try {
      const cap = global.Capacitor;
      if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return true;
    } catch (e) { /* 非 Capacitor：忽略 */ }
    try {
      const loc = global.location || {};
      const proto = String(loc.protocol || '');
      if (proto === 'file:' || proto === 'capacitor:') return true;
      // Capacitor Android（androidScheme: https）的页面 origin 就是 https://localhost
      if (String(loc.origin || '') === 'https://localhost') return true;
    } catch (e) { /* 无 location：忽略 */ }
    return false;
  }

  function sameOriginDefault() { return inNativeShell() ? NATIVE_API_BASE : ''; }
  function getServer() {
    const saved = String(lsGet(KEY_CONFIG) || '').trim();
    return saved || sameOriginDefault();
  }
  function setServer(url) {
    const u = String(url || '').trim().replace(/\/+$/, '');
    if (u && !/^https?:\/\//i.test(u)) throw new Error('服务器地址需以 http:// 或 https:// 开头');
    lsSet(KEY_CONFIG, u);
    state.server = u;
    return u;
  }

  function saveSession() {
    if (!state.refresh) { lsDel(KEY_SESSION); return; }
    lsSaveJson(KEY_SESSION, {
      // server 为空串是合法值（同源部署），必须显式存 ''，不能靠默认值补
      server: state.server || '', userId: state.userId, prefix: state.prefix,
      access: state.access, refresh: state.refresh, deviceName: state.deviceName,
      revs: state.revs, lastError: state.lastError || '', at: Date.now()
    });
  }

  async function loadSession() {
    const s = lsJson(KEY_SESSION, null);
    // server 为 '' 合法（同源），只有"字段缺失"才算坏会话
    if (!s || !s.refresh || typeof s.server !== 'string') return false;
    state.server = s.server;
    state.userId = s.userId || null;
    state.prefix = s.prefix || '';
    state.refresh = s.refresh;
    state.access = s.access || null;
    state.deviceName = s.deviceName || state.deviceName;
    state.revs = s.revs && typeof s.revs === 'object' ? s.revs : {};
    state.lastError = typeof s.lastError === 'string' ? s.lastError : '';
    state.token = String(lsGet(KEY_TOKEN) || '');
    // 用 refresh 换一枚新 access（旧的很可能已过期），失败说明会话彻底失效
    try {
      await refresh();
      return true;
    } catch (e) {
      clearSession();
      return false;
    }
  }
  function clearSession() {
    state.access = null;
    state.refresh = null;
    state.userId = null;
    state.prefix = '';
    state.revs = {};
    state.lastError = '';
    lsDel(KEY_SESSION);
  }

  // ---------- HTTP ----------
  async function req(path, opts, retry) {
    if (!fetchOk()) throw new Error('当前环境不支持联网同步');
    opts = opts || {};
    if (retry === undefined) retry = true;
    const base = state.server || getServer();
    // base 为空串 = 同源（默认部署形态），fetch 用相对路径请求，浏览器自动带上 origin
    let url = (base || '') + path;
    const qs = typeof opts.query === 'string'
      ? opts.query.replace(/^\?/, '')
      : Object.keys(opts.query || {})
        .filter(k => opts.query[k] !== undefined && opts.query[k] !== null)
        .map(k => encodeURIComponent(k) + '=' + encodeURIComponent(opts.query[k]))
        .join('&');
    if (qs) url += (path.indexOf('?') >= 0 ? '&' : '?') + qs;

    const headers = Object.assign({}, opts.headers || {});
    if (state.access) headers.authorization = 'Bearer ' + state.access;
    let body = opts.body;
    if (body && typeof body === 'object') {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(body);
    }

    // 默认 30s 超时：调用方自带 signal（如 AI 对话的 60/240s 计时器）时尊重其节奏，
    // 其余同步/注册/配额请求不能被网络卡死永久挂起。
    // 认证类接口默认放宽到 65s：Render 免费实例冷启动常需 20–50 秒，20–30s 就 abort 会把建号/登录卡死在第一步
    const timeoutMs = opts.timeoutMs || (opts.signal ? 0 : (path.indexOf('/v1/auth/') === 0 ? 65000 : 30000));
    let timer = null;
    let ac = null;
    let sig = opts.signal || null;
    if (timeoutMs > 0 && typeof AbortController !== 'undefined') {
      ac = new AbortController();
      sig = ac.signal;
      timer = setTimeout(() => { try { ac.abort(); } catch (e) {} }, timeoutMs);
    }
    let r, text;
    try {
      r = await global.fetch(url, { method: opts.method || 'GET', headers: headers, body: body, signal: sig });
      text = await r.text();
    } catch (e) {
      const err = new Error((e && e.name === 'AbortError') ? '请求超时，请检查网络后重试。' : '网络连接失败，请检查网络后重试。');
      err.status = 0;
      err.body = { error: (e && e.name === 'AbortError') ? 'timeout' : 'network' };
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) { json = { raw: text }; }

    // access 过期：用 refresh 换一枚再原样重试一次（只重试一次，避免打转）
    if (r.status === 401 && retry && state.refresh) {
      await refresh();
      return req(path, opts, false);
    }
    if (!r.ok) {
      const err = new Error((json && json.error) || ('HTTP ' + r.status));
      err.status = r.status;
      err.body = json;
      throw err;
    }
    return json;
  }

  async function refresh() {
    const r = await req('/v1/auth/refresh', { method: 'POST', body: { refresh: state.refresh } }, false);
    state.access = r.access;
    state.refresh = r.refresh;
    saveSession();
    return r;
  }

  // ---------- 账号操作 ----------
  // 令牌与恢复口令的规则必须与服务端 assertToken/assertRecovery 一致，避免来回 400
  function checkToken(t) {
    const s = String(t || '').trim();
    if (!/^[A-Za-z0-9._-]{16,64}$/.test(s)) {
      return '同步令牌需 16-64 位，只能用字母、数字、- _ .';
    }
    return null;
  }
  function checkRecovery(v) {
    const s = String(v || '');
    if (s.length < 8 || s.length > 128) return '恢复口令至少 8 位';
    return null;
  }

  // 生成一串人类可读、又足够随机的同步令牌（形如 xj-7f3k-9m2q-…，便于手抄）
  function genToken() {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    const bytes = randomBytes(24);
    let out = '';
    for (let i = 0; i < 24; i++) {
      out += alphabet[bytes[i] % alphabet.length];
      if ((i + 1) % 4 === 0 && i !== 23) out += '-';
    }
    return out;
  }
  // 恢复口令默认由系统生成（用户可改）：够长、含字母数字，且不依赖记忆
  function genRecovery() {
    return 'xj-' + b64(randomBytes(15)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 20);
  }
  // 前缀就是找回时要填的那 6 位，注册成功后在界面上明示给用户抄走
  function prefixOf(token) { return String(token || '').trim().slice(0, 6); }

  // 注册 = 创建账号
  async function register(token, recovery) {
    const e1 = checkToken(token); if (e1) throw new Error(e1);
    const e2 = checkRecovery(recovery); if (e2) throw new Error(e2);
    state.status = 'busy';
    const body = { token: token.trim(), recovery: recovery, deviceName: state.deviceName };
    try {
      let r;
      try {
        r = await req('/v1/auth/register', { method: 'POST', body }, false);
      } catch (e1) {
        // 首次请求超时/5xx：可能已在服务端建号成功但响应丢了 —— 退避 1.5s 后重试一次；
        // 若返回 token_taken 或 refresh 后连接恢复，走 unlock 把同一 token 的会话领回来，不重复建号也不卡死。
        const transient = e1 && (e1.status === 0 || (e1.status >= 500 && e1.status <= 599));
        const taken = e1 && e1.status === 409 && e1.body && e1.body.error === 'token_taken';
        if (!transient && !taken) throw e1;
        if (transient) {
          await new Promise(res => setTimeout(res, 1500));
          try {
            r = await req('/v1/auth/register', { method: 'POST', body }, false);
          } catch (e2) {
            if (e2 && e2.status === 409 && e2.body && e2.body.error === 'token_taken') return await unlock(token);
            throw e2;
          }
        } else {
          return await unlock(token);
        }
      }
      state.userId = r.userId;
      state.access = r.access;
      state.refresh = r.refresh;
      state.prefix = prefixOf(token);
      state.revs = {};
      state.recoverNote = '';
      saveSession();
      state.status = 'ready';
      return r;
    } catch (e) {
      state.status = 'idle';
      throw e;
    }
  }

  // 解锁 = 已有令牌登录
  async function unlock(token) {
    const e1 = checkToken(token); if (e1) throw new Error(e1);
    state.status = 'busy';
    try {
      const r = await req('/v1/auth/unlock', {
        method: 'POST',
        body: { token: token.trim(), deviceName: state.deviceName }
      }, false);
      state.userId = r.userId;
      state.access = r.access;
      state.refresh = r.refresh;
      state.prefix = prefixOf(token);
      state.recoverNote = '';
      saveSession();
      state.status = 'ready';
      return r;
    } catch (e) {
      state.status = 'idle';
      throw e;
    }
  }

  // 找回：令牌前 6 位 + 恢复口令 → 换发新令牌。明文架构下云端数据立刻可用。
  // 【令牌轮换】服务端找回成功后会改写 token_hash / token_prefix：旧同步令牌立即失效，
  // 响应里带回新的 token。必须落盘覆盖旧值，否则用户手上抄的还是失效的旧令牌，
  // 其他设备永远登录不上；prefix 也要换成新令牌的，否则下次找回会填错。
  async function recover(prefix, recovery) {
    const e2 = checkRecovery(recovery); if (e2) throw new Error(e2);
    state.status = 'busy';
    try {
      const r = await req('/v1/auth/recover', {
        method: 'POST',
        body: {
          prefix: String(prefix || '').trim().slice(0, 6),
          recovery: recovery,
          deviceName: state.deviceName
        }
      }, false);
      const newToken = (r && typeof r.token === 'string') ? r.token.trim() : '';
      state.userId = r.userId;
      state.access = r.access;
      state.refresh = r.refresh;
      state.token = newToken;
      state.prefix = newToken ? prefixOf(newToken) : String(prefix || '').trim().slice(0, 6);
      state.revs = state.revs || {};
      state.recoverNote = newToken
        ? '已换发新同步令牌：旧令牌已失效，其他设备需用新令牌重新登录。'
        : '';
      if (newToken) lsSet(KEY_TOKEN, newToken);
      saveSession();
      state.status = 'ready';
      return r;
    } catch (e) {
      state.status = 'idle';
      throw e;
    }
  }

  // 最近一次找回换发的同步令牌（仅找回流程写入；注册/登录不落盘，由用户自己保管）
  function getToken() { return state.token || String(lsGet(KEY_TOKEN) || ''); }

  // 修改恢复口令：需已登录（带 access token），并用当前同步令牌做二次确认。
  async function resetRecovery(token, recovery) {
    const e1 = checkToken(token); if (e1) throw new Error(e1);
    const e2 = checkRecovery(recovery); if (e2) throw new Error(e2);
    if (!state.refresh) throw new Error('请先登录云同步');
    return await req('/v1/auth/reset-recovery', {
      method: 'POST',
      body: { token: String(token).trim(), recovery: recovery }
    });
  }

  async function logout() {
    if (state.refresh) {
      await req('/v1/auth/logout', { method: 'POST', body: { refresh: state.refresh } }, false).catch(() => {});
    }
    clearSession();
    state.status = 'idle';
    return true;
  }

  // ---------- 同步 ----------
  // 对话删除墓碑：本地删掉的线程要能同步到云端，否则下次合并会被远端旧快照复活。
  function chatTombs() {
    const t = lsJson(KEY_CHAT_TOMB, {});
    return (t && typeof t === 'object' && !Array.isArray(t)) ? t : {};
  }
  function tombChat(threadId, fromCloud) {
    if (!threadId || fromCloud) return;
    const t = chatTombs();
    t[String(threadId)] = Date.now();
    lsSaveJson(KEY_CHAT_TOMB, t);
  }
  function untombChat(threadId) {
    const t = chatTombs();
    if (!(String(threadId) in t)) return;
    delete t[String(threadId)];
    lsSaveJson(KEY_CHAT_TOMB, t);
  }
  function clearChatTombs() { lsDel(KEY_CHAT_TOMB); }

  // 组装本机可同步的数据；settings / lock / offlineMode 一律不进来
  function localPayload() {
    const S = global.Store;
    const out = { cases: [], chats: {}, profile: null, important: [] };
    if (!S) return out;
    out.cases = S.listCases() || [];
    if (typeof S.listChats === 'function') {
      S.listChats().forEach(t => { out.chats[t] = S.getChat(t) || []; });
    }
    // 墓碑线程以空数组推上去，把云端旧内容覆盖掉
    const tombs = chatTombs();
    Object.keys(tombs).forEach(t => { if (!(t in out.chats)) out.chats[t] = []; });
    if (typeof S.getProfile === 'function') out.profile = S.getProfile() || null;
    if (typeof S.listImportant === 'function') out.important = S.listImportant() || [];
    return out;
  }

  // 拉取合并期间写进 Store 是「云端数据落地」，不算本机改动，别打脏标记 ——
  // 否则每次同步都把自己标脏，30 秒冷却被无限续期，5 分钟节流完全失效。
  let merging = false;
  function quiet(fn) {
    const prev = merging;
    merging = true;
    try { return fn(); } finally { merging = prev; }
  }

  // 把云端数据并回本机。四类各自的最简合并策略：
  // cases / important 按 id 比 updatedAt，谁新用谁；chats 整线比较，条数多的赢；
  // profile 远端正键覆盖本端。合并后由下次推送把结果写回云端，最终一致。
  function mergeIntoLocal(kind, remote) {
    const S = global.Store;
    if (!S || remote === null || remote === undefined) return 0;
    let n = 0;
    if (kind === 'cases' && Array.isArray(remote)) {
      const byId = {};
      (S.listCases() || []).forEach(c => { if (c && c.id) byId[c.id] = c; });
      remote.forEach(c => {
        if (!c || !c.id) return;
        const cur = byId[c.id];
        if (!cur || (cur.updatedAt || 0) <= (c.updatedAt || 0)) { byId[c.id] = c; n++; }
      });
      Object.keys(byId).forEach(id => S.saveCase(byId[id]));
    } else if (kind === 'chats' && remote && typeof remote === 'object') {
      const tombs = chatTombs();
      Object.keys(remote).forEach(t => {
        if (!Array.isArray(remote[t])) return;
        const local = S.getChat(t) || [];
        // 本机已删除（墓碑）或远端已清空：删除传播，不复活
        if (Object.prototype.hasOwnProperty.call(tombs, t)) return;
        if (!remote[t].length) {
          if (local.length) { S.clearChat(t); n++; }
          return;
        }
        if (remote[t].length > local.length) { S.saveChat(t, remote[t]); n++; }
      });
    } else if (kind === 'profile' && remote && typeof remote === 'object') {
      // 【数据丢失修复】此前无条件用远端覆盖本机：profile 没有时间戳，
      // 而 syncAll 是「先 pull 再 push」，于是本机刚改的生辰/性别会被云端旧值吃掉再回推。
      // 现在按 updatedAt 取新（Store.setProfile 会给本地改动盖章；远端值保留它自己的时间戳）。
      const local = S.getProfile() || {};
      const lt = Number(local.updatedAt || 0), rt = Number(remote.updatedAt || 0);
      if (rt > lt) { S.setProfile(remote); n++; }
    } else if (kind === 'important' && Array.isArray(remote)) {
      const cur = {};
      (S.listImportant() || []).forEach(i => { if (i && i.date) cur[i.date] = i; });
      remote.forEach(i => {
        if (!i || !i.date) return;
        const c = cur[i.date];
        if (!c || (c.updatedAt || 0) <= (i.updatedAt || 0)) { cur[i.date] = i; n++; }
      });
      Object.keys(cur).forEach(d => S.saveImportant(cur[d]));
    }
    return n;
  }

  function markDirty() {
    if (merging) return; // 合并过程中不标脏
    lsSet(KEY_DIRTY, String(Date.now()));
  }
  function dirtySince() { return Number(lsGet(KEY_DIRTY) || 0); }
  function clearDirty() { lsDel(KEY_DIRTY); }

  // 把 Store 的写入入口包一层，自动打脏标记 —— 否则「本地改了但同步冷却未到」永远发现不了
  function hookStore() {
    const S = global.Store;
    if (!S || S.__cloudHooked) return;
    const names = ['saveCase', 'deleteCase', 'saveChat', 'clearChat', 'setProfile', 'saveImportant', 'deleteImportant'];
    names.forEach(name => {
      const fn = S[name];
      if (typeof fn !== 'function') return;
      S[name] = function () {
        const r = fn.apply(S, arguments);
        // 对话删除要立墓碑（云端合并来的删除不再立，否则会来回打转）
        if (name === 'clearChat') tombChat(arguments[0], merging);
        else if (name === 'saveChat') untombChat(arguments[0]);
        markDirty();
        return r;
      };
    });
    S.__cloudHooked = true;
  }

  // 同步失败原因 → 可读中文（界面上要能直接给用户看，并给出下一步动作）
  function readableSyncError(e) {
    const code = (e && e.body && e.body.error) || (e && e.message) || '';
    const status = e && e.status;
    if (global.navigator && navigator.onLine === false) return '当前处于离线状态，联网后可重试。';
    if (status === 401 || status === 403) return '登录已失效，请重新登录云同步。';
    if (status === 409) return '云端数据已被其他设备修改，请重试同步。';
    if (status === 413) return '本机数据超出云端单次同步上限，请先清理后再试。';
    if (status >= 500) return '云端服务异常，请稍后重试。';
    if (/Failed to fetch|NetworkError|网络|timeout/i.test(String(code))) return '网络连接失败，请检查网络后重试。';
    if (!code) return '同步失败，请稍后重试。';
    return '同步失败（' + String(code).slice(0, 40) + '），请稍后重试。';
  }

  async function pull() {
    if (!state.refresh) throw new Error('请先登录云同步');
    const r = await req('/v1/sync');
    const snapshots = (r && r.snapshots) || [];
    let n = 0;
    for (const k of KINDS) {
      const s = snapshots.find(x => x.kind === k);
      // rev 记下来，推送时作 base_rev —— 不记就永远是 0，第二次推必被 409 打回
      state.revs[k] = s && s.rev ? s.rev : 0;
      if (!s || !s.rev || s.data === undefined || s.data === null) continue;
      n += quiet(() => mergeIntoLocal(k, s.data));
    }
    saveSession();
    // lastSyncAt 只在「拉取 + 四类推送全部成功」后由 syncAll 更新：只拉成功不算同步完成
    return n;
  }

  async function push(kind, payload) {
    if (!state.refresh) throw new Error('请先登录云同步');
    const data = payload || localPayload();
    const body = { base_rev: state.revs[kind] || 0, data: data[kind] === undefined ? null : data[kind] };
    const q = { device: state.deviceName };
    // 乐观并发：先用已知 rev 试一次；409 说明服务端被别人改过，重拉后带新 rev 再试
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await req('/v1/sync/' + kind, {
          method: 'PUT',
          headers: { 'x-platform': state.deviceName },
          query: q,
          body: body
        });
        state.revs[kind] = r.rev;
        return r.rev;
      } catch (e) {
        if (e.status === 409 && attempt === 0) { await pull(); continue; }
        throw e;
      }
    }
    return null;
  }

  async function syncAll() {
    if (!state.refresh) throw new Error('请先登录云同步');
    state.status = 'busy';
    try {
      await pull();
      // 必须在 pull 之后重新组装：拉取可能把远端的新卦例/对话并进本机，
      // 用拉取前的快照推送会把远端刚更新的条目用旧值覆盖回去。
      const data = localPayload();
      for (const k of KINDS) await push(k, data);
      // 墓碑已随 chats 推送落到云端（对应线程现在是空数组），本机不再需要保留
      clearChatTombs();
      clearDirty();
      state.lastSyncAt = Date.now();
      state.lastError = '';
      saveSession();
      state.status = 'ready';
      return state.lastSyncAt;
    } catch (e) {
      state.status = state.refresh ? 'ready' : 'idle';
      state.lastError = readableSyncError(e);
      saveSession();
      throw e;
    }
  }

  // 节流同步：5 分钟内不重复全量同步；本机有改动时冷却缩到 30 秒
  const THROTTLE = 5 * 60 * 1000;
  async function maybeSync() {
    if (!isReady()) return null;
    if (global.navigator && navigator.onLine === false) return null;
    const cool = dirtySince() ? 30 * 1000 : THROTTLE;
    if (state.lastSyncAt && Date.now() - state.lastSyncAt < cool) return null;
    return syncAll().catch(() => null);
  }

  // isReady 只认「已登录」，不再要求地址非空：同源部署下地址默认就是当前站点
  function isReady() { return !!(state.access && state.refresh); }
  function isLoggedIn() { return !!state.refresh; }
  // 三态收敛为两态：noconfig 已不可能出现（地址永远有默认值），保留该返回值
  // 只为不破坏既有调用方的分支判断
  function status() {
    if (!state.refresh) return 'idle';
    return 'ready';
  }

  // 预热云端（Render 免费实例冷启动需 20–60 秒）：启动时先唤醒，首次 AI 提问不必等冷启动。
  let _warmed = false;
  function warmup() {
    if (_warmed || !fetchOk()) return;
    _warmed = true;
    try {
      const base = state.server || getServer() || '';
      global.fetch(base + '/v1/kb/status', { method: 'GET', cache: 'no-store' }).catch(() => {});
    } catch (e) { /* 预热失败不影响主流程 */ }
  }

  // 启动：恢复会话。返回 idle | ready
  async function init() {
    // 关键顺序：先把 state.server 置成「用户填的地址 或 同源默认」，再尝试恢复会话。
    // 若顺序反了（先 loadSession），loadSession 里的 refresh() 会用到旧 server 或空 server。
    setServer(getServer());
    state.deviceName = deviceName();
    warmup();
    if (!isLoggedIn()) return status();
    await loadSession();
    hookStore();
    return status();
  }

  // 设备名：同步记录与设备列表用。不能只写平台名 —— 否则所有安卓用户在服务端
  // 会互相挤成同一个设备名（devices 的唯一键是 user_id + device_name，同用户撞名会串），
  // 故加一段本机随机后缀，同一个人也不会把两台手机记成一个。
  function deviceName() {
    let platform = 'web';
    try {
      const cap = global.Capacitor;
      if (cap && typeof cap.getPlatform === 'function') {
        platform = String(cap.getPlatform()).slice(0, 12) || 'app';
      }
    } catch (e) { /* 非 Capacitor 环境 */ }
    try {
      const ua = String((global.navigator && global.navigator.userAgent) || '');
      if (/android/i.test(ua)) platform = 'android';
      else if (/iphone|ipad|ipod/i.test(ua)) platform = 'ios';
    } catch (e) { /* 忽略 */ }
    const saved = lsGet(KEY_DEVICE);
    if (saved && saved.indexOf(platform + '-') === 0) return saved;
    const name = platform + '-' + b64(randomBytes(6)).replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
    lsSet(KEY_DEVICE, name);
    return name;
  }

  const Cloud = {
    KINDS, state, THROTTLE,
    init, status, getServer, setServer, deviceName,
    genToken, genRecovery, prefixOf, checkToken, checkRecovery, getToken,
    register, unlock, recover, resetRecovery, logout,
    pull, push, syncAll, maybeSync, markDirty, clearDirty, dirtySince, hookStore,
    chatTombs, tombChat, untombChat, clearChatTombs, readableSyncError,
    isReady, isLoggedIn,
    cryptoOk, fetchOk,
    warmup,
    req
  };
  global.Cloud = Cloud;
})(typeof window !== 'undefined' ? window : globalThis);
