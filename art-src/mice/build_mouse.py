# Blender script: builds one Periphy mouse style and exports it as a glb for the app.
#
#   In Blender (or through MCP for Blender):  exec(open(r"<repo>/art-src/mice/build_mouse.py").read()); build("ergo")
#   Output: src/renderer/src/components/art/models/mice/assets/<style>.glb (+ <style>.blend next to this script)
#
# Each style is data: a top-view width curve, a side-view height curve and a cross-section flatness curve, in
# millimetres, taken from the published dimensions of each kind of mouse (not from any one product's CAD).
# Parts: button grooves, wheel with lit ring (led_wheel), DPI LED (led_dpi), side buttons, lit logo (led_logo),
# base light strip (led_underglow), optional honeycomb holes with an inner light core (led_back), optional MMO side
# grid backlight (led_left). Object names starting with led_ become lighting zones in the app.
import bpy, bmesh, math, os
from mathutils import Vector, Matrix

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__) if "__file__" in globals() else r"C:\Users\tritri\gg-clone\art-src\mice", "..", ".."))
MM = 0.001

STYLES = {
    # ~124 x 63 x 39 mm: medium, slightly right-leaning, all-rounder
    "classic": dict(length=124, width=[(0, 26), (0.12, 30), (0.3, 30.5), (0.46, 29), (0.68, 32), (0.86, 31), (1, 27)],
                    height=[(0, 17), (0.1, 22), (0.28, 29), (0.45, 35), (0.62, 39), (0.78, 37), (0.9, 30), (1, 21)],
                    topexp=[(0, 3.2), (0.35, 2.8), (0.6, 2.3), (1, 2.2)], apex=[(0, 0), (0.6, -1.5), (1, 0)], logo=True),
    # ~127 x 68 x 44 mm: right-handed ergonomic, tall rear hump, thumb groove left, right flank flares out
    "ergo": dict(length=127, width=[(0, 26), (0.15, 30), (0.35, 31.5), (0.55, 32), (0.72, 34.5), (0.88, 33), (1, 27)],
                 left_scale=[(0, 1.0), (0.3, 0.97), (0.48, 0.86), (0.62, 0.9), (0.8, 0.96), (1, 0.95)],
                 height=[(0, 18), (0.12, 24), (0.3, 32), (0.48, 39.5), (0.64, 44), (0.8, 42), (0.92, 33), (1, 22)],
                 topexp=[(0, 3.0), (0.35, 2.6), (0.6, 2.2), (1, 2.1)], apex=[(0, -1), (0.45, -4), (0.7, -6), (1, -2)], logo=True),
    # ~125 x 63.5 x 40 mm: symmetrical esports shape, low centred hump, side buttons both sides
    "ambi": dict(length=125, width=[(0, 26), (0.12, 30.5), (0.3, 31), (0.48, 29), (0.7, 31.5), (0.86, 31), (1, 27)],
                 height=[(0, 17), (0.1, 22), (0.28, 30), (0.45, 36.5), (0.58, 40), (0.75, 38), (0.9, 30), (1, 21)],
                 topexp=[(0, 3.2), (0.35, 2.8), (0.6, 2.3), (1, 2.2)], both_sides=True, logo=True),
    # ~128 x 66 x 37.5 mm: perforated lightweight shell (see also the hand-tuned honeycomb.blend)
    "honeycomb": dict(length=128, width=[(0, 27), (0.12, 30.5), (0.3, 30.5), (0.46, 29), (0.68, 33), (0.86, 32), (1, 28)],
                      height=[(0, 17), (0.1, 22), (0.28, 28.5), (0.45, 34), (0.62, 37.5), (0.78, 35.5), (0.9, 29), (1, 21)],
                      topexp=[(0, 3.4), (0.35, 3.0), (0.6, 2.4), (1, 2.2)], holes=True),
    # ~119 x 75 x 43 mm: MMO, wide left flank with a 3 x 4 backlit button grid
    "mmo": dict(length=119, width=[(0, 28), (0.15, 33), (0.35, 35.5), (0.55, 36.5), (0.72, 37), (0.88, 34), (1, 28)],
                left_scale=[(0, 1.0), (0.3, 1.04), (0.5, 1.05), (0.75, 1.0), (1, 0.96)],
                height=[(0, 19), (0.12, 25), (0.3, 33), (0.48, 39), (0.64, 43), (0.8, 41), (0.92, 32), (1, 22)],
                topexp=[(0, 3.0), (0.35, 2.6), (0.6, 2.2), (1, 2.1)], apex=[(0, 0), (0.6, -2.5), (1, 0)], mmo=True, side_buttons=0, logo=True),
    # ~112 x 58 x 36 mm: small and low fingertip/claw mouse, steep rear, light strip round the tail
    "fingertip": dict(length=112, width=[(0, 24), (0.12, 27.5), (0.3, 28), (0.48, 27), (0.7, 29.5), (0.86, 29), (1, 25)],
                      height=[(0, 16), (0.1, 21), (0.3, 27), (0.5, 33), (0.66, 36), (0.8, 34), (0.92, 26), (1, 18)],
                      topexp=[(0, 3.2), (0.4, 2.9), (0.7, 2.6), (1, 2.4)], tail_strip=True, tail=0.09),
}


def curve(pts):
    pts = sorted(pts)

    def f(t):
        if t <= pts[0][0]:
            return pts[0][1]
        if t >= pts[-1][0]:
            return pts[-1][1]
        i = 0
        while t > pts[i + 1][0]:
            i += 1
        p0, p1, p2, p3 = pts[max(0, i - 1)], pts[i], pts[i + 1], pts[min(len(pts) - 1, i + 2)]
        u = (t - p1[0]) / (p2[0] - p1[0]); d = p2[0] - p1[0]
        m1 = (p2[1] - p0[1]) / ((p2[0] - p0[0]) or 1) * d
        m2 = (p3[1] - p1[1]) / ((p3[0] - p1[0]) or 1) * d
        u2 = u * u; u3 = u2 * u
        return (2 * u3 - 3 * u2 + 1) * p1[1] + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * p2[1] + (u3 - u2) * m2
    return f


def make_surface(S):
    W, H, TE = curve(S["width"]), curve(S["height"]), curve(S["topexp"])
    LS = curve(S.get("left_scale", [(0, 1), (1, 1)]))
    AP = curve(S.get("apex", [(0, 0), (1, 0)]))
    nose, tail, k = S.get("nose", 0.08), S.get("tail", 0.12), 2.4
    side, lean = S.get("side", 2.6), S.get("lean", 0.22)

    def ends(t):
        a = t / nose if t < nose else 1
        b = (1 - t) / tail if t > 1 - tail else 1
        f = lambda q: (max(0, 1 - (1 - q) ** k)) ** (1 / k)
        return f(a) * f(b)

    def P(t, th):
        e = ends(t); c, s = math.cos(th), math.sin(th)
        w = W(t) * (LS(t) if c < 0 else 1)
        h = H(t)
        y = max(0, s) ** (2 / TE(t))
        x = math.copysign(abs(c) ** (2 / side), c) * w * (1 - lean * y ** 2) + AP(t) * y ** 3
        cz = 0.12 * h
        return Vector((x * e * MM, (t - 0.5) * S["length"] * MM, (cz + (y * h - cz) * e) * MM))

    def N(t, th):
        d = 1e-3
        a = P(min(1, t + d), th) - P(max(0, t - d), th); b = P(t, th + d) - P(t, th - d)
        return a.cross(b).normalized()

    def frame(t, th):
        n = N(t, th)
        tg = (P(min(1, t + 1e-3), th) - P(max(0, t - 1e-3), th)).normalized()
        sd = tg.cross(n).normalized(); tg = n.cross(sd)
        return Matrix((sd, tg, n)).transposed(), n
    return P, N, frame


def mat(name, color, emissive=False, rough=0.5, metal=0.0):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    b.inputs["Base Color"].default_value = (*color, 1); b.inputs["Roughness"].default_value = rough; b.inputs["Metallic"].default_value = metal
    if emissive:
        b.inputs["Emission Color"].default_value = (*color, 1); b.inputs["Emission Strength"].default_value = 5
    return m


def link(name, bm, material, smooth=True):
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    me.materials.append(material)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    return o


def tube(name, pts, radius, material, cyclic=False):
    cu = bpy.data.curves.new(name + "_c", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = radius; cu.bevel_resolution = 2
    sp = cu.splines.new("POLY"); sp.points.add(len(pts) - 1)
    for k, v in enumerate(pts):
        sp.points[k].co = (v.x, v.y, v.z, 1)
    sp.use_cyclic_u = cyclic
    tmp = bpy.data.objects.new(name + "_c", cu); bpy.context.scene.collection.objects.link(tmp)
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp, do_unlink=True); bpy.data.curves.remove(cu)
    old = bpy.data.objects.get(name)
    if old:
        bpy.data.objects.remove(old, do_unlink=True)
    me.name = name; o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    me.materials.append(material)
    for p in me.polygons:
        p.use_smooth = True
    return o


def build(style, export=True, res=(120, 64)):
    S = STYLES[style]
    P, N, frame = make_surface(S)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)
    body = mat("body", (0.03, 0.032, 0.038), rough=0.5)
    groove_m = mat("groove", (0.004, 0.004, 0.006), rough=0.9)
    keycap = mat("keycap", (0.036, 0.038, 0.044), rough=0.38)
    rubber = mat("rubber", (0.012, 0.012, 0.014), rough=0.9)
    L = S["length"] * MM

    # shell
    NT, NTH = res
    bm = bmesh.new(); rows = []
    for i in range(NT + 1):
        u = i / NT; t = 0.5 - 0.5 * math.cos(math.pi * u)
        rows.append([bm.verts.new(P(t, j / NTH * math.pi)) for j in range(NTH + 1)])
    for i in range(NT):
        for j in range(NTH):
            try:
                bm.faces.new((rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]))
            except ValueError:
                pass
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary], sides=0)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    shell = link("shell", bm, body)
    if S.get("holes"):
        so = shell.modifiers.new("wall", "SOLIDIFY"); so.thickness = 0.0016; so.offset = -1; so.use_even_offset = True
        dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(shell.evaluated_get(dg))
        shell.modifiers.remove(so); old = shell.data; shell.data = me; me.name = "shell"; bpy.data.meshes.remove(old)

    BEND, E1, E2, WT = 0.40, 0.30 * math.pi, 0.70 * math.pi, 0.20

    # grooves + wheel slot (one boolean)
    def groove(bm, a, b, width=0.0007, depth=0.0011, steps=60):
        rows = []; d = Vector((0, 1, 0))
        for i in range(steps + 1):
            k = i / steps; t = a[0] + (b[0] - a[0]) * k; th = a[1] + (b[1] - a[1]) * k
            p = P(t, th); _, n = frame(t, th)
            k2 = min(1, (i + 1) / steps); q = P(a[0] + (b[0] - a[0]) * k2, a[1] + (b[1] - a[1]) * k2)
            if (q - p).length > 1e-9:
                d = (q - p).normalized()
            s = d.cross(n).normalized() * width / 2
            rows.append([bm.verts.new(v) for v in (p + s + n * 0.002, p + s - n * depth, p - s - n * depth, p - s + n * 0.002)])
        bm.faces.new(rows[0]); bm.faces.new(list(reversed(rows[-1])))
        for r1, r2 in zip(rows, rows[1:]):
            for k in range(4):
                bm.faces.new((r1[k], r1[(k + 1) % 4], r2[(k + 1) % 4], r2[k]))
    bm = bmesh.new()
    groove(bm, (0.015, math.pi / 2), (BEND - 0.004, math.pi / 2))
    groove(bm, (BEND, E1 - 0.02), (BEND, E2 + 0.02))
    groove(bm, (0.03, E1), (BEND, E1)); groove(bm, (0.03, E2), (BEND, E2))
    p = P(WT, math.pi / 2); Mx, n = frame(WT, math.pi / 2)
    v = [bm.verts.new(p + Mx @ Vector((x, y, z))) for z in (-0.008, 0.004) for y in (-0.0105, 0.0105) for x in (-0.0042, 0.0042)]
    for f in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
        bm.faces.new([v[i] for i in f])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    cutters = [link("grooves", bm, groove_m, smooth=False)]

    # honeycomb holes + inner light core
    if S.get("holes"):
        def th_at_arc(t, targets):
            n = 240; pts = [P(t, i / n * math.pi) for i in range(n + 1)]; acc = [0.0]
            for i in range(n):
                acc.append(acc[-1] + (pts[i + 1] - pts[i]).length)
            mid = acc[n // 2]; out = []
            for s in targets:
                g = mid + s
                if g < 0 or g > acc[-1]:
                    out.append(None); continue
                k = next(i for i in range(n) if acc[i + 1] >= g); out.append((k + (g - acc[k]) / (acc[k + 1] - acc[k])) / n * math.pi)
            return out

        def blocked(t, th, p):
            if p.z < 0.0062 or t < 0.035 or t > 0.97:
                return True
            if t < BEND + 0.03 and (abs(th - math.pi / 2) < 0.05 or abs(th - E1) < 0.045 or abs(th - E2) < 0.045 or abs(t - BEND) < 0.03
                                    or (0.12 < t < 0.30 and abs(th - math.pi / 2) < 0.14)):
                return True
            return 0.22 < t < 0.52 and th > 0.74 * math.pi
        R, PITCH = 0.00205, 0.0058; ROW = PITCH * math.sqrt(3) / 2
        bm = bmesh.new(); row = 0; t = 0.04
        while t < 0.97:
            off = (row % 2) * PITCH / 2
            for th in th_at_arc(t, [off + k * PITCH for k in range(-10, 11)]):
                if th is None:
                    continue
                p = P(t, th)
                if blocked(t, th, p):
                    continue
                Mx, n = frame(t, th); ro = []; ri = []
                for k in range(6):
                    a = k * math.pi / 3 + math.pi / 6; q = Vector((math.cos(a) * R, math.sin(a) * R, 0))
                    ro.append(bm.verts.new(p + Mx @ q + n * 0.0012)); ri.append(bm.verts.new(p + Mx @ q - n * 0.0045))
                bm.faces.new(ro); bm.faces.new(list(reversed(ri)))
                for k in range(6):
                    bm.faces.new((ro[k], ri[k], ri[(k + 1) % 6], ro[(k + 1) % 6]))
            row += 1; t += ROW / L
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        cutters.append(link("hexcut", bm, body, smooth=False))
        bm = bmesh.new(); rows = []
        for i in range(81):
            u = i / 80; t = 0.06 + 0.9 * (0.5 - 0.5 * math.cos(math.pi * u))
            rows.append([bm.verts.new(P(t, 0.08 + j / 40 * (math.pi - 0.16)) - N(t, 0.08 + j / 40 * (math.pi - 0.16)) * 0.0042) for j in range(41)])
        for i in range(80):
            for j in range(40):
                bm.faces.new((rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        for f in bm.faces:
            f.normal_flip()
        link("led_back", bm, mat("led_back", (1, 0.3, 0.45), emissive=True))

    for c in cutters:
        c.hide_set(True); c.hide_render = True
        b = shell.modifiers.new(c.name, "BOOLEAN"); b.operation = "DIFFERENCE"; b.object = c; b.solver = "MANIFOLD"
        try:
            b.material_mode = "TRANSFER"
        except Exception:
            pass

    # wheel + lit ring
    p = P(WT, math.pi / 2); Mx, n = frame(WT, math.pi / 2); c = p - n * 0.0058
    bm = bmesh.new(); bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=40, radius1=0.0101, radius2=0.0101, depth=0.0062)
    w = link("wheel", bm, rubber); w.matrix_world = Matrix.Translation(c) @ (Mx @ Matrix.Rotation(math.pi / 2, 3, "Y")).to_4x4()
    ring = tube("led_wheel", [Vector((0, math.cos(a) * 0.0099, math.sin(a) * 0.0099)) for a in [k / 48 * 2 * math.pi for k in range(48)]], 0.0005,
                mat("led_wheel", (0.2, 1, 0.45), emissive=True), cyclic=True)
    ring.matrix_world = Matrix.Translation(c) @ Mx.to_4x4()
    # DPI button with LED behind the wheel
    dt = WT + 0.11; p = P(dt, math.pi / 2); Mq, nq = frame(dt, math.pi / 2)
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
    for vv in bm.verts:
        vv.co = Vector((vv.co.x * 0.006, vv.co.y * 0.009, vv.co.z * 0.0018))
    dpi = link("dpi", bm, keycap); dpi.matrix_world = Matrix.Translation(p + nq * 0.0004) @ Mq.to_4x4()
    dpi.modifiers.new("bevel", "BEVEL").width = 0.0008
    bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.0011)
    led = link("led_dpi", bm, mat("led_dpi", (1, 1, 1), emissive=True)); led.location = P(dt + 0.05, math.pi / 2) + N(dt + 0.05, math.pi / 2) * 0.0002

    # side buttons (left; both sides for ambidextrous shapes)
    nside = S.get("side_buttons", 2)
    for side_th, tag in ([(0.84 * math.pi, "l")] + ([(0.16 * math.pi, "r")] if S.get("both_sides") else [])):
        for i in range(nside):
            t0 = 0.255 + i * 0.12; t1 = t0 + 0.11; tm = (t0 + t1) / 2
            q = P(tm, side_th); Mq, nq = frame(tm, side_th)
            bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
            for vv in bm.verts:
                vv.co = Vector((vv.co.x * 0.0046, vv.co.y * (t1 - t0) * L * 0.94, vv.co.z * 0.0022))
            o = link(f"side_{tag}{i + 1}", bm, keycap); o.matrix_world = Matrix.Translation(q + nq * 0.0006) @ Mq.to_4x4()
            bv = o.modifiers.new("bevel", "BEVEL"); bv.width = 0.0009; bv.segments = 3

    # MMO grid: 3 x 4 keys on the left flank, backlit
    if S.get("mmo"):
        glow = mat("led_left", (1, 0.8, 0.2), emissive=True)
        for r in range(4):
            for col in range(3):
                t = 0.26 + r * 0.068; th = math.pi * (0.775 + col * 0.06)
                q = P(t, th); Mq, nq = frame(t, th)
                bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1)
                for vv in bm.verts:
                    vv.co = Vector((vv.co.x * 0.0068, vv.co.y * 0.0068, vv.co.z * 0.0022))
                k = link(f"mmo_{r}{col}", bm, keycap); k.matrix_world = Matrix.Translation(q + nq * 0.0011) @ Mq.to_4x4()
                k.modifiers.new("bevel", "BEVEL").width = 0.0009
        bm = bmesh.new(); rows = []
        for i in range(17):
            t = 0.235 + i / 16 * 0.29
            rows.append([bm.verts.new(P(t, math.pi * (0.745 + j / 8 * 0.18)) + N(t, math.pi * (0.745 + j / 8 * 0.18)) * 0.0002) for j in range(9)])
        for i in range(16):
            for j in range(8):
                bm.faces.new((rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        link("led_left", bm, glow)

    # logo on the palm (original mark: two nested chevrons)
    if S.get("logo"):
        lt = 0.74; p = P(lt, math.pi / 2); Mq, nq = frame(lt, math.pi / 2)
        bm = bmesh.new()
        pts = [(-4.2, 3), (0, -1.2), (4.2, 3), (4.2, 0.8), (0, -3.6), (-4.2, 0.8)]
        vs = [bm.verts.new(p + Mq @ Vector((x * MM, y * MM, 0.00025))) for x, y in pts]
        bm.faces.new(vs)
        link("led_logo", bm, mat("led_logo", (1, 0.3, 0.45), emissive=True), smooth=False)

    # tail light strip / base strip
    if S.get("tail_strip"):
        tube("led_back", [P(0.9, math.pi * (0.1 + k / 40 * 0.8)) + N(0.9, math.pi * (0.1 + k / 40 * 0.8)) * 0.0004 for k in range(41)],
             0.0008, mat("led_back", (1, 0.3, 0.45), emissive=True))
    base = [P(i / 120, 0.04) for i in range(121)] + [P(i / 120, math.pi - 0.04) for i in range(120, -1, -1)]
    tube("led_underglow", [Vector((v.x * 1.012, v.y * 1.006, 0.0011)) for v in base], 0.0007, mat("led_underglow", (0.15, 0.45, 1), emissive=True), cyclic=True)

    if export:
        out_dir = os.path.join(REPO, "src", "renderer", "src", "components", "art", "models", "mice", "assets")
        os.makedirs(out_dir, exist_ok=True)
        for o in bpy.data.objects:
            o.select_set(not o.hide_get())
        bpy.context.view_layer.objects.active = shell
        path = os.path.join(out_dir, f"{style}.glb")
        bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True, export_apply=True, export_yup=True, export_texcoords=False)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(REPO, "art-src", "mice", f"{style}.blend"), copy=True)
        return path
