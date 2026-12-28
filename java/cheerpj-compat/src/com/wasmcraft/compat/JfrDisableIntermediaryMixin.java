package com.wasmcraft.compat;

import org.spongepowered.asm.mixin.Mixin;

@Mixin(targets = "net.minecraft.class_6611", remap = false)
public interface JfrDisableIntermediaryMixin {}
