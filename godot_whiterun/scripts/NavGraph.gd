class_name NavGraph
extends RefCounted

## 3D A* Waypoint Navigation Graph & Smart Object Registry loaded from whiterun_navgraph.json.

var nodes: Dictionary = {}          # id -> Vector3
var adjacency: Dictionary = {}      # id -> Array[String]
var smart_objects: Dictionary = {}  # id -> Dictionary
var doors_meta: Array = []          # Array[Dictionary]

func load_from_file(path: String) -> bool:
	if not FileAccess.file_exists(path):
		push_error("[NavGraph] Missing file: " + path)
		return false
	var txt := FileAccess.get_file_as_string(path)
	var parsed = JSON.parse_string(txt)
	if typeof(parsed) != TYPE_DICTIONARY:
		push_error("[NavGraph] Failed to parse JSON: " + path)
		return false

	nodes.clear()
	adjacency.clear()
	var raw_nodes: Dictionary = parsed.get("nodes", {})
	for k in raw_nodes.keys():
		var arr = raw_nodes[k]
		if arr is Array and arr.size() >= 3:
			nodes[k] = Vector3(float(arr[0]), float(arr[1]), float(arr[2]))
			adjacency[k] = []

	var raw_edges: Array = parsed.get("edges", [])
	for e in raw_edges:
		if e is Array and e.size() >= 2:
			var a: String = str(e[0])
			var b: String = str(e[1])
			if adjacency.has(a) and adjacency.has(b):
				if not adjacency[a].has(b):
					adjacency[a].append(b)
				if not adjacency[b].has(a):
					adjacency[b].append(a)

	smart_objects = parsed.get("smartObjects", {})
	doors_meta = parsed.get("doors", [])
	return true

func nearest_node_id(pos: Vector3) -> String:
	var best_id := ""
	var best_d := INF
	for id in nodes.keys():
		var d: float = pos.distance_squared_to(nodes[id])
		if d < best_d:
			best_d = d
			best_id = id
	return best_id

func find_path(start_id: String, goal_id: String) -> Array[Vector3]:
	var out: Array[Vector3] = []
	if not nodes.has(start_id) or not nodes.has(goal_id):
		return out
	if start_id == goal_id:
		out.append(nodes[goal_id])
		return out

	var open_set: Array[String] = [start_id]
	var came_from: Dictionary = {}
	var g_score: Dictionary = { start_id: 0.0 }
	var f_score: Dictionary = { start_id: nodes[start_id].distance_to(nodes[goal_id]) }
	var closed: Dictionary = {}

	while open_set.size() > 0:
		var best_idx := 0
		var best_f: float = f_score.get(open_set[0], INF)
		for i in range(1, open_set.size()):
			var f: float = f_score.get(open_set[i], INF)
			if f < best_f:
				best_f = f
				best_idx = i
		var current: String = open_set[best_idx]
		open_set.remove_at(best_idx)

		if current == goal_id:
			var rev: Array[Vector3] = []
			var cur := current
			while cur != "":
				rev.append(nodes[cur])
				cur = came_from.get(cur, "")
			rev.reverse()
			return rev

		closed[current] = true
		var cur_pos: Vector3 = nodes[current]
		var cur_g: float = g_score.get(current, INF)
		for nb in adjacency.get(current, []):
			if closed.has(nb):
				continue
			var tent_g: float = cur_g + cur_pos.distance_to(nodes[nb])
			if tent_g < g_score.get(nb, INF):
				came_from[nb] = current
				g_score[nb] = tent_g
				f_score[nb] = tent_g + nodes[nb].distance_to(nodes[goal_id])
				if not open_set.has(nb):
					open_set.append(nb)

	out.append(nodes[goal_id])
	return out
