# Wasmcraft

**Real Minecraft: Java Edition running natively in your browser via CheerpJ 5.1 WebAssembly + WebGL 2 (`libgl3.so`) — downloading official game files directly from Mojang servers, with full Fabric mod support and an EaglerCraft-style Mojang Update Backport onto Minecraft 1.21.6.**

## Highlights

- **Real Java Edition (No Voxel Clone):** Executes the genuine Minecraft client JAR in WebAssembly via **CheerpJ 5.1** (`wasmGC` + OpenGL 3.3 → WebGL 2 via `cheerpj-wasm-libs/gl3/libgl3.so`), preserving authentic modern lighting, shaders, and world generation.
- **Official Mojang Server Downloads (EULA Compliant):** Zero copyrighted Mojang assets or JARs are stored in this repository. Wasmcraft fetches `version_manifest_v2.json`, `client.jar`, libraries, and game assets live at runtime into your browser's IndexedDB Virtual File System (`wasmcraft-vfs`).
- **Two Modes to Play Newer Updates:**
  1. **1.21.6 Base + Live Mojang Update Backport (Default):** Runs fast `1.21.6` with Fabric Loader + `wasmcraft-backport` (backporting Copper Tools, Copper Nugget, Copper Lantern, Copper Chain, Copper Bars, and Copper Torch) and dynamically extracts updated official Copper Age textures, animations, title panorama, and splashes from Mojang's latest `client.jar` (`26.2` / `1.21.11` / latest) into `/files/.minecraft/resourcepacks/Wasmcraft_Mojang_Update.zip`.
  2. **Official Multi-Version Switcher:** Switch directly to `1.21.11`, `26.2` (CheerpJ Java 25 + LWJGL 3.4.1), or any official Mojang release with automatic Java runtime & native `.so` selection.
- **Fabric & Modrinth Support:** Fetches Fabric Loader directly from `meta.fabricmc.net` & `maven.fabricmc.net`, deduplicates ASM automatically, bundles `cheerpj-compat` (preventing JVM JFR crashes in WebAssembly), searches & installs mods directly from **Modrinth**, and supports `.jar` mod drag-and-drop.
- **Offline + Microsoft Account Login:** Play immediately offline or authenticate with your Microsoft account (OAuth 2.0 Device Code → Xbox Live → XSTS → Minecraft Java Profile via proxy/relay).
- **Persistent World Saves:** Full `/files/.minecraft/saves` persistence in IndexedDB plus 1-click `.zip` world import and export.

## Quick Start (Local Development)

Requires Node.js >= 18 and a modern browser supporting WebAssembly GC & WebGL 2 (Chrome 137+, Firefox 153+, Safari 27+).

```bash
npm start
```

Open `http://localhost:3000` in your browser. Running locally enables `/api/mojang-proxy` with local disk caching and seamless CORS forwarding for all Mojang libraries, sound assets, and Microsoft login endpoints.

## Static Hosting on GitHub Pages

1. On GitHub Pages, browsers download everything directly with zero relay required:
   - Official manifests, `client.jar`, & mappings (`piston-meta.mojang.com`, `piston-data.mojang.com`)
   - Third-party & `com.mojang:*` libraries (`maven.neoforged.net`, `repo.spongepowered.org`, SHA-1 verified against Mojang JSONs)
   - Assets, icons, panoramas & on-demand audio (`assets.mcasset.cloud`)
   - Fabric Loader & Modrinth mods (`meta.fabricmc.net`, `maven.fabricmc.net`, `api.modrinth.com`, `cdn.modrinth.com`)
2. An optional 1-file Cloudflare Worker ([`cloudflare-worker.js`](./cloudflare-worker.js)) is only needed if you want to use **Microsoft Account Sign-In** (whose OAuth endpoints do not send CORS headers) or as an extra fallback relay in **Wasmcraft → GitHub Pages & Relay**.

## Rebuilding Shims & Backport Mod (Optional)

Prebuilt open-source shims live in `public/shims/`:
- `bootstrap.jar` — Vanilla JFR probe guard & `.minecraft` bootstrapper
- `cheerpj-compat-1.0.0.jar` — Fabric Mixin JFR compatibility shim (works on both Intermediary `1.21.x` and Official unobfuscated `26.x`)
- `wasmcraft-backport-1.0.0.jar` — Minecraft `1.21.6` Copper Age backport Fabric mod

With Minecraft `1.21.6` Mojang-mapped dev JARs and `tiny-remapper` cached via `DEV_CACHE`:

```bash
./scripts/build-shims.sh
```

## Credits & Licensing

- Powered by [CheerpJ](https://cheerpj.com/) (WebAssembly JVM) and [`cheerpj-wasm-libs`](https://github.com/leaningtech/cheerpj-wasm-libs) native libraries (`gl3`, `gl4es`, `glfw`, `lwjgl`, `openal`, `freetype`, `x11`).
- Wasmcraft launcher code, shims, and `wasmcraft-backport` assets are original open-source code. Minecraft: Java Edition is © Mojang Studios AB; Wasmcraft requires and fetches official Mojang game files cleanly at runtime without redistribution.
