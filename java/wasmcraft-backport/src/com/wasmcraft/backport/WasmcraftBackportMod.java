package com.wasmcraft.backport;

import net.fabricmc.api.ModInitializer;
import net.fabricmc.fabric.api.itemgroup.v1.ItemGroupEvents;
import net.minecraft.core.Direction;
import net.minecraft.core.Registry;
import net.minecraft.core.particles.ParticleTypes;
import net.minecraft.core.particles.SimpleParticleType;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.core.registries.Registries;
import net.minecraft.resources.ResourceKey;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.tags.BlockTags;
import net.minecraft.tags.ItemTags;
import net.minecraft.world.item.BlockItem;
import net.minecraft.world.item.CreativeModeTab;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.StandingAndWallBlockItem;
import net.minecraft.world.item.ToolMaterial;
import net.minecraft.world.level.block.Block;
import net.minecraft.world.level.block.ChainBlock;
import net.minecraft.world.level.block.IronBarsBlock;
import net.minecraft.world.level.block.LanternBlock;
import net.minecraft.world.level.block.SoundType;
import net.minecraft.world.level.block.TorchBlock;
import net.minecraft.world.level.block.WallTorchBlock;
import net.minecraft.world.level.block.state.BlockBehaviour;

import java.util.function.Function;

public class WasmcraftBackportMod implements ModInitializer {
    public static final String MOD_ID = "wasmcraft";

    // Copper tool tier (between stone and iron, matching post-1.21.6 Copper Age update)
    public static final ToolMaterial COPPER_TOOL = new ToolMaterial(
        BlockTags.INCORRECT_FOR_STONE_TOOL,
        190,
        5.0f,
        1.0f,
        13,
        ItemTags.IRON_TOOL_MATERIALS
    );

    public static Block COPPER_LANTERN;
    public static Block COPPER_CHAIN;
    public static Block COPPER_BARS;
    public static Block COPPER_TORCH;
    public static Block COPPER_WALL_TORCH;

    public static Item COPPER_NUGGET;
    public static Item COPPER_SWORD;
    public static Item COPPER_PICKAXE;
    public static Item COPPER_AXE;
    public static Item COPPER_SHOVEL;
    public static Item COPPER_HOE;
    public static Item COPPER_LANTERN_ITEM;
    public static Item COPPER_CHAIN_ITEM;
    public static Item COPPER_BARS_ITEM;
    public static Item COPPER_TORCH_ITEM;

    public static class PublicCopperBarsBlock extends IronBarsBlock {
        public PublicCopperBarsBlock(BlockBehaviour.Properties props) { super(props); }
    }

    public static class PublicCopperTorchBlock extends TorchBlock {
        public PublicCopperTorchBlock(SimpleParticleType particle, BlockBehaviour.Properties props) { super(particle, props); }
    }

    public static class PublicCopperWallTorchBlock extends WallTorchBlock {
        public PublicCopperWallTorchBlock(SimpleParticleType particle, BlockBehaviour.Properties props) { super(particle, props); }
    }

    private static ResourceLocation id(String path) {
        return ResourceLocation.fromNamespaceAndPath(MOD_ID, path);
    }

    private static Block registerBlock(String name, Function<BlockBehaviour.Properties, Block> factory, BlockBehaviour.Properties props) {
        ResourceKey<Block> key = ResourceKey.create(Registries.BLOCK, id(name));
        Block block = factory.apply(props.setId(key));
        return Registry.register(BuiltInRegistries.BLOCK, key, block);
    }

    private static Item registerItem(String name, Function<Item.Properties, Item> factory, Item.Properties props) {
        ResourceKey<Item> key = ResourceKey.create(Registries.ITEM, id(name));
        Item item = factory.apply(props.setId(key));
        return Registry.register(BuiltInRegistries.ITEM, key, item);
    }

    private static Item registerBlockItem(String name, Block block) {
        ResourceKey<Item> key = ResourceKey.create(Registries.ITEM, id(name));
        Item.Properties props = new Item.Properties().setId(key).useBlockDescriptionPrefix();
        return Registry.register(BuiltInRegistries.ITEM, key, new BlockItem(block, props));
    }

    @Override
    public void onInitialize() {
        COPPER_LANTERN = registerBlock(
            "copper_lantern",
            LanternBlock::new,
            BlockBehaviour.Properties.of()
                .requiresCorrectToolForDrops()
                .strength(3.5f, 3.5f)
                .sound(SoundType.LANTERN)
                .lightLevel(state -> 15)
                .noOcclusion()
        );
        COPPER_CHAIN = registerBlock(
            "copper_chain",
            ChainBlock::new,
            BlockBehaviour.Properties.of()
                .requiresCorrectToolForDrops()
                .strength(5.0f, 6.0f)
                .sound(SoundType.CHAIN)
                .noOcclusion()
        );
        COPPER_BARS = registerBlock(
            "copper_bars",
            PublicCopperBarsBlock::new,
            BlockBehaviour.Properties.of()
                .requiresCorrectToolForDrops()
                .strength(5.0f, 6.0f)
                .sound(SoundType.COPPER)
                .noOcclusion()
        );
        COPPER_TORCH = registerBlock(
            "copper_torch",
            props -> new PublicCopperTorchBlock(ParticleTypes.FLAME, props),
            BlockBehaviour.Properties.of()
                .noCollission()
                .instabreak()
                .lightLevel(state -> 14)
                .sound(SoundType.WOOD)
        );
        COPPER_WALL_TORCH = registerBlock(
            "copper_wall_torch",
            props -> new PublicCopperWallTorchBlock(ParticleTypes.FLAME, props),
            BlockBehaviour.Properties.of()
                .noCollission()
                .instabreak()
                .lightLevel(state -> 14)
                .sound(SoundType.WOOD)
        );

        COPPER_NUGGET = registerItem("copper_nugget", Item::new, new Item.Properties());
        COPPER_SWORD = registerItem("copper_sword", Item::new, new Item.Properties().sword(COPPER_TOOL, 3.0f, -2.4f));
        COPPER_PICKAXE = registerItem("copper_pickaxe", Item::new, new Item.Properties().pickaxe(COPPER_TOOL, 1.0f, -2.8f));
        COPPER_AXE = registerItem("copper_axe", Item::new, new Item.Properties().axe(COPPER_TOOL, 6.0f, -3.1f));
        COPPER_SHOVEL = registerItem("copper_shovel", Item::new, new Item.Properties().shovel(COPPER_TOOL, 1.5f, -3.0f));
        COPPER_HOE = registerItem("copper_hoe", Item::new, new Item.Properties().hoe(COPPER_TOOL, -1.0f, -2.0f));

        COPPER_LANTERN_ITEM = registerBlockItem("copper_lantern", COPPER_LANTERN);
        COPPER_CHAIN_ITEM = registerBlockItem("copper_chain", COPPER_CHAIN);
        COPPER_BARS_ITEM = registerBlockItem("copper_bars", COPPER_BARS);

        ResourceKey<Item> torchKey = ResourceKey.create(Registries.ITEM, id("copper_torch"));
        COPPER_TORCH_ITEM = Registry.register(
            BuiltInRegistries.ITEM,
            torchKey,
            new StandingAndWallBlockItem(
                COPPER_TORCH,
                COPPER_WALL_TORCH,
                Direction.DOWN,
                new Item.Properties().setId(torchKey).useBlockDescriptionPrefix()
            )
        );

        ResourceKey<CreativeModeTab> tabCombat = ResourceKey.create(Registries.CREATIVE_MODE_TAB, ResourceLocation.withDefaultNamespace("combat"));
        ResourceKey<CreativeModeTab> tabTools = ResourceKey.create(Registries.CREATIVE_MODE_TAB, ResourceLocation.withDefaultNamespace("tools_and_utilities"));
        ResourceKey<CreativeModeTab> tabBuilding = ResourceKey.create(Registries.CREATIVE_MODE_TAB, ResourceLocation.withDefaultNamespace("building_blocks"));
        ResourceKey<CreativeModeTab> tabFunctional = ResourceKey.create(Registries.CREATIVE_MODE_TAB, ResourceLocation.withDefaultNamespace("functional_blocks"));
        ResourceKey<CreativeModeTab> tabIngredients = ResourceKey.create(Registries.CREATIVE_MODE_TAB, ResourceLocation.withDefaultNamespace("ingredients"));

        ItemGroupEvents.modifyEntriesEvent(tabCombat).register(entries -> entries.accept(COPPER_SWORD));
        ItemGroupEvents.modifyEntriesEvent(tabTools).register(entries -> {
            entries.accept(COPPER_SHOVEL);
            entries.accept(COPPER_PICKAXE);
            entries.accept(COPPER_AXE);
            entries.accept(COPPER_HOE);
        });
        ItemGroupEvents.modifyEntriesEvent(tabBuilding).register(entries -> {
            entries.accept(COPPER_BARS_ITEM);
            entries.accept(COPPER_CHAIN_ITEM);
        });
        ItemGroupEvents.modifyEntriesEvent(tabFunctional).register(entries -> {
            entries.accept(COPPER_TORCH_ITEM);
            entries.accept(COPPER_LANTERN_ITEM);
            entries.accept(COPPER_CHAIN_ITEM);
        });
        ItemGroupEvents.modifyEntriesEvent(tabIngredients).register(entries -> entries.accept(COPPER_NUGGET));

        System.out.println("[Wasmcraft-Backport] Registered Mojang post-1.21.6 Copper Age backport content!");
    }
}
