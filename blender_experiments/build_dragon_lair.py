"""
Builds & exports the ancient Skyrim-inspired Mountaintop Dragon Lair (Word Wall,
volcanic basalt crag anchor, stepped stone sanctuary, broken rune columns,
glittering gold hoard, bleached bones, and twin ritual braziers) as public/models/dragon_lair.glb.
"""

import bpy
import bmesh
import math
import os
import random
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_FILE = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models", "dragon_lair.glb"))
os.makedirs(os.path.dirname(OUT_FILE), exist_ok=True)
random.seed(42)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, rough=0.78, metal=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def add_mesh(name, bm, mat, col, smooth=True):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    obj.data.materials.append(mat)
    if smooth:
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
        obj.data.update()
    return obj


def bm_box(size, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.04):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=2, affect='EDGES', clamp_overlap=True)
    xf = Matrix.Translation(loc) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    return bm


def bm_cyl(r1, r2, depth, segs=18, loc=(0, 0, 0), rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    xf = Matrix.Translation(loc) @ Euler(rot, 'XYZ').to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    return bm


def build_lair():
    clear_scene()
    col = bpy.context.scene.collection

    mats = {
        "basalt": make_mat("Mat_LairAlpineRock", (0.34, 0.36, 0.39, 1.0), rough=0.88),
        "stone": make_mat("Mat_LairNordicStone", (0.28, 0.28, 0.30, 1.0), rough=0.84),
        "stone_dark": make_mat("Mat_LairScorchedStone", (0.14, 0.13, 0.14, 1.0), rough=0.88),
        "snow": make_mat("Mat_LairSnowCap", (0.86, 0.89, 0.94, 1.0), rough=0.72),
        "rune": make_mat("Mat_DragonRune", (0.25, 0.95, 0.85, 1.0), rough=0.25,
                         emission=(0.22, 0.92, 0.82, 1.0), emission_strength=4.5),
        "gold": make_mat("Mat_HoardGold", (0.94, 0.72, 0.18, 1.0), rough=0.24, metal=0.92),
        "bronze": make_mat("Mat_HoardBronze", (0.72, 0.44, 0.18, 1.0), rough=0.34, metal=0.85),
        "steel": make_mat("Mat_HoardSteel", (0.68, 0.72, 0.76, 1.0), rough=0.28, metal=0.90),
        "bone": make_mat("Mat_BleachedBone", (0.82, 0.78, 0.68, 1.0), rough=0.76),
        "iron": make_mat("Mat_LairIron", (0.12, 0.11, 0.12, 1.0), rough=0.45, metal=0.82),
        "ember": make_mat("Mat_LairEmber", (0.78, 0.18, 0.03, 1.0), rough=0.55,
                          emission=(0.95, 0.24, 0.03, 1.0), emission_strength=1.55),
    }

    # 1. Grounded Ancient Nordic Stone Retaining Plinth (sinks 4.5m cleanly into the solid mountain summit plateau!)
    bm_crag = bmesh.new()
    rings = [
        (-4.5, 13.0), (-2.2, 12.1), (-0.4, 11.3), (0.0, 10.8)
    ]
    segs = 32
    v_rings = []
    for z, rad in rings:
        ring = []
        for s in range(segs):
            a = 2 * math.pi * s / segs
            jag = 1.0 + 0.04 * math.sin(a * 6.0 + z * 0.5)
            r = rad * (1.0 if z >= -0.4 else jag)
            ring.append(bm_crag.verts.new((math.cos(a) * r, math.sin(a) * r, z)))
        v_rings.append(ring)
    for ir in range(len(v_rings) - 1):
        for s in range(segs):
            ns = (s + 1) % segs
            bm_crag.faces.new((v_rings[ir][s], v_rings[ir][ns], v_rings[ir + 1][ns], v_rings[ir + 1][s]))
    bm_crag.faces.new(v_rings[-1])
    bm_crag.faces.new(list(reversed(v_rings[0])))
    add_mesh("Lair_StonePlinth", bm_crag, mats["basalt"], col, smooth=False)

    # 2. Spacious Stepped Circular Ancient Nordic Sanctuary Platform + Scorched Perch Nest
    add_mesh("Lair_OuterStep", bm_cyl(10.6, 10.2, 0.52, segs=28, loc=(0, 0, 0.24)), mats["stone"], col, smooth=False)
    add_mesh("Lair_InnerDeck", bm_cyl(9.2, 8.9, 0.44, segs=28, loc=(0, 0, 0.60)), mats["stone"], col, smooth=False)
    add_mesh("Lair_ScorchedNest", bm_cyl(4.6, 4.3, 0.22, segs=24, loc=(0, -0.8, 0.86)), mats["stone_dark"], col, smooth=True)
    # Central Perch Altar Stone (top Z = 1.15m — plenty of room away from Word Wall & columns!)
    add_mesh("Lair_PerchAltar", bm_cyl(3.0, 2.6, 0.38, segs=16, loc=(0, -0.8, 1.03)), mats["stone"], col, smooth=False)

    # Ring of glowing ember fissures around the scorched nest
    for i in range(10):
        a = 2 * math.pi * i / 10
        ex, ey = math.cos(a) * 3.3, -0.8 + math.sin(a) * 3.3
        add_mesh(f"Lair_EmberCrack_{i}", bm_box((0.9, 0.14, 0.08), (ex, ey, 0.97), (0, 0, a + 0.4), bevel=0.01), mats["ember"], col)

    # 3. Iconic Curved Skyrim Ancient Word Wall (spacious 8.2m radius behind the perch so tail NEVER clips!)
    wall_radius = 8.2
    wall_slabs = 9
    for i in range(wall_slabs):
        t = (i / (wall_slabs - 1)) - 0.5  # -0.5 .. +0.5
        ang = math.pi * 0.5 + t * 1.44    # Centered at +Y (North) facing -Y (Whiterun!)
        wx = math.cos(ang) * wall_radius
        wy = math.sin(ang) * wall_radius
        h = 6.6 - abs(t) * 5.0 + (0.35 if i % 2 == 0 else -0.15)
        w = 1.90
        d = 1.20
        rot_z = ang - math.pi * 0.5
        add_mesh(f"WordWall_Slab_{i}", bm_box((w, d, h), (wx, wy, 0.8 + h * 0.5), (0.08, 0, rot_z), bevel=0.07), mats["stone"], col, smooth=False)
        add_mesh(f"WordWall_Snow_{i}", bm_box((w * 0.88, d * 0.82, 0.28), (wx, wy, 0.8 + h + 0.08), (0.08, 0, rot_z), bevel=0.06), mats["snow"], col)

        if 1 <= i <= wall_slabs - 2:
            in_x = math.cos(ang) * (wall_radius - 0.65)
            in_y = math.sin(ang) * (wall_radius - 0.65)
            for row in range(3):
                rz = 2.0 + row * 1.15
                if rz > h - 0.3:
                    continue
                add_mesh(
                    f"WordRune_{i}_{row}_a",
                    bm_box((0.12, 0.08, 0.62), (in_x, in_y, rz), (0, 0.28 * ((i + row) % 3 - 1), rot_z), bevel=0.01),
                    mats["rune"], col
                )
                add_mesh(
                    f"WordRune_{i}_{row}_b",
                    bm_box((0.46, 0.08, 0.11), (in_x, in_y, rz + 0.12), (0, -0.35, rot_z), bevel=0.01),
                    mats["rune"], col
                )

    # 4. Flanking Ancient Nordic Columns (at 9.0m radius — wide clear arena around the perched dragon!)
    col_angles = [-0.24, 0.14, math.pi - 0.14, math.pi + 0.24, -0.74, math.pi + 0.74]
    col_heights = [4.9, 3.3, 5.2, 2.8, 3.9, 4.3]
    for idx, (ang, ch) in enumerate(zip(col_angles, col_heights)):
        cx = math.cos(ang) * 9.0
        cy = math.sin(ang) * 9.0
        add_mesh(f"Lair_ColBase_{idx}", bm_box((1.35, 1.35, 0.65), (cx, cy, 0.8 + 0.32), (0, 0, ang), bevel=0.05), mats["stone"], col, smooth=False)
        add_mesh(f"Lair_ColShaft_{idx}", bm_cyl(0.50, 0.44, ch, segs=10, loc=(cx, cy, 1.1 + ch * 0.5)), mats["stone"], col, smooth=False)
        if ch > 4.0:
            add_mesh(f"Lair_ColCap_{idx}", bm_box((1.28, 1.28, 0.42), (cx, cy, 1.1 + ch + 0.18), (0, 0, ang), bevel=0.05), mats["stone"], col, smooth=False)
            add_mesh(f"Lair_ColSnow_{idx}", bm_box((1.12, 1.12, 0.18), (cx, cy, 1.1 + ch + 0.44), (0, 0, ang), bevel=0.04), mats["snow"], col)

    # 5. Twin Massive Ritual Fire Braziers facing Whiterun (wide at X=±6.2, Y=-6.8 — completely clear of dragon!)
    for side, bx in [("L", -6.2), ("R", 6.2)]:
        by = -6.8
        add_mesh(f"Lair_BrazierPedestal_{side}", bm_cyl(0.85, 0.68, 1.5, segs=8, loc=(bx, by, 1.25)), mats["stone"], col, smooth=False)
        add_mesh(f"Lair_BrazierBowl_{side}", bm_cyl(0.58, 1.15, 0.72, segs=12, loc=(bx, by, 2.25)), mats["iron"], col)
        add_mesh(f"Lair_BrazierCoals_{side}", bm_cyl(0.76, 0.82, 0.18, segs=12, loc=(bx, by, 2.40)), mats["ember"], col)

    # 6. Glittering Ancient Dragon Gold Hoard (mounds of coins, chalices, golden chests, fallen greatsword)
    hoard_spots = [
        (-3.2, 2.4, 1.45, 0.72),
        (3.1, 2.1, 1.35, 0.66),
        (-1.8, 3.6, 1.20, 0.58),
        (1.6, 3.5, 1.15, 0.52),
        (3.9, -1.6, 0.95, 0.42),
    ]
    for hi, (hx, hy, hr, hh) in enumerate(hoard_spots):
        bm_pile = bmesh.new()
        bmesh.ops.create_icosphere(bm_pile, subdivisions=2, radius=1.0)
        for v in bm_pile.verts:
            v.co.x *= hr * (0.9 + 0.22 * math.sin(v.co.y * 5 + hi))
            v.co.y *= hr * (0.9 + 0.22 * math.cos(v.co.x * 5 - hi))
            v.co.z = max(0.0, v.co.z * hh)
        bmesh.ops.transform(bm_pile, matrix=Matrix.Translation((hx, hy, 0.84)), verts=bm_pile.verts)
        add_mesh(f"Lair_GoldMound_{hi}", bm_pile, mats["gold"], col, smooth=False)

        # Goblets & treasure ingots sticking out of hoard
        for gi in range(3):
            gx = hx + random.uniform(-0.7, 0.7)
            gy = hy + random.uniform(-0.7, 0.7)
            add_mesh(f"Lair_Goblet_{hi}_{gi}", bm_cyl(0.10, 0.18, 0.36, segs=10, loc=(gx, gy, 0.88 + hh * 0.55), rot=(random.uniform(-0.6, 0.6), random.uniform(-0.6, 0.6), 0)), mats["bronze" if gi % 2 else "gold"], col)

    # Ancient warrior's steel greatsword & golden shield half-buried in the hoard
    add_mesh("Lair_FallenBlade", bm_box((0.14, 0.04, 1.85), (-2.7, 2.2, 1.8), (0.35, -0.25, 0.5), bevel=0.01), mats["steel"], col)
    add_mesh("Lair_FallenGuard", bm_box((0.52, 0.08, 0.09), (-2.5, 2.38, 2.25), (0.35, -0.25, 0.5), bevel=0.01), mats["gold"], col)
    add_mesh("Lair_FallenShield", bm_cyl(0.58, 0.52, 0.10, segs=14, loc=(2.9, 1.7, 1.25), rot=(0.55, 0.4, 0.2)), mats["bronze"], col)

    # 7. Weathered Bleached Rib Bones & Jagged Snow-Dusted Rim Boulders
    for side in (-1, 1):
        for ri in range(4):
            bx = side * (5.2 + ri * 0.35)
            by = -2.2 + ri * 0.85
            bm_rib = bm_cyl(0.13, 0.05, 2.1, segs=8, loc=(bx, by, 1.45), rot=(0.35, side * -0.58, 0.2 * ri))
            add_mesh(f"Lair_Rib_{side}_{ri}", bm_rib, mats["bone"], col)

    for bi in range(10):
        a = 2 * math.pi * bi / 10 + 0.18
        if abs(a - math.pi * 1.5) < 0.5:
            continue
        rx, ry = math.cos(a) * 10.3, math.sin(a) * 10.3
        bm_rk = bmesh.new()
        bmesh.ops.create_icosphere(bm_rk, subdivisions=2, radius=1.1 + random.uniform(0, 0.7))
        for v in bm_rk.verts:
            v.co.z *= 0.65
            v.co.x *= 0.85 + 0.3 * math.sin(v.co.y * 2 + bi)
        bmesh.ops.transform(bm_rk, matrix=Matrix.Translation((rx, ry, 0.45)), verts=bm_rk.verts)
        add_mesh(f"Lair_RimRock_{bi}", bm_rk, mats["basalt"], col, smooth=False)

    # Generate box-projected UVs on all lair stone/rock meshes so PBR stone normal & bump maps render crisply!
    for obj in list(bpy.data.objects):
        if obj.type != 'MESH' or not obj.data or len(obj.data.polygons) == 0:
            continue
        mesh = obj.data
        if not mesh.uv_layers:
            mesh.uv_layers.new(name="UVMap")
        uv_layer = mesh.uv_layers.active.data
        for poly in mesh.polygons:
            n = poly.normal
            ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
            for li in poly.loop_indices:
                v = mesh.vertices[mesh.loops[li].vertex_index].co
                if az >= ax and az >= ay:
                    uv_layer[li].uv = (v.x * 0.12, v.y * 0.12)
                elif ax >= ay and ax >= az:
                    uv_layer[li].uv = (v.y * 0.14, v.z * 0.14)
                else:
                    uv_layer[li].uv = (v.x * 0.14, v.z * 0.14)

    bpy.ops.export_scene.gltf(
        filepath=OUT_FILE,
        export_format='GLB',
        export_yup=True,
        export_materials='EXPORT',
    )
    print(f"EXPORTED DRAGON LAIR: {OUT_FILE} ({os.path.getsize(OUT_FILE)/1024:.1f} KB)")


if __name__ == "__main__":
    build_lair()
