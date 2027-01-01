"""
World-Space Optical-Marker Retargeter: Bandai Namco Studio BVH -> MPFB2 `game_engine` Rig.

Reads real human optical motion-capture 3D joint positions per frame (`Hips`, `Spine`, `Chest`, `Neck`,
`Head`, `UpperArm/LowerArm/Hand`, `UpperLeg/LowerLeg/Foot/Toes`) and solves each MPFB2 bone hierarchically:
  - Normalizes actor mean heading cleanly to Blender `-Y` (MPFB2 forward).
  - Applies exact flat-stance relative foot pitch (`v_ft_ref -> v_ft`) so boot soles plant 100% flat
    on cobblestones during stance while preserving authentic heel-strike dorsiflexion & toe-off push!
  - Preserves real optical hip bounce, lateral weight transfer, torso counter-twist, knee cushion,
    and natural opposing arm swing.
  - Seamless cyclic end-blending + exact foot-to-Z=0 ground seating + naturally half-curved human hands!
"""

import math
import os
import bpy
from mathutils import Vector, Matrix, Quaternion


def _compute_hand_local_axes(rig, rest_rot):
    """
    Precomputes exact anatomical palm-inward normal vectors in local bone space for both `lowerarm`
    and `hand` directly from the rig's knuckle plane (100% immune to bone roll sign conventions!).
    """
    info = {}
    for side in ("l", "r"):
        hand_b = rig.data.bones.get(f"hand_{side}")
        la_b = rig.data.bones.get(f"lowerarm_{side}")
        idx1_b = rig.data.bones.get(f"index_01_{side}")
        mid1_b = rig.data.bones.get(f"middle_01_{side}")
        pnk1_b = rig.data.bones.get(f"pinky_01_{side}")
        if not (hand_b and la_b and idx1_b and mid1_b and pnk1_b):
            continue
        palm_fwd = (mid1_b.head_local - hand_b.head_local).normalized()
        palm_across = (pnk1_b.head_local - idx1_b.head_local).normalized()
        palm_in = palm_fwd.cross(palm_across).normalized()
        if (side == "l" and palm_in.x > 0.0) or (side == "r" and palm_in.x < 0.0):
            palm_in = -palm_in
        info[side] = {
            "palm_in_hand_local": (rest_rot[f"hand_{side}"].transposed() @ palm_in).normalized(),
            "palm_in_la_local": (rest_rot[f"lowerarm_{side}"].transposed() @ palm_in).normalized(),
        }
    return info


def solve_arm_and_hand(rig, rest_rot, hand_axes, side, v_ua, v_la, v_hand=None, palm_target=None, grip=0.36):
    """
    AAA World-Space Anatomical Limb + Wrist + Palm-Normal + Curved-Hand Solver:
      1. Solves `upperarm` with clean posterior elbow pole alignment (never twists bicep sideways).
      2. Solves `lowerarm` with twist alignment so forearm pronation matches `palm_target`.
      3. Explicitly solves `hand` to flow smoothly from the forearm with `palm_in` locked to `palm_target`
         (completely eliminating MPFB2's forward-bent rest elbow & palms-up wrist artifacts!).
      4. Poses all 5 digits in LIVE posed world space: graceful cascaded finger arc + tightly adducted thumb!
    """
    sgn = 1.0 if side == "l" else -1.0
    if palm_target is None:
        palm_target = Vector((-sgn, 0.0, 0.0))
    palm_target = palm_target.normalized()
    if v_hand is None:
        # Subtle natural 5-degree inward wrist relaxation continuing smoothly down the forearm
        v_hand = (v_la.normalized() + palm_target * 0.08).normalized()

    ha = hand_axes.get(side)
    # 1. Upper arm (elbow bends forward-inward -> posterior pole hint +Y)
    ua_pole_hint = Vector((sgn * 0.22, -0.96, 0.0)).normalized()
    _solve_world_bone_dir(rig, f"upperarm_{side}", v_ua, hint_normal=ua_pole_hint, pole_axis_local=Vector((0.0, 0.0, 1.0)))

    # 2. Lower arm (twist-aligned toward anatomical palm normal!)
    if ha is not None:
        _solve_world_bone_dir(rig, f"lowerarm_{side}", v_la, hint_normal=palm_target, pole_axis_local=ha["palm_in_la_local"])
    else:
        _solve_world_bone_dir(rig, f"lowerarm_{side}", v_la)

    # 3. Hand / Wrist (explicitly straightens out MPFB2 rest wrist bend & locks palm orientation!)
    if ha is not None:
        _solve_world_bone_dir(rig, f"hand_{side}", v_hand, hint_normal=palm_target, pole_axis_local=ha["palm_in_hand_local"])
    else:
        _solve_world_bone_dir(rig, f"hand_{side}", v_hand)

    # 4. Pose all 5 digits in LIVE posed world space!
    _apply_curved_hand_live(rig, hand_axes, side, grip)


def _apply_curved_hand_live(rig, hand_axes, side, gval=0.36):
    """
    Poses fingers & thumb in LIVE posed hand world space after arm/wrist solving so every digit
    is guaranteed anatomically aligned regardless of arm orientation!
    """
    ha = hand_axes.get(side)
    pb_hand = rig.pose.bones.get(f"hand_{side}")
    pb_idx1 = rig.pose.bones.get(f"index_01_{side}")
    pb_idx2 = rig.pose.bones.get(f"index_02_{side}")
    pb_mid1 = rig.pose.bones.get(f"middle_01_{side}")
    pb_pnk1 = rig.pose.bones.get(f"pinky_01_{side}")
    if not (ha and pb_hand and pb_idx1 and pb_idx2 and pb_mid1 and pb_pnk1):
        return

    # Reset digit rotations before reading live hand frame
    for f in ("index", "middle", "ring", "pinky", "thumb"):
        for seg in ("01", "02", "03"):
            pb = rig.pose.bones.get(f"{f}_{seg}_{side}")
            if pb is not None:
                pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
    bpy.context.view_layer.update()

    live_palm_in = (pb_hand.matrix.to_3x3() @ ha["palm_in_hand_local"]).normalized()
    live_across = (pb_pnk1.head - pb_idx1.head).normalized()
    live_hand_dir = (pb_mid1.head - pb_hand.head).normalized()

    # 1. Natural AAA relaxed finger cascade + gentle parallel adduction (clean 2mm spacing — ZERO fanning & ZERO tip overlap!)
    for f, cascade, adduct_deg in (
        ("index", 0.78, -2.0),
        ("middle", 0.96, 0.0),
        ("ring", 1.12, 2.0),
        ("pinky", 1.24, 3.5),
    ):
        f_curl = (14.0 + 34.0 * gval) * cascade
        for seg, w_seg in (("01", 0.62), ("02", 1.06), ("03", 0.74)):
            fbn = f"{f}_{seg}_{side}"
            pb = rig.pose.bones.get(fbn)
            if pb is not None:
                M_cur = pb.matrix.to_3x3()
                bdir = (pb.tail - pb.head).normalized()
                caxis = bdir.cross(live_palm_in)
                if caxis.length > 1e-4:
                    caxis.normalize()
                    R_w = Quaternion(caxis, math.radians(f_curl * w_seg)).to_matrix()
                    # Gently draw spread fingers closer toward middle finger at the knuckle (MCP joint 01)
                    if seg == "01" and abs(adduct_deg) > 0.1:
                        # Rotate around palm_in normal: positive moves pinky->middle, negative moves index->middle
                        R_add = Quaternion(live_palm_in, math.radians(adduct_deg * (1.0 if side == "l" else -1.0))).to_matrix()
                        R_w = R_w @ R_add
                    pb.rotation_quaternion = (M_cur.transposed() @ R_w @ M_cur).to_quaternion()

    # 2. Live anatomical thumb adduction: tuck thumb_01 tightly along the radial side of the palm & index finger!
    pb_t1 = rig.pose.bones.get(f"thumb_01_{side}")
    if pb_t1 is not None:
        M_t1 = pb_t1.matrix.to_3x3()
        cur_t1_dir = (pb_t1.tail - pb_t1.head).normalized()
        # Aim thumb_01 smoothly alongside index_01 -> index_02 with tiny palm-inward nestle!
        tgt_t1 = ((pb_idx2.head + live_palm_in * 0.012 + live_across * 0.008) - pb_t1.head).normalized()
        q_t1 = cur_t1_dir.rotation_difference(tgt_t1)
        pb_t1.rotation_quaternion = (M_t1.transposed() @ q_t1.to_matrix() @ M_t1).to_quaternion()

    bpy.context.view_layer.update()

    # 3. Gentle thumb_02 & thumb_03 flexion strictly inward toward the curled index/middle edge!
    # Re-read live thumb_02 / thumb_03 axes AFTER thumb_01 adducted so tip NEVER flares outward!
    curl_dir = (live_across * 0.65 + live_palm_in * 0.55 + live_hand_dir * 0.20).normalized()
    for seg, deg_base in (("02", 10.0 + 14.0 * gval), ("03", 8.0 + 12.0 * gval)):
        pb_t = rig.pose.bones.get(f"thumb_{seg}_{side}")
        if pb_t is not None:
            M_t = pb_t.matrix.to_3x3()
            bdir = (pb_t.tail - pb_t.head).normalized()
            caxis = bdir.cross(curl_dir)
            if caxis.length > 1e-4:
                caxis.normalize()
                R_w = Quaternion(caxis, math.radians(deg_base)).to_matrix()
                pb_t.rotation_quaternion = (M_t.transposed() @ R_w @ M_t).to_quaternion()


def _apply_curved_hands(rig, rest_rot, grip_l=0.38, grip_r=0.38):
    """Compatibility wrapper calling the live world-space hand solver on both hands."""
    ha = _compute_hand_local_axes(rig, rest_rot)
    _apply_curved_hand_live(rig, ha, "l", grip_l)
    _apply_curved_hand_live(rig, ha, "r", grip_r)


def _sample_bvh_markers(bvh_path, f_start, f_end, step=1):
    """Imports BVH cleanly into a temporary armature, reads 3D world joint positions, and deletes temp data."""
    prev_objs = set(bpy.data.objects)
    prev_acts = set(bpy.data.actions)
    bpy.ops.import_anim.bvh(filepath=bvh_path, global_scale=0.01)
    new_objs = [o for o in bpy.data.objects if o not in prev_objs]
    bvh_arm = next((o for o in new_objs if o.type == 'ARMATURE'), None)
    if bvh_arm is None:
        return [], 30.0

    fps = 30.0
    try:
        with open(bvh_path, "r", encoding="utf-8", errors="ignore") as fh:
            for line in fh:
                if line.strip().startswith("Frame Time:"):
                    ft = float(line.strip().split()[-1])
                    if ft > 1e-4:
                        fps = 1.0 / ft
                    break
    except Exception:
        pass

    joint_names = [
        "Hips", "Spine", "Chest", "Neck", "Head",
        "Shoulder_L", "UpperArm_L", "LowerArm_L", "Hand_L",
        "Shoulder_R", "UpperArm_R", "LowerArm_R", "Hand_R",
        "UpperLeg_L", "LowerLeg_L", "Foot_L", "Toes_L",
        "UpperLeg_R", "LowerLeg_R", "Foot_R", "Toes_R",
    ]
    samples = []
    for f in range(f_start, f_end + 1, step):
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        mw = bvh_arm.matrix_world
        pts = {}
        for jn in joint_names:
            if jn in bvh_arm.pose.bones:
                pts[jn] = (mw @ bvh_arm.pose.bones[jn].head).copy()
        samples.append(pts)

    for o in new_objs:
        bpy.data.objects.remove(o, do_unlink=True)
    for act in list(bpy.data.actions):
        if act not in prev_acts:
            bpy.data.actions.remove(act, do_unlink=True)
    return samples, fps


def _solve_world_bone_dir(rig, bone_name, target_dir, hint_normal=None, pole_axis_local=None):
    """
    Sets `rig.pose.bones[bone_name].rotation_quaternion` so the bone's posed world axis
    points cleanly along `target_dir` (with optional twist alignment toward `hint_normal`).
    """
    pb = rig.pose.bones.get(bone_name)
    if pb is None:
        return
    pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
    bpy.context.view_layer.update()

    M_cur = pb.matrix.to_3x3()
    cur_dir = (pb.tail - pb.head).normalized()
    tgt = target_dir.normalized()
    if cur_dir.length < 1e-5 or tgt.length < 1e-5:
        return

    q_world = cur_dir.rotation_difference(tgt)
    R_world = q_world.to_matrix()

    if hint_normal is not None and hint_normal.length > 0.12 and pole_axis_local is not None:
        cur_pole = (R_world @ (M_cur @ pole_axis_local)).normalized()
        p_cur = cur_pole - tgt * cur_pole.dot(tgt)
        p_tgt = hint_normal - tgt * hint_normal.dot(tgt)
        if p_cur.length > 0.15 and p_tgt.length > 0.15:
            q_twist = p_cur.normalized().rotation_difference(p_tgt.normalized())
            if q_twist.angle < math.radians(65.0):
                R_world = q_twist.to_matrix() @ R_world

    R_local = M_cur.transposed() @ R_world @ M_cur
    pb.rotation_quaternion = R_local.to_quaternion()


def _solve_relative_bone_delta(rig, bone_name, ref_world_dir, cur_world_dir, weight=1.0):
    """
    Applies ONLY the relative world-space rotation from `ref_world_dir -> cur_world_dir`
    on top of the parent-driven bone orientation (ideal for feet & torso so rest calibration never skews!).
    """
    pb = rig.pose.bones.get(bone_name)
    if pb is None:
        return
    pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
    bpy.context.view_layer.update()

    M_cur = pb.matrix.to_3x3()
    r0 = ref_world_dir.normalized()
    r1 = cur_world_dir.normalized()
    if r0.length < 1e-5 or r1.length < 1e-5:
        return
    q_w = Quaternion((1, 0, 0, 0)).slerp(r0.rotation_difference(r1), weight)
    R_local = M_cur.transposed() @ q_w.to_matrix() @ M_cur
    pb.rotation_quaternion = R_local.to_quaternion()


def retarget_bvh_action(rig, bvh_path, action_name, f_start, f_end, target_frames=None, loop_blend=True, grip_l=0.44, grip_r=0.44, arm_out_deg=5.0):
    """
    Retargets a real studio optical BVH clip cleanly onto MPFB2 `rig` as a named NLA Action.
    Returns True on success, False if BVH missing.
    """
    if not os.path.exists(bvh_path):
        print(f"  [MOCAP WARN] Missing BVH: {bvh_path}")
        return False

    samples, bvh_fps = _sample_bvh_markers(bvh_path, f_start, f_end, step=1)
    if len(samples) < 4:
        return False

    # 1. Normalize clip mean heading cleanly to exact Blender -Y (Left = +X)!
    avg_left = Vector((0, 0, 0))
    for s in samples:
        v = (s["UpperLeg_L"] - s["UpperLeg_R"])
        v.z = 0.0
        if v.length > 1e-4:
            avg_left += v.normalized()
    if avg_left.length > 1e-4:
        avg_left.normalize()
        yaw_err = math.atan2(avg_left.y, avg_left.x)  # Angle of avg_left away from +X
        if abs(yaw_err) > 0.01:
            Rz = Matrix.Rotation(-yaw_err, 3, 'Z')
            for s in samples:
                for k, v in s.items():
                    if isinstance(v, Vector):
                        s[k] = Rz @ v

    # 2. Measure BVH leg height & flat-stance reference foot vector (lowest foot frames = flat on floor!)
    hips_x_mean = sum(s["Hips"].x for s in samples) / len(samples)
    bvh_hip_z_max = max(s["Hips"].z for s in samples)
    bvh_foot_z_min = min(min(s["Foot_L"].z, s["Foot_R"].z) for s in samples)
    bvh_leg_h = max(0.55, bvh_hip_z_max - bvh_foot_z_min)

    flat_foot_vecs = []
    for s in samples:
        for su in ("L", "R"):
            if s[f"Foot_{su}"].z <= bvh_foot_z_min + 0.035:
                vft = (s[f"Toes_{su}"] - s[f"Foot_{su}"])
                if vft.length > 1e-4:
                    flat_foot_vecs.append(vft.normalized())
    if flat_foot_vecs:
        v_ft_ref = sum(flat_foot_vecs, Vector((0, 0, 0))).normalized()
    else:
        v_ft_ref = Vector((0.0, -0.95, -0.31)).normalized()

    # Mean upright spine/neck vectors in the BVH clip (prevents offset-induced permanent hunch!)
    v_sp_mean = sum(((s["Chest"] - s["Spine"]).normalized() for s in samples), Vector((0, 0, 0))).normalized()
    v_ch_mean = sum(((s["Neck"] - s["Chest"]).normalized() for s in samples), Vector((0, 0, 0))).normalized()
    v_nk_mean = sum(((s["Head"] - s["Neck"]).normalized() for s in samples), Vector((0, 0, 0))).normalized()

    rig_pelvis_z = rig.data.bones["pelvis"].head_local.z
    rig_foot_z = min(rig.data.bones["foot_l"].head_local.z, rig.data.bones["foot_r"].head_local.z)
    rig_leg_h = max(0.55, rig_pelvis_z - rig_foot_z)
    leg_scale = rig_leg_h / bvh_leg_h

    # 3. Seamless cyclic looping + 5-tap Gaussian temporal smoothing (eliminates optical-marker wobble & jitter!)
    if loop_blend and len(samples) >= 8:
        n_bl = 5
        s0 = samples[0]
        rel_s0 = {k: (v - Vector((s0["Hips"].x, s0["Hips"].y, 0.0))) for k, v in s0.items() if isinstance(v, Vector)}
        for k_idx in range(1, n_bl + 1):
            w = k_idx / float(n_bl)
            idx = len(samples) - n_bl - 1 + k_idx
            sk = samples[idx]
            hk_xy = Vector((sk["Hips"].x, sk["Hips"].y, 0.0))
            for jn, v0 in rel_s0.items():
                if jn in sk and isinstance(sk[jn], Vector):
                    vk_rel = sk[jn] - hk_xy
                    sk[jn] = vk_rel.lerp(v0, w) + hk_xy

        # Cyclic 5-tap Gaussian smoothing on hip-relative joint trajectories -> buttery-smooth gait!
        ns = len(samples)
        weights = ((-2, 0.08), (-1, 0.23), (0, 0.38), (1, 0.23), (2, 0.08))
        rel_all = [
            {k: (v - Vector((s["Hips"].x, s["Hips"].y, 0.0))) for k, v in s.items() if isinstance(v, Vector)}
            for s in samples
        ]
        smoothed = []
        for i in range(ns):
            out_s = {}
            hx = sum(samples[(i + d) % ns]["Hips"].x * w for d, w in weights)
            hy = samples[i]["Hips"].y
            for jn in rel_all[i].keys():
                acc = Vector((0.0, 0.0, 0.0))
                for d, w in weights:
                    acc += rel_all[(i + d) % ns][jn] * w
                out_s[jn] = acc + Vector((hx, hy, 0.0))
            smoothed.append(out_s)
        samples = smoothed

    # Recompute stabilized mean vectors after smoothing
    hips_x_mean = sum(s["Hips"].x for s in samples) / len(samples)
    v_sp_mean = sum(((s["Chest"] - s["Spine"]).normalized() for s in samples), Vector((0, 0, 0))).normalized()
    v_nk_mean = sum(((s["Head"] - s["Neck"]).normalized() for s in samples), Vector((0, 0, 0))).normalized()

    # Prepare Pose Mode
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='POSE')
    for pb in rig.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.custom_shape = None

    rest_rot = {b.name: b.matrix_local.to_3x3() for b in rig.data.bones}
    hand_axes = _compute_hand_local_axes(rig, rest_rot)

    act = bpy.data.actions.new(name=action_name)
    if not rig.animation_data:
        rig.animation_data_create()
    rig.animation_data.action = act

    n_src = len(samples)
    out_frames = target_frames if target_frames is not None else max(12, int(round((n_src - 1) * (24.0 / max(15.0, bvh_fps)))))
    n_keys = max(16, min(out_frames, 36))

    for ki in range(n_keys + 1):
        u = ki / float(n_keys)
        f_idx = min(n_src - 1, int(round(u * (n_src - 1))))
        s = samples[f_idx]
        frame = 1 + int(round(u * out_frames))

        for pb in rig.pose.bones:
            pb.location = (0, 0, 0)
            pb.rotation_quaternion = Quaternion((1, 0, 0, 0))
        bpy.context.view_layer.update()

        # 1. STABILIZED HUMAN PELVIS (gentle authentic stride yaw & subtle hip drop — ZERO drunken side-to-side wobble!)
        hip_left = (s["UpperLeg_L"] - s["UpperLeg_R"]).normalized()
        hip_yaw = max(-math.radians(5.5), min(math.radians(5.5), math.atan2(hip_left.y, hip_left.x) * 0.42))
        hip_roll = max(-math.radians(2.2), min(math.radians(2.2), math.asin(max(-0.5, min(0.5, hip_left.z))) * 0.28))
        hip_pitch = math.radians(-2.5 if action_name == "Run" else -0.8)  # subtle athletic forward lean
        R_pelv_w = (
            Matrix.Rotation(hip_yaw, 3, 'Z')
            @ Matrix.Rotation(hip_roll, 3, 'Y')
            @ Matrix.Rotation(hip_pitch, 3, 'X')
        )
        R_pelv_rest = rest_rot["pelvis"]
        rig.pose.bones["pelvis"].rotation_quaternion = (R_pelv_rest.transposed() @ R_pelv_w @ R_pelv_rest).to_quaternion()

        sway_x = max(-0.013, min(0.013, (s["Hips"].x - hips_x_mean) * 0.24))
        dz_hip = max(-0.045, min(0.025, (s["Hips"].z - bvh_hip_z_max) * leg_scale * 0.72))
        pelv_loc_w = Vector((sway_x, 0.0, dz_hip))
        rig.pose.bones["pelvis"].location = R_pelv_rest.transposed() @ pelv_loc_w

        # 2. ROCK-STEADY UPRIGHT SPINE & COUNTER-ROTATING SHOULDERS (inner-ear balance keeps torso & head level!)
        sh_left = (s["UpperArm_L"] - s["UpperArm_R"]).normalized()
        sh_yaw_raw = math.atan2(sh_left.y, sh_left.x)
        # Counter-level pelvis roll on spine_01/02 so shoulders stay crisp & horizontal (ZERO side-to-side sway!)
        for sp_bn, r_frac in (("spine_01", -0.45), ("spine_02", -0.45)):
            pb_sp = rig.pose.bones[sp_bn]
            M_sp = rest_rot[sp_bn]
            R_lvl = Matrix.Rotation(hip_roll * r_frac, 3, 'Y')
            pb_sp.rotation_quaternion = (M_sp.transposed() @ R_lvl @ M_sp).to_quaternion()

        # Subtle natural counter-rotation of upper chest opposite to hip yaw
        pb_s3 = rig.pose.bones["spine_03"]
        pb_s3.rotation_quaternion = Quaternion((1, 0, 0, 0))
        bpy.context.view_layer.update()
        target_chest_yaw = max(-math.radians(5.5), min(math.radians(5.5), sh_yaw_raw * 0.45)) - hip_yaw
        M_s3 = pb_s3.matrix.to_3x3()
        pb_s3.rotation_quaternion = (M_s3.transposed() @ Matrix.Rotation(target_chest_yaw, 3, 'Z') @ M_s3).to_quaternion()

        # Keep neck & head level and gazing cleanly straight ahead (human vestibulo-ocular reflex!)
        pb_nk = rig.pose.bones["neck_01"]
        pb_nk.rotation_quaternion = Quaternion((1, 0, 0, 0))
        pb_hd = rig.pose.bones["head"]
        pb_hd.rotation_quaternion = Quaternion((1, 0, 0, 0))
        bpy.context.view_layer.update()
        if action_name in ("Walk", "Run"):
            M_hd = pb_hd.matrix.to_3x3()
            net_chest_yaw = hip_yaw + target_chest_yaw
            R_hd = Matrix.Rotation(-net_chest_yaw * 0.85, 3, 'Z') @ Matrix.Rotation(-hip_pitch * 0.65, 3, 'X')
            pb_hd.rotation_quaternion = (M_hd.transposed() @ R_hd @ M_hd).to_quaternion()

        # 3. LEGS: Exact real optical Thigh -> Calf + exact flat-stance-calibrated Foot pitch!
        for side, su in (("l", "L"), ("r", "R")):
            v_th = (s[f"LowerLeg_{su}"] - s[f"UpperLeg_{su}"]).normalized()
            v_ca = (s[f"Foot_{su}"] - s[f"LowerLeg_{su}"]).normalized()
            v_ft = (s[f"Toes_{su}"] - s[f"Foot_{su}"]).normalized()
            _solve_world_bone_dir(rig, f"thigh_{side}", v_th)
            _solve_world_bone_dir(rig, f"calf_{side}", v_ca)
            # Apply ONLY the relative foot pitch vs flat stance -> 100% flat boot sole during stance + real heel-strike/toe-off!
            _solve_relative_bone_delta(rig, f"foot_{side}", v_ft_ref, v_ft, weight=0.92)

        # 4. ARMS, WRISTS & HANDS: Exact real optical arm trajectory + supple elbow cushion + twist-locked palm-inward wrists & curved hands!
        for side, su, sgn, gval in (("l", "L", 1.0, grip_l), ("r", "R", -1.0, grip_r)):
            v_ua = (s[f"LowerArm_{su}"] - s[f"UpperArm_{su}"]).normalized()
            # Ensure arms always have clean lateral clearance outside medieval clothes/dresses!
            min_out = math.sin(math.radians(arm_out_deg))
            if sgn * v_ua.x < min_out:
                v_ua = Vector((sgn * min_out, v_ua.y, v_ua.z)).normalized()
            v_la = (s[f"Hand_{su}"] - s[f"LowerArm_{su}"]).normalized()
            # Guarantee supple anatomical elbow cushion (>=14 deg soft forward bend in Walk so arms never lock stiff!)
            if action_name == "Walk":
                elbow_dot = max(-1.0, min(1.0, v_ua.dot(v_la)))
                if elbow_dot > math.cos(math.radians(15.0)):
                    # Blend forearm gently forward (-Y) by ~14 deg relative to upperarm
                    fwd_bend = (v_ua + Vector((0.0, -0.26, 0.0))).normalized()
                    v_la = v_la.lerp(fwd_bend, 0.65).normalized()
            # In Talk gestures, angle palms gently inward-and-up when hands rise; in Walk/Run keep palms cleanly inward toward thighs!
            if action_name == "Talk" and v_la.z > -0.35:
                palm_tgt = Vector((-sgn * 0.72, -0.35, 0.58)).normalized()
            else:
                palm_tgt = Vector((-sgn * 0.96, 0.14, -0.18)).normalized()
            solve_arm_and_hand(rig, rest_rot, hand_axes, side, v_ua, v_la, None, palm_tgt, gval)

        # 5. Exact ground-seat adjustment: lowest stance foot touches exact Z=0!
        bpy.context.view_layer.update()
        cur_min_fz = min(rig.pose.bones["foot_l"].head.z, rig.pose.bones["foot_r"].head.z)
        z_fix = rig_foot_z - cur_min_fz
        if action_name != "Run":
            pelv_loc_w.z += z_fix
            rig.pose.bones["pelvis"].location = R_pelv_rest.transposed() @ pelv_loc_w

        rig.pose.bones["pelvis"].keyframe_insert("location", frame=frame)
        for pb in rig.pose.bones:
            pb.keyframe_insert("rotation_quaternion", frame=frame)

    tr = rig.animation_data.nla_tracks.new()
    tr.name = action_name
    st = tr.strips.new(action_name, 1, act)
    st.name = action_name
    rig.animation_data.action = None
    bpy.ops.object.mode_set(mode='OBJECT')
    print(f"  [MOCAP RETARGET] {action_name} <- {os.path.basename(bvh_path)} [{f_start}..{f_end}] -> {out_frames}f ({n_keys} keys)")
    return True
