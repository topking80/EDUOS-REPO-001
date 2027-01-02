"""Reimport only our freshly generated APP-03 draft in a clean Blender process."""
import sys

import bmesh
import bpy


def check(obj, bounds, volume):
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    mesh.transform(obj.matrix_world)
    # Merge glTF normal seams on this measurement copy only.
    bmesh.ops.remove_doubles(mesh, verts=list(mesh.verts), dist=1e-8)
    if len(mesh.verts) != 8 or not all(edge.is_contiguous for edge in mesh.edges):
        raise ValueError(f"{obj.name}: expected eight corners and closed oriented edges")
    for axis, expected in enumerate(bounds):
        values = [v.co[axis] * 1000 for v in mesh.verts]
        if any(min(abs(x - limit) for limit in expected) > 0.1 for x in values):
            raise ValueError(f"{obj.name}: unexpected corner on axis {axis}")
        print(obj.name, axis, min(values), max(values))
    measured = mesh.calc_volume(signed=True) * 1e9
    print(obj.name, measured, "mm³")
    if abs(measured - volume) > 1:
        raise ValueError(f"{obj.name}: wrong signed volume")
    z = sorted(v.co.z * 1000 for v in mesh.verts)
    mesh.free()
    return z


def check_pair(objects):
    if set(objects.keys()) != {"Base", "Top"}:
        raise ValueError("Expected only Base and Top")
    base = check(objects["Base"], [(-50, 50), (-30, 30), (0, 20)], 120000)
    top = check(objects["Top"], [(-20, 20), (-15, 15), (20, 40)], 24000)
    # All eight facing corners must share z=20 mm within float export noise.
    contact = base[-4:] + top[:4]
    if not all(abs(z - 20) <= 0.00001 for z in contact) or max(contact) - min(contact) > 0.00001:
        raise ValueError("Expected shared contact plane at z=20 mm")


if __name__ == "__main__":
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=sys.argv[sys.argv.index("--") + 1])
    check_pair(bpy.context.scene.objects)
