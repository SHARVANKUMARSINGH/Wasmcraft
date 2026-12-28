/**
 * Wasmcraft Virtual File System (VFS) Service Worker
 * Stores Mojang JARs, libraries, Fabric mods, and assets in IndexedDB ("wasmcraft-vfs")
 * and serves them to CheerpJ under <scope>vfs/... with full HTTP Range (206 Partial Content).
 */

const DB_NAME = 'wasmcraft-vfs';
const DB_VERSION = 1;
const STORE_FILES = 'files';
const STORE_META = 'meta';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_FILES)) db.createObjectStore(STORE_FILES);
      if (!db.objectStoreNames.contains(STORE_META)) db.createObjectStore(STORE_META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(storeName, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName, key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function guessMime(key) {
  if (key.endsWith('.jar')) return 'application/java-archive';
  if (key.endsWith('.zip')) return 'application/zip';
  if (key.endsWith('.json')) return 'application/json; charset=utf-8';
  if (key.endsWith('.png')) return 'image/png';
  if (key.endsWith('.so')) return 'application/octet-stream';
  return 'application/octet-stream';
}

function buildRangeResponse(request, blob, contentType) {
  const total = blob.size;
  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Cache-Control': 'no-transform, max-age=3600',
  };

  if (request.method === 'HEAD') {
    return new Response(null, {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(total) },
    });
  }

  const range = request.headers.get('Range');
  if (!range) {
    return new Response(blob, {
      status: 200,
      headers: { ...baseHeaders, 'Content-Length': String(total) },
    });
  }

  if (total === 0) {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, 'Content-Range': 'bytes */0' },
    });
  }

  const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (!m) {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, 'Content-Range': `bytes */${total}` },
    });
  }

  let start = m[1] === '' ? 0 : parseInt(m[1], 10);
  let end = m[2] === '' ? total - 1 : Math.min(parseInt(m[2], 10), total - 1);
  if (m[1] === '' && m[2] !== '') {
    const suffix = parseInt(m[2], 10);
    start = Math.max(0, total - suffix);
    end = total - 1;
  }

  if (start >= total || start > end) {
    return new Response(null, {
      status: 416,
      headers: { ...baseHeaders, 'Content-Range': `bytes */${total}` },
    });
  }

  const sliced = blob.slice(start, end + 1, contentType);
  return new Response(sliced, {
    status: 206,
    headers: {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Content-Length': String(end - start + 1),
    },
  });
}

const inflightAsset = new Map();

async function tryFetchMojangObjectOnDemand(relPath) {
  const m = /^mc\/assets\/objects\/([0-9a-f]{2})\/([0-9a-f]{40})$/.exec(relPath);
  if (!m) return null;
  const hash = m[2];
  const target = `https://resources.download.minecraft.net/${m[1]}/${hash}`;
  const relayCfg = await idbGet(STORE_META, 'relayConfig').catch(() => null);

  let fetchUrl = null;
  if (relayCfg && relayCfg.localProxyAvailable) {
    const scopeUrl = self.registration.scope;
    fetchUrl = new URL(`api/mojang-proxy?url=${encodeURIComponent(target)}`, scopeUrl).toString();
  } else if (relayCfg && relayCfg.relayUrl) {
    const sep = relayCfg.relayUrl.includes('?') ? '&' : '?';
    fetchUrl = `${relayCfg.relayUrl.replace(/\/$/, '')}${sep}url=${encodeURIComponent(target)}`;
  } else {
    const lookup = await idbGet(STORE_META, 'assetLookup').catch(() => null);
    const assetName = lookup?.hashToAsset?.[hash];
    if (lookup?.versionId && assetName) {
      fetchUrl = `https://assets.mcasset.cloud/${encodeURIComponent(lookup.versionId)}/assets/${assetName.replace(/^\/+/, '')}`;
    }
  }

  if (!fetchUrl) return null;
  if (!inflightAsset.has(relPath)) {
    inflightAsset.set(
      relPath,
      fetch(fetchUrl)
        .then(async (r) => {
          if (!r.ok) return null;
          const blob = await r.blob();
          await idbPut(STORE_FILES, relPath, blob);
          return blob;
        })
        .catch(() => null)
        .finally(() => inflightAsset.delete(relPath))
    );
  }
  return inflightAsset.get(relPath);
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const scopePath = new URL(self.registration.scope).pathname;
  const reqUrl = new URL(event.request.url);
  if (reqUrl.origin !== self.location.origin) return;

  const vfsPrefix = `${scopePath}vfs/`;
  if (!reqUrl.pathname.startsWith(vfsPrefix)) return;

  const relKey = decodeURIComponent(reqUrl.pathname.slice(vfsPrefix.length));

  event.respondWith(
    (async () => {
      let entry = await idbGet(STORE_FILES, relKey);
      if (!entry && relKey.startsWith('mc/assets/objects/')) {
        entry = await tryFetchMojangObjectOnDemand(relKey);
      }
      if (!entry) {
        return new Response('VFS file not found: ' + relKey, { status: 404 });
      }
      const blob = entry instanceof Blob ? entry : new Blob([entry]);
      return buildRangeResponse(event.request, blob, guessMime(relKey));
    })()
  );
});
