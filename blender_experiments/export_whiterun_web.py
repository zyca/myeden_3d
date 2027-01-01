"""
Exports the Expanded, Seamless Whiterun 3-Tier Citadel (zero house overlaps, flush stairways,
walkable Bakery, Temple of the Blossoming Grove, Whiterun Stables, and 5 citizen cottages) into:
  1. blender_experiments/whiterun_world.blend
  2. public/models/whiterun_world.glb
  3. public/models/whiterun_navgraph.json (synchronized 3D A* graph + Smart Objects + 7 Hinged Doors!)
"""

import bpy
import math
import json
import os
import sys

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
        # Irregular Skyrim Nordic fieldstone courses with warm ochre/slate variation & mossy mortar!
        rows, cols = 8, 5
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        row_shift = hash2(ri, 17) * 0.65
        rx = u * cols + row_shift
        ci = int(math.floor(rx))
        fx = rx - ci
        # Slight hand-hewn wavy mortar edges
        wobble = (smooth_noise(u, v, 16) - 0.5) * 0.06
        if fy + wobble < 0.065 or fx + wobble < 0.048:
            moss = smooth_noise(u, v, 10)
            return (0.065, 0.072 + 0.03 * moss, 0.058)
        h1 = hash2(ci % cols, ri % rows)
        h2 = hash2((ci + 3) % cols, (ri + 7) % rows)
        n = smooth_noise(u, v, 12) * 0.6 + smooth_noise(u, v, 28) * 0.4
        base = 0.19 + 0.12 * h1 + 0.08 * n
        warm = (h2 - 0.5) * 0.045
        moss_hint = max(0.0, smooth_noise(u, v, 6) - 0.68) * 0.16
        return (
            max(0.04, min(0.9, base + warm - moss_hint * 0.4)),
            max(0.04, min(0.9, base * 0.97 + moss_hint * 0.35)),
            max(0.04, min(0.9, base * 0.91 - warm - moss_hint * 0.3)),
        )

    def cobble_px(u, v):
        rows, cols = 10, 6
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        rx = u * cols + (0.48 if ri % 2 else 0.0) + (hash2(ri, 31) - 0.5) * 0.2
        ci = int(math.floor(rx))
        fx = rx - ci
        # Rounded worn edges + earthy dirt between flagstones
        dx = min(fx, 1.0 - fx)
        dy = min(fy, 1.0 - fy)
        edge = min(dx * 1.4, dy)
        if edge < 0.08:
            return (0.085, 0.076, 0.060)
        h = hash2(ci % cols, ri % rows)
        n = smooth_noise(u, v, 18)
        base = 0.18 + 0.11 * h + 0.05 * n
        return (base * 1.03, base * 0.98, base * 0.89)

    def plaster_px(u, v):
        # Weathered Nordic wattle-and-daub plaster with organic trowel warmth & subtle soot/earth mottling
        n1 = smooth_noise(u, v, 6)
        n2 = smooth_noise(u, v, 18)
        n3 = smooth_noise(u, v, 36)
        val = 0.44 + 0.12 * n1 + 0.06 * n2 + 0.03 * n3
        return (val * 1.05, val * 0.96, val * 0.80)

    def shingle_px(u, v):
        rows, cols = 12, 8
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        rx = u * cols + (0.5 if ri % 2 else 0.0)
        ci = int(math.floor(rx))
        fx = rx - ci
        if fy < 0.09 or fx < 0.05:
            return (0.035, 0.032, 0.030)
        h = hash2(ci % cols, ri % rows)
        grain = smooth_noise(u, v, 24)
        b = 0.095 + 0.065 * h + 0.025 * grain
        return (b * 1.02, b * 0.96, b * 0.90)

    def timber_px(u, v):
        grain = 0.5 + 0.5 * math.sin(v * 44.0 + smooth_noise(u, v, 8) * 4.2)
        knot = smooth_noise(u, v, 14)
        return (0.105 + 0.065 * grain + 0.02 * knot, 0.062 + 0.038 * grain, 0.032 + 0.018 * grain)

    def plank_px(u, v):
        rows = 8
        ry = v * rows
        ri = int(math.floor(ry))
        fy = ry - ri
        if fy < 0.05:
            return (0.06, 0.035, 0.018)
        h = hash2(ri, 5)
        g = 0.5 + 0.5 * math.sin(v * 42.0 + smooth_noise(u, v, 8) * 2.8)
        return (0.23 + 0.08 * h + 0.035 * g, 0.135 + 0.05 * h + 0.02 * g, 0.062 + 0.024 * h)

    def thatch_px(u, v):
        straw = 0.5 + 0.5 * math.sin(u * 95.0 + smooth_noise(u, v, 12) * 3.0)
        n = smooth_noise(u, v, 16) * 0.6 + smooth_noise(u, v, 32) * 0.4
        return (0.26 + 0.14 * n + 0.05 * straw, 0.19 + 0.10 * n + 0.03 * straw, 0.082 + 0.045 * n)

    tex["stone"] = make_image("Tex_NordicStone", 512, stone_px)
    tex["cobble"] = make_image("Tex_Cobble", 512, cobble_px)
    tex["plaster"] = make_image("Tex_Plaster", 256, plaster_px)
    tex["shingle"] = make_image("Tex_Shingle", 256, shingle_px)
    tex["timber"] = make_image("Tex_Timber", 256, timber_px)
    tex["plank"] = make_image("Tex_Plank", 256, plank_px)
    tex["thatch"] = make_image("Tex_Thatch", 256, thatch_px)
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
    """Exact analytical slope- & elevation-driven Skyrim Whiterun tundra + dark striated granite cliffs + snow ridges!"""
    mesh = terr_obj.data
    vcol = mesh.color_attributes.new(name="Col", type='BYTE_COLOR', domain='CORNER')
    stops = [
        (-1.2, (0.09, 0.13, 0.055)),  # lush mossy riverbank
        (0.8,  (0.30, 0.23, 0.082)),  # golden Skyrim tundra grass
        (6.5,  (0.22, 0.19, 0.085)),  # dry highland moss & heather
        (14.0, (0.14, 0.145, 0.135)), # sub-alpine scree
        (24.0, (0.16, 0.175, 0.205)), # dark Nordic granite base
        (34.0, (0.62, 0.67, 0.74)),   # snow-dusted highland ridge
        (50.0, (0.86, 0.90, 0.95)),   # crisp alpine summit snow
        (85.0, (0.94, 0.96, 0.99)),
    ]

    def sample_color(x, y, z):
        # Analytical gradient directly from get_terrain_z (100% independent of cached normals!)
        eps = 1.2
        dzx = (ww.get_terrain_z(x + eps, y) - ww.get_terrain_z(x - eps, y)) / (2.0 * eps)
        dzy = (ww.get_terrain_z(x, y + eps) - ww.get_terrain_z(x, y - eps)) / (2.0 * eps)
        slope = math.hypot(dzx, dzy)

        n = (
            math.sin(x * 0.075 + y * 0.055) * 2.4
            + math.cos(x * 0.16 - y * 0.13) * 1.4
            + math.sin(x * 0.34 + y * 0.29) * 0.6
        )
        zn = z + n
        base = (0.94, 0.96, 0.99)
        for i in range(len(stops) - 1):
            z0, c0 = stops[i]
            z1, c1 = stops[i + 1]
            if zn <= z1:
                t = max(0.0, min(1.0, (zn - z0) / max(1e-5, z1 - z0)))
                base = (
                    c0[0] + (c1[0] - c0[0]) * t,
                    c0[1] + (c1[1] - c0[1]) * t,
                    c0[2] + (c1[2] - c0[2]) * t,
                )
                break

        # CRITICAL SKYRIM ALPINE REALISM: Steep mountain slopes (slope > 0.42) expose dark striated Nordic granite!
        # Snow clings realistically to summit caps, gullies, and flatter shoulders!
        if z > 5.0 and slope > 0.34:
            steep = max(0.0, min(1.0, (slope - 0.34) / 0.58))
            strata = 0.68 + 0.28 * math.sin(z * 0.85 + x * 0.14 - y * 0.11) + 0.14 * math.cos(x * 0.26 + y * 0.21)
            rock = (0.125 * strata, 0.135 * strata, 0.162 * strata)
            # Crisp snow streaks clinging inside vertical mountain gullies & high summit caps
            gully_snow = max(0.0, math.sin(x * 0.14 - y * 0.10 + z * 0.08)) * (0.48 if z > 28.0 else 0.18)
            cap_snow = max(0.0, (z - 52.0) / 26.0) * 0.42
            blend = max(0.0, min(0.92, steep * 0.96 - gully_snow - cap_snow))
            base = (
                base[0] * (1.0 - blend) + rock[0] * blend,
                base[1] * (1.0 - blend) + rock[1] * blend,
                base[2] * (1.0 - blend) + rock[2] * blend,
            )

        # Warm sunlit grass/heather variation across the golden tundra valley floor
        if z < 7.0:
            patch = 0.5 + 0.5 * math.sin(x * 0.09 - y * 0.08)
            base = (
                base[0] * (0.90 + 0.18 * patch),
                base[1] * (0.92 + 0.14 * patch),
                base[2] * (0.88 + 0.12 * patch),
            )
        return (base[0], base[1], base[2], 1.0)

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

    # Exact [0..1] full-cloth UV mapping for Whiterun Heraldic Banners so the Horse-Head Crest centers cleanly!
    if "Banner" in obj.name and "BanneredHall" not in obj.name:
        xs = [v.co.x for v in mesh.vertices]
        zs = [v.co.z for v in mesh.vertices]
        min_x, max_x = min(xs), max(xs)
        min_z, max_z = min(zs), max(zs)
        dx = max(1e-4, max_x - min_x)
        dz = max(1e-4, max_z - min_z)
        for poly in mesh.polygons:
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                uv_layer[li].uv = ((v.x - min_x) / dx, (v.z - min_z) / dz)
        return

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
        "plaster": make_web_mat("Mat_Plaster", rough=0.88, img=tex["plaster"], uv_scale=(0.4, 0.4)),
        "cloth_red": make_web_mat("Mat_cloth_red", color=(0.52, 0.10, 0.08, 1.0), rough=0.84),
        "cloth_gold": make_web_mat("Mat_cloth_gold", color=(0.70, 0.48, 0.10, 1.0), rough=0.84),
        "cloth_green": make_web_mat("Mat_cloth_green", color=(0.13, 0.32, 0.15, 1.0), rough=0.84),
        "cloth_cream": make_web_mat("Mat_cloth_cream", color=(0.68, 0.62, 0.50, 1.0), rough=0.84),
        "iron": make_web_mat("Mat_Iron", color=(0.10, 0.105, 0.115, 1.0), rough=0.40, metal=0.85),
        "fire_glow": make_web_mat("Mat_FireGlow", color=(0.45, 0.10, 0.02, 1.0), rough=0.60, emission=(0.90, 0.22, 0.02, 1.0), em_str=1.20),
        "warm_window": make_web_mat("Mat_WarmWindow", color=(1.0, 0.80, 0.42, 1.0), rough=0.2, emission=(1.0, 0.72, 0.30, 1.0), em_str=2.2),
        "water": make_web_mat("Mat_MountainWater", color=(0.08, 0.22, 0.30, 1.0), rough=0.06, metal=0.25),
        "pine": make_web_mat("Mat_PineFoliage", color=(0.06, 0.16, 0.065, 1.0), rough=0.80),
        "bark": make_web_mat("Mat_Bark", color=(0.11, 0.072, 0.042, 1.0), rough=0.92),
        "sacred_blossom": make_web_mat("Mat_SacredBlossom", color=(0.90, 0.56, 0.66, 1.0), rough=0.55),
        "boulder": make_web_mat("Mat_Boulder", color=(0.18, 0.185, 0.19, 1.0), rough=0.88),
    }


def build_navgraph_json():
    """
    Synchronized 3D A* Waypoint Navigation Graph for the Expanded Seamless Citadel!
    Every stair waypoint sits EXACTLY on the flush tread slope (ZERO jumping or clipping!).
    """
    raw_nodes = {
        # Outer Tundra, Stables, Bridge, Pier, Standing Stones, Sawmill & Cliff Vista
        "tundra_bridge_s":   (2.5, -43.5, ww.get_terrain_z(2.5, -43.5) + 0.08),
        "tundra_bridge_mid": (2.5, -38.0, 0.65),
        "tundra_bridge_n":   (1.8, -32.2, ww.get_terrain_z(1.8, -32.2) + 0.08),
        "approach_mid":      (0.0, -24.2, 0.74),
        "gate_ramp_mid":     (0.0, -19.0, 1.88),
        "stables_yard":      (-12.5, -24.5, ww.get_terrain_z(-12.5, -24.5) + 0.10),
        "tundra_windmill":   (-20.0, -42.5, ww.get_terrain_z(-20.0, -42.5) + 0.08),
        "wheat_field":       (-29.5, -52.5, ww.get_terrain_z(-29.5, -52.5) + 0.08),
        "fishing_pier":      (16.0, -33.5, 0.12),
        "river_campfire":    (13.5, -29.2, ww.get_terrain_z(13.5, -29.2) + 0.08),
        "tundra_watchtower": (25.5, -31.5, ww.get_terrain_z(25.5, -31.5) + 0.08),
        "west_trail_s":      (-34.0, -18.0, ww.get_terrain_z(-34.0, -18.0) + 0.08),
        "standing_stones":   (-48.0, 9.5, ww.get_terrain_z(-48.0, 9.5) + 0.25),
        "east_trail_s":      (34.0, -14.0, ww.get_terrain_z(34.0, -14.0) + 0.08),
        "sawmill_yard":      (41.0, -4.2, ww.get_terrain_z(41.0, -4.2) + 0.08),
        "woods_camp":        (47.5, 13.8, ww.get_terrain_z(47.5, 13.8) + 0.08),
        "cliff_vista":       (43.5, 40.5, ww.get_terrain_z(43.5, 40.5) + 0.48),

        # City Gate & Expanded Tier 1 Plains District (Z = 3.02, Y in [-14..14])
        "city_gate_out":     (0.0, -14.2, 3.02),
        "city_gate_in":      (0.0, -10.5, 3.02),
        "east_lane_s":       (9.5, -7.2, 3.02),
        "forge_yard":        (11.0, -7.2, 3.02),
        "ulfrik_door_out":   (17.1, -7.2, 3.02),
        "ulfrik_home_in":    (20.6, -7.2, 3.24),
        "ulfrik_bed":        (23.1, -5.6, 3.24),

        "market_south":      (0.0, -4.8, 3.02),
        "noticeboard_spot":  (4.8, -6.4, 3.02),
        "market_well_w":     (-3.2, 1.5, 3.02),
        "market_well_e":     (3.2, 1.5, 3.02),
        "stall_produce":     (-5.4, 0.5, 3.02),
        "stall_bakery":      (-5.2, 6.4, 3.02),
        "stall_crafts":      (5.4, 0.5, 3.02),
        "stall_herbs":       (5.2, 6.4, 3.02),

        # West Residential & Bakery Lane (X ~ -13.. -16, completely open cobblestone street!)
        "west_lane_s":       (-13.5, -7.8, 3.02),
        "astrid_door_out":   (-16.6, -7.8, 3.02),
        "astrid_home_in":    (-20.2, -7.8, 3.24),
        "astrid_bed":        (-22.6, -9.2, 3.24),

        "west_lane_mid":     (-13.5, 0.8, 3.02),
        "alden_door_out":    (-16.6, 0.8, 3.02),
        "alden_home_in":     (-20.2, 0.8, 3.24),
        "alden_bed":         (-22.6, -0.8, 3.24),

        "west_lane_n":       (-13.5, 9.4, 3.02),
        "bakery_door_out":   (-16.4, 9.4, 3.02),
        "bakery_inside":     (-20.0, 9.4, 3.24),

        # Northeast Tavern Quarter
        "tavern_firepit":    (10.0, 7.6, 3.02),
        "tavern_door_out":   (15.2, 7.6, 3.02),
        "tavern_inside":     (19.2, 7.6, 3.24),
        "tavern_bar":        (21.8, 8.2, 3.24),
        "freya_bed":         (23.8, 9.4, 3.24),

        # Seamless Stairway #1 (Exact linear tread slope Y=14..21, Z=3.02..7.22!)
        "market_north":      (0.0, 11.2, 3.02),
        "stair1_bot":        (0.0, 13.8, 3.02),
        "stair1_mid":        (0.0, 17.5, 5.12),
        "stair1_top":        (0.0, 21.3, 7.22),

        # Expanded Tier 2 Wind District (Z = 7.22, Y in [21..41])
        "plaza_south":       (0.0, 22.8, 7.22),
        "plaza_west":        (-9.0, 31.0, 7.22),
        "plaza_east":        (9.0, 31.0, 7.22),
        "plaza_north":       (0.0, 39.2, 7.22),
        "sacred_bench_sw":   (-5.5, 25.8, 7.22),
        "sacred_bench_se":   (5.5, 25.8, 7.22),
        "meadhall_front":    (13.8, 31.0, 7.22),
        "jorrvaskr_door_out":(14.5, 31.0, 7.22),
        "jorrvaskr_inside":  (17.5, 31.0, 7.68),
        "jorrvaskr_hearth":  (18.0, 29.2, 7.68),

        "soren_door_out":    (-14.6, 26.6, 7.22),
        "soren_home_in":     (-18.2, 26.6, 7.45),
        "soren_bed":         (-20.9, 24.9, 7.45),

        "temple_door_out":   (-14.6, 36.2, 7.22),
        "temple_inside":     (-18.6, 36.2, 7.45),

        # Seamless Stairway #2 (Exact linear tread slope Y=41..48, Z=7.22..11.82!)
        "stair2_bot":        (0.0, 40.8, 7.22),
        "stair2_mid":        (0.0, 44.5, 9.52),
        "stair2_top":        (0.0, 48.3, 11.82),

        # Expanded Tier 3 Cloud District & Walkable Dragonsreach Keep Interior (Z = 11.82 -> 12.34)
        "keep_courtyard":    (0.0, 50.2, 11.82),
        "keep_overlook_w":   (-11.0, 49.8, 11.82),
        "keep_overlook_e":   (11.0, 49.8, 11.82),
        "keep_porch":        (0.0, 52.6, 12.32),
        "keep_entry":        (0.0, 55.6, 12.34),
        "keep_hall_w":       (-2.6, 58.6, 12.34),
        "keep_hall_e":       (2.6, 58.6, 12.34),
        "keep_throne_front": (0.0, 62.2, 12.34),
        "keep_throne":       (0.0, 64.45, 12.74),
        "keep_war_table":    (-3.2, 63.6, 12.34),
        "keep_feast_seat":   (3.6, 58.6, 12.34),
        "balgruuf_chest":    (4.0, 62.5, 12.34),
        "balgruuf_bed":      (5.6, 64.5, 12.34),
    }

    edges = [
        ("tundra_bridge_s", "tundra_bridge_mid"),
        ("tundra_bridge_s", "tundra_windmill"),
        ("tundra_windmill", "wheat_field"),
        ("tundra_windmill", "west_trail_s"),
        ("west_trail_s", "stables_yard"),
        ("west_trail_s", "standing_stones"),
        ("stables_yard", "approach_mid"),
        ("tundra_bridge_mid", "tundra_bridge_n"),
        ("tundra_bridge_n", "approach_mid"),
        ("tundra_bridge_n", "river_campfire"),
        ("river_campfire", "fishing_pier"),
        ("river_campfire", "tundra_watchtower"),
        ("tundra_watchtower", "east_trail_s"),
        ("east_trail_s", "approach_mid"),
        ("east_trail_s", "sawmill_yard"),
        ("sawmill_yard", "woods_camp"),
        ("woods_camp", "cliff_vista"),
        ("approach_mid", "gate_ramp_mid"),
        ("gate_ramp_mid", "city_gate_out"),
        ("city_gate_out", "city_gate_in"),
        ("city_gate_in", "market_south"),
        ("city_gate_in", "east_lane_s"),
        ("city_gate_in", "west_lane_s"),
        ("east_lane_s", "noticeboard_spot"),
        ("east_lane_s", "forge_yard"),
        ("forge_yard", "ulfrik_door_out"),
        ("ulfrik_door_out", "ulfrik_home_in"),
        ("ulfrik_home_in", "ulfrik_bed"),
        ("west_lane_s", "astrid_door_out"),
        ("west_lane_s", "market_south"),
        ("west_lane_s", "west_lane_mid"),
        ("astrid_door_out", "astrid_home_in"),
        ("astrid_home_in", "astrid_bed"),
        ("west_lane_mid", "alden_door_out"),
        ("west_lane_mid", "stall_produce"),
        ("west_lane_mid", "west_lane_n"),
        ("alden_door_out", "alden_home_in"),
        ("alden_home_in", "alden_bed"),
        ("west_lane_n", "bakery_door_out"),
        ("west_lane_n", "stall_bakery"),
        ("west_lane_n", "market_north"),
        ("bakery_door_out", "bakery_inside"),
        ("market_south", "noticeboard_spot"),
        ("market_south", "market_well_w"),
        ("market_south", "market_well_e"),
        ("noticeboard_spot", "stall_crafts"),
        ("market_well_w", "stall_produce"),
        ("market_well_w", "stall_bakery"),
        ("market_well_w", "market_north"),
        ("stall_produce", "stall_bakery"),
        ("stall_bakery", "market_north"),
        ("market_well_e", "stall_crafts"),
        ("market_well_e", "stall_herbs"),
        ("market_well_e", "market_north"),
        ("stall_crafts", "stall_herbs"),
        ("stall_herbs", "tavern_firepit"),
        ("stall_herbs", "market_north"),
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
        ("plaza_west", "temple_door_out"),
        ("plaza_west", "plaza_north"),
        ("soren_door_out", "soren_home_in"),
        ("soren_home_in", "soren_bed"),
        ("temple_door_out", "temple_inside"),
        ("plaza_east", "meadhall_front"),
        ("meadhall_front", "jorrvaskr_door_out"),
        ("jorrvaskr_door_out", "jorrvaskr_inside"),
        ("jorrvaskr_inside", "jorrvaskr_hearth"),
        ("plaza_east", "plaza_north"),
        ("plaza_north", "stair2_bot"),
        ("stair2_bot", "stair2_mid"),
        ("stair2_mid", "stair2_top"),
        ("stair2_top", "keep_courtyard"),
        ("keep_courtyard", "keep_overlook_w"),
        ("keep_courtyard", "keep_overlook_e"),
        ("keep_courtyard", "keep_porch"),
        ("keep_porch", "keep_entry"),
        ("keep_entry", "keep_hall_w"),
        ("keep_entry", "keep_hall_e"),
        ("keep_hall_w", "keep_throne_front"),
        ("keep_hall_w", "keep_war_table"),
        ("keep_hall_e", "keep_throne_front"),
        ("keep_hall_e", "keep_feast_seat"),
        ("keep_throne_front", "keep_throne"),
        ("keep_throne_front", "keep_war_table"),
        ("keep_throne_front", "balgruuf_chest"),
        ("balgruuf_chest", "balgruuf_bed"),
    ]

    nodes_three = {nid: b2t(*pos) for nid, pos in raw_nodes.items()}

    doors = [
        {"id": "Door_Blacksmith", "label": "Ulfrik's Cottage Door",    "pos": b2t(18.0, -7.2, 3.2),  "openAngle": 1.45, "outsideNode": "ulfrik_door_out",    "insideNode": "ulfrik_home_in",   "ownerId": "ulfrik"},
        {"id": "Door_Tavern",     "label": "Bannered Tavern Door",     "pos": b2t(16.0, 7.6, 3.2),   "openAngle": 1.45, "outsideNode": "tavern_door_out",    "insideNode": "tavern_inside",    "ownerId": "freya"},
        {"id": "Door_Astrid",     "label": "Astrid's Cottage Door",    "pos": b2t(-17.6, -7.8, 3.2), "openAngle": 1.45, "outsideNode": "astrid_door_out",    "insideNode": "astrid_home_in",   "ownerId": "astrid"},
        {"id": "Door_Alden",      "label": "Alden's Cottage Door",     "pos": b2t(-17.6, 0.8, 3.2),  "openAngle": 1.45, "outsideNode": "alden_door_out",     "insideNode": "alden_home_in",    "ownerId": "alden"},
        {"id": "Door_Bakery",     "label": "Whiterun Bakery Door",     "pos": b2t(-17.4, 9.4, 3.2),  "openAngle": 1.45, "outsideNode": "bakery_door_out",    "insideNode": "bakery_inside",    "ownerId": "astrid"},
        {"id": "Door_Soren",      "label": "Soren's Sanctuary Door",   "pos": b2t(-15.5, 26.6, 7.4), "openAngle": 1.45, "outsideNode": "soren_door_out",     "insideNode": "soren_home_in",    "ownerId": "soren"},
        {"id": "Door_Temple",     "label": "Blossoming Temple Door",   "pos": b2t(-15.4, 36.2, 7.4), "openAngle": 1.45, "outsideNode": "temple_door_out",    "insideNode": "temple_inside",    "ownerId": "soren"},
        {"id": "Door_MeadHall",   "label": "Jorrvaskr Mead Hall Door", "pos": b2t(15.85, 31.0, 7.6), "openAngle": 1.45, "outsideNode": "jorrvaskr_door_out", "insideNode": "jorrvaskr_inside", "ownerId": "alden"},
        {"id": "Door_KeepL",      "label": "Dragonsreach Keep Door L", "pos": b2t(-1.6, 54.0, 12.6), "openAngle": 1.45, "outsideNode": "keep_porch",         "insideNode": "keep_entry",       "ownerId": "balgruuf", "pairId": "Door_KeepR"},
        {"id": "Door_KeepR",      "label": "Dragonsreach Keep Door R", "pos": b2t(1.6, 54.0, 12.6),  "openAngle": -1.45,"outsideNode": "keep_porch",         "insideNode": "keep_entry",       "ownerId": "balgruuf", "pairId": "Door_KeepL"},
    ]

    smart_objects = {
        "blacksmith_forge": {
            "label": "Blacksmith's Forge & Anvil",
            "waypoint": "forge_yard",
            "facePos": b2t(13.4, -7.2, 3.8),
            "district": "Forge Quarter",
            "affordances": ["work_forge", "warm_hands"],
            "anim": "Work",
        },
        "market_produce": {
            "label": "Market Produce Stall",
            "waypoint": "stall_produce",
            "facePos": b2t(-7.4, 0.5, 3.9),
            "district": "Market Square",
            "affordances": ["tend_stall", "get_food", "browse"],
            "anim": "Talk",
        },
        "market_bakery": {
            "label": "Whiterun Hearth Bakery (Indoors — Fresh Bread & Oven)",
            "waypoint": "bakery_inside",
            "facePos": b2t(-21.8, 9.4, 3.9),
            "district": "Hearth Bakery",
            "affordances": ["get_food", "bake_bread", "warm_hands"],
            "anim": "PickUp",
        },
        "town_noticeboard": {
            "label": "Town Noticeboard",
            "waypoint": "noticeboard_spot",
            "facePos": b2t(4.8, -5.2, 4.5),
            "district": "Market Square",
            "affordances": ["read_notes", "post_note"],
            "anim": "Observe",
        },
        "market_well": {
            "label": "Stone Town Well",
            "waypoint": "market_well_w",
            "facePos": b2t(0.0, 1.5, 3.8),
            "district": "Market Square",
            "affordances": ["rest", "draw_water"],
            "anim": "Idle",
        },
        "tavern_firepit": {
            "label": "Tavern Outdoor Firepit & Benches",
            "waypoint": "tavern_firepit",
            "facePos": b2t(11.8, 7.6, 3.5),
            "district": "Tavern Quarter",
            "affordances": ["sit_and_warm", "eat_meal", "socialize"],
            "anim": "Sit",
        },
        "tavern_bar": {
            "label": "Bannered Tavern Bar & Hearth (Indoors)",
            "waypoint": "tavern_bar",
            "facePos": b2t(20.8, 7.6, 4.0),
            "district": "Bannered Tavern",
            "affordances": ["tend_bar", "eat_meal", "drink_mead", "socialize"],
            "anim": "Work",
        },
        "sacred_tree_plaza": {
            "label": "Sacred Blossoming Tree Bench",
            "waypoint": "sacred_bench_sw",
            "facePos": b2t(0.0, 31.0, 8.8),
            "district": "Wind District",
            "affordances": ["sit_and_reflect", "observe_nature", "socialize"],
            "anim": "Sit",
        },
        "blossoming_temple": {
            "label": "Temple of the Blossoming Grove (Indoors — Sanctuary & Healing)",
            "waypoint": "temple_inside",
            "facePos": b2t(-21.6, 36.2, 8.6),
            "district": "Blossoming Temple",
            "affordances": ["reflect", "pray", "brew_salve"],
            "anim": "Observe",
        },
        "meadhall_yard": {
            "label": "Companions Mead Hall & Training Yard",
            "waypoint": "meadhall_front",
            "facePos": b2t(19.0, 31.0, 8.5),
            "district": "Wind District",
            "affordances": ["observe", "patrol", "train"],
            "anim": "Observe",
        },
        "jorrvaskr_hall": {
            "label": "Jorrvaskr Great Mead Hall (Indoors — Hearth, Shields & Mead)",
            "waypoint": "jorrvaskr_hearth",
            "facePos": b2t(19.3, 31.0, 8.2),
            "district": "Jorrvaskr Hall",
            "affordances": ["sit_and_warm", "drink_mead", "train", "socialize"],
            "anim": "Sit",
            "indoor": True,
        },
        "keep_overlook": {
            "label": "Jarl's Keep Panoramic Overlook",
            "waypoint": "keep_overlook_w",
            "facePos": b2t(-2.0, 12.0, 8.0),
            "district": "Cloud District",
            "affordances": ["gaze_at_horizon", "patrol", "reflect"],
            "anim": "Observe",
        },
        "jarl_throne": {
            "label": "Dragonsreach High Throne (Indoors — Hold Court)",
            "waypoint": "keep_throne",
            "facePos": b2t(0.0, 56.0, 13.0),
            "district": "Dragonsreach Keep",
            "affordances": ["hold_court", "govern", "sit_and_reflect"],
            "anim": "Sit",
        },
        "keep_war_table": {
            "label": "Dragonsreach War & Hold Strategy Map Table (Indoors)",
            "waypoint": "keep_war_table",
            "facePos": b2t(-5.0, 63.8, 13.1),
            "district": "Dragonsreach Keep",
            "affordances": ["plan_defense", "study", "observe"],
            "anim": "Observe",
        },
        "keep_feast_hall": {
            "label": "Dragonsreach Great Hall Feast Table (Indoors)",
            "waypoint": "keep_feast_seat",
            "facePos": b2t(5.2, 58.6, 13.1),
            "district": "Dragonsreach Keep",
            "affordances": ["eat_meal", "drink_mead", "socialize"],
            "anim": "Sit",
        },
        "city_gate_post": {
            "label": "Main City Gate Guard Post",
            "waypoint": "city_gate_in",
            "facePos": b2t(0.0, -28.0, 2.5),
            "district": "City Gate",
            "affordances": ["patrol", "watch_road"],
            "anim": "Observe",
        },
        "whiterun_stables": {
            "label": "Whiterun Stables (Outside Gate — Paid Stable Work +7g)",
            "waypoint": "stables_yard",
            "facePos": b2t(-16.0, -23.0, 1.8),
            "district": "Whiterun Stables",
            "affordances": ["tend_stables", "explore", "socialize"],
            "anim": "Work",
        },
        "tundra_stream_bridge": {
            "label": "Tundra Mountain Stream Bridge",
            "waypoint": "tundra_bridge_mid",
            "facePos": b2t(-12.0, -38.0, 0.2),
            "district": "Outer Tundra",
            "affordances": ["gather_herbs", "gaze_at_horizon", "wander"],
            "anim": "Observe",
        },
        "tundra_windmill": {
            "label": "Outer Farmstead & Windmill",
            "waypoint": "tundra_windmill",
            "facePos": b2t(-28.0, -45.0, 3.0),
            "district": "Outer Farmstead",
            "affordances": ["buy_wheat", "explore", "observe"],
            "anim": "Observe",
        },
        "wheat_field": {
            "label": "Golden Wheat Fields",
            "waypoint": "wheat_field",
            "facePos": b2t(-30.0, -55.0, 1.0),
            "district": "Outer Farmstead",
            "affordances": ["gather_wheat", "explore", "reflect"],
            "anim": "PickUp",
        },
        "fishing_pier": {
            "label": "Mountain Stream Fishing Pier",
            "waypoint": "fishing_pier",
            "facePos": b2t(16.0, -39.0, -0.3),
            "district": "Riverbank",
            "affordances": ["fish", "gather_herbs", "explore"],
            "anim": "Work",
        },
        "river_campfire": {
            "label": "Riverside Traveler's Campfire",
            "waypoint": "river_campfire",
            "facePos": b2t(13.4, -30.5, 0.5),
            "district": "Riverbank",
            "affordances": ["sit_and_warm", "eat_meal", "reflect"],
            "anim": "Sit",
        },
        "standing_stones": {
            "label": "Ancient Nordic Standing Stones Shrine",
            "waypoint": "standing_stones",
            "facePos": b2t(-50.0, 12.0, 2.5),
            "district": "Western Ridge",
            "affordances": ["explore", "reflect", "gather_herbs"],
            "anim": "Observe",
        },
        "sawmill_job": {
            "label": "East Valley Timber Sawmill (Paid Work: +8g & Planks)",
            "waypoint": "sawmill_yard",
            "facePos": b2t(44.0, -4.0, 1.5),
            "district": "East Sawmill",
            "affordances": ["work_sawmill", "chop_wood"],
            "anim": "Work",
        },
        "cliff_vista": {
            "label": "Highland Cliffside Vista Bench (Scenic Overlook)",
            "waypoint": "cliff_vista",
            "facePos": b2t(10.0, 95.0, 22.0),
            "district": "Highland Vista",
            "affordances": ["enjoy_view", "sit_and_reflect", "explore"],
            "anim": "Sit",
        },
        "woods_camp": {
            "label": "Eastern Pine Woods Timber Camp",
            "waypoint": "woods_camp",
            "facePos": b2t(50.0, 16.0, 1.5),
            "district": "Eastern Woods",
            "affordances": ["chop_wood", "explore", "gather_herbs"],
            "anim": "Work",
        },
        "outer_watchtower": {
            "label": "Southeast Tundra Watchtower",
            "waypoint": "tundra_watchtower",
            "facePos": b2t(32.0, -32.0, 4.0),
            "district": "Tundra Watch",
            "affordances": ["patrol", "gaze_at_horizon", "explore"],
            "anim": "Observe",
        },
        # Personal Home Chests & Beds Inside Each Citizen's Own House!
        "chest_ulfrik": {"label": "Ulfrik's Home Chest", "waypoint": "ulfrik_home_in", "facePos": b2t(21.5, -7.2, 3.6), "district": "Ulfrik's Home", "affordances": ["store_or_check_home"], "anim": "PickUp"},
        "chest_astrid": {"label": "Astrid's Home Chest", "waypoint": "astrid_home_in", "facePos": b2t(-21.0, -7.8, 3.6), "district": "Astrid's Home", "affordances": ["store_or_check_home"], "anim": "PickUp"},
        "chest_alden":  {"label": "Alden's Home Chest",  "waypoint": "alden_home_in",  "facePos": b2t(-21.0, 0.8, 3.6),  "district": "Alden's Home",  "affordances": ["store_or_check_home"], "anim": "PickUp"},
        "chest_soren":  {"label": "Soren's Sanctuary Chest", "waypoint": "soren_home_in", "facePos": b2t(-19.2, 26.6, 7.8), "district": "Soren's Home", "affordances": ["store_or_check_home", "study"], "anim": "Observe"},
        "chest_freya":    {"label": "Freya's Tavern Chest",    "waypoint": "tavern_inside",  "facePos": b2t(20.8, 7.6, 3.6),   "district": "Bannered Tavern",  "affordances": ["store_or_check_home"], "anim": "PickUp"},
        "chest_balgruuf": {"label": "Jarl Balgruuf's Royal Chest","waypoint": "balgruuf_chest","facePos": b2t(5.6, 62.5, 12.8), "district": "Dragonsreach Keep","affordances": ["store_or_check_home"], "anim": "PickUp"},
        "bed_ulfrik": {"label": "Ulfrik's Bed (Indoors)", "waypoint": "ulfrik_bed", "facePos": b2t(19.5, -7.2, 3.6), "district": "Ulfrik's Home", "affordances": ["sleep"], "anim": "Sleep"},
        "bed_astrid": {"label": "Astrid's Bed (Indoors)", "waypoint": "astrid_bed", "facePos": b2t(-19.5, -7.8, 3.6), "district": "Astrid's Home", "affordances": ["sleep"], "anim": "Sleep"},
        "bed_alden":  {"label": "Alden's Bed (Indoors)",  "waypoint": "alden_bed",  "facePos": b2t(-19.5, 0.8, 3.6),  "district": "Alden's Home",  "affordances": ["sleep"], "anim": "Sleep"},
        "bed_soren":  {"label": "Soren's Bed (Indoors)",  "waypoint": "soren_bed",  "facePos": b2t(-17.8, 26.6, 7.8), "district": "Soren's Home",  "affordances": ["sleep", "study"], "anim": "Sleep"},
        "bed_freya":  {"label": "Freya's Bed (Tavern)",   "waypoint": "freya_bed",  "facePos": b2t(20.0, 7.6, 3.6),   "district": "Bannered Tavern","affordances": ["sleep"], "anim": "Sleep"},
        "bed_balgruuf":{"label": "Jarl Balgruuf's Royal Bed (Keep)","waypoint": "balgruuf_bed","facePos": b2t(3.5, 64.5, 12.9), "district": "Dragonsreach Keep","affordances": ["sleep"], "anim": "Sleep"},
    }

    braziers = [
        {"id": "Brazier_GateL",      "pos": b2t(-3.6, -10.5, 4.3)},
        {"id": "Brazier_GateR",      "pos": b2t(3.6, -10.5, 4.3)},
        {"id": "Brazier_Stair1L",    "pos": b2t(-4.2, 13.0, 4.3)},
        {"id": "Brazier_Stair1R",    "pos": b2t(4.2, 13.0, 4.3)},
        {"id": "Brazier_PlazaL",     "pos": b2t(-4.8, 22.8, 8.5)},
        {"id": "Brazier_PlazaR",     "pos": b2t(4.8, 22.8, 8.5)},
        {"id": "Brazier_KeepStairL", "pos": b2t(-4.2, 40.0, 8.5)},
        {"id": "Brazier_KeepStairR", "pos": b2t(4.2, 40.0, 8.5)},
        {"id": "Brazier_KeepTopL",   "pos": b2t(-4.6, 49.4, 13.1)},
        {"id": "Brazier_KeepTopR",   "pos": b2t(4.6, 49.4, 13.1)},
        {"id": "Keep_Hearth",        "pos": b2t(0.0, 58.6, 13.0)},
        {"id": "MeadHall_Hearth",    "pos": b2t(19.3, 31.0, 8.1)},
        {"id": "Brazier_Throne_L",   "pos": b2t(-2.5, 63.7, 13.6)},
        {"id": "Brazier_Throne_R",   "pos": b2t(2.5, 63.7, 13.6)},
        {"id": "Forge_Fire",         "pos": b2t(14.0, -7.2, 4.3)},
        {"id": "Tavern_Firepit",     "pos": b2t(11.8, 7.6, 3.9)},
        {"id": "Brazier_Stables",    "pos": b2t(-10.6, -26.0, ww.get_terrain_z(-10.6, -26.0) + 1.35)},
        {"id": "StandingStones_Fire","pos": b2t(-50.0, 9.8, ww.get_terrain_z(-50.0, 9.8) + 1.65)},
        {"id": "RiverCamp_Fire",     "pos": b2t(13.4, -30.5, ww.get_terrain_z(13.4, -30.5) + 0.55)},
    ]

    return {
        "nodes": nodes_three,
        "edges": edges,
        "doors": doors,
        "smartObjects": smart_objects,
        "braziers": braziers,
    }


def main():
    ww.clear_scene()
    col_land = ww.make_collection("01_Tundra_Landscape_And_Mountains")
    col_walls = ww.make_collection("02_City_Walls_And_Gate")
    col_t1 = ww.make_collection("03_Tier1_Plains_Market_Forge_Tavern_Bakery")
    col_t2 = ww.make_collection("04_Tier2_Wind_SacredTree_MeadHall_Temple")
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
    print(f"UPDATED EXPANDED NATIVE BLEND: {ww.BLEND_OUT}")

    # Rebuild cleanly with web-packed PBR textures & vertex-colored mountains for GLB export!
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

    for obj in list(bpy.data.objects):
        if obj.type == 'LIGHT':
            bpy.data.objects.remove(obj, do_unlink=True)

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
    print(f"EXPORTED EXPANDED WHITERUN WEB GLB: {GLB_OUT} ({kb:.1f} KB)")

    nav_data = build_navgraph_json()
    with open(NAV_OUT, "w", encoding="utf-8") as f:
        json.dump(nav_data, f, indent=2)
    print(f"EXPORTED NAVGRAPH JSON: {NAV_OUT} ({len(nav_data['nodes'])} waypoints, {len(nav_data['smartObjects'])} smart objects, {len(nav_data['doors'])} doors)")


if __name__ == "__main__":
    main()
