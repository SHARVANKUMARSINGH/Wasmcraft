/**
 * Wasmcraft VFS + CheerpJ /files/ Storage Bridge
 *
 * Manages:
 * 1) Service Worker registration for <scope>vfs/... (HTTP 206 Range-capable virtual drive in IDB "wasmcraft-vfs")
 * 2) URL / subpath resolution (/ on localhost vs /Wasmcraft/ on GitHub Pages)
 * 3) Staging & live sync of /files/.minecraft/ (mods, resourcepacks, saves, options.txt)
 * 4) Zip export/import for worlds, mods, resourcepacks, and local Mojang JAR imports
 */

import { buildZip, extractZipEntry, parseZipIndex } from './zip.js';

export const BASE_PATH = new URL('./', new URL('..', import.meta.url)).pathname; // e.g. "/" or "/Wasmcraft/"

export function appPath(relPath) {
  const clean = relPath.replace(/^\/+/, '');
  return `/app${BASE_PATH}${clean}`;
}

export function vfsUrl(relKey) {
  const clean = relKey.replace(/^\/+/, '');
  return new URL(`vfs/${clean}`, new URL('..', import.meta.url)).toString();
}

const DB_NAME = 'wasmcraft-vfs';
const DB_VERSION = 1;
const STORE_FILES = 'files';
const STORE_META = 'meta';

let dbPromise = null;

export function openVfsDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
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
  return dbPromise;
}

export async function idbGet(storeName, key) {
  const db = await openVfsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function idbPut(storeName, key, value) {
  const db = await openVfsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function idbDelete(storeName, key) {
  const db = await openVfsDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function idbListKeys(storeName, prefix = '') {
  const db = await openVfsDb();
  return new Promise((resolve, reject) => {
    const keys = [];
    const tx = db.transaction(storeName, 'readonly');
    const range = prefix ? IDBKeyRange.bound(prefix, prefix + '\uffff', false, true) : undefined;
    const req = tx.objectStore(storeName).openKeyCursor(range);
    req.onsuccess = () => {
      const cursor = req.result;
      if (cursor) {
        keys.push(String(cursor.key));
        cursor.continue();
      } else {
        resolve(keys);
      }
    };
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta(key, value) {
  return idbPut(STORE_META, key, value);
}

export async function getMeta(key) {
  return idbGet(STORE_META, key);
}

export async function putVfsFile(relKey, blobOrBytes) {
  const clean = relKey.replace(/^\/+/, '');
  const blob = blobOrBytes instanceof Blob
    ? blobOrBytes
    : new Blob([blobOrBytes instanceof ArrayBuffer ? blobOrBytes : new Uint8Array(blobOrBytes)]);
  await idbPut(STORE_FILES, clean, blob);
  return blob.size;
}

export async function hasVfsFile(relKey) {
  const val = await idbGet(STORE_FILES, relKey.replace(/^\/+/, ''));
  return val != null;
}

export async function getVfsBytes(relKey) {
  const val = await idbGet(STORE_FILES, relKey.replace(/^\/+/, ''));
  if (!val) return null;
  if (val instanceof Blob) {
    return new Uint8Array(await val.arrayBuffer());
  }
  return new Uint8Array(val);
}

export async function getVfsText(relKey) {
  const bytes = await getVfsBytes(relKey);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

export async function deleteVfsFile(relKey) {
  return idbDelete(STORE_FILES, relKey.replace(/^\/+/, ''));
}

export async function listVfsKeys(prefix = '') {
  return idbListKeys(STORE_FILES, prefix);
}

export async function clearVfsPrefix(prefix) {
  const keys = await listVfsKeys(prefix);
  const db = await openVfsDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_FILES, 'readwrite');
    const store = tx.objectStore(STORE_FILES);
    for (const k of keys) store.delete(k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  return keys.length;
}

export async function getVfsStats() {
  const db = await openVfsDb();
  return new Promise((resolve, reject) => {
    let count = 0;
    let totalBytes = 0;
    const tx = db.transaction(STORE_FILES, 'readonly');
    const req = tx.objectStore(STORE_FILES).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (c) {
        count++;
        const v = c.value;
        totalBytes += v instanceof Blob ? v.size : (v?.byteLength || 0);
        c.continue();
      } else {
        resolve({ count, totalBytes });
      }
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Registers ./sw.js and guarantees active control over fetches to <scope>vfs/...
 */
export async function ensureVfsServiceWorker() {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Service Workers are required for Wasmcraft Virtual File System');
  }
  const swUrl = new URL('sw.js', new URL('..', import.meta.url)).toString();
  const scopeUrl = new URL('..', import.meta.url).toString();
  const reg = await navigator.serviceWorker.register(swUrl, { scope: scopeUrl });
  await navigator.serviceWorker.ready;

  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          navigator.serviceWorker.removeEventListener('controllerchange', done);
          resolve();
        }
      };
      navigator.serviceWorker.addEventListener('controllerchange', done);
      setTimeout(done, 2500);
    });
  }
  return reg;
}

// ---------------------------------------------------------------------------
// CheerpJ /files/ live filesystem helpers (available after cheerpjInit())
// ---------------------------------------------------------------------------

export function isCheerpJFsReady() {
  return typeof globalThis.cheerpOSOpen === 'function'
    && typeof globalThis.cheerpOSCreateDir === 'function';
}

export async function ensureCheerpJDir(dirPath) {
  const normalized = dirPath.replace(/\/+$/, '');
  const parts = normalized.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    cur += '/' + part;
    if (cur === '/files') continue;
    await new Promise((resolve) => {
      try {
        globalThis.cheerpOSCreateDir(cur, {}, 0o755, () => resolve());
      } catch {
        resolve();
      }
    });
  }
}

export async function statCheerpJ(absPath) {
  const clean = absPath.replace(/\/+$/, '');
  return new Promise((resolve) => {
    const ref = {};
    globalThis.cheerpOSStat(clean, ref, () => {
      const perm = ref.permType || 0;
      const typeBits = perm & 0xf000;
      resolve({
        exists: perm !== 0,
        isDir: typeBits === 0x4000,
        isFile: typeBits === 0x8000,
        size: ref.fileLength || 0,
      });
    });
  });
}

export async function listCheerpJDir(absDirPath) {
  const clean = absDirPath.replace(/\/+$/, '');
  return new Promise((resolve) => {
    const list = [];
    globalThis.cheerpOSListFiles(clean, list, () => resolve(list));
  });
}

export async function writeCheerpJFile(absPath, data) {
  const parent = absPath.slice(0, absPath.lastIndexOf('/'));
  if (parent) await ensureCheerpJDir(parent);

  const bytes = typeof data === 'string'
    ? new TextEncoder().encode(data)
    : data instanceof Uint8Array
      ? data
      : new Uint8Array(data);

  const fds = [];
  if (typeof globalThis.cheerpOSInitFds === 'function') globalThis.cheerpOSInitFds(fds);

  await new Promise((resolve, reject) => {
    globalThis.cheerpOSOpen(fds, absPath, 'w', (fd) => {
      if (fd < 0) return reject(new Error(`Failed to open ${absPath} for write (fd=${fd})`));
      if (bytes.length === 0) {
        return globalThis.cheerpOSClose(fds, fd, () => resolve());
      }
      const CHUNK = 512 * 1024;
      let offset = 0;
      const writeNext = () => {
        const len = Math.min(CHUNK, bytes.length - offset);
        globalThis.cheerpOSWrite(fds, fd, bytes, offset, len, (written) => {
          if (written < 0) {
            return globalThis.cheerpOSClose(fds, fd, () => reject(new Error(`Write failed for ${absPath}`)));
          }
          offset += written;
          if (offset < bytes.length) {
            writeNext();
          } else {
            globalThis.cheerpOSClose(fds, fd, () => resolve());
          }
        });
      };
      writeNext();
    });
  });
}

export async function readCheerpJFile(absPath) {
  const st = await statCheerpJ(absPath);
  if (!st.exists || !st.isFile) return null;

  const fds = [];
  if (typeof globalThis.cheerpOSInitFds === 'function') globalThis.cheerpOSInitFds(fds);

  return new Promise((resolve, reject) => {
    globalThis.cheerpOSOpen(fds, absPath, 'r', (fd) => {
      if (fd < 0) return resolve(null);
      const chunks = [];
      let total = 0;
      const buf = new Uint8Array(256 * 1024);
      const readNext = () => {
        globalThis.cheerpOSRead(fds, fd, buf, 0, buf.length, (n) => {
          if (n > 0) {
            chunks.push(buf.slice(0, n));
            total += n;
            readNext();
          } else if (n === 0) {
            globalThis.cheerpOSClose(fds, fd, () => {
              const out = new Uint8Array(total);
              let pos = 0;
              for (const c of chunks) {
                out.set(c, pos);
                pos += c.length;
              }
              resolve(out);
            });
          } else {
            globalThis.cheerpOSClose(fds, fd, () => reject(new Error(`Read error on ${absPath}`)));
          }
        });
      };
      readNext();
    });
  });
}

export async function deleteCheerpJFile(absPath) {
  return new Promise((resolve) => {
    globalThis.cheerpOSUnlink(absPath, (ok) => resolve(Boolean(ok)));
  });
}

// ---------------------------------------------------------------------------
// Staged .minecraft files (works both before and after cheerpjInit)
// ---------------------------------------------------------------------------

const STAGE_PREFIX = 'stage/.minecraft/';

export async function putMinecraftFile(relPath, bytesOrText) {
  const clean = relPath.replace(/^\/+/, '');
  const bytes = typeof bytesOrText === 'string'
    ? new TextEncoder().encode(bytesOrText)
    : new Uint8Array(bytesOrText);
  await putVfsFile(STAGE_PREFIX + clean, bytes);
  if (isCheerpJFsReady()) {
    await writeCheerpJFile(`/files/.minecraft/${clean}`, bytes);
  }
}

export async function deleteMinecraftFile(relPath) {
  const clean = relPath.replace(/^\/+/, '');
  await deleteVfsFile(STAGE_PREFIX + clean);
  if (isCheerpJFsReady()) {
    await deleteCheerpJFile(`/files/.minecraft/${clean}`);
  }
}

export async function listMinecraftFiles(subDir) {
  const cleanDir = subDir.replace(/^\/+|\/+$/g, '');
  const names = new Set();
  const stagedPrefix = STAGE_PREFIX + (cleanDir ? `${cleanDir}/` : '');
  for (const key of await listVfsKeys(stagedPrefix)) {
    const rest = key.slice(stagedPrefix.length);
    if (rest && !rest.includes('/')) names.add(rest);
  }
  if (isCheerpJFsReady()) {
    const live = await listCheerpJDir(`/files/.minecraft/${cleanDir}`);
    for (const item of live) names.add(item);
  }
  return Array.from(names).sort();
}

export async function syncStagedToCheerpJ() {
  if (!isCheerpJFsReady()) return;
  const dirs = [
    '/files/.minecraft',
    '/files/.minecraft/logs',
    '/files/.minecraft/mods',
    '/files/.minecraft/resourcepacks',
    '/files/.minecraft/saves',
  ];
  for (const d of dirs) await ensureCheerpJDir(d);

  const keys = await listVfsKeys(STAGE_PREFIX);
  for (const key of keys) {
    const rel = key.slice(STAGE_PREFIX.length);
    const data = await getVfsBytes(key);
    if (data) {
      await writeCheerpJFile(`/files/.minecraft/${rel}`, data);
    }
  }
}

/**
 * Exports a singleplayer world folder from /files/.minecraft/saves/<worldName> as a compressed ZIP Blob.
 */
export async function exportWorldZip(worldName) {
  if (!isCheerpJFsReady()) {
    throw new Error('Launch Minecraft at least once in this tab to access live /files/.minecraft/saves');
  }
  const root = `/files/.minecraft/saves/${worldName}`;
  const files = [];

  async function walk(absDir, relPrefix) {
    const entries = await listCheerpJDir(absDir);
    for (const name of entries) {
      const childAbs = `${absDir}/${name}`;
      const childRel = relPrefix ? `${relPrefix}/${name}` : name;
      const st = await statCheerpJ(childAbs);
      if (st.isDir) {
        await walk(childAbs, childRel);
      } else if (st.isFile) {
        const bytes = await readCheerpJFile(childAbs);
        if (bytes) {
          files.push({ name: `${worldName}/${childRel}`, data: bytes });
        }
      }
    }
  }

  await walk(root, '');
  if (files.length === 0) {
    throw new Error(`World folder "${worldName}" is empty or missing`);
  }
  const zipBytes = await buildZip(files, { compress: true });
  return new Blob([zipBytes], { type: 'application/zip' });
}

/**
 * Imports a world ZIP file into /files/.minecraft/saves/<worldName>.
 */
export async function importWorldZip(file) {
  if (!isCheerpJFsReady()) {
    throw new Error('Please boot CheerpJ first (click Play) before importing a world save into /files/.minecraft/saves');
  }
  const ab = await file.arrayBuffer();
  const idx = parseZipIndex(ab);
  let count = 0;

  // Detect common top-level directory containing level.dat
  const allNames = Array.from(idx.entries.keys()).filter((n) => !n.endsWith('/'));
  const hasTopLevelDat = allNames.some((n) => n === 'level.dat');
  const fallbackFolder = file.name.replace(/\.zip$/i, '') || 'Imported_World';

  for (const name of allNames) {
    const data = await extractZipEntry(idx, name);
    if (!data) continue;
    const targetRel = hasTopLevelDat ? `saves/${fallbackFolder}/${name}` : `saves/${name}`;
    await writeCheerpJFile(`/files/.minecraft/${targetRel}`, data);
    count++;
  }
  return count;
}

/**
 * Imports user-selected local files/folders (for CORS-restricted JARs on static GitHub Pages,
 * custom Fabric mods .jar, or resource packs .zip).
 */
export async function importUserFiles(fileList, logFn = () => {}) {
  let importedVfs = 0;
  let importedMods = 0;
  let importedPacks = 0;

  for (const file of fileList) {
    const rel = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    const baseName = file.name;
    const lower = baseName.toLowerCase();

    if (lower === 'client.jar' || lower.includes('libraries/') || rel.includes('/libraries/') || rel.includes('assets/objects/')) {
      // Try to map standard .minecraft layout to VFS keys
      let vfsKey = null;
      const libMatch = rel.match(/(?:^|\/)libraries\/(.+\.jar)$/);
      const verMatch = rel.match(/(?:^|\/)versions\/([^/]+)\/\1\.jar$/);
      const objMatch = rel.match(/(?:^|\/)assets\/objects\/([0-9a-f]{2}\/[0-9a-f]{40})$/);
      const idxMatch = rel.match(/(?:^|\/)assets\/indexes\/([^/]+\.json)$/);

      if (libMatch) vfsKey = `mc/libraries/${libMatch[1]}`;
      else if (verMatch) vfsKey = `mc/${verMatch[1]}/client.jar`;
      else if (objMatch) vfsKey = `mc/assets/objects/${objMatch[1]}`;
      else if (idxMatch) vfsKey = `mc/assets/indexes/${idxMatch[1]}`;

      if (vfsKey) {
        await putVfsFile(vfsKey, file);
        importedVfs++;
        continue;
      }
    }

    if (lower.endsWith('.jar')) {
      // Check if it matches a known library filename waiting in VFS or treat as Fabric mod
      const ab = await file.arrayBuffer();
      if (rel.includes('/libraries/')) {
        const sub = rel.slice(rel.indexOf('/libraries/') + '/libraries/'.length);
        await putVfsFile(`mc/libraries/${sub}`, new Uint8Array(ab));
        importedVfs++;
      } else {
        await putMinecraftFile(`mods/${baseName}`, new Uint8Array(ab));
        importedMods++;
        logFn(`Imported Fabric mod: ${baseName}`);
      }
    } else if (lower.endsWith('.zip')) {
      const ab = await file.arrayBuffer();
      await putMinecraftFile(`resourcepacks/${baseName}`, new Uint8Array(ab));
      importedPacks++;
      logFn(`Imported resource pack: ${baseName}`);
    }
  }

  return { importedVfs, importedMods, importedPacks };
}

export async function configureRelayForWorker(localProxyAvailable, relayUrl) {
  await setMeta('relayConfig', {
    localProxyAvailable: Boolean(localProxyAvailable),
    relayUrl: (relayUrl || '').trim(),
  });
}
