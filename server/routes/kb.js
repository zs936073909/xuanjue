// /v1/kb —— 古籍向量知识库检索
//
// 只暴露「查询 → 相关段落」，不返回任何密钥；向量化在服务端完成。
// 未配置 EMBEDDING_API_KEY 或索引缺失时返回 503，客户端自动降级为本地关键词检索。
// 普通 IP 限流：每分钟 30 次，避免有人拿这个接口刷向量额度。

import { searchKb, kbStatus } from '../lib/kb.mjs';
import { embeddingConfigured } from '../lib/embed.mjs';

const hits = new Map(); // ip -> [ts,...]
const WINDOW = 60_000;
const MAX = 30;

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

  app.post('/search', async (req, reply) => {
    const ip = req.ip || 'unknown';
    if (limited(ip)) return reply.code(429).send({ error: '请求太频繁，请稍后再试' });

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
      req.log.warn({ err: err.message, code: err.code }, 'kb search failed');
      return reply.code(status).send({ error: err.message, code: err.code });
    }
  });
}
