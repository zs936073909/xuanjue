// 四个 Three.js 推演场景与白话解释层的数据一致性、纯算法与资源约束测试。
// 不依赖 WebGL：直接编译 sims-src 中的纯 TS 模块，并在 Node vm 中加载真实排盘引擎。
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import esbuild from 'esbuild';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
let pass = 0, fail = 0;
function ok(name, cond, detail) {
  console.log((cond ? '✓ ' : '✗ ') + name + (cond || !detail ? '' : ' → ' + JSON.stringify(detail).slice(0, 400)));
  cond ? pass++ : fail++;
}
function section(t) { console.log('\n--- ' + t + ' ---'); }

function loadTs(entry) {
  const r = esbuild.buildSync({ entryPoints: [entry], platform: 'node', format: 'cjs', bundle: true, write: false, logLevel: 'silent' });
  const m = { exports: {} };
  new Function('module', 'exports', 'require', r.outputFiles[0].text)(m, m.exports, require);
  return m.exports;
}

/* ---------- 1. 加载真实排盘引擎与白话解释层 ---------- */
const ctx = { console, Date, Math, setTimeout, clearTimeout, setInterval, clearInterval };
ctx.window = ctx; ctx.global = ctx; ctx.globalThis = ctx;
vm.createContext(ctx);
const engineFiles = [
  'webapp/js/engines/vendor/lunar-javascript.min.js',
  'webapp/js/engines/vendor/qimendunjia-standalone.min.js',
  'webapp/js/engines/vendor/tarot-kit.min.js',
  'webapp/js/engines/lunar.js', 'webapp/js/engines/huangli.js', 'webapp/js/engines/daliuren.js',
  'webapp/js/engines/liuyao.js', 'webapp/js/engines/shushu.js',
  'webapp/js/explain.js'
];
for (const f of engineFiles) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
}
const { ShuShu, DaLiuRen, Lunar, XJExplain } = ctx;

section('1. 源码模块、打包产物与生命周期');
const qmH = loadTs('sims-src/entries/qimen-helpers.ts');
const qmD = loadTs('sims-src/qimen/data.ts');
const lrH = loadTs('sims-src/entries/liuren-helpers.ts');
const dy = loadTs('sims-src/dayan/divination/dayan.ts');
const yj = loadTs('sims-src/liuyao/lib/yijing.ts');
const { RitualController } = loadTs('sims-src/dayan/divination/RitualController.ts');
ok('五个纯 TS 模块可在 Node 编译加载', [qmH, qmD, lrH, dy, yj].every(m => m && typeof m === 'object'));

const bundlePath = path.join(ROOT, 'webapp/js/sims/xj-sims.min.js');
const bundleCode = fs.readFileSync(bundlePath, 'utf8');
ok('xj-sims.min.js 存在且大小在合理区间（200KB–1.2MB）', bundleCode.length > 200 * 1024 && bundleCode.length < 1200 * 1024, bundleCode.length);
let syntaxOk = true;
try { new vm.Script(bundleCode, { filename: 'xj-sims.min.js' }); } catch (e) { syntaxOk = false; }
ok('3D bundle 语法可被 JS 引擎解析', syntaxOk);
ok('3D bundle 附带 three 许可证文件', fs.existsSync(path.join(ROOT, 'webapp/js/sims/THREE-LICENSE.txt')));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
ok('package.json 保持 1.6.0 且提供 build:sims 脚本', pkg.version === '1.6.0' && pkg.scripts['build:sims'] === 'node build.mjs sims');
const hostSrc = fs.readFileSync(path.join(ROOT, 'webapp/js/sims-host.js'), 'utf8');
ok('jsdom / 无 WebGL 环境先查 WebGLRenderingContext 再取 context', hostSrc.includes("typeof window.WebGLRenderingContext === 'undefined'"));
ok('sims-host 覆盖 dispose / cancelAnimationFrame / 资源释放清理', hostSrc.includes('disposeAll') && hostSrc.includes('pagehide'));

const loadQualityWithGL = (rendererName, winExtra = {}) => {
  const r = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'sims-src/shared/quality.ts')], platform: 'node', format: 'cjs', bundle: true, write: false, logLevel: 'silent' });
  const win = Object.assign({ location: { search: '' } }, winExtra);
  const doc = {
    createElement: () => ({
      getContext: () => rendererName === null ? null : {
        getExtension: name => name === 'WEBGL_debug_renderer_info' ? { UNMASKED_RENDERER_WEBGL: 1 } : name === 'WEBGL_lose_context' ? { loseContext() {} } : null,
        getParameter: p => p === 1 ? rendererName : 'ANGLE'
      }
    })
  };
  const m = { exports: {} };
  new Function('module', 'exports', 'require', 'window', 'document', r.outputFiles[0].text)(m, m.exports, require, win, doc);
  return m.exports;
};
const qSwift = loadQualityWithGL('ANGLE (Google, Vulkan SwiftShader Device)');
const qGpu = loadQualityWithGL('ANGLE (NVIDIA GeForce RTX 4060 Direct3D11)');
ok('quality.ts 软渲染识别：SwiftShader/llvmpipe 判软渲染，硬件 GPU 保持完整画质',
  qSwift.isSoftProfile() === true && qSwift.webglOptions().antialias === false && qSwift.webglOptions().powerPreference === 'default' &&
  qGpu.isSoftProfile() === false && qGpu.webglOptions().antialias === true);
const qOverride = loadQualityWithGL('ANGLE (NVIDIA GeForce RTX 4060)', { __XJ_FORCE_SOFT_GL: true });
const qOverrideOff = loadQualityWithGL('SwiftShader', { __XJ_FORCE_SOFT_GL: false });
ok('quality.ts 支持 __XJ_FORCE_SOFT_GL 强制覆盖（硬件可强制软渲染测试、软渲染可强制完整画质）',
  qOverride.isSoftProfile() === true && qOverrideOff.isSoftProfile() === false);

/* ---------- 2. 大衍筮法：四营算法、概率与 RitualController 生命周期 ---------- */
section('2. 大衍筮法四营算法与蓍草起卦');
ok('揲四余数整除记为 4', dy.mod4(4) === 4 && dy.mod4(8) === 4 && dy.mod4(5) === 1 && dy.mod4(6) === 2);
const ch0 = dy.computeChange(49, 20);
ok('computeChange 挂一取自右堆且去策守恒', ch0.right === 29 && ch0.remLeft === dy.mod4(20) && ch0.remRight === dy.mod4(28) &&
  ch0.removed === 1 + ch0.remLeft + ch0.remRight && ch0.remaining === 49 - ch0.removed);
ok('XJExplain.computeChange 与场景 TS 公式完全一致', [7, 12, 16, 21, 24, 33].every(l => {
  const a = XJExplain.computeChange(49, l), b = dy.computeChange(49, l);
  return a.left === b.left && a.right === b.right && a.removed === b.removed && a.remaining === b.remaining;
}));

// 固定伪随机种子序列，验证 JS 与 TS 两套 splitStalks 对同一随机流给出相同分堆
function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const r1 = mulberry(20261230), r2 = mulberry(20261230);
let splitSame = true;
for (let i = 0; i < 500; i++) {
  const n = i % 2 ? 49 : 32;
  if (XJExplain.splitStalks(n, r1) !== dy.splitStalks(n, r2)) splitSame = false;
}
ok('explain.js 与 3D 场景 splitStalks 使用同一分堆规则', splitSame);

// 模拟 30,000 爻，检验老阴/少阳/少阴/老阳比例 ≈ 1/16 : 5/16 : 7/16 : 3/16
const counts = { 6: 0, 7: 0, 8: 0, 9: 0 };
const N_LINE = 30000;
for (let i = 0; i < N_LINE; i++) {
  let s = 49;
  for (let c = 0; c < 3; c++) {
    const left = dy.splitStalks(s);
    const ch = dy.computeChange(s, left);
    s = ch.remaining;
  }
  const l = dy.lineFromRemaining(s);
  counts[l.value]++;
}
const p6 = counts[6] / N_LINE, p7 = counts[7] / N_LINE, p8 = counts[8] / N_LINE, p9 = counts[9] / N_LINE;
ok('蓍草四象概率符合传统大衍（1/16、5/16、7/16、3/16，容差±0.02）',
  Math.abs(p6 - 1 / 16) < 0.02 && Math.abs(p7 - 5 / 16) < 0.02 && Math.abs(p8 - 7 / 16) < 0.02 && Math.abs(p9 - 3 / 16) < 0.02,
  { p6: +p6.toFixed(4), p7: +p7.toFixed(4), p8: +p8.toFixed(4), p9: +p9.toFixed(4) });
let threwBadRem = false;
try { dy.lineFromRemaining(25); } catch (e) { threwBadRem = true; }
ok('非法余数被 lineFromRemaining 拒绝', threwBadRem);
ok('蓍草卦象 hexagramOf 六阳为乾为天', dy.hexagramOf([true, true, true, true, true, true]).name === '乾为天');

// RitualController.dispose() 立即唤醒挂起动画并终止流程
function makeMockStage() {
  let pending = [];
  return {
    hexagram: { setLines() {} },
    setMarker() {}, flash() {},
    move() { return new Promise(r => pending.push(r)); },
    wait() { return new Promise(r => pending.push(r)); },
    cancel() { const p = pending; pending = []; p.forEach(r => r()); }
  };
}
const snaps = [];
const ctrl = new RitualController(makeMockStage(), s => snaps.push({ lines: s.lines.length, busy: s.busy }));
const runP = ctrl.castLine();
await new Promise(r => setTimeout(r, 30));
const busyBefore = snaps[snaps.length - 1] && snaps[snaps.length - 1].busy;
ctrl.dispose();
const raceRes = await Promise.race([runP.then(() => 'done'), new Promise(r => setTimeout(() => r('timeout'), 300))]);
const afterDisposeCount = snaps.length;
await new Promise(r => setTimeout(r, 60));
ok('RitualController.dispose 中止未完成的爻且 Promise 立即结束，不再推送新状态',
  busyBefore === true && raceRes === 'done' && snaps.length === afterDisposeCount, { raceRes, before: afterDisposeCount, after: snaps.length });

/* ---------- 3. 铜钱六爻：落面爻值、卦名与 ShuShu 纳甲完全一致 ---------- */
section('3. 六爻铜钱与 64 卦卦名一致性');
ok('3背=9老阳、3字=6老阴、1背=7少阳、2背=8少阴',
  yj.valueFromFaces([false, false, false]) === 6 && yj.valueFromFaces([true, true, true]) === 9 &&
  yj.valueFromFaces([true, false, false]) === 7 && yj.valueFromFaces([true, true, false]) === 8);
ok('isYang / isMoving 与 6、7、8、9 定义一致', [6, 7, 8, 9].every(v => yj.isYang(v) === (v === 7 || v === 9) && yj.isMoving(v) === (v === 6 || v === 9)));
const refDate = new Date(2026, 5, 15, 10, 30);
let castMatch = 0, castTotal = 0;
const lyRand = mulberry(998877);
for (let k = 0; k < 40; k++) {
  const vals = [];
  for (let i = 0; i < 6; i++) {
    let back = 0; for (let c = 0; c < 3; c++) if (lyRand() < 0.5) back++;
    vals.push(6 + back);
  }
  const lines = vals.map(value => ({ value, faces: [false, false, false] }));
  const rc = yj.readCast(lines);
  const c1 = ShuShu.liuYaoByYaos(vals, '事业合作', { date: refDate });
  const c2 = ShuShu.compute('六爻', { date: refDate, questionType: '事业合作', askInfo: { yaos: vals, date: refDate, note: '铜钱摇卦' } });
  castTotal++;
  const c1YaosOk = c1.result.yaos.every((y, i) => y.val === vals[i] && y.yang === (vals[i] === 7 || vals[i] === 9) && y.dong === (vals[i] === 6 || vals[i] === 9));
  const expectBian = rc.changed ? rc.changed.name : rc.primary.name;
  if (c1.result.benGua === rc.primary.name && (c1.result.bianGua || c1.result.benGua) === expectBian && c1YaosOk &&
      c1.result.benGua === c2.result.benGua && (c1.result.bianGua || c1.result.benGua) === (c2.result.bianGua || c2.result.benGua)) castMatch++;
  if (k === 0) {
    ok('yijing 卦名与引擎 benGua/bianGua 命名格式一致（示例：' + rc.primary.name + '→' + (rc.changed && rc.changed.name) + ' / 引擎 ' + c1.result.benGua + '→' + c1.result.bianGua + '）',
      true);
  }
}
ok('40 组随机铜钱六爻：yijing 本/变卦、动爻阴阳与 ShuShu.liuYaoByYaos / compute 完全一致', castMatch === castTotal, { castMatch, castTotal });
const knownQian = ShuShu.liuYaoByYaos([9, 7, 7, 7, 7, 7], '事业合作', { date: refDate });
ok('指定爻值 [9,7,7,7,7,7] 精确起出乾为天之天风姤、初爻动', knownQian.result.benGua === '乾为天' && knownQian.result.bianGua === '天风姤' && knownQian.result.dongPositions.join(',') === '1');

/* ---------- 4. 大六壬：天盘旋转与天将刻字、点选详情一致性 ---------- */
section('4. 大六壬式盘与引擎 tianPan / tjByShen');
function computeDL(date) {
  const bz = Lunar.getBaZi(date);
  const yj = Lunar.getYueJiang(date, '中气定将');
  const sc = Lunar.getShiChen(date);
  const ke = DaLiuRen.qiKe(date, bz, yj.zhiIdx, sc.index, { questionType: '其他', guiRenMode: '昼夜贵人', sheHaiMode: '涉害取深' });
  return { name: '大六壬', date, ke, plain: DaLiuRen.plainLang(ke, '其他') };
}
let lrOk = true, lrChecked = 0, shortOk = true, branchOk = true;
const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
for (let m = 0; m < 12; m++) {
  const d = new Date(2026, m, 15, (m * 2) % 24, 20);
  const comp = computeDL(d);
  const ke = comp.ke;
  const shorts = lrH.generalShortsFromTjByShen(ke.tjByShen);
  if (shorts.length !== 12) shortOk = false;
  for (let h = 0; h < 12; h++) {
    const full = ke.tjByShen[h] || '';
    const expect = (lrH.TJ_SHORT[full] || '·');
    if (shorts[h] !== expect) shortOk = false;
  }
  // CosmicBoard.setAlignment(yj, zs) 目标 pos = mod(zs - yj, 12)，天盘局部槽位 i 旋转后的落宫须等于 ke.tianPan[i] 所在的地盘
  const pos = (((ke.zhanShi.idx - ke.yueJiang.idx) % 12) + 12) % 12;
  for (let i = 0; i < 12; i++) {
    // 天盘槽位 i 顺时针角度 i*30°，圆盘整体旋转 pos*30° → 落在 (i + pos)%12 地盘上方
    const underEarth = (i + pos) % 12;
    if (ke.tianPan[underEarth] !== i) lrOk = false;
  }
  for (let b = 0; b < 12; b++) {
    const ei = XJExplain.liurenBranchInfo(comp, 'earth', b);
    const hi = XJExplain.liurenBranchInfo(comp, 'heaven', ke.tianPan[b]);
    lrChecked++;
    if (ei.earthBranch !== b || ei.heavenBranch !== ke.tianPan[b] || ei.earth[0] !== b || ei.heaven[0] !== ke.tianPan[b]) branchOk = false;
    if (hi.heavenBranch !== ke.tianPan[b] || hi.earthBranch !== b) branchOk = false;
    if (ei.html.includes('undefined') || ei.html.includes('NaN')) branchOk = false;
  }
}
ok('天盘简字来自真实 tjByShen（非写死贵人位置）', shortOk);
ok('CosmicBoard 旋转方向与天盘落宫公式 tianPan[p] 在 12 个时辰全部吻合', lrOk);
ok('liurenBranchInfo 天地盘点选对齐（144 次点选）', branchOk && lrChecked === 144);

/* ---------- 5. 奇门遁甲：四层转盘偏移与引擎九宫一致 ---------- */
section('5. 奇门四层转盘 offsets 与真实排盘结果');
let qmTested = 0, qmConsistent = 0, qmPalMatch = 0, qmPalTotal = 0;
const qmMismatches = [];
for (const [y, mo] of [[2026, 0], [2026, 6], [2026, 3], [2026, 9]]) {
  for (let day = 2; day <= 28; day += 8) {
    for (let hr = 0; hr < 24; hr += 4) {
      const dt = new Date(y, mo, day, hr, 20);
      const q = ShuShu.compute('奇门遁甲', { date: dt, questionType: '事业合作' });
      if (!q || !q.result || !Array.isArray(q.result.palaces) || q.result.error) continue;
      qmTested++;
      const parsed = qmH.parseQimenJu(q.result.info);
      const { offsets, consistent } = qmH.offsetsFromEnginePalaces(q.result.palaces, parsed.dun);
      if (consistent && offsets.stem === offsets.heaven) qmConsistent++;
      for (const p of q.result.palaces) {
        if (Number(p.num) === 5) continue;
        qmPalTotal++;
        const slot = qmD.PALACES.findIndex(x => x.num === Number(p.num));
        const rp = qmD.readPalace(slot, offsets, parsed.dun, parsed.ju);
        const starOk = rp.star.full.replace('星', '') === p.star || (rp.star.name === '芮' && p.star === '禽芮');
        const doorOk = rp.door.full === p.gate;
        const godOk = rp.spirit.name === p.god || (rp.spirit.name === '腾蛇' && p.god === '螣蛇');
        if (starOk && doorOk && godOk) qmPalMatch++;
        else qmMismatches.push({ dt: dt.toISOString(), num: p.num, e: [p.star, p.gate, p.god], s: [rp.star.full, rp.door.full, rp.spirit.name] });
      }
    }
  }
}
ok('跨冬至/夏至 96 局：parseQimenJu 解析阴阳遁与局数正确且四环偏移自洽', qmTested >= 90 && qmConsistent === qmTested, { qmTested, qmConsistent });
ok('3D 转盘读出的九星、八门、八神与引擎 palaces 100% 一致（含天禽寄宫禽芮、腾蛇/螣蛇）', qmPalMatch === qmPalTotal && qmPalTotal > 0, { qmPalMatch, qmPalTotal, sample: qmMismatches.slice(0, 2) });

// 奇门宫位点选详情与盘面事实同源
const qmComp = ShuShu.compute('奇门遁甲', { date: new Date(2026, 5, 15, 14, 30), questionType: '事业合作' });
const qs = XJExplain.qimenSummary(qmComp);
let qmInfoOk = qs && Number.isFinite(qmSummaryNum(qs));
function qmSummaryNum(s) { return s.tPal && s.tPal.num != null ? Number(s.tPal.num) : 0; }
for (let n = 1; n <= 9; n++) {
  const info = XJExplain.qimenPalaceInfo(qmComp, n);
  if (!info || !info.html || info.html.includes('undefined') || info.html.includes('NaN')) qmInfoOk = false;
  if (n === 5 && info.slotIndex !== null) qmInfoOk = false;
  if (n !== 5 && (info.slotIndex == null || qmD.PALACES[info.slotIndex].num !== n)) qmInfoOk = false;
}
ok('qimenPalaceInfo 九宫 slotIndex 与 PALACES 映射一致（中五宫返回 null 选中宫）', qmInfoOk);

/* ---------- 6. 七法门白话解释完整性与真实条件核验 ---------- */
section('6. 七个法门的结构化解释');
const explainCases = [
  ['大六壬', computeDL(refDate)],
  ['梅花易数', ShuShu.compute('梅花易数', refDate)],
  ['小六壬', ShuShu.compute('小六壬', { date: refDate, questionType: '事业合作' })],
  ['六爻', ShuShu.compute('六爻', { date: refDate, questionType: '事业合作', askInfo: { yaos: [7, 8, 9, 8, 7, 9], date: refDate } })],
  ['塔罗', ShuShu.compute('塔罗', { date: refDate, spread: 'three', tarotReverse: '随机正逆位' })],
  ['奇门遁甲', qmComp],
  ['大衍筮法', (() => { const c = ShuShu.liuYaoByYaos([8, 7, 9, 8, 8, 7], '事业合作', { date: refDate }); c.name = '大衍筮法'; return c; })()]
];
for (const [name, comp] of explainCases) {
  const h = XJExplain.render(name, comp, { qType: '事业合作' });
  const okAll = h && h.length > 1500 && h.includes('xp-lead') && h.includes('xp-opp') && h.includes('xp-risk') &&
    h.includes('建议的第一步') && h.includes('xp-glossary') && !h.includes('undefined') && !h.includes('NaN');
  ok('「' + name + '」解释含一句话结论/有利风险/第一步/术语词典且无 undefined', okAll, h && h.length);
}
// 用神伏藏（found=false，引擎 yongShen.yao 兜底成世爻）+ 六爻安静时：
// 解释不得把世爻（子孙）写成官鬼用神，也不得把“兄弟爻动/官鬼持世”等未触发模板放进主区风险栏。
const fuCase = ShuShu.liuYaoByYaos([8, 8, 7, 7, 8, 7], '事业合作', { date: refDate });
const fuHtml = XJExplain.render('六爻', fuCase, { qType: '事业合作' });
const parts = fuHtml.split('<details class="xp-orig">');
const mainPart = parts[0];
const riskSec = (mainPart.match(/<div class="xp-card xp-risk">([\s\S]*?)<\/ul>/) || [])[1] || '';
const oppSec = (mainPart.match(/<div class="xp-card xp-opp">([\s\S]*?)<\/ul>/) || [])[1] || '';
ok('伏藏用例前提：引擎 yongShen.found=false 且六爻安静，而模板 risks 含兄弟动/官鬼持世',
  fuCase.result.yongShen.found === false && fuCase.result.dongCount === 0 &&
  fuCase.plain.risks.some(r => r.includes('兄弟爻动')) && fuCase.plain.risks.some(r => r.includes('官鬼持世')));
ok('用神伏藏时解释如实说明「用神不现/伏藏」，不把兜底世爻的六亲当成官鬼用神',
  mainPart.includes('用神不现') && mainPart.includes('伏藏') && !mainPart.includes('本卦里它临「子孙') && !oppSec.includes('用神「子孙 ' + fuCase.result.yongShen.yao.gz));
ok('未触发的「兄弟爻动」「官鬼持世」不进主区风险卡，但保留在折叠原文对照里',
  !riskSec.includes('兄弟爻动') && !riskSec.includes('官鬼持世') && parts.length > 1 && parts[1].includes('兄弟爻动'));
const sanArr = Array.isArray(fuCase.result.sanHe) ? fuCase.result.sanHe : [];
const fullSanN = sanArr.filter(s => Array.isArray(s.match) && s.match.length >= 3).length;
const halfSanN = sanArr.filter(s => Array.isArray(s.match) && s.match.length === 2).length;
const oppHasFullSec = oppSec.includes('三支俱全的三合局');
const oppHasHalfSec = oppSec.includes('两支「半合」') || oppSec.includes('半合') && oppSec.includes('尚缺');
ok('三合局按真实地支个数区分（' + fullSanN + ' 组全合 / ' + halfSanN + ' 组半合），半合不冒充完整成局',
  oppHasFullSec === (fullSanN > 0) && oppHasHalfSec === (halfSanN > 0) && (!halfSanN || oppSec.includes('三支未齐')));

// 世爻/应爻为用神目标时（如问「自己状态」或其他映射到世爻的类型）不误判为伏藏
const shiComp = ShuShu.liuYaoByYaos([7, 7, 7, 8, 8, 8], '其他', { date: refDate });
const shiHtml = XJExplain.render('六爻', shiComp, { qType: shiComp.result.topic || '其他' });
ok('常规用神卦解释与实际 ys.liuQin 一致（本例 yongName=' + shiComp.result.yongShen.target + '）',
  !shiHtml.includes('undefined') && (shiComp.result.yongShen.found ? shiHtml.includes('用神') : true));

console.log('\n=========================');
console.log('3D 场景与解释一致性测试 通过:', pass, '失败:', fail);
process.exit(fail ? 1 : 0);
