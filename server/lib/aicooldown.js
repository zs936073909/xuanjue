// 模型 / 厂商 / 账户三级内存冷却与最近成功提权（纯内存，零依赖，时间可注入便于测试）
//
// 解决三个线上顽疾：
//   1. 超时 / 网络抖动 / 5xx 以前完全不冷却模型 —— 每次提问都重新撞一遍卡死的模型（一等就是 60 秒）；
//   2. 冷却模型以前只是「排到末尾」，没有区分「还有健康候选」与「全部冷却」，也没有把坏掉的账户的其它模型一起跳过；
//   3. 坏候选每次都排在最前面，健康候选永远在队伍末尾 —— 现在最近成功过且延迟低的候选优先。
//
// 冷却过期后自动恢复（自然形成半开探测）；任何一次成功立即清除该模型与厂商的退避级别。

export function modelCooldownKey(c) {
  return String(c.baseUrl || '') + '|' + String(c.model || '');
}

export function providerGroupKey(c) {
  if (c.providerSlug) return 'p:' + c.providerSlug;
  if (c.source === 'site') {
    try { return 'site:' + new URL(c.baseUrl).host; } catch { return 'site:' + String(c.baseUrl || ''); }
  }
  return 'u:' + String(c.baseUrl || '');
}

/** 计费账户标识：同一个 keyId（池里同一把 Key 挂在多个模型下）或同一 baseUrl+Key 尾号视为同一账户 */
export function accountKeyOf(c) {
  if (c.keyId) return 'kid:' + c.keyId;
  const k = String(c.apiKey || '');
  return 'ak:' + String(c.baseUrl || '') + '|' + k.slice(-8) + ':' + k.length;
}

function pruneMap(map, now, maxSize = 800) {
  if (map.size < maxSize) return;
  for (const [k, v] of map) {
    const until = typeof v === 'number' ? v : v?.until;
    if (until && until <= now) map.delete(k);
  }
}

export function createCooldownStore(opts = {}) {
  const now = opts.now || (() => Date.now());
  const models = new Map();    // modelKey -> { until, level }
  const providers = new Map(); // groupKey -> { until }
  const accounts = new Map();  // accountKey -> { until }
  const stats = new Map();     // modelKey -> { okCount, lastOkAt, emaMs }

  function activeEntry(map, key) {
    const v = map.get(key);
    if (!v) return null;
    if (v.until <= now()) { map.delete(key); return null; }
    return v;
  }

  function isCooling(c) {
    return !!(
      activeEntry(models, modelCooldownKey(c)) ||
      activeEntry(providers, providerGroupKey(c)) ||
      activeEntry(accounts, accountKeyOf(c))
    );
  }

  function cooldownRemainingMs(c) {
    const t = now();
    let until = 0;
    for (const u of [
      activeEntry(models, modelCooldownKey(c))?.until,
      activeEntry(providers, providerGroupKey(c))?.until,
      activeEntry(accounts, accountKeyOf(c))?.until
    ]) {
      if (u && u > until) until = u;
    }
    return Math.max(0, until - t);
  }

  return {
    isCooling,
    cooldownRemainingMs,

    noteSuccess(c, latencyMs) {
      const mk = modelCooldownKey(c);
      models.delete(mk);
      providers.delete(providerGroupKey(c));
      // 欠费/鉴权冷却的是具体账户：成功说明账户可用（比如刚换 Key 或刚充值），一并清除
      accounts.delete(accountKeyOf(c));
      const prev = stats.get(mk);
      const lat = Number(latencyMs) > 0 ? Number(latencyMs) : 1000;
      stats.set(mk, {
        okCount: (prev?.okCount || 0) + 1,
        lastOkAt: now(),
        emaMs: prev ? Math.round(prev.emaMs * 0.6 + lat * 0.4) : lat
      });
      if (stats.size > 800) {
        const cutoff = now() - 24 * 3600_000;
        for (const [k, v] of stats) if (v.lastOkAt < cutoff) stats.delete(k);
      }
    },

    noteFailure(c, failure) {
      const kind = failure?.kind || 'unknown';
      if (failure?.skipAccount || kind === 'quota' || kind === 'auth') {
        const ms = kind === 'auth' ? 10 * 60_000 : (failure?.cooldownMs || 15 * 60_000);
        accounts.set(accountKeyOf(c), { until: now() + ms });
      }
      if (failure?.providerCooldownMs > 0) {
        pruneMap(providers, now());
        const pk = providerGroupKey(c);
        const cur = activeEntry(providers, pk)?.until || 0;
        providers.set(pk, { until: Math.max(cur, now() + failure.providerCooldownMs) });
      }
      const ms = Number(failure?.cooldownMs || 0);
      if (ms > 0) {
        pruneMap(models, now());
        const mk = modelCooldownKey(c);
        const prev = models.get(mk);
        // 超时 / 网络 / 5xx 连续失败逐级拉长冷却（30s → 60s → 120s，封顶 5 分钟），成功一次即清零
        let level = 1;
        let dur = ms;
        if (kind === 'timeout' || kind === 'network' || kind === 'server') {
          level = Math.min(4, (prev?.level || 0) + 1);
          dur = Math.min(5 * 60_000, ms * Math.pow(2, level - 1));
        }
        models.set(mk, { until: now() + dur, level });
      }
    },

    /**
     * 排序候选：未冷却的严格保持原候选优先级顺序（尊重档位与管理员 priority 配置），
     * 冷却的统一垫底并按剩余冷却时间从短到长排列；同时按「账户 + 模型」去重。
     */
    order(candidates) {
      const seen = new Set();
      const ready = [];
      const cooling = [];
      for (const c of candidates || []) {
        const dk = modelCooldownKey(c) + '|' + accountKeyOf(c);
        if (seen.has(dk)) continue;
        seen.add(dk);
        if (isCooling(c)) cooling.push(c);
        else ready.push(c);
      }
      cooling.sort((a, b) => cooldownRemainingMs(a) - cooldownRemainingMs(b));
      return ready.concat(cooling);
    },

    clear() {
      models.clear();
      providers.clear();
      accounts.clear();
      stats.clear();
    }
  };
}

/** 进程级共享实例（routes/ai.js 使用） */
export const sharedModelCooldown = createCooldownStore();
