#!/usr/bin/env python3
"""
One-time read-only asset extractor for Tee K.O. (The Jackbox Party Pack 3 -> AwShirt).
Extracts strictly into tee-ko/assets/ using Python 3 stdlib + Pillow + numpy (zero pip installs).
"""
import io
import json
import math
import os
import re
import shutil
import struct
import sys
import zlib
from collections import defaultdict
from pathlib import Path
from PIL import Image

GAME_ROOT = Path(
    os.environ.get(
        "JBPP3_AWSHIRT_DIR",
        "/Users/bobo/Library/Application Support/Steam/steamapps/common/"
        "The Jackbox Party Pack 3/The Jackbox Party Pack 3.app/"
        "Contents/Resources/macos/games/AwShirt",
    )
)
OUT_DIR = Path(__file__).resolve().parent.parent / "assets"

INK_PALETTE = [
    "#000000",
    "#ffffff",
    "#f32938",
    "#f8e655",
    "#44d582",
    "#0046ae",
    "#ff7a1a",
    "#b54cff",
]
INK_INDEX = {c.lower(): i for i, c in enumerate(INK_PALETTE)}

CHARACTER_META = [
    {"id": "catfish",   "name": "Catfish",    "color": "#4A3396", "controllerColor": "#8C66FF", "frame": 10},
    {"id": "cat",       "name": "Cat",        "color": "#4155B1", "controllerColor": "#5E9EF0", "frame": 19},
    {"id": "kappa",     "name": "Kappa",      "color": "#2E657A", "controllerColor": "#00D5FF", "frame": 29},
    {"id": "redDemon",  "name": "Red Demon",  "color": "#35613B", "controllerColor": "#6DCA59", "frame": 39},
    {"id": "hair",      "name": "Hair",       "color": "#73704A", "controllerColor": "#E0DB99", "frame": 49},
    {"id": "fire",      "name": "Fire",       "color": "#785730", "controllerColor": "#E09C4A", "frame": 59},
    {"id": "crow",      "name": "Crow",       "color": "#8A4545", "controllerColor": "#F26E6F", "frame": 69},
    {"id": "blueDemon", "name": "Blue Demon", "color": "#6E416B", "controllerColor": "#E37CE5", "frame": 79},
    {"id": "fox",       "name": "Fox",        "color": "#63806C", "controllerColor": "#95B798", "frame": 89},
    {"id": "bun",       "name": "Bun",        "color": "#664546", "controllerColor": "#9D6F72", "frame": 99},
    {"id": "raccoon",   "name": "Raccoon",    "color": "#498C9E", "controllerColor": "#74BDDC", "frame": 109},
    {"id": "dog",       "name": "Dog",        "color": "#5C5873", "controllerColor": "#B8A9FF", "frame": 119},
    {"id": "snake",     "name": "Snake",      "color": "#3D6E52", "controllerColor": "#7CE8A6", "frame": 130},
    {"id": "monkey",    "name": "Monkey",     "color": "#875638", "controllerColor": "#F4A261", "frame": 140},
    {"id": "umbrella",  "name": "Umbrella",   "color": "#7A3B5E", "controllerColor": "#FF85B3", "frame": 149},
    {"id": "baku",      "name": "Baku",       "color": "#3B5E7A", "controllerColor": "#72C8FF", "frame": 158},
]


# ---------------------------------------------------------------------------
# BitReader & SWF Low-Level Parser
# ---------------------------------------------------------------------------
class BitReader:
    def __init__(self, data: bytes, pos: int = 0):
        self.data = data
        self.byte_pos = pos
        self.bit_buf = 0
        self.bit_cnt = 0

    def align(self):
        self.bit_buf = 0
        self.bit_cnt = 0

    def read_ub(self, n: int) -> int:
        if n == 0:
            return 0
        while self.bit_cnt < n:
            if self.byte_pos < len(self.data):
                self.bit_buf = (self.bit_buf << 8) | self.data[self.byte_pos]
                self.byte_pos += 1
            else:
                self.bit_buf <<= 8
            self.bit_cnt += 8
        self.bit_cnt -= n
        return (self.bit_buf >> self.bit_cnt) & ((1 << n) - 1)

    def read_sb(self, n: int) -> int:
        if n == 0:
            return 0
        v = self.read_ub(n)
        if v & (1 << (n - 1)):
            v -= 1 << n
        return v

    def read_fb(self, n: int) -> float:
        return self.read_sb(n) / 65536.0

    def read_u8(self) -> int:
        self.align()
        v = self.data[self.byte_pos]
        self.byte_pos += 1
        return v

    def read_u16(self) -> int:
        self.align()
        v = struct.unpack_from("<H", self.data, self.byte_pos)[0]
        self.byte_pos += 2
        return v

    def read_s16(self) -> int:
        self.align()
        v = struct.unpack_from("<h", self.data, self.byte_pos)[0]
        self.byte_pos += 2
        return v

    def read_u32(self) -> int:
        self.align()
        v = struct.unpack_from("<I", self.data, self.byte_pos)[0]
        self.byte_pos += 4
        return v

    def read_rect(self):
        self.align()
        nb = self.read_ub(5)
        xmin = self.read_sb(nb)
        xmax = self.read_sb(nb)
        ymin = self.read_sb(nb)
        ymax = self.read_sb(nb)
        self.align()
        return (xmin, xmax, ymin, ymax)

    def read_matrix(self):
        self.align()
        sx = sy = 1.0
        r0 = r1 = 0.0
        if self.read_ub(1):
            nb = self.read_ub(5)
            sx = self.read_fb(nb)
            sy = self.read_fb(nb)
        if self.read_ub(1):
            nb = self.read_ub(5)
            r0 = self.read_fb(nb)
            r1 = self.read_fb(nb)
        nb = self.read_ub(5)
        tx = self.read_sb(nb) / 20.0
        ty = self.read_sb(nb) / 20.0
        self.align()
        return (sx, r0, r1, sy, tx, ty)


def load_swf_tags(path: Path):
    raw = path.read_bytes()
    body = zlib.decompress(raw[8:]) if raw[:3] == b"CWS" else raw[8:]
    br = BitReader(body, 0)
    rect = br.read_rect()
    _fps = br.read_u16()
    _frames = br.read_u16()
    pos = br.byte_pos
    tags = []
    while pos + 2 <= len(body):
        tc = struct.unpack_from("<H", body, pos)[0]
        pos += 2
        t = tc >> 6
        l = tc & 0x3F
        if l == 0x3F:
            l = struct.unpack_from("<I", body, pos)[0]
            pos += 4
        data = body[pos : pos + l]
        pos += l
        tags.append((t, data))
        if t == 0:
            break
    return rect, tags


# ---------------------------------------------------------------------------
# SWF DefineShape(1/2/3/4) -> Clean SVG Exporter
# ---------------------------------------------------------------------------
def _read_rgb(br: BitReader, with_alpha: bool):
    r = br.read_u8()
    g = br.read_u8()
    b = br.read_u8()
    a = br.read_u8() / 255.0 if with_alpha else 1.0
    return (r, g, b, a)


def _read_fill_styles_one(br: BitReader):
    ftype = br.read_u8()
    if ftype == 0x00:
        r, g, b, a = _read_rgb(br, True)
        return {"type": "solid", "color": f"#{r:02x}{g:02x}{b:02x}", "alpha": a}
    if ftype in (0x10, 0x12, 0x13):
        br.read_matrix()
        br.align()
        gcnt = br.read_u8() & 0x0F
        first_c, first_a = "#000000", 1.0
        for i in range(gcnt):
            _r = br.read_u8()
            r, g, b, a = _read_rgb(br, True)
            if i == 0:
                first_c, first_a = f"#{r:02x}{g:02x}{b:02x}", a
        if ftype == 0x13:
            br.read_s16()
        return {"type": "solid", "color": first_c, "alpha": first_a}
    if ftype in (0x40, 0x41, 0x42, 0x43):
        br.read_u16()
        br.read_matrix()
    return {"type": "solid", "color": "#000000", "alpha": 1.0}


def _read_fill_styles(br: BitReader, shape_ver: int):
    cnt = br.read_u8()
    if cnt == 0xFF and shape_ver >= 2:
        cnt = br.read_u16()
    with_alpha = shape_ver >= 3
    fills = []
    for _ in range(cnt):
        ftype = br.read_u8()
        if ftype == 0x00:
            r, g, b, a = _read_rgb(br, with_alpha)
            fills.append({"type": "solid", "color": f"#{r:02x}{g:02x}{b:02x}", "alpha": a})
        elif ftype in (0x10, 0x12, 0x13):
            mat = br.read_matrix()
            br.align()
            num_g = br.read_u8()
            gcnt = num_g & 0x0F
            stops = []
            for _ in range(gcnt):
                ratio = br.read_u8() / 255.0
                r, g, b, a = _read_rgb(br, with_alpha)
                stops.append((ratio, f"#{r:02x}{g:02x}{b:02x}", a))
            if ftype == 0x13:
                _focal = br.read_s16()
            fills.append({"type": "gradient", "gtype": ftype, "matrix": mat, "stops": stops})
        elif ftype in (0x40, 0x41, 0x42, 0x43):
            cid = br.read_u16()
            mat = br.read_matrix()
            fills.append({"type": "bitmap", "cid": cid, "matrix": mat})
        else:
            fills.append({"type": "solid", "color": "#888888", "alpha": 1.0})
    return fills


def _read_line_styles(br: BitReader, shape_ver: int):
    cnt = br.read_u8()
    if cnt == 0xFF and shape_ver >= 2:
        cnt = br.read_u16()
    with_alpha = shape_ver >= 3
    lines = []
    for _ in range(cnt):
        width = br.read_u16() / 20.0
        if shape_ver == 4:
            flags1 = br.read_u8()
            flags2 = br.read_u8()
            has_fill = bool(flags2 & 0x08)
            join_style = (flags1 >> 4) & 0x03
            if join_style == 2:
                _miter = br.read_u16()
            if has_fill:
                sub = _read_fill_styles_one(br)
                color = sub.get("color", "#000000")
                alpha = sub.get("alpha", 1.0)
            else:
                r, g, b, alpha = _read_rgb(br, True)
                color = f"#{r:02x}{g:02x}{b:02x}"
        else:
            r, g, b, alpha = _read_rgb(br, with_alpha)
            color = f"#{r:02x}{g:02x}{b:02x}"
        lines.append({"width": max(width, 0.5), "color": color, "alpha": alpha})
    return lines


def parse_define_shape(tag_type: int, data: bytes):
    shape_ver = {2: 1, 22: 2, 32: 3, 83: 4}[tag_type]
    br = BitReader(data, 0)
    cid = br.read_u16()
    bounds = br.read_rect()
    if shape_ver == 4:
        _edge_bounds = br.read_rect()
        _flags = br.read_u8()
    fills = _read_fill_styles(br, shape_ver)
    lines = _read_line_styles(br, shape_ver)
    br.align()
    n_fill_bits = br.read_ub(4)
    n_line_bits = br.read_ub(4)

    layers = []
    cur_fill_edges = defaultdict(list)
    cur_line_edges = defaultdict(list)

    x, y = 0, 0
    f0 = f1 = ls = 0

    def flush_layer():
        nonlocal cur_fill_edges, cur_line_edges
        if cur_fill_edges or cur_line_edges:
            layers.append((fills, lines, cur_fill_edges, cur_line_edges))
            cur_fill_edges = defaultdict(list)
            cur_line_edges = defaultdict(list)

    while True:
        type_flag = br.read_ub(1)
        if type_flag == 0:
            state_new = br.read_ub(1)
            state_ls = br.read_ub(1)
            state_f1 = br.read_ub(1)
            state_f0 = br.read_ub(1)
            state_mv = br.read_ub(1)
            if not (state_new or state_ls or state_f1 or state_f0 or state_mv):
                break
            if state_mv:
                mb = br.read_ub(5)
                x = br.read_sb(mb)
                y = br.read_sb(mb)
            if state_f0:
                f0 = br.read_ub(n_fill_bits)
            if state_f1:
                f1 = br.read_ub(n_fill_bits)
            if state_ls:
                ls = br.read_ub(n_line_bits)
            if state_new:
                flush_layer()
                br.align()
                fills = _read_fill_styles(br, shape_ver)
                lines = _read_line_styles(br, shape_ver)
                br.align()
                n_fill_bits = br.read_ub(4)
                n_line_bits = br.read_ub(4)
                f0 = f1 = ls = 0
        else:
            straight = br.read_ub(1)
            nb = br.read_ub(4) + 2
            p0 = (x, y)
            if straight:
                gen = br.read_ub(1)
                if gen:
                    dx = br.read_sb(nb)
                    dy = br.read_sb(nb)
                else:
                    vert = br.read_ub(1)
                    dx = 0 if vert else br.read_sb(nb)
                    dy = br.read_sb(nb) if vert else 0
                x += dx
                y += dy
                p1 = (x, y)
                ctrl = None
            else:
                cx = x + br.read_sb(nb)
                cy = y + br.read_sb(nb)
                x = cx + br.read_sb(nb)
                y = cy + br.read_sb(nb)
                ctrl = (cx, cy)
                p1 = (x, y)
            if p0 != p1 or ctrl is not None:
                if f1 > 0:
                    cur_fill_edges[f1].append((p0, ctrl, p1))
                if f0 > 0:
                    cur_fill_edges[f0].append((p1, ctrl, p0))
                if ls > 0:
                    cur_line_edges[ls].append((p0, ctrl, p1))

    flush_layer()
    return {"id": cid, "bounds": bounds, "layers": layers}


def stitch_edges_to_svg_d(edges):
    adj = defaultdict(list)
    for idx, (p0, ctrl, p1) in enumerate(edges):
        adj[p0].append(idx)
    used = [False] * len(edges)
    parts = []
    for i, (p0, ctrl, p1) in enumerate(edges):
        if used[i]:
            continue
        used[i] = True
        chain = [(p0, ctrl, p1)]
        cur = p1
        while True:
            nxt_list = adj.get(cur)
            found = None
            if nxt_list:
                while nxt_list:
                    cand = nxt_list.pop()
                    if not used[cand]:
                        found = cand
                        break
            if found is None:
                break
            used[found] = True
            e = edges[found]
            chain.append(e)
            cur = e[2]
            if cur == chain[0][0]:
                break
        sx, sy = chain[0][0]
        parts.append(f"M{sx/20:.2f},{sy/20:.2f}")
        for _, c, (ex, ey) in chain:
            if c is None:
                parts.append(f"L{ex/20:.2f},{ey/20:.2f}")
            else:
                parts.append(f"Q{c[0]/20:.2f},{c[1]/20:.2f} {ex/20:.2f},{ey/20:.2f}")
        if cur == chain[0][0]:
            parts.append("Z")
    return "".join(parts)


def shape_to_svg_elements(shape, gid_prefix="g", override_solid_fill=None):
    defs = []
    elems = []
    g_counter = 0
    for fills, lines, fill_edges, line_edges in shape["layers"]:
        for fidx in sorted(fill_edges.keys()):
            if fidx - 1 >= len(fills):
                continue
            fs = fills[fidx - 1]
            d = stitch_edges_to_svg_d(fill_edges[fidx])
            if not d:
                continue
            if override_solid_fill is not None:
                elems.append(f'<path d="{d}" fill="{override_solid_fill}" fill-rule="evenodd"/>')
                continue
            if fs["type"] == "solid":
                op = f' fill-opacity="{fs["alpha"]:.3f}"' if fs["alpha"] < 0.999 else ""
                elems.append(f'<path d="{d}" fill="{fs["color"]}"{op} fill-rule="evenodd"/>')
            elif fs["type"] == "gradient" and fs["stops"]:
                g_counter += 1
                gid = f"{gid_prefix}_grad_{g_counter}"
                sx, r0, r1, sy, tx, ty = fs["matrix"]
                mstr = f"matrix({sx:.4f} {r0:.4f} {r1:.4f} {sy:.4f} {tx:.2f} {ty:.2f})"
                st_xml = "".join(
                    f'<stop offset="{r*100:.1f}%" stop-color="{c}" stop-opacity="{a:.3f}"/>'
                    for r, c, a in fs["stops"]
                )
                if fs["gtype"] == 0x10:
                    defs.append(
                        f'<linearGradient id="{gid}" gradientUnits="userSpaceOnUse" '
                        f'x1="-819.2" y1="0" x2="819.2" y2="0" gradientTransform="{mstr}">{st_xml}</linearGradient>'
                    )
                else:
                    defs.append(
                        f'<radialGradient id="{gid}" gradientUnits="userSpaceOnUse" '
                        f'cx="0" cy="0" r="819.2" gradientTransform="{mstr}">{st_xml}</radialGradient>'
                    )
                elems.append(f'<path d="{d}" fill="url(#{gid})" fill-rule="evenodd"/>')
        for lidx in sorted(line_edges.keys()):
            if lidx - 1 >= len(lines):
                continue
            ls = lines[lidx - 1]
            d = stitch_edges_to_svg_d(line_edges[lidx])
            if not d:
                continue
            op = f' stroke-opacity="{ls["alpha"]:.3f}"' if ls["alpha"] < 0.999 else ""
            elems.append(
                f'<path d="{d}" fill="none" stroke="{ls["color"]}" '
                f'stroke-width="{ls["width"]:.2f}" stroke-linecap="round" stroke-linejoin="round"{op}/>'
            )
    return defs, elems


def parse_swf_library(path: Path):
    rect, tags = load_swf_tags(path)
    shapes = {}
    sprites = {}
    bitmaps = {}
    for t, data in tags:
        if t in (2, 22, 32, 83):
            sh = parse_define_shape(t, data)
            shapes[sh["id"]] = sh
        elif t == 39:
            sid = struct.unpack_from("<H", data, 0)[0]
            sprites[sid] = data[4:]
        elif t in (20, 36, 21, 35):
            cid = struct.unpack_from("<H", data, 0)[0]
            bitmaps[cid] = (t, data)
    return rect, tags, shapes, sprites, bitmaps


def resolve_sprite_frame(sprite_bytes: bytes, target_frame: int = 1):
    pos = 0
    frame = 1
    active = {}
    while pos + 2 <= len(sprite_bytes):
        tc = struct.unpack_from("<H", sprite_bytes, pos)[0]
        pos += 2
        t = tc >> 6
        l = tc & 0x3F
        if l == 0x3F:
            l = struct.unpack_from("<I", sprite_bytes, pos)[0]
            pos += 4
        sd = sprite_bytes[pos : pos + l]
        pos += l
        if t in (26, 70):
            br = BitReader(sd, 0)
            fl1 = br.read_u8()
            fl2 = br.read_u8() if t == 70 else 0
            depth = br.read_u16()
            if t == 70 and (fl2 & 0x10):
                while br.read_u8() != 0:
                    pass
            prev_cid, prev_mat = active.get(depth, (None, (1, 0, 0, 1, 0, 0)))
            cid = br.read_u16() if (fl1 & 0x02) else prev_cid
            mat = br.read_matrix() if (fl1 & 0x04) else prev_mat
            if cid is not None:
                active[depth] = (cid, mat)
        elif t == 28:
            depth = struct.unpack_from("<H", sd, 0)[0]
            active.pop(depth, None)
        elif t == 1:
            if frame >= target_frame:
                break
            frame += 1
        elif t == 0:
            break
    return [(d, active[d][0], active[d][1]) for d in sorted(active.keys())]


def mat_mul(a, b):
    a0, a1, a2, a3, a4, a5 = a
    b0, b1, b2, b3, b4, b5 = b
    return (
        a0 * b0 + a2 * b1,
        a1 * b0 + a3 * b1,
        a0 * b2 + a2 * b3,
        a1 * b2 + a3 * b3,
        a0 * b4 + a2 * b5 + a4,
        a1 * b4 + a3 * b5 + a5,
    )


def mat_apply(m, x, y):
    return (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])


def export_character_to_svg(cid: int, shapes, sprites, frame=1, override_fill=None, gid_prefix="c"):
    defs = []
    elems = []
    bbox = [1e9, 1e9, -1e9, -1e9]

    def expand(x, y):
        bbox[0] = min(bbox[0], x)
        bbox[1] = min(bbox[1], y)
        bbox[2] = max(bbox[2], x)
        bbox[3] = max(bbox[3], y)

    def walk(curr_id, cur_mat, cur_frame=1, depth=0):
        if depth > 8:
            return
        if curr_id in shapes:
            sh = shapes[curr_id]
            d_list, e_list = shape_to_svg_elements(
                sh, gid_prefix=f"{gid_prefix}_{curr_id}_{len(elems)}", override_solid_fill=override_fill
            )
            defs.extend(d_list)
            sx, r0, r1, sy, tx, ty = cur_mat
            if (sx, r0, r1, sy, tx, ty) != (1, 0, 0, 1, 0, 0):
                elems.append(
                    f'<g transform="matrix({sx:.4f} {r0:.4f} {r1:.4f} {sy:.4f} {tx:.2f} {ty:.2f})">'
                    + "".join(e_list)
                    + "</g>"
                )
            else:
                elems.extend(e_list)
            xmin, xmax, ymin, ymax = [v / 20.0 for v in sh["bounds"]]
            for px, py in ((xmin, ymin), (xmax, ymin), (xmin, ymax), (xmax, ymax)):
                txp, typ = mat_apply(cur_mat, px, py)
                expand(txp, typ)
        elif curr_id in sprites:
            placed = resolve_sprite_frame(sprites[curr_id], cur_frame)
            for _, child_id, child_mat in placed:
                walk(child_id, mat_mul(cur_mat, child_mat), 1, depth + 1)

    walk(cid, (1, 0, 0, 1, 0, 0), frame, 0)
    if bbox[0] > bbox[2]:
        bbox = [0, 0, 100, 100]
    pad = 4.0
    vx = bbox[0] - pad
    vy = bbox[1] - pad
    vw = (bbox[2] - bbox[0]) + pad * 2
    vh = (bbox[3] - bbox[1]) + pad * 2
    defs_xml = f"<defs>{''.join(defs)}</defs>" if defs else ""
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vx:.2f} {vy:.2f} {vw:.2f} {vh:.2f}">'
        f"{defs_xml}{''.join(elems)}</svg>"
    )
    return svg, (vx, vy, vw, vh)


# ---------------------------------------------------------------------------
# SWF DefineFont3 -> Valid TrueType (.ttf) SFNT Compiler (Pure Python)
# ---------------------------------------------------------------------------
def _parse_font3_glyph_contours(br: BitReader):
    br.align()
    n_fill_bits = br.read_ub(4)
    n_line_bits = br.read_ub(4)
    edges = []
    x = y = 0
    f0 = f1 = 0
    while True:
        tf = br.read_ub(1)
        if tf == 0:
            s_new = br.read_ub(1)
            s_ls = br.read_ub(1)
            s_f1 = br.read_ub(1)
            s_f0 = br.read_ub(1)
            s_mv = br.read_ub(1)
            if not (s_new or s_ls or s_f1 or s_f0 or s_mv):
                break
            if s_mv:
                mb = br.read_ub(5)
                x = br.read_sb(mb)
                y = br.read_sb(mb)
            if s_f0:
                f0 = br.read_ub(n_fill_bits)
            if s_f1:
                f1 = br.read_ub(n_fill_bits)
            if s_ls:
                br.read_ub(n_line_bits)
            if s_new:
                break
        else:
            straight = br.read_ub(1)
            nb = br.read_ub(4) + 2
            p0 = (x, y)
            if straight:
                gen = br.read_ub(1)
                if gen:
                    dx = br.read_sb(nb)
                    dy = br.read_sb(nb)
                else:
                    vert = br.read_ub(1)
                    dx = 0 if vert else br.read_sb(nb)
                    dy = br.read_sb(nb) if vert else 0
                x += dx
                y += dy
                ctrl = None
                p1 = (x, y)
            else:
                cx = x + br.read_sb(nb)
                cy = y + br.read_sb(nb)
                x = cx + br.read_sb(nb)
                y = cy + br.read_sb(nb)
                ctrl = (cx, cy)
                p1 = (x, y)
            if p0 != p1 or ctrl is not None:
                if f1 > 0:
                    edges.append((p0, ctrl, p1))
                elif f0 > 0:
                    edges.append((p1, ctrl, p0))

    adj = defaultdict(list)
    for i, (p0, _, _) in enumerate(edges):
        adj[p0].append(i)
    used = [False] * len(edges)
    contours = []
    for i, e in enumerate(edges):
        if used[i]:
            continue
        used[i] = True
        chain = [e]
        cur = e[2]
        while cur != chain[0][0]:
            lst = adj.get(cur)
            nxt = None
            if lst:
                while lst:
                    c = lst.pop()
                    if not used[c]:
                        nxt = c
                        break
            if nxt is None:
                break
            used[nxt] = True
            chain.append(edges[nxt])
            cur = edges[nxt][2]
        pts = []
        for p0, ctrl, p1 in chain:
            pts.append((int(round(p0[0] / 20.0)), int(round(-p0[1] / 20.0)), True))
            if ctrl is not None:
                pts.append((int(round(ctrl[0] / 20.0)), int(round(-ctrl[1] / 20.0)), False))
        cleaned = []
        for pt in pts:
            if not cleaned or (pt[0] != cleaned[-1][0] or pt[1] != cleaned[-1][1]):
                cleaned.append(pt)
        if len(cleaned) >= 3:
            contours.append(cleaned)
    return contours


def _ttf_checksum(buf: bytes) -> int:
    pad = (4 - (len(buf) % 4)) % 4
    b = buf + b"\x00" * pad
    total = 0
    for i in range(0, len(b), 4):
        total = (total + struct.unpack_from(">I", b, i)[0]) & 0xFFFFFFFF
    return total


def compile_define_font3_to_ttf(data: bytes, family_name: str, style_name: str = "Regular") -> bytes:
    br = BitReader(data, 0)
    _fid = br.read_u16()
    flags = br.read_u8()
    has_layout = bool(flags & 0x80)
    wide_offsets = bool(flags & 0x08)
    wide_codes = bool(flags & 0x04)
    _lang = br.read_u8()
    nlen = br.read_u8()
    br.byte_pos += nlen
    num_glyphs = br.read_u16()
    offset_table_start = br.byte_pos
    offsets = [br.read_u32() if wide_offsets else br.read_u16() for _ in range(num_glyphs)]
    code_table_offset = br.read_u32() if wide_offsets else br.read_u16()

    glyph_contours = []
    for off in offsets:
        gbr = BitReader(data, offset_table_start + off)
        glyph_contours.append(_parse_font3_glyph_contours(gbr))

    br.byte_pos = offset_table_start + code_table_offset
    codes = [br.read_u16() if wide_codes else br.read_u8() for _ in range(num_glyphs)]

    ascent, descent, leading = 860, -180, 0
    advances = [540] * num_glyphs
    if has_layout and br.byte_pos + 6 <= len(data):
        ascent = int(round(br.read_s16() / 20.0))
        descent = -abs(int(round(br.read_s16() / 20.0)))
        leading = int(round(br.read_s16() / 20.0))
        advances = [max(0, int(round(br.read_s16() / 20.0))) for _ in range(num_glyphs)]

    all_contours = [[]] + glyph_contours
    all_advances = [500] + advances
    code_to_gid = {}
    for idx, ch in enumerate(codes):
        if 0 < ch <= 0xFFFF and ch not in code_to_gid:
            code_to_gid[ch] = idx + 1

    glyf_chunks = []
    loca_offsets = []
    lsbs = []
    max_pts = 0
    max_cnts = 0
    g_xmin, g_ymin, g_xmax, g_ymax = 0, descent, 500, ascent

    for contours in all_contours:
        loca_offsets.append(sum(len(c) for c in glyf_chunks))
        if not contours:
            lsbs.append(0)
            continue
        xs = [p[0] for c in contours for p in c]
        ys = [p[1] for c in contours for p in c]
        xmin, xmax, ymin, ymax = min(xs), max(xs), min(ys), max(ys)
        g_xmin, g_xmax = min(g_xmin, xmin), max(g_xmax, xmax)
        g_ymin, g_ymax = min(g_ymin, ymin), max(g_ymax, ymax)
        lsbs.append(xmin)

        end_pts = []
        flat = []
        for c in contours:
            flat.extend(c)
            end_pts.append(len(flat) - 1)
        max_pts = max(max_pts, len(flat))
        max_cnts = max(max_cnts, len(contours))

        out = bytearray()
        out += struct.pack(">hhhhh", len(contours), xmin, ymin, xmax, ymax)
        for ep in end_pts:
            out += struct.pack(">H", ep)
        out += struct.pack(">H", 0)

        flags_arr = bytearray()
        x_bytes = bytearray()
        y_bytes = bytearray()
        px = py = 0
        for x, y, on_curve in flat:
            dx, dy = x - px, y - py
            px, py = x, y
            fl = 0x01 if on_curve else 0x00
            if dx == 0:
                fl |= 0x10
            elif -255 <= dx <= 255:
                fl |= 0x02 | (0x10 if dx > 0 else 0x00)
                x_bytes.append(abs(dx))
            else:
                x_bytes += struct.pack(">h", dx)
            if dy == 0:
                fl |= 0x20
            elif -255 <= dy <= 255:
                fl |= 0x04 | (0x20 if dy > 0 else 0x00)
                y_bytes.append(abs(dy))
            else:
                y_bytes += struct.pack(">h", dy)
            flags_arr.append(fl)

        out += flags_arr + x_bytes + y_bytes
        while len(out) % 4 != 0:
            out.append(0)
        glyf_chunks.append(bytes(out))

    loca_offsets.append(sum(len(c) for c in glyf_chunks))
    glyf_tbl = b"".join(glyf_chunks)
    loca_tbl = b"".join(struct.pack(">I", o) for o in loca_offsets)

    total_glyphs = len(all_contours)
    upem = 1024

    sorted_codes = sorted(code_to_gid.keys())
    segs = []
    if sorted_codes:
        s = e = sorted_codes[0]
        for ch in sorted_codes[1:]:
            if ch == e + 1 and (code_to_gid[ch] - ch) == (code_to_gid[e] - e):
                e = ch
            else:
                segs.append((s, e, (code_to_gid[s] - s) & 0xFFFF))
                s = e = ch
        segs.append((s, e, (code_to_gid[s] - s) & 0xFFFF))
    segs.append((0xFFFF, 0xFFFF, 1))
    seg_cnt = len(segs)
    seg_cnt_x2 = seg_cnt * 2
    search_range = 2 * (1 << int(math.floor(math.log2(seg_cnt))))
    entry_sel = int(math.floor(math.log2(seg_cnt)))
    range_shift = seg_cnt_x2 - search_range

    sub = bytearray()
    sub += struct.pack(">HHHHHHH", 4, 16 + seg_cnt * 8, 0, seg_cnt_x2, search_range, entry_sel, range_shift)
    for _, e, _ in segs:
        sub += struct.pack(">H", e)
    sub += struct.pack(">H", 0)
    for s, _, _ in segs:
        sub += struct.pack(">H", s)
    for _, _, d in segs:
        sub += struct.pack(">H", d)
    for _ in segs:
        sub += struct.pack(">H", 0)

    cmap_tbl = struct.pack(">HH", 0, 2)
    cmap_tbl += struct.pack(">HHI", 0, 3, 20)
    cmap_tbl += struct.pack(">HHI", 3, 1, 20)
    cmap_tbl += bytes(sub)

    hmtx_tbl = b"".join(struct.pack(">Hh", adv, lsb) for adv, lsb in zip(all_advances, lsbs))
    max_adv = max(all_advances) if all_advances else 500

    head_tbl = bytearray(
        struct.pack(
            ">IIIIHHqqhhhhHHhhh",
            0x00010000, 0x00010000, 0, 0x5F0F3CF5, 0x000B, upem,
            0, 0, g_xmin, g_ymin, g_xmax, g_ymax,
            1 if "Bold" in style_name else 0, 8, 2, 1, 0,
        )
    )
    hhea_tbl = struct.pack(
        ">IhhhHhhhhhhhhhhhH",
        0x00010000, ascent, descent, leading, max_adv,
        0, 0, g_xmax, 1, 0, 0, 0, 0, 0, 0, 0, total_glyphs,
    )
    maxp_tbl = struct.pack(
        ">IHHHHHHHHHHHHHH",
        0x00010000, total_glyphs, max_pts, max_cnts, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
    )
    weight = 700 if "Bold" in style_name else 400
    fs_sel = 0x0020 if "Bold" in style_name else 0x0040
    os2_tbl = struct.pack(
        ">HhHHh10h10B4I4sHHHhhhHHIIhhHHH",
        4, 500, weight, 5, 0,
        650, 600, 0, 140, 650, 600, 0, 480, 50, 260,
        2, 0, 6, 3, 0, 0, 0, 0, 0, 0,
        1, 0, 0, 0, b"JBG ", fs_sel, 32, max(sorted_codes) if sorted_codes else 126,
        ascent, descent, leading, max(0, ascent), abs(descent),
        1, 0, 500, 700, 0, 32, 1,
    )
    post_tbl = struct.pack(">IIhhIIIII", 0x00030000, 0, -100, 50, 0, 0, 0, 0, 0)

    ps_name = f"{family_name.replace(' ', '')}-{style_name}"
    name_entries = [
        (1, family_name),
        (2, style_name),
        (3, f"{ps_name};Extracted"),
        (4, f"{family_name} {style_name}"),
        (5, "Version 1.0"),
        (6, ps_name),
    ]
    str_blob = bytearray()
    recs = bytearray()
    for nid, val in name_entries:
        enc = val.encode("utf-16-be")
        recs += struct.pack(">HHHHHH", 3, 1, 0x0409, nid, len(enc), len(str_blob))
        str_blob += enc
    name_tbl = struct.pack(">HHH", 0, len(name_entries), 6 + len(recs)) + bytes(recs) + bytes(str_blob)

    tables = {
        b"OS/2": os2_tbl,
        b"cmap": cmap_tbl,
        b"glyf": glyf_tbl,
        b"head": bytes(head_tbl),
        b"hhea": hhea_tbl,
        b"hmtx": hmtx_tbl,
        b"loca": loca_tbl,
        b"maxp": maxp_tbl,
        b"name": name_tbl,
        b"post": post_tbl,
    }
    nt = len(tables)
    sr = 16 * (1 << int(math.floor(math.log2(nt))))
    es = int(math.floor(math.log2(nt)))
    rs = nt * 16 - sr
    header = struct.pack(">IHHHH", 0x00010000, nt, sr, es, rs)

    offset = 12 + nt * 16
    directory = bytearray()
    body = bytearray()
    head_off = 0
    for tag in sorted(tables.keys()):
        raw = tables[tag]
        if tag == b"head":
            head_off = offset
        cs = _ttf_checksum(raw)
        directory += struct.pack(">4sIII", tag, cs, offset, len(raw))
        body += raw
        pad = (4 - (len(raw) % 4)) % 4
        body += b"\x00" * pad
        offset += len(raw) + pad

    font = bytearray(header + directory + body)
    adj = (0xB1B0AFBA - _ttf_checksum(bytes(font))) & 0xFFFFFFFF
    struct.pack_into(">I", font, head_off + 8, adj)
    return bytes(font)


# ---------------------------------------------------------------------------
# Bitmap Extraction
# ---------------------------------------------------------------------------
def decode_swf_bitmap(tag_type: int, data: bytes):
    if tag_type in (20, 36):
        fmt = data[2]
        w, h = struct.unpack_from("<HH", data, 3)
        if fmt == 5:
            raw = zlib.decompress(data[7:])
            import numpy as np
            arr = np.frombuffer(raw, dtype=np.uint8).reshape((h, w, 4))
            a, r, g, b = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2], arr[:, :, 3]
            if tag_type == 36:
                return Image.fromarray(np.stack([r, g, b, a], axis=-1), "RGBA")
            return Image.fromarray(np.stack([r, g, b], axis=-1), "RGB")
    elif tag_type == 35:
        alpha_off = struct.unpack_from("<I", data, 2)[0]
        jbytes = data[6 : 6 + alpha_off]
        if jbytes[:4] == b"\xff\xd9\xff\xd8":
            jbytes = jbytes[4:]
        return Image.open(io.BytesIO(jbytes)).convert("RGB")
    return None


# ---------------------------------------------------------------------------
# Compact Vector Stroke Codec
# ---------------------------------------------------------------------------
def compact_drawing(raw_lines, min_dist_sq=9, max_points=1800):
    out = []
    pts_total = 0
    for ln in raw_lines:
        c = (ln.get("color") or "#000000").lower()
        if c == "#000":
            c = "#000000"
        cidx = INK_INDEX.get(c, 0)
        thick = max(2, min(24, int(round(ln.get("thickness", 10)))))
        pts = ln.get("points") or []
        if not pts:
            continue
        stroke = [cidx, thick]
        lx = ly = None
        for p in pts:
            if pts_total >= max_points:
                break
            x = max(0, min(320, int(round(p["x"]))))
            y = max(0, min(320, int(round(p["y"]))))
            if lx is None or (x - lx) ** 2 + (y - ly) ** 2 >= min_dist_sq:
                stroke.extend([x, y])
                lx, ly = x, y
                pts_total += 1
        if len(stroke) == 2:
            x = max(0, min(320, int(round(pts[0]["x"]))))
            y = max(0, min(320, int(round(pts[0]["y"]))))
            stroke.extend([x, y])
            pts_total += 1
        out.append(stroke)
        if pts_total >= max_points:
            break
    return out


AUDIO_CUE_MAP = {
    "themeLoop": ["127992.ogg"],
    "lobbyLoop": ["141566.ogg"],
    "createLoops": ["120207.ogg", "120208.ogg", "120209.ogg"],
    "bgLoop": ["120122.ogg"],
    "finalIntroLoop": ["135793.ogg"],
    "finalBattleLoop": ["135792.ogg"],
    "postGameLoop": ["133200.ogg"],
    "roundWinBumper": ["154451.ogg"],
    "finalWinBumper": ["154461.ogg"],
    "shirtFlyIn": ["130334.ogg", "130335.ogg", "130336.ogg", "130337.ogg"],
    "artOn": ["149592.ogg"],
    "sloganOn": ["149600.ogg"],
    "lightningStrike": ["130343.ogg"],
    "electricityLoop": ["130329.ogg"],
    "timerTick": ["143376.ogg"],
    "timerWarn": ["140795.ogg"],
    "timerWipeOff": ["149598.ogg"],
    "gong": ["130333.ogg"],
    "votePop": ["134482.ogg"],
    "flowersWipe": ["154870.ogg"],
    "flowersMove": ["154873.ogg"],
    "flowersSuck": ["154871.ogg"],
    "shirtSlice": ["154408.ogg"],
    "knockAway": ["127088.ogg", "127089.ogg", "127090.ogg", "127091.ogg"],
    "matchWin": ["143379.ogg"],
    "sunglow": ["149593.ogg"],
    "matchEndWipe": ["130330.ogg"],
    "shirtality": ["153886.ogg"],
    "taskDone": ["149595.ogg"],
    "taskReset": ["149594.ogg"],
    "joinPop": ["154457.ogg"],
    "introExplosion": ["149957.ogg"],
    "lobbyWipeOn": ["143377.ogg"],
    "lobbyWipeOff": ["143378.ogg"],
    "frameWipeOn": ["149601.ogg"],
    "whoosh": ["130339.ogg", "130340.ogg"],
    "finalTrans": ["154893.ogg"],
    "biomeSnow": ["153790.ogg"],
    "biomeJungle": ["153792.ogg"],
    "biomeSwamp": ["153794.ogg"],
    "hostFight": ["130881.ogg", "136120.ogg"],
    "hostBegin": ["128198.ogg", "136139.ogg"],
    "hostWinner": ["128193.ogg", "136098.ogg"],
    "hostChampion": ["128197.ogg", "136137.ogg"],
    "hostWrite": ["156261.ogg", "156262.ogg"],
}


def main():
    if not GAME_ROOT.exists():
        sys.exit(f"ERROR: Tee K.O. game directory not found at {GAME_ROOT}")

    for sub in ("fonts", "shirts", "avatars", "backgrounds", "templates", "audio", "content"):
        (OUT_DIR / sub).mkdir(parents=True, exist_ok=True)

    actions_dir = GAME_ROOT / "TalkshowExport/project/actions"

    # 1. Extract Fonts
    print("[1/6] Extracting embedded Chinese Rocks fonts from 5696.swf...")
    _, tags_5696, shapes_5696, sprites_5696, bitmaps_5696 = parse_swf_library(actions_dir / "5696.swf")
    for t, data in tags_5696:
        if t == 75:
            fid = struct.unpack_from("<H", data, 0)[0]
            if fid == 1:
                ttf = compile_define_font3_to_ttf(data, "ChineseRocks", "Bold")
                (OUT_DIR / "fonts/ChineseRocks-Bold.ttf").write_bytes(ttf)
                print(f"  -> fonts/ChineseRocks-Bold.ttf ({len(ttf):,} B)")
            elif fid == 180:
                ttf = compile_define_font3_to_ttf(data, "ChineseRocks", "Regular")
                (OUT_DIR / "fonts/ChineseRocks-Regular.ttf").write_bytes(ttf)
                print(f"  -> fonts/ChineseRocks-Regular.ttf ({len(ttf):,} B)")

    # 2. Extract T-Shirt Vector Mockups (Frame 0 = Intact Shirt, Frame 29 = Katana-Sliced K.O. Shirt)
    print("[2/6] Extracting intact & katana-sliced T-shirt vector mockups from 5696.swf...")
    fill_svg, fill_vb = export_character_to_svg(
        158, shapes_5696, sprites_5696, frame=0, override_fill="currentColor", gid_prefix="shirtfill"
    )
    out_svg, out_vb = export_character_to_svg(
        178, shapes_5696, sprites_5696, frame=0, override_fill=None, gid_prefix="shirtout"
    )
    # Strip Flash animator's neon-green registration leaf guide (#99ff00) from Frame 0 outlines
    out_svg = re.sub(r'<path[^>]*fill="#99ff00"[^>]*/>', "", out_svg, flags=re.IGNORECASE)
    ux0 = min(fill_vb[0], out_vb[0])
    uy0 = min(fill_vb[1], out_vb[1])
    ux1 = max(fill_vb[0] + fill_vb[2], out_vb[0] + out_vb[2])
    uy1 = max(fill_vb[1] + fill_vb[3], out_vb[1] + out_vb[3])
    union_vb = f"{ux0:.2f} {uy0:.2f} {ux1 - ux0:.2f} {uy1 - uy0:.2f}"
    fill_svg = re.sub(r'viewBox="[^"]+"', f'viewBox="{union_vb}"', fill_svg, count=1)
    out_svg = re.sub(r'viewBox="[^"]+"', f'viewBox="{union_vb}"', out_svg, count=1)
    (OUT_DIR / "shirts/shirtCutFill.svg").write_text(fill_svg)
    (OUT_DIR / "shirts/shirtOutlines.svg").write_text(out_svg)

    # Also extract Frame 29 katana-sliced shirt for K.O. impact!
    sfill_svg, sfill_vb = export_character_to_svg(
        158, shapes_5696, sprites_5696, frame=29, override_fill="currentColor", gid_prefix="shirtslicefill"
    )
    sout_svg, sout_vb = export_character_to_svg(
        178, shapes_5696, sprites_5696, frame=29, override_fill=None, gid_prefix="shirtsliceout"
    )
    sx0 = min(sfill_vb[0], sout_vb[0])
    sy0 = min(sfill_vb[1], sout_vb[1])
    sx1 = max(sfill_vb[0] + sfill_vb[2], sout_vb[0] + sout_vb[2])
    sy1 = max(sfill_vb[1] + sfill_vb[3], sout_vb[1] + sout_vb[3])
    sunion_vb = f"{sx0:.2f} {sy0:.2f} {sx1 - sx0:.2f} {sy1 - sy0:.2f}"
    sfill_svg = re.sub(r'viewBox="[^"]+"', f'viewBox="{sunion_vb}"', sfill_svg, count=1)
    sout_svg = re.sub(r'viewBox="[^"]+"', f'viewBox="{sunion_vb}"', sout_svg, count=1)
    (OUT_DIR / "shirts/shirtSlicedFill.svg").write_text(sfill_svg)
    (OUT_DIR / "shirts/shirtSlicedOutlines.svg").write_text(sout_svg)

    shirt_meta = {
        "viewBox": [round(ux0, 2), round(uy0, 2), round(ux1 - ux0, 2), round(uy1 - uy0, 2)],
        "slicedViewBox": [round(sx0, 2), round(sy0, 2), round(sx1 - sx0, 2), round(sy1 - sy0, 2)],
        "chestRectRatio": {"x": 0.255, "y": 0.19, "w": 0.49, "h": 0.46},
        "sloganRectRatio": {"x": 0.21, "y": 0.66, "w": 0.58, "h": 0.22},
    }
    (OUT_DIR / "shirts/shirt-meta.json").write_text(json.dumps(shirt_meta, indent=2))
    print(f"  -> intact shirtCutFill.svg ({len(fill_svg):,} B), shirtOutlines.svg ({len(out_svg):,} B), viewBox={union_vb}")
    print(f"  -> sliced shirtSlicedFill.svg ({len(sfill_svg):,} B), shirtSlicedOutlines.svg ({len(sout_svg):,} B)")

    # 3. Extract & Colorize 16 Yokai Character Avatars with Authentic PLAYER_CHARACTERS Colors
    print("[3/6] Extracting & colorizing 16 yokai avatars from 5690.swf...")
    _, _, shapes_5690, sprites_5690, bitmaps_5690 = parse_swf_library(actions_dir / "5690.swf")
    avatar_manifest = []
    for ch in CHARACTER_META:
        svg, vb = export_character_to_svg(
            110, shapes_5690, sprites_5690, frame=ch["frame"], gid_prefix=ch["id"]
        )
        # In 5690.swf, #ea0000 is the tintable primary character channel and #020100 is dark ink.
        # Add generous viewBox padding & vibrant character fill + deep navy ink so icons pop cleanly!
        pad_x = vb[2] * 0.14
        pad_y = vb[3] * 0.14
        padded_vb = f"{vb[0] - pad_x:.2f} {vb[1] - pad_y:.2f} {vb[2] + pad_x * 2:.2f} {vb[3] + pad_y * 2:.2f}"
        svg = re.sub(r'viewBox="[^"]+"', f'viewBox="{padded_vb}"', svg, count=1)
        svg = re.sub(r"#ea0000", ch["controllerColor"], svg, flags=re.IGNORECASE)
        svg = re.sub(r"#020100", "#0b1220", svg, flags=re.IGNORECASE)
        # Subtle tinted backdrop disc inside each avatar SVG so silhouettes always read cleanly
        cx = vb[0] + vb[2] / 2.0
        cy = vb[1] + vb[3] / 2.0
        rad = max(vb[2], vb[3]) * 0.62
        bg_disc = f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{rad:.1f}" fill="{ch["color"]}" opacity="0.28"/>'
        svg = re.sub(r"(<svg[^>]*>)", r"\1" + bg_disc, svg, count=1)
        fname = f"{ch['id']}.svg"
        (OUT_DIR / "avatars" / fname).write_text(svg)
        avatar_manifest.append({
            "id": ch["id"],
            "name": ch["name"],
            "color": ch["color"],
            "controllerColor": ch["controllerColor"],
            "url": f"assets/avatars/{fname}",
        })
    (OUT_DIR / "avatars/manifest.json").write_text(json.dumps(avatar_manifest, indent=2))
    print(f"  -> {len(avatar_manifest)} colorized SVG avatars extracted")

    # 4. Extract Key Backgrounds + Authentic Dojo Biomes (6220.swf)
    print("[4/6] Extracting island/dojo/biome/arena backgrounds as WebP...")
    bg_manifest = {}
    for cid, name, size_cap in [(64, "lobby.webp", (1280, 720)), (40, "island-sky.webp", (1280, 768))]:
        if cid in bitmaps_5690:
            im = decode_swf_bitmap(*bitmaps_5690[cid])
            if im:
                im.thumbnail(size_cap, Image.Resampling.LANCZOS)
                im.save(OUT_DIR / "backgrounds" / name, "WEBP", quality=82)
                bg_manifest[name[:-5]] = f"assets/backgrounds/{name}"

    _, _, _, _, bitmaps_5692 = parse_swf_library(actions_dir / "5692.swf")
    if 30 in bitmaps_5692:
        im = decode_swf_bitmap(*bitmaps_5692[30])
        if im:
            im.save(OUT_DIR / "backgrounds/intro-island.webp", "WEBP", quality=82)
            bg_manifest["intro-island"] = "assets/backgrounds/intro-island.webp"

    _, _, _, _, bitmaps_6220 = parse_swf_library(actions_dir / "6220.swf")
    for cid, name in [
        (83, "biome-snow.webp"),
        (47, "biome-jungle.webp"),
        (46, "biome-swamp.webp"),
        (30, "biome-sakura.webp"),
        (31, "biome-spirit.webp"),
    ]:
        if cid in bitmaps_6220:
            im = decode_swf_bitmap(*bitmaps_6220[cid])
            if im:
                im.save(OUT_DIR / "backgrounds" / name, "WEBP", quality=84)
                bg_manifest[name[:-5]] = f"assets/backgrounds/{name}"

    for cid, name in [(2, "arena-r1.webp"), (7, "arena-r2.webp"), (13, "arena-r3.webp")]:
        if cid in bitmaps_5696:
            im = decode_swf_bitmap(*bitmaps_5696[cid])
            if im:
                im.save(OUT_DIR / "backgrounds" / name, "WEBP", quality=82)
                bg_manifest[name[:-5]] = f"assets/backgrounds/{name}"

    _, _, _, _, bitmaps_6734 = parse_swf_library(actions_dir / "6734.swf")
    if 1 in bitmaps_6734:
        im = decode_swf_bitmap(*bitmaps_6734[1])
        if im:
            im.save(OUT_DIR / "backgrounds/postgame.webp", "WEBP", quality=82)
            bg_manifest["postgame"] = "assets/backgrounds/postgame.webp"

    (OUT_DIR / "backgrounds/manifest.json").write_text(json.dumps(bg_manifest, indent=2))
    print(f"  -> {len(bg_manifest)} WebP backgrounds extracted")

    # 5. Extract & Compact Content Decks + 80 Curated Base Templates
    print("[5/6] Compacting canned drawings, base templates, slogans & suggestions...")
    content_src = GAME_ROOT / "content"
    drawings_dir = content_src / "AwShirtDrawings"
    canned_drawings = []
    template_candidates = []

    for dpath in sorted(drawings_dir.glob("*/data.jet"), key=lambda p: int(p.parent.name)):
        d = json.loads(dpath.read_text(encoding="utf-8"))
        strokes = compact_drawing(d.get("lines") or [])
        if not strokes:
            continue
        pts_cnt = sum((len(s) - 2) // 2 for s in strokes)
        colors_used = len({s[0] for s in strokes})
        entry = {"id": int(d["id"]), "bg": "#626060", "s": strokes}
        canned_drawings.append(entry)
        if 6 <= len(strokes) <= 160 and 40 <= pts_cnt <= 900 and colors_used >= 2:
            raw_len = len(json.dumps(entry, separators=(",", ":")))
            if raw_len <= 9500:
                template_candidates.append((abs(pts_cnt - 320), entry))

    template_candidates.sort(key=lambda x: x[0])
    base_templates = [dict(item[1]) for item in template_candidates[:80]]
    for idx, tpl in enumerate(base_templates):
        tpl["tid"] = idx

    (OUT_DIR / "content/canned-drawings.json").write_text(
        json.dumps({"palette": INK_PALETTE, "drawings": canned_drawings}, separators=(",", ":"))
    )
    (OUT_DIR / "templates/base-templates.json").write_text(
        json.dumps({"palette": INK_PALETTE, "templates": base_templates}, separators=(",", ":"))
    )

    slogans = [
        item["suggestion"].strip().upper()
        for item in json.loads((content_src / "AwShirtSlogans.jet").read_text(encoding="utf-8"))["content"]
        if item.get("suggestion")
    ]
    draw_sugs = [
        item["suggestion"].strip()
        for item in json.loads((content_src / "AwShirtDrawingSuggestions.jet").read_text(encoding="utf-8"))["content"]
        if item.get("suggestion")
    ]
    slogan_sugs = [
        item["suggestion"].strip()
        for item in json.loads((content_src / "AwShirtSloganSuggestions.jet").read_text(encoding="utf-8"))["content"]
        if item.get("suggestion")
    ]
    (OUT_DIR / "content/slogans.json").write_text(json.dumps(slogans, indent=2))
    (OUT_DIR / "content/suggestions.json").write_text(
        json.dumps({"drawing": draw_sugs, "slogan": slogan_sugs}, indent=2)
    )
    print(
        f"  -> {len(canned_drawings)} canned drawings, {len(base_templates)} curated base templates, "
        f"{len(slogans)} slogans, {len(draw_sugs)}+{len(slogan_sugs)} suggestions"
    )

    # 6. Copy Verified Audio Cues (.ogg)
    print("[6/6] Copying verified Tee K.O. music & SFX .ogg cues...")
    media_src = GAME_ROOT / "TalkshowExport/project/media"
    audio_out = OUT_DIR / "audio"
    manifest = {}
    copied = set()
    for cue, files in AUDIO_CUE_MAP.items():
        manifest[cue] = []
        for fn in files:
            src_f = media_src / fn
            if src_f.exists():
                if fn not in copied:
                    shutil.copy2(src_f, audio_out / fn)
                    copied.add(fn)
                manifest[cue].append(f"assets/audio/{fn}")
    (audio_out / "audio-manifest.json").write_text(json.dumps(manifest, indent=2))
    print(f"  -> {len(copied)} .ogg audio cues copied ({len(manifest)} semantic cues)")
    print("DONE! Tee K.O. offline assets ready in", OUT_DIR)


if __name__ == "__main__":
    main()
