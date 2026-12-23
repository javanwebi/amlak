"""COLMAP sparse/dense output parser and metric camera-trajectory spatial graph builder.

Parses real COLMAP `cameras.txt`, `images.txt`, and `points3D.txt` text reconstructions,
computes world camera centers C = -R^T t, estimates ground plane elevation, and builds
walkable floor waypoints (`ground_step`) and doorway transitions (`room_entry`) from the
real reconstructed 3D camera path + homeowner room-transition markers.
"""

from __future__ import annotations

from dataclasses import dataclass, asdict
import math
from pathlib import Path
from typing import Dict, List, Optional, Tuple


@dataclass
class ColmapCamera:
    camera_id: int
    model: str
    width: int
    height: int
    params: List[float]


@dataclass
class ColmapImagePose:
    image_id: int
    qw: float
    qx: float
    qy: float
    qz: float
    tx: float
    ty: float
    tz: float
    camera_id: int
    name: str
    center_xyz: Tuple[float, float, float]
    forward_xyz: Tuple[float, float, float]
    num_triangulated_pts: int


@dataclass
class ColmapPoint3D:
    point_id: int
    xyz: Tuple[float, float, float]
    rgb: Tuple[int, int, int]
    error: float
    track_length: int


def quat_to_rot_matrix(qw: float, qx: float, qy: float, qz: float) -> List[List[float]]:
    """Convert COLMAP Hamilton quaternion (qw, qx, qy, qz) to 3x3 world-to-camera R."""
    norm = math.sqrt(qw * qw + qx * qx + qy * qy + qz * qz) or 1.0
    w, x, y, z = qw / norm, qx / norm, qy / norm, qz / norm
    return [
        [1.0 - 2.0 * (y * y + z * z), 2.0 * (x * y - z * w), 2.0 * (x * z + y * w)],
        [2.0 * (x * y + z * w), 1.0 - 2.0 * (x * x + z * z), 2.0 * (y * z - x * w)],
        [2.0 * (x * z - y * w), 2.0 * (y * z + x * w), 1.0 - 2.0 * (x * x + y * y)],
    ]


def camera_center_and_forward(
    r_wc: List[List[float]], t_wc: Tuple[float, float, float]
) -> Tuple[Tuple[float, float, float], Tuple[float, float, float]]:
    """Compute world camera center C = -R^T t and forward +Z_cam axis in world space.

    Note: In COLMAP's OpenCV convention, +Y points down and +Z points forward.
    We convert to Three.js Y-up right-handed world space by negating Y and Z:
      world_three = (x_colmap, -y_colmap, -z_colmap).
    """
    tx, ty, tz = t_wc
    cx = -(r_wc[0][0] * tx + r_wc[1][0] * ty + r_wc[2][0] * tz)
    cy = -(r_wc[0][1] * tx + r_wc[1][1] * ty + r_wc[2][1] * tz)
    cz = -(r_wc[0][2] * tx + r_wc[1][2] * ty + r_wc[2][2] * tz)

    # Row 2 of R is camera +Z axis in world coordinates (COLMAP convention)
    fx, fy, fz = r_wc[2][0], r_wc[2][1], r_wc[2][2]
    f_norm = math.sqrt(fx * fx + fy * fy + fz * fz) or 1.0
    # Convert COLMAP OpenCV (+Y down, +Z forward) -> Three.js (+Y up, -Z forward)
    return (
        (round(cx, 5), round(-cy, 5), round(-cz, 5)),
        (round(fx / f_norm, 5), round(-fy / f_norm, 5), round(-fz / f_norm, 5)),
    )


def parse_cameras_txt(path: Path) -> Dict[int, ColmapCamera]:
    cameras: Dict[int, ColmapCamera] = {}
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) < 5:
            continue
        cam_id = int(parts[0])
        cameras[cam_id] = ColmapCamera(
            camera_id=cam_id,
            model=parts[1],
            width=int(parts[2]),
            height=int(parts[3]),
            params=[float(x) for x in parts[4:]],
        )
    return cameras


def parse_images_txt(path: Path) -> List[ColmapImagePose]:
    lines = path.read_text(encoding="utf-8").splitlines()
    images: List[ColmapImagePose] = []
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        i += 1
        if not line or line.startswith("#"):
            continue
        parts = line.split(maxsplit=9)
        if len(parts) < 10:
            continue
        image_id = int(parts[0])
        qw, qx, qy, qz = (float(parts[1]), float(parts[2]), float(parts[3]), float(parts[4]))
        tx, ty, tz = (float(parts[5]), float(parts[6]), float(parts[7]))
        cam_id = int(parts[8])
        name = parts[9].strip()

        pts_line = ""
        while i < len(lines):
            candidate = lines[i].strip()
            i += 1
            if candidate.startswith("#"):
                continue
            pts_line = candidate
            break
        tri_pts = 0
        if pts_line:
            tokens = pts_line.split()
            for idx in range(2, len(tokens), 3):
                if tokens[idx] != "-1":
                    tri_pts += 1

        rot = quat_to_rot_matrix(qw, qx, qy, qz)
        center, forward = camera_center_and_forward(rot, (tx, ty, tz))
        images.append(
            ColmapImagePose(
                image_id=image_id,
                qw=qw,
                qx=qx,
                qy=qy,
                qz=qz,
                tx=tx,
                ty=ty,
                tz=tz,
                camera_id=cam_id,
                name=name,
                center_xyz=center,
                forward_xyz=forward,
                num_triangulated_pts=tri_pts,
            )
        )
    images.sort(key=lambda im: im.name)
    return images


def parse_points3d_txt(path: Path) -> List[ColmapPoint3D]:
    points: List[ColmapPoint3D] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) < 8:
            continue
        pid = int(parts[0])
        xyz = (float(parts[1]), -float(parts[2]), -float(parts[3]))
        rgb = (int(parts[4]), int(parts[5]), int(parts[6]))
        err = float(parts[7])
        track_len = max(0, (len(parts) - 8) // 2)
        points.append(ColmapPoint3D(point_id=pid, xyz=xyz, rgb=rgb, error=err, track_length=track_len))
    return points


def _dist3(a: Tuple[float, float, float], b: Tuple[float, float, float]) -> float:
    return math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2)


def _median(vals: List[float], fallback: float = 0.0) -> float:
    if not vals:
        return fallback
    s = sorted(vals)
    mid = len(s) // 2
    return s[mid] if len(s) % 2 == 1 else 0.5 * (s[mid - 1] + s[mid])


def build_spatial_manifest(
    images: List[ColmapImagePose],
    points: List[ColmapPoint3D],
    frame_space_map: Dict[str, Dict[str, str]],
    default_eye_height: float = 1.45,
) -> Dict[str, object]:
    """Build real walkable 3D waypoints, ground height, and room-entry edges from COLMAP poses."""
    if not images:
        raise ValueError("COLMAP did not register any camera poses.")

    # Estimate floor Y from lower 15th percentile of dense/sparse 3D points or eye-height below cameras
    cam_ys = [im.center_xyz[1] for im in images]
    cam_median_y = _median(cam_ys, 0.0)
    pt_ys = sorted(pt.xyz[1] for pt in points)
    if len(pt_ys) >= 20:
        floor_y = pt_ys[max(0, int(len(pt_ys) * 0.08))]
        if floor_y > cam_median_y - 0.35:
            floor_y = cam_median_y - default_eye_height
    else:
        floor_y = cam_median_y - default_eye_height

    # Downsample camera trajectory into walkable spatial waypoints (~0.75m spacing or space transition)
    nodes: List[Dict[str, object]] = []
    last_pos: Optional[Tuple[float, float, float]] = None
    last_space_id: Optional[str] = None

    for idx, im in enumerate(images):
        meta = frame_space_map.get(im.name) or frame_space_map.get(Path(im.name).name) or {}
        space_id = meta.get("spaceId", "front_door")
        space_name = meta.get("spaceName", "درب ورودی")
        space_preset = meta.get("spacePreset", "front_door")

        is_space_change = space_id != last_space_id
        is_first = idx == 0
        is_last = idx == len(images) - 1
        dist_from_last = _dist3(im.center_xyz, last_pos) if last_pos else 999.0

        if is_first or is_space_change or dist_from_last >= 0.65 or is_last:
            node_id = f"wp_{len(nodes) + 1:03d}_{space_id}"
            look_at = (
                round(im.center_xyz[0] + im.forward_xyz[0] * 1.8, 4),
                round(im.center_xyz[1] + im.forward_xyz[1] * 0.6, 4),
                round(im.center_xyz[2] + im.forward_xyz[2] * 1.8, 4),
            )
            nodes.append(
                {
                    "id": node_id,
                    "imageName": im.name,
                    "spaceId": space_id,
                    "spaceName": space_name,
                    "spacePreset": space_preset,
                    "position": [round(v, 4) for v in im.center_xyz],
                    "forward": [round(v, 4) for v in im.forward_xyz],
                    "lookAt": list(look_at),
                    "groundY": round(floor_y, 4),
                    "triangulatedPoints": im.num_triangulated_pts,
                }
            )
            last_pos = im.center_xyz
            last_space_id = space_id

    # Build bidirectional floor navigation edges + doorway room_entry edges along the true walking path
    edges: List[Dict[str, object]] = []
    for i in range(len(nodes) - 1):
        a = nodes[i]
        b = nodes[i + 1]
        pa = a["position"]
        pb = b["position"]
        dx = float(pb[0]) - float(pa[0])
        dz = float(pb[2]) - float(pa[2])
        dist = math.sqrt(dx * dx + dz * dz)
        yaw_deg = math.degrees(math.atan2(dx, -dz))
        is_room_entry = a["spaceId"] != b["spaceId"]

        # Place ground arrow 45% toward the next waypoint on floor plane
        arrow_pos = [
            round(float(pa[0]) + dx * 0.45, 4),
            round(floor_y + 0.05, 4),
            round(float(pa[2]) + dz * 0.45, 4),
        ]
        edges.append(
            {
                "id": f"edge_{a['id']}_to_{b['id']}",
                "fromNodeId": a["id"],
                "toNodeId": b["id"],
                "kind": "room_entry" if is_room_entry else "ground_step",
                "labelFa": f"ورود به {b['spaceName']}" if is_room_entry else f"حرکت به سمت {b['spaceName']}",
                "roomPreset": b["spacePreset"],
                "distanceMeters": round(dist, 3),
                "yawDeg": round(yaw_deg, 2),
                "floorPosition": arrow_pos,
            }
        )

        rev_arrow = [
            round(float(pb[0]) - dx * 0.45, 4),
            round(floor_y + 0.05, 4),
            round(float(pb[2]) - dz * 0.45, 4),
        ]
        edges.append(
            {
                "id": f"edge_{b['id']}_to_{a['id']}",
                "fromNodeId": b["id"],
                "toNodeId": a["id"],
                "kind": "room_entry" if is_room_entry else "ground_step",
                "labelFa": f"بازگشت به {a['spaceName']}" if is_room_entry else "بازگشت در مسیر",
                "roomPreset": a["spacePreset"],
                "distanceMeters": round(dist, 3),
                "yawDeg": round((yaw_deg + 180.0) % 360.0 - 180.0, 2),
                "floorPosition": rev_arrow,
            }
        )

    mean_reproj = (
        sum(p.error for p in points) / max(1, len(points))
        if points
        else 0.0
    )

    return {
        "schemaVersion": 1,
        "engine": "colmap_sfm_plus_3d_gaussian_splatting",
        "floorY": round(floor_y, 4),
        "startNodeId": nodes[0]["id"],
        "registeredImagesCount": len(images),
        "sparsePointsCount": len(points),
        "meanReprojectionErrorPx": round(mean_reproj, 3),
        "nodes": nodes,
        "edges": edges,
    }


def export_manifest_json(manifest: Dict[str, object]) -> str:
    import json

    return json.dumps(manifest, ensure_ascii=False, indent=2)
