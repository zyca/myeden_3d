class_name WorldObjectManager
extends Node3D

## Renders and synchronizes stateful physical 3D world objects from server.js
## (lanterns, books, lute, stew pot, bread, apples, mead tankards, daggers, etc.).

var entries: Dictionary = {}  # id -> { data: Dictionary, node: Node3D, light: OmniLight3D, flame: MeshInstance3D }

func sync_objects(obj_list: Array) -> void:
	var seen: Dictionary = {}
	for item in obj_list:
		if not (item is Dictionary):
			continue
		var oid: String = str(item.get("id", ""))
		if oid == "":
			continue
		seen[oid] = true
		var holder = item.get("holder", null)
		if holder != null and str(holder) != "":
			if entries.has(oid):
				entries[oid]["node"].visible = false
				entries[oid]["data"] = item
			continue

		if not entries.has(oid):
			var rec := _spawn_prop_mesh(item)
			add_child(rec["node"])
			entries[oid] = rec

		var e: Dictionary = entries[oid]
		e["data"] = item
		var nd: Node3D = e["node"]
		nd.visible = true
		var pos_arr = item.get("position", [0, 0, 0])
		if pos_arr is Array and pos_arr.size() >= 3:
			nd.position = Vector3(float(pos_arr[0]), float(pos_arr[1]), float(pos_arr[2]))
		_apply_state_visuals(e)

	for oid in entries.keys():
		if not seen.has(oid):
			entries[oid]["node"].visible = false

func _spawn_prop_mesh(item: Dictionary) -> Dictionary:
	var root := Node3D.new()
	root.name = "WorldObj_" + str(item.get("id", "prop"))
	var kind: String = str(item.get("kind", "item")).to_lower()
	var light: OmniLight3D = null
	var flame: MeshInstance3D = null

	var mi := MeshInstance3D.new()
	var mat := StandardMaterial3D.new()
	mat.roughness = 0.72

	if kind == "lantern" or kind == "candle":
		var cyl := CylinderMesh.new()
		cyl.top_radius = 0.08
		cyl.bottom_radius = 0.095
		cyl.height = 0.24
		mi.mesh = cyl
		mi.position.y = 0.12
		mat.albedo_color = Color(0.24, 0.21, 0.18)
		mat.metallic = 0.72
		mat.roughness = 0.42
		mi.material_override = mat
		root.add_child(mi)

		flame = MeshInstance3D.new()
		var sp := SphereMesh.new()
		sp.radius = 0.055
		sp.height = 0.11
		flame.mesh = sp
		flame.position.y = 0.13
		var fmat := StandardMaterial3D.new()
		fmat.albedo_color = Color(1.0, 0.78, 0.35)
		fmat.emission_enabled = true
		fmat.emission = Color(1.0, 0.65, 0.22)
		fmat.emission_energy_multiplier = 3.2
		flame.material_override = fmat
		root.add_child(flame)

		light = OmniLight3D.new()
		light.position.y = 0.22
		light.light_color = Color(1.0, 0.72, 0.36)
		light.light_energy = 1.6
		light.omni_range = 7.5
		light.shadow_enabled = false
		root.add_child(light)
	elif kind == "book" or kind == "journal":
		var box := BoxMesh.new()
		box.size = Vector3(0.24, 0.055, 0.30)
		mi.mesh = box
		mi.position.y = 0.03
		mat.albedo_color = Color(0.42, 0.18, 0.12)
		mi.material_override = mat
		root.add_child(mi)
	elif kind == "lute" or kind == "instrument":
		var sp := SphereMesh.new()
		sp.radius = 0.14
		sp.height = 0.34
		mi.mesh = sp
		mi.scale = Vector3(1.0, 0.48, 1.3)
		mi.position.y = 0.08
		mat.albedo_color = Color(0.56, 0.34, 0.16)
		mi.material_override = mat
		root.add_child(mi)
	elif kind == "stew_pot" or kind == "cauldron":
		var cyl := CylinderMesh.new()
		cyl.top_radius = 0.24
		cyl.bottom_radius = 0.20
		cyl.height = 0.26
		mi.mesh = cyl
		mi.position.y = 0.13
		mat.albedo_color = Color(0.18, 0.18, 0.20)
		mat.metallic = 0.75
		mat.roughness = 0.48
		mi.material_override = mat
		root.add_child(mi)
	elif kind == "food" or kind == "bread":
		var sp := SphereMesh.new()
		sp.radius = 0.11
		sp.height = 0.14
		mi.mesh = sp
		mi.scale = Vector3(1.25, 0.75, 0.95)
		mi.position.y = 0.06
		mat.albedo_color = Color(0.76, 0.52, 0.24)
		mi.material_override = mat
		root.add_child(mi)
	elif kind == "drink" or kind == "mead":
		var cyl := CylinderMesh.new()
		cyl.top_radius = 0.06
		cyl.bottom_radius = 0.07
		cyl.height = 0.18
		mi.mesh = cyl
		mi.position.y = 0.09
		mat.albedo_color = Color(0.45, 0.26, 0.12)
		mi.material_override = mat
		root.add_child(mi)
	else:
		var box := BoxMesh.new()
		box.size = Vector3(0.20, 0.14, 0.20)
		mi.mesh = box
		mi.position.y = 0.07
		mat.albedo_color = Color(0.55, 0.44, 0.30)
		mi.material_override = mat
		root.add_child(mi)

	return { "data": item, "node": root, "light": light, "flame": flame }

func _apply_state_visuals(entry: Dictionary) -> void:
	var st: Dictionary = entry["data"].get("state", {})
	var lit: bool = bool(st.get("lit", true))
	if entry["light"] != null:
		entry["light"].visible = lit
	if entry["flame"] != null:
		entry["flame"].visible = lit

func update_visuals(elapsed: float, day_factor: float) -> void:
	var night_boost := 1.0 + (1.0 - day_factor) * 1.4
	for oid in entries.keys():
		var e: Dictionary = entries[oid]
		if e["light"] != null and e["light"].visible:
			var fl := 0.88 + 0.14 * sin(elapsed * 8.5 + float(oid.hash() % 17))
			e["light"].light_energy = 1.45 * night_boost * fl

func get_visible_objects() -> Array[Dictionary]:
	var out: Array[Dictionary] = []
	for oid in entries.keys():
		var e: Dictionary = entries[oid]
		if e["node"].visible:
			out.append({
				"id": oid,
				"data": e["data"],
				"world_pos": (e["node"] as Node3D).global_position,
			})
	return out

func get_prompt_action(data: Dictionary) -> Dictionary:
	var kind: String = str(data.get("kind", "")).to_lower()
	var nm: String = str(data.get("name", "Object"))
	var st: Dictionary = data.get("state", {})
	if kind == "lantern" or kind == "candle":
		var lit := bool(st.get("lit", true))
		return { "action": "toggle_light", "label": ("Extinguish " if lit else "Light ") + nm }
	if kind == "book" or kind == "journal":
		return { "action": "read", "label": "Read " + nm }
	if kind == "lute" or kind == "instrument":
		return { "action": "play", "label": "Play " + nm }
	if kind == "food" or kind == "bread" or kind == "drink" or kind == "mead" or kind == "stew_pot":
		return { "action": "consume", "label": "Eat / Drink " + nm }
	return { "action": "take", "label": "Pick Up " + nm }
