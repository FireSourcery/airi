"""A strip on two bones that opens: the smallest asset with every part in it. For the tests."""
import math

import bpy


def image(name, value):
    picture = bpy.data.images.new(name, 4, 4, alpha=True)
    picture.pixels = [value, value, value, 1.0] * 16
    picture.pack()
    return picture


def build(options):
    length = float(options.get('length', 1))
    scene = bpy.context.scene

    corners = [(x, 0, z) for x in (0, length / 2, length) for z in (0, 0.1)]
    mesh = bpy.data.meshes.new('strip')
    mesh.from_pydata(corners, [], [(0, 2, 3, 1), (2, 4, 5, 3)])
    uv = mesh.uv_layers.new(name='UVMap')
    for loop in mesh.loops:
        at = mesh.vertices[loop.vertex_index].co
        uv.data[loop.index].uv = (at.x / length, at.z / 0.1)
    strip = bpy.data.objects.new('Strip', mesh)
    scene.collection.objects.link(strip)

    material = bpy.data.materials.new('core')
    nodes, links = material.node_tree.nodes, material.node_tree.links
    shader = next(node for node in nodes if node.type == 'BSDF_PRINCIPLED')
    for name, value, socket in (('shape', 0.5, 'Base Color'), ('noise', 0.25, 'Emission Color')):
        texture = nodes.new('ShaderNodeTexImage')
        texture.image = image(name, value)
        links.new(texture.outputs['Color'], shader.inputs[socket])
    shader.inputs['Emission Strength'].default_value = 1
    mesh.materials.append(material)

    data = bpy.data.armatures.new('Armature')
    armature = bpy.data.objects.new('Armature', data)
    scene.collection.objects.link(armature)
    bpy.context.view_layer.objects.active = armature
    bpy.ops.object.mode_set(mode='EDIT')
    root = data.edit_bones.new('root')
    root.head, root.tail = (0, 0, 0), (length / 2, 0, 0)
    tip = data.edit_bones.new('tip')
    tip.head, tip.tail, tip.parent = (length / 2, 0, 0), (length, 0, 0), root
    bpy.ops.object.mode_set(mode='OBJECT')

    for name, members in (('root', [0, 1, 2, 3]), ('tip', [4, 5])):
        strip.vertex_groups.new(name=name).add(members, 1.0, 'REPLACE')
    strip.parent = armature
    strip.modifiers.new('Armature', 'ARMATURE').object = armature

    bone = armature.pose.bones['tip']
    bone.rotation_mode = 'QUATERNION'
    armature.animation_data_create().action = bpy.data.actions.new('open')
    for frame, angle in ((0, 0), (15, math.radians(60))):
        bone.rotation_quaternion = (math.cos(angle / 2), 0, 0, math.sin(angle / 2))
        bone.keyframe_insert('rotation_quaternion', frame=frame)
