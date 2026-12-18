import type {
  CaptureDirection,
  CaptureRing,
  CoverageReport,
  StitchDiagnostics,
  StitchProgressEvent,
} from '../types';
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

async function encodeRgbaToJpegBlob(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  quality = 0.9,
  scaleToWidth?: number
): Promise<Blob> {
  const srcCanvas = new OffscreenCanvas(width, height);
  const srcCtx = srcCanvas.getContext('2d');
  if (!srcCtx) {
    throw new Error('ایجاد بوم خروجی ممکن نشد.');
  }
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  srcCtx.putImageData(imgData, 0, 0);

  if (scaleToWidth && scaleToWidth < width) {
    const dstW = scaleToWidth;
    const dstH = Math.round((dstW * height) / width);
    const dstCanvas = new OffscreenCanvas(dstW, dstH);
    const dstCtx = dstCanvas.getContext('2d');
    if (dstCtx) {
      dstCtx.drawImage(srcCanvas, 0, 0, dstW, dstH);
      return dstCanvas.convertToBlob({ type: 'image/jpeg', quality });
    }
  }

  return srcCanvas.convertToBlob({ type: 'image/jpeg', quality });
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
      stageLabelFa: 'رمزگشایی تصاویر دوربین',
      percent: 4,
      detailFa: `${req.frames.length} تصویر`,
    });

    const decoded: DecodedStitchFrame[] = [];
    for (let i = 0; i < req.frames.length; i++) {
      const f = req.frames[i];
      const { width, height, rgba } = await decodeBlobToRgba(f.blob, 920);
      // Guard against portrait/landscape mismatch between recorded metadata and decoded pixels
      const longFov = Math.max(f.hfovDeg || 64, f.vfovDeg || 48);
      const isPortrait = height > width;
      const effHfov = isPortrait
        ? (2 * Math.atan(Math.tan((longFov * Math.PI) / 360) * (width / height)) * 180) / Math.PI
        : longFov;
      const effVfov = isPortrait
        ? longFov
        : (2 * Math.atan(Math.tan((longFov * Math.PI) / 360) * (height / width)) * 180) / Math.PI;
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

    const stitched = stitchEquirectangularPanorama(decoded, {
      outputWidth: req.outputWidth,
      outputHeight: req.outputHeight,
      lensK1: req.lensK1,
      lensK2: req.lensK2,
      onProgress: postProgress,
    });

    postProgress({
      stage: 'encoding',
      stageLabelFa: 'آماده‌سازی پانورامای اصلی و پیش‌بارگذاری سریع',
      percent: 96,
    });

    const [panoramaBlob, lowResPanoramaBlob, thumbnailBlob] = await Promise.all([
      encodeRgbaToJpegBlob(stitched.equirectRgba, stitched.width, stitched.height, 0.9),
      encodeRgbaToJpegBlob(stitched.equirectRgba, stitched.width, stitched.height, 0.68, 768),
      encodeRgbaToJpegBlob(stitched.equirectRgba, stitched.width, stitched.height, 0.82, 512),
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
