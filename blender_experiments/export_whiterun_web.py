"""
Exports the upgraded Whiterun 3-Tier Citadel (with hollow walkable interiors, hinged doors,
beds, tavern bar/hearth, and surrounding tundra & alpine peaks) into:
  1. blender_experiments/whiterun_world.blend  (updated native Blender file with walkable interiors!)
  2. public/models/whiterun_world.glb          (web-ready glTF with packed PBR textures & vertex-colored terrain)
  3. public/models/whiterun_navgraph.json      (exact 3D A* waypoint graph + interactive Smart Objects registry)
"""

import bpy
import bmesh
import math
import json
import os
import sys
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import whiterun_world as ww

OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)
GLB_OUT = os.path.join(OUT_DIR, "whiterun_world.glb")
NAV_OUT = os.path.join(OUT_DIR, "whiterun_navgraph.json")


def b2t(x, y, z):
    """Convert Blender (X, Y, Z) -> Three.js Y-up (X, Z, -Y)."""
    return [round(float(x), 3), round(float(z), 3), round(float(-y), 3)]


# ---------------------------------------------------------------------------
# Fast Seamless Procedural Texture Generators (Packed into GLB!)
# ---------------------------------------------------------------------------
def hash2(ix, iy):
    n = math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123
    return n - math.floor(n)


def smooth_noise(u, v, period):
    x, y = u * period, v * period
    ix, iy = math.floor(x), math.floor(y)
    fx, fy = x - ix, y - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    ix0, iy0 = ix % period, iy % period
    ix1, iy1 = (ix + 1) % period, (iy + 1) % period
    a, b = hash2(ix0, iy0), hash2(ix1, iy0)
    c, d = hash2(ix0, iy1), hash2(ix1, iy1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy


def make_image(name, size, pixel_fn):
    img = bpy.data.images.new(name, width=size, height=size, alpha=False)
    px = [0.0] * (size * size * 4)
    idx = 0
    for y in range(size):
        v = y / size
        for x in range(size):
            u = x / size
            r, g, b = pixel_fn(u, v)
            px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0
            idx += 4
    img.pixels.foreach_set(px)
    img.pack()
    return img


def build_textures():
    tex = {}

    def stone_px(u, v):
        rows, cols = 8, 4
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        rx = u * cols + (0.5 if ri % 2 else 0.0)
        ci = int(math.floor(rx))
        fx = rx - ci
        if fy < 0.07 or fx < 0.04:
            return (0.09, 0.09, 0.085)
        h = hash2(ci % cols, ri % rows)
        n = smooth_noise(u, v, 8)
        base = 0.21 + 0.09 * h + 0.06 * n
        return (base, base * 0.96, base * 0.91)

    def cobble_px(u, v):
        rows, cols = 10, 6
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        rx = u * cols + (0.5 if ri % 2 else 0.0)
        ci = int(math.floor(rx))
        fx = rx - ci
        if fy < 0.09 or fx < 0.07:
            return (0.09, 0.085, 0.075)
        h = hash2(ci % cols, ri % rows)
        base = 0.20 + 0.09 * h
        return (base * 1.02, base * 0.98, base * 0.90)

    def shingle_px(u, v):
        rows, cols = 12, 8
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        rx = u * cols + (0.5 if ri % 2 else 0.0)
        ci = int(math.floor(rx))
        fx = rx - ci
        if fy < 0.09 or fx < 0.05:
            return (0.04, 0.04, 0.042)
        h = hash2(ci % cols, ri % rows)
        b = 0.10 + 0.055 * h
        return (b, b * 0.97, b * 0.95)

    def timber_px(u, v):
        grain = 0.5 + 0.5 * math.sin(v * 38.0 + smooth_noise(u, v, 6) * 3.0)
        r = 0.12 + 0.06 * grain
        g = 0.072 + 0.036 * grain
        b = 0.038 + 0.018 * grain
        return (r, g, b)

    def plank_px(u, v):
        rows = 8
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        if fy < 0.05:
            return (0.07, 0.04, 0.02)
        h = hash2(ri, 5)
        g = 0.5 + 0.5 * math.sin(v * 40.0 + smooth_noise(u, v, 6) * 2.5)
        return (0.24 + 0.08 * h + 0.03 * g, 0.14 + 0.05 * h + 0.02 * g, 0.065 + 0.025 * h)

    def thatch_px(u, v):
        n = smooth_noise(u, v, 14) * 0.6 + smooth_noise(u, v, 28) * 0.4
        return (0.28 + 0.15 * n, 0.21 + 0.11 * n, 0.09 + 0.05 * n)

    tex["stone"] = make_image("Tex_NordicStone", 256, stone_px)
    tex["cobble"] = make_image("Tex_Cobble", 256, cobble_px)
    tex["shingle"] = make_image("Tex_Shingle", 128, shingle_px)
    tex["timber"] = make_image("Tex_Timber", 128, timber_px)
    tex["plank"] = make_image("Tex_Plank", 128, plank_px)
    tex["thatch"] = make_image("Tex_Thatch", 128, thatch_px)
    return tex


def make_web_mat(name, color=(0.5, 0.5, 0.5, 1.0), rough=0.75, metal=0.0,
                 img=None, uv_scale=(1.0, 1.0), emission=None, em_str=0.0, use_vcol=False):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal

    if use_vcol:
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = "Col"
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
    elif img is not None:
        tc = nt.nodes.new("ShaderNodeTexCoord")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = img
        nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])
        nt.links.new(mp.outputs["Vector"], t.inputs["Vector"])
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])

    if emission and em_str > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = em_str
    return mat


def bake_terrain_vertex_colors(terr_obj):
    """Bake Whiterun golden tundra -> dark slate rock -> alpine snow directly into Vertex Colors for glTF!"""
    mesh = terr_obj.data
    vcol = mesh.color_attributes.new(name="Col", type='BYTE_COLOR', domain='CORNER')
    stops = [
        (-1.0, (0.10, 0.14, 0.055)),  # streambank moss
        (1.0,  (0.32, 0.25, 0.085)),  # Whiterun golden tundra
        (9.0,  (0.20, 0.19, 0.090)),  # highland grass
        (17.5, (0.13, 0.14, 0.165)),  # dark mountain granite
        (28.0, (0.24, 0.26, 0.30)),   # upper rocky crags
        (37.0, (0.82, 0.86, 0.92)),   # crisp alpine snowcaps
        (80.0, (0.94, 0.96, 0.99)),
    ]

    def sample_color(x, y, z):
        n = (
            math.sin(x * 0.08 + y * 0.06) * 2.2
            + math.cos(x * 0.17 - y * 0.14) * 1.4
        )
        zn = z + n
        for i in range(len(stops) - 1):
            z0, c0 = stops[i]
            z1, c1 = stops[i + 1]
            if zn <= z1:
                t = max(0.0, min(1.0, (zn - z0) / max(1e-5, z1 - z0)))
                return (
                    c0[0] + (c1[0] - c0[0]) * t,
                    c0[1] + (c1[1] - c0[1]) * t,
                    c0[2] + (c1[2] - c0[2]) * t,
                    1.0,
                )
        return (0.94, 0.96, 0.99, 1.0)

    for poly in mesh.polygons:
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            vcol.data[li].color = sample_color(v.x, v.y, v.z)


def auto_box_uv(obj, scale=0.35):
    if obj.type != 'MESH' or not obj.data or len(obj.data.polygons) == 0:
        return
    mesh = obj.data
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    sx, sy, sz = obj.scale
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            v = mesh.vertices[mesh.loops[li].vertex_index].co
            vx, vy, vz = v.x * sx, v.y * sy, v.z * sz
            if az >= ax and az >= ay:
                uv_layer[li].uv = (vx * scale, vy * scale)
            elif ax >= ay and ax >= az:
                uv_layer[li].uv = (vy * scale, vz * scale)
            else:
                uv_layer[li].uv = (vx * scale, vz * scale)


def build_web_materials(tex):
    return {
        "terrain": make_web_mat("Mat_WhiterunTerrain", rough=0.90, use_vcol=True),
        "nordic_stone": make_web_mat("Mat_NordicStone", rough=0.84, img=tex["stone"], uv_scale=(0.35, 0.35)),
        "cobblestone": make_web_mat("Mat_Cobblestone", rough=0.68, img=tex["cobble"], uv_scale=(0.45, 0.45)),
        "dirt_road": make_web_mat("Mat_DirtRoad", color=(0.24, 0.17, 0.09, 1.0), rough=0.92),
        "dark_timber": make_web_mat("Mat_DarkTimber", rough=0.78, img=tex["timber"], uv_scale=(0.6, 0.6)),
        "warm_plank": make_web_mat("Mat_WarmPlank", rough=0.70, img=tex["plank"], uv_scale=(0.6, 0.6)),
        "thatch": make_web_mat("Mat_ThatchRoof", rough=0.92, img=tex["thatch"], uv_scale=(0.5, 0.5)),
        "shingle": make_web_mat("Mat_ShingleRoof", rough=0.74, img=tex["shingle"], uv_scale=(0.45, 0.45)),
        "plaster": make_web_mat("Mat_Plaster", color=(0.52, 0.46, 0.36, 1.0), rough=0.88),
        "cloth_red": make_web_mat("Mat_cloth_red", color=(0.52, 0.10, 0.08, 1.0), rough=0.84),
        "cloth_gold": make_web_mat("Mat_cloth_gold", color=(0.70, 0.48, 0.10, 1.0), rough=0.84),
        "cloth_green": make_web_mat("Mat_cloth_green", color=(0.13, 0.32, 0.15, 1.0), rough=0.84),
        "cloth_cream": make_web_mat("Mat_cloth_cream", color=(0.68, 0.62, 0.50, 1.0), rough=0.84),
        "iron": make_web_mat("Mat_Iron", color=(0.10, 0.105, 0.115, 1.0), rough=0.40, metal=0.85),
        "fire_glow": make_web_mat("Mat_FireGlow", color=(1.0, 0.55, 0.12, 1.0), rough=0.2, emission=(1.0, 0.45, 0.08, 1.0), em_str=4.0),
        "warm_window": make_web_mat("Mat_WarmWindow", color=(1.0, 0.80, 0.42, 1.0), rough=0.2, emission=(1.0, 0.72, 0.30, 1.0), em_str=2.2),
        "water": make_web_mat("Mat_MountainWater", color=(0.08, 0.22, 0.30, 1.0), rough=0.06, metal=0.25),
        "pine": make_web_mat("Mat_PineFoliage", color=(0.06, 0.16, 0.065, 1.0), rough=0.80),
        "bark": make_web_mat("Mat_Bark", color=(0.11, 0.072, 0.042, 1.0), rough=0.92),
        "sacred_blossom": make_web_mat("Mat_SacredBlossom", color=(0.90, 0.56, 0.66, 1.0), rough=0.55),
        "boulder": make_web_mat("Mat_Boulder", color=(0.18, 0.185, 0.19, 1.0), rough=0.88),
    }


def build_navgraph_json():
    """
    Construct the synchronized 3D A* Waypoint Navigation Graph + Smart Objects Registry
    in Three.js Y-up coordinates! Every waypoint matches the exact Blender elevation!
    """
    # Waypoints in Blender (X, Y, Z) -> converted to Three.js [X, Z, -Y]
    raw_nodes = {
        # Outer Tundra, Stream Pier, Standing Stones Shrine & Eastern Pine Woods Camp
        "tundra_bridge_s":   (2.7, -40.5, ww.get_terrain_z(2.7, -40.5) + 0.08),
        "tundra_bridge_mid": (2.7, -35.0, 0.65),
        "tundra_bridge_n":   (2.2, -29.5, ww.get_terrain_z(2.2, -29.5) + 0.08),
        "approach_mid":      (0.8, -21.0, ww.get_terrain_z(0.8, -21.0) + 0.08),
        "tundra_windmill":   (-18.5, -39.5, ww.get_terrain_z(-18.5, -39.5) + 0.08),
        "wheat_field":       (-27.5, -49.5, ww.get_terrain_z(-27.5, -49.5) + 0.08),
        "fishing_pier":      (16.0, -30.5, 0.12),
        "river_campfire":    (13.5, -26.5, ww.get_terrain_z(13.5, -26.5) + 0.08),
        "tundra_watchtower": (21.5, -31.5, ww.get_terrain_z(21.5, -31.5) + 0.08),
        "west_trail_s":      (-24.0, -18.0, ww.get_terrain_z(-24.0, -18.0) + 0.08),
        "standing_stones":   (-42.0, 5.5, ww.get_terrain_z(-42.0, 5.5) + 0.25),
        "east_trail_s":      (26.0, -12.0, ww.get_terrain_z(26.0, -12.0) + 0.08),
        "woods_camp":        (41.5, 9.8, ww.get_terrain_z(41.5, 9.8) + 0.08),

        # City Gate & Tier 1 Plains District (Z = 3.0)
        "city_gate_out":     (0.0, -14.8, 2.85),
        "city_gate_in":      (0.0, -9.2, 3.02),
        "forge_yard":        (5.5, -6.2, 3.02),
        "ulfrik_door_out":   (9.2, -5.8, 3.02),
        "ulfrik_home_in":    (12.2, -5.8, 3.24),
        "ulfrik_bed":        (14.5, -4.4, 3.24),

        "market_south":      (0.0, -3.5, 3.02),
        "noticeboard_spot":  (3.8, -3.6, 3.02),
        "market_well_w":     (-2.6, 1.0, 3.02),
        "market_well_e":     (2.6, 1.0, 3.02),
        "stall_produce":     (-3.6, 1.5, 3.02),
        "stall_bakery":      (-3.5, 5.6, 3.02),
        "stall_crafts":      (3.6, 1.2, 3.02),

        "astrid_door_out":   (-9.2, -5.2, 3.02),
        "astrid_home_in":    (-12.4, -5.2, 3.24),
        "astrid_bed":        (-14.8, -6.5, 3.24),

        "alden_door_out":    (-9.5, 3.6, 3.02),
        "alden_home_in":     (-12.8, 3.6, 3.24),
        "alden_bed":         (-15.5, 2.1, 3.24),

        "tavern_firepit":    (4.6, 6.2, 3.02),
        "tavern_door_out":   (8.5, 5.8, 3.02),
        "tavern_inside":     (12.4, 5.8, 3.24),
        "tavern_bar":        (15.2, 6.4, 3.24),
        "freya_bed":         (17.2, 7.6, 3.24),

        "market_north":      (0.0, 8.2, 3.02),
        "stair1_bot":        (0.0, 10.4, 3.05),
        "stair1_mid":        (0.0, 13.5, 5.15),
        "stair1_top":        (0.0, 16.8, 7.22),

        # Tier 2 Wind District / Sacred Tree Plaza (Z = 7.2)
        "plaza_south":       (0.0, 17.5, 7.22),
        "plaza_west":        (-7.2, 23.6, 7.22),
        "plaza_east":        (7.2, 23.6, 7.22),
        "plaza_north":       (0.0, 30.2, 7.22),
        "sacred_bench_sw":   (-5.4, 19.2, 7.22),
        "sacred_bench_se":   (5.4, 19.2, 7.22),
        "meadhall_front":    (9.4, 23.8, 7.22),
        "soren_door_out":    (-9.2, 23.6, 7.22),
        "soren_home_in":     (-12.6, 23.6, 7.45),
        "soren_bed":         (-15.2, 21.8, 7.45),

        "stair2_bot":        (0.0, 31.0, 7.24),
        "stair2_mid":        (0.0, 34.4, 9.55),
        "stair2_top":        (0.0, 37.8, 11.82),

        # Tier 3 Cloud District / Jarl's Keep Summit (Z = 11.8)
        "keep_courtyard":    (0.0, 39.2, 11.82),
        "keep_overlook_w":   (-8.2, 38.6, 11.82),
        "keep_overlook_e":   (8.2, 38.6, 11.82),
        "keep_porch":        (0.0, 41.0, 12.20),
    }

    edges = [
        ("tundra_bridge_s", "tundra_bridge_mid"),
        ("tundra_bridge_s", "tundra_windmill"),
        ("tundra_windmill", "wheat_field"),
        ("tundra_windmill", "west_trail_s"),
        ("west_trail_s", "approach_mid"),
        ("west_trail_s", "standing_stones"),
        ("tundra_bridge_mid", "tundra_bridge_n"),
        ("tundra_bridge_n", "approach_mid"),
        ("tundra_bridge_n", "river_campfire"),
        ("river_campfire", "fishing_pier"),
        ("river_campfire", "tundra_watchtower"),
        ("tundra_watchtower", "east_trail_s"),
        ("east_trail_s", "approach_mid"),
        ("east_trail_s", "woods_camp"),
        ("approach_mid", "city_gate_out"),
        ("city_gate_out", "city_gate_in"),
        ("city_gate_in", "forge_yard"),
        ("city_gate_in", "market_south"),
        ("city_gate_in", "astrid_door_out"),
        ("forge_yard", "ulfrik_door_out"),
        ("forge_yard", "noticeboard_spot"),
        ("ulfrik_door_out", "ulfrik_home_in"),
        ("ulfrik_home_in", "ulfrik_bed"),
        ("astrid_door_out", "astrid_home_in"),
        ("astrid_home_in", "astrid_bed"),
        ("astrid_door_out", "market_south"),
        ("market_south", "noticeboard_spot"),
        ("market_south", "market_well_w"),
        ("market_south", "market_well_e"),
        ("noticeboard_spot", "stall_crafts"),
        ("market_well_w", "stall_produce"),
        ("market_well_w", "market_north"),
        ("stall_produce", "stall_bakery"),
        ("stall_produce", "alden_door_out"),
        ("alden_door_out", "alden_home_in"),
        ("alden_home_in", "alden_bed"),
        ("stall_bakery", "market_north"),
        ("market_well_e", "stall_crafts"),
        ("market_well_e", "tavern_firepit"),
        ("market_well_e", "market_north"),
        ("tavern_firepit", "tavern_door_out"),
        ("tavern_firepit", "market_north"),
        ("tavern_door_out", "tavern_inside"),
        ("tavern_inside", "tavern_bar"),
        ("tavern_inside", "freya_bed"),
        ("market_north", "stair1_bot"),
        ("stair1_bot", "stair1_mid"),
        ("stair1_mid", "stair1_top"),
        ("stair1_top", "plaza_south"),
        ("plaza_south", "sacred_bench_sw"),
        ("plaza_south", "sacred_bench_se"),
        ("sacred_bench_sw", "plaza_west"),
        ("sacred_bench_se", "plaza_east"),
        ("plaza_west", "soren_door_out"),
        ("plaza_west", "plaza_north"),
        ("soren_door_out", "soren_home_in"),
        ("soren_home_in", "soren_bed"),
        ("plaza_east", "meadhall_front"),
        ("plaza_east", "plaza_north"),
        ("plaza_north", "stair2_bot"),
        ("stair2_bot", "stair2_mid"),
        ("stair2_mid", "stair2_top"),
        ("stair2_top", "keep_courtyard"),
        ("keep_courtyard", "keep_overlook_w"),
        ("keep_courtyard", "keep_overlook_e"),
        ("keep_courtyard", "keep_porch"),
    ]

    nodes_three = {nid: b2t(*pos) for nid, pos in raw_nodes.items()}

    # Interactive Smart Objects & Doors Registry!
    doors = [
        {"id": "Door_Blacksmith", "label": "Ulfrik's Cottage Door", "pos": b2t(9.9, -5.8, 3.2), "openAngle": 1.45},
        {"id": "Door_Tavern",     "label": "Bannered Tavern Door",  "pos": b2t(9.2, 5.8, 3.2),  "openAngle": 1.45},
        {"id": "Door_Astrid",     "label": "Astrid's Cottage Door", "pos": b2t(-10.2, -5.2, 3.2), "openAngle": 1.45},
        {"id": "Door_Alden",      "label": "Alden's Cottage Door",  "pos": b2t(-10.7, 3.6, 3.2),  "openAngle": 1.45},
        {"id": "Door_Soren",      "label": "Soren's Sanctuary Door","pos": b2t(-9.9, 23.6, 7.4),  "openAngle": 1.45},
    ]

    smart_objects = {
        "blacksmith_forge": {
            "label": "Blacksmith's Forge & Anvil",
            "waypoint": "forge_yard",
            "facePos": b2t(7.4, -6.2, 3.8),
            "district": "Plains District",
            "affordances": ["work_forge", "warm_hands"],
            "anim": "Work",
        },
        "market_produce": {
            "label": "Market Produce Stall",
            "waypoint": "stall_produce",
            "facePos": b2t(-5.6, 1.5, 3.9),
            "district": "Market Square",
            "affordances": ["tend_stall", "get_food", "browse"],
            "anim": "Talk",
        },
        "market_bakery": {
            "label": "Market Bakery Stall",
            "waypoint": "stall_bakery",
            "facePos": b2t(-5.4, 5.8, 3.9),
            "district": "Market Square",
            "affordances": ["get_food", "browse"],
            "anim": "PickUp",
        },
        "town_noticeboard": {
            "label": "Town Noticeboard",
            "waypoint": "noticeboard_spot",
            "facePos": b2t(4.0, -2.4, 4.5),
            "district": "Market Square",
            "affordances": ["read_notes", "post_note"],
            "anim": "Observe",
        },
        "market_well": {
            "label": "Stone Town Well",
            "waypoint": "market_well_w",
            "facePos": b2t(0.0, 1.0, 3.8),
            "district": "Market Square",
            "affordances": ["rest", "draw_water"],
            "anim": "Idle",
        },
        "tavern_firepit": {
            "label": "Tavern Outdoor Firepit & Benches",
            "waypoint": "tavern_firepit",
            "facePos": b2t(6.2, 6.2, 3.5),
            "district": "Plains District",
            "affordances": ["sit_and_warm", "eat_meal", "socialize"],
            "anim": "Sit",
        },
        "tavern_bar": {
            "label": "Bannered Tavern Bar & Hearth (Indoors)",
            "waypoint": "tavern_bar",
            "facePos": b2t(14.2, 5.8, 4.0),
            "district": "Bannered Tavern",
            "affordances": ["tend_bar", "eat_meal", "drink_mead", "socialize"],
            "anim": "Work",
        },
        "sacred_tree_plaza": {
            "label": "Sacred Blossoming Tree Bench",
            "waypoint": "sacred_bench_sw",
            "facePos": b2t(0.0, 23.6, 8.8),
            "district": "Wind District",
            "affordances": ["sit_and_reflect", "observe_nature", "socialize"],
            "anim": "Sit",
        },
        "meadhall_yard": {
            "label": "Companions Mead Hall Terrace",
            "waypoint": "meadhall_front",
            "facePos": b2t(14.2, 23.8, 8.5),
            "district": "Wind District",
            "affordances": ["observe", "patrol"],
            "anim": "Observe",
        },
        "keep_overlook": {
            "label": "Jarl's Keep Panoramic Overlook",
            "waypoint": "keep_overlook_w",
            "facePos": b2t(-2.0, 10.0, 8.0),
            "district": "Cloud District",
            "affordances": ["gaze_at_horizon", "patrol", "reflect"],
            "anim": "Observe",
        },
        "city_gate_post": {
            "label": "Main City Gate Guard Post",
            "waypoint": "city_gate_in",
            "facePos": b2t(0.0, -24.0, 2.5),
            "district": "City Gate",
            "affordances": ["patrol", "watch_road"],
            "anim": "Observe",
        },
        "tundra_stream_bridge": {
            "label": "Tundra Mountain Stream Bridge",
            "waypoint": "tundra_bridge_mid",
            "facePos": b2t(-12.0, -35.0, 0.2),
            "district": "Outer Tundra",
            "affordances": ["gather_herbs", "gaze_at_horizon", "wander"],
            "anim": "Observe",
        },
        "tundra_windmill": {
            "label": "Outer Farmstead & Windmill",
            "waypoint": "tundra_windmill",
            "facePos": b2t(-26.0, -42.0, 3.0),
            "district": "Outer Farmstead",
            "affordances": ["buy_wheat", "explore", "observe"],
            "anim": "Observe",
        },
        "wheat_field": {
            "label": "Golden Wheat Fields",
            "waypoint": "wheat_field",
            "facePos": b2t(-28.0, -52.0, 1.0),
            "district": "Outer Farmstead",
            "affordances": ["gather_wheat", "explore", "reflect"],
            "anim": "PickUp",
        },
        "fishing_pier": {
            "label": "Mountain Stream Fishing Pier",
            "waypoint": "fishing_pier",
            "facePos": b2t(16.0, -36.0, -0.3),
            "district": "Riverbank",
            "affordances": ["fish", "gather_herbs", "explore"],
            "anim": "Work",
        },
        "river_campfire": {
            "label": "Riverside Traveler's Campfire",
            "waypoint": "river_campfire",
            "facePos": b2t(13.4, -27.5, 0.5),
            "district": "Riverbank",
            "affordances": ["sit_and_warm", "eat_meal", "reflect"],
            "anim": "Sit",
        },
        "standing_stones": {
            "label": "Ancient Nordic Standing Stones Shrine",
            "waypoint": "standing_stones",
            "facePos": b2t(-44.0, 8.0, 2.5),
            "district": "Western Ridge",
            "affordances": ["explore", "reflect", "gather_herbs"],
            "anim": "Observe",
        },
        "woods_camp": {
            "label": "Eastern Pine Woods Timber Camp",
            "waypoint": "woods_camp",
            "facePos": b2t(44.0, 12.0, 1.5),
            "district": "Eastern Woods",
            "affordances": ["chop_wood", "explore", "gather_herbs"],
            "anim": "Work",
        },
        "outer_watchtower": {
            "label": "Southeast Tundra Watchtower",
            "waypoint": "tundra_watchtower",
            "facePos": b2t(28.0, -32.0, 4.0),
            "district": "Tundra Watch",
            "affordances": ["patrol", "gaze_at_horizon", "explore"],
            "anim": "Observe",
        },
        # Personal Beds Inside Each Townsfolk's Walkable Home!
        "bed_ulfrik": {"label": "Ulfrik's Bed (Indoors)", "waypoint": "ulfrik_bed", "facePos": b2t(12.0, -5.8, 3.6), "district": "Ulfrik's Cottage", "affordances": ["sleep"], "anim": "Sleep"},
        "bed_astrid": {"label": "Astrid's Bed (Indoors)", "waypoint": "astrid_bed", "facePos": b2t(-12.0, -5.2, 3.6), "district": "Astrid's Cottage", "affordances": ["sleep"], "anim": "Sleep"},
        "bed_alden":  {"label": "Alden's Bed (Indoors)",  "waypoint": "alden_bed",  "facePos": b2t(-12.0, 3.6, 3.6),  "district": "Alden's Cottage",  "affordances": ["sleep"], "anim": "Sleep"},
        "bed_soren":  {"label": "Soren's Bed (Indoors)",  "waypoint": "soren_bed",  "facePos": b2t(-12.0, 23.6, 7.8), "district": "Soren's Sanctuary","affordances": ["sleep", "study"], "anim": "Sleep"},
        "bed_freya":  {"label": "Freya's Bed (Tavern)",   "waypoint": "freya_bed",  "facePos": b2t(14.0, 5.8, 3.6),   "district": "Bannered Tavern",  "affordances": ["sleep"], "anim": "Sleep"},
    }

    # Brazier light coordinates in Three.js space for dynamic dusk/night illumination & user clicking!
    braziers = [
        {"id": "Brazier_GateL",      "pos": b2t(-3.2, -8.5, 4.3)},
        {"id": "Brazier_GateR",      "pos": b2t(3.2, -8.5, 4.3)},
        {"id": "Brazier_Stair1L",    "pos": b2t(-3.4, 10.2, 4.3)},
        {"id": "Brazier_Stair1R",    "pos": b2t(3.4, 10.2, 4.3)},
        {"id": "Brazier_PlazaL",     "pos": b2t(-4.8, 17.5, 8.5)},
        {"id": "Brazier_PlazaR",     "pos": b2t(4.8, 17.5, 8.5)},
        {"id": "Brazier_KeepStairL", "pos": b2t(-3.2, 31.0, 8.5)},
        {"id": "Brazier_KeepStairR", "pos": b2t(3.2, 31.0, 8.5)},
        {"id": "Brazier_KeepTopL",   "pos": b2t(-4.2, 38.2, 13.1)},
        {"id": "Brazier_KeepTopR",   "pos": b2t(4.2, 38.2, 13.1)},
        {"id": "Forge_Fire",         "pos": b2t(7.9, -6.2, 4.3)},
        {"id": "Tavern_Firepit",     "pos": b2t(6.2, 6.2, 3.9)},
        {"id": "StandingStones_Fire","pos": b2t(-44.0, 5.8, ww.get_terrain_z(-44.0, 5.8) + 1.65)},
        {"id": "RiverCamp_Fire",     "pos": b2t(13.4, -27.5, ww.get_terrain_z(13.4, -27.5) + 0.55)},
    ]

    return {
        "nodes": nodes_three,
        "edges": edges,
        "doors": doors,
        "smartObjects": smart_objects,
        "braziers": braziers,
    }


def main():
    # 1. Rebuild updated native whiterun_world.blend (with hollow interiors & hinged doors!)
    ww.clear_scene()
    col_land = ww.make_collection("01_Tundra_Landscape_And_Mountains")
    col_walls = ww.make_collection("02_City_Walls_And_Gate")
    col_t1 = ww.make_collection("03_Tier1_Plains_Market_Forge_Tavern")
    col_t2 = ww.make_collection("04_Tier2_Wind_SacredTree_MeadHall")
    col_t3 = ww.make_collection("05_Tier3_Cloud_JarlsKeep")
    col_cam = ww.make_collection("06_Lighting_And_Cameras")

    native_mats = ww.build_materials()
    ww.build_landscape(col_land, native_mats)
    ww.build_city_walls_and_gate(col_walls, native_mats)
    ww.build_tier1_plains_district(col_t1, native_mats)
    ww.build_tier2_wind_district(col_t2, native_mats)
    ww.build_tier3_keep(col_t3, native_mats)
    ww.build_world_and_lighting(col_cam, native_mats)
    ww.build_cameras(col_cam)
    ww.configure_render()
    bpy.ops.wm.save_as_mainfile(filepath=ww.BLEND_OUT)
    print(f"UPDATED NATIVE BLEND WITH WALKABLE INTERIORS: {ww.BLEND_OUT}")

    # 2. Rebuild cleanly with web-packed PBR textures & vertex-colored mountains for GLB export!
    ww.clear_scene()
    col_land = ww.make_collection("Landscape")
    col_walls = ww.make_collection("Walls")
    col_t1 = ww.make_collection("Tier1")
    col_t2 = ww.make_collection("Tier2")
    col_t3 = ww.make_collection("Tier3")

    tex = build_textures()
    web_mats = build_web_materials(tex)
    ww.build_landscape(col_land, web_mats)
    ww.build_city_walls_and_gate(col_walls, web_mats)
    ww.build_tier1_plains_district(col_t1, web_mats)
    ww.build_tier2_wind_district(col_t2, web_mats)
    ww.build_tier3_keep(col_t3, web_mats)

    # Remove Blender lights (Three.js drives dynamic Day/Night lighting + flickering braziers!)
    for obj in list(bpy.data.objects):
        if obj.type == 'LIGHT':
            bpy.data.objects.remove(obj, do_unlink=True)

    # Bake elevation colors into Whiterun_Valley_Terrain vertex colors + box UV all textured meshes
    terr = bpy.data.objects.get("Whiterun_Valley_Terrain")
    if terr:
        bake_terrain_vertex_colors(terr)

    for obj in list(bpy.data.objects):
        if obj.type == 'MESH' and obj.name != "Whiterun_Valley_Terrain":
            auto_box_uv(obj, scale=0.35)

    bpy.ops.export_scene.gltf(
        filepath=GLB_OUT,
        export_format='GLB',
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_apply=True,
        export_yup=True,
    )
    kb = os.path.getsize(GLB_OUT) / 1024.0
    print(f"EXPORTED WHITERUN WEB GLB: {GLB_OUT} ({kb:.1f} KB)")

    # 3. Export synchronized 3D A* NavGraph & Smart Objects JSON
    nav_data = build_navgraph_json()
    with open(NAV_OUT, "w", encoding="utf-8") as f:
        json.dump(nav_data, f, indent=2)
    print(f"EXPORTED NAVGRAPH JSON: {NAV_OUT} ({len(nav_data['nodes'])} waypoints, {len(nav_data['smartObjects'])} smart objects, {len(nav_data['doors'])} doors)")


if __name__ == "__main__":
    main()
