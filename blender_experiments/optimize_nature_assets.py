"""
Optimize downloaded CC0 Poly Haven photogrammetry models into lightweight real-time WebGL .glb assets,
and generate Skyrim-grade game-ready Nordic Spruce (feathered alpha-cutout bough cards + scanned bark),
Medieval Oak-Stave Barrel, and Gildergreen Blossom Canopy assets.

Run via:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python blender_experiments/optimize_nature_assets.py
"""
import os
import math
import random
import bpy
import bmesh
from mathutils import Vector, Euler, Matrix

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
NAT_DIR = os.path.join(ROOT, 'public', 'models', 'nature')
PBR_DIR = os.path.join(ROOT, 'public', 'textures', 'pbr')
OUT_DIR = os.path.join(NAT_DIR, 'opt')
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def count_scene_tris():
    total = 0
    for obj in bpy.data.objects:
        if obj.type == 'MESH':
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total


def decimate_and_export(gltf_rel, out_name, target_tris):
    src = os.path.join(NAT_DIR, gltf_rel)
    if not os.path.exists(src):
        print(f'[SKIP] Missing {src}')
        return
    clear_scene()
    bpy.ops.import_scene.gltf(filepath=src)
    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    before = count_scene_tris()

    # Distribute target_tris proportionally across meshes
    for obj in meshes:
        obj.data.calc_loop_triangles()
        t = len(obj.data.loop_triangles)
        if t <= 0:
            continue
        share = max(24, int(target_tris * (t / max(1, before))))
        if t > share:
            ratio = max(0.0005, min(1.0, share / float(t)))
            bpy.context.view_layer.objects.active = obj
            mod = obj.modifiers.new(name='DecimateOpt', type='DECIMATE')
            mod.decimate_type = 'COLLAPSE'
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            bpy.ops.object.modifier_apply(modifier=mod.name)

    after = count_scene_tris()
    out_path = os.path.join(OUT_DIR, out_name)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='JPEG',
        export_jpeg_quality=84,
    )
    sz_kb = os.path.getsize(out_path) / 1024.0
    print(f'[OPT] {out_name}: {before:,} -> {after:,} tris ({sz_kb:.0f} KB)')


def create_pine_bough_textures():
    """Generate a high-detail 512x512 RGBA feathered Nordic spruce bough texture & matching normal map."""
    W, H = 512, 512
    img = bpy.data.images.new('SpruceBoughDiff', width=W, height=H, alpha=True)
    nimg = bpy.data.images.new('SpruceBoughNorm', width=W, height=H, alpha=False)

    # Flat pixel buffers (RGBA)
    px = [0.0] * (W * H * 4)
    nx = [0.5, 0.5, 1.0, 1.0] * (W * H)

    def put_px(x, y, r, g, b, a, nnx=0.5, nny=0.5, nnz=1.0):
        ix = int(x)
        iy = int(y)
        if 0 <= ix < W and 0 <= iy < H:
            idx = (iy * W + ix) * 4
            if a >= px[idx + 3]:
                px[idx] = max(0.0, min(1.0, r))
                px[idx + 1] = max(0.0, min(1.0, g))
                px[idx + 2] = max(0.0, min(1.0, b))
                px[idx + 3] = max(0.0, min(1.0, a))
                nx[idx] = max(0.0, min(1.0, nnx))
                nx[idx + 1] = max(0.0, min(1.0, nny))
                nx[idx + 2] = max(0.0, min(1.0, nnz))

    def draw_stroke(x0, y0, x1, y1, width, col0, col1, n_vec=(0.5, 0.5, 1.0)):
        dist = math.hypot(x1 - x0, y1 - y0)
        steps = max(2, int(dist * 1.4))
        dx = (x1 - x0) / max(1e-4, dist)
        dy = (y1 - y0) / max(1e-4, dist)
        px_dir, py_dir = -dy, dx
        for s in range(steps + 1):
            t = s / float(steps)
            cx = x0 + (x1 - x0) * t
            cy = y0 + (y1 - y0) * t
            r = col0[0] + (col1[0] - col0[0]) * t
            g = col0[1] + (col1[1] - col0[1]) * t
            b = col0[2] + (col1[2] - col0[2]) * t
            hw = width * (1.0 - 0.55 * t)
            iw = max(1, int(math.ceil(hw)))
            for w in range(-iw, iw + 1):
                put_px(cx + px_dir * w, cy + py_dir * w, r, g, b, 1.0, n_vec[0], n_vec[1], n_vec[2])

    rng = random.Random(2026)

    # Helper to draw a full twiglet packed with pine needles!
    def draw_twiglet(bx, by, angle, length, scale_w=1.0):
        ex = bx + math.cos(angle) * length
        ey = by + math.sin(angle) * length
        # Woody twig spine
        draw_stroke(bx, by, ex, ey, 3.0 * scale_w, (0.20, 0.14, 0.09), (0.26, 0.19, 0.11), (0.5, 0.55, 0.95))
        # Dense needles along both sides of the twiglet
        n_count = int(length * 0.72)
        for i in range(n_count):
            t = (i + rng.random() * 0.5) / max(1, n_count)
            sx = bx + (ex - bx) * t
            sy = by + (ey - by) * t
            for side in (-1, 1):
                n_ang = angle + side * (0.48 + rng.uniform(-0.18, 0.24))
                n_len = (16.0 + rng.uniform(0, 14.0)) * scale_w * (1.05 - 0.55 * t)
                nx1 = sx + math.cos(n_ang) * n_len
                ny1 = sy + math.sin(n_ang) * n_len
                # Rich Nordic pine palette: deep forest base -> slightly brighter mossy/blue-green tips
                shade = 0.72 + 0.35 * t + rng.uniform(-0.08, 0.08)
                c0 = (0.07 * shade, 0.13 * shade, 0.06 * shade)
                c1 = (0.14 * shade, 0.24 * shade, 0.11 * shade)
                nv = (0.5 + math.cos(n_ang) * 0.28, 0.5 + math.sin(n_ang) * 0.28, 0.88)
                draw_stroke(sx, sy, nx1, ny1, 2.2 * scale_w, c0, c1, nv)

    # Central main bough stem (bottom center y=20 -> top y=480)
    draw_stroke(256, 16, 256, 476, 6.5, (0.18, 0.12, 0.08), (0.24, 0.17, 0.10))

    # Radiating secondary lateral shoots (classic V-fanned Skyrim spruce bough silhouette!)
    tiers = [
        (55, 195, 0.92), (105, 205, 0.95), (155, 185, 0.92),
        (205, 165, 0.88), (255, 145, 0.84), (305, 120, 0.78),
        (355, 92, 0.72), (400, 66, 0.65), (438, 42, 0.58),
    ]
    for y_pos, L, sc in tiers:
        for side in (-1, 1):
            ang = math.pi * 0.5 - side * (0.62 + rng.uniform(-0.08, 0.10))
            draw_twiglet(256 + side * 3, y_pos, ang, L * rng.uniform(0.88, 1.06), sc)
            # Sub-shoot off the lateral shoot for lush fullness
            mx = 256 + math.cos(ang) * (L * 0.45)
            my = y_pos + math.sin(ang) * (L * 0.45)
            draw_twiglet(mx, my, ang + side * 0.28, L * 0.46, sc * 0.78)
            draw_twiglet(mx, my, ang - side * 0.22, L * 0.38, sc * 0.72)

    # Central tip needle plume
    draw_twiglet(256, 380, math.pi * 0.5, 108, 0.78)
    draw_twiglet(256, 120, math.pi * 0.5 + 0.14, 120, 0.85)
    draw_twiglet(256, 120, math.pi * 0.5 - 0.14, 120, 0.85)

    img.pixels.foreach_set(px)
    nimg.pixels.foreach_set(nx)
    img.pack()
    nimg.pack()
    return img, nimg


def build_skyrim_spruce():
    """Build a crisp, photorealistic ~1,300-tri Skyrim Nordic Spruce tree with scanned Poly Haven bark & 68 drooping feathered bough cards."""
    clear_scene()
    rng = random.Random(7731)

    # 1. Scanned Poly Haven Bark Material
    bark_mat = bpy.data.materials.new('SkyrimSpruceBark')
    bark_mat.use_nodes = True
    nt = bark_mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bark_dir = os.path.join(NAT_DIR, 'fir_tree_01', 'textures')
    if os.path.exists(os.path.join(bark_dir, 'fir_tree_01_bark_diff_1k.jpg')):
        tex_c = nt.nodes.new('ShaderNodeTexImage')
        tex_c.image = bpy.data.images.load(os.path.join(bark_dir, 'fir_tree_01_bark_diff_1k.jpg'))
        nt.links.new(tex_c.outputs['Color'], bsdf.inputs['Base Color'])

        tex_n = nt.nodes.new('ShaderNodeTexImage')
        tex_n.image = bpy.data.images.load(os.path.join(bark_dir, 'fir_tree_01_bark_nor_gl_1k.jpg'))
        tex_n.image.colorspace_settings.name = 'Non-Color'
        nmap = nt.nodes.new('ShaderNodeNormalMap')
        nmap.inputs['Strength'].default_value = 1.15
        nt.links.new(tex_n.outputs['Color'], nmap.inputs['Color'])
        nt.links.new(nmap.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = 0.90

    # 2. Feathered Alpha-Cutout Pine Bough Material
    bough_diff, bough_norm = create_pine_bough_textures()
    bough_mat = bpy.data.materials.new('SkyrimSpruceFoliage')
    bough_mat.use_nodes = True
    nt2 = bough_mat.node_tree
    bsdf2 = nt2.nodes.get('Principled BSDF')
    tc = nt2.nodes.new('ShaderNodeTexImage')
    tc.image = bough_diff
    nt2.links.new(tc.outputs['Color'], bsdf2.inputs['Base Color'])
    nt2.links.new(tc.outputs['Alpha'], bsdf2.inputs['Alpha'])
    tn = nt2.nodes.new('ShaderNodeTexImage')
    tn.image = bough_norm
    tn.image.colorspace_settings.name = 'Non-Color'
    nm2 = nt2.nodes.new('ShaderNodeNormalMap')
    nm2.inputs['Strength'].default_value = 0.75
    nt2.links.new(tn.outputs['Color'], nm2.inputs['Color'])
    nt2.links.new(nm2.outputs['Normal'], bsdf2.inputs['Normal'])
    bsdf2.inputs['Roughness'].default_value = 0.78
    bsdf2.inputs['Specular IOR Level'].default_value = 0.25

    # 3. Gnarled Tapered Trunk with Root Flare (12 segments x 8 sides = ~192 tris)
    bm_t = bmesh.new()
    uv_t = bm_t.loops.layers.uv.new('UVMap')
    H = 9.4
    segs = 11
    sides = 8
    rings = []
    for s in range(segs + 1):
        t = s / float(segs)
        z = t * H
        # Slight organic curve
        cx = math.sin(t * 2.1) * 0.14 * t
        cy = math.cos(t * 1.7) * 0.10 * t
        # Buttressed root flare at bottom
        flare = 1.45 if s == 0 else (1.12 if s == 1 else 1.0)
        rad = max(0.035, (0.28 * (1.0 - t * 0.88)) * flare)
        ring = []
        for k in range(sides):
            ang = (k / float(sides)) * math.pi * 2.0
            r_bump = 1.0 + (0.14 * math.sin(ang * 3.0) if s <= 1 else rng.uniform(-0.04, 0.04))
            v = bm_t.verts.new((cx + math.cos(ang) * rad * r_bump, cy + math.sin(ang) * rad * r_bump, z))
            ring.append(v)
        rings.append(ring)

    for s in range(segs):
        for k in range(sides):
            k2 = (k + 1) % sides
            f = bm_t.faces.new((rings[s][k], rings[s][k2], rings[s + 1][k2], rings[s + 1][k]))
            u0 = k / float(sides)
            u1 = (k + 1) / float(sides)
            v0 = (s / float(segs)) * 4.0
            v1 = ((s + 1) / float(segs)) * 4.0
            for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                loop[uv_t].uv = uv
    bmesh.ops.triangulate(bm_t, faces=bm_t.faces[:])
    mesh_t = bpy.data.meshes.new('SpruceTrunkMesh')
    bm_t.to_mesh(mesh_t)
    bm_t.free()
    obj_t = bpy.data.objects.new('SpruceTrunk', mesh_t)
    obj_t.data.materials.append(bark_mat)
    bpy.context.collection.objects.link(obj_t)

    # 4. 72 Layered, Curved, Drooping Spruce Bough Cards (12 tris/bough -> ~864 tris total!)
    bm_f = bmesh.new()
    uv_f = bm_f.loops.layers.uv.new('UVMap')

    def add_bough_card(origin, yaw, pitch_down, length, width, arch_drop=0.32, roll=0.0):
        # 3x3 curved grid (8 quads = 16 tris) so every bough droops gracefully AND has a central V-fold ridge!
        rot = Euler((0.0, 0.0, yaw), 'XYZ').to_matrix()
        grid = []
        for iy in range(4):
            ty = iy / 3.0
            fwd = ty * length
            # Classic Nordic spruce droop + slight upward tip curl!
            z_off = -ty * math.sin(pitch_down) * length - math.sin(ty * math.pi) * arch_drop + (ty ** 3) * 0.18
            row = []
            for ix in range(3):
                tx = (ix - 1)  # -1, 0, +1
                lat = tx * (width * 0.5) * (0.45 + 0.55 * math.sin(ty * math.pi * 0.85))
                # Gentle V-cupping along the spine so silhouettes look 3D from EVERY angle!
                z_cup = -abs(tx) * width * 0.11 + tx * math.sin(roll) * 0.12
                local = Vector((fwd, lat, z_off + z_cup))
                world = origin + (rot @ local)
                row.append(bm_f.verts.new(world))
            grid.append(row)

        for iy in range(3):
            for ix in range(2):
                v00 = grid[iy][ix]
                v10 = grid[iy][ix + 1]
                v11 = grid[iy + 1][ix + 1]
                v01 = grid[iy + 1][ix]
                f = bm_f.faces.new((v00, v10, v11, v01))
                u0, u1 = ix * 0.5, (ix + 1) * 0.5
                v0, v1 = iy / 3.0, (iy + 1) / 3.0
                for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    loop[uv_f].uv = uv

    # 13 rich vertical whorls from lower skirt (z=1.35m) to spiky alpine spire (z=9.1m)
    whorls = [
        (1.45, 7, 2.35, 1.85, 0.36),
        (2.05, 7, 2.25, 1.78, 0.34),
        (2.68, 7, 2.10, 1.68, 0.30),
        (3.30, 6, 1.95, 1.56, 0.28),
        (3.92, 6, 1.80, 1.44, 0.24),
        (4.55, 6, 1.64, 1.32, 0.22),
        (5.18, 6, 1.48, 1.20, 0.18),
        (5.80, 5, 1.32, 1.08, 0.16),
        (6.42, 5, 1.14, 0.94, 0.14),
        (7.02, 5, 0.96, 0.80, 0.10),
        (7.60, 4, 0.78, 0.66, 0.06),
        (8.18, 4, 0.58, 0.52, -0.02),
        (8.72, 3, 0.42, 0.38, -0.14),
    ]
    for w_idx, (z_h, count, L, Wd, droop) in enumerate(whorls):
        t = z_h / H
        cx = math.sin(t * 2.1) * 0.14 * t
        cy = math.cos(t * 1.7) * 0.10 * t
        base_yaw = w_idx * 0.78 + rng.uniform(-0.2, 0.2)
        for k in range(count):
            yaw = base_yaw + (k / float(count)) * math.pi * 2.0 + rng.uniform(-0.22, 0.22)
            # Slight inner offset onto trunk
            orig = Vector((cx + math.cos(yaw) * 0.08, cy + math.sin(yaw) * 0.08, z_h + rng.uniform(-0.14, 0.14)))
            add_bough_card(
                orig,
                yaw=yaw,
                pitch_down=droop + rng.uniform(-0.08, 0.10),
                length=L * rng.uniform(0.86, 1.12),
                width=Wd * rng.uniform(0.88, 1.10),
                arch_drop=0.22 * (1.0 - t * 0.6),
                roll=rng.uniform(-0.25, 0.25),
            )

    # Crown spire crossed vertical tips so top silhouette is sharp Skyrim spruce!
    for k in range(3):
        yaw = (k / 3.0) * math.pi
        add_bough_card(Vector((0.0, 0.0, 8.85)), yaw=yaw, pitch_down=-1.28, length=0.95, width=0.58, arch_drop=0.02)

    bmesh.ops.triangulate(bm_f, faces=bm_f.faces[:])
    mesh_f = bpy.data.meshes.new('SpruceFoliageMesh')
    bm_f.to_mesh(mesh_f)
    bm_f.free()
    obj_f = bpy.data.objects.new('SpruceFoliage', mesh_f)
    obj_f.data.materials.append(bough_mat)
    bpy.context.collection.objects.link(obj_f)

    out_path = os.path.join(OUT_DIR, 'skyrim_spruce.glb')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    print(f'[BUILT] skyrim_spruce.glb: {count_scene_tris():,} tris ({os.path.getsize(out_path)/1024.0:.0f} KB)')


def build_medieval_oak_barrel():
    """Build an authentic medieval oak-stave & wrought-iron-hoop Skyrim barrel (no red hazard drums!)."""
    clear_scene()
    wood_mat = bpy.data.materials.new('MedievalBarrelOak')
    wood_mat.use_nodes = True
    nt = wood_mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    wp = os.path.join(PBR_DIR, 'warm_plank')
    if os.path.exists(os.path.join(wp, 'diff.jpg')):
        tc = nt.nodes.new('ShaderNodeTexImage')
        tc.image = bpy.data.images.load(os.path.join(wp, 'diff.jpg'))
        nt.links.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = bpy.data.images.load(os.path.join(wp, 'nor.jpg'))
        tn.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = 0.82

    iron_mat = bpy.data.materials.new('MedievalBarrelIron')
    iron_mat.use_nodes = True
    bsdf_i = iron_mat.node_tree.nodes.get('Principled BSDF')
    bsdf_i.inputs['Base Color'].default_value = (0.12, 0.11, 0.10, 1.0)
    bsdf_i.inputs['Metallic'].default_value = 0.82
    bsdf_i.inputs['Roughness'].default_value = 0.55

    # Bulged oak stave body
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    sides = 14
    z_levels = [0.0, 0.16, 0.34, 0.52, 0.70, 0.86, 0.92]
    r_levels = [0.27, 0.31, 0.345, 0.345, 0.31, 0.27, 0.255]
    rings = []
    for z, r in zip(z_levels, r_levels):
        ring = [bm.verts.new((math.cos(i / sides * math.tau) * r, math.sin(i / sides * math.tau) * r, z)) for i in range(sides)]
        rings.append(ring)
    for j in range(len(rings) - 1):
        for i in range(sides):
            i2 = (i + 1) % sides
            f = bm.faces.new((rings[j][i], rings[j][i2], rings[j + 1][i2], rings[j + 1][i]))
            for loop, uvc in zip(f.loops, ((i / sides * 2.0, j / 6.0), ((i + 1) / sides * 2.0, j / 6.0), ((i + 1) / sides * 2.0, (j + 1) / 6.0), (i / sides * 2.0, (j + 1) / 6.0))):
                loop[uv].uv = uvc
    # Recessed top lid
    top_inner = [bm.verts.new((math.cos(i / sides * math.tau) * 0.24, math.sin(i / sides * math.tau) * 0.24, 0.87)) for i in range(sides)]
    for i in range(sides):
        i2 = (i + 1) % sides
        bm.faces.new((rings[-1][i], rings[-1][i2], top_inner[i2], top_inner[i]))
    bm.faces.new(top_inner)
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    m = bpy.data.meshes.new('OakBarrelMesh')
    bm.to_mesh(m)
    bm.free()
    o = bpy.data.objects.new('OakBarrel', m)
    o.data.materials.append(wood_mat)
    bpy.context.collection.objects.link(o)

    # 4 wrought-iron hoops
    for hz, hr in [(0.11, 0.302), (0.31, 0.346), (0.61, 0.346), (0.81, 0.298)]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=16, radius=hr, depth=0.045, location=(0, 0, hz))
        hoop = bpy.context.active_object
        hoop.data.materials.append(iron_mat)

    out_path = os.path.join(OUT_DIR, 'medieval_barrel.glb')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='JPEG',
        export_jpeg_quality=82,
    )
    print(f'[BUILT] medieval_barrel.glb: {count_scene_tris():,} tris ({os.path.getsize(out_path)/1024.0:.0f} KB)')


def build_gildergreen_blossoms():
    """Generate a gorgeous layered alpha-cutout cherry blossom bough canopy for Whiterun's Sacred Gildergreen!"""
    clear_scene()
    W, H = 512, 512
    img = bpy.data.images.new('GildergreenBlossomTex', width=W, height=H, alpha=True)
    px = [0.0] * (W * H * 4)
    rng = random.Random(5192)

    def disc(cx, cy, rad, r, g, b):
        ir = int(math.ceil(rad))
        for dy in range(-ir, ir + 1):
            for dx in range(-ir, ir + 1):
                d2 = dx * dx + dy * dy
                if d2 <= rad * rad:
                    ix, iy = int(cx + dx), int(cy + dy)
                    if 0 <= ix < W and 0 <= iy < H:
                        idx = (iy * W + ix) * 4
                        px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0

    # Branching woody twigs
    def twig(x0, y0, x1, y1, w):
        steps = max(2, int(math.hypot(x1 - x0, y1 - y0)))
        for s in range(steps + 1):
            t = s / float(steps)
            disc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, w * (1.0 - 0.45 * t), 0.24, 0.16, 0.12)

    twig(256, 20, 256, 460, 6.0)
    branches = [(256, 110, 90, 250), (256, 120, 425, 245), (256, 210, 75, 365),
                (256, 220, 438, 370), (256, 310, 140, 445), (256, 315, 375, 440)]
    for x0, y0, x1, y1 in branches:
        twig(x0, y0, x1, y1, 3.8)
        # Cluster lush spring cherry blossoms & tender green leaves around each branch!
        for _ in range(38):
            t = rng.uniform(0.18, 1.02)
            bx = x0 + (x1 - x0) * t + rng.uniform(-44, 44)
            by = y0 + (y1 - y0) * t + rng.uniform(-44, 44)
            if rng.random() < 0.20:
                # Fresh spring leaf
                disc(bx, by, rng.uniform(7, 13), 0.26 + rng.uniform(0, 0.1), 0.42 + rng.uniform(0, 0.12), 0.18)
            else:
                # Soft multi-petal pink-white Skyrim Gildergreen blossom!
                tone = rng.uniform(0.0, 1.0)
                r = 0.86 + 0.12 * tone
                g = 0.56 + 0.26 * tone
                b = 0.66 + 0.20 * tone
                pr = rng.uniform(8, 15)
                for p in range(5):
                    ang = p * (math.tau / 5.0) + rng.uniform(-0.2, 0.2)
                    disc(bx + math.cos(ang) * pr * 0.55, by + math.sin(ang) * pr * 0.55, pr * 0.56, r, g, b)
                disc(bx, by, pr * 0.28, 0.94, 0.78, 0.42)

    img.pixels.foreach_set(px)
    img.pack()

    mat = bpy.data.materials.new('GildergreenBlossomsMat')
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    tc = nt.nodes.new('ShaderNodeTexImage')
    tc.image = img
    nt.links.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
    nt.links.new(tc.outputs['Alpha'], bsdf.inputs['Alpha'])
    bsdf.inputs['Roughness'].default_value = 0.75

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    # Create an arching dome of 64 layered blossom bough cards (centered around origin, width ~9m, height ~4.8m)
    for i in range(64):
        ang = (i / 64.0) * math.tau * 3.0 + rng.uniform(-0.2, 0.2)
        tier = (i % 4) / 3.0
        rad = 1.1 + tier * 2.8 + rng.uniform(-0.4, 0.5)
        z = -0.6 + (1.0 - tier * 0.55) * 2.6 + rng.uniform(-0.4, 0.5)
        cx = math.cos(ang) * rad
        cy = math.sin(ang) * rad
        sz = 1.85 + rng.uniform(-0.35, 0.55)
        rot = Euler((rng.uniform(-0.45, 0.45), rng.uniform(-0.45, 0.45), ang + rng.uniform(-0.5, 0.5)), 'XYZ').to_matrix()
        verts = [
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((-sz * 0.5, -sz * 0.5, 0.0))),
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((sz * 0.5, -sz * 0.5, 0.0))),
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((sz * 0.5, sz * 0.5, 0.12))),
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((-sz * 0.5, sz * 0.5, 0.12))),
        ]
        f = bm.faces.new(verts)
        for loop, uvc in zip(f.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
            loop[uv].uv = uvc
    bmesh.ops.triangulate(bm, faces=bm.faces[:])
    m = bpy.data.meshes.new('GildergreenCanopyMesh')
    bm.to_mesh(m)
    bm.free()
    o = bpy.data.objects.new('GildergreenBlossomCanopy', m)
    o.data.materials.append(mat)
    bpy.context.collection.objects.link(o)

    out_path = os.path.join(OUT_DIR, 'gildergreen_canopy.glb')
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format='GLB',
        export_texcoords=True,
        export_normals=True,
        export_materials='EXPORT',
        export_image_format='AUTO',
    )
    print(f'[BUILT] gildergreen_canopy.glb: {count_scene_tris():,} tris ({os.path.getsize(out_path)/1024.0:.0f} KB)')


if __name__ == '__main__':
    decimate_and_export('boulder_01/boulder_01_1k.gltf', 'boulder_01.glb', 700)
    decimate_and_export('coast_land_rocks_02/coast_land_rocks_02_1k.gltf', 'coast_land_rocks_02.glb', 1200)
    decimate_and_export('fern_02/fern_02_1k.gltf', 'fern_02.glb', 420)
    decimate_and_export('Lantern_01/Lantern_01_1k.gltf', 'lantern_01.glb', 950)
    build_skyrim_spruce()
    build_medieval_oak_barrel()
    build_gildergreen_blossoms()
    print('ALL OPTIMIZED SKYRIM NATURE ASSETS READY!')
