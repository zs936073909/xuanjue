// kb-embed.mjs — 把 data/classics 的古籍段落灌成向量索引
//
// 用法：
//   EMBEDDING_API_KEY=sk-xxx node server/scripts/kb-embed.mjs
//   EMBEDDING_API_KEY=sk-xxx node server/scripts/kb-embed.mjs --limit 200   # 先小样验证
//
// 产物（随仓库发布，供服务端检索）：
//   data/kb/index.json   模型 / 维度 / 段落 id 顺序 / 构建时间
//   data/kb/vectors.i8   归一化后的 int8 向量（count × dim）
//
// 断点续跑：已算过的段落写入 data/kb/.cache-<model>.jsonl，重跑自动跳过。
// 中途遇到额度用尽会停下并保留缓存，补足额度后重跑即可继续。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { embedTexts, embeddingConfig, embeddingConfigured, EmbedError } from '../lib/embed.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const DATA = path.join(ROOT, 'data');
const KB_DIR = path.join(DATA, 'kb');
const CLASSICS = path.join(DATA, 'classics');

const args = process.argv.slice(2);
function argOf(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}
const LIMIT = parseInt(argOf('limit', '0'), 10) || 0;

const cfg = embeddingConfig();
if (!embeddingConfigured()) {
  console.error('[kb] 缺少 EMBEDDING_API_KEY，无法生成向量');
  process.exit(1);
}
const model = argOf('model', cfg.model);
const safeModel = model.replace(/[^a-zA-Z0-9._-]+/g, '_');
const CACHE = path.join(KB_DIR, '.cache-' + safeModel + '.jsonl');

console.log('[kb] 模型：' + model + '  服务：' + cfg.base);
console.log('[kb] 缓存：' + path.relative(ROOT, CACHE));

// ---------- 1. 收集段落 ----------
function collect() {
  const out = [];
  const stack = [CLASSICS];
  while (stack.length) {
    const dir = stack.pop();
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { stack.push(p); continue; }
      if (!e.name.endsWith('.json')) continue;
      let d;
      try { d = JSON.parse(fs.readFileSync(p, 'utf8')); } catch { continue; }
      if (!Array.isArray(d.passages)) continue;
      for (const ps of d.passages) {
        if (!ps || !ps.id || !ps.text) continue;
        out.push({
          id: String(ps.id),
          text: String(ps.text),
          book: ps.book || d.title || '',
          chapter: ps.chapter || '',
          tags: Array.isArray(ps.tags) ? ps.tags : []
        });
      }
    }
  }
  out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}

function embedInput(p) {
  // 书名 + 章节 + 标签 + 正文：把结构信息也带进向量，检索时更容易命中同类语料
  const head = [p.book, p.chapter, (p.tags || []).join(' ')].filter(Boolean).join(' ');
  return (head ? head + '\n' : '') + p.text;
}

// ---------- 2. 读缓存 ----------
function loadCache() {
  const m = new Map();
  if (!fs.existsSync(CACHE)) return m;
  for (const line of fs.readFileSync(CACHE, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && o.id && Array.isArray(o.v)) m.set(o.id, o.v);
    } catch { /* 跳过坏行 */ }
  }
  return m;
}

function normalize(vec) {
  let n = 0;
  for (let i = 0; i < vec.length; i++) n += vec[i] * vec[i];
  n = Math.sqrt(n) || 1;
  return vec.map((x) => x / n);
}

function writeIndex(passages, vectors) {
  fs.mkdirSync(KB_DIR, { recursive: true });
  const dim = vectors[0].length;
  const buf = Buffer.alloc(passages.length * dim);
  let off = 0;
  for (const v of vectors) {
    const nv = normalize(v);
    for (let i = 0; i < dim; i++) {
      const q = Math.max(-127, Math.min(127, Math.round(nv[i] * 127)));
      buf.writeInt8(q, off++);
    }
  }
  const tmpVec = path.join(KB_DIR, 'vectors.i8.tmp');
  fs.writeFileSync(tmpVec, buf);
  fs.renameSync(tmpVec, path.join(KB_DIR, 'vectors.i8'));

  const meta = {
    version: 1,
    model,
    dim,
    metric: 'cosine-int8',
    count: passages.length,
    builtAt: new Date().toISOString(),
    ids: passages.map((p) => p.id)
  };
  fs.writeFileSync(path.join(KB_DIR, 'index.json'), JSON.stringify(meta));
  return { dim, bytes: buf.length };
}

// ---------- 3. 主流程 ----------
(async () => {
  let passages = collect();
  console.log('[kb] 全库段落：' + passages.length);
  if (LIMIT) {
    passages = passages.slice(0, LIMIT);
    console.log('[kb] 本次只处理前 ' + LIMIT + ' 段（验证用）');
  }
  const cache = loadCache();
  console.log('[kb] 缓存命中：' + passages.filter((p) => cache.has(p.id)).length);

  const todo = passages.filter((p) => !cache.has(p.id));
  if (todo.length) {
    fs.mkdirSync(KB_DIR, { recursive: true });
    const stream = fs.createWriteStream(CACHE, { flags: 'a' });
    let done = 0;
    const t0 = Date.now();
    try {
      for (let i = 0; i < todo.length; i += 50) {
        const chunk = todo.slice(i, i + 50);
        const vecs = await embedTexts(chunk.map(embedInput), { model });
        chunk.forEach((p, j) => {
          stream.write(JSON.stringify({ id: p.id, v: vecs[j] }) + '\n');
          cache.set(p.id, vecs[j]);
        });
        done += chunk.length;
        const qps = done / ((Date.now() - t0) / 1000 || 1);
        console.log(`[kb] ${done}/${todo.length}  ${qps.toFixed(1)} 段/秒`);
      }
    } catch (e) {
      stream.end();
      if (e instanceof EmbedError) {
        console.error('[kb] 中断：' + e.message + '（code=' + e.code + '）');
        console.error('[kb] 已完成的段落已写入缓存，补足额度后重跑即可续传');
      } else {
        console.error('[kb] 中断：' + (e && e.message));
      }
      process.exit(2);
    }
    await new Promise((r) => stream.end(r));
  }

  const missing = passages.filter((p) => !cache.has(p.id));
  if (missing.length) {
    console.error('[kb] 仍有 ' + missing.length + ' 段没有向量，不生成索引');
    process.exit(2);
  }
  const vectors = passages.map((p) => cache.get(p.id));
  const info = writeIndex(passages, vectors);
  console.log(`[kb] 完成：${passages.length} 段，${info.dim} 维，vectors.i8 ${(info.bytes / 1048576).toFixed(1)}MB`);
  console.log('[kb] 索引：' + path.relative(ROOT, path.join(KB_DIR, 'index.json')));
})().catch((e) => {
  console.error('[kb] 失败：' + (e && e.stack || e));
  process.exit(1);
});
