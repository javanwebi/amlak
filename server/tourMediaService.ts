import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type {
  TourMultiResConfig,
  TourProcessingJob,
} from '../src/tour360/types.ts';

export const TOURS_STORAGE_ROOT = path.resolve(process.cwd(), 'uploads', 'tours');
if(process.env.VERCEL !== '1' && process.env.AMLAK_CLOUD !== '1') fs.mkdirSync(TOURS_STORAGE_ROOT, { recursive: true });

// In-memory job tracker for background multi-resolution tile pyramid processing
const processingJobs = new Map<string, TourProcessingJob>();

export function getTourProcessingJob(jobId: string): TourProcessingJob | undefined {
  return processingJobs.get(jobId);
}

export function isSafeStorageSegment(segment: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{1,63}$/.test(segment);
}

export function resolveTourSceneDir(propertyId: string, sceneId: string): string {
  if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sceneId)) {
    throw new Error('شناسه ملک یا صحنه معتبر نیست.');
  }
  const resolved = path.resolve(TOURS_STORAGE_ROOT, propertyId, sceneId);
  if (!resolved.startsWith(TOURS_STORAGE_ROOT + path.sep)) {
    throw new Error('مسیر ذخیره‌سازی نامعتبر است.');
  }
  return resolved;
}

/**
 * Projects a raw RGB equirectangular image buffer onto one of the 6 Pannellum cubemap faces.
 * Faces follow Pannellum's exact orientation convention: f, r, b, l, u, d.
 */
function renderCubeFaceFromEquirect(
  srcData: Buffer,
  srcW: number,
  srcH: number,
  face: 'f' | 'r' | 'b' | 'l' | 'u' | 'd',
  faceSize: number
): Buffer {
  const out = Buffer.allocUnsafe(faceSize * faceSize * 3);
  const invSize = 2 / faceSize;
  const twoPi = Math.PI * 2;
  const halfPi = Math.PI / 2;

  for (let py = 0; py < faceSize; py++) {
    const v = 1 - (py + 0.5) * invSize; // +1 at top, -1 at bottom
    const rowOffset = py * faceSize * 3;
    for (let px = 0; px < faceSize; px++) {
      const u = (px + 0.5) * invSize - 1; // -1 at left, +1 at right
      let x = 0;
      let y = 0;
      let z = 0;

      // Pannellum cubemap face orientation mapping:
      // +Z = forward (yaw 0), +X = right (yaw +90), +Y = up (pitch +90)
      switch (face) {
        case 'f':
          x = u;
          y = v;
          z = 1;
          break;
        case 'r':
          x = 1;
          y = v;
          z = -u;
          break;
        case 'b':
          x = -u;
          y = v;
          z = -1;
          break;
        case 'l':
          x = -1;
          y = v;
          z = u;
          break;
        case 'u':
          x = u;
          y = 1;
          z = -v;
          break;
        case 'd':
          x = u;
          y = -1;
          z = v;
          break;
      }

      const hypotXZ = Math.hypot(x, z);
      const yaw = Math.atan2(x, z); // -PI..PI, 0 = center
      const pitch = Math.atan2(y, hypotXZ); // -PI/2..PI/2

      let fx = ((yaw + Math.PI) / twoPi) * srcW - 0.5;
      if (fx < 0) fx += srcW;
      if (fx >= srcW) fx -= srcW;
      const fy = Math.max(0, Math.min(srcH - 1.001, ((halfPi - pitch) / Math.PI) * srcH - 0.5));

      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = (x0 + 1) % srcW;
      const y1 = Math.min(srcH - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;

      const idx00 = (y0 * srcW + x0) * 3;
      const idx10 = (y0 * srcW + x1) * 3;
      const idx01 = (y1 * srcW + x0) * 3;
      const idx11 = (y1 * srcW + x1) * 3;

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const outIdx = rowOffset + px * 3;
      out[outIdx] =
        (srcData[idx00] * w00 + srcData[idx10] * w10 + srcData[idx01] * w01 + srcData[idx11] * w11) | 0;
      out[outIdx + 1] =
        (srcData[idx00 + 1] * w00 +
          srcData[idx10 + 1] * w10 +
          srcData[idx01 + 1] * w01 +
          srcData[idx11 + 1] * w11) |
        0;
      out[outIdx + 2] =
        (srcData[idx00 + 2] * w00 +
          srcData[idx10 + 2] * w10 +
          srcData[idx01 + 2] * w01 +
          srcData[idx11 + 2] * w11) |
        0;
    }
  }

  return out;
}

/**
 * Generates Pannellum-compatible multi-resolution cube tile pyramid + instant low-res preview
 * on disk under uploads/tours/{propertyId}/{sceneId}/.
 */
export async function generateMultiResPyramidFromBuffer(params: {
  propertyId: string;
  sceneId: string;
  inputBuffer: Buffer;
  maxTileLevels?: 1 | 2;
  onProgress?: (pct: number, msg: string) => void;
}): Promise<{
  panoramaUrl: string;
  previewUrl: string;
  multiRes: TourMultiResConfig;
  sourceWidth: number;
  sourceHeight: number;
}> {
  const { propertyId, sceneId, inputBuffer, onProgress } = params;
  const sceneDir = resolveTourSceneDir(propertyId, sceneId);
  fs.mkdirSync(sceneDir, { recursive: true });
  fs.mkdirSync(path.join(sceneDir, 'fallback'), { recursive: true });
  fs.mkdirSync(path.join(sceneDir, '1'), { recursive: true });

  onProgress?.(10, 'خواندن ابعاد و فشرده‌سازی تصویر پانوراما...');
  const meta = await sharp(inputBuffer).metadata();
  const sourceWidth = meta.width || 2048;
  const sourceHeight = meta.height || 1024;

  // Normalize equirectangular working image (capped cleanly at 4096x2048 for mobile performance)
  const targetEquirectW = Math.min(4096, Math.max(1024, sourceWidth));
  const targetEquirectH = Math.round(targetEquirectW / 2);

  // 1. Instant low-res preview (~16KB)
  await sharp(inputBuffer)
    .resize(512, 256, { fit: 'fill' })
    .jpeg({ quality: 68, progressive: true, mozjpeg: true })
    .toFile(path.join(sceneDir, 'preview.jpg'));

  // 2. Compressed full equirectangular image (also serves non-WebGL fallback)
  await sharp(inputBuffer)
    .resize(targetEquirectW, targetEquirectH, { fit: 'fill' })
    .jpeg({ quality: 82, progressive: true, mozjpeg: true })
    .toFile(path.join(sceneDir, 'equirect.jpg'));

  onProgress?.(30, 'آماده‌سازی بافر کروی برای برش کاشی‌های چندوضوحی...');

  // Decode working equirectangular buffer once for fast cubemap sampling
  const workW = Math.min(2048, targetEquirectW);
  const workH = Math.round(workW / 2);
  const rawSrc = await sharp(inputBuffer)
    .resize(workW, workH, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();

  const useLevel2 = (params.maxTileLevels ?? (sourceWidth >= 1800 ? 2 : 1)) === 2;
  const maxLevel = useLevel2 ? 2 : 1;
  const tileResolution = 512;
  const cubeResolution = useLevel2 ? 1024 : 512;

  if (useLevel2) {
    fs.mkdirSync(path.join(sceneDir, '2'), { recursive: true });
  }

  const faces: ('f' | 'r' | 'b' | 'l' | 'u' | 'd')[] = ['f', 'r', 'b', 'l', 'u', 'd'];

  for (let i = 0; i < faces.length; i++) {
    const face = faces[i];
    const highFaceBuf = renderCubeFaceFromEquirect(rawSrc, workW, workH, face, cubeResolution);
    const faceSharp = sharp(highFaceBuf, {
      raw: { width: cubeResolution, height: cubeResolution, channels: 3 },
    });

    // Fallback 256x256 tile for ultra-fast paint / older GPUs
    await faceSharp
      .clone()
      .resize(256, 256)
      .jpeg({ quality: 70, progressive: true })
      .toFile(path.join(sceneDir, 'fallback', `${face}.jpg`));

    // Level 1: single 512x512 tile per face
    await faceSharp
      .clone()
      .resize(512, 512)
      .jpeg({ quality: 80, progressive: true })
      .toFile(path.join(sceneDir, '1', `${face}0_0.jpg`));

    // Level 2: 2x2 grid of 512x512 tiles per face (1024x1024 crisp high-res)
    if (useLevel2) {
      for (let ty = 0; ty < 2; ty++) {
        for (let tx = 0; tx < 2; tx++) {
          await faceSharp
            .clone()
            .extract({ left: tx * 512, top: ty * 512, width: 512, height: 512 })
            .jpeg({ quality: 83, progressive: true })
            .toFile(path.join(sceneDir, '2', `${face}${ty}_${tx}.jpg`));
        }
      }
    }

    onProgress?.(
      Math.round(35 + ((i + 1) / faces.length) * 60),
      `تولید کاشی‌های وجه ${i + 1} از ۶...`
    );
  }

  onProgress?.(100, 'کاشی‌های چندوضوحی آماده نمایش هستند.');

  const basePath = `/tours/${propertyId}/${sceneId}`;
  return {
    panoramaUrl: `${basePath}/equirect.jpg`,
    previewUrl: `${basePath}/preview.jpg`,
    multiRes: {
      basePath,
      path: '/%l/%s%y_%x',
      fallbackPath: '/fallback/%s',
      extension: 'jpg',
      tileResolution,
      maxLevel,
      cubeResolution,
    },
    sourceWidth,
    sourceHeight,
  };
}

/**
 * Starts immediate preview creation + asynchronous background multi-resolution pyramid build.
 */
export async function queuePanoramaUploadProcessing(params: {
  propertyId: string;
  sceneId: string;
  inputBuffer: Buffer;
  onComplete: (result: {
    panoramaUrl: string;
    previewUrl: string;
    multiRes: TourMultiResConfig;
    sourceWidth: number;
    sourceHeight: number;
  }) => void;
  onError?: (err: Error) => void;
}): Promise<{
  job: TourProcessingJob;
  immediatePreviewUrl: string;
  immediatePanoramaUrl: string;
  sourceWidth: number;
  sourceHeight: number;
}> {
  const { propertyId, sceneId, inputBuffer } = params;
  const sceneDir = resolveTourSceneDir(propertyId, sceneId);
  fs.mkdirSync(sceneDir, { recursive: true });

  const meta = await sharp(inputBuffer).metadata();
  const sourceWidth = meta.width || 2048;
  const sourceHeight = meta.height || 1024;

  // Write instant low-res preview + equirect immediately so agent can edit hotspots right away
  await sharp(inputBuffer)
    .resize(512, 256, { fit: 'fill' })
    .jpeg({ quality: 68, progressive: true })
    .toFile(path.join(sceneDir, 'preview.jpg'));

  const targetW = Math.min(4096, Math.max(1024, sourceWidth));
  await sharp(inputBuffer)
    .resize(targetW, Math.round(targetW / 2), { fit: 'fill' })
    .jpeg({ quality: 82, progressive: true })
    .toFile(path.join(sceneDir, 'equirect.jpg'));

  const now = new Date().toISOString();
  const job: TourProcessingJob = {
    id: `job-${crypto.randomUUID().slice(0, 8)}`,
    propertyId,
    sceneId,
    status: 'processing',
    progress: 20,
    message: 'پیش‌نمایش سریع آماده شد؛ در حال ساخت کاشی‌های چندوضوحی...',
    retryCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  processingJobs.set(job.id, job);

  // Fire-and-forget background tile pyramid conversion so HTTP upload returns quickly
  setImmediate(async () => {
    try {
      const result = await generateMultiResPyramidFromBuffer({
        propertyId,
        sceneId,
        inputBuffer,
        onProgress: (progress, message) => {
          job.progress = progress;
          job.message = message;
          job.updatedAt = new Date().toISOString();
        },
      });
      job.status = 'ready';
      job.progress = 100;
      job.message = 'تبدیل چندوضوحی با موفقیت تکمیل شد.';
      job.updatedAt = new Date().toISOString();
      params.onComplete(result);
    } catch (err) {
      job.status = 'error';
      job.message = 'خطا در تولید کاشی‌های چندوضوحی؛ نمایش با تصویر اصلی فعال است.';
      job.updatedAt = new Date().toISOString();
      params.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  });

  const basePath = `/tours/${propertyId}/${sceneId}`;
  return {
    job,
    immediatePreviewUrl: `${basePath}/preview.jpg`,
    immediatePanoramaUrl: `${basePath}/equirect.jpg`,
    sourceWidth,
    sourceHeight,
  };
}

export function deleteTourSceneAssets(propertyId: string, sceneId: string): void {
  try {
    const dir = resolveTourSceneDir(propertyId, sceneId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup errors on already-removed folders
  }
}

