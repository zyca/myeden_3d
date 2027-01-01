class_name CitizenAgent
extends CharacterBody3D

## Native Godot 4 Living Whiterun Citizen (CharacterBody3D):
##  - Solid native floor-snapping & wall/furniture sliding via move_and_slide() (ZERO floating, ZERO wall clipping!)
##  - MPFB2 anatomical human with naturally half-curved hands & real GLTF morph targets (Blink, MouthOpen, Smile, BrowUp, BrowFurrow)
##  - Living FacialLife controller (organic eye blinking, closed eyes while sleeping, speech lip-sync, eye-contact gaze)
##  - 1:1 stride-locked biomechanical walking (ZERO foot skating)
##  - Native GPU SubViewport Eye-Cam (400x225) for live Mind Inspector display & Vertex AI vision!
##  - Full Layer 1 Subconscious Drives, Persistent Buddhist 心境, Doors, Overnight Turning Sleep, DMN & REM Dreams!

const WORK_OR_MEAL_TARGETS := [
	"blacksmith_forge", "sawmill_job", "whiterun_stables", "woods_camp", "wheat_field", "tundra_windmill",
	"fishing_pier", "city_gate_post", "keep_overlook", "outer_watchtower", "meadhall_yard", "jorrvaskr_hall",
	"tavern_bar", "tavern_firepit", "sacred_tree_plaza", "blossoming_temple", "standing_stones", "market_produce", "market_bakery",
	"jarl_throne", "keep_war_table", "keep_feast_hall",
]
const FOOD_TARGETS := ["market_bakery", "market_produce", "tavern_firepit", "tavern_bar", "river_campfire", "keep_feast_hall", "jorrvaskr_hall"]
const SCENIC_TARGETS := ["cliff_vista", "standing_stones", "fishing_pier", "woods_camp", "wheat_field", "keep_overlook", "outer_watchtower", "tundra_stream_bridge", "river_campfire", "sacred_tree_plaza", "blossoming_temple"]
const SERENE_TARGETS := ["sacred_tree_plaza", "blossoming_temple", "cliff_vista", "standing_stones"]

var id: String = ""
var display_name: String = ""
var role: String = ""
var badge_color: Color = Color.WHITE
var model_path: String = ""
var home_bed: String = ""
var home_chest: String = ""
var workplace: String = ""
var start_node: String = ""
var nav: NavGraph = null

var model_root: Node3D = null
var anim_player: AnimationPlayer = null
var facial_life: FacialLife = null
var current_anim: String = ""

# Native GPU Eye-Cam SubViewport
var eye_viewport: SubViewport = null
var eye_camera: Camera3D = null
var eye_anchor: Node3D = null

# Callbacks wired by Main.gd
var on_work_complete: Callable
var on_chest_arrive: Callable
var on_door_crossed: Callable
var on_fix_world_prop: Callable

# Embodied State & Persistence
var bed_transform: Dictionary = {}
var drives: Dictionary = { "hunger": 22.0, "sleepiness": 14.0, "social": 30.0, "duty": 58.0, "curiosity": 34.0, "boredom": 14.0 }
var gold: int = 16
var keys: Array = []
var housed: bool = true
var collapsed: bool = false
var debts: Dictionary = {}
var inventory: Array = []
var home_name: String = ""
var home_storage: Array = []
var work_shifts_today: int = 0
var life_story: String = ""
var personality: String = ""
var age: int = 35
var current_district: String = "Plains District"

var primary_goal: Dictionary = {}
var interrupt_goal: Dictionary = {}
var path_queue: Array[Vector3] = []
var active_step: Dictionary = {}
var step_phase: String = "idle"  # 'idle' | 'moving' | 'opening_door' | 'performing'
var perform_timer: float = 0.0
var has_face_pos: bool = false
var face_pos: Vector3 = Vector3.ZERO

var opening_door: Dictionary = {}
var door_open_timer: float = 0.0
var door_wait_elapsed: float = 0.0
var passing_door: Dictionary = {}
var passing_door_entering: bool = false

# Cognitive & Emotional State (心境)
var cognitive_state: String = "subconscious"
var emotion: String = "Equanimous"
var emotional_state: Dictionary = { "valence": 15.0, "calmness": 62.0, "warmth": 64.0, "craving": 34.0, "mood": "Equanimous", "moodCause": "Settled in the rhythm of Whiterun" }
var baseline_emo: Dictionary = { "valence": 15.0, "calmness": 62.0, "warmth": 64.0, "craving": 34.0 }
var working_memory: Dictionary = { "activeThread": "", "expectation": "", "unresolvedTension": "" }

var is_thinking: bool = false
var pending_trigger: Dictionary = {}
var pending_speech_in: Dictionary = {}
var active_conversation_id: String = ""
var conversation_partner_id: String = ""

var last_urgent_time: float = 0.0
var last_social_desire_time: float = 0.0
var idle_dmn_timer: float = 0.0
var has_dreamed_this_sleep: bool = false
var sleep_posture: String = "Sleep"
var sleep_turn_timer: float = 20.0
var sitting_on_bed: bool = false
var talking_to_player: bool = false
var player_talk_resume_timer: float = 0.0
var social_cooldown: Dictionary = {}
var env_notice_cooldown: Dictionary = {}

var last_speech: String = ""
var speech_timer: float = 0.0
var thoughts: Array = []
var long_term_memories: Array = []
var dreams: Array = []
var ruminations: Array = []
var impressions: Dictionary = {}

var current_speed: float = 0.0
var _stuck_timer: float = 0.0

func setup(cfg: Dictionary, nav_graph: NavGraph) -> void:
	id = cfg["id"]
	display_name = cfg["name"]
	role = cfg["role"]
	badge_color = Color.html(cfg["color"])
	model_path = cfg["modelPath"]
	home_bed = cfg["homeBed"]
	home_chest = cfg["homeChest"]
	workplace = cfg["workplace"]
	start_node = cfg["startNode"]
	nav = nav_graph
	name = "Citizen_" + id

	# Native Godot CharacterBody3D physics settings (flush floor snap + stair stepping + solid walls!)
	collision_layer = 4
	collision_mask = 1 | 2  # Collides with Layer 1 (walkable floors) & Layer 2 (solid walls/furniture/closed doors)
	floor_snap_length = 0.35
	floor_max_angle = deg_to_rad(50.0)
	wall_min_slide_angle = deg_to_rad(12.0)

	var col := CollisionShape3D.new()
	var cap := CapsuleShape3D.new()
	cap.radius = 0.27
	cap.height = 1.72
	col.shape = cap
	col.position = Vector3(0.0, 0.86, 0.0)
	add_child(col)

	# Load MPFB2 Human GLB
	model_root = WhiterunWorld.load_glb(model_path)
	if model_root != null:
		add_child(model_root)
		_polish_character_materials(model_root)
		anim_player = _find_anim_player(model_root)
		if anim_player != null:
			for nm in anim_player.get_animation_list():
				var a := anim_player.get_animation(nm)
				if a != null:
					a.loop_mode = Animation.LOOP_LINEAR
		facial_life = FacialLife.new()
		facial_life.bind_model(model_root, float(id.hash() % 53))

	# Head-mounted native GPU Eye-Cam SubViewport (400x225)
	eye_anchor = Node3D.new()
	eye_anchor.position = Vector3(0.0, 1.52, 0.16)
	add_child(eye_anchor)

	eye_viewport = SubViewport.new()
	eye_viewport.size = Vector2i(400, 225)
	eye_viewport.render_target_update_mode = SubViewport.UPDATE_DISABLED
	eye_viewport.msaa_3d = Viewport.MSAA_DISABLED
	add_child(eye_viewport)

	eye_camera = Camera3D.new()
	eye_camera.fov = 66.0
	eye_camera.near = 0.14
	eye_camera.far = 420.0
	eye_viewport.add_child(eye_camera)

	reset_state()

func _polish_character_materials(root: Node) -> void:
	var hair_re := RegEx.new()
	hair_re.compile("(?i)(hair|eyebrow|eyelash|braid|short0|bob0|long0|ponytail|blond|junglebook|messy|unkempt)")
	var brow_re := RegEx.new()
	brow_re.compile("(?i)(eyebrow|eyelash)")
	var eye_re := RegEx.new()
	eye_re.compile("(?i)(high-poly|low-poly|eye)")
	_polish_recursive(root, hair_re, brow_re, eye_re)

func _polish_recursive(n: Node, hair_re: RegEx, brow_re: RegEx, eye_re: RegEx) -> void:
	if n is MeshInstance3D:
		var mi := n as MeshInstance3D
		var is_hair := hair_re.search(mi.name) != null
		var is_brow := brow_re.search(mi.name) != null
		var is_eye := (eye_re.search(mi.name) != null) and not is_hair
		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF if is_hair else GeometryInstance3D.SHADOW_CASTING_SETTING_ON
		if mi.mesh != null:
			for s in range(mi.mesh.get_surface_count()):
				var mat := mi.get_active_material(s)
				if mat is BaseMaterial3D:
					var bm := (mat.duplicate() as BaseMaterial3D)
					if is_hair:
						bm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
						bm.alpha_scissor_threshold = 0.16 if is_brow else 0.26
						bm.cull_mode = BaseMaterial3D.CULL_DISABLED
						bm.roughness = maxf(bm.roughness, 0.82)
					else:
						bm.transparency = BaseMaterial3D.TRANSPARENCY_DISABLED
						bm.cull_mode = BaseMaterial3D.CULL_BACK
						if is_eye:
							bm.roughness = 0.12
							bm.metallic = 0.04
						elif mi.name.to_lower().begins_with("base"):
							bm.roughness = clampf(bm.roughness, 0.58, 0.72)
							bm.subsurf_scatter_enabled = true
							bm.subsurf_scatter_strength = 0.16
						elif "tunic" in mi.name.to_lower() or "pants" in mi.name.to_lower() or "cloak" in mi.name.to_lower() or "robe" in mi.name.to_lower() or "dress" in mi.name.to_lower() or "sweater" in mi.name.to_lower():
							bm.roughness = maxf(bm.roughness, 0.86)
					mi.set_surface_override_material(s, bm)
	for ch in n.get_children():
		_polish_recursive(ch, hair_re, brow_re, eye_re)

func _find_anim_player(n: Node) -> AnimationPlayer:
	if n is AnimationPlayer:
		return n as AnimationPlayer
	for ch in n.get_children():
		var found := _find_anim_player(ch)
		if found != null:
			return found
	return null

func reset_state() -> void:
	var sv: Vector3 = nav.nodes.get(start_node, Vector3(0, 3.05, 0))
	global_position = sv + Vector3(0, 0.08, 0)
	var wp_obj: Dictionary = nav.smart_objects.get(workplace, {})
	var fp = wp_obj.get("facePos", null)
	if fp is Array and fp.size() >= 3:
		rotation.y = atan2(float(fp[0]) - sv.x, float(fp[2]) - sv.z)
	current_district = str(wp_obj.get("district", "Plains District"))
	primary_goal = {
		"summary": "Begin morning shift at %s" % str(wp_obj.get("label", workplace)),
		"steps": [{ "action": "goto_and_use", "target": workplace, "duration_sec": 24 }],
		"status": "active",
	}
	interrupt_goal = {}
	active_step = {}
	step_phase = "idle"
	play_animation("Idle", 0.0)

func is_sleeping() -> bool:
	return current_anim == "Sleep" or current_anim == "SleepSideL" or current_anim == "SleepSideR"

func play_animation(anim_name: String, blend: float = 0.24) -> void:
	if anim_player == null:
		return
	var target := anim_name if anim_player.has_animation(anim_name) else "Idle"
	if not anim_player.has_animation(target) or current_anim == target:
		return
	var was_sleeping := is_sleeping()
	var will_sleep := (target == "Sleep" or target == "SleepSideL" or target == "SleepSideR")
	if was_sleeping and not will_sleep and not sitting_on_bed and bed_transform.has("bedside_pos"):
		global_position = bed_transform["bedside_pos"]
	anim_player.speed_scale = 1.0
	anim_player.play(target, blend)
	current_anim = target

func sync_eye_camera_transform() -> void:
	if eye_camera == null or eye_anchor == null:
		return
	var anchor_xf := eye_anchor.global_transform
	# Look down character's +Z forward (Godot Camera3D looks along local -Z -> rotate Y by PI!)
	eye_camera.global_transform = anchor_xf.rotated_local(Vector3.UP, PI)

func refresh_eye_viewport() -> void:
	if eye_viewport == null:
		return
	sync_eye_camera_transform()
	eye_viewport.render_target_update_mode = SubViewport.UPDATE_ONCE

func capture_eye_jpeg_base64() -> String:
	if eye_viewport == null:
		return ""
	var img := eye_viewport.get_texture().get_image()
	if img == null or img.is_empty():
		return ""
	var buf := img.save_jpg_to_buffer(0.72)
	return "data:image/jpeg;base64," + Marshalls.raw_to_base64(buf)

func _pick_talk_anim() -> String:
	var opts: Array[String] = ["Talk", "TalkCalm", "TalkEmphatic"]
	var avail: Array[String] = []
	for nm in opts:
		if anim_player != null and anim_player.has_animation(nm):
			avail.append(nm)
	if avail.is_empty():
		return "Talk"
	return avail[randi() % avail.size()]

func begin_player_conversation(player_pos: Vector3) -> void:
	talking_to_player = true
	player_talk_resume_timer = 0.0
	face_pos = player_pos
	has_face_pos = true
	conversation_partner_id = "player"
	if is_sleeping():
		sitting_on_bed = true
		if bed_transform.has("sit_pos"):
			global_position = bed_transform["sit_pos"]
			rotation.y = bed_transform["sit_yaw"]
		play_animation("Sit", 0.22)
	else:
		sitting_on_bed = false
		play_animation(_pick_talk_anim(), 0.25)

func end_player_conversation() -> void:
	talking_to_player = false
	player_talk_resume_timer = 0.9
	conversation_partner_id = ""
	has_face_pos = false
	if sitting_on_bed:
		sitting_on_bed = false
		if bed_transform.has("bedside_pos"):
			global_position = bed_transform["bedside_pos"]
		play_animation("Idle", 0.24)
	elif step_phase == "moving" and path_queue.size() > 0:
		play_animation("Walk", 0.24)
	else:
		play_animation("Idle", 0.24)

func get_active_goal() -> Dictionary:
	return interrupt_goal if not interrupt_goal.is_empty() else primary_goal

func hydrate_from_server(s: Dictionary, restore_spatial: bool = false) -> void:
	if s.is_empty():
		return
	if s.has("gold"): gold = int(s["gold"])
	if s.get("keys") is Array: keys = (s["keys"] as Array).duplicate()
	if s.has("housed"): housed = bool(s["housed"])
	if s.has("collapsed"): collapsed = bool(s["collapsed"])
	if s.get("debts") is Dictionary: debts = (s["debts"] as Dictionary).duplicate()
	if s.has("homeBed") and s["homeBed"] != null: home_bed = str(s["homeBed"])
	if s.get("inventory") is Array: inventory = (s["inventory"] as Array).duplicate()
	if s.has("homeName"): home_name = str(s["homeName"])
	if s.get("homeStorage") is Array: home_storage = (s["homeStorage"] as Array).duplicate()
	if s.has("workShiftsToday"): work_shifts_today = int(s["workShiftsToday"])
	if s.get("longTermMemories") is Array: long_term_memories = (s["longTermMemories"] as Array).duplicate()
	if s.get("dreams") is Array: dreams = (s["dreams"] as Array).duplicate()
	if s.get("ruminations") is Array: ruminations = (s["ruminations"] as Array).duplicate()
	if s.get("impressions") is Dictionary: impressions = (s["impressions"] as Dictionary).duplicate()
	if s.has("lifeStory"): life_story = str(s["lifeStory"])
	if s.has("personality"): personality = str(s["personality"])
	if s.has("age"): age = int(s["age"])
	if s.get("baselineEmo") is Dictionary:
		for k in (s["baselineEmo"] as Dictionary).keys():
			baseline_emo[k] = s["baselineEmo"][k]
	if s.get("workingMemory") is Dictionary:
		for k in (s["workingMemory"] as Dictionary).keys():
			working_memory[k] = s["workingMemory"][k]
	if s.get("emotionalState") is Dictionary:
		for k in (s["emotionalState"] as Dictionary).keys():
			emotional_state[k] = s["emotionalState"][k]
		if emotional_state.has("mood"):
			emotion = str(emotional_state["mood"])

	if restore_spatial:
		var parr = s.get("position", null)
		if parr is Array and parr.size() >= 3:
			global_position = Vector3(float(parr[0]), float(parr[1]) + 0.05, float(parr[2]))
		if s.has("yaw"):
			rotation.y = float(s["yaw"])
		if s.has("currentDistrict"):
			current_district = str(s["currentDistrict"])
		if s.get("drives") is Dictionary:
			for k in (s["drives"] as Dictionary).keys():
				drives[k] = float(s["drives"][k])
		if s.has("hasDreamedThisSleep"):
			has_dreamed_this_sleep = bool(s["hasDreamedThisSleep"])
		if s.get("thoughts") is Array and (s["thoughts"] as Array).size() > 0:
			thoughts = (s["thoughts"] as Array).duplicate()
		if s.get("primaryGoal") is Dictionary:
			primary_goal = (s["primaryGoal"] as Dictionary).duplicate(true)
		if s.get("interruptGoal") is Dictionary and not (s["interruptGoal"] as Dictionary).is_empty():
			interrupt_goal = (s["interruptGoal"] as Dictionary).duplicate(true)
		else:
			interrupt_goal = {}
		if s.get("activeStep") is Dictionary and (s["activeStep"] as Dictionary).has("target"):
			active_step = (s["activeStep"] as Dictionary).duplicate(true)
			step_phase = str(s.get("stepPhase", "performing"))
			perform_timer = float(s.get("performTimer", 12.0))
			var tgt: String = str(active_step.get("target", ""))
			if step_phase == "moving":
				var sm: Dictionary = nav.smart_objects.get(tgt, {})
				var gnode: String = str(sm.get("waypoint", ""))
				if gnode != "":
					path_queue = nav.find_path(nav.nearest_node_id(global_position), gnode)
			elif step_phase == "performing":
				var sm2: Dictionary = nav.smart_objects.get(tgt, {})
				var anim: String = str(sm2.get("anim", "Idle"))
				if anim == "Sleep":
					anim = _pick_sleep_posture()
				play_animation(anim, 0.0)

func export_snapshot() -> Dictionary:
	return {
		"position": [snappedf(global_position.x, 0.001), snappedf(global_position.y, 0.001), snappedf(global_position.z, 0.001)],
		"yaw": snappedf(rotation.y, 0.001),
		"currentDistrict": current_district,
		"drives": drives.duplicate(),
		"emotionalState": emotional_state.duplicate(),
		"workingMemory": working_memory.duplicate(),
		"thoughts": thoughts.slice(0, 12),
		"primaryGoal": primary_goal,
		"interruptGoal": interrupt_goal if not interrupt_goal.is_empty() else null,
		"activeStep": active_step if not active_step.is_empty() else null,
		"stepPhase": step_phase,
		"performTimer": perform_timer,
		"hasDreamedThisSleep": has_dreamed_this_sleep,
	}

func _pick_sleep_posture() -> String:
	var r := randf()
	var pref := "Sleep" if r < 0.48 else ("SleepSideL" if r < 0.74 else "SleepSideR")
	return pref if (anim_player != null and anim_player.has_animation(pref)) else "Sleep"

func _roll_sleep_posture() -> void:
	var opts := ["Sleep", "SleepSideL", "SleepSideR"]
	opts.erase(sleep_posture)
	sleep_posture = opts[randi() % opts.size()]
	play_animation(sleep_posture, 0.85)

func tick_agent(dt: float, sim_hours_per_sec: float, game_hour: float, all_agents: Array, sim_running: bool, world: WhiterunWorld, player: PlayerController) -> void:
	# Undo previous gaze delta BEFORE animation updates so neck/head NEVER compound!
	if facial_life != null:
		facial_life.restore_before_animation()

	if speech_timer > 0.0:
		speech_timer = maxf(0.0, speech_timer - dt)

	# 1. Living Facial Life (blinking, lip-sync, mood micro-expressions & gaze — runs even when paused!)
	if facial_life != null:
		var has_look := false
		var look_pt := Vector3.ZERO
		if talking_to_player and player != null:
			has_look = true
			look_pt = player.global_position
		elif conversation_partner_id != "":
			if conversation_partner_id == "player" and player != null:
				has_look = true
				look_pt = player.global_position
			else:
				for a in all_agents:
					if a.id == conversation_partner_id:
						has_look = true
						look_pt = a.global_position
						break
		elif player != null and global_position.distance_to(player.global_position) < 5.5 and not is_sleeping():
			has_look = true
			look_pt = player.global_position
		elif has_face_pos and step_phase == "performing":
			has_look = true
			look_pt = face_pos

		facial_life.update(dt, {
			"root_pos": global_position,
			"root_yaw": rotation.y,
			"is_sleeping": is_sleeping(),
			"is_speaking": (last_speech != "" and speech_timer > 0.0),
			"current_anim": current_anim,
			"emotional_state": emotional_state,
			"has_look_target": has_look,
			"look_target": look_pt,
		})

	# Update Eye-Cam anchor height
	if eye_anchor != null:
		var ty := 0.84 if is_sleeping() else (1.14 if current_anim == "Sit" else 1.52)
		eye_anchor.position.y = lerpf(eye_anchor.position.y, ty, minf(1.0, dt * 6.0))

	# 2. Bed Alignment / Sleeping (Own Bed, Wayside Inn Bed, Tavern Hearth Mat, Collapse, or Rough Outdoor Sleep!)
	var perf_sleep_tgt: String = str(active_step.get("target", ""))
	var is_ground_rest := perf_sleep_tgt.begins_with("rough_sleep_") or perf_sleep_tgt == "tavern_hearth_bed" or perf_sleep_tgt == "collapse_plaza"
	var active_bed: Dictionary = world.bed_nodes.get("inn_bed", {}) if perf_sleep_tgt == "inn_bed" else bed_transform
	if is_sleeping() and not is_ground_rest and not active_bed.is_empty():
		global_position = global_position.lerp(active_bed["pos"], minf(1.0, dt * 6.0))
		rotation.y = lerp_angle(rotation.y, active_bed["yaw"], minf(1.0, dt * 6.0))
		if sim_running:
			sleep_turn_timer -= dt
			if sleep_turn_timer <= 0.0:
				sleep_turn_timer = 18.0 + randf() * 18.0
				_roll_sleep_posture()
	elif sitting_on_bed and not active_bed.is_empty() and active_bed.has("sit_pos"):
		global_position = global_position.lerp(active_bed["sit_pos"], minf(1.0, dt * 8.0))
		rotation.y = lerp_angle(rotation.y, active_bed["sit_yaw"], minf(1.0, dt * 6.0))
	else:
		if not is_on_floor():
			velocity.y -= 18.0 * dt
		else:
			velocity.y = -0.2

	# Polite halt & face-to-face orientation while talking to The Traveler!
	# Automatically disengage and return to daily life if The Traveler walks away (> 5.5m)!
	if talking_to_player and player != null:
		var dp := player.global_position - global_position
		var hd := Vector2(dp.x, dp.z).length()
		if hd > 5.5:
			end_player_conversation()
		else:
			if hd > 0.08:
				rotation.y = lerp_angle(rotation.y, atan2(dp.x, dp.z), minf(1.0, dt * 7.5))
			if not sitting_on_bed and not is_sleeping():
				velocity.x = 0.0
				velocity.z = 0.0
				move_and_slide()
				if current_anim == "Walk" or current_anim == "Run" or current_anim == "Idle":
					play_animation(_pick_talk_anim(), 0.24)
			return

	if not sim_running:
		if not is_sleeping() and not sitting_on_bed:
			velocity.x = 0.0
			velocity.z = 0.0
			move_and_slide()
		return

	if player_talk_resume_timer > 0.0:
		player_talk_resume_timer = maxf(0.0, player_talk_resume_timer - dt)
		velocity.x = 0.0
		velocity.z = 0.0
		if not is_sleeping() and not sitting_on_bed:
			move_and_slide()
		return

	# 3. Homeostatic Drives & Persistent 心境 Emotional Weather
	var d_hours := dt * sim_hours_per_sec
	var is_night := game_hour >= 21.5 or game_hour < 5.5
	var is_work_hours := game_hour >= 7.5 and game_hour <= 16.5
	var perf_tgt: String = str(active_step.get("target", "")) if step_phase == "performing" else ""
	var is_sleep_step := perf_tgt.begins_with("bed_") or perf_tgt == "inn_bed" or perf_tgt == "tavern_hearth_bed" or perf_tgt.begins_with("rough_sleep_") or perf_tgt == "collapse_plaza"
	var is_rough_now := perf_tgt.begins_with("rough_sleep_") or perf_tgt == "collapse_plaza"
	var is_hearth_now := perf_tgt == "tavern_hearth_bed"
	var is_eating := FOOD_TARGETS.has(perf_tgt)
	var is_working := WORK_OR_MEAL_TARGETS.has(perf_tgt) and perf_tgt != "tavern_firepit" and perf_tgt != "keep_feast_hall"
	var is_exploring := SCENIC_TARGETS.has(perf_tgt)
	var is_chatting := step_phase == "performing" and str(active_step.get("action", "")) == "chat_with"

	if not is_sleep_step and game_hour >= 6.0 and game_hour < 20.0:
		has_dreamed_this_sleep = false

	drives["hunger"] = clampf(drives["hunger"] + (-32.0 if is_eating else (1.2 if is_sleep_step else 5.0)) * d_hours, 0.0, 100.0)
	if is_rough_now:
		# Sleeping rough outdoors or collapsed recovers only partial rest (never below 38 sleepiness)
		drives["sleepiness"] = clampf(drives["sleepiness"] - 9.0 * d_hours, 38.0, 100.0)
	elif is_hearth_now:
		# Tavern hearth straw mat recovers solidly down to 20 sleepiness
		drives["sleepiness"] = clampf(drives["sleepiness"] - 17.0 * d_hours, 20.0, 100.0)
	else:
		drives["sleepiness"] = clampf(drives["sleepiness"] + (-22.0 if is_sleep_step else (18.0 if is_night else 3.6)) * d_hours, 0.0, 100.0)
	drives["social"] = clampf(drives["social"] + (-30.0 if is_chatting else 7.2) * d_hours, 0.0, 100.0)
	drives["duty"] = clampf(drives["duty"] + (-16.0 if is_working else (7.5 if (is_work_hours and work_shifts_today < 2) else -3.5)) * d_hours, 0.0, 100.0)
	drives["curiosity"] = clampf(drives["curiosity"] + (-28.0 if is_exploring else (2.8 if game_hour < 11.5 else 5.5)) * d_hours, 0.0, 100.0)
	drives["boredom"] = clampf(drives["boredom"] + (8.0 if is_working else (-26.0 if is_exploring else (6.0 if is_chatting else 2.5))) * d_hours, 0.0, 100.0)

	# Elastic 心境 drift
	var bv: float = float(baseline_emo.get("valence", 15.0))
	var bc: float = float(baseline_emo.get("calmness", 62.0))
	var bw: float = float(baseline_emo.get("warmth", 64.0))
	var bcr: float = float(baseline_emo.get("craving", 34.0))
	emotional_state["valence"] = clampf(float(emotional_state["valence"]) + (bv - float(emotional_state["valence"])) * 0.16 * d_hours + (8.0 if is_eating else (-12.0 if drives["hunger"] > 66.0 else 0.0)) * d_hours, -86.0, 84.0)
	emotional_state["calmness"] = clampf(float(emotional_state["calmness"]) + (bc - float(emotional_state["calmness"])) * 0.18 * d_hours + (6.0 if (is_sleep_step or SERENE_TARGETS.has(perf_tgt)) else 0.0) * d_hours, 14.0, 86.0)
	emotional_state["warmth"] = clampf(float(emotional_state["warmth"]) + (bw - float(emotional_state["warmth"])) * 0.15 * d_hours + (7.0 if is_chatting else -2.0) * d_hours, 16.0, 88.0)
	emotional_state["craving"] = clampf(float(emotional_state["craving"]) + (bcr - float(emotional_state["craving"])) * 0.18 * d_hours, 14.0, 86.0)

	var near_sm := find_closest_smart_object()
	if not near_sm.is_empty():
		current_district = str(near_sm.get("district", current_district))

	# 4. Subconscious Goal Execution (60 FPS)
	var goal := get_active_goal()
	if active_step.is_empty():
		var steps: Array = goal.get("steps", [])
		if steps.size() > 0:
			var next_st: Dictionary = steps.pop_front()
			_start_step(next_st, all_agents)
		elif not interrupt_goal.is_empty():
			interrupt_goal = {}
			active_conversation_id = ""
			conversation_partner_id = ""
		else:
			if not primary_goal.is_empty():
				primary_goal["status"] = "completed"
			play_animation("Idle", 0.3)
			if not is_thinking and pending_trigger.is_empty():
				_raise_trigger("plan_completed", "Finished goal: \"%s\" — ready for a fresh objective" % str(primary_goal.get("summary", "resting")))

	# 4a. Physical Door Opening State Machine
	if step_phase == "opening_door" and not opening_door.is_empty():
		var dpos: Vector3 = opening_door["world_pos"]
		var dvec := dpos - global_position
		if Vector2(dvec.x, dvec.z).length() > 0.08:
			rotation.y = lerp_angle(rotation.y, atan2(dvec.x, dvec.z), minf(1.0, dt * 7.0))
		door_open_timer = maxf(0.0, door_open_timer - dt)
		door_wait_elapsed += dt
		var hold_until := Time.get_ticks_msec() / 1000.0 + 3.6
		opening_door["agent_hold_until"] = maxf(opening_door["agent_hold_until"], hold_until)
		opening_door["opened_by"] = id
		if opening_door["pair_door"] != null:
			opening_door["pair_door"]["agent_hold_until"] = maxf(opening_door["pair_door"]["agent_hold_until"], hold_until)
		var ratio: float = absf(opening_door["current_angle"]) / maxf(0.05, absf(opening_door["open_angle"]))
		velocity.x = 0.0
		velocity.z = 0.0
		move_and_slide()
		if (door_open_timer <= 0.05 and ratio >= 0.72) or door_wait_elapsed > 1.75:
			passing_door = opening_door
			opening_door = {}
			door_wait_elapsed = 0.0
			step_phase = "moving"
			play_animation("Walk", 0.22)

	# 4b. Native CharacterBody3D Stride-Locked Walking + Solid Wall Sliding!
	elif step_phase == "moving":
		if str(active_step.get("action", "")) == "chat_with":
			for other in all_agents:
				if other.id == str(active_step.get("target", "")) and global_position.distance_to(other.global_position) < 2.25:
					path_queue.clear()
					face_pos = other.global_position
					has_face_pos = true
					step_phase = "performing"
					perform_timer = float(active_step.get("duration_sec", 12.0))
					conversation_partner_id = other.id
					play_animation(_pick_talk_anim(), 0.28)
					break

		if path_queue.size() > 0:
			var wp: Vector3 = path_queue[0]
			var blocked_door: Dictionary = {}
			for dc in world.door_controllers:
				if dc == passing_door:
					continue
				var dd := global_position.distance_to(dc["world_pos"])
				if dd > 2.4:
					continue
				var crossing_in: bool = wp.distance_to(dc["inside_pos"]) < 1.45 and global_position.distance_to(dc["outside_pos"]) < global_position.distance_to(dc["inside_pos"]) + 0.65
				var crossing_out: bool = wp.distance_to(dc["outside_pos"]) < 1.45 and global_position.distance_to(dc["inside_pos"]) < global_position.distance_to(dc["outside_pos"]) + 0.65
				if not crossing_in and not crossing_out:
					continue
				var oratio: float = absf(dc["current_angle"]) / maxf(0.05, absf(dc["open_angle"]))
				if oratio < 0.74:
					if dd <= 1.55:
						blocked_door = dc
						passing_door_entering = crossing_in
						break
				else:
					passing_door = dc
					passing_door_entering = crossing_in
					dc["agent_hold_until"] = maxf(dc["agent_hold_until"], Time.get_ticks_msec() / 1000.0 + 2.6)

			if not blocked_door.is_empty():
				# STRICT LOCKED DOOR CHECK: Only keyholders (or public hours) can unlock & open from outside!
				if not world.can_open_door(blocked_door, keys, game_hour, passing_door_entering):
					path_queue.clear()
					active_step = {}
					step_phase = "idle"
					velocity.x = 0.0
					velocity.z = 0.0
					move_and_slide()
					play_animation("Idle", 0.2)
					if not is_thinking and pending_trigger.is_empty():
						_raise_trigger("locked_door", "Rattled %s — it is LOCKED and I do not hold %s!" % [str(blocked_door["label"]), str(blocked_door.get("key_name", "the key"))])
				else:
					opening_door = blocked_door
					door_open_timer = 0.72
					door_wait_elapsed = 0.0
					step_phase = "opening_door"
					var hold_s := Time.get_ticks_msec() / 1000.0 + 4.2
					blocked_door["agent_hold_until"] = hold_s
					blocked_door["opened_by"] = id
					if blocked_door["pair_door"] != null:
						blocked_door["pair_door"]["agent_hold_until"] = hold_s
					play_animation("OpenDoor", 0.16)
			else:
				var dx := wp.x - global_position.x
				var dz := wp.z - global_position.z
				var hdist := sqrt(dx * dx + dz * dz)
				if hdist < 0.38 and absf(wp.y - global_position.y) < 1.1:
					path_queue.remove_at(0)
					_stuck_timer = 0.0
				else:
					var target_spd := 1.04 if drives["sleepiness"] > 82.0 else (0.94 if (hdist < 0.85 and path_queue.size() == 1) else 1.38)
					current_speed = lerpf(current_speed, target_spd, minf(1.0, dt * 4.5))
					var dir_x := dx / maxf(hdist, 0.001)
					var dir_z := dz / maxf(hdist, 0.001)

					# Soft personal space avoidance against other citizens & The Traveler
					var sep_x := 0.0
					var sep_z := 0.0
					for other in all_agents:
						if other.id == id or other.is_sleeping():
							continue
						var ox: float = global_position.x - other.global_position.x
						var oz: float = global_position.z - other.global_position.z
						var hd := sqrt(ox * ox + oz * oz)
						if absf(global_position.y - other.global_position.y) < 1.2 and hd > 0.02 and hd < 0.88:
							var w := (0.88 - hd) * 1.4
							sep_x += (ox / hd) * w
							sep_z += (oz / hd) * w
					if player != null:
						var px := global_position.x - player.global_position.x
						var pz := global_position.z - player.global_position.z
						var phd := sqrt(px * px + pz * pz)
						if absf(global_position.y - player.global_position.y) < 1.25 and phd > 0.02 and phd < 1.05:
							var pw := (1.05 - phd) * 1.8
							sep_x += (px / phd) * pw - (pz / phd) * 0.45
							sep_z += (pz / phd) * pw + (px / phd) * 0.45

					var prev_pos := global_position
					var was_grounded := is_on_floor()
					velocity.x = dir_x * current_speed + sep_x
					velocity.z = dir_z * current_speed + sep_z
					move_and_slide()

					var moved_vec := Vector2(global_position.x - prev_pos.x, global_position.z - prev_pos.z)
					if was_grounded and moved_vec.length() < current_speed * dt * 0.40:
						var saved := global_position
						global_position = prev_pos
						if not test_move(global_transform, Vector3(0.0, 0.44, 0.0)):
							global_position.y += 0.44
							var fwd_step := Vector3(dir_x, 0.0, dir_z) * maxf(0.18, current_speed * dt + 0.06)
							if not test_move(global_transform, fwd_step):
								global_position += fwd_step
								var sh := move_and_collide(Vector3(0.0, -0.58, 0.0))
								if sh != null and sh.get_normal().y >= 0.72 and (global_position.y - prev_pos.y) >= 0.02:
									moved_vec = Vector2(global_position.x - prev_pos.x, global_position.z - prev_pos.z)
								else:
									global_position = saved
							else:
								global_position = saved
						else:
							global_position = saved

					var actual_spd := moved_vec.length() / maxf(dt, 0.001)
					if actual_spd < 0.12:
						_stuck_timer += dt
						if _stuck_timer > 1.6 and path_queue.size() > 1:
							path_queue.remove_at(0)
							_stuck_timer = 0.0
					else:
						_stuck_timer = maxf(0.0, _stuck_timer - dt * 2.0)

					if moved_vec.length() > 0.001:
						rotation.y = lerp_angle(rotation.y, atan2(moved_vec.x, moved_vec.y), minf(1.0, dt * 5.6))
						play_animation("Walk", 0.24)
						if anim_player != null:
							anim_player.speed_scale = clampf(actual_spd / 1.265, 0.45, 1.55)
					else:
						play_animation("Idle", 0.24)
		else:
			step_phase = "performing"
			var tgt: String = str(active_step.get("target", ""))
			var is_bed := tgt.begins_with("bed_")
			perform_timer = clampf(float(active_step.get("duration_sec", 20.0)), 24.0 if is_bed else 14.0, 36.0 if is_bed else 28.0)
			var sm: Dictionary = nav.smart_objects.get(tgt, {})
			var fp = sm.get("facePos", null)
			if fp is Array and fp.size() >= 3:
				face_pos = Vector3(float(fp[0]), float(fp[1]), float(fp[2]))
				has_face_pos = true
			var anim: String = _pick_talk_anim() if str(active_step.get("action", "")) == "chat_with" else str(sm.get("anim", "Idle"))
			if anim == "Sleep":
				anim = _pick_sleep_posture()
				sleep_posture = anim
				sleep_turn_timer = 16.0 + randf() * 16.0
			play_animation(anim, 0.32)

		# Close door politely behind citizen once clear
		if not passing_door.is_empty():
			if global_position.distance_to(passing_door["world_pos"]) < 1.5:
				passing_door["agent_hold_until"] = maxf(passing_door["agent_hold_until"], Time.get_ticks_msec() / 1000.0 + 1.2)
			else:
				if passing_door["opened_by"] == id:
					passing_door["agent_hold_until"] = 0.0
					passing_door["opened_by"] = ""
					if passing_door["pair_door"] != null:
						passing_door["pair_door"]["agent_hold_until"] = 0.0
				if passing_door_entering and on_door_crossed.is_valid():
					on_door_crossed.call(self, passing_door)
				passing_door = {}
				passing_door_entering = false

	elif step_phase == "performing":
		if not is_sleeping() and not sitting_on_bed:
			velocity.x = 0.0
			velocity.z = 0.0
			move_and_slide()
		if has_face_pos and not is_sleeping():
			var fd := face_pos - global_position
			if Vector2(fd.x, fd.z).length() > 0.1:
				rotation.y = lerp_angle(rotation.y, atan2(fd.x, fd.z), minf(1.0, dt * 4.5))
		if is_sleep_step and (game_hour >= 21.0 or game_hour < 6.0 or drives["sleepiness"] > 18.0):
			perform_timer = maxf(perform_timer, 4.0)
		else:
			perform_timer -= dt

		if perform_timer <= 0.0:
			var finished_tgt: String = str(active_step.get("target", ""))
			var finished_act: String = str(active_step.get("action", ""))
			active_step = {}
			step_phase = "idle"
			if finished_act == "goto_and_use" and WORK_OR_MEAL_TARGETS.has(finished_tgt) and on_work_complete.is_valid():
				on_work_complete.call(self, finished_tgt)
			if finished_act == "goto_and_use" and finished_tgt == home_chest and on_chest_arrive.is_valid():
				on_chest_arrive.call(self)
			if SCENIC_TARGETS.has(finished_tgt):
				drives["boredom"] = maxf(0.0, drives["boredom"] - 35.0)
				drives["curiosity"] = maxf(0.0, drives["curiosity"] - 30.0)

	# 5. Attention Filter (色 → 受 Immediate Imperatives + DMN + REM Sleep)
	if not is_thinking and pending_trigger.is_empty():
		if is_sleep_step:
			if not has_dreamed_this_sleep:
				has_dreamed_this_sleep = true
				_raise_trigger("rem_sleep", "Entered deep REM sleep—dreaming and condensing today's memories")
			return
		if not pending_speech_in.is_empty():
			_raise_trigger("heard_speech", "%s spoke to you in conversation" % str(pending_speech_in.get("fromName", "Someone")))
			return

		var now_s := Time.get_ticks_msec() / 1000.0
		var can_urgent := (now_s - last_urgent_time) > 12.0
		var heading_food := FOOD_TARGETS.has(str(active_step.get("target", "")))
		var heading_bed := str(active_step.get("target", "")) == home_bed or str(active_step.get("target", "")) == "inn_bed" or str(active_step.get("target", "")) == "tavern_hearth_bed" or str(active_step.get("target", "")).begins_with("rough_sleep_") or str(active_step.get("target", "")) == "collapse_plaza"

		if can_urgent and (drives["hunger"] >= 90.0 or drives["sleepiness"] >= 92.0) and not collapsed and not is_eating:
			collapsed = true
			last_urgent_time = now_s
			_raise_trigger("collapse", "Body gave out from severe hunger (%d/100) / exhaustion (%d/100) — collapsed on the cobbles hoping an empathetic neighbor helps!" % [int(round(drives["hunger"])), int(round(drives["sleepiness"]))])
			return
		if can_urgent and drives["hunger"] >= 66.0 and not is_eating and not heading_food and (not is_night or drives["sleepiness"] < 85.0):
			last_urgent_time = now_s
			_raise_trigger("drive_urgent", "Very hungry (%d/100, purse %dg) — must eat, buy food, barter, or fish!" % [int(round(drives["hunger"])), gold])
			return
		if can_urgent and (drives["sleepiness"] >= 72.0 or (is_night and drives["sleepiness"] >= 45.0)) and not heading_bed and not is_eating and not heading_food:
			last_urgent_time = now_s
			var bed_desc := home_bed if (housed and home_bed != "") else ("inn_bed (8g/night)" if gold >= 8 else ("tavern_hearth_bed (3g/night)" if gold >= 3 else "tavern_hearth_bed (ask tab) or rough_sleep_plaza (0g)"))
			_raise_trigger("drive_urgent", "Very sleepy (%d/100, purse %dg) — must seek shelter: %s" % [int(round(drives["sleepiness"])), gold, bed_desc])
			return
		if can_urgent and drives["boredom"] > 74.0 and is_working:
			last_urgent_time = now_s
			_raise_trigger("drive_urgent", "Growing restless from working—time to chat with a neighbor, trade, or explore")
			return

		# Social proximity awareness
		if not is_sleep_step and not is_chatting and active_conversation_id == "":
			for other in all_agents:
				if other.id == id or other.is_sleeping() or other.active_conversation_id != "":
					continue
				var d := global_position.distance_to(other.global_position)
				var last_m: float = float(social_cooldown.get(other.id, -999.0))
				if d < 6.4 and (now_s - last_m) > 48.0:
					social_cooldown[other.id] = now_s
					other.social_cooldown[id] = now_s
					conversation_partner_id = other.id
					_raise_trigger("social_encounter", "Spotted %s (%s) %.1fm away—greet them naturally!" % [other.display_name, other.role, d])
					return

		# Default Mode Network (quiet daytime idling)
		if not is_sleep_step and not is_chatting and (current_anim == "Idle" or current_anim == "Sit" or current_anim == "Observe"):
			idle_dmn_timer += dt
			if idle_dmn_timer > 14.0:
				idle_dmn_timer = 0.0
				_raise_trigger("dmn_idle", "Quiet idle moment activating Default Mode Network")
		else:
			idle_dmn_timer = maxf(0.0, idle_dmn_timer - dt * 0.4)

func _start_step(step: Dictionary, all_agents: Array) -> void:
	var tgt: String = str(step.get("target", ""))
	var target_person: CitizenAgent = null
	for a in all_agents:
		if a.id == tgt:
			target_person = a
			break
	active_step = step.duplicate()
	if target_person != null:
		active_step["action"] = "chat_with"
	has_face_pos = false

	var start_id := nav.nearest_node_id(global_position)
	var goal_id := ""
	if str(active_step.get("action", "")) == "chat_with" and target_person != null:
		goal_id = nav.nearest_node_id(target_person.global_position)
		conversation_partner_id = target_person.id
	elif nav.smart_objects.has(tgt):
		goal_id = str(nav.smart_objects[tgt].get("waypoint", ""))

	if goal_id != "" and start_id != "":
		path_queue = nav.find_path(start_id, goal_id)
		step_phase = "moving"
	else:
		path_queue.clear()
		step_phase = "performing"
		perform_timer = 10.0

func _raise_trigger(t_type: String, desc: String) -> void:
	pending_trigger = { "type": t_type, "description": desc, "raised_at": Time.get_ticks_msec() }

func apply_conscious_decision(decision: Dictionary, all_agents: Array, player: PlayerController) -> void:
	pending_trigger = {}
	if decision.get("emotionalState") is Dictionary:
		for k in (decision["emotionalState"] as Dictionary).keys():
			emotional_state[k] = decision["emotionalState"][k]
	if decision.get("workingMemory") is Dictionary:
		for k in (decision["workingMemory"] as Dictionary).keys():
			working_memory[k] = decision["workingMemory"][k]
	emotion = str(emotional_state.get("mood", decision.get("emotion", emotion)))
	if decision.has("gold"): gold = int(decision["gold"])
	if decision.get("keys") is Array: keys = (decision["keys"] as Array).duplicate()
	if decision.has("housed"): housed = bool(decision["housed"])
	if decision.has("collapsed"): collapsed = bool(decision["collapsed"])
	if decision.get("debts") is Dictionary: debts = (decision["debts"] as Dictionary).duplicate()
	if decision.get("inventory") is Array: inventory = (decision["inventory"] as Array).duplicate()
	if decision.get("homeStorage") is Array: home_storage = (decision["homeStorage"] as Array).duplicate()
	if decision.has("workShiftsToday"): work_shifts_today = int(decision["workShiftsToday"])
	if decision.has("hungerRestored") and float(decision["hungerRestored"]) > 0.0:
		drives["hunger"] = maxf(0.0, drives["hunger"] - float(decision["hungerRestored"]))
	if decision.get("longTermMemories") is Array: long_term_memories = (decision["longTermMemories"] as Array).duplicate()
	if decision.get("dreams") is Array: dreams = (decision["dreams"] as Array).duplicate()
	if decision.get("ruminations") is Array: ruminations = (decision["ruminations"] as Array).duplicate()
	if decision.get("impressions") is Dictionary: impressions = (decision["impressions"] as Dictionary).duplicate()

	thoughts.push_front(decision)
	if thoughts.size() > 24:
		thoughts.pop_back()

	var speech: String = str(decision.get("speech", "")).strip_edges()
	var conv = decision.get("conversation", null)
	var conv_ended: bool = bool(decision.get("end_conversation", false)) or (conv is Dictionary and bool(conv.get("ended", false)))

	if speech != "":
		last_speech = speech
		speech_timer = 9.0
		var tgt_pid: String = str(conv.get("partnerId", conversation_partner_id)) if conv is Dictionary else conversation_partner_id
		if tgt_pid == "player" and player != null:
			face_pos = player.global_position
			has_face_pos = true
			if not sitting_on_bed:
				play_animation(_pick_talk_anim(), 0.22)
		else:
			var partner: CitizenAgent = null
			for a in all_agents:
				if a.id == tgt_pid and not a.is_sleeping() and global_position.distance_to(a.global_position) < 9.5:
					partner = a
					break
			if partner != null and not conv_ended:
				active_conversation_id = str(conv.get("id", active_conversation_id)) if conv is Dictionary else active_conversation_id
				conversation_partner_id = partner.id
				face_pos = partner.global_position
				has_face_pos = true
				partner.face_pos = global_position
				partner.has_face_pos = true
				partner.active_conversation_id = active_conversation_id
				partner.conversation_partner_id = id
				partner.pending_speech_in = { "fromId": id, "fromName": display_name, "text": last_speech, "conversationId": active_conversation_id }
			elif partner != null and conv_ended:
				var now_s := Time.get_ticks_msec() / 1000.0
				social_cooldown[partner.id] = now_s
				partner.social_cooldown[id] = now_s
				active_conversation_id = ""
				conversation_partner_id = ""
				partner.active_conversation_id = ""
				partner.conversation_partner_id = ""
				partner.pending_speech_in = {}
				partner.interrupt_goal = {}

	var mode: String = str(decision.get("goal_mode", "NEW_GOAL"))
	var plan: Array = decision.get("plan", []) if decision.get("plan") is Array else []
	if mode == "PAUSE_FOR_CHAT" and plan.size() > 0 and not conv_ended:
		if not active_step.is_empty() and primary_goal.get("steps") is Array:
			primary_goal["steps"].push_front(active_step)
		interrupt_goal = { "summary": str(decision.get("goal_summary", "Conversation")), "steps": plan.duplicate(true), "status": "active" }
		active_step = {}
		step_phase = "idle"
	elif mode == "NEW_GOAL" or conv_ended or primary_goal.is_empty() or str(primary_goal.get("status", "")) == "completed":
		var fb := plan.duplicate(true) if plan.size() > 0 else [{ "action": "goto_and_use", "target": workplace, "duration_sec": 16 }]
		interrupt_goal = {}
		primary_goal = { "summary": str(decision.get("goal_summary", "Living in Whiterun")), "steps": fb, "status": "active" }
		active_step = {}
		step_phase = "idle"
		drives["boredom"] = maxf(0.0, drives["boredom"] - 18.0)

func apply_dmn_rumination(dmn: Dictionary, all_agents: Array) -> void:
	pending_trigger = {}
	if dmn.get("emotionalState") is Dictionary:
		for k in (dmn["emotionalState"] as Dictionary).keys():
			emotional_state[k] = dmn["emotionalState"][k]
	emotion = str(emotional_state.get("mood", dmn.get("emotion", "reflective")))
	if dmn.get("ruminations") is Array: ruminations = (dmn["ruminations"] as Array).duplicate()
	thoughts.push_front({
		"mode": "dmn",
		"timeLabel": dmn.get("timeLabel", ""),
		"emotion": emotion,
		"visual_observation": "Recalled memory: “%s”" % str(dmn.get("recalled_memory", "")),
		"inner_thought": str(dmn.get("rumination", "")),
		"goal_mode": "DMN",
	})
	var urge = dmn.get("spontaneous_urge", null)
	if urge is Dictionary and str(urge.get("target", "")) != "":
		var ut: String = str(urge["target"])
		var is_p := false
		for a in all_agents:
			if a.id == ut: is_p = true
		if nav.smart_objects.has(ut) or is_p:
			primary_goal = {
				"summary": str(urge.get("summary", "Follow curiosity")),
				"steps": [{ "action": "chat_with" if is_p else "goto_and_use", "target": ut, "duration_sec": 15 }],
				"status": "active",
			}
			active_step = {}
			step_phase = "idle"

func apply_sleep_dream(dream_res: Dictionary) -> void:
	pending_trigger = {}
	has_dreamed_this_sleep = true
	if dream_res.get("emotionalState") is Dictionary:
		for k in (dream_res["emotionalState"] as Dictionary).keys():
			emotional_state[k] = dream_res["emotionalState"][k]
	if dream_res.get("dreams") is Array: dreams = (dream_res["dreams"] as Array).duplicate()
	if dream_res.get("longTermMemories") is Array: long_term_memories = (dream_res["longTermMemories"] as Array).duplicate()
	work_shifts_today = 0
	var dr = dream_res.get("dream", null)
	if dr is Dictionary:
		emotion = str(emotional_state.get("mood", dr.get("mood", "rested")))
		thoughts.push_front({
			"mode": "dream",
			"timeLabel": dr.get("time", ""),
			"emotion": emotion,
			"visual_observation": "REM Sleep Dream: “%s”" % str(dr.get("title", "")),
			"inner_thought": str(dr.get("summary", "")),
			"goal_mode": "CONSOLIDATED",
		})

func find_closest_smart_object() -> Dictionary:
	var best: Dictionary = {}
	var best_d := INF
	for k in nav.smart_objects.keys():
		var sm: Dictionary = nav.smart_objects[k]
		var wp: String = str(sm.get("waypoint", ""))
		if not nav.nodes.has(wp):
			continue
		var d := global_position.distance_to(nav.nodes[wp])
		if bool(sm.get("indoor", false)) and d > 2.5:
			continue
		if d < best_d:
			best_d = d
			best = sm
	return best

func describe_nearby_people(all_agents: Array, player: PlayerController) -> Array[String]:
	var out: Array[String] = []
	if player != null:
		var dp := global_position.distance_to(player.global_position)
		if dp < 16.0:
			out.append("The Traveler (player, Visiting Adventurer): %.1fm away, purse %dg, currently %s" % [dp, player.gold, player.current_anim])
	for o in all_agents:
		if o.id == id:
			continue
		var d := global_position.distance_to(o.global_position)
		if d < 16.0:
			var col_tag := " ⚠️ COLLAPSED ON THE GROUND FROM HUNGER/EXHAUSTION (needs food or coin!)" if o.collapsed else ""
			out.append("%s (%s, %s): %.1fm away, currently %s%s" % [o.display_name, o.id, o.role, d, o.current_anim, col_tag])
	return out
