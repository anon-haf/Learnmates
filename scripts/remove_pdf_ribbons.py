#!/usr/bin/env python3
"""Remove third-party past-paper website watermarks from PDFs.

This script targets only the watermark families found in this repository's
past-paper collection.  It removes:

* A-PDF ``/Artifact << /Subtype /Watermark ... >> BDC ... EMC`` overlays
  (for example the XtremePapers diagonal ribbon) together with their now
  unreferenced Form XObjects/resources.
* Branded pagination headers (``PMT`` / ``PhysicsAndMathsTutor.com``) inside
  ``/Artifact /Subtype /Header`` blocks.
* Bestexamhelp.com text drawn with a rotated text matrix, including the
  encoded glyph string used by those files, without touching the surrounding
  text block.
* Painted QQAP watermark overlays (mymathscloud and StudentBounty image/text
  streams) while leaving harmless, unpainted stale QQAP state untouched.
* The FPDF PapaCambridge logo draws (positioned 999x156 and 250x26 ``/I1``
  images), including draws nested in Form XObjects, and, as with the other
  families, their unreferenced resources.
* Page and Form XObject overlays for all of the rules above, walking reachable
  form resources recursively while safely handling shared resources/cycles.
* Clickable link annotations pointing at the watermark domains
  papacambridge.com, studentbounty.com, and mymathscloud.com.

Legitimate PDF content, official exam-board links, and other annotations are
preserved.  Files that do not match any rule are left byte-for-byte unchanged.
"""
from __future__ import annotations

import argparse
import collections
import concurrent.futures
import json
import os
import shutil
import sys
import tempfile
import time
from dataclasses import dataclass, field
from urllib.parse import unquote, urlsplit

import pikepdf

# ---------------------------------------------------------------------------
# Targets
# ---------------------------------------------------------------------------

WATERMARK_LINK_DOMAINS = (
    "papacambridge.com",
    "studentbounty.com",
    "mymathscloud.com",
)

# /Artifact /Subtype /Header blocks with one of these /Contents values are
# site branding, not the document's own header/footer.
BRAND_HEADER_CONTENTS = {
    "pmt",
    "physicsandmathstutor",
    "physicsandmathstutor.com",
}

# Plain-text markers used to identify QQAP-drawn site watermark text.
QQAP_TEXT_MARKERS = (
    b"mymathscloud.com",
    b"studentbounty.com",
    b"papacambridge.com",
    b"xtremepapers.com",
    b"bestexamhelp.com",
)

# Bestexamhelp.com is drawn by the PDFs as a 13-glyph string in font C2_0.
# The hex digits below are the exact encoded glyph sequence in all affected
# files.  We also recognise literal/UTF-16 encodings in case a file stores the
# same watermark text directly.
BESTEXAMHELP_HEX_DIGITS = (
    b"00450048005600570048005b00440050004b0048004f00530011004600520050"
)
BESTEXAMHELP_HEX_BYTES = bytes.fromhex(BESTEXAMHELP_HEX_DIGITS.decode("ascii"))
BESTEXAMHELP_TEXT = b"bestexamhelp.com"

FPDF_LOGO_LABEL = b"I1"
FPDF_LOGO_DIMENSIONS = (999, 156)
FPDF_LOGO_MATRIX = (141.73, 0.0, 0.0, 22.13, 439.37, 11.88)
# FPDF 1.81 uses a 250x26 "PAPA CAMBRIDGE" wordmark.  Only the scale part of
# the transform is fixed; page size/duplication changes the translation.
FPDF_WORDMARK_DIMENSIONS = (250, 26)
FPDF_WORDMARK_MATRIX_SCALE = (187.50, 0.0, 0.0, 19.50)
FPDF_LOGO_DIMENSIONS_ALL = (FPDF_LOGO_DIMENSIONS, FPDF_WORDMARK_DIMENSIONS)

# Action-count keys used in reports.
ACTION_KEYS = (
    "watermark_artifacts_removed",
    "brand_header_artifacts_removed",
    "qqap_image_draws_removed",
    "qqap_other_draws_removed",
    "qqap_text_draws_removed",
    "fpdf_logo_draws_removed",
    "bestexamhelp_text_draws_removed",
    "watermark_links_removed",
)

# ---------------------------------------------------------------------------
# Tiny PDF content-stream tokenizer
# ---------------------------------------------------------------------------

_WS = frozenset(b"\x00\t\n\x0c\r ")
_DELIMS = frozenset(b"()<>[]{}/%")
_HEX_DIGITS = frozenset(b"0123456789abcdefABCDEF")
_NUM_CHARS = frozenset(b"+-.0123456789")
import re as _re

_NUMBER_RE = _re.compile(rb"^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$")


class Token:
    __slots__ = ("kind", "start", "end", "raw", "value")

    def __init__(self, kind: str, start: int, end: int, raw: bytes, value=None):
        self.kind = kind
        self.start = start
        self.end = end
        self.raw = raw
        self.value = raw if value is None else value

    def __repr__(self):  # pragma: no cover - debugging aid
        return f"Token({self.kind!r}, {self.start}, {self.end}, {self.raw[:40]!r})"


def _decode_name(raw: bytes) -> bytes:
    """Decode a PDF name token (without the leading slash, with #xx escapes)."""
    inner = raw[1:]
    out = bytearray()
    i = 0
    n = len(inner)
    while i < n:
        c = inner[i]
        if c == 0x23 and i + 2 < n and inner[i + 1] in _HEX_DIGITS and inner[i + 2] in _HEX_DIGITS:
            try:
                out.append(int(inner[i + 1:i + 3], 16))
                i += 3
                continue
            except ValueError:
                pass
        out.append(c)
        i += 1
    return bytes(out)


def _decode_literal_string(raw: bytes) -> bytes:
    """Decode a PDF literal string token, including its outer parentheses."""
    inner = raw[1:-1] if len(raw) >= 2 and raw[0] == 0x28 and raw[-1] == 0x29 else raw
    out = bytearray()
    i = 0
    n = len(inner)
    while i < n:
        c = inner[i]
        if c != 0x5C:  # backslash
            out.append(c)
            i += 1
            continue
        i += 1
        if i >= n:
            break
        c = inner[i]
        if c == 0x6E:  # n
            out.append(0x0A)
            i += 1
        elif c == 0x72:  # r
            out.append(0x0D)
            i += 1
        elif c == 0x74:  # t
            out.append(0x09)
            i += 1
        elif c == 0x62:  # b
            out.append(0x08)
            i += 1
        elif c == 0x66:  # f
            out.append(0x0C)
            i += 1
        elif c in (0x28, 0x29, 0x5C):  # ( ) \
            out.append(c)
            i += 1
        elif c == 0x0D:  # carriage-return line continuation
            i += 1
            if i < n and inner[i] == 0x0A:
                i += 1
        elif c == 0x0A:
            i += 1
        elif 0x30 <= c <= 0x37:  # octal escape, up to 3 digits
            j = i
            while j < n and j < i + 3 and 0x30 <= inner[j] <= 0x37:
                j += 1
            out.append(int(inner[i:j], 8) & 0xFF)
            i = j
        else:
            out.append(c)
            i += 1
    return bytes(out)


def _decode_hex_string(raw: bytes) -> bytes:
    digits = bytearray()
    for c in raw[1:-1] if len(raw) >= 2 and raw[0] == 0x3C and raw[-1] == 0x3E else raw:
        if c in _WHITESPACE_HEX:
            continue
        digits.append(c)
    if len(digits) & 1:
        digits.append(0x30)
    try:
        return bytes.fromhex(digits.decode("ascii"))
    except ValueError:
        return b""


_WHITESPACE_HEX = frozenset(b"\x00\t\n\x0c\r ")


def tokenize_content(data: bytes) -> list[Token]:
    """Tokenize a PDF content stream into whitespace-free tokens.

    The tokenizer understands comments, literal/hex strings, nested
    dictionaries and arrays, names with #xx escapes, operators, numbers, and
    inline images.  Keeping byte offsets lets callers remove exact operator
    groups without re-serialising the rest of the stream.
    """
    tokens: list[Token] = []
    i = 0
    n = len(data)
    while i < n:
        c = data[i]
        if c in _WS:
            i += 1
            continue
        if c == 0x25:  # % comment through end of line
            j = i + 1
            while j < n and data[j] not in (0x0A, 0x0D):
                j += 1
            i = j
            continue
        if c == 0x28:  # literal string ( ... )
            start = i
            i += 1
            depth = 1
            while i < n and depth:
                ch = data[i]
                if ch == 0x5C:  # backslash escapes next byte(s)
                    i += 2
                    continue
                if ch == 0x28:
                    depth += 1
                elif ch == 0x29:
                    depth -= 1
                i += 1
            if i > n:
                i = n
            raw = data[start:i]
            tokens.append(Token("string", start, i, raw, _decode_literal_string(raw)))
            continue
        if c == 0x3C:  # < or << or hex string <...>
            if i + 1 < n and data[i + 1] == 0x3C:
                tokens.append(Token("dict_open", i, i + 2, data[i:i + 2]))
                i += 2
                continue
            start = i
            j = data.find(b">", i + 1)
            if j == -1:
                j = n - 1
            end = min(j + 1, n)
            raw = data[start:end]
            tokens.append(Token("hex", start, end, raw, _decode_hex_string(raw)))
            i = end
            continue
        if c == 0x3E:  # >> 
            if i + 1 < n and data[i + 1] == 0x3E:
                tokens.append(Token("dict_close", i, i + 2, data[i:i + 2]))
                i += 2
            else:
                tokens.append(Token("delim", i, i + 1, data[i:i + 1]))
                i += 1
            continue
        if c == 0x5B:  # [
            tokens.append(Token("array_open", i, i + 1, b"["))
            i += 1
            continue
        if c == 0x5D:  # ]
            tokens.append(Token("array_close", i, i + 1, b"]"))
            i += 1
            continue
        if c in (0x7B, 0x7D):  # { }
            tokens.append(Token("delim", i, i + 1, data[i:i + 1]))
            i += 1
            continue
        if c == 0x2F:  # /Name
            start = i
            i += 1
            while i < n and data[i] not in _WS and data[i] not in _DELIMS:
                i += 1
            raw = data[start:i]
            tokens.append(Token("name", start, i, raw, _decode_name(raw)))
            continue
        if c == 0x29 or c == 0x3E:  # stray close delimiter
            tokens.append(Token("delim", i, i + 1, data[i:i + 1]))
            i += 1
            continue
        # Regular token: number or operator/keyword.
        start = i
        while i < n and data[i] not in _WS and data[i] not in _DELIMS:
            i += 1
        raw = data[start:i]
        if not raw:
            i += 1
            continue
        if _NUMBER_RE.match(raw):
            kind = "number"
            value = raw
        else:
            kind = "word"
            value = raw
        tokens.append(Token(kind, start, i, raw, value))
        # Inline image: BI <dict> ID <binary> EI.  Skip binary data so it
        # cannot be mistaken for content operators.
        if kind == "word" and raw == b"BI":
            j = i
            # Find the ID operator among the inline-image dictionary tokens.
            while j < n:
                while j < n and data[j] in _WS:
                    j += 1
                if j >= n:
                    break
                if data.startswith(b"ID", j) and (j + 2 >= n or data[j + 2] in _WS or data[j + 2] in _DELIMS):
                    j += 2
                    if j < n and data[j] == 0x0D:
                        j += 1
                        if j < n and data[j] == 0x0A:
                            j += 1
                    elif j < n and data[j] in _WS:
                        j += 1
                    # Search for whitespace + EI + whitespace/delimiter/EOF.
                    k = j
                    while True:
                        e = data.find(b"EI", k)
                        if e == -1:
                            end = n
                            break
                        before_ok = e == j or (e > 0 and data[e - 1] in _WS)
                        after = e + 2
                        after_ok = after >= n or data[after] in _WS or data[after] in _DELIMS
                        if before_ok and after_ok:
                            # Keep binary as a non-word token and consume EI.
                            tokens.append(Token("inline_image", j, after, data[j:after], data[j:e]))
                            i = after
                            end = after
                            break
                        k = e + 2
                    if end != j:
                        i = end
                    break
                # Skip one dictionary token in inline image dictionary.
                if data[j] == 0x28:
                    k = j + 1
                    depth = 1
                    while k < n and depth:
                        if data[k] == 0x5C:
                            k += 2
                            continue
                        if data[k] == 0x28:
                            depth += 1
                        elif data[k] == 0x29:
                            depth -= 1
                        k += 1
                    j = k
                elif data[j] == 0x3C:
                    if j + 1 < n and data[j + 1] == 0x3C:
                        j += 2
                    else:
                        k = data.find(b">", j + 1)
                        j = k + 1 if k != -1 else n
                elif data[j] == 0x2F:
                    j += 1
                    while j < n and data[j] not in _WS and data[j] not in _DELIMS:
                        j += 1
                else:
                    j += 1
    return tokens


# ---------------------------------------------------------------------------
# Generic helpers
# ---------------------------------------------------------------------------

def remove_spans(data: bytes, spans: list[tuple[int, int]]) -> bytes:
    """Return *data* with each (start, end) byte span removed."""
    if not spans:
        return data
    merged: list[list[int]] = []
    for s, e in sorted(spans):
        if e <= s:
            continue
        if merged and s <= merged[-1][1]:
            if e > merged[-1][1]:
                merged[-1][1] = e
        else:
            merged.append([s, e])
    parts = []
    pos = 0
    for s, e in merged:
        parts.append(data[pos:s])
        pos = e
    parts.append(data[pos:])
    return b"".join(parts)


def _skip_value(tokens: list[Token], idx: int, stop: int) -> int:
    """Return the token index just after a (possibly composite) PDF value."""
    if idx >= stop:
        return idx
    tok = tokens[idx]
    if tok.kind == "dict_open":
        depth = 1
        i = idx + 1
        while i < stop and depth:
            if tokens[i].kind == "dict_open":
                depth += 1
            elif tokens[i].kind == "dict_close":
                depth -= 1
            i += 1
        return i
    if tok.kind == "array_open":
        depth = 1
        i = idx + 1
        while i < stop and depth:
            if tokens[i].kind == "array_open":
                depth += 1
            elif tokens[i].kind == "array_close":
                depth -= 1
            i += 1
        return i
    return idx + 1


def _dict_lookup(raw_dict_tokens: list[Token], open_idx: int, close_idx: int):
    """Extract selected keys from a flat /Artifact property dictionary."""
    subtype = None
    contents = None
    i = open_idx + 1
    while i < close_idx:
        tok = raw_dict_tokens[i]
        if tok.kind != "name":
            i += 1
            continue
        key = tok.value
        val_idx = i + 1
        if val_idx >= close_idx:
            break
        val = raw_dict_tokens[val_idx]
        if key == b"Subtype" and val.kind == "name":
            subtype = val.value
        elif key == b"Contents" and val.kind in ("string", "hex"):
            contents = val.value
        i = _skip_value(raw_dict_tokens, val_idx, close_idx)
    return subtype, contents


def _decode_text_value(raw: bytes) -> str:
    """Best-effort decode of a PDF string value for brand comparison."""
    if raw.startswith(b"\xfe\xff"):
        raw = raw[2:]
        try:
            return raw.decode("utf-16-be", "ignore")
        except Exception:
            pass
    if raw.startswith(b"\xff\xfe"):
        raw = raw[2:]
        try:
            return raw.decode("utf-16-le", "ignore")
        except Exception:
            pass
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("latin-1", "replace")


def _bytes_contain_marker(raw: bytes) -> bool:
    """Check if decoded PDF string bytes contain a watermark site marker."""
    low = raw.lower()
    if any(m in low for m in QQAP_TEXT_MARKERS):
        return True
    # Try UTF-16 text encodings for hex/literal strings that carry BOM or
    # are even-length UTF-16.  Decoding errors are harmless.
    if len(raw) >= 8:
        for enc in ("utf-16-be", "utf-16-le"):
            try:
                text = raw.decode(enc, "ignore").lower().encode("latin-1", "ignore")
            except Exception:
                continue
            if any(m in text for m in QQAP_TEXT_MARKERS):
                return True
    return False


def _is_bestexamhelp_text_token(tok: Token) -> bool:
    if tok.kind not in ("string", "hex"):
        return False
    if tok.kind == "hex":
        digits = b"".join(tok.raw[1:-1].split()).lower()
        if digits == BESTEXAMHELP_HEX_DIGITS:
            return True
        if tok.value == BESTEXAMHELP_HEX_BYTES:
            return True
    val = tok.value
    low = val.lower()
    if BESTEXAMHELP_TEXT in low:
        return True
    if len(val) >= 8:
        for enc in ("utf-16-be", "utf-16-le"):
            try:
                text = val.decode(enc, "ignore").lower()
            except Exception:
                continue
            if "bestexamhelp.com" in text:
                return True
    return False


def _matches_fpdf_matrix(
    values: list[Token], dimensions: tuple[int, int]
) -> bool:
    try:
        nums = [float(v.raw) for v in values]
    except (TypeError, ValueError):
        return False
    if len(nums) != 6:
        return False
    if dimensions == FPDF_LOGO_DIMENSIONS:
        return all(abs(a - b) < 0.02 for a, b in zip(nums, FPDF_LOGO_MATRIX))
    if dimensions == FPDF_WORDMARK_DIMENSIONS:
        # Match the fixed 187.50 x 19.50 placement scale, allowing any
        # translation.  Translation varies with page geometry/duplication.
        return all(
            abs(nums[i] - b) < 0.02
            for i, b in enumerate(FPDF_WORDMARK_MATRIX_SCALE)
        )
    return False


_BESTEXAMHELP_TEXT_RE = _re.compile(rb"bestexamhelp", _re.I)
_BESTEXAMHELP_HEX_RE = _re.compile(_re.escape(BESTEXAMHELP_HEX_DIGITS), _re.I)


class UnsafeContentError(RuntimeError):
    """Raised when a matched watermark operation cannot be removed safely."""


# ---------------------------------------------------------------------------
# Artifact blocks (A-PDF watermarks + PMT/PhysicsAndMathsTutor headers)
# ---------------------------------------------------------------------------

def _artifact_bdc_target(tokens: list[Token], bdc_idx: int):
    """If *bdc_idx* is a targeted /Artifact BDC, return (action_key, start)."""
    pv = bdc_idx - 1
    if pv < 0 or tokens[pv].kind != "dict_close":
        return None, None
    depth = 0
    j = pv
    while j >= 0:
        if tokens[j].kind == "dict_close":
            depth += 1
        elif tokens[j].kind == "dict_open":
            depth -= 1
            if depth == 0:
                break
        j -= 1
    if j < 0:
        return None, None
    tag_idx = j - 1
    if tag_idx < 0 or tokens[tag_idx].kind != "name" or tokens[tag_idx].value != b"Artifact":
        return None, None
    subtype, contents = _dict_lookup(tokens, j, pv)
    if subtype == b"Watermark":
        return "watermark_artifacts_removed", tokens[tag_idx].start
    if subtype == b"Header" and contents is not None:
        text = _decode_text_value(contents).strip().lower()
        if text in BRAND_HEADER_CONTENTS:
            return "brand_header_artifacts_removed", tokens[tag_idx].start
    return None, None


def strip_brand_artifacts(data: bytes) -> tuple[bytes, collections.Counter]:
    counts: collections.Counter = collections.Counter()
    if b"/Artifact" not in data:
        return data, counts
    if not (b"Watermark" in data or b"PMT" in data or b"PhysicsAndMathsTutor" in data):
        return data, counts
    tokens = tokenize_content(data)
    stack: list[tuple[str | None, int | None]] = []
    spans: list[tuple[int, int]] = []
    for idx, tok in enumerate(tokens):
        if tok.kind != "word":
            continue
        if tok.raw in (b"BDC", b"BMC"):
            target = None
            start = tok.start
            if tok.raw == b"BDC":
                target, start = _artifact_bdc_target(tokens, idx)
            stack.append((target, start))
        elif tok.raw == b"EMC":
            if not stack:
                continue
            target, start = stack.pop()
            if target is not None and start is not None:
                spans.append((start, tok.end))
                counts[target] += 1
    if not spans:
        return data, counts
    return remove_spans(data, spans), counts


# ---------------------------------------------------------------------------
# Bestexamhelp.com rotated text
# ---------------------------------------------------------------------------

def strip_bestexamhelp_text(data: bytes) -> tuple[bytes, collections.Counter]:
    counts: collections.Counter = collections.Counter()
    if not (_BESTEXAMHELP_TEXT_RE.search(data) or _BESTEXAMHELP_HEX_RE.search(data)):
        return data, counts
    tokens = tokenize_content(data)
    spans: list[tuple[int, int]] = []
    for idx, tok in enumerate(tokens):
        if tok.kind != "word" or tok.raw not in (b"Tj", b"'", b'"'):
            continue
        operand_idx = idx - 1
        if operand_idx < 0 or not _is_bestexamhelp_text_token(tokens[operand_idx]):
            continue
        start = tokens[operand_idx].start
        # In the affected files the watermark is exactly:
        #   6 numbers Tm <encoded string> Tj
        # Remove the Tm as well so the rotated matrix cannot affect anything
        # else, but leave the enclosing BT/ET (and all legitimate text) alone.
        if (
            idx >= 8
            and tokens[idx - 2].kind == "word"
            and tokens[idx - 2].raw == b"Tm"
            and all(tokens[k].kind == "number" for k in range(idx - 8, idx - 2))
        ):
            start = tokens[idx - 8].start
        spans.append((start, tok.end))
    if not spans:
        return data, counts
    counts["bestexamhelp_text_draws_removed"] += len(spans)
    return remove_spans(data, spans), counts


# ---------------------------------------------------------------------------
# QQAP painted overlays (painted QQAP image/text only; stale no-op state kept)
# ---------------------------------------------------------------------------

_QQAP_GROUP_ALLOWED_OPS = frozenset({
    b"q", b"Q", b"gs", b"cm", b"Tr", b"Tf", b"rg", b"RG", b"g", b"G",
    b"k", b"K", b"cs", b"CS", b"sc", b"scn", b"SC", b"SCN", b"Tz", b"Ts",
    b"Tw", b"Tc", b"TL", b"Td", b"TD", b"Tm", b"T*", b"BT", b"ET", b"w",
    b"J", b"j", b"M", b"d", b"ri", b"i",
})


def _matched_q_groups(tokens: list[Token]) -> list[tuple[int, int]]:
    stack: list[int] = []
    groups: list[tuple[int, int]] = []
    for idx, tok in enumerate(tokens):
        if tok.kind != "word":
            continue
        if tok.raw == b"q":
            stack.append(idx)
        elif tok.raw == b"Q" and stack:
            groups.append((stack.pop(), idx))
    return groups


def _text_show_is_watermark(tokens: list[Token], idx: int, lower_bound: int) -> bool:
    """Whether the text-showing operator at *idx* draws a branded watermark."""
    op = tokens[idx].raw
    if op in (b"Tj", b"'", b'"'):
        if idx - 1 <= lower_bound:
            return False
        prev = tokens[idx - 1]
        return prev.kind in ("string", "hex") and _bytes_contain_marker(prev.value)
    if op == b"TJ":
        if idx - 1 <= lower_bound or tokens[idx - 1].kind != "array_close":
            return False
        depth = 0
        j = idx - 1
        while j > lower_bound:
            if tokens[j].kind == "array_close":
                depth += 1
            elif tokens[j].kind == "array_open":
                depth -= 1
                if depth == 0:
                    break
            j -= 1
        if depth != 0 or j <= lower_bound:
            return False
        values = bytearray()
        for t in tokens[j + 1:idx - 1]:
            if t.kind in ("string", "hex"):
                values.extend(t.value)
            elif t.kind == "number":
                continue
            else:
                return False
        return bool(values) and _bytes_contain_marker(bytes(values))
    return False


def _qqap_draw_kind(xobjects, name_bytes: bytes) -> str | None:
    """Return 'image'/'other' if *name_bytes* is a QQAP Do target."""
    if not name_bytes.startswith(b"QQAP"):
        return None
    subtype = "other"
    if xobjects is not None:
        try:
            key = "/" + name_bytes.decode("latin1")
            obj = xobjects.get(key)
            if obj is not None and str(obj.get("/Subtype", "")) == "/Image":
                subtype = "image"
        except Exception:
            pass
    return subtype


def strip_qqap_overlays(
    data: bytes, xobjects
) -> tuple[bytes, collections.Counter, int]:
    """Remove painted QQAP watermark draws while preserving other content.

    Returns (new_data, action_counts, unhandled_target_count).  A target count
    > 0 means there is a watermark operation outside a safely removable,
    otherwise-pure QQAP graphics group; the caller should refuse to save that
    file rather than risk damaging legitimate content.
    """
    counts: collections.Counter = collections.Counter()
    if b"QQAP" not in data:
        return data, counts, 0
    tokens = tokenize_content(data)
    if not tokens:
        return data, counts, 0

    candidates: list[tuple[int, int, collections.Counter]] = []
    for qi, q_end in _matched_q_groups(tokens):
        pure = True
        group_counts: collections.Counter = collections.Counter()
        for k in range(qi + 1, q_end):
            tok = tokens[k]
            if tok.kind != "word":
                continue
            op = tok.raw
            if op == b"Do":
                prev = tokens[k - 1] if k > qi else None
                if prev is not None and prev.kind == "name":
                    kind = _qqap_draw_kind(xobjects, prev.value)
                    if kind == "image":
                        group_counts["qqap_image_draws_removed"] += 1
                        continue
                    if kind is not None:
                        group_counts["qqap_other_draws_removed"] += 1
                        continue
                pure = False
                break
            if op in (b"Tj", b"TJ", b"'", b'"'):
                if _text_show_is_watermark(tokens, k, qi):
                    group_counts["qqap_text_draws_removed"] += 1
                    continue
                pure = False
                break
            if op == b"BI":
                pure = False
                break
            if op not in _QQAP_GROUP_ALLOWED_OPS:
                pure = False
                break
        if pure and group_counts:
            candidates.append((qi, q_end, group_counts))

    if not candidates:
        return data, counts, 0

    # Keep only outermost candidates so nested q...Q groups are not removed
    # twice or counted twice.
    selected: list[tuple[int, int, collections.Counter]] = []
    for cand in candidates:
        qi, q_end, _ = cand
        contained = False
        for other in candidates:
            if other is cand:
                continue
            oqi, oq_end, _ = other
            if oqi <= qi and q_end <= oq_end and (oqi < qi or q_end < oq_end):
                contained = True
                break
        if not contained:
            selected.append(cand)

    spans: list[tuple[int, int]] = []
    covered: list[tuple[int, int]] = []
    for qi, q_end, group_counts in selected:
        span = (tokens[qi].start, tokens[q_end].end)
        spans.append(span)
        covered.append((tokens[qi].start, tokens[q_end].end))
        counts.update(group_counts)

    def is_covered(pos: int) -> bool:
        return any(s <= pos < e for s, e in covered)

    # Check for any remaining QQAP image/text watermark operation.
    unhandled = 0
    for idx, tok in enumerate(tokens):
        if tok.kind != "word":
            continue
        op = tok.raw
        if op == b"Do":
            prev = tokens[idx - 1] if idx > 0 else None
            if prev is not None and prev.kind == "name" and _qqap_draw_kind(xobjects, prev.value) is not None:
                if not is_covered(tok.start):
                    unhandled += 1
        elif op in (b"Tj", b"TJ", b"'", b'"'):
            if _text_show_is_watermark(tokens, idx, -1) and not is_covered(tok.start):
                unhandled += 1
    return remove_spans(data, spans), counts, unhandled


# ---------------------------------------------------------------------------
# FPDF PapaCambridge logo draw
# ---------------------------------------------------------------------------

def _fpdf_logo_dimensions(xobjects) -> tuple[int, int] | None:
    if xobjects is None:
        return None
    try:
        image = xobjects.get("/I1")
        if image is None:
            return None
        if str(image.get("/Subtype", "")) != "/Image":
            return None
        dimensions = (int(image.get("/Width", 0)), int(image.get("/Height", 0)))
        return dimensions if dimensions in FPDF_LOGO_DIMENSIONS_ALL else None
    except Exception:
        return None


def _is_fpdf_logo_image_resource(obj) -> bool:
    if obj is None:
        return False
    try:
        if str(obj.get("/Subtype", "")) != "/Image":
            return False
        dimensions = (int(obj.get("/Width", 0)), int(obj.get("/Height", 0)))
        return dimensions in FPDF_LOGO_DIMENSIONS_ALL
    except Exception:
        return False


def strip_fpdf_logo(data: bytes, xobjects) -> tuple[bytes, collections.Counter]:
    counts: collections.Counter = collections.Counter()
    dimensions = _fpdf_logo_dimensions(xobjects)
    if b"/I1" not in data or dimensions is None:
        return data, counts
    tokens = tokenize_content(data)
    spans: list[tuple[int, int]] = []
    for qi, q_end in _matched_q_groups(tokens):
        # Exact isolated group:
        # q 141.73 0 0 22.13 439.37 11.88 cm /I1 Do Q  (999x156)
        # q 187.50 0 0 19.50 <x> <y> cm /I1 Do Q      (250x26)
        if q_end - qi + 1 != 11:
            continue
        if tokens[qi + 7].kind != "word" or tokens[qi + 7].raw != b"cm":
            continue
        if not _matches_fpdf_matrix(tokens[qi + 1:qi + 7], dimensions):
            continue
        if tokens[qi + 8].kind != "name" or tokens[qi + 8].value != FPDF_LOGO_LABEL:
            continue
        if tokens[qi + 9].kind != "word" or tokens[qi + 9].raw != b"Do":
            continue
        spans.append((tokens[qi].start, tokens[q_end].end))
    if not spans:
        return data, counts
    counts["fpdf_logo_draws_removed"] += len(spans)
    return remove_spans(data, spans), counts


# ---------------------------------------------------------------------------
# Watermark-domain link annotations
# ---------------------------------------------------------------------------

def _is_watermark_uri(uri: str) -> bool:
    raw = uri.strip()
    try:
        host = urlsplit(raw).hostname
    except Exception:
        host = None
    if not host:
        try:
            host = urlsplit("//" + raw.lstrip("/")).hostname
        except Exception:
            host = None
    if not host:
        return False
    host = unquote(host).lower().rstrip(".")
    return any(host == domain or host.endswith("." + domain) for domain in WATERMARK_LINK_DOMAINS)


def _is_watermark_link(annotation) -> bool:
    try:
        action = annotation.get("/A")
        if action is None or action.get("/S") is None:
            return False
        if str(action.get("/S")) != "/URI":
            return False
        uri_val = action.get("/URI")
        if uri_val is None:
            return False
        return _is_watermark_uri(str(uri_val))
    except Exception:
        return False


def strip_watermark_links(page) -> int:
    try:
        annots = page.get("/Annots")
    except Exception:
        return 0
    if annots is None:
        return 0
    try:
        items = list(annots)
    except Exception:
        return 0
    kept = []
    removed = 0
    for annotation in items:
        if _is_watermark_link(annotation):
            removed += 1
        else:
            kept.append(annotation)
    if removed:
        if kept:
            page["/Annots"] = pikepdf.Array(kept)
        else:
            try:
                del page["/Annots"]
            except Exception:
                page["/Annots"] = pikepdf.Array([])
    return removed


# ---------------------------------------------------------------------------
# Page and file processing
# ---------------------------------------------------------------------------

def prune_unused_qqap_resources(page) -> int:
    """Drop leftover /QQAP* resource entries that content no longer uses.

    ``remove_unreferenced_resources`` removes the QQAP images/forms/fonts, but
    some qpdf versions retain unused ExtGState entries.  We only prune QQAP*
    names, and only when the remaining page content truly does not reference
    them, so stale no-op QQAP state in otherwise-clean pages (e.g. Jun 2012)
    stays intact.
    """
    resources = page.get("/Resources")
    if resources is None:
        return 0
    categories = ("/XObject", "/Font", "/ExtGState", "/Properties", "/ColorSpace", "/Pattern", "/Shading")
    qqap_entries: list[tuple[object, str]] = []
    for category in categories:
        try:
            sub = resources.get(category)
        except Exception:
            continue
        if sub is None:
            continue
        try:
            keys = list(sub.keys())
        except Exception:
            continue
        for key in keys:
            if str(key).startswith("/QQAP"):
                qqap_entries.append((sub, str(key)))
    if not qqap_entries:
        return 0

    contents = page.get("/Contents")
    if contents is None:
        return 0
    streams = list(contents) if isinstance(contents, pikepdf.Array) else [contents]
    referenced: set[bytes] = set()
    for stream in streams:
        try:
            data = stream.read_bytes()
        except Exception:
            continue
        if b"QQAP" not in data:
            continue
        for tok in tokenize_content(data):
            if tok.kind == "name" and tok.value.startswith(b"QQAP"):
                referenced.add(tok.value)

    removed = 0
    for sub, key in qqap_entries:
        key_bytes = key[1:].encode("latin1", "ignore")
        if key_bytes not in referenced:
            try:
                del sub[key]
                removed += 1
            except Exception:
                pass
    return removed


_TARGET_RESOURCE_CATEGORIES = (
    "/XObject",
    "/Font",
    "/ExtGState",
    "/Properties",
    "/ColorSpace",
    "/Pattern",
    "/Shading",
)


def _shallow_copy_dict(mapping) -> pikepdf.Dictionary:
    clone = pikepdf.Dictionary()
    for key in mapping.keys():
        clone[key] = mapping[key]
    return clone


def _clean_content_data(
    data: bytes, xobjects
) -> tuple[bytes, collections.Counter]:
    counts: collections.Counter = collections.Counter()

    data, c = strip_brand_artifacts(data)
    counts.update(c)

    data, c = strip_bestexamhelp_text(data)
    counts.update(c)

    data, c, unhandled = strip_qqap_overlays(data, xobjects)
    counts.update(c)
    if unhandled:
        raise UnsafeContentError(
            f"{unhandled} QQAP watermark operation(s) could not be "
            "removed inside a safe graphics group"
        )

    data, c = strip_fpdf_logo(data, xobjects)
    counts.update(c)
    return data, counts


def _referenced_resource_names(data: bytes) -> set[bytes]:
    if b"/" not in data:
        return set()
    return {
        tok.value
        for tok in tokenize_content(data)
        if tok.kind == "name"
    }


def prune_unused_target_resources(form, data: bytes) -> int:
    """Drop unreferenced QQAP/FPDF-logo resources from a Form XObject.

    Only target watermark entries whose names no longer appear in the cleaned
    form stream are removed.  Indirect resources/category dictionaries are
    copied first so a shared dictionary owned by another object is never
    altered as a side effect.
    """
    try:
        resources = form.get("/Resources")
    except Exception:
        return 0
    if resources is None or not isinstance(resources, pikepdf.Dictionary):
        return 0

    referenced = _referenced_resource_names(data)
    plans: dict[str, list[str]] = {}
    for category in _TARGET_RESOURCE_CATEGORIES:
        try:
            sub = resources.get(category)
        except Exception:
            continue
        if sub is None or not isinstance(sub, pikepdf.Dictionary):
            continue
        try:
            keys = list(sub.keys())
        except Exception:
            continue
        targets = []
        for key in keys:
            key_s = str(key)
            if not key_s.startswith("/"):
                continue
            name_bytes = key_s[1:].encode("latin1", "ignore")
            if name_bytes in referenced:
                continue
            if key_s.startswith("/QQAP"):
                targets.append(key_s)
            elif category == "/XObject" and key_s == "/I1":
                try:
                    obj = sub[key]
                except Exception:
                    obj = None
                if _is_fpdf_logo_image_resource(obj):
                    targets.append(key_s)
        if targets:
            plans[category] = targets
    if not plans:
        return 0

    try:
        if getattr(resources, "is_indirect", False):
            resources = _shallow_copy_dict(resources)
            form["/Resources"] = resources
    except Exception:
        return 0

    removed = 0
    for category, target_keys in plans.items():
        try:
            sub = resources.get(category)
        except Exception:
            continue
        if sub is None or not isinstance(sub, pikepdf.Dictionary):
            continue
        try:
            if getattr(sub, "is_indirect", False):
                sub = _shallow_copy_dict(sub)
                resources[category] = sub
        except Exception:
            continue
        for key_s in target_keys:
            try:
                del sub[key_s]
                removed += 1
            except Exception:
                pass
    return removed


def clean_form(form) -> tuple[collections.Counter, bool]:
    """Clean one Form XObject content stream and its target resources."""
    counts: collections.Counter = collections.Counter()
    try:
        resources = form.get("/Resources")
    except Exception:
        resources = None
    try:
        xobjects = resources.get("/XObject") if resources is not None else None
    except Exception:
        xobjects = None

    original = form.read_bytes()
    data, counts = _clean_content_data(original, xobjects)
    if data == original:
        return counts, False
    form.write(data if data.strip() else b"")
    prune_unused_target_resources(form, data)
    return counts, True


def _form_identity(form):
    try:
        objgen = form.objgen
    except Exception:
        objgen = (0, 0)
    return objgen if objgen != (0, 0) else ("direct", id(form))


def collect_page_forms(page) -> tuple[dict[object, object], set[object]]:
    """Collect Form XObjects reachable from one page's resource graph.

    Traversal is cycle-safe (visited by form object identity) and only walks
    /Resources -> /XObject -> Form chains, so shared resources are visited once
    per form without touching unrelated objects.
    """
    forms: dict[object, object] = {}
    stack = []
    try:
        root_resources = page.obj.get("/Resources")
    except Exception:
        root_resources = None
    if root_resources is not None:
        stack.append(root_resources)

    while stack:
        resources = stack.pop()
        try:
            xobjects = resources.get("/XObject")
        except Exception:
            xobjects = None
        if xobjects is None:
            continue
        try:
            keys = list(xobjects.keys())
        except Exception:
            continue
        for key in keys:
            try:
                obj = xobjects[key]
            except Exception:
                continue
            try:
                subtype = str(obj.get("/Subtype", ""))
            except Exception:
                continue
            if subtype != "/Form":
                continue
            form_key = _form_identity(obj)
            if form_key in forms:
                continue
            forms[form_key] = obj
            try:
                child_resources = obj.get("/Resources")
            except Exception:
                child_resources = None
            if child_resources is not None:
                stack.append(child_resources)
    return forms, set(forms.keys())


def clean_page(page) -> tuple[collections.Counter, bool, bool]:
    """Clean one page.  Returns (actions, page_changed, content_changed)."""
    counts: collections.Counter = collections.Counter()
    removed_links = strip_watermark_links(page)
    if removed_links:
        counts["watermark_links_removed"] += removed_links

    contents = page.get("/Contents")
    if contents is None:
        return counts, bool(removed_links), False

    is_array = isinstance(contents, pikepdf.Array)
    streams = list(contents) if is_array else [contents]

    resources = page.get("/Resources")
    try:
        xobjects = resources.get("/XObject") if resources is not None else None
    except Exception:
        xobjects = None

    new_stream_items = []
    content_changed = False
    for stream in streams:
        original = stream.read_bytes()
        data, c = _clean_content_data(original, xobjects)
        counts.update(c)

        if data != original:
            content_changed = True
            if is_array:
                if data.strip():
                    stream.write(data)
                    new_stream_items.append(stream)
                # Else: a stream containing only the removed overlay is dropped.
            else:
                stream.write(data if data.strip() else b"")
        elif is_array:
            new_stream_items.append(stream)

    if content_changed and is_array:
        if new_stream_items:
            page["/Contents"] = pikepdf.Array(new_stream_items)
        else:
            # Retain a valid empty content stream rather than an empty array.
            empty_stream = streams[0]
            empty_stream.write(b"")
            page["/Contents"] = pikepdf.Array([empty_stream])

    if content_changed:
        # pikepdf protects shared Resources objects by copying the page's
        # resources before pruning, so doing this per page is safe.
        page.remove_unreferenced_resources()
        prune_unused_qqap_resources(page)

    return counts, content_changed or bool(removed_links), content_changed


@dataclass
class FileTask:
    source: str
    rel_path: str
    output_path: str | None = None
    backup_path: str | None = None
    dry_run: bool = False
    copy_mode: bool = False


def process_file(task: FileTask) -> dict:
    result = {
        "source": task.source,
        "rel": task.rel_path,
        "changed": False,
        "pages_modified": 0,
        "actions": {},
        "error": None,
    }
    try:
        with pikepdf.open(task.source) as pdf:
            total_actions: collections.Counter = collections.Counter()
            pages_modified = 0

            # Collect page-reachable forms before cleaning pages so resource
            # pruning after page cleanup cannot hide a form from traversal.
            all_forms: dict[object, object] = {}
            page_form_keys: list[set[object]] = []
            for page in pdf.pages:
                page_forms, form_keys = collect_page_forms(page)
                for form_key, form in page_forms.items():
                    all_forms.setdefault(form_key, form)
                page_form_keys.append(form_keys)

            page_changed_flags: list[bool] = []
            for page in pdf.pages:
                counts, page_changed, _content_changed = clean_page(page)
                if page_changed:
                    total_actions.update(counts)
                page_changed_flags.append(page_changed)

            changed_form_keys: set[object] = set()
            for form_key, form in all_forms.items():
                counts, form_changed = clean_form(form)
                if form_changed:
                    changed_form_keys.add(form_key)
                    total_actions.update(counts)

            for page_changed, form_keys in zip(page_changed_flags, page_form_keys):
                if page_changed or (form_keys & changed_form_keys):
                    pages_modified += 1

            changed = pages_modified > 0
            result["changed"] = changed
            result["pages_modified"] = pages_modified
            result["actions"] = {
                key: int(total_actions[key])
                for key in ACTION_KEYS
                if total_actions.get(key)
            }

            if not changed:
                if task.copy_mode and not task.dry_run and task.output_path:
                    out_dir = os.path.dirname(task.output_path)
                    if out_dir:
                        os.makedirs(out_dir, exist_ok=True)
                    shutil.copy2(task.source, task.output_path)
                return result

            if task.dry_run:
                return result

            if task.backup_path and not task.copy_mode:
                if os.path.abspath(task.backup_path) == os.path.abspath(task.source):
                    raise RuntimeError("backup path resolves to the source file")
                # Never overwrite an existing backup: on a rerun it preserves
                # the earliest/original file rather than a partially cleaned one.
                if not os.path.exists(task.backup_path):
                    backup_dir = os.path.dirname(task.backup_path)
                    if backup_dir:
                        os.makedirs(backup_dir, exist_ok=True)
                    shutil.copy2(task.source, task.backup_path)

            target = task.output_path if task.copy_mode else task.source
            if not target:
                raise RuntimeError("missing output target")
            target_dir = os.path.dirname(target) or "."
            os.makedirs(target_dir, exist_ok=True)

            before_size = os.path.getsize(task.source)
            source_stat = os.stat(task.source)
            page_count = len(pdf.pages)
            fd, temp_path = tempfile.mkstemp(
                prefix="." + os.path.basename(target) + ".",
                suffix=".tmp",
                dir=target_dir,
            )
            os.close(fd)
            try:
                pdf.save(temp_path)
                try:
                    os.chmod(temp_path, source_stat.st_mode & 0o7777)
                except OSError:
                    pass
                # Sanity check the saved PDF before replacing/copying into place.
                with pikepdf.open(temp_path) as check_pdf:
                    if len(check_pdf.pages) != page_count:
                        raise RuntimeError(
                            f"saved page count mismatch: {len(check_pdf.pages)} != {page_count}"
                        )
                os.replace(temp_path, target)
            except Exception:
                try:
                    os.unlink(temp_path)
                except OSError:
                    pass
                raise
            result["bytes_before"] = before_size
            result["bytes_after"] = os.path.getsize(target)
            if task.copy_mode:
                result["output"] = target
            elif task.backup_path:
                result["backup"] = task.backup_path
            return result
    except Exception as exc:
        result["error"] = f"{type(exc).__name__}: {exc}"
        return result


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def _is_within(path: str, root: str | None) -> bool:
    if not root:
        return False
    try:
        return os.path.commonpath([os.path.abspath(path), os.path.abspath(root)]) == os.path.abspath(root)
    except ValueError:
        return False


def collect_tasks(args) -> list[FileTask]:
    raw_paths = args.paths or ["public/pastpapers"]
    copy_to = os.path.abspath(args.copy_to) if args.copy_to else None
    backup_dir = os.path.abspath(args.backup_dir) if args.backup_dir else None

    entries: list[tuple[str, str]] = []  # (source_path, rel_path)
    seen_sources: set[str] = set()
    for raw in raw_paths:
        root = os.path.abspath(raw)
        if not os.path.exists(root):
            raise SystemExit(f"error: path does not exist: {raw}")
        if os.path.isdir(root):
            if args.recursive:
                for dirpath, dirnames, filenames in os.walk(root):
                    dirnames.sort()
                    filenames.sort()
                    for name in filenames:
                        if not name.lower().endswith(".pdf"):
                            continue
                        source = os.path.join(dirpath, name)
                        if _is_within(source, copy_to) or _is_within(source, backup_dir):
                            continue
                        abs_source = os.path.abspath(source)
                        if abs_source in seen_sources:
                            continue
                        seen_sources.add(abs_source)
                        entries.append((abs_source, os.path.relpath(abs_source, root)))
            else:
                for name in sorted(os.listdir(root)):
                    source = os.path.join(root, name)
                    if not os.path.isfile(source) or not name.lower().endswith(".pdf"):
                        continue
                    if _is_within(source, copy_to) or _is_within(source, backup_dir):
                        continue
                    abs_source = os.path.abspath(source)
                    if abs_source in seen_sources:
                        continue
                    seen_sources.add(abs_source)
                    entries.append((abs_source, name))
        elif os.path.isfile(root):
            if not root.lower().endswith(".pdf"):
                raise SystemExit(f"error: not a PDF file: {raw}")
            abs_source = os.path.abspath(root)
            if abs_source not in seen_sources:
                seen_sources.add(abs_source)
                entries.append((abs_source, os.path.basename(abs_source)))
        else:
            raise SystemExit(f"error: not a file or directory: {raw}")

    tasks: list[FileTask] = []
    used_outputs: dict[str, str] = {}
    used_backups: dict[str, str] = {}
    for source, rel_path in entries:
        task = FileTask(source=source, rel_path=rel_path, dry_run=args.dry_run)
        if copy_to:
            output_path = os.path.abspath(os.path.join(copy_to, rel_path))
            if output_path == source:
                raise SystemExit(f"error: --copy-to would overwrite source: {source}")
            prev = used_outputs.get(output_path)
            if prev is not None and prev != source:
                raise SystemExit(
                    f"error: multiple inputs map to the same --copy-to path: {output_path}"
                )
            used_outputs[output_path] = source
            task.output_path = output_path
            task.copy_mode = True
        if backup_dir:
            backup_path = os.path.abspath(os.path.join(backup_dir, rel_path))
            if backup_path == source:
                raise SystemExit(f"error: --backup-dir resolves to source: {source}")
            prev = used_backups.get(backup_path)
            if prev is not None and prev != source:
                raise SystemExit(
                    f"error: multiple inputs map to the same backup path: {backup_path}"
                )
            used_backups[backup_path] = source
            task.backup_path = backup_path
        tasks.append(task)
    return tasks


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Remove third-party past-paper website watermark ribbons, headers, "
            "logos, text, and link boxes while preserving legitimate content."
        )
    )
    parser.add_argument(
        "paths",
        nargs="*",
        help="PDF files or directories to scan (default: public/pastpapers)",
    )
    parser.add_argument(
        "--recursive",
        action="store_true",
        help="Recurse into subdirectories when a directory path is given",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Report what would change without writing any files",
    )
    parser.add_argument(
        "--copy-to",
        metavar="DIR",
        help="Write cleaned PDFs under DIR instead of modifying inputs",
    )
    parser.add_argument(
        "--backup-dir",
        metavar="DIR",
        help=(
            "In-place mode: back up each changed original under DIR before "
            "replacing it (existing backup files are preserved, never overwritten)"
        ),
    )
    parser.add_argument(
        "--report",
        metavar="JSON",
        help="Write a detailed JSON report to this path",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=max(1, min(8, os.cpu_count() or 1)),
        help="Number of worker processes (default: min(8, CPU count))",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.workers < 1:
        parser.error("--workers must be at least 1")
    if args.copy_to and args.backup_dir:
        parser.error("--copy-to and --backup-dir cannot be used together")

    tasks = collect_tasks(args)
    mode = "dry-run" if args.dry_run else ("copy-to" if args.copy_to else "in-place")
    total = len(tasks)
    if total == 0:
        print("No PDF files found.")
    else:
        print(f"Scanning {total} PDF file(s) in {mode} mode with {args.workers} worker(s)...")
        sys.stdout.flush()

    results: list[dict] = []
    progress_every = max(1, min(1000, total // 10 or 1)) if total > 100 else 0
    if args.workers == 1 or total <= 1:
        for idx, task in enumerate(tasks, 1):
            res = process_file(task)
            results.append(res)
            if progress_every and (idx % progress_every == 0 or idx == total):
                changed_so_far = sum(1 for r in results if r["changed"])
                errors_so_far = sum(1 for r in results if r["error"])
                print(
                    f"  progress {idx}/{total}: changed={changed_so_far}, errors={errors_so_far}",
                    flush=True,
                )
    else:
        chunksize = max(1, min(32, total // (args.workers * 8) or 1))
        with concurrent.futures.ProcessPoolExecutor(max_workers=args.workers) as executor:
            for idx, res in enumerate(executor.map(process_file, tasks, chunksize=chunksize), 1):
                results.append(res)
                if progress_every and (idx % progress_every == 0 or idx == total):
                    changed_so_far = sum(1 for r in results if r["changed"])
                    errors_so_far = sum(1 for r in results if r["error"])
                    print(
                        f"  progress {idx}/{total}: changed={changed_so_far}, errors={errors_so_far}",
                        flush=True,
                    )

    changed_results = [r for r in results if r["changed"] and not r["error"]]
    error_results = [r for r in results if r["error"]]
    totals: collections.Counter = collections.Counter()
    for res in changed_results:
        totals.update(res["actions"])
    total_pages_modified = sum(r["pages_modified"] for r in changed_results)

    report = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "mode": mode,
        "paths": args.paths or ["public/pastpapers"],
        "copy_to": os.path.abspath(args.copy_to) if args.copy_to else None,
        "backup_dir": os.path.abspath(args.backup_dir) if args.backup_dir else None,
        "workers": args.workers,
        "files_scanned": len(results),
        "files_changed": len(changed_results),
        "files_unchanged": len(results) - len(changed_results) - len(error_results),
        "files_with_errors": len(error_results),
        "pages_modified": total_pages_modified,
        "actions": {key: int(totals.get(key, 0)) for key in ACTION_KEYS},
        "errors": [
            {"source": r["source"], "rel": r["rel"], "error": r["error"]}
            for r in error_results
        ],
        "changed_files": [
            {
                "source": r["source"],
                "rel": r["rel"],
                "pages_modified": r["pages_modified"],
                "actions": r["actions"],
                **({"bytes_before": r["bytes_before"], "bytes_after": r["bytes_after"]} if "bytes_before" in r else {}),
                **({"output": r["output"]} if "output" in r else {}),
                **({"backup": r["backup"]} if "backup" in r else {}),
            }
            for r in sorted(changed_results, key=lambda x: x["rel"])
        ],
    }

    if args.report:
        report_path = os.path.abspath(args.report)
        report_dir = os.path.dirname(report_path)
        if report_dir:
            os.makedirs(report_dir, exist_ok=True)
        with open(report_path, "w", encoding="utf-8") as fh:
            json.dump(report, fh, indent=2, sort_keys=False)
            fh.write("\n")

    print(
        f"Done: scanned={report['files_scanned']} changed={report['files_changed']} "
        f"unchanged={report['files_unchanged']} errors={report['files_with_errors']} "
        f"pages_modified={report['pages_modified']}"
    )
    action_labels = {
        "watermark_artifacts_removed": "watermark artifacts removed",
        "brand_header_artifacts_removed": "brand header artifacts removed",
        "qqap_image_draws_removed": "QQAP image draws removed",
        "qqap_other_draws_removed": "QQAP other draws removed",
        "qqap_text_draws_removed": "QQAP watermark text draws removed",
        "fpdf_logo_draws_removed": "FPDF PapaCambridge logo draws removed",
        "bestexamhelp_text_draws_removed": "bestexamhelp rotated text draws removed",
        "watermark_links_removed": "watermark-domain links removed",
    }
    for key in ACTION_KEYS:
        value = report["actions"][key]
        if value:
            print(f"  {action_labels[key]}: {value}")
    if error_results:
        print("Errors:", file=sys.stderr)
        for res in error_results[:30]:
            print(f"  {res['rel']}: {res['error']}", file=sys.stderr)
        if len(error_results) > 30:
            print(f"  ... and {len(error_results) - 30} more", file=sys.stderr)
    if args.report:
        print(f"Report written to {os.path.abspath(args.report)}")
    return 1 if error_results else 0


if __name__ == "__main__":
    raise SystemExit(main())


