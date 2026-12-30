"""
Exports the Dream Campus environment (without static characters or Cycles mist box)
to a web-ready glTF Binary (.glb) with real embedded image textures so Three.js
renders crisp brickwork, wet puddles, oak floor planks, stonework, and autumn foliage!
"""

import bpy
import bmesh
import math
import os
import sys
import random
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

import dream_campus as dc

OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)
ENV_GLB = os.path.join(OUT_DIR, "dream_campus_env.glb")


# ---------------------------------------------------------------------------
# Fast Pure-Python Seamless Image Texture Generators (Packed into GLB!)
# ---------------------------------------------------------------------------
def make_image(name, size, pixel_fn, is_data=False):
    img = bpy.data.images.new(name, width=size, height=size, alpha=False)
    if is_data:
        img.colorspace_settings.name = 'Non-Color'
    pixels = [0.0] * (size * size * 4)
    idx = 0
    for y in range(size):
        v = y / size
        for x in range(size):
            u = x / size
            r, g, b = pixel_fn(u, v)
            pixels[idx] = r
            pixels[idx + 1] = g
            pixels[idx + 2] = b
            pixels[idx + 3] = 1.0
            idx += 4
    img.pixels.foreach_set(pixels)
    img.pack()
    return img


def hash2(ix, iy):
    n = math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123
    return n - math.floor(n)


def smooth_noise(u, v, period):
    x = u * period
    y = v * period
    ix = math.floor(x)
    iy = math.floor(y)
    fx = x - ix
    fy = y - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    ix0 = ix % period
    iy0 = iy % period
    ix1 = (ix + 1) % period
    iy1 = (iy + 1) % period
    a = hash2(ix0, iy0)
    b = hash2(ix1, iy0)
    c = hash2(ix0, iy1)
    d = hash2(ix1, iy1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy


def fbm(u, v, base_period=6):
    val = 0.0
    amp = 0.55
    p = base_period
    for _ in range(3):
        val += amp * smooth_noise(u, v, p)
        p *= 2
        amp *= 0.5
    return min(1.0, max(0.0, val))


def build_web_textures():
    tex = {}

    # 1. Brick Albedo (256x256 seamless)
    def brick_px(u, v):
        rows = 12
        cols = 6
        ry = v * rows
        row_i = int(math.floor(ry))
        fy = ry - row_i
        rx = u * cols + (0.5 if row_i % 2 == 1 else 0.0)
        col_i = int(math.floor(rx))
        fx = rx - col_i
        if fy < 0.09 or fx < 0.045:
            m = 0.36 + 0.05 * hash2(col_i, row_i)
            return (m, m * 0.94, m * 0.86)
        h = hash2(col_i % cols, row_i % rows)
        grime = 0.78 + 0.25 * smooth_noise(u, v, 8)
        r = (0.28 + 0.14 * h) * grime
        g = (0.095 + 0.045 * h) * grime
        b = (0.068 + 0.03 * h) * grime
        return (r, g, b)

    tex["brick"] = make_image("Tex_Brick", 256, brick_px)

    # 2. Limestone Ashlar Blocks (256x256 seamless)
    def stone_px(u, v):
        rows = 8
        cols = 4
        ry = v * rows
        row_i = int(math.floor(ry))
        fy = ry - row_i
        rx = u * cols + (0.5 if row_i % 2 == 1 else 0.0)
        col_i = int(math.floor(rx))
        fx = rx - col_i
        if fy < 0.06 or fx < 0.03:
            return (0.18, 0.17, 0.16)
        h = hash2(col_i % cols, row_i % rows)
        n = smooth_noise(u, v, 10)
        base = 0.34 + 0.09 * h + 0.06 * n
        return (base, base * 0.95, base * 0.88)

    tex["stone"] = make_image("Tex_Stone", 256, stone_px)

    # 3. Wet Campus Road Albedo + Puddle Roughness (256x256 seamless)
    def road_albedo_px(u, v):
        rows = 16
        cols = 8
        ry = v * rows
        row_i = int(math.floor(ry))
        fy = ry - row_i
        rx = u * cols + (0.5 if row_i % 2 == 1 else 0.0)
        col_i = int(math.floor(rx))
        fx = rx - col_i
        puddle = fbm(u, v, 4)
        wet_dark = 0.65 if puddle < 0.48 else 1.0
        if fy < 0.08 or fx < 0.06:
            return (0.045 * wet_dark, 0.048 * wet_dark, 0.058 * wet_dark)
        h = hash2(col_i % cols, row_i % rows)
        c = (0.10 + 0.04 * h) * wet_dark
        return (c * 0.95, c * 0.98, c * 1.08)

    def road_rough_px(u, v):
        p = fbm(u, v, 4)
        # Smooth puddle transition: mirror wet (0.06) vs damp stone (0.62)
        t = min(1.0, max(0.0, (p - 0.42) / 0.16))
        r = 0.06 + 0.56 * t
        return (r, r, r)

    tex["road_albedo"] = make_image("Tex_RoadAlbedo", 256, road_albedo_px)
    tex["road_rough"] = make_image("Tex_RoadRough", 256, road_rough_px, is_data=True)

    # 4. Oak Wood Planks (256x256)
    def wood_px(u, v):
        rows = 10
        ry = v * rows
        row_i = int(math.floor(ry))
        fy = ry - row_i
        if fy < 0.045:
            return (0.06, 0.03, 0.015)
        grain = 0.5 + 0.5 * math.sin((v * 42.0 + smooth_noise(u, v, 8) * 3.0))
        h = hash2(row_i, 3)
        r = 0.24 + 0.12 * h + 0.05 * grain
        g = 0.13 + 0.07 * h + 0.03 * grain
        b = 0.06 + 0.03 * h + 0.015 * grain
        return (r, g, b)

    tex["wood"] = make_image("Tex_Wood", 256, wood_px)

    # 5. Bark (128x128)
    def bark_px(u, v):
        n = fbm(u * 2.0 % 1.0, v * 0.5 % 1.0, 8)
        r = 0.08 + 0.10 * n
        g = 0.055 + 0.07 * n
        b = 0.038 + 0.045 * n
        return (r, g, b)

    tex["bark"] = make_image("Tex_Bark", 128, bark_px)

    return tex


def make_web_mat(name, base_color=(0.5, 0.5, 0.5, 1.0), roughness=0.65, metallic=0.0,
                 albedo_img=None, rough_img=None, uv_scale=(1.0, 1.0),
                 emission=None, emission_strength=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (uv_scale[0], uv_scale[1], 1.0)
    nt.links.new(tc.outputs["UV"], mp.inputs["Vector"])

    if albedo_img is not None:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = albedo_img
        nt.links.new(mp.outputs["Vector"], t.inputs["Vector"])
        nt.links.new(t.outputs["Color"], bsdf.inputs["Base Color"])

    if rough_img is not None:
        tr = nt.nodes.new("ShaderNodeTexImage")
        tr.image = rough_img
        nt.links.new(mp.outputs["Vector"], tr.inputs["Vector"])
        nt.links.new(tr.outputs["Color"], bsdf.inputs["Roughness"])

    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    if alpha < 0.99:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = 'BLEND' if hasattr(mat, 'blend_method') else 'OPAQUE'

    return mat


def auto_box_uv(obj, scale=0.25):
    """Fast cubic/box UV projection in world-scaled meters so every exported mesh tiles cleanly in glTF!"""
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
        for loop_idx in poly.loop_indices:
            v = mesh.vertices[mesh.loops[loop_idx].vertex_index].co
            vx, vy, vz = v.x * sx, v.y * sy, v.z * sz
            if az >= ax and az >= ay:
                uv_layer[loop_idx].uv = (vx * scale, vy * scale)
            elif ax >= ay and ax >= az:
                uv_layer[loop_idx].uv = (vy * scale, vz * scale)
            else:
                uv_layer[loop_idx].uv = (vx * scale, vz * scale)


def build_web_materials(tex):
    mats = {
        "wet_road": make_web_mat("Mat_WetRoad", roughness=0.2, albedo_img=tex["road_albedo"], rough_img=tex["road_rough"], uv_scale=(0.38, 0.38)),
        "limestone": make_web_mat("Mat_Limestone", roughness=0.58, albedo_img=tex["stone"], uv_scale=(0.45, 0.45)),
        "limestone_wall": make_web_mat("Mat_LimestoneWall", roughness=0.68, albedo_img=tex["stone"], uv_scale=(0.45, 0.45)),
        "brick": make_web_mat("Mat_CampusBrick", roughness=0.78, albedo_img=tex["brick"], uv_scale=(0.35, 0.35)),
        "stone_trim": make_web_mat("Mat_StoneTrim", base_color=(0.42, 0.39, 0.34, 1.0), roughness=0.68),
        "slate_roof": make_web_mat("Mat_SlateRoof", base_color=(0.09, 0.11, 0.15, 1.0), roughness=0.48),
        "clear_glass": make_web_mat("Mat_ClearGlass", base_color=(0.75, 0.85, 0.95, 1.0), roughness=0.06, alpha=0.22),
        "warm_window": make_web_mat("Mat_WarmWindow", base_color=(1.0, 0.82, 0.50, 1.0), roughness=0.18, emission=(1.0, 0.72, 0.36, 1.0), emission_strength=2.2),
        "cool_window": make_web_mat("Mat_CoolWindow", base_color=(0.18, 0.27, 0.42, 1.0), roughness=0.10, emission=(0.32, 0.48, 0.76, 1.0), emission_strength=0.4),
        "wrought_iron": make_web_mat("Mat_WroughtIron", base_color=(0.06, 0.065, 0.075, 1.0), roughness=0.35, metallic=0.85),
        "lamp_glow": make_web_mat("Mat_LampGlow", base_color=(1.0, 0.90, 0.65, 1.0), roughness=0.1, emission=(1.0, 0.80, 0.42, 1.0), emission_strength=4.5),
        "warm_wood": make_web_mat("Mat_WarmWood", roughness=0.40, albedo_img=tex["wood"], uv_scale=(0.8, 0.8)),
        "wood_floor": make_web_mat("Mat_WoodFloor", roughness=0.34, albedo_img=tex["wood"], uv_scale=(0.45, 0.45)),
        "plaster": make_web_mat("Mat_Plaster", base_color=(0.74, 0.69, 0.61, 1.0), roughness=0.84),
        "chalkboard": make_web_mat("Mat_Chalkboard", base_color=(0.06, 0.14, 0.095, 1.0), roughness=0.78),
        "paper": make_web_mat("Mat_Paper", base_color=(0.94, 0.91, 0.84, 1.0), roughness=0.85),
        "ceramic": make_web_mat("Mat_Ceramic", base_color=(0.88, 0.86, 0.82, 1.0), roughness=0.18),
        "lawn": make_web_mat("Mat_CampusLawn", base_color=(0.11, 0.16, 0.055, 1.0), roughness=0.90),
        "bark": make_web_mat("Mat_Bark", roughness=0.90, albedo_img=tex["bark"], uv_scale=(0.8, 0.8)),
        "foliage_gold": make_web_mat("Mat_FoliageGold", base_color=(0.88, 0.56, 0.12, 1.0), roughness=0.58),
        "foliage_amber": make_web_mat("Mat_FoliageAmber", base_color=(0.76, 0.30, 0.07, 1.0), roughness=0.58),
        "foliage_crimson": make_web_mat("Mat_FoliageCrimson", base_color=(0.58, 0.11, 0.07, 1.0), roughness=0.58),
        "foliage_olive": make_web_mat("Mat_FoliageOlive", base_color=(0.35, 0.37, 0.11, 1.0), roughness=0.60),
    }
    return mats


def main():
    dc.clear_scene()
    col_env = dc.make_collection("Environment")
    col_arch = dc.make_collection("Architecture")
    col_class = dc.make_collection("Classroom")
    col_trees = dc.make_collection("Foliage")
    col_props = dc.make_collection("Props")

    tex = build_web_textures()
    mats = build_web_materials(tex)

    dc.build_environment(col_env, mats)
    dc.build_architecture(col_arch, col_class, mats)
    dc.build_foliage_and_leaves(col_trees, mats)
    dc.build_props(col_props, mats)

    # Remove Blender point lights before glTF export (we place clean web-optimized lights in Three.js)
    for obj in list(bpy.data.objects):
        if obj.type == 'LIGHT':
            bpy.data.objects.remove(obj, do_unlink=True)

    # Apply bevel modifiers & generate clean world-scale box UVs on every mesh
    for obj in list(bpy.data.objects):
        if obj.type == 'MESH':
            auto_box_uv(obj, scale=0.35)

    bpy.ops.export_scene.gltf(
        filepath=ENV_GLB,
        export_format='GLB',
        export_materials='EXPORT',
        export_image_format='AUTO',
        export_apply=True,
        export_yup=True,
    )
    size_kb = os.path.getsize(ENV_GLB) / 1024.0
    print(f"EXPORTED WEB ENVIRONMENT GLB: {ENV_GLB} ({size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
