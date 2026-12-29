extends SceneTree
## Plays one scene for a number of ticks, for scripts/playtest.mjs: applies input actions at their
## ticks, compares properties with what a scenario expects, and records what it is asked for. The
## plan is a JSON file named after `--`; the result goes in the file that the plan names.
##
## A tick is a physics tick. Inputs of tick N arrive before the nodes process it, and expectations
## of tick N read the scene after it. The first tick of the scene is 1.

const TREE_LIMIT := 200  # nodes in one report, so that an agent can read it
const VALUE_LIMIT := 200  # characters of one value
const CHANNEL_ERROR := 2  # of 255: what drivers differ in for the same frame

var _plan: Dictionary
var _result := {"finished": false, "failures": []}
var _tick := 0
var _started := false
var _done := false
var _first_frame := true
var _frame_times: PackedFloat64Array = []
var _last_frame := 0


func _initialize() -> void:
	_plan = JSON.parse_string(FileAccess.get_file_as_string(OS.get_cmdline_user_args()[0]))
	if DisplayServer.get_name() == "headless":
		# It ignores --resolution, and starts at 64x64. The root takes a size once it is in the tree,
		# which is before the autoloads and the scene are.
		var size := Vector2i(int(_plan.viewport[0]), int(_plan.viewport[1]))
		root.tree_entered.connect(func() -> void: root.size = size)
	Input.use_accumulated_input = false
	_result.renderer = _renderer()
	_result.user_folder = OS.get_user_data_dir()
	for input: Dictionary in _plan.inputs:
		var action: String = input.get("press", input.get("release", ""))
		if not InputMap.has_action(action):
			_fail({"input": input, "message": 'the project has no input action "%s"' % action})
	if _result.failures.is_empty():
		seed(int(_plan.seed))
		var error := change_scene_to_file(_plan.scene)
		if error != OK:
			_fail({"message": "%s doesn't load: %s" % [_plan.scene, error_string(error)]})
	if not _result.failures.is_empty():
		_finish()


func _physics_process(_delta: float) -> bool:
	if _done:
		return false
	if not _started:
		# The scene is in the tree after the first call, and its nodes process from here on.
		if current_scene == null:
			return false
		_started = true
		_last_frame = Time.get_ticks_usec()
	_check(_tick)
	if _tick == int(_plan.ticks):
		_frame_times.append((Time.get_ticks_usec() - _last_frame) / 1000.0)
		_done = true
		_complete()
		return false
	_tick += 1
	for input: Dictionary in _plan.inputs:
		if int(input.tick) == _tick:
			_send(input)
	return false


func _process(_delta: float) -> bool:
	if _plan.measure and _started and not _done:
		# The first frame lasts from the scene's first tick to the second call.
		if _first_frame:
			_first_frame = false
			return false
		var now := Time.get_ticks_usec()
		_frame_times.append((now - _last_frame) / 1000.0)
		_last_frame = now
	return false


func _finalize() -> void:
	# The game can end itself, such as with `get_tree().quit()`.
	if not _result.finished:
		_result.ticks = _tick
		_save()


func _send(input: Dictionary) -> void:
	var event := InputEventAction.new()
	event.pressed = input.has("press")
	event.action = input.get("press", input.get("release", ""))
	event.strength = float(input.get("strength", 1.0)) if event.pressed else 0.0
	Input.parse_input_event(event)
	Input.flush_buffered_events()


func _check(tick: int) -> void:
	for expected: Dictionary in _plan.expect:
		if int(expected.tick) != tick:
			continue
		var node := _find(expected.node)
		if node == null:
			_fail({"expect": expected, "message": "there is no node %s" % expected.node})
			continue
		var actual: Variant = node.get_indexed(NodePath(expected.property))
		if not _matches(actual, expected):
			_fail({"expect": expected, "actual": _short(_plain(actual))})


func _find(path: String) -> Node:
	if path.begins_with("/"):
		return root.get_node_or_null(path)
	return current_scene.get_node_or_null(path) if current_scene else null


func _matches(actual: Variant, expected: Dictionary) -> bool:
	var plain: Variant = _plain(actual)
	if expected.has("equals"):
		return _equal(plain, expected.equals, float(expected.get("within", 0.0)))
	if not (plain is float or plain is int):
		return false
	return (
		plain >= float(expected.get("at_least", -INF))
		and plain <= float(expected.get("at_most", INF))
	)


func _equal(actual: Variant, wanted: Variant, within: float) -> bool:
	if actual is Array and wanted is Array:
		if actual.size() != wanted.size():
			return false
		for index in actual.size():
			if not _equal(actual[index], wanted[index], within):
				return false
		return true
	if (actual is float or actual is int) and (wanted is float or wanted is int):
		return absf(actual - wanted) <= within or is_equal_approx(actual, wanted)
	return typeof(actual) == typeof(wanted) and actual == wanted


## A value as JSON has it: vectors and colors as lists of numbers, anything else as Godot's text.
func _plain(value: Variant) -> Variant:
	match typeof(value):
		TYPE_NIL, TYPE_BOOL, TYPE_INT, TYPE_FLOAT:
			return value
		TYPE_STRING, TYPE_STRING_NAME, TYPE_NODE_PATH:
			return str(value)
		TYPE_VECTOR2, TYPE_VECTOR2I:
			return [value.x, value.y]
		TYPE_VECTOR3, TYPE_VECTOR3I:
			return [value.x, value.y, value.z]
		TYPE_COLOR:
			return [value.r, value.g, value.b, value.a]
	return str(value)


## A value for a report.
func _short(value: Variant) -> Variant:
	if value is String and value.length() > VALUE_LIMIT:
		return "%s… (%d characters)" % [value.left(VALUE_LIMIT), value.length()]
	return value


func _complete() -> void:
	if _plan.has("tree"):
		_report_tree()
	if _plan.measure:
		_report_measurements()
	if _plan.has("frame"):
		await RenderingServer.frame_post_draw
		_capture()
	_result.finished = true
	_finish()


func _finish() -> void:
	_done = true
	_result.finished = true
	_result.ticks = _tick
	_result.viewport = [root.size.x, root.size.y]
	_save()
	quit()


func _save() -> void:
	var file := FileAccess.open(_plan.result, FileAccess.WRITE)
	file.store_string(JSON.stringify(_result))
	file.close()


func _fail(failure: Dictionary) -> void:
	failure.tick = _tick
	_result.failures.append(failure)


func _renderer() -> Dictionary:
	if DisplayServer.get_name() == "headless":
		return {"name": "headless"}
	var adapter := RenderingServer.get_video_adapter_name()
	return {
		"name": RenderingServer.get_current_rendering_method(),
		"driver": RenderingServer.get_current_rendering_driver_name(),
		"adapter": adapter,
		"api": RenderingServer.get_video_adapter_api_version(),
		"software":
		(
			RegEx.create_from_string("(?i)llvmpipe|softpipe|swiftshader|swrast|WARP").search(
				adapter
			)
			!= null
		),
	}


func _report_tree() -> void:
	var from := _find(_plan.tree.node)
	if from == null:
		_fail({"message": "there is no node %s" % _plan.tree.node})
		return
	var left := [TREE_LIMIT]
	_result.tree = _describe(from, int(_plan.tree.depth), left)
	_result.truncated = left[0] < 0


func _describe(node: Node, depth: int, left: Array) -> Dictionary:
	left[0] -= 1
	var report := {"name": str(node.name), "type": node.get_class()}
	var script: Script = node.get_script()
	if script:
		report.script = script.resource_path
	for property: String in _plan.tree.properties:
		var value: Variant = node.get_indexed(NodePath(property))
		if value != null:
			report.get_or_add("properties", {})[property] = _short(_plain(value))
	if node.get_child_count() > 0:
		if depth == 0 or left[0] <= 0:
			report.hidden_children = node.get_child_count()
			if depth > 0:
				left[0] = -1
			return report
		report.children = []
		for child in node.get_children():
			if left[0] <= 0:
				left[0] = -1
				report.hidden_children = node.get_child_count() - report.children.size()
				break
			report.children.append(_describe(child, depth - 1, left))
	return report


func _report_measurements() -> void:
	var times := _frame_times.duplicate()
	times.sort()
	var at := func(share: float) -> float:
		return snappedf(times[int((times.size() - 1) * share)], 0.001) if times else 0.0
	_result.measurements = {
		"frames": times.size(),
		"frame_ms":
		{"median": at.call(0.5), "p95": at.call(0.95), "p99": at.call(0.99), "max": at.call(1.0)},
		"memory_bytes": int(Performance.get_monitor(Performance.MEMORY_STATIC)),
		"memory_peak_bytes": int(Performance.get_monitor(Performance.MEMORY_STATIC_MAX)),
		"video_memory_bytes": int(Performance.get_monitor(Performance.RENDER_VIDEO_MEM_USED)),
		"objects": int(Performance.get_monitor(Performance.OBJECT_COUNT)),
		"nodes": int(Performance.get_monitor(Performance.OBJECT_NODE_COUNT)),
		"orphan_nodes": int(Performance.get_monitor(Performance.OBJECT_ORPHAN_NODE_COUNT)),
		"draw_calls": int(Performance.get_monitor(Performance.RENDER_TOTAL_DRAW_CALLS_IN_FRAME)),
	}


func _capture() -> void:
	var texture := root.get_texture()
	var frame := texture.get_image() if texture else null
	if DisplayServer.get_name() == "headless" or frame == null or frame.is_empty():
		_fail({"message": "Godot drew no frame: it has no renderer"})
		return
	frame.convert(Image.FORMAT_RGBA8)
	_result.frame = {"width": frame.get_width(), "height": frame.get_height()}
	frame.save_png(_plan.frame.file)
	if not _plan.frame.has("baselines"):
		return
	var place := (
		"%s/%s-%s/%dx%d/%s.png"
		% [
			_plan.frame.baselines,
			_result.renderer.name,
			_slug(_result.renderer.adapter),
			frame.get_width(),
			frame.get_height(),
			_plan.frame.name,
		]
	)
	_result.baseline = place
	if not FileAccess.file_exists(place):
		_fail({"message": "no reference"})
		return
	_compare(frame, Image.load_from_file(place))


## The adapter without what changes with a driver's version, such as "(LLVM 22.1.2, 256 bits)".
func _slug(adapter: String) -> String:
	var plain := RegEx.create_from_string("\\(.*?\\)|/.*").sub(adapter, "", true)
	var words := RegEx.create_from_string("[^a-z0-9]+").sub(plain.to_lower(), "-", true)
	return words.trim_prefix("-").trim_suffix("-")


func _compare(frame: Image, reference: Image) -> void:
	reference.convert(Image.FORMAT_RGBA8)
	var width := frame.get_width()
	var ours := frame.get_data()
	var theirs := reference.get_data()
	var allowed := int(_plan.frame.get("channel", CHANNEL_ERROR))
	var different := 0
	var marks := Image.create(width, frame.get_height(), false, Image.FORMAT_RGBA8)
	marks.fill(Color.BLACK)
	for y in frame.get_height():
		var from := y * width * 4
		if ours.slice(from, from + width * 4) == theirs.slice(from, from + width * 4):
			continue
		for x in width:
			var at := from + x * 4
			for channel in 4:
				if absi(ours[at + channel] - theirs[at + channel]) > allowed:
					different += 1
					marks.set_pixel(x, y, Color.RED)
					break
	var share := float(different) / (width * frame.get_height())
	_result.comparison = {
		"different_pixels": different, "share": share, "allowed_share": _plan.frame.share
	}
	if share > float(_plan.frame.share):
		marks.save_png(_plan.frame.difference)
		_fail(
			{
				"message": "the frame differs from its reference",
				"expected": "at most %.3f%% of the pixels" % (100.0 * _plan.frame.share),
				"actual": "%.3f%%, %d pixels" % [100.0 * share, different],
			}
		)
