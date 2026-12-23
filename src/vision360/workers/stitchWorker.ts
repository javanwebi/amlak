import type {
  CaptureDirection,
  CaptureRing,
  CoverageReport,
  StitchDiagnostics,
  StitchProgressEvent,
} from '../types';
import { tryLoadOpenCvWasm, undistortRgbaWithOpenCv } from '../cv/opencvWasmAdapter';
import {
  type DecodedStitchFrame,
  type RefinedFramePose,
  stitchEquirectangularPanorama,
} from '../cv/sphericalStitcher';

export interface StitchWorkerInputFrame {
  id: string;
  slotId: string;
  direction?: CaptureDirection;
  ring: CaptureRing;
  blob: Blob;
  sensorYawDeg: number;
  sensorPitchDeg: number;
  sensorRollDeg: number;
  hfovDeg: number;
  vfovDeg: number;
}

export interface StitchWorkerRequest {
  jobId: string;
  outputWidth: number;
  outputHeight: number;
  lensK1?: number;
  lensK2?: number;
  preferWebP?: boolean;
  frames: StitchWorkerInputFrame[];
}

export type StitchWorkerMessage =
  | { type: 'progress'; jobId: string; progress: StitchProgressEvent }
  | {
      type: 'done';
      jobId: string;
      panoramaBlob: Blob;
      lowResPanoramaBlob: Blob;
      thumbnailBlob: Blob;
      refinedFrames: RefinedFramePose[];
      coverage: CoverageReport;
      diagnostics: StitchDiagnostics;
    }
  | { type: 'error'; jobId: string; message: string };

async function decodeBlobToRgba(
  blob: Blob,
  maxWidth = 960
): Promise<{ width: number; height: number; rgba: Uint8ClampedArray }> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxWidth / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(64, Math.round(bitmap.width * scale));
    const height = Math.max(64, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('OffscreenCanvas در مرورگر فعال نشد.');
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    return { width, height, rgba: imgData.data };
  } finally {
    bitmap.close();
  }
}

async function encodeRgbaToOptimizedBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  quality = 0.88,
  scaleToWidth?: number,
  preferWebP = true
): Promise<Blob> {
  const srcCanvas = new OffscreenCanvas(width, height);
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) {
    throw new Error('ایجاد بوم خروجی ممکن نشد.');
  }
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  srcCtx.putImageData(imgData, 0, 0);

  let targetCanvas = srcCanvas;
  if (scaleToWidth && scaleToWidth < width) {
    const dstW = scaleToWidth;
    const dstH = Math.round((dstW * height) / width);
    const dstCanvas = new OffscreenCanvas(dstW, dstH);
    const dstCtx = dstCanvas.getContext('2d');
    if (dstCtx) {
      dstCtx.drawImage(srcCanvas, 0, 0, dstW, dstH);
      targetCanvas = dstCanvas;
    }
  }

  if (preferWebP) {
    try {
      const webpBlob = await targetCanvas.convertToBlob({ type: 'image/webp', quality });
      if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0) {
        return webpBlob;
      }
    } catch {
      // Fallback to JPEG cleanly on older Safari / browsers without WebP encoding
    }
  }

  return targetCanvas.convertToBlob({ type: 'image/jpeg', quality });
}

self.onmessage = async (event: MessageEvent<StitchWorkerRequest>) => {
  const req = event.data;
  try {
    const postProgress = (progress: StitchProgressEvent) => {
      const msg: StitchWorkerMessage = { type: 'progress', jobId: req.jobId, progress };
      self.postMessage(msg);
    };

    postProgress({
      stage: 'decoding',
      stageLabelFa: 'آماده‌سازی موتور دوخت و رمزگشایی تصاویر',
      percent: 4,
      detailFa: `${req.frames.length} تصویر`,
    });

    // Hybrid step: attempt real local OpenCV.js WASM runtime for radial undistortion
    const cv = await tryLoadOpenCvWasm();
    let wasmUndistortApplied = false;

    const decoded: DecodedStitchFrame[] = [];
    for (let i = 0; i < req.frames.length; i++) {
      const f = req.frames[i];
      const { width, height, rgba: rawRgba } = await decodeBlobToRgba(f.blob, 920);
      const longFov = Math.max(f.hfovDeg || 64, f.vfovDeg || 48);
      const isPortrait = height > width;
      const effHfov = isPortrait
        ? (2 * Math.atan(Math.tan((longFov * Math.PI) / 360) * (width / height)) * 180) / Math.PI
        : longFov;
      const effVfov = isPortrait
        ? longFov
        : (2 * Math.atan(Math.tan((longFov * Math.PI) / 360) * (height / width)) * 180) / Math.PI;

      let rgba = rawRgba;
      if (cv && (req.lensK1 || req.lensK2)) {
        const undistorted = undistortRgbaWithOpenCv(
          cv,
          rawRgba,
          width,
          height,
          effHfov,
          req.lensK1 ?? -0.05,
          req.lensK2 ?? 0.012
        );
        if (undistorted) {
          rgba = undistorted;
          wasmUndistortApplied = true;
        }
      }

      decoded.push({
        id: f.id,
        slotId: f.slotId,
        direction: f.direction,
        ring: f.ring,
        width,
        height,
        rgba,
        sensorYawDeg: f.sensorYawDeg,
        sensorPitchDeg: f.sensorPitchDeg,
        sensorRollDeg: f.sensorRollDeg,
        hfovDeg: Math.round(effHfov * 10) / 10,
        vfovDeg: Math.round(effVfov * 10) / 10,
      });
    }

    // If OpenCV WASM already undistorted pixels, pass k1=k2=0 so stitcher doesn't double-undistort
    const stitched = stitchEquirectangularPanorama(decoded, {
      outputWidth: req.outputWidth,
      outputHeight: req.outputHeight,
      lensK1: wasmUndistortApplied ? 0 : req.lensK1,
      lensK2: wasmUndistortApplied ? 0 : req.lensK2,
      wasmAccelerated: wasmUndistortApplied,
      onProgress: postProgress,
    });

    postProgress({
      stage: 'encoding',
      stageLabelFa: 'ذخیره بهینه پانورامای اصلی و پیش‌نمایش سریع',
      percent: 96,
    });

    const preferWebP = req.preferWebP !== false;
    const [panoramaBlob, lowResPanoramaBlob, thumbnailBlob] = await Promise.all([
      encodeRgbaToOptimizedBlob(stitched.equirectRgba, stitched.width, stitched.height, 0.88, undefined, preferWebP),
      encodeRgbaToOptimizedBlob(stitched.equirectRgba, stitched.width, stitched.height, 0.68, 768, preferWebP),
      encodeRgbaToOptimizedBlob(stitched.equirectRgba, stitched.width, stitched.height, 0.82, 512, preferWebP),
    ]);

    const doneMsg: StitchWorkerMessage = {
      type: 'done',
      jobId: req.jobId,
      panoramaBlob,
      lowResPanoramaBlob,
      thumbnailBlob,
      refinedFrames: stitched.refinedFrames,
      coverage: stitched.coverage,
      diagnostics: stitched.diagnostics,
    };
    self.postMessage(doneMsg);
  } catch (err) {
    const errMsg: StitchWorkerMessage = {
      type: 'error',
      jobId: req.jobId,
      message: err instanceof Error ? err.message : 'خطا در دوخت کروی پانوراما.',
    };
    self.postMessage(errMsg);
  }
};
