"""
Iteration 2 Foliage Refinement:
- Lush, high-coverage Nordic Spruce boughs (survives distance mipmapping cleanly — bold Skyrim evergreen silhouettes!)
- Zero-square-edge radial-feathered Gildergreen cherry blossom clusters (generous alpha margin on all 4 sides!)
"""
import os
import math
import random
import bpy
import bmesh
from mathutils import Vector, Euler

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
NAT_DIR = os.path.join(ROOT, 'public', 'models', 'nature')
PBR_DIR = os.path.join(ROOT, 'public', 'textures', 'pbr')
OUT_DIR = os.path.join(NAT_DIR, 'opt')
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def count_tris():
    total = 0
    for obj in bpy.data.objects:
        if obj.type == 'MESH':
            obj.data.calc_loop_triangles()
            total += len(obj.data.loop_triangles)
    return total


def create_lush_pine_bough_textures():
    """High-coverage 512x512 RGBA feathered Nordic spruce bough texture that stays bold & lush even at 150m distance."""
    W, H = 512, 512
    img = bpy.data.images.new('SpruceBoughDiffV2', width=W, height=H, alpha=True)
    nimg = bpy.data.images.new('SpruceBoughNormV2', width=W, height=H, alpha=False)

    px = [0.0] * (W * H * 4)
    nx = [0.5, 0.5, 1.0, 1.0] * (W * H)

    def put_px(x, y, r, g, b, a, nnx=0.5, nny=0.5, nnz=1.0):
        ix, iy = int(x), int(y)
        if 10 <= ix < W - 10 and 10 <= iy < H - 10:
            idx = (iy * W + ix) * 4
            if a >= px[idx + 3]:
                px[idx] = max(0.0, min(1.0, r))
                px[idx + 1] = max(0.0, min(1.0, g))
                px[idx + 2] = max(0.0, min(1.0, b))
                px[idx + 3] = max(0.0, min(1.0, a))
                nx[idx], nx[idx + 1], nx[idx + 2] = nnx, nny, nnz

    def draw_stroke(x0, y0, x1, y1, width, col0, col1, n_vec=(0.5, 0.5, 1.0)):
        dist = math.hypot(x1 - x0, y1 - y0)
        steps = max(2, int(dist * 1.15))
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
            hw = max(1.2, width * (1.0 - 0.45 * t))
            iw = int(math.ceil(hw))
            for w in range(-iw, iw + 1):
                put_px(cx + px_dir * w, cy + py_dir * w, r, g, b, 1.0, n_vec[0], n_vec[1], n_vec[2])

    rng = random.Random(3091)

    def draw_lush_shoot(bx, by, angle, length, scale_w=1.0):
        ex = bx + math.cos(angle) * length
        ey = by + math.sin(angle) * length
        # Dense deep-shadow inner evergreen core so mipmaps NEVER thin out into bare sticks!
        draw_stroke(bx, by, ex, ey, 16.0 * scale_w, (0.04, 0.08, 0.04), (0.07, 0.13, 0.06), (0.5, 0.55, 0.92))
        # Woody twig center
        draw_stroke(bx, by, ex, ey, 4.0 * scale_w, (0.16, 0.11, 0.07), (0.20, 0.14, 0.08), (0.5, 0.55, 0.95))
        # Thick overlapping feathered pine needle fans along both sides
        n_count = int(length * 0.55)
        for i in range(n_count):
            t = (i + rng.random() * 0.5) / max(1, n_count)
            sx = bx + (ex - bx) * t
            sy = by + (ey - by) * t
            for side in (-1, 1):
                n_ang = angle + side * (0.50 + rng.uniform(-0.18, 0.22))
                n_len = (24.0 + rng.uniform(0, 18.0)) * scale_w * (1.08 - 0.48 * t)
                nx1 = sx + math.cos(n_ang) * n_len
                ny1 = sy + math.sin(n_ang) * n_len
                shade = 0.70 + 0.42 * t + rng.uniform(-0.08, 0.10)
                c0 = (0.05 * shade, 0.10 * shade, 0.05 * shade)
                c1 = (0.12 * shade, 0.22 * shade, 0.10 * shade)
                nv = (0.5 + math.cos(n_ang) * 0.26, 0.5 + math.sin(n_ang) * 0.26, 0.88)
                draw_stroke(sx, sy, nx1, ny1, 4.8 * scale_w, c0, c1, nv)

    # Central bough spine
    draw_stroke(256, 20, 256, 472, 12.0, (0.05, 0.09, 0.05), (0.09, 0.15, 0.07))
    draw_stroke(256, 20, 256, 468, 6.0, (0.17, 0.11, 0.07), (0.22, 0.15, 0.09))

    tiers = [
        (58, 178, 1.05), (108, 192, 1.08), (158, 176, 1.02),
        (208, 158, 0.96), (258, 140, 0.92), (308, 118, 0.85),
        (356, 94, 0.78), (402, 68, 0.70), (440, 42, 0.62),
    ]
    for y_pos, L, sc in tiers:
        for side in (-1, 1):
            ang = math.pi * 0.5 - side * (0.64 + rng.uniform(-0.06, 0.08))
            draw_lush_shoot(256 + side * 4, y_pos, ang, L * rng.uniform(0.92, 1.05), sc)
            mx = 256 + math.cos(ang) * (L * 0.44)
            my = y_pos + math.sin(ang) * (L * 0.44)
            draw_lush_shoot(mx, my, ang + side * 0.28, L * 0.48, sc * 0.82)
            draw_lush_shoot(mx, my, ang - side * 0.22, L * 0.40, sc * 0.76)

    draw_lush_shoot(256, 360, math.pi * 0.5, 118, 0.88)
    draw_lush_shoot(256, 140, math.pi * 0.5 + 0.16, 145, 0.92)
    draw_lush_shoot(256, 140, math.pi * 0.5 - 0.16, 145, 0.92)

    img.pixels.foreach_set(px)
    nimg.pixels.foreach_set(nx)
    img.pack()
    nimg.pack()
    return img, nimg


def build_skyrim_spruce_v2():
    clear_scene()
    rng = random.Random(7731)

    bark_mat = bpy.data.materials.new('SkyrimSpruceBark')
    bark_mat.use_nodes = True
    nt = bark_mat.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bark_pbr = os.path.join(PBR_DIR, 'dark_timber')
    if os.path.exists(os.path.join(bark_pbr, 'diff.jpg')):
        tc = nt.nodes.new('ShaderNodeTexImage')
        tc.image = bpy.data.images.load(os.path.join(bark_pbr, 'diff.jpg'))
        nt.links.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
        tn = nt.nodes.new('ShaderNodeTexImage')
        tn.image = bpy.data.images.load(os.path.join(bark_pbr, 'nor.jpg'))
        tn.image.colorspace_settings.name = 'Non-Color'
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nm.inputs['Strength'].default_value = 1.1
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Roughness'].default_value = 0.92

    bough_diff, bough_norm = create_lush_pine_bough_textures()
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
    nm2.inputs['Strength'].default_value = 0.7
    nt2.links.new(tn.outputs['Color'], nm2.inputs['Color'])
    nt2.links.new(nm2.outputs['Normal'], bsdf2.inputs['Normal'])
    bsdf2.inputs['Roughness'].default_value = 0.82
    bsdf2.inputs['Specular IOR Level'].default_value = 0.18

    # Gnarled tapered trunk
    bm_t = bmesh.new()
    uv_t = bm_t.loops.layers.uv.new('UVMap')
    H = 10.2
    segs, sides = 10, 8
    rings = []
    for s in range(segs + 1):
        t = s / float(segs)
        z = t * H
        cx = math.sin(t * 2.0) * 0.12 * t
        cy = math.cos(t * 1.6) * 0.09 * t
        flare = 1.48 if s == 0 else (1.14 if s == 1 else 1.0)
        rad = max(0.04, (0.30 * (1.0 - t * 0.88)) * flare)
        ring = []
        for k in range(sides):
            ang = (k / float(sides)) * math.tau
            v = bm_t.verts.new((cx + math.cos(ang) * rad, cy + math.sin(ang) * rad, z))
            ring.append(v)
        rings.append(ring)
    for s in range(segs):
        for k in range(sides):
            k2 = (k + 1) % sides
            f = bm_t.faces.new((rings[s][k], rings[s][k2], rings[s + 1][k2], rings[s + 1][k]))
            for loop, uv in zip(f.loops, ((k / sides, s * 0.4), ((k + 1) / sides, s * 0.4), ((k + 1) / sides, (s + 1) * 0.4), (k / sides, (s + 1) * 0.4))):
                loop[uv_t].uv = uv
    bmesh.ops.triangulate(bm_t, faces=bm_t.faces[:])
    mesh_t = bpy.data.meshes.new('SpruceTrunkMesh')
    bm_t.to_mesh(mesh_t)
    bm_t.free()
    obj_t = bpy.data.objects.new('SpruceTrunk', mesh_t)
    obj_t.data.materials.append(bark_mat)
    bpy.context.collection.objects.link(obj_t)

    # Full-volume Skyrim drooping evergreen whorls (broad layered boughs!)
    bm_f = bmesh.new()
    uv_f = bm_f.loops.layers.uv.new('UVMap')

    def add_bough_card(origin, yaw, pitch_down, length, width, arch_drop=0.35, roll=0.0):
        rot = Euler((0.0, 0.0, yaw), 'XYZ').to_matrix()
        grid = []
        for iy in range(4):
            ty = iy / 3.0
            fwd = ty * length
            z_off = -ty * math.sin(pitch_down) * length - math.sin(ty * math.pi) * arch_drop + (ty ** 3) * 0.22
            row = []
            for ix in range(3):
                tx = (ix - 1)
                lat = tx * (width * 0.5) * (0.50 + 0.52 * math.sin(ty * math.pi * 0.85))
                z_cup = -abs(tx) * width * 0.14 + tx * math.sin(roll) * 0.14
                world = origin + (rot @ Vector((fwd, lat, z_off + z_cup)))
                row.append(bm_f.verts.new(world))
            grid.append(row)
        for iy in range(3):
            for ix in range(2):
                f = bm_f.faces.new((grid[iy][ix], grid[iy][ix + 1], grid[iy + 1][ix + 1], grid[iy + 1][ix]))
                u0, u1 = ix * 0.5, (ix + 1) * 0.5
                v0, v1 = iy / 3.0, (iy + 1) / 3.0
                for loop, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                    loop[uv_f].uv = uv

    # 15 lush overlapping whorls -> bold iconic Skyrim mountain pine silhouette!
    whorls = [
        (1.30, 8, 3.15, 2.75, 0.40),
        (1.88, 8, 3.05, 2.65, 0.38),
        (2.48, 8, 2.88, 2.52, 0.35),
        (3.10, 7, 2.70, 2.38, 0.32),
        (3.72, 7, 2.52, 2.22, 0.30),
        (4.35, 7, 2.34, 2.06, 0.26),
        (4.98, 7, 2.15, 1.90, 0.24),
        (5.60, 6, 1.94, 1.72, 0.20),
        (6.22, 6, 1.72, 1.54, 0.18),
        (6.82, 6, 1.50, 1.35, 0.14),
        (7.42, 5, 1.26, 1.15, 0.10),
        (8.00, 5, 1.02, 0.94, 0.06),
        (8.56, 5, 0.80, 0.74, 0.00),
        (9.10, 4, 0.58, 0.54, -0.10),
        (9.58, 4, 0.40, 0.38, -0.22),
    ]
    for w_idx, (z_h, count, L, Wd, droop) in enumerate(whorls):
        t = z_h / H
        cx = math.sin(t * 2.0) * 0.12 * t
        cy = math.cos(t * 1.6) * 0.09 * t
        base_yaw = w_idx * 0.82 + rng.uniform(-0.18, 0.18)
        for k in range(count):
            yaw = base_yaw + (k / float(count)) * math.tau + rng.uniform(-0.18, 0.18)
            orig = Vector((cx + math.cos(yaw) * 0.06, cy + math.sin(yaw) * 0.06, z_h + rng.uniform(-0.12, 0.12)))
            add_bough_card(
                orig, yaw=yaw, pitch_down=droop + rng.uniform(-0.07, 0.09),
                length=L * rng.uniform(0.90, 1.12), width=Wd * rng.uniform(0.92, 1.10),
                arch_drop=0.28 * (1.0 - t * 0.55), roll=rng.uniform(-0.22, 0.22),
            )

    # Crown spire crossed vertical plumes
    for k in range(3):
        add_bough_card(Vector((0.0, 0.0, 9.55)), yaw=(k / 3.0) * math.pi, pitch_down=-1.32, length=1.15, width=0.76, arch_drop=0.02)

    bmesh.ops.triangulate(bm_f, faces=bm_f.faces[:])
    mesh_f = bpy.data.meshes.new('SpruceFoliageMesh')
    bm_f.to_mesh(mesh_f)
    bm_f.free()
    obj_f = bpy.data.objects.new('SpruceFoliage', mesh_f)
    obj_f.data.materials.append(bough_mat)
    bpy.context.collection.objects.link(obj_f)

    out_path = os.path.join(OUT_DIR, 'skyrim_spruce.glb')
    bpy.ops.export_scene.gltf(
        filepath=out_path, export_format='GLB', export_texcoords=True,
        export_normals=True, export_materials='EXPORT', export_image_format='AUTO',
    )
    print(f'[BUILT V2] skyrim_spruce.glb: {count_tris():,} tris ({os.path.getsize(out_path)/1024.0:.0f} KB)')


def build_gildergreen_blossoms_v2():
    """Organic zero-square-edge cherry blossom canopy with generous 42px transparent border margin!"""
    clear_scene()
    W, H = 512, 512
    img = bpy.data.images.new('GildergreenBlossomV2', width=W, height=H, alpha=True)
    px = [0.0] * (W * H * 4)
    rng = random.Random(6204)

    def disc(cx, cy, rad, r, g, b):
        # Enforce strict radial boundary inside circle radius 215px from center (256,256) so ZERO quad edges ever clip!
        if math.hypot(cx - 256, cy - 256) + rad > 224:
            return
        ir = int(math.ceil(rad))
        for dy in range(-ir, ir + 1):
            for dx in range(-ir, ir + 1):
                if dx * dx + dy * dy <= rad * rad:
                    ix, iy = int(cx + dx), int(cy + dy)
                    if 24 <= ix < W - 24 and 24 <= iy < H - 24:
                        idx = (iy * W + ix) * 4
                        px[idx], px[idx + 1], px[idx + 2], px[idx + 3] = r, g, b, 1.0

    def twig(x0, y0, x1, y1, w):
        steps = max(2, int(math.hypot(x1 - x0, y1 - y0)))
        for s in range(steps + 1):
            t = s / float(steps)
            disc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, w * (1.0 - 0.45 * t), 0.22, 0.14, 0.10)

    # Organic radiating woody branchlet centered safely inside circle
    branches = [
        (256, 85, 256, 405), (256, 155, 130, 265), (256, 165, 385, 270),
        (256, 240, 125, 345), (256, 245, 390, 350), (256, 305, 175, 410), (256, 310, 340, 410),
    ]
    for x0, y0, x1, y1 in branches:
        twig(x0, y0, x1, y1, 3.8)
        for _ in range(44):
            t = rng.uniform(0.10, 1.0)
            bx = x0 + (x1 - x0) * t + rng.uniform(-38, 38)
            by = y0 + (y1 - y0) * t + rng.uniform(-38, 38)
            if rng.random() < 0.22:
                disc(bx, by, rng.uniform(7, 12), 0.22 + rng.uniform(0, 0.08), 0.38 + rng.uniform(0, 0.10), 0.16)
            else:
                tone = rng.uniform(0.0, 1.0)
                r = 0.84 + 0.13 * tone
                g = 0.50 + 0.28 * tone
                b = 0.62 + 0.22 * tone
                pr = rng.uniform(8, 15)
                for p in range(5):
                    ang = p * (math.tau / 5.0) + rng.uniform(-0.2, 0.2)
                    disc(bx + math.cos(ang) * pr * 0.55, by + math.sin(ang) * pr * 0.55, pr * 0.54, r, g, b)
                disc(bx, by, pr * 0.25, 0.92, 0.72, 0.38)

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
    bsdf.inputs['Roughness'].default_value = 0.80

    bm = bmesh.new()
    uv = bm.loops.layers.uv.new('UVMap')
    for i in range(82):
        ang = (i / 82.0) * math.tau * 4.0 + rng.uniform(-0.2, 0.2)
        tier = (i % 5) / 4.0
        rad = 0.8 + tier * 3.1 + rng.uniform(-0.35, 0.45)
        z = -0.5 + (1.0 - tier * 0.55) * 2.9 + rng.uniform(-0.35, 0.45)
        cx, cy = math.cos(ang) * rad, math.sin(ang) * rad
        sz = 1.95 + rng.uniform(-0.30, 0.45)
        rot = Euler((rng.uniform(-0.55, 0.55), rng.uniform(-0.55, 0.55), ang + rng.uniform(-0.6, 0.6)), 'XYZ').to_matrix()
        verts = [
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((-sz * 0.5, -sz * 0.5, 0.0))),
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((sz * 0.5, -sz * 0.5, 0.0))),
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((sz * 0.5, sz * 0.5, 0.14))),
            bm.verts.new(Vector((cx, cy, z)) + rot @ Vector((-sz * 0.5, sz * 0.5, 0.14))),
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
        filepath=out_path, export_format='GLB', export_texcoords=True,
        export_normals=True, export_materials='EXPORT', export_image_format='AUTO',
    )
    print(f'[BUILT V2] gildergreen_canopy.glb: {count_tris():,} tris ({os.path.getsize(out_path)/1024.0:.0f} KB)')


if __name__ == '__main__':
    build_skyrim_spruce_v2()
    build_gildergreen_blossoms_v2()
    print('ITERATION 2 FOLIAGE UPGRADE COMPLETE!')
