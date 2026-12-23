"""Render the reference part. Run from the project root with Blender 5.x:
blender -b --factory-startup -P tools/render_part.py
"""
from math import cos, radians, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector, geometry

SCENE = bpy.context.scene
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)


def metal(name, roughness, grain=None, turned=False):
    """Machined aluminium with a fine directionally brushed surface."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes, connect = mat.node_tree.nodes, mat.node_tree.links.new
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (0.78, 0.82, 0.88, 1)
    shader.inputs["Metallic"].default_value = 0.94
    shader.inputs["Roughness"].default_value = roughness
    if grain:
        scale = nodes.new("ShaderNodeVectorMath")
        scale.operation = "MULTIPLY"
        scale.inputs[1].default_value = grain
        connect(nodes.new("ShaderNodeTexCoord").outputs["Object"], scale.inputs[0])
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 1
        noise.inputs["Detail"].default_value = 2
        connect(scale.outputs[0], noise.inputs["Vector"])
        contrast = nodes.new("ShaderNodeMapRange")
        contrast.inputs["From Min"].default_value = 0.28
        contrast.inputs["From Max"].default_value = 0.72
        contrast.inputs["To Min"].default_value = 0.61
        contrast.inputs["To Max"].default_value = 0.95
        connect(noise.outputs["Fac"], contrast.inputs[0])
        connect(contrast.outputs[0], shader.inputs["Base Color"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.24
        bump.inputs["Distance"].default_value = 0.11
        connect(noise.outputs["Fac"], bump.inputs["Height"])
        connect(bump.outputs[0], shader.inputs["Normal"])
    if turned:
        tangent = nodes.new("ShaderNodeTangent")
        tangent.direction_type, tangent.axis = "RADIAL", "Z"
        shader.inputs["Anisotropic"].default_value = 0.82
        connect(tangent.outputs[0], shader.inputs["Tangent"])
    return mat


materials = [
    metal("Face mill", 0.205, (0.07, 2.6, 0.1)),
    metal("Profile", 0.205, (0.10, 0.10, 2.85)),
    metal("Chamfer", 0.16),
    metal("Boring", 0.185, turned=True),
    metal("Bore wall", 0.19, (0.16, 0.16, 3)),
]
vertices, faces, finishes, normals = [], [], [], []


def outline(inset):
    # 120 x 80, outside corners R12.
    for corner, (x, y) in enumerate(((48, 28), (-48, 28), (-48, -28), (48, -28))):
        for i in range(49):
            theta = (corner + i / 48) * tau / 4
            dx, dy = cos(theta), sin(theta)
            yield x + (12 - inset) * dx, y + (12 - inset) * dy, dx, dy


def circle(radius, x, y):
    for i in range(192):
        theta = i * tau / 192
        dx, dy = cos(theta), sin(theta)
        yield x + radius * dx, y + radius * dy, -dx, -dy


def sweep(profile, center=None):
    # Rows follow the surface from top to bottom. Angle is measured from +Z.
    rings = []
    for size, z, degrees, material_id in profile:
        data = outline(size) if center is None else circle(size, *center)
        ring = []
        for x, y, dx, dy in data:
            ring.append(len(vertices))
            vertices.append(Vector((x, y, z)))
            a = radians(degrees)
            normals.append((dx * sin(a), dy * sin(a), cos(a)))
        if rings:
            prev = rings[-1]
            for i, idx in enumerate(ring):
                face = (prev[i - 1], ring[i - 1], idx, prev[i])
                faces.append(face if center is None else face[::-1])
                finishes.append(material_id)
        rings.append(ring)
    return rings[0], rings[-1]


shell = sweep([
    (1.07, 12, 0, None), (0.94, 11.94, 45, 2), (0.06, 11.06, 45, 2),
    (0, 10.93, 90, 2), (0, -10.93, 90, 1),
    (0.06, -11.06, 135, 2), (0.94, -11.94, 135, 2), (1.07, -12, 180, 2),
])


def bore(center, steps):
    """Concentric counterbores as (diameter, depth from top) pairs."""
    profile = []
    top = 12
    for d, depth in steps:
        r, bottom = d / 2, 12 - depth
        c = 0.65 if top == 12 else 0.38
        profile.extend([
            (r + c + 0.06, top, 0, 3), (r + c - 0.04, top - 0.04, 45, 2),
            (r + 0.04, top - c + 0.04, 45, 2), (r, top - c - 0.06, 90, 2),
        ])
        if bottom > -12:
            profile.extend([(r, bottom + 0.07, 90, 4), (r - 0.07, bottom, 0, 2)])
        else:
            profile.extend([(r, bottom + 0.35, 90, 4), (r + 0.35, bottom, 180, 2)])
        top = bottom
    return sweep(profile, center)


holes = [bore((0, 0), [(64, 2), (54, 6), (42, 24)])]
for x in (-47, 47):
    for y in (-27, 27):
        holes.append(bore((x, y), [(16, 9), (9, 24)]))

for side in [0, 1]:
    contours = [shell[side]] + [hole[side][::-1] for hole in holes]
    lookup = [idx for contour in contours for idx in contour]
    groups = [[vertices[idx] for idx in contour] for contour in contours]
    for tri in geometry.tessellate_polygon(groups):
        face = tuple(lookup[i] for i in tri)
        faces.append(face if side == 0 else face[::-1])
        finishes.append(0)

mesh = bpy.data.meshes.new("Flange")
mesh.from_pydata(vertices, [], faces)
mesh.update()
for mat in materials:
    mesh.materials.append(mat)
for poly, material_id in zip(mesh.polygons, finishes):
    poly.material_index = material_id
    poly.use_smooth = True
mesh.normals_split_custom_set_from_vertices(normals)
part = bpy.data.objects.new("6061 flange", mesh)
SCENE.collection.objects.link(part)
volume = sum(vertices[a].dot(vertices[b].cross(vertices[c])) / 6
             for p in faces for a, b, c in [(p[0], p[i], p[i + 1]) for i in range(1, len(p)-1)])
print(f"Volume {volume:.2f} mm3, removal {100*(1-volume/(120*80*24)):.2f}%")


def softbox(position, width, height, intensity, color, roll=0):
    bpy.ops.mesh.primitive_plane_add(size=1, location=position)
    plane = bpy.context.object
    plane.rotation_euler = (-Vector(position)).to_track_quat('Z', 'Y').to_euler()
    plane.rotation_euler.rotate_axis("Z", radians(roll))
    plane.scale = (width, height, 1)
    plane.visible_camera = False
    mat = bpy.data.materials.new("Reflection card")
    mat.use_nodes = True
    emission = mat.node_tree.nodes.new("ShaderNodeEmission")
    emission.inputs["Color"].default_value = (*color, 1)
    emission.inputs["Strength"].default_value = intensity
    mat.node_tree.links.new(emission.outputs[0], mat.node_tree.nodes["Material Output"].inputs[0])
    plane.data.materials.append(mat)


SCENE.world.use_nodes = True
SCENE.world.node_tree.nodes["Background"].inputs[0].default_value = (0.062, 0.085, 0.15, 1)
softbox((131, 77, 107), 78, 208, 1.75, (0.91, 0.96, 1), -22)
softbox((42, 158, 143), 49, 215, 2.8, (0.9, 0.93, 1), -21)
softbox((-145, 35, 70), 72, 123, 5, (0.86, 0.94, 1))
softbox((128, -40, 95), 78, 145, 4, (0.65, 0.78, 1))
softbox((58, -168, 78), 200, 55, 8.5, (1, 0.98, 0.94))
softbox((120, -122, -110), 70, 138, 1.0, (0.67, 0.82, 1))
softbox((-85, 130, -94), 78, 150, 0.78, (0.7, 0.8, 1))
softbox((-145, -56, -28), 55, 195, 1.5, (0.64, 0.76, 1))

softbox((75, -150, 22), 260, 28, 7, (0.8, 0.9, 1))
softbox((-110, 108, 22), 125, 22, 6, (0.86, 0.93, 1))

bpy.ops.object.camera_add(location=(-180, -282, 264))
camera = SCENE.camera = bpy.context.object
camera.rotation_euler = (-camera.location).to_track_quat('-Z', 'Y').to_euler()
camera.data.type = 'ORTHO'
camera.data.clip_end = 1000
rotation = camera.rotation_euler.to_matrix().transposed()
points = [rotation @ vertex for vertex in vertices]
width = max(v.x for v in points) * 2
height = max(v.y for v in points) * 2
camera.data.ortho_scale = width + 6

SCENE.render.engine = 'CYCLES'
SCENE.cycles.samples = 128
SCENE.cycles.max_bounces = 6
SCENE.cycles.use_denoising = True
SCENE.render.film_transparent = True
SCENE.render.resolution_percentage = 100
SCENE.render.resolution_x = 720
SCENE.render.resolution_y = round(720 * (height + 6) / (width + 6))
SCENE.render.image_settings.file_format = 'PNG'
SCENE.render.image_settings.color_mode = 'RGBA'
SCENE.render.image_settings.compression = 100
SCENE.view_settings.view_transform = 'AgX'
SCENE.view_settings.look = 'AgX - Medium High Contrast'
SCENE.render.filepath = str(Path(__file__).resolve().parents[1] / 'src/static/part.png')
bpy.ops.render.render(write_still=True)
