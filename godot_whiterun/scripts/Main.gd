extends Node3D

## Master Controller for My Eden 3D — Living Whiterun World (Godot 4 Edition).
## Connects native Godot 4 Vulkan/D3D12 3D world, solid CharacterBody3D physics,
## MPFB2 anatomical humans, GPU Eye-Cams, and full Skyrim UI directly to our existing
## Node.js + Vertex AI Consciousness Engine at http://localhost:3000.

const API_BASE := "http://localhost:3000"
const SIM_HOURS_PER_SEC := 0.068

const CITIZEN_SPECS := [
	{ "id": "balgruuf", "name": "Jarl Balgruuf", "role": "Jarl of Whiterun", "color": "#f4c842", "modelPath": "res://assets/models/townsfolk/balgruuf.glb", "homeBed": "bed_balgruuf", "homeChest": "chest_balgruuf", "workplace": "jarl_throne", "startNode": "keep_throne" },
	{ "id": "ulfrik", "name": "Ulfrik", "role": "Master Blacksmith", "color": "#e88b48", "modelPath": "res://assets/models/townsfolk/ulfrik.glb", "homeBed": "bed_ulfrik", "homeChest": "chest_ulfrik", "workplace": "blacksmith_forge", "startNode": "forge_yard" },
	{ "id": "astrid", "name": "Astrid", "role": "Market Merchant & Baker", "color": "#e06c88", "modelPath": "res://assets/models/townsfolk/astrid.glb", "homeBed": "bed_astrid", "homeChest": "chest_astrid", "workplace": "market_bakery", "startNode": "stall_bakery" },
	{ "id": "alden", "name": "Alden", "role": "Homeless City Guard", "color": "#6aa8e8", "modelPath": "res://assets/models/townsfolk/alden.glb", "homeBed": "", "homeChest": "", "workplace": "city_gate_post", "startNode": "city_gate_in" },
	{ "id": "soren", "name": "Soren", "role": "Homeless Scholar", "color": "#7fd49a", "modelPath": "res://assets/models/townsfolk/soren.glb", "homeBed": "", "homeChest": "", "workplace": "sacred_tree_plaza", "startNode": "plaza_west" },
	{ "id": "freya", "name": "Freya", "role": "Tavern & Innkeeper", "color": "#b48cf2", "modelPath": "res://assets/models/townsfolk/freya.glb", "homeBed": "bed_freya", "homeChest": "chest_freya", "workplace": "tavern_bar", "startNode": "tavern_bar" },
]

const CAMERA_PRESETS := {
	"hero": { "pos": Vector3(0.0, 18.0, 48.0), "target": Vector3(0.0, 10.0, -32.0) },
	"aerial": { "pos": Vector3(-42.0, 48.0, 32.0), "target": Vector3(0.0, 5.0, -24.0) },
	"market": { "pos": Vector3(13.0, 9.5, 13.0), "target": Vector3(0.0, 4.0, -2.0) },
	"tree": { "pos": Vector3(12.0, 12.5, -20.0), "target": Vector3(0.0, 8.8, -31.0) },
	"throne": { "pos": Vector3(0.0, 15.8, -54.0), "target": Vector3(0.0, 13.5, -64.5) },
	"lair": { "pos": Vector3(36.0, 37.0, -72.0), "target": Vector3(16.0, 29.0, -94.0) },
	"traveler": { "dynamic": "traveler" },
	"follow": { "dynamic": "follow" },
	"face": { "dynamic": "face" },
	"eye": { "dynamic": "eye" },
}

@onready var world_env: WorldEnvironment = $WorldEnvironment
@onready var sun_light: DirectionalLight3D = $SunLight
@onready var main_cam: Camera3D = $MainCamera
@onready var world_container: Node3D = $WorldContainer
@onready var agents_container: Node3D = $AgentsContainer
@onready var objects_container: Node3D = $ObjectsContainer
@onready var hud_layer: CanvasLayer = $HUDLayer

var nav: NavGraph = NavGraph.new()
var world: WhiterunWorld = null
var obj_mgr: WorldObjectManager = null
var player: PlayerController = null
var agents: Array[CitizenAgent] = []
var hud: HudUI = null

var current_day: int = 1
var game_hour: float = 11.0
var sim_running: bool = false
var world_hydrated: bool = false
var llm_busy: bool = false
var selected_agent_id: String = "ulfrik"
var active_cam_mode: String = "hero"
var noticeboard_notes: Array = []

# Smooth Observer Orbit Camera state
var orbit_target: Vector3 = Vector3(0.0, 8.0, -26.0)
var orbit_yaw: float = 0.0
var orbit_pitch: float = 0.24
var orbit_dist: float = 64.0
var _dragging_orbit: bool = false
var _dragging_pan: bool = false

var _elapsed: float = 0.0
var _ui_accum: float = 0.0
var _eye_accum: float = 0.0
var _cog_accum: float = 0.0
var _save_accum: float = 0.0

# Automated Visual Verification Mode (--audit-dir=<path>) & Traveler Playtest (--playtest-dir=<path>)
var _audit_dir: String = ""
var _audit_step: int = 0
var _audit_timer: float = 0.0
var _walk_frame: int = 0
var _walk_agent: CitizenAgent = null
var _playtest_dir: String = ""
var _pt_step: int = 0
var _pt_timer: float = 0.0
var _pt_frame: int = 0
var _pt_log_accum: float = 0.0
var _pt_max_jump_y: float = -999.0
var _human_audit_dir: String = ""
var _ha_step: int = 0
var _ha_timer: float = 0.0
var _ha_frame: int = 0

func _ready() -> void:
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--audit-dir="):
			_audit_dir = arg.substr(12)
		elif arg.begins_with("--playtest-dir="):
			_playtest_dir = arg.substr(15)
		elif arg.begins_with("--human-audit-dir="):
			_human_audit_dir = arg.substr(18)

	# Launch in true Fullscreen for live play (F11 toggles Windowed/Fullscreen); stay windowed for automated CLI audits
	if _audit_dir == "" and _playtest_dir == "" and _human_audit_dir == "":
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	else:
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)

	# 1. Load NavGraph
	nav.load_from_file("res://assets/models/whiterun_navgraph.json")

	# 2. Build Whiterun 3D World + Native Trimesh Physics + Doors + Dragon
	world = WhiterunWorld.new()
	world_container.add_child(world)
	world.build_world(nav)
	world.on_dragon_roar = Callable(self, "_on_dragon_roar")

	# 3. World Object Manager
	obj_mgr = WorldObjectManager.new()
	objects_container.add_child(obj_mgr)

	# 4. Spawn All 6 Living Citizens
	for spec in CITIZEN_SPECS:
		var ag := CitizenAgent.new()
		agents_container.add_child(ag)
		ag.setup(spec, nav)
		if world.bed_nodes.has(ag.id):
			ag.bed_transform = world.bed_nodes[ag.id]
		ag.on_work_complete = Callable(self, "_handle_work_complete")
		ag.on_chest_arrive = Callable(self, "_handle_chest_interact")
		ag.on_door_crossed = Callable(self, "_handle_door_crossed")
		agents.append(ag)

	# 5. Spawn Playable Traveler
	player = PlayerController.new()
	agents_container.add_child(player)
	player.setup(nav)

	# 6. Build Complete Skyrim Native HUD
	hud = HudUI.new()
	hud_layer.add_child(hud)
	hud.build_roster(agents)
	hud.run_toggled.connect(func(r: bool): sim_running = r)
	hud.play_mode_toggled.connect(_toggle_play_mode)
	hud.camera_preset_selected.connect(_set_camera_preset)
	hud.time_scrubbed.connect(_on_time_scrubbed)
	hud.agent_selected.connect(_select_agent)
	hud.agent_follow_requested.connect(func(aid: String): _select_agent(aid); _set_camera_preset("follow"))
	hud.agent_face_requested.connect(func(aid: String): _select_agent(aid); _set_camera_preset("face"))
	hud.think_now_requested.connect(func(aid: String):
		var a := _get_agent(aid)
		if a != null: _wake_conscious_mind(a, "User requested immediate conscious reflection")
	)
	hud.speak_submitted.connect(_on_player_speak_submitted)
	hud.dialog_closed.connect(_on_dialog_closed)
	hud.dragon_triggered.connect(func(): world.trigger_dragon_flight(); hud.show_toast("🐉 Dragon takes flight from the Mountaintop Lair!"))

	_set_camera_preset("hero")
	_update_day_night(game_hour, 0.0)
	_fetch_initial_state()

func _get_agent(aid: String) -> CitizenAgent:
	for a in agents:
		if a.id == aid:
			return a
	return null

func _select_agent(aid: String) -> void:
	selected_agent_id = aid
	var ag := _get_agent(aid)
	if ag != null:
		ag.refresh_eye_viewport()
		hud.refresh_roster(agents, selected_agent_id, noticeboard_notes)
		hud.refresh_inspector(ag)

func _toggle_play_mode() -> void:
	get_viewport().gui_release_focus()
	player.active = not player.active
	hud.set_play_mode(player.active)
	if player.active:
		player.get_active_camera().make_current()
		hud.show_toast("🧭 Play Mode: WASD Move · Shift Sprint · Space Jump · E Interact · V POV · P Exit")
	else:
		main_cam.make_current()
		if player.talking_to_agent != null:
			player.talking_to_agent.end_player_conversation()
			player.talking_to_agent = null
		hud.close_dialog()
		hud.show_toast("👁 Observer Mode")

func _set_camera_preset(pid: String) -> void:
	get_viewport().gui_release_focus()
	if player.active:
		_toggle_play_mode()
	active_cam_mode = pid
	main_cam.make_current()
	if CAMERA_PRESETS.has(pid) and not CAMERA_PRESETS[pid].has("dynamic"):
		var pr: Dictionary = CAMERA_PRESETS[pid]
		var p: Vector3 = pr["pos"]
		var t: Vector3 = pr["target"]
		orbit_target = t
		var off := p - t
		orbit_dist = off.length()
		orbit_yaw = atan2(off.x, off.z)
		orbit_pitch = asin(clampf(off.y / maxf(0.1, orbit_dist), -0.92, 0.92))
		_apply_orbit_camera(1.0)
	elif pid == "eye":
		var sel := _get_agent(selected_agent_id)
		if sel != null:
			sel.sync_eye_camera_transform()

func _apply_orbit_camera(alpha: float) -> void:
	var cos_p := cos(orbit_pitch)
	var desired := orbit_target + Vector3(sin(orbit_yaw) * cos_p, sin(orbit_pitch), cos(orbit_yaw) * cos_p) * orbit_dist
	main_cam.global_position = main_cam.global_position.lerp(desired, alpha)
	main_cam.look_at(orbit_target, Vector3.UP)

func _on_time_scrubbed(h: float) -> void:
	game_hour = h
	_update_day_night(game_hour, _elapsed)

func _format_clock(h: float) -> String:
	var hh := int(floor(h)) % 24
	var mm := int(floor((h - floor(h)) * 60.0))
	var period := "Night"
	if h >= 5.5 and h < 8.5: period = "Dawn"
	elif h >= 8.5 and h < 12.0: period = "Morning"
	elif h >= 12.0 and h < 17.0: period = "Afternoon"
	elif h >= 17.0 and h < 20.5: period = "Golden Dusk"
	return "Day %d · %02d:%02d · %s" % [current_day, hh, mm, period]

func _update_day_night(hour: float, _t: float) -> float:
	hud.set_clock(_format_clock(hour), hour)
	var sun_rad := ((hour - 5.5) / 14.0) * PI
	var sun_y := sin(sun_rad)
	var sun_x := cos(sun_rad) * 0.85
	var sun_z := 0.48
	var sun_dir := Vector3(sun_x, maxf(-0.22, sun_y), sun_z).normalized()
	var day_f := clampf((sun_y + 0.14) / 0.52, 0.0, 1.0)
	var dusk_f := exp(-pow((sun_y - 0.15) / 0.24, 2.0))

	sun_light.look_at_from_position(sun_dir * 80.0, Vector3.ZERO, Vector3.UP)
	sun_light.light_energy = 0.28 + day_f * 1.75 + dusk_f * 0.35
	sun_light.light_color = Color(0.50, 0.65, 0.92).lerp(Color(1.0, 0.95, 0.85), day_f).lerp(Color(1.0, 0.62, 0.32), dusk_f * 0.72)

	var env := world_env.environment
	if env != null:
		env.ambient_light_energy = 0.34 + day_f * 0.58 + dusk_f * 0.14
		var sky_mat := env.sky.sky_material as ProceduralSkyMaterial
		if sky_mat != null:
			sky_mat.sky_top_color = Color(0.05, 0.08, 0.18).lerp(Color(0.22, 0.44, 0.78), day_f).lerp(Color(0.32, 0.28, 0.48), dusk_f * 0.55)
			sky_mat.sky_horizon_color = Color(0.11, 0.16, 0.28).lerp(Color(0.68, 0.80, 0.90), day_f).lerp(Color(0.95, 0.56, 0.30), dusk_f * 0.78)
		env.fog_light_color = Color(0.10, 0.15, 0.26).lerp(Color(0.58, 0.70, 0.84), day_f).lerp(Color(0.88, 0.54, 0.34), dusk_f * 0.68)
		env.fog_density = 0.0014 + (1.0 - day_f) * 0.0014 + dusk_f * 0.0005
	return day_f

func _unhandled_input(event: InputEvent) -> void:
	# Clicking or scrolling in the 3D viewport immediately releases text-box focus so camera orbit/pan/zoom NEVER freezes!
	if event is InputEventMouseButton and event.pressed and hud.is_typing():
		get_viewport().gui_release_focus()

	if hud.is_typing():
		if event is InputEventKey and event.pressed and event.keycode == KEY_ESCAPE:
			get_viewport().gui_release_focus()
			hud.close_dialog()
			if player.talking_to_agent != null:
				player.talking_to_agent.end_player_conversation()
				player.talking_to_agent = null
		# Only swallow keyboard keys while typing; allow mouse wheel/drag to keep working!
		if event is InputEventKey:
			return

	if event is InputEventKey and event.pressed and not event.echo:
		match event.keycode:
			KEY_H: hud.set_hud_visible(not hud.hud_visible)
			KEY_P: _toggle_play_mode()
			KEY_V:
				if player.active:
					player.first_person = not player.first_person
					player.get_active_camera().make_current()
					hud.show_toast("👁 First-Person POV" if player.first_person else "🧭 Third-Person Over-Shoulder")
			KEY_E:
				if player.active:
					_trigger_player_interact()
			KEY_F11:
				var cur_m := DisplayServer.window_get_mode()
				if cur_m == DisplayServer.WINDOW_MODE_FULLSCREEN or cur_m == DisplayServer.WINDOW_MODE_EXCLUSIVE_FULLSCREEN:
					DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)
				else:
					DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
			KEY_F12:
				_save_screenshot("user://screenshot_%d.png" % Time.get_ticks_msec())

	if event is InputEventMouseButton:
		var mb := event as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT:
			_dragging_orbit = mb.pressed
		elif mb.button_index == MOUSE_BUTTON_RIGHT or mb.button_index == MOUSE_BUTTON_MIDDLE:
			_dragging_pan = mb.pressed
		elif mb.button_index == MOUSE_BUTTON_WHEEL_UP and mb.pressed:
			if player.active: player.zoom_camera(-1.0)
			else: orbit_dist = clampf(orbit_dist * 0.90, 1.8, 120.0); active_cam_mode = "free"
		elif mb.button_index == MOUSE_BUTTON_WHEEL_DOWN and mb.pressed:
			if player.active: player.zoom_camera(1.0)
			else: orbit_dist = clampf(orbit_dist * 1.11, 1.8, 120.0); active_cam_mode = "free"

	if event is InputEventMouseMotion:
		var mm := event as InputEventMouseMotion
		if player.active and (_dragging_orbit or _dragging_pan):
			player.adjust_camera(mm.relative.x, mm.relative.y)
		elif not player.active:
			if _dragging_orbit:
				active_cam_mode = "free"
				orbit_yaw -= mm.relative.x * 0.0055
				orbit_pitch = clampf(orbit_pitch + mm.relative.y * 0.0045, -0.35, 1.38)
			elif _dragging_pan:
				active_cam_mode = "free"
				var right := main_cam.global_transform.basis.x
				var fwd := Vector3(-main_cam.global_transform.basis.z.x, 0, -main_cam.global_transform.basis.z.z).normalized()
				var pan_spd := orbit_dist * 0.0022
				orbit_target += (-right * mm.relative.x + fwd * mm.relative.y) * pan_spd

func _trigger_player_interact() -> void:
	var item := player.nearby_interactable
	if item.is_empty():
		return
	var typ: String = str(item.get("type", ""))
	if typ == "citizen":
		var ag: CitizenAgent = item["target"]
		if player.talking_to_agent != null and player.talking_to_agent != ag:
			player.talking_to_agent.end_player_conversation()
		player.talking_to_agent = ag
		ag.begin_player_conversation(player.global_position)
		_select_agent(ag.id)
		hud.open_dialog(ag)
	elif typ == "door":
		var dc: Dictionary = item["target"]
		var is_entering := player.global_position.distance_to(dc["outside_pos"]) < player.global_position.distance_to(dc["inside_pos"])
		if not dc["manual_open"] and not world.can_open_door(dc, player.keys, game_hour, is_entering):
			if bool(dc.get("is_inn", false)):
				_http_post("/api/whiterun/rent_inn", { "agentId": "player", "timeLabel": _format_clock(game_hour) }, func(ok: bool, data: Dictionary):
					if ok and bool(data.get("ok", false)):
						if data.has("gold"): player.gold = int(data["gold"])
						if data.get("keys") is Array: player.keys = (data["keys"] as Array).duplicate()
						dc["manual_open"] = true
						player.play_temp_action("OpenDoor", 0.9)
						hud.show_toast("🔑 " + str(data.get("message", "Rented The Wayside Inn!")))
					else:
						hud.show_toast("🔒 " + str(data.get("message", "Locked — Need 10g for Wayside Inn Room Key")))
				)
			else:
				hud.show_toast("🔒 Locked! Requires %s" % str(dc.get("key_name", "a key")))
			return
		dc["manual_open"] = not dc["manual_open"]
		if dc["pair_door"] != null:
			dc["pair_door"]["manual_open"] = dc["manual_open"]
		player.play_temp_action("OpenDoor", 0.9)
		hud.show_toast("🚪 %s %s" % ["Opened" if dc["manual_open"] else "Closed", dc["label"]])
		_persist_snapshot()
	elif typ == "brazier":
		var br: Dictionary = item["target"]
		br["lit"] = not br["lit"]
		player.play_temp_action("PickUp", 0.9)
		hud.show_toast("🔥 %s %s" % ["Lit" if br["lit"] else "Extinguished", str(br["id"]).replace("_", " ")])
		_persist_snapshot()
	elif typ == "world_object":
		player.play_temp_action("PickUp", 1.0)
		_http_post("/api/whiterun/object_interact", {
			"actorId": "player",
			"objectId": str(item["id"]),
			"action": str(item["obj_action"]),
			"timeLabel": _format_clock(game_hour),
		}, func(ok: bool, data: Dictionary):
			if ok:
				if data.get("objects") is Array: obj_mgr.sync_objects(data["objects"])
				if data.get("inventory") is Array: player.inventory = data["inventory"]
				if data.has("message"): hud.show_toast("✨ " + str(data["message"]))
		)

func _physics_process(dt: float) -> void:
	var cdt := minf(dt, 0.05)
	_elapsed += cdt
	if sim_running:
		game_hour += cdt * SIM_HOURS_PER_SEC
		if game_hour >= 24.0:
			game_hour -= 24.0
			current_day += 1
			_http_post("/api/whiterun/dawn_tick", { "day": current_day, "hour": 7.5 }, func(ok: bool, data: Dictionary):
				if ok and data.get("logs") is Array and (data["logs"] as Array).size() > 0:
					hud.show_toast("☀ Dawn Day %d: %s" % [current_day, str((data["logs"] as Array)[0])])
			)

	var day_f := _update_day_night(game_hour, _elapsed)
	var active_cam := player.get_active_camera() if player.active else main_cam
	world.update_world(cdt, _elapsed, day_f, sim_running, active_cam.global_position)
	obj_mgr.update_visuals(_elapsed, day_f)

	for a in agents:
		a.tick_agent(cdt, SIM_HOURS_PER_SEC, game_hour, agents, sim_running, world, player)
	player.tick_player(cdt, agents, world, obj_mgr, hud.is_typing())

	if player.active and not hud.dialog_panel.visible and not player.nearby_interactable.is_empty():
		hud.set_interact_prompt(str(player.nearby_interactable.get("label", "")))
	else:
		hud.set_interact_prompt("")

	# Dynamic Camera Modes
	if not player.active:
		var sel := _get_agent(selected_agent_id)
		if active_cam_mode == "follow" and sel != null:
			var tgt := sel.global_position + Vector3(0, 0.95 if sel.is_sleeping() else 1.38, 0)
			var yaw := sel.rotation.y
			var des := tgt + Vector3(-sin(yaw) * 4.4, 2.0, -cos(yaw) * 4.4)
			main_cam.global_position = main_cam.global_position.lerp(des, minf(1.0, cdt * 5.0))
			orbit_target = orbit_target.lerp(tgt, minf(1.0, cdt * 6.0))
			main_cam.look_at(orbit_target, Vector3.UP)
		elif active_cam_mode == "face" and sel != null:
			var tgt := sel.global_position + Vector3(0, 1.46, 0)
			var yaw := sel.rotation.y
			var des := tgt + Vector3(sin(yaw) * 1.15, 0.06, cos(yaw) * 1.15)
			main_cam.global_position = main_cam.global_position.lerp(des, minf(1.0, cdt * 7.0))
			orbit_target = orbit_target.lerp(tgt, minf(1.0, cdt * 8.0))
			main_cam.look_at(orbit_target, Vector3.UP)
		elif active_cam_mode == "eye" and sel != null:
			sel.sync_eye_camera_transform()
			main_cam.global_transform = sel.eye_camera.global_transform
		elif active_cam_mode == "traveler":
			var tgt := player.global_position + Vector3(0, 1.15, 0)
			var yaw := player.rotation.y
			var des := tgt + Vector3(sin(yaw + 0.45) * 3.1, 0.72, cos(yaw + 0.45) * 3.1)
			main_cam.global_position = main_cam.global_position.lerp(des, minf(1.0, cdt * 5.5))
			orbit_target = orbit_target.lerp(tgt, minf(1.0, cdt * 6.5))
			main_cam.look_at(orbit_target, Vector3.UP)
		elif active_cam_mode != "audit_fixed":
			_apply_orbit_camera(minf(1.0, cdt * 12.0))

	hud.update_world_labels(active_cam, agents, player, selected_agent_id, player.active and player.first_person)

	# Periodic UI, GPU Eye-Cam, Cognitive Queue & Persistence
	_ui_accum += cdt
	if _ui_accum > 0.55:
		_ui_accum = 0.0
		hud.refresh_roster(agents, selected_agent_id, noticeboard_notes)
		hud.refresh_inspector(_get_agent(selected_agent_id))
	_eye_accum += cdt
	if _eye_accum > 0.45 and hud.hud_visible:
		_eye_accum = 0.0
		var sel := _get_agent(selected_agent_id)
		if sel != null:
			sel.refresh_eye_viewport()
	_cog_accum += cdt
	if _cog_accum > 1.2 and sim_running:
		_cog_accum = 0.0
		_check_cognitive_queue()
	_save_accum += cdt
	if _save_accum > 6.0 and world_hydrated and (sim_running or player.active):
		_save_accum = 0.0
		_persist_snapshot()

	# Automated Visual Audit Sequence (if launched with --audit-dir=...)
	if _audit_dir != "":
		_tick_visual_audit(cdt)
	elif _playtest_dir != "":
		_tick_traveler_playtest(cdt)
	elif _human_audit_dir != "":
		_tick_human_audit(cdt)

# ---------------------------------------------------------------------------
# Backend HTTP Bridge to existing Node.js + Vertex AI Consciousness Server
# ---------------------------------------------------------------------------
func _http_get(path: String, cb: Callable) -> void:
	var req := HTTPRequest.new()
	add_child(req)
	req.request_completed.connect(func(_res: int, code: int, _hdrs: PackedStringArray, body: PackedByteArray):
		req.queue_free()
		if code >= 200 and code < 300:
			var parsed = JSON.parse_string(body.get_string_from_utf8())
			cb.call(true, parsed if parsed is Dictionary else {})
		else:
			cb.call(false, {})
	)
	req.request(API_BASE + path)

func _http_post(path: String, payload: Dictionary, cb: Callable) -> void:
	var req := HTTPRequest.new()
	add_child(req)
	req.request_completed.connect(func(_res: int, code: int, _hdrs: PackedStringArray, body: PackedByteArray):
		req.queue_free()
		if code >= 200 and code < 300:
			var parsed = JSON.parse_string(body.get_string_from_utf8())
			cb.call(true, parsed if parsed is Dictionary else {})
		else:
			cb.call(false, {})
	)
	req.request(API_BASE + path, PackedStringArray(["Content-Type: application/json"]), HTTPClient.METHOD_POST, JSON.stringify(payload))

func _fetch_initial_state() -> void:
	_http_get("/api/whiterun/state", func(ok: bool, data: Dictionary):
		if ok and not data.is_empty():
			current_day = int(data.get("day", 1))
			if data.has("hour"):
				game_hour = fposmod(float(data["hour"]), 24.0)
			if data.get("noticeboardNotes") is Array:
				noticeboard_notes = data["noticeboardNotes"]
			if data.get("doors") is Dictionary:
				for dc in world.door_controllers:
					if data["doors"].has(dc["id"]):
						dc["manual_open"] = bool(data["doors"][dc["id"]])
			if data.get("braziers") is Dictionary:
				for br in world.braziers:
					if data["braziers"].has(br["id"]):
						br["lit"] = bool(data["braziers"][br["id"]])
			if data.get("player") is Dictionary:
				player.hydrate_from_server(data["player"])
			if data.get("objects") is Array:
				obj_mgr.sync_objects(data["objects"])
			if data.get("agents") is Dictionary:
				for a in agents:
					if data["agents"].has(a.id):
						a.hydrate_from_server(data["agents"][a.id], true)
			hud.show_toast("Resumed Whiterun (Godot 4) · " + _format_clock(game_hour))
		world_hydrated = true
		_update_day_night(game_hour, _elapsed)
		_select_agent(selected_agent_id)
	)

func _persist_snapshot() -> void:
	if not world_hydrated:
		return
	# Never overwrite the user's real saved Whiterun state during automated debug/visual audits!
	if _audit_dir != "" or _playtest_dir != "" or _human_audit_dir != "":
		return
	var ag_map: Dictionary = {}
	for a in agents: ag_map[a.id] = a.export_snapshot()
	var d_map: Dictionary = {}
	for dc in world.door_controllers: d_map[dc["id"]] = dc["manual_open"]
	var b_map: Dictionary = {}
	for br in world.braziers: b_map[br["id"]] = br["lit"]
	_http_post("/api/whiterun/snapshot", {
		"day": current_day,
		"hour": game_hour,
		"doors": d_map,
		"braziers": b_map,
		"player": player.export_snapshot(),
		"agents": ag_map,
	}, func(_ok: bool, _d: Dictionary): pass)

func _check_cognitive_queue() -> void:
	if llm_busy:
		return
	for a in agents:
		if a.is_thinking or a.pending_trigger.is_empty():
			continue
		var tt: String = str(a.pending_trigger.get("type", ""))
		if tt == "rem_sleep":
			_trigger_sleep_dream(a)
		elif tt == "dmn_idle":
			_trigger_dmn(a)
		else:
			_wake_conscious_mind(a, str(a.pending_trigger.get("description", "")))
		return

func _wake_conscious_mind(agent: CitizenAgent, trigger_desc: String) -> void:
	if llm_busy or agent.is_thinking:
		return
	llm_busy = true
	agent.is_thinking = true
	agent.cognitive_state = "conscious"
	var heard := agent.pending_speech_in.duplicate()
	agent.pending_trigger = {}
	agent.pending_speech_in = {}
	agent.refresh_eye_viewport()
	await get_tree().process_frame
	var eye_b64 := agent.capture_eye_jpeg_base64()
	_http_post("/api/whiterun/think", {
		"agentId": agent.id,
		"eyeImageBase64": eye_b64,
		"timeLabel": _format_clock(game_hour),
		"district": agent.current_district,
		"drives": agent.drives,
		"emotionalState": agent.emotional_state,
		"workingMemory": agent.working_memory,
		"currentGoal": agent.get_active_goal(),
		"nearbyPeople": agent.describe_nearby_people(agents, player),
		"trigger": trigger_desc,
		"heardSpeech": heard if not heard.is_empty() else null,
	}, func(ok: bool, data: Dictionary):
		agent.is_thinking = false
		agent.cognitive_state = "subconscious"
		llm_busy = false
		if ok and not data.is_empty():
			agent.apply_conscious_decision(data, agents, player)
			if agent.id == selected_agent_id:
				hud.refresh_inspector(agent)
	)

func _trigger_dmn(agent: CitizenAgent) -> void:
	llm_busy = true
	agent.is_thinking = true
	agent.pending_trigger = {}
	_http_post("/api/whiterun/dmn", {
		"agentId": agent.id,
		"timeLabel": _format_clock(game_hour),
		"district": agent.current_district,
		"drives": agent.drives,
		"emotionalState": agent.emotional_state,
	}, func(ok: bool, data: Dictionary):
		agent.is_thinking = false
		llm_busy = false
		if ok and not data.is_empty():
			agent.apply_dmn_rumination(data, agents)
	)

func _trigger_sleep_dream(agent: CitizenAgent) -> void:
	llm_busy = true
	agent.is_thinking = true
	agent.pending_trigger = {}
	_http_post("/api/whiterun/dream", {
		"agentId": agent.id,
		"timeLabel": _format_clock(game_hour),
		"day": current_day,
		"sleepLocation": str(agent.active_step.get("target", "")),
		"emotionalState": agent.emotional_state,
	}, func(ok: bool, data: Dictionary):
		agent.is_thinking = false
		llm_busy = false
		if ok and not data.is_empty():
			agent.apply_sleep_dream(data)
	)

func _handle_work_complete(agent: CitizenAgent, target: String) -> void:
	_http_post("/api/whiterun/work_complete", {
		"agentId": agent.id, "target": target, "timeLabel": _format_clock(game_hour), "hunger": agent.drives["hunger"], "sleepiness": agent.drives["sleepiness"]
	}, func(ok: bool, data: Dictionary):
		if ok:
			if data.has("gold"): agent.gold = int(data["gold"])
			if data.has("collapsed"): agent.collapsed = bool(data["collapsed"])
			if data.get("debts") is Dictionary: agent.debts = (data["debts"] as Dictionary).duplicate()
			if data.get("inventory") is Array: agent.inventory = data["inventory"]
			if data.has("hungerRestored") and float(data["hungerRestored"]) > 0.0:
				agent.drives["hunger"] = maxf(0.0, agent.drives["hunger"] - float(data["hungerRestored"]))
			if data.has("logMsg"): hud.show_toast("⚒ " + str(data["logMsg"]))
	)

func _handle_chest_interact(agent: CitizenAgent) -> void:
	_http_post("/api/whiterun/chest_interact", { "agentId": agent.id, "timeLabel": _format_clock(game_hour) }, func(ok: bool, data: Dictionary):
		if ok and data.has("logMsg"): hud.show_toast("📦 " + str(data["logMsg"]))
	)

func _handle_door_crossed(visitor: CitizenAgent, door_ctrl: Dictionary) -> void:
	for other in agents:
		if other.id == visitor.id or other.is_sleeping(): continue
		if other.global_position.distance_to(door_ctrl["inside_pos"]) < 8.5:
			other.face_pos = visitor.global_position
			other.has_face_pos = true

func _on_dragon_roar() -> void:
	for a in agents:
		if not a.is_sleeping():
			a.face_pos = world.get_dragon_position()
			a.has_face_pos = true

func _on_dialog_closed() -> void:
	if player != null and player.talking_to_agent != null:
		player.talking_to_agent.end_player_conversation()
		player.talking_to_agent = null

func _on_player_speak_submitted(agent_id: String, text: String) -> void:
	var ag := _get_agent(agent_id)
	if ag == null:
		return
	player.speak(text, ag)
	ag.begin_player_conversation(player.global_position)
	ag.is_thinking = true
	ag.refresh_eye_viewport()
	await get_tree().process_frame
	var eye_b64 := ag.capture_eye_jpeg_base64()
	_http_post("/api/whiterun/player_speak", {
		"targetAgentId": ag.id,
		"playerText": text,
		"timeLabel": _format_clock(game_hour),
		"hour": game_hour,
		"day": current_day,
		"district": ag.current_district,
		"drives": ag.drives,
		"emotionalState": ag.emotional_state,
		"nearbyPeople": ag.describe_nearby_people(agents, player),
		"eyeImageBase64": eye_b64,
		"playerGold": player.gold,
		"playerInventory": player.inventory,
	}, func(ok: bool, data: Dictionary):
		ag.is_thinking = false
		if ok and not data.is_empty():
			ag.apply_conscious_decision(data, agents, player)
			if data.get("player") is Dictionary:
				var pdata: Dictionary = data["player"]
				if pdata.has("gold"): player.gold = int(pdata["gold"])
				if pdata.get("inventory") is Array: player.inventory = (pdata["inventory"] as Array).duplicate()
			var reply: String = str(data.get("speech", "")).strip_edges()
			if reply == "":
				reply = str(data.get("sanna_thought", "Hmm... let me gather my thoughts.")).strip_edges()
			hud.update_dialog_reply(ag.display_name, reply)
			hud.refresh_inspector(ag)
		else:
			hud.update_dialog_reply(ag.display_name, "[i](Could not reach Whiterun cognitive server on localhost:3000)[/i]")
			hud.show_toast("⚠ Failed to reach cognitive server for %s" % ag.display_name)
	)

func _save_screenshot(path: String) -> void:
	var img := get_viewport().get_texture().get_image()
	if img != null:
		img.save_png(path)

func _position_cam_at_node_fullbody(target_node: Node3D, dist: float = 2.6, height: float = 1.15, yaw_offset: float = 0.35) -> void:
	active_cam_mode = "audit_fixed"
	var p := target_node.global_position
	var y := target_node.rotation.y + yaw_offset
	var cam_pos := p + Vector3(sin(y) * dist, height, cos(y) * dist)
	var look_pt := p + Vector3(0.0, 1.05, 0.0)
	main_cam.global_position = cam_pos
	orbit_target = look_pt
	main_cam.look_at(look_pt, Vector3.UP)

func _tick_visual_audit(dt: float) -> void:
	_audit_timer += dt
	match _audit_step:
		0:
			if _audit_timer > 2.2 and world_hydrated:
				_audit_step = 1; _audit_timer = 0.0
				game_hour = 11.2  # Bright crisp Nordic midday sun for honest material inspection!
				_update_day_night(game_hour, _elapsed)
				var sel := _get_agent("ulfrik")
				if sel != null: sel.refresh_eye_viewport()
				hud.refresh_roster(agents, selected_agent_id, noticeboard_notes)
				hud.refresh_inspector(sel)
				_set_camera_preset("hero")
		1:
			if _audit_timer > 0.6:
				_save_screenshot(_audit_dir.path_join("skyrim_01_hero_vista.png"))
				hud.set_hud_visible(false)
				# Close-up of Grounded Dragon Perched on Word Wall Altar!
				active_cam_mode = "audit_fixed"
				var dp := world.dragon_perch_pos
				main_cam.global_position = dp + Vector3(11.5, 5.2, 13.5)
				main_cam.look_at(dp + Vector3(0.0, 2.2, 0.0), Vector3.UP)
				_audit_step = 2; _audit_timer = 0.0
		2:
			if _audit_timer > 0.5:
				_save_screenshot(_audit_dir.path_join("skyrim_02_dragon_lair_perched.png"))
				# Capture All 7 Medieval Skyrim Citizens cleanly unobstructed in sunlit Market Plaza!
				var a := _get_agent("balgruuf")
				if a != null:
					a.global_position = Vector3(-4.0, 3.08, 3.0)
					a.rotation.y = 0.0
					a.play_animation("Idle", 0.0)
					_position_cam_at_node_fullbody(a, 2.45, 1.12, 0.22)
				_audit_step = 3; _audit_timer = 0.0
		3:
			if _audit_timer > 0.45:
				_save_screenshot(_audit_dir.path_join("skyrim_03_balgruuf.png"))
				var a := _get_agent("alden")
				if a != null:
					a.global_position = Vector3(-2.0, 3.08, 3.0)
					a.rotation.y = 0.0
					a.play_animation("Idle", 0.0)
					_position_cam_at_node_fullbody(a, 2.45, 1.12, -0.24)
				_audit_step = 4; _audit_timer = 0.0
		4:
			if _audit_timer > 0.45:
				_save_screenshot(_audit_dir.path_join("skyrim_04_alden.png"))
				var a := _get_agent("ulfrik")
				if a != null:
					a.global_position = Vector3(0.0, 3.08, 3.0)
					a.rotation.y = 0.0
					a.play_animation("Idle", 0.0)
					_position_cam_at_node_fullbody(a, 2.45, 1.12, 0.22)
				_audit_step = 5; _audit_timer = 0.0
		5:
			if _audit_timer > 0.45:
				_save_screenshot(_audit_dir.path_join("skyrim_05_ulfrik.png"))
				var a := _get_agent("astrid")
				if a != null:
					a.global_position = Vector3(2.0, 3.08, 3.0)
					a.rotation.y = 0.0
					a.play_animation("Idle", 0.0)
					_position_cam_at_node_fullbody(a, 2.35, 1.08, 0.22)
				_audit_step = 6; _audit_timer = 0.0
		6:
			if _audit_timer > 0.45:
				_save_screenshot(_audit_dir.path_join("skyrim_06_astrid.png"))
				var a := _get_agent("freya")
				if a != null:
					a.global_position = Vector3(4.0, 3.08, 3.0)
					a.rotation.y = 0.0
					a.play_animation("Idle", 0.0)
					_position_cam_at_node_fullbody(a, 2.35, 1.08, -0.22)
				_audit_step = 7; _audit_timer = 0.0
		7:
			if _audit_timer > 0.45:
				_save_screenshot(_audit_dir.path_join("skyrim_07_freya.png"))
				var a := _get_agent("soren")
				if a != null:
					a.play_animation("Idle", 0.0)
					a.global_position = Vector3(-6.0, 3.08, 3.0)
					a.rotation.y = 0.0
					_position_cam_at_node_fullbody(a, 2.45, 1.12, 0.22)
				_audit_step = 8; _audit_timer = 0.0
		8:
			if _audit_timer > 0.45:
				_save_screenshot(_audit_dir.path_join("skyrim_08_soren.png"))
				player.play_animation("Idle", 0.0)
				_position_cam_at_node_fullbody(player, 2.5, 1.15, 0.32)
				_audit_step = 9; _audit_timer = 0.0
		9:
			if _audit_timer > 0.45:
				_save_screenshot(_audit_dir.path_join("skyrim_09_traveler.png"))
				# Shot 10: Market Square with Volumetric Fire Braziers + HUD!
				hud.set_hud_visible(true)
				_set_camera_preset("market")
				_audit_step = 10; _audit_timer = 0.0
		10:
			if _audit_timer > 0.6:
				_save_screenshot(_audit_dir.path_join("skyrim_10_market_hud.png"))
				# Prepare 30-frame consecutive Walking Video Capture of Alden walking straight across Market cobblestones!
				hud.set_hud_visible(false)
				sim_running = true
				_walk_agent = _get_agent("alden")
				if _walk_agent != null:
					_walk_agent.global_position = Vector3(0.0, 3.12, 8.5)
					_walk_agent.rotation.y = PI
					_walk_agent.step_phase = "moving"
					_walk_agent.active_step = { "action": "goto_and_use", "target": "sacred_tree_plaza", "duration_sec": 20 }
					_walk_agent.path_queue = [Vector3(0.0, 3.05, -12.0)]
					_walk_agent.play_animation("Walk", 0.0)
				# Also trigger Dragon takeoff so we capture soaring flight right after!
				world.trigger_dragon_flight()
				_walk_frame = 0
				_audit_step = 11; _audit_timer = 0.0
		11:
			# Track walking citizen smoothly from side/3-quarter low camera & capture 30 consecutive frames @ 0.08s!
			if _walk_agent != null:
				active_cam_mode = "audit_fixed"
				var wp := _walk_agent.global_position
				# Side-front 3/4 tracking camera showing full body, boots on cobbles, knees, arms & hands!
				main_cam.global_position = wp + Vector3(2.85, 1.18, -1.55)
				main_cam.look_at(wp + Vector3(0.0, 0.96, 0.0), Vector3.UP)
			if _audit_timer >= 0.08:
				_audit_timer = 0.0
				_save_screenshot(_audit_dir.path_join("walk_%03d.png" % _walk_frame))
				_walk_frame += 1
				if _walk_frame >= 30:
					_audit_step = 12; _audit_timer = 0.0
		12:
			# Wait briefly until Dragon is soaring high over Whiterun, then capture Dragon-in-Flight shot!
			active_cam_mode = "audit_fixed"
			var dp := world.get_dragon_position()
			main_cam.global_position = dp + Vector3(18.0, 4.0, 22.0)
			main_cam.look_at(dp, Vector3.UP)
			if _audit_timer > 4.2:
				_save_screenshot(_audit_dir.path_join("skyrim_11_dragon_soaring.png"))
				print("[AUDIT] All 11 Skyrim stills + 30 consecutive walking video frames saved!")
				get_tree().quit(0)

func _tick_traveler_playtest(dt: float) -> void:
	_pt_timer += dt
	match _pt_step:
		0:
			if _pt_timer > 1.8 and world_hydrated:
				_pt_step = 1; _pt_timer = 0.0
				game_hour = 11.5
				_update_day_night(game_hour, _elapsed)
				# Place Traveler at the foot of the Whiterun City Entrance Stairs (approach_mid)!
				player.global_position = Vector3(0.0, 0.88, 24.4)
				player.rotation.y = PI
				player.cam_yaw = PI
				player.cam_pitch = -0.18
				# Simulate user clicking the Play [P] HUD button (exact flow that triggered Space focus bug!)
				hud.play_btn.pressed.emit()
				print("[PLAYTEST] Entered Play Mode: active=%s cam=%s pos=%s" % [player.active, get_viewport().get_camera_3d().name, player.global_position])
		1:
			if _pt_timer > 0.6:
				_save_screenshot(_playtest_dir.path_join("01_stairs_bottom_playmode.png"))
				# Dispatch a REAL Space key InputEvent (verifies UI button focus does NOT exit Play Mode!)
				var ev := InputEventKey.new()
				ev.keycode = KEY_SPACE
				ev.pressed = true
				Input.parse_input_event(ev)
				player.virtual_keys[KEY_SPACE] = true
				_pt_max_jump_y = player.global_position.y
				_pt_step = 2; _pt_timer = 0.0
		2:
			_pt_max_jump_y = maxf(_pt_max_jump_y, player.global_position.y)
			if _pt_timer > 0.12:
				player.virtual_keys[KEY_SPACE] = false
				var ev_up := InputEventKey.new()
				ev_up.keycode = KEY_SPACE
				ev_up.pressed = false
				Input.parse_input_event(ev_up)
			if _pt_timer > 0.24 and _pt_frame == 0:
				_pt_frame = 1
				_save_screenshot(_playtest_dir.path_join("02_mid_jump_playmode.png"))
				var cam_now := get_viewport().get_camera_3d()
				print("[PLAYTEST] Mid-Jump Check: active=%s cam=%s is_3p=%s max_y=%.3f (start_y=0.88)" % [player.active, cam_now.name if cam_now else "null", cam_now == player.third_person_cam, _pt_max_jump_y])
			if _pt_timer > 0.85:
				# Now HOLD W and walk straight UP the City Entrance Stairs into Whiterun Market Square!
				player.virtual_keys[KEY_W] = true
				_pt_log_accum = 0.0
				_pt_frame = 0
				_pt_step = 3; _pt_timer = 0.0
		3:
			_pt_log_accum += dt
			if _pt_log_accum >= 0.55:
				_pt_log_accum = 0.0
				print("[PLAYTEST] Climbing Stairs t=%.2fs pos=(%.2f, %.2f, %.2f) on_floor=%s anim=%s" % [_pt_timer, player.global_position.x, player.global_position.y, player.global_position.z, player.is_on_floor(), player.current_anim])
			if player.global_position.z <= 19.2 and _pt_frame == 0:
				_pt_frame = 1
				_save_screenshot(_playtest_dir.path_join("03_stairs_midway.png"))
			if player.global_position.z <= 14.0 and _pt_frame == 1:
				_pt_frame = 2
				_save_screenshot(_playtest_dir.path_join("04_stairs_top_gate.png"))
			if player.global_position.z <= 9.0 or _pt_timer > 12.0:
				player.virtual_keys[KEY_W] = false
				_save_screenshot(_playtest_dir.path_join("05_inside_whiterun.png"))
				print("[PLAYTEST] Finished Stair Climb: final_pos=(%.2f, %.2f, %.2f) elapsed=%.2fs" % [player.global_position.x, player.global_position.y, player.global_position.z, _pt_timer])
				# Switch to close-up inspection of Traveler hands/thumb & smooth walking frames!
				hud.set_hud_visible(false)
				player.active = false
				main_cam.make_current()
				active_cam_mode = "audit_fixed"
				player.global_position = Vector3(0.0, 3.06, 4.0)
				player.rotation.y = 0.0
				player.play_animation("Idle", 0.0)
				_pt_step = 4; _pt_timer = 0.0
		4:
			# Macro close-up of right & left hands + thumbs in Idle!
			var p := player.global_position
			main_cam.global_position = p + Vector3(0.45, 0.94, 0.62)
			main_cam.look_at(p + Vector3(0.24, 0.88, 0.06), Vector3.UP)
			if _pt_timer > 0.45:
				_save_screenshot(_playtest_dir.path_join("06_hand_thumb_closeup.png"))
				# Now capture 12 smooth walking frames of Traveler walking straight across Market Square!
				player.global_position = Vector3(0.0, 3.06, 7.5)
				player.rotation.y = PI
				player.cam_yaw = PI
				player.active = true
				player.virtual_keys[KEY_W] = true
				_pt_frame = 0
				_pt_step = 5; _pt_timer = 0.0
		5:
			var wp := player.global_position
			main_cam.make_current()
			main_cam.global_position = wp + Vector3(2.35, 1.16, -1.35)
			main_cam.look_at(wp + Vector3(0.0, 0.98, 0.0), Vector3.UP)
			if _pt_timer >= 0.09:
				_pt_timer = 0.0
				_save_screenshot(_playtest_dir.path_join("walk_smooth_%02d.png" % _pt_frame))
				_pt_frame += 1
				if _pt_frame >= 14:
					player.virtual_keys[KEY_W] = false
					print("[PLAYTEST] ALL TRAVELER PLAYTEST CHECKS & SMOOTH-WALK CAPTURES COMPLETE!")
					get_tree().quit(0)

func _tick_human_audit(dt: float) -> void:
	_ha_timer += dt
	var jarl := _get_agent("balgruuf")
	match _ha_step:
		0:
			if _ha_timer > 1.8 and world_hydrated:
				_ha_step = 1; _ha_timer = 0.0
				game_hour = 11.4
				_update_day_night(game_hour, _elapsed)
				hud.set_hud_visible(false)
				active_cam_mode = "audit_fixed"
				main_cam.make_current()
				# Place Traveler cleanly on sunlit Market Square cobblestones & park NPCs politely aside for solo shots!
				player.active = false
				player.global_position = Vector3(0.0, 3.04, 5.2)
				player.rotation.y = 0.0
				player.play_animation("Idle", 0.0)
				for idx_a in range(agents.size()):
					agents[idx_a].global_position = Vector3(-9.0 + idx_a * 1.4, 3.04, -2.5)
					agents[idx_a].rotation.y = 0.0
					agents[idx_a].play_animation("Idle", 0.0)
		1:
			# 01: Idle Front Full Body
			var p := player.global_position
			main_cam.global_position = p + Vector3(0.0, 1.05, 2.55)
			main_cam.look_at(p + Vector3(0.0, 0.96, 0.0), Vector3.UP)
			if _ha_timer > 0.55:
				_save_screenshot(_human_audit_dir.path_join("01_idle_front_full.png"))
				_ha_step = 2; _ha_timer = 0.0
		2:
			# 02: Idle Side Profile Full Body (checks arm drape, elbow angle & palm orientation!)
			var p := player.global_position
			main_cam.global_position = p + Vector3(2.40, 1.05, 0.35)
			main_cam.look_at(p + Vector3(0.0, 0.96, 0.0), Vector3.UP)
			if _ha_timer > 0.45:
				_save_screenshot(_human_audit_dir.path_join("02_idle_side_full.png"))
				_ha_step = 3; _ha_timer = 0.0
		3:
			# 03: Idle Macro Hand & Thumb Front-3/4 Close-up
			var p := player.global_position
			main_cam.global_position = p + Vector3(0.42, 0.92, 0.72)
			main_cam.look_at(p + Vector3(0.18, 0.84, 0.05), Vector3.UP)
			if _ha_timer > 0.45:
				_save_screenshot(_human_audit_dir.path_join("03_idle_hands_front.png"))
				_ha_step = 4; _ha_timer = 0.0
		4:
			# 04: Idle Macro Hand Side-Profile Close-up
			var p := player.global_position
			main_cam.global_position = p + Vector3(0.82, 0.88, 0.14)
			main_cam.look_at(p + Vector3(0.22, 0.84, 0.02), Vector3.UP)
			if _ha_timer > 0.45:
				_save_screenshot(_human_audit_dir.path_join("04_idle_hands_side.png"))
				# Switch to Jump pose!
				player.play_animation("Jump", 0.0)
				_ha_step = 5; _ha_timer = 0.0
		5:
			# 05: Athletic Jump Pose Side-3/4
			var p := player.global_position
			main_cam.global_position = p + Vector3(2.15, 1.08, 1.55)
			main_cam.look_at(p + Vector3(0.0, 0.96, 0.0), Vector3.UP)
			if _ha_timer > 0.40:
				_save_screenshot(_human_audit_dir.path_join("05_jump_pose.png"))
				player.play_animation("Sit", 0.0)
				_ha_step = 6; _ha_timer = 0.0
		6:
			# 06: Sit Pose Side-3/4
			var p := player.global_position
			main_cam.global_position = p + Vector3(1.95, 0.95, 1.45)
			main_cam.look_at(p + Vector3(0.0, 0.72, 0.0), Vector3.UP)
			if _ha_timer > 0.40:
				_save_screenshot(_human_audit_dir.path_join("06_sit_pose.png"))
				# Now test REAL live conversation with Jarl Balgruuf + Talk gesture!
				if jarl != null:
					jarl.global_position = Vector3(0.0, 3.04, 2.2)
					jarl.rotation.y = 0.0
					player.global_position = Vector3(0.0, 3.04, 4.0)
					player.rotation.y = PI
					player.cam_yaw = PI
					hud.set_hud_visible(true)
					hud.open_dialog(jarl)
					_on_player_speak_submitted("balgruuf", "Hail Jarl Balgruuf! How fares Whiterun today?")
				_ha_step = 7; _ha_timer = 0.0
		7:
			# Wait up to 6.5s for Jarl Balgruuf's real Vertex AI spoken response!
			if jarl != null:
				var mid := (player.global_position + jarl.global_position) * 0.5
				main_cam.global_position = mid + Vector3(2.25, 1.38, 1.75)
				main_cam.look_at(jarl.global_position + Vector3(0.0, 1.25, 0.0), Vector3.UP)
			var got_reply := (jarl != null and jarl.last_speech != "" and not jarl.is_thinking and _ha_timer > 1.0)
			if got_reply or _ha_timer > 7.0:
				print("[HUMAN_AUDIT] Jarl Dialog Test: speech='%s'" % (jarl.last_speech if jarl else "null"))
				_save_screenshot(_human_audit_dir.path_join("07_jarl_live_dialog.png"))
				hud.close_dialog()
				hud.set_hud_visible(false)
				# Clear speech timers so lineup & walk frames are crystal clear!
				player.speech_timer = 0.0
				for a in agents: a.speech_timer = 0.0
				# Line up all 7 characters cleanly unobstructed in front of the Market Well!
				var xs := [-5.1, -3.4, -1.7, 0.0, 1.7, 3.4, 5.1]
				var lineup: Array = [player] + agents
				for i in range(min(lineup.size(), xs.size())):
					var c = lineup[i]
					c.global_position = Vector3(xs[i], 3.04, 5.6)
					c.rotation.y = 0.0
					c.play_animation("Idle", 0.0)
				_ha_step = 8; _ha_timer = 0.0
		8:
			# 08: Showcase all 3 brand-new normal conversational gestures (Talk, TalkCalm, TalkEmphatic) + test Jarl resuming daily life after closing dialog!
			if jarl != null:
				jarl.global_position = Vector3(-2.0, 3.04, 5.2)
				jarl.rotation.y = 0.0
				jarl.play_animation("Talk", 0.0)
			var u := _get_agent("ulfrik")
			if u != null:
				u.global_position = Vector3(0.0, 3.04, 5.2)
				u.rotation.y = 0.0
				u.play_animation("TalkCalm", 0.0)
			var a := _get_agent("astrid")
			if a != null:
				a.global_position = Vector3(2.0, 3.04, 5.2)
				a.rotation.y = 0.0
				a.play_animation("TalkEmphatic", 0.0)
			main_cam.global_position = Vector3(0.0, 4.35, 9.6)
			main_cam.look_at(Vector3(0.0, 4.08, 5.2), Vector3.UP)
			if _ha_timer > 0.75:
				_save_screenshot(_human_audit_dir.path_join("08_three_natural_talk_gestures.png"))
				# Now test REAL post-chat resume: give Jarl a business goal, close dialog (like clicking X Leave), turn sim_running ON, verify he walks back to work!
				if jarl != null:
					jarl.global_position = Vector3(0.0, 3.04, 4.0)
					jarl.primary_goal = { "summary": "Return to Dragonsreach throne", "steps": [{ "action": "goto_and_use", "target": "jarl_throne", "duration_sec": 20 }], "status": "active" }
					jarl.active_step = {}
					jarl.step_phase = "idle"
					player.talking_to_agent = jarl
					jarl.begin_player_conversation(player.global_position)
					hud.open_dialog(jarl)
					hud.close_dialog()  # Simulates clicking [X Leave] button!
					sim_running = true
				_ha_step = 9; _ha_timer = 0.0
		9:
			if jarl != null:
				main_cam.global_position = jarl.global_position + Vector3(2.8, 1.8, 3.2)
				main_cam.look_at(jarl.global_position + Vector3(0.0, 1.0, 0.0), Vector3.UP)
			if _ha_timer > 3.6:
				var moved_d := jarl.global_position.distance_to(Vector3(0.0, 3.04, 4.0)) if jarl else 0.0
				print("[HUMAN_AUDIT] Post-Chat Resume Check: talking_to_player=%s anim=%s phase=%s moved=%.2fm pos=%s" % [jarl.talking_to_player if jarl else true, jarl.current_anim if jarl else "", jarl.step_phase if jarl else "", moved_d, jarl.global_position if jarl else Vector3.ZERO])
				_save_screenshot(_human_audit_dir.path_join("09_jarl_resumed_walking.png"))
				print("[HUMAN_AUDIT] ALL TALK GESTURE & POST-CHAT RESUME CHECKS COMPLETE!")
				get_tree().quit(0)
