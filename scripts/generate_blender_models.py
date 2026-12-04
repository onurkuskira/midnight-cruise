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


def _add_closed_wire_loop(name, pts, radius, mat, parent, segs=8):
    """Sweeps a smooth closed circular wire around a 3D loop of points (ideal for Ray-Ban Aviator rims)."""
    bm = bmesh.new()
    n = len(pts)
    vecs = [Vector(p) for p in pts]
    rings = []
    for i in range(n):
        p_prev = vecs[(i - 1) % n]
        p_curr = vecs[i]
        p_next = vecs[(i + 1) % n]
        t = (p_next - p_prev)
        if t.length < 1e-6:
            t = Vector((1, 0, 0))
        t.normalize()
        ref = Vector((0, 1, 0)) if abs(t.y) < 0.85 else Vector((0, 0, 1))
        u = t.cross(ref).normalized()
        v = t.cross(u).normalized()
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            ring.append(bm.verts.new(p_curr + u * (math.cos(a) * radius) + v * (math.sin(a) * radius)))
        rings.append(ring)
    for i in range(n):
        r0 = rings[i]
        r1 = rings[(i + 1) % n]
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_obj(name, bm, mat, parent)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def _add_curved_lens_mesh(name, pts, thickness, mat, parent):
    """Builds a slightly curved, solid Subdivision-ready Ray-Ban teardrop lens from a 3D contour."""
    bm = bmesh.new()
    front_verts = []
    back_verts = []
    half_t = thickness * 0.5
    c_front = Vector((0, 0, 0))
    c_back = Vector((0, 0, 0))
    for p in pts:
        v = Vector(p)
        vf = Vector((v.x, v.y + half_t, v.z))
        vb = Vector((v.x, v.y - half_t, v.z))
        front_verts.append(bm.verts.new(vf))
        back_verts.append(bm.verts.new(vb))
        c_front += vf
        c_back += vb
    n = len(pts)
    c_front = c_front / n + Vector((0, 0.0022, 0))
    c_back = c_back / n + Vector((0, 0.0012, 0))
    cf_v = bm.verts.new(c_front)
    cb_v = bm.verts.new(c_back)
    for i in range(n):
        inext = (i + 1) % n
        bm.faces.new((front_verts[i], front_verts[inext], cf_v))
        bm.faces.new((back_verts[inext], back_verts[i], cb_v))
        bm.faces.new((front_verts[i], back_verts[i], back_verts[inext], front_verts[inext]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = create_mesh_obj(name, bm, mat, parent)
    smooth_subsurf(obj, levels=1)
    return obj


def build_rayban_aviator_group(name="SunglassesMesh", parent=None, location=(0, 0, 0), scale=1.0):
    """
    Authentic Ray-Ban RB3025 Pilot (Aviator) in Blender (+Y forward, +Z up):
      - Teardrop G-15 dark green-smoke glossy polarized lenses with subtle wrap-around curvature
      - Ultra-slim 18k gold tubular wire rims & iconic double bridge (brow bar + nose bridge)
      - Silicone nose pads on fine gold wire arms
      - Hinged gold temples sweeping back over the ears with dark tortoiseshell acetate tips
    """
    gold_mat = make_mat("AviatorGoldMat", (0.88, 0.72, 0.34), roughness=0.16, metallic=0.96)
    lens_mat = make_mat("AviatorLensMat", (0.04, 0.11, 0.08), roughness=0.06, metallic=0.28, alpha=0.84)
    pad_mat = make_mat("AviatorPadMat", (0.88, 0.86, 0.80), roughness=0.35, alpha=0.72)
    tip_mat = make_mat("AviatorTipMat", (0.14, 0.07, 0.03), roughness=0.26, metallic=0.04)

    sg_root = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(sg_root)
    if parent is not None:
        sg_root.parent = parent
    sg_root.location = location
    sg_root.scale = (scale, scale, scale)

    # Classic Ray-Ban RB3025 teardrop contour in local lens space (u = outward from nose, v = up/down)
    teardrop_uv = [
        (-0.020,  0.0155),  # inner top (near bridge)
        (-0.008,  0.0178),  # upper inner brow
        ( 0.008,  0.0180),  # upper mid brow
        ( 0.022,  0.0152),  # outer top brow
        ( 0.029,  0.0092),  # temple hinge shoulder
        ( 0.030, -0.0005),  # outer cheek curve
        ( 0.026, -0.0125),  # lower outer teardrop belly
        ( 0.018, -0.0218),  # bottom-outer drop
        ( 0.006, -0.0246),  # lowest teardrop point
        (-0.006, -0.0215),  # lower inner sweep
        (-0.015, -0.0135),  # inner cheek taper
        (-0.020, -0.0030),  # inner nose wall
        (-0.022,  0.0075),  # inner nose upper
    ]

    for side, tag in [(-1, "L"), (1, "R")]:
        cx = side * 0.0345
        pts = []
        for (u, v) in teardrop_uv:
            px = cx + side * u
            # Wrap-around curve hugging face contour (-Y toward cheeks at outer edge)
            wrap_y = -0.0045 * ((abs(px) / 0.064) ** 2) + 0.0018 * (1.0 - abs(v) / 0.025)
            pts.append((px, wrap_y, v))
        if side < 0:
            pts = list(reversed(pts))

        _add_closed_wire_loop(f"AviatorRim_{tag}", pts, 0.00145, gold_mat, sg_root, segs=8)
        _add_curved_lens_mesh(f"AviatorLens_{tag}", pts, 0.0016, lens_mat, sg_root)

        # Fine gold nose-pad wire + silicone pad
        make_curved_tube(
            f"AviatorPadArm_{tag}",
            [
                ((side * 0.014, -0.001, 0.003), 0.0007, 0.0007),
                ((side * 0.011, -0.006, -0.001), 0.0007, 0.0007),
            ],
            gold_mat,
            sg_root,
            segments=6,
            subsurf_levels=0,
        )
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=8, ring_count=6, radius=1.0, location=(side * 0.0095, -0.0075, -0.002)
        )
        pad = bpy.context.active_object
        pad.name = f"AviatorNosePad_{tag}"
        pad.scale = (0.0022, 0.0038, 0.0060)
        pad.rotation_euler = (0.15, side * -0.35, 0.0)
        bpy.ops.object.transform_apply(scale=True)
        pad.data.materials.append(pad_mat)
        pad.parent = sg_root

        # Outer gold hinge endpiece + sleek gold temple sweeping back to ear
        make_curved_tube(
            f"AviatorTemple_{tag}",
            [
                ((side * 0.063, -0.004, 0.0095), 0.0017, 0.0017),
                ((side * 0.069, -0.008, 0.0095), 0.0014, 0.0014),
                ((side * 0.075, -0.042, 0.0085), 0.0011, 0.0013),
                ((side * 0.077, -0.088, 0.0055), 0.0011, 0.0013),
                ((side * 0.076, -0.105, 0.0020), 0.0012, 0.0014),
            ],
            gold_mat,
            sg_root,
            segments=8,
            subsurf_levels=0,
        )

        # Tortoiseshell acetate ear tip curving down behind ear
        make_curved_tube(
            f"AviatorEarTip_{tag}",
            [
                ((side * 0.076, -0.103, 0.0022), 0.0019, 0.0023),
                ((side * 0.075, -0.118, -0.0055), 0.0021, 0.0027),
                ((side * 0.073, -0.128, -0.0175), 0.0020, 0.0025),
                ((side * 0.072, -0.131, -0.0245), 0.0015, 0.0018),
            ],
            tip_mat,
            sg_root,
            segments=8,
            subsurf_levels=1,
        )

    # Iconic Double Bridge: upper straight/gently arched brow bar + lower sculpted nose bridge
    make_curved_tube(
        "AviatorBrowBar",
        [
            ((-0.018, 0.0018, 0.0160), 0.0012, 0.0012),
            ((-0.008, 0.0032, 0.0168), 0.0012, 0.0012),
            (( 0.000, 0.0036, 0.0170), 0.0012, 0.0012),
            (( 0.008, 0.0032, 0.0168), 0.0012, 0.0012),
            (( 0.018, 0.0018, 0.0160), 0.0012, 0.0012),
        ],
        gold_mat,
        sg_root,
        segments=8,
        subsurf_levels=0,
    )
    make_curved_tube(
        "AviatorNoseBridge",
        [
            ((-0.015, 0.0008, 0.0072), 0.0011, 0.0011),
            ((-0.007, 0.0026, 0.0094), 0.0011, 0.0011),
            (( 0.000, 0.0032, 0.0102), 0.0011, 0.0011),
            (( 0.007, 0.0026, 0.0094), 0.0011, 0.0011),
            (( 0.015, 0.0008, 0.0072), 0.0011, 0.0011),
        ],
        gold_mat,
        sg_root,
        segments=8,
        subsurf_levels=0,
    )

    return sg_root


def build_rayban_aviator_glb():
    """Exports standalone Blender-sculpted Ray-Ban RB3025 Pilot Aviator for first-person hand animation."""
    reset_scene()
    build_rayban_aviator_group("RayBanAviatorRoot", parent=None, location=(0, 0, 0), scale=1.0)
    out_path = os.path.join(OUT_DIR, "rayban_aviator.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


def build_character_seated_glb():
    """
    Anatomically proportioned seated human character for a classic Cabrio (Blender 5.3.0 sculpted).
    Origin (0, 0, 0) = center of seat cushion under hips (Three.js y = 0.60).
    Faces +Y in Blender -> -Z (forward) in Three.js!
    Named nodes for Three.js animation & tinting:
      - HeadPivot (rotates smoothly for look/head-bob)
      - LeftArmPivot / RightArmPivot (connected shoulders + sculpted hands with fingers & thumb)
      - JacketMesh (material 'JacketMat' tinted per player)
      - ShirtMesh (material 'ShirtMat' tinted per player)
      - HairMesh (material 'HairMat' tinted per player)
      - SunglassesMesh (authentic Blender-sculpted Ray-Ban RB3025 Pilot Aviator)
    """
    reset_scene()

    skin_mat = make_mat("SkinMat", (0.76, 0.56, 0.44), roughness=0.58)
    lip_mat = make_mat("LipMat", (0.64, 0.39, 0.34), roughness=0.46)
    jacket_mat = make_mat("JacketMat", (0.26, 0.23, 0.34), roughness=0.72, metallic=0.06)
    rib_mat = make_mat("JacketRibMat", (0.11, 0.12, 0.15), roughness=0.86, metallic=0.02)
    zip_mat = make_mat("ZipperMetalMat", (0.78, 0.80, 0.84), roughness=0.24, metallic=0.92)
    shirt_mat = make_mat("ShirtMat", (0.88, 0.89, 0.92), roughness=0.82)
    pants_mat = make_mat("PantsMat", (0.12, 0.14, 0.19), roughness=0.86)
    shoe_mat = make_mat("ShoeUpperMat", (0.10, 0.11, 0.14), roughness=0.72, metallic=0.04)
    sole_mat = make_mat("ShoeSoleMat", (0.88, 0.88, 0.90), roughness=0.78)
    hair_mat = make_mat("HairMat", (0.14, 0.10, 0.08), roughness=0.72)
    sclera_mat = make_mat("EyeScleraMat", (0.90, 0.90, 0.92), roughness=0.22)
    eye_mat = make_mat("EyeMat", (0.07, 0.06, 0.06), roughness=0.14)

    root = bpy.data.objects.new("CharacterRoot", None)
    bpy.context.collection.objects.link(root)

    # 1. Seated Pelvis + Natural Thighs + Bent Knees, Shins & Low-Top Sneakers
    make_tapered_limb(
        "PelvisMesh",
        [
            (0.0, -0.02, 0.01, 0.165, 0.125),
            (0.0, 0.01, 0.075, 0.172, 0.132),
            (0.0, -0.01, 0.14, 0.148, 0.112),
        ],
        pants_mat,
        root,
    )

    for side, tag in [(-1, "L"), (1, "R")]:
        bm = bmesh.new()
        rings = []
        thigh_pts = [
            (side * 0.088, 0.02, 0.065, 0.074, 0.066),
            (side * 0.095, 0.18, 0.072, 0.065, 0.059),
            (side * 0.102, 0.34, 0.062, 0.055, 0.053),
            (side * 0.104, 0.37, -0.04, 0.049, 0.049),
            (side * 0.105, 0.38, -0.24, 0.042, 0.042),
        ]
        segs = 12
        for idx, (cx, cy, cz, rx, rz) in enumerate(thigh_pts):
            ring = []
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

        # Low-top sneaker at bottom of shin
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.106, 0.435, -0.265))
        shoe = bpy.context.active_object
        shoe.name = f"SneakerUpper_{tag}"
        shoe.scale = (0.088, 0.185, 0.056)
        bpy.ops.object.transform_apply(scale=True)
        shoe.data.materials.append(shoe_mat)
        shoe.parent = root
        smooth_bevel(shoe, width=0.018, segments=3)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.106, 0.435, -0.296))
        sole = bpy.context.active_object
        sole.name = f"SneakerSole_{tag}"
        sole.scale = (0.092, 0.192, 0.022)
        bpy.ops.object.transform_apply(scale=True)
        sole.data.materials.append(sole_mat)
        sole.parent = root
        smooth_bevel(sole, width=0.008, segments=2)

    # 2. Tailored Streetwear Bomber / Leather Jacket + Ribbed Hem + Collar + Zipper + Inner Crew-Neck
    make_tapered_limb(
        "JacketMesh",
        [
            (0.0, -0.02, 0.115, 0.150, 0.106),
            (0.0, -0.03, 0.225, 0.160, 0.114),
            (0.0, -0.04, 0.365, 0.192, 0.120),
            (0.0, -0.05, 0.475, 0.214, 0.108),
            (0.0, -0.06, 0.525, 0.152, 0.088),
        ],
        jacket_mat,
        root,
        segments=16,
    )

    # Ribbed bomber waistband & stand-up collar
    make_tapered_limb(
        "JacketWaistRib",
        [
            (0.0, -0.018, 0.095, 0.152, 0.108),
            (0.0, -0.022, 0.130, 0.155, 0.111),
        ],
        rib_mat,
        root,
        segments=16,
    )
    make_tapered_limb(
        "JacketCollarRib",
        [
            (0.0, -0.055, 0.505, 0.088, 0.082),
            (0.0, -0.058, 0.548, 0.076, 0.074),
        ],
        rib_mat,
        root,
        segments=14,
    )

    # Crisp crew-neck inner tee visible in front jacket V-opening
    make_tapered_limb(
        "ShirtMesh",
        [
            (0.0, 0.022, 0.22, 0.066, 0.072),
            (0.0, 0.010, 0.38, 0.078, 0.086),
            (0.0, -0.025, 0.50, 0.070, 0.082),
            (0.0, -0.048, 0.548, 0.058, 0.064),
        ],
        shirt_mat,
        root,
        segments=14,
    )

    # Jacket sculpted front lapels & brushed metallic zipper edges
    for side, tag in [(-1, "L"), (1, "R")]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.076, 0.056, 0.435))
        lapel = bpy.context.active_object
        lapel.name = f"JacketLapel_{tag}"
        lapel.scale = (0.042, 0.026, 0.14)
        lapel.rotation_euler = (0.14, side * 0.18, side * -0.22)
        bpy.ops.object.transform_apply(scale=True)
        lapel.data.materials.append(jacket_mat)
        lapel.parent = root
        smooth_subsurf(lapel, levels=1)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.048, 0.074, 0.315))
        zip_edge = bpy.context.active_object
        zip_edge.name = f"JacketZip_{tag}"
        zip_edge.scale = (0.008, 0.008, 0.34)
        zip_edge.rotation_euler = (0.10, side * 0.08, 0.0)
        bpy.ops.object.transform_apply(scale=True)
        zip_edge.data.materials.append(zip_mat)
        zip_edge.parent = root

    # 3. Seamless Articulated Left & Right Arms (Deltoid Shoulder Cap -> Sleeve -> Ribbed Cuff -> Sculpted Hand!)
    for side, tag in [(-1, "Left"), (1, "Right")]:
        arm_pivot = bpy.data.objects.new(f"{tag}ArmPivot", None)
        bpy.context.collection.objects.link(arm_pivot)
        arm_pivot.parent = root
        arm_pivot.location = (side * 0.205, -0.045, 0.468)

        # Rounded deltoid shoulder cap hiding joint seam at any arm rotation angle
        bpy.ops.mesh.primitive_uv_sphere_add(segments=14, ring_count=10, radius=1.0, location=(-side * 0.012, 0.0, -0.005))
        sh_cap = bpy.context.active_object
        sh_cap.name = f"ShoulderCap_{tag}"
        sh_cap.scale = (0.068, 0.068, 0.066)
        bpy.ops.object.transform_apply(scale=True)
        sh_cap.data.materials.append(jacket_mat)
        sh_cap.parent = arm_pivot
        smooth_subsurf(sh_cap, levels=1)

        # Continuous tapered bomber sleeve down to elbow and forward to wrist
        make_curved_tube(
            f"JacketArm_{tag}",
            [
                ((-side * 0.010, 0.000, 0.000), 0.062, 0.060),
                (( side * 0.022, 0.028, -0.115), 0.052, 0.050),
                (( side * 0.032, 0.072, -0.222), 0.047, 0.046),
                (( side * 0.004, 0.172, -0.266), 0.042, 0.040),
                ((-side * 0.036, 0.264, -0.292), 0.035, 0.033),
            ],
            jacket_mat,
            arm_pivot,
            segments=12,
            subsurf_levels=1,
        )

        # Ribbed bomber wrist cuff
        make_curved_tube(
            f"JacketCuff_{tag}",
            [
                ((-side * 0.032, 0.254, -0.289), 0.036, 0.034),
                ((-side * 0.042, 0.278, -0.296), 0.032, 0.030),
            ],
            rib_mat,
            arm_pivot,
            segments=12,
            subsurf_levels=1,
        )

        # Sculpted wrist + anatomical palm + curled finger cluster + thumb (replaces potato sphere!)
        make_curved_tube(
            f"HandPalm_{tag}",
            [
                ((-side * 0.041, 0.274, -0.295), 0.024, 0.019),
                ((-side * 0.046, 0.296, -0.300), 0.032, 0.016),
                ((-side * 0.048, 0.324, -0.304), 0.034, 0.014),
                ((-side * 0.048, 0.342, -0.312), 0.030, 0.011),
            ],
            skin_mat,
            arm_pivot,
            segments=12,
            subsurf_levels=1,
        )
        # Curled relaxed fingers
        for f_idx, f_off in enumerate([-0.020, -0.007, 0.007, 0.020]):
            flen = 0.036 if f_idx in (1, 2) else (0.033 if f_idx == 0 else 0.027)
            fx = -side * 0.048 + f_off
            make_curved_tube(
                f"HandFinger_{tag}_{f_idx}",
                [
                    ((fx, 0.336, -0.308), 0.0068, 0.0064),
                    ((fx, 0.336 + flen * 0.65, -0.318), 0.0058, 0.0054),
                    ((fx, 0.336 + flen, -0.332), 0.0046, 0.0044),
                ],
                skin_mat,
                arm_pivot,
                segments=6,
                subsurf_levels=1,
            )
        # Opposable thumb tucked naturally inward
        make_curved_tube(
            f"HandThumb_{tag}",
            [
                ((-side * 0.048 - side * 0.024, 0.300, -0.304), 0.0095, 0.0085),
                ((-side * 0.048 - side * 0.036, 0.320, -0.312), 0.0078, 0.0072),
                ((-side * 0.048 - side * 0.034, 0.336, -0.318), 0.0062, 0.0058),
            ],
            skin_mat,
            arm_pivot,
            segments=6,
            subsurf_levels=1,
        )

    # 4. Sculpted Neck + Anatomical Head & Facial Features + Layered Hair + Ray-Ban RB3025 Pilot!
    head_pivot = bpy.data.objects.new("HeadPivot", None)
    bpy.context.collection.objects.link(head_pivot)
    head_pivot.parent = root
    head_pivot.location = (0.0, -0.055, 0.565)

    # Sculpted neck
    make_tapered_limb(
        "NeckMesh",
        [
            (0.0, 0.0, -0.048, 0.054, 0.052),
            (0.0, 0.004, 0.005, 0.046, 0.046),
            (0.0, 0.008, 0.045, 0.044, 0.044),
        ],
        skin_mat,
        head_pivot,
        segments=14,
    )

    # Anatomically sculpted oval head with cheekbones, defined jawline, brow ridge & chin
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=16, radius=1.0, location=(0.0, 0.01, 0.118))
    head = bpy.context.active_object
    head.name = "HeadMesh"
    head.scale = (0.086, 0.098, 0.114)
    bpy.ops.object.transform_apply(scale=True)
    for v in head.data.vertices:
        # Jawline & chin taper
        if v.co.z < 0.095:
            t = max(0.0, (0.095 - v.co.z) / 0.105)
            v.co.x *= 1.0 - t * 0.28
            if v.co.y > 0.01:
                v.co.y += t * 0.014 * (1.0 - min(1.0, abs(v.co.x) / 0.06))
        # Subtle brow ridge & eye-socket indentation
        if v.co.y > 0.065 and 0.115 < v.co.z < 0.136 and 0.012 < abs(v.co.x) < 0.052:
            v.co.y -= 0.005
        if v.co.y > 0.065 and 0.136 <= v.co.z < 0.150 and abs(v.co.x) < 0.055:
            v.co.y += 0.004
    head.data.materials.append(skin_mat)
    head.parent = head_pivot
    smooth_subsurf(head, levels=1)

    # Sculpted nose bridge & tip
    make_curved_tube(
        "NoseMesh",
        [
            ((0.0, 0.097, 0.132), 0.008, 0.007),
            ((0.0, 0.108, 0.113), 0.009, 0.008),
            ((0.0, 0.112, 0.100), 0.011, 0.008),
            ((0.0, 0.102, 0.094), 0.010, 0.006),
        ],
        skin_mat,
        head_pivot,
        segments=8,
        subsurf_levels=1,
    )

    # Natural sculpted lips
    make_curved_tube(
        "LipsMesh",
        [
            ((-0.020, 0.094, 0.072), 0.0045, 0.0038),
            (( 0.000, 0.103, 0.073), 0.0068, 0.0058),
            (( 0.020, 0.094, 0.072), 0.0045, 0.0038),
        ],
        lip_mat,
        head_pivot,
        segments=8,
        subsurf_levels=1,
    )

    for side, tag in [(-1, "L"), (1, "R")]:
        # Contoured ears (aligned cleanly with Aviator temple ear-tips!)
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=10, ring_count=8, radius=1.0, location=(side * 0.086, -0.002, 0.112)
        )
        ear = bpy.context.active_object
        ear.name = f"Ear_{tag}"
        ear.scale = (0.013, 0.021, 0.032)
        ear.rotation_euler = (0.0, side * 0.12, side * -0.15)
        bpy.ops.object.transform_apply(scale=True)
        ear.data.materials.append(skin_mat)
        ear.parent = head_pivot
        smooth_subsurf(ear, levels=1)

        # Expressive eyes (sclera + dark iris)
        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=10, ring_count=8, radius=0.010, location=(side * 0.031, 0.092, 0.125)
        )
        sclera = bpy.context.active_object
        sclera.name = f"EyeSclera_{tag}"
        sclera.scale = (1.15, 0.72, 0.82)
        bpy.ops.object.transform_apply(scale=True)
        sclera.data.materials.append(sclera_mat)
        sclera.parent = head_pivot

        bpy.ops.mesh.primitive_uv_sphere_add(
            segments=10, ring_count=8, radius=0.0060, location=(side * 0.031, 0.0975, 0.125)
        )
        iris = bpy.context.active_object
        iris.name = f"Eye_{tag}"
        iris.scale = (1.0, 0.55, 1.0)
        bpy.ops.object.transform_apply(scale=True)
        iris.data.materials.append(eye_mat)
        iris.parent = head_pivot

        # Sculpted eyebrow arch
        make_curved_tube(
            f"Eyebrow_{tag}",
            [
                ((side * 0.015, 0.099, 0.141), 0.0032, 0.0026),
                ((side * 0.032, 0.098, 0.145), 0.0036, 0.0028),
                ((side * 0.049, 0.090, 0.141), 0.0026, 0.0022),
            ],
            hair_mat,
            head_pivot,
            segments=6,
            subsurf_levels=1,
        )

    # Layered modern sculpted hair (base crown cap + swept-back voluminous locks + side tapers)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=22, ring_count=14, radius=1.0, location=(0.0, -0.006, 0.142))
    hair = bpy.context.active_object
    hair.name = "HairMesh"
    hair.scale = (0.094, 0.106, 0.098)
    bpy.ops.object.transform_apply(scale=True)
    bm_h = bmesh.new()
    bm_h.from_mesh(hair.data)
    to_del = [v for v in bm_h.verts if v.co.y > 0.036 and v.co.z < 0.162]
    if to_del:
        bmesh.ops.delete(bm_h, geom=to_del, context="VERTS")
    bm_h.to_mesh(hair.data)
    bm_h.free()
    hair.data.materials.append(hair_mat)
    hair.parent = head_pivot
    smooth_subsurf(hair, levels=1)

    # Swept-back textured top hair locks / quiff (all sharing HairMat)
    hair_locks = [
        ("HairLock_C",  [( 0.000, 0.082, 0.194, 0.028, 0.020), ( 0.004, 0.025, 0.236, 0.034, 0.024), ( 0.000, -0.055, 0.220, 0.032, 0.022), (0.0, -0.104, 0.155, 0.028, 0.018)]),
        ("HairLock_L1", [(-0.034, 0.072, 0.188, 0.024, 0.018), (-0.042, 0.018, 0.226, 0.028, 0.020), (-0.046, -0.055, 0.206, 0.026, 0.020), (-0.042, -0.098, 0.135, 0.022, 0.016)]),
        ("HairLock_R1", [( 0.034, 0.072, 0.188, 0.024, 0.018), ( 0.042, 0.018, 0.226, 0.028, 0.020), ( 0.046, -0.055, 0.206, 0.026, 0.020), ( 0.042, -0.098, 0.135, 0.022, 0.016)]),
        ("HairLock_L2", [(-0.068, 0.034, 0.168, 0.018, 0.016), (-0.082, -0.012, 0.168, 0.020, 0.018), (-0.080, -0.064, 0.128, 0.018, 0.016)]),
        ("HairLock_R2", [( 0.068, 0.034, 0.168, 0.018, 0.016), ( 0.082, -0.012, 0.168, 0.020, 0.018), ( 0.080, -0.064, 0.128, 0.018, 0.016)]),
    ]
    for lname, pts in hair_locks:
        make_curved_tube(
            lname,
            [((p[0], p[1], p[2]), p[3], p[4]) for p in pts],
            hair_mat,
            head_pivot,
            segments=8,
            subsurf_levels=1,
        )

    # Authentic Blender-sculpted Ray-Ban RB3025 Pilot Aviator seated directly on nose bridge & ears!
    build_rayban_aviator_group(
        name="SunglassesMesh",
        parent=head_pivot,
        location=(0.0, 0.106, 0.124),
        scale=1.18,
    )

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
    # Vivid night-crisp LED headlamp, DRL, taillight & license plate materials
    head_mat = make_mat("TrafficHeadlamp", (1.0, 0.96, 0.86), roughness=0.14, metallic=0.05, emission=(1.0, 0.95, 0.84), emission_strength=1.55)
    drl_mat = make_mat("TrafficDRL", (0.94, 0.98, 1.0), roughness=0.10, metallic=0.05, emission=(0.94, 0.98, 1.0), emission_strength=2.2)
    tail_mat = make_mat("TrafficTaillamp", (0.96, 0.10, 0.14), roughness=0.14, metallic=0.06, emission=(0.98, 0.08, 0.12), emission_strength=1.85)
    plate_mat = make_mat("TrafficPlate", (0.86, 0.90, 0.96), roughness=0.35, metallic=0.05, emission=(0.76, 0.82, 0.92), emission_strength=0.45)
    caliper_mat = make_mat("TrafficCaliper", (0.68, 0.12, 0.14), roughness=0.32, metallic=0.45)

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

    # 3. Sculpted Front Chin Splitter, Multi-Slat Grille, Swept LED Headlamps, Rear Diffuser, Exhausts & LED Tailbar
    front_y = cfg["front_y"]
    rear_y = cfg["rear_y"]
    hw_nom = cfg["half_width"]
    hl_z = cfg["headlamp_z"]
    tl_z = cfg["taillamp_z"]

    # Front lower bumper intake & chin splitter
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, front_y - 0.04, 0.25))
    splitter = bpy.context.active_object
    splitter.name = "FrontSplitter"
    splitter.scale = (hw_nom * 1.72, 0.20, 0.06)
    bpy.ops.object.transform_apply(scale=True)
    splitter.data.materials.append(trim_mat)
    splitter.parent = root
    smooth_bevel(splitter, width=0.016, segments=2)

    # Recessed dark front grille + chrome surround + 3 horizontal sport slats + emblem
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, front_y, hl_z - 0.07))
    gr = bpy.context.active_object
    gr.name = "FrontGrille"
    gr.scale = (hw_nom * 1.08, 0.055, 0.21)
    bpy.ops.object.transform_apply(scale=True)
    gr.data.materials.append(trim_mat)
    gr.parent = root
    smooth_bevel(gr, width=0.016, segments=2)

    for gz_off in [-0.055, 0.0, 0.055]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, front_y + 0.025, hl_z - 0.07 + gz_off))
        slat = bpy.context.active_object
        slat.name = f"GrilleSlat_{gz_off}"
        slat.scale = (hw_nom * 0.96, 0.015, 0.014)
        bpy.ops.object.transform_apply(scale=True)
        slat.data.materials.append(chrome_mat)
        slat.parent = root

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=14, radius=0.042, depth=0.022,
        location=(0.0, front_y + 0.028, hl_z - 0.065), rotation=(math.pi / 2, 0, 0),
    )
    badge = bpy.context.active_object
    badge.name = "FrontEmblem"
    badge.data.materials.append(chrome_mat)
    badge.parent = root

    # Roof shark-fin antenna
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, r_y0 + 0.22, r_z + 0.055))
    fin = bpy.context.active_object
    fin.name = "SharkFinAntenna"
    fin.scale = (0.032, 0.16, 0.065)
    fin.rotation_euler = (-0.24, 0, 0)
    bpy.ops.object.transform_apply(scale=True)
    fin.data.materials.append(body_mat)
    fin.parent = root
    smooth_bevel(fin, width=0.01, segments=2)

    for side in [-1, 1]:
        # Dark recessed headlamp housing + swept LED main beam + upper white DRL signature brow
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom * 0.67), front_y - 0.01, hl_z))
        hl_house = bpy.context.active_object
        hl_house.name = f"HeadlampHousing_{side}"
        hl_house.scale = (0.40, 0.08, 0.13)
        hl_house.rotation_euler = (0.0, 0.0, side * -0.18)
        bpy.ops.object.transform_apply(scale=True)
        hl_house.data.materials.append(trim_mat)
        hl_house.parent = root
        smooth_bevel(hl_house, width=0.018, segments=2)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom * 0.67), front_y + 0.022, hl_z - 0.012))
        hl = bpy.context.active_object
        hl.name = f"Headlamp_{side}"
        hl.scale = (0.31, 0.04, 0.065)
        hl.rotation_euler = (0.0, 0.0, side * -0.18)
        bpy.ops.object.transform_apply(scale=True)
        hl.data.materials.append(head_mat)
        hl.parent = root
        smooth_bevel(hl, width=0.010, segments=2)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom * 0.66), front_y + 0.026, hl_z + 0.036))
        drl = bpy.context.active_object
        drl.name = f"HeadlampDRL_{side}"
        drl.scale = (0.35, 0.032, 0.022)
        drl.rotation_euler = (0.0, 0.0, side * -0.18)
        bpy.ops.object.transform_apply(scale=True)
        drl.data.materials.append(drl_mat)
        drl.parent = root

        # Sculpted aerodynamic side mirrors on dark stalks
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom + 0.03), cfg["mirror_y"], cfg["mirror_z"] - 0.02))
        stalk = bpy.context.active_object
        stalk.name = f"MirrorStalk_{side}"
        stalk.scale = (0.08, 0.05, 0.035)
        stalk.rotation_euler = (0.0, side * 0.35, 0.0)
        bpy.ops.object.transform_apply(scale=True)
        stalk.data.materials.append(trim_mat)
        stalk.parent = root

        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom + 0.095), cfg["mirror_y"] - 0.02, cfg["mirror_z"] + 0.008))
        mir = bpy.context.active_object
        mir.name = f"SideMirror_{side}"
        mir.scale = (0.145, 0.115, 0.072)
        mir.rotation_euler = (0.0, 0.0, side * -0.14)
        bpy.ops.object.transform_apply(scale=True)
        mir.data.materials.append(body_mat)
        mir.parent = root
        smooth_bevel(mir, width=0.022, segments=2)

        # Lower rocker side-skirt accent
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom - 0.02), 0.0, 0.22))
        skirt = bpy.context.active_object
        skirt.name = f"SideSkirt_{side}"
        skirt.scale = (0.06, 2.05, 0.065)
        bpy.ops.object.transform_apply(scale=True)
        skirt.data.materials.append(trim_mat)
        skirt.parent = root
        smooth_bevel(skirt, width=0.012, segments=2)

    # Rear lower diffuser + twin chrome exhaust tips + illuminated license plate
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, rear_y + 0.04, 0.27))
    diffuser = bpy.context.active_object
    diffuser.name = "RearDiffuser"
    diffuser.scale = (hw_nom * 1.62, 0.16, 0.12)
    bpy.ops.object.transform_apply(scale=True)
    diffuser.data.materials.append(trim_mat)
    diffuser.parent = root
    smooth_bevel(diffuser, width=0.018, segments=2)

    for side in [-1, 1]:
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=14, radius=0.042, depth=0.12,
            location=(side * (hw_nom * 0.56), rear_y - 0.02, 0.26), rotation=(math.pi / 2, 0, 0),
        )
        ex = bpy.context.active_object
        ex.name = f"ExhaustTip_{side}"
        ex.data.materials.append(chrome_mat)
        ex.parent = root

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, rear_y - 0.012, tl_z - 0.22))
    plate = bpy.context.active_object
    plate.name = "RearLicensePlate"
    plate.scale = (0.44, 0.025, 0.115)
    bpy.ops.object.transform_apply(scale=True)
    plate.data.materials.append(plate_mat)
    plate.parent = root

    # Smoked taillight bezel + vivid crimson LED lightbar or twin blades
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, rear_y + 0.005, tl_z))
    tl_bezel = bpy.context.active_object
    tl_bezel.name = "TailLightBezel"
    tl_bezel.scale = (hw_nom * 1.74, 0.06, 0.125)
    bpy.ops.object.transform_apply(scale=True)
    tl_bezel.data.materials.append(trim_mat)
    tl_bezel.parent = root
    smooth_bevel(tl_bezel, width=0.014, segments=2)

    if cfg.get("full_tailbar"):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, rear_y - 0.024, tl_z))
        tb = bpy.context.active_object
        tb.name = "TailLightBar"
        tb.scale = (hw_nom * 1.66, 0.036, 0.062)
        bpy.ops.object.transform_apply(scale=True)
        tb.data.materials.append(tail_mat)
        tb.parent = root
        smooth_bevel(tb, width=0.008, segments=2)
    else:
        for side in [-1, 1]:
            bpy.ops.mesh.primitive_cube_add(size=1, location=(side * (hw_nom * 0.65), rear_y - 0.024, tl_z))
            tl = bpy.context.active_object
            tl.name = f"Taillamp_{side}"
            tl.scale = (0.46, 0.038, 0.078)
            bpy.ops.object.transform_apply(scale=True)
            tl.data.materials.append(tail_mat)
            tl.parent = root
            smooth_bevel(tl, width=0.010, segments=2)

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

            # Sport brake caliper peeking cleanly behind the 5-spoke alloy rim
            bpy.ops.mesh.primitive_cube_add(
                size=1,
                location=(side * 0.042, wr * 0.34, wr * 0.10),
            )
            cal = bpy.context.active_object
            cal.name = f"BrakeCaliper_{side}_{wy}"
            cal.scale = (0.042, wr * 0.22, wr * 0.30)
            bpy.ops.object.transform_apply(scale=True)
            cal.data.materials.append(caliper_mat)
            cal.parent = wg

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

    # Crisp off-white cotton shirt cuff + tailored blazer cuff collar (NO cut-off sleeve stub!
    # DriverHandsController's 2-bone IK forearm connects seamlessly into LeftWristSocket!)
    make_curved_tube(
        "LeftShirtCuff",
        [
            ((-0.058, -0.111, -0.066), 0.028, 0.022),
            ((-0.068, -0.130, -0.078), 0.030, 0.024),
            ((-0.076, -0.146, -0.088), 0.031, 0.025),
        ],
        cuff_mat,
        root,
        segments=16,
        subsurf_levels=1,
    )

    make_curved_tube(
        "LeftJacketCuffCollar",
        [
            ((-0.068, -0.130, -0.078), 0.035, 0.031),
            ((-0.080, -0.155, -0.093), 0.037, 0.034),
        ],
        sleeve_mat,
        root,
        segments=16,
        subsurf_levels=1,
    )

    # Exact IK attachment socket for Three.js 2-bone arm rig
    l_socket = bpy.data.objects.new("LeftWristSocket", None)
    bpy.context.collection.objects.link(l_socket)
    l_socket.parent = root
    l_socket.location = (-0.074, -0.143, -0.086)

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

    # Crisp off-white cotton shirt cuff + tailored blazer cuff collar (NO cut-off sleeve stub!
    # DriverHandsController's 2-bone IK forearm connects seamlessly into RightWristSocket!)
    make_curved_tube(
        "RightShirtCuff",
        [
            ((0.012, -0.094, -0.010), 0.029, 0.023),
            ((0.017, -0.115, -0.013), 0.031, 0.025),
            ((0.021, -0.132, -0.015), 0.032, 0.026),
        ],
        cuff_mat,
        r_root,
        segments=14,
        subsurf_levels=1,
    )

    make_curved_tube(
        "RightJacketCuffCollar",
        [
            ((0.017, -0.116, -0.013), 0.036, 0.032),
            ((0.024, -0.144, -0.017), 0.038, 0.035),
        ],
        sleeve_mat,
        r_root,
        segments=16,
        subsurf_levels=1,
    )

    r_socket = bpy.data.objects.new("RightWristSocket", None)
    bpy.context.collection.objects.link(r_socket)
    r_socket.parent = r_root
    r_socket.location = (0.020, -0.130, -0.015)

    out_right = os.path.join(OUT_DIR, "driver_hand_right.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_right,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_right}")


def build_steering_wheel_gt_glb():
    """
    Museum-Grade Classic GT 3-Spoke Wood & Saddle-Leather Steering Wheel (Nardi / 1968 Restomod).
    Matches CockpitBuilder steeringWheel local space (Three.js XY plane, +Z toward driver):
      - Rim radius = 0.165 m, tube radius = 0.0185 m (exact grip match for DriverHandsController!)
      - Blender XZ plane -> Three.js XY plane; Blender -Y -> Three.js +Z (toward driver).
    """
    reset_scene()

    wood_mat = make_mat("WheelWalnutMat", (0.34, 0.16, 0.07), roughness=0.22, metallic=0.06)
    leather_mat = make_mat("WheelLeatherMat", (0.42, 0.22, 0.11), roughness=0.58, metallic=0.04)
    chrome_mat = make_mat("WheelChromeMat", (0.90, 0.93, 0.97), roughness=0.14, metallic=0.95)
    dark_mat = make_mat("WheelDarkMat", (0.05, 0.06, 0.08), roughness=0.32, metallic=0.35)
    gold_mat = make_mat("WheelCrestGold", (0.86, 0.70, 0.32), roughness=0.20, metallic=0.94)

    root = bpy.data.objects.new("SteeringWheelGTRoot", None)
    bpy.context.collection.objects.link(root)

    # 1. Sculpted 0.165m Outer Rim (smooth walnut wood with slight ergonomic contour)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.165, minor_radius=0.0185,
        major_segments=56, minor_segments=18,
        location=(0, 0, 0), rotation=(math.pi / 2, 0, 0),
    )
    rim = bpy.context.active_object
    rim.name = "WheelRimWood"
    rim.data.materials.append(wood_mat)
    rim.parent = root
    for p in rim.data.polygons:
        p.use_smooth = True

    # Slim inner brushed-chrome accent inlay ring hugging inside of rim
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.148, minor_radius=0.0032,
        major_segments=48, minor_segments=10,
        location=(0, -0.004, 0), rotation=(math.pi / 2, 0, 0),
    )
    inlay = bpy.context.active_object
    inlay.name = "WheelInnerChromeRing"
    inlay.data.materials.append(chrome_mat)
    inlay.parent = root
    for p in inlay.data.polygons:
        p.use_smooth = True

    # 12 Classic brass/chrome wood-rim rivets spaced around the rim face
    for i in range(12):
        ang = (i / 12) * math.tau
        rx = math.cos(ang) * 0.165
        rz = math.sin(ang) * 0.165
        bpy.ops.mesh.primitive_uv_sphere_add(segments=8, ring_count=6, radius=0.0032, location=(rx, -0.0175, rz))
        riv = bpy.context.active_object
        riv.name = f"RimRivet_{i}"
        riv.scale = (1.0, 0.45, 1.0)
        bpy.ops.object.transform_apply(scale=True)
        riv.data.materials.append(chrome_mat)
        riv.parent = root

    # Saddle-leather ergonomic grip wraps at 9:30 and 2:30
    for side in [-1, 1]:
        pts = []
        for k in range(7):
            a = (-0.36 + (k / 6) * 0.72) if side > 0 else (math.pi - 0.36 + (k / 6) * 0.72)
            pts.append(((math.cos(a) * 0.165, 0.0, math.sin(a) * 0.165), 0.0205, 0.0205))
        make_curved_tube(
            f"WheelLeatherGrip_{side}",
            pts,
            leather_mat,
            root,
            segments=14,
            subsurf_levels=1,
            cap_ends=True,
        )

    # 2. Recessed Dish Hub + Stitched Leather Horn Pad + Chrome Bezel + GT Crest
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=32, radius=0.052, depth=0.036,
        location=(0, 0.008, 0), rotation=(math.pi / 2, 0, 0),
    )
    hub_base = bpy.context.active_object
    hub_base.name = "WheelHubBase"
    hub_base.data.materials.append(dark_mat)
    hub_base.parent = root
    smooth_bevel(hub_base, width=0.006, segments=2)

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=32, radius=0.044, depth=0.022,
        location=(0, -0.014, 0), rotation=(math.pi / 2, 0, 0),
    )
    horn_pad = bpy.context.active_object
    horn_pad.name = "WheelHornPad"
    horn_pad.data.materials.append(leather_mat)
    horn_pad.parent = root
    smooth_bevel(horn_pad, width=0.007, segments=3)

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.045, minor_radius=0.0042,
        major_segments=32, minor_segments=10,
        location=(0, -0.021, 0), rotation=(math.pi / 2, 0, 0),
    )
    hub_ring = bpy.context.active_object
    hub_ring.name = "WheelHubChromeRing"
    hub_ring.data.materials.append(chrome_mat)
    hub_ring.parent = root
    for p in hub_ring.data.polygons:
        p.use_smooth = True

    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=0.018, depth=0.005,
        location=(0, -0.025, 0), rotation=(math.pi / 2, 0, 0),
    )
    crest_bg = bpy.context.active_object
    crest_bg.name = "WheelCrestBg"
    crest_bg.data.materials.append(dark_mat)
    crest_bg.parent = root

    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.017, minor_radius=0.0022,
        major_segments=24, minor_segments=8,
        location=(0, -0.027, 0), rotation=(math.pi / 2, 0, 0),
    )
    crest_ring = bpy.context.active_object
    crest_ring.name = "WheelCrestGoldRing"
    crest_ring.data.materials.append(gold_mat)
    crest_ring.parent = root

    # 3. Three Brushed-Chrome Tapered Spokes (9, 3, and 6 o'clock) with Authentic Recessed Lightening Ports
    spoke_angles = [math.pi - 0.08, 0.08, -math.pi / 2]
    for idx, ang in enumerate(spoke_angles):
        ca = math.cos(ang)
        sa = math.sin(ang)
        # Dual outer rails forming a slotted classic motorsport spoke
        for rail_sign in [-1, 1]:
            nx = -sa * rail_sign
            nz = ca * rail_sign
            pts = [
                ((ca * 0.044 + nx * 0.015, -0.006, sa * 0.044 + nz * 0.015), 0.0045, 0.0038),
                ((ca * 0.095 + nx * 0.011,  0.004, sa * 0.095 + nz * 0.011), 0.0040, 0.0034),
                ((ca * 0.152 + nx * 0.007,  0.001, sa * 0.152 + nz * 0.007), 0.0042, 0.0036),
            ]
            make_curved_tube(
                f"WheelSpokeRail_{idx}_{rail_sign}",
                pts,
                chrome_mat,
                root,
                segments=8,
                subsurf_levels=1,
            )
        # Cross tie-bars creating classic dual lightening slots
        for rad in [0.072, 0.118]:
            bpy.ops.mesh.primitive_cube_add(size=1, location=(ca * rad, 0.002, sa * rad))
            bar = bpy.context.active_object
            bar.name = f"WheelSpokeTie_{idx}_{rad}"
            bar.scale = (0.010, 0.006, 0.024)
            bar.rotation_euler = (0, -ang, 0)
            bpy.ops.object.transform_apply(scale=True)
            bar.data.materials.append(chrome_mat)
            bar.parent = root
            smooth_bevel(bar, width=0.0015, segments=2)

    out_path = os.path.join(OUT_DIR, "steering_wheel_gt.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


def build_cockpit_shell_glb():
    """
    Symmetrical Neo-Classic 1968 GT Cabrio Cockpit Shell + Sculpted Hood & Fenders + Doors + Rear Bench + Tonneau.
    Designed to wrap around CockpitBuilder's interactive controls (CarPlay, analog gauges, vents, climate, shifter,
    moving windows, wipers, rearview mirror, front bucket seats) so BOTH LHD and RHD work seamlessly!
    Coordinate mapping: Three.js (tx, ty, tz) -> Blender (tx, -tz, ty).
    Named materials calibrated/textured at runtime by CockpitBuilder:
      - 'BodyPaint'      (tinted with carColorHex + physical clearcoat)
      - 'DashLeatherMat' (saddle cognac leather + pebbled bump/roughness)
      - 'DarkLeatherMat' (deep espresso leather)
      - 'WalnutTrimMat'  (lacquered burl walnut)
      - 'ChromeTrimMat'  (mirror chrome)
      - 'PianoTrimMat'   (gloss piano black)
      - 'CarpetFloorMat' (dark wool carpet)
    """
    reset_scene()

    body_mat = make_mat("BodyPaint", (0.09, 0.11, 0.17), roughness=0.18, metallic=0.82)
    dash_leather = make_mat("DashLeatherMat", (0.46, 0.25, 0.13), roughness=0.58, metallic=0.04)
    dark_leather = make_mat("DarkLeatherMat", (0.20, 0.11, 0.06), roughness=0.66, metallic=0.04)
    walnut_mat = make_mat("WalnutTrimMat", (0.36, 0.18, 0.08), roughness=0.26, metallic=0.10)
    chrome_mat = make_mat("ChromeTrimMat", (0.90, 0.93, 0.97), roughness=0.12, metallic=0.96)
    piano_mat = make_mat("PianoTrimMat", (0.04, 0.05, 0.07), roughness=0.16, metallic=0.32)
    carpet_mat = make_mat("CarpetFloorMat", (0.07, 0.06, 0.06), roughness=0.94, metallic=0.0)
    mirror_glass = make_mat("SideMirrorGlassMat", (0.16, 0.22, 0.30), roughness=0.06, metallic=0.94)

    root = bpy.data.objects.new("CockpitShellRoot", None)
    bpy.context.collection.objects.link(root)

    # 1. SCULPTED CLASSIC GT HOOD & MUSCULAR FLARED FRONT FENDERS (visible through windshield!)
    # Three.Z = -0.94..-2.74 -> Blender Y = +0.94..+2.74
    bm_hood = bmesh.new()
    hood_sections = [
        # (y_bl, hw, fender_z, valley_z, dome_z, under_z)
        (0.92, 1.06, 0.915, 0.895, 0.912, 0.78),
        (1.30, 1.07, 0.932, 0.898, 0.928, 0.77),
        (1.75, 1.06, 0.925, 0.880, 0.914, 0.75),
        (2.18, 1.02, 0.888, 0.840, 0.868, 0.72),
        (2.54, 0.94, 0.822, 0.780, 0.802, 0.68),
        (2.74, 0.84, 0.745, 0.715, 0.730, 0.64),
    ]
    h_rings = []
    for (y, hw, fz, vz, dz, uz) in hood_sections:
        pts = [
            (-hw, y, uz + 0.05),
            (-hw * 0.98, y, fz - 0.025),
            (-hw * 0.84, y, fz),          # left muscular fender ridge
            (-hw * 0.62, y, vz),          # hood-fender valley crease
            (-hw * 0.30, y, dz - 0.008),
            ( 0.00,      y, dz),          # smooth center power bulge
            ( hw * 0.30, y, dz - 0.008),
            ( hw * 0.62, y, vz),          # right hood-fender valley crease
            ( hw * 0.84, y, fz),          # right muscular fender ridge
            ( hw * 0.98, y, fz - 0.025),
            ( hw,        y, uz + 0.05),
            ( 0.00,      y, uz),
        ]
        h_rings.append([bm_hood.verts.new(p) for p in pts])
    hn = len(h_rings[0])
    for i in range(len(h_rings) - 1):
        for s in range(hn):
            sn = (s + 1) % hn
            bm_hood.faces.new((h_rings[i][s], h_rings[i][sn], h_rings[i + 1][sn], h_rings[i + 1][s]))
    bm_hood.faces.new(list(reversed(h_rings[0])))
    bm_hood.faces.new(h_rings[-1])
    bmesh.ops.recalc_face_normals(bm_hood, faces=bm_hood.faces)
    hood_obj = create_mesh_obj("SculptedGTHood", bm_hood, body_mat, root)
    smooth_subsurf(hood_obj, levels=2)

    # Slim chrome center hood spear running smoothly down the power-bulge ridge
    make_curved_tube(
        "HoodChromeSpear",
        [
            ((0.0, 1.06, 0.922), 0.009, 0.005),
            ((0.0, 1.50, 0.931), 0.011, 0.006),
            ((0.0, 2.02, 0.896), 0.010, 0.005),
            ((0.0, 2.50, 0.814), 0.007, 0.004),
        ],
        chrome_mat,
        root,
        segments=10,
        subsurf_levels=1,
    )

    # Dark recessed windshield cowl vent tray & slatted intake
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.96, 0.905))
    cowl = bpy.context.active_object
    cowl.name = "WindshieldCowl"
    cowl.scale = (2.06, 0.17, 0.048)
    bpy.ops.object.transform_apply(scale=True)
    cowl.data.materials.append(piano_mat)
    cowl.parent = root
    smooth_bevel(cowl, width=0.012, segments=2)

    # Aerodynamic chrome-stalk bullet exterior mirrors (exact Three.js location X=±1.21, Z=-0.61 -> Y=+0.61, Z=1.00)
    for side in [-1, 1]:
        make_curved_tube(
            f"ExtMirrorStalk_{side}",
            [
                ((side * 1.04, 0.62, 0.935), 0.015, 0.012),
                ((side * 1.12, 0.62, 0.975), 0.013, 0.011),
                ((side * 1.19, 0.61, 0.998), 0.015, 0.013),
            ],
            chrome_mat,
            root,
            segments=10,
            subsurf_levels=1,
        )
        bpy.ops.mesh.primitive_uv_sphere_add(segments=18, ring_count=12, radius=1.0, location=(side * 1.21, 0.62, 1.00))
        mcap = bpy.context.active_object
        mcap.name = f"ExtMirrorHousing_{side}"
        mcap.scale = (0.108, 0.072, 0.056)
        mcap.rotation_euler = (0, 0, side * 0.16)
        bpy.ops.object.transform_apply(scale=True)
        mcap.data.materials.append(body_mat)
        mcap.parent = root
        smooth_subsurf(mcap, levels=1)

        bpy.ops.mesh.primitive_cylinder_add(
            vertices=18, radius=0.062, depth=0.008,
            location=(side * 1.21, 0.556, 1.00), rotation=(math.pi / 2, 0, side * 0.16),
        )
        mglass = bpy.context.active_object
        mglass.name = f"ExtMirrorGlass_{side}"
        mglass.scale = (1.35, 1.0, 0.72)
        bpy.ops.object.transform_apply(scale=True)
        mglass.data.materials.append(mirror_glass)
        mglass.parent = root

    # 2. SCULPTED WRAP-AROUND SADDLE-LEATHER DASHBOARD + BURL WALNUT FASCIA + CHROME PIPING
    # Spans X = -1.03..+1.03, Blender Y = 0.36..0.93 (Three.Z = -0.36..-0.93), Z = 0.62..0.975
    bm_dash = bmesh.new()
    dash_xs = [-1.04, -0.96, -0.60, 0.0, 0.60, 0.96, 1.04]
    d_rings = []
    for x in dash_xs:
        edge_drop = 0.016 * ((abs(x) / 1.04) ** 3)
        curve_y = 0.022 * ((abs(x) / 1.04) ** 2)  # gentle wrap-around curve hugging the doors!
        pts = [
            (x, 0.92,           0.910 - edge_drop),
            (x, 0.66,           0.980 - edge_drop),  # sculpted upper dash brow
            (x, 0.45 - curve_y, 0.968 - edge_drop),  # soft leather roll edge
            (x, 0.37 - curve_y, 0.930 - edge_drop),
            (x, 0.38 - curve_y, 0.768),
            (x, 0.45 - curve_y, 0.655),
            (x, 0.62,           0.618),
            (x, 0.92,           0.622),
        ]
        d_rings.append([bm_dash.verts.new(p) for p in pts])
    dn = len(d_rings[0])
    for i in range(len(d_rings) - 1):
        for s in range(dn):
            sn = (s + 1) % dn
            bm_dash.faces.new((d_rings[i][s], d_rings[i][sn], d_rings[i + 1][sn], d_rings[i + 1][s]))
    bm_dash.faces.new(list(reversed(d_rings[0])))
    bm_dash.faces.new(d_rings[-1])
    bmesh.ops.recalc_face_normals(bm_dash, faces=bm_dash.faces)
    dash_obj = create_mesh_obj("SculptedDashboard", bm_dash, dash_leather, root)
    smooth_subsurf(dash_obj, levels=2)

    # Dark lower knee-bolster underdash
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.68, 0.635))
    udash = bpy.context.active_object
    udash.name = "UnderDashBolster"
    udash.scale = (2.02, 0.44, 0.17)
    bpy.ops.object.transform_apply(scale=True)
    udash.data.materials.append(dark_leather)
    udash.parent = root
    smooth_bevel(udash, width=0.025, segments=2)

    # Curved Burl Walnut Fascia Panel + Upper/Lower Chrome Piping
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, 0.378, 0.855))
    wood_strip = bpy.context.active_object
    wood_strip.name = "DashWalnutFascia"
    wood_strip.scale = (1.98, 0.036, 0.142)
    wood_strip.rotation_euler = (0.09, 0, 0)
    bpy.ops.object.transform_apply(scale=True)
    wood_strip.data.materials.append(walnut_mat)
    wood_strip.parent = root
    smooth_bevel(wood_strip, width=0.008, segments=3)

    for z_trim, y_trim, tname in [(0.929, 0.368, "DashChromeTop"), (0.782, 0.382, "DashChromeBot")]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, y_trim, z_trim))
        tr = bpy.context.active_object
        tr.name = tname
        tr.scale = (2.00, 0.022, 0.011)
        bpy.ops.object.transform_apply(scale=True)
        tr.data.materials.append(chrome_mat)
        tr.parent = root
        smooth_bevel(tr, width=0.003, segments=2)

    # 3. SCULPTED WATERFALL CENTER TUNNEL + WALNUT DECK + STITCHED LEATHER ARMREST
    # Three.Z = -0.39..+0.54 -> Blender Y = +0.39..-0.54
    bm_tun = bmesh.new()
    tun_ys = [0.40, 0.30, 0.18, -0.15, -0.54]
    t_rings = []
    for idx, y in enumerate(tun_ys):
        top_z = 0.675 if idx == 0 else (0.610 if idx == 1 else 0.592)
        hw = 0.152 if idx > 1 else 0.162
        pts = [
            (-hw * 1.06, y, 0.34),
            (-hw,        y, top_z - 0.03),
            (-hw * 0.82, y, top_z),
            ( hw * 0.82, y, top_z),
            ( hw,        y, top_z - 0.03),
            ( hw * 1.06, y, 0.34),
        ]
        t_rings.append([bm_tun.verts.new(p) for p in pts])
    tn = len(t_rings[0])
    for i in range(len(t_rings) - 1):
        for s in range(tn):
            sn = (s + 1) % tn
            bm_tun.faces.new((t_rings[i][s], t_rings[i][sn], t_rings[i + 1][sn], t_rings[i + 1][s]))
    bm_tun.faces.new(list(reversed(t_rings[0])))
    bm_tun.faces.new(t_rings[-1])
    bmesh.ops.recalc_face_normals(bm_tun, faces=bm_tun.faces)
    tun_obj = create_mesh_obj("CenterWaterfallTunnel", bm_tun, dash_leather, root)
    smooth_subsurf(tun_obj, levels=1)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.09, 0.602))
    wdeck = bpy.context.active_object
    wdeck.name = "CenterWalnutDeck"
    wdeck.scale = (0.265, 0.78, 0.016)
    bpy.ops.object.transform_apply(scale=True)
    wdeck.data.materials.append(walnut_mat)
    wdeck.parent = root
    smooth_bevel(wdeck, width=0.005, segments=2)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.34, 0.665))
    armbox = bpy.context.active_object
    armbox.name = "CenterArmrestBox"
    armbox.scale = (0.265, 0.35, 0.118)
    bpy.ops.object.transform_apply(scale=True)
    armbox.data.materials.append(dash_leather)
    armbox.parent = root
    smooth_bevel(armbox, width=0.022, segments=3)

    # 4. SCULPTED CABRIO DOOR PANELS, LEATHER ARMRESTS, WALNUT SPEARS, CHROME HANDLES & A-PILLARS
    for side, tag in [(-1, "L"), (1, "R")]:
        # Sculpted door inner card (Three.Z = -0.80..+1.52 -> Blender Y = +0.80..-1.52)
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 1.055, -0.36, 0.635))
        dp = bpy.context.active_object
        dp.name = f"DoorCard_{tag}"
        dp.scale = (0.09, 2.34, 0.59)
        bpy.ops.object.transform_apply(scale=True)
        dp.data.materials.append(dash_leather)
        dp.parent = root
        smooth_bevel(dp, width=0.020, segments=2)

        # Dark leather upper door shoulder cap + chrome window sill
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 1.032, -0.36, 0.922))
        sill_pad = bpy.context.active_object
        sill_pad.name = f"DoorTopRoll_{tag}"
        sill_pad.scale = (0.075, 2.28, 0.042)
        bpy.ops.object.transform_apply(scale=True)
        sill_pad.data.materials.append(dark_leather)
        sill_pad.parent = root
        smooth_bevel(sill_pad, width=0.014, segments=3)

        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 1.015, -0.36, 0.942))
        sill_chr = bpy.context.active_object
        sill_chr.name = f"DoorChromeSill_{tag}"
        sill_chr.scale = (0.024, 2.26, 0.014)
        bpy.ops.object.transform_apply(scale=True)
        sill_chr.data.materials.append(chrome_mat)
        sill_chr.parent = root
        smooth_bevel(sill_chr, width=0.004, segments=2)

        # Walnut wood spear inlay along door
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 1.005, -0.36, 0.848))
        dwood = bpy.context.active_object
        dwood.name = f"DoorWalnutSpear_{tag}"
        dwood.scale = (0.022, 2.06, 0.078)
        bpy.ops.object.transform_apply(scale=True)
        dwood.data.materials.append(walnut_mat)
        dwood.parent = root
        smooth_bevel(dwood, width=0.006, segments=2)

        # Sculpted ergonomic door armrest pad + rear passenger grab bar
        make_curved_tube(
            f"DoorArmrest_{tag}",
            [
                ((side * 0.992,  0.34, 0.742), 0.036, 0.030),
                ((side * 0.988,  0.02, 0.742), 0.042, 0.034),
                ((side * 0.994, -0.34, 0.742), 0.036, 0.030),
            ],
            dark_leather,
            root,
            segments=12,
            subsurf_levels=1,
        )

        # Classic chrome door pull handle + escutcheon bezel
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.992, 0.18, 0.85))
        dh = bpy.context.active_object
        dh.name = f"DoorChromeHandle_{tag}"
        dh.scale = (0.024, 0.115, 0.024)
        bpy.ops.object.transform_apply(scale=True)
        dh.data.materials.append(chrome_mat)
        dh.parent = root
        smooth_bevel(dh, width=0.006, segments=2)

        # Round brushed-chrome hi-fi door speaker grille in lower front door
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=22, radius=0.088, depth=0.016,
            location=(side * 1.008, 0.36, 0.51), rotation=(0, math.pi / 2, 0),
        )
        spk = bpy.context.active_object
        spk.name = f"DoorSpeaker_{tag}"
        spk.data.materials.append(piano_mat)
        spk.parent = root

        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.089, minor_radius=0.006,
            major_segments=24, minor_segments=8,
            location=(side * 1.000, 0.36, 0.51), rotation=(0, math.pi / 2, 0),
        )
        spk_r = bpy.context.active_object
        spk_r.name = f"DoorSpeakerRing_{tag}"
        spk_r.data.materials.append(chrome_mat)
        spk_r.parent = root

        # Rear passenger chrome grab handle (Three.Z = +0.92 -> Blender Y = -0.92)
        make_curved_tube(
            f"RearGrabHandle_{tag}",
            [
                ((side * 1.00, -0.84, 0.84), 0.012, 0.012),
                ((side * 0.97, -0.87, 0.84), 0.013, 0.013),
                ((side * 0.97, -0.97, 0.84), 0.013, 0.013),
                ((side * 1.00, -1.00, 0.84), 0.012, 0.012),
            ],
            chrome_mat,
            root,
            segments=10,
            subsurf_levels=1,
        )

        # Swept-back sculpted A-pillars (dark leather inner + gleaming outer chrome trim)
        make_curved_tube(
            f"WindshieldAPillar_{tag}",
            [
                ((side * 1.040, 0.84, 0.92), 0.034, 0.036),
                ((side * 0.995, 0.66, 1.24), 0.030, 0.032),
                ((side * 0.945, 0.45, 1.50), 0.028, 0.030),
            ],
            dark_leather,
            root,
            segments=12,
            subsurf_levels=1,
        )
        make_curved_tube(
            f"WindshieldChromePillar_{tag}",
            [
                ((side * 1.064, 0.86, 0.92),  0.012, 0.012),
                ((side * 1.018, 0.68, 1.24),  0.011, 0.011),
                ((side * 0.968, 0.47, 1.508), 0.011, 0.011),
            ],
            chrome_mat,
            root,
            segments=10,
            subsurf_levels=1,
        )

        # Sleek folded leather sun visors tucked neatly beneath header
        bpy.ops.mesh.primitive_cube_add(size=1, location=(side * 0.48, 0.485, 1.485))
        vis = bpy.context.active_object
        vis.name = f"SunVisor_{tag}"
        vis.scale = (0.36, 0.09, 0.020)
        vis.rotation_euler = (0.28, 0, 0)
        bpy.ops.object.transform_apply(scale=True)
        vis.data.materials.append(dark_leather)
        vis.parent = root
        smooth_bevel(vis, width=0.008, segments=2)

    # Graceful curved Cabrio Windshield Top Header (leather + chrome crest)
    make_curved_tube(
        "WindshieldHeaderLeather",
        [
            ((-0.955, 0.45, 1.500), 0.030, 0.032),
            ((-0.480, 0.47, 1.522), 0.030, 0.032),
            (( 0.000, 0.48, 1.530), 0.030, 0.032),
            (( 0.480, 0.47, 1.522), 0.030, 0.032),
            (( 0.955, 0.45, 1.500), 0.030, 0.032),
        ],
        dark_leather,
        root,
        segments=12,
        subsurf_levels=1,
    )
    make_curved_tube(
        "WindshieldHeaderChrome",
        [
            ((-0.970, 0.47, 1.512), 0.011, 0.011),
            (( 0.000, 0.50, 1.542), 0.011, 0.011),
            (( 0.970, 0.47, 1.512), 0.011, 0.011),
        ],
        chrome_mat,
        root,
        segments=10,
        subsurf_levels=1,
    )

    # 5. SCULPTED REAR 3-SEAT BENCH + SPEEDSTER TONNEAU BOOT + BRUSHED CHROME ROLL HOOPS + CARPET FLOOR
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -0.44, 0.34))
    floor = bpy.context.active_object
    floor.name = "CabinCarpetFloor"
    floor.scale = (2.06, 2.48, 0.06)
    bpy.ops.object.transform_apply(scale=True)
    floor.data.materials.append(carpet_mat)
    floor.parent = root

    # Contoured Rear Leather Cushion (Three.Z = +1.04 -> Blender Y = -1.04)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -1.04, 0.58))
    rcush = bpy.context.active_object
    rcush.name = "RearBenchCushion"
    rcush.scale = (1.88, 0.54, 0.145)
    bpy.ops.object.transform_apply(scale=True)
    rcush.data.materials.append(dash_leather)
    rcush.parent = root
    smooth_bevel(rcush, width=0.038, segments=4)

    # Contoured Reclined Rear Backrest + Vertical Bolster Dividers (Three.Z = +1.28 -> Blender Y = -1.28)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -1.28, 0.90))
    rback = bpy.context.active_object
    rback.name = "RearBenchBackrest"
    rback.scale = (1.88, 0.125, 0.52)
    rback.rotation_euler = (-0.14, 0, 0)
    bpy.ops.object.transform_apply(scale=True)
    rback.data.materials.append(dash_leather)
    rback.parent = root
    smooth_bevel(rback, width=0.032, segments=4)

    for div_x in [-0.31, 0.31]:
        bpy.ops.mesh.primitive_cube_add(size=1, location=(div_x, -1.22, 0.88))
        div = bpy.context.active_object
        div.name = f"RearBenchDivider_{div_x}"
        div.scale = (0.065, 0.08, 0.44)
        div.rotation_euler = (-0.14, 0, 0)
        bpy.ops.object.transform_apply(scale=True)
        div.data.materials.append(dark_leather)
        div.parent = root
        smooth_bevel(div, width=0.022, segments=3)

    # 3 Rear Sculpted Headrests + Twin Chrome Posts
    for hx in [-0.56, 0.0, 0.56]:
        for px in [-0.05, 0.05]:
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=12, radius=0.0065, depth=0.075, location=(hx + px, -1.32, 1.175)
            )
            post = bpy.context.active_object
            post.name = f"RearHRPost_{hx}_{px}"
            post.data.materials.append(chrome_mat)
            post.parent = root
        bpy.ops.mesh.primitive_cube_add(size=1, location=(hx, -1.33, 1.23))
        rhr = bpy.context.active_object
        rhr.name = f"RearHeadrest_{hx}"
        rhr.scale = (0.20, 0.095, 0.115)
        bpy.ops.object.transform_apply(scale=True)
        rhr.data.materials.append(dark_leather)
        rhr.parent = root
        smooth_bevel(rhr, width=0.030, segments=4)

    # Sculpted Cabrio Folded-Top Tonneau Boot + Chrome Trim + Twin Roadster Roll Hoops
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -1.56, 0.94))
    ton = bpy.context.active_object
    ton.name = "CabrioTonneauBoot"
    ton.scale = (2.06, 0.58, 0.185)
    bpy.ops.object.transform_apply(scale=True)
    ton.data.materials.append(dash_leather)
    ton.parent = root
    smooth_bevel(ton, width=0.045, segments=4)

    bpy.ops.mesh.primitive_cube_add(size=1, location=(0.0, -1.27, 1.03))
    tchr = bpy.context.active_object
    tchr.name = "CabrioTonneauChrome"
    tchr.scale = (2.06, 0.032, 0.022)
    bpy.ops.object.transform_apply(scale=True)
    tchr.data.materials.append(chrome_mat)
    tchr.parent = root
    smooth_bevel(tchr, width=0.006, segments=2)

    for rx in [-0.56, 0.56]:
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.178, minor_radius=0.022,
            major_segments=28, minor_segments=10,
            location=(rx, -1.42, 1.09), rotation=(math.pi / 2, 0, 0),
        )
        hoop = bpy.context.active_object
        hoop.name = f"CabrioRollHoop_{rx}"
        hoop.data.materials.append(chrome_mat)
        hoop.parent = root
        for p in hoop.data.polygons:
            p.use_smooth = True

    out_path = os.path.join(OUT_DIR, "cockpit_shell.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


def build_env_props_glb():
    """
    Lightweight, Stylized Low-Poly Night Environment Prop Kit for InstancedMesh rendering (0 extra draw calls!):
      - LampPostSculpted   : Fluted base + tapered pole + curved swan-neck arm + sleek cobra-head luminaire (arm -> +X)
      - LampLensSculpted   : Warm-amber curved LED lens sitting flush beneath cobra-head at (+2.02, 0, 7.50)
      - PalmCrownSculpted  : 12 gracefully arched 3D Mediterranean palm fronds (origin at trunk top)
      - PineTierSculpted   : 4-tier organic alpine conifer branch whorls (origin at crown bottom)
      - BoulevardCanopy    : Sculpted multi-lobe organic boulevard tree canopy
    """
    reset_scene()

    metal_mat = make_mat("PropMetalMat", (0.14, 0.17, 0.22), roughness=0.36, metallic=0.68)
    bulb_mat = make_mat("PropBulbMat", (1.0, 0.91, 0.76), roughness=0.12, emission=(1.0, 0.88, 0.68), emission_strength=2.0)
    foliage_mat = make_mat("PropFoliageMat", (0.10, 0.19, 0.18), roughness=0.92, metallic=0.0)

    # 1. LampPostSculpted (Single joined mesh: fluted pedestal -> tapered pole -> curved swan neck -> cobra-head!)
    lamp_parts = []
    # Fluted decorative base pedestal
    bm_base = bmesh.new()
    bmesh.ops.create_cone(
        bm_base, cap_ends=True, cap_tris=False, segments=8,
        radius1=0.21, radius2=0.14, depth=0.95,
    )
    bmesh.ops.translate(bm_base, verts=bm_base.verts, vec=(0, 0, 0.475))
    lamp_parts.append(create_mesh_obj("LP_Base", bm_base, metal_mat))

    # Tapered pole + graceful curved swan-neck sweeping toward +X (0..2.05m)
    neck_pts = [
        ((0.00, 0.0, 0.88), 0.115, 0.115),
        ((0.00, 0.0, 3.60), 0.090, 0.090),
        ((0.02, 0.0, 6.20), 0.072, 0.072),
        ((0.18, 0.0, 7.05), 0.062, 0.062),
        ((0.55, 0.0, 7.52), 0.055, 0.055),
        ((1.15, 0.0, 7.72), 0.050, 0.050),
        ((1.72, 0.0, 7.66), 0.048, 0.048),
    ]
    lamp_parts.append(make_curved_tube("LP_Neck", neck_pts, metal_mat, None, segments=8, subsurf_levels=0))

    # Aerodynamic cobra-head luminaire hood at (+2.02, 0, 7.58)
    bm_head = bmesh.new()
    bmesh.ops.create_icosphere(bm_head, subdivisions=2, radius=1.0)
    for v in bm_head.verts:
        v.co.x = v.co.x * 0.42 + 2.02
        v.co.y = v.co.y * 0.22
        v.co.z = (v.co.z * 0.10 if v.co.z > 0 else v.co.z * 0.04) + 7.61
    lamp_parts.append(create_mesh_obj("LP_Head", bm_head, metal_mat))

    bpy.ops.object.select_all(action='DESELECT')
    for obj in lamp_parts:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = lamp_parts[0]
    bpy.ops.object.join()
    lamp_post = bpy.context.active_object
    lamp_post.name = "LampPostSculpted"
    for p in lamp_post.data.polygons:
        p.use_smooth = True

    # 2. LampLensSculpted (Warm glowing lens nestled beneath cobra-head)
    bm_lens = bmesh.new()
    bmesh.ops.create_icosphere(bm_lens, subdivisions=1, radius=1.0)
    for v in bm_lens.verts:
        v.co.x = v.co.x * 0.30 + 2.04
        v.co.y = v.co.y * 0.14
        v.co.z = v.co.z * 0.045 + 7.54
    lens_obj = create_mesh_obj("LampLensSculpted", bm_lens, bulb_mat)
    for p in lens_obj.data.polygons:
        p.use_smooth = True

    # 3. PalmCrownSculpted (12 sculpted 3D gracefully drooping arched palm fronds!)
    bm_palm = bmesh.new()
    frond_count = 12
    for f_i in range(frond_count):
        az = (f_i / frond_count) * math.tau + (0.14 if f_i % 2 else 0.0)
        ca = math.cos(az)
        sa = math.sin(az)
        # Side perpendicular vector
        sx = -sa
        sy = ca
        tier_lift = 0.55 if f_i % 2 == 0 else 0.18
        length = 3.15 if f_i % 2 == 0 else 3.45
        segs_f = 6
        prev_row = None
        for k in range(segs_f + 1):
            t = k / segs_f
            r = t * length
            # Arch upward then droop gracefully downward
            z = math.sin(t * math.pi * 0.78) * (0.95 + tier_lift) - (t ** 2.1) * 1.45
            # Leaf width peaks around t=0.45 and tapers cleanly to a sharp tip
            w = math.sin(t * math.pi) * 0.42 + (1.0 - t) * 0.06
            droop_v = w * 0.38  # V-shaped frond fold for authentic 3D silhouette!
            p_mid = Vector((ca * r, sa * r, z))
            p_l = Vector((ca * r + sx * w, sa * r + sy * w, z - droop_v))
            p_r = Vector((ca * r - sx * w, sa * r - sy * w, z - droop_v))
            v_l = bm_palm.verts.new(p_l)
            v_m = bm_palm.verts.new(p_mid)
            v_r = bm_palm.verts.new(p_r)
            if prev_row is not None:
                bm_palm.faces.new((prev_row[0], prev_row[1], v_m, v_l))
                bm_palm.faces.new((prev_row[1], prev_row[2], v_r, v_m))
            prev_row = (v_l, v_m, v_r)
    bmesh.ops.recalc_face_normals(bm_palm, faces=bm_palm.faces)
    palm_obj = create_mesh_obj("PalmCrownSculpted", bm_palm, foliage_mat)
    for p in palm_obj.data.polygons:
        p.use_smooth = True

    # 4. PineTierSculpted (4 irregular sculpted alpine conifer whorls)
    bm_pine = bmesh.new()
    whorls = [
        (0.0, 2.35, 2.55, 9, 0.0),
        (1.4, 1.95, 2.45, 9, 0.35),
        (2.7, 1.48, 2.25, 8, 0.72),
        (3.9, 0.95, 2.10, 7, 0.25),
    ]
    for (z0, rad, h, segs_p, phase) in whorls:
        base_ring = []
        for s in range(segs_p):
            a = (s / segs_p) * math.tau + phase
            jitter = 0.84 + 0.30 * math.sin(s * 2.7 + z0 * 1.9)
            r_s = rad * jitter
            z_drop = -0.22 * (jitter - 0.84)
            base_ring.append(bm_pine.verts.new((math.cos(a) * r_s, math.sin(a) * r_s, z0 + z_drop)))
        tip = bm_pine.verts.new((0.0, 0.0, z0 + h))
        center_bot = bm_pine.verts.new((0.0, 0.0, z0 + 0.15))
        for s in range(segs_p):
            sn = (s + 1) % segs_p
            bm_pine.faces.new((base_ring[s], base_ring[sn], tip))
            bm_pine.faces.new((base_ring[sn], base_ring[s], center_bot))
    bmesh.ops.recalc_face_normals(bm_pine, faces=bm_pine.faces)
    pine_obj = create_mesh_obj("PineTierSculpted", bm_pine, foliage_mat)
    for p in pine_obj.data.polygons:
        p.use_smooth = False  # crisp faceted stylized alpine pine silhouette!

    # 5. BoulevardCanopySculpted (multi-lobe sculpted Mediterranean night tree crown)
    bm_can = bmesh.new()
    lobes = [
        ( 0.00,  0.00,  0.35, 1.38, 1.38, 1.25),
        ( 0.78,  0.42, -0.10, 0.96, 0.96, 0.88),
        (-0.82,  0.34, -0.05, 0.98, 0.92, 0.86),
        ( 0.24, -0.84, -0.14, 0.94, 0.94, 0.82),
        (-0.46, -0.68,  0.18, 0.86, 0.88, 0.82),
        ( 0.12,  0.18,  0.96, 0.92, 0.92, 0.80),
    ]
    for (lx, ly, lz, sx, sy, sz) in lobes:
        res = bmesh.ops.create_icosphere(bm_can, subdivisions=1, radius=1.0)
        for v in res["verts"]:
            v.co.x = v.co.x * sx + lx
            v.co.y = v.co.y * sy + ly
            v.co.z = v.co.z * sz + lz
    bmesh.ops.recalc_face_normals(bm_can, faces=bm_can.faces)
    can_obj = create_mesh_obj("BoulevardCanopySculpted", bm_can, foliage_mat)
    for p in can_obj.data.polygons:
        p.use_smooth = True

    out_path = os.path.join(OUT_DIR, "env_props.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
    )
    print(f"[Blender] Exported {out_path}")


if __name__ == "__main__":
    build_rayban_aviator_glb()
    build_character_seated_glb()
    build_showcase_cabrio_glb()
    build_cabrio_bucket_seat_glb()
    build_all_traffic_cars_glb()
    build_driver_hands_glb()
    build_steering_wheel_gt_glb()
    build_cockpit_shell_glb()
    build_env_props_glb()
    with open(os.path.join(PROJECT_ROOT, "scripts", "blender_build.log"), "w", encoding="utf-8") as f:
        f.write("OK\n")
