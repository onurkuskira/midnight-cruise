"""
Blender 5.3.0 Headless Asset Generator for Spotify Drive / Midnight Cruise.
Generates real Subdivision-Surface, beveled, smooth-shaded PBR .glb assets:
  1. assets/models/character_seated.glb   (anatomically proportioned seated passenger/driver)
  2. assets/models/showcase_cabrio.glb    (classic open-top GT Cabrio exterior + cabin for Lobby)

Coordinate convention (Blender Z-up, +Y forward -> glTF export_yup=True -> Three.js Y-up, -Z forward):
  Blender +X = Right   -> Three.js +X
  Blender +Y = Forward -> Three.js -Z
  Blender +Z = Up      -> Three.js +Y
"""
import math
import os
import bpy
import bmesh
from mathutils import Vector, Euler

PROJECT_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_DIR = os.path.join(PROJECT_ROOT, "assets", "models")
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def srgb_to_lin(c):
    return tuple(pow(max(0.0, v), 2.2) for v in c)


def make_mat(name, base_color, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0, alpha=1.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*srgb_to_lin(base_color), 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if emission is not None and emission_strength > 0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*srgb_to_lin(emission), 1.0)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"
    return mat


def smooth_subsurf(obj, levels=2):
    for poly in obj.data.polygons:
        poly.use_smooth = True
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = levels


def smooth_bevel(obj, width=0.015, segments=3):
    for poly in obj.data.polygons:
        poly.use_smooth = True
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments


def create_mesh_obj(name, bm, mat=None, parent=None, location=(0, 0, 0), rotation=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    if mat is not None:
        obj.data.materials.append(mat)
    if parent is not None:
        obj.parent = parent
    return obj


def make_tapered_limb(name, points_radii, mat, parent=None, segments=12, cap_ends=True):
    """Builds a smooth lofted organic tube along (x, y, z, rx, ry) cross-sections."""
    bm = bmesh.new()
    rings = []
    for (x, y, z, rx, ry) in points_radii:
        ring = []
        for s in range(segments):
            a = (s / segments) * math.tau
            vx = x + math.cos(a) * rx
            vy = y + math.sin(a) * ry
            ring.append(bm.verts.new((vx, vy, z)))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    if cap_ends and len(rings) >= 2:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_obj(name, bm, mat, parent)
    smooth_subsurf(obj, levels=1)
    return obj


def create_flat_tread_tire(name, outer_r, rim_r, width, mat, parent=None, segs=36):
    """
    Revolves a realistic automotive radial tire cross-section around the local X axle:
    flat contact tread, crisp rounded shoulders, gently bulged sidewalls, and inner bead seal.
    """
    hw = width * 0.5
    sh = outer_r - rim_r
    profile = [
        (hw * 0.80, rim_r),
        (hw * 0.96, rim_r + sh * 0.28),
        (hw * 1.00, rim_r + sh * 0.68),
        (hw * 0.89, outer_r - sh * 0.08),
        (hw * 0.74, outer_r),
        (0.0, outer_r + 0.003),
        (-hw * 0.74, outer_r),
        (-hw * 0.89, outer_r - sh * 0.08),
        (-hw * 1.00, rim_r + sh * 0.68),
        (-hw * 0.96, rim_r + sh * 0.28),
        (-hw * 0.80, rim_r),
        (0.0, rim_r - 0.006),
    ]
    bm = bmesh.new()
    rings = []
    for i in range(segs):
        ang = (i / segs) * math.tau
        ca = math.cos(ang)
        sa = math.sin(ang)
        ring = []
        for (px, pr) in profile:
            ring.append(bm.verts.new((px, ca * pr, sa * pr)))
        rings.append(ring)

    pn = len(profile)
    for i in range(segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % segs]
        for j in range(pn):
            jn = (j + 1) % pn
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_obj(name, bm, mat, parent)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def make_curved_tube(name, samples, mat, parent=None, segments=12, subsurf_levels=2, cap_ends=True):
    """
    Sweeps an elliptical cross-section along an arbitrary 3D centerline using a stable
    parallel-transport frame so curved fingers, thumbs, palms, and wrists look truly anatomical.
    Each sample is (Vector(x, y, z), rx, ry) where rx is along side_axis and ry is along up_axis.
    """
    bm = bmesh.new()
    pts = [Vector(s[0]) for s in samples]
    n_pts = len(pts)
    rings = []

    tangents = []
    for i in range(n_pts):
        if i == 0:
            t = pts[1] - pts[0]
        elif i == n_pts - 1:
            t = pts[-1] - pts[-2]
        else:
            t = pts[i + 1] - pts[i - 1]
        if t.length < 1e-6:
            t = Vector((0, 1, 0))
        tangents.append(t.normalized())

    ref = Vector((0, 0, 1)) if abs(tangents[0].z) < 0.9 else Vector((1, 0, 0))
    u_vec = tangents[0].cross(ref).normalized()
    v_vec = tangents[0].cross(u_vec).normalized()

    for i, (pos, rx, ry) in enumerate(samples):
        p = Vector(pos)
        if i > 0:
            t_prev = tangents[i - 1]
            t_curr = tangents[i]
            rot_q = t_prev.rotation_difference(t_curr)
            u_vec = (rot_q @ u_vec).normalized()
            v_vec = t_curr.cross(u_vec).normalized()
        ring = []
        for s in range(segments):
            a = (s / segments) * math.tau
            offset = u_vec * (math.cos(a) * rx) + v_vec * (math.sin(a) * ry)
            ring.append(bm.verts.new(p + offset))
        rings.append(ring)

    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    if cap_ends and len(rings) >= 2:
        c0 = bm.verts.new(pts[0] - tangents[0] * (samples[0][1] * 0.35))
        c1 = bm.verts.new(pts[-1] + tangents[-1] * (samples[-1][1] * 0.45))
        for s in range(segments):
            sn = (s + 1) % segments
            bm.faces.new((rings[0][sn], rings[0][s], c0))
            bm.faces.new((rings[-1][s], rings[-1][sn], c1))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_obj(name, bm, mat, parent)
    if subsurf_levels > 0:
        smooth_subsurf(obj, levels=subsurf_levels)
    else:
        for poly in obj.data.polygons:
            poly.use_smooth = True
    return obj


def build_character_seated_glb():
    """
    Anatomically proportioned seated human character for a classic Cabrio.
    Origin (0, 0, 0) = center of seat cushion under hips (Three.js y = 0.62).
    Faces +Y in Blender -> -Z (forward) in Three.js!
    Named nodes for Three.js animation & tinting:
      - HeadPivot (rotates smoothly for look/head-bob)
      - LeftArmPivot / RightArmPivot (pivots forward to steering wheel or relaxed lap)
      - JacketMesh (material 'JacketMat' tinted per player)
      - HairMesh (material 'HairMat' tinted per player)
      - SunglassesMesh (toggled when wearing sunglasses)
    """
    reset_scene()

    skin_mat = make_mat("SkinMat", (0.76, 0.56, 0.44), roughness=0.62)
    jacket_mat = make_mat("JacketMat", (0.28, 0.24, 0.36), roughness=0.72, metallic=0.05)
    shirt_mat = make_mat("ShirtMat", (0.88, 0.89, 0.92), roughness=0.82)
    pants_mat = make_mat("PantsMat", (0.12, 0.14, 0.19), roughness=0.86)
    hair_mat = make_mat("HairMat", (0.14, 0.10, 0.08), roughness=0.78)
    sunglass_mat = make_mat("SunglassMat", (0.03, 0.04, 0.06), roughness=0.12, metallic=0.85)
    frame_mat = make_mat("FrameMat", (0.82, 0.72, 0.52), roughness=0.22, metallic=0.92)
    eye_mat = make_mat("EyeMat", (0.08, 0.08, 0.1), roughness=0.2)

    root = bpy.data.objects.new("CharacterRoot", None)
    bpy.context.collection.objects.link(root)

    # 1. Seated Pelvis + Natural Thighs + Bent Knees & Shins resting ON the cushion (+Y forward)
    pelvis = make_tapered_limb(
        "PelvisMesh",
        [
            (0.0, -0.02, 0.01, 0.165, 0.125),
            (0.0, 0.01, 0.075, 0.17, 0.13),
            (0.0, -0.01, 0.14, 0.145, 0.11),
        ],
        pants_mat,
        root,
    )

    for side, tag in [(-1, "L"), (1, "R")]:
        # Thigh resting horizontally forward along seat cushion (+Y = 0.04 -> +0.34)
        bm = bmesh.new()
        rings = []
        thigh_pts = [
            (side * 0.088, 0.02, 0.065, 0.072, 0.066),
            (side * 0.095, 0.18, 0.072, 0.064, 0.058),
            (side * 0.102, 0.34, 0.062, 0.054, 0.052),
            (side * 0.104, 0.37, -0.04, 0.048, 0.048),
            (side * 0.105, 0.38, -0.22, 0.042, 0.042),
        ]
        segs = 10
        for idx, (cx, cy, cz, rx, rz) in enumerate(thigh_pts):
            ring = []
            # Cross-section perpendicular to segment (approx XZ for thigh, XY for shin)
            if idx <= 2:
                for s in range(segs):
                    a = (s / segs) * math.tau
                    ring.append(bm.verts.new((cx + math.cos(a) * rx, cy, cz + math.sin(a) * rz)))
            else:
                for s in range(segs):
                    a = (s / segs) * math.tau
                    ring.append(bm.verts.new((cx + math.cos(a) * rx, cy + math.sin(a) * rz, cz)))
            rings.append(ring)
        for i in range(len(rings) - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        leg = create_mesh_obj(f"Leg_{tag}", bm, pants_mat, root)
        smooth_subsurf(leg, levels=1)

    # 2. Tailored Torso & Leather/Bomber Jacket (slightly reclined against backrest -Y)
    jacket = make_tapered_limb(
        "JacketMesh",
        [
            (0.0, -0.02, 0.10, 0.148, 0.105),
            (0.0, -0.03, 0.22, 0.155, 0.112),
            (0.0, -0.04, 0.36, 0.185, 0.118),
            (0.0, -0.05, 0.47, 0.205, 0.105),
            (0.0, -0.06, 0.525, 0.145, 0.085),
        ],
        jacket_mat,
        root,
        segments=14,
    )

    # Jacket collar & crisp white crew-neck inner tee
    shirt = make_tapered_limb(
        "ShirtMesh",
        [
            (0.0, -0.03, 0.34, 0.085, 0.095),
            (0.0, -0.045, 0.50, 0.072, 0.082),
            (0.0, -0.055, 0.545, 0.062, 0.068),
        ],
        shirt_mat,
        root,
        segments=12,
    )

    # Jacket sculpted lapels (left & right)
    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.082, 0.045, 0.455))
        lapel = bpy.context.active_object
        lapel.name = f"JacketLapel_{tag}"
        lapel.scale = (0.045, 0.028, 0.095)
        lapel.rotation_euler = (0.2, side * 0.28, side * -0.25)
        bpy.ops.object.transform_apply(scale=True)
        lapel.data.materials.append(jacket_mat)
        lapel.parent = root
        smooth_subsurf(lapel, levels=1)

    # 3. Articulated Left & Right Arms (properly connected shoulders -> elbows -> forearms -> sculpted hands!)
    # Pivot at shoulder (side * 0.205, -0.045, 0.465). Rest pose: gently forward onto thighs/knees (+Y)!
    for side, tag in [(-1, "Left"), (1, "Right")]:
        arm_pivot = bpy.data.objects.new(f"{tag}ArmPivot", None)
        bpy.context.collection.objects.link(arm_pivot)
        arm_pivot.parent = root
        arm_pivot.location = (side * 0.20, -0.045, 0.465)

        # Continuous smooth sleeve from shoulder (0,0,0) down to elbow (side*0.03, 0.06, -0.22)
        # and forward to wrist (-side*0.05, 0.26, -0.28)
        bm = bmesh.new()
        arm_path = [
            (0.0, 0.0, 0.0, 0.058),
            (side * 0.022, 0.025, -0.11, 0.048),
            (side * 0.030, 0.065, -0.22, 0.045),  # elbow
            (side * 0.005, 0.165, -0.265, 0.041),
            (-side * 0.035, 0.265, -0.295, 0.033),  # wrist cuff
        ]
        rings = []
        segs = 10
        for idx, (px, py, pz, r) in enumerate(arm_path):
            if idx < len(arm_path) - 1:
                nxt = Vector(arm_path[idx + 1][:3]) - Vector((px, py, pz))
            else:
                nxt = Vector((px, py, pz)) - Vector(arm_path[idx - 1][:3])
            tang = nxt.normalized()
            up_ref = Vector((1, 0, 0)) if abs(tang.x) < 0.8 else Vector((0, 0, 1))
            u = tang.cross(up_ref).normalized()
            v = tang.cross(u).normalized()
            ring = []
            for s in range(segs):
                a = (s / segs) * math.tau
                pt = Vector((px, py, pz)) + u * (math.cos(a) * r) + v * (math.sin(a) * r)
                ring.append(bm.verts.new(pt))
            rings.append(ring)
        for i in range(len(rings) - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        sleeve = create_mesh_obj(f"JacketArm_{tag}", bm, jacket_mat, arm_pivot)
        smooth_subsurf(sleeve, levels=1)

        # Attached sculpted hand right at wrist end (-side*0.045, 0.305, -0.305)
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=12, ring_count=8, radius=1.0,
            location=(-side * 0.048, 0.305, -0.305),
        )
        hand = bpy.context.active_object
        hand.name = f"Hand_{tag}"
        hand.scale = (0.034, 0.048, 0.022)
        bpy.ops.object.transform_apply(scale=True)
        hand.data.materials.append(skin_mat)
        hand.parent = arm_pivot
        smooth_subsurf(hand, levels=1)

    # 4. Sculpted Neck + Anatomically Proportioned Head + Styled Hair + Sunglasses
    head_pivot = bpy.data.objects.new("HeadPivot", None)
    bpy.context.collection.objects.link(head_pivot)
    head_pivot.parent = root
    head_pivot.location = (0.0, -0.055, 0.565)

    # Neck
    make_tapered_limb(
        "NeckMesh",
        [
            (0.0, 0.0, -0.045, 0.052, 0.050),
            (0.0, 0.005, 0.025, 0.045, 0.045),
        ],
        skin_mat,
        head_pivot,
        segments=12,
    )

    # Sculpted oval head with jawline taper (slightly narrower chin, fuller cranium)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=1.0, location=(0.0, 0.01, 0.115))
    head = bpy.context.active_object
    head.name = "HeadMesh"
    head.scale = (0.088, 0.098, 0.112)
    bpy.ops.object.transform_apply(scale=True)
    # Taper lower jaw slightly for realistic human profile
    for v in head.data.vertices:
        if v.co.z < 0.085:
            t = max(0.0, (0.085 - v.co.z) / 0.10)
            v.co.x *= 1.0 - t * 0.24
            if v.co.y > 0:
                v.co.y += t * 0.012
    head.data.materials.append(skin_mat)
    head.parent = head_pivot
    smooth_subsurf(head, levels=1)

    # Subtle nose bridge & ears
    bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=1.0, location=(0.0, 0.106, 0.105))
    nose = bpy.context.active_object
    nose.name = "NoseMesh"
    nose.scale = (0.012, 0.018, 0.022)
    bpy.ops.object.transform_apply(scale=True)
    nose.data.materials.append(skin_mat)
    nose.parent = head_pivot
    smooth_subsurf(nose, levels=1)

    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=8, ring_count=6, radius=1.0, location=(side * 0.088, 0.002, 0.108)
        )
        ear = bpy.context.active_object
        ear.name = f"Ear_{tag}"
        ear.scale = (0.014, 0.022, 0.032)
        bpy.ops.object.transform_apply(scale=True)
        ear.data.materials.append(skin_mat)
        ear.parent = head_pivot

        # Subtle eyes on face (+Y)
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=8, ring_count=6, radius=0.0085, location=(side * 0.031, 0.096, 0.125)
        )
        eye = bpy.context.active_object
        eye.name = f"Eye_{tag}"
        eye.data.materials.append(eye_mat)
        eye.parent = head_pivot

    # Sculpted modern hair cap with natural volume on top & back
    bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=1.0, location=(0.0, -0.002, 0.136))
    hair = bpy.context.active_object
    hair.name = "HairMesh"
    hair.scale = (0.095, 0.104, 0.096)
    bpy.ops.object.transform_apply(scale=True)
    # Trim front face region cleanly so face stays uncovered
    bm_h = bmesh.new()
    bm_h.from_mesh(hair.data)
    to_del = [v for v in bm_h.verts if v.co.y > 0.038 and v.co.z < 0.155]
    if to_del:
        bmesh.ops.delete(bm_h, geom=to_del, context="VERTS")
    bm_h.to_mesh(hair.data)
    bm_h.free()
    hair.data.materials.append(hair_mat)
    hair.parent = head_pivot
    smooth_subsurf(hair, levels=1)

    # Classic aviator sunglasses (toggled via SunglassesMesh)
    sg_group = bpy.data.objects.new("SunglassesMesh", None)
    bpy.context.collection.objects.link(sg_group)
    sg_group.parent = head_pivot
    sg_group.location = (0.0, 0.102, 0.124)
    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.034, 0.0, 0.0))
        lens = bpy.context.active_object
        lens.name = f"SGLens_{tag}"
        lens.scale = (0.048, 0.008, 0.03)
        bpy.ops.object.transform_apply(scale=True)
        lens.data.materials.append(sunglass_mat)
        lens.parent = sg_group
        smooth_bevel(lens, width=0.003, segments=2)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.002, 0.008))
    bridge = bpy.context.active_object
    bridge.name = "SGBridge"
    bridge.scale = (0.028, 0.006, 0.006)
    bpy.ops.object.transform_apply(scale=True)
    bridge.data.materials.append(frame_mat)
    bridge.parent = sg_group

    out_path = os.path.join(OUT_DIR, "character_seated.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


def build_showcase_cabrio_glb():
    """
    Showroom-Grade 1968 Classic Open-Top GT Cabrio (inspired by Aston Martin DB6 Volante / Mercedes 280SL).
    - Sculpted flared fenders & recessed dark wheel wells (wheels sit cleanly INSIDE arches)
    - Detailed 10-spoke deep-dish classic alloy wheels + brake rotors + chrome knock-off spinners
    - Recessed slatted chrome grille, crystal-rimmed 4 classic headlamps, sculpted hood power-dome
    - Beveled cognac-leather bucket seats & dashboard + 3-spoke wood steering wheel + twin roll-hoops
    Faces +Y in Blender -> -Z in Three.js. Material 'BodyPaint' is dynamically tinted by Lobby swatches.
    """
    reset_scene()

    body_mat = make_mat("BodyPaint", (0.08, 0.09, 0.13), roughness=0.14, metallic=0.86)
    chrome_mat = make_mat("ChromeMat", (0.94, 0.96, 1.0), roughness=0.08, metallic=0.98)
    leather_mat = make_mat("CognacLeather", (0.44, 0.24, 0.13), roughness=0.52, metallic=0.04)
    dark_leather_mat = make_mat("DarkLeather", (0.24, 0.13, 0.08), roughness=0.62, metallic=0.03)
    wood_mat = make_mat("WalnutWood", (0.34, 0.18, 0.09), roughness=0.28, metallic=0.06)
    dark_trim_mat = make_mat("DarkTrim", (0.04, 0.045, 0.06), roughness=0.58, metallic=0.22)
    tire_mat = make_mat("TireRubber", (0.04, 0.042, 0.05), roughness=0.88, metallic=0.02)
    rim_mat = make_mat("AlloyRim", (0.86, 0.89, 0.94), roughness=0.14, metallic=0.94)
    rotor_mat = make_mat("BrakeRotor", (0.35, 0.37, 0.42), roughness=0.35, metallic=0.85)
    glass_mat = make_mat("WindshieldGlass", (0.14, 0.20, 0.34), roughness=0.05, metallic=0.12, alpha=0.38)
    head_mat = make_mat("HeadlampGlow", (1.0, 0.93, 0.78), roughness=0.08, emission=(1.0, 0.90, 0.72), emission_strength=2.4)
    ring_mat = make_mat("HeadlampRing", (1.0, 0.96, 0.88), roughness=0.05, emission=(1.0, 0.95, 0.85), emission_strength=3.6)
    tail_mat = make_mat("TaillampGlow", (1.0, 0.10, 0.12), roughness=0.12, emission=(1.0, 0.10, 0.12), emission_strength=2.8)

    root = bpy.data.objects.new("CabrioShowcaseRoot", None)
    bpy.context.collection.objects.link(root)

    # 1. Sculpted 1968 Classic GT Cabrio Body with True Recessed Open Cockpit & Built-In Hood Power Bulge
    bm = bmesh.new()
    # (y, half_width, sill_z, mid_z, belt_z, deck_z, inner_z) — inner_z drops to 0.56 inside cabin!
    sections = [
        (-2.38, 0.82, 0.35, 0.54, 0.72, 0.77, 0.79),  # rear tail fascia
        (-2.14, 0.96, 0.27, 0.54, 0.83, 0.87, 0.89),  # rear trunk lip
        (-1.42, 1.03, 0.24, 0.56, 0.88, 0.90, 0.91),  # muscular rear haunches
        (-0.98, 1.00, 0.24, 0.55, 0.87, 0.89, 0.88),  # rear cabin bulkhead
        (-0.82, 0.98, 0.24, 0.54, 0.86, 0.86, 0.56),  # recessed open cabin rear
        (-0.10, 0.97, 0.24, 0.54, 0.86, 0.86, 0.56),  # recessed open cabin mid
        (0.56, 0.98, 0.24, 0.55, 0.87, 0.87, 0.56),   # recessed open cabin front
        (0.74, 1.00, 0.24, 0.55, 0.88, 0.90, 0.91),   # windshield cowl
        (1.44, 1.03, 0.24, 0.56, 0.88, 0.90, 0.945),  # wide front fenders + smooth built-in hood power bulge
        (2.12, 0.93, 0.28, 0.52, 0.76, 0.79, 0.82),   # tapered nose
        (2.36, 0.79, 0.34, 0.50, 0.66, 0.69, 0.71),   # front nose fascia
    ]

    rings = []
    for (y, hw, sz, mz, bz, dz, iz) in sections:
        pts = [
            (-hw * 0.80, y, sz),
            (-hw * 0.98, y, mz),
            (-hw, y, bz - 0.04),
            (-hw * 0.91, y, bz + 0.02),
            (-hw * 0.74, y, dz),
            (-hw * 0.52, y, iz),
            (0.0, y, iz + (0.018 if iz > 0.7 else 0.0)),
            (hw * 0.52, y, iz),
            (hw * 0.74, y, dz),
            (hw * 0.91, y, bz + 0.02),
            (hw, y, bz - 0.04),
            (hw * 0.98, y, mz),
            (hw * 0.80, y, sz),
            (0.0, y, sz - 0.02),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    for i in range(len(rings) - 1):
        for s in range(n):
            sn = (s + 1) % n
            bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = create_mesh_obj("CabrioBody", bm, body_mat, root)
    smooth_subsurf(body, levels=2)

    # Subtle slim chrome center hood accent strip (sits flush along sculpted hood contour — NO boxy slab!)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 1.50, 0.915))
    hood_fin = bpy.context.active_object
    hood_fin.name = "HoodChromeStrip"
    hood_fin.scale = (0.016, 1.12, 0.008)
    hood_fin.rotation_euler = (-0.075, 0, 0)
    bpy.ops.object.transform_apply(scale=True)
    hood_fin.data.materials.append(chrome_mat)
    hood_fin.parent = root

    # Lower rocker chrome sill strip hugging the door bottom (NO protruding wheel-well double cylinders!)
    for side in [-1, 1]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.96, 0.01, 0.27))
        rocker = bpy.context.active_object
        rocker.name = f"RockerChrome_{side}"
        rocker.scale = (0.024, 1.92, 0.026)
        bpy.ops.object.transform_apply(scale=True)
        rocker.data.materials.append(chrome_mat)
        rocker.parent = root
        smooth_bevel(rocker, width=0.006, segments=2)

    # 2. Recessed Open-Top Luxury Cabin + Crisp Beveled Cognac-Leather Seats
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.14, 0.58))
    tub = bpy.context.active_object
    tub.name = "CabinFloor"
    tub.scale = (1.52, 1.46, 0.06)
    bpy.ops.object.transform_apply(scale=True)
    tub.data.materials.append(dark_trim_mat)
    tub.parent = root

    # Sculpted leather dashboard cowl & 3-spoke walnut steering wheel tucked cleanly inside cabin
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.56, 0.87))
    dash = bpy.context.active_object
    dash.name = "ShowcaseDash"
    dash.scale = (1.56, 0.28, 0.12)
    bpy.ops.object.transform_apply(scale=True)
    dash.data.materials.append(dark_leather_mat)
    dash.parent = root
    smooth_bevel(dash, width=0.03, segments=3)

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.155, minor_radius=0.015,
        major_segments=28, minor_segments=10,
        location=(-0.42, 0.34, 0.96), rotation=(1.18, 0, 0),
    )
    sw = bpy.context.active_object
    sw.name = "ShowcaseSteeringWheel"
    sw.data.materials.append(wood_mat)
    sw.parent = root
    for p in sw.data.polygons:
        p.use_smooth = True

    # Crisp Beveled Leather Bucket Seats nestled naturally inside the recessed cockpit
    for sx in [-0.42, 0.42]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(sx, -0.06, 0.86))
        sb = bpy.context.active_object
        sb.name = f"SeatBack_{sx}"
        sb.scale = (0.40, 0.11, 0.38)
        sb.rotation_euler = (0.18, 0, 0)  # reclined cleanly BACKWARD toward -Y!
        bpy.ops.object.transform_apply(scale=True)
        sb.data.materials.append(leather_mat)
        sb.parent = root
        smooth_bevel(sb, width=0.026, segments=4)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(sx, -0.14, 1.09))
        hr = bpy.context.active_object
        hr.name = f"SeatHR_{sx}"
        hr.scale = (0.19, 0.08, 0.10)
        bpy.ops.object.transform_apply(scale=True)
        hr.data.materials.append(dark_leather_mat)
        hr.parent = root
        smooth_bevel(hr, width=0.026, segments=4)

        # Rear bench backrest tucked cleanly ahead of tonneau
        bpy.ops.mesh.primitive_cube_add(size=1, location=(sx, -0.76, 0.86))
        rsb = bpy.context.active_object
        rsb.name = f"RearSeat_{sx}"
        rsb.scale = (0.44, 0.11, 0.30)
        rsb.rotation_euler = (0.18, 0, 0)
        bpy.ops.object.transform_apply(scale=True)
        rsb.data.materials.append(leather_mat)
        rsb.parent = root
        smooth_bevel(rsb, width=0.024, segments=4)

        # Twin brushed-chrome Cabrio roll hoops
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.145, minor_radius=0.018,
            major_segments=28, minor_segments=10,
            location=(sx, -0.94, 0.94), rotation=(math.pi / 2, 0, 0),
        )
        hoop = bpy.context.active_object
        hoop.name = f"RollHoop_{sx}"
        hoop.data.materials.append(chrome_mat)
        hoop.parent = root
        for p in hoop.data.polygons:
            p.use_smooth = True

    # Folded leather soft-top tonneau cover behind rear cabin
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -1.06, 0.90))
    tonneau = bpy.context.active_object
    tonneau.name = "TonneauBoot"
    tonneau.scale = (1.58, 0.28, 0.09)
    bpy.ops.object.transform_apply(scale=True)
    tonneau.data.materials.append(dark_leather_mat)
    tonneau.parent = root
    smooth_bevel(tonneau, width=0.028, segments=4)

    # 3. Mathematically Exact Swept-Back Curved Cabrio Windshield (tilts cleanly BACKWARD toward cabin!)
    def add_chrome_rod(name, p0, p1, radius):
        v0 = Vector(p0)
        v1 = Vector(p1)
        diff = v1 - v0
        length = diff.length
        mid = (v0 + v1) * 0.5
        bpy.ops.mesh.primitive_cylinder_add(vertices=14, radius=radius, depth=length, location=mid)
        rod = bpy.context.active_object
        rod.name = name
        rod.rotation_mode = 'QUATERNION'
        rod.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(diff.normalized())
        rod.data.materials.append(chrome_mat)
        rod.parent = root
        for p in rod.data.polygons:
            p.use_smooth = True
        return rod

    ws_bl = (-0.82, 0.72, 0.87)
    ws_bm = (0.00, 0.80, 0.89)
    ws_br = (0.82, 0.72, 0.87)
    ws_tl = (-0.74, 0.24, 1.34)
    ws_tm = (0.00, 0.30, 1.37)
    ws_tr = (0.74, 0.24, 1.34)

    # Exact corner-to-corner chrome windshield frame (zero seam gap, swept 45° backward!)
    add_chrome_rod("APillar_L", ws_bl, ws_tl, 0.019)
    add_chrome_rod("APillar_R", ws_br, ws_tr, 0.019)
    add_chrome_rod("WindshieldTop_L", ws_tl, ws_tm, 0.018)
    add_chrome_rod("WindshieldTop_R", ws_tm, ws_tr, 0.018)
    add_chrome_rod("WindshieldBot_L", ws_bl, ws_bm, 0.014)
    add_chrome_rod("WindshieldBot_R", ws_bm, ws_br, 0.014)

    # Exact curved tinted windshield glass spanning the 6 shared frame corners
    bm_ws = bmesh.new()
    v_bl = bm_ws.verts.new(ws_bl)
    v_bm = bm_ws.verts.new(ws_bm)
    v_br = bm_ws.verts.new(ws_br)
    v_tl = bm_ws.verts.new(ws_tl)
    v_tm = bm_ws.verts.new(ws_tm)
    v_tr = bm_ws.verts.new(ws_tr)
    bm_ws.faces.new((v_bl, v_bm, v_tm, v_tl))
    bm_ws.faces.new((v_bm, v_br, v_tr, v_tm))
    bmesh.ops.recalc_face_normals(bm_ws, faces=bm_ws.faces)
    ws_obj = create_mesh_obj("CabrioWindshield", bm_ws, glass_mat, root)
    for p in ws_obj.data.polygons:
        p.use_smooth = True

    # Interior rearview mirror hanging neatly beneath top center header
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.27, 1.29))
    in_mir = bpy.context.active_object
    in_mir.name = "InteriorRearviewMirror"
    in_mir.scale = (0.19, 0.032, 0.055)
    bpy.ops.object.transform_apply(scale=True)
    in_mir.data.materials.append(dark_trim_mat)
    in_mir.parent = root
    smooth_bevel(in_mir, width=0.008, segments=2)

    for side in [-1, 1]:
        # Crisp thin chrome side spear
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.985, 0.02, 0.72))
        spear = bpy.context.active_object
        spear.name = f"SideSpear_{side}"
        spear.scale = (0.014, 3.46, 0.018)
        bpy.ops.object.transform_apply(scale=True)
        spear.data.materials.append(chrome_mat)
        spear.parent = root

        # Chrome bullet mirror + stalk mounted cleanly on door shoulder
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=10, radius=0.010, depth=0.10,
            location=(side * 0.99, 0.56, 0.91), rotation=(0, side * 0.85, 0),
        )
        ms = bpy.context.active_object
        ms.name = f"MirrorStalk_{side}"
        ms.data.materials.append(chrome_mat)
        ms.parent = root

        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=1.0, location=(side * 1.06, 0.55, 0.95))
        mir = bpy.context.active_object
        mir.name = f"SideMirror_{side}"
        mir.scale = (0.068, 0.095, 0.044)
        bpy.ops.object.transform_apply(scale=True)
        mir.data.materials.append(chrome_mat)
        mir.parent = root
        smooth_subsurf(mir, levels=1)

    # 4. Sleek Integrated Classic Chrome Grille + Crisp 4-Lamp Crystal Headlights + Wrap-Around Bumpers
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 2.34, 0.54))
    grille = bpy.context.active_object
    grille.name = "FrontGrille"
    grille.scale = (1.46, 0.06, 0.19)
    bpy.ops.object.transform_apply(scale=True)
    grille.data.materials.append(dark_trim_mat)
    grille.parent = root
    smooth_bevel(grille, width=0.014, segments=3)

    # Slim chrome grille frame surround (hugs the nose cleanly)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 2.33, 0.54))
    g_frame = bpy.context.active_object
    g_frame.name = "GrilleFrame"
    g_frame.scale = (1.51, 0.04, 0.22)
    bpy.ops.object.transform_apply(scale=True)
    g_frame.data.materials.append(chrome_mat)
    g_frame.parent = root
    smooth_bevel(g_frame, width=0.012, segments=3)

    for gz in [0.49, 0.525, 0.56, 0.595]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 2.375, gz))
        slat = bpy.context.active_object
        slat.name = f"GrilleSlat_{gz}"
        slat.scale = (0.80, 0.014, 0.010)
        bpy.ops.object.transform_apply(scale=True)
        slat.data.materials.append(chrome_mat)
        slat.parent = root

    # 4 Crisp Classic Round Headlamps with Chrome Bezel + Bright Angel-Ring Rim
    for fx in [-0.63, -0.45, 0.45, 0.63]:
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24, radius=0.074, depth=0.04,
            location=(fx, 2.37, 0.55), rotation=(math.pi / 2, 0, 0),
        )
        hl = bpy.context.active_object
        hl.name = f"Headlamp_{fx}"
        hl.data.materials.append(head_mat)
        hl.parent = root

        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.078, minor_radius=0.013,
            major_segments=24, minor_segments=10,
            location=(fx, 2.385, 0.55), rotation=(math.pi / 2, 0, 0),
        )
        bz = bpy.context.active_object
        bz.name = f"HeadlampBezel_{fx}"
        bz.data.materials.append(chrome_mat)
        bz.parent = root

        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.064, minor_radius=0.0055,
            major_segments=24, minor_segments=8,
            location=(fx, 2.392, 0.55), rotation=(math.pi / 2, 0, 0),
        )
        ring = bpy.context.active_object
        ring.name = f"HeadlampRing_{fx}"
        ring.data.materials.append(ring_mat)
        ring.parent = root

    # Sleek Chrome Front & Rear Bumpers + Over-riders + Quad Exhaust Tips
    for by, tag in [(2.46, "FrontBumper"), (-2.44, "RearBumper")]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, by, 0.36))
        bmp = bpy.context.active_object
        bmp.name = tag
        bmp.scale = (1.92, 0.11, 0.082)
        bpy.ops.object.transform_apply(scale=True)
        bmp.data.materials.append(chrome_mat)
        bmp.parent = root
        smooth_bevel(bmp, width=0.025, segments=3)

        for ox in [-0.46, 0.46]:
            bpy.ops.mesh.primitive_cube_add(size=1, location=(ox, by + (0.04 if by > 0 else -0.04), 0.40))
            ov = bpy.context.active_object
            ov.name = f"Overrider_{tag}_{ox}"
            ov.scale = (0.055, 0.07, 0.15)
            bpy.ops.object.transform_apply(scale=True)
            ov.data.materials.append(chrome_mat)
            ov.parent = root
            smooth_bevel(ov, width=0.015, segments=2)

    for rx in [-0.66, 0.66]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(rx, -2.39, 0.65))
        tl = bpy.context.active_object
        tl.name = f"Taillamp_{rx}"
        tl.scale = (0.38, 0.055, 0.095)
        bpy.ops.object.transform_apply(scale=True)
        tl.data.materials.append(tail_mat)
        tl.parent = root
        smooth_bevel(tl, width=0.012, segments=2)

        for ex_off in [-0.055, 0.055]:
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=14, radius=0.032, depth=0.16,
                location=(rx * 0.82 + ex_off, -2.44, 0.25), rotation=(math.pi / 2, 0, 0),
            )
            ex = bpy.context.active_object
            ex.name = f"Exhaust_{rx}_{ex_off}"
            ex.data.materials.append(chrome_mat)
            ex.parent = root

    # 5. Realistic Flat-Tread Classic Radial Tires + Deep-Dish 10-Spoke Alloy Wheels!
    for side in [-1, 1]:
        wx = side * 0.875  # tucked cleanly flush inside the flared fenders (zero double-wheel protrusion!)
        for wy in [-1.42, 1.44]:
            wheel_grp = bpy.data.objects.new(f"Wheel_{side}_{wy}", None)
            bpy.context.collection.objects.link(wheel_grp)
            wheel_grp.parent = root
            wheel_grp.location = (wx, wy, 0.355)

            # Crisp flat-tread radial tire (outer_r = 0.355 -> kisses ground at z = 0.0!)
            create_flat_tread_tire(
                f"Tire_{side}_{wy}",
                outer_r=0.355,
                rim_r=0.222,
                width=0.23,
                mat=tire_mat,
                parent=wheel_grp,
                segs=36,
            )

            # Solid dark inner rim barrel (prevents any see-through gap behind spokes)
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=28, radius=0.220, depth=0.19,
                location=(-side * 0.012, 0, 0), rotation=(0, math.pi / 2, 0),
            )
            barrel = bpy.context.active_object
            barrel.name = f"RimBarrel_{side}_{wy}"
            barrel.data.materials.append(dark_trim_mat)
            barrel.parent = wheel_grp

            # Deep-dish chrome outer barrel lip
            bpy.ops.mesh.primitive_torus_add(
                major_radius=0.222, minor_radius=0.015,
                major_segments=32, minor_segments=10,
                location=(side * 0.098, 0, 0), rotation=(0, math.pi / 2, 0),
            )
            lip = bpy.context.active_object
            lip.name = f"RimLip_{side}_{wy}"
            lip.data.materials.append(chrome_mat)
            lip.parent = wheel_grp
            for p in lip.data.polygons:
                p.use_smooth = True

            # Brake rotor disc behind spokes
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=24, radius=0.165, depth=0.025,
                location=(side * 0.032, 0, 0), rotation=(0, math.pi / 2, 0),
            )
            rotor = bpy.context.active_object
            rotor.name = f"Rotor_{side}_{wy}"
            rotor.data.materials.append(rotor_mat)
            rotor.parent = wheel_grp

            # 10 crisp radial alloy spokes
            for sp_i in range(10):
                ang = (sp_i / 10) * math.tau
                bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.072, math.cos(ang) * 0.114, math.sin(ang) * 0.114))
                spk = bpy.context.active_object
                spk.name = f"Spoke_{side}_{wy}_{sp_i}"
                spk.scale = (0.020, 0.21, 0.018)
                spk.rotation_euler = (ang, 0, 0)
                bpy.ops.object.transform_apply(scale=True)
                spk.data.materials.append(rim_mat)
                spk.parent = wheel_grp

            # Center chrome knock-off hub cap
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=18, radius=0.052, depth=0.055,
                location=(side * 0.088, 0, 0), rotation=(0, math.pi / 2, 0),
            )
            hub = bpy.context.active_object
            hub.name = f"Hub_{side}_{wy}"
            hub.data.materials.append(chrome_mat)
            hub.parent = wheel_grp

    out_path = os.path.join(OUT_DIR, "showcase_cabrio.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


def build_cabrio_bucket_seat_glb():
    """
    Handcrafted classic ribbed cognac-leather bucket seat with clean Bevel modifiers (no subsurf shrinking!).
    Origin (0, 0, 0) = center of seat base (Three.js y = 0.48, z = 0.15).
    Faces +Y in Blender -> -Z (forward) in Three.js!
    """
    reset_scene()

    cognac_mat = make_mat("CognacSeat", (0.44, 0.24, 0.13), roughness=0.58, metallic=0.04)
    stitch_mat = make_mat("DarkLeather", (0.28, 0.15, 0.08), roughness=0.64, metallic=0.03)
    chrome_mat = make_mat("SeatChrome", (0.90, 0.92, 0.96), roughness=0.12, metallic=0.95)

    root = bpy.data.objects.new("BucketSeatRoot", None)
    bpy.context.collection.objects.link(root)

    # Lower contoured seat cushion + seamless side bolsters (Bevel keeps full solid volume!)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.02, 0.08))
    cush = bpy.context.active_object
    cush.name = "SeatCushion"
    cush.scale = (0.42, 0.48, 0.12)
    bpy.ops.object.transform_apply(scale=True)
    cush.data.materials.append(cognac_mat)
    cush.parent = root
    smooth_bevel(cush, width=0.032, segments=4)

    for side in [-1, 1]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.215, 0.02, 0.115))
        bol = bpy.context.active_object
        bol.name = f"CushBolster_{side}"
        bol.scale = (0.09, 0.48, 0.135)
        bpy.ops.object.transform_apply(scale=True)
        bol.data.materials.append(stitch_mat)
        bol.parent = root
        smooth_bevel(bol, width=0.032, segments=4)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.21, -0.21, 0.37))
        sbol = bpy.context.active_object
        sbol.name = f"BackBolster_{side}"
        sbol.scale = (0.085, 0.115, 0.48)
        sbol.rotation_euler = (-0.14, 0, 0)
        bpy.ops.object.transform_apply(scale=True)
        sbol.data.materials.append(stitch_mat)
        sbol.parent = root
        smooth_bevel(sbol, width=0.028, segments=4)

    # Reclined backrest flush with lower cushion
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.23, 0.37))
    back = bpy.context.active_object
    back.name = "SeatBackrest"
    back.scale = (0.40, 0.105, 0.50)
    back.rotation_euler = (-0.14, 0, 0)
    bpy.ops.object.transform_apply(scale=True)
    back.data.materials.append(cognac_mat)
    back.parent = root
    smooth_bevel(back, width=0.028, segments=4)

    # Flush horizontal leather pleats embedded neatly into backrest front face
    for rz in [0.21, 0.30, 0.39, 0.48]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.18 + (0.37 - rz) * 0.14, rz))
        rib = bpy.context.active_object
        rib.name = f"BackRib_{rz}"
        rib.scale = (0.31, 0.036, 0.068)
        rib.rotation_euler = (-0.14, 0, 0)
        bpy.ops.object.transform_apply(scale=True)
        rib.data.materials.append(cognac_mat)
        rib.parent = root
        smooth_bevel(rib, width=0.012, segments=3)

    # Twin chrome headrest posts seated directly into the backrest top (-0.265, 0.62)
    for px in [-0.055, 0.055]:
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=14, radius=0.0075, depth=0.10, location=(px, -0.265, 0.64)
        )
        post = bpy.context.active_object
        post.name = f"HeadrestPost_{px}"
        post.data.materials.append(chrome_mat)
        post.parent = root

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.27, 0.71))
    hr = bpy.context.active_object
    hr.name = "SeatHeadrest"
    hr.scale = (0.21, 0.095, 0.115)
    bpy.ops.object.transform_apply(scale=True)
    hr.data.materials.append(stitch_mat)
    hr.parent = root
    smooth_bevel(hr, width=0.032, segments=4)

    out_path = os.path.join(OUT_DIR, "cabrio_bucket_seat.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


def build_traffic_car_glb(filename, cfg):
    """
    Exports a sculpted, distinct low-poly 3D traffic vehicle (.glb) with:
    - Smooth lofted body shell (`TrafficBodyPaint` material for runtime color tinting)
    - Sculpted tapered greenhouse cabin with dark glass windows & sleek A/B/C pillars
    - Distinctive front LED headlights, rear full-width or twin LED tailbars, chrome grille,
      side mirrors, optional spoiler/roof rails, and 4 sculpted torus tires with 5-spoke alloy rims.
    Orientation: +Y = Front nose -> exports to Three.js -Z (direct match for TrafficManager!).
    """
    reset_scene()

    body_mat = make_mat("TrafficBodyPaint", (0.18, 0.22, 0.30), roughness=0.20, metallic=0.78)
    glass_mat = make_mat("TrafficGlass", (0.04, 0.06, 0.11), roughness=0.08, metallic=0.88)
    trim_mat = make_mat("TrafficTrim", (0.05, 0.055, 0.07), roughness=0.65, metallic=0.2)
    chrome_mat = make_mat("TrafficChrome", (0.90, 0.93, 0.97), roughness=0.12, metallic=0.95)
    tire_mat = make_mat("TrafficTire", (0.035, 0.038, 0.045), roughness=0.88, metallic=0.02)
    rim_mat = make_mat("TrafficRim", (0.82, 0.85, 0.90), roughness=0.18, metallic=0.90)
    # Clean solid colored headlamp & taillamp lenses BELOW bloom threshold (ZERO flicker/shimmer!)
    head_mat = make_mat("TrafficHeadlamp", (0.94, 0.90, 0.80), roughness=0.24, metallic=0.08, emission=(0.94, 0.89, 0.78), emission_strength=0.30)
    tail_mat = make_mat("TrafficTaillamp", (0.84, 0.12, 0.14), roughness=0.22, metallic=0.08, emission=(0.82, 0.10, 0.12), emission_strength=0.36)

    root = bpy.data.objects.new(cfg["name"], None)
    bpy.context.collection.objects.link(root)

    # 1. Sculpted Lower Body Loft
    bm = bmesh.new()
    rings = []
    for (y, hw, sz, mz, bz, cz) in cfg["body_sections"]:
        pts = [
            (-hw * 0.82, y, sz),
            (-hw * 0.98, y, mz),
            (-hw, y, bz - 0.04),
            (-hw * 0.88, y, bz + 0.02),
            (-hw * 0.48, y, cz),
            (0.0, y, cz + 0.018),
            (hw * 0.48, y, cz),
            (hw * 0.88, y, bz + 0.02),
            (hw, y, bz - 0.04),
            (hw * 0.98, y, mz),
            (hw * 0.82, y, sz),
            (0.0, y, sz - 0.015),
        ]
        rings.append([bm.verts.new(p) for p in pts])

    n = len(rings[0])
    for i in range(len(rings) - 1):
        for s in range(n):
            sn = (s + 1) % n
            bm.faces.new((rings[i][s], rings[i][sn], rings[i + 1][sn], rings[i + 1][s]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    body = create_mesh_obj("BodyShell", bm, body_mat, root)
    smooth_subsurf(body, levels=1)

    # 2. Sculpted Cabin Greenhouse (Glass + Painted Roof Cap)
    bm_g = bmesh.new()
    g_rings = []
    for (y, hw, bz, tz) in cfg["cabin_sections"]:
        pts = [
            (-hw, y, bz),
            (-hw * 0.84, y, tz - 0.04),
            (-hw * 0.45, y, tz),
            (hw * 0.45, y, tz),
            (hw * 0.84, y, tz - 0.04),
            (hw, y, bz),
            (0.0, y, bz - 0.02),
        ]
        g_rings.append([bm_g.verts.new(p) for p in pts])

    gn = len(g_rings[0])
    for i in range(len(g_rings) - 1):
        for s in range(gn):
            sn = (s + 1) % gn
            bm_g.faces.new((g_rings[i][s], g_rings[i][sn], g_rings[i + 1][sn], g_rings[i + 1][s]))
    bm_g.faces.new(list(reversed(g_rings[0])))
    bm_g.faces.new(g_rings[-1])
    bmesh.ops.recalc_face_normals(bm_g, faces=bm_g.faces)
    cabin = create_mesh_obj("CabinGreenhouse", bm_g, glass_mat, root)
    smooth_subsurf(cabin, levels=1)

    # Painted roof panel cap matching body color
    r_y0, r_y1, r_w, r_z = cfg["roof_cap"]
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, (r_y0 + r_y1) * 0.5, r_z))
    roof = bpy.context.active_object
    roof.name = "RoofCap"
    roof.scale = (r_w, abs(r_y1 - r_y0), 0.045)
    bpy.ops.object.transform_apply(scale=True)
    roof.data.materials.append(body_mat)
    roof.parent = root
    smooth_bevel(roof, width=0.02, segments=2)

    # Optional SUV roof rails or Coupe rear spoiler
    if cfg.get("roof_rails"):
        for side in [-1, 1]:
            bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (r_w * 0.44), (r_y0 + r_y1) * 0.5, r_z + 0.055))
            rail = bpy.context.active_object
            rail.name = f"RoofRail_{side}"
            rail.scale = (0.045, abs(r_y1 - r_y0) * 0.9, 0.045)
            bpy.ops.object.transform_apply(scale=True)
            rail.data.materials.append(chrome_mat)
            rail.parent = root
            smooth_bevel(rail, width=0.01, segments=2)

    if cfg.get("spoiler"):
        sp_y, sp_z, sp_w = cfg["spoiler"]
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, sp_y, sp_z))
        sp = bpy.context.active_object
        sp.name = "RearSpoiler"
        sp.scale = (sp_w, 0.22, 0.038)
        sp.rotation_euler = (-0.12, 0, 0)
        bpy.ops.object.transform_apply(scale=True)
        sp.data.materials.append(trim_mat)
        sp.parent = root
        smooth_bevel(sp, width=0.01, segments=2)

    # 3. Front Grille, LED Headlamps, Rear LED Tailbar / Lamps & Side Mirrors
    front_y = cfg["front_y"]
    rear_y = cfg["rear_y"]
    hw_nom = cfg["half_width"]
    hl_z = cfg["headlamp_z"]
    tl_z = cfg["taillamp_z"]

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, front_y, hl_z - 0.06))
    gr = bpy.context.active_object
    gr.name = "FrontGrille"
    gr.scale = (hw_nom * 1.12, 0.05, 0.20)
    bpy.ops.object.transform_apply(scale=True)
    gr.data.materials.append(trim_mat)
    gr.parent = root
    smooth_bevel(gr, width=0.012, segments=2)

    for side in [-1, 1]:
        # Sculpted modern LED headlamp blade
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom * 0.68), front_y + 0.01, hl_z))
        hl = bpy.context.active_object
        hl.name = f"Headlamp_{side}"
        hl.scale = (0.36, 0.06, 0.11)
        bpy.ops.object.transform_apply(scale=True)
        hl.data.materials.append(head_mat)
        hl.parent = root
        smooth_bevel(hl, width=0.012, segments=2)

        # Side mirrors
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom + 0.07), cfg["mirror_y"], cfg["mirror_z"]))
        mir = bpy.context.active_object
        mir.name = f"SideMirror_{side}"
        mir.scale = (0.14, 0.11, 0.075)
        bpy.ops.object.transform_apply(scale=True)
        mir.data.materials.append(body_mat)
        mir.parent = root
        smooth_bevel(mir, width=0.018, segments=2)

    if cfg.get("full_tailbar"):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, rear_y - 0.01, tl_z))
        tb = bpy.context.active_object
        tb.name = "TailLightBar"
        tb.scale = (hw_nom * 1.66, 0.05, 0.095)
        bpy.ops.object.transform_apply(scale=True)
        tb.data.materials.append(tail_mat)
        tb.parent = root
        smooth_bevel(tb, width=0.01, segments=2)
    else:
        for side in [-1, 1]:
            bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom * 0.68), rear_y - 0.01, tl_z))
            tl = bpy.context.active_object
            tl.name = f"Taillamp_{side}"
            tl.scale = (0.42, 0.06, 0.12)
            bpy.ops.object.transform_apply(scale=True)
            tl.data.materials.append(tail_mat)
            tl.parent = root
            smooth_bevel(tl, width=0.012, segments=2)

    # 4. Realistic Flat-Tread Radial Tires + Crisp 5-Spoke Alloy Wheels (clean local axle for smooth spinning!)
    wr = cfg["wheel_r"]
    wx_abs = hw_nom - 0.09
    for side in [-1, 1]:
        for wy in cfg["wheel_ys"]:
            wg = bpy.data.objects.new(f"Wheel_{side}_{wy}", None)
            bpy.context.collection.objects.link(wg)
            wg.parent = root
            wg.location = (side * wx_abs, wy, wr)

            create_flat_tread_tire(
                f"Tire_{side}_{wy}",
                outer_r=wr,
                rim_r=wr * 0.62,
                width=0.215,
                mat=tire_mat,
                parent=wg,
                segs=28,
            )

            # Inner hub disc + outer alloy rim lip + 5 crisp alloy spokes + center cap
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=18, radius=wr * 0.60, depth=0.15,
                location=(0, 0, 0), rotation=(0, math.pi / 2, 0),
            )
            hub = bpy.context.active_object
            hub.name = f"Hub_{side}_{wy}"
            hub.data.materials.append(trim_mat)
            hub.parent = wg

            bpy.ops.mesh.primitive_torus_add(
                major_radius=wr * 0.61, minor_radius=0.013,
                major_segments=24, minor_segments=8,
                location=(side * 0.088, 0, 0), rotation=(0, math.pi / 2, 0),
            )
            lip = bpy.context.active_object
            lip.name = f"RimLip_{side}_{wy}"
            lip.data.materials.append(rim_mat)
            lip.parent = wg
            for p in lip.data.polygons:
                p.use_smooth = True

            for sp_i in range(5):
                ang = sp_i * (2 * math.pi / 5)
                bpy.ops.mesh.primitive_cube_add(
                    size=1,
                    location=(side * 0.074, math.cos(ang) * wr * 0.30, math.sin(ang) * wr * 0.30),
                    rotation=(ang, 0, 0),
                )
                spk = bpy.context.active_object
                spk.name = f"Spoke_{side}_{wy}_{sp_i}"
                spk.scale = (0.024, wr * 0.56, 0.036)
                bpy.ops.object.transform_apply(scale=True)
                spk.data.materials.append(rim_mat)
                spk.parent = wg

            bpy.ops.mesh.primitive_cylinder_add(
                vertices=14, radius=wr * 0.14, depth=0.036,
                location=(side * 0.086, 0, 0), rotation=(0, math.pi / 2, 0),
            )
            cap = bpy.context.active_object
            cap.name = f"CenterCap_{side}_{wy}"
            cap.data.materials.append(chrome_mat)
            cap.parent = wg

    out_path = os.path.join(OUT_DIR, filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


def build_all_traffic_cars_glb():
    # 1. Sleek Modern Executive Sport Sedan (fastback trunk + full-width LED tailbar)
    build_traffic_car_glb("traffic_sedan.glb", {
        "name": "TrafficSedanRoot",
        "half_width": 0.94,
        "front_y": 2.28,
        "rear_y": -2.28,
        "headlamp_z": 0.62,
        "taillamp_z": 0.78,
        "mirror_y": 0.62,
        "mirror_z": 0.96,
        "wheel_r": 0.34,
        "wheel_ys": [-1.38, 1.40],
        "full_tailbar": True,
        "body_sections": [
            (-2.28, 0.80, 0.30, 0.54, 0.78, 0.84),
            (-1.95, 0.93, 0.24, 0.54, 0.86, 0.90),
            (-1.38, 0.96, 0.22, 0.56, 0.90, 0.92),
            (0.60, 0.94, 0.22, 0.54, 0.88, 0.90),
            (1.40, 0.96, 0.22, 0.54, 0.84, 0.87),
            (2.05, 0.89, 0.24, 0.48, 0.72, 0.76),
            (2.28, 0.76, 0.28, 0.46, 0.62, 0.65),
        ],
        "cabin_sections": [
            (-1.55, 0.78, 0.84, 1.00),
            (-0.92, 0.80, 0.86, 1.38),
            (0.32, 0.80, 0.86, 1.38),
            (0.95, 0.82, 0.84, 0.96),
        ],
        "roof_cap": (-0.90, 0.34, 1.24, 1.39),
    })

    # 2. Premium Luxury Crossover SUV (tall upright nose, spacious greenhouse, roof rails)
    build_traffic_car_glb("traffic_suv.glb", {
        "name": "TrafficSuvRoot",
        "half_width": 1.00,
        "front_y": 2.34,
        "rear_y": -2.32,
        "headlamp_z": 0.78,
        "taillamp_z": 0.94,
        "mirror_y": 0.68,
        "mirror_z": 1.12,
        "wheel_r": 0.39,
        "wheel_ys": [-1.42, 1.44],
        "full_tailbar": True,
        "roof_rails": True,
        "body_sections": [
            (-2.32, 0.88, 0.34, 0.64, 0.96, 1.02),
            (-1.95, 0.98, 0.30, 0.64, 1.02, 1.06),
            (-1.42, 1.02, 0.28, 0.66, 1.05, 1.08),
            (0.68, 1.00, 0.28, 0.66, 1.04, 1.06),
            (1.44, 1.02, 0.28, 0.66, 1.00, 1.04),
            (2.10, 0.95, 0.30, 0.62, 0.92, 0.96),
            (2.34, 0.84, 0.34, 0.58, 0.82, 0.86),
        ],
        "cabin_sections": [
            (-2.12, 0.86, 0.98, 1.56),
            (-1.60, 0.88, 1.00, 1.66),
            (0.45, 0.88, 1.00, 1.66),
            (1.06, 0.88, 0.98, 1.10),
        ],
        "roof_cap": (-1.75, 0.45, 1.38, 1.67),
    })

    # 3. Low-Slung GT Sports Coupe (wide rear haunches, sleek swept roof, rear spoiler)
    build_traffic_car_glb("traffic_coupe.glb", {
        "name": "TrafficCoupeRoot",
        "half_width": 0.98,
        "front_y": 2.24,
        "rear_y": -2.20,
        "headlamp_z": 0.54,
        "taillamp_z": 0.72,
        "mirror_y": 0.50,
        "mirror_z": 0.88,
        "wheel_r": 0.34,
        "wheel_ys": [-1.32, 1.36],
        "full_tailbar": False,
        "spoiler": (-2.04, 0.88, 1.56),
        "body_sections": [
            (-2.20, 0.86, 0.26, 0.50, 0.76, 0.82),
            (-1.82, 0.98, 0.20, 0.52, 0.84, 0.86),
            (-1.32, 1.02, 0.18, 0.54, 0.86, 0.88),
            (0.55, 0.96, 0.18, 0.50, 0.82, 0.84),
            (1.36, 0.99, 0.18, 0.50, 0.78, 0.82),
            (2.02, 0.90, 0.20, 0.44, 0.64, 0.68),
            (2.24, 0.76, 0.24, 0.40, 0.52, 0.56),
        ],
        "cabin_sections": [
            (-1.62, 0.78, 0.80, 0.92),
            (-0.78, 0.80, 0.80, 1.24),
            (0.18, 0.80, 0.80, 1.24),
            (0.86, 0.82, 0.78, 0.88),
        ],
        "roof_cap": (-0.75, 0.18, 1.18, 1.25),
    })

    # 4. Modern Compact Urban Hatchback (crisp city proportions, upright rear hatch)
    build_traffic_car_glb("traffic_hatch.glb", {
        "name": "TrafficHatchRoot",
        "half_width": 0.90,
        "front_y": 2.04,
        "rear_y": -2.02,
        "headlamp_z": 0.62,
        "taillamp_z": 0.82,
        "mirror_y": 0.56,
        "mirror_z": 0.98,
        "wheel_r": 0.32,
        "wheel_ys": [-1.24, 1.26],
        "full_tailbar": False,
        "body_sections": [
            (-2.02, 0.80, 0.28, 0.56, 0.84, 0.88),
            (-1.75, 0.89, 0.22, 0.56, 0.88, 0.92),
            (-1.24, 0.92, 0.20, 0.56, 0.90, 0.92),
            (0.54, 0.90, 0.20, 0.54, 0.88, 0.90),
            (1.26, 0.92, 0.20, 0.54, 0.84, 0.86),
            (1.84, 0.84, 0.24, 0.48, 0.72, 0.76),
            (2.04, 0.72, 0.28, 0.46, 0.62, 0.66),
        ],
        "cabin_sections": [
            (-1.82, 0.78, 0.86, 1.38),
            (-1.32, 0.80, 0.88, 1.46),
            (0.35, 0.80, 0.88, 1.46),
            (0.95, 0.82, 0.84, 0.96),
        ],
        "roof_cap": (-1.38, 0.35, 1.24, 1.47),
    })


def _build_lofted_palm(name, sections, mat, parent, segs=12, subsurf=2):
    """
    Lofts an explicit anatomical palm mesh from a list of
    (center_vec, right_vec, normal_vec, half_w, half_t, arch_h) rings.
    Avoids twisting and produces a genuinely flat-yet-sculpted human hand profile.
    """
    bm = bmesh.new()
    rings = []
    for (center, r_vec, n_vec, hw, ht, arch_h) in sections:
        c = Vector(center)
        rv = Vector(r_vec).normalized()
        nv = Vector(n_vec).normalized()
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            ca = math.cos(a)
            sa = math.sin(a)
            # Subtle palmar concavity on underside & dorsal arch on top
            arch = (1.0 - ca * ca) * arch_h
            # Slightly flatter on palmar side than dorsal side
            t_scale = 0.85 if sa < 0 else 1.05
            pos = c + rv * (ca * hw) + nv * (sa * ht * t_scale + arch)
            ring.append(bm.verts.new(pos))
        rings.append(ring)

    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

    # Rounded end caps
    c_start = bm.verts.new(Vector(sections[0][0]))
    c_end = bm.verts.new(Vector(sections[-1][0]))
    for s in range(segs):
        sn = (s + 1) % segs
        bm.faces.new((rings[0][sn], rings[0][s], c_start))
        bm.faces.new((rings[-1][s], rings[-1][sn], c_end))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_obj(name, bm, mat, parent)
    smooth_subsurf(obj, levels=subsurf)
    return obj


def build_driver_hands_glb():
    """
    Exports two sculpted Subdivision-Surface first-person driver hands:
      1. assets/models/driver_hand_left.glb  (anatomical left hand gripping 9:30 wheel rim + watch + cuff + sleeve)
      2. assets/models/driver_hand_right.glb (anatomical relaxed/gripping right hand + cuff + sleeve)
    Coordinate map: Blender (x, y, z) -> Three.js (X=x, Y=z, Z=-y).
    """
    # =========================================================================
    # 1. LEFT HAND ON STEERING WHEEL (origin = center of 0.0185m rim tube at 9:30)
    # =========================================================================
    reset_scene()

    skin_mat = make_mat("DriverSkin", (0.72, 0.50, 0.39), roughness=0.64, metallic=0.01)
    nail_mat = make_mat("DriverNail", (0.78, 0.60, 0.52), roughness=0.38, metallic=0.03)
    cuff_mat = make_mat("ShirtCuff", (0.82, 0.85, 0.90), roughness=0.78, metallic=0.0)
    sleeve_mat = make_mat("JacketSleeve", (0.10, 0.12, 0.16), roughness=0.86, metallic=0.03)
    steel_mat = make_mat("WatchSteel", (0.86, 0.89, 0.94), roughness=0.20, metallic=0.92)
    dial_mat = make_mat("WatchDial", (0.06, 0.09, 0.16), roughness=0.14, metallic=0.25)
    strap_mat = make_mat("WatchStrap", (0.12, 0.08, 0.06), roughness=0.62, metallic=0.06)
    lume_mat = make_mat("WatchLume", (0.90, 0.95, 0.98), roughness=0.2, emission=(0.85, 0.92, 1.0), emission_strength=0.45)

    root = bpy.data.objects.new("DriverLeftHandRoot", None)
    bpy.context.collection.objects.link(root)

    # ONE CONTINUOUS seamless loft from deep inside the shirt cuff -> tapered wrist -> heel of palm -> arched metacarpals!
    # Zero pinch or seam between wrist and palm!
    palm_r = Vector((0.0, 0.0, 1.0))
    palm_n = Vector((-0.82, -0.57, 0.0)).normalized()
    wrist_r = Vector((-0.25, 0.35, 0.90)).normalized()
    wrist_n = Vector((-0.78, -0.56, 0.27)).normalized()
    _build_lofted_palm(
        "LeftHandAndWrist",
        [
            ((-0.072, -0.136, -0.082), wrist_r, wrist_n, 0.026, 0.021, 0.000),
            ((-0.056, -0.106, -0.063), wrist_r, wrist_n, 0.024, 0.019, 0.000),
            ((-0.043, -0.080, -0.047), wrist_r, wrist_n, 0.023, 0.017, 0.001),
            ((-0.033, -0.056, -0.032), palm_r, palm_n, 0.026, 0.016, 0.001),
            ((-0.027, -0.036, -0.018), palm_r, palm_n, 0.032, 0.015, 0.002),
            ((-0.023, -0.018, -0.004), palm_r, palm_n, 0.036, 0.014, 0.003),
            ((-0.020, -0.002, 0.002), palm_r, palm_n, 0.038, 0.013, 0.004),
            ((-0.015, 0.009, 0.003), palm_r, palm_n, 0.036, 0.012, 0.003),
            ((-0.007, 0.016, 0.002), palm_r, palm_n, 0.032, 0.009, 0.001),
        ],
        skin_mat,
        root,
        segs=16,
        subsurf=2,
    )

    # Soft thenar (thumb-base) muscle contour blending organically from lower palm into thumb
    make_curved_tube(
        "LeftThenarPad",
        [
            ((-0.024, -0.034, -0.004), 0.015, 0.013),
            ((-0.018, -0.022, 0.012), 0.014, 0.012),
            ((-0.008, -0.016, 0.024), 0.011, 0.010),
        ],
        skin_mat,
        root,
        segments=10,
        subsurf_levels=2,
    )

    # 4 Articulated, gently tapered fingers wrapping tightly around the 0.0185m rim tube
    finger_specs = [
        ("Index", 0.027, 0.0076, 0.0056, 0.013, -0.012),
        ("Middle", 0.009, 0.0079, 0.0058, 0.011, -0.015),
        ("Ring", -0.009, 0.0074, 0.0054, 0.013, -0.013),
        ("Pinky", -0.025, 0.0064, 0.0047, 0.017, -0.009),
    ]
    for (fname, fz, r_base, r_tip, tip_x, tip_y) in finger_specs:
        r_mid1 = r_base * 0.94
        r_mid2 = r_base * 0.84
        make_curved_tube(
            f"LeftFinger_{fname}",
            [
                ((-0.013, 0.009, fz), r_base * 1.05, r_base * 0.96),
                ((-0.002, 0.020, fz + 0.001), r_base, r_base * 0.92),
                ((0.012, 0.021, fz + 0.001), r_mid1, r_mid1 * 0.92),
                ((0.021, 0.010, fz), r_mid2, r_mid2 * 0.92),
                ((0.020, -0.004, fz - 0.001), r_tip * 1.12, r_tip * 1.02),
                ((tip_x, tip_y, fz - 0.001), r_tip, r_tip * 0.92),
            ],
            skin_mat,
            root,
            segments=10,
            subsurf_levels=2,
        )

    # Anatomical opposable left thumb hugging SNUGLY against the rim surface (zero air gap!)
    make_curved_tube(
        "LeftThumb",
        [
            ((-0.018, -0.018, 0.008), 0.0115, 0.0105),
            ((-0.008, -0.019, 0.022), 0.0096, 0.0088),
            ((0.004, -0.017, 0.034), 0.0086, 0.0078),
            ((0.012, -0.012, 0.044), 0.0078, 0.0070),
            ((0.016, -0.006, 0.050), 0.0068, 0.0058),
        ],
        skin_mat,
        root,
        segments=10,
        subsurf_levels=2,
    )

    # Subtle thumbnail cap resting flush on thumb tip
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.012, -0.013, 0.048))
    tnail = bpy.context.active_object
    tnail.name = "LeftThumbNail"
    tnail.scale = (0.0075, 0.0028, 0.0085)
    tnail.rotation_euler = (0.25, -0.55, 0.55)
    bpy.ops.object.transform_apply(scale=True)
    tnail.data.materials.append(nail_mat)
    tnail.parent = root
    smooth_bevel(tnail, width=0.001, segments=2)

    # Classic Luxury Wristwatch seated flush around the seamless wrist (dial angled toward driver!)
    w_pos = Vector((-0.046, -0.088, -0.052))
    w_dir = (Vector((-0.072, -0.136, -0.082)) - Vector((-0.033, -0.056, -0.032))).normalized()
    w_rot = Vector((0, 0, 1)).rotation_difference(w_dir).to_euler()

    watch_grp = bpy.data.objects.new("LeftWristWatch", None)
    bpy.context.collection.objects.link(watch_grp)
    watch_grp.parent = root
    watch_grp.location = w_pos
    watch_grp.rotation_euler = w_rot

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.023, minor_radius=0.0032,
        major_segments=24, minor_segments=10,
        location=(0, 0, 0),
    )
    strap = bpy.context.active_object
    strap.name = "WatchStrap"
    strap.scale = (1.08, 0.84, 1.45)
    bpy.ops.object.transform_apply(scale=True)
    strap.data.materials.append(strap_mat)
    strap.parent = watch_grp
    for p in strap.data.polygons:
        p.use_smooth = True

    # Brushed steel watch case + dark midnight dial facing upward toward driver's eye
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=0.0150, depth=0.0055,
        location=(-0.012, -0.014, 0.0), rotation=(0.90, -0.62, 0.0),
    )
    wcase = bpy.context.active_object
    wcase.name = "WatchCase"
    wcase.data.materials.append(steel_mat)
    wcase.parent = watch_grp
    smooth_bevel(wcase, width=0.0012, segments=2)

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=0.0128, depth=0.0062,
        location=(-0.0125, -0.0145, 0.0), rotation=(0.90, -0.62, 0.0),
    )
    wdial = bpy.context.active_object
    wdial.name = "WatchDial"
    wdial.data.materials.append(dial_mat)
    wdial.parent = watch_grp

    bpy.ops.mesh.primitive_cube_add(size=1, location=(-0.0145, -0.017, 0.0))
    whand = bpy.context.active_object
    whand.name = "WatchHands"
    whand.scale = (0.0013, 0.0013, 0.0080)
    whand.rotation_euler = (0.90, -0.62, 0.4)
    bpy.ops.object.transform_apply(scale=True)
    whand.data.materials.append(lume_mat)
    whand.parent = watch_grp

    # Crisp off-white cotton shirt cuff peeking 1.6 cm out of the blazer sleeve
    make_curved_tube(
        "LeftShirtCuff",
        [
            ((-0.058, -0.111, -0.066), 0.028, 0.022),
            ((-0.069, -0.133, -0.079), 0.030, 0.024),
            ((-0.078, -0.152, -0.091), 0.031, 0.025),
        ],
        cuff_mat,
        root,
        segments=16,
        subsurf_levels=1,
    )

    # Tailored dark charcoal wool blazer sleeve sweeping back toward left elbow/shoulder
    make_curved_tube(
        "LeftJacketSleeve",
        [
            ((-0.068, -0.132, -0.079), 0.034, 0.028),
            ((-0.088, -0.174, -0.104), 0.038, 0.033),
            ((-0.118, -0.242, -0.145), 0.043, 0.039),
            ((-0.156, -0.335, -0.200), 0.048, 0.044),
        ],
        sleeve_mat,
        root,
        segments=16,
        subsurf_levels=2,
    )

    out_left = os.path.join(OUT_DIR, "driver_hand_left.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_left,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_left}")

    # =========================================================================
    # 2. RIGHT HAND (seamless wrist+palm in relaxed/cupping pose for shifter, wiper, & 3D sunglasses)
    # =========================================================================
    reset_scene()

    skin_mat = make_mat("DriverSkin", (0.72, 0.50, 0.39), roughness=0.64, metallic=0.01)
    nail_mat = make_mat("DriverNail", (0.78, 0.60, 0.52), roughness=0.38, metallic=0.03)
    cuff_mat = make_mat("ShirtCuff", (0.82, 0.85, 0.90), roughness=0.78, metallic=0.0)
    sleeve_mat = make_mat("JacketSleeve", (0.10, 0.12, 0.16), roughness=0.86, metallic=0.03)

    r_root = bpy.data.objects.new("DriverRightHandRoot", None)
    bpy.context.collection.objects.link(r_root)

    # ONE CONTINUOUS seamless loft from wrist -> palm -> arched knuckle bridge (zero wrist seam!)
    r_palm_r = Vector((1.0, 0.0, 0.0))
    r_palm_n = Vector((0.0, 0.0, 1.0))
    _build_lofted_palm(
        "RightHandAndWrist",
        [
            ((0.016, -0.114, -0.012), r_palm_r, r_palm_n, 0.026, 0.020, 0.000),
            ((0.010, -0.084, -0.008), r_palm_r, r_palm_n, 0.024, 0.018, 0.000),
            ((0.005, -0.056, -0.005), r_palm_r, r_palm_n, 0.026, 0.016, 0.001),
            ((0.004, -0.032, -0.002), r_palm_r, r_palm_n, 0.032, 0.015, 0.003),
            ((0.002, -0.006, 0.002), r_palm_r, r_palm_n, 0.037, 0.014, 0.005),
            ((0.000, 0.020, 0.004), r_palm_r, r_palm_n, 0.038, 0.013, 0.005),
            ((0.000, 0.040, 0.002), r_palm_r, r_palm_n, 0.035, 0.011, 0.003),
        ],
        skin_mat,
        r_root,
        segs=16,
        subsurf=2,
    )

    # Right thenar muscle pad
    make_curved_tube(
        "RightThenarPad",
        [
            ((-0.018, -0.036, -0.006), 0.015, 0.012),
            ((-0.026, -0.014, -0.006), 0.014, 0.012),
            ((-0.033, 0.004, -0.008), 0.011, 0.010),
        ],
        skin_mat,
        r_root,
        segments=10,
        subsurf_levels=2,
    )

    # 4 Gently curled, anatomically proportioned right fingers (index on -X, pinky on +X)
    r_fingers = [
        ("Index", -0.026, 0.0075, 0.0055, 0.068, -0.032),
        ("Middle", -0.008, 0.0078, 0.0057, 0.076, -0.037),
        ("Ring", 0.010, 0.0073, 0.0053, 0.070, -0.036),
        ("Pinky", 0.026, 0.0063, 0.0046, 0.056, -0.029),
    ]
    for (fname, fx, r_base, r_tip, flen, drop_z) in r_fingers:
        y0 = 0.034
        make_curved_tube(
            f"RightFinger_{fname}",
            [
                ((fx, y0, 0.002), r_base * 1.04, r_base * 0.94),
                ((fx * 1.02, y0 + flen * 0.36, 0.000), r_base * 0.96, r_base * 0.88),
                ((fx * 1.03, y0 + flen * 0.68, drop_z * 0.38), r_base * 0.84, r_base * 0.78),
                ((fx * 1.02, y0 + flen * 0.90, drop_z * 0.78), r_tip * 1.10, r_tip * 1.00),
                ((fx * 1.00, y0 + flen * 0.98, drop_z), r_tip, r_tip * 0.88),
            ],
            skin_mat,
            r_root,
            segments=10,
            subsurf_levels=2,
        )

    # Opposable right thumb curving forward & slightly inward on -X side
    make_curved_tube(
        "RightThumb",
        [
            ((-0.026, -0.016, -0.006), 0.0115, 0.0105),
            ((-0.038, 0.006, -0.010), 0.0096, 0.0088),
            ((-0.045, 0.028, -0.016), 0.0084, 0.0076),
            ((-0.042, 0.048, -0.022), 0.0075, 0.0066),
            ((-0.036, 0.060, -0.026), 0.0064, 0.0056),
        ],
        skin_mat,
        r_root,
        segments=10,
        subsurf_levels=2,
    )

    # Crisp off-white cotton shirt cuff + tailored charcoal blazer sleeve (wrist is seamlessly lofted in RightHandAndWrist!)

    make_curved_tube(
        "RightShirtCuff",
        [
            ((0.012, -0.094, -0.010), 0.029, 0.023),
            ((0.018, -0.118, -0.013), 0.031, 0.025),
            ((0.022, -0.136, -0.015), 0.032, 0.026),
        ],
        cuff_mat,
        r_root,
        segments=14,
        subsurf_levels=1,
    )

    make_curved_tube(
        "RightJacketSleeve",
        [
            ((0.018, -0.118, -0.013), 0.035, 0.029),
            ((0.028, -0.168, -0.020), 0.040, 0.035),
            ((0.042, -0.245, -0.032), 0.045, 0.041),
            ((0.058, -0.340, -0.048), 0.050, 0.046),
        ],
        sleeve_mat,
        r_root,
        segments=16,
        subsurf_levels=2,
    )

    out_right = os.path.join(OUT_DIR, "driver_hand_right.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_right,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_right}")


if __name__ == "__main__":
    build_character_seated_glb()
    build_showcase_cabrio_glb()
    build_cabrio_bucket_seat_glb()
    build_all_traffic_cars_glb()
    build_driver_hands_glb()
    with open(os.path.join(PROJECT_ROOT, "scripts", "blender_build.log"), "w", encoding="utf-8") as f:
        f.write("OK\n")
