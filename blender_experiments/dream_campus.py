"""
Dream Campus — Procedural Blender 5.3 Scene Generator (v2 — Visual Polish Pass)
Translates a bittersweet twilight campus dream into a native .blend scene:
  - Wet autumn-twilight university avenue lined with leafy arching trees & glowing streetlamps
  - Classic brick-and-limestone academic hall with an open glass-walled classroom where two desks/chairs
    sit drawn close together with open notebooks & warm wood plank flooring
  - Distant stone campus archway & glowing clock tower fading into golden-violet mist
  - Foreground: The Dreamer in a continuous sculpted wool overcoat turning back over his shoulder,
    left hand showing a subtle gleaming gold wedding band
  - Midground: Jxj in a billowing camel trench coat & flowing crimson scarf running toward him
  - 4 curated cinematic cameras + clean Collections (plus toggleable Reunion Dream-Echo)
"""

import bpy
import bmesh
import math
import random
import os
from mathutils import Vector, Euler, Matrix

random.seed(42)

# ---------------------------------------------------------------------------
# Output Paths
# ---------------------------------------------------------------------------
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BLEND_OUT = os.path.join(BASE_DIR, "dream_campus.blend")
PREVIEW_DIR = os.path.join(BASE_DIR, "previews")
os.makedirs(PREVIEW_DIR, exist_ok=True)


# ---------------------------------------------------------------------------
# Helpers: Scene Reset & Geometry Primitives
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


def add_bevel(obj, width=0.02, segments=2):
    mod = obj.modifiers.new("Bevel", 'BEVEL')
    mod.width = width
    mod.segments = segments
    mod.limit_method = 'ANGLE'
    return mod


def create_box(name, size, location, col, mat=None, rotation=(0, 0, 0), bevel=0.0):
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
    return obj


def create_cylinder(name, radius1, radius2, depth, location, col, mat=None,
                    rotation=(0, 0, 0), segments=20, smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segments,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
    )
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
    return obj


def create_uv_sphere(name, radius, location, col, mat=None, scale=(1, 1, 1),
                     rotation=(0, 0, 0), u_seg=24, v_seg=16):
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
    return obj


def create_lofted_mesh(name, profiles, col, mat, parent=None, cap_top=True, cap_bottom=False,
                       solidify=0.0, segs=32):
    """
    Create a smooth organic lofted garment/body mesh from a list of profile dicts:
    each profile = (cx, cy, cz, rx, ry, fold_amp, fold_freq)
    """
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    rings = []
    for cx, cy, cz, rx, ry, fold_amp, fold_freq in profiles:
        ring = []
        for s in range(segs):
            ang = 2.0 * math.pi * s / segs
            fold = 1.0 + fold_amp * math.sin(ang * fold_freq + 0.7)
            x = cx + math.cos(ang) * rx * fold
            y = cy + math.sin(ang) * ry * fold
            z = cz
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)

    for ir in range(len(rings) - 1):
        for s in range(segs):
            ns = (s + 1) % segs
            bm.faces.new((
                rings[ir][s],
                rings[ir][ns],
                rings[ir + 1][ns],
                rings[ir + 1][s],
            ))

    if cap_top and len(rings) > 0:
        bm.faces.new(rings[-1])
    if cap_bottom and len(rings) > 0:
        bm.faces.new(list(reversed(rings[0])))

    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_obj(obj, col)
    obj.data.materials.append(mat)
    set_smooth(obj)
    if solidify > 0:
        sol = obj.modifiers.new("Solidify", 'SOLIDIFY')
        sol.thickness = solidify
    if parent:
        obj.parent = parent
    return obj


# ---------------------------------------------------------------------------
# Procedural PBR Material Library (100% self-contained)
# ---------------------------------------------------------------------------
def new_mat(name):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (700, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (350, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat, nt, bsdf, out


def make_wall_uv_vec(nt, tc_node):
    """Maps world/object (X + Y, Z) -> 2D UV so vertical walls never stretch bricks!"""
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

    # 1. Wet Campus Road (cobblestone/asphalt + realistic puddles)
    mat, nt, bsdf, _ = new_mat("Mat_WetRoad")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1.6, 1.6, 1.6)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])

    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 42.0
    grain.inputs["Detail"].default_value = 10.0
    grain.inputs["Roughness"].default_value = 0.7
    nt.links.new(mp.outputs["Vector"], grain.inputs["Vector"])

    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 2.8
    brick.inputs["Mortar Size"].default_value = 0.025
    brick.inputs["Mortar Smooth"].default_value = 0.35
    brick.inputs["Color1"].default_value = (0.055, 0.06, 0.075, 1.0)
    brick.inputs["Color2"].default_value = (0.095, 0.098, 0.115, 1.0)
    brick.inputs["Mortar"].default_value = (0.028, 0.032, 0.04, 1.0)
    nt.links.new(mp.outputs["Vector"], brick.inputs["Vector"])

    puddle = nt.nodes.new("ShaderNodeTexNoise")
    puddle.inputs["Scale"].default_value = 0.26
    puddle.inputs["Detail"].default_value = 4.0
    puddle.inputs["Roughness"].default_value = 0.55
    nt.links.new(tc.outputs["Object"], puddle.inputs["Vector"])

    puddle_ramp = nt.nodes.new("ShaderNodeValToRGB")
    puddle_ramp.color_ramp.elements[0].position = 0.43
    puddle_ramp.color_ramp.elements[0].color = (0.035, 0.035, 0.035, 1.0)
    puddle_ramp.color_ramp.elements[1].position = 0.57
    puddle_ramp.color_ramp.elements[1].color = (0.56, 0.56, 0.56, 1.0)
    nt.links.new(puddle.outputs["Fac"], puddle_ramp.inputs["Fac"])

    mix_col = nt.nodes.new("ShaderNodeMix")
    mix_col.data_type = 'RGBA'
    mix_col.inputs["Factor"].default_value = 0.22
    nt.links.new(brick.outputs["Color"], mix_col.inputs["A"])
    nt.links.new(grain.outputs["Color"], mix_col.inputs["B"])

    nt.links.new(mix_col.outputs["Result"], bsdf.inputs["Base Color"])
    nt.links.new(puddle_ramp.outputs["Color"], bsdf.inputs["Roughness"])
    bsdf.inputs["Specular IOR Level"].default_value = 0.68
    bsdf.inputs["Coat Weight"].default_value = 0.4
    bsdf.inputs["Coat Roughness"].default_value = 0.07

    bump_mix = nt.nodes.new("ShaderNodeMath")
    bump_mix.operation = 'MULTIPLY'
    nt.links.new(grain.outputs["Fac"], bump_mix.inputs[0])
    nt.links.new(puddle_ramp.outputs["Color"], bump_mix.inputs[1])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.28
    bump.inputs["Distance"].default_value = 0.03
    nt.links.new(bump_mix.outputs["Value"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["wet_road"] = mat

    # 2. Limestone / Sidewalk Flagstone (ground XY)
    mat, nt, bsdf, _ = new_mat("Mat_Limestone")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.4
    brick.inputs["Mortar Size"].default_value = 0.015
    brick.inputs["Color1"].default_value = (0.31, 0.29, 0.27, 1.0)
    brick.inputs["Color2"].default_value = (0.25, 0.24, 0.23, 1.0)
    brick.inputs["Mortar"].default_value = (0.12, 0.12, 0.12, 1.0)
    nt.links.new(tc.outputs["Object"], brick.inputs["Vector"])

    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 9.0
    noise.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.2
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.58
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["limestone"] = mat

    # 2b. Vertical Limestone Wall (proper wall UV so masonry courses run horizontally!)
    mat, nt, bsdf, _ = new_mat("Mat_LimestoneWall")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wuv = make_wall_uv_vec(nt, tc)
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 1.8
    brick.inputs["Brick Width"].default_value = 0.75
    brick.inputs["Row Height"].default_value = 0.30
    brick.inputs["Mortar Size"].default_value = 0.018
    brick.inputs["Color1"].default_value = (0.34, 0.31, 0.28, 1.0)
    brick.inputs["Color2"].default_value = (0.28, 0.26, 0.24, 1.0)
    brick.inputs["Mortar"].default_value = (0.15, 0.14, 0.13, 1.0)
    nt.links.new(wuv, brick.inputs["Vector"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.3
    nt.links.new(brick.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.72
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["limestone_wall"] = mat

    # 3. Classic University Brick (proper wall UV -> crisp horizontal brick courses on ALL faces!)
    mat, nt, bsdf, _ = new_mat("Mat_CampusBrick")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wuv = make_wall_uv_vec(nt, tc)

    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 3.2
    brick.inputs["Brick Width"].default_value = 0.50
    brick.inputs["Row Height"].default_value = 0.18
    brick.inputs["Mortar Size"].default_value = 0.02
    brick.inputs["Color1"].default_value = (0.26, 0.09, 0.065, 1.0)
    brick.inputs["Color2"].default_value = (0.17, 0.065, 0.048, 1.0)
    brick.inputs["Mortar"].default_value = (0.32, 0.30, 0.27, 1.0)
    nt.links.new(wuv, brick.inputs["Vector"])

    # Weathering grime variation
    grime = nt.nodes.new("ShaderNodeTexNoise")
    grime.inputs["Scale"].default_value = 0.65
    grime.inputs["Detail"].default_value = 5.0
    nt.links.new(tc.outputs["Object"], grime.inputs["Vector"])

    mix_b = nt.nodes.new("ShaderNodeMix")
    mix_b.data_type = 'RGBA'
    mix_b.blend_type = 'MULTIPLY'
    mix_b.inputs["Factor"].default_value = 0.35
    nt.links.new(brick.outputs["Color"], mix_b.inputs["A"])
    nt.links.new(grime.outputs["Color"], mix_b.inputs["B"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.42
    bump.inputs["Distance"].default_value = 0.02
    nt.links.new(brick.outputs["Fac"], bump.inputs["Height"])

    nt.links.new(mix_b.outputs["Result"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.80
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["brick"] = mat

    # 4. Warm Stone Trim / Cornice
    mat, nt, bsdf, _ = new_mat("Mat_StoneTrim")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 5.0
    noise.inputs["Detail"].default_value = 6.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.35, 0.32, 0.28, 1.0)
    ramp.color_ramp.elements[1].color = (0.48, 0.44, 0.38, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.68
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.16
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["stone_trim"] = mat

    # 5. Slate Roof
    mat, nt, bsdf, _ = new_mat("Mat_SlateRoof")
    bsdf.inputs["Base Color"].default_value = (0.08, 0.10, 0.13, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.48
    mats["slate_roof"] = mat

    # 6. Clear Architectural Glass (subtle clean reflection, no white hotspot orbs!)
    mat, nt, bsdf, _ = new_mat("Mat_ClearGlass")
    bsdf.inputs["Base Color"].default_value = (0.90, 0.95, 0.99, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.03
    bsdf.inputs["IOR"].default_value = 1.45
    bsdf.inputs["Specular IOR Level"].default_value = 0.25
    bsdf.inputs["Transmission Weight"].default_value = 0.85
    bsdf.inputs["Alpha"].default_value = 0.16
    mats["clear_glass"] = mat

    # 7. Warm Glowing Upper Windows
    mat, nt, bsdf, _ = new_mat("Mat_WarmWindow")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.78, 0.45, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.15
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.68, 0.32, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 2.8
    mats["warm_window"] = mat

    # 8. Dim Blue-Lit Upper Windows
    mat, nt, bsdf, _ = new_mat("Mat_CoolWindow")
    bsdf.inputs["Base Color"].default_value = (0.16, 0.24, 0.38, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.08
    bsdf.inputs["Emission Color"].default_value = (0.30, 0.45, 0.72, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.35
    mats["cool_window"] = mat

    # 9. Dark Bronze / Wrought Iron
    mat, nt, bsdf, _ = new_mat("Mat_WroughtIron")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.045, 0.05, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.88
    bsdf.inputs["Roughness"].default_value = 0.36
    mats["wrought_iron"] = mat

    # 10. Streetlamp Warm Filament Glass
    mat, nt, bsdf, _ = new_mat("Mat_LampGlow")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.85, 0.58, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.76, 0.38, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 18.0
    mats["lamp_glow"] = mat

    # 11. Warm Wood (Desks & Chairs)
    mat, nt, bsdf, _ = new_mat("Mat_WarmWood")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (2.5, 14.0, 2.5)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 6.0
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Distortion"].default_value = 1.6
    nt.links.new(mp.outputs["Vector"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.16, 0.08, 0.035, 1.0)
    ramp.color_ramp.elements[1].color = (0.36, 0.20, 0.09, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.40
    bsdf.inputs["Coat Weight"].default_value = 0.25
    mats["warm_wood"] = mat

    # 11b. Classroom Plank Wood Floor (distinct warm oak floorboards!)
    mat, nt, bsdf, _ = new_mat("Mat_WoodFloor")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    planks = nt.nodes.new("ShaderNodeTexBrick")
    planks.inputs["Scale"].default_value = 1.6
    planks.inputs["Brick Width"].default_value = 1.4
    planks.inputs["Row Height"].default_value = 0.16
    planks.inputs["Mortar Size"].default_value = 0.008
    planks.inputs["Color1"].default_value = (0.24, 0.13, 0.06, 1.0)
    planks.inputs["Color2"].default_value = (0.17, 0.09, 0.04, 1.0)
    planks.inputs["Mortar"].default_value = (0.05, 0.025, 0.01, 1.0)
    nt.links.new(tc.outputs["Object"], planks.inputs["Vector"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.18
    nt.links.new(planks.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(planks.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.34
    bsdf.inputs["Coat Weight"].default_value = 0.30
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["wood_floor"] = mat

    # 12. Classroom Plaster Wall & Chalkboard
    mat, nt, bsdf, _ = new_mat("Mat_Plaster")
    bsdf.inputs["Base Color"].default_value = (0.72, 0.67, 0.59, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.85
    mats["plaster"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Chalkboard")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 4.5
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.04, 0.11, 0.075, 1.0)
    ramp.color_ramp.elements[1].color = (0.09, 0.17, 0.12, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.75
    mats["chalkboard"] = mat

    # 13. Paper / Ceramic Mug
    mat, nt, bsdf, _ = new_mat("Mat_Paper")
    bsdf.inputs["Base Color"].default_value = (0.93, 0.90, 0.83, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.85
    mats["paper"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Ceramic")
    bsdf.inputs["Base Color"].default_value = (0.85, 0.83, 0.78, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Coat Weight"].default_value = 0.6
    mats["ceramic"] = mat

    # 14. Campus Park Grass / Mossy Lawn
    mat, nt, bsdf, _ = new_mat("Mat_CampusLawn")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.5
    noise.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.06, 0.11, 0.04, 1.0)
    ramp.color_ramp.elements[1].color = (0.14, 0.17, 0.055, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.90
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.32
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["lawn"] = mat

    # 15. Tree Bark
    mat, nt, bsdf, _ = new_mat("Mat_Bark")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (5.0, 5.0, 1.2)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 9.0
    noise.inputs["Detail"].default_value = 10.0
    nt.links.new(mp.outputs["Vector"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.055, 0.038, 0.025, 1.0)
    ramp.color_ramp.elements[1].color = (0.13, 0.095, 0.065, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.55
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["bark"] = mat

    # 16. Autumn Foliage Palette (luminous backlit translucency!)
    foliage_defs = [
        ("foliage_gold", (0.76, 0.45, 0.06, 1.0), (0.98, 0.66, 0.14, 1.0)),
        ("foliage_amber", (0.62, 0.22, 0.04, 1.0), (0.88, 0.38, 0.07, 1.0)),
        ("foliage_crimson", (0.46, 0.065, 0.045, 1.0), (0.72, 0.14, 0.08, 1.0)),
        ("foliage_olive", (0.24, 0.29, 0.08, 1.0), (0.48, 0.44, 0.11, 1.0)),
    ]
    for key, col_a, col_b in foliage_defs:
        mat, nt, bsdf, _ = new_mat(f"Mat_{key}")
        tc = nt.nodes.new("ShaderNodeTexCoord")
        noise = nt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 4.0
        nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = col_a
        ramp.color_ramp.elements[1].color = col_b
        nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = 0.52
        bsdf.inputs["Subsurface Weight"].default_value = 0.42
        bsdf.inputs["Subsurface Scale"].default_value = 0.06
        mats[key] = mat

    # 17. Character Materials
    mat, nt, bsdf, _ = new_mat("Mat_Skin")
    bsdf.inputs["Base Color"].default_value = (0.78, 0.60, 0.49, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.44
    bsdf.inputs["Subsurface Weight"].default_value = 0.25
    bsdf.inputs["Subsurface Scale"].default_value = 0.02
    mats["skin"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_DarkHair")
    bsdf.inputs["Base Color"].default_value = (0.025, 0.02, 0.018, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.34
    bsdf.inputs["Sheen Weight"].default_value = 0.25
    mats["hair"] = mat

    # Dreamer's Coat: rich deep midnight-navy wool (low sheen so it stays deep & dramatic!)
    mat, nt, bsdf, _ = new_mat("Mat_DreamerCoat")
    bsdf.inputs["Base Color"].default_value = (0.032, 0.048, 0.088, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.84
    bsdf.inputs["Sheen Weight"].default_value = 0.18
    bsdf.inputs["Sheen Tint"].default_value = (0.35, 0.48, 0.72, 1.0)
    mats["dreamer_coat"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_DarkCloth")
    bsdf.inputs["Base Color"].default_value = (0.028, 0.032, 0.042, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.76
    mats["dark_cloth"] = mat

    # Jxj's Coat: warm luminous ivory-camel wool
    mat, nt, bsdf, _ = new_mat("Mat_JxjCoat")
    bsdf.inputs["Base Color"].default_value = (0.78, 0.66, 0.52, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.72
    bsdf.inputs["Sheen Weight"].default_value = 0.35
    mats["jxj_coat"] = mat

    # Jxj's Scarf: vivid autumn crimson-rose
    mat, nt, bsdf, _ = new_mat("Mat_JxjScarf")
    bsdf.inputs["Base Color"].default_value = (0.62, 0.09, 0.12, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.68
    bsdf.inputs["Sheen Weight"].default_value = 0.45
    mats["jxj_scarf"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_JxjDress")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.06, 0.10, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.68
    mats["jxj_dress"] = mat

    # Gleaming Gold Wedding Band ("da ich schon kekkon shimasu")
    mat, nt, bsdf, _ = new_mat("Mat_GoldRing")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.81, 0.28, 1.0)
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.08
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.82, 0.34, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.85
    mats["gold_ring"] = mat

    # Translucent Dream Echo
    mat, nt, bsdf, _ = new_mat("Mat_DreamEcho")
    bsdf.inputs["Base Color"].default_value = (0.90, 0.78, 0.60, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.22
    bsdf.inputs["Alpha"].default_value = 0.35
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.78, 0.48, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 1.2
    mats["dream_echo"] = mat

    return mats


# ---------------------------------------------------------------------------
# 1. Environment: Wet Campus Road, Curbs, Sidewalks, Park Lawn & Wall
# ---------------------------------------------------------------------------
def build_environment(col, mats):
    road_mesh = bpy.data.meshes.new("Campus_Road")
    bm = bmesh.new()
    nx, ny = 18, 90
    verts_grid = []
    for iy in range(ny + 1):
        y = -18.0 + (108.0 * iy / ny)
        row = []
        for ix in range(nx + 1):
            x = -3.4 + (6.8 * ix / nx)
            crown = 0.042 * (1.0 - (x / 3.4) ** 2)
            z = crown + 0.007 * math.sin(y * 0.22) * math.cos(x * 0.6)
            row.append(bm.verts.new((x, y, z)))
        verts_grid.append(row)
    for iy in range(ny):
        for ix in range(nx):
            bm.faces.new((
                verts_grid[iy][ix],
                verts_grid[iy][ix + 1],
                verts_grid[iy + 1][ix + 1],
                verts_grid[iy + 1][ix],
            ))
    bm.to_mesh(road_mesh)
    bm.free()
    road = bpy.data.objects.new("Campus_Road", road_mesh)
    link_obj(road, col)
    road.data.materials.append(mats["wet_road"])
    set_smooth(road)

    for side, sx in [("Left", -3.55), ("Right", 3.55)]:
        create_box(f"Curb_{side}", (0.32, 108.0, 0.18), (sx, 36.0, 0.07), col, mats["stone_trim"], bevel=0.025)

    create_box("Sidewalk_Left", (3.0, 108.0, 0.16), (-5.15, 36.0, 0.06), col, mats["limestone"], bevel=0.01)
    create_box("Sidewalk_Right", (2.8, 108.0, 0.16), (5.05, 36.0, 0.06), col, mats["limestone"], bevel=0.01)

    ground_mesh = bpy.data.meshes.new("Campus_Ground")
    bm = bmesh.new()
    gx, gy = 30, 42
    grid = []
    for iy in range(gy + 1):
        y = -25.0 + (135.0 * iy / gy)
        row = []
        for ix in range(gx + 1):
            x = -45.0 + (95.0 * ix / gx)
            if x > 7.0:
                z = 0.08 + 0.50 * math.sin((x - 7.0) * 0.12) * math.cos(y * 0.07) + 0.02 * (x - 7.0)
            else:
                z = -0.05
            row.append(bm.verts.new((x, y, z)))
        grid.append(row)
    for iy in range(gy):
        for ix in range(gx):
            bm.faces.new((
                grid[iy][ix],
                grid[iy][ix + 1],
                grid[iy + 1][ix + 1],
                grid[iy + 1][ix],
            ))
    bm.to_mesh(ground_mesh)
    bm.free()
    ground = bpy.data.objects.new("Campus_Ground", ground_mesh)
    link_obj(ground, col)
    ground.data.materials.append(mats["lawn"])
    set_smooth(ground)

    # Low Limestone Park Wall (using horizontal-course vertical limestone shader!)
    create_box("ParkWall_Base", (0.42, 82.0, 0.85), (6.65, 32.0, 0.52), col, mats["limestone_wall"], bevel=0.02)
    create_box("ParkWall_Cap", (0.52, 82.0, 0.10), (6.65, 32.0, 0.98), col, mats["stone_trim"], bevel=0.015)
    for py in range(-8, 72, 8):
        create_box(f"ParkPillar_{py}", (0.62, 0.62, 1.25), (6.65, float(py), 0.72), col, mats["stone_trim"], bevel=0.02)
        create_box(f"ParkPillarCap_{py}", (0.72, 0.72, 0.12), (6.65, float(py), 1.38), col, mats["stone_trim"], bevel=0.02)


# ---------------------------------------------------------------------------
# 2. Architecture: Academic Hall, Dream Classroom, Distant Stone Gate & Clock Tower
# ---------------------------------------------------------------------------
def build_architecture(col, classroom_col, mats):
    create_box("Hall_Plinth", (10.6, 52.4, 0.55), (-11.8, 18.0, 0.28), col, mats["stone_trim"], bevel=0.02)
    create_box("Hall_GF_South", (0.5, 9.2, 4.2), (-6.85, -3.4, 2.6), col, mats["brick"])
    create_box("Hall_GF_North", (0.5, 29.2, 4.2), (-6.85, 29.4, 2.6), col, mats["brick"])
    create_box("Hall_BackWall", (0.5, 52.0, 12.2), (-16.8, 18.0, 6.6), col, mats["brick"])
    create_box("Hall_SouthEnd", (10.4, 0.5, 12.2), (-11.8, -7.8, 6.6), col, mats["brick"])
    create_box("Hall_NorthEnd", (10.4, 0.5, 12.2), (-11.8, 43.8, 6.6), col, mats["brick"])
    create_box("Hall_UpperFacade", (0.55, 52.0, 8.0), (-6.85, 18.0, 8.7), col, mats["brick"])

    create_box("Hall_Cornice_Mid", (0.78, 52.4, 0.28), (-6.8, 18.0, 4.72), col, mats["stone_trim"], bevel=0.02)
    create_box("Hall_Cornice_Upper", (0.78, 52.4, 0.24), (-6.8, 18.0, 8.65), col, mats["stone_trim"], bevel=0.02)
    create_box("Hall_Cornice_Top", (0.95, 52.8, 0.42), (-6.75, 18.0, 12.65), col, mats["stone_trim"], bevel=0.02)

    roof_mesh = bpy.data.meshes.new("Hall_Roof")
    bm = bmesh.new()
    y0, y1 = -8.4, 44.4
    x_front, x_mid, x_back = -6.2, -11.8, -17.4
    z_eave, z_ridge = 12.75, 16.4
    v0 = bm.verts.new((x_front, y0, z_eave))
    v1 = bm.verts.new((x_front, y1, z_eave))
    v2 = bm.verts.new((x_mid, y1, z_ridge))
    v3 = bm.verts.new((x_mid, y0, z_ridge))
    v4 = bm.verts.new((x_back, y0, z_eave))
    v5 = bm.verts.new((x_back, y1, z_eave))
    bm.faces.new((v0, v1, v2, v3))
    bm.faces.new((v3, v2, v5, v4))
    bm.faces.new((v0, v3, v4))
    bm.faces.new((v1, v5, v2))
    bm.to_mesh(roof_mesh)
    bm.free()
    roof_obj = bpy.data.objects.new("Hall_Roof", roof_mesh)
    link_obj(roof_obj, col)
    roof_obj.data.materials.append(mats["slate_roof"])

    warm_pattern = {2, 6, 10, 14, 18, 26, 34}
    for floor_idx, wz in enumerate([6.6, 10.5]):
        for wy in range(-4, 42, 4):
            is_warm = ((wy + floor_idx * 4) % 12 in (0, 4)) or (wy in warm_pattern and floor_idx == 0)
            w_mat = mats["warm_window"] if is_warm else mats["cool_window"]
            create_box(f"WinSill_{floor_idx}_{wy}", (0.35, 1.75, 0.14), (-6.55, wy, wz - 1.05), col, mats["stone_trim"])
            create_box(f"WinLintel_{floor_idx}_{wy}", (0.35, 1.85, 0.22), (-6.55, wy, wz + 1.08), col, mats["stone_trim"])
            create_box(f"WinFrame_{floor_idx}_{wy}", (0.16, 1.56, 2.02), (-6.56, wy, wz), col, mats["wrought_iron"])
            create_box(f"WinGlass_{floor_idx}_{wy}", (0.08, 1.40, 1.86), (-6.52, wy, wz), col, w_mat)
            create_box(f"WinMulV_{floor_idx}_{wy}", (0.12, 0.06, 1.88), (-6.50, wy, wz), col, mats["wrought_iron"])
            create_box(f"WinMulH_{floor_idx}_{wy}", (0.12, 1.42, 0.06), (-6.50, wy, wz + 0.15), col, mats["wrought_iron"])

    for wy in range(18, 42, 4):
        w_mat = mats["warm_window"] if wy in (18, 22, 30) else mats["cool_window"]
        create_box(f"GFWinSill_{wy}", (0.35, 1.75, 0.14), (-6.55, wy, 1.5), col, mats["stone_trim"])
        create_box(f"GFWinLintel_{wy}", (0.35, 1.85, 0.22), (-6.55, wy, 3.65), col, mats["stone_trim"])
        create_box(f"GFWinFrame_{wy}", (0.16, 1.56, 2.02), (-6.56, wy, 2.55), col, mats["wrought_iron"])
        create_box(f"GFWinGlass_{wy}", (0.08, 1.40, 1.86), (-6.52, wy, 2.55), col, w_mat)

    create_box("Portico_Steps1", (1.2, 4.2, 0.18), (-6.0, -3.4, 0.22), col, mats["stone_trim"], bevel=0.01)
    create_box("Portico_Steps2", (0.8, 3.8, 0.18), (-6.2, -3.4, 0.38), col, mats["stone_trim"], bevel=0.01)
    create_box("Portico_Canopy", (1.5, 4.6, 0.32), (-5.95, -3.4, 4.3), col, mats["stone_trim"], bevel=0.02)
    for cy in (-5.1, -1.7):
        create_cylinder(f"Portico_Col_{cy}", 0.20, 0.18, 3.7, (-5.5, cy, 2.3), col, mats["stone_trim"])

    # ------------------------------------------------------------------
    # DREAM CLASSROOM PAVILION (Rich wood plank floor, chalkboard, two chairs drawn close!)
    # ------------------------------------------------------------------
    create_box("Classroom_Floor", (8.2, 14.0, 0.16), (-10.8, 8.0, 0.45), classroom_col, mats["wood_floor"])
    create_box("Classroom_Ceiling", (8.2, 14.0, 0.2), (-10.8, 8.0, 4.55), classroom_col, mats["plaster"])
    create_box("Classroom_Wall_South", (8.2, 0.25, 4.2), (-10.8, 1.2, 2.5), classroom_col, mats["plaster"])
    create_box("Classroom_Wall_North", (8.2, 0.25, 4.2), (-10.8, 14.8, 2.5), classroom_col, mats["plaster"])
    create_box("Classroom_Wall_Back", (0.25, 14.0, 4.2), (-14.7, 8.0, 2.5), classroom_col, mats["plaster"])

    create_box("ClassWindow_BaseSill", (0.4, 13.6, 0.55), (-6.8, 8.0, 0.80), classroom_col, mats["stone_trim"])
    for my in [1.4, 3.6, 5.8, 8.0, 10.2, 12.4, 14.6]:
        create_box(f"ClassMullion_{my}", (0.14, 0.10, 3.55), (-6.8, my, 2.82), classroom_col, mats["wrought_iron"])
    create_box("ClassTransom", (0.14, 13.6, 0.10), (-6.8, 8.0, 3.65), classroom_col, mats["wrought_iron"])
    create_box("ClassGlass_S", (0.03, 6.4, 3.45), (-6.8, 4.6, 2.8), classroom_col, mats["clear_glass"])
    create_box("ClassGlass_N", (0.03, 4.4, 3.45), (-6.8, 12.4, 2.8), classroom_col, mats["clear_glass"])

    create_box("Chalkboard_Frame", (4.6, 0.10, 1.55), (-10.5, 14.62, 2.15), classroom_col, mats["warm_wood"], bevel=0.01)
    create_box("Chalkboard_Surface", (4.35, 0.06, 1.35), (-10.5, 14.59, 2.15), classroom_col, mats["chalkboard"])
    create_box("Chalkboard_Ledge", (4.6, 0.18, 0.06), (-10.5, 14.52, 1.38), classroom_col, mats["warm_wood"])
    create_box("Lectern_Base", (0.7, 0.55, 1.05), (-11.2, 13.4, 1.05), classroom_col, mats["warm_wood"], bevel=0.01)

    def make_desk_and_chair(tag, dx, dy, yaw=0.0, chair_offset=(0.0, -0.58), chair_yaw=0.0,
                            add_notebook=False, add_mug=False):
        z0 = 0.53
        desk_root = bpy.data.objects.new(f"DeskGroup_{tag}", None)
        desk_root.location = Vector((dx, dy, z0))
        desk_root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
        link_obj(desk_root, classroom_col)

        top = create_box(f"DeskTop_{tag}", (1.12, 0.58, 0.045), (0, 0, 0.74), classroom_col, mats["warm_wood"], bevel=0.008)
        top.parent = desk_root
        # Under-desk shelf
        shelf = create_box(f"DeskShelf_{tag}", (0.98, 0.42, 0.025), (0, 0.02, 0.60), classroom_col, mats["warm_wood"])
        shelf.parent = desk_root
        for lx in (-0.49, 0.49):
            for ly in (-0.22, 0.22):
                leg = create_cylinder(f"DeskLeg_{tag}_{lx}_{ly}", 0.017, 0.017, 0.72, (lx, ly, 0.36), classroom_col, mats["wrought_iron"], segments=10)
                leg.parent = desk_root

        ch_root = bpy.data.objects.new(f"ChairGroup_{tag}", None)
        ch_root.location = Vector((dx + chair_offset[0], dy + chair_offset[1], z0))
        ch_root.rotation_euler = Euler((0, 0, yaw + chair_yaw), 'XYZ')
        link_obj(ch_root, classroom_col)

        seat = create_box(f"ChairSeat_{tag}", (0.44, 0.42, 0.032), (0, 0, 0.45), classroom_col, mats["warm_wood"], bevel=0.012)
        seat.parent = ch_root
        # Refined slatted backrest with metal side uprights (much more realistic than a flat block!)
        for bx in (-0.18, 0.18):
            post = create_cylinder(f"ChairPost_{tag}_{bx}", 0.013, 0.013, 0.45, (bx, -0.20, 0.67), classroom_col, mats["wrought_iron"], rotation=(-0.10, 0, 0), segments=8)
            post.parent = ch_root
        back_upper = create_box(f"ChairBackU_{tag}", (0.42, 0.028, 0.16), (0, -0.22, 0.80), classroom_col, mats["warm_wood"], rotation=(-0.10, 0, 0), bevel=0.01)
        back_lower = create_box(f"ChairBackL_{tag}", (0.42, 0.028, 0.11), (0, -0.20, 0.62), classroom_col, mats["warm_wood"], rotation=(-0.10, 0, 0), bevel=0.01)
        back_upper.parent = ch_root
        back_lower.parent = ch_root
        for lx in (-0.19, 0.19):
            for ly in (-0.18, 0.18):
                cleg = create_cylinder(f"ChairLeg_{tag}_{lx}_{ly}", 0.014, 0.014, 0.45, (lx, ly, 0.225), classroom_col, mats["wrought_iron"], segments=8)
                cleg.parent = ch_root

        if add_notebook:
            # Open two-page notebook + pen!
            nb_l = create_box(f"NotebookL_{tag}", (0.16, 0.22, 0.014), (-0.01, -0.02, 0.772), classroom_col, mats["paper"], rotation=(0, -0.04, 0.14))
            nb_r = create_box(f"NotebookR_{tag}", (0.16, 0.22, 0.014), (0.15, 0.00, 0.772), classroom_col, mats["paper"], rotation=(0, 0.04, 0.14))
            pen = create_cylinder(f"Pen_{tag}", 0.004, 0.003, 0.15, (0.28, -0.04, 0.77), classroom_col, mats["wrought_iron"], rotation=(math.pi / 2, 0, 0.5), segments=8)
            for p in (nb_l, nb_r, pen):
                p.parent = desk_root
        if add_mug:
            mug = create_cylinder(f"Mug_{tag}", 0.036, 0.038, 0.09, (-0.34, 0.12, 0.81), classroom_col, mats["ceramic"], segments=16)
            mug.parent = desk_root

    for row_y in [4.2, 7.2, 10.2]:
        for col_x in [-12.6, -10.8]:
            make_desk_and_chair(f"R_{row_y}_{col_x}", col_x, row_y, yaw=0.0, add_notebook=(row_y == 7.2))

    make_desk_and_chair("Win_Front", -8.6, 10.6, yaw=0.0)
    # THE TWO SPECIAL DESKS/CHAIRS DRAWN CLOSE TOGETHER ("sitting nebeneinander, immer closer")
    make_desk_and_chair("DreamPair_A", -8.98, 6.85, yaw=-0.05, chair_offset=(0.20, -0.50), chair_yaw=0.22, add_notebook=True, add_mug=True)
    make_desk_and_chair("DreamPair_B", -7.84, 6.92, yaw=0.07, chair_offset=(-0.22, -0.50), chair_yaw=-0.24, add_notebook=True)

    # Classroom Pendant Lamps (small realistic bulbs so no giant orb reflections!)
    for ly in [4.5, 8.0, 11.5]:
        for lx in [-11.5, -8.5]:
            create_cylinder(f"PendantCord_{lx}_{ly}", 0.01, 0.01, 0.9, (lx, ly, 4.0), classroom_col, mats["wrought_iron"], segments=8)
            create_cylinder(f"PendantShade_{lx}_{ly}", 0.24, 0.08, 0.18, (lx, ly, 3.5), classroom_col, mats["wrought_iron"], segments=18)
            create_uv_sphere(f"PendantBulb_{lx}_{ly}", 0.045, (lx, ly, 3.43), classroom_col, mats["lamp_glow"], u_seg=12, v_seg=8)

    for idx, (lx, ly, energy) in enumerate([(-8.4, 6.9, 280.0), (-10.8, 9.8, 170.0), (-9.2, 4.2, 140.0)]):
        ldata = bpy.data.lights.new(f"Classroom_Light_{idx}", type='POINT')
        ldata.energy = energy
        ldata.color = (1.0, 0.72, 0.38)
        ldata.shadow_soft_size = 0.14  # small crisp soft-size so glass doesn't show giant white balls!
        lobj = bpy.data.objects.new(f"Classroom_Light_{idx}", ldata)
        lobj.location = Vector((lx, ly, 3.3))
        link_obj(lobj, classroom_col)

    # ------------------------------------------------------------------
    # Distant Stone Campus Gateway Arch & Clock Tower on the Focal Horizon!
    # ------------------------------------------------------------------
    gy = 52.0
    for side, gx in [("L", -3.9), ("R", 3.9)]:
        create_box(f"CampusGate_Pillar_{side}", (1.3, 1.3, 6.2), (gx, gy, 3.1), col, mats["limestone_wall"], bevel=0.04)
        create_box(f"CampusGate_Cap_{side}", (1.55, 1.55, 0.35), (gx, gy, 6.35), col, mats["stone_trim"], bevel=0.03)
    # Stone arch beam spanning the campus road
    create_box("CampusGate_Lintel", (9.4, 1.1, 1.2), (0.0, gy, 6.8), col, mats["stone_trim"], bevel=0.04)
    create_box("CampusGate_Pediment", (9.8, 1.4, 0.45), (0.0, gy, 7.6), col, mats["stone_trim"], bevel=0.03)

    # Iconic Campus Clock Tower framed gracefully to the right of the misty stone archway!
    tx, ty = 6.2, 64.0
    create_box("ClockTower_Base", (5.4, 5.4, 19.0), (tx, ty, 9.5), col, mats["brick"], bevel=0.05)
    create_box("ClockTower_Trim1", (5.9, 5.9, 0.5), (tx, ty, 19.0), col, mats["stone_trim"])
    create_box("ClockTower_Belfry", (4.6, 4.6, 5.8), (tx, ty, 22.0), col, mats["stone_trim"])
    create_cylinder("ClockFace_Rim", 1.35, 1.35, 0.22, (tx, ty - 2.32, 21.8), col, mats["wrought_iron"], rotation=(math.pi / 2, 0, 0))
    create_cylinder("ClockFace_Glow", 1.18, 1.18, 0.14, (tx, ty - 2.38, 21.8), col, mats["warm_window"], rotation=(math.pi / 2, 0, 0))
    create_cylinder("ClockTower_Spire", 3.4, 0.06, 9.8, (tx, ty, 29.8), col, mats["slate_roof"], rotation=(0, 0, math.pi / 4), segments=4, smooth=False)

    # Distant background buildings framing the avenue (with properly mapped brick!)
    create_box("FarHall_Left", (10.0, 26.0, 14.0), (-12.5, 62.0, 7.0), col, mats["brick"])
    create_box("FarHall_Right", (9.0, 24.0, 11.5), (15.5, 42.0, 5.75), col, mats["brick"])


# ---------------------------------------------------------------------------
# 3. Realistic Leafy Procedural Autumn Trees (Individual Leaf Cards!)
# ---------------------------------------------------------------------------
def build_tree(name, location, height, seed, col, mats):
    rng = random.Random(seed)
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    link_obj(root, col)

    bm_trunk = bmesh.new()

    def add_branch_segment(p0, p1, r0, r1, segs=8):
        vec = p1 - p0
        if vec.length < 0.05:
            return
        z_axis = vec.normalized()
        up = Vector((0, 0, 1)) if abs(z_axis.z) < 0.95 else Vector((1, 0, 0))
        x_axis = up.cross(z_axis).normalized()
        y_axis = z_axis.cross(x_axis).normalized()

        ring0, ring1 = [], []
        for i in range(segs):
            ang = 2.0 * math.pi * i / segs
            ca, sa = math.cos(ang), math.sin(ang)
            ring0.append(bm_trunk.verts.new(p0 + (x_axis * ca + y_axis * sa) * r0))
            ring1.append(bm_trunk.verts.new(p1 + (x_axis * ca + y_axis * sa) * r1))
        for i in range(segs):
            ni = (i + 1) % segs
            bm_trunk.faces.new((ring0[i], ring0[ni], ring1[ni], ring1[i]))

    p_cur = Vector((0, 0, 0))
    trunk_h = height * 0.44
    r_base = height * 0.032
    lean_x = rng.uniform(-0.22, 0.22)
    lean_y = rng.uniform(-0.18, 0.18)
    for s in range(4):
        t0, t1 = s / 4.0, (s + 1) / 4.0
        p_next = Vector((lean_x * t1 * 1.3, lean_y * t1 * 1.3, trunk_h * t1))
        add_branch_segment(p_cur, p_next, r_base * (1.0 - 0.38 * t0), r_base * (1.0 - 0.38 * t1), segs=10)
        p_cur = p_next

    twig_tips = []
    num_limbs = rng.randint(6, 8)
    for i in range(num_limbs):
        az = (2.0 * math.pi * i / num_limbs) + rng.uniform(-0.25, 0.25)
        elev = rng.uniform(0.50, 0.92)
        limb_len = height * rng.uniform(0.30, 0.44)
        mid = p_cur + Vector((
            math.cos(az) * limb_len * 0.55,
            math.sin(az) * limb_len * 0.55,
            math.sin(elev) * limb_len * 0.55,
        ))
        end = mid + Vector((
            math.cos(az) * limb_len * 0.62,
            math.sin(az) * limb_len * 0.62,
            math.sin(elev * 0.72) * limb_len * 0.48,
        ))
        add_branch_segment(p_cur, mid, r_base * 0.44, r_base * 0.25, segs=7)
        add_branch_segment(mid, end, r_base * 0.25, r_base * 0.10, segs=6)
        twig_tips.append((end, rng.uniform(1.1, 1.65)))
        for _ in range(3):
            sub_az = az + rng.uniform(-0.85, 0.85)
            sub_end = mid + Vector((
                math.cos(sub_az) * limb_len * 0.46,
                math.sin(sub_az) * limb_len * 0.46,
                rng.uniform(0.55, 1.5),
            ))
            add_branch_segment(mid, sub_end, r_base * 0.18, r_base * 0.06, segs=5)
            twig_tips.append((sub_end, rng.uniform(0.95, 1.45)))

    twig_tips.append((p_cur + Vector((0, 0, height * 0.46)), 1.6))

    trunk_mesh = bpy.data.meshes.new(f"{name}_Trunk")
    bm_trunk.to_mesh(trunk_mesh)
    bm_trunk.free()
    trunk_obj = bpy.data.objects.new(f"{name}_Trunk", trunk_mesh)
    trunk_obj.parent = root
    link_obj(trunk_obj, col)
    trunk_obj.data.materials.append(mats["bark"])
    set_smooth(trunk_obj)

    # Airy, realistic autumn canopy built from hundreds of delicate diamond/leaf quads!
    leaf_shape = [
        Vector((0.0, -0.14, 0.0)),
        Vector((-0.095, -0.02, 0.025)),
        Vector((0.0, 0.16, 0.01)),
        Vector((0.095, -0.02, 0.025)),
    ]
    palette = [mats["foliage_gold"], mats["foliage_amber"], mats["foliage_crimson"], mats["foliage_olive"]]
    mat_a = palette[seed % len(palette)]
    mat_b = palette[(seed + 1) % len(palette)]

    bm_a, bm_b = bmesh.new(), bmesh.new()
    for center, rad in twig_tips:
        # Scatter ~48 individual angled leaf cards per twig cluster -> ~1,200 crisp leaves per tree!
        for li in range(48):
            # Random point in flattened ellipsoid around twig tip
            u = rng.uniform(0, 2 * math.pi)
            cos_p = rng.uniform(-1, 1)
            sin_p = math.sqrt(max(0.0, 1.0 - cos_p * cos_p))
            rr = rad * (rng.random() ** 0.45)
            pos = center + Vector((
                rr * sin_p * math.cos(u),
                rr * sin_p * math.sin(u),
                rr * cos_p * 0.68,
            ))
            rot = Euler((rng.uniform(-1.1, 1.1), rng.uniform(-1.1, 1.1), rng.uniform(0, 6.28)))
            sc = rng.uniform(0.85, 1.65)
            xf = Matrix.Translation(pos) @ rot.to_matrix().to_4x4() @ Matrix.Scale(sc, 4)
            target_bm = bm_a if (li % 3 != 0) else bm_b
            vs = [target_bm.verts.new(xf @ p) for p in leaf_shape]
            target_bm.faces.new(vs)

    for suffix, target_bm, fmat in [("LeavesA", bm_a, mat_a), ("LeavesB", bm_b, mat_b)]:
        fm = bpy.data.meshes.new(f"{name}_{suffix}")
        target_bm.to_mesh(fm)
        target_bm.free()
        fo = bpy.data.objects.new(f"{name}_{suffix}", fm)
        fo.parent = root
        link_obj(fo, col)
        fo.data.materials.append(fmat)


def build_foliage_and_leaves(col, mats):
    right_trees = [
        (5.7, -3.2, 9.5, 101),
        (5.8, 7.8, 10.6, 102),
        (5.7, 18.0, 10.0, 103),
        (5.9, 28.0, 10.8, 104),
        (5.8, 38.5, 9.8, 105),
        (6.0, 48.0, 10.4, 106),
        (12.5, 5.0, 11.4, 201),
        (14.0, 16.0, 12.0, 202),
        (11.5, 25.0, 10.8, 203),
        (15.5, 35.0, 11.8, 204),
    ]
    left_trees = [
        (-5.2, 17.5, 9.8, 301),
        (-5.3, 27.5, 10.5, 302),
        (-5.2, 38.0, 10.0, 303),
        (-5.4, 48.5, 10.6, 304),
    ]
    for idx, (tx, ty, th, sd) in enumerate(right_trees + left_trees):
        build_tree(f"CampusTree_{idx:02d}", (tx, ty, 0.05), th, sd, col, mats)

    # Ground + gently drifting autumn leaves
    pts = [
        (0.0, -0.065, 0.004),
        (-0.042, -0.015, 0.012),
        (-0.032, 0.035, 0.007),
        (0.0, 0.075, 0.015),
        (0.032, 0.035, 0.007),
        (0.042, -0.015, 0.012),
    ]
    leaf_mats = [mats["foliage_gold"], mats["foliage_amber"], mats["foliage_crimson"]]
    batches = [bmesh.new() for _ in range(3)]
    for i in range(460):
        if i % 3 == 0:
            lx = random.choice([-1, 1]) * random.uniform(2.2, 4.5)
        else:
            lx = random.uniform(-3.3, 3.3)
        ly = random.uniform(-2.0, 42.0)
        lz = 0.035 if abs(lx) < 3.4 else 0.165
        rot = Euler((random.uniform(-0.1, 0.1), random.uniform(-0.1, 0.1), random.uniform(0, 6.28)))
        sc = random.uniform(0.75, 1.55)
        xf = Matrix.Translation((lx, ly, lz)) @ rot.to_matrix().to_4x4() @ Matrix.Scale(sc, 4)
        bm_t = batches[i % 3]
        bm_t.faces.new([bm_t.verts.new(xf @ Vector(p)) for p in pts])

    # Mid-air drifting leaves (avoid blocking foreground camera lens at Y < 3.5!)
    for i in range(60):
        lx = random.uniform(-2.4, 3.0)
        ly = random.uniform(4.8, 18.0)
        lz = random.uniform(0.45, 3.8)
        rot = Euler((random.uniform(0, 6.28), random.uniform(0, 6.28), random.uniform(0, 6.28)))
        sc = random.uniform(0.8, 1.35)
        xf = Matrix.Translation((lx, ly, lz)) @ rot.to_matrix().to_4x4() @ Matrix.Scale(sc, 4)
        bm_t = batches[i % 3]
        bm_t.faces.new([bm_t.verts.new(xf @ Vector(p)) for p in pts])

    for idx, bm_t in enumerate(batches):
        m = bpy.data.meshes.new(f"AutumnLeaves_Batch_{idx}")
        bm_t.to_mesh(m)
        bm_t.free()
        o = bpy.data.objects.new(f"AutumnLeaves_Batch_{idx}", m)
        link_obj(o, col)
        o.data.materials.append(leaf_mats[idx])


# ---------------------------------------------------------------------------
# 4. Props: Ornate Streetlamps & Campus Benches
# ---------------------------------------------------------------------------
def build_streetlamp(name, location, col, mats, add_light=True):
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    link_obj(root, col)

    parts = [
        create_cylinder(f"{name}_Base", 0.22, 0.16, 0.55, (0, 0, 0.28), col, mats["wrought_iron"], segments=12),
        create_cylinder(f"{name}_Collar", 0.14, 0.08, 0.35, (0, 0, 0.72), col, mats["wrought_iron"], segments=12),
        create_cylinder(f"{name}_Pole", 0.075, 0.055, 3.55, (0, 0, 2.65), col, mats["wrought_iron"], segments=12),
        create_cylinder(f"{name}_Neck", 0.14, 0.18, 0.12, (0, 0, 4.42), col, mats["wrought_iron"], segments=8),
        create_uv_sphere(f"{name}_Globe", 0.21, (0, 0, 4.68), col, mats["lamp_glow"], scale=(0.9, 0.9, 1.15), u_seg=14, v_seg=10),
        create_cylinder(f"{name}_Cap", 0.28, 0.04, 0.26, (0, 0, 5.02), col, mats["wrought_iron"], segments=8),
    ]
    for p in parts:
        p.parent = root

    if add_light:
        ldata = bpy.data.lights.new(f"{name}_PointLight", type='POINT')
        ldata.energy = 420.0
        ldata.color = (1.0, 0.72, 0.36)
        ldata.shadow_soft_size = 0.28
        lobj = bpy.data.objects.new(f"{name}_PointLight", ldata)
        lobj.location = Vector((0, 0, 4.65))
        lobj.parent = root
        link_obj(lobj, col)


def build_bench(name, location, yaw, col, mats):
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
    link_obj(root, col)

    for i in range(4):
        slat = create_box(f"{name}_Seat_{i}", (1.65, 0.095, 0.03), (0, -0.16 + i * 0.11, 0.46), col, mats["warm_wood"], bevel=0.006)
        slat.parent = root
    for i in range(3):
        bslat = create_box(f"{name}_Back_{i}", (1.65, 0.03, 0.095), (0, -0.24 - i * 0.025, 0.62 + i * 0.115), col, mats["warm_wood"], rotation=(-0.18, 0, 0), bevel=0.006)
        bslat.parent = root
    for lx in (-0.72, 0.72):
        leg_f = create_box(f"{name}_LegF_{lx}", (0.05, 0.06, 0.46), (lx, 0.16, 0.23), col, mats["wrought_iron"])
        leg_b = create_box(f"{name}_LegB_{lx}", (0.05, 0.06, 0.88), (lx, -0.22, 0.44), col, mats["wrought_iron"])
        arm = create_box(f"{name}_Arm_{lx}", (0.06, 0.46, 0.04), (lx, -0.02, 0.64), col, mats["wrought_iron"], bevel=0.008)
        for p in (leg_f, leg_b, arm):
            p.parent = root


def build_props(col, mats):
    lamp_positions = [
        (-4.0, 0.5, True),
        (4.0, 4.5, True),
        (-4.0, 12.5, True),
        (4.0, 16.5, True),
        (-4.0, 24.5, True),
        (4.0, 28.5, True),
        (-4.0, 36.5, False),
        (4.0, 40.5, False),
        (-4.0, 48.5, False),
    ]
    for idx, (lx, ly, lit) in enumerate(lamp_positions):
        build_streetlamp(f"Streetlamp_{idx:02d}", (lx, ly, 0.14), col, mats, add_light=lit)

    build_bench("Bench_01", (5.4, 2.0, 0.14), -math.pi / 2, col, mats)
    build_bench("Bench_02", (5.4, 13.5, 0.14), -math.pi / 2, col, mats)
    build_bench("Bench_03", (5.4, 25.0, 0.14), -math.pi / 2, col, mats)


# ---------------------------------------------------------------------------
# 5. Sculpted Continuous-Silhouette Characters (No Waist Gaps!)
# ---------------------------------------------------------------------------
def add_limb(name, p0, p1, r0, r1, col, mat, parent=None):
    p0, p1 = Vector(p0), Vector(p1)
    vec = p1 - p0
    mid = (p0 + p1) * 0.5
    obj = create_cylinder(name, r0, r1, vec.length, mid, col, mat, segments=18, smooth=True)
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(vec.normalized())
    if parent:
        obj.parent = parent
    j0 = create_uv_sphere(f"{name}_J0", r0 * 0.99, p0, col, mat, u_seg=14, v_seg=10)
    j1 = create_uv_sphere(f"{name}_J1", r1 * 0.99, p1, col, mat, u_seg=14, v_seg=10)
    if parent:
        j0.parent = parent
        j1.parent = parent
    return obj


def build_dreamer_figure(col, mats):
    """
    The Dreamer (male, ~1.78m) at foreground-right-of-center (X=+0.85? Wait: foreground-left X=-1.20, Y=2.85):
    Single seamless tailored midnight-navy wool overcoat from shoulders to knee hem!
    Pausing mid-departure, turning back over his shoulder toward Jxj.
    Left hand clearly visible at his side with a gleaming gold wedding ring!
    """
    root = bpy.data.objects.new("Character_Dreamer", None)
    root.location = Vector((-1.22, 2.85, 0.04))
    # Facing mostly away (-Y) and angled slightly inward so he stands on left third turning right/back
    root.rotation_euler = Euler((0, 0, math.radians(156)), 'XYZ')
    link_obj(root, col)

    # Legs (natural contrapposto pause)
    add_limb("D_LegL_Up", (-0.11, 0.02, 0.88), (-0.12, 0.14, 0.48), 0.082, 0.060, col, mats["dark_cloth"], root)
    add_limb("D_LegL_Lo", (-0.12, 0.14, 0.48), (-0.12, 0.18, 0.08), 0.058, 0.044, col, mats["dark_cloth"], root)
    add_limb("D_LegR_Up", (0.11, -0.02, 0.88), (0.12, -0.07, 0.48), 0.082, 0.060, col, mats["dark_cloth"], root)
    add_limb("D_LegR_Lo", (0.12, -0.07, 0.48), (0.11, -0.13, 0.08), 0.058, 0.044, col, mats["dark_cloth"], root)

    for tag, sx, sy, yaw in [("L", -0.12, 0.23, 0.05), ("R", 0.11, -0.09, -0.25)]:
        sh = create_uv_sphere(f"D_Shoe_{tag}", 0.072, (sx, sy, 0.045), col, mats["wrought_iron"], scale=(0.8, 1.8, 0.52), rotation=(0, 0, yaw))
        sh.parent = root

    # ONE CONTINUOUS SEAMLESS OVERCOAT (from knee hem Z=0.46 all the way up to collar Z=1.48!)
    # Slight gentle twist baked into upper torso pivot: keep whole coat smooth & solid
    coat_profiles = [
        # (cx, cy, cz, rx, ry, fold_amp, fold_freq)
        (0.0, -0.02, 0.46, 0.275, 0.245, 0.045, 5.0),  # hem (clears legs cleanly)
        (0.0, -0.01, 0.68, 0.248, 0.210, 0.030, 5.0),  # mid-thigh
        (0.0, -0.01, 0.88, 0.220, 0.172, 0.018, 4.0),  # hip
        (0.0,  0.00, 1.04, 0.200, 0.148, 0.010, 4.0),  # tailored waist
        (0.0,  0.00, 1.24, 0.230, 0.155, 0.006, 4.0),  # chest
        (0.0,  0.00, 1.38, 0.245, 0.148, 0.004, 4.0),  # broad shoulders
        (0.0,  0.00, 1.44, 0.165, 0.118, 0.000, 4.0),  # upper shoulder slope
        (0.0,  0.00, 1.47, 0.095, 0.095, 0.000, 4.0),  # neckline
    ]
    create_lofted_mesh("D_TailoredOvercoat", coat_profiles, col, mats["dreamer_coat"], parent=root, cap_top=True, cap_bottom=False, solidify=0.016)

    # Raised wool collar wrapping neckline
    collar_profiles = [
        (0.0, -0.005, 1.44, 0.108, 0.105, 0.0, 4.0),
        (0.0, -0.010, 1.54, 0.118, 0.112, 0.0, 4.0),
    ]
    create_lofted_mesh("D_CoatCollar", collar_profiles, col, mats["dreamer_coat"], parent=root, cap_top=False, cap_bottom=False, solidify=0.014)

    # Neck & Head (turned cleanly back over his right shoulder toward Jxj!)
    neck = create_cylinder("D_Neck", 0.056, 0.052, 0.14, (0.0, 0.0, 1.53), col, mats["skin"])
    neck.parent = root

    head_pivot = bpy.data.objects.new("D_Head_Pivot", None)
    head_pivot.location = Vector((0.0, 0.0, 1.65))
    head_pivot.rotation_euler = Euler((0.03, 0.0, math.radians(-105)), 'XYZ')
    head_pivot.parent = root
    link_obj(head_pivot, col)

    head = create_uv_sphere("D_Head", 0.102, (0, 0, 0), col, mats["skin"], scale=(0.86, 1.00, 1.14), u_seg=28, v_seg=20)
    head.parent = head_pivot
    # Clean sculpted short male hair crown (no bun bump at nape)
    hair_main = create_uv_sphere("D_HairMain", 0.108, (0.0, -0.014, 0.024), col, mats["hair"], scale=(0.90, 1.03, 1.04), u_seg=28, v_seg=20)
    hair_main.parent = head_pivot

    # Right Arm (relaxed at side / hand near coat pocket)
    add_limb("D_ArmR_Up", (0.225, 0.00, 1.36), (0.265, -0.02, 1.08), 0.068, 0.054, col, mats["dreamer_coat"], root)
    add_limb("D_ArmR_Lo", (0.265, -0.02, 1.08), (0.225, 0.09, 0.86), 0.052, 0.040, col, mats["dreamer_coat"], root)
    rh = create_uv_sphere("D_HandR", 0.038, (0.215, 0.12, 0.83), col, mats["skin"], scale=(0.75, 1.05, 1.2))
    rh.parent = root

    # Left Arm (slightly out at his left side — clean unobstructed view for Cam_04 gold ring!)
    add_limb("D_ArmL_Up", (-0.225, 0.00, 1.36), (-0.285, 0.02, 1.08), 0.068, 0.054, col, mats["dreamer_coat"], root)
    add_limb("D_ArmL_Lo", (-0.285, 0.02, 1.08), (-0.320, 0.06, 0.85), 0.052, 0.040, col, mats["dreamer_coat"], root)

    hand_l_root = bpy.data.objects.new("D_LeftHand_Pivot", None)
    hand_l_root.location = Vector((-0.328, 0.068, 0.825))
    hand_l_root.parent = root
    link_obj(hand_l_root, col)

    palm = create_uv_sphere("D_PalmL", 0.036, (0, 0, -0.018), col, mats["skin"], scale=(0.62, 0.96, 1.22))
    palm.parent = hand_l_root
    # Rounded thumb
    thumb = create_cylinder("D_ThumbL", 0.0065, 0.0085, 0.044, (0.002, 0.032, -0.032), col, mats["skin"], rotation=(0.45, 0, 0), segments=12)
    thumb_tip = create_uv_sphere("D_ThumbTipL", 0.0065, (0.002, 0.041, -0.052), col, mats["skin"], u_seg=12, v_seg=8)
    thumb.parent = hand_l_root
    thumb_tip.parent = hand_l_root

    ring_obj = None
    # Tapered fingers with rounded fingertips; ring centered cleanly on ring finger (index 2)
    finger_specs = [
        (-0.004,  0.024, -0.064, 0.058),  # index
        (-0.005,  0.008, -0.070, 0.064),  # middle
        (-0.005, -0.009, -0.066, 0.060),  # ring finger
        (-0.004, -0.024, -0.056, 0.048),  # pinky
    ]
    for fi, (fx, fy, fz, flen) in enumerate(finger_specs):
        f_obj = create_cylinder(f"D_FingerL_{fi}", 0.0060, 0.0076, flen, (fx, fy, fz), col, mats["skin"], segments=14)
        f_tip = create_uv_sphere(f"D_FingerTipL_{fi}", 0.0060, (fx, fy, fz - flen * 0.5), col, mats["skin"], u_seg=12, v_seg=8)
        f_obj.parent = hand_l_root
        f_tip.parent = hand_l_root
        if fi == 2:
            # Snug Gleaming Gold Wedding Band centered concentrically around the ring finger!
            bpy.ops.mesh.primitive_torus_add(
                major_radius=0.0080,
                minor_radius=0.0028,
                major_segments=32,
                minor_segments=14,
                location=(0, 0, 0),
            )
            ring_obj = bpy.context.active_object
            ring_obj.name = "Dreamer_WeddingRing_Gold"
            link_obj(ring_obj, col)
            ring_obj.data.materials.append(mats["gold_ring"])
            set_smooth(ring_obj)
            ring_obj.parent = hand_l_root
            ring_obj.matrix_parent_inverse = Matrix.Identity(4)
            ring_obj.location = Vector((fx, fy, fz + flen * 0.20))

    return root, ring_obj


def build_jxj_running_figure(col, mats):
    """
    Jxj (female, ~1.65m) at midground (X=+0.45, Y=10.2), running toward the Dreamer!
    Seamless sculpted billowing ivory-camel trench coat + vivid crimson scarf streaming back +
    clean flowing dark hair swept behind her shoulders.
    """
    root = bpy.data.objects.new("Character_Jxj_Running", None)
    root.location = Vector((0.45, 10.2, 0.04))
    dx = -1.22 - 0.45
    dy = 2.85 - 10.2
    yaw = math.atan2(-dx, dy)
    root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
    link_obj(root, col)

    # Running Legs (+Y local is forward)
    add_limb("J_LegR_Up", (0.085, 0.04, 0.85), (0.095, 0.30, 0.49), 0.070, 0.048, col, mats["dark_cloth"], root)
    add_limb("J_LegR_Lo", (0.095, 0.30, 0.49), (0.095, 0.24, 0.12), 0.046, 0.034, col, mats["dark_cloth"], root)
    sh_r = create_uv_sphere("J_Shoe_R", 0.060, (0.095, 0.29, 0.09), col, mats["wrought_iron"], scale=(0.75, 1.65, 0.50), rotation=(-0.22, 0, 0))
    sh_r.parent = root

    add_limb("J_LegL_Up", (-0.085, -0.02, 0.85), (-0.095, -0.24, 0.49), 0.070, 0.048, col, mats["dark_cloth"], root)
    add_limb("J_LegL_Lo", (-0.095, -0.24, 0.49), (-0.095, -0.52, 0.22), 0.046, 0.034, col, mats["dark_cloth"], root)
    sh_l = create_uv_sphere("J_Shoe_L", 0.060, (-0.095, -0.55, 0.19), col, mats["wrought_iron"], scale=(0.75, 1.65, 0.50), rotation=(-0.85, 0, 0))
    sh_l.parent = root

    # Subtle dark dress skirt visible beneath flaring trench coat
    dress_profiles = [
        (0.0, -0.18, 0.42, 0.23, 0.24, 0.06, 6.0),
        (0.0, -0.06, 0.68, 0.18, 0.17, 0.03, 6.0),
        (0.0,  0.02, 0.94, 0.14, 0.11, 0.01, 4.0),
    ]
    create_lofted_mesh("J_DressSkirt", dress_profiles, col, mats["jxj_dress"], parent=root, cap_top=True, cap_bottom=False, solidify=0.012)

    # ONE CONTINUOUS SEAMLESS BILLOWING TRENCH COAT (hem to shoulders, leaning gracefully forward!)
    coat_profiles = [
        (0.0, -0.34, 0.48, 0.29, 0.30, 0.075, 5.0),  # billowing wind-swept hem
        (0.0, -0.16, 0.68, 0.23, 0.22, 0.045, 5.0),
        (0.0, -0.04, 0.86, 0.17, 0.145, 0.020, 4.0),
        (0.0,  0.03, 1.00, 0.148, 0.115, 0.008, 4.0),  # belted waist
        (0.0,  0.07, 1.18, 0.178, 0.132, 0.005, 4.0),  # bust / chest leaning forward
        (0.0,  0.10, 1.32, 0.185, 0.118, 0.000, 4.0),  # shoulders
        (0.0,  0.11, 1.38, 0.088, 0.085, 0.000, 4.0),  # neck opening
    ]
    create_lofted_mesh("J_TrenchCoat", coat_profiles, col, mats["jxj_coat"], parent=root, cap_top=True, cap_bottom=False, solidify=0.014)

    # Neck & Head (lifted looking straight toward the Dreamer — clean face, hair swept BACK!)
    neck = create_cylinder("J_Neck", 0.044, 0.042, 0.11, (0.0, 0.11, 1.42), col, mats["skin"])
    neck.parent = root

    head_p = bpy.data.objects.new("J_Head_Pivot", None)
    head_p.location = Vector((0.0, 0.12, 1.52))
    head_p.parent = root
    link_obj(head_p, col)

    head = create_uv_sphere("J_Head", 0.092, (0, 0, 0), col, mats["skin"], scale=(0.86, 0.96, 1.12), u_seg=28, v_seg=20)
    head.parent = head_p
    # Hair swept cleanly back behind brow/temples (offset -Y so face stays completely clear!)
    hair_crown = create_uv_sphere("J_HairCrown", 0.098, (0.0, -0.032, 0.026), col, mats["hair"], scale=(0.90, 0.98, 1.00), u_seg=28, v_seg=20)
    hair_crown.parent = head_p
    for hi, (hx, hy, hz, sy, r) in enumerate([
        (0.0, -0.17, -0.03, 0.32, 0.074),
        (-0.055, -0.15, -0.05, 0.27, 0.052),
        (0.055, -0.15, -0.05, 0.27, 0.052),
    ]):
        lock = create_uv_sphere(
            f"J_HairFlow_{hi}", r,
            (hx, hy, hz),
            col, mats["hair"],
            scale=(0.82, sy / r, 0.62),
            rotation=(math.radians(-14), 0, hx * 2.0),
        )
        lock.parent = head_p

    # Natural Running Arms
    add_limb("J_ArmL_Up", (-0.175, 0.10, 1.30), (-0.215, 0.24, 1.10), 0.050, 0.040, col, mats["jxj_coat"], root)
    add_limb("J_ArmL_Lo", (-0.215, 0.24, 1.10), (-0.185, 0.42, 1.18), 0.038, 0.030, col, mats["jxj_coat"], root)
    hl = create_uv_sphere("J_HandL", 0.032, (-0.175, 0.45, 1.19), col, mats["skin"], scale=(0.8, 1.1, 0.9))
    hl.parent = root

    add_limb("J_ArmR_Up", (0.175, 0.10, 1.30), (0.215, -0.08, 1.12), 0.050, 0.040, col, mats["jxj_coat"], root)
    add_limb("J_ArmR_Lo", (0.215, -0.08, 1.12), (0.205, 0.06, 0.98), 0.038, 0.030, col, mats["jxj_coat"], root)
    hr = create_uv_sphere("J_HandR", 0.032, (0.205, 0.09, 0.96), col, mats["skin"], scale=(0.8, 1.1, 0.9))
    hr.parent = root

    # Crimson-Rose Scarf wrapped neatly at neck + long flowing tail streaming behind!
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.092,
        minor_radius=0.036,
        major_segments=28,
        minor_segments=14,
        location=(0.0, 0.11, 1.38),
    )
    scarf_ring = bpy.context.active_object
    scarf_ring.name = "J_Scarf_Neck"
    link_obj(scarf_ring, col)
    scarf_ring.data.materials.append(mats["jxj_scarf"])
    set_smooth(scarf_ring)
    scarf_ring.parent = root

    curve_data = bpy.data.curves.new("J_ScarfTail_Curve", type='CURVE')
    curve_data.dimensions = '3D'
    curve_data.bevel_depth = 0.015
    curve_data.extrude = 0.055
    spline = curve_data.splines.new('BEZIER')
    tail_pts = [
        (0.06, 0.04, 1.36),
        (0.14, -0.26, 1.40),
        (0.08, -0.60, 1.32),
        (0.20, -0.94, 1.38),
    ]
    spline.bezier_points.add(len(tail_pts) - 1)
    for i, pt in enumerate(tail_pts):
        bp = spline.bezier_points[i]
        bp.co = Vector(pt)
        bp.handle_left_type = 'AUTO'
        bp.handle_right_type = 'AUTO'
    scarf_tail = bpy.data.objects.new("J_Scarf_Tail", curve_data)
    link_obj(scarf_tail, col)
    scarf_tail.data.materials.append(mats["jxj_scarf"])
    scarf_tail.parent = root

    return root


def build_reunion_echo(col, mats):
    """Toggleable Collection: Soft translucent golden dream-echo of the embrace further down the avenue."""
    root = bpy.data.objects.new("DreamEcho_Reunion", None)
    root.location = Vector((-0.15, 22.0, 0.05))
    link_obj(root, col)

    for side, sx, h, tilt in [("A", -0.17, 1.76, -0.08), ("B", 0.17, 1.64, 0.10)]:
        body = create_cylinder(f"EchoBody_{side}", 0.21, 0.11, h * 0.72, (sx, 0, h * 0.36), col, mats["dream_echo"], rotation=(0, tilt, 0))
        head = create_uv_sphere(f"EchoHead_{side}", 0.095, (sx * 0.65, 0, h * 0.84), col, mats["dream_echo"], scale=(0.9, 0.95, 1.1))
        body.parent = root
        head.parent = root

    col.hide_viewport = True
    col.hide_render = True


# ---------------------------------------------------------------------------
# 6. Twilight Sky, Volumetric Mist, Cinematic Lighting & Precision Cameras
# ---------------------------------------------------------------------------
def build_world_and_lighting(col, mats):
    scene = bpy.context.scene
    world = bpy.data.worlds.new("DreamTwilight_World")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.58

    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = 'MULTIPLE_SCATTERING'
    sky.sun_disc = True
    sky.sun_elevation = math.radians(3.8)
    sky.sun_rotation = math.radians(174.0)
    sky.air_density = 1.7
    sky.aerosol_density = 2.6
    sky.ozone_density = 2.2

    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Bounded Volumetric Mist Box
    mist_mat = bpy.data.materials.new("Mat_DreamMist")
    mnt = mist_mat.node_tree
    mnt.nodes.clear()
    mout = mnt.nodes.new("ShaderNodeOutputMaterial")
    vscat = mnt.nodes.new("ShaderNodeVolumeScatter")
    vscat.inputs["Color"].default_value = (0.85, 0.76, 0.74, 1.0)
    vscat.inputs["Density"].default_value = 0.0095
    vscat.inputs["Anisotropy"].default_value = 0.65
    mnt.links.new(vscat.outputs["Volume"], mout.inputs["Volume"])

    mist_box = create_box("Atmosphere_DreamMist", (52.0, 108.0, 26.0), (0.0, 40.0, 12.5), col, mist_mat)
    mist_box.display_type = 'WIRE'

    # Warm Golden Low Twilight Sun
    sun_data = bpy.data.lights.new("Sun_GoldenTwilight", type='SUN')
    sun_data.energy = 2.8
    sun_data.color = (1.0, 0.65, 0.34)
    sun_data.angle = math.radians(2.8)
    sun_obj = bpy.data.objects.new("Sun_GoldenTwilight", sun_data)
    sun_obj.rotation_euler = Euler((math.radians(83), math.radians(5), math.radians(172)), 'XYZ')
    link_obj(sun_obj, col)

    # Cool Steel-Blue Twilight Rim/Fill on Foreground Dreamer ("gar kein ureshii" contrast)
    cool_data = bpy.data.lights.new("Light_ForegroundCoolFill", type='AREA')
    cool_data.shape = 'RECTANGLE'
    cool_data.size = 4.0
    cool_data.size_y = 3.0
    cool_data.energy = 110.0
    cool_data.color = (0.40, 0.62, 1.0)
    cool_obj = bpy.data.objects.new("Light_ForegroundCoolFill", cool_data)
    cool_obj.location = Vector((-3.2, 0.4, 2.3))
    direction = Vector((-1.22, 2.85, 1.15)) - cool_obj.location
    cool_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(cool_obj, col)

    # Focused Warm Golden Rim Light on Jxj running toward him
    jxj_rim = bpy.data.lights.new("Light_JxjRimGlow", type='SPOT')
    jxj_rim.energy = 720.0
    jxj_rim.color = (1.0, 0.72, 0.38)
    jxj_rim.spot_size = math.radians(40)
    jxj_rim.spot_blend = 0.65
    jxj_rim.shadow_soft_size = 0.35
    jxj_rim_obj = bpy.data.objects.new("Light_JxjRimGlow", jxj_rim)
    jxj_rim_obj.location = Vector((1.6, 15.0, 3.6))
    direction = Vector((0.45, 10.2, 1.1)) - jxj_rim_obj.location
    jxj_rim_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(jxj_rim_obj, col)


def add_camera(name, location, target, lens, fstop, col, dof=True):
    cdata = bpy.data.cameras.new(name)
    cdata.lens = lens
    cdata.clip_start = 0.05
    cdata.clip_end = 300.0
    cobj = bpy.data.objects.new(name, cdata)
    cobj.location = Vector(location)
    direction = Vector(target) - cobj.location
    cobj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    if dof:
        cdata.dof.use_dof = True
        cdata.dof.focus_distance = direction.length
        cdata.dof.aperture_fstop = fstop
    link_obj(cobj, col)
    return cobj


def build_cameras(col, ring_obj):
    # Ensure world matrices are evaluated so we know exact world coords of the wedding ring!
    bpy.context.view_layer.update()
    ring_pos = ring_obj.matrix_world.translation.copy()
    print(f"WORLD RING POS: {ring_pos}")

    # 1. Main Cinematic Shot: Over Dreamer's left/right shoulder looking down the glistening road
    #    at Jxj running beneath the leafy autumn canopy toward the misty campus gate & clock tower!
    cam_main = add_camera(
        "Cam_01_TurnAround_Main",
        location=(-2.35, -0.35, 1.54),
        target=(0.35, 10.4, 1.30),
        lens=42.0,
        fstop=2.8,
        col=col,
    )
    cam_main.data.dof.focus_distance = (Vector((0.45, 10.2, 1.2)) - cam_main.location).length

    # 2. Dream Classroom Shot: Looking across the two desks/chairs drawn closely together out at Jxj running past!
    cam_class = add_camera(
        "Cam_02_Classroom_Closer",
        location=(-10.65, 4.35, 1.82),
        target=(-8.15, 7.05, 1.15),
        lens=35.0,
        fstop=2.8,
        col=col,
    )

    # 3. Wide Establishing Shot (lowered under the tree canopy so the campus avenue & gate shine!)
    cam_wide = add_camera(
        "Cam_03_Wide_CampusAvenue",
        location=(2.85, -3.2, 2.55),
        target=(-0.8, 16.5, 1.9),
        lens=28.0,
        fstop=5.6,
        col=col,
        dof=False,
    )

    # 4. Poetic Close-Up: Focused razor-sharp on the Dreamer's left hand & gleaming gold wedding band,
    #    with Jxj running toward him in warm twilight bokeh right down the avenue behind the hand!
    jxj_center = Vector((0.45, 10.2, 1.15))
    to_jxj = (jxj_center - ring_pos).normalized()
    # Place camera 0.52m behind the ring along the exact line from Jxj -> Ring -> Camera,
    # offset slightly right/outward so the coat doesn't block the lens!
    cam4_loc = ring_pos - to_jxj * 0.52 + Vector((0.10, -0.05, 0.04))
    cam4_target = ring_pos + Vector((0.02, 0.04, 0.02))
    cam_ring = add_camera(
        "Cam_04_CloseUp_RingAndDistance",
        location=cam4_loc,
        target=cam4_target,
        lens=58.0,
        fstop=2.0,
        col=col,
    )
    cam_ring.data.dof.focus_distance = (ring_pos - cam4_loc).length

    bpy.context.scene.camera = cam_main
    return [cam_main, cam_class, cam_wide, cam_ring]


# ---------------------------------------------------------------------------
# Render Settings & Execution
# ---------------------------------------------------------------------------
def configure_render():
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.volume_bounces = 1

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'

    try:
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        pass
    scene.view_settings.exposure = 0.22


def main():
    clear_scene()

    col_env = make_collection("01_Environment_CampusRoad")
    col_arch = make_collection("02_Architecture_CampusHall")
    col_class = make_collection("03_Dream_Classroom_Interior")
    col_trees = make_collection("04_Foliage_Trees_And_Leaves")
    col_props = make_collection("05_Props_Lamps_And_Benches")
    col_chars = make_collection("06_Characters_TurnAround")
    col_echo = make_collection("07_Optional_Reunion_Echo")
    col_cam = make_collection("08_Lighting_And_Cameras")

    mats = build_materials()
    build_environment(col_env, mats)
    build_architecture(col_arch, col_class, mats)
    build_foliage_and_leaves(col_trees, mats)
    build_props(col_props, mats)
    _, ring_obj = build_dreamer_figure(col_chars, mats)
    build_jxj_running_figure(col_chars, mats)
    build_reunion_echo(col_echo, mats)
    build_world_and_lighting(col_cam, mats)
    cameras = build_cameras(col_cam, ring_obj)

    configure_render()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"SAVED BLEND: {BLEND_OUT}")

    # Render crisp previews of all 4 cameras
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

    # Save final .blend with Main Camera active & 1280x720 Cycles ready
    scene.camera = cameras[0]
    scene.cycles.samples = 64
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print("DONE!")


if __name__ == "__main__":
    main()
