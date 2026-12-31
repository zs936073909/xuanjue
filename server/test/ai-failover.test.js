// AI 故障转移深度回归测试（真实 PostgreSQL + 打桩上游 fetch）
//
// 钉死线上「总是调用不上模型」的几个直接根因的修复：
//   1. 池子里连续 5 个坏候选（超过旧 MAX_ATTEMPTS=4）不再把 AI_SITE_KEY 挡在门外；
//   2. AI_SITE_KEY 里 | 分隔的所有备用 Key 在同一次请求内都能轮到（第 1 把欠费自动用第 2 把）；
//   3. 同一账户 Key 欠费（含 HTTP 429 包 insufficient_quota）直接跳过该账户其它模型，不傻等 Retry-After；
//   4. 推理模型 max_tokens 被思维链吃光时自动放大预算原地重试，不把思维链当回复；
//   5. 上游要求 stream:true 时自动切 SSE 解析兜底。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';

const PORT = 18795;
const BASE = 'http://127.0.0.1:' + PORT;
const DB = process.env.DATABASE_URL || 'postgres://xuanjue:xuanjue@127.0.0.1:5432/xuanjue_test';

const SITE_KEY_A = 'sk-site-aaaa-111111';
const SITE_KEY_B = 'sk-site-bbbb-222222';
const SITE_SPEC = [
  'openai://' + SITE_KEY_A + '@https://mock-site-a.test/v1/site-model-a',
  'openai://' + SITE_KEY_B + '@https://mock-site-b.test/v1/site-model-b'
].join('|');

let app = null;
const pool = new pg.Pool({ connectionString: DB });
let USER_TOKEN = null;

before(async () => {
  const client = await pool.connect();
  try {
    await client.query({ text: fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'), simple: true });
    await client.query(
      'truncate users, devices, snapshots, ops, audit_log, ai_proxy_config, ai_usage, admins, ai_providers, ai_models, ai_keys, ai_routing_log restart identity cascade'
    );
  } finally {
    client.release();
  }

  process.env.DATABASE_URL = DB;
  process.env.JWT_SECRET = 'test-secret-failover-' + Date.now();
  process.env.PORT = String(PORT);
  process.env.LOG_LEVEL = 'fatal';
  process.env.ALLOW_SIGNUP = 'true';
  process.env.CORS_ORIGINS = '*';
  process.env.AI_PROXY_ENABLED = 'true';
  process.env.AI_DAILY_LIMIT = '50';
  process.env.AI_RATE_PER_MINUTE = '100';
  process.env.AI_KEY_MASTER = Buffer.alloc(32, 9).toString('base64');
  process.env.AI_SITE_KEY = SITE_SPEC;
  process.env.AI_UPSTREAM_TIMEOUT_MS = '2000';

  const { build } = await import('../index.js');
  app = await build();
  await app.listen({ port: PORT, host: '127.0.0.1' });

  // 5 家各 1 模型（验证 >4 个坏候选后仍能走到站长 Key）
  for (let i = 1; i <= 5; i++) {
    const hex = '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
    await pool.query(
      `insert into ai_providers (id, slug, name, protocol, base_url) values ($1,$2,$3,'openai',$4)`,
      [hex, 'p' + i, '厂' + i, 'https://mock-p' + i + '.test/v1']
    );
    await pool.query(`insert into ai_models (provider_id, model, tier, priority) values ($1,$2,'easy',10)`, [hex, 'model-p' + i]);
    await pool.query(`insert into ai_keys (provider_id, label, key_plain) values ($1,$2,$3)`, [hex, 'K' + i, 'sk-pool-' + i + '-key-123']);
  }

  const reg = await fetch(BASE + '/v1/auth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: 'failover-user-' + Date.now(), recovery: 'failover-recovery-2026', deviceName: 'failover-dev' })
  });
  assert.equal(reg.status, 200);
  USER_TOKEN = (await reg.json()).access;
});

after(async () => {
  await app?.close();
  await pool.end();
});

// ---------- 上游打桩：规则为函数 (bodyObj, callCount) => {status, body, headers, rawSse} ----------
let MOCK = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url && url.url ? url.url : url);
  if (MOCK && /^https:\/\/mock-/.test(u)) {
    const host = u.match(/^https:\/\/(mock-[a-z0-9-]+\.test)/)[1];
    const bodyObj = opts && opts.body ? JSON.parse(opts.body) : {};
    MOCK.calls.push({ host, url: u, body: bodyObj });
    const spec = MOCK.rules[host];
    const nth = MOCK.calls.filter(c => c.host === host).length;
    const rule = (typeof spec === 'function' ? spec(bodyObj, nth) : spec) || { status: 404, body: { error: { message: 'model not found' } } };
    const status = rule.status || 200;
    const text = rule.rawSse !== undefined ? rule.rawSse : JSON.stringify(rule.body || { choices: [{ message: { role: 'assistant', content: 'ok' } }] });
    return {
      ok: status < 400,
      status,
      headers: { get: (k) => {
        if (k === 'content-type') return rule.rawSse !== undefined ? 'text/event-stream' : 'application/json';
        if (k === 'retry-after') return rule.retryAfter || null;
        return null;
      } },
      text: async () => text
    };
  }
  return realFetch(url, opts);
};

async function withMock(rules, fn) {
  const calls = [];
  MOCK = { calls, rules };
  try { await fn(calls); } finally { MOCK = null; }
}

async function resetPoolState() {
  await pool.query(`update ai_keys set status='active', fails=0`);
  await pool.query(`update ai_models set enabled=true`);
  await pool.query(`update ai_models set enabled=false where model in ('model-q1','model-q2','reasoner-m','sse-m')`);
  const { _resetAiRuntimeState } = await import('../routes/ai.js');
  _resetAiRuntimeState();
}

async function chat(body = {}) {
  const r = await fetch(BASE + '/v1/ai/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + USER_TOKEN },
    body: JSON.stringify({ messages: [{ role: 'user', content: '今天适合谈合作吗？' }], difficulty: 'easy', ...body })
  });
  return { status: r.status, body: await r.json() };
}

test('降级链路不被 MAX_ATTEMPTS=4 截断：5 个池候选全 404 后，轮到站长第 1 把（欠费）再轮到第 2 把成功', async () => {
  await resetPoolState();
  await withMock({
    'mock-site-a.test': { status: 429, body: { error: { code: 'insufficient_quota', message: 'insufficient quota' } } },
    'mock-site-b.test': { status: 200, body: { choices: [{ message: { content: '第二把站长Key的答案' } }] } }
  }, async (calls) => {
    const r = await chat();
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.source, 'site');
    assert.equal(r.body.content, '第二把站长Key的答案');
    const hosts = calls.map(c => c.host);
    for (let i = 1; i <= 5; i++) assert.ok(hosts.includes('mock-p' + i + '.test'), '第 ' + i + ' 个池模型候选不应被 4 次上限截掉');
    assert.ok(hosts.includes('mock-site-a.test'), '站长第 1 把 Key 应被尝试');
    assert.ok(hosts.includes('mock-site-b.test'), '站长第 2 把备用 Key 应在同次请求内被轮到');
    assert.ok(hosts.indexOf('mock-site-a.test') > hosts.indexOf('mock-p5.test'), '模型池候选应优先于站长兜底');
  });
  // 404 与 402 欠费都不该把池里 Key 的连续失败计数加上
  const k = await pool.query(`select count(*)::int as bad from ai_keys where fails > 0 or status <> 'active'`);
  assert.equal(k.rows[0].bad, 0, '404 / 欠费绝不能污染池 Key 的失败计数');
});

test('欠费账户连坐跳过：同一 Key 下多个模型不重复白撞，且不睡等 30 秒 Retry-After', async () => {
  await resetPoolState();
  // 单独加一个带 2 个模型的厂商 pq，共用一把 Key
  const hex = '00000000-0000-4000-8000-0000000000f1';
  await pool.query(`insert into ai_providers (id, slug, name, protocol, base_url) values ($1,'pq','欠费厂','openai','https://mock-pq.test/v1') on conflict (id) do nothing`, [hex]);
  await pool.query(`insert into ai_models (provider_id, model, tier, priority) values ($1,'model-q1','easy',1),($1,'model-q2','easy',2)` , [hex]);
  await pool.query(`insert into ai_keys (provider_id, label, key_plain) select $1,'QKey','sk-quota-key-abcdef' where not exists (select 1 from ai_keys where provider_id=$1)`, [hex]);
  // 其它 5 家 pool 模型临时禁用，只留 pq 两模型 + 站长 Key
  await pool.query(`update ai_models set enabled=false where model like 'model-p%'`);
  try {
    await withMock({
      'mock-pq.test': { status: 429, retryAfter: '30', body: { error: { code: 'insufficient_quota', message: 'insufficient_quota' } } },
      'mock-site-b.test': { status: 200, body: { choices: [{ message: { content: 'site-b-rescue' } }] } }
    }, async (calls) => {
      const t0 = Date.now();
      const r = await chat();
      const elapsed = Date.now() - t0;
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.content, 'site-b-rescue');
      const pqCalls = calls.filter(c => c.host === 'mock-pq.test');
      assert.equal(pqCalls.length, 1, '同一把欠费 Key 的第 2 个模型不应再撞第二次');
      assert.ok(elapsed < 5000, '欠费绝不能傻等 30s Retry-After，实际耗时 ' + elapsed + 'ms');
    });
  } finally {
    await pool.query(`update ai_models set enabled=false where model in ('model-q1','model-q2')`);
    await pool.query(`update ai_models set enabled=true where model like 'model-p%'`);
  }
});

test('推理模型思维链耗尽 max_tokens：自动放大输出预算原地重试，返回正文而非思维链', async () => {
  await resetPoolState();
  await pool.query(`update ai_models set enabled=false`);
  const hex = '00000000-0000-4000-8000-0000000000f2';
  await pool.query(`insert into ai_providers (id, slug, name, protocol, base_url) values ($1,'reasoner','推理厂','openai','https://mock-reason.test/v1') on conflict (id) do nothing`, [hex]);
  await pool.query(`insert into ai_models (provider_id, model, tier, priority) values ($1,'reasoner-m','easy',1)`, [hex]);
  await pool.query(`insert into ai_keys (provider_id, label, key_plain) select $1,'RKey','sk-reason-key-123456' where not exists (select 1 from ai_keys where provider_id=$1)`, [hex]);
  await pool.query(`update ai_models set enabled=true where model='reasoner-m'`);

  try {
    await withMock({
      'mock-reason.test': (body, n) => {
        if (n === 1) return { status: 200, body: { choices: [{ finish_reason: 'length', message: { role: 'assistant', content: '', reasoning_content: '这是一段被截断的内部思维链，绝不该发给用户' } }] } };
        return { status: 200, body: { choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '真正的最终回答' } }] } };
      }
    }, async (calls) => {
      const r = await chat({ difficulty: 'easy' });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.content, '真正的最终回答', '返回正文，不能拿 reasoning_content 冒充');
      const rs = calls.filter(c => c.host === 'mock-reason.test');
      assert.equal(rs.length, 2, '推理预算不足应原地补预算重试一次');
      assert.ok(rs[1].body.max_tokens > rs[0].body.max_tokens, '第二次 max_tokens 必须放大：' + rs[0].body.max_tokens + ' → ' + rs[1].body.max_tokens);
    });
  } finally {
    await pool.query(`update ai_models set enabled=true where model like 'model-p%'`);
  }
});

test('上游要求流式：400 提示需 stream 时自动用 stream:true 重试并解析 SSE', async () => {
  await resetPoolState();
  await pool.query(`update ai_models set enabled=false`);
  const hex = '00000000-0000-4000-8000-0000000000f3';
  await pool.query(`insert into ai_providers (id, slug, name, protocol, base_url) values ($1,'sseonly','流式厂','openai','https://mock-sse.test/v1') on conflict (id) do nothing`, [hex]);
  await pool.query(`insert into ai_models (provider_id, model, tier, priority) values ($1,'sse-m','easy',1)`, [hex]);
  await pool.query(`insert into ai_keys (provider_id, label, key_plain) select $1,'SKey','sk-sse-key-1234567' where not exists (select 1 from ai_keys where provider_id=$1)`, [hex]);
  await pool.query(`update ai_models set enabled=true where model='sse-m'`);
  // 站长 Key 模型在 mock 默认规则下也会返回非流式 ok，这里让它失败，确保只有流式候选成功
  try {
    await withMock({
      'mock-sse.test': (body) => {
        if (body.stream !== true) {
          return { status: 400, body: { error: { message: 'This model requires stream:true, non-stream is not supported' } } };
        }
        return { status: 200, rawSse: 'data: {"choices":[{"delta":{"content":"流式"}}]}\n\ndata: {"choices":[{"delta":{"content":"成功"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n' };
      },
      'mock-site-a.test': { status: 500, body: { error: 'fail' } },
      'mock-site-b.test': { status: 500, body: { error: 'fail' } }
    }, async (calls) => {
      const r = await chat();
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.content, '流式成功');
      const ss = calls.filter(c => c.host === 'mock-sse.test');
      assert.equal(ss.length, 2);
      assert.equal(ss[0].body.stream, false);
      assert.equal(ss[1].body.stream, true);
    });
  } finally {
    await pool.query(`update ai_models set enabled=true where model like 'model-p%'`);
  }
});

test('/v1/ai/config 新增 pool_available 与 usable 字段，且 Key 明文不外泄', async () => {
  await resetPoolState();
  const r = await fetch(BASE + '/v1/ai/config', { headers: { authorization: 'Bearer ' + USER_TOKEN } });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.pool_available, true);
  assert.equal(j.usable, true);
  assert.ok(!JSON.stringify(j).includes(SITE_KEY_A) && !JSON.stringify(j).includes(SITE_KEY_B));
});
