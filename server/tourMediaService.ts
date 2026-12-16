import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type {
  TourHotspot,
  TourMultiResConfig,
  TourProcessingJob,
  TourScene,
  TourSceneType,
  VirtualTourRecord,
} from '../src/tour360/types.ts';
import {
  DEFAULT_AGENCY_ID,
  DEFAULT_AGENCY_NAME,
  DEFAULT_SCENE_FADE_MS,
  MANDATORY_START_SCENE_ID,
  REQUIRED_SCENE_IDS,
} from '../src/tour360/tourGraphLogic.ts';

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

export function resolveTourVideosDir(propertyId: string): string {
  if (!isSafeStorageSegment(propertyId)) {
    throw new Error('شناسه ملک معتبر نیست.');
  }
  const resolved = path.resolve(TOURS_STORAGE_ROOT, propertyId, 'videos');
  if (!resolved.startsWith(TOURS_STORAGE_ROOT + path.sep)) {
    throw new Error('مسیر ذخیره‌سازی ویدیو نامعتبر است.');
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

// ---------------------------------------------------------------------------
// Realistic Architectural 3D-Projected Equirectangular Demo Room Renderer
// Renders true 360° equirectangular interiors with accurately aligned doorways,
// marble floor perspective tiles, warm Yazd travertine walls, recessed LED coves,
// security entrance doors, windows, cabinets, and warm daylight!
// ---------------------------------------------------------------------------

interface RoomRenderDoorway {
  /** Center yaw in degrees (-180..180, 0 = front +Z wall) */
  yawDeg: number;
  widthM: number;
  heightM: number;
  style: 'security_front' | 'open_arch' | 'wood_door' | 'glass_balcony' | 'window';
  accentColor?: [number, number, number];
}

interface ArchitecturalRoomSpec {
  widthM: number;
  depthM: number;
  heightM: number;
  wallRgb: [number, number, number];
  floorRgb: [number, number, number];
  floorGroutRgb: [number, number, number];
  ceilingRgb: [number, number, number];
  coveGlowRgb: [number, number, number];
  isExterior?: boolean;
  hasKitchenIsland?: boolean;
  hasBed?: boolean;
  hasSofa?: boolean;
  hasVanity?: boolean;
  doorways: RoomRenderDoorway[];
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

/**
 * Raycasts a 3D architectural room onto a seamless 2:1 equirectangular RGB buffer
 * so looking 360° horizontally and ±90° vertically feels physically grounded and
 * every hotspot sits precisely on a real doorway or opening!
 */
function renderArchitecturalEquirectangular(spec: ArchitecturalRoomSpec, width = 2048, height = 1024): Buffer {
  const buf = Buffer.allocUnsafe(width * height * 3);
  const hw = spec.widthM / 2;
  const hd = spec.depthM / 2;
  const eyeY = 1.45; // Tripod eye height 145cm
  const ceilY = spec.heightM - eyeY;
  const floorY = -eyeY;

  for (let py = 0; py < height; py++) {
    const pitch = ((0.5 - (py + 0.5) / height) * Math.PI); // +PI/2 top to -PI/2 bottom
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);
    const rowOff = py * width * 3;

    for (let px = 0; px < width; px++) {
      const yaw = ((px + 0.5) / width - 0.5) * Math.PI * 2; // -PI..PI, 0 at center
      const dx = Math.sin(yaw) * cosP;
      const dy = sinP;
      const dz = Math.cos(yaw) * cosP;

      // Intersect ray (0,0,0) + t*(dx,dy,dz) with axis-aligned room box [-hw,hw] x [floorY,ceilY] x [-hd,hd]
      let tMin = 1e9;
      let hitSurface: 'floor' | 'ceiling' | 'wall_n' | 'wall_s' | 'wall_e' | 'wall_w' = 'wall_n';

      if (Math.abs(dx) > 1e-6) {
        const tx = (dx > 0 ? hw : -hw) / dx;
        if (tx > 0 && tx < tMin) {
          tMin = tx;
          hitSurface = dx > 0 ? 'wall_e' : 'wall_w';
        }
      }
      if (Math.abs(dz) > 1e-6) {
        const tz = (dz > 0 ? hd : -hd) / dz;
        if (tz > 0 && tz < tMin) {
          tMin = tz;
          hitSurface = dz > 0 ? 'wall_n' : 'wall_s';
        }
      }
      if (Math.abs(dy) > 1e-6) {
        const ty = (dy > 0 ? ceilY : floorY) / dy;
        if (ty > 0 && ty < tMin) {
          tMin = ty;
          hitSurface = dy > 0 ? 'ceiling' : 'floor';
        }
      }

      const hx = dx * tMin;
      const hy = dy * tMin + eyeY; // world height from floor (0..heightM)
      const hz = dz * tMin;

      let r = spec.wallRgb[0];
      let g = spec.wallRgb[1];
      let b = spec.wallRgb[2];

      if (hitSurface === 'floor') {
        // Large-format 80cm Yazd marble tiles with subtle glossy reflection & grout lines
        const tileSize = spec.isExterior ? 0.5 : 0.8;
        const gx = ((hx + 20) % tileSize) / tileSize;
        const gz = ((hz + 20) % tileSize) / tileSize;
        const isGrout = gx < 0.022 || gz < 0.022;
        const marbleWave = Math.sin(hx * 2.4 + hz * 1.9) * 6 + Math.cos(hx * 5.2 - hz * 3.7) * 4;
        const centerGloss = Math.max(0, 1 - Math.hypot(hx, hz) / 6.5) * 16;

        if (isGrout) {
          r = spec.floorGroutRgb[0];
          g = spec.floorGroutRgb[1];
          b = spec.floorGroutRgb[2];
        } else {
          r = spec.floorRgb[0] + marbleWave + centerGloss;
          g = spec.floorRgb[1] + marbleWave + centerGloss * 0.92;
          b = spec.floorRgb[2] + marbleWave * 0.8 + centerGloss * 0.78;
        }

        // Subtle warm carpet / island / bed floor footprints
        if (spec.hasSofa && Math.abs(hx) < 1.35 && Math.abs(hz) < 1.15) {
          // Warm cream Persian woven rug under living room
          const border = Math.abs(hx) > 1.18 || Math.abs(hz) > 0.98;
          r = border ? 196 : 226;
          g = border ? 162 : 212;
          b = border ? 114 : 192;
        }
        if (spec.hasKitchenIsland && Math.abs(hx - 0.1) < 0.7 && Math.abs(hz - 0.55) < 0.42) {
          r = 165;
          g = 154;
          b = 140;
        }
      } else if (hitSurface === 'ceiling') {
        // Recessed architectural cove ceiling with golden perimeter LED strip + warm downlights
        const edgeDist = Math.min(hw - Math.abs(hx), hd - Math.abs(hz));
        const inCoveStrip = edgeDist > 0.34 && edgeDist < 0.46;
        const inOuterSoffit = edgeDist <= 0.34;
        r = spec.ceilingRgb[0];
        g = spec.ceilingRgb[1];
        b = spec.ceilingRgb[2];

        if (inCoveStrip) {
          r = spec.coveGlowRgb[0];
          g = spec.coveGlowRgb[1];
          b = spec.coveGlowRgb[2];
        } else if (inOuterSoffit) {
          r -= 14;
          g -= 13;
          b -= 12;
        } else {
          // Warm radial cove glow spill into center ceiling
          const glow = Math.max(0, 1 - Math.abs(edgeDist - 0.48) * 1.4) * 18;
          r += glow;
          g += glow * 0.85;
          b += glow * 0.55;
        }

        // Recessed ceiling LED spots on 1.5m grid
        const sx = Math.abs(((hx + 10.75) % 1.5) - 0.75);
        const sz = Math.abs(((hz + 10.75) % 1.5) - 0.75);
        const spotD = Math.hypot(sx, sz);
        if (spotD < 0.085 && !inOuterSoffit) {
          r = 255;
          g = 246;
          b = 224;
        } else if (spotD < 0.22 && !inOuterSoffit) {
          const halo = (1 - spotD / 0.22) * 28;
          r += halo;
          g += halo * 0.9;
          b += halo * 0.65;
        }
      } else {
        // Walls with vertical ambient shading, travertine warmth, and baseboard molding
        const wallShade =
          hitSurface === 'wall_n' ? 1.0 : hitSurface === 'wall_s' ? 0.91 : hitSurface === 'wall_e' ? 0.96 : 0.93;
        const verticalGrad = 0.92 + (hy / spec.heightM) * 0.12;
        const cornerDist =
          hitSurface === 'wall_n' || hitSurface === 'wall_s'
            ? hw - Math.abs(hx)
            : hd - Math.abs(hz);
        const cornerAO = cornerDist < 0.35 ? 0.88 + (cornerDist / 0.35) * 0.12 : 1;

        r = spec.wallRgb[0] * wallShade * verticalGrad * cornerAO;
        g = spec.wallRgb[1] * wallShade * verticalGrad * cornerAO;
        b = spec.wallRgb[2] * wallShade * verticalGrad * cornerAO;

        // Warm golden cove light washing top 25cm of walls
        if (hy > spec.heightM - 0.26) {
          const topGlow = (hy - (spec.heightM - 0.26)) / 0.26;
          r += topGlow * 28;
          g += topGlow * 22;
          b += topGlow * 10;
        }

        // Baseboard skirting (bottom 12cm)
        if (hy < 0.12) {
          r = spec.isExterior ? 132 : 210;
          g = spec.isExterior ? 116 : 196;
          b = spec.isExterior ? 98 : 178;
        }

        // Exterior stone courses for front_door hallway/facade
        if (spec.isExterior) {
          const stoneY = (hy * 3.2) % 1;
          const stoneX = ((hx + hz + 20) * 1.4) % 1;
          if (stoneY < 0.04 || stoneX < 0.025) {
            r -= 16;
            g -= 15;
            b -= 13;
          }
        }

        // Built-in architectural details for kitchen / bedroom / bathroom / living walls
        if (spec.hasKitchenIsland && hitSurface === 'wall_e' && hy < 2.25) {
          // Modern matte taupe/cream Iranian kitchen cabinets + warm marble backsplash
          if (hy < 0.9) {
            r = 128;
            g = 119;
            b = 111;
          } else if (hy < 1.45) {
            r = 236;
            g = 228;
            b = 216;
          } else {
            r = 148;
            g = 138;
            b = 127;
          }
          if (Math.abs(hy - 1.46) < 0.025) {
            // Under-cabinet golden LED light strip
            r = 255;
            g = 232;
            b = 175;
          }
        }

        if (spec.hasBed && hitSurface === 'wall_n' && Math.abs(hx) < 1.15 && hy < 1.25) {
          // Warm walnut fluted headboard + cream bed
          r = hy < 0.55 ? 236 : 138;
          g = hy < 0.55 ? 228 : 104;
          b = hy < 0.55 ? 216 : 74;
        }

        if (spec.hasVanity && hitSurface === 'wall_n' && Math.abs(hx) < 0.72) {
          if (hy > 1.0 && hy < 1.95 && Math.abs(hx) < 0.55) {
            // Backlit modern round-edge vanity mirror
            const edge = Math.abs(hx) > 0.49 || hy < 1.06 || hy > 1.89;
            r = edge ? 255 : 210;
            g = edge ? 232 : 219;
            b = edge ? 174 : 224;
          } else if (hy < 0.85) {
            r = 142;
            g = 116;
            b = 92;
          }
        }

        // Check every architectural doorway / window on this ray's yaw
        const yawDeg = (yaw * 180) / Math.PI;
        for (const door of spec.doorways) {
          let diffDeg = yawDeg - door.yawDeg;
          while (diffDeg > 180) diffDeg -= 360;
          while (diffDeg < -180) diffDeg += 360;

          const halfAngleDeg = ((Math.atan2(door.widthM / 2, Math.max(1.2, tMin)) * 180) / Math.PI);
          if (Math.abs(diffDeg) <= halfAngleDeg) {
            const normX = diffDeg / halfAngleDeg; // -1..1
            if (door.style === 'window' || door.style === 'glass_balcony') {
              const winBottom = door.style === 'glass_balcony' ? 0.08 : 0.75;
              const winTop = door.heightM;
              if (hy >= winBottom && hy <= winTop) {
                const isFrame =
                  Math.abs(normX) > 0.92 ||
                  hy < winBottom + 0.06 ||
                  hy > winTop - 0.06 ||
                  Math.abs(normX) < 0.03;
                if (isFrame) {
                  r = 68;
                  g = 62;
                  b = 57;
                } else {
                  // Sunlit Yazd golden-blue sky + warm horizon view outside window
                  const skyT = Math.max(0, Math.min(1, (hy - winBottom) / (winTop - winBottom)));
                  r = 248 - skyT * 85;
                  g = 224 - skyT * 28;
                  b = 188 + skyT * 52;
                }
              }
            } else if (hy <= door.heightM) {
              const isTrim = Math.abs(normX) > 0.88 || hy > door.heightM - 0.09;
              if (door.style === 'security_front') {
                // Signature dark matte modern Iranian security door (درب ضد سرقت) with horizontal grooves & gold handle!
                if (isTrim) {
                  r = 46;
                  g = 40;
                  b = 35;
                } else {
                  const groove = Math.abs(((hy * 4.5) % 1) - 0.5) < 0.06;
                  const isHandle = normX > 0.62 && normX < 0.72 && hy > 0.86 && hy < 1.24;
                  if (isHandle) {
                    r = 236;
                    g = 177;
                    b = 34;
                  } else {
                    const base = groove ? 38 : 58;
                    r = base + 6;
                    g = base + 2;
                    b = base - 2;
                  }
                }
              } else if (door.style === 'open_arch') {
                // Bright sunlit open doorway leading into the adjacent room
                if (isTrim) {
                  r = 216;
                  g = 204;
                  b = 188;
                } else {
                  const acc = door.accentColor || [235, 224, 209];
                  const depthShade = 0.86 + (hy / door.heightM) * 0.18;
                  r = acc[0] * depthShade;
                  g = acc[1] * depthShade;
                  b = acc[2] * depthShade;
                }
              } else {
                // Warm walnut interior room door slightly ajar showing bright interior beyond
                if (isTrim) {
                  r = 122;
                  g = 94;
                  b = 68;
                } else if (normX > 0.45) {
                  // Ajar doorway opening showing room glow
                  r = 240;
                  g = 228;
                  b = 208;
                } else {
                  const panel = Math.abs(normX + 0.25) < 0.45 && hy > 0.35 && hy < 1.85;
                  r = panel ? 156 : 142;
                  g = panel ? 120 : 108;
                  b = panel ? 88 : 78;
                }
              }
            }
          }
        }
      }

      const outIdx = rowOff + px * 3;
      buf[outIdx] = clampByte(r);
      buf[outIdx + 1] = clampByte(g);
      buf[outIdx + 2] = clampByte(b);
    }
  }

  return buf;
}

interface DemoSceneBlueprint {
  id: string;
  type: TourSceneType;
  title: string;
  initialYaw: number;
  initialPitch: number;
  mapX: number;
  mapY: number;
  roomSpec: ArchitecturalRoomSpec;
  hotspots: TourHotspot[];
}

function buildDemoTourBlueprints(variant: 'apartment' | 'villa'): DemoSceneBlueprint[] {
  const warmWall: [number, number, number] = variant === 'villa' ? [242, 233, 219] : [238, 232, 224];
  const marbleFloor: [number, number, number] = variant === 'villa' ? [228, 219, 204] : [224, 218, 210];
  const grout: [number, number, number] = [194, 184, 170];
  const ceil: [number, number, number] = [248, 245, 240];
  const goldCove: [number, number, number] = [255, 224, 152];

  const scenes: DemoSceneBlueprint[] = [
    {
      id: 'front_door',
      type: 'entrance',
      title: 'درب ورودی',
      initialYaw: 0,
      initialPitch: -2,
      mapX: 50,
      mapY: 88,
      roomSpec: {
        widthM: 3.4,
        depthM: 3.2,
        heightM: 2.9,
        wallRgb: variant === 'villa' ? [226, 206, 178] : [218, 208, 194],
        floorRgb: [198, 188, 174],
        floorGroutRgb: [162, 152, 140],
        ceilingRgb: [238, 232, 224],
        coveGlowRgb: goldCove,
        isExterior: true,
        doorways: [
          { yawDeg: 0, widthM: 1.25, heightM: 2.25, style: 'security_front' },
          { yawDeg: 180, widthM: 2.2, heightM: 2.2, style: 'window' },
        ],
      },
      hotspots: [
        {
          id: 'hs-front-enter',
          type: 'enter',
          label: 'ورود به خانه',
          yaw: 0,
          pitch: -12,
          targetSceneId: 'entrance_hall',
          targetYaw: 0,
          targetPitch: -2,
        },
        {
          id: 'hs-front-info',
          type: 'info',
          label: 'درب ضد سرقت و ورودی اصلی',
          yaw: 24,
          pitch: 18,
          infoText:
            variant === 'villa'
              ? 'ورودی اختصاصی با درب ضدسرقت تمام‌چوب و قفل هوشمند اثرانگشتی'
              : 'پاگرد اختصاصی با درب ضدسرقت مدرن و آیفون تصویری هوشمند',
        },
      ],
    },
    {
      id: 'entrance_hall',
      type: 'hall',
      title: 'هال ورودی',
      initialYaw: 0,
      initialPitch: -2,
      mapX: 50,
      mapY: 66,
      roomSpec: {
        widthM: 4.2,
        depthM: 4.2,
        heightM: 3.0,
        wallRgb: warmWall,
        floorRgb: marbleFloor,
        floorGroutRgb: grout,
        ceilingRgb: ceil,
        coveGlowRgb: goldCove,
        doorways: [
          { yawDeg: -22, widthM: 1.9, heightM: 2.45, style: 'open_arch', accentColor: [244, 236, 222] },
          { yawDeg: 52, widthM: 1.35, heightM: 2.35, style: 'open_arch', accentColor: [234, 225, 212] },
          { yawDeg: 180, widthM: 1.2, heightM: 2.25, style: 'security_front' },
        ],
      },
      hotspots: [
        {
          id: 'hs-hall-living',
          type: 'navigation',
          label: 'ورود به پذیرایی',
          yaw: -22,
          pitch: -14,
          targetSceneId: 'living_room',
          targetYaw: 0,
          targetPitch: -2,
        },
        {
          id: 'hs-hall-hallway',
          type: 'navigation',
          label: 'ورود به راهرو اتاق‌ها',
          yaw: 52,
          pitch: -14,
          targetSceneId: 'hallway',
          targetYaw: 0,
          targetPitch: -2,
        },
        {
          id: 'hs-hall-front',
          type: 'navigation',
          label: 'خروج به درب ورودی',
          yaw: 180,
          pitch: -12,
          targetSceneId: 'front_door',
          targetYaw: 0,
          targetPitch: -2,
        },
      ],
    },
    {
      id: 'living_room',
      type: 'living',
      title: 'پذیرایی و نشیمن',
      initialYaw: 0,
      initialPitch: -2,
      mapX: 24,
      mapY: 42,
      roomSpec: {
        widthM: 6.4,
        depthM: 5.8,
        heightM: 3.15,
        wallRgb: warmWall,
        floorRgb: marbleFloor,
        floorGroutRgb: grout,
        ceilingRgb: ceil,
        coveGlowRgb: goldCove,
        hasSofa: true,
        doorways: [
          { yawDeg: 0, widthM: 3.4, heightM: 2.5, style: 'glass_balcony' },
          { yawDeg: 68, widthM: 1.85, heightM: 2.4, style: 'open_arch', accentColor: [228, 218, 204] },
          { yawDeg: 158, widthM: 1.8, heightM: 2.45, style: 'open_arch', accentColor: [236, 228, 216] },
        ],
      },
      hotspots: [
        {
          id: 'hs-living-kitchen',
          type: 'navigation',
          label: 'ورود به آشپزخانه',
          yaw: 68,
          pitch: -14,
          targetSceneId: 'kitchen',
          targetYaw: 30,
          targetPitch: -2,
        },
        {
          id: 'hs-living-hall',
          type: 'navigation',
          label: 'بازگشت به هال ورودی',
          yaw: 158,
          pitch: -14,
          targetSceneId: 'entrance_hall',
          targetYaw: 150,
          targetPitch: -2,
        },
        {
          id: 'hs-living-info',
          type: 'info',
          label: 'پنجره‌های قدی و نورگیری جنوبی',
          yaw: 0,
          pitch: 4,
          infoText: 'پنجره‌های دوجداره قدی با نورگیری طبیعی در طول روز و سقف کناف با نورپردازی مخفی',
        },
      ],
    },
    {
      id: 'kitchen',
      type: 'kitchen',
      title: 'آشپزخانه',
      initialYaw: 30,
      initialPitch: -4,
      mapX: 48,
      mapY: 22,
      roomSpec: {
        widthM: 4.4,
        depthM: 4.0,
        heightM: 2.95,
        wallRgb: [236, 230, 222],
        floorRgb: [220, 214, 206],
        floorGroutRgb: grout,
        ceilingRgb: ceil,
        coveGlowRgb: goldCove,
        hasKitchenIsland: true,
        doorways: [
          { yawDeg: 0, widthM: 1.6, heightM: 2.1, style: 'window' },
          { yawDeg: -112, widthM: 1.9, heightM: 2.4, style: 'open_arch', accentColor: [244, 236, 222] },
        ],
      },
      hotspots: [
        {
          id: 'hs-kitchen-living',
          type: 'navigation',
          label: 'بازگشت به پذیرایی',
          yaw: -112,
          pitch: -14,
          targetSceneId: 'living_room',
          targetYaw: -90,
          targetPitch: -2,
        },
        {
          id: 'hs-kitchen-info',
          type: 'info',
          label: 'کابینت مدرن و جزیره سنگ',
          yaw: 82,
          pitch: -2,
          infoText: 'کابینت‌های مات، نور زیرکابینتی گرم و جزیره مرکزی با سنگ رگه‌دار',
        },
      ],
    },
    {
      id: 'hallway',
      type: 'hallway',
      title: 'راهرو اتاق‌ها',
      initialYaw: 0,
      initialPitch: -2,
      mapX: 74,
      mapY: 48,
      roomSpec: {
        widthM: 2.6,
        depthM: 4.6,
        heightM: 2.9,
        wallRgb: warmWall,
        floorRgb: marbleFloor,
        floorGroutRgb: grout,
        ceilingRgb: ceil,
        coveGlowRgb: goldCove,
        doorways: [
          { yawDeg: -26, widthM: 1.05, heightM: 2.2, style: 'wood_door' },
          { yawDeg: 42, widthM: 0.95, heightM: 2.15, style: 'wood_door' },
          { yawDeg: 180, widthM: 1.35, heightM: 2.35, style: 'open_arch', accentColor: [240, 232, 220] },
        ],
      },
      hotspots: [
        {
          id: 'hs-hallway-bed1',
          type: 'navigation',
          label: 'ورود به اتاق خواب مستر',
          yaw: -26,
          pitch: -14,
          targetSceneId: 'bedroom_1',
          targetYaw: 0,
          targetPitch: -2,
        },
        {
          id: 'hs-hallway-bath',
          type: 'navigation',
          label: 'ورود به سرویس و حمام',
          yaw: 42,
          pitch: -14,
          targetSceneId: 'bathroom',
          targetYaw: 0,
          targetPitch: -2,
        },
        {
          id: 'hs-hallway-entrance',
          type: 'navigation',
          label: 'بازگشت به هال ورودی',
          yaw: 180,
          pitch: -14,
          targetSceneId: 'entrance_hall',
          targetYaw: -115,
          targetPitch: -2,
        },
      ],
    },
    {
      id: 'bedroom_1',
      type: 'bedroom',
      title: 'اتاق خواب مستر',
      initialYaw: 0,
      initialPitch: -2,
      mapX: 74,
      mapY: 22,
      roomSpec: {
        widthM: 4.4,
        depthM: 4.2,
        heightM: 2.95,
        wallRgb: [241, 234, 224],
        floorRgb: [216, 198, 174],
        floorGroutRgb: [190, 172, 148],
        ceilingRgb: ceil,
        coveGlowRgb: goldCove,
        hasBed: true,
        doorways: [
          { yawDeg: -85, widthM: 2.0, heightM: 2.25, style: 'window' },
          { yawDeg: 160, widthM: 1.05, heightM: 2.2, style: 'wood_door' },
        ],
      },
      hotspots: [
        {
          id: 'hs-bed1-hallway',
          type: 'navigation',
          label: 'بازگشت به راهرو',
          yaw: 160,
          pitch: -14,
          targetSceneId: 'hallway',
          targetYaw: 155,
          targetPitch: -2,
        },
      ],
    },
    {
      id: 'bathroom',
      type: 'bathroom',
      title: 'سرویس بهداشتی و حمام',
      initialYaw: 0,
      initialPitch: -3,
      mapX: 74,
      mapY: 66,
      roomSpec: {
        widthM: 2.8,
        depthM: 2.6,
        heightM: 2.75,
        wallRgb: [224, 217, 208],
        floorRgb: [198, 191, 182],
        floorGroutRgb: [164, 158, 150],
        ceilingRgb: [246, 243, 238],
        coveGlowRgb: goldCove,
        hasVanity: true,
        doorways: [{ yawDeg: 180, widthM: 0.92, heightM: 2.15, style: 'wood_door' }],
      },
      hotspots: [
        {
          id: 'hs-bath-hallway',
          type: 'navigation',
          label: 'بازگشت به راهرو',
          yaw: 180,
          pitch: -14,
          targetSceneId: 'hallway',
          targetYaw: -140,
          targetPitch: -2,
        },
      ],
    },
  ];

  return scenes;
}

/**
 * Generates real Pannellum multi-res sample tours on disk (strictly isolated per propertyId)
 * only if they don't already exist on disk.
 */
export async function buildSampleVirtualTourOnDisk(
  propertyId: string,
  variant: 'apartment' | 'villa'
): Promise<VirtualTourRecord> {
  const blueprints = buildDemoTourBlueprints(variant);
  const builtScenes: TourScene[] = [];

  for (const bp of blueprints) {
    const sceneDir = resolveTourSceneDir(propertyId, bp.id);
    const level1Sentinel = path.join(sceneDir, '1', 'f0_0.jpg');
    const previewFile = path.join(sceneDir, 'preview.jpg');
    const basePath = `/tours/${propertyId}/${bp.id}`;

    let multiRes: TourMultiResConfig = {
      basePath,
      path: '/%l/%s%y_%x',
      fallbackPath: '/fallback/%s',
      extension: 'jpg',
      tileResolution: 512,
      maxLevel: 2,
      cubeResolution: 1024,
    };

    const level2Sentinel = path.join(sceneDir, '2', 'f0_0.jpg');
    if (!fs.existsSync(level1Sentinel) || !fs.existsSync(level2Sentinel) || !fs.existsSync(previewFile)) {
      const rawRgb = renderArchitecturalEquirectangular(bp.roomSpec, 2048, 1024);
      const jpgBuf = await sharp(rawRgb, {
        raw: { width: 2048, height: 1024, channels: 3 },
      })
        .jpeg({ quality: 90 })
        .toBuffer();

      const generated = await generateMultiResPyramidFromBuffer({
        propertyId,
        sceneId: bp.id,
        inputBuffer: jpgBuf,
        maxTileLevels: 2, // Full crisp 2-level multi-res cubemap pyramid (512 + 1024)
      });
      multiRes = generated.multiRes;
    } else {
      // Detect existing maxLevel on disk cleanly
      const hasLevel2 = fs.existsSync(level2Sentinel);
      multiRes.maxLevel = hasLevel2 ? 2 : 1;
      multiRes.cubeResolution = hasLevel2 ? 1024 : 512;
    }

    builtScenes.push({
      id: bp.id,
      type: bp.type,
      title: bp.title,
      panoramaUrl: `${basePath}/equirect.jpg`,
      previewUrl: `${basePath}/preview.jpg`,
      renderMode: 'multires',
      multiRes,
      initialYaw: bp.initialYaw,
      initialPitch: bp.initialPitch,
      initialHfov: 98,
      minPitch: -85,
      maxPitch: 85,
      minHfov: 52,
      maxHfov: 118,
      mapX: bp.mapX,
      mapY: bp.mapY,
      sourceWidth: 2048,
      sourceHeight: 1024,
      processingStatus: 'ready',
      hotspots: bp.hotspots,
    });
  }

  const now = new Date().toISOString();
  return {
    id: `vt-${propertyId}`,
    propertyId,
    agencyId: DEFAULT_AGENCY_ID,
    agencyName: DEFAULT_AGENCY_NAME,
    marketplaceVisible: true,
    status: 'published',
    captureMethod: 'panorama_360',
    startSceneId: MANDATORY_START_SCENE_ID,
    requiredScenes: [...REQUIRED_SCENE_IDS],
    sceneFadeDurationMs: DEFAULT_SCENE_FADE_MS,
    scenes: builtScenes,
    attachedVideos: [],
    isSampleTour: true,
    createdAt: now,
    updatedAt: now,
    publishedAt: now,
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

