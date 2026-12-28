#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/public/shims"
BUILD_TMP="$(mktemp -d)"
trap 'rm -rf "$BUILD_TMP"' EXIT

SCRATCH_DEFAULT="/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/0dc8dfe9-0362-477c-bf59-44ff48851918/scratch"
DEV_CACHE="${DEV_CACHE:-$SCRATCH_DEFAULT}"

mkdir -p "$OUT_DIR"

echo "==> Generating wasmcraft-backport JSON & procedural placeholder textures"
python3 "$ROOT_DIR/scripts/generate-backport-assets.py"

echo "==> Building bootstrap.jar"
mkdir -p "$BUILD_TMP/bootstrap"
javac --release 21 -d "$BUILD_TMP/bootstrap" "$ROOT_DIR/java/bootstrap/CheerpJBootstrap.java"
jar cf "$OUT_DIR/bootstrap.jar" -C "$BUILD_TMP/bootstrap" .

echo "==> Building cheerpj-compat-1.0.0.jar"
FABRIC_LIBS_DIR="$DEV_CACHE/poc/fabric/libs"
MIXIN_CP="$(find "$FABRIC_LIBS_DIR/net/fabricmc/sponge-mixin" "$FABRIC_LIBS_DIR/org/ow2/asm" -name '*.jar' | tr '\n' ':')"
mkdir -p "$BUILD_TMP/compat"
javac --release 21 -proc:none -cp "$MIXIN_CP" -d "$BUILD_TMP/compat" \
  $(find "$ROOT_DIR/java/cheerpj-compat/src" -name '*.java')
cp -r "$ROOT_DIR/java/cheerpj-compat/resources/"* "$BUILD_TMP/compat/"
jar cf "$OUT_DIR/cheerpj-compat-1.0.0.jar" -C "$BUILD_TMP/compat" .

echo "==> Building wasmcraft-backport-1.0.0.jar (1.21.6 Mojang -> Intermediary)"
MOJANG_JAR="$DEV_CACHE/client-1.21.6-mojang.jar"
MERGED_TINY="$DEV_CACHE/merged_1.21.6.tiny"
TINY_REMAPPER="$DEV_CACHE/tiny-remapper.jar"
FAPI_MOJANG_DIR="$DEV_CACHE/fabric-api-mojang-jars"
MC_LIBS_DIR="$DEV_CACHE/poc/mc/1.21.6/libs"

for req in "$MOJANG_JAR" "$MERGED_TINY" "$TINY_REMAPPER"; do
  if [ ! -f "$req" ]; then
    echo "ERROR: Required dev compilation artifact missing: $req" >&2
    exit 1
  fi
done

FAPI_CP="$(find "$FAPI_MOJANG_DIR" -name '*.jar' | tr '\n' ':')"
LOADER_CP="$(find "$FABRIC_LIBS_DIR/net/fabricmc/fabric-loader" -name '*.jar' | tr '\n' ':')"
MC_LIBS_CP="$(find "$MC_LIBS_DIR" -name '*.jar' | tr '\n' ':')"
COMPILE_CP="$MOJANG_JAR:$FAPI_CP$LOADER_CP$MC_LIBS_CP$MIXIN_CP"

mkdir -p "$BUILD_TMP/backport"
javac --release 21 -proc:none -cp "$COMPILE_CP" -d "$BUILD_TMP/backport" \
  $(find "$ROOT_DIR/java/wasmcraft-backport/src" -name '*.java')
cp -r "$ROOT_DIR/java/wasmcraft-backport/resources/"* "$BUILD_TMP/backport/"
jar cf "$BUILD_TMP/backport-mojang.jar" -C "$BUILD_TMP/backport" .

REMAP_CP_ARGS=()
while IFS= read -r jar_file; do
  REMAP_CP_ARGS+=("$jar_file")
done < <(find "$FAPI_MOJANG_DIR" "$MC_LIBS_DIR" "$FABRIC_LIBS_DIR/net/fabricmc/fabric-loader" -name '*.jar')

java -jar "$TINY_REMAPPER" \
  "$BUILD_TMP/backport-mojang.jar" \
  "$OUT_DIR/wasmcraft-backport-1.0.0.jar" \
  "$MERGED_TINY" \
  mojang intermediary \
  "$MOJANG_JAR" \
  "${REMAP_CP_ARGS[@]}" \
  --ignoreConflicts

ls -lh "$OUT_DIR"
echo "==> Verifying remapped wasmcraft-backport classes"
javap -cp "$OUT_DIR/wasmcraft-backport-1.0.0.jar" -c com.wasmcraft.backport.WasmcraftBackportClient | head -n 35
