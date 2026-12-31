// AI 模型池路由器：难度分级 → 档位模型 → 厂商轮询 → Key 轮询 → 自动降级
//
// 站长诉求（原话）：
//   「多做几个接口，不一定连一个，应该是多个厂商换着来，而且不同模型也会换」
//   「主要是魔搭社区你看看能不能按照问题点难易程度调用同一个厂商的不同产数模型」
//
// 第一性原理拆解：
//   1. 问题有难易 → 难问题配大模型、易问题配小模型（省钱 + 快）；
//   2. 任何单厂/单 Key 都会挂 → 必须有换厂商、换 Key 的自动降级；
//   3. 「换着来」不能只靠故障触发 → 正常情况也要轮询分摊，避免总压一家。
//
// 于是三层结构：厂商(provider) → 档位模型(model) → Key(key)。
// 一次提问的候选序列 = 目标档位的模型们（同优先级跨厂商轮转）→ 相邻档位兜底，
// 每个候选配一把该厂商的 Key；打挂了就顺移到下一个候选，直到全试完才报错。
import { q } from './db.js';
import { contentText } from './validate.js';
import { supportsVideo } from './aicapability.js';
import { decryptKeyRow } from './aikey.js';
import { classifyUpstreamLegacy } from './aierror.js';

const ADJACENT = {
  easy: ['easy', 'mid', 'hard'],
  mid: ['mid', 'easy', 'hard'],
  hard: ['hard', 'mid', 'easy']
};
// 后台试跑等场景的候选数软上限；用户对话主循环改为「总时间预算 + 总调用次数上限」驱动，
// 不再被硬编码的 4 次截断（以前池子里 4 个坏候选就会把 AI_SITE_KEY / 用户 Key 兜底全部挡在门外）。
const MAX_ATTEMPTS = Number(process.env.AI_MAX_CANDIDATES) || 16;
const MAX_POOL_CANDIDATES = Number(process.env.AI_MAX_POOL_CANDIDATES) || 64;

// ---------- 难度判定 ----------

// 深度/复合型问法 → 加难度；简短选择题 → 降难度。
// 词表按「问法」而不是「领域」挑：同一个命理问题，问「帮我全面详批」和「今年能不能换工作」难度天差地别。
const HARD_WORDS = [
  '详批', '深度', '全面', '详细', '综合分析', '逐项', '大运', '流年', '流月',
  '趋势', '长期', '一生', '格局', '喜用神', '分别', '对比', '为什么', '推演', '来龙去脉'
];
const EASY_WORDS = [
  '二选一', '三选一', '是不是', '能不能', '该不该', '好不好', '对不对', '简单', '一句话', '快速', '随便'
];

/**
 * 估问题难度。客户端 hint 优先（它知道这是「一键起课」还是「全盘详批」），
 * 没给 hint 时按文本启发式估。返回 'easy' | 'mid' | 'hard'。
 */
export function estimateTier(messages, hint) {
  if (hint === 'easy' || hint === 'mid' || hint === 'hard') return hint;

  const userText = messages
    .filter(m => m.role === 'user')
    .map(m => contentText(m.content))
    .join('\n');
  // 多模态消息的 content 是数组，length 是片段数不是字数 —— 必须走 contentText
  const totalLen = messages.reduce((n, m) => n + contentText(m.content).length, 0);

  let score = 0;
  if (totalLen > 1200) score += 2;
  else if (totalLen > 300) score += 1;

  // 命中的深度词越多越难，封顶 3（避免一篇长文把难度拉爆）
  let hardHits = 0;
  for (const w of HARD_WORDS) if (userText.includes(w)) hardHits++;
  score += Math.min(hardHits, 3);

  let easyHits = 0;
  for (const w of EASY_WORDS) if (userText.includes(w)) easyHits++;
  score -= Math.min(easyHits, 2);

  // 多问句 = 复合问题（「？」多于一个）
  const qs = (userText.match(/[?？]/g) || []).length;
  if (qs >= 2) score += 1;

  // 多轮对话（有历史）说明在做长程分析
  if (messages.length >= 6) score += 1;

  if (score <= 0) return 'easy';
  if (score >= 3) return 'hard';
  return 'mid';
}

// ---------- 候选序列 ----------

// 厂商轮转游标：只在「同 priority 的厂商组」内轮转，正常情况也换着打，分摊各家额度
let rotateCursor = 0;

/** 同优先级组内轮转：按游标换起点，「多个厂商换着来」落到实处 */
function rotate(list) {
  if (list.length <= 1) return list;
  const start = rotateCursor % list.length;
  rotateCursor = (rotateCursor + 1) % list.length;
  return list.slice(start).concat(list.slice(0, start));
}

/**
 * 构造候选序列：目标档位优先，相邻档位兜底。
 * 档位内排序规则（管理员可控且稳定）：
 *   1. priority 小者优先 —— 管理员的显式偏好永远赢；
 *   2. 同 priority 的厂商之间轮转 —— 无偏好时分摊到多家（「换着来」）；
 *   3. 同厂商内按 priority / 创建顺序铺开模型与 Key。
 * 每个候选带一把该厂商的可用 Key；同模型的备用 Key 排在其后（容灾顺移）。
 *
 * opts.video = true 时只保留「支持视频理解」的模型：把视频发给纯文本模型
 * 只会换来一句「不支持」，不如直接告诉用户池子里没有能看视频的模型。
 * @returns {Promise<Array<{tier,providerSlug,protocol,baseUrl,model,modelId,keyId,apiKey}>>}
 */
// 上一次成功读到的模型池行（仅密文/配置，不含解密后的明文 Key）。
// 数据库偶发超时或 Neon 冷启动失败时，用这份快照继续提供候选，避免 AI 对话因 DB 抖动直接 500；
// 快照里的 Key 仍是密文，每次请求都会重新解密，不会在内存里长期保留明文。
let _lastPoolRows = null;

async function loadPoolRows() {
  try {
    const r = await q(
      `select m.id as model_id, m.model, m.tier, m.priority, k.status as key_status,
              p.slug, p.name as provider_name, p.protocol, p.base_url,
              k.id as key_id, k.key_cipher, k.key_nonce, k.key_tag, k.key_plain
       from ai_models m
       join ai_providers p on p.id = m.provider_id
       join ai_keys k on k.provider_id = p.id and k.status in ('active','suspect')
       where m.enabled and p.enabled
       order by m.priority asc, k.created_at asc`
    );
    _lastPoolRows = r.rows;
    return r.rows;
  } catch (err) {
    if (_lastPoolRows) return _lastPoolRows;
    throw err;
  }
}

export async function buildCandidates(tier, opts) {
  const rowsAll = await loadPoolRows();
  if (!rowsAll.length) return [];
  return orderCandidateRows(rowsAll, tier, opts);
}

/**
 * 纯函数：把模型池原始行编排成跨厂商优先交错的候选序列（不碰数据库，便于单测）。
 *
 * 关键改进：旧实现先把厂商 A 的所有模型 + 所有备用 Key 排完，再排厂商 B ——
 * 一旦厂商 A 有 3 个失效模型，前 4 次尝试全耗在 A 家，永远轮不到健康的厂商 B！
 * 现在每个档位内按「厂商交错（round-robin）」出模型，每个模型先出主 Key：
 *   [甲-模型1, 乙-模型1, 丙-模型1, 甲-模型2, ..., 备用 Key 们]
 * 保证前 N 次尝试覆盖尽可能多的独立厂商与独立模型。
 *
 * @param {Array} rowsAll loadPoolRows 的原始行（含密文 key 字段）
 * @param {string} tier 目标档位
 * @param {{video?:boolean, decryptRow?:Function, rotate?:boolean}} [opts]
 */
export function orderCandidateRows(rowsAll, tier, opts = {}) {
  const want = ADJACENT[tier] || ADJACENT.mid;
  if (!Array.isArray(rowsAll) || !rowsAll.length) return [];
  const decryptRow = opts.decryptRow || decryptKeyRow;

  // 只用 active 的 Key；全池没有 active 时才捡回 suspect 兜底（disabled 永不捡）
  let rows = rowsAll.filter(x => x.key_status === 'active');
  if (!rows.length) rows = rowsAll.filter(x => x.key_status === 'suspect');

  const usable = [];
  for (const row of rows) {
    const apiKey = row.apiKey || decryptRow(row);
    if (!apiKey) continue;
    usable.push({ ...row, apiKey });
  }
  rows = (opts.video) ? usable.filter(x => supportsVideo(x.model)) : usable;
  if (!rows.length) return [];

  const byTier = new Map();
  for (const row of rows) {
    if (!byTier.has(row.tier)) byTier.set(row.tier, []);
    byTier.get(row.tier).push(row);
  }

  const out = [];
  for (const t of want) {
    const tRows = byTier.get(t);
    if (!tRows || !tRows.length) continue;

    const bySlug = new Map();
    for (const row of tRows) {
      if (!bySlug.has(row.slug)) bySlug.set(row.slug, []);
      bySlug.get(row.slug).push(row);
    }
    const provs = [...bySlug.entries()].map(([slug, list]) => ({
      slug,
      best: Math.min(...list.map(x => Number(x.priority))),
      list
    }));
    provs.sort((a, b) => a.best - b.best || (a.slug < b.slug ? -1 : 1));

    const orderedProvs = [];
    for (let i = 0; i < provs.length; ) {
      let j = i;
      while (j < provs.length && provs[j].best === provs[i].best) j++;
      const group = provs.slice(i, j);
      orderedProvs.push(...(group.length > 1 && opts.rotate !== false ? rotate(group) : group));
      i = j;
    }

    // 每个厂商内部：按 priority 排模型，每个模型的 keyRows 按入库顺序（主 Key 在前）
    const provModels = orderedProvs.map(prov => {
      const perModel = new Map();
      const sorted = [...prov.list].sort((a, b) => Number(a.priority) - Number(b.priority));
      for (const row of sorted) {
        if (!perModel.has(row.model_id)) perModel.set(row.model_id, []);
        perModel.get(row.model_id).push(row);
      }
      return [...perModel.entries()].map(([modelId, list]) => ({ modelId, list }));
    });

    const toCand = (row, modelId) => ({
      tier: row.tier,
      providerSlug: row.slug,
      protocol: row.protocol,
      baseUrl: row.base_url,
      model: row.model,
      modelId,
      keyId: row.key_id,
      apiKey: row.apiKey
    });

    // 第 1 轮各厂商模型 1（主 Key），第 2 轮各厂商模型 2……备用 Key 统一放该档位末尾
    const backupRows = [];
    const maxModels = Math.max(0, ...provModels.map(arr => arr.length));
    for (let rIdx = 0; rIdx < maxModels; rIdx++) {
      for (const models of provModels) {
        const entry = models[rIdx];
        if (!entry) continue;
        const [primary, ...spares] = entry.list;
        out.push(toCand(primary, entry.modelId));
        for (const sp of spares) backupRows.push(toCand(sp, entry.modelId));
      }
    }
    out.push(...backupRows);
  }

  return out.slice(0, MAX_POOL_CANDIDATES);
}

export function maxAttempts() {
  return MAX_ATTEMPTS;
}

// ---------- Key 健康 ----------

const SUSPECT_AFTER_FAILS = 3;

/** 记录一次结果：成功清零失败计数并把 suspect 拉回 active，连续失败若干次自动标 suspect 并停用 */
export async function markKeyResult(keyId, ok) {
  if (!keyId) return;
  if (ok) {
    // 成功即自愈：suspect 的 Key 被兜底路径重试成功后要回到候选池，
    // 否则一次上游抽风就等于永久下线这把 Key。disabled 是管理员手动停的，不碰。
    await q(
      `update ai_keys set fails=0, last_ok_at=now(),
         status = case when status='suspect' then 'active' else status end
       where id=$1`,
      [keyId]
    ).catch(() => {});
    return;
  }
  await q(
    `update ai_keys set fails=fails+1, last_fail_at=now(),
       status = case when fails + 1 >= $2 then 'suspect' else status end
     where id=$1`,
    [keyId, SUSPECT_AFTER_FAILS]
  ).catch(() => {});
}

// ---------- 路由留痕 ----------

/**
 * 记录一次路由决策：只记元信息（难度/场景/厂商/模型/状态/耗时/字数），
 * 不记提问内容 —— 用户的私事不该因为运维留痕进日志表。
 * scene 说明这次提问来自哪个栏目（实时卜筮/命盘问对/典籍问答…），
 * 后台据此能看出「哪类提问在哪家模型上总失败」，比只看 tier 更可操作。
 */
export async function logRouting(entry) {
  q(
    `insert into ai_routing_log
       (user_id, tier, scene, provider_slug, model, key_id, status, latency_ms, chars_in, chars_out)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      entry.userId || null,
      entry.tier,
      entry.scene || null,
      entry.providerSlug || null,
      entry.model || null,
      entry.keyId || null,
      entry.status,
      entry.latencyMs || null,
      entry.charsIn || 0,
      entry.charsOut || 0
    ]
  ).catch(() => {});
}

/** 上游错误码 → 路由日志状态 + 是否值得换下一个候选 + 该不该记这笔账到 Key 头上 */
export function classifyUpstream(status, bodyText = '', retryAfter = null) {
  return classifyUpstreamLegacy(status, bodyText, retryAfter);
}
