package com.wasmcraft.compat;

import org.spongepowered.asm.mixin.Mixin;

@Mixin(targets = "net.minecraft.util.profiling.jfr.JvmProfiler", remap = false)
public interface JfrDisableOfficialMixin {}
