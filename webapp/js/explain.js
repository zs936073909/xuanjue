/* ============================================================
   玄决 · 测算结果白话解释层（纯函数，不依赖 DOM / 3D）
   原则：
   1) 只把「本盘真实触发」的条件列进有利与风险，通用口诀折叠对照，不吓唬人也不哄人；
   2) 先给一句人话，再给推演步骤与原文出处，术语一律配白话小词典；
   3) 不预测现实、不替用户做决定，所有结论都标明是传统体系内部的看法。
   ============================================================ */
(function (global) {
'use strict';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const arr = v => Array.isArray(v) ? v : [];
const uniq = list => { const out = []; for (const x of list || []) { const s = String(x == null ? '' : x).trim(); if (s && !out.includes(s)) out.push(s); } return out; };

const ZHI = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥'];
const WX_GAN = { 甲: '木', 乙: '木', 丙: '火', 丁: '火', 戊: '土', 己: '土', 庚: '金', 辛: '金', 壬: '水', 癸: '水' };
const WX_ZHI = { 子: '水', 丑: '土', 寅: '木', 卯: '木', 辰: '土', 巳: '火', 午: '火', 未: '土', 申: '金', 酉: '金', 戌: '土', 亥: '水' };
const SHENG = { 木: '火', 火: '土', 土: '金', 金: '水', 水: '木' };
const KE = { 木: '土', 土: '水', 水: '火', 火: '金', 金: '木' };
const CHONG = { 子: '午', 午: '子', 丑: '未', 未: '丑', 寅: '申', 申: '寅', 卯: '酉', 酉: '卯', 辰: '戌', 戌: '辰', 巳: '亥', 亥: '巳' };
const HE6 = { 子: '丑', 丑: '子', 寅: '亥', 亥: '寅', 卯: '戌', 戌: '卯', 辰: '酉', 酉: '辰', 巳: '申', 申: '巳', 午: '未', 未: '午' };

// 五行关系：以 a 为我，看 b 对我的作用
function wxRel(a, b) {
  if (!a || !b) return '';
  if (a === b) return '比和';
  if (SHENG[a] === b) return '我生';
  if (KE[a] === b) return '我克';
  if (SHENG[b] === a) return '生我';
  if (KE[b] === a) return '克我';
  return '';
}
function wxRelText(a, b, nameA, nameB) {
  const r = wxRel(a, b);
  if (r === '比和') return nameA + '与' + nameB + '同属' + a + '（比和，同气相求）';
  if (r === '我生') return nameA + '（' + a + '）生' + nameB + '（' + b + '）';
  if (r === '我克') return nameA + '（' + a + '）克' + nameB + '（' + b + '）';
  if (r === '生我') return nameB + '（' + b + '）生' + nameA + '（' + a + '）';
  if (r === '克我') return nameB + '（' + b + '）克' + nameA + '（' + a + '）';
  return '';
}

/* ---------------- 传统象意小表（标注为传统象意，不作现实断言） ---------------- */
const TJ_MEAN = {
  贵人: { ji: '吉', short: '贵人、助力、关键人物', note: '传统视为诸吉之首，主有人提携、遇事有处可求，宜主动请教与借力。' },
  螣蛇: { ji: '凶', short: '虚惊、缠绕、反复多变', note: '主虚象与惊扰：消息真假参半、担心的事未必发生，或同一件事来回纠缠。' },
  腾蛇: { ji: '凶', short: '虚惊、缠绕、反复多变', note: '主虚象与惊扰：消息真假参半、担心的事未必发生，或同一件事来回纠缠。' },
  朱雀: { ji: '凶', short: '口舌、文书、消息争端', note: '主说话与文字：利表达、宣讲、文书往来，但也易因言辞急、合同字眼起争执。' },
  六合: { ji: '吉', short: '合作、撮合、和合成交', note: '主关系与交易：利谈合作、找中介、化解隔阂，事情常靠多方协调而成。' },
  勾陈: { ji: '凶', short: '拖延、牵扯、流程卡住', note: '主迟滞与牵绊：旧问题拖着不办、手续环节卡壳，推进需要耐心清障。' },
  青龙: { ji: '吉', short: '生机、财喜、舒展向上', note: '传统吉将，主生发与好消息，利求财、庆贺、开展新局。' },
  天空: { ji: '凶', short: '空想、虚浮、落实不了', note: '主空泛与承诺无凭：想法多落地少，听到的口头保证要打个问号。' },
  白虎: { ji: '凶', short: '压力、冲突、决断伤病', note: '主刚硬与压力：推进快但伴随摩擦，防冲突升级、急躁拍板或身体透支。' },
  太常: { ji: '吉', short: '常规、衣食、稳定秩序', note: '主日常正轨与平实之福，利按部就班、处理既有流程与内务。' },
  玄武: { ji: '凶', short: '暗昧、隐瞒、信息不明', note: '主看不清的部分：信息不透明、对方有所保留、账目或暗处有损耗，务必核实。' },
  太阴: { ji: '吉', short: '暗中相助、细致谋划', note: '主静水深流：适合私下筹备、打磨细节、幕后运筹，不宜大张旗鼓。' },
  天后: { ji: '吉', short: '包容、滋养、柔性护持', note: '主阴柔承载：利以柔克刚、照顾关系与后方保障，缓图比强攻有效。' }
};

const LIUQIN_MEAN = {
  官鬼: '名分、职位、规则约束，也代表压力与问题症结（不同问题用它代表事业职务、规则门槛或忧患）',
  父母: '文书、合同凭证、学习资料、房屋车船与长辈，也主操心劳碌',
  兄弟: '同辈、同行与竞争者，也代表分夺利益、增加开销',
  子孙: '解法与福气、轻松顺遂的力量，能制官鬼之压，也能生财',
  妻财: '资金、收益与可支配的资源，传统里财还能生官助事'
};

const DOOR_MEAN = {
  开门: '通达之门，利开创、公开推进、见人谋事',
  休门: '休养和合之门，利谈判缓和、休整蓄力、拜访贵人',
  生门: '生发之门，利求财经营、长期投入、置业营造',
  景门: '文书展现之门，利宣传、方案呈现、考试文书，余事平平',
  杜门: '闭塞隐藏之门，宜保密、防守、技术钻研，不利公开求成',
  伤门: '竞争损伤之门，利竞争讨债与竞技，忌贸然远行合伙',
  死门: '停滞终结之门，宜收尾了结、处理旧账，不利开新局',
  惊门: '惊恐口舌之门，多意外声响与口舌是非，宜审慎应对'
};
const STAR_MEAN = {
  天蓬: '胆识与开拓之星，传统也提醒戒贪戒险、防冒进',
  天任: '厚载担当之星，利踏实立业、稳步推进',
  天冲: '雷动进取之星，行动力快，宜速不宜拖，但忌莽撞',
  天辅: '文昌辅佐之星，利学习、策划、请教专业意见',
  天英: '文明显达之星，利名声展现与策划，忌急躁浮夸',
  天芮: '问题与病符之星，宜发现问题、请教学习、处理隐患',
  禽芮: '天芮为主、天禽寄宫同临：一面要处理问题隐患，一面借中宫厚载之力稳住核心',
  天柱: '口舌支撑之星，善辩亦易起争议，宜守正不逞口舌',
  天心: '谋略与决断之星，利定方案、做关键决策与化解难题',
  天禽: '中宫至尊之星，端正中和、统摄全局'
};
const GOD_MEAN = {
  值符: '诸神之首，主贵气与主导权，有统领全局、化解小阻之象',
  腾蛇: '主虚惊缠绕，防信息不实与反复折腾',
  螣蛇: '主虚惊缠绕，防信息不实与反复折腾',
  太阴: '主暗中护持与密谋，宜幕后细磨',
  六合: '主和合撮合，利合作、中介与沟通',
  白虎: '主刚猛压力，防冲突、硬碰硬',
  玄武: '主暗昧欺瞒，防信息黑箱与暗耗',
  九地: '主沉稳坚守，宜厚积缓发、守住基本盘',
  九天: '主高远发扬，利开拓声势、向外拓展'
};

const XLR_MEAN = {
  大安: { wx: '木', ji: '吉', state: '安稳未动，事情基本盘稳，急不来也不用慌', good: '守成、按原计划稳步推进', bad: '频繁变卦、自我折腾' },
  留连: { wx: '水', ji: '凶', state: '拖延牵绊，事情黏住走不快，容易反复拉锯', good: '耐心沟通、把卡点拆小', bad: '催促硬逼、情绪化争执' },
  速喜: { wx: '火', ji: '吉', state: '喜事将至，消息来得快，有趁热打铁之象', good: '迅速响应、及时跟进好消息', bad: '拖延不决、高兴过头漏细节' },
  赤口: { wx: '金', ji: '凶', state: '口舌是非，容易有分歧、争执或正式谈判交锋', good: '白纸黑字写清条款、少带情绪说话', bad: '口头硬碰硬、轻信口头承诺' },
  小吉: { wx: '木', ji: '吉', state: '小有顺遂，不是一步登天的大局，但小步推进有收获', good: '小步试错、借助身边人协助', bad: '贪大求全、眼高手低' },
  空亡: { wx: '土', ji: '凶', state: '暂时落空，眼下听到的、想的容易没下文或没着落', good: '核实承诺、补充材料、等待时机填实', bad: '在信息不全时做不可逆决定' }
};

const PALACE_INFO = {
  1: { gua: '坎', dir: '正北', wx: '水' }, 2: { gua: '坤', dir: '西南', wx: '土' }, 3: { gua: '震', dir: '正东', wx: '木' },
  4: { gua: '巽', dir: '东南', wx: '木' }, 5: { gua: '中', dir: '正中', wx: '土' }, 6: { gua: '乾', dir: '西北', wx: '金' },
  7: { gua: '兑', dir: '正西', wx: '金' }, 8: { gua: '艮', dir: '东北', wx: '土' }, 9: { gua: '离', dir: '正南', wx: '火' }
};
const PALACE_ZHI = { 1: ['子'], 2: ['未', '申'], 3: ['卯'], 4: ['辰', '巳'], 5: [], 6: ['戌', '亥'], 7: ['酉'], 8: ['丑', '寅'], 9: ['午'] };

const GUA_CI = {"乾为天":"元亨利贞。","坤为地":"元亨，利牝马之贞。","水雷屯":"元亨利贞，勿用有攸往，利建侯。","山水蒙":"亨。匪我求童蒙，童蒙求我。","水天需":"有孚，光亨，贞吉，利涉大川。","天水讼":"有孚窒惕，中吉，终凶。","地水师":"贞，丈人吉，无咎。","水地比":"吉。原筮，元永贞，无咎。","风天小畜":"亨。密云不雨，自我西郊。","天泽履":"履虎尾，不咥人，亨。","地天泰":"小往大来，吉亨。","天地否":"否之匪人，不利君子贞，大往小来。","天火同人":"同人于野，亨，利涉大川。","火天大有":"元亨。","地山谦":"亨，君子有终。","雷地豫":"利建侯行师。","泽雷随":"元亨利贞，无咎。","山风蛊":"元亨，利涉大川。","地泽临":"元亨利贞，至于八月有凶。","风地观":"盥而不荐，有孚颙若。","火雷噬嗑":"亨，利用狱。","山火贲":"亨，小利有攸往。","山地剥":"不利有攸往。","地雷复":"亨。出入无疾，朋来无咎。","天雷无妄":"元亨利贞，其匪正有眚。","山天大畜":"利贞，不家食吉，利涉大川。","山雷颐":"贞吉。观颐，自求口实。","泽风大过":"栋桡，利有攸往，亨。","坎为水":"习坎，有孚，维心亨，行有尚。","离为火":"利贞，亨。畜牝牛吉。","泽山咸":"亨，利贞，取女吉。","雷风恒":"亨，无咎，利贞，利有攸往。","天山遁":"亨，小利贞。","雷天大壮":"利贞。","火地晋":"康侯用锡马蕃庶，昼日三接。","地火明夷":"利艰贞。","风火家人":"利女贞。","火泽睽":"小事吉。","水山蹇":"利西南，不利东北；利见大人，贞吉。","雷水解":"利西南。无所往，其来复吉。","山泽损":"有孚，元吉，无咎，可贞。","风雷益":"利有攸往，利涉大川。","泽天夬":"扬于王庭，孚号有厉。","天风姤":"女壮，勿用取女。","泽地萃":"亨。王假有庙，利见大人。","地风升":"元亨，用见大人，勿恤，南征吉。","泽水困":"亨，贞，大人吉，无咎。","水风井":"改邑不改井，无丧无得。","泽火革":"己日乃孚，元亨利贞，悔亡。","火风鼎":"元吉，亨。","震为雷":"亨。震来虩虩，笑言哑哑。","艮为山":"艮其背，不获其身，无咎。","风山渐":"女归吉，利贞。","雷泽归妹":"征凶，无攸利。","雷火丰":"亨，王假之，勿忧，宜日中。","火山旅":"小亨，旅贞吉。","巽为风":"小亨，利有攸往，利见大人。","兑为泽":"亨，利贞。","风水涣":"亨。王假有庙，利涉大川。","水泽节":"亨。苦节不可贞。","风泽中孚":"豚鱼吉，利涉大川，利贞。","雷山小过":"亨，利贞，可小事，不可大事。","水火既济":"亨小，利贞，初吉终乱。","火水未济":"亨。小狐汔济，濡其尾，无攸利。","乾":"元亨利贞。","坤":"元亨，利牝马之贞。","坎":"习坎，有孚，维心亨，行有尚。","离":"利贞，亨。畜牝牛吉。","震":"亨。震来虩虩，笑言哑哑。","艮":"艮其背，不获其身，无咎。","巽":"小亨，利有攸往，利见大人。","兑":"亨，利贞。"};

// 64 卦白话主旨（传统卦象视角的处境描述，不作吉凶保证）
const GUA_HINT = {
  乾为天: '刚健开创、自强不息，局面有推动力，但刚极易折，忌独断硬撑',
  坤为地: '柔顺承载、厚载物德，适合配合与积累，不宜抢先把方向定死',
  水雷屯: '万事开头难，草创阶段阻力与混乱并存，先扎根理清头绪',
  山水蒙: '蒙昧初启，信息或经验还不够，宜请教学习、把问题问清楚',
  水天需: '云上于天、时机未熟，需要等待与准备，急冲反而容易受挫',
  天水讼: '立场相争、各执一词，有分歧浮现，宜明辨边界、避免无谓争讼',
  地水师: '聚众行师，调动团队与资源做有组织的事，纪律与主帅是关键',
  水地比: '亲密比辅，寻求合作与归属正当其时，但依附也要看准对象',
  风天小畜: '密云不雨，力量还在积蓄，只能小有推进，大动作还差一点火候',
  天泽履: '如履虎尾，在规矩与风险边缘行走，态度谦敬、踩稳每一步最要紧',
  地天泰: '天地交泰，上下相通、内外顺畅，是顺势推进、扩大协作的好局面',
  天地否: '天地不交，沟通闭塞、上下隔阂，宜收敛自保、疏通阻塞而非强推',
  天火同人: '与人协同，走出私见、在更大共识下合作，公开透明则力量聚合',
  火天大有: '丰盛拥有，资源与条件齐备，越在顺局越要守正不骄',
  地山谦: '谦尊而光，有实力却肯放低姿态，留有余地反而能走得更远',
  雷地豫: '和乐预备，士气与兴致起来了，适合借势动员，但不可沉溺安逸',
  泽雷随: '随时而动，不强出头，顺应形势与他人的合理节奏灵活调整',
  山风蛊: '积弊待整，旧问题烂在底下，正需要动手整顿、清理沉疴',
  地泽临: '阳气渐长、亲临现场，局面在往好的方向展开，宜主动靠近并督导细节',
  风地观: '静观审视，先把局面看清、把自身立场摆明，示范比催促更有效',
  火雷噬嗑: '咬合梗阻，中间卡着硬骨头（利益冲突或规则障碍），要咬碎障碍才能合拢',
  山火贲: '文饰之美，外在包装与形式感增强，但要提防只做表面文章、忽略实质',
  山地剥: '阴长阳消，基础在被侵蚀，不宜加杠杆扩张，先保住根本',
  地雷复: '一阳来复，转机刚冒出一点苗头，宜顺势护持小火苗，别用力过猛',
  天雷无妄: '无妄守正，按实情与本分做事，不存侥幸妄念，妄动则易招无妄之灾',
  山天大畜: '刚健笃实的大积蓄，养精蓄锐、厚聚实力，可担当更大的事',
  山雷颐: '颐养之道，关注输入与滋养（身体、粮草、基本盘），管住口腹与轻诺',
  泽风大过: '负重过甚，栋梁承压弯曲，非常时期需要非常之举，但不可久拖',
  坎为水: '重险相叠，困难一环接一环，凭诚信与熟练的水性在险中找路',
  离为火: '光明依附，靠清晰表达与外在联结发光，内怀柔顺才能守得住光明',
  泽山咸: '二气感应，彼此有共鸣与互动，虚怀若谷、真诚感应则通',
  雷风恒: '恒久之道，不是一成不变，而是在正确的方向上保持稳定的节奏',
  天山遁: '退避藏锋，局面不利于正面硬争，退一步保全实力、远离是非',
  雷天大壮: '声势壮大，力量正盛，越是有力量越要守规矩，不可恃强凌人',
  火地晋: '旭日东升，进展可见、被看见的机会增多，宜柔进求明',
  地火明夷: '光明受损，环境晦暗、才华不宜外露，外晦内明、先保护好自己',
  风火家人: '家和事兴，内部秩序与角色分工是根基，先安内再攘外',
  火泽睽: '乖离分歧，同床异梦、意见相左，求大同存小异，化大为小处理',
  水山蹇: '前有险阻，步履维艰，不宜孤身硬闯，退回来修德借力、找贵人指点',
  雷水解: '险难舒解，紧绷的局面开始松动，宜抓住窗口迅速化解遗留问题',
  山泽损: '损下益上，主动减损一些眼前小利、虚名或冗余，换取长远根本',
  风雷益: '损上益下，资源向下流动则生机增益，利利他共赢与积极作为',
  泽天夬: '当断则断，决断的时刻到了，但要以公开说理的方式去决，不宜暗中硬来',
  天风姤: '不期而遇，一个意想不到的机会或变数突然出现，留意其中隐含的偏向',
  泽地萃: '群英荟萃，人气与资源向一处汇聚，利集会协作，也要防人多生乱',
  地风升: '木生地中，积小成大、顺势上升，循序渐进比一步登天更稳',
  泽水困: '泽水干涸，资源受限、话也说不动人，少说多做、守志不移',
  水风井: '井养不穷，核心价值像井水一样取之不尽，关键在修缮制度与惠及众人',
  泽火革: '变革更新，旧壳已经包不住新局，条件成熟时顺势变法、顺天应人',
  火风鼎: '鼎新立器，把新秩序与分工立起来，稳扎稳打凝聚各方',
  震为雷: '惊雷动荡，突发变化让人心惊，保持镇定、临危不乱反而能接住机遇',
  艮为山: '知止而后安，该停的时候停下来，收敛妄念、守住边界',
  风山渐: '循序渐进，像雁阵南飞一样按部就班，根基打稳再进下一步',
  雷泽归妹: '位分未正，急于求成或角色错位容易埋下后患，先理顺名分与次序',
  雷火丰: '丰盛至极，局面光大、声势浩大，但日中则昃，要防盛极而衰',
  火山旅: '行旅在外，身处变动与客场，根基未稳，谦和小节、不张扬最宜',
  巽为风: '随风入微，像风一样无孔不入地渗透沟通，但切忌摇摆无主',
  兑为泽: '欣悦交流，坦诚的沟通与表达带来喜悦与说服力，守正则和',
  风水涣: '风吹冰散，把郁结与涣散的局面打散重聚，靠共同目标聚拢人心',
  水泽节: '节制有度，给热情和资源装上阀门，宽严得当才能长久',
  风泽中孚: '诚信感孚，内心诚笃、说到做到，再厚的隔阂也能被信任穿透',
  雷山小过: '小事可过，宜做小幅修正与微调，不适合大举跨越或好高骛远',
  水火既济: '事已成济，各归其位、初阶段目标达成，但守成防乱比开创更难',
  火水未济: '事未竟济，差最后一步还没渡完，谨慎收尾、不掉以轻心就能续上'
};

/* ---------------- 大衍筮法纯算法（与 sims-src/dayan/divination/dayan.ts 同一规则） ---------------- */
function mod4(n) { return n % 4 || 4; }
function splitStalks(n, rand) {
  rand = rand || Math.random;
  for (let tries = 0; tries < 10000; tries++) {
    let left = 0;
    for (let i = 0; i < n; i++) if (rand() < 0.5) left++;
    if (left >= 4 && n - left >= 4) return left;
  }
  return Math.floor(n / 2);
}
function computeChange(start, left) {
  const right = start - left;
  const remLeft = mod4(left);
  const remRight = mod4(right - 1); // 挂一取自右堆
  const removed = 1 + remLeft + remRight;
  return { start, left, right, remLeft, remRight, removed, remaining: start - removed };
}
function dayanLineDetail(rand) {
  rand = rand || Math.random;
  let start = 49;
  const changes = [];
  for (let c = 0; c < 3; c++) {
    const left = splitStalks(start, rand);
    const ch = computeChange(start, left);
    changes.push(ch);
    start = ch.remaining;
  }
  return { value: start / 4, remaining: start, changes };
}
function dayanCastSix(rand) {
  const vals = [], details = [];
  for (let i = 0; i < 6; i++) {
    const d = dayanLineDetail(rand);
    vals.push(d.value);
    details.push(d);
  }
  return { vals, details };
}
// 铜钱真实三枚概率：三枚背(1/8)=老阳9、两背一字(3/8)=少阴8、一字两背(3/8)=少阳7、三字(1/8)=老阴6
function coinCastSix(rand) {
  rand = rand || Math.random;
  const vals = [];
  for (let i = 0; i < 6; i++) {
    let back = 0;
    for (let c = 0; c < 3; c++) if (rand() < 0.5) back++;
    vals.push(6 + back);
  }
  return vals;
}

function tendOf(t) {
  if (t === '宜主动') return { cls: 'good', txt: t };
  if (t === '宜谨慎') return { cls: 'warn', txt: t };
  if (t === '宜速决' || t === '宜等待') return { cls: 'wait', txt: t };
  if (t === '不可用') return { cls: 'na', txt: t };
  return { cls: 'calm', txt: t || '宜观察' };
}

/* ---------------- 共用 HTML 积木 ---------------- */
function listItems(items, emptyText) {
  const u = uniq(items);
  if (!u.length) return '<li class="xp-empty">' + esc(emptyText || '本盘未见特别突出的此类信号') + '</li>';
  return u.map(s => '<li>' + esc(s) + '</li>').join('');
}
function duoHTML(opps, risks, oppNote, riskNote) {
  return '<section class="xp-sec xp-duo-sec">' +
    '<div class="xp-sec-h"><h4>对这件事，什么帮你、什么卡你</h4><span>只列本盘实际出现的信号，不拿通用口诀凑数</span></div>' +
    '<div class="xp-duo">' +
      '<div class="xp-card xp-opp"><div class="xp-card-h"><b>可借的力 · 有利条件</b>' + (oppNote ? '<span>' + esc(oppNote) + '</span>' : '') + '</div>' +
        '<ul>' + listItems(opps, '这一局里明显的“顺风”信号不多，结果更取决于人为把条件做实') + '</ul></div>' +
      '<div class="xp-card xp-risk"><div class="xp-card-h"><b>要防的坎 · 风险阻力</b>' + (riskNote ? '<span>' + esc(riskNote) + '</span>' : '') + '</div>' +
        '<ul>' + listItems(risks, '未见特别尖锐的阻力信号，但仍需结合现实信息核验') + '</ul></div>' +
    '</div></section>';
}
function actionHTML(p, firstStep) {
  const doAct = uniq(p && p.doAct).slice(0, 4);
  const dontAct = uniq(p && p.dontAct).slice(0, 4);
  return '<section class="xp-sec">' +
    '<div class="xp-sec-h"><h4>落到行动上：宜与忌</h4><span>盘给视角，选择在你</span></div>' +
    (firstStep ? '<div class="xp-first-step"><span class="xp-fs-k">建议的第一步</span><p>' + esc(firstStep) + '</p></div>' : '') +
    '<div class="acts xp-acts">' +
      '<div class="act-col do"><h4>宜</h4><ul>' + (doAct.length ? doAct : ['先把已知信息列清楚']).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' +
      '<div class="act-col dont"><h4>忌</h4><ul>' + (dontAct.length ? dontAct : ['在信息不全时一次性押到底']).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' +
    '</div></section>';
}
function watchHTML(p, extraSignals) {
  const sigs = uniq(extraSignals && extraSignals.length ? extraSignals : (p && p.signals)).filter(s => !/^(以|参考|看|宜).{0,10}(定|为)$/.test(s)).slice(0, 5);
  const days = (p && Number(p.reviewDays)) || 0;
  return '<section class="xp-sec xp-watch">' +
    '<div class="xp-sec-h"><h4>接下来观察什么、什么时候回看</h4></div>' +
    (p && p.env ? '<p class="xp-env"><b>处境背景：</b>' + esc(p.env) + '</p>' : '') +
    (sigs.length ? '<div class="signals xp-signals">' + sigs.map(s => '<div class="signal"><span class="sig-k">观察</span><span>' + esc(s) + '</span></div>').join('') + '</div>' : '') +
    (days ? '<p class="xp-review-hint">建议 <b>' + days + ' 天</b>左右回看一次：不是只核对一句吉凶，而是看「事情实际怎么走的、当时哪个信号看对了或看漏了」。' +
      '<a class="link-btn" href="#/history">去复盘列表 ›</a></p>' : '') +
    '</section>';
}
function origHTML(p, extraRisks) {
  if (!p) return '';
  return '<details class="xp-orig"><summary>对照引擎原始断语与通用场景口诀</summary>' +
    '<div class="xp-orig-body"><p class="xp-orig-state">' + esc(p.state || '') + '</p>' +
    '<p class="xp-orig-note">下面是引擎按问题类型给到的通用口诀，<b>不一定都在本盘触发</b>；上文「有利 / 风险」已按本盘实际盘面逐项核对：</p>' +
    '<div class="xp-orig-cols"><div><b>通用有利口诀</b><ul>' + listItems(p.opps, '无') + '</ul></div>' +
    '<div><b>通用风险口诀</b><ul>' + listItems((p.risks || []).concat(extraRisks || []), '无') + '</ul></div></div></div></details>';
}
function glossaryHTML(pairs) {
  const list = [];
  const seen = {};
  pairs.forEach(([k, v]) => { if (k && v && !seen[k]) { seen[k] = 1; list.push([k, v]); } });
  if (!list.length) return '';
  return '<details class="xp-glossary"><summary>术语看不懂？点开看白话小词典（' + list.length + ' 词）</summary>' +
    '<dl>' + list.map(([k, v]) => '<dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd>').join('') + '</dl></details>';
}
function flowHTML(cards, foot) {
  return '<div class="xp-flow">' + cards.map((c, i) =>
    (i ? '<span class="xp-flow-arrow" aria-hidden="true">→</span>' : '') +
    '<div class="xp-flow-card' + (c.cls ? ' ' + c.cls : '') + '"><div class="xf-step">' + esc(c.k) + '</div>' +
    '<div class="xf-main">' + c.main + '</div>' +
    '<div class="xf-sub">' + c.sub + '</div></div>').join('') + '</div>' +
    (foot ? '<p class="xp-flow-foot">' + esc(foot) + '</p>' : '');
}

/* ---------------- 1. 大六壬 ---------------- */
function renderLiuren(comp, opts) {
  const ke = comp.ke;
  const p = comp.plain || {};
  const qType = (opts && opts.qType) || (ke && ke.questionType) || '你问的这件事';
  const Z = (typeof Lunar !== 'undefined' && Lunar.ZHI) || ZHI;
  const tjJi = (typeof DaLiuRen !== 'undefined' && DaLiuRen.TJ_JI) || {};
  const tjScore = t => (typeof tjJi[t] === 'number' ? tjJi[t] : ((TJ_MEAN[t] && TJ_MEAN[t].ji === '吉') ? 1 : -1));
  const tjMean = t => TJ_MEAN[t] || { short: t, note: '' };

  const sc = ke.sanChuan || {};
  const rawChs = [sc.chu, sc.zhong, sc.mo].filter(Boolean);
  const roles = ['事情的开头与起因', '推进过程与中途变化', '最后的落点与收束'];
  const chs = rawChs.map((c, i) => ({
    label: ['初传', '中传', '末传'][i], role: roles[i], c,
    wx: c.wx || WX_ZHI[c.zhi] || '',
    tj: c.tj || '',
    score: tjScore(c.tj),
    kong: !!(c.isKong || ke.kongWang.includes(c.idx)),
    idx: c.idx
  }));

  const flow = flowHTML(chs.map(ch => ({
    k: ch.label + ' · ' + ch.role.split('与')[0],
    cls: ch.kong ? 'is-kong' : (ch.score > 0 ? 'is-good' : ch.score < 0 ? 'is-bad' : ''),
    main: '<b>' + esc(ch.c.zhi) + '</b><span>' + esc(ch.tj) + '</span>',
    sub: esc(ch.wx) + (ch.kong ? ' · <i class="xp-badge warn">空亡</i>' : '') +
      (ch.score > 0 ? ' · <i class="xp-badge good">吉将</i>' : ch.score < 0 ? ' · <i class="xp-badge bad">凶将</i>' : ' · 平')
  })), '读法：从左往右看事情怎么起步、中途怎么变、最后停在哪。天将修饰这一支的“性质”，地支的五行生克决定环节之间是助推还是牵制。');

  // 生克链
  const links = [];
  for (let i = 0; i < chs.length - 1; i++) {
    const a = chs[i], b = chs[i + 1];
    const r = wxRel(a.wx, b.wx);
    if (r === '我生') links.push(a.label + '生' + b.label + '（' + a.wx + '生' + b.wx + '，前段推动后段）');
    else if (r === '我克') links.push(a.label + '克' + b.label + '（' + a.wx + '克' + b.wx + '，后段受前段压制）');
    else if (r === '克我') links.push(b.label + '克' + a.label + '（' + b.wx + '克' + a.wx + '，后段反过来消耗前段）');
    else if (r === '生我') links.push(b.label + '生' + a.label + '（' + b.wx + '生' + a.wx + '，后段回头生助前段）');
  }

  const lead = [];
  if (ke.isFuYin) lead.push('这一课是伏吟课（天盘与地盘重叠不动），传统上主停滞、闷住、原地打转：事情不是没人想推，而是惯性很大，硬推费力。');
  else if (ke.isFanYin) lead.push('这一课是返吟课（天盘与地盘相冲），传统上主反复与变动：计划容易来回改、旧事重来，定下来的事别当成铁板一块。');
  else lead.push('这一课以「' + (sc.method || '四课发用') + '」发用，说明局面还在动，事情由具体矛盾被引出来，重点看三传能不能把势头接得住。');

  const seg = chs.map(ch => {
    const st = ch.kong ? '逢旬空（虚位未实）' : (ch.score > 0 ? '乘吉将' + ch.tj : ch.score < 0 ? '乘' + ch.tj + '（压力/阻力象）' : '乘' + ch.tj);
    return ch.label + ch.c.zhi + st;
  });
  lead.push('三传走法是：' + seg.join(' → ') + '。' +
    (chs[0] && chs[2] && chs[0].c.idx === chs[2].c.idx ? '特别注意末传回到了初传，容易绕一圈回到原点、问题反复出现。' : ''));

  // 类神
  let lsNote = '', lsGood = null, lsRisk = null;
  const lsShen = Number(ke.leishenShen);
  if (ke.leishenName && Number.isFinite(lsShen)) {
    const lsKong = ke.kongWang.includes(lsShen);
    const lsTJ = ke.tjByShen ? ke.tjByShen[lsShen] : '';
    const lsScore = lsTJ ? tjScore(lsTJ) : 0;
    lsNote = '问「' + qType + '」在这一课里的着眼点（类神「' + ke.leishenName + '」）落在 ' + Z[lsShen] + (lsTJ ? '，乘' + lsTJ : '') + '：' +
      (lsKong ? '它落进了旬空位——你关心的这个核心条件眼下还没坐实，像是“名字有了、东西没到”，先核实再谈下一步。'
        : lsScore > 0 ? '它不落空又乘吉将，这个着眼点本身有支撑，是可以顺着发力的抓手。'
        : lsScore < 0 ? '它不落空但乘凶将（' + lsTJ + '），说明它真实存在，只是带着明显阻力或问题色彩，要正面处理而不是绕开。'
        : '它不落空，代表这个着力点相对实在。');
    if (lsKong) lsRisk = '类神「' + ke.leishenName + '」落空亡：问题最关心的那个核心点眼下虚而不实';
    else if (lsScore > 0) lsGood = '类神「' + ke.leishenName + '」乘吉将' + lsTJ + '且不落空：核心着眼点有助力';
  }

  // 真实有利与风险
  const opps = [], risks = [];
  chs.forEach(ch => {
    const m = tjMean(ch.tj);
    if (ch.kong) {
      risks.push(ch.label + '「' + ch.c.zhi + '」落空亡：' +
        (ch.label === '初传' ? '开端的条件、承诺或消息容易没着落，起步时看着热闹但未必算数' :
          ch.label === '中传' ? '推进到中途容易断档、变方案，或者中间环节“说了等于没说”' :
          '收尾阶段容易差最后一口气，事先以为会有的结果落不到实处'));
    } else if (ch.score > 0) {
      opps.push(ch.label + '乘吉将「' + ch.tj + '」：' + m.short + '——' + m.note);
    } else if (ch.score < 0) {
      risks.push(ch.label + '乘「' + ch.tj + '」：' + m.note);
    }
  });
  if (chs.length >= 2) {
    const allSheng = chs.slice(0, -1).every((a, i) => SHENG[a.wx] === chs[i + 1].wx);
    if (allSheng) opps.unshift('三传递生（' + chs.map(c => c.wx).join('→') + '）：环节之间一个接一个地输送助力，气脉顺');
    const hasKe = links.filter(x => x.includes('克')).length;
    if (hasKe) risks.push('三传环节有相克牵制：' + links.filter(x => x.includes('克')).join('；') + '，前一步做法可能卡住下一步');
  }
  if (ke.isFanYin) risks.push('课体返吟：环境和心态都容易摇摆，定了又改、改了又定，重大决定宜留缓冲期');
  if (ke.isFuYin) risks.push('课体伏吟：容易陷入拖延与内耗，等待本身不会自动带来转机，得找一个具体的突破口');
  if (lsGood) opps.push(lsGood);
  if (lsRisk) risks.unshift(lsRisk);

  // 神煞驿马
  const yima = ke.shenSha && ke.shenSha.yima;
  let yimaNote = '';
  if (yima) {
    const ymIdx = Z.indexOf(yima);
    const inChuan = ymIdx >= 0 && chs.some(ch => ch.idx === ymIdx);
    yimaNote = '驿马在' + yima + (inChuan ? '，且进入三传——传统上主变动加速、奔走流动或位置调整的信号更强。' : '，未入三传——变动的引子存在，但还没成为主线。');
    if (inChuan) opps.push('驿马（' + yima + '）入传：事情有流动起来的动力，适合用主动跑动、沟通来带动僵局');
  }

  const firstStep = (() => {
    if (lsRisk || chs.some(c => c.kong && (c.label === '初传' || c.label === '末传')))
      return '把别人给你的口头说法先列成“已确认 / 待核实”两栏，只就已确认的部分做下一步承诺，别替没兑现的条件买单。';
    if (ke.isFanYin) return '先写一个最小可执行的版本并留出改的空间，约定好复盘节点再决定是否加大投入，别一次押死。';
    if (ke.isFuYin) return '别等局面自己松口：找出卡住最久的那个环节，主动约一次直接的沟通或换一个切入点去敲它。';
    return '顺着类神（' + (ke.leishenName || '三传') + '）对应的现实对象，先去核实一条最关键的信息，再决定推进力度。';
  })();

  const opNote = opps.length + ' 条真实触发';
  const rpNote = risks.length + ' 条真实触发';
  let html = '';
  html += '<section class="xp-sec xp-lead-sec"><div class="xp-sec-h"><h4>一句话说清这课在讲什么</h4><span>先看白话，再看依据</span></div>' +
    '<div class="xp-lead">' + lead.map(s => '<p>' + esc(s) + '</p>').join('') + (lsNote ? '<p class="xp-lead-focus"><b>对着你问的事看：</b>' + esc(lsNote) + '</p>' : '') + '</div></section>';

  html += '<section class="xp-sec"><div class="xp-sec-h"><h4>事情的三段走势（三传）</h4><span>发用方式：' + esc(sc.method || '—') + '</span></div>' +
    flow + '</section>';

  html += '<section class="xp-sec"><div class="xp-sec-h"><h4>这课是怎么排出来、怎么读出来的</h4><span>点击上方 3D 盘的地支也能查</span></div>' +
    '<div class="xp-why-grid">' +
      whyCard('① 月将加时转天盘', '月将 ' + ke.yueJiang.zhi + '（' + ke.yueJiang.wx + '）加到占时 ' + ke.zhanShi.zhi + ' 上，天地盘相差 ' + ke.offset + ' 宫。',
        '地盘十二支像桌子一样不动，天盘像圆盘一样转过去。点击盘中任一支，就能看到“哪支天盘加在哪支地盘上”。') +
      whyCard('② 昼夜贵人定十二天将', '日干为 ' + ke.dayGan + '，用' + (ke.guiRen && ke.guiRen.label || '贵人') + '，贵人在 ' + (ke.guiRen && ke.guiRen.zhi) + '，乘天盘 ' + (ke.guiRen && ke.guiRen.chengShen) + '。',
        '十二天将（贵人、螣蛇、朱雀…）像十二种“做事的风格与气场”，谁乘在哪一支上，就给那一支涂上什么色彩。') +
      whyCard('③ 四课看双方上下关系', arr(ke.lessons).map((l, i) => '第' + (i + 1) + '课 ' + Z[l.up] + '/' + l.downLabel).join('，') + '。',
        '第一课看日干（你自己）头上的状态，第三课看日支（对方或事情环境）头上的状态；课与课之间的克制关系决定从哪一传发用。') +
      whyCard('④ 空亡与课体定虚实', '本旬空亡：' + ke.kongWang.map(i => Z[i]).join('、') + (ke.geju && ke.geju.length ? '；课体：' + ke.geju.join('、') : '') + '。',
        '空亡（旬空）不是“永远不成”，而是“这一旬里还没填实、位置空着”——常对应没落地、没答复、条件未齐，出了空旬或补上条件再看。') +
    '</div>' + (yimaNote ? '<p class="xp-inline-note">' + esc(yimaNote) + '</p>' : '') + '</section>';

  html += duoHTML(opps, risks, opNote, rpNote);
  html += actionHTML(p, firstStep);
  const lrStageHints = ['事情开端（消息、邀约、起步条件）', '中途推进（对接、磨合与执行）', '最终收尾（结果、交付与兑现）'];
  const lrSigs = chs.map((ch, ci) => {
    const st = lrStageHints[ci] || ch.role;
    const basis = '盘面依据：' + ch.label + ch.c.zhi + '乘' + ch.tj + (ch.kong ? '、逢空亡' : '');
    if (ch.kong) return '看「' + st + '」有没有听着热闹、实际却没下文：迟迟拿不出凭据或成果，就是空而未实（' + basis + '）。';
    const m = tjMean(ch.tj);
    if (ch.score > 0) return '看「' + st + '」是否有人主动帮忙、对接变顺：出现这类助力，就是吉将「' + ch.tj + '」在起作用（' + basis + '）。';
    if (ch.score < 0) return '看「' + st + '」有没有出现「' + m.short + '」的情况：' + m.note + '（' + basis + '）。';
    return '看「' + st + '」的实际动向：重点盯与「' + ch.c.zhi + '」相关的人或消息有没有推进（' + basis + '）。';
  });
  if (ke.leishenName && Number.isFinite(lsShen)) {
    const lsKongW = ke.kongWang.includes(lsShen);
    const lsTJW = ke.tjByShen ? ke.tjByShen[lsShen] : '';
    lrSigs.push('你最关心的「' + ke.leishenName + '」何时有着落：' +
      (lsKongW ? '盯它何时补上明确凭据（书面确认、定金或确定排期）——没拿到之前都算还没坐实。' :
        lsTJW ? '盯「' + tjMean(lsTJW).short + '」所代表的具体人事动向有没有出现（目前乘' + lsTJW + '）。' :
        '盯对应的人或条件是否给出实质反馈（类神在' + Z[lsShen] + '）。'));
  }
  html += watchHTML(p, lrSigs);
  html += origHTML(p);
  html += glossaryHTML([
    ['月将加时', '把当月月将放到占时地支的位置上，天盘其余地支随之顺转，得出天地盘上下对应。'],
    ['四课', '日干与其上神为第一、二课，日支与其上神为第三、四课，用来观察我与对方的处境与矛盾。'],
    ['三传（初/中/末传）', '从四课矛盾中按规则取出三个地支，分别代表事情的开端、发展与结局。'],
    ['发用', '三传里最先被取出的“初传”叫发用，代表事情从哪里被触发。发用规则名如' + (sc.method || '') + '。'],
    ['天将', '加在天盘十二支上的十二位神将（贵、蛇、雀、合、勾、龙、空、虎、常、玄、阴、后），用来判断该支的性质偏向。'],
    ['旬空（空亡）', '十天干配十二地支，每旬总有两个地支轮空，叫旬空。象征尚未落实、暂时缺位，不是永久无效。'],
    ['类神', '针对所问主题找的代表符号（例如问贵人看贵人、问出行看驿马等），帮助把泛化的盘面聚焦到你的具体问题。'],
    ['伏吟 / 返吟', '伏吟是天盘与地盘完全重合（主静守不动）；返吟是天盘与地盘相冲（主动荡反复）。']
  ]);
  return html;
}
function whyCard(title, fact, explain) {
  return '<div class="xp-why-card"><h5>' + esc(title) + '</h5><p class="xw-fact">' + esc(fact) + '</p><p class="xw-why">' + esc(explain) + '</p></div>';
}

/* ---------------- 六爻 / 大衍筮法共用 ---------------- */
function renderLiuYaoFamily(name, comp, opts) {
  const r = comp.result || {};
  const p = comp.plain || {};
  const isDayan = name === '大衍筮法';
  const qType = (opts && opts.qType) || r.topic || r.questionType || '其他';
  const yaos = arr(r.yaos);
  const ben = r.benGua || '—';
  const bian = typeof r.bianGua === 'string' ? r.bianGua : (r.bianGua && r.bianGua.name) || ben;
  const movingPos = arr(r.dongPositions && r.dongPositions.length ? r.dongPositions : yaos.map((y, i) => y.dong ? i + 1 : 0).filter(Boolean));
  const dongCount = movingPos.length;
  const kongList = Array.isArray(r.kongWang) ? r.kongWang : String(r.kongWang || '').split(/[,，\s]+/).filter(Boolean);
  const yuePoZhi = (r.yuePo && r.yuePo.zhi) || '';
  // 月建支 = 月破支之冲
  let yueJianZhi = '';
  for (const z of ZHI) if (CHONG[z] === yuePoZhi) yueJianZhi = z;
  const dayGz = r.dayGz || '';
  const dayZhi = dayGz.slice(1, 2);
  const dayWx = WX_ZHI[dayZhi] || r.dayZhiWx || '';
  const yueWx = WX_ZHI[yueJianZhi] || '';

  const yong = r.yongShen || {};
  const yongName = yong.target || '用神';
  const yongDesc = yong.desc || '';
  // 引擎在用神伏藏时会把 yongShen.yao 兜底成世爻（found=false），必须核对 found 与六亲，不能把世爻冒充用神
  const isSpecialYong = yongName === '世爻' || yongName === '应爻';
  let ys = null;
  if (yong.found === false) ys = null;
  else if (isSpecialYong) ys = yong.yao || (yongName === '世爻' ? yaos.find(y => y.isShi) : yaos.find(y => y.isYing)) || null;
  else {
    const cand = yong.yao && yong.yao.liuQin === yongName ? yong.yao : yaos.find(y => y.liuQin === yongName);
    ys = cand || null;
  }
  const yongLabel = yongName === '世爻' ? '世爻（代表你自己）' : yongName === '应爻' ? '应爻（代表对方/所问之事）' : '「' + yongName + '」';
  const ysKong = ys ? kongList.includes(ys.zhi) : false;
  const ysPo = ys && yuePoZhi ? ys.zhi === yuePoZhi : false;
  const ysWx = ys ? (ys.zhiWx || WX_ZHI[ys.zhi] || '') : '';
  const ysDong = ys ? !!ys.dong : false;

  // 用神伏藏（明爻里没有该六亲）
  const fuMatch = !ys && !isSpecialYong ? (arr(r.fuShen).find(f => f.liuQin === yongName || f.fuLiuQin === yongName) || null) : null;

  // 动爻生克用神
  const shengYong = [], keYong = [];
  if (ysWx) {
    yaos.forEach((y, i) => {
      if (!y.dong) return;
      const w = y.zhiWx || WX_ZHI[y.zhi] || '';
      if (SHENG[w] === ysWx) shengYong.push(i + 1);
      if (KE[w] === ysWx) keYong.push(i + 1);
    });
  }

  // 世应
  const shiY = yaos[Number(r.shiLine) - 1] || yaos.find(y => y.isShi);
  const yingY = yaos[Number(r.yingLine) - 1] || yaos.find(y => y.isYing);
  let shiYingTxt = '', syGood = false, syBad = false;
  if (shiY && yingY) {
    const sZ = shiY.zhi, yZ = yingY.zhi, sW = shiY.zhiWx || WX_ZHI[sZ], yW = yingY.zhiWx || WX_ZHI[yZ];
    if (CHONG[sZ] === yZ) { shiYingTxt = '世应相冲：你（世爻）与对方或所问环境（应爻）节奏相冲，容易各执己见、方向顶牛'; syBad = true; }
    else if (HE6[sZ] === yZ) { shiYingTxt = '世应相合：你与对方有合意、能谈拢，关系或合作有黏合的基础'; syGood = true; }
    else if (SHENG[yW] === sW) { shiYingTxt = '应爻生世爻：外部环境或对方对你有配合、滋养之意'; syGood = true; }
    else if (SHENG[sW] === yW) { shiYingTxt = '世爻生应爻：需要你去迁就、付出或主动推动对方，你会比较耗神'; }
    else if (KE[yW] === sW) { shiYingTxt = '应爻克世爻：对方或外部条件对你形成约束和压力'; syBad = true; }
    else if (KE[sW] === yW) { shiYingTxt = '世爻克应爻：你这边占主动、能制约局面，但要费自己的力气'; }
    else { shiYingTxt = '世应比和：双方立场或处境相近，沟通成本低，但缺少外力打破平衡'; }
  }

  const lead = [];
  lead.push('本卦「' + ben + '」' + (bian && bian !== ben ? '，变卦「' + bian + '」' : '（无变卦）') + '。本卦说的是眼下的局面：' + (GUA_HINT[ben] || '看具体爻象变化') + '。');
  if (!dongCount) lead.push('这一卦六爻安静（没有动爻），说明局面惯性大、暂时处于守稳状态，变化不会自己很快发生。');
  else if (dongCount === 1) lead.push('只有第 ' + movingPos[0] + ' 爻发动，变化的焦点很集中：整件事的转折点就藏在第 ' + movingPos[0] + ' 爻所代表的阶段或因素里。');
  else lead.push('共有 ' + dongCount + ' 个爻在动（第 ' + movingPos.join('、') + ' 爻），说明牵动面比较广、变量多，局面还在调整中，没有完全定型。');
  if (bian && bian !== ben) lead.push('变卦指向后续可能的走向——「' + bian + '」：' + (GUA_HINT[bian] || '') + '。注意：这是“照当前惯性发展下去”的参考方向，不是注定结局。');

  // 用神白话
  let ysStateTxt = '', ysStatusTag = [];
  if (ys) {
    const relDay = wxRel(dayWx, ysWx);
    const dayPart = relDay === '生我' ? '得到日辰（' + dayGz + '）生扶，眼下时机对它有帮助'
      : relDay === '我克' ? '它克日辰（我克为财），对当下节奏有掌控力'
      : relDay === '我生' ? '它去生日辰，需要消耗自己去适应外部环境'
      : relDay === '克我' ? '受到日辰（' + dayGz + '）克制，当下外部环境对它不利' : '与日辰五行比和，能得当下环境同气相助';
    const relYue = wxRel(yueWx, ysWx);
    const yuePart = yueWx ? (relYue === '生我' ? '，月令生它（大环境有助力）' : relYue === '克我' ? '，但受月令克制（大环境压力大）' : relYue === '比和' ? '，且与月令比和（得月令之气）' : '') : '';
    ysStateTxt = '你问「' + qType + '」，这一体系以' + yongLabel + '为核心用神（' + (yongDesc || '看所问事项对应的符号') + '）。它在卦中位于第 ' + (ys.idx || (yaos.indexOf(ys) + 1)) + ' 爻，临「' + ys.liuQin + ' ' + ys.gz + '」（五行属' + ysWx + '）：' +
      (ysDong ? '它本身发动，说明你关心的这件事正在起变化' : '它安静不动，表示它的状态相对稳定、在等外力触发') +
      '；' + dayPart + yuePart + '。';
    if (ysKong) ysStatusTag.push('旬空');
    if (ysPo) ysStatusTag.push('月破');
    if (ysDong) ysStatusTag.push('发动');
  } else {
    ysStateTxt = '你问「' + qType + '」，这一体系以' + yongLabel + '为用神，但明面上的六个爻里没有直接出现「' + yongName + '」这个六亲（术语叫“用神不现”或“用神伏藏”）。' +
      (fuMatch ? '它伏在第 ' + fuMatch.hostPosition + ' 爻之下（伏神 ' + fuMatch.liuQin + ' ' + fuMatch.naJia + '），象意是条件还藏在台面下、没摆到明面上，要靠外部引动或时间带出来；这时不能直接拿世爻或别的爻顶替它下结论。' : '说明眼下明面上的抓手不足，先补齐现实信息再判断。');
  }
  if (ysStateTxt) lead.push(ysStateTxt);

  const opps = [], risks = [];
  if (ys) {
    if (!ysKong && !ysPo) opps.push('用神「' + ys.liuQin + ' ' + ys.gz + '」不空不破：核心着眼点不虚不破，具备讨论和推进的基础');
    if (ysDong && !ysKong) opps.push('用神发动而不落空：你关心的事情本身有动起来、往前走的动力');
    if (SHENG[dayWx] === ysWx) opps.push('日辰（' + dayGz + '）生用神：当下的时间窗口与外部条件对这件事有扶助');
    if (SHENG[yueWx] === ysWx || yueWx === ysWx) opps.push('月令（' + yueJianZhi + '）生扶用神：本阶段的大环境趋势给它加了分');
    if (shengYong.length) opps.push('第 ' + shengYong.join('、') + ' 爻发动生助用神：盘里有其他因素在给它输送资源或助力');
    if (ysKong) risks.push('用神逢旬空（' + ys.zhi + '）：你关心的这件事眼下还没“填实”——可能是条件没到位、承诺未兑现或时机未到；' +
      (ysDong ? '好在它在动（动不为真空），关键看出空填实后能不能落到实处' : '静爻逢空更偏等待，别急着把它当成已经到手的结果'));
    if (ysPo) risks.push('用神逢月破（' + ys.zhi + ' 被月建 ' + yueJianZhi + ' 冲）：本月内大环境对它冲击明显，硬推容易受挫，宜避开锋芒或等时令转换');
    if (KE[dayWx] === ysWx) risks.push('日辰克用神：当下时机与节奏对这件事有压制，逆势硬来事倍功半');
    if (keYong.length) risks.push('第 ' + keYong.join('、') + ' 爻发动克用神：盘面里有具体因素正在消耗、阻碍你关心的事，要先处理那个因素');
  }
  if (shiY) {
    if (kongList.includes(shiY.zhi)) risks.push('世爻（代表你自己）逢旬空：自己心里还没拿定主意，或手里的筹码没落实，先稳住自己再谈条件');
    if (yuePoZhi && shiY.zhi === yuePoZhi) risks.push('世爻逢月破：你当前的处境或状态正受大环境冲击，不宜在疲惫或被动时做大决定');
  }
  if (syGood) opps.push(shiYingTxt);
  if (syBad) risks.push(shiYingTxt);
  if (dongCount >= 4) risks.push('六爻有 ' + dongCount + ' 爻同动：盘面太乱、变量互相打架，任何单一方向都容易变，先收缩战线、分清主次');
  const fullSanHe = arr(r.sanHe).filter(s => arr(s.match).length >= 3);
  const halfSanHe = arr(r.sanHe).filter(s => arr(s.match).length === 2);
  if (fullSanHe.length) opps.push('三支俱全的三合局（' + fullSanHe.map(s => s.name + '：第' + arr(s.lines).join('、') + '爻').join('；') + '）：传统上主多方力量聚合，利于搭伙协作、把分散资源拧成一股');
  if (halfSanHe.length) opps.push('两组「半合」小苗头（' + halfSanHe.map(s => {
    const key = String(s.name || '').slice(0, 3);
    const miss = [0, 1, 2].map(i => key[i]).find(z => z && !s.match.includes(z)) || '另一支';
    return s.match.join('、') + '两支半合' + (s.wx || '') + '局（尚缺「' + miss + '」支）';
  }).join('；') + '）：有聚拢的迹象但三支未齐，只能算潜在助力，不能当成已经成局');
  if (arr(r.liuHe).length) opps.push('爻间两支六合（' + arr(r.liuHe).slice(0, 3).map(s => s.name + '（第' + arr(s.lines).join('、') + '爻）').join('、') + '）：对应位置之间有相合相牵的关系，推进时可借力相关方协调');

  // 六爻明细表
  const yn = ['初爻', '二爻', '三爻', '四爻', '五爻', '上爻'];
  let yaoTable = '<div class="xp-table-wrap"><table class="xp-yao-table"><thead><tr><th>爻位</th><th>六亲干支</th><th>六神</th><th>标记</th><th>状态白话</th></tr></thead><tbody>';
  yaos.forEach((y, i) => {
    const tags = [];
    if (y.isShi) tags.push('世（我）');
    if (y.isYing) tags.push('应（对方）');
    if (y.dong) tags.push('动爻');
    const st = [];
    if (kongList.includes(y.zhi)) st.push('旬空（未落实）');
    if (yuePoZhi && y.zhi === yuePoZhi) st.push('月破（受月冲）');
    if (ys && y.idx === ys.idx) st.push('本问用神');
    yaoTable += '<tr class="' + (y.dong ? 'is-dong' : '') + '"><td>' + yn[i] + '<span class="xy-sub">' + (y.yang ? '阳爻' : '阴爻') + '</span></td>' +
      '<td><b>' + esc(y.liuQin + ' ' + y.gz) + '</b></td><td>' + esc(y.liuShou || '') + '</td>' +
      '<td>' + (tags.length ? tags.map(t => '<span class="xp-badge gold">' + esc(t) + '</span>').join('') : '<span class="xp-muted">静</span>') + '</td>' +
      '<td>' + (st.length ? esc(st.join('、')) : (y.dong ? '发动，事情在此处生变' : '平稳，维持原象')) + '</td></tr>';
  });
  yaoTable += '</tbody></table></div>';

  const firstStep = (() => {
    if (!ys) return '先找“还没摆到台面上”的关键条件：本问用神「' + yongName + '」伏藏未现，先弄清这件事缺的角色、文件或资源归谁管、何时能明确，别拿别的爻硬替它做决定。';
    if (ysKong) return '别急着为“还没兑现的条件”下注：先找到让用神出空填实的具体条件（谁拍板、哪天给准信、哪份文件落地），把模糊承诺变成有时间点的动作。';
    if (ysPo || (ys && KE[dayWx] === ysWx)) return '本月大环境对这一事项阻力偏大，先收缩投入做小规模验证，保留退路，等时令与外部条件转顺再加码。';
    if (keYong.length) return '先处理第 ' + keYong[0] + ' 爻对应的现实干扰因素（对照上表看它的六亲与六神：文书？竞争？口舌？），把最大的消耗源先拆掉再推主线。';
    if (!dongCount) return '局面安静，与其反复起卦问结果，不如主动做一个小范围试探动作，看外界怎么回应。';
    return '抓住用神与变卦的方向，先用一周时间推进一个可验证的小步骤，并记下你预期看到的信号。';
  })();

  const guaQuote = (label, gname) => {
    if (!gname) return '';
    const ci = GUA_CI[gname] || '';
    return '<div class="xp-gua-quote"><div class="xgq-k">' + esc(label) + '</div><div class="xgq-name">' + esc(gname) + '</div>' +
      (ci ? '<p class="xgq-ci">卦辞：' + esc(ci) + '</p>' : '') +
      '<p class="xgq-hint">' + esc(GUA_HINT[gname] || '') + '</p></div>';
  };

  let html = '';
  html += '<section class="xp-sec xp-lead-sec"><div class="xp-sec-h"><h4>' + (isDayan ? '这卦蓍草成卦在讲什么' : '一句话说清这卦在讲什么') + '</h4><span>用神 · 动爻 · 旺衰，三层分开看</span></div>' +
    '<div class="xp-lead">' + lead.map(s => '<p>' + esc(s) + '</p>').join('') + '</div>' +
    '<div class="xp-gua-pair">' + guaQuote('本卦 · 当下处境', ben) + (bian && bian !== ben ? '<div class="xgp-arrow">→</div>' + guaQuote('变卦 · 趋势参考', bian) : '') + '</div></section>';

  html += '<section class="xp-sec"><div class="xp-sec-h"><h4>为什么这么断：四个关键看点</h4><span>问「' + esc(qType) + '」· ' + esc(yongDesc || yongName) + '</span></div>' +
    '<div class="xp-why-grid">' +
      whyCard('① 本卦与变卦（格局与方向）', ben + (bian && bian !== ben ? ' → ' + bian : '（静卦，无变卦）') + '；' + (dongCount ? '动爻在第 ' + movingPos.join('、') + ' 爻' : '六爻安静无动爻'), '本卦是现在的底子，动爻是正在起变化的位置，变卦是这些变化合起来指向的新样子。先看“变没变、变在哪”，再看吉凶。') +
      whyCard('② 用神（这件事看谁）', yongName + (ys ? '：第 ' + (ys.idx || (yaos.indexOf(ys) + 1)) + ' 爻临 ' + ys.liuQin + ' ' + ys.gz : '：伏藏未现（明六爻无此六亲）'), (ys ? (LIUQIN_MEAN[ys.liuQin] || '') + (yongDesc ? '；本问取它代表「' + yongName + '」' : '') : yongDesc || '用神是代表你所问核心事项的符号，问不同的事，用神就换人。') + '。') +
      whyCard('③ 日辰月令与空破（有没有力）', '日辰 ' + (dayGz || '—') + '；月破 ' + (yuePoZhi || '—') + '（月建 ' + (yueJianZhi || '—') + '）；旬空 ' + (kongList.join('') || '无'), '日月像天气与季节：得日月生扶叫有根，被克或逢月破叫不得时；旬空像“座位空着”，东西还没坐进来。') +
      whyCard('④ 世应与六亲（我与对方）', '世在第 ' + r.shiLine + ' 爻，应在第 ' + r.yingLine + ' 爻' + (shiY ? '（世临' + shiY.liuQin + '）' : ''), shiYingTxt || '世爻代表自己在这件事里的位置，应爻代表对方或事情的外部回应；六亲则标明每个位置扮演什么角色（父母主文书、官鬼主名分压力、妻财主资金、子孙主解法、兄弟主竞争）。') +
    '</div></section>';

  html += '<section class="xp-sec"><div class="xp-sec-h"><h4>六爻逐项核对</h4><span>与上方卦象一一对应（自下而上）</span></div>' + yaoTable +
    (arr(r.fuShen).length ? '<p class="xp-inline-note">伏神提示（明爻未现的六亲）：' + arr(r.fuShen).map(f => '第' + f.hostPosition + '爻下伏 ' + f.liuQin + ' ' + f.naJia).join('；') + '。</p>' : '') + '</section>';

  html += duoHTML(opps, risks, opps.length + ' 条本盘信号', risks.length + ' 条本盘信号');
  html += actionHTML(p, firstStep);
  const yaoPosRole = ['起步条件与基础', '内部落实与自身底气', '推进中的阻力与波折', '外部机会与门槛变动', '关键人物拍板与决策', '收尾结果与最终走向'];
  const yaoSigs = [];
  if (!ys) {
    yaoSigs.push('你问的「' + yongName + '」明面上还没现身：先确认核心对象或关键条件到底在哪（' + (fuMatch ? '用神伏在第' + fuMatch.hostPosition + '爻 ' + fuMatch.naJia + '下，得靠第' + fuMatch.hostPosition + '爻所代表的人/事把线牵出来' : '伏藏未现，眼下不容易直接抓到') + '）。');
  } else if (ysKong) {
    yaoSigs.push('用神「' + yongName + '」旬空（第' + (ys.idx || (yaos.indexOf(ys) + 1)) + '爻 ' + ys.gz + '）：眼下容易“名有了、东西没到”——盯什么时候拿到实质确认（签约、到账、明确排期），没坐实前别当成定局。');
  } else if (ysPo) {
    yaoSigs.push('用神「' + yongName + '」月破（第' + (ys.idx || (yaos.indexOf(ys) + 1)) + '爻 ' + ys.gz + '）：当前大环境或时令对它不利——先看硬伤（预算、档期、资格）补不补得上，再决定推不推。');
  } else {
    yaoSigs.push('用神「' + yongName + '」在第' + (ys.idx || (yaos.indexOf(ys) + 1)) + '爻（' + ys.liuQin + ' ' + ys.gz + '）：盯这类人或事项本身有没有给出正反馈——有起色通常先在它得生助的时段冒出来。');
  }
  if (dongCount) {
    yaoSigs.push('变化会先从哪一环冒出来：重点留意第' + movingPos.join('、') + '爻对应的事——' + movingPos.map(pp => '第' + pp + '爻主「' + (yaoPosRole[pp - 1] || '变化') + '」').join('、') + '，这些位置先动，再顺着看变卦方向。');
  } else {
    yaoSigs.push('这是静卦（六爻无动爻）：局内惯性大、自己闷头推很难改局——留意外部政策调整、对方态度转变或突发消息这类“外力”何时打破平衡。');
  }
  if (shiYingTxt) yaoSigs.push('你与对方的互动：' + shiYingTxt);
  html += watchHTML(p, yaoSigs);
  html += origHTML(p);
  const dayanGl = [
    ['大衍筮法', '《周易·系辞》所载揲蓍成卦法：用五十根蓍草，抽一不用以象太极，实取四十九根，经分二、挂一、揲四、归奇四步为一变，三变定一爻，十八变成一卦。'],
    ['四营（分二/挂一/揲四/归奇）', '分二：随机分成左右两堆（以象两仪）；挂一：从右堆抽一根挂在指间（以象三才）；揲四：左右分别四个一数（以象四时）；归奇：把余下的零头归拢（以象闰月）。'],
    ['老阳 / 少阳 / 少阴 / 老阴', '三变后余策 36、28、24、32 除以四得 9、7、8、6；9 老阳与 6 老阴为动爻，7 少阳与 8 少阴为静爻。蓍草概率：老阳 3/16、少阳 5/16、少阴 7/16、老阴 1/16（比铜钱法更易出变爻）。'],
    ['大衍与六爻纳甲', '蓍草与铜钱得出的是同样的四种爻（6/7/8/9）。蓍草成卦后同样装上天干地支与六亲来读，但动爻更活跃，所以更要看变卦走向。']
  ];
  const baseGl = [
    ['用神', '用神是这一问的核心代表。传统取法：问事业职务常看官鬼，问资金财利看妻财，问文书合同看父母，问健康解法看子孙等；本盘采用：' + (yongDesc || yongName) + '。'],
    ['动爻与变卦', '老阴（6）和老阳（9）为动爻，动则阴阳翻转，翻完之后的卦叫变卦。一个爻动焦点清，多个爻动变量多。'],
    ['世爻与应爻', '世爻代表求问者自己，应爻代表对方或所问之事的环境。世应之间的生、克、冲、合反映双方配合度。'],
    ['旬空（空亡）', '日柱所在旬中轮空的两个地支（本卦为' + (kongList.join('、') || '无') + '）。逢空多主眼下未落实、心里没底，出空或逢冲填实时再看。'],
    ['月破', '被当月月建地支冲开的爻（本月月破为' + (yuePoZhi || '无') + '）。月破之爻像被风吹透的窗，当月易受冲击、根基不稳。'],
    ['六亲与六神', '六亲（父母、兄弟、子孙、妻财、官鬼）按卦宫五行生克定，说明“是什么角色”；六神（青龙、朱雀、勾陈、螣蛇、白虎、玄武）按日干起，说明“带什么色彩”（如朱雀主口舌文书、玄武主暗昧）。']
  ];
  html += glossaryHTML((isDayan ? dayanGl : []).concat(baseGl));
  return html;
}

/* ---------------- 2. 奇门遁甲 ---------------- */
const Q_PALACE_SLOTS = { 9: 0, 2: 1, 7: 2, 6: 3, 1: 4, 8: 5, 3: 6, 4: 7 }; // 洛书数 → QimenScene PALACES 下标

function cleanStem(s) { return String(s || '').replace(/\s+/g, ''); }

function findGanPal(palaces, gan, xunshou) {
  let g = gan, subst = '';
  if (g === '甲') {
    const xs = String(xunshou || '');
    const yi = xs[xs.length - 1];
    if (yi && yi !== '甲') { subst = yi; g = yi; }
  }
  const clean = palaces.map(p => ({ p, tp: cleanStem(p.tianpan), bs: cleanStem(p.base) }));
  // 优先纯天盘干，其次寄宫干
  let hit = clean.find(x => x.tp.charAt(0) === g) || clean.find(x => x.tp.includes(g));
  return { pal: hit ? hit.p : null, useStem: g, subst };
}

function qimenPalacesInfo(comp) {
  const r = (comp && comp.result) || {};
  const palaces = arr(r.palaces);
  const info = r.info || {};
  const kong = String(info.kong || '').replace(/\s+/g, '');
  const isKongPal = num => {
    if (num === 5) return false;
    return PALACE_ZHI[num].some(z => kong.includes(z));
  };
  return { palaces, info, kong, isKongPal };
}

function qimenPalaceInfo(comp, num) {
  num = Number(num);
  const { palaces, info, kong, isKongPal } = qimenPalacesInfo(comp);
  const meta = PALACE_INFO[num] || PALACE_INFO[5];
  let p = palaces.find(x => Number(x.num) === num);
  const isCenter = num === 5;
  if (isCenter) p = palaces.find(x => Number(x.num) === 2) || p;
  if (!p) return { html: '<p>未找到该宫数据。</p>', slotIndex: null };

  const pNum = Number(p.num);
  const pMeta = PALACE_INFO[pNum] || meta;
  const tp = cleanStem(p.tianpan), bs = cleanStem(p.base);
  const starMean = STAR_MEAN[p.star] || '';
  const doorMean = DOOR_MEAN[p.gate] || '';
  const godMean = GOD_MEAN[p.god] || '';
  const godIsJi = /值符|太阴|六合|九地|九天/.test(p.god || '');
  const kongHere = isKongPal(pNum) || (isCenter && isKongPal(2));
  const relGatePal = p.gate ? wxRel(p.wx && p.wx.gate || '', pMeta.wx) : '';
  const menPo = relGatePal === '我克'; // 门五行克宫五行 = 门迫

  const tags = [];
  if (p.god === '值符' || (info.fu && p.star && info.fu.includes(p.star.replace('禽', '')) && p.god === '值符')) tags.push('值符临宫');
  if (p.gate === '值使' || (info.shi && p.gate && info.shi.includes(p.gate))) tags.push('值使所临');
  if (comp.result && comp.result.targetPal && Number(comp.result.targetPal.num) === pNum) tags.push('引擎用神宫');
  if (kongHere) tags.push('旬空宫');
  if (menPo) tags.push('门迫');

  let html = '<div class="sim-detail-k">' + (isCenter ? '中五宫（天禽寄坤二宫，以下按坤二宫同参）' : pNum + ' 宫 · ' + pMeta.gua + '宫（' + pMeta.dir + ' · 五行属' + pMeta.wx + '）') + '</div>';
  html += '<div class="sim-detail-tags">' + tags.map(t => '<span>' + esc(t) + '</span>').join('') + (PALACE_ZHI[pNum].length ? '<span>宫配地支：' + PALACE_ZHI[pNum].join('、') + '</span>' : '') + '</div>';
  html += '<dl class="sim-detail-kv">' +
    (p.gate ? '<dt>八门</dt><dd><b>' + esc(p.gate) + '</b>（' + esc(p.wx && p.wx.gate || '') + '）——' + esc(doorMean) + '</dd>' : '') +
    (p.star ? '<dt>九星</dt><dd><b>' + esc(p.star) + '</b>——' + esc(starMean || '天时与能力倾向') + '</dd>' : '') +
    (p.god ? '<dt>八神</dt><dd><b>' + esc(p.god) + '</b>——' + esc(godMean) + '</dd>' : '') +
    '<dt>奇仪</dt><dd>天盘干 <b>' + esc(tp || '—') + '</b> 加临地盘干 <b>' + esc(bs || '—') + '</b>' +
      (tp && bs ? '（' + esc(wxRelText(WX_GAN[tp[0]], WX_GAN[bs[0]], '天盘' + tp[0], '地盘' + bs[0]) || '干上组合') + '）' : '') +
      (p.anGan ? '；暗干 ' + esc(p.anGan) : '') + '</dd>' +
    (menPo ? '<dt>注意</dt><dd>' + esc(p.gate) + '五行属' + esc(p.wx.gate) + '，克本宫五行' + esc(pMeta.wx) + '，传统称「门迫」：这扇门的正面作用打折扣，有力使不出。</dd>' : '') +
    (kongHere ? '<dt>旬空</dt><dd>本宫地支（' + PALACE_ZHI[pNum].join('、') + '）落入本旬空亡「' + esc(kong) + '」，传统上主该宫力量暂时不实、有待填实。</dd>' : '') +
    '</dl>';
  return { html, slotIndex: isCenter ? null : (Q_PALACE_SLOTS[num] != null ? Q_PALACE_SLOTS[num] : null), palaceNum: pNum };
}

// 奇门关键宫位统一取法（解释与“盘面事实”共用，保证两处完全一致）
function qimenSummary(comp) {
  const r = (comp && comp.result) || {};
  const info = r.info || {};
  const { palaces, kong, isKongPal } = qimenPalacesInfo(comp);
  const xunshou = info.xunshou || '';
  const sz = info.siZhu || {};
  const dayGan = String(sz.day || '').charAt(0), timeGan = String(sz.time || '').charAt(0);
  const dInfo = findGanPal(palaces, dayGan, xunshou);
  const tInfo = findGanPal(palaces, timeGan, xunshou);
  const dayPal = dInfo.pal, timePal = tInfo.pal;
  const targetName = r.targetName || '值符';
  let tPal = null;
  if (targetName === '日干') tPal = dayPal;
  else if (targetName === '时干') tPal = timePal;
  else if (targetName === '值符') tPal = palaces.find(x => x.god === '值符') || null;
  else if (targetName.includes('门')) tPal = palaces.find(x => x.gate === targetName) || null;
  else if (targetName === '甲子戊') tPal = palaces.find(x => cleanStem(x.tianpan).charAt(0) === '戊' || cleanStem(x.base).charAt(0) === '戊') || null;
  else tPal = palaces.find(x => x.star === targetName || (targetName === '天芮' && x.star === '禽芮') || x.god === targetName || cleanStem(x.tianpan).includes(targetName)) || null;
  if (!tPal) tPal = r.targetPal || null;
  return {
    palaces, info, kong, isKongPal, dayGan, timeGan, dInfo, tInfo, dayPal, timePal, targetName, tPal,
    fu: String(info.fu || '').replace(/^值符：?/, ''), shi: String(info.shi || '').replace(/^值使：?/, ''),
    ju: info.ju || '', xunshou
  };
}

function renderQimen(comp, opts) {
  const r = comp.result || {};
  const p = comp.plain || {};
  const info = r.info || {};
  const qType = (opts && opts.qType) || r.questionType || '其他';
  const { palaces, kong, isKongPal } = qimenPalacesInfo(comp);
  const juStr = info.ju || '';
  const isYang = juStr.includes('阳');
  const jieqi = String(info.jieqi || '').replace(/^节气：?/, '');
  const fu = String(info.fu || '').replace(/^值符：?/, '');
  const shi = String(info.shi || '').replace(/^值使：?/, '');
  const xunshou = info.xunshou || '';
  const sz = info.siZhu || {};
  const dayGan = String(sz.day || '').charAt(0), timeGan = String(sz.time || '').charAt(0);

  const qs = qimenSummary(comp);
  const dInfo = qs.dInfo, tInfo = qs.tInfo, dayPal = qs.dayPal, timePal = qs.timePal, targetName = qs.targetName, tPal = qs.tPal;

  const tpNum = tPal ? Number(tPal.num) : 0;
  const tMeta = PALACE_INFO[tpNum] || PALACE_INFO[2];
  const dMeta = dayPal ? PALACE_INFO[Number(dayPal.num)] : null;
  const tKong = tPal ? (isKongPal(tpNum) || (tpNum === 5 && isKongPal(2))) : false;
  const tDoorWx = tPal && tPal.wx ? tPal.wx.gate : '';
  const tMenPo = tDoorWx && wxRel(tDoorWx, tMeta.wx) === '我克';

  // “我”（日干宫）与用神宫的生克
  let relCode = '', relLead = '';
  if (tPal && dMeta && tpNum !== Number(dayPal.num)) {
    const tW = tMeta.wx, dW = dMeta.wx, rr = wxRel(tW, dW);
    if (rr === '生我') { relCode = '事生我'; relLead = '用神宫生我宫（' + tW + '生' + dW + '，“事来生我”）——外部形势或事情本身对我有助力，顺着承接比硬推省力。'; }
    else if (rr === '我生') { relCode = '我生事'; relLead = '我宫生用神宫（' + dW + '生' + tW + '，“我去生事”）——事情不会自己完成，需要我持续投入精力和资源去推，有消耗但方向由我。'; }
    else if (rr === '克我') { relCode = '事克我'; relLead = '用神宫克我宫（' + tW + '克' + dW + '，“事来克我”）——事情本身给我带来压力与制约，硬碰硬容易被动，宜先化解压力源或借助第三方通关。'; }
    else if (rr === '我克') { relCode = '我克事'; relLead = '我宫克用神宫（' + dW + '克' + tW + '，“我能克事”）——主动权在我手里，我有能力压得住场面，但要靠自己出手去争取，不能干等。'; }
    else { relCode = '比和'; relLead = '我与用神宫五行比和（都属' + tW + '）——我与事情的频率相近、同气相求，容易得到同类人或志同道合者的呼应。'; }
  } else if (tPal && dPalSame(tPal, dayPal)) {
    relCode = '同宫'; relLead = '日干与用神同在一宫（同宫比和）——你与这件事绑得很紧，自身状态好坏直接决定事情的走向，没有置身事外这一说。';
  }

  // 三吉门位置
  const goodDoors = ['开门', '休门', '生门'].map(gn => {
    const gp = palaces.find(x => x.gate === gn);
    if (!gp) return null;
    const gm = PALACE_INFO[Number(gp.num)];
    const gk = isKongPal(Number(gp.num));
    return gn + '在 ' + gp.num + ' 宫（' + gm.gua + '宫·' + gm.dir + (gk ? '，逢空打折' : '') + '）：' + DOOR_MEAN[gn];
  }).filter(Boolean);

  const lead = [];
  lead.push('本局为「' + juStr + '」（' + jieqi + '）：' + (isYang ? '阳遁顺布六仪、逆布三奇，节气在冬至后一阳来复，格局整体主生发舒展。' : '阴遁逆布六仪、顺布三奇，节气在夏至后一阴始生，格局整体主收敛内守。') +
    '值符是 ' + (fu || '—') + '，值使是 ' + (shi || '—') + '。');
  if (tPal) {
    const parts = [];
    if (tPal.gate) parts.push('门见「' + tPal.gate + '」（' + (DOOR_MEAN[tPal.gate] || '').split('，')[0] + '）');
    if (tPal.star) parts.push('星临「' + tPal.star + '」（' + (STAR_MEAN[tPal.star] || '').split('，')[0] + '）');
    if (tPal.god) parts.push('神乘「' + tPal.god + '」（' + (GOD_MEAN[tPal.god] || '').split('，')[0] + '）');
    lead.push('问「' + qType + '」用神取「' + targetName + '」，落在 ' + tpNum + ' 宫（' + tMeta.gua + '宫·' + tMeta.dir + '），这一宫的配置是：' + parts.join('，') + '。' +
      (tKong ? '注意这一宫正逢旬空，力量打了折扣，好听的说法多、立等可取的东西少。' : '') +
      (tMenPo ? '而且「' + tPal.gate + '」克宫（门迫），这扇门本身的便利不容易顺畅发挥。' : ''));
  }
  if (relLead) lead.push('“我”（日干 ' + dayGan + ' 落 ' + (dayPal ? dayPal.num : '—') + ' 宫）与这件事的关系：' + relLead);

  const opps = [], risks = [];
  if (tPal) {
    if (/开门|休门|生门/.test(tPal.gate || '')) opps.push('用神宫得吉门「' + tPal.gate + '」：门代表事态的通道与机会口，吉门说明这事本身有一条走得通的正道');
    if (tPal.star && /天心|天任|天辅|天冲|天禽/.test(tPal.star)) opps.push('用神宫临吉星「' + tPal.star + '」：' + (STAR_MEAN[tPal.star] || ''));
    if (tPal.god && /值符|太阴|六合|九地|九天/.test(tPal.god)) opps.push('用神宫乘吉神「' + tPal.god + '」：' + (GOD_MEAN[tPal.god] || ''));
    if (!tKong) opps.push('用神宫不临旬空：代表这件事的格局相对落实，不是完全画饼');
    if (relCode === '事生我' || relCode === '我克事' || relCode === '比和') opps.push('我与用神关系顺势（' + relCode + '）：' + relLead.split('——')[1]);
  }
  // 值符宫（大环境最硬的靠山镇压力）
  const zfPal = palaces.find(x => x.god === '值符');
  if (zfPal && tPal && Number(zfPal.num) !== tpNum && wxRel(PALACE_INFO[Number(zfPal.num)].wx, tMeta.wx) === '生我') {
    opps.push('值符宫生用神宫：大方向或上位资源（值符）对这一用神所在的位置有扶持之意');
  }

  if (tKong) risks.push('用神宫逢旬空（空亡 ' + kong + '）：用神宫当下“气不实”，对应到现实多为条件未齐、承诺待兑现或窗口未开');
  if (tMenPo) risks.push('用神宫门迫（' + tPal.gate + ' 克 ' + tMeta.gua + '宫）：好事多磨、通道变窄，原本该顺的手续或推进节奏会被卡住');
  if (tPal && /死门|惊门|伤门/.test(tPal.gate || '')) risks.push('用神宫临' + tPal.gate + '：' + DOOR_MEAN[tPal.gate] + '——做这件事要直面它的负面象意，不宜当普通顺境处理');
  if (tPal && /白虎|玄武|腾蛇/.test(tPal.god || '')) risks.push('用神宫乘「' + tPal.god + '」：' + GOD_MEAN[tPal.god] + '，尤其要核实信息真假与防范意外摩擦');
  if (tPal && /天芮|天柱|天蓬/.test(tPal.star || '')) risks.push('用神宫见「' + tPal.star + '」：' + STAR_MEAN[tPal.star] + '——星象提示了需要提前修补的短板');
  if (relCode === '事克我') risks.push('事克我（用神宫克日干宫）：事情本身压人，推进过程容易感到被规则、时间或对方牵制');
  if (relCode === '我生事') risks.push('我生事（日干宫生用神宫）：你得不断往外掏精力和成本，若长期没有回流，容易先把自己耗空');

  // 门迫宫统计（给现实有用的参考）
  const poList = palaces.filter(x => x.gate && Number(x.num) !== 5 && wxRel(x.wx.gate, PALACE_INFO[Number(x.num)].wx) === '我克').map(x => x.gate + '在' + x.num + '宫');
  const dayTimeNote = (() => {
    const ds = dPalLabel(dayPal, dayGan, dInfo), ts = dPalLabel(timePal, timeGan, tInfo);
    return '日干（我）看 ' + ds + '；时干（所问之事/当下动向）看 ' + ts + '。' +
      (dayPal && timePal ? (() => {
        const dw = PALACE_INFO[Number(dayPal.num)].wx, tw = PALACE_INFO[Number(timePal.num)].wx, rr = wxRel(dw, tw);
        if (rr === '我生') return '我生事（我去推动它）；';
        if (rr === '生我') return '事生我（事情反过来助我）；';
        if (rr === '我克') return '我克事（我能控制它）；';
        if (rr === '克我') return '事克我（事情牵制我）；';
        return '日时比和（我与事情同频）；';
      })() : '');
  })();

  const firstStep = (() => {
    if (tKong || tMenPo) return '用神宫眼下虚或受阻：先别急着全面铺开，挑「三吉门」里不逢空的宫所代表的方向/方式做辅助（比如借休门的缓和谈判、或开门的公开渠道先探口风）。';
    if (relCode === '事克我') return '先找能“通关”的缓冲角色：用神宫克你，说明硬顶没用，去请一个双方都能接受的第三方协调，或先把对方最核心的顾虑解决掉。';
    if (relCode === '我生事') return '给自己的投入设一条上限：提前想清楚愿意花多少时间、多少钱推这件事，达到节点看反馈再加码，避免无限输血。';
    return '优先沿着用神宫所临吉门的方式切入（例如开门走公开正规流程、休门走私下沟通缓和），并用三吉门方位或事项属性做现实选项对照。';
  })();

  let html = '';
  html += '<section class="xp-sec xp-lead-sec"><div class="xp-sec-h"><h4>一句话说清这局奇门在讲什么</h4><span>门（机会口）· 星（天时能力）· 神（气场）合看</span></div>' +
    '<div class="xp-lead">' + lead.map(s => '<p>' + esc(s) + '</p>').join('') + '</div></section>';

  html += '<section class="xp-sec"><div class="xp-sec-h"><h4>用神宫拆解与全盘关键位置</h4><span>点击上方 3D 盘的宫位或圆环可细看</span></div>' +
    (tPal ? '<div class="xp-why-grid xp-why-3">' +
      whyCard('门 · 事情走哪条路', tPal.gate || '—', DOOR_MEAN[tPal.gate] || '八门决定事情的出入口与方式。') +
      whyCard('星 · 天时与能力底色', (tPal.star || '—'), STAR_MEAN[tPal.star] || STAR_MEAN[tPal.star && tPal.star.replace('禽', '')] || '九星代表天时、性格与资源禀赋。') +
      whyCard('神 · 暗中助力还是暗礁', (tPal.god || '—'), GOD_MEAN[tPal.god] || '八神是附着在宫位上的气场色彩。') +
    '</div>' : '') +
    '<dl class="xp-mini-dl">' +
      '<div><dt>值符 / 值使</dt><dd>值符 ' + esc(fu || '—') + ' 统领大局（最贵气、最能压邪的地方）；值使 ' + esc(shi || '—') + ' 是具体执行的门路。四柱：' + esc([sz.year, sz.month, sz.day, sz.time].filter(Boolean).join(' ')) + '，旬首 ' + esc(xunshou) + '。</dd></div>' +
      '<div><dt>我与事情</dt><dd>' + esc(dayTimeNote) + '</dd></div>' +
      '<div><dt>三吉门落点</dt><dd>' + goodDoors.map(esc).join('<br>') + '</dd></div>' +
      (poList.length ? '<div><dt>全盘门迫参考</dt><dd>' + esc(poList.join('、')) + '（门克宫，力量发挥受阻）。</dd></div>' : '') +
    '</dl></section>';

  html += duoHTML(opps, risks, opps.length + ' 条本盘信号', risks.length + ' 条本盘信号');
  html += actionHTML(p, firstStep);
  const kongPalNums = [1, 2, 3, 4, 6, 7, 8, 9].filter(n => isKongPal(n));
  const qmSigs = [];
  if (tPal) {
    qmSigs.push('「' + targetName + '」这一宫（' + tpNum + '宫 · ' + [tPal.god, tPal.star, tPal.gate].filter(Boolean).join(' · ') + '）：' +
      (tKong ? '眼下宫逢空亡——别只听口头承诺，盯对方肯不肯拿出具体资源、书面文件或确定时间点。' :
        tMenPo ? '这宫门迫受阻——留意是不是推进方式不对路、或办事渠道被卡住，换种切入方式再试。' :
        '看它对应的机会口「' + (tPal.gate || '') + '」怎么走：' + (DOOR_MEAN[tPal.gate] || '顺着这扇门的性质切入') + '。'));
  }
  qmSigs.push('看「我」与「事」谁先发力：当前' + (relCode || '同宫参考') + '——' +
    (relCode === '事克我' ? '若对方一直提条件、节奏牵着你的鼻子走，就是这个信号在应验，先找第三方缓冲。' :
      relCode === '我生事' ? '若一直是你在单方面出钱出力、对方只进不出，记得给自己的投入设上限。' :
        relCode === '事生我' ? '若外部主动递资源、送方便，顺着接就好，别把送上门的机会推掉。' :
          relCode === '我克事' ? '主动权在你手里，但事不会自己成，得你主动去推才有进展。' :
            '双方步调较一致，容易谈拢，也要防一起拖延。'));
  if (kongPalNums.length) {
    qmSigs.push('落在 ' + kongPalNums.map(n => n + '宫').join('、') + ' 的选项暂不实：这些位置代表的条件或方向容易“看着有、落实难”，关键决定别全押在空宫里（旬空 ' + (kong || '—') + '）。');
  }
  html += watchHTML(p, qmSigs);
  html += origHTML(p);
  html += glossaryHTML([
    ['阳遁 / 阴遁与局数', '冬至到夏至用阳遁（六仪顺布九宫），夏至到冬至用阴遁（六仪逆布九宫）。几局就是地盘戊落在几宫，本局为「' + juStr + '」。'],
    ['值符与值使', '值符是值班的九星之首（也代表贵人与主导力），值使是值班的八门（代表办事的具体通道与执行方式）。'],
    ['八门', '开、休、生为三吉门，分别利开创通达、休养和合、生发经营；伤、杜、景、死、惊各有宜忌，关键是看所问之事配不配这扇门。'],
    ['九星', '天蓬、天任、天冲、天辅、天英、天芮（禽芮）、天柱、天心（外加中宫天禽），代表天时禀赋、性格与资源倾向。'],
    ['八神', '值符、腾蛇、太阴、六合、白虎、玄武、九地、九天（阳遁顺布、阴遁逆布），代表宫位上附加的气场，如六合主合作、玄武主信息不明。'],
    ['门迫', '门的五行克制所在宫位的五行（如伤门木落坤艮土宫）。门想发力却被宫位压制，传统称门迫，主事情做起来别扭、打折扣。'],
    ['旬空（空亡）', '本旬空缺的两个地支（' + kong + '）对应的宫位。宫逢空亡表示该宫能量暂时悬空、条件未实，不必然等于永远不成。'],
    ['用神', '奇门里代表所问事项的符号：问事业开门与值符重要、问财运生门重要、问合作六合重要等；本局引擎取「' + targetName + '」为主用神，日干代表自己、时干代表所问之事。']
  ]);
  return html;
}
function dPalSame(a, b) { return a && b && Number(a.num) === Number(b.num); }
function dPalLabel(pal, gan, info) {
  const label = gan + (info && info.subst ? '（甲遁于' + info.useStem + '）' : '');
  return pal ? label + '落 ' + pal.num + ' 宫（' + (PALACE_INFO[Number(pal.num)] || {}).gua + '宫）' : label + '未明确定宫';
}

/* ---------------- 梅花易数 ---------------- */
function renderMeihua(comp, opts) {
  const r = comp.result || {};
  const p = comp.plain || {};
  const qType = (opts && opts.qType) || r.questionType || '其他';
  const relRaw = r.rel || '比和';
  let relKey = '比和';
  if (relRaw.includes('用生体')) relKey = '用生体';
  else if (relRaw.includes('体生用')) relKey = '体生用';
  else if (relRaw.includes('用克体')) relKey = '用克体';
  else if (relRaw.includes('体克用')) relKey = '体克用';

  const REL_TXT = {
    比和: { lead: '体卦与用卦五行相同（比和），你自身的节奏与事情的频率一致，没有谁压谁，推进主要靠同频共振、借势发力。', good: '体用比和：自身状态与外部事情同频，做事顺手、少内耗', bad: '' },
    用生体: { lead: '用卦生体卦（外部环境滋养你），这件事有“外力来助”的象，机会或资源会主动向你靠拢一些，顺势接住即可。', good: '用生体（得助）：外部条件对你有滋养，贵人、资源或时机站在你这边', bad: '' },
    体生用: { lead: '体卦生用卦（你去生事情），说明这事得靠你不断输出精力和资源去养，能做成，但你自己会比较累、消耗大。', good: '', bad: '体生用（耗泄）：你要不断投入时间精力去供养这件事，注意别过度透支自己' },
    用克体: { lead: '用卦克体卦（事情反过来压你），外部条件或事情本身对你形成约束和阻力，硬扛容易受伤，宜先避锋芒或借第三方化解。', good: '', bad: '用克体（受制）：外部压力大于你自身的承受力，逆势强攻容易碰壁' },
    体克用: { lead: '体卦克用卦（你能制住事情），主动权在你手里，事情能不能成主要看你的能力与手腕，能拿下但要费功夫。', good: '体克用（得势）：你手里有主动权与掌控力，能按自己的节奏推动事情', bad: '' }
  };
  const RT = REL_TXT[relKey];

  const hu = r.huGua && r.huGua.name, bian = r.bianGua && r.bianGua.name;
  const lead = [
    '本卦「' + r.guaName + '」（上' + r.up.n + r.up.attr + '、下' + r.dn.n + r.dn.attr + '），第 ' + r.dongLine + ' 爻动。本卦是当前局面：' + (GUA_HINT[r.guaName] || '') + '。',
    '动爻把这一卦分成“体”和“用”：没动的那一边叫体卦（代表你自己）——' + r.tiGua.n + '（五行属' + r.tiGua.wx + '）；动了的那一边叫用卦（代表你所问的事）——' + r.yongGua.n + '（五行属' + r.yongGua.wx + '）。两者是' + relRaw + '：' + RT.lead,
    (hu ? '中间过程看互卦「' + hu + '」：' + (GUA_HINT[hu] || '') + '。' : '') +
    (bian ? '最后落点看变卦「' + bian + '」：' + (GUA_HINT[bian] || '') + '。' : '')
  ].filter(Boolean);

  const opps = [RT.good], risks = [RT.bad];
  // 变卦体用（变卦之卦与体卦的生克）
  if (r.bianGua && r.tiGua && r.bianGua.up && r.bianGua.dn) {
    const dongInUp = r.dongLine > 3;
    const bianYongTri = dongInUp ? r.bianGua.up : r.bianGua.dn;
    const bWx = bianYongTri.wx, tWx = r.tiGua.wx;
    const rr = wxRel(tWx, bWx); // 以体为我看变用
    const bInfo = wxRel(bWx, tWx); // 以变用对我
    if (bInfo === '生我') opps.push('变卦的用方生体卦（' + bWx + '生' + tWx + '）：走到最后，外部结果反而回过头来助益你');
    else if (bInfo === '克我') risks.push('变卦的用方克体卦（' + bWx + '克' + tWx + '）：越往后阻力越明显，开局能做的铺垫越多，后面越被动');
    else if (rr === '我生') risks.push('变卦的用方由体卦所生（' + tWx + '生' + bWx + '）：事情越往后越消耗你，要做好成本预算');
    void bWx;
  }
  if (r.dongLine === 1 || r.dongLine === 6) opps.push('动在第 ' + r.dongLine + ' 爻（' + (r.dongLine === 1 ? '初爻，事情刚萌芽，基调刚定' : '上爻，事情走到阶段尽头，面临收尾或转折') + '）');

  const firstStep = relKey === '用克体'
    ? '别在对方或环境最硬的地方硬顶：先把体卦（你自己）的本钱守好（现金流、健康、核心能力），找一个能帮你化解压力（通关五行）的中间人。'
    : relKey === '体生用'
      ? '先给投入定预算：把“我愿意为这件事付出多少时间和精力”写成具体数字或边界，超过边界就暂停复盘。'
      : '顺着当前体用相对顺畅的节奏先推一个关键动作，同时用互卦「' + (hu || '') + '」提示的过程状态检查中途细节。';

  let html = '<section class="xp-sec xp-lead-sec"><div class="xp-sec-h"><h4>梅花易数怎么看这件事</h4><span>体卦是我 · 用卦是事 · 互卦过程 · 变卦结果</span></div>' +
    '<div class="xp-lead">' + lead.map(s => '<p>' + esc(s) + '</p>').join('') + '</div>' +
    flowHTML([
      { k: '本卦 · 现状', main: '<b>' + esc(r.guaName) + '</b>', sub: esc(r.rel) },
      { k: '互卦 · 过程', cls: 'is-mid', main: '<b>' + esc(hu || '—') + '</b>', sub: '二三四爻、三四五爻互成' },
      { k: '变卦 · 结果', cls: r.relGood ? 'is-good' : 'is-bad', main: '<b>' + esc(bian || '—') + '</b>', sub: '第' + esc(r.dongLine) + '爻动后变化' }
    ], '卦名后面的体用关系看“谁帮谁、谁耗谁”；互卦和变卦是梅花的两步望远镜：一步看中途，一步看收尾。') + '</section>';

  html += duoHTML(opps, risks, opps.filter(Boolean).length + ' 条本卦信号', risks.filter(Boolean).length + ' 条本卦信号');
  html += actionHTML(p, firstStep);
  html += watchHTML(p);
  html += origHTML(p);
  html += glossaryHTML([
    ['体卦与用卦', '动爻所在的经卦叫用卦（代表所问之事或对方），没有动爻的另一边叫体卦（代表你自己）。看二者五行生克来定主动权与得失。'],
    ['比和 / 生克', '比和是五行相同（助力相当）；生体是外界帮我（省力），生用是我帮外界（费神耗力）；克体是外界压我（受阻），克用是我压外界（主动但需出力）。'],
    ['互卦', '把本卦第2、3、4爻抽出来当下卦，第3、4、5爻抽出来当上卦，组合出的卦叫互卦，传统用来看事情中间的发展过程与隐藏环节。'],
    ['变卦', '把动爻阴阳翻转后得到的卦，用来看这件事发展到最后大概呈现什么状态。']
  ]);
  return html;
}

/* ---------------- 小六壬 ---------------- */
function renderXlr(comp, opts) {
  const r = comp.result || {};
  const p = comp.plain || {};
  const qType = (opts && opts.qType) || r.topic || r.questionType || '其他';
  const det = r.detail || {};
  const mName = r.month || (r.positions && r.positions[0] && r.positions[0].v) || '';
  const dName = r.day || (r.positions && r.positions[1] && r.positions[1].v) || '';
  const tName = r.time || (r.positions && r.positions[2] && r.positions[2].v) || '';
  const mInfo = XLR_MEAN[mName] || XLR_MEAN['大安'];
  const dInfo = XLR_MEAN[dName] || XLR_MEAN['大安'];
  const tInfo = XLR_MEAN[tName] || { wx: det.wx, ji: det.ji, state: det.desc || '', good: '', bad: det.risk || '' };

  // 三宫链生克
  const chainNotes = [];
  const pairRel = (a, b, la, lb) => {
    if (!a || !b) return;
    const r = wxRel(a, b);
    if (r === '我生') chainNotes.push(la + '生' + lb + '：前因能推动后续，顺着走省力');
    else if (r === '我克') chainNotes.push(la + '克' + lb + '：前一阶段压着后一阶段，需要疏通阻力');
    else if (r === '克我') chainNotes.push(lb + '克' + la + '：后续结果反过来冲击前面铺垫，前后容易打架');
    else if (r === '生我') chainNotes.push(lb + '生' + la + '：后续有回头生助之意，结局对起因有补益');
    else chainNotes.push(la + '与' + lb + '比和（同属' + a + '）：前后性质一致，同类问题重复出现');
  };
  pairRel(mInfo.wx, dInfo.wx, '月宫', '日宫');
  pairRel(dInfo.wx, tInfo.wx, '日宫', '时宫');

  const lead = [
    '小六壬把「月宫 → 日宫 → 时宫」当作起因、经过、结果三站来看。你这一课三站依次落在：月宫「' + mName + '」→ 日宫「' + dName + '」→ 时宫「' + tName + '」。',
    '最重要的是时宫（代表当下的落点与结果倾向）：时宫「' + tName + '」属' + (tInfo.wx || det.wx || '') + '、五行属' + (tInfo.ji || det.ji || '') + '性——' + (tInfo.state || det.desc || '') + '。',
    chainNotes.join('；') + '。'
  ];

  const opps = [], risks = [];
  // 只看真实落宫（尤其时宫），不把其他宫的场景口诀当成已发生
  [[mName, mInfo, '月宫（起因）'], [dName, dInfo, '日宫（过程）'], [tName, tInfo, '时宫（落点）']].forEach(([nm, info, lab]) => {
    if (!info) return;
    if (info.ji === '吉') {
      const s = lab + '落吉宫「' + nm + '」：' + info.good + '（' + info.state + '）';
      if (lab.startsWith('时宫')) opps.unshift(s); else opps.push(s);
    } else {
      const s = lab + '落「' + nm + '」：' + (info.bad || det.risk || info.state) + '（' + info.state + '）';
      if (lab.startsWith('时宫')) risks.unshift(s); else risks.push(s);
    }
  });

  const firstStep = tName === '速喜'
    ? '时宫速喜主快：如果有好消息或合作意向，趁这两天主动跟进确认，别拖凉了；同时把文字细节核对一遍。'
    : tName === '大安' || tName === '小吉'
      ? '时宫' + tName + '宜稳进：按既定节奏往前推一小步，把基础打牢比追求速度更划算。'
      : tName === '空亡'
        ? '时宫空亡：先别对还没兑现的消息做重大投入，去找“谁最后拍板、什么时候给确切答复”这两个确定信息。'
        : tName === '留连'
          ? '时宫留连主拖：给卡住的事情设一个明确的截止时间和负责人，拆开最小的一步先落地，别让它无限期挂着。'
          : '时宫赤口主口舌：重要的事尽量落在书面文字上，沟通时只谈事实与条款，不争论对错与情绪。';

  let html = '<section class="xp-sec xp-lead-sec"><div class="xp-sec-h"><h4>小六壬三宫怎么读</h4><span>时宫最重，月日为辅</span></div>' +
    '<div class="xp-lead">' + lead.map(s => '<p>' + esc(s) + '</p>').join('') + '</div>' +
    flowHTML([
      { k: '月宫 · 起因铺垫', cls: mInfo.ji === '吉' ? 'is-good' : 'is-bad', main: '<b>' + esc(mName) + '</b><span>' + esc(mInfo.wx) + '</span>', sub: esc(mInfo.state) },
      { k: '日宫 · 发展经过', cls: dInfo.ji === '吉' ? 'is-good' : 'is-bad', main: '<b>' + esc(dName) + '</b><span>' + esc(dInfo.wx) + '</span>', sub: esc(dInfo.state) },
      { k: '时宫 · 当下落点', cls: tInfo.ji === '吉' ? 'is-good' : 'is-bad', main: '<b>' + esc(tName) + '</b><span>' + esc(tInfo.wx || '') + '</span>', sub: esc(tInfo.state || det.desc || '') }
    ], '三宫关系：' + (r.chain || chainNotes.join('；') || '—')) + '</section>';

  html += duoHTML(opps, risks, '来自实际三宫吉凶', '来自实际三宫吉凶');
  html += actionHTML(p, firstStep);
  html += watchHTML(p);
  html += origHTML(p);
  html += glossaryHTML([
    ['小六壬三宫', '传统以农历月、日、时辰数从大安起顺数：月上起日、日上起时，得到月宫、日宫、时宫三宫。'],
    ['为什么时宫最重要', '月宫像种子与起因，日宫像生长过程，时宫是最后落点。问眼下这件事怎么走，主要看时宫吉凶，再看月日对它是帮还是克。'],
    ['五行生克怎么看三宫', '相邻两宫相生代表前一步能推动下一步；相克代表前后有阻力或互相牵扯，需要花力气疏通。']
  ]);
  void qType;
  return html;
}

/* ---------------- 塔罗 ---------------- */
function renderTarot(comp) {
  const r = comp.result || {};
  const p = comp.plain || {};
  const cards = arr(r.cards);
  const flow = flowHTML(cards.map((c, i) => ({
    k: c.pos || ('第 ' + (i + 1) + ' 张'),
    cls: c.reverse ? 'is-bad' : 'is-good',
    main: '<b>' + esc(c.name) + '</b><span>' + (c.reverse ? '逆位' : '正位') + '</span>',
    sub: esc(String(c.meaning || '').split('/')[0].slice(0, 36))
  })), '塔罗牌阵是象征性的叙事参考：把三张牌连成一条故事线，看它提醒你注意什么处境，而不是宣判未来。');

  const lead = [];
  if (cards.length) {
    const c0 = cards[0], c1 = cards[1] || cards[0], c2 = cards[cards.length - 1];
    lead.push('这组「' + (r.spreadName || '三牌阵') + '」抽到的故事线是：');
    lead.push('过去/起因位是「' + c0.name + '」（' + (c0.reverse ? '逆位' : '正位') + '）：它带来的底色是「' + c0.meaning + '」' + (c0.reverse ? '——逆位往往提示这股能量用得过头、受阻或还没走出来。' : '——正位表示这股能量比较顺畅地发挥着作用。'));
    if (cards.length > 2) lead.push('现在位是「' + c1.name + '」（' + (c1.reverse ? '逆位' : '正位') + '）：眼下你正站在「' + c1.meaning + '」的状态里。');
    lead.push('未来/走向位是「' + c2.name + '」（' + (c2.reverse ? '逆位' : '正位') + '）：如果顺着现在的惯性走下去，牌面给出的趋势提示是「' + c2.meaning + '」。未来位是可变的，它会随着你接下来的行动改变。');
  }

  const opps = [], risks = [];
  cards.forEach(c => {
    if (!c.reverse) opps.push(c.pos + '位「' + c.name + '」正位：能量顺遂，' + String(c.meaning || '').split('/')[0]);
    else risks.push(c.pos + '位「' + c.name + '」逆位：留意能量卡壳或过度，' + c.meaning);
  });
  const revN = cards.filter(c => c.reverse).length;
  if (revN > cards.length / 2 && cards.length) risks.push('逆位牌偏多（' + revN + '/' + cards.length + ' 张）：提示内在犹豫或外部阻滞较多，宜先理顺心结再做大动作');
  else if (revN === 0 && cards.length) opps.push('三张牌全是正位：整体能量流动较顺畅，行动起来阻碍感较小');

  const lastRev = cards.length && cards[cards.length - 1].reverse;
  const firstStep = lastRev
    ? '未来位是逆位牌，它不是在吓你，而是在提醒：如果继续按现在的惯性走，容易卡在某个点。先找到现在位牌义里最该调整的一件事，今天做一个小改变。'
    : '对照未来位牌的提示，写下一件你本周就能做、能让局面往这个方向靠一步的小事。';

  let html = '<section class="xp-sec xp-lead-sec"><div class="xp-sec-h"><h4>这组牌连起来讲了什么故事</h4><span>正逆位与位置一起看</span></div>' +
    '<div class="xp-lead">' + lead.map(s => '<p>' + esc(s) + '</p>').join('') + '</div>' + flow + '</section>';
  html += duoHTML(opps, risks, '正位与元素助力', '逆位与阻滞提醒');
  html += actionHTML(p, firstStep);
  html += watchHTML(p);
  html += origHTML(p);
  html += glossaryHTML([
    ['正位与逆位', '牌面朝上是正位，通常表示该牌的核心能量较顺畅地向外表达；牌倒置是逆位，常指能量受阻、内化、过度或尚未准备好。'],
    ['大阿卡纳与小阿卡纳', '78 张牌里 22 张大阿卡纳讲人生课题与重大转折，56 张小阿卡纳（权杖、圣杯、宝剑、星币）讲日常生活与具体事务。大牌多说明这件事牵涉的层面较深。'],
    ['牌阵位置', '同一张牌落在“过去”还是“未来”，含义的落点不同：过去位解释成因，现在位描述处境，未来位提示趋势。']
  ]);
  return html;
}

/* ---------------- 主入口 ---------------- */
function render(name, comp, opts) {
  if (!comp || !comp.plain) return '<p class="b-note">暂时没有可解释的结果。</p>';
  if (name === '大六壬' && comp.ke) return renderLiuren(comp, opts);
  if ((name === '六爻' || name === '大衍筮法') && comp.result && comp.result.yaos) return renderLiuYaoFamily(name, comp, opts);
  if (name === '奇门遁甲' && comp.result && comp.result.palaces) return renderQimen(comp, opts);
  if (name === '梅花易数' && comp.result && comp.result.up) return renderMeihua(comp, opts);
  if (name === '小六壬' && comp.result && comp.result.detail) return renderXlr(comp, opts);
  if (name === '塔罗' && comp.result && Array.isArray(comp.result.cards)) return renderTarot(comp);
  // 兜底
  const p = comp.plain;
  return '<div class="xp-lead"><p>' + esc(p.state) + '</p></div>' + duoHTML(p.opps, p.risks) + actionHTML(p) + watchHTML(p);
}

global.XJExplain = {
  render,
  tendOf,
  coinCastSix,
  dayanCastSix,
  dayanLineDetail,
  computeChange,
  splitStalks,
  guaCi: name => GUA_CI[name] || '',
  guaHint: name => GUA_HINT[name] || '',
  liurenBranchInfo,
  qimenPalaceInfo,
  qimenSummary,
  wxRel,
  WX_GAN,
  WX_ZHI,
  TJ_MEAN
};

// 六壬点选地支详情：供 3D 天/地盘点击或 2D 降级盘点击后展示，不改原课数据
function liurenBranchInfo(comp, plate, branch) {
  const ke = (comp && comp.ke) || {};
  const Z = (typeof Lunar !== 'undefined' && Lunar.ZHI) || ZHI;
  const b = ((Number(branch) % 12) + 12) % 12;
  const tianPan = ke.tianPan || [];
  const tjByShen = ke.tjByShen || {};
  const kong = ke.kongWang || [];
  const offset = (Number(ke.offset) || 0);
  // 地盘 b 头上的天盘支；天盘 b 现在压着哪个地盘支
  const earthB = plate === 'earth' ? b : (tianPan.indexOf(b) >= 0 ? tianPan.indexOf(b) : ((b - offset) % 12 + 12) % 12);
  const heavenB = plate === 'earth' ? (tianPan[b] != null ? tianPan[b] : (b + offset) % 12) : b;
  const tj = tjByShen[heavenB] || '';
  const m = TJ_MEAN[tj] || { short: tj, note: '' };
  const eWX = WX_ZHI[Z[earthB]], hWX = WX_ZHI[Z[heavenB]];
  const rel = wxRel(hWX, eWX); // 天盘对地盘
  let relTxt = '';
  if (rel === '比和') relTxt = '天盘与地盘同属' + hWX + '（比和），上下同气、内外一致，没有明显的上下拉扯';
  else if (rel === '生我') relTxt = '天盘生地盘（上面滋养下面）：外来因素对这一宫是“给养”的，落地相对容易被接住';
  else if (rel === '我生') relTxt = '地盘生天盘（下面供养上面）：这一宫的环境在往外输送能量，是付出方、被泄气的一方';
  else if (rel === '克我') relTxt = '天盘克地盘（上面压下面）：外来的力量、规则或人压在这一宫上，这一宫受制约';
  else if (rel === '我克') relTxt = '地盘克天盘（下面顶上面）：下面的本位力量不服输、顶着上面的变化，两边较劲';

  const lessonIdx = (ke.lessons || []).findIndex(l => l.up === heavenB || l.down === earthB);
  const chuanHits = [];
  if (ke.sanChuan) {
    if (ke.sanChuan.chu && ke.sanChuan.chu.idx === heavenB) chuanHits.push('初传');
    if (ke.sanChuan.zhong && ke.sanChuan.zhong.idx === heavenB) chuanHits.push('中传');
    if (ke.sanChuan.mo && ke.sanChuan.mo.idx === heavenB) chuanHits.push('末传');
  }
  const eKong = kong.includes(earthB), hKong = kong.includes(heavenB);

  let html = '<div class="sim-detail-k">' +
    (plate === 'earth' ? '地盘 ' + Z[earthB] + ' 宫 · 天盘 ' + Z[heavenB] + ' 加临' : '天盘 ' + Z[heavenB] + ' 支 · 正行到地盘 ' + Z[earthB] + ' 宫之上') + '</div>' +
    '<div class="sim-detail-tags">' +
      (eKong ? '<span>地盘逢空</span>' : '') + (hKong ? '<span>天盘支在旬空</span>' : '') +
      (lessonIdx >= 0 ? '<span>四课关联：第' + (lessonIdx + 1) + '课</span>' : '') +
      (chuanHits.length ? '<span>三传关联：' + chuanHits.join('、') + '</span>' : '') +
    '</div>' +
    '<dl class="sim-detail-kv">' +
      '<dt>所乘天将</dt><dd><b>' + esc(tj || '—') + '</b>（乘天盘' + esc(Z[heavenB]) + '）——' + esc(m.note || m.short) + '</dd>' +
      '<dt>上下关系</dt><dd>天盘' + esc(Z[heavenB]) + '（' + esc(hWX) + '）加临地盘' + esc(Z[earthB]) + '（' + esc(eWX) + '）：' + esc(relTxt) + '</dd>' +
      (lessonIdx >= 0 ? '<dt>在四课里</dt><dd>' + esc(['代表你自己（日干头上）', '日干的延伸/内在想法（干阴）', '代表对方或事情环境（日支头上）', '外部环境的后续变化（支阴）'][lessonIdx] || '') + '</dd>' : '') +
      (hKong ? '<dt>旬空提示</dt><dd>天盘 ' + esc(Z[heavenB]) + ' 落在本旬空亡位：这一象眼下虚而不实，常指承诺未兑现或时机未到，不宜当成既成事实。</dd>' : '') +
    '</dl>';
  return { html, earth: [earthB], heaven: [heavenB], generals: [heavenB], earthBranch: earthB, heavenBranch: heavenB };
}
})(typeof window !== 'undefined' ? window : globalThis);
