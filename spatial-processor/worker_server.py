"""Standalone GPU HTTP Worker for BamYazd COLMAP + 3D Gaussian Splatting.

Deploy on any Linux host with an NVIDIA CUDA GPU (e.g. RunPod, Vast.ai, Lambda, local RTX 3090/4090)
and point BamYazd server env `SPATIAL_3D_GPU_ENDPOINT=https://your-gpu-worker:8787`.
"""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
import json
import hmac
import os
from pathlib import Path
import threading
import time
from typing import Dict, List, Optional
import urllib.request
import uuid
import zipfile

from fastapi import FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse

from reconstruct_pipeline import check_runtime_capabilities, run_reconstruction_pipeline

WORKSPACES_ROOT = Path(os.environ.get("SPATIAL_WORKSPACES_DIR", "/tmp/bamyazd_spatial_jobs"))
WEBHOOK_SECRET = os.environ.get("SPATIAL_3D_WEBHOOK_SECRET", "").strip()
WORKER_API_KEY = os.environ.get("SPATIAL_3D_WORKER_API_KEY", "").strip()
MAX_WORKERS = int(os.environ.get("SPATIAL_MAX_WORKERS", "1"))

WORKSPACES_ROOT.mkdir(parents=True, exist_ok=True)
app = FastAPI(title="BamYazd Spatial 3D GPU Worker", version="1.0.0")
executor = ThreadPoolExecutor(max_workers=MAX_WORKERS)
jobs_lock = threading.Lock()
jobs_state: Dict[str, Dict[str, object]] = {}


def _require_worker_key(provided: Optional[str]) -> None:
    if not WORKER_API_KEY:
        raise HTTPException(status_code=503, detail="SPATIAL_3D_WORKER_API_KEY is not configured")
    if not provided or not hmac.compare_digest(provided, WORKER_API_KEY):
        raise HTTPException(status_code=401, detail="Invalid worker API key")


def _set_job(job_id: str, patch: Dict[str, object]) -> None:
    with jobs_lock:
        current = jobs_state.get(job_id, {})
        current.update(patch)
        current["updatedAt"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        jobs_state[job_id] = current


def _post_webhook(callback_url: str, payload: Dict[str, object]) -> None:
    if not callback_url:
        return
    if not WEBHOOK_SECRET:
        raise RuntimeError("SPATIAL_3D_WEBHOOK_SECRET is not configured")
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        callback_url,
        data=body,
        headers={
            "Content-Type": "application/json; charset=utf-8",
            **({"X-Spatial-Secret": WEBHOOK_SECRET} if WEBHOOK_SECRET else {}),
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()


def _execute_job(
    job_id: str,
    property_id: str,
    workspace: Path,
    manifest_path: Optional[Path],
    video_path: Optional[Path],
    iterations: int,
    callback_url: str,
) -> None:
    _set_job(job_id, {"status": "processing", "progress": 5, "stage": "starting", "message": "شروع پردازش سه‌بعدی..."})
    try:
        result = run_reconstruction_pipeline(
            workspace_dir=workspace,
            manifest_path=manifest_path,
            video_path=video_path,
            iterations=iterations,
            progress_cb=lambda stage, pct, msg: _set_job(
                job_id,
                {"status": "processing", "stage": stage, "progress": pct, "message": msg},
            ),
        )
        splat_bytes = Path(str(result["splatPath"])).read_bytes()
        splat_b64 = base64.b64encode(splat_bytes).decode("ascii")
        _set_job(
            job_id,
            {
                "status": "ready",
                "progress": 100,
                "stage": "ready",
                "message": "مدل سه‌بعدی 3D Gaussian Splatting آماده است.",
                "result": result,
            },
        )
        if callback_url:
            _post_webhook(
                callback_url,
                {
                    "jobId": job_id,
                    "propertyId": property_id,
                    "status": "ready",
                    "format": "splat",
                    "splatBase64": splat_b64,
                    "spatialManifest": result["spatialManifest"],
                    "splatStats": result["splatStats"],
                    "registeredImages": result["registeredImages"],
                    "totalImages": result["totalImages"],
                    "elapsedSec": result["elapsedSec"],
                },
            )
    except Exception as exc:
        err_msg = str(exc)
        _set_job(
            job_id,
            {
                "status": "error",
                "stage": "error",
                "message": err_msg,
            },
        )
        if callback_url:
            try:
                _post_webhook(
                    callback_url,
                    {
                        "jobId": job_id,
                        "propertyId": property_id,
                        "status": "error",
                        "message": err_msg,
                    },
                )
            except Exception:
                pass


@app.get("/health")
def health() -> Dict[str, object]:
    caps = check_runtime_capabilities()
    return {
        "ok": True,
        "capabilities": caps,
        "activeJobs": sum(1 for j in jobs_state.values() if j.get("status") in ("queued", "processing")),
    }


@app.post("/jobs")
async def create_job(
    propertyId: str = Form(...),
    iterations: int = Form(7000),
    callbackUrl: str = Form(""),
    bundleZip: Optional[UploadFile] = File(None),
    video: Optional[UploadFile] = File(None),
    manifestJson: str = Form(""),
    x_worker_key: Optional[str] = Header(None, alias="X-Worker-Key"),
) -> Dict[str, object]:
    _require_worker_key(x_worker_key)
    if not WEBHOOK_SECRET:
        raise HTTPException(status_code=503, detail="SPATIAL_3D_WEBHOOK_SECRET is not configured")
    caps = check_runtime_capabilities()
    if not caps["ready"]:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "GPU/COLMAP/3DGS runtime not ready on this worker",
                "missing": caps["missing"],
            },
        )

    job_id = f"sp3d_{uuid.uuid4().hex[:12]}"
    workspace = WORKSPACES_ROOT / job_id
    images_dir = workspace / "images"
    images_dir.mkdir(parents=True, exist_ok=True)
    manifest_path: Optional[Path] = None
    video_path: Optional[Path] = None

    if manifestJson.strip():
        manifest_path = workspace / "walkthrough_manifest.json"
        manifest_path.write_text(manifestJson, encoding="utf-8")

    if bundleZip is not None:
        zip_file = workspace / "bundle.zip"
        zip_file.write_bytes(await bundleZip.read())
        with zipfile.ZipFile(zip_file, "r") as zf:
            for member in zf.namelist():
                norm = Path(member)
                if norm.is_absolute() or ".." in norm.parts:
                    continue
                if member.lower().endswith((".jpg", ".jpeg", ".png")):
                    dest = images_dir / norm.name
                    dest.write_bytes(zf.read(member))
                elif norm.name == "walkthrough_manifest.json":
                    manifest_path = workspace / "walkthrough_manifest.json"
                    manifest_path.write_bytes(zf.read(member))

    if video is not None:
        suffix = Path(video.filename or "walkthrough.webm").suffix or ".webm"
        video_path = workspace / f"walkthrough{suffix}"
        video_path.write_bytes(await video.read())

    _set_job(
        job_id,
        {
            "jobId": job_id,
            "propertyId": propertyId,
            "status": "queued",
            "progress": 0,
            "stage": "queued",
            "message": "در صف پردازش GPU قرار گرفت.",
        },
    )
    executor.submit(
        _execute_job,
        job_id,
        propertyId,
        workspace,
        manifest_path,
        video_path,
        iterations,
        callbackUrl,
    )
    return {"jobId": job_id, "status": "queued"}


@app.get("/jobs/{job_id}")
def get_job(job_id: str, x_worker_key: Optional[str] = Header(None, alias="X-Worker-Key")) -> Dict[str, object]:
    _require_worker_key(x_worker_key)
    with jobs_lock:
        job = jobs_state.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="Job not found")
        return dict(job)


@app.get("/artifacts/{job_id}/{filename}")
def get_artifact(job_id: str, filename: str) -> FileResponse:
    if filename not in ("scene.splat", "point_cloud.ply", "spatial_manifest.json"):
        raise HTTPException(status_code=400, detail="Unsupported artifact name")
    target = WORKSPACES_ROOT / job_id / "output" / filename
    if not target.exists():
        raise HTTPException(status_code=404, detail="Artifact not found")
    media_type = "application/json" if filename.endswith(".json") else "application/octet-stream"
    return FileResponse(path=str(target), media_type=media_type, filename=filename)
