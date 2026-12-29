extends SceneTree
## Loads every script, scene and resource of the project, so that Godot reports one that is broken
## or refers to a missing file. Prints `##<path>` before each (scripts/godot.mjs). An addon's files
## load with what uses them.

const KINDS := ["gd", "tscn", "scn", "tres", "res", "gdshader"]


func _initialize() -> void:
	_load_folder("res://")
	quit()


func _load_folder(folder: String) -> void:
	if FileAccess.file_exists(folder.path_join(".gdignore")):
		return
	for file in DirAccess.get_files_at(folder):
		if file.get_extension() in KINDS:
			print("##", folder.path_join(file))
			load(folder.path_join(file))
	for child in DirAccess.get_directories_at(folder):
		if not child.begins_with(".") and folder.path_join(child) != "res://addons":
			_load_folder(folder.path_join(child))
