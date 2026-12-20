// 向量服务稳定性测试：超时、退避重试、熔断、额度错误不重试、未配置时快速失败
import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { embedTexts, resetEmbedState, embeddingStatus } from '../lib/embed.mjs';

const realFetch = globalThis.fetch;
const saved = {
  key: process.env.EMBEDDING_API_KEY,
  base: process.env.EMBEDDING_BASE_URL,
  timeout: process.env.EMBED_TIMEOUT_MS,
  fails: process.env.EMBED_BREAKER_FAILS,
  open: process.env.EMBED_BREAKER_OPEN_MS
};

process.env.EMBEDDING_API_KEY = 'sk-test-embed';
process.env.EMBEDDING_BASE_URL = 'https://embed.test/v1';
process.env.EMBED_TIMEOUT_MS = '300';
process.env.EMBED_BREAKER_FAILS = '3';
process.env.EMBED_BREAKER_OPEN_MS = '1000';

afterEach(() => {
  globalThis.fetch = realFetch;
  resetEmbedState();
  process.env.EMBEDDING_API_KEY = 'sk-test-embed';
  process.env.EMBEDDING_BASE_URL = 'https://embed.test/v1';
});

after(() => {
  for (const [k, envKey] of Object.entries({
    key: 'EMBEDDING_API_KEY',
    base: 'EMBEDDING_BASE_URL',
    timeout: 'EMBED_TIMEOUT_MS',
    fails: 'EMBED_BREAKER_FAILS',
    open: 'EMBED_BREAKER_OPEN_MS'
  })) {
    if (saved[k] === undefined) delete process.env[envKey];
    else process.env[envKey] = saved[k];
  }
});

const jsonRes = (obj, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

test('向量：按 index 排序返回，结果与输入顺序一致', async () => {
  let seen = null;
  globalThis.fetch = async (url, opts) => {
    seen = { url, auth: opts.headers.authorization, body: JSON.parse(opts.body) };
    return jsonRes({
      data: [
        { index: 1, embedding: [0, 1] },
        { index: 0, embedding: [1, 0] }
      ]
    });
  };
  const out = await embedTexts(['甲', '乙']);
  assert.deepEqual(out, [[1, 0], [0, 1]]);
  assert.equal(seen.url, 'https://embed.test/v1/embeddings');
  assert.equal(seen.auth, 'Bearer sk-test-embed');
  assert.equal(seen.body.model, 'text-embedding-v4');
  assert.equal(embeddingStatus().configured, true);
  assert.equal(embeddingStatus().breaker.state, 'closed');
});

test('向量：网络抖动自动退避重试后成功', async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    if (n === 1) throw new TypeError('fetch failed');
    return jsonRes({ data: [{ index: 0, embedding: [3, 4] }] });
  };
  const out = await embedTexts(['重试']);
  assert.deepEqual(out, [[3, 4]]);
  assert.equal(n, 2, '第一次网络失败后应重试一次');
});

test('向量：单次请求超时会被中止并按超时归类', async () => {
  globalThis.fetch = (url, opts) => new Promise((_, reject) => {
    opts.signal.addEventListener('abort', () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      reject(e);
    }, { once: true });
  });
  await assert.rejects(
    () => embedTexts(['超时'], { retries: 0 }),
    (e) => e.code === 'embed_timeout'
  );
});

test('向量：额度错误不重试、不计入熔断', async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    return jsonRes({ error: { message: 'insufficient quota' } }, 403);
  };
  await assert.rejects(
    () => embedTexts(['额度'], { retries: 2 }),
    (e) => e.code === 'embed_quota'
  );
  assert.equal(n, 1, '403 额度错误不应反复重试');
  assert.equal(embeddingStatus().breaker.state, 'closed');
});

test('向量：连续失败触发熔断，熔断期间快速失败不打上游', async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    return jsonRes({ error: { message: 'boom' } }, 500);
  };
  for (let i = 0; i < 3; i++) {
    await assert.rejects(() => embedTexts(['挂'], { retries: 0 }), (e) => e.code === 'embed_http');
  }
  assert.equal(embeddingStatus().breaker.state, 'open');
  const before = n;
  await assert.rejects(
    () => embedTexts(['熔断'], { retries: 0 }),
    (e) => e.code === 'embed_circuit_open'
  );
  assert.equal(n, before, '熔断打开时不应再请求上游');
});

test('向量：未配置 Key 时快速失败为 embed_not_configured', async () => {
  delete process.env.EMBEDDING_API_KEY;
  await assert.rejects(
    () => embedTexts(['无 Key']),
    (e) => e.code === 'embed_not_configured'
  );
});
