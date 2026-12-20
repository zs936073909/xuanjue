// AI 代理限流：每分钟窗口（内存）+ 每日配额（数据库计数）+ 全站每日总闸门
//
// 三道闸门分开的原因：
// - 每分钟：防突发刷接口打爆站长余额，内存滑动窗口即可，重启即清零（可接受）；
// - 每日（按用户）：防「慢速耗额度」，必须持久化，否则重启进程就重置配额、限制形同虚设；
// - 每日（全站）：单用户限额挡不住「注册一百个号各刷三十次」，这一层给站长余额兜底。
//
// 单机部署够用（站长自用、用户量小）。多实例横向扩容时，把这里换成 Redis
// （INCR + EXPIRE 天然适合），接口形态不用变。
import { q } from './db.js';

const hits = new Map(); // `${userId}` -> [ts,...]
const WINDOW_MS = 60_000;

function sweep(now) {
  for (const [k, arr] of hits) {
    const kept = arr.filter(t => now - t < WINDOW_MS);
    if (kept.length === 0) hits.delete(k);
    else if (kept.length !== arr.length) hits.set(k, kept);
    if (hits.size > 50000) break; // 防御：异常流量下主动降级
  }
}

setInterval(() => sweep(Date.now()), 30_000).unref?.();

/**
 * 每分钟限流
 * @param {string} key 限流键（用户维度）
 * @param {number} limit 每分钟允许次数
 * @returns {{ok:boolean, retryAfterSec:number}}
 */
export function ratePerMinute(key, limit) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < WINDOW_MS);
  if (arr.length >= limit) {
    hits.set(key, arr);
    const oldest = arr[0];
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000)) };
  }
  arr.push(now);
  hits.set(key, arr);
  return { ok: true, retryAfterSec: 0 };
}

/** 测试辅助：清空内存窗口 */
export function resetRateLimits() {
  hits.clear();
  globalCache = { at: 0, total: 0 };
}

// ---------- 全站每日总闸门 ----------
// 口径与按用户配额同源（ai_usage 今日合计），因此不需要新表，也不会出现两套真相。
// 结果缓存 15 秒：一次提问只多一条聚合查询，且不要求强一致 —— 超出上限的那几次请求
// 只是晚 15 秒被挡住，对余额保护无实质影响。
let globalCache = { at: 0, total: 0 };
const GLOBAL_TTL_MS = 15_000;

/** 今日全站已用次数（ai_usage 聚合） */
export async function globalDailyUsed() {
  const now = Date.now();
  if (now - globalCache.at < GLOBAL_TTL_MS) return globalCache.total;
  try {
    const r = await q('select coalesce(sum(count), 0)::int as n from ai_usage where day = current_date');
    globalCache = { at: now, total: Number(r.rows[0]?.n || 0) };
  } catch {
    // 聚合失败时不要拦住所有人：退回上次已知值（没有就当 0），让配额由按用户闸门继续把关
    globalCache = { at: now, total: globalCache.total || 0 };
  }
  return globalCache.total;
}

/** 本进程刚放行了一次：立刻把缓存加上，避免缓存窗口内超发 */
export function noteGlobalDailyUse(n = 1) {
  globalCache = { at: Date.now(), total: (globalCache.total || 0) + n };
}

/** 本次请求最终失败（用户没拿到回答）：把刚占用的全站计数退回，避免白扣额度 */
export function refundGlobalDailyUse(n = 1) {
  globalCache = { at: Date.now(), total: Math.max(0, (globalCache.total || 0) - n) };
}

/** 取今日 UTC 日期字符串（与库表 default current_date 同基准，纯内存计算不依赖 DB） */
export function todayUTC() {
  return new Date().toISOString().slice(0, 10);
}
