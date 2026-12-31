/* 网页端自带模型 Key 直连（BYOK）与自动回落
 *
 * 解决：站长云端模型池欠费 / 未配置 AI_SITE_KEY / Render 后端故障时，网页 AI 完全不可用的问题。
 * 用户在「设置 → AI 模型」填入自己的 API Key 后：
 *   - mode = 'auto'（默认）：优先用云端免费额度，云端失败时自动改走本机直连，无需手动切换；
 *   - mode = 'byok_first'：优先用自己的 Key 直连，失败再回落云端；
 *   - mode = 'off'：关闭自带 Key 直连，只走云端。
 *
 * 隐私承诺：Key 只保存在当前浏览器 localStorage（xj_web_ai_direct），直连时只发给用户自己填写的厂商 baseUrl，
 * 不发送给玄决服务器，也不写入任何日志或云端同步数据。
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'xj_web_ai_direct';

  var PRESETS = {
    zhipu: {
      label: '智谱 BigModel（有免费 Flash 模型）',
      protocol: 'openai', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash',
      hint: 'bigmodel.cn 控制台「API Key」获取；glm-4-flash / glm-4.5-flash 常有免费额度'
    },
    deepseek: {
      label: 'DeepSeek 深度求索',
      protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat',
      hint: 'platform.deepseek.com 获取 Key；deepseek-chat 稳定便宜，deepseek-reasoner 为推理模型'
    },
    modelscope: {
      label: '魔搭 ModelScope（每日免费额度）',
      protocol: 'openai', baseUrl: 'https://api-inference.modelscope.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct',
      hint: 'modelscope.cn 绑定阿里云后获取 Access Token；模型 ID 以魔搭模型页为准'
    },
    qwen: {
      label: '通义千问（阿里云百炼）',
      protocol: 'openai', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus',
      hint: 'bailian.console.aliyun.com 获取 Key；qwen-flash 更便宜，qwen-plus 更均衡'
    },
    moonshot: {
      label: 'Kimi（月之暗面）',
      protocol: 'openai', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k',
      hint: 'platform.moonshot.cn 获取 Key'
    },
    siliconflow: {
      label: '硅基流动 SiliconFlow',
      protocol: 'openai', baseUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen2.5-7B-Instruct',
      hint: 'cloud.siliconflow.cn 获取 Key，部分小模型免费'
    },
    openrouter: {
      label: 'OpenRouter（聚合海外模型）',
      protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'deepseek/deepseek-chat',
      hint: 'openrouter.ai 获取 Key，支持浏览器跨域直连'
    },
    openai: {
      label: 'OpenAI',
      protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini',
      hint: 'platform.openai.com 获取 Key（需网络可达）'
    },
    anthropic: {
      label: 'Anthropic Claude',
      protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-3-5-haiku-latest',
      hint: 'console.anthropic.com 获取 Key（已带浏览器直连允许头）'
    },
    ollama: {
      label: '本机 Ollama（本地模型，免费无需 Key）',
      protocol: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b',
      noKey: true,
      hint: '需本机已运行 ollama serve；如提示跨域请设置 OLLAMA_ORIGINS=* 后重启 Ollama'
    },
    custom: {
      label: '自定义（OpenAI / Anthropic 兼容接口）',
      protocol: 'openai', baseUrl: '', model: '',
      hint: '填写接口根地址（如 https://xxx.com/v1）与完整模型名'
    }
  };

  function lsGet(k) {
    try { return window.localStorage.getItem(k); } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try { window.localStorage.setItem(k, v); } catch (e) {}
  }
  function lsDel(k) {
    try { window.localStorage.removeItem(k); } catch (e) {}
  }

  function isLocalUrl(u) {
    try {
      var h = new URL(u).hostname;
      return h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h === '::1';
    } catch (e) { return false; }
  }

  function load() {
    var raw = null;
    try { raw = JSON.parse(lsGet(STORAGE_KEY) || 'null'); } catch (e) { raw = null; }
    if (!raw || typeof raw !== 'object') raw = {};
    var mode = raw.mode === 'byok_first' || raw.mode === 'off' ? raw.mode : 'auto';
    return {
      provider: typeof raw.provider === 'string' ? raw.provider : 'deepseek',
      protocol: raw.protocol === 'anthropic' ? 'anthropic' : 'openai',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '',
      model: typeof raw.model === 'string' ? raw.model.trim() : '',
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
      mode: mode,
      autoFallback: raw.autoFallback !== false
    };
  }

  function save(cfg) {
    var clean = {
      provider: String(cfg.provider || 'custom').slice(0, 40),
      protocol: cfg.protocol === 'anthropic' ? 'anthropic' : 'openai',
      baseUrl: String(cfg.baseUrl || '').trim().slice(0, 300),
      model: String(cfg.model || '').trim().slice(0, 200),
      apiKey: String(cfg.apiKey || '').trim().slice(0, 300),
      mode: cfg.mode === 'byok_first' || cfg.mode === 'off' ? cfg.mode : 'auto',
      autoFallback: cfg.autoFallback !== false
    };
    lsSet(STORAGE_KEY, JSON.stringify(clean));
    return clean;
  }

  function clear() { lsDel(STORAGE_KEY); }

  function hasKey(cfg) {
    if (!cfg || !cfg.baseUrl || !cfg.model) return false;
    return !!(cfg.apiKey || isLocalUrl(cfg.baseUrl));
  }

  function isEnabled(cfg) {
    if (!cfg || cfg.mode === 'off') return false;
    return hasKey(cfg);
  }

  function normBase(baseUrl, protocol) {
    var b = String(baseUrl || '').trim().replace(/\/+$/, '');
    if (protocol === 'anthropic') return b.replace(/\/messages$/i, '');
    return b.replace(/\/chat\/completions$/i, '');
  }

  function toAnthropicMessages(list) {
    var sys = [];
    var out = [];
    (list || []).forEach(function (m) {
      if (!m) return;
      if (m.role === 'system') {
        sys.push(typeof m.content === 'string' ? m.content : JSON.stringify(m.content));
        return;
      }
      var role = m.role === 'assistant' ? 'assistant' : 'user';
      if (typeof m.content === 'string') {
        out.push({ role: role, content: m.content });
      } else if (Array.isArray(m.content)) {
        // 浏览器直连只发文本块（图片/视频块转文字占位，避免格式不兼容）
        var texts = m.content.map(function (p) {
          return p && p.type === 'text' ? p.text : (p && p.type === 'image_url' ? '[图片]' : '');
        }).filter(Boolean).join('\n');
        if (texts) out.push({ role: role, content: texts });
      }
    });
    return { system: sys.join('\n\n'), messages: out };
  }

  function extractText(data, protocol) {
    if (!data || typeof data !== 'object') return { text: '', reasoning: '', finish: '' };
    if (protocol === 'anthropic') {
      var text = '', think = '';
      if (Array.isArray(data.content)) {
        data.content.forEach(function (b) {
          if (!b) return;
          if (b.type === 'thinking') think += b.thinking || '';
          else if (typeof b.text === 'string') text += b.text;
        });
      }
      return { text: text, reasoning: think, finish: data.stop_reason || '' };
    }
    var ch = Array.isArray(data.choices) ? data.choices[0] : null;
    var msg = (ch && (ch.message || ch.delta)) || {};
    var c = '';
    if (typeof msg.content === 'string') c = msg.content;
    else if (Array.isArray(msg.content)) {
      msg.content.forEach(function (x) {
        if (x && x.type !== 'thinking' && x.type !== 'reasoning' && typeof x.text === 'string') c += x.text;
      });
    } else if (typeof data.output_text === 'string') c = data.output_text;
    else if (typeof data.text === 'string') c = data.text;
    var r = typeof msg.reasoning_content === 'string' ? msg.reasoning_content : (typeof msg.reasoning === 'string' ? msg.reasoning : '');
    return { text: c, reasoning: r, finish: (ch && ch.finish_reason) || '' };
  }

  function parseSse(text, protocol) {
    var out = '', think = '', finish = '', errObj = null;
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (line.indexOf('data:') !== 0) return;
      var p = line.slice(5).trim();
      if (!p || p === '[DONE]') return;
      var j;
      try { j = JSON.parse(p); } catch (e) { return; }
      if (j.error || j.type === 'error') { errObj = j.error || j; return; }
      if (protocol === 'anthropic') {
        if (j.type === 'content_block_delta' && j.delta && typeof j.delta.text === 'string') out += j.delta.text;
        else if (j.type === 'message_delta' && j.delta && j.delta.stop_reason) finish = j.delta.stop_reason;
        return;
      }
      var ch = j.choices && j.choices[0];
      if (ch) {
        var d = ch.delta || {};
        if (typeof d.content === 'string') out += d.content;
        if (typeof d.reasoning_content === 'string') think += d.reasoning_content;
        if (ch.finish_reason) finish = ch.finish_reason;
      }
    });
    return { content: out, reasoning: think, finish: finish, errorPayload: errObj };
  }

  function errInfo(status, bodyText, headers, networkKind) {
    if (networkKind) {
      return {
        kind: networkKind === 'timeout' ? 'timeout' : 'network',
        message: networkKind === 'timeout'
          ? '模型响应超时，请稍后重试。'
          : '无法连接到该模型接口（网络不可达或厂商未允许浏览器跨域 CORS）。可换支持网页直连的厂商（如 DeepSeek / OpenRouter）或使用本机 Ollama。',
        code: networkKind === 'timeout' ? 'byok_timeout' : 'byok_network_or_cors'
      };
    }
    var j = null;
    try { j = bodyText ? JSON.parse(bodyText) : null; } catch (e) { j = null; }
    var errObj = (j && j.error && typeof j.error === 'object') ? j.error : {};
    var code = String(errObj.code || (j && j.code && j.code !== 0 ? j.code : '') || '').trim();
    var type = String(errObj.type || '').trim();
    var msg = String(errObj.message || (j && typeof j.error === 'string' ? j.error : '') || (j && (j.message || j.msg)) || '').slice(0, 200);
    var blob = code + ' ' + type + ' ' + msg + ' ' + String(bodyText || '').slice(0, 300);
    var ra = 0;
    try {
      var rawRa = headers && headers.get ? Number(headers.get('retry-after')) : 0;
      if (rawRa > 0 && isFinite(rawRa)) ra = Math.min(rawRa * 1000, 10000);
    } catch (e) {}

    if (status === 402 || /insufficient_quota|credit_balance|余额不足|欠费|请充值|1113/i.test(blob)) {
      return { kind: 'quota', code: 'byok_quota', message: '你的模型账户余额不足/欠费（' + (msg || code || 'HTTP ' + status) + '）。' };
    }
    if (status === 401 || status === 403) {
      if (status === 403 && /model|模型/i.test(blob) && /permission|access|无权限|未开通/i.test(blob)) {
        return { kind: 'model_missing', code: 'byok_model', message: '当前 Key 没有模型「' + code + '」的调用权限或该模型未开通，请在模型平台确认模型名与权限。' };
      }
      return { kind: 'auth', code: 'byok_auth', message: 'API Key 无效或无权限（HTTP ' + status + '），请在「设置 → AI 模型」检查 Key 是否复制完整。' };
    }
    if (/^1006$|^3007$/i.test(code)) {
      return { kind: 'auth', code: 'byok_auth', message: 'API Key 鉴权失败（code=' + code + '），请检查 Key。' };
    }
    if (status === 429 || /1302|1303|1305|rate_limit/i.test(code + ' ' + type) || /限流|频率/.test(msg)) {
      return { kind: 'rate_limit', code: 'byok_rate_limit', retryAfterMs: ra, message: '模型接口限流中（请求太快/并发上限），稍候再试。' };
    }
    if (status === 404 || /3006/.test(code) || /model.*not.*found|模型.*不存在/i.test(msg)) {
      return { kind: 'model_missing', code: 'byok_model_missing', message: '模型名不存在、已下线或接口地址不对（HTTP 404）。请核对「Base URL」与「模型名」。' };
    }
    if (status >= 500) {
      return { kind: 'server', code: 'byok_server', message: '模型服务端开小差（HTTP ' + status + '），正在自动换试或稍后重试。' };
    }
    return { kind: 'param', code: 'byok_param', message: '模型接口拒绝了请求（HTTP ' + status + (msg ? '：' + msg.slice(0, 120) : '') + '）。' };
  }

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  /**
   * 直连发起一次对话。
   * @param {object} payload { messages, temperature?, max_tokens?, scene? }（与 /v1/ai/chat 请求体同形）
   * @param {object} [opts] { timeoutMs?, signal?, cfg? }
   * @returns {Promise<{content:string, source:string, model:string, provider:string}>}
   */
  async function chat(payload, opts) {
    opts = opts || {};
    var cfg = opts.cfg || load();
    if (!hasKey(cfg)) {
      var e0 = new Error('尚未在本机填写模型 Key。');
      e0.code = 'byok_not_configured';
      throw e0;
    }
    var messages = (payload && Array.isArray(payload.messages)) ? payload.messages : [];
    if (!messages.length) {
      var em = new Error('没有可发送的对话内容。');
      em.code = 'byok_bad_input';
      throw em;
    }
    var protocol = cfg.protocol === 'anthropic' ? 'anthropic' : 'openai';
    var base = normBase(cfg.baseUrl, protocol);
    var url = base + (protocol === 'anthropic' ? '/messages' : '/chat/completions');
    var maxTokens = Math.max(64, Math.min(Number(payload.max_tokens) || 1200, 4096));
    var temperature = typeof payload.temperature === 'number' ? payload.temperature : 0.6;
    var useStream = false, maxCompletionTokens = false, dropTemperature = false, mergeSystem = false;
    var attempts = 0;
    var maxHttpTries = 5;
    var lastErr = null;
    var startedAll = Date.now();
    var totalBudget = opts.timeoutMs || 90000;

    while (attempts < maxHttpTries && Date.now() - startedAll < totalBudget) {
      attempts++;
      var bodyObj;
      if (protocol === 'anthropic') {
        var am = toAnthropicMessages(messages);
        bodyObj = { model: cfg.model, system: am.system, messages: am.messages, max_tokens: maxTokens, stream: useStream };
        if (!dropTemperature) bodyObj.temperature = temperature;
      } else {
        var msgs = messages;
        if (mergeSystem) {
          var sysParts = [], rest = [];
          messages.forEach(function (m) {
            if (m.role === 'system') sysParts.push(typeof m.content === 'string' ? m.content : '');
            else rest.push(m);
          });
          msgs = rest.slice();
          if (sysParts.length) {
            var ui = msgs.findIndex(function (m) { return m.role === 'user'; });
            if (ui >= 0 && typeof msgs[ui].content === 'string') {
              msgs[ui] = Object.assign({}, msgs[ui], { content: sysParts.join('\n\n') + '\n\n' + msgs[ui].content });
            } else {
              msgs.unshift({ role: 'user', content: sysParts.join('\n\n') });
            }
          }
        }
        bodyObj = { model: cfg.model, messages: msgs, stream: useStream };
        if (maxCompletionTokens) bodyObj.max_completion_tokens = maxTokens;
        else bodyObj.max_tokens = maxTokens;
        if (!dropTemperature) bodyObj.temperature = temperature;
      }

      var headers = { 'content-type': 'application/json' };
      if (protocol === 'anthropic') {
        headers['x-api-key'] = cfg.apiKey || '';
        headers['anthropic-version'] = '2023-06-01';
        headers['anthropic-dangerous-direct-browser-access'] = 'true';
      } else if (cfg.apiKey) {
        headers.authorization = 'Bearer ' + cfg.apiKey;
      }

      var ac = new AbortController();
      var abortedOuter = false;
      var onOuter = function () { abortedOuter = true; try { ac.abort(); } catch (e) {} };
      if (opts.signal) {
        if (opts.signal.aborted) onOuter();
        else opts.signal.addEventListener('abort', onOuter, { once: true });
      }
      var perTimeout = Math.min(60000, Math.max(5000, totalBudget - (Date.now() - startedAll)));
      var timer = setTimeout(function () { try { ac.abort(); } catch (e) {} }, perTimeout);

      var res, txt;
      try {
        res = await fetch(url, { method: 'POST', headers: headers, body: JSON.stringify(bodyObj), signal: ac.signal });
        txt = await res.text();
      } catch (e) {
        clearTimeout(timer);
        if (opts.signal) opts.signal.removeEventListener('abort', onOuter);
        if (abortedOuter || (opts.signal && opts.signal.aborted)) {
          var ce = new Error('已取消本次提问。');
          ce.code = 'aborted'; ce.status = 0;
          throw ce;
        }
        var isTimeout = e && e.name === 'AbortError';
        var nfo = errInfo(0, '', null, isTimeout ? 'timeout' : 'network');
        lastErr = new Error(nfo.message);
        lastErr.code = nfo.code; lastErr.status = 0; lastErr.kind = nfo.kind;
        // 超时/网络只重试一次，避免让用户干等
        if (attempts < 2 && Date.now() - startedAll < totalBudget - 5000) {
          await sleep(1200);
          continue;
        }
        throw lastErr;
      }
      clearTimeout(timer);
      if (opts.signal) opts.signal.removeEventListener('abort', onOuter);

      if (res.ok) {
        var content = '', finish = '', reasoning = '';
        var t = String(txt || '').trimStart();
        if (t.indexOf('event:') === 0 || t.indexOf('data:') === 0) {
          var s = parseSse(txt, protocol);
          if (s.errorPayload) {
            var sInfo = errInfo(400, JSON.stringify(s.errorPayload), null, null);
            lastErr = new Error(sInfo.message); lastErr.code = sInfo.code; lastErr.status = 502;
            if (sInfo.kind === 'server' || sInfo.kind === 'rate_limit') { await sleep(1200); continue; }
            throw lastErr;
          }
          content = s.content; reasoning = s.reasoning; finish = s.finish;
        } else {
          var data = null;
          try { data = JSON.parse(txt); } catch (e) { data = null; }
          if (!data) {
            lastErr = new Error('模型接口返回了非 JSON 内容，请检查 Base URL 是否正确。');
            lastErr.code = 'byok_bad_shape';
            throw lastErr;
          }
          var hasErr = data.error || (data.code && String(data.code) !== '0' && String(data.code) !== '200');
          var ex = extractText(data, protocol);
          if (hasErr && !ex.text) {
            var bInfo = errInfo(400, txt, res.headers);
            lastErr = new Error(bInfo.message); lastErr.code = bInfo.code; lastErr.status = 502; lastErr.kind = bInfo.kind;
            if (bInfo.kind === 'server' || bInfo.kind === 'rate_limit') { await sleep(1500); continue; }
            throw lastErr;
          }
          content = ex.text; finish = ex.finish; reasoning = ex.reasoning;
        }
        if (content && content.trim()) {
          return {
            content: content,
            source: 'byok',
            model: cfg.model,
            provider: cfg.provider || 'custom',
            remaining: null
          };
        }
        // 思考模型把预算耗在思维链：放大 max_tokens 原地重试一次，绝不拿思维链当答案
        if (reasoning && (finish === 'length' || finish === 'max_tokens') && maxTokens < 4096 && attempts < maxHttpTries) {
          maxTokens = Math.min(4096, maxTokens * 2);
          continue;
        }
        if (attempts <= 2) { await sleep(500); continue; } // 空回复原地重试
        lastErr = new Error('模型这次没有返回正文，请换个问法或换个模型再试。');
        lastErr.code = 'byok_empty'; lastErr.status = 502;
        throw lastErr;
      }

      var info = errInfo(res.status, txt, res.headers);
      lastErr = new Error(info.message);
      lastErr.code = info.code; lastErr.status = res.status; lastErr.kind = info.kind;

      // 可原地修复的参数错：只重试对应参数，不计入无限循环
      if (info.kind === 'param' && res.status === 400) {
        if (/max_completion_tokens/.test(txt) && !maxCompletionTokens) { maxCompletionTokens = true; continue; }
        if (/temperature/i.test(txt) && !dropTemperature) { dropTemperature = true; continue; }
        if (/stream/i.test(txt) && !useStream) { useStream = true; continue; }
        if (/role.*system|system.*role/i.test(txt) && !mergeSystem && protocol === 'openai') { mergeSystem = true; continue; }
      }
      if ((info.kind === 'server' || info.kind === 'rate_limit') && attempts < maxHttpTries - 1) {
        var wait = info.kind === 'rate_limit' ? (info.retryAfterMs || 1800 * attempts) : (900 * attempts);
        if (Date.now() - startedAll + wait < totalBudget - 2000) {
          await sleep(wait + Math.floor(Math.random() * 300));
          continue;
        }
      }
      throw lastErr;
    }
    throw lastErr || new Error('模型调用超时，请稍后重试。');
  }

  function mergeErrors(cloudErr, byokErr) {
    var cm = (cloudErr && cloudErr.message) ? cloudErr.message : '云端不可用';
    var bm = (byokErr && byokErr.message) ? byokErr.message : '直连失败';
    var e = new Error('云端与自带 Key 均未能接通。\n· 云端：' + cm + '\n· 自带 Key：' + bm);
    e.code = byokErr && byokErr.code ? byokErr.code : (cloudErr && cloudErr.code);
    e.status = (byokErr && byokErr.status) || (cloudErr && cloudErr.status) || 502;
    e.cloudError = cloudErr;
    e.byokError = byokErr;
    return e;
  }

  window.XJAiDirect = {
    PRESETS: PRESETS,
    STORAGE_KEY: STORAGE_KEY,
    load: load,
    save: save,
    clear: clear,
    hasKey: hasKey,
    isEnabled: isEnabled,
    isLocalUrl: isLocalUrl,
    chat: chat,
    mergeErrors: mergeErrors
  };
})();
