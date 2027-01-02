"""Run with Blender -b --factory-startup --python-exit-code 1 -P test-volume.py."""
import runpy
from pathlib import Path

import bpy

check_pair = runpy.run_path(str(Path(__file__).with_name("check-volume.py")))["check_pair"]
bpy.ops.wm.read_factory_settings(use_empty=True)
for name, z, scale in [
    ("Base", 0.01, (0.05, 0.03, 0.01)),
    ("Top", 0.03, (0.02, 0.015, 0.01)),
]:
    bpy.ops.mesh.primitive_cube_add(size=2, location=(0, 0, z))
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
objects = bpy.context.scene.objects
for offset_mm in (0, 0.05, -0.05):
    objects["Top"].location.z = 0.03 + offset_mm / 1000
    bpy.context.view_layer.update()
    try:
        check_pair(objects)
    except ValueError as error:
        if not offset_mm or "shared contact plane" not in str(error):
            raise
    else:
        if offset_mm:
            raise AssertionError(f"Accepted offset {offset_mm} mm")
