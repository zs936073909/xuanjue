// kb.mjs — 向量知识库的加载与检索（服务端）
//
// 索引文件（由 scripts/kb-embed.mjs 生成，随仓库发布）：
//   data/kb/index.json   { model, dim, metric, count, builtAt, ids: [...] }
//   data/kb/vectors.i8   count × dim 的 int8 行主序（每行已按 L2 归一化后量化）
// 正文不重复存储：按 id 从 data/classics/**/*.json 读取，避免 12MB 文本双份入库。
//
// 检索为暴力扫描 + 点积：1 万段 × 1024 维 ≈ 1 千万次乘加，单次查询 10ms 量级，
// 对当前规模足够；后续要扩到十万段再换 ANN 索引（如 HNSW）。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LRUCache } from 'lru-cache';
import { embedTexts, embeddingConfigured } from './embed.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(HERE, '../../data');
const KB_DIR = path.join(DATA, 'kb');
const INDEX_FILE = path.join(KB_DIR, 'index.json');
const VEC_FILE = path.join(KB_DIR, 'vectors.i8');

let _state = null; // { meta, buf, i8, passages: Map, ready, error }
let _stateAt = 0;
// 加载失败（如索引文件暂时不可读）不永久缓存：30 秒后允许重试，避免一次抖动锁死整个进程。
const FAIL_RETRY_MS = 30000;

function loadPassages() {
  const map = new Map();
  const roots = fs.existsSync(path.join(DATA, 'classics')) ? [path.join(DATA, 'classics')] : [];
  for (const root of roots) {
    const stack = [root];
    while (stack.length) {
      const dir = stack.pop();
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) { stack.push(p); continue; }
        if (!e.name.endsWith('.json')) continue;
        try {
          const d = JSON.parse(fs.readFileSync(p, 'utf8'));
          (d.passages || []).forEach((ps) => {
            if (ps && ps.id) map.set(ps.id, {
              id: ps.id,
              book: ps.book || d.title || '',
              chapter: ps.chapter || '',
              scenario: ps.scenario || '',
              tags: ps.tags || [],
              text: ps.text || '',
              comment: ps.comment || '',
              source: ps.source || ''
            });
          });
        } catch { /* 单个文件坏了不影响整体 */ }
      }
    }
  }
  return map;
}

/** 懒加载索引；失败时返回 {ok:false, reason} 而不抛错。 */
export function kbStatus() {
  if (_state && (_state.ready || Date.now() - _stateAt < FAIL_RETRY_MS)) return _state;
  const st = { ok: false, ready: false, reason: '', meta: null, buf: null, passages: null };
  _state = st;
  _stateAt = Date.now();
  try {
    if (!embeddingConfigured()) { st.reason = 'embedding_key_missing'; return st; }
    if (!fs.existsSync(INDEX_FILE) || !fs.existsSync(VEC_FILE)) { st.reason = 'index_missing'; return st; }
    const meta = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'));
    const buf = fs.readFileSync(VEC_FILE);
    const expect = meta.count * meta.dim;
    if (!meta.count || !meta.dim || buf.length !== expect) {
      st.reason = 'index_corrupt';
      return st;
    }
    st.meta = meta;
    st.buf = buf;
    // 扫描用 Int8Array 视图：readInt8 每次调用都要做边界检查与方法调用，
    // 1 万段 × 1024 维 ≈ 1.1e7 次循环里它是主要开销；换成类型化数组后
    // 引擎可以走纯数值循环，单次查询从「几十毫秒 + 阻塞事件循环」降到几毫秒。
    st.i8 = new Int8Array(buf.buffer, buf.byteOffset, buf.length);
    st.passages = loadPassages();
    st.ready = true;
    st.ok = true;
    return st;
  } catch (e) {
    st.reason = 'index_load_failed';
    st.error = e.message;
    return st;
  }
}

function quantize(vec) {
  const n = vec.length;
  let norm = 0;
  for (let i = 0; i < n; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  const q = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    q[i] = Math.max(-127, Math.min(127, Math.round((vec[i] / norm) * 127)));
  }
  return q;
}

/**
 * 查询向量缓存：同一句查询（问事原话 + 盘面特征拼接）在短时间内常被重复提交
 * （用户反复点「深度解读」、多端同问），而 embedding 是要花钱的外部调用。
 * 用 lru-cache 做 TTL + 容量上限，命中就完全跳过上游请求。
 * 另加单飞（single-flight）：并发提交同一句查询时只发一次 embedding 请求。
 */
const queryCache = new LRUCache({ max: 200, ttl: 10 * 60 * 1000 });
const resultCache = new LRUCache({ max: 200, ttl: 5 * 60 * 1000 });
const _inflight = new Map(); // key -> Promise<number[][]>

/**
 * 向量检索。
 * @param {string} query 自然语言查询（问事原话 + 盘面特征拼接）
 * @param {{k?:number, categories?:string[], minScore?:number}} opts
 */
export async function searchKb(query, opts = {}) {
  const st = kbStatus();
  if (!st.ready) return { ok: false, reason: st.reason, results: [] };
  const q = String(query || '').trim();
  if (!q) return { ok: true, results: [], model: st.meta.model };
  const k = Math.max(1, Math.min(20, opts.k || 5));
  const minScore = opts.minScore === undefined ? 0.15 : Number(opts.minScore);
  const { dim } = st.meta;

  const resultKey = [st.meta.model, k, minScore, q].join('\u0000');
  const cachedResult = resultCache.get(resultKey);
  if (cachedResult) return cachedResult;

  const vecKey = st.meta.model + '\u0000' + q;
  let qv = queryCache.get(vecKey);
  if (!qv) {
    // 单飞：同一句查询并发到达时只打一次 embedding 上游
    let p = _inflight.get(vecKey);
    if (!p) {
      p = embedTexts([q], { model: st.meta.model })
        .finally(() => { _inflight.delete(vecKey); });
      _inflight.set(vecKey, p);
    }
    const vecs = await p;
    qv = quantize(vecs[0]);
    if (qv.length === dim) queryCache.set(vecKey, qv);
  }
  if (qv.length !== dim) return { ok: false, reason: 'dim_mismatch', results: [] };

  const i8 = st.i8;
  const count = st.meta.count;
  const ids = st.meta.ids;
  // 归一化到 int8 后，cosine ≈ dot / 127²
  const scale = 1 / (127 * 127);
  // top 保持升序（top[0] 是当前最小分），命中更高分就替换并重新插入，
  // 避免每次命中都整段 sort（k=20 时 sort 成本远高于一次线性插入）。
  const top = [];
  // 扫描约 30ms，期间不让出事件循环会把同进程的其他请求一起卡住（同步/AI 都会抖）。
  // 每 2048 行让出一次：总耗时几乎不变，但请求之间不再互相阻塞。
  const YIELD_EVERY = 2048;
  for (let r = 0; r < count; r++) {
    if (r > 0 && r % YIELD_EVERY === 0) await new Promise((res) => setImmediate(res));
    const off = r * dim;
    let s = 0;
    for (let i = 0; i < dim; i++) s += qv[i] * i8[off + i];
    const score = s * scale;
    if (top.length < k) {
      let j = top.length;
      top.push(null);
      while (j > 0 && top[j - 1].score > score) { top[j] = top[j - 1]; j--; }
      top[j] = { i: r, score };
    } else if (score > top[0].score) {
      let j = 0;
      while (j + 1 < k && top[j + 1].score < score) { top[j] = top[j + 1]; j++; }
      top[j] = { i: r, score };
    }
  }

  const results = top.reverse()
    .filter((t) => t.score >= minScore)
    .map((t) => {
      const id = ids[t.i];
      const p = st.passages.get(id) || { id };
      return {
        id,
        book: p.book || '',
        chapter: p.chapter || '',
        scenario: p.scenario || '',
        text: p.text || '',
        comment: p.comment || '',
        tags: p.tags || [],
        source: p.source || '',
        score: Math.round(t.score * 1000) / 1000
      };
    })
    .filter((r) => r.text);

  const out = { ok: true, results, model: st.meta.model, count };
  resultCache.set(resultKey, out);
  return out;
}

/** 测试辅助：清空索引状态与查询缓存 */
export function resetKbState() {
  _state = null;
  _stateAt = 0;
  queryCache.clear();
  resultCache.clear();
  _inflight.clear();
}
