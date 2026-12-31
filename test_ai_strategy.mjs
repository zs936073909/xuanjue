// AI 后端容错与降级策略纯单元测试（不依赖 PostgreSQL，跑完即退出）
// 运行：node test_ai_strategy.mjs
import assert from 'node:assert/strict';

import {
  extractProviderError,
  classifyUpstreamFailure,
  classifyUpstreamLegacy,
  parseRetryAfterMs,
  retryWaitJitter
} from './server/lib/aierror.js';
import { createCooldownStore, accountKeyOf } from './server/lib/aicooldown.js';
import { buildUpstream, runUpstreamAttempt, parseSseText, extractResult } from './server/lib/upstream.js';
import { orderCandidateRows } from './server/lib/airouter.js';
import { parseSiteKey, allSiteCredentials } from './server/lib/sitekey.js';
import { createBridgeServer } from './server/bridge-server.mjs';

let pass = 0, fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log('✓ ' + name);
  } catch (e) {
    fail++;
    console.error('✗ ' + name + '\n  ' + (e && e.stack || e));
  }
}

await test('extractProviderError 兼容 error.code / 顶层 code / 字符串 error', () => {
  assert.equal(extractProviderError('{"error":{"code":"1113","message":"余额不足"}}').code, '1113');
  assert.equal(extractProviderError('{"code":1302,"msg":"触发限流"}').code, '1302');
  assert.equal(extractProviderError('{"error":"mock fail"}').message, 'mock fail');
  assert.equal(extractProviderError('plain html error').message, 'plain html error');
});

await test('ZCode 业务码：欠费码（含 HTTP 429 包装的 insufficient_quota 与 1113）绝不按普通限流等待', () => {
  const f1 = classifyUpstreamFailure({
    httpStatus: 429,
    bodyText: JSON.stringify({ error: { code: 'insufficient_quota', message: 'You exceeded your current quota' } }),
    retryAfter: '30'
  });
  assert.equal(f1.kind, 'quota');
  assert.equal(f1.status, 503);
  assert.equal(f1.errorCode, 'upstream_quota_exceeded');
  assert.equal(f1.skipAccount, true);
  assert.equal(f1.keyBad, false);
  assert.equal(f1.retrySame, false, '欠费不能原地退避重试');

  const f2 = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"code":"1113","message":"账户余额不足，请充值"}' });
  assert.equal(f2.kind, 'quota', 'BigModel 1113 必须识别为欠费而非参数错');

  const f3 = classifyUpstreamFailure({ httpStatus: 200, bodyText: '{"error":{"code":"credit_balance_exhausted"}}', envelopeError: true });
  assert.equal(f3.kind, 'quota', 'HTTP 200 包错误体也能识别欠费');
});

await test('ZCode 业务码：限流与过载区分可原地重试与直接换候选，不冤枉 Key', () => {
  const r1 = classifyUpstreamFailure({ httpStatus: 429, bodyText: '{"code":"1302","message":"触发限流"}', retryAfter: '2' });
  assert.equal(r1.kind, 'rate_limit');
  assert.equal(r1.retrySame, true);
  assert.equal(r1.retryAfterMs, 2000);
  assert.equal(r1.keyBad, false);

  const r2 = classifyUpstreamFailure({ httpStatus: 429, bodyText: '{"code":"3008","message":"并发上限"}' });
  assert.equal(r2.kind, 'rate_limit');
  assert.equal(r2.retrySame, false, '并发套餐封顶不原地死等');

  const o1 = classifyUpstreamFailure({ httpStatus: 429, bodyText: '{"error":{"code":"engine_overloaded_error"}}' });
  assert.equal(o1.kind, 'overload');
  assert.equal(o1.keyBad, false);
});

await test('网络业务码 1234 / 超窗 1261 / 404 / 超时 都不冤枉 Key', () => {
  const n = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"code":"1234","message":"Internal network error"}' });
  assert.equal(n.kind, 'network');
  assert.equal(n.keyBad, false);
  assert.equal(n.tryNext, true);

  const ctx = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"error":{"code":"context_length_exceeded","message":"maximum context length exceeded"}}' });
  assert.equal(ctx.kind, 'context_length');
  assert.equal(ctx.keyBad, false);
  assert.equal(ctx.tryNext, true);

  const nf = classifyUpstreamFailure({ httpStatus: 404, bodyText: 'not found' });
  assert.equal(nf.kind, 'model_missing');
  assert.equal(nf.keyBad, false);
  assert.ok(nf.cooldownMs >= 60000, '模型不存在要冷却模型名');
});

await test('关键修复：普通 HTTP 400 不再 fatal 终止全池，而是 tryNext=true 换下一候选', () => {
  const f = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"error":{"message":"some upstream validation error","type":"invalid_request_error"}}' });
  assert.equal(f.kind, 'param');
  assert.equal(f.tryNext, true, '400 绝不能杀掉整个候选池');
  assert.equal(f.keyBad, false);
  // 旧兼容接口 classifyUpstream(400) 以前返回 retry:false，现在必须为 true
  assert.equal(classifyUpstreamLegacy(400).retry, true);
});

await test('参数不兼容自动修复识别：max_completion_tokens / 减少 max_tokens / temperature / stream / system', () => {
  const a = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"error":{"message":"Unsupported parameter: max_tokens is not supported, use max_completion_tokens"}}' });
  assert.equal(a.paramFix, 'max_completion_tokens');
  const b = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"error":{"message":"max_tokens: 8192 exceeds model maximum of 4096"}}' });
  assert.equal(b.paramFix, 'reduce_max_tokens');
  const c = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"error":{"message":"temperature is not supported for this model"}}' });
  assert.equal(c.paramFix, 'drop_temperature');
  const d = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"error":{"message":"This model only supports stream:true, non-stream not supported"}}' });
  assert.equal(d.preferStream, true);
  const e = classifyUpstreamFailure({ httpStatus: 400, bodyText: '{"error":{"message":"system role is not supported for this model"}}' });
  assert.equal(e.paramFix, 'merge_system');
});

await test('Retry-After 解析与 ZCode 正向抖动（绝不早于上游要求时间）', () => {
  assert.equal(parseRetryAfterMs('2'), 2000);
  assert.equal(parseRetryAfterMs('0'), null, 'mock 或异常头 0 视为无等待');
  const now = Date.parse('2026-12-31T00:00:00Z');
  assert.equal(parseRetryAfterMs('Thu, 31 Dec 2026 00:00:05 GMT', now), 5000);
  for (let i = 0; i < 50; i++) {
    const j = retryWaitJitter(2000);
    assert.ok(j >= 2000 && j <= 2400, '抖动范围 [2000, 2400]，实际 ' + j);
  }
});

await test('冷却中心：超时/网络冷却模型但不连坐账户；欠费冷却账户下所有模型；成功即恢复', () => {
  let now = 1000000;
  const store = createCooldownStore({ now: () => now });
  const k1m1 = { keyId: 'key1', providerSlug: 'alpha', baseUrl: 'https://a.test/v1', model: 'm1', apiKey: 'sk-1' };
  const k1m2 = { keyId: 'key1', providerSlug: 'alpha', baseUrl: 'https://a.test/v1', model: 'm2', apiKey: 'sk-1' };
  const k2m1 = { keyId: 'key2', providerSlug: 'beta', baseUrl: 'https://b.test/v1', model: 'm1', apiKey: 'sk-2' };

  store.noteFailure(k1m1, { kind: 'timeout', cooldownMs: 30000 });
  assert.equal(store.isCooling(k1m1), true);
  assert.equal(store.isCooling(k1m2), false, '超时不应冷却整个账户的其它模型');
  assert.equal(store.order([k1m1, k1m2, k2m1])[0], k1m2, '冷却模型排到健康候选之后');

  store.noteFailure(k1m2, { kind: 'quota', cooldownMs: 900000, skipAccount: true });
  assert.equal(store.isCooling(k1m1), true, '欠费账户下其它模型也一起冷却');
  assert.equal(accountKeyOf(k1m1), accountKeyOf(k1m2));

  // 时间推进过冷却期 -> 自动恢复
  now += 20 * 60_000;
  assert.equal(store.isCooling(k1m1), false);
});

await test('跨厂商候选编排：同档位优先跨厂商交错，备用 Key 不挤占其它厂商位置，且不做 8 个硬截断', () => {
  const rows = [];
  // 甲厂 2 个模型 × 2 把 Key；乙厂、丙厂各 1 模型；共 4 厂商模型（>旧 MAX_ATTEMPTS*2 不截断验证再补第 12 家）
  const provs = [
    { slug: 'alpha', prio: 10, models: [['m-a1', 'easy'], ['m-a2', 'easy']], keys: ['ka1', 'ka2'] },
    { slug: 'beta', prio: 20, models: [['m-b1', 'easy']], keys: ['kb1'] },
    { slug: 'gamma', prio: 30, models: [['m-c1', 'easy']], keys: ['kc1'] }
  ];
  let mid = 1;
  for (const p of provs) {
    for (const [model, tier] of p.models) {
      const modelId = mid++;
      for (const k of p.keys) {
        rows.push({
          model_id: modelId, model, tier, priority: p.prio, key_status: 'active',
          slug: p.slug, protocol: 'openai', base_url: 'https://' + p.slug + '.test/v1',
          key_id: p.slug + '-' + k, plain: k, _k: k
        });
      }
    }
  }
  for (let i = 4; i <= 12; i++) {
    rows.push({
      model_id: 100 + i, model: 'm-p' + i, tier: 'easy', priority: 100, key_status: 'active',
      slug: 'prov' + i, protocol: 'openai', base_url: 'https://p' + i + '.test/v1',
      key_id: 'k' + i, plain: 'key' + i
    });
  }
  const list = orderCandidateRows(rows, 'easy', { rotate: false, decryptRow: r => r.plain });
  assert.equal(list.length, 15, '13 个模型位 + 2 个备用 Key 全保留，不应在 MAX_ATTEMPTS*2 处硬截断候选');
  const head4 = list.slice(0, 4).map(c => c.providerSlug + ':' + c.model + ':' + c.apiKey);
  assert.deepEqual(head4.slice(0, 3), ['alpha:m-a1:ka1', 'beta:m-b1:kb1', 'gamma:m-c1:kc1']);
  assert.equal(new Set(head4).size, 4);
  assert.equal(new Set(list.slice(0, 4).map(c => c.providerSlug)).size, 4, '前 4 个候选必须是 4 个不同厂商的主 Key，甲厂备用 Key 不得排在乙厂前面');
  // 甲厂第二个模型在第三轮，甲厂备用 Key 在本档位末尾
  const m1SpareIdx = list.findIndex(c => c.model === 'm-a1' && c.apiKey === 'ka2');
  const alphaM2Idx = list.findIndex(c => c.model === 'm-a2');
  assert.ok(alphaM2Idx > -1 && m1SpareIdx > -1 && alphaM2Idx < m1SpareIdx, '同模型备用 Key 排在同档位主模型轮次之后');
});

await test('allSiteCredentials 返回 AI_SITE_KEY 里全部 | 分隔凭证（含带斜杠的模型名）', () => {
  const sk = parseSiteKey([
    'openai://sk-one-111111@https://api.deepseek.com/v1/deepseek-chat',
    'openai://ms-two-222222@https://api-inference.modelscope.cn/v1/Qwen/Qwen2.5-7B-Instruct'
  ].join(' | '));
  const all = allSiteCredentials(sk);
  assert.equal(all.length, 2);
  assert.equal(all[1].model, 'Qwen/Qwen2.5-7B-Instruct');
  assert.equal(all[1].baseUrl, 'https://api-inference.modelscope.cn/v1');
  assert.equal(all[1].source, 'site');
});

await test('buildUpstream 支持流式与参数修复开关，默认请求形态保持不变', () => {
  const cred = { protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1/', model: 'deepseek-chat', apiKey: 'sk-x' };
  const def = buildUpstream(cred, [{ role: 'user', content: 'hi' }], 0.5, 900);
  assert.deepEqual(JSON.parse(def.body), { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }], stream: false, max_tokens: 900, temperature: 0.5 });

  const mod = JSON.parse(buildUpstream(cred, [{ role: 'system', content: 'sys' }, { role: 'user', content: 'hi' }], 0.5, 900, {
    stream: true, maxCompletionTokens: true, dropTemperature: true, mergeSystem: true
  }).body);
  assert.equal(mod.stream, true);
  assert.equal(mod.max_completion_tokens, 900);
  assert.equal(mod.max_tokens, undefined);
  assert.equal(mod.temperature, undefined);
  assert.equal(mod.messages.length, 1);
  assert.equal(mod.messages[0].role, 'user');
});

await test('上游执行：SSE 聚合与 SSE 内 error 业务码块识别', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"reasoning_content":"想一下"}}]}',
    '',
    'data: {"choices":[{"delta":{"content":"你"}}]}',
    'data: {"choices":[{"delta":{"content":"好"}}]}',
    'data: [DONE]'
  ].join('\r\n');
  const r = await runUpstreamAttempt(
    { protocol: 'openai', baseUrl: 'https://up.test/v1', model: 'm', apiKey: 'sk-x' },
    [{ role: 'user', content: 'hi' }], 0.5, 100, 5000,
    {
      extra: { stream: true },
      fetchImpl: async () => ({ ok: true, status: 200, headers: { get: k => k === 'content-type' ? 'text/event-stream' : null }, text: async () => sse })
    }
  );
  assert.equal(r.kind, 'ok');
  assert.equal(r.content, '你好', '思维链不拼进正文');

  const sseErr = 'data: {"error":{"code":"1302","message":"触发限流"}}\n\n';
  const r2 = await runUpstreamAttempt(
    { protocol: 'openai', baseUrl: 'https://up.test/v1', model: 'm', apiKey: 'sk-x' },
    [{ role: 'user', content: 'hi' }], 0.5, 100, 5000,
    {
      extra: { stream: true },
      fetchImpl: async () => ({ ok: true, status: 200, headers: { get: k => k === 'content-type' ? 'text/event-stream' : null }, text: async () => sseErr })
    }
  );
  assert.equal(r2.kind, 'fail');
  assert.equal(r2.failure.kind, 'rate_limit');
});

await test('上游执行：推理模型思维链吃光预算时返回 reasoning_budget，绝不把思维链当答案输出', async () => {
  const r = await runUpstreamAttempt(
    { protocol: 'openai', baseUrl: 'https://up.test/v1', model: 'r1', apiKey: 'sk-x' },
    [{ role: 'user', content: 'hi' }], 0.5, 900, 5000,
    {
      fetchImpl: async () => ({
        ok: true, status: 200, headers: { get: () => null },
        text: async () => JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: '让我思考一下……' } }] })
      })
    }
  );
  assert.equal(r.kind, 'fail');
  assert.equal(r.failure.kind, 'reasoning_budget');
  assert.ok(!r.content, '绝不把 reasoning_content 当最终回复');
});

await test('上游执行：Anthropic 拼接所有 text block；超时与网络错误 keyBad=false；非流式无 .body 的错误 mock 兼容', async () => {
  const anth = await runUpstreamAttempt(
    { protocol: 'anthropic', baseUrl: 'https://up.test/v1', model: 'claude', apiKey: 'sk-ant' },
    [{ role: 'user', content: 'hi' }], 0.5, 100, 5000,
    {
      fetchImpl: async () => ({
        ok: true, status: 200, headers: { get: () => null },
        text: async () => JSON.stringify({ stop_reason: 'end_turn', content: [{ type: 'text', text: '甲' }, { type: 'text', text: '乙' }] })
      })
    }
  );
  assert.equal(anth.kind, 'ok');
  assert.equal(anth.content, '甲乙');

  // 超时（模拟永不 resolve 直到 abort 的 fetch）
  const tout = await runUpstreamAttempt(
    { protocol: 'openai', baseUrl: 'https://up.test/v1', model: 'slow', apiKey: 'sk-x' },
    [{ role: 'user', content: 'hi' }], 0.5, 100, 80,
    {
      fetchImpl: (url, o) => new Promise((resolve, reject) => {
        o.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
      })
    }
  );
  assert.equal(tout.kind, 'fail');
  assert.equal(tout.failure.kind, 'timeout');
  assert.equal(tout.keyBad, false, '超时绝不冤枉 Key');

  const net = await runUpstreamAttempt(
    { protocol: 'openai', baseUrl: 'https://up.test/v1', model: 'dead', apiKey: 'sk-x' },
    [{ role: 'user', content: 'hi' }], 0.5, 100, 5000,
    { fetchImpl: async () => { throw new TypeError('fetch failed'); } }
  );
  assert.equal(net.failure.kind, 'network');
  assert.equal(net.keyBad, false, '网络断连绝不冤枉 Key');

  // 旧测试 mock 形态：只有 text() 没有 body 流
  const badReq = await runUpstreamAttempt(
    { protocol: 'openai', baseUrl: 'https://up.test/v1', model: 'm', apiKey: 'sk-x' },
    [{ role: 'user', content: 'hi' }], 0.5, 100, 5000,
    {
      fetchImpl: async () => ({
        ok: false, status: 400, headers: { get: () => '0' },
        text: async () => JSON.stringify({ error: { message: 'max_tokens is not supported, use max_completion_tokens' } })
      })
    }
  );
  assert.equal(badReq.failure.paramFix, 'max_completion_tokens');
});

await test('同源代理桥 bridge-server：/v1 POST 透传鉴权与请求体且不盲目重试、GET 502 自动补一次、不透传上游 CORS 头、静态页正常', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url: String(url), method: opts.method, headers: opts.headers, body: opts.body ? opts.body.toString('utf8') : '' });
    if (String(url).endsWith('/health')) {
      return new Response(JSON.stringify({ ok: true, ts: 1 }), { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': 'https://evil.test' } });
    }
    if (opts.method === 'POST' && String(url).endsWith('/v1/ai/chat')) {
      return new Response(JSON.stringify({ error: 'upstream_quota_exceeded' }), { status: 503, headers: { 'content-type': 'application/json' } });
    }
    if (String(url).endsWith('/v1/ai/config')) {
      const n = calls.filter(c => c.url.endsWith('/v1/ai/config')).length;
      if (n === 1) return new Response('bad gateway', { status: 502, headers: { 'content-type': 'text/plain' } });
      return new Response(JSON.stringify({ usable: true }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 200 });
  };

  const routes = new Map([['/', { html: 'index.html' }], ['/index.html', { html: 'index.html' }]]);
  const server = createBridgeServer({ upstream: 'https://render-upstream.test', routes, fetchImpl: fakeFetch });
  // bridge 的静态 HTML 走 import.meta.url 的 html/ 目录：测试代理路由即可，静态 404 不影响断言
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const h = await fetch(base + '/health');
    assert.equal(h.status, 200);
    assert.equal(h.headers.get('access-control-allow-origin'), null, '同源代理不应透传上游 CORS 头');

    const c = await fetch(base + '/v1/ai/chat', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer tok-123' }, body: JSON.stringify({ messages: [{ role: 'user', content: '你好' }] }) });
    assert.equal(c.status, 503);
    assert.equal((await c.json()).error, 'upstream_quota_exceeded');
    const chatCalls = calls.filter(x => x.url.endsWith('/v1/ai/chat'));
    assert.equal(chatCalls.length, 1, 'POST chat 遇到 503 不在桥接层盲目重复扣费');
    assert.equal(chatCalls[0].headers.authorization, 'Bearer tok-123');
    assert.equal(JSON.parse(chatCalls[0].body).messages[0].content, '你好');

    const cfg = await fetch(base + '/v1/ai/config');
    assert.equal(cfg.status, 200, 'GET 遇到 502 桥接层应自动补一次');
    assert.equal(cfg.headers.get('access-control-allow-origin'), null);

    const m405 = await fetch(base + '/other', { method: 'POST' });
    assert.equal(m405.status, 405);
  } finally {
    await new Promise(r => server.close(r));
  }
});

console.log('\nAI 策略单元测试：通过 ' + pass + '，失败 ' + fail);
process.exit(fail ? 1 : 0);
