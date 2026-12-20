// test_engines_sync.mjs — 工程守卫：引擎同源 / 版本号一致 / 备份导入不可注入
//
// 这三件事过去都靠「记得别忘」维持，出错时没有任何信号：
//   1. js/ 与 webapp/js/engines/ 是同一批引擎的两份物理拷贝，改一边忘另一边 → 线上（webapp）跑旧算法；
//   2. 版本号散落在 package.json / app.js / service-worker.js / 备份文件里，已经漂成 4 个值；
//   3. 备份导入是外部输入，important 数组曾整包落盘且渲染端未转义 → 存储型 XSS。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log('  ✓ ' + msg); return true; }
  failed++;
  console.log('  ✗ ' + msg);
  return false;
}

// ---------- 1. 引擎同源 ----------
console.log('[1] js/ 与 webapp/js/engines/ 引擎一致');
const ENGINES = ['lunar.js', 'huangli.js', 'daliuren.js', 'liuyao.js', 'shushu.js', 'hehun.js',
  'classics.js', 'ziwei-patterns.js', 'ziwei-solar.js', 'iztro.min.js'];
const VENDOR = ['lunar-javascript.min.js', 'qimendunjia-standalone.min.js', 'tarot-kit.min.js'];
function same(a, b) {
  if (!fs.existsSync(a)) return 'missing:' + a;
  if (!fs.existsSync(b)) return 'missing:' + b;
  return fs.readFileSync(a).equals(fs.readFileSync(b)) ? true : 'diff';
}
for (const f of ENGINES) {
  const r = same(path.join(ROOT, 'js', f), path.join(ROOT, 'webapp/js/engines', f));
  ok(r === true, 'js/' + f + (r === true ? '' : ' → ' + r + '（跑 node build.mjs webapp 同步）'));
}
for (const f of VENDOR) {
  const r = same(path.join(ROOT, 'js/vendor', f), path.join(ROOT, 'webapp/js/engines/vendor', f));
  ok(r === true, 'js/vendor/' + f + (r === true ? '' : ' → ' + r));
}
{
  const r = same(path.join(ROOT, 'js/decision.js'), path.join(ROOT, 'webapp/js/decision.js'));
  ok(r === true, 'js/decision.js' + (r === true ? '' : ' → ' + r));
}

// ---------- 2. 版本号一致 ----------
console.log('[2] 版本号单一来源');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
const storeJs = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');

// app.js 里「关于」页显示的版本号必须等于 package.json
const shown = [...appJs.matchAll(/V(\d+\.\d+\.\d+)/g)].map(m => m[1]);
const unique = [...new Set(shown)];
ok(unique.length === 1 && unique[0] === pkg.version,
  'app.js 显示版本 ' + JSON.stringify(unique) + ' == package.json ' + pkg.version);
{
  // 允许带构建后缀（如 v1.5.4-20261206）：缓存名必须与历史发布不重名，
  // 否则用户会命中旧缓存。语义化版本部分仍必须与 package.json 一致。
  const m = sw.match(/CACHE_VERSION\s*=\s*'v?([\d.]+)(?:-[\w.]+)?'/);
  ok(!!m && m[1] === pkg.version, 'service-worker CACHE_VERSION ' + (m ? m[1] : '?') + ' == ' + pkg.version);
}
{
  const m = storeJs.match(/version:\s*'([\d.]+)'/);
  // 备份里的 version 是「备份格式版本」，与 App 版本各自演进（改格式才动它），这里只要求它是合法语义化版本
  ok(!!m && /^\d+\.\d+\.\d+$/.test(m[1]), '备份格式版本为合法语义化版本：' + (m ? m[1] : '?'));
}

// ---------- 3. 备份导入不可注入 ----------
console.log('[3] 备份导入字段收敛（防存储型 XSS）');
{
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://x.test/' });
  global.window = dom.window;
  global.localStorage = dom.window.localStorage;
  global.document = dom.window.document;
  const storeSrc = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
  // store.js 是 IIFE，参数为 global；用 Function 注入 window 作为 global
  new Function('window', 'localStorage', storeSrc)(dom.window, dom.window.localStorage);
  const S = dom.window.Store;
  const payload = {
    app: '玄决',
    cases: [],
    important: [
      { id: 'x1', name: 'a', date: '<img src=x onerror=alert(1)>' },
      { id: 'x2', name: 'b', date: '2026-01-02', note: '<script>alert(2)</script>' },
      { id: '__proto__', name: 'c', date: '2026-01-03' }
    ],
    profile: { nick: '<b>x</b>', birth: '1990-01-01T08:00', gender: '男', place: '成都', nianming: '' }
  };
  S.importBackup(payload);
  const list = S.listImportant();
  ok(list.length === 1, '非法日期与 __proto__ 条目被丢弃（剩 ' + list.length + ' 条）');
  ok(list[0] && list[0].date === '2026-01-02', '保留的条目日期为 YYYY-MM-DD：' + (list[0] && list[0].date));
  ok(list[0] && list[0].note === '<script>alert(2)</script>', '备注按纯文本保留（渲染端负责转义）');
  ok(!Object.prototype.hasOwnProperty.call(list, '__proto__'), '未污染数组原型');
  // 渲染端必须转义：date / id 出现在 innerHTML 模板里时需经 esc/escAttr
  ok(/data-id="\$\{escAttr\(it\.id\)\}"/.test(appJs), 'pageImportant 的 data-id 已转义');
  ok(/class="ii-m">\$\{esc\(it\.date\)\}/.test(appJs), 'pageImportant 的日期已转义');
}

// ---------- 4. 清空全部数据真的清空 ----------
console.log('[4] clearEverything 覆盖全部用户数据');
{
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://x.test/' });
  global.window = dom.window;
  global.localStorage = dom.window.localStorage;
  global.document = dom.window.document;
  const storeSrc = fs.readFileSync(path.join(ROOT, 'js/store.js'), 'utf8');
  new Function('window', 'localStorage', storeSrc)(dom.window, dom.window.localStorage);
  const S = dom.window.Store;
  S.saveChat('t1', [{ role: 'user', content: '我的私密提问', ts: Date.now() }]);
  S.saveImportant({ id: 'i1', name: 'n', date: '2026-01-02' });
  S.saveCase({ id: 'c1', createdAt: Date.now() });
  S.clearEverything();
  ok(S.getChat('t1').length === 0, 'AI 对话历史已清除');
  ok(S.listImportant().length === 0, '重要日期已清除');
  ok(S.listCases().length === 0, '案例已清除');
}

console.log(failed ? '\n✗ 失败 ' + failed + ' 项' : '\n✓ 全部通过');
process.exit(failed ? 1 : 0);
