// AI 调用稳定性测试：失败退回额度、404 模型短期冷却、单候选自动重试
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';

const PORT = 18790;
const BASE = 'http://127.0.0.1:' + PORT;
const DB = process.env.DATABASE_URL || 'postgres://xuanjue:xuanjue@127.0.0.1:5432/xuanjue_test';

let app = null;
let USER_TOKEN = null;
const pool = new pg.Pool({ connectionString: DB });

before(async () => {
  const client = await pool.connect();
  try {
    await client.query({
      text: fs.readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'),
      simple: true
    });
    await client.query(
      'truncate users, devices, snapshots, ops, audit_log, ai_proxy_config, ai_usage, admins, ai_providers, ai_models, ai_keys, ai_routing_log restart identity cascade'
    );
  } finally {
    client.release();
  }

  process.env.DATABASE_URL = DB;
  process.env.JWT_SECRET = 'test-secret-resil-' + Date.now();
  process.env.PORT = String(PORT);
  process.env.LOG_LEVEL = 'fatal';
  process.env.ALLOW_SIGNUP = 'true';
  process.env.CORS_ORIGINS = '*';
  process.env.AI_PROXY_ENABLED = 'true';
  process.env.AI_DAILY_LIMIT = '50';
  process.env.AI_RATE_PER_MINUTE = '100';

  const { build } = await import('../index.js');
  app = await build();
  await app.listen({ port: PORT, host: '127.0.0.1' });

  await pool.query(
    `insert into ai_providers (id, slug, name, protocol, base_url) values
       ('00000000-0000-4000-8000-0000000000c1','alpha','甲厂','openai','https://mock-a.test/v1'),
       ('00000000-0000-4000-8000-0000000000c2','beta','乙厂','openai','https://mock-b.test/v1')`
  );
  await pool.query(
    `insert into ai_models (provider_id, model, tier, priority) values
       ('00000000-0000-4000-8000-0000000000c1','a-small','easy',10),
       ('00000000-0000-4000-8000-0000000000c1','a-mid','mid',10),
       ('00000000-0000-4000-8000-0000000000c2','b-small','easy',20)`
  );
  await pool.query(
    `insert into ai_keys (id, provider_id, label, key_plain) values
       ('00000000-0000-4000-8000-0000000000d1','00000000-0000-4000-8000-0000000000c1','甲厂Key','sk-alpha-resil'),
       ('00000000-0000-4000-8000-0000000000d2','00000000-0000-4000-8000-0000000000c2','乙厂Key','sk-beta-resil')`
  );
});

after(async () => {
  await app?.close();
  await pool.end();
});

async function api(path, opts = {}) {
  const r = await fetch(BASE + path, {
    method: opts.method || 'GET',
    headers: {
      'content-type': 'application/json',
      ...(opts.token ? { authorization: 'Bearer ' + opts.token } : {})
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  });
  const text = await r.text();
  let json;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
  return { status: r.status, body: json };
}

let MOCK = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  const u = String(url && url.url ? url.url : url);
  if (MOCK && /^https:\/\/mock-[ab]\.test\//.test(u)) {
    MOCK.calls.push(u);
    const host = u.match(/^https:\/\/(mock-[ab]\.test)/)[1];
    let rule = MOCK.perHost[host] || {};
    if (typeof rule === 'function') rule = rule(MOCK.calls.length, u);
    if (rule.status && rule.status >= 400) {
      return {
        ok: false,
        status: rule.status,
        headers: { get: () => '0' },
        text: async () => JSON.stringify({ error: 'mock fail' })
      };
    }
    const text = JSON.stringify({
      choices: [{ message: { role: 'assistant', content: rule.content || 'mock reply' } }]
    });
    return {
      ok: true,
      status: 200,
      headers: { get: () => String(Buffer.byteLength(text)) },
      text: async () => text
    };
  }
  return realFetch(url, opts);
};

async function withMock(perHost, fn) {
  const calls = [];
  MOCK = { calls, perHost };
  try { await fn(calls); } finally { MOCK = null; }
}

async function ensureUser() {
  if (USER_TOKEN) return USER_TOKEN;
  const reg = await api('/v1/auth/register', {
    method: 'POST',
    body: { token: 'resil-user-' + Date.now(), recovery: 'resil-recovery-2026', deviceName: 'resil-dev' }
  });
  assert.equal(reg.status, 200, JSON.stringify(reg.body));
  USER_TOKEN = reg.body.access;
  return USER_TOKEN;
}

test('上游全挂：失败后自动退回每日次数，用户不白扣额度', async () => {
  await ensureUser();
  const before = await api('/v1/ai/quota', { token: USER_TOKEN });
  const usedBefore = before.body.used || 0;

  await withMock({ 'mock-a.test': { status: 500 }, 'mock-b.test': { status: 500 } }, async () => {
    const r = await api('/v1/ai/chat', {
      method: 'POST',
      token: USER_TOKEN,
      body: { messages: [{ role: 'user', content: '你好' }], difficulty: 'easy' }
    });
    assert.ok(r.status >= 500, '全挂应返回 5xx，实际 ' + r.status);
    assert.equal(r.body.used, usedBefore, '失败响应里的 used 应已退回');
  });

  const afterR = await api('/v1/ai/quota', { token: USER_TOKEN });
  assert.equal(afterR.body.used || 0, usedBefore, '配额查询里次数也应保持未消耗');
});

test('模型 404：短期冷却后下一次请求不再先撞失效模型', async () => {
  await ensureUser();
  await withMock({ 'mock-a.test': { status: 404 }, 'mock-b.test': { content: 'beta-ok' } }, async (calls) => {
    const r = await api('/v1/ai/chat', {
      method: 'POST',
      token: USER_TOKEN,
      body: { messages: [{ role: 'user', content: '你好' }], difficulty: 'easy' }
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.provider, 'beta');
    assert.equal(calls.length, 2, '第一次应先撞甲厂 404 再降级乙厂');
  });

  await withMock({ 'mock-a.test': { content: 'alpha-ok' }, 'mock-b.test': { content: 'beta-ok' } }, async (calls) => {
    const r = await api('/v1/ai/chat', {
      method: 'POST',
      token: USER_TOKEN,
      body: { messages: [{ role: 'user', content: '你好' }], difficulty: 'easy' }
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.provider, 'beta', '冷却中的甲厂应被排到后面，直接命中乙厂');
    assert.equal(calls.length, 1, '冷却命中时只应打一次上游');
  });
});

test('单候选：网络失败自动重试一次后成功', async () => {
  await ensureUser();
  // 只留下甲厂 a-small 一个候选，确保走「单候选重试」分支
  await pool.query(`update ai_models set enabled = false where model <> 'a-small'`);

  let first = true;
  await withMock({
    'mock-a.test': () => {
      if (first) { first = false; return { status: 502 }; }
      return { content: 'retry-ok' };
    }
  }, async (calls) => {
    const r = await api('/v1/ai/chat', {
      method: 'POST',
      token: USER_TOKEN,
      body: { messages: [{ role: 'user', content: '你好' }], difficulty: 'easy' }
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.content, 'retry-ok');
    assert.equal(calls.length, 2, '单候选网络/5xx 失败后应重试一次');
  });
});
