#!/usr/bin/env python3
"""
Darken light annotation (ink) colours — without touching the background.

Intended for the *_inverted.pdf files (white/light background): after
inversion, some pen colours (bright cyan, lime, olive-yellow ...) end
up pale and hard to read on white.  This script finds those light
*ink* colours and darkens them a bit, leaving everything else alone.

How it works (lossless, vector-only — same approach as the inversion):
  * The content stream is tokenised and only the numeric operands of
    colour-setting operators (sc / SC / rg / RG / g / G) may be edited;
    every path, coordinate and other operator is preserved byte-for-byte.
  * Each colour-setting is classified by what it actually *paints*:
      - a full-page fill               -> background   (never changed)
      - a full-width, paper-thin rect  -> ruled lines  (never changed)
      - anything else (handwriting, diagrams, underlines) -> annotation
    A colour occurrence used for background/lines is never darkened,
    even if the same RGB value is also used for ink elsewhere.
  * An annotation colour is darkened only when its perceived
    luminance  L = 0.2126*R + 0.7152*G + 0.0722*B  exceeds
    --threshold (default 0.55).  All components are scaled by
    threshold/L, which lands the luminance exactly on the threshold
    (brightest colours are darkened most, hue is preserved).
  * Pure white (1,1,1) is never darkened, and pages whose background
    is dark are skipped entirely (on a dark background, light ink is
    the readable kind — darkening it would be wrong).

Usage:
    python3 darken_light_annotations.py            # all *_inverted.pdf in cwd
    python3 darken_light_annotations.py FILE.pdf   # one file
    python3 darken_light_annotations.py --dry-run  # report only, write nothing
    python3 darken_light_annotations.py --threshold 0.5

Output naming:  foo_inverted.pdf -> foo_inverted_contrast.pdf
                foo.pdf          -> foo_contrast.pdf
"""
import argparse
import re
import sys
from decimal import Decimal
from pathlib import Path

import pikepdf

# --------------------------------------------------------------------------
# Tunables
# --------------------------------------------------------------------------
DEFAULT_THRESHOLD = Decimal("0.55")   # max perceived luminance for ink
PURE_WHITE = Decimal("0.999")         # >= this on every channel: leave alone

NUMBER_RE = re.compile(rb'^[+-]?(?:\d+\.\d*|\.\d+|\d+)$')
WHITESPACE = b'\x00\t\n\x0c\r '
DELIMITERS = b'()<>[]{}/%'

FILL_OPS = {b'f', b'F', b'f*', b'B', b'B*', b'b', b'b*'}
STROKE_OPS = {b'S', b's', b'B', b'B*', b'b', b'b*'}
PAINT_OPS = FILL_OPS | STROKE_OPS
PATH_OPS = {b'm', b'l', b'c', b'v', b'y', b're', b'h'}
COLOR_OPS = {b'sc', b'SC', b'scn', b'SCN', b'rg', b'RG', b'g', b'G', b'k', b'K'}


# --------------------------------------------------------------------------
# Content-stream tokeniser (spans preserved so untouched bytes stay intact)
# --------------------------------------------------------------------------
def tokenize(data: bytes):
    i, n = 0, len(data)
    while i < n:
        c = data[i]
        if c in WHITESPACE:
            i += 1
            continue
        if c == 0x25:  # comment
            while i < n and data[i] not in b'\r\n':
                i += 1
            continue
        start = i
        if c == 0x2F:  # /name
            i += 1
            while i < n and data[i] not in WHITESPACE and data[i] not in DELIMITERS:
                i += 1
            yield ('name', start, i, data[start:i])
        elif c == 0x28:  # (literal string)
            depth, i = 1, i + 1
            while i < n and depth > 0:
                if data[i] == 0x5C:
                    i += 2
                    continue
                if data[i] == 0x28:
                    depth += 1
                elif data[i] == 0x29:
                    depth -= 1
                i += 1
            yield ('string', start, i, data[start:i])
        elif c == 0x3C:  # <hexstring> or <<dict>>
            if i + 1 < n and data[i + 1] == 0x3C:
                i += 2
                yield ('dict-start', start, i, data[start:i])
            else:
                i += 1
                while i < n and data[i] != 0x3E:
                    i += 1
                if i < n:
                    i += 1
                yield ('hexstring', start, i, data[start:i])
        elif c == 0x3E:  # > or >>
            i += 2 if i + 1 < n and data[i + 1] == 0x3E else 1
            yield ('other', start, i, data[start:i])
        elif c == 0x5B:
            i += 1
            yield ('array-start', start, i, data[start:i])
        elif c == 0x5D:
            i += 1
            yield ('array-end', start, i, data[start:i])
        elif c in b'{}':
            i += 1
            yield ('other', start, i, data[start:i])
        else:
            while i < n and data[i] not in WHITESPACE and data[i] not in DELIMITERS:
                i += 1
            text = data[start:i]
            yield ('number' if NUMBER_RE.match(text) else 'operator',
                   start, i, text)


# --------------------------------------------------------------------------
# Colour spaces: name -> ('gray'|'rgb'|'cmyk'|None)
# --------------------------------------------------------------------------
def page_colorspaces(page):
    result = {}
    try:
        cs_dict = page.Resources.get('/ColorSpace')
    except Exception:
        return result
    if cs_dict is None:
        return result
    for key in cs_dict.keys():
        value = cs_dict[key]
        kind = None
        if isinstance(value, pikepdf.Array) and len(value) >= 1:
            head = str(value[0])
            if head == '/ICCBased' and len(value) >= 2:
                try:
                    kind = {1: 'gray', 3: 'rgb', 4: 'cmyk'}.get(int(value[1].N))
                except Exception:
                    kind = None
            elif head in ('/DeviceGray', '/CalGray'):
                kind = 'gray'
            elif head in ('/DeviceRGB', '/CalRGB'):
                kind = 'rgb'
            elif head == '/DeviceCMYK':
                kind = 'cmyk'
        elif isinstance(value, pikepdf.Name):
            kind = {'/DeviceGray': 'gray', '/CalGray': 'gray',
                    '/DeviceRGB': 'rgb', '/CalRGB': 'rgb',
                    '/DeviceCMYK': 'cmyk'}.get(str(value))
        result[str(key)] = kind
    return result


def kind_of_colorspace(cs_name, cs_map, n_operands):
    if cs_name:
        if cs_name in cs_map and cs_map[cs_name]:
            return cs_map[cs_name]
        named = {'/DeviceGray': 'gray', '/CalGray': 'gray',
                 '/DeviceRGB': 'rgb', '/CalRGB': 'rgb',
                 '/DeviceCMYK': 'cmyk'}.get(cs_name)
        if named:
            return named
    return {1: 'gray', 3: 'rgb', 4: 'cmyk'}.get(n_operands)


def compose(outer, inner):
    """Matrix applying `inner` first, then `outer`.
    Matrices are (a,b,c,d,e,f): x'=a*x+c*y+e, y'=b*x+d*y+f."""
    oa, ob, oc, od, oe, of = outer
    ia, ib, ic, id_, ie, if_ = inner
    return (oa * ia + oc * ib, ob * ia + od * ib,
            oa * ic + oc * id_, ob * ic + od * id_,
            oa * ie + oc * if_ + oe, ob * ie + od * if_ + of)


# --------------------------------------------------------------------------
# Per-page processing
# --------------------------------------------------------------------------
class ColourRecord:
    __slots__ = ('op', 'kind', 'tokens', 'rgb', 'usage')

    def __init__(self, op, kind, tokens):
        self.op = op                # b'sc', b'SC', ...
        self.kind = kind            # 'gray' | 'rgb' | 'cmyk' | None
        self.tokens = tokens        # [(start,end,Decimal), ...] numeric operands
        self.usage = set()          # 'ink' | 'background' | 'line'
        self.rgb = self._to_rgb()

    def _to_rgb(self):
        if self.kind is None or not self.tokens:
            return None
        v = [t[2] for t in self.tokens]
        if self.kind == 'gray' and len(v) >= 1:
            return (v[0], v[0], v[0])
        if self.kind == 'rgb' and len(v) >= 3:
            return (v[0], v[1], v[2])
        if self.kind == 'cmyk' and len(v) >= 4:
            c, m, y, k = v[:4]
            return ((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
        return None

    def luminance(self):
        if self.rgb is None:
            return None
        r, g, b = self.rgb
        return Decimal('0.2126') * r + Decimal('0.7152') * g + Decimal('0.0722') * b


def analyse_page(data, cs_map, page_w, page_h):
    """Scan one content stream.

    Returns (records, edits_builder_data) where records is a list of
    ColourRecord with .usage filled in.  Actual edits are decided by
    the caller (needs the page background luminance first).
    """
    records = []
    operands = []                    # tokens since last operator (depth 0)
    depth = 0
    stack = []                       # q/Q: (fill_rec, stroke_rec, fill_cs, stroke_cs, ctm)
    fill_rec = stroke_rec = None
    fill_cs = stroke_cs = None
    ctm = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    identity = True

    # current path being constructed (transformed bbox + rects)
    px0 = py0 = float('inf')
    px1 = py1 = float('-inf')
    rects = []                       # transformed (w, h) per `re` in this path
    has_path = False

    def add_point(x, y):
        nonlocal px0, py0, px1, py1, has_path
        if identity:
            tx, ty = x, y
        else:
            a, b, c, d, e, f = ctm
            tx, ty = a * x + c * y + e, b * x + d * y + f
        if tx < px0: px0 = tx
        if tx > px1: px1 = tx
        if ty < py0: py0 = ty
        if ty > py1: py1 = ty
        has_path = True
        return tx, ty

    def numbers():
        return [float(t[3]) for t in operands if t[0] == 'number']

    for kind, start, end, text in tokenize(data):
        if kind in ('array-start', 'dict-start'):
            depth += 1
            continue
        if kind in ('array-end', 'dict-end'):
            depth -= 1
            if depth == 0:
                operands.append(('other', start, end, text))
            continue
        if depth > 0:
            continue
        if kind != 'operator':
            operands.append((kind, start, end, text))
            continue

        op = text
        if op == b'q':
            stack.append((fill_rec, stroke_rec, fill_cs, stroke_cs, ctm, identity))
        elif op == b'Q':
            if stack:
                fill_rec, stroke_rec, fill_cs, stroke_cs, ctm, identity = stack.pop()
        elif op == b'cs':
            fill_cs = next((t[3].decode('ascii', 'replace') for t in operands
                            if t[0] == 'name'), None)
        elif op == b'CS':
            stroke_cs = next((t[3].decode('ascii', 'replace') for t in operands
                              if t[0] == 'name'), None)
        elif op == b'cm':
            vals = numbers()
            if len(vals) == 6:
                ctm = compose(ctm, tuple(vals))
                identity = (ctm == (1.0, 0.0, 0.0, 1.0, 0.0, 0.0))
        elif op in COLOR_OPS:
            nums = [(t[1], t[2], Decimal(t[3].decode('ascii')))
                    for t in operands if t[0] == 'number']
            is_fill = op.islower()
            if op in (b'rg', b'RG'):
                ckind = 'rgb'
            elif op in (b'g', b'G'):
                ckind = 'gray'
            elif op in (b'k', b'K'):
                ckind = 'cmyk'
            else:  # sc / SC / scn / SCN: depends on current colour space
                cs_name = fill_cs if is_fill else stroke_cs
                ckind = kind_of_colorspace(cs_name, cs_map, len(nums))
            rec = ColourRecord(op, ckind, nums)
            records.append(rec)
            if is_fill:
                fill_rec = rec
            else:
                stroke_rec = rec
        elif op == b're':
            vals = numbers()
            if len(vals) == 4:
                x, y, w, h = vals
                corners = [add_point(cx, cy) for cx, cy in
                           ((x, y), (x + w, y), (x, y + h), (x + w, y + h))]
                xs = [c[0] for c in corners]
                ys = [c[1] for c in corners]
                rects.append((max(xs) - min(xs), max(ys) - min(ys)))
        elif op in (b'm', b'l', b'c', b'v', b'y'):
            vals = numbers()
            for i in range(0, len(vals) - 1, 2):
                add_point(vals[i], vals[i + 1])
        elif op in PAINT_OPS:
            label = 'ink'
            if rects:
                def is_fullpage(r):
                    return r[0] >= 0.99 * page_w and r[1] >= 0.99 * page_h

                def is_line(r):
                    return r[0] >= 0.99 * page_w and r[1] <= 2.0
                if all(is_fullpage(r) for r in rects):
                    label = 'background'
                elif all(is_line(r) for r in rects):
                    label = 'line'
            elif has_path and (px1 - px0) >= 0.99 * page_w and (py1 - py0) >= 0.99 * page_h:
                label = 'background'
            if op in FILL_OPS and fill_rec is not None:
                fill_rec.usage.add(label)
            if op in STROKE_OPS and stroke_rec is not None:
                stroke_rec.usage.add(label)
            px0 = py0 = float('inf')
            px1 = py1 = float('-inf')
            rects = []
            has_path = False
        elif op == b'n':  # end path, no paint (also ends a clipping path)
            px0 = py0 = float('inf')
            px1 = py1 = float('-inf')
            rects = []
            has_path = False
        operands = []
    return records


def page_is_light_background(records):
    """True unless a full-page background colour says this page is dark."""
    bg_lums = [r.luminance() for r in records
               if 'background' in r.usage and r.luminance() is not None]
    if not bg_lums:
        return True   # no background found: proceed (documented behaviour)
    return min(bg_lums) > Decimal('0.7')


def format_decimal(d: Decimal) -> bytes:
    text = format(d.quantize(Decimal('0.0000001')), 'f')
    if '.' in text:
        text = text.rstrip('0').rstrip('.')
    return text.encode('ascii') if text not in ('', '-0') else b'0'


def edits_for_page(data, records, threshold):
    """Return (new_data, n_changed_records, changes) for one page."""
    if not page_is_light_background(records):
        return data, 0, []
    edits = []
    changes = []
    for rec in records:
        # Only pure annotation ink: never background/lines, never unused.
        if rec.usage != {'ink'}:
            continue
        lum = rec.luminance()
        if lum is None or lum <= threshold:
            continue
        if rec.rgb is not None and all(c >= PURE_WHITE for c in rec.rgb):
            continue  # pure white is background's colour: leave it
        factor = threshold / lum
        new_vals = []
        # CMYK fallback: scale C/M/Y by `factor`, restore K afterwards.
        for _, _, val in rec.tokens:
            new = val * factor
            if new > 1:
                new = Decimal(1)
            if new < 0:
                new = Decimal(0)
            new_vals.append(new)
        if rec.kind == 'cmyk' and len(new_vals) == 4:
            new_vals[3] = rec.tokens[3][2]  # keep K unchanged
        for (s, e, _), new in zip(rec.tokens, new_vals):
            edits.append((s, e, format_decimal(new)))
        changes.append((rec.rgb, tuple(new_vals), lum))
    if not edits:
        return data, 0, []
    out = bytearray()
    pos = 0
    for s, e, repl in sorted(edits):
        out += data[pos:s]
        out += repl
        pos = e
    out += data[pos:]
    return bytes(out), len(changes), changes


# --------------------------------------------------------------------------
# File driver
# --------------------------------------------------------------------------
def page_content_bytes(page) -> bytes:
    contents = page.Contents
    if isinstance(contents, pikepdf.Array):
        return b''.join(s.read_bytes() for s in contents)
    return contents.read_bytes()


def page_size(page):
    try:
        mb = page.MediaBox
        return abs(float(mb[2]) - float(mb[0])), abs(float(mb[3]) - float(mb[1]))
    except Exception:
        return 595.2756, 841.8898


def process_pdf(src: Path, dst: Path, threshold, dry_run=False):
    pdf = pikepdf.open(src)
    total_changes = 0
    seen = {}
    for page in pdf.pages:
        data = page_content_bytes(page)
        cs_map = page_colorspaces(page)
        w, h = page_size(page)
        records = analyse_page(data, cs_map, w, h)
        new_data, n_changes, changes = edits_for_page(data, records, threshold)
        total_changes += n_changes
        for old_rgb, new_vals, lum in changes:
            key = (tuple(str(c) for c in old_rgb), tuple(str(c) for c in new_vals))
            seen[key] = seen.get(key, 0) + 1
        if n_changes and not dry_run:
            page.Contents = pdf.make_stream(new_data)
    if not dry_run:
        pdf.save(dst, object_stream_mode=pikepdf.ObjectStreamMode.preserve,
                 compress_streams=True)
    pdf.close()
    return total_changes, seen


def output_path(src: Path) -> Path:
    return src.with_name(src.stem + '_contrast.pdf')


def collect_inputs(args) -> list:
    files = []
    for arg in args:
        p = Path(arg)
        if p.is_dir():
            files += sorted(p.glob('*_inverted.pdf'))
        elif p.is_file():
            files.append(p)
        else:
            print(f'warning: no such file or directory: {p}', file=sys.stderr)
    # de-duplicate, keep order; drop any accidental *_contrast inputs from globs
    out, seen = [], set()
    for f in files:
        if f in seen:
            continue
        seen.add(f)
        out.append(f)
    return out


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[1])
    ap.add_argument('paths', nargs='*',
                    help='PDF files (or a directory); default: *_inverted.pdf in cwd')
    ap.add_argument('--threshold', type=Decimal, default=DEFAULT_THRESHOLD,
                    help=f'max perceived luminance for ink (default {DEFAULT_THRESHOLD})')
    ap.add_argument('--dry-run', action='store_true',
                    help='report what would change, write nothing')
    args = ap.parse_args(argv)

    files = collect_inputs(args.paths) if args.paths else \
        collect_inputs(['.'])
    files = [f for f in files if '_contrast' not in f.stem]
    if not files:
        print('No input PDFs found (expected *_inverted.pdf in the current directory).')
        return 1
    for src in files:
        dst = output_path(src)
        n, seen = process_pdf(src, dst, args.threshold, dry_run=args.dry_run)
        verb = 'would darken' if args.dry_run else 'darkened'
        print(f'{src.name}: {verb} {n} light ink colour setting(s)')
        for (old, new), cnt in sorted(seen.items(), key=lambda kv: -kv[1]):
            fmt = lambda vals: tuple(round(float(x), 4) for x in vals)
            print(f'    x{cnt:<4} RGB{fmt(old)} -> {fmt(new)}')
        if not args.dry_run:
            print(f'    -> {dst.name} ({dst.stat().st_size} bytes)')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
