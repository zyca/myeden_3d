"""
Whiterun-Inspired Expanded 3-Tier Nordic Citadel & Tundra Valley — Blender 5.3 Generator
Clean, mathematically verified architecture with ZERO house overlaps and ZERO platform jumps:
  - Expanded Fortified Citadel (~64m wide x 86m long) with stepped curtain walls & corner bastions
  - Seamless stone approach ramp & flush recessed stairways between every tier (no wall clipping!)
  - Tier 1 (Z=3.0m, Y in [-14..14]): Wide Cobblestone Market Square (4 stalls, stone well, noticeboard),
      Blacksmith Forge & Ulfrik's Cottage, 2-Story Bannered Tavern & Firepit, Astrid's Cottage,
      Alden's Guard Cottage, and NEW walkable Whiterun Hearth Bakery (glowing bread oven & counter!)
  - Tier 2 (Z=7.2m, Y in [21..41]): Great Blossoming Sacred Tree Plaza, Reflecting Pool, Companions
      Mead Hall & Training Yard, Soren's Scholar Sanctuary, and NEW walkable Temple of the Blossoming Grove!
  - Tier 3 (Z=11.8m, Y in [48..69]): Panoramic Overlook Balcony & Monumental Jarl's Keep
  - Outer Valley: NEW Whiterun Stables (outside gate), Stream Bridge, Fishing Pier, Campfire,
      Windmill & Wheat Fields, Standing Stones, East Valley Sawmill, Woods Camp & Highland Cliff Vista
"""

import bpy
import bmesh
import math
import random
import os
from mathutils import Vector, Euler, Matrix

random.seed(777)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BLEND_OUT = os.path.join(BASE_DIR, "whiterun_world.blend")
PREVIEW_DIR = os.path.join(BASE_DIR, "previews_whiterun")
os.makedirs(PREVIEW_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Exact Terrain & Citadel Elevation Function (Synchronized with Expanded Tiers!)
# ---------------------------------------------------------------------------
def smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def stream_center_y(x):
    return -38.0 + 3.0 * math.sin(x * 0.06)


def get_terrain_z(x, y):
    """Deterministic heightfield cleanly matched to the expanded 3-tier citadel & valley."""
    tundra = (
        0.52 * math.sin(x * 0.042) * math.cos(y * 0.038)
        + 0.30 * math.cos((x + y) * 0.075)
        + 0.14 * math.sin(x * 0.12 - y * 0.085)
    )

    # Carve gentle mountain stream across the southern valley (Y ~ -38)
    sy = stream_center_y(x)
    dist_stream = abs(y - sy)
    stream_dip = -1.65 * (1.0 - smoothstep(1.8, 6.2, dist_stream))
    z = tundra + stream_dip

    # Flatten approach road slightly south of the gate (Y in [-66, -14])
    road_x = 2.6 * math.sin((y + 14.0) * 0.06) if y < -14.0 else 0.0
    road_w = 1.0 - smoothstep(2.8, 6.5, abs(x - road_x))
    if -70.0 < y < -14.0 and dist_stream > 3.5:
        z = z * (1.0 - 0.55 * road_w) + 0.18 * road_w

    # Flatten stables yard outside southwest gate (-16, -23)
    d_stables = math.hypot(x + 16.0, y + 23.0)
    if d_stables < 10.0:
        sb = 1.0 - smoothstep(5.0, 10.0, d_stables)
        z = z * (1.0 - sb) + 0.55 * sb

    # Expanded Citadel Hilltop Ellipse: centered at (0, 27), rx=35, ry=47
    dx_hill = x / 35.0
    dy_hill = (y - 27.0) / 47.0
    r_hill = math.sqrt(dx_hill * dx_hill + dy_hill * dy_hill)

    if r_hill < 1.55:
        # Exact 3-tier elevation curve matching our flush stone decks & stairways:
        # Tier 1: Y in [-14..14] -> Z = 3.0 (terrain sits slightly below plaza Z=2.75 so stone stays crisp)
        # Stair 1: Y in [14..21] -> Z = 3.0 -> 7.2
        # Tier 2: Y in [21..41] -> Z = 7.2
        # Stair 2: Y in [41..48] -> Z = 7.2 -> 11.8
        # Tier 3: Y in [48..69] -> Z = 11.8
        t12 = smoothstep(14.2, 20.8, y)
        t23 = smoothstep(41.2, 47.8, y)
        city_z = 2.75 + 4.2 * t12 + 4.6 * t23

        hill_blend = 1.0 - smoothstep(0.84, 1.48, r_hill)

        # Smooth entry ramp right in front of the main city gate (Y in [-28..-14], |X| < 8)
        if y < -13.0 and abs(x) < 10.0:
            ramp_t = smoothstep(-28.0, -14.0, y)
            gate_blend = (1.0 - smoothstep(3.8, 10.0, abs(x))) * ramp_t
            hill_blend = max(hill_blend, gate_blend)
            city_z = 0.28 + 2.68 * ramp_t

        z = z * (1.0 - hill_blend) + city_z * hill_blend

    # Dramatic Distant Alpine Mountain Ring framing the northern, western, and eastern horizons
    mtn = 0.0
    peaks = [
        (-74.0, 122.0, 56.0, 58.0, 1.65),
        (-16.0, 142.0, 62.0, 78.0, 1.80),
        (46.0, 128.0, 56.0, 66.0, 1.70),
        (100.0, 86.0, 50.0, 50.0, 1.60),
        (-102.0, 66.0, 48.0, 44.0, 1.55),
        (112.0, 16.0, 46.0, 34.0, 1.50),
        (-110.0, -4.0, 44.0, 28.0, 1.50),
        (16.0, 110.0, 36.0, 38.0, 1.60),
        (-46.0, 102.0, 34.0, 34.0, 1.60),
    ]
    for px, py, rad, h, sh in peaks:
        d = math.hypot(x - px, y - py)
        if d < rad:
            ang = math.atan2(y - py, x - px)
            ridge = (
                1.0
                + 0.22 * math.sin(ang * 4.0 + px * 0.1)
                + 0.14 * math.cos(ang * 7.0 + py * 0.1)
                + 0.08 * math.sin(x * 0.16 + y * 0.13)
                + 0.06 * math.cos(x * 0.29 - y * 0.24)
                + 0.035 * math.sin(x * 0.52 + y * 0.41)
            )
            falloff = max(0.0, 1.0 - (d / rad)) ** sh
            mtn = max(mtn, h * falloff * ridge)

    z = z + mtn

    # Carve a natural, solid flat-topped Dragon Lair summit plateau into Peak (16.0, 110.0)!
    # Guarantees 100% physically continuous terrain under the sanctuary with zero floating overhangs.
    d_lair = math.hypot(x - 16.0, y - 110.0)
    if d_lair < 24.0:
        lair_blend = 1.0 - smoothstep(10.5, 24.0, d_lair)
        z = z * (1.0 - lair_blend) + 31.0 * lair_blend

    return z


# ---------------------------------------------------------------------------
# Core Scene & Mesh Helpers
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_collection(name, parent=None):
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def link_obj(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def set_smooth(obj):
    if obj.type == 'MESH' and obj.data:
        mesh = obj.data
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
        mesh.update()


def add_bevel(obj, width=0.03, segments=2):
    mod = obj.modifiers.new("Bevel", 'BEVEL')
    mod.width = width
    mod.segments = segments
    mod.limit_method = 'ANGLE'
    return mod


def create_box(name, size, location, col, mat=None, rotation=(0, 0, 0), bevel=0.0, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(location)
    obj.rotation_euler = Euler(rotation, 'XYZ')
    link_obj(obj, col)
    if mat:
        obj.data.materials.append(mat)
    if bevel > 0:
        add_bevel(obj, width=bevel, segments=2)
    if parent:
        obj.parent = parent
    return obj


def create_cylinder(name, r1, r2, depth, location, col, mat=None, rotation=(0, 0, 0),
                    segments=16, smooth=True, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segments, radius1=r1, radius2=r2, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(location)
    obj.rotation_euler = Euler(rotation, 'XYZ')
    link_obj(obj, col)
    if mat:
        obj.data.materials.append(mat)
    if smooth:
        set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def create_uv_sphere(name, radius, location, col, mat=None, scale=(1, 1, 1),
                     rotation=(0, 0, 0), u_seg=18, v_seg=12, parent=None):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_seg, v_segments=v_seg, radius=radius)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(location)
    obj.scale = Vector(scale)
    obj.rotation_euler = Euler(rotation, 'XYZ')
    link_obj(obj, col)
    if mat:
        obj.data.materials.append(mat)
    set_smooth(obj)
    if parent:
        obj.parent = parent
    return obj


def create_pitched_roof(name, width, length, ridge_h, eave_overhang, location, col, mat,
                        rotation=(0, 0, 0), parent=None):
    """Classic steep Nordic pitched roof with crisp eaves."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hw = width * 0.5 + eave_overhang
    hl = length * 0.5 + eave_overhang
    v0 = bm.verts.new((-hw, -hl, 0.0))
    v1 = bm.verts.new((hw, -hl, 0.0))
    v2 = bm.verts.new((hw, hl, 0.0))
    v3 = bm.verts.new((-hw, hl, 0.0))
    vr0 = bm.verts.new((0.0, -hl - 0.22, ridge_h))
    vr1 = bm.verts.new((0.0, hl + 0.22, ridge_h))
    bm.faces.new((v0, v3, vr1, vr0))
    bm.faces.new((v1, vr0, vr1, v2))
    bm.faces.new((v0, vr0, v1))
    bm.faces.new((v3, v2, vr1))
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = Vector(location)
    obj.rotation_euler = Euler(rotation, 'XYZ')
    link_obj(obj, col)
    obj.data.materials.append(mat)
    sol = obj.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = 0.16
    if parent:
        obj.parent = parent
    return obj


# ---------------------------------------------------------------------------
# Procedural Nordic PBR Material Library
# ---------------------------------------------------------------------------
def new_mat(name):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (800, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (450, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nt, bsdf, out


def make_wall_uv_vec(nt, tc_node):
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    add_xy = nt.nodes.new("ShaderNodeMath")
    add_xy.operation = 'ADD'
    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(tc_node.outputs["Object"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["X"], add_xy.inputs[0])
    nt.links.new(sep.outputs["Y"], add_xy.inputs[1])
    nt.links.new(add_xy.outputs["Value"], comb.inputs["X"])
    nt.links.new(sep.outputs["Z"], comb.inputs["Y"])
    return comb.outputs["Vector"]


def build_materials():
    mats = {}

    # 1. Elevation-Driven Skyrim Tundra + Mountain Rock + Snow-Cap Terrain Shader
    mat, nt, bsdf, _ = new_mat("Mat_WhiterunTerrain")
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    sep_pos = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geom.outputs["Position"], sep_pos.inputs["Vector"])

    noise_big = nt.nodes.new("ShaderNodeTexNoise")
    noise_big.inputs["Scale"].default_value = 0.06
    noise_big.inputs["Detail"].default_value = 8.0
    noise_big.inputs["Roughness"].default_value = 0.65
    nt.links.new(geom.outputs["Position"], noise_big.inputs["Vector"])

    noise_detail = nt.nodes.new("ShaderNodeTexNoise")
    noise_detail.inputs["Scale"].default_value = 0.45
    noise_detail.inputs["Detail"].default_value = 10.0
    nt.links.new(geom.outputs["Position"], noise_detail.inputs["Vector"])

    n_scale = nt.nodes.new("ShaderNodeMath")
    n_scale.operation = 'MULTIPLY'
    n_scale.inputs[1].default_value = 6.5
    nt.links.new(noise_big.outputs["Fac"], n_scale.inputs[0])

    z_noisy = nt.nodes.new("ShaderNodeMath")
    z_noisy.operation = 'ADD'
    nt.links.new(sep_pos.outputs["Z"], z_noisy.inputs[0])
    nt.links.new(n_scale.outputs["Value"], z_noisy.inputs[1])

    z_map = nt.nodes.new("ShaderNodeMapRange")
    z_map.inputs["From Min"].default_value = -1.0
    z_map.inputs["From Max"].default_value = 56.0
    nt.links.new(z_noisy.outputs["Value"], z_map.inputs["Value"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.elements[0].position = 0.0
    cr.elements[0].color = (0.07, 0.11, 0.04, 1.0)
    cr.elements[1].position = 0.06
    cr.elements[1].color = (0.28, 0.21, 0.065, 1.0)
    e2 = cr.elements.new(0.18)
    e2.color = (0.17, 0.16, 0.075, 1.0)
    e3 = cr.elements.new(0.32)
    e3.color = (0.09, 0.10, 0.12, 1.0)
    e4 = cr.elements.new(0.56)
    e4.color = (0.18, 0.20, 0.23, 1.0)
    e5 = cr.elements.new(0.72)
    e5.color = (0.76, 0.81, 0.88, 1.0)
    nt.links.new(z_map.outputs["Result"], ramp.inputs["Fac"])

    mix_d = nt.nodes.new("ShaderNodeMix")
    mix_d.data_type = 'RGBA'
    mix_d.blend_type = 'MULTIPLY'
    mix_d.inputs["Factor"].default_value = 0.34
    nt.links.new(ramp.outputs["Color"], mix_d.inputs["A"])
    nt.links.new(noise_detail.outputs["Color"], mix_d.inputs["B"])
    nt.links.new(mix_d.outputs["Result"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.90

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.65
    bump.inputs["Distance"].default_value = 0.35
    nt.links.new(noise_detail.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["terrain"] = mat

    # 2. Nordic Weathered Stonework
    mat, nt, bsdf, _ = new_mat("Mat_NordicStone")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wuv = make_wall_uv_vec(nt, tc)
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.15
    brick.inputs["Brick Width"].default_value = 0.85
    brick.inputs["Row Height"].default_value = 0.42
    brick.inputs["Mortar Size"].default_value = 0.025
    brick.inputs["Color1"].default_value = (0.19, 0.18, 0.165, 1.0)
    brick.inputs["Color2"].default_value = (0.12, 0.12, 0.115, 1.0)
    brick.inputs["Mortar"].default_value = (0.055, 0.055, 0.05, 1.0)
    nt.links.new(wuv, brick.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.55
    nt.links.new(brick.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["nordic_stone"] = mat

    # 3. Cobblestone City Streets & Terraces
    mat, nt, bsdf, _ = new_mat("Mat_Cobblestone")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.4
    brick.inputs["Brick Width"].default_value = 0.65
    brick.inputs["Row Height"].default_value = 0.45
    brick.inputs["Mortar Size"].default_value = 0.03
    brick.inputs["Color1"].default_value = (0.18, 0.17, 0.15, 1.0)
    brick.inputs["Color2"].default_value = (0.13, 0.125, 0.115, 1.0)
    brick.inputs["Mortar"].default_value = (0.06, 0.055, 0.048, 1.0)
    nt.links.new(tc.outputs["Object"], brick.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.42
    nt.links.new(brick.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.68
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["cobblestone"] = mat

    # 4. Dirt Approach Road
    mat, nt, bsdf, _ = new_mat("Mat_DirtRoad")
    bsdf.inputs["Base Color"].default_value = (0.20, 0.14, 0.075, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.90
    mats["dirt_road"] = mat

    # 5. Dark Carved Nordic Timber
    mat, nt, bsdf, _ = new_mat("Mat_DarkTimber")
    bsdf.inputs["Base Color"].default_value = (0.09, 0.055, 0.028, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.78
    mats["dark_timber"] = mat

    # 6. Warm Timber Planks, Thatch, Shingles, Plaster
    mat, nt, bsdf, _ = new_mat("Mat_WarmPlank")
    bsdf.inputs["Base Color"].default_value = (0.22, 0.13, 0.06, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.74
    mats["warm_plank"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_ThatchRoof")
    bsdf.inputs["Base Color"].default_value = (0.28, 0.20, 0.09, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.92
    mats["thatch"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_ShingleRoof")
    bsdf.inputs["Base Color"].default_value = (0.08, 0.075, 0.072, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.72
    mats["shingle"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Plaster")
    bsdf.inputs["Base Color"].default_value = (0.46, 0.40, 0.31, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["plaster"] = mat

    # 7. Market Fabrics & Whiterun Banners
    for key, col_v in [
        ("cloth_red", (0.42, 0.07, 0.06, 1.0)),
        ("cloth_gold", (0.58, 0.38, 0.07, 1.0)),
        ("cloth_green", (0.09, 0.24, 0.11, 1.0)),
        ("cloth_cream", (0.58, 0.53, 0.43, 1.0)),
    ]:
        mat, nt, bsdf, _ = new_mat(f"Mat_{key}")
        bsdf.inputs["Base Color"].default_value = col_v
        bsdf.inputs["Roughness"].default_value = 0.84
        mats[key] = mat

    # 8. Forge Iron, Fire Glow, Warm Windows, Water, Flora, Boulders
    mat, nt, bsdf, _ = new_mat("Mat_Iron")
    bsdf.inputs["Base Color"].default_value = (0.08, 0.085, 0.095, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.88
    bsdf.inputs["Roughness"].default_value = 0.42
    mats["iron"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_FireGlow")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.48, 0.08, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.42, 0.06, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 18.0
    mats["fire_glow"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_WarmWindow")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.78, 0.38, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.72, 0.30, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 4.5
    mats["warm_window"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_MountainWater")
    bsdf.inputs["Base Color"].default_value = (0.07, 0.17, 0.22, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.05
    mats["water"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_PineFoliage")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.11, 0.045, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.78
    mats["pine"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Bark")
    bsdf.inputs["Base Color"].default_value = (0.09, 0.058, 0.032, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.92
    mats["bark"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_SacredBlossom")
    bsdf.inputs["Base Color"].default_value = (0.90, 0.56, 0.66, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.52
    mats["sacred_blossom"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Boulder")
    bsdf.inputs["Base Color"].default_value = (0.13, 0.135, 0.14, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["boulder"] = mat

    return mats


# ---------------------------------------------------------------------------
# 1. Surrounding Tundra Valley, Stables, Alpine Peaks & Outer Landmarks
# ---------------------------------------------------------------------------
def build_landscape(col, mats):
    # High-res terrain mesh covering X in [-138, 138], Y in [-92, 160]
    mesh = bpy.data.meshes.new("Whiterun_Valley_Terrain")
    bm = bmesh.new()
    nx, ny = 128, 124
    grid = []
    for iy in range(ny + 1):
        y = -92.0 + (252.0 * iy / ny)
        row = []
        for ix in range(nx + 1):
            x = -138.0 + (276.0 * ix / nx)
            z = get_terrain_z(x, y)
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for iy in range(ny):
        for ix in range(nx):
            bm.faces.new((grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]))
    bm.to_mesh(mesh)
    bm.free()
    terr = bpy.data.objects.new("Whiterun_Valley_Terrain", mesh)
    link_obj(terr, col)
    terr.data.materials.append(mats["terrain"])
    set_smooth(terr)

    # Mountain Stream Water Plane
    water_mesh = bpy.data.meshes.new("Mountain_Stream_Water")
    wbm = bmesh.new()
    wnx = 54
    v_south, v_north = [], []
    for i in range(wnx + 1):
        x = -96.0 + 192.0 * i / wnx
        cy = stream_center_y(x)
        v_south.append(wbm.verts.new((x, cy - 5.2, -0.42)))
        v_north.append(wbm.verts.new((x, cy + 5.2, -0.42)))
    for i in range(wnx):
        wbm.faces.new((v_south[i], v_south[i + 1], v_north[i + 1], v_north[i]))
    wbm.to_mesh(water_mesh)
    wbm.free()
    water_obj = bpy.data.objects.new("Mountain_Stream_Water", water_mesh)
    link_obj(water_obj, col)
    water_obj.data.materials.append(mats["water"])
    set_smooth(water_obj)

    # Winding Dirt Approach Road climbing smoothly from Y=-66 across the stream bridge to the Stone Gate Ramp (Y=-24)
    road_mesh = bpy.data.meshes.new("Approach_Dirt_Road")
    rbm = bmesh.new()
    steps = 36
    v_left, v_right = [], []
    for i in range(steps + 1):
        y = -66.0 + 43.0 * i / steps
        cx = 2.6 * math.sin((y + 14.0) * 0.06)
        hw = 2.4
        zl = get_terrain_z(cx - hw, y) + 0.08
        zr = get_terrain_z(cx + hw, y) + 0.08
        if abs(y - stream_center_y(cx)) < 4.5:
            zl = max(zl, 0.52)
            zr = max(zr, 0.52)
        v_left.append(rbm.verts.new((cx - hw, y, zl)))
        v_right.append(rbm.verts.new((cx + hw, y, zr)))
    for i in range(steps):
        rbm.faces.new((v_left[i], v_right[i], v_right[i + 1], v_left[i + 1]))
    rbm.to_mesh(road_mesh)
    rbm.free()
    road_obj = bpy.data.objects.new("Approach_Dirt_Road", road_mesh)
    link_obj(road_obj, col)
    road_obj.data.materials.append(mats["dirt_road"])
    set_smooth(road_obj)

    # Seamless Paved Stone Entry Ramp climbing from Approach Road (Y=-24, Z=0.72) straight into Main Gate (Y=-14, Z=3.0)!
    build_staircase("Gate_Entry_Ramp", 0.0, -23.8, -14.0, 0.72, 3.0, 5.4, 18, col, mats, add_walls=True)

    # Arched Stone Stream Bridge at Y = stream_center_y(bx) ~ -38
    bx = 2.6 * math.sin((-38.0 + 14.0) * 0.06)
    by = stream_center_y(bx)
    create_box("StreamBridge_Deck", (5.4, 8.8, 0.45), (bx, by, 0.42), col, mats["nordic_stone"], bevel=0.04)
    for sx in (-2.5, 2.5):
        create_box(f"StreamBridge_Wall_{sx}", (0.45, 8.8, 1.05), (bx + sx, by, 1.05), col, mats["nordic_stone"], bevel=0.03)
        for py in (-3.9, 0.0, 3.9):
            create_box(f"StreamBridge_Post_{sx}_{py}", (0.65, 0.65, 1.35), (bx + sx, by + py, 1.18), col, mats["nordic_stone"], bevel=0.03)

    # NEW LANDMARK: WHITERUN STABLES (Outside Southwest Gate: X=-16, Y=-23)
    stx, sty = -16.0, -23.0
    stz = get_terrain_z(stx, sty)
    create_box("Stables_Floor", (9.2, 6.2, 0.30), (stx, sty, stz + 0.06), col, mats["dirt_road"])
    create_box("Stables_BackWall", (8.8, 0.25, 3.0), (stx, sty + 2.8, stz + 1.55), col, mats["dark_timber"])
    for spx in (-4.2, -1.4, 1.4, 4.2):
        create_box(f"Stables_PostF_{spx}", (0.22, 0.22, 3.0), (stx + spx, sty - 2.6, stz + 1.55), col, mats["dark_timber"])
        if abs(spx) < 4.0:
            # Interior stall dividers
            create_box(f"Stables_Divider_{spx}", (0.16, 4.2, 1.35), (stx + spx, sty + 0.6, stz + 0.72), col, mats["warm_plank"])
    create_pitched_roof("Stables_Roof", 9.0, 6.0, 2.2, 0.55, (stx, sty, stz + 3.0), col, mats["thatch"])
    create_box("Stables_Trough", (2.6, 0.75, 0.65), (stx + 5.6, sty - 1.2, stz + 0.35), col, mats["dark_timber"])
    create_box("Stables_TroughWater", (2.3, 0.52, 0.08), (stx + 5.6, sty - 1.2, stz + 0.64), col, mats["water"])
    for hi, (hx, hy) in enumerate([(stx - 2.8, sty + 1.4), (stx + 0.0, sty + 1.4), (stx + 2.8, sty + 1.4)]):
        create_box(f"Stables_HayBale_{hi}", (1.1, 0.75, 0.68), (hx, hy, stz + 0.42), col, mats["thatch"])
    build_brazier("Brazier_Stables", (stx + 5.4, sty - 3.0, stz + 0.05), col, mats, add_light=True, energy=220.0)

    # Outer Tundra Farmstead & Wooden Windmill (West Meadow: X=-28, Y=-45)
    fx, fy = -28.0, -45.0
    fz = get_terrain_z(fx, fy)
    create_cylinder("Windmill_Base", 2.8, 2.1, 4.0, (fx, fy, fz + 1.8), col, mats["nordic_stone"], segments=10, smooth=False)
    create_cylinder("Windmill_Upper", 2.1, 1.5, 4.2, (fx, fy, fz + 5.8), col, mats["dark_timber"], segments=10, smooth=False)
    create_cylinder("Windmill_Cap", 1.8, 0.1, 2.2, (fx, fy, fz + 8.9), col, mats["shingle"], segments=10, smooth=False)
    hub_pos = Vector((fx + 1.75, fy - 0.8, fz + 6.8))
    create_cylinder("Windmill_Hub", 0.32, 0.32, 0.9, hub_pos, col, mats["dark_timber"], rotation=(0, math.pi / 2, -0.45))
    for si in range(4):
        ang = si * math.pi / 2 + 0.35
        sail_root = bpy.data.objects.new(f"Windmill_Sail_{si}", None)
        sail_root.location = hub_pos
        sail_root.rotation_euler = Euler((ang, 0, -0.45), 'XYZ')
        link_obj(sail_root, col)
        create_box(f"SailSpar_{si}", (0.14, 0.14, 5.2), (0.35, 0, 2.6), col, mats["dark_timber"], parent=sail_root)
        create_box(f"SailCloth_{si}", (0.04, 1.15, 3.8), (0.38, 0.55, 3.1), col, mats["cloth_cream"], parent=sail_root)
    build_nordic_cottage("Outer_Farmhouse", (fx + 8.4, fy - 3.2, get_terrain_z(fx + 8.4, fy - 3.2)), math.radians(22), col, mats, scale=0.92, thatch=True,
                         interior_type="home", door_name="Door_Farmhouse", bed_name="Bed_Farm")
    for wi in range(6):
        wx_p = fx - 5.0 + (wi % 3) * 3.4
        wy_p = fy - 8.5 - (wi // 3) * 3.6
        wz_p = get_terrain_z(wx_p, wy_p)
        create_box(f"WheatPlot_{wi}", (2.9, 3.0, 0.75), (wx_p, wy_p, wz_p + 0.30), col, mats["thatch"])
    for hi, (hx, hy) in enumerate([(fx + 3.2, fy - 7.0), (fx + 5.2, fy - 8.2)]):
        hz = get_terrain_z(hx, hy)
        create_cylinder(f"Haystack_{hi}", 1.15, 0.45, 1.35, (hx, hy, hz + 0.62), col, mats["thatch"], segments=10)

    # Mountain Stream Fishing Pier & Riverside Campfire (East of bridge: X=+16)
    px_r = 16.0
    py_r = stream_center_y(px_r)
    create_box("FishingPier_Deck", (2.8, 5.2, 0.22), (px_r, py_r + 1.8, -0.02), col, mats["warm_plank"], bevel=0.02)
    for plx in (-1.2, 1.2):
        for ply in (-0.4, 3.6):
            create_cylinder(f"PierPost_{plx}_{ply}", 0.12, 0.12, 1.8, (px_r + plx, py_r + ply, -0.65), col, mats["dark_timber"])
    create_box("Pier_Crate", (0.75, 0.65, 0.55), (px_r + 0.75, py_r + 3.2, 0.36), col, mats["dark_timber"])
    cfx, cfy = px_r - 2.6, py_r + 6.4
    cfz = get_terrain_z(cfx, cfy)
    create_cylinder("RiverCamp_FireRing", 0.85, 0.92, 0.28, (cfx, cfy, cfz + 0.14), col, mats["nordic_stone"], segments=10, smooth=False)
    create_uv_sphere("RiverCamp_Embers", 0.36, (cfx, cfy, cfz + 0.20), col, mats["fire_glow"], scale=(1.0, 1.0, 0.25))
    create_cylinder("RiverCamp_LogBench", 0.24, 0.24, 2.2, (cfx + 1.7, cfy + 0.4, cfz + 0.22), col, mats["bark"], rotation=(math.pi / 2, 0, 0.3))

    # Ancient Nordic Standing Stones Shrine (West Highland Ridge: X=-50, Y=+12 — well clear of expanded city wall!)
    ssx, ssy = -50.0, 12.0
    ssz = get_terrain_z(ssx, ssy)
    create_cylinder("StandingStones_Dais", 5.8, 6.2, 0.45, (ssx, ssy, ssz + 0.15), col, mats["nordic_stone"], segments=16, smooth=False)
    create_box("StandingStones_Altar", (1.8, 1.1, 1.05), (ssx, ssy, ssz + 0.82), col, mats["nordic_stone"], bevel=0.04)
    for si in range(7):
        ang = si * (2 * math.pi / 7.0)
        mx = ssx + math.cos(ang) * 4.8
        my = ssy + math.sin(ang) * 4.8
        mh = 3.6 + (si % 3) * 0.9
        create_box(f"StandingStone_{si}", (0.85, 0.55, mh), (mx, my, ssz + mh * 0.48), col, mats["nordic_stone"],
                   rotation=(0.06 * ((si % 2) * 2 - 1), 0.05, ang + math.pi / 2), bevel=0.06)
    build_brazier("Brazier_StandingStones", (ssx, ssy - 2.2, ssz + 0.38), col, mats, add_light=True, energy=240.0)

    # East Valley Lumber Sawmill (X=+44, Y=-4 — 14m outside expanded East wall!)
    smx, smy = 44.0, -4.0
    smz = get_terrain_z(smx, smy)
    for spx in (-2.4, 2.4):
        for spy in (-1.8, 1.8):
            create_box(f"SawmillPost_{spx}_{spy}", (0.20, 0.20, 3.1), (smx + spx, smy + spy, smz + 1.5), col, mats["dark_timber"])
    create_box("Sawmill_Roof", (5.6, 4.2, 0.16), (smx, smy, smz + 3.1), col, mats["shingle"], rotation=(0.15, 0, 0))
    create_box("Sawmill_Bench", (3.4, 0.85, 0.82), (smx, smy, smz + 0.41), col, mats["warm_plank"])
    create_cylinder("Sawmill_Log", 0.28, 0.28, 3.2, (smx, smy, smz + 1.05), col, mats["bark"], rotation=(0, math.pi / 2, 0))

    # Eastern Pine Woods Timber Camp (X=+50, Y=+16)
    wcx, wcy = 50.0, 16.0
    wcz = get_terrain_z(wcx, wcy)
    create_box("WoodsCamp_LeanToRoof", (3.6, 2.8, 0.14), (wcx, wcy, wcz + 1.95), col, mats["thatch"], rotation=(0.35, 0, -0.4))
    for lpx in (-1.5, 1.5):
        create_cylinder(f"WoodsCamp_Post_{lpx}", 0.10, 0.10, 2.3, (wcx + lpx, wcy - 0.9, wcz + 1.1), col, mats["bark"])
    create_cylinder("WoodsCamp_ChopBlock", 0.36, 0.34, 0.72, (wcx - 2.4, wcy - 2.2, wcz + 0.36), col, mats["bark"], segments=12)
    for li in range(3):
        create_cylinder(f"WoodsCamp_Log_{li}", 0.18, 0.18, 1.8, (wcx + 2.4, wcy - 1.5 + li * 0.38, wcz + 0.20), col, mats["bark"], rotation=(0, math.pi / 2, 0.2))

    # Highland Cliffside Vista Terrace & Lookout Bench (X=+44, Y=+42 — open view of peaks & valley!)
    cvx, cvy = 44.0, 42.0
    cvz = get_terrain_z(cvx, cvy)
    create_box("CliffVista_Deck", (5.8, 4.8, 1.2), (cvx, cvy, cvz - 0.15), col, mats["nordic_stone"], bevel=0.04)
    create_box("CliffVista_Bench", (2.4, 0.55, 0.48), (cvx, cvy - 0.6, cvz + 0.68), col, mats["dark_timber"], bevel=0.02)
    build_brazier("Brazier_CliffVista", (cvx + 2.2, cvy + 1.6, cvz + 0.45), col, mats, add_light=True, energy=220.0)

    # Outer Stone Watchtower on Southeast Rocky Knoll (X=+32, Y=-32)
    wx, wy = 32.0, -32.0
    wz = get_terrain_z(wx, wy)
    create_cylinder("OuterWatchtower_Body", 3.1, 2.6, 11.5, (wx, wy, wz + 5.2), col, mats["nordic_stone"], segments=12, smooth=False)
    create_cylinder("OuterWatchtower_Parapet", 3.0, 3.0, 1.4, (wx, wy, wz + 11.2), col, mats["nordic_stone"], segments=12, smooth=False)
    create_cylinder("OuterWatchtower_Brazier", 0.55, 0.72, 0.9, (wx, wy, wz + 11.9), col, mats["iron"], segments=8)
    create_uv_sphere("OuterWatchtower_Fire", 0.45, (wx, wy, wz + 12.5), col, mats["fire_glow"])

    # Scattered Tundra Boulders, Jagged Granite Outcrops, Wildflowers & Layered Nordic Pine Forests
    # Strictly grounded on gentle valley/foothill slopes (slope < 0.38, Z < 11.5) and sunk cleanly into earth (ZERO floating!)
    def terrain_slope(tx, ty):
        dzx = get_terrain_z(tx + 1.5, ty) - get_terrain_z(tx - 1.5, ty)
        dzy = get_terrain_z(tx, ty + 1.5) - get_terrain_z(tx, ty - 1.5)
        return math.hypot(dzx, dzy) / 3.0

    rng = random.Random(303)
    for bi in range(52):
        bx_r = rng.uniform(-86, 86)
        by_r = rng.uniform(-68, 72)
        if abs(bx_r) < 37 and -24 < by_r < 76:
            continue
        bz = get_terrain_z(bx_r, by_r)
        if bz > 11.0 or terrain_slope(bx_r, by_r) > 0.36:
            continue
        r = rng.uniform(0.75, 2.3)
        bm_b = bmesh.new()
        bmesh.ops.create_icosphere(bm_b, subdivisions=2, radius=r)
        sx, sy, sz = rng.uniform(0.9, 1.6), rng.uniform(0.8, 1.4), rng.uniform(0.45, 0.85)
        for v in bm_b.verts:
            jag = 1.0 + 0.18 * math.sin(v.co.x * 2.1 + bi) * math.cos(v.co.y * 2.3 - bi)
            v.co.x *= sx * jag
            v.co.y *= sy * jag
            v.co.z *= sz * (0.95 + 0.12 * math.sin(v.co.z * 3.0 + bi))
        # Sink boulder cleanly below local min terrain height so it NEVER floats on slopes!
        bz_min = min(bz, get_terrain_z(bx_r + r, by_r), get_terrain_z(bx_r - r, by_r), get_terrain_z(bx_r, by_r + r), get_terrain_z(bx_r, by_r - r))
        bmesh.ops.transform(bm_b, matrix=Matrix.Translation((bx_r, by_r, bz_min + r * 0.12)) @ Euler((0, 0, rng.uniform(0, 6.28)), 'XYZ').to_matrix().to_4x4(), verts=bm_b.verts)
        m_b = bpy.data.meshes.new(f"TundraCrag_{bi}")
        bm_b.to_mesh(m_b)
        bm_b.free()
        o_b = bpy.data.objects.new(f"TundraCrag_{bi}", m_b)
        link_obj(o_b, col)
        o_b.data.materials.append(mats["boulder"])

    # Rustic Wooden Approach Fences lining the southern approach road & wheat fields
    for fi in range(7):
        fy_p = -58.0 + fi * 4.4
        if abs(fy_p - stream_center_y(0)) < 5.5:
            continue
        rx_c = 2.6 * math.sin((fy_p + 14.0) * 0.06)
        for side_s in (-1, 1):
            fx_p = rx_c + side_s * 3.45
            fz_p = get_terrain_z(fx_p, fy_p)
            create_cylinder(f"RoadFencePost_{fi}_{side_s}", 0.09, 0.08, 1.25, (fx_p, fy_p, fz_p + 0.52), col, mats["bark"], segments=7)
            if fi < 6 and abs((fy_p + 4.4) - stream_center_y(0)) >= 5.5:
                fy_n = fy_p + 4.4
                fx_n = 2.6 * math.sin((fy_n + 14.0) * 0.06) + side_s * 3.45
                fz_n = get_terrain_z(fx_n, fy_n)
                mx, my, mz = (fx_p + fx_n) * 0.5, (fy_p + fy_n) * 0.5, (fz_p + fz_n) * 0.5
                dy_r, dx_r, dz_r = fy_n - fy_p, fx_n - fx_p, fz_n - fz_p
                rlen = math.hypot(dx_r, dy_r)
                yaw_r = math.atan2(dy_r, dx_r)
                pitch_r = -math.atan2(dz_r, max(0.01, rlen))
                create_box(f"RoadFenceRailA_{fi}_{side_s}", (rlen, 0.08, 0.10), (mx, my, mz + 0.92), col, mats["dark_timber"], rotation=(0, pitch_r, yaw_r))
                create_box(f"RoadFenceRailB_{fi}_{side_s}", (rlen, 0.08, 0.10), (mx, my, mz + 0.52), col, mats["dark_timber"], rotation=(0, pitch_r, yaw_r))

    # Tundra Wildflower & Heather Tufts along roadsides, riverbanks & meadows!
    bm_grass = bmesh.new()
    bm_flowers = bmesh.new()
    for _ in range(160):
        gx = rng.uniform(-74, 74)
        gy = rng.uniform(-64, 58)
        if abs(gx) < 35 and -22 < gy < 74:
            continue
        if abs(gy - stream_center_y(gx)) < 3.6:
            continue
        gz = get_terrain_z(gx, gy)
        if gz > 13.5:
            continue
        # 3 crossed grass/heather blades per tuft
        for bl in range(3):
            ba = rng.uniform(0, 6.28)
            bh = rng.uniform(0.45, 0.92)
            bw = rng.uniform(0.28, 0.52)
            ca, sa = math.cos(ba), math.sin(ba)
            v0 = bm_grass.verts.new((gx - ca * bw, gy - sa * bw, gz - 0.05))
            v1 = bm_grass.verts.new((gx + ca * bw, gy + sa * bw, gz - 0.05))
            v2 = bm_grass.verts.new((gx + rng.uniform(-0.14, 0.14), gy + rng.uniform(-0.14, 0.14), gz + bh))
            bm_grass.faces.new((v0, v1, v2))
        if rng.random() < 0.42:
            fres = bmesh.ops.create_icosphere(bm_flowers, subdivisions=1, radius=rng.uniform(0.14, 0.24))
            bmesh.ops.translate(bm_flowers, vec=(gx, gy, gz + rng.uniform(0.32, 0.56)), verts=fres["verts"])

    m_gr = bpy.data.meshes.new("Tundra_GrassTufts")
    bm_grass.to_mesh(m_gr)
    bm_grass.free()
    o_gr = bpy.data.objects.new("Tundra_GrassTufts", m_gr)
    link_obj(o_gr, col)
    o_gr.data.materials.append(mats["pine"])

    m_fl = bpy.data.meshes.new("Tundra_Wildflowers")
    bm_flowers.to_mesh(m_fl)
    bm_flowers.free()
    o_fl = bpy.data.objects.new("Tundra_Wildflowers", m_fl)
    link_obj(o_fl, col)
    o_fl.data.materials.append(mats["sacred_blossom"])

    # Natural Multi-Layered Drooping Nordic Pine Forests (strictly grounded in valley & gentle foothills!)
    pine_coords = []
    for _ in range(125):
        px = rng.uniform(-90, 90)
        py = rng.uniform(-66, 74)
        if abs(px) < 36 and -28 < py < 76:
            continue
        if abs(px) < 11 and -68 < py < -15:
            continue
        if abs(py - stream_center_y(px)) < 5.5:
            continue
        if math.hypot(px - cvx, py - cvy) < 8.5 or math.hypot(px - smx, py - smy) < 8.0 or math.hypot(px - ssx, py - ssy) < 10.0:
            continue
        pz_chk = get_terrain_z(px, py)
        if pz_chk > 11.5 or terrain_slope(px, py) > 0.38:
            continue
        pine_coords.append((px, py, rng.uniform(7.2, 13.8)))

    bm_trunks = bmesh.new()
    bm_needles = bmesh.new()
    for p_idx, (px, py, ph) in enumerate(pine_coords):
        pz = get_terrain_z(px, py) - 0.65  # Sink trunk base cleanly 0.65m into terrain!
        lean_x = rng.uniform(-0.18, 0.18)
        lean_y = rng.uniform(-0.18, 0.18)
        # Tapered organic bark trunk
        res = bmesh.ops.create_cone(bm_trunks, cap_ends=True, segments=8, radius1=ph * 0.044, radius2=ph * 0.008, depth=ph * 0.88)
        bmesh.ops.translate(bm_trunks, vec=(px, py, pz + ph * 0.40), verts=res["verts"])
        # 6 staggered irregular bough tiers with drooping tips & scalloped branch lobes!
        tiers = 6
        for ti in range(tiers):
            t = ti / (tiers - 1)
            tier_z = pz + ph * (0.24 + 0.64 * t)
            base_r = ph * (0.26 * (1.0 - 0.72 * (t ** 1.15)))
            tier_h = ph * (0.20 - 0.05 * t)
            lobes = 7 if ti < 4 else 5
            ang_off = rng.uniform(0, 6.28)
            for li in range(lobes):
                la = ang_off + (2.0 * math.pi * li / lobes) + rng.uniform(-0.16, 0.16)
                l_len = base_r * rng.uniform(0.84, 1.24)
                droop = -l_len * (0.22 + 0.12 * (1.0 - t))
                ca, sa = math.cos(la), math.sin(la)
                px_l, py_l = -sa, ca
                w_b = l_len * 0.44
                cx_t = px + lean_x * t
                cy_t = py + lean_y * t
                # Sculpted 3D diamond pine bough frond (top ridge + drooping tip + underside volume)
                v_root = bm_needles.verts.new((cx_t, cy_t, tier_z + tier_h * 0.48))
                v_midL = bm_needles.verts.new((cx_t + ca * l_len * 0.52 + px_l * w_b, cy_t + sa * l_len * 0.52 + py_l * w_b, tier_z + droop * 0.35))
                v_midR = bm_needles.verts.new((cx_t + ca * l_len * 0.52 - px_l * w_b, cy_t + sa * l_len * 0.52 - py_l * w_b, tier_z + droop * 0.35))
                v_tip  = bm_needles.verts.new((cx_t + ca * l_len, cy_t + sa * l_len, tier_z + droop))
                v_under = bm_needles.verts.new((cx_t + ca * l_len * 0.42, cy_t + sa * l_len * 0.42, tier_z - tier_h * 0.25))
                bm_needles.faces.new((v_root, v_midL, v_tip))
                bm_needles.faces.new((v_root, v_tip, v_midR))
                bm_needles.faces.new((v_midL, v_under, v_tip))
                bm_needles.faces.new((v_tip, v_under, v_midR))
                bm_needles.faces.new((v_root, v_under, v_midL))
                bm_needles.faces.new((v_root, v_midR, v_under))
        # Pointed natural pine crown spire
        spire = bmesh.ops.create_cone(bm_needles, cap_ends=True, segments=6, radius1=ph * 0.065, radius2=0.02, depth=ph * 0.16)
        bmesh.ops.translate(bm_needles, vec=(px + lean_x, py + lean_y, pz + ph * 0.94), verts=spire["verts"])

    m_tr = bpy.data.meshes.new("NordicPines_Trunks")
    bm_trunks.to_mesh(m_tr)
    bm_trunks.free()
    o_tr = bpy.data.objects.new("NordicPines_Trunks", m_tr)
    link_obj(o_tr, col)
    o_tr.data.materials.append(mats["bark"])

    m_nd = bpy.data.meshes.new("NordicPines_Canopies")
    bm_needles.to_mesh(m_nd)
    bm_needles.free()
    o_nd = bpy.data.objects.new("NordicPines_Canopies", m_nd)
    link_obj(o_nd, col)
    o_nd.data.materials.append(mats["pine"])


# ---------------------------------------------------------------------------
# Reusable Nordic Architecture Modules (Cottages, Bakery, Temple, Tavern, Stairs)
# ---------------------------------------------------------------------------
def build_brazier(name, location, col, mats, add_light=True, energy=260.0):
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    link_obj(root, col)
    create_box(f"{name}_Pedestal", (0.78, 0.78, 0.85), (0, 0, 0.42), col, mats["nordic_stone"], bevel=0.03, parent=root)
    create_cylinder(f"{name}_Bowl", 0.36, 0.52, 0.32, (0, 0, 0.98), col, mats["iron"], segments=10, parent=root)
    # Recessed dark-orange coal bed inside bowl (no bright white dome sticking out!)
    create_uv_sphere(f"{name}_Embers", 0.36, (0, 0, 1.04), col, mats["fire_glow"], scale=(1.0, 1.0, 0.28), parent=root)
    if add_light:
        ld = bpy.data.lights.new(f"{name}_Light", type='POINT')
        ld.energy = energy
        ld.color = (1.0, 0.56, 0.18)
        ld.shadow_soft_size = 0.25
        lo = bpy.data.objects.new(f"{name}_Light", ld)
        lo.location = Vector((0, 0, 1.45))
        lo.parent = root
        link_obj(lo, col)
    return root


def build_nordic_cottage(name, location, yaw, col, mats, scale=1.0, thatch=True, stories=1,
                         interior_type="home", door_name=None, bed_name=None):
    """
    Walkable Nordic building with hollow interior, real doorway, hinged swinging door,
    and tailored interiors: 'home' | 'scholar' | 'tavern' | 'bakery' | 'temple'.
    Front doorway faces local -Y.
    """
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
    root.scale = Vector((scale, scale, scale))
    link_obj(root, col)

    if interior_type == "tavern":
        w, d = 6.4, 8.6
    elif interior_type == "temple":
        w, d = 5.8, 7.6
    else:
        w, d = 5.4, 7.0
    wall_h = 3.1 if stories == 1 else 4.6
    t = 0.24
    floor_z = 0.22
    door_w = 1.28
    door_h = 2.18

    # Foundation plinth & warm wooden floor (or stone floor for temple)
    create_box(f"{name}_Plinth", (w + 0.3, d + 0.3, 0.44), (0, 0, 0.0), col, mats["nordic_stone"], parent=root)
    floor_mat = mats["nordic_stone"] if interior_type == "temple" else mats["warm_plank"]
    create_box(f"{name}_InteriorFloor", (w - 0.1, d - 0.1, 0.08), (0, 0, floor_z), col, floor_mat, parent=root)

    # 4 Hollow Exterior/Interior Walls
    wall_mat = mats["nordic_stone"] if interior_type == "temple" else mats["plaster"]
    create_box(f"{name}_WallBack", (w, t, wall_h), (0, d * 0.5 - t * 0.5, floor_z + wall_h * 0.5), col, wall_mat, parent=root)
    create_box(f"{name}_WallLeft", (t, d, wall_h), (-w * 0.5 + t * 0.5, 0, floor_z + wall_h * 0.5), col, wall_mat, parent=root)
    create_box(f"{name}_WallRight", (t, d, wall_h), (w * 0.5 - t * 0.5, 0, floor_z + wall_h * 0.5), col, wall_mat, parent=root)
    side_w = (w - door_w) * 0.5
    create_box(f"{name}_WallFrontL", (side_w, t, wall_h), (-door_w * 0.5 - side_w * 0.5, -d * 0.5 + t * 0.5, floor_z + wall_h * 0.5), col, wall_mat, parent=root)
    create_box(f"{name}_WallFrontR", (side_w, t, wall_h), (door_w * 0.5 + side_w * 0.5, -d * 0.5 + t * 0.5, floor_z + wall_h * 0.5), col, wall_mat, parent=root)
    hdr_h = max(0.3, wall_h - door_h)
    create_box(f"{name}_WallFrontHdr", (door_w + 0.1, t, hdr_h), (0, -d * 0.5 + t * 0.5, floor_z + door_h + hdr_h * 0.5), col, wall_mat, parent=root)

    # Timber framing posts, stone wainscoting, diagonal Nordic half-timbering & crossed gable finials!
    for sx in (-w * 0.5, w * 0.5):
        for sy in (-d * 0.5, 0.0, d * 0.5):
            create_box(f"{name}_Post_{sx}_{sy}", (0.26, 0.26, wall_h + 0.12), (sx, sy, floor_z + wall_h * 0.5), col, mats["dark_timber"], parent=root)
        # Side stone wainscoting & horizontal timber belt course
        create_box(f"{name}_StoneWainscotS_{sx}", (0.10, d + 0.06, 0.92), (sx + (0.04 if sx > 0 else -0.04), 0, floor_z + 0.46), col, mats["nordic_stone"], parent=root)
        create_box(f"{name}_BeltBeamS_{sx}", (0.14, d + 0.12, 0.18), (sx + (0.05 if sx > 0 else -0.05), 0, floor_z + 0.96), col, mats["dark_timber"], parent=root)
        # Diagonal Nordic corner timber braces
        for sy_b, ang_b in [(-d * 0.25, 0.55), (d * 0.25, -0.55)]:
            create_box(f"{name}_DiagBrace_{sx}_{sy_b}", (0.12, 1.55, 0.14), (sx + (0.04 if sx > 0 else -0.04), sy_b, floor_z + wall_h * 0.62), col, mats["dark_timber"], rotation=(ang_b, 0, 0), parent=root)
    # Front/back stone wainscoting & timber belt course (split around front doorway)
    create_box(f"{name}_StoneWainscotB", (w + 0.06, 0.10, 0.92), (0, d * 0.5 + 0.04, floor_z + 0.46), col, mats["nordic_stone"], parent=root)
    create_box(f"{name}_BeltBeamB", (w + 0.12, 0.14, 0.18), (0, d * 0.5 + 0.05, floor_z + 0.96), col, mats["dark_timber"], parent=root)
    for fs_x in (-door_w * 0.5 - side_w * 0.5, door_w * 0.5 + side_w * 0.5):
        create_box(f"{name}_StoneWainscotF_{fs_x:.1f}", (side_w, 0.10, 0.92), (fs_x, -d * 0.5 - 0.04, floor_z + 0.46), col, mats["nordic_stone"], parent=root)
        create_box(f"{name}_BeltBeamF_{fs_x:.1f}", (side_w + 0.06, 0.14, 0.18), (fs_x, -d * 0.5 - 0.05, floor_z + 0.96), col, mats["dark_timber"], parent=root)

    create_box(f"{name}_BeamTop", (w + 0.26, d + 0.26, 0.26), (0, 0, floor_z + wall_h), col, mats["dark_timber"], parent=root)

    # Steep Pitched Roof + Carved Ridge + Crossed Nordic Gable Finials + Chimney!
    roof_mat = mats["thatch"] if thatch else mats["shingle"]
    create_pitched_roof(f"{name}_Roof", w, d, 2.75, 0.54, (0, 0, floor_z + wall_h - 0.1), col, roof_mat, parent=root)
    create_box(f"{name}_Ridge", (0.24, d + 1.56, 0.26), (0, 0, floor_z + wall_h + 2.65), col, mats["dark_timber"], parent=root)
    # Iconic Skyrim crossed timber gable finials at front & back roof peaks!
    for end_y in (-d * 0.5 - 0.62, d * 0.5 + 0.62):
        create_box(f"{name}_FinialL_{end_y:.1f}", (0.14, 0.16, 1.35), (-0.18, end_y, floor_z + wall_h + 2.72), col, mats["dark_timber"], rotation=(0, -0.58, 0), parent=root)
        create_box(f"{name}_FinialR_{end_y:.1f}", (0.14, 0.16, 1.35), (0.18, end_y, floor_z + wall_h + 2.72), col, mats["dark_timber"], rotation=(0, 0.58, 0), parent=root)
    if interior_type != "temple":
        create_box(f"{name}_Chimney", (1.02, 1.02, wall_h + 3.1), (w * 0.34, d * 0.32, floor_z + (wall_h + 3.1) * 0.5), col, mats["nordic_stone"], bevel=0.03, parent=root)
        create_box(f"{name}_ChimneyCap", (1.22, 1.22, 0.18), (w * 0.34, d * 0.32, floor_z + wall_h + 3.12), col, mats["nordic_stone"], parent=root)

    # Small Timber Entry Awning & Hanging Shop/Inn Sign!
    create_box(f"{name}_DoorAwning", (door_w + 0.9, 1.15, 0.10), (0, -d * 0.5 - 0.45, floor_z + door_h + 0.35), col, mats["shingle"], rotation=(-0.32, 0, 0), parent=root)
    if interior_type in ("tavern", "bakery", "temple", "scholar"):
        sign_mat = mats["cloth_gold"] if interior_type in ("tavern", "temple") else mats["warm_plank"]
        create_box(f"{name}_SignArm", (0.08, 1.05, 0.08), (door_w * 0.5 + 0.45, -d * 0.5 - 0.52, floor_z + door_h + 0.42), col, mats["iron"], parent=root)
        create_box(f"{name}_HangingSign", (0.07, 0.72, 0.52), (door_w * 0.5 + 0.45, -d * 0.5 - 0.72, floor_z + door_h + 0.05), col, sign_mat, bevel=0.01, parent=root)

    # Warm Glowing Exterior Windows with Dark Timber Mullions & Sills!
    for wx in (-w * 0.34, w * 0.34):
        create_box(f"{name}_WinF_{wx:.1f}", (0.85, 0.14, 0.95), (wx, -d * 0.5 - 0.02, floor_z + 1.55), col, mats["warm_window"], parent=root)
        create_box(f"{name}_WinF_Sill_{wx:.1f}", (1.02, 0.24, 0.10), (wx, -d * 0.5 - 0.06, floor_z + 1.04), col, mats["dark_timber"], parent=root)
        create_box(f"{name}_WinF_MullV_{wx:.1f}", (0.06, 0.18, 0.96), (wx, -d * 0.5 - 0.04, floor_z + 1.55), col, mats["dark_timber"], parent=root)
        create_box(f"{name}_WinF_MullH_{wx:.1f}", (0.88, 0.18, 0.06), (wx, -d * 0.5 - 0.04, floor_z + 1.55), col, mats["dark_timber"], parent=root)
    for wy in (-d * 0.24, d * 0.24):
        create_box(f"{name}_WinSL_{wy:.1f}", (0.14, 0.95, 0.95), (-w * 0.5 - 0.02, wy, floor_z + 1.55), col, mats["warm_window"], parent=root)
        create_box(f"{name}_WinSL_Sill_{wy:.1f}", (0.24, 1.10, 0.10), (-w * 0.5 - 0.06, wy, floor_z + 1.04), col, mats["dark_timber"], parent=root)
        create_box(f"{name}_WinSR_{wy:.1f}", (0.14, 0.95, 0.95), (w * 0.5 + 0.02, wy, floor_z + 1.55), col, mats["warm_window"], parent=root)
        create_box(f"{name}_WinSR_Sill_{wy:.1f}", (0.24, 1.10, 0.10), (w * 0.5 + 0.06, wy, floor_z + 1.04), col, mats["dark_timber"], parent=root)

    # Doorframe & Hinged Swinging Door
    create_box(f"{name}_DoorFrameL", (0.14, 0.30, door_h + 0.08), (-door_w * 0.5 - 0.05, -d * 0.5 + t * 0.5, floor_z + door_h * 0.5), col, mats["dark_timber"], parent=root)
    create_box(f"{name}_DoorFrameR", (0.14, 0.30, door_h + 0.08), (door_w * 0.5 + 0.05, -d * 0.5 + t * 0.5, floor_z + door_h * 0.5), col, mats["dark_timber"], parent=root)
    create_box(f"{name}_DoorFrameT", (door_w + 0.24, 0.32, 0.14), (0, -d * 0.5 + t * 0.5, floor_z + door_h + 0.06), col, mats["dark_timber"], parent=root)

    hinge_name = door_name or f"Door_{name}"
    door_hinge = bpy.data.objects.new(hinge_name, None)
    door_hinge.location = Vector((-door_w * 0.5 + 0.04, -d * 0.5 + t * 0.5, floor_z))
    door_hinge.parent = root
    link_obj(door_hinge, col)
    create_box(f"{hinge_name}_Leaf", (door_w - 0.08, 0.09, door_h - 0.04), ((door_w - 0.08) * 0.5, 0, (door_h - 0.04) * 0.5), col, mats["warm_plank"], bevel=0.01, parent=door_hinge)
    create_box(f"{hinge_name}_IronBand1", (door_w - 0.14, 0.11, 0.08), ((door_w - 0.08) * 0.5, 0, 0.55), col, mats["iron"], parent=door_hinge)
    create_box(f"{hinge_name}_IronBand2", (door_w - 0.14, 0.11, 0.08), ((door_w - 0.08) * 0.5, 0, 1.55), col, mats["iron"], parent=door_hinge)
    create_uv_sphere(f"{hinge_name}_Handle", 0.045, (door_w - 0.22, -0.07, 1.02), col, mats["iron"], parent=door_hinge)

    # Rich, Lived-In Skyrim Interior Furnishings!
    if interior_type == "tavern":
        create_box("Tavern_Rug", (2.8, 3.6, 0.03), (0.0, -0.6, floor_z + 0.05), col, mats["cloth_red"], parent=root)
        create_box("Tavern_BarCounter", (3.6, 0.78, 1.05), (-0.8, 1.8, floor_z + 0.52), col, mats["dark_timber"], bevel=0.02, parent=root)
        create_box("Tavern_BarTop", (3.72, 0.88, 0.08), (-0.8, 1.8, floor_z + 1.06), col, mats["warm_plank"], parent=root)
        for mi in range(4):
            create_cylinder(f"Tavern_Tankard_{mi}", 0.055, 0.068, 0.16, (-2.0 + mi * 0.65, 1.72, floor_z + 1.18), col, mats["cloth_gold" if mi % 2 else "iron"], parent=root)
        for ki in range(3):
            create_cylinder(f"Tavern_Keg_{ki}", 0.29, 0.29, 0.70, (-2.0 + ki * 0.85, 3.2, floor_z + 0.55), col, mats["warm_plank"], rotation=(math.pi / 2, 0, 0), parent=root)
        create_box("Tavern_IndoorHearth", (1.35, 2.0, 1.25), (w * 0.5 - 0.82, 2.2, floor_z + 0.62), col, mats["nordic_stone"], parent=root)
        create_box("Tavern_HearthMantle", (1.45, 2.2, 0.16), (w * 0.5 - 0.82, 2.2, floor_z + 1.32), col, mats["dark_timber"], parent=root)
        create_uv_sphere("Tavern_IndoorFire", 0.42, (w * 0.5 - 0.95, 2.2, floor_z + 0.55), col, mats["fire_glow"], scale=(0.8, 1.1, 0.8), parent=root)
        create_uv_sphere("Tavern_Cauldron", 0.28, (w * 0.5 - 0.95, 2.2, floor_z + 0.95), col, mats["iron"], scale=(1.0, 1.0, 0.82), parent=root)
        # Wall mounted shields & warm wall lanterns
        for wi, wy_s in enumerate([-2.2, 0.4]):
            create_cylinder(f"Tavern_WallShield_{wi}", 0.42, 0.42, 0.08, (-w * 0.5 + 0.30, wy_s, floor_z + 2.15), col, mats["cloth_gold" if wi == 0 else "cloth_red"], rotation=(0, math.pi / 2, 0), parent=root)
        for ti, (tx, ty) in enumerate([(-1.6, -1.2), (1.5, -1.0)]):
            create_box(f"Tavern_Table_{ti}", (1.55, 1.05, 0.08), (tx, ty, floor_z + 0.76), col, mats["warm_plank"], parent=root)
            create_cylinder(f"Tavern_Candle_{ti}", 0.035, 0.035, 0.18, (tx, ty, floor_z + 0.89), col, mats["cloth_cream"], parent=root)
            create_uv_sphere(f"Tavern_CandleFlame_{ti}", 0.04, (tx, ty, floor_z + 1.00), col, mats["fire_glow"], parent=root)
            create_uv_sphere(f"Tavern_StewBowl_{ti}", 0.13, (tx + 0.38, ty - 0.12, floor_z + 0.84), col, mats["dark_timber"], scale=(1.1, 1.1, 0.5), parent=root)
            for lx in (-0.65, 0.65):
                for ly in (-0.42, 0.42):
                    create_box(f"Tavern_TLeg_{ti}_{lx}_{ly}", (0.08, 0.08, 0.74), (tx + lx, ty + ly, floor_z + 0.37), col, mats["dark_timber"], parent=root)
            for ci, cy in enumerate([-0.85, 0.85]):
                create_box(f"Tavern_Chair_{ti}_{ci}", (0.46, 0.46, 0.46), (tx, ty + cy, floor_z + 0.23), col, mats["dark_timber"], parent=root)
        bname = bed_name or "Bed_Freya"
        bed_root = bpy.data.objects.new(bname, None)
        bed_root.location = Vector((-1.9, 3.1, floor_z))
        bed_root.parent = root
        link_obj(bed_root, col)
        create_box(f"{bname}_Frame", (1.15, 2.0, 0.36), (0, 0, 0.18), col, mats["dark_timber"], parent=bed_root)
        create_box(f"{bname}_Mattress", (1.05, 1.9, 0.22), (0, 0, 0.42), col, mats["cloth_cream"], parent=bed_root)
        create_box(f"{bname}_Blanket", (1.08, 1.35, 0.12), (0, -0.22, 0.54), col, mats["cloth_red"], parent=bed_root)
        create_uv_sphere(f"{bname}_Pillow", 0.22, (0, 0.66, 0.58), col, mats["cloth_cream"], scale=(1.5, 0.85, 0.4), parent=bed_root)

    elif interior_type == "bakery":
        # Glowing Arched Stone Bread Oven, Tiered Bread Shelves, Flour Barrels & Kneading Bench!
        create_box("Bakery_StoneOven", (1.85, 1.65, 1.75), (1.3, 2.1, floor_z + 0.86), col, mats["nordic_stone"], bevel=0.05, parent=root)
        create_cylinder("Bakery_OvenChimney", 0.48, 0.38, 1.5, (1.4, 2.2, floor_z + 2.3), col, mats["nordic_stone"], parent=root)
        create_uv_sphere("Bakery_OvenGlow", 0.44, (0.48, 2.1, floor_z + 0.94), col, mats["fire_glow"], scale=(0.55, 0.95, 0.72), parent=root)
        create_box("Bakery_Counter", (3.0, 0.82, 0.96), (-0.8, 0.4, floor_z + 0.48), col, mats["warm_plank"], bevel=0.02, parent=root)
        # Tiered Bread Shelf along back wall loaded with loaves & sweetrolls
        create_box("Bakery_ShelfFrame", (2.2, 0.46, 2.0), (-1.2, 3.0, floor_z + 1.0), col, mats["dark_timber"], parent=root)
        for sh_z in (0.75, 1.25, 1.75):
            for bi in range(4):
                create_uv_sphere(f"Bakery_ShelfLoaf_{sh_z}_{bi}", 0.14, (-1.95 + bi * 0.48, 2.86, floor_z + sh_z), col, mats["thatch"], scale=(1.25, 0.85, 0.65), parent=root)
        for li in range(5):
            create_uv_sphere(f"Bakery_Loaf_{li}", 0.14, (-1.9 + li * 0.44, 0.35, floor_z + 1.03), col, mats["thatch"], scale=(1.25, 0.85, 0.65), parent=root)
        for si in range(3):
            create_cylinder(f"Bakery_FlourSack_{si}", 0.28, 0.22, 0.72, (-1.9 + si * 0.62, 2.15, floor_z + 0.36), col, mats["cloth_cream"], parent=root)

    elif interior_type == "temple":
        # Temple of the Blossoming Grove: Central Stone Altar, Golden Shrine, Alchemy Desk with Potion Vials, Pews!
        create_box("Temple_Carpet", (1.6, 4.8, 0.03), (0.0, -0.2, floor_z + 0.05), col, mats["cloth_gold"], parent=root)
        create_box("Temple_AltarDais", (2.8, 1.9, 0.32), (0.0, 2.3, floor_z + 0.16), col, mats["nordic_stone"], parent=root)
        create_box("Temple_Altar", (1.9, 0.98, 0.96), (0.0, 2.4, floor_z + 0.80), col, mats["nordic_stone"], bevel=0.03, parent=root)
        create_uv_sphere("Temple_ShrineGlow", 0.30, (0.0, 2.4, floor_z + 1.50), col, mats["fire_glow"], parent=root)
        create_uv_sphere("Temple_BlossomBough", 0.42, (0.0, 2.65, floor_z + 1.85), col, mats["sacred_blossom"], scale=(1.4, 0.7, 0.9), parent=root)
        create_box("Temple_Banner", (1.35, 0.06, 2.55), (0.0, 3.55, floor_z + 2.0), col, mats["cloth_gold"], parent=root)
        # Temple Apothecary & Alchemy Desk on the Right Side with Colored Potion Bottles & Books!
        create_box("Temple_AlchemyDesk", (1.45, 0.72, 0.88), (1.85, 1.65, floor_z + 0.44), col, mats["dark_timber"], parent=root)
        for vi, (vx, vm) in enumerate([(1.42, "cloth_green"), (1.65, "cloth_red"), (1.88, "cloth_gold"), (2.10, "water")]):
            create_cylinder(f"Temple_Vial_{vi}", 0.05, 0.03, 0.22, (vx, 1.62, floor_z + 0.99), col, mats[vm], parent=root)
        create_box("Temple_Tome", (0.34, 0.26, 0.07), (2.25, 1.68, floor_z + 0.92), col, mats["cloth_red"], parent=root)
        for pi, py in enumerate([-1.4, 0.1]):
            create_box(f"Temple_PewL_{pi}", (1.55, 0.50, 0.48), (-1.55, py, floor_z + 0.24), col, mats["dark_timber"], parent=root)
            create_box(f"Temple_PewR_{pi}", (1.55, 0.50, 0.48), (1.55, py, floor_z + 0.24), col, mats["dark_timber"], parent=root)

    else:
        # Cozy Lived-In Townsfolk Home Interior: Hearth, Rug, Quilted Bed, Table + Candle/Bowl, Personal Chest & Role Props!
        create_box(f"{name}_Rug", (1.8, 2.2, 0.025), (0.0, -0.3, floor_z + 0.04), col, mats["cloth_green" if interior_type == "scholar" else "cloth_red"], parent=root)
        # Small corner stone hearth fireplace inside every home!
        create_box(f"{name}_Hearth", (1.15, 0.85, 1.12), (1.65, 2.85, floor_z + 0.56), col, mats["nordic_stone"], parent=root)
        create_uv_sphere(f"{name}_HearthFire", 0.26, (1.65, 2.48, floor_z + 0.45), col, mats["fire_glow"], scale=(1.0, 0.7, 0.8), parent=root)

        bname = bed_name or f"Bed_{name}"
        bed_root = bpy.data.objects.new(bname, None)
        bed_root.location = Vector((-1.65, 1.85, floor_z))
        bed_root.parent = root
        link_obj(bed_root, col)
        create_box(f"{bname}_Frame", (1.18, 2.08, 0.36), (0, 0, 0.18), col, mats["dark_timber"], parent=bed_root)
        create_box(f"{bname}_Headboard", (1.20, 0.12, 0.92), (0, 0.98, 0.46), col, mats["dark_timber"], parent=bed_root)
        create_box(f"{bname}_Mattress", (1.06, 1.94, 0.20), (0, 0, 0.42), col, mats["cloth_cream"], parent=bed_root)
        blanket_mat = mats["cloth_green"] if interior_type == "scholar" else mats["cloth_red"]
        create_box(f"{bname}_Blanket", (1.08, 1.38, 0.10), (0, -0.24, 0.53), col, blanket_mat, parent=bed_root)
        create_uv_sphere(f"{bname}_Pillow", 0.22, (0, 0.68, 0.58), col, mats["cloth_cream"], scale=(1.5, 0.85, 0.4), parent=bed_root)

        create_box(f"{name}_Table", (1.35, 0.88, 0.07), (1.35, 0.4, floor_z + 0.76), col, mats["warm_plank"], parent=root)
        create_cylinder(f"{name}_Candle", 0.032, 0.032, 0.16, (1.58, 0.55, floor_z + 0.88), col, mats["cloth_cream"], parent=root)
        create_uv_sphere(f"{name}_CandleGlow", 0.035, (1.58, 0.55, floor_z + 0.98), col, mats["fire_glow"], parent=root)
        create_uv_sphere(f"{name}_Bowl", 0.13, (1.12, 0.32, floor_z + 0.84), col, mats["dark_timber"], scale=(1.1, 1.1, 0.48), parent=root)
        for lx in (-0.56, 0.56):
            for ly in (-0.34, 0.34):
                create_box(f"{name}_TLeg_{lx}_{ly}", (0.07, 0.07, 0.74), (1.35 + lx, 0.4 + ly, floor_z + 0.37), col, mats["dark_timber"], parent=root)
        create_box(f"{name}_Chair", (0.45, 0.45, 0.45), (1.35, -0.45, floor_z + 0.22), col, mats["dark_timber"], parent=root)
        create_box(f"{name}_Chest", (0.98, 0.54, 0.54), (-1.65, 0.25, floor_z + 0.27), col, mats["dark_timber"], bevel=0.02, parent=root)
        create_box(f"{name}_ChestBand", (1.00, 0.56, 0.08), (-1.65, 0.25, floor_z + 0.42), col, mats["iron"], parent=root)

        if interior_type == "scholar":
            create_box("Soren_Bookshelf", (1.75, 0.44, 2.25), (-0.1, 3.05, floor_z + 1.12), col, mats["dark_timber"], parent=root)
            for row_z in (0.55, 1.05, 1.55, 1.98):
                for bk_i in range(6):
                    bk_m = mats[["cloth_red", "cloth_green", "cloth_gold", "cloth_cream"][(bk_i + int(row_z * 3)) % 4]]
                    create_box(f"Soren_Book_{row_z}_{bk_i}", (0.14, 0.24, 0.30), (-0.75 + bk_i * 0.26, 2.95, floor_z + row_z), col, bk_m, parent=root)
            create_cylinder("Item_Scroll_01", 0.035, 0.035, 0.32, (1.35, 0.4, floor_z + 0.83), col, mats["cloth_cream"], rotation=(0, math.pi / 2, 0.4), parent=root)
            for vi, vx in enumerate([1.02, 1.18]):
                create_cylinder(f"Soren_Vial_{vi}", 0.045, 0.028, 0.18, (vx, 0.62, floor_z + 0.89), col, mats["cloth_green" if vi == 0 else "cloth_gold"], parent=root)
        else:
            # Wall shelf with jars & shield/tool detail in homes
            create_box(f"{name}_WallShelf", (1.35, 0.32, 0.08), (0.0, 3.12, floor_z + 1.48), col, mats["warm_plank"], parent=root)
            create_cylinder(f"{name}_ShelfJar1", 0.09, 0.07, 0.26, (-0.32, 3.10, floor_z + 1.65), col, mats["thatch"], parent=root)
            create_cylinder(f"{name}_ShelfJar2", 0.08, 0.06, 0.22, (0.28, 3.10, floor_z + 1.63), col, mats["cloth_cream"], parent=root)

    return root


def build_market_stall(name, location, yaw, cloth_mat, col, mats):
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
    link_obj(root, col)
    create_box(f"{name}_Counter", (2.6, 1.15, 0.92), (0, 0, 0.46), col, mats["warm_plank"], bevel=0.02, parent=root)
    for px in (-1.22, 1.22):
        for py in (-0.52, 0.52):
            h = 2.45 if py > 0 else 2.15
            create_box(f"{name}_Post_{px}_{py}", (0.11, 0.11, h), (px, py, h * 0.5), col, mats["dark_timber"], parent=root)
    create_box(f"{name}_Canopy", (2.85, 1.55, 0.08), (0, 0.0, 2.32), col, cloth_mat, rotation=(-0.22, 0, 0), parent=root)
    create_box(f"{name}_Crate1", (0.58, 0.48, 0.34), (-0.75, 0.0, 1.09), col, mats["dark_timber"], parent=root)
    create_cylinder(f"{name}_Jar", 0.14, 0.10, 0.38, (0.78, 0.08, 1.11), col, mats["thatch"], parent=root)
    for bi in range(3):
        create_uv_sphere(f"{name}_Loaf_{bi}", 0.13, (-0.10 + bi * 0.24, -0.10, 0.98), col, mats["thatch"], scale=(1.2, 0.85, 0.65), parent=root)
    return root


def build_staircase(name, x_center, y_start, y_end, z_start, z_end, width, num_steps, col, mats, add_walls=True):
    """
    Flush architectural stone staircase running EXACTLY from (y_start, z_start) to (y_end, z_end)
    with zero vertical wall intersection and solid skirt beneath every step!
    """
    root = bpy.data.objects.new(name, None)
    link_obj(root, col)
    dy = (y_end - y_start) / num_steps
    dz = (z_end - z_start) / num_steps
    for i in range(num_steps):
        sy = y_start + (i + 0.5) * dy
        sz = z_start + (i + 1) * dz
        step_h = dz + 2.2
        create_box(f"{name}_Step_{i}", (width, dy + 0.08, step_h), (x_center, sy, sz - step_h * 0.5), col, mats["nordic_stone"], parent=root)
    if add_walls:
        length = math.hypot(y_end - y_start, z_end - z_start)
        pitch = math.atan2(z_end - z_start, y_end - y_start)
        for side, sx in [("L", x_center - width * 0.5 - 0.38), ("R", x_center + width * 0.5 + 0.38)]:
            create_box(
                f"{name}_Wall_{side}",
                (0.76, length + 0.3, 1.45),
                (sx, (y_start + y_end) * 0.5, (z_start + z_end) * 0.5 + 0.42),
                col, mats["nordic_stone"],
                rotation=(pitch, 0, 0),
                bevel=0.03,
                parent=root
            )
    return root


# ---------------------------------------------------------------------------
# 2. Expanded Fortified City Walls, Gatehouse & Stepped Bastion Towers
# ---------------------------------------------------------------------------
def build_city_walls_and_gate(col, mats):
    # Main City Gate at (0, -14.0, Z=3.0)
    gz = 3.0
    for side, gx in [("L", -4.6), ("R", 4.6)]:
        create_box(f"GateTower_{side}", (4.4, 4.6, 11.2), (gx, -14.0, gz + 4.0), col, mats["nordic_stone"], bevel=0.05)
        create_box(f"GateTower_Cren_{side}", (4.8, 5.0, 0.9), (gx, -14.0, gz + 9.6), col, mats["nordic_stone"], bevel=0.03)
        create_pitched_roof(f"GateTower_Roof_{side}", 4.5, 4.7, 2.5, 0.4, (gx, -14.0, gz + 9.9), col, mats["shingle"])
        create_box(f"GateBanner_{side}", (1.2, 0.08, 3.6), (gx, -16.35, gz + 5.4), col, mats["cloth_gold"])
    create_box("Gate_OverheadBridge", (5.4, 4.4, 2.6), (0.0, -14.0, gz + 6.5), col, mats["nordic_stone"], bevel=0.04)
    create_box("Gate_TimberHeader", (5.4, 4.7, 0.45), (0.0, -14.0, gz + 5.1), col, mats["dark_timber"])

    # Cleanly Stepped Perimeter Fortification Ring around the Expanded 64m x 86m Citadel!
    # Every elevation step occurs right at a Corner Bastion Tower (no floating wall seams!)
    wall_ring = [
        # (x, y, base_tier_z, is_bastion)
        (-6.6, -14.0, 3.0, False),
        (-28.5, -14.0, 3.0, True),
        (-29.5, 14.0, 3.0, True),
        (-28.0, 21.0, 7.2, True),
        (-27.5, 41.0, 7.2, True),
        (-23.5, 48.0, 11.8, True),
        (-21.0, 68.0, 11.8, True),
        (0.0, 71.0, 11.8, True),
        (21.0, 68.0, 11.8, True),
        (23.5, 48.0, 11.8, True),
        (27.5, 41.0, 7.2, True),
        (28.0, 21.0, 7.2, True),
        (29.5, 14.0, 3.0, True),
        (28.5, -14.0, 3.0, True),
        (6.6, -14.0, 3.0, False),
    ]
    for i in range(len(wall_ring) - 1):
        x0, y0, z0, _ = wall_ring[i]
        x1, y1, z1, _ = wall_ring[i + 1]
        mx, my = (x0 + x1) * 0.5, (y0 + y1) * 0.5
        top_z = max(z0, z1) + 5.4
        wall_h = 11.5
        length = math.hypot(x1 - x0, y1 - y0)
        ang = math.atan2(y1 - y0, x1 - x0)
        create_box(f"CityWall_{i:02d}", (length + 0.8, 2.0, wall_h), (mx, my, top_z - wall_h * 0.5), col, mats["nordic_stone"], rotation=(0, 0, ang), bevel=0.04)
        create_box(f"CityWallWalk_{i:02d}", (length, 2.35, 0.25), (mx, my, top_z + 0.12), col, mats["dark_timber"], rotation=(0, 0, ang))

    bastion_idx = 0
    for bx, by, bz, is_b in wall_ring:
        if not is_b:
            continue
        top_z = bz + 7.2
        tower_h = 13.5
        create_cylinder(f"BastionTower_{bastion_idx}", 2.7, 2.5, tower_h, (bx, by, top_z - tower_h * 0.5), col, mats["nordic_stone"], segments=10, smooth=False)
        create_cylinder(f"BastionRoof_{bastion_idx}", 3.1, 0.15, 2.9, (bx, by, top_z + 1.45), col, mats["shingle"], segments=10, smooth=False)
        bastion_idx += 1


# ---------------------------------------------------------------------------
# 3. Tier 1: Expanded Plains & Market District (Z = 3.0, Y in [-14..+14])
# ---------------------------------------------------------------------------
def build_tier1_plains_district(col, mats):
    z1 = 3.0
    # Solid Stone Foundation + Crisp Cobblestone Plaza covering EXACTLY X in [-29..29], Y in [-14..+14]
    create_box("Tier1_PlazaFoundation", (58.0, 28.0, 3.6), (0.0, 0.0, z1 - 1.80), col, mats["nordic_stone"])
    create_box("Tier1_CobblePlaza", (57.6, 27.6, 0.24), (0.0, 0.0, z1 - 0.10), col, mats["cobblestone"])

    # Stone Town Well in Center of Market Square (0, +1.5)
    wx, wy = 0.0, 1.5
    create_cylinder("MarketWell_Base", 1.20, 1.20, 1.05, (wx, wy, z1 + 0.52), col, mats["nordic_stone"], segments=14, smooth=False)
    create_cylinder("MarketWell_Water", 0.96, 0.96, 0.10, (wx, wy, z1 + 0.85), col, mats["water"], segments=14)
    for sx in (-1.10, 1.10):
        create_box(f"WellPost_{sx}", (0.14, 0.14, 2.35), (wx + sx, wy, z1 + 1.52), col, mats["dark_timber"])
    create_pitched_roof("Well_Roof", 2.5, 1.85, 1.05, 0.25, (wx, wy, z1 + 2.58), col, mats["shingle"])

    # 4 Spacious Market Stalls framing the wide central plaza
    build_market_stall("MarketStall_Produce", (-7.4, 0.5, z1), math.radians(-84), mats["cloth_red"], col, mats)
    build_market_stall("MarketStall_Bakery", (-7.2, 6.4, z1), math.radians(-98), mats["cloth_gold"], col, mats)
    build_market_stall("MarketStall_Crafts", (7.4, 0.5, z1), math.radians(84), mats["cloth_green"], col, mats)
    build_market_stall("MarketStall_Herbs", (7.2, 6.4, z1), math.radians(98), mats["cloth_cream"], col, mats)

    # Wooden Town Noticeboard at (4.8, -5.2)
    create_box("Noticeboard_PostL", (0.12, 0.12, 2.1), (4.2, -5.2, z1 + 1.05), col, mats["dark_timber"])
    create_box("Noticeboard_PostR", (0.12, 0.12, 2.1), (5.4, -5.2, z1 + 1.05), col, mats["dark_timber"])
    create_box("Noticeboard_Board", (1.25, 0.08, 0.95), (4.8, -5.2, z1 + 1.52), col, mats["warm_plank"])
    for ni, (nx, nz) in enumerate([(-0.32, 0.12), (0.05, 0.18), (0.34, -0.05), (-0.18, -0.18)]):
        create_box(f"NoticePaper_{ni}", (0.22, 0.02, 0.28), (4.8 + nx, -5.25, z1 + 1.52 + nz), col, mats["cloth_cream"], rotation=(0, 0.08 * (ni - 1), 0))

    # --- SOUTHEAST FORGE QUARTER (Mathematically clear of walls & tavern!) ---
    # Ulfrik's Blacksmith Cottage at (21.5, -7.2), yaw=-90° -> X in [18.0, 25.0], Y in [-9.9, -4.5]
    build_nordic_cottage("Blacksmith_House", (21.5, -7.2, z1), math.radians(-90), col, mats, scale=0.98, thatch=False,
                         interior_type="home", door_name="Door_Blacksmith", bed_name="Bed_Ulfrik")
    # Open-Air Forge Pavilion at (13.4, -7.2) -> X in [11.1, 15.7] with Bellows, Weapon Rack & Grindstone!
    fx, fy = 13.4, -7.2
    for px in (-2.0, 2.0):
        for py in (-1.6, 1.6):
            create_box(f"ForgePost_{px}_{py}", (0.18, 0.18, 3.0), (fx + px, fy + py, z1 + 1.5), col, mats["dark_timber"])
    create_box("Forge_Awning", (4.6, 3.8, 0.14), (fx, fy, z1 + 3.05), col, mats["shingle"], rotation=(0, -0.18, 0))
    create_box("Forge_Hearth", (1.8, 1.4, 1.05), (fx + 0.8, fy, z1 + 0.52), col, mats["nordic_stone"], bevel=0.04)
    create_box("Forge_ChimneyHood", (1.5, 1.2, 2.4), (fx + 0.9, fy, z1 + 2.4), col, mats["nordic_stone"])
    create_uv_sphere("Forge_Embers", 0.52, (fx + 0.55, fy, z1 + 1.05), col, mats["fire_glow"], scale=(1.0, 0.85, 0.45))
    # Leather Forge Bellows feeding coals
    create_box("Forge_Bellows", (0.85, 0.55, 0.32), (fx + 0.85, fy + 1.15, z1 + 1.02), col, mats["dark_timber"], rotation=(0.24, 0, 0))
    create_cylinder("Anvil_Stump", 0.34, 0.30, 0.72, (fx - 0.85, fy + 0.2, z1 + 0.36), col, mats["bark"], segments=12)
    create_box("Anvil_Body", (0.72, 0.26, 0.26), (fx - 0.85, fy + 0.2, z1 + 0.85), col, mats["iron"], bevel=0.02)
    create_box("Forge_Trough", (1.1, 0.52, 0.55), (fx - 0.9, fy - 1.0, z1 + 0.28), col, mats["dark_timber"])
    create_box("Forge_TroughWater", (0.94, 0.38, 0.06), (fx - 0.9, fy - 1.0, z1 + 0.52), col, mats["water"])
    # Weapon Rack & Spinning Grindstone beside Forge!
    create_box("Forge_WeaponRackFrame", (1.35, 0.28, 1.32), (fx - 0.35, fy + 1.48, z1 + 0.66), col, mats["dark_timber"])
    for si in range(3):
        create_box(f"Forge_SwordBlade_{si}", (0.07, 0.03, 1.05), (fx - 0.78 + si * 0.42, fy + 1.42, z1 + 0.82), col, mats["iron"])
        create_box(f"Forge_SwordGuard_{si}", (0.24, 0.05, 0.06), (fx - 0.78 + si * 0.42, fy + 1.42, z1 + 1.18), col, mats["cloth_gold"])
    create_cylinder("Forge_Grindstone", 0.36, 0.36, 0.16, (fx + 1.55, fy - 1.45, z1 + 0.62), col, mats["nordic_stone"], rotation=(math.pi / 2, 0, 0), segments=14)
    create_box("Forge_GrindStand", (0.65, 0.48, 0.48), (fx + 1.55, fy - 1.45, z1 + 0.24), col, mats["dark_timber"])

    # Market Square Wooden Merchant Cart (parked neatly at (-3.8, -8.8) clear of main gate road!)
    mcx, mcy = -4.2, -8.8
    create_box("MarketCart_Bed", (2.1, 1.25, 0.52), (mcx, mcy, z1 + 0.72), col, mats["warm_plank"], rotation=(0, 0, 0.22), bevel=0.02)
    for wy_c in (-0.68, 0.68):
        create_cylinder(f"MarketCart_Wheel_{wy_c}", 0.46, 0.46, 0.10, (mcx - wy_c * math.sin(0.22), mcy + wy_c * math.cos(0.22), z1 + 0.46), col, mats["dark_timber"], rotation=(math.pi / 2, 0, 0.22), segments=14)
    create_cylinder("MarketCart_Barrel", 0.28, 0.28, 0.62, (mcx - 0.35, mcy, z1 + 1.12), col, mats["dark_timber"])
    create_box("MarketCart_Sack", (0.62, 0.48, 0.42), (mcx + 0.38, mcy + 0.10, z1 + 1.05), col, mats["cloth_cream"], rotation=(0, 0, 0.4))

    # Hanging Wrought-Iron Street Lanterns lighting the Market Plaza & West Residential Lane!
    for l_idx, (lx, ly) in enumerate([(-11.2, -4.5), (-11.2, 4.8), (11.2, -1.5), (4.6, 8.8)]):
        create_box(f"StreetLantern_Post_{l_idx}", (0.14, 0.14, 3.15), (lx, ly, z1 + 1.58), col, mats["dark_timber"])
        create_box(f"StreetLantern_Arm_{l_idx}", (0.72, 0.08, 0.08), (lx + (0.32 if lx < 0 else -0.32), ly, z1 + 3.02), col, mats["iron"])
        create_box(f"StreetLantern_Glass_{l_idx}", (0.24, 0.24, 0.34), (lx + (0.60 if lx < 0 else -0.60), ly, z1 + 2.74), col, mats["warm_window"])

    # --- NORTHEAST TAVERN QUARTER ---
    # 2-Story Bannered Tavern at (20.8, +7.6), yaw=-90°, scale=1.12 -> X in [16.0, 25.6], Y in [4.0, 11.2]
    build_nordic_cottage("Tavern_BanneredHall", (20.8, 7.6, z1), math.radians(-90), col, mats, scale=1.12, thatch=False, stories=2,
                         interior_type="tavern", door_name="Door_Tavern", bed_name="Bed_Freya")
    # Outdoor Tavern Firepit & Benches at (11.8, +7.6)
    tx, ty = 11.8, 7.6
    create_cylinder("TavernFire_Ring", 1.15, 1.25, 0.38, (tx, ty, z1 + 0.19), col, mats["nordic_stone"], segments=12, smooth=False)
    create_uv_sphere("TavernFire_LogsGlow", 0.56, (tx, ty, z1 + 0.26), col, mats["fire_glow"], scale=(1.0, 1.0, 0.24))
    create_cylinder("TavernFire_LogA", 0.10, 0.10, 1.15, (tx, ty, z1 + 0.34), col, mats["bark"], rotation=(math.pi / 2, 0, 0.6))
    create_cylinder("TavernFire_LogB", 0.10, 0.10, 1.15, (tx, ty, z1 + 0.36), col, mats["bark"], rotation=(math.pi / 2, 0, -0.7))
    for bi, ang in enumerate([0.4, 2.3, 4.2]):
        bx = tx + math.cos(ang) * 2.15
        by = ty + math.sin(ang) * 2.15
        create_box(f"TavernBench_{bi}", (1.55, 0.45, 0.48), (bx, by, z1 + 0.24), col, mats["dark_timber"], rotation=(0, 0, ang + math.pi / 2), bevel=0.02)

    # --- WEST RESIDENTIAL & BAKERY QUARTER (3 Cleanly Separated Walkable Buildings — ZERO OVERLAP!) ---
    # 1. Astrid's Merchant Cottage: (-21.0, -7.8) -> Y in [-10.5, -5.1] (eaves [-11.0, -4.6])
    build_nordic_cottage("Cottage_West1_Astrid", (-21.0, -7.8, z1), math.radians(90), col, mats, scale=0.96, thatch=True,
                         interior_type="home", door_name="Door_Astrid", bed_name="Bed_Astrid")
    # 2. Alden's Guard Cottage: (-21.0, +0.8) -> Y in [-1.9, +3.5] (eaves [-2.4, +4.0]) — 2.2m clear alley from Astrid!
    build_nordic_cottage("Cottage_West2_Alden", (-21.0, 0.8, z1), math.radians(90), col, mats, scale=0.98, thatch=False,
                         interior_type="home", door_name="Door_Alden", bed_name="Bed_Alden")
    # 3. NEW WALKABLE WHITERUN HEARTH BAKERY: (-20.8, +9.4) -> Y in [+6.7, +12.1] (eaves [+6.2, +12.6]) — 2.2m alley from Alden, 1.4m from Tier 2 retaining wall!
    build_nordic_cottage("Whiterun_Bakery", (-20.8, 9.4, z1), math.radians(90), col, mats, scale=0.98, thatch=True,
                         interior_type="bakery", door_name="Door_Bakery")

    # Street Braziers lighting the Gate, Market & Stairway #1
    build_brazier("Brazier_GateL", (-3.6, -10.5, z1), col, mats, add_light=True, energy=260.0)
    build_brazier("Brazier_GateR", (3.6, -10.5, z1), col, mats, add_light=True, energy=260.0)
    build_brazier("Brazier_Stair1L", (-4.2, 13.0, z1), col, mats, add_light=True, energy=260.0)
    build_brazier("Brazier_Stair1R", (4.2, 13.0, z1), col, mats, add_light=True, energy=260.0)

    # --- SEAMLESS TRANSITION #1: TIER 1 (Y=14.0, Z=3.0) -> TIER 2 (Y=21.0, Z=7.2) ---
    # Flush Grand Stairway (width 6.4m) with ZERO retaining wall cutting through it!
    build_staircase("Stairway_Tier1_to_Tier2", 0.0, 14.0, 21.0, 3.0, 7.2, 6.4, 16, col, mats, add_walls=True)
    # Flanking Stepped Stone Retaining Buttresses + Garden Planter Terraces on Left & Right of Stairway #1!
    for side, sx in [("L", -16.4), ("R", 16.4)]:
        # Lower retaining terrace (Y in [14.0..17.6], top at Z=5.1)
        create_box(f"Tier12_StepRetainerLow_{side}", (25.2, 3.8, 4.4), (sx, 15.8, 2.90), col, mats["nordic_stone"], bevel=0.04)
        # Upper retaining wall rising flush to Tier 2 (Y in [17.5..21.2], top at Z=7.2)
        create_box(f"Tier12_StepRetainerHigh_{side}", (25.2, 3.8, 6.4), (sx, 19.3, 4.00), col, mats["nordic_stone"], bevel=0.04)
        # Sculpted Nordic Stone Planter Boxes with spiky leafy ferns & distinct pink/gold blossom sprigs!
        for pi in range(3):
            px = sx - 7.5 + pi * 7.5
            create_box(f"Tier12_Planter_{side}_{pi}", (2.15, 1.25, 0.58), (px, 15.8, 5.29), col, mats["nordic_stone"], bevel=0.03)
            create_box(f"Tier12_Soil_{side}_{pi}", (1.88, 0.98, 0.10), (px, 15.8, 5.56), col, mats["dirt_road"])
            for fi in range(6):
                fa = fi * (math.pi / 3.0) + 0.25
                fx_p = px + math.cos(fa) * 0.52
                fy_p = 15.8 + math.sin(fa) * 0.26
                create_cylinder(f"Tier12_Fern_{side}_{pi}_{fi}", 0.18, 0.02, 0.68, (fx_p, fy_p, 5.84), col, mats["pine"], rotation=(0.35 * math.sin(fa), -0.35 * math.cos(fa), fa), segments=5)
            for bi_f, (bx_f, by_f) in enumerate([(-0.45, 0.05), (0.02, -0.06), (0.48, 0.04)]):
                create_cylinder(f"Tier12_FlowerStem_{side}_{pi}_{bi_f}", 0.03, 0.03, 0.48, (px + bx_f, 15.8 + by_f, 5.82), col, mats["pine"], segments=5)
                create_uv_sphere(f"Tier12_FlowerHead_{side}_{pi}_{bi_f}", 0.13, (px + bx_f, 15.8 + by_f, 6.08), col, mats["sacred_blossom"], scale=(1.2, 1.2, 0.65), u_seg=7, v_seg=5)


# ---------------------------------------------------------------------------
# 4. Tier 2: Expanded Wind District — Sacred Tree, Mead Hall, Sanctuary & Temple (Z = 7.2)
# ---------------------------------------------------------------------------
def build_sacred_tree(location, col, mats):
    root = bpy.data.objects.new("Sacred_Gildergreen_Tree", None)
    root.location = Vector(location)
    link_obj(root, col)

    pool_mesh = bpy.data.meshes.new("SacredPool_StoneRing")
    pbm = bmesh.new()
    segs = 28
    r_out, r_in, h_w = 5.35, 4.65, 0.72
    vo_b, vo_t, vi_b, vi_t = [], [], [], []
    for i in range(segs):
        a = 2 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        vo_b.append(pbm.verts.new((ca * r_out, sa * r_out, 0.0)))
        vo_t.append(pbm.verts.new((ca * r_out, sa * r_out, h_w)))
        vi_b.append(pbm.verts.new((ca * r_in, sa * r_in, 0.0)))
        vi_t.append(pbm.verts.new((ca * r_in, sa * r_in, h_w)))
    for i in range(segs):
        ni = (i + 1) % segs
        pbm.faces.new((vo_b[i], vo_b[ni], vo_t[ni], vo_t[i]))
        pbm.faces.new((vi_t[i], vi_t[ni], vi_b[ni], vi_b[i]))
        pbm.faces.new((vo_t[i], vo_t[ni], vi_t[ni], vi_t[i]))
    pbm.to_mesh(pool_mesh)
    pbm.free()
    pool_ring = bpy.data.objects.new("SacredPool_StoneRing", pool_mesh)
    pool_ring.parent = root
    link_obj(pool_ring, col)
    pool_ring.data.materials.append(mats["nordic_stone"])

    create_cylinder("SacredPool_Water", 4.70, 4.70, 0.10, (0, 0, 0.56), col, mats["water"], segments=28, parent=root)
    create_cylinder("SacredTree_Island", 2.15, 2.35, 0.84, (0, 0, 0.42), col, mats["nordic_stone"], segments=18, smooth=False, parent=root)

    bm = bmesh.new()

    def add_seg(p0, p1, r0, r1, segs=10):
        vec = p1 - p0
        if vec.length < 0.05:
            return
        z_ax = vec.normalized()
        up = Vector((0, 0, 1)) if abs(z_ax.z) < 0.95 else Vector((1, 0, 0))
        x_ax = up.cross(z_ax).normalized()
        y_ax = z_ax.cross(x_ax).normalized()
        ring0, ring1 = [], []
        for i in range(segs):
            a = 2 * math.pi * i / segs
            ca, sa = math.cos(a), math.sin(a)
            ring0.append(bm.verts.new(p0 + (x_ax * ca + y_ax * sa) * r0))
            ring1.append(bm.verts.new(p1 + (x_ax * ca + y_ax * sa) * r1))
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((ring0[i], ring0[ni], ring1[ni], ring1[i]))

    p_cur = Vector((0, 0, 0.7))
    for s in range(5):
        t0, t1 = s / 5.0, (s + 1) / 5.0
        p_next = Vector((0.35 * math.sin(t1 * 2.5), -0.25 * t1, 0.7 + 4.4 * t1))
        add_seg(p_cur, p_next, 0.92 * (1.0 - 0.42 * t0), 0.92 * (1.0 - 0.42 * t1), segs=12)
        p_cur = p_next

    rng = random.Random(512)
    blossom_tips = []
    for i in range(8):
        az = 2 * math.pi * i / 8.0 + rng.uniform(-0.2, 0.2)
        mid = p_cur + Vector((math.cos(az) * 2.8, math.sin(az) * 2.8, rng.uniform(1.8, 3.0)))
        end = mid + Vector((math.cos(az) * 3.2, math.sin(az) * 3.2, rng.uniform(0.8, 2.2)))
        add_seg(p_cur, mid, 0.42, 0.24, segs=8)
        add_seg(mid, end, 0.24, 0.10, segs=6)
        blossom_tips.append((end, 2.1))
        for _ in range(2):
            saz = az + rng.uniform(-0.7, 0.7)
            sub = mid + Vector((math.cos(saz) * 2.4, math.sin(saz) * 2.4, rng.uniform(0.8, 2.0)))
            add_seg(mid, sub, 0.18, 0.07, segs=6)
            blossom_tips.append((sub, 1.65))
    blossom_tips.append((p_cur + Vector((0, 0, 4.2)), 2.5))

    tm = bpy.data.meshes.new("SacredTree_Trunk")
    bm.to_mesh(tm)
    bm.free()
    to = bpy.data.objects.new("SacredTree_Trunk", tm)
    to.parent = root
    link_obj(to, col)
    to.data.materials.append(mats["bark"])
    set_smooth(to)

    bm_b = bmesh.new()
    petal = [Vector((0, -0.22, 0)), Vector((-0.18, 0, 0.04)), Vector((0, 0.22, 0.02)), Vector((0.18, 0, 0.04))]
    for center, rad in blossom_tips:
        for _ in range(62):
            u = rng.uniform(0, 2 * math.pi)
            cp = rng.uniform(-1, 1)
            sp = math.sqrt(max(0.0, 1.0 - cp * cp))
            rr = rad * (rng.random() ** 0.45)
            pos = center + Vector((rr * sp * math.cos(u), rr * sp * math.sin(u), rr * cp * 0.65))
            rot = Euler((rng.uniform(-1.2, 1.2), rng.uniform(-1.2, 1.2), rng.uniform(0, 6.28)))
            sc = rng.uniform(0.9, 1.7)
            xf = Matrix.Translation(pos) @ rot.to_matrix().to_4x4() @ Matrix.Scale(sc, 4)
            bm_b.faces.new([bm_b.verts.new(xf @ p) for p in petal])
    bm_mesh = bpy.data.meshes.new("SacredTree_Blossoms")
    bm_b.to_mesh(bm_mesh)
    bm_b.free()
    bo = bpy.data.objects.new("SacredTree_Blossoms", bm_mesh)
    bo.parent = root
    link_obj(bo, col)
    bo.data.materials.append(mats["sacred_blossom"])

    for bi in range(4):
        ang = bi * math.pi / 2 + math.pi / 4
        bx = math.cos(ang) * 6.9
        by = math.sin(ang) * 6.9
        create_box(f"SacredBench_{bi}", (2.4, 0.62, 0.52), (bx, by, 0.26), col, mats["nordic_stone"], rotation=(0, 0, ang + math.pi / 2), bevel=0.03, parent=root)


def build_tier2_wind_district(col, mats):
    z2 = 7.2
    # Crisp Plaza Deck covering EXACTLY Y in [21.0..41.0], X in [-27.5..+27.5] (flush with both stairways!)
    create_box("Tier2_TerraceBase", (55.0, 20.0, 6.2), (0.0, 31.0, z2 - 3.10), col, mats["nordic_stone"], bevel=0.05)
    create_box("Tier2_CobbleDeck", (54.6, 19.6, 0.24), (0.0, 31.0, z2 - 0.10), col, mats["cobblestone"])

    # South Overlook Parapet Balustrades along Tier 2 edge (Y=21.3, leaving Stairway #1 clear!)
    create_box("Tier2_ParapetL", (23.4, 0.65, 1.05), (-15.6, 21.3, z2 + 0.52), col, mats["nordic_stone"], bevel=0.03)
    create_box("Tier2_ParapetR", (23.4, 0.65, 1.05), (15.6, 21.3, z2 + 0.52), col, mats["nordic_stone"], bevel=0.03)

    # Great Blossoming Sacred Tree at the center of Tier 2 (0, 31.0)
    build_sacred_tree((0.0, 31.0, z2), col, mats)

    # WALKABLE Companions Mead Hall ("Jorrvaskr") on the East Terrace at (19.0, 31.0)
    # Hollow Viking longship hall with hinged West Door (facing Sacred Tree Plaza), indoor hearth, weapon racks & mead tables!
    mx, my = 19.0, 31.0
    m_fz = z2 + 0.44
    mw, md, m_wh = 6.6, 11.4, 3.1
    m_wt = 0.28
    m_dw, m_dh = 1.45, 2.35
    create_box("MeadHall_Base", (7.4, 12.2, 0.46), (mx, my, z2 + 0.22), col, mats["nordic_stone"], bevel=0.04)
    create_box("MeadHall_InteriorFloor", (mw - 0.1, md - 0.1, 0.08), (mx, my, m_fz), col, mats["warm_plank"])
    # Flush entry step on West front (X = mx - mw/2 = 15.7)
    create_box("MeadHall_EntryStep", (1.1, 2.2, 0.24), (mx - mw * 0.5 - 0.45, my, z2 + 0.12), col, mats["nordic_stone"])
    # Hollow Perimeter Walls (East, North, South + Split West Wall with real doorway!)
    create_box("MeadHall_WallEast", (m_wt, md, m_wh), (mx + mw * 0.5 - m_wt * 0.5, my, m_fz + m_wh * 0.5), col, mats["dark_timber"])
    create_box("MeadHall_WallNorth", (mw, m_wt, m_wh), (mx, my + md * 0.5 - m_wt * 0.5, m_fz + m_wh * 0.5), col, mats["dark_timber"])
    create_box("MeadHall_WallSouth", (mw, m_wt, m_wh), (mx, my - md * 0.5 + m_wt * 0.5, m_fz + m_wh * 0.5), col, mats["dark_timber"])
    m_side = (md - m_dw) * 0.5
    m_wx = mx - mw * 0.5 + m_wt * 0.5
    create_box("MeadHall_WallWestS", (m_wt, m_side, m_wh), (m_wx, my - m_dw * 0.5 - m_side * 0.5, m_fz + m_wh * 0.5), col, mats["dark_timber"])
    create_box("MeadHall_WallWestN", (m_wt, m_side, m_wh), (m_wx, my + m_dw * 0.5 + m_side * 0.5, m_fz + m_wh * 0.5), col, mats["dark_timber"])
    create_box("MeadHall_WallWestHdr", (m_wt, m_dw + 0.1, m_wh - m_dh), (m_wx, my, m_fz + m_dh + (m_wh - m_dh) * 0.5), col, mats["dark_timber"])
    # Hinged Jorrvaskr Door (Door_MeadHall)
    mh_hinge = bpy.data.objects.new("Door_MeadHall", None)
    mh_hinge.location = Vector((m_wx, my - m_dw * 0.5 + 0.04, m_fz))
    link_obj(mh_hinge, col)
    create_box("Door_MeadHall_Leaf", (0.10, m_dw - 0.08, m_dh - 0.04), (0, (m_dw - 0.08) * 0.5, (m_dh - 0.04) * 0.5), col, mats["warm_plank"], bevel=0.01, parent=mh_hinge)
    create_box("Door_MeadHall_Band1", (0.13, m_dw - 0.16, 0.09), (0, (m_dw - 0.08) * 0.5, 0.65), col, mats["iron"], parent=mh_hinge)
    create_box("Door_MeadHall_Band2", (0.13, m_dw - 0.16, 0.09), (0, (m_dw - 0.08) * 0.5, 1.72), col, mats["iron"], parent=mh_hinge)
    # Jorrvaskr Interior: Central Longship Firepit, Mead Tables, Shields & Weapon Racks!
    create_box("MeadHall_HearthRim", (1.45, 2.8, 0.34), (mx + 0.3, my, m_fz + 0.17), col, mats["nordic_stone"], bevel=0.03)
    create_uv_sphere("MeadHall_HearthFire", 0.50, (mx + 0.3, my, m_fz + 0.24), col, mats["fire_glow"], scale=(0.8, 1.4, 0.22))
    create_cylinder("MeadHall_HearthLog", 0.11, 0.11, 1.75, (mx + 0.3, my, m_fz + 0.34), col, mats["bark"], rotation=(math.pi / 2, 0, 0.15))
    for ty_m in (my - 3.3, my + 3.3):
        create_box(f"MeadHall_Table_{ty_m:.1f}", (2.4, 1.15, 0.09), (mx + 0.4, ty_m, m_fz + 0.78), col, mats["warm_plank"])
        create_box(f"MeadHall_Bench_{ty_m:.1f}", (2.1, 0.44, 0.46), (mx + 0.4, ty_m + (-0.95 if ty_m > my else 0.95), m_fz + 0.23), col, mats["dark_timber"])
        create_cylinder(f"MeadHall_Horn_{ty_m:.1f}", 0.06, 0.08, 0.18, (mx + 0.1, ty_m, m_fz + 0.91), col, mats["cloth_gold"])
    for si, sy_s in enumerate([-3.4, -1.2, 1.2, 3.4]):
        create_cylinder(f"MeadHall_WallShield_{si}", 0.48, 0.48, 0.09, (mx + mw * 0.5 - 0.36, my + sy_s, m_fz + 1.85), col, mats["cloth_red" if si % 2 else "cloth_gold"], rotation=(0, math.pi / 2, 0))
    # Upturned Viking Longship Roof Hull!
    hull_mesh = bpy.data.meshes.new("MeadHall_VikingKeelRoof")
    hbm = bmesh.new()
    profile = [
        (-3.9, 0.0), (-3.7, 1.35), (-3.1, 2.65), (-2.0, 3.85), (-0.85, 4.75), (0.0, 5.35),
        (0.85, 4.75), (2.0, 3.85), (3.1, 2.65), (3.7, 1.35), (3.9, 0.0)
    ]
    v_f = [hbm.verts.new((mx + px, my - 6.3, m_fz + m_wh - 0.2 + pz)) for px, pz in profile]
    v_b = [hbm.verts.new((mx + px, my + 6.3, m_fz + m_wh - 0.2 + pz)) for px, pz in profile]
    for i in range(len(profile) - 1):
        hbm.faces.new((v_f[i], v_f[i + 1], v_b[i + 1], v_b[i]))
    hbm.faces.new(v_f)
    hbm.faces.new(list(reversed(v_b)))
    hbm.to_mesh(hull_mesh)
    hbm.free()
    hull_obj = bpy.data.objects.new("MeadHall_VikingKeelRoof", hull_mesh)
    link_obj(hull_obj, col)
    hull_obj.data.materials.append(mats["shingle"])
    create_box("MeadHall_KeelRidge", (0.38, 14.2, 0.55), (mx, my, m_fz + m_wh + 5.25), col, mats["dark_timber"])
    for wy in (-3.2, 3.2):
        create_box(f"MeadHall_Win_{wy}", (0.16, 1.2, 1.15), (mx - 3.38, my + wy, m_fz + 1.85), col, mats["warm_window"])

    # Companions Training Yard outside Mead Hall
    for di, (tdx, tdy) in enumerate([(mx - 6.2, my + 3.2), (mx - 6.2, my - 2.4)]):
        create_cylinder(f"TrainingDummy_Post_{di}", 0.10, 0.10, 1.85, (tdx, tdy, z2 + 0.92), col, mats["dark_timber"])
        create_cylinder(f"TrainingDummy_Torso_{di}", 0.22, 0.25, 0.78, (tdx, tdy, z2 + 1.25), col, mats["thatch"])
        create_box(f"TrainingDummy_Arms_{di}", (1.25, 0.14, 0.14), (tdx, tdy, z2 + 1.48), col, mats["dark_timber"])
        create_uv_sphere(f"TrainingDummy_Head_{di}", 0.16, (tdx, tdy, z2 + 1.82), col, mats["thatch"])

    # WEST WIND DISTRICT (2 Cleanly Separated Walkable Buildings — 3.7m Garden Alley Between Them!)
    # 1. Soren's Scholar Sanctuary at (-19.2, 26.6), yaw=+90° -> Y in [23.6, 29.6]
    build_nordic_cottage("Temple_Sanctuary_Soren", (-19.2, 26.6, z2), math.radians(90), col, mats, scale=1.06, thatch=False, stories=2,
                         interior_type="scholar", door_name="Door_Soren", bed_name="Bed_Soren")
    # 2. NEW WALKABLE TEMPLE OF THE BLOSSOMING GROVE at (-19.2, 36.2), yaw=+90° -> Y in [33.3, 39.1]
    build_nordic_cottage("Temple_BlossomingGrove", (-19.2, 36.2, z2), math.radians(90), col, mats, scale=1.0, thatch=False, stories=2,
                         interior_type="temple", door_name="Door_Temple")

    # Braziers flanking Sacred Plaza & Stairway #2
    build_brazier("Brazier_PlazaL", (-4.8, 22.8, z2), col, mats, add_light=True, energy=280.0)
    build_brazier("Brazier_PlazaR", (4.8, 22.8, z2), col, mats, add_light=True, energy=280.0)
    build_brazier("Brazier_KeepStairL", (-4.2, 40.0, z2), col, mats, add_light=True, energy=300.0)
    build_brazier("Brazier_KeepStairR", (4.2, 40.0, z2), col, mats, add_light=True, energy=300.0)

    # --- SEAMLESS TRANSITION #2: TIER 2 (Y=41.0, Z=7.2) -> TIER 3 (Y=48.0, Z=11.8) ---
    build_staircase("Stairway_Tier2_to_Keep", 0.0, 41.0, 48.0, 7.2, 11.8, 6.8, 18, col, mats, add_walls=True)
    for side, sx in [("L", -14.8), ("R", 14.8)]:
        create_box(f"Tier23_StepRetainerLow_{side}", (21.6, 3.8, 5.2), (sx, 42.8, 6.90), col, mats["nordic_stone"], bevel=0.04)
        create_box(f"Tier23_StepRetainerHigh_{side}", (21.6, 3.8, 6.8), (sx, 46.3, 8.40), col, mats["nordic_stone"], bevel=0.04)


# ---------------------------------------------------------------------------
# 5. Tier 3: Cloud District — Monumental Hilltop Jarl's Keep (Z = 11.8, Y in [48..69])
# ---------------------------------------------------------------------------
def build_tier3_keep(col, mats):
    z3 = 11.8
    # Summit Plateau covering EXACTLY Y in [48.0..69.0], X in [-23.0..+23.0] — flush with Stairway #2!
    create_box("Tier3_SummitBase", (46.0, 21.0, 7.2), (0.0, 58.5, z3 - 3.60), col, mats["nordic_stone"], bevel=0.06)
    create_box("Tier3_StoneDeck", (45.6, 20.6, 0.24), (0.0, 58.5, z3 - 0.10), col, mats["cobblestone"])

    # Overlook Balustrade Walls flush along Y=48.3 (leaving Stairway #2 opening X in [-3.8..+3.8] wide open!)
    create_box("KeepOverlook_WallL", (18.8, 0.65, 1.15), (-13.4, 48.3, z3 + 0.58), col, mats["nordic_stone"], bevel=0.03)
    create_box("KeepOverlook_WallR", (18.8, 0.65, 1.15), (13.4, 48.3, z3 + 0.58), col, mats["nordic_stone"], bevel=0.03)

    # MONUMENTAL WALKABLE NORDIC GREAT HALL ("Dragonsreach") centered at (0.0, 60.5)
    # Hollow interior: X in [-7.6..+7.6], Y in [54.0..67.0], floor at Z = 12.30, grand open entrance at Y = 54.0!
    ky = 60.5
    fz = z3 + 0.50  # 12.30m polished great-hall floor
    hw, hd = 8.0, 6.7  # exterior half-width / half-depth (16.0m x 13.4m)
    wt = 0.45          # thick stone/timber hall walls
    wall_h = 6.2
    door_w = 3.2
    door_h = 3.6

    # Solid Hall Foundation Slab + Warm Plank Great Hall Floor + Royal Crimson Runner!
    create_box("Keep_FloorPlinth", (hw * 2 + 0.6, hd * 2 + 0.6, 0.52), (0.0, ky, z3 + 0.24), col, mats["nordic_stone"])
    create_box("Keep_InteriorFloor", (hw * 2 - 0.2, hd * 2 - 0.2, 0.08), (0.0, ky, fz), col, mats["warm_plank"])
    create_box("Keep_RoyalCarpet", (2.4, 9.6, 0.03), (0.0, ky - 0.8, fz + 0.05), col, mats["cloth_red"])
    create_box("Keep_RoyalCarpetTrimL", (0.14, 9.6, 0.035), (-1.12, ky - 0.8, fz + 0.052), col, mats["cloth_gold"])
    create_box("Keep_RoyalCarpetTrimR", (0.14, 9.6, 0.035), (1.12, ky - 0.8, fz + 0.052), col, mats["cloth_gold"])

    # Hollow Stone Lower Walls + Dark Timber Upper Walls (Front Y = ky - hd = 53.8 has wide open grand archway!)
    # Back Wall (Y = ky + hd)
    create_box("Keep_WallBack", (hw * 2, wt, wall_h), (0.0, ky + hd - wt * 0.5, fz + wall_h * 0.5), col, mats["nordic_stone"])
    # Left & Right Side Walls
    create_box("Keep_WallLeft", (wt, hd * 2, wall_h), (-hw + wt * 0.5, ky, fz + wall_h * 0.5), col, mats["nordic_stone"])
    create_box("Keep_WallRight", (wt, hd * 2, wall_h), (hw - wt * 0.5, ky, fz + wall_h * 0.5), col, mats["nordic_stone"])
    # Front Wall split around wide 3.2m x 3.6m Grand Entrance Archway!
    front_y = ky - hd + wt * 0.5
    side_span = (hw * 2 - door_w) * 0.5
    create_box("Keep_WallFrontL", (side_span, wt, wall_h), (-door_w * 0.5 - side_span * 0.5, front_y, fz + wall_h * 0.5), col, mats["nordic_stone"])
    create_box("Keep_WallFrontR", (side_span, wt, wall_h), (door_w * 0.5 + side_span * 0.5, front_y, fz + wall_h * 0.5), col, mats["nordic_stone"])
    hdr_h = wall_h - door_h
    create_box("Keep_WallFrontHdr", (door_w + 0.2, wt, hdr_h), (0.0, front_y, fz + door_h + hdr_h * 0.5), col, mats["nordic_stone"])
    # Heavy Carved Timber Entrance Frame
    create_box("Keep_DoorFrameL", (0.26, 0.56, door_h + 0.12), (-door_w * 0.5 - 0.10, front_y, fz + door_h * 0.5), col, mats["dark_timber"])
    create_box("Keep_DoorFrameR", (0.26, 0.56, door_h + 0.12), (door_w * 0.5 + 0.10, front_y, fz + door_h * 0.5), col, mats["dark_timber"])
    create_box("Keep_DoorFrameT", (door_w + 0.52, 0.60, 0.26), (0.0, front_y, fz + door_h + 0.12), col, mats["dark_timber"])

    # TWIN HINGED GRAND KEEP DOORS (Door_KeepL & Door_KeepR — swing open smoothly!)
    leaf_w = door_w * 0.5 - 0.04
    hinge_l = bpy.data.objects.new("Door_KeepL", None)
    hinge_l.location = Vector((-door_w * 0.5 + 0.02, front_y, fz))
    link_obj(hinge_l, col)
    create_box("Door_KeepL_Leaf", (leaf_w, 0.14, door_h - 0.04), (leaf_w * 0.5, 0, (door_h - 0.04) * 0.5), col, mats["warm_plank"], bevel=0.02, parent=hinge_l)
    create_box("Door_KeepL_Band1", (leaf_w - 0.08, 0.17, 0.12), (leaf_w * 0.5, 0, 0.9), col, mats["iron"], parent=hinge_l)
    create_box("Door_KeepL_Band2", (leaf_w - 0.08, 0.17, 0.12), (leaf_w * 0.5, 0, 2.5), col, mats["iron"], parent=hinge_l)

    hinge_r = bpy.data.objects.new("Door_KeepR", None)
    hinge_r.location = Vector((door_w * 0.5 - 0.02, front_y, fz))
    link_obj(hinge_r, col)
    create_box("Door_KeepR_Leaf", (leaf_w, 0.14, door_h - 0.04), (-leaf_w * 0.5, 0, (door_h - 0.04) * 0.5), col, mats["warm_plank"], bevel=0.02, parent=hinge_r)
    create_box("Door_KeepR_Band1", (leaf_w - 0.08, 0.17, 0.12), (-leaf_w * 0.5, 0, 0.9), col, mats["iron"], parent=hinge_r)
    create_box("Door_KeepR_Band2", (leaf_w - 0.08, 0.17, 0.12), (-leaf_w * 0.5, 0, 2.5), col, mats["iron"], parent=hinge_r)

    # Upper Timber Clerestory + Vaulted Nordic Great Roof
    create_box("Keep_UpperTimberTrim", (hw * 2 + 0.3, hd * 2 + 0.3, 0.45), (0.0, ky, fz + wall_h), col, mats["dark_timber"])
    create_pitched_roof("Keep_MainRoof", hw * 2 - 0.4, hd * 2, 7.2, 0.95, (0.0, ky, fz + wall_h + 0.1), col, mats["shingle"])
    create_box("Keep_MainRidge", (0.45, hd * 2 + 3.2, 0.55), (0.0, ky, fz + wall_h + 7.25), col, mats["dark_timber"])
    # Interior Nordic Timber Ceiling Beams & Columns
    for bx in (-4.4, 4.4):
        for by in (ky - 3.6, ky, ky + 3.6):
            create_cylinder(f"Keep_HallPillar_{bx}_{by}", 0.28, 0.24, wall_h, (bx, by, fz + wall_h * 0.5), col, mats["dark_timber"], segments=10)

    # Front Entrance Porch Steps (flush from Z=11.80 courtyard up to Z=12.30 porch & doorway!)
    build_staircase("Keep_PorchSteps", 0.0, ky - 9.8, ky - 8.2, z3, fz, 5.2, 3, col, mats, add_walls=False)
    create_box("Keep_PorchBase", (7.8, 3.6, 0.52), (0.0, ky - 7.8, z3 + 0.24), col, mats["nordic_stone"], bevel=0.04)
    for px in (-3.3, -1.8, 1.8, 3.3):
        create_cylinder(f"Keep_PorchCol_{px}", 0.32, 0.26, 5.4, (px, ky - 9.2, fz + 2.7), col, mats["dark_timber"], segments=12)
    create_pitched_roof("Keep_PorchRoof", 8.2, 4.8, 4.2, 0.75, (0.0, ky - 7.8, fz + 5.2), col, mats["shingle"])
    create_box("Keep_PorchRidge", (0.35, 6.8, 0.40), (0.0, ky - 7.8, fz + 9.4), col, mats["dark_timber"])
    create_cylinder("Keep_RoseWindow", 1.45, 1.45, 0.22, (0.0, front_y - 0.12, fz + wall_h + 2.4), col, mats["warm_window"], rotation=(math.pi / 2, 0, 0), segments=20)

    # ------------------------------------------------------------------
    # FURNISHED DRAGONSREACH THRONE HALL INTERIOR!
    # ------------------------------------------------------------------
    # 1. Central Long Nordic Firepit down the heart of the hall (Y = 58.6) with Charred Logs & Recessed Ember Bed + Chandeliers!
    create_box("Keep_HearthRim", (2.1, 3.4, 0.36), (0.0, ky - 1.9, fz + 0.18), col, mats["nordic_stone"], bevel=0.03)
    create_uv_sphere("Keep_HearthFire", 0.62, (0.0, ky - 1.9, fz + 0.24), col, mats["fire_glow"], scale=(0.85, 1.6, 0.20))
    create_cylinder("Keep_HearthLogA", 0.12, 0.12, 2.1, (0.0, ky - 1.9, fz + 0.34), col, mats["bark"], rotation=(math.pi / 2, 0, 0.18))
    create_cylinder("Keep_HearthLogB", 0.11, 0.11, 1.9, (0.14, ky - 1.85, fz + 0.38), col, mats["bark"], rotation=(math.pi / 2, 0, -0.25))
    for ci, cy_ch in enumerate([ky - 2.4, ky + 1.4]):
        create_cylinder(f"Keep_ChandelierChain_{ci}", 0.04, 0.04, 2.4, (0.0, cy_ch, fz + 6.4), col, mats["iron"])
        create_cylinder(f"Keep_ChandelierRing_{ci}", 1.15, 1.15, 0.10, (0.0, cy_ch, fz + 5.15), col, mats["iron"], segments=16)
        for ca_i in range(6):
            ca = ca_i * math.pi / 3.0
            create_uv_sphere(f"Keep_ChandelierFlame_{ci}_{ca_i}", 0.09, (math.cos(ca) * 1.08, cy_ch + math.sin(ca) * 1.08, fz + 5.32), col, mats["fire_glow"])

    # 2. Raised Stone Throne Dais & Jarl Balgruuf's High Carved Throne (Y = 64.5..65.5) + Sculpted Wolf Pelt Rug!
    create_box("Keep_ThroneDais", (5.4, 3.2, 0.42), (0.0, ky + 4.4, fz + 0.21), col, mats["nordic_stone"], bevel=0.03)
    create_uv_sphere("Keep_ThronePeltBody", 1.18, (0.0, ky + 3.85, fz + 0.43), col, mats["bark"], scale=(1.15, 1.05, 0.035), u_seg=16, v_seg=8)
    for paw_x, paw_y in [(-1.05, 3.15), (1.05, 3.15), (-0.95, 4.55), (0.95, 4.55)]:
        create_uv_sphere(f"Keep_ThronePeltPaw_{paw_x}_{paw_y}", 0.36, (paw_x, ky + paw_y, fz + 0.43), col, mats["bark"], scale=(1.1, 1.25, 0.03), u_seg=10, v_seg=6)
    create_box("Keep_ThroneStep", (3.6, 0.75, 0.20), (0.0, ky + 2.6, fz + 0.10), col, mats["nordic_stone"])
    # High Carved Nordic Throne facing South (-Y) down the hall!
    th_y = ky + 4.8
    th_z = fz + 0.42
    create_box("Keep_ThroneSeat", (1.35, 1.05, 0.56), (0.0, th_y, th_z + 0.28), col, mats["dark_timber"], bevel=0.02)
    create_box("Keep_ThroneCushion", (1.12, 0.88, 0.12), (0.0, th_y - 0.04, th_z + 0.60), col, mats["cloth_red"])
    create_box("Keep_ThroneBack", (1.35, 0.24, 2.35), (0.0, th_y + 0.46, th_z + 1.35), col, mats["dark_timber"], bevel=0.02)
    create_box("Keep_ThroneCrest", (1.10, 0.28, 0.45), (0.0, th_y + 0.46, th_z + 2.55), col, mats["cloth_gold"], bevel=0.02)
    for ax in (-0.62, 0.62):
        create_box(f"Keep_ThroneArm_{ax}", (0.18, 1.05, 0.36), (ax, th_y, th_z + 0.72), col, mats["dark_timber"])
    # Royal Banners behind the Throne + Flanking Indoor Braziers!
    for s, bx in [("L", -2.2), ("R", 2.2)]:
        create_box(f"Keep_ThroneBanner_{s}", (1.15, 0.08, 3.8), (bx, ky + 6.2, fz + 3.2), col, mats["cloth_gold"])
        build_brazier(f"Brazier_Throne_{s}", (bx * 1.15, ky + 3.2, fz), col, mats, add_light=True, energy=240.0)

    # 3. Flanking Great Feast Banquet Tables & Benches (X = ±5.0, Y = 58.6)
    for s, tx in [("L", -5.2), ("R", 5.2)]:
        create_box(f"Keep_BanquetTable_{s}", (1.45, 4.4, 0.10), (tx, ky - 1.9, fz + 0.82), col, mats["warm_plank"])
        for ly in (-1.8, 0.0, 1.8):
            create_box(f"Keep_BTLeg_{s}_{ly}", (1.15, 0.14, 0.78), (tx, ky - 1.9 + ly, fz + 0.39), col, mats["dark_timber"])
        bench_x = tx + (1.05 if tx < 0 else -1.05)
        create_box(f"Keep_BanquetBench_{s}", (0.48, 4.1, 0.46), (bench_x, ky - 1.9, fz + 0.23), col, mats["dark_timber"])
        for gi in range(3):
            create_cylinder(f"Keep_Goblet_{s}_{gi}", 0.06, 0.08, 0.18, (tx, ky - 3.1 + gi * 1.2, fz + 0.96), col, mats["cloth_gold"])

    # 4. Jarl's War & Hold Strategy Map Table (Northwest Hall: X = -5.0, Y = 63.8)
    create_box("Keep_WarTable", (2.2, 1.45, 0.86), (-5.0, ky + 3.3, fz + 0.43), col, mats["dark_timber"], bevel=0.02)
    create_box("Keep_WarMap", (1.95, 1.22, 0.04), (-5.0, ky + 3.3, fz + 0.88), col, mats["cloth_cream"])
    for mi, (mx_o, my_o, mc) in enumerate([(-0.4, 0.2, "cloth_red"), (0.3, -0.1, "cloth_gold"), (0.0, 0.35, "cloth_green")]):
        create_cylinder(f"Keep_MapFlag_{mi}", 0.04, 0.02, 0.24, (-5.0 + mx_o, ky + 3.3 + my_o, fz + 1.02), col, mats[mc])

    # 5. Jarl Balgruuf's Royal Bed & Royal Oak Chest (Northeast Alcove: X = +5.6, Y = 64.2)
    bed_b = bpy.data.objects.new("Bed_Balgruuf", None)
    bed_b.location = Vector((5.6, ky + 4.0, fz))
    link_obj(bed_b, col)
    create_box("Bed_Balgruuf_Frame", (1.5, 2.3, 0.42), (0, 0, 0.21), col, mats["dark_timber"], parent=bed_b)
    create_box("Bed_Balgruuf_Mattress", (1.38, 2.15, 0.22), (0, 0, 0.48), col, mats["cloth_cream"], parent=bed_b)
    create_box("Bed_Balgruuf_Blanket", (1.42, 1.55, 0.14), (0, -0.25, 0.62), col, mats["cloth_gold"], parent=bed_b)
    create_uv_sphere("Bed_Balgruuf_Pillow", 0.26, (0, 0.78, 0.66), col, mats["cloth_cream"], scale=(1.7, 0.9, 0.42), parent=bed_b)
    create_box("Keep_RoyalChest", (1.25, 0.65, 0.62), (5.6, ky + 2.0, fz + 0.31), col, mats["dark_timber"], bevel=0.02)

    # Flanking Exterior Stone Wing Towers of the Keep
    for side, sx in [("L", -10.4), ("R", 10.4)]:
        create_box(f"Keep_WingTower_{side}", (5.2, 6.6, 12.0), (sx, ky + 0.8, z3 + 6.0), col, mats["nordic_stone"], bevel=0.06)
        create_pitched_roof(f"Keep_WingRoof_{side}", 5.4, 7.0, 4.2, 0.5, (sx, ky + 0.8, z3 + 11.8), col, mats["shingle"])
        create_box(f"Keep_WingWin_{side}", (1.3, 0.16, 2.4), (sx, ky - 2.55, z3 + 7.2), col, mats["warm_window"])
        create_box(f"Keep_Banner_{side}", (1.4, 0.08, 4.5), (sx, ky - 2.65, z3 + 3.8), col, mats["cloth_gold"])

    build_brazier("Brazier_KeepTopL", (-4.6, 49.4, z3), col, mats, add_light=True, energy=360.0)
    build_brazier("Brazier_KeepTopR", (4.6, 49.4, z3), col, mats, add_light=True, energy=360.0)


# ---------------------------------------------------------------------------
# 6. World Sky, Sun & Preview Cameras
# ---------------------------------------------------------------------------
def build_world_and_lighting(col, mats):
    scene = bpy.context.scene
    world = bpy.data.worlds.new("SkyrimNordic_World")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.24
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = 'MULTIPLE_SCATTERING'
    sky.sun_disc = False
    sky.sun_elevation = math.radians(16.0)
    sky.sun_rotation = math.radians(238.0)
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    sun = bpy.data.lights.new("Sun_NordicGolden", type='SUN')
    sun.energy = 3.8
    sun.color = (1.0, 0.80, 0.52)
    sun.angle = math.radians(1.4)
    sun_obj = bpy.data.objects.new("Sun_NordicGolden", sun)
    sun_obj.rotation_euler = Euler((math.radians(74), math.radians(-12), math.radians(238)), 'XYZ')
    link_obj(sun_obj, col)


def add_camera(name, location, target, lens, col):
    cdata = bpy.data.cameras.new(name)
    cdata.lens = lens
    cdata.clip_start = 0.1
    cdata.clip_end = 500.0
    cobj = bpy.data.objects.new(name, cdata)
    cobj.location = Vector(location)
    direction = Vector(target) - cobj.location
    cobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(cobj, col)
    return cobj


def build_cameras(col):
    cam_hero = add_camera("Cam_01_Hero_Whiterun_Vista", (-12.0, -64.0, 14.5), (0.0, 28.0, 13.5), 30.0, col)
    cam_market = add_camera("Cam_02_Market_And_Forge", (-4.5, -10.5, 6.2), (4.0, 16.0, 6.5), 26.0, col)
    cam_tree = add_camera("Cam_03_SacredTree_Plaza", (-10.5, 22.0, 10.5), (2.5, 44.0, 13.5), 26.0, col)
    cam_keep = add_camera("Cam_04_Keep_Balcony_Overlook", (6.5, 50.0, 15.6), (-2.0, -10.0, 3.0), 26.0, col)
    cam_aerial = add_camera("Cam_05_Aerial_City_Overview", (68.0, -52.0, 52.0), (0.0, 26.0, 8.0), 32.0, col)
    bpy.context.scene.camera = cam_hero
    return [cam_hero, cam_market, cam_tree, cam_keep, cam_aerial]


def configure_render():
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 32
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = 'PNG'


def main():
    clear_scene()
    col_land = make_collection("01_Tundra_Landscape_And_Mountains")
    col_walls = make_collection("02_City_Walls_And_Gate")
    col_t1 = make_collection("03_Tier1_Plains_Market_Forge_Tavern_Bakery")
    col_t2 = make_collection("04_Tier2_Wind_SacredTree_MeadHall_Temple")
    col_t3 = make_collection("05_Tier3_Cloud_JarlsKeep")
    col_cam = make_collection("06_Lighting_And_Cameras")

    mats = build_materials()
    build_landscape(col_land, mats)
    build_city_walls_and_gate(col_walls, mats)
    build_tier1_plains_district(col_t1, mats)
    build_tier2_wind_district(col_t2, mats)
    build_tier3_keep(col_t3, mats)
    build_world_and_lighting(col_cam, mats)
    build_cameras(col_cam)
    configure_render()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"SAVED EXPANDED BLEND: {BLEND_OUT}")


if __name__ == "__main__":
    main()
