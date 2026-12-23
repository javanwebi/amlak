"""Standard 32-byte `.splat` (antimatter15) encoder, decoder, and Gaussian `.ply` converter.

Binary record layout (32 bytes per Gaussian splat, little-endian):
  - float32[3] position (x, y, z) — 12 bytes
  - float32[3] scale    (sx, sy, sz) — 12 bytes (linear world units, exp(log_scale))
  - uint8[4]   color    (r, g, b, a) — 4 bytes  (SH DC converted to [0..255], sigmoid(opacity)*255)
  - uint8[4]   rot      (rw, rx, ry, rz) — 4 bytes  (normalized quaternion mapped [-1, 1] -> [0..255])
"""

from __future__ import annotations

import math
from pathlib import Path
import struct
from typing import Dict, List, Tuple

SPLAT_BYTES_PER_RECORD = 32
SH_C0 = 0.28209479177387814


def _sigmoid(x: float) -> float:
    if x >= 32.0:
        return 1.0
    if x <= -32.0:
        return 0.0
    return 1.0 / (1.0 + math.exp(-x))


def _clamp_u8(val: float) -> int:
    return max(0, min(255, int(round(val))))


def encode_splats(records: List[Dict[str, Tuple[float, ...]]]) -> bytes:
    """Encode a list of Gaussian records into standard 32-byte `.splat` bytes.

    Automatically sorts splats by descending volume * opacity so progressive streaming
    renders the largest structural Gaussians first.
    """
    enriched = []
    for rec in records:
        pos = rec["position"]
        scl = rec["scale"]
        rgba = rec["rgba"]
        rot = rec["rot"]
        weight = abs(float(scl[0]) * float(scl[1]) * float(scl[2])) * (float(rgba[3]) / 255.0)
        enriched.append((weight, pos, scl, rgba, rot))
    enriched.sort(key=lambda item: item[0], reverse=True)

    buf = bytearray(len(enriched) * SPLAT_BYTES_PER_RECORD)
    offset = 0
    for _, pos, scl, rgba, rot in enriched:
        # Three.js Y-up coordinate flip from COLMAP/3DGS (+Y down, +Z forward -> +Y up, -Z forward)
        struct.pack_into(
            "<6f4B4B",
            buf,
            offset,
            float(pos[0]),
            float(pos[1]),
            float(pos[2]),
            max(1e-5, float(scl[0])),
            max(1e-5, float(scl[1])),
            max(1e-5, float(scl[2])),
            _clamp_u8(rgba[0]),
            _clamp_u8(rgba[1]),
            _clamp_u8(rgba[2]),
            _clamp_u8(rgba[3]),
            _clamp_u8(rot[0]),
            _clamp_u8(rot[1]),
            _clamp_u8(rot[2]),
            _clamp_u8(rot[3]),
        )
        offset += SPLAT_BYTES_PER_RECORD
    return bytes(buf)


def validate_splat_bytes(data: bytes) -> Dict[str, object]:
    if not data or len(data) % SPLAT_BYTES_PER_RECORD != 0:
        raise ValueError(
            f"Invalid .splat size ({len(data)} bytes); expected non-empty multiple of {SPLAT_BYTES_PER_RECORD}."
        )
    count = len(data) // SPLAT_BYTES_PER_RECORD
    min_xyz = [math.inf, math.inf, math.inf]
    max_xyz = [-math.inf, -math.inf, -math.inf]
    for i in range(count):
        x, y, z = struct.unpack_from("<3f", data, i * SPLAT_BYTES_PER_RECORD)
        if not (math.isfinite(x) and math.isfinite(y) and math.isfinite(z)):
            raise ValueError(f"Non-finite coordinate at splat index {i}")
        min_xyz[0], max_xyz[0] = min(min_xyz[0], x), max(max_xyz[0], x)
        min_xyz[1], max_xyz[1] = min(min_xyz[1], y), max(max_xyz[1], y)
        min_xyz[2], max_xyz[2] = min(min_xyz[2], z), max(max_xyz[2], z)
    return {
        "splatCount": count,
        "byteLength": len(data),
        "boundsMin": [round(v, 4) for v in min_xyz],
        "boundsMax": [round(v, 4) for v in max_xyz],
    }


_PLY_TYPES = {
    "float": ("f", 4),
    "float32": ("f", 4),
    "double": ("d", 8),
    "float64": ("d", 8),
    "uchar": ("B", 1),
    "uint8": ("B", 1),
    "char": ("b", 1),
    "int8": ("b", 1),
    "ushort": ("H", 2),
    "uint16": ("H", 2),
    "short": ("h", 2),
    "int16": ("h", 2),
    "int": ("i", 4),
    "int32": ("i", 4),
    "uint": ("I", 4),
    "uint32": ("I", 4),
}


def convert_gaussian_ply_to_splat(ply_path: Path, out_splat_path: Path, flip_colmap_yz: bool = True) -> Dict[str, object]:
    """Convert standard 3DGS `point_cloud.ply` (binary_little_endian or ascii) -> `.splat`."""
    raw = ply_path.read_bytes()
    marker = b"end_header\n"
    idx = raw.find(marker)
    if idx < 0:
        marker = b"end_header\r\n"
        idx = raw.find(marker)
    if idx < 0:
        raise ValueError("PLY header end_header not found.")

    header_text = raw[:idx].decode("ascii", errors="replace")
    body = raw[idx + len(marker) :]

    fmt = ""
    vertex_count = 0
    in_vertex = False
    props: List[Tuple[str, str, int]] = []

    for line in header_text.splitlines():
        parts = line.strip().split()
        if not parts:
            continue
        if parts[0] == "format":
            fmt = parts[1]
        elif parts[0] == "element":
            in_vertex = parts[1] == "vertex"
            if in_vertex:
                vertex_count = int(parts[2])
        elif parts[0] == "property" and in_vertex:
            ptype, pname = parts[1], parts[2]
            if ptype not in _PLY_TYPES:
                raise ValueError(f"Unsupported PLY vertex property type: {ptype}")
            sc, sz = _PLY_TYPES[ptype]
            props.append((pname, sc, sz))

    if vertex_count <= 0:
        raise ValueError("PLY contains zero vertices.")

    prop_index = {name: i for i, (name, _, _) in enumerate(props)}
    records: List[Dict[str, Tuple[float, ...]]] = []

    def row_to_record(vals: Tuple[float, ...]) -> Dict[str, Tuple[float, ...]]:
        x = float(vals[prop_index["x"]])
        y = float(vals[prop_index["y"]])
        z = float(vals[prop_index["z"]])
        if flip_colmap_yz:
            y, z = -y, -z

        if "scale_0" in prop_index:
            sx = math.exp(min(6.0, float(vals[prop_index["scale_0"]])))
            sy = math.exp(min(6.0, float(vals[prop_index["scale_1"]])))
            sz = math.exp(min(6.0, float(vals[prop_index["scale_2"]])))
        else:
            sx = sy = sz = 0.02

        if "f_dc_0" in prop_index:
            r = (0.5 + SH_C0 * float(vals[prop_index["f_dc_0"]])) * 255.0
            g = (0.5 + SH_C0 * float(vals[prop_index["f_dc_1"]])) * 255.0
            b = (0.5 + SH_C0 * float(vals[prop_index["f_dc_2"]])) * 255.0
        elif "red" in prop_index:
            r = float(vals[prop_index["red"]])
            g = float(vals[prop_index["green"]])
            b = float(vals[prop_index["blue"]])
        else:
            r = g = b = 180.0

        alpha = _sigmoid(float(vals[prop_index["opacity"]])) * 255.0 if "opacity" in prop_index else 245.0

        if "rot_0" in prop_index:
            rw = float(vals[prop_index["rot_0"]])
            rx = float(vals[prop_index["rot_1"]])
            ry = float(vals[prop_index["rot_2"]])
            rz = float(vals[prop_index["rot_3"]])
            if flip_colmap_yz:
                ry, rz = -ry, -rz
            qlen = math.sqrt(rw * rw + rx * rx + ry * ry + rz * rz) or 1.0
            rot_u8 = (
                (rw / qlen) * 128.0 + 128.0,
                (rx / qlen) * 128.0 + 128.0,
                (ry / qlen) * 128.0 + 128.0,
                (rz / qlen) * 128.0 + 128.0,
            )
        else:
            rot_u8 = (255.0, 128.0, 128.0, 128.0)

        return {
            "position": (x, y, z),
            "scale": (sx, sy, sz),
            "rgba": (r, g, b, alpha),
            "rot": rot_u8,
        }

    if fmt == "binary_little_endian":
        struct_fmt = "<" + "".join(sc for _, sc, _ in props)
        stride = struct.calcsize(struct_fmt)
        for v_idx in range(vertex_count):
            vals = struct.unpack_from(struct_fmt, body, v_idx * stride)
            records.append(row_to_record(vals))
    elif fmt == "ascii":
        text_lines = body.decode("ascii", errors="replace").splitlines()
        for line in text_lines[:vertex_count]:
            parts = line.strip().split()
            if len(parts) < len(props):
                continue
            vals = tuple(float(p) for p in parts[: len(props)])
            records.append(row_to_record(vals))
    else:
        raise ValueError(f"Unsupported PLY format '{fmt}'; expected binary_little_endian or ascii.")

    splat_bytes = encode_splats(records)
    out_splat_path.parent.mkdir(parents=True, exist_ok=True)
    out_splat_path.write_bytes(splat_bytes)
    return validate_splat_bytes(splat_bytes)
