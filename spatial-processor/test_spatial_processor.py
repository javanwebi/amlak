"""Unit tests for BamYazd independent COLMAP + 3DGS spatial-processor utilities.

Verifies real COLMAP text parsing, metric camera centers, walkable floor waypoints &
doorway transitions (`build_spatial_manifest`), standard 3DGS PLY -> 32-byte `.splat`
conversion + binary validation, and honest GPU capability probing.
"""

from __future__ import annotations

from pathlib import Path
import struct
import tempfile
import unittest

from colmap_io import (
    build_spatial_manifest,
    parse_cameras_txt,
    parse_images_txt,
    parse_points3d_txt,
)
from reconstruct_pipeline import check_runtime_capabilities
from splat_io import convert_gaussian_ply_to_splat, validate_splat_bytes


class SpatialProcessorTests(unittest.TestCase):
    def test_colmap_txt_parsing_and_spatial_walkthrough_graph(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            (tdir / "cameras.txt").write_text(
                "# Camera list\n"
                "1 OPENCV 1280 720 960.0 960.0 640.0 360.0 -0.04 0.01 0 0\n",
                encoding="utf-8",
            )
            # Three registered cameras moving along +Z in COLMAP (meaning -Z in Three.js)
            # At floor y_colmap = +1.45 -> Three.js floorY = -1.45
            (tdir / "images.txt").write_text(
                "# Image list\n"
                "1 1 0 0 0 0 0 0 1 kf_0001.jpg\n"
                "100 200 1 110 210 2\n"
                "2 1 0 0 0 0 0 -1.2 1 kf_0002.jpg\n"
                "120 220 1 130 230 2\n"
                "3 1 0 0 0 0 0 -2.6 1 kf_0003.jpg\n"
                "140 240 1 150 250 2\n",
                encoding="utf-8",
            )
            # 25 points around floor (y_colmap = +1.45 => y_three = -1.45) and walls
            pts_lines = ["# 3D points"]
            for pid in range(1, 26):
                y_colmap = 1.45 if pid <= 10 else -0.5
                pts_lines.append(f"{pid} {pid * 0.1} {y_colmap} 2.0 210 195 170 0.42 1 0 2 0")
            (tdir / "points3D.txt").write_text("\n".join(pts_lines) + "\n", encoding="utf-8")

            cams = parse_cameras_txt(tdir / "cameras.txt")
            imgs = parse_images_txt(tdir / "images.txt")
            pts = parse_points3d_txt(tdir / "points3D.txt")

            self.assertEqual(len(cams), 1)
            self.assertEqual(cams[1].model, "OPENCV")
            self.assertEqual(len(imgs), 3)
            self.assertEqual(imgs[0].center_xyz, (0.0, 0.0, 0.0))
            # COLMAP t=(0,0,-1.2) -> C_colmap=(0,0,1.2) -> Three.js=(0,0,-1.2)
            self.assertAlmostEqual(imgs[1].center_xyz[2], -1.2, places=3)
            self.assertAlmostEqual(imgs[2].center_xyz[2], -2.6, places=3)

            manifest = build_spatial_manifest(
                imgs,
                pts,
                frame_space_map={
                    "kf_0001.jpg": {"spaceId": "front_door", "spaceName": "درب ورودی", "spacePreset": "front_door"},
                    "kf_0002.jpg": {"spaceId": "entrance_hall", "spaceName": "هال ورودی", "spacePreset": "hallway"},
                    "kf_0003.jpg": {"spaceId": "living_room", "spaceName": "پذیرایی", "spacePreset": "living_room"},
                },
            )
            self.assertAlmostEqual(float(manifest["floorY"]), -1.45, places=2)
            nodes = manifest["nodes"]
            edges = manifest["edges"]
            self.assertEqual(len(nodes), 3)
            # Room transitions produce room_entry edges with doorway labels
            room_entries = [e for e in edges if e["kind"] == "room_entry"]
            self.assertGreaterEqual(len(room_entries), 2)
            self.assertIn("ورود به هال ورودی", [e["labelFa"] for e in room_entries])
            self.assertIn("ورود به پذیرایی", [e["labelFa"] for e in room_entries])

    def test_ply_to_splat_binary_conversion_and_validation(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tdir = Path(tmp)
            ply_path = tdir / "point_cloud.ply"
            splat_path = tdir / "scene.splat"

            # Binary little-endian Gaussian PLY with 2 splats
            header = (
                "ply\n"
                "format binary_little_endian 1.0\n"
                "element vertex 2\n"
                "property float x\n"
                "property float y\n"
                "property float z\n"
                "property float f_dc_0\n"
                "property float f_dc_1\n"
                "property float f_dc_2\n"
                "property float opacity\n"
                "property float scale_0\n"
                "property float scale_1\n"
                "property float scale_2\n"
                "property float rot_0\n"
                "property float rot_1\n"
                "property float rot_2\n"
                "property float rot_3\n"
                "end_header\n"
            ).encode("ascii")
            row1 = struct.pack("<14f", 1.0, -1.2, -2.5, 1.0, 0.5, -0.5, 2.5, -2.0, -2.0, -2.0, 1.0, 0.0, 0.0, 0.0)
            row2 = struct.pack("<14f", -0.5, 0.0, -1.0, 0.0, 1.0, 1.0, 1.2, -1.5, -1.5, -1.5, 1.0, 0.0, 0.0, 0.0)
            ply_path.write_bytes(header + row1 + row2)

            stats = convert_gaussian_ply_to_splat(ply_path, splat_path, flip_colmap_yz=True)
            self.assertEqual(stats["splatCount"], 2)
            self.assertEqual(stats["byteLength"], 64)
            recheck = validate_splat_bytes(splat_path.read_bytes())
            self.assertEqual(recheck["splatCount"], 2)

    def test_capability_check_reports_honest_host_state(self) -> None:
        caps = check_runtime_capabilities()
        self.assertIn("ready", caps)
        self.assertIn("hasGpu", caps)
        self.assertIn("missing", caps)
        # On GPU-less systems, ready MUST be False rather than faked True
        if not caps["hasGpu"]:
            self.assertFalse(caps["ready"])
            self.assertGreater(len(caps["missing"]), 0)


if __name__ == "__main__":
    unittest.main()
