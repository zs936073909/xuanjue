// Trae FunctionWeb 同源服务桥（Node 20 原生模块，零 npm 依赖）。
//
// 为什么需要它：
//   静态 FunctionWeb 适配器默认只生成「发 HTML/静态文件」的 server.mjs，浏览器对同源 /v1/* 的请求
//   会被它回 404 route_not_found（POST 甚至回 405），网页 AI 因此 100% 调不通；
//   而浏览器直接 fetch Render 域名又会被 CORS 拦住（Render 只放行了 https://localhost），
//   加上 Render 免费实例 15 分钟空闲休眠冷启动约 25–60 秒，登录注册稍不注意就超时失败。
//
// 本文件保持与官方 static-server.mjs 完全一致的静态资源/HTML 行为（读 static-routes.json、html/ 目录），
// 额外做两件事：
//   1. 同源反向代理 /v1/* 与 /health* 到 Render 后端（BACKEND_UPSTREAM 可覆盖）——浏览器零跨域预检；
//   2. 进程内每 4 分钟轻量 ping 一次 Render /health（unref 定时器），避免免费实例闲置休眠。
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { extname } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_UPSTREAM = 'https://xuanjue-server.onrender.com';
const mime = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.wasm': 'application/wasm',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json'
};

function sendJson(res, status, obj, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': String(body.length),
    'x-content-type-options': 'nosniff',
    ...extraHeaders
  });
  res.end(body);
}

async function readRequestBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('payload_too_large');
      err.tooLarge = true;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createBridgeServer(options = {}) {
  const upstream = String(options.upstream || process.env.BACKEND_UPSTREAM || DEFAULT_UPSTREAM).replace(/\/+$/, '');
  const proxyTimeoutMs = Number(options.proxyTimeoutMs || process.env.BRIDGE_PROXY_TIMEOUT_MS) || 240_000;
  const maxBodyBytes = Number(options.maxBodyBytes) || 26 * 1024 * 1024;
  const fetchFn = options.fetchImpl || globalThis.fetch;
  const routes = options.routes instanceof Map
    ? options.routes
    : new Map(JSON.parse(options.staticRoutesJson || '[]'));

  async function proxyToUpstream(req, res, pathname) {
    let bodyBuf = null;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        bodyBuf = await readRequestBody(req, maxBodyBytes);
      } catch (e) {
        if (e && e.tooLarge) return sendJson(res, 413, { error: 'payload_too_large' });
        return sendJson(res, 400, { error: 'bad_body' });
      }
    }

    const targetUrl = upstream + (req.url || pathname);
    const headers = {};
    for (const h of ['authorization', 'content-type', 'accept', 'user-agent', 'x-forwarded-for', 'x-real-ip', 'cf-connecting-ip']) {
      const v = req.headers[h];
      if (typeof v === 'string' && v) headers[h] = v;
    }
    headers['accept-encoding'] = 'identity';

    const canRetry = req.method === 'GET' || req.method === 'HEAD';
    let lastStatus = 502;
    let lastBody = Buffer.from(JSON.stringify({ error: 'upstream_bridge_unreachable' }));

    for (let attempt = 0; attempt < (canRetry ? 2 : 1); attempt++) {
      const ac = new AbortController();
      const timer = setTimeout(() => { try { ac.abort(); } catch { /* ignore */ } }, proxyTimeoutMs);
      try {
        const upRes = await fetchFn(targetUrl, {
          method: req.method,
          headers,
          body: bodyBuf && bodyBuf.length ? bodyBuf : undefined,
          signal: ac.signal,
          redirect: 'manual'
        });
        const arr = await upRes.arrayBuffer();
        clearTimeout(timer);
        lastStatus = upRes.status;
        lastBody = Buffer.from(arr);

        // GET 遇到 502/503/504（如 Render 网关冷启动瞬间）自动补一次
        if (canRetry && attempt === 0 && [502, 503, 504].includes(upRes.status)) {
          await new Promise(r => setTimeout(r, 1200));
          continue;
        }

        const outHeaders = {
          'content-type': upRes.headers.get('content-type') || 'application/json; charset=utf-8',
          'cache-control': upRes.headers.get('cache-control') || 'no-store',
          'content-length': String(lastBody.length),
          'x-content-type-options': 'nosniff'
        };
        const retryAfter = upRes.headers.get('retry-after');
        if (retryAfter) outHeaders['retry-after'] = retryAfter;
        res.writeHead(upRes.status, outHeaders);
        res.end(req.method === 'HEAD' ? undefined : lastBody);
        return;
      } catch {
        clearTimeout(timer);
        if (attempt + 1 < (canRetry ? 2 : 1)) {
          await new Promise(r => setTimeout(r, 1200));
          continue;
        }
      }
    }
    sendJson(res, lastStatus === 502 || lastStatus === 503 || lastStatus === 504 ? 502 : lastStatus, {
      error: lastStatus >= 500 && lastBody.length ? safeUpstreamErrorCode(lastBody) : 'upstream_bridge_unreachable'
    }, { 'retry-after': '3' });
  }

  return http.createServer(async (req, res) => {
    try {
      const queryAt = (req.url || '').indexOf('?');
      let pathname;
      try {
        pathname = decodeURIComponent(queryAt < 0 ? (req.url || '') : (req.url || '').slice(0, queryAt));
      } catch {
        return sendJson(res, 400, { error: 'bad_request' });
      }

      // 同源 API / 健康检查代理（支持所有方法，必须放在静态 GET/HEAD 限制之前）
      if (pathname === '/health' || pathname === '/health/ready' || pathname === '/healthz' || pathname.startsWith('/v1/')) {
        return await proxyToUpstream(req, res, pathname);
      }

      if (!['GET', 'HEAD'].includes(req.method)) {
        res.writeHead(405, { Allow: 'GET, HEAD' }).end();
        return;
      }
      if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').some(p => p === '..')) {
        res.writeHead(403).end();
        return;
      }

      let target = routes.get(pathname);
      // 单页应用路由兜底：非静态资源且未命中具体路径时回到 index.html（与原版路由表优先原则一致）
      if (!target && pathname === '/') target = routes.get('/') || { html: 'index.html' };

      if (target && target.html) {
        const body = await readLocalAsset(`./html/${target.html.split('/').map(encodeURIComponent).join('/')}`);
        if (!body) return res.writeHead(404).end();
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Length': String(body.length),
          'X-Content-Type-Options': 'nosniff'
        }).end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      if (target && target.file) {
        const rel = target.file.split('/').map(encodeURIComponent).join('/');
        const fileUrl = new URL(`./html/${rel}`, import.meta.url);
        res.writeHead(200, {
          'Content-Type': mime[extname(target.file).toLowerCase()] || 'application/octet-stream',
          'Cache-Control': 'no-cache'
        });
        if (req.method === 'HEAD') return res.end();
        return pipeline(createReadStream(fileUrl), res).catch(() => res.destroy());
      }

      // 兜底：网关未接管的静态目录（如本地直接启动时）从当前目录或上级产物目录安全读取
      if (/\.[a-z0-9]{1,8}$/i.test(pathname)) {
        const rel = pathname.replace(/^\/+/, '');
        const encRel = rel.split('/').map(encodeURIComponent).join('/');
        for (const prefix of ['./', '../']) {
          const fp = new URL(prefix + encRel, import.meta.url);
          if (existsSync(fp)) {
            res.writeHead(200, {
              'Content-Type': mime[extname(pathname).toLowerCase()] || 'application/octet-stream',
              'Cache-Control': 'no-cache'
            });
            if (req.method === 'HEAD') return res.end();
            return pipeline(createReadStream(fp), res).catch(() => res.destroy());
          }
        }
      }
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: 'route_not_found' }));
    } catch {
      if (!res.headersSent) sendJson(res, 500, { error: 'bridge_internal_error' });
      else res.destroy();
    }
  });
}

async function readLocalAsset(relPath) {
  try {
    return await readFile(new URL(relPath, import.meta.url));
  } catch {
    return null;
  }
}

function safeUpstreamErrorCode(buf) {
  try {
    const j = JSON.parse(buf.toString('utf8'));
    if (j && typeof j.error === 'string' && /^[a-z0-9_]{1,64}$/i.test(j.error)) return j.error;
  } catch { /* ignore */ }
  return 'upstream_bridge_unreachable';
}

export function startKeepAlivePing(upstreamUrl) {
  const base = String(upstreamUrl || process.env.BACKEND_UPSTREAM || DEFAULT_UPSTREAM).replace(/\/+$/, '');
  const ping = () => {
    fetch(base + '/health', { signal: AbortSignal.timeout(75_000), cache: 'no-store' }).catch(() => {});
  };
  const first = setTimeout(ping, 1500);
  if (first.unref) first.unref();
  const iv = setInterval(ping, 4 * 60 * 1000);
  if (iv.unref) iv.unref();
  return iv;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const staticRoutesJson = await readFile(new URL('./static-routes.json', import.meta.url), 'utf8');
  const routes = new Map(JSON.parse(staticRoutesJson));
  // 启动时也用同一静态目录结构（server.mjs 位于 dist/ 下，html/ 与 static-routes.json 同目录）
  const server = createBridgeServer({ routes, staticRoutesJson });
  startKeepAlivePing(process.env.BACKEND_UPSTREAM || DEFAULT_UPSTREAM);
  server.listen(Number(process.env.PORT || 8000), '0.0.0.0', () => {
    console.log(`Bridge service listening on ${server.address().port}, upstream=${process.env.BACKEND_UPSTREAM || DEFAULT_UPSTREAM}`);
  });
}
