// 上游失败分类：借鉴智谱官方开源 ZCode（zai-org/ZCode）适配器的业务码映射与终止语义分层。
// 参考文件：apps/zcode-cli/packages/adapters/src/model/failure-provider-business-codes.ts、retry-policy.ts
//
// 与 ZCode 的差异（多厂商池路由的第一性原理）：
//   ZCode 主要面向单厂商会话，终止型错误直接交还给用户处理；
//   本站是「多厂商 × 多模型 × 多 Key」候选池 —— 某家欠费/限流/模型下线时，
//   「终止」的正确语义是**终止当前账户/当前模型**，立即顺移到下一个独立候选，而不是终止整次提问。
//   核心铁律：
//     1. 欠费/额度（insufficient_quota、1113 等）绝不能当普通 429 反复退避等待；
//     2. 400 参数不兼容 / 404 模型名过期绝不能终止整个候选池（以前 `!out.retry -> fatal=true` 会杀掉后面所有健康厂商）；
//     3. 网络断连、超时与 Key 本身好坏无关，绝不记到 Key 的熔断计数上；
//     4. 尊重 Retry-After，且只加正向抖动（避免一批请求在同一毫秒一起醒来再次撞限流）。

// ZCode：需充值 / 调套餐 / 等长周期额度重置的终止型额度码（在多厂商池里 → 跳过该账户换别家）
const QUOTA_CODES = new Set([
  'insufficient_quota', 'credit_balance_exhausted', 'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded', 'organization_usage_limit_exceeded', 'exceeded_current_quota_error',
  'billing_hard_limit_reached', '2056', '20097', '1314', '1315', '1113',
  '1316', '1317', '1318', '1319', '1320', '1321'
]);

// ZCode：可恢复限流（并发/频率瞬时限流）
const RATE_RETRYABLE_CODES = new Set([
  '1302', '1303', '1305', '3002', 'rate_limit_reached_error', 'rate_limit_reached', 'rate_limit_error', 'rate_limit_exceeded'
]);
// ZCode：并发/套餐速率封顶但非瞬时可恢复（不原地睡等，直接换候选）
const RATE_SWITCH_CODES = new Set(['1304', '1308', '1309', '1310', '1311', '1313', '3008', '3009', '3010']);
// ZCode：引擎过载（provider overload）
const OVERLOAD_CODES = new Set(['1312', 'engine_overloaded_error', 'overloaded_error']);
// ZCode：业务码包装的网络故障（如 1234）
const NETWORK_CODES = new Set(['1234']);
// ZCode：超上下文窗口
const CONTEXT_CODES = new Set(['1261', 'context_length_exceeded']);
const MODEL_MISSING_CODES = new Set([
  '3006', 'model_not_found', 'model_not_found_error', 'invalid_model', 'model_does_not_exist', 'deployment_not_found'
]);
const AUTH_CODES = new Set([
  '1006', '3007', 'invalid_api_key', 'authentication_error', 'invalid_authentication_error',
  'incorrect_api_key_error', 'unauthorized'
]);

const RE_QUOTA_MSG = /insufficient[_\s-]*(quota|balance|credit)|余额不足|账户欠费|欠费|请充值|充值后|credit\s+balance|exceeded_current_quota|spend\s+limit|billing\s+(hard\s+)?limit|额度已(用尽|耗尽|用完)|免费额度.*(用完|耗尽)/i;
const RE_RATE_MSG = /rate\s*limit|too\s+many\s+requests|请求过于频繁|触发限流|频率限制|并发(数)?(已达|超过|上限)|qps.*(limit|exceed)|rpm.*(limit|exceed)/i;
const RE_OVERLOAD_MSG = /overloaded|engine\s+overload|服务器过载|系统繁忙|服务繁忙|capacity|资源紧张/i;
const RE_NET_BIZ_MSG = /^(500\s+)?internal\s+network\s+(error|failure)$|internal\s+network\s+error/i;
const RE_CONTEXT_MSG = /context[_\s-]*(length|window)|maximum\s+context|context.*exceed|too\s+many\s+tokens|prompt\s+is\s+too\s+long|超出.*上下文|上下文.*(超长|超出|长度限制)|token.*(超出|超过).*上限/i;
const RE_MODEL_MISSING_MSG = /model.*(not\s+found|does\s+not\s+exist|not\s+exist|no\s+such|is\s+invalid|deprecated|offline)|model_not_found|invalid\s+model|模型.*(不存在|已下线|已下架|未找到|无效)|找不到.*模型/i;
const RE_MODEL_PERM_MSG = /(model|模型).*(permission|access|not\s+(authorized|enabled|supported)|denied|无权限|没有权限|未开通|未授权|未开放)/i;
const RE_AUTH_MSG = /invalid\s+api\s*key|incorrect\s+api\s*key|authentication\s+failed|invalid\s+token|api\s*key.*(invalid|expired|revoked)|无效的?(api\s*key|密钥|令牌)|密钥错误/i;

const RE_MAX_COMPLETION = /max_completion_tokens/i;
const RE_MAX_TOKENS = /max_tokens/i;
const RE_MAX_TOKENS_TOO_LARGE = /(max_tokens).*(exceed|too\s+large|greater\s+than|must\s+be\s+(less|at\s+most)|maximum|范围|过大|超过|上限)|(exceed|greater\s+than|at\s+most).*max_tokens/i;
const RE_TEMP_UNSUPPORTED = /temperature/i;
const RE_STREAM_REQUIRED = /stream/i;
const RE_SYSTEM_ROLE = /(system\s+(role|message|prompt)|role.*system)/i;

function normCode(v) {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  if (!s || s === '0' || s === '200') return '';
  return s;
}

/** 从上游错误体提取业务码与说明：兼容 {error:{code,message}} / {code,msg} / {error:"..."} / 纯文本 */
export function extractProviderError(bodyText) {
  const raw = String(bodyText || '').slice(0, 8192);
  let data = null;
  if (raw.trim().startsWith('{')) {
    try { data = JSON.parse(raw); } catch { data = null; }
  }
  if (!data || typeof data !== 'object') {
    return { code: '', type: '', message: raw.trim().slice(0, 500), raw };
  }
  const err = data.error;
  const errObj = err && typeof err === 'object' ? err : {};
  const code = normCode(errObj.code ?? data.code ?? data.error_code);
  const type = normCode(errObj.type || data.type);
  const msgCandidates = [
    errObj.message, typeof err === 'string' ? err : '',
    data.message, data.msg, data.error_description, data.detail
  ];
  let message = '';
  for (const m of msgCandidates) {
    if (typeof m === 'string' && m.trim()) { message = m.trim(); break; }
  }
  return { code, type, message: message.slice(0, 500), raw };
}

/** 解析 Retry-After（秒数或 HTTP-date）；0 / 非法 / 已过去返回 null */
export function parseRetryAfterMs(value, now = Date.now()) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) {
    const ms = Math.round(Number(s) * 1000);
    if (!Number.isFinite(ms) || ms <= 0) return null;
    return Math.min(ms, 120_000);
  }
  const ts = Date.parse(s);
  if (!Number.isFinite(ts)) return null;
  const ms = ts - now;
  if (ms <= 0) return null;
  return Math.min(ms, 120_000);
}

/** ZCode 正向抖动：在外部给定的等待上追加 [0, min(20%, 5s)] 的正向抖动，绝不早于 provider 要求的时间 */
export function retryWaitJitter(waitMs, rand = Math.random) {
  const w = Number(waitMs);
  if (!Number.isFinite(w) || w <= 0) return 0;
  const spread = Math.min(w * 0.2, 5000);
  return Math.round(w + rand() * spread);
}

/** 本地退避：指数增长 + ±20% 抖动 */
export function localBackoffMs(attempt, baseMs = 400, maxMs = 4000, rand = Math.random) {
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attempt)));
  return Math.round(exp * (0.8 + rand() * 0.4));
}

function makeFailure(kind, fields) {
  return {
    kind,
    status: 502,
    errorCode: 'upstream_error',
    logStatus: 'upstream_error',
    retrySame: false,
    tryNext: true,
    keyBad: false,
    cooldownMs: 30_000,
    providerCooldownMs: 0,
    skipAccount: false,
    retryAfterMs: null,
    paramFix: null,
    preferStream: false,
    providerCode: '',
    ...fields
  };
}

export function timeoutFailure() {
  return makeFailure('timeout', {
    status: 504, errorCode: 'upstream_timeout', logStatus: 'timeout',
    retrySame: true, keyBad: false, cooldownMs: 30_000
  });
}

export function networkFailure() {
  return makeFailure('network', {
    status: 502, errorCode: 'upstream_unreachable', logStatus: 'unreachable',
    retrySame: true, keyBad: false, cooldownMs: 30_000
  });
}

export function emptyFailure(reasoningBudget = false) {
  if (reasoningBudget) {
    return makeFailure('reasoning_budget', {
      status: 502, errorCode: 'upstream_empty', logStatus: 'empty_reasoning_budget',
      retrySame: true, keyBad: false, cooldownMs: 0
    });
  }
  return makeFailure('empty', {
    status: 502, errorCode: 'upstream_empty', logStatus: 'upstream_empty',
    retrySame: true, keyBad: false, cooldownMs: 0
  });
}

export function badShapeFailure() {
  return makeFailure('bad_shape', {
    status: 502, errorCode: 'upstream_bad_shape', logStatus: 'bad_shape',
    retrySame: false, keyBad: false, cooldownMs: 20_000
  });
}

/**
 * 统一失败分类入口。
 * @param {{httpStatus:number, bodyText?:string, retryAfter?:string|number|null, envelopeError?:boolean, now?:number}} input
 */
export function classifyUpstreamFailure(input) {
  const httpStatus = Number(input?.httpStatus || 0);
  const envelope = !!input?.envelopeError;
  const { code, type, message, raw } = extractProviderError(input?.bodyText || '');
  const codeKey = code.toLowerCase();
  const typeKey = type.toLowerCase();
  const inSet = (set) => (codeKey && set.has(codeKey)) || (typeKey && set.has(typeKey));
  const msg = message || (envelope ? '' : raw);
  const retryAfterMs = parseRetryAfterMs(input?.retryAfter, input?.now || Date.now());
  const baseMeta = { providerCode: code || type || '', providerMessage: (message || '').slice(0, 200) };

  // 1. 欠费 / 长期额度封顶（最高优先级：OpenAI 常把 insufficient_quota 包在 HTTP 429 里！）
  if (inSet(QUOTA_CODES) || RE_QUOTA_MSG.test(msg) || (!envelope && RE_QUOTA_MSG.test(raw))) {
    return makeFailure('quota', {
      ...baseMeta,
      status: 503, errorCode: 'upstream_quota_exceeded', logStatus: 'upstream_quota_exceeded',
      retrySame: false, tryNext: true, keyBad: false, skipAccount: true,
      cooldownMs: 15 * 60_000, providerCooldownMs: 0
    });
  }

  // 2. 过载优先于 HTTP 429 泛化判断（ZCode 把 overloaded_error / 1312 单列为引擎过载而非普通限流）
  if (inSet(OVERLOAD_CODES) || RE_OVERLOAD_MSG.test(msg)) {
    return makeFailure('overload', {
      ...baseMeta,
      status: 503, errorCode: 'upstream_error', logStatus: 'upstream_overloaded',
      retrySame: false, keyBad: false, retryAfterMs,
      cooldownMs: 15_000, providerCooldownMs: retryAfterMs || 15_000
    });
  }
  if (inSet(RATE_RETRYABLE_CODES) || inSet(RATE_SWITCH_CODES) || (!envelope && httpStatus === 429) || RE_RATE_MSG.test(msg)) {
    const switchOnly = inSet(RATE_SWITCH_CODES);
    return makeFailure('rate_limit', {
      ...baseMeta,
      status: 503, errorCode: 'upstream_rate_limited', logStatus: 'rate_limited',
      retrySame: !switchOnly, keyBad: false, retryAfterMs,
      cooldownMs: retryAfterMs || 20_000, providerCooldownMs: retryAfterMs || 20_000
    });
  }

  // 3. 网络/传输层故障（业务码包装或网关层）——不关 Key 的事
  if (inSet(NETWORK_CODES) || RE_NET_BIZ_MSG.test(String(msg).trim())) {
    return makeFailure('network', {
      ...baseMeta,
      status: 502, errorCode: 'upstream_unreachable', logStatus: 'unreachable',
      retrySame: true, keyBad: false, cooldownMs: 30_000
    });
  }

  // 4. 上下文超窗 —— 换长上下文模型，不冤枉 Key
  if (inSet(CONTEXT_CODES) || RE_CONTEXT_MSG.test(msg)) {
    return makeFailure('context_length', {
      ...baseMeta,
      status: 502, errorCode: 'upstream_context_length', logStatus: 'upstream_context_length',
      retrySame: false, keyBad: false, cooldownMs: 0
    });
  }

  // 5. 模型不存在 / 未开通该模型 —— 冷却模型名，不冤枉 Key
  if (inSet(MODEL_MISSING_CODES) || RE_MODEL_MISSING_MSG.test(msg) || (httpStatus === 403 && RE_MODEL_PERM_MSG.test(msg))) {
    return makeFailure('model_missing', {
      ...baseMeta,
      status: 502, errorCode: 'upstream_not_found', logStatus: 'upstream_not_found',
      retrySame: false, keyBad: false, cooldownMs: 10 * 60_000
    });
  }

  // 6. 鉴权失败（401 / 403 / 业务码 1006 等）——这是 Key 本身的问题，其它 Key/厂商可继续
  if (httpStatus === 401 || inSet(AUTH_CODES) || (envelope && RE_AUTH_MSG.test(msg)) || (httpStatus === 403 && !RE_MODEL_PERM_MSG.test(msg))) {
    return makeFailure('auth', {
      ...baseMeta,
      status: 502, errorCode: 'upstream_unauthorized', logStatus: 'upstream_unauthorized',
      retrySame: false, keyBad: httpStatus === 401 || httpStatus === 403 || inSet(AUTH_CODES),
      skipAccount: true, cooldownMs: 10 * 60_000
    });
  }
  if (httpStatus === 404) {
    return makeFailure('model_missing', {
      ...baseMeta,
      status: 502, errorCode: 'upstream_not_found', logStatus: 'upstream_not_found',
      retrySame: false, keyBad: false, cooldownMs: 10 * 60_000
    });
  }
  if (httpStatus === 402) {
    return makeFailure('quota', {
      ...baseMeta,
      status: 503, errorCode: 'upstream_quota_exceeded', logStatus: 'upstream_quota_exceeded',
      retrySame: false, keyBad: false, skipAccount: true, cooldownMs: 15 * 60_000
    });
  }

  // 7. 超时（408 / 504）——不冤枉 Key
  if (httpStatus === 408 || httpStatus === 504) {
    return makeFailure('timeout', {
      ...baseMeta,
      status: 504, errorCode: 'upstream_timeout', logStatus: 'timeout',
      retrySame: true, keyBad: false, cooldownMs: 30_000
    });
  }

  // 8. 5xx 上游服务故障（跨请求隔离交给 ai_keys.fails 熔断机制；模型级冷却只用于 404 与超时/断网，
  //    避免一次上游 500 抖动就把模型雪藏、下次请求又绕过管理员设定的主模型）
  if (httpStatus >= 500) {
    return makeFailure('server', {
      ...baseMeta,
      status: 502, errorCode: 'upstream_error', logStatus: 'upstream_error',
      retrySame: true, keyBad: httpStatus !== 503, cooldownMs: 0
    });
  }

  // 9. 400/422/409 等请求参数/能力不兼容：能原地修参数就修一次，修不了也必须换下一个候选（绝不 fatal 全池！）
  const text = msg || raw;
  let paramFix = null;
  let preferStream = false;
  if (RE_MAX_TOKENS.test(text) && RE_MAX_TOKENS_TOO_LARGE.test(text)) {
    paramFix = 'reduce_max_tokens';
  } else if (RE_MAX_COMPLETION.test(text) || (RE_MAX_TOKENS.test(text) && /(unsupported|not\s+support|unknown|unrecognized|use\s+max_completion_tokens|不支持|未知参数)/i.test(text))) {
    paramFix = 'max_completion_tokens';
  } else if (RE_TEMP_UNSUPPORTED.test(text) && /(unsupported|not\s+support|does\s+not|only\s+|must\s+be\s+1|default|不支持|固定)/i.test(text)) {
    paramFix = 'drop_temperature';
  } else if (RE_STREAM_REQUIRED.test(text) && /(required|must|only|enable|不支持非流式|仅支持流式|需要.*流式|non-stream)/i.test(text)) {
    preferStream = true;
  } else if (RE_SYSTEM_ROLE.test(text) && /(not\s+support|unsupported|invalid|developer|role|不支持)/i.test(text)) {
    paramFix = 'merge_system';
  }

  if (httpStatus === 400 || httpStatus === 422 || httpStatus === 409 || httpStatus === 406 || httpStatus === 415 || envelope) {
    // 某些中转站对非流式请求直接报「请使用流式」且措辞不含上述精确词：带 stream 与不支持字样即可触发流式重试
    if (!preferStream && /stream/i.test(text) && /(support|支持)/i.test(text) && httpStatus !== 422) {
      preferStream = true;
    }
    return makeFailure('param', {
      ...baseMeta,
      status: 502, errorCode: 'upstream_rejected', logStatus: 'upstream_rejected',
      retrySame: !!(paramFix || preferStream), keyBad: false,
      paramFix, preferStream, cooldownMs: 15_000
    });
  }

  // 10. 兜底：其它未知 4xx 依然换下一个候选，绝不终止全池
  return makeFailure('unknown', {
    ...baseMeta,
    status: 502, errorCode: 'upstream_error', logStatus: 'upstream_error',
    retrySame: false, keyBad: false, cooldownMs: 15_000
  });
}

/** 兼容旧接口（airouter.classifyUpstream / admin 路由）：返回 {status: 日志状态, retry, keyBad} */
export function classifyUpstreamLegacy(status, bodyText = '', retryAfter = null) {
  const f = classifyUpstreamFailure({ httpStatus: status, bodyText, retryAfter });
  return { status: f.logStatus, retry: f.tryNext, keyBad: f.keyBad };
}
