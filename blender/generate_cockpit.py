"""
Blender 4.x Prosedürel Restomod Kokpit Üretici (assets/models/cockpit.glb)

Kullanım (Blender kurulumu tamamlandıktan sonra):
  blender --background --python blender/generate_cockpit.py

Bu script, Subdivision Surface + Bevel ile pürüzsüz konyak deri & ceviz ahşap
kokpit modelini oluşturur ve Three.js'in canlı kadran/ekran/direksiyon
düğüm isimleriyle (SteeringWheel, GaugeRPM, GaugeSpeed, TripScreen,
CenterScreen, RearviewMirrorGlass, BodyPaint) doğrudan assets/models/cockpit.glb
olarak dışa aktarır.
"""

import os
import math
import bpy

# Temiz sahne
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def make_mat(name, color, roughness=0.5, metallic=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


def add_subsurf(obj, levels=2):
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    bpy.ops.object.shade_smooth()


mat_leather = make_mat("SaddleLeather", (0.28, 0.13, 0.06), roughness=0.58, metallic=0.02)
mat_dark_leather = make_mat("DarkLeather", (0.12, 0.06, 0.03), roughness=0.65, metallic=0.02)
mat_walnut = make_mat("WalnutWood", (0.22, 0.09, 0.03), roughness=0.26, metallic=0.05)
mat_chrome = make_mat("BrushedChrome", (0.85, 0.87, 0.90), roughness=0.14, metallic=0.95)
mat_piano = make_mat("PianoBlack", (0.02, 0.025, 0.035), roughness=0.18, metallic=0.2)
mat_paint = make_mat("BodyPaint", (0.05, 0.06, 0.09), roughness=0.2, metallic=0.75)

# Not: Blender Z-yukarı, +Y ileri (glTF export +Y yukarı, -Z ileri çevirir -> Blender (x, y, z) => Three (x, z, -y))

# 1. Kavisli Ana Deri Ön Konsol (Subsurf ile pürüzsüz otomobil yüzeyi)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.62, 0.80))
dash = bpy.context.active_object
dash.name = "DashboardMain"
dash.scale = (1.68, 0.56, 0.34)
dash.data.materials.append(mat_leather)
add_subsurf(dash, 3)

# 2. Gösterge Siperliği (Sol Direksiyon x = -0.41)
bpy.ops.mesh.primitive_cylinder_add(vertices=32, radius=0.24, depth=0.30, location=(-0.41, 0.58, 0.96))
binnacle = bpy.context.active_object
binnacle.name = "GaugeBinnacle"
binnacle.rotation_euler = (math.radians(90), 0, 0)
binnacle.scale = (1.15, 0.65, 1.0)
binnacle.data.materials.append(mat_leather)
add_subsurf(binnacle, 2)

# 3. Ceviz Ahşap Ön Şerit & Orta Tünel
bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.36, 0.84))
wood_strip = bpy.context.active_object
wood_strip.name = "WalnutDashTrim"
wood_strip.scale = (1.60, 0.04, 0.14)
wood_strip.data.materials.append(mat_walnut)
add_subsurf(wood_strip, 1)

bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.15, 0.52))
tunnel = bpy.context.active_object
tunnel.name = "CenterTunnel"
tunnel.scale = (0.30, 1.25, 0.24)
tunnel.data.materials.append(mat_walnut)
add_subsurf(tunnel, 2)

# 4. 5 Adet Yuvarlak Krom Türbin Hava Menfezi
for i in range(5):
    vx = -0.155 + i * 0.082
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.032,
        minor_radius=0.0055,
        location=(vx, 0.34, 0.80),
        rotation=(math.radians(84), 0, 0),
    )
    vent = bpy.context.active_object
    vent.name = f"TurbineVent_{i+1}"
    vent.data.materials.append(mat_chrome)

# 5. Canlı Multimedya Ekranı + Canlı Analog Kadran Düzlemleri
bpy.ops.mesh.primitive_plane_add(size=1, location=(0.01, 0.35, 0.945), rotation=(math.radians(82), 0, 0))
center_screen = bpy.context.active_object
center_screen.name = "CenterScreen"
center_screen.scale = (0.375, 0.175, 1.0)
center_screen.data.materials.append(mat_piano)

for name, gx in [("GaugeRPM", -0.555), ("GaugeSpeed", -0.265)]:
    bpy.ops.mesh.primitive_circle_add(vertices=36, radius=0.068, fill_type="NGON", location=(gx, 0.49, 1.005))
    dial = bpy.context.active_object
    dial.name = name
    dial.rotation_euler = (math.radians(82), 0, 0)
    dial.data.materials.append(mat_piano)

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.071,
        minor_radius=0.006,
        location=(gx, 0.48, 1.005),
        rotation=(math.radians(82), 0, 0),
    )
    ring = bpy.context.active_object
    ring.name = f"{name}_Bezel"
    ring.data.materials.append(mat_chrome)

bpy.ops.mesh.primitive_plane_add(size=1, location=(-0.41, 0.49, 1.005), rotation=(math.radians(82), 0, 0))
trip = bpy.context.active_object
trip.name = "TripScreen"
trip.scale = (0.125, 0.092, 1.0)
trip.data.materials.append(mat_piano)

# 6. 3 Kollu Direksiyon Simidi Grubu (SteeringWheel)
wheel_empty = bpy.data.objects.new("SteeringWheel", None)
scene.collection.objects.link(wheel_empty)
wheel_empty.location = (-0.41, 0.30, 0.885)
wheel_empty.rotation_euler = (math.radians(70), 0, 0)

bpy.ops.mesh.primitive_torus_add(major_radius=0.165, minor_radius=0.0185, major_segments=48, minor_segments=18)
rim = bpy.context.active_object
rim.name = "WheelRim"
rim.parent = wheel_empty
rim.data.materials.append(mat_leather)
bpy.ops.object.shade_smooth()

bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=0.048, depth=0.032)
hub = bpy.context.active_object
hub.name = "WheelHub"
hub.parent = wheel_empty
hub.data.materials.append(mat_leather)
bpy.ops.object.shade_smooth()

# 7. Kaput (BodyPaint)
bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 1.72, 0.78))
hood = bpy.context.active_object
hood.name = "BodyPaint"
hood.scale = (1.68, 1.56, 0.14)
hood.data.materials.append(mat_paint)
add_subsurf(hood, 2)

# GLB dışa aktarımı
out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "assets", "models")
os.makedirs(out_dir, exist_ok=True)
out_path = os.path.join(out_dir, "cockpit.glb")

bpy.ops.export_scene.gltf(filepath=out_path, export_format="GLB", export_yup=True)
print(f"Exported Blender cockpit to {out_path}")
