class_name FacialLife
extends RefCounted

## Native Godot 4 Living Facial Expressions, Organic Eye Blinking, Lip-Sync & Head/Neck Gaze Tracking.
## Drives real GLTF blend shapes authored in build_mpfb_townsfolk.py:
##   - Blink (eyelids + synchronized eyelashes!)
##   - MouthOpen (syllabic talking lip-sync)
##   - Smile, BrowUp, BrowFurrow (forehead + synchronized eyebrows)
## Plus non-compounding additive neck_01 + head eye-contact gaze tracking.

var morph_meshes: Array[Dictionary] = []  # { mesh: MeshInstance3D, map: Dictionary(name->idx) }
var skeleton: Skeleton3D = null
var head_idx: int = -1
var neck_idx: int = -1

var time_acc: float = 0.0
var blink_timer: float = 1.2
var blink_phase: float = -1.0
var blink_double: bool = false
var blink_val: float = 0.0

var mouth_val: float = 0.0
var smile_val: float = 0.08
var brow_up_val: float = 0.0
var brow_furrow_val: float = 0.0

var gaze_yaw: float = 0.0
var gaze_pitch: float = 0.0
var idle_glance_timer: float = 2.0
var idle_glance_yaw: float = 0.0
var idle_glance_pitch: float = 0.0

var _applied_neck_delta: Quaternion = Quaternion.IDENTITY
var _applied_head_delta: Quaternion = Quaternion.IDENTITY
var _has_applied_gaze: bool = false

func bind_model(root: Node, seed_offset: float = 0.0) -> void:
	time_acc = seed_offset
	blink_timer = 0.7 + fmod(abs(seed_offset * 1.37), 2.2)
	morph_meshes.clear()
	skeleton = null
	head_idx = -1
	neck_idx = -1
	_scan_recursive(root)

func _scan_recursive(n: Node) -> void:
	if n is MeshInstance3D:
		var mi := n as MeshInstance3D
		var cnt := mi.get_blend_shape_count()
		if cnt > 0 and mi.mesh != null:
			var bmap: Dictionary = {}
			for i in range(cnt):
				bmap[mi.mesh.get_blend_shape_name(i)] = i
			morph_meshes.append({ "mesh": mi, "map": bmap })
	elif n is Skeleton3D and skeleton == null:
		skeleton = n as Skeleton3D
		for i in range(skeleton.get_bone_count()):
			var bn := skeleton.get_bone_name(i).to_lower()
			if bn == "head":
				head_idx = i
			elif bn == "neck_01" or bn == "neck":
				neck_idx = i
	for ch in n.get_children():
		_scan_recursive(ch)

func _set_morph(shape_name: String, val: float) -> void:
	var v := clampf(val, 0.0, 1.0)
	for entry in morph_meshes:
		var idx: int = entry["map"].get(shape_name, -1)
		if idx >= 0:
			(entry["mesh"] as MeshInstance3D).set_blend_shape_value(idx, v)

func restore_before_animation() -> void:
	if not _has_applied_gaze or skeleton == null:
		return
	if neck_idx >= 0:
		var cur := skeleton.get_bone_pose_rotation(neck_idx)
		skeleton.set_bone_pose_rotation(neck_idx, cur * _applied_neck_delta.inverse())
	if head_idx >= 0:
		var cur_h := skeleton.get_bone_pose_rotation(head_idx)
		skeleton.set_bone_pose_rotation(head_idx, cur_h * _applied_head_delta.inverse())
	_has_applied_gaze = false

func update(dt: float, ctx: Dictionary) -> void:
	var cdt := minf(dt, 0.08)
	time_acc += cdt

	var is_sleeping: bool = ctx.get("is_sleeping", false)
	var is_speaking: bool = ctx.get("is_speaking", false)
	var current_anim: String = ctx.get("current_anim", "Idle")
	var emo: Dictionary = ctx.get("emotional_state", {})
	var root_pos: Vector3 = ctx.get("root_pos", Vector3.ZERO)
	var root_yaw: float = ctx.get("root_yaw", 0.0)
	var has_look: bool = ctx.get("has_look_target", false)
	var look_target: Vector3 = ctx.get("look_target", Vector3.ZERO)

	# 1. Organic Eye Blinking (or peaceful closed eyelids during sleep!)
	if is_sleeping:
		blink_phase = -1.0
		blink_val = lerpf(blink_val, 1.0, minf(1.0, cdt * 6.5))
	else:
		if blink_phase >= 0.0:
			blink_phase += cdt
			var t_close := 0.065
			var t_hold := 0.036
			var t_open := 0.115
			var total := t_close + t_hold + t_open
			if blink_phase < t_close:
				blink_val = blink_phase / t_close
			elif blink_phase < t_close + t_hold:
				blink_val = 1.0
			elif blink_phase < total:
				var p := (blink_phase - t_close - t_hold) / t_open
				blink_val = 1.0 - (p * p * (3.0 - 2.0 * p))
			else:
				blink_phase = -1.0
				blink_val = 0.0
				if blink_double:
					blink_double = false
					blink_timer = 0.16 + randf() * 0.10
				else:
					blink_timer = 1.8 + randf() * 2.2
					blink_double = randf() < 0.20
		else:
			blink_timer -= cdt
			if blink_timer <= 0.0:
				blink_phase = 0.0
			blink_val = lerpf(blink_val, 0.0, minf(1.0, cdt * 18.0))
	_set_morph("Blink", blink_val)

	# 2. Live Syllabic Talking Lip-Sync
	var target_mouth := 0.0
	if not is_sleeping and (is_speaking or current_anim == "Talk"):
		var phrase_gate := 1.0 if sin(time_acc * 2.1) > -0.58 else 0.12
		var syl := absf(sin(time_acc * 11.2) * 0.65 + sin(time_acc * 17.7 + 1.3) * 0.35)
		var amp := 0.68 if is_speaking else 0.38
		target_mouth = clampf(syl * phrase_gate * amp, 0.02, 0.72)
	elif not is_sleeping:
		target_mouth = 0.022 + 0.016 * sin(time_acc * 1.5)
	mouth_val = lerpf(mouth_val, target_mouth, minf(1.0, cdt * 16.0))
	_set_morph("MouthOpen", mouth_val)

	# 3. Emotional Micro-Expressions (Smile, BrowUp, BrowFurrow)
	var val: float = float(emo.get("valence", 15.0))
	var warm: float = float(emo.get("warmth", 60.0))
	var calm: float = float(emo.get("calmness", 60.0))

	var target_smile := 0.06
	var target_bup := 0.0
	var target_bfur := 0.0
	if is_sleeping:
		target_smile = 0.12 if val > 10.0 else 0.03
	else:
		if val > 0.0 or warm > 55.0:
			target_smile = clampf(0.08 + (val / 100.0) * 0.28 + ((warm - 50.0) / 100.0) * 0.18, 0.04, 0.52)
		if is_speaking or current_anim == "Talk":
			target_smile = maxf(target_smile, 0.22 + 0.10 * sin(time_acc * 1.7))
			target_bup = 0.14 + 0.14 * maxf(0.0, sin(time_acc * 2.6))
		elif current_anim == "Observe":
			target_bup = 0.24 + 0.08 * sin(time_acc * 1.2)
		elif current_anim == "Work":
			target_bfur = 0.28 + 0.10 * absf(sin(time_acc * 3.2))
			target_smile = 0.04
		if val < -18.0 or calm < 35.0:
			target_bfur = maxf(target_bfur, clampf((-val / 70.0) * 0.45, 0.12, 0.52))
			target_smile *= 0.25

	var el := minf(1.0, cdt * 4.2)
	smile_val = lerpf(smile_val, target_smile, el)
	brow_up_val = lerpf(brow_up_val, target_bup, el)
	brow_furrow_val = lerpf(brow_furrow_val, target_bfur, el)
	_set_morph("Smile", smile_val)
	_set_morph("BrowUp", brow_up_val)
	_set_morph("BrowFurrow", brow_furrow_val)

	# 4. Non-Compounding Living Head & Neck Gaze Tracking
	if skeleton == null or head_idx < 0 or is_sleeping:
		return

	var desired_yaw := 0.0
	var desired_pitch := 0.0
	if has_look:
		var dx := look_target.x - root_pos.x
		var dz := look_target.z - root_pos.z
		var hd := sqrt(dx * dx + dz * dz)
		if hd > 0.25 and hd < 12.0:
			var world_ang := atan2(dx, dz)
			var rel_yaw := wrapf(world_ang - root_yaw, -PI, PI)
			if absf(rel_yaw) < 1.35:
				desired_yaw = clampf(rel_yaw, -0.45, 0.45)
				var eye_y := root_pos.y + 1.54
				var target_y := look_target.y + 1.52
				desired_pitch = clampf(atan2(eye_y - target_y, maxf(0.8, hd)), -0.20, 0.20)
	else:
		idle_glance_timer -= cdt
		if idle_glance_timer <= 0.0:
			idle_glance_timer = 2.8 + randf() * 4.0
			var mag := 0.14 if current_anim == "Walk" else 0.26
			idle_glance_yaw = (randf() * 2.0 - 1.0) * mag
			idle_glance_pitch = (randf() * 2.0 - 1.0) * 0.07
		desired_yaw = idle_glance_yaw
		desired_pitch = idle_glance_pitch

	var gr := minf(1.0, cdt * 4.5)
	gaze_yaw = lerpf(gaze_yaw, desired_yaw, gr)
	gaze_pitch = lerpf(gaze_pitch, desired_pitch, gr)

	if absf(gaze_yaw) > 0.002 or absf(gaze_pitch) > 0.002:
		_applied_neck_delta = Quaternion(Vector3.UP, gaze_yaw * 0.36) * Quaternion(Vector3.RIGHT, gaze_pitch * 0.36)
		_applied_head_delta = Quaternion(Vector3.UP, gaze_yaw * 0.64) * Quaternion(Vector3.RIGHT, gaze_pitch * 0.64)
		if neck_idx >= 0:
			skeleton.set_bone_pose_rotation(neck_idx, skeleton.get_bone_pose_rotation(neck_idx) * _applied_neck_delta)
		skeleton.set_bone_pose_rotation(head_idx, skeleton.get_bone_pose_rotation(head_idx) * _applied_head_delta)
		_has_applied_gaze = true
