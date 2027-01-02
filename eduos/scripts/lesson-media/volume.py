"""APP-03 original composite volume draft. Run in a fresh Blender process."""
import hashlib
import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector


def block(name, dimensions, height, color):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, height / 1000))
    obj = bpy.context.object
    obj.name = name
    obj.dimensions = Vector(dimensions) / 1000
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*color, 1)
    obj.data.materials.append(material)


def label(camera, caption, y, size):
    bpy.ops.object.text_add()
    text = bpy.context.object
    text.parent = camera
    text.location = (0, y, -0.15)
    text.data.align_x = 'CENTER'
    text.data.body = caption
    text.data.size = size
    ink = bpy.data.materials.new(caption)
    ink.diffuse_color = (0.008, 0.02, 0.03, 1)
    text.data.materials.append(ink)
    text.visible_shadow = False


def still(path):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 8
    scene.cycles.use_denoising = False
    scene.render.resolution_x = scene.render.resolution_y = 960
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.render.filepath = str(path)
    scene.view_settings.view_transform = 'Standard'
    scene.world = bpy.data.worlds.new("Paper")
    scene.world.color = (0.94, 0.97, 1)
    bpy.ops.object.light_add(type='AREA', location=(-0.08, -0.12, 0.24))
    light = bpy.context.object
    light.data.energy = 2
    light.data.size = 0.15
    light.rotation_euler = (-light.location).to_track_quat('-Z', 'Y').to_euler()
    bpy.ops.object.camera_add(location=(0.2, -0.2, 0.216))
    camera = scene.camera = bpy.context.object
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = 0.16
    camera.rotation_euler = Vector((-1, 1, -1)).to_track_quat('-Z', 'Y').to_euler()
    label(camera, "How much space do both blocks fill?", 0.065, 0.008)
    label(camera, "Top: 40 x 30 x 20 mm", 0.053, 0.006)
    label(camera, "Base: 100 x 60 x 20 mm", -0.059, 0.006)
    bpy.ops.render.render(write_still=True)
    # Omit render stamps, timing and placement metadata from our own PNG.
    data = path.read_bytes()
    clean = bytearray(data[:8])
    offset = 8
    while offset < len(data):
        end = offset + 12 + int.from_bytes(data[offset:offset + 4], "big")
        if data[offset + 4:offset + 8] not in (b"eXIf", b"oFFs", b"pHYs", b"tEXt"):
            clean.extend(data[offset:end])
        offset = end
    path.write_bytes(clean)


def main(folder):
    folder.mkdir(mode=0o700)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    block("Base", (100, 60, 20), 10, (0.015, 0.15, 0.16))
    block("Top", (40, 30, 20), 30, (0.9, 0.44, 0.08))
    model = folder / "volume.glb"
    picture = folder / "volume-still.png"
    bpy.ops.export_scene.gltf(filepath=str(model), export_format='GLB',
                              export_animations=False)
    still(picture)
    assets = []
    for path in (model, picture):
        assets.append(dict(id=path.stem, path=path.name, rights="original",
                           sourceUrl=None, attribution="Original EduOS volume.py",
                           reviewReference="APP-03 volume draft, review pending",
                           sha256=hashlib.sha256(path.read_bytes()).hexdigest()))
    (folder / "asset-manifest.json").write_text(
        json.dumps(dict(version=1, assets=assets), indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
