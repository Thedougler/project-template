extends SceneTree
## Runs every function `test_*` of every `res://tests/**/test_*.gd`, each on an instance of its own.
## A test fails when Godot reports an error in it, such as a failed `assert`. Prints
## `##<file>::<function>` before each (scripts/godot.mjs). With a folder or file and a function
## after `--`, it runs those alone; an empty function means all of them.

var _place := "res://tests"
var _only := ""


func _initialize() -> void:
	_run()


func _run() -> void:
	var arguments := OS.get_cmdline_user_args()
	if arguments:
		_place = arguments[0]
		_only = arguments[1]
	await process_frame  # The autoloads are ready.
	await _run_folder("res://tests")
	quit()


func _run_folder(folder: String) -> void:
	if not DirAccess.dir_exists_absolute(folder):
		return
	for file in DirAccess.get_files_at(folder):
		var path := folder.path_join(file)
		var chosen := path == _place or path.begins_with(_place.path_join(""))
		if chosen and file.begins_with("test_") and file.get_extension() == "gd":
			await _run_file(path)
	for child in DirAccess.get_directories_at(folder):
		await _run_folder(folder.path_join(child))


func _run_file(path: String) -> void:
	print("##", path)
	var script: GDScript = load(path)
	if script == null or not script.can_instantiate():
		push_error("%s has no class to test" % path)
		return
	var tests := script.get_script_method_list().filter(
		func(method: Dictionary) -> bool: return method.name.begins_with("test_")
	)
	if tests.is_empty():
		push_error("%s has no function `test_*`" % path)
	for test: Dictionary in tests:
		if _only and test.name != _only:
			continue
		print("##", path, "::", test.name)
		var instance: Object = script.new()
		if instance is Node:
			root.add_child(instance)
		await instance.call(test.name)
		if not instance is RefCounted:
			instance.free()
