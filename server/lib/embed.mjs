// embed.mjs — 文本向量化客户端（OpenAI 兼容 /embeddings）
//
// 配置（环境变量，密钥只放服务端，绝不下发前端）：
//   EMBEDDING_BASE_URL  默认 https://maas.qianwenaiapi.com/compatible-mode/v1
//   EMBEDDING_API_KEY   必填，缺失时向量检索整体降级为关键词检索
//   EMBEDDING_MODEL     默认 text-embedding-v4（索引里记录了实际模型，查询时以索引为准）
//   EMBED_TIMEOUT_MS    单次请求超时，默认 15000
//
// 稳定性：单次请求带超时与 AbortSignal、网络错误/超时/429/5xx 指数退避重试（带抖动）、
// 连续失败熔断 30 秒（熔断期间快速失败，让上层立即回退本地关键词检索，不拖住页面）。
// 该服务单次 input 上限为 10 条，超出会 400，因此这里统一按 10 条切批。

import { sleep, backoffDelay, CircuitBreaker, abortError } from './resilience.js';

const DEFAULT_BASE = 'https://maas.qianwenaiapi.com/compatible-mode/v1';
const DEFAULT_MODEL = 'text-embedding-v4';
const MAX_BATCH = 10;

const breaker = new CircuitBreaker({
  failureThreshold: Number(process.env.EMBED_BREAKER_FAILS) || 3,
  openMs: Number(process.env.EMBED_BREAKER_OPEN_MS) || 30000
});
let _lastOkAt = 0;
let _lastError = '';
let _lastErrorAt = 0;

function timeoutMs() {
  return Number(process.env.EMBED_TIMEOUT_MS) || 15000;
}

export function embeddingConfig() {
  return {
    base: (process.env.EMBEDDING_BASE_URL || DEFAULT_BASE).replace(/\/+$/, ''),
    key: process.env.EMBEDDING_API_KEY || '',
    model: process.env.EMBEDDING_MODEL || DEFAULT_MODEL
  };
}

export function embeddingConfigured() {
  return !!embeddingConfig().key;
}

export function embeddingStatus() {
  return {
    configured: embeddingConfigured(),
    breaker: breaker.status(),
    lastOkAt: _lastOkAt || null,
    lastError: _lastError || null,
    lastErrorAt: _lastErrorAt || null
  };
}

/** 测试辅助：重置熔断与最近错误状态 */
export function resetEmbedState() {
  breaker.reset();
  _lastOkAt = 0;
  _lastError = '';
  _lastErrorAt = 0;
}

export class EmbedError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'EmbedError';
    this.code = code;
    this.status = status;
  }
}

async function oneBatch(texts, cfg, signal, timeout) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeout);
  const onOuterAbort = () => ac.abort();
  if (signal) {
    if (signal.aborted) ac.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  let res;
  let text;
  try {
    res = await fetch(cfg.base + '/embeddings', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + cfg.key
      },
      body: JSON.stringify({ model: cfg.model, input: texts, encoding_format: 'float' }),
      signal: ac.signal
    });
    text = await res.text();
  } catch (e) {
    if (signal && signal.aborted) throw new EmbedError('请求已取消', 'embed_aborted', 499);
    if (ac.signal.aborted || (e && e.name === 'AbortError')) {
      throw new EmbedError('向量服务响应超时', 'embed_timeout', 504);
    }
    throw new EmbedError('向量服务连接失败', 'embed_network', 502);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
  }

  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }

  if (!res.ok) {
    const msg = (json && json.error && (json.error.message || json.error.code)) || ('HTTP ' + res.status);
    const quota = res.status === 403 || /quota|insufficient/i.test(String(msg));
    throw new EmbedError(msg, quota ? 'embed_quota' : 'embed_http', res.status);
  }
  if (!json || !Array.isArray(json.data) || json.data.length !== texts.length) {
    throw new EmbedError('向量服务返回结构异常', 'embed_bad_response', 502);
  }
  const vecs = json.data
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((d) => d.embedding);
  if (vecs.some((v) => !Array.isArray(v) || !v.length)) {
    throw new EmbedError('向量服务返回空向量', 'embed_bad_response', 502);
  }
  return vecs;
}

function retryable(err) {
  if (!err) return false;
  if (err.code === 'embed_network' || err.code === 'embed_timeout' || err.code === 'embed_bad_response') return true;
  if (err.code === 'embed_http') return err.status === 429 || err.status === 408 || err.status >= 500;
  return false;
}

/**
 * 批量取向量。texts 长度任意，内部按 10 条切批；失败按 429/5xx/网络/超时退避重试。
 * @returns {Promise<number[][]>}
 */
export async function embedTexts(texts, opts = {}) {
  const cfg = Object.assign(embeddingConfig(), opts.override || {});
  if (!cfg.key) throw new EmbedError('未配置 EMBEDDING_API_KEY', 'embed_not_configured', 503);
  if (!Array.isArray(texts) || !texts.length) return [];
  if (opts.model) cfg.model = opts.model;

  const signal = opts.signal;
  const out = [];
  const retries = opts.retries === undefined ? 3 : opts.retries;
  for (let i = 0; i < texts.length; i += MAX_BATCH) {
    const batch = texts.slice(i, i + MAX_BATCH).map((t) => String(t || '').slice(0, 8000) || ' ');
    let attempt = 0;
    for (;;) {
      if (signal && signal.aborted) throw new EmbedError('请求已取消', 'embed_aborted', 499);
      if (!breaker.canPass()) {
        throw new EmbedError('向量服务暂时不可用，已熔断', 'embed_circuit_open', 503);
      }
      try {
        const vs = await oneBatch(batch, cfg, signal, timeoutMs());
        breaker.onSuccess();
        _lastOkAt = Date.now();
        _lastError = '';
        out.push(...vs);
        break;
      } catch (err) {
        if (err.code === 'embed_aborted') throw err;
        // 只有服务端/网络类故障才计入熔断；额度用尽与配置错误不算「服务挂了」
        const countAsDown = retryable(err) || (err.code === 'embed_http' && err.status >= 500);
        if (countAsDown) {
          breaker.onFailure();
          _lastError = err.code + (err.status ? ':' + err.status : '');
          _lastErrorAt = Date.now();
        }
        if (!retryable(err) || attempt >= retries) throw err;
        try {
          await sleep(backoffDelay(attempt, 500, 4000), signal);
        } catch {
          throw new EmbedError('请求已取消', 'embed_aborted', 499);
        }
        attempt++;
      }
    }
    if (opts.onProgress) opts.onProgress(Math.min(i + MAX_BATCH, texts.length), texts.length);
  }
  return out;
}

export function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

export { abortError };
