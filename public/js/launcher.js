/**
 * Wasmcraft Main Launcher & CheerpJ 5.1 Runtime Orchestrator
 */

import {
  BASE_PATH,
  appPath,
  clearVfsPrefix,
  configureRelayForWorker,
  deleteMinecraftFile,
  ensureCheerpJDir,
  ensureVfsServiceWorker,
  exportWorldZip,
  getMeta,
  getVfsStats,
  importUserFiles,
  importWorldZip,
  isCheerpJFsReady,
  listCheerpJDir,
  listMinecraftFiles,
  putMinecraftFile,
  readCheerpJFile,
  setMeta,
  syncStagedToCheerpJ,
  writeCheerpJFile,
} from './vfs.js';
import {
  CorsBlockedError,
  PINNED_VERSIONS,
  buildMojangUpdateOverlay,
  detectLocalProxy,
  detectRuntimeSpec,
  downloadVersionToVfs,
  fetchManifest,
} from './mojang.js';
import {
  CURATED_MODS,
  buildAddModsList,
  buildMergedFabricClasspath,
  ensureFabricLibrariesToVfs,
  ensureStarterMods,
  installModrinthProject,
  listInstalledModrinthMods,
  removeInstalledModrinthMod,
  searchModrinth,
} from './fabric.js';
import {
  DEFAULT_MS_CLIENT_ID,
  completeMicrosoftAuth,
  createOfflineAccount,
  loadSavedAccount,
  saveAccount,
  startMicrosoftDeviceCode,
} from './auth.js';

const STORAGE_KEYS = {
  SETTINGS: 'wasmcraft_settings_v1',
  RELAY_URL: 'wasmcraft_relay_url',
};

const DEFAULT_SETTINGS = {
  version: '1.21.6',
  showAllReleases: false,
  useFabric: true,
  enableBackport: true,
  enableOverlay: true,
  overlayTargetVersion: '26.2',
  renderer: 'gl3',
  wasmGC: true,
  maxFps: 30,
  renderDistance: 6,
  simulationDistance: 5,
  downloadAllAssets: false,
};

let state = {
  settings: { ...DEFAULT_SETTINGS },
  localProxyAvailable: false,
  relayUrl: '',
  manifest: null,
  account: createOfflineAccount('Player'),
  cheerpJBooted: false,
  launching: false,
  msAbortController: null,
  logs: [],
};

// ---------------------------------------------------------------------------
// DOM Helpers & Logging
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

let origConsoleLog = console.log.bind(console);

function appendLog(level, msg) {
  const line = `[${new Date().toLocaleTimeString()}] [${level}] ${msg}`;
  state.logs.push(line);
  if (state.logs.length > 600) state.logs.shift();
  const el = $('console-output');
  if (el) {
    el.textContent += line + '\n';
    el.scrollTop = el.scrollHeight;
  }
  if (level === 'OVERLAY' || level === 'BOOT') {
    origConsoleLog(`[${level}] ${msg}`);
  }
}

function hookBrowserConsoleForCheerpJ() {
  origConsoleLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origErr = console.error.bind(console);

  console.log = (...args) => {
    origConsoleLog(...args);
    appendLog('INFO', args.map(String).join(' '));
  };
  console.warn = (...args) => {
    origWarn(...args);
    appendLog('WARN', args.map(String).join(' '));
  };
  console.error = (...args) => {
    origErr(...args);
    appendLog('ERR', args.map(String).join(' '));
  };

  const origReqLock = Element.prototype.requestPointerLock;
  if (typeof origReqLock === 'function') {
    Element.prototype.requestPointerLock = function (...args) {
      try {
        const res = origReqLock.apply(this, args);
        if (res && typeof res.catch === 'function') res.catch(() => {});
        return res;
      } catch {
        return undefined;
      }
    };
  }
}

function setProgress(pct, text) {
  const wrap = $('launch-progress-wrap');
  const bar = $('launch-progress-bar');
  const label = $('launch-progress-text');
  if (wrap) wrap.classList.remove('hidden');
  if (bar) bar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
  if (label) label.textContent = text;
}

function setStatusBanner(msg, tone = 'info') {
  const el = $('launcher-alert');
  if (!el) return;
  if (!msg) {
    el.classList.add('hidden');
    return;
  }
  el.textContent = msg;
  el.dataset.tone = tone;
  el.classList.remove('hidden');
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
}

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (raw) state.settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    state.settings = { ...DEFAULT_SETTINGS };
  }
  state.relayUrl = localStorage.getItem(STORAGE_KEYS.RELAY_URL) || '';
}

function buildCheerpJLibraries(lwjglSeries, glDriver) {
  const libs = appPath('wasm-libs/');
  const glSo = glDriver === 'gl4es' ? `${libs}gl4es/libgl4es.so` : `${libs}gl3/libgl3.so`;
  if (lwjglSeries === 'lwjgl-3.2.2') {
    return {
      'liblwjgl32.so': `${libs}lwjgl-3.2.2/liblwjgl32.so`,
      'liblwjgl_opengl32.so': `${libs}lwjgl-3.2.2/liblwjgl_opengl32.so`,
      'liblwjgl_stb32.so': `${libs}lwjgl-3.2.2/liblwjgl_stb32.so`,
      'liblwjgl_tinyfd32.so': `${libs}lwjgl-3.2.2/liblwjgl_tinyfd32.so`,
      'libglfw32.so': `${libs}glfw/libglfw.so`,
      'libopenal32.so': `${libs}openal/libopenal.so`,
      'libfreetype.so': `${libs}freetype/libfreetype.so`,
      'libX11.so.6': `${libs}x11/libX11.so`,
      'libGL.so.1': glSo,
    };
  }
  return {
    'liblwjgl.so': `${libs}${lwjglSeries}/liblwjgl.so`,
    'liblwjgl_opengl.so': `${libs}${lwjglSeries}/liblwjgl_opengl.so`,
    'liblwjgl_stb.so': `${libs}${lwjglSeries}/liblwjgl_stb.so`,
    'liblwjgl_tinyfd.so': `${libs}${lwjglSeries}/liblwjgl_tinyfd.so`,
    'libglfw.so': `${libs}glfw/libglfw.so`,
    'libopenal.so': `${libs}openal/libopenal.so`,
    'libfreetype.so': `${libs}freetype/libfreetype.so`,
    'libX11.so.6': `${libs}x11/libX11.so`,
    'libGL.so.1': glSo,
  };
}

// ---------------------------------------------------------------------------
// UI Rendering & State Sync
// ---------------------------------------------------------------------------

function updateConnectionBadge() {
  const badge = $('conn-badge');
  const relayHint = $('static-mode-hint');
  if (state.localProxyAvailable) {
    badge.textContent = 'Local Proxy Active (Full Speed)';
    badge.dataset.mode = 'local';
    relayHint?.classList.add('hidden');
  } else if (state.relayUrl) {
    badge.textContent = 'Cloudflare Relay Connected';
    badge.dataset.mode = 'relay';
    relayHint?.classList.add('hidden');
  } else {
    badge.textContent = 'Static Browser Mode (Direct CORS)';
    badge.dataset.mode = 'static';
    relayHint?.classList.remove('hidden');
  }
}

function renderAccountUi() {
  const pill = $('account-pill');
  const badge = state.account.type === 'msa' ? 'Microsoft' : 'Offline';
  pill.textContent = `${state.account.username} · ${badge}`;
  $('offline-username-input').value = state.account.username;
  $('active-account-summary').textContent =
    `${state.account.username} (${state.account.type === 'msa' ? 'Microsoft Verified' : 'Offline'}) — UUID ${state.account.uuid}`;
}

function renderVersionSelect() {
  const sel = $('version-select');
  const cur = state.settings.version;
  sel.innerHTML = '';

  const pinnedIds = new Set(PINNED_VERSIONS.map((v) => v.id));
  for (const pv of PINNED_VERSIONS) {
    const opt = document.createElement('option');
    opt.value = pv.id;
    opt.textContent = pv.label;
    sel.appendChild(opt);
  }

  if (state.settings.showAllReleases && state.manifest?.versions) {
    const grp = document.createElement('optgroup');
    grp.label = 'All Official Mojang Releases (version_manifest_v2.json)';
    for (const v of state.manifest.versions) {
      if (v.type !== 'release' || pinnedIds.has(v.id)) continue;
      const opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = `${v.id} (Official Release)`;
      grp.appendChild(opt);
    }
    sel.appendChild(grp);
  }

  if (!Array.from(sel.options).some((o) => o.value === cur)) {
    const extra = document.createElement('option');
    extra.value = cur;
    extra.textContent = cur;
    sel.appendChild(extra);
  }
  sel.value = cur;
  updateVersionCardsVisibility();
}

function updateVersionCardsVisibility() {
  const ver = state.settings.version;
  const isBase1216 = ver === '1.21.6';
  const overlaySection = $('overlay-card');
  const backportRow = $('backport-mod-row');
  const verDesc = $('version-description');

  const meta = PINNED_VERSIONS.find((v) => v.id === ver);
  verDesc.textContent = meta
    ? meta.description
    : `Official Mojang ${ver} release fetched live from piston-meta.mojang.com.`;

  overlaySection.classList.toggle('hidden', !isBase1216);
  backportRow.classList.toggle('hidden', !(isBase1216 && state.settings.useFabric));
}

async function refreshModsList() {
  const container = $('installed-mods-list');
  const ver = state.settings.version;
  const modrinthMods = await listInstalledModrinthMods(ver);
  const customFiles = await listMinecraftFiles('mods');

  const rows = [];
  if (state.settings.useFabric) {
    rows.push({
      name: 'cheerpj-compat-1.0.0.jar',
      tag: 'Bundled Compatibility Shim',
      removable: false,
    });
    if (ver === '1.21.6' && state.settings.enableBackport) {
      rows.push({
        name: 'wasmcraft-backport-1.0.0.jar',
        tag: 'Built-In Mojang Copper Age Backport',
        removable: false,
      });
    }
  }
  for (const m of modrinthMods) {
    rows.push({
      name: m.fileName,
      tag: `Modrinth (${ver})`,
      removable: true,
      onRemove: async () => {
        await removeInstalledModrinthMod(m.key);
        await refreshModsList();
      },
    });
  }
  for (const f of customFiles) {
    rows.push({
      name: f,
      tag: '/files/.minecraft/mods',
      removable: true,
      onRemove: async () => {
        await deleteMinecraftFile(`mods/${f}`);
        await refreshModsList();
      },
    });
  }

  container.innerHTML = '';
  if (rows.length === 0) {
    container.innerHTML = '<div class="empty-msg">No mods staged (Fabric is turned off).</div>';
    return;
  }

  for (const r of rows) {
    const item = document.createElement('div');
    item.className = 'list-row';
    const left = document.createElement('div');
    left.innerHTML = `<div class="row-title">${escapeHtml(r.name)}</div><div class="row-sub">${escapeHtml(r.tag)}</div>`;
    item.appendChild(left);
    if (r.removable) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-danger btn-sm';
      btn.textContent = 'Remove';
      btn.onclick = r.onRemove;
      item.appendChild(btn);
    }
    container.appendChild(item);
  }
}

async function refreshStorageAndSaves() {
  const stats = await getVfsStats();
  $('vfs-stats').textContent = `${stats.count} cached VFS files · ${(stats.totalBytes / 1048576).toFixed(1)} MB`;

  const packs = await listMinecraftFiles('resourcepacks');
  const packsEl = $('resourcepacks-list');
  packsEl.innerHTML = packs.length === 0
    ? '<div class="empty-msg">No resource packs staged yet. Click "Build Mojang Update Pack" or drop a .zip pack.</div>'
    : packs.map((p) => `<div class="list-row"><div class="row-title">${escapeHtml(p)}</div><div class="row-sub">resourcepacks/</div></div>`).join('');

  const savesEl = $('worlds-list');
  if (!isCheerpJFsReady()) {
    savesEl.innerHTML = '<div class="empty-msg">Worlds live inside CheerpJ /files/.minecraft/saves (launch game first to list & export saves, or import a world .zip after booting).</div>';
    return;
  }
  const worlds = await listCheerpJDir('/files/.minecraft/saves');
  if (worlds.length === 0) {
    savesEl.innerHTML = '<div class="empty-msg">No singleplayer worlds saved yet.</div>';
    return;
  }
  savesEl.innerHTML = '';
  for (const w of worlds) {
    const row = document.createElement('div');
    row.className = 'list-row';
    const info = document.createElement('div');
    info.innerHTML = `<div class="row-title">${escapeHtml(w)}</div><div class="row-sub">/files/.minecraft/saves/${escapeHtml(w)}</div>`;
    const btn = document.createElement('button');
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = 'Export .zip';
    btn.onclick = async () => {
      try {
        btn.disabled = true;
        btn.textContent = 'Zipping...';
        const blob = await exportWorldZip(w);
        triggerDownload(blob, `${w}.zip`);
      } catch (err) {
        setStatusBanner(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Export .zip';
      }
    };
    row.appendChild(info);
    row.appendChild(btn);
    savesEl.appendChild(row);
  }
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

// ---------------------------------------------------------------------------
// Options.txt sync before Launch
// ---------------------------------------------------------------------------

async function prepareMinecraftOptionsTxt({ useFabric, overlayActive }) {
  const optsPath = '/files/.minecraft/options.txt';
  let map = new Map();

  const existing = await readCheerpJFile(optsPath);
  if (existing) {
    const text = new TextDecoder().decode(existing);
    for (const rawLine of text.split(/\r?\n/)) {
      const idx = rawLine.indexOf(':');
      if (idx > 0) {
        map.set(rawLine.slice(0, idx), rawLine.slice(idx + 1));
      }
    }
  }

  map.set('renderDistance', String(Math.max(4, Math.min(12, state.settings.renderDistance))));
  map.set('simulationDistance', String(Math.max(5, Math.min(12, state.settings.simulationDistance))));
  map.set('maxFps', String(state.settings.maxFps));
  if (!map.has('enableVsync')) map.set('enableVsync', 'true');
  if (!map.has('graphicsMode')) map.set('graphicsMode', '1');
  if (!map.has('ao')) map.set('ao', 'true');
  map.set('onboardAccessibility', 'false');
  map.set('pauseOnLostFocus', 'false');

  // Manage resourcePacks cleanly
  let rpList = ['vanilla'];
  try {
    const rawRp = map.get('resourcePacks');
    if (rawRp) {
      const parsed = JSON.parse(rawRp);
      if (Array.isArray(parsed) && parsed.length > 0) rpList = parsed;
    }
  } catch {
    rpList = ['vanilla'];
  }
  rpList = rpList.filter((p) => p !== 'file/Wasmcraft_Mojang_Update.zip');
  if (useFabric && !rpList.includes('fabric')) rpList.push('fabric');
  if (!useFabric) rpList = rpList.filter((p) => p !== 'fabric');
  if (overlayActive) rpList.push('file/Wasmcraft_Mojang_Update.zip');
  map.set('resourcePacks', JSON.stringify(rpList));

  const out = Array.from(map.entries()).map(([k, v]) => `${k}:${v}`).join('\n') + '\n';
  await writeCheerpJFile(optsPath, out);
}

// ---------------------------------------------------------------------------
// Launch Pipeline
// ---------------------------------------------------------------------------

function showCorsModal(corsErr) {
  const modal = $('cors-modal');
  const listEl = $('cors-missing-list');
  listEl.innerHTML = '';
  for (const item of corsErr.missingItems.slice(0, 12)) {
    const row = document.createElement('div');
    row.className = 'cors-item';
    row.innerHTML = `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${escapeHtml(item.path.split('/').pop())}</a> <span>(${escapeHtml(item.reason)})</span>`;
    listEl.appendChild(row);
  }
  if (corsErr.missingItems.length > 12) {
    const more = document.createElement('div');
    more.className = 'row-sub';
    more.textContent = `...and ${corsErr.missingItems.length - 12} more files.`;
    listEl.appendChild(more);
  }
  modal.classList.remove('hidden');
}

async function ensureOverlayReady() {
  const ver = state.settings.version;
  if (ver !== '1.21.6' || !state.settings.enableOverlay) return false;
  if (!state.manifest) {
    state.manifest = await fetchManifest({
      localProxyAvailable: state.localProxyAvailable,
      relayUrl: state.relayUrl,
    });
  }
  let target = state.settings.overlayTargetVersion || '26.2';
  if (target === 'latest') {
    target = state.manifest.latest?.release || '26.2';
  }
  await buildMojangUpdateOverlay({
    targetVersionId: target,
    manifest: state.manifest,
    localProxyAvailable: state.localProxyAvailable,
    relayUrl: state.relayUrl,
    onProgress: (pct, msg) => setProgress(50 + Math.round(pct * 0.2), `[Overlay] ${msg}`),
    logFn: (m) => appendLog('OVERLAY', m),
  });
  return true;
}

async function launchMinecraft() {
  if (state.launching) return;
  if (state.cheerpJBooted) {
    if (confirm('CheerpJ WebAssembly JVM is already initialized in this tab. Reload page cleanly to launch with the current configuration?')) {
      location.reload();
    }
    return;
  }

  state.launching = true;
  const playBtn = $('play-btn');
  playBtn.disabled = true;
  setStatusBanner('');

  try {
    await ensureVfsServiceWorker();
    await configureRelayForWorker(state.localProxyAvailable, state.relayUrl);

    if (!state.manifest) {
      setProgress(2, 'Connecting to Mojang version manifest...');
      state.manifest = await fetchManifest({
        localProxyAvailable: state.localProxyAvailable,
        relayUrl: state.relayUrl,
      });
    }

    const ver = state.settings.version;
    const mcRes = await downloadVersionToVfs(ver, state.manifest, {
      localProxyAvailable: state.localProxyAvailable,
      relayUrl: state.relayUrl,
      downloadAllAssets: state.settings.downloadAllAssets,
      onProgress: (pct, msg) => setProgress(Math.round(pct * 0.5), msg),
      logFn: (m) => appendLog('MOJANG', m),
    });

    const overlayActive = await ensureOverlayReady();

    let useFabric = state.settings.useFabric;
    let fabricRes = null;
    let addMods = [];

    if (useFabric) {
      try {
        setProgress(72, `Setting up Fabric Loader for Minecraft ${ver}...`);
        fabricRes = await ensureFabricLibrariesToVfs(
          ver,
          (pct, msg) => setProgress(72 + Math.round(pct * 0.12), msg),
          (m) => appendLog('FABRIC', m)
        );

        const seedKey = `starterModsSeeded_${ver}`;
        if (!(await getMeta(seedKey))) {
          setProgress(85, 'Installing starter Fabric mods from Modrinth...');
          await ensureStarterMods(ver, (m) => appendLog('MODRINTH', m));
          await setMeta(seedKey, true);
        }

        const modrinthMods = await listInstalledModrinthMods(ver);
        addMods = buildAddModsList({
          mcVersion: ver,
          enableBackport: state.settings.enableBackport,
          modrinthMods,
        });
      } catch (err) {
        appendLog('WARN', `Fabric setup issue (${err.message}); launching Vanilla instead? Abort to inspect.`);
        throw err;
      }
    }

    if (typeof globalThis.cheerpjInit !== 'function') {
      throw new Error('CheerpJ 5.1 loader script did not finish loading from https://cjrtnc.leaningtech.com/5.1/loader.js');
    }

    const { runtimeSpec, libs, clientKey } = mcRes;
    const javaProperties = [
      'org.lwjgl.system.allocator=system',
      'org.lwjgl.util.NoChecks=true',
      'io.netty.noNative=true',
      'user.dir=/files/.minecraft',
    ];

    let targetMain;
    let fullCp;
    let appArgs;

    const mcArgs = [
      '--username', state.account.username,
      '--version', ver,
      '--gameDir', '/files/.minecraft',
      '--assetsDir', appPath('vfs/mc/assets'),
      '--assetIndex', runtimeSpec.assetIndexId,
      '--uuid', state.account.uuid,
      '--accessToken', state.account.accessToken || '0',
      '--userType', state.account.userType || 'legacy',
      '--versionType', 'release',
    ];

    if (useFabric && fabricRes) {
      javaProperties.push(`fabric.addMods=${addMods.join(':')}`);
      targetMain = fabricRes.profile.mainClass;
      fullCp = buildMergedFabricClasspath({
        fabricLibs: fabricRes.libs,
        mcLibs: libs,
        clientKey,
      }).join(':');
      appArgs = mcArgs;
    } else {
      javaProperties.push(`cheerpj.app.classpath=${appPath('vfs/' + clientKey)}`);
      targetMain = 'CheerpJBootstrap';
      fullCp = [
        ...libs.map((l) => appPath(`vfs/mc/libraries/${l.path}`)),
        appPath('shims/bootstrap.jar'),
      ].join(':');
      appArgs = [runtimeSpec.mainClass, ...mcArgs];
    }

    setProgress(90, `Booting CheerpJ 5.1 (Java ${runtimeSpec.javaVersion}, ${runtimeSpec.lwjglSeries}, ${state.settings.renderer})...`);
    appendLog('JVM', `Init Java ${runtimeSpec.javaVersion} | wasmGC=${state.settings.wasmGC} | LWJGL=${runtimeSpec.lwjglSeries} | GL=${state.settings.renderer}`);

    await globalThis.cheerpjInit({
      version: runtimeSpec.javaVersion,
      wasmGC: Boolean(state.settings.wasmGC),
      enableX11: true,
      javaProperties,
      libraries: buildCheerpJLibraries(runtimeSpec.lwjglSeries, state.settings.renderer),
    });
    state.cheerpJBooted = true;

    setProgress(94, 'Preparing /files/.minecraft directory, mods & resource packs...');
    for (const d of [
      '/files/.minecraft',
      '/files/.minecraft/logs',
      '/files/.minecraft/mods',
      '/files/.minecraft/resourcepacks',
      '/files/.minecraft/saves',
    ]) {
      await ensureCheerpJDir(d);
    }
    await syncStagedToCheerpJ();
    await prepareMinecraftOptionsTxt({ useFabric, overlayActive });

    // Switch to full Game Stage cleanly before measuring container dimensions
    $('launcher-view').classList.add('hidden');
    $('stage-view').classList.remove('hidden');
    $('stage-badge').textContent = `Minecraft ${ver}${useFabric ? ' (Fabric)' : ''}${ver === '1.21.6' && overlayActive ? ' + Mojang Overlay' : ''}`;

    const displayEl = $('display');
    const rect = displayEl.getBoundingClientRect();
    const w = Math.max(854, Math.floor(rect.width || 1280));
    const h = Math.max(480, Math.floor(rect.height || 720));

    await globalThis.cheerpjCreateDisplay(-1, -1, displayEl);
    await refreshStorageAndSaves();

    appendLog('BOOT', `Starting ${targetMain} (${w}x${h}) as ${state.account.username}`);
    const exitCode = await globalThis.cheerpjRunMain(
      targetMain,
      fullCp,
      ...appArgs,
      '--width', String(w),
      '--height', String(h)
    );
    appendLog('JVM', `Minecraft exited with code ${exitCode}`);
    $('stage-badge').textContent = `Minecraft Exited (${exitCode})`;
  } catch (err) {
    console.error(err);
    appendLog('ERROR', err.message || String(err));
    if (err instanceof CorsBlockedError) {
      showCorsModal(err);
    }
    setStatusBanner(err.message || String(err), 'error');
  } finally {
    state.launching = false;
    playBtn.disabled = false;
  }
}

// ---------------------------------------------------------------------------
// Wire Event Listeners & Init
// ---------------------------------------------------------------------------

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((p) => {
    p.classList.toggle('hidden', p.dataset.panel !== tabName);
  });
}

async function handleModrinthSearch() {
  const q = $('modrinth-query').value.trim();
  const resEl = $('modrinth-results');
  resEl.innerHTML = '<div class="empty-msg">Searching Modrinth...</div>';
  try {
    const data = await searchModrinth(q, state.settings.version);
    const hits = data.hits || [];
    if (hits.length === 0) {
      resEl.innerHTML = `<div class="empty-msg">No Fabric mods found matching "${escapeHtml(q)}" for ${escapeHtml(state.settings.version)}.</div>`;
      return;
    }
    resEl.innerHTML = '';
    for (const hit of hits) {
      const card = document.createElement('div');
      card.className = 'modrinth-card';
      const meta = document.createElement('div');
      meta.className = 'modrinth-meta';
      meta.innerHTML = `
        <div class="row-title">${escapeHtml(hit.title)} <span class="pill-mini">${hit.downloads.toLocaleString()} dl</span></div>
        <div class="row-sub">${escapeHtml(hit.description || '')}</div>
      `;
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary btn-sm';
      btn.textContent = 'Install';
      btn.onclick = async () => {
        btn.disabled = true;
        btn.textContent = 'Installing...';
        try {
          const added = await installModrinthProject(hit.project_id, state.settings.version, {
            logFn: (m) => appendLog('MODRINTH', m),
          });
          btn.textContent = `Installed (${added.length})`;
          await refreshModsList();
        } catch (err) {
          btn.textContent = 'Failed';
          setStatusBanner(err.message, 'error');
        }
      };
      card.appendChild(meta);
      card.appendChild(btn);
      resEl.appendChild(card);
    }
  } catch (err) {
    resEl.innerHTML = `<div class="empty-msg">Search failed: ${escapeHtml(err.message)}</div>`;
  }
}

function renderCuratedMods() {
  const el = $('curated-mods-row');
  el.innerHTML = '';
  for (const mod of CURATED_MODS) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = `+ ${mod.name}`;
    btn.title = mod.summary;
    btn.onclick = async () => {
      btn.disabled = true;
      btn.textContent = `Installing ${mod.name}...`;
      try {
        await installModrinthProject(mod.projectId, state.settings.version, {
          logFn: (m) => appendLog('MODRINTH', m),
        });
        btn.textContent = `✓ ${mod.name}`;
        await refreshModsList();
      } catch (err) {
        btn.textContent = mod.name;
        setStatusBanner(err.message, 'error');
      } finally {
        btn.disabled = false;
      }
    };
    el.appendChild(btn);
  }
}

function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Play & Settings controls
  $('play-btn').addEventListener('click', launchMinecraft);

  $('version-select').addEventListener('change', async (e) => {
    state.settings.version = e.target.value;
    saveSettings();
    updateVersionCardsVisibility();
    await refreshModsList();
  });

  $('all-releases-toggle').addEventListener('change', async (e) => {
    state.settings.showAllReleases = e.target.checked;
    saveSettings();
    if (e.target.checked && !state.manifest) {
      state.manifest = await fetchManifest({
        localProxyAvailable: state.localProxyAvailable,
        relayUrl: state.relayUrl,
      }).catch(() => null);
    }
    renderVersionSelect();
  });

  $('fabric-toggle').addEventListener('change', async (e) => {
    state.settings.useFabric = e.target.checked;
    saveSettings();
    updateVersionCardsVisibility();
    await refreshModsList();
  });

  $('backport-toggle').addEventListener('change', async (e) => {
    state.settings.enableBackport = e.target.checked;
    saveSettings();
    await refreshModsList();
  });

  $('overlay-toggle').addEventListener('change', (e) => {
    state.settings.enableOverlay = e.target.checked;
    saveSettings();
  });

  $('overlay-target-select').addEventListener('change', (e) => {
    state.settings.overlayTargetVersion = e.target.value;
    saveSettings();
  });

  $('build-overlay-btn').addEventListener('click', async () => {
    try {
      setStatusBanner('');
      if (!state.manifest) {
        state.manifest = await fetchManifest({
          localProxyAvailable: state.localProxyAvailable,
          relayUrl: state.relayUrl,
        });
      }
      const res = await buildMojangUpdateOverlay({
        targetVersionId: state.settings.overlayTargetVersion === 'latest'
          ? (state.manifest.latest?.release || '26.2')
          : state.settings.overlayTargetVersion,
        manifest: state.manifest,
        localProxyAvailable: state.localProxyAvailable,
        relayUrl: state.relayUrl,
        onProgress: setProgress,
        logFn: (m) => appendLog('OVERLAY', m),
      });
      setStatusBanner(
        `Built Wasmcraft_Mojang_Update.zip (${res.mappedCopper} Copper Age textures + ${res.refreshedTextures} refreshed assets)!`,
        'success'
      );
      await refreshStorageAndSaves();
    } catch (err) {
      setStatusBanner(err.message, 'error');
    }
  });

  $('renderer-select').addEventListener('change', (e) => {
    state.settings.renderer = e.target.value;
    saveSettings();
  });
  $('wasmgc-toggle').addEventListener('change', (e) => {
    state.settings.wasmGC = e.target.checked;
    saveSettings();
  });
  $('fps-select').addEventListener('change', (e) => {
    state.settings.maxFps = parseInt(e.target.value, 10) || 30;
    saveSettings();
  });
  $('render-dist-input').addEventListener('change', (e) => {
    state.settings.renderDistance = Math.max(4, Math.min(12, parseInt(e.target.value, 10) || 6));
    e.target.value = state.settings.renderDistance;
    saveSettings();
  });
  $('sim-dist-input').addEventListener('change', (e) => {
    state.settings.simulationDistance = Math.max(5, Math.min(12, parseInt(e.target.value, 10) || 5));
    e.target.value = state.settings.simulationDistance;
    saveSettings();
  });
  $('all-assets-toggle').addEventListener('change', (e) => {
    state.settings.downloadAllAssets = e.target.checked;
    saveSettings();
  });

  // Mods tab
  $('modrinth-search-btn').addEventListener('click', handleModrinthSearch);
  $('modrinth-query').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleModrinthSearch();
  });
  $('mod-file-input').addEventListener('change', async (e) => {
    if (e.target.files?.length) {
      const res = await importUserFiles(e.target.files, (m) => appendLog('IMPORT', m));
      setStatusBanner(`Imported ${res.importedMods} mod(s), ${res.importedPacks} pack(s), ${res.importedVfs} VFS file(s).`, 'success');
      await refreshModsList();
      await refreshStorageAndSaves();
    }
  });

  // Account tab
  $('save-offline-btn').addEventListener('click', async () => {
    state.account = createOfflineAccount($('offline-username-input').value);
    await saveAccount(state.account);
    renderAccountUi();
    setStatusBanner(`Active offline profile updated to ${state.account.username}`, 'success');
  });

  $('msa-login-btn').addEventListener('click', async () => {
    const box = $('msa-device-box');
    const codeEl = $('msa-user-code');
    const linkEl = $('msa-verify-link');
    const statEl = $('msa-status-text');
    const btn = $('msa-login-btn');
    try {
      btn.disabled = true;
      state.msAbortController?.abort();
      state.msAbortController = new AbortController();
      const clientId = $('msa-client-id-input').value.trim() || DEFAULT_MS_CLIENT_ID;

      const session = await startMicrosoftDeviceCode({
        clientId,
        localProxyAvailable: state.localProxyAvailable,
        relayUrl: state.relayUrl,
      });
      codeEl.textContent = session.userCode;
      linkEl.href = session.verificationUri;
      linkEl.textContent = session.verificationUri;
      box.classList.remove('hidden');

      const acct = await completeMicrosoftAuth(session, {
        localProxyAvailable: state.localProxyAvailable,
        relayUrl: state.relayUrl,
        signal: state.msAbortController.signal,
        onStatus: (m) => { statEl.textContent = m; },
      });
      state.account = acct;
      renderAccountUi();
      statEl.textContent = `Signed in as ${acct.username}!`;
      setStatusBanner(`Signed in with Microsoft account ${acct.username}`, 'success');
    } catch (err) {
      statEl.textContent = `Error: ${err.message}`;
      setStatusBanner(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('msa-cancel-btn').addEventListener('click', () => {
    state.msAbortController?.abort();
    $('msa-device-box').classList.add('hidden');
  });

  // Saves / Import tab
  $('import-world-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const n = await importWorldZip(file);
      setStatusBanner(`Imported ${n} files into /files/.minecraft/saves/`, 'success');
      await refreshStorageAndSaves();
    } catch (err) {
      setStatusBanner(err.message, 'error');
    }
  });

  $('import-mc-folder-input').addEventListener('change', async (e) => {
    if (e.target.files?.length) {
      const res = await importUserFiles(e.target.files, (m) => appendLog('IMPORT', m));
      setStatusBanner(`Imported ${res.importedVfs} VFS JAR/asset file(s), ${res.importedMods} mod(s), ${res.importedPacks} pack(s).`, 'success');
      await refreshModsList();
      await refreshStorageAndSaves();
    }
  });

  $('clear-vfs-btn').addEventListener('click', async () => {
    if (confirm('Clear cached Mojang JARs, libraries & assets from browser IndexedDB?')) {
      const count = await clearVfsPrefix('mc/');
      setStatusBanner(`Cleared ${count} cached VFS items.`, 'info');
      await refreshStorageAndSaves();
    }
  });

  // Relay Settings
  const saveRelayHandler = async (inputEl) => {
    state.relayUrl = inputEl.value.trim();
    localStorage.setItem(STORAGE_KEYS.RELAY_URL, state.relayUrl);
    $('relay-url-input').value = state.relayUrl;
    $('cors-relay-input').value = state.relayUrl;
    await configureRelayForWorker(state.localProxyAvailable, state.relayUrl);
    updateConnectionBadge();
    setStatusBanner(state.relayUrl ? `Saved Relay URL: ${state.relayUrl}` : 'Cleared Relay URL.', 'success');
  };
  $('save-relay-btn').addEventListener('click', () => saveRelayHandler($('relay-url-input')));
  $('cors-save-retry-btn').addEventListener('click', async () => {
    await saveRelayHandler($('cors-relay-input'));
    $('cors-modal').classList.add('hidden');
    launchMinecraft();
  });
  $('cors-close-btn').addEventListener('click', () => $('cors-modal').classList.add('hidden'));
  $('open-relay-tab-btn').addEventListener('click', () => switchTab('relay'));

  $('copy-worker-btn').addEventListener('click', async () => {
    try {
      const workerSrc = await (await fetch(`${BASE_PATH}cloudflare-worker.js`)).text().catch(() => '');
      if (workerSrc) {
        await navigator.clipboard.writeText(workerSrc);
        setStatusBanner('Copied cloudflare-worker.js to clipboard!', 'success');
      } else {
        setStatusBanner('Inspect cloudflare-worker.js in the Wasmcraft GitHub repo to copy.', 'info');
      }
    } catch {
      setStatusBanner('Could not access clipboard automatically.', 'error');
    }
  });

  // Stage Controls & Console Drawer
  $('fullscreen-btn').addEventListener('click', () => {
    const stage = $('stage-view');
    if (!document.fullscreenElement) stage.requestFullscreen?.().catch(() => {});
    else document.exitFullscreen?.().catch(() => {});
  });
  $('toggle-console-btn').addEventListener('click', () => {
    $('console-drawer').classList.toggle('hidden');
  });
  $('close-console-btn').addEventListener('click', () => {
    $('console-drawer').classList.add('hidden');
  });
  $('clear-console-btn').addEventListener('click', () => {
    state.logs = [];
    $('console-output').textContent = '';
  });
  $('copy-console-btn').addEventListener('click', () => {
    navigator.clipboard?.writeText(state.logs.join('\n')).catch(() => {});
  });
  $('exit-stage-btn').addEventListener('click', () => {
    location.reload();
  });
}

async function init() {
  hookBrowserConsoleForCheerpJ();
  loadSettings();
  bindEvents();

  // Restore control values
  $('all-releases-toggle').checked = state.settings.showAllReleases;
  $('fabric-toggle').checked = state.settings.useFabric;
  $('backport-toggle').checked = state.settings.enableBackport;
  $('overlay-toggle').checked = state.settings.enableOverlay;
  $('overlay-target-select').value = state.settings.overlayTargetVersion;
  $('renderer-select').value = state.settings.renderer;
  $('wasmgc-toggle').checked = state.settings.wasmGC;
  $('fps-select').value = String(state.settings.maxFps);
  $('render-dist-input').value = String(state.settings.renderDistance);
  $('sim-dist-input').value = String(state.settings.simulationDistance);
  $('all-assets-toggle').checked = state.settings.downloadAllAssets;
  $('relay-url-input').value = state.relayUrl;
  $('cors-relay-input').value = state.relayUrl;

  const savedAccount = await loadSavedAccount();
  if (savedAccount) state.account = savedAccount;
  renderAccountUi();

  try {
    await ensureVfsServiceWorker();
    appendLog('VFS', 'Service Worker VFS registered cleanly.');
  } catch (err) {
    appendLog('WARN', `Service Worker notice: ${err.message}`);
  }

  state.localProxyAvailable = await detectLocalProxy();
  await configureRelayForWorker(state.localProxyAvailable, state.relayUrl);
  updateConnectionBadge();

  renderCuratedMods();
  renderVersionSelect();
  await refreshModsList();
  await refreshStorageAndSaves();

  // Background fetch manifest for fast play click
  fetchManifest({
    localProxyAvailable: state.localProxyAvailable,
    relayUrl: state.relayUrl,
  })
    .then((m) => {
      state.manifest = m;
      renderVersionSelect();
    })
    .catch((e) => appendLog('WARN', `Manifest preload note: ${e.message}`));
}

init();
