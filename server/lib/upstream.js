// 上游请求构造与执行（OpenAI 兼容 + Anthropic）：从 routes/ai.js 拆出，便于单测与后台自检复用。
//
// 稳定性与兼容性增强（结合 ZCode 空回复重试与 SSE 错误块处理经验）：
//   1. 超时计时器覆盖 fetch + 读响应体全程；超时/断网不记 Key 坏（keyBad:false）；
//   2. 非 2xx 响应也安全读取错误体（≤64KB 截断），用于业务码分类（1113 欠费、1302 限流、max_tokens 参数错等），
//      但对外只回标准错误码，绝不透传上游原文（防泄露账号信息）；
//   3. 自动支持 stream:true 的 SSE 聚合（部分中转站/魔搭模型限制非流式）；
//      SSE 内的 `data: {"error":...}` 错误块也会被识别为失败，而不是静默吞成空回复；
//   4. 思考模型（DeepSeek-R1 / Qwen3 / GLM-Z1 等）max_tokens 被 reasoning_content 吃光导致正文为空时：
//      绝不把思维链当答案发给用户！返回 `reasoning_budget` 让上层放大 max_tokens 原地重试一次；
//      普通空回复返回 `empty`，由上层按 ZCode `EMPTY_COMPLETION_MAX_RETRIES = 1` 原地重试一次再换候选。
import { contentText } from './validate.js';
import {
  classifyUpstreamFailure,
  timeoutFailure,
  networkFailure,
  emptyFailure,
  badShapeFailure
} from './aierror.js';

export const UPSTREAM_MAX_BYTES = 2 * 1024 * 1024;
export const UPSTREAM_ERROR_MAX_BYTES = 64 * 1024;

/** 带体积上限地读上游响应体：超限即中止读取；truncate=true 时读满上限后取消剩余流并返回已读部分（用于错误体） */
export async function readUpstreamText(res, maxBytes = UPSTREAM_MAX_BYTES, opts = {}) {
  const truncate = !!opts.truncate;
  const declared = Number(res.headers?.get?.('content-length') || 0);
  if (!truncate && declared > maxBytes) throw new Error('upstream_too_large');
  let buf = '';
  const reader = res.body?.getReader?.();
  if (!reader) {
    const t = await res.text();
    if (Buffer.byteLength(t) > maxBytes) {
      if (truncate) return t.slice(0, maxBytes);
      throw new Error('upstream_too_large');
    }
    return t;
  }
  const dec = new TextDecoder();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      buf += dec.decode(value, { stream: true });
      if (total > maxBytes) {
        if (truncate) {
          try { await reader.cancel(); } catch { /* 已关闭 */ }
          return buf.slice(0, maxBytes);
        }
        throw new Error('upstream_too_large');
      }
    }
    buf += dec.decode();
    return buf;
  } catch (e) {
    try { await reader.cancel(); } catch { /* 已关闭 */ }
    throw e;
  }
}

/**
 * OpenAI 多模态 content → Anthropic content block。
 */
export function toAnthropicMessages(list) {
  const out = [];
  for (const m of list) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content });
      continue;
    }
    const blocks = [];
    for (const p of m.content || []) {
      if (p.type === 'text') {
        blocks.push({ type: 'text', text: p.text });
        continue;
      }
      if (p.type === 'video_url') return { error: 'anthropic_no_video' };
      const url = p.image_url && p.image_url.url;
      if (typeof url !== 'string' || !url) continue;
      const dm = /^data:(image\/[a-z0-9.+-]+);base64,(.*)$/i.exec(url);
      if (dm) {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: dm[1], data: dm[2] } });
      } else {
        blocks.push({ type: 'image', source: { type: 'url', url } });
      }
    }
    if (!blocks.length) continue;
    out.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: blocks });
  }
  return { messages: out };
}

/** 把 system 合并进首条 user 消息（兼容 o1 / 部分推理模型禁止 system role 的中转实现） */
export function foldSystemIntoUser(messages) {
  const sys = messages
    .filter(m => m.role === 'system')
    .map(m => contentText(m.content))
    .filter(Boolean)
    .join('\n\n');
  const rest = messages.filter(m => m.role !== 'system').map(m => ({ ...m }));
  if (!sys) return rest;
  const firstUser = rest.find(m => m.role === 'user');
  if (!firstUser) return [{ role: 'user', content: sys }, ...rest];
  if (typeof firstUser.content === 'string') {
    firstUser.content = sys + '\n\n' + firstUser.content;
  } else if (Array.isArray(firstUser.content)) {
    firstUser.content = [{ type: 'text', text: sys }, ...firstUser.content];
  }
  return rest;
}

// cred: {protocol, baseUrl, model, apiKey}
// extra: { stream, maxCompletionTokens, dropTemperature, mergeSystem }
export function buildUpstream(cred, messages, temperature, maxTokens, extra = {}) {
  let url;
  let headers;
  let body;
  const base = String(cred.baseUrl || '').trim().replace(/\/+$/, '');
  const stream = !!extra.stream;
  const adjusted = extra.mergeSystem ? foldSystemIntoUser(messages) : messages;

  if (cred.protocol === 'anthropic') {
    url = base + '/messages';
    headers = {
      'content-type': 'application/json',
      'anthropic-version': '2023-06-01',
      'x-api-key': cred.apiKey
    };
    if (extra.browserDirect) headers['anthropic-dangerous-direct-browser-access'] = 'true';
    const sysText = messages
      .filter(m => m.role === 'system')
      .map(m => contentText(m.content))
      .filter(Boolean)
      .join('\n\n');
    const conv = toAnthropicMessages(messages.filter(m => m.role !== 'system'));
    if (conv.error) return { skip: conv.error };
    const payload = {
      model: cred.model,
      system: sysText,
      messages: conv.messages,
      max_tokens: maxTokens,
      stream
    };
    if (!extra.dropTemperature) payload.temperature = temperature;
    body = JSON.stringify(payload);
  } else {
    url = base + '/chat/completions';
    headers = {
      'content-type': 'application/json',
      authorization: 'Bearer ' + cred.apiKey
    };
    const payload = {
      model: cred.model,
      messages: adjusted,
      stream
    };
    if (extra.maxCompletionTokens) payload.max_completion_tokens = maxTokens;
    else payload.max_tokens = maxTokens;
    if (!extra.dropTemperature) payload.temperature = temperature;
    if (stream) payload.stream_options = { include_usage: true };
    body = JSON.stringify(payload);
  }
  return { url, headers, body };
}

/** 从非流式 JSON 或 SSE 聚合结果中提取正文与元信息（绝不把 reasoning_content 当正文返回） */
export function extractResult(data, protocol) {
  if (!data || typeof data !== 'object') return { content: '', reasoning: '', finishReason: '' };
  if (protocol === 'anthropic') {
    let content = '';
    let reasoning = '';
    if (Array.isArray(data.content)) {
      for (const b of data.content) {
        if (!b || typeof b !== 'object') continue;
        if (b.type === 'thinking' || b.type === 'redacted_thinking') {
          if (typeof b.thinking === 'string') reasoning += b.thinking;
        } else if (typeof b.text === 'string') {
          content += b.text;
        }
      }
    }
    return { content, reasoning, finishReason: data.stop_reason || '' };
  }
  const choice = Array.isArray(data.choices) ? data.choices[0] : null;
  const msg = choice?.message || choice?.delta || {};
  let content = '';
  if (typeof msg.content === 'string') content = msg.content;
  else if (Array.isArray(msg.content)) {
    content = msg.content
      .filter(x => x && x.type !== 'thinking' && x.type !== 'reasoning')
      .map(x => (typeof x?.text === 'string' ? x.text : ''))
      .join('');
  }
  else if (typeof data.output_text === 'string') content = data.output_text;
  else if (typeof data.content === 'string') content = data.content;
  else if (typeof data.text === 'string') content = data.text;
  else if (typeof data.response === 'string') content = data.response; // Ollama 原生形状兼容
  let reasoning = '';
  if (typeof msg.reasoning_content === 'string') reasoning = msg.reasoning_content;
  else if (typeof msg.reasoning === 'string') reasoning = msg.reasoning;
  else if (Array.isArray(msg.content)) {
    // 部分推理模型把 thinking block 与 text block 一起放在 content 数组里
    for (const x of msg.content) {
      if (x && typeof x === 'object' && (x.type === 'reasoning' || x.type === 'thinking') && typeof x.text === 'string') {
        reasoning += x.text;
      }
    }
  }
  return { content, reasoning, finishReason: choice?.finish_reason || '' };
}

function textPartOfDelta(delta) {
  if (!delta || typeof delta !== 'object') return '';
  if (typeof delta.content === 'string') return delta.content;
  if (Array.isArray(delta.content)) return delta.content.map(x => (typeof x?.text === 'string' ? x.text : '')).join('');
  return '';
}

/** 聚合 SSE 文本：支持 OpenAI chat.completion.chunk 与 Anthropic 事件流，捕获流内 error 块 */
export function parseSseText(text, protocol) {
  let content = '';
  let reasoning = '';
  let finishReason = '';
  let errorPayload = null;
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith('data:')) continue;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    let obj;
    try { obj = JSON.parse(payload); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;
    if (obj.error || obj.type === 'error') {
      errorPayload = obj.error || obj;
      continue;
    }
    if (protocol === 'anthropic') {
      if (obj.type === 'content_block_delta' && obj.delta) {
        if (obj.delta.type === 'text_delta' || typeof obj.delta.text === 'string') content += obj.delta.text || '';
        else if (obj.delta.type === 'thinking_delta' || typeof obj.delta.thinking === 'string') reasoning += obj.delta.thinking || '';
      } else if (obj.type === 'message_delta' && obj.delta?.stop_reason) {
        finishReason = obj.delta.stop_reason;
      }
      continue;
    }
    const choice = Array.isArray(obj.choices) ? obj.choices[0] : null;
    if (choice) {
      content += textPartOfDelta(choice.delta);
      const r = choice.delta?.reasoning_content ?? choice.delta?.reasoning;
      if (typeof r === 'string') reasoning += r;
      if (choice.finish_reason) finishReason = choice.finish_reason;
    } else if (obj.type === 'response.output_text.delta' && typeof obj.delta === 'string') {
      // OpenAI Responses API SSE 兼容（部分网关转发）
      content += obj.delta;
    }
  }
  return { content, reasoning, finishReason, errorPayload };
}

function isStreamResponse(text, res) {
  const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
  if (ct.includes('text/event-stream')) return true;
  const t = text.trimStart();
  if (t.startsWith('{') || t.startsWith('[')) return false;
  return /^event:|^data:/m.test(text);
}

function failureToOut(f, httpStatus) {
  return {
    kind: 'fail',
    status: f.status,
    error: f.errorCode,
    log: f.logStatus,
    httpStatus: httpStatus || 0,
    retry: f.tryNext,
    retrySame: f.retrySame,
    keyBad: f.keyBad,
    failure: f
  };
}

/**
 * 执行一次上游请求并归类结果。
 * @param {object} cred {protocol, baseUrl, model, apiKey}
 * @param {Array} messages 已合并服务端 system 的消息
 * @param {number} temperature
 * @param {number} maxTokens
 * @param {number} timeoutMs 单次超时（覆盖 headers + body 读取）
 * @param {object} [opts] { extra?: buildUpstream extra, fetchImpl?, signal?, timeoutFailure?: fn }
 */
export async function runUpstreamAttempt(cred, messages, temperature, maxTokens, timeoutMs, opts = {}) {
  const up = buildUpstream(cred, messages, temperature, maxTokens, opts.extra || {});
  if (up.skip) return { kind: 'skip', skip: up.skip };

  const fetchFn = opts.fetchImpl || globalThis.fetch;
  const ac = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try { ac.abort(); } catch { /* ignore */ }
  }, Math.max(100, timeoutMs));
  const externalSignal = opts.signal;
  const onExternalAbort = () => { try { ac.abort(); } catch { /* ignore */ } };
  if (externalSignal) {
    if (externalSignal.aborted) onExternalAbort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    let res;
    try {
      res = await fetchFn(up.url, { method: 'POST', headers: up.headers, body: up.body, signal: ac.signal });
    } catch (e) {
      if (externalSignal?.aborted) return { kind: 'abort', status: 499, error: 'client_aborted', log: 'client_aborted', keyBad: false };
      if (timedOut || ac.signal.aborted || (e && e.name === 'AbortError')) {
        return failureToOut(timeoutFailure(), 0);
      }
      return failureToOut(networkFailure(), 0);
    }

    if (!res.ok) {
      let bodyText = '';
      try {
        bodyText = await readUpstreamText(res, UPSTREAM_ERROR_MAX_BYTES, { truncate: true });
      } catch {
        bodyText = '';
      }
      if (timedOut || ac.signal.aborted) return failureToOut(timeoutFailure(), 0);
      const retryAfter = res.headers?.get?.('retry-after');
      const f = classifyUpstreamFailure({ httpStatus: res.status, bodyText, retryAfter });
      return failureToOut(f, res.status);
    }

    let text;
    try {
      text = await readUpstreamText(res, UPSTREAM_MAX_BYTES, { truncate: false });
    } catch (e) {
      if (timedOut || ac.signal.aborted || externalSignal?.aborted) return failureToOut(timeoutFailure(), 0);
      return failureToOut({ ...badShapeFailure(), errorCode: 'upstream_too_large', logStatus: 'too_large' }, res.status);
    }

    let content = '';
    let reasoning = '';
    let finishReason = '';
    if (isStreamResponse(text, res)) {
      const s = parseSseText(text, cred.protocol);
      if (s.errorPayload) {
        const f = classifyUpstreamFailure({
          httpStatus: 400,
          bodyText: typeof s.errorPayload === 'string' ? s.errorPayload : JSON.stringify(s.errorPayload),
          envelopeError: true
        });
        return failureToOut(f, 200);
      }
      content = s.content;
      reasoning = s.reasoning;
      finishReason = s.finishReason;
    } else {
      let data;
      try { data = JSON.parse(text); } catch {
        return failureToOut(badShapeFailure(), res.status);
      }
      // 部分中转站 HTTP 200 却在 body 里返回 {error:...} 或 {code:1113, msg:...} 而没有 choices
      const probe = extractResult(data, cred.protocol);
      const hasErrorField = data && typeof data === 'object' && (data.error || (data.code && String(data.code) !== '0' && String(data.code) !== '200'));
      if (hasErrorField && !(probe.content && probe.content.trim())) {
        const f = classifyUpstreamFailure({ httpStatus: 400, bodyText: text, envelopeError: true });
        return failureToOut(f, 200);
      }
      content = probe.content;
      reasoning = probe.reasoning;
      finishReason = probe.finishReason;
    }

    if (content && content.trim()) return { kind: 'ok', content, finishReason };
    // 思考预算耗尽：reasoning_content 非空但正文空且 finish_reason 为 length/max_tokens（Anthropic 为 max_tokens）
    const budgetHit = finishReason === 'length' || finishReason === 'max_tokens' || reasoning.length > 200;
    const f = emptyFailure(!!(reasoning && reasoning.trim() && budgetHit));
    return failureToOut(f, res.status);
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}
