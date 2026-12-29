/* ============================================================
   玄决 · Web 桌面端交互层
   架构：左导航 / 中阅读台（白话断语优先）/ 右盘面抽屉（按需滑入）
   排盘引擎与 APK 端同源（window.Lunar/Huangli/DaLiuRen/ShuShu/ClassicLibrary），
   本文件只做：取数 → 组织 → 渲染，不重写任何算法。
   ============================================================ */
(function () {
'use strict';

/* ---------------- 工具 ---------------- */
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = n => String(n).padStart(2, '0');
function fmtDT(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function fmtMD(d) { return pad(d.getMonth() + 1) + '月' + pad(d.getDate()) + '日 ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
function uid() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function fmtLocalInput(d) { return fmtDT(d).slice(0, 16); }

const QTYPES = ['感情关系', '事业合作', '财务决策', '签约交易', '出行移动', '健康倾向', '其他'];
const METHODS = ['大六壬', '梅花易数', '小六壬', '六爻', '塔罗', '奇门遁甲'];
const VENDOR_SRC = {
  tarot: 'js/engines/vendor/tarot-kit.min.js',
  qimen: 'js/engines/vendor/qimendunjia-standalone.min.js',
  iztro: 'js/engines/iztro.min.js'
};
// 六爻已改自研 js/engines/liuyao.js（随主包加载），不再视为按需库
const METHOD_VENDOR = { '塔罗': 'tarot', '奇门遁甲': 'qimen', '紫微斗数': 'iztro' };
const _vendorPromise = {};
function ensureVendor(method) {
  const key = METHOD_VENDOR[method];
  if (!key) return Promise.resolve(true);
  if (_vendorPromise[key]) return _vendorPromise[key];
  _vendorPromise[key] = new Promise(res => {
    const s = document.createElement('script');
    s.src = VENDOR_SRC[key];
    s.onload = () => res(true);
    s.onerror = () => { delete _vendorPromise[key]; res(false); };
    document.head.appendChild(s);
  });
  return _vendorPromise[key];
}

/* ---------------- 本机存储（与 APK 端隔离命名空间） ---------------- */
const K_SET = 'xj_web_settings';
const K_CASES = 'xj_web_cases';
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  // 写失败（隐私模式 / 配额满 / 存储被禁）必须让调用方知道：
  // 之前是空 catch，界面照常提示「已存入档案」，用户的案例与复盘其实一条都没存下来。
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { console.warn('[xj] 本机存储写入失败', k, e && e.name); return false; }
  }
};
const DEFAULT_SET = { theme: 'light', dlGuiRen: '昼夜贵人', dlSheHai: '涉害取深', yueJiang: '中气定将', tarotReverse: '随机正逆位', railHidden: false };
let settings = Object.assign({}, DEFAULT_SET, LS.get(K_SET, {}));
function saveSettings() { LS.set(K_SET, settings); }

// 读出来就升到 v2：老记录只有"应验/未应验"，新结构改为「判断—行动—复盘」
function listCases() { return LS.get(K_CASES, []).map(XD.migrate); }
function getCase(id) { return listCases().find(c => c.id === id) || null; }
function saveCase(c) {
  const arr = listCases();
  const i = arr.findIndex(x => x.id === c.id);
  if (i >= 0) arr[i] = c; else arr.unshift(c);
  // 写盘失败必须说清楚：这是用户唯一的数据副本
  if (!LS.set(K_CASES, arr)) toast('本机存储不可用（隐私模式或空间已满），本次记录未保存');
}
function deleteCase(id) { LS.set(K_CASES, listCases().filter(c => c.id !== id)); }

/* ---------------- 重要日期（生日 / 约定 / 事务节点） ---------------- */
// 与移动端同结构：{ id, name, date:'YYYY-MM-DD', note, lunar, leap, repeat:'year'|'', updatedAt }
const K_IMPORTANT = 'xj_web_important';
function listImportant() {
  const arr = LS.get(K_IMPORTANT, []);
  return Array.isArray(arr) ? arr : [];
}
function saveImportant(it) {
  const arr = listImportant();
  const i = arr.findIndex(x => x.id === it.id);
  if (i >= 0) arr[i] = it; else arr.push(it);
  if (!LS.set(K_IMPORTANT, arr)) toast('本机存储不可用（隐私模式或空间已满），重要日期未保存');
}
function deleteImportant(id) { LS.set(K_IMPORTANT, listImportant().filter(x => x.id !== id)); }
function iid() { return 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

// 农历 → 公历（交给 lunar-javascript；不存在的闰月/越界日期直接抛错 → 返回 null，不猜日期）
function lunarToSolar(ly, lm, ld, isLeap) {
  const L = window.LJ && window.LJ.Lunar;
  if (!L || !ly || !lm || !ld) return null;
  try {
    const s = L.fromYmd(ly, isLeap ? -Math.abs(lm) : Math.abs(lm), ld).getSolar();
    return new Date(s.getYear(), s.getMonth() - 1, s.getDay());
  } catch (e) { return null; }
}

// 距今天数：item.lunar 时按农历换算（repeat='year' 按每年重复算）；无效日期返回 null
function daysUntil(dateStr, item) {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let target;
  if (item && item.lunar) {
    const parts = String(dateStr).split('-').map(x => parseInt(x, 10));
    if (parts.length !== 3 || isNaN(parts[1]) || isNaN(parts[2])) return null;
    const leap = !!item.leap;
    const y = today.getFullYear();
    let solar = lunarToSolar(y, parts[1], parts[2], leap);
    if (!solar || (item.repeat === 'year' && solar < today)) solar = lunarToSolar(y + 1, parts[1], parts[2], leap);
    if (!solar) return null;
    target = new Date(solar.getFullYear(), solar.getMonth(), solar.getDate());
  } else {
    target = new Date(dateStr + 'T00:00:00');
    if (item && item.repeat === 'year') {
      const y = today.getFullYear();
      target.setFullYear(y);
      target.setHours(0, 0, 0, 0);
      if (target < today) target.setFullYear(y + 1);
    }
    target.setHours(0, 0, 0, 0);
  }
  if (isNaN(target.getTime())) return null;
  return Math.round((target - today) / 86400000);
}
function importantDayText(d) {
  if (d === null || d === undefined) return '日期无效';
  if (d === 0) return '今天';
  if (d === 1) return '明天';
  if (d === -1) return '昨天';
  return d > 0 ? d + ' 天后' : '已过 ' + (-d) + ' 天';
}

/* ---------------- 引擎封装（薄包装，零算法改动） ---------------- */
function computeDL(date, qType) {
  const bz = Lunar.getBaZi(date);
  const yj = Lunar.getYueJiang(date, settings.yueJiang);
  const sc = Lunar.getShiChen(date);
  const ke = DaLiuRen.qiKe(date, bz, yj.zhiIdx, sc.index, {
    questionType: qType, guiRenMode: settings.dlGuiRen, sheHaiMode: settings.dlSheHai
  });
  const plain = DaLiuRen.plainLang(ke, qType);
  return { name: '大六壬', date, ke, plain, baZi: bz, yj, sc };
}
async function computeMethod(name, date, qType) {
  await ensureVendor(name);
  if (name === '大六壬') return computeDL(date, qType);
  if (name === '梅花易数') return ShuShu.compute('梅花易数', date);
  if (name === '小六壬') return ShuShu.compute('小六壬', { date, questionType: qType });
  if (name === '六爻') return ShuShu.compute('六爻', date);
  if (name === '塔罗') return ShuShu.compute('塔罗', { date, spread: 'three', tarotReverse: settings.tarotReverse });
  if (name === '奇门遁甲') return ShuShu.compute('奇门遁甲', { date, questionType: qType });
  return null;
}
function tendOf(t) {
  if (t === '宜主动') return { cls: 'good', txt: t };
  if (t === '宜谨慎') return { cls: 'warn', txt: t };
  if (t === '宜速决' || t === '宜等待') return { cls: 'wait', txt: t };
  if (t === '不可用') return { cls: 'na', txt: t };
  return { cls: 'calm', txt: t || '宜观察' };
}
function compOK(r) { return r && r.plain && !r.error && !(r.result && r.result.error); }

/* ---------------- 全局状态 ---------------- */
const app = $('#app');
const view = $('#view');
const boardInner = $('#boardInner');
// rt：此刻时课缓存，跨时辰即失效
let rt = null, homeCastDate = null;
function rtKey(d) { const sc = Lunar.getShiChen(d); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate() + '#' + sc.index; }
function buildRt(d) {
  const now = d || new Date();
  const bz = Lunar.getBaZi(now);
  const lunar = Lunar.solarToLunar(now);
  const jq = Lunar.currentNextJieQi(now);
  const hl = Huangli.getDayYiJi(bz.month.zhiIdx, bz.day.zhiIdx);
  const zs = Huangli.getDayZhiShen(bz.month.zhiIdx, bz.day.zhiIdx);
  const cs = Huangli.getChongSha(bz.day.zhiIdx);
  const dl = computeDL(now, '其他');
  // 内置小法门即时可算；大库法门等用户点胶囊再懒加载
  const others = {};
  try { others['梅花易数'] = { status: 'ready', comp: ShuShu.compute('梅花易数', now) }; } catch (e) { others['梅花易数'] = { status: 'error' }; }
  try { others['小六壬'] = { status: 'ready', comp: ShuShu.compute('小六壬', { date: now, questionType: '其他' }) }; } catch (e) { others['小六壬'] = { status: 'error' }; }
  ['六爻', '塔罗', '奇门遁甲'].forEach(n => { others[n] = { status: 'idle' }; });
  return {
    key: rtKey(now), date: now, bz, lunar, jq, hl, zs, cs, dl, others,
    current: '大六壬'
  };
}
function getRt() {
  const date = homeCastDate || new Date();
  if (!rt || rt.key !== rtKey(date)) rt = buildRt(date);
  return rt;
}
// 案例页各自的法门结果缓存：caseId → {name:{status,comp}}
const caseCache = {};
// 案例页判断表单的草稿落盘钩子：切页 / 刷新前调用，避免输入丢失
let _flushPlan = null;

/* ---------------- 吐司 / 模态 ---------------- */
let toastTimer = null;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
}
function fallbackCopy(text, done) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); done(); } catch (e) { toast('复制失败，请手动选择文本'); }
  ta.remove();
}
function copyText(text, okMsg) {
  const done = () => toast(okMsg || '已复制');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}
function openModal(html) {
  const root = $('#modalRoot');
  root.innerHTML = '<div class="modal-bg"></div><div class="modal">' + html + '</div>';
  root.classList.add('show');
  const box = $('.modal', root);
  if (box) {
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const h3 = $('h3', box);
    if (h3) { if (!h3.id) h3.id = 'modalTitle'; box.setAttribute('aria-labelledby', h3.id); }
  }
  const close = () => { root.classList.remove('show'); root.innerHTML = ''; };
  $('.modal-bg', root).onclick = close;
  const c = $('.modal-close', root); if (c) c.onclick = close;
  return { root, close };
}
function confirmModal(title, text, okText, onOk) {
  const m = openModal(
    '<h3>' + esc(title) + '</h3><p>' + esc(text) + '</p>' +
    '<div class="modal-foot"><button class="btn ghost" data-act="no">取消</button>' +
    '<button class="btn primary" data-act="yes">' + esc(okText) + '</button></div>'
  );
  $('[data-act=no]', m.root).onclick = m.close;
  $('[data-act=yes]', m.root).onclick = () => { m.close(); onOk(); };
}

/* ---------------- 动效：墨滴涟漪 / 分数滚动 ---------------- */
const noMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion:reduce)').matches);
// 全局委托：可点控件按下时在落点洇开一滴墨（fixed 挂 body，宿主无需定位）
document.addEventListener('pointerdown', e => {
  if (noMotion()) return;
  const t = e.target.closest && e.target.closest('button,.chip,.m-cap,.nav-item,.recent-item');
  if (!t || t.disabled) return;
  const r = t.getBoundingClientRect();
  const d = Math.max(r.width, r.height) * 2.1;
  const rip = document.createElement('span');
  rip.className = 'ink-rip';
  rip.style.cssText = 'width:' + d + 'px;height:' + d + 'px;left:' + (e.clientX - d / 2) + 'px;top:' + (e.clientY - d / 2) + 'px';
  document.body.appendChild(rip);
  rip.addEventListener('animationend', () => rip.remove());
  setTimeout(() => rip.remove(), 900);
}, { passive: true });
/* ---------------- 右栏：盘面抽屉 ---------------- */
// 抽屉收起时必须 inert：否则键盘焦点与读屏仍会进到看不见的侧栏 / 盘面里
function setInert(el, on) {
  if (!el) return;
  if (on) el.setAttribute('inert', ''); else el.removeAttribute('inert');
}
function syncInert() {
  setInert($('#rail'), app.classList.contains('rail-hidden'));
  setInert($('#board'), !app.classList.contains('board-open'));
}
function openBoard(html) {
  boardInner.innerHTML = html;
  // 重触发"展卷"动画：先摘 class、强制回流、再挂回
  boardInner.classList.remove('in');
  void boardInner.offsetWidth;
  boardInner.classList.add('in');
  app.classList.add('board-open');
  $('#board').setAttribute('aria-hidden', 'false');
  syncInert();
  const c = $('.board-close', boardInner);
  if (c) c.onclick = closeBoard;
  if (window.Fx) Fx.enhance(boardInner);
}
function closeBoard() {
  app.classList.remove('board-open');
  $('#board').setAttribute('aria-hidden', 'true');
  syncInert();
}
function boardHead(title) {
  return '<div class="board-h"><h3>' + esc(title) + '</h3>' +
    '<button class="board-close" aria-label="关闭盘面"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 6l12 12M18 6 6 18"/></svg></button></div>';
}

/* 大六壬完整盘面 */
function dlBoard(comp) {
  const ke = comp.ke, ZHI = Lunar.ZHI;
  const tjJi = DaLiuRen.TJ_JI;
  let h = boardHead('大六壬盘面');

  // 天地盘（旋转式盘）
  h += '<div class="b-sec"><h4>天地盘 · 月将加时</h4>' + shipanHTML(ke) + '</div>';

  // 四课（一→四）
  const lnames = ['日干', '干阴', '日支', '支阴'];
  h += '<div class="b-sec"><h4>四课</h4><div class="lessons">';
  ke.lessons.forEach((l, i) => {
    h += '<div class="lesson"><div class="l-up">' + ZHI[l.up] + '</div>' +
      '<div class="l-tj">' + esc(l.upTJ) + '</div>' +
      '<div class="l-down">' + esc(l.downLabel) + '</div>' +
      '<div class="l-name">' + lnames[i] + '</div></div>';
  });
  h += '</div></div>';

  // 三传
  const sc = ke.sanChuan;
  const rows = [['初传', sc.chu], ['中传', sc.zhong], ['末传', sc.mo]];
  h += '<div class="b-sec"><h4>三传</h4><div class="chuans">';
  rows.forEach(([lab, c]) => {
    const ji = tjJi[c.tj];
    const cls = ji > 0 ? 'ji' : (ji < 0 ? 'xiong' : '');
    h += '<div class="chuan ' + cls + '"><span class="c-lab">' + lab + '</span>' +
      '<span class="c-zhi">' + c.zhi + '</span>' +
      '<span class="c-tj">' + esc(c.tj) + (ji > 0 ? ' · 吉' : ji < 0 ? ' · 凶' : ' · 平') + '</span>' +
      (ke.kongWang.includes(c.idx) ? '<span class="c-kong">空亡</span>' : '') +
      '<span class="c-wx">' + esc(c.wx) + '</span></div>';
  });
  h += '</div><div class="chuan-method">发用：' + esc(sc.method) + (ke.isFuYin ? ' · 伏吟' : '') + (ke.isFanYin ? ' · 返吟' : '') + '</div></div>';

  // 基本信息
  h += '<div class="b-sec"><h4>课体</h4><dl class="kv">' +
    kvRow('月将', ke.yueJiang.zhi + '（' + ke.yueJiang.wx + '）') +
    kvRow('占时', comp.sc.name + ' ' + comp.sc.range) +
    kvRow('贵人', ke.guiRen.label + ' · ' + ke.guiRen.zhi + '（乘' + ZHI[ke.tianPan[ke.guiRen.idx]] + '）') +
    kvRow('空亡', ZHI[ke.kongWang[0]] + ZHI[ke.kongWang[1]]) +
    (ke.leishenName ? kvRow('类神', esc(ke.leishenName) + ' · 乘' + ZHI[ke.leishenShen] + (ke.kongWang.includes(ke.leishenShen) ? '（落空）' : '')) : '') +
    kvRow('干支', ke.baZi.day.gz + '日') +
    '</dl></div>';

  // 格局
  if (ke.geju && ke.geju.length) {
    h += '<div class="b-sec"><h4>格局</h4><div class="tag-row">' +
      ke.geju.map(g => '<span class="b-tag gold">' + esc(g) + '</span>').join('') + '</div></div>';
  }
  // 神煞：引擎返回 {yima,taohua,huagai,taiSui,yueJian}
  const SS_LABELS = { yima: '驿马', taohua: '桃花', huagai: '华盖', taiSui: '太岁', yueJian: '月建' };
  const ss = [];
  if (ke.shenSha && typeof ke.shenSha === 'object') {
    Object.keys(SS_LABELS).forEach(k => {
      const v = ke.shenSha[k];
      if (v && v !== '—') ss.push(SS_LABELS[k] + ' ' + v);
    });
  }
  if (ss.length) {
    h += '<div class="b-sec"><h4>神煞</h4><div class="tag-row">' +
      ss.map(s => '<span class="b-tag">' + esc(s) + '</span>').join('') + '</div></div>';
  }
  openBoard(h);
}
function kvRow(k, v) { return '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>'; }

/* 其他法门盘面要点 */
function genericBoard(name, comp) {
  const r = comp.result;
  let h = boardHead(name + ' · 盘面要点');
  if (!r || r.error) { h += '<p class="b-note">' + esc((r && r.error) || '该法门排盘库未就绪') + '</p>'; openBoard(h); return; }

  if (name === '梅花易数') {
    h += '<div class="b-sec">' + meihuaHTML(r) + '</div>';
    h += '<div class="b-sec"><dl class="kv">' +
      kvRow('本卦', r.guaName) + kvRow('上卦', r.up.n + '（' + r.up.attr + '·' + r.up.wx + '）') +
      kvRow('下卦', r.dn.n + '（' + r.dn.attr + '·' + r.dn.wx + '）') +
      kvRow('动爻', '第' + r.dongLine + '爻') +
      kvRow('体卦', r.tiGua.n + '（' + r.tiGua.wx + '）') +
      kvRow('用卦', r.yongGua.n + '（' + r.yongGua.wx + '）') +
      kvRow('体用', r.rel) +
      kvRow('互卦', r.huGua.name) + kvRow('变卦', r.bianGua.name) + '</dl></div>';
  } else if (name === '小六壬') {
    h += '<div class="b-sec"><h4>三宫</h4><div class="tag-row" style="margin-bottom:12px">' +
      r.positions.map(p => '<span class="b-tag gold">' + esc(p.k + ' · ' + p.v) + '</span>').join('') + '</div>' +
      '<dl class="kv">' +
      kvRow('时宫吉凶', r.detail.ji) + kvRow('时宫五行', r.detail.wx) +
      kvRow('时宫属性', r.detail.attr) + kvRow('三宫生克', r.chain) +
      kvRow('释义', r.detail.desc) + '</dl></div>';
  } else if (name === '六爻') {
    h += coinTossHTML(r);
    const ynames = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
    h += '<div class="b-sec"><dl class="kv">' +
      kvRow('本卦', r.benGua) + kvRow('变卦', r.bianGua) + kvRow('互卦', r.huGua) +
      kvRow('卦宫', r.palace + '（' + r.palaceWx + '）') +
      kvRow('世应', '世' + r.shiLine + ' / 应' + r.yingLine) +
      kvRow('动爻', (r.dongPositions && r.dongPositions.length) ? '第' + r.dongPositions.join('、') + '爻' : '无动爻') +
      kvRow('用神', (r.yongShen.target || '—') + (r.yongShen.yao ? ' · ' + r.yongShen.yao.liuQin + r.yongShen.yao.gz : '')) +
      kvRow('空亡', (r.kongWang || '—')) + kvRow('月破', r.yuePo.zhi) +
      kvRow('日辰', r.dayGz) + '</dl></div>';
    h += '<div class="b-sec"><h4>六爻纳甲</h4><div class="yao-row">' +
      r.yaos.map((y, i) => '<div class="yao' + (y.dong ? ' dong' : '') + '">' +
        '<span class="y-n">' + ynames[i] + '</span>' +
        '<span class="y-gz">' + esc(y.gz) + '</span>' +
        '<span class="y-rest">' + esc([y.liuQin, y.liuShou, y.isShi ? '世' : '', y.isYing ? '应' : ''].filter(Boolean).join(' · ')) + '</span>' +
        (y.dong ? '<span class="y-dong">动</span>' : '') + '</div>').join('') +
      '</div></div>';
  } else if (name === '塔罗') {
    h += '<div class="b-sec"><h4>' + esc(r.spreadName || '韦特牌阵') + ' · ' + r.cards.length + '张</h4></div>';
    h += tarotDeckBoard(r.cards);
  } else {
    // 奇门等：防御式取标量
    const rows = [];
    const info = r.info || {};
    Object.keys(info).slice(0, 16).forEach(k => {
      const v = info[k];
      if (typeof v === 'string' || typeof v === 'number') rows.push(kvRow(k, v));
    });
    if (r.targetName) rows.push(kvRow('用神', r.targetName));
    if (r.relation) rows.push(kvRow('关系', r.relation));
    h += '<div class="b-sec"><dl class="kv">' + rows.join('') + '</dl></div>';
  }
  openBoard(h);
}

/* ---------------- 中央阅读块（白话优先，各法门共用） ---------------- */
function readingBlock(name, comp) {
  if (!compOK(comp)) {
    return '<div class="reading-head"><span class="method-title">' + esc(name) + '</span>' +
      tendBadge('不可用') + '</div>' +
      '<p class="verdict">该法门此刻未能起盘。</p>' +
      '<p class="b-note">' + esc((comp && (comp.error || (comp.result && comp.result.error))) || '排盘库加载失败，请稍后重试') + '</p>';
  }
  const p = comp.plain;
  const t = tendOf(p.tendency);
  // 「倾向」二字是定语，不是判决：这是这套体系的说法，不是对现实的判定
  let h = '<div class="reading-head"><span class="method-title">' + esc(name) + '</span>' +
    '<span class="tend-k">传统倾向</span>' +
    '<span class="tend ' + t.cls + '">' + esc(t.txt) + '</span></div>';
  h += '<p class="verdict">' + esc(p.state) + '</p>';
  h += '<div class="acts">' +
    '<div class="act-col do"><h4>宜</h4><ul>' + (p.doAct || []).slice(0, 4).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' +
    '<div class="act-col dont"><h4>忌</h4><ul>' + (p.dontAct || []).slice(0, 4).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' +
    '</div>';
  const sigs = (p.signals || []).slice(0, 5);
  if (p.env) sigs.push(p.env);
  if (sigs.length) {
    h += '<div class="signals">' + sigs.slice(0, 6).map((s, i) =>
      '<div class="signal"><span class="sig-k">' + (i === sigs.length - 1 && p.env && s === p.env ? '处境' : '观察') + '</span><span>' + esc(s) + '</span></div>'
    ).join('') + '</div>';
  }
  // 法门专属实景盘面（式盘 / 三卦 / 真牌 / 铜钱）
  if (name === '大六壬' && comp.ke) h += '<div class="read-shipan">' + shipanHTML(comp.ke) + '</div>';
  if (name === '梅花易数' && comp.result && comp.result.up) h += meihuaHTML(comp.result);
  if (name === '塔罗' && comp.result && Array.isArray(comp.result.cards)) h += tarotSpreadHTML(comp.result.cards);
  if (name === '六爻' && comp.result && Array.isArray(comp.result.yaos)) h += coinTossHTML(comp.result);
  h += '<div class="read-actions"><button class="btn primary" data-board="' + esc(name) + '">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5h16M4 12h16M4 19h10"/></svg>展开盘面</button></div>';
  return h;
}
function tendBadge(t) { const x = tendOf(t); return '<span class="tend ' + x.cls + '">' + esc(x.txt) + '</span>'; }

/* ---------------- 塔罗 · 韦特真牌 ---------------- */
const TAROT_DIR = 'assets/tarot/';
function tarotSpreadHTML(cards) {
  return '<div class="spread">' + cards.map((c, i) =>
    '<div class="rcard" data-board="塔罗" role="button" tabindex="0" title="点击展开盘面">' +
      '<div class="rc-inner">' +
        '<div class="rc-side rc-side-back"></div>' +
        '<div class="rc-side rc-side-face' + (c.reverse ? ' rev' : '') + '">' +
          (c.reverse ? '<span class="rc-ribbon">逆位</span>' : '') +
          '<img loading="' + (i === 0 ? 'eager' : 'lazy') + '" src="' + TAROT_DIR + esc(c.id) + '.jpg" alt="' + esc(c.name) + '" ' +
          'onerror="this.parentNode.classList.add(\'img-miss\')">' +
          '<div class="rc-fallback">' + esc(c.name) + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="rc-cap"><div class="rc-pos">' + esc(c.pos) + '</div>' +
      '<div class="rc-nm' + (c.reverse ? ' rev' : '') + '">' + esc(c.name) + (c.reverse ? ' · 逆' : ' · 正') + '</div>' +
      '<div class="rc-mn">' + esc(c.meaning) + '</div></div>' +
    '</div>').join('') + '</div>';
}
function tarotDeckBoard(cards) {
  return '<div class="b-sec"><h4>' + esc(cards.length) + ' 张韦特牌</h4><div class="taro-deck">' +
    cards.map(c =>
      '<div class="tf-row"><div class="tf-img' + (c.reverse ? ' rev' : '') + '">' +
      '<img loading="lazy" src="' + TAROT_DIR + esc(c.id) + '.jpg" alt="' + esc(c.name) + '" ' +
      'onerror="this.style.display=\'none\'"></div>' +
      '<div class="tf-main"><div class="tf-pos">' + esc(c.pos) + '</div>' +
      '<div class="tf-nm' + (c.reverse ? ' rev' : '') + '">' + esc(c.name) + (c.reverse ? ' · 逆位' : ' · 正位') + '</div>' +
      '<div class="tf-mn">' + esc(c.meaning) + '</div></div></div>').join('') +
    '</div></div>';
}

/* ---------------- 六爻 · 乾隆通宝 ---------------- */
const COIN_ZI = 'assets/coins/obverse.jpg';
const COIN_BEI = 'assets/coins/reverse.jpg';
// 爻值 6老阴 7少阳 8少阴 9老阳；0=字面(乾隆通宝) 1=背面(光背)
const YAO_COINS = { 6: [0, 0, 0], 7: [0, 0, 1], 8: [0, 1, 1], 9: [1, 1, 1] };
const YAO_NAMES = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
const YAO_LABEL = { 6: '老阴', 7: '少阳', 8: '少阴', 9: '老阳' };
function coinTossHTML(r) {
  let h = '<div class="coin-toss">' +
    '<button class="ct-replay" data-replay type="button">重摇</button>' +
    '<div class="ct-rows">';
  r.yaos.forEach((y, i) => {
    const faces = YAO_COINS[y.val] || [0, 0, 0];
    h += '<div class="ct-row"><span class="ct-lab">' + YAO_NAMES[i][0] + '</span><div class="ct-coins">' +
      faces.map(f => '<span class="coin3d" style="--tail:' + (f ? 180 : 0) + 'deg"><i class="c-zi"></i><i class="c-bei"></i></span>').join('') +
      '</div><div class="ct-bar"><div class="ct-line' + (y.yang ? '' : ' broken') + (y.dong ? ' moving' : '') + '"></div>' +
      '<span class="ct-meta"><b>' + YAO_LABEL[y.val] + '</b>' + (y.dong ? ' · 动' : '') + '　' + esc(y.gz) + '</span></div></div>';
  });
  h += '</div><div class="ct-foot"><span>三字老阴 · 两字一背少阳 · 一字两背少阴 · 三背老阳</span>' +
    '<span>' + esc(r.benGua) + ' → ' + esc(r.bianGua) + '</span></div></div>';
  return h;
}

/* ---------------- 品牌徽标：天圆地方式盘印 ---------------- */
function brandMark() {
  let ticks = '';
  for (let b = 0; b < 12; b++) {
    const a = (b - 6) * Math.PI / 6;
    const card = b === 0 || b === 3 || b === 6 || b === 9;
    const r1 = card ? 15.6 : 17.2, r2 = 19.6;
    ticks += '<line' + (card ? ' class="bm-card"' : '') +
      ' x1="' + (24 + r1 * Math.sin(a)).toFixed(2) + '" y1="' + (24 - r1 * Math.cos(a)).toFixed(2) +
      '" x2="' + (24 + r2 * Math.sin(a)).toFixed(2) + '" y2="' + (24 - r2 * Math.cos(a)).toFixed(2) + '"/>';
  }
  return '<svg class="bm" viewBox="0 0 48 48" fill="none" aria-hidden="true">' +
    '<circle class="bm-ring" cx="24" cy="24" r="20.4"/>' + ticks +
    '<rect class="bm-dia" x="13.4" y="13.4" width="21.2" height="21.2" rx="2.6" transform="rotate(45 24 24)"/>' +
    '<circle class="bm-dot" cx="24" cy="24" r="2.1"/></svg>';
}

/* ---------------- 大六壬 · 天地式盘 ---------------- */
let _shipanSeq = 0;
function shipanHTML(ke, opts) {
  opts = opts || {};
  const demo = !!opts.demo, compact = !!opts.compact;
  const animate = opts.animate !== false;
  const layer = n => ' class="sp-layer" data-layer="' + n + '"';
  const C = 180;
  const sid = 'sp' + (++_shipanSeq);
  const Z = Lunar.ZHI;
  const off = ((ke.offset % 12) + 12) % 12;
  const rot = ((12 - off) % 12) * 30;
  const kong = ke.kongWang || [];
  const xy = (b, r) => {
    const a = (b - 6) * Math.PI / 6;
    return [(C + r * Math.sin(a)).toFixed(1), (C - r * Math.cos(a)).toFixed(1)];
  };
  const defs = '<defs>' +
    '<radialGradient id="' + sid + '-face" cx="36%" cy="28%" r="78%">' +
      '<stop offset="0" stop-color="var(--plate-face-hi)"/><stop offset=".58" stop-color="var(--plate-face)"/>' +
      '<stop offset="1" stop-color="var(--plate-face-lo)"/></radialGradient>' +
    '<linearGradient id="' + sid + '-rim" x1="0%" y1="0%" x2="100%" y2="100%">' +
      '<stop offset="0" stop-color="var(--plate-rim-hi)"/><stop offset=".32" stop-color="var(--plate-rim)"/>' +
      '<stop offset=".68" stop-color="var(--plate-rim-lo)"/><stop offset="1" stop-color="var(--plate-rim-hi)"/></linearGradient>' +
    '<linearGradient id="' + sid + '-edge" x1="18%" y1="0%" x2="82%" y2="100%">' +
      '<stop offset="0" stop-color="var(--plate-rim-hi)"/><stop offset=".38" stop-color="var(--plate-rim)"/>' +
      '<stop offset=".72" stop-color="var(--plate-rim-lo)"/><stop offset="1" stop-color="var(--plate-rim)"/></linearGradient>' +
    '<radialGradient id="' + sid + '-heaven" cx="42%" cy="34%" r="72%">' +
      '<stop offset="0" stop-color="var(--plate-heaven-hi)" stop-opacity="0"/>' +
      '<stop offset=".56" stop-color="var(--plate-heaven)" stop-opacity=".08"/>' +
      '<stop offset=".84" stop-color="var(--plate-heaven)" stop-opacity=".62"/>' +
      '<stop offset="1" stop-color="var(--plate-heaven-lo)" stop-opacity=".28"/></radialGradient>' +
    '<radialGradient id="' + sid + '-hub" cx="36%" cy="28%" r="76%">' +
      '<stop offset="0" stop-color="var(--plate-hub-hi)"/><stop offset="1" stop-color="var(--plate-hub-lo)"/></radialGradient>' +
    '<filter id="' + sid + '-shadow" x="-30%" y="-30%" width="160%" height="170%">' +
      '<feDropShadow dx="0" dy="8" stdDeviation="7" flood-color="var(--plate-shadow)" flood-opacity=".34"/></filter>' +
    '</defs>';
  let ticks = '', pins = '';
  for (let i = 0; i < 96; i++) {
    const major = i % 8 === 0;
    const [x1, y1] = xy(i / 8, major ? 160 : 165);
    const [x2, y2] = xy(i / 8, 171);
    ticks += '<line class="sp-tick' + (major ? ' major' : '') + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>';
  }
  [45, 135, 225, 315].forEach(deg => {
    const [x, y] = xy(deg / 30, 166);
    pins += '<circle class="sp-pin" cx="' + x + '" cy="' + y + '" r="1.8"/>';
  });
  // 外盘：地盘十二支（固定）
  let earth = '';
  for (let b = 0; b < 12; b++) {
    const [x, y] = xy(b, 153);
    earth += '<text class="sp-e' + (b % 3 === 0 ? ' card' : '') + (kong.includes(b) ? ' kong' : '') +
      '" x="' + x + '" y="' + y + '">' + Z[b] + '</text>';
  }
  // 内盘：天盘十二支 + 天将（整体旋转移加正时）
  let tian = '';
  for (let b = 0; b < 12; b++) {
    const [x1, y1] = xy(b, 123);
    const [x2, y2] = xy(b, 103);
    tian += '<text class="sp-t" x="' + x1 + '" y="' + y1 + '">' + Z[b] + '</text>' +
      '<text class="sp-j" x="' + x2 + '" y="' + y2 + '">' + esc(ke.tjByShen[b] || '') + '</text>';
  }
  // 扇区
  const wedge = (p, rIn, rOut, half, cls) => {
    const a0 = (p - 6) * Math.PI / 6 - half * Math.PI / 180;
    const a1 = (p - 6) * Math.PI / 6 + half * Math.PI / 180;
    const pnt = (a, r) => [(C + r * Math.sin(a)).toFixed(1), (C - r * Math.cos(a)).toFixed(1)];
    const [x0, y0] = pnt(a0, rOut), [x1, y1] = pnt(a1, rOut);
    const [x2, y2] = pnt(a1, rIn), [x3, y3] = pnt(a0, rIn);
    return '<path class="' + cls + '" d="M' + x0 + ' ' + y0 + ' A' + rOut + ' ' + rOut + ' 0 0 1 ' + x1 + ' ' + y1 +
      ' L' + x2 + ' ' + y2 + ' A' + rIn + ' ' + rIn + ' 0 0 0 ' + x3 + ' ' + y3 + ' Z"/>';
  };
  // 标记汇聚到宫位（贵人/初/中/末可能同宫）
  const palaceOf = b => (b - off + 12) % 12;
  const marks = new Map();
  const addMark = (p, ch, cls, wedgeCls) => {
    if (!marks.has(p)) marks.set(p, { chips: [], wedge: null });
    const m = marks.get(p);
    m.chips.push({ ch, cls });
    if (!m.wedge) m.wedge = wedgeCls;
  };
  addMark(ke.guiRen.idx, ke.guiRen.label === '昼贵' ? '贵昼' : '贵夜', 'chip-gui', 'sp-w-gui');
  const sc = ke.sanChuan;
  addMark(palaceOf(sc.chu.idx), '初', 'chip-chu', 'sp-w-chu');
  addMark(palaceOf(sc.zhong.idx), '中', 'chip-zhong', 'sp-w-zhong');
  addMark(palaceOf(sc.mo.idx), '末', 'chip-mo', 'sp-w-mo');
  let wedges = '', chips = '';
  marks.forEach((m, p) => {
    if (m.wedge) wedges += wedge(p, 88, 139, 13.5, 'sp-w ' + m.wedge);
    const [x, y] = xy(p, 68);
    const clsRank = { 'chip-gui': 0, 'chip-chu': 1, 'chip-zhong': 2, 'chip-mo': 3 };
    m.chips.sort((a, b) => clsRank[a.cls] - clsRank[b.cls]);
    const ch = m.chips.map(c => c.ch).join('');
    const main = m.chips[0].cls;
    chips += '<g class="sp-chip ' + main + (ch.length > 1 ? ' two' : '') + '"><circle cx="' + x + '" cy="' + y + '" r="' +
      (ch.length > 1 ? 13 : 11) + '"/><text x="' + x + '" y="' + y + '">' + esc(ch) + '</text></g>';
  });
  // 四课上神：盘缘小点；演示模式同时画出上下神连线
  let lessonLines = '', lessonDots = '';
  ke.lessons.forEach((l, i) => {
    const [x, y] = xy(palaceOf(l.up), 89);
    const [dx, dy] = xy(palaceOf(l.down), 89);
    lessonLines += '<line class="sp-link" x1="' + dx + '" y1="' + dy + '" x2="' + x + '" y2="' + y + '"/>';
    lessonDots += '<circle class="sp-ldot" cx="' + x + '" cy="' + y + '" r="2.4"><title>' +
      ['日干课', '干阴课', '日支课', '支阴课'][i] + ' 上神' + Z[l.up] + ' ' + esc(l.upTJ || '') + '</title></circle>';
  });
  const zhanShi = (ke.yueJiang.idx - off + 12) % 12;
  const guiPalace = ke.guiRen.idx;
  const lessonStrip = ke.lessons.map((l, i) =>
    '<div class="lr-lesson-cell"><span>第' + (i + 1) + '课 · ' + esc(l.role || '') + '</span><b>' + Z[l.up] +
      '<i>' + esc(l.upTJ || '—') + '</i></b><em>下神 ' + Z[l.down] + ' ' + esc(l.downLabel || '') + '</em></div>').join('');
  const shenSha = [
    ['驿马', ke.shenSha && ke.shenSha.yima], ['桃花', ke.shenSha && ke.shenSha.taohua],
    ['华盖', ke.shenSha && ke.shenSha.huagai], ['太岁', ke.shenSha && ke.shenSha.taiSui],
    ['月建', ke.shenSha && ke.shenSha.yueJian]
  ].filter(x => x[1]).map(x => esc(x[0]) + ' ' + esc(x[1])).join(' · ');

  return '<div class="shipan-wrap' + (demo ? ' sp-demo' : '') + (compact ? ' sp-compact' : '') + (animate ? ' sp-animate' : '') + '"' +
    ' data-sp-focus="all"' + (demo ? ' data-sp-demo' : '') + '>' +
    '<div class="shipan-stage" tabindex="0" role="button" aria-describedby="' + sid + '-help" aria-label="操作六壬盘：拖动或方向键旋转，点按或回车切换查看状态">' +
    '<svg class="shipan" viewBox="0 0 360 360" role="img" aria-label="大六壬六壬盘：月将' + esc(ke.yueJiang.zhi) +
      '，占时' + esc(Z[zhanShi]) + '，三传' + esc(sc.chu.zhi + sc.zhong.zhi + sc.mo.zhi) + '">' +
    defs +
    '<g' + layer(1) + '>' +
      '<circle class="sp-base-depth" cx="180" cy="191" r="175" fill="url(#' + sid + '-edge)"/>' +
      '<circle class="sp-base" cx="180" cy="186" r="175"/>' +
      '<circle class="sp-rim-edge" cx="180" cy="180" r="175" fill="url(#' + sid + '-rim)"/>' +
      '<circle class="sp-rim-glint" cx="180" cy="180" r="172" transform="rotate(-58 180 180)"/>' +
      '<circle class="sp-face" cx="180" cy="180" r="160" fill="url(#' + sid + '-face)"/>' +
      '<circle class="sp-bevel-lo" cx="180" cy="180" r="162"/>' +
      '<circle class="sp-bevel-hi" cx="180" cy="180" r="157"/>' +
      ticks + pins +
      '<circle class="sp-r outer" cx="180" cy="180" r="172"/><circle class="sp-r soft" cx="180" cy="180" r="140"/>' +
      earth +
      '<circle class="sp-r soft" cx="180" cy="180" r="86"/>' +
      '<circle class="sp-hub-depth" cx="180" cy="184" r="82"/>' +
      '<circle class="sp-hub" cx="180" cy="180" r="82" fill="url(#' + sid + '-hub)"/>' +
      '<circle class="sp-hub-ring" cx="180" cy="180" r="76"/>' +
      '<circle class="sp-hub-inner" cx="180" cy="180" r="70"/>' +
      '<text class="sp-cap" x="180" y="160">月将加时</text>' +
      '<text class="sp-main" x="180" y="186"><tspan class="clay">' + esc(ke.yueJiang.zhi) + '将</tspan>' +
      '<tspan class="sp-plus"> 加 </tspan><tspan>' + Z[zhanShi] + '时</tspan></text>' +
      '<text class="sp-sub" x="180" y="206">' + esc(ke.guiRen.label) + ' · ' + (ke.isFuYin ? '伏吟' : ke.isFanYin ? '返吟' : '移宫') + '</text>' +
    '</g>' +
    '<g' + layer(2) + '><g class="tp-rot" style="--rot:' + rot + 'deg">' +
      '<circle class="sp-heaven-side" cx="180" cy="187" r="139"/>' +
      '<circle class="sp-heaven-edge" cx="180" cy="184" r="139"/>' +
      '<circle class="sp-heaven-face" cx="180" cy="180" r="139" fill="url(#' + sid + '-heaven)"/>' +
      '<circle class="sp-heaven-ring" cx="180" cy="180" r="132"/>' +
      '<circle class="sp-heaven-glint" cx="180" cy="180" r="136" transform="rotate(-72 180 180)"/>' + tian + '</g></g>' +
    '<g' + layer(3) + '>' + wedge(guiPalace, 88, 139, 13.5, 'sp-w sp-w-gui') + '</g>' +
    '<g' + layer(4) + '>' + lessonLines + lessonDots + '</g>' +
    '<g' + layer(5) + '>' + wedges + chips + '</g>' +
    '</svg>' +
    '</div>' +
    '<div class="sp-console"><div class="sp-tools"><button class="sp-tool" type="button" data-sp-view aria-pressed="false">平面视图</button>' +
      '<button class="sp-tool" type="button" data-sp-reset>重置视角</button>' +
      '<span class="sp-focus-readout" data-sp-focus-readout aria-live="polite">' + (demo ? '点按切换步骤' : '全盘') + '</span></div>' +
      '<p class="sp-help" id="' + sid + '-help">拖动旋转 · 点按' + (demo ? '切换步骤' : '切换查看状态') + ' · 方向键微调</p></div>' +
    (demo ? '<div class="lr-lesson-strip sp-layer" data-layer="4">' + lessonStrip + '</div>' +
      '<div class="sp-legend sp-layer" data-layer="6"><span><i class="lg gui"></i>贵人临宫</span><span><i class="lg chu"></i>初传</span>' +
      '<span><i class="lg zhong"></i>中传</span><span><i class="lg mo"></i>末传</span><span class="lk">空亡 ' + esc(kong.map(i => Z[i]).join(' ')) + '</span>' +
      '<span class="lk">' + esc(shenSha || '本课未列神煞') + '</span></div>' :
      '<div class="sp-legend"><span><i class="lg gui"></i>贵人临宫</span><span><i class="lg chu"></i>初传</span>' +
      '<span><i class="lg zhong"></i>中传</span><span><i class="lg mo"></i>末传</span><span class="lk">虚位为旬空</span></div>') +
    '</div>';
}

/* ---------------- 大六壬盘 · 直接操作 ---------------- */
const SP_FOCUS = [
  { key: 'all', label: '全盘', title: '总览天地盘、天将、四课与三传' },
  { key: 'plate', label: '天地盘', title: '地盘固定，天盘随月将加占时旋转' },
  { key: 'gui', label: '天将', title: '查看昼夜贵人落宫' },
  { key: 'lessons', label: '四课', title: '查看日干、干阴、日支、支阴四课' },
  { key: 'san', label: '三传', title: '查看初传、中传、末传' }
];
let _spDrag = null;
function spAngle(wrap, name, fallback) {
  const value = parseFloat(getComputedStyle(wrap).getPropertyValue(name));
  return Number.isFinite(value) ? value : fallback;
}
function spSyncViewButton(wrap) {
  const flat = wrap.classList.contains('sp-flat');
  const btn = wrap.querySelector('[data-sp-view]');
  if (!btn) return;
  btn.textContent = flat ? '立体视图' : '平面视图';
  btn.setAttribute('aria-pressed', String(flat));
}
function spSetFlat(wrap, flat) {
  wrap.classList.toggle('sp-flat', flat);
  spSyncViewButton(wrap);
}
function spResetView(wrap) {
  wrap.classList.remove('sp-flat');
  wrap.style.removeProperty('--plate-tilt-x');
  wrap.style.removeProperty('--plate-tilt-z');
  spSyncViewButton(wrap);
}
function spSetFocus(wrap, key) {
  const item = SP_FOCUS.find(x => x.key === key) || SP_FOCUS[0];
  wrap.dataset.spFocus = item.key;
  const readout = wrap.querySelector('[data-sp-focus-readout]');
  if (readout) { readout.textContent = item.label; readout.title = item.title; }
}
function spCycleFocus(wrap) {
  const index = SP_FOCUS.findIndex(x => x.key === wrap.dataset.spFocus);
  spSetFocus(wrap, SP_FOCUS[(index + 1) % SP_FOCUS.length].key);
}
function spTapPlate(wrap) {
  if (!wrap) return;
  if (wrap.hasAttribute('data-sp-demo') && _lrDemo && _lrDemo.root.contains(wrap)) {
    pauseLiuRenDemo();
    renderLiuRenStep(_lrDemo, _lrDemo.step >= 6 ? 1 : _lrDemo.step + 1);
    return;
  }
  spCycleFocus(wrap);
}
function spNudge(wrap, dx, dy) {
  const flat = wrap.classList.contains('sp-flat');
  const x = flat ? spAngle(wrap, '--plate-tilt-x', 9) : Math.max(-55, Math.min(55, spAngle(wrap, '--plate-tilt-x', 9) - dy));
  const z = spAngle(wrap, '--plate-tilt-z', -3) + dx;
  wrap.style.setProperty('--plate-tilt-x', x + 'deg');
  wrap.style.setProperty('--plate-tilt-z', z + 'deg');
}
document.addEventListener('pointerdown', e => {
  const stage = e.target.closest && e.target.closest('.shipan-stage');
  if (!stage || e.button !== 0) return;
  const wrap = stage.closest('.shipan-wrap');
  if (!wrap) return;
  if (wrap.hasAttribute('data-sp-demo') && _lrDemo && _lrDemo.root.contains(wrap)) pauseLiuRenDemo();
  _spDrag = {
    pointerId: e.pointerId, stage, wrap, x: e.clientX, y: e.clientY, moved: false,
    tiltX: spAngle(wrap, '--plate-tilt-x', 9), tiltZ: spAngle(wrap, '--plate-tilt-z', -3)
  };
  wrap.classList.add('sp-dragging');
  try { stage.setPointerCapture(e.pointerId); } catch (_) {}
  stage.focus({ preventScroll: true });
  e.preventDefault();
}, { passive: false });
document.addEventListener('pointermove', e => {
  if (!_spDrag || e.pointerId !== _spDrag.pointerId) return;
  const dx = e.clientX - _spDrag.x, dy = e.clientY - _spDrag.y;
  if (Math.hypot(dx, dy) > 4) _spDrag.moved = true;
  const z = _spDrag.tiltZ + dx * .35;
  const x = _spDrag.wrap.classList.contains('sp-flat') ? _spDrag.tiltX :
    Math.max(-55, Math.min(55, _spDrag.tiltX - dy * .25));
  _spDrag.wrap.style.setProperty('--plate-tilt-x', x + 'deg');
  _spDrag.wrap.style.setProperty('--plate-tilt-z', z + 'deg');
  e.preventDefault();
}, { passive: false });
function spEndDrag(e, tap) {
  if (!_spDrag || e.pointerId !== _spDrag.pointerId) return;
  const drag = _spDrag;
  _spDrag = null;
  drag.wrap.classList.remove('sp-dragging');
  try { drag.stage.releasePointerCapture(e.pointerId); } catch (_) {}
  if (tap && !drag.moved) spTapPlate(drag.wrap);
}
document.addEventListener('pointerup', e => spEndDrag(e, true));
document.addEventListener('pointercancel', e => spEndDrag(e, false));
document.addEventListener('click', e => {
  const wrap = e.target.closest && e.target.closest('.shipan-wrap');
  if (!wrap) return;
  if (e.target.closest('[data-sp-view]')) { spSetFlat(wrap, !wrap.classList.contains('sp-flat')); return; }
  if (e.target.closest('[data-sp-reset]')) { spResetView(wrap); return; }
  if (e.detail === 0 && e.target.closest('.shipan-stage')) spTapPlate(wrap);
});
document.addEventListener('keydown', e => {
  const stage = e.target.closest && e.target.closest('.shipan-stage');
  if (!stage) return;
  const wrap = stage.closest('.shipan-wrap');
  if (wrap.hasAttribute('data-sp-demo') && _lrDemo && _lrDemo.root.contains(wrap)) pauseLiuRenDemo();
  const step = e.shiftKey ? 15 : 5;
  let handled = true;
  if (e.key === 'ArrowLeft') spNudge(wrap, -step, 0);
  else if (e.key === 'ArrowRight') spNudge(wrap, step, 0);
  else if (e.key === 'ArrowUp') spNudge(wrap, 0, -step);
  else if (e.key === 'ArrowDown') spNudge(wrap, 0, step);
  else if (e.key === 'Enter' || e.key === ' ') spTapPlate(wrap);
  else if (e.key.toLowerCase() === 'f') spSetFlat(wrap, !wrap.classList.contains('sp-flat'));
  else if (e.key.toLowerCase() === 'r') spResetView(wrap);
  else handled = false;
  if (handled) { e.preventDefault(); e.stopImmediatePropagation(); }
});

/* ---------------- 大六壬 · 分步排盘演示 ---------------- */
let _lrDemo = null;
function liurenDemoSteps(comp) {
  const ke = comp.ke, Z = Lunar.ZHI;
  const bz = ke.baZi;
  const lessons = ke.lessons.map((l, i) =>
    '<div class="lr-step-lesson"><span>第' + (i + 1) + '课</span><b>' + Z[l.up] + ' ' + esc(l.upTJ || '—') + '</b><em>下神 ' + Z[l.down] + ' ' + esc(l.downLabel || '') + '</em></div>').join('');
  const transmissions = [ke.sanChuan.chu, ke.sanChuan.zhong, ke.sanChuan.mo].map((t, i) =>
    '<div class="lr-step-trans"><span>' + ['初传', '中传', '末传'][i] + '</span><b>' + t.zhi + '</b><em>' + esc(t.tj || '—') + ' · ' + esc(t.wx || '—') + '</em></div>').join('');
  const shenSha = [
    ['驿马', ke.shenSha && ke.shenSha.yima], ['桃花', ke.shenSha && ke.shenSha.taohua],
    ['华盖', ke.shenSha && ke.shenSha.huagai], ['太岁', ke.shenSha && ke.shenSha.taiSui],
    ['月建', ke.shenSha && ke.shenSha.yueJian]
  ].filter(x => x[1]).map(x => '<span>' + esc(x[0]) + ' <b>' + esc(x[1]) + '</b></span>').join('');
  return [
    {
      title: '先定起盘时间', tag: '定时',
      body: '<p>六壬盘不是固定图案。公历时间决定四柱、月将与占时，时间变了，天地盘、四课和三传都会跟着重排。</p>' +
        '<div class="lr-step-metrics"><span>公历<b>' + esc(fmtDT(new Date(comp.date))) + '</b></span><span>四柱<b>' + esc(bz.year.gz + ' ' + bz.month.gz + ' ' + bz.day.gz + ' ' + bz.hour.gz) + '</b></span></div>'
    },
    {
      title: '月将加到占时上', tag: '天地盘',
      body: '<p>地盘十二支固定不动；把月将加到占时所在宫位，天盘随之转位。盘面显示的是天地盘相差 <b>' + ke.offset + ' 宫</b>。</p>' +
        '<div class="lr-step-metrics"><span>月将<b>' + esc(ke.yueJiang.zhi + '（' + ke.yueJiang.wx + '）') + '</b></span><span>占时<b>' + esc(ke.zhanShi.zhi + '（' + ke.zhanShi.wx + '）') + '</b></span><span>盘式<b>' + (ke.isFuYin ? '伏吟' : ke.isFanYin ? '返吟' : '移宫') + '</b></span></div>'
    },
    {
      title: '昼夜贵人落宫', tag: '天将',
      body: '<p>按日干起贵人，再依据昼夜顺逆布置十二天将。朱砂标记的是贵人所在地支，乘神为 <b>' + esc(ke.guiRen.chengShen) + '</b>。</p>' +
        '<div class="lr-step-metrics"><span>日干<b>' + esc(ke.dayGan) + '</b></span><span>贵人<b>' + esc(ke.guiRen.label + ' · ' + ke.guiRen.zhi) + '</b></span><span>乘神<b>' + esc(ke.guiRen.chengShen) + '</b></span></div>'
    },
    {
      title: '从天地盘取出四课', tag: '四课',
      body: '<p>第一课取日干，第二课取干阴，第三课取日支，第四课取支阴。每课都以下神为定位，上神为天盘所临。</p>' +
        '<div class="lr-step-lessons">' + lessons + '</div>'
    },
    {
      title: '贼克取传，连成三传', tag: '三传',
      body: '<p>本课以 <b>' + esc(ke.sanChuan.method) + '</b> 发用。初传是起点，中传是过程，末传是收束；三支连同天将一起读。</p>' +
        '<div class="lr-step-transmissions">' + transmissions + '</div>'
    },
    {
      title: '最后看空亡与课体', tag: '收盘',
      body: '<p>旬空所在宫位以虚位表示。课体、神煞与三传合并，才构成这张盘的完整线索。</p>' +
        '<div class="lr-step-metrics"><span>空亡<b>' + esc(ke.kongWang.map(i => Z[i]).join(' ')) + '</b></span><span>课体<b>' + esc(ke.geju && ke.geju.length ? ke.geju.join('、') : '—') + '</b></span></div>' +
        '<div class="lr-step-shensha">' + (shenSha || '<span>本课未列神煞</span>') + '</div>'
    }
  ];
}
function renderLiuRenStep(state, step) {
  const item = state.steps[step - 1];
  state.step = step;
  state.root.dataset.step = String(step);
  $$('.sp-layer', state.root).forEach(el => el.classList.toggle('is-visible', Number(el.dataset.layer) <= step));
  const svg = $('.shipan', state.root);
  if (svg) svg.setAttribute('class', step >= 2 ? 'shipan is-spun' : 'shipan');
  const article = $('#lrDemoArticle');
  if (article) {
    article.innerHTML = '<div class="lr-step-kicker">' + String(step).padStart(2, '0') + ' / 06 · ' + esc(item.tag) + '</div>' +
      '<h3>' + esc(item.title) + '</h3><div class="lr-step-body">' + item.body + '</div>';
    article.classList.remove('step-in');
    void article.offsetWidth;
    article.classList.add('step-in');
  }
  $$('[data-lr-step]', state.root).forEach(btn => {
    const active = Number(btn.dataset.lrStep) === step;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'step' : 'false');
  });
  const prev = $('#lrDemoPrev'), next = $('#lrDemoNext'), play = $('#lrDemoPlay');
  if (prev) prev.disabled = step === 1;
  if (next) { next.disabled = step === 6; next.textContent = step === 6 ? '已完成' : '下一步 →'; }
  if (play) {
    play.textContent = step === 6 ? (state.playing ? '暂停' : '重新演示') : (state.playing ? '暂停' : '自动演示');
    play.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
  }
  const progress = $('#lrDemoProgress');
  if (progress) progress.style.setProperty('--lr-progress', (step / 6 * 100) + '%');
}
function pauseLiuRenDemo() {
  if (!_lrDemo) return;
  clearTimeout(_lrDemo.timer);
  _lrDemo.timer = null;
  _lrDemo.playing = false;
  renderLiuRenStep(_lrDemo, _lrDemo.step);
}
function playLiuRenDemo(restart) {
  if (!_lrDemo) return;
  const state = _lrDemo;
  if (state.reduced) {
    renderLiuRenStep(state, 6);
    return;
  }
  clearTimeout(state.timer);
  if (restart || state.step === 6) renderLiuRenStep(state, 1);
  state.playing = true;
  renderLiuRenStep(state, state.step);
  const tick = () => {
    if (!state.playing || !_lrDemo) return;
    if (state.step >= 6) { state.playing = false; renderLiuRenStep(state, 6); return; }
    renderLiuRenStep(state, state.step + 1);
    state.timer = setTimeout(tick, 2800);
  };
  state.timer = setTimeout(tick, 2800);
}
function closeLiuRenDemo() {
  if (!_lrDemo) return;
  const state = _lrDemo;
  clearTimeout(state.timer);
  _lrDemo = null;
  state.root.classList.remove('show', 'lr-open');
  state.root.innerHTML = '';
  if (state.returnFocus && document.contains(state.returnFocus)) state.returnFocus.focus();
}
function openLiuRenDemo(comp) {
  if (!comp || !comp.ke) { toast('这张盘还没有可用的大六壬结果'); return; }
  closeLiuRenDemo();
  const root = $('#modalRoot');
  const returnFocus = document.activeElement;
  const steps = liurenDemoSteps(comp);
  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  root.classList.add('show', 'lr-open');
  root.innerHTML = '<div class="lr-demo" role="dialog" aria-modal="true" aria-labelledby="lrDemoTitle" data-step="1">' +
    '<header class="lr-demo-head"><div><span class="lr-demo-kicker">DA LIU REN / 排盘演示</span><h2 id="lrDemoTitle">一张六壬盘，如何随时间排出来</h2></div>' +
    '<button class="lr-demo-close" id="lrDemoClose" type="button" aria-label="关闭排盘演示">×</button></header>' +
    '<div class="lr-demo-grid"><section class="lr-demo-plate" aria-label="六壬盘动画">' +
    '<div class="lr-demo-plate-head"><span>天地盘 · 实时推演</span><b>' + esc(fmtDT(new Date(comp.date))) + '</b></div>' +
    shipanHTML(comp.ke, { demo: true, animate: !reduced }) + '</section>' +
    '<section class="lr-demo-story"><div class="lr-demo-progress" id="lrDemoProgress"></div>' +
    '<nav class="lr-demo-tabs" aria-label="排盘步骤">' + steps.map((s, i) =>
      '<button type="button" data-lr-step="' + (i + 1) + '" aria-current="false"><b>' + String(i + 1).padStart(2, '0') + '</b><span>' + esc(s.tag) + '</span></button>').join('') + '</nav>' +
    '<article id="lrDemoArticle" class="lr-demo-article" aria-live="polite"></article>' +
    '<div class="lr-demo-controls"><button class="btn ghost" id="lrDemoPrev" type="button">← 上一步</button>' +
    '<button class="btn ghost" id="lrDemoPlay" type="button" aria-pressed="false">自动演示</button>' +
    '<button class="btn primary" id="lrDemoNext" type="button">下一步 →</button></div>' +
    '<p class="lr-demo-note">动画演示的是排盘顺序，不是吉凶结论。你可以随时暂停、跳步或重播。</p>' +
    '</section></div></div>';
  const state = { root, steps, step: 1, playing: false, timer: null, reduced, returnFocus };
  _lrDemo = state;
  $('#lrDemoClose').onclick = closeLiuRenDemo;
  $('#lrDemoPrev').onclick = () => { pauseLiuRenDemo(); renderLiuRenStep(state, Math.max(1, state.step - 1)); };
  $('#lrDemoNext').onclick = () => { pauseLiuRenDemo(); renderLiuRenStep(state, Math.min(6, state.step + 1)); };
  $('#lrDemoPlay').onclick = () => {
    if (state.playing) pauseLiuRenDemo();
    else playLiuRenDemo(state.step === 6);
  };
  $$('[data-lr-step]', root).forEach(btn => { btn.onclick = () => { pauseLiuRenDemo(); renderLiuRenStep(state, Number(btn.dataset.lrStep)); }; });
  root.onclick = e => { if (e.target === root) closeLiuRenDemo(); };
  renderLiuRenStep(state, reduced ? 6 : 1);
  if (!reduced) playLiuRenDemo(false);
  $('#lrDemoClose').focus();
}

/* ---------------- 梅花易数 · 三卦联动 ---------------- */
const MH_BITS = [[1, 1, 1], [1, 1, 0], [1, 0, 1], [1, 0, 0], [0, 1, 1], [0, 1, 0], [0, 0, 1], [0, 0, 0]];
const MH_TRI = ['乾', '兑', '离', '震', '巽', '坎', '艮', '坤'];
function hexStackHTML(bits, moveLine, changeLine) {
  let h = '<div class="hx-stack">';
  for (let i = 5; i >= 0; i--) {
    const move = moveLine === i + 1, changed = changeLine === i + 1;
    h += '<div class="hx-line ' + (bits[i] ? 'yang' : 'yin') + (move ? ' move' : '') + (changed ? ' changed' : '') +
      '" style="--i:' + (5 - i) + '"><i></i>' +
      (move ? '<b class="hx-mk">动</b>' : '') + (changed ? '<b class="hx-mk ch">变</b>' : '') + '</div>';
  }
  return h + '</div>';
}
function triSymHTML(t) {
  // 微型三爻（自上而下），纯 CSS 绘制，避免八卦 Unicode 在缺字体环境出豆腐块
  const bits = MH_BITS[MH_TRI.indexOf(t.n)] || [1, 1, 1];
  let bars = '';
  for (let k = 2; k >= 0; k--) bars += '<i class="' + (bits[k] ? 'y' : 'n') + '"></i>';
  return '<span class="mh-sym wx-' + esc(t.wx) + '">' + bars + '</span>';
}
function triChipHTML(t, role) {
  return '<div class="mh-tri">' + triSymHTML(t) +
    '<span class="tn">' + esc(t.attr) + esc(t.n) + '</span>' +
    (role ? '<span class="mh-role ' + (role === '体' ? 'ti' : role === '用' ? 'yong' : 'bian') + '">' + esc(role) + '</span>' : '') + '</div>';
}
function hexCardHTML(title, tag, cls, up, dn, bits, moveLine, changeLine, roles) {
  return '<div class="mh-gua ' + cls + '">' +
    '<div class="mh-gname">' + esc(title) + '<span>' + esc(tag) + '</span></div>' +
    hexStackHTML(bits, moveLine, changeLine) +
    '<div class="mh-tris">' + triChipHTML(up, roles ? roles.up : '') + triChipHTML(dn, roles ? roles.dn : '') + '</div></div>';
}
function meihuaHTML(r) {
  const uI = MH_TRI.indexOf(r.up.n), dI = MH_TRI.indexOf(r.dn.n);
  const huUI = MH_TRI.indexOf(r.huGua.up.n), huDI = MH_TRI.indexOf(r.huGua.dn.n);
  const ben = MH_BITS[dI].concat(MH_BITS[uI]);
  const hu = MH_BITS[huDI].concat(MH_BITS[huUI]);
  const bian = MH_BITS[dI].concat(MH_BITS[uI]);
  bian[r.dongLine - 1] = bian[r.dongLine - 1] ? 0 : 1;
  const dongInUp = r.dongLine > 3;
  const roles = dongInUp ? { up: '用', dn: '体' } : { up: '体', dn: '用' };
  return '<div class="mh-wrap"><div class="mh-flow">' +
    hexCardHTML(r.guaName, '本卦 · 当下', 'ben', r.up, r.dn, ben, r.dongLine, 0, roles) +
    '<div class="mh-arrow"><span class="ar"></span><span class="ar-t">互 · 过程</span></div>' +
    hexCardHTML(r.huGua.name, '互卦 · 中段', 'hu', r.huGua.up, r.huGua.dn, hu, 0, 0, null) +
    '<div class="mh-arrow"><span class="ar"></span><span class="ar-t">变 · 结果</span></div>' +
    hexCardHTML(r.bianGua.name, '变卦 · 终局', 'bian', r.bianGua.up, r.bianGua.dn, bian, 0, r.dongLine,
      dongInUp ? { up: '变用', dn: '体' } : { up: '体', dn: '变用' }) +
    '</div>' +
    '<div class="mh-rel ' + (r.relGood ? 'good' : (r.rel.indexOf('克体') >= 0 ? 'bad' : 'warn')) + '"><span class="mr-k">体用</span><b>' + esc(r.rel) + '</b>' +
    '<span class="mr-d">体 ' + esc(r.tiGua.n) + '（' + esc(r.tiGua.wx) + '）主自身 · 用 ' + esc(r.yongGua.n) + '（' + esc(r.yongGua.wx) + '）主所问</span></div></div>';
}

/* ---------------- 视图：时课首页 ---------------- */
/* 问题卡：五问不是门槛，是「帮我想清楚」展开后的可选脚手架。
   用户只想写一句话就起课，产品不该拦他；愿意多想两分钟的人，这里接得住。 */
const QCARD_FIELDS = [
  ['choice', '在什么之间选择', '例如：接 offer A / 留在现公司'],
  ['deadline', '什么时候要定', '例如：本月底前要给答复'],
  ['control', '你能控制的部分', '例如：准备材料、约人聊一次'],
  ['worry', '现在最担心什么', '例如：去了不适应'],
  ['unchecked', '还有哪些现实信息没核实', '例如：对方团队稳定性、薪资结构']
];
function qcardInputsHTML(card) {
  return QCARD_FIELDS.map(([k, label, ph]) =>
    '<label class="qc-row"><span>' + label + '</span><input data-qc="' + k + '" value="' +
    esc(card && card[k] || '') + '" placeholder="' + esc(ph) + '"></label>').join('');
}

function renderHome() {
  qtypeSel = '其他'; // 每次重绘首页都重置：上一次选的问题类型不该带到下一次
  const r = getRt();
  const cases = listCases();
  const due = cases.filter(c => { const s = XD.dueState(c).state; return s === 'due' || s === 'late'; });
  const cur = r.current === '大六壬' ? r.dl : (r.others[r.current] && r.others[r.current].comp);

  let h = '<div class="reading-inner" data-view="home">';
  h += '<section class="home-intro">' +
    '<div class="hero-copy">' +
      '<div class="hero-kicker"><span class="status-dot"></span>XUANJUE / DECISION ENGINE<span class="hero-version">V2.0</span></div>' +
      '<h1 class="home-h1">把问题想清楚，<br><span>把判断留下来。</span></h1>' +
      '<p class="home-sub">写下来，先看清选项与期限；起一课，得到一个<b>有出处</b>的传统视角；然后留下你自己的判断，过些天回来对照。</p>' +
    '</div>' +
    '<section class="hero-instrument lr-instrument" aria-label="随时间变化的大六壬六壬盘">' +
      '<div class="instrument-head"><span><i></i>LIUREN / 六壬实盘</span><span id="lrState">' + (homeCastDate ? '指定时刻' : '此刻同步') + '</span></div>' +
      '<div class="lr-home-plate">' + shipanHTML(r.dl.ke, { compact: true, animate: false }) + '</div>' +
      '<div class="instrument-foot lr-instrument-foot"><label class="lr-time-label" for="rtInput"><span>起盘时间</span>' +
        '<input type="datetime-local" id="rtInput" value="' + esc(fmtLocalInput(homeCastDate || r.date)) + '" step="60"></label>' +
        '<button class="instrument-btn" id="lrNowBtn" type="button">回到此刻</button></div>' +
    '</section>' +
  '</section>';

  // 到期复盘：产品的回头钩子。不催"准不准"，只提醒"该看看当时的判断了"
  if (due.length) {
    h += '<button class="due-banner" id="dueGo"><span class="due-n">' + due.length + '</span>' +
      '<span class="due-t">条问事到了复盘的时候<i>不是查准不准，是看你当时怎么想的</i></span>' +
      '<span class="due-arrow">→</span></button>';
  }

  // 重要日期提醒：未来 7 天 + 昨天；没有临近日期时不占位
  const impUp = listImportant()
    .map(it => ({ it, d: daysUntil(it.date, it) }))
    .filter(x => x.d !== null && x.d >= -1 && x.d <= 7)
    .sort((a, b) => a.d - b.d);
  if (impUp.length) {
    const n = impUp[0];
    h += '<button class="due-banner imp-banner" id="impGo"><span class="due-n">⌾</span>' +
      '<span class="due-t">' + esc(n.it.name) + ' · ' + importantDayText(n.d) +
      (impUp.length > 1 ? ' 等 ' + impUp.length + ' 个重要日期' : '') +
      '<i>生日、约定与事务节点，别忘了</i></span><span class="due-arrow">→</span></button>';
  }

  // 起课：唯一创建入口，放在首屏最前
  h += '<div class="ask-box" id="askBox">' +
    '<textarea id="askInput" rows="2" placeholder="一句话说清处境：这个 offer 要不要接，月底前要给答复…"></textarea>' +
    '<div class="ask-tip" id="askTip" hidden></div>' +
    '<div class="qcard" id="qcard" hidden>' + qcardInputsHTML(null) +
      '<p class="qc-note">这些都只存在你本机，用来以后对照"你当时怎么想"。</p></div>' +
    '<div class="ask-bar">' +
    '<button class="card-toggle" id="cardToggle" aria-expanded="false" aria-controls="qcard">' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="2.5"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>帮我想清楚</button>' +
    '<div class="q-chips" id="qChips">' +
    QTYPES.map(q => '<button class="chip' + (q === '其他' ? ' on' : '') + '" data-q="' + esc(q) + '">' + esc(q) + '</button>').join('') +
    '</div>' +
    '<button class="ask-send" id="askSend">起课<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>' +
    '</div></div>';
  h += '<div class="ask-hint"><span><kbd>Enter</kbd> 起课</span><span><kbd>Shift</kbd>+<kbd>Enter</kbd> 换行</span><span><kbd>/</kbd> 快速聚焦</span></div>';

  // 最近问事：让「问 → 复盘」的连续性在首屏可见
  if (cases.length) {
    h += '<section class="home-recent"><div class="hr-head"><h3>最近问事</h3>' +
      '<a class="link-btn" href="#/history">全部 ›</a></div>';
    cases.slice(0, 3).forEach(c => {
      const ds = XD.dueState(c);
      h += '<a class="hr-item" href="#/case/' + esc(c.id) + '">' +
        '<span class="hr-t">' + esc(c.title) + '</span>' +
        '<span class="hr-s st-' + ds.state + '">' + esc(ds.label) + '</span></a>';
    });
    h += '</section>';
  }

  // 此刻天时：保留它的美，但明确降为背景，不针对用户的问题
  h += '<section class="now-sec"><div class="now-head"><h3>' + (homeCastDate ? '指定时刻天时' : '此刻天时') + '</h3><span>背景参考 · 不针对你的问题</span></div>';
  h += '<div class="now-meta"><div class="now-gz">' +
    gzSpan(r.bz.year.gz) + '<span class="sep">·</span>' + gzSpan(r.bz.month.gz) + '<span class="sep">·</span>' +
    gzSpan(r.bz.day.gz) + gzSpan(r.bz.hour.gz) + '</div>';
  h += '<div class="now-cols">' +
    nc('农历', r.lunar ? r.lunar.monthStr + r.lunar.dayStr : '—') +
    nc('时辰', r.dl.sc.name + ' ' + r.dl.sc.range) +
    nc('节气', (r.jq.cur ? r.jq.cur.name : '—') + ' → ' + (r.jq.next ? r.jq.next.name : '—')) +
    nc('值神', r.zs.n + (r.zs.g ? '（吉）' : '（凶）')) +
    nc('冲煞', r.cs.chong + ' · ' + r.cs.sha) +
    '</div>';
  h += '<div class="now-yiji"><span class="yj-char yi">宜</span><span class="yj-tags">' +
    r.hl.yi.slice(0, 5).map(x => '<span class="yj-tag">' + esc(x) + '</span>').join('') + '</span>' +
    '<span class="yj-char ji" style="margin-left:8px">忌</span><span class="yj-tags">' +
    r.hl.ji.slice(0, 5).map(x => '<span class="yj-tag">' + esc(x) + '</span>').join('') + '</span></div>';
  h += '</div>';

  // 当前法门的传统解释（同一时刻只渲染一个）
  h += '<div id="readZone">' + (cur ? readingBlock(r.current, cur) : loadingBlock()) + '</div>';

  // 换一种视角：并列参考，不做"多法一致=更准"的暗示
  h += '<div class="other-methods"><div class="om-head"><h3>换一种视角</h3><span>不同方法依据不同，并列看看即可，不互相验证</span></div><div class="om-row">';
  METHODS.forEach(name => {
    if (name === r.current) { h += '<span class="m-cap current">' + esc(name) + '</span>'; return; }
    const o = name === '大六壬' ? null : r.others[name];
    if (!o || o.status === 'idle') {
      h += '<button class="m-cap" data-method="' + esc(name) + '"><span class="mini-load">' + esc(name) + ' · 起盘</span></button>';
    } else if (o.status === 'loading') {
      h += '<span class="m-cap loading"><span class="spin"></span>' + esc(name) + '</span>';
    } else if (o.status === 'ready' && compOK(o.comp)) {
      const t = tendOf(o.comp.plain.tendency);
      h += '<button class="m-cap" data-method="' + esc(name) + '"><span class="dot ' + t.cls + '"></span>' + esc(name) + '</button>';
    } else {
      h += '<button class="m-cap" data-method="' + esc(name) + '"><span class="dot na"></span>' + esc(name) + '</button>';
    }
  });
  h += '</div></div>';

  // 此刻问对（同一时刻的课，问多少轮都不重新起盘）
  h += rtChatHTML();
  h += '</section>';

  h += '<p class="stance-note">玄决不预测现实，也不替你做决定。它只是把一套传统观察方式摆在你面前，判断与选择始终是你的。</p>';
  h += '</div>';
  view.innerHTML = h;
  bindHome();
  bindRtChat();
  if (window.Fx) Fx.enhance(view);
}
function gzSpan(g) { return '<span style="font-family:var(--serif);letter-spacing:.06em">' + esc(g) + '</span>'; }
function nc(k, v) { return '<span class="nc"><span class="k">' + esc(k) + '</span><span class="v">' + esc(v) + '</span></span>'; }
function loadingBlock() {
  return '<div class="reading-head"><span class="method-title">起盘中</span></div>' +
    '<p class="verdict" style="font-size:18px;color:var(--ink-3)"><span class="spin" style="display:inline-block;width:15px;height:15px;border:2px solid var(--line-2);border-top-color:var(--clay);border-radius:50%;animation:spin .7s linear infinite;vertical-align:-2px;margin-right:10px"></span>正在加载排盘库…</p>';
}

let qtypeSel = '其他';
function bindHome() {
  const input = $('#askInput');
  const tip = $('#askTip');
  const qcard = $('#qcard');
  const toggle = $('#cardToggle');

  const rtInput = $('#rtInput');
  if (rtInput) rtInput.onchange = () => {
    const next = new Date(rtInput.value);
    if (isNaN(next.getTime())) { toast('请选择有效的起盘时间'); return; }
    const snap = snapshotHome();
    homeCastDate = next;
    rt = null;
    renderHome();
    restoreHome(snap);
  };
  const lrNow = $('#lrNowBtn');
  if (lrNow) lrNow.onclick = () => {
    const snap = snapshotHome();
    homeCastDate = null;
    rt = null;
    renderHome();
    restoreHome(snap);
  };
  // chip 选择
  $$('#qChips .chip').forEach(c => c.onclick = () => {
    $$('#qChips .chip').forEach(x => x.classList.remove('on'));
    c.classList.add('on'); qtypeSel = c.dataset.q;
  });

  // 边写边提示：模糊就建议改写，碰到健康/钱/法律就挂一条伴随说明（都不阻断）
  const showTip = () => {
    const text = input.value.trim();
    if (!text) { tip.hidden = true; tip.innerHTML = ''; return; }
    const major = XD.topicHint(text);
    const vague = XD.vagueReason(text);
    let html = '';
    if (major) html += '<div class="tip-major"><b>' + esc(major.tag) + '</b>' + esc(major.text) + '</div>';
    if (vague) html += '<div class="tip-rewrite">' + esc(vague) + '</div>';
    tip.innerHTML = html;
    tip.hidden = !html;
  };

  // 问题卡：渐进披露，不展开就只用一句话
  if (toggle) toggle.onclick = () => {
    const open = qcard.hidden;
    qcard.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.classList.toggle('on', open);
    if (open) { const f = $('input', qcard); if (f) f.focus(); }
  };
  const collectCard = () => {
    const card = XD.blankCard();
    if (qcard && !qcard.hidden) $$('[data-qc]', qcard).forEach(i => { card[i.dataset.qc] = i.value.trim(); });
    return card;
  };

  const doAsk = () => {
    const text = input.value.trim();
    if (!text) { input.focus(); toast('先写一句你想问的事'); return; }
    const card = collectCard();
    const r = getRt();
    const castAt = homeCastDate || r.date || new Date();
    const c = {
      id: uid(), title: text.length > 28 ? text.slice(0, 28) + '…' : text,
      desc: text, qType: qtypeSel, castAt: castAt.toISOString(), createdAt: new Date().toISOString(),
      card, plan: XD.blankPlan(), review: XD.blankReview(),
      reviewed: false, reviewNote: '', reviewAt: null
    };
    saveCase(c);
    renderRecent();
    location.hash = '#/case/' + c.id;
    if (r.current === '大六壬') setTimeout(() => openLiuRenDemo(getRt().dl), 180);
    toast(XD.cardFilled(card) >= 2 ? '已建档：问题卡 + 盘面，记得回来复盘' : '已起课，存入你的档案');
  };
  $('#askSend').onclick = doAsk;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doAsk(); }
  });
  input.addEventListener('input', () => {
    input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 180) + 'px';
    showTip();
  });

  const dueBtn = $('#dueGo');
  if (dueBtn) dueBtn.onclick = () => { location.hash = '#/history'; };
  const impBtn = $('#impGo');
  if (impBtn) impBtn.onclick = () => { location.hash = '#/important'; };

  // 展开盘面
  $$('#readZone [data-board]').forEach(b => b.onclick = () => {
    const name = b.dataset.board;
    const comp = name === '大六壬' ? getRt().dl : getRt().others[name].comp;
    if (name === '大六壬') dlBoard(comp); else genericBoard(name, comp);
  });

  // 胶囊切换 / 懒加载
  $$('.om-row [data-method]').forEach(btn => btn.onclick = () => switchRtMethod(btn.dataset.method));
}
async function switchRtMethod(name) {
  const r = getRt();
  if (name === '大六壬') { r.current = '大六壬'; paintRtRead(); return; }
  const o = r.others[name];
  if (o.status === 'loading') return;
  if (o.status !== 'ready') {
    o.status = 'loading';
    paintCapsules();
    const ok = await ensureVendor(name);
    if (!ok) { o.status = 'idle'; toast(name + ' 排盘库加载失败'); paintCapsules(); return; }
    try { o.comp = await computeMethod(name, r.date, '其他'); o.status = 'ready'; }
    catch (e) { o.status = 'error'; toast(name + ' 起盘异常'); paintCapsules(); return; }
  }
  r.current = name;
  paintRtRead();
  paintCapsules();
}
function paintRtRead() {
  const r = getRt();
  const z = $('#readZone');
  if (!z) return;
  const comp = r.current === '大六壬' ? r.dl : (r.others[r.current] && r.others[r.current].comp);
  z.innerHTML = comp ? readingBlock(r.current, comp) : loadingBlock();
  if (window.Fx) Fx.enhance(z);
  const b = $('[data-board]', z);
  if (b) b.onclick = () => { if (r.current === '大六壬') dlBoard(r.dl); else genericBoard(r.current, r.others[r.current].comp); };
}
function paintCapsules() {
  // 重绘胶囊排即可（成本极低）
  const row = $('.om-row');
  if (!row) return;
  const r = getRt();
  row.innerHTML = METHODS.map(name => {
    if (name === r.current) return '<span class="m-cap current">' + esc(name) + '</span>';
    const o = name === '大六壬' ? null : r.others[name];
    if (!o || o.status === 'idle') return '<button class="m-cap" data-method="' + esc(name) + '"><span class="mini-load">' + esc(name) + ' · 起盘</span></button>';
    if (o.status === 'loading') return '<span class="m-cap loading"><span class="spin"></span>' + esc(name) + '</span>';
    if (o.status === 'ready' && compOK(o.comp)) {
      const t = tendOf(o.comp.plain.tendency);
      return '<button class="m-cap" data-method="' + esc(name) + '"><span class="dot ' + t.cls + '"></span>' + esc(name) + '</button>';
    }
    return '<button class="m-cap" data-method="' + esc(name) + '"><span class="dot na"></span>' + esc(name) + '</button>';
  }).join('');
  $$('.om-row [data-method]').forEach(btn => btn.onclick = () => switchRtMethod(btn.dataset.method));
}

/* ---------------- 视图：案例读盘 ----------------
   结果页刻意拆三层：事实（算法算出了什么，可核对）/ 传统解释（这套体系为什么这么看）
   / 反思（你手里还有哪些现实材料）。用户最容易把三层揉成一句"结论"，拆开才不误读。 */
function caseCastDate(c) {
  const d = new Date(c.castAt || c.createdAt);
  return isNaN(d.getTime()) ? new Date(c.createdAt) : d;
}
function factsOf(name, comp, c) {
  const out = [];
  const d = caseCastDate(c);
  out.push(['起课', fmtDT(d)]);
  try {
    const bz = Lunar.getBaZi(d);
    out.push(['四柱', bz.year.gz + ' ' + bz.month.gz + ' ' + bz.day.gz + ' ' + bz.hour.gz]);
  } catch (e) {}
  if (name === '大六壬' && comp && comp.ke) {
    const ke = comp.ke;
    out.push(['月将', ke.yueJiang.zhi + '（' + ke.yueJiang.wx + '）']);
    if (comp.sc) out.push(['占时', comp.sc.name + ' ' + comp.sc.range]);
    out.push(['贵人', ke.guiRen.label + ' · ' + ke.guiRen.zhi]);
    out.push(['空亡', Lunar.ZHI[ke.kongWang[0]] + Lunar.ZHI[ke.kongWang[1]]]);
    out.push(['三传', ke.sanChuan.chu.zhi + ' → ' + ke.sanChuan.zhong.zhi + ' → ' + ke.sanChuan.mo.zhi]);
    out.push(['发用', ke.sanChuan.method]);
    if (ke.geju && ke.geju.length) out.push(['课体', ke.geju.join('、')]);
    return out;
  }
  const R = (comp && comp.result) || {};
  if (name === '梅花易数' && R.guaName) {
    out.push(['本卦', R.guaName]);
    if (R.huGua) out.push(['互卦', R.huGua.name]);
    if (R.bianGua) out.push(['变卦', R.bianGua.name]);
    out.push(['动爻', '第 ' + R.dongLine + ' 爻']);
  } else if (name === '六爻' && R.benGua) {
    out.push(['本卦', R.benGua]);
    if (R.bianGua) out.push(['变卦', R.bianGua]);
    if (R.dongPositions) out.push(['动爻', R.dongPositions.length ? R.dongPositions.join('、') : '无']);
    if (R.kongWang) out.push(['空亡', R.kongWang]);
  } else if (name === '塔罗' && Array.isArray(R.cards)) {
    if (R.spreadName) out.push(['牌阵', R.spreadName]);
    R.cards.forEach((cd, i) => {
      const nm = cd.card && (typeof cd.card === 'string' ? cd.card
        : (cd.card.name && (cd.card.name.zh || cd.card.name.en)));
      out.push(['第 ' + (i + 1) + ' 张', (nm || '—') + (cd.reverse ? '（逆）' : '（正）')]);
    });
  } else if (name === '奇门遁甲' && Array.isArray(R.palaces)) {
    if (R.info && R.info.ju) out.push(['局', R.info.ju]);
    if (R.targetName && R.targetPal) out.push(['用神宫', R.targetName + ' · ' + R.targetPal.num + ' 宫']);
  } else if (name === '小六壬' && Array.isArray(R.positions)) {
    R.positions.forEach(p => out.push([p.k + '宫', p.v]));
  }
  return out.filter(x => x[1]);
}

/* 依据 chips：优先用引擎自带的 sources，大六壬再补课体与发用 */
function sourcesOf(name, comp) {
  const p = (comp && comp.plain) || {};
  const out = [];
  (p.sources || []).forEach(s => { if (s && s.desc) out.push(s.desc); });
  if (name === '大六壬' && comp && comp.ke) {
    out.push('月将加时 → 天地盘');
    out.push('四课：日干 / 干阴 / 日支 / 支阴');
    if (comp.ke.sanChuan && comp.ke.sanChuan.method) out.push('发用：' + comp.ke.sanChuan.method);
    if (comp.ke.geju) comp.ke.geju.slice(0, 2).forEach(g => out.push('课体：' + g));
  }
  return out.slice(0, 6);
}
function ruleLine(name) {
  if (name === '大六壬') return '按 ' + settings.dlGuiRen + ' · ' + settings.dlSheHai + ' · ' + settings.yueJiang;
  if (name === '塔罗') return '按 ' + settings.tarotReverse;
  return '流派不同，取法会变';
}
function layerHead(n, title, sub) {
  return '<div class="layer-h"><span class="layer-n">' + esc(n) + '</span><div><h3>' + esc(title) + '</h3><span>' + esc(sub) + '</span></div></div>';
}
function qcardViewHTML(card) {
  const rows = QCARD_FIELDS.filter(([k]) => card && card[k]).map(([k, label]) =>
    '<div class="qc-v"><span>' + esc(label) + '</span><b>' + esc(card[k]) + '</b></div>');
  if (!rows.length) {
    return '<div class="layer-card-empty"><button class="link-btn" id="qcEdit">＋ 补一张问题卡</button>' +
      '<span>记下当时的选择、期限与顾虑，几周后才知道自己在纠结什么</span></div>';
  }
  return '<section class="layer layer-card">' + layerHead('卡', '问题卡', '起课时你写下的处境') +
    '<div class="qc-view">' + rows.join('') + '</div>' +
    '<button class="link-btn" id="qcEdit">修改问题卡</button></section>';
}
function editCardModal(c) {
  const m = openModal('<h3>问题卡</h3><p>把处境写清楚，几周后才知道当时在纠结什么。</p>' +
    '<div class="qc-edit">' + qcardInputsHTML(c.card || XD.blankCard()) + '</div>' +
    '<div class="modal-foot"><button class="btn ghost" data-act="no">取消</button>' +
    '<button class="btn primary" data-act="yes">保存</button></div>');
  $('[data-act=no]', m.root).onclick = m.close;
  $('[data-act=yes]', m.root).onclick = () => {
    const card = XD.blankCard();
    $$('[data-qc]', m.root).forEach(i => { card[i.dataset.qc] = i.value.trim(); });
    c.card = card; saveCase(c); m.close(); renderCase(c.id); toast('问题卡已更新');
  };
}
function planViewHTML(c) {
  const p = c.plan || {};
  const filled = !!(p.judgment || p.action);
  return '<section class="layer layer-plan">' + layerHead('判', '我的判断与行动', '这一层不来自盘面，只来自你') +
    '<div class="plan-form">' +
    '<label><span>当时我的判断</span><textarea data-plan="judgment" rows="2" placeholder="我倾向……，因为……">' + esc(p.judgment || '') + '</textarea></label>' +
    '<label><span>我打算采取的行动</span><textarea data-plan="action" rows="2" placeholder="我会先做哪一步，什么时候做">' + esc(p.action || '') + '</textarea></label>' +
    '<label><span>我预期会看到什么信号</span><textarea data-plan="signals" rows="2" placeholder="如果判断对，接下来应该出现……">' + esc(p.signals || '') + '</textarea></label>' +
    '<label><span>计划回来复盘的日期</span><input type="date" data-plan="reviewAt" value="' + esc(p.reviewAt || '') + '"></label>' +
    '<button class="btn primary sm" id="planSave">' + (filled ? '更新记录' : '留下我的判断') + '</button>' +
    '</div>' +
    '<p class="layer-note">这些内容只存在本机。写下来是为了几周后还能对照，而不是给自己打分。</p></section>';
}
function reflectViewHTML(c) {
  const card = c.card || {};
  const fixed = [
    '这套说法里，哪一条和你已经观察到的现实对得上？哪一条对不上？',
    '如果盘面的倾向和你的直觉相反，你直觉的依据是什么？',
    '起课之前，你其实已经更想选哪个？盘面有没有改变它？'
  ];
  let items = '';
  if (card.unchecked) items += '<div class="rf-item major"><span>先核实这些</span><b>' + esc(card.unchecked) + '</b></div>';
  if (card.worry) items += '<div class="rf-item"><span>你最担心的</span><b>' + esc(card.worry) + '</b></div>';
  if (card.control) items += '<div class="rf-item"><span>你能动的</span><b>' + esc(card.control) + '</b></div>';
  items += fixed.map(q => '<div class="rf-q">' + esc(q) + '</div>').join('');
  return '<section class="layer layer-reflect">' + layerHead('思', '留给你自己判断', '盘面提供视角，不提供答案') +
    '<div class="rf-list">' + items + '</div></section>';
}

function renderCase(id) {
  _flushPlan = null;
  const c = getCase(id);
  if (!c) { renderNotFound(); return; }
  const date = caseCastDate(c);
  if (!caseCache[id]) caseCache[id] = { '大六壬': { status: 'ready', comp: computeDL(date, c.qType) }, current: '大六壬' };
  const cache = caseCache[id];
  const ds = XD.dueState(c);
  const major = XD.topicHint(c.desc);

  let h = '<div class="reading-inner" data-view="case">';
  h += '<div class="case-head"><div class="kicker">问事 · ' + esc(c.qType) + '</div>' +
    '<div class="case-q">' + esc(c.desc) + '</div>' +
    '<div class="case-meta"><span>起课于 <b>' + fmtDT(date) + '</b></span><span>主法 <b>大六壬</b></span>' +
    '<span>状态 <b class="st-' + ds.state + '">' + esc(ds.label) + '</b></span></div></div>';

  if (major) {
    h += '<div class="case-major"><b>' + esc(major.tag) + '</b>' + esc(major.text) + '</div>';
  }
  if (ds.state === 'due' || ds.state === 'late') {
    h += '<div class="review-banner due"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/></svg>' +
      '到了回头看看的时候：当时的判断，现在怎么看？</div>';
  }
  if (XD.isReviewed(c)) {
    const rv = c.review || {};
    const tri = reviewTriplet(rv);
    h += '<div class="review-banner">已复盘 · ' + esc(fmtDT(new Date(rv.at))) +
      (tri ? '<br><span class="rb-note">' + esc(tri) + '</span>' : '') +
      (rv.note ? '<br><span class="rb-note">' + esc(rv.note) + '</span>' : '') + '</div>';
  }

  h += qcardViewHTML(c.card);

  // 第 1 层：事实
  const cur = cache.current === '大六壬' ? cache['大六壬'].comp : (cache[cache.current] && cache[cache.current].comp);
  const facts = cur ? factsOf(cache.current, cur, c) : [];
  h += '<section class="layer layer-fact">' + layerHead('一', '盘面事实', '算法算出来的，可逐项核对') +
    '<dl class="fact-grid">' + facts.map(([k, v]) =>
      '<div class="fact"><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>').join('') + '</dl></section>';

  // 第 2 层：传统解释
  h += '<section class="layer layer-trad">' + layerHead('二', '传统解释', '这套体系为什么这么看') +
    '<div class="rule-line"><span>' + esc(ruleLine(cache.current)) + '</span>' +
    '<a href="#/settings" class="link-btn">改取法</a></div>' +
    '<div id="readZone">' + (cur ? readingBlock(cache.current, cur) : loadingBlock()) + '</div>';
  if (cur) {
    const srcs = sourcesOf(cache.current, cur);
    if (srcs.length) {
      h += '<div class="src-block"><div class="src-h">依据</div><div class="src-row">' +
        srcs.map(s => '<span class="src-chip">' + esc(s) + '</span>').join('') + '</div>' +
        '<p class="layer-note">依据是这套体系内部规则，不等于对现实的验证；不同流派可能给出不同结论。</p></div>';
    }
  }
  h += '</section>';

  // 第 3 层：反思
  h += reflectViewHTML(c);

  // 我的判断 / 复盘
  h += planViewHTML(c);
  h += '<div class="read-actions">' +
    (cache.current === '大六壬' ? '<button class="btn ghost" id="btnLiuRenDemo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.5"/><path d="m10 8 6 4-6 4z"/></svg>演示排盘</button>' : '') +
    '<button class="btn ghost" id="btnAskCase" aria-expanded="false" aria-controls="caseAsk"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M21 12a8 8 0 1 1-3.2-6.4"/><path d="M8 11h8M8 15h5"/></svg>问这一课</button>' +
    '<button class="btn ghost" id="btnReview"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>' + (XD.isReviewed(c) ? '修改复盘' : '现在复盘') + '</button>' +
    '<button class="btn ghost" id="btnCopyCase"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/></svg>复制摘要</button>' +
    '<button class="btn ghost" id="btnExportCase"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12M7 10l5 5 5-5M4 21h16"/></svg>导出记录</button>' +
    '<button class="btn ghost" id="btnDelCase"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg>删除</button>' +
    '</div>';
  h += caseAskHTML();

  // 同刻别法
  h += '<div class="other-methods"><div class="om-head"><h3>同一时刻 · 别法对照</h3></div><div class="om-row">';
  METHODS.forEach(name => {
    if (name === cache.current) { h += '<span class="m-cap current">' + esc(name) + '</span>'; return; }
    const o = cache[name];
    if (!o || o.status === 'idle') h += '<button class="m-cap" data-method="' + esc(name) + '"><span class="mini-load">' + esc(name) + ' · 起盘</span></button>';
    else if (o.status === 'loading') h += '<span class="m-cap loading"><span class="spin"></span>' + esc(name) + '</span>';
    else if (o.status === 'ready' && compOK(o.comp)) {
      const t = tendOf(o.comp.plain.tendency);
      h += '<button class="m-cap" data-method="' + esc(name) + '"><span class="dot ' + t.cls + '"></span>' + esc(name) + '</button>';
    } else h += '<button class="m-cap" data-method="' + esc(name) + '"><span class="dot na"></span>' + esc(name) + '</button>';
  });
  h += '</div></div></div>';

  view.innerHTML = h;

  const qcEdit = $('#qcEdit');
  if (qcEdit) qcEdit.onclick = () => editCardModal(c);
  // 判断表单失焦即存草稿：中途切页/刷新不再丢输入；打开复盘弹窗前再 flush 一次，
  // 否则复盘保存会把表单里还没落盘的输入覆盖掉。
  const flushPlan = () => {
    const p = Object.assign(XD.blankPlan(), c.plan || {});
    const before = JSON.stringify(p);
    $$('[data-plan]').forEach(el => { p[el.dataset.plan] = el.value.trim(); });
    c.plan = p;
    if (JSON.stringify(p) !== before) saveCase(c);
    const btn = $('#planSave');
    if (btn) btn.textContent = (p.judgment || p.action) ? '更新记录' : '留下我的判断';
    return p;
  };
  _flushPlan = flushPlan;
  $$('[data-plan]').forEach(el => el.addEventListener('blur', flushPlan));
  const planSave = $('#planSave');
  if (planSave) planSave.onclick = () => { flushPlan(); renderCase(id); toast('已记下你的判断'); };
  const lrDemoBtn = $('#btnLiuRenDemo');
  if (lrDemoBtn) lrDemoBtn.onclick = () => openLiuRenDemo(cache['大六壬'].comp);
  $('#btnReview').onclick = () => { flushPlan(); reviewModal(c); };
  const askBtn = $('#btnAskCase');
  if (askBtn) askBtn.onclick = () => {
    const panel = $('#caseAsk');
    if (!panel) return;
    const open = panel.hidden;
    panel.hidden = !open;
    askBtn.setAttribute('aria-expanded', String(open));
    if (open) { const i = $('#caseAskInput'); if (i) i.focus(); }
  };
  bindCaseAsk(c, cache);
  $('#btnCopyCase').onclick = () => {
    // 纯文字摘要：只列用户自己写下的内容 + 当前法门的盘面事实，方便贴进笔记或发给朋友
    let txt = XD.caseSummaryText(c);
    const name = cache.current;
    const cur = name === '大六壬' ? (cache['大六壬'] && cache['大六壬'].comp) : (cache[name] && cache[name].comp);
    if (cur) {
      const facts = factsOf(name, cur, c);
      if (facts.length) {
        const block = name + '盘面要点：\n' + facts.map(([k, v]) => '  ' + k + '：' + v).join('\n');
        const marker = '\n\n—— 玄决不预测现实';
        txt = txt.includes(marker) ? txt.replace(marker, '\n\n' + block + marker) : (txt + '\n\n' + block);
      }
    }
    copyText(txt, '已复制文字摘要');
  };
  $('#btnExportCase').onclick = () => {
    const blob = new Blob([XD.exportJSON([c])], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'xuanjue-case-' + c.id + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已导出到本机');
  };
  $('#btnDelCase').onclick = () => confirmModal('删除这条问事？', '删除后不可恢复，盘面、问题卡与复盘都会一并清除。', '删除', () => {
    deleteCase(id); delete caseCache[id]; renderRecent();
    location.hash = '#/history'; toast('已删除');
  });
  $$('#readZone [data-board]').forEach(b => b.onclick = () => {
    const nm = b.dataset.board;
    const cp = nm === '大六壬' ? cache['大六壬'].comp : cache[nm].comp;
    if (nm === '大六壬') dlBoard(cp); else genericBoard(nm, cp);
  });
  $$('.om-row [data-method]').forEach(btn => btn.onclick = () => switchCaseMethod(id, btn.dataset.method));
  if (window.Fx) Fx.enhance(view);
}
async function switchCaseMethod(id, name) {
  const cache = caseCache[id];
  const c = getCase(id);
  if (name === '大六壬') { cache.current = '大六壬'; renderCase(id); return; }
  const o = cache[name] || (cache[name] = { status: 'idle' });
  if (o.status === 'loading') return;
  if (o.status !== 'ready') {
    o.status = 'loading'; renderCase(id);
    const ok = await ensureVendor(name);
    if (!ok) { o.status = 'idle'; toast(name + ' 排盘库加载失败'); renderCase(id); return; }
    try { o.comp = await computeMethod(name, caseCastDate(c), c.qType); o.status = 'ready'; }
    catch (e) { o.status = 'error'; renderCase(id); return; }
  }
  cache.current = name;
  renderCase(id);
}

/* ---------- 问这一课：就某一条旧案例继续追问（上下文＝这条记录的盘面 + 问题卡 + 当时的判断） ---------- */
const CASE_SUGGESTS = ['这一课在讲什么？', '当时我的判断漏了什么？', '现在回头看，我该先核实什么？'];
const caseAskHist = {}; // caseId → 追问记录；只留内存，不新增存储 key
let caseAskBusy = false;
function caseAskHTML() {
  return '<div class="ming-chat rt-chat case-chat" id="caseAsk" hidden>' +
    '<div class="chat-h"><div class="ch-ico">问</div><div><div class="ch-t">问这一课</div>' +
    '<div class="ch-d">就这条旧记录继续追问 · 不重新起盘</div></div></div>' +
    '<div class="chat-msgs" id="caseAskMsgs" aria-live="polite"></div>' +
    '<div class="chat-suggest" id="caseAskSuggest">' +
    CASE_SUGGESTS.map(q => '<button class="chip" data-q="' + esc(q) + '">' + esc(q) + '</button>').join('') +
    '</div>' +
    '<div class="chat-input"><textarea id="caseAskInput" rows="1" placeholder="就这条记录问点什么… Enter 发送"></textarea>' +
    '<button class="chat-send" id="caseAskSend" type="button" aria-label="发送提问" title="发送"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></div>' +
    '<div class="chat-foot">AI 由云端模型生成，仅作文化参考；这条记录的盘面与提问会发送至云端</div></div>';
}
function buildCaseSystem(c, cache) {
  const L = [
    '你是「玄决」的传统文化解释助手。用户回头看一条旧问事记录，你要做的是解释这一课的术语与依据、帮他把当时没想清楚的地方问清楚，而不是替他下判断。',
    '硬性要求：',
    '0. 只依据下方给出的盘面与记录，不编造未提供的星曜、神煞或事件；',
    '1. 不回答"该不该/选哪个"这类替用户拍板的问题，改写成"可以先核实什么""哪些迹象值得观察"；',
    '2. 盘面是当时的短期参考，不是对现实的事实预测；不做绝对化断言；',
    '3. 涉及健康仅作文化参考，必要时提示就医；禁止法事、符咒、消灾等说法；',
    '4. 回答控制在 350 字内，可用小标题或分点，关键处可用 **加粗**。'
  ].join('\n');
  let ctx = '\n\n# 问事记录\n';
  ctx += '问题：' + c.desc + '\n';
  ctx += '问题类型：' + c.qType + '　起课时间：' + fmtDT(caseCastDate(c)) + '\n';
  const name = cache.current;
  const cur = name === '大六壬' ? cache['大六壬'].comp : (cache[name] && cache[name].comp);
  if (cur) {
    const facts = factsOf(name, cur, c);
    if (facts.length) ctx += '\n# ' + name + ' 盘面事实\n' + facts.map(([k, v]) => k + '：' + v).join('；') + '\n';
    const p = cur.plain;
    if (p) {
      ctx += '\n# 规则化断语摘要（供参考，需复核）\n';
      ctx += '倾向：' + p.tendency + '\n状态：' + p.state + '\n';
      if (p.risks && p.risks.length) ctx += '风险：' + p.risks.join('；') + '\n';
      ctx += '宜：' + (p.doAct || []).slice(0, 4).join('；') + '\n忌：' + (p.dontAct || []).slice(0, 4).join('；') + '\n';
      if (p.signals && p.signals.length) ctx += '观察信号：' + p.signals.slice(0, 4).join('；') + '\n';
    }
    const srcs = sourcesOf(name, cur);
    if (srcs.length) ctx += '\n# 依据\n' + srcs.map(s => '- ' + s).join('\n') + '\n';
  }
  const card = c.card || {};
  const cardRows = QCARD_FIELDS.filter(([k]) => card[k]).map(([k, label]) => label + '：' + card[k]);
  if (cardRows.length) ctx += '\n# 当时的问题卡\n' + cardRows.join('\n') + '\n';
  const plan = c.plan || {};
  if (plan.judgment) ctx += '\n# 当时的判断\n' + plan.judgment + '\n';
  if (plan.action) ctx += '当时的行动打算：' + plan.action + '\n';
  if (plan.signals) ctx += '当时预期看到的信号：' + plan.signals + '\n';
  return L + ctx;
}
function bindCaseAsk(c, cache) {
  const box = $('#caseAskMsgs');
  if (!box) return;
  const paint = () => {
    const msgs = caseAskHist[c.id] || [];
    box.innerHTML = msgs.length ? msgs.map(m => m.role === 'user'
      ? '<div class="msg user">' + esc(m.content) + '</div>'
      : '<div class="msg ai">' + md2html(m.content) + '</div>').join('')
      : '<div class="msg ai">' + md2html('这条记录已经起过课。想问当时那一课在讲什么、依据哪条规则，或者你当时的判断漏了什么，都可以直接问。') + '</div>';
    box.scrollTop = box.scrollHeight;
  };
  paint();
  const input = $('#caseAskInput');
  const send = $('#caseAskSend');
  const doSend = () => {
    const text = input.value.trim();
    if (!text || caseAskBusy) { if (!text) input.focus(); return; }
    input.value = ''; input.style.height = 'auto';
    const msgs = caseAskHist[c.id] || (caseAskHist[c.id] = []);
    msgs.push({ role: 'user', content: text });
    paint();
    askCaseCloud(c, cache, paint);
  };
  send.onclick = doSend;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
  });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 96) + 'px'; });
  $$('#caseAskSuggest .chip').forEach(ch => ch.onclick = () => {
    if (caseAskBusy) return;
    input.value = ch.dataset.q; doSend();
  });
}
async function askCaseCloud(c, cache, paint) {
  caseAskBusy = true;
  const send = $('#caseAskSend'); if (send) send.disabled = true;
  let content = '';
  try {
    const ensured = await Cloud.ensure();
    if (ensured.registered) credentialModal(ensured.s, true);
    const msgs = caseAskHist[c.id] || [];
    const j = await Cloud.req('/v1/ai/chat', {
      method: 'POST',
      body: {
        messages: [{ role: 'system', content: buildCaseSystem(c, cache) }]
          .concat(msgs.slice(-20).map(m => ({ role: m.role, content: m.content }))),
        scene: 'decision'
      }
    });
    content = (j && j.content || '').trim();
    if (!content) content = '云端这次没有给出有效回复，请换个问法再试一次。';
  } catch (e) {
    content = '⚠ ' + (e.message || '云端连接失败，请稍后重试。');
  }
  const msgs = caseAskHist[c.id] || (caseAskHist[c.id] = []);
  msgs.push({ role: 'assistant', content });
  caseAskBusy = false;
  if (send) send.disabled = false;
  paint();
}

// 六爻「重摇」：同一时刻重新随机起卦，刷新缓存与当前视图/盘面并重播掷钱动画
async function replayLiuYao(btn) {
  if (btn.disabled) return;
  const toss = btn.closest('.coin-toss');
  if (!toss) return;
  const inBoard = !!toss.closest('#board');
  const m = location.hash.match(/^#\/case\/(.+)$/);
  let date, qtype, holder, isCurrent;
  let caseId = null;
  if (m) {
    caseId = decodeURIComponent(m[1]);
    const c = getCase(caseId);
    const cache = caseCache[caseId];
    if (!c || !cache || !cache['六爻']) return;
    date = new Date(c.createdAt); qtype = c.qType;
    holder = cache['六爻']; isCurrent = cache.current === '六爻';
  } else {
    const r = getRt();
    if (!r.others['六爻']) return;
    date = r.date; qtype = '其他';
    holder = r.others['六爻']; isCurrent = r.current === '六爻';
  }
  if (!holder.comp) return;
  btn.disabled = true;
  try {
    // 真实三枚铜钱：三字=老阴6(1/8) 两字一背=少阳7(3/8) 一字两背=少阴8(3/8) 三背=老阳9(1/8)
    const yaos = [];
    for (let i = 0; i < 6; i++) {
      let bei = 0;
      for (let c = 0; c < 3; c++) if (Math.random() < 0.5) bei++;
      yaos.push({ val: [6, 7, 8, 9][bei] });
    }
    const comp = ShuShu.compute('六爻', { date, questionType: qtype, askInfo: { yaos, date, note: '手动重摇' } });
    holder.comp = comp;
    if (inBoard && app.classList.contains('board-open')) {
      genericBoard('六爻', comp); // openBoard 内部会 Fx.enhance 重播动画
    } else if (isCurrent) {
      const z = $('#readZone');
      if (z) {
        z.innerHTML = readingBlock('六爻', comp);
        if (window.Fx) Fx.enhance(z);
        const b = $('[data-board]', z);
        if (b) b.onclick = () => {
          if (caseId) { const cache = caseCache[caseId]; genericBoard('六爻', cache['六爻'].comp); }
          else genericBoard('六爻', getRt().others['六爻'].comp);
        };
      }
    }
  } catch (e) {
    toast('重摇失败，请再试一次');
    btn.disabled = false;
  }
}
// 复盘三问的取值表：弹窗选项、详情回显与行为分布统计共用同一份
const RV_BASIS = ['帮上了', '部分有用', '没帮上', '没想起来看'];
const RV_ACTION = ['行动了', '部分行动', '没有行动', '时机还没到'];
function reviewTriplet(rv) {
  if (!rv) return '';
  const parts = [];
  if (rv.happened && XD.OUTCOME_LABEL[rv.happened]) parts.push('实际走向：' + XD.OUTCOME_LABEL[rv.happened]);
  if (rv.basis) parts.push('依据：' + rv.basis);
  if (rv.action) parts.push('行动：' + rv.action);
  return parts.join(' · ');
}
function reviewModal(c) {
  const rv = c.review || XD.blankReview();
  const m = openModal(
    '<h3>复盘 · 不是查"准不准"</h3>' +
    '<p>你当时留下了判断与行动。现在回头，看三件事——结果是否发生、依据是否帮上忙、你是否行动了。</p>' +
    '<div class="rv-block"><label>事情的实际走向</label><select id="rvOutcome">' +
    ['yes', 'partial', 'no', 'unclear'].map(x => '<option value="' + x + '"' + (rv.happened === x ? ' selected' : '') + '>' + XD.OUTCOME_LABEL[x] + '</option>').join('') +
    '</select></div>' +
    '<div class="rv-block"><label>当时的盘面依据，帮你理清了吗</label><select id="rvBasis">' +
    RV_BASIS.map(x => '<option' + (rv.basis === x ? ' selected' : '') + '>' + x + '</option>').join('') +
    '</select></div>' +
    '<div class="rv-block"><label>你按当时的判断行动了吗</label><select id="rvAction">' +
    RV_ACTION.map(x => '<option' + (rv.action === x ? ' selected' : '') + '>' + x + '</option>').join('') +
    '</select></div>' +
    '<div class="rv-block"><label>实际发生了什么（留几句，只给你自己）</label>' +
    '<textarea id="rvNote" rows="3" placeholder="例如：接了一个电话，信息核实时发现对方团队刚重组…">' + esc(rv.note || '') + '</textarea></div>' +
    '<div class="modal-foot"><button class="btn ghost" data-act="no">取消</button>' +
    '<button class="btn primary" data-act="yes">保存复盘</button></div>'
  );
  $('[data-act=no]', m.root).onclick = m.close;
  $('[data-act=yes]', m.root).onclick = () => {
    c.review = {
      happened: $('#rvOutcome', m.root).value,
      basis: $('#rvBasis', m.root).value,
      action: $('#rvAction', m.root).value,
      note: $('#rvNote', m.root).value.trim(),
      at: new Date().toISOString()
    };
    c.reviewed = true;
    saveCase(c); renderRecent(); m.close(); renderCase(c.id); toast('复盘已保存');
  };
}

/* ============================================================
   视图：命盘 —— 终身命理（八字 × 紫微斗数 × AI 问对）
   排盘复用同源引擎 ShuShu.baZiByBirth / ziWeiDouShu，零算法改动。
   ============================================================ */
const K_MING = 'xj_web_ming';
const K_MING_CHAT = 'xj_web_ming_chat';
const K_CLOUD = 'xj_web_cloud';
const MING_CITIES = ['北京','上海','广州','深圳','成都','杭州','南京','武汉','西安','重庆','天津','苏州','郑州','长沙','福州','沈阳','哈尔滨','长春','石家庄','太原','济南','青岛','合肥','南昌','昆明','贵阳','南宁','海口','兰州','银川','西宁','乌鲁木齐','拉萨','呼和浩特','台北','香港','澳门'];
const WX_HEX = { '金': '#B7924B', '木': '#5B9A6E', '水': '#5790B5', '火': '#D0744F', '土': '#A8915E' };
let mingCache = null; // {profile,bazi,ziwei}
let mingBusy = false;

/* 城市经度库：与 APK 端共用 data/ziwei/cities.json（约 484 城），懒加载不占首屏 */
let _cityIndex = null;
function loadCityIndex() {
  if (_cityIndex) return Promise.resolve(_cityIndex);
  if (!window.ZiweiSolar || !ZiweiSolar.loadCities) return Promise.resolve([]);
  try {
    return ZiweiSolar.loadCities().then(data => {
      const out = [];
      ((data && data.provinces) || []).forEach(p => (p.cities || []).forEach(c => out.push({ name: c.name, province: p.name, longitude: c.longitude })));
      ((data && data.extra) || []).forEach(c => out.push({ name: c.name, province: '', longitude: c.longitude }));
      _cityIndex = out;
      return out;
    }).catch(() => []);
  } catch (e) { return Promise.resolve([]); }
}
/* 城市名 → 经度：先精确（忽略「市/省/县/区」后缀），再双向包含取最长匹配 */
function resolveLongitude(text, list) {
  if (!text || !list || !list.length) return null;
  const raw = String(text).trim();
  const norm = raw.replace(/[市省县区]$/, '');
  if (!norm) return null;
  let hit = list.find(c => c.name === raw) || list.find(c => c.name.replace(/[市省县区]$/, '') === norm);
  if (!hit) {
    const cands = list.filter(c => c.name.indexOf(norm) >= 0 || norm.indexOf(c.name.replace(/[市省县区]$/, '')) >= 0);
    if (cands.length) { cands.sort((a, b) => b.name.length - a.name.length); hit = cands[0]; }
  }
  return hit && typeof hit.longitude === 'number' ? hit.longitude : null;
}
function fillCityDatalist() {
  const dl = $('#cityList') || $('#hhCityList');
  if (!dl) return Promise.resolve();
  return loadCityIndex().then(list => {
    if (!Array.isArray(list) || !list.length) { cityIndexHint(dl); return; }
    dl.innerHTML = list.map(c => '<option value="' + esc(c.name) + '"></option>').join('');
  }).catch(() => cityIndexHint(dl));
}
// 城市索引解析失败必须看得见：之前静默返回空数组，用户以为「选不了城市」
function cityIndexHint(dl) {
  const wrap = dl.closest('.m-field') || dl.parentNode;
  if (!wrap || $('.city-idx-hint', wrap)) return;
  const p = document.createElement('p');
  p.className = 'm-note-line city-idx-hint';
  p.textContent = '城市索引加载失败，暂时无法按城市名联想；请检查网络后刷新页面重试。';
  wrap.appendChild(p);
}

function getProfile() { return LS.get(K_MING, null); }
function birthInfoOf(p) {
  const d0 = new Date(p.iso);
  const d = p.unknownHour ? new Date(d0.getFullYear(), d0.getMonth(), d0.getDate(), 12, 0) : d0;
  return {
    date: d, gender: p.gender, unknownHour: !!p.unknownHour,
    zhenTaiyang: !!p.zhenTaiyang, place: p.place || '',
    longitude: typeof p.longitude === 'number' ? p.longitude : null
  };
}

/* ---------- 云客户端（与 APK 端同契约：/v1/auth/* + /v1/ai/chat） ---------- */
const Cloud = {
  all() { return LS.get(K_CLOUD, null); },
  save(s) { LS.set(K_CLOUD, s); },
  // 与 APK 端同名的登录态判断：engines/classics.js 的向量检索靠它决定要不要发请求。
  // 缺了它那边只能「先发一次、吃 401 再降级」，白白多一次往返。
  isLoggedIn() { const s = this.all(); return !!(s && s.refresh); },
  rand(n) {
    const a = 'abcdefghjkmnpqrstuvwxyz23456789';
    let out = '';
    try {
      const buf = new Uint8Array(n);
      crypto.getRandomValues(buf);
      for (let i = 0; i < n; i++) out += a[buf[i] % a.length];
    } catch (e) { for (let i = 0; i < n; i++) out += a[Math.floor(Math.random() * a.length)]; }
    return out;
  },
  genToken() {
    const s = this.rand(24);
    return s.replace(/(.{4})(?=.)/g, '$1-');
  },
  genRecovery() { return 'xj-' + this.rand(20); },
  // 请求统一出口：带超时（避免网络卡死永久转圈）、502/503/504 与网络抖动自动重试一次、
  // 401 自动续期；register/refresh 传 retry=false 不做自动重试（避免重复建号）。
  async req(path, opts, retry) {
    opts = opts || {};
    const s = this.all();
    const headers = {};
    if (s && s.access) headers.authorization = 'Bearer ' + s.access;
    let body = opts.body;
    if (body) { headers['content-type'] = 'application/json'; body = JSON.stringify(body); }
    const method = opts.method || 'GET';
    const isChat = path === '/v1/ai/chat';
    const isKb = path === '/v1/kb/search';
    const timeoutMs = opts.timeoutMs || (isChat ? 90000 : (isKb ? 25000 : 30000));
    const maxAttempts = (retry === false) ? 1 : ((isChat || isKb || method === 'GET') ? 2 : 1);

    let lastErr = null;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const ac = new AbortController();
      const timer = setTimeout(() => { try { ac.abort(); } catch (e) {} }, timeoutMs);
      const onOuterAbort = () => { try { ac.abort(); } catch (e) {} };
      if (opts.signal) {
        if (opts.signal.aborted) ac.abort();
        else opts.signal.addEventListener('abort', onOuterAbort, { once: true });
      }
      let res, txt;
      try {
        res = await fetch(path, { method, headers, body, signal: ac.signal });
        txt = await res.text();
      } catch (e) {
        clearTimeout(timer);
        if (opts.signal) opts.signal.removeEventListener('abort', onOuterAbort);
        const aborted = (e && e.name === 'AbortError') || (opts.signal && opts.signal.aborted);
        const err = new Error(aborted ? '请求超时，请检查网络后重试。' : '网络连接失败，请检查网络后重试。');
        err.status = 0; err.code = aborted ? 'timeout' : 'network';
        if (attempt + 1 < maxAttempts && !(opts.signal && opts.signal.aborted)) {
          lastErr = err;
          await new Promise(r => setTimeout(r, 600));
          continue;
        }
        throw err;
      }
      clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener('abort', onOuterAbort);
      let j = null;
      try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = { raw: txt }; }
      if (res.status === 401 && retry !== false && s && s.refresh) {
        const rj = await this.req('/v1/auth/refresh', { method: 'POST', body: { refresh: s.refresh }, timeoutMs: 20000 }, false);
        s.access = rj.access; s.refresh = rj.refresh; this.save(s);
        return this.req(path, opts, false);
      }
      if (!res.ok) {
        const code = j && j.error;
        if (attempt + 1 < maxAttempts && [502, 503, 504].includes(res.status)) {
          await new Promise(r => setTimeout(r, 600));
          continue;
        }
        const msg = ({
          daily_limit_reached: '今日额度已用完，明天再来。',
          rate_limited: '提问太频繁了，请稍后再试。',
          global_daily_limit_reached: '全站今日额度已用完，请明天再来。',
          ai_not_configured: '站长尚未配置模型，AI 问答暂不可用。',
          ai_no_video_model: '当前场景没有可用的模型，AI 问答暂不可用。',
          ai_proxy_disabled: '云端 AI 暂未开启。',
          upstream_timeout: '模型响应超时，请稍后重试。',
          upstream_unreachable: '连不上模型服务，请稍后重试。',
          upstream_unauthorized: '模型服务鉴权失败，请联系站长检查配置。',
          upstream_not_found: '模型或接口不存在，请联系站长检查配置。',
          upstream_quota_exceeded: '模型账户额度不足或欠费，请充值或更换模型 Key；本次未扣次数。',
          upstream_rate_limited: '模型服务限流中，请稍后再试。',
          upstream_error: '模型服务开小差了，请稍后重试。',
          upstream_rejected: '模型服务拒绝了这次请求，请换个问法。',
          upstream_bad_shape: '模型返回的格式不对，请稍后重试。',
          upstream_empty: '模型这次没有给出内容，请换个问法再试一次。',
          upstream_too_large: '这次内容超出模型长度限制，请精简后再试。',
          quota_exceeded: '今日云端问答额度已用完，明天再来。',
          logged_out: '云端会话已失效，请重新连接。',
          ai_disabled: '云端 AI 暂未开启。'
        })[code] || (res.status === 429 ? '请求过于频繁，请稍候再试。' :
          res.status === 503 ? '云端 AI 暂未开启。' :
          (res.status === 401 || res.status === 403) ? '云端会话已失效，请重新连接。' :
          res.status >= 500 ? '云端服务异常，请稍后重试。' : '云端 AI 调用失败，请稍后重试。');
        const err = new Error(msg); err.status = res.status; err.code = code; throw err;
      }
      return j;
    }
    throw lastErr || new Error('网络连接失败，请检查网络后重试。');
  },
  // 应用启动时预热一次云端（Render 免费实例冷启动需要 20–60 秒）：
  // 提前唤醒后，用户第一次点 AI 问答不必等冷启动。
  warmup() {
    if (this._warm) return;
    this._warm = true;
    try { fetch('/v1/kb/status', { method: 'GET', cache: 'no-store' }).catch(() => {}); } catch (e) {}
  },
  async ensure() {
    const s = this.all();
    if (s && s.access) return { s, registered: false };
    // 单飞：页面刚打开时可能同时发起多条 AI 请求，不能各自注册出一个新账号
    if (this._ensuring) return this._ensuring;
    this._ensuring = (async () => {
      const cur = this.all();
      if (cur && cur.refresh) {
        try {
          const rj = await this.req('/v1/auth/refresh', { method: 'POST', body: { refresh: cur.refresh }, timeoutMs: 20000 }, false);
          const saved = Object.assign({}, cur, { access: rj.access, refresh: rj.refresh });
          this.save(saved);
          return { s: saved, registered: false };
        } catch (e) { /* 续期失败则重新注册 */ }
      }
      const token = this.genToken(), recovery = this.genRecovery();
      const j = await this.req('/v1/auth/register', { method: 'POST', body: { token, recovery, deviceName: 'web' }, timeoutMs: 20000 }, false);
      const saved = { token, recovery, access: j.access, refresh: j.refresh, userId: j.userId, at: Date.now() };
      this.save(saved);
      return { s: saved, registered: true };
    })().finally(() => { this._ensuring = null; });
    return this._ensuring;
  }
};
// engines/classics.js 的 searchVector 走 window.Cloud 才能带上鉴权；不挂载就退化成裸 fetch，
// /v1/kb/search 改鉴权后会 401，向量检索静默失效。
window.Cloud = Cloud;
// 成功响应带 remaining 时才显示今日剩余次数；服务端没返回就不显示
function quotaText(j) {
  const n = j && typeof j.remaining === 'number' && isFinite(j.remaining) ? j.remaining : null;
  return n == null ? '' : '今日剩余 ' + n + ' 次';
}

/* ---------- 视图渲染 ---------- */
function renderMing() {
  const p = getProfile();
  if (!p) { renderMingForm(null); return; }
  const info = birthInfoOf(p);
  let bazi = null, baziErr = '';
  try { bazi = ShuShu.baZiByBirth(info); } catch (e) { baziErr = String(e.message || e); }
  mingCache = { profile: p, bazi, ziwei: null };

  let h = '<div class="reading-inner" data-view="ming">';
  h += mingHeadHTML(p, bazi);
  h += '<div class="ming-grid"><div class="ming-left" id="mingLeft">';
  if (bazi) {
    h += baziHTML(bazi.result);
  } else {
    h += '<div class="m-panel"><p class="b-note">八字排盘失败：' + esc(baziErr) + '</p></div>';
  }
  h += '<div id="zwBody"><div class="m-panel"><h3>紫微斗数<span class="sub">十二宫 · 四化 · 大限流年</span></h3>' +
    '<div class="zw-loading"><span class="spin" style="display:inline-block;width:14px;height:14px;border:2px solid var(--line-2);border-top-color:var(--clay);border-radius:50%;animation:spin .7s linear infinite;margin-right:9px;vertical-align:-2px"></span>正在安星布斗…</div></div></div>';
  h += '</div>';
  h += chatHTML();
  h += '</div></div>';
  view.innerHTML = h;
  bindMingHead();
  bindChat();
  if (window.Fx) Fx.enhance(view);
  // 五行条生长
  setTimeout(() => {
    $$('.wx-fill').forEach(f => { f.style.width = f.dataset.v + '%'; });
  }, 120);
  // 紫微懒加载（iztro 库较大）
  ensureVendor('紫微斗数').then(ok => {
    const box = $('#zwBody');
    if (!box) return;
    if (!ok) { box.innerHTML = '<div class="m-panel"><h3>紫微斗数</h3><p class="b-note">紫微排盘库加载失败，请刷新重试。</p></div>'; return; }
    let zw = null;
    try { zw = ShuShu.ziWeiDouShu(info); } catch (e) {
      box.innerHTML = '<div class="m-panel"><h3>紫微斗数</h3><p class="b-note">排盘异常：' + esc(String(e.message || e)) + '</p></div>';
      return;
    }
    mingCache.ziwei = zw;
    box.innerHTML = ziweiHTML(zw);
    if (window.Fx) Fx.enhance(box);
  });
}

function mingHeadHTML(p, bazi) {
  const d = new Date(p.iso);
  const solar = d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  const tags = [];
  tags.push('<span class="m-tag">' + (p.gender === '女' ? '女命' : '男命') + '</span>');
  if (p.unknownHour) tags.push('<span class="m-tag warn">时辰未知 · 午时参考</span>');
  if (p.zhenTaiyang && p.place) tags.push('<span class="m-tag gold">真太阳时 · ' + esc(p.place) + '</span>');
  const note = bazi && bazi.result && bazi.result.zhenTaiyangNote ? esc(bazi.result.zhenTaiyangNote) : '';
  return '<div class="m-panel ming-head"><div>' +
    '<div class="kicker" style="margin-bottom:8px">终身命盘 · 八字 × 紫微</div>' +
    '<div class="ming-title">命盘</div>' +
    '<div class="ming-sub"><span>公历 ' + esc(solar) + '</span>' + tags.join('') + (note ? '<span>' + note + '</span>' : '') + '</div>' +
    '</div><div class="ming-actions"><button class="btn ghost sm" id="mingEdit">修改生辰</button></div></div>';
}

function baziHTML(comp) {
  const R = comp;
  let h = '<div class="m-panel"><h3>四柱八字<span class="sub">立春换年 · 节令换月</span></h3><div class="bazi-pillars">';
  R.pillars.forEach(p => {
    h += '<div class="bp' + (p.name === '日柱' ? ' day' : '') + (p.unknown ? ' unknown' : '') + '">' +
      '<div class="bp-lab">' + p.name + '</div>' +
      '<div class="bp-gan wx-' + (p.ganWx || '') + '">' + esc(p.gan || '—') + '</div>' +
      '<div class="bp-zhi wx-' + (p.zhiWx || '') + '">' + esc(p.zhi || '—') + '</div>' +
      '<div class="bp-ss">' + esc(p.ganShen || '') + '</div>' +
      '<div class="bp-cg">' + (p.cangGan || []).map(c => esc(c.gan) + '<span style="opacity:.7">' + esc(c.shiShen ? '·' + c.shiShen : '') + '</span>').join('　') + '</div>' +
      '<div class="bp-ny">' + esc(R.naYin[p.name] || '') + '</div></div>';
  });
  h += '</div></div>';

  // 日主 · 喜用 · 五行
  const maxCnt = Math.max.apply(null, Object.keys(R.wxCountAll).map(k => R.wxCountAll[k]).concat([1]));
  h += '<div class="m-panel"><h3>日主喜用<span class="sub">强弱 · 调候 · 五行分布</span></h3>' +
    '<div class="m-tags" style="margin-bottom:14px">' +
    '<span class="m-tag clay">日主 ' + esc(R.dayGan) + ' · ' + esc(R.dayWx) + '</span>' +
    '<span class="m-tag ' + (R.dayStrong ? 'good' : 'warn') + '">' + (R.dayStrong ? '身偏强' : '身偏弱') + '</span>' +
    '<span class="m-tag gold">用神 · ' + esc(R.yongShen) + '</span>' +
    (R.xiJi.xi || []).map(x => '<span class="m-tag good">喜 ' + x + '</span>').join('') +
    (R.xiJi.ji || []).map(x => '<span class="m-tag warn">忌 ' + x + '</span>').join('') +
    '</div>' +
    '<p style="font-size:12.5px;color:var(--ink-3);line-height:1.7;margin-bottom:15px">' + esc(R.xiJi.reason) + '；' + esc(R.xiJi.tiaoHou) + '</p>' +
    '<div class="wx-bars">' +
    ['金','木','水','火','土'].map(w =>
      '<div class="wx-row"><span class="w-lab wx-' + w + '">' + w + '</span>' +
      '<span class="wx-track"><span class="wx-fill" data-v="' + (R.wxCountAll[w] / maxCnt * 100).toFixed(0) + '" style="background:' + WX_HEX[w] + '"></span></span>' +
      '<span class="w-cnt">' + R.wxCountAll[w] + '</span></div>').join('') +
    '</div></div>';

  // 大运
  const nowY = new Date().getFullYear();
  const birthY = R.birthDate.getFullYear();
  const age = nowY - birthY + 1;
  let curIdx = R.daYun.findIndex(d => age >= d.startAge && age <= d.endAge);
  if (curIdx < 0) curIdx = 0;
  h += '<div class="m-panel"><h3>大运<span class="sub">' + (R.daYunForward ? '阳年顺行' : '阴年逆行') + ' · ' + R.daYunStartAge.toFixed(1) + '岁起运</span></h3>' +
    '<div class="dy-scroll">' + R.daYun.map((d, i) =>
      '<div class="dy-step' + (i === curIdx ? ' cur' : '') + '"><div class="dy-gz wx-' + esc(d.ganWx) + '">' + esc(d.gz) + '</div>' +
      '<div class="dy-age">' + d.startAge + '-' + d.endAge + '岁</div>' +
      '<div class="dy-year">' + d.startYear + '-' + d.endYear + '</div>' +
      '<div class="dy-ss">' + esc(d.ganShen) + '</div></div>').join('') + '</div>' +
    '<div class="dy-now"><span class="m-tag clay">当前 ' + esc(R.daYun[curIdx].gz) + ' 运</span>' +
      '<span class="m-tag">流年 ' + esc(R.liuNian.gz) + '</span>' +
      '<span class="m-tag">流月 ' + esc(R.liuYue.gz) + '</span></div></div>';

  // 格局 · 神煞 · 刑冲
  const ssTags = Object.keys(R.shenSha).map(k => {
    const v = R.shenSha[k];
    const t = Array.isArray(v) ? v.join('/') : String(v);
    if (!t) return '';
    return '<span class="m-tag">' + esc(k) + ' ' + esc(t) + '</span>';
  }).join('');
  h += '<div class="m-panel"><h3>格局 · 神煞<span class="sub">子平定格 · 古法神煞</span></h3>' +
    '<div class="m-tags" style="margin-bottom:12px"><span class="m-tag gold">' + esc(R.geJu.name) + '</span></div>' +
    '<p style="font-size:12.5px;color:var(--ink-2);line-height:1.7;margin-bottom:13px">' + esc(R.geJu.method) + '。' + esc(R.geJu.yongShen) + '。</p>' +
    '<div class="m-tags" style="margin-bottom:12px">' + ssTags + '</div>' +
    '<p style="font-size:12px;color:var(--ink-3);line-height:1.7;margin-bottom:8px">刑冲合害：' + esc(R.xingChong.summary) + '</p>' +
    '<p style="font-size:12px;color:var(--ink-3);line-height:1.7">胎元 ' + esc(R.taiYuan.gz) + ' · 命宫 ' + esc(R.mingGong.gz) + ' · 身宫 ' + esc(R.shenGong.gz) + '</p>' +
    '</div>';
  return h;
}

/* ---------- 紫微斗数盘面 ---------- */
const ZW_POS = { '寅': [4, 1], '卯': [3, 1], '辰': [2, 1], '巳': [1, 1], '午': [1, 2], '未': [1, 3], '申': [1, 4], '酉': [2, 4], '戌': [3, 4], '亥': [4, 4], '子': [4, 3], '丑': [4, 2] };
function ziweiHTML(comp) {
  if (!comp || !comp.result) {
    return '<div class="m-panel"><h3>紫微斗数</h3><p class="b-note">' + esc((comp && comp.error) || '紫微排盘失败') + '</p></div>';
  }
  const R = comp.result, a = R.astrolabe;
  const soulP = R.soulPalace, bodyP = R.bodyPalace;
  const decP = R.decadal && R.decadal.palaceName;
  const yrP = R.yearly && R.yearly.palaceName;
  const mut = {};
  (R.siHua && R.siHua.byPalace || []).forEach(x => { if (x.palace && x.star) mut[x.palace + '|' + x.star] = x.type; });

  let cells = '';
  (a.palaces || []).forEach(p => {
    const pos = ZW_POS[p.earthlyBranch] || [1, 1];
    const cls = ['zw-cell'];
    if (p.name === soulP) cls.push('soul');
    if (p.name === decP) cls.push('decadal');
    if (p.name === yrP) cls.push('yearly');
    const majors = (p.majorStars || []).map(s => {
      const t = mut[p.name + '|' + s.name] || s.mutagen || '';
      return '<span class="' + (t ? 'mut-' + t : '') + '">' + esc(s.name) + '</span>' +
        (s.brightness ? '<span class="zh">' + esc(String(s.brightness).slice(0, 1)) + '</span>' : '');
    }).join(' ');
    const mins = (p.minorStars || []).map(s => s.name).concat((p.adjectiveStars || []).map(s => s.name)).join(' ');
    const marks = [];
    if (p.name === soulP) marks.push('<span class="zw-mk mk-soul">命</span>');
    if (p.name === bodyP) marks.push('<span class="zw-mk mk-soul" style="background:var(--ink-3)">身</span>');
    if (p.name === decP) marks.push('<span class="zw-mk mk-dec">限</span>');
    if (p.name === yrP) marks.push('<span class="zw-mk mk-yr">年</span>');
    cells += '<div class="' + cls.join(' ') + '" style="grid-row:' + pos[0] + ';grid-column:' + pos[1] + '">' +
      '<div class="zw-top"><span class="zw-name">' + esc(p.name) + '</span><span class="zw-gz">' + esc(p.heavenlyStem + p.earthlyBranch) + '</span>' +
      '<span class="zw-marks">' + marks.join('') + '</span></div>' +
      '<div class="zw-maj">' + (majors || '<span style="color:var(--ink-3);font-size:11px">空宫</span>') + '</div>' +
      '<div class="zw-min">' + esc(mins) + '</div></div>';
  });

  const si4 = R.siHua;
  const si4Tags = si4 ? [
    '<span class="m-tag" style="color:var(--gold)">化禄 ' + esc(si4.化禄) + '</span>',
    '<span class="m-tag clay">化权 ' + esc(si4.化权) + '</span>',
    '<span class="m-tag" style="color:#5B7FA6">化科 ' + esc(si4.化科) + '</span>',
    '<span class="m-tag warn">化忌 ' + esc(si4.化忌) + '</span>'
  ].join('') : '';

  let h = '<div class="m-panel"><h3>紫微斗数<span class="sub">命宫 ' + esc(soulP) + ' · 身宫 ' + esc(bodyP) + '</span></h3>';
  if (R.dstHint) h += '<p class="zw-dst">' + esc(R.dstHint) + '</p>';
  h += '<div class="m-tags" style="margin-bottom:13px">' +
    '<span class="m-tag clay">命宫 ' + esc(soulP) + (R.majorStars.length ? ' · ' + R.majorStars.join('、') : ' · 空宫') + '</span>' +
    '<span class="m-tag">身宫 ' + esc(bodyP) + '</span>' +
    '<span class="m-tag gold">五行局 ' + esc(a.fiveElementsClass || '—') + '</span>' +
    '<span class="m-tag">命主 ' + esc(a.soul || '—') + ' · 身主 ' + esc(a.body || '—') + '</span>' +
    si4Tags + '</div>';
  if (R.solarTime) {
    const st = R.solarTime;
    const fmt = v => (v > 0 ? '+' : '') + Math.round(v);
    h += '<p class="zw-solar">真太阳时 ' + pad(st.hour) + ':' + pad(st.minute) +
      (st.dayOffset ? '（' + (st.dayOffset > 0 ? '次日' : '前一日') + '）' : '') +
      ' · 经度修正 ' + fmt(st.longitudeCorrectionMinutes) + ' 分 · 均时差 ' + fmt(st.equationOfTimeMinutes) + ' 分</p>';
  }
  if (R.mingSummary && (R.mingSummary.nature || (R.mingSummary.keywords && R.mingSummary.keywords.length))) {
    const ms = R.mingSummary;
    h += '<p class="zw-ming">命宫气质：' + (ms.nature ? '<b>' + esc(ms.nature) + '</b>' : '') +
      (ms.keywords && ms.keywords.length ? ' · ' + esc(ms.keywords.join('、')) : '') + '</p>';
  }
  if (R.patterns && R.patterns.length) {
    const lvLabel = { excellent: '上格', good: '吉格', neutral: '平格', caution: '留意' };
    h += '<div class="zw-patterns"><div class="zw-pat-t">命格识别 · ' + R.patterns.length + '</div>';
    R.patterns.slice(0, 6).forEach(p => {
      const lv = p.level || 'neutral';
      h += '<div class="zw-pat lv-' + esc(lv) + '"><div class="zw-pat-h"><span class="zw-pat-name">' + esc(p.name || '') + '</span>' +
        '<span class="zw-pat-lv">' + esc(lvLabel[lv] || '') + '</span></div>' +
        (p.description ? '<div class="zw-pat-d">' + esc(p.description) + '</div>' : '') + '</div>';
    });
    h += '</div>';
  }
  if (R.decadal) h += '<p style="font-size:12.5px;color:var(--ink-2);margin-bottom:12px">大限 ' + esc(R.decadal.palaceName) + '（' + R.decadal.startAge + '-' + R.decadal.endAge + '岁）' +
    (R.decadal.stars && R.decadal.stars.length ? ' · ' + esc(R.decadal.stars.join('、')) : '') +
    (R.yearly ? '　流年 ' + esc(R.yearly.yearlyGanZhi) + ' 走' + esc(R.yearly.palaceName) : '') + '</p>';
  h += '<div class="zw-grid">' + cells +
    '<div class="zw-center"><div class="zc-seal">' + brandMark() + '</div>' +
    '<div class="zc-ju">' + esc(a.fiveElementsClass || '') + '</div>' +
    '<div class="zc-zhu">命主 ' + esc(a.soul || '—') + ' · 身主 ' + esc(a.body || '—') + '</div>' +
    (si4 ? '<div class="zc-zhu" style="line-height:1.7">禄<span class="mut-禄">' + esc(si4.化禄) + '</span> · 权<span class="mut-权">' + esc(si4.化权) + '</span> · 科<span class="mut-科">' + esc(si4.化科) + '</span> · 忌<span class="mut-忌">' + esc(si4.化忌) + '</span></div>' : '') +
    '</div></div>';
  if (R.solarDate) h += '<p style="font-size:11.5px;color:var(--ink-3);margin-top:11px">出生 ' + esc(R.solarDate) + ' · 早子/晚子按 iztro 时辰校正</p>';
  h += '</div>';
  return h;
}

/* ---------- 合婚合盘（双人命盘 + 实时盘 + AI） ----------
   复用同源引擎：ShuShu.baZiByBirth / ziWeiDouShu + HeHun.analyze + computeMethod。
   本层只负责表单、取数、渲染与云端 AI 解读，不改任何算法。 */
const K_HEHUN = 'xj_web_hehun';
const HEHUN_METHODS = ['大六壬', '六爻', '梅花易数', '小六壬', '塔罗'];
function defaultHehun() {
  return {
    a: { gender: '男', iso: '1995-01-01T08:00', place: '', zhenTaiyang: false },
    b: { gender: '女', iso: '1993-01-01T08:00', place: '', zhenTaiyang: false },
    testTime: fmtDT(new Date()), methods: ['大六壬'],
    analysis: null, aBazi: null, bBazi: null, aZiwei: null, bZiwei: null, realtime: [],
    aiText: '', chat: [], aiBusy: false, computing: false, testLabel: ''
  };
}
let hehun = null;
function loadHehun() {
  if (hehun) return hehun;
  const saved = LS.get(K_HEHUN, null);
  hehun = Object.assign(defaultHehun(), saved || {});
  hehun.analysis = null; hehun.aBazi = null; hehun.bBazi = null;
  hehun.aZiwei = null; hehun.bZiwei = null; hehun.realtime = [];
  hehun.aiText = ''; hehun.chat = [];
  return hehun;
}
function saveHehunInput() {
  if (!hehun) return;
  LS.set(K_HEHUN, { a: hehun.a, b: hehun.b, testTime: hehun.testTime, methods: hehun.methods });
}

function hhPersonCard(tag, title, p) {
  return '<div class="m-panel hh-person">' +
    '<h3>' + esc(title) + '<span class="sub">' + esc(tag) + '</span></h3>' +
    '<div class="m-field" style="margin-top:0"><label>性别</label><div class="seg" id="hh' + tag + 'Seg">' +
    ['男', '女'].map(g => '<button type="button" data-g="' + g + '" class="' + (p.gender === g ? 'on' : '') + '">' + g + '命</button>').join('') +
    '</div></div>' +
    '<div class="m-field"><label>出生日期与时辰（公历）</label>' +
    '<input type="datetime-local" id="hh' + tag + 'Iso" value="' + esc(p.iso) + '"></div>' +
    '<div class="m-switch-row"><button class="switch' + (p.zhenTaiyang ? ' on' : '') + '" id="hh' + tag + 'Zhen" aria-label="真太阳时"></button>' +
    '<div><div>真太阳时校正</div><div class="msr-d">按出生地经度修正时辰交界</div></div></div>' +
    '<div class="m-field" id="hh' + tag + 'PlaceWrap" style="' + (p.zhenTaiyang ? '' : 'display:none') + '"><label>出生城市</label>' +
    '<input type="text" id="hh' + tag + 'Place" list="hhCityList" placeholder="如：上海，或 东经121.5°" value="' + esc(p.place || '') + '"></div>' +
    '</div>';
}

function renderHehun() {
  loadHehun();
  if (hehun.analysis) renderHehunResult(); else renderHehunForm();
}

function renderHehunForm() {
  const hh = loadHehun();
  let h = '<div class="reading-inner" data-view="hehun">';
  h += '<div class="kicker">合婚合盘 · 《三命通会》法</div>';
  h += '<h2 class="hh-title">两个人的合盘</h2>';
  h += '<p class="hh-intro">填双方出生信息，按《三命通会》的合婚法看五项：年命纳音、年支生肖、日主十神、夫妻宫、夫星/妻星得地。再由 AI 结合当下盘面写关系分析与建议——分值只是加权结果，不是对关系的判定。</p>';
  h += '<div class="hh-people">' + hhPersonCard('A', '甲方（我）', hh.a) + hhPersonCard('B', '乙方（对方）', hh.b) +
    '<datalist id="hhCityList"></datalist></div>';
  h += '<div class="m-panel"><h3>起盘时间与实时法门<span class="sub">看当下时机，不替代长期基础</span></h3>' +
    '<div class="m-field" style="margin-top:0"><label>起盘时间（默认此刻）</label><input type="datetime-local" id="hhTestTime" value="' + esc(hh.testTime) + '"></div>' +
    '<div class="m-field"><label>叠加实时盘（可多选）</label><div class="chips">' +
    HEHUN_METHODS.map(m => '<button type="button" class="chip ' + (hh.methods.indexOf(m) >= 0 ? 'on' : '') + '" data-hh-m="' + m + '">' + m + '</button>').join('') +
    '</div><p class="hh-note">实时盘只用于「当下时机」一段的参考，不计入五项评分；长期基础以年命、日柱与夫妻宫为主。</p></div>' +
    '<div class="hh-run"><button class="btn primary" id="hhRun">生成合婚分析<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></div>' +
    '<p class="m-note-line">合婚为传统术数文化参考，不构成婚姻决策依据；评分不决定你们能不能在一起。</p></div>';
  h += '</div>';
  view.innerHTML = h;
  if (window.Fx) Fx.enhance(view);
  bindHehunForm();
}

function bindHehunForm() {
  const hh = loadHehun();
  ['A', 'B'].forEach(tag => {
    const key = tag.toLowerCase();
    $$('#hh' + tag + 'Seg button').forEach(b => b.onclick = () => {
      hh[key].gender = b.dataset.g;
      $$('#hh' + tag + 'Seg button').forEach(x => x.classList.toggle('on', x === b));
      saveHehunInput();
    });
    const iso = $('#hh' + tag + 'Iso');
    if (iso) iso.onchange = () => { hh[key].iso = iso.value; saveHehunInput(); };
    const zhen = $('#hh' + tag + 'Zhen');
    const wrap = $('#hh' + tag + 'PlaceWrap');
    if (zhen) zhen.onclick = () => {
      hh[key].zhenTaiyang = !hh[key].zhenTaiyang;
      zhen.classList.toggle('on', hh[key].zhenTaiyang);
      if (wrap) wrap.style.display = hh[key].zhenTaiyang ? '' : 'none';
      saveHehunInput();
    };
    const place = $('#hh' + tag + 'Place');
    if (place) place.oninput = () => { hh[key].place = place.value.trim(); saveHehunInput(); };
  });
  const tt = $('#hhTestTime');
  if (tt) tt.onchange = () => { hh.testTime = tt.value; saveHehunInput(); };
  $$('[data-hh-m]').forEach(c => c.onclick = () => {
    const m = c.dataset.hhM;
    const i = hh.methods.indexOf(m);
    if (i >= 0) hh.methods.splice(i, 1); else hh.methods.push(m);
    c.classList.toggle('on', hh.methods.indexOf(m) >= 0);
    saveHehunInput();
  });
  const run = $('#hhRun');
  if (run) run.onclick = () => runHehunCompute(run);
  // 城市表按需加载，只用于输入联想与经度解析
  fillCityDatalist();
}

async function runHehunCompute(btn) {
  const hh = loadHehun();
  const aDate = new Date(hh.a.iso), bDate = new Date(hh.b.iso);
  if (isNaN(aDate.getTime()) || isNaN(bDate.getTime())) { toast('请填写双方有效的出生日期'); return; }
  if (hh.a.zhenTaiyang && !hh.a.place) { toast('甲方开启真太阳时后请填写出生城市'); return; }
  if (hh.b.zhenTaiyang && !hh.b.place) { toast('乙方开启真太阳时后请填写出生城市'); return; }
  let testDate = new Date(hh.testTime || Date.now());
  if (isNaN(testDate.getTime())) testDate = new Date();
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = '<span class="hh-spin"></span>排盘中…';
  hh.computing = true;
  try {
    await ensureVendor('紫微斗数');
    const cityList = await loadCityIndex();
    const mk = p => ({
      date: new Date(p.iso), gender: p.gender,
      zhenTaiyang: !!p.zhenTaiyang, place: p.place || '',
      longitude: p.zhenTaiyang ? resolveLongitude(p.place, cityList) : null
    });
    const aInfo = mk(hh.a), bInfo = mk(hh.b);
    const aBazi = ShuShu.baZiByBirth(aInfo);
    const bBazi = ShuShu.baZiByBirth(bInfo);
    if (!aBazi || !bBazi) throw new Error('八字排盘失败，请检查出生信息');
    let aZiwei = null, bZiwei = null;
    try { aZiwei = ShuShu.ziWeiDouShu(aInfo); } catch (e) {}
    try { bZiwei = ShuShu.ziWeiDouShu(bInfo); } catch (e) {}
    const realtime = [];
    for (const m of hh.methods) {
      try {
        await ensureVendor(m);
        // 【Bug】computeMethod 是 async：漏掉 await 时 r 是 Promise，
        // HeHun.analyze 读 item.result.plain 永远是 undefined，勾选的实时盘全部静默失效。
        const r = await computeMethod(m, testDate, '感情关系');
        if (r) realtime.push({ name: m, result: r });
      } catch (e) {}
    }
    const analysis = HeHun.analyze({
      a: { gender: hh.a.gender, bazi: aBazi, ziwei: aZiwei },
      b: { gender: hh.b.gender, bazi: bBazi, ziwei: bZiwei },
      realtime: realtime, testTime: fmtDT(testDate)
    });
    hh.aBazi = aBazi; hh.bBazi = bBazi; hh.aZiwei = aZiwei; hh.bZiwei = bZiwei;
    hh.realtime = realtime; hh.analysis = analysis;
    hh.testLabel = fmtDT(testDate); hh.aiText = ''; hh.chat = [];
    hh.computing = false;
    renderHehunResult();
    // 不自动请求 AI：把双方命盘发到云端必须由用户显式点按钮触发
  } catch (e) {
    hh.computing = false;
    toast('合婚分析失败：' + (e && e.message ? e.message : '请重试'));
    btn.disabled = false; btn.innerHTML = old;
  }
}

function hhBaziBrief(res) {
  const b = res && (res.result || res);
  if (!b || !Array.isArray(b.pillars)) return '（资料不足）';
  const L = ['四柱：' + b.pillars.map(p => p.name + p.gz).join(' ')];
  L.push('日主：' + (b.dayGan || '') + (b.dayWx ? '（' + b.dayWx + '）' : '') + '，' + (typeof b.dayStrong === 'boolean' ? (b.dayStrong ? '偏强' : '偏弱') : '强弱未知'));
  if (b.yongShen) L.push('用神：' + b.yongShen);
  if (b.xiJi) L.push('喜：' + ((b.xiJi.xi || []).join('、') || '—') + '；忌：' + ((b.xiJi.ji || []).join('、') || '—'));
  if (b.wxStr) L.push('五行：' + b.wxStr);
  if (b.geJu && b.geJu.name) L.push('格局：' + b.geJu.name);
  if (b.liuNian && b.liuNian.gz) L.push('当前流年：' + b.liuNian.gz);
  if (b.xingChong && b.xingChong.summary) L.push('刑冲合害：' + b.xingChong.summary);
  return L.join('\n');
}
function hhZiweiBrief(res) {
  const z = res && (res.result || res);
  if (!z || !z.astrolabe) return '（资料不足）';
  const a = z.astrolabe, L = [];
  L.push('命宫：' + (z.soulPalace || '—') + '，身宫：' + (z.bodyPalace || '—'));
  L.push('命宫主星：' + ((z.majorStars || []).join('、') || '空宫'));
  L.push('命主/身主：' + (a.soul || '—') + '/' + (a.body || '—') + '，五行局：' + (a.fiveElementsClass || '—'));
  const sp = (a.palaces || []).filter(p => p && p.name === '夫妻')[0];
  if (sp) L.push('夫妻宫（' + (sp.heavenlyStem || '') + (sp.earthlyBranch || '') + '）：' + (((sp.majorStars || []).map(s => s.name).join('、')) || '无主星'));
  if (z.patterns && z.patterns.length) L.push('命格：' + z.patterns.slice(0, 4).map(p => p.name).join('、'));
  if (z.mingSummary && z.mingSummary.nature) L.push('命宫气质：' + z.mingSummary.nature);
  if (z.decadal) L.push('当前大限：' + (z.decadal.palaceName || '—'));
  return L.join('\n');
}
function buildHehunContext() {
  const hh = loadHehun();
  const rt = (hh.realtime || []).map(x => {
    const p = x.result && x.result.plain;
    return p ? ('- ' + x.name + '：' + p.tendency + '；' + String(p.state || '').slice(0, 120)) : ('- ' + x.name + '：不可用');
  }).join('\n') || '（未起实时盘）';
  return [
    '# 合婚分析输入（甲方＝提问者，乙方＝对方）',
    '## 起盘时间\n' + hh.testLabel,
    '## 甲方 · 八字\n' + hhBaziBrief(hh.aBazi),
    '## 甲方 · 紫微\n' + hhZiweiBrief(hh.aZiwei),
    '## 乙方 · 八字\n' + hhBaziBrief(hh.bBazi),
    '## 乙方 · 紫微\n' + hhZiweiBrief(hh.bZiwei),
    '## 起盘时间实时盘\n' + rt,
    '# ' + (hh.analysis ? hh.analysis.summaryText : '')
  ].join('\n\n');
}
function hehunSystemPrompt() {
  return [
    '你是「玄决」的传统文化解释助手。基于下方双方八字（年命纳音、日主、夫妻宫、夫妻星）与起盘时间的实时盘，帮用户理解两人在《三命通会》合婚框架里的关系基础与互动模式——这是视角，不是判决。',
    '硬性要求：',
    '0. 开篇不要复述分数，也不要把分值当结论；分值只是规则加权的参考数字；',
    '1. 只依据给定的盘面数据，不编造未提供的星曜、神煞或事件；',
    '2. 不说"必然/一定/注定/克夫克妻/命中无缘"等绝对化与恐吓式断语，改用"倾向、容易、在…情形下"；',
    '3. 双向视角：同时讲"你给对方什么"和"对方给你什么"，不做单方评判；',
    '4. 区分「长期基础」（年命纳音与日柱）与「当下时机」（实时盘），不要把一次起盘当成终身结论；',
    '5. 建议必须可执行：落到沟通方式、边界、节奏、共同活动，而不是空泛祝福；',
    '6. 不替用户做结婚/分手决定，不涉及医疗、法律、投资结论；',
    '7. 结尾必须有一句免责：合婚为传统文化参考，最终以现实互动与双方意愿为准。',
    '输出格式（Markdown，600 字以内）：',
    '**一句话参考** / **关系基础** / **互动模式** / **当下时机** / **需要留意** / **可执行建议（3 条）** / **免责**'
  ].join('\n');
}

function renderHehunResult() {
  const hh = loadHehun();
  const r = hh.analysis;
  if (!r) { renderHehunForm(); return; }
  const conf = r.confidence || { level: '—', score: 0, note: '' };
  let h = '<div class="reading-inner" data-view="hehun">';
  h += '<div class="hh-head"><div><div class="kicker">合婚结果 · 起盘 ' + esc(hh.testLabel) + '</div>' +
    '<h2 class="hh-title">两个人的合盘</h2></div><button class="btn ghost sm" id="hhBack">重新填写</button></div>';
  // 分值降为小号参考值：它是规则加权的结果，不是对两个人关系的判定
  h += '<div class="m-panel hh-hero"><div class="hh-hero-r"><div class="hh-level">' + esc(r.level) + '</div>' +
    '<div class="hh-tip">' + esc(r.levelTip) + '</div>' +
    '<div class="hh-conf">规则加权参考分 <b class="hh-score-sm">' + r.score + '</b>/100 · 数据置信度 ' +
    esc(conf.level) + ' · ' + conf.score + '/100 · ' + esc(conf.note) + '</div></div></div>';
  h += '<div class="m-panel"><h3>三命通会·五维参考<span class="sub">各维度独立看，不合成结论</span></h3><div class="hh-dims">';
  r.dimensions.forEach(d => {
    h += '<div class="hh-dim"><div class="hh-dim-h"><span class="hh-dim-l">' + esc(d.label) + '<i>' + d.weight + '%</i></span>' +
      '<span class="hh-dim-v">' + d.score + '</span></div>' +
      '<div class="hh-bar"><i style="width:' + d.score + '%"></i></div>' +
      '<div class="hh-dim-d">' + esc(d.detail) + '</div></div>';
  });
  h += '</div><p class="m-note-line">分值是规则加权的参考数字，不是对这段关系的判定。请优先看每条维度下的具体描述。</p></div>';
  h += '<div class="hh-two">' +
    '<div class="m-panel"><h3>关系优势</h3><div class="hh-list">' +
    (r.highlights.length ? r.highlights : ['暂无明显高分项，先看互动中的实际感受']).map(x => '<div class="hh-li ok">' + esc(x) + '</div>').join('') +
    '</div></div>' +
    '<div class="m-panel"><h3>需要留意</h3><div class="hh-list">' +
    (r.risks.length ? r.risks : ['暂无明显低分项，别把顺境当成不用经营']).map(x => '<div class="hh-li warn">' + esc(x) + '</div>').join('') +
    '</div></div></div>';
  if (r.timing) {
    h += '<div class="m-panel"><h3>当下时机<span class="sub">实时盘 + 双方大运流年</span></h3>' +
      '<p class="hh-timing">' + esc(r.timing.text) + '</p>' +
      '<p class="hh-timing-adv">' + esc(r.timing.advice) + '</p></div>';
  }
  h += '<div class="m-panel"><h3>可执行建议</h3><div class="hh-advice">' +
    r.advice.map(x => '<div class="hh-ad"><span>›</span>' + esc(x) + '</div>').join('') + '</div></div>';
  h += '<div class="m-panel"><h3>AI 合婚解读<span class="sub">双方命盘 + 实时盘</span></h3>' +
    '<div id="hhAiBody" class="hh-ai-body">' + (hh.aiText ? md2html(hh.aiText)
      : '<p class="m-note-line" style="margin-top:0">还没有生成。点「生成 AI 解读」后，双方命盘与实时盘会发送至云端模型。</p>') + '</div>' +
    '<div class="hh-ai-actions"><span class="ai-quota" id="hhQuota"></span>' +
    '<button class="btn ghost sm" id="hhAiRegen">' + (hh.aiText ? '重新生成' : '生成 AI 解读') + '</button></div>' +
    '<div class="hh-ask"><textarea id="hhAskInput" rows="1" placeholder="继续追问这段关系… Enter 发送"></textarea>' +
    '<button class="chat-send" id="hhAskSend" aria-label="发送"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></div>' +
    '<p class="m-note-line">AI 内容由云端模型生成，仅供文化参考；与规则评分冲突时，以现实沟通为准。</p></div>';
  h += '</div>';
  view.innerHTML = h;
  if (window.Fx) Fx.enhance(view);
  setTimeout(() => { $$('.hh-bar i').forEach(i => { const w = i.style.width; i.style.width = '0'; setTimeout(() => { i.style.width = w; }, 40); }); }, 60);
  bindHehunResult();
}

function bindHehunResult() {
  const back = $('#hhBack');
  if (back) back.onclick = () => { renderHehunForm(); };
  const regen = $('#hhAiRegen');
  if (regen) regen.onclick = () => {
    if (hehun.aiBusy) return;
    hehun.aiText = ''; hehun.chat = []; runHehunAI();
  };
  const input = $('#hhAskInput');
  const send = $('#hhAskSend');
  if (send) send.onclick = () => askHehunFollow(input);
  if (input) input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); askHehunFollow(input); }
  });
}
function askHehunFollow(input) {
  const hh = loadHehun();
  const text = input && input.value.trim();
  if (!text || hh.aiBusy) return;
  input.value = '';
  hh.chat.push({ role: 'user', content: text });
  runHehunAI(true);
}

async function runHehunAI(isFollow) {
  const hh = loadHehun();
  if (!hh || !hh.analysis || hh.aiBusy) return;
  const body = $('#hhAiBody');
  if (!body) return;
  hh.aiBusy = true;
  if (!hh.aiText) body.innerHTML = '<div class="hh-ai-pending">正在生成…</div>';
  const msgs = [{ role: 'system', content: hehunSystemPrompt() }, { role: 'user', content: buildHehunContext() }].concat(hh.chat.slice(-10));
  try {
    const ensured = await Cloud.ensure();
    if (ensured.registered) credentialModal(ensured.s, true);
    const j = await Cloud.req('/v1/ai/chat', { method: 'POST', body: { messages: msgs, scene: 'decision' } });
    const content = (j && j.content || '').trim();
    if (content) {
      hh.aiText = content;
      if (isFollow) hh.chat.push({ role: 'assistant', content: content });
    }
    const qt = $('#hhQuota');
    if (qt) qt.textContent = quotaText(j);
  } catch (e) {
    hh.aiText = '⚠ ' + (e.message || '云端连接失败，请稍后重试。');
  }
  hh.aiBusy = false;
  const rb = $('#hhAiRegen');
  if (rb && hh.aiText) rb.textContent = '重新生成';
  const b2 = $('#hhAiBody');
  if (b2) b2.innerHTML = md2html(hh.aiText);
}

/* ---------- 生辰表单（新建/编辑共用） ---------- */
function renderMingForm(profile) {
  const p = profile || { gender: '男', iso: '1995-01-01T08:00', unknownHour: false, zhenTaiyang: false, place: '' };
  let h = '<div class="reading-inner" data-view="ming"><div class="m-form">' +
    '<div class="kicker">终身命盘 · 八字 × 紫微</div>' +
    '<h2 style="font-family:var(--serif);font-size:25px;font-weight:600;margin:8px 0 6px">先排下你的命盘</h2>' +
    '<p style="font-size:13.5px;color:var(--ink-3);line-height:1.7">出生信息只保存在本机浏览器，用于排盘与 AI 问答的命盘上下文，不会随问事上传。</p>' +
    '<div class="m-panel" style="margin-top:18px">' +
    '<div class="m-field" style="margin-top:0"><label>性别</label><div class="seg" id="mfSeg">' +
    ['男', '女'].map(g => '<button type="button" data-g="' + g + '" class="' + (p.gender === g ? 'on' : '') + '">' + g + '命</button>').join('') +
    '</div></div>' +
    '<div class="m-field"><label>出生日期与时辰（公历）</label>' +
    '<input type="datetime-local" id="mfDate" value="' + esc(p.iso) + '"' + (p.unknownHour ? ' disabled' : '') + '></div>' +
    '<div class="m-switch-row"><button class="switch' + (p.unknownHour ? ' on' : '') + '" id="mfUnknown" aria-label="时辰未知"></button>' +
      '<div><div>时辰未知</div><div class="msr-d">八字时柱从略，紫微以午时参考排盘</div></div></div>' +
    '<div class="m-switch-row"><button class="switch' + (p.zhenTaiyang ? ' on' : '') + '" id="mfZhen" aria-label="真太阳时"></button>' +
      '<div><div>真太阳时校正</div><div class="msr-d">按出生地经度修正时辰交界</div></div></div>' +
    '<div class="m-field" id="mfPlaceWrap" style="' + (p.zhenTaiyang ? '' : 'display:none') + '"><label>出生城市</label>' +
      '<input type="text" id="mfPlace" list="cityList" placeholder="如：成都，或 东经104.1°" value="' + esc(p.place || '') + '">' +
      '<datalist id="cityList">' + MING_CITIES.map(c => '<option value="' + c + '">').join('') + '</datalist></div>' +
    '<div class="m-form-foot">' +
      (profile ? '<button class="btn ghost" id="mfCancel">返回</button>' : '<a class="btn ghost" href="#/home">返回</a>') +
      '<button class="btn primary" id="mfSave">排盘' +
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button>' +
    '</div>' +
    '<p class="m-note-line">八字以立春为年界、节令为月界；紫微依早子/晚子分时时辰。排盘引擎与安卓端同源同算。</p>' +
    '</div></div></div>';
  view.innerHTML = h;
  if (window.Fx) Fx.enhance(view);
  fillCityDatalist();

  let form = { gender: p.gender, unknownHour: !!p.unknownHour, zhenTaiyang: !!p.zhenTaiyang };
  $$('#mfSeg button').forEach(b => b.onclick = () => {
    form.gender = b.dataset.g;
    $$('#mfSeg button').forEach(x => x.classList.toggle('on', x === b));
  });
  $('#mfUnknown').onclick = () => {
    form.unknownHour = !form.unknownHour;
    $('#mfUnknown').classList.toggle('on', form.unknownHour);
    $('#mfDate').disabled = form.unknownHour;
    if (form.unknownHour) {
      const v = $('#mfDate').value || p.iso;
      $('#mfDate').value = v.slice(0, 10) + 'T12:00';
    }
  };
  $('#mfZhen').onclick = () => {
    form.zhenTaiyang = !form.zhenTaiyang;
    $('#mfZhen').classList.toggle('on', form.zhenTaiyang);
    $('#mfPlaceWrap').style.display = form.zhenTaiyang ? '' : 'none';
  };
  const cancel = $('#mfCancel');
  if (cancel) cancel.onclick = () => location.hash = '#/ming';
  $('#mfSave').onclick = async () => {
    const iso = $('#mfDate').value;
    const d = new Date(iso);
    if (!iso || isNaN(d.getTime())) { toast('请选择有效的出生日期'); return; }
    const place = $('#mfPlace').value.trim();
    if (form.zhenTaiyang && !place) { toast('开启真太阳时后请填写出生城市'); return; }
    // 城市索引是异步懒加载的：之前直接读 _cityIndex，提交时多半还是 null，经度校正静默失效
    let cityList = [];
    if (form.zhenTaiyang) {
      cityList = await loadCityIndex();
      if (!cityList.length) toast('城市索引加载失败，本次未做经度校正；请检查网络后刷新重试');
    }
    const np = {
      gender: form.gender, iso, unknownHour: form.unknownHour,
      zhenTaiyang: form.zhenTaiyang, place,
      longitude: form.zhenTaiyang ? resolveLongitude(place, cityList) : null
    };
    LS.set(K_MING, np);
    mingCache = null;
    toast('命盘已排定');
    if (location.hash === '#/ming') renderMing(); else location.hash = '#/ming';
  };
}

function bindMingHead() {
  const b = $('#mingEdit');
  if (b) b.onclick = () => renderMingForm(getProfile());
}

/* ---------- AI 问对 ---------- */
const MING_SUGGESTS = ['我的事业格局与适合行业？', '感情婚姻怎么看？', '财运走势与理财倾向', '健康上要注意什么？', '今年流年的重点提醒', '当前大运这十年怎么走？'];
function chatHTML() {
  return '<div class="ming-chat">' +
    '<div class="chat-h"><div class="ch-ico">问</div><div><div class="ch-t">命盘问对</div>' +
    '<div class="ch-d">结合八字 · 紫微 · 大运流年</div></div>' +
    '<button class="chat-status" id="chatStatus" title="云令牌"><span class="cd"></span><span id="chatStatusTxt">待连接</span></button></div>' +
    '<div class="chat-msgs" id="chatMsgs" aria-live="polite"></div>' +
    '<div class="chat-suggest" id="chatSuggest">' +
    MING_SUGGESTS.map(q => '<button class="chip" data-q="' + esc(q) + '">' + esc(q) + '</button>').join('') +
    '</div>' +
    '<div class="chat-input"><textarea id="chatInput" rows="1" placeholder="就命盘问点什么… Enter 发送"></textarea>' +
    '<button class="chat-send" id="chatSend"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></div>' +
    '<div class="chat-foot">AI 内容由云端模型生成，仅作文化参考，不构成医疗、法律、投资建议</div>' +
    '</div>';
}
function getChat() { return LS.get(K_MING_CHAT, []); }
function saveChat(a) { LS.set(K_MING_CHAT, a.slice(-40)); }
function md2html(s) {
  return esc(s).split(/\n{2,}/).map(p =>
    '<p>' + p.replace(/\n/g, '<br>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>') + '</p>'
  ).join('');
}
function paintChat(withWelcome) {
  const box = $('#chatMsgs');
  if (!box) return;
  const msgs = getChat();
  if (!msgs.length && withWelcome) {
    const r = mingCache && mingCache.bazi && mingCache.bazi.result;
    const zw = mingCache && mingCache.ziwei && mingCache.ziwei.result;
    let hi = '命盘已排好。我可以结合你的八字、紫微与大运流年，回答事业、感情、财运、健康、流年节奏等问题。';
    if (r) hi += '\n\n你是 **' + r.dayGan + r.dayWx + ' 日主**，' + (r.dayStrong ? '身偏强' : '身偏弱') + '，用神参考「' + r.yongShen + '」；';
    if (zw) hi += '紫微命宫在 **' + zw.soulPalace + '**' + (zw.majorStars.length ? '，主星 ' + zw.majorStars.join('、') : '（空宫）') + '。';
    hi += '\n\n试试右下角的问题，或直接输入你关心的事。';
    box.innerHTML = '<div class="msg ai">' + md2html(hi) + '</div>';
    box.scrollTop = box.scrollHeight;
    return;
  }
  box.innerHTML = msgs.map(m =>
    m.role === 'user' ? '<div class="msg user">' + esc(m.content) + '</div>' :
    '<div class="msg ai">' + md2html(m.content) + '</div>').join('');
  box.scrollTop = box.scrollHeight;
}
function setChatStatus(online, text) {
  const st = $('#chatStatus'); if (!st) return;
  st.classList.toggle('online', !!online);
  const t = $('#chatStatusTxt'); if (t && text) t.textContent = text;
}
function bindChat() {
  paintChat(true);
  setChatStatus(!!(Cloud.all() && Cloud.all().access), Cloud.all() && Cloud.all().access ? '已连接' : '待连接');
  const input = $('#chatInput');
  const send = $('#chatSend');
  const doSend = () => {
    const text = input.value.trim();
    if (!text || mingBusy) { if (!text) input.focus(); return; }
    input.value = ''; input.style.height = 'auto';
    const msgs = getChat();
    msgs.push({ role: 'user', content: text });
    saveChat(msgs);
    paintChat(false);
    askCloud(text);
  };
  send.onclick = doSend;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
  });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 96) + 'px'; });
  $$('#chatSuggest .chip').forEach(c => c.onclick = () => {
    if (mingBusy) return;
    input.value = c.dataset.q; doSend();
  });
  $('#chatStatus').onclick = () => {
    const s = Cloud.all();
    if (!s) { toast('完成第一次问答后自动开通云令牌'); return; }
    credentialModal(s);
  };
}

function buildMingSystem() {
  const L = [
    '你是「玄决」的传统文化解释助手。基于下方八字与紫微斗数命盘，用这套传统框架帮用户做自我觉察，而不是算命。',
    '要求：',
    '0. 明确这是传统体系的解释视角，不是对命运的事实判断；',
    '1. 白话、具体、分阶段（结合大运/流年），不下"断终身"式绝对结论；',
    '2. 以喜用神为日常建议核心，多用方位、颜色、行业、作息、人际等可执行语言；',
    '3. 重大选择给"宜观察的信号 / 宜等待的时机"，不替用户做决定；',
    '4. 禁止绝对化措辞与改命、法事、符咒、消灾等说法；健康仅为文化参考，必要时提示就医；',
    '5. 回答控制在 350 字内，可用小标题或分点，关键处可用 **加粗**。'
  ].join('\n');
  let ctx = '';
  const R = mingCache && mingCache.bazi && mingCache.bazi.result;
  if (R) {
    ctx += '\n\n# 八字命盘\n';
    ctx += '四柱：' + R.pillars.map(p => p.name + p.gz + '（' + p.ganShen + '）').join(' ') + '\n';
    ctx += '日主：' + R.dayGan + '（' + R.dayWx + '），' + (R.dayStrong ? '偏强' : '偏弱') + '；参考用神：' + R.yongShen + '\n';
    ctx += '喜：' + (R.xiJi.xi || []).join('、') + '；忌：' + (R.xiJi.ji || []).join('、') + '；调候：' + R.xiJi.tiaoHou + '\n';
    ctx += '五行分布（含藏干）：' + R.wxStr + '；格局：' + R.geJu.name + '\n';
    const nowY = new Date().getFullYear(), age = nowY - R.birthDate.getFullYear() + 1;
    const cur = R.daYun.find(d => age >= d.startAge && age <= d.endAge) || R.daYun[0];
    ctx += '大运：' + R.daYunStartAge.toFixed(1) + '岁' + (R.daYunForward ? '顺排' : '逆排') +
      '；当前大运 ' + cur.gz + '（' + cur.startAge + '-' + cur.endAge + '岁，' + cur.ganShen + '）\n';
    ctx += '当前流年 ' + R.liuNian.gz + '，流月 ' + R.liuYue.gz + '\n';
    if (R.unknownHour) ctx += '注意：用户时辰未知，时柱从略，相关判断需保守。\n';
  }
  const Z = mingCache && mingCache.ziwei && mingCache.ziwei.result;
  if (Z && Z.astrolabe) {
    ctx += '\n# 紫微斗数命盘\n';
    ctx += '命宫：' + Z.soulPalace + (Z.majorStars.length ? '（主星 ' + Z.majorStars.join('、') + '）' : '（空宫）') +
      '；身宫：' + Z.bodyPalace + '；五行局 ' + (Z.astrolabe.fiveElementsClass || '—') +
      '；命主 ' + (Z.astrolabe.soul || '—') + '，身主 ' + (Z.astrolabe.body || '—') + '\n';
    (Z.astrolabe.palaces || []).forEach(p => {
      const ms = (p.majorStars || []).map(s => s.name + (s.brightness ? '(' + s.brightness + ')' : '')).join('、');
      ctx += p.name + '(' + p.heavenlyStem + p.earthlyBranch + ')：' + (ms || '空宫') + '\n';
    });
    if (Z.siHua) ctx += '生年四化：化禄 ' + Z.siHua.化禄 + '、化权 ' + Z.siHua.化权 + '、化科 ' + Z.siHua.化科 + '、化忌 ' + Z.siHua.化忌 + '\n';
    if (Z.decadal) ctx += '当前大限：' + Z.decadal.palaceName + '（' + Z.decadal.startAge + '-' + Z.decadal.endAge + '岁）\n';
    if (Z.yearly) ctx += '当前流年：' + Z.yearly.yearlyGanZhi + ' 在' + Z.yearly.palaceName + '\n';
  }
  return L + ctx;
}

async function askCloud() {
  mingBusy = true;
  const send = $('#chatSend'); if (send) send.disabled = true;
  const box = $('#chatMsgs');
  const ty = document.createElement('div');
  ty.className = 'msg ai';
  ty.innerHTML = '<span class="chat-typing"><i></i><i></i><i></i></span>';
  box.appendChild(ty); box.scrollTop = box.scrollHeight;

  let content = '';
  try {
    const ensured = await Cloud.ensure();
    if (ensured.registered) credentialModal(ensured.s, true);
    setChatStatus(true, '已连接');
    const history = getChat().slice(-20).map(m => ({ role: m.role, content: m.content }));
    // 向量知识库：用最近一条用户提问检索古籍，作为参考注入（失败静默）
    let ragBlock = '';
    try {
      const lastUser = [...history].reverse().find(m => m.role === 'user');
      if (lastUser && typeof ClassicLibrary.searchVector === 'function') {
        const rag = await ClassicLibrary.searchVector(String(lastUser.content || '').slice(0, 300), { k: 4 });
        if (rag && rag.length) {
          ragBlock = '\n\n# 参考古籍（语义检索结果，供解释时参考，非盘面事实，不相关则忽略）\n' +
            rag.map((p, i) => `## 参考 ${i + 1}\n[${p.book || ''}·${p.chapter || ''}] ${String(p.text || '').replace(/\s+/g, ' ')}`).join('\n');
        }
      }
    } catch (e) { /* 检索失败不影响对话 */ }
    const j = await Cloud.req('/v1/ai/chat', {
      method: 'POST',
      body: { messages: [{ role: 'system', content: buildMingSystem() + ragBlock }].concat(history), scene: 'lifetime' }
    });
    content = (j && j.content || '').trim();
    if (!content) content = '云端这次没有给出有效回复，请换个问法再试一次。';
    const q = quotaText(j);
    setChatStatus(true, q ? '已连接 · ' + q : '已连接');
  } catch (e) {
    content = '⚠ ' + (e.message || '云端连接失败，请稍后重试。') + '\n\n命盘本身已完整保存在本机；你也可以稍后在网络正常时继续问对。';
  }

  // 先落盘再播打字机：中途离开视图或刷新时回答不会丢，也不会和下一条问答错序
  const msgs = getChat();
  if (msgs.length && msgs[msgs.length - 1].role === 'user') {
    msgs.push({ role: 'assistant', content });
    saveChat(msgs);
  }

  // 流式落字（本地模拟打字机节奏）
  ty.innerHTML = '<span class="caret"></span>';
  const caret = ty.querySelector('.caret');
  let shown = 0;
  const step = () => {
    if (!document.body.contains(ty)) { mingBusy = false; if (send) send.disabled = false; return; }
    shown = Math.min(content.length, shown + 3);
    caret.innerHTML = md2html(content.slice(0, shown));
    box.scrollTop = box.scrollHeight;
    if (shown < content.length) { setTimeout(step, 12); return; }
    ty.innerHTML = md2html(content);
    mingBusy = false; if (send) send.disabled = false;
    box.scrollTop = box.scrollHeight;
  };
  setTimeout(step, 60);
}

function credentialModal(s, justRegistered) {
  // 两行凭证必须各用独立 id：早先两行都叫 cpVal/cpCopy，
  // 「恢复口令」那一行的复制按钮实际复制的是同步令牌 —— 用户以为存好了恢复口令，
  // 真到清浏览器数据那天才发现口令没存下来。
  const row = (k, v, id) => '<label>' + k + '</label><div style="display:flex;gap:8px;margin-top:6px">' +
    '<input type="text" readonly value="' + esc(v) + '" id="cpVal-' + id + '" style="margin-top:0;flex:1;font-family:ui-monospace,monospace;font-size:12.5px">' +
    '<button class="btn ghost sm" data-cp="' + id + '">复制</button></div>';
  const m = openModal(
    '<h3>' + (justRegistered ? '云令牌已自动开通' : '我的云令牌') + '</h3>' +
    '<p>AI 问答通过云端模型提供，令牌只用于识别你的本机会话。<strong style="color:var(--clay)">请复制保存恢复口令</strong>：清浏览器数据后，只有它能找回会话额度。</p>' +
    row('同步令牌', s.token, 'token') + row('恢复口令', s.recovery, 'recovery') +
    '<div class="modal-foot"><button class="btn primary" data-act="yes">我已保存</button></div>'
  );
  $('[data-act=yes]', m.root).onclick = m.close;
  $$('[data-cp]', m.root).forEach(btn => {
    btn.onclick = () => {
      const input = $('#cpVal-' + btn.dataset.cp, m.root);
      if (!input) return;
      const done = () => toast('已复制');
      if (navigator.clipboard) navigator.clipboard.writeText(input.value).then(done, () => { input.select(); document.execCommand('copy'); done(); });
      else { input.select(); document.execCommand('copy'); done(); }
    };
  });
}

/* ---------- 此刻问对（解释这一课，不给结论） ---------- */
// 与命盘问对共用 Cloud 令牌与 .chat-* 玻璃样式，但走独立的会话线程与 system 提示：
// 命盘问对谈「一辈子」，这里只谈「此刻这一课」，跨时辰即换盘，历史不混用。
const K_RT_CHAT = 'xj_web_rt_chat';
const RT_SUGGESTS = ['这一课在讲什么？', '哪些术语是关键？', '我可以先核实什么？', '哪些迹象值得观察？', '和我的处境怎么对应？'];
let rtBusy = false;
function rtChatHTML() {
  return '<div class="ming-chat rt-chat">' +
    '<div class="chat-h"><div class="ch-ico">时</div><div><div class="ch-t">此刻问对</div>' +
    '<div class="ch-d">只解释这一课 · ' + esc(fmtMD(getRt().date)) + ' 起</div></div>' +
    '<button class="chat-status" id="rtChatStatus" title="云令牌"><span class="cd"></span><span id="rtStatusTxt">待连接</span></button></div>' +
    '<div class="chat-msgs" id="rtMsgs" aria-live="polite"></div>' +
    '<div class="chat-suggest" id="rtSuggest">' +
    RT_SUGGESTS.map(q => '<button class="chip" data-q="' + esc(q) + '">' + esc(q) + '</button>').join('') +
    '</div>' +
    '<div class="chat-input"><textarea id="rtInput" rows="1" placeholder="就此刻这一课问点什么… Enter 发送"></textarea>' +
    '<button class="chat-send" id="rtSend" type="button" aria-label="发送提问" title="发送"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></div>' +
    '<div class="chat-foot">AI 由云端模型生成，只做术语解释与追问整理，不给结论；不构成医疗、法律、投资建议</div>' +
    '</div>';
}
// 历史按 rt.key 分桶：不同问题类型（不同时辰起的课）各存一桶，避免串台
function rtChatKey() { return K_RT_CHAT + '_' + getRt().key; }
function getRtChat(key) { return LS.get(key || rtChatKey(), []); }
function saveRtChat(a, key) { LS.set(key || rtChatKey(), a.slice(-40)); }
function paintRtChat(withWelcome) {
  const box = $('#rtMsgs');
  if (!box) return;
  const msgs = getRtChat();
  if (!msgs.length && withWelcome) {
    const r = getRt();
    const p = r.dl.plain;
    let hi = '这一课已经起好。我帮你读它——解释术语、说明依据、把问题问得更清楚，但不替你下判断。\n\n';
    hi += '这一课的传统说法：**' + esc(p.tendency) + '** —— ' + esc(p.state);
    if (p.risks && p.risks.length) hi += '\n\n传统上会提醒留意：' + p.risks.slice(0, 2).map(x => esc(x)).join('；');
    hi += '\n\n你可以问"这个术语什么意思""我该先核实什么"；同一时辰内可以一直追问，卦不会重起。';
    box.innerHTML = '<div class="msg ai">' + md2html(hi) + '</div>';
    box.scrollTop = box.scrollHeight;
    return;
  }
  box.innerHTML = msgs.map(m =>
    m.role === 'user' ? '<div class="msg user">' + esc(m.content) + '</div>' :
      '<div class="msg ai">' + md2html(m.content) + '</div>').join('');
  box.scrollTop = box.scrollHeight;
}
function setRtStatus(online, text) {
  const st = $('#rtChatStatus'); if (!st) return;
  st.classList.toggle('online', !!online);
  const t = $('#rtStatusTxt'); if (t && text) t.textContent = text;
}
function bindRtChat() {
  paintRtChat(true);
  const cl = Cloud.all();
  setRtStatus(!!(cl && cl.access), cl && cl.access ? '已连接' : '待连接');
  const input = $('#rtInput');
  if (!input) return;
  const send = $('#rtSend');
  const doSend = () => {
    const text = input.value.trim();
    if (!text || rtBusy) { if (!text) input.focus(); return; }
    input.value = ''; input.style.height = 'auto';
    const msgs = getRtChat();
    msgs.push({ role: 'user', content: text });
    saveRtChat(msgs);
    paintRtChat(false);
    askRtCloud(text);
  };
  send.onclick = doSend;
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doSend(); }
  });
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 96) + 'px'; });
  $$('#rtSuggest .chip').forEach(c => c.onclick = () => {
    if (rtBusy) return;
    input.value = c.dataset.q; doSend();
  });
  $('#rtChatStatus').onclick = () => {
    const s = Cloud.all();
    if (!s) { toast('完成第一次问答后自动开通云令牌'); return; }
    credentialModal(s);
  };
}

// 实时课上下文：与 APK 端 buildUserPrompt 同源口径（四课/三传/天将/神煞/格局/类神），
// 另附此刻时课的节气、值神、冲煞、宜忌，供模型判断"此时此地"的宜忌。
function buildRtSystem() {
  const L = [
    '你是「玄决」的传统文化解释助手。用户此刻起了一课，你要做的是解释术语、帮他追问、整理已知信息，而不是下判断。',
    '硬性要求：',
    '0. 先用一两句话说明"这一课在传统体系里是怎么看的、依据哪条规则"，再谈别的；',
    '1. 不回答"该不该/选哪个"这类替用户拍板的问题；把问题改写成"你可以先核实什么""哪些迹象值得观察"；',
    '2. 卦象为短期参考（数日至数周），不断长期命运，不做绝对化断言；任何结论都要标明这是传统解释，不是事实预测；',
    '3. 每次回答给出可观察的现实信号，便于用户事后复盘校准；',
    '4. 涉及健康仅作文化参考，必要时提示就医；禁止法事、符咒、消灾等说法；',
    '5. 回答控制在 350 字内，可用小标题或分点，关键处可用 **加粗**。'
  ].join('\n');
  const r = getRt();
  const ke = r.dl.ke;
  const p = r.dl.plain;
  const ZHI = Lunar.ZHI;
  let ctx = '\n\n# 起课时间\n';
  ctx += '公历：' + fmtDT(r.date) + '；农历：' + (r.lunar ? r.lunar.monthStr + r.lunar.dayStr : '—') + '\n';
  ctx += '四柱：' + r.bz.year.gz + '年 ' + r.bz.month.gz + '月 ' + r.bz.day.gz + '日 ' + r.bz.hour.gz + '时\n';
  ctx += '节气：' + (r.jq.cur ? r.jq.cur.name : '—') + ' → ' + (r.jq.next ? r.jq.next.name : '—') +
    '；值神：' + r.zs.n + (r.zs.g ? '（吉）' : '（凶）') + '；冲煞：' + r.cs.chong + ' · ' + r.cs.sha + '\n';
  ctx += '黄历宜：' + r.hl.yi.slice(0, 5).join('、') + '；忌：' + r.hl.ji.slice(0, 5).join('、') + '\n';

  ctx += '\n# 大六壬盘面\n';
  ctx += '月将：' + ke.yueJiang.zhi + '（' + ke.yueJiang.wx + '）　占时：' + ke.zhanShi.zhi + '（' + r.dl.sc.name + '）\n';
  ctx += '昼夜：' + ke.guiRen.label + '　贵人：' + ke.guiRen.zhi + '（乘 ' + ke.guiRen.chengShen + '）\n';
  ctx += '空亡：' + ZHI[ke.kongWang[0]] + ZHI[ke.kongWang[1]] + '　课体：' +
    (ke.isFuYin ? '伏吟' : ke.isFanYin ? '返吟' : '移宫') + '　发用：' + esc(ke.sanChuan.method) + '\n';
  ctx += '格局：' + (ke.geju || []).join('、') + '\n';
  ctx += '四课：\n';
  ke.lessons.forEach((l, i) => {
    ctx += '  第' + ['一', '二', '三', '四'][i] + '课：上 ' + ZHI[l.up] + '（' + esc(l.upTJ) + '）　下 ' + esc(l.downLabel) + '\n';
  });
  const sc = ke.sanChuan;
  ctx += '三传：初 ' + sc.chu.zhi + '（' + sc.chu.tj + '，' + sc.chu.wx + '）→ 中 ' + sc.zhong.zhi +
    '（' + sc.zhong.tj + '，' + sc.zhong.wx + '）→ 末 ' + sc.mo.zhi + '（' + sc.mo.tj + '，' + sc.mo.wx + '）\n';
  ctx += '类神：' + esc(ke.leishenName) + '（乘 ' + (ke.leishenShen !== null ? ZHI[ke.leishenShen] : '—') +
    (ke.leishenShen !== null && ke.kongWang.includes(ke.leishenShen) ? '，落空亡' : '') + '）\n';
  const SS_LABELS = { yima: '驿马', taohua: '桃花', huagai: '华盖', taiSui: '太岁', yueJian: '月建' };
  const ss = [];
  if (ke.shenSha && typeof ke.shenSha === 'object') {
    Object.keys(SS_LABELS).forEach(k => { if (ke.shenSha[k] && ke.shenSha[k] !== '—') ss.push(SS_LABELS[k] + ' ' + ke.shenSha[k]); });
  }
  if (ss.length) ctx += '神煞：' + ss.join('　') + '\n';

  ctx += '\n# 规则化断语摘要（供参考，需复核）\n';
  ctx += '倾向：' + p.tendency + '\n';
  ctx += '状态：' + p.state + '\n';
  if (p.opps && p.opps.length) ctx += '机会：' + p.opps.join('；') + '\n';
  if (p.risks && p.risks.length) ctx += '风险：' + p.risks.join('；') + '\n';
  ctx += '环境/对方：' + p.env + '\n';
  ctx += '宜：' + (p.doAct || []).slice(0, 4).join('；') + '\n';
  ctx += '忌：' + (p.dontAct || []).slice(0, 4).join('；') + '\n';
  if (p.signals && p.signals.length) ctx += '观察信号：' + p.signals.slice(0, 4).join('；') + '\n';
  return L + ctx;
}

async function askRtCloud() {
  rtBusy = true;
  // 发送前锁定本轮所属的时课桶：等待期间若跨时辰，不能把回答写进新的一桶
  const key = rtChatKey();
  const send = $('#rtSend'); if (send) send.disabled = true;
  const box = $('#rtMsgs');
  const ty = document.createElement('div');
  ty.className = 'msg ai';
  ty.innerHTML = '<span class="chat-typing"><i></i><i></i><i></i></span>';
  box.appendChild(ty); box.scrollTop = box.scrollHeight;

  let content = '';
  try {
    const ensured = await Cloud.ensure();
    if (ensured.registered) credentialModal(ensured.s, true);
    setRtStatus(true, '已连接');
    const history = getRtChat(key).slice(-20).map(m => ({ role: m.role, content: m.content }));
    // 向量知识库：用最近一条用户提问检索古籍，作为「参考」注入系统提示（失败静默，不阻塞对话）
    let ragBlock = '';
    try {
      const lastUser = [...history].reverse().find(m => m.role === 'user');
      if (lastUser && typeof ClassicLibrary.searchVector === 'function') {
        const rag = await ClassicLibrary.searchVector(String(lastUser.content || '').slice(0, 300), { k: 4 });
        if (rag && rag.length) {
          ragBlock = '\n\n# 参考古籍（语义检索结果，供解释时参考，非盘面事实，不相关则忽略）\n' +
            rag.map((p, i) => `## 参考 ${i + 1}\n[${p.book || ''}·${p.chapter || ''}] ${String(p.text || '').replace(/\s+/g, ' ')}`).join('\n');
        }
      }
    } catch (e) { /* 检索失败不影响对话 */ }
    // scene 交给服务端按场景补默认档位/采样参数（见 server/lib/scene.js）
    const j = await Cloud.req('/v1/ai/chat', {
      method: 'POST',
      body: { messages: [{ role: 'system', content: buildRtSystem() + ragBlock }].concat(history), scene: 'realtime' }
    });
    content = (j && j.content || '').trim();
    if (!content) content = '云端这次没有给出有效回复，请换个问法再试一次。';
    const q = quotaText(j);
    setRtStatus(true, q ? '已连接 · ' + q : '已连接');
  } catch (e) {
    content = '⚠ ' + (e.message || '云端连接失败，请稍后重试。') + '\n\n这一课的盘面已在本机排好；网络恢复后可以继续追问。';
  }

  // 先落盘再播打字机：中途离开视图或刷新时回答不会丢，也不会和下一条问答错序
  const msgs = getRtChat(key);
  if (msgs.length && msgs[msgs.length - 1].role === 'user') {
    msgs.push({ role: 'assistant', content });
    saveRtChat(msgs, key);
  }

  ty.innerHTML = '<span class="caret"></span>';
  const caret = ty.querySelector('.caret');
  let shown = 0;
  const step = () => {
    if (!document.body.contains(ty)) { rtBusy = false; if (send) send.disabled = false; return; }
    shown = Math.min(content.length, shown + 3);
    caret.innerHTML = md2html(content.slice(0, shown));
    box.scrollTop = box.scrollHeight;
    if (shown < content.length) { setTimeout(step, 12); return; }
    ty.innerHTML = md2html(content);
    rtBusy = false; if (send) send.disabled = false;
    box.scrollTop = box.scrollHeight;
  };
  setTimeout(step, 60);
}

/* ---------------- 视图：典籍 ---------------- */
const clsState = { cat: '', bookId: '', q: '' };
const CLASSIC_CATS = ['', '大六壬', '六爻', '梅花', '小六壬', '八字', '紫微斗数', '塔罗'];
function renderClassics() {
  let h = '<div class="reading-inner" data-view="classics">';
  h += '<div class="kicker">典籍 · 本地全文检索</div>';
  h += '<h2 style="font-family:var(--serif);font-size:26px;font-weight:600;margin-bottom:6px">古籍库</h2>';
  h += '<p style="font-size:13.5px;color:var(--ink-3);margin-bottom:22px">十四部公版典籍，按盘面特征与关键词本地检索，不联网。</p>';
  h += '<div class="search-box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>' +
    '<input id="clsSearch" type="search" placeholder="搜原文或白话，如：初传、贵人、空亡…" value="' + esc(clsState.q) + '"></div>';
  h += '<div class="cat-row" id="clsCats">' + CLASSIC_CATS.map(c =>
    '<button class="chip' + (clsState.cat === c ? ' on' : '') + '" data-cat="' + esc(c) + '">' + (c || '全部') + '</button>').join('') + '</div>';
  h += '<div id="clsBody"></div></div>';
  view.innerHTML = h;

  let t;
  $('#clsSearch').addEventListener('input', e => {
    clearTimeout(t);
    t = setTimeout(() => { clsState.q = e.target.value.trim(); clsState.bookId = ''; paintClassicsBody(); }, 220);
  });
  $$('#clsCats .chip').forEach(ch => ch.onclick = () => {
    $$('#clsCats .chip').forEach(x => x.classList.remove('on'));
    ch.classList.add('on'); clsState.cat = ch.dataset.cat; clsState.bookId = ''; paintClassicsBody();
  });
  paintClassicsBody();
}
function paintClassicsBody() {
  const body = $('#clsBody');
  const idx = ClassicLibrary.loadIndex();
  if (idx && typeof idx.then === 'function') { idx.then(() => paintClassicsBody()); body.innerHTML = '<div class="empty"><div class="e-d">正在载入典籍索引…</div></div>'; return; }
  if (!idx || !idx.books) { body.innerHTML = '<div class="empty"><div class="e-d">典籍索引未找到（data/classics/index.json）。</div></div>'; return; }
  let books = idx.books;
  if (clsState.cat) books = books.filter(b => b.shushu === clsState.cat);

  // 检索模式
  if (clsState.q) {
    const q = clsState.q;
    const paint = (list, semantic) => {
      if (clsState.q !== q) return;
      if (!list.length) {
        body.innerHTML = '<div class="empty"><div class="e-t">没有检到相关段落</div><div class="e-d">换个关键词试试，或换一个法门分类。</div></div>';
        return;
      }
      body.innerHTML = (semantic ? '<div class="p-cite" style="margin-bottom:10px">语义检索 · 向量知识库</div>' : '') + list.map(p =>
        '<div class="passage"><div class="p-cite">' + esc(ClassicLibrary.formatCitation(p)) + '</div>' +
        '<div class="p-text">' + esc(p.text) + '</div>' +
        (p.comment ? '<div class="p-comment">' + esc(p.comment) + '</div>' : '') +
        ((p.tags || []).length ? '<div class="p-tags">' + p.tags.slice(0, 5).map(t => '<span class="p-tag">' + esc(t) + '</span>').join('') + '</div>' : '') +
        '</div>').join('');
    };
    // 古籍全量 JSON 是异步分批加载的：同步 search() 在数据就绪前只会返回空，
    // 必须走 searchAsync，否则首屏永远显示「没有检到」。
    const opts = { shushu: clsState.cat || undefined, query: q, limit: 40 };
    body.innerHTML = '<div class="empty"><div class="e-d">正在检索典籍…</div></div>';
    (async () => {
      let hits = [];
      try {
        hits = typeof ClassicLibrary.searchAsync === 'function'
          ? await ClassicLibrary.searchAsync(opts)
          : (ClassicLibrary.search(opts) || []);
      } catch (e) { hits = []; }
      paint(hits, false);
      // 向量检索成功后再无缝替换（分类筛选下保持关键词，避免跨类混入）
      if (clsState.cat || typeof ClassicLibrary.searchVector !== 'function') return;
      const cl = Cloud.all();
      if (!cl || !cl.access) {
        // 语义检索要登录：未连接云端时不静默降级成「只有关键词」，明确告诉用户为什么
        if (clsState.q === q) body.insertAdjacentHTML('afterbegin',
          '<div class="p-cite" style="margin-bottom:10px">当前仅关键词检索 · 连接云端后可启用语义检索（在「此刻问对」或「命盘问对」提问一次即自动开通云令牌）</div>');
        return;
      }
      try {
        const vec = await ClassicLibrary.searchVector(q, { k: 20 });
        if (vec && vec.length) { paint(vec, true); return; }
      } catch (e) { /* 向量检索失败不阻塞关键词结果 */ }
      // 向量不可用（未配 Key / 熔断 / 超时）时明确说明，仍保留上面的关键词结果
      if (clsState.q === q && typeof ClassicLibrary.vectorUnavailableReason === 'function') {
        const why = ClassicLibrary.vectorUnavailableReason();
        if (why && why !== 'empty') {
          const map = {
            embed_not_configured: '服务端未配置向量检索',
            embed_circuit_open: '向量服务临时不可用',
            kb_unavailable: '向量服务临时不可用',
            kb_timeout: '向量服务响应超时',
            logged_out: '云端会话已失效'
          };
          const reasonText = map[why] || (String(why).startsWith('http_') || /^embed_/.test(String(why)) ? '向量服务临时不可用' : '');
          if (reasonText) body.insertAdjacentHTML('afterbegin',
            '<div class="p-cite" style="margin-bottom:10px">当前仅关键词检索 · 语义检索暂不可用（' + esc(reasonText) + '）</div>');
        }
      }
    })();
    return;
  }
  // 单本阅读
  if (clsState.bookId) {
    const bd = ClassicLibrary.loadBook(clsState.bookId);
    if (bd && typeof bd.then === 'function') { bd.then(() => paintClassicsBody()); body.innerHTML = '<div class="empty"><div class="e-d">正在载入…</div></div>'; return; }
    const passages = (bd && bd.passages) || [];
    body.innerHTML = '<button class="btn ghost sm" id="clsBack" style="margin-bottom:14px">← 返回书目</button>' +
      passages.slice(0, 60).map(p =>
        '<div class="passage"><div class="p-cite">' + esc(ClassicLibrary.formatCitation(p)) + '</div>' +
        '<div class="p-text">' + esc(p.text) + '</div>' +
        (p.comment ? '<div class="p-comment">' + esc(p.comment) + '</div>' : '') + '</div>').join('');
    $('#clsBack').onclick = () => { clsState.bookId = ''; paintClassicsBody(); };
    return;
  }
  // 书目列表
  body.innerHTML = '<div class="book-list">' + books.map(b =>
    '<div class="book-row" data-book="' + esc(b.id) + '" role="button" tabindex="0">' +
    '<div class="book-ico">' + esc(b.title.slice(0, 1)) + '</div>' +
    '<div class="book-main"><div class="book-t">' + esc(b.title) + '</div>' +
    '<div class="book-m">' + esc([b.dynasty, b.author].filter(Boolean).join(' · ')) + ' · ' + (b.passage_count || 0) + ' 段</div></div>' +
    '<span class="b-tag">' + esc(b.shushu) + '</span></div>').join('') + '</div>';
  $$('.book-row', body).forEach(r => r.onclick = () => { clsState.bookId = r.dataset.book; paintClassicsBody(); });
}

/* ---------------- 视图：复盘 ---------------- */
const HIST_LABEL = { late: '该回头看了', due: '复盘期已到', wait: '还没到复盘的时候', done: '已复盘' };
const HIST_ORDER = ['late', 'due', 'wait', 'done'];

function histItemHTML(c) {
  const d = new Date(c.createdAt);
  const ds = XD.dueState(c);
  const hasPlan = !!(c.plan && (c.plan.judgment || c.plan.action));
  const tri = reviewTriplet(c.review);
  return '<div class="hist-item" data-case="' + esc(c.id) + '" role="button" tabindex="0">' +
    '<span class="review-dot ' + ds.state + '" title="' + esc(ds.label) + '"></span>' +
    '<div class="hist-main"><div class="hist-t">' + esc(c.title) + '</div>' +
    '<div class="hist-m"><span>' + esc(c.qType) + '</span><span>' + fmtMD(d) + '</span>' +
    (hasPlan ? '<span class="m-ok">已留判断</span>' : '<span class="m-warn">未留判断</span>') +
    '<span>' + esc(ds.label) + '</span></div>' +
    (tri ? '<div class="hist-rv">' + esc(tri) + '</div>' : '') + '</div>' +
    '<button class="hist-del" data-del="' + esc(c.id) + '" aria-label="删除"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg></button>' +
    '</div>';
}
function paintHistList(cases, filter) {
  const box = $('#histList');
  if (!box) return;
  const list = XD.filterCases(cases, filter);
  const active = (filter.q || '').trim() || (filter.state && filter.state !== 'all') || filter.qType;
  const cnt = $('#histCount');
  if (cnt) cnt.textContent = active ? '筛选出 ' + list.length + ' / ' + cases.length + ' 条' : '共 ' + cases.length + ' 条';
  if (!list.length) {
    box.innerHTML = '<div class="empty"><div class="e-t">没有符合条件的记录</div><div class="e-d">换个关键词，或清空筛选条件看看全部档案。</div></div>';
    return;
  }
  const bucket = { late: [], due: [], wait: [], done: [] };
  list.forEach(c => bucket[XD.dueState(c).state].push(c));
  box.innerHTML = HIST_ORDER.filter(k => bucket[k].length).map(key =>
    '<div class="hist-group"><div class="hist-group-h"><h3>' + HIST_LABEL[key] + '</h3><span>' + bucket[key].length + '</span></div>' +
    bucket[key].map(histItemHTML).join('') + '</div>').join('');
  $$('.hist-item', box).forEach(it => it.onclick = e => {
    if (e.target.closest('[data-del]')) return;
    location.hash = '#/case/' + it.dataset.case;
  });
  $$('[data-del]', box).forEach(b => b.onclick = e => {
    e.stopPropagation();
    const id = b.dataset.del;
    confirmModal('删除这条问事？', '删除后不可恢复。', '删除', () => {
      deleteCase(id); delete caseCache[id]; renderRecent(); renderHistory(); toast('已删除');
    });
  });
}

function renderHistory() {
  const cases = listCases();
  const st = XD.stats(cases);
  const qTypes = Array.from(new Set(cases.map(c => c.qType).filter(Boolean)));

  let h = '<div class="reading-inner" data-view="history">';
  h += '<div class="kicker">复盘 · 仅存本机</div>';
  h += '<h2 class="page-h2">你的问事档案</h2>';
  h += '<p class="page-sub">这里不做命中率统计。它只是让你看见：当时问了什么、怎么判断的、后来有没有回来。</p>';

  if (!cases.length) {
    h += emptyHTML(
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.7 1.6"/></svg>',
      '还没有问事记录', '回到问事页写下一个真实的处境，一课即成一条可复盘的档案。',
      '<button class="btn primary" id="emptyGo">去记一个问题</button>'
    );
    h += '</div>';
    view.innerHTML = h;
    $('#emptyGo').onclick = () => { location.hash = '#/home'; };
    if (window.Fx) Fx.enhance(view);
    return;
  }

  // 本机行为统计：看的是"有没有用起来"，不是"算得准不准"
  h += '<div class="stat-row">' +
    '<div class="stat"><b>' + st.total + '</b><span>条问事</span></div>' +
    '<div class="stat"><b>' + st.planRate + '%</b><span>留下判断</span></div>' +
    '<div class="stat"><b>' + st.reviewRate + '%</b><span>回来复盘</span></div>' +
    '<div class="stat' + (st.due ? ' alert' : '') + '"><b>' + st.due + '</b><span>待你回看</span></div>' +
    '</div>';
  h += '<div class="hist-tools"><button class="btn ghost sm" id="btnExportAll">导出全部（JSON）</button>' +
    '<span>导出后可以随时带走，数据是你的。</span></div>';

  // 搜索与筛选：档案多了以后，靠翻页找不到「当时问的那件事」
  h += '<div class="hist-filter">' +
    '<input type="search" id="histQ" class="hist-q" placeholder="搜索标题 / 描述 / 判断 / 复盘备注…" aria-label="搜索档案">' +
    '<select id="histState" aria-label="按状态筛选"><option value="all">全部状态</option><option value="due">该回头看了</option><option value="wait">还没到</option><option value="done">已复盘</option></select>' +
    (qTypes.length > 1 ? '<select id="histType" aria-label="按问题类型筛选"><option value="">全部类型</option>' + qTypes.map(t => '<option value="' + esc(t) + '">' + esc(t) + '</option>').join('') + '</select>' : '') +
    '<span class="hist-count" id="histCount"></span></div>';

  // 行为分布：复盘三问各选了什么（只描述"你当时怎么做"，不评判准不准）
  const reviewed = cases.filter(XD.isReviewed);
  if (reviewed.length) {
    const distRow = (label, keys, pick, nameOf) => {
      const cnt = {};
      reviewed.forEach(c => { const v = pick(c.review || {}); if (v) cnt[v] = (cnt[v] || 0) + 1; });
      const items = keys.filter(k => cnt[k]).map(k => '<span class="bd-item"><b>' + cnt[k] + '</b>' + esc(nameOf(k)) + '</span>').join('');
      return items ? '<div class="bd-row"><span class="bd-k">' + esc(label) + '</span>' + items + '</div>' : '';
    };
    h += '<div class="behav-dist"><div class="bd-h">行为分布<span>复盘三问各选了什么 · 共 ' + reviewed.length + ' 条已复盘</span></div>' +
      distRow('实际走向', XD.OUTCOMES, r => r.happened, k => XD.OUTCOME_LABEL[k] || k) +
      distRow('盘面依据', RV_BASIS, r => r.basis, k => k) +
      distRow('是否行动', RV_ACTION, r => r.action, k => k) +
      '</div>';
  }

  h += '<div id="histList"></div>';
  h += '</div>';
  view.innerHTML = h;

  $('#btnExportAll').onclick = () => {
    const blob = new Blob([exportAllJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'xuanjue-cases-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已导出全部记录');
  };
  const readFilter = () => ({
    q: $('#histQ') ? $('#histQ').value : '',
    state: $('#histState') ? $('#histState').value : 'all',
    qType: $('#histType') ? $('#histType').value : ''
  });
  paintHistList(cases, readFilter());
  const qEl = $('#histQ');
  if (qEl) qEl.addEventListener('input', () => paintHistList(cases, readFilter()));
  ['#histState', '#histType'].forEach(sel => {
    const el = $(sel);
    if (el) el.addEventListener('change', () => paintHistList(cases, readFilter()));
  });
  if (window.Fx) Fx.enhance(view);
}

/* ---------------- 视图：重要日期 ---------------- */
function renderImportant() {
  const list = listImportant().map(it => ({ it, d: daysUntil(it.date, it) }))
    .sort((a, b) => {
      const rank = x => (x === null ? 99999 : (x < 0 ? 90000 + x : x));
      return rank(a.d) - rank(b.d);
    });
  let h = '<div class="reading-inner" data-view="important">';
  h += '<div class="kicker">重要日期 · 仅存本机</div>';
  h += '<h2 class="page-h2">重要日期</h2>';
  h += '<p class="page-sub">生日、约定与事务节点。支持公历 / 农历、闰月与每年重复；临近 7 天会在首页提醒你。</p>';
  h += '<div class="imp-toolbar"><button class="btn primary" id="btnAddImp">＋ 添加重要日期</button></div>';
  if (!list.length) {
    h += emptyHTML(
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/></svg>',
      '还没有重要日期', '记下生日、约定或需要提前准备的事务节点；农历与每年重复都可以设置。', ''
    );
  } else {
    h += '<div class="imp-list">';
    list.forEach(({ it, d }) => {
      const lunarTag = it.lunar ? '<span class="imp-tag">' + (it.leap ? '农历闰月' : '农历') + '</span>' : '';
      const repTag = it.repeat === 'year' ? '<span class="imp-tag">每年</span>' : '';
      h += '<div class="imp-item" data-imp="' + esc(it.id) + '" role="button" tabindex="0">' +
        '<div class="imp-main"><div class="imp-name">' + esc(it.name) + lunarTag + repTag + '</div>' +
        '<div class="imp-meta">' + esc(it.date) + (it.note ? ' · ' + esc(it.note) : '') + '</div></div>' +
        '<div class="imp-day' + (d !== null && d <= 1 ? ' urgent' : '') + '">' + esc(importantDayText(d)) + '</div>' +
        '<button class="imp-del" data-impdel="' + esc(it.id) + '" aria-label="删除"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13"/></svg></button>' +
        '</div>';
    });
    h += '</div>';
  }
  h += '</div>';
  view.innerHTML = h;
  $('#btnAddImp').onclick = () => openImportantModal(null);
  $$('.imp-item').forEach(el => el.onclick = e => {
    if (e.target.closest('[data-impdel]')) return;
    const it = listImportant().find(x => x.id === el.dataset.imp);
    if (it) openImportantModal(it);
  });
  $$('[data-impdel]').forEach(b => b.onclick = e => {
    e.stopPropagation();
    const id = b.dataset.impdel;
    confirmModal('删除这个重要日期？', '删除后不可恢复。', '删除', () => { deleteImportant(id); renderImportant(); toast('已删除'); });
  });
  if (window.Fx) Fx.enhance(view);
}

function openImportantModal(item) {
  const it = item || {};
  const m = openModal(
    '<h3>' + (it.id ? '编辑重要日期' : '添加重要日期') + '</h3>' +
    '<label for="impName">名称</label><input type="text" id="impName" maxlength="40" value="' + esc(it.name || '') + '" placeholder="如：母亲生日">' +
    '<label for="impDate">日期</label><input type="text" id="impDate" inputmode="numeric" value="' + esc(it.date || '') + '" placeholder="' + (it.lunar ? '农历：如 1965-05-20' : '公历：如 2026-12-31') + '">' +
    '<label for="impNote">备注（可选）</label><input type="text" id="impNote" maxlength="80" value="' + esc(it.note || '') + '" placeholder="如：提前订蛋糕">' +
    '<div class="imp-checks">' +
    '<label class="imp-check"><input type="checkbox" id="impLunar"' + (it.lunar ? ' checked' : '') + '> 农历日期</label>' +
    '<label class="imp-check"><input type="checkbox" id="impLeap"' + (it.leap ? ' checked' : '') + '> 闰月（仅农历）</label>' +
    '<label class="imp-check"><input type="checkbox" id="impRepeat"' + (it.repeat === 'year' ? ' checked' : '') + '> 每年重复</label>' +
    '</div>' +
    '<p class="imp-hint">公历日期格式 2026-12-31；农历请填农历年月日（如 1965-05-20）。农历闰月或越界日期会被拒绝保存。</p>' +
    '<div class="modal-foot"><button class="btn ghost" data-act="no">取消</button><button class="btn primary" data-act="yes">保存</button></div>'
  );
  $('[data-act=no]', m.root).onclick = m.close;
  $('[data-act=yes]', m.root).onclick = () => {
    const name = $('#impName', m.root).value.trim();
    const date = $('#impDate', m.root).value.trim();
    const note = $('#impNote', m.root).value.trim();
    const lunar = $('#impLunar', m.root).checked;
    const leap = lunar && $('#impLeap', m.root).checked;
    const repeat = $('#impRepeat', m.root).checked ? 'year' : '';
    if (!name) { toast('请填写名称'); return; }
    if (!IMPORT_DATE_RE.test(date)) { toast(lunar ? '农历日期请按 1965-05-20 格式填写' : '公历日期请按 2026-12-31 格式填写'); return; }
    if (lunar) {
      const p = date.split('-').map(x => parseInt(x, 10));
      const chk = lunarToSolar(p[0], p[1], p[2], leap) || lunarToSolar(p[0] + 1, p[1], p[2], leap);
      if (!chk) { toast(leap ? '该年份没有这个闰月，请核对后再保存' : '农历日期不存在（该月可能只有 29 天），请核对后再保存'); return; }
    } else if (isNaN(new Date(date + 'T00:00:00').getTime())) {
      toast('公历日期无效，请核对后再保存'); return;
    }
    saveImportant({
      id: it.id || iid(), name: name.slice(0, 40), date, note: note.slice(0, 80),
      lunar, leap, repeat, updatedAt: Date.now()
    });
    m.close();
    toast('已保存');
    renderImportant();
  };
}

/* ---------- 备份：桌面端全部本机数据（案例 + 重要日期 + 命盘资料） ---------- */
function exportAllJSON() {
  const base = JSON.parse(XD.exportJSON(listCases()));
  base.important = listImportant();
  const p = getProfile();
  if (p) base.profile = p;
  return JSON.stringify(base, null, 2);
}

/* ---------------- 视图：设置 ---------------- */
function renderSettings() {
  const s = settings;
  const sel = (key, opts) => '<select data-set="' + key + '">' + opts.map(o => '<option' + (s[key] === o ? ' selected' : '') + '>' + o + '</option>').join('') + '</select>';
  let h = '<div class="reading-inner" data-view="settings">';
  h += '<div class="kicker">设置</div><h2 style="font-family:var(--serif);font-size:26px;font-weight:600;margin-bottom:22px">偏好</h2>';

  h += '<div class="set-sec"><h3>外观</h3><div class="set-row"><div class="set-main"><div class="set-t">深色模式</div><div class="set-d">暖纸 / 暖墨双主题，随时切换</div></div>' +
    '<button class="switch' + (s.theme === 'dark' ? ' on' : '') + '" id="swTheme" aria-label="深色模式"></button></div></div>';

  h += '<div class="set-sec"><h3>排盘口径</h3><div class="sec-d">仅影响起课算法取值。这些选项本身就是「规则存在分歧」的证据：同一个时刻，换一种取法，结论会不同。没有哪一种是唯一正确的。</div>';
  h += '<div class="set-row"><div class="set-main"><div class="set-t">大六壬贵人</div></div>' + sel('dlGuiRen', ['昼夜贵人', '夜贵人', '甲戊庚牛羊']) + '</div>';
  h += '<div class="set-row"><div class="set-main"><div class="set-t">涉害取法</div></div>' + sel('dlSheHai', ['涉害取深', '涉害取孟仲季']) + '</div>';
  h += '<div class="set-row"><div class="set-main"><div class="set-t">月将设置</div></div>' + sel('yueJiang', ['中气定将', '节气定将']) + '</div>';
  h += '<div class="set-row"><div class="set-main"><div class="set-t">塔罗正逆位</div></div>' + sel('tarotReverse', ['随机正逆位', '仅正位']) + '</div></div>';

  h += '<div class="set-sec"><h3>数据</h3><div class="sec-d">案例、问题卡、复盘、重要日期与命盘资料保存在此浏览器的 localStorage，不经过服务器；使用 AI 问答（命盘问对、此刻问对、问这一课、合婚解读）时，盘面与提问会发送至云端模型。</div>' +
    '<div class="set-row"><div class="set-main"><div class="set-t">导出全部记录</div><div class="set-d">JSON 格式，含问事、复盘、重要日期与命盘资料；随时可以带走</div></div>' +
    '<button class="btn ghost sm" id="btnExportAll2">导出</button></div>' +
    '<div class="set-row"><div class="set-main"><div class="set-t">导入 JSON 备份</div><div class="set-d">读取本工具导出的备份文件；只接受白名单字段，其他字段一律丢弃</div></div>' +
    '<button class="btn ghost sm" id="btnImport">导入</button>' +
    '<input type="file" id="importFile" accept="application/json,.json" hidden></div>' +
    '<div class="set-row"><div class="set-main"><div class="set-t">清空本机数据</div><div class="set-d">删除全部问事、重要日期、命盘资料与偏好，并还原默认设置（云端登录状态保留）</div></div>' +
    '<button class="btn ghost sm" id="btnWipe">清空</button></div></div>';

  h += '<div class="set-sec"><h3>关于</h3>' +
    '<div class="sec-d">玄决是一个<b>以传统术数为文化视角</b>的个人工具：帮你把问题说清、给一个有出处的传统解释、留下你的判断，并提醒你回来复盘。</div>' +
    '<div class="sec-d">它不预测现实，也不替你做决定。不同术数依据不同，结果并列呈现，不构成相互验证。健康、法律、投资等重大事项，请以专业人士与现实信息为准。</div>' +
    '<div class="sec-d" style="opacity:.75">排盘引擎与安卓端同源同算；同一输入同一时刻，结果可复现。</div></div>';
  h += '</div>';
  view.innerHTML = h;

  $('#swTheme').onclick = () => { settings.theme = settings.theme === 'dark' ? 'light' : 'dark'; applyTheme(); saveSettings(); renderSettings(); };
  $$('select[data-set]').forEach(sl => sl.onchange = () => {
    settings[sl.dataset.set] = sl.value; saveSettings();
    rt = null; // 排路口径变更，此刻课作废重算
    // 案例页的盘面缓存同样是按旧口径算的，不清掉会让列表与统计显示过期数据
    Object.keys(caseCache).forEach(k => { delete caseCache[k]; });
    if (location.hash === '#/home' || !location.hash) renderHome();
    toast('已保存，时课将按新口径重算');
  });
  $('#btnExportAll2').onclick = () => {
    const blob = new Blob([exportAllJSON()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'xuanjue-cases-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast('已导出全部记录');
  };
  $('#btnWipe').onclick = () => confirmModal('清空全部本机数据？', '问事、问题卡、复盘、重要日期、命盘资料与偏好都会被删除，页面会刷新。', '全部清空', () => {
    [K_CASES, K_SET, K_MING, K_MING_CHAT, K_IMPORTANT, K_HEHUN].forEach(k => localStorage.removeItem(k));
    Object.keys(localStorage).filter(k => k === K_RT_CHAT || k.indexOf(K_RT_CHAT + '_') === 0).forEach(k => localStorage.removeItem(k));
    location.reload();
  });
  const impBtn = $('#btnImport'), impFile = $('#importFile');
  if (impBtn && impFile) {
    impBtn.onclick = () => { impFile.value = ''; impFile.click(); };
    impFile.onchange = () => { const f = impFile.files && impFile.files[0]; if (f) importBackupFile(f); };
  }
}

/* ---------- 导入 JSON 备份 ----------
   外部文件：只接受本工具导出的问事记录结构（{cases:[...]}），逐字段白名单取值，
   不整包落盘；日期必须是 YYYY-MM-DD；__proto__/constructor/prototype 键直接删掉。
   渲染端一律 esc()，这里只负责把结构收敛干净。 */
const IMPORT_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const IMPORT_BAD_KEYS = ['__proto__', 'constructor', 'prototype'];
const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
const IMPORT_MAX_CASES = 5000;
function scrubKeys(o) {
  if (!o || typeof o !== 'object') return o;
  IMPORT_BAD_KEYS.forEach(k => { if (Object.prototype.hasOwnProperty.call(o, k)) delete o[k]; });
  return o;
}
function sanitizeCase(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  scrubKeys(raw);
  const createdAt = typeof raw.createdAt === 'string' ? raw.createdAt : '';
  const d = new Date(createdAt);
  if (!createdAt || isNaN(d.getTime())) return null;
  const str = (v, max) => typeof v === 'string' ? v.slice(0, max) : '';
  const id = str(raw.id, 64);
  const card = XD.blankCard();
  const rc = scrubKeys(raw.card && typeof raw.card === 'object' ? raw.card : {});
  Object.keys(card).forEach(k => { card[k] = str(rc[k], 1000); });
  const plan = XD.blankPlan();
  const rp = scrubKeys(raw.plan && typeof raw.plan === 'object' ? raw.plan : {});
  plan.judgment = str(rp.judgment, 4000);
  plan.action = str(rp.action, 4000);
  plan.signals = str(rp.signals, 4000);
  const ra = str(rp.reviewAt, 10);
  plan.reviewAt = IMPORT_DATE_RE.test(ra) && !isNaN(new Date(ra + 'T00:00:00').getTime()) ? ra : '';
  const review = XD.blankReview();
  const rr = scrubKeys(raw.review && typeof raw.review === 'object' ? raw.review : {});
  review.happened = XD.OUTCOMES.indexOf(rr.happened) >= 0 ? rr.happened : '';
  review.basis = RV_BASIS.indexOf(rr.basis) >= 0 ? rr.basis : '';
  review.action = RV_ACTION.indexOf(rr.action) >= 0 ? rr.action : '';
  review.note = str(rr.note, 4000);
  const at = typeof rr.at === 'string' ? rr.at : '';
  review.at = at && !isNaN(new Date(at).getTime()) ? at : null;
  const desc = str(raw.desc, 4000);
  return XD.migrate({
    id: /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : uid(),
    title: str(raw.title, 120) || desc.slice(0, 28),
    desc: desc,
    qType: QTYPES.indexOf(raw.qType) >= 0 ? raw.qType : '其他',
    createdAt: d.toISOString(),
    card: card, plan: plan, review: review,
    reviewed: !!review.at, reviewNote: '', reviewAt: null
  });
}
// 重要日期白名单（备份是外部输入：与移动端同策略，逐字段收敛 + 农历越界阻断）
function sanitizeImportant(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(raw => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return;
    scrubKeys(raw);
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
    const date = typeof raw.date === 'string' ? raw.date.trim() : '';
    if (!name || !IMPORT_DATE_RE.test(date)) return;
    const lunar = !!raw.lunar;
    const leap = lunar && !!raw.leap;
    if (lunar) {
      const p = date.split('-').map(x => parseInt(x, 10));
      const ok = lunarToSolar(p[0], p[1], p[2], leap) || lunarToSolar(p[0] + 1, p[1], p[2], leap);
      if (!ok) return;
    } else if (isNaN(new Date(date + 'T00:00:00').getTime())) return;
    out.push({
      id: typeof raw.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(raw.id) ? raw.id : iid(),
      name, date,
      note: typeof raw.note === 'string' ? raw.note.slice(0, 80) : '',
      lunar, leap,
      repeat: raw.repeat === 'year' ? 'year' : '',
      updatedAt: Number(raw.updatedAt) || Date.now()
    });
  });
  return out;
}
function sanitizeProfile(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  scrubKeys(raw);
  const iso = typeof raw.iso === 'string' ? raw.iso : '';
  if (!iso || isNaN(new Date(iso).getTime())) return null;
  const gender = raw.gender === '女' ? '女' : (raw.gender === '男' ? '男' : '');
  if (!gender) return null;
  return {
    gender, iso,
    unknownHour: !!raw.unknownHour,
    zhenTaiyang: !!raw.zhenTaiyang,
    place: typeof raw.place === 'string' ? raw.place.slice(0, 40) : '',
    longitude: typeof raw.longitude === 'number' && isFinite(raw.longitude) ? raw.longitude : null
  };
}
function importCases(payload) {
  const list = payload && Array.isArray(payload.cases) ? payload.cases : null;
  if (!list) throw new Error('文件里没有 cases 数组，这不是玄决导出的问事备份。');
  if (list.length > IMPORT_MAX_CASES) throw new Error('备份里的记录超过 ' + IMPORT_MAX_CASES + ' 条，请分批导入。');
  const arr = listCases();
  const byId = new Map(arr.map((c, i) => [c.id, i]));
  let ok = 0, skip = 0;
  list.forEach(raw => {
    const c = sanitizeCase(raw);
    if (!c) { skip++; return; }
    const i = byId.get(c.id);
    if (i == null) { arr.push(c); byId.set(c.id, arr.length - 1); } else arr[i] = c;
    ok++;
  });
  if (ok && !LS.set(K_CASES, arr)) throw new Error('本机存储不可用（隐私模式或空间已满），导入的内容没有保存。');
  // 重要日期与命盘资料：备份里带了就按白名单合并；没带不影响
  let impOk = 0;
  if (Array.isArray(payload.important)) {
    const clean = sanitizeImportant(payload.important);
    if (clean.length) {
      const cur = listImportant();
      const byImp = new Map(cur.map((x, i) => [x.id, i]));
      clean.forEach(it => {
        const i = byImp.get(it.id);
        if (i == null) { cur.push(it); byImp.set(it.id, cur.length - 1); } else cur[i] = it;
      });
      if (!LS.set(K_IMPORTANT, cur)) throw new Error('本机存储不可用（隐私模式或空间已满），导入的内容没有保存。');
      impOk = clean.length;
    }
  }
  let profileOk = false;
  if (payload.profile) {
    const sp = sanitizeProfile(payload.profile);
    if (sp) { LS.set(K_MING, sp); mingCache = null; profileOk = true; }
  }
  return { ok: ok, skip: skip, impOk: impOk, profileOk: profileOk };
}
function importError(msg) {
  const m = openModal('<h3>导入失败</h3><p>' + esc(msg) + '</p>' +
    '<div class="modal-foot"><button class="btn primary" data-act="yes">知道了</button></div>');
  $('[data-act=yes]', m.root).onclick = m.close;
}
function importBackupFile(file) {
  if (file.size > IMPORT_MAX_BYTES) { importError('文件超过 5MB，不是玄决导出的问事备份。'); return; }
  const rd = new FileReader();
  rd.onerror = () => importError('读取文件失败，请重新选择文件。');
  rd.onload = () => {
    let j = null;
    try { j = JSON.parse(String(rd.result || '')); }
    catch (e) { importError('这不是合法的 JSON 文件，无法导入。'); return; }
    let res;
    try { res = importCases(scrubKeys(j)); }
    catch (e) { importError((e && e.message) || '导入失败：文件结构不符合玄决备份格式。'); return; }
    if (!res.ok) { importError('文件里没有可导入的问事记录' + (res.skip ? '（' + res.skip + ' 条因格式不符被丢弃）' : '') + '。'); return; }
    renderRecent();
    renderSettings();
    toast('已导入 ' + res.ok + ' 条记录' + (res.impOk ? '、' + res.impOk + ' 个重要日期' : '') +
      (res.profileOk ? '、命盘资料' : '') + (res.skip ? '（丢弃 ' + res.skip + ' 条）' : ''));
  };
  rd.readAsText(file);
}

function renderNotFound() {
  view.innerHTML = '<div class="reading-inner">' + emptyHTML(
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/></svg>',
    '没有找到这条记录', '它可能已被删除。', '<button class="btn primary" onclick="location.hash=\'#/home\'">回到问事</button>'
  ) + '</div>';
}
function emptyHTML(iconSvg, title, desc, action) {
  return '<div class="empty"><div class="e-mark">' + iconSvg + '</div>' +
    '<div class="e-t">' + esc(title) + '</div><div class="e-d">' + esc(desc) + '</div>' + (action || '') + '</div>';
}

/* ---------------- 侧栏 ---------------- */
function renderRecent() {
  const cases = listCases().slice(0, 6);
  const el = $('#recentList');
  if (!cases.length) { el.innerHTML = '<div class="recent-empty">还没有记录<br>在问事页写下一个处境</div>'; return; }
  el.innerHTML = cases.map(c =>
    '<div class="recent-item" data-case="' + esc(c.id) + '" title="' + esc(c.desc) + '" role="button" tabindex="0">' + esc(c.title) + '</div>').join('');
  $$('.recent-item', el).forEach(it => it.onclick = () => location.hash = '#/case/' + it.dataset.case);
}
function setNav(route) {
  $$('#nav .nav-item').forEach(n => {
    const on = n.dataset.route === route;
    n.classList.toggle('active', on);
    if (on) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current');
  });
  const titles = { home: '问事', ming: '命盘', hehun: '合婚', classics: '典籍', history: '复盘', important: '重要日期', settings: '设置', case: '问事' };
  $('#crumb').textContent = titles[route] || '问事';
}
function applyTheme() {
  document.documentElement.setAttribute('data-theme', settings.theme);
  document.documentElement.style.colorScheme = settings.theme;
  $('#themeLabel').textContent = settings.theme === 'dark' ? '浅色模式' : '深色模式';
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.content = settings.theme === 'dark' ? '#101923' : '#f2eee6';
}

/* ---------------- 路由 ---------------- */
function route() {
  closeLiuRenDemo();
  // 离开案例页前先落盘判断草稿（切页也会丢输入）
  if (_flushPlan) { const f = _flushPlan; _flushPlan = null; f(); }
  closeBoard();
  closeRailOnNarrow();
  // 阅读台是内部滚动容器，换页要回到顶部，否则会停在上一页的滚动位置
  const rd = $('.reading');
  if (rd) rd.scrollTop = 0;
  const hash = location.hash || '#/home';
  // 页面渲染统一兜底：引擎抛错（历法库没加载全、日期越界、vendor 脚本缺失）时
  // 之前会直接冒泡 —— view.innerHTML 从不赋值，用户看到的是整页空白且没有任何提示。
  // 这里把异常收敛成一张「这一页暂时算不出来」的卡片，至少给出可读的原因与退路。
  const guard = (label, fn) => {
    try { fn(); }
    catch (e) {
      console.error('[xj] 页面渲染失败', label, e);
      view.innerHTML = '<div class="empty"><div class="e-t">' + esc(label) + '暂时无法显示</div>' +
        '<div class="e-d">排盘引擎返回了异常：' + esc((e && e.message) || '未知错误') + '</div>' +
        '<div class="e-d">可先刷新页面；若反复出现，请在「设置」里导出数据后反馈。</div></div>';
    }
  };
  if (hash.startsWith('#/case/')) { setNav('case'); guard('这一课', () => renderCase(hash.slice(7))); }
  else if (hash === '#/ming') { setNav('ming'); guard('命盘', () => renderMing()); }
  else if (hash === '#/hehun') { setNav('hehun'); guard('合婚', () => renderHehun()); }
  else if (hash === '#/classics') { setNav('classics'); guard('典籍', () => renderClassics()); }
  else if (hash === '#/history') { setNav('history'); guard('复盘', () => renderHistory()); }
  else if (hash === '#/important') { setNav('important'); guard('重要日期', () => renderImportant()); }
  else if (hash === '#/settings') { setNav('settings'); guard('设置', () => renderSettings()); }
  else { location.hash = '#/home'; setNav('home'); guard('首页', () => renderHome()); }
}

/* ---------------- 时钟 ---------------- */
// 跨时辰重绘前保存输入与滚动位置，重绘后恢复（否则正在写的提问、问题卡与滚动位置都被重置）
function snapshotHome() {
  const rd = $('.reading');
  const snap = { scrollTop: rd ? rd.scrollTop : 0, ask: null, focusAsk: false, card: null, cardOpen: false, rt: null };
  const ask = $('#askInput');
  if (ask) { snap.ask = ask.value; snap.focusAsk = document.activeElement === ask; }
  const qcard = $('#qcard');
  if (qcard) {
    snap.cardOpen = !qcard.hidden;
    snap.card = {};
    $$('[data-qc]', qcard).forEach(i => { snap.card[i.dataset.qc] = i.value; });
  }
  return snap;
}
function restoreHome(snap) {
  if (!snap) return;
  const rd = $('.reading');
  if (rd) rd.scrollTop = snap.scrollTop;
  const ask = $('#askInput');
  if (ask && snap.ask) {
    ask.value = snap.ask;
    ask.dispatchEvent(new Event('input'));
    if (snap.focusAsk) { ask.focus(); const n = ask.value.length; try { ask.setSelectionRange(n, n); } catch (e) {} }
  }
  const qcard = $('#qcard');
  if (qcard && snap.card) {
    $$('[data-qc]', qcard).forEach(i => { if (snap.card[i.dataset.qc] != null) i.value = snap.card[i.dataset.qc]; });
    if (snap.cardOpen) {
      qcard.hidden = false;
      const tg = $('#cardToggle');
      if (tg) { tg.setAttribute('aria-expanded', 'true'); tg.classList.add('on'); }
    }
  }
}
function tickClock() {
  const d = new Date();
  $('#clock').textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
}
let clockTimer = setInterval(() => {
  tickClock();
  // 跨时辰自动刷新此刻课（仅当停留在时课页）
  if (!homeCastDate && rt && rt.key !== rtKey(new Date()) && (location.hash === '#/home' || !location.hash)) {
    const keep = snapshotHome();
    rt = null; renderHome();
    restoreHome(keep);
  }
}, 20000);

/* ---------------- 快捷键 & 全局 ---------------- */
document.addEventListener('keydown', e => {
  if (_lrDemo) {
    if (e.key === 'Escape') { e.preventDefault(); closeLiuRenDemo(); return; }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault(); pauseLiuRenDemo();
      renderLiuRenStep(_lrDemo, Math.max(1, Math.min(6, _lrDemo.step + (e.key === 'ArrowRight' ? 1 : -1))));
      return;
    }
    if (e.key === 'Tab') {
      const items = $$('button:not([disabled])', _lrDemo.root);
      if (!items.length) return;
      const first = items[0], last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    return;
  }
  if (e.key === 'Escape') {
    if ($('#modalRoot').classList.contains('show')) { $('#modalRoot').classList.remove('show'); $('#modalRoot').innerHTML = ''; }
    else if (app.classList.contains('board-open')) closeBoard();
    else if (isNarrow()) { app.classList.add('rail-hidden'); syncInert(); }
    return;
  }
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault(); goAsk(); return;
  }
  if (!typing && e.key === '/') { e.preventDefault(); goAsk(); }
});
// role="button" 的可点元素补键盘可达：Enter / Space 等同点击（嵌套按钮自己处理，不冒泡到这里）
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const t = e.target;
  if (!t || !t.matches || !t.matches('[role="button"]')) return;
  e.preventDefault();
  t.click();
});
function goAsk() {
  if (location.hash !== '#/home' && location.hash !== '') location.hash = '#/home';
  setTimeout(() => { const i = $('#askInput'); if (i) i.focus(); }, 60);
}

$('#newAsk').onclick = () => { goAsk(); closeRailOnNarrow(); };
// 六爻重摇（全局事件委托，覆盖时课页/案例页/盘面抽屉）
document.addEventListener('click', e => {
  const jelly = e.target.closest('.new-btn,.btn,.ask-send,.chat-send,.instrument-btn');
  if (jelly && !jelly.disabled && !noMotion()) {
    jelly.classList.remove('jelly-pop');
    void jelly.offsetWidth;
    jelly.classList.add('jelly-pop');
    setTimeout(() => jelly.classList.remove('jelly-pop'), 560);
  }
  const b = e.target.closest('[data-replay]');
  if (b) replayLiuYao(b);
});
$('#nav').addEventListener('click', e => {
  const b = e.target.closest('.nav-item');
  if (b) { location.hash = '#/' + b.dataset.route; closeRailOnNarrow(); }
});
$('#themeBtn').onclick = () => {
  settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
  saveSettings(); applyTheme();
};
/* 窄屏左导航是抽屉：开合只改当前会话，不写进桌面端的「收起侧栏」偏好 */
function isNarrow() { return !!(window.matchMedia && window.matchMedia('(max-width:900px)').matches); }
function closeRailOnNarrow() { if (isNarrow()) { app.classList.add('rail-hidden'); syncInert(); } }
$('#railCollapse').onclick = () => {
  app.classList.add('rail-hidden');
  syncInert();
  if (!isNarrow()) { settings.railHidden = true; saveSettings(); }
};
$('#railOpen').onclick = () => {
  app.classList.remove('rail-hidden');
  syncInert();
  if (!isNarrow()) { settings.railHidden = false; saveSettings(); }
};
const railScrim = $('#railScrim');
if (railScrim) railScrim.onclick = () => { app.classList.add('rail-hidden'); syncInert(); };
// 跨过 900px 断点时重置左栏形态：变窄自动收起，变宽恢复常驻
let _narrow = isNarrow();
window.addEventListener('resize', () => {
  const n = isNarrow();
  if (n === _narrow) return;
  _narrow = n;
  app.classList.toggle('rail-hidden', n);
  closeBoard();
  syncInert();
});
window.addEventListener('hashchange', route);
// 刷新/关页前把判断草稿落盘（blur 不一定来得及触发）
window.addEventListener('pagehide', () => { if (_flushPlan) _flushPlan(); closeLiuRenDemo(); });

/* ---------------- 玄学背景交互：铜钱倾摆 / 景深视差 ---------------- */
function ambientFX() {
  const fine = window.matchMedia && window.matchMedia('(hover:hover) and (pointer:fine)').matches;
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coins = [...document.querySelectorAll('.amb-coin')];
  const yaos = [...document.querySelectorAll('.amb-yao')];
  coins.forEach(c => { c.style.pointerEvents = 'auto'; c.style.cursor = 'pointer'; });

  if (!fine || reduced) return; // 无精鼠标或减弱动效：不做视差

  // 视差景深系数（位移 px / 倾摆 deg），物件越"远"动得越少
  const DEPTH = [
    { el: coins[0], dx: -20, dy: -13, tx: 9, ty: 13 },
    { el: coins[1], dx: -13, dy: -9, tx: 7, ty: 10 },
    { el: coins[2], dx: -17, dy: -11, tx: 8, ty: 12 },
    { el: yaos[0], dx: -24, dy: -16, tx: 0, ty: 0 },
    { el: yaos[1], dx: -21, dy: -14, tx: 0, ty: 0 }
  ].filter(d => d.el);

  let tx = 0, ty = 0, cx = 0, cy = 0;
  let raf = 0, lastMove = 0, running = false;

  function frame() {
    cx += (tx - cx) * .1; cy += (ty - cy) * .1;
    for (const d of DEPTH) {
      d.el.style.setProperty('--dx', (cx * d.dx).toFixed(2) + 'px');
      d.el.style.setProperty('--dy', (cy * d.dy).toFixed(2) + 'px');
      if (d.tx) d.el.style.setProperty('--tx', (cy * d.tx).toFixed(2) + 'deg');
      if (d.ty) d.el.style.setProperty('--ty', (cx * d.ty).toFixed(2) + 'deg');
    }
    if (Date.now() - lastMove > 2400 && Math.abs(cx) < .002 && Math.abs(cy) < .002) {
      raf = 0; running = false; return;
    }
    raf = requestAnimationFrame(frame);
  }
  function wake() { if (!running) { running = true; raf = requestAnimationFrame(frame); } }

  window.addEventListener('pointermove', (e) => {
    tx = e.clientX / window.innerWidth * 2 - 1;
    ty = e.clientY / window.innerHeight * 2 - 1;
    lastMove = Date.now();
    wake();
  }, { passive: true });

  // 静止后目标全部回正（视差、倾摆）
  setInterval(() => {
    if (Date.now() - lastMove > 2400) { tx = 0; ty = 0; }
  }, 600);

  // 拨铜钱：翻钱一周 + 轻落
  coins.forEach(c => {
    c.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const inner = c.querySelector('.amb-float');
      if (!inner) return;
      inner.classList.remove('coin-flip');
      void inner.offsetWidth;
      inner.classList.add('coin-flip');
      setTimeout(() => inner.classList.remove('coin-flip'), 900);
    });
  });
}

/* ---------------- 启动 ---------------- */
$('#brandMark').innerHTML = brandMark();
// 开屏一次性入场编排（减弱动效时不加 boot，元素直接全显）
const motionOK = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
if (motionOK) document.documentElement.classList.add('boot');
// 玄学背景：铜钱加漂浮层、卦爻加淡入层（静态透明度/角度在外层，规避 keyframes 变量兼容）
document.querySelectorAll('.amb-coin > svg').forEach(svg => {
  const w = document.createElement('div');
  w.className = 'amb-float';
  svg.parentNode.insertBefore(w, svg);
  w.appendChild(svg);
});
document.querySelectorAll('.amb-yao > svg').forEach(svg => {
  const w = document.createElement('div');
  w.className = 'amb-fade';
  svg.parentNode.insertBefore(w, svg);
  w.appendChild(svg);
});
// 暖光晕移到 body：fixed 全屏铺底，让侧栏/抽屉的毛玻璃能磨到它
const aurora = document.querySelector('.amb-aurora');
if (aurora) document.body.appendChild(aurora);
ambientFX();
if (motionOK) setTimeout(() => document.documentElement.classList.remove('boot'), 1500);
applyTheme();
if (settings.railHidden || isNarrow()) app.classList.add('rail-hidden');
syncInert();
renderRecent();
tickClock();
Cloud.warmup();
route();

})();
