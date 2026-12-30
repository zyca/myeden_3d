"""
Whiterun-Inspired 3-Tier Nordic Citadel & Tundra Valley — Blender 5.3 Generator (Phase 1)
Builds a rich, explorable medieval Nordic hill-town surrounded by golden tundra plains,
a winding mountain stream, outer farmstead/windmill, watchtower, pine forests, and snow-capped peaks:
  - Tier 1 (Z=3.0m): Fortified City Gate, Cobblestone Market Square, 3 Cloth Stalls, Stone Well,
                     Noticeboard, Glowing Blacksmith Forge, Tavern & Firepit, 4 Nordic Cottages
  - Tier 2 (Z=7.2m): Great Blossoming Sacred Tree Plaza, Reflecting Basin, Curved Stone Seating,
                     Upturned-Ship Mead Hall, Scholar's Sanctuary
  - Tier 3 (Z=11.8m): Grand Stone Bridge & Braziers, Monumental Hilltop Jarl's Keep, Panoramic Overlook
  - Cleanly organized Collections + 5 Cinematic Cameras for direct inspection in Blender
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
# Exact Terrain & Citadel Elevation Function (Guarantees Zero Floating Objects!)
# ---------------------------------------------------------------------------
def smoothstep(edge0, edge1, x):
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def stream_center_y(x):
    return -35.0 + 3.2 * math.sin(x * 0.065)


def get_terrain_z(x, y):
    """Deterministic heightfield for the tundra valley, hill terraces, stream, and distant alpine peaks."""
    # Base gentle rolling tundra plains
    tundra = (
        0.55 * math.sin(x * 0.045) * math.cos(y * 0.04)
        + 0.35 * math.cos((x + y) * 0.08)
        + 0.18 * math.sin(x * 0.13 - y * 0.09)
    )

    # Carve gentle mountain stream across the southern valley (Y ~ -35)
    sy = stream_center_y(x)
    dist_stream = abs(y - sy)
    stream_dip = -1.65 * (1.0 - smoothstep(1.8, 6.2, dist_stream))
    z = tundra + stream_dip

    # Flatten approach road slightly south of the gate (X ~ 0, Y in [-62, -12])
    road_x = 2.8 * math.sin((y + 12.0) * 0.06) if y < -12.0 else 0.0
    road_w = 1.0 - smoothstep(2.5, 6.0, abs(x - road_x))
    if y < -12.0 and y > -68.0 and dist_stream > 3.5:
        z = z * (1.0 - 0.55 * road_w) + 0.15 * road_w

    # Rise gently up the citadel hill!
    # Citadel footprint sits roughly within an ellipse centered at (0, 21), rx=26, ry=35
    dx_hill = x / 25.0
    dy_hill = (y - 21.0) / 36.0
    r_hill = math.sqrt(dx_hill * dx_hill + dy_hill * dy_hill)

    if r_hill < 1.55:
        # Smooth ramp from tundra up to the 3 terraced city elevations:
        # Tier 1: Y in [-12..11] -> Z = 3.0
        # Tier 2: Y in [16..31]  -> Z = 7.2
        # Tier 3: Y in [37..55]  -> Z = 11.8
        t12 = smoothstep(10.5, 16.5, y)
        t23 = smoothstep(31.0, 37.5, y)
        city_z = 3.0 + 4.2 * t12 + 4.6 * t23

        # Blend smoothly from city_z inside walls -> tundra outside walls
        hill_blend = 1.0 - smoothstep(0.86, 1.48, r_hill)
        # Keep southern approach ramp right in front of the gate (Y in [-26..-11], |X| < 7) smooth!
        if y < -10.0 and abs(x) < 9.0:
            ramp_t = smoothstep(-28.0, -11.5, y)
            gate_blend = (1.0 - smoothstep(3.5, 9.0, abs(x))) * ramp_t
            hill_blend = max(hill_blend, gate_blend)
            city_z = 0.25 + 2.75 * ramp_t
        z = z * (1.0 - hill_blend) + city_z * hill_blend

    # Dramatic Distant Alpine Mountain Ring (North, Northeast, Northwest & Far West/East!)
    # Keeps southern foreground open while framing the citadel with iconic snowy peaks!
    mtn = 0.0
    peaks = [
        # (px, py, radius, height, sharpness)
        (-68.0, 108.0, 52.0, 54.0, 1.65),
        (-16.0, 128.0, 56.0, 74.0, 1.80),   # Towering central-north peak (Throat of the World vibe!)
        (42.0, 114.0, 52.0, 62.0, 1.70),
        (92.0, 78.0, 48.0, 48.0, 1.60),
        (-95.0, 58.0, 46.0, 42.0, 1.55),
        (104.0, 12.0, 44.0, 32.0, 1.50),
        (-102.0, -4.0, 42.0, 26.0, 1.50),
        (14.0, 96.0, 34.0, 36.0, 1.60),
        (-42.0, 88.0, 32.0, 32.0, 1.60),
    ]
    for px, py, rad, h, sh in peaks:
        d = math.hypot(x - px, y - py)
        if d < rad:
            # Multi-octave craggy Skyrim alpine ridge modulation!
            ang = math.atan2(y - py, x - px)
            ridge = (
                1.0
                + 0.18 * math.sin(ang * 4.0 + px * 0.1)
                + 0.11 * math.cos(ang * 7.0 + py * 0.1)
                + 0.06 * math.sin(x * 0.18 + y * 0.14)
                + 0.04 * math.cos(x * 0.31 - y * 0.27)
            )
            falloff = max(0.0, 1.0 - (d / rad)) ** sh
            mtn = max(mtn, h * falloff * ridge)

    return z + mtn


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
    """Classic steep Nordic pitched roof with eaves."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    hw = width * 0.5 + eave_overhang
    hl = length * 0.5 + eave_overhang
    v0 = bm.verts.new((-hw, -hl, 0.0))
    v1 = bm.verts.new((hw, -hl, 0.0))
    v2 = bm.verts.new((hw, hl, 0.0))
    v3 = bm.verts.new((-hw, hl, 0.0))
    vr0 = bm.verts.new((0.0, -hl - 0.25, ridge_h))  # Slight Nordic prow overhang!
    vr1 = bm.verts.new((0.0, hl + 0.25, ridge_h))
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

    # 1. Elevation-Driven Skyrim Tundra + Mountain Rock + Snow-Cap Terrain Shader!
    mat, nt, bsdf, _ = new_mat("Mat_WhiterunTerrain")
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    sep_pos = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geom.outputs["Position"], sep_pos.inputs["Vector"])

    # Noise for organic golden tundra patches & snow line variation
    noise_big = nt.nodes.new("ShaderNodeTexNoise")
    noise_big.inputs["Scale"].default_value = 0.06
    noise_big.inputs["Detail"].default_value = 8.0
    noise_big.inputs["Roughness"].default_value = 0.65
    nt.links.new(geom.outputs["Position"], noise_big.inputs["Vector"])

    noise_detail = nt.nodes.new("ShaderNodeTexNoise")
    noise_detail.inputs["Scale"].default_value = 0.45
    noise_detail.inputs["Detail"].default_value = 10.0
    nt.links.new(geom.outputs["Position"], noise_detail.inputs["Vector"])

    # Perturb height Z slightly with noise so snowline & rocky slopes look totally natural!
    n_scale = nt.nodes.new("ShaderNodeMath")
    n_scale.operation = 'MULTIPLY'
    n_scale.inputs[1].default_value = 6.5
    nt.links.new(noise_big.outputs["Fac"], n_scale.inputs[0])

    z_noisy = nt.nodes.new("ShaderNodeMath")
    z_noisy.operation = 'ADD'
    nt.links.new(sep_pos.outputs["Z"], z_noisy.inputs[0])
    nt.links.new(n_scale.outputs["Value"], z_noisy.inputs[1])

    # Map Z from -1..58 into 0..1 so mountain slopes show dramatic dark slate rock before snowcaps!
    z_map = nt.nodes.new("ShaderNodeMapRange")
    z_map.inputs["From Min"].default_value = -1.0
    z_map.inputs["From Max"].default_value = 56.0
    nt.links.new(z_noisy.outputs["Value"], z_map.inputs["Value"])

    # Multi-stop Whiterun Biome Color Ramp:
    # Low riverbank moss -> Rich golden-amber Whiterun tundra -> Dark rocky foothills -> Slate granite cliffs -> Snow peaks!
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.elements[0].position = 0.0
    cr.elements[0].color = (0.07, 0.11, 0.04, 1.0)    # Damp streambank moss
    cr.elements[1].position = 0.06
    cr.elements[1].color = (0.28, 0.21, 0.065, 1.0)   # Rich Whiterun golden-ochre tundra!
    e2 = cr.elements.new(0.18)
    e2.color = (0.17, 0.16, 0.075, 1.0)               # Highland scrub grass
    e3 = cr.elements.new(0.32)
    e3.color = (0.09, 0.10, 0.12, 1.0)                # Dark dramatic Nordic mountain granite!
    e4 = cr.elements.new(0.56)
    e4.color = (0.18, 0.20, 0.23, 1.0)                # Upper rocky crags
    e5 = cr.elements.new(0.72)
    e5.color = (0.76, 0.81, 0.88, 1.0)                # Crisp alpine snowcaps!
    nt.links.new(z_map.outputs["Result"], ramp.inputs["Fac"])

    # Mix fine ground detail variation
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

    # 2. Nordic Weathered Stonework (richer weathered dark gray-warm masonry!)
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

    moss = nt.nodes.new("ShaderNodeTexNoise")
    moss.inputs["Scale"].default_value = 0.4
    moss.inputs["Detail"].default_value = 6.0
    nt.links.new(tc.outputs["Object"], moss.inputs["Vector"])
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs["Factor"].default_value = 0.35
    nt.links.new(brick.outputs["Color"], mix.inputs["A"])
    nt.links.new(moss.outputs["Color"], mix.inputs["B"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.55
    nt.links.new(brick.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["nordic_stone"] = mat

    # 3. Cobblestone City Streets & Terraces (rich worn charcoal-brown cobbles)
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
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3.5
    noise.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.14, 0.095, 0.05, 1.0)
    ramp.color_ramp.elements[1].color = (0.24, 0.17, 0.09, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.90
    mats["dirt_road"] = mat

    # 5. Dark Carved Nordic Timber (deep rich oak/pine stain)
    mat, nt, bsdf, _ = new_mat("Mat_DarkTimber")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 6.0
    noise.inputs["Distortion"].default_value = 1.6
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.055, 0.032, 0.018, 1.0)
    ramp.color_ramp.elements[1].color = (0.125, 0.075, 0.040, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.78
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["dark_timber"] = mat

    # 6. Warm Timber Planks & Thatched / Shingled Roofs
    mat, nt, bsdf, _ = new_mat("Mat_WarmPlank")
    bsdf.inputs["Base Color"].default_value = (0.22, 0.13, 0.06, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.74
    mats["warm_plank"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_ThatchRoof")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 14.0
    noise.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.20, 0.14, 0.065, 1.0)
    ramp.color_ramp.elements[1].color = (0.34, 0.25, 0.11, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    mats["thatch"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_ShingleRoof")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wuv = make_wall_uv_vec(nt, tc)
    shb = nt.nodes.new("ShaderNodeTexBrick")
    shb.inputs["Scale"].default_value = 2.6
    shb.inputs["Brick Width"].default_value = 0.45
    shb.inputs["Row Height"].default_value = 0.22
    shb.inputs["Color1"].default_value = (0.065, 0.062, 0.060, 1.0)
    shb.inputs["Color2"].default_value = (0.095, 0.088, 0.082, 1.0)
    shb.inputs["Mortar"].default_value = (0.03, 0.03, 0.03, 1.0)
    nt.links.new(wuv, shb.inputs["Vector"])
    nt.links.new(shb.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.72
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    nt.links.new(shb.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["shingle"] = mat

    # Cottage Wattle-and-Daub Cream Plaster
    mat, nt, bsdf, _ = new_mat("Mat_Plaster")
    bsdf.inputs["Base Color"].default_value = (0.46, 0.40, 0.31, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["plaster"] = mat

    # 7. Market Stall Fabrics & Whiterun Horse-Banner Gold/Green/Crimson!
    for key, col_v in [
        ("cloth_red", (0.42, 0.07, 0.06, 1.0)),
        ("cloth_gold", (0.58, 0.38, 0.07, 1.0)),
        ("cloth_green", (0.09, 0.24, 0.11, 1.0)),
        ("cloth_cream", (0.58, 0.53, 0.43, 1.0)),
    ]:
        mat, nt, bsdf, _ = new_mat(f"Mat_{key}")
        bsdf.inputs["Base Color"].default_value = col_v
        bsdf.inputs["Roughness"].default_value = 0.84
        bsdf.inputs["Sheen Weight"].default_value = 0.3
        mats[key] = mat

    # 8. Forge Iron / Anvil / Braziers
    mat, nt, bsdf, _ = new_mat("Mat_Iron")
    bsdf.inputs["Base Color"].default_value = (0.08, 0.085, 0.095, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.88
    bsdf.inputs["Roughness"].default_value = 0.42
    mats["iron"] = mat

    # 9. Glowing Fire / Forge Embers / Warm Cottage Windows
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

    # 10. Reflective Mountain Stream & Sacred Tree Pool Water
    mat, nt, bsdf, _ = new_mat("Mat_MountainWater")
    bsdf.inputs["Base Color"].default_value = (0.07, 0.17, 0.22, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.05
    bsdf.inputs["Specular IOR Level"].default_value = 0.8
    bsdf.inputs["Coat Weight"].default_value = 0.8
    mats["water"] = mat

    # 11. Flora: Rich Deep Nordic Spruce Green, Dark Gnarled Bark, & Sacred Pink-Ivory Blossoms!
    mat, nt, bsdf, _ = new_mat("Mat_PineFoliage")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.11, 0.045, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Subsurface Weight"].default_value = 0.12
    mats["pine"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Bark")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 9.0
    noise.inputs["Detail"].default_value = 10.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.05, 0.032, 0.02, 1.0)
    ramp.color_ramp.elements[1].color = (0.12, 0.08, 0.048, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.5
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["bark"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_SacredBlossom")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.5
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.68, 0.22, 0.36, 1.0)  # Rich sakura rose
    ramp.color_ramp.elements[1].color = (0.96, 0.68, 0.76, 1.0)  # Luminous pink petal glow!
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.52
    bsdf.inputs["Subsurface Weight"].default_value = 0.38
    bsdf.inputs["Subsurface Scale"].default_value = 0.08
    mats["sacred_blossom"] = mat

    # Rock Outcrops
    mat, nt, bsdf, _ = new_mat("Mat_Boulder")
    bsdf.inputs["Base Color"].default_value = (0.13, 0.135, 0.14, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    mats["boulder"] = mat

    return mats


# ---------------------------------------------------------------------------
# 1. Surrounding Tundra Valley, Alpine Peaks, Mountain Stream & Approach Road
# ---------------------------------------------------------------------------
def build_landscape(col, mats):
    # High-res terrain mesh covering X in [-130, 130], Y in [-90, 145]
    mesh = bpy.data.meshes.new("Whiterun_Valley_Terrain")
    bm = bmesh.new()
    nx, ny = 120, 115
    grid = []
    for iy in range(ny + 1):
        y = -90.0 + (235.0 * iy / ny)
        row = []
        for ix in range(nx + 1):
            x = -130.0 + (260.0 * ix / nx)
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

    # Mountain Stream Water Plane sitting cleanly inside the carved riverbed!
    water_mesh = bpy.data.meshes.new("Mountain_Stream_Water")
    wbm = bmesh.new()
    wnx = 50
    v_south, v_north = [], []
    for i in range(wnx + 1):
        x = -90.0 + 180.0 * i / wnx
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

    # Winding Dirt Approach Road ribbon climbing from Y=-64 across the stream bridge up to City Gate (Y=-12)
    road_mesh = bpy.data.meshes.new("Approach_Dirt_Road")
    rbm = bmesh.new()
    steps = 36
    v_left, v_right = [], []
    for i in range(steps + 1):
        y = -64.0 + 52.0 * i / steps
        cx = 2.8 * math.sin((y + 12.0) * 0.06)
        hw = 2.2
        zl = get_terrain_z(cx - hw, y) + 0.08
        zr = get_terrain_z(cx + hw, y) + 0.08
        # Lift gently over the stone bridge at stream crossing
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

    # Arched Stone Stream Bridge at Y = stream_center_y(cx) ~ -35.0
    bx = 2.8 * math.sin((-35.0 + 12.0) * 0.06)
    by = stream_center_y(bx)
    create_box("StreamBridge_Deck", (5.2, 8.6, 0.45), (bx, by, 0.42), col, mats["nordic_stone"], bevel=0.04)
    for sx in (-2.4, 2.4):
        create_box(f"StreamBridge_Wall_{sx}", (0.45, 8.6, 1.05), (bx + sx, by, 1.05), col, mats["nordic_stone"], bevel=0.03)
        for py in (-3.8, 0.0, 3.8):
            create_box(f"StreamBridge_Post_{sx}_{py}", (0.65, 0.65, 1.35), (bx + sx, by + py, 1.18), col, mats["nordic_stone"], bevel=0.03)

    # Outer Tundra Farmstead & Wooden Windmill (West Meadow: X=-26, Y=-42)
    fx, fy = -26.0, -42.0
    fz = get_terrain_z(fx, fy)
    # Windmill tapered stone-and-timber tower + 4 wooden canvas sails!
    create_cylinder("Windmill_Base", 2.8, 2.1, 4.0, (fx, fy, fz + 1.8), col, mats["nordic_stone"], segments=10, smooth=False)
    create_cylinder("Windmill_Upper", 2.1, 1.5, 4.2, (fx, fy, fz + 5.8), col, mats["dark_timber"], segments=10, smooth=False)
    create_cylinder("Windmill_Cap", 1.8, 0.1, 2.2, (fx, fy, fz + 8.9), col, mats["shingle"], segments=10, smooth=False)
    hub_pos = Vector((fx + 1.75, fy - 0.8, fz + 6.8))
    hub = create_cylinder("Windmill_Hub", 0.32, 0.32, 0.9, hub_pos, col, mats["dark_timber"], rotation=(0, math.pi / 2, -0.45))
    for si in range(4):
        ang = si * math.pi / 2 + 0.35
        sail_root = bpy.data.objects.new(f"Windmill_Sail_{si}", None)
        sail_root.location = hub_pos
        sail_root.rotation_euler = Euler((ang, 0, -0.45), 'XYZ')
        link_obj(sail_root, col)
        create_box(f"SailSpar_{si}", (0.14, 0.14, 5.2), (0.35, 0, 2.6), col, mats["dark_timber"], parent=sail_root)
        create_box(f"SailCloth_{si}", (0.04, 1.15, 3.8), (0.38, 0.55, 3.1), col, mats["cloth_cream"], parent=sail_root)
    # Farmhouse cottage beside windmill + Golden Wheat Field & Haystacks!
    build_nordic_cottage("Outer_Farmhouse", (fx + 7.8, fy - 3.5, get_terrain_z(fx + 7.8, fy - 3.5)), math.radians(22), col, mats, scale=0.92, thatch=True,
                         interior_type="home", door_name="Door_Farmhouse", bed_name="Bed_Farm")
    for wi in range(6):
        wx_p = fx - 5.0 + (wi % 3) * 3.4
        wy_p = fy - 8.5 - (wi // 3) * 3.6
        wz_p = get_terrain_z(wx_p, wy_p)
        create_box(f"WheatPlot_{wi}", (2.9, 3.0, 0.75), (wx_p, wy_p, wz_p + 0.30), col, mats["thatch"])
    for hi, (hx, hy) in enumerate([(fx + 3.2, fy - 7.0), (fx + 5.2, fy - 8.2)]):
        hz = get_terrain_z(hx, hy)
        create_cylinder(f"Haystack_{hi}", 1.15, 0.45, 1.35, (hx, hy, hz + 0.62), col, mats["thatch"], segments=10)

    # Mountain Stream Fishing Pier & Riverside Campfire (East of bridge: X=+16, Y~-33)
    px_r = 16.0
    py_r = stream_center_y(px_r)
    create_box("FishingPier_Deck", (2.8, 5.2, 0.22), (px_r, py_r + 1.8, -0.02), col, mats["warm_plank"], bevel=0.02)
    for plx in (-1.2, 1.2):
        for ply in (-0.4, 3.6):
            create_cylinder(f"PierPost_{plx}_{ply}", 0.12, 0.12, 1.8, (px_r + plx, py_r + ply, -0.65), col, mats["dark_timber"])
    create_box("Pier_Crate", (0.75, 0.65, 0.55), (px_r + 0.75, py_r + 3.2, 0.36), col, mats["dark_timber"])
    # Riverside Campfire & Log Seat
    cfx, cfy = px_r - 2.6, py_r + 6.4
    cfz = get_terrain_z(cfx, cfy)
    create_cylinder("RiverCamp_FireRing", 0.85, 0.92, 0.28, (cfx, cfy, cfz + 0.14), col, mats["nordic_stone"], segments=10, smooth=False)
    create_uv_sphere("RiverCamp_Embers", 0.38, (cfx, cfy, cfz + 0.30), col, mats["fire_glow"], scale=(1.0, 1.0, 0.6))
    create_cylinder("RiverCamp_LogBench", 0.24, 0.24, 2.2, (cfx + 1.7, cfy + 0.4, cfz + 0.22), col, mats["bark"], rotation=(math.pi / 2, 0, 0.3))

    # Ancient Nordic Standing Stones & Ruined Overlook Shrine (West Highland Ridge: X=-44, Y=+8)
    ssx, ssy = -44.0, 8.0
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

    # Eastern Pine Woods Timber Camp & Woodcutter's Clearing (X=+44, Y=+12)
    wcx, wcy = 44.0, 12.0
    wcz = get_terrain_z(wcx, wcy)
    create_box("WoodsCamp_LeanToRoof", (3.6, 2.8, 0.14), (wcx, wcy, wcz + 1.95), col, mats["thatch"], rotation=(0.35, 0, -0.4))
    for lpx in (-1.5, 1.5):
        create_cylinder(f"WoodsCamp_Post_{lpx}", 0.10, 0.10, 2.3, (wcx + lpx, wcy - 0.9, wcz + 1.1), col, mats["bark"])
    create_cylinder("WoodsCamp_ChopBlock", 0.36, 0.34, 0.72, (wcx - 2.4, wcy - 2.2, wcz + 0.36), col, mats["bark"], segments=12)
    for li in range(3):
        create_cylinder(f"WoodsCamp_Log_{li}", 0.18, 0.18, 1.8, (wcx + 2.4, wcy - 1.5 + li * 0.38, wcz + 0.20), col, mats["bark"], rotation=(0, math.pi / 2, 0.2))

    # Outer Stone Watchtower on Southeast Rocky Knoll (X=+28, Y=-32)
    wx, wy = 28.0, -32.0
    wz = get_terrain_z(wx, wy)
    create_cylinder("OuterWatchtower_Body", 3.1, 2.6, 11.5, (wx, wy, wz + 5.2), col, mats["nordic_stone"], segments=12, smooth=False)
    create_cylinder("OuterWatchtower_Parapet", 3.0, 3.0, 1.4, (wx, wy, wz + 11.2), col, mats["nordic_stone"], segments=12, smooth=False)
    create_cylinder("OuterWatchtower_Brazier", 0.55, 0.72, 0.9, (wx, wy, wz + 11.9), col, mats["iron"], segments=8)
    create_uv_sphere("OuterWatchtower_Fire", 0.45, (wx, wy, wz + 12.5), col, mats["fire_glow"])

    # Scattered Tundra Boulders & Nordic Pine Forest Clusters!
    rng = random.Random(303)
    for bi in range(42):
        bx = rng.uniform(-78, 78)
        by = rng.uniform(-68, 62)
        if abs(bx) < 28 and by > -18 and by < 58:
            continue  # Keep inside city clear
        bz = get_terrain_z(bx, by)
        r = rng.uniform(0.7, 2.2)
        create_uv_sphere(f"TundraBoulder_{bi}", r, (bx, by, bz + r * 0.25), col, mats["boulder"],
                         scale=(rng.uniform(0.8, 1.5), rng.uniform(0.8, 1.5), rng.uniform(0.45, 0.85)),
                         rotation=(0, 0, rng.uniform(0, 6.28)), u_seg=10, v_seg=7)

    # Layered Nordic Spruce / Pine Trees dotting the valley edges & foothills!
    pine_coords = []
    for _ in range(75):
        px = rng.uniform(-85, 85)
        py = rng.uniform(-65, 72)
        # Keep city center, stream channel, and main camera sightline along road clear!
        if abs(px) < 27 and py > -20 and py < 58:
            continue
        if abs(px) < 10 and py < -15 and py > -65:
            continue
        if abs(py - stream_center_y(px)) < 5.5:
            continue
        pine_coords.append((px, py, rng.uniform(6.5, 12.5)))

    # Merge all pines cleanly into 2 lightweight meshes (Trunks + Needles) for blazing viewport & render speed!
    bm_trunks = bmesh.new()
    bm_needles = bmesh.new()
    for px, py, ph in pine_coords:
        pz = get_terrain_z(px, py)
        # Trunk cone
        res = bmesh.ops.create_cone(bm_trunks, cap_ends=True, segments=7, radius1=ph * 0.038, radius2=ph * 0.01, depth=ph * 0.72)
        bmesh.ops.translate(bm_trunks, vec=(px, py, pz + ph * 0.34), verts=res["verts"])
        # 4 stacked tiered spruce bough cones
        for ti in range(4):
            t = ti / 3.0
            r_bot = ph * (0.24 - 0.14 * t)
            h_cone = ph * 0.30
            z_c = pz + ph * (0.30 + 0.20 * ti)
            cres = bmesh.ops.create_cone(bm_needles, cap_ends=True, segments=8, radius1=r_bot, radius2=0.05, depth=h_cone)
            bmesh.ops.translate(bm_needles, vec=(px, py, z_c), verts=cres["verts"])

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
# Reusable Nordic Architecture Modules (Cottages, Stalls, Braziers, Stairways)
# ---------------------------------------------------------------------------
def build_brazier(name, location, col, mats, add_light=True, energy=260.0):
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    link_obj(root, col)
    create_box(f"{name}_Pedestal", (0.78, 0.78, 0.85), (0, 0, 0.42), col, mats["nordic_stone"], bevel=0.03, parent=root)
    create_cylinder(f"{name}_Bowl", 0.36, 0.52, 0.32, (0, 0, 0.98), col, mats["iron"], segments=10, parent=root)
    create_uv_sphere(f"{name}_Embers", 0.34, (0, 0, 1.15), col, mats["fire_glow"], scale=(1.0, 1.0, 0.65), parent=root)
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
    Authentic Whiterun timber-framed cottage/tavern with HOLLOW WALKABLE INTERIOR,
    real open doorway, HINGED SWINGING DOOR (pivot at hinge edge!), beds, tables, hearth & chairs!
    Front doorway faces local -Y.
    """
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
    root.scale = Vector((scale, scale, scale))
    link_obj(root, col)

    w, d = (6.4, 8.6) if interior_type == "tavern" else (5.4, 7.0)
    wall_h = 3.1 if stories == 1 else 4.6
    t = 0.24  # wall thickness
    floor_z = 0.22  # low easy step-in threshold so townsfolk walk right inside smoothly!
    door_w = 1.24
    door_h = 2.15

    # Low stone foundation slab + warm wooden interior floor!
    create_box(f"{name}_Plinth", (w + 0.3, d + 0.3, 0.44), (0, 0, 0.0), col, mats["nordic_stone"], parent=root)
    create_box(f"{name}_InteriorFloor", (w - 0.1, d - 0.1, 0.08), (0, 0, floor_z), col, mats["warm_plank"], parent=root)

    # 4 Hollow Exterior/Interior Walls (Front wall at -d/2 has a real open doorway cutout!)
    # Back wall (+d/2)
    create_box(f"{name}_WallBack", (w, t, wall_h), (0, d * 0.5 - t * 0.5, floor_z + wall_h * 0.5), col, mats["plaster"], parent=root)
    # Left (-w/2) & Right (+w/2) walls
    create_box(f"{name}_WallLeft", (t, d, wall_h), (-w * 0.5 + t * 0.5, 0, floor_z + wall_h * 0.5), col, mats["plaster"], parent=root)
    create_box(f"{name}_WallRight", (t, d, wall_h), (w * 0.5 - t * 0.5, 0, floor_z + wall_h * 0.5), col, mats["plaster"], parent=root)
    # Front wall (-d/2) split around doorway (X in [-door_w/2, +door_w/2], Z in [floor_z, floor_z + door_h])
    side_w = (w - door_w) * 0.5
    create_box(f"{name}_WallFrontL", (side_w, t, wall_h), (-door_w * 0.5 - side_w * 0.5, -d * 0.5 + t * 0.5, floor_z + wall_h * 0.5), col, mats["plaster"], parent=root)
    create_box(f"{name}_WallFrontR", (side_w, t, wall_h), (door_w * 0.5 + side_w * 0.5, -d * 0.5 + t * 0.5, floor_z + wall_h * 0.5), col, mats["plaster"], parent=root)
    hdr_h = max(0.3, wall_h - door_h)
    create_box(f"{name}_WallFrontHdr", (door_w + 0.1, t, hdr_h), (0, -d * 0.5 + t * 0.5, floor_z + door_h + hdr_h * 0.5), col, mats["plaster"], parent=root)

    # Dark timber corner & cross beams (classic half-timber framing!)
    for sx in (-w * 0.5, w * 0.5):
        for sy in (-d * 0.5, 0.0, d * 0.5):
            create_box(f"{name}_Post_{sx}_{sy}", (0.24, 0.24, wall_h + 0.1), (sx, sy, floor_z + wall_h * 0.5), col, mats["dark_timber"], parent=root)
    create_box(f"{name}_BeamTop", (w + 0.22, d + 0.22, 0.24), (0, 0, floor_z + wall_h), col, mats["dark_timber"], parent=root)

    # Steep Pitched Roof + Ridge Beam + Stone Chimney
    roof_mat = mats["thatch"] if thatch else mats["shingle"]
    create_pitched_roof(f"{name}_Roof", w, d, 2.75, 0.55, (0, 0, floor_z + wall_h - 0.1), col, roof_mat, parent=root)
    create_box(f"{name}_Ridge", (0.22, d + 1.65, 0.24), (0, 0, floor_z + wall_h + 2.65), col, mats["dark_timber"], parent=root)
    create_box(f"{name}_Chimney", (0.95, 0.95, wall_h + 3.0), (w * 0.34, d * 0.32, floor_z + (wall_h + 3.0) * 0.5), col, mats["nordic_stone"], bevel=0.03, parent=root)

    # Doorframe & HINGED SWINGING DOOR (Origin at left hinge edge so rotating Z/Y opens it cleanly!)
    create_box(f"{name}_DoorFrameL", (0.14, 0.30, door_h + 0.08), (-door_w * 0.5 - 0.05, -d * 0.5 + t * 0.5, floor_z + door_h * 0.5), col, mats["dark_timber"], parent=root)
    create_box(f"{name}_DoorFrameR", (0.14, 0.30, door_h + 0.08), (door_w * 0.5 + 0.05, -d * 0.5 + t * 0.5, floor_z + door_h * 0.5), col, mats["dark_timber"], parent=root)
    create_box(f"{name}_DoorFrameT", (door_w + 0.24, 0.32, 0.14), (0, -d * 0.5 + t * 0.5, floor_z + door_h + 0.06), col, mats["dark_timber"], parent=root)

    hinge_name = door_name or f"Door_{name}"
    door_hinge = bpy.data.objects.new(hinge_name, None)
    door_hinge.location = Vector((-door_w * 0.5 + 0.04, -d * 0.5 + t * 0.5, floor_z))
    door_hinge.parent = root
    link_obj(door_hinge, col)
    # Leaf extends along +X from the hinge pivot!
    create_box(f"{hinge_name}_Leaf", (door_w - 0.08, 0.09, door_h - 0.04), ((door_w - 0.08) * 0.5, 0, (door_h - 0.04) * 0.5), col, mats["warm_plank"], bevel=0.01, parent=door_hinge)
    create_box(f"{hinge_name}_IronBand1", (door_w - 0.14, 0.11, 0.08), ((door_w - 0.08) * 0.5, 0, 0.55), col, mats["iron"], parent=door_hinge)
    create_box(f"{hinge_name}_IronBand2", (door_w - 0.14, 0.11, 0.08), ((door_w - 0.08) * 0.5, 0, 1.55), col, mats["iron"], parent=door_hinge)
    create_uv_sphere(f"{hinge_name}_Handle", 0.045, (door_w - 0.22, -0.07, 1.02), col, mats["iron"], parent=door_hinge)

    # Warm Glowing Exterior Windows (with dark mullions)
    for wx in (-w * 0.34, w * 0.34):
        create_box(f"{name}_WinF_{wx:.1f}", (0.85, 0.14, 0.95), (wx, -d * 0.5 - 0.02, floor_z + 1.55), col, mats["warm_window"], parent=root)
    for wy in (-d * 0.24, d * 0.24):
        create_box(f"{name}_WinSL_{wy:.1f}", (0.14, 0.95, 0.95), (-w * 0.5 - 0.02, wy, floor_z + 1.55), col, mats["warm_window"], parent=root)
        create_box(f"{name}_WinSR_{wy:.1f}", (0.14, 0.95, 0.95), (w * 0.5 + 0.02, wy, floor_z + 1.55), col, mats["warm_window"], parent=root)

    # ------------------------------------------------------------------
    # INTERIOR FURNISHINGS (Beds, Tables, Chairs, Hearth, Bar, Bookshelf!)
    # ------------------------------------------------------------------
    if interior_type == "tavern":
        # Bannered Tavern Interior: Long Wooden Bar Counter, Kegs, Indoor Hearth, 2 Dining Tables + Chairs, Back Bed!
        create_box("Tavern_BarCounter", (3.6, 0.75, 1.05), (-0.8, 1.8, floor_z + 0.52), col, mats["dark_timber"], bevel=0.02, parent=root)
        for ki in range(3):
            create_cylinder(f"Tavern_Keg_{ki}", 0.28, 0.28, 0.68, (-2.0 + ki * 0.85, 3.2, floor_z + 0.55), col, mats["warm_plank"], rotation=(math.pi / 2, 0, 0), parent=root)
        # Warm Indoor Stone Hearth on Right-Back Wall
        create_box("Tavern_IndoorHearth", (1.3, 1.8, 1.15), (w * 0.5 - 0.8, 2.2, floor_z + 0.58), col, mats["nordic_stone"], parent=root)
        create_uv_sphere("Tavern_IndoorFire", 0.42, (w * 0.5 - 0.95, 2.2, floor_z + 0.55), col, mats["fire_glow"], scale=(0.8, 1.1, 0.8), parent=root)
        # 2 Dining Tables with Wooden Chairs + Named Mugs!
        for ti, (tx, ty) in enumerate([(-1.6, -1.2), (1.5, -1.0)]):
            create_box(f"Tavern_Table_{ti}", (1.55, 1.05, 0.08), (tx, ty, floor_z + 0.76), col, mats["warm_plank"], parent=root)
            for lx in (-0.65, 0.65):
                for ly in (-0.42, 0.42):
                    create_box(f"Tavern_TLeg_{ti}_{lx}_{ly}", (0.08, 0.08, 0.74), (tx + lx, ty + ly, floor_z + 0.37), col, mats["dark_timber"], parent=root)
            # Chairs flanking table
            for ci, cy in enumerate([-0.85, 0.85]):
                create_box(f"Tavern_Chair_{ti}_{ci}", (0.46, 0.46, 0.46), (tx, ty + cy, floor_z + 0.23), col, mats["dark_timber"], parent=root)
            # Pickable Mead Mug on table!
            create_cylinder(f"Item_MeadMug_{ti+1:02d}", 0.055, 0.062, 0.14, (tx + 0.25, ty - 0.12, floor_z + 0.87), col, mats["dark_timber"], parent=root)
        # Freya's Cozy Bed tucked in the quiet back-left corner
        bname = bed_name or "Bed_Freya"
        bed_root = bpy.data.objects.new(bname, None)
        bed_root.location = Vector((-1.9, 3.1, floor_z))
        bed_root.parent = root
        link_obj(bed_root, col)
        create_box(f"{bname}_Frame", (1.15, 2.0, 0.36), (0, 0, 0.18), col, mats["dark_timber"], parent=bed_root)
        create_box(f"{bname}_Mattress", (1.05, 1.9, 0.22), (0, 0, 0.42), col, mats["cloth_cream"], parent=bed_root)
        create_box(f"{bname}_Blanket", (1.08, 1.35, 0.12), (0, -0.22, 0.54), col, mats["cloth_red"], parent=bed_root)
        # Warm interior lantern light
        tl = bpy.data.lights.new(f"Light_{name}_Interior", type='POINT')
        tl.energy = 160.0
        tl.color = (1.0, 0.68, 0.30)
        tlo = bpy.data.objects.new(f"Light_{name}_Interior", tl)
        tlo.location = Vector((0.0, 0.5, floor_z + 2.5))
        tlo.parent = root
        link_obj(tlo, col)
    else:
        # Cozy Townsfolk Home Interior: Named Bed, Study/Dining Table, Chair, Storage Chest, Bookshelf (if scholar)
        bname = bed_name or f"Bed_{name}"
        bed_root = bpy.data.objects.new(bname, None)
        bed_root.location = Vector((-1.65, 1.85, floor_z))
        bed_root.parent = root
        link_obj(bed_root, col)
        create_box(f"{bname}_Frame", (1.15, 2.05, 0.36), (0, 0, 0.18), col, mats["dark_timber"], parent=bed_root)
        create_box(f"{bname}_Mattress", (1.05, 1.92, 0.20), (0, 0, 0.42), col, mats["cloth_cream"], parent=bed_root)
        blanket_mat = mats["cloth_green"] if interior_type == "scholar" else mats["cloth_red"]
        create_box(f"{bname}_Blanket", (1.08, 1.35, 0.10), (0, -0.24, 0.53), col, blanket_mat, parent=bed_root)
        create_uv_sphere(f"{bname}_Pillow", 0.22, (0, 0.68, 0.58), col, mats["cloth_cream"], scale=(1.5, 0.85, 0.4), parent=bed_root)

        # Wooden Table & Chair on right side of cottage
        create_box(f"{name}_Table", (1.35, 0.88, 0.07), (1.35, 0.4, floor_z + 0.76), col, mats["warm_plank"], parent=root)
        for lx in (-0.56, 0.56):
            for ly in (-0.34, 0.34):
                create_box(f"{name}_TLeg_{lx}_{ly}", (0.07, 0.07, 0.74), (1.35 + lx, 0.4 + ly, floor_z + 0.37), col, mats["dark_timber"], parent=root)
        create_box(f"{name}_Chair", (0.45, 0.45, 0.45), (1.35, -0.45, floor_z + 0.22), col, mats["dark_timber"], parent=root)
        # Wooden Storage Chest at foot of bed
        create_box(f"{name}_Chest", (0.95, 0.52, 0.52), (-1.65, 0.25, floor_z + 0.26), col, mats["dark_timber"], bevel=0.02, parent=root)

        if interior_type == "scholar":
            # Tall Bookshelf + Glowing Scroll on Soren's desk!
            create_box("Soren_Bookshelf", (1.6, 0.42, 2.2), (0.6, 3.05, floor_z + 1.1), col, mats["dark_timber"], parent=root)
            create_cylinder("Item_Scroll_01", 0.035, 0.035, 0.32, (1.35, 0.4, floor_z + 0.83), col, mats["cloth_cream"], rotation=(0, math.pi / 2, 0.4), parent=root)

        # Cozy warm candle/hearth point light inside cottage
        cl = bpy.data.lights.new(f"Light_{name}_Interior", type='POINT')
        cl.energy = 85.0
        cl.color = (1.0, 0.68, 0.32)
        clo = bpy.data.objects.new(f"Light_{name}_Interior", cl)
        clo.location = Vector((0.2, 0.6, floor_z + 2.2))
        clo.parent = root
        link_obj(clo, col)

    return root


def build_market_stall(name, location, yaw, cloth_mat, col, mats):
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
    link_obj(root, col)

    # Counter & 4 corner posts
    create_box(f"{name}_Counter", (2.6, 1.15, 0.92), (0, 0, 0.46), col, mats["warm_plank"], bevel=0.02, parent=root)
    for px in (-1.22, 1.22):
        for py in (-0.52, 0.52):
            h = 2.45 if py > 0 else 2.15
            create_box(f"{name}_Post_{px}_{py}", (0.11, 0.11, h), (px, py, h * 0.5), col, mats["dark_timber"], parent=root)
    # Sloped cloth canopy
    create_box(f"{name}_Canopy", (2.85, 1.55, 0.08), (0, 0.0, 2.32), col, cloth_mat, rotation=(-0.22, 0, 0), parent=root)
    # Wares on counter (wooden crates, loaves/apples, clay jars)
    create_box(f"{name}_Crate1", (0.58, 0.48, 0.34), (-0.75, 0.0, 1.09), col, mats["dark_timber"], parent=root)
    create_cylinder(f"{name}_Jar", 0.14, 0.10, 0.38, (0.78, 0.08, 1.11), col, mats["thatch"], parent=root)
    for bi in range(3):
        create_uv_sphere(f"{name}_Loaf_{bi}", 0.13, (-0.10 + bi * 0.24, -0.10, 0.98), col, mats["thatch"], scale=(1.2, 0.85, 0.65), parent=root)
    return root


def build_staircase(name, x_center, y_start, y_end, z_start, z_end, width, num_steps, col, mats):
    """Broad stone staircase with side balustrades connecting elevation tiers seamlessly."""
    root = bpy.data.objects.new(name, None)
    link_obj(root, col)
    dy = (y_end - y_start) / num_steps
    dz = (z_end - z_start) / num_steps
    for i in range(num_steps):
        sy = y_start + (i + 0.5) * dy
        sz = z_start + (i + 1) * dz
        # Each step extends cleanly down into the hill so there are zero gaps underneath
        step_h = dz + 1.4
        create_box(f"{name}_Step_{i}", (width, dy + 0.12, step_h), (x_center, sy, sz - step_h * 0.5), col, mats["nordic_stone"], parent=root)
    # Sloped stone side walls flanking the stairs
    length = math.hypot(y_end - y_start, z_end - z_start)
    pitch = math.atan2(z_end - z_start, y_end - y_start)
    for side, sx in [("L", x_center - width * 0.5 - 0.35), ("R", x_center + width * 0.5 + 0.35)]:
        create_box(
            f"{name}_Wall_{side}",
            (0.68, length + 0.4, 1.35),
            (sx, (y_start + y_end) * 0.5, (z_start + z_end) * 0.5 + 0.45),
            col, mats["nordic_stone"],
            rotation=(pitch, 0, 0),
            bevel=0.03,
            parent=root
        )
    return root


# ---------------------------------------------------------------------------
# 2. Fortified City Walls, Gatehouse & Watchtowers
# ---------------------------------------------------------------------------
def build_city_walls_and_gate(col, mats):
    # Main City Gate at (0, -12, Z=3.0) — massive twin stone gatehouse towers + open arched timber gate!
    gz = 3.0
    for side, gx in [("L", -4.4), ("R", 4.4)]:
        create_box(f"GateTower_{side}", (4.2, 4.4, 10.5), (gx, -12.0, gz + 3.8), col, mats["nordic_stone"], bevel=0.05)
        create_box(f"GateTower_Cren_{side}", (4.6, 4.8, 0.9), (gx, -12.0, gz + 9.2), col, mats["nordic_stone"], bevel=0.03)
        create_pitched_roof(f"GateTower_Roof_{side}", 4.3, 4.5, 2.4, 0.4, (gx, -12.0, gz + 9.5), col, mats["shingle"])
        # Whiterun Golden Banner hanging down front of each gate tower!
        create_box(f"GateBanner_{side}", (1.15, 0.08, 3.4), (gx, -14.25, gz + 5.2), col, mats["cloth_gold"])
    # Gatehouse Archway Bridge overhead (open clearance Z=3.0..7.2 so townsfolk walk right through!)
    create_box("Gate_OverheadBridge", (5.2, 4.2, 2.6), (0.0, -12.0, gz + 6.4), col, mats["nordic_stone"], bevel=0.04)
    create_box("Gate_TimberHeader", (5.2, 4.5, 0.45), (0.0, -12.0, gz + 5.0), col, mats["dark_timber"])

    # Perimeter Fortification Wall Ring following the hillside contours!
    wall_pts = [
        (-6.2, -12.0), (-19.5, -11.0), (-23.0, 2.0), (-23.5, 18.0),
        (-21.0, 35.0), (-15.0, 50.0), (0.0, 56.0), (15.0, 50.0),
        (21.0, 35.0), (23.5, 18.0), (23.0, 2.0), (19.5, -11.0), (6.2, -12.0)
    ]
    for i in range(len(wall_pts) - 1):
        p0 = wall_pts[i]
        p1 = wall_pts[i + 1]
        mx, my = (p0[0] + p1[0]) * 0.5, (p0[1] + p1[1]) * 0.5
        z0, z1 = get_terrain_z(p0[0], p0[1]), get_terrain_z(p1[0], p1[1])
        mz = max(z0, z1)
        length = math.hypot(p1[0] - p0[0], p1[1] - p0[1])
        ang = math.atan2(p1[1] - p0[1], p1[0] - p0[0])
        # Thick tall stone curtain wall embedded cleanly into the slope
        create_box(f"CityWall_{i:02d}", (length + 0.6, 1.85, 9.0), (mx, my, mz + 1.2), col, mats["nordic_stone"], rotation=(0, 0, ang), bevel=0.04)
        # Wooden parapet walkway strip along top
        create_box(f"CityWallWalk_{i:02d}", (length, 2.2, 0.25), (mx, my, mz + 5.75), col, mats["dark_timber"], rotation=(0, 0, ang))

    # Corner Bastion Towers around the perimeter wall
    for ti, (tx, ty) in enumerate([(-19.5, -11.0), (19.5, -11.0), (-23.5, 18.0), (23.5, 18.0), (-15.0, 50.0), (15.0, 50.0)]):
        tz = get_terrain_z(tx, ty)
        create_cylinder(f"BastionTower_{ti}", 2.6, 2.4, 12.0, (tx, ty, tz + 3.2), col, mats["nordic_stone"], segments=10, smooth=False)
        create_cylinder(f"BastionRoof_{ti}", 3.0, 0.15, 2.8, (tx, ty, tz + 10.6), col, mats["shingle"], segments=10, smooth=False)


# ---------------------------------------------------------------------------
# 3. Tier 1: Plains District — Cobblestone Market, Forge, Tavern & Cottages (Z = 3.0)
# ---------------------------------------------------------------------------
def build_tier1_plains_district(col, mats):
    z1 = 3.0
    # Broad Cobblestone Plaza Floor covering Tier 1
    create_box("Tier1_CobblePlaza", (38.0, 23.0, 0.5), (0.0, 0.0, z1 - 0.22), col, mats["cobblestone"])

    # Stone Town Well in Center of Market Square (0, +1.0)
    wx, wy = 0.0, 1.0
    create_cylinder("MarketWell_Base", 1.15, 1.15, 1.05, (wx, wy, z1 + 0.52), col, mats["nordic_stone"], segments=14, smooth=False)
    create_cylinder("MarketWell_Water", 0.92, 0.92, 0.1, (wx, wy, z1 + 0.85), col, mats["water"], segments=14)
    for sx in (-1.05, 1.05):
        create_box(f"WellPost_{sx}", (0.14, 0.14, 2.3), (wx + sx, wy, z1 + 1.5), col, mats["dark_timber"])
    create_pitched_roof("Well_Roof", 2.4, 1.8, 1.05, 0.25, (wx, wy, z1 + 2.55), col, mats["shingle"])

    # 3 Colorful Market Stalls framing the square
    build_market_stall("MarketStall_Produce", (-5.6, 1.5, z1), math.radians(-82), mats["cloth_red"], col, mats)
    build_market_stall("MarketStall_Bakery", (-5.4, 5.8, z1), math.radians(-102), mats["cloth_gold"], col, mats)
    build_market_stall("MarketStall_Crafts", (5.6, 1.2, z1), math.radians(85), mats["cloth_green"], col, mats)

    # Wooden Town Noticeboard (Smart Object for Phase 3/4!)
    create_box("Noticeboard_PostL", (0.12, 0.12, 2.1), (3.4, -2.4, z1 + 1.05), col, mats["dark_timber"])
    create_box("Noticeboard_PostR", (0.12, 0.12, 2.1), (4.6, -2.4, z1 + 1.05), col, mats["dark_timber"])
    create_box("Noticeboard_Board", (1.25, 0.08, 0.95), (4.0, -2.4, z1 + 1.52), col, mats["warm_plank"])
    for ni, (nx, nz) in enumerate([(-0.32, 0.12), (0.05, 0.18), (0.34, -0.05), (-0.18, -0.18)]):
        create_box(f"NoticePaper_{ni}", (0.22, 0.02, 0.28), (4.0 + nx, -2.45, z1 + 1.52 + nz), col, mats["cloth_cream"], rotation=(0, 0.08 * (ni - 1), 0))

    # ------------------------------------------------------------------
    # BLACKSMITH'S FORGE ("Warmaiden's") — Just inside the gate on the right!
    # ------------------------------------------------------------------
    build_nordic_cottage("Blacksmith_House", (13.2, -5.8, z1), math.radians(-90), col, mats, scale=0.95, thatch=False,
                         interior_type="home", door_name="Door_Blacksmith", bed_name="Bed_Ulfrik")
    # Open-air Forge Awning + Glowing Stone Hearth + Iron Anvil!
    fx, fy = 7.4, -6.2
    for px in (-2.0, 2.0):
        for py in (-1.6, 1.6):
            create_box(f"ForgePost_{px}_{py}", (0.18, 0.18, 3.0), (fx + px, fy + py, z1 + 1.5), col, mats["dark_timber"])
    create_box("Forge_Awning", (4.6, 3.8, 0.14), (fx, fy, z1 + 3.05), col, mats["shingle"], rotation=(0, -0.18, 0))
    # Stone Hearth & Bright Glowing Coal Bed
    create_box("Forge_Hearth", (1.8, 1.4, 1.05), (fx + 0.8, fy, z1 + 0.52), col, mats["nordic_stone"], bevel=0.04)
    create_box("Forge_ChimneyHood", (1.5, 1.2, 2.4), (fx + 0.9, fy, z1 + 2.4), col, mats["nordic_stone"])
    create_uv_sphere("Forge_Embers", 0.52, (fx + 0.55, fy, z1 + 1.05), col, mats["fire_glow"], scale=(1.0, 0.85, 0.45))
    # Forge glowing point light!
    fl = bpy.data.lights.new("Light_BlacksmithForge", type='POINT')
    fl.energy = 420.0
    fl.color = (1.0, 0.48, 0.12)
    fl.shadow_soft_size = 0.35
    flo = bpy.data.objects.new("Light_BlacksmithForge", fl)
    flo.location = Vector((fx + 0.4, fy, z1 + 1.6))
    link_obj(flo, col)
    # Iron Anvil on Wooden Stump + Quench Trough
    create_cylinder("Anvil_Stump", 0.34, 0.30, 0.72, (fx - 0.85, fy + 0.2, z1 + 0.36), col, mats["bark"], segments=12)
    create_box("Anvil_Body", (0.72, 0.26, 0.26), (fx - 0.85, fy + 0.2, z1 + 0.85), col, mats["iron"], bevel=0.02)
    create_box("Forge_Trough", (1.1, 0.52, 0.55), (fx - 0.9, fy - 1.0, z1 + 0.28), col, mats["dark_timber"])

    # ------------------------------------------------------------------
    # WARM TAVERN / MEAD HALL ("Bannered Mare") + Outdoor Social Firepit!
    # ------------------------------------------------------------------
    build_nordic_cottage("Tavern_BanneredHall", (14.2, 5.8, z1), math.radians(-90), col, mats, scale=1.18, thatch=False, stories=2,
                         interior_type="tavern", door_name="Door_Tavern", bed_name="Bed_Freya")
    # Outdoor Tavern Firepit & Timber Benches (social gathering hub at dusk!)
    tx, ty = 6.2, 6.2
    create_cylinder("TavernFire_Ring", 1.15, 1.25, 0.38, (tx, ty, z1 + 0.19), col, mats["nordic_stone"], segments=12, smooth=False)
    create_uv_sphere("TavernFire_LogsGlow", 0.58, (tx, ty, z1 + 0.42), col, mats["fire_glow"], scale=(1.0, 1.0, 0.65))
    tfl = bpy.data.lights.new("Light_TavernFirepit", type='POINT')
    tfl.energy = 380.0
    tfl.color = (1.0, 0.55, 0.18)
    tflo = bpy.data.objects.new("Light_TavernFirepit", tfl)
    tflo.location = Vector((tx, ty, z1 + 1.15))
    link_obj(tflo, col)
    for bi, ang in enumerate([0.4, 2.3, 4.2]):
        bx = tx + math.cos(ang) * 2.15
        by = ty + math.sin(ang) * 2.15
        create_box(f"TavernBench_{bi}", (1.55, 0.45, 0.48), (bx, by, z1 + 0.24), col, mats["dark_timber"], rotation=(0, 0, ang + math.pi / 2), bevel=0.02)

    # Cozy Nordic Town Cottages on the West Side of Tier 1 (Townsfolk Homes — doors face +X onto Market Square!)
    build_nordic_cottage("Cottage_West1_Astrid", (-13.5, -5.2, z1), math.radians(90), col, mats, scale=0.95, thatch=True,
                         interior_type="home", door_name="Door_Astrid", bed_name="Bed_Astrid")
    build_nordic_cottage("Cottage_West2_Alden", (-14.2, 3.6, z1), math.radians(90), col, mats, scale=1.0, thatch=False,
                         interior_type="home", door_name="Door_Alden", bed_name="Bed_Alden")
    build_nordic_cottage("Cottage_NorthWest", (-12.5, 10.2, z1), math.radians(135), col, mats, scale=0.88, thatch=True,
                         interior_type="home", door_name="Door_GuestCottage", bed_name="Bed_Guest")

    # Street Braziers lighting the Gate & Market Approach
    build_brazier("Brazier_GateL", (-3.2, -8.5, z1), col, mats, add_light=True, energy=260.0)
    build_brazier("Brazier_GateR", (3.2, -8.5, z1), col, mats, add_light=True, energy=260.0)
    build_brazier("Brazier_Stair1L", (-3.4, 10.2, z1), col, mats, add_light=True, energy=260.0)
    build_brazier("Brazier_Stair1R", (3.4, 10.2, z1), col, mats, add_light=True, energy=260.0)

    # Great Stone Stairway #1 rising from Tier 1 (Z=3.0) to Tier 2 (Z=7.2)
    build_staircase("Stairway_Tier1_to_Tier2", 0.0, 10.5, 16.5, 3.0, 7.2, 5.4, 14, col, mats)


# ---------------------------------------------------------------------------
# 4. Tier 2: Wind District — Great Blossoming Sacred Tree Plaza & Mead Hall (Z = 7.2)
# ---------------------------------------------------------------------------
def build_sacred_tree(location, col, mats):
    """Iconic Whiterun Gildergreen — gnarled ancient trunk + sweeping limbs + luminous pink-ivory blossoms!"""
    root = bpy.data.objects.new("Sacred_Gildergreen_Tree", None)
    root.location = Vector(location)
    link_obj(root, col)

    # Hollow Circular Stone Basin Wall so the Glistening Deep-Blue Reflecting Pool Shines Inside!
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
        pbm.faces.new((vo_b[i], vo_b[ni], vo_t[ni], vo_t[i]))  # outer wall
        pbm.faces.new((vi_t[i], vi_t[ni], vi_b[ni], vi_b[i]))  # inner wall
        pbm.faces.new((vo_t[i], vo_t[ni], vi_t[ni], vi_t[i]))  # top rim
    pbm.to_mesh(pool_mesh)
    pbm.free()
    pool_ring = bpy.data.objects.new("SacredPool_StoneRing", pool_mesh)
    pool_ring.parent = root
    link_obj(pool_ring, col)
    pool_ring.data.materials.append(mats["nordic_stone"])

    create_cylinder("SacredPool_Water", 4.70, 4.70, 0.10, (0, 0, 0.56), col, mats["water"], segments=28, parent=root)
    create_cylinder("SacredTree_Island", 2.15, 2.35, 0.84, (0, 0, 0.42), col, mats["nordic_stone"], segments=18, smooth=False, parent=root)

    # Gnarled Sweeping Trunk + Organic Limbs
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

    # Lush airy canopy of hundreds of glowing pink-ivory blossom clusters!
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

    # Stone Benches around the Sacred Tree Plaza (for reflection & conversations!)
    for bi in range(4):
        ang = bi * math.pi / 2 + math.pi / 4
        bx = math.cos(ang) * 6.8
        by = math.sin(ang) * 6.8
        create_box(f"SacredBench_{bi}", (2.4, 0.62, 0.52), (bx, by, 0.26), col, mats["nordic_stone"], rotation=(0, 0, ang + math.pi / 2), bevel=0.03, parent=root)


def build_tier2_wind_district(col, mats):
    z2 = 7.2
    # Crisp Stone Retaining Wall & Plaza Deck (extends cleanly past terrain slope so NO grass bulges beside stairs!)
    create_box("Tier2_TerraceBase", (41.0, 17.8, 5.2), (0.0, 23.0, z2 - 2.58), col, mats["nordic_stone"], bevel=0.06)
    create_box("Tier2_CobbleDeck", (40.6, 17.4, 0.25), (0.0, 23.0, z2 - 0.10), col, mats["cobblestone"])

    # Great Blossoming Sacred Tree at the center of Tier 2!
    build_sacred_tree((0.0, 23.6, z2), col, mats)

    # Companions Mead Hall ("Jorrvaskr" — Sculpted Pointed Upturned Viking Longship Hull Roof!)
    mx, my = 14.2, 23.8
    create_box("MeadHall_Base", (7.4, 12.2, 1.4), (mx, my, z2 + 0.65), col, mats["nordic_stone"], bevel=0.05)
    create_box("MeadHall_Walls", (6.4, 11.2, 2.4), (mx, my, z2 + 2.4), col, mats["dark_timber"])
    # Gothic-keel upturned ship hull roof profile!
    hull_mesh = bpy.data.meshes.new("MeadHall_VikingKeelRoof")
    hbm = bmesh.new()
    profile = [
        (-3.9, 0.0), (-3.7, 1.35), (-3.1, 2.65), (-2.0, 3.85), (-0.85, 4.75), (0.0, 5.35),
        (0.85, 4.75), (2.0, 3.85), (3.1, 2.65), (3.7, 1.35), (3.9, 0.0)
    ]
    v_f = [hbm.verts.new((mx + px, my - 6.3, z2 + 3.1 + pz)) for px, pz in profile]
    v_b = [hbm.verts.new((mx + px, my + 6.3, z2 + 3.1 + pz)) for px, pz in profile]
    for i in range(len(profile) - 1):
        hbm.faces.new((v_f[i], v_f[i + 1], v_b[i + 1], v_b[i]))
    hbm.faces.new(v_f)
    hbm.faces.new(list(reversed(v_b)))
    hbm.to_mesh(hull_mesh)
    hbm.free()
    hull_obj = bpy.data.objects.new("MeadHall_VikingKeelRoof", hull_mesh)
    link_obj(hull_obj, col)
    hull_obj.data.materials.append(mats["shingle"])
    create_box("MeadHall_KeelRidge", (0.38, 14.2, 0.55), (mx, my, z2 + 8.55), col, mats["dark_timber"])
    for wy in (-3.2, 0.0, 3.2):
        create_box(f"MeadHall_Win_{wy}", (0.16, 1.2, 1.15), (mx - 3.28, my + wy, z2 + 2.55), col, mats["warm_window"])

    # Companions Training Dummy & Weapon Rack outside Mead Hall!
    tdx, tdy = mx - 5.2, my + 3.2
    create_cylinder("TrainingDummy_Post", 0.10, 0.10, 1.85, (tdx, tdy, z2 + 0.92), col, mats["dark_timber"])
    create_cylinder("TrainingDummy_Torso", 0.22, 0.25, 0.78, (tdx, tdy, z2 + 1.25), col, mats["thatch"])
    create_box("TrainingDummy_Arms", (1.25, 0.14, 0.14), (tdx, tdy, z2 + 1.48), col, mats["dark_timber"])
    create_uv_sphere("TrainingDummy_Head", 0.16, (tdx, tdy, z2 + 1.82), col, mats["thatch"])

    # Scholar's Sanctuary / Temple Cottage on West Terrace (door faces +X toward Sacred Tree!)
    build_nordic_cottage("Temple_Sanctuary_Soren", (-13.8, 23.6, z2), math.radians(90), col, mats, scale=1.12, thatch=False, stories=2,
                         interior_type="scholar", door_name="Door_Soren", bed_name="Bed_Soren")

    # Braziers flanking the Sacred Plaza & Grand Keep Stairs
    build_brazier("Brazier_PlazaL", (-4.8, 17.5, z2), col, mats, add_light=True, energy=280.0)
    build_brazier("Brazier_PlazaR", (4.8, 17.5, z2), col, mats, add_light=True, energy=280.0)
    build_brazier("Brazier_KeepStairL", (-3.2, 31.0, z2), col, mats, add_light=True, energy=300.0)
    build_brazier("Brazier_KeepStairR", (3.2, 31.0, z2), col, mats, add_light=True, energy=300.0)

    # Grand Stone Stairway #2 rising from Tier 2 (Z=7.2) to Tier 3 Cloud District Keep (Z=11.8)
    build_staircase("Stairway_Tier2_to_Keep", 0.0, 31.2, 37.5, 7.2, 11.8, 5.6, 15, col, mats)


# ---------------------------------------------------------------------------
# 5. Tier 3: Cloud District — Monumental Hilltop Jarl's Keep ("Dragonsreach") (Z = 11.8)
# ---------------------------------------------------------------------------
def build_tier3_keep(col, mats):
    z3 = 11.8
    # Massive Stone Fortress Summit Plateau & Panoramic Overlook Balcony (clean stone face past slope!)
    create_box("Tier3_SummitBase", (36.0, 19.8, 5.8), (0.0, 44.6, z3 - 2.88), col, mats["nordic_stone"], bevel=0.08)
    create_box("Tier3_StoneDeck", (35.6, 19.4, 0.25), (0.0, 44.6, z3 - 0.10), col, mats["cobblestone"])
    # Overlook Balustrade Walls facing South (leaving center stairway gap clear!)
    create_box("KeepOverlook_WallL", (13.0, 0.65, 1.15), (-9.8, 37.5, z3 + 0.58), col, mats["nordic_stone"], bevel=0.03)
    create_box("KeepOverlook_WallR", (13.0, 0.65, 1.15), (9.8, 37.5, z3 + 0.58), col, mats["nordic_stone"], bevel=0.03)

    # MONUMENTAL NORDIC GREAT HALL ("Dragonsreach" layered stave-hall architecture!)
    ky = 47.2
    # Main Central Great Hall
    create_box("Keep_StoneBase", (15.5, 13.5, 3.6), (0.0, ky, z3 + 1.8), col, mats["nordic_stone"], bevel=0.06)
    create_box("Keep_TimberHall", (13.2, 12.2, 5.5), (0.0, ky, z3 + 6.2), col, mats["dark_timber"])
    # Layered Stepped Nordic Roofs (Iconic triple-tiered stave silhouette!)
    create_pitched_roof("Keep_MainRoof", 13.8, 13.0, 6.8, 0.9, (0.0, ky, z3 + 8.6), col, mats["shingle"])
    create_box("Keep_MainRidge", (0.45, 16.5, 0.55), (0.0, ky, z3 + 15.4), col, mats["dark_timber"])

    # Front Entrance Porch Gable + Grand Timber Pillars + Double Doors!
    create_box("Keep_PorchBase", (7.4, 4.4, 1.2), (0.0, ky - 7.8, z3 + 0.6), col, mats["nordic_stone"], bevel=0.04)
    for px in (-3.2, -1.6, 1.6, 3.2):
        create_cylinder(f"Keep_PorchCol_{px}", 0.34, 0.28, 5.4, (px, ky - 9.2, z3 + 3.8), col, mats["dark_timber"], segments=12)
    create_pitched_roof("Keep_PorchRoof", 7.8, 4.8, 4.2, 0.75, (0.0, ky - 7.8, z3 + 6.3), col, mats["shingle"])
    create_box("Keep_PorchRidge", (0.35, 6.8, 0.40), (0.0, ky - 7.8, z3 + 10.5), col, mats["dark_timber"])
    # Grand Doors & Warm Glowing Stained Rose Window above!
    create_box("Keep_GrandDoor", (2.8, 0.25, 4.2), (0.0, ky - 6.1, z3 + 3.2), col, mats["warm_plank"], bevel=0.03)
    create_cylinder("Keep_RoseWindow", 1.55, 1.55, 0.22, (0.0, ky - 6.18, z3 + 11.4), col, mats["warm_window"], rotation=(math.pi / 2, 0, 0), segments=20)
    # Flanking Stone Wing Towers of the Keep
    for side, sx in [("L", -9.6), ("R", 9.6)]:
        create_box(f"Keep_WingTower_{side}", (5.2, 6.4, 11.8), (sx, ky + 0.8, z3 + 5.9), col, mats["nordic_stone"], bevel=0.06)
        create_pitched_roof(f"Keep_WingRoof_{side}", 5.4, 6.8, 4.2, 0.5, (sx, ky + 0.8, z3 + 11.6), col, mats["shingle"])
        create_box(f"Keep_WingWin_{side}", (1.3, 0.16, 2.4), (sx, ky - 2.45, z3 + 7.2), col, mats["warm_window"])
        create_box(f"Keep_Banner_{side}", (1.4, 0.08, 4.5), (sx, ky - 2.55, z3 + 3.8), col, mats["cloth_gold"])

    # Summit Entrance Braziers
    build_brazier("Brazier_KeepTopL", (-4.2, 38.2, z3), col, mats, add_light=True, energy=360.0)
    build_brazier("Brazier_KeepTopR", (4.2, 38.2, z3), col, mats, add_light=True, energy=360.0)


# ---------------------------------------------------------------------------
# 6. Crisp Nordic Golden-Afternoon Sky, Alpine Mist & 5 Preview Cameras
# ---------------------------------------------------------------------------
def build_world_and_lighting(col, mats):
    scene = bpy.context.scene
    world = bpy.data.worlds.new("SkyrimNordic_World")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.24  # Balanced crisp sky so colors & shadows stay rich and dramatic!

    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = 'MULTIPLE_SCATTERING'
    sky.sun_disc = False                      # Let our directional golden sun control crisp shadows cleanly
    sky.sun_elevation = math.radians(16.0)
    sky.sun_rotation = math.radians(238.0)
    sky.air_density = 1.4
    sky.aerosol_density = 1.35
    sky.ozone_density = 2.4                   # Deep Nordic sapphire zenith!

    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Distant alpine mist ONLY behind the citadel around the far snowy peaks (Y > 56) so foreground stays crisp!
    mist_mat = bpy.data.materials.new("Mat_AlpineHaze")
    mnt = mist_mat.node_tree
    mnt.nodes.clear()
    mout = mnt.nodes.new("ShaderNodeOutputMaterial")
    vscat = mnt.nodes.new("ShaderNodeVolumeScatter")
    vscat.inputs["Color"].default_value = (0.72, 0.80, 0.92, 1.0)
    vscat.inputs["Density"].default_value = 0.0022
    vscat.inputs["Anisotropy"].default_value = 0.45
    mnt.links.new(vscat.outputs["Volume"], mout.inputs["Volume"])
    mist_box = create_box("Atmosphere_AlpineHaze", (260.0, 110.0, 95.0), (0.0, 108.0, 42.0), col, mist_mat)
    mist_box.display_type = 'WIRE'

    # Dramatic Low Golden Nordic Sun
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
    # 1. Iconic Whiterun Establishing Vista from South Tundra plains (clean bridge + windmill + citadel + peaks!)
    cam_hero = add_camera(
        "Cam_01_Hero_Whiterun_Vista",
        location=(-8.5, -56.0, 11.2),
        target=(0.0, 24.0, 13.5),
        lens=30.0,
        col=col,
    )
    # 2. Tier 1 Market Square & Blacksmith Forge eye-level!
    cam_market = add_camera(
        "Cam_02_Market_And_Forge",
        location=(-3.8, -8.2, 5.2),
        target=(3.8, 12.5, 6.2),
        lens=26.0,
        col=col,
    )
    # 3. Tier 2 Sacred Blossoming Tree Plaza looking up toward Jarl's Keep!
    cam_tree = add_camera(
        "Cam_03_SacredTree_Plaza",
        location=(-8.5, 16.2, 9.5),
        target=(2.5, 34.0, 13.5),
        lens=26.0,
        col=col,
    )
    # 4. Tier 3 Keep Balcony Panoramic Overlook looking South over town & valley!
    cam_keep = add_camera(
        "Cam_04_Keep_Balcony_Overlook",
        location=(5.5, 39.0, 15.2),
        target=(-2.0, -14.0, 3.0),
        lens=26.0,
        col=col,
    )
    # 5. Aerial 3/4 Overview of the Entire Fortified Citadel & Mountain Ring!
    cam_aerial = add_camera(
        "Cam_05_Aerial_City_Overview",
        location=(56.0, -48.0, 44.0),
        target=(0.0, 20.0, 8.0),
        lens=32.0,
        col=col,
    )

    bpy.context.scene.camera = cam_hero
    return [cam_hero, cam_market, cam_tree, cam_keep, cam_aerial]


def configure_render():
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 48
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.volume_bounces = 0

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = 'PNG'

    try:
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        pass
    scene.view_settings.exposure = -0.35


def main():
    clear_scene()

    col_land = make_collection("01_Tundra_Landscape_And_Mountains")
    col_walls = make_collection("02_City_Walls_And_Gate")
    col_t1 = make_collection("03_Tier1_Plains_Market_Forge_Tavern")
    col_t2 = make_collection("04_Tier2_Wind_SacredTree_MeadHall")
    col_t3 = make_collection("05_Tier3_Cloud_JarlsKeep")
    col_cam = make_collection("06_Lighting_And_Cameras")

    mats = build_materials()
    build_landscape(col_land, mats)
    build_city_walls_and_gate(col_walls, mats)
    build_tier1_plains_district(col_t1, mats)
    build_tier2_wind_district(col_t2, mats)
    build_tier3_keep(col_t3, mats)
    build_world_and_lighting(col_cam, mats)
    cameras = build_cameras(col_cam)

    configure_render()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"SAVED BLEND: {BLEND_OUT}")

    # Render crisp preview shots of all 5 cameras for visual inspection
    scene = bpy.context.scene
    scene.cycles.samples = 28
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    for cam in cameras:
        scene.camera = cam
        out_png = os.path.join(PREVIEW_DIR, f"{cam.name}.png")
        scene.render.filepath = out_png
        bpy.ops.render.render(write_still=True)
        print(f"RENDERED: {out_png}")

    # Save final .blend with Hero Vista active
    scene.camera = cameras[0]
    scene.cycles.samples = 64
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print("DONE!")


if __name__ == "__main__":
    main()
