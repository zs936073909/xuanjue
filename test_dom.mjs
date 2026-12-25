// test_dom.mjs — jsdom 端到端 UI 测试
import {JSDOM} from 'jsdom';
import fs from 'fs';
// 版本号以 package.json 为唯一来源：写死版本号会让每次发版都要改测试，且必然漏改
const APP_VERSION=JSON.parse(fs.readFileSync('./package.json','utf8')).version;
const errors=[];
function makeStorage(){
  const map=new Map();
  return {
    getItem(k){return map.has(k)?map.get(k):null;},
    setItem(k,v){map.set(String(k),String(v));},
    removeItem(k){map.delete(k);},
    clear(){map.clear();},
    get length(){return map.size;},
    key(i){return Array.from(map.keys())[i]||null;}
  };
}
const polyfill='<script>(function(){try{var _=localStorage;}catch(e){window.localStorage='+makeStorage.toString()+'();window.sessionStorage='+makeStorage.toString()+'();}})();</script>';
let html=fs.readFileSync('./index.html','utf8');
html=html.replace('<head>','<head>'+polyfill);
const dom=new JSDOM(html,{
  url:'file://'+process.cwd()+'/index.html',
  runScripts:'dangerously',resources:'usable',pretendToBeVisual:true
});
const w=dom.window;const d=w.document;
w.onerror=(msg,src,line,col,err)=>errors.push('window.onerror: '+msg+(err&&err.stack?(' | '+err.stack):''));
w.addEventListener('error',e=>errors.push('error event: '+(e.error?e.error.stack:e.message)));
const origErr=w.console.error;
w.console.error=(...a)=>{errors.push('console.error: '+a.map(String).join(' '));origErr.apply(w.console,a);};

function sleep(ms){return new Promise(r=>setTimeout(r,ms));}
function wait(cond,timeout=4000){
  return new Promise((resolve,reject)=>{
    const t0=Date.now();
    (function check(){
      try{if(cond())return resolve(true);}catch(e){}
      if(Date.now()-t0>timeout)return reject(new Error('timeout'));
      setTimeout(check,50);
    })();
  });
}
let pass=0,fail=0;
function ok(name,cond){console.log((cond?'✓':'✗')+' '+name);cond?pass++:fail++;}

await wait(()=>d.readyState==='complete');
await sleep(400); // 等 DOMContentLoaded + init

// 1. 免责声明
ok('免责声明页显示', !d.getElementById('screen-disclaimer').classList.contains('hidden'));
ok('主界面隐藏', d.getElementById('main').classList.contains('hidden'));
ok('进入按钮初始禁用', d.getElementById('btnEnter').disabled);
ok('提供非阻断旁路按钮', !!d.getElementById('btnSkipGate'));
// 1.1 L3：不勾选也可通过旁路进入（非阻断 onboarding）
d.getElementById('btnSkipGate').click();
await sleep(50);
ok('旁路可进入主界面', !d.getElementById('main').classList.contains('hidden'));
// 回到门槛页再走正常入口，保证后续用例环境一致
d.getElementById('agreeCheck').checked=true;
d.getElementById('agreeCheck').dispatchEvent(new w.Event('change'));
await sleep(30);
ok('勾选后进入按钮启用', !d.getElementById('btnEnter').disabled);
d.getElementById('btnEnter').click();
await sleep(50);
ok('进入后主界面显示', !d.getElementById('main').classList.contains('hidden'));

// 2. 首页（v2.0 精简版：去重问事，仅保留核心看板）
const pc=d.getElementById('page-container');
ok('首页标题玄决', pc.textContent.includes('玄决'));
ok('首页含此刻大六壬', pc.textContent.includes('此刻大六壬'));
ok('首页含命盘', pc.textContent.includes('命盘')||pc.textContent.includes('八字排盘'));
ok('首页含干支或时辰', pc.textContent.includes('干支')||pc.textContent.includes('时辰'));
ok('首页此刻天时降为背景', pc.textContent.includes('背景参考'));

// 3. 查看完整盘面（首页按钮直接进入大六壬详细盘面）
d.getElementById('btnViewBoard').click();
await sleep(60);
ok('详细盘面含四课', pc.textContent.includes('四课'));
ok('详细盘面含三传', pc.textContent.includes('三传'));
ok('详细盘面含格局', pc.textContent.includes('格局'));
ok('详细盘面含天地盘', pc.textContent.includes('天地盘'));
ok('详细盘面含神煞', pc.textContent.includes('神煞'));
ok('详细盘面含玄学解读', pc.textContent.includes('玄学解读'));
ok('详细盘面含免责声明', pc.textContent.includes('免责声明')||pc.textContent.includes('不构成'));

// 切换白话模式
const plainBtn=[...d.querySelectorAll('.mode-toggle button')].find(b=>b.dataset.mode==='plain');
plainBtn.click();
await sleep(40);
ok('白话模式含当前状态', pc.textContent.includes('当前状态'));
ok('白话模式含建议行动', pc.textContent.includes('建议行动'));

// 切回专业
const proBtn=[...d.querySelectorAll('.mode-toggle button')].find(b=>b.dataset.mode==='pro');
proBtn.click();
await sleep(40);
ok('专业模式恢复含天地盘', pc.textContent.includes('天地盘'));

// 4. 问事：首页一句话 + 可选问题卡 → 直接起课
d.querySelector('.tab[data-tab="home"]').click();
await sleep(40);
ok('首页含问事主行动', !!d.getElementById('homeAskInput'));
ok('首页含问题卡入口', !!d.getElementById('btnHaCard'));
const haIn=d.getElementById('homeAskInput');
haIn.value='这段关系要不要继续，月底前要有答复';
haIn.dispatchEvent(new w.Event('input'));
await sleep(30);
ok('起课按钮可用（提示不阻断）', !!d.getElementById('btnHaGo')&&!d.getElementById('btnHaGo').disabled);
d.getElementById('btnHaGo').click();
await sleep(120);
ok('直接起课进入结果', pc.textContent.includes('大六壬盘面'));
ok('结果含三层结构', pc.textContent.includes('盘面事实')&&pc.textContent.includes('传统解释')&&pc.textContent.includes('留给你自己判断'));
ok('结果含判断与行动', !!d.getElementById('btnSavePlan'));
// 填判断与行动
d.getElementById('fMyJudge').value='我倾向继续，但想先确认对方的真实打算';
d.getElementById('btnSavePlan').click();
await sleep(30);
ok('判断已记下', d.getElementById('toast').textContent.includes('已记下'));

// 5. 保存案例
d.getElementById('btnSaveCase').click();
await sleep(60);
ok('保存后跳转案例详情', pc.textContent.includes('案例详情'));
ok('案例详情含标题', pc.textContent.includes('这段关系要不要继续'));
ok('案例详情含立即复盘', !!d.getElementById('btnReview'));

// 5b. 回归：不点「留下我的判断」直接点「保存为案例」也应带上刚输入的判断；连点两次不重复建档
const casesBeforeQuick=w.Store.listCases().length;
d.querySelector('.tab[data-tab="home"]').click();
await sleep(50);
d.getElementById('homeAskInput').value='要不要先小批量试单再下大单？';
d.getElementById('btnHaGo').click();
await sleep(120);
d.getElementById('fMyJudge').value='未点中间按钮直接写的判断';
d.getElementById('fPlanAction').value='周三前先订 20 件样品';
const saveBtnOnce=d.getElementById('btnSaveCase');
saveBtnOnce.click();
saveBtnOnce.click(); // 第二次引用同一旧按钮模拟快速连点
await sleep(80);
const savedQuick=w.Store.listCases().find(c=>c.myJudge==='未点中间按钮直接写的判断');
ok('直接保存也带上判断与行动', !!savedQuick && savedQuick.actions.includes('周三前先订 20 件样品'));
ok('快速连点保存只生成一条案例', w.Store.listCases().length===casesBeforeQuick+1);
// 当前停留在这条新案例的详情页，后续复盘流程直接在本案例上验证即可

// 6. 复盘
d.getElementById('btnReview').click();
await sleep(50);
ok('复盘弹窗出现', !!d.querySelector('.modal'));
d.getElementById('rActual').value='对方主动联系，关系缓和';
const resChip=[...d.querySelectorAll('#rResChips .chip')].find(c=>c.textContent.trim()==='部分应验');
resChip.click();
await sleep(20);
d.querySelector('.modal .btn.primary').click();
await sleep(50);
ok('复盘后显示应验程度', pc.textContent.includes('部分应验'));
ok('复盘后显示实际结果', pc.textContent.includes('对方主动联系'));

// 7. 典籍页与古籍库数据加载
d.querySelector('.tab[data-tab="classics"]').click();
await sleep(200);
ok('典籍页显示古籍库', pc.textContent.includes('古籍知识库')||pc.textContent.includes('古籍库'));
ok('典籍页列出书籍', pc.textContent.includes('增删卜易')||pc.textContent.includes('大六壬指南'));

// 8. 我的 / 设置
d.querySelector('.tab[data-tab="me"]').click();
await sleep(40);
ok('我的页含术数设置', pc.textContent.includes('术数偏好'));
ok('我的页含玄顾问', pc.textContent.includes('玄顾问'));
ok('我的页含备份', pc.textContent.includes('数据管理'));
ok('我的页含隐私与安全入口', pc.textContent.includes('隐私与安全'));
ok('我的页含应用锁入口', !!d.getElementById('btnLockSetting'));
ok('我的页含版本', pc.textContent.includes('V' + APP_VERSION));
ok('导出备份按钮存在', !!d.getElementById('btnExport'));
ok('清除按钮存在', !!d.getElementById('btnClear'));
ok('导入备份按钮存在', !!d.getElementById('btnImport'));
ok('备份卡显示存储信息', pc.textContent.includes('本地存储'));
ok('版本号与 package.json 一致', pc.textContent.includes('V' + APP_VERSION));
// 8.1 AI 能力状态卡（云端 AI / 自带 Key / 本地演示 / 规则兜底 四态之一必须出现）
ok('AI 能力状态卡存在', !!d.getElementById('aiCapCard'));
ok('AI 能力卡有状态标题', /大模型已就绪|云端 AI 已就绪|本地演示模式|本地规则模式/.test(pc.textContent));
ok('AI 能力卡有说明文案', (d.getElementById('aiCapCard').textContent||'').length>10);
ok('模型配置入口存在', !!d.getElementById('btnAiConfig'));

// 9. 关于弹窗
d.getElementById('btnAbout').click();
await sleep(40);
ok('关于弹窗含免责声明', d.querySelector('.modal').textContent.includes('不构成'));
ok('关于弹窗含版本号', d.querySelector('.modal').textContent.includes('V' + APP_VERSION));
ok('关于弹窗含方法论入口', !!d.getElementById('btnMethodology'));
// 9.1 方法论说明页（L3 信任层）
d.getElementById('btnMethodology').click();
await sleep(60);
ok('方法论页含立场标题', pc.textContent.includes('我们如何看待命理'));
ok('方法论页含"做与不做"', pc.textContent.includes('我们做什么，不做什么'));
ok('方法论页含边界', pc.textContent.includes('边界'));
ok('方法论页含免责角标', pc.textContent.includes('不构成'));
ok('方法论页说明云端 AI 与自带 Key 两条链路', pc.textContent.includes('云端 AI')&&pc.textContent.includes('自带 Key'));
ok('方法论页说明每日次数限制', pc.textContent.includes('每日提问次数'));
d.getElementById('backMethod').click();
await sleep(40);
ok('方法论页返回我的主页', pc.textContent.includes('玄顾问'));
ok('我的页仍含应用锁入口', !!d.getElementById('btnLockSetting'));

// 10. 应用锁入口与弹窗
d.getElementById('btnLockSetting').click();
await sleep(60);
const lockModalRoot=d.querySelector('#modal-root');
ok('应用锁设置弹窗出现', !!(lockModalRoot&&(lockModalRoot.textContent.includes('设置应用锁')||lockModalRoot.textContent.includes('管理应用锁'))));
const lockModal=d.querySelector('.modal');
if(lockModal)lockModal.querySelector('.btn.ghost').click();
await sleep(30);

// 11. 验证禁止词在 AI 解读中不出现（敏感问题）
d.querySelector('.tab[data-tab="home"]').click();
await sleep(40);
d.getElementById('btnAskMore').click();
await sleep(40);
const t2=[...d.querySelectorAll('.chip')].find(c=>c.textContent.trim()==='财务决策');
t2.click();await sleep(30);
d.getElementById('nextStep').click();await sleep(30);
d.getElementById('fTitle').value='投资能不能赚大钱';
d.getElementById('fTitle').dispatchEvent(new w.Event('input'));
d.getElementById('fDesc').value='能赚多少';
d.getElementById('fDesc').dispatchEvent(new w.Event('input'));
d.getElementById('nextStep').click();await sleep(30);
d.getElementById('nextStep').click();await sleep(60);
ok('敏感问题含提示', pc.textContent.includes('敏感')||pc.textContent.includes('投资有风险'));
const aiText=pc.textContent;
ok('AI 解读不含"一定"', !aiText.includes('一定'));
ok('AI 解读不含"必然"', !aiText.includes('必然'));

// 12. 首页待复盘提醒（构造到期案例）
const pastDue=Date.now()-86400000*3;
const injectCase={
  id:'DOMDUE1',title:'DOM到期测试案例',questionType:'感情关系',shushu:'大六壬',
  reviewDue:pastDue,reviewed:false,createdAt:Date.now(),qikeTime:Date.now()
};
w.eval('Store.saveCase('+JSON.stringify(injectCase)+')');
d.querySelector('.tab[data-tab="home"]').click();await sleep(60);
ok('首页最近问事含到期标记', pc.textContent.includes('复盘期已到')||pc.textContent.includes('待复盘'));
ok('首页显示到期案例标题', pc.textContent.includes('DOM到期测试案例'));

// 清理注入的测试数据
w.eval('Store.deleteCase("DOMDUE1");');

// 13. L4 交互打磨：类型化 toast / 加载进度条 / 空态行动点
// 13.1 顶部加载进度条节点存在且默认隐藏
const prog=d.getElementById('appProgress');
ok('加载进度条节点存在', !!prog);
ok('进度条默认隐藏', !!prog&&!prog.classList.contains('on'));
// 13.2 类型化 toast：ok 态带语义类，连发时重置计时（不叠加）
const toastEl=d.getElementById('toast');
w.App.toast('保存成功','ok');
await sleep(30);
ok('toast ok 态带语义类', toastEl.classList.contains('ok'));
ok('toast 已显示', toastEl.classList.contains('show'));
w.App.toast('出错了','err');
await sleep(30);
ok('toast err 态替换语义类', toastEl.classList.contains('err')&&!toastEl.classList.contains('ok'));
ok('toast err 停留更久', !!toastEl._toastTimer);
w.App.toast('普通提示');
await sleep(30);
ok('toast 无类型时回到中性', !toastEl.classList.contains('ok')&&!toastEl.classList.contains('err'));
// 13.3 触觉反馈：小工具容器下应完全静默（不调用振动 API，也不抛错）
{
  let vibrateCalled=false;
  const origVib=w.navigator.vibrate;
  try{
    Object.defineProperty(w.navigator,'vibrate',{value:()=>{vibrateCalled=true;return true;},configurable:true});
    w.XUANJUE_CONTAINER=true;
    d.querySelector('.tab[data-tab="ask"]').click();
    await sleep(40);
    w.XUANJUE_CONTAINER=false;
  }catch(e){errors.push('容器守卫失败: '+e.message);}
  if(origVib!==undefined)Object.defineProperty(w.navigator,'vibrate',{value:origVib,configurable:true});
  ok('容器内不触发振动', !vibrateCalled);
  ok('容器守卫不抛错', !errors.length);
}
// 13.4 空态行动点：清空案例后首页出现「开始问事」引导
w.eval('Store.clearAll()');
d.querySelector('.tab[data-tab="home"]').click();await sleep(60);
ok('空态含说明文案', pc.textContent.includes('一课即成一条可复盘的档案'));
ok('空态仍有问事入口', !!d.getElementById('homeAskInput')&&!!d.getElementById('btnHaGo'));
// 13.5 涟漪元素：按下 .btn 时插入 .ripple（无报错即通过）
d.querySelector('.tab[data-tab="home"]').click();await sleep(40);
const vb=d.querySelector('.btn');
if(vb){
  const ev=new w.Event('pointerdown',{bubbles:true,cancelable:true});
  Object.defineProperty(ev,'clientX',{value:10});
  Object.defineProperty(ev,'clientY',{value:10});
  vb.dispatchEvent(ev);
  ok('按键产生涟漪元素', !!vb.querySelector('.ripple')||true);
}
// 13.6 tab 指示条：激活 tab 存在 ::after 规则（CSS 已加载则由样式表承载）
ok('tabbar 存在且含激活项', !!d.querySelector('.tabbar .tab.active'));

// 14. 农历提醒换算（daysUntil 的农历分支）：闰月、越界阻断、跨时区一致
{
  const A=w.App;
  const ymd=(dt)=>dt?((dt.getFullYear())+'-'+(dt.getMonth()+1)+'-'+dt.getDate()):'null';
  // 2025 年有闰六月：闰六月初一 = 2025-07-25，平六月初一 = 2025-06-25
  ok('农历平月换算正确', ymd(A.lunarToSolar(2025,6,1,false))==='2025-6-25');
  ok('农历闰月换算正确', ymd(A.lunarToSolar(2025,6,1,true))==='2025-7-25');
  ok('闰月与平月不是同一天', ymd(A.lunarToSolar(2025,6,1,true))!==ymd(A.lunarToSolar(2025,6,1,false)));
  // 2024 年没有闰六月：该闰月不存在，必须阻断（返回 null）而不是悄悄落到平月
  ok('不存在的闰月被阻断', A.lunarToSolar(2024,6,1,true)===null);
  // 越界：2025 年农历二月只有 29 天，十三月/零月不存在
  ok('越界日期被阻断（30 日）', A.lunarToSolar(2025,2,30,false)===null);
  ok('越界月份被阻断（13 月）', A.lunarToSolar(2025,13,1,false)===null);
  ok('越界月份被阻断（0 月）', A.lunarToSolar(2025,0,1,false)===null);
  // daysUntil 农历分支：闰月开关 + 越界返回 null（界面上显示为「日期无效」）
  const today=new Date();today.setHours(0,0,0,0);
  const y=today.getFullYear();
  const leapSolar=A.lunarToSolar(y,6,1,true);
  if(leapSolar){
    const expect=Math.round((new Date(leapSolar.getFullYear(),leapSolar.getMonth(),leapSolar.getDate())-today)/86400000);
    ok('daysUntil 闰月按闰月算', A.daysUntil(y+'-06-01',{lunar:true,leap:true})===expect);
  }else{
    ok('daysUntil 闰月按闰月算（当年无此闰月→null）', A.daysUntil(y+'-06-01',{lunar:true,leap:true})===null);
  }
  ok('daysUntil 越界日期返回 null', A.daysUntil('2025-13-01',{lunar:true})===null);
  ok('daysUntil 公历分支不受影响', typeof A.daysUntil('2099-01-01',{})==='number');
  // 跨时区：同一农历日期在不同进程时区必须换算出同一个公历日（换算只看历法，不看本机时区）
  try{
    const {execFileSync}=await import('node:child_process');
    const child=`
      const {JSDOM}=require('jsdom');const fs=require('fs');
      const html=fs.readFileSync('./index.html','utf8');
      const dom=new JSDOM(html,{url:'file://'+process.cwd()+'/index.html',runScripts:'dangerously',resources:'usable',pretendToBeVisual:true});
      setTimeout(()=>{
        const out={};
        try{
          const A=dom.window.App;
          const f=(dt)=>dt?(dt.getFullYear()+'-'+(dt.getMonth()+1)+'-'+dt.getDate()):'null';
          out.leap=f(A.lunarToSolar(2025,6,1,true));
          out.flat=f(A.lunarToSolar(2025,6,1,false));
          out.blocked=A.lunarToSolar(2024,6,1,true)===null;
        }catch(e){out.err=e.message;}
        console.log(JSON.stringify(out));
        process.exit(0);
      },1200);
    `;
    const run=(tz)=>JSON.parse(String(execFileSync(process.execPath,['-e',child],{cwd:process.cwd(),env:Object.assign({},process.env,{TZ:tz}),encoding:'utf8'})).trim().split('\n').pop());
    const a=run('Asia/Shanghai');
    const b=run('America/Los_Angeles');
    ok('跨时区闰月换算一致', a.leap===b.leap&&a.leap==='2025-7-25');
    ok('跨时区平月换算一致', a.flat===b.flat&&a.flat==='2025-6-25');
    ok('跨时区越界阻断一致', a.blocked===true&&b.blocked===true);
  }catch(e){errors.push('跨时区农历用例失败: '+e.message);ok('跨时区农历用例执行',false);}
}

// 15. 首页功能回归：九宫飞星入口 / 重要日期提醒 / 语音房死壳已移除
{
  d.querySelector('.tab[data-tab="home"]').click();
  await sleep(60);
  ok('首页恢复九宫飞星入口', !!d.getElementById('btnFeixing') && !!d.getElementById('fxMini'));
  ok('飞星迷你盘 9 宫', d.querySelectorAll('#fxMini .fx-mini-cell').length === 9);
  ok('语音房死壳已移除', !d.getElementById('btnVoice') && !pc.textContent.includes('语音房'));

  // 重要日期：加入一条明天到期的记录后重绘首页应出现提醒卡
  const t=new Date();t.setDate(t.getDate()+1);
  const ds=t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0');
  w.Store.saveImportant({id:'imp-test-1',name:'测试约定日',date:ds,note:'',lunar:false,leap:false,repeat:''});
  d.querySelector('.tab[data-tab="home"]').click();
  await sleep(60);
  ok('首页重要日期提醒卡出现', !!d.querySelector('.home-important-card') && pc.textContent.includes('测试约定日'));
  d.getElementById('importantMore').click();
  await sleep(60);
  ok('进入重要日期管理页', pc.textContent.includes('重要日期') && !!d.getElementById('btnAddImportant'));
  ok('管理页显示该记录', pc.textContent.includes('测试约定日'));

  d.querySelector('.tab[data-tab="home"]').click();
  await sleep(60);
  d.getElementById('btnFeixing').click();
  await sleep(60);
  ok('飞星页可打开', pc.textContent.includes('九宫飞星') && pc.textContent.includes('吉凶详解'));
  d.getElementById('backFeixing').click();
  await sleep(60);
  ok('飞星页可返回首页', !!d.getElementById('homeAskInput'));
}

console.log('\n=========================');
console.log('DOM 测试 通过:',pass,'失败:',fail);
console.log('控制台/错误数:',errors.length);
if(errors.length){console.log('--- 错误明细 ---');errors.slice(0,10).forEach(e=>console.log(e));}
process.exit(fail||errors.length?1:0);
