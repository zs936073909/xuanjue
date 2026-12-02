// embed.mjs — 文本向量化客户端（OpenAI 兼容 /embeddings）
//
// 配置（环境变量，密钥只放服务端，绝不下发前端）：
//   EMBEDDING_BASE_URL  默认 https://maas.qianwenaiapi.com/compatible-mode/v1
//   EMBEDDING_API_KEY   必填，缺失时向量检索整体降级为关键词检索
//   EMBEDDING_MODEL     默认 text-embedding-v4（索引里记录了实际模型，查询时以索引为准）
//
// 该服务单次 input 上限为 10 条，超出会 400，因此这里统一按 10 条切批。

const DEFAULT_BASE = 'https://maas.qianwenaiapi.com/compatible-mode/v1';
const DEFAULT_MODEL = 'text-embedding-v4';
const MAX_BATCH = 10;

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

export class EmbedError extends Error {
  constructor(message, code, status) {
    super(message);
    this.name = 'EmbedError';
    this.code = code;
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function oneBatch(texts, cfg, signal) {
  const res = await fetch(cfg.base + '/embeddings', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer ' + cfg.key
    },
    body: JSON.stringify({ model: cfg.model, input: texts, encoding_format: 'float' }),
    signal
  });
  const text = await res.text();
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
  return json.data
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((d) => d.embedding);
}

/**
 * 批量取向量。texts 长度任意，内部按 10 条切批；失败按 429/5xx 退避重试。
 * @returns {Promise<number[][]>}
 */
export async function embedTexts(texts, opts = {}) {
  const cfg = Object.assign(embeddingConfig(), opts.override || {});
  if (!cfg.key) throw new EmbedError('未配置 EMBEDDING_API_KEY', 'embed_not_configured', 503);
  if (!Array.isArray(texts) || !texts.length) return [];
  if (opts.model) cfg.model = opts.model;

  const out = [];
  const retries = opts.retries === undefined ? 3 : opts.retries;
  for (let i = 0; i < texts.length; i += MAX_BATCH) {
    const batch = texts.slice(i, i + MAX_BATCH).map((t) => String(t || '').slice(0, 8000) || ' ');
    let attempt = 0;
    for (;;) {
      try {
        const vs = await oneBatch(batch, cfg, opts.signal);
        out.push(...vs);
        break;
      } catch (err) {
        const retryable = err.code === 'embed_http' && (err.status === 429 || err.status >= 500);
        if (!retryable || attempt >= retries) throw err;
        await sleep(600 * Math.pow(2, attempt));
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
