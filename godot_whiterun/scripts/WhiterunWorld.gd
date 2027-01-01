class_name WhiterunWorld
extends Node3D

## Loads Whiterun 3D architecture, Mountaintop Dragon & Word Wall Lair, generates native Godot
## StaticBody3D trimesh physics colliders (walkable terrain/floors + solid walls/furniture),
## applies Skyrim triplanar landscape & animated river water shaders, populates feathered
## Nordic spruce forests / Gildergreen blossoms / granite boulders / alpine ferns via MultiMesh,
## drives hinged doors, volumetric GPUParticles3D fire braziers, drifting petals, forge sparks,
## and a solidly grounded Skyrim Dragon with periodic soaring flights over Whiterun.

var world_root: Node3D = null
var lair_root: Node3D = null
var dragon_root: Node3D = null
var dragon_anim: AnimationPlayer = null

var door_controllers: Array[Dictionary] = []
var braziers: Array[Dictionary] = []
var indoor_lights: Array[Dictionary] = []
var window_mats: Array[StandardMaterial3D] = []
var bed_colliders: Array[Dictionary] = []
var bed_nodes: Dictionary = {}  # agent_id -> { pos, yaw, sit_pos, sit_yaw, bedside_pos, aabb }

var petals: Array[Dictionary] = []
var sparks: Array[Dictionary] = []

# Grounded Dragon Autonomous State Machine ('perched' | 'roaring' | 'taking_off' | 'soaring' | 'landing')
var dragon_state: String = "perched"
var dragon_timer: float = 0.0
var dragon_phase_t: float = 0.0
var dragon_perch_pos: Vector3 = Vector3(16.0, 26.62, -93.2)
var dragon_perch_yaw: float = PI  # Blender +Y -> glTF -Z; PI faces +Z (South toward Whiterun!)
var dragon_current_anim: String = ""
var _dragon_takeoff_start: Vector3 = Vector3.ZERO
var _dragon_land_start: Vector3 = Vector3.ZERO
var on_dragon_roar: Callable

var pbr_mats: Dictionary = {}
var _nature_populated: bool = false

static func load_glb(res_path: String) -> Node3D:
	if ResourceLoader.exists(res_path):
		var packed = ResourceLoader.load(res_path)
		if packed is PackedScene:
			return packed.instantiate() as Node3D
	var abs_path := ProjectSettings.globalize_path(res_path)
	if not FileAccess.file_exists(abs_path):
		push_error("[WhiterunWorld] Missing GLB: " + res_path)
		return null
	var doc := GLTFDocument.new()
	var state := GLTFState.new()
	var err := doc.append_from_file(abs_path, state)
	if err != OK:
		push_error("[WhiterunWorld] GLTF load error %d for %s" % [err, res_path])
		return null
	return doc.generate_scene(state) as Node3D

func build_world(nav: NavGraph) -> void:
	world_root = load_glb("res://assets/models/whiterun_world.glb")
	if world_root != null:
		world_root.name = "WhiterunArchitecture"
		add_child(world_root)
		_process_world_meshes(world_root)
		_setup_doors(nav)
		_extract_beds(nav)
		_setup_indoor_lights()
		_spawn_petals_and_sparks()

	# Mountaintop Dragon Lair (Word Wall Sanctuary)
	lair_root = load_glb("res://assets/models/dragon_lair.glb")
	if lair_root != null:
		lair_root.name = "DragonLair"
		lair_root.position = Vector3(16.0, 25.4, -94.0)
		add_child(lair_root)
		_upgrade_lair_materials_and_measure_perch(lair_root)

	# Grounded Ancient Skyrim Nordic Dragon (seated 0.000m flush on Lair_PerchAltar!)
	dragon_root = load_glb("res://assets/models/dragon.glb")
	if dragon_root != null:
		dragon_root.name = "WhiterunDragon"
		dragon_root.position = dragon_perch_pos
		dragon_root.rotation = Vector3(0.0, dragon_perch_yaw, 0.0)
		dragon_root.scale = Vector3(1.12, 1.12, 1.12)
		add_child(dragon_root)
		dragon_anim = _find_anim_player(dragon_root)
		if dragon_anim != null:
			for nm in dragon_anim.get_animation_list():
				var a := dragon_anim.get_animation(nm)
				if a != null:
					a.loop_mode = Animation.LOOP_LINEAR
			_play_dragon_anim("Perched_Idle", 0.0)

	# Populate feathered Skyrim Nordic spruces, Gildergreen blossoms, boulders & ferns once physics space is ready!
	call_deferred("_populate_skyrim_nature")

func _upgrade_lair_materials_and_measure_perch(lair: Node3D) -> void:
	var mat_stone := _make_pbr("stone_wall", 0.26, Color(0.68, 0.67, 0.66), 0.90)
	var mat_cliff := _make_pbr("cliff_rock", 0.16, Color(0.62, 0.62, 0.64), 0.94)
	var mat_scorched := _make_pbr("cliff_rock", 0.24, Color(0.32, 0.30, 0.30), 0.95)
	var all_m: Array[MeshInstance3D] = []
	_collect_meshes(lair, all_m)
	for mi in all_m:
		var nm := mi.name
		if "Plinth" in nm or "RimRock" in nm:
			mi.material_override = mat_cliff
		elif "ScorchedNest" in nm:
			mi.material_override = mat_scorched
		elif "WordWall_Slab" in nm or "OuterStep" in nm or "InnerDeck" in nm or "PerchAltar" in nm or "ColBase" in nm or "ColShaft" in nm or "ColCap" in nm or "Pedestal" in nm:
			mi.material_override = mat_stone
		if "PerchAltar" in nm and mi.mesh != null:
			var aabb := mi.global_transform * mi.get_aabb()
			var ctr := aabb.get_center()
			# Exact millimeter-flush top surface of Lair_PerchAltar!
			dragon_perch_pos = Vector3(ctr.x, aabb.position.y + aabb.size.y - 0.01, ctr.z)

func _play_dragon_anim(anim_name: String, blend: float = 0.35) -> void:
	if dragon_anim == null:
		return
	var target := anim_name
	if not dragon_anim.has_animation(target):
		if dragon_anim.has_animation("Perched_Idle"):
			target = "Perched_Idle"
		elif dragon_anim.get_animation_list().size() > 0:
			target = dragon_anim.get_animation_list()[0]
		else:
			return
	if dragon_current_anim == target:
		return
	dragon_anim.play(target, blend)
	dragon_current_anim = target

func _find_anim_player(n: Node) -> AnimationPlayer:
	if n is AnimationPlayer:
		return n as AnimationPlayer
	for ch in n.get_children():
		var found := _find_anim_player(ch)
		if found != null:
			return found
	return null

func _load_tex(path: String) -> Texture2D:
	if ResourceLoader.exists(path):
		var t = ResourceLoader.load(path)
		if t is Texture2D:
			return t
	var abs_p := ProjectSettings.globalize_path(path)
	if FileAccess.file_exists(abs_p):
		var img := Image.load_from_file(abs_p)
		if img != null and not img.is_empty():
			img.generate_mipmaps()
			return ImageTexture.create_from_image(img)
	return null

func _make_pbr(folder: String, scale_uv: float, tint: Color = Color.WHITE, rough_scale: float = 1.0, triplanar: bool = true) -> StandardMaterial3D:
	var key := "%s_%.2f_%s" % [folder, scale_uv, tint.to_html()]
	if pbr_mats.has(key):
		return pbr_mats[key]
	var mat := StandardMaterial3D.new()
	mat.albedo_color = tint
	mat.roughness = rough_scale
	mat.uv1_triplanar = triplanar
	mat.uv1_world_triplanar = triplanar
	mat.uv1_scale = Vector3(scale_uv, scale_uv, scale_uv)
	var base := "res://assets/textures/pbr/" + folder
	var diff := _load_tex(base + "/diff.jpg")
	if diff != null:
		mat.albedo_texture = diff
	var nor := _load_tex(base + "/nor.jpg")
	if nor != null:
		mat.normal_enabled = true
		mat.normal_texture = nor
		mat.normal_scale = 1.15
	var rgh := _load_tex(base + "/rough.jpg")
	if rgh != null:
		mat.roughness_texture = rgh
	pbr_mats[key] = mat
	return mat

func _make_skyrim_terrain_mat() -> Material:
	var sh_path := "res://shaders/skyrim_terrain.gdshader"
	if ResourceLoader.exists(sh_path):
		var sh := ResourceLoader.load(sh_path) as Shader
		if sh != null:
			var sm := ShaderMaterial.new()
			sm.shader = sh
			sm.set_shader_parameter("grass_diff", _load_tex("res://assets/textures/pbr/tundra_grass/diff.jpg"))
			sm.set_shader_parameter("grass_nor", _load_tex("res://assets/textures/pbr/tundra_grass/nor.jpg"))
			sm.set_shader_parameter("grass_rough", _load_tex("res://assets/textures/pbr/tundra_grass/rough.jpg"))
			sm.set_shader_parameter("cliff_diff", _load_tex("res://assets/textures/pbr/cliff_rock/diff.jpg"))
			sm.set_shader_parameter("cliff_nor", _load_tex("res://assets/textures/pbr/cliff_rock/nor.jpg"))
			sm.set_shader_parameter("cliff_rough", _load_tex("res://assets/textures/pbr/cliff_rock/rough.jpg"))
			return sm
	return _make_pbr("tundra_grass", 0.16, Color(0.84, 0.86, 0.72), 0.96)

func _make_skyrim_water_mat() -> Material:
	var sh_path := "res://shaders/skyrim_water.gdshader"
	if ResourceLoader.exists(sh_path):
		var sh := ResourceLoader.load(sh_path) as Shader
		if sh != null:
			var sm := ShaderMaterial.new()
			sm.shader = sh
			return sm
	var mat := StandardMaterial3D.new()
	mat.albedo_color = Color(0.14, 0.34, 0.44, 0.86)
	mat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	mat.roughness = 0.08
	mat.metallic = 0.25
	return mat

func _make_brazier_fire_particles(bpos: Vector3) -> GPUParticles3D:
	var gp := GPUParticles3D.new()
	gp.position = bpos - Vector3(0.0, 0.14, 0.0)
	gp.amount = 22
	gp.lifetime = 0.65
	gp.preprocess = 0.5
	gp.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF

	var pm := ParticleProcessMaterial.new()
	pm.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	pm.emission_sphere_radius = 0.16
	pm.direction = Vector3(0.0, 1.0, 0.0)
	pm.spread = 18.0
	pm.initial_velocity_min = 0.45
	pm.initial_velocity_max = 1.05
	pm.gravity = Vector3(0.0, 0.45, 0.0)
	pm.scale_min = 0.14
	pm.scale_max = 0.34

	var grad := Gradient.new()
	grad.offsets = PackedFloat32Array([0.0, 0.38, 0.78, 1.0])
	grad.colors = PackedColorArray([
		Color(1.0, 0.92, 0.45, 0.95),
		Color(1.0, 0.48, 0.10, 0.85),
		Color(0.68, 0.16, 0.04, 0.45),
		Color(0.18, 0.06, 0.02, 0.0),
	])
	var gtex := GradientTexture1D.new()
	gtex.gradient = grad
	pm.color_ramp = gtex
	gp.process_material = pm

	var qm := QuadMesh.new()
	qm.size = Vector2(0.36, 0.44)
	# Smooth radial circular fire alpha texture -> organic wispy Skyrim fire (ZERO blocky square quads!)
	var rtex := GradientTexture2D.new()
	rtex.width = 64
	rtex.height = 64
	rtex.fill = GradientTexture2D.FILL_RADIAL
	rtex.fill_from = Vector2(0.5, 0.52)
	rtex.fill_to = Vector2(0.5, 0.02)
	var rgrad := Gradient.new()
	rgrad.offsets = PackedFloat32Array([0.0, 0.35, 0.72, 1.0])
	rgrad.colors = PackedColorArray([
		Color(1.0, 0.98, 0.85, 1.0),
		Color(1.0, 0.72, 0.32, 0.78),
		Color(0.85, 0.30, 0.08, 0.28),
		Color(0.20, 0.05, 0.01, 0.0),
	])
	rtex.gradient = rgrad

	var fmat := StandardMaterial3D.new()
	fmat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	fmat.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	fmat.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	fmat.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	fmat.vertex_color_use_as_albedo = true
	fmat.albedo_texture = rtex
	fmat.albedo_color = Color(1.0, 0.86, 0.62, 1.0)
	qm.material = fmat
	gp.draw_pass_1 = qm
	return gp

func _process_world_meshes(root: Node3D) -> void:
	var walkable_re := RegEx.new()
	walkable_re.compile("(?i)(Terrain|Plaza|Cobble|Deck|InteriorFloor|Step|Stair|Ramp|Road|Bridge_Deck|Pier_Deck|Dais|Plinth|Foundation|RoyalCarpet|Tavern_Rug|Temple_Carpet|_Rug|Stables_Floor|Keep_PorchBase|Keep_ThroneStep|MeadHall_EntryStep|MeadHall_Base)")
	var non_block_re := RegEx.new()
	non_block_re.compile("(?i)(GrassTuft|Wildflower|Petal|Spark|Window|Flame|Fire$|Ember|Glow|Water|Sky|Canopy|Canopies|Blossom|Roof|Ridge|Awning|Banner|Ceiling|OverheadBridge|Header|UpperTimberTrim|FrameT|RoseWindow|Sun_|WarMap|Scroll|Tome|Carpet|Rug|NordicPines)")
	var brazier_re := RegEx.new()
	brazier_re.compile("(?i)Brazier.*Bowl|Brazier.*Fire|Firepit|Forge_Embers")
	var window_re := RegEx.new()
	window_re.compile("(?i)(_Win[FSB]_|RoseWindow|WindowGlass)")
	var window_skip_re := RegEx.new()
	window_skip_re.compile("(?i)(Sill|Mull|Frame|Wing|Windmill)")

	var mat_stone := _make_pbr("stone_wall", 0.30, Color(0.82, 0.79, 0.74), 0.92)
	var mat_cobble := _make_pbr("cobblestone", 0.36, Color(0.80, 0.78, 0.74), 0.90)
	var mat_plaster := _make_pbr("plaster", 0.38, Color(0.90, 0.85, 0.76), 0.92)
	var mat_timber := _make_pbr("dark_timber", 0.42, Color(0.72, 0.64, 0.54), 0.88)
	var mat_plank := _make_pbr("warm_plank", 0.48, Color(0.84, 0.76, 0.66), 0.86)
	var mat_shingle := _make_pbr("roof_shingle", 0.38, Color(0.64, 0.66, 0.70), 0.88)
	var mat_thatch := _make_pbr("thatch", 0.42, Color(0.84, 0.76, 0.60), 0.94)
	var mat_terrain := _make_skyrim_terrain_mat()
	var mat_road := _make_pbr("dirt_road", 0.28, Color(0.82, 0.76, 0.66), 0.95)
	var mat_cliff := _make_pbr("cliff_rock", 0.18, Color(0.74, 0.72, 0.70), 0.92)
	var mat_water := _make_skyrim_water_mat()

	var all_meshes: Array[MeshInstance3D] = []
	_collect_meshes(root, all_meshes)

	# Group multi-step staircases (*_Step_0, *_Step_1, ...) so we replace jagged 90-degree vertical
	# step risers with silky-smooth walkable inclined ramp colliders (Layer 1)!
	var step_re := RegEx.new()
	step_re.compile("^(.+)_Step_(\\d+)$")
	var stair_groups: Dictionary = {}  # prefix -> Array[{ idx, aabb }]
	var smooth_step_nodes: Dictionary = {}  # instance_id -> true
	for mi in all_meshes:
		if mi.mesh == null:
			continue
		var m := step_re.search(mi.name)
		if m != null:
			var pref := m.get_string(1)
			var idx := int(m.get_string(2))
			if not stair_groups.has(pref):
				stair_groups[pref] = []
			stair_groups[pref].append({ "idx": idx, "aabb": mi.global_transform * mi.get_aabb(), "node": mi })
	for pref in stair_groups.keys():
		var arr: Array = stair_groups[pref]
		if arr.size() >= 2:
			for rec in arr:
				smooth_step_nodes[(rec["node"] as MeshInstance3D).get_instance_id()] = true
			_add_smooth_stair_ramp(pref, arr)

	var seen_braziers: Dictionary = {}
	for mi in all_meshes:
		var nm := mi.name
		# Hide low-poly cone pines & old flat grass tufts (replaced with lush Skyrim feathered spruces & boulders!)
		if nm == "NordicPines_Canopies" or nm == "NordicPines_Trunks" or nm == "Tundra_GrassTufts":
			mi.visible = false
			continue
		# Hide static placeholder flame cones inside world GLB so volumetric GPUParticles3D flames shine cleanly!
		if "Brazier" in nm and "Fire" in nm:
			mi.visible = false

		mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON

		var is_win := (window_re.search(nm) != null) and (window_skip_re.search(nm) == null)
		if is_win and mi.mesh != null:
			var sm := StandardMaterial3D.new()
			sm.albedo_color = Color(0.95, 0.78, 0.45)
			sm.emission_enabled = true
			sm.emission = Color(1.0, 0.74, 0.34)
			sm.emission_energy_multiplier = 0.45
			sm.roughness = 0.35
			mi.material_override = sm
			window_mats.append(sm)
		elif "Water" in nm or "Stream" in nm or "River" in nm or "Pool" in nm:
			mi.material_override = mat_water
		elif "Terrain" in nm:
			mi.material_override = mat_terrain
		elif "Road" in nm or "Path" in nm:
			mi.material_override = mat_road
		elif "Plaza" in nm or "Cobble" in nm or "Dais" in nm or "Step" in nm or "Stair" in nm:
			mi.material_override = mat_cobble
		elif "InteriorFloor" in nm or "Deck" in nm or "Table" in nm or "Counter" in nm or "Stall" in nm or "Bench" in nm or "Chair" in nm or "Cart" in nm:
			mi.material_override = mat_plank
		elif "Post" in nm or "Beam" in nm or "Brace" in nm or "Frame" in nm or "Door" in nm or "Trim" in nm or "Ridge" in nm or "Finial" in nm or "Log" in nm or "Headboard" in nm:
			mi.material_override = mat_timber
		elif "Roof" in nm:
			mi.material_override = mat_thatch if ("Stable" in nm or "Windmill" in nm or "Blacksmith" in nm) else mat_shingle
		elif "Wall" in nm and ("House" in nm or "Bakery" in nm or "Tavern" in nm or "Temple" in nm) and not ("Wainscot" in nm or "Stone" in nm):
			mi.material_override = mat_plaster
		elif "Tower" in nm or "Bastion" in nm or "Keep" in nm or "Wall" in nm or "Wainscot" in nm or "Chimney" in nm or "Hearth" in nm or "Plinth" in nm or "Well" in nm or "StandingStone" in nm or "Gate" in nm:
			mi.material_override = mat_stone
		elif "Boulder" in nm or "Crag" in nm or "Rock" in nm:
			mi.material_override = mat_cliff

		# Detect Braziers & Firepits -> attach flickering OmniLight3D + volumetric fire GPUParticles3D!
		if brazier_re.search(nm) != null:
			var bpos := mi.global_position + Vector3(0, 0.44, 0)
			var bkey := "%d_%d" % [int(round(bpos.x)), int(round(bpos.z))]
			if not seen_braziers.has(bkey):
				seen_braziers[bkey] = true
				var bid := nm.replace("_Bowl", "").replace("_Fire", "")
				var lt := OmniLight3D.new()
				lt.name = "Light_" + bid
				lt.position = bpos + Vector3(0, 0.18, 0)
				lt.light_color = Color(1.0, 0.56, 0.20)
				lt.light_energy = 2.6
				lt.omni_range = 13.5
				lt.shadow_enabled = false
				add_child(lt)

				var fire_fx := _make_brazier_fire_particles(bpos)
				fire_fx.name = "FireFX_" + bid
				add_child(fire_fx)

				braziers.append({
					"id": bid,
					"light": lt,
					"flame": fire_fx,
					"pos": bpos,
					"lit": true,
					"base_energy": 2.8,
					"phase": randf() * TAU,
				})

		# Skip colliders for swinging door leaves
		var is_door := false
		var cur: Node = mi
		while cur != null and cur != root:
			if cur.name.begins_with("Door_"):
				is_door = true
				break
			cur = cur.get_parent()
		if is_door:
			continue

		if mi.mesh == null:
			continue
		if smooth_step_nodes.has(mi.get_instance_id()):
			continue

		var is_walkable := walkable_re.search(nm) != null
		var is_non_block := non_block_re.search(nm) != null
		if is_walkable or not is_non_block:
			mi.create_trimesh_collision()
			for ch in mi.get_children():
				if ch is StaticBody3D:
					var sb := ch as StaticBody3D
					sb.collision_layer = 1 if is_walkable else 2
					sb.collision_mask = 0
					break

func _add_smooth_stair_ramp(prefix: String, steps: Array) -> void:
	steps.sort_custom(func(a, b): return int(a["idx"]) < int(b["idx"]))
	var first_b: AABB = steps[0]["aabb"]
	var last_b: AABB = steps[steps.size() - 1]["aabb"]
	var full_b: AABB = first_b
	for rec in steps:
		full_b = full_b.merge(rec["aabb"] as AABB)

	var c0 := first_b.get_center()
	var c1 := last_b.get_center()
	var y_low := first_b.position.y + first_b.size.y
	var y_high := last_b.position.y + last_b.size.y
	var y_bot := full_b.position.y - 0.5
	var x0 := full_b.position.x
	var x1 := full_b.position.x + full_b.size.x
	var z0 := full_b.position.z
	var z1 := full_b.position.z + full_b.size.z

	var pts := PackedVector3Array()
	var along_z := absf(c1.z - c0.z) >= absf(c1.x - c0.x)
	if along_z:
		# Ascending toward -Z (c1.z < c0.z) or +Z (c1.z > c0.z)
		var asc_neg_z := c1.z < c0.z
		var z_lo := (z1 + 0.35) if asc_neg_z else (z0 - 0.35)
		var z_hi := (z0 - 0.15) if asc_neg_z else (z1 + 0.15)
		# Lower foot edge meets terrain smoothly slightly below first step top!
		var y_entry := maxf(y_bot + 0.1, y_low - (first_b.size.y if steps.size() < 4 else 0.16))
		pts = PackedVector3Array([
			Vector3(x0, y_entry, z_lo), Vector3(x1, y_entry, z_lo),
			Vector3(x0, y_high, z_hi),  Vector3(x1, y_high, z_hi),
			Vector3(x0, y_bot, z_lo),   Vector3(x1, y_bot, z_lo),
			Vector3(x0, y_bot, z_hi),   Vector3(x1, y_bot, z_hi),
		])
	else:
		var asc_neg_x := c1.x < c0.x
		var x_lo := (x1 + 0.35) if asc_neg_x else (x0 - 0.35)
		var x_hi := (x0 - 0.15) if asc_neg_x else (x1 + 0.15)
		var y_entry := maxf(y_bot + 0.1, y_low - 0.16)
		pts = PackedVector3Array([
			Vector3(x_lo, y_entry, z0), Vector3(x_lo, y_entry, z1),
			Vector3(x_hi, y_high, z0),  Vector3(x_hi, y_high, z1),
			Vector3(x_lo, y_bot, z0),   Vector3(x_lo, y_bot, z1),
			Vector3(x_hi, y_bot, z0),   Vector3(x_hi, y_bot, z1),
		])

	var sb := StaticBody3D.new()
	sb.name = "SmoothRamp_" + prefix
	sb.collision_layer = 1
	sb.collision_mask = 0
	var cs := CollisionShape3D.new()
	var sh := ConvexPolygonShape3D.new()
	sh.points = pts
	cs.shape = sh
	sb.add_child(cs)
	add_child(sb)

func _is_clear_of_city_and_landmarks(x: float, z: float, margin: float = 2.2) -> bool:
	# Keep Whiterun walled city, Dragonsreach, roads, river bridge, standing stones & Dragon Lair completely clear!
	if absf(x) < 28.5 + margin and z > -74.0 - margin and z < 23.0 + margin:
		return false
	# South Approach Road
	if absf(x) < 6.2 + margin and z >= 18.0 and z < 64.0:
		return false
	# River corridor
	if absf(z - (34.0 + sin(x * 0.045) * 6.0)) < 5.5 + margin:
		return false
	# Dragon Lair summit plateau
	if Vector2(x - 16.0, z - (-94.0)).length() < 16.5 + margin:
		return false
	# Standing Stones & Western Ridge spawn
	if Vector2(x - (-48.0), z - (-9.5)).length() < 11.5 + margin:
		return false
	return true

func _populate_skyrim_nature() -> void:
	if _nature_populated or not is_inside_tree():
		return
	_nature_populated = true
	var space := get_world_3d().direct_space_state
	if space == null:
		return

	var nature_root := Node3D.new()
	nature_root.name = "SkyrimNature"
	add_child(nature_root)

	# 1. Upgrade Whiterun's Sacred Gildergreen Tree with Feathered Cherry Blossom Canopy!
	var gg_scene := load_glb("res://assets/models/nature/gildergreen_canopy.glb")
	if gg_scene != null and world_root != null:
		var all_w: Array[MeshInstance3D] = []
		_collect_meshes(world_root, all_w)
		var g_center := Vector3(0.0, 13.6, -31.0)
		var g_box := AABB()
		var has_g := false
		for mi in all_w:
			if "Gildergreen" in mi.name and ("Blossom" in mi.name or "Canopy" in mi.name or "Leaf" in mi.name):
				var b := mi.global_transform * mi.get_aabb()
				var c := b.get_center()
				if c.y > 9.0 and Vector2(c.x, c.z + 31.0).length() < 14.0:
					g_box = b if not has_g else g_box.merge(b)
					has_g = true
					mi.visible = false
		if has_g:
			g_center = g_box.get_center()
			g_center.y = maxf(12.8, g_center.y)
		_fix_alpha_foliage_mats(gg_scene, 0.30)
		gg_scene.position = Vector3(g_center.x, g_center.y - 2.2, g_center.z)
		gg_scene.scale = Vector3(1.42, 1.18, 1.42)
		nature_root.add_child(gg_scene)

	var rng := RandomNumberGenerator.new()
	rng.seed = 9183

	# 2. Instanced Feathered Skyrim Nordic Spruces (~95 trees grounded cleanly on terrain!)
	var spruce_scene := load_glb("res://assets/models/nature/skyrim_spruce.glb")
	if spruce_scene != null:
		_fix_alpha_foliage_mats(spruce_scene, 0.35)
		var spruce_xforms: Array[Transform3D] = []
		var spruce_pts: Array[Vector2] = []
		for _i in range(420):
			if spruce_xforms.size() >= 96:
				break
			var x := rng.randf_range(-96.0, 96.0)
			var z := rng.randf_range(-110.0, 66.0)
			if not _is_clear_of_city_and_landmarks(x, z, 2.5):
				continue
			var too_close := false
			for p in spruce_pts:
				if p.distance_to(Vector2(x, z)) < 5.5:
					too_close = true
					break
			if too_close:
				continue
			var q := PhysicsRayQueryParameters3D.create(Vector3(x, 70.0, z), Vector3(x, -20.0, z), 1)
			var hit := space.intersect_ray(q)
			if hit.is_empty():
				continue
			var hp: Vector3 = hit["position"]
			var hn: Vector3 = hit["normal"]
			if hp.y < 0.5 or hp.y > 21.5 or hn.y < 0.65:
				continue
			spruce_pts.append(Vector2(x, z))
			var sc := rng.randf_range(0.88, 1.62)
			var b := Basis.from_euler(Vector3(rng.randf_range(-0.04, 0.04), rng.randf_range(0.0, TAU), rng.randf_range(-0.04, 0.04))).scaled(Vector3(sc, sc, sc))
			spruce_xforms.append(Transform3D(b, Vector3(x, hp.y - 0.35, z)))
		_spawn_multimesh_from_scene(nature_root, "SkyrimSpruces", spruce_scene, spruce_xforms, true)
		spruce_scene.queue_free()

	# 3. Instanced CC0 Granite Boulders sunk firmly into terrain!
	var boulder_scene := load_glb("res://assets/models/nature/boulder_01.glb")
	if boulder_scene != null:
		var b_xforms: Array[Transform3D] = []
		for _i in range(260):
			if b_xforms.size() >= 60:
				break
			var x := rng.randf_range(-88.0, 88.0)
			var z := rng.randf_range(-100.0, 60.0)
			if not _is_clear_of_city_and_landmarks(x, z, 1.4):
				continue
			var q := PhysicsRayQueryParameters3D.create(Vector3(x, 68.0, z), Vector3(x, -20.0, z), 1)
			var hit := space.intersect_ray(q)
			if hit.is_empty():
				continue
			var hp: Vector3 = hit["position"]
			if hp.y < 0.3 or hp.y > 25.0:
				continue
			var sc := rng.randf_range(0.75, 1.85)
			var b := Basis.from_euler(Vector3(rng.randf_range(-0.15, 0.15), rng.randf_range(0.0, TAU), rng.randf_range(-0.15, 0.15))).scaled(Vector3(sc * rng.randf_range(0.85, 1.25), sc * rng.randf_range(0.72, 1.15), sc * rng.randf_range(0.85, 1.25)))
			b_xforms.append(Transform3D(b, Vector3(x, hp.y - 0.32 * sc, z)))
		_spawn_multimesh_from_scene(nature_root, "SkyrimBoulders", boulder_scene, b_xforms, true)
		boulder_scene.queue_free()

	# 4. Instanced Alpine Ferns across valley meadows & forest floor!
	var fern_scene := load_glb("res://assets/models/nature/fern_02.glb")
	if fern_scene != null:
		_fix_alpha_foliage_mats(fern_scene, 0.30)
		var f_xforms: Array[Transform3D] = []
		for _i in range(320):
			if f_xforms.size() >= 115:
				break
			var x := rng.randf_range(-78.0, 78.0)
			var z := rng.randf_range(-88.0, 56.0)
			if not _is_clear_of_city_and_landmarks(x, z, -0.4):
				continue
			var q := PhysicsRayQueryParameters3D.create(Vector3(x, 60.0, z), Vector3(x, -20.0, z), 1)
			var hit := space.intersect_ray(q)
			if hit.is_empty():
				continue
			var hp: Vector3 = hit["position"]
			var hn: Vector3 = hit["normal"]
			if hp.y < 0.4 or hp.y > 14.0 or hn.y < 0.76:
				continue
			var sc := rng.randf_range(0.85, 1.55)
			var b := Basis.from_euler(Vector3(0.0, rng.randf_range(0.0, TAU), 0.0)).scaled(Vector3(sc, sc, sc))
			f_xforms.append(Transform3D(b, Vector3(x, hp.y - 0.05, z)))
		_spawn_multimesh_from_scene(nature_root, "SkyrimFerns", fern_scene, f_xforms, false)
		fern_scene.queue_free()

	# 5. Medieval Oak-Stave Barrels tucked around Market, Tavern, Forge & Stables
	var barrel_scene := load_glb("res://assets/models/nature/medieval_barrel.glb")
	if barrel_scene != null:
		var bar_spots := [
			Vector4(15.2, 3.01, -4.2, 0.4),
			Vector4(16.0, 3.01, -3.7, 1.2),
			Vector4(10.6, 3.01, 6.2, 0.8),
			Vector4(-10.8, 3.01, -6.8, 2.1),
			Vector4(-11.5, 3.01, -6.2, 0.2),
			Vector4(-12.6, 1.72, 22.8, 1.5),
		]
		var bar_xforms: Array[Transform3D] = []
		for bs in bar_spots:
			bar_xforms.append(Transform3D(Basis.from_euler(Vector3(0, bs.w, 0)), Vector3(bs.x, bs.y, bs.z)))
		_spawn_multimesh_from_scene(nature_root, "MedievalBarrels", barrel_scene, bar_xforms, true)
		barrel_scene.queue_free()

func _fix_alpha_foliage_mats(node: Node, scissor: float) -> void:
	if node is MeshInstance3D:
		var mi := node as MeshInstance3D
		if mi.mesh != null:
			for s in range(mi.mesh.get_surface_count()):
				var mat := mi.get_active_material(s)
				if mat is BaseMaterial3D:
					var bm := mat.duplicate() as BaseMaterial3D
					if bm.albedo_texture != null:
						bm.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA_SCISSOR
						bm.alpha_scissor_threshold = scissor
						bm.cull_mode = BaseMaterial3D.CULL_DISABLED
						bm.roughness = maxf(bm.roughness, 0.82)
					mi.set_surface_override_material(s, bm)
	for ch in node.get_children():
		_fix_alpha_foliage_mats(ch, scissor)

func _spawn_multimesh_from_scene(parent: Node3D, label: String, scene: Node3D, xforms: Array[Transform3D], cast_shadows: bool) -> void:
	if xforms.is_empty():
		return
	var meshes: Array[MeshInstance3D] = []
	_collect_meshes(scene, meshes)
	var idx := 0
	for mi in meshes:
		if mi.mesh == null:
			continue
		# Normalize local mesh offset relative to scene root
		var local_xf := Transform3D.IDENTITY
		var cur: Node = mi
		while cur != null and cur != scene:
			if cur is Node3D:
				local_xf = (cur as Node3D).transform * local_xf
			cur = cur.get_parent()

		var mesh_copy: Mesh = mi.mesh.duplicate() as Mesh
		for s in range(mesh_copy.get_surface_count()):
			var ov := mi.get_surface_override_material(s)
			if ov != null:
				mesh_copy.surface_set_material(s, ov)

		var mm := MultiMesh.new()
		mm.transform_format = MultiMesh.TRANSFORM_3D
		mm.mesh = mesh_copy
		mm.instance_count = xforms.size()
		for i in range(xforms.size()):
			mm.set_instance_transform(i, xforms[i] * local_xf)

		var mmi := MultiMeshInstance3D.new()
		mmi.name = "%s_%d" % [label, idx]
		mmi.multimesh = mm
		mmi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_ON if cast_shadows else GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		if mi.material_override != null:
			mmi.material_override = mi.material_override
		parent.add_child(mmi)
		idx += 1

func _collect_meshes(n: Node, out: Array[MeshInstance3D]) -> void:
	if n is MeshInstance3D:
		out.append(n as MeshInstance3D)
	for ch in n.get_children():
		_collect_meshes(ch, out)

func _setup_doors(nav: NavGraph) -> void:
	door_controllers.clear()
	if world_root == null:
		return
	var door_nodes: Dictionary = {}
	_find_door_nodes(world_root, door_nodes)

	for dm in nav.doors_meta:
		var did: String = str(dm.get("id", ""))
		var pivot: Node3D = door_nodes.get(did, null)
		if pivot == null:
			for k in door_nodes.keys():
				if did.to_lower() in k.to_lower() or k.to_lower() in did.to_lower():
					pivot = door_nodes[k]
					break
		if pivot == null:
			continue

		var out_id: String = str(dm.get("outsideNode", ""))
		var in_id: String = str(dm.get("insideNode", ""))
		var out_pos: Vector3 = nav.nodes.get(out_id, pivot.global_position)
		var in_pos: Vector3 = nav.nodes.get(in_id, pivot.global_position)
		var pos_arr = dm.get("pos", null)
		var wpos: Vector3 = Vector3(float(pos_arr[0]), float(pos_arr[1]), float(pos_arr[2])) if (pos_arr is Array and pos_arr.size() >= 3) else pivot.global_position

		var blocker := StaticBody3D.new()
		blocker.name = "DoorBlocker_" + did
		blocker.collision_layer = 2
		blocker.collision_mask = 0
		var cs := CollisionShape3D.new()
		var box := BoxShape3D.new()
		box.size = Vector3(1.15, 2.25, 0.18)
		cs.shape = box
		cs.position = Vector3(0.0, 1.12, 0.0)
		blocker.add_child(cs)
		blocker.position = wpos
		add_child(blocker)

		door_controllers.append({
			"id": did,
			"label": str(dm.get("label", did)),
			"pivot": pivot,
			"blocker": blocker,
			"base_rot_y": pivot.rotation.y,
			"open_angle": float(dm.get("openAngle", 1.45)),
			"current_angle": 0.0,
			"manual_open": false,
			"agent_hold_until": 0.0,
			"opened_by": "",
			"world_pos": wpos,
			"outside_pos": out_pos,
			"inside_pos": in_pos,
			"pair_door": null,
			"lock_mode": str(dm.get("lockMode", "always_locked")),
			"key_name": str(dm.get("keyName", "")),
			"master_key": str(dm.get("masterKey", "")),
			"open_hours": dm.get("openHours", []),
			"is_inn": bool(dm.get("isInn", false)),
		})

	for dc in door_controllers:
		if dc["id"].ends_with("_L"):
			var mate_id: String = dc["id"].substr(0, dc["id"].length() - 2) + "_R"
			for other in door_controllers:
				if other["id"] == mate_id:
					dc["pair_door"] = other
					other["pair_door"] = dc

func can_open_door(dc: Dictionary, actor_keys: Array, hour: float, is_entering: bool = true) -> bool:
	if not is_entering:
		return true  # Anyone already inside can always exit!
	var kname: String = str(dc.get("key_name", ""))
	var mkey: String = str(dc.get("master_key", ""))
	if kname != "" and actor_keys.has(kname):
		return true
	if mkey != "" and actor_keys.has(mkey):
		return true
	var mode: String = str(dc.get("lock_mode", "always_locked"))
	if mode == "night_locked":
		var hrs = dc.get("open_hours", [])
		if hrs is Array and hrs.size() >= 2:
			var open_h: float = float(hrs[0])
			var close_h: float = float(hrs[1])
			if hour >= open_h and hour < close_h:
				return true
	return false

func _find_door_nodes(n: Node, out: Dictionary) -> void:
	if n is Node3D and n.name.begins_with("Door_"):
		out[n.name] = n as Node3D
	for ch in n.get_children():
		_find_door_nodes(ch, out)

func _extract_beds(nav: NavGraph) -> void:
	bed_colliders.clear()
	bed_nodes.clear()
	if world_root == null:
		return
	var map_ids := {
		"ulfrik": "Bed_Ulfrik",
		"astrid": "Bed_Astrid",
		"alden": "Bed_Alden",
		"soren": "Bed_Soren",
		"freya": "Bed_Freya",
		"balgruuf": "Bed_Balgruuf",
	}
	var all_meshes: Array[MeshInstance3D] = []
	_collect_meshes(world_root, all_meshes)

	for aid in map_ids.keys():
		var prefix: String = map_ids[aid]
		var aabb := AABB()
		var has_box := false
		var pillow_pos := Vector3.ZERO
		var has_pillow := false
		for mi in all_meshes:
			if mi.name.begins_with(prefix):
				var b := mi.global_transform * mi.get_aabb()
				if not has_box:
					aabb = b
					has_box = true
				else:
					aabb = aabb.merge(b)
				if "Pillow" in mi.name:
					pillow_pos = b.get_center()
					has_pillow = true
		if not has_box:
			continue

		var center := aabb.get_center()
		var sz := aabb.size
		var bed_yaw := 0.0
		if has_pillow:
			var to_foot := center - pillow_pos
			to_foot.y = 0.0
			if to_foot.length() > 0.05:
				bed_yaw = atan2(to_foot.x, to_foot.z)
		elif sz.x > sz.z:
			bed_yaw = PI * 0.5

		var sm_bed: Dictionary = nav.smart_objects.get("bed_" + aid, {})
		var room_ref := center + Vector3(2.0, 0, 0)
		var fp = sm_bed.get("facePos", null)
		if fp is Array and fp.size() >= 3:
			room_ref = Vector3(float(fp[0]), float(fp[1]), float(fp[2]))

		var side_x := cos(bed_yaw)
		var side_z := -sin(bed_yaw)
		if side_x * (room_ref.x - center.x) + side_z * (room_ref.z - center.z) < 0.0:
			side_x = -side_x
			side_z = -side_z
		var half_w := (absf(side_x) * sz.x + absf(side_z) * sz.z) * 0.5
		var floor_y := aabb.position.y

		var sleep_pos := Vector3(center.x, aabb.position.y + sz.y * 0.62, center.z)
		var sit_pos := Vector3(center.x + side_x * (half_w + 0.08), floor_y, center.z + side_z * (half_w + 0.08))
		var sit_yaw := atan2(side_x, side_z)
		var bedside_pos := Vector3(center.x + side_x * (half_w + 0.52), floor_y, center.z + side_z * (half_w + 0.52))

		var info := {
			"owner_id": aid,
			"pos": sleep_pos,
			"yaw": bed_yaw,
			"sit_pos": sit_pos,
			"sit_yaw": sit_yaw,
			"bedside_pos": bedside_pos,
			"aabb": aabb,
		}
		bed_nodes[aid] = info
		bed_colliders.append(info)
		if aid == "alden":
			# Alden's former cottage is now The Wayside Inn (inn_bed)!
			bed_nodes["inn_bed"] = info
			if nav.nodes.has("alden_bed"):
				nav.nodes["alden_bed"] = bedside_pos

		var wp_name: String = str(sm_bed.get("waypoint", ""))
		if wp_name != "" and nav.nodes.has(wp_name):
			nav.nodes[wp_name] = bedside_pos

func _setup_indoor_lights() -> void:
	var spots := [
		{ "pos": Vector3(21.5, 5.4, 7.2), "kind": "cottage", "range": 10.5 },
		{ "pos": Vector3(-21.2, 5.4, 7.8), "kind": "cottage", "range": 10.5 },
		{ "pos": Vector3(-21.2, 5.4, -0.8), "kind": "cottage", "range": 10.5 },
		{ "pos": Vector3(-21.0, 5.4, -9.4), "kind": "cottage", "range": 10.5 },
		{ "pos": Vector3(21.0, 5.8, -7.8), "kind": "tavern", "range": 13.5 },
		{ "pos": Vector3(-19.5, 9.6, -26.6), "kind": "cottage", "range": 10.5 },
		{ "pos": Vector3(-19.5, 9.8, -36.2), "kind": "tavern", "range": 12.5 },
		{ "pos": Vector3(19.0, 10.2, -31.0), "kind": "tavern", "range": 13.5 },
		{ "pos": Vector3(0.0, 16.5, -60.5), "kind": "keep", "range": 18.0 },
	]
	for sp in spots:
		var lt := OmniLight3D.new()
		lt.position = sp["pos"]
		lt.light_color = Color(1.0, 0.78, 0.48)
		lt.light_energy = 1.8
		lt.omni_range = sp["range"]
		lt.shadow_enabled = false
		add_child(lt)
		indoor_lights.append({ "light": lt, "kind": sp["kind"], "pos": sp["pos"] })

func _spawn_petals_and_sparks() -> void:
	var pmat := StandardMaterial3D.new()
	pmat.albedo_color = Color(1.0, 0.76, 0.84)
	pmat.emission_enabled = true
	pmat.emission = Color(0.95, 0.65, 0.76)
	pmat.emission_energy_multiplier = 0.45
	pmat.cull_mode = BaseMaterial3D.CULL_DISABLED
	var qm := QuadMesh.new()
	qm.size = Vector2(0.14, 0.09)
	for i in range(28):
		var m := MeshInstance3D.new()
		m.mesh = qm
		m.material_override = pmat
		m.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		var ang := randf() * TAU
		var rad := 1.2 + randf() * 4.8
		m.position = Vector3(cos(ang) * rad, 7.6 + randf() * 6.0, -31.0 + sin(ang) * rad)
		add_child(m)
		petals.append({ "mesh": m, "speed": 0.45 + randf() * 0.45, "phase": randf() * TAU })

	var smat := StandardMaterial3D.new()
	smat.albedo_color = Color(1.0, 0.68, 0.20)
	smat.emission_enabled = true
	smat.emission = Color(1.0, 0.55, 0.12)
	smat.emission_energy_multiplier = 3.2
	var smesh := BoxMesh.new()
	smesh.size = Vector3(0.055, 0.055, 0.055)
	for i in range(14):
		var s := MeshInstance3D.new()
		s.mesh = smesh
		s.material_override = smat
		s.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
		s.position = Vector3(14.0 + (randf() - 0.5) * 0.8, 3.8 + randf() * 1.8, 7.2 + (randf() - 0.5) * 0.8)
		add_child(s)
		sparks.append({ "mesh": s, "vy": 0.9 + randf() * 0.8, "vx": (randf() - 0.5) * 0.3, "vz": (randf() - 0.5) * 0.3 })

func trigger_dragon_flight() -> void:
	if dragon_state == "perched":
		dragon_state = "roaring"
		dragon_phase_t = 0.0
		_play_dragon_anim("Roar", 0.35)
		if on_dragon_roar.is_valid():
			on_dragon_roar.call()

func get_dragon_position() -> Vector3:
	return dragon_root.global_position if dragon_root != null else dragon_perch_pos

func _dragon_soar_point(u: float) -> Vector3:
	# Wide majestic patrol loop starting near the lair, sweeping high over Dragonsreach, Market & Valley!
	var a := u * TAU
	var x := 16.0 - sin(a) * 48.0
	var z := -46.0 - cos(a) * 46.0
	var y := 38.0 + sin(a * 2.0) * 5.5
	return Vector3(x, y, z)

func update_world(dt: float, elapsed: float, day_factor: float, sim_running: bool, cam_pos: Vector3) -> void:
	# 1. Hinged Physical Doors
	var now_sec := Time.get_ticks_msec() / 1000.0
	for dc in door_controllers:
		var should_open: bool = dc["manual_open"] or (now_sec < dc["agent_hold_until"])
		var tgt: float = dc["open_angle"] if should_open else 0.0
		dc["current_angle"] = lerpf(dc["current_angle"], tgt, minf(1.0, dt * 4.8))
		(dc["pivot"] as Node3D).rotation.y = dc["base_rot_y"] + dc["current_angle"]
		var open_ratio: float = absf(dc["current_angle"]) / maxf(0.05, absf(dc["open_angle"]))
		var blk: StaticBody3D = dc["blocker"]
		if blk != null:
			blk.collision_layer = 0 if open_ratio >= 0.55 else 2

	# 2. Distance-Culled Brazier & Indoor Lights + Volumetric Fire Particles
	var night_glow := 1.0 - day_factor * 0.65
	var all_pl: Array[Dictionary] = []
	for br in braziers:
		var fl := 0.88 + 0.14 * sin(elapsed * 7.5 + br["phase"]) + 0.08 * sin(elapsed * 13.0 + br["phase"])
		var energy: float = (float(br["base_energy"]) * night_glow * fl) if bool(br["lit"]) else 0.0
		var fx: GPUParticles3D = br["flame"]
		if fx != null:
			fx.emitting = bool(br["lit"])
		all_pl.append({ "light": br["light"], "dist": cam_pos.distance_squared_to(br["pos"]), "energy": energy })
	for il in indoor_lights:
		var base_e := (0.9 + day_factor * 1.1) if il["kind"] == "cottage" else (1.5 + day_factor * 1.0)
		all_pl.append({ "light": il["light"], "dist": cam_pos.distance_squared_to(il["pos"]), "energy": base_e })

	all_pl.sort_custom(func(a, b): return a["dist"] < b["dist"])
	for i in range(all_pl.size()):
		var lt: OmniLight3D = all_pl[i]["light"]
		var active: bool = i < 8 and float(all_pl[i]["dist"]) < 1600.0 and float(all_pl[i]["energy"]) > 0.01
		lt.visible = active
		if active:
			lt.light_energy = all_pl[i]["energy"]

	for wm in window_mats:
		wm.emission_energy_multiplier = 0.25 + 1.45 * night_glow

	# 3. Drifting Gildergreen Petals & Forge Sparks
	for p in petals:
		var m: MeshInstance3D = p["mesh"]
		m.position.y -= p["speed"] * dt
		m.position.x += sin(elapsed * 1.1 + p["phase"]) * 0.25 * dt
		m.rotation.x += 0.9 * dt
		m.rotation.y += 0.7 * dt
		if m.position.y < 7.3:
			m.position.y = 13.6 + randf() * 1.2
	for s in sparks:
		var sm: MeshInstance3D = s["mesh"]
		sm.position += Vector3(s["vx"], s["vy"], s["vz"]) * dt
		if sm.position.y > 5.8:
			sm.position = Vector3(14.0 + (randf() - 0.5) * 0.7, 3.85, 7.2 + (randf() - 0.5) * 0.7)

	# 4. Solidly Grounded Skyrim Dragon & Autonomous Soaring Lifecycle
	if dragon_root != null:
		if dragon_state == "perched":
			# Locked 0.000m flush on Lair_PerchAltar — NEVER floats or bobs!
			dragon_root.position = dragon_perch_pos
			dragon_root.rotation.x = lerpf(dragon_root.rotation.x, 0.0, minf(1.0, dt * 4.0))
			dragon_root.rotation.z = lerpf(dragon_root.rotation.z, 0.0, minf(1.0, dt * 4.0))
			dragon_root.rotation.y = lerp_angle(dragon_root.rotation.y, dragon_perch_yaw, minf(1.0, dt * 3.0))
			_play_dragon_anim("Perched_Idle", 0.4)
			if sim_running:
				dragon_timer += dt
				if dragon_timer > 62.0:
					dragon_timer = 0.0
					trigger_dragon_flight()
		elif sim_running:
			if dragon_state == "roaring":
				dragon_phase_t += dt
				dragon_root.position = dragon_perch_pos
				if dragon_phase_t >= 2.2:
					dragon_state = "taking_off"
					dragon_phase_t = 0.0
					_dragon_takeoff_start = dragon_perch_pos
					_play_dragon_anim("Fly_Flap", 0.35)
			elif dragon_state == "taking_off":
				dragon_phase_t += dt / 3.4
				var t := clampf(dragon_phase_t, 0.0, 1.0)
				var s := t * t * (3.0 - 2.0 * t)
				var launch_pt := _dragon_soar_point(0.0)
				var next_pos := _dragon_takeoff_start.lerp(launch_pt, s) + Vector3(0.0, sin(t * PI) * 4.5, 0.0)
				var vel := next_pos - dragon_root.position
				dragon_root.position = next_pos
				if vel.length() > 0.02:
					# Dragon forward is local -Z -> atan2(-vx, -vz)
					dragon_root.rotation.y = lerp_angle(dragon_root.rotation.y, atan2(-vel.x, -vel.z), minf(1.0, dt * 3.5))
					dragon_root.rotation.x = lerpf(dragon_root.rotation.x, clampf(vel.y * 0.45, -0.35, 0.38), minf(1.0, dt * 3.0))
				if dragon_phase_t >= 1.0:
					dragon_state = "soaring"
					dragon_phase_t = 0.0
			elif dragon_state == "soaring":
				dragon_phase_t += dt / 24.0
				var target_pos := _dragon_soar_point(dragon_phase_t)
				var ahead_pos := _dragon_soar_point(dragon_phase_t + 0.025)
				var dir := (ahead_pos - dragon_root.position).normalized()
				dragon_root.position = dragon_root.position.lerp(target_pos, minf(1.0, dt * 2.2))
				if dir.length() > 0.05:
					var target_yaw := atan2(-dir.x, -dir.z)
					var turn_rate := wrapf(target_yaw - dragon_root.rotation.y, -PI, PI)
					dragon_root.rotation.y = lerp_angle(dragon_root.rotation.y, target_yaw, minf(1.0, dt * 2.8))
					dragon_root.rotation.z = lerpf(dragon_root.rotation.z, clampf(-turn_rate * 0.55, -0.42, 0.42), minf(1.0, dt * 2.5))
					dragon_root.rotation.x = lerpf(dragon_root.rotation.x, clampf(dir.y * 0.55, -0.28, 0.32), minf(1.0, dt * 2.5))
				# Alternate between powerful wingbeats when climbing and majestic gliding on thermals!
				if dir.y > 0.03 or fmod(dragon_phase_t * 3.0, 1.0) < 0.42:
					_play_dragon_anim("Fly_Flap", 0.45)
				else:
					_play_dragon_anim("Fly_Glide", 0.55)
				if dragon_phase_t >= 1.0:
					dragon_state = "landing"
					dragon_phase_t = 0.0
					_dragon_land_start = dragon_root.position
					_play_dragon_anim("Landing_Flare", 0.45)
			elif dragon_state == "landing":
				dragon_phase_t += dt / 4.0
				var t := clampf(dragon_phase_t, 0.0, 1.0)
				var s := t * t * (3.0 - 2.0 * t)
				var next_pos := _dragon_land_start.lerp(dragon_perch_pos, s) + Vector3(0.0, sin(t * PI) * 2.2, 0.0)
				dragon_root.position = next_pos
				dragon_root.rotation.y = lerp_angle(dragon_root.rotation.y, dragon_perch_yaw, minf(1.0, dt * 2.4))
				dragon_root.rotation.x = lerpf(dragon_root.rotation.x, 0.0, minf(1.0, dt * 2.4))
				dragon_root.rotation.z = lerpf(dragon_root.rotation.z, 0.0, minf(1.0, dt * 2.4))
				if dragon_phase_t >= 1.0:
					dragon_state = "perched"
					dragon_timer = 0.0
					dragon_root.position = dragon_perch_pos
					dragon_root.rotation = Vector3(0.0, dragon_perch_yaw, 0.0)
					_play_dragon_anim("Perched_Idle", 0.45)
