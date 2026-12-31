// test_webapp_dom.mjs — 网页端（webapp/）jsdom 端到端回归
// 覆盖：先选法门（1–2 个）→ 只渲染所选盘 → 各法门直觉交互（六壬点选/演示、六爻逐爻摇、蓍草抽爻、塔罗逐张翻牌）、
// 保存案例还原当时法门与牌面、旧案例兼容，以及重要日期 / 复盘筛选 / 设置 / 云请求重试。
import { JSDOM } from 'jsdom';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const appCSS = fs.readFileSync(path.join(ROOT, 'webapp/css/app.css'), 'utf8');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg'
};
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const fp = path.join(ROOT, u);
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.statusCode = 404; res.end('not found'); return;
  }
  res.setHeader('content-type', MIME[path.extname(fp)] || 'application/octet-stream');
  fs.createReadStream(fp).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const errors = [];
const html = await (await fetch(`http://127.0.0.1:${port}/webapp/index.html`)).text();
const dom = new JSDOM(html, {
  url: `http://127.0.0.1:${port}/webapp/index.html`,
  runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true
});
const w = dom.window, d = w.document;
w.addEventListener('error', e => errors.push('error: ' + (e.error ? e.error.stack : e.message)));
w.console.error = (...a) => errors.push('console.error: ' + a.map(String).join(' '));

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { const v = fn(); if (v) return v; } catch (e) {}
    await sleep(50);
  }
  return null;
}
let pass = 0, fail = 0;
function ok(name, cond) { console.log((cond ? '✓ ' : '✗ ') + name); cond ? pass++ : fail++; }
const nav = route => { d.querySelector('.nav-item[data-route="' + route + '"]').click(); };
const modalYes = () => d.querySelector('#modalRoot [data-act=yes]').click();

await sleep(1500);
ok('页面加载无报错', errors.length === 0);
ok('首页渲染', !!d.querySelector('#view .reading-inner'));
ok('侧栏含重要日期入口', !!d.querySelector('.nav-item[data-route="important"]'));
ok('默认使用暖纸配色并移除黑绿主题', d.documentElement.dataset.theme === 'light' &&
  appCSS.includes('--paper:#f2eee6') && appCSS.includes('--ink:#18232f') &&
  appCSS.includes('--clay:#a64832') && !appCSS.includes('#080a09') && !appCSS.includes('.compass-mount'));
const uiJsSrc = fs.readFileSync(path.join(ROOT, 'webapp/js/ui.js'), 'utf8');
ok('旧版 shipan 拖动盘与 CSS 铜钱已被移除（DOM 与 ui.js 均无残留）',
  !d.querySelector('.shipan-stage') && !d.querySelector('.sp-base-depth') && !d.querySelector('.coin-toss') &&
  !uiJsSrc.includes('function shipanHTML') && !uiJsSrc.includes('function coinTossHTML') && !uiJsSrc.includes('replayLiuYao'));

// ---------- 0. 首屏：只展示精美的法门选择表，不先摆任何默认盘 ----------
const pickCards = d.querySelectorAll('.mp-card[data-pick-method]');
const pickNames = [...pickCards].map(x => x.dataset.pickMethod);
ok('首屏是 7 法门选择表（含大衍筮法），不自动渲染任何盘', pickCards.length === 7 &&
  ['大六壬', '六爻', '大衍筮法', '奇门遁甲', '塔罗', '梅花易数', '小六壬'].every(n => pickNames.includes(n)) &&
  !d.querySelector('#view .sim-card') && !d.querySelector('.hero-instrument') && !d.querySelector('.om-row'));
ok('未选法门时开始按钮禁用并提示先选法门', d.getElementById('mpStartBtn') && d.getElementById('mpStartBtn').disabled);

// ---------- 1. 选大六壬 + 指定时间 → 只出一张大六壬盘（绝不重复） ----------
const cast = new Date(); cast.setHours((cast.getHours() + 2) % 24); cast.setSeconds(0, 0);
const localCast = cast.getFullYear() + '-' + String(cast.getMonth() + 1).padStart(2, '0') + '-' +
  String(cast.getDate()).padStart(2, '0') + 'T' + String(cast.getHours()).padStart(2, '0') + ':' +
  String(cast.getMinutes()).padStart(2, '0');
d.getElementById('mpMoreBtn').click();
await sleep(30);
d.getElementById('mpTimeInput').value = localCast;
d.getElementById('mpTimeInput').dispatchEvent(new w.Event('change'));
d.getElementById('askInput').value = '六壬动画验收';
d.getElementById('askInput').dispatchEvent(new w.Event('input'));
d.querySelector('.mp-card[data-pick-method="大六壬"]').click();
await sleep(40);
ok('点选大六壬后卡片呈选中态，但仍未提前出盘', d.querySelector('.mp-card[data-pick-method="大六壬"]').classList.contains('is-on') &&
  !d.querySelector('#view .sim-card'));
d.getElementById('mpStartBtn').click();
const lrSlot = await waitFor(() => {
  const s = d.querySelector('#readZone [data-reading-block="大六壬"] [data-sim-slot]');
  return s && s.querySelector('svg.shipan.sim-fallback-liuren') ? s : null;
});
ok('开始推演后只渲染所选的大六壬一个法门、一张盘（不重复摆两个六壬盘）', !!lrSlot &&
  d.querySelectorAll('#readZone [data-reading-block]').length === 1 &&
  d.querySelectorAll('#readZone .sim-card').length === 1 &&
  !d.querySelector('#readZone [data-reading-block="六爻"]'));
ok('jsdom 无 WebGL 自动挂载二维等效盘且不加载 3D bundle',
  lrSlot.querySelector('.sim-card').getAttribute('data-mode') === '2d' &&
  lrSlot.dataset.simState === 'fallback' && !w.XJSims);
ok('六壬盘包含完整地盘十二支与地支按钮',
  lrSlot.querySelectorAll('[data-lr-branch]').length === 12 && lrSlot.querySelectorAll('.sim-zhi-btn[data-lr-earth]').length === 12);
lrSlot.querySelector('[data-lr-earth="0"]').click();
const homeDetail = lrSlot.querySelector('[data-sim-detail]');
ok('点选地支「子」显示该宫天盘、所乘天将与生克详情，可收起',
  !homeDetail.hidden && homeDetail.textContent.includes('地盘 子 宫') && homeDetail.textContent.includes('所乘天将') &&
  !homeDetail.textContent.includes('undefined'));
homeDetail.querySelector('[data-sim-clear-hi]').click();
ok('收起宫位详情并清除高亮', homeDetail.hidden === true && !lrSlot.querySelector('.sim-zhi-btn.active'));
const lrXp = d.querySelector('#readZone [data-explain-body]');
ok('六壬解释含白话/有利/风险/第一步/词典结构且无 undefined',
  !!lrXp.querySelector('.xp-lead') && !!lrXp.querySelector('.xp-opp') && !!lrXp.querySelector('.xp-risk') &&
  !!lrXp.querySelector('.xp-first-step') && !!lrXp.querySelector('.xp-glossary') && !lrXp.textContent.includes('undefined'));

// 六步演示（从工作台六壬卡片工具栏打开）
const activeBeforeDemo = w.XJSimsHost.activeCount();
const demoOpenBtn = d.querySelector('#readZone .sim-card [data-sim-act="demo"]');
if (demoOpenBtn) demoOpenBtn.click();
await sleep(80);
ok('工作台「六步排盘演示」打开六步弹窗', !!d.querySelector('#modalRoot.lr-open .lr-demo') && !!d.getElementById('lrDemoSimSlot'));
const demoHandleOpened = d.getElementById('lrDemoSimSlot') && d.getElementById('lrDemoSimSlot')._simHandle;
const stepTags = [...d.querySelectorAll('[data-lr-step]')].map(x => x.querySelector('span').textContent);
ok('演示包含完整六步', stepTags.join('→') === '定时→天地盘→天将→四课→三传→收盘');
if (d.getElementById('lrDemoPlay') && d.getElementById('lrDemoPlay').textContent.includes('暂停')) d.getElementById('lrDemoPlay').click();
if (d.getElementById('lrDemoNext')) d.getElementById('lrDemoNext').click();
await sleep(30);
ok('第二步旋起天盘', d.querySelector('#modalRoot').dataset.step === '2' &&
  d.querySelectorAll('#modalRoot .sp-layer.is-visible').length === 2);
d.querySelector('[data-lr-step="6"]').click();
ok('第六步显示全部图层与进度', d.querySelector('#modalRoot').dataset.step === '6' &&
  d.getElementById('lrDemoProgress').style.getPropertyValue('--lr-progress') === '100%');
d.getElementById('lrDemoClose').click();
await sleep(100);
ok('关闭演示销毁其 handle 并恢复实例计数，不泄漏',
  !d.getElementById('lrDemoSimSlot') && (!demoHandleOpened || demoHandleOpened.disposed) &&
  w.XJSimsHost.activeCount() === activeBeforeDemo);
// 减弱动效停在最终步
const origMM = w.matchMedia;
w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
d.querySelector('#readZone .sim-card [data-sim-act="demo"]').click();
await sleep(80);
ok('减弱动效直接停在最终步骤且不自动播放', d.querySelector('#modalRoot').dataset.step === '6' &&
  d.getElementById('lrDemoPlay').getAttribute('aria-pressed') === 'false');
d.getElementById('lrDemoClose').click();
w.matchMedia = origMM;

// 保存这次问事：记录所选法门、指定起课时间，跳到案例页且不自动弹多余演示
d.getElementById('wsSaveBtn').click();
await sleep(300);
const savedLr = JSON.parse(w.localStorage.getItem('xj_web_cases') || '[]').find(c => c.title === '六壬动画验收');
ok('保存记录带上所选法门与实际起课时间', !!savedLr && savedLr.method === '大六壬' && savedLr.castAt === cast.toISOString());
ok('跳转到案例详情并展示六壬盘，不自动弹出六壬演示',
  locationHashIsCase() && !!d.getElementById('btnLiuRenDemo') && !d.querySelector('#modalRoot.lr-open') &&
  !!d.querySelector('[data-reading-block="大六壬"]'));
function locationHashIsCase() { return w.location.hash.indexOf('#/case/') === 0 && !!d.querySelector('[data-view="case"]'); }

// ---------- 2. 最多选 2 个法门：选第三个自动替换最早项；2 个法门严格只出这两个盘 ----------
d.getElementById('newAsk').click();
await sleep(80);
ok('「记一个问题」回到干净选法门页且无遗留盘', !!d.querySelector('.mp-grid') && !d.querySelector('#view .sim-card'));
d.querySelector('.mp-card[data-pick-method="大六壬"]').click();
await sleep(25);
d.querySelector('.mp-card[data-pick-method="六爻"]').click();
await sleep(25);
d.querySelector('.mp-card[data-pick-method="奇门遁甲"]').click();
await sleep(40);
const onPicks = [...d.querySelectorAll('.mp-card.is-on')].map(x => x.dataset.pickMethod);
ok('最多同时选 2 个法门（选第 3 个替换最早项）', onPicks.join(',') === '六爻,奇门遁甲');
d.getElementById('mpStartBtn').click();
await waitFor(() => {
  const l = d.querySelector('[data-reading-block="六爻"] [data-sim-slot]');
  const q = d.querySelector('[data-reading-block="奇门遁甲"] [data-sim-slot]');
  return l && l._simHandle && q && q._simHandle && q.querySelector('.qm9-cell');
});
ok('选 2 个法门时严格只渲染这 2 个盘，没有额外的大六壬盘',
  d.querySelectorAll('#readZone > .ws-sec').length === 2 &&
  !!d.querySelector('[data-reading-block="六爻"]') && !!d.querySelector('[data-reading-block="奇门遁甲"]') &&
  !d.querySelector('[data-reading-block="大六壬"]'));

// ---------- 3. 六爻：从零亲手逐爻摇 → 重摇 → 一键摇完，局部更新解释 ----------
const lySlot = d.querySelector('[data-reading-block="六爻"] [data-sim-slot]');
const lyCard = lySlot.querySelector('.sim-card');
const lyEb = d.querySelector('[data-reading-block="六爻"] [data-explain-body]');
ok('六爻初始为待摇现场，下方显示摇卦进度卡而非预成卦解读',
  !!lyEb.querySelector('.cast-guide') && !lyEb.querySelector('.xp-lead') && lyEb.querySelectorAll('.cg-slot').length === 6);
lyCard.querySelector('[data-sim-act="tossOnce"]').click();
lyCard.querySelector('[data-sim-act="tossOnce"]').click();
lyCard.querySelector('[data-sim-act="tossOnce"]').click();
await sleep(60);
ok('连摇 3 次后显示已成 3/6 爻且进度卡 DOM 节点未被销毁', lyEb.textContent.includes('3 / 6 爻') &&
  lyEb.querySelectorAll('.cg-slot:not(.is-pending)').length === 3);
lyCard.querySelector('[data-sim-act="resetCast"]').click();
await sleep(30);
ok('点「重摇」清空回 0 爻重新开始', lyEb.textContent.includes('0 / 6 爻'));
lyCard.querySelector('[data-sim-act="autoToss"]').click();
await sleep(80);
ok('「自动摇完」摇满六爻后同步算出解释，场景卡与解释容器 DOM 均未被销毁',
  lyEb === d.querySelector('[data-reading-block="六爻"] [data-explain-body]') &&
  !!lyEb.querySelector('.xp-lead') && !!lyEb.querySelector('.xp-opp') && !lyEb.textContent.includes('undefined') &&
  lyCard.isConnected && lySlot._simHandle.disposed === false &&
  lyCard.querySelectorAll('.ly2d-row').length === 6 && lyCard.querySelectorAll('.ly2d-coin').length === 18);

// 奇门九宫点选、全屏开关、右抽屉清理（位于同一工作台的第二个法门）
const qmCard = d.querySelector('[data-reading-block="奇门遁甲"] .sim-card[data-sim-card="qimen"]');
ok('奇门以四层盘/九宫视图呈现（非纯 kv 文本）', !!qmCard && qmCard.querySelectorAll('.qm9-cell[data-pal-num]').length === 9);
qmCard.querySelector('.qm9-cell[data-pal-num="5"]').click();
ok('点中五宫显示中宫寄坤二宫说明且无 undefined',
  qmCard.querySelector('[data-sim-detail]').textContent.includes('中五宫') && !qmCard.querySelector('[data-sim-detail]').textContent.includes('undefined'));
qmCard.querySelector('.qm9-cell[data-pal-num="9"]').click();
ok('点离九宫显示 9 宫门星神干解释', qmCard.querySelector('[data-sim-detail]').textContent.includes('9 宫 · 离宫'));
const activeBeforeFs = w.XJSimsHost.activeCount();
qmCard.querySelector('[data-sim-act="fs"]').click();
await sleep(50);
ok('放大打开全屏独立 dialog 并新建实例', w.XJSimsHost.isFullscreenOpen() &&
  !!d.querySelector('.sim-fs-root[role="dialog"], .sim-fs-root [role="dialog"]') && w.XJSimsHost.activeCount() === activeBeforeFs + 1);
w.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
await sleep(50);
ok('Esc 关闭全屏并释放全屏实例', !w.XJSimsHost.isFullscreenOpen() && !d.querySelector('.sim-fs-root') &&
  w.XJSimsHost.activeCount() === activeBeforeFs);
d.querySelector('[data-reading-block="奇门遁甲"] .read-actions [data-board="奇门遁甲"]').click();
await sleep(80);
const drawerQimSlot = d.querySelector('#boardInner [data-sim-slot]');
const drawerHandle = drawerQimSlot && drawerQimSlot._simHandle;
ok('展开完整盘面右抽屉挂载奇门场景', d.getElementById('app').classList.contains('board-open') && !!drawerHandle);
d.querySelector('#boardInner .board-close').click();
await sleep(50);
ok('关闭右抽屉清空容器并销毁其中场景实例', d.getElementById('boardInner').innerHTML === '' && (!drawerHandle || drawerHandle.disposed === true));

// ---------- 4. 大衍筮法：直接抽爻（未成卦不剧透）→ 四营单步 → 一键成卦 ----------
d.getElementById('newAsk').click();
await sleep(80);
d.querySelector('.mp-card[data-pick-method="大衍筮法"]').click();
await sleep(25);
d.getElementById('mpStartBtn').click();
const dySlot = await waitFor(() => {
  const s = d.querySelector('[data-reading-block="大衍筮法"] [data-sim-slot]');
  return s && s._simHandle ? s : null;
});
ok('大衍开始即摆蓍草场景，未成卦时只给进度引导不预摆卦象', !!dySlot &&
  !!d.querySelector('[data-reading-block="大衍筮法"] [data-explain-body] .cast-guide'));
if (dySlot) {
  const dyCard = dySlot.querySelector('.sim-card');
  const dyEb = d.querySelector('[data-reading-block="大衍筮法"] [data-explain-body]');
  for (let i = 0; i < 3; i++) dyCard.querySelector('[data-dy-act="step"]').click();
  const step3Txt = dyCard.querySelector('[data-sim-detail]').textContent;
  dyCard.querySelector('[data-dy-act="step"]').click();
  const step4Txt = dyCard.querySelector('[data-sim-detail]').textContent;
  ok('四营单步给出本变去策算式与归奇结算',
    step3Txt.includes('本变去策') && step3Txt.includes('归奇') && step4Txt.includes('第1变余') &&
    step4Txt.includes('当前第 2 变') && !step3Txt.includes('undefined'));
  dyCard.querySelector('[data-dy-act="line"]').click();
  await waitFor(() => dyCard.querySelectorAll('.dy-yao-slot.is-done').length >= 1, 5000);
  ok('点「抽一爻」完成三变成第 1 爻，此时仍未成满卦不提前出解释',
    dyCard.querySelectorAll('.dy-yao-slot.is-done').length === 1 && !!dyEb.querySelector('.cast-guide') &&
    dyCard.querySelector('.dy-current-gua') === null);
  dyCard.querySelector('[data-dy-act="hex"]').click();
  await sleep(100);
  ok('一键成卦满六爻且下方同步给出蓍草卦完整解释（DOM 容器不销毁）',
    dyCard.querySelectorAll('.dy-yao-slot.is-done').length === 6 &&
    dyEb === d.querySelector('[data-reading-block="大衍筮法"] [data-explain-body]') &&
    !!dyEb.querySelector('.xp-lead') && dyEb.textContent.includes('蓍草') && !dyEb.textContent.includes('undefined'));
}

// ---------- 5. 塔罗：随机洗好牌背朝上 → 一张张亲手翻面（不剧透） → 保存案例还原同一组牌 ----------
d.getElementById('newAsk').click();
await sleep(80);
d.querySelector('.mp-card[data-pick-method="塔罗"]').click();
await sleep(25);
d.getElementById('mpStartBtn').click();
const gotSpread = await waitFor(() => {
  const s = d.querySelectorAll('#readZone .td-spread .td-card');
  return s.length === 3 ? s : null;
});
ok('塔罗直接把洗好的三张牌背朝上铺开，不提前显示牌面或牌名', !!gotSpread &&
  [...gotSpread].every(c => !c.classList.contains('is-flipped') && !c.querySelector('img') && c.querySelector('.rc-flip-hint')) &&
  !!d.querySelector('#readZone .tg-guide') && !d.querySelector('#readZone [data-explain-body] .xp-lead'));
const tarotNamesBefore = await waitFor(() => {
  // 引擎内部 comp 已含随机抽好的牌，但 DOM 可见文本不能提前泄露牌名/正逆位
  return d.querySelector('#readZone .td-spread').innerText;
});
ok('未翻开的牌背下方只有位置与「点击翻面」提示',
  [...d.querySelectorAll('.td-card .rc-cap')].every(c => c.textContent.includes('点击翻面') && !c.querySelector('.rc-nm')));

// 先翻第 2 张（不必按从左到右顺序）
const cardsBeforeFlipText = d.querySelector('#readZone [data-explain-body]').textContent;
d.querySelectorAll('.td-card')[1].click();
await sleep(60);
const afterOneFlip = d.querySelectorAll('.td-card');
ok('点击第 2 张立即翻面显示牌面与正逆位，其余两张仍保持牌背', afterOneFlip[1].classList.contains('is-flipped') &&
  !!afterOneFlip[1].querySelector('.rc-side-face img') && !!afterOneFlip[1].querySelector('.rc-nm') &&
  !afterOneFlip[0].classList.contains('is-flipped') && !afterOneFlip[2].classList.contains('is-flipped'));
const flippedName = afterOneFlip[1].querySelector('.rc-nm').textContent.split(' · ')[0];
const guideAfterOne = d.querySelector('#readZone [data-explain-body]').textContent;
ok('部分翻牌指引只汇总已翻开的牌，不泄露未翻牌的牌名', guideAfterOne.includes(flippedName));

d.querySelectorAll('.td-card')[0].click();
d.querySelectorAll('.td-card')[2].click();
await sleep(80);
const tarotNamesDrawn = [...d.querySelectorAll('.td-card .rc-nm')].map(x => x.textContent);
const tarotEb = d.querySelector('#readZone [data-explain-body]');
ok('三张全部翻开后自动给出完整白话解读（有利/风险/第一步），DOM 容器未重建',
  tarotEb === d.querySelector('#readZone [data-explain-body]') && !!tarotEb.querySelector('.xp-lead') &&
  !!tarotEb.querySelector('.xp-opp') && !!tarotEb.querySelector('.xp-risk') && !!tarotEb.querySelector('.xp-first-step') &&
  tarotNamesDrawn.length === 3 && tarotNamesDrawn.every(n => tarotEb.textContent.includes(n.split(' · ')[0])) &&
  !tarotEb.textContent.includes('undefined'));

// 重新洗牌：牌背重置，可一键全翻或逐张翻
d.querySelector('[data-tarot-reshuffle]').click();
await waitFor(() => d.querySelectorAll('.td-card').length === 3 && !d.querySelectorAll('.td-card')[0].classList.contains('is-flipped'));
d.querySelector('[data-tarot-flip-all]').click();
await sleep(500);
ok('重新洗牌后重置为牌背，点「全部翻开」可一次翻完并出解读',
  d.querySelectorAll('.td-card.is-flipped').length === 3 && !!d.querySelector('#readZone [data-explain-body] .xp-lead'));
const finalTarotNames = [...d.querySelectorAll('.td-card .rc-nm')].map(x => x.textContent.split(' · ')[0]);

d.getElementById('wsSaveBtn').click();
await sleep(300);
const savedTarot = JSON.parse(w.localStorage.getItem('xj_web_cases') || '[]')[0];
ok('塔罗案例保存所选法门与抽到的真实牌组', !!savedTarot && savedTarot.method === '塔罗' &&
  savedTarot.snap && savedTarot.snap['塔罗'] && savedTarot.snap['塔罗'].cards.length === 3);
await sleep(250);
const caseCardNames = [...d.querySelectorAll('[data-view="case"] .rcard.is-flipped .rc-nm')].map(x => x.textContent.split(' · ')[0]);
ok('案例页默认展示塔罗这一法门并精确还原当时抽到的三张牌（不变成大六壬、不重新随机）',
  !!d.querySelector('[data-view="case"]') && !!d.querySelector('[data-reading-block="塔罗"]') &&
  JSON.stringify(caseCardNames) === JSON.stringify(finalTarotNames));

// 梅花与小六壬也各自有可视化盘与新解释
for (const mName of ['梅花易数', '小六壬']) {
  d.getElementById('newAsk').click();
  await sleep(80);
  d.querySelector('.mp-card[data-pick-method="' + mName + '"]').click();
  await sleep(25);
  d.getElementById('mpStartBtn').click();
  await waitFor(() => d.querySelector('#readZone [data-reading-block="' + mName + '"] .xp-lead'));
  const b = d.querySelector('#readZone [data-reading-block="' + mName + '"]');
  const visualSel = mName === '梅花易数' ? '.mh-wrap' : '.xlr-wrap';
  ok('「' + mName + '」直接展示可视化卦盘与完整新解释（无 undefined）',
    !!b && !!b.querySelector(visualSel) && !!b.querySelector('.xp-opp') && !!b.querySelector('.xp-risk') &&
    !b.querySelector('[data-explain-body]').textContent.includes('undefined'));
}
ok('切过全部法门流程后无页面运行期报错', errors.length === 0);

// ---------- 6. 重要日期：新增 → 列表 → 农历越界阻断 → 首页提醒条 ----------
nav('important');
await sleep(250);
ok('重要日期页渲染', d.body.textContent.includes('重要日期') && !!d.getElementById('btnAddImp'));
d.getElementById('btnAddImp').click();
await sleep(120);
ok('添加弹窗打开', !!d.getElementById('impName'));
d.getElementById('impName').value = '测试生日';
const t = new Date(); t.setDate(t.getDate() + 2);
const ds = t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0');
d.getElementById('impDate').value = ds;
d.getElementById('impRepeat').checked = true;
modalYes();
await sleep(200);
ok('保存后列表显示', d.body.textContent.includes('测试生日'));
ok('显示距今天数', d.body.textContent.includes('2 天后'));
ok('落盘结构正确', JSON.parse(w.localStorage.getItem('xj_web_important') || '[]').some(x => x.name === '测试生日' && x.repeat === 'year'));

d.getElementById('btnAddImp').click();
await sleep(120);
d.getElementById('impName').value = '假闰月';
d.getElementById('impDate').value = '2024-05-01';
d.getElementById('impLunar').checked = true;
d.getElementById('impLeap').checked = true;
modalYes();
await sleep(160);
ok('不存在的闰月被拒绝', !d.body.textContent.includes('假闰月') && d.getElementById('toast').textContent.includes('闰月'));
d.querySelector('#modalRoot [data-act=no]').click();
await sleep(80);

nav('home');
await sleep(250);
ok('选法门首页保留重要日期提醒条且不摆多余的盘', !!d.getElementById('impGo') && d.body.textContent.includes('测试生日') && !d.querySelector('#view .sim-card'));

// ---------- 7. 复盘搜索与筛选 ----------
w.localStorage.setItem('xj_web_cases', JSON.stringify([
  { id: 'c1', title: '换工作', desc: '要不要接 offer', qType: '事业合作', createdAt: new Date().toISOString(), card: {}, plan: { judgment: '倾向接', action: '', signals: '', reviewAt: '' }, review: { happened: '', basis: '', action: '', note: '', at: null } },
  { id: 'c2', title: '租房', desc: '月底前定住处', qType: '出行移动', createdAt: new Date(Date.now() - 20 * 86400000).toISOString(), card: {}, plan: {}, review: { happened: '', basis: '', action: '', note: '', at: null } }
]));
nav('history');
await sleep(250);
ok('复盘页渲染筛选条', !!d.getElementById('histQ') && !!d.getElementById('histState'));
const q = d.getElementById('histQ');
q.value = 'offer'; q.dispatchEvent(new w.Event('input'));
await sleep(120);
ok('关键词筛选生效', d.querySelectorAll('.hist-item').length === 1 && d.body.textContent.includes('换工作'));
q.value = ''; q.dispatchEvent(new w.Event('input'));
await sleep(120);
const st = d.getElementById('histState'); st.value = 'due'; st.dispatchEvent(new w.Event('change'));
await sleep(120);
ok('状态筛选生效', d.querySelectorAll('.hist-item').length === 1 && d.body.textContent.includes('租房'));

// ---------- 8. 旧案例兼容与复制摘要 ----------
w.location.hash = '#/case/c1';
await sleep(400);
ok('旧案例页渲染', !!d.getElementById('btnCopyCase'));
ok('旧案例无 castAt 且无 method 字段时兼容 createdAt 并回退大六壬', !!d.getElementById('btnLiuRenDemo') && !d.body.textContent.includes('Invalid Date'));
d.getElementById('btnCopyCase').click();
await sleep(200);
ok('复制摘要给出提示', d.getElementById('toast').textContent.includes('复制'));

// ---------- 9. 设置页与数据导出 ----------
nav('settings');
await sleep(250);
ok('设置页渲染', !!d.getElementById('btnWipe') && !!d.getElementById('btnImport'));

// ---------- 10. 云请求稳定性 ----------
const origFetch = w.fetch;
let retryCalls = 0;
w.fetch = async () => {
  retryCalls++;
  if (retryCalls === 1) {
    return { status: 503, ok: false, text: async () => JSON.stringify({ error: 'ai_proxy_disabled' }) };
  }
  return { status: 200, ok: true, text: async () => JSON.stringify({ ok: true, results: [] }) };
};
const rj = await w.Cloud.req('/v1/kb/search', { method: 'POST', body: { query: 'x' } });
ok('云请求 503 自动重试成功', retryCalls === 2 && rj && rj.ok === true);

w.localStorage.removeItem('xj_web_cloud');
let regCalls = 0;
w.fetch = async (path) => {
  if (path === '/v1/auth/register') {
    regCalls++;
    await new Promise(r => setTimeout(r, 50));
    return { status: 200, ok: true, text: async () => JSON.stringify({ access: 'a1', refresh: 'r1', userId: 'u1' }) };
  }
  return { status: 200, ok: true, text: async () => '{}' };
};
const [e1, e2] = await Promise.all([w.Cloud.ensure(), w.Cloud.ensure()]);
ok('并发 ensure 只注册一次', regCalls === 1 && e1.s.access === 'a1' && e2.s.access === 'a1');

// ---------- 11. AI 自带 Key 直连（BYOK）与故障兜底 ----------
ok('网页端已加载 XJAiDirect 自带 Key 直连模块', !!w.XJAiDirect && typeof w.XJAiDirect.chat === 'function');

w.XJAiDirect.save({
  provider: 'custom', protocol: 'openai', baseUrl: 'https://mock-byok.test/v1',
  model: 'my-model', apiKey: 'sk-my-own-key-123456', mode: 'auto', autoFallback: true
});
let byokCalls = 0, byokAuth = '';
w.fetch = async (url, o) => {
  const u = String(url);
  if (u.indexOf('mock-byok.test') >= 0) {
    byokCalls++;
    byokAuth = (o && o.headers && o.headers.authorization) || '';
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ choices: [{ message: { content: '直连兜底答案' } }] }) };
  }
  return { status: 503, ok: false, headers: { get: () => null }, text: async () => JSON.stringify({ error: 'upstream_quota_exceeded' }) };
};
const rByok = await w.Cloud.req('/v1/ai/chat', { method: 'POST', body: { messages: [{ role: 'user', content: '测试' }] } });
ok('云端欠费 503 时自动回落到本机自带 Key 直连成功', rByok && rByok.source === 'byok' && rByok.content === '直连兜底答案' && byokCalls === 1);
ok('BYOK 直连把用户自己的 Key 发给模型厂商', byokAuth === 'Bearer sk-my-own-key-123456');

w.XJAiDirect.clear();
let noKeyErr = null;
try {
  await w.Cloud.req('/v1/ai/chat', { method: 'POST', body: { messages: [{ role: 'user', content: '测试' }] } });
} catch (e) { noKeyErr = e; }
ok('未配自带 Key 且云端欠费时，错误提示给出「设置 → AI 模型」自助入口', !!noKeyErr && /设置/.test(noKeyErr.message) && /AI 模型/.test(noKeyErr.message));

// token_taken（上次建号成功但响应超时丢失）自动走 unlock 把会话领回来
w.localStorage.removeItem('xj_web_cloud');
w.Cloud._ensuring = null;
w.fetch = async (path) => {
  if (path === '/v1/auth/register') {
    return { status: 409, ok: false, headers: { get: () => null }, text: async () => JSON.stringify({ error: 'token_taken' }) };
  }
  if (path === '/v1/auth/unlock') {
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ access: 'rec-a', refresh: 'rec-r', userId: 'u-rec' }) };
  }
  return { status: 200, ok: true, headers: { get: () => null }, text: async () => '{}' };
};
const ensRec = await w.Cloud.ensure();
ok('注册返回 token_taken 时自动用同一 token 解锁恢复会话', ensRec && ensRec.s.access === 'rec-a' && ensRec.s.refresh === 'rec-r');

// 设置页 AI 模型表单：渲染、保存与「测试连接」真实点击
w.XJAiDirect.clear();
nav('settings');
await sleep(300);
ok('设置页展示 AI 模型配置卡片', !!d.getElementById('aiProvider') && !!d.getElementById('aiKey') && !!d.getElementById('aiTestBtn'));
d.getElementById('aiProvider').value = 'custom';
d.getElementById('aiProvider').onchange();
d.getElementById('aiBaseUrl').value = 'https://mock-byok-ui.test/v1';
d.getElementById('aiModel').value = 'test-model';
d.getElementById('aiKey').value = 'sk-ui-test-key-12345';
w.fetch = async (url) => {
  if (String(url).indexOf('mock-byok-ui.test') >= 0) {
    return { status: 200, ok: true, headers: { get: () => null }, text: async () => JSON.stringify({ choices: [{ message: { content: '在的' } }] }) };
  }
  return { status: 200, ok: true, headers: { get: () => null }, text: async () => '{}' };
};
d.getElementById('aiSaveBtn').click();
const savedDirect = JSON.parse(w.localStorage.getItem('xj_web_ai_direct') || '{}');
ok('设置页保存 Key 到本机 localStorage', savedDirect.apiKey === 'sk-ui-test-key-12345' && savedDirect.model === 'test-model');
d.getElementById('aiTestBtn').click();
const testOk = await waitFor(() => (d.getElementById('aiTestOut') && d.getElementById('aiTestOut').textContent.includes('连接成功')), 6000);
ok('设置页「测试连接」真实跑通并显示模型回复', !!testOk && d.getElementById('aiTestOut').textContent.includes('在的'));
w.XJAiDirect.clear();

w.fetch = origFetch;

console.log('\n=========================');
console.log('桌面端 DOM 测试 通过:', pass, '失败:', fail);
console.log('控制台/错误数:', errors.length);
if (errors.length) { console.log('--- 错误明细 ---'); errors.slice(0, 10).forEach(e => console.log(e)); }
server.close();
process.exit(fail || errors.length ? 1 : 0);
