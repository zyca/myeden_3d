class_name HudUI
extends Control

## Full Skyrim-Themed Native Godot 4 HUD & Mind Inspector UI (Responsive Container Layout):
##  - Top Control Bar (Clock, 24h Slider, Run/Pause, Play [P], Camera Presets, Dragon, Hide HUD [H])
##  - Left Citizen Roster + Town Noticeboard (268px fixed)
##  - Center Open 3D Viewport (mouse passthrough!) + Centered Toast / [E] Prompt / Dialog Overlay
##  - Right Mind Inspector (392px fixed: Live GPU Eye-Cam Feed, 心境 Emotional Weather, 6 Drives,
##    Active Goal, Consciousness Stream 色·受·想·行·识, Memories, Dreams, Think Now & Direct Speech Input)

signal run_toggled(running: bool)
signal play_mode_toggled()
signal camera_preset_selected(preset_id: String)
signal time_scrubbed(hour: float)
signal agent_selected(agent_id: String)
signal agent_follow_requested(agent_id: String)
signal agent_face_requested(agent_id: String)
signal think_now_requested(agent_id: String)
signal speak_submitted(agent_id: String, text: String)
signal dragon_triggered()
signal hud_toggled(visible_state: bool)
signal dialog_closed()

var hud_root: MarginContainer = null
var show_hud_btn: Button = null
var clock_label: Label = null
var time_slider: HSlider = null
var run_btn: Button = null
var play_btn: Button = null
var cam_buttons: Dictionary = {}

var roster_box: VBoxContainer = null
var roster_cards: Dictionary = {}
var notice_label: RichTextLabel = null

var eye_rect: TextureRect = null
var insp_title: Label = null
var insp_meta: Label = null
var insp_goal: Label = null
var emo_bars: Dictionary = {}
var drive_bars: Dictionary = {}
var emo_mood_label: Label = null
var stream_text: RichTextLabel = null
var speak_input: LineEdit = null

var prompt_panel: PanelContainer = null
var prompt_label: Label = null
var toast_panel: PanelContainer = null
var toast_label: Label = null
var toast_timer: float = 0.0

var dialog_panel: PanelContainer = null
var dialog_title: Label = null
var dialog_reply: RichTextLabel = null
var dialog_input: LineEdit = null
var dialog_target_id: String = ""

var labels_layer: Control = null
var world_labels: Dictionary = {}

var hud_visible: bool = true
var _updating_slider: bool = false
var _selected_id: String = "ulfrik"

func _ready() -> void:
	mouse_filter = Control.MOUSE_FILTER_IGNORE
	_sync_viewport_size()
	get_viewport().size_changed.connect(_sync_viewport_size)
	_build_ui()

func _sync_viewport_size() -> void:
	var vp := get_viewport_rect().size
	position = Vector2.ZERO
	size = vp
	if labels_layer != null:
		labels_layer.position = Vector2.ZERO
		labels_layer.size = vp
	if hud_root != null:
		hud_root.position = Vector2.ZERO
		hud_root.size = vp
	if show_hud_btn != null:
		show_hud_btn.position = Vector2(vp.x - 132.0, 10.0)
	if toast_panel != null:
		toast_panel.position = Vector2((vp.x - toast_panel.size.x) * 0.5, 58.0)
	if prompt_panel != null:
		prompt_panel.position = Vector2((vp.x - prompt_panel.size.x) * 0.5, vp.y - 64.0)
	if dialog_panel != null:
		dialog_panel.position = Vector2((vp.x - dialog_panel.size.x) * 0.5, vp.y - 196.0)

func _make_panel_style(bg: Color, border: Color, radius: int = 8, border_w: int = 1) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.border_color = border
	sb.set_border_width_all(border_w)
	sb.set_corner_radius_all(radius)
	sb.content_margin_left = 10
	sb.content_margin_right = 10
	sb.content_margin_top = 8
	sb.content_margin_bottom = 8
	return sb

func _style_button(btn: Button, accent: Color = Color(0.76, 0.62, 0.34)) -> void:
	btn.focus_mode = Control.FOCUS_NONE
	var n := _make_panel_style(Color(0.11, 0.13, 0.17, 0.92), Color(accent.r, accent.g, accent.b, 0.45), 6, 1)
	n.content_margin_left = 7; n.content_margin_right = 7; n.content_margin_top = 3; n.content_margin_bottom = 3
	var h := _make_panel_style(Color(0.18, 0.21, 0.27, 0.96), accent, 6, 1)
	h.content_margin_left = 7; h.content_margin_right = 7; h.content_margin_top = 3; h.content_margin_bottom = 3
	btn.add_theme_stylebox_override("normal", n)
	btn.add_theme_stylebox_override("hover", h)
	btn.add_theme_stylebox_override("pressed", h)
	btn.add_theme_color_override("font_color", Color(0.94, 0.92, 0.86))
	btn.add_theme_font_size_override("font_size", 14)

func _build_ui() -> void:
	var vp := get_viewport_rect().size

	# World-space projected nameplates & speech bubbles layer
	labels_layer = Control.new()
	labels_layer.position = Vector2.ZERO
	labels_layer.size = vp
	labels_layer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(labels_layer)

	# Responsive Root MarginContainer -> VBoxContainer(TopBar, HBoxContainer(LeftPanel | OpenCenter | RightPanel))
	hud_root = MarginContainer.new()
	hud_root.position = Vector2.ZERO
	hud_root.size = vp
	hud_root.mouse_filter = Control.MOUSE_FILTER_IGNORE
	hud_root.add_theme_constant_override("margin_left", 10)
	hud_root.add_theme_constant_override("margin_right", 10)
	hud_root.add_theme_constant_override("margin_top", 8)
	hud_root.add_theme_constant_override("margin_bottom", 10)
	add_child(hud_root)

	var main_vbox := VBoxContainer.new()
	main_vbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	main_vbox.add_theme_constant_override("separation", 8)
	hud_root.add_child(main_vbox)

	var dark_bg := Color(0.06, 0.08, 0.11, 0.88)
	var gold_border := Color(0.76, 0.62, 0.34, 0.48)

	# ------------------------------------------------------------------
	# 1. TOP CONTROL BAR
	# ------------------------------------------------------------------
	var top_bar := PanelContainer.new()
	top_bar.custom_minimum_size = Vector2(0, 48)
	top_bar.add_theme_stylebox_override("panel", _make_panel_style(dark_bg, gold_border, 10))
	main_vbox.add_child(top_bar)

	var th := HBoxContainer.new()
	th.add_theme_constant_override("separation", 8)
	top_bar.add_child(th)

	var brand := Label.new()
	brand.text = "WHITERUN"
	brand.add_theme_color_override("font_color", Color(0.93, 0.78, 0.44))
	brand.add_theme_font_size_override("font_size", 18)
	th.add_child(brand)

	clock_label = Label.new()
	clock_label.text = "Day 1 · 09:00 · Morning"
	clock_label.custom_minimum_size = Vector2(204, 0)
	clock_label.add_theme_color_override("font_color", Color(0.92, 0.90, 0.84))
	clock_label.add_theme_font_size_override("font_size", 14)
	th.add_child(clock_label)

	time_slider = HSlider.new()
	time_slider.focus_mode = Control.FOCUS_NONE
	time_slider.min_value = 0.0
	time_slider.max_value = 23.95
	time_slider.step = 0.05
	time_slider.value = 9.0
	time_slider.custom_minimum_size = Vector2(105, 20)
	time_slider.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	time_slider.value_changed.connect(func(v: float):
		if not _updating_slider:
			time_scrubbed.emit(v)
	)
	th.add_child(time_slider)

	run_btn = Button.new()
	run_btn.text = "▶ Run"
	_style_button(run_btn, Color(0.36, 0.82, 0.56))
	run_btn.pressed.connect(func():
		var now_run := run_btn.text.begins_with("▶")
		set_sim_running(now_run)
		run_toggled.emit(now_run)
	)
	th.add_child(run_btn)

	play_btn = Button.new()
	play_btn.text = "🧭 Play [P]"
	_style_button(play_btn, Color(0.42, 0.76, 0.98))
	play_btn.pressed.connect(func(): play_mode_toggled.emit())
	th.add_child(play_btn)

	var presets := [
		["hero", "Hero"], ["aerial", "Aerial"], ["market", "Market"], ["tree", "Tree"],
		["throne", "Throne"], ["lair", "Lair"], ["traveler", "Traveler"],
		["follow", "Follow"], ["face", "Face"], ["eye", "Eye"],
	]
	for pr in presets:
		var b := Button.new()
		b.text = pr[1]
		_style_button(b)
		var pid: String = pr[0]
		b.pressed.connect(func(): camera_preset_selected.emit(pid))
		th.add_child(b)
		cam_buttons[pid] = b

	var top_sp := Control.new()
	top_sp.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	th.add_child(top_sp)

	var dragon_btn := Button.new()
	dragon_btn.text = "🐉 Dragon"
	_style_button(dragon_btn, Color(0.95, 0.48, 0.28))
	dragon_btn.pressed.connect(func(): dragon_triggered.emit())
	th.add_child(dragon_btn)

	var hide_btn := Button.new()
	hide_btn.text = "Hide [H]"
	_style_button(hide_btn)
	hide_btn.pressed.connect(func(): set_hud_visible(false))
	th.add_child(hide_btn)

	# ------------------------------------------------------------------
	# MIDDLE ROW: Left Roster | Open Center 3D Viewport | Right Mind Inspector
	# ------------------------------------------------------------------
	var mid_hbox := HBoxContainer.new()
	mid_hbox.size_flags_vertical = Control.SIZE_EXPAND_FILL
	mid_hbox.mouse_filter = Control.MOUSE_FILTER_IGNORE
	mid_hbox.add_theme_constant_override("separation", 10)
	main_vbox.add_child(mid_hbox)

	# 2. LEFT PANEL — CITIZEN ROSTER & TOWN NOTICEBOARD (Widened for Fullscreen clarity!)
	var left_panel := PanelContainer.new()
	left_panel.custom_minimum_size = Vector2(332, 0)
	left_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	left_panel.add_theme_stylebox_override("panel", _make_panel_style(dark_bg, gold_border, 10))
	mid_hbox.add_child(left_panel)

	var lv := VBoxContainer.new()
	lv.add_theme_constant_override("separation", 7)
	left_panel.add_child(lv)

	var lh := Label.new()
	lh.text = "CITIZENS OF WHITERUN"
	lh.add_theme_color_override("font_color", Color(0.92, 0.78, 0.44))
	lh.add_theme_font_size_override("font_size", 15)
	lv.add_child(lh)

	var r_scroll := ScrollContainer.new()
	r_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	lv.add_child(r_scroll)

	roster_box = VBoxContainer.new()
	roster_box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	roster_box.add_theme_constant_override("separation", 7)
	r_scroll.add_child(roster_box)

	var nb_hdr := Label.new()
	nb_hdr.text = "TOWN NOTICEBOARD"
	nb_hdr.add_theme_color_override("font_color", Color(0.92, 0.78, 0.44))
	nb_hdr.add_theme_font_size_override("font_size", 14)
	lv.add_child(nb_hdr)

	notice_label = RichTextLabel.new()
	notice_label.bbcode_enabled = true
	notice_label.custom_minimum_size = Vector2(0, 128)
	notice_label.add_theme_font_size_override("normal_font_size", 13)
	notice_label.add_theme_font_size_override("bold_font_size", 13)
	notice_label.add_theme_color_override("default_color", Color(0.86, 0.84, 0.78))
	lv.add_child(notice_label)

	# OPEN TRANSPARENT CENTER VIEWPORT SPACER (lets mouse drag/orbit/zoom freely!)
	var center_spacer := Control.new()
	center_spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	center_spacer.size_flags_vertical = Control.SIZE_EXPAND_FILL
	center_spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	mid_hbox.add_child(center_spacer)

	# 3. RIGHT PANEL — MIND INSPECTOR & LIVE GPU EYE-CAM (Widened for generous Eye-Cam & 5-Aggregates readability!)
	var right_panel := PanelContainer.new()
	right_panel.custom_minimum_size = Vector2(500, 0)
	right_panel.size_flags_vertical = Control.SIZE_EXPAND_FILL
	right_panel.add_theme_stylebox_override("panel", _make_panel_style(dark_bg, gold_border, 10))
	mid_hbox.add_child(right_panel)

	var rv := VBoxContainer.new()
	rv.add_theme_constant_override("separation", 6)
	right_panel.add_child(rv)

	var eye_hdr := Label.new()
	eye_hdr.text = "LIVE EYE-CAM · FIRST-PERSON VISION (色)"
	eye_hdr.add_theme_color_override("font_color", Color(0.92, 0.78, 0.44))
	eye_hdr.add_theme_font_size_override("font_size", 14)
	rv.add_child(eye_hdr)

	var eye_frame := PanelContainer.new()
	eye_frame.add_theme_stylebox_override("panel", _make_panel_style(Color(0.03, 0.04, 0.06, 1.0), Color(0.76, 0.62, 0.34, 0.6), 6, 1))
	rv.add_child(eye_frame)

	eye_rect = TextureRect.new()
	eye_rect.custom_minimum_size = Vector2(456, 256)
	eye_rect.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	eye_rect.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	eye_frame.add_child(eye_rect)

	insp_title = Label.new()
	insp_title.text = "Ulfrik · Master Blacksmith"
	insp_title.add_theme_color_override("font_color", Color(0.96, 0.92, 0.82))
	insp_title.add_theme_font_size_override("font_size", 18)
	rv.add_child(insp_title)

	insp_meta = Label.new()
	insp_meta.text = "Plains District · 40g · Idle"
	insp_meta.add_theme_color_override("font_color", Color(0.78, 0.81, 0.85))
	insp_meta.add_theme_font_size_override("font_size", 13)
	insp_meta.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	rv.add_child(insp_meta)

	insp_goal = Label.new()
	insp_goal.text = "Goal: ..."
	insp_goal.add_theme_color_override("font_color", Color(0.90, 0.84, 0.64))
	insp_goal.add_theme_font_size_override("font_size", 13)
	insp_goal.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	rv.add_child(insp_goal)

	emo_mood_label = Label.new()
	emo_mood_label.text = "心境 Mood: Equanimous"
	emo_mood_label.add_theme_color_override("font_color", Color(0.68, 0.88, 0.96))
	emo_mood_label.add_theme_font_size_override("font_size", 13)
	emo_mood_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	rv.add_child(emo_mood_label)

	var emo_grid := GridContainer.new()
	emo_grid.columns = 2
	emo_grid.add_theme_constant_override("h_separation", 8)
	emo_grid.add_theme_constant_override("v_separation", 3)
	rv.add_child(emo_grid)
	for ek in [["valence", "Valence", -100, 100], ["calmness", "Calmness", 0, 100], ["warmth", "Warmth", 0, 100], ["craving", "Craving", 0, 100]]:
		emo_bars[ek[0]] = _add_meter(emo_grid, ek[1], ek[2], ek[3], Color(0.45, 0.76, 0.92))

	var drv_grid := GridContainer.new()
	drv_grid.columns = 3
	drv_grid.add_theme_constant_override("h_separation", 6)
	drv_grid.add_theme_constant_override("v_separation", 3)
	rv.add_child(drv_grid)
	for dk in [["hunger", "Hunger"], ["sleepiness", "Sleep"], ["social", "Social"], ["duty", "Duty"], ["curiosity", "Curiosity"], ["boredom", "Boredom"]]:
		drive_bars[dk[0]] = _add_meter(drv_grid, dk[1], 0, 100, Color(0.88, 0.66, 0.34))

	var act_row := HBoxContainer.new()
	act_row.add_theme_constant_override("separation", 6)
	rv.add_child(act_row)

	speak_input = LineEdit.new()
	speak_input.placeholder_text = "Speak as Traveler to this citizen..."
	speak_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	speak_input.add_theme_font_size_override("font_size", 14)
	speak_input.text_submitted.connect(func(txt: String): _submit_speak(txt))
	act_row.add_child(speak_input)

	var say_btn := Button.new()
	say_btn.text = "Say"
	_style_button(say_btn, Color(0.44, 0.78, 0.96))
	say_btn.pressed.connect(func(): _submit_speak(speak_input.text))
	act_row.add_child(say_btn)

	var think_btn := Button.new()
	think_btn.text = "⚡ Think"
	_style_button(think_btn, Color(0.92, 0.74, 0.34))
	think_btn.pressed.connect(func(): think_now_requested.emit(_selected_id))
	act_row.add_child(think_btn)

	stream_text = RichTextLabel.new()
	stream_text.bbcode_enabled = true
	stream_text.size_flags_vertical = Control.SIZE_EXPAND_FILL
	stream_text.add_theme_font_size_override("normal_font_size", 14)
	stream_text.add_theme_font_size_override("bold_font_size", 14)
	stream_text.add_theme_font_size_override("italics_font_size", 14)
	stream_text.add_theme_color_override("default_color", Color(0.90, 0.88, 0.82))
	rv.add_child(stream_text)

	# ------------------------------------------------------------------
	# 4. FLOATING OVERLAYS (Show HUD pill, Centered Toast, [E] Prompt, Dialog)
	# ------------------------------------------------------------------
	show_hud_btn = Button.new()
	show_hud_btn.text = "Show HUD (H)"
	show_hud_btn.size = Vector2(120, 28)
	_style_button(show_hud_btn)
	show_hud_btn.visible = false
	show_hud_btn.pressed.connect(func(): set_hud_visible(true))
	add_child(show_hud_btn)

	toast_panel = PanelContainer.new()
	toast_panel.custom_minimum_size = Vector2(440, 34)
	toast_panel.size = Vector2(440, 34)
	toast_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.08, 0.10, 0.14, 0.94), Color(0.92, 0.74, 0.34, 0.85), 14))
	toast_panel.visible = false
	add_child(toast_panel)

	toast_label = Label.new()
	toast_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	toast_label.add_theme_color_override("font_color", Color(0.98, 0.92, 0.76))
	toast_label.add_theme_font_size_override("font_size", 15)
	toast_panel.add_child(toast_label)

	prompt_panel = PanelContainer.new()
	prompt_panel.custom_minimum_size = Vector2(390, 42)
	prompt_panel.size = Vector2(390, 42)
	prompt_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.07, 0.09, 0.13, 0.92), Color(0.92, 0.76, 0.38, 0.85), 12))
	prompt_panel.visible = false
	add_child(prompt_panel)

	prompt_label = Label.new()
	prompt_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	prompt_label.add_theme_color_override("font_color", Color(0.98, 0.94, 0.82))
	prompt_label.add_theme_font_size_override("font_size", 16)
	prompt_panel.add_child(prompt_label)

	dialog_panel = PanelContainer.new()
	dialog_panel.custom_minimum_size = Vector2(620, 200)
	dialog_panel.size = Vector2(620, 200)
	dialog_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.06, 0.08, 0.12, 0.95), Color(0.88, 0.72, 0.36, 0.9), 12, 2))
	dialog_panel.visible = false
	add_child(dialog_panel)

	var dv := VBoxContainer.new()
	dv.add_theme_constant_override("separation", 6)
	dialog_panel.add_child(dv)

	var dtop := HBoxContainer.new()
	dv.add_child(dtop)
	dialog_title = Label.new()
	dialog_title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	dialog_title.add_theme_color_override("font_color", Color(0.95, 0.80, 0.44))
	dialog_title.add_theme_font_size_override("font_size", 16)
	dtop.add_child(dialog_title)
	var dclose := Button.new()
	dclose.text = "✕ Leave"
	_style_button(dclose)
	dclose.pressed.connect(func(): close_dialog())
	dtop.add_child(dclose)

	dialog_reply = RichTextLabel.new()
	dialog_reply.bbcode_enabled = true
	dialog_reply.size_flags_vertical = Control.SIZE_EXPAND_FILL
	dialog_reply.add_theme_font_size_override("normal_font_size", 15)
	dialog_reply.add_theme_font_size_override("bold_font_size", 15)
	dialog_reply.add_theme_color_override("default_color", Color(0.94, 0.92, 0.87))
	dv.add_child(dialog_reply)

	var din_row := HBoxContainer.new()
	din_row.add_theme_constant_override("separation", 6)
	dv.add_child(din_row)
	dialog_input = LineEdit.new()
	dialog_input.placeholder_text = "Type what The Traveler says..."
	dialog_input.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	dialog_input.add_theme_font_size_override("font_size", 15)
	dialog_input.text_submitted.connect(func(txt: String):
		var clean := txt.strip_edges()
		if clean != "" and dialog_target_id != "":
			dialog_input.clear()
			dialog_reply.text = "[i]You:[/i] “%s”\n[color=#9ec5e6]Listening for response...[/color]" % clean
			speak_submitted.emit(dialog_target_id, clean)
	)
	din_row.add_child(dialog_input)
	var dsend := Button.new()
	dsend.text = "Speak"
	_style_button(dsend, Color(0.42, 0.78, 0.96))
	dsend.pressed.connect(func(): dialog_input.text_submitted.emit(dialog_input.text))
	din_row.add_child(dsend)

	_sync_viewport_size()

func _add_meter(parent: Control, label_txt: String, min_v: float, max_v: float, fill_col: Color) -> Dictionary:
	var box := VBoxContainer.new()
	box.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	box.add_theme_constant_override("separation", 1)
	parent.add_child(box)

	var lbl := Label.new()
	lbl.text = "%s: 50" % label_txt
	lbl.add_theme_font_size_override("font_size", 12)
	lbl.add_theme_color_override("font_color", Color(0.84, 0.86, 0.90))
	box.add_child(lbl)

	var pb := ProgressBar.new()
	pb.min_value = min_v
	pb.max_value = max_v
	pb.value = (min_v + max_v) * 0.5
	pb.show_percentage = false
	pb.custom_minimum_size = Vector2(0, 9)
	var bg := StyleBoxFlat.new(); bg.bg_color = Color(0.14, 0.16, 0.20, 0.9); bg.set_corner_radius_all(3)
	var fg := StyleBoxFlat.new(); fg.bg_color = fill_col; fg.set_corner_radius_all(3)
	pb.add_theme_stylebox_override("background", bg)
	pb.add_theme_stylebox_override("fill", fg)
	box.add_child(pb)
	return { "label": lbl, "bar": pb, "title": label_txt }

func _submit_speak(txt: String) -> void:
	var clean := txt.strip_edges()
	speak_input.release_focus()
	if clean != "" and _selected_id != "":
		speak_input.clear()
		speak_submitted.emit(_selected_id, clean)

func is_typing() -> bool:
	return (speak_input != null and speak_input.has_focus()) or (dialog_input != null and dialog_input.has_focus())

func set_hud_visible(vis: bool) -> void:
	hud_visible = vis
	hud_root.visible = vis
	show_hud_btn.visible = not vis
	hud_toggled.emit(vis)

func set_sim_running(running: bool) -> void:
	run_btn.text = "⏸ Pause" if running else "▶ Run"

func set_play_mode(active: bool) -> void:
	play_btn.text = "👁 Observer [P]" if active else "🧭 Play [P]"

func set_clock(text: String, hour: float) -> void:
	clock_label.text = text
	if not time_slider.has_focus():
		_updating_slider = true
		time_slider.value = hour
		_updating_slider = false

func show_toast(msg: String) -> void:
	toast_label.text = msg
	toast_panel.visible = true
	toast_timer = 3.2
	_sync_viewport_size()

func set_interact_prompt(text: String) -> void:
	if text == "":
		prompt_panel.visible = false
	else:
		prompt_label.text = "[E] " + text
		prompt_panel.visible = true
		_sync_viewport_size()

func open_dialog(agent: CitizenAgent) -> void:
	dialog_target_id = agent.id
	dialog_title.text = "Speaking with %s (%s)" % [agent.display_name, agent.role]
	dialog_reply.text = "“%s”" % agent.last_speech if agent.last_speech != "" else "[i]%s turns to listen attentively.[/i]" % agent.display_name
	dialog_panel.visible = true
	_sync_viewport_size()
	dialog_input.grab_focus()

func update_dialog_reply(speaker: String, reply: String) -> void:
	if dialog_panel.visible:
		dialog_reply.text = "[b]%s:[/b] “%s”" % [speaker, reply]

func close_dialog() -> void:
	var was_open := dialog_panel.visible
	dialog_panel.visible = false
	dialog_target_id = ""
	if was_open:
		dialog_closed.emit()

func build_roster(agents: Array) -> void:
	for ch in roster_box.get_children():
		ch.queue_free()
	roster_cards.clear()

	for a in agents:
		var card := PanelContainer.new()
		card.add_theme_stylebox_override("panel", _make_panel_style(Color(0.09, 0.11, 0.15, 0.90), Color(a.badge_color.r, a.badge_color.g, a.badge_color.b, 0.55), 8))
		roster_box.add_child(card)

		var cv := VBoxContainer.new()
		cv.add_theme_constant_override("separation", 3)
		card.add_child(cv)

		var name_btn := Button.new()
		name_btn.text = "%s · %s" % [a.display_name, a.role]
		name_btn.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		name_btn.alignment = HORIZONTAL_ALIGNMENT_LEFT
		_style_button(name_btn, a.badge_color)
		var aid: String = a.id
		name_btn.pressed.connect(func(): agent_selected.emit(aid))
		cv.add_child(name_btn)

		var sub_lbl := Label.new()
		sub_lbl.text = "%s · %dg · %s" % [a.current_district, a.gold, a.emotion]
		sub_lbl.add_theme_font_size_override("font_size", 13)
		sub_lbl.add_theme_color_override("font_color", Color(0.80, 0.82, 0.86))
		sub_lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
		cv.add_child(sub_lbl)

		var btn_r := HBoxContainer.new()
		btn_r.add_theme_constant_override("separation", 5)
		cv.add_child(btn_r)

		var fb := Button.new()
		fb.text = "Follow"
		_style_button(fb)
		fb.pressed.connect(func(): agent_follow_requested.emit(aid))
		btn_r.add_child(fb)

		var faceb := Button.new()
		faceb.text = "Face"
		_style_button(faceb)
		faceb.pressed.connect(func(): agent_face_requested.emit(aid))
		btn_r.add_child(faceb)

		roster_cards[aid] = { "card": card, "sub": sub_lbl, "color": a.badge_color }
		_create_world_label(aid, a.display_name, a.badge_color)
	_create_world_label("player", "🧭 The Traveler", Color(0.43, 0.78, 1.0))

func _create_world_label(wid: String, title: String, col: Color) -> void:
	var vb := VBoxContainer.new()
	vb.mouse_filter = Control.MOUSE_FILTER_IGNORE
	vb.alignment = BoxContainer.ALIGNMENT_END
	labels_layer.add_child(vb)

	var sp_panel := PanelContainer.new()
	sp_panel.mouse_filter = Control.MOUSE_FILTER_IGNORE
	sp_panel.add_theme_stylebox_override("panel", _make_panel_style(Color(0.06, 0.08, 0.12, 0.92), col, 8, 1))
	sp_panel.visible = false
	vb.add_child(sp_panel)

	var sp_lbl := Label.new()
	sp_lbl.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	sp_lbl.custom_minimum_size = Vector2(240, 0)
	sp_lbl.add_theme_font_size_override("font_size", 13)
	sp_lbl.add_theme_color_override("font_color", Color(0.96, 0.94, 0.88))
	sp_panel.add_child(sp_lbl)

	var pill := PanelContainer.new()
	pill.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var psb := _make_panel_style(Color(0.06, 0.08, 0.11, 0.82), col, 10, 1)
	psb.content_margin_left = 8; psb.content_margin_right = 8; psb.content_margin_top = 3; psb.content_margin_bottom = 3
	pill.add_theme_stylebox_override("panel", psb)
	vb.add_child(pill)

	var nl := Label.new()
	nl.text = title
	nl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	nl.add_theme_font_size_override("font_size", 13)
	nl.add_theme_color_override("font_color", Color(0.95, 0.93, 0.88))
	pill.add_child(nl)

	world_labels[wid] = { "root": vb, "speech": sp_panel, "speech_lbl": sp_lbl }

func refresh_roster(agents: Array, selected_id: String, notice_notes: Array) -> void:
	_selected_id = selected_id
	for a in agents:
		if not roster_cards.has(a.id):
			continue
		var rec: Dictionary = roster_cards[a.id]
		var thinking_tag := " ⚡" if a.is_thinking else ""
		var home_tag := "" if a.housed else " [Homeless]"
		var col_tag := " 🆘[COLLAPSED]" if a.collapsed else ""
		(rec["sub"] as Label).text = "%s · %dg%s%s · %s%s" % [a.current_district, a.gold, home_tag, col_tag, a.emotion, thinking_tag]
		var col: Color = rec["color"]
		var is_sel: bool = (str(a.id) == selected_id)
		(rec["card"] as PanelContainer).add_theme_stylebox_override(
			"panel",
			_make_panel_style(Color(0.14, 0.17, 0.23, 0.95) if is_sel else Color(0.09, 0.11, 0.15, 0.88), col if is_sel else Color(col.r, col.g, col.b, 0.45), 8, 2 if is_sel else 1)
		)

	var nlines: PackedStringArray = []
	for note in notice_notes.slice(0, 4):
		if note is Dictionary:
			nlines.append("• [b]%s:[/b] %s" % [str(note.get("author", "Town")), str(note.get("text", ""))])
	notice_label.text = "\n".join(nlines) if nlines.size() > 0 else "[i]No notices pinned today.[/i]"

func refresh_inspector(agent: CitizenAgent) -> void:
	if agent == null:
		return
	_selected_id = agent.id
	if agent.eye_viewport != null:
		eye_rect.texture = agent.eye_viewport.get_texture()
	insp_title.text = "%s · %s" % [agent.display_name, agent.role]
	var inv_str := ", ".join(PackedStringArray(agent.inventory.map(func(x): return str(x)))) if agent.inventory.size() > 0 else "empty"
	var key_str := ", ".join(PackedStringArray(agent.keys.map(func(x): return str(x)))) if agent.keys.size() > 0 else "NONE"
	var house_str := "Housed" if agent.housed else "HOMELESS"
	var debt_parts: PackedStringArray = []
	for dk in agent.debts.keys():
		if int(agent.debts[dk]) > 0:
			debt_parts.append("%s:%dg" % [str(dk), int(agent.debts[dk])])
	var debt_str := (" · Debts:[%s]" % ", ".join(debt_parts)) if debt_parts.size() > 0 else ""
	var col_str := " · 🆘COLLAPSED" if agent.collapsed else ""
	insp_meta.text = "%s · %dg · %s%s%s · Keys: [%s] · Pack: [%s]" % [agent.current_district, agent.gold, house_str, col_str, debt_str, key_str, inv_str]
	insp_goal.text = "Goal: %s" % str(agent.get_active_goal().get("summary", "Living in Whiterun"))

	var emo := agent.emotional_state
	emo_mood_label.text = "心境 %s — %s" % [str(emo.get("mood", agent.emotion)), str(emo.get("moodCause", ""))]
	for ek in emo_bars.keys():
		var v := float(emo.get(ek, 50.0))
		(emo_bars[ek]["bar"] as ProgressBar).value = v
		(emo_bars[ek]["label"] as Label).text = "%s: %d" % [emo_bars[ek]["title"], int(round(v))]
	for dk in drive_bars.keys():
		var dv := float(agent.drives.get(dk, 0.0))
		(drive_bars[dk]["bar"] as ProgressBar).value = dv
		(drive_bars[dk]["label"] as Label).text = "%s: %d" % [drive_bars[dk]["title"], int(round(dv))]

	var parts: PackedStringArray = []
	parts.append("[b][color=#e8c87a]FIVE AGGREGATES[/color] · [color=#64d2ff]色 Sense[/color] · [color=#ff85a1]受 Feel[/color] · [color=#fff3d6]想 Think[/color] · [color=#ffb84d]行 Act[/color] · [color=#c59bff]识 Imprint[/color][/b]")
	for th in agent.thoughts.slice(0, 5):
		if not (th is Dictionary): continue
		var tl: String = str(th.get("timeLabel", ""))
		var rupa: String = str(th.get("rupa_sense", th.get("visual_observation", ""))).strip_edges()
		var vedana: String = str(th.get("vedana_feeling", "")).strip_edges()
		var vtone: String = str(th.get("vedana_tone", "")).strip_edges()
		var sanna: String = str(th.get("sanna_thought", th.get("inner_thought", ""))).strip_edges()
		var sankhara: String = str(th.get("goal_summary", "")).strip_edges()
		var vinnana: String = str(th.get("vinnana_imprint", "")).strip_edges()
		var sp: String = str(th.get("speech", "")).strip_edges()
		var block := "\n[color=#8fa9c4]%s[/color] [b][color=#f0e6cc]%s[/color][/b]" % [tl, str(th.get("emotion", ""))]
		if rupa != "":
			block += "\n  [color=#64d2ff][b]色[/b] %s[/color]" % rupa
		if vedana != "":
			var tone_tag := (" (%s)" % vtone) if vtone != "" else ""
			block += "\n  [color=#ff85a1][b]受%s[/b] %s[/color]" % [tone_tag, vedana]
		if sanna != "":
			block += "\n  [color=#fff3d6][b]想[/b] %s[/color]" % sanna
		if sankhara != "":
			block += "\n  [color=#ffb84d][b]行[/b] %s[/color]" % sankhara
		if vinnana != "":
			block += "\n  [color=#c59bff][b]识[/b] %s[/color]" % vinnana
		if sp != "":
			block += "\n  [color=#ffe27a][b]💬 “%s”[/b][/color]" % sp
		parts.append(block)
	if agent.long_term_memories.size() > 0:
		parts.append("\n[color=#c59bff][b]LONG-TERM MEMORIES (识)[/b][/color]")
		for m in agent.long_term_memories.slice(0, 4):
			parts.append("• " + (str(m.get("summary", m)) if m is Dictionary else str(m)))
	if agent.dreams.size() > 0:
		parts.append("\n[color=#b9a4f5][b]RECENT REM DREAMS[/b][/color]")
		var d0 = agent.dreams[0]
		if d0 is Dictionary:
			parts.append("☾ [b]%s[/b]: %s" % [str(d0.get("title", "Dream")), str(d0.get("summary", ""))])
	stream_text.text = "\n".join(parts)

func update_world_labels(cam: Camera3D, agents: Array, player: PlayerController, selected_id: String, hide_player_label: bool) -> void:
	if cam == null:
		return
	for a in agents:
		_project_label(cam, a.id, a.global_position + Vector3(0, 2.08, 0), a.last_speech if a.speech_timer > 0.0 else "", a.id == selected_id, a.is_sleeping())
	if player != null:
		if hide_player_label:
			if world_labels.has("player"): world_labels["player"]["root"].visible = false
		else:
			_project_label(cam, "player", player.global_position + Vector3(0, 2.08, 0), player.last_speech if player.speech_timer > 0.0 else "", false, false)

func _project_label(cam: Camera3D, wid: String, wpos: Vector3, speech: String, is_sel: bool, sleeping: bool) -> void:
	if not world_labels.has(wid):
		return
	var rec: Dictionary = world_labels[wid]
	var root: Control = rec["root"]
	if cam.is_position_behind(wpos):
		root.visible = false
		return
	var sp := cam.unproject_position(wpos)
	var dist := cam.global_position.distance_to(wpos)
	root.visible = true
	var sp_panel: PanelContainer = rec["speech"]
	if speech != "":
		(rec["speech_lbl"] as Label).text = "“%s”" % speech
		if not sp_panel.visible:
			sp_panel.visible = true
			root.reset_size()
	else:
		if sp_panel.visible:
			sp_panel.visible = false
			root.reset_size()
	root.modulate.a = 0.35 if (speech == "" and not is_sel and (sleeping or dist > 42.0)) else 1.0
	var vp := get_viewport_rect().size
	var px := clampf(sp.x - root.size.x * 0.5, 8.0, maxf(8.0, vp.x - root.size.x - 8.0))
	var py := clampf(sp.y - root.size.y, 56.0, maxf(56.0, vp.y - root.size.y - 8.0))
	root.position = Vector2(px, py)

func _process(dt: float) -> void:
	if toast_timer > 0.0:
		toast_timer -= dt
		if toast_timer <= 0.0:
			toast_panel.visible = false
