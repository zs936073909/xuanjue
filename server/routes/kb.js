// /v1/kb —— 古籍向量知识库检索
//
// 只暴露「查询 → 相关段落」，不返回任何密钥；向量化在服务端完成。
// 未配置 EMBEDDING_API_KEY 或索引缺失时返回 503，客户端自动降级为本地关键词检索。
//
// 【2026-12】/search 改为必须登录：每次查询都要真金白银调一次 embedding 接口，
//   未鉴权时任何人拿脚本就能把向量额度刷穿（按 IP 的桶在 trustProxy 下可被 XFF 绕过，
//   只剩全局桶兜底）。登录门槛 + 限速 + 全局桶三层叠加，才对得上「花站长钱的接口」这个定位。
//   /status 仍公开：它不花钱，前端要靠它判断「服务端到底有没有配向量库」。

import { searchKb, kbStatus } from '../lib/kb.mjs';
import { embeddingConfigured } from '../lib/embed.mjs';
import { tooManyGlobal } from '../lib/ratelimit.js';
import { requireAuth } from '../lib/auth.js';

const hits = new Map(); // ip -> [ts,...]
const WINDOW = 60_000;
const MAX = 30;
// 与 IP 无关的全局兜底：接口未鉴权，攻击者轮换 X-Forwarded-For 就能把按 IP 的桶绕过，
// 每次查询都要花钱调一次 embedding 接口。全局桶把「整个进程每分钟最多 N 次」钉死。
const GLOBAL_MAX = 120;

function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < WINDOW);
  hits.set(ip, arr);
  if (arr.length >= MAX) return true;
  arr.push(now);
  return false;
}
const timer = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) {
    const kept = v.filter((t) => now - t < WINDOW);
    if (kept.length) hits.set(k, kept); else hits.delete(k);
  }
}, 120_000);
timer.unref?.();

export async function registerKb(app) {
  app.get('/status', async () => {
    const st = kbStatus();
    return {
      ok: st.ok,
      ready: st.ready,
      reason: st.reason,
      model: st.meta ? st.meta.model : null,
      dim: st.meta ? st.meta.dim : null,
      count: st.meta ? st.meta.count : 0,
      embeddingConfigured: embeddingConfigured()
    };
  });

  app.post('/search', { preHandler: requireAuth }, async (req, reply) => {
    const ip = req.ip || 'unknown';
    if (limited(ip) || tooManyGlobal('kb-search', GLOBAL_MAX, WINDOW)) {
      return reply.code(429).send({ error: '请求太频繁，请稍后再试' });
    }

    const body = req.body || {};
    const query = String(body.query || '').trim();
    if (!query) return reply.code(400).send({ error: 'query 不能为空' });
    if (query.length > 2000) return reply.code(400).send({ error: 'query 过长' });

    const st = kbStatus();
    if (!st.ready) {
      return reply.code(503).send({
        error: '知识库未就绪：' + (st.reason || 'unknown'),
        reason: st.reason || 'unknown'
      });
    }
    try {
      const out = await searchKb(query, {
        k: Number(body.k) || 5,
        minScore: body.minScore === undefined ? 0.15 : Number(body.minScore)
      });
      return out;
    } catch (err) {
      const status = err.code === 'embed_quota' ? 429 : 502;
      // 细节只进服务端日志：上游错误消息可能带账号/Key 线索，不能回给未鉴权的调用方。
      req.log.warn({ err: err.message, code: err.code }, 'kb search failed');
      return reply.code(status).send({
        error: status === 429 ? '检索额度暂时用尽，请稍后再试' : '检索服务暂时不可用',
        code: err.code === 'embed_quota' ? 'embed_quota' : 'kb_unavailable'
      });
    }
  });
}
