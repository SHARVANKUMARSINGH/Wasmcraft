package com.wasmcraft.backport;

import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.rendering.v1.BlockRenderLayerMap;
import net.minecraft.client.renderer.chunk.ChunkSectionLayer;

public class WasmcraftBackportClient implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        BlockRenderLayerMap.putBlocks(
            ChunkSectionLayer.CUTOUT,
            WasmcraftBackportMod.COPPER_LANTERN,
            WasmcraftBackportMod.COPPER_CHAIN,
            WasmcraftBackportMod.COPPER_BARS,
            WasmcraftBackportMod.COPPER_TORCH,
            WasmcraftBackportMod.COPPER_WALL_TORCH
        );
    }
}
