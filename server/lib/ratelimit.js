// 登录限速：同 IP 5 次/分钟，同账号 10 次/10 分钟。
// 进程内实现（单机部署够用）；多实例时换 Redis。
const ipHits = new Map(); // ip -> [ts,...]
const emailHits = new Map(); // email -> [ts,...]

function sweep(map, now, windowMs, max) {
  for (const [k, arr] of map) {
    const kept = arr.filter(t => now - t < windowMs);
    if (kept.length === 0) map.delete(k);
    else map.set(k, kept);
    if (map.size > 50000) break; // 防御：异常流量下主动降级
  }
}

export function tooManyLoginAttempts(ip, email) {
  const now = Date.now();
  const ipArr = (ipHits.get(ip) || []).filter(t => now - t < 60_000);
  const emailArr = (emailHits.get(email) || []).filter(t => now - t < 600_000);
  ipHits.set(ip, ipArr);
  emailHits.set(email, emailArr);
  if (ipArr.length >= 5) return 'ip';
  if (emailArr.length >= 10) return 'email';
  ipArr.push(now);
  emailArr.push(now);
  return null;
}

export function clearLoginAttempts(ip, email) {
  ipHits.delete(ip);
  emailHits.delete(email);
}

// ---------- 全局桶：与 IP 无关的兜底限速 ----------
// 背景：服务跑在 trustProxy 之后，req.ip 取自 X-Forwarded-For，客户端可伪造。
// 于是「按 IP 限速」在攻击者轮换 XFF 时形同虚设（注册洪泛、找回爆破、后台爆破、
// 向量额度盗刷都能靠改一个请求头绕过）。这里再叠一层与 IP 无关的全局桶：
// 无论请求来自多少「不同 IP」，整个进程在窗口内只放行 max 次。
// 代价是极端情况下所有用户共享配额，因此 max 取「正常峰值」的数倍，只用来削峰。
const globalHits = new Map(); // key -> [ts,...]

// 各全局桶的默认配额（每分钟）。集中在一处，便于核对「每个入口到底放行多少」。
// 导出成可变对象：集成测试要连打几十次注册/找回，需要在 before() 里把它调高，
// 否则会被限速误伤（那是测试环境的问题，不该靠给生产代码开后门解决）。
export const GLOBAL_LIMITS = {
  register: 20,
  'reset-recovery': 30,
  'admin-login': 20,
  'kb-search': 120
};

/**
 * 全局限速（不依赖 IP）。
 * @param {string} key 桶名，如 'register' / 'reset-recovery' / 'admin-login'
 * @param {number} [max] 窗口内允许的次数；缺省取 GLOBAL_LIMITS[key]
 * @param {number} [windowMs] 窗口毫秒
 * @returns {boolean} true = 已超限，应当拒绝
 */
export function tooManyGlobal(key, max = GLOBAL_LIMITS[key] ?? 60, windowMs = 60_000) {
  const now = Date.now();
  const arr = (globalHits.get(key) || []).filter(t => now - t < windowMs);
  if (arr.length >= max) {
    globalHits.set(key, arr);
    return true;
  }
  arr.push(now);
  globalHits.set(key, arr);
  return false;
}

// 定时清理，防止 Map 无限增长
const timer = setInterval(() => {
  sweep(ipHits, Date.now(), 60_000, 5);
  sweep(emailHits, Date.now(), 600_000, 10);
  sweep(globalHits, Date.now(), 600_000, 0);
}, 60_000);
timer.unref?.();
