"""
Builds & exports 5 distinct rigged, skeletal-animated medieval Nordic townsfolk as GLBs:
  - public/models/townsfolk/ulfrik.glb  (Blacksmith: leather apron, broad shoulders, beard)
  - public/models/townsfolk/astrid.glb  (Market Merchant: burgundy Nordic dress, cream shawl)
  - public/models/townsfolk/alden.glb   (Town Guard: Whiterun golden-ochre tabard & iron helmet)
  - public/models/townsfolk/soren.glb   (Herbalist/Scholar: deep forest robe & satchel)
  - public/models/townsfolk/freya.glb   (Tavern Keeper: warm amber-crimson tavern apron dress)

Each character has 9 looping/action skeletal clips baked to NLA tracks:
  Idle, Walk, Run, Sit, Talk, Work, PickUp, Observe, Sleep

Built facing Blender -Y -> glTF export_yup=True maps to Three.js +Z forward!
"""

import bpy
import bmesh
import math
import os
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models", "townsfolk"))
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, color, rough=0.72, metal=0.0):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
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


def bm_sphere(center, radius, scale=(1, 1, 1), rot=(0, 0, 0), u=18, v=12):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=radius)
    xf = Matrix.Translation(center) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    return bm


def bm_cyl(p0, p1, r0, r1, segs=14):
    p0, p1 = Vector(p0), Vector(p1)
    vec = p1 - p0
    mid = (p0 + p1) * 0.5
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=max(0.01, vec.length))
    rot_q = Vector((0, 0, 1)).rotation_difference(vec.normalized())
    bmesh.ops.transform(bm, matrix=Matrix.Translation(mid) @ rot_q.to_matrix().to_4x4(), verts=bm.verts)
    return bm


def bm_loft(profiles, segs=22):
    bm = bmesh.new()
    rings = []
    for cx, cy, cz, rx, ry in profiles:
        ring = []
        for s in range(segs):
            a = 2 * math.pi * s / segs
            ring.append(bm.verts.new((cx + math.cos(a) * rx, cy + math.sin(a) * ry, cz)))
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


def bind_torso(obj, arm, z_hip, z_chest):
    vg_h = obj.vertex_groups.new(name="Hips")
    vg_s = obj.vertex_groups.new(name="Spine")
    vg_c = obj.vertex_groups.new(name="Chest")
    z_m = (z_hip + z_chest) * 0.5
    for v in obj.data.vertices:
        z = v.co.z
        if z <= z_hip:
            vg_h.add([v.index], 1.0, 'REPLACE')
        elif z >= z_chest:
            vg_c.add([v.index], 1.0, 'REPLACE')
        elif z < z_m:
            t = (z - z_hip) / max(0.01, z_m - z_hip)
            vg_h.add([v.index], 1.0 - t, 'REPLACE')
            vg_s.add([v.index], t, 'REPLACE')
        else:
            t = (z - z_m) / max(0.01, z_chest - z_m)
            vg_s.add([v.index], 1.0 - t, 'REPLACE')
            vg_c.add([v.index], t, 'REPLACE')
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm
    obj.parent = arm


def build_armature(name, cfg, col):
    arm_data = bpy.data.armatures.new(name)
    arm_obj = bpy.data.objects.new(name, arm_data)
    col.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')
    eb = arm_data.edit_bones

    def add_b(bn, h, t, parent=None):
        b = eb.new(bn)
        b.head, b.tail = Vector(h), Vector(t)
        if parent:
            b.parent = eb[parent]
        return b

    zh, zs, zc, zn, zhd = cfg["z_hip"], cfg["z_spine"], cfg["z_chest"], cfg["z_neck"], cfg["z_head"]
    shx, hpx = cfg["sh_x"], cfg["hip_x"]
    zel, zwr = cfg["z_elbow"], cfg["z_wrist"]
    zkn, zan = cfg["z_knee"], cfg["z_ankle"]

    add_b("Hips", (0, 0, zh), (0, 0, zs))
    add_b("Spine", (0, 0, zs), (0, 0, zc), "Hips")
    add_b("Chest", (0, 0, zc), (0, 0, zn), "Spine")
    add_b("Neck", (0, 0, zn), (0, 0, zhd), "Chest")
    add_b("Head", (0, 0, zhd), (0, 0, zhd + 0.22), "Neck")

    add_b("UpperArm_L", (shx, 0, zn - 0.04), (shx + 0.04, 0, zel), "Chest")
    add_b("LowerArm_L", (shx + 0.04, 0, zel), (shx + 0.06, -0.02, zwr), "UpperArm_L")
    add_b("Hand_L", (shx + 0.06, -0.02, zwr), (shx + 0.06, -0.02, zwr - 0.11), "LowerArm_L")

    add_b("UpperArm_R", (-shx, 0, zn - 0.04), (-shx - 0.04, 0, zel), "Chest")
    add_b("LowerArm_R", (-shx - 0.04, 0, zel), (-shx - 0.06, -0.02, zwr), "UpperArm_R")
    add_b("Hand_R", (-shx - 0.06, -0.02, zwr), (-shx - 0.06, -0.02, zwr - 0.11), "LowerArm_R")

    add_b("Thigh_L", (hpx, 0, zh), (hpx, 0, zkn), "Hips")
    add_b("Shin_L", (hpx, 0, zkn), (hpx, 0, zan), "Thigh_L")
    add_b("Foot_L", (hpx, 0, zan), (hpx, -0.13, 0.02), "Shin_L")

    add_b("Thigh_R", (-hpx, 0, zh), (-hpx, 0, zkn), "Hips")
    add_b("Shin_R", (-hpx, 0, zkn), (-hpx, 0, zan), "Thigh_R")
    add_b("Foot_R", (-hpx, 0, zan), (-hpx, -0.13, 0.02), "Shin_R")

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm_obj


def build_body(arm, cfg, mats, col):
    zh, zn, zhd = cfg["z_hip"], cfg["z_neck"], cfg["z_head"]
    shx, hpx = cfg["sh_x"], cfg["hip_x"]
    zel, zwr = cfg["z_elbow"], cfg["z_wrist"]
    zkn, zan = cfg["z_knee"], cfg["z_ankle"]
    long_robe = cfg.get("long_robe", False)
    broad = cfg.get("broad", 1.0)

    # Tunic / Dress / Robe lofted torso
    hem_z = 0.24 if long_robe else 0.56
    hem_rx = 0.27 if long_robe else 0.22 * broad
    hem_ry = 0.22 if long_robe else 0.17
    profiles = [
        (0, 0, hem_z, hem_rx, hem_ry),
        (0, 0, zh - 0.12, 0.21 * broad, 0.16),
        (0, 0, zh, 0.19 * broad, 0.145),
        (0, 0, zh + 0.15, 0.175 * broad, 0.135),
        (0, 0, zn - 0.16, 0.215 * broad, 0.145),
        (0, 0, zn - 0.04, 0.23 * broad, 0.138),
        (0, 0, zn + 0.01, 0.105, 0.10),
    ]
    tunic = make_part("Tunic_Body", bm_loft(profiles), mats["tunic"], col)
    bind_torso(tunic, arm, zh, zn - 0.12)

    # Accent Belt / Apron / Tabard band around waist & chest
    belt = make_part("Waist_Belt", bm_loft([
        (0, 0, zh + 0.05, 0.195 * broad, 0.150),
        (0, 0, zh + 0.14, 0.192 * broad, 0.148),
    ]), mats["accent"], col)
    bind_rigid(belt, arm, "Spine")

    if cfg.get("has_apron"):
        apron = make_part("Apron_Front", bm_loft([
            (0, -0.14, 0.42, 0.15 * broad, 0.04),
            (0, -0.14, zh + 0.12, 0.15 * broad, 0.04),
            (0, -0.145, zn - 0.14, 0.13 * broad, 0.035),
        ]), mats["accent"], col)
        bind_torso(apron, arm, zh, zn - 0.14)

    # Neck & Head + Eyes
    neck = make_part("Neck", bm_cyl((0, 0, zn), (0, 0, zhd + 0.04), 0.05, 0.046), mats["skin"], col)
    bind_rigid(neck, arm, "Neck")

    hc = Vector((0, 0, zhd + 0.105))
    hr = 0.095
    head = make_part("Head_Mesh", bm_sphere(hc, hr, scale=(0.88, 0.98, 1.12)), mats["skin"], col)
    bind_rigid(head, arm, "Head")
    for s, ex in [("L", 0.031), ("R", -0.031)]:
        eye = make_part(f"Eye_{s}", bm_sphere(hc + Vector((ex, -hr * 0.90, 0.01)), 0.011, scale=(1.1, 0.6, 0.95)), mats["hair"], col)
        bind_rigid(eye, arm, "Head")

    # Hair / Helmet / Hood / Beard!
    if cfg.get("has_helmet"):
        helm = make_part("Guard_Helmet", bm_cyl(hc + Vector((0, 0, 0.01)), hc + Vector((0, 0, 0.18)), 0.108, 0.035, segs=16), mats["metal"], col)
        bind_rigid(helm, arm, "Head")
        nose_g = make_part("Guard_NoseBar", bm_cyl(hc + Vector((0, -0.10, 0.05)), hc + Vector((0, -0.10, -0.03)), 0.012, 0.008), mats["metal"], col)
        bind_rigid(nose_g, arm, "Head")
    else:
        hair = make_part("Hair_Main", bm_sphere(hc + Vector((0, 0.016, 0.025)), hr * 1.08, scale=(0.92, 1.04, 1.04)), mats["hair"], col)
        bind_rigid(hair, arm, "Head")
        if cfg.get("long_hair"):
            bun = make_part("Hair_Back", bm_sphere(hc + Vector((0, 0.10, -0.04)), 0.068, scale=(0.95, 1.25, 1.15)), mats["hair"], col)
            bind_rigid(bun, arm, "Head")
        if cfg.get("has_beard"):
            beard = make_part("Beard", bm_sphere(hc + Vector((0, -0.065, -0.075)), 0.068, scale=(0.92, 0.72, 1.15)), mats["hair"], col)
            bind_rigid(beard, arm, "Head")

    if cfg.get("has_hood"):
        hood = make_part("Scholar_Hood", bm_sphere(hc + Vector((0, 0.025, 0.03)), hr * 1.24, scale=(1.05, 1.18, 1.12)), mats["tunic"], col)
        bind_rigid(hood, arm, "Head")

    # Arms & Hands
    for s, sx in [("L", 1.0), ("R", -1.0)]:
        p0 = (sx * shx, 0, zn - 0.04)
        p1 = (sx * (shx + 0.04), 0, zel)
        p2 = (sx * (shx + 0.06), -0.02, zwr)
        bind_rigid(make_part(f"UpperArm_{s}", bm_cyl(p0, p1, 0.056 * broad, 0.046 * broad), mats["sleeves"], col), arm, f"UpperArm_{s}")
        bind_rigid(make_part(f"Shoulder_{s}", bm_sphere(p0, 0.058 * broad), mats["sleeves"], col), arm, f"UpperArm_{s}")
        bind_rigid(make_part(f"LowerArm_{s}", bm_cyl(p1, p2, 0.045 * broad, 0.036 * broad), mats["sleeves"], col), arm, f"LowerArm_{s}")
        bind_rigid(make_part(f"Hand_{s}", bm_sphere((p2[0], p2[1], p2[2] - 0.04), 0.034, scale=(0.7, 0.95, 1.3)), mats["skin"], col), arm, f"Hand_{s}")

    # Legs & Boots
    for s, sx in [("L", 1.0), ("R", -1.0)]:
        bind_rigid(make_part(f"Thigh_{s}", bm_cyl((sx * hpx, 0, zh), (sx * hpx, 0, zkn), 0.072, 0.054), mats["pants"], col), arm, f"Thigh_{s}")
        bind_rigid(make_part(f"Shin_{s}", bm_cyl((sx * hpx, 0, zkn), (sx * hpx, 0, zan), 0.052, 0.040), mats["boots"], col), arm, f"Shin_{s}")
        bind_rigid(make_part(f"Foot_{s}", bm_sphere((sx * hpx, -0.05, 0.045), 0.062, scale=(0.78, 1.75, 0.56)), mats["boots"], col), arm, f"Foot_{s}")


def build_animations(arm):
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode='POSE')
    for pb in arm.pose.bones:
        pb.rotation_mode = 'XYZ'

    def key_pose(frame, rots, hip_loc=(0, 0, 0)):
        for pb in arm.pose.bones:
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)
        arm.pose.bones["Hips"].location = Vector(hip_loc)
        arm.pose.bones["Hips"].keyframe_insert("location", frame=frame)
        for bn, deg in rots.items():
            if bn in arm.pose.bones:
                arm.pose.bones[bn].rotation_euler = Euler((math.radians(deg[0]), math.radians(deg[1]), math.radians(deg[2])), 'XYZ')
        for pb in arm.pose.bones:
            pb.keyframe_insert("rotation_euler", frame=frame)

    def push(name, frames, fn):
        act = bpy.data.actions.new(name=name)
        arm.animation_data_create()
        arm.animation_data.action = act
        steps = 8
        for i in range(steps + 1):
            t = i / steps
            rots, hloc = fn(t)
            key_pose(1 + int(round(t * frames)), rots, hloc)
        tr = arm.animation_data.nla_tracks.new()
        tr.name = name
        st = tr.strips.new(name, 1, act)
        st.name = name
        arm.animation_data.action = None

    push("Idle", 60, lambda t: ({
        "Chest": (2 * math.sin(6.283 * t), 0, 2 * math.cos(6.283 * t)),
        "Head": (-2 * math.sin(6.283 * t), 0, 4 * math.sin(6.283 * t)),
        "UpperArm_L": (3 * math.sin(6.283 * t), 0, -4),
        "UpperArm_R": (-3 * math.sin(6.283 * t), 0, 4),
        "LowerArm_L": (-10, 0, 0),
        "LowerArm_R": (-10, 0, 0),
    }, (0, 0, 0.008 * math.sin(6.283 * t))))

    push("Walk", 36, lambda t: (lambda s, c: ({
        "Hips": (0, 0, 5 * s),
        "Chest": (4, 0, -7 * s),
        "Thigh_L": (-26 * s, 0, 0), "Shin_L": (max(0, -c) * 34, 0, 0),
        "Thigh_R": (26 * s, 0, 0), "Shin_R": (max(0, c) * 34, 0, 0),
        "UpperArm_L": (22 * s, 0, -4), "LowerArm_L": (-18, 0, 0),
        "UpperArm_R": (-22 * s, 0, 4), "LowerArm_R": (-18, 0, 0),
    }, (0, 0, abs(s) * 0.032)))(math.sin(6.283 * t), math.cos(6.283 * t)))

    push("Run", 24, lambda t: (lambda s, c: ({
        "Hips": (7, 0, 9 * s), "Spine": (8, 0, -5 * s), "Chest": (6, 0, -9 * s), "Head": (-14, 0, 0),
        "Thigh_L": (-46 * s - 8, 0, 0), "Shin_L": (max(0, -c) * 65 + 12, 0, 0),
        "Thigh_R": (46 * s - 8, 0, 0), "Shin_R": (max(0, c) * 65 + 12, 0, 0),
        "UpperArm_L": (44 * s, 0, -5), "LowerArm_L": (-68, 0, 0),
        "UpperArm_R": (-44 * s, 0, 5), "LowerArm_R": (-68, 0, 0),
    }, (0, 0, abs(s) * 0.06 - 0.02)))(math.sin(6.283 * t), math.cos(6.283 * t)))

    push("Sit", 60, lambda t: ({
        "Chest": (5 + 2 * math.sin(6.283 * t), 0, 0),
        "Head": (2 * math.sin(6.283 * t), 0, 6 * math.sin(6.283 * t)),
        "Thigh_L": (-86, 0, -4), "Shin_L": (86, 0, 0),
        "Thigh_R": (-86, 0, 4), "Shin_R": (86, 0, 0),
        "UpperArm_L": (-24, 0, -8), "LowerArm_L": (-52, 0, 0),
        "UpperArm_R": (-24, 0, 8), "LowerArm_R": (-52, 0, 0),
    }, (0, 0, -0.40)))

    push("Talk", 48, lambda t: (lambda s, c: ({
        "Chest": (4, 0, 5 * s), "Head": (6 * math.sin(12.566 * t), 0, 7 * c),
        "UpperArm_L": (-26 + 12 * s, 0, -12), "LowerArm_L": (-58 + 14 * c, 0, 0),
        "UpperArm_R": (-32 - 12 * c, 0, 12), "LowerArm_R": (-64 + 16 * s, 0, 0),
    }, (0, 0, 0.006 * s)))(math.sin(6.283 * t), math.cos(6.283 * t)))

    # Work (blacksmith hammering / crafting / tending bar!)
    push("Work", 30, lambda t: (lambda s: ({
        "Spine": (10 + 6 * s, 0, 0), "Chest": (8 + 8 * s, 0, -6 * s),
        "UpperArm_R": (-42 - 42 * s, 0, 8), "LowerArm_R": (-58 + 30 * s, 0, 0),
        "UpperArm_L": (-36, 0, -8), "LowerArm_L": (-48, 0, 0),
    }, (0, 0, -0.02 * s)))(math.sin(6.283 * t)))

    # PickUp / Examine Wares
    push("PickUp", 40, lambda t: (lambda s: ({
        "Spine": (14 * (0.5 + 0.5 * s), 0, 0),
        "UpperArm_R": (-55 * (0.5 + 0.5 * s), 0, 6), "LowerArm_R": (-35, 0, 0),
        "UpperArm_L": (-20, 0, -6), "LowerArm_L": (-30, 0, 0),
    }, (0, 0, -0.04 * (0.5 + 0.5 * s))))(math.sin(6.283 * t)))

    # Observe (thoughtfully gazing at mountains / noticeboard / Sacred Tree!)
    push("Observe", 60, lambda t: (lambda s: ({
        "Chest": (3, 0, 5 * s), "Head": (-8 + 3 * s, 0, 14 * s),
        "UpperArm_R": (-28, 0, 10), "LowerArm_R": (-78, 0, 0),
        "UpperArm_L": (-6, 0, -6), "LowerArm_L": (-16, 0, 0),
    }, (0, 0, 0.004 * s)))(math.sin(6.283 * t)))

    # Sleep (lying horizontally resting on cottage bed!)
    push("Sleep", 60, lambda t: ({
        "Hips": (88, 0, 0),
        "Chest": (2 * math.sin(6.283 * t), 0, 0),
        "UpperArm_L": (-12, 0, -8), "LowerArm_L": (-24, 0, 0),
        "UpperArm_R": (-12, 0, 8), "LowerArm_R": (-24, 0, 0),
    }, (0, 0, -0.32)))

    bpy.ops.object.mode_set(mode='OBJECT')


TOWNSFOLK = [
    ("ulfrik", {
        "z_hip": 0.92, "z_spine": 1.06, "z_chest": 1.24, "z_neck": 1.44, "z_head": 1.54,
        "sh_x": 0.24, "hip_x": 0.115, "z_elbow": 1.12, "z_wrist": 0.84, "z_knee": 0.49, "z_ankle": 0.08,
        "broad": 1.14, "has_apron": True, "has_beard": True,
        "colors": {
            "tunic": (0.14, 0.11, 0.09, 1), "accent": (0.28, 0.15, 0.07, 1),
            "sleeves": (0.22, 0.18, 0.14, 1), "pants": (0.08, 0.07, 0.06, 1),
            "boots": (0.07, 0.045, 0.03, 1), "skin": (0.76, 0.56, 0.44, 1),
            "hair": (0.09, 0.05, 0.03, 1), "metal": (0.35, 0.36, 0.38, 1),
        }
    }),
    ("astrid", {
        "z_hip": 0.86, "z_spine": 0.99, "z_chest": 1.16, "z_neck": 1.34, "z_head": 1.43,
        "sh_x": 0.18, "hip_x": 0.095, "z_elbow": 1.05, "z_wrist": 0.79, "z_knee": 0.46, "z_ankle": 0.08,
        "broad": 0.92, "long_robe": True, "has_apron": True, "long_hair": True,
        "colors": {
            "tunic": (0.52, 0.12, 0.14, 1), "accent": (0.78, 0.72, 0.60, 1),
            "sleeves": (0.64, 0.58, 0.48, 1), "pants": (0.16, 0.10, 0.09, 1),
            "boots": (0.10, 0.06, 0.04, 1), "skin": (0.82, 0.64, 0.53, 1),
            "hair": (0.48, 0.32, 0.14, 1), "metal": (0.4, 0.4, 0.4, 1),
        }
    }),
    ("alden", {
        "z_hip": 0.92, "z_spine": 1.06, "z_chest": 1.24, "z_neck": 1.44, "z_head": 1.54,
        "sh_x": 0.22, "hip_x": 0.11, "z_elbow": 1.12, "z_wrist": 0.84, "z_knee": 0.49, "z_ankle": 0.08,
        "broad": 1.05, "has_helmet": True,
        "colors": {
            "tunic": (0.68, 0.48, 0.10, 1), "accent": (0.18, 0.12, 0.07, 1),
            "sleeves": (0.28, 0.30, 0.33, 1), "pants": (0.12, 0.12, 0.14, 1),
            "boots": (0.09, 0.06, 0.04, 1), "skin": (0.78, 0.60, 0.48, 1),
            "hair": (0.15, 0.10, 0.06, 1), "metal": (0.46, 0.48, 0.52, 1),
        }
    }),
    ("soren", {
        "z_hip": 0.90, "z_spine": 1.04, "z_chest": 1.22, "z_neck": 1.41, "z_head": 1.50,
        "sh_x": 0.20, "hip_x": 0.10, "z_elbow": 1.10, "z_wrist": 0.82, "z_knee": 0.48, "z_ankle": 0.08,
        "broad": 0.95, "long_robe": True, "has_hood": True,
        "colors": {
            "tunic": (0.11, 0.28, 0.18, 1), "accent": (0.36, 0.24, 0.12, 1),
            "sleeves": (0.10, 0.24, 0.16, 1), "pants": (0.08, 0.10, 0.08, 1),
            "boots": (0.09, 0.06, 0.04, 1), "skin": (0.80, 0.63, 0.52, 1),
            "hair": (0.26, 0.24, 0.22, 1), "metal": (0.4, 0.4, 0.4, 1),
        }
    }),
    ("freya", {
        "z_hip": 0.87, "z_spine": 1.00, "z_chest": 1.17, "z_neck": 1.35, "z_head": 1.44,
        "sh_x": 0.185, "hip_x": 0.098, "z_elbow": 1.06, "z_wrist": 0.80, "z_knee": 0.46, "z_ankle": 0.08,
        "broad": 0.96, "long_robe": True, "has_apron": True, "long_hair": True,
        "colors": {
            "tunic": (0.64, 0.34, 0.11, 1), "accent": (0.82, 0.76, 0.64, 1),
            "sleeves": (0.76, 0.68, 0.54, 1), "pants": (0.18, 0.10, 0.08, 1),
            "boots": (0.10, 0.06, 0.04, 1), "skin": (0.81, 0.62, 0.51, 1),
            "hair": (0.34, 0.14, 0.07, 1), "metal": (0.4, 0.4, 0.4, 1),
        }
    }),
]


def main():
    for cid, cfg in TOWNSFOLK:
        clear_scene()
        col = bpy.context.scene.collection
        c = cfg["colors"]
        mats = {
            "tunic": make_mat("Tunic", c["tunic"], 0.78),
            "accent": make_mat("Accent", c["accent"], 0.74),
            "sleeves": make_mat("Sleeves", c["sleeves"], 0.76, metal=0.45 if cid == "alden" else 0.0),
            "pants": make_mat("Pants", c["pants"], 0.80),
            "boots": make_mat("Boots", c["boots"], 0.62),
            "skin": make_mat("Skin", c["skin"], 0.48),
            "hair": make_mat("Hair", c["hair"], 0.40),
            "metal": make_mat("Metal", c["metal"], 0.32, metal=0.88),
        }
        arm = build_armature(f"Armature_{cid}", cfg, col)
        build_body(arm, cfg, mats, col)
        build_animations(arm)

        out = os.path.join(OUT_DIR, f"{cid}.glb")
        bpy.ops.export_scene.gltf(
            filepath=out,
            export_format='GLB',
            export_animations=True,
            export_animation_mode='NLA_TRACKS',
            export_yup=True,
            export_materials='EXPORT',
        )
        print(f"EXPORTED TOWNSFOLK: {out} ({os.path.getsize(out)/1024:.1f} KB)")


if __name__ == "__main__":
    main()
