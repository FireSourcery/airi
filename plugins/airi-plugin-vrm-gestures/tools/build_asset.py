"""Builds one glTF asset from a shape written as a Blender script.

    blender -b --factory-startup --python-exit-code 1 -P tools/build_asset.py -- --shape SHAPE.py --out ASSET.glb [--set KEY=VALUE]...

SHAPE.py defines build(options), which fills the empty scene: meshes at their true size in meters, perhaps one armature
with its actions, and materials whose base color image is the shape and whose emission image is the noise. options
holds the --set pairs, as text.

In Blender she faces -Y, with X to her left and Z up. The file is written with Y up, as glTF has it. The scene runs at
30 frames a second, and a clip starts at frame 0.
"""
import argparse
import importlib.util
import json
import os
import struct
import sys

import bpy

FPS = 30


def arguments():
    parser = argparse.ArgumentParser(prog='build_asset.py')
    parser.add_argument('--shape', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--set', action='append', default=[], metavar='KEY=VALUE')
    given = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    return os.path.abspath(given.shape), os.path.abspath(given.out), dict(pair.split('=', 1) for pair in given.set)


def load(path):
    # The shape's folder holds a character's files: no compiled copy of the script is left there.
    sys.dont_write_bytecode = True
    spec = importlib.util.spec_from_file_location('shape', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def settle():
    """Applies every transform, and gives each action a track of its name: the exporter names a clip after its track."""
    for thing in bpy.data.objects:
        thing.select_set(True)
    armatures = [thing for thing in bpy.data.objects if thing.type == 'ARMATURE']
    bpy.context.view_layer.objects.active = (armatures or list(bpy.data.objects))[0]
    bpy.ops.object.mode_set(mode='OBJECT')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for armature in armatures:
        data = armature.animation_data or armature.animation_data_create()
        data.action = None
        for action in bpy.data.actions:
            track = data.nla_tracks.new()
            track.name = action.name
            strip = track.strips.new(action.name, 0, action)
            if getattr(strip, 'action_slot', True) is None and action.slots:
                strip.action_slot = action.slots[0]


def report(out):
    with open(out, 'rb') as file:
        data = file.read()
    doc = json.loads(data[20:20 + struct.unpack_from('<I', data, 12)[0]])
    meshes = sum(len(mesh['primitives']) for mesh in doc.get('meshes', []))
    bones = len(doc['skins'][0]['joints']) if doc.get('skins') else 0
    clips = [f"{clip.get('name')} {max(doc['accessors'][sampler['input']]['max'][0] for sampler in clip['samplers']):.3g} s" for clip in doc.get('animations', [])]
    print(', '.join([f"{os.path.basename(out)}: {meshes} mesh{'' if meshes == 1 else 'es'}", f'{bones} bones', *clips, f'{round(len(data) / 1024)} KB']))


def main():
    shape, out, options = arguments()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.fps, scene.frame_start = FPS, 0
    load(shape).build(options)
    settle()
    os.makedirs(os.path.dirname(out), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out, export_format='GLB', export_yup=True, export_skins=True, export_animations=True,
        export_animation_mode='NLA_TRACKS', export_frame_range=False, export_image_format='AUTO', export_materials='EXPORT')
    report(out)


main()
