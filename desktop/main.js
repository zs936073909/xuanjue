/* 玄决 · 电脑端主进程
   架构：本机起一个只监听 127.0.0.1 的静态服务托管 webapp/，
   /v1/* 反向代理到云端后端（同源，前端无需改一行代码）。
   这样离线排盘/档案仍可用（数据在 localStorage），联网时 AI 与云同步照常走线上。 */
const { app, BrowserWindow, Menu, shell, dialog, net } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');

const API_ORIGIN = (process.env.XJ_API_ORIGIN || 'https://xuanjue-server.onrender.com').replace(/\/+$/, '');
const HOST = '127.0.0.1';
const PORT = Number(process.env.XJ_PORT || 47654);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8'
};

let server = null;
let win = null;

function webRoot() {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'webapp') : '',
    path.join(__dirname, '..', 'webapp'),
    path.join(__dirname, 'webapp')
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
    } catch (e) { /* 试下一个 */ }
  }
  return null;
}

// 走 Electron 的 Chromium 网络栈（net.request）：自动沿用系统代理与 TLS 证书，
// 比 Node 原生 https 更贴近浏览器行为（公司代理 / 系统证书环境下也能通）。
function proxy(req, res) {
  let target;
  try {
    target = new URL(req.url, API_ORIGIN);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({ error: 'proxy_bad_url' }));
  }
  const request = net.request({
    method: req.method,
    url: target.toString(),
    redirect: 'manual',
    useSessionCookies: false
  });
  for (const [k, v] of Object.entries(req.headers)) {
    if (k === 'host' || k === 'connection' || k === 'content-length') continue;
    try { request.setHeader(k, v); } catch (e) { /* 忽略非法头 */ }
  }
  let finished = false;
  const fail = () => {
    if (finished) return;
    finished = true;
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'upstream_unreachable' }));
    } else {
      res.end();
    }
  };
  request.on('response', (response) => {
    finished = true;
    const out = {};
    for (const [k, v] of Object.entries(response.headers || {})) {
      out[k] = Array.isArray(v) ? v.join(', ') : v;
    }
    res.writeHead(response.statusCode || 502, out);
    response.on('data', (chunk) => res.write(chunk));
    response.on('end', () => res.end());
    response.on('error', () => res.end());
  });
  request.on('error', fail);
  req.on('data', (chunk) => request.write(chunk));
  req.on('end', () => request.end());
  req.on('error', () => { try { request.abort(); } catch (e) {} fail(); });
}

function serveStatic(root, req, res) {
  let rel = decodeURIComponent(String(req.url || '/').split('?')[0]);
  rel = rel.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
  const parts = rel.split('/').filter((s) => s && s !== '.' && s !== '..');
  const abs = path.join(root, parts.length ? parts.join('/') : 'index.html');
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    res.writeHead(403);
    return res.end('forbidden');
  }
  fs.readFile(abs, (err, buf) => {
    if (err) {
      // 单页应用：无后缀路径回退到 index.html
      if (!path.extname(abs)) {
        return fs.readFile(path.join(root, 'index.html'), (e2, html) => {
          if (e2) { res.writeHead(404); return res.end('not found'); }
          res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-store' });
          res.end(html);
        });
      }
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      return res.end('not found');
    }
    const ext = path.extname(abs).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const cache = ext === '.html' ? 'no-store' : (ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=86400');
    res.writeHead(200, {
      'content-type': type,
      'cache-control': cache,
      'x-content-type-options': 'nosniff'
    });
    res.end(buf);
  });
}

function startServer(root) {
  return new Promise((resolve, reject) => {
    const s = http.createServer((req, res) => {
      if (String(req.url || '').startsWith('/v1/')) return proxy(req, res);
      return serveStatic(root, req, res);
    });
    s.on('error', reject);
    s.listen(PORT, HOST, () => resolve(s));
  });
}

async function createWindow() {
  const root = webRoot();
  if (!root) {
    dialog.showErrorBox('资源缺失', '未找到 webapp 资源目录，请重新安装。');
    app.quit();
    return;
  }
  try {
    server = await startServer(root);
  } catch (e) {
    dialog.showErrorBox('启动失败', '本机服务端口 ' + PORT + ' 无法监听：' + (e && e.message));
    app.quit();
    return;
  }

  Menu.setApplicationMenu(null);
  win = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 1000,
    minHeight: 680,
    backgroundColor: '#F5F4EE',
    title: '玄决',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('http://' + HOST + ':' + PORT)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  await win.loadURL('http://' + HOST + ':' + PORT + '/');
  win.on('closed', () => { win = null; });
}

// 系统代理环境变量兜底：Chromium 在 Windows 上会自动读系统代理，这里再兼容 env 配置。
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) {
  app.commandLine.appendSwitch('proxy-server', process.env.HTTPS_PROXY || process.env.HTTP_PROXY);
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => {
    if (server) { try { server.close(); } catch (e) {} server = null; }
    app.quit();
  });
}
