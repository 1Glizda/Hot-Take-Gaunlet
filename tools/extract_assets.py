#!/usr/bin/env python3
"""Offline asset extractor for Bracketeering (reads Steam game files read-only)."""

import argparse
import io
import json
import os
import struct
import sys
import zlib
from collections import defaultdict
from pathlib import Path
from PIL import Image

DEFAULT_SRC = Path(
    "/Users/bobo/Library/Application Support/Steam/steamapps/common/"
    "The Jackbox Party Pack 4/The Jackbox Party Pack 4.app/Contents/"
    "Resources/macos/games/Bracketeering"
)
ROOT = Path(__file__).resolve().parent.parent
ASSETS = ROOT / "assets"

AUDIO_CUES = {
    "music_lobby": "56925",
    "music_scoreboard": "59801",
    "music_writing": "58714",
    "music_battle": "56354",
    "music_final": "56929",
    "music_credits": "61331",
    "music_overtime": "61166",
    "overtime_crowd": "56325",
    "sfx_timer_zero": "56920",
    "sfx_timer_tick": "57011",
    "sfx_countdown_321": "56924",
    "sfx_matchup_start": "56921",
    "sfx_win_matchup": "56919",
    "sfx_win_final": "56922",
    "sfx_player_join": "56926",
    "sfx_vote_move": "58712",
    "sfx_censor": "58764",
    "sfx_clash": "60507",
    "sfx_overtime_slam": "61168",
    "sfx_pred_on": "59106",
    "sfx_pred_off": "59107",
    "sfx_starburst": "59466",
    "sfx_score_inc": "59468",
    "sfx_scores_slam": "60818",
    "sfx_coin": "61326",
    "sfx_winning_bets": "61329",
    "sfx_blind_wipe": "60506",
    "sfx_grid_wipe": "60824",
    "host_winner": "54169",
    "host_winner_alt": "54170",
    "host_overtime": "54181",
    "host_scoreboard": "54193",
    "host_pred_start": "60419",
    "host_pred_done": "54167",
    "host_blind": "58783",
    "host_triple_blind": "56228",
    "host_no_votes": "58788",
}

FONT_SPECS = [
    ("actions/8042.swf", 1, "RevGothicExtraBoldIt.ttf", "Revolution Gothic ExtraBold It", "Bold Italic"),
    ("actions/8042.swf", 2, "RevGothicExtraBoldPhat.ttf", "RevGothicExtraBoldPhat", "Bold"),
    ("actions/8042.swf", 121, "TRSMillionNumbers.ttf", "TRS Million Numbers", "Regular"),
    ("actions/8042.swf", 234, "RevGothicOutline.ttf", "RevGothicOutline", "Regular"),
    ("actions/8043.swf", 50, "RevGothicBold.ttf", "Revolution Gothic Bold", "Bold"),
    ("actions/8855.swf", 1, "AmericanCaptainEternal.ttf", "American Captain Eternal", "Regular"),
    ("actions/8041.swf", 1, "Impact.ttf", "Impact", "Regular"),
]


def parse_swf_tags(path: Path):
    data = path.read_bytes()
    sig = data[:3]
    if sig == b"CWS":
        data = data[:8] + zlib.decompress(data[8:])
    elif sig == b"ZWS":
        import lzma
        data = data[:8] + lzma.decompress(data[12:])
    pos = 8
    nbits = data[pos] >> 3
    pos += (5 + 4 * nbits + 7) // 8 + 4
    tags = []
    while pos + 2 <= len(data):
        hdr = struct.unpack_from("<H", data, pos)[0]
        pos += 2
        code, length = hdr >> 6, hdr & 0x3F
        if length == 0x3F:
            length = struct.unpack_from("<I", data, pos)[0]
            pos += 4
        tags.append((code, data[pos : pos + length]))
        pos += length
        if code == 0:
            break
    return tags


def decode_swf_bitmap(code: int, body: bytes) -> Image.Image:
    if code in (20, 36):
        has_alpha = code == 36
        _cid, fmt, w, h = struct.unpack_from("<HBHH", body, 0)
        offset = 7
        table_size = 0
        if fmt == 3:
            table_size = body[offset] + 1
            offset += 1
        raw = zlib.decompress(body[offset:])
        if fmt == 5:
            out = bytearray(w * h * 4)
            for i in range(w * h):
                a = raw[i * 4]
                r = raw[i * 4 + 1]
                g = raw[i * 4 + 2]
                b = raw[i * 4 + 3]
                if not has_alpha:
                    a = 255
                elif 0 < a < 255:
                    r = min(255, (r * 255 + (a >> 1)) // a)
                    g = min(255, (g * 255 + (a >> 1)) // a)
                    b = min(255, (b * 255 + (a >> 1)) // a)
                out[i * 4 : i * 4 + 4] = bytes((r, g, b, a))
            return Image.frombytes("RGBA", (w, h), bytes(out))
        if fmt == 3:
            stride = 4 if has_alpha else 3
            pal_end = table_size * stride
            palette = raw[:pal_end]
            pixels = raw[pal_end:]
            row_stride = (w + 3) & ~3
            out = bytearray(w * h * 4)
            for y in range(h):
                for x in range(w):
                    idx = pixels[y * row_stride + x] * stride
                    r, g, b = palette[idx], palette[idx + 1], palette[idx + 2]
                    a = palette[idx + 3] if has_alpha else 255
                    if has_alpha and 0 < a < 255:
                        r = min(255, (r * 255 + (a >> 1)) // a)
                        g = min(255, (g * 255 + (a >> 1)) // a)
                        b = min(255, (b * 255 + (a >> 1)) // a)
                    di = (y * w + x) * 4
                    out[di : di + 4] = bytes((r, g, b, a))
            return Image.frombytes("RGBA", (w, h), bytes(out))
        raise ValueError(f"Unsupported lossless bitmap fmt={fmt}")

    if code in (6, 21, 35):
        if code == 35:
            alpha_off = struct.unpack_from("<I", body, 2)[0]
            jpeg_bytes = body[6 : 6 + alpha_off]
            alpha_z = body[6 + alpha_off :]
        else:
            jpeg_bytes = body[2:]
            alpha_z = None
        if jpeg_bytes.startswith(b"\xff\xd9\xff\xd8") or jpeg_bytes.startswith(b"\xff\xd8\xff\xd9"):
            jpeg_bytes = jpeg_bytes[4:]
        soi = jpeg_bytes.find(b"\xff\xd8")
        if soi > 0:
            jpeg_bytes = jpeg_bytes[soi:]
        im = Image.open(io.BytesIO(jpeg_bytes)).convert("RGBA")
        if alpha_z:
            alpha_raw = zlib.decompress(alpha_z)
            if len(alpha_raw) >= im.width * im.height:
                im.putalpha(Image.frombytes("L", im.size, alpha_raw[: im.width * im.height]))
        return im
    raise ValueError(f"Unsupported bitmap tag={code}")


# ---- SWF DefineFont3 -> TTF ----
class BitReader:
    def __init__(self, data: bytes):
        self.data = data
        self.byte_pos = 0
        self.bit_buf = 0
        self.bit_cnt = 0

    def align(self):
        self.bit_cnt = 0

    def read_ub(self, n: int) -> int:
        val = 0
        while n > 0:
            if self.bit_cnt == 0:
                self.bit_buf = self.data[self.byte_pos] if self.byte_pos < len(self.data) else 0
                self.byte_pos += 1
                self.bit_cnt = 8
            take = min(n, self.bit_cnt)
            self.bit_cnt -= take
            bits = (self.bit_buf >> self.bit_cnt) & ((1 << take) - 1)
            val = (val << take) | bits
            n -= take
        return val

    def read_sb(self, n: int) -> int:
        if n == 0:
            return 0
        u = self.read_ub(n)
        sign = 1 << (n - 1)
        return u - (1 << n) if (u & sign) else u


def parse_swf_glyph_shape(shape_bytes: bytes):
    if not shape_bytes:
        return []
    br = BitReader(shape_bytes)
    nfill = br.read_ub(4)
    nline = br.read_ub(4)
    x = y = 0
    fill0 = fill1 = 0
    segments = []  # (fill_val, points) points=[(p0, on), (ctrl?, off), (p1, on)]
    while True:
        type_flag = br.read_ub(1)
        if type_flag == 0:
            flags = br.read_ub(5)
            if flags == 0:
                break
            if flags & 0x01:  # StateMoveTo
                mbits = br.read_ub(5)
                x = br.read_sb(mbits)
                y = br.read_sb(mbits)
            if flags & 0x02:  # StateFillStyle0
                fill0 = br.read_ub(nfill)
            if flags & 0x04:  # StateFillStyle1
                fill1 = br.read_ub(nfill)
            if flags & 0x08:  # StateLineStyle
                br.read_ub(nline)
            if flags & 0x10:  # StateNewStyles (rare in fonts)
                pass
        else:
            straight = br.read_ub(1)
            nbits = br.read_ub(4) + 2
            p0 = (x, y)
            if straight:
                gen = br.read_ub(1)
                if gen:
                    dx = br.read_sb(nbits)
                    dy = br.read_sb(nbits)
                else:
                    vert = br.read_ub(1)
                    if vert:
                        dx, dy = 0, br.read_sb(nbits)
                    else:
                        dx, dy = br.read_sb(nbits), 0
                x += dx
                y += dy
                seg = [(p0, True), ((x, y), True)]
            else:
                cx = x + br.read_sb(nbits)
                cy = y + br.read_sb(nbits)
                x = cx + br.read_sb(nbits)
                y = cy + br.read_sb(nbits)
                seg = [(p0, True), ((cx, cy), False), ((x, y), True)]
            # Convert SWF twips (20480 UPM, Y-down) to TTF 2048 UPM (Y-up)
            tseg = [((round(px / 10), -round(py / 10)), on) for (px, py), on in seg]
            if fill1 > 0:
                segments.append(tseg)
            if fill0 > 0:
                segments.append(list(reversed(tseg)))
    return stitch_segments_to_contours(segments)


def _signed_area(poly):
    s = 0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i][0]
        x2, y2 = poly[(i + 1) % n][0]
        s += x1 * y2 - x2 * y1
    return s


def _point_in_poly(pt, poly):
    px, py = pt
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i][0]
        x2, y2 = poly[(i + 1) % n][0]
        if (y1 > py) != (y2 > py):
            x_int = (x2 - x1) * (py - y1) / (y2 - y1) + x1
            if px < x_int:
                inside = not inside
    return inside


def stitch_segments_to_contours(segments):
    if not segments:
        return []
    by_start = defaultdict(list)
    used = [False] * len(segments)
    for idx, seg in enumerate(segments):
        p0, p1 = seg[0][0], seg[-1][0]
        if p0 == p1 and len(seg) == 2:
            used[idx] = True
            continue
        by_start[p0].append(idx)

    contours = []
    for start_idx in range(len(segments)):
        if used[start_idx]:
            continue
        used[start_idx] = True
        cur = segments[start_idx]
        pts = list(cur[:-1])
        first_pt = cur[0][0]
        end_pt = cur[-1][0]
        guard = 0
        while end_pt != first_pt and guard < len(segments) + 2:
            guard += 1
            nxt_idx = None
            for cand in by_start.get(end_pt, []):
                if not used[cand]:
                    nxt_idx = cand
                    break
            if nxt_idx is None:
                break
            used[nxt_idx] = True
            nxt = segments[nxt_idx]
            pts.extend(nxt[:-1])
            end_pt = nxt[-1][0]
        if len(pts) >= 3:
            contours.append(pts)

    # Fix winding order via even-odd nesting: outer=CW (area < 0 in Y-up), hole=CCW (area > 0)
    fixed = []
    for i, c in enumerate(contours):
        # sample an on-curve point
        sample = next((p for p, on in c if on), c[0][0])
        depth = 0
        for j, other in enumerate(contours):
            if i != j and _point_in_poly(sample, other):
                depth += 1
        want_cw = (depth % 2 == 0)
        area = _signed_area(c)
        if want_cw and area > 0:
            c = [c[0]] + list(reversed(c[1:]))
        elif not want_cw and area < 0:
            c = [c[0]] + list(reversed(c[1:]))
        fixed.append(c)
    return fixed


def encode_glyf_entry(contours):
    if not contours:
        return b"", (0, 0, 0, 0)
    all_pts = [p for c in contours for p, _ in c]
    xs = [p[0] for p in all_pts]
    ys = [p[1] for p in all_pts]
    xmin, ymin, xmax, ymax = min(xs), min(ys), max(xs), max(ys)

    end_pts = []
    idx = -1
    for c in contours:
        idx += len(c)
        end_pts.append(idx)

    buf = bytearray()
    buf += struct.pack(">hhhhh", len(contours), xmin, ymin, xmax, ymax)
    for ep in end_pts:
        buf += struct.pack(">H", ep)
    buf += struct.pack(">H", 0)  # instructionLength

    flags = bytearray()
    x_bytes = bytearray()
    y_bytes = bytearray()
    px = py = 0
    for c in contours:
        for (x, y), on_curve in c:
            dx = x - px
            dy = y - py
            px, py = x, y
            f = 1 if on_curve else 0
            if dx == 0:
                f |= 0x10
            elif -255 <= dx <= 255:
                f |= 0x02 | (0x00 if dx < 0 else 0x10)
                x_bytes.append(abs(dx))
            else:
                x_bytes += struct.pack(">h", dx)
            if dy == 0:
                f |= 0x20
            elif -255 <= dy <= 255:
                f |= 0x04 | (0x00 if dy < 0 else 0x20)
                y_bytes.append(abs(dy))
            else:
                y_bytes += struct.pack(">h", dy)
            flags.append(f)

    out = bytes(buf) + bytes(flags) + bytes(x_bytes) + bytes(y_bytes)
    while len(out) % 4:
        out += b"\x00"
    return out, (xmin, ymin, xmax, ymax)


def build_ttf_from_definefont3(body: bytes, family_name: str, style_name: str) -> bytes:
    cid, flags, _lang, nlen = struct.unpack_from("<HBBB", body, 0)
    pos = 5 + nlen
    num_glyphs = struct.unpack_from("<H", body, pos)[0]
    pos += 2
    wide_offsets = (flags & 0x08) != 0
    wide_codes = (flags & 0x04) != 0
    has_layout = (flags & 0x80) != 0
    italic = (flags & 0x02) != 0
    bold = (flags & 0x01) != 0

    off_base = pos
    if wide_offsets:
        offsets = list(struct.unpack_from(f"<{num_glyphs}I", body, pos))
        pos += 4 * num_glyphs
        code_table_off = struct.unpack_from("<I", body, pos)[0]
        pos += 4
    else:
        offsets = list(struct.unpack_from(f"<{num_glyphs}H", body, pos))
        pos += 2 * num_glyphs
        code_table_off = struct.unpack_from("<H", body, pos)[0]
        pos += 2

    glyph_contours = []
    for i in range(num_glyphs):
        start = off_base + offsets[i]
        end = off_base + (offsets[i + 1] if i + 1 < num_glyphs else code_table_off)
        if end <= start + 1:
            glyph_contours.append([])
        else:
            glyph_contours.append(parse_swf_glyph_shape(body[start:end]))

    pos = off_base + code_table_off
    if wide_codes:
        codes = list(struct.unpack_from(f"<{num_glyphs}H", body, pos))
        pos += 2 * num_glyphs
    else:
        codes = list(body[pos : pos + num_glyphs])
        pos += num_glyphs

    ascent = 1600
    descent = -448
    line_gap = 0
    advances = [1024] * num_glyphs
    if has_layout and pos + 6 <= len(body):
        a, d, lg = struct.unpack_from("<hhh", body, pos)
        pos += 6
        ascent = round(a / 10) or 1600
        descent = -abs(round(d / 10)) if d else -448
        line_gap = max(0, round(lg / 10))
        if pos + 2 * num_glyphs <= len(body):
            advs = struct.unpack_from(f"<{num_glyphs}h", body, pos)
            advances = [max(0, round(v / 10)) for v in advs]

    # Ensure glyph 0 is .notdef; shift glyphs by +1 so .notdef is always safe and clean
    all_contours = [[]] + glyph_contours
    all_advances = [1000] + advances
    code_to_gid = {}
    for i, ch in enumerate(codes):
        if ch > 0 and ch not in code_to_gid:
            code_to_gid[ch] = i + 1
    if 0x20 not in code_to_gid:
        code_to_gid[0x20] = 0
        all_advances[0] = 600

    total_glyphs = len(all_contours)
    glyf_parts = []
    loca_offsets = []
    bboxes = []
    cur_off = 0
    max_pts = 0
    max_cont = 0
    for c in all_contours:
        loca_offsets.append(cur_off)
        raw_g, bb = encode_glyf_entry(c)
        bboxes.append(bb)
        glyf_parts.append(raw_g)
        cur_off += len(raw_g)
        pts = sum(len(x) for x in c)
        max_pts = max(max_pts, pts)
        max_cont = max(max_cont, len(c))
    loca_offsets.append(cur_off)

    glyf_tbl = b"".join(glyf_parts)
    loca_tbl = struct.pack(f">{len(loca_offsets)}I", *loca_offsets)

    non_empty_bb = [b for c, b in zip(all_contours, bboxes) if c]
    gx_min = min((b[0] for b in non_empty_bb), default=0)
    gy_min = min((b[1] for b in non_empty_bb), default=descent)
    gx_max = max((b[2] for b in non_empty_bb), default=1000)
    gy_max = max((b[3] for b in non_empty_bb), default=ascent)
    if ascent <= 0:
        ascent = max(1600, gy_max)
    if descent >= 0:
        descent = min(-400, gy_min)

    hmtx_parts = []
    lsbs = []
    max_adv = 0
    for i in range(total_glyphs):
        adv = all_advances[i]
        lsb = bboxes[i][0] if all_contours[i] else 0
        max_adv = max(max_adv, adv)
        lsbs.append(lsb)
        hmtx_parts.append(struct.pack(">Hh", adv, lsb))
    hmtx_tbl = b"".join(hmtx_parts)

    # cmap format 4
    sorted_codes = sorted(c for c in code_to_gid if 0 < c < 0xFFFF)
    segs = []
    for c in sorted_codes:
        g = code_to_gid[c]
        if segs and c == segs[-1][1] + 1 and g - c == segs[-1][2]:
            segs[-1][1] = c
        else:
            segs.append([c, c, g - c])
    segs.append([0xFFFF, 0xFFFF, 1])
    seg_count = len(segs)
    seg_count_x2 = seg_count * 2
    search_range = 2 * (1 << (seg_count.bit_length() - 1))
    entry_sel = seg_count.bit_length() - 1
    range_shift = seg_count_x2 - search_range
    end_codes = struct.pack(f">{seg_count}H", *(s[1] for s in segs))
    start_codes = struct.pack(f">{seg_count}H", *(s[0] for s in segs))
    id_deltas = struct.pack(f">{seg_count}h", *(((s[2] + 65536) % 65536 - 65536 if (s[2] & 0x8000) else s[2]) if s[2] < -32768 or s[2] > 32767 else s[2] for s in segs))
    # Safely pack idDelta as unsigned u16 mod 65536
    id_deltas = struct.pack(f">{seg_count}H", *(s[2] & 0xFFFF for s in segs))
    id_range_offs = b"\x00\x00" * seg_count
    fmt4_len = 14 + 2 + seg_count * 8
    fmt4 = struct.pack(">HHHHHHH", 4, fmt4_len, 0, seg_count_x2, search_range, entry_sel, range_shift)
    fmt4 += end_codes + b"\x00\x00" + start_codes + id_deltas + id_range_offs
    cmap_tbl = struct.pack(">HH", 0, 1) + struct.pack(">HHI", 3, 1, 12) + fmt4

    mac_style = (1 if bold else 0) | (2 if italic else 0)
    head_tbl = struct.pack(
        ">HHIIIHHQQhhhhHHhhh",
        1, 0, 0x00010000, 0, 0x5F0F3CF5, 0x000B, 2048,
        0, 0, gx_min, gy_min, gx_max, gy_max, mac_style, 8, 2, 1, 0
    )
    min_lsb = min(lsbs, default=0)
    hhea_tbl = struct.pack(
        ">HHhhhHhhhhhhhhhhhH",
        1, 0, ascent, descent, line_gap, max_adv, min_lsb, 0, gx_max,
        1, 0, 0, 0, 0, 0, 0, 0, total_glyphs
    )
    maxp_tbl = struct.pack(">IHHHHHHHHHHHHHH", 0x00010000, total_glyphs, max_pts, max_cont, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0)
    fs_sel = (0x20 if bold else 0) | (0x01 if italic else 0) | (0x40 if not bold and not italic else 0)
    os2_tbl = struct.pack(
        ">HhHHH11h10B4I4sHHHhhhHHIIhhHHH",
        4, 900, 700 if bold else 400, 5, 0,
        1300, 1300, 0, 0, 1300, 1300, 0, 0, 100, 100, 500,
        0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
        1, 0, 0, 0, b"JBG ", fs_sel, 0x20, 0xFFFF,
        ascent, descent, line_gap, max(ascent, gy_max), abs(min(descent, gy_min)),
        1, 0, 1000, 1400, 0, 0x20, 0
    )
    post_tbl = struct.pack(">IIhhIiiii", 0x00030000, 0, -100, 50, 0, 0, 0, 0, 0)

    ps_name = "".join(ch for ch in f"{family_name}-{style_name}" if ch.isalnum() or ch == "-")
    full_name = f"{family_name} {style_name}" if style_name != "Regular" else family_name
    records_txt = [
        (1, family_name),
        (2, style_name),
        (3, f"JBG:{ps_name}"),
        (4, full_name),
        (5, "Version 1.0"),
        (6, ps_name),
    ]
    recs = []
    str_buf = bytearray()
    for nid, txt in records_txt:
        enc = txt.encode("utf-16-be")
        recs.append((3, 1, 0x0409, nid, len(enc), len(str_buf)))
        str_buf += enc
    name_hdr = struct.pack(">HHH", 0, len(recs), 6 + 12 * len(recs))
    for r in recs:
        name_hdr += struct.pack(">HHHHHH", *r)
    name_tbl = name_hdr + bytes(str_buf)

    tables = {
        b"OS/2": os2_tbl,
        b"cmap": cmap_tbl,
        b"glyf": glyf_tbl,
        b"head": head_tbl,
        b"hhea": hhea_tbl,
        b"hmtx": hmtx_tbl,
        b"loca": loca_tbl,
        b"maxp": maxp_tbl,
        b"name": name_tbl,
        b"post": post_tbl,
    }
    return assemble_sfnt(tables)


def calc_checksum(data: bytes) -> int:
    pad = (-len(data)) % 4
    d = data + (b"\x00" * pad)
    s = 0
    for i in range(0, len(d), 4):
        s = (s + struct.unpack_from(">I", d, i)[0]) & 0xFFFFFFFF
    return s


def assemble_sfnt(tables: dict) -> bytes:
    tags = sorted(tables.keys())
    num_tables = len(tags)
    pow2 = 1 << (num_tables.bit_length() - 1)
    search_range = pow2 * 16
    entry_sel = num_tables.bit_length() - 1
    range_shift = num_tables * 16 - search_range
    offset = 12 + num_tables * 16

    padded_tables = {}
    table_offsets = {}
    for t in tags:
        raw = tables[t]
        padded_tables[t] = raw + (b"\x00" * ((-len(raw)) % 4))
        table_offsets[t] = (offset, len(raw), calc_checksum(raw))
        offset += len(padded_tables[t])

    sfnt_hdr = struct.pack(">IHHHH", 0x00010000, num_tables, search_range, entry_sel, range_shift)
    dir_entries = b"".join(
        t + struct.pack(">III", table_offsets[t][2], table_offsets[t][0], table_offsets[t][1])
        for t in tags
    )
    font_bytes = bytearray(sfnt_hdr + dir_entries + b"".join(padded_tables[t] for t in tags))
    whole_sum = calc_checksum(bytes(font_bytes))
    adj = (0xB1B0AFBA - whole_sum) & 0xFFFFFFFF
    head_off = table_offsets[b"head"][0]
    struct.pack_into(">I", font_bytes, head_off + 8, adj)
    return bytes(font_bytes)


# ---- Minimal ABC string reader for start.swf ----
def read_u30(data: bytes, pos: int):
    val = 0
    shift = 0
    for _ in range(5):
        b = data[pos]
        pos += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            break
        shift += 7
    return val, pos


def extract_start_swf_audio(start_swf: Path):
    for code, body in parse_swf_tags(start_swf):
        if code != 82:
            continue
        p = body.find(b"\x10\x00\x2e\x00")
        if p < 0:
            continue
        pos = p + 4
        n_int, pos = read_u30(body, pos)
        for _ in range(max(0, n_int - 1)):
            _, pos = read_u30(body, pos)
        n_uint, pos = read_u30(body, pos)
        for _ in range(max(0, n_uint - 1)):
            _, pos = read_u30(body, pos)
        n_dbl, pos = read_u30(body, pos)
        if n_dbl > 1:
            pos += 8 * (n_dbl - 1)
        n_str, pos = read_u30(body, pos)
        strings = [""]
        for _ in range(max(0, n_str - 1)):
            slen, pos = read_u30(body, pos)
            strings.append(body[pos : pos + slen].decode("utf-8", "replace"))
            pos += slen
        gs = [s for s in strings if "^" in s and "|" in s]
        ds = [s for s in strings if "^" in s and "|" not in s]
        if not gs or not ds:
            continue
        groups_str = max(gs, key=len)
        dict_items = max(ds, key=len).split("^")
        groups = {}
        for g in groups_str.split("^"):
            parts = g.split("|")
            if len(parts) < 8:
                continue
            gid = parts[0]
            cnt = int(parts[2])
            didx = int(parts[6]) if parts[6].isdigit() else -1
            desc = dict_items[didx] if 0 <= didx < len(dict_items) else ""
            clips = []
            idx = 3
            for _ in range(cnt):
                if idx + 4 >= len(parts):
                    break
                fid = parts[idx]
                meta = parts[idx + 4]
                dur = 0.0
                for tok in meta.split(","):
                    try:
                        dur = float(tok)
                    except ValueError:
                        pass
                clips.append({"fileId": fid, "url": f"/assets/audio/media/{fid}.ogg", "duration": dur})
                idx += 5
            groups[gid] = {"gid": gid, "desc": desc, "clips": clips}
        return groups
    return {}


def extract_prompts_and_audio(src: Path):
    custom_ro = ROOT / "server" / "data" / "prompts_ro.json"
    out_path = ASSETS / "data" / "prompts.json"
    if custom_ro.exists():
        ro_data = json.loads(custom_ro.read_text("utf-8"))
        out_path.write_text(json.dumps(ro_data, ensure_ascii=False, indent=2), "utf-8")
        return len(ro_data)

    prompt_jet = json.loads((src / "content" / "BRKPrompt.jet").read_text("utf-8"))
    out_prompts = []
    prompts_audio_dir = ASSETS / "audio" / "prompts"
    prompts_audio_dir.mkdir(parents=True, exist_ok=True)

    for item in prompt_jet["content"]:
        pid = str(item["id"])
        pdir = src / "content" / "BRKPrompt" / pid
        data_jet = pdir / "data.jet"
        audio = {}
        if data_jet.exists():
            fields = {f["n"]: f for f in json.loads(data_jet.read_text("utf-8")).get("fields", [])}
            dest_pdir = prompts_audio_dir / pid
            if not dest_pdir.exists():
                dest_pdir.symlink_to(pdir)
            def audio_url(name):
                f = fields.get(name)
                if f and f.get("v"):
                    ogg = pdir / f"{f['v']}.ogg"
                    if ogg.exists():
                        return f"/assets/audio/prompts/{pid}/{f['v']}.ogg"
                return None

            audio["prompt"] = audio_url("PromptAudio")
            audio["reaction"] = audio_url("PromptReactionAudio")
            audio["twists"] = [audio_url(f"Twist{i}Audio") for i in range(3)]
            audio["twists"] = [u for u in audio["twists"] if u]
            audio["wins"] = [audio_url(f"Win{i}Audio") for i in range(5)]
            audio["wins"] = [u for u in audio["wins"] if u]

        out_prompts.append({
            "id": item["id"],
            "category": item.get("category", ""),
            "x": bool(item.get("x", False)),
            "prompt": item["prompt"]["text"],
            "twists": [t["text"] for t in item.get("twists", []) if t.get("text")],
            "decoys": [d["text"] for d in item.get("decoys", []) if d.get("text")],
            "audio": audio,
        })
    out_path = ASSETS / "data" / "prompts.json"
    out_path.write_text(json.dumps(out_prompts, indent=2), "utf-8")
    return len(out_prompts)


def extract_brackets(src: Path):
    raw = json.loads((src / "content" / "BRKBracket.jet").read_text("utf-8"))
    # Also synthesize a clean 32-player dual-conference BracketOf32 topology
    b32 = {
        "name": "BracketOf32",
        "conferences": ["WEST", "EAST"],
        "rounds": [
            {"roundIndex": 0, "name": "Round of 32", "matchupCount": 16, "entriesPerMatchup": 2},
            {"roundIndex": 1, "name": "Sweet 16", "matchupCount": 8, "entriesPerMatchup": 2},
            {"roundIndex": 2, "name": "Quarterfinals", "matchupCount": 4, "entriesPerMatchup": 2},
            {"roundIndex": 3, "name": "Semifinals", "matchupCount": 2, "entriesPerMatchup": 2},
            {"roundIndex": 4, "name": "Grand Final", "matchupCount": 1, "entriesPerMatchup": 2},
        ],
    }
    raw["BracketOf32"] = b32
    (ASSETS / "data" / "brackets.json").write_text(json.dumps(raw, indent=2), "utf-8")
    return list(raw.keys())


def extract_audio_manifest(src: Path):
    media_src = src / "TalkshowExport" / "project" / "media"
    media_dst = ASSETS / "audio" / "media"
    media_dst.parent.mkdir(parents=True, exist_ok=True)
    if not media_dst.exists():
        media_dst.symlink_to(media_src)

    groups = extract_start_swf_audio(src / "TalkshowExport" / "project" / "data" / "start.swf")
    cues = {}
    for alias, gid in AUDIO_CUES.items():
        if gid in groups:
            cues[alias] = groups[gid]
    manifest = {"cues": cues, "allGroupsCount": len(groups)}
    (ASSETS / "data" / "audio-manifest.json").write_text(json.dumps(manifest, indent=2), "utf-8")
    return len(cues), len(groups)


def save_webp(im: Image.Image, path: Path, lossless=False, quality=88):
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, "WEBP", lossless=lossless, quality=quality, method=6)


def extract_sprites(src: Path):
    proj = src / "TalkshowExport" / "project"
    manifest = {"avatars": [], "ui": {}, "icons": []}

    t8043 = {
        struct.unpack_from("<H", b, 0)[0]: (c, b)
        for c, b in parse_swf_tags(proj / "actions" / "8043.swf")
        if c in (6, 20, 21, 35, 36) and len(b) >= 2
    }
    t8039 = {
        struct.unpack_from("<H", b, 0)[0]: (c, b)
        for c, b in parse_swf_tags(proj / "actions" / "8039.swf")
        if c in (6, 20, 21, 35, 36) and len(b) >= 2
    }
    t8042 = {
        struct.unpack_from("<H", b, 0)[0]: (c, b)
        for c, b in parse_swf_tags(proj / "actions" / "8042.swf")
        if c in (6, 20, 21, 35, 36) and len(b) >= 2
    }
    t8855 = {
        struct.unpack_from("<H", b, 0)[0]: (c, b)
        for c, b in parse_swf_tags(proj / "actions" / "8855.swf")
        if c in (6, 20, 21, 35, 36) and len(b) >= 2
    }
    t9126 = {
        struct.unpack_from("<H", b, 0)[0]: (c, b)
        for c, b in parse_swf_tags(proj / "actions" / "9126.swf")
        if c in (6, 20, 21, 35, 36) and len(b) >= 2
    }

    # 16 player avatars + 2 alternates (104, 115)
    avatar_cids = list(range(22, 38))
    for i, cid in enumerate(avatar_cids):
        if cid not in t8043:
            continue
        im = decode_swf_bitmap(*t8043[cid])
        full_rel = f"avatars/avatar_{i}.webp"
        sq_rel = f"avatars/avatar_{i}_sq.webp"
        save_webp(im, ASSETS / "sprites" / full_rel, quality=92)
        # Square upper-body crop centered cleanly around visible content
        bbox = im.getbbox() or (0, 0, im.width, im.height)
        top = max(0, min(bbox[1], im.height - 256))
        sq = im.crop((0, top, 256, min(im.height, top + 256)))
        if sq.size != (256, 256):
            sq = sq.resize((256, 256), Image.Resampling.LANCZOS)
        save_webp(sq, ASSETS / "sprites" / sq_rel, quality=90)
        manifest["avatars"].append({
            "index": i,
            "full": f"/assets/sprites/{full_rel}",
            "sq": f"/assets/sprites/{sq_rel}",
        })

    # Icons cid 6..19
    for idx, cid in enumerate(range(6, 20)):
        if cid in t8043:
            im = decode_swf_bitmap(*t8043[cid])
            rel = f"ui/icon_{idx}.webp"
            save_webp(im, ASSETS / "sprites" / rel, quality=90)
            manifest["icons"].append(f"/assets/sprites/{rel}")

    ui_items = [
        ("logo_main", t8043, 73, True),
        ("vip_banner", t8043, 77, True),
        ("audience_vip", t8043, 38, False),
        ("bg_main", t8039, 27, False),
        ("nebula_pink", t8039, 17, False),
        ("nebula_blue", t8039, 20, False),
        ("warp_0", t8039, 1, False),
        ("warp_1", t8039, 3, False),
        ("warp_2", t8039, 5, False),
        ("warp_3", t8039, 8, False),
        ("laser_1", t8039, 49, True),
        ("laser_2", t8039, 55, True),
        ("prediction_banner", t8042, 3, True),
        ("pred_table", t8042, 228, True),
        ("starburst", t8042, 112, False),
        ("scanlines", t8042, 413, False),
        ("bolt_0", t8042, 6, False),
        ("bolt_1", t8042, 18, False),
        ("bolt_2", t8042, 86, False),
        ("bolt_3", t8042, 95, False),
        ("spark_0", t8042, 49, False),
        ("spark_1", t8042, 55, False),
        ("spark_2", t8042, 61, False),
        ("logo_end", t8855, 55, True),
        ("scoreboard_bg", t9126, 77, False),
    ]
    for name, table, cid, use_lossless in ui_items:
        if cid in table:
            im = decode_swf_bitmap(*table[cid])
            rel = f"ui/{name}.webp"
            save_webp(im, ASSETS / "sprites" / rel, lossless=use_lossless, quality=90)
            manifest["ui"][name] = f"/assets/sprites/{rel}"

    (ASSETS / "data" / "sprites-manifest.json").write_text(json.dumps(manifest, indent=2), "utf-8")
    return len(manifest["avatars"]), len(manifest["ui"])


def extract_fonts(src: Path):
    proj = src / "TalkshowExport" / "project"
    fonts_dir = ASSETS / "fonts"
    fonts_dir.mkdir(parents=True, exist_ok=True)
    written = []
    tags_cache = {}
    for swf_rel, cid, out_name, fam, style in FONT_SPECS:
        if swf_rel not in tags_cache:
            tags_cache[swf_rel] = parse_swf_tags(proj / swf_rel)
        for code, body in tags_cache[swf_rel]:
            if code == 75 and struct.unpack_from("<H", body, 0)[0] == cid:
                ttf = build_ttf_from_definefont3(body, fam, style)
                (fonts_dir / out_name).write_bytes(ttf)
                written.append((out_name, len(ttf)))
                break
    # Also bundle a crisp local sans-serif font for ultra-legible body/prompt text
    sys_sans = Path("/System/Library/Fonts/Supplemental/DIN Alternate Bold.ttf")
    if sys_sans.exists():
        dst_sans = fonts_dir / "BracketSansBold.ttf"
        dst_sans.write_bytes(sys_sans.read_bytes())
        written.append((dst_sans.name, dst_sans.stat().st_size))
    return written


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", type=Path, default=DEFAULT_SRC)
    args = ap.parse_args()
    src: Path = args.src
    if not src.exists():
        sys.exit(f"Source directory not found: {src}")

    (ASSETS / "data").mkdir(parents=True, exist_ok=True)
    n_prompts = extract_prompts_and_audio(src)
    b_names = extract_brackets(src)
    n_cues, n_groups = extract_audio_manifest(src)
    n_avatars, n_ui = extract_sprites(src)
    fonts = extract_fonts(src)
    print(f"Prompts: {n_prompts}")
    print(f"Brackets: {b_names}")
    print(f"Audio cues mapped: {n_cues} (of {n_groups} groups)")
    print(f"Sprites: {n_avatars} avatars, {n_ui} UI graphics")
    print(f"Fonts extracted ({len(fonts)}): {[f[0] for f in fonts]}")


if __name__ == "__main__":
    main()
