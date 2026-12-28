package com.wasmcraft.compat;

import org.objectweb.asm.tree.AbstractInsnNode;
import org.objectweb.asm.tree.ClassNode;
import org.objectweb.asm.tree.LdcInsnNode;
import org.objectweb.asm.tree.MethodNode;
import org.spongepowered.asm.mixin.extensibility.IMixinConfigPlugin;
import org.spongepowered.asm.mixin.extensibility.IMixinInfo;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Collections;
import java.util.List;
import java.util.Set;

public class CompatMixinPlugin implements IMixinConfigPlugin {
    @Override
    public void onLoad(String mixinPackage) {
        try {
            Path mcDir = Paths.get("/files/.minecraft");
            Files.createDirectories(mcDir);
            Files.createDirectories(mcDir.resolve("logs"));
            Files.createDirectories(mcDir.resolve("mods"));
            Files.createDirectories(mcDir.resolve("resourcepacks"));
            Files.createDirectories(mcDir.resolve("saves"));
            Path opts = mcDir.resolve("options.txt");
            if (!Files.exists(opts)) {
                String def = String.join("\n",
                    "renderDistance:6",
                    "simulationDistance:5",
                    "maxFps:30",
                    "enableVsync:true",
                    "graphicsMode:1",
                    "ao:true",
                    "onboardAccessibility:false",
                    "pauseOnLostFocus:false"
                ) + "\n";
                Files.writeString(opts, def, StandardCharsets.UTF_8);
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public String getRefMapperConfig() { return null; }

    @Override
    public boolean shouldApplyMixin(String targetClassName, String mixinClassName) { return true; }

    @Override
    public void acceptTargets(Set<String> myTargets, Set<String> otherTargets) {}

    @Override
    public List<String> getMixins() {
        ClassLoader cl = CompatMixinPlugin.class.getClassLoader();
        if (cl.getResource("net/minecraft/util/profiling/jfr/JvmProfiler.class") != null) {
            return Collections.singletonList("JfrDisableOfficialMixin");
        }
        return Collections.singletonList("JfrDisableIntermediaryMixin");
    }

    @Override
    public void preApply(String targetClassName, ClassNode targetClass, String mixinClassName, IMixinInfo mixinInfo) {
        for (MethodNode mn : targetClass.methods) {
            for (AbstractInsnNode insn : mn.instructions) {
                if (insn instanceof LdcInsnNode ldc && "jdk.jfr".equals(ldc.cst)) {
                    ldc.cst = "jdk.no_";
                    System.out.println("[Wasmcraft-Compat] Disabled JFR in " + targetClassName);
                }
            }
        }
    }

    @Override
    public void postApply(String targetClassName, ClassNode targetClass, String mixinClassName, IMixinInfo mixinInfo) {}
}
