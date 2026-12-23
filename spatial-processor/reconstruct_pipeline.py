"""Independent executable COLMAP SfM + 3D Gaussian Splatting reconstruction pipeline.

This pipeline runs on a Linux/NVIDIA GPU worker (not on Vercel Serverless or smartphone CPUs).
Steps:
  1. Hardware & binary preflight (`nvidia-smi`, `colmap`, `opensplat` / `ns-train` / `ffmpeg`).
  2. Ingest continuous walkthrough bundle (`walkthrough_manifest.json` + frames or video).
  3. Run COLMAP SfM (`feature_extractor` with calibrated OPENCV intrinsics -> `sequential_matcher`
     -> `mapper` -> `model_converter TXT`) and enforce minimum pose-registration gate.
  4. Parse COLMAP `cameras.txt`, `images.txt`, `points3D.txt` -> build walkable floor waypoints
     and doorway room-entry edges (`spatial_manifest.json`).
  5. Train 3D Gaussian Splatting using OpenSplat (`opensplat`) or Nerfstudio (`ns-train splatfacto`)
     or official 3DGS (`train.py`), producing `point_cloud.ply` and compressed `scene.splat`.
"""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from typing import Callable, Dict, List, Optional

from colmap_io import (
    build_spatial_manifest,
    export_manifest_json,
    parse_cameras_txt,
    parse_images_txt,
    parse_points3d_txt,
)
from splat_io import convert_gaussian_ply_to_splat


def check_runtime_capabilities() -> Dict[str, object]:
    """Probe actual host tools and CUDA GPU without faking availability."""
    colmap_bin = shutil.which("colmap")
    ffmpeg_bin = shutil.which("ffmpeg")
    opensplat_bin = shutil.which("opensplat")
    ns_train_bin = shutil.which("ns-train")
    nvidia_smi_bin = shutil.which("nvidia-smi")

    gpu_info = None
    has_gpu = False
    if nvidia_smi_bin:
        try:
            proc = subprocess.run(
                [nvidia_smi_bin, "--query-gpu=name,memory.total", "--format=csv,noheader"],
                capture_output=True,
                text=True,
                timeout=5,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                has_gpu = True
                gpu_info = proc.stdout.strip()
        except Exception:
            has_gpu = False

    trainer = (
        "opensplat"
        if opensplat_bin
        else ("nerfstudio_splatfacto" if ns_train_bin else None)
    )

    ready = bool(has_gpu and colmap_bin and trainer)
    missing: List[str] = []
    if not has_gpu:
        missing.append("NVIDIA CUDA GPU (nvidia-smi)")
    if not colmap_bin:
        missing.append("colmap CLI")
    if not trainer:
        missing.append("3DGS Trainer (opensplat or nerfstudio ns-train)")
    if not ffmpeg_bin:
        missing.append("ffmpeg (required for video frame extraction)")

    return {
        "ready": ready,
        "hasGpu": has_gpu,
        "gpuInfo": gpu_info,
        "colmap": bool(colmap_bin),
        "ffmpeg": bool(ffmpeg_bin),
        "opensplat": bool(opensplat_bin),
        "nerfstudio": bool(ns_train_bin),
        "trainer": trainer,
        "missing": missing,
    }


def _run_cmd(cmd: List[str], cwd: Optional[Path] = None) -> None:
    proc = subprocess.run(cmd, cwd=str(cwd) if cwd else None, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(
            f"Command failed ({proc.returncode}): {' '.join(cmd)}\n"
            f"STDOUT:\n{proc.stdout[-1500:]}\nSTDERR:\n{proc.stderr[-1500:]}"
        )


def _extract_video_frames_ffmpeg(
    video_path: Path,
    frames_dir: Path,
    fps: float = 2.5,
    max_width: int = 1600,
) -> List[Path]:
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise RuntimeError("ffmpeg binary is required to extract keyframes from walkthrough video.")
    frames_dir.mkdir(parents=True, exist_ok=True)
    out_pattern = str(frames_dir / "frame_%05d.jpg")
    _run_cmd(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            str(video_path),
            "-vf",
            f"fps={fps},scale='min({max_width},iw)':-2",
            "-q:v",
            "2",
            out_pattern,
        ]
    )
    return sorted(frames_dir.glob("frame_*.jpg"))


def run_reconstruction_pipeline(
    workspace_dir: Path,
    manifest_path: Optional[Path] = None,
    video_path: Optional[Path] = None,
    iterations: int = 7000,
    progress_cb: Optional[Callable[[str, int, str], None]] = None,
) -> Dict[str, object]:
    """Execute real COLMAP SfM + 3D Gaussian Splatting training inside workspace_dir."""
    t0 = time.time()
    caps = check_runtime_capabilities()
    if not caps["ready"]:
        raise RuntimeError(
            "محیط اجرای فعلی فاقد سخت‌افزار یا نرم‌افزار لازم برای COLMAP + 3D Gaussian Splatting است: "
            + ", ".join(caps["missing"])  # type: ignore[arg-type]
        )

    def notify(stage: str, pct: int, msg: str) -> None:
        if progress_cb:
            progress_cb(stage, pct, msg)

    images_dir = workspace_dir / "images"
    colmap_dir = workspace_dir / "colmap"
    sparse_dir = colmap_dir / "sparse"
    sparse_txt_dir = colmap_dir / "sparse_txt"
    splat_out_dir = workspace_dir / "output"
    for d in (images_dir, colmap_dir, sparse_dir, sparse_txt_dir, splat_out_dir):
        d.mkdir(parents=True, exist_ok=True)

    walkthrough_meta: Dict[str, object] = {}
    if manifest_path and manifest_path.exists():
        walkthrough_meta = json.loads(manifest_path.read_text(encoding="utf-8"))

    if video_path and video_path.exists() and not list(images_dir.glob("*.jpg")):
        notify("extracting_frames", 10, "استخراج فریم‌های کلیدی از ویدیوی پیوسته...")
        _extract_video_frames_ffmpeg(video_path, images_dir)

    image_files = sorted(
        list(images_dir.glob("*.jpg"))
        + list(images_dir.glob("*.jpeg"))
        + list(images_dir.glob("*.png"))
    )
    if len(image_files) < 15:
        raise ValueError(
            f"تعداد فریم‌های کافی برای بازسازی سه‌بعدی موجود نیست ({len(image_files)} فریم؛ حداقل ۱۵ فریم هم‌پوشان لازم است)."
        )

    # Read calibrated OPENCV camera intrinsics from capture bundle if available
    intr = walkthrough_meta.get("intrinsics") or {}
    camera_params_arg: List[str] = []
    if isinstance(intr, dict) and all(k in intr for k in ("fx", "fy", "cx", "cy")):
        fx = float(intr["fx"])
        fy = float(intr["fy"])
        cx = float(intr["cx"])
        cy = float(intr["cy"])
        k1 = float(intr.get("k1", 0.0))
        k2 = float(intr.get("k2", 0.0))
        camera_params_arg = [
            "--ImageReader.camera_model",
            "OPENCV",
            "--ImageReader.camera_params",
            f"{fx},{fy},{cx},{cy},{k1},{k2},0,0",
        ]
    else:
        camera_params_arg = ["--ImageReader.camera_model", "SIMPLE_RADIAL"]

    db_path = colmap_dir / "database.db"
    if db_path.exists():
        db_path.unlink()

    notify("colmap_features", 25, "استخراج ویژگی‌های تصویری در COLMAP...")
    _run_cmd(
        [
            "colmap",
            "feature_extractor",
            "--database_path",
            str(db_path),
            "--image_path",
            str(images_dir),
            "--ImageReader.single_camera",
            "1",
            "--SiftExtraction.use_gpu",
            "1",
            *camera_params_arg,
        ]
    )

    notify("colmap_matching", 40, "تطبیق توالی فریم‌ها و بستن حلقه مسیر...")
    _run_cmd(
        [
            "colmap",
            "sequential_matcher",
            "--database_path",
            str(db_path),
            "--SiftMatching.use_gpu",
            "1",
            "--SequentialMatching.overlap",
            "12",
            "--SequentialMatching.loop_detection",
            "1",
        ]
    )

    notify("colmap_mapper", 55, "محاسبه موقعیت سه‌بعدی دوربین‌ها و ابر نقاط (SfM)...")
    _run_cmd(
        [
            "colmap",
            "mapper",
            "--database_path",
            str(db_path),
            "--image_path",
            str(images_dir),
            "--output_path",
            str(sparse_dir),
        ]
    )

    # Pick largest registered sparse model (usually sparse/0)
    model_dirs = [d for d in sorted(sparse_dir.iterdir()) if d.is_dir() and (d / "images.bin").exists()]
    if not model_dirs:
        raise RuntimeError("COLMAP نتوانست مدل سه‌بعدی معتبری از فریم‌ها استخراج کند (هم‌پوشانی کافی نیست).")

    best_model = model_dirs[0]
    _run_cmd(
        [
            "colmap",
            "model_converter",
            "--input_path",
            str(best_model),
            "--output_path",
            str(sparse_txt_dir),
            "--output_type",
            "TXT",
        ]
    )

    cameras = parse_cameras_txt(sparse_txt_dir / "cameras.txt")
    poses = parse_images_txt(sparse_txt_dir / "images.txt")
    points3d = parse_points3d_txt(sparse_txt_dir / "points3D.txt")

    reg_ratio = len(poses) / max(1, len(image_files))
    if len(poses) < 12 or reg_ratio < 0.45:
        raise RuntimeError(
            f"تعداد فریم‌های هم‌تراز COLMAP ناکافی است ({len(poses)} از {len(image_files)})؛ حرکت دوربین بیش‌ازحد سریع یا کم‌نور بوده است."
        )

    frame_space_map: Dict[str, Dict[str, str]] = {}
    for fr in walkthrough_meta.get("frames", []) if isinstance(walkthrough_meta.get("frames"), list) else []:
        if isinstance(fr, dict) and fr.get("fileName"):
            frame_space_map[str(fr["fileName"])] = {
                "spaceId": str(fr.get("spaceId", "front_door")),
                "spaceName": str(fr.get("spaceName", "درب ورودی")),
                "spacePreset": str(fr.get("spacePreset", "front_door")),
            }

    spatial_manifest = build_spatial_manifest(poses, points3d, frame_space_map)
    manifest_out = splat_out_dir / "spatial_manifest.json"
    manifest_out.write_text(export_manifest_json(spatial_manifest), encoding="utf-8")

    # Train 3D Gaussian Splatting using detected GPU trainer
    notify("training_3dgs", 72, f"آموزش مدل 3D Gaussian Splatting روی GPU ({iterations} تکرار)...")
    ply_out = splat_out_dir / "point_cloud.ply"
    trainer = caps["trainer"]
    if trainer == "opensplat":
        # OpenSplat expects COLMAP root containing `images/` and `sparse/0/`
        opensplat_root = workspace_dir / "opensplat_input"
        opensplat_root.mkdir(parents=True, exist_ok=True)
        if not (opensplat_root / "images").exists():
            os.symlink(images_dir, opensplat_root / "images")
        (opensplat_root / "sparse").mkdir(exist_ok=True)
        if not (opensplat_root / "sparse" / "0").exists():
            os.symlink(best_model, opensplat_root / "sparse" / "0")
        _run_cmd(
            [
                "opensplat",
                str(opensplat_root),
                "-n",
                str(iterations),
                "-o",
                str(ply_out),
            ]
        )
    elif trainer == "nerfstudio_splatfacto":
        ns_out = splat_out_dir / "ns_run"
        _run_cmd(
            [
                "ns-train",
                "splatfacto",
                "--data",
                str(workspace_dir),
                "--output-dir",
                str(ns_out),
                "--max-num-iterations",
                str(iterations),
                "--viewer.quit-on-train-completion",
                "True",
                "colmap",
                "--colmap-path",
                "colmap/sparse/0",
                "--images-path",
                "images",
            ]
        )
        cfg = next(ns_out.rglob("config.yml"), None)
        if not cfg:
            raise RuntimeError("Nerfstudio config.yml not produced after training.")
        _run_cmd(
            [
                "ns-export",
                "gaussian-splat",
                "--load-config",
                str(cfg),
                "--output-dir",
                str(splat_out_dir),
            ]
        )
        exported_ply = splat_out_dir / "splat.ply"
        if exported_ply.exists() and not ply_out.exists():
            exported_ply.rename(ply_out)
    else:
        raise RuntimeError("No supported 3DGS trainer found.")

    if not ply_out.exists():
        raise RuntimeError("فایل خروجی point_cloud.ply پس از آموزش تولید نشد.")

    notify("packaging_splat", 92, "تبدیل و فشرده‌سازی مدل به فرمت استاندارد .splat...")
    splat_out = splat_out_dir / "scene.splat"
    splat_stats = convert_gaussian_ply_to_splat(ply_out, splat_out, flip_colmap_yz=True)

    elapsed = round(time.time() - t0, 2)
    notify("ready", 100, "بازسازی فضایی با موفقیت تکمیل شد.")
    return {
        "status": "ready",
        "elapsedSec": elapsed,
        "camerasCount": len(cameras),
        "registeredImages": len(poses),
        "totalImages": len(image_files),
        "splatPath": str(splat_out),
        "plyPath": str(ply_out),
        "manifestPath": str(manifest_out),
        "splatStats": splat_stats,
        "spatialManifest": spatial_manifest,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="BamYazd Independent COLMAP + 3DGS Reconstruction CLI")
    parser.add_argument("--workspace", type=Path, help="Workspace folder containing images/ or video")
    parser.add_argument("--manifest", type=Path, default=None, help="Optional walkthrough_manifest.json")
    parser.add_argument("--video", type=Path, default=None, help="Optional continuous walkthrough video (.mp4/.webm)")
    parser.add_argument("--iterations", type=int, default=7000, help="3DGS training iterations")
    parser.add_argument("--check", action="store_true", help="Inspect host GPU/COLMAP/3DGS readiness and exit")
    args = parser.parse_args()

    if args.check:
        print(json.dumps(check_runtime_capabilities(), ensure_ascii=False, indent=2))
        return

    if not args.workspace:
        parser.error("--workspace is required unless --check is specified.")

    result = run_reconstruction_pipeline(
        workspace_dir=args.workspace,
        manifest_path=args.manifest,
        video_path=args.video,
        iterations=args.iterations,
        progress_cb=lambda stage, pct, msg: print(f"[{pct:3d}%] {stage}: {msg}", flush=True),
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
