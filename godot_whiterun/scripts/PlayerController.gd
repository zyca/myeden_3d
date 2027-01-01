class_name PlayerController
extends CharacterBody3D

## Playable Skyrim-Style Traveler ("The Traveler") spawning at the Ancient Standing Stones.
## Uses native Godot 4 CharacterBody3D physics (solid wall sliding, flush floor snapping, Space jump)
## AND native SpringArm3D anti-wall/ceiling camera collision + [V] First-Person POV!

var id: String = "player"
var display_name: String = "The Traveler"
var role: String = "Visiting Adventurer"
var gold: int = 25
var keys: Array = []
var inventory: Array = ["Hearth Bread", "Iron Dagger", "Mountain Herbs"]
var current_district: String = "Western Ridge"
var last_speech: String = ""
var speech_timer: float = 0.0

var active: bool = false
var first_person: bool = false
var cam_yaw: float = 0.0
var cam_pitch: float = -0.22
var cam_dist: float = 4.4

var model_root: Node3D = null
var anim_player: AnimationPlayer = null
var facial_life: FacialLife = null
var current_anim: String = ""
var action_anim_timer: float = 0.0

# Native SpringArm3D 3rd-person camera & 1st-person POV camera
var cam_pivot: Node3D = null
var spring_arm: SpringArm3D = null
var third_person_cam: Camera3D = null
var first_person_cam: Camera3D = null

var nav: NavGraph = null
var spawn_pos: Vector3 = Vector3(-48.0, 0.2, -9.5)
var talking_to_agent: CitizenAgent = null
var nearby_interactable: Dictionary = {}
var nearest_citizen: Dictionary = {}
var virtual_keys: Dictionary = {}

func _key(k: int) -> bool:
	return Input.is_key_pressed(k) or bool(virtual_keys.get(k, false))

func setup(nav_graph: NavGraph) -> void:
	nav = nav_graph
	name = "Player_Traveler"
	spawn_pos = nav.nodes.get("standing_stones", Vector3(-48.0, 0.2, -9.5)) + Vector3(0.0, 0.12, 0.0)
	global_position = spawn_pos
	rotation.y = atan2(48.0, 12.0)
	cam_yaw = rotation.y

	collision_layer = 4
	collision_mask = 1 | 2
	floor_snap_length = 0.35
	floor_max_angle = deg_to_rad(50.0)

	var col := CollisionShape3D.new()
	var cap := CapsuleShape3D.new()
	cap.radius = 0.29
	cap.height = 1.74
	col.shape = cap
	col.position = Vector3(0.0, 0.87, 0.0)
	add_child(col)

	model_root = WhiterunWorld.load_glb("res://assets/models/townsfolk/player.glb")
	if model_root != null:
		add_child(model_root)
		_polish_materials(model_root)
		anim_player = _find_anim_player(model_root)
		if anim_player != null:
			for nm in anim_player.get_animation_list():
				var a := anim_player.get_animation(nm)
				if a != null:
					a.loop_mode = Animation.LOOP_LINEAR
		facial_life = FacialLife.new()
		facial_life.bind_model(model_root, 7.3)

	# Native Godot SpringArm3D prevents walls, ceilings & furniture from EVER blocking camera view!
	cam_pivot = Node3D.new()
	cam_pivot.position = Vector3(0.0, 1.54, 0.0)
	add_child(cam_pivot)

	spring_arm = SpringArm3D.new()
	spring_arm.collision_mask = 1 | 2
	spring_arm.spring_length = cam_dist
	spring_arm.margin = 0.24
	cam_pivot.add_child(spring_arm)

	third_person_cam = Camera3D.new()
	third_person_cam.fov = 56.0
	third_person_cam.near = 0.1
	third_person_cam.far = 520.0
	spring_arm.add_child(third_person_cam)

	first_person_cam = Camera3D.new()
	first_person_cam.position = Vector3(0.0, 1.55, 0.16)
	first_person_cam.rotation.y = PI
	first_person_cam.fov = 68.0
	first_person_cam.near = 0.12
	first_person_cam.far = 520.0
	add_child(first_person_cam)

	play_animation("Idle", 0.0)

func _polish_materials(n: Node) -> void:
	var hair_re := RegEx.new()
	hair_re.compile("(?i)(hair|eyebrow|eyelash|braid|short0|long0|junglebook|messy)")
	var brow_re := RegEx.new()
	brow_re.compile("(?i)(eyebrow|eyelash)")
	_polish_rec(n, hair_re, brow_re)

func _polish_rec(n: Node, hair_re: RegEx, brow_re: RegEx) -> void:
	if n is MeshInstance3D:
		var mi := n as MeshInstance3D
		var is_h := hair_re.search(mi.name) != null
		var is_b := brow_re.search(mi.name) != null
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF if is_h else GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		if mi.mesh != null:
			for s in range(mi.mesh.get_surface_count()):
				var mat := mi.get_active_material(s)
				if mat is BaseMaterial3D:
					var bm := mat.duplicate() as BaseMaterial3D
					if is_h:
						bm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
						bm.alpha_scissor_threshold = 0.16 if is_b else 0.26
						bm.cull_mode = BaseMaterial3D.CULL_DISABLED
						bm.roughness = maxf(bm.roughness, 0.84)
					else:
						bm.transparency = BaseMaterial3D.TRANSPARENCY_DISABLED
						bm.cull_mode = BaseMaterial3D.CULL_BACK
						if mi.name.to_lower().begins_with("base"):
							bm.roughness = clampf(bm.roughness, 0.58, 0.72)
							bm.subsurf_scatter_enabled = true
							bm.subsurf_scatter_strength = 0.16
						elif "tunic" in mi.name.to_lower() or "pants" in mi.name.to_lower() or "cloak" in mi.name.to_lower() or "robe" in mi.name.to_lower() or "dress" in mi.name.to_lower():
							bm.roughness = maxf(bm.roughness, 0.86)
					mi.set_surface_override_material(s, bm)
	for ch in n.get_children():
		_polish_rec(ch, hair_re, brow_re)

func _find_anim_player(n: Node) -> AnimationPlayer:
	if n is AnimationPlayer:
		return n as AnimationPlayer
	for ch in n.get_children():
		var found := _find_anim_player(ch)
		if found != null:
			return found
	return null

func play_animation(anim_name: String, blend: float = 0.20) -> void:
	if anim_player == null:
		return
	var target := anim_name if anim_player.has_animation(anim_name) else "Idle"
	if not anim_player.has_animation(target) or current_anim == target:
		return
	anim_player.speed_scale = 1.0
	anim_player.play(target, blend)
	current_anim = target

func play_temp_action(anim_name: String, dur: float = 1.3) -> void:
	action_anim_timer = dur
	play_animation(anim_name, 0.15)

func speak(text: String, target_agent: CitizenAgent = null) -> void:
	last_speech = text
	speech_timer = 8.5
	if target_agent != null:
		var d := target_agent.global_position - global_position
		if Vector2(d.x, d.z).length() > 0.1:
			rotation.y = atan2(d.x, d.z)
	play_temp_action("Talk", 2.4)

func adjust_camera(dx: float, dy: float) -> void:
	cam_yaw -= dx * 0.0055
	cam_pitch = clampf(cam_pitch - dy * 0.0045, -0.78, 0.38)

func zoom_camera(delta: float) -> void:
	cam_dist = clampf(cam_dist + delta * 0.35, 2.0, 9.5)
	if spring_arm != null:
		spring_arm.spring_length = cam_dist

func get_active_camera() -> Camera3D:
	return first_person_cam if first_person else third_person_cam

func hydrate_from_server(p: Dictionary) -> void:
	if p.is_empty():
		return
	if p.has("gold"): gold = int(p["gold"])
	if p.get("keys") is Array: keys = (p["keys"] as Array).duplicate()
	if p.get("inventory") is Array: inventory = (p["inventory"] as Array).duplicate()
	var parr = p.get("position", null)
	if parr is Array and parr.size() >= 3:
		global_position = Vector3(float(parr[0]), float(parr[1]) + 0.08, float(parr[2]))
	if p.has("yaw"):
		rotation.y = float(p["yaw"])
		cam_yaw = rotation.y
	if p.has("currentDistrict"):
		current_district = str(p["currentDistrict"])

func export_snapshot() -> Dictionary:
	return {
		"position": [snappedf(global_position.x, 0.001), snappedf(global_position.y, 0.001), snappedf(global_position.z, 0.001)],
		"yaw": snappedf(rotation.y, 0.001),
		"currentDistrict": current_district,
		"gold": gold,
		"inventory": inventory.duplicate(),
	}

func tick_player(dt: float, agents: Array, world: WhiterunWorld, obj_mgr: WorldObjectManager, ui_typing: bool) -> void:
	if facial_life != null:
		facial_life.restore_before_animation()
	if speech_timer > 0.0:
		speech_timer = maxf(0.0, speech_timer - dt)

	# Living Facial Life on The Traveler
	if facial_life != null:
		var has_look := false
		var look_pt := Vector3.ZERO
		if talking_to_agent != null:
			has_look = true
			look_pt = talking_to_agent.global_position
		elif not nearest_citizen.is_empty() and float(nearest_citizen.get("dist", 99.0)) < 5.0:
			has_look = true
			look_pt = (nearest_citizen["agent"] as CitizenAgent).global_position
		facial_life.update(dt, {
			"root_pos": global_position,
			"root_yaw": rotation.y,
			"is_sleeping": false,
			"is_speaking": (last_speech != "" and speech_timer > 0.0),
			"current_anim": current_anim,
			"emotional_state": { "valence": 22.0, "warmth": 68.0, "calmness": 66.0 },
			"has_look_target": has_look,
			"look_target": look_pt,
		})

	# Update camera pivot orientation cleanly (independent of body rotation!)
	if cam_pivot != null:
		cam_pivot.global_rotation = Vector3(cam_pitch, cam_yaw + PI, 0.0)
	if first_person_cam != null:
		first_person_cam.global_rotation = Vector3(cam_pitch, cam_yaw + PI, 0.0)
	if model_root != null:
		model_root.visible = not (active and first_person)

	# Gravity
	if not is_on_floor():
		velocity.y -= 17.5 * dt
	else:
		velocity.y = -0.2

	if not active or ui_typing:
		velocity.x = 0.0
		velocity.z = 0.0
		move_and_slide()
		if action_anim_timer > 0.0:
			action_anim_timer -= dt
			if action_anim_timer <= 0.0:
				play_animation("Idle", 0.25)
		nearby_interactable = {}
		return

	# Keyboard turn fallback (Q / R)
	if _key(KEY_Q): cam_yaw += 1.9 * dt
	if _key(KEY_R): cam_yaw -= 1.9 * dt

	# Jump with Space!
	if _key(KEY_SPACE) and is_on_floor():
		velocity.y = 6.2
		play_animation("Jump", 0.08)

	if not is_on_floor() and current_anim != "Jump":
		play_animation("Jump", 0.12)

	var fwd_in := 0.0
	var right_in := 0.0
	if _key(KEY_W) or _key(KEY_UP): fwd_in += 1.0
	if _key(KEY_S) or _key(KEY_DOWN): fwd_in -= 1.0
	if _key(KEY_D) or _key(KEY_RIGHT): right_in += 1.0
	if _key(KEY_A) or _key(KEY_LEFT): right_in -= 1.0

	if fwd_in != 0.0 or right_in != 0.0:
		action_anim_timer = 0.0
		var sprinting := _key(KEY_SHIFT)
		var spd := 4.2 if sprinting else 1.55
		var fwd_x := sin(cam_yaw)
		var fwd_z := cos(cam_yaw)
		var rgt_x := -fwd_z
		var rgt_z := fwd_x
		var mv := Vector2(fwd_x * fwd_in + rgt_x * right_in, fwd_z * fwd_in + rgt_z * right_in).normalized()

		var prev_pos := global_position
		var was_on_floor := is_on_floor()
		velocity.x = mv.x * spd
		velocity.z = mv.y * spd
		move_and_slide()

		# True CharacterBody3D Stair-Step-Up (handles single porch steps, curbs & thresholds up to 0.46m!)
		if was_on_floor and velocity.y <= 0.1:
			var moved_xz := Vector2(global_position.x - prev_pos.x, global_position.z - prev_pos.z).length()
			var expected_xz := spd * dt
			if moved_xz < expected_xz * 0.45:
				_try_step_up(prev_pos, Vector3(mv.x, 0.0, mv.y), maxf(0.18, expected_xz + 0.08))

		rotation.y = lerp_angle(rotation.y, atan2(mv.x, mv.y), minf(1.0, dt * 11.0))
		if is_on_floor():
			var actual_spd := (Vector2(global_position.x, global_position.z) - Vector2(prev_pos.x, prev_pos.z)).length() / maxf(dt, 0.001)
			var anm := ("Run" if sprinting else "Walk") if actual_spd > 0.12 else "Idle"
			play_animation(anm, 0.18)
			if anim_player != null and actual_spd > 0.12:
				anim_player.speed_scale = clampf(actual_spd / (2.67 if sprinting else 1.265), 0.65, 1.55)
	else:
		velocity.x = lerpf(velocity.x, 0.0, minf(1.0, dt * 12.0))
		velocity.z = lerpf(velocity.z, 0.0, minf(1.0, dt * 12.0))
		move_and_slide()
		if is_on_floor() and action_anim_timer <= 0.0:
			play_animation("Idle", 0.22)
		elif action_anim_timer > 0.0:
			action_anim_timer -= dt

	_scan_interactables(agents, world, obj_mgr)

func _try_step_up(origin_pos: Vector3, horiz_dir: Vector3, step_fwd: float) -> void:
	const MAX_STEP_H := 0.46
	var saved := global_position
	global_position = origin_pos
	# 1. Check headroom above origin
	if test_move(global_transform, Vector3(0.0, MAX_STEP_H, 0.0)):
		global_position = saved
		return
	global_position.y += MAX_STEP_H
	# 2. Try moving forward at raised height
	if test_move(global_transform, horiz_dir * step_fwd):
		global_position = saved
		return
	global_position += horiz_dir * step_fwd
	# 3. Sweep downward to land cleanly on the next step/floor!
	var hit := move_and_collide(Vector3(0.0, -(MAX_STEP_H + 0.14), 0.0))
	if hit != null and hit.get_normal().y >= 0.72:
		var dy := global_position.y - origin_pos.y
		if dy >= 0.02 and dy <= MAX_STEP_H + 0.02:
			return
	global_position = saved

func _scan_interactables(agents: Array, world: WhiterunWorld, obj_mgr: WorldObjectManager) -> void:
	var best: Dictionary = {}
	var best_score := INF
	nearest_citizen = {}
	var best_cd := INF

	for a in agents:
		var d := global_position.distance_to(a.global_position)
		if d < 5.5 and d < best_cd:
			best_cd = d
			nearest_citizen = { "agent": a, "dist": d }
		var max_r := 4.2 if a.is_sleeping() else 4.8
		if d < max_r:
			var sc := d * 0.66
			if sc < best_score:
				best_score = sc
				best = {
					"type": "citizen",
					"target": a,
					"label": ("Wake & Talk to %s (Sleeping)" if a.is_sleeping() else "Talk to %s (%s)") % ([a.display_name] if a.is_sleeping() else [a.display_name, a.role]),
				}

	if obj_mgr != null:
		for wo in obj_mgr.get_visible_objects():
			var d := global_position.distance_to(wo["world_pos"])
			if d < 2.7 and d * 0.64 < best_score:
				best_score = d * 0.64
				var info := obj_mgr.get_prompt_action(wo["data"])
				best = { "type": "world_object", "id": wo["id"], "target": wo["data"], "obj_action": info["action"], "label": info["label"] }

	for dc in world.door_controllers:
		var d := global_position.distance_to(dc["world_pos"])
		if d < 2.6 and d * 0.72 < best_score:
			best_score = d * 0.72
			var is_open: bool = absf(dc["current_angle"]) / maxf(0.05, absf(dc["open_angle"])) > 0.5
			best = { "type": "door", "target": dc, "label": ("%s %s" % ["Close" if is_open else "Open", dc["label"]]) }

	for br in world.braziers:
		var d := global_position.distance_to(br["pos"])
		if d < 2.7 and d * 0.92 < best_score:
			best_score = d * 0.92
			best = { "type": "brazier", "target": br, "label": "%s %s" % ["Extinguish" if br["lit"] else "Light", str(br["id"]).replace("_", " ")] }

	nearby_interactable = best
