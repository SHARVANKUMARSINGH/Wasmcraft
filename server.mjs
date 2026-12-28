import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const CACHE_DIR = path.join(__dirname, '.mojang-cache');
const PORT = Number(process.env.PORT || 3000);

fs.mkdirSync(CACHE_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jar': 'application/java-archive',
  '.zip': 'application/zip',
  '.so': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const ALLOWED_PROXY_HOSTS = new Set([
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launchermeta.mojang.com',
  'launcher.mojang.com',
  'libraries.minecraft.net',
  'resources.download.minecraft.net',
  'sessionserver.mojang.com',
  'api.minecraftservices.com',
  'login.microsoftonline.com',
  'user.auth.xboxlive.com',
  'xsts.auth.xboxlive.com',
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  'maven.neoforged.net',
  'api.modrinth.com',
  'cdn.modrinth.com',
]);

function serveFileWithRange(req, res, filePath, extraHeaders = {}) {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || 'application/octet-stream';

  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', ext === '.html' ? 'no-cache' : 'public, max-age=3600, no-transform');
  for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);

  if (req.method === 'HEAD') {
    res.writeHead(200, { 'Content-Length': total });
    return res.end();
  }

  const range = req.headers.range;
  if (range) {
    if (total === 0) {
      res.writeHead(416, { 'Content-Range': 'bytes */0' });
      return res.end();
    }
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    let start = m[1] === '' ? 0 : parseInt(m[1], 10);
    let end = m[2] === '' ? total - 1 : Math.min(parseInt(m[2], 10), total - 1);
    if (m[1] === '' && m[2] !== '') {
      const suffix = parseInt(m[2], 10);
      start = Math.max(0, total - suffix);
      end = total - 1;
    }
    if (start >= total || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': end - start + 1,
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Length': total });
    fs.createReadStream(filePath).pipe(res);
  }
}

const inflight = new Map();

function downloadToFile(url, dest) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.part`;
    https.get(url, { headers: { 'User-Agent': 'Wasmcraft/1.0' } }, (upstream) => {
      if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location) {
        upstream.resume();
        const nextUrl = new URL(upstream.headers.location, url).toString();
        return downloadToFile(nextUrl, dest).then(resolve, reject);
      }
      if (upstream.statusCode !== 200) {
        upstream.resume();
        return reject(new Error(`Upstream HTTP ${upstream.statusCode} for ${url}`));
      }
      const ws = fs.createWriteStream(tmp);
      upstream.pipe(ws);
      ws.on('finish', () => {
        ws.close(() => {
          fs.renameSync(tmp, dest);
          resolve(dest);
        });
      });
      ws.on('error', (err) => {
        try { fs.unlinkSync(tmp); } catch {}
        reject(err);
      });
    }).on('error', reject);
  });
}

async function handleMojangProxy(req, res, parsedUrl) {
  const origin = req.headers.origin || '*';
  const cors = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, Range',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
  };

  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return res.end();
  }

  const targetStr = parsedUrl.searchParams.get('url');
  if (!targetStr) {
    res.writeHead(400, { 'Content-Type': 'application/json', ...cors });
    return res.end(JSON.stringify({ error: 'Missing ?url= parameter' }));
  }

  let target;
  try {
    target = new URL(targetStr);
  } catch {
    res.writeHead(400, cors);
    return res.end('Invalid URL');
  }

  if (target.protocol !== 'https:' || !ALLOWED_PROXY_HOSTS.has(target.hostname)) {
    res.writeHead(403, cors);
    return res.end(`Host not allowlisted: ${target.hostname}`);
  }

  // Never cache POST / auth requests; forward live
  const isAuthHost = ['login.microsoftonline.com', 'user.auth.xboxlive.com', 'xsts.auth.xboxlive.com', 'api.minecraftservices.com', 'sessionserver.mojang.com'].includes(target.hostname);
  if (req.method === 'POST' || isAuthHost) {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyBuf = Buffer.concat(chunks);
    const headers = {};
    if (req.headers['content-type']) headers['Content-Type'] = req.headers['content-type'];
    if (req.headers['authorization']) headers['Authorization'] = req.headers['authorization'];
    headers['Accept'] = req.headers['accept'] || 'application/json';
    if (bodyBuf.length > 0) headers['Content-Length'] = String(bodyBuf.length);

    const upstreamReq = https.request(target, { method: req.method, headers }, (up) => {
      const respHeaders = { ...cors };
      if (up.headers['content-type']) respHeaders['Content-Type'] = up.headers['content-type'];
      res.writeHead(up.statusCode || 502, respHeaders);
      up.pipe(res);
    });
    upstreamReq.on('error', (err) => {
      res.writeHead(502, cors);
      res.end(String(err));
    });
    if (bodyBuf.length > 0) upstreamReq.write(bodyBuf);
    upstreamReq.end();
    return;
  }

  // Cache binary/static Mojang/Fabric/Modrinth artifacts on disk with full Range support
  const hash = crypto.createHash('sha256').update(targetStr).digest('hex');
  const ext = path.extname(target.pathname) || '.bin';
  const cachePath = path.join(CACHE_DIR, hash.slice(0, 2), `${hash}${ext}`);

  if (!fs.existsSync(cachePath)) {
    if (!inflight.has(targetStr)) {
      inflight.set(targetStr, downloadToFile(targetStr, cachePath).finally(() => inflight.delete(targetStr)));
    }
    await inflight.get(targetStr);
  }

  return serveFileWithRange(req, res, cachePath, cors);
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    if (pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ ok: true, mode: 'local-relay', port: PORT }));
    }

    if (pathname === '/api/mojang-proxy') {
      return await handleMojangProxy(req, res, parsedUrl);
    }

    const rel = pathname === '/' ? '/index.html' : pathname;
    const safePath = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
    const filePath = path.join(PUBLIC_DIR, safePath);
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath)) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const st = fs.statSync(filePath);
    if (st.isDirectory()) {
      const idx = path.join(filePath, 'index.html');
      if (fs.existsSync(idx)) return serveFileWithRange(req, res, idx);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(fs.readdirSync(filePath)));
    }
    return serveFileWithRange(req, res, filePath);
  } catch (err) {
    console.error('[server error]', err);
    if (!res.headersSent) res.writeHead(500);
    res.end(String(err));
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Wasmcraft server running at http://localhost:${PORT}`);
});
