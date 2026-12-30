"""
Creates two rigged, skeletal-animated humanoid characters in Blender 5.3
and exports them as web-ready glTF Binary (.glb) files with 7 animation clips each:
  - public/models/dreamer.glb  (Male in midnight-navy overcoat + gleaming gold wedding band)
  - public/models/jxj.glb      (Female in ivory-camel trench coat + animated flowing crimson scarf)

Animations baked as NLA tracks for Three.js AnimationMixer:
  Idle, Walk, Run, Hesitate, Talk, ReachOut, Sit

Orientation convention:
  Built facing Blender -Y -> glTF export_yup=True maps to Three.js +Z forward!
"""

import bpy
import bmesh
import math
import os
from mathutils import Vector, Euler, Matrix

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.65, metallic=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name)
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = emission
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def set_smooth(obj):
    if obj.type == 'MESH' and obj.data:
        obj.data.polygons.foreach_set("use_smooth", [True] * len(obj.data.polygons))
        obj.data.update()


def make_mesh_part(name, bm, mat, col):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    col.objects.link(obj)
    obj.data.materials.append(mat)
    set_smooth(obj)
    return obj


def bm_sphere(center, radius, scale=(1, 1, 1), rot=(0, 0, 0), u=20, v=14):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u, v_segments=v, radius=radius)
    xf = Matrix.Translation(center) @ Euler(rot, 'XYZ').to_matrix().to_4x4() @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    return bm


def bm_cylinder(p0, p1, r0, r1, segs=16):
    p0, p1 = Vector(p0), Vector(p1)
    vec = p1 - p0
    length = max(0.001, vec.length)
    mid = (p0 + p1) * 0.5
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=length)
    rot_q = Vector((0, 0, 1)).rotation_difference(vec.normalized())
    xf = Matrix.Translation(mid) @ rot_q.to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    return bm


def bm_loft(profiles, segs=24, cap_top=True, cap_bottom=True):
    bm = bmesh.new()
    rings = []
    for cx, cy, cz, rx, ry, fold_amp, fold_freq in profiles:
        ring = []
        for s in range(segs):
            ang = 2.0 * math.pi * s / segs
            fold = 1.0 + fold_amp * math.sin(ang * fold_freq + 0.5)
            ring.append(bm.verts.new((cx + math.cos(ang) * rx * fold, cy + math.sin(ang) * ry * fold, cz)))
        rings.append(ring)
    for ir in range(len(rings) - 1):
        for s in range(segs):
            ns = (s + 1) % segs
            bm.faces.new((rings[ir][s], rings[ir][ns], rings[ir + 1][ns], rings[ir + 1][s]))
    if cap_top and rings:
        bm.faces.new(rings[-1])
    if cap_bottom and rings:
        bm.faces.new(list(reversed(rings[0])))
    return bm


def bind_rigid_to_bone(obj, arm_obj, bone_name):
    vg = obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(obj.data.vertices))), 1.0, 'REPLACE')
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm_obj
    obj.parent = arm_obj


def bind_torso_weighted(obj, arm_obj, z_hip, z_chest):
    """Smooth vertical gradient weighting between Hips -> Spine -> Chest for coat/torso."""
    vg_hip = obj.vertex_groups.new(name="Hips")
    vg_spine = obj.vertex_groups.new(name="Spine")
    vg_chest = obj.vertex_groups.new(name="Chest")
    z_mid = (z_hip + z_chest) * 0.5
    for v in obj.data.vertices:
        z = v.co.z
        if z <= z_hip:
            vg_hip.add([v.index], 1.0, 'REPLACE')
        elif z >= z_chest:
            vg_chest.add([v.index], 1.0, 'REPLACE')
        elif z < z_mid:
            t = (z - z_hip) / max(0.01, z_mid - z_hip)
            vg_hip.add([v.index], 1.0 - t, 'REPLACE')
            vg_spine.add([v.index], t, 'REPLACE')
        else:
            t = (z - z_mid) / max(0.01, z_chest - z_mid)
            vg_spine.add([v.index], 1.0 - t, 'REPLACE')
            vg_chest.add([v.index], t, 'REPLACE')
    mod = obj.modifiers.new("Armature", 'ARMATURE')
    mod.object = arm_obj
    obj.parent = arm_obj


def build_armature(name, cfg, col):
    """
    Build clean humanoid Armature facing Blender -Y (Three.js +Z).
    Note: Facing -Y -> +X is character's LEFT, -X is character's RIGHT!
    """
    arm_data = bpy.data.armatures.new(name)
    arm_obj = bpy.data.objects.new(name, arm_data)
    col.objects.link(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='EDIT')

    eb = arm_data.edit_bones
    h_hip = cfg["z_hip"]
    h_spine = cfg["z_spine"]
    h_chest = cfg["z_chest"]
    h_neck = cfg["z_neck"]
    h_head = cfg["z_head"]
    sh_x = cfg["shoulder_x"]
    hip_x = cfg["hip_x"]
    z_knee = cfg["z_knee"]
    z_ankle = cfg["z_ankle"]
    elbow_z = cfg["z_elbow"]
    wrist_z = cfg["z_wrist"]

    def add_bone(bname, head, tail, parent=None, roll=0.0):
        b = eb.new(bname)
        b.head = Vector(head)
        b.tail = Vector(tail)
        b.roll = roll
        if parent:
            b.parent = eb[parent]
        return b

    add_bone("Hips", (0, 0, h_hip), (0, 0, h_spine))
    add_bone("Spine", (0, 0, h_spine), (0, 0, h_chest), "Hips")
    add_bone("Chest", (0, 0, h_chest), (0, 0, h_neck), "Spine")
    add_bone("Neck", (0, 0, h_neck), (0, 0, h_head), "Chest")
    add_bone("Head", (0, 0, h_head), (0, 0, h_head + 0.22), "Neck")

    # Left (+X) & Right (-X) Arms (hanging down)
    add_bone("UpperArm_L", (sh_x, 0, h_neck - 0.04), (sh_x + 0.04, 0, elbow_z), "Chest")
    add_bone("LowerArm_L", (sh_x + 0.04, 0, elbow_z), (sh_x + 0.06, -0.02, wrist_z), "UpperArm_L")
    add_bone("Hand_L", (sh_x + 0.06, -0.02, wrist_z), (sh_x + 0.06, -0.02, wrist_z - 0.12), "LowerArm_L")

    add_bone("UpperArm_R", (-sh_x, 0, h_neck - 0.04), (-sh_x - 0.04, 0, elbow_z), "Chest")
    add_bone("LowerArm_R", (-sh_x - 0.04, 0, elbow_z), (-sh_x - 0.06, -0.02, wrist_z), "UpperArm_R")
    add_bone("Hand_R", (-sh_x - 0.06, -0.02, wrist_z), (-sh_x - 0.06, -0.02, wrist_z - 0.12), "LowerArm_R")

    # Left (+X) & Right (-X) Legs
    add_bone("Thigh_L", (hip_x, 0, h_hip), (hip_x, 0, z_knee), "Hips")
    add_bone("Shin_L", (hip_x, 0, z_knee), (hip_x, 0, z_ankle), "Thigh_L")
    add_bone("Foot_L", (hip_x, 0, z_ankle), (hip_x, -0.14, 0.02), "Shin_L")

    add_bone("Thigh_R", (-hip_x, 0, h_hip), (-hip_x, 0, z_knee), "Hips")
    add_bone("Shin_R", (-hip_x, 0, z_knee), (-hip_x, 0, z_ankle), "Thigh_R")
    add_bone("Foot_R", (-hip_x, 0, z_ankle), (-hip_x, -0.14, 0.02), "Shin_R")

    if cfg.get("has_scarf"):
        # Flowing scarf trailing behind (+Y in Blender!)
        add_bone("Scarf_1", (-0.06, 0.08, h_neck - 0.02), (-0.08, 0.38, h_neck - 0.06), "Chest")
        add_bone("Scarf_2", (-0.08, 0.38, h_neck - 0.06), (-0.11, 0.72, h_neck - 0.14), "Scarf_1")

    bpy.ops.object.mode_set(mode='OBJECT')
    return arm_obj


def build_character_geometry(arm_obj, cfg, mats, col):
    sh_x = cfg["shoulder_x"]
    hip_x = cfg["hip_x"]
    h_hip = cfg["z_hip"]
    h_neck = cfg["z_neck"]
    h_head = cfg["z_head"]
    z_knee = cfg["z_knee"]
    z_ankle = cfg["z_ankle"]
    elbow_z = cfg["z_elbow"]
    wrist_z = cfg["z_wrist"]
    is_female = cfg["is_female"]

    # 1. Tailored Coat / Torso (smoothly weighted across Hips -> Spine -> Chest)
    if not is_female:
        coat_profiles = [
            (0.0, 0.01, 0.50, 0.23, 0.175, 0.03, 5.0),
            (0.0, 0.00, 0.72, 0.21, 0.155, 0.02, 5.0),
            (0.0, 0.00, h_hip, 0.195, 0.142, 0.01, 4.0),
            (0.0, 0.00, 1.06, 0.185, 0.135, 0.005, 4.0),
            (0.0, 0.00, 1.24, 0.220, 0.148, 0.0, 4.0),
            (0.0, 0.00, h_neck - 0.04, 0.238, 0.140, 0.0, 4.0),
            (0.0, 0.00, h_neck + 0.01, 0.11, 0.10, 0.0, 4.0),
        ]
    else:
        coat_profiles = [
            (0.0, 0.03, 0.48, 0.255, 0.225, 0.055, 5.0),
            (0.0, 0.01, 0.70, 0.205, 0.175, 0.03, 5.0),
            (0.0, 0.00, h_hip, 0.165, 0.135, 0.012, 4.0),
            (0.0, 0.00, 1.00, 0.138, 0.110, 0.005, 4.0),
            (0.0, 0.00, 1.18, 0.170, 0.128, 0.0, 4.0),
            (0.0, 0.00, h_neck - 0.04, 0.182, 0.115, 0.0, 4.0),
            (0.0, 0.00, h_neck + 0.01, 0.09, 0.088, 0.0, 4.0),
        ]
    coat_obj = make_mesh_part("Coat_Torso", bm_loft(coat_profiles), mats["coat"], col)
    bind_torso_weighted(coat_obj, arm_obj, h_hip, h_neck - 0.12)

    # Raised Collar on Chest
    collar_p = [
        (0.0, 0.005, h_neck - 0.02, 0.105 if not is_female else 0.088, 0.10 if not is_female else 0.086, 0.0, 4.0),
        (0.0, 0.010, h_neck + 0.07, 0.115 if not is_female else 0.095, 0.108 if not is_female else 0.092, 0.0, 4.0),
    ]
    collar_obj = make_mesh_part("Coat_Collar", bm_loft(collar_p, cap_top=False, cap_bottom=False), mats["coat"], col)
    bind_rigid_to_bone(collar_obj, arm_obj, "Chest")

    # 2. Neck & Expressive Head (with subtle eyes & sculpted hair facing -Y!)
    neck_obj = make_mesh_part("Neck_Mesh", bm_cylinder((0, 0, h_neck), (0, 0, h_head + 0.04), 0.052 if not is_female else 0.043, 0.048 if not is_female else 0.040), mats["skin"], col)
    bind_rigid_to_bone(neck_obj, arm_obj, "Neck")

    head_r = 0.098 if not is_female else 0.090
    head_c = Vector((0, 0, h_head + 0.11))
    head_obj = make_mesh_part("Head_Mesh", bm_sphere(head_c, head_r, scale=(0.86, 0.98, 1.13)), mats["skin"], col)
    bind_rigid_to_bone(head_obj, arm_obj, "Head")

    # Subtle expressive eyes & nose bridge facing -Y (front of face!)
    for side, ex in [("L", 0.032), ("R", -0.032)]:
        eye_obj = make_mesh_part(f"Eye_{side}", bm_sphere(head_c + Vector((ex, -head_r * 0.90, 0.01)), 0.011, scale=(1.1, 0.6, 0.95)), mats["hair"], col)
        bind_rigid_to_bone(eye_obj, arm_obj, "Head")

    # Hair crown (+ flowing hair back for Jxj!)
    hair_bm = bm_sphere(head_c + Vector((0, 0.018, 0.025)), head_r * 1.07, scale=(0.91, 1.02, 1.02))
    hair_obj = make_mesh_part("Hair_Main", hair_bm, mats["hair"], col)
    bind_rigid_to_bone(hair_obj, arm_obj, "Head")

    if is_female:
        # Sweeping long dark hair flowing behind shoulders (+Y)
        for hi, (hx, hy, hz, sy, r) in enumerate([
            (0.0, 0.12, -0.05, 0.25, 0.068),
            (-0.055, 0.09, -0.07, 0.22, 0.048),
            (0.055, 0.09, -0.07, 0.22, 0.048),
        ]):
            lock = make_mesh_part(f"Hair_Lock_{hi}", bm_sphere(head_c + Vector((hx, hy, hz)), r, scale=(0.85, sy / r, 0.65), rot=(math.radians(22), 0, -hx * 2.0)), mats["hair"], col)
            bind_rigid_to_bone(lock, arm_obj, "Head")

    # 3. Arms & Hands (Left = +X, Right = -X)
    r_ua = 0.058 if not is_female else 0.046
    r_la = 0.045 if not is_female else 0.036
    for side, sx in [("L", 1.0), ("R", -1.0)]:
        p_sh = (sx * sh_x, 0, h_neck - 0.04)
        p_el = (sx * (sh_x + 0.04), 0, elbow_z)
        p_wr = (sx * (sh_x + 0.06), -0.02, wrist_z)

        ua_bm = bm_cylinder(p_sh, p_el, r_ua, r_la * 1.05)
        ua_obj = make_mesh_part(f"UpperArm_{side}_Mesh", ua_bm, mats["coat"], col)
        bind_rigid_to_bone(ua_obj, arm_obj, f"UpperArm_{side}")

        sh_cap = make_mesh_part(f"Shoulder_{side}", bm_sphere(p_sh, r_ua * 1.02), mats["coat"], col)
        bind_rigid_to_bone(sh_cap, arm_obj, f"UpperArm_{side}")

        la_bm = bm_cylinder(p_el, p_wr, r_la, r_la * 0.80)
        la_obj = make_mesh_part(f"LowerArm_{side}_Mesh", la_bm, mats["coat"], col)
        bind_rigid_to_bone(la_obj, arm_obj, f"LowerArm_{side}")

        hand_c = Vector((p_wr[0], p_wr[1], p_wr[2] - 0.045))
        hand_obj = make_mesh_part(f"Hand_{side}_Mesh", bm_sphere(hand_c, 0.036 if not is_female else 0.030, scale=(0.65, 0.92, 1.35)), mats["skin"], col)
        bind_rigid_to_bone(hand_obj, arm_obj, f"Hand_{side}")

        # Dreamer's gleaming gold wedding band on Left Hand!
        if (not is_female) and side == "L":
            bpy.ops.mesh.primitive_torus_add(
                major_radius=0.015,
                minor_radius=0.0045,
                major_segments=20,
                minor_segments=10,
                location=(hand_c.x, hand_c.y - 0.012, hand_c.z - 0.025),
            )
            ring = bpy.context.active_object
            ring.name = "WeddingRing_Gold"
            for c in list(ring.users_collection):
                c.objects.unlink(ring)
            col.objects.link(ring)
            ring.data.materials.append(mats["gold"])
            set_smooth(ring)
            bind_rigid_to_bone(ring, arm_obj, "Hand_L")

    # 4. Legs & Shoes
    r_th = 0.075 if not is_female else 0.062
    r_sh = 0.052 if not is_female else 0.042
    for side, sx in [("L", 1.0), ("R", -1.0)]:
        p_hip = (sx * hip_x, 0, h_hip)
        p_kn = (sx * hip_x, 0, z_knee)
        p_an = (sx * hip_x, 0, z_ankle)

        th_obj = make_mesh_part(f"Thigh_{side}_Mesh", bm_cylinder(p_hip, p_kn, r_th, r_sh * 1.06), mats["pants"], col)
        bind_rigid_to_bone(th_obj, arm_obj, f"Thigh_{side}")

        sh_obj = make_mesh_part(f"Shin_{side}_Mesh", bm_cylinder(p_kn, p_an, r_sh, r_sh * 0.76), mats["pants"], col)
        bind_rigid_to_bone(sh_obj, arm_obj, f"Shin_{side}")

        foot_obj = make_mesh_part(f"Foot_{side}_Mesh", bm_sphere((sx * hip_x, -0.05, 0.042), 0.062, scale=(0.75, 1.75, 0.55)), mats["shoes"], col)
        bind_rigid_to_bone(foot_obj, arm_obj, f"Foot_{side}")

    # 5. Jxj's Flowing Crimson Scarf (Neck wrap + rigged 2-bone billowing tail!)
    if cfg.get("has_scarf"):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.095,
            minor_radius=0.036,
            major_segments=24,
            minor_segments=12,
            location=(0, 0.0, h_neck + 0.01),
        )
        sc_neck = bpy.context.active_object
        sc_neck.name = "Scarf_Neck"
        for c in list(sc_neck.users_collection):
            c.objects.unlink(sc_neck)
        col.objects.link(sc_neck)
        sc_neck.data.materials.append(mats["scarf"])
        set_smooth(sc_neck)
        bind_rigid_to_bone(sc_neck, arm_obj, "Chest")

        # Tail segment 1 & 2 bound to Scarf_1 & Scarf_2
        s1 = make_mesh_part("Scarf_Tail1", bm_sphere((-0.07, 0.23, h_neck - 0.04), 0.06, scale=(0.95, 2.8, 0.32), rot=(0.12, 0, 0.08)), mats["scarf"], col)
        bind_rigid_to_bone(s1, arm_obj, "Scarf_1")
        s2 = make_mesh_part("Scarf_Tail2", bm_sphere((-0.095, 0.54, h_neck - 0.10), 0.055, scale=(0.9, 3.1, 0.28), rot=(0.18, 0, -0.06)), mats["scarf"], col)
        bind_rigid_to_bone(s2, arm_obj, "Scarf_2")


# ---------------------------------------------------------------------------
# Skeletal Animation Clips (7 expressive Actions baked to NLA tracks!)
# ---------------------------------------------------------------------------
def build_animations(arm_obj, has_scarf=False):
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode='POSE')
    for pb in arm_obj.pose.bones:
        pb.rotation_mode = 'XYZ'

    def reset_pose():
        for pb in arm_obj.pose.bones:
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)

    def key_pose(frame, bone_rots, hip_loc=(0, 0, 0)):
        reset_pose()
        hips = arm_obj.pose.bones["Hips"]
        hips.location = Vector(hip_loc)
        hips.keyframe_insert("location", frame=frame)
        for bname, rot_deg in bone_rots.items():
            if bname in arm_obj.pose.bones:
                pb = arm_obj.pose.bones[bname]
                pb.rotation_euler = Euler((math.radians(rot_deg[0]), math.radians(rot_deg[1]), math.radians(rot_deg[2])), 'XYZ')
                pb.keyframe_insert("rotation_euler", frame=frame)
        # Ensure all major bones have clean rest keys so tracks don't bleed across actions
        for pb in arm_obj.pose.bones:
            if pb.name not in bone_rots:
                pb.keyframe_insert("rotation_euler", frame=frame)

    def push_action(action_name, num_frames, pose_fn):
        action = bpy.data.actions.new(name=action_name)
        arm_obj.animation_data_create()
        arm_obj.animation_data.action = action
        steps = 8
        for i in range(steps + 1):
            t = i / steps  # 0.0 .. 1.0 (seamless loop!)
            frame = 1 + int(round(t * num_frames))
            rots, hloc = pose_fn(t)
            key_pose(frame, rots, hloc)

        # Push action onto NLA track so glTF exporter exports ALL animations cleanly!
        track = arm_obj.animation_data.nla_tracks.new()
        track.name = action_name
        strip = track.strips.new(action_name, 1, action)
        strip.name = action_name
        arm_obj.animation_data.action = None

    # Note on bone local X rotation:
    # Since bones point along +Z (torso/head) or -Z (arms/legs), and forward is -Y:
    # For legs/arms pointing down (-Z): positive X rotation swings forward (-Y)! Let's verify:
    # Right-hand rule around +X: +Y rotates toward +Z, -Z rotates toward +Y (backward);
    # Wait: -Z rotated by +theta around +X -> (0, sin(theta), -cos(theta)) which is +Y (BACKWARD)!
    # So NEGATIVE X rotation swings arms/legs FORWARD (-Y)!!
    # And for Spine/Chest/Head pointing UP (+Z): +Z rotated by +theta around +X -> (0, -sin(theta), cos(theta)) = -Y (FORWARD lean)!

    # 1. Idle (gentle breathing, subtle sway)
    def anim_idle(t):
        s = math.sin(2 * math.pi * t)
        c = math.cos(2 * math.pi * t)
        rots = {
            "Chest": (2.0 * s, 0, 1.5 * c),
            "Head": (-2.0 * s, 0, 3.0 * s),
            "UpperArm_L": (3.0 * s, 0, -4.0),
            "UpperArm_R": (-3.0 * s, 0, 4.0),
            "LowerArm_L": (-8.0 + 2.0 * s, 0, 0),
            "LowerArm_R": (-8.0 - 2.0 * s, 0, 0),
        }
        if has_scarf:
            rots["Scarf_1"] = (6.0 * s, 0, 5.0 * c)
            rots["Scarf_2"] = (10.0 * c, 0, -8.0 * s)
        return rots, (0, 0, 0.008 * s)

    # 2. Walk (smooth natural campus stroll)
    def anim_walk(t):
        ph = 2 * math.pi * t
        s = math.sin(ph)
        c = math.cos(ph)
        bob = abs(math.sin(ph)) * 0.035
        # Left leg forward when s > 0 -> negative X rotation!
        knee_l = max(0.0, -c) * 34.0
        knee_r = max(0.0, c) * 34.0
        rots = {
            "Hips": (0, 0, 5.0 * s),
            "Chest": (3.5, 0, -7.0 * s),
            "Head": (-2.0, 0, 2.0 * s),
            "Thigh_L": (-26.0 * s, 0, 0),
            "Shin_L": (knee_l, 0, 0),
            "Thigh_R": (26.0 * s, 0, 0),
            "Shin_R": (knee_r, 0, 0),
            "UpperArm_L": (22.0 * s, 0, -4.0),
            "LowerArm_L": (-18.0 - max(0, -s) * 14.0, 0, 0),
            "UpperArm_R": (-22.0 * s, 0, 4.0),
            "LowerArm_R": (-18.0 - max(0, s) * 14.0, 0, 0),
        }
        if has_scarf:
            rots["Scarf_1"] = (12.0 + 10.0 * s, 0, 8.0 * c)
            rots["Scarf_2"] = (15.0 + 14.0 * c, 0, -12.0 * s)
        return rots, (0, 0, bob)

    # 3. Run (energetic forward-leaning run — Jxj running toward him!)
    def anim_run(t):
        ph = 2 * math.pi * t
        s = math.sin(ph)
        c = math.cos(ph)
        bob = abs(math.sin(ph)) * 0.065 - 0.03
        knee_l = max(0.0, -c) * 68.0 + 12.0
        knee_r = max(0.0, c) * 68.0 + 12.0
        rots = {
            "Hips": (6.0, 0, 10.0 * s),
            "Spine": (8.0, 0, -6.0 * s),
            "Chest": (6.0, 0, -10.0 * s),
            "Head": (-14.0, 0, 4.0 * s),
            "Thigh_L": (-48.0 * s - 8.0, 0, 0),
            "Shin_L": (knee_l, 0, 0),
            "Thigh_R": (48.0 * s - 8.0, 0, 0),
            "Shin_R": (knee_r, 0, 0),
            "UpperArm_L": (46.0 * s, 0, -6.0),
            "LowerArm_L": (-68.0, 0, 0),
            "UpperArm_R": (-46.0 * s, 0, 6.0),
            "LowerArm_R": (-68.0, 0, 0),
        }
        if has_scarf:
            rots["Scarf_1"] = (28.0 + 12.0 * s, 0, 10.0 * c)
            rots["Scarf_2"] = (20.0 + 18.0 * c, 0, -15.0 * s)
        return rots, (0, 0, bob)

    # 4. Hesitate (pausing, subtly glancing down at left hand/wedding ring, conflicted head shake)
    def anim_hesitate(t):
        ph = 2 * math.pi * t
        s = math.sin(ph)
        rots = {
            "Spine": (4.0, 0, -4.0),
            "Chest": (5.0 + 2.0 * s, 0, -6.0),
            "Head": (18.0 + 4.0 * s, 0, 14.0 + 8.0 * math.sin(ph * 0.5)),
            "UpperArm_L": (-28.0, 0, -10.0),
            "LowerArm_L": (-48.0, 12.0, 0),
            "UpperArm_R": (5.0, 0, 5.0),
            "LowerArm_R": (-14.0, 0, 0),
        }
        if has_scarf:
            rots["Scarf_1"] = (5.0 * s, 0, 4.0 * s)
        return rots, (0, 0, 0.004 * s)

    # 5. Talk (warm expressive conversational gestures & head nods)
    def anim_talk(t):
        ph = 2 * math.pi * t
        s = math.sin(ph)
        c = math.cos(ph)
        rots = {
            "Chest": (4.0, 0, 4.0 * s),
            "Head": (6.0 * math.sin(ph * 2.0), 0, 6.0 * c),
            "UpperArm_L": (-24.0 + 10.0 * s, 0, -12.0),
            "LowerArm_L": (-55.0 + 14.0 * c, 0, 0),
            "UpperArm_R": (-30.0 - 12.0 * c, 0, 12.0),
            "LowerArm_R": (-62.0 + 16.0 * s, 0, 0),
        }
        if has_scarf:
            rots["Scarf_1"] = (6.0 * s, 0, 5.0 * c)
        return rots, (0, 0, 0.006 * s)

    # 6. ReachOut (earnestly extending hand toward the other person!)
    def anim_reach_out(t):
        ph = 2 * math.pi * t
        s = math.sin(ph)
        rots = {
            "Spine": (7.0, 0, 0),
            "Chest": (6.0, 0, 6.0),
            "Head": (-6.0, 0, -4.0),
            "UpperArm_R": (-68.0 + 5.0 * s, 0, 8.0),
            "LowerArm_R": (-18.0 + 4.0 * s, 0, 0),
            "UpperArm_L": (-14.0, 0, -6.0),
            "LowerArm_L": (-24.0, 0, 0),
        }
        if has_scarf:
            rots["Scarf_1"] = (10.0 + 6.0 * s, 0, 5.0)
        return rots, (0, 0, 0.005 * s)

    # 7. Sit (for classroom chair or campus park bench!)
    def anim_sit(t):
        s = math.sin(2 * math.pi * t)
        rots = {
            "Chest": (5.0 + 2.0 * s, 0, 0),
            "Head": (2.0 * s, 0, 5.0 * s),
            "Thigh_L": (-86.0, 0, -4.0),
            "Shin_L": (86.0, 0, 0),
            "Thigh_R": (-86.0, 0, 4.0),
            "Shin_R": (86.0, 0, 0),
            "UpperArm_L": (-22.0, 0, -8.0),
            "LowerArm_L": (-52.0, 0, 0),
            "UpperArm_R": (-22.0, 0, 8.0),
            "LowerArm_R": (-52.0, 0, 0),
        }
        return rots, (0, 0, -0.42)

    push_action("Idle", 60, anim_idle)
    push_action("Walk", 36, anim_walk)
    push_action("Run", 24, anim_run)
    push_action("Hesitate", 60, anim_hesitate)
    push_action("Talk", 48, anim_talk)
    push_action("ReachOut", 48, anim_reach_out)
    push_action("Sit", 60, anim_sit)

    bpy.ops.object.mode_set(mode='OBJECT')


def export_character(filename, cfg, palette):
    clear_scene()
    col = bpy.context.scene.collection

    mats = {
        "coat": make_mat("Mat_Coat", palette["coat"], roughness=0.78),
        "pants": make_mat("Mat_Pants", palette["pants"], roughness=0.74),
        "shoes": make_mat("Mat_Shoes", (0.04, 0.04, 0.045, 1.0), roughness=0.38, metallic=0.15),
        "skin": make_mat("Mat_Skin", (0.80, 0.62, 0.51, 1.0), roughness=0.46),
        "hair": make_mat("Mat_Hair", (0.028, 0.022, 0.020, 1.0), roughness=0.35),
        "gold": make_mat("Mat_GoldRing", (1.0, 0.82, 0.28, 1.0), roughness=0.10, metallic=1.0, emission=(1.0, 0.82, 0.34, 1.0), emission_strength=1.2),
        "scarf": make_mat("Mat_Scarf", (0.68, 0.09, 0.13, 1.0), roughness=0.68),
    }

    arm_obj = build_armature(cfg["arm_name"], cfg, col)
    build_character_geometry(arm_obj, cfg, mats, col)
    build_animations(arm_obj, has_scarf=cfg.get("has_scarf", False))

    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_animations=True,
        export_animation_mode='NLA_TRACKS',
        export_yup=True,
        export_materials='EXPORT',
    )
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"EXPORTED CHARACTER GLB: {out_path} ({size_kb:.1f} KB)")


def main():
    # 1. Dreamer (Male, ~1.78m, midnight navy coat + gold ring)
    dreamer_cfg = {
        "arm_name": "Armature_Dreamer",
        "is_female": False,
        "has_scarf": False,
        "z_hip": 0.92,
        "z_spine": 1.06,
        "z_chest": 1.24,
        "z_neck": 1.44,
        "z_head": 1.54,
        "shoulder_x": 0.22,
        "hip_x": 0.11,
        "z_knee": 0.49,
        "z_ankle": 0.08,
        "z_elbow": 1.12,
        "z_wrist": 0.84,
    }
    dreamer_pal = {
        "coat": (0.045, 0.068, 0.125, 1.0),
        "pants": (0.032, 0.036, 0.048, 1.0),
    }
    export_character("dreamer.glb", dreamer_cfg, dreamer_pal)

    # 2. Jxj (Female, ~1.65m, warm ivory-camel trench coat + animated crimson scarf)
    jxj_cfg = {
        "arm_name": "Armature_Jxj",
        "is_female": True,
        "has_scarf": True,
        "z_hip": 0.86,
        "z_spine": 0.99,
        "z_chest": 1.15,
        "z_neck": 1.33,
        "z_head": 1.42,
        "shoulder_x": 0.175,
        "hip_x": 0.09,
        "z_knee": 0.46,
        "z_ankle": 0.08,
        "z_elbow": 1.04,
        "z_wrist": 0.79,
    }
    jxj_pal = {
        "coat": (0.80, 0.68, 0.54, 1.0),
        "pants": (0.14, 0.065, 0.105, 1.0),
    }
    export_character("jxj.glb", jxj_cfg, jxj_pal)


if __name__ == "__main__":
    main()
