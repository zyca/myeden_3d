"""
Sculpts, rigs, and animates a vivid, majestic Skyrim-inspired Crimson & Obsidian Nordic Dragon
with full skeletal articulation (serpentine neck, hinged fanged jaw, glowing molten eyes,
sweeping horns, dorsal ridge spines, armored gold ventral scutes, articulated bat-like wings
with 18m wingspan & fiery ember membranes, clawed talons, and whip-like spaded tail) and 5 NLA clips:
  Perched_Idle, Roar, Fly_Flap, Fly_Glide, Landing_Flare
Exports to public/models/dragon.glb.
"""

import bpy
import bmesh
import math
import os
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_FILE = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models", "dragon.glb"))
GODOT_OUT_FILE = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "godot_whiterun", "assets", "models", "dragon.glb"))
os.makedirs(os.path.dirname(OUT_FILE), exist_ok=True)
os.makedirs(os.path.dirname(GODOT_OUT_FILE), exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, rough=0.45, metal=0.18, emission=None, emission_strength=0.0):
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


def set_smooth(obj):
    if obj.type == 'MESH' and obj.data:
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
        obj.data.update()


def make_part(name, bm, mat, col):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    obj.data.materials.append(mat)
    set_smooth(obj)
    return obj


def bm_cyl(p0, p1, r0, r1, segs=14):
    p0, p1 = Vector(p0), Vector(p1)
    vec = p1 - p0
    mid = (p0 + p1) * 0.5
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=max(0.01, vec.length))
    rot_q = Vector((0, 0, 1)).rotation_difference(vec.normalized())
    bmesh.ops.transform(bm, matrix=Matrix.Translation(mid) @ rot_q.to_matrix().to_4x4(), verts=bm.verts)
    return bm


def bm_sphere(center, radius, scale=(1, 1, 1), rot=(0, 0, 0), u=18, v=12):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=radius)
    xf = Matrix.Translation(center) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    return bm


def bm_tube_chain(points_radii, segs=18):
    """Lofts a smooth organic dragon body/neck/tail tube along (pos, rx, rz) tuples."""
    bm = bmesh.new()
    rings = []
    n = len(points_radii)
    for i, (pos, rx, rz) in enumerate(points_radii):
        p = Vector(pos)
        if i == 0:
            tangent = (Vector(points_radii[1][0]) - p).normalized()
        elif i == n - 1:
            tangent = (p - Vector(points_radii[i - 1][0])).normalized()
        else:
            tangent = (Vector(points_radii[i + 1][0]) - Vector(points_radii[i - 1][0])).normalized()
        up = Vector((0, 0, 1))
        right = tangent.cross(up)
        if right.length < 1e-4:
            right = Vector((1, 0, 0))
        else:
            right.normalize()
        true_up = right.cross(tangent).normalized()

        ring = []
        for s in range(segs):
            a = 2 * math.pi * s / segs
            # Slightly keel-shaped dragon cross section (broader back, narrower belly keel)
            ca, sa = math.cos(a), math.sin(a)
            local = right * (ca * rx) + true_up * (sa * rz * (1.08 if sa > 0 else 0.92))
            ring.append(bm.verts.new(p + local))
        rings.append(ring)

    for ir in range(len(rings) - 1):
        for s in range(segs):
            ns = (s + 1) % segs
            bm.faces.new((rings[ir][s], rings[ir][ns], rings[ir + 1][ns], rings[ir + 1][s]))
    bm.faces.new(rings[-1])
    bm.faces.new(list(reversed(rings[0])))
    return bm


def bind_rigid(obj, arm, bone_name):
    vg = obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm
    obj.parent = arm


def bind_along_y(obj, arm, stops):
    """Smoothly skins a mesh along its local Y axis using [(y_coord, bone_name), ...] sorted ascending."""
    groups = {}
    for _, bn in stops:
        if bn not in groups:
            groups[bn] = obj.vertex_groups.new(name=bn)
    for v in obj.data.vertices:
        y = v.co.y
        if y <= stops[0][0]:
            groups[stops[0][1]].add([v.index], 1.0, 'REPLACE')
        elif y >= stops[-1][0]:
            groups[stops[-1][1]].add([v.index], 1.0, 'REPLACE')
        else:
            for i in range(len(stops) - 1):
                y0, b0 = stops[i]
                y1, b1 = stops[i + 1]
                if y0 <= y <= y1:
                    t = (y - y0) / max(1e-5, y1 - y0)
                    if b0 == b1:
                        groups[b0].add([v.index], 1.0, 'REPLACE')
                    else:
                        groups[b0].add([v.index], 1.0 - t, 'ADD')
                        groups[b1].add([v.index], t, 'ADD')
                    break
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm
    obj.parent = arm


def bind_wing_membrane(obj, arm, side_sign):
    """Smoothly weights a wing membrane along |X| from Chest -> WingUpper -> WingFore -> WingHand."""
    sfx = "R" if side_sign > 0 else "L"
    g_ch = obj.vertex_groups.new(name="Chest")
    g_u = obj.vertex_groups.new(name=f"WingUpper_{sfx}")
    g_f = obj.vertex_groups.new(name=f"WingFore_{sfx}")
    g_h = obj.vertex_groups.new(name=f"WingHand_{sfx}")
    for v in obj.data.vertices:
        ax = abs(v.co.x)
        if ax <= 1.05:
            g_ch.add([v.index], 1.0, 'REPLACE')
        elif ax <= 2.9:
            t = (ax - 1.05) / 1.85
            g_ch.add([v.index], 1.0 - t, 'ADD')
            g_u.add([v.index], t, 'ADD')
        elif ax <= 5.4:
            t = (ax - 2.9) / 2.5
            g_u.add([v.index], 1.0 - t, 'ADD')
            g_f.add([v.index], t, 'ADD')
        else:
            t = min(1.0, (ax - 5.4) / 2.2)
            g_f.add([v.index], 1.0 - t, 'ADD')
            g_h.add([v.index], t, 'ADD')
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm
    obj.parent = arm


def build_armature(col):
    # Dragon faces +Y in Blender (which becomes +Z forward in Three.js after glTF Y-up export!)
    arm_data = bpy.data.armatures.new("DragonArmature")
    arm = bpy.data.objects.new("DragonArmature", arm_data)
    col.objects.link(arm)
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones

    def add_bone(name, head, tail, parent=None, connected=False):
        b = eb.new(name)
        b.head = Vector(head)
        b.tail = Vector(tail)
        if parent:
            b.parent = eb[parent]
            b.use_connect = connected
        return b

    # Spine & Core (perched hip height ~2.35m above ground Z=0)
    add_bone("Root", (0, 0.0, 2.35), (0, 0.85, 2.45))
    add_bone("Chest", (0, 0.85, 2.45), (0, 2.15, 2.75), "Root", True)
    add_bone("Neck1", (0, 2.15, 2.75), (0, 3.05, 3.35), "Chest", True)
    add_bone("Neck2", (0, 3.05, 3.35), (0, 3.95, 3.80), "Neck1", True)
    add_bone("Head", (0, 3.95, 3.80), (0, 5.25, 3.65), "Neck2", True)
    add_bone("Jaw", (0, 4.10, 3.62), (0, 5.10, 3.40), "Head", False)

    # Articulated Whip Tail (-Y)
    add_bone("Tail1", (0, 0.0, 2.35), (0, -1.65, 2.10), "Root", False)
    add_bone("Tail2", (0, -1.65, 2.10), (0, -3.45, 1.85), "Tail1", True)
    add_bone("Tail3", (0, -3.45, 1.85), (0, -5.25, 1.70), "Tail2", True)
    add_bone("Tail4", (0, -5.25, 1.70), (0, -6.90, 1.65), "Tail3", True)

    # Hind Legs (Wyvern-style powerful bipedal dragon legs!)
    for sfx, sx in [("L", -0.82), ("R", 0.82)]:
        add_bone(f"Thigh_{sfx}", (sx, -0.05, 2.15), (sx * 1.15, -0.45, 1.25), "Root", False)
        add_bone(f"Shin_{sfx}", (sx * 1.15, -0.45, 1.25), (sx * 1.12, 0.15, 0.35), f"Thigh_{sfx}", True)
        add_bone(f"Foot_{sfx}", (sx * 1.12, 0.15, 0.35), (sx * 1.12, 0.95, 0.10), f"Shin_{sfx}", True)

    # Massive Articulated Bat-Like Dragon Wings (~9.2m each side -> 18.4m total wingspan!)
    # Explicitly align bone roll to +Z so local +X is pitch up/down and local +Z is sweep forward/back!
    for sfx, sx in [("L", -1.0), ("R", 1.0)]:
        b1 = add_bone(f"WingUpper_{sfx}", (sx * 0.92, 1.55, 2.80), (sx * 2.90, 1.35, 3.20), "Chest", False)
        b2 = add_bone(f"WingFore_{sfx}", (sx * 2.90, 1.35, 3.20), (sx * 5.45, 1.95, 3.55), f"WingUpper_{sfx}", True)
        b3 = add_bone(f"WingHand_{sfx}", (sx * 5.45, 1.95, 3.55), (sx * 9.15, 1.45, 3.65), f"WingFore_{sfx}", True)
        for wb in (b1, b2, b3):
            wb.align_roll(Vector((0, 0, 1)))

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm


def build_wing_membrane_bm(sx):
    """Builds a sculpted, double-sided scalloped bat-wing membrane with graceful trailing arches."""
    bm = bmesh.new()
    # Leading edge points (shoulder -> elbow -> wrist -> outer finger tip)
    lead = [
        Vector((sx * 0.82, 1.55, 2.75)),
        Vector((sx * 2.85, 1.35, 3.16)),
        Vector((sx * 5.42, 1.92, 3.50)),
        Vector((sx * 7.45, 1.75, 3.58)),
        Vector((sx * 9.15, 1.42, 3.62)),
    ]
    # Trailing edge points (flank -> scallop1 -> scallop2 -> scallop3 -> outer tip)
    trail = [
        Vector((sx * 0.72, -0.45, 2.25)),
        Vector((sx * 2.95, -1.55, 2.55)),
        Vector((sx * 5.25, -1.95, 2.80)),
        Vector((sx * 7.35, -1.35, 3.05)),
        Vector((sx * 9.15, 1.42, 3.62)),
    ]
    # Subdivide into a 9x4 arched grid for smooth wing folding & curved bat scallops
    cols = 13
    rows = 4
    grid_top = []
    grid_bot = []

    def sample_poly(pts, u):
        seg = u * (len(pts) - 1)
        idx = min(len(pts) - 2, int(seg))
        f = seg - idx
        return pts[idx].lerp(pts[idx + 1], f)

    for c in range(cols):
        u = c / (cols - 1)
        p_lead = sample_poly(lead, u)
        p_trail = sample_poly(trail, u)
        # Add realistic bat-wing scallop arcs between finger spars
        scallop = math.sin(u * math.pi * 4.0) ** 2 * 0.42 if 0.08 < u < 0.96 else 0.0
        p_trail = p_trail + Vector((0, scallop, 0.08 * scallop))
        col_top = []
        col_bot = []
        for r in range(rows):
            v = r / (rows - 1)
            pos = p_lead.lerp(p_trail, v)
            # Gentle aerodynamic camber arch upward in mid-chord
            camber = math.sin(v * math.pi) * 0.22 * (1.0 - 0.5 * u)
            pos.z += camber
            thick = 0.022 * (1.0 - 0.45 * v)
            col_top.append(bm.verts.new(pos + Vector((0, 0, thick))))
            col_bot.append(bm.verts.new(pos - Vector((0, 0, thick))))
        grid_top.append(col_top)
        grid_bot.append(col_bot)

    for c in range(cols - 1):
        for r in range(rows - 1):
            if sx > 0:
                bm.faces.new((grid_top[c][r], grid_top[c + 1][r], grid_top[c + 1][r + 1], grid_top[c][r + 1]))
                bm.faces.new((grid_bot[c][r], grid_bot[c][r + 1], grid_bot[c + 1][r + 1], grid_bot[c + 1][r]))
            else:
                bm.faces.new((grid_top[c][r], grid_top[c][r + 1], grid_top[c + 1][r + 1], grid_top[c + 1][r]))
                bm.faces.new((grid_bot[c][r], grid_bot[c + 1][r], grid_bot[c + 1][r + 1], grid_bot[c][r + 1]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm


def build_dragon_mesh(arm, mats, col):
    # 1. Sculpted Muscular Torso + Serpentine Neck + Tapered Tail (continuous organic loft!)
    body_profile = [
        ((0, -6.90, 1.65), 0.06, 0.06),
        ((0, -5.90, 1.68), 0.13, 0.14),
        ((0, -4.60, 1.76), 0.22, 0.24),
        ((0, -3.20, 1.90), 0.34, 0.37),
        ((0, -1.70, 2.12), 0.50, 0.54),
        ((0, -0.35, 2.34), 0.72, 0.76),
        ((0,  0.45, 2.42), 0.88, 0.86),
        ((0,  1.35, 2.62), 1.04, 1.06),  # Deep muscular dragon chest!
        ((0,  2.05, 2.78), 0.84, 0.88),
        ((0,  2.70, 3.12), 0.56, 0.60),
        ((0,  3.35, 3.52), 0.44, 0.48),
        ((0,  3.95, 3.78), 0.38, 0.40),
    ]
    body_obj = make_part("Dragon_Body", bm_tube_chain(body_profile, segs=22), mats["crimson"], col)
    bind_along_y(body_obj, arm, [
        (-6.90, "Tail4"), (-5.25, "Tail3"), (-3.45, "Tail2"), (-1.65, "Tail1"),
        (0.0, "Root"), (1.15, "Chest"), (2.15, "Neck1"), (3.05, "Neck2"), (3.95, "Head")
    ])

    # 2. Overlapping Burnished Gold Ventral Belly & Throat Armor Scutes!
    for i in range(1, len(body_profile) - 1):
        (x, y, z), rx, rz = body_profile[i]
        if y < -4.2:
            continue
        bm_scute = bm_sphere((0, y, z - rz * 0.72), 1.0, scale=(rx * 0.76, 0.34, rz * 0.32), u=12, v=8)
        sc = make_part(f"Dragon_BellyScute_{i}", bm_scute, mats["gold_belly"], col)
        bn = "Tail2" if y < -2.4 else "Tail1" if y < -0.5 else "Root" if y < 0.7 else "Chest" if y < 2.1 else "Neck1" if y < 3.0 else "Neck2"
        bind_rigid(sc, arm, bn)

    # 3. Obsidian Dorsal Armor Plates & Razor Spine Spikes along Neck, Back & Tail!
    for i in range(1, len(body_profile) - 1):
        (x, y, z), rx, rz = body_profile[i]
        h_spike = 0.62 if -0.5 <= y <= 2.3 else (0.45 if y > 2.3 else 0.32)
        bm_sp = bm_cyl((0, y, z + rz * 0.72), (0, y - 0.32, z + rz * 0.72 + h_spike), 0.14 * (0.6 + rx * 0.45), 0.02, segs=8)
        sp = make_part(f"Dragon_DorsalSpine_{i}", bm_sp, mats["horn"], col)
        bn = "Tail4" if y < -5.2 else "Tail3" if y < -3.4 else "Tail2" if y < -1.6 else "Tail1" if y < -0.2 else "Root" if y < 0.75 else "Chest" if y < 2.15 else "Neck1" if y < 3.05 else "Neck2"
        bind_rigid(sp, arm, bn)

        if -2.0 <= y <= 2.3:
            bm_pl = bm_sphere((0, y, z + rz * 0.78), 1.0, scale=(rx * 0.62, 0.42, 0.20), u=12, v=8)
            pl = make_part(f"Dragon_BackPlate_{i}", bm_pl, mats["obsidian"], col)
            bind_rigid(pl, arm, bn)

    # Lethal Obsidian Diamond Spade Blade at Tail Tip!
    bm_spade = bmesh.new()
    v_f = bm_spade.verts.new((0, -6.70, 1.66))
    v_l = bm_spade.verts.new((-0.52, -7.25, 1.66))
    v_r = bm_spade.verts.new((0.52, -7.25, 1.66))
    v_b = bm_spade.verts.new((0, -8.15, 1.64))
    v_t = bm_spade.verts.new((0, -7.25, 1.82))
    v_d = bm_spade.verts.new((0, -7.25, 1.50))
    for tri in [(v_f, v_l, v_t), (v_f, v_t, v_r), (v_l, v_b, v_t), (v_t, v_b, v_r),
                (v_f, v_d, v_l), (v_f, v_r, v_d), (v_l, v_d, v_b), (v_d, v_r, v_b)]:
        bm_spade.faces.new(tri)
    bmesh.ops.recalc_face_normals(bm_spade, faces=bm_spade.faces[:])
    spade = make_part("Dragon_TailSpade", bm_spade, mats["obsidian"], col)
    bind_rigid(spade, arm, "Tail4")

    # 4. Fierce Sculpted Dragon Head, Sweeping Horns, Molten Eyes & Fanged Hinged Jaw!
    # Upper cranium + elongated snout
    skull = make_part("Dragon_Skull", bm_sphere((0, 4.30, 3.84), 1.0, scale=(0.48, 0.62, 0.36), u=18, v=12), mats["obsidian"], col)
    bind_rigid(skull, arm, "Head")
    snout = make_part("Dragon_Snout", bm_cyl((0, 4.45, 3.80), (0, 5.52, 3.66), 0.36, 0.19, segs=12), mats["crimson"], col)
    bind_rigid(snout, arm, "Head")
    nose_horn = make_part("Dragon_NoseHorn", bm_cyl((0, 5.26, 3.79), (0, 5.18, 4.10), 0.08, 0.015, segs=8), mats["horn"], col)
    bind_rigid(nose_horn, arm, "Head")

    # Glowing Inner Maw Throat
    maw = make_part("Dragon_GlowingMaw", bm_sphere((0, 4.55, 3.62), 0.28, scale=(0.78, 1.35, 0.55)), mats["maw"], col)
    bind_rigid(maw, arm, "Head")

    # Hinged Lower Jaw + Chin Spikes
    jaw = make_part("Dragon_Jaw", bm_cyl((0, 4.18, 3.55), (0, 5.36, 3.44), 0.30, 0.14, segs=10), mats["gold_belly"], col)
    bind_rigid(jaw, arm, "Jaw")
    for ci, cy in enumerate([4.55, 4.92]):
        ch = make_part(f"Dragon_ChinSpike_{ci}", bm_cyl((0, cy, 3.44), (0, cy - 0.18, 3.16), 0.07, 0.015, segs=7), mats["horn"], col)
        bind_rigid(ch, arm, "Jaw")

    # Sweeping Curved Twin Horns, Cheek Horns, Brow Ridges, Glowing Molten Eyes & Ivory Fangs
    for sfx, sx in [("L", -1.0), ("R", 1.0)]:
        # Dramatic curved main dragon horn (3 segments sweeping back & up!)
        h1 = make_part(f"Dragon_Horn1_{sfx}", bm_cyl((sx * 0.28, 4.10, 4.02), (sx * 0.62, 3.35, 4.48), 0.13, 0.095, segs=10), mats["horn"], col)
        h2 = make_part(f"Dragon_Horn2_{sfx}", bm_cyl((sx * 0.62, 3.35, 4.48), (sx * 0.85, 2.55, 4.78), 0.095, 0.055, segs=10), mats["horn"], col)
        h3 = make_part(f"Dragon_Horn3_{sfx}", bm_cyl((sx * 0.85, 2.55, 4.78), (sx * 0.92, 1.92, 5.18), 0.055, 0.014, segs=8), mats["horn"], col)
        # Secondary lower cheek horn
        hc = make_part(f"Dragon_CheekHorn_{sfx}", bm_cyl((sx * 0.38, 4.15, 3.74), (sx * 0.78, 3.45, 3.72), 0.085, 0.018, segs=8), mats["horn"], col)
        # Brow ridge + Glowing Molten Amber Eye!
        brow = make_part(f"Dragon_Brow_{sfx}", bm_cyl((sx * 0.34, 4.25, 3.98), (sx * 0.28, 4.78, 3.92), 0.09, 0.06, segs=8), mats["obsidian"], col)
        eye = make_part(f"Dragon_Eye_{sfx}", bm_sphere((sx * 0.34, 4.58, 3.84), 0.105, scale=(0.8, 1.15, 0.85)), mats["eye"], col)
        for p in (h1, h2, h3, hc, brow, eye):
            bind_rigid(p, arm, "Head")

        # Upper & Lower Ivory Fangs!
        for fi, fy in enumerate([4.82, 5.06, 5.28]):
            uf = make_part(f"Dragon_UpFang_{sfx}_{fi}", bm_cyl((sx * (0.20 - fi * 0.03), fy, 3.64), (sx * (0.19 - fi * 0.03), fy, 3.44), 0.035, 0.006, segs=6), mats["fang"], col)
            bind_rigid(uf, arm, "Head")
            lf = make_part(f"Dragon_LoFang_{sfx}_{fi}", bm_cyl((sx * (0.17 - fi * 0.025), fy - 0.06, 3.50), (sx * (0.16 - fi * 0.025), fy - 0.06, 3.64), 0.028, 0.005, segs=6), mats["fang"], col)
            bind_rigid(lf, arm, "Jaw")

    # 5. Powerful Digitigrade Hind Legs & Razor Talons!
    for sfx, sx in [("L", -1.0), ("R", 1.0)]:
        th = make_part(f"Dragon_Thigh_{sfx}", bm_cyl((sx * 0.82, -0.05, 2.15), (sx * 1.15, -0.45, 1.25), 0.44, 0.28, segs=12), mats["crimson"], col)
        bind_rigid(th, arm, f"Thigh_{sfx}")
        sh = make_part(f"Dragon_Shin_{sfx}", bm_cyl((sx * 1.15, -0.45, 1.25), (sx * 1.12, 0.15, 0.35), 0.26, 0.18, segs=10), mats["obsidian"], col)
        bind_rigid(sh, arm, f"Shin_{sfx}")
        ft = make_part(f"Dragon_Foot_{sfx}", bm_sphere((sx * 1.12, 0.35, 0.22), 0.26, scale=(1.1, 1.4, 0.65)), mats["obsidian"], col)
        bind_rigid(ft, arm, f"Foot_{sfx}")
        # 3 forward clawed toes + 1 rear talon
        for ti, (tx, ty) in enumerate([(-0.24, 0.85), (0.0, 0.98), (0.24, 0.85), (0.0, -0.38)]):
            toe = make_part(f"Dragon_Toe_{sfx}_{ti}", bm_cyl((sx * 1.12, 0.32, 0.20), (sx * 1.12 + tx, 0.32 + ty, 0.07), 0.09, 0.05, segs=8), mats["obsidian"], col)
            claw = make_part(f"Dragon_Claw_{sfx}_{ti}", bm_cyl((sx * 1.12 + tx, 0.32 + ty, 0.07), (sx * 1.12 + tx * 1.25, 0.32 + ty * 1.32, 0.01), 0.052, 0.008, segs=7), mats["horn"], col)
            bind_rigid(toe, arm, f"Foot_{sfx}")
            bind_rigid(claw, arm, f"Foot_{sfx}")

    # 6. Massive Articulated Bat-Like Wings (Arm Spars + Wing Thumb Claw + 4 Finger Spars + Ember Membranes!)
    for sfx, sx in [("L", -1.0), ("R", 1.0)]:
        wu = make_part(f"Dragon_WingUpper_{sfx}", bm_cyl((sx * 0.92, 1.55, 2.80), (sx * 2.90, 1.35, 3.20), 0.30, 0.22, segs=12), mats["crimson"], col)
        bind_rigid(wu, arm, f"WingUpper_{sfx}")
        wf = make_part(f"Dragon_WingFore_{sfx}", bm_cyl((sx * 2.90, 1.35, 3.20), (sx * 5.45, 1.95, 3.55), 0.21, 0.16, segs=10), mats["obsidian"], col)
        bind_rigid(wf, arm, f"WingFore_{sfx}")
        # Iconic Wing-Wrist Thumb Claw (Skyrim dragon knuckle spur!)
        wclaw = make_part(f"Dragon_WingClaw_{sfx}", bm_cyl((sx * 5.45, 1.95, 3.55), (sx * 5.65, 2.65, 3.92), 0.11, 0.018, segs=8), mats["horn"], col)
        bind_rigid(wclaw, arm, f"WingFore_{sfx}")

        # 4 Elongated Wing Finger Spars fanning from the wrist cleanly inside the membrane!
        wrist = Vector((sx * 5.45, 1.95, 3.55))
        finger_tips = [
            Vector((sx * 8.95, 1.40, 3.62)),  # Leading edge main spar
            Vector((sx * 7.20, -1.15, 3.06)), # Finger 2
            Vector((sx * 5.15, -1.70, 2.82)), # Finger 3
            Vector((sx * 3.10, -1.35, 2.58)), # Inner finger 4
        ]
        for fi, tip in enumerate(finger_tips):
            f_obj = make_part(f"Dragon_WingFinger_{sfx}_{fi}", bm_cyl(wrist, tip, 0.11 if fi == 0 else 0.075, 0.022, segs=8), mats["obsidian"], col)
            bind_rigid(f_obj, arm, f"WingHand_{sfx}" if fi < 2 else f"WingFore_{sfx}")

        # Sculpted Fiery Crimson-Amber Wing Membrane!
        mem = make_part(f"Dragon_WingMembrane_{sfx}", build_wing_membrane_bm(sx), mats["membrane"], col)
        bind_wing_membrane(mem, arm, sx)


def build_animations(arm):
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'XYZ'

    def key_pose(frame, rots, root_loc=(0, 0, 0)):
        for pb in arm.pose.bones:
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)
        arm.pose.bones["Root"].location = Vector(root_loc)
        arm.pose.bones["Root"].keyframe_insert("location", frame=frame)
        for bn, deg in rots.items():
            if bn in arm.pose.bones:
                arm.pose.bones[bn].rotation_euler = Euler((math.radians(deg[0]), math.radians(deg[1]), math.radians(deg[2])), 'XYZ')
        for pb in arm.pose.bones:
            pb.keyframe_insert("rotation_euler", frame=frame)

    def push(name, frames, fn, steps=12):
        act = bpy.data.actions.new(name=name)
        arm.animation_data_create()
        arm.animation_data.action = act
        for i in range(steps + 1):
            t = i / steps
            rots, rloc = fn(t)
            key_pose(1 + int(round(t * frames)), rots, rloc)
        tr = arm.animation_data.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, 1, act)
        st.name = name
        arm.animation_data.action = None

    # 1. Perched_Idle: Grounded gargoyle-like Skyrim Word Wall perch!
    #    ZERO Root vertical bobbing -> hind talons stay locked 0.000m flush on altar stone!
    #    Wings folded tightly back & tucked over flanks; only chest breathes, head scans & tail shifts!
    push("Perched_Idle", 96, lambda t: (lambda s, c: ({
        "Root": (0.0, 0.0, 0.0),
        "Chest": (14.0 + 2.6 * s, 0.0, 0.0),
        "Neck1": (16.0 + 3.0 * s, 0.0, 12.0 * s),
        "Neck2": (-10.0 + 2.2 * c, 0.0, 16.0 * s),
        "Head": (-14.0 + 2.8 * s, 0.0, 14.0 * c),
        "Jaw": (-3.5 - 2.0 * abs(s), 0.0, 0.0),
        # Tail rests low & curls gracefully along the stone deck (never floats or clips Word Wall!)
        "Tail1": (-16.0, 0.0, 36.0 + 5.0 * s),
        "Tail2": (-6.0, 0.0, 44.0 + 6.0 * c),
        "Tail3": (2.0, 0.0, 36.0 - 5.0 * s),
        "Tail4": (4.0, 0.0, 26.0 - 4.0 * c),
        # Majestic Skyrim gargoyle-perched bat-wings swept high & back above the stone deck (tips held high, never clipping floor!)
        "WingUpper_L": (56.0 + 2.0 * s, 0.0, 52.0),
        "WingFore_L": (18.0, 0.0, -92.0),
        "WingHand_L": (22.0, 0.0, -20.0),
        "WingUpper_R": (56.0 + 2.0 * s, 0.0, -52.0),
        "WingFore_R": (18.0, 0.0, 92.0),
        "WingHand_R": (22.0, 0.0, 20.0),
    }, (0.0, 0.0, 0.0)))(math.sin(6.283 * t), math.cos(6.283 * t)))

    # 2. Roar: Rears up, flings massive wings wide & high, cranes neck & opens fiery fanged jaws wide!
    def roar_fn(t):
        p = math.sin(math.pi * t) ** 0.75
        shake = math.sin(t * 6.283 * 5.0) * 4.5 * p
        return ({
            "Root": (10 + 18 * p, 0, 0),
            "Chest": (8 + 14 * p, 0, 0),
            "Neck1": (18 * p, 0, shake * 0.4),
            "Neck2": (16 * p, 0, -shake * 0.5),
            "Head": (12 * p, 0, shake),
            "Jaw": (-44 * p, 0, 0),
            "Tail1": (-12, 0, 32 + 8 * math.sin(6.283 * t)),
            "Tail2": (-6, 0, 38 - 10 * math.sin(6.283 * t)),
            "WingUpper_L": (44 - 16 * p, 0, 50 - 38 * p),
            "WingFore_L": (-14 + 20 * p, 0, -90 + 72 * p),
            "WingHand_L": (-30 + 26 * p, 0, -22 + 20 * p),
            "WingUpper_R": (44 - 16 * p, 0, -50 + 38 * p),
            "WingFore_R": (-14 + 20 * p, 0, 90 - 72 * p),
            "WingHand_R": (-30 + 26 * p, 0, 22 - 20 * p),
        }, (0, 0, 0.35 * p))
    push("Roar", 60, roar_fn, steps=16)

    # 3. Fly_Flap: Powerful full-span wingbeats (local X = wing flap UP/DOWN cleanly for BOTH L & R!)
    def flap_fn(t):
        s = math.sin(6.283 * t)
        c = math.cos(6.283 * t)
        s_lag = math.sin(6.283 * t - 0.85)
        s_tip = math.sin(6.283 * t - 1.55)
        return ({
            "Root": (-4 + 5 * s, 0, 0),
            "Chest": (-4 + 4 * c, 0, 0),
            "Neck1": (-10 - 3 * s, 0, 3 * c),
            "Neck2": (-6 - 2 * c, 0, -3 * c),
            "Head": (12 + 3 * s, 0, 0),
            "Jaw": (-4, 0, 0),
            "Thigh_L": (-48, 0, 0), "Shin_L": (56, 0, 0), "Foot_L": (-42, 0, 0),
            "Thigh_R": (-48, 0, 0), "Shin_R": (56, 0, 0), "Foot_R": (-42, 0, 0),
            "Tail1": (6 + 7 * s, 0, 8 * c),
            "Tail2": (4 + 9 * s_lag, 0, 10 * s),
            "Tail3": (2 + 10 * s_tip, 0, -10 * c),
            "Tail4": (0 + 10 * s_tip, 0, -8 * s),
            "WingUpper_L": (38 * s + 6, 0, 8 * c),
            "WingFore_L": (26 * s_lag - 4, 0, -14 * max(0.0, s)),
            "WingHand_L": (22 * s_tip - 4, 0, -10 * max(0.0, s)),
            "WingUpper_R": (38 * s + 6, 0, -8 * c),
            "WingFore_R": (26 * s_lag - 4, 0, 14 * max(0.0, s)),
            "WingHand_R": (22 * s_tip - 4, 0, 10 * max(0.0, s)),
        }, (0, 0, -0.45 * c))
    push("Fly_Flap", 34, flap_fn, steps=16)

    # 4. Fly_Glide: Regal wide-winged soaring on mountain thermals!
    push("Fly_Glide", 48, lambda t: (lambda s, c: ({
        "Root": (-3, 0, 0),
        "Chest": (-3, 0, 0),
        "Neck1": (-10, 0, 4 * s),
        "Neck2": (-6, 0, 5 * c),
        "Head": (12, 0, -6 * s),
        "Thigh_L": (-52, 0, 0), "Shin_L": (58, 0, 0), "Foot_L": (-44, 0, 0),
        "Thigh_R": (-52, 0, 0), "Shin_R": (58, 0, 0), "Foot_R": (-44, 0, 0),
        "Tail1": (4 + 3 * s, 0, 7 * s),
        "Tail2": (3 + 4 * c, 0, 9 * c),
        "Tail3": (2 - 4 * s, 0, -8 * s),
        "Tail4": (1 - 4 * c, 0, -7 * c),
        "WingUpper_L": (8 + 4 * s, 0, 4),
        "WingFore_L": (4 + 5 * c, 0, 2),
        "WingHand_L": (2 + 6 * s, 0, 0),
        "WingUpper_R": (8 + 4 * s, 0, -4),
        "WingFore_R": (4 + 5 * c, 0, -2),
        "WingHand_R": (2 + 6 * s, 0, 0),
    }, (0, 0, 0.08 * s)))(math.sin(6.283 * t), math.cos(6.283 * t)))

    # 5. Landing_Flare: Dramatic air-braking flare with talons reaching down onto the perch!
    push("Landing_Flare", 30, lambda t: (lambda s, c: ({
        "Root": (32, 0, 0),
        "Chest": (16, 0, 0),
        "Neck1": (-8, 0, 0),
        "Neck2": (-14, 0, 0),
        "Head": (-18, 0, 0),
        "Jaw": (-16, 0, 0),
        "Thigh_L": (24, 0, 0), "Shin_L": (-16, 0, 0), "Foot_L": (12, 0, 0),
        "Thigh_R": (24, 0, 0), "Shin_R": (-16, 0, 0), "Foot_R": (12, 0, 0),
        "Tail1": (-26, 0, 6 * s), "Tail2": (-14, 0, -8 * s),
        "WingUpper_L": (30 * s + 18, 0, -14 * c),
        "WingFore_L": (20 * c, 0, -12),
        "WingHand_L": (16 * c, 0, -6),
        "WingUpper_R": (30 * s + 18, 0, 14 * c),
        "WingFore_R": (20 * c, 0, 12),
        "WingHand_R": (16 * c, 0, 6),
    }, (0, 0, 0.15 * s)))(math.sin(6.283 * t), math.cos(6.283 * t)))

    bpy.ops.object.mode_set(mode='OBJECT')


def main():
    clear_scene()
    col = bpy.context.scene.collection

    # Deep Ancient Skyrim Alduin / Obsidian Dragon Palette (rich dark charred iron & dark leathery membranes — zero beige washout!)
    mats = {
        "crimson": make_mat("Mat_DragonScales", (0.075, 0.068, 0.066, 1.0), rough=0.62, metal=0.22),
        "obsidian": make_mat("Mat_DragonObsidian", (0.042, 0.042, 0.048, 1.0), rough=0.46, metal=0.34),
        "gold_belly": make_mat("Mat_DragonBronzeBelly", (0.20, 0.16, 0.12, 1.0), rough=0.64, metal=0.18),
        "horn": make_mat("Mat_DragonHorn", (0.16, 0.14, 0.11, 1.0), rough=0.58, metal=0.05),
        "fang": make_mat("Mat_DragonFang", (0.78, 0.74, 0.64, 1.0), rough=0.30, metal=0.04),
        "membrane": make_mat("Mat_DragonMembrane", (0.068, 0.054, 0.048, 1.0), rough=0.88, metal=0.0),
        "eye": make_mat("Mat_DragonEye", (1.0, 0.58, 0.06, 1.0), rough=0.10, metal=0.0,
                        emission=(1.0, 0.52, 0.05, 1.0), emission_strength=4.2),
        "maw": make_mat("Mat_DragonMaw", (0.48, 0.12, 0.02, 1.0), rough=0.45, metal=0.0,
                        emission=(0.68, 0.16, 0.02, 1.0), emission_strength=1.1),
    }

    arm = build_armature(col)
    build_dragon_mesh(arm, mats, col)
    build_animations(arm)

    # Guarantee exact Z = 0.000 talon grounding across armature + meshes!
    claw_min_z = None
    for o in bpy.data.objects:
        if o.type == 'MESH' and ("Claw" in o.name or "Toe" in o.name or "Foot" in o.name):
            mz = min((v.co.z for v in o.data.vertices), default=0.0)
            claw_min_z = mz if claw_min_z is None else min(claw_min_z, mz)
    if claw_min_z is not None and abs(claw_min_z) > 0.001:
        bpy.context.view_layer.objects.active = arm
        bpy.ops.object.mode_set(mode='EDIT')
        for eb in arm.data.edit_bones:
            eb.head.z -= claw_min_z
            eb.tail.z -= claw_min_z
        bpy.ops.object.mode_set(mode='OBJECT')
        for o in bpy.data.objects:
            if o.type == 'MESH':
                for v in o.data.vertices:
                    v.co.z -= claw_min_z
                o.data.update()
        print(f"  [DRAGON GROUND] Shifted claws by {-claw_min_z*1000:.1f}mm -> exact Z=0.000!")

    import shutil
    bpy.ops.export_scene.gltf(
        filepath=OUT_FILE,
        export_format='GLB',
        export_animations=True,
        export_animation_mode='NLA_TRACKS',
        export_yup=True,
        export_materials='EXPORT',
    )
    shutil.copy2(OUT_FILE, GODOT_OUT_FILE)
    print(f"EXPORTED SKYRIM NORDIC DRAGON: {OUT_FILE} ({os.path.getsize(OUT_FILE)/1024:.1f} KB) -> synced to Godot!")


if __name__ == "__main__":
    main()
