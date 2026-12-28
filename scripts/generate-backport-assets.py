#!/usr/bin/env python3
"""
Generates 1.21.6 JSON models, blockstates, recipes, loot tables, block/item tags,
lang entries, and original procedural fallback copper pixel-art textures for
java/wasmcraft-backport/resources/ (zero copyrighted Mojang assets).
"""
import json
import os
import struct
import zlib

ROOT = os.path.abspath(
    os.path.join(
        os.path.dirname(__file__),
        "..",
        "java",
        "wasmcraft-backport",
        "resources",
    )
)


def write_json(rel_path: str, data: dict) -> None:
    path = os.path.join(ROOT, rel_path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2)
        f.write("\n")


def write_png(rel_path: str, rows: list[str], palette: dict[str, tuple[int, int, int, int]]) -> None:
    path = os.path.join(ROOT, rel_path)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    height = len(rows)
    width = len(rows[0])
    raw = bytearray()
    for r in rows:
        assert len(r) == width
        raw.append(0)
        for ch in r:
            raw.extend(palette[ch])

    def chunk(tag: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


def main() -> None:
    # --- Blockstates ---
    write_json(
        "assets/wasmcraft/blockstates/copper_lantern.json",
        {
            "variants": {
                "hanging=false": {"model": "wasmcraft:block/copper_lantern"},
                "hanging=true": {"model": "wasmcraft:block/copper_lantern_hanging"},
            }
        },
    )
    write_json(
        "assets/wasmcraft/blockstates/copper_chain.json",
        {
            "variants": {
                "axis=x": {"model": "wasmcraft:block/copper_chain", "x": 90, "y": 90},
                "axis=y": {"model": "wasmcraft:block/copper_chain"},
                "axis=z": {"model": "wasmcraft:block/copper_chain", "x": 90},
            }
        },
    )
    write_json(
        "assets/wasmcraft/blockstates/copper_bars.json",
        {
            "multipart": [
                {"apply": {"model": "wasmcraft:block/copper_bars_post_ends"}},
                {
                    "apply": {"model": "wasmcraft:block/copper_bars_post"},
                    "when": {"east": "false", "north": "false", "south": "false", "west": "false"},
                },
                {
                    "apply": {"model": "wasmcraft:block/copper_bars_cap"},
                    "when": {"east": "false", "north": "true", "south": "false", "west": "false"},
                },
                {
                    "apply": {"model": "wasmcraft:block/copper_bars_cap", "y": 90},
                    "when": {"east": "true", "north": "false", "south": "false", "west": "false"},
                },
                {
                    "apply": {"model": "wasmcraft:block/copper_bars_cap_alt"},
                    "when": {"east": "false", "north": "false", "south": "true", "west": "false"},
                },
                {
                    "apply": {"model": "wasmcraft:block/copper_bars_cap_alt", "y": 90},
                    "when": {"east": "false", "north": "false", "south": "false", "west": "true"},
                },
                {"apply": {"model": "wasmcraft:block/copper_bars_side"}, "when": {"north": "true"}},
                {"apply": {"model": "wasmcraft:block/copper_bars_side", "y": 90}, "when": {"east": "true"}},
                {"apply": {"model": "wasmcraft:block/copper_bars_side_alt"}, "when": {"south": "true"}},
                {"apply": {"model": "wasmcraft:block/copper_bars_side_alt", "y": 90}, "when": {"west": "true"}},
            ]
        },
    )
    write_json(
        "assets/wasmcraft/blockstates/copper_torch.json",
        {"variants": {"": {"model": "wasmcraft:block/copper_torch"}}},
    )
    write_json(
        "assets/wasmcraft/blockstates/copper_wall_torch.json",
        {
            "variants": {
                "facing=east": {"model": "wasmcraft:block/copper_wall_torch"},
                "facing=north": {"model": "wasmcraft:block/copper_wall_torch", "y": 270},
                "facing=south": {"model": "wasmcraft:block/copper_wall_torch", "y": 90},
                "facing=west": {"model": "wasmcraft:block/copper_wall_torch", "y": 180},
            }
        },
    )

    # --- Block Models ---
    write_json(
        "assets/wasmcraft/models/block/copper_lantern.json",
        {
            "parent": "minecraft:block/template_lantern",
            "textures": {"lantern": "wasmcraft:block/copper_lantern"},
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_lantern_hanging.json",
        {
            "parent": "minecraft:block/template_hanging_lantern",
            "textures": {"lantern": "wasmcraft:block/copper_lantern"},
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_chain.json",
        {
            "parent": "minecraft:block/block",
            "textures": {
                "particle": "wasmcraft:block/copper_chain",
                "all": "wasmcraft:block/copper_chain",
            },
            "elements": [
                {
                    "from": [6.5, 0, 8],
                    "to": [9.5, 16, 8],
                    "rotation": {"origin": [8, 8, 8], "axis": "y", "angle": 45},
                    "shade": False,
                    "faces": {
                        "north": {"uv": [3, 0, 0, 16], "texture": "#all"},
                        "south": {"uv": [0, 0, 3, 16], "texture": "#all"},
                    },
                },
                {
                    "from": [8, 0, 6.5],
                    "to": [8, 16, 9.5],
                    "rotation": {"origin": [8, 8, 8], "axis": "y", "angle": 45},
                    "shade": False,
                    "faces": {
                        "west": {"uv": [6, 0, 3, 16], "texture": "#all"},
                        "east": {"uv": [3, 0, 6, 16], "texture": "#all"},
                    },
                },
            ],
        },
    )

    bars_tex = {
        "particle": "wasmcraft:block/copper_bars",
        "bars": "wasmcraft:block/copper_bars",
        "edge": "wasmcraft:block/copper_bars",
    }
    write_json(
        "assets/wasmcraft/models/block/copper_bars_post_ends.json",
        {
            "ambientocclusion": False,
            "textures": {"particle": "wasmcraft:block/copper_bars", "edge": "wasmcraft:block/copper_bars"},
            "elements": [
                {
                    "from": [7, 0.001, 7],
                    "to": [9, 0.001, 9],
                    "faces": {
                        "down": {"uv": [7, 7, 9, 9], "texture": "#edge"},
                        "up": {"uv": [7, 7, 9, 9], "texture": "#edge"},
                    },
                },
                {
                    "from": [7, 15.999, 7],
                    "to": [9, 15.999, 9],
                    "faces": {
                        "down": {"uv": [7, 7, 9, 9], "texture": "#edge"},
                        "up": {"uv": [7, 7, 9, 9], "texture": "#edge"},
                    },
                },
            ],
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_bars_post.json",
        {
            "ambientocclusion": False,
            "textures": {"particle": "wasmcraft:block/copper_bars", "bars": "wasmcraft:block/copper_bars"},
            "elements": [
                {
                    "from": [8, 0, 7],
                    "to": [8, 16, 9],
                    "faces": {
                        "west": {"uv": [7, 0, 9, 16], "texture": "#bars"},
                        "east": {"uv": [9, 0, 7, 16], "texture": "#bars"},
                    },
                },
                {
                    "from": [7, 0, 8],
                    "to": [9, 16, 8],
                    "faces": {
                        "north": {"uv": [7, 0, 9, 16], "texture": "#bars"},
                        "south": {"uv": [9, 0, 7, 16], "texture": "#bars"},
                    },
                },
            ],
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_bars_cap.json",
        {
            "ambientocclusion": False,
            "textures": bars_tex,
            "elements": [
                {
                    "from": [8, 0, 8],
                    "to": [8, 16, 9],
                    "faces": {
                        "west": {"uv": [8, 0, 7, 16], "texture": "#bars"},
                        "east": {"uv": [7, 0, 8, 16], "texture": "#bars"},
                    },
                },
                {
                    "from": [7, 0, 9],
                    "to": [9, 16, 9],
                    "faces": {
                        "north": {"uv": [9, 0, 7, 16], "texture": "#bars"},
                        "south": {"uv": [7, 0, 9, 16], "texture": "#bars"},
                    },
                },
            ],
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_bars_cap_alt.json",
        {
            "ambientocclusion": False,
            "textures": bars_tex,
            "elements": [
                {
                    "from": [8, 0, 7],
                    "to": [8, 16, 8],
                    "faces": {
                        "west": {"uv": [8, 0, 9, 16], "texture": "#bars"},
                        "east": {"uv": [9, 0, 8, 16], "texture": "#bars"},
                    },
                },
                {
                    "from": [7, 0, 7],
                    "to": [9, 16, 7],
                    "faces": {
                        "north": {"uv": [7, 0, 9, 16], "texture": "#bars"},
                        "south": {"uv": [9, 0, 7, 16], "texture": "#bars"},
                    },
                },
            ],
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_bars_side.json",
        {
            "ambientocclusion": False,
            "textures": bars_tex,
            "elements": [
                {
                    "from": [8, 0, 0],
                    "to": [8, 16, 8],
                    "faces": {
                        "west": {"uv": [16, 0, 8, 16], "texture": "#bars"},
                        "east": {"uv": [8, 0, 16, 16], "texture": "#bars"},
                    },
                },
                {
                    "from": [7, 0, 0],
                    "to": [9, 16, 7],
                    "faces": {"north": {"uv": [7, 0, 9, 16], "texture": "#edge", "cullface": "north"}},
                },
                {
                    "from": [7, 0.001, 0],
                    "to": [9, 0.001, 7],
                    "faces": {
                        "down": {"uv": [9, 0, 7, 7], "texture": "#edge"},
                        "up": {"uv": [7, 0, 9, 7], "texture": "#edge"},
                    },
                },
                {
                    "from": [7, 15.999, 0],
                    "to": [9, 15.999, 7],
                    "faces": {
                        "down": {"uv": [9, 0, 7, 7], "texture": "#edge"},
                        "up": {"uv": [7, 0, 9, 7], "texture": "#edge"},
                    },
                },
            ],
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_bars_side_alt.json",
        {
            "ambientocclusion": False,
            "textures": bars_tex,
            "elements": [
                {
                    "from": [8, 0, 8],
                    "to": [8, 16, 16],
                    "faces": {
                        "west": {"uv": [8, 0, 0, 16], "texture": "#bars"},
                        "east": {"uv": [0, 0, 8, 16], "texture": "#bars"},
                    },
                },
                {
                    "from": [7, 0, 9],
                    "to": [9, 16, 16],
                    "faces": {
                        "south": {"uv": [7, 0, 9, 16], "texture": "#edge", "cullface": "south"},
                        "down": {"uv": [9, 9, 7, 16], "texture": "#edge"},
                        "up": {"uv": [7, 9, 9, 16], "texture": "#edge"},
                    },
                },
                {
                    "from": [7, 0.001, 9],
                    "to": [9, 0.001, 16],
                    "faces": {
                        "down": {"uv": [9, 9, 7, 16], "texture": "#edge"},
                        "up": {"uv": [7, 9, 9, 16], "texture": "#edge"},
                    },
                },
                {
                    "from": [7, 15.999, 9],
                    "to": [9, 15.999, 16],
                    "faces": {
                        "down": {"uv": [9, 9, 7, 16], "texture": "#edge"},
                        "up": {"uv": [7, 9, 9, 16], "texture": "#edge"},
                    },
                },
            ],
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_torch.json",
        {
            "parent": "minecraft:block/template_torch",
            "textures": {"torch": "wasmcraft:block/copper_torch"},
        },
    )
    write_json(
        "assets/wasmcraft/models/block/copper_wall_torch.json",
        {
            "parent": "minecraft:block/template_torch_wall",
            "textures": {"torch": "wasmcraft:block/copper_torch"},
        },
    )

    # --- Item Models & 1.21.6 Client Item Definitions ---
    items = {
        "copper_nugget": ("minecraft:item/generated", "wasmcraft:item/copper_nugget"),
        "copper_sword": ("minecraft:item/handheld", "wasmcraft:item/copper_sword"),
        "copper_pickaxe": ("minecraft:item/handheld", "wasmcraft:item/copper_pickaxe"),
        "copper_axe": ("minecraft:item/handheld", "wasmcraft:item/copper_axe"),
        "copper_shovel": ("minecraft:item/handheld", "wasmcraft:item/copper_shovel"),
        "copper_hoe": ("minecraft:item/handheld", "wasmcraft:item/copper_hoe"),
        "copper_lantern": ("minecraft:item/generated", "wasmcraft:item/copper_lantern"),
        "copper_chain": ("minecraft:item/generated", "wasmcraft:item/copper_chain"),
        "copper_bars": ("minecraft:item/generated", "wasmcraft:block/copper_bars"),
        "copper_torch": ("minecraft:item/generated", "wasmcraft:block/copper_torch"),
    }
    for name, (parent, tex) in items.items():
        write_json(
            f"assets/wasmcraft/items/{name}.json",
            {"model": {"type": "minecraft:model", "model": f"wasmcraft:item/{name}"}},
        )
        write_json(
            f"assets/wasmcraft/models/item/{name}.json",
            {"parent": parent, "textures": {"layer0": tex}},
        )

    # --- Language ---
    write_json(
        "assets/wasmcraft/lang/en_us.json",
        {
            "block.wasmcraft.copper_lantern": "Copper Lantern",
            "block.wasmcraft.copper_chain": "Copper Chain",
            "block.wasmcraft.copper_bars": "Copper Bars",
            "block.wasmcraft.copper_torch": "Copper Torch",
            "block.wasmcraft.copper_wall_torch": "Copper Torch",
            "item.wasmcraft.copper_nugget": "Copper Nugget",
            "item.wasmcraft.copper_sword": "Copper Sword",
            "item.wasmcraft.copper_pickaxe": "Copper Pickaxe",
            "item.wasmcraft.copper_axe": "Copper Axe",
            "item.wasmcraft.copper_shovel": "Copper Shovel",
            "item.wasmcraft.copper_hoe": "Copper Hoe",
        },
    )

    # --- Loot Tables ---
    for block_name, drop_item in [
        ("copper_lantern", "wasmcraft:copper_lantern"),
        ("copper_chain", "wasmcraft:copper_chain"),
        ("copper_bars", "wasmcraft:copper_bars"),
        ("copper_torch", "wasmcraft:copper_torch"),
        ("copper_wall_torch", "wasmcraft:copper_torch"),
    ]:
        write_json(
            f"data/wasmcraft/loot_table/blocks/{block_name}.json",
            {
                "type": "minecraft:block",
                "pools": [
                    {
                        "bonus_rolls": 0.0,
                        "conditions": [{"condition": "minecraft:survives_explosion"}],
                        "entries": [{"type": "minecraft:item", "name": drop_item}],
                        "rolls": 1.0,
                    }
                ],
                "random_sequence": f"wasmcraft:blocks/{block_name}",
            },
        )

    # --- Recipes (1.21.6 schema) ---
    write_json(
        "data/wasmcraft/recipe/copper_nugget.json",
        {
            "type": "minecraft:crafting_shapeless",
            "category": "misc",
            "ingredients": ["minecraft:copper_ingot"],
            "result": {"count": 9, "id": "wasmcraft:copper_nugget"},
        },
    )
    write_json(
        "data/wasmcraft/recipe/copper_ingot_from_nuggets.json",
        {
            "type": "minecraft:crafting_shaped",
            "category": "misc",
            "group": "copper_ingot",
            "key": {"#": "wasmcraft:copper_nugget"},
            "pattern": ["###", "###", "###"],
            "result": {"count": 1, "id": "minecraft:copper_ingot"},
        },
    )
    for tool_name, pattern in [
        ("copper_sword", ["X", "X", "#"]),
        ("copper_pickaxe", ["XXX", " # ", " # "]),
        ("copper_axe", ["XX", "X#", " #"]),
        ("copper_shovel", ["X", "#", "#"]),
        ("copper_hoe", ["XX", " #", " #"]),
    ]:
        write_json(
            f"data/wasmcraft/recipe/{tool_name}.json",
            {
                "type": "minecraft:crafting_shaped",
                "category": "equipment",
                "key": {"#": "minecraft:stick", "X": "minecraft:copper_ingot"},
                "pattern": pattern,
                "result": {"count": 1, "id": f"wasmcraft:{tool_name}"},
            },
        )
    write_json(
        "data/wasmcraft/recipe/copper_torch.json",
        {
            "type": "minecraft:crafting_shaped",
            "category": "misc",
            "key": {
                "N": "wasmcraft:copper_nugget",
                "X": ["minecraft:coal", "minecraft:charcoal"],
                "#": "minecraft:stick",
            },
            "pattern": ["N", "X", "#"],
            "result": {"count": 4, "id": "wasmcraft:copper_torch"},
        },
    )
    write_json(
        "data/wasmcraft/recipe/copper_lantern.json",
        {
            "type": "minecraft:crafting_shaped",
            "category": "misc",
            "key": {"#": "wasmcraft:copper_torch", "X": "wasmcraft:copper_nugget"},
            "pattern": ["XXX", "X#X", "XXX"],
            "result": {"count": 1, "id": "wasmcraft:copper_lantern"},
        },
    )
    write_json(
        "data/wasmcraft/recipe/copper_chain.json",
        {
            "type": "minecraft:crafting_shaped",
            "category": "misc",
            "key": {"I": "minecraft:copper_ingot", "N": "wasmcraft:copper_nugget"},
            "pattern": ["N", "I", "N"],
            "result": {"count": 1, "id": "wasmcraft:copper_chain"},
        },
    )
    write_json(
        "data/wasmcraft/recipe/copper_bars.json",
        {
            "type": "minecraft:crafting_shaped",
            "category": "misc",
            "key": {"#": "minecraft:copper_ingot"},
            "pattern": ["###", "###"],
            "result": {"count": 16, "id": "wasmcraft:copper_bars"},
        },
    )

    # --- Tags ---
    write_json(
        "data/minecraft/tags/block/mineable/pickaxe.json",
        {
            "replace": False,
            "values": [
                "wasmcraft:copper_lantern",
                "wasmcraft:copper_chain",
                "wasmcraft:copper_bars",
            ],
        },
    )
    for tag, val in [
        ("swords", "wasmcraft:copper_sword"),
        ("pickaxes", "wasmcraft:copper_pickaxe"),
        ("axes", "wasmcraft:copper_axe"),
        ("shovels", "wasmcraft:copper_shovel"),
        ("hoes", "wasmcraft:copper_hoe"),
    ]:
        write_json(f"data/minecraft/tags/item/{tag}.json", {"replace": False, "values": [val]})

    # --- Original Procedural Placeholder Textures (overridden by Mojang Overlay RP when active) ---
    pal = {
        ".": (0, 0, 0, 0),
        "d": (118, 56, 36, 255),   # dark copper
        "m": (193, 107, 68, 255),  # mid copper
        "l": (235, 157, 114, 255), # highlight copper
        "p": (78, 184, 152, 255),  # verdigris / copper flame / glow
        "g": (150, 232, 198, 255), # bright emerald-copper glow
        "w": (110, 74, 42, 255),   # handle wood
        "s": (74, 48, 24, 255),    # dark wood
    }

    # block/copper_lantern (template_lantern UV layout on 16x16)
    write_png(
        "assets/wasmcraft/textures/block/copper_lantern.png",
        [
            "dddddd..........",
            "dmmmmdddd.......",
            "dmgpgmmmd.......",
            "dpgpglmpd.......",
            "dmgpgmmpd.......",
            "dmgpgmlmd.......",
            "dmmmmmmmd.......",
            "ddddddddd.......",
            "................",
            "ddddd...........",
            "dmlmd...........",
            "dmmmd...........",
            "ddddd...........",
            "................",
            "................",
            "................",
        ],
        pal,
    )

    # block/copper_chain (top-left 6x16 dual strips used by chain.json UVs [0..3] and [3..6])
    write_png(
        "assets/wasmcraft/textures/block/copper_chain.png",
        [
            ".l..m...........",
            "dmd.d...........",
            "d.m.ml..........",
            "d.d.d.m.........",
            "ml..dmd.........",
            ".d...l..........",
            "m.d.m.l.........",
            "dml.d.d.........",
            ".l..mld.........",
            "dmd..d..........",
            "d.m.m.l.........",
            "d.d.dmd.........",
            "ml..d.m.........",
            ".d..mld.........",
            "m.d..d..........",
            "dml.m.l.........",
        ],
        pal,
    )

    # block/copper_bars (16x16 grid)
    write_png(
        "assets/wasmcraft/textures/block/copper_bars.png",
        [
            ".d.....dd.....d.",
            ".m.....ml.....m.",
            "dddddddddddddddd",
            ".l.....mm.....l.",
            ".m.....dm.....m.",
            ".d.....ml.....d.",
            ".m.....dd.....m.",
            ".l.....ml.....l.",
            "dddddddddddddddd",
            ".m.....md.....m.",
            ".d.....lm.....d.",
            ".m.....dd.....m.",
            ".l.....ml.....l.",
            "dddddddddddddddd",
            ".m.....dm.....m.",
            ".d.....dd.....d.",
        ],
        pal,
    )

    # block/copper_torch
    write_png(
        "assets/wasmcraft/textures/block/copper_torch.png",
        [
            "................",
            "................",
            "................",
            "................",
            ".......pg.......",
            "......pggp......",
            "......dppd......",
            ".......lm.......",
            ".......mw.......",
            ".......sw.......",
            ".......ws.......",
            ".......sw.......",
            ".......ws.......",
            ".......sw.......",
            ".......ws.......",
            ".......sd.......",
        ],
        pal,
    )

    # item/copper_nugget
    write_png(
        "assets/wasmcraft/textures/item/copper_nugget.png",
        [
            "................",
            "................",
            "................",
            "......dddd......",
            ".....dmmmmdd....",
            "....dlllmmmmd...",
            "...dllmmmmmmmd..",
            "...dmlllmmmmmd..",
            "....dmmmmmmmmd..",
            "....dmmmmmmdd...",
            ".....dmmmmd.....",
            "......dddd......",
            "................",
            "................",
            "................",
            "................",
        ],
        pal,
    )

    # item/copper_lantern
    write_png(
        "assets/wasmcraft/textures/item/copper_lantern.png",
        [
            "................",
            ".......dd.......",
            "......d..d......",
            ".......dd.......",
            ".....dddddd.....",
            "....dmmmmlld....",
            "....dmppppmd....",
            "....dmpggpmd....",
            "....dmpggpmd....",
            "....dmppppmd....",
            "....dmmmmmmd....",
            "....dddddddd....",
            "................",
            "................",
            "................",
            "................",
        ],
        pal,
    )

    # item/copper_chain
    write_png(
        "assets/wasmcraft/textures/item/copper_chain.png",
        [
            "................",
            "...........ddd..",
            "..........dlmmd.",
            ".........dm..md.",
            ".........dmdmd..",
            "........dmlmd...",
            ".......dm..d....",
            "......dmldd.....",
            ".....dm..d......",
            "....dmdmd.......",
            "...dl..md.......",
            "..dmmdmd........",
            "..dddd..........",
            "................",
            "................",
            "................",
        ],
        pal,
    )

    # item/copper_sword
    write_png(
        "assets/wasmcraft/textures/item/copper_sword.png",
        [
            ".............dd.",
            "............dld.",
            "...........dlmd.",
            "..........dlmd..",
            ".........dlmd...",
            "........dlmd....",
            ".......dlmd.....",
            "..dd..dlmd......",
            "...dldlmd.......",
            "....dmmdd.......",
            "...dwsmd........",
            "..dwsw.d........",
            ".dsd............",
            "dmd.............",
            "dd..............",
            "................",
        ],
        pal,
    )

    # item/copper_pickaxe
    write_png(
        "assets/wasmcraft/textures/item/copper_pickaxe.png",
        [
            "................",
            ".....ddddddd....",
            "....dlllmmmmd...",
            "...dld....dlmd..",
            "..........dwsmd.",
            ".........dwsw.d.",
            "........dwsw....",
            ".......dwsw.....",
            "......dwsw......",
            ".....dwsw.......",
            "....dwsw........",
            "...dwsw.........",
            "..dwsw..........",
            ".dwsd...........",
            ".dd.............",
            "................",
        ],
        pal,
    )

    # item/copper_axe
    write_png(
        "assets/wasmcraft/textures/item/copper_axe.png",
        [
            "................",
            "........dddd....",
            ".......dlllmd...",
            "......dllmmmd...",
            "......dmmmmws...",
            ".......dddmsw...",
            "........dwsw....",
            ".......dwsw.....",
            "......dwsw......",
            ".....dwsw.......",
            "....dwsw........",
            "...dwsw.........",
            "..dwsw..........",
            ".dwsd...........",
            ".dd.............",
            "................",
        ],
        pal,
    )

    # item/copper_shovel
    write_png(
        "assets/wasmcraft/textures/item/copper_shovel.png",
        [
            "................",
            "...........dddd.",
            "..........dlllmd",
            "..........dllmmd",
            "..........dmmmd.",
            ".........dwsdd..",
            "........dwsw....",
            ".......dwsw.....",
            "......dwsw......",
            ".....dwsw.......",
            "....dwsw........",
            "...dwsw.........",
            "..dwsw..........",
            ".dwsd...........",
            ".dd.............",
            "................",
        ],
        pal,
    )

    # item/copper_hoe
    write_png(
        "assets/wasmcraft/textures/item/copper_hoe.png",
        [
            "................",
            "......dddddd....",
            ".....dlllmmmd...",
            ".....dd...dmd...",
            ".........dwsw...",
            "........dwsw....",
            ".......dwsw.....",
            "......dwsw......",
            ".....dwsw.......",
            "....dwsw........",
            "...dwsw.........",
            "..dwsw..........",
            ".dwsw...........",
            ".dwsd...........",
            ".dd.............",
            "................",
        ],
        pal,
    )

    print("Generated all wasmcraft-backport assets under", ROOT)


if __name__ == "__main__":
    main()
