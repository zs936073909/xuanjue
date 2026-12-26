// app.js — 玄决主应用：路由、页面渲染、问事向导、盘面、案例、设置
(function(global){
  const $=s=>document.querySelector(s);
  const ZHI=Lunar.ZHI,GAN=Lunar.GAN;
  const state={tab:'home',subPage:'',ask:null,currentKe:null,viewCaseId:null,boardMode:'summary',reviewing:null,currentRagPassages:null,classicsHighlight:null,clockInterval:null,online:true,deferredPrompt:null,installable:false,fxYear:new Date().getFullYear(),navDir:'fwd',hehun:null};
  let remindTimeout=null, remindInterval=null;
  let _aiAbort=null; // AI 请求取消控制器（全局，供 ask/result/追问共用）

  // ---------- 返回键 / 导航栈 ----------
  // 用于支持 Android 硬件返回键与浏览器后退：进入子界面时压栈一个「返回动作」，
  // popstate 触发时弹栈执行；应用内返回按钮统一调用 history.back()，避免双导航。
  // tag 用于「同屏刷新」（如重新起课）时替换栈顶而非累加历史。
  state.navStack=[];
  // 导航栈 + 历史消费：
  // 每次 navEnter 压一条 history 记录（供物理返回键回退）。navReset 只清 navStack，
  // 历史里那几条记录还在 —— 此时按返回键只会白白消耗历史、屏幕不动，
  // 记录耗尽后 App 直接退出（表现为「返回键把 App 关了」）。
  // 这里记账本 App 压栈的条数：navReset / 根页 navBack 时用 history.go(-n) 一次性排空，
  // 排空期间忽略 popstate（否则会把已清空的 navStack 再弹一次）。
  let _histPushed=0;        // 本 App 压入历史且尚未被返回键消费的条数
  let _histDraining=false;  // 正在 history.go(-n) 排空，忽略期间的 popstate
  function navEnter(backFn, tag){
    if(tag && state.navStack.length && state.navStack[state.navStack.length-1].tag===tag){
      state.navStack[state.navStack.length-1].fn=backFn; // 同类子屏刷新，原地替换
      return;
    }
    state.navStack.push({fn:backFn, tag});
    try{history.pushState({n:state.navStack.length,tag},'');_histPushed++;}catch(e){}
  }
  function navDrainHistory(){
    const n=_histPushed;
    if(n<=0)return;
    _histPushed=0;
    _histDraining=true;
    try{history.go(-n);}catch(e){_histDraining=false;}
  }
  function navReset(){state.navStack.length=0;navDrainHistory();}
  // 统一的「应用内返回」入口：优先消费一条历史记录（触发 popstate），
  // 若无历史可退则直接执行栈顶动作
  function navBack(){
    if(state.navStack.length>0){
      try{history.back();return;}catch(e){}
    }
    const item=state.navStack.pop();
    if(item&&item.fn){state.navDir='back';item.fn();}
    // 已在根页且无栈可退：把历史里由本 App 压入的记录排空，让下一次返回键真正退出应用
    navDrainHistory();
  }
  // popstate 监听：硬件返回键或 history.back() 触发
  try{
    window.addEventListener('popstate',()=>{
      if(_histDraining){_histDraining=false;return;}
      if(_histPushed>0)_histPushed--;
      const item=state.navStack.pop();
      if(item&&item.fn){state.navDir='back';item.fn();}
    });
  }catch(e){}

  // ---------- AI 能力准入（体验模式） ----------
  // 背景：此前 AI 能力被「离线模式 / 未配 Key」两重硬闸门锁死，首次用户零配置看不到任何云端解读。
  // 现改为分级准入：真实模型 > 本地演示（限量，零配置可用）> 规则化兜底。
  //   'model'  : 可直连大模型
  //   'demo'   : 无 Key，走本地演示回复（仍消耗体验额度）
  //   'local'  : 离线模式或小工具容器，只给规则化解读
  function aiMode(){
    if(window.XUANJUE_CONTAINER)return 'local';
    if(Store.getSettings().offlineMode)return 'local';
    if(AI.isDemoMode())return 'demo';
    return 'model';
  }
  // 未配 Key 的统一引导弹窗：提供「先试用」与「去配置」两条路，不再直接阻断
  // 首次进入任一 AI 能力时出现一次；已提示过则不再打扰（用户可随时从「我的 → 模型配置」进入）
  // retry：用户完成切换后重跑原先被拦下的动作（否则点了「使用云端 AI」等于没点）
  function guideMissingKey(scene, retry){
    try{
      if(localStorage.getItem('xuanjue_guide_shown')==='1')return;
      localStorage.setItem('xuanjue_guide_shown','1');
    }catch(e){}
    const left=AI.demoQuotaRemaining();
    const cfg=Store.getSettings();
    const cloudOk=(function(){try{return !!(window.Cloud&&Cloud.isLoggedIn());}catch(e){return false;}})();
    const body=
      '<div class="guide-key-body">'
      +'<p class="guide-key-lead">还没有配置 AI 模型。<b>'+(scene||'玄顾问')+'</b>是大模型对话能力，配置后可多轮追问、跨天不清空上下文。</p>'
      +'<div class="guide-key-opts">'
      +(cloudOk
      ?  '<div class="guide-key-opt" id="gkCloud">'
      +    '<div class="gk-opt-t">使用云端 AI（零配置，推荐）</div>'
      +    '<div class="gk-opt-d">你已登录云同步，无需填写任何密钥即可使用。云端有每日提问次数与频率限制。</div>'
      +  '</div>'
      :  '')
      +  '<div class="guide-key-opt" id="gkDemo">'
      +    '<div class="gk-opt-t">先试用 '+left+' 次（本地演示）</div>'
      +    '<div class="gk-opt-d">无需填任何信息，立即体验完整交互。内容为盘面规则的本地梳理。</div>'
      +  '</div>'
      +  '<div class="guide-key-opt" id="gkGo">'
      +    '<div class="gk-opt-t">去配置 API Key</div>'
      +    '<div class="gk-opt-d">只需填 1 项。当前预设：'+(cfg.aiProvider||'deepseek')+'（地址与模型名已自动填好，粘贴 Key 即可）。</div>'
      +  '</div>'
      +'</div>'
      +'</div>';
    modal('配置 AI 模型以获得完整体验',body,null,true,'稍后再说');
    const m=$('#modal-root .modal');
    if(m){
      const c=m.querySelector('#gkCloud');
      const d=m.querySelector('#gkDemo');
      const g=m.querySelector('#gkGo');
      if(c)c.onclick=()=>{
        closeModal();
        // 真切换：打开本机云端 AI 开关 → 拉服务端能力确认可用 → 查额度 → 重跑被拦下的动作
        (async()=>{
          try{
            if(typeof AI.proxyEnabledSet==='function')AI.proxyEnabledSet(true);
            const pc=await AI.proxyConfig(true);
            if(!pc||!pc.available){toast('云端 AI 暂未开启'+(pc&&pc.reason?'（'+pc.reason+'）':'')+'，可先试用或填写自己的 Key','err');return;}
            const q=typeof AI.proxyQuota==='function'?await AI.proxyQuota():null;
            if(q&&typeof q.remaining==='number'&&q.remaining<=0){toast('今日云端提问次数已用完，明天 0 点恢复','err');return;}
            toast('已切换到云端 AI','ok');
            if(typeof retry==='function')retry();
            else renderTab();
          }catch(e){
            toast('云端 AI 切换失败：'+((e&&e.message)||'网络异常'),'err');
          }
        })();
      };
      if(d)d.onclick=()=>{closeModal();toast('已进入试用模式，剩余 '+left+' 次');};
      if(g)g.onclick=()=>{
        closeModal();
        state.tab='me';renderTab();
        setTimeout(()=>{
          const c=$('#btnAiConfig');
          if(c){
            c.scrollIntoView({behavior:'smooth',block:'center'});
            c.classList.add('pulse-hl');
            setTimeout(()=>c.classList.remove('pulse-hl'),1600);
          }else toast('请在「我的」页找到玄顾问 → 模型配置');
        },80);
      };
    }
  }
  // 离线模式统一提示：说明仍可用的本地能力，不再只说「已禁用」
  function notifyOfflineDegrade(scene){
    toast((scene||'云端解读')+'当前离线，已切换为本地规则化解读');
  }

  // ---------- utils ----------
  // 轻触反馈：支持振动的设备在关键交互上给一次极短震动（无感，10ms）
  function haptic(ms){
    if(window.XUANJUE_CONTAINER)return;
    try{if(navigator.vibrate)navigator.vibrate(ms||10);}catch(e){}
  }
  // 类型化 toast：ok / err / info 三态，图标 + 语义色
  function toast(msg,type){
    const t=$('#toast');
    if(!t)return;
    // 连发时重置计时，保证最后一条完整可见
    if(t._toastTimer){clearTimeout(t._toastTimer);t._toastTimer=null;}
    t.textContent=msg;
    t.classList.remove('show','ok','err','info');
    if(type==='ok')t.classList.add('ok');
    else if(type==='err')t.classList.add('err');
    else if(type==='info')t.classList.add('info');
    void t.offsetWidth;
    t.classList.add('show');
    t._toastTimer=setTimeout(()=>{t.classList.remove('show');t._toastTimer=null;},type==='err'?2600:1800);
  }
  function el(tag,cls,html){const e=document.createElement(tag);if(cls)e.className=cls;if(html!==undefined)e.innerHTML=html;return e;}
  // 按钮忙碌态：置灰 + 内联转圈，避免「点了没反应」的错觉；返回复原函数
  function btnBusy(btn,label){
    if(!btn)return function(){};
    const old=btn.innerHTML;
    btn.disabled=true;
    btn.classList.add('busy');
    btn.innerHTML='<span class="btn-spin"></span>'+(label||btn.textContent||'处理中');
    return function(){
      btn.disabled=false;
      btn.classList.remove('busy');
      btn.innerHTML=old;
    };
  }
  function pad(n){return n<10?'0'+n:''+n;}
  /* 数字滚动：把目标数字用 ease-out 曲线分段写入 el.textContent。
     用于统计类大数字（F1 参考页的 count-up 手法）。
     delay 毫秒后开始，duration 毫秒内完成；减弱动效偏好下直接落终值。
     返回取消函数，便于页面重渲染时中止残留动画。 */
  function countUp(el,target,opt){
    if(!el)return function(){};
    opt=opt||{};
    const delay=opt.delay||0,duration=opt.duration||1200,fmt=opt.format||(v=>String(v));
    if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      el.textContent=fmt(target);return function(){};
    }
    let raf=null,to=null,cancelled=false;
    const run=()=>{
      if(cancelled)return;
      const t0=performance.now();
      const step=(t)=>{
        if(cancelled)return;
        const k=Math.min(1,(t-t0)/duration);
        const e=1-Math.pow(1-k,3);
        el.textContent=fmt(Math.round(target*e));
        if(k<1)raf=requestAnimationFrame(step);
      };
      raf=requestAnimationFrame(step);
    };
    if(delay>0)to=setTimeout(run,delay);else run();
    return function(){cancelled=true;if(raf)cancelAnimationFrame(raf);if(to)clearTimeout(to);};
  }
  function fmtDateTime(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+' '+pad(d.getHours())+':'+pad(d.getMinutes());}
  function fmtDate(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}

  // 提醒辅助：计算重要日期距今天数
  // item.lunar 为 true 时 date 为农历 YYYY-MM-DD（item.leap 为 true 表示闰月）；
  // item.repeat='year' 时按每年重复计算。农历日期不存在（越界/当年无此闰月）时返回 null。
  function daysUntil(dateStr,item){
    const today=new Date();today.setHours(0,0,0,0);
    let target;
    if(item&&item.lunar){
      const parts=String(dateStr).split('-').map(x=>parseInt(x,10));
      if(parts.length!==3||isNaN(parts[1])||isNaN(parts[2]))return null;
      const leap=!!item.leap;
      const y=today.getFullYear();
      // 农历日期按当前公历年反查；当年无此农历日（越界或无此闰月）则顺延到次年，
      // 仍然不存在视为无效日期（阻断，不猜一个日期给用户）
      let solar=lunarToSolar(y,parts[1],parts[2],leap);
      if(!solar||(item.repeat==='year'&&solar<today))solar=lunarToSolar(y+1,parts[1],parts[2],leap);
      if(!solar)return null;
      target=new Date(solar.getFullYear(),solar.getMonth(),solar.getDate());
      target.setHours(0,0,0,0);
    }else{
      target=new Date(dateStr+'T00:00:00');
      if(item&&item.repeat==='year'){
        const y=today.getFullYear();
        target.setFullYear(y);
        target.setHours(0,0,0,0);
        if(target<today)target.setFullYear(y+1);
      }
      target.setHours(0,0,0,0);
    }
    if(isNaN(target.getTime()))return null;
    return Math.round((target-today)/86400000);
  }
  function todayStr(){const d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());}
  function esc(s){return String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
  // 农历转公历：交给 lunar-javascript（window.LJ.Lunar）。
  // 此前是自研换算（1900 历元差 + 逐日反查），有三个实锤问题：
  //   1) 闰月算不对（不存在的闰月会悄悄落到平月）；
  //   2) 越界日期（该月只有 29 天却填了 30）不会阻断；
  //   3) 性能极差：一次换算要逐日 × 逐年调 LunarYear，单次调用能卡住主线程数秒。
  // 轮子对不存在的农历日直接抛错，这里统一转成 null —— 即「越界阻断」，
  // 调用方（daysUntil / resolveBirthDate）据此提示或回退。
  // 参数：lunarYear 农历年、lunarMonth 农历月(1-12)、lunarDay 农历日(1-30)、isLeap 是否闰月
  function lunarToSolar(lunarYear,lunarMonth,lunarDay,isLeap){
    if(!lunarYear||!lunarMonth||!lunarDay)return null;
    const g=window;
    const L=(g.LJ&&g.LJ.Lunar)||(g.Lunar&&typeof g.Lunar.fromYmd==='function'?g.Lunar:null);
    if(!L)return null;
    try{
      const s=L.fromYmd(lunarYear,isLeap?-Math.abs(lunarMonth):Math.abs(lunarMonth),lunarDay).getSolar();
      return new Date(s.getYear(),s.getMonth()-1,s.getDay());
    }catch(e){return null;}
  }

  function modal(title,bodyHtml,onOk,onCancel,okText){
    const root=$('#modal-root');root.innerHTML='';
    const mask=el('div','modal-mask');
    const m=el('div','modal');
    m.innerHTML=`<h3>${esc(title)}</h3><div class="modal-body">${bodyHtml}</div>`;
    const btns=el('div','flex-between mt12');
    // 取消按钮（关闭弹窗）
    if(onCancel){const b=el('button','btn ghost','取消');b.onclick=()=>{root.innerHTML='';};btns.appendChild(b);}
    // 主按钮：onOk 提供则触发回调；onOk 为 null 但提供 okText 时作为「关闭/知道了」单按钮（仍可被外部覆盖）
    if(onOk){const b=el('button','btn primary',okText||'确定');b.onclick=()=>{onOk(m);};btns.appendChild(b);}
    else if(okText){const b=el('button','btn primary',okText);b.onclick=()=>{root.innerHTML='';};btns.appendChild(b);}
    m.appendChild(btns);mask.appendChild(m);root.appendChild(mask);
    // 点击遮罩关闭弹窗（与「取消」等价，提供额外退出通道）
    mask.onclick=ev=>{if(ev.target===mask){root.innerHTML='';}};
    return m;
  }
  function closeModal(){$('#modal-root').innerHTML='';}

  // ---------- 大六壬 计算 ----------
  // 分钟级课缓存：同一分钟内同类型起课复用同一课体（首页时课 / 问事 / 实时顾问同刻一致，且避免重复计算）
  const _dlMinCache=new Map();
  function dlMinKey(d,questionType){return fmtDateTime(d)+'|'+(questionType||'其他');}
  function clearDlMinCache(){_dlMinCache.clear();}
  function computeDaliuren(date,questionType){
    const key=dlMinKey(date,questionType);
    const hit=_dlMinCache.get(key);
    if(hit)return hit;
    const s=Store.getSettings();
    const baZi=Lunar.getBaZi(date);
    const yj=Lunar.getYueJiang(date,s.yueJiang);
    const sc=Lunar.getShiChen(date);
    const ke=DaLiuRen.qiKe(date,baZi,yj.zhiIdx,sc.index,{
      questionType,
      guiRenMode:s.dlGuiRen,
      sheHaiMode:s.dlSheHai
    });
    ke.dateStr=fmtDateTime(date);
    ke.scStr=sc.name+'（'+sc.range+'）';
    const plain=DaLiuRen.plainLang(ke,questionType);
    // 依据来源：盘面规则
    const sources=[];
    const san=ke.sanChuan;
    const TJ_JI=DaLiuRen.TJ_JI;
    if(TJ_JI[san.chu.tj]>0)sources.push({type:'rule',text:'初传乘'+san.chu.tj+'，为吉将'});
    if(TJ_JI[san.mo.tj]>0)sources.push({type:'rule',text:'末传乘'+san.mo.tj+'，结局向好'});
    if(ke.kongWang.includes(san.chu.idx))sources.push({type:'rule',text:'初传落空亡，所谋恐虚'});
    if(ke.isFanYin)sources.push({type:'rule',text:'返吟课，事多反复动摇'});
    if(ke.isFuYin)sources.push({type:'rule',text:'伏吟课，事多伏匿不动'});
    if(san.chu.tj==='玄武')sources.push({type:'rule',text:'初传乘玄武，防欺瞒失窃'});
    if(san.chu.tj==='白虎')sources.push({type:'rule',text:'初传乘白虎，防病灾口舌'});
    if(san.chu.tj==='贵人')sources.push({type:'rule',text:'贵人临传，可得助力'});
    if(san.chu.tj==='青龙')sources.push({type:'rule',text:'青龙临传，有财喜文书之喜'});
    plain.sources=sources;
    const result={ke,plain,baZi,yj,sc};
    // 缓存上限保护：超限清空，防止浏览历史案例时无限堆积
    if(_dlMinCache.size>=16)_dlMinCache.clear();
    _dlMinCache.set(key,result);
    return result;
  }

  // ---------- 启动 ----------
  function init(){
    if(Store.isAgreed()){enterApp();}else{showDisclaimer();}
    $('#agreeCheck').onchange=e=>{$('#btnEnter').disabled=!e.target.checked;};
    $('#btnEnter').onclick=()=>{if($('#agreeCheck').checked){Store.setAgreed();enterApp();}};
    // 非阻断：不勾选也可进入，声明只作展示而非强制同意门槛
    const skip=$('#btnSkipGate');
    if(skip)skip.onclick=()=>{enterApp();toast('已进入。声明可随时在「我的 → 关于」查看');};
    document.querySelectorAll('.tab').forEach(t=>{
      // 按下态：缩放图标 + 极短振动，松手即消（避免与激活态冲突）
      const press=on=>{t.classList.toggle('press',!!on);};
      t.addEventListener('pointerdown',()=>press(true));
      t.addEventListener('pointerup',()=>press(false));
      t.addEventListener('pointercancel',()=>press(false));
      t.addEventListener('pointerleave',()=>press(false));
      t.onclick=()=>{
        press(false);
        haptic(8);
        // 点到「问事」Tab 等于回首页重新开始；未保存的草稿自然失效
        if(t.dataset.tab==='home'){state.ask=null;}
        // 切换 Tab 时清空子页面状态（如复盘统计页），回到案例列表
        state.subPage='';
        // 切换顶级 Tab 时清空返回栈（子屏历史不再适用）
        navReset();
        state.tab=t.dataset.tab;renderTab();
      };
    });
    // 全局涟漪：按下的落点决定涟漪圆心，仅对 .btn 生效（同一元素连按时只保留一个）
    document.addEventListener('pointerdown',e=>{
      const b=e.target&&e.target.closest?e.target.closest('.btn'):null;
      if(!b||b.disabled||window.XUANJUE_CONTAINER)return;
      const old=b.querySelector('.ripple');
      if(old)old.remove();
      const r=b.getBoundingClientRect();
      const d=Math.max(r.width,r.height)*1.2;
      const sp=document.createElement('span');
      sp.className='ripple';
      sp.style.width=sp.style.height=d+'px';
      sp.style.left=(e.clientX-r.left-d/2)+'px';
      sp.style.top=(e.clientY-r.top-d/2)+'px';
      b.appendChild(sp);
      setTimeout(()=>sp.remove(),520);
    });
    // 果冻按压：只动 transform，不触发布局；系统减弱动效时不播放
    document.addEventListener('click',e=>{
      const b=e.target&&e.target.closest?e.target.closest('.btn,.ask-btn,.quick-card,.instrument-btn'):null;
      if(!b||b.disabled||(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches))return;
      b.classList.remove('jelly-pop');void b.offsetWidth;b.classList.add('jelly-pop');
      setTimeout(()=>b.classList.remove('jelly-pop'),560);
    });
    // 应用切到后台后自动上锁；切回前台时刷新提醒调度
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden && Store.getLockState().appLock){Store.lockApp();}
      else if(!document.hidden){startReminderLoop();}
    });
    window.addEventListener('pagehide',()=>{
      destroyApkCompass();
      if(Store.getLockState().appLock){Store.lockApp();}
    });
    // PWA 安装提示
    window.addEventListener('beforeinstallprompt',(e)=>{
      e.preventDefault();
      state.deferredPrompt=e;
      state.installable=true;
      if(state.tab==='me')renderTab();
    });
    window.addEventListener('appinstalled',()=>{
      state.installable=false;state.deferredPrompt=null;
      toast('玄决已安装到桌面');
      if(state.tab==='me')renderTab();
    });
    // 网络状态监听
    const updateOnline=()=>{
      const online=navigator.onLine!==false;
      if(state.online!==online){
        state.online=online;
        const bar=$('#network-bar');
        if(bar)bar.classList.toggle('offline',!online);
        if(!online)toast('当前处于离线状态，部分功能可能受限');
      }
    };
    window.addEventListener('online',updateOnline);
    window.addEventListener('offline',updateOnline);
    updateOnline();
    // 术数大库：空闲后台预载 + 就绪后就地刷新首页对比网格
    if(window.Vendor){
      Vendor.preloadIdle();
      Object.keys(Vendor.MAP).forEach(k=>{
        Vendor.onReady(k,ok=>{if(ok)patchRtAfterVendor(k);});
      });
    }
  }
  function showDisclaimer(){
    $('#screen-disclaimer').classList.remove('hidden');
    $('#main').classList.add('hidden');
    $('#lock-screen').classList.add('hidden');
  }
  function enterApp(){
    $('#screen-disclaimer').classList.add('hidden');
    applyDarkMode();
    // 从 IndexedDB 镜像恢复缺失的本地键（静默，不打扰用户）
    try{Store.restoreFromIdb().catch(()=>{});}catch(e){}
    // 云同步：恢复本地会话与密钥。未配地址时同步整体关闭，不影响本机功能
    try{
      if(window.Cloud){
        Cloud.init().catch(()=>{}).then(st=>{
          if(st==='ready')startCloudLoop();
          // 有会话时探测云端 AI 代理能力（零配置可用性 + 今日额度），失败静默
          warmAiProxy();
        });
      }
    }catch(e){}
    if(Store.isLocked()){
      showLockScreen();
    }else{
      $('#main').classList.remove('hidden');
      $('#lock-screen').classList.add('hidden');
      renderTab();
      startReminderLoop();
    }
  }

  // 云同步周期任务：每 2 分钟尝试一次（SDK 内部按 5 分钟 / 30 秒脏标记节流，
  // 这里只负责「到点就叫一次」，真正的频率控制在 cloud.js 里）
  let cloudTimer=null;
  function startCloudLoop(){
    if(cloudTimer)return;
    cloudTimer=setInterval(()=>{
      // 切后台时网络请求可能被系统挂起，且用户不可见，跳过
      if(document.hidden)return;
      try{Cloud.maybeSync();}catch(e){}
    },120000);
  }
  function stopCloudLoop(){
    if(cloudTimer){clearInterval(cloudTimer);cloudTimer=null;}
  }

  // ---------- 应用锁 ----------
  function showLockScreen(){
    const root=$('#lock-screen');
    const lock=Store.getLockState();
    root.innerHTML=`<div class="lock-title">玄决</div><div class="lock-sub">应用已锁定</div><input type="password" class="lock-input" id="lockPin" placeholder="输入密码/PIN" maxlength="16"><div class="lock-hint" id="lockHint"></div><div class="lock-btns"><button class="btn primary block" id="btnUnlock">解锁</button></div>${lock.bioLock?'<div class="lock-bio" id="btnBioUnlock">使用生物识别解锁</div>':''}<div class="lock-forget">忘记密码请在设置中关闭应用锁后重新设置（需先解锁）</div>`;
    root.classList.remove('hidden');
    $('#main').classList.add('hidden');
    const doUnlock=()=>{
      const pin=$('#lockPin').value.trim();
      if(!pin){$('#lockHint').textContent='请输入密码';return;}
      if(Store.unlock(pin)){
        root.classList.add('hidden');
        $('#main').classList.remove('hidden');
        renderTab();
        startReminderLoop();
      }else{
        $('#lockHint').textContent='密码错误';
        $('#lockPin').value='';
      }
    };
    $('#btnUnlock').onclick=doUnlock;
    $('#lockPin').onkeydown=e=>{if(e.key==='Enter')doUnlock();};
    const bio=$('#btnBioUnlock');
    if(bio)bio.onclick=()=>tryBioUnlock();
  }
  function tryBioUnlock(){
    // 小工具容器禁凭据 API（WebAuthn）：生物识别解锁不可用
    if(window.XUANJUE_CONTAINER){toast('当前环境不支持生物识别');return;}
    // 委托给 bio-unlock.js（PWA 版加载；容器包不含该文件）
    if(window.BioUnlock){
      window.BioUnlock.tryUnlock(
        ()=>{
          // WebAuthn 验证通过即视为解锁（不依赖 PIN 解密本地加密数据）
          Store.setLockState({locked:false});
          $('#lock-screen').classList.add('hidden');
          $('#main').classList.remove('hidden');
          renderTab();
          startReminderLoop();
        },
        (err)=>{toast('生物识别不可用：'+(err.message||err));}
      );
      return;
    }
    toast('当前环境不支持生物识别');
  }
  // 应用深色/浅色模式：auto 跟随系统，dark/light 强制切换
  function applyDarkMode(){
    const s=Store.getSettings();
    const html=document.documentElement;
    const prefersDark=window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches;
    const light=s.darkMode==='light'||(s.darkMode!=='dark'&&!prefersDark);
    html.classList.toggle('light',light);
    html.setAttribute('data-theme',light?'light':'dark');
    html.style.colorScheme=light?'light':'dark';
    const meta=document.querySelector('meta[name="theme-color"]');
    if(meta)meta.content=light?'#f4f5f1':'#080a09';
  }
  // ================= 系统通知：Web Notification / Capacitor LocalNotifications 双通道 =================
  function capNotifApi(){
    // Capacitor（Android WebView 无 Web Notification，需原生插件）
    try{
      const C=window.Capacitor;
      if(C&&C.Plugins&&C.Plugins.LocalNotifications)return C.Plugins.LocalNotifications;
    }catch(e){}
    return null;
  }
  function notifySupported(){
    return !!(capNotifApi()||('Notification' in window));
  }
  // 解析 Capacitor 权限返回值（兼容 display / 字符串 / {permission} 各种形态）
  function capPermissionStr(r){
    if(r==null)return 'prompt';
    const v=(r&&r.display!==undefined)?r.display:(r&&r.notifications!==undefined?r.notifications:(typeof r==='string'?r:(r&&r.permission)));
    return v||'prompt';
  }
  async function getNotifyPermission(){
    const cap=capNotifApi();
    if(cap&&cap.checkPermissions){
      try{
        const st=capPermissionStr(await cap.checkPermissions());
        if(['granted','denied','prompt'].includes(st))return st;
      }catch(e){}
    }
    if('Notification' in window)return Notification.permission;
    return 'unsupported';
  }
  function requestNotificationPermission(){
    const cap=capNotifApi();
    if(cap&&cap.requestPermissions){
      return cap.requestPermissions()
        .then(r=>{
          const status=capPermissionStr(r&&r.display);
          if(status==='granted'){
            Store.setSettings({notificationEnabled:true});toast('已开启系统通知');
          }else{
            Store.setSettings({notificationEnabled:false});toast('通知权限未开启，可在系统设置中手动授权');
          }
          renderTab();
          return status;
        })
        .catch(e=>{
          toast('通知请求失败：'+(e&&e.message?e.message:'未知错误'));
          return 'denied';
        });
    }
    if(!('Notification' in window)){toast('当前环境不支持系统通知');return Promise.resolve('unsupported');}
    return Notification.requestPermission().then(status=>{
      if(status==='granted'){
        Store.setSettings({notificationEnabled:true});
        toast('已开启系统通知');
      }else{
        Store.setSettings({notificationEnabled:false});
        toast('通知权限被拒绝，可在浏览器设置中手动开启');
      }
      renderTab();
      return status;
    });
  }
  // 「我的 → 授权状态」行：异步刷新真实权限
  function updateNotifyStatusText(){
    const el=$('#notifyStatusText');
    if(!el)return;
    if(!notifySupported()){el.textContent='不支持';return;}
    getNotifyPermission().then(p=>{
      if(el&&el.isConnected)el.textContent=p==='granted'?'已授权':(p==='denied'?'已拒绝':'未授权');
    }).catch(()=>{if(el&&el.isConnected)el.textContent='未知';});
  }
  let _capNotifSeq=0;
  function showReminderNotification(title,body,tag){
    // 优先 Capacitor 原生通知，其次 Web Notification
    const cap=capNotifApi();
    if(cap){
      try{
        _capNotifSeq=(_capNotifSeq+1)%100000;
        cap.schedule({notifications:[{id:_capNotifSeq,title,body,schedule:{at:new Date(Date.now()+200)}}]});
      }catch(e){}
      return;
    }
    if(!('Notification' in window) || Notification.permission!=='granted')return;
    const icon='./icon-192.png';
    if('serviceWorker' in navigator){
      navigator.serviceWorker.ready.then(reg=>{
        reg.showNotification(title,{body,icon,tag,badge:icon,requireInteraction:false});
      }).catch(()=>{});
    }else{
      try{new Notification(title,{body,icon});}catch(e){}
    }
  }
  function runDailyReminders(){
    const s=Store.getSettings();
    const st=Store.getRemindState();
    const tday=todayStr();
    if(st.lastRun===tday)return;
    if(remindTimeout){clearTimeout(remindTimeout);remindTimeout=null;}
    const doRemind=()=>{
      if(st.lastRun===tday)return;
      Store.setRemindState({lastRun:tday});
      if(s.remindDaily){
        const now=new Date();
        const comp=computeDaliuren(now,'其他');
        const title='玄决 · 今日时课';
        const body=`${comp.plain.tendency} · ${comp.plain.state.slice(0,60)}`;
        setTimeout(()=>{toast('今日时课：'+comp.plain.tendency+' · '+comp.plain.state);showReminderNotification(title,body,'daily-ke');},600);
      }
      if(s.remindImportant){
        const todayItems=Store.listImportant().filter(it=>daysUntil(it.date,it)===0);
        if(todayItems.length){
          const names=todayItems.map(it=>it.name).join('、');
          setTimeout(()=>{toast('今日重要日期：'+names);showReminderNotification('玄决 · 今日重要日期',names,'important-today');},1200);
        }
      }
      if(s.remindReview){
        const due=Store.listCases().filter(c=>!c.reviewed && c.reviewDue && Date.now()>c.reviewDue);
        if(due.length){
          const names=due.slice(0,3).map(c=>c.title).join('、')+(due.length>3?' 等':'')+`（共 ${due.length} 条）`;
          setTimeout(()=>{toast('待复盘提醒：'+names);showReminderNotification('玄决 · 待复盘提醒',names,'review-due');},1800);
        }
      }
    };
    if(s.remindDaily && s.dailyTime){
      const now=new Date();
      const [dh,dm]=s.dailyTime.split(':').map(x=>parseInt(x,10));
      const target=new Date(now.getFullYear(),now.getMonth(),now.getDate(),dh,dm,0);
      const ms=target.getTime()-now.getTime();
      if(ms<=0){doRemind();}
      else{remindTimeout=setTimeout(()=>{if(Store.getRemindState().lastRun!==tday)doRemind();},ms);}
    }else{
      doRemind();
    }
  }
  // 复盘提醒预排：Capacitor LocalNotifications 把未来 N 天到期的案例提前排成系统通知，
  // 取代「只有打开 App 才检查」——App 不在前台时也能按时提醒。
  const REVIEW_SCHEDULE_DAYS=30;
  const REVIEW_NOTIF_BASE=800000; // 与即时提醒的自增 id 区间错开
  function reviewNotifId(caseId){
    const s=String(caseId||'');
    let h=0;
    for(let i=0;i<s.length;i++)h=(h*31+s.charCodeAt(i))>>>0;
    return REVIEW_NOTIF_BASE+(h%100000);
  }
  async function scheduleReviewNotifications(){
    const cap=capNotifApi();
    if(!cap||typeof cap.schedule!=='function')return;
    const s=Store.getSettings();
    if(!s.remindReview)return;
    try{
      // 先清掉本模块排过的旧通知：改期/已复盘后不能还按旧时间响
      if(typeof cap.getPending==='function'){
        const pending=await cap.getPending();
        const mine=((pending&&pending.notifications)||[]).filter(n=>n&&n.extra&&n.extra.xj==='review');
        if(mine.length&&typeof cap.cancel==='function')await cap.cancel({notifications:mine.map(n=>({id:n.id}))});
      }
    }catch(e){}
    const [dh,dm]=String(s.dailyTime||'08:00').split(':').map(x=>parseInt(x,10));
    const hh=isNaN(dh)?8:dh,mm=isNaN(dm)?0:dm;
    const now=Date.now(),end=now+REVIEW_SCHEDULE_DAYS*86400000;
    const list=[];
    (Store.listCases()||[]).forEach(c=>{
      if(!c||c.reviewed||!c.reviewDue)return;
      if(c.reviewDue<now||c.reviewDue>end)return; // 已过期的交给打开 App 时的当日检查
      const d=new Date(c.reviewDue);
      const at=new Date(d.getFullYear(),d.getMonth(),d.getDate(),hh,mm,0);
      if(at.getTime()<=now)return;
      list.push({
        id:reviewNotifId(c.id),
        title:'玄决 · 待复盘提醒',
        body:'「'+String(c.title||c.desc||'未命名问事').slice(0,40)+'」到复盘时间了，回来填写实际结果。',
        schedule:{at},
        extra:{xj:'review',caseId:c.id}
      });
    });
    if(!list.length)return;
    try{await cap.schedule({notifications:list});}catch(e){}
  }
  function startReminderLoop(){
    runDailyReminders();
    scheduleReviewNotifications();
    if(remindInterval)clearInterval(remindInterval);
    remindInterval=setInterval(()=>{
      const s=Store.getSettings();
      if(s.remindDaily || s.remindImportant || s.remindReview)runDailyReminders();
    },30000);
  }

  let _apkCompass=null;
  let _apkCompassDispose=null;
  function destroyApkCompass(){
    if(_apkCompassDispose){try{_apkCompassDispose();}catch(_){}}
    _apkCompass=null;_apkCompassDispose=null;
    if(window.__apkCompass)delete window.__apkCompass;
  }
  function showApkCompassFallback(mount){
    const canvas=mount.querySelector('.compass-canvas');if(canvas)canvas.remove();
    mount.classList.add('is-fallback');
    const state=$('#apkCompassState');if(state)state.textContent='2D FALLBACK';
  }
  function mountApkCompass(){
    const mount=$('#apkCompassMount');
    if(!mount)return;
    const spinBtn=$('#apkCompassSpin'),resetBtn=$('#apkCompassReset');
    mount.classList.remove('is-ready','is-fallback');
    if(spinBtn)spinBtn.disabled=true;
    if(resetBtn)resetBtn.disabled=true;
    let loader;
    try{loader=import('./compass3d.js');}
    catch(_){showApkCompassFallback(mount);return;}
    loader.then(({mountCompass})=>{
      if(!mount.isConnected)return;
      const inst=mountCompass(mount);
      const state=$('#apkCompassState');
      if(!inst){showApkCompassFallback(mount);return;}
      _apkCompass=inst;_apkCompassDispose=inst.destroy;window.__apkCompass=inst;
      mount.classList.add('is-ready');
      if(spinBtn)spinBtn.disabled=false;
      if(resetBtn)resetBtn.disabled=false;
      if(state)state.textContent=inst.getStats().webgl2?'WEBGL2 / LIVE':'WEBGL / LIVE';
    }).catch(err=>{
      if(!err||err.code!=='ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING')console.warn('[xj] APK 三维罗盘加载失败，使用二维降级',err);
      showApkCompassFallback(mount);
    });
  }
  function renderTab(){
    destroyApkCompass();
    if(state.clockInterval){clearInterval(state.clockInterval);state.clockInterval=null;}
    document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.dataset.tab===state.tab));
    const c=$('#page-container');
    if(state.tab==='home'&&state.subPage==='feixing')c.innerHTML=pageFeixing();
    else if(state.tab==='home'&&state.subPage==='hehun')c.innerHTML=pageHehun();
    else if(state.tab==='home'&&state.subPage==='ask'){state.ask=state.ask||loadAskDraft()||newAsk();c.innerHTML=pageAsk();}
    else if(state.tab==='home')c.innerHTML=pageHome();
    // 复盘 Tab：直接进档案列表（问事向导改为问事页的子页，不再占一级 Tab）
    else if(state.tab==='ask')c.innerHTML=pageCaseList();
    else if(state.tab==='classics')c.innerHTML=pageClassics();
    else if(state.tab==='me')c.innerHTML=pageMe();
    if(state.tab==='home'&&!state.subPage)mountApkCompass();
    bindTab();
    // iOS 式页面推进动效：前进向右推入，后退向左退场（state.navDir 由后退入口设置，用后即重置）
    const back=state.navDir==='back';
    state.navDir='fwd';
    c.classList.remove('scr-back');
    c.classList.remove('scr-next');
    void c.offsetWidth;
    c.classList.add(back?'scr-back':'scr-next');
  }
  function bindTab(){
    if(state.tab==='home'&&state.subPage==='feixing')bindFeixing();
    else if(state.tab==='home'&&state.subPage==='hehun')bindHehun();
    else if(state.tab==='home'&&state.subPage==='ask')bindAsk();
    else if(state.tab==='home')bindHome();
    else if(state.tab==='ask')bindCaseList();
    else if(state.tab==='classics')bindClassics();
    else if(state.tab==='me')bindMe();
  }

  // ================= 首页 =================
  // 实时起课单项计算（大六壬需复用首页同刻结果以保证对比一致）
  function computeRtItem(name,dlComp){
    const d=state.rtBaseDate||(dlComp&&dlComp.ke&&dlComp.ke.date)||new Date();
    if(name==='大六壬')return dlComp||computeDaliuren(d,a_state_bg().questionType);
    try{return ShuShu.compute(name,d);}catch(e){return {name:name,result:null,plain:null,error:e&&e.message?e.message:'排盘异常'};}
  }
  function rtView(r){
    const hasRes=r&&r.plain&&!r.error;
    const stateTxt=hasRes?r.plain.state:(r&&r.error?r.error:'不可用');
    const tend=hasRes?(r.plain.tendency||''):'不可用';
    const tendCls=tend==='宜主动'?'good':(tend==='宜谨慎'?'warn':(tend==='不可用'?'warn':'calm'));
    return {stateTxt:stateTxt,tend:tend,tendCls:tendCls};
  }
  // 某个术数库就绪后，就地刷新首页对比网格对应条目（不整页重渲染）
  function patchRtAfterVendor(vendorKey){
    if(state.tab!=='home'||state.subPage)return;
    const deps=window.Vendor&&Vendor.METHOD_DEPS||{};
    Object.keys(deps).forEach(m=>{
      if(!deps[m].includes(vendorKey))return;
      const old=state.rtResults&&state.rtResults[m];
      if(!old)return;
      const r=computeRtItem(m);
      if(!r)return;
      state.rtResults[m]=r;
      const el=document.querySelector('[data-rt="'+m+'"]');
      if(!el)return;
      const v=rtView(r);
      const line=el.querySelector('.rt-line');
      if(line)line.textContent=String(v.stateTxt).slice(0,42);
      const tag=el.querySelector('.tend-tag');
      if(tag){tag.textContent=v.tend;tag.className='tend-tag '+v.tendCls;}
    });
  }
  // 计算前确保所需术数库就绪（懒加载；失败走各术数内置降级文案）
  let _progDepth=0,_progTimer=null;
  function progressOn(){
    const p=$('#appProgress');
    _progDepth++;
    if(p)p.classList.add('on');
  }
  function progressOff(){
    const p=$('#appProgress');
    _progDepth=Math.max(0,_progDepth-1);
    if(_progDepth===0&&p){
      // 收尾动画：等宽度走满再淡出，避免「突然消失」的断裂感
      if(_progTimer)clearTimeout(_progTimer);
      _progTimer=setTimeout(()=>{p.classList.remove('on');_progTimer=null;},260);
    }
  }
  async function ensureVendorsFor(methods){
    if(!window.Vendor)return;
    const arr=Array.isArray(methods)?methods:[methods];
    const pending=arr.filter(m=>(Vendor.METHOD_DEPS[m]||[]).some(k=>!Vendor.loaded(k)));
    if(!pending.length)return;
    toast('正在加载排盘库（'+pending.join('、')+'）…');
    progressOn();
    try{
      await Vendor.ensure(arr);
    }finally{
      progressOff();
    }
  }

  function pageHome(){
    const now=new Date();
    const bz=Lunar.getBaZi(now);
    const lunar=Lunar.solarToLunar(now);
    const jq=Lunar.currentNextJieQi(now);
    const sc=Lunar.getShiChen(now);
    const yj=Lunar.getYueJiang(now);
    const hl=Huangli.getDayYiJi(bz.month.zhiIdx,bz.day.zhiIdx);
    const zs=Huangli.getDayZhiShen(bz.month.zhiIdx,bz.day.zhiIdx);
    const cs=Huangli.getChongSha(bz.day.zhiIdx);
    // 实时大六壬
    const comp=computeDaliuren(now,'其他');
    state.currentKe=comp;
    const p=comp.plain;
    const cases=Store.listCases();
    const recent=cases.slice(0,3);
    const settings=Store.getSettings();
    const profile=Store.getProfile();
    const profileReady=profile&&profile.birth;
    const weekCN=['日','一','二','三','四','五','六'][now.getDay()];
    const lunarText=lunar?lunar.monthStr+lunar.dayStr:'—';

    let h='';
    // ===== iOS 大标题导航 =====
    h+=`<div class="phead ios-head apk-hero"><div class="apk-hero-copy"><div class="apk-kicker"><span class="status-dot"></span>玄决 / DECISION INSTRUMENT<em>V1.6</em></div><h1>把问题想清楚，<span>把判断留下来。</span></h1><p>术数是一面镜子。帮你看清犹豫、厘清选择，再把每一次判断留给未来的自己。</p></div><div class="ih-time"><div class="ih-date">${now.getFullYear()}.${pad(now.getMonth()+1)}.${pad(now.getDate())} · 周${weekCN}</div><div class="ih-clock" id="homeClock">${pad(now.getHours())}:${pad(now.getMinutes())}</div><div class="ih-note">不预测 · 不替你做决定</div></div></div>`;

    // ===== 主行动：问事 =====
    // 首页第一屏只做一件事：把处境写下来。此刻天时降到下面当背景。
    const dueCasesHome=cases.filter(c=>!c.reviewed&&c.reviewDue&&Date.now()>c.reviewDue);
    h+=`<div class="card home-ask rv d1" id="homeAskCard">`;
    h+=`<div class="ha-kicker">此刻 · 问事</div>`;
    h+=`<h2 class="ha-title">现在要拿的主意，是什么？</h2>`;
    h+=`<p class="ha-sub">写下来，先看清选项与期限；起一课，得到一个有出处的传统视角；然后留下你自己的判断，过些天回来对照。</p>`;
    if(dueCasesHome.length){
      h+=`<button class="ha-due" id="btnHaDue"><span class="ha-due-n">${dueCasesHome.length}</span><span class="ha-due-t">条问事到了复盘的时候<i>不是查准不准，是看你当时怎么想的</i></span><span class="ha-due-a">→</span></button>`;
    }
    h+=`<textarea id="homeAskInput" rows="2" placeholder="一句话说清处境：这个 offer 要不要接，月底前要给答复…"></textarea>`;
    h+=`<div class="ha-tip hidden" id="haTip"></div>`;
    h+=`<div class="ha-card hidden" id="haCard">`;
    h+=`<div class="ha-card-h">帮我想清楚 <span>可选，只存在本机</span></div>`;
    h+=`<label class="ha-row"><span>在什么之间选择</span><input type="text" data-ha="choice" placeholder="例如：接 offer A / 留在现公司"></label>`;
    h+=`<label class="ha-row"><span>什么时候要定</span><input type="text" data-ha="deadline" placeholder="例如：本月底前要给答复"></label>`;
    h+=`<label class="ha-row"><span>你能控制的部分</span><input type="text" data-ha="control" placeholder="例如：准备材料、约人聊一次"></label>`;
    h+=`<label class="ha-row"><span>现在最担心什么</span><input type="text" data-ha="worry" placeholder="例如：去了不适应"></label>`;
    h+=`<label class="ha-row"><span>还有哪些没核实</span><input type="text" data-ha="unchecked" placeholder="例如：对方团队稳定性、薪资结构"></label>`;
    h+=`</div>`;
    h+=`<div class="ha-bar">`;
    h+=`<button class="btn ghost sm" id="btnHaCard" aria-expanded="false">＋ 问题卡</button>`;
    h+=`<button class="btn-link" id="btnAskMore" type="button">细问 · 选时间换法门</button>`;
    h+=`<button class="btn primary" id="btnHaGo" type="button">起课</button>`;
    h+=`</div>`;
    h+=`</div>`;

    // ===== 可操作器物：与网页端同一份 Three.js 模块，失败自动降级 =====
    h+=`<div class="apk-instrument rv d2">`;
    h+=`<div class="apk-instrument-head"><span><i></i>LIVE COMPASS</span><em id="apkCompassState">INITIALIZING</em></div>`;
    h+=`<div class="compass-mount" id="apkCompassMount" tabindex="0" role="img" aria-label="可拖动三维罗盘，左右方向键旋转，Home 复位">`;
    h+=`<div class="compass-fallback" aria-hidden="true"><svg viewBox="0 0 240 240" fill="none"><circle cx="120" cy="120" r="104" stroke="currentColor" stroke-width="2" opacity=".55"/><circle cx="120" cy="120" r="91" stroke="currentColor" stroke-width="5" stroke-dasharray="1 9" opacity=".7"/><circle cx="120" cy="120" r="66" stroke="currentColor" opacity=".25"/><path d="M120 31v20M120 189v20M31 120h20M189 120h20" stroke="currentColor" stroke-width="3"/><path d="M120 48l13 72-13 15-13-15 13-72Z" fill="#d9513f"/><path d="M120 192l-13-72 13-15 13 15-13 72Z" fill="#e9eee7"/><circle cx="120" cy="120" r="10" fill="#c8ff4d"/><text x="120" y="88" text-anchor="middle" fill="currentColor" font-size="15" font-family="serif">玄</text></svg></div>`;
    h+=`<div class="compass-loading"><span></span>LOADING</div>`;
    h+=`</div>`;
    h+=`<div class="apk-instrument-foot"><span>拖动盘面 · 感受进退</span><div class="instrument-actions"><button class="instrument-btn" id="apkCompassSpin">SPIN</button><button class="instrument-btn" id="apkCompassReset">RESET</button></div></div>`;
    h+=`</div>`;

    // ===== 重要日期提醒：未来 7 天 + 昨天（没有临近日期时不占位，保持首页清爽） =====
    const impUp=Store.listImportant().map(it=>({it,d:daysUntil(it.date,it)})).filter(x=>x.d!==null&&x.d>=-1&&x.d<=7).sort((a,b)=>a.d-b.d);
    if(impUp.length){
      const dayTxt=d=>d===0?'今天':(d===1?'明天':(d===-1?'昨天':(d>0?d+'天后':'已过 '+(-d)+' 天')));
      h+=`<div class="card home-important-card rv d1">`;
      h+=`<h3>重要日期 <span class="h-sub">未来 7 天</span></h3>`;
      impUp.slice(0,3).forEach(({it,d})=>{
        const tag=it.lunar?(it.leap?' · 农历闰月':' · 农历'):'';
        const rep=it.repeat==='year'?' · 每年':'';
        h+=`<div class="important-item" data-important="${escAttr(it.id)}"><div><div class="ii-t">${esc(it.name)}</div><div class="ii-m">${esc(it.date)}${tag}${rep}${it.note?' · '+esc(it.note):''}</div></div><div class="ii-r ${d<=1?'urgent':''}">${dayTxt(d)}</div></div>`;
      });
      h+=`<div class="important-more" id="importantMore">管理全部重要日期 ›</div>`;
      h+=`</div>`;
    }

    // ===== 「此刻」黑金音板：干支/农历/时辰/节气/值神/宜忌 一体化 =====
    h+=`<div class="home-sec-head"><h3>此刻天时</h3><span>背景参考 · 不针对你的问题</span></div>`;
    h+=`<div class="now-card rv d1" id="nowCard">`;
    h+=`<div class="now-gz"><span class="stem">${bz.year.gz}</span><span class="stem">${bz.month.gz}</span><span class="stem">${bz.day.gz}</span><span class="stem">${bz.hour.gz}</span></div>`;
    h+=`<div class="now-grid">`;
    h+=`<div class="now-cell"><span class="k">农历</span><b>${lunarText}</b></div>`;
    h+=`<div class="now-cell"><span class="k">时辰</span><b>${sc.name} ${sc.range}</b></div>`;
    h+=`<div class="now-cell"><span class="k">节气</span><b>${jq.cur?jq.cur.name:'—'}→${jq.next?jq.next.name:'—'}</b></div>`;
    h+=`<div class="now-cell"><span class="k">值神</span><b>${zs.n}${zs.g?'（吉）':'（凶）'}</b></div>`;
    h+=`</div>`;
    h+=`<div class="now-yiji"><div class="yj-row"><span class="yj-t yi">宜</span><div class="yj-tags">${hl.yi.slice(0,5).map(y=>`<span>${y}</span>`).join('')}</div></div><div class="yj-row"><span class="yj-t ji">忌</span><div class="yj-tags">${hl.ji.slice(0,5).map(j=>`<span>${j}</span>`).join('')}</div></div></div>`;
    h+=`</div>`;

    // ===== 九宫飞星入口（迷你盘）：补上此前已实现但首页无入口的页面 =====
    h+=`<div class="card fx-entry-card rv d2">`;
    h+=`<h3>九宫飞星 <span class="h-sub">紫白飞星 · 流年方位</span></h3>`;
    h+=`<div id="fxMini">${fxMiniView(state.fxYear)}</div>`;
    h+=`<div class="important-more" id="btnFeixing">查看 ${state.fxYear} 年九宫飞星全盘 ›</div>`;
    h+=`</div>`;

    // ===== 此刻大六壬时课（背景参考，不是给你的答案） =====
    h+=`<div class="card now-ke rv d3">`;
    h+=`<div class="nk-top"><span class="nk-tag">此刻大六壬 · 传统倾向</span></div>`;
    h+=`<div class="nk-tend">${p.tendency}</div>`;
    h+=`<div class="nk-line">${p.state}</div>`;
    h+=`<div class="nk-acts"><div class="lab do"><span class="lk">宜</span><span class="lv">${p.doAct.slice(0,2).join(' / ')}</span></div><div class="lab dont"><span class="lk">忌</span><span class="lv">${p.dontAct.slice(0,2).join(' / ')}</span></div></div>`;
    h+=`<div class="shike-cmd nk-cmd"><button class="btn primary block" id="btnViewBoard">查看完整盘面 ›</button></div>`;
    h+=`</div>`;

    // ===== 此刻问对：解释这一课，不给结论 =====
    const rtTopics=AI.getRealtimeTopics();
    const rtQuick=Object.keys(rtTopics).map(k=>({key:k,label:k}));
    h+=`<div class="card rt-advisor">`;
    h+=`<h3>此刻问对 <span class="h-sub">解释术语与依据</span><span class="rt-live">● 在线</span></h3>`;
    h+=`<div class="ra-line">这一课的传统说法是「${p.tendency}」。你可以问它是什么意思、依据是什么、接下来该核实什么——它不替你下判断。</div>`;
    h+=`<div class="ra-acts"><button class="btn primary block" id="btnRtAsk">问这一课 ›</button></div>`;
    h+=`<div class="adv-quick">`;
    rtQuick.forEach(t=>{
      h+=`<button class="qchip" type="button" data-adv="${escAttr(t.key)}">${esc(t.label)}</button>`;
    });
    h+=`</div>`;
    h+=`<div class="section-note">AI 由云端模型生成，只做术语解释与追问整理，不给结论；不构成医疗、法律、投资建议。</div>`;
    h+=`</div>`;

    // ===== 我的命盘（八字 / 紫微 / 今日宜忌）=====
    h+=`<div class="card home-pal">`;
    h+=`<h3>命盘</h3>`;
    if(profileReady){
      const bDate=String(profile.birth).split('T')[0];
      h+=`<div class="hp-status">${esc(profile.nick||'我的命盘')} · ${profile.gender||'—'} · ${bDate}</div>`;
      h+=`<div class="hp-actions"><button class="btn" id="btnHomeBaZi">八字排盘</button><button class="btn" id="btnHomeZiWei">紫微斗数</button></div>`;
    }else{
      h+=`<div class="hp-status">填写出生日期后，可排八字 / 紫微命盘，用传统框架做自我觉察。</div>`;
      h+=`<div class="hp-actions"><button class="btn primary" id="btnEditProfile">填写出生信息</button></div>`;
    }
    h+=`<div class="hp-lite">今日宜忌<span class="pb2"><button id="btnGenDailyYiJi">生成 ›</button></span><span class="pb2"><button id="btnDailyYiJiAsk" class="hidden">追问 ›</button></span></div>`;
    h+=`<div id="dailyYiJiBody" class="dy-body"></div>`;
    h+=`</div>`;

    // ===== 合婚合盘入口 =====
    h+=`<div class="card home-hh">`;
    h+=`<h3>合婚合盘 <span class="h-sub">双人命盘 · 实时盘校验</span></h3>`;
    h+=`<div class="hp-status">用双方八字/紫微，加上当下的大六壬、塔罗等实时盘，看关系基础与走向。</div>`;
    h+=`<div class="hp-actions"><button class="btn primary" id="btnHehun">开始合婚分析 ›</button></div>`;
    h+=`</div>`;

    // ===== 最近问事 =====
    h+=`<div class="card"><h3>最近问事<span class="h-sub"><button class="btn-link" id="btnGoArchive" type="button">全部 ›</button></span></h3>`;
    if(recent.length){recent.forEach(c=>{
      const ds=window.XD?XD.dueState(c):{state:c.reviewed?'done':'wait',label:c.reviewed?'已复盘':'待复盘'};
      h+='<div class="recent-item" data-case="'+escAttr(c.id)+'" data-review="'+(c.reviewed?'1':'0')+'">'
        +'<div class="ri-main">'
        +'<div class="ri-t">'+esc(c.title)+'</div>'
        +'<div class="ri-m">'+esc(c.questionType)+' · '+esc(c.shushu)+' · '+fmtDate(new Date(c.createdAt))+'</div>'
        +'</div>'
        +'<div class="ri-r '+(c.reviewed?'':'ri-pending')+'">'+esc(ds.label)+'</div>'
        +'</div>';
    });}
    else h+=`<div class="empty"><div class="empty-ico">◦</div><div class="empty-t">还没有问事</div><div class="empty-d">在上面写下一个真实的处境，一课即成一条可复盘的档案。</div></div>`;
    h+=`</div>`;
    return h;
  }
  function bindHome(){
    // ===== 主行动：一句话 → 直接起课；问题卡是可选脚手架 =====
    const haInput=$('#homeAskInput'),haTip=$('#haTip'),haCard=$('#haCard'),haToggle=$('#btnHaCard');
    const haCollect=()=>{
      const card=XD.blankCard();
      if(haCard&&!haCard.classList.contains('hidden'))document.querySelectorAll('[data-ha]').forEach(i=>{card[i.dataset.ha]=String(i.value||'').trim();});
      return card;
    };
    const haShowTip=()=>{
      const t=(haInput&&haInput.value||'').trim();
      if(!haTip)return;
      if(!t){haTip.classList.add('hidden');haTip.innerHTML='';return;}
      const major=XD.topicHint(t),vague=XD.vagueReason(t);
      let html='';
      if(major)html+=`<div class="ha-tip-major"><b>${esc(major.tag)}</b>${esc(major.text)}</div>`;
      if(vague)html+=`<div class="ha-tip-rewrite">${esc(vague)}</div>`;
      haTip.innerHTML=html;haTip.classList.toggle('hidden',!html);
    };
    const haGo=()=>{
      const t=(haInput&&haInput.value||'').trim();
      if(!t){toast('先写一句你想问的事','err');if(haInput)haInput.focus();return;}
      quickCast(t,'其他',haCollect());
    };
    if(haInput){
      haInput.addEventListener('input',()=>{haInput.style.height='auto';haInput.style.height=Math.min(haInput.scrollHeight,150)+'px';haShowTip();});
      haInput.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();haGo();}});
    }
    if(haToggle)haToggle.onclick=()=>{
      const open=haCard.classList.contains('hidden');
      haCard.classList.toggle('hidden',!open);
      haToggle.setAttribute('aria-expanded',String(open));
      haToggle.textContent=open?'－ 收起问题卡':'＋ 问题卡';
      if(open){const f=haCard.querySelector('input');if(f)f.focus();}
    };
    const haGoBtn=$('#btnHaGo');if(haGoBtn)haGoBtn.onclick=haGo;
    const askMore=$('#btnAskMore');
    if(askMore)askMore.onclick=()=>{
      clearAskDraft();
      state.ask=newAsk();state.ask.step=1;state.tab='home';state.subPage='ask';renderTab();
      navEnter(()=>{state.subPage='';renderTab();},'askWizard');
    };
    const goArch=$('#btnGoArchive');if(goArch)goArch.onclick=()=>{state.tab='ask';state.subPage='';renderTab();};
    const haDue=$('#btnHaDue');if(haDue)haDue.onclick=()=>{state.tab='ask';state.subPage='';renderTab();};
    const apkSpin=$('#apkCompassSpin'),apkReset=$('#apkCompassReset');
    if(apkSpin)apkSpin.onclick=()=>{if(_apkCompass)_apkCompass.spin();};
    if(apkReset)apkReset.onclick=()=>{if(_apkCompass)_apkCompass.reset();};

    // 首页实时时钟：首次入场从 00:00 滚动到当前时刻，之后每秒刷新
    const homeClock=$('#homeClock');
    if(homeClock){
      const n0=new Date();
      const targetMin=n0.getHours()*60+n0.getMinutes();
      let clockCancel=countUp(homeClock,targetMin,{
        duration:1100,delay:120,
        format:v=>pad(Math.floor(v/60))+':'+pad(v%60)
      });
      const tick=()=>{
        const el2=$('#homeClock');
        if(el2){const n=new Date();el2.textContent=pad(n.getHours())+':'+pad(n.getMinutes());}
      };
      state.clockInterval=setInterval(tick,1000);
      // 1.2s 后由 tick 接管；此时取消入场动画，避免与 tick 争抢同一节点
      setTimeout(()=>{if(clockCancel)clockCancel();clockCancel=null;},1200);
    }
    // 九宫飞星入口（迷你盘卡片）
    const btnFeixing=$('#btnFeixing');
    if(btnFeixing)btnFeixing.onclick=()=>{state.subPage='feixing';renderTab();navEnter(()=>{state.subPage='';renderTab();},'feixing');};
    // 合婚合盘入口
    const btnHehun=$('#btnHehun');
    if(btnHehun)btnHehun.onclick=()=>{openHehun();};
    $('#btnViewBoard').onclick=()=>{
      const comp=computeDaliuren(new Date(),state.ask&&state.ask.bg.questionType||'其他');
      state.currentKe=comp;showDaliurenBoard(comp);
    };
    // 实时决策顾问入口：主按钮开默认议题，chip 直达预设议题
    const btnRtAsk=$('#btnRtAsk');
    if(btnRtAsk)btnRtAsk.onclick=()=>openRealtimeAdvisor();
    document.querySelectorAll('[data-adv]').forEach(e=>e.onclick=()=>openRealtimeAdvisor(e.dataset.adv));
    // 首页实时起课：点击法门查看完整盘面（复用首页同刻结果，保证对比一致）
    document.querySelectorAll('[data-rt]').forEach(e=>e.onclick=async()=>{
      const name=e.dataset.rt;
      // 依赖大库的法门：确保库就绪后按同刻重新计算（渲染时库可能尚未加载）
      const needVendor=window.Vendor&&Vendor.METHOD_DEPS[name]&&Vendor.METHOD_DEPS[name].some(k=>!Vendor.loaded(k));
      if(needVendor)await ensureVendorsFor([name]);
      let r=state.rtResults&&state.rtResults[name];
      if(needVendor&&(!r||r.error||(r.result&&r.result.error))){
        r=computeRtItem(name);
        if(r&&r.plain&&!r.error){state.rtResults[name]=r;}
      }
      if(!r||(r.error&&!r.plain)){toast(name+' 暂不可用');return;}
      if(name==='大六壬'){
        // 大六壬走专用盘面（ke 结构），其它法门走统一 shushu 盘面
        if(r.ke)state.currentKe=r;
        showDaliurenBoard(state.currentKe||r);
      }else{
        showShuShuBoard(r);
      }
    });
    document.querySelectorAll('.qa-item').forEach(e=>e.onclick=()=>{
      clearAskDraft();
      state.ask=newAsk();state.ask.bg.questionType=e.dataset.type;state.ask.step=2;state.tab='home';state.subPage='ask';renderTab();
    });
    // 命理排盘快捷入口
    const btnHomeBaZi=$('#btnHomeBaZi'),btnHomeZiWei=$('#btnHomeZiWei');
    if(btnHomeBaZi)btnHomeBaZi.onclick=()=>{
      const profile=Store.getProfile();
      if(!profile||!profile.birth){toast('请先填写出生信息','err');state.tab='me';renderTab();return;}
      const b=birthFromProfile(profile);
      const d=resolveBirthDate(b);
      const res=ShuShu.baZiByBirth?ShuShu.baZiByBirth({date:d,gender:b.gender,place:b.place,zhenTaiyang:b.zhenTaiyang,unknownHour:b.unknownHour}):null;
      if(!res){toast('八字排盘失败');return;}
      showShuShuBoard(res);
    };
    if(btnHomeZiWei)btnHomeZiWei.onclick=async()=>{
      const profile=Store.getProfile();
      if(!profile||!profile.birth){toast('请先填写出生信息','err');state.tab='me';renderTab();return;}
      await ensureVendorsFor('紫微斗数');
      const b=birthFromProfile(profile);
      const d=resolveBirthDate(b);
      const res=ShuShu.ziWeiDouShu?ShuShu.ziWeiDouShu({date:d,gender:b.gender,place:b.place,longitude:b.longitude,zhenTaiyang:b.zhenTaiyang}):null;
      if(!res){toast('紫微排盘失败');return;}
      showShuShuBoard(res);
    };
    // 编辑个人信息
    const btnEditProfile=$('#btnEditProfile');
    if(btnEditProfile)btnEditProfile.onclick=()=>{state.tab='me';renderTab();setTimeout(()=>{const c=$('.me-profile');if(c&&c.scrollIntoView)c.scrollIntoView({behavior:'smooth',block:'center'});},60);};
    // 今日宜忌
    const btnGenDailyYiJi=$('#btnGenDailyYiJi');
    if(btnGenDailyYiJi)btnGenDailyYiJi.onclick=()=>genDailyYiJi();
    const btnDailyYiJiAsk=$('#btnDailyYiJiAsk');
    if(btnDailyYiJiAsk)btnDailyYiJiAsk.onclick=()=>openDailyYiJiChat();
    // 命理趣玩
    document.querySelectorAll('.game-item').forEach(e=>e.onclick=()=>openFortuneGame(e.dataset.game));
    document.querySelectorAll('[data-case]').forEach(e=>e.onclick=()=>{state.viewCaseId=e.dataset.case;state.tab='me';state.subPage='case';renderTab();setTimeout(openCaseDetail,30);});
    document.querySelectorAll('[data-review]').forEach(e=>e.onclick=()=>{state.viewCaseId=e.dataset.review;state.tab='me';state.subPage='case';renderTab();setTimeout(()=>openReview(e.dataset.review),30);});
    // 重要日期管理入口：管理页属于「我的」Tab 的子页，必须同时切 tab 才会被 renderTab 渲染
    const importantMore=$('#importantMore');
    if(importantMore)importantMore.onclick=()=>{state.tab='me';state.subPage='important';renderTab();};
    document.querySelectorAll('[data-important]').forEach(e=>e.onclick=()=>{
      const id=e.dataset.important;
      const it=Store.getImportant(id);
      if(it){
        const dateLabel=it.lunar?('农历 '+esc(it.date)):esc(it.date);
        modal('重要日期',`<div class="detail-row"><span class="dk">名称</span><span>${esc(it.name)}</span></div><div class="detail-row"><span class="dk">日期</span><span>${dateLabel}${it.repeat==='year'?'（每年重复）':''}</span></div><div class="detail-row"><span class="dk">备注</span><span>${esc(it.note||'—')}</span></div>`,null,true,'关闭');
      }
    });
  }

  // ================= 问事向导 =================
  function newAsk(){return{step:1,bg:{questionType:'',title:'',desc:'',mood:'',urgent:'',hasOption:false,optA:'',optB:'',persons:'',other:'',adviceType:[]},method:'auto',methodTime:'',methodInput:'',shushu:['大六壬'],extra:{birth:{gender:'',calendar:'solar',date:'',hour:'',unknownHour:false,place:'',longitude:null,zhenTaiyang:false},liuyao:{mode:'manual',yaos:[],manualStr:''},meihua:{mode:'time',input:''},tarot:{spread:'three'},xiaoliuren:{topic:''}},computed:null};}

  // ---------- 问事向导草稿 ----------
  // 四步向导中途退出（返回、切 Tab、App 被系统回收）此前会丢光已填内容。
  // 这里把第 1~4 步的输入存一份草稿，重进问事时续上；结果页/快速起课/占位态不存。
  const ASK_DRAFT_KEY='xuanjue_ask_draft';
  const ASK_DRAFT_TTL=7*86400000;
  function saveAskDraft(){
    try{
      const a=state.ask;
      if(!a||a._placeholder||a._quick||a._shushuOnly||!(a.step>=1&&a.step<=4))return;
      localStorage.setItem(ASK_DRAFT_KEY,JSON.stringify({
        v:1,at:Date.now(),step:a.step,
        bg:{questionType:String(a.bg.questionType||''),title:String(a.bg.title||''),desc:String(a.bg.desc||''),
            mood:String(a.bg.mood||''),urgent:String(a.bg.urgent||''),hasOption:!!a.bg.hasOption,
            optA:String(a.bg.optA||''),optB:String(a.bg.optB||''),persons:String(a.bg.persons||''),
            other:String(a.bg.other||''),adviceType:Array.isArray(a.bg.adviceType)?a.bg.adviceType.map(String):[]},
        method:String(a.method||'auto'),methodTime:String(a.methodTime||''),methodInput:String(a.methodInput||''),
        shushu:Array.isArray(a.shushu)&&a.shushu.length?a.shushu.map(String):['大六壬'],
        extra:{birth:a.extra.birth,liuyao:a.extra.liuyao,meihua:a.extra.meihua,tarot:a.extra.tarot,xiaoliuren:a.extra.xiaoliuren}
      }));
    }catch(e){}
  }
  function loadAskDraft(){
    try{
      const raw=localStorage.getItem(ASK_DRAFT_KEY);if(!raw)return null;
      const d=JSON.parse(raw);
      if(!d||d.v!==1||!(d.step>=1&&d.step<=4)||!d.bg)return null;
      if(Date.now()-(Number(d.at)||0)>ASK_DRAFT_TTL)return null;
      const a=newAsk();
      a.step=d.step;
      Object.keys(a.bg).forEach(k=>{
        const v=d.bg[k];
        if(k==='adviceType'){if(Array.isArray(v))a.bg.adviceType=v.map(String);return;}
        if(k==='hasOption'){a.bg.hasOption=!!v;return;}
        if(typeof v==='string')a.bg[k]=v;
      });
      if(['auto','manual','time','number'].includes(d.method))a.method=d.method;
      a.methodTime=String(d.methodTime||'');
      a.methodInput=String(d.methodInput||'');
      if(Array.isArray(d.shushu)&&d.shushu.length)a.shushu=d.shushu.map(String);
      ['birth','liuyao','meihua','tarot','xiaoliuren'].forEach(k=>{
        const src=d.extra&&d.extra[k];
        if(src&&typeof src==='object'&&!Array.isArray(src)){
          Object.keys(a.extra[k]).forEach(f=>{if(src[f]!==undefined&&typeof src[f]===typeof a.extra[k][f])a.extra[k][f]=src[f];});
        }
      });
      return a;
    }catch(e){return null;}
  }
  function clearAskDraft(){try{localStorage.removeItem(ASK_DRAFT_KEY);}catch(e){}}
  const TYPES=['感情关系','事业合作','学习考试','出行移动','签约交易','人际沟通','财务决策','健康倾向','失物寻找','二选一决策','其他'];
  // 首页快签方向：取最高频的几类，避免一屏铺满
  const QUICK_TOPICS=['感情关系','事业合作','财务决策','二选一决策','出行移动','其他'];
  const QIKE_METHODS=[['auto','当前时间自动起课'],['manual','手动选择时间'],['random','随机起卦'],['number','数字起卦'],['hanzi','汉字起卦'],['coin','硬币起卦'],['baoshu','报数起卦']];
  const SHU_PRESET=['大六壬','六爻','梅花易数','小六壬','塔罗','八字','紫微斗数','奇门遁甲'];
  const INFO_SHU=['六爻','梅花易数','小六壬','塔罗','八字','紫微斗数','奇门遁甲'];
  const REALTIME_SHU=['大六壬','六爻','梅花易数','小六壬','塔罗','奇门遁甲'];
  const BIRTH_SHU=['八字','紫微斗数'];
  const LIUYAO_MODES=[['manual','手动六次摇卦'],['auto','一键摇六爻'],['time','时间起卦'],['input','手动输入爻象']];
  const MEIHUA_MODES=[['time','时间起卦'],['number','报数起卦'],['hanzi','汉字起卦'],['random','随机起卦']];
  const TAROT_SPREADS=[['single','单张'],['three','三张'],['relation','关系'],['choice','二选一'],['celtic','凯尔特十字']];
  const XLR_TOPICS=['求财','谋事','感情','出行','失物','等待消息','疾病倾向','人际沟通','其他'];
  const MOODS=['平静','焦虑','急切','犹豫','愤怒','期待','低落','迷茫'];
  const URGENT=['立即','今日','本周','不急'];
  // 问题类型 → 推荐术数（选类型时自动预选，可在术数步骤调整）
  const TYPE_SHU_MAP={
    '感情关系':['大六壬','六爻'],
    '事业合作':['大六壬','八字'],
    '学习考试':['梅花易数','八字'],
    '出行移动':['大六壬','小六壬'],
    '签约交易':['大六壬','六爻'],
    '人际沟通':['小六壬','塔罗'],
    '财务决策':['大六壬','六爻'],
    '健康倾向':['八字','大六壬'],
    '失物寻找':['大六壬','六爻','梅花易数'],
    '二选一决策':['六爻','塔罗'],
    '其他':['大六壬']
  };
  function recShuFor(type){return TYPE_SHU_MAP[type]||['大六壬'];}
  // 快签：由首页直接以「此刻时课」起大六壬并落到结果页，跳过向导逐项填写。
  // 标记 _quick 让结果页的返回键回到首页、重新起课按当前时间重算。
  function quickCast(title,type,card){
    haptic(12);
    const a=newAsk();
    a.bg.questionType=type||'其他';
    a.bg.title=String(title||'').trim()||type||'此刻问事';
    a.bg.desc=String(title||'').trim();
    a.card=card||XD.blankCard();
    a.shushu=['大六壬'];
    a.method='auto';
    a._quick=true;
    a.computed=computeAskResult(a);
    a.step=5;
    state.currentKe=a.computed.comp;
    state.ask=a;
    // 结果作为「问事」Tab 的子页呈现，返回即回首页
    state.tab='home';state.subPage='ask';
    renderTab();
    navEnter(()=>{state.ask=null;state.subPage='';renderTab();},'quickCast');
  }

  function pageAsk(){
    const a=state.ask;const s=a.step;
    const isPlaceholder=a._placeholder;
    let steps='';
    if(!isPlaceholder && s!==5){
      for(let i=1;i<=5;i++){const cls=i<s?'done':(i===s?'cur':'');const wrap=i===s?'cur':(i<s?'done':'');steps+=`<div class="step-wrap ${wrap}"><div class="step-dot ${cls}">${i<s?'✓':i}</div><div class="stt">${['类型','背景','术数','信息','结果'][i-1]}</div></div>`;}
    }
    let body='';
    if(s===1)body=askStep1(a);
    else if(s===2)body=askStep2(a);
    else if(s===3)body=askStep3(a);
    else if(s===4)body=askStep4(a);
    else if(s===5)body=askStep5(a);
    // 顶部退出/重试条（结果页或盘面入口）
    let topbar='';
    if(s===5||isPlaceholder){
      const isQuick=!!a._quick;
      const backLabel=isPlaceholder?'返回盘面':(isQuick?'返回首页':'返回问事');
      const titleText=isPlaceholder?(state.ask._boardTitle||'盘面'):'问事 · 结果';
      topbar=`<div class="dl-topbar">
        <button class="dl-back" id="btnDlBack">‹ ${backLabel}</button>
        <div class="dl-title">${titleText}</div>
        <button class="dl-retry" id="btnDlRetry">重新起课</button>
      </div>`;
    }
    const pageCls='page-ask'+(s===5?' step5':'')+(isPlaceholder?' placeholder':'');
    const stepsCls=(!isPlaceholder && s!==5)?' steps s'+s:'steps';
    return `<div class="${pageCls}">${topbar}<div class="phead"><div class="ptitle">问事</div></div><div class="card"><div class="${stepsCls}">${steps}</div>${body}</div></div>`;
  }
  function askStep1(a){
    let h='<div class="field"><label>选择问题类型</label><div class="chips tiles">';
    h+=TYPES.map(t=>`<span class="chip ${a.bg.questionType===t?'on':''}" data-type="${t}">${t}</span>`).join('');
    h+='</div></div>';
    if(a.bg.questionType){
      const rec=recShuFor(a.bg.questionType);
      h+=`<div class="section-note">已推荐主术数「${rec[0]}」，另可搭配：${rec.slice(1).join(' · ')||'—'}（下一步可调整）</div>`;
    }
    h+=`<button class="btn primary block" id="nextStep" ${a.bg.questionType?'':'disabled'}>下一步</button>`;
    return h;
  }
  function askStep2(a){
    const b=a.bg;
    const moreOpen=a._moreOpen;
    const hasMore=!!(b.mood||b.urgent||b.hasOption||b.persons||b.other||b.adviceType.length);
    let h='';
    h+=`<div class="field"><label>问题标题 <span class="req">*</span></label><input type="text" id="fTitle" value="${escAttr(b.title)}" placeholder="如：这段关系要不要继续"></div>`;
    h+=`<div class="field"><label>问题描述</label><textarea id="fDesc" placeholder="补充背景…">${esc(b.desc)}</textarea></div>`;
    h+=`<div class="switch"><span>更多背景（可选）${hasMore?' · 已填写':''}</span><input type="checkbox" id="fMore" ${moreOpen?'checked':''}></div>`;
    h+=`<div id="moreBox" class="${moreOpen?'':'hidden'}">`;
    h+=`<div class="field"><label>当前情绪</label><div class="chips">${MOODS.map(m=>`<span class="chip ${b.mood===m?'on':''}" data-mood="${m}">${m}</span>`).join('')}</div></div>`;
    h+=`<div class="field"><label>紧急程度</label><div class="chips">${URGENT.map(u=>`<span class="chip ${b.urgent===u?'on':''}" data-urgent="${u}">${u}</span>`).join('')}</div></div>`;
    h+=`<div class="switch"><span>是否有明确选项</span><input type="checkbox" id="fHasOpt" ${b.hasOption?'checked':''}></div>`;
    h+=`<div id="optBox" class="${b.hasOption?'':'hidden'}"><div class="field"><label>选项 A</label><input type="text" id="fOptA" value="${escAttr(b.optA)}"></div><div class="field"><label>选项 B</label><input type="text" id="fOptB" value="${escAttr(b.optB)}"></div></div>`;
    h+=`<div class="field"><label>涉及人物</label><input type="text" id="fPersons" value="${escAttr(b.persons)}" placeholder="如：伴侣/同事"></div>`;
    h+=`<div class="field"><label>对方信息（可选，用于合盘）</label><input type="text" id="fOther" value="${escAttr(b.other)}" placeholder="出生日期时间"></div>`;
    h+=`<div class="field"><label>希望得到的建议类型</label><div class="chips">${['行动建议','风险提示','关系建议','时机建议'].map(t=>`<span class="chip ${b.adviceType.includes(t)?'on':''}" data-adv="${t}">${t}</span>`).join('')}</div></div>`;
    h+=`</div>`;
    h+=`<div class="shike-cmd"><button class="btn ghost" id="prevStep">上一步</button><button class="btn primary" id="nextStep">下一步</button></div>`;
    return h;
  }
  function askStep3(a){
    const rec=recShuFor(a.bg.questionType);
    const chip=s=>`<span class="chip ${a.shushu.includes(s)?'on':''}" data-shu="${s}">${s}${rec.includes(s)?'<i class="rec">荐</i>':''}</span>`;
    let h='';
    h+=`<div class="step-section"><div class="step-section-title">实时起课 · 当下时课</div><div class="step-section-desc">基于当前时间起卦/起课，适合具体事项的短期决策</div><div class="chips tiles">`;
    h+=REALTIME_SHU.map(chip).join('');
    h+=`</div></div>`;
    h+=`<div class="step-section"><div class="step-section-title">命理排盘 · 终身命理</div><div class="step-section-desc">基于出生日期排盘，适合分析个人长期运势与趋吉避凶</div><div class="chips tiles">`;
    h+=BIRTH_SHU.map(chip).join('');
    h+=`</div></div>`;
    const isDl=a.shushu.includes('大六壬');
    if(isDl){
      h+=`<div class="field"><label>大六壬起课方式</label><div class="chips">`;
      h+=QIKE_METHODS.map(m=>`<span class="chip ${a.method===m[0]?'on':''}" data-qike-method="${m[0]}">${m[1]}</span>`).join('');
      h+=`</div></div>`;
      if(a.method==='manual')h+=`<div class="field"><label>起课时间</label><input type="datetime-local" id="fTime" value="${escAttr(a.methodTime||fmtLocalDT(new Date()))}"></div>`;
      if(['number','baoshu'].includes(a.method))h+=`<div class="field"><label>输入数字（多个用逗号）</label><input type="text" id="fNum" value="${escAttr(a.methodInput)}" placeholder="如 3,8"></div>`;
      if(a.method==='hanzi')h+=`<div class="field"><label>输入汉字</label><input type="text" id="fHan" value="${escAttr(a.methodInput)}" placeholder="如 玄"></div>`;
      h+=`<div class="section-note">说明：大六壬以时间起课，数字/汉字/硬币方式将折算为占时。</div>`;
    }
    h+=`<div class="shike-cmd"><button class="btn ghost" id="prevStep">上一步</button><button class="btn primary" id="nextStep">${a.shushu.some(s=>INFO_SHU.includes(s))?'下一步':'生成结果'}</button></div>`;
    return h;
  }
  function askStep4(a){
    const selected=a.shushu;
    let h='';
    if(selected.includes('八字')||selected.includes('紫微斗数'))h+=renderBirthForm(a.extra.birth,'八字、紫微斗数');
    if(selected.includes('六爻'))h+=renderLiuYaoForm(a.extra.liuyao);
    if(selected.includes('小六壬'))h+=renderXiaoLiuRenForm(a.extra.xiaoliuren);
    if(selected.includes('梅花易数'))h+=renderMeiHuaForm(a.extra.meihua);
    if(selected.includes('塔罗'))h+=renderTarotForm(a.extra.tarot);
    if(!h)h='<div class="section-note">所选术数无需补充信息，可直接生成结果。</div>';
    h+=`<div class="shike-cmd"><button class="btn ghost" id="prevStep">上一步</button><button class="btn primary" id="nextStep">生成结果</button></div>`;
    return h;
  }
  function askStep5(a){return renderResult(a);}
  // ---------- step4 各术数信息补充表单 ----------
  // 用个人信息预填八字出生信息
  function fillBirthFromProfile(b){
    if(!b||b.date)return b; // 已有日期不再覆盖
    const p=Store.getProfile();
    if(!p||(!p.birth&&!p.gender&&!p.place&&!p.nianming))return b;
    // 个人信息中的 birth 是 datetime-local 字符串，拆成 date + hour
    if(p.birth){
      const parts=String(p.birth).split('T');
      if(parts.length>=2){b.date=parts[0];b.hour=parts[1];}
      else{b.date=p.birth;}
    }
    if(p.gender)b.gender=p.gender;
    if(p.place)b.place=p.place;
    if(p.nianming&&!b.nianming)b.nianming=p.nianming;
    return b;
  }
  // 用个人信息构造排盘出生信息（datetime-local → date + hour）
  // 真太阳时与经度必须按实际值透传：此前硬编码 zhenTaiyang:false、不传经度，
  // 「我的 → 术数偏好 → 八字真太阳时」与出生地经度对命理排盘完全无效（死开关）。
  function birthFromProfile(profile){
    const s=Store.getSettings();
    const zhen=(profile&&profile.zhenTaiyang!==undefined)?!!profile.zhenTaiyang:!!s.zhenTaiyang;
    let lng=(profile&&typeof profile.longitude==='number'&&isFinite(profile.longitude))?profile.longitude:null;
    // 城市表已加载时按出生地匹配经度；未加载则留 null，由引擎按地点文本兜底解析
    if(lng==null&&profile&&profile.place&&_cityIndex)lng=resolveLongitude(profile.place,_cityIndex);
    return {calendar:'solar',date:String(profile.birth).split('T')[0],hour:String(profile.birth).split('T')[1]||'',gender:profile.gender,place:profile.place,longitude:lng,zhenTaiyang:zhen,unknownHour:false};
  }
  // 八字案例保存后，把 birth 信息回写到个人信息（若 profile 对应字段为空）
  function syncProfileFromBirth(b){
    if(!b||!b.date)return;
    const p=Store.getProfile();
    const updates={};
    if(b.date){
      const hourStr=b.hour||'00:00';
      const nextBirth=b.date+'T'+hourStr;
      if(!p.birth||p.birth!==nextBirth)updates.birth=nextBirth;
    }
    if(b.gender&&p.gender!==b.gender)updates.gender=b.gender;
    if(b.place&&p.place!==b.place)updates.place=b.place;
    if(b.nianming&&p.nianming!==b.nianming)updates.nianming=b.nianming;
    if(Object.keys(updates).length>0)Store.setProfile(updates);
  }
  // ===== 出生地经度索引（真太阳时校正的分母，懒加载 data/ziwei/cities.json）=====
  // 只在打开出生地表单时才拉这份 19KB 数据，不占首屏。
  let _cityIndex=null;
  function ensureCityIndex(){
    if(_cityIndex)return Promise.resolve(_cityIndex);
    if(!window.ZiweiSolar||!global.ZiweiSolar.loadCities)return Promise.resolve([]);
    try{
      return global.ZiweiSolar.loadCities().then(function(data){
        const out=[];
        (data.provinces||[]).forEach(function(p){(p.cities||[]).forEach(function(c){out.push({name:c.name,province:p.name,longitude:c.longitude});});});
        (data.extra||[]).forEach(function(c){out.push({name:c.name,province:'',longitude:c.longitude});});
        _cityIndex=out;return out;
      }).catch(function(){return [];});
    }catch(_e){return Promise.resolve([]);}
  }
  // 城市名 → 经度：先精确（忽略「市/省/县/区」后缀），再双向包含，取最长匹配（「北京朝阳」应命中北京而非朝阳区外的同名地）
  function resolveLongitude(placeText,list){
    if(!placeText||!list||!list.length)return null;
    const raw=String(placeText).trim();
    const norm=raw.replace(/[市省县区]$/,'');
    if(!norm)return null;
    let hit=list.find(function(c){return c.name===raw;})
      ||list.find(function(c){return c.name.replace(/[市省县区]$/,'')===norm;});
    if(!hit){
      const cands=list.filter(function(c){return c.name.indexOf(norm)>=0||norm.indexOf(c.name.replace(/[市省县区]$/,''))>=0;});
      if(cands.length){cands.sort(function(a,b){return b.name.length-a.name.length;});hit=cands[0];}
    }
    return hit&&typeof hit.longitude==='number'?hit.longitude:null;
  }
  function renderBirthForm(b,title){
    fillBirthFromProfile(b);
    let h=`<div class="card"><h3>${title||'八字 · 出生信息'}</h3>`;
    h+=`<div class="field"><label>性别</label><div class="chips">${['男','女'].map(g=>`<span class="chip ${b.gender===g?'on':''}" data-birth-gender="${g}">${g}</span>`).join('')}</div></div>`;
    h+=`<div class="field"><label>历法</label><div class="chips">${[['solar','公历'],['lunar','农历']].map(m=>`<span class="chip ${b.calendar===m[0]?'on':''}" data-birth-calendar="${m[0]}">${m[1]}</span>`).join('')}</div></div>`;
    h+=renderDateTimePicker('fBirthDate','fBirthHour',b.date,b.hour,b.unknownHour);
    h+=`<div class="switch"><span>时辰未知</span><input type="checkbox" id="fBirthUnknownHour" ${b.unknownHour?'checked':''}></div>`;
    h+=`<div class="field"><label>出生地点</label><input type="text" id="fBirthPlace" list="zwCityList" autocomplete="off" value="${esc(b.place||'')}" placeholder="如 北京市（用于真太阳时校正）"><datalist id="zwCityList"></datalist><div class="field-hint" id="fBirthPlaceHint">${b.longitude!=null?('经度 '+Number(b.longitude).toFixed(2)+'°E'):'输入城市可直接匹配经度，全国 484 城已收录'}</div></div>`;
    h+=`<div class="switch"><span>使用真太阳时</span><input type="checkbox" id="fBirthZhenTaiyang" ${b.zhenTaiyang?'checked':''}></div>`;
    h+=`<div class="section-note">提示：可在「我的-个人信息」中预填出生时间，问事时会自动带入。</div>`;
    h+=`</div>`;
    return h;
  }
  // ===== 滚轮式日期时间选择器（年/月/日/时 四列独立滚轮，支持触摸滑动+按钮微调）=====
  // 保留隐藏的真实 input（持有 .value 并触发 change），确保与现有 collectStep4/bindStep4 读取逻辑兼容
  const DTP_ITEM_H=36;            // 单项高度（px）
  const DTP_YEAR_MIN=1900, DTP_YEAR_MAX=new Date().getFullYear()+1;
  // 解析 YYYY-MM-DD 与 HH:MM
  function dtpParse(dateStr,hourStr){
    let y=1990,mo=1,d=1,h=12,mi=0;
    if(dateStr){
      const p=dateStr.split('-');
      if(p.length>=3){y=parseInt(p[0])||1990;mo=parseInt(p[1])||1;d=parseInt(p[2])||1;}
    }
    if(hourStr){
      const p=hourStr.split(':');
      if(p.length>=2){h=parseInt(p[0])||0;mi=parseInt(p[1])||0;}
    }
    return{y,mo,d,h,mi};
  }
  function dtpPad(n){return n<10?'0'+n:''+n;}
  function dtpDateStr(v){return dtpPad(v.y)+'-'+dtpPad(v.mo)+'-'+dtpPad(v.d);}
  function dtpHourStr(v){return dtpPad(v.h)+':'+dtpPad(v.mi);}
  function dtpDaysInMonth(y,mo){return new Date(y,mo,0).getDate();}
  function dtpClampDay(v){const max=dtpDaysInMonth(v.y,v.mo);if(v.d>max)v.d=max;return v;}
  function renderDateTimePicker(dateId,hourId,dateVal,hourVal,unknownHour){
    const v=dtpParse(dateVal,hourVal);
    // 隐藏的真实 input（持有 value，供 collectStep4 读取）
    let h=`<input type="hidden" id="${dateId}" value="${dateVal||''}">`;
    h+=`<input type="hidden" id="${hourId}" value="${hourVal||''}">`;
    h+=`<div class="dtp ${unknownHour?'dtp-hour-off':''}" data-dtp="${dateId}|${hourId}">`;
    h+=`<div class="dtp-row">`;
    // 年（含快速输入与长按加速）
    h+=`<div class="dtp-col dtp-col-year" data-dtp-col="y">
      <button class="dtp-btn dtp-btn-y" data-dtp-adj="y,-1" type="button" data-hold-fast="1">−</button>
      <div class="dtp-viewport" data-dtp-vp="y"><ul class="dtp-list"></ul></div>
      <button class="dtp-btn dtp-btn-y" data-dtp-adj="y,1" type="button" data-hold-fast="1">+</button>
      <div class="dtp-col-lbl"><span class="dtp-y-edit" data-dtp-y-edit>年</span></div>
    </div>`;
    // 月
    h+=`<div class="dtp-col" data-dtp-col="mo">
      <button class="dtp-btn" data-dtp-adj="mo,-1" type="button">−</button>
      <div class="dtp-viewport" data-dtp-vp="mo"><ul class="dtp-list"></ul></div>
      <button class="dtp-btn" data-dtp-adj="mo,1" type="button">+</button>
      <div class="dtp-col-lbl">月</div>
    </div>`;
    // 日
    h+=`<div class="dtp-col" data-dtp-col="d">
      <button class="dtp-btn" data-dtp-adj="d,-1" type="button">−</button>
      <div class="dtp-viewport" data-dtp-vp="d"><ul class="dtp-list"></ul></div>
      <button class="dtp-btn" data-dtp-adj="d,1" type="button">+</button>
      <div class="dtp-col-lbl">日</div>
    </div>`;
    // 时
    h+=`<div class="dtp-col dtp-col-hour" data-dtp-col="h">
      <button class="dtp-btn" data-dtp-adj="h,-1" type="button">−</button>
      <div class="dtp-viewport" data-dtp-vp="h"><ul class="dtp-list"></ul></div>
      <button class="dtp-btn" data-dtp-adj="h,1" type="button">+</button>
      <div class="dtp-col-lbl">时</div>
    </div>`;
    // 分
    h+=`<div class="dtp-col dtp-col-min" data-dtp-col="mi">
      <button class="dtp-btn" data-dtp-adj="mi,-1" type="button">−</button>
      <div class="dtp-viewport" data-dtp-vp="mi"><ul class="dtp-list"></ul></div>
      <button class="dtp-btn" data-dtp-adj="mi,1" type="button">+</button>
      <div class="dtp-col-lbl">分</div>
    </div>`;
    h+=`</div></div>`;
    // 把初始值存到 dataset，bind 时读取
    h+=`<script class="dtp-init" data-y="${v.y}" data-mo="${v.mo}" data-d="${v.d}" data-h="${v.h}" data-mi="${v.mi}"></script>`;
    return h;
  }
  // 生成某列的选项列表
  function dtpGenItems(col,v){
    const items=[];
    if(col==='y'){
      for(let i=DTP_YEAR_MIN;i<=DTP_YEAR_MAX;i++)items.push(i);
    }else if(col==='mo'){
      for(let i=1;i<=12;i++)items.push(i);
    }else if(col==='d'){
      const max=dtpDaysInMonth(v.y,v.mo);
      for(let i=1;i<=max;i++)items.push(i);
    }else if(col==='h'){
      for(let i=0;i<24;i++)items.push(i);
    }else if(col==='mi'){
      for(let i=0;i<60;i++)items.push(i);
    }
    return items;
  }
  // 渲染某列的 ul 内容
  function dtpRenderCol(vp,col,v){
    const ul=vp.querySelector('.dtp-list');
    if(!ul)return;
    const items=dtpGenItems(col,v);
    const cur=v[col];
    ul.innerHTML=items.map(n=>`<li class="dtp-item${n===cur?' sel':''}" data-v="${n}">${n}</li>`).join('');
    const idx=items.indexOf(cur);
    if(idx>=0){
      ul.style.transform=`translateY(${DTP_ITEM_H*2 - idx*DTP_ITEM_H}px)`;
    }
  }
  // 同步隐藏 input 的 value
  function dtpSyncInputs(root,v){
    const dateId=root.dataset.dtp.split('|')[0];
    const hourId=root.dataset.dtp.split('|')[1];
    const dateInp=document.getElementById(dateId);
    const hourInp=document.getElementById(hourId);
    if(dateInp){dateInp.value=dtpDateStr(v);dateInp.dispatchEvent(new Event('change',{bubbles:true}));}
    if(hourInp){hourInp.value=dtpHourStr(v);hourInp.dispatchEvent(new Event('change',{bubbles:true}));}
  }
  // 绑定单个滚轮列的触摸滑动 + 惯性
  function dtpBindCol(root,col,v,getV,setV){
    const vp=root.querySelector(`[data-dtp-vp="${col}"]`);
    if(!vp)return;
    dtpRenderCol(vp,col,v);
    let startY=0,startTrans=0,curTrans=0,dragging=false,lastY=0,lastT=0,vel=0,rafId=null;
    function getTrans(){const m=(ul().style.transform||'').match(/-?\d+\.?\d*/);return m?parseFloat(m[0]):0;}
    function ul(){return vp.querySelector('.dtp-list');}
    function setTrans(t){ul().style.transform=`translateY(${t}px)`;}
    function maxIdx(){return dtpGenItems(col,getV()).length-1;}
    function snap(trans,animate){
      // 计算最近的项索引
      const idx=Math.round((DTP_ITEM_H*2 - trans)/DTP_ITEM_H);
      const ci=Math.max(0,Math.min(maxIdx(),idx));
      const target=DTP_ITEM_H*2 - ci*DTP_ITEM_H;
      if(animate){
        ul().style.transition='transform .25s cubic-bezier(.2,.8,.2,1)';
      }else{
        ul().style.transition='';
      }
      setTrans(target);
      // 更新选中值
      const items=dtpGenItems(col,getV());
      const newVal=items[ci];
      if(getV()[col]!==newVal){
        const nv=Object.assign({},getV());
        nv[col]=newVal;
        if(col==='y'||col==='mo'){
          // 年/月变化需重算日的最大值并钳制
          dtpClampDay(nv);
          setV(nv);
          // 日列需重新渲染
          const dVp=root.querySelector('[data-dtp-vp="d"]');
          if(dVp)dtpRenderCol(dVp,'d',nv);
        }else{
          setV(nv);
        }
        dtpSyncInputs(root,getV());
        // 更新 sel 样式
        ul().querySelectorAll('.dtp-item').forEach(li=>{
          li.classList.toggle('sel',parseInt(li.dataset.v)===newVal);
        });
      }
      // 动画结束后清除 transition
      if(animate){
        clearTimeout(dtpBindCol._t);
        dtpBindCol._t=setTimeout(()=>{ul().style.transition='';},280);
      }
    }
    function onMove(e){
      if(!dragging)return;
      const cy=e.touches?e.touches[0].clientY:e.clientY;
      let dy=cy-startY;
      curTrans=startTrans+dy;
      // 边界阻尼
      const maxUp=DTP_ITEM_H*2; // 第一项
      const maxDown=DTP_ITEM_H*2 - maxIdx()*DTP_ITEM_H; // 最后一项
      if(curTrans>maxUp)curTrans=maxUp+(curTrans-maxUp)*0.3;
      if(curTrans<maxDown)curTrans=maxDown+(curTrans-maxDown)*0.3;
      setTrans(curTrans);
      // 速度计算
      const now=Date.now();
      if(now-lastT>0){vel=(cy-lastY)/((now-lastT)||1);lastY=cy;lastT=now;}
      if(e.cancelable)e.preventDefault();
    }
    function onEnd(){
      if(!dragging)return;
      dragging=false;
      // 惯性滑动
      if(Math.abs(vel)>0.3){
        const inertia=vel*120;
        const target=curTrans+inertia;
        // 清除惯性 raf
        cancelAnimationFrame(rafId);
        snap(target,true);
      }else{
        snap(curTrans,true);
      }
      vel=0;
      document.removeEventListener('touchmove',onMove);
      document.removeEventListener('touchend',onEnd);
      document.removeEventListener('mousemove',onMove);
      document.removeEventListener('mouseup',onEnd);
    }
    function onStart(e){
      dragging=true;
      startY=e.touches?e.touches[0].clientY:e.clientY;
      startTrans=getTrans();
      curTrans=startTrans;
      lastY=startY;lastT=Date.now();vel=0;
      ul().style.transition='';
      document.addEventListener('touchmove',onMove,{passive:false});
      document.addEventListener('touchend',onEnd);
      document.addEventListener('mousemove',onMove);
      document.addEventListener('mouseup',onEnd);
      if(e.cancelable)e.preventDefault();
    }
    vp.addEventListener('touchstart',onStart,{passive:false});
    vp.addEventListener('mousedown',onStart);
    // 点击单项直接选中
    vp.addEventListener('click',e=>{
      if(dragging)return;
      const li=e.target.closest?e.target.closest('.dtp-item'):null;
      if(!li)return;
      const n=parseInt(li.dataset.v);
      const nv=Object.assign({},getV());
      nv[col]=n;
      if(col==='y'||col==='mo'){
        dtpClampDay(nv);
        setV(nv);
        // 年/月变化需重新渲染日列（天数随年月变化）
        const dVp=root.querySelector('[data-dtp-vp="d"]');
        if(dVp)dtpRenderCol(dVp,'d',getV());
      }else{
        setV(nv);
      }
      dtpSyncInputs(root,getV());
      // 当前列只更新 sel 样式与位置，不重建 DOM（避免外部缓存的 li 引用失效）
      const ulEl=vp.querySelector('.dtp-list');
      const items=dtpGenItems(col,getV());
      const curVal=getV()[col];
      ulEl.querySelectorAll('.dtp-item').forEach(it=>{
        it.classList.toggle('sel',parseInt(it.dataset.v)===curVal);
      });
      const idx=items.indexOf(curVal);
      if(idx>=0)ulEl.style.transform=`translateY(${DTP_ITEM_H*2 - idx*DTP_ITEM_H}px)`;
    });
  }
  // 绑定整个 dtp 容器
  function bindDateTimePicker(){
    document.querySelectorAll('.dtp[data-dtp]').forEach(root=>{
      if(root._dtpBound)return;
      root._dtpBound=true;
      // 读取初始值
      const init=root.parentElement.querySelector('.dtp-init');
      let v={y:1990,mo:1,d:1,h:12,mi:0};
      if(init){v={y:+init.dataset.y,mo:+init.dataset.mo,d:+init.dataset.d,h:+init.dataset.h,mi:+init.dataset.mi};}
      const getV=()=>v;
      const setV=nv=>{v=nv;};
      // 绑定四列
      ['y','mo','d','h','mi'].forEach(col=>dtpBindCol(root,col,v,getV,setV));
      // 绑定 +/- 按钮（年份支持长按快速滚动）
      const adjOnce=(btn)=>{
        const [col,delta]=btn.dataset.dtpAdj.split(',');
        const d=parseInt(delta);
        const nv=Object.assign({},v);
        const items=dtpGenItems(col,v);
        const idx=items.indexOf(v[col]);
        let ni=idx+d;
        if(ni<0)ni=0;if(ni>=items.length)ni=items.length-1;
        if(ni===idx)return; // 无变化
        nv[col]=items[ni];
        if(col==='y'||col==='mo'){dtpClampDay(nv);v=nv;const dVp=root.querySelector('[data-dtp-vp="d"]');if(dVp)dtpRenderCol(dVp,'d',v);}
        else v=nv;
        dtpSyncInputs(root,v);
        const vp=root.querySelector(`[data-dtp-vp="${col}"]`);
        if(vp)dtpRenderCol(vp,col,v);
      };
      root.querySelectorAll('[data-dtp-adj]').forEach(btn=>{
        btn.onclick=()=>adjOnce(btn);
        // 长按加速：按住 450ms 后每 80ms 连续触发，年份列每次跳 5
        if(btn.dataset.holdFast==='1'){
          let holdT=null,fastT=null,stepCnt=0;
          const startFast=()=>{
            const delta=parseInt(btn.dataset.dtpAdj.split(',')[1]);
            stepCnt++;
            // 年份长按：第 3 步起每次跳 5（快速跨越几十年）
            const step=stepCnt>=3?(delta>0?5:-5):delta;
            const orig=btn.dataset.dtpAdj;
            btn.dataset.dtpAdj='y,'+step;
            adjOnce(btn);
            btn.dataset.dtpAdj=orig;
          };
          btn.addEventListener('touchstart',()=>{
            stepCnt=0;
            holdT=setTimeout(()=>{fastT=setInterval(startFast,80);},450);
          },{passive:true});
          btn.addEventListener('mousedown',()=>{
            stepCnt=0;
            holdT=setTimeout(()=>{fastT=setInterval(startFast,80);},450);
          });
          const stopFast=()=>{clearTimeout(holdT);clearInterval(fastT);fastT=null;};
          btn.addEventListener('touchend',stopFast);
          btn.addEventListener('touchcancel',stopFast);
          btn.addEventListener('mouseup',stopFast);
          btn.addEventListener('mouseleave',stopFast);
        }
      });
      // 年份直接输入：点击"年"标签弹出输入框
      const yEditBtn=root.querySelector('[data-dtp-y-edit]');
      if(yEditBtn){
        yEditBtn.style.cursor='pointer';
        yEditBtn.title='点击直接输入年份';
        yEditBtn.onclick=(e)=>{
          e.stopPropagation();
          const cur=v.y;
          const input=prompt('请输入年份（'+DTP_YEAR_MIN+'-'+DTP_YEAR_MAX+'）',cur);
          if(input===null)return;
          const n=parseInt(input);
          if(isNaN(n)||n<DTP_YEAR_MIN||n>DTP_YEAR_MAX){
            toast('年份请输入 '+DTP_YEAR_MIN+'-'+DTP_YEAR_MAX+' 之间的数字');
            return;
          }
          const nv=Object.assign({},v);
          nv.y=n;
          dtpClampDay(nv);
          v=nv;
          const dVp=root.querySelector('[data-dtp-vp="d"]');
          if(dVp)dtpRenderCol(dVp,'d',v);
          dtpSyncInputs(root,v);
          const yVp=root.querySelector('[data-dtp-vp="y"]');
          if(yVp)dtpRenderCol(yVp,'y',v);
        };
      }
      // 时辰未知时禁用时/分列
      const updateHourDisabled=()=>{
        const off=root.classList.contains('dtp-hour-off');
        root.querySelectorAll('.dtp-col-hour,.dtp-col-min').forEach(c=>{
          c.classList.toggle('dtp-disabled',off);
          c.querySelectorAll('.dtp-btn').forEach(b=>b.disabled=off);
        });
      };
      updateHourDisabled();
      // 监听时辰未知变化（外部 checkbox 改 class）
      const mo=new MutationObserver(()=>updateHourDisabled());
      mo.observe(root,{attributes:true,attributeFilter:['class']});
    });
  }
  function yaoSymStr(y){return y.yang?'▬▬▬':'▬ ▬';}
  function randomYao(){const v=Math.floor(Math.random()*4)+6;return {val:v,yang:v%2===1,dong:v===6||v===9};}
  function parseYaoInput(str){const nums=str.split(/[,，\s]/).filter(x=>x!=='').map(x=>parseInt(x)).filter(x=>!isNaN(x)&&x>=6&&x<=9);if(nums.length!==6)return null;return nums.map(v=>({val:v,yang:v%2===1,dong:v===6||v===9}));}
  function renderLiuYaoForm(l){
    let h=`<div class="card"><h3>六爻 · 摇卦</h3>`;
    h+=`<div class="field"><label>摇卦方式</label><div class="chips">${LIUYAO_MODES.map(m=>`<span class="chip ${l.mode===m[0]?'on':''}" data-liuyao-mode="${m[0]}">${m[1]}</span>`).join('')}</div></div>`;
    if(l.mode==='manual'){
      h+=`<div class="yao-roll">`;
      for(let i=0;i<6;i++){
        const y=l.yaos[i];
        if(y)h+=`<div class="yao-roll-item"><span class="yl-idx">第${i+1}摇</span><span class="yl-sym">${yaoSymStr(y)}</span><span class="yl-name ${y.dong?'dong':''}">${yaoName(y.val)}</span></div>`;
        else{h+=`<button class="btn primary sm" id="fYaoBtn_${i}">摇第${i+1}爻</button>`;break;}
      }
      if(l.yaos.length===6)h+=`<button class="btn primary block mt8" id="fLiuYaoDone">完成摇卦</button>`;
      h+=`</div>`;
    }else if(l.mode==='auto'){
      h+=`<div class="section-note">一键随机生成六个爻象。</div>`;
      h+=`<button class="btn primary block mt8" id="fLiuYaoAuto">一键摇六爻</button>`;
      if(l.yaos.length===6)h+=`<div class="yao-roll mt8">${l.yaos.map((y,i)=>`<div class="yao-roll-item"><span class="yl-idx">第${i+1}摇</span><span class="yl-sym">${yaoSymStr(y)}</span><span class="yl-name ${y.dong?'dong':''}">${yaoName(y.val)}</span></div>`).join('')}</div>`;
    }else if(l.mode==='time'){
      h+=`<div class="section-note">将使用当前/选定的起课时间生成六爻。</div>`;
      h+=`<button class="btn primary block mt8" id="fLiuYaoTime">按时间起卦</button>`;
      if(l.yaos.length===6)h+=`<div class="yao-roll mt8">${l.yaos.map((y,i)=>`<div class="yao-roll-item"><span class="yl-idx">第${i+1}摇</span><span class="yl-sym">${yaoSymStr(y)}</span><span class="yl-name ${y.dong?'dong':''}">${yaoName(y.val)}</span></div>`).join('')}</div>`;
    }else if(l.mode==='input'){
      h+=`<div class="field"><label>输入六个爻象（6-9，用逗号分隔）</label><input type="text" id="fLiuYaoInput" value="${l.manualStr||''}" placeholder="如 7,8,6,9,8,7"></div>`;
      if(l.yaos.length===6)h+=`<div class="yao-roll mt8">${l.yaos.map((y,i)=>`<div class="yao-roll-item"><span class="yl-idx">第${i+1}摇</span><span class="yl-sym">${yaoSymStr(y)}</span><span class="yl-name ${y.dong?'dong':''}">${yaoName(y.val)}</span></div>`).join('')}</div>`;
    }
    h+=`</div>`;
    return h;
  }
  function renderMeiHuaForm(m){
    let h=`<div class="card"><h3>梅花易数 · 起卦</h3>`;
    h+=`<div class="field"><label>起卦方式</label><div class="chips">${MEIHUA_MODES.map(x=>`<span class="chip ${m.mode===x[0]?'on':''}" data-meihua-mode="${x[0]}">${x[1]}</span>`).join('')}</div></div>`;
    if(m.mode==='number')h+=`<div class="field"><label>报数（多个用逗号）</label><input type="text" id="fMeiHuaInput" value="${m.input||''}" placeholder="如 3,8"></div>`;
    if(m.mode==='hanzi')h+=`<div class="field"><label>汉字</label><input type="text" id="fMeiHuaInput" value="${m.input||''}" placeholder="如 玄"></div>`;
    if(m.mode==='random')h+=`<div class="section-note">将由系统随机取数起卦。</div>`;
    if(m.mode==='time')h+=`<div class="section-note">以当前/选定时间起卦。</div>`;
    h+=`</div>`;
    return h;
  }
  function renderTarotForm(t){
    const s=Store.getSettings();
    const rev=t.reverse||s.tarotReverse||'随机正逆位';
    let h=`<div class="card"><h3>塔罗 · 牌阵</h3>`;
    h+=`<div class="field"><label>选择牌阵</label><div class="chips">${TAROT_SPREADS.map(x=>`<span class="chip ${t.spread===x[0]?'on':''}" data-tarot-spread="${x[0]}">${x[1]}</span>`).join('')}</div></div>`;
    h+=`<div class="field"><label>正逆位</label><select id="fTarotReverse">${['随机正逆位','仅正位','仅逆位'].map(o=>`<option ${o===rev?'selected':''}>${o}</option>`).join('')}</select></div>`;
    h+=`</div>`;
    return h;
  }
  function renderXiaoLiuRenForm(x){
    let h=`<div class="card"><h3>小六壬 · 问事主题</h3>`;
    h+=`<div class="field"><label>选择主题（可选，用于细化解读）</label><div class="chips">${XLR_TOPICS.map(t=>`<span class="chip ${x.topic===t?'on':''}" data-xlr-topic="${t}">${t}</span>`).join('')}</div></div>`;
    h+=`</div>`;
    return h;
  }
  function fmtLocalDT(d){return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());}

  function bindAsk(){
    const a=state.ask;
    // 每次渲染后存一次草稿：中途退出/切 Tab/被系统回收后重进能续上
    saveAskDraft();
    // 顶部退出/重试按钮（结果页/盘面入口）
    const btnDlBack=$('#btnDlBack');
    if(btnDlBack)btnDlBack.onclick=()=>{
      if(_aiAbort){try{_aiAbort.abort();}catch(e){}_aiAbort=null;}
      if(a._placeholder||a._shushuOnly||a._quick){
        // 从盘面/首页快捷入口来的：走导航栈返回（同步消费历史记录）
        navBack();
      }else{
        // 从问事向导来的：走导航栈回到上一有意义步骤（与硬件返回键一致）
        // 若导航栈为空（如直接从问事 Tab 进入结果），回退到步骤 3/4
        if(state.navStack.length>0){
          navBack();
        }else{
          const needInfo=a.shushu.some(s=>INFO_SHU.includes(s));
          a.step=needInfo?4:3;
          a.computed=null;
          state.navDir='back';
          renderTab();
        }
      }
    };
    const btnDlRetry=$('#btnDlRetry');
    if(btnDlRetry)btnDlRetry.onclick=()=>{
      if(_aiAbort){try{_aiAbort.abort();}catch(e){}_aiAbort=null;}
      if(a._placeholder||a._shushuOnly||a._quick){
        // 盘面入口：按原术数类型重新起课（同屏刷新）
        recomputeCurrentBoard(a);
      }else{
        // 问事向导：回到术数选择步骤；同步消费结果页历史记录
        if(state.navStack.length>0){
          navBack();
        }else{
          a.step=3;a.computed=null;state.navDir='back';renderTab();
        }
      }
    };
    // step1：选类型时联动预选主推术数（完整推荐列表在 step3 打"荐"标记，可按需补选）
    if(a.step===1){
      document.querySelectorAll('[data-type]').forEach(e=>e.onclick=()=>{haptic(8);a.bg.questionType=e.dataset.type;a.shushu=[recShuFor(e.dataset.type)[0]];renderTab();});
    }
    // step2 chips
    if(a.step===2){
      const fMore=$('#fMore');if(fMore)fMore.onchange=ev=>{a._moreOpen=ev.target.checked;renderTab();};
      document.querySelectorAll('[data-mood]').forEach(e=>e.onclick=()=>{a.bg.mood=a.bg.mood===e.dataset.mood?'':e.dataset.mood;renderTab();});
      document.querySelectorAll('[data-urgent]').forEach(e=>e.onclick=()=>{a.bg.urgent=a.bg.urgent===e.dataset.urgent?'':e.dataset.urgent;renderTab();});
      document.querySelectorAll('[data-adv]').forEach(e=>e.onclick=()=>{const t=e.dataset.adv;const i=a.bg.adviceType.indexOf(t);if(i>=0)a.bg.adviceType.splice(i,1);else a.bg.adviceType.push(t);renderTab();});
      const fHasOpt=$('#fHasOpt');if(fHasOpt)fHasOpt.onchange=ev=>{a.bg.hasOption=ev.target.checked;renderTab();};
      $('#fTitle').oninput=ev=>a.bg.title=ev.target.value;
      $('#fDesc').oninput=ev=>a.bg.desc=ev.target.value;
      const fOptA=$('#fOptA');if(fOptA)fOptA.oninput=ev=>a.bg.optA=ev.target.value;
      const fOptB=$('#fOptB');if(fOptB)fOptB.oninput=ev=>a.bg.optB=ev.target.value;
      const fPersons=$('#fPersons');if(fPersons)fPersons.oninput=ev=>a.bg.persons=ev.target.value;
      const fOther=$('#fOther');if(fOther)fOther.oninput=ev=>a.bg.other=ev.target.value;
    }
    // step3：术数选择 + 大六壬起课方式
    if(a.step===3){
      document.querySelectorAll('[data-shu]').forEach(e=>e.onclick=()=>{haptic(8);const s=e.dataset.shu;const i=a.shushu.indexOf(s);if(i>=0)a.shushu.splice(i,1);else a.shushu.push(s);renderTab();});
      document.querySelectorAll('[data-qike-method]').forEach(e=>e.onclick=()=>{haptic(6);a.method=e.dataset.qikeMethod;renderTab();});
      const fTime=$('#fTime');if(fTime)fTime.onchange=ev=>a.methodTime=ev.target.value;
      const fNum=$('#fNum');if(fNum)fNum.oninput=ev=>a.methodInput=ev.target.value;
      const fHan=$('#fHan');if(fHan)fHan.oninput=ev=>a.methodInput=ev.target.value;
    }
    // step4：按术数补充信息
    if(a.step===4){
      bindStep4(a);
    }
    // nav
    const next=$('#nextStep'),prev=$('#prevStep');
    if(next)next.onclick=()=>{haptic(10);goNext();};
    if(prev)prev.onclick=()=>{haptic(8);state.ask.step--;state.navDir='back';renderTab();};
  }
  function bindStep4(a){
    // 八字
    document.querySelectorAll('[data-birth-gender]').forEach(e=>e.onclick=()=>{haptic(6);a.extra.birth.gender=e.dataset.birthGender;renderTab();});
    document.querySelectorAll('[data-birth-calendar]').forEach(e=>e.onclick=()=>{haptic(6);a.extra.birth.calendar=e.dataset.birthCalendar;renderTab();});
    const fBirthDate=$('#fBirthDate');if(fBirthDate)fBirthDate.onchange=ev=>a.extra.birth.date=ev.target.value;
    const fBirthHour=$('#fBirthHour');if(fBirthHour)fBirthHour.onchange=ev=>a.extra.birth.hour=ev.target.value;
    const fBirthUnknown=$('#fBirthUnknownHour');if(fBirthUnknown)fBirthUnknown.onchange=ev=>{
      a.extra.birth.unknownHour=ev.target.checked;
      // 仅切换 dtp 的禁用状态，避免整页重渲染丢失滚轮位置
      document.querySelectorAll('.dtp[data-dtp]').forEach(r=>r.classList.toggle('dtp-hour-off',ev.target.checked));
    };
    const fBirthPlace=$('#fBirthPlace');
    if(fBirthPlace){
      fBirthPlace.oninput=ev=>{
        const v=ev.target.value;
        a.extra.birth.place=v;
        const lng=_cityIndex?resolveLongitude(v,_cityIndex):null;
        a.extra.birth.longitude=lng;
        const hint=$('#fBirthPlaceHint');
        if(hint)hint.textContent=lng!=null?('经度 '+lng.toFixed(2)+'°E'):(v?'未匹配到该城市，将按内置常用城市表估算经度':'输入城市可直接匹配经度，全国 484 城已收录');
      };
      // 懒加载城市表：填充 datalist，并回填已填地点的经度（含从个人信息预填的情况）
      ensureCityIndex().then(function(list){
        if(!list||!list.length)return;
        const dl=$('#zwCityList');
        if(dl){dl.innerHTML=list.map(function(c){return `<option value="${esc(c.name)}"${c.province?' label="'+esc(c.province)+'"':''}></option>`;}).join('');}
        if(a.extra.birth.place&&a.extra.birth.longitude==null){
          const lng=resolveLongitude(a.extra.birth.place,list);
          if(lng!=null){a.extra.birth.longitude=lng;const hint=$('#fBirthPlaceHint');if(hint)hint.textContent='经度 '+lng.toFixed(2)+'°E';}
        }
      });
    }
    const fBirthZhen=$('#fBirthZhenTaiyang');if(fBirthZhen)fBirthZhen.onchange=ev=>a.extra.birth.zhenTaiyang=ev.target.checked;
    // 六爻
    document.querySelectorAll('[data-liuyao-mode]').forEach(e=>e.onclick=()=>{a.extra.liuyao.mode=e.dataset.liuyaoMode;a.extra.liuyao.yaos=[];a.extra.liuyao.manualStr='';renderTab();});
    for(let i=0;i<6;i++){
      const btn=$('#fYaoBtn_'+i);
      if(btn)btn.onclick=()=>{
        btn.classList.add('yao-shake');
        setTimeout(()=>{a.extra.liuyao.yaos.push(randomYao());renderTab();},280);
      };
    }
    const doneBtn=$('#fLiuYaoDone');if(doneBtn)doneBtn.onclick=()=>{/* 完成摇卦为视觉确认 */};
    const autoBtn=$('#fLiuYaoAuto');if(autoBtn)autoBtn.onclick=()=>{
      autoBtn.classList.add('yao-shake');
      setTimeout(()=>{a.extra.liuyao.yaos=Array.from({length:6},randomYao);renderTab();},280);
    };
    const timeBtn=$('#fLiuYaoTime');if(timeBtn)timeBtn.onclick=async()=>{
      await ensureVendorsFor('六爻');
      const date=resolveZhanTime(a);
      const r=ShuShu.compute('六爻',date);
      if(r&&r.result&&r.result.yaos){a.extra.liuyao.yaos=r.result.yaos;}
      else{a.extra.liuyao.yaos=Array.from({length:6},randomYao);}
      renderTab();
    };
    const lyInput=$('#fLiuYaoInput');if(lyInput)lyInput.oninput=ev=>{
      a.extra.liuyao.manualStr=ev.target.value;
      const yaos=parseYaoInput(ev.target.value);
      a.extra.liuyao.yaos=yaos||[];
    };
    // 梅花
    document.querySelectorAll('[data-meihua-mode]').forEach(e=>e.onclick=()=>{a.extra.meihua.mode=e.dataset.meihuaMode;a.extra.meihua.input='';renderTab();});
    const mhInput=$('#fMeiHuaInput');if(mhInput)mhInput.oninput=ev=>a.extra.meihua.input=ev.target.value;
    // 塔罗
    document.querySelectorAll('[data-tarot-spread]').forEach(e=>e.onclick=()=>{a.extra.tarot.spread=e.dataset.tarotSpread;renderTab();});
    const fTarotReverse=$('#fTarotReverse');if(fTarotReverse)fTarotReverse.onchange=ev=>a.extra.tarot.reverse=ev.target.value;
    // 小六壬
    document.querySelectorAll('[data-xlr-topic]').forEach(e=>e.onclick=()=>{a.extra.xiaoliuren.topic=e.dataset.xlrTopic;renderTab();});
    // 滚轮式日期时间选择器
    bindDateTimePicker();
  }
  function collectStep4(a){
    const b=a.extra.birth;
    const fDate=$('#fBirthDate');if(fDate)b.date=fDate.value;
    const fHour=$('#fBirthHour');if(fHour)b.hour=fHour.value;
    const fUnknown=$('#fBirthUnknownHour');if(fUnknown)b.unknownHour=fUnknown.checked;
    const fPlace=$('#fBirthPlace');
    if(fPlace){
      b.place=fPlace.value;
      if(_cityIndex)b.longitude=resolveLongitude(b.place,_cityIndex);
    }
    const fZhen=$('#fBirthZhenTaiyang');if(fZhen)b.zhenTaiyang=fZhen.checked;
    const lyInput=$('#fLiuYaoInput');if(lyInput){
      a.extra.liuyao.manualStr=lyInput.value;
      const yaos=parseYaoInput(lyInput.value);
      if(yaos)a.extra.liuyao.yaos=yaos;
    }
    const mhInput=$('#fMeiHuaInput');if(mhInput)a.extra.meihua.input=mhInput.value;
    const fTarotReverse=$('#fTarotReverse');if(fTarotReverse)a.extra.tarot.reverse=fTarotReverse.value;
  }
  async function goNext(){
    const a=state.ask;
    if(a.step===1){if(!a.bg.questionType){toast('请选择问题类型','err');return;}a.step=2;renderTab();return;}
    if(a.step===2){
      if(!a.bg.title.trim()){toast('请填写问题标题','err');return;}
      a.step=3;renderTab();return;
    }
    if(a.step===3){
      // 收集大六壬起课输入
      if(a.shushu.includes('大六壬')){
        if(a.method==='manual'&&$('#fTime'))a.methodTime=$('#fTime').value;
        if(['number','baoshu'].includes(a.method)&&$('#fNum'))a.methodInput=$('#fNum').value;
        if(a.method==='hanzi'&&$('#fHan'))a.methodInput=$('#fHan').value;
      }
      if(!a.shushu.length){toast('请至少选择一种术数');return;}
      const needInfo=a.shushu.some(s=>INFO_SHU.includes(s));
      if(needInfo){a.step=4;renderTab();return;}
      await computeWithBusy(a);
      return;
    }
    if(a.step===4){
      collectStep4(a);
      if(a.shushu.includes('六爻')&&a.extra.liuyao.yaos.length!==6){toast('请完成六爻摇卦');return;}
      if((a.shushu.includes('八字')||a.shushu.includes('紫微斗数'))&&!a.extra.birth.date){toast('请填写出生日期','err');return;}
      await computeWithBusy(a);
      return;
    }
  }
  // 生成结果：异步加载所需排盘库期间把「下一步 / 生成结果」按钮切成忙碌态，
  // 库就绪后计算结果并进入结果页；异常时复原按钮并提示，避免用户以为点了没反应。
  async function computeWithBusy(a){
    const btn=document.getElementById('nextStep');
    haptic(12);
    const release=btnBusy(btn,'生成中…');
    try{
      await ensureVendorsFor(a.shushu);
      a.computed=computeAskResult(a);
      a.step=5;
      renderTab();
      enterAskResultNav(a);
    }catch(e){
      release();
      toast('生成失败：'+((e&&e.message)||'请重试'),'err');
    }
  }
  // 问事向导进入结果页时注册返回动作（支持硬件返回键）
  function enterAskResultNav(a){
    navEnter(()=>{
      if(_aiAbort){try{_aiAbort.abort();}catch(e){}_aiAbort=null;}
      const needInfo=a.shushu.some(s=>INFO_SHU.includes(s));
      a.step=needInfo?4:3;
      a.computed=null;
      renderTab();
    },'askResult');
  }
  function resolveZhanTime(a){
    if(a.method==='manual'&&a.methodTime){return new Date(a.methodTime);}
    if(['number','baoshu'].includes(a.method)&&a.methodInput){
      const nums=a.methodInput.split(/[,，\s]/).filter(x=>x!=='').map(x=>parseInt(x)).filter(x=>!isNaN(x));
      if(nums.length){const sum=nums.reduce((s,x)=>s+x,0);const idx=sum%12;return makeTimeFromZhi(idx);}
    }
    if(a.method==='hanzi'&&a.methodInput){let code=0;for(let i=0;i<a.methodInput.length;i++)code+=a.methodInput.charCodeAt(i);return makeTimeFromZhi(code%12);}
    if(a.method==='random'){return makeTimeFromZhi(Math.floor(Math.random()*12));}
    return new Date();
  }
  function makeTimeFromZhi(zhiIdx){
    // 构造一个今天、时辰对应的时间，用于起课
    const now=new Date();let h;
    if(zhiIdx===0)h=23;else h=(zhiIdx-1)*2+1; // 子=23,丑=1,寅=3...
    const d=new Date(now.getFullYear(),now.getMonth(),now.getDate(),h,0,0);
    return d;
  }
  function resolveBirthDate(b){
    if(!b||!b.date)return null;
    let d;
    if(b.calendar==='lunar'){
      const parts=String(b.date).split('-').map(x=>parseInt(x,10));
      if(parts.length===3&&!isNaN(parts[0])&&!isNaN(parts[1])&&!isNaN(parts[2])){
        const solar=lunarToSolar(parts[0],parts[1],parts[2],false);
        if(solar){
          const hh=b.hour?b.hour.split(':').map(x=>parseInt(x,10)||0):[0,0];
          d=new Date(solar.getFullYear(),solar.getMonth(),solar.getDate(),hh[0],hh[1]);
        }else{
          d=new Date(b.date+(b.hour?'T'+b.hour:''));
        }
      }else{
        d=new Date(b.date+(b.hour?'T'+b.hour:''));
      }
    }else{
      d=new Date(b.date+(b.hour?'T'+b.hour:''));
    }
    return d;
  }
  function computeAskResult(a){
    const date=resolveZhanTime(a);
    // 大六壬
    const comp=a.shushu.includes('大六壬')?computeDaliuren(date,a.bg.questionType):null;
    if(comp)state.currentKe=comp;
    // 其它术数
    const shushuResults={};
    a.shushu.forEach(s=>{
      if(s==='大六壬')return;
      let r=null;
      if(s==='八字'){
        const d=resolveBirthDate(a.extra.birth);
        if(d){
          const b=a.extra.birth;
          r=ShuShu.baZiByBirth?ShuShu.baZiByBirth({date:d,gender:b.gender,place:b.place,zhenTaiyang:b.zhenTaiyang,unknownHour:b.unknownHour}):ShuShu.compute('八字',d);
        }
      }else if(s==='紫微斗数'){
        const b=a.extra.birth;
        const d=resolveBirthDate(b);
        if(d){
          // 农历路径：若用户选农历，直接把农历字符串传给 iztro.byLunar（避免公历反查误差）
          const lunarInfo={date:d,gender:b.gender,place:b.place,longitude:b.longitude,zhenTaiyang:b.zhenTaiyang};
          if(b.calendar==='lunar' && b.date){
            // b.date 形如 "1990-5-15"（农历），iztro byLunar 接受 "YYYY-M-D"
            lunarInfo.calendar='lunar';
            lunarInfo.lunarDateStr=b.date;
            lunarInfo.isLeapMonth=!!b.isLeapMonth;
          }
          r=ShuShu.ziWeiDouShu?ShuShu.ziWeiDouShu(lunarInfo):ShuShu.compute('紫微斗数',{askInfo:{birthInfo:lunarInfo}});
        }
      }else if(s==='六爻'){
        const ly=a.extra.liuyao;
        if(ly.yaos.length===6){
          r=ShuShu.liuYaoByYaos?ShuShu.liuYaoByYaos(ly.yaos,a.bg.questionType,a.extra):ShuShu.compute('六爻',date);
          if(r&&r.result){r.result.yaos=ly.yaos;}
        }else{r=ShuShu.compute('六爻',date);}
      }else if(s==='梅花易数'){
        const mh=a.extra.meihua;
        r=ShuShu.meiHuaByInput?ShuShu.meiHuaByInput(mh.mode,mh.input,a.bg.questionType,date):ShuShu.compute('梅花易数',date);
      }else if(s==='小六壬'){
        r=ShuShu.compute('小六壬',{date,questionType:a.extra.xiaoliuren.topic||a.bg.questionType});
        if(r&&r.plain&&a.extra.xiaoliuren.topic){r.plain.state+='（问事主题：'+a.extra.xiaoliuren.topic+'）';}
      }else if(s==='塔罗'){
        const rev=a.extra.tarot.reverse||Store.getSettings().tarotReverse||'随机正逆位';
        r=ShuShu.compute('塔罗',{date,spread:a.extra.tarot.spread||'three',tarotReverse:rev});
        if(r&&r.result){r.result.spread=a.extra.tarot.spread;}
      }else{
        r=ShuShu.compute(s,date);
      }
      if(r){shushuResults[s]=r;}
    });
    return{date,comp,shushu:a.shushu,shushuResults,extra:a.extra};
  }
  /* ---------------- 结果页三层：事实 / 传统解释 / 反思 ----------------
     拆开的原因：用户最容易把「算法算出什么」和「这套体系怎么解释」揉成一句结论。
     事实层可逐项核对，传统解释层标明依据，反思层只提问、不逼答。 */
  function resultFacts(c,mainName){
    const out=[];
    const d=c&&c.date?new Date(c.date):new Date();
    out.push(['起课',fmtDateTime(d)]);
    try{const bz=Lunar.getBaZi(d);out.push(['四柱',bz.year.gz+' '+bz.month.gz+' '+bz.day.gz+' '+bz.hour.gz]);}catch(e){}
    if(c&&c.comp&&c.comp.ke){
      const ke=c.comp.ke;
      if(ke.yueJiang)out.push(['月将',ke.yueJiang.zhi+'（'+ke.yueJiang.wx+'）']);
      if(c.comp.sc)out.push(['占时',c.comp.sc.name+' '+c.comp.sc.range]);
      if(ke.guiRen)out.push(['贵人',ke.guiRen.label+' · '+ke.guiRen.zhi]);
      if(ke.kongWang&&typeof Lunar!=='undefined')out.push(['空亡',Lunar.ZHI[ke.kongWang[0]]+Lunar.ZHI[ke.kongWang[1]]]);
      if(ke.sanChuan)out.push(['三传',ke.sanChuan.chu.zhi+' → '+ke.sanChuan.zhong.zhi+' → '+ke.sanChuan.mo.zhi]);
      if(ke.sanChuan&&ke.sanChuan.method)out.push(['发用',ke.sanChuan.method]);
      if(ke.geju&&ke.geju.length)out.push(['课体',ke.geju.join('、')]);
      return out.filter(x=>x[1]);
    }
    const r=c&&c.shushuResults&&c.shushuResults[mainName]&&c.shushuResults[mainName].result;
    if(r){
      if(r.guaName){
        out.push(['本卦',r.guaName]);
        if(r.bianGua)out.push(['变卦',r.bianGua.name||r.bianGua]);
        if(r.dongLine)out.push(['动爻','第 '+r.dongLine+' 爻']);
      }else if(r.benGua){
        out.push(['本卦',r.benGua]);
        if(r.bianGua)out.push(['变卦',r.bianGua]);
        if(r.dongPositions)out.push(['动爻',r.dongPositions.length?r.dongPositions.join('、'):'无']);
      }else if(Array.isArray(r.cards)){
        r.cards.forEach((cd,i)=>{
          const nm=cd.card&&(cd.card.name&&(cd.card.name.zh||cd.card.name.en)||cd.card.name);
          out.push(['第 '+(i+1)+' 张',(nm||'—')+(cd.reverse?'（逆）':'（正）')]);
        });
      }else if(Array.isArray(r.positions)){
        r.positions.forEach(p=>out.push([p.k+'宫',p.v]));
      }
    }
    return out.filter(x=>x[1]);
  }
  function layerCap(n,title,sub){
    return `<div class="layer-cap"><span class="lc-n">${n}</span><div><b>${title}</b><i>${sub}</i></div></div>`;
  }
  function qcardResultHTML(a){
    const card=a.card||{};
    const rows=[['choice','在什么之间选择'],['deadline','什么时候要定'],['control','你能控制的'],['worry','最担心的'],['unchecked','还没核实']].filter(([k])=>card[k]);
    if(!rows.length)return '';
    return `<div class="card qcard-view"><div class="qv-h">问题卡<i>起课时你写下的处境</i></div>`+
      rows.map(([k,l])=>`<div class="qv-row"><span>${l}</span><b>${esc(card[k])}</b></div>`).join('')+`</div>`;
  }
  function reflectCard(a){
    const card=a.card||{};
    const fixed=[
      '这套说法里，哪一条和你已经观察到的现实对得上？哪一条对不上？',
      '如果盘面的倾向和你的直觉相反，你直觉的依据是什么？',
      '起课之前，你其实更想选哪个？盘面有没有改变它？'
    ];
    let items='';
    if(card.unchecked)items+=`<div class="rf-item major"><span>先核实这些</span><b>${esc(card.unchecked)}</b></div>`;
    if(card.worry)items+=`<div class="rf-item"><span>你最担心的</span><b>${esc(card.worry)}</b></div>`;
    if(card.control)items+=`<div class="rf-item"><span>你能动的</span><b>${esc(card.control)}</b></div>`;
    items+=fixed.map(q=>`<div class="rf-q">${esc(q)}</div>`).join('');
    return layerCap('三','留给你自己判断','盘面提供视角，不提供答案')+
      `<div class="card reflect-card">${items}</div>`;
  }
  function planCardHTML(a){
    const p=a.plan||{};
    const days=(a.computed&&a.computed.comp&&a.computed.comp.plain&&a.computed.comp.plain.reviewDays)||7;
    const defDate=fmtDate(new Date(Date.now()+days*86400000));
    return layerCap('判','我的判断与行动','这一层不来自盘面，只来自你')+
      `<div class="card plan-card">`+
      `<label class="plan-field"><span>当时我的判断</span><textarea id="fMyJudge" rows="2" placeholder="我倾向……，因为……">${esc(p.judgment||'')}</textarea></label>`+
      `<label class="plan-field"><span>我打算采取的行动</span><textarea id="fPlanAction" rows="2" placeholder="我会先做哪一步，什么时候做">${esc(p.action||'')}</textarea></label>`+
      `<label class="plan-field"><span>我预期会看到什么信号</span><textarea id="fPlanSignal" rows="2" placeholder="如果判断对，接下来应该出现……">${esc(p.signals||'')}</textarea></label>`+
      `<label class="plan-field"><span>计划回来复盘的日期</span><input type="date" id="fPlanDate" value="${escAttr(p.reviewAt||defDate)}"></label>`+
      `<button class="btn primary block mt8" id="btnSavePlan" type="button">${p.judgment?'更新记录':'留下我的判断'}</button>`+
      `<div class="section-note">只存在本机。写下来是为了几周后还能对照，不是给自己打分。</div></div>`;
  }

  function renderResult(a){
    const c=a.computed;
    const sensitive=AI.detectSensitive(a.bg.title+' '+a.bg.desc);
    let h='';
    if(sensitive){
      h+=`<div class="card"><div class="warn-text">检测到敏感关键词「${esc(sensitive.keyword)}」。</div><div class="section-note">${sensitiveHint(sensitive.cat)}</div></div>`;
    }
    // 主盘名：决定事实层抽哪些字段
    let mainName=null;
    if(c.comp)mainName='大六壬';
    else if(c.shushu&&typeof c.shushu==='object'&&c.shushu.name)mainName=c.shushu.name;
    else if(c.shushuResults)mainName=a.shushu.find(s=>c.shushuResults[s])||Object.keys(c.shushuResults)[0];
    h+=qcardResultHTML(a);
    h+=layerCap('一','盘面事实','算法算出来的，可逐项核对');
    h+=`<div class="card facts-card"><div class="facts-grid">`+
      resultFacts(c,mainName).map(([k,v])=>`<div class="fact"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')+
      `</div><div class="section-note">以上为算法结果，不依赖 AI，可复算。</div></div>`;
    h+=layerCap('二','传统解释','这套体系为什么这么看');
    // 单一术数结果对象（兼容旧数据结构）
    if(c.shushu && typeof c.shushu==='object' && !Array.isArray(c.shushu) && c.shushu.name && !c.comp){
      h+=renderShuShuResult(c.shushu);
      h+=reflectCard(a);
      h+=planCardHTML(a);
      h+=`<div class="card"><h3>操作</h3>`;
      h+=`<button class="btn primary block mt8" id="btnSaveCase">保存为案例</button>`;
      h+=`<button class="btn ghost block mt8 share-result-btn" id="btnShareResult">生成分享卡片</button>`;
      h+=`<button class="btn ghost block mt8" id="btnVideoAI">视频片段 AI 智能分析</button>`;
      h+=`</div>`;
      h+=videoAiCardHtml();
      setTimeout(()=>bindResult(a),20);
      return h;
    }
    let mainPlain=null;
    if(c.comp){
      mainPlain=c.comp.plain;
      h+=renderDaliurenResult(c.comp);
      // 其它术数辅盘：按实时 / 命理分组
      const others=a.shushu.filter(s=>s!=='大六壬');
      if(others.length && c.shushuResults){
        h+=renderShuShuGroups(others, c.shushuResults, mainPlain);
      }
    }else if(c.shushuResults){
      // 无主盘，取第一个有结果的术数做主盘
      if(mainName){
        mainPlain=c.shushuResults[mainName].plain;
        h+=renderShuShuResult(c.shushuResults[mainName]);
        const others=a.shushu.filter(s=>s!==mainName);
        if(others.length){
          h+=renderShuShuGroups(others, c.shushuResults, mainPlain, '其它术数');
        }
      }else{
        h+=`<div class="card"><div class="warn-text">未能生成术数结果</div></div>`;
      }
    }else{
      h+=`<div class="card"><div class="warn-text">暂无计算结果</div></div>`;
    }
    // 多盘交叉摘要（T3）：多术数结果展示后调用 CrossAnalyzer 生成交叉分析
    {
      const sr=c.shushuResults||{};
      if(Object.keys(sr).length>=2 || (c&&c.comp&&Object.keys(sr).length>=1)){
        const allResults = {};
        if(c&&c.comp) allResults['大六壬']={name:'大六壬',result:c.comp.ke,plain:c.comp.plain};
        Object.keys(sr).forEach(k=>{allResults[k]=sr[k];});
        const cross = CrossAnalyzer.analyze(mainName, allResults);
        h += renderCrossSummary(cross);
      }
    }
    h+=reflectCard(a);
    h+=planCardHTML(a);
    h+=`<div class="card"><h3>操作</h3>`;
    h+=`<button class="btn primary block mt8" id="btnSaveCase">保存为案例</button>`;
    h+=`<button class="btn ghost block mt8 share-result-btn" id="btnShareResult">生成分享卡片</button>`;
    if(c.comp||Object.keys(c.shushuResults||{}).length){
      h+=`<button class="btn gold block mt8" id="btnAIDeep">深度解读</button>`;
    }
    h+=`<button class="btn ghost block mt8" id="btnVideoAI">视频片段 AI 智能分析</button>`;
    if(mainPlain){
      h+=`<div class="section-note">复盘提醒：约 ${mainPlain.reviewDays} 日后（系统将出现在首页与案例库）</div>`;
    }
    h+=`</div>`;
    // AI 深度解读输出区（按需展开）
    h+=`<div class="card ai-output-card hidden" id="aiOutputCard"><h3>深度解读 <span class="ai-badge" id="aiModelBadge">${a.computed&&a.computed.comp?'':'模型'}</span></h3><div id="aiOutput" class="ai-output"></div></div>`;
    h+=videoAiCardHtml();
    setTimeout(()=>bindResult(a),20);
    return h;
  }
  // 视频片段分析的输出卡片（按需展开，与深度解读卡片同一套样式）
  function videoAiCardHtml(){
    return `<div class="card ai-output-card hidden" id="videoAiCard"><h3>视频片段分析 <span class="ai-badge" id="videoAiBadge">视频</span></h3><div id="videoAiOutput" class="ai-output"></div></div>`;
  }
  // P1 术数结果渲染分发
  function renderShuShuResult(res){
    const r=res.result,p=res.plain;
    let h=`<div class="card"><div class="shu-result-title">${res.name}<span class="shu-badge">${tendencyBadge(p.tendency)}</span></div>`;
    if(res.name==='小六壬')h+=renderXiaoLiuRen(r);
    else if(res.name==='梅花易数')h+=renderMeiHua(r);
    else if(res.name==='六爻')h+=renderLiuYao(r);
    else if(res.name==='塔罗')h+=renderTarot(r);
    else if(res.name==='八字')h+=renderBaZi(r);
    else if(res.name==='紫微斗数')h+=renderZiWei(r);
    else if(res.name==='奇门遁甲')h+=renderQimen(r);
    h+=`</div>`;
    // 白话（紧凑表格，避免长卡片堆叠）
    h+=`<div class="card"><h3>${res.name} · 白话解读</h3>`;
    h+=`<div class="plain-table">`;
    h+=`<div class="pt-row"><span class="pt-k">当前状态</span><span class="pt-v">${p.state}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">总体倾向</span><span class="pt-v">${p.tendency}</span></div>`;
    if(p.opps&&p.opps.length)h+=`<div class="pt-row"><span class="pt-k">主要机会</span><span class="pt-v">${p.opps.filter(Boolean).join('；')}</span></div>`;
    if(p.risks&&p.risks.length)h+=`<div class="pt-row"><span class="pt-k">主要阻力</span><span class="pt-v">${p.risks.join('；')}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">建议行动</span><span class="pt-v">${p.doAct.join('；')}</span></div>`;
    if(p.dontAct&&p.dontAct.length)h+=`<div class="pt-row"><span class="pt-k">不建议</span><span class="pt-v">${p.dontAct.join('；')}</span></div>`;
    if(p.signals&&p.signals.length)h+=`<div class="pt-row"><span class="pt-k">观察信号</span><span class="pt-v">${p.signals.join('；')}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">环境/对方</span><span class="pt-v">${p.env}</span></div>`;
    h+=`</div>`;
    h+=`</div>`;
    h+=renderSourcesPanel(p,state.currentRagPassages);
    return h;
  }
  function renderShuShuGroups(list, results, mainPlain, title){
    const realtime=list.filter(s=>REALTIME_SHU.includes(s));
    const birth=list.filter(s=>BIRTH_SHU.includes(s));
    let h='';
    if(realtime.length||birth.length){
      h+=`<div class="card"><h3>${title||'其它术数辅盘'}</h3>`;
      if(realtime.length){
        h+=`<div class="section-note">实时起课</div>`;
        realtime.forEach(s=>{
          const r=results[s];
          if(r)h+=renderShuShuResult(r);
          else h+=`<div class="plain-card"><div class="pc-t">${s}</div><div class="pc-c">${mainPlain?crossHint(s,mainPlain):'未生成结果'}</div></div>`;
        });
      }
      if(birth.length){
        h+=`<div class="section-note mt12">命理排盘（基于出生日期）</div>`;
        birth.forEach(s=>{
          const r=results[s];
          if(r)h+=renderShuShuResult(r);
          else h+=`<div class="plain-card"><div class="pc-t">${s}</div><div class="pc-c">请填写出生信息后重新生成。</div></div>`;
        });
      }
      h+=`</div>`;
    }
    return h;
  }
  function renderSourcesPanel(plain,ragPassages){
    const sources=(plain&&plain.sources)||[];
    const rules=sources.filter(s=>s.type==='rule');
    // 折叠容器：默认展开规则，古籍引用折叠（内容长、非必需）
    const classics=(ragPassages||state.currentRagPassages||[]);
    let h=`<div class="card"><h3>依据来源 <span class="src-collapse" data-sc="sourcesPanel">收起 ▾</span></h3><div class="src-body" id="sourcesPanel">`;
    if(rules.length){
      h+=`<div class="source-sec"><div class="source-sec-title">盘面规则</div>`;
      rules.forEach(r=>{h+=`<div class="source-item"><span class="source-tag rule">规则</span><span>${r.text||r.desc||r.content||r.name||''}</span></div>`;});
      h+=`</div>`;
    }
    if(classics.length){
      h+=`<div class="source-sec"><div class="source-sec-title">古籍引用</div>`;
      classics.forEach(p=>{
        h+=`<div class="source-item classic-cite" data-passage-id="${p.id}">
        <span class="source-tag classic">古籍</span>
        <div class="classic-cite-body">
          <div class="cc-book">${p.book||''} · ${p.chapter||''}</div>
          <div class="cc-text">${(p.text||'').slice(0,80)}${p.text&&p.text.length>80?'…':''}</div>
          <button class="cc-jump" data-jump-id="${p.id}">查看原文</button>
        </div>
      </div>`;
      });
      h+=`</div>`;
    }
    // 向量检索不可用（如未登录云同步）时明示，不静默降级成"看起来没有古籍"
    if(state.ragVectorNote){
      h+=`<div class="source-item ai-note"><span class="source-tag ai">玄</span>${esc(state.ragVectorNote)}</div>`;
    }
    h+=`<div class="source-item ai-note"><span class="source-tag ai">玄</span>以上为离线规则引擎基于盘面生成，可点击下方「深度解读」进行多轮追问。</div>`;
    h+=`</div></div>`;
    return h;
  }
  function tendencyBadge(t){return t.replace('宜','');}
  function renderXiaoLiuRen(r){
    let h=`<div class="xlr-flow">`;
    h+=`<div class="xlr-node"><div class="xn-t">月</div><div class="xn-v">${r.month}</div></div>`;
    h+=`<span class="xlr-arrow">→</span>`;
    h+=`<div class="xlr-node"><div class="xn-t">日</div><div class="xn-v">${r.day}</div></div>`;
    h+=`<span class="xlr-arrow">→</span>`;
    h+=`<div class="xlr-node xlr-final"><div class="xn-t">时（结果）</div><div class="xn-v">${r.time}</div></div>`;
    h+=`</div>`;
    const d=r.detail;
    h+=`<div class="kv-grid">`;
    h+=`<div class="kv"><span class="k">属性</span><span class="v">${d.attr}（${d.wx}）</span></div>`;
    h+=`<div class="kv"><span class="k">吉凶</span><span class="v">${d.ji}</span></div>`;
    h+=`</div>`;
    h+=`<div class="section-note">${d.desc}</div>`;
    return h;
  }
  function renderMeiHua(r){
    let h=`<div class="bagua-box">`;
    h+=`<div class="bagua-stack">`;
    h+=`<div class="bs-up">上卦 ${r.up.sym} ${r.up.n}（${r.up.attr}·${r.up.wx}）</div>`;
    h+=`<div class="bs-dn">下卦 ${r.dn.sym} ${r.dn.n}（${r.dn.attr}·${r.dn.wx}）</div>`;
    h+=`<div class="bs-name">${r.guaName}</div>`;
    h+=`</div></div>`;
    h+=`<div class="kv-grid">`;
    h+=`<div class="kv"><span class="k">动爻</span><span class="v">第 ${r.dongLine} 爻</span></div>`;
    h+=`<div class="kv"><span class="k">体卦</span><span class="v">${r.tiGua.n}（${r.tiGua.wx}）</span></div>`;
    h+=`<div class="kv"><span class="k">用卦</span><span class="v">${r.yongGua.n}（${r.yongGua.wx}）</span></div>`;
    h+=`<div class="kv"><span class="k">体用关系</span><span class="v">${r.rel}</span></div>`;
    h+=`<div class="kv"><span class="k">互卦</span><span class="v">${r.huGua.name}</span></div>`;
    h+=`<div class="kv"><span class="k">变卦</span><span class="v">${r.bianGua.name}</span></div>`;
    h+=`</div>`;
    // 起卦数：时间起卦含年月日时；其余方式仅含 type，避免显示 undefined
    const _nums=r.numbers||{};
    const _numNote=_nums.year!==undefined?`起卦数：年${_nums.year} 月${_nums.month} 日${_nums.day} 时${_nums.time}`:(_nums.type?`起卦方式：${_nums.type}`:'');
    if(_numNote)h+=`<div class="section-note">${_numNote}</div>`;
    return h;
  }
  function renderLiuYao(r){
    let h=`<div class="shu-result-title big">${r.benGua}${r.bianGua!==r.benGua?' → '+r.bianGua:''}</div>`;
    // 卦器视觉：六爻图形化展示（米黄宣纸 + 古铜棕，传统书卷风）
    h+=`<div class="liuyao-visual">`;
    h+=`<div class="ly-hexagram">`;
    // Unicode 卦象符号（64卦 U+4DC0–U+4DFF）
    const guaSyms='䷀䷁䷂䷃䷄䷅䷆䷇䷈䷉䷊䷋䷌䷍䷎䷏䷐䷑䷒䷓䷔䷕䷖䷗䷘䷙䷚䷛䷜䷝䷞䷟䷠䷡䷢䷣䷤䷥䷦䷧䷨䷩䷪䷫䷬䷭䷮䷯䷰䷱䷲䷳䷴䷵䷶䷷䷸䷹䷺䷻䷼䷽䷾䷿';
    const benBits=r.yaos.map(y=>y.yang?1:0);
    const upIdx=7-parseInt(benBits.slice(3).join(''),2);
    const dnIdx=7-parseInt(benBits.slice(0,3).join(''),2);
    const guaSym=guaSyms[upIdx*8+dnIdx];
    h+=`<div class="ly-gua-unicode">${guaSym}</div>`;
    const yaoNames=['初爻','二爻','三爻','四爻','五爻','上爻'];
    const yongIdx=(r.yongShen&&r.yongShen.yao&&r.yongShen.yao.idx)?r.yongShen.yao.idx:null;
    const kwStr=r.kongWang||'';
    const kwZhis=kwStr?kwStr.split(''):[];
    const yuePoLines=(r.yuePo&&Array.isArray(r.yuePo.lines))?r.yuePo.lines:[];
    // 从上爻到初爻排列（传统排法，自下而上成卦，显示自上而下）
    for(let i=r.yaos.length-1;i>=0;i--){
      const y=r.yaos[i];
      const yangCls=y.yang?'yang':'yin';
      const dongCls=y.dong?'dong':'';
      let marks='';
      if(y.isShi)marks+='<span class="ly-yao-mark shi">世</span>';
      if(y.isYing)marks+='<span class="ly-yao-mark ying">应</span>';
      if(yongIdx&&y.idx===yongIdx)marks+='<span class="ly-yao-mark yong">用</span>';
      if(kwZhis.includes(y.zhi))marks+='<span class="ly-yao-mark kong">空</span>';
      if(yuePoLines.includes(y.idx))marks+='<span class="ly-yao-mark po">破</span>';
      h+=`<div class="ly-yao">`;
      h+=`<span class="ly-yao-label">${yaoNames[i]}</span>`;
      h+=`<div class="ly-yao-line ${yangCls} ${dongCls}">`;
      if(y.dong)h+=`<span class="ly-yao-dong-mark">${y.yang?'◯':'✕'}</span>`;
      h+=`</div>`;
      h+=`<span class="ly-yao-marks">${marks}</span>`;
      h+=`</div>`;
    }
    h+=`<div class="ly-gua-name">${r.benGua}</div>`;
    if(r.bianGua!==r.benGua)h+=`<div class="ly-gua-change">→ ${r.bianGua}</div>`;
    if(r.palace)h+=`<div class="ly-gua-palace">${r.palace}宫·${r.palaceWx||''}</div>`;
    h+=`</div></div>`;
    // 传统六爻排盘表：六神｜六亲｜爻象｜干支｜世应｜动变
    const liuShenArr=['青龙','朱雀','勾陈','螣蛇','白虎','玄武'];
    const liuShenIcons={青龙:'🐉',朱雀:'🐦',勾陈:'🐐',螣蛇:'🐍',白虎:'🐅',玄武:'🐢'};
    // 起六神：依日干，甲乙起青龙、丙丁起朱雀、戊起勾陈、己起螣蛇、庚辛起白虎、壬癸起玄武
    const dayGan=r.dayGan||'';
    let startShenIdx=0;
    if(/[甲乙]/.test(dayGan))startShenIdx=0;
    else if(/[丙丁]/.test(dayGan))startShenIdx=1;
    else if(dayGan==='戊')startShenIdx=2;
    else if(dayGan==='己')startShenIdx=3;
    else if(/[庚辛]/.test(dayGan))startShenIdx=4;
    else if(/[壬癸]/.test(dayGan))startShenIdx=5;
    h+=`<table class="ly-table"><thead><tr><th>六神</th><th>六亲</th><th>爻象</th><th>干支</th><th>世应</th><th>动变</th></tr></thead><tbody>`;
    // 自上爻到初爻显示
    for(let i=r.yaos.length-1;i>=0;i--){
      const y=r.yaos[i];
      const symStr=y.yang?'▅▅▅▅▅':'▅▅ ▅▅';
      const dongSym=y.dong?(y.yang?' ◯':' ✕'):'';
      const shenIdx=(startShenIdx+i)%6;
      const shenName=liuShenArr[shenIdx];
      let shiYing='';
      if(y.isShi)shiYing='<span class="shi-ying">世</span>';
      else if(y.isYing)shiYing='<span class="shi-ying ying">应</span>';
      let dongChange='';
      if(y.dong){
        // 变爻：阳变阴 / 阴变阳
        const changeGz=y.gz;
        dongChange=`<span class="dong-change">${y.yang?'阳→阴':'阴→阳'}</span>`;
      }
      const kongMark=kwZhis.includes(y.zhi)?'<span class="kong-mark">空</span>':'';
      const poMark=yuePoLines.includes(y.idx)?'<span class="kong-mark">破</span>':'';
      h+=`<tr class="${y.dong?'dong-row':''}">`;
      h+=`<td class="liu-shen">${liuShenIcons[shenName]||''}${shenName}</td>`;
      h+=`<td class="liu-qin">${y.liuQin||'—'}${yongIdx&&y.idx===yongIdx?'<span class="ly-yao-mark yong">用</span>':''}</td>`;
      h+=`<td class="yao-sym ${y.dong?'dong':''}">${symStr}${dongSym}</td>`;
      h+=`<td class="gan-zhi">${y.gz||'—'}${kongMark}${poMark}</td>`;
      h+=`<td>${shiYing}</td>`;
      h+=`<td>${dongChange||'—'}</td>`;
      h+=`</tr>`;
    }
    h+=`</tbody></table>`;
    // 基础信息
    h+=`<div class="kv-grid mt8">`;
    h+=`<div class="kv"><span class="k">本卦</span><span class="v">${r.benGua}</span></div>`;
    h+=`<div class="kv"><span class="k">变卦</span><span class="v">${r.bianGua}</span></div>`;
    if(r.huGua)h+=`<div class="kv"><span class="k">互卦</span><span class="v">${r.huGua}</span></div>`;
    h+=`<div class="kv"><span class="k">动爻数</span><span class="v">${r.dongCount}</span></div>`;
    h+=`<div class="kv"><span class="k">日干五行</span><span class="v">${r.dayGanWx}${r.dayZhiWx?' / 日支 '+r.dayZhiWx:''}</span></div>`;
    h+=`</div>`;
    // 专业汇总卡片
    h+=`<div class="kv-grid mt8">`;
    h+=`<div class="kv"><span class="k">卦宫</span><span class="v">${r.palace||'—'}（${r.palaceWx||'—'}）</span></div>`;
    h+=`<div class="kv"><span class="k">世爻</span><span class="v">第 ${r.shiLine} 爻</span></div>`;
    h+=`<div class="kv"><span class="k">应爻</span><span class="v">第 ${r.yingLine} 爻</span></div>`;
    const ys=r.yongShen;
    if(ys)h+=`<div class="kv"><span class="k">用神</span><span class="v">${ys.target}${ys.yao?' · '+ys.yao.gz:''}</span></div>`;
    h+=`<div class="kv"><span class="k">空亡</span><span class="v">${r.kongWang||'—'}</span></div>`;
    if(r.yuePo)h+=`<div class="kv"><span class="k">月破</span><span class="v">${r.yuePo.zhi}${r.yuePo.lines&&r.yuePo.lines.length?'（第'+r.yuePo.lines.join('、')+'爻）':''}</span></div>`;
    h+=`<div class="kv"><span class="k">日辰生克</span><span class="v">${r.dayRiRelation||'—'}</span></div>`;
    h+=`</div>`;
    // 神煞与合局
    const hasHe=(r.sanHe&&r.sanHe.length)||(r.liuHe&&r.liuHe.length);
    const hasFu=(r.fuShen&&r.fuShen.length)||(r.pangFuShen&&r.pangFuShen.length);
    if(hasHe||hasFu){
      h+=`<div class="kv-grid mt8">`;
      if(r.sanHe&&r.sanHe.length)h+=`<div class="kv"><span class="k">三合局</span><span class="v">${r.sanHe.map(s=>s.name).join('、')}</span></div>`;
      if(r.liuHe&&r.liuHe.length)h+=`<div class="kv"><span class="k">六合</span><span class="v">${r.liuHe.map(j=>j.name).join('、')}</span></div>`;
      if(r.fuShen&&r.fuShen.length)h+=`<div class="kv"><span class="k">伏神</span><span class="v">${r.fuShen.map(f=>`第${f.hostPosition}爻伏${f.liuQin}${f.naJia}`).join('，')}</span></div>`;
      if(r.pangFuShen&&r.pangFuShen.length)h+=`<div class="kv"><span class="k">旁伏神</span><span class="v">${r.pangFuShen.map(f=>`第${f.hostPosition}爻伏${f.liuQin}${f.naJia}`).join('，')}</span></div>`;
      h+=`</div>`;
    }
    if(ys&&ys.desc)h+=`<div class="section-note">用神说明：${ys.desc}</div>`;
    // 卦辞彖辞（可折叠）
    if(r.guaCi||r.tuanCi||(r.yaoCi&&r.yaoCi.length)){
      h+=`<div class="ly-classics">`;
      if(r.guaCi)h+=`<details class="ly-details"><summary>卦辞 · ${esc(r.benGua||'本卦')}</summary><div class="ly-details-body">${esc(r.guaCi)}</div></details>`;
      if(r.tuanCi)h+=`<details class="ly-details"><summary>彖辞</summary><div class="ly-details-body">${esc(r.tuanCi)}</div></details>`;
      if(r.yaoCi&&r.yaoCi.length)h+=`<details class="ly-details"><summary>爻辞（初爻至上爻）</summary><div class="ly-details-body">${r.yaoCi.map((yc,i)=>`<div class="ly-yao-ci"><b>${['初','二','三','四','五','上'][i]}爻：</b>${esc(yc)}</div>`).join('')}</div></details>`;
      h+=`</div>`;
    }
    return h;
  }
  function renderTarot(r){
    // 卡牌视觉版：深紫蓝金神秘风 3D 翻转卡牌 + 详情面板（参考 Rider-Waite）
    // 每张大阿卡纳对应符号与元素
    const TAROT_ICONS={
      '愚者':'🌟','魔术师':'♾','女祭司':'🌙','皇后':'🌹','皇帝':'♈','教皇':'⛪','恋人':'💞','战车':'🏛',
      '力量':'🦁','隐士':'🏮','命运之轮':'☸','正义':'⚖','倒吊人':'🙃','死神':'💀','节制':'🏺','恶魔':'😈',
      '高塔':'🗼','星星':'⭐','月亮':'☾','太阳':'☀','审判':'📯','世界':'🌍'
    };
    const isCeltic=r.spread==='celtic';
    let h='';
    if(r.spreadName)h+=`<div class="section-note note-strong">${esc(r.spreadName)}</div>`;
    h+=`<div class="tarot-visual-spread ${isCeltic?'celtic':''}">`;
    r.cards.forEach((c,i)=>{
      const sym=TAROT_ICONS[c.name]||'✦';
      const arcanaLabel=c.arcana==='major'?'大阿卡纳':(c.suit?{wands:'权杖',cups:'圣杯',swords:'宝剑',pentacles:'星币',coins:'星币'}[c.suit]||c.suit:'');
      const cardData=`data-name="${esc(c.name)}" data-up="${c.up?1:0}" data-meaning="${esc(c.meaning||'')}" data-element="${esc(c.element||'')}" data-pos="${esc(c.pos||'')}" data-arcana="${esc(arcanaLabel)}"`;
      h+=`<div class="tarot-visual-card" data-idx="${i}" ${cardData}>`;
      h+=`<div class="tarot-vc-inner">`;
      // 卡背：深蓝紫 + 金色放射 + 日月星辰
      h+=`<div class="tarot-vc-back">`;
      h+=`<div class="tvc-back-rays"></div>`;
      h+=`<div class="tvc-back-emblem">✦</div>`;
      h+=`<div class="tvc-back-title">玄决 TAROT</div>`;
      h+=`</div>`;
      // 卡正面：暖米色 RWS 经典 + 双层金边
      h+=`<div class="tarot-vc-front ${c.up?'':'reversed'}">`;
      h+=`<div class="tarot-vc-num">${c.key||''}</div>`;
      h+=`<div class="tarot-vc-sym">${sym}</div>`;
      h+=`<div class="tarot-vc-name">${c.name}</div>`;
      h+=`<div class="tarot-vc-element">${c.element||arcanaLabel}</div>`;
      h+=`<div class="tarot-vc-status ${c.up?'up':'rev'}">${c.up?'正位':'逆位'}</div>`;
      h+=`<div class="tarot-vc-pos">${c.pos||''}</div>`;
      h+=`</div></div></div>`;
    });
    h+=`</div>`;
    h+=`<div class="section-note note-center">点击卡牌翻面查看详情</div>`;
    // 详情面板：默认显示第一张
    const c0=r.cards[0];
    h+=`<div class="tarot-detail-panel" id="tarotDetailPanel">`;
    h+=`<div class="tdp-name">${c0.name}<span class="${c0.up?'tdp-up':'tdp-rev'}">${c0.up?'正位':'逆位'}</span></div>`;
    if(c0.element)h+=`<div class="tdp-element">元素 / 对应：${c0.element}</div>`;
    if(c0.pos)h+=`<div class="tdp-element">位置：${c0.pos}</div>`;
    h+=`<div class="tdp-meaning">${c0.meaning||''}</div>`;
    h+=`</div>`;
    return h;
  }
  function renderBaZi(r){
    let h=`<div class="bazi-pillars">`;
    r.pillars.forEach(p=>{
      h+=`<div class="bazi-col ${p.name==='日柱'?'day':''}">`;
      h+=`<div class="bc-t">${p.name}</div>`;
      h+=`<div class="bc-gz">${p.gz}</div>`;
      h+=`<div class="bc-wx">${p.ganWx}/${p.zhiWx}</div>`;
      h+=`<div class="bc-shen">${p.ganShen}</div>`;
      // 地支藏干 + 十神
      if(p.cang&&p.cang.length){
        const cangStr=p.cang.map(c=>c.gan+'('+c.shen+')').join(' ');
        h+=`<div class="bc-cang">${cangStr}</div>`;
      }else if(p.unknown){
        h+=`<div class="bc-cang muted">—</div>`;
      }
      h+=`</div>`;
    });
    h+=`</div>`;
    // 五行力量图：四柱干支(wxCount) + 含藏干(wxCountAll)
    h+=`<div class="wx-bar"><div class="wx-bar-title">四柱干支五行</div>`;
    Object.keys(r.wxCount).forEach(k=>{
      h+=`<div class="wx-pill"><div class="wp-n">${k}</div><div class="wp-c">${r.wxCount[k]}</div></div>`;
    });
    h+=`</div>`;
    if(r.wxCountAll){
      h+=`<div class="wx-bar"><div class="wx-bar-title">含藏干五行</div>`;
      Object.keys(r.wxCountAll).forEach(k=>{
        h+=`<div class="wx-pill"><div class="wp-n">${k}</div><div class="wp-c">${r.wxCountAll[k]}</div></div>`;
      });
      h+=`</div>`;
    }
    // 基础信息 + 流年流月
    h+=`<div class="kv-grid mt8">`;
    h+=`<div class="kv"><span class="k">日主</span><span class="v">${r.dayGan}（${r.dayWx}）</span></div>`;
    h+=`<div class="kv"><span class="k">强弱</span><span class="v">${r.dayStrong?'偏强':'偏弱'}</span></div>`;
    h+=`<div class="kv"><span class="k">五行</span><span class="v">${r.wxStr}</span></div>`;
    h+=`<div class="kv"><span class="k">参考用神</span><span class="v">${r.yongShen}</span></div>`;
    if(r.liuNian&&r.liuNian.gz)h+=`<div class="kv"><span class="k">当前流年</span><span class="v">${r.liuNian.gz}</span></div>`;
    if(r.liuYue&&r.liuYue.gz)h+=`<div class="kv"><span class="k">当前流月</span><span class="v">${r.liuYue.gz}</span></div>`;
    h+=`</div>`;
    // 大运列表：标记当前大运
    if(r.daYun&&r.daYun.pillars&&r.daYun.pillars.length){
      let curIdx=-1;
      if(r.birthDate){
        const now=new Date();
        const age=(now-r.birthDate)/(365.25*86400000);
        const startAge=r.daYun.startAge||0;
        if(age>=startAge){
          curIdx=Math.floor((age-startAge)/10);
          if(curIdx>=r.daYun.pillars.length)curIdx=r.daYun.pillars.length-1;
          if(curIdx<0)curIdx=-1;
        }
      }
      h+=`<div class="dayun-row">`;
      h+=`<div class="dayun-title">大运（${r.daYun.forward?'顺排':'逆排'}，起运 ${r.daYun.startAge} 岁）</div>`;
      h+=`<div class="dayun-list">`;
      r.daYun.pillars.forEach((dy,i)=>{
        const isCur=i===curIdx;
        h+=`<div class="dayun-item${isCur?' cur':''}">`;
        h+=`<div class="dy-gz">${dy.gz}</div>`;
        h+=`<div class="dy-age">${dy.age}岁起</div>`;
        if(isCur)h+=`<div class="dy-mark">当前</div>`;
        h+=`</div>`;
      });
      h+=`</div></div>`;
    }
    return h;
  }
  function renderZiWei(r){
    if(!r||!r.astrolabe)return '<div class="section-note">紫微斗数排盘数据异常</div>';
    const a=r.astrolabe;
    let h=`<div class="zw-summary">`;
    // 夏令时提示（只提示不自动扣减：程序无法区分用户报的是钟表读数还是已换算时间）
    if(r.dstHint)h+=`<div class="zw-dst">${esc(r.dstHint)}</div>`;
    h+=`<div class="kv-grid">`;
    h+=`<div class="kv"><span class="k">命宫</span><span class="v">${r.soulPalace||'未知'}</span></div>`;
    h+=`<div class="kv"><span class="k">身宫</span><span class="v">${r.bodyPalace||'未知'}</span></div>`;
    h+=`<div class="kv"><span class="k">命主</span><span class="v">${a.soul||'未知'}</span></div>`;
    h+=`<div class="kv"><span class="k">身主</span><span class="v">${a.body||'未知'}</span></div>`;
    h+=`<div class="kv"><span class="k">五行局</span><span class="v">${a.fiveElementsClass||'未知'}</span></div>`;
    h+=`<div class="kv"><span class="k">出生时间</span><span class="v">${r.solarDate||''} ${a.time||''}</span></div>`;
    if(r.solarTime){
      const st=r.solarTime;
      h+=`<div class="kv"><span class="k">真太阳时</span><span class="v">${pad(st.hour)}:${pad(st.minute)}${st.dayOffset?'（'+(st.dayOffset>0?'次日':'前一日')+'）':''}</span></div>`;
      h+=`<div class="kv"><span class="k">时间校正</span><span class="v">经度 ${window.ZiweiSolar?global.ZiweiSolar.formatSignedMinutes(st.longitudeCorrectionMinutes):''} 分 · 均时差 ${window.ZiweiSolar?global.ZiweiSolar.formatSignedMinutes(st.equationOfTimeMinutes):''} 分</span></div>`;
    }
    h+=`</div>`;
    if(r.majorStars&&r.majorStars.length){
      h+=`<div class="section-note">命宫主星：${r.majorStars.join('、')}</div>`;
    }
    // 命宫气质摘要（格局库附带）
    if(r.mingSummary&&(r.mingSummary.nature||(r.mingSummary.keywords&&r.mingSummary.keywords.length))){
      const ms=r.mingSummary;
      h+=`<div class="zw-ming">${ms.nature?('<b>'+esc(ms.nature)+'</b>'):''}${ms.keywords&&ms.keywords.length?' · '+ms.keywords.join('、'):''}</div>`;
    }
    // 命格识别（来源：Renhuai123/ziwei-doushu patterns.ts，MIT）
    if(r.patterns&&r.patterns.length){
      const lvLabel={excellent:'上格',good:'吉格',neutral:'平格',caution:'留意'};
      h+=`<div class="section-title">命格识别 · ${r.patterns.length}</div><div class="zw-patterns">`;
      r.patterns.forEach(p=>{
        const lv=p.level||'neutral';
        h+=`<div class="zw-pat lv-${escAttr(lv)}">`;
        h+=`<div class="zw-pat-h"><span class="zw-pat-name">${esc(p.name||'')}</span><span class="zw-pat-lv">${lvLabel[lv]||''}</span></div>`;
        if(p.description)h+=`<div class="zw-pat-desc">${esc(p.description)}</div>`;
        const srcTxt=p.source||(p.palaces&&p.palaces.length?('宫位：'+p.palaces.join('、')):'');
        if(srcTxt)h+=`<div class="zw-pat-src">${esc(srcTxt)}</div>`;
        h+=`</div>`;
      });
      h+=`</div>`;
    }
    // 十二宫简表：宫名 + 宫干支 + 主星 + 辅星（参考 react-iztro 布局，分字号显示）
    if(a.palaces&&a.palaces.length===12){
      const shenMap={};
      (r.shierShen||[]).forEach(s=>{if(s&&s.name)shenMap[s.name]=s;});
      h+=`<div class="zw-palaces">`;
      a.palaces.forEach(pal=>{
        const stars=(pal.majorStars||[]).map(s=>s.name+(s.brightness?('('+s.brightness+')'):'')).filter(Boolean).join('、')||'无主星';
        const minor=(pal.minorStars||[]).map(s=>s.name).filter(Boolean).join('、');
        const adj=(pal.adjectiveStars||[]).map(s=>s.name).filter(Boolean).join('、');
        const gz=(pal.heavenlyStem||'')+(pal.earthlyBranch||'');
        const sh=shenMap[pal.name];
        const isSoul=pal.name===r.soulPalace;
        const isBody=pal.name===r.bodyPalace;
        h+=`<div class="zw-palace${isSoul?' soul':''}${isBody?' body':''}">`;
        h+=`<div class="zwp-head"><span class="zwp-name">${pal.name}</span><span class="zwp-gz">${gz}</span></div>`;
        h+=`<div class="zwp-stars">${stars}</div>`;
        if(minor)h+=`<div class="zwp-minor">${minor}</div>`;
        if(adj)h+=`<div class="zwp-adj">${adj}</div>`;
        if(sh)h+=`<div class="zwp-shen">${esc(sh.changsheng12||'—')}·${esc(sh.boshi12||'—')}</div>`;
        if(isSoul)h+=`<div class="zwp-tag tag-soul">命</div>`;
        if(isBody)h+=`<div class="zwp-tag tag-body">身</div>`;
        h+=`</div>`;
      });
      h+=`</div>`;
      h+=`<div class="section-note muted">宫位末行为十二神（长生十二神·博士十二神），按顺时针排列。</div>`;
    }
    h+=`<div class="section-note muted">紫微斗数提供命宫主星与十二宫星曜分布参考，用于自我觉察，不做确定性命运论断。</div>`;
    h+=`</div>`;
    return h;
  }
  function renderQimen(r){
    if(!r||!r.palaces)return '<div class="section-note">奇门遁甲排盘数据异常</div>';
    const info=r.info;
    let h=`<div class="qimen-summary">`;
    h+=`<div class="kv-grid">`;
    h+=`<div class="kv"><span class="k">节气</span><span class="v">${esc(info.jieqi)}</span></div>`;
    h+=`<div class="kv"><span class="k">局数</span><span class="v">${esc(info.ju)}</span></div>`;
    h+=`<div class="kv"><span class="k">值符</span><span class="v">${esc(info.fu)}</span></div>`;
    h+=`<div class="kv"><span class="k">值使</span><span class="v">${esc(info.shi)}</span></div>`;
    h+=`<div class="kv"><span class="k">空亡</span><span class="v">${esc(info.kong)}</span></div>`;
    h+=`<div class="kv"><span class="k">旬首</span><span class="v">${esc(info.xunshou)}</span></div>`;
    h+=`<div class="kv"><span class="k">用神</span><span class="v">${esc(r.targetName||'—')}${r.targetPal?'·'+r.targetPal.key+'宫':''}</span></div>`;
    h+=`<div class="kv"><span class="k">日/时干</span><span class="v">${esc(info.siZhu.day)}/${esc(info.siZhu.time)}</span></div>`;
    h+=`</div>`;
    // 九宫格：神/星/门/天盘/地盘
    h+=`<div class="qimen-grid">`;
    // 洛书布局 4-9-2 / 3-5-7 / 8-1-6
    const layout=[[4,9,2],[3,5,7],[8,1,6]];
    layout.forEach(row=>{
      h+=`<div class="qimen-row">`;
      row.forEach(num=>{
        const p=r.palaces.find(x=>x.num===num);
        const isTarget=p&&r.targetPal&&p.key===r.targetPal.key;
        const isDay=p&&r.dayPal&&p.key===r.dayPal.key;
        const isTime=p&&r.timePal&&p.key===r.timePal.key;
        h+=`<div class="qimen-cell${isTarget?' target':''}${isDay?' day':''}${isTime?' time':''}">`;
        h+=`<div class="qm-num">${num}</div>`;
        if(p){
          if(p.god)h+=`<div class="qm-god">${esc(p.god)}</div>`;
          if(p.star)h+=`<div class="qm-star">${esc(p.star)}</div>`;
          if(p.gate)h+=`<div class="qm-gate">${esc(p.gate)}</div>`;
          if(p.tianpan)h+=`<div class="qm-tianpan">${esc(p.tianpan).replace(/\n/g,'/')}</div>`;
          if(p.base)h+=`<div class="qm-base">${esc(p.base).replace(/\n/g,'/')}</div>`;
        }
        h+=`</div>`;
      });
      h+=`</div>`;
    });
    h+=`</div>`;
    h+=`<div class="section-note muted">奇门遁甲以九宫星门神布局参考当下时空趋势，用于决策辅助，不做确定性预测。</div>`;
    h+=`</div>`;
    return h;
  }
  function sensitiveHint(cat){
    const map={selfHarm:'请拨打心理援助热线 400-161-9995 或联系专业心理机构。本应用无法处理危机情况。',medical:'健康问题请咨询专业医生，术数仅供参考，不作诊断依据。',legal:'法律问题请咨询专业律师，术数不作判决预测。',invest:'投资有风险，术数不作收益承诺，请理性决策。'};
    return map[cat]||'该问题超出参考范围，建议咨询专业人士。';
  }
  function crossHint(s,p){
    const map={'六爻':'以大六壬三传为用神参考，倾向一致。','梅花易数':'体用关系参考，短期趋势与主盘相近。','小六壬':'快速吉凶参考，倾向 '+p.tendency+'。','塔罗':'心理投射工具，不作确定预测，用于觉察决策心理。','八字':'长期倾向参考，需结合流年。','紫微斗数':'基于出生日期的命盘排布参考，用于自我觉察。','黄历':'今日宜忌参考，见首页黄历卡。'};
    return map[s]||'多术数综合参考，请结合现实判断。';
  }
  // T3 多盘交叉摘要卡片渲染
  function renderCrossSummary(cross){
    if(!cross)cross={consistent:[],conflict:[],advice:[],signals:[],reviewDays:21,consensusScore:0,tendency:'宜观察',disclaimer:''};
    // 不再计算/展示"共识度"：多门术数依据不同，说法相近不等于多份独立证据。
    let h=`<div class="card"><h3>并列对照 <span class="h-sub">不同方法，不互相验证</span></h3>`;
    h+=`<div class="cross-header">`;
    h+=`<div class="cross-tendency"><span class="tend-tag ${cross.tendency==='宜主动'?'good':(cross.tendency==='宜谨慎'?'warn':'calm')}">主盘倾向 ${esc(cross.tendency||'宜观察')}</span></div>`;
    h+=`</div>`;
    // 相同倾向
    h+=`<div class="cross-sec"><div class="cross-sec-title">说法相近的地方</div>`;
    if(cross.consistent&&cross.consistent.length){
      cross.consistent.forEach(item=>{
        h+=`<div class="cross-item cross-consistent"><span class="cross-desc">${item.desc||''}</span>`;
        if(item.shushu&&item.shushu.length){
          h+=`<span class="cross-shushu-tags">${item.shushu.map(s=>`<span class="cross-shushu-tag">${s}</span>`).join('')}</span>`;
        }
        h+=`</div>`;
      });
    }else{
      h+=`<div class="cross-item">暂无明显一致信号</div>`;
    }
    h+=`</div>`;
    // 冲突点
    h+=`<div class="cross-sec"><div class="cross-sec-title">说法不同的地方</div>`;
    if(cross.conflict&&cross.conflict.length){
      cross.conflict.forEach(item=>{
        h+=`<div class="cross-item cross-conflict"><span class="cross-desc">${item.desc||''}</span>`;
        if(item.shushu&&item.shushu.length){
          h+=`<span class="cross-shushu-tags">${item.shushu.map(s=>`<span class="cross-shushu-tag">${s}</span>`).join('')}</span>`;
        }
        h+=`</div>`;
      });
    }else{
      h+=`<div class="cross-item">暂无明显冲突信号</div>`;
    }
    h+=`</div>`;
    // 综合建议
    h+=`<div class="cross-sec"><div class="cross-sec-title">可以怎么用</div>`;
    if(cross.advice&&cross.advice.length){
      cross.advice.forEach(a=>{h+=`<div class="cross-item">${a}</div>`;});
    }else{
      h+=`<div class="cross-item">暂无综合建议</div>`;
    }
    h+=`</div>`;
    // 观察信号
    h+=`<div class="cross-sec"><div class="cross-sec-title">观察信号</div>`;
    if(cross.signals&&cross.signals.length){
      cross.signals.forEach(s=>{h+=`<div class="cross-item">${s}</div>`;});
    }else{
      h+=`<div class="cross-item">暂无观察信号</div>`;
    }
    h+=`</div>`;
    // 复盘建议
    h+=`<div class="cross-sec"><div class="cross-sec-title">复盘建议</div>`;
    h+=`<div class="cross-item">建议 ${cross.reviewDays||21} 天后复盘</div>`;
    h+=`</div>`;
    // 免责声明
    h+=`<div class="cross-disclaimer">${cross.disclaimer||''}</div>`;
    h+=`</div>`;
    return h;
  }
  // 跳转到典籍 Tab 并高亮指定古籍段落
  function jumpToClassic(passageId){
    if(!passageId)return;
    state.classicsHighlight=passageId;
    // 清除筛选条件，确保目标段落可见
    if(state.classics){
      state.classics.q='';
      state.classics.book='';
      state.classics.favOnly=false;
    }
    // 跳转到典籍 Tab（顶级 Tab），清空返回栈
    navReset();
    state.tab='classics';
    renderTab();
  }
  // 根据当前 ask 的术数类型重新起课并刷新结果页
  async function recomputeCurrentBoard(a){
    const name=(a.shushu&&a.shushu[0])||'大六壬';
    if(name!=='大六壬')await ensureVendorsFor(name);
    if(name==='大六壬'){
      const comp=computeDaliuren(new Date(),a.bg?a.bg.questionType:'其他');
      state.currentKe=comp;
      a.computed={comp};
      a.shushu=['大六壬'];
    }else{
      const res=ShuShu.compute(name,new Date());
      if(!res){toast(name+' 暂不可用');return;}
      a.computed={shushuResults:{[name]:res},shushu:[name]};
      a.shushu=[name];
    }
    a.step=5;
    renderTab();
    setTimeout(()=>bindResult(a),30);
    toast('已重新起课');
  }
  function bindResult(a){
    const c=a.computed;const comp=c.comp;
    // 模式切换（chip 就地替换三层内容区：保持滚动位置，不打断进行中的解读流）
    const tg=document.querySelectorAll('.mode-toggle button');
    if(tg.length)tg.forEach(b=>b.onclick=()=>{
      const mode=b.dataset.mode;
      if(mode===state.boardMode)return;
      state.boardMode=mode;
      tg.forEach(x=>x.classList.toggle('on',x===b));
      const tierBody=$('#dlTierBody');
      const c=a.computed;
      if(tierBody&&c&&c.comp){
        tierBody.innerHTML=tierHtml(c.comp.ke,c.comp.plain,mode);
      }else{
        renderTab();
      }
    });
    const btnSave=$('#btnSaveCase');if(btnSave)btnSave.onclick=()=>saveCurrentAsCase(a);
    // 判断与行动：先留在当前 a 上；若已建档则同步写回案例
    const btnPlan=$('#btnSavePlan');
    if(btnPlan)btnPlan.onclick=()=>{
      const g=id=>{const e=$('#'+id);return e?String(e.value||'').trim():'';};
      a.plan={judgment:g('fMyJudge'),action:g('fPlanAction'),signals:g('fPlanSignal'),reviewAt:g('fPlanDate')};
      if(a.savedCaseId){
        const cc=Store.getCase(a.savedCaseId);
        if(cc){
          cc.myJudge=a.plan.judgment;
          cc.actions=a.plan.action?[a.plan.action]:[];
          cc.signals=XD.splitList(a.plan.signals);
          if(a.plan.reviewAt){const t=new Date(a.plan.reviewAt+'T00:00:00');if(!isNaN(t))cc.reviewDue=t.getTime();}
          cc.plan=a.plan;
          Store.saveCase(cc);
        }
      }
      haptic(12);toast('已记下你的判断','ok');
    };
    // 结果页即时分享：不落库，直接用当前盘面构造分享卡
    document.querySelectorAll('.share-result-btn').forEach(b=>b.onclick=()=>{haptic(10);shareCase(casePayload(a));});
    // 依据来源折叠
    document.querySelectorAll('.src-collapse[data-sc]').forEach(el=>{
      el.onclick=()=>{
        const body=document.getElementById(el.dataset.sc);
        if(body){const open=body.style.display!=='none';body.style.display=open?'none':'';el.textContent=open?'展开 ▸':'收起 ▾';}
      };
    });
    // AI 深度解读（解读完成后底部直接变对话区，可继续追问）
    const btnAI=$('#btnAIDeep');
    if(btnAI)btnAI.onclick=()=>runAIDeepRead(a);
    // 视频片段 AI 智能分析
    const btnVideo=$('#btnVideoAI');
    if(btnVideo)btnVideo.onclick=()=>{haptic(10);openVideoAiModal();};
    // 底部操作按钮（重试 / 返回）
    const btnRetry2=$('#btnDlRetry2');
    if(btnRetry2)btnRetry2.onclick=()=>{
      if(_aiAbort){try{_aiAbort.abort();}catch(e){}_aiAbort=null;}
      if(a._placeholder||a._shushuOnly||a._quick){
        recomputeCurrentBoard(a);
      }else{
        // 问事向导：回到术数选择步骤；同步消费结果页历史记录
        if(state.navStack.length>0){
          navBack();
        }else{
          a.step=3;a.computed=null;renderTab();
        }
      }
    };
    const btnHome=$('#btnDlHome');
    if(btnHome)btnHome.onclick=()=>{
      if(_aiAbort){try{_aiAbort.abort();}catch(e){}_aiAbort=null;}
      if(a._placeholder||a._shushuOnly||a._quick){
        // 盘面/快签入口：走导航栈返回
        navBack();
      }else{
        // 问事向导：返回首页；清空返回栈
        navReset();
        state.ask=null;state.tab='home';renderTab();
      }
    };
    // 大六壬盘面交互详情（点击四课/三传/宫位）
    if(comp)bindDaliurenDetails(comp.ke);
    // 古籍引用「查看原文」跳转
    document.querySelectorAll('.cc-jump[data-jump-id]').forEach(btn=>{
      btn.onclick=()=>jumpToClassic(btn.dataset.jumpId);
    });
    // 塔罗卡牌点击翻面 + 详情面板更新
    document.querySelectorAll('.tarot-visual-card').forEach(card=>{
      card.onclick=()=>{
        // 翻转动画
        card.classList.toggle('flipped');
        // 更新详情面板
        const name=card.dataset.name||'';
        const up=card.dataset.up==='1';
        const meaning=card.dataset.meaning||'';
        const element=card.dataset.element||'';
        const pos=card.dataset.pos||'';
        const arcana=card.dataset.arcana||'';
        const panel=$('#tarotDetailPanel');
        if(panel&&name){
          let html=`<div class="tdp-name">${esc(name)}<span class="${up?'tdp-up':'tdp-rev'}">${up?'正位':'逆位'}</span></div>`;
          if(arcana||element)html+=`<div class="tdp-element">${arcana?esc(arcana)+' · ':''}${element?'元素 / 对应：'+esc(element):''}</div>`;
          if(pos)html+=`<div class="tdp-element">位置：${esc(pos)}</div>`;
          html+=`<div class="tdp-meaning">${esc(meaning)}</div>`;
          panel.innerHTML=html;
        }
      };
    });
  }
  // 离线/容器内的规则化解读兜底：复用 AI.generateAI 已有的确定性输出，不走网络
  function renderLocalDeepRead(card,out,badge,a,opts){
    if(badge)badge.textContent=(opts&&opts.demoLeft!==undefined)?'本地演示':'本地规则';
    card.classList.remove('hidden');
    let segs=[];
    try{
      const c=a.computed||{};
      const ke=c.comp&&c.comp.ke;
      const plain=c.comp&&c.comp.plain;
      if(ke&&plain&&AI.generateAI)segs=AI.generateAI(ke,plain,a.bg||{},Store.getSettings());
    }catch(e){}
    if(!segs.length){
      out.innerHTML='<div class="ai-pending">当前为本地规则模式。可在「我的 → 模型配置」中填入 API Key 以启用大模型解读。</div>';
      return;
    }
    let html=segs.map(s=>
      '<div class="ai-seg"><div class="ai-seg-t">'+esc(s.t)+(s.tag?' '+s.tag:'')+'</div><div class="ai-seg-c">'+(s.c||'')+'</div></div>'
    ).join('');
    if(opts&&opts.demoLeft!==undefined){
      // 体验模式必须说清「这不是大模型」：否则用户会把规则化断语当成 AI 解读，
      // 也会把后面「配 Key」的引导理解成「刚才那段是 AI 生成的」。
      html='<div class="ai-warn">本地演示模式：尚未配置 AI 模型，以下为<b>盘面规则的本地梳理</b>，非大模型解读。'
        +'剩余试用 '+opts.demoLeft+' 次；填入 API Key（仅 1 项）即可获得多轮追问与典籍出处。</div>'+html;
    }
    out.innerHTML=html;
  }
  // 调用 LLM 生成 AI 深度解读（流式 / 非流式统一处理）
  // 切页/重复触发时取消上一次请求，避免内存泄漏与离屏 DOM 写入
  async function runAIDeepRead(a){
    const c=a.computed;
    const cfg=Store.getSettings();
    const card=$('#aiOutputCard');
    const out=$('#aiOutput');
    const badge=$('#aiModelBadge');
    if(!card||!out)return;
    // 分级准入：离线/容器 → 规则化兜底（不走网络）；无 Key → 体验模式演示解读
    if(aiMode()==='local'){
      notifyOfflineDegrade('AI 深度解读');
      renderLocalDeepRead(card,out,badge,a);
      return;
    }
    const demoMode=aiMode()==='demo';
    if(demoMode){
      // 【断链修复】此前这里只判额度、然后照常走 callLLM —— 而 callLLM 在无 Key 时
      // 必然抛「未配置 API Key」，于是零配置用户点「深度解读」100% 失败，
      // 引导语承诺的「先试用 N 次，立即体验完整交互」是空话。
      // 现在体验模式不发任何网络请求：消耗一次试用额度，改为渲染本地规则化解读，
      // 并在卡片顶部明说这不是大模型输出。
      if(AI.demoQuotaRemaining()<=0){
        modal('试用次数已用完','本地演示共 '+AI.demoQuotaMax()+' 次，已全部用完。填入 API Key 后即可无限次使用大模型解读。',()=>{state.tab='me';renderTab();},()=>{},'去配置');
        return;
      }
      const left=AI.demoQuotaConsume();
      renderLocalDeepRead(card,out,badge,a,{demoLeft:left});
      toast('本地演示：已用规则化解读代替大模型（剩余 '+left+' 次）','info');
      return;
    }
    // 取消上一次请求
    if(_aiAbort){try{_aiAbort.abort();}catch(e){}}
    const ctrl=new AbortController();
    _aiAbort=ctrl;
    card.classList.remove('hidden');
    if(badge)badge.textContent=cfg.aiModel||'模型';
    out.innerHTML='<div class="ai-pending">正在生成解读（'+esc(cfg.aiProvider)+' · '+esc(cfg.aiModel)+'）…</div>';
    try{
      // RAG：从古籍知识库检索相关段落并注入用户 prompt
      let userPrompt=AI.buildMultiShuUserPrompt(c.comp,c.shushuResults,a.bg,cfg);
      try{
        ClassicLibrary.loadIndex();
        // 提取主盘与辅盘的盘面特征，用于 RAG 加权检索
        const mainShu=(a.shushu&&a.shushu.length)?a.shushu[0]:'大六壬';
        const mainResult=(c.comp&&c.comp.ke)?c.comp.ke:((c.shushuResults&&c.shushuResults[mainShu])?c.shushuResults[mainShu].result:null);
        const features=ClassicLibrary.extractBoardFeatures(mainShu,mainResult);
        // 合并辅盘特征
        Object.keys(c.shushuResults||{}).forEach(k=>{features.push(...ClassicLibrary.extractBoardFeatures(k,c.shushuResults[k].result));});
        const shuNames=Object.keys(c.shushuResults||{});
        if(a.shushu&&a.shushu.length){
          a.shushu.forEach(s=>{if(!shuNames.includes(s))shuNames.push(s);});
        }
        const q=[a.bg.questionType,a.bg.title,a.bg.desc].filter(Boolean).join(' ');
        // 先走向量知识库（服务端 /v1/kb/search）；未配置/离线/失败时回退到本地关键词检索
        const vectorQuery=(q+' '+(features||[]).slice(0,24).join(' ')).trim();
        let ragPassages=null;
        try{ ragPassages=await ClassicLibrary.searchVector(vectorQuery,{k:5}); }catch(e){}
        // 向量检索要求登录云同步：未登录时不能静默降级，必须让用户看见
        state.ragVectorNote='';
        if(!ragPassages||!ragPassages.length){
          if(typeof ClassicLibrary.vectorUnavailableReason==='function'){
            const why=ClassicLibrary.vectorUnavailableReason();
            if(why==='logged_out'){
              state.ragVectorNote='未登录云同步：古籍向量检索不可用，已改用本地关键词检索。';
              toast(state.ragVectorNote,'info');
            }
          }
          // 本地检索需等古籍分批加载（异步），用 searchAsync 而不是同步 search
          ragPassages=await ClassicLibrary.searchAsync({shushu:shuNames,query:q,board_features:features,limit:5});
        }
        // 保存到全局状态，供依据来源面板渲染
        state.currentRagPassages=ragPassages;
        userPrompt=AI.appendClassicsToPrompt(userPrompt,ragPassages);
      }catch(e){/* 古籍检索失败不阻塞主流程 */}
      const messages=[
        {role:'system',content:AI.buildSystemPrompt(cfg)},
        {role:'user',content:userPrompt}
      ];
      const opts={stream:cfg.aiStream!==false,signal:ctrl.signal,scene:'classics'};
      if(opts.stream){
        let first=true,lastTime=0;
        opts.onDelta=(delta,full)=>{
          if(first){out.innerHTML='';first=false;}
          // 节流：每 80ms 至多重渲染一次（避免长输出 O(n²) 卡顿）
          const now=Date.now();
          if(now-lastTime<80)return;
          lastTime=now;
          out.innerHTML=AI.renderMarkdown(full);
          out.scrollTop=out.scrollHeight;
        };
      }
      const txt=await AI.callLLM(messages,opts);
      // 流式结束时最终渲染一次（保证完整文本）
      out.innerHTML=AI.renderMarkdown(txt);
      // 二次检测禁止词（仅提示用户，不删改原文）
      const forbidden=AI.hasForbidden(txt);
      if(forbidden.length){
        const note=document.createElement('div');
        note.className='ai-warn';
        note.textContent='系统检测到 '+forbidden.length+' 处绝对化措辞，已标注。请理性参考。';
        out.appendChild(note);
      }
      // 保存到案例（若已存则更新）
      if(a.savedCaseId){
        const cs=Store.getCase(a.savedCaseId);
        if(cs){cs.aiReading=txt;Store.saveCase(cs);}
      }else{
        a.aiReading=txt;
      }
      // 建立多轮对话线程，把解读结果注入为 assistant 上下文，使后续追问可基于解读继续
      // 若案例已保存，threadId 携带 caseId，让「案例 → 会话」可互相定位
      const threadId=a.savedCaseId?('result_'+a.savedCaseId):('result_'+Date.now().toString(36));
      AI.startChat(threadId,AI.buildSystemPrompt(cfg),userPrompt);
      AI.injectAssistant(threadId,txt);
      a._chatThreadId=threadId;
      // 解读完成后，在卡片底部显示追问输入区（AI 解读与顾问合一）
      showFollowupInput(card,threadId,a);
    }catch(e){
      if(e.name==='AbortError'||(e.message&&e.message.includes('中止'))){
        // 被取消不显示错误
        return;
      }
      // 错误信息用 textContent 渲染（避免响应体 XSS）
      out.innerHTML='';
      const errBox=document.createElement('div');
      errBox.className='ai-error';
      errBox.textContent='✗ 调用失败：'+e.message;
      out.appendChild(errBox);
      const tip=document.createElement('div');
      tip.className='section-note';
      tip.style.marginTop='8px';
      tip.textContent='建议：1. 检查「我的 → 玄顾问 → 模型配置」中 BaseUrl / API Key / 模型名是否正确；2. 若用 Anthropic 协议，请通过支持 CORS 的中转站；3. 网络不通可先用盘面内置的「玄学解读」（离线规则）查看要点。';
      out.appendChild(tip);
      // 内联重试按钮：错误时无需滚回顶部即可重试
      const retryBox=document.createElement('div');
      retryBox.style.marginTop='10px';
      retryBox.style.display='flex';
      retryBox.style.gap='8px';
      const btnRetry=document.createElement('button');
      btnRetry.className='btn gold sm';
      btnRetry.textContent='重新生成解读';
      btnRetry.onclick=()=>runAIDeepRead(a);
      const btnTest=document.createElement('button');
      btnTest.className='btn sm';
      btnTest.textContent='去测试连接';
      btnTest.onclick=()=>{
        state.tab='me';
        renderTab();
        setTimeout(()=>{
          const card=$('#aiConfigCard');
          if(card){card.scrollIntoView({behavior:'smooth',block:'center'});}
        },60);
      };
      retryBox.appendChild(btnRetry);
      retryBox.appendChild(btnTest);
      out.appendChild(retryBox);
    }finally{
      // 只清自己那一个控制器：若期间已发起新请求（_aiAbort 已被换成新的），
      // 无条件置空会让新请求失去取消能力，且下一次 abort() 变成 no-op。
      if(_aiAbort===ctrl)_aiAbort=null;
    }
  }
  // ---------- 视频片段 AI 智能分析 ----------
  // 与「深度解读」是两条独立的路：那边读盘面（纯文本 + 术数提示词），
  // 这边看画面（多模态 + 视频专用提示词）。模型必须支持 video_url，
  // 服务端会按能力过滤模型池，前端只负责选片、校验、提示与渲染。
  const VIDEO_MAX_BYTES=16*1024*1024;   // 16MB 原文件 ≈ 21MB base64，卡在服务端 24MB bodyLimit 内
  const VIDEO_OK_EXT=['mp4','mov','mkv','m4v'];
  function videoExt(name){
    const m=/\.([a-z0-9]+)$/i.exec(String(name||'').toLowerCase());
    return m?m[1]:'';
  }
  // 选片弹窗：本地文件（转 base64 内联）或公网直链（交给上游自己去拉）
  function openVideoAiModal(){
    const body=
      '<div class="field"><label>视频文件</label>'
      +'<input type="file" id="vaFile" accept="video/mp4,video/quicktime,video/x-matroska,.mp4,.mov,.mkv">'
      +'<div class="section-note">支持 MP4 / MOV / MKV，单个不超过 16MB（转 base64 后约 21MB）。</div></div>'
      +'<div class="field"><label>或填公网直链</label>'
      +'<input type="text" id="vaUrl" placeholder="https://…可直接访问的视频地址">'
      +'<div class="section-note">填了就用链接，不再读取本地文件；大文件建议走这条路。</div></div>'
      +'<div class="field"><label>分析侧重（可选）</label>'
      +'<textarea id="vaFocus" placeholder="例如：只关心画面里出现的文字与时间点"></textarea></div>'
      +'<div class="section-note">视频需先上传与审核，通常耗时 30 秒到 3 分钟，请勿中途离开。</div>';
    modal('视频片段 AI 智能分析',body,()=>{startVideoAi();},()=>{},'开始分析');
  }
  function readAsDataURL(file){
    return new Promise((resolve,reject)=>{
      try{
        const fr=new FileReader();
        fr.onload=()=>resolve(String(fr.result||''));
        fr.onerror=()=>reject(new Error('文件读取失败'));
        fr.readAsDataURL(file);
      }catch(e){reject(e);}
    });
  }
  async function startVideoAi(){
    const fileEl=$('#vaFile'),urlEl=$('#vaUrl'),focusEl=$('#vaFocus');
    const url=((urlEl&&urlEl.value)||'').trim();
    const focus=((focusEl&&focusEl.value)||'').trim();
    const file=fileEl&&fileEl.files&&fileEl.files[0];
    closeModal();
    if(!file&&!url){toast('请先选择视频文件或填写视频直链','err');return;}
    let videoUrl=url;
    let srcName='公网直链';
    if(file){
      const ext=videoExt(file.name);
      if(VIDEO_OK_EXT.indexOf(ext)<0){toast('暂不支持该格式，请用 MP4 / MOV / MKV','err');return;}
      if(file.size>VIDEO_MAX_BYTES){toast('视频超过 16MB，请压缩后再试，或改用公网直链','err');return;}
      try{videoUrl=await readAsDataURL(file);}
      catch(e){toast('读取视频文件失败：'+(e.message||e),'err');return;}
      srcName=file.name;
    }else if(!/^https:\/\/\S+$/i.test(url)){
      toast('视频直链必须以 https:// 开头','err');return;
    }
    runVideoAi(videoUrl,focus,srcName);
  }
  async function runVideoAi(videoUrl,focus,srcName){
    const cfg=Store.getSettings();
    const card=$('#videoAiCard'),out=$('#videoAiOutput'),badge=$('#videoAiBadge');
    if(!card||!out)return;
    if(aiMode()==='local'){toast('离线或容器环境不支持视频分析，请联网后再用','err');return;}
    if(_aiAbort){try{_aiAbort.abort();}catch(e){}}
    const ctrl=new AbortController();
    _aiAbort=ctrl;
    card.classList.remove('hidden');
    if(badge)badge.textContent=cfg.aiModel||'云端模型';
    out.innerHTML='<div class="ai-pending">正在分析视频（'+esc(srcName||'视频')+'）… 视频需先下载与审核，通常 30 秒到 3 分钟</div>';
    try{
      card.scrollIntoView({behavior:'smooth',block:'center'});
      const messages=AI.buildVideoMessages(videoUrl,focus);
      // 流式关闭：视频请求走服务端非流式通道（一次返回），前端再合成打字机效果
      const opts={stream:false,signal:ctrl.signal,scene:'video'};
      let first=true,lastTime=0;
      opts.onDelta=(delta,full)=>{
        if(first){out.innerHTML='';first=false;}
        const now=Date.now();
        if(now-lastTime<80)return;
        lastTime=now;
        out.innerHTML=AI.renderMarkdown(full);
      };
      const txt=await AI.callLLM(messages,opts);
      out.innerHTML=AI.renderMarkdown(txt);
      const forbidden=AI.hasForbidden(txt);
      if(forbidden.length){
        const note=document.createElement('div');
        note.className='ai-warn';
        note.textContent='系统检测到 '+forbidden.length+' 处绝对化措辞，已标注。请理性参考。';
        out.appendChild(note);
      }
    }catch(e){
      if(e.name==='AbortError'||(e.message&&e.message.includes('中止')))return;
      out.innerHTML='';
      const errBox=document.createElement('div');
      errBox.className='ai-error';
      errBox.textContent='✗ 视频分析失败：'+e.message;
      out.appendChild(errBox);
      const tip=document.createElement('div');
      tip.className='section-note';
      tip.style.marginTop='8px';
      tip.textContent='建议：1. 云端模式请让站长在后台把支持视频的模型（如 step-5-preview、step-3.7-flash）配进模型池；2. 自带 Key 请在「我的 → 玄顾问 → 模型配置」里换成支持视频的模型；3. 视频过大请压缩或改用公网直链。';
      out.appendChild(tip);
      const retryBox=document.createElement('div');
      retryBox.style.marginTop='10px';
      const btnRetry=document.createElement('button');
      btnRetry.className='btn gold sm';
      btnRetry.textContent='重新分析';
      btnRetry.onclick=()=>openVideoAiModal();
      retryBox.appendChild(btnRetry);
      out.appendChild(retryBox);
    }finally{
      if(_aiAbort===ctrl)_aiAbort=null;
    }
  }
  // ---------- 解读后追问区（AI 解读与顾问合一）----------
  // 在 AI 解读输出卡片底部插入一个内嵌对话区：用户可直接输入追问，流式渲染回复。
  // 复用 AI.chat 多轮线程（解读结果已作为 assistant 上下文注入）。
  // 本地兜底：取本次问事涉及的术数列表
  function shushuListOf(a){
    const list=(a&&a.shushu)||[];
    return Array.isArray(list)?list:[];
  }
  // 本地兜底：把快捷问题 chips 绑到本地规则化内容（点击即展示，无需输入）
  function bindFollowupQuick(shushuList){
    const quickBox=$('#aiFuQuick');
    if(!quickBox)return;
    let quicks=[];
    if(shushuList.includes('八字')||shushuList.includes('紫微斗数'))quicks=Object.keys(AI.getLifetimeDomains());
    else quicks=Object.keys(AI.getRealtimeTopics());
    quicks.slice(0,4).forEach(k=>{
      const chip=el('span','ai-fu-chip');
      chip.textContent=k;
      const prompt=(shushuList.includes('八字')||shushuList.includes('紫微斗数')?AI.getLifetimeDomains():AI.getRealtimeTopics())[k];
      chip.onclick=()=>{
        const box=$('#aiFuMsgs');
        if(!box)return;
        const q=el('div','ai-fu-msg user');
        q.innerHTML='<span class="ai-fu-role">我</span>'+esc(prompt||k);
        box.appendChild(q);
        const ans=el('div','ai-fu-msg assistant');
        ans.innerHTML='<span class="ai-fu-role">玄</span><span class="ai-fu-content">'+AI.renderMarkdown(AI.buildDemoReply(prompt||k,''))+'</span>';
        box.appendChild(ans);
        box.scrollTop=box.scrollHeight;
      };
      quickBox.appendChild(chip);
    });
  }
  // 本地兜底：在追问区展示规则化解读说明，避免出现空白区
  function renderLocalFollowupMessages(box,a){
    if(!box)return;
    const div=el('div','ai-fu-msg assistant');
    div.innerHTML='<span class="ai-fu-role">玄</span><span class="ai-fu-content">'
      +AI.renderMarkdown(['本地规则模式已开启。上方为盘面规则的确定性梳理；点击下方快捷项可查看对应领域的规则化要点。','','配置大模型后，此处可进行真正的多轮追问（跨天保留上下文）。'].join('\n'))
      +'</span>';
    box.appendChild(div);
  }
  function showFollowupInput(card,threadId,a){
    if(!card||!threadId)return;
    // 移除旧的追问区（重新解读时）
    const old=card.querySelector('.ai-followup');
    if(old)old.remove();
    const fu=document.createElement('div');
    fu.className='ai-followup';
    fu.innerHTML=
      '<div class="ai-fu-divider">— 以上为玄学解读，下方可继续追问 —</div>'
      +'<div class="ai-fu-messages" id="aiFuMsgs"></div>'
      +(aiMode()==='local'?'<div class="section-note">当前离线模式，追问将使用本地规则化解读</div>':
        '<div class="ai-fu-input-row">'
        +'<input type="text" id="aiFuInput" class="ai-fu-input" placeholder="输入追问，如「这件事什么时候能有结果？」">'
        +'<button class="btn primary sm" id="aiFuSend">发送</button>'
        +'</div>'
        +'<div class="ai-fu-quick" id="aiFuQuick"></div>');
    card.appendChild(fu);
    // 仅在本地模式下仍需绑定快捷问题（输入框不可用时至少可查看规则条目）
    if(aiMode()==='local'){
      bindFollowupQuick(shushuListOf(a));
      renderLocalFollowupMessages($('#aiFuMsgs'),a);
      return;
    }
    // 快捷问题：根据术数类型提供
    const shushuList=a.shushu||[];
    const quickBox=$('#aiFuQuick');
    if(quickBox){
      let quicks=[];
      if(shushuList.includes('八字')||shushuList.includes('紫微斗数')){
        quicks=Object.keys(AI.getLifetimeDomains());
      }else{
        quicks=Object.keys(AI.getRealtimeTopics());
      }
      quicks.slice(0,4).forEach(k=>{
        const chip=el('span','ai-fu-chip');
        chip.textContent=k;
        chip.onclick=()=>{
          const inp=$('#aiFuInput');
          if(inp){const dmap=shushuList.includes('八字')||shushuList.includes('紫微斗数')?AI.getLifetimeDomains():AI.getRealtimeTopics();inp.value=dmap[k]?dmap[k].prompt:k;}
          $('#aiFuInput').focus();
        };
        quickBox.appendChild(chip);
      });
    }
    const sendBtn=$('#aiFuSend');
    const input=$('#aiFuInput');
    const doSend=async()=>{
      const msg=input.value.trim();
      if(!msg)return;
      input.value='';
      input.disabled=true;
      if(sendBtn){sendBtn.disabled=true;sendBtn.textContent='…';}
      const msgs=$('#aiFuMsgs');
      // 用户气泡
      const ub=el('div','ai-fu-msg user');
      ub.innerHTML='<span class="ai-fu-role">我</span>'+esc(msg);
      msgs.appendChild(ub);
      // AI 气泡（占位）
      const ab=el('div','ai-fu-msg assistant');
      ab.innerHTML='<span class="ai-fu-role">玄</span><span class="ai-fu-content">思考中…</span>';
      msgs.appendChild(ab);
      const contentEl=ab.querySelector('.ai-fu-content');
      msgs.scrollTop=msgs.scrollHeight;
      if(_aiAbort){try{_aiAbort.abort();}catch(e){}}
      const ctrl=new AbortController();
      _aiAbort=ctrl;
      try{
        const cfg2=Store.getSettings();
        let first=true,lastTime=0;
        const reply=await AI.chat(threadId,msg,{
          stream:cfg2.aiStream!==false,
          signal:ctrl.signal,
          onDelta:(delta,full)=>{
            if(first){contentEl.textContent='';first=false;}
            const t=Date.now();
            if(t-lastTime<80)return;
            lastTime=t;
            contentEl.innerHTML=AI.renderMarkdown(full);
            msgs.scrollTop=msgs.scrollHeight;
          }
        });
        contentEl.innerHTML=AI.renderMarkdown(reply);
        const forb=AI.hasForbidden(reply);
        if(forb.length){
          const w=el('div','ai-warn');
          w.textContent='检测到 '+forb.length+' 处绝对化措辞，请理性参考。';
          ab.appendChild(w);
        }
        msgs.scrollTop=msgs.scrollHeight;
      }catch(e){
        if(e&&e.message==='DEMO_EXHAUSTED'){
          contentEl.innerHTML='<div class="ai-demo-empty"><div class="demo-empty-t">本地演示次数已用完</div>'
            +'<div class="demo-empty-d">填入 API Key 即可无限对话（只需填 1 项）。</div></div>';
        }else if(e.name==='AbortError'||(e.message&&e.message.includes('中止'))){
          contentEl.textContent='（已取消）';
        }else{
          contentEl.innerHTML='<span class="ai-error">✗ '+esc(e.message)+'</span>';
        }
      }finally{
        input.disabled=false;
        if(sendBtn){sendBtn.disabled=false;sendBtn.textContent='发送';}
        if(_aiAbort===ctrl)_aiAbort=null;
      }
    };
    if(sendBtn)sendBtn.onclick=doSend;
    if(input){
      input.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();doSend();}});
    }
  }
  // ---------- AI 多轮对话界面（命盘长期记忆 + 顾问角色 + 快捷问题）----------
  // 取消该线程可能正在进行的流式请求
  let _aiChatAbort=null;
  // ---------- 今日宜忌（终身栏核心延伸）----------
  // 保存今日宜忌的线程上下文，供"继续追问"复用
  let _dailyYiJiCtx=null;
  // 生成今日宜忌：命盘喜用神 × 当日干支 → AI 当日行动指南（流式渲染到卡片内）
  async function genDailyYiJi(){
    if(aiMode()==='local'){notifyOfflineDegrade('今日宜忌');return;}
    if(aiMode()==='demo')guideMissingKey('今日宜忌',()=>{genDailyYiJi();});
    const cfg=Store.getSettings();
    const profile=Store.getProfile();
    if(!profile||!profile.birth){toast('请先在「我的」页填写出生信息','err');return;}
    const b=birthFromProfile(profile);
    const d=resolveBirthDate(b);
    if(!d){toast('出生日期解析失败，请在「我的」页检查出生信息');return;}
    const result=ShuShu.baZiByBirth?ShuShu.baZiByBirth({date:d,gender:b.gender,place:b.place,zhenTaiyang:b.zhenTaiyang,unknownHour:b.unknownHour}):null;
    if(!result){toast('八字排盘失败，请检查出生信息');return;}
    const now=new Date();
    const bz=Lunar.getBaZi(now);
    const lunar=Lunar.solarToLunar(now);
    const jq=Lunar.currentNextJieQi(now);
    const dayInfo={date:now,gz:{year:bz.year.gz,month:bz.month.gz,day:bz.day.gz,hour:bz.hour.gz},lunar:lunar,jieQi:jq};
    const pm=AI.buildDailyYiJiPrompt(cfg,dayInfo);
    const contextSummary=AI.buildBaziContext(result);
    const ymd=now.getFullYear()+pad(now.getMonth()+1)+pad(now.getDate());
    const threadId='daily_yiji_'+ymd;
    // 每日新线程：若同日已生成过则清空重来，避免历史污染当日指南
    AI.clearChat(threadId);
    AI.startChat(threadId,pm.system,contextSummary);
    _dailyYiJiCtx={result,threadId,sysPrompt:pm.system,contextSummary};
    const body=$('#dailyYiJiBody');
    const btn=$('#btnGenDailyYiJi');
    if(!body)return;
    body.innerHTML='<div class="ai-pending">正在生成今日宜忌…</div>';
    if(btn){btn.disabled=true;btn.textContent='生成中…';}
    if(_aiChatAbort){try{_aiChatAbort.abort();}catch(e){}}
    _aiChatAbort=new AbortController();
    try{
      let first=true,lastTime=0;
      const reply=await AI.chat(threadId,pm.user,{
        stream:cfg.aiStream!==false,
        scene:'daily',
        signal:_aiChatAbort.signal,
        onDelta:(delta,full)=>{
          if(first){body.innerHTML='';first=false;}
          const t=Date.now();
          if(t-lastTime<80)return;
          lastTime=t;
          body.innerHTML=AI.renderMarkdown(full);
        }
      });
      body.innerHTML=AI.renderMarkdown(reply);
      const forb=AI.hasForbidden(reply);
      if(forb.length){
        const note=el('div','ai-warn');
        note.textContent='检测到 '+forb.length+' 处绝对化措辞，请理性参考。';
        body.appendChild(note);
      }
      const askBtn=$('#btnDailyYiJiAsk');
      if(askBtn)askBtn.classList.remove('hidden');
    }catch(e){
      if(e.name==='AbortError'||(e.message&&e.message.includes('中止'))){
        body.innerHTML='<div class="dy-empty">已取消</div>';
      }else{
        body.innerHTML='<div class="ai-error">✗ 生成失败：'+esc(e.message)+'</div><div class="section-note">建议：1) 检查「我的 → 玄顾问 → 模型配置」；2) 点击「测试连接」排查。</div>';
      }
    }finally{
      if(btn){btn.disabled=false;btn.textContent='重新生成';}
      _aiChatAbort=null;
    }
  }
  // 打开今日宜忌追问对话（复用今日线程）
  function openDailyYiJiChat(){
    if(!_dailyYiJiCtx){toast('请先生成今日宜忌','info');return;}
    const result=_dailyYiJiCtx.result;
    const threadId=_dailyYiJiCtx.threadId;
    renderAIChat(threadId,'今日宜忌 · 追问',result,'bazi',{
      advisorType:'lifetime',
      quickQuestions:Object.keys(AI.getLifetimeDomains()).map(k=>({key:k,label:k})),
      quickResolver:(k)=>{const dd=AI.getLifetimeDomains()[k];return dd?dd.prompt:null;}
    });
  }
  // 开启终身命理顾问对话（八字/紫微）
  // type: 'bazi' | 'ziwei'；domainKey: 可选，预设领域问题（见 AI.getLifetimeDomains）
  async function openLifetimeAdvisor(type,domainKey){
    if(aiMode()==='local'){notifyOfflineDegrade('终身命理顾问');return;}
    if(aiMode()==='demo')guideMissingKey('终身命理顾问',()=>{openLifetimeAdvisor(type,domainKey);});
    const profile=Store.getProfile();
    if(!profile||!profile.birth){
      modal('尚未建档','终身命理顾问需要先填写出生信息。是否前往「我的」页填写？',m=>{
        state.tab='me';renderTab();
        setTimeout(()=>{const c=$('#profileCard');if(c)c.scrollIntoView({behavior:'smooth',block:'center'});},60);
      },()=>{}, '去填写');
      return;
    }
    // 解析出生日期
    const b=birthFromProfile(profile);
    const d=resolveBirthDate(b);
    if(!d){toast('出生日期解析失败，请在「我的」页检查出生信息');return;}
    let result=null,title='',threadId='';
    if(type==='bazi'){
      result=ShuShu.baZiByBirth?ShuShu.baZiByBirth({date:d,gender:b.gender,place:b.place,zhenTaiyang:b.zhenTaiyang,unknownHour:b.unknownHour}):null;
      title='八字 · 趋吉避凶顾问';
      threadId='lifetime_bazi_'+String(profile.birth).replace(/[:T-]/g,'').slice(0,8);
    }else{
      await ensureVendorsFor('紫微斗数');
      result=ShuShu.ziWeiDouShu?ShuShu.ziWeiDouShu({date:d,gender:b.gender,place:b.place,longitude:b.longitude,zhenTaiyang:b.zhenTaiyang}):null;
      title='紫微 · 命运推演顾问';
      threadId='lifetime_ziwei_'+String(profile.birth).replace(/[:T-]/g,'').slice(0,8);
    }
    if(!result){toast(type==='bazi'?'八字排盘失败':'紫微排盘失败，请检查出生信息');return;}
    const domains=AI.getLifetimeDomains();
    const quickList=Object.keys(domains).map(k=>({key:k,label:k}));
    let initialQ=null;
    if(domainKey&&domains[domainKey])initialQ=domains[domainKey].prompt;
    renderAIChat(threadId,title,result,type,{
      advisorType:'lifetime',
      quickQuestions:quickList,
      initialQuestion:initialQ,
      quickResolver:(k)=>domains[k]?domains[k].prompt:null
    });
  }
  // 开启实时决策顾问对话（基于当前卦象）
  // topicKey: 可选，预设事项问题（见 AI.getRealtimeTopics）
  // threadId 按「议题」生成（见 realtimeThreadId），同一件事可跨天继续追问，不再每天清零
  const RT_TOPIC_LABELS={
    '事业工作':'事业','感情关系':'感情','财运求财':'财运','学业考试':'学业','健康养生':'健康',
    '出行平安':'出行','人际合作':'人际','综合其他':'其他'
  };
  function realtimeThreadId(comp){
    // 按议题（年-月-议题）为线程 id：同月同一议题复用同一线程，实现跨天记忆
    const now=new Date();
    let key='其他';
    try{
      const qc=comp&&comp.ke&&comp.ke.questionType||(comp&&comp.plain&&comp.plain.questionType)||'';
      key=RT_TOPIC_LABELS[qc]||(qc||'其他');
    }catch(_){}
    return 'realtime_'+fmtDate(now).slice(0,7).replace(/-/g,'')+'_'+key;
  }
  function openRealtimeAdvisor(topicKey){
    if(aiMode()==='local'){notifyOfflineDegrade('实时决策顾问');return;}
    if(aiMode()==='demo')guideMissingKey('实时决策顾问',()=>{openRealtimeAdvisor(topicKey);});
    const comp=state.currentKe||computeDaliuren(new Date(),'其他');
    state.currentKe=comp;
    const threadId=realtimeThreadId(comp);
    const topics=AI.getRealtimeTopics();
    const quickList=Object.keys(topics).map(k=>({key:k,label:k}));
    let initialQ=null;
    if(topicKey&&topics[topicKey])initialQ=topics[topicKey].prompt;
    renderAIChat(threadId,'实时决策顾问',comp,'bushi',{
      advisorType:'realtime',
      quickQuestions:quickList,
      initialQuestion:initialQ,
      quickResolver:(k)=>topics[k]?topics[k].prompt:null
    });
  }
  // ---------- 决策对比助手（实时栏核心延伸）----------
  // 保存决策上下文，供"继续追问"复用
  let _decisionCtx=null;
  // 弹出 A/B 选项表单，提交后起当下卦象并调用 AI 对比分析
  function openDecisionCompare(){
    if(aiMode()==='local'){notifyOfflineDegrade('决策对比助手');return;}
    if(aiMode()==='demo')guideMissingKey('决策对比助手',()=>{openDecisionCompare();});
    const body=`<div class="field"><label>事项标题</label><input type="text" id="dcTitle" placeholder="如：是否接受这份 offer"></div>`
      +`<div class="dc-opt-row"><div class="field"><label>选项 A</label><input type="text" id="dcOptA" placeholder="如：接受"></div><div class="field"><label>选项 B</label><input type="text" id="dcOptB" placeholder="如：拒绝"></div></div>`
      +`<div class="field"><label>背景说明（可选）</label><textarea id="dcDesc" rows="2" placeholder="补充背景，帮助更准确地分析"></textarea></div>`
      +`<div class="field"><label>当前情绪（可选）</label><select id="dcMood"><option value="">—</option>${['平静','焦虑','期待','犹豫','急切'].map(m=>'<option>'+m+'</option>').join('')}</select></div>`;
    modal('决策对比助手',body,m=>{
      const tEl=$('#dcTitle'),aEl=$('#dcOptA'),bEl=$('#dcOptB');
      if(!tEl||!aEl||!bEl)return;
      const title=tEl.value.trim(),optA=aEl.value.trim(),optB=bEl.value.trim();
      if(!title||!optA||!optB){toast('请填写事项标题与两个选项','err');return;}
      const desc=$('#dcDesc').value.trim();
      const mood=$('#dcMood').value;
      closeModal();
      const comp=computeDaliuren(new Date(),'二选一决策');
      state.currentKe=comp;
      const bg={questionType:'二选一决策',title,desc,optA,optB,mood,urgent:mood==='急切'?'紧急':'一般',hasOption:true};
      runDecisionCompare(comp,bg);
    },()=>{},'开始分析');
  }
  // 执行决策对比分析（流式渲染到 modal），完成后提供"保存案例""继续追问"
  async function runDecisionCompare(comp,bg){
    const cfg=Store.getSettings();
    const pm=AI.buildDecisionComparePrompt(cfg,bg);
    // 构建卦象上下文摘要
    let contextSummary='';
    try{
      const wrap={result:comp.ke,plain:comp.plain};
      contextSummary=AI.buildMultiShuUserPrompt(null,{'大六壬':wrap},bg,cfg);
    }catch(_){contextSummary='';}
    const threadId='decision_'+Date.now().toString(36);
    AI.startChat(threadId,pm.system,contextSummary);
    _decisionCtx={comp,bg,threadId};
    const bgLine='事项：'+esc(bg.title)+' ｜ A：'+esc(bg.optA)+' ｜ B：'+esc(bg.optB);
    const body='<div class="dc-result"><div class="dc-bg">'+bgLine+'</div>'
      +'<div class="dc-output" id="dcOutput"><div class="ai-pending">正在基于当下卦象分析…</div></div>'
      +'<div class="dc-actions hidden" id="dcActions">'
      +'<button class="btn primary sm" id="btnDcSave">保存为案例</button>'
      +'<button class="btn sm" id="btnDcAsk">继续追问</button>'
      +'<button class="btn sm ghost" id="btnDcCopy">复制结果</button>'
      +'</div></div>';
    modal('决策对比分析',body,null,true,'关闭');
    if(_aiChatAbort){try{_aiChatAbort.abort();}catch(e){}}
    _aiChatAbort=new AbortController();
    const out=$('#dcOutput');
    let replyText='';
    try{
      let first=true,lastTime=0;
      replyText=await AI.chat(threadId,pm.user,{
        stream:cfg.aiStream!==false,
        scene:'decision',
        signal:_aiChatAbort.signal,
        onDelta:(delta,full)=>{
          if(first){out.innerHTML='';first=false;}
          const t=Date.now();
          if(t-lastTime<80)return;
          lastTime=t;
          out.innerHTML=AI.renderMarkdown(full);
        }
      });
      out.innerHTML=AI.renderMarkdown(replyText);
      const forb=AI.hasForbidden(replyText);
      if(forb.length){
        const note=el('div','ai-warn');
        note.textContent='检测到 '+forb.length+' 处绝对化措辞，请理性参考。';
        out.appendChild(note);
      }
      _decisionCtx.reply=replyText;
      const actions=$('#dcActions');
      if(actions)actions.classList.remove('hidden');
    }catch(e){
      if(e.name==='AbortError'||(e.message&&e.message.includes('中止'))){
        out.innerHTML='<span class="txt-muted">已取消</span>';
      }else{
        out.innerHTML='<div class="ai-error">✗ 分析失败：'+esc(e.message)+'</div><div class="section-note">建议：1) 检查「我的 → 玄顾问 → 模型配置」；2) 点击「测试连接」排查。</div>';
      }
    }finally{
      _aiChatAbort=null;
    }
    // 绑定操作按钮
    const btnSave=$('#btnDcSave');
    if(btnSave)btnSave.onclick=()=>{
      const c={
        id:Store.genId(),
        title:bg.title,
        desc:bg.desc,
        questionType:'二选一决策',
        shushu:'大六壬',
        mood:bg.mood,
        createdAt:Date.now(),
        reviewed:false,
        reviewDue:Date.now()+3*86400000,
        plain:{tendency:comp.plain.tendency,opps:comp.plain.opps,risks:comp.plain.risks},
        decision:{optA:bg.optA,optB:bg.optB,aiReading:replyText},
        aiReading:replyText,
        chatThread:threadId
      };
      Store.saveCase(c);
      toast('已保存为案例，3 天后提醒复盘','ok');
      closeModal();
    };
    const btnAsk=$('#btnDcAsk');
    if(btnAsk)btnAsk.onclick=()=>{
      closeModal();
      if(!_decisionCtx)return;
      renderAIChat(_decisionCtx.threadId,'决策对比 · 追问',_decisionCtx.comp,'bushi',{
        advisorType:'realtime',
        quickQuestions:Object.keys(AI.getRealtimeTopics()).map(k=>({key:k,label:k})),
        quickResolver:(k)=>{const t=AI.getRealtimeTopics()[k];return t?t.prompt:null;}
      });
    };
    const btnCopy=$('#btnDcCopy');
    if(btnCopy)btnCopy.onclick=()=>{copyText(replyText);toast('已复制分析结果','ok');};
  }
  // 渲染一个 AI 对话界面（底部抽屉式遮罩），支持多轮对话与命盘/卦象上下文长期记忆。
  // threadId: 对话线程 id
  // title: 顶部标题
  // contextResult: 排盘结果对象（八字 result / 紫微 result / 卜筮盘面），用于初始化上下文
  // contextType: 'bazi' | 'ziwei' | 'bushi' | 'custom'
  // opts: { advisorType:'lifetime'|'realtime', quickQuestions:[{key,label}], initialQuestion:string, quickResolver:(key)=>promptText }
  function renderAIChat(threadId, title, contextResult, contextType, opts){
    opts=opts||{};
    const cfg=Store.getSettings();
    // 1. 构建命盘/卦象上下文摘要（作为首条 user 消息注入对话历史）
    let contextSummary='';
    if(contextType==='bazi'&&contextResult){
      contextSummary=AI.buildBaziContext(contextResult);
    }else if(contextType==='ziwei'&&contextResult){
      contextSummary=AI.buildZiweiContext(contextResult);
    }else if(contextType==='bushi'&&contextResult){
      // 卜筮栏：复用多术数融合 prompt 构建器产出卦象摘要
      try{
        const wrap=(contextResult&&contextResult.plain)?contextResult:{result:contextResult,plain:contextResult&&contextResult.plain};
        contextSummary=AI.buildMultiShuUserPrompt(null,{[title||'卜筮']:wrap},{questionType:'其他'},{});
      }catch(_){ contextSummary=''; }
    }else if(typeof contextResult==='string'){
      contextSummary=contextResult;
    }
    // 2. 初始化/加载对话线程（按顾问类型选择系统提示词）
    const sysPrompt=opts.advisorType==='lifetime'?AI.buildLifetimeAdvisorPrompt(cfg)
                   :(opts.advisorType==='realtime'?AI.buildRealtimeAdvisorPrompt(cfg):AI.buildSystemPrompt(cfg));
    AI.startChat(threadId, sysPrompt, contextSummary);

    // 取消上一次该线程的请求
    if(_aiChatAbort){try{_aiChatAbort.abort();}catch(e){}}
    _aiChatAbort=new AbortController();

    // 3. 构建底部抽屉式遮罩界面（使用 style.css 中的 .ai-chat-* 类，适配深色主题）
    const mask=el('div','ai-chat-mask');
    const panel=el('div','ai-chat-panel');
    const quickBarHtml=(opts.quickQuestions&&opts.quickQuestions.length)
      ? '<div class="ai-chat-quickbar" id="aiChatQuickbar">'+opts.quickQuestions.map(q=>'<span class="qchip" data-qkey="'+esc(q.key)+'">'+esc(q.label)+'</span>').join('')+'</div>'
      : '';
    panel.innerHTML=[
      '<div class="ai-chat-header">',
        '<div class="ai-chat-title">'+esc(title||'玄顾问对话')+'</div>',
        '<div class="ai-chat-actions">',
          '<button class="btn sm ghost" id="aiChatTest">测试连接</button>',
          '<button class="btn sm ghost" id="aiChatClear">清空</button>',
          '<button class="btn sm ghost" id="aiChatClose">关闭</button>',
        '</div>',
      '</div>',
      quickBarHtml,
      '<div class="ai-chat-messages" id="aiChatMessages"></div>',
      '<div class="ai-chat-input">',
        '<textarea id="aiChatInput" rows="2" placeholder="输入问题，回车发送（Shift+回车换行）…"></textarea>',
        '<button class="btn primary" id="aiChatSend">发送</button>',
      '</div>'
    ].join('');
    mask.appendChild(panel);
    document.body.appendChild(mask);

    const msgBox=panel.querySelector('#aiChatMessages');
    const input=panel.querySelector('#aiChatInput');
    const btnSend=panel.querySelector('#aiChatSend');

    // 渲染单条消息气泡（用户右侧、AI 左侧）；system 消息折叠不显示
    function renderBubble(m){
      if(m.role==='system')return null;
      const isUser=m.role==='user';
      const b=el('div','ai-chat-bubble '+(isUser?'user':'ai'));
      const roleEl=el('div','ai-chat-role',isUser?'我':'玄');
      const body=el('div','ai-chat-body');
      body.innerHTML=isUser?esc(m.content):AI.renderMarkdown(m.content);
      b.appendChild(roleEl);b.appendChild(body);
      return b;
    }
    // 重新渲染消息列表
    function renderMessages(){
      msgBox.innerHTML='';
      const hist=AI.getChatHistory(threadId);
      hist.forEach(m=>{const b=renderBubble(m);if(b)msgBox.appendChild(b);});
      msgBox.scrollTop=msgBox.scrollHeight;
    }
    renderMessages();

    let sending=false;
    async function send(msgText){
      const txt=(msgText!==undefined?msgText:input.value).trim();
      if(!txt)return;
      // 体验模式/本地模式均可发送：AI.chat 内部会分流到演示回复或抛错
      sending=true;btnSend.disabled=true;
      if(msgText===undefined)input.value='';
      // 立即渲染用户气泡
      const userBubble=renderBubble({role:'user',content:txt});
      if(userBubble)msgBox.appendChild(userBubble);
      msgBox.scrollTop=msgBox.scrollHeight;
      // AI 气泡占位（流式更新）
      const aiBubble=el('div','ai-chat-bubble ai');
      aiBubble.innerHTML='<div class="ai-chat-role">玄</div><div class="ai-chat-body ai-pending">思考中…</div>';
      msgBox.appendChild(aiBubble);
      const aiBody=aiBubble.querySelector('.ai-chat-body');
      try{
        let first=true,lastTime=0;
        const reply=await AI.chat(threadId,txt,{
          stream:cfg.aiStream!==false,
          scene:opts.advisorType||undefined,
          signal:_aiChatAbort.signal,
          onDelta:(delta,full)=>{
            if(first){aiBody.innerHTML='';first=false;}
            const now=Date.now();
            if(now-lastTime<80)return; // 节流，避免长输出 O(n²) 卡顿
            lastTime=now;
            aiBody.innerHTML=AI.renderMarkdown(full);
            msgBox.scrollTop=msgBox.scrollHeight;
          }
        });
        aiBody.innerHTML=AI.renderMarkdown(reply);
        // 二次禁止词检测（仅提示，不删改原文）
        const forb=AI.hasForbidden(reply);
        if(forb.length){
          const note=el('div','ai-warn');
          note.textContent='检测到 '+forb.length+' 处绝对化措辞，已标注，请理性参考。';
          aiBody.appendChild(note);
        }
      }catch(e){
        if(e&&e.message==='DEMO_EXHAUSTED'){
          aiBody.innerHTML='<div class="ai-demo-empty">'
            +'<div class="demo-empty-t">本地演示次数已用完</div>'
            +'<div class="demo-empty-d">未配置 AI 模型时提供 '+AI.demoQuotaMax()+' 次本地演示。填入 API Key 即可无限次大模型对话（只需填 1 项）。</div>'
            +'<div class="demo-empty-acts">'
            +  '<button class="btn primary sm" id="demoGoCfg">去配置 Key</button>'
            +  '<button class="btn sm ghost" id="demoGoLocal">查看本地规则解读</button>'
            +'</div></div>';
          const go=aiBody.querySelector('#demoGoCfg');
          if(go)go.onclick=()=>{
            close();
            state.tab='me';renderTab();
            setTimeout(()=>{
              const c=$('#btnAiConfig');
              if(c){
                c.scrollIntoView({behavior:'smooth',block:'center'});
                c.classList.add('pulse-hl');
                setTimeout(()=>c.classList.remove('pulse-hl'),1600);
              }else toast('请在「我的」页找到 玄顾问 → 模型配置');
            },80);
          };
          const lo=aiBody.querySelector('#demoGoLocal');
          if(lo)lo.onclick=()=>{
            const r=AI.buildDemoReply(txt,'');
            AI.injectAssistant(threadId,r);
            renderMessages();
          };
        }else if(e.name==='AbortError'||(e.message&&e.message.includes('中止'))){
          aiBody.innerHTML='<span class="txt-muted">已取消</span>';
        }else{
          aiBody.innerHTML='<span class="txt-red">✗ 调用失败：'+esc(e.message)+'</span>'
            +'<div class="err-hint">建议：1) 点击右上「测试连接」排查；2) 检查 BaseUrl/Key/模型名；3) Anthropic 协议需通过支持 CORS 的中转站。</div>';
        }
      }finally{
        sending=false;btnSend.disabled=false;
        msgBox.scrollTop=msgBox.scrollHeight;
      }
    }
    btnSend.onclick=()=>{haptic(10);send();};
    input.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}
    });
    // 快捷问题条
    const quickbar=panel.querySelector('#aiChatQuickbar');
    if(quickbar){
      quickbar.querySelectorAll('.qchip').forEach(chip=>{
        chip.onclick=()=>{
          const k=chip.dataset.qkey;
          const q=opts.quickResolver?opts.quickResolver(k):null;
          if(q)send(q);
        };
      });
    }
    // 测试连接
    panel.querySelector('#aiChatTest').onclick=async()=>{
      toast('正在测试连接…');
      try{
        const r=await AI.testConnection();
        if(r.ok)modal('连接成功',r.msg+(r.detail?'\n\n'+r.detail:''),null,true,'好的');
        else modal('连接失败',r.msg+(r.detail?'\n\n'+r.detail:''),null,true,'知道了');
      }catch(e){modal('连接失败',e.message||String(e),null,true,'知道了');}
    };
    // 清空对话：确认后清空线程并重新初始化上下文
    panel.querySelector('#aiChatClear').onclick=()=>{
      modal('清空对话','确定清空当前线程的全部对话历史？此操作不可撤销。',m=>{
        AI.clearChat(threadId);
        AI.startChat(threadId,sysPrompt,contextSummary);
        renderMessages();
        closeModal();
        toast('已清空对话');
      },()=>{}, '确定清空');
    };
    // 关闭：取消进行中的请求并移除遮罩
    const close=()=>{
      if(_aiChatAbort){try{_aiChatAbort.abort();}catch(e){}_aiChatAbort=null;}
      if(mask.parentNode)mask.parentNode.removeChild(mask);
    };
    // 键盘自适应：软键盘弹出时把抽屉高度压到可视区内，避免输入区被顶出屏幕
    // （部分 WebView 不会因 keyboard 事件收缩 fixed 视口，需手动同步）
    const kbSync=()=>{
      const vv=window.visualViewport;
      if(!vv)return;
      const h=vv.height;
      const top=vv.offsetTop||0;
      mask.style.height=Math.max(220,h)+'px';
      mask.style.top=top+'px';
      msgBox.scrollTop=msgBox.scrollHeight;
    };
    let _vvActive=false;
    if(window.visualViewport){
      window.visualViewport.addEventListener('resize',kbSync);
      window.visualViewport.addEventListener('scroll',kbSync);
      _vvActive=true;
      kbSync();
    }
    const closeWithKb=()=>{
      if(_vvActive&&window.visualViewport){
        window.visualViewport.removeEventListener('resize',kbSync);
        window.visualViewport.removeEventListener('scroll',kbSync);
      }
      close();
    };
    panel.querySelector('#aiChatClose').onclick=closeWithKb;
    mask.onclick=ev=>{if(ev.target===mask)closeWithKb();};
    input.addEventListener('blur',()=>{
      // 输入结束后恢复整屏高度（部分浏览器 blur 不触发 viewport 回弹）
      setTimeout(()=>{
        const vv=window.visualViewport;
        if(vv&&vv.height>=window.innerHeight-40){mask.style.height='';mask.style.top='';}
      },120);
    });
    // 下拉关闭手势：抓住头部区域向下拖，超过阈值即关闭（原生抽屉的肌肉记忆）
    const head=panel.querySelector('.ai-chat-header');
    if(head){
      let sy=0,dy=0,dragging=false;
      head.style.touchAction='none';
      head.addEventListener('pointerdown',e=>{
        if(e.target.closest('button'))return;
        dragging=true;sy=e.clientY;dy=0;panel.style.transition='none';
        head.setPointerCapture&&head.setPointerCapture(e.pointerId);
      });
      head.addEventListener('pointermove',e=>{
        if(!dragging)return;
        dy=Math.max(0,e.clientY-sy);
        panel.style.transform='translateY('+dy+'px)';
        mask.style.opacity=String(Math.max(0,1-dy/360));
      });
      const endDrag=()=>{
        if(!dragging)return;
        dragging=false;
        panel.style.transition='transform .24s var(--ease-out),opacity .24s var(--ease-out)';
        if(dy>110){closeWithKb();panel.style.transform='';mask.style.opacity='';}
        else{panel.style.transform='';mask.style.opacity='';}
        dy=0;
      };
      head.addEventListener('pointerup',endDrag);
      head.addEventListener('pointercancel',endDrag);
    }
    // 若有预设问题，自动发送
    if(opts.initialQuestion){
      setTimeout(()=>send(opts.initialQuestion),120);
    }
    return panel;
  }
  function copyText(txt){
    // 小工具容器禁剪贴板 API：引导选中文本手动复制
    if(window.XUANJUE_CONTAINER){toast('长按文本可手动复制');return;}
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(txt).catch(()=>fallbackCopy(txt));}
    else fallbackCopy(txt);
  }
  function fallbackCopy(txt){const ta=document.createElement('textarea');ta.value=txt;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');}catch(e){}document.body.removeChild(ta);}

  // ---------- 大六壬结果渲染（专业/白话 + AI）----------
  // 五行 → CSS 类名映射
  const WX_CLASS={'水':'wx-shui','木':'wx-mu','火':'wx-huo','土':'wx-tu','金':'wx-jin'};
  function wxClass(wx){return WX_CLASS[wx]||'';}
  function wxSpan(zhi,wx){return `<span class="${wxClass(wx)}">${zhi}</span>`;}
  // 五行关系 → 中文标签
  function relLabel(rel){
    return {生:'上生下',克:'上克下',同:'比和',被生:'下生上',被克:'下贼上',无:'无克'}[rel]||'无克';
  }
  function relClass(rel){
    return {生:'sheng',克:'ke',同:'tong',被生:'beisheng',被克:'beike',无:''}[rel]||'';
  }
  // 旺相休囚死 → 样式类与色标
  const WX_STATE_CLS={'旺':'wang','相':'xiang','休':'xiu','囚':'qiu','死':'si','平':''};
  function wxStateBadge(state){
    if(!state||state==='平')return '';
    const cls=WX_STATE_CLS[state]||'';
    return `<span class="wx-state ${cls}">${state}</span>`;
  }
  function renderDaliurenResult(comp){
    const ke=comp.ke,p=comp.plain;const mode=state.boardMode;
    let h='';
    h+=`<div class="mode-toggle"><button data-mode="summary" class="${mode==='summary'?'on':''}">摘要</button><button data-mode="plain" class="${mode==='plain'?'on':''}">白话解读</button><button data-mode="pro" class="${mode==='pro'?'on':''}">专业盘面</button></div>`;
    // 课体概览卡（替代原 kv-grid，更紧凑可视化）
    h+=`<div class="card"><h3>大六壬盘面</h3>`;
    h+=`<div class="dl-overview">`;
    h+=`<div class="ov-row">`;
    h+=`<span class="ov-tag accent">日干 ${ke.dayGan}</span>`;
    h+=`<span class="ov-tag">日支 ${ZHI[ke.dayZhiIdx]}</span>`;
    h+=`<span class="ov-tag">月将 ${wxSpan(ke.yueJiang.zhi,ke.yueJiang.wx)}</span>`;
    h+=`<span class="ov-tag">占时 ${wxSpan(ke.zhanShi.zhi,ke.zhanShi.wx)}</span>`;
    h+=`</div>`;
    h+=`<div class="ov-row">`;
    h+=`<span class="ov-tag">${ke.guiRen.label}·${ke.guiRen.zhi}（乘${ke.guiRen.chengShen}）</span>`;
    h+=`<span class="ov-tag warn">空亡 ${ZHI[ke.kongWang[0]]}${ZHI[ke.kongWang[1]]}</span>`;
    if(ke.isFuYin)h+=`<span class="ov-tag warn">伏吟</span>`;
    if(ke.isFanYin)h+=`<span class="ov-tag warn">返吟</span>`;
    h+=`</div>`;
    h+=`<div class="ov-row">`;
    ke.geju.forEach(g=>{
      const cls=g.includes('伏吟')||g.includes('返吟')?'warn':(g.includes('元首')||g.includes('重审')?'accent':'good');
      h+=`<span class="ov-tag ${cls}">${g}</span>`;
    });
    h+=`</div>`;
    h+=`<div class="ov-row"><span class="ov-tag">起课 ${ke.dateStr}</span><span class="ov-tag">${comp.sc.name}（${comp.sc.range}）</span></div>`;
    h+=`</div>`;
    h+=`</div>`;
    h+=`<div id="dlTierBody">${tierHtml(ke,p,mode)}</div>`;
    h+=renderAIBlock(comp,a_state_bg());
    h+=renderSourcesPanel(p,state.currentRagPassages);
    // 底部退出/重试/返回操作区
    const isPlaceholder=state.ask&&(state.ask._placeholder||state.ask._shushuOnly);
    h+=`<div class="card"><h3>操作</h3>`;
    h+=`<div class="dl-actions">`;
    h+=`<button class="btn primary" id="btnDlRetry2">重新起课</button>`;
    h+=`<button class="btn" id="btnDlHome">${isPlaceholder?'返回盘面':'返回首页'}</button>`;
    h+=`</div>`;
    h+=`</div>`;
    return h;
  }
  // 三层渐进披露内容（摘要/白话/专业）——单独抽出，供 chip 就地切换时只替换该区块
  function tierHtml(ke,p,mode){
    if(mode==='pro')return renderProBoard(ke);
    if(mode==='plain')return renderPlainBoard(p);
    return renderSummaryBoard(p);
  }
  function a_state_bg(){return state.ask?state.ask.bg:{questionType:'其他'};}
  function renderProBoard(ke){
    let h='';
    // ===== 四课（传统自右向左：四 三 二 一）=====
    h+=`<div class="card"><h3>四课 <span class="h-note">（自右向左）</span></h3>`;
    h+=`<div class="dl-lessons">`;
    // 渲染顺序：四 三 二 一（因 direction:rtl，第一个 DOM 元素显示在最右）
    const lessonNames=['一课·日干','二课·干阴','三课·日支','四课·支阴'];
    // 反向遍历，让 一课 显示在最右
    for(let i=3;i>=0;i--){
      const l=ke.lessons[i];
      const upZ=wxSpan(ZHI[l.up],l.upWX);
      const downZ=wxSpan(l.downLabel,l.downWX);
      const relCls=relClass(l.relation);
      const relTxt=relLabel(l.relation);
      h+=`<div class="dl-lesson" data-lesson-idx="${i}">
        <div class="lesson-name">${lessonNames[i]}</div>
        <div class="up-block">
          <div class="zhi">${upZ}${wxStateBadge(l.upWXState)}</div>
          <div class="tj">${l.upTJ}</div>
          <div class="sx">${l.upSX}·${l.upWX}·${l.upFW}</div>
        </div>
        <div class="sep">─</div>
        <div class="down-block">
          <div class="zhi">${downZ}${wxStateBadge(l.downWXState)}</div>
          <div class="tj">${l.downTJ||'—'}</div>
          <div class="sx">${l.downSX||'—'}·${l.downWX||'—'}</div>
        </div>
        <div class="rel ${relCls}">${relTxt}</div>
      </div>`;
    }
    h+=`</div>`;
    h+=`<div class="section-note">点击课位查看上下神生克详情</div>`;
    h+=`</div>`;
    // ===== 三传（初/中/末 + 生克链）=====
    const sc=ke.sanChuan;
    h+=`<div class="card"><h3>三传 · ${sc.method}</h3>`;
    h+=`<div class="dl-sanchuan">`;
    // 初传
    h+=`<div class="sc-cell first" data-sc-idx="0">
      <div class="sc-lbl">初传</div>
      <div class="sc-zhi">${wxSpan(sc.chu.zhi,sc.chu.wx)} ${wxStateBadge(sc.chu.wxState)}</div>
      <div class="sc-tj">${sc.chu.tj}<span class="${sc.chu.tjJi==='吉'?'wx-mu':(sc.chu.tjJi==='凶'?'wx-huo':'')}"> · ${sc.chu.tjJi}</span></div>
      <div class="sc-meta">${sc.chu.sx}·${sc.chu.wx}·${sc.chu.fw}<br>${sc.chu.bg}宫·天将${sc.chu.tjWX}</div>
      ${sc.chu.isKong?'<div class="sc-kong">落空亡</div>':''}
    </div>`;
    // 初→中 箭头
    h+=`<div class="sc-arrow"><div class="ar">→</div><div class="ar-lbl ${relClass(sc.chuToZhong)}">${relLabel(sc.chuToZhong)}</div></div>`;
    // 中传
    h+=`<div class="sc-cell" data-sc-idx="1">
      <div class="sc-lbl">中传</div>
      <div class="sc-zhi">${wxSpan(sc.zhong.zhi,sc.zhong.wx)} ${wxStateBadge(sc.zhong.wxState)}</div>
      <div class="sc-tj">${sc.zhong.tj}<span class="${sc.zhong.tjJi==='吉'?'wx-mu':(sc.zhong.tjJi==='凶'?'wx-huo':'')}"> · ${sc.zhong.tjJi}</span></div>
      <div class="sc-meta">${sc.zhong.sx}·${sc.zhong.wx}·${sc.zhong.fw}<br>${sc.zhong.bg}宫·天将${sc.zhong.tjWX}</div>
      ${sc.zhong.isKong?'<div class="sc-kong">落空亡</div>':''}
    </div>`;
    // 中→末 箭头
    h+=`<div class="sc-arrow"><div class="ar">→</div><div class="ar-lbl ${relClass(sc.zhongToMo)}">${relLabel(sc.zhongToMo)}</div></div>`;
    // 末传
    h+=`<div class="sc-cell" data-sc-idx="2">
      <div class="sc-lbl">末传</div>
      <div class="sc-zhi">${wxSpan(sc.mo.zhi,sc.mo.wx)} ${wxStateBadge(sc.mo.wxState)}</div>
      <div class="sc-tj">${sc.mo.tj}<span class="${sc.mo.tjJi==='吉'?'wx-mu':(sc.mo.tjJi==='凶'?'wx-huo':'')}"> · ${sc.mo.tjJi}</span></div>
      <div class="sc-meta">${sc.mo.sx}·${sc.mo.wx}·${sc.mo.fw}<br>${sc.mo.bg}宫·天将${sc.mo.tjWX}</div>
      ${sc.mo.isKong?'<div class="sc-kong">落空亡</div>':''}
    </div>`;
    h+=`</div>`;
    h+=`<div class="section-note">取法：${sc.method}${sc.fromLesson>=0?'（取自'+lessonNames[sc.fromLesson].split('·')[0]+'）':''}</div>`;
    h+=`</div>`;
    // ===== 天地盘（圆盘式：12地支环绕，中心月将占时）=====
    h+=`<div class="card"><h3>天地盘 / 十二天将 <span class="h-note">（圆盘式）</span></h3>`;
    h+=`<div class="dl-tp-round">`;
    // 12 地支按圆周排列：子(0)在正北(顶), 顺时针: 丑(1)→艮(NE)→寅(2)→甲(NE)→卯(3)→震(E)...
    // 简化用 30° 等分，子=顶部(0°/360°), 顺时针递增
    for(let i=0;i<12;i++){
      const p=i; // 地盘位 = i
      const tp=ke.tianPan[p];
      const tj=ke.tjByShen[tp];
      const isKW=ke.kongWang.includes(p);
      const isPosKW=ke.kongWang.includes(tp);
      const angle=i*30; // 0°=子(顶), 30°=丑, 60°=寅, 90°=卯(右), ...
      // 极坐标 → 屏幕坐标：top=12点为0°, 顺时针. CSS rotate 顺时针.
      h+=`<div class="tp-node${isKW?' kw':''}" data-tp-pos="${p}" style="transform:rotate(${angle}deg) translateY(-130px) rotate(${-angle}deg)">
        ${isKW?'<div class="tp-kw-mark">空</div>':''}
        <div class="tp-fw">${DaLiuRen.ZHI_FANGWEI[p]}</div>
        <div class="tp-tian ${wxClass(DaLiuRen.WX[tp])}">${ZHI[tp]}</div>
        <div class="tp-di">${ZHI[p]}</div>
        <div class="tp-tj">${tj}${isPosKW?' ·空':''}</div>
      </div>`;
    }
    // 中心：月将、占时、贵人
    h+=`<div class="tp-center-info">
      <div class="ci-row"><span class="ci-lbl">月将</span><span class="ci-val">${wxSpan(ke.yueJiang.zhi,ke.yueJiang.wx)}</span></div>
      <div class="ci-row"><span class="ci-lbl">占时</span><span class="ci-val">${wxSpan(ke.zhanShi.zhi,ke.zhanShi.wx)}</span></div>
      <div class="ci-row"><span class="ci-lbl">${ke.guiRen.label}</span><span class="ci-val">${ke.guiRen.zhi}<span class="ci-sub">·乘${ke.guiRen.chengShen}</span></span></div>
    </div>`;
    h+=`</div>`;
    h+=`<div class="section-note">外圈天盘神、内圈地盘位、下方天将；空=空亡位。点击宫位查看详情</div>`;
    h+=`</div>`;
    // ===== 十二天将列表 =====
    h+=`<div class="card"><h3>十二天将落宫</h3>`;
    h+=`<div class="dl-tj-list">`;
    ke.tjList.forEach(tj=>{
      const jiCls=tj.ji==='吉'?'ji':(tj.ji==='凶'?'xiong':'');
      h+=`<div class="tj-item ${jiCls}">
        <div class="tj-name">${tj.name}</div>
        <div class="tj-zhi">${tj.zhi>=0?wxSpan(tj.chengShen,tj.wx):'—'}</div>
        <div class="tj-wx">${tj.wx}·${tj.ji}</div>
        ${tj.isKong?'<div class="tj-kong">落空亡</div>':''}
      </div>`;
    });
    h+=`</div></div>`;
    // ===== 神煞 / 类神 =====
    h+=`<div class="card"><h3>神煞 / 类神</h3><div class="dl-info-grid">`;
    h+=`<div class="info-cell"><div class="ic-lbl">驿马</div><div class="ic-val">${ke.shenSha.yima}</div></div>`;
    h+=`<div class="info-cell"><div class="ic-lbl">桃花</div><div class="ic-val">${ke.shenSha.taohua}</div></div>`;
    h+=`<div class="info-cell"><div class="ic-lbl">华盖</div><div class="ic-val">${ke.shenSha.huagai}</div></div>`;
    h+=`<div class="info-cell"><div class="ic-lbl">太岁</div><div class="ic-val">${ke.shenSha.taiSui}</div></div>`;
    h+=`<div class="info-cell"><div class="ic-lbl">月建</div><div class="ic-val">${ke.shenSha.yueJian}</div></div>`;
    h+=`<div class="info-cell"><div class="ic-lbl">类神</div><div class="ic-val">${ke.leishenName}<br><span class="ic-sub">乘${ke.leishenShen!==null?ZHI[ke.leishenShen]:'—'}${ke.leishenShen!==null&&ke.kongWang.includes(ke.leishenShen)?' ·空':''}</span></div></div>`;
    h+=`</div></div>`;
    // ===== 课体格局详解（取自《大六壬大全》《大六壬指南》）=====
    const gejuExp=DaLiuRen.explainGeju(ke);
    if(gejuExp&&gejuExp.length){
      h+=`<div class="card"><h3>课体格局详解 <span class="h-note">（典籍依据）</span></h3>`;
      h+=`<div class="dl-geju-list">`;
      gejuExp.forEach(it=>{
        const isZongping=it.k==='总评';
        const isWarn=it.k==='空亡';
        h+=`<div class="geju-row${isZongping?' zongping':''}${isWarn?' warn':''}">
          <div class="gj-lbl">${it.k}</div>
          <div class="gj-val">${it.v}</div>
        </div>`;
      });
      h+=`</div></div>`;
    }
    return h;
  }
  function renderPlainBoard(p){
    let h='<div class="card"><h3>白话解读</h3>';
    h+=`<div class="plain-table">`;
    h+=`<div class="pt-row"><span class="pt-k">当前状态</span><span class="pt-v">${p.state}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">总体倾向</span><span class="pt-v">${p.tendency}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">主要机会</span><span class="pt-v">${p.opps.length?p.opps.join('；'):'暂无明显机会信号'}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">主要阻力</span><span class="pt-v">${p.risks.length?p.risks.join('；'):'暂无明显阻力'}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">对方/环境</span><span class="pt-v">${p.env}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">建议行动</span><span class="pt-v">${p.doAct.join('；')}</span></div>`;
    if(p.dontAct&&p.dontAct.length)h+=`<div class="pt-row"><span class="pt-k">不建议</span><span class="pt-v">${p.dontAct.join('；')}</span></div>`;
    if(p.signals&&p.signals.length)h+=`<div class="pt-row"><span class="pt-k">观察信号</span><span class="pt-v">${p.signals.join('；')}</span></div>`;
    h+=`</div>`;
    h+=`</div>`;
    return h;
  }
  function renderSummaryBoard(p){
    const top=(arr,n)=>arr&&arr.length?arr.slice(0,n).join('；'):'—';
    let h='<div class="card"><h3>核心结论 <span class="h-note">（速览要点，切「白话」看全解 / 切「专业」看完整盘面）</span></h3>';
    h+='<div class="plain-table">';
    h+=`<div class="pt-row"><span class="pt-k">当前状态</span><span class="pt-v">${p.state}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">总体倾向</span><span class="pt-v">${p.tendency}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">关键机会</span><span class="pt-v">${top(p.opps,1)}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">关键阻力</span><span class="pt-v">${top(p.risks,1)}</span></div>`;
    h+=`<div class="pt-row"><span class="pt-k">首要建议</span><span class="pt-v">${top(p.doAct,1)}</span></div>`;
    h+='</div>';
    h+='</div>';
    return h;
  }
  // 大六壬盘面详情浮层（点击四课/三传/天地盘宫位时弹出）
  function showDaliurenDetail(title,rows){
    const root=$('#modal-root');root.innerHTML='';
    const mask=el('div','dl-detail-pop');
    const html=`<div class="dp-mask"></div><div class="dp-inner">
      <button class="dp-close">×</button>
      <div class="dp-title">${title}</div>
      ${rows.map(r=>`<div class="dp-row"><span class="dp-k">${r.k}：</span>${r.v}</div>`).join('')}
    </div>`;
    mask.innerHTML=html;
    root.appendChild(mask);
    const closeFn=()=>{root.innerHTML='';};
    mask.querySelector('.dp-close').onclick=closeFn;
    mask.querySelector('.dp-mask').onclick=closeFn;
  }
  function bindDaliurenDetails(ke){
    // 四课点击
    document.querySelectorAll('[data-lesson-idx]').forEach(e=>{
      e.onclick=()=>{
        const i=parseInt(e.dataset.lessonIdx);
        const l=ke.lessons[i];
        const rows=[
          {k:'课位',v:['一课·日干','二课·干阴','三课·日支','四课·支阴'][i]},
          {k:'上神',v:`${ZHI[l.up]}（${l.upSX}·${l.upWX}·${l.upFW}）`},
          {k:'下神',v:`${l.downLabel}（${l.downSX||'—'}·${l.downWX||'—'}·${l.downFW||'—'}）`},
          {k:'上神乘天将',v:`${l.upTJ}（${DaLiuRen.TJ_WX[l.upTJ]||'—'}·${DaLiuRen.TJ_GAN[l.upTJ]||'—'}）`},
          {k:'生克关系',v:relLabel(l.relation)},
          {k:'说明',v:{生:'上神五行生下神，主事顺而进',克:'上神五行克下神，主事有阻力',同:'上下五行比和，主事平稳',被生:'下神生上神，主事暗助',被克:'下神克上神（贼），主事逆',无:'上下无生克，取他法'}[l.relation]||'—'}
        ];
        showDaliurenDetail('第'+['一','二','三','四'][i]+'课 详情',rows);
      };
    });
    // 三传点击
    document.querySelectorAll('[data-sc-idx]').forEach(e=>{
      e.onclick=()=>{
        const i=parseInt(e.dataset.scIdx);
        const t=[ke.sanChuan.chu,ke.sanChuan.zhong,ke.sanChuan.mo][i];
        const rows=[
          {k:'传位',v:['初传','中传','末传'][i]},
          {k:'地支',v:`${t.zhi}（${t.sx}·${t.wx}·${t.fw}）`},
          {k:'八卦宫',v:t.bg+'宫'},
          {k:'乘天将',v:`${t.tj}（${t.tjWX}·${t.tjJi}）`},
          {k:'空亡',v:t.isKong?'是（落空亡，力量减弱）':'否'},
          {k:'取法',v:ke.sanChuan.method}
        ];
        showDaliurenDetail(['初传','中传','末传'][i]+' 详情',rows);
      };
    });
    // 天地盘宫位点击
    document.querySelectorAll('[data-tp-pos]').forEach(e=>{
      e.onclick=()=>{
        const p=parseInt(e.dataset.tpPos);
        const tp=ke.tianPan[p];
        const tj=ke.tjByShen[tp];
        const isKW=ke.kongWang.includes(p);
        const isPosKW=ke.kongWang.includes(tp);
        const rel=DaLiuRen.wxRelation(tp,p);
        const rows=[
          {k:'地盘位',v:`${ZHI[p]}（${DaLiuRen.SHENGXIAO[p]}·${DaLiuRen.WX[p]}·${DaLiuRen.ZHI_FANGWEI[p]}·${DaLiuRen.ZHI_BAGUA[p]}宫）`},
          {k:'天盘神',v:`${ZHI[tp]}（${DaLiuRen.SHENGXIAO[tp]}·${DaLiuRen.WX[tp]}·${DaLiuRen.ZHI_FANGWEI[tp]}）`},
          {k:'天盘乘天将',v:`${tj}（${DaLiuRen.TJ_WX[tj]||'—'}·${DaLiuRen.TJ_GAN[tj]||'—'}）`},
          {k:'天地盘生克',v:relLabel(rel)},
          {k:'地盘空亡',v:isKW?'是':'否'},
          {k:'天盘空亡',v:isPosKW?'是':'否'}
        ];
        showDaliurenDetail(`宫位 ${ZHI[p]} 详情`,rows);
      };
    });
  }
  function renderAIBlock(comp,bg){
    const segs=AI.generateAI(comp.ke,comp.plain,bg,Store.getSettings());
    let h='<div class="card"><div class="ai-h"><h3 class="h3-flat">玄学解读</h3><span class="src">基于盘面·离线规则</span></div>';
    segs.forEach((s,i)=>{
      h+=`<div class="ai-seg"><div class="as-t">${i+1}. ${s.t} ${s.tag||''}</div><div class="as-c">${s.c}</div></div>`;
    });
    h+=`<div class="disclaimer-inline">${AI.DISCLAIMER}</div></div>`;
    return h;
  }

  // ---------- 保存案例 ----------
  // 保存/分享前先把结果页表单里的最新输入收进 a.plan：
  // 用户填完判断后直接点底部「保存为案例」时，不应要求必须先点中间的「留下我的判断」。
  function collectPlanFromDom(a){
    if(typeof document==='undefined'||!document.getElementById('fMyJudge'))return;
    const g=id=>{const e=document.getElementById(id);return e?String(e.value||'').trim():'';};
    a.plan={judgment:g('fMyJudge'),action:g('fPlanAction'),signals:g('fPlanSignal'),reviewAt:g('fPlanDate')};
  }
  function saveCurrentAsCase(a){
    // 同一轮问事已保存过（含连点两次）：更新原案例而不是生成重复档案
    const prev=a.savedCaseId?Store.getCase(a.savedCaseId):null;
    const obj=casePayload(a);
    if(prev){
      obj.id=prev.id;
      obj.review=prev.review;
      obj.reviewed=prev.reviewed;
      if(prev.favor!=null)obj.favor=prev.favor;
    }
    Store.saveCase(obj);
    a.savedCaseId=obj.id;
    clearAskDraft(); // 问事已落库，草稿不再需要
    // 若含八字，将出生信息回写到个人信息（便于下次自动带入）
    if(a.shushu&&a.shushu.includes('八字')&&a.extra&&a.extra.birth){syncProfileFromBirth(a.extra.birth);}
    haptic(14);
    toast('案例已保存','ok');
    state.viewCaseId=obj.id;state.tab='me';state.subPage='case';renderTab();setTimeout(openCaseDetail,30);
  }
  // 由当前问事状态构造案例对象（保存案例与结果页即时分享共用，避免两处重复拼装）
  function casePayload(a){
    collectPlanFromDom(a);
    const c=a.computed;
    // 兼容旧数据结构：computed.shushu 为单一术数结果对象
    const isLegacyShu=c.shushu && typeof c.shushu==='object' && !Array.isArray(c.shushu) && c.shushu.name;
    const hasResults=c.shushuResults && Object.keys(c.shushuResults).length>0;
    const isShuOnly=isLegacyShu || (!c.comp && hasResults);
    let plain=null,mainName=null;
    if(c.comp){plain=c.comp.plain;}
    else if(isLegacyShu){plain=c.shushu.plain;mainName=c.shushu.name;}
    else if(hasResults){mainName=a.shushu.find(s=>c.shushuResults[s]);plain=mainName?c.shushuResults[mainName].plain:null;}
    if(!plain)plain={state:'',tendency:'—',doAct:[],dontAct:[],risks:[],signals:[],env:'',reviewDays:7};
    const title=(a.bg.title&&a.bg.title.trim())||((isShuOnly?(mainName||c.shushu.name||'术数'):'大六壬')+'盘 · '+fmtDateTime(c.date||new Date()));
    return {
      id:Store.genId(),createdAt:Date.now(),
      title,questionType:a.bg.questionType||'其他',desc:a.bg.desc||'',mood:a.bg.mood||'',urgent:a.bg.urgent||'',
      hasOption:a.bg.hasOption||false,optA:a.bg.optA||'',optB:a.bg.optB||'',persons:a.bg.persons||'',other:a.bg.other||'',adviceType:a.bg.adviceType||[],
      shushu:a.shushu.join('、'),method:a.method||'auto',
      qikeTime:(c.date||new Date()).toISOString(),qikePlace:'',
      extra:a.extra||null,
      board:c.comp?serializeKe(c.comp):null,
      shushuBoard:isLegacyShu?serializeShu(c.shushu):(c.shushuResults?serializeShuResults(c.shushuResults):null),
      plain,
      // 问题卡与判断：v2 档案的核心，复盘时靠它还原「当时怎么想」
      card:a.card||null,
      plan:a.plan||null,
      myJudge:(a.plan&&a.plan.judgment)||'',
      actions:(a.plan&&a.plan.action)?[a.plan.action]:[],
      signals:(a.plan&&a.plan.signals)?XD.splitList(a.plan.signals):plain.signals,
      reviewDue:(function(){
        const p=a.plan&&a.plan.reviewAt;
        if(p){const t=new Date(p+'T00:00:00');if(!isNaN(t))return t.getTime();}
        return Date.now()+plain.reviewDays*86400000;
      })(),
      result:'',verified:'',unhit:'',reflect:'',tags:[],favor:false,
      aiReading:a.aiReading||'',
      // 关联的 AI 追问线程 id（若保存前已生成过深度解读）；
      // 新起的线程沿用同一 threadId，使案例详情与追问会话指向同一份上下文
      chatThread:a._chatThreadId||null
    };
  }
  function serializeShu(res){return{name:res.name,result:res.result};}
  function serializeShuResults(rs){const o={};Object.keys(rs).forEach(k=>{o[k]={name:rs[k].name,result:rs[k].result,plain:rs[k].plain};});return o;}
  function shuBoardSummary(sb){
    // sb = {name, result}
    const r=sb.result,n=sb.name;
    if(n==='小六壬')return `月落${r.month}、日落${r.day}、时落${r.time}（${r.detail.attr}·${r.detail.ji}）`;
    if(n==='梅花易数')return `${r.guaName}，上${r.up.n}下${r.dn.n}，第${r.dongLine}爻动，${r.rel}`;
    if(n==='六爻')return `本卦${r.benGua}${r.bianGua!==r.benGua?'变'+r.bianGua:''}，动爻${r.dongCount}个`;
    if(n==='塔罗')return r.cards.map(c=>`${c.pos}：${c.name}(${c.up?'正':'逆'})`).join('；');
    if(n==='八字')return `日主${r.dayGan}(${r.dayWx})${r.dayStrong?'偏强':'偏弱'}，五行${r.wxStr}`;
    return n+'盘面';
  }
  function serializeKe(comp){return{dateStr:comp.ke.dateStr,sc:comp.sc,baZi:comp.baZi,yueJiang:comp.ke.yueJiang,zhanShi:comp.ke.zhanShi,guiRen:comp.ke.guiRen,kongWang:comp.ke.kongWang,geju:comp.ke.geju,lessons:comp.ke.lessons,sanChuan:comp.ke.sanChuan,shenSha:comp.ke.shenSha,leishenName:comp.ke.leishenName,leishenShen:comp.ke.leishenShen};}

  // ================= 命理趣玩 =================
  async function openFortuneGame(game){
    if(game==='stick')runDailyStick();
    else if(game==='tarot'){await ensureVendorsFor('塔罗');runTarotDaily();}
    else if(game==='wuxing')runWuxingMatch();
    else if(game==='star')runStarMansion();
  }
  function runDailyStick(){
    const r=ShuShu.compute('小六壬',new Date());
    const d=r&&r.result?r.result.detail:{};
    const body=`<div class="game-result"><div class="game-title">今日卦签：${d.attr||'—'}</div><div class="game-sub">${d.ji||'—'} · ${d.wx||'—'}</div><div class="game-text">${d.desc||'暂无签文'}</div><div class="section-note">${(r&&r.plain&&r.plain.doAct?r.plain.doAct.join('、'):'')||''}</div></div>`;
    modal('🎋 今日卦签',body,null,true,'再抽一支');
    // 覆盖「再抽一支」按钮行为：重新生成随机签
    const okBtn=$('#modal-root .btn.primary');
    if(okBtn)okBtn.onclick=()=>{
      const rr=ShuShu.compute('小六壬',{date:new Date(),questionType:'其他'});
      // 随机换一个宫：以当前秒数扰动
      const pos=ShuShu.XLR_POS||['大安','留连','速喜','赤口','小吉','空亡'];
      const idx=(Math.floor(Math.random()*pos.length))%pos.length;
      const fake={detail:{attr:['青龙','玄武','朱雀','白虎','六合','勾陈'][idx],ji:['吉','平','吉','凶','吉','凶'][idx],wx:['木','水','火','金','木','土'][idx],desc:['事事安和，谋为等候','事未决，纠缠拖延','喜事将至，速有佳音','口舌争讼，惊恐伤财','小有所得，和合生财','事多落空，徒劳无功'][idx]}};
      const dd=rr&&rr.result?rr.result.detail:fake.detail;
      const body2=`<div class="game-result"><div class="game-title">今日卦签：${dd.attr||'—'}</div><div class="game-sub">${dd.ji||'—'} · ${dd.wx||'—'}</div><div class="game-text">${dd.desc||'暂无签文'}</div></div>`;
      const mb=$('#modal-root .modal-body');if(mb)mb.innerHTML=body2;
    };
  }
  function runTarotDaily(){
    const r=ShuShu.compute('塔罗',{date:new Date(),spread:'single',tarotReverse:'随机正逆位'});
    let body='<div class="game-result"><div class="game-title">今日塔罗</div>';
    if(r&&r.result&&r.result.cards&&r.result.cards.length){
      const c=r.result.cards[0];
      body+=`<div class="tarot-daily"><div class="tc-name">${c.name} <span class="${c.up?'tc-up':'tc-rev'}">${c.up?'正位':'逆位'}</span></div><div class="tc-mean">${c.meaning}</div><div class="section-note">${c.advice||''}</div></div>`;
    }else{body+=`<div class="empty">塔罗牌阵生成失败</div>`;}
    body+='</div>';
    modal('🃏 塔罗日运',body,null,true,'关闭');
  }
  function runWuxingMatch(){
    const Sheng={'金':'水','水':'木','木':'火','火':'土','土':'金'};
    const Ke={'金':'木','木':'土','土':'水','水':'火','火':'金'};
    const Wx=['金','木','水','火','土'];
    const RELS=[{label:'生我',key:'shengMe'},{label:'我生',key:'sheng'},{label:'克我',key:'keMe'},{label:'我克',key:'ke'}];
    let score=0,round=0,current=null,currentRel=null;
    function build(){
      const src=Wx[Math.floor(Math.random()*Wx.length)];
      const rel=RELS[Math.floor(Math.random()*RELS.length)];
      let answer='';
      if(rel.key==='sheng')answer=Sheng[src];
      else if(rel.key==='ke')answer=Ke[src];
      else if(rel.key==='shengMe'){for(const k in Sheng)if(Sheng[k]===src){answer=k;break;}}
      else if(rel.key==='keMe'){for(const k in Ke)if(Ke[k]===src){answer=k;break;}}
      current={src,rel,answer};
      const opts=shuffle([...Wx]).slice(0,4);
      if(!opts.includes(answer)){opts[Math.floor(Math.random()*4)]=answer;}
      const body=`<div class="game-result"><div class="game-title">第 ${round+1}/10 题</div><div class="game-sub">五行「${src}」的「${rel.label}」是？</div><div class="wx-options">${opts.map(o=>`<button class="btn block mt8 wx-opt" data-v="${o}">${o}</button>`).join('')}</div><div class="game-score">得分：${score}</div></div>`;
      const mb=$('#modal-root .modal-body');
      if(mb){
        mb.innerHTML=body;
        mb.querySelectorAll('.wx-opt').forEach(b=>b.onclick=()=>check(b.dataset.v));
      }
    }
    function check(v){
      if(v===current.answer)score+=10;
      round++;
      if(round>=10){
        const rank=score>=90?'五行大师':(score>=70?'渐入佳境':(score>=50?'还需努力':'多练练吧'));
        const body=`<div class="game-result"><div class="game-title">游戏结束</div><div class="game-sub">最终得分：${score} / 100</div><div class="game-text">${rank}</div><button class="btn primary block mt8" id="wxReplay">再来一局</button></div>`;
        const mb=$('#modal-root .modal-body');if(mb){mb.innerHTML=body;$('#wxReplay').onclick=()=>{score=0;round=0;build();};}
        return;
      }
      build();
    }
    function shuffle(a){for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
    modal('☯ 五行速配','<div class="game-result"><div class="game-title">规则</div><div class="game-text">根据五行生克关系，选择正确答案，共 10 题。</div><button class="btn primary block mt8" id="wxStart">开始</button></div>',null,true,'关闭');
    const start=$('#wxStart');if(start)start.onclick=()=>build();
  }
  function runStarMansion(){
    const XIU=['角','亢','氐','房','心','尾','箕','斗','牛','女','虚','危','室','壁','奎','娄','胃','昴','毕','觜','参','井','鬼','柳','星','张','翼','轸'];
    const XIU_TEXT={
      '角':'角宿：主聪明机敏，宜谋划开端。','亢':'亢宿：主刚强好胜，谨防过刚。','氐':'氐宿：主稳健守成，宜积累。','房':'房宿：主正直光明，贵人暗藏。','心':'心宿：主心思细腻，宜沟通。','尾':'尾宿：主善变灵活，随机应变。','箕':'箕宿：主机谋口舌，慎言。','斗':'斗宿：主福禄寿全，宜进取。','牛':'牛宿：主勤劳踏实，厚积薄发。','女':'女宿：主柔顺多艺，宜内省。','虚':'虚宿：主虚无变动，宜守不宜攻。','危':'危宿：主危机转机，谨慎行事。','室':'室宿：主安居乐业，宜稳定。','壁':'壁宿：主守护收藏，暗中积蓄。','奎':'奎宿：主文章才学，宜学习。','娄':'娄宿：主收纳归置，宜整理。','胃':'胃宿：主食禄仓廪，忌浪费。','昴':'昴宿：主明朗公正，宜公开。','毕':'毕宿：主完成收获，善终。','觜':'觜宿：主口舌是非，低调。','参':'参宿：主参商离别，聚散无常。','井':'井宿：主水源滋养，广结善缘。','鬼':'鬼宿：主幽微隐秘，宜洞察。','柳':'柳宿：主柔顺依附，借势而为。','星':'星宿：主声名远播，宜表现。','张':'张宿：主开张拓展，把握时机。','翼':'翼宿：主辅佐助力，合作共赢。','轸':'轸宿：主车辆迁移，宜出行。'
    };
    function calc(){
      const m=parseInt($('#starMonth').value,10);
      const d=parseInt($('#starDay').value,10);
      if(!m||!d){toast('请输入有效的农历月日','err');return;}
      const idx=((m-1)*2+d)%28;
      const name=XIU[idx];
      const out=$('#starResult');if(out)out.innerHTML=`<div class="game-title">二十八宿：${name}宿</div><div class="game-text">${XIU_TEXT[name]}</div>`;
    }
    const body=`<div class="game-result"><div class="game-title">星宿查询</div><div class="section-note">按农历月日快速查询对应二十八宿（趣味参考）</div><div class="field"><label>农历月</label><input type="number" id="starMonth" min="1" max="12" value="1"></div><div class="field"><label>农历日</label><input type="number" id="starDay" min="1" max="30" value="1"></div><button class="btn primary block mt8" id="btnStarCalc">查询</button><div id="starResult" class="mt12"></div></div>`;
    modal('✦ 星宿查询',body,(m)=>calc(),true,'查询');
    const calcBtn=$('#btnStarCalc');if(calcBtn)calcBtn.onclick=calc;
  }
  // P1 术数盘面展示（复用 ask 渠道）
  function showShuShuBoard(res){
    state.ask={bg:{questionType:'其他'},computed:{shushuResults:{[res.name]:res},shushu:[res.name]},step:5,shushu:[res.name],_placeholder:true,_shushuOnly:true,_boardTitle:res.name};
    state.tab='home';state.subPage='ask';renderTab();
    setTimeout(()=>bindResult(state.ask),30);
    navEnter(()=>{state.ask=null;state.subPage='';renderTab();},'shushuBoard');
  }
  // ================= 九宫飞星（紫白飞星 · 流年方位） =================
  // 洛书九宫定宫（行×列 → 宫名）；固定，不可旋转
  const FX_CELLS=[
    {dir:'东南',gua:'巽',r:0,c:2},{dir:'正南',gua:'离',r:0,c:1},{dir:'西南',gua:'坤',r:0,c:0},
    {dir:'正东',gua:'震',r:1,c:2},{dir:'中宫',gua:'中',r:1,c:1},{dir:'正西',gua:'兑',r:1,c:0},
    {dir:'东北',gua:'艮',r:2,c:2},{dir:'正北',gua:'坎',r:2,c:1},{dir:'西北',gua:'乾',r:2,c:0}
  ];
  // 九星
  const FX_STARS={
    1:{name:'贪狼',wx:'水',luck:'吉',tips:'聪明文思、偏财运与贵人；宜发展正业、广结人缘。'},
    2:{name:'巨门',wx:'土',luck:'凶',tips:'病符位，忌探病问丧；注意健康与口舌是非。'},
    3:{name:'禄存',wx:'木',luck:'凶',tips:'主是非争斗；忌动土兴工，谨防口舌与官非。'},
    4:{name:'文曲',wx:'木',luck:'吉',tips:'文昌位，利读书考试、文书契约，宜坐此方位用功。'},
    5:{name:'廉贞',wx:'土',luck:'凶',tips:'五黄大煞，宜静不宜动，忌装修破土；可置铜器化解。'},
    6:{name:'武曲',wx:'金',luck:'吉',tips:'偏财与武职之喜；利决策执行、置业与商业谈判。'},
    7:{name:'破军',wx:'金',luck:'凶',tips:'主破财虚耗、贼盗口舌；忌投资投机，保管好财物。'},
    8:{name:'左辅',wx:'土',luck:'吉',tips:'正财吉庆，本年大吉之方；利纳财旺运、添丁进喜。'},
    9:{name:'右弼',wx:'火',luck:'吉',tips:'喜庆姻缘，利婚嫁庆典；火旺之地注意用火安全。'}
  };
  // 飞星轨迹（自中宫起顺飞）：中→乾→兑→艮→离→坎→坤→震→巽
  const FX_TRAJ=['中','乾','兑','艮','离','坎','坤','震','巽'];
  // 年紫白入中星：2025 五黄入中，此后逐年顺延
  function fxCenterStar(year){return ((5+(year-2025)-1)%9+9)%9+1;}
  // 返回 {宫名: 星数}
  function fxMap(year){
    const start=fxCenterStar(year);
    const m={};
    FX_TRAJ.forEach((g,i)=>{m[g]=((start+i-1)%9)+1;});
    return m;
  }
  function fxYearGanzhi(year){
    // 干支年：以立春为界（近似用公历年份，标注供参考）
    const GAN10=['甲','乙','丙','丁','戊','己','庚','辛','壬','癸'];
    const ZHI12=['子','丑','寅','卯','辰','巳','午','未','申','酉','戌','亥'];
    return GAN10[(year-4)%10]+ZHI12[(year-4)%12];
  }
  function fxMiniView(year){
    const m=fxMap(year);
    let h=`<div class="fx-mini-grid">`;
    FX_CELLS.forEach(cell=>{
      const st=FX_STARS[m[cell.gua]];
      const luck=st.luck==='吉'?'fx-g':'fx-b';
      h+=`<div class="fx-mini-cell ${luck}"><span class="fxm-dir">${cell.dir}</span><span class="fxm-num">${m[cell.gua]}</span><span class="fxm-name">${st.name}</span></div>`;
    });
    h+=`</div>`;
    return h;
  }
  function pageFeixing(){
    const year=state.fxYear;
    const gz=fxYearGanzhi(year);
    const m=fxMap(year);
    let h=`<div class="phead"><div><div class="ptitle">九宫飞星</div><div class="psub">紫白飞星 · 流年方位</div></div><button class="btn ghost sm" id="backFeixing">返回</button></div>`;
    // 年份切换
    h+=`<div class="fx-yearbar"><button class="fx-nav" id="fxPrev">‹</button><div class="fx-year">${year} · ${gz}年<span class="fx-center-note">中宫 ${m['中']}${FX_STARS[m['中']].name}</span></div><button class="fx-nav" id="fxNext">›</button></div>`;
    // 九宫盘（黑金黑板）
    let grid=new Array(9).fill(null);
    FX_CELLS.forEach(cell=>{grid[cell.r*3+cell.c]=cell;});
    h+=`<div class="fx-board">`;
    for(let i=0;i<9;i++){
      const cell=grid[i];
      if(!cell){h+='<div class="fx-cell empty"></div>';continue;}
      const st=FX_STARS[m[cell.gua]];
      const luck=st.luck==='吉'?'fx-g':(st.luck==='凶'?'fx-b':'fx-w');
      const center=cell.gua==='中';
      h+=`<div class="fx-cell ${luck} ${center?'fx-c':''}"><div class="fx-gua">${cell.dir}·${cell.gua}</div><div class="fx-num">${m[cell.gua]}</div><div class="fx-name">${st.name}<span class="fx-wx">${st.wx}星</span></div></div>`;
    }
    h+=`</div>`;
    // 吉凶详解
    h+=`<div class="card"><h3>吉凶详解</h3>`;
    FX_CELLS.forEach(cell=>{
      const st=FX_STARS[m[cell.gua]];
      const luck=st.luck==='吉'?'cross-consistent':'cross-conflict';
      h+=`<div class="cross-item ${luck}"><div class="cross-desc"><b>${cell.dir}（${st.name}星）</b>：${st.tips}</div></div>`;
    });
    h+=`</div>`;
    // 使用建议 + 免责
    h+=`<div class="card"><h3>方位参考</h3><div class="dc-desc">本年旺方宜多停留、办公位与睡床朝向可作参考；凶方宜静不宜动，装修动土请避开。</div></div>`;
    h+=`<div class="disclaimer-inline">九宫飞星系传统术数文化参考，仅供娱乐，不构成实际居住、投资或健康决策依据。</div>`;
    return h;
  }
  function bindFeixing(){
    const back=$('#backFeixing');
    if(back)back.onclick=()=>{state.subPage='';renderTab();navBack();};
    const prev=$('#fxPrev'),next=$('#fxNext');
    if(prev)prev.onclick=()=>{state.fxYear--;renderTab();};
    if(next)next.onclick=()=>{state.fxYear++;renderTab();};
  }

  // ================= 合婚合盘（双人命盘 + 实时盘 + AI 解读） =================
  const HEHUN_METHODS=['大六壬','六爻','梅花易数','小六壬','塔罗'];
  function newHehunState(){
    const p=Store.getProfile()||{};
    const a=birthFromProfile(p);
    return {
      a:{gender:a.gender||'男',date:a.date||'',hour:String(a.hour||'').slice(0,5),place:a.place||'',zhenTaiyang:true,longitude:null},
      b:{gender:'女',date:'',hour:'',place:'',zhenTaiyang:true,longitude:null},
      testTime:fmtLocalDT(new Date()),
      methods:['大六壬'],
      computed:null,aiText:'',aiStatus:'idle',threadId:''
    };
  }
  function openHehun(){
    if(!state.hehun)state.hehun=newHehunState();
    state.subPage='hehun';
    renderTab();
    navEnter(()=>{state.subPage='';renderTab();},'hehun');
  }
  function hhPersonCard(tag,label,p){
    let h=`<div class="card"><h3>${label}</h3>`;
    h+=`<div class="field"><label>性别</label><div class="chips">${['男','女'].map(g=>`<span class="chip ${p.gender===g?'on':''}" data-hh-gender="${tag}|${g}">${g}</span>`).join('')}</div></div>`;
    h+=`<div class="dc-opt-row"><div class="field"><label>出生日期</label><input type="date" id="hh${tag}Date" value="${escAttr(p.date)}"></div><div class="field"><label>出生时间</label><input type="time" id="hh${tag}Hour" value="${escAttr(p.hour)}"></div></div>`;
    h+=`<div class="field"><label>出生地点</label><input type="text" id="hh${tag}Place" list="hhCities" autocomplete="off" value="${escAttr(p.place)}" placeholder="如 北京市（用于真太阳时）"></div>`;
    h+=`<div class="switch"><span>使用真太阳时</span><input type="checkbox" id="hh${tag}Zhen" ${p.zhenTaiyang?'checked':''}></div>`;
    h+=`</div>`;
    return h;
  }
  function pageHehun(){
    const hh=state.hehun||(state.hehun=newHehunState());
    let h=`<div class="phead"><div><div class="ptitle">合婚合盘</div><div class="psub">《三命通会》法 · 双人命盘</div></div><button class="btn ghost sm" id="backHehun">返回</button></div>`;
    if(hh.computed)return h+renderHehunResult(hh);
    h+=`<div class="card"><h3>怎么用</h3><div class="dc-desc">填双方出生信息，选测试时间与实时盘。系统按《三命通会》合婚法做五项评分（年命纳音、年支生肖、日主十神、夫妻宫、夫星/妻星得地），再让 AI 结合当下盘面写关系分析。</div></div>`;
    h+=hhPersonCard('A','甲方（我）',hh.a);
    h+=hhPersonCard('B','乙方（对方）',hh.b);
    h+=`<div class="card"><h3>测试时间与实时盘</h3>`;
    h+=`<div class="field"><label>起盘时间（默认此刻）</label><input type="datetime-local" id="hhTestTime" value="${escAttr(hh.testTime)}"></div>`;
    h+=`<div class="field"><label>叠加实时盘（可多选）</label><div class="chips">${HEHUN_METHODS.map(m=>`<span class="chip ${hh.methods.includes(m)?'on':''}" data-hh-method="${m}">${m}</span>`).join('')}</div></div>`;
    h+=`<div class="section-note">实时盘看的是「当下时机与关系热度」，长期基础仍以双方命盘和现实互动为主。</div>`;
    h+=`<button class="btn primary block" id="btnHehunRun">生成合婚分析</button>`;
    h+=`<datalist id="hhCities"></datalist>`;
    h+=`</div>`;
    h+=`<div class="disclaimer-inline">合婚为传统术数文化参考，不构成婚姻决策依据，也不应据此放弃或勉强一段关系。</div>`;
    return h;
  }
  function renderHehunResult(hh){
    const r=hh.computed.analysis;
    let h=`<div class="phead"><div><div class="ptitle">合婚结果</div><div class="psub">起盘 ${esc(hh.computed.testTimeLabel)}</div></div><button class="btn ghost sm" id="backHehun">返回</button></div>`;
    const conf=r.confidence||{level:'—',score:0,note:''};
    h+=`<div class="card hh-hero"><div class="hh-score"><b>${r.score}</b><span>/100</span></div><div class="hh-hero-r"><div class="hh-level">${esc(r.level)}</div><div class="hh-tip">${esc(r.levelTip)}</div><div class="hh-conf">数据置信度 ${esc(conf.level)} · ${conf.score}/100</div></div></div>`;
    h+=`<div class="card"><h3>三命通会·五维评分 <span class="h-sub">年命纳音 / 生肖 / 日主 / 夫妻宫 / 夫妻星</span></h3><div class="hh-dims">`;
    r.dimensions.forEach(d=>{
      h+=`<div class="hh-dim"><div class="hh-dim-h"><span class="hh-dim-l">${esc(d.label)}<i>${d.weight}%</i></span><span class="hh-dim-v">${d.score}</span></div><div class="hh-bar"><i style="width:${d.score}%"></i></div><div class="hh-dim-d">${esc(d.detail)}</div></div>`;
    });
    h+=`</div></div>`;
    h+=`<div class="card"><h3>关系优势</h3><div class="hh-list">${(r.highlights.length?r.highlights:['暂无明显高分项，先看互动中的实际感受']).map(x=>`<div class="hh-li ok">${esc(x)}</div>`).join('')}</div><h3 class="mt12">需要留意</h3><div class="hh-list">${(r.risks.length?r.risks:['暂无明显低分项，别把顺境当成不用经营']).map(x=>`<div class="hh-li warn">${esc(x)}</div>`).join('')}</div></div>`;
    if(r.timing){
      h+=`<div class="card"><h3>当下时机 <span class="h-sub">实时盘 + 双方大运流年</span></h3><p class="hh-timing">${esc(r.timing.text)}</p><p class="hh-timing-adv">${esc(r.timing.advice)}</p></div>`;
    }
    h+=`<div class="card"><h3>可执行建议</h3><div class="hh-advice">${r.advice.map(x=>`<div class="hh-ad"><span>›</span>${esc(x)}</div>`).join('')}</div></div>`;
    h+=`<div class="card"><h3>AI 合婚解读 <span class="h-sub">双方命盘 + 实时盘</span></h3><div id="hhAiBody" class="hh-ai-body">${hh.aiText?AI.renderMarkdown(hh.aiText):'<div class="ai-pending">正在生成…</div>'}</div><div class="hp-actions mt8"><button class="btn ghost" id="btnHehunRegen">重新生成</button><button class="btn ghost" id="btnHehunAsk">继续追问 ›</button></div><div class="section-note">AI 内容由模型生成，仅供文化参考；与规则评分冲突时，以现实沟通为准。</div></div>`;
    h+=`<div class="hp-actions"><button class="btn ghost block" id="btnHehunReset">重新填写双方信息</button></div>`;
    return h;
  }
  function bindHehun(){
    const back=$('#backHehun');
    if(back)back.onclick=()=>{state.subPage='';renderTab();navBack();};
    const hh=state.hehun;
    if(!hh)return;
    if(hh.computed){
      const regen=$('#btnHehunRegen');
      if(regen)regen.onclick=()=>{hh.aiText='';runHehunAI();};
      const ask=$('#btnHehunAsk');
      if(ask)ask.onclick=()=>{
        if(!hh.threadId){toast('请先生成 AI 解读','info');return;}
        renderAIChat(hh.threadId,'合婚 · 追问',buildHehunContext(hh),null,{
          advisorType:'lifetime',
          quickQuestions:[
            {key:'关系基础',label:'关系基础'},
            {key:'互动模式',label:'互动模式'},
            {key:'主要风险',label:'主要风险'},
            {key:'近半年',label:'近半年发展'},
            {key:'怎么沟通',label:'怎么沟通'}
          ],
          quickResolver:k=>({
            '关系基础':'请具体说明我们两人的关系基础：哪些是真正互补的，哪些只是表面相似？',
            '互动模式':'请描述我们在一起时典型的互动循环：冲突通常怎么开始、怎么升级、又怎么收场？',
            '主要风险':'请把合婚里分数最低的两项展开讲：它们在日常里通常表现成什么样子？',
            '近半年':'结合当下实时盘，未来 3-6 个月关系的时机与热度如何？宜推进还是先观察？',
            '怎么沟通':'给 3 条我们本周就能试的沟通规则，要具体到场景和说法。'
          }[k]||null)
        });
      };
      const reset=$('#btnHehunReset');
      if(reset)reset.onclick=()=>{state.hehun=newHehunState();renderTab();};
      return;
    }
    document.querySelectorAll('[data-hh-gender]').forEach(e=>e.onclick=()=>{
      const parts=e.dataset.hhGender.split('|');
      hh[parts[0].toLowerCase()].gender=parts[1];
      haptic(6);renderTab();
    });
    document.querySelectorAll('[data-hh-method]').forEach(e=>e.onclick=()=>{
      const m=e.dataset.hhMethod;
      const i=hh.methods.indexOf(m);
      if(i>=0)hh.methods.splice(i,1);else hh.methods.push(m);
      haptic(6);renderTab();
    });
    ['A','B'].forEach(tag=>{
      const k=tag.toLowerCase();
      const dEl=$('#hh'+tag+'Date'),hEl=$('#hh'+tag+'Hour'),pEl=$('#hh'+tag+'Place'),zEl=$('#hh'+tag+'Zhen');
      if(dEl)dEl.onchange=ev=>{hh[k].date=ev.target.value;};
      if(hEl)hEl.onchange=ev=>{hh[k].hour=ev.target.value;};
      if(pEl)pEl.oninput=ev=>{hh[k].place=ev.target.value;hh[k].longitude=_cityIndex?resolveLongitude(hh[k].place,_cityIndex):null;};
      if(zEl)zEl.onchange=ev=>{hh[k].zhenTaiyang=ev.target.checked;};
    });
    const tEl=$('#hhTestTime');if(tEl)tEl.onchange=ev=>{hh.testTime=ev.target.value;};
    const run=$('#btnHehunRun');if(run)run.onclick=()=>runHehunCompute(run);
    ensureCityIndex().then(list=>{
      if(!list||!list.length)return;
      const dl=$('#hhCities');
      if(dl)dl.innerHTML=list.map(c=>`<option value="${esc(c.name)}"${c.province?' label="'+esc(c.province)+'"':''}></option>`).join('');
      ['a','b'].forEach(k=>{
        if(hh[k].place&&hh[k].longitude==null)hh[k].longitude=resolveLongitude(hh[k].place,list);
      });
    });
  }
  function hhBaziBrief(res){
    const b=res&&(res.result||res);
    if(!b||!Array.isArray(b.pillars))return '（资料不足）';
    const L=['四柱：'+b.pillars.map(p=>p.name+p.gz).join(' ')];
    L.push('日主：'+(b.dayGan||'')+(b.dayWx?'（'+b.dayWx+'）':'')+'，'+(typeof b.dayStrong==='boolean'?(b.dayStrong?'偏强':'偏弱'):'强弱未知'));
    if(b.yongShen)L.push('用神：'+b.yongShen);
    if(b.xiJi)L.push('喜：'+((b.xiJi.xi||[]).join('、')||'—')+'；忌：'+((b.xiJi.ji||[]).join('、')||'—'));
    if(b.wxStr)L.push('五行：'+b.wxStr);
    if(b.geJu&&b.geJu.name)L.push('格局：'+b.geJu.name);
    if(b.liuNian&&b.liuNian.gz)L.push('当前流年：'+b.liuNian.gz);
    if(b.xingChong&&b.xingChong.summary)L.push('刑冲合害：'+b.xingChong.summary);
    return L.join('\n');
  }
  function hhZiweiBrief(res){
    const z=res&&(res.result||res);
    if(!z||!z.astrolabe)return '（资料不足）';
    const a=z.astrolabe;const L=[];
    L.push('命宫：'+(z.soulPalace||'—')+'，身宫：'+(z.bodyPalace||'—'));
    L.push('命宫主星：'+((z.majorStars||[]).join('、')||'空宫'));
    L.push('命主/身主：'+(a.soul||'—')+'/'+(a.body||'—')+'，五行局：'+(a.fiveElementsClass||'—'));
    const sp=(a.palaces||[]).filter(p=>p&&p.name==='夫妻')[0];
    if(sp)L.push('夫妻宫（'+(sp.heavenlyStem||'')+(sp.earthlyBranch||'')+'）：'+(((sp.majorStars||[]).map(s=>s.name).join('、'))||'无主星')+((sp.minorStars||[]).length?('，辅星：'+(sp.minorStars||[]).map(s=>s.name).join('、')):''));
    if(z.patterns&&z.patterns.length)L.push('命格：'+z.patterns.slice(0,4).map(p=>p.name).join('、'));
    if(z.decadal)L.push('当前大限：'+(z.decadal.palaceName||'—')+(z.decadal.startAge!=null?('（'+z.decadal.startAge+'-'+z.decadal.endAge+'岁）'):''));
    if(z.yearly)L.push('流年：'+(z.yearly.yearlyGanZhi||'')+' 宫位'+(z.yearly.palaceName||'—'));
    return L.join('\n');
  }
  function hhRealtimeBrief(realtime){
    const arr=(realtime||[]).map(x=>{
      const p=x.result&&x.result.plain;
      return p?('- '+x.name+'：倾向 '+p.tendency+'；'+String(p.state||'').slice(0,140)):('- '+x.name+'：不可用');
    });
    return arr.join('\n')||'（未起实时盘）';
  }
  function buildHehunContext(hh){
    const c=hh.computed;
    return [
      '# 合婚分析输入（甲方＝提问者，乙方＝对方）',
      '## 测试时间\n'+c.testTimeLabel,
      '## 甲方 · 八字\n'+hhBaziBrief(c.aBazi),
      '## 甲方 · 紫微\n'+hhZiweiBrief(c.aZiwei),
      '## 乙方 · 八字\n'+hhBaziBrief(c.bBazi),
      '## 乙方 · 紫微\n'+hhZiweiBrief(c.bZiwei),
      '## 测试时间实时盘\n'+hhRealtimeBrief(c.realtime),
      '# '+c.analysis.summaryText
    ].join('\n\n');
  }
  async function runHehunCompute(btn){
    const hh=state.hehun;
    if(!hh)return;
    if(!hh.a.date||!hh.b.date){toast('请填写双方出生日期','err');return;}
    const dA=resolveBirthDate({calendar:'solar',date:hh.a.date,hour:hh.a.hour});
    const dB=resolveBirthDate({calendar:'solar',date:hh.b.date,hour:hh.b.hour});
    if(!dA||!dB){toast('出生日期格式有误','err');return;}
    let testTime=new Date(hh.testTime||Date.now());
    if(isNaN(testTime.getTime()))testTime=new Date();
    const release=btnBusy(btn,'排盘中…');
    try{
      await ensureVendorsFor(['紫微斗数'].concat(hh.methods));
      const mkBazi=(p,d)=>ShuShu.baZiByBirth?ShuShu.baZiByBirth({date:d,gender:p.gender,place:p.place,longitude:p.longitude,zhenTaiyang:p.zhenTaiyang,unknownHour:false}):null;
      const mkZiwei=(p,d)=>ShuShu.ziWeiDouShu?ShuShu.ziWeiDouShu({date:d,gender:p.gender,place:p.place,longitude:p.longitude,zhenTaiyang:p.zhenTaiyang}):null;
      const aBazi=mkBazi(hh.a,dA),bBazi=mkBazi(hh.b,dB);
      const aZiwei=mkZiwei(hh.a,dA),bZiwei=mkZiwei(hh.b,dB);
      if(!aBazi||!bBazi){toast('八字排盘失败，请检查出生信息','err');return;}
      const realtime=hh.methods.map(m=>{
        if(m==='大六壬')return {name:m,result:computeDaliuren(testTime,'感情关系')};
        if(m==='塔罗')return {name:m,result:ShuShu.compute('塔罗',{date:testTime,spread:'relation',tarotReverse:Store.getSettings().tarotReverse||'随机正逆位'})};
        return {name:m,result:ShuShu.compute(m,{date:testTime,questionType:'感情关系'})};
      });
      const analysis=HeHun.analyze({a:{gender:hh.a.gender,bazi:aBazi,ziwei:aZiwei},b:{gender:hh.b.gender,bazi:bBazi,ziwei:bZiwei},realtime:realtime,testTime:fmtLocalDT(testTime)});
      hh.computed={aBazi,bBazi,aZiwei,bZiwei,realtime,analysis,testTimeLabel:fmtLocalDT(testTime)};
      hh.aiText='';hh.aiStatus='idle';
      renderTab();
      setTimeout(()=>runHehunAI(),80);
    }catch(e){
      toast('合婚分析失败：'+((e&&e.message)||'请重试'),'err');
    }finally{
      release();
    }
  }
  async function runHehunAI(){
    const hh=state.hehun;
    if(!hh||!hh.computed)return;
    const body=$('#hhAiBody');
    if(!body)return;
    const mode=aiMode();
    if(mode==='local'){
      body.innerHTML=AI.renderMarkdown(hh.computed.analysis.summaryText);
      const n=el('div','section-note');
      n.textContent='当前离线，以上为本地规则化分析；联网并配置模型后可生成完整解读。';
      body.appendChild(n);
      return;
    }
    if(mode==='demo')guideMissingKey('合婚分析',()=>{runHehunAI();});
    const cfg=Store.getSettings();
    const ctx=buildHehunContext(hh);
    const threadId='hehun_'+String(hh.a.date+hh.a.hour+hh.b.date+hh.b.hour+hh.computed.testTimeLabel).replace(/[^0-9]/g,'');
    hh.threadId=threadId;
    const sys='你是「玄决」的合婚盘面分析师。按《三命通会》合婚法（年命纳音、年支生肖、日主十神、夫妻宫、夫星/妻星得地）结合测试时间的实时盘，输出克制、双向、可操作的关系分析。\n'
      +'硬性要求：\n'
      +'1) 不做婚姻决定、不预测「一定成/一定散」，不使用绝对化措辞；\n'
      +'2) 必须同时看到双方的立场与难处，不把问题单方面归给某一人；\n'
      +'3) 规则评分只是相对参考，不得把分数当成命定结论；\n'
      +'4) 区分「长期关系基础」与「当下时机/热度」，两者可能不一致；\n'
      +'5) 建议要具体到可执行的沟通动作、边界与共同活动；\n'
      +'6) 结尾明确说明：合婚为传统文化参考，不构成婚姻决策依据。';
    AI.clearChat(threadId);
    AI.startChat(threadId,sys,ctx);
    hh.aiStatus='loading';
    body.innerHTML='<div class="ai-pending">正在生成合婚解读…</div>';
    if(_aiChatAbort){try{_aiChatAbort.abort();}catch(e){}}
    _aiChatAbort=new AbortController();
    const userPrompt='请生成一份合婚分析，结构为：\n'
      +'1. 关系基础（双方核心特质与真正互补/冲突之处）\n'
      +'2. 互动模式（冲突如何开始、升级、收场）\n'
      +'3. 主要风险（把低分维度落到日常场景）\n'
      +'4. 发展方向（近 3-6 个月与半年到两年，区分时机与基础）\n'
      +'5. 可执行建议（本周就能试的 3 条）\n'
      +'600-900 字，语气克制，不制造焦虑。';
    try{
      let first=true,last=0;
      const reply=await AI.chat(threadId,userPrompt,{
        stream:cfg.aiStream!==false,
        scene:'decision',
        signal:_aiChatAbort.signal,
        onDelta:(delta,full)=>{
          hh.aiText=full;
          if(first){body.innerHTML='';first=false;}
          const t=Date.now();
          if(t-last<80)return;
          last=t;
          body.innerHTML=AI.renderMarkdown(full);
        }
      });
      hh.aiText=reply;hh.aiStatus='done';
      body.innerHTML=AI.renderMarkdown(reply);
      const forb=AI.hasForbidden(reply);
      if(forb.length){
        const n=el('div','ai-warn');
        n.textContent='检测到 '+forb.length+' 处绝对化措辞，请理性参考。';
        body.appendChild(n);
      }
    }catch(e){
      hh.aiStatus='error';
      if(e.name==='AbortError'||(e.message&&e.message.includes('中止'))){
        body.innerHTML='<div class="dy-empty">已取消</div>';
      }else{
        body.innerHTML='<div class="ai-error">✗ 生成失败：'+esc(e.message)+'</div><div class="section-note">可在「我的 → 玄顾问 → 模型配置」检查设置，或点「重新生成」。</div>';
      }
    }finally{
      _aiChatAbort=null;
    }
  }

  function showDaliurenBoard(comp){
    // 用一个临时 ask bg（标记 _placeholder 以便用户主动点「问事」Tab 时重置）
    state.ask={bg:{questionType:'其他'},computed:{comp},step:5,shushu:['大六壬'],_placeholder:true};
    state.boardMode='pro';
    state.tab='home';state.subPage='ask';renderTab();
    // 「查看完整盘面」固定展示专业全貌
    setTimeout(()=>bindResult(state.ask),30);
    // 注册返回动作：硬件返回键 / 应用内返回按钮均回到首页
    navEnter(()=>{state.ask=null;state.subPage='';renderTab();},'boardResult');
  }

  // ================= 案例 =================
  // 复盘标签：预定义 + 自定义（localStorage key: xuanjue_review_tags）
  const REVIEW_TAGS_KEY='xuanjue_review_tags';
  const PREDEF_REVIEW_TAGS=['时机准确','方向偏差','情绪干扰','信息不足','外力干预','盘面清晰','解读有用','其他'];
  const REVIEW_SHU_OPTS=['大六壬','八字','六爻','小六壬','梅花易数','塔罗'];
  function getCustomReviewTags(){try{return JSON.parse(localStorage.getItem(REVIEW_TAGS_KEY)||'[]');}catch(e){return [];}}
  function getAllReviewTags(){return Array.from(new Set([...PREDEF_REVIEW_TAGS,...getCustomReviewTags()]));}

  function pageCaseList(){
    // 子页面：复盘统计独立页
    if(state.subPage==='stats')return pageStats();
    const cases=Store.listCases();
    // 问题类型下拉项：基于已有案例
    const typeOpts=Array.from(new Set(cases.map(c=>c.questionType).filter(Boolean)));
    // 标签下拉项：预定义 + 自定义
    const tagOpts=getAllReviewTags();
    let h=`<div class="phead"><div><div class="ptitle">你的问事档案</div><div class="psub">共 ${cases.length} 条 · 不做命中率，只看有没有回来</div></div>${state.tab==='me'?'<button class="btn ghost sm" id="backMe">返回</button>':''}</div>`;
    // 统计入口
    h+=`<div class="card"><div class="review-stat" id="miniStat"></div><button class="btn block" id="btnStat">档案统计</button></div>`;
    // 该回头看了：把到期的问事顶到最前，这是复盘 Tab 的第一诉求
    const dueCases=cases.filter(c=>{
      const s=window.XD?XD.dueState(XD.migrate(c)).state:(c.reviewed?'done':'wait');
      return s==='due'||s==='late';
    });
    if(dueCases.length){
      h+=`<div class="card due-block"><h3>该回头看了<span class="h-sub">${dueCases.length} 条 · 不是查准不准</span></h3>`;
      dueCases.slice(0,3).forEach(c=>{
        h+=`<div class="recent-item" data-due="${escAttr(c.id)}"><div><div class="ri-t">${esc(c.title)}</div><div class="ri-m">${esc(c.questionType||'其他')} · ${fmtDate(new Date(c.createdAt))}</div></div><div class="ri-r ri-pending">去回看</div></div>`;
      });
      h+=`</div>`;
    }
    // 筛选栏：默认收起，先看档案
    h+=`<button class="btn ghost block" id="btnFilterToggle" type="button">筛选与搜索</button>`;
    h+=`<div class="card filter-bar hidden" id="filterCard">`;
    h+=`<div class="filter-row"><label>关键词</label><input type="text" class="filter-select" id="fKeyword" placeholder="搜索标题 / 描述 / 术数…"></div>`;
    h+=`<div class="filter-row"><label>术数</label><select class="filter-select" id="fShu"><option value="全部">全部</option>${REVIEW_SHU_OPTS.map(s=>`<option value="${s}">${s}</option>`).join('')}</select></div>`;
    h+=`<div class="filter-row"><label>问题类型</label><select class="filter-select" id="fType"><option value="全部">全部</option>${typeOpts.map(t=>`<option value="${escAttr(t)}">${esc(t)}</option>`).join('')}</select></div>`;
    h+=`<div class="filter-row"><label>应验程度</label><select class="filter-select" id="fResult"><option value="全部">全部</option><option value="已复盘">已复盘</option><option value="未复盘">未复盘</option><option value="到期待复盘">到期待复盘</option><option value="应验">应验</option><option value="部分应验">部分应验</option><option value="未应验">未应验</option><option value="无法判断">无法判断</option></select></div>`;
    h+=`<div class="filter-row"><label>起讫时间</label><div class="filter-date-row"><input type="date" class="filter-select" id="fDateFrom"><input type="date" class="filter-select" id="fDateTo"></div></div>`;
    h+=`<div class="filter-row"><label>标签</label><select class="filter-select" id="fTag"><option value="">全部</option>${tagOpts.map(t=>`<option value="${escAttr(t)}">${esc(t)}</option>`).join('')}</select></div>`;
    h+=`<div class="filter-row"><label>收藏</label><select class="filter-select" id="fFavor"><option value="全部">全部</option><option value="已收藏">已收藏</option><option value="未收藏">未收藏</option></select></div>`;
    h+=`<div class="filter-actions"><button class="btn primary sm" id="btnApplyFilter" type="button">应用筛选</button><button class="btn ghost sm" id="btnClearFilter" type="button">清空</button></div>`;
    h+=`</div>`;
    h+=`<div id="caseListBody"></div>`;
    setTimeout(()=>renderCaseListBody(),10);
    return h;
  }
  function collectFilter(){
    const f={};
    const kw=$('#fKeyword');if(kw&&kw.value.trim())f.keyword=kw.value.trim();
    const s=$('#fShu');if(s)f.shushu=s.value||'全部';
    const t=$('#fType');if(t)f.questionType=t.value||'全部';
    const r=$('#fResult');if(r){
      const v=r.value;
      if(v==='已复盘')f.reviewed=true;
      else if(v==='未复盘')f.reviewed=false;
      else if(v==='到期待复盘')f.duePending=true;
      else if(v&&v!=='全部')f.result=v;
    }
    const df=$('#fDateFrom');if(df&&df.value)f.dateFrom=df.value;
    const dt=$('#fDateTo');if(dt&&dt.value)f.dateTo=dt.value;
    const tg=$('#fTag');if(tg&&tg.value)f.tag=tg.value;
    const fav=$('#fFavor');if(fav){
      const v=fav.value;
      if(v==='已收藏')f.favor=true;
      else if(v==='未收藏')f.favor=false;
    }
    return f;
  }
  function renderCaseListBody(){
    const body=$('#caseListBody');if(!body)return;
    const filter=collectFilter();
    const cases=Store.listCasesByFilter(filter);
    const now=Date.now();
    if(!cases.length){body.innerHTML='<div class="empty">暂无案例</div>';}
    else{
      body.innerHTML=cases.map(c=>{
        const due=!c.reviewed&&c.reviewDue&&now>c.reviewDue;
        const dueTag=due?'<span class="due-dot"></span><span class="due-badge">到期</span>':'';
        const favorTag=c.favor?'<span class="favor-star on">★</span>':'';
        const right=c.reviewed?(c.review.result||'已复盘'):'待复盘';
        return `<div class="recent-item" data-case="${escAttr(c.id)}"><div><div class="ri-t">${favorTag}${dueTag}${esc(c.title)}</div><div class="ri-m">${esc(c.questionType)} · ${esc(c.shushu)} · ${fmtDate(new Date(c.createdAt))}</div></div><div class="ri-r">${esc(right)}</div></div>`;
      }).join('');
      body.querySelectorAll('[data-case]').forEach(e=>e.onclick=()=>openCaseDetail(e.dataset.case));
    }
    // mini stat：只看用起来没，不做命中率
    const ms=$('#miniStat');
    if(ms){
      const all=Store.listCases();
      const st=window.XD?XD.stats(all.map(c=>XD.migrate(c))):{total:all.length,planRate:0,reviewRate:0};
      ms.innerHTML=`<div class="stat-box"><div class="sb-n">${st.total}</div><div class="sb-l">条问事</div></div><div class="stat-box"><div class="sb-n">${st.planRate}%</div><div class="sb-l">留下判断</div></div><div class="stat-box"><div class="sb-n">${st.reviewRate}%</div><div class="sb-l">回来复盘</div></div>`;
    }
  }
  function bindCaseList(){
    // 子页面：复盘统计独立页绑定
    if(state.subPage==='stats'){bindStats();return;}
    const back=$('#backMe');if(back)back.onclick=()=>{state.subPage=null;renderTab();};
    const apply=$('#btnApplyFilter');if(apply)apply.onclick=()=>renderCaseListBody();
    const clear=$('#btnClearFilter');
    if(clear)clear.onclick=()=>{
      const ids=['fShu','fType','fResult','fTag','fFavor'];
      ids.forEach(id=>{const e=$('#'+id);if(e)e.value='全部';});
      const kw=$('#fKeyword');if(kw)kw.value='';
      const dfrom=$('#fDateFrom');if(dfrom)dfrom.value='';
      const dto=$('#fDateTo');if(dto)dto.value='';
      renderCaseListBody();
    };
    const bs=$('#btnStat');if(bs)bs.onclick=()=>openStats();
    const ft=$('#btnFilterToggle');
    if(ft)ft.onclick=()=>{const card=$('#filterCard');if(!card)return;const hidden=card.classList.toggle('hidden');ft.textContent=hidden?'筛选与搜索':'收起筛选';};
    document.querySelectorAll('[data-due]').forEach(e=>e.onclick=()=>{state.viewCaseId=e.dataset.due;openCaseDetail(e.dataset.due);});
  }
  // 「当时问 → 现在回看」时间线：把 问事起课 / AI 解读 / 我的追问 / 复盘 串成一条线
  // 让用户在复盘时能一眼看到「当初问的是什么、当时怎么判的、后来实际怎样」，
  // 而不是三个互不相干的区域。
  function renderCaseTimeline(c){
    const items=[];
    items.push({
      t:'问事',ts:c.createdAt,
      d:(c.desc||c.title||'未填写描述')+'（'+(c.questionType||'其他')+'）'
    });
    // AI 解读与「我的判断」在数据结构里没有独立时间戳：不再用 createdAt+N 小时伪造，
    // 统一挂在「问事」这一时刻并如实标为「时间未记录」。
    if(c.aiReading)items.push({t:'AI 解读',ts:c.createdAt,noTs:true,d:firstLine(c.aiReading)});
    // 关联会话中的追问（若有）：取最近若干条真实用户提问（跳过命盘上下文消息）
    if(c.chatThread){
      const msgs=Store.getChat(c.chatThread)||[];
      const asks=msgs.filter(m=>m&&m.role==='user'&&!m.ctx).slice(-3);
      asks.forEach(m=>{
        const ts=Number(m.ts)||0;
        items.push({t:'我的追问',ts:ts||c.createdAt,noTs:!ts,d:trimStr(m.content,80)});
      });
    }
    if(c.myJudge&&c.myJudge.trim()){
      items.push({t:'我的判断',ts:c.createdAt,noTs:true,d:trimStr(c.myJudge,80)});
    }
    if(c.reviewed&&c.review){
      // 复盘时间取真实字段：review.time（落盘时刻）优先，其次 review.reviewTime（复盘日期）
      const rt=Number(c.review.time)||parseReviewTs(c.review.reviewTime)||0;
      items.push({t:'复盘 · '+(c.review.result||''),ts:rt||c.createdAt,noTs:!rt,
        d:trimStr(c.review.actual||c.review.reflect||'已复盘',90)});
    }else if(c.reviewDue){
      items.push({t:'待复盘',ts:c.reviewDue,d:'到期后回来填写实际结果，检验当初的判断'});
    }
    if(items.length<2)return '';
    items.sort((a,b)=>a.ts-b.ts);
    let h='<div class="card detail-sec"><h4>当时问 → 现在回看</h4><div class="case-timeline">';
    items.forEach(it=>{
      h+='<div class="ct-item '+(it.t.indexOf('待复盘')===0?'ct-todo':'')+'">'
        +'<div class="ct-dot"></div>'
        +'<div class="ct-body">'
        +'<div class="ct-head"><span class="ct-t">'+esc(it.t)+'</span><span class="ct-date">'+(it.noTs?'时间未记录':fmtDate(new Date(it.ts)))+'</span></div>'
        +'<div class="ct-d">'+esc(it.d)+'</div>'
        +'</div></div>';
    });
    h+='</div></div>';
    return h;
  }
  // 取文本第一行（用于时间线摘要）
  function firstLine(s){
    return String(s||'').split('\n').map(x=>x.replace(/^[#*\s>-]+/,'').trim()).filter(Boolean)[0]||'';
  }
  function trimStr(s,n){return String(s||'').length>n?String(s).slice(0,n)+'…':String(s||'');}
  // 复盘日期字符串（YYYY-MM-DD）→ 时间戳；解析失败返回 null
  function parseReviewTs(s){
    const m=String(s||'').match(/(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})/);
    if(!m)return null;
    return new Date(Number(m[1]),Number(m[2])-1,Number(m[3])).getTime();
  }
  function openCaseDetail(id){
    if(id===undefined)id=state.viewCaseId;
    const c=Store.getCase(id);if(!c){toast('案例不存在');return;}
    state.viewCaseId=id;
    // 注册返回动作：从哪个 Tab 进来就回哪里（复盘 Tab 进来不该被甩到「我的」）
    const backTab=state.tab,backSub=state.subPage;
    navEnter(()=>{state.viewCaseId=null;state.tab=backTab;state.subPage=backSub;renderTab();},'caseDetail');
    const container=$('#page-container');
    // 到期未复盘提示条
    const dueNow=!c.reviewed&&c.reviewDue&&Date.now()>c.reviewDue;
    let h=`<div class="phead"><div><div class="ptitle">案例详情</div><div class="psub">${fmtDate(new Date(c.createdAt))}</div></div><button class="btn ghost sm" id="backList">返回</button></div>`;
    if(dueNow){h+=`<div class="due-banner">本案例已到复盘时间，建议尽快复盘</div>`;}
    h+=`<div class="card detail-sec"><h3>${esc(c.title)}</h3>`;
    h+=`<div class="detail-row"><span class="dk">类型</span><span>${esc(c.questionType)}</span></div>`;
    if(c.desc)h+=`<div class="detail-row"><span class="dk">描述</span><span class="dv-r">${esc(c.desc)}</span></div>`;
    h+=`<div class="detail-row"><span class="dk">情绪</span><span>${esc(c.mood)||'—'}</span></div>`;
    h+=`<div class="detail-row"><span class="dk">紧急</span><span>${esc(c.urgent)||'—'}</span></div>`;
    if(c.hasOption){h+=`<div class="detail-row"><span class="dk">选项A</span><span>${esc(c.optA)||'—'}</span></div><div class="detail-row"><span class="dk">选项B</span><span>${esc(c.optB)||'—'}</span></div>`;}
    if(c.persons)h+=`<div class="detail-row"><span class="dk">人物</span><span>${esc(c.persons)}</span></div>`;
    h+=`<div class="detail-row"><span class="dk">术数</span><span>${esc(c.shushu)}</span></div>`;
    h+=`<div class="detail-row"><span class="dk">起课</span><span>${fmtDateTime(new Date(c.qikeTime))}</span></div>`;
    h+=`</div>`;
    // 问题卡：复盘时先看「当时在纠结什么」
    if(c.card){
      const rows=[['choice','在什么之间选择'],['deadline','什么时候要定'],['control','能控制的'],['worry','最担心'],['unchecked','还没核实']].filter(([k])=>c.card[k]);
      if(rows.length){
        h+=`<div class="card detail-sec"><h4>问题卡</h4>`;
        rows.forEach(([k,l])=>{h+=`<div class="detail-row"><span class="dk">${l}</span><span class="dv-r">${esc(c.card[k])}</span></div>`;});
        h+=`</div>`;
      }
    }
    // 盘面
    if(c.board){
      h+=`<div class="card detail-sec"><h4>盘面 · 大六壬（${c.board.geju.join('、')}）</h4>`;
      h+=`<div class="kv-grid"><div class="kv"><span class="k">月将</span><span class="v">${c.board.yueJiang.zhi}</span></div><div class="kv"><span class="k">占时</span><span class="v">${c.board.zhanShi.zhi}</span></div><div class="kv"><span class="k">三传</span><span class="v">${c.board.sanChuan.chu.zhi}→${c.board.sanChuan.zhong.zhi}→${c.board.sanChuan.mo.zhi}</span></div><div class="kv"><span class="k">空亡</span><span class="v">${ZHI[c.board.kongWang[0]]}${ZHI[c.board.kongWang[1]]}</span></div></div>`;
      h+=`</div>`;
    }
    // 术数盘面
    if(c.shushuBoard){
      const sb=c.shushuBoard;
      if(sb.name){
        h+=`<div class="card detail-sec"><h4>盘面 · ${esc(sb.name)}</h4><div class="plain-card"><div class="pc-t">盘面摘要</div><div class="pc-c">${esc(shuBoardSummary(sb))}</div></div></div>`;
      }else{
        Object.keys(sb).forEach(k=>{
          h+=`<div class="card detail-sec"><h4>盘面 · ${esc(sb[k].name)}</h4><div class="plain-card"><div class="pc-t">盘面摘要</div><div class="pc-c">${esc(shuBoardSummary(sb[k]))}</div></div></div>`;
        });
      }
    }
    // 白话
    if(c.plain){
      const p=c.plain;
      h+=`<div class="card detail-sec"><h4>白话解读</h4>`;
      h+=`<div class="plain-card"><div class="pc-t">状态/倾向</div><div class="pc-c">${esc(p.state)}（${esc(p.tendency)}）</div></div>`;
      if(p.risks.length)h+=`<div class="plain-card"><div class="pc-t">风险</div><div class="pc-c">${p.risks.map(x=>esc(x)).join('；')}</div></div>`;
      h+=`</div>`;
    }
    // 我的判断与行动：这一层不来自盘面，复盘时靠它还原「当时怎么想」
    h+=`<div class="card detail-sec"><h4>我的判断与行动</h4>`;
    h+=`<div class="field"><label>我的判断</label><textarea id="myJudge">${esc(c.myJudge)}</textarea></div>`;
    h+=`<div class="field"><label>我打算采取的行动</label><textarea id="myAction">${esc((c.actions&&c.actions[0])||'')}</textarea></div>`;
    h+=`<div class="field"><label>预期会看到什么信号</label><textarea id="mySignals">${esc((c.signals||[]).join('；'))}</textarea></div>`;
    h+=`<div class="field"><label>计划回来复盘的日期</label><input type="date" id="myReviewDate" value="${c.reviewDue?escAttr(fmtDate(new Date(c.reviewDue))):''}"></div>`;
    h+=`<div class="section-note">只存在本机。几周后回来对照，不是给自己打分。</div></div>`;
    // 复盘
    h+=`<div class="card detail-sec"><h4>复盘</h4>`;
    if(c.reviewed){
      const r=c.review||{};
      h+=`<div class="detail-row"><span class="dk">实际结果</span><span class="dv-r">${esc(r.actual)||'—'}</span></div>`;
      h+=`<div class="detail-row"><span class="dk">应验程度</span><span>${esc(r.result)||'—'}</span></div>`;
      if(r.basis)h+=`<div class="detail-row"><span class="dk">依据是否有用</span><span>${esc(r.basis)}</span></div>`;
      if(r.action)h+=`<div class="detail-row"><span class="dk">是否行动</span><span>${esc(r.action)}</span></div>`;
      // 准确度评分（星显示）
      if(r.score!=null&&Number(r.score)>=1&&Number(r.score)<=5){
        h+=`<div class="detail-row"><span class="dk">评分</span><span>${renderStars(Number(r.score))}</span></div>`;
      }
      if(r.reviewTime)h+=`<div class="detail-row"><span class="dk">复盘日期</span><span>${esc(r.reviewTime)}</span></div>`;
      if(r.unhit)h+=`<div class="detail-row"><span class="dk">未应验点</span><span>${esc(r.unhit)}</span></div>`;
      if(r.reflect)h+=`<div class="detail-row"><span class="dk">反思</span><span>${esc(r.reflect)}</span></div>`;
      // 复盘标签 chips
      if(Array.isArray(r.tags)&&r.tags.length){
        h+=`<div class="review-tags">${r.tags.map(t=>`<span class="review-tag on">${esc(t)}</span>`).join('')}</div>`;
      }
      h+=`<button class="btn block mt8" id="btnReviewAgain">重新复盘</button>`;
    }else{
      h+=`<div class="section-note">复盘提醒：${c.reviewDue?fmtDate(new Date(c.reviewDue)):'未设置'}</div>`;
      h+=`<button class="btn primary block mt8" id="btnReview">立即复盘</button>`;
    }
    h+=`</div>`;
    // 「当时问 → 现在回看」时间线：把问事、AI 解读、复盘串成一条线，形成反馈闭环
    h+=renderCaseTimeline(c);
    h+=`<div class="card"><button class="btn block" id="btnShareCase">生成分享卡片</button><button class="btn block mt8" id="btnToggleFavor">${c.favor?'取消收藏':'收藏案例'}</button><button class="btn block mt8" id="btnExportCase">导出本案例</button><button class="btn danger block mt8" id="btnDelCase">删除案例</button></div>`;
    container.innerHTML=h;
    $('#backList').onclick=()=>{navBack();};
    $('#myJudge').oninput=ev=>{c.myJudge=ev.target.value;Store.saveCase(c);};
    const myAction=$('#myAction');
    if(myAction)myAction.oninput=ev=>{const v=ev.target.value.trim();c.actions=v?[v]:[];Store.saveCase(c);};
    const mySignals=$('#mySignals');
    if(mySignals)mySignals.oninput=ev=>{c.signals=XD.splitList(ev.target.value);Store.saveCase(c);};
    const myDate=$('#myReviewDate');
    if(myDate)myDate.onchange=ev=>{
      const t=new Date(ev.target.value+'T00:00:00');
      if(!isNaN(t)){c.reviewDue=t.getTime();Store.saveCase(c);toast('复盘日期已更新','ok');}
    };
    if($('#btnReview'))$('#btnReview').onclick=()=>openReview(id);
    if($('#btnReviewAgain'))$('#btnReviewAgain').onclick=()=>openReview(id);
    $('#btnToggleFavor').onclick=()=>{c.favor=!c.favor;Store.saveCase(c);openCaseDetail(id);toast(c.favor?'已收藏':'已取消收藏');};
    const btnShare=$('#btnShareCase');
    if(btnShare)btnShare.onclick=()=>shareCase(c);
    $('#btnExportCase').onclick=()=>exportCase(c);
    $('#btnDelCase').onclick=()=>{modal('删除案例','确定删除该案例？此操作不可恢复。',(m)=>{Store.deleteCase(id);closeModal();toast('已删除','ok');renderTab();});};
  }
  function openReview(id){
    const c=Store.getCase(id);if(!c)return;
    // 复盘不是查「准不准」，而是看三件事：结果是否发生、依据是否帮上忙、你有没有行动。
    // 保留 应验/部分应验/未应验/无法判断 作为「结果是否发生」的取值，兼容旧档案筛选。
    const results=['应验','部分应验','未应验','无法判断'];
    const basisOpts=['帮上了','部分有用','没帮上','没想起来看'];
    const actOpts=['行动了','部分行动','没有行动','时机还没到'];
    const r0=c.review||{};
    let body=`<div class="field"><label>结果是否发生</label><div class="chips" id="rResChips">${results.map(r=>`<span class="chip ${r0.result===r?'on':''}" data-res="${r}">${r}</span>`).join('')}</div></div>`;
    body+=`<div class="field"><label>当时的依据帮上忙了吗</label><div class="chips" id="rBasisChips">${basisOpts.map(x=>`<span class="chip ${r0.basis===x?'on':''}" data-basis="${x}">${x}</span>`).join('')}</div></div>`;
    body+=`<div class="field"><label>你按当时的判断行动了吗</label><div class="chips" id="rActChips">${actOpts.map(x=>`<span class="chip ${r0.action===x?'on':''}" data-act="${x}">${x}</span>`).join('')}</div></div>`;
    body+=`<div class="field"><label>实际结果</label><textarea id="rActual" placeholder="实际发生了什么，留几句只给你自己">${r0.actual||''}</textarea></div>`;
    body+=`<div class="field"><label>我的反思</label><textarea id="rReflect">${r0.reflect||''}</textarea></div>`;
    let chosen=r0.result||'';
    let chosenBasis=r0.basis||'';
    let chosenAct=r0.action||'';
    modal('复盘 · 不是查准不准',body,(m)=>{
      const actual=$('#rActual').value,reflect=$('#rReflect').value;
      if(!chosen){toast('请选择结果是否发生','err');return;}
      Store.addReview(id,{
        actual,reflect,result:chosen,
        basis:chosenBasis,action:chosenAct,
        reviewTime:fmtDate(new Date())
      });
      closeModal();haptic(14);toast('复盘已保存','ok');openCaseDetail(id);
    },true,'保存复盘');
    setTimeout(()=>{
      const bind=(sel,key)=>{
        document.querySelectorAll(sel+' .chip').forEach(e=>e.onclick=()=>{
          const v=e.dataset[key];
          if(key==='res')chosen=v;else if(key==='basis')chosenBasis=v;else chosenAct=v;
          document.querySelectorAll(sel+' .chip').forEach(x=>x.classList.remove('on'));
          e.classList.add('on');
        });
      };
      bind('#rResChips','res');
      bind('#rBasisChips','basis');
      bind('#rActChips','act');
    },30);
  }
  // 渲染只读星评分（详情/统计页用）
  function renderStars(score){
    const s=Math.max(0,Math.min(5,Math.round(Number(score)||0)));
    let h='<span class="star-rating">';
    for(let i=1;i<=5;i++){h+=`<span class="star ${i<=s?'active':''}">★</span>`;}
    h+='</span>';
    return h;
  }
  // openStats 改为独立页面：设置 subPage='stats'，由 pageStats 渲染
  function openStats(){
    state.subPage='stats';
    renderTab();
    navEnter(()=>{state.subPage='';state.tab='me';state.subPage='case';renderTab();},'stats');
  }
  function pageStats(){
    // 行为统计：只看「有没有用起来」，不看「算得准不准」。
    // 单个用户的主观回忆汇总成命中率，既不构成证据，也会把注意力从判断本身带走。
    const raw=Store.listCases();
    const cases=window.XD?raw.map(c=>XD.migrate(c)):raw;
    const st=window.XD?XD.stats(cases):{total:cases.length,planRate:0,reviewRate:0};
    const due=cases.filter(c=>{
      const s=window.XD?XD.dueState(c):{state:c.reviewed?'done':'wait'};
      return s.state==='due'||s.state==='late';
    });
    let h=`<div class="phead"><div class="ptitle">档案统计</div><button class="btn ghost sm" id="btnStatsBack" type="button">返回</button></div>`;
    h+=`<div class="stats-page">`;
    h+=`<div class="stat-big-cards">`;
    h+=`<div class="stat-big-card"><div class="sbc-n">${st.total}</div><div class="sbc-l">条问事</div></div>`;
    h+=`<div class="stat-big-card"><div class="sbc-n">${st.planRate}%</div><div class="sbc-l">留下判断</div></div>`;
    h+=`<div class="stat-big-card"><div class="sbc-n">${st.reviewRate}%</div><div class="sbc-l">回来复盘</div></div>`;
    h+=`<div class="stat-big-card${due.length?' alert':''}"><div class="sbc-n">${due.length}</div><div class="sbc-l">待你回看</div></div>`;
    h+=`</div>`;
    h+=`<div class="card"><div class="section-note" style="margin:0">这里不做命中率统计。单个案例的主观回忆汇总成百分比，不能证明术数有效；它只帮你看清自己的判断习惯。</div></div>`;
    h+=`<button class="btn block" id="btnStatsExport" type="button">导出全部档案（JSON）</button>`;
    if(due.length){
      h+=`<div class="stat-group"><div class="sg-t">该回头看了</div>`;
      due.slice(0,5).forEach(c=>{
        h+=`<div class="sg-item"><span class="sg-name">${esc(c.title)}</span><span class="sg-stats">${esc(c.questionType||'其他')} · ${fmtDate(new Date(c.createdAt))}</span></div>`;
      });
      h+=`</div>`;
    }
    h+=`<div class="section-note">统计只在本机计算，不上传。</div>`;
    h+=`</div>`;
    return h;
  }
  function bindStats(){
    const back=$('#btnStatsBack');
    if(back)back.onclick=()=>{navBack();};
    const ex=$('#btnStatsExport');
    if(ex)ex.onclick=()=>doExport();
  }

  // ---------- 盘面分享卡片：canvas 绘制 1080×1620 竖版图，含免责角标 ----------
  // 小工具容器内禁文件下载，仅提供「保存到相册」的等价路径说明
  const SHARE_W=1080,SHARE_H=1620,SHARE_PAD=72;
  // 自动换行（按像素宽度切分，兼容中日韩全角字符）
  function shareWrap(ctx,text,maxW){
    const out=[];
    let line='';
    for(const ch of String(text||'')){
      if(ch==='\n'){out.push(line);line='';continue;}
      if(ctx.measureText(line+ch).width>maxW&&line){out.push(line);line=ch;}
      else line+=ch;
    }
    if(line)out.push(line);
    return out;
  }
  function shareRoundRect(ctx,x,y,w,h,r){
    ctx.beginPath();
    ctx.moveTo(x+r,y);
    ctx.arcTo(x+w,y,x+w,y+h,r);
    ctx.arcTo(x+w,y+h,x,y+h,r);
    ctx.arcTo(x,y+h,x,y,r);
    ctx.arcTo(x,y,x+w,y,r);
    ctx.closePath();
  }
  function buildShareCanvas(c){
    const cv=document.createElement('canvas');
    cv.width=SHARE_W;cv.height=SHARE_H;
    const ctx=cv.getContext('2d');
    // 背景：深墨底 + 金色氛围渐变
    const bg=ctx.createLinearGradient(0,0,SHARE_W,SHARE_H);
    bg.addColorStop(0,'#262624');bg.addColorStop(.5,'#1F1E1D');bg.addColorStop(1,'#232120');
    ctx.fillStyle=bg;ctx.fillRect(0,0,SHARE_W,SHARE_H);
    // 罗盘氛围：同心圆 + 刻度
    ctx.save();
    ctx.translate(SHARE_W-60,120);
    ctx.strokeStyle='rgba(217,119,87,.13)';ctx.lineWidth=1;
    [80,150,220,290].forEach(r=>{ctx.beginPath();ctx.arc(0,0,r,0,Math.PI*2);ctx.stroke();});
    for(let i=0;i<24;i++){
      const a=(i/24)*Math.PI*2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a)*80,Math.sin(a)*80);
      ctx.lineTo(Math.cos(a)*220,Math.sin(a)*220);
      ctx.globalAlpha=i%3===0?.5:.22;
      ctx.stroke();
    }
    ctx.restore();
    // 金色发丝线（顶部）
    const topLine=ctx.createLinearGradient(SHARE_PAD,0,SHARE_W-SHARE_PAD,0);
    topLine.addColorStop(0,'rgba(217,119,87,0)');topLine.addColorStop(.5,'rgba(217,119,87,.55)');topLine.addColorStop(1,'rgba(217,119,87,0)');
    ctx.fillStyle=topLine;ctx.fillRect(SHARE_PAD,64,SHARE_W-SHARE_PAD*2,2);

    let y=170;
    // 品牌字标
    ctx.fillStyle='#F5F4EE';
    ctx.font='600 76px "Songti SC","STSong","SimSun",serif';
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    ctx.fillText('玄决',SHARE_PAD,y);
    ctx.font='400 26px -apple-system,"PingFang SC",sans-serif';
    ctx.fillStyle='rgba(240,230,210,.55)';
    ctx.fillText('传统术数视角的个人梳理工具',SHARE_PAD,y+42);
    // 日期
    ctx.textAlign='right';
    ctx.fillStyle='rgba(240,230,210,.4)';
    ctx.font='400 24px -apple-system,"PingFang SC",sans-serif';
    ctx.fillText(fmtDate(new Date(c.createdAt)),SHARE_W-SHARE_PAD,y);
    y+=104;
    // 问题类型 + 标题
    ctx.textAlign='left';
    ctx.fillStyle='#D97757';
    ctx.font='500 26px -apple-system,"PingFang SC",sans-serif';
    ctx.fillText(esc(c.questionType||'其他'),SHARE_PAD,y);
    y+=54;
    ctx.fillStyle='#F5F4EE';
    ctx.font='600 52px -apple-system,"PingFang SC",sans-serif';
    shareWrap(ctx,c.title||'未命名案例',SHARE_W-SHARE_PAD*2).slice(0,2).forEach(l=>{ctx.fillText(l,SHARE_PAD,y);y+=64;});
    y+=10;
    // 描述
    if(c.desc){
      ctx.fillStyle='rgba(240,230,210,.72)';
      ctx.font='400 28px -apple-system,"PingFang SC",sans-serif';
      shareWrap(ctx,c.desc,SHARE_W-SHARE_PAD*2).slice(0,3).forEach(l=>{ctx.fillText(l,SHARE_PAD,y);y+=42;});
      y+=8;
    }
    // 盘面数据卡（大六壬）
    if(c.board){
      const b=c.board;
      const rows=[
        ['月将',b.yueJiang.zhi],
        ['占时',b.zhanShi.zhi],
        ['三传',b.sanChuan.chu.zhi+' → '+b.sanChuan.zhong.zhi+' → '+b.sanChuan.mo.zhi],
        ['格局',(b.geju||[]).join(' · ')]
      ];
      const cardH=96+rows.length*62+28;
      // 卡片底
      ctx.fillStyle='rgba(255,255,255,.045)';
      shareRoundRect(ctx,SHARE_PAD,y,SHARE_W-SHARE_PAD*2,cardH,20);ctx.fill();
      ctx.strokeStyle='rgba(217,119,87,.28)';ctx.lineWidth=1.5;
      shareRoundRect(ctx,SHARE_PAD,y,SHARE_W-SHARE_PAD*2,cardH,20);ctx.stroke();
      let iy=y+56;
      ctx.font='500 26px -apple-system,"PingFang SC",sans-serif';
      rows.forEach(r=>{
        ctx.textAlign='left';
        ctx.fillStyle='rgba(217,119,87,.85)';
        ctx.fillText(r[0],SHARE_PAD+32,iy);
        ctx.textAlign='right';
        ctx.fillStyle='#F5F4EE';
        ctx.font='500 28px -apple-system,"PingFang SC",sans-serif';
        ctx.fillText(String(r[1]),SHARE_W-SHARE_PAD-32,iy);
        ctx.font='500 26px -apple-system,"PingFang SC",sans-serif';
        iy+=62;
      });
      y+=cardH+34;
    }else if(c.shushuBoard){
      const sb=c.shushuBoard;
      const one=sb&&sb.name?sb:(sb&&Object.keys(sb).length?sb[Object.keys(sb)[0]]:null);
      if(one){
        const lines=shareWrap(ctx,shuBoardSummary(one),SHARE_W-SHARE_PAD*2-64).slice(0,5);
        const cardH=76+lines.length*44+28;
        ctx.fillStyle='rgba(255,255,255,.045)';
        shareRoundRect(ctx,SHARE_PAD,y,SHARE_W-SHARE_PAD*2,cardH,20);ctx.fill();
        ctx.strokeStyle='rgba(217,119,87,.28)';
        shareRoundRect(ctx,SHARE_PAD,y,SHARE_W-SHARE_PAD*2,cardH,20);ctx.stroke();
        ctx.textAlign='left';
        ctx.fillStyle='rgba(217,119,87,.85)';
        ctx.font='500 26px -apple-system,"PingFang SC",sans-serif';
        ctx.fillText('盘面 · '+esc(one.name||''),SHARE_PAD+32,y+52);
        ctx.fillStyle='rgba(240,230,210,.75)';
        ctx.font='400 26px -apple-system,"PingFang SC",sans-serif';
        let ly=y+96;
        lines.forEach(l=>{ctx.fillText(l,SHARE_PAD+32,ly);ly+=44;});
        y+=cardH+34;
      }
    }
    // 白话状态
    if(c.plain&&c.plain.state){
      ctx.textAlign='left';
      ctx.fillStyle='rgba(240,230,210,.8)';
      ctx.font='400 30px -apple-system,"PingFang SC",sans-serif';
      shareWrap(ctx,c.plain.state,SHARE_W-SHARE_PAD*2).slice(0,3).forEach(l=>{ctx.fillText(l,SHARE_PAD,y);y+=44;});
      y+=12;
    }
    // 我的判断（可选）
    if(c.myJudge&&c.myJudge.trim()){
      ctx.fillStyle='rgba(217,119,87,.9)';
      ctx.font='500 24px -apple-system,"PingFang SC",sans-serif';
      ctx.fillText('我的判断',SHARE_PAD,y);y+=40;
      ctx.fillStyle='rgba(240,230,210,.72)';
      ctx.font='400 26px -apple-system,"PingFang SC",sans-serif';
      shareWrap(ctx,c.myJudge,SHARE_W-SHARE_PAD*2).slice(0,4).forEach(l=>{ctx.fillText(l,SHARE_PAD,y);y+=38;});
    }
    // 复盘结果徽标（若已复盘）
    if(c.reviewed&&c.review&&c.review.result){
      const label='复盘：'+c.review.result;
      ctx.font='500 26px -apple-system,"PingFang SC",sans-serif';
      const bw=ctx.measureText(label).width+44,bh=54;
      const bx=SHARE_PAD,by=Math.min(y+16,SHARE_H-260);
      ctx.fillStyle='rgba(217,119,87,.16)';
      shareRoundRect(ctx,bx,by,bw,bh,bh/2);ctx.fill();
      ctx.strokeStyle='rgba(217,119,87,.5)';
      shareRoundRect(ctx,bx,by,bw,bh,bh/2);ctx.stroke();
      ctx.fillStyle='#D97757';ctx.textAlign='left';
      ctx.fillText(label,bx+22,by+35);
    }
    // 底部免责角标 + 应用署名
    const botLine=ctx.createLinearGradient(SHARE_PAD,0,SHARE_W-SHARE_PAD,0);
    botLine.addColorStop(0,'rgba(217,119,87,0)');botLine.addColorStop(.5,'rgba(217,119,87,.35)');botLine.addColorStop(1,'rgba(217,119,87,0)');
    ctx.fillStyle=botLine;ctx.fillRect(SHARE_PAD,SHARE_H-186,SHARE_W-SHARE_PAD*2,1);
    ctx.textAlign='left';
    ctx.fillStyle='rgba(240,230,210,.45)';
    ctx.font='400 22px -apple-system,"PingFang SC",sans-serif';
    shareWrap(ctx,'仅供个人文化研究与娱乐参考，不构成医疗、法律、投资、婚姻、职业等重大决策依据。',SHARE_W-SHARE_PAD*2)
      .slice(0,2).forEach((l,i)=>ctx.fillText(l,SHARE_PAD,SHARE_H-142+i*32));
    ctx.textAlign='right';
    ctx.fillStyle='rgba(217,119,87,.6)';
    ctx.font='400 22px -apple-system,"PingFang SC",sans-serif';
    ctx.fillText('玄决 · 不预测，不替你做决定',SHARE_W-SHARE_PAD,SHARE_H-142);
    return cv;
  }
  function shareCase(c){
    if(!c){toast('案例不存在');return;}
    let cv;
    try{cv=buildShareCanvas(c);}catch(e){toast('生成卡片失败：'+(e&&e.message||e));return;}
    const show=()=>{
      const url=cv.toDataURL('image/png');
      // 原生分享（移动端优先）：把 PNG 交给系统分享面板
      const canNative=!!(navigator.share&&navigator.canShare);
      const acts=[
        '<button class="btn primary block" id="shSave" type="button">保存图片</button>',
        canNative?'<button class="btn ghost block mt8" id="shNative" type="button">系统分享…</button>':'',
        '<button class="btn ghost block mt8" id="shCopy" type="button">复制到剪贴板</button>'
      ].join('');
      modal('分享卡片已生成',
        '<div class="share-preview"><img src="'+url+'" alt="分享卡片预览"></div>'
        +'<div class="share-acts">'+acts+'</div>'
        +'<div class="share-note">卡片含免责角标，分享时不携带你的出生信息。</div>',
        null,true,'完成');
      const save=$('#shSave');
      if(save)save.onclick=()=>{
        if(window.XUANJUE_CONTAINER){toast('小工具环境不支持保存文件');return;}
        const a=document.createElement('a');
        a.href=url;a.download='玄决分享卡-'+fmtDate(new Date(c.createdAt))+'.png';
        document.body.appendChild(a);a.click();document.body.removeChild(a);
        toast('图片已保存');
      };
      const nat=$('#shNative');
      if(nat)nat.onclick=async()=>{
        try{
          cv.toBlob(async blob=>{
            try{
              const file=new File([blob],'xuanjue-share.png',{type:'image/png'});
              if(!navigator.canShare({files:[file]})){toast('当前环境不支持分享图片');return;}
              await navigator.share({files:[file],title:'玄决 · 把问题想清楚，把判断留下来'});
            }catch(e2){}
          });
        }catch(e3){toast('当前环境不支持分享图片');}
      };
      const cp=$('#shCopy');
      if(cp)cp.onclick=async()=>{
        try{
          cv.toBlob(async blob=>{
            try{
              await navigator.clipboard.write([new ClipboardItem({'image/png':blob})]);
              toast('已复制到剪贴板','ok');
            }catch(e2){toast('当前环境不支持复制图片');}
          });
        }catch(e3){toast('当前环境不支持复制图片');}
      };
    };
    // toDataURL 同步可用；个别浏览器需先让布局稳定一帧
    if(document.body)requestAnimationFrame(()=>requestAnimationFrame(show));
    else show();
  }
  function exportCase(c){
    // 小工具容器禁文件下载
    if(window.XUANJUE_CONTAINER){toast('小工具环境不支持导出文件');return;}
    const data=JSON.stringify(c,null,2);
    const blob=new Blob([data],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download='xuanjue-case-'+c.id+'.json';document.body.appendChild(a);a.click();document.body.removeChild(a);URL.revokeObjectURL(url);
    toast('案例已导出');
  }

  // ================= 我的 =================
  function pageMe(){
    if(state.subPage==='important')return pageImportant();
    if(state.subPage==='case')return pageCaseList();
    if(state.subPage==='methodology')return pageMethodology();
    const s=Store.getSettings(),p=Store.getProfile();
    const caseCount=Store.listCases().length;
    const importantCount=Store.listImportant().length;
    const lock=Store.getLockState();

    let h=`<div class="phead ios-head"><div><div class="ptitle">我的</div><div class="psub">个人 · 偏好 · 数据</div></div></div>`;

    // ---- 个人资料头卡 ----
    const nick=p.nick||'未设置昵称';
    const birth=p.birth?String(p.birth).split('T').join(' '):'未填写出生信息';
    h+=`<div class="me-profile"><div class="mp-ring">${esc((p.nick||'玄').slice(0,1))}</div><div class="mp-main"><div class="mp-name">${esc(nick)}</div><div class="mp-meta">${p.gender||''}${p.gender&&birth?' · ':''}${esc(birth)}</div></div><button class="btn ghost sm" id="btnProfile">编辑</button></div>`;

    // ---- 数据 ----
    h+=`<div class="gp-head">数据</div>`;
    h+=`<div class="gp-card">`;
    h+=`<div class="gp-row" id="btnCaseList"><span class="gp-ico">◫</span><div class="gp-main"><div class="gp-t">案例库</div><div class="gp-d">全部起课记录与复盘</div></div><span class="gp-val stat" id="statCases" data-count="${caseCount}"><span class="gp-num">${caseCount}</span><span class="gp-unit">条</span></span><span class="gp-chev">›</span></div>`;
    h+=`<div class="gp-row" id="btnImportant"><span class="gp-ico">⌾</span><div class="gp-main"><div class="gp-t">重要日期</div><div class="gp-d">生日、约定、事务节点</div></div><span class="gp-val stat" id="statImportant" data-count="${importantCount}"><span class="gp-num">${importantCount}</span><span class="gp-unit">个</span></span><span class="gp-chev">›</span></div>`;
    h+=`</div>`;

    // ---- 术数偏好 ----
    h+=`<div class="gp-head">术数偏好</div>`;
    h+=`<div class="gp-card">`;
    h+=selectRow('大六壬贵人','dlGuiRen',['昼夜贵人','夜贵人','甲戊庚牛羊']);
    h+=selectRow('涉害取法','dlSheHai',['涉害取深','涉害取孟仲季']);
    h+=selectRow('月将设置','yueJiang',['中气定将','节气定将']);
    h+=switchRow('八字真太阳时','zhenTaiyang',s.zhenTaiyang);
    h+=selectRow('塔罗正逆位','tarotReverse',['随机正逆位','仅正位','仅逆位']);
    h+=`</div>`;

    // ---- AI 顾问 ----
    h+=`<div class="gp-head">玄顾问</div>`;
    h+=`<div class="gp-card">`;
    // 能力状态卡：让用户一眼看清当前处在哪一级（云端 AI / 真实模型 / 本地演示 / 规则化兜底）
    h+=pageAiCapCard();
    h+=`<div class="gp-row" id="btnAiConfig"><span class="gp-ico">✦</span><div class="gp-main"><div class="gp-t">模型配置</div><div class="gp-d">${AI.PROVIDERS[s.aiProvider]?AI.PROVIDERS[s.aiProvider].label:'未配置'} · ${s.aiApiKey?'密钥已设置':'待填写密钥'}</div></div><span class="gp-chev" id="aiCfgChev">›</span></div>`;
    h+=`<div class="ai-config-wrap" id="aiConfigWrap">${pageAIConfigInner(s)}</div>`;
    h+=selectRow('解读语气','aiTone',['专业谨慎','温和陪伴','直接简洁','传统术数','心理探索']);
    h+=selectRow('解读长度','aiLength',['简短','标准','详细']);
    h+=switchRow('显示专业术语','showTerm',s.showTerm);
    h+=switchRow('自动生成行动建议','autoAdvice',s.autoAdvice);
    h+=switchRow('离线模式（禁用云端解读）','offlineMode',s.offlineMode);
    h+=`</div>`;

    // ---- 外观 ----
    h+=`<div class="gp-head">外观</div>`;
    h+=`<div class="gp-card">`;
    h+=selectRow('深色模式','darkMode',[{v:'auto',l:'自动'},{v:'dark',l:'深色'},{v:'light',l:'浅色'}]);
    h+=`</div>`;

    // ---- 提醒 ----
    h+=`<div class="gp-head">提醒</div>`;
    h+=`<div class="gp-card">`;
    h+=switchRow('系统通知','notificationEnabled',s.notificationEnabled && notifySupported());
    h+=`<button class="btn-link-row" id="btnReqNotify" type="button"><span class="gp-ico">◔</span>授权状态：<span id="notifyStatusText">检测中…</span><span class="btn-x-chev">›</span></button>`;
    h+=switchRow('每日时课提醒','remindDaily',s.remindDaily);
    h+=`<div class="field switch-time"><label>提醒时间</label><input type="time" data-set="dailyTime" value="${escAttr(s.dailyTime)}"></div>`;
    h+=switchRow('复盘提醒','remindReview',s.remindReview);
    h+=switchRow('重要日期提醒','remindImportant',s.remindImportant);
    h+=`</div>`;

    // ---- 隐私与安全 ----
    h+=`<div class="gp-head">隐私与安全</div>`;
    h+=`<div class="gp-card">`;
    h+=`<div class="gp-row" id="btnLockSetting"><span class="gp-ico">◇</span><div class="gp-main"><div class="gp-t">应用锁</div><div class="gp-d">后台返回需验证，可加密本地数据</div></div><span class="gp-val ${lock.appLock?'gold':''}">${lock.appLock?'已开启':'未开启'}</span><span class="gp-chev">›</span></div>`;
    h+=`</div>`;

    // ---- 数据管理 ----
    h+=`<div class="gp-head">数据管理</div>`;
    h+=`<div class="gp-card">`;
    const sz=Store.storageSizeEstimate();
    h+=`<div class="gp-row disabled"><span class="gp-ico">▤</span><div class="gp-main"><div class="gp-t">本地存储</div><div class="gp-d">案例 ${sz.caseCount} 条 · 占用 ${sz.sizeText} · 仅存本机</div></div></div>`;
    h+=`<button class="btn-link-row" id="btnExport"><span class="gp-ico">⇪</span>导出备份<span class="btn-x-chev">›</span></button>`;
    h+=`<button class="btn-link-row" id="btnImport"><span class="gp-ico">⇩</span>导入备份<span class="btn-x-chev">›</span></button>`;
    h+=`<button class="btn-link-row danger" id="btnClear"><span class="gp-ico danger">✕</span>清除全部案例<span class="btn-x-chev">›</span></button>`;
    h+=`</div>`;

    // ---- 云同步 ----
    // 卡片内容随 Cloud.status() 变化：未配服务器 / 未登录 / 已登录未解锁 / 就绪
    h+=pageCloudCard();

    // ---- 应用 ----
    h+=`<div class="gp-head">应用</div>`;
    h+=`<div class="gp-card">`;
    h+=`<div class="gp-row disabled"><span class="gp-ico">◌</span><div class="gp-main"><div class="gp-t">网络状态</div></div><span class="gp-val ${state.online?'':'gold'}">${state.online?'在线':'离线'}</span></div>`;
    if(state.installable){
      h+=`<button class="btn-link-row" id="btnInstallPwa"><span class="gp-ico">⌂</span>安装到桌面<span class="btn-x-chev">›</span></button>`;
    }else{
      h+=`<div class="gp-row disabled pad"><div class="gp-main"><div class="gp-d">${window.matchMedia&&window.matchMedia('(display-mode: standalone)').matches?'已作为独立应用运行':'当前浏览器暂不支持安装，或已安装'}</div></div></div>`;
    }
    h+=`<a class="btn-link-row" href="/game/" style="text-decoration:none"><span class="gp-ico">夜</span>夜盘 · 三传试炼<span class="btn-x-chev">›</span></a>`;
    h+=`<button class="btn-link-row" id="btnAbout"><span class="gp-ico">ℹ</span>关于与免责声明<span class="btn-x-chev">›</span></button>`;
    h+=`</div>`;

    // ---- 版本信息 ----
    h+=`<div class="gp-card mt12">`;
    h+=`<div class="gp-row disabled"><div class="gp-main"><div class="gp-t dim">玄决 V1.6.0 · 传统术数视角的个人梳理工具</div></div><span class="gp-val tiny">本地优先 · 离线可用</span></div>`;
    h+=`</div>`;
    return h;
  }
  // ---------- 云同步（纯令牌模型）----------
  // 只显示状态与开关，不缓存令牌：令牌同时是客户端的派密口令，
  // 落地到 DOM/storage 都会把账号控制权交出去，故一律由用户手输。
  // noconfig 已随 cloud.js 的「同源默认地址」消失：地址永远有值，未登录就是唯一初始态。
  // 保留 key 只是为了让历史渲染分支不炸，正常不会命中。
  const CLOUD_STATES={
    noconfig:{ico:'☁',t:'云同步未开启',d:'网络异常时无法连接云端，请检查网络后重试'},
    idle:{ico:'☁',t:'未登录',d:'用同步令牌登录，或用恢复口令找回账号'},
    ready:{ico:'✓',t:'云同步已就绪',d:'数据明文备份到你的服务器，管理员可查看'}
  };
  function cloudSince(){
    const t=window.Cloud&&Cloud.state.lastSyncAt;
    if(!t)return '尚未同步';
    const diff=Date.now()-t;
    if(diff<60000)return '刚刚同步';
    if(diff<3600000)return Math.floor(diff/60000)+' 分钟前';
    if(diff<86400000)return Math.floor(diff/3600000)+' 小时前';
    return Math.floor(diff/86400000)+' 天前';
  }
  function cloudStatus(){
    const C=window.Cloud;
    if(!C)return 'noconfig';
    try{return C.status();}catch(e){return 'noconfig';}
  }
  // 展示用的服务地址：空串（同源）时显示当前站点 origin，避免界面上出现"没地址"的错觉
  function cloudServerLabel(){
    const C=window.Cloud;
    let v='';
    try{v=C?C.getServer():'';}catch(e){}
    if(v)return v;
    try{return location.origin||'(当前站点)';}catch(e){return '(当前站点)';}
  }
  // ---------- 玄顾问能力状态卡（云端 AI / 自带 Key / 本地演示 / 规则兜底） ----------
  // 一张卡讲清「现在这条 AI 链路走哪、还能问几次」。四态按优先级取最高可用者：
  //   cloud : 已登录云同步且服务端配了 Key —— 零配置即可用，服务端限流限次
  //   model : 自己填了 Key，直连模型服务商
  //   demo  : 无 Key 且代理不可用，本地演示回复（有限额）
  //   local : 离线模式或小工具容器，只给规则化解读
  const AI_CAP_STATES={
    cloud:{cls:'cc-proxy',ico:'☁',t:'云端 AI 已就绪',d:'由站长提供的 Key 驱动，你无需填写任何密钥。'},
    model:{cls:'cap-ok',ico:'✓',t:'大模型已就绪',d:'使用你自己配置的 API Key，直连模型服务商。'},
    demo:{cls:'cap-demo',ico:'◐',t:'本地演示模式',d:''},
    local:{cls:'cap-local',ico:'○',t:'本地规则模式',d:'离线或容器限制中，仅使用盘面规则化解读（不联网）。'}
  };
  // 代理能力的本地缓存（避免每次渲染都请求服务端）；_aiProxyCache 由 warmAiProxy 填充
  let _aiProxyCache=null;
  function aiCapMode(){
    if(window.XUANJUE_CONTAINER)return 'local';
    if(Store.getSettings().offlineMode)return 'local';
    if(Store.getSettings().aiApiKey||Store.getSettings().aiProvider==='ollama')return 'model';
    if(_aiProxyCache&&_aiProxyCache.available)return 'cloud';
    if(window.Cloud){
      try{ if(Cloud.isLoggedIn()&&_aiProxyCache===null)return 'cloud'; }catch(e){}
    }
    return 'demo';
  }
  function pageAiCapCard(){
    const md=aiCapMode(),meta=AI_CAP_STATES[md]||AI_CAP_STATES.local;
    let d=meta.d;
    if(md==='demo')d='零配置体验中，剩余 '+AI.demoQuotaRemaining()+' 次本地演示回复。登录云同步即可零配置使用云端 AI。';
    if(md==='cloud'&&_aiProxyCache&&_aiProxyCache.source==='site')d='使用云端提供的模型，无需自己申请 Key。'+(_aiProxyCache.daily_limit?('每天 '+_aiProxyCache.daily_limit+' 次提问上限。'):'');
    let quotaRow='';
    if(md==='cloud'){
      const q=_aiProxyCache&&_aiProxyCache.quota;
      if(q){
        const left=Number(q.remaining),lim=Number(q.daily_limit);
        const low=lim&&left<=Math.max(1,Math.ceil(lim*0.2));
        quotaRow=`<div class="gp-row quota-row"><span class="gp-ico">▦</span><div class="gp-main"><div class="gp-t">今日剩余提问额度</div><div class="gp-d">每天 0 点重置，服务端限流 ${_aiProxyCache.rate_per_minute||'—'} 次/分钟</div></div><span class="gp-val num-val ${low?'warn':''}" id="aiQuotaVal">${left} / ${lim}</span></div>`;
      }else{
        quotaRow=`<div class="gp-row quota-row"><span class="gp-ico">▦</span><div class="gp-main"><div class="gp-t">今日剩余提问额度</div><div class="gp-d">正在向云端查询…</div></div><span class="gp-val dim" id="aiQuotaVal">—</span></div>`;
      }
    }
    return `<div class="ai-cap-card ${meta.cls}" id="aiCapCard"><span class="ai-cap-ico">${meta.ico}</span><div class="ai-cap-main"><div class="ai-cap-t">${meta.t}</div><div class="ai-cap-d">${d}</div></div></div>`+quotaRow;
  }
  // 后台预热代理能力与额度：不阻塞首屏，失败静默（代理不可用只是链路退化，不是错误）
  async function warmAiProxy(){
    if(!window.AI||!AI.proxyConfig)return;
    try{
      const cfg=await AI.proxyConfig();
      _aiProxyCache=cfg&&cfg.available?{available:true,source:cfg.source,daily_limit:cfg.daily_limit,rate_per_minute:cfg.rate_per_minute,quota:null}:{available:false};
      const q=await AI.proxyQuota();
      if(q&&_aiProxyCache)_aiProxyCache.quota=q;
    }catch(e){}
  }
  function pageCloudCard(){
    const st=cloudStatus(),meta=CLOUD_STATES[st]||CLOUD_STATES.noconfig;
    const cls=st==='ready'?'cc-ok':(st==='noconfig'?'cc-off':'cc-lock');
    let h=`<div class="gp-head">云同步</div>`;
    h+=`<div class="gp-card">`;
    h+=`<div class="ai-cap-card ${cls}" id="cloudCapCard"><span class="ai-cap-ico">${meta.ico}</span><div class="ai-cap-main"><div class="ai-cap-t">${meta.t}</div><div class="ai-cap-d">${meta.d}</div></div></div>`;
    if(st==='noconfig'){
      h+=`<button class="btn-link-row" id="btnCloudServer"><span class="gp-ico">⌂</span>设置服务器地址<span class="btn-x-chev">›</span></button>`;
      h+=`<div class="gp-row disabled pad"><div class="gp-main"><div class="gp-d">不收邮箱手机号。数据明文备份到你的服务器，站点管理员可查看内容。</div></div></div>`;
    }else if(st==='idle'){
      h+=`<div class="gp-row"><span class="gp-ico">⌂</span><div class="gp-main"><div class="gp-t">服务地址</div><div class="gp-d mono">${esc(cloudServerLabel())}</div></div><span class="gp-val">已自动连接</span></div>`;
      h+=`<button class="btn-link-row" id="btnCloudReg"><span class="gp-ico">✦</span>创建同步令牌（免费）<span class="btn-x-chev">›</span></button>`;
      h+=`<button class="btn-link-row" id="btnCloudUnlock"><span class="gp-ico">⌾</span>使用已有令牌登录<span class="btn-x-chev">›</span></button>`;
      h+=`<button class="btn-link-row" id="btnCloudRecover"><span class="gp-ico">↺</span>令牌丢失，用恢复口令找回<span class="btn-x-chev">›</span></button>`;
      h+=`<button class="btn-link-row" id="btnCloudServer"><span class="gp-ico">⌂</span>更换服务器地址<span class="btn-x-chev">›</span></button>`;
    }else{
      const sr=cloudSince();
      h+=`<div class="gp-row"><span class="gp-ico">◷</span><div class="gp-main"><div class="gp-t">上次同步</div><div class="gp-d">设备 ${esc((Cloud.state.deviceName||'').slice(0,18))} · 账号前缀 ${esc(Cloud.state.prefix||'')}</div></div><span class="gp-val ${Cloud.state.status==='busy'?'gold':''}">${Cloud.state.status==='busy'?'同步中…':esc(sr)}</span></div>`;
      h+=`<button class="btn-link-row" id="btnCloudSync"><span class="gp-ico">⇅</span>立即同步<span class="btn-x-chev">›</span></button>`;
      // 同步失败必须可见：给出可读原因 + 一键重试（lastSyncAt 不会更新，避免"看着像同步过了"）
      if(Cloud.state.lastError){
        h+=`<div class="gp-row pad"><span class="gp-ico danger">!</span><div class="gp-main"><div class="gp-t">同步未完成</div><div class="gp-d">${esc(Cloud.state.lastError)}</div></div></div>`;
        h+=`<button class="btn-link-row" id="btnCloudRetry"><span class="gp-ico">↻</span>重试同步<span class="btn-x-chev">›</span></button>`;
      }
      h+=`<button class="btn-link-row" id="btnCloudResetRecovery"><span class="gp-ico">⚿</span>修改恢复口令<span class="btn-x-chev">›</span></button>`;
      h+=`<button class="btn-link-row" id="btnCloudLogout"><span class="gp-ico danger">⏻</span>退出云同步<span class="btn-x-chev">›</span></button>`;
      if(Cloud.state.recoverNote)h+=`<div class="gp-row disabled pad"><div class="gp-main"><div class="gp-d">${esc(Cloud.state.recoverNote)}</div></div></div>`;
    }
    h+=`</div>`;
    return h;
  }
  function cloudGuard(){
    // 环境不具备时直接说明原因，不进流程（本地功能照常可用）
    if(!window.Cloud){toast('云同步组件未加载','err');return false;}
    const C=window.Cloud;
    if(!C.fetchOk()){toast('当前环境不支持联网，无法使用云同步','err');return false;}
    return true;
  }
  async function cloudThen(fn,okMsg){
    try{await fn();}catch(e){
      // 同步类失败优先用 cloud.js 记下的可读原因，并立刻重绘让「同步未完成」那一行可见
      let msg=(e&&e.message)||'操作失败';
      try{if(window.Cloud&&Cloud.state.lastError)msg=Cloud.state.lastError;}catch(_e){}
      toast(msg,'err');
      if(state.tab==='me'&&!state.subPage)renderTab();
      return;
    }
    // 登录/注册/解锁会改变云端 AI 代理的可用性，重新探测一次
    warmAiProxy();
    if(okMsg)toast(okMsg,'ok');
    closeModal();
    if(state.tab==='me'&&!state.subPage)renderTab();
  }
  function openCloudServer(){
    if(!cloudGuard())return;
    const cur=Cloud.getServer()||'';
    modal('服务器地址',
      `<p class="guide-key-lead">云同步默认连接<b>当前站点</b>，通常无需修改。只有当你使用自建后端时，才需要在这里填写它的地址。地址只存在本机，<b>不会</b>随数据上传。</p>
       <div class="field"><label>服务器地址</label><input type="text" id="cloudSrvUrl" value="${escAttr(cur)}" placeholder="留空 = 使用当前站点"></div>
       <div class="gp-d" style="line-height:1.7">留空表示使用当前站点地址（<span class="mono">${esc(cloudServerLabel())}</span>）。填入其他地址需以 <code>https://</code> 开头且不带结尾斜杠。数据明文备份到该服务器，其管理员可查看内容。</div>`,
      m=>{
        const v=$('#cloudSrvUrl').value.trim();
        try{
          Cloud.setServer(v);
          cloudThen(()=>Cloud.init(),'服务器地址已保存');
        }catch(e){toast(e.message||'地址无效','err');}
      },true,'保存');
  }
  function openCloudRegister(){
    if(!cloudGuard())return;
    const token=Cloud.genToken(),recovery=Cloud.genRecovery();
    modal('创建同步令牌',
      `<p class="guide-key-lead">无需邮箱手机号，<b>完全免费</b>。令牌就是你的账号口令，服务端只存它的哈希，拿不到明文。</p>
       <div class="cloud-secret">
         <div class="cs-t">同步令牌</div>
         <div class="cs-v mono" id="cloudNewToken">${esc(token)}</div>
         <button class="btn ghost mini" id="btnCopyToken" type="button">复制</button>
       </div>
       <div class="cloud-secret">
         <div class="cs-t">恢复口令</div>
         <div class="cs-v mono" id="cloudNewRecovery">${esc(recovery)}</div>
         <button class="btn ghost mini" id="btnCopyRec" type="button">复制</button>
       </div>
       <div class="cloud-warn">请立刻抄下这两串并妥善保存。<b>令牌与恢复口令都丢失 = 账号无法找回</b>（数据虽在服务器，但无法证明是你的）。</div>
       <div class="field" style="margin-top:10px"><label>找回时需要提供令牌前 6 位</label><input type="text" id="cloudNewPrefix" value="${escAttr(Cloud.prefixOf(token))}" readonly></div>`,
      m=>cloudThen(()=>Cloud.register(token,recovery),'云同步已开启'),
      true,'我已保存，开启同步');
    const ct=$('#btnCopyToken');if(ct)ct.onclick=()=>copyText(token);
    const cr=$('#btnCopyRec');if(cr)cr.onclick=()=>copyText(recovery);
  }
  function openCloudUnlock(){
    if(!cloudGuard())return;
    modal('令牌登录',
      `<p class="guide-key-lead">输入你保存的同步令牌即可登录。服务端只存令牌哈希，<b>不会</b>泄露令牌本身。</p>
       <div class="field"><label>同步令牌</label><input type="text" id="cloudToken" placeholder="16-64 位字母、数字或 . _ -" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
       <div class="gp-d">令牌长度 16-64 位。换设备登录时直接用它；本机会话有效期内无需重复输入。</div>`,
      m=>cloudThen(()=>Cloud.unlock($('#cloudToken').value),'已登录云同步'),
      true,'登录');
  }
  function openCloudRecover(){
    if(!cloudGuard())return;
    modal('找回账号',
      `<p class="guide-key-lead">用令牌前 6 位 + 恢复口令换发新令牌，云端数据随登录自动恢复。</p>
       <div class="field"><label>令牌前 6 位</label><input type="text" id="cloudPrefix" maxlength="6" placeholder="例如 xj7k2p" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
       <div class="field" style="margin-top:10px"><label>恢复口令</label><input type="text" id="cloudRecovery" placeholder="注册时生成的恢复口令" autocomplete="off" spellcheck="false"></div>
       <div class="gp-d">找回成功后服务端会<b>换发新令牌</b>，旧令牌立即失效，请务必抄下新令牌。</div>`,
      m=>{
        const prefix=$('#cloudPrefix').value,rec=$('#cloudRecovery').value;
        Cloud.recover(prefix,rec).then(r=>{
          warmAiProxy();
          closeModal();
          if(state.tab==='me'&&!state.subPage)renderTab();
          // 令牌轮换：必须把新令牌交到用户手上，否则其他设备再也登录不上
          const tk=(r&&typeof r.token==='string')?r.token.trim():(typeof Cloud.getToken==='function'?Cloud.getToken():'');
          if(tk)showNewTokenModal(tk,'已找回账号','旧令牌已失效：其他设备需用<b>新令牌</b>重新登录。恢复口令保持不变。');
          else toast('已找回账号','ok');
        }).catch(e=>toast((e&&e.message)||'操作失败','err'));
      },
      true,'找回');
  }
  // 展示换发后的新同步令牌（可复制），并提示旧令牌已失效
  function showNewTokenModal(token,title,note){
    modal(title||'新同步令牌',
      `<p class="guide-key-lead">${note||''}</p>
       <div class="cloud-secret">
         <div class="cs-t">新同步令牌</div>
         <div class="cs-v mono" id="cloudNewToken">${esc(token)}</div>
         <button class="btn ghost mini" id="btnCopyToken" type="button">复制</button>
       </div>
       <div class="cloud-warn">请立刻抄下并妥善保存。<b>令牌丢失 = 账号无法找回</b>（数据虽在服务器，但无法证明是你的）。</div>`,
      null,true,'我已保存');
    const ct=$('#btnCopyToken');if(ct)ct.onclick=()=>copyText(token);
  }
  // 修改恢复口令：需已登录 + 当前同步令牌二次确认
  function openCloudResetRecovery(){
    if(!cloudGuard())return;
    modal('修改恢复口令',
      `<p class="guide-key-lead">用当前<b>同步令牌</b>做二次确认，设置新的恢复口令。</p>
       <div class="field"><label>当前同步令牌</label><input type="text" id="cloudCurToken" placeholder="16-64 位字母、数字或 . _ -" autocomplete="off" autocapitalize="off" spellcheck="false"></div>
       <div class="field" style="margin-top:10px"><label>新恢复口令（至少 8 位）</label><input type="text" id="cloudNewRec" placeholder="例如 xj-2024-may" autocomplete="off" spellcheck="false"></div>
       <div class="field" style="margin-top:10px"><label>再输一遍</label><input type="text" id="cloudNewRec2" placeholder="与上面一致" autocomplete="off" spellcheck="false"></div>
       <div class="gp-d">恢复口令是找回账号的唯一凭据，修改后请妥善保存。</div>`,
      m=>{
        const tk=$('#cloudCurToken').value.trim(),r1=$('#cloudNewRec').value.trim(),r2=$('#cloudNewRec2').value.trim();
        if(r1.length<8){toast('新恢复口令至少 8 位','err');return;}
        if(r1!==r2){toast('两次输入的恢复口令不一致','err');return;}
        Cloud.resetRecovery(tk,r1).then(()=>{
          closeModal();toast('恢复口令已更新','ok');
          if(state.tab==='me'&&!state.subPage)renderTab();
        }).catch(e=>{
          const code=e&&e.body&&e.body.error;
          if(code==='bad_token')toast('同步令牌不正确，修改失败','err');
          else if(code==='too_many_attempts'||code==='account_locked')toast('尝试次数过多，账号已临时锁定，请稍后再试','err');
          else toast('修改失败：'+((e&&e.message)||'网络异常'),'err');
        });
      },
      true,'保存');
  }
  function openCloudLogout(){
    if(!window.Cloud)return;
    modal('退出云同步',
      `<p class="guide-key-lead">仅退出本机账号会话，<b>不会</b>删除云端备份，也不影响本地数据。</p>
       <div class="gp-d">之后可用原令牌重新登录并继续同步。</div>`,
      m=>cloudThen(async()=>{await Cloud.logout();stopCloudLoop();},'已退出云同步'),
      true,'退出');
  }
  function bindCloud(){
    const b1=$('#btnCloudServer');if(b1)b1.onclick=openCloudServer;
    const b2=$('#btnCloudReg');if(b2)b2.onclick=openCloudRegister;
    const b3=$('#btnCloudUnlock');if(b3)b3.onclick=openCloudUnlock;
    const b4=$('#btnCloudRecover');if(b4)b4.onclick=openCloudRecover;
    const b5=$('#btnCloudSync');if(b5)b5.onclick=()=>{
      if(!cloudGuard())return;
      const btn=$('#btnCloudSync');if(btn)btn.style.opacity='.5';
      cloudThen(async()=>{await Cloud.syncAll();},'已同步').finally(()=>{if(btn)btn.style.opacity='';});
    };
    const b6=$('#btnCloudLogout');if(b6)b6.onclick=openCloudLogout;
    const b7=$('#btnCloudRetry');if(b7)b7.onclick=()=>{
      if(!cloudGuard())return;
      const btn=$('#btnCloudRetry');if(btn)btn.style.opacity='.5';
      cloudThen(async()=>{await Cloud.syncAll();},'已同步').finally(()=>{if(btn)btn.style.opacity='';});
    };
    const b8=$('#btnCloudResetRecovery');if(b8)b8.onclick=openCloudResetRecovery;
  }

  // 「我们如何看待命理」方法论说明页：把产品的立场、边界与推理方式讲清楚，建立信任
  function pageMethodology(){
    let h=`<div class="phead"><div class="ptitle">我们如何看待命理</div><div class="psub">立场、边界与推理方式</div></div><button class="btn ghost sm" id="backMethod">返回</button>`;
    h+=`<div class="card detail-sec"><h4>一句话立场</h4><div class="mth-lead">玄决把术数当作<b>整理思路的工具</b>，而不是预测命运的设备。它帮你把模糊的处境问得更清楚，把已经知道但没想透的信息重新排一遍，最后把判断权和责任留给你自己。</div></div>`;

    h+=`<div class="card detail-sec"><h4>我们做什么，不做什么</h4>`;
    h+=`<div class="mth-block"><div class="mth-block-t">做</div><ul class="mth-list">`
      +`<li>按公开规则排盘：大六壬九法三传、八字大运流年、六爻纳甲六亲等，计算过程可查可复现</li>`
      +`<li>白话转译盘面，指出需要你补充的事实与值得留意的风险</li>`
      +`<li>把「当时的判断」和「后来的结果」放在一起，让你自己检验它到底有没有用</li>`
      +`<li>数据默认只存本机，可一键导出与清除；开启云同步后明文备份到你自己的服务器</li></ul></div>`;
    h+=`<div class="mth-block"><div class="mth-block-t">不做</div><ul class="mth-list">`
      +`<li>不做必然性预言，不说「一定会怎样」</li>`
      +`<li>不做恐吓式结论，不用灾祸话术施压</li>`
      +`<li>不做改命、消灾、化解类收费引导</li>`
      +`<li>不替你做重大决定（医疗、法律、投资、婚姻、职业）</li>`
      +`<li>不经你主动开启云同步，不上传你的出生信息与案例内容</li></ul></div>`;
    h+=`</div>`;

    h+=`<div class="card detail-sec"><h4>一次解读是怎么来的</h4>`;
    h+=`<div class="mth-block-d">盘面 → 规则化取象 → 白话转译 → 行动建议。前两步是确定性计算，同样输入必然得到同样结果；第三步是语言重组，不引入新信息；第四步只提供可执行的小动作，不做替你决定的结论。</div>`;
    h+=`<div class="mth-quote">如果一段解读你读不出可验证的事实、也看不出下一步该做什么，那它对你就是无效信息——无论它说得多笃定。</div>`;
    h+=`</div>`;

    h+=`<div class="card detail-sec"><h4>为什么有「复盘」</h4>`;
    h+=`<div class="mth-block-d">玄决设计的核心不是更准，而是让你能判断它准不准。每次问事保存后到期待你回来填写实际结果，案例库里会汇总应验比例与你的评分。统计出来的准确度属于你自己的经验数据，比任何宣传口径都可靠。</div>`;
    h+=`<div class="mth-block-d mt8">若长期统计显示它在某类问题上稳定失灵，那就把这类问题交给更合适的工具——这也是我们希望你用出的结论。</div>`;
    h+=`</div>`;

    h+=`<div class="card detail-sec"><h4>关于 AI 解读</h4>`;
    h+=`<div class="mth-block-d">有两种方式使用大模型。<b>云端 AI</b>：登录云同步账号后无需填写任何密钥，请求由你的浏览器发往你信任的服务端、再由它转发给模型服务商；服务端按问题难度自动选择厂商与模型，并有每日提问次数与每分钟频率限制。<b>自带 Key</b>：在「模型配置」中填入自己的 API Key，此时请求由你的浏览器直发模型服务商，Key 只明文存在本机。</div>`;
    h+=`<div class="mth-block-d mt8">未配置且未登录时，应用退化为本地规则化解读，不联网也能完整走完排盘与转译流程。</div>`;
    h+=`</div>`;

    h+=`<div class="card detail-sec"><h4>边界</h4>`;
    h+=`<div class="mth-block-d">${esc(AI.DISCLAIMER)}</div>`;
    h+=`<div class="mth-block-d mt8">它是思考的辅助轮，不是方向盘。方向始终在你手里。</div>`;
    h+=`</div>`;
    return h;
  }
  // 方法论说明页返回：回到「我的」主界面
  function bindMethodology(){
    const back=$('#backMethod');
    if(back)back.onclick=()=>{state.subPage='';renderTab();navBack();};
  }
  // 重要日期管理子页
  function pageImportant(){
    const list=Store.listImportant();
    let h=`<div class="phead"><div class="ptitle">重要日期</div><div class="psub">生日、约定日、事务节点</div></div>`;
    h+=`<div class="card"><button class="btn primary block" id="btnAddImportant">添加重要日期</button></div>`;
    if(list.length){
      h+=`<div class="card">`;
      list.forEach(it=>{
        const d=daysUntil(it.date,it);
        const dayText=d===0?'今天':(d===1?'明天':(d===-1?'昨天':(d!==null?(d>0?d+'天后':'已过期 '+(-d)+' 天'):'日期无效')));
        const lunarTag=it.lunar?(it.leap?'<span class="tag-mini">农历闰月</span>':'<span class="tag-mini">农历</span>'):'';
        const repeatTag=it.repeat==='year'?'<span class="tag-mini">每年</span>':'';
        h+=`<div class="important-manage-item" data-id="${escAttr(it.id)}"><div><div class="ii-t">${esc(it.name)}${lunarTag}${repeatTag}</div><div class="ii-m">${esc(it.date)}${it.note?' · '+esc(it.note):''}</div></div><div class="ii-r ${d===0?'urgent':''}">${dayText}<button class="btn danger mini" data-del="${escAttr(it.id)}">删除</button></div></div>`;
      });
      h+=`</div>`;
    }else{
      h+=`<div class="card"><div class="empty">暂无重要日期，点击上方按钮添加</div></div>`;
    }
    h+=`<div class="card"><div class="section-note">临近的重要日期（未来 7 天与昨天）会自动显示在首页；如需系统通知，请在「我的 → 提醒」开启「重要日期提醒」。</div></div>`;
    return h;
  }
  function bindImportant(){
    $('#btnAddImportant').onclick=()=>openImportantEdit();
    document.querySelectorAll('[data-del]').forEach(b=>b.onclick=ev=>{
      ev.stopPropagation();
      const id=b.dataset.del;
      Store.deleteImportant(id);
      renderTab();
      toast('已删除','ok');
    });
    document.querySelectorAll('[data-id]').forEach(e=>e.onclick=()=>{
      const it=Store.getImportant(e.dataset.id);
      if(it)openImportantEdit(it);
    });
  }
  function openImportantEdit(item){
    item=item||{};
    const dateInputType=item.lunar?'text':'date';
    const datePlaceholder=item.lunar?'如 1990-05-20（农历）':'';
    const body=`<div class="field"><label>名称</label><input type="text" id="iName" value="${escAttr(item.name||'')}" placeholder="如：母亲生日"></div><div class="field"><label>日期</label><input type="${dateInputType}" id="iDate" value="${escAttr(item.date||'')}" placeholder="${datePlaceholder}"></div><div class="field"><label>备注（可选）</label><input type="text" id="iNote" value="${escAttr(item.note||'')}" placeholder="如：准备礼物"></div><div class="check-line"><input type="checkbox" id="iLunar" ${item.lunar?'checked':''}><label for="iLunar">这是农历日期</label></div><div class="check-line"><input type="checkbox" id="iLeap" ${item.leap?'checked':''}><label for="iLeap">这是闰月（仅农历）</label></div><div class="check-line"><input type="checkbox" id="iRepeat" ${item.repeat==='year'?'checked':''}><label for="iRepeat">每年重复</label></div>`;
    modal(item.id?'编辑重要日期':'添加重要日期',body,m=>{
      const name=$('#iName').value.trim(),date=$('#iDate').value,note=$('#iNote').value.trim();
      const lunar=$('#iLunar').checked,leap=lunar&&$('#iLeap').checked,repeat=$('#iRepeat').checked?'year':'';
      if(!name){toast('请输入名称','err');return;}
      if(!date){toast('请选择日期','err');return;}
      // 农历日期格式校验：YYYY-MM-DD
      if(lunar && !/^\d{4}-\d{2}-\d{2}$/.test(date)){toast('农历日期请按 1990-05-20 格式填写');return;}
      // 越界阻断：农历日期必须真实存在（该年无此闰月 / 该月无此日），否则不让保存
      if(lunar){
        const p=date.split('-').map(x=>parseInt(x,10));
        const chk=lunarToSolar(p[0],p[1],p[2],leap)||lunarToSolar(p[0]+1,p[1],p[2],leap);
        if(!chk){toast(leap?'该年份没有这个闰月，请核对后再保存':'农历日期不存在（该月可能只有 29 天），请核对后再保存','err');return;}
      }
      Store.saveImportant({id:item.id,name,date,note,lunar,leap,repeat});
      closeModal();toast('已保存','ok');renderTab();
    },true,'保存');
  }

  function selectRow(label,key,opts){
    // opts 支持两种形式：纯字符串（值=文案），或 {v:存储值,l:显示文案}
    const s=Store.getSettings();const cur=s[key];
    return `<div class="switch"><span>${label}</span><select data-set="${key}">${opts.map(o=>{
      const v=typeof o==='object'?o.v:o;
      const l=typeof o==='object'?o.l:o;
      return `<option value="${escAttr(v)}" ${String(v)===String(cur)?'selected':''}>${l}</option>`;
    }).join('')}</select></div>`;
  }
  function switchRow(label,key,val){
    return `<div class="switch"><span>${label}</span><input type="checkbox" data-set="${key}" ${val?'checked':''}></div>`;
  }
  // AI 模型配置（折叠卡内部内容，随「AI 顾问 → 模型配置」行展开/收起）
  function escAttr(v){return String(v==null?'':v).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
  function pageAIConfigInner(s){
    const P=AI.PROVIDERS;
    const provOpts=Object.keys(P).map(k=>`<option value="${k}" ${s.aiProvider===k?'selected':''}>${P[k].label}</option>`).join('');
    const protoOpts=['openai','anthropic'].map(p=>`<option value="${p}" ${s.aiProtocol===p?'selected':''}>${p==='openai'?'OpenAI 兼容（推荐）':'Anthropic 协议'}</option>`).join('');
    const curModels=P[s.aiProvider]&&P[s.aiProvider].models&&P[s.aiProvider].models.length
      ?P[s.aiProvider].models:['(请直接输入模型名)'];
    // 密钥不直接落 DOM（防截图/审查泄露）；只显示掩码提示
    const keyMasked=s.aiApiKey?(s.aiApiKey.length>=9?(s.aiApiKey.slice(0,4)+'****'+s.aiApiKey.slice(-4)):'已设置'):'';
    let h=`<div class="ai-config-inner" id="aiConfigCard">`;
    h+=`<div class="ai-quickstart">`
      +`<div class="ai-qs-t">只需 3 步，约 30 秒</div>`
      +`<ol class="ai-qs-l">`
      +  `<li>选好下方<b>提供商</b>（地址与模型名会自动填好）</li>`
      +  `<li>到该平台后台<b>复制 API Key</b>，粘贴到「API Key」输入框（自动保存）</li>`
      +  `<li>点<b>测试连接</b>，出现 ✓ 即可关闭本页去使用</li>`
      +`</ol>`
      +`<div class="ai-qs-hint">用户自带 Key，本站不内置任何密钥；Key 仅明文存于本机 localStorage。</div>`
      +`</div>`;
    h+=`<div class="field"><label>提供商</label><select id="aiProvider" data-set="aiProvider">${provOpts}</select></div>`;
    h+=`<div class="field"><label>API Key ${keyMasked?'<span class="num-val">当前：'+keyMasked+'</span>':''}</label><div class="key-row"><input type="password" id="aiApiKey" data-set="aiApiKey" value="" placeholder="${keyMasked?'已设置（重新输入可覆盖）':'输入密钥'}"><button class="btn ghost mini" id="btnToggleKey" type="button">显示</button></div></div>`;
    h+=`<div class="ai-adv-toggle" id="aiAdvToggle"><span class="ai-adv-arrow" id="aiAdvArrow">›</span>高级设置（接口地址 / 模型名 / 参数）</div>`;
    h+=`<div class="ai-adv-wrap" id="aiAdvWrap">`;
    h+=`<div class="field"><label>API 协议</label><select id="aiProtocol" data-set="aiProtocol">${protoOpts}</select></div>`;
    h+=`<div class="field"><label>接口地址 BaseUrl</label><input type="text" id="aiBaseUrl" data-set="aiBaseUrl" value="${escAttr(s.aiBaseUrl)}" placeholder="如 https://api.deepseek.com/v1"></div>`;
    h+=`<div class="field"><label>模型名</label><input type="text" id="aiModel" data-set="aiModel" value="${escAttr(s.aiModel)}" list="aiModelList" placeholder="如 deepseek-chat"><datalist id="aiModelList">${curModels.map(m=>`<option value="${escAttr(m)}">`).join('')}</datalist></div>`;
    h+=`<div class="field"><label>温度 Temperature（0-2，越高越随机）</label><input type="range" min="0" max="2" step="0.1" id="aiTemp" data-set="aiTemperature" value="${s.aiTemperature}"><span id="aiTempVal" class="num-val">${s.aiTemperature}</span></div>`;
    h+=`<div class="field"><label>最大输出长度 max_tokens</label><input type="number" min="100" max="8192" step="100" id="aiMaxTokens" data-set="aiMaxTokens" value="${s.aiMaxTokens}"></div>`;
    h+=`<div class="field"><label>请求超时（秒）</label><input type="number" min="5" max="300" step="5" id="aiTimeout" data-set="aiTimeout" value="${s.aiTimeout}"></div>`;
    h+=`</div>`;
    h+=switchRow('流式输出（打字机效果）','aiStream',s.aiStream);
    h+=switchRow('备份导出含 API Key（默认不导出）','aiExportKey',s.aiExportKey);
    h+=`<div class="ai-btns"><button class="btn primary block" id="btnTestAI" type="button">测试连接</button></div>`;
    h+=`<div id="aiTestResult" class="ai-test-result"></div>`;
    h+=`<div class="section-note">⚠ 密钥明文存于本机 localStorage，请勿在共享设备上保存。直接调用 Anthropic 官方接口可能因 CORS 失败，建议通过支持 Anthropic 协议的中转站。</div>`;
    h+=`</div>`;
    return h;
  }
  // 把 AI 配置表单当前输入框的值同步到 Store
  // 解决"输入了 BaseUrl/Key 但未失焦，测试连接或调用 AI 时读到旧值"的体验问题
  function flushAIFormToStore(){
    const fields=['aiProvider','aiProtocol','aiBaseUrl','aiApiKey','aiModel','aiMaxTokens','aiTimeout'];
    const patch={};
    fields.forEach(k=>{
      const el=$('#'+k);
      if(!el)return;
      let v=el.type==='checkbox'?el.checked:el.value;
      if(['aiMaxTokens','aiTimeout'].includes(k))v=Number(v);
      // apiKey 留空时不覆盖原值
      if(k==='aiApiKey'&&!v)return;
      patch[k]=v;
    });
    if(Object.keys(patch).length)Store.setSettings(patch);
  }
  function bindAIConfig(){
    // 高级设置折叠：默认收起，只暴露「提供商 + Key」两项，降低首次配置门槛
    const advToggle=$('#aiAdvToggle');
    const advWrap=$('#aiAdvWrap');
    if(advToggle&&advWrap){
      advToggle.onclick=()=>{
        const open=!advWrap.classList.contains('open');
        advWrap.classList.toggle('open',open);
        advToggle.classList.toggle('open',open);
      };
    }
    const prov=$('#aiProvider');
    const baseUrlInp=$('#aiBaseUrl');
    const modelInp=$('#aiModel');
    const protoInp=$('#aiProtocol');
    const modelList=$('#aiModelList');
    if(prov){
      prov.onchange=ev=>{
        const k=ev.target.value;
        const curS=Store.getSettings();
        const patch=AI.applyProvider(k,curS);
        Store.setSettings(patch);
        toast('已切换：'+(AI.PROVIDERS[k]?AI.PROVIDERS[k].label:'自定义'),'ok');
        // 不整个 renderTab，只更新当前页相关输入框，避免失焦/闪烁
        if(baseUrlInp)baseUrlInp.value=patch.aiBaseUrl;
        if(modelInp)modelInp.value=patch.aiModel;
        if(protoInp)protoInp.value=patch.aiProtocol;
        // 更新模型候选列表
        const models=AI.PROVIDERS[k]&&AI.PROVIDERS[k].models?AI.PROVIDERS[k].models:['(请直接输入模型名)'];
        if(modelList)modelList.innerHTML=models.map(m=>'<option value="'+escAttr(m)+'">').join('');
      };
    }
    const temp=$('#aiTemp');
    if(temp){
      temp.oninput=ev=>{
        $('#aiTempVal').textContent=ev.target.value;
      };
      temp.onchange=ev=>{
        Store.setSettings({aiTemperature:Number(ev.target.value)});
        toast('已保存','ok');
      };
    }
    const toggle=$('#btnToggleKey');
    if(toggle)toggle.onclick=()=>{
      const inp=$('#aiApiKey');
      if(inp.type==='password'){inp.type='text';toggle.textContent='隐藏';}
      else{inp.type='password';toggle.textContent='显示';}
    };
    // API Key 防抖自动保存：输入后 400ms 自动写入 Store，无需失焦
    const keyInp=$('#aiApiKey');
    if(keyInp){
      let keyTimer=null;
      keyInp.addEventListener('input',()=>{
        clearTimeout(keyTimer);
        keyTimer=setTimeout(()=>{
          const v=keyInp.value.trim();
          if(v){Store.setSettings({aiApiKey:v});}
        },400);
      });
    }
    const testBtn=$('#btnTestAI');
    if(testBtn)testBtn.onclick=async()=>{
      const r=$('#aiTestResult');
      r.innerHTML='<span class="pending">测试中…（发送极简请求验证配置）</span>';
      testBtn.disabled=true;
      testBtn.textContent='测试中…';
      // 关键：先把当前输入框的值同步到 Store，避免"输入了但未失焦"导致测试旧值
      flushAIFormToStore();
      const ret=await AI.testConnection();
      testBtn.disabled=false;
      testBtn.textContent='测试连接';
      const elapsedTxt=ret.elapsed!=null?'<span class="elapsed">'+ret.elapsed+'ms</span>':'';
      if(ret.ok){
        r.innerHTML='<span class="ok">✓ '+ret.msg+'</span>'+elapsedTxt;
      }else{
        let html='<span class="fail">✗ '+ret.msg+'</span>'+elapsedTxt;
        if(ret.detail){
          html+='<div class="diag"><span class="diag-label">诊断详情</span>'+esc(ret.detail)+'</div>';
        }
        r.innerHTML=html;
      }
    };
  }
  function bindMe(){
    if(state.subPage==='important'){bindImportant();return;}
    if(state.subPage==='case'){bindCaseList();return;}
    if(state.subPage==='methodology'){bindMethodology();return;}
    const btnProfile=$('#btnProfile');
    if(btnProfile)btnProfile.onclick=()=>openProfile();
    const btnCaseList=$('#btnCaseList');
    if(btnCaseList)btnCaseList.onclick=()=>{state.subPage='case';renderTab();};
    const btnImportant=$('#btnImportant');
    if(btnImportant)btnImportant.onclick=()=>{state.subPage='important';renderTab();};
    // 数据统计入场滚动：从 0 计到当前条数
    ['#statCases','#statImportant'].forEach((sel,i)=>{
      const box=$(sel);if(!box)return;
      const num=box.querySelector('.gp-num');if(!num)return;
      const target=parseInt(box.dataset.count||'0',10)||0;
      countUp(num,target,{duration:900,delay:120+i*140});
    });
    // AI 模型配置折叠行
    const btnAiConfig=$('#btnAiConfig');
    if(btnAiConfig)btnAiConfig.onclick=()=>{
      const wrap=$('#aiConfigWrap');
      if(!wrap)return;
      const open=!wrap.classList.contains('open');
      wrap.classList.toggle('open',open);
      const chev=$('#aiCfgChev');
      if(chev)chev.innerHTML=open?'⌃':'›';
      if(open)bindAIConfig();
    };
    document.querySelectorAll('[data-set]').forEach(e=>e.onchange=ev=>{
      const k=ev.target.dataset.set;
      // aiProvider / aiTemperature / notificationEnabled 由专用 handler 处理
      if(k==='aiProvider'||k==='aiTemperature'||k==='notificationEnabled')return;
      let v=ev.target.type==='checkbox'?ev.target.checked:ev.target.value;
      if(['aiMaxTokens','aiTimeout'].includes(k))v=Number(v);
      // apiKey 留空时不清空原值
      if(k==='aiApiKey'&&!v)return;
      Store.setSettings({[k]:v});toast('已保存','ok');
      if(['yueJiang','dlGuiRen','dlSheHai','zhenTaiyang'].includes(k))clearDlMinCache();
      if(k==='darkMode'){applyDarkMode();}
      if(k==='dailyTime'){
        // 修改提醒时间后，清除今日已提醒状态，重新调度
        Store.setRemindState({lastRun:''});
        startReminderLoop();
      }
    });
    // AI 模型配置折叠卡内的绑定在展开时调用
    $('#btnExport').onclick=()=>doExport();
    $('#btnImport').onclick=()=>doImport();
    $('#btnClear').onclick=()=>{modal('清除全部案例','将删除所有案例数据（设置保留），不可恢复。',m=>{Store.clearAll();closeModal();toast('已清除全部案例','ok');renderTab();});};
    $('#btnReqNotify').onclick=()=>{requestNotificationPermission().then(()=>updateNotifyStatusText());};
    updateNotifyStatusText();
    const notifySw=$('[data-set="notificationEnabled"]');
    if(notifySw){
      notifySw.onchange=ev=>{
        if(ev.target.checked){
          requestNotificationPermission().then(()=>updateNotifyStatusText());
        }else{
          Store.setSettings({notificationEnabled:false});toast('已关闭系统通知');renderTab();
        }
      };
    }
    $('#btnLockSetting').onclick=()=>openLockSetting();
    bindCloud();
    $('#btnAbout').onclick=()=>{
      modal('关于玄决',aboutHtml(),null,true,'关闭');
      const m=$('#btnMethodology');
      if(m)m.onclick=()=>{
        closeModal();
        state.tab='me';state.subPage='methodology';renderTab();
        navEnter(()=>{state.subPage='';state.tab='me';renderTab();},'methodology');
      };
    };
    const installBtn=$('#btnInstallPwa');
    if(installBtn)installBtn.onclick=async()=>{
      if(!state.deferredPrompt)return;
      state.deferredPrompt.prompt();
      const {outcome}=await state.deferredPrompt.userChoice;
      if(outcome==='accepted'){state.installable=false;state.deferredPrompt=null;toast('已开始安装');}
      renderTab();
    };
  }
  function aboutHtml(){
    let bookCount=20,passCount=10813;
    try{
      const idx=ClassicLibrary.loadIndex&&ClassicLibrary.loadIndex();
      if(idx&&idx.books&&idx.books.length){bookCount=idx.books.length;passCount=idx.books.reduce((s,b)=>s+(b.passage_count||0),0);}
    }catch(_e){}
    return `<p>玄决 <span class="num-val">V1.6.0</span> · 传统术数视角的个人梳理工具</p>
    <p>用传统术数帮你把问题说清、留下自己的判断、到期回来复盘。不预测现实，也不替你做决定；盘面事实、传统解释与反思提示分层呈现。</p>
    <p class="mt12"><span class="gold-text">术数模块</span>：大六壬（九法三传）、六爻（纳甲六亲世应用神）、八字（大运流年流月藏干）、梅花易数、小六壬、塔罗（四牌阵）、紫微斗数（真太阳时校正 + 1119 行格局库）、奇门遁甲（时家九宫星门神）</p>
    <p><span class="gold-text">古籍库</span>：${bookCount} 本 / ${passCount} 段（RAG 盘面特征加权检索）</p>
    <p><span class="gold-text">紫微参考</span>：紫微斗数全书、紫微斗数全集、骨髓赋、倪海厦《天纪》讲义（仅天纪，不含人纪医学内容）</p>
    <p class="gold-text mt12"><button class="btn-link-row" id="btnMethodology" type="button"><span class="gp-ico">◈</span>我们如何看待命理（方法论说明）<span class="btn-x-chev">›</span></button></p>
    <p class="gold-text mt12">免责声明</p>
    <p>${AI.DISCLAIMER}</p>
    <p>本应用不做必然性预测、不做恐吓式结论、不做改命消灾化解类营销、不诱导消费。所有数据本地保存。</p>`;
  }
  function openProfile(){
    const p=Store.getProfile();
    const body=`<div class="field"><label>昵称</label><input type="text" id="pNick" value="${escAttr(p.nick)}"></div><div class="field"><label>出生日期时间</label><input type="datetime-local" id="pBirth" value="${escAttr(p.birth||'')}"></div><div class="field"><label>性别</label><select id="pGender"><option ${p.gender==='男'?'selected':''}>男</option><option ${p.gender==='女'?'selected':''}>女</option></select></div><div class="field"><label>常用地点</label><input type="text" id="pPlace" value="${escAttr(p.place)}"></div><div class="field"><label>年命（干支，可选）</label><input type="text" id="pNian" value="${escAttr(p.nianming)}"></div>`;
    modal('个人信息',body,m=>{
      Store.setProfile({nick:$('#pNick').value,birth:$('#pBirth').value,gender:$('#pGender').value,place:$('#pPlace').value,nianming:$('#pNian').value});
      closeModal();toast('已保存','ok');renderTab();
    },true,'保存');
  }
  function openLockSetting(){
    const lock=Store.getLockState();
    if(lock.appLock){
      // 已开启：管理界面（改密码、改选项、关闭）
      const body=`<div class="field"><label>当前密码</label><input type="password" id="oldPin" placeholder="输入当前密码"></div><div class="field"><label>新密码（留空则不修改）</label><input type="password" id="newPin" placeholder="至少 4 位"></div><div class="field"><label>确认新密码</label><input type="password" id="newPin2" placeholder="再次输入"></div><div class="check-line"><input type="checkbox" id="setBio" ${lock.bioLock?'checked':''}><label for="setBio">允许生物识别/WebAuthn 解锁</label></div><div class="check-line"><input type="checkbox" id="setEnc" ${lock.localEncrypt?'checked':''}><label for="setEnc">本地加密 API Key 与个人信息</label></div><div class="section-note">本地加密依赖密码，关闭应用锁时会自动解密。</div><button class="btn danger block mt12" id="btnDisableLock" type="button">关闭应用锁</button>`;
      const m=modal('管理应用锁',body,btn=>{
        const oldPin=$('#oldPin').value.trim();
        const newPin=$('#newPin').value.trim();
        const newPin2=$('#newPin2').value.trim();
        const bio=$('#setBio').checked;
        const enc=$('#setEnc').checked;
        if(!Store.verifyPin(oldPin)){toast('当前密码错误');return;}
        if(newPin && newPin.length<4){toast('新密码至少 4 位');return;}
        if(newPin && newPin!==newPin2){toast('两次输入的新密码不一致');return;}
        try{
          if(newPin)Store.changePin(oldPin,newPin);
          Store.setLockState({bioLock:bio});
          if(enc!==lock.localEncrypt)Store.toggleLocalEncrypt(enc);
          closeModal();toast('已保存','ok');renderTab();
        }catch(e){toast(e.message||'保存失败');}
      },true,'保存');
      setTimeout(()=>{
        const disableBtn=$('#btnDisableLock');
        if(disableBtn)disableBtn.onclick=()=>{
          const oldPin=$('#oldPin').value.trim();
          if(!Store.verifyPin(oldPin)){toast('当前密码错误');return;}
          Store.setAppLock('',false);
          closeModal();toast('应用锁已关闭');renderTab();
        };
      },0);
      return;
    }else{
      // 未开启：设置密码并启用
      const body=`<div class="field"><label>设置密码</label><input type="password" id="setPin" placeholder="至少 4 位"></div><div class="field"><label>确认密码</label><input type="password" id="setPin2" placeholder="再次输入"></div><div class="check-line"><input type="checkbox" id="setBio"><label for="setBio">允许生物识别/WebAuthn 解锁</label></div><div class="check-line"><input type="checkbox" id="setEnc"><label for="setEnc">本地加密 API Key 与个人信息</label></div><div class="section-note">密码仅用于本地校验，不会上传。忘记密码需在设置中关闭应用锁（需当前密码）。</div>`;
      modal('设置应用锁',body,m=>{
        const pin=$('#setPin').value.trim();
        const pin2=$('#setPin2').value.trim();
        const bio=$('#setBio').checked;
        const enc=$('#setEnc').checked;
        if(pin.length<4){toast('密码至少 4 位');return;}
        if(pin!==pin2){toast('两次输入的密码不一致');return;}
        try{
          Store.setAppLock(pin,true);
          Store.setLockState({bioLock:bio});
          if(enc)Store.toggleLocalEncrypt(true);
          closeModal();toast('应用锁已开启');renderTab();
        }catch(e){toast(e.message||'开启失败');}
      },true,'开启');
    }
  }
  function doExport(){
    // 小工具容器禁文件下载
    if(window.XUANJUE_CONTAINER){toast('小工具环境不支持导出文件');return;}
    const data=Store.exportBackup();
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    const url=URL.createObjectURL(blob);
    // 文件名格式：xuanjue_backup_YYYYMMDD_HHmmss.json
    const d=new Date();
    const ts=pad(d.getFullYear())+pad(d.getMonth()+1)+pad(d.getDate())+'_'+pad(d.getHours())+pad(d.getMinutes())+pad(d.getSeconds());
    const a=document.createElement('a');a.href=url;a.download='xuanjue_backup_'+ts+'.json';document.body.appendChild(a);a.click();document.body.removeChild(a);URL.revokeObjectURL(url);
    toast('备份已导出（'+data.caseCount+' 条案例）');
  }
  function doImport(){
    const inp=document.createElement('input');inp.type='file';inp.accept='.json';
    inp.onchange=ev=>{
      const f=ev.target.files[0];if(!f)return;
      const r=new FileReader();
      r.onload=()=>{
        try{
          const obj=JSON.parse(r.result);
          modal('导入备份','备份文件将按案例 id 去重合并：已存在的同 id 案例会被覆盖，新案例会追加。确认导入？',m=>{
            try{
              const ret=Store.importBackup(obj);
              closeModal();
              toast('已导入 '+(ret.added+ret.updated)+' 条案例（新增 '+ret.added+'，覆盖 '+ret.updated+'）','ok');
              renderTab();
            }catch(e){
              closeModal();
              toast('导入失败：'+(e&&e.message?e.message:'未知错误'),'err');
            }
          });
        }catch(e){toast('文件解析失败：'+(e&&e.message?e.message:'JSON 格式错误'));}
      };
      r.readAsText(f);
    };
    inp.click();
  }

  // ================= 典籍 / 古籍知识库 =================
  const CLASSIC_FAV_KEY='xuanjue_classics_fav';
  function getClassicFavs(){try{return JSON.parse(localStorage.getItem(CLASSIC_FAV_KEY)||'[]');}catch(e){return [];}}
  function saveClassicFavs(arr){localStorage.setItem(CLASSIC_FAV_KEY,JSON.stringify(arr||[]));}

  // ---------- 典籍 AI 问答：RAG 检索本地古籍 → LLM 输出原文+解释 ----------
  async function askClassics(question){
    // 典籍问答允许离线检索典籍原文，仅在无 Key 且需要 LLM 总结时提示；
    // 检索结果本身可离线呈现，故不在此处阻断。
    const cfg=Store.getSettings();
    if(aiMode()==='local'){notifyOfflineDegrade('典籍 AI 问答');}
    if(state.classics.aiBusy)return;
    state.classics.aiBusy=true;
    // 1) RAG 检索本地古籍段落（古籍全量 JSON 是异步分批加载的，必须用 searchAsync）
    let refs=[];
    try{
      const hits=typeof ClassicLibrary.searchAsync==='function'
        ? await ClassicLibrary.searchAsync({query:question,limit:4})
        : ClassicLibrary.search({query:question,limit:4});
      if(hits&&hits.length){
        refs=hits.map(p=>({id:p.id,src:ClassicLibrary.formatCitation(p),text:(p.text||'').slice(0,220),comment:(p.comment||'').slice(0,160)}));
      }
    }catch(_){refs=[];}
    // 2) 推入对话（助手占位，流式填充）
    state.classics.aiConv.push({role:'q',q:question});
    const idx=state.classics.aiConv.length;
    state.classics.aiConv.push({role:'a',a:'',html:'',refs,ab:true});
    state.classics.aiDraft='';
    renderTab(true);
    scrollToClassicsAsk();
    // 3) 构造提示词并流式调用
    const refTxt=refs.length
      ? refs.map((r,i)=>`【段落${i+1}】出处：${r.src}\n原文：${r.text}\n${r.comment?'白话：'+r.comment:''}`).join('\n\n')
      : '（未检索到直接相关段落，请基于传统术数通识谨慎回应，并明确说明未检索到原文依据）';
    const sys=`你是「玄决」的古典术数典籍顾问。请严谨、克制地回答用户问题。要求：
1. 若提供了【段落】，务必引用其中原文段落（可摘录关键句）作为依据；
2. 紧随原文给出白话解释（分点，简明）；
3. 最后给 1-2 条参考应用提示；
4. 绝不编造原文出处；未检索到依据时如实说明；
5. 全程避免"必然/一定/保证"等绝对化措辞，仅作文化参考。`;
    const user=`问题：${question}\n\n【检索到的典籍段落】\n${refTxt}\n\n请按上述要求回答：先列原文（标注出处），再做白话解释。`;
    const threadId='classics_ask_'+Date.now().toString(36);
    AI.startChat(threadId,sys,'');
    try{
      const reply=await AI.chat(threadId,user,{
        stream:cfg.aiStream!==false,
        scene:'classics',
        retries:2,
        onDelta:(delta,full)=>{
          const m=state.classics.aiConv[idx];
          if(!m)return;
          m.ab=false;
          m.html=AI.renderMarkdown(full);
          if(state.tab==='classics'){
            const cards=document.querySelectorAll('.cl-ask-a .ca-body');
            const body=cards.length?cards[cards.length-1]:null;
            if(body){body.innerHTML=m.html;body.parentElement.classList.remove('ab');}
          }
        }
      });
      const m=state.classics.aiConv[idx];
      if(m){m.a=reply;m.ab=false;m.html=AI.renderMarkdown(reply);}
      const forb=AI.hasForbidden(reply);
      if(forb.length&&state.tab==='classics'){
        const last=document.querySelector('.cl-ask-a:last-of-type .ca-body');
        if(last)last.innerHTML+=`<div class="ai-warn">检测到 ${forb.length} 处绝对化措辞，请理性参考。</div>`;
      }
    }catch(e){
      const m=state.classics.aiConv[idx];
      if(m)m.html='<div class="ai-error">✗ 回答失败：'+esc(e.message||'未知错误')+'</div><div class="section-note">建议：检查「我的 → 模型配置」或点击「测试连接」排查。</div>';
    }finally{
      state.classics.aiBusy=false;
      if(state.tab==='classics')renderTab();
    }
  }
  function scrollToClassicsAsk(){
    setTimeout(()=>{
      const wrap=document.querySelector('.cl-ask-card');
      if(wrap&&typeof wrap.scrollIntoView==='function')wrap.scrollIntoView({behavior:'smooth',block:'start'});
    },50);
  }

  function pageClassics(){
    if(!state.classics) state.classics={cat:'',book:'',q:'',favOnly:false,mode:'list',readBook:'',readCh:0};
    if(state.classics.aiConv===undefined)state.classics.aiConv=[];
    const f=state.classics;
    const idx=ClassicLibrary.loadIndex();
    if(idx&&typeof idx.then==='function'){idx.then(()=>{if(state.tab==='classics')renderTab();});}
    const books=(idx&&idx.books)||[];
    const cats=['六爻','八字','梅花','大六壬','小六壬','塔罗','紫微斗数'];
    const esc=s=>String(s||'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const favs=getClassicFavs();

    // 书籍阅读模式
    if(f.mode==='read'&&f.readBook){
      const ft=ClassicLibrary.loadFullText(f.readBook);
      if(ft&&typeof ft.then==='function'){ft.then(()=>{if(state.tab==='classics')renderTab();});}
      const bookData=(ft&&!ft.then)?ft:null;
      let h=`<div class="book-reader">`;
      h+=`<div class="book-reader-header"><span class="br-back" id="brBack">‹ 返回</span><span class="br-title">${bookData?esc(bookData.title):'加载中...'}</span>`;
      if(bookData)h+=`<span class="br-meta">${bookData.dynasty||''}·${bookData.author||''} · ${bookData.total_chars||0}字</span>`;
      h+=`</div>`;
      if(bookData&&bookData.chapters&&bookData.chapters.length){
        const maxCh=bookData.chapters.length;
        if(f.readCh>=maxCh)f.readCh=0;
        // 章节导航
        h+=`<div class="br-chapters">`;
        bookData.chapters.forEach((ch,i)=>{
          h+=`<span class="br-ch-item ${i===f.readCh?'on':''}" data-ch="${i}">${esc(ch.title||('第'+(i+1)+'章'))}</span>`;
        });
        h+=`</div>`;
        // 章节内容
        const ch=bookData.chapters[f.readCh];
        h+=`<div class="br-content">${esc(ch.text||'（无内容）')}</div>`;
        // 翻页
        h+=`<div class="br-nav">`;
        h+=`<button class="btn ghost sm" id="brPrev" ${f.readCh===0?'disabled':''}>上一章</button>`;
        h+=`<span class="ch-pos">${f.readCh+1} / ${maxCh}</span>`;
        h+=`<button class="btn ghost sm" id="brNext" ${f.readCh>=maxCh-1?'disabled':''}>下一章</button>`;
        h+=`</div>`;
      }
      h+=`</div>`;
      return h;
    }

    // 书籍列表模式
    if(f.mode==='list'||!f.mode){
      let h=`<div class="phead ios-head"><div><div class="ptitle">典籍</div><div class="psub">古籍库 · 全文 · 典籍问答</div></div><div class="psub end">已收录 ${books.length} 本</div></div>`;
      // AI 问典籍（RAG 检索 + LLM 原文与解释）
      const aiCfg=Store.getSettings();
      const aiReady=!!(aiCfg.aiApiKey||aiCfg.aiProvider==='ollama');
      const aiConv=(state.classics.aiConv||[]);
      h+=`<div class="classics-hero"><div class="ch-ring">籍</div><div><div class="ch-t">问典籍</div><div class="ch-d">基于 ${books.length} 本古籍检索作答：输出原文 + 白话解释</div></div></div>`;
      h+=`<div class="cl-ask-card">`;
      h+=`<div class="cl-ask-head"><span class="ca-ico">✦</span><span class="ca-t">向古籍提问</span>${aiReady?'<span class="ca-sub">RAG · 实时</span>':'<span class="ca-sub ca-sub-warn">未配置 Key</span>'}</div>`;
      h+=aiConv.map((m,i)=>m.role==='q'
        ?`<div class="cl-ask-q">${esc(m.q)}</div>`
        :`<div class="cl-ask-a ${m.ab?'ab':''}"><div class="ca-body">${m.html||esc(m.a||'…')}</div>${m.refs&&m.refs.length?m.refs.map(r=>`<div class="cl-ask-ref"><div class="cr-src">📖 ${esc(r.src)}</div><div class="cr-text">${esc(r.text)}</div>${r.comment?`<div class="cr-comment">白话：${esc(r.comment)}</div>`:''}</div>`).join(''):''}</div>`).join('');
      h+=`<div class="cl-ask-input-row"><input type="text" class="cl-ask-input" id="clAiInput" placeholder="如：求财看什么？大六壬取贵人的法则…" ${state.classics.aiBusy?'disabled':''} value="${esc((state.classics.aiDraft||''))}"><button class="cl-ask-send" id="btnClAsk" ${state.classics.aiBusy?'disabled':''}>➤</button></div>`;
      h+=`<div class="cl-ask-quick">${['求财怎么看','青龙主什么','六壬取用神','什么是大运流年','玄武的象意','小六壬三宫怎么看'].map(q=>`<span class="cl-qchip" data-q="${escAttr(q)}">${q}</span>`).join('')}</div>`;
      h+=`<div class="cl-ask-hint">${aiReady?'回答将引用古籍原文段落并给出白话解释，如需解读服务请先在「我的 → 模型配置」设置。':'提示：先在「我的 → 玄顾问 → 模型配置」填写 API Key 后即可使用。'}</div>`;
      h+=`</div>`;
      // 搜索栏
      h+=`<div class="card classic-search"><input type="text" id="classicQuery" placeholder="搜索关键词，如「求财」「青龙」「用神」..." value="${esc(f.q)}"></div>`;
      // 术数分类
      h+=`<div class="card"><h3>按术数分类</h3><div class="classic-cats">${cats.map(c=>`<span class="chip ${f.cat===c?'on':''}" data-cat="${c}">${c}</span>`).join('')}</div></div>`;
      // 书籍卡片网格
      const showBooks=f.cat?books.filter(b=>b.shushu===f.cat):books;
      h+=`<div class="card"><h3>典籍书库 <span class="h-note">点击阅读完整全文</span></h3>`;
      h+=`<div class="book-grid">`;
      showBooks.forEach(b=>{
        const pc=b.passage_count||0;
        const tc=b.total_chars||0;
        const chCount=(b.chapters&&b.chapters.length)||0;
        h+=`<div class="book-card" data-read="${b.id}">`;
        h+=`<div class="bc-badge">${b.shushu}</div>`;
        h+=`<div class="bc-title">${esc(b.title)}</div>`;
        h+=`<div class="bc-meta">${b.dynasty||''} · ${b.author||''}</div>`;
        h+=`<div class="bc-chapters">${chCount}章 · ${(tc/10000).toFixed(1)}万字</div>`;
        h+=`<span class="br-passage-count">RAG ${pc}段</span>`;
        h+=`</div>`;
      });
      h+=`</div></div>`;
      // RAG检索结果
      // 古籍全量 JSON 改为异步分批加载后，同步 search() 在数据未就绪时只会返回空数组。
      // 这里先给缓存命中值；未命中就发起 searchAsync，加载完再重绘（同一 query 只发一次）。
      let passages=[],searching=false;
      if(f.q){
        const ck=(f.cat||'')+'|'+f.q;
        const qc=state.classics.qcache||(state.classics.qcache={});
        if(qc[ck]){
          passages=qc[ck];
        }else{
          passages=ClassicLibrary.search({shushu:f.cat||undefined,query:f.q,limit:40})||[];
          if(passages.length){
            qc[ck]=passages;
          }else if(typeof ClassicLibrary.searchAsync==='function'&&!qc['@'+ck]){
            qc['@'+ck]=true;searching=true;
            ClassicLibrary.searchAsync({shushu:f.cat||undefined,query:f.q,limit:40}).then(list=>{
              qc[ck]=Array.isArray(list)?list:[];
              delete qc['@'+ck];
              if(state.tab==='classics')renderTab();
            }).catch(()=>{delete qc['@'+ck];});
          }else if(qc['@'+ck]){
            searching=true;
          }
        }
      }else if(f.book){
        const bd=ClassicLibrary.loadBook(f.book);
        passages=(bd&&bd.passages)||[];
        passages=passages.slice(0,40);
      }
      if(f.favOnly)passages=passages.filter(p=>favs.includes(p.id));
      if(f.q||f.book||f.favOnly){
        h+=`<div class="card"><h3>检索结果 <span class="h-note">(${passages.length})</span></h3>`;
        if(!passages.length){
          h+=`<div class="empty">${searching?'正在检索古籍…（首次检索需载入全书索引，稍等即可）':'未找到相关段落，请尝试其他关键词或分类'}</div>`;
        }else{
          passages.forEach(p=>{
            const isFav=favs.includes(p.id);
            const isHl=state.classicsHighlight===p.id;
            h+=`<div class="classic-card ${isHl?'highlight':''}" data-pid="${esc(p.id)}">`;
            h+=`<div class="citation-box">${esc(ClassicLibrary.formatCitation(p))}</div>`;
            h+=`<div class="classic-text">${esc(p.text)}</div>`;
            if(p.comment)h+=`<div class="classic-comment"><span class="pc-t">白话注解</span>${esc(p.comment)}</div>`;
            h+=`<div class="classic-tags">${(p.tags||[]).map(t=>`<span class="tag-pill">${esc(t)}</span>`).join('')}</div>`;
            h+=`<div class="classic-actions"><button class="btn sm btn-fav ${isFav?'on':''}" data-fav="${esc(p.id)}">${isFav?'已收藏':'收藏'}</button></div>`;
            h+=`</div>`;
          });
        }
        h+=`</div>`;
      }
      return h;
    }
    return '';
  }

  function bindClassics(){
    const f=state.classics;
    // 书籍阅读模式绑定
    if(f&&f.mode==='read'&&f.readBook){
      const brBack=$('#brBack');if(brBack)brBack.onclick=()=>{f.mode='list';f.readBook='';f.readCh=0;renderTab();};
      document.querySelectorAll('.br-ch-item[data-ch]').forEach(el=>el.onclick=()=>{f.readCh=parseInt(el.dataset.ch);renderTab();});
      const brPrev=$('#brPrev');if(brPrev)brPrev.onclick=()=>{if(f.readCh>0){f.readCh--;renderTab();}};
      const brNext=$('#brNext');if(brNext)brNext.onclick=()=>{f.readCh++;renderTab();};
      return;
    }
    // 列表模式绑定
    const clInp=$('#clAiInput');
    const clBtn=$('#btnClAsk');
    if(clInp&&clBtn){
      const send=()=>{
        const q=clInp.value.trim();
        if(!q||state.classics.aiBusy)return;
        askClassics(q);
      };
      clBtn.onclick=send;
      clInp.onkeydown=e=>{if(e.key==='Enter')send();};
      clInp.oninput=()=>{state.classics.aiDraft=clInp.value;};
    }
    document.querySelectorAll('.cl-qchip[data-q]').forEach(el=>el.onclick=()=>{
      if(state.classics.aiBusy)return;
      askClassics(el.dataset.q);
    });
    const q=$('#classicQuery');
    if(q){
      let timer=null;
      q.oninput=()=>{clearTimeout(timer);timer=setTimeout(()=>{state.classics.q=q.value.trim();renderTab();},250);};
      q.onkeydown=e=>{if(e.key==='Enter'){clearTimeout(timer);state.classics.q=q.value.trim();renderTab();}};
    }
    document.querySelectorAll('.classic-cats .chip[data-cat]').forEach(el=>el.onclick=()=>{state.classics.cat=el.dataset.cat;state.classics.book='';renderTab();});
    // 书籍卡片点击 → 进入阅读模式
    document.querySelectorAll('.book-card[data-read]').forEach(el=>el.onclick=()=>{
      state.classics.mode='read';
      state.classics.readBook=el.dataset.read;
      state.classics.readCh=0;
      renderTab();
    });
    document.querySelectorAll('.btn-fav[data-fav]').forEach(el=>el.onclick=()=>{
      const id=el.dataset.fav;
      const favs=getClassicFavs();
      const i=favs.indexOf(id);
      if(i>=0)favs.splice(i,1);else favs.push(id);
      saveClassicFavs(favs);
      renderTab();
    });
    // 跳转高亮：滚动到目标段落
    if(state.classicsHighlight){
      const hlEl=document.querySelector('.classic-card.highlight[data-pid="'+state.classicsHighlight+'"]');
      if(hlEl&&typeof hlEl.scrollIntoView==='function'){
        hlEl.scrollIntoView({behavior:'smooth',block:'center'});
      }
    }
  }

  // boot
  document.addEventListener('DOMContentLoaded',init);
  global.App={toast,computeDaliuren,askClassics,daysUntil,lunarToSolar};
})(window);
