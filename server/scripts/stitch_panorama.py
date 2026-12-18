#!/usr/bin/env python3
"""
BAM YAZD OpenCV Spherical Panorama Stitching Bridge.
Invoked safely via parameterized child_process.execFile (never shell strings)
whenever Python OpenCV (cv2) is installed on the host.
"""
import json
import sys
from pathlib import Path

def main() -> int:
    if len(sys.argv) < 3:
        print(json.dumps({"ok": False, "error": "missing_args"}))
        return 2

    manifest_path = Path(sys.argv[1])
    output_path = Path(sys.argv[2])

    try:
        import cv2
        import numpy as np
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"opencv_unavailable: {exc}"}))
        return 3

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        frame_paths = manifest.get("framePaths", [])
        target_w = int(manifest.get("targetWidth", 3072))
        target_h = int(manifest.get("targetHeight", 1536))

        images = []
        for p in frame_paths:
            img = cv2.imread(str(p))
            if img is not None:
                images.append(img)

        if len(images) < 6:
            print(json.dumps({"ok": False, "error": "insufficient_valid_frames"}))
            return 4

        mode = getattr(cv2, "Stitcher_PANORAMA", 0)
        stitcher = cv2.Stitcher_create(mode) if hasattr(cv2, "Stitcher_create") else cv2.Stitcher.create(mode)
        status, pano = stitcher.stitch(images)

        ok_code = getattr(cv2, "Stitcher_OK", 0)
        if status != ok_code or pano is None or pano.size == 0:
            print(json.dumps({"ok": False, "error": f"stitch_status_{status}"}))
            return 5

        h, w = pano.shape[:2]
        # Pad/embed onto a clean 2:1 equirectangular canvas preserving vertical alignment
        canvas = np.zeros((target_h, target_w, 3), dtype=np.uint8)
        scale = min(target_w / max(1, w), target_h / max(1, h))
        new_w = max(1, int(round(w * scale)))
        new_h = max(1, int(round(h * scale)))
        resized = cv2.resize(pano, (new_w, new_h), interpolation=cv2.INTER_AREA)
        y_off = (target_h - new_h) // 2
        x_off = (target_w - new_w) // 2
        canvas[y_off : y_off + new_h, x_off : x_off + new_w] = resized

        cv2.imwrite(str(output_path), canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
        print(json.dumps({
            "ok": True,
            "engine": "opencv_bridge",
            "width": target_w,
            "height": target_h,
            "stitchedInputFrames": len(images),
        }))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}))
        return 1

if __name__ == "__main__":
    raise SystemExit(main())
