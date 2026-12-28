/**
 * Wasmcraft Fabric Loader, ASM Deduplication, Mod Manager & Modrinth Integration
 *
 * Uses official Fabric Meta & Maven endpoints (CORS *):
 *  - https://meta.fabricmc.net/v2/versions/loader/<mcVersion>
 *  - https://maven.fabricmc.net/
 *  - https://api.modrinth.com/v2/
 *  - https://cdn.modrinth.com/
 */

import {
  BASE_PATH,
  appPath,
  deleteVfsFile,
  getVfsText,
  hasVfsFile,
  listVfsKeys,
  putVfsFile,
} from './vfs.js';

export const FABRIC_META_BASE = 'https://meta.fabricmc.net/v2';
export const MODRINTH_API_BASE = 'https://api.modrinth.com/v2';

export const CURATED_MODS = [
  {
    projectId: 'P7dR8mSH',
    name: 'Fabric API',
    summary: 'Core hooks & registries required by almost all Fabric mods (including Wasmcraft Copper Backport).',
    required: true,
  },
  {
    projectId: 'mOgUt4GM',
    name: 'Mod Menu',
    summary: 'Adds the Mods list button on the Minecraft title screen & pause menu.',
    required: false,
  },
  {
    projectId: 'EsAfCjCV',
    name: 'AppleSkin',
    summary: 'Displays food saturation & exhaustion overlays cleanly on your HUD.',
    required: false,
  },
];

export function mavenCoordToPath(coord) {
  const parts = coord.split(':');
  const [group, artifact, version] = parts;
  const classifier = parts[3] ? `-${parts[3]}` : '';
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${artifact}-${version}${classifier}.jar`;
}

export async function fetchFabricLoaderVersions(mcVersion) {
  const cacheKey = `fabric/loaders_${mcVersion}.json`;
  try {
    const res = await fetch(`${FABRIC_META_BASE}/versions/loader/${encodeURIComponent(mcVersion)}`);
    if (res.ok) {
      const text = await res.text();
      await putVfsFile(cacheKey, new TextEncoder().encode(text));
      return JSON.parse(text);
    }
  } catch {
    // Fall back to VFS cache
  }
  const cached = await getVfsText(cacheKey);
  if (cached) return JSON.parse(cached);
  throw new Error(`Fabric Loader metadata unavailable for Minecraft ${mcVersion}`);
}

export async function fetchFabricProfile(mcVersion, loaderVersion) {
  const cacheKey = `fabric/profile_${mcVersion}_${loaderVersion}.json`;
  const cached = await getVfsText(cacheKey);
  if (cached) return JSON.parse(cached);

  const url = `${FABRIC_META_BASE}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderVersion)}/profile/json`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching Fabric profile ${mcVersion}/${loaderVersion}`);
  const text = await res.text();
  await putVfsFile(cacheKey, new TextEncoder().encode(text));
  return JSON.parse(text);
}

/**
 * Ensures Fabric Loader + ASM + Intermediary + Sponge Mixin JARs are cached in VFS.
 */
export async function ensureFabricLibrariesToVfs(mcVersion, onProgress = () => {}, logFn = () => {}) {
  onProgress(5, `Fetching Fabric Loader versions for ${mcVersion}...`);
  const loaders = await fetchFabricLoaderVersions(mcVersion);
  if (!Array.isArray(loaders) || loaders.length === 0) {
    throw new Error(`No Fabric Loader builds found for Minecraft ${mcVersion}`);
  }
  const preferred = loaders.find((l) => l.loader?.stable) || loaders[0];
  const loaderVersion = preferred.loader.version;

  const profile = await fetchFabricProfile(mcVersion, loaderVersion);
  const libs = [];

  for (const lib of profile.libraries || []) {
    const path = mavenCoordToPath(lib.name);
    const baseUrl = (lib.url || 'https://maven.fabricmc.net/').replace(/\/?$/, '/');
    const url = `${baseUrl}${path}`;
    libs.push({ name: lib.name, path, url });
  }

  let done = 0;
  for (const lib of libs) {
    const vfsKey = `mc/libraries/${lib.path}`;
    if (!(await hasVfsFile(vfsKey))) {
      logFn(`Downloading Fabric lib ${lib.name}`);
      const res = await fetch(lib.url);
      if (!res.ok) throw new Error(`Failed to fetch Fabric lib ${lib.url} (HTTP ${res.status})`);
      const ab = await res.arrayBuffer();
      await putVfsFile(vfsKey, new Uint8Array(ab));
    }
    done++;
    onProgress(10 + Math.round((done / libs.length) * 85), `Fabric lib (${done}/${libs.length}): ${lib.name}`);
  }

  onProgress(100, `Fabric Loader ${loaderVersion} ready for ${mcVersion}`);
  return { loaderVersion, profile, libs };
}

/**
 * Merges Fabric libraries cleanly before MC libraries and removes duplicate
 * org.ow2.asm:asm entries from MC libraries so Fabric Loader boots without ASM conflicts.
 */
export function buildMergedFabricClasspath({ fabricLibs, mcLibs, clientKey }) {
  const seenCoords = new Set();
  const cpEntries = [];

  for (const lib of fabricLibs) {
    const ga = lib.name.split(':').slice(0, 2).join(':');
    seenCoords.add(ga);
    cpEntries.push(appPath(`vfs/mc/libraries/${lib.path}`));
  }

  for (const lib of mcLibs) {
    const path = lib.path;
    if (path.includes('/org/ow2/asm/')) continue;
    const ga = (lib.name || '').split(':').slice(0, 2).join(':');
    if (ga && seenCoords.has(ga)) continue;
    cpEntries.push(appPath(`vfs/mc/libraries/${path}`));
  }

  cpEntries.push(appPath(`vfs/${clientKey}`));
  return cpEntries;
}

/**
 * Modrinth Search & Download Helpers (CORS *)
 */
export async function searchModrinth(query, mcVersion) {
  const facets = JSON.stringify([
    ['categories:fabric'],
    [`versions:${mcVersion}`],
    ['project_type:mod'],
  ]);
  const url = `${MODRINTH_API_BASE}/search?query=${encodeURIComponent(query || '')}&facets=${encodeURIComponent(facets)}&limit=12`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Modrinth search HTTP ${res.status}`);
  return res.json();
}

export async function getModrinthCompatibleVersion(projectId, mcVersion) {
  const loaders = encodeURIComponent(JSON.stringify(['fabric']));
  const versions = encodeURIComponent(JSON.stringify([mcVersion]));
  const url = `${MODRINTH_API_BASE}/project/${encodeURIComponent(projectId)}/version?loaders=${loaders}&game_versions=${versions}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Modrinth version HTTP ${res.status}`);
  const list = await res.json();
  if (!Array.isArray(list) || list.length === 0) return null;
  const preferred = list.find((v) => v.version_type === 'release') || list[0];
  const file = preferred.files?.find((f) => f.primary) || preferred.files?.[0];
  if (!file) return null;
  return { version: preferred, file };
}

export function modVfsKey(mcVersion, fileName) {
  return `mc/mods/${mcVersion}/${fileName}`;
}

export async function listInstalledModrinthMods(mcVersion) {
  const prefix = `mc/mods/${mcVersion}/`;
  const keys = await listVfsKeys(prefix);
  return keys.map((k) => ({
    key: k,
    fileName: k.slice(prefix.length),
    appUri: appPath(`vfs/${k}`),
  }));
}

export async function removeInstalledModrinthMod(vfsKey) {
  await deleteVfsFile(vfsKey);
}

export async function installModrinthProject(projectId, mcVersion, {
  installDeps = true,
  visited = new Set(),
  logFn = () => {},
} = {}) {
  if (visited.has(projectId)) return [];
  visited.add(projectId);

  const match = await getModrinthCompatibleVersion(projectId, mcVersion);
  if (!match) {
    throw new Error(`No Fabric build of project "${projectId}" supports Minecraft ${mcVersion}`);
  }

  const installed = [];

  if (installDeps && Array.isArray(match.version.dependencies)) {
    for (const dep of match.version.dependencies) {
      if (dep.dependency_type === 'required' && dep.project_id) {
        const sub = await installModrinthProject(dep.project_id, mcVersion, {
          installDeps: true,
          visited,
          logFn,
        });
        installed.push(...sub);
      }
    }
  }

  const key = modVfsKey(mcVersion, match.file.filename);
  if (!(await hasVfsFile(key))) {
    logFn(`Downloading ${match.file.filename} (${(match.file.size / 1024).toFixed(0)} KB) from Modrinth CDN...`);
    const res = await fetch(match.file.url);
    if (!res.ok) throw new Error(`Modrinth CDN HTTP ${res.status} for ${match.file.filename}`);
    const ab = await res.arrayBuffer();
    await putVfsFile(key, new Uint8Array(ab));
  }

  installed.push({ key, fileName: match.file.filename, versionNumber: match.version.version_number });
  return installed;
}

/**
 * Ensures baseline curated mods for 1.21.6 (Fabric API + optional ModMenu/AppleSkin)
 */
export async function ensureStarterMods(mcVersion, logFn = () => {}) {
  await installModrinthProject('P7dR8mSH', mcVersion, { logFn }).catch((e) => logFn(`Fabric API note: ${e.message}`));
  if (mcVersion === '1.21.6') {
    await installModrinthProject('mOgUt4GM', mcVersion, { logFn }).catch(() => {});
    await installModrinthProject('EsAfCjCV', mcVersion, { logFn }).catch(() => {});
  }
}

export function buildAddModsList({ mcVersion, enableBackport = true, modrinthMods = [] }) {
  const mods = [appPath('shims/cheerpj-compat-1.0.0.jar')];
  if (mcVersion === '1.21.6' && enableBackport) {
    mods.push(appPath('shims/wasmcraft-backport-1.0.0.jar'));
  }
  for (const m of modrinthMods) {
    mods.push(m.appUri || appPath(`vfs/${m.key}`));
  }
  return Array.from(new Set(mods));
}

export { BASE_PATH };
