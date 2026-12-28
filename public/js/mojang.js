/**
 * Wasmcraft Mojang Official Downloader, Multi-Version Orchestrator & Live Update Overlay
 *
 * Downloads official Minecraft assets/JARs from Mojang servers:
 *  - Version manifest & JSON: https://piston-meta.mojang.com (CORS *)
 *  - Official client.jar:     https://piston-data.mojang.com  (CORS *)
 *  - Third-party libs:        https://maven.neoforged.net/releases (CORS *) fallback before Mojang
 *  - com.mojang:* / resources: direct / NeoForged / local Node proxy (/api/mojang-proxy) / user Cloudflare Worker Relay
 *
 * Zero Mojang assets are ever bundled with Wasmcraft.
 */

import {
  BASE_PATH,
  getVfsBytes,
  getVfsText,
  hasVfsFile,
  putMinecraftFile,
  putVfsFile,
  setMeta,
} from './vfs.js';
import { buildZip, extractZipEntry, parseZipIndex } from './zip.js';

export const MOJANG_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

export const PINNED_VERSIONS = [
  {
    id: '1.21.6',
    label: '1.21.6 — Default Base (Fabric + Copper Backport)',
    badge: 'Recommended',
    description: 'Supports Fabric Loader + Fabric API + ModMenu/AppleSkin + Wasmcraft Copper Backport + WebGL2 gl3 lighting.',
  },
  {
    id: '1.21.11',
    label: '1.21.11 — Mounts of Mayhem / Copper Age Native',
    badge: 'Verified',
    description: 'Official Mojang 1.21.11 release (Java 21, LWJGL 3.3.2, native Copper Tools/Lantern/Golem/Nautilus/Spear).',
  },
  {
    id: '26.2',
    label: '26.2 — Mojang 2026 Modern Drop (Java 25)',
    badge: 'Verified',
    description: 'Official unobfuscated Mojang 26.2 release running on CheerpJ Java 25 + LWJGL 3.4.1 + gl3.',
  },
  {
    id: '26.4.1',
    label: '26.4.1 / Latest Official Release',
    badge: 'Latest',
    description: 'Fetches the newest official Mojang release directly from piston-meta.mojang.com.',
  },
];

export class CorsBlockedError extends Error {
  constructor(message, missingItems = []) {
    super(message);
    this.name = 'CorsBlockedError';
    this.missingItems = missingItems;
  }
}

export async function sha1Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-1', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function detectLocalProxy() {
  try {
    const res = await fetch(`${BASE_PATH}api/health`, { cache: 'no-store' });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data?.ok && (data?.proxy || data?.mode === 'local-relay'));
  } catch {
    return false;
  }
}

export function buildCandidateUrls(url, {
  localProxyAvailable = false,
  relayUrl = '',
  libPath = '',
  assetName = '',
  assetVersionId = '',
} = {}) {
  const candidates = [];
  const isKnownNoCors = url.startsWith('https://libraries.minecraft.net/')
    || url.startsWith('https://resources.download.minecraft.net/');

  if (localProxyAvailable && isKnownNoCors) {
    candidates.push({
      url: `${BASE_PATH}api/mojang-proxy?url=${encodeURIComponent(url)}`,
      via: 'local-proxy',
    });
  }

  if (relayUrl && isKnownNoCors) {
    const cleanRelay = relayUrl.trim().replace(/\/$/, '');
    const sep = cleanRelay.includes('?') ? '&' : '?';
    candidates.push({
      url: `${cleanRelay}${sep}url=${encodeURIComponent(url)}`,
      via: 'cloudflare-relay',
    });
  }

  if (!isKnownNoCors) {
    candidates.push({ url, via: 'direct' });
  }

  // CORS-enabled library mirrors (SHA-1 verified against Mojang version JSON)
  if (libPath && url.startsWith('https://libraries.minecraft.net/')) {
    if (!libPath.startsWith('com/mojang/')) {
      candidates.push({ url: `https://maven.neoforged.net/releases/${libPath}`, via: 'neoforged-cors' });
    }
    candidates.push({ url: `https://repo.spongepowered.org/repository/maven-public/${libPath}`, via: 'sponge-cors' });
    if (!libPath.startsWith('com/mojang/')) {
      candidates.push({ url: `https://repo1.maven.org/maven2/${libPath}`, via: 'maven-central' });
    }
  }

  // CORS-enabled official asset mirror for icons, fonts, textures, sounds & music
  if (assetName && assetVersionId && url.startsWith('https://resources.download.minecraft.net/')) {
    const cleanAsset = assetName.replace(/^\/+/, '');
    candidates.push({
      url: `https://assets.mcasset.cloud/${encodeURIComponent(assetVersionId)}/assets/${cleanAsset}`,
      via: 'mcasset-cors',
    });
  }

  if (localProxyAvailable && !isKnownNoCors) {
    candidates.push({
      url: `${BASE_PATH}api/mojang-proxy?url=${encodeURIComponent(url)}`,
      via: 'local-proxy',
    });
  }

  if (relayUrl && !isKnownNoCors) {
    const cleanRelay = relayUrl.trim().replace(/\/$/, '');
    const sep = cleanRelay.includes('?') ? '&' : '?';
    candidates.push({
      url: `${cleanRelay}${sep}url=${encodeURIComponent(url)}`,
      via: 'cloudflare-relay',
    });
  }

  if (isKnownNoCors) {
    candidates.push({ url, via: 'direct-fallback' });
  }

  return candidates;
}

export async function fetchBytesWithFallback(url, options = {}) {
  const candidates = buildCandidateUrls(url, options);
  let lastErr = null;
  for (const cand of candidates) {
    try {
      const resp = await fetch(cand.url);
      if (!resp.ok) {
        lastErr = new Error(`HTTP ${resp.status} from ${cand.via}`);
        continue;
      }
      const ab = await resp.arrayBuffer();
      const bytes = new Uint8Array(ab);
      if (options.expectedSha1) {
        const actual = await sha1Hex(bytes);
        if (actual !== options.expectedSha1.toLowerCase()) {
          lastErr = new Error(`SHA-1 mismatch (${actual} != ${options.expectedSha1}) via ${cand.via}`);
          continue;
        }
      }
      return bytes;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error(`Failed to fetch ${url}`);
}

export async function fetchManifest(opts = {}) {
  const cacheKey = 'mc/manifest_v2.json';
  try {
    const resp = await fetch(MOJANG_MANIFEST_URL, { cache: 'no-cache' });
    if (resp.ok) {
      const text = await resp.text();
      await putVfsFile(cacheKey, new TextEncoder().encode(text));
      return JSON.parse(text);
    }
  } catch (err) {
    if (opts.localProxyAvailable || opts.relayUrl) {
      const bytes = await fetchBytesWithFallback(MOJANG_MANIFEST_URL, opts);
      const text = new TextDecoder().decode(bytes);
      await putVfsFile(cacheKey, bytes);
      return JSON.parse(text);
    }
  }
  const cached = await getVfsText(cacheKey);
  if (cached) return JSON.parse(cached);
  throw new Error('Could not reach Mojang version_manifest_v2.json');
}

export async function fetchVersionMeta(versionId, manifest, opts = {}) {
  const cacheKey = `mc/${versionId}/version.json`;
  const cached = await getVfsText(cacheKey);
  if (cached) return JSON.parse(cached);

  const entry = manifest.versions.find((v) => v.id === versionId);
  if (!entry) throw new Error(`Version "${versionId}" not found in Mojang manifest`);

  const bytes = await fetchBytesWithFallback(entry.url, {
    ...opts,
    expectedSha1: entry.sha1,
  });
  await putVfsFile(cacheKey, bytes);
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function isLibraryAllowedForLinux(lib) {
  if (!Array.isArray(lib.rules) || lib.rules.length === 0) return true;
  let allowed = false;
  for (const rule of lib.rules) {
    const os = rule.os;
    const osMatch = !os || (
      (!os.name || os.name === 'linux')
      && (!os.arch || os.arch === 'x86_64')
    );
    const hasFeatures = Boolean(rule.features && Object.keys(rule.features).length > 0);
    if (osMatch && !hasFeatures) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

export function resolveLibrariesForLinux(versionJson) {
  const libs = [];
  for (const lib of versionJson.libraries || []) {
    if (!isLibraryAllowedForLinux(lib)) continue;

    // Filter non-Linux / MacOS / Windows native jars if encoded in artifact path
    const art = lib.downloads?.artifact;
    if (art?.path && art?.url) {
      if (/-natives-(windows|macos|osx|freebsd)/.test(art.path)) continue;
      libs.push({
        name: lib.name || art.path,
        path: art.path,
        url: art.url,
        sha1: art.sha1,
        size: art.size || 0,
      });
    }

    const linuxNativeKey = lib.natives?.linux;
    if (linuxNativeKey && lib.downloads?.classifiers?.[linuxNativeKey]) {
      const nArt = lib.downloads.classifiers[linuxNativeKey];
      if (nArt.path && nArt.url) {
        libs.push({
          name: `${lib.name}:natives-linux`,
          path: nArt.path,
          url: nArt.url,
          sha1: nArt.sha1,
          size: nArt.size || 0,
        });
      }
    }
  }
  return libs;
}

export function detectRuntimeSpec(versionJson) {
  const javaVersion = versionJson.javaVersion?.majorVersion || 21;
  let lwjglSeries = 'lwjgl-3.3.2';
  for (const lib of versionJson.libraries || []) {
    if (lib.name && lib.name.startsWith('org.lwjgl:lwjgl:')) {
      const ver = lib.name.split(':')[2] || '';
      if (ver.startsWith('3.4')) lwjglSeries = 'lwjgl-3.4.1';
      else if (ver.startsWith('3.3')) lwjglSeries = 'lwjgl-3.3.2';
      else if (ver.startsWith('3.2') || ver.startsWith('3.1')) lwjglSeries = 'lwjgl-3.2.2';
      break;
    }
  }
  return {
    javaVersion,
    lwjglSeries,
    mainClass: versionJson.mainClass || 'net.minecraft.client.main.Main',
    assetIndexId: versionJson.assetIndex?.id || versionJson.assets || '24',
  };
}

/**
 * Ensures Mojang client.jar, all Linux library JARs, and essential game assets
 * for `versionId` are present in IndexedDB VFS.
 */
export async function downloadVersionToVfs(versionId, manifest, opts = {}) {
  const {
    localProxyAvailable = false,
    relayUrl = '',
    downloadAllAssets = false,
    onProgress = () => {},
    logFn = () => {},
  } = opts;

  onProgress(2, `Loading Mojang metadata for ${versionId}...`);
  const versionJson = await fetchVersionMeta(versionId, manifest, { localProxyAvailable, relayUrl });
  const runtimeSpec = detectRuntimeSpec(versionJson);
  const libs = resolveLibrariesForLinux(versionJson);

  // 1) Client JAR (Mojang piston-data CORS *)
  const clientKey = `mc/${versionId}/client.jar`;
  const clientInfo = versionJson.downloads?.client;
  if (!clientInfo?.url) throw new Error(`Missing client.jar download in ${versionId}.json`);

  if (!(await hasVfsFile(clientKey))) {
    onProgress(8, `Downloading official Minecraft ${versionId} client.jar (${(clientInfo.size / 1048576).toFixed(1)} MB)...`);
    logFn(`Downloading ${clientInfo.url}`);
    const bytes = await fetchBytesWithFallback(clientInfo.url, {
      localProxyAvailable,
      relayUrl,
      expectedSha1: clientInfo.sha1,
    });
    await putVfsFile(clientKey, bytes);
  } else {
    logFn(`Cached: ${clientKey}`);
  }

  // 2) Libraries (parallel pool of 6)
  const missingLibs = [];
  for (const lib of libs) {
    if (!(await hasVfsFile(`mc/libraries/${lib.path}`))) {
      missingLibs.push(lib);
    }
  }

  const corsFailures = [];
  if (missingLibs.length > 0) {
    let completed = 0;
    const total = missingLibs.length;
    logFn(`Downloading ${total} Mojang/NeoForged libraries...`);
    const queue = [...missingLibs];
    const workers = Array.from({ length: Math.min(6, total) }, async () => {
      while (queue.length > 0) {
        const lib = queue.shift();
        try {
          const bytes = await fetchBytesWithFallback(lib.url, {
            localProxyAvailable,
            relayUrl,
            libPath: lib.path,
            expectedSha1: lib.sha1,
          });
          await putVfsFile(`mc/libraries/${lib.path}`, bytes);
        } catch (err) {
          corsFailures.push({ name: lib.name, path: lib.path, url: lib.url, reason: err.message });
        } finally {
          completed++;
          const pct = 15 + Math.round((completed / total) * 45);
          onProgress(pct, `Libraries (${completed}/${total}): ${lib.path.split('/').pop()}`);
        }
      }
    });
    await Promise.all(workers);
  }

  if (corsFailures.length > 0) {
    throw new CorsBlockedError(
      `${corsFailures.length} Mojang libraries could not be downloaded cleanly (CORS restricted on static hosting without relay).`,
      corsFailures
    );
  }

  // 3) Asset Index JSON
  const assetIdxInfo = versionJson.assetIndex;
  const assetIdxKey = `mc/assets/indexes/${assetIdxInfo.id}.json`;
  let assetIndexJson;
  const cachedIdx = await getVfsText(assetIdxKey);
  if (cachedIdx) {
    assetIndexJson = JSON.parse(cachedIdx);
  } else {
    onProgress(62, `Fetching Mojang asset index ${assetIdxInfo.id}...`);
    const idxBytes = await fetchBytesWithFallback(assetIdxInfo.url, {
      localProxyAvailable,
      relayUrl,
      expectedSha1: assetIdxInfo.sha1,
    });
    await putVfsFile(assetIdxKey, idxBytes);
    assetIndexJson = JSON.parse(new TextDecoder().decode(idxBytes));
  }

  // 4) Asset Objects (fast essentials by default; sw.js streams remaining audio via proxy/relay/mcasset.cloud on demand)
  const objects = assetIndexJson.objects || {};
  const entries = Object.entries(objects);
  const hashToAsset = {};
  for (const [assetName, meta] of entries) {
    if (meta?.hash) hashToAsset[meta.hash] = assetName;
  }
  await setMeta('assetLookup', { versionId, hashToAsset });

  const selectedEntries = downloadAllAssets
    ? entries
    : entries.filter(([name]) => (
        !name.endsWith('.ogg')
        || name.includes('sounds/ui/')
        || name.includes('sounds/step/')
        || name.includes('sounds/dig/')
      ));

  const missingObjs = [];
  for (const [assetName, meta] of selectedEntries) {
    const hash = meta.hash;
    const objKey = `mc/assets/objects/${hash.slice(0, 2)}/${hash}`;
    if (!(await hasVfsFile(objKey))) {
      missingObjs.push({ assetName, hash, size: meta.size });
    }
  }

  if (missingObjs.length > 0) {
    let done = 0;
    const total = missingObjs.length;
    let objFailures = 0;
    logFn(`Downloading ${total} game assets (${downloadAllAssets ? 'full' : 'essential + on-demand audio'})...`);
    const queue = [...missingObjs];
    const workers = Array.from({ length: Math.min(12, total) }, async () => {
      while (queue.length > 0) {
        const obj = queue.shift();
        const relHash = `${obj.hash.slice(0, 2)}/${obj.hash}`;
        const url = `https://resources.download.minecraft.net/${relHash}`;
        try {
          const bytes = await fetchBytesWithFallback(url, {
            localProxyAvailable,
            relayUrl,
            assetName: obj.assetName,
            assetVersionId: versionId,
          });
          await putVfsFile(`mc/assets/objects/${relHash}`, bytes);
        } catch {
          objFailures++;
        } finally {
          done++;
          if (done % 15 === 0 || done === total) {
            const pct = 64 + Math.round((done / total) * 32);
            onProgress(pct, `Assets (${done}/${total})`);
          }
        }
      }
    });
    await Promise.all(workers);
    if (objFailures > 0) {
      logFn(`Note: ${objFailures} assets skipped cleanly (remaining assets stream on-demand or via relay).`);
    }
  }

  onProgress(100, `Minecraft ${versionId} ready!`);
  return { versionJson, runtimeSpec, libs, clientKey };
}

/**
 * EaglerCraft-style Live Mojang Backport Overlay Builder!
 * Downloads a newer official Mojang client.jar (from CORS-open piston-data.mojang.com)
 * and extracts Copper Age textures, animations, splashes, icons, and title panoramas
 * directly into /files/.minecraft/resourcepacks/Wasmcraft_Mojang_Update.zip
 * layered cleanly over the Modern 1.21.6 Base + wasmcraft-backport mod!
 */
export async function buildMojangUpdateOverlay({
  targetVersionId,
  manifest,
  localProxyAvailable = false,
  relayUrl = '',
  onProgress = () => {},
  logFn = () => {},
}) {
  onProgress(10, `Resolving official Mojang update (${targetVersionId})...`);
  const targetMeta = await fetchVersionMeta(targetVersionId, manifest, { localProxyAvailable, relayUrl });
  const jarKey = `mc/${targetVersionId}/client.jar`;

  let targetJarBytes = await getVfsBytes(jarKey);
  if (!targetJarBytes) {
    const cInfo = targetMeta.downloads?.client;
    if (!cInfo?.url) throw new Error(`Missing client.jar for ${targetVersionId}`);
    onProgress(20, `Downloading Mojang ${targetVersionId} client.jar to extract new assets...`);
    targetJarBytes = await fetchBytesWithFallback(cInfo.url, {
      localProxyAvailable,
      relayUrl,
      expectedSha1: cInfo.sha1,
    });
    await putVfsFile(jarKey, targetJarBytes);
  }

  onProgress(60, `Parsing official Mojang ${targetVersionId} archive...`);
  const targetZip = parseZipIndex(targetJarBytes);
  const baseJarBytes = await getVfsBytes('mc/1.21.6/client.jar');
  const baseZip = baseJarBytes ? parseZipIndex(baseJarBytes) : null;

  const packFiles = [
    {
      name: 'pack.mcmeta',
      data: JSON.stringify({
        pack: {
          pack_format: 63,
          description: `Mojang ${targetVersionId} Official Assets Backported onto 1.21.6 GL3 Base`,
        },
      }, null, 2),
    },
  ];

  // 1) Map official Copper Age block/item textures -> assets/wasmcraft/textures/...
  const copperRemap = [
    ['assets/minecraft/textures/block/copper_lantern.png', 'assets/wasmcraft/textures/block/copper_lantern.png'],
    ['assets/minecraft/textures/block/copper_lantern.png.mcmeta', 'assets/wasmcraft/textures/block/copper_lantern.png.mcmeta'],
    ['assets/minecraft/textures/block/copper_chain.png', 'assets/wasmcraft/textures/block/copper_chain.png'],
    ['assets/minecraft/textures/block/copper_bars.png', 'assets/wasmcraft/textures/block/copper_bars.png'],
    ['assets/minecraft/textures/block/copper_torch.png', 'assets/wasmcraft/textures/block/copper_torch.png'],
    ['assets/minecraft/textures/item/copper_nugget.png', 'assets/wasmcraft/textures/item/copper_nugget.png'],
    ['assets/minecraft/textures/item/copper_sword.png', 'assets/wasmcraft/textures/item/copper_sword.png'],
    ['assets/minecraft/textures/item/copper_pickaxe.png', 'assets/wasmcraft/textures/item/copper_pickaxe.png'],
    ['assets/minecraft/textures/item/copper_axe.png', 'assets/wasmcraft/textures/item/copper_axe.png'],
    ['assets/minecraft/textures/item/copper_shovel.png', 'assets/wasmcraft/textures/item/copper_shovel.png'],
    ['assets/minecraft/textures/item/copper_hoe.png', 'assets/wasmcraft/textures/item/copper_hoe.png'],
    ['assets/minecraft/textures/item/copper_lantern.png', 'assets/wasmcraft/textures/item/copper_lantern.png'],
    ['assets/minecraft/textures/item/copper_chain.png', 'assets/wasmcraft/textures/item/copper_chain.png'],
  ];

  let mappedCopper = 0;
  for (const [src, dst] of copperRemap) {
    const data = await extractZipEntry(targetZip, src);
    if (data) {
      packFiles.push({ name: dst, data });
      mappedCopper++;
    }
  }

  // 2) Extract splashes & refreshed real (>150B) textures present in client.jar
  let refreshedTextures = 0;
  for (const [entryName, entryMeta] of targetZip.entries) {
    if (entryName.endsWith('/')) continue;
    const isSplash = entryName === 'assets/minecraft/texts/splashes.txt';
    const isSharedVanillaTex = (
      entryName.startsWith('assets/minecraft/textures/block/')
      || entryName.startsWith('assets/minecraft/textures/item/')
      || entryName.startsWith('assets/minecraft/textures/painting/')
    ) && (entryName.endsWith('.png') || entryName.endsWith('.png.mcmeta'));

    if (isSplash) {
      const data = await extractZipEntry(targetZip, entryName);
      if (data && data.length > 0) packFiles.push({ name: entryName, data });
    } else if (isSharedVanillaTex && baseZip) {
      const baseMeta = baseZip.entries.get(entryName);
      if (baseMeta && baseMeta.crc !== entryMeta.crc) {
        const data = await extractZipEntry(targetZip, entryName);
        if (data && (!entryName.endsWith('.png') || data.length > 150)) {
          packFiles.push({ name: entryName, data });
          refreshedTextures++;
        }
      }
    }
  }

  // 3) Extract real high-res Title Screen panorama_*.png from target version's assetIndex
  if (targetMeta.assetIndex?.url) {
    try {
      const targetIdxKey = `mc/assets/indexes/${targetMeta.assetIndex.id}.json`;
      let targetIdxText = await getVfsText(targetIdxKey);
      if (!targetIdxText) {
        const idxBytes = await fetchBytesWithFallback(targetMeta.assetIndex.url, {
          localProxyAvailable,
          relayUrl,
          expectedSha1: targetMeta.assetIndex.sha1,
        });
        await putVfsFile(targetIdxKey, idxBytes);
        targetIdxText = new TextDecoder().decode(idxBytes);
      }
      const targetIdx = JSON.parse(targetIdxText);
      const objects = targetIdx.objects || {};
      for (const [assetName, meta] of Object.entries(objects)) {
        if (!assetName.startsWith('minecraft/textures/gui/title/background/panorama_')) continue;
        const relHash = `${meta.hash.slice(0, 2)}/${meta.hash}`;
        const objKey = `mc/assets/objects/${relHash}`;
        let bytes = await getVfsBytes(objKey);
        if (!bytes) {
          bytes = await fetchBytesWithFallback(`https://resources.download.minecraft.net/${relHash}`, {
            localProxyAvailable,
            relayUrl,
            assetName,
            assetVersionId: targetVersionId,
          }).catch(() => null);
          if (bytes) await putVfsFile(objKey, bytes);
        }
        if (bytes && bytes.length > 0) {
          packFiles.push({ name: `assets/${assetName}`, data: bytes });
          refreshedTextures++;
        }
      }
    } catch (err) {
      logFn(`Panorama update skipped (${err.message})`);
    }
  }

  onProgress(88, `Packaging Wasmcraft_Mojang_Update.zip (${mappedCopper} Copper textures + ${refreshedTextures} refreshed)...`);
  const zipBytes = await buildZip(packFiles, { compress: false });
  await putMinecraftFile('resourcepacks/Wasmcraft_Mojang_Update.zip', zipBytes);

  logFn(`Built Wasmcraft_Mojang_Update.zip from Mojang ${targetVersionId} (${packFiles.length} entries, ${(zipBytes.length / 1024).toFixed(1)} KB)`);
  onProgress(100, `Mojang ${targetVersionId} overlay applied!`);
  return { entriesCount: packFiles.length, mappedCopper, refreshedTextures, bytesLength: zipBytes.length };
}
