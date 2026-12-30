"""
Midnight Rooftop & Murky Fish Tanks — Procedural Blender 5.3 Scene Generator
Translates a chilling, surreal midnight urban apartment dream into a native .blend scene:
  - Tiny darkened bedroom (bed tucked in the back-right corner, study desk directly in front of the window
    with switched-off desk lamp & binoculars)
  - Across the deep midnight high-rise abyss: tiered Chinese residential building (Yijing-style tower)
    with an upper rooftop and a closer lower setback roof, AC units, concrete parapets, and city haze
  - On the opposite rooftops: the dark-eyed (Batou-like) watcher with binoculars + 3-4 backpack-wearing
    middle-schoolers climbing over the parapet onto the closer roof edge
  - Through the ajar bedroom door on the left: the unfamiliar adjoining room with a midnight landline phone
    and a table holding two murky turbid fish tanks (one empty, one containing a ghostly dead fish)
    plus two eerie dead/half-eaten fish laid out on a dish in front of the tanks
  - 4 curated cinematic cameras + clean Collections for easy inspection in Blender
"""

import bpy
import bmesh
import math
import random
import os
from mathutils import Vector, Euler, Matrix

random.seed(108)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
BLEND_OUT = os.path.join(BASE_DIR, "midnight_rooftop_dream.blend")
PREVIEW_DIR = os.path.join(BASE_DIR, "previews_midnight")
os.makedirs(PREVIEW_DIR, exist_ok=True)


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


def add_bevel(obj, width=0.015, segments=2):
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
                    segments=20, smooth=True, parent=None):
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
                     rotation=(0, 0, 0), u_seg=22, v_seg=14, parent=None):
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


def add_limb(name, p0, p1, r0, r1, col, mat, parent=None):
    p0, p1 = Vector(p0), Vector(p1)
    vec = p1 - p0
    mid = (p0 + p1) * 0.5
    obj = create_cylinder(name, r0, r1, max(0.01, vec.length), mid, col, mat, segments=14, smooth=True, parent=parent)
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(vec.normalized())
    j0 = create_uv_sphere(f"{name}_J0", r0 * 0.98, p0, col, mat, u_seg=12, v_seg=8, parent=parent)
    j1 = create_uv_sphere(f"{name}_J1", r1 * 0.98, p1, col, mat, u_seg=12, v_seg=8, parent=parent)
    return obj


# ---------------------------------------------------------------------------
# Procedural PBR Material Library (Midnight Urban Noir + Murky Aquariums)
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

    # 1. Bedroom Aged Plaster Wall (cool dim midnight tone)
    mat, nt, bsdf, _ = new_mat("Mat_BedroomWall")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 4.5
    noise.inputs["Detail"].default_value = 6.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.48, 0.50, 0.52, 1.0)
    ramp.color_ramp.elements[1].color = (0.62, 0.63, 0.60, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.86
    mats["bedroom_wall"] = mat

    # 2. Adjoining Unfamiliar Room Wall (slightly sickly warm-gray/greenish aged plaster)
    mat, nt, bsdf, _ = new_mat("Mat_OtherRoomWall")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 3.5
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.42, 0.45, 0.40, 1.0)
    ramp.color_ramp.elements[1].color = (0.56, 0.57, 0.50, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.85
    mats["other_wall"] = mat

    # 3. Apartment Wood Floor / Tile Floor
    mat, nt, bsdf, _ = new_mat("Mat_AptWoodFloor")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 2.4
    brick.inputs["Brick Width"].default_value = 1.2
    brick.inputs["Row Height"].default_value = 0.16
    brick.inputs["Mortar Size"].default_value = 0.008
    brick.inputs["Color1"].default_value = (0.19, 0.11, 0.06, 1.0)
    brick.inputs["Color2"].default_value = (0.14, 0.08, 0.045, 1.0)
    brick.inputs["Mortar"].default_value = (0.04, 0.025, 0.015, 1.0)
    nt.links.new(tc.outputs["Object"], brick.inputs["Vector"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.36
    bsdf.inputs["Coat Weight"].default_value = 0.25
    mats["wood_floor"] = mat

    # Old residential terrazzo / ceramic tile floor for the unfamiliar adjoining room
    mat, nt, bsdf, _ = new_mat("Mat_TileFloor")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 2.2
    brick.inputs["Brick Width"].default_value = 0.5
    brick.inputs["Row Height"].default_value = 0.5
    brick.offset = 0.0
    brick.inputs["Mortar Size"].default_value = 0.012
    brick.inputs["Color1"].default_value = (0.40, 0.41, 0.38, 1.0)
    brick.inputs["Color2"].default_value = (0.36, 0.37, 0.35, 1.0)
    brick.inputs["Mortar"].default_value = (0.16, 0.17, 0.16, 1.0)
    nt.links.new(tc.outputs["Object"], brick.inputs["Vector"])
    nt.links.new(brick.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.28
    mats["tile_floor"] = mat

    # 4. Dark Wood Furniture (Desk, Bed frame, Door, Fish-tank Dining Table)
    mat, nt, bsdf, _ = new_mat("Mat_DarkWood")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 8.0
    noise.inputs["Distortion"].default_value = 1.4
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.10, 0.055, 0.03, 1.0)
    ramp.color_ramp.elements[1].color = (0.20, 0.11, 0.055, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.42
    bsdf.inputs["Coat Weight"].default_value = 0.2
    mats["dark_wood"] = mat

    # 5. Bedding (Rumpled midnight blue-gray duvet + pale pillow)
    mat, nt, bsdf, _ = new_mat("Mat_Duvet")
    bsdf.inputs["Base Color"].default_value = (0.14, 0.19, 0.27, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.88
    bsdf.inputs["Sheen Weight"].default_value = 0.35
    mats["duvet"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Sheet")
    bsdf.inputs["Base Color"].default_value = (0.72, 0.74, 0.78, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.85
    mats["sheet"] = mat

    # Sheer Midnight Curtain
    mat, nt, bsdf, _ = new_mat("Mat_Curtain")
    bsdf.inputs["Base Color"].default_value = (0.55, 0.60, 0.68, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.80
    bsdf.inputs["Alpha"].default_value = 0.62
    mats["curtain"] = mat

    # 6. Dark Metal / Binoculars / Window Frame / Desk Lamp (switched OFF)
    mat, nt, bsdf, _ = new_mat("Mat_DarkMetal")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.045, 0.055, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.85
    bsdf.inputs["Roughness"].default_value = 0.34
    mats["dark_metal"] = mat

    # Binoculars textured rubber body + coated blue-green optical lens glass!
    mat, nt, bsdf, _ = new_mat("Mat_BinocularBody")
    bsdf.inputs["Base Color"].default_value = (0.03, 0.032, 0.038, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.62
    mats["bino_body"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_OpticalLens")
    bsdf.inputs["Base Color"].default_value = (0.03, 0.14, 0.22, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.2
    bsdf.inputs["Roughness"].default_value = 0.05
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.02
    bsdf.inputs["Emission Color"].default_value = (0.08, 0.28, 0.42, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.35
    mats["optical_lens"] = mat

    # Pitch-black eerie Batou-like cybernetic eye lens (catches sharp cold specular glint!)
    mat, nt, bsdf, _ = new_mat("Mat_BatouEye")
    bsdf.inputs["Base Color"].default_value = (0.005, 0.006, 0.01, 1.0)
    bsdf.inputs["Metallic"].default_value = 0.75
    bsdf.inputs["Roughness"].default_value = 0.04
    bsdf.inputs["Coat Weight"].default_value = 1.0
    mats["batou_eye"] = mat

    # Paper / Notebooks / Ceramic Dish
    mat, nt, bsdf, _ = new_mat("Mat_Paper")
    bsdf.inputs["Base Color"].default_value = (0.86, 0.84, 0.78, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.84
    mats["paper"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_CeramicDish")
    bsdf.inputs["Base Color"].default_value = (0.84, 0.85, 0.82, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Coat Weight"].default_value = 0.7
    mats["ceramic"] = mat

    # 7. Glass & Murky Turbid Aquarium Water!
    mat, nt, bsdf, _ = new_mat("Mat_TankGlass")
    bsdf.inputs["Base Color"].default_value = (0.85, 0.94, 0.90, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.04
    bsdf.inputs["IOR"].default_value = 1.50
    bsdf.inputs["Transmission Weight"].default_value = 0.92
    bsdf.inputs["Alpha"].default_value = 0.24
    mats["tank_glass"] = mat

    # Murky cloudy greenish-brown water volume + translucent surface
    mat, nt, bsdf, out = new_mat("Mat_MurkyWater")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 5.5
    noise.inputs["Detail"].default_value = 6.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.14, 0.20, 0.11, 1.0)
    ramp.color_ramp.elements[1].color = (0.28, 0.34, 0.18, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.22
    bsdf.inputs["Transmission Weight"].default_value = 0.58
    bsdf.inputs["Alpha"].default_value = 0.62
    # Add real turbid volumetric scatter inside the tank water!
    vscat = nt.nodes.new("ShaderNodeVolumeScatter")
    vscat.inputs["Color"].default_value = (0.34, 0.42, 0.22, 1.0)
    vscat.inputs["Density"].default_value = 3.2
    vscat.inputs["Anisotropy"].default_value = 0.35
    nt.links.new(vscat.outputs["Volume"], out.inputs["Volume"])
    mats["murky_water"] = mat

    # Tank gravel sediment
    mat, nt, bsdf, _ = new_mat("Mat_Gravel")
    bsdf.inputs["Base Color"].default_value = (0.18, 0.17, 0.13, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.92
    mats["gravel"] = mat

    # Dead Fish (pale sickly silvery-gray + realistic organic cooked/dried brownish-silver scales!)
    mat, nt, bsdf, _ = new_mat("Mat_DeadFishTank")
    bsdf.inputs["Base Color"].default_value = (0.56, 0.59, 0.52, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.38
    bsdf.inputs["Metallic"].default_value = 0.15
    mats["dead_fish_tank"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_EatenFish")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 18.0
    noise.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.16, 0.12, 0.08, 1.0)
    e_m = ramp.color_ramp.elements.new(0.55)
    e_m.color = (0.34, 0.27, 0.18, 1.0)
    ramp.color_ramp.elements[2].color = (0.52, 0.48, 0.40, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["Metallic"].default_value = 0.12
    bsdf.inputs["Coat Weight"].default_value = 0.45
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["eaten_fish"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_FishBone")
    bsdf.inputs["Base Color"].default_value = (0.82, 0.78, 0.68, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.52
    mats["fish_bone"] = mat

    # Red Midnight Digital Clock LED glow
    mat, nt, bsdf, _ = new_mat("Mat_ClockLED")
    bsdf.inputs["Base Color"].default_value = (0.95, 0.12, 0.08, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.10, 0.06, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 6.5
    mats["clock_led"] = mat

    # 8. Opposite High-Rise Chinese Residential Concrete & Exterior Tile (宜景大厦 style!)
    mat, nt, bsdf, _ = new_mat("Mat_UrbanConcrete")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    wuv = make_wall_uv_vec(nt, tc)
    brick = nt.nodes.new("ShaderNodeTexBrick")
    brick.inputs["Scale"].default_value = 2.4
    brick.inputs["Brick Width"].default_value = 0.65
    brick.inputs["Row Height"].default_value = 0.35
    brick.offset = 0.0
    brick.inputs["Mortar Size"].default_value = 0.015
    brick.inputs["Color1"].default_value = (0.30, 0.32, 0.34, 1.0)
    brick.inputs["Color2"].default_value = (0.24, 0.26, 0.28, 1.0)
    brick.inputs["Mortar"].default_value = (0.14, 0.15, 0.16, 1.0)
    nt.links.new(wuv, brick.inputs["Vector"])

    grime = nt.nodes.new("ShaderNodeTexNoise")
    grime.inputs["Scale"].default_value = 0.4
    grime.inputs["Detail"].default_value = 6.0
    nt.links.new(tc.outputs["Object"], grime.inputs["Vector"])

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = 'RGBA'
    mix.blend_type = 'MULTIPLY'
    mix.inputs["Factor"].default_value = 0.45
    nt.links.new(brick.outputs["Color"], mix.inputs["A"])
    nt.links.new(grime.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.82
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.28
    nt.links.new(brick.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    mats["urban_concrete"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_RoofDeck")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 2.8
    noise.inputs["Detail"].default_value = 8.0
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = (0.13, 0.14, 0.16, 1.0)
    ramp.color_ramp.elements[1].color = (0.24, 0.25, 0.26, 1.0)
    nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.72
    mats["roof_deck"] = mat

    # Apartment windows (dark midnight reflection vs rare late-night lit windows)
    mat, nt, bsdf, _ = new_mat("Mat_DarkWindow")
    bsdf.inputs["Base Color"].default_value = (0.04, 0.06, 0.09, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.08
    bsdf.inputs["Specular IOR Level"].default_value = 0.8
    mats["dark_window"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_LitWindowWarm")
    bsdf.inputs["Base Color"].default_value = (1.0, 0.80, 0.45, 1.0)
    bsdf.inputs["Emission Color"].default_value = (1.0, 0.72, 0.34, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 3.0
    mats["lit_win_warm"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_LitWindowCool")
    bsdf.inputs["Base Color"].default_value = (0.28, 0.42, 0.58, 1.0)
    bsdf.inputs["Emission Color"].default_value = (0.30, 0.52, 0.72, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 0.75
    mats["lit_win_cool"] = mat

    # AC Unit off-white weathered housing
    mat, nt, bsdf, _ = new_mat("Mat_ACUnit")
    bsdf.inputs["Base Color"].default_value = (0.56, 0.56, 0.52, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.65
    mats["ac_unit"] = mat

    # 9. Rooftop Middle-Schooler Uniforms & Backpacks (classic Chinese blue-white school tracksuits!)
    mat, nt, bsdf, _ = new_mat("Mat_Skin")
    bsdf.inputs["Base Color"].default_value = (0.76, 0.62, 0.54, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.48
    mats["skin"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_Hair")
    bsdf.inputs["Base Color"].default_value = (0.025, 0.025, 0.03, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.38
    mats["hair"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_UniformNavy")
    bsdf.inputs["Base Color"].default_value = (0.06, 0.11, 0.24, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.78
    mats["uniform_navy"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_UniformWhite")
    bsdf.inputs["Base Color"].default_value = (0.76, 0.79, 0.84, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.76
    mats["uniform_white"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_BackpackRed")
    bsdf.inputs["Base Color"].default_value = (0.48, 0.12, 0.14, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.74
    mats["pack_red"] = mat

    mat, nt, bsdf, _ = new_mat("Mat_BackpackTeal")
    bsdf.inputs["Base Color"].default_value = (0.10, 0.28, 0.32, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.74
    mats["pack_teal"] = mat

    # Fluorescent ceiling bulb in adjoining room
    mat, nt, bsdf, _ = new_mat("Mat_Fluorescent")
    bsdf.inputs["Base Color"].default_value = (0.88, 0.96, 0.84, 1.0)
    bsdf.inputs["Emission Color"].default_value = (0.85, 0.95, 0.80, 1.0)
    bsdf.inputs["Emission Strength"].default_value = 14.0
    mats["fluorescent"] = mat

    # Landline Telephone (classic matte off-white/red-accent home phone)
    mat, nt, bsdf, _ = new_mat("Mat_PhoneBody")
    bsdf.inputs["Base Color"].default_value = (0.12, 0.12, 0.14, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.35
    mats["phone"] = mat

    return mats


# ---------------------------------------------------------------------------
# 1. Your Tiny Midnight Bedroom (Bed back-right, Window + Desk + Binoculars ahead!)
# ---------------------------------------------------------------------------
def build_bedroom(col, mats):
    # Room interior bounds: X in [-2.0, +1.8], Y in [-2.2, +2.0], Z in [0.0, 2.8]
    # Floor & Ceiling
    create_box("Bedroom_Floor", (4.0, 4.4, 0.16), (-0.1, -0.1, -0.08), col, mats["wood_floor"])
    create_box("Bedroom_Ceiling", (4.0, 4.4, 0.18), (-0.1, -0.1, 2.88), col, mats["bedroom_wall"])

    # Back Wall (Y = -2.2) & Right Wall (X = +1.8)
    create_box("Bedroom_BackWall", (4.0, 0.18, 2.9), (-0.1, -2.25, 1.4), col, mats["bedroom_wall"])
    create_box("Bedroom_RightWall", (0.18, 4.4, 2.9), (1.88, -0.1, 1.4), col, mats["bedroom_wall"])

    # Left Partition Wall (X = -2.0) with OPEN/AJAR DOORWAY at Y in [-1.15, -0.25], Z in [0, 2.1]
    create_box("Partition_South", (0.16, 1.15, 2.9), (-2.0, -1.72, 1.4), col, mats["bedroom_wall"])
    create_box("Partition_North", (0.16, 2.35, 2.9), (-2.0, 0.92, 1.4), col, mats["bedroom_wall"])
    create_box("Partition_Header", (0.16, 1.10, 0.80), (-2.0, -0.70, 2.50), col, mats["bedroom_wall"])
    # Wooden Door Frame + Ajar Door swung inward cleanly with doorknob parented to door!
    create_box("DoorFrame_S", (0.20, 0.06, 2.12), (-2.0, -1.16, 1.06), col, mats["dark_wood"])
    create_box("DoorFrame_N", (0.20, 0.06, 2.12), (-2.0, -0.24, 1.06), col, mats["dark_wood"])
    create_box("DoorFrame_Top", (0.20, 0.98, 0.06), (-2.0, -0.70, 2.12), col, mats["dark_wood"])
    door = create_box("Bedroom_Door_Ajar", (0.045, 0.86, 2.06), (-2.26, -0.88, 1.04), col, mats["dark_wood"], rotation=(0, 0, math.radians(-52)), bevel=0.008)
    create_uv_sphere("Door_Knob_In", 0.024, (0.04, 0.34, -0.06), col, mats["dark_metal"], parent=door)
    create_uv_sphere("Door_Knob_Out", 0.024, (-0.04, 0.34, -0.06), col, mats["dark_metal"], parent=door)

    # Front Window Wall (Y = +2.0): Window opening X in [-1.05, +1.05], Z in [0.92, 2.38]
    create_box("WinWall_Bottom", (4.0, 0.22, 0.92), (-0.1, 2.05, 0.46), col, mats["bedroom_wall"])
    create_box("WinWall_Top", (4.0, 0.22, 0.52), (-0.1, 2.05, 2.64), col, mats["bedroom_wall"])
    create_box("WinWall_Left", (1.05, 0.22, 1.48), (-1.58, 2.05, 1.65), col, mats["bedroom_wall"])
    create_box("WinWall_Right", (0.85, 0.22, 1.48), (1.48, 2.05, 1.65), col, mats["bedroom_wall"])

    # Window Sill & Dark Metal Residential Frame (clear glass omitted in middle or super crisp open view!)
    create_box("Window_Sill", (2.22, 0.30, 0.05), (0.0, 2.02, 0.92), col, mats["other_wall"], bevel=0.008)
    create_box("WinFrame_Top", (2.12, 0.08, 0.06), (0.0, 2.04, 2.36), col, mats["dark_metal"])
    create_box("WinFrame_Bot", (2.12, 0.08, 0.06), (0.0, 2.04, 0.96), col, mats["dark_metal"])
    create_box("WinFrame_L", (0.06, 0.08, 1.44), (-1.03, 2.04, 1.66), col, mats["dark_metal"])
    create_box("WinFrame_R", (0.06, 0.08, 1.44), (1.03, 2.04, 1.66), col, mats["dark_metal"])
    create_box("WinFrame_CenterV", (0.04, 0.06, 1.40), (0.02, 2.04, 1.66), col, mats["dark_metal"])

    # Partly Drawn Curtains framing both sides of the window (midnight drama!)
    create_cylinder("Curtain_Rod", 0.014, 0.014, 2.55, (0.0, 1.90, 2.48), col, mats["dark_metal"], rotation=(0, math.pi / 2, 0))
    for side, cx in [("L", -1.10), ("R", 1.12)]:
        for fi in range(4):
            create_cylinder(
                f"Curtain_{side}_{fi}", 0.075, 0.055, 2.05,
                (cx + (fi - 1.5) * 0.085, 1.88 + (fi % 2) * 0.03, 1.42),
                col, mats["curtain"], segments=12
            )

    # ------------------------------------------------------------------
    # Compact Single Bed Tucked into Back-Right Corner ("右后方缩的床")
    # ------------------------------------------------------------------
    bx, by = 1.18, -1.20
    create_box("Bed_Frame", (1.08, 1.92, 0.24), (bx, by, 0.24), col, mats["dark_wood"], bevel=0.01)
    create_box("Bed_Headboard", (1.10, 0.08, 0.82), (bx, by - 0.94, 0.56), col, mats["dark_wood"], bevel=0.015)
    create_box("Bed_Mattress", (1.00, 1.84, 0.20), (bx, by, 0.44), col, mats["sheet"], bevel=0.04)
    # Rumpled thrown-back duvet (just got out of bed at midnight!)
    duvet_mesh = bpy.data.meshes.new("Bed_RumpledDuvet")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=14, y_segments=18, size=0.5)
    for v in bm.verts:
        nx, ny = v.co.x * 2.0, v.co.y * 2.0
        # Sculpted wrinkled folds — pulled back on the left edge where you woke up!
        fold = 0.055 * math.sin(nx * 5.0 + ny * 3.0) + 0.035 * math.cos(ny * 7.0)
        lift = 0.10 * max(0.0, (-nx - 0.2)) * (1.0 - abs(ny))
        v.co.x = bx + nx * 0.52
        v.co.y = by + 0.14 + ny * 0.72
        v.co.z = 0.635 + fold + lift
    bm.to_mesh(duvet_mesh)
    bm.free()
    duvet_obj = bpy.data.objects.new("Bed_RumpledDuvet", duvet_mesh)
    link_obj(duvet_obj, col)
    duvet_obj.data.materials.append(mats["duvet"])
    set_smooth(duvet_obj)
    sol = duvet_obj.modifiers.new("Solidify", 'SOLIDIFY')
    sol.thickness = 0.045

    create_uv_sphere("Bed_Pillow", 0.24, (bx + 0.05, by - 0.68, 0.60), col, mats["sheet"], scale=(1.55, 0.95, 0.42), rotation=(0.08, 0, -0.15))

    # Small Nightstand beside the bed with a dim glowing red midnight digital alarm clock!
    create_box("Nightstand_Body", (0.42, 0.40, 0.52), (0.36, -1.92, 0.26), col, mats["dark_wood"], bevel=0.01)
    create_box("AlarmClock_Body", (0.14, 0.07, 0.075), (0.36, -1.90, 0.56), col, mats["dark_metal"], rotation=(0, 0, -0.22), bevel=0.008)
    create_box("AlarmClock_LED", (0.095, 0.01, 0.028), (0.36, -1.862, 0.565), col, mats["clock_led"], rotation=(0, 0, -0.22))

    # ------------------------------------------------------------------
    # Study Desk Directly in Front of Window ("正前方是一扇窗，窗前有个书桌")
    # ------------------------------------------------------------------
    dx, dy = 0.0, 1.50
    create_box("Desk_Top", (1.62, 0.74, 0.045), (dx, dy, 0.76), col, mats["dark_wood"], bevel=0.008)
    create_box("Desk_DrawerUnit", (0.42, 0.66, 0.68), (dx + 0.56, dy, 0.39), col, mats["dark_wood"], bevel=0.008)
    create_box("Desk_LegL", (0.05, 0.68, 0.74), (dx - 0.76, dy, 0.37), col, mats["dark_wood"])
    # Desk chair pushed slightly back/angled (you just stood up!)
    ch_x, ch_y = -0.15, 0.78
    create_box("DeskChair_Seat", (0.44, 0.42, 0.045), (ch_x, ch_y, 0.45), col, mats["dark_wood"], rotation=(0, 0, 0.32), bevel=0.01)
    create_box("DeskChair_Back", (0.44, 0.04, 0.44), (ch_x + 0.07, ch_y - 0.20, 0.69), col, mats["dark_wood"], rotation=(-0.10, 0, 0.32), bevel=0.01)
    create_cylinder("DeskChair_Stem", 0.03, 0.03, 0.40, (ch_x, ch_y, 0.22), col, mats["dark_metal"])
    create_cylinder("DeskChair_Base", 0.24, 0.24, 0.03, (ch_x, ch_y, 0.03), col, mats["dark_metal"])

    # Desk Lamp — SWITCHED OFF! (Just turned it off so the watcher can't see you!)
    lx, ly = -0.58, 1.62
    create_cylinder("Lamp_Base", 0.095, 0.085, 0.025, (lx, ly, 0.795), col, mats["dark_metal"])
    create_cylinder("Lamp_Arm1", 0.012, 0.012, 0.32, (lx - 0.03, ly, 0.94), col, mats["dark_metal"], rotation=(0, -0.22, 0))
    create_cylinder("Lamp_Arm2", 0.011, 0.011, 0.28, (lx + 0.04, ly - 0.02, 1.15), col, mats["dark_metal"], rotation=(0.15, 0.55, 0))
    create_cylinder("Lamp_Shade", 0.11, 0.045, 0.14, (lx + 0.15, ly - 0.06, 1.18), col, mats["dark_metal"], rotation=(0.35, 0.65, 0))

    # Open notebook & pen on desk ("做了一些事情")
    create_box("Desk_Notebook", (0.28, 0.21, 0.015), (-0.18, 1.46, 0.79), col, mats["paper"], rotation=(0, 0, 0.12))
    create_cylinder("Desk_Pen", 0.004, 0.003, 0.14, (-0.02, 1.42, 0.79), col, mats["dark_metal"], rotation=(math.pi / 2, 0, -0.45))

    # ------------------------------------------------------------------
    # DETAILED BINOCULARS ON WINDOW SILL / DESK EDGE ("昨天去看王力宏/看鸟的望远镜")
    # Placed right on the window sill in clear view of Cam_01!
    # ------------------------------------------------------------------
    bino_root = bpy.data.objects.new("Prop_Binoculars", None)
    bino_root.location = Vector((0.32, 1.94, 0.972))
    bino_root.rotation_euler = Euler((0, 0, math.radians(-22)), 'XYZ')
    link_obj(bino_root, col)

    for side, ox in [("L", -0.044), ("R", 0.044)]:
        # Main objective barrel (pointing +Y out the window!)
        create_cylinder(f"Bino_Barrel_{side}", 0.028, 0.020, 0.14, (ox, 0.03, 0.0), col, mats["bino_body"], rotation=(math.pi / 2, 0, 0), parent=bino_root)
        # Prism housing
        create_cylinder(f"Bino_Prism_{side}", 0.024, 0.022, 0.055, (ox * 0.85, -0.045, 0.005), col, mats["bino_body"], rotation=(math.pi / 2, 0, 0), parent=bino_root)
        # Eyepiece cup
        create_cylinder(f"Bino_Eyepiece_{side}", 0.015, 0.017, 0.04, (ox * 0.75, -0.085, 0.005), col, mats["bino_body"], rotation=(math.pi / 2, 0, 0), parent=bino_root)
        # Blue-green coated glass lenses (front & eyepiece)
        create_cylinder(f"Bino_LensF_{side}", 0.024, 0.024, 0.008, (ox, 0.098, 0.0), col, mats["optical_lens"], rotation=(math.pi / 2, 0, 0), parent=bino_root)
        create_cylinder(f"Bino_LensB_{side}", 0.013, 0.013, 0.006, (ox * 0.75, -0.104, 0.005), col, mats["optical_lens"], rotation=(math.pi / 2, 0, 0), parent=bino_root)
    # Center focus wheel & bridge
    create_cylinder("Bino_FocusWheel", 0.014, 0.014, 0.05, (0, -0.03, 0.01), col, mats["dark_metal"], rotation=(math.pi / 2, 0, 0), parent=bino_root)
    create_box("Bino_Bridge", (0.09, 0.035, 0.018), (0, 0.01, 0.0), col, mats["dark_metal"], parent=bino_root)


# ---------------------------------------------------------------------------
# 2. The Unfamiliar Adjoining Room ("隔壁房间 — 宜景大厦般的陌生房间")
#    Two Murky Fish Tanks + Two Dead/Eaten Fish Laid Out in Front + Landline Phone!
# ---------------------------------------------------------------------------
def build_fish_mesh(name, location, rot_z, length, col, mat_body, mat_bone, eaten=False, parent=None):
    """Sculpted realistic dead/half-eaten fish silhouette with fins, sunken dark eye, and exposed ribs!"""
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    root.rotation_euler = Euler((0, 0, rot_z), 'XYZ')
    link_obj(root, col)
    if parent:
        root.parent = parent

    # Organic tapered fish body
    body = create_uv_sphere(f"{name}_Body", length * 0.22, (0, 0, 0.018), col, mat_body, scale=(2.2, 0.68, 0.28), parent=root)
    # Head / gill taper + dark hollow dead eye
    create_uv_sphere(f"{name}_Head", length * 0.14, (length * 0.28, 0, 0.019), col, mat_body, scale=(1.35, 0.72, 0.34), parent=root)
    create_uv_sphere(f"{name}_Eye", length * 0.032, (length * 0.34, 0.014, 0.031), col, mats_ref["dark_metal"], parent=root)
    # Forked tail fin (two angled lobes)
    for lobe, ly, rz in [("T1", 0.018, 0.38), ("T2", -0.018, -0.38)]:
        create_box(f"{name}_Tail_{lobe}", (length * 0.22, length * 0.065, 0.006), (-length * 0.50, ly, 0.016), col, mat_body, rotation=(0, 0, rz), parent=root)
    # Dorsal fin ridge
    create_box(f"{name}_Dorsal", (length * 0.28, 0.008, 0.018), (-0.02, 0.055, 0.016), col, mat_body, rotation=(0.35, 0, 0), parent=root)

    if eaten:
        # Exposed pale curved fish spine & ribcage across the eaten middle flank!
        create_cylinder(f"{name}_Spine", 0.0045, 0.0032, length * 0.56, (-0.03, 0, 0.035), col, mat_bone, rotation=(0, math.pi / 2, 0), segments=8, parent=root)
        for ri in range(7):
            rx = -length * 0.22 + ri * (length * 0.068)
            create_cylinder(f"{name}_Rib_{ri}", 0.0028, 0.0016, length * 0.24, (rx, -0.005, 0.034), col, mat_bone, rotation=(math.pi / 2, 0, 0.28), segments=6, parent=root)
    return root


mats_ref = None  # populated in main


def build_adjoining_room(col, mats):
    # Bounds: X in [-6.4, -2.0], Y in [-2.2, +2.0], Z in [0.0, 2.8]
    create_box("OtherRoom_Floor", (4.5, 4.4, 0.16), (-4.25, -0.1, -0.08), col, mats["tile_floor"])
    create_box("OtherRoom_Ceiling", (4.5, 4.4, 0.18), (-4.25, -0.1, 2.88), col, mats["other_wall"])
    create_box("OtherRoom_LeftWall", (0.18, 4.4, 2.9), (-6.45, -0.1, 1.4), col, mats["other_wall"])
    create_box("OtherRoom_BackWall", (4.5, 0.18, 2.9), (-4.25, -2.25, 1.4), col, mats["other_wall"])
    create_box("OtherRoom_FrontWall", (4.5, 0.18, 2.9), (-4.25, 2.05, 1.4), col, mats["other_wall"])

    # Overhead Fluorescent Ceiling Fixture (sickly dim greenish-warm midnight light)
    create_box("Fluorescent_Housing", (0.20, 1.15, 0.07), (-4.3, -0.1, 2.75), col, mats["dark_metal"])
    create_cylinder("Fluorescent_Tube", 0.022, 0.022, 1.05, (-4.3, -0.1, 2.70), col, mats["fluorescent"], rotation=(math.pi / 2, 0, 0))

    # Small Hallway Side Table + Corded Landline Telephone (near bedroom door: "隔壁房间电话铃响了")
    px, py = -2.55, 0.85
    create_box("PhoneTable_Top", (0.58, 0.44, 0.035), (px, py, 0.72), col, mats["dark_wood"], bevel=0.008)
    for lx in (-0.24, 0.24):
        for ly in (-0.17, 0.17):
            create_cylinder(f"PhoneLeg_{lx}_{ly}", 0.018, 0.016, 0.70, (px + lx, py + ly, 0.35), col, mats["dark_wood"])
    # Landline Telephone Base & Handset (left slightly askew after Mom's angry call!)
    create_box("Landline_Base", (0.20, 0.22, 0.06), (px, py, 0.765), col, mats["phone"], rotation=(0, 0, 0.18), bevel=0.01)
    create_box("Landline_Handset", (0.045, 0.22, 0.035), (px + 0.04, py - 0.01, 0.815), col, mats["phone"], rotation=(0, 0, 0.55), bevel=0.01)

    # ------------------------------------------------------------------
    # THE SURREAL TABLE WITH TWO MURKY FISH TANKS + TWO DEAD FISH IN FRONT!
    # Placed at X = -5.1, Y = -0.15, facing +X (toward doorway & camera!)
    # ------------------------------------------------------------------
    tx, ty = -5.15, -0.15
    table_top_z = 0.78
    create_box("FishTable_Top", (1.10, 1.95, 0.055), (tx, ty, table_top_z - 0.027), col, mats["dark_wood"], bevel=0.01)
    for lx in (-0.46, 0.46):
        for ly in (-0.86, 0.86):
            create_box(f"FishTable_Leg_{lx}_{ly}", (0.065, 0.065, table_top_z - 0.05), (tx + lx, ty + ly, (table_top_z - 0.05) * 0.5), col, mats["dark_wood"])

    def build_aquarium(tag, ax, ay, has_dead_fish=False):
        w, d, h = 0.42, 0.68, 0.44
        base_z = table_top_z
        # Dark plastic aquarium bottom & top trim rims
        create_box(f"{tag}_RimBot", (w + 0.02, d + 0.02, 0.03), (ax, ay, base_z + 0.015), col, mats["dark_metal"])
        create_box(f"{tag}_RimTop", (w + 0.02, d + 0.02, 0.03), (ax, ay, base_z + h), col, mats["dark_metal"])
        # 4 Thin Glass Walls (front +X, back -X, left -Y, right +Y)
        t = 0.008
        create_box(f"{tag}_GlassF", (t, d, h - 0.03), (ax + w * 0.5, ay, base_z + h * 0.5), col, mats["tank_glass"])
        create_box(f"{tag}_GlassB", (t, d, h - 0.03), (ax - w * 0.5, ay, base_z + h * 0.5), col, mats["tank_glass"])
        create_box(f"{tag}_GlassL", (w, t, h - 0.03), (ax, ay - d * 0.5, base_z + h * 0.5), col, mats["tank_glass"])
        create_box(f"{tag}_GlassR", (w, t, h - 0.03), (ax, ay + d * 0.5, base_z + h * 0.5), col, mats["tank_glass"])
        # Dark muddy gravel layer at bottom
        create_box(f"{tag}_Gravel", (w - 0.02, d - 0.02, 0.045), (ax, ay, base_z + 0.04), col, mats["gravel"])
        # Murky turbid greenish-brown water volume!
        create_box(f"{tag}_MurkyWater", (w - 0.022, d - 0.022, h - 0.11), (ax, ay, base_z + 0.06 + (h - 0.11) * 0.5), col, mats["murky_water"])

        if has_dead_fish:
            # Ghostly dead fish floating belly-tilted inside the murky second tank!
            df = build_fish_mesh(f"{tag}_DeadFishInside", (ax + 0.03, ay - 0.04, base_z + 0.24), math.radians(78), 0.24, col, mats["dead_fish_tank"], mats["fish_bone"], eaten=False)
            df.rotation_euler = Euler((math.radians(38), math.radians(18), math.radians(78)), 'XYZ')

    # Tank 1 (Empty murky water) & Tank 2 (Murky water with dead fish inside!)
    build_aquarium("FishTank_1_Empty", tx - 0.18, ty - 0.44, has_dead_fish=False)
    build_aquarium("FishTank_2_DeadFish", tx - 0.18, ty + 0.40, has_dead_fish=True)

    # Concave Ceramic Oval Dishes Right in Front of the Two Tanks (+X side of table)
    plate_x = tx + 0.27
    for pi, py_off in enumerate([-0.34, 0.32]):
        # Flat plate base + raised rim ring (looks like a genuine dinner dish!)
        create_cylinder(f"FishOffer_PlateBase_{pi}", 0.13, 0.175, 0.016, (plate_x, ty + py_off, table_top_z + 0.008), col, mats["ceramic"], segments=32)
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.172,
            minor_radius=0.009,
            major_segments=32,
            minor_segments=12,
            location=(plate_x, ty + py_off, table_top_z + 0.018),
        )
        rim = bpy.context.active_object
        rim.name = f"FishOffer_PlateRim_{pi}"
        link_obj(rim, col)
        rim.data.materials.append(mats["ceramic"])
        set_smooth(rim)

    # TWO DEAD / HALF-EATEN FISH LAID OUT SYMMETRICALLY IN FRONT OF THE TANKS!
    # ("在两个鱼缸的前面，也放着两条死掉的鱼，似乎是有点像吃过的鱼")
    build_fish_mesh("FrontDeadFish_1", (plate_x, ty - 0.34, table_top_z + 0.018), math.radians(84), 0.26, col, mats["eaten_fish"], mats["fish_bone"], eaten=True)
    build_fish_mesh("FrontDeadFish_2", (plate_x, ty + 0.32, table_top_z + 0.018), math.radians(-86), 0.25, col, mats["eaten_fish"], mats["fish_bone"], eaten=True)


# ---------------------------------------------------------------------------
# 3. Opposite High-Rise Building (Two Stepped Rooftops!) + Midnight City Skyline
# ---------------------------------------------------------------------------
def build_opposite_building_and_city(col, mats):
    # Our apartment is at Z=0 (approx 6th floor); exterior facade of our own building wraps around Y=2.15
    create_box("OwnBuilding_ExtBelow", (16.0, 0.4, 18.0), (-2.0, 2.25, -9.1), col, mats["urban_concrete"])

    # ------------------------------------------------------------------
    # OPPOSITE STEPPED RESIDENTIAL BUILDING (宜景大厦 style!)
    # 1) Closer Lower Setback Roof: X in [-7.5, +7.5], Y in [12.5, 16.8], Roof Deck at Z = -0.95m
    # 2) Upper Main Rooftop:       X in [-9.0, +9.0], Y in [16.8, 25.0], Roof Deck at Z = +1.75m
    # ------------------------------------------------------------------
    # Lower Closer Block (projects closer toward your bedroom window!)
    create_box("OppLower_Body", (15.0, 4.4, 18.0), (0.0, 14.7, -9.95), col, mats["urban_concrete"])
    create_box("OppLower_RoofDeck", (14.6, 4.1, 0.15), (0.0, 14.7, -0.95), col, mats["roof_deck"])
    # Parapet walls around Closer Lower Roof (top at Z = +0.05m — terrifying sheer drop below!)
    create_box("OppLower_ParapetFront", (15.0, 0.30, 1.05), (0.0, 12.65, -0.45), col, mats["urban_concrete"], bevel=0.02)
    create_box("OppLower_ParapetL", (0.30, 4.4, 1.05), (-7.35, 14.7, -0.45), col, mats["urban_concrete"])
    create_box("OppLower_ParapetR", (0.30, 4.4, 1.05), (7.35, 14.7, -0.45), col, mats["urban_concrete"])

    # Upper Main Rooftop Block (behind lower roof, slightly higher — "翻过了当时的那个屋顶，到了下面一个更近的屋顶")
    create_box("OppUpper_Body", (18.4, 8.4, 21.0), (0.0, 21.0, -8.75), col, mats["urban_concrete"])
    create_box("OppUpper_RoofDeck", (18.0, 8.0, 0.15), (0.0, 21.0, 1.75), col, mats["roof_deck"])
    # Upper Parapet Wall facing us (Y = 16.95, top at Z = +2.72m — right where they vault over!)
    create_box("OppUpper_ParapetFront", (18.4, 0.32, 1.02), (0.0, 16.96, 2.22), col, mats["urban_concrete"], bevel=0.02)
    create_box("OppUpper_ParapetL", (0.32, 8.4, 1.02), (-9.04, 21.0, 2.22), col, mats["urban_concrete"])
    create_box("OppUpper_ParapetR", (0.32, 8.4, 1.02), (9.04, 21.0, 2.22), col, mats["urban_concrete"])

    # Rooftop Stairwell Bulkhead, Metal Vent Pipes & Water Tank on Upper Roof (authentic Chinese high-rise!)
    create_box("Roof_StairHouse", (4.2, 3.6, 2.9), (-4.8, 21.5, 3.2), col, mats["urban_concrete"], bevel=0.03)
    create_box("Roof_StairDoor", (0.95, 0.12, 2.05), (-4.2, 19.68, 2.8), col, mats["dark_metal"])
    create_cylinder("Roof_WaterTank", 1.05, 1.05, 2.2, (5.2, 21.6, 3.35), col, mats["ac_unit"], segments=20)
    create_cylinder("Roof_TankLeg1", 0.08, 0.08, 0.8, (4.6, 21.2, 2.15), col, mats["dark_metal"])
    create_cylinder("Roof_TankLeg2", 0.08, 0.08, 0.8, (5.8, 21.2, 2.15), col, mats["dark_metal"])
    # Rooftop Antenna / Lightning Rod silhouette
    create_cylinder("Roof_Antenna", 0.03, 0.015, 4.5, (-5.5, 21.5, 6.8), col, mats["dark_metal"], segments=8)

    # Windows & AC Compressor Units on Opposite Building Facade (facing -Y toward your window!)
    lit_coords = {(-4.2, -3.8), (4.2, -6.8), (-1.4, -9.8)}
    for wz in [-3.8, -6.8, -9.8]:
        for wx in [-4.2, -1.4, 1.4, 4.2]:
            wmat = mats["lit_win_warm"] if (wx, wz) in lit_coords else mats["dark_window"]
            create_box(f"OppWinF_{wx}_{wz}", (1.55, 0.14, 1.45), (wx, 12.48, wz), col, mats["dark_metal"])
            create_box(f"OppWinG_{wx}_{wz}", (1.40, 0.08, 1.30), (wx, 12.44, wz), col, wmat)
            # Mounted exterior AC box beside every other window
            if int(abs(wx)) % 2 == 1:
                create_box(f"OppAC_{wx}_{wz}", (0.72, 0.32, 0.52), (wx + 1.12, 12.34, wz - 0.25), col, mats["ac_unit"], bevel=0.01)
                create_cylinder(f"OppACFan_{wx}_{wz}", 0.18, 0.18, 0.04, (wx + 1.12, 12.17, wz - 0.25), col, mats["dark_metal"], rotation=(math.pi / 2, 0, 0), segments=14)

    # Upper facade transition windows (between lower roof Z=-0.95 and upper roof Z=1.75)
    for wx in [-4.8, 0.0, 4.8]:
        wmat = mats["lit_win_cool"] if wx == 4.8 else mats["dark_window"]
        create_box(f"OppMidWinF_{wx}", (1.65, 0.14, 1.30), (wx, 16.78, 0.50), col, mats["dark_metal"])
        create_box(f"OppMidWinG_{wx}", (1.50, 0.08, 1.16), (wx, 16.74, 0.50), col, wmat)

    # ------------------------------------------------------------------
    # Distant Midnight High-Rise Skyline (Deep Urban Depth + Scattered Lit Windows)
    # ------------------------------------------------------------------
    towers = [
        (-22.0, 38.0, 12.0, 10.0, 38.0, 1),
        (-7.0, 46.0, 11.0, 10.0, 46.0, 2),
        (11.0, 42.0, 12.0, 11.0, 42.0, 3),
        (24.0, 34.0, 10.0, 10.0, 34.0, 4),
        (-16.0, 22.0, 9.0, 10.0, 28.0, 5),
        (18.0, 20.0, 9.0, 10.0, 26.0, 6),
    ]
    for idx, (tx, ty, tw, td, th, sd) in enumerate(towers):
        rng = random.Random(sd * 77)
        create_box(f"CityTower_{idx}", (tw, td, th), (tx, ty, th * 0.5 - 18.0), col, mats["urban_concrete"])
        # Scattered glowing midnight apartment windows
        for row in range(10):
            wz = -6.0 + row * 2.9
            if wz > th - 19.5:
                break
            for col_i in range(4):
                if rng.random() < 0.24:
                    wx = tx - tw * 0.34 + col_i * (tw * 0.22)
                    wmat = mats["lit_win_warm"] if rng.random() < 0.7 else mats["lit_win_cool"]
                    create_box(f"CityWin_{idx}_{row}_{col_i}", (1.1, 0.12, 1.25), (wx, ty - td * 0.5 - 0.06, wz), col, wmat)


# ---------------------------------------------------------------------------
# 4. The Rooftop Figures: Batou-Eyed Binocular Watcher + Middle-Schoolers w/ Backpacks!
# ---------------------------------------------------------------------------
def build_student_figure(name, location, yaw, pose, col, mats, has_binos=False,
                         is_girl=False, pack_mat=None):
    """
    Expressive middle-schooler figure in dark-navy & white school tracksuit + backpack.
    Poses: 'watcher_binos', 'vaulting_parapet', 'edge_cheerful', 'waving_behind'
    """
    root = bpy.data.objects.new(name, None)
    root.location = Vector(location)
    root.rotation_euler = Euler((0, 0, yaw), 'XYZ')
    link_obj(root, col)

    # Local -Y is facing toward your bedroom window!
    if pose == 'vaulting_parapet':
        # Climbing/straddling over the concrete parapet wall!
        add_limb(f"{name}_LegL_Up", (0.10, 0.0, 0.80), (0.12, -0.34, 0.62), 0.068, 0.050, col, mats["uniform_navy"], root)
        add_limb(f"{name}_LegL_Lo", (0.12, -0.34, 0.62), (0.13, -0.38, 0.18), 0.048, 0.036, col, mats["uniform_navy"], root)
        add_limb(f"{name}_LegR_Up", (-0.10, 0.05, 0.80), (-0.12, 0.30, 0.56), 0.068, 0.050, col, mats["uniform_navy"], root)
        add_limb(f"{name}_LegR_Lo", (-0.12, 0.30, 0.56), (-0.12, 0.34, 0.15), 0.048, 0.036, col, mats["uniform_navy"], root)
        torso_z = 1.06
        torso_lean = 0.28
    else:
        # Standing / perched
        add_limb(f"{name}_LegL_Up", (0.09, 0.0, 0.84), (0.10, -0.04, 0.45), 0.068, 0.048, col, mats["uniform_navy"], root)
        add_limb(f"{name}_LegL_Lo", (0.10, -0.04, 0.45), (0.10, -0.02, 0.06), 0.046, 0.036, col, mats["uniform_navy"], root)
        add_limb(f"{name}_LegR_Up", (-0.09, 0.0, 0.84), (-0.10, 0.05, 0.45), 0.068, 0.048, col, mats["uniform_navy"], root)
        add_limb(f"{name}_LegR_Lo", (-0.10, 0.05, 0.45), (-0.10, 0.08, 0.06), 0.046, 0.036, col, mats["uniform_navy"], root)
        torso_z = 1.08
        torso_lean = 0.08 if pose == 'watcher_binos' else 0.04

    torso = bpy.data.objects.new(f"{name}_TorsoPivot", None)
    torso.location = Vector((0, 0, torso_z - 0.16))
    torso.rotation_euler = Euler((torso_lean, 0, 0), 'XYZ')
    torso.parent = root
    link_obj(torso, col)

    # Chinese school tracksuit jacket (white upper chest + navy lower band!)
    create_cylinder(f"{name}_JacketLo", 0.155, 0.165, 0.24, (0, 0, 0.12), col, mats["uniform_navy"], parent=torso)
    create_cylinder(f"{name}_JacketHi", 0.165, 0.185, 0.26, (0, 0, 0.36), col, mats["uniform_white"], parent=torso)
    create_uv_sphere(f"{name}_Shoulders", 0.175, (0, 0, 0.46), col, mats["uniform_white"], scale=(1.15, 0.70, 0.55), parent=torso)

    # School Backpack strapped on back (+Y)!
    if pack_mat:
        create_box(f"{name}_Backpack", (0.28, 0.16, 0.36), (0.0, 0.19, 0.30), col, pack_mat, bevel=0.04, parent=torso)

    # Neck & Head
    create_cylinder(f"{name}_Neck", 0.045, 0.042, 0.10, (0, 0, 0.54), col, mats["skin"], parent=torso)
    head_c = Vector((0, 0, 0.65))
    create_uv_sphere(f"{name}_Head", 0.095, head_c, col, mats["skin"], scale=(0.88, 0.96, 1.12), parent=torso)
    create_uv_sphere(f"{name}_Hair", 0.102, head_c + Vector((0, 0.015, 0.025)), col, mats["hair"], scale=(0.92, 1.02, 1.02), parent=torso)
    if is_girl:
        # Ponytail silhouette
        create_uv_sphere(f"{name}_Ponytail", 0.055, head_c + Vector((0, 0.13, -0.02)), col, mats["hair"], scale=(0.8, 1.9, 0.8), rotation=(-0.45, 0, 0), parent=torso)

    # Pose-specific Arms & Haunting Batou-like Dark Binocular Eyes!
    if pose == 'watcher_binos':
        # Both hands raised holding black binoculars directly to face!
        add_limb(f"{name}_ArmL_Up", (0.19, 0.0, 0.45), (0.22, -0.16, 0.34), 0.048, 0.040, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmL_Lo", (0.22, -0.16, 0.34), (0.08, -0.20, 0.60), 0.038, 0.032, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmR_Up", (-0.19, 0.0, 0.45), (-0.22, -0.16, 0.34), 0.048, 0.040, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmR_Lo", (-0.22, -0.16, 0.34), (-0.08, -0.20, 0.60), 0.038, 0.032, col, mats["uniform_navy"], torso)

        # Haunting pitch-black Batou / Binocular double lens cylinders aimed straight at your window (-Y)!
        for s_tag, ex in [("L", 0.036), ("R", -0.036)]:
            create_cylinder(f"{name}_BinoTube_{s_tag}", 0.026, 0.020, 0.13, (ex, -0.14, 0.65), col, mats["batou_eye"], rotation=(math.pi / 2, 0, 0), parent=torso)
            create_cylinder(f"{name}_BinoGlint_{s_tag}", 0.022, 0.022, 0.008, (ex, -0.205, 0.65), col, mats["optical_lens"], rotation=(math.pi / 2, 0, 0), parent=torso)
    elif pose == 'vaulting_parapet':
        # Hands gripping concrete parapet wall to push over
        add_limb(f"{name}_ArmL_Up", (0.19, 0.0, 0.45), (0.24, -0.14, 0.22), 0.046, 0.038, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmL_Lo", (0.24, -0.14, 0.22), (0.18, -0.10, -0.02), 0.036, 0.030, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmR_Up", (-0.19, 0.0, 0.45), (-0.24, -0.10, 0.22), 0.046, 0.038, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmR_Lo", (-0.24, -0.10, 0.22), (-0.18, -0.04, -0.02), 0.036, 0.030, col, mats["uniform_navy"], torso)
    elif pose == 'edge_cheerful':
        # Standing right on the closer lower rooftop ledge, one arm casually lifted/balancing
        add_limb(f"{name}_ArmL_Up", (0.19, 0.0, 0.45), (0.34, -0.06, 0.56), 0.044, 0.036, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmL_Lo", (0.34, -0.06, 0.56), (0.44, -0.14, 0.72), 0.034, 0.028, col, mats["uniform_navy"], torso)
        create_uv_sphere(f"{name}_HandL", 0.032, (0.46, -0.16, 0.75), col, mats["skin"], parent=torso)
        add_limb(f"{name}_ArmR_Up", (-0.19, 0.0, 0.45), (-0.26, 0.04, 0.20), 0.044, 0.036, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmR_Lo", (-0.26, 0.04, 0.20), (-0.28, -0.06, 0.00), 0.034, 0.028, col, mats["uniform_navy"], torso)
        create_uv_sphere(f"{name}_HandR", 0.032, (-0.28, -0.08, -0.02), col, mats["skin"], parent=torso)
    else:
        # Waving / cheerful silhouette behind on upper rooftop
        add_limb(f"{name}_ArmL_Up", (0.19, 0.0, 0.45), (0.24, -0.02, 0.20), 0.046, 0.038, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmL_Lo", (0.24, -0.02, 0.20), (0.22, -0.12, 0.02), 0.036, 0.030, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmR_Up", (-0.19, 0.0, 0.45), (-0.32, -0.08, 0.62), 0.046, 0.038, col, mats["uniform_navy"], torso)
        add_limb(f"{name}_ArmR_Lo", (-0.32, -0.08, 0.62), (-0.38, -0.16, 0.84), 0.036, 0.030, col, mats["uniform_navy"], torso)

    return root


def build_rooftop_figures(col, mats):
    # 1. THE WATCHER (Batou black eyes / binoculars) standing right on the CLOSER LOWER ROOFTOP!
    #    Looking straight across at your bedroom window!
    build_student_figure(
        "Rooftop_Watcher_BatouBinos",
        location=(0.15, 13.35, -0.88),
        yaw=math.radians(4),
        pose='watcher_binos',
        col=col,
        mats=mats,
        has_binos=True,
        is_girl=False,
        pack_mat=mats["pack_teal"],
    )

    # 2. Middle-school girl with backpack already on the CLOSER LOWER ROOFTOP near the front edge!
    build_student_figure(
        "Rooftop_Student2_GirlEdge",
        location=(-1.45, 13.05, -0.88),
        yaw=math.radians(-18),
        pose='edge_cheerful',
        col=col,
        mats=mats,
        is_girl=True,
        pack_mat=mats["pack_red"],
    )

    # 3. Middle-school boy mid-vault climbing OVER the UPPER PARAPET WALL onto the closer lower roof!
    build_student_figure(
        "Rooftop_Student3_Vaulting",
        location=(1.85, 16.95, 2.02),
        yaw=math.radians(-8),
        pose='vaulting_parapet',
        col=col,
        mats=mats,
        is_girl=False,
        pack_mat=mats["pack_red"],
    )

    # 4. Fourth middle-schooler standing behind on the UPPER ROOFTOP waving casually ("甚至似乎还挺高兴")
    build_student_figure(
        "Rooftop_Student4_UpperWaving",
        location=(-0.65, 17.65, 1.82),
        yaw=math.radians(12),
        pose='waving_behind',
        col=col,
        mats=mats,
        is_girl=True,
        pack_mat=mats["pack_teal"],
    )


# ---------------------------------------------------------------------------
# 5. Midnight Sky, Volumetric City Haze, Noir Lighting & 4 Cameras
# ---------------------------------------------------------------------------
def build_world_and_lighting(col, mats):
    scene = bpy.context.scene
    world = bpy.data.worlds.new("MidnightCity_World")
    scene.world = world
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.55

    # Vertical gradient: dim sodium-blue urban horizon glow -> deep midnight indigo sky above
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.09, 0.13, 0.19, 1.0)  # Urban midnight horizon haze
    e_mid = ramp.color_ramp.elements.new(0.18)
    e_mid.color = (0.04, 0.07, 0.14, 1.0)
    ramp.color_ramp.elements[2].position = 0.65
    ramp.color_ramp.elements[2].color = (0.008, 0.015, 0.035, 1.0)  # Deep night zenith
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Subtle Volumetric Night Mist across the urban abyss ONLY (between Y=4 and Y=55 so interiors stay crisp!)
    mist_mat = bpy.data.materials.new("Mat_MidnightHaze")
    mnt = mist_mat.node_tree
    mnt.nodes.clear()
    mout = mnt.nodes.new("ShaderNodeOutputMaterial")
    vscat = mnt.nodes.new("ShaderNodeVolumeScatter")
    vscat.inputs["Color"].default_value = (0.45, 0.58, 0.72, 1.0)
    vscat.inputs["Density"].default_value = 0.0075
    vscat.inputs["Anisotropy"].default_value = 0.55
    mnt.links.new(vscat.outputs["Volume"], mout.inputs["Volume"])
    mist_box = create_box("Atmosphere_CityNightMist", (48.0, 52.0, 36.0), (0.0, 30.0, 4.0), col, mist_mat)
    mist_box.display_type = 'WIRE'

    # 1. Cold Pale Moonlight / Midnight Urban Sky Light (rim-lights the rooftop figures & spills into dark bedroom!)
    moon = bpy.data.lights.new("Light_MidnightMoon", type='SUN')
    moon.energy = 0.85
    moon.color = (0.58, 0.76, 1.0)
    moon.angle = math.radians(4.5)
    moon_obj = bpy.data.objects.new("Light_MidnightMoon", moon)
    moon_obj.rotation_euler = Euler((math.radians(52), math.radians(-18), math.radians(155)), 'XYZ')
    link_obj(moon_obj, col)

    # 2. Eerie Sodium-Amber Street Glow rising from the deep chasm below between the buildings!
    chasm = bpy.data.lights.new("Light_CityChasmSodium", type='AREA')
    chasm.shape = 'RECTANGLE'
    chasm.size = 16.0
    chasm.size_y = 6.0
    chasm.energy = 1400.0
    chasm.color = (1.0, 0.56, 0.22)
    chasm_obj = bpy.data.objects.new("Light_CityChasmSodium", chasm)
    chasm_obj.location = Vector((0.0, 8.0, -7.0))
    direction = Vector((0.0, 14.5, 1.0)) - chasm_obj.location
    chasm_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(chasm_obj, col)

    # 3. Cold Cyan-Blue Rooftop Rim Light from behind the opposite building so the watcher & students pop clearly!
    roof_rim = bpy.data.lights.new("Light_RooftopBackRim", type='AREA')
    roof_rim.shape = 'RECTANGLE'
    roof_rim.size = 12.0
    roof_rim.size_y = 4.0
    roof_rim.energy = 950.0
    roof_rim.color = (0.52, 0.78, 1.0)
    roof_rim_obj = bpy.data.objects.new("Light_RooftopBackRim", roof_rim)
    roof_rim_obj.location = Vector((1.0, 22.0, 7.5))
    direction = Vector((0.0, 14.2, 0.4)) - roof_rim_obj.location
    roof_rim_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(roof_rim_obj, col)

    # 4. Subtle Cool Window Fill into your darkened bedroom (so desk, binoculars, & rumpled bed read clearly!)
    win_fill = bpy.data.lights.new("Light_BedroomWindowMoonFill", type='AREA')
    win_fill.shape = 'RECTANGLE'
    win_fill.size = 2.0
    win_fill.size_y = 1.3
    win_fill.energy = 24.0
    win_fill.color = (0.52, 0.72, 1.0)
    win_fill_obj = bpy.data.objects.new("Light_BedroomWindowMoonFill", win_fill)
    win_fill_obj.location = Vector((0.0, 2.08, 1.68))
    direction = Vector((0.2, -0.4, 0.75)) - win_fill_obj.location
    win_fill_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(win_fill_obj, col)

    # 5. Unfamiliar Adjoining Room Overhead Fluorescent Light (sickly pale greenish-warm glow on the murky fish tanks!)
    fluo = bpy.data.lights.new("Light_AdjoiningRoomFluorescent", type='AREA')
    fluo.shape = 'RECTANGLE'
    fluo.size = 0.25
    fluo.size_y = 1.15
    fluo.energy = 95.0
    fluo.color = (0.86, 0.96, 0.78)
    fluo_obj = bpy.data.objects.new("Light_AdjoiningRoomFluorescent", fluo)
    fluo_obj.location = Vector((-4.3, -0.1, 2.62))
    fluo_obj.rotation_euler = Euler((0, 0, 0), 'XYZ')
    link_obj(fluo_obj, col)

    # Dedicated subtle soft spotlight highlighting the two murky tanks & dead fish on the table
    tank_spot = bpy.data.lights.new("Light_FishTableFocus", type='AREA')
    tank_spot.shape = 'RECTANGLE'
    tank_spot.size = 0.8
    tank_spot.size_y = 1.6
    tank_spot.energy = 38.0
    tank_spot.color = (0.88, 0.98, 0.82)
    tank_spot_obj = bpy.data.objects.new("Light_FishTableFocus", tank_spot)
    tank_spot_obj.location = Vector((-4.4, -0.15, 2.05))
    direction = Vector((-5.05, -0.15, 0.92)) - tank_spot_obj.location
    tank_spot_obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    link_obj(tank_spot_obj, col)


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


def build_cameras(col):
    # 1. Main Shot: Inside your darkened bedroom behind the desk, binoculars on sill & turned-off lamp,
    #    staring straight out the midnight window at the stepped rooftops & Batou-eyed watcher!
    cam_main = add_camera(
        "Cam_01_Bedroom_Window_Main",
        location=(-0.32, 0.28, 1.34),
        target=(0.12, 13.6, 0.50),
        lens=26.0,
        fstop=4.5,
        col=col,
    )
    cam_main.data.dof.focus_distance = 13.5

    # 2. Binocular Telephoto View: Peering straight across the chasm onto the opposite stepped rooftops!
    cam_bino = add_camera(
        "Cam_02_Binocular_RooftopZoom",
        location=(0.10, 1.85, 1.48),
        target=(0.10, 14.5, 0.72),
        lens=88.0,
        fstop=4.0,
        col=col,
    )
    cam_bino.data.dof.focus_distance = 12.2

    # 3. Unfamiliar Adjoining Room: The Two Murky Fish Tanks + Two Dead/Eaten Fish Laid Out in Front!
    cam_fish = add_camera(
        "Cam_03_Murky_FishTanks",
        location=(-3.38, -0.52, 1.44),
        target=(-5.05, -0.06, 0.96),
        lens=34.0,
        fstop=2.8,
        col=col,
    )

    # 4. Wide Bedroom Overview: From window-right corner looking back across the tucked bed, desk,
    #    glowing red midnight clock, AND the ajar doorway on the left spilling light from the fish room!
    cam_bed = add_camera(
        "Cam_04_Bedroom_Layout_Wide",
        location=(1.55, 1.65, 1.82),
        target=(-0.75, -0.85, 0.80),
        lens=21.0,
        fstop=5.6,
        col=col,
        dof=False,
    )

    bpy.context.scene.camera = cam_main
    return [cam_main, cam_bino, cam_fish, cam_bed]


def configure_render():
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 6
    scene.cycles.volume_bounces = 1

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = 'PNG'

    try:
        scene.view_settings.view_transform = 'AgX'
        scene.view_settings.look = 'AgX - Punchy'
    except Exception:
        pass
    scene.view_settings.exposure = 0.35


def main():
    global mats_ref
    clear_scene()

    col_bed = make_collection("01_Bedroom_SmallRoom")
    col_other = make_collection("02_AdjoiningRoom_FishTanks")
    col_opp = make_collection("03_OppositeBuilding_And_City")
    col_figs = make_collection("04_Rooftop_Watcher_And_Students")
    col_cam = make_collection("05_Lighting_And_Cameras")

    mats = build_materials()
    mats_ref = mats

    build_bedroom(col_bed, mats)
    build_adjoining_room(col_other, mats)
    build_opposite_building_and_city(col_opp, mats)
    build_rooftop_figures(col_figs, mats)
    build_world_and_lighting(col_cam, mats)
    cameras = build_cameras(col_cam)

    configure_render()
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print(f"SAVED BLEND: {BLEND_OUT}")

    # Render quick previews of all 4 cameras for visual inspection
    scene = bpy.context.scene
    scene.cycles.samples = 32
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    for cam in cameras:
        scene.camera = cam
        out_png = os.path.join(PREVIEW_DIR, f"{cam.name}.png")
        scene.render.filepath = out_png
        bpy.ops.render.render(write_still=True)
        print(f"RENDERED: {out_png}")

    # Save final .blend with Main Camera active
    scene.camera = cameras[0]
    scene.cycles.samples = 64
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
    print("DONE!")


if __name__ == "__main__":
    main()
