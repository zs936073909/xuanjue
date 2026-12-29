// test_webapp_dom.mjs — 桌面端（webapp/）jsdom 端到端回归
// 覆盖：重要日期（新增 / 农历越界阻断 / 首页提醒条）、复盘搜索与筛选、案例复制摘要、设置页。
// 用本地静态服务器提供真实相对路径，避免 file:// 下 localStorage 不可用。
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
let pass = 0, fail = 0;
function ok(name, cond) { console.log((cond ? '✓ ' : '✗ ') + name); cond ? pass++ : fail++; }
const nav = route => { d.querySelector('.nav-item[data-route="' + route + '"]').click(); };
const modalYes = () => d.querySelector('#modalRoot [data-act=yes]').click();
function firePointer(type, target, x, y, pointerId = 7) {
  const ev = new w.Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(ev, {
    pointerId: { value: pointerId }, clientX: { value: x }, clientY: { value: y }, button: { value: 0 }
  });
  target.dispatchEvent(ev);
  return ev;
}

await sleep(1500);
ok('页面加载无报错', errors.length === 0);
ok('首页渲染', !!d.querySelector('#view .reading-inner'));
ok('侧栏含重要日期入口', !!d.querySelector('.nav-item[data-route="important"]'));
ok('默认使用暖纸配色并移除黑绿主题', d.documentElement.dataset.theme === 'light' &&
  appCSS.includes('--paper:#f2eee6') && appCSS.includes('--ink:#18232f') &&
  appCSS.includes('--clay:#a64832') && !appCSS.includes('#080a09') && !appCSS.includes('.compass-mount'));
ok('首页显示实时大六壬盘与时间控件', !!d.querySelector('.lr-home-plate svg.shipan') &&
  !!d.getElementById('rtInput') && !!d.getElementById('lrNowBtn'));
ok('六壬盘具有立体盘面、悬浮天盘与刻度细节', !!d.querySelector('.lr-home-plate .shipan-stage') &&
  !!d.querySelector('.lr-home-plate .sp-heaven-face') && d.querySelectorAll('.lr-home-plate .sp-tick').length === 96 &&
  appCSS.includes('perspective(1200px)') && appCSS.includes('transform-style:preserve-3d'));
ok('盘面父层不拦截上半盘点击', /\.shipan-wrap\{[^}]*pointer-events:none/.test(appCSS) &&
  appCSS.includes('.shipan-stage,.sp-console,.sp-legend,.lr-lesson-strip{pointer-events:auto}'));
ok('盘体具有底座、盘沿、天盘与轴心多层厚度', !!d.querySelector('.lr-home-plate .sp-base-depth') &&
  !!d.querySelector('.lr-home-plate .sp-rim-edge') && !!d.querySelector('.lr-home-plate .sp-bevel-hi') &&
  !!d.querySelector('.lr-home-plate .sp-heaven-side') && !!d.querySelector('.lr-home-plate .sp-heaven-glint') &&
  !!d.querySelector('.lr-home-plate .sp-hub-depth') && !!d.querySelector('.lr-home-plate .sp-hub-inner') &&
  appCSS.includes('translate3d(0,16px,-14px)'));
const homePlate = d.querySelector('.lr-home-plate .shipan-wrap');
const homeStage = homePlate.querySelector('.shipan-stage');
ok('六壬盘支持键盘与触控操作', homeStage.tabIndex === 0 && homeStage.getAttribute('role') === 'button' &&
  !!homePlate.querySelector('[data-sp-view]') && !!homePlate.querySelector('[data-sp-reset]'));
firePointer('pointerdown', homeStage, 100, 100);
firePointer('pointermove', homeStage, 150, 70);
firePointer('pointerup', homeStage, 150, 70);
ok('拖动鼠标可旋转盘面视角', parseFloat(homePlate.style.getPropertyValue('--plate-tilt-z')) > 0 &&
  parseFloat(homePlate.style.getPropertyValue('--plate-tilt-x')) > 9);
homePlate.querySelector('[data-sp-view]').click();
ok('可切换为平面视图', homePlate.classList.contains('sp-flat') &&
  homePlate.querySelector('[data-sp-view]').getAttribute('aria-pressed') === 'true');
homePlate.querySelector('[data-sp-reset]').click();
ok('可重置盘面视角', !homePlate.classList.contains('sp-flat') &&
  !homePlate.style.getPropertyValue('--plate-tilt-x') && !homePlate.style.getPropertyValue('--plate-tilt-z'));
firePointer('pointerdown', homeStage, 120, 120);
firePointer('pointerup', homeStage, 120, 120);
ok('点按盘面可切换查看状态', homePlate.dataset.spFocus === 'plate' &&
  homePlate.querySelector('[data-sp-focus-readout]').textContent === '天地盘');
homePlate.dataset.spFocus = 'all';
const upperHit = homePlate.querySelector('.sp-heaven-face');
firePointer('pointerdown', upperHit, 120, 40);
firePointer('pointerup', upperHit, 120, 40);
ok('盘面上半区域可点按', homePlate.dataset.spFocus === 'plate');
homePlate.dataset.spFocus = 'all';
const lowerHit = homePlate.querySelector('.sp-e.card');
firePointer('pointerdown', lowerHit, 120, 260);
firePointer('pointerup', lowerHit, 120, 260);
ok('盘面下半区域可点按', homePlate.dataset.spFocus === 'plate');

// 1) 六壬盘随时间变化，并把指定时间带入新案例与动画演示
const plateBefore = d.querySelector('.lr-home-plate svg.shipan').innerHTML;
const cast = new Date(); cast.setHours((cast.getHours() + 2) % 24); cast.setSeconds(0, 0);
const localCast = cast.getFullYear() + '-' + String(cast.getMonth() + 1).padStart(2, '0') + '-' +
  String(cast.getDate()).padStart(2, '0') + 'T' + String(cast.getHours()).padStart(2, '0') + ':' +
  String(cast.getMinutes()).padStart(2, '0');
const timeInput = d.getElementById('rtInput');
timeInput.value = localCast;
timeInput.dispatchEvent(new w.Event('change'));
await sleep(300);
ok('指定时间后六壬盘重排', d.getElementById('lrState').textContent.includes('指定时刻') &&
  d.querySelector('.lr-home-plate svg.shipan').innerHTML !== plateBefore);
d.getElementById('askInput').value = '六壬动画验收';
d.getElementById('askSend').click();
await sleep(500);
const newCase = JSON.parse(w.localStorage.getItem('xj_web_cases') || '[]').find(c => c.title === '六壬动画验收');
ok('新案例保存实际起课时间', !!newCase && newCase.castAt === cast.toISOString());
ok('大六壬起课后自动打开排盘演示', !!d.querySelector('#modalRoot.lr-open .lr-demo') && !!d.getElementById('btnLiuRenDemo'));
const stepTags = [...d.querySelectorAll('[data-lr-step]')].map(x => x.querySelector('span').textContent);
ok('演示包含完整六步', stepTags.join('→') === '定时→天地盘→天将→四课→三传→收盘');
if (d.getElementById('lrDemoPlay').textContent.includes('暂停')) d.getElementById('lrDemoPlay').click();
ok('第一步只显示基础盘层', d.querySelector('#modalRoot').dataset.step === '1' &&
  d.querySelectorAll('.sp-layer.is-visible').length === 1);
d.getElementById('lrDemoNext').click();
ok('第二步旋起天盘', d.querySelector('#modalRoot').dataset.step === '2' &&
  d.querySelector('#modalRoot svg.shipan').classList.contains('is-spun') &&
  d.querySelectorAll('.sp-layer.is-visible').length === 2);
d.querySelector('[data-lr-step="6"]').click();
ok('第六步显示全部图层与进度', d.querySelector('#modalRoot').dataset.step === '6' &&
  new Set([...d.querySelectorAll('.sp-layer.is-visible')].map(x => x.dataset.layer)).size === 6 &&
  d.getElementById('lrDemoProgress').style.getPropertyValue('--lr-progress') === '100%');
d.getElementById('lrDemoClose').click();
await sleep(2900);
ok('关闭演示后定时器不会重新打开', !d.querySelector('#modalRoot.lr-open'));
d.getElementById('btnLiuRenDemo').click();
await sleep(80);
const demoStage = d.querySelector('#modalRoot .shipan-stage');
firePointer('pointerdown', demoStage, 160, 160);
firePointer('pointerup', demoStage, 160, 160);
ok('全屏演示中可直接点按盘面推进步骤', d.querySelector('#modalRoot').dataset.step === '2');
d.getElementById('lrDemoClose').click();

// 减弱动效：直接展示最终盘态，不自动播放
const originalMatchMedia = w.matchMedia;
w.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
d.getElementById('btnLiuRenDemo').click();
await sleep(100);
ok('减弱动效直接停在最终步骤', d.querySelector('#modalRoot').dataset.step === '6' &&
  d.getElementById('lrDemoPlay').getAttribute('aria-pressed') === 'false' &&
  !d.querySelector('#modalRoot svg.shipan').classList.contains('sp-animate'));
d.getElementById('lrDemoClose').click();
w.matchMedia = originalMatchMedia;

// 2) 重要日期：新增 → 列表 → 首页提醒条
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

// 2) 农历越界阻断：2024 与 2025 都没有闰五月，必须拒绝保存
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

// 3) 首页提醒条
nav('home');
await sleep(250);
ok('首页出现重要日期提醒条', !!d.getElementById('impGo') && d.body.textContent.includes('测试生日'));

// 4) 复盘搜索与筛选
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

// 5) 案例页复制摘要
w.location.hash = '#/case/c1';
await sleep(400);
ok('案例页渲染', !!d.getElementById('btnCopyCase'));
ok('旧案例无 castAt 时兼容 createdAt', !!d.getElementById('btnLiuRenDemo') && !d.body.textContent.includes('Invalid Date'));
d.getElementById('btnCopyCase').click();
await sleep(200);
ok('复制摘要给出提示', d.getElementById('toast').textContent.includes('复制'));

// 6) 设置页与数据导出格式
nav('settings');
await sleep(250);
ok('设置页渲染', !!d.getElementById('btnWipe') && !!d.getElementById('btnImport'));

// 7) 云请求稳定性：503 自动重试一次；并发 ensure 只注册一次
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
w.fetch = origFetch;

console.log('\n=========================');
console.log('桌面端 DOM 测试 通过:', pass, '失败:', fail);
console.log('控制台/错误数:', errors.length);
if (errors.length) { console.log('--- 错误明细 ---'); errors.slice(0, 10).forEach(e => console.log(e)); }
server.close();
process.exit(fail || errors.length ? 1 : 0);
