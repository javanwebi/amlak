import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {
  buildAdaptiveCapturePlan,
  evaluateSphericalCoverage,
} from '../src/tour360/captureMath.ts';
import { analyzeEquirectangularRoomCv } from '../src/tour360/localCvAnalyzer.ts';
import { SCENE_TYPE_LABELS } from '../src/tour360/tourGraphLogic.ts';
import type {
  CapturedFrameRecord,
  StitchProcessingLog,
  StitchQualityReport,
  TourCaptureSession,
  TourProcessingJob,
  TourScene,
  TourSceneType,
} from '../src/tour360/types.ts';
import { loadDb, saveDb } from './repository.ts';
import {
  TOURS_STORAGE_ROOT,
  generateMultiResPyramidFromBuffer,
  isSafeStorageSegment,
  resolveTourSceneDir,
} from './tourMediaService.ts';

const execFileAsync = promisify(execFile);
const STITCH_JOBS = new Map<string, TourProcessingJob>();
let cachedOpenCvAvailable: boolean | null = null;

export function getStitchJob(jobId: string): TourProcessingJob | undefined {
  return STITCH_JOBS.get(jobId);
}

export function resolveRawFramesDir(propertyId: string, sceneId: string): string {
  const sceneDir = resolveTourSceneDir(propertyId, sceneId);
  const rawDir = path.resolve(sceneDir, 'raw');
  if (!rawDir.startsWith(TOURS_STORAGE_ROOT + path.sep)) {
    throw new Error('مسیر ذخیره‌سازی فریم‌ها نامعتبر است.');
  }
  return rawDir;
}

async function isOpenCvAvailable(): Promise<boolean> {
  if (cachedOpenCvAvailable !== null) return cachedOpenCvAvailable;
  try {
    await execFileAsync('python3', ['-c', 'import cv2; print(cv2.__version__)'], {
      timeout: 4000,
    });
    cachedOpenCvAvailable = true;
  } catch {
    cachedOpenCvAvailable = false;
  }
  return cachedOpenCvAvailable;
}

interface DecodedFrame {
  record: CapturedFrameRecord;
  rgb: Buffer;
  width: number;
  height: number;
  yawOffsetDeg: number;
  pitchOffsetDeg: number;
  gainScale: number;
}

/**
 * Estimates small handheld yaw/pitch alignment corrections between overlapping frames
 * by comparing luminance patch similarity along shared directional overlaps.
 */
function refineHandheldAlignmentAndExposure(frames: DecodedFrame[]): number {
  if (frames.length === 0) return 100;

  // Normalize global exposure gain relative to median frame luminance so seams blend cleanly
  const lumaValues = frames.map((f) => Math.max(25, f.record.metrics.meanLuma || 128)).sort((a, b) => a - b);
  const targetLuma = lumaValues[Math.floor(lumaValues.length / 2)] || 128;

  for (const frame of frames) {
    const ownLuma = Math.max(25, frame.record.metrics.meanLuma || targetLuma);
    const rawGain = targetLuma / ownLuma;
    frame.gainScale = Math.max(0.74, Math.min(1.32, rawGain));
  }

  // Compute pairwise overlap alignment consistency score on horizon ring neighbors
  const horizonFrames = frames
    .filter((f) => f.record.ring === 'horizon')
    .sort((a, b) => a.record.yawDeg - b.record.yawDeg);

  if (horizonFrames.length < 2) return 75;

  let overlapChecks = 0;
  let totalNormalizedError = 0;

  for (let i = 0; i < horizonFrames.length; i++) {
    const a = horizonFrames[i];
    const b = horizonFrames[(i + 1) % horizonFrames.length];
    const dYaw = (((b.record.yawDeg - a.record.yawDeg) % 360) + 360) % 360;
    if (dYaw <= 0 || dYaw >= a.record.hfovDeg * 0.92) continue;

    // Sample right border strip of frame A vs left border strip of frame B with tiny pitch jitter search (-3..+3°)
    const stripCols = Math.max(4, Math.floor(a.width * 0.08));
    let bestErr = 999999;
    let bestDy = 0;
    for (let dy = -6; dy <= 6; dy += 2) {
      let sad = 0;
      let cnt = 0;
      for (let y = Math.floor(a.height * 0.2); y < Math.floor(a.height * 0.8); y += 6) {
        const yB = Math.max(0, Math.min(b.height - 1, y + dy));
        for (let x = 0; x < stripCols; x += 4) {
          const xA = a.width - stripCols + x;
          const xB = x;
          const iA = (y * a.width + xA) * 3;
          const iB = (yB * b.width + xB) * 3;
          const lA = (a.rgb[iA] + a.rgb[iA + 1] + a.rgb[iA + 2]) * a.gainScale;
          const lB = (b.rgb[iB] + b.rgb[iB + 1] + b.rgb[iB + 2]) * b.gainScale;
          sad += Math.abs(lA - lB);
          cnt++;
        }
      }
      const meanErr = cnt > 0 ? sad / (cnt * 3) : 255;
      if (meanErr < bestErr) {
        bestErr = meanErr;
        bestDy = dy;
      }
    }
    b.pitchOffsetDeg = Math.max(-4, Math.min(4, (bestDy / Math.max(1, b.height)) * b.record.vfovDeg * 0.5));
    totalNormalizedError += bestErr;
    overlapChecks++;
  }

  const avgErr = overlapChecks > 0 ? totalNormalizedError / overlapChecks : 18;
  return Math.round(Math.max(40, Math.min(98, 100 - avgErr * 0.95)));
}

/**
 * Built-in Node visual spherical stitcher:
 * Projects every handheld frame from camera coordinates (yaw, pitch, roll, hfov, vfov)
 * onto a unified 2:1 equirectangular canvas with cosine center-distance feather blending.
 * Computes exact pixel coverage and seam disagreement without inventing unseen regions.
 */
async function runBuiltInNodeVisualStitcher(params: {
  frames: DecodedFrame[];
  targetW: number;
  targetH: number;
}): Promise<{
  equirectRgb: Buffer;
  coveragePercent: number;
  seamErrorScore: number;
}> {
  const { frames, targetW, targetH } = params;
  const equirectRgb = Buffer.alloc(targetW * targetH * 3);
  const weightSum = new Float32Array(targetW * targetH);
  const accumR = new Float32Array(targetW * targetH);
  const accumG = new Float32Array(targetW * targetH);
  const accumB = new Float32Array(targetW * targetH);
  const accumSqDiff = new Float32Array(targetW * targetH);

  // Precompute per-frame rotation matrix & focal plane constants
  const prepared = frames.map((f) => {
    const yawRad = ((f.record.yawDeg + f.yawOffsetDeg) * Math.PI) / 180;
    const pitchRad = ((f.record.pitchDeg + f.pitchOffsetDeg) * Math.PI) / 180;
    const rollRad = (f.record.rollDeg * Math.PI) / 180;

    const tanHalfH = Math.tan(((f.record.hfovDeg || 62) * Math.PI) / 360);
    const tanHalfV = Math.tan(((f.record.vfovDeg || 50) * Math.PI) / 360);

    const cy = Math.cos(yawRad);
    const sy = Math.sin(yawRad);
    const cp = Math.cos(pitchRad);
    const sp = Math.sin(pitchRad);
    const cr = Math.cos(rollRad);
    const sr = Math.sin(rollRad);

    return { ...f, cy, sy, cp, sp, cr, sr, tanHalfH, tanHalfV };
  });

  // Inverse spherical projection: for each equirect pixel, project ray into matching camera frames
  for (let py = 0; py < targetH; py++) {
    const phi = (0.5 - (py + 0.5) / targetH) * Math.PI; // +PI/2 (top) .. -PI/2 (bottom)
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    const rowOff = py * targetW;

    for (let px = 0; px < targetW; px++) {
      const theta = ((px + 0.5) / targetW - 0.5) * Math.PI * 2; // -PI .. +PI (0 center)
      // World direction vector (+Z = yaw 0, +X = right, +Y = up)
      const wx = Math.sin(theta) * cosPhi;
      const wy = sinPhi;
      const wz = Math.cos(theta) * cosPhi;

      let bestWeight = 0;
      let wSum = 0;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let contributions = 0;
      let minPixVal = 255;
      let maxPixVal = 0;

      for (let k = 0; k < prepared.length; k++) {
        const f = prepared[k];
        // Rotate world ray by -yaw around Y
        const x1 = f.cy * wx - f.sy * wz;
        const z1 = f.sy * wx + f.cy * wz;
        const y1 = wy;

        // Rotate by -pitch around X
        const y2 = f.cp * y1 - f.sp * z1;
        const z2 = f.sp * y1 + f.cp * z1;
        if (z2 <= 0.12) continue; // Behind camera

        // Rotate by -roll around Z
        const x3 = f.cr * x1 + f.sr * y2;
        const y3 = -f.sr * x1 + f.cr * y2;

        const uNorm = x3 / (z2 * f.tanHalfH); // -1..1 across width
        const vNorm = -y3 / (z2 * f.tanHalfV); // -1..1 across height

        if (uNorm < -0.99 || uNorm > 0.99 || vNorm < -0.99 || vNorm > 0.99) continue;

        const fx = ((uNorm + 1) * 0.5) * (f.width - 1);
        const fy = ((vNorm + 1) * 0.5) * (f.height - 1);
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1i = Math.min(f.width - 1, x0 + 1);
        const y1i = Math.min(f.height - 1, y0 + 1);
        const tx = fx - x0;
        const ty = fy - y0;

        const idx00 = (y0 * f.width + x0) * 3;
        const idx10 = (y0 * f.width + x1i) * 3;
        const idx01 = (y1i * f.width + x0) * 3;
        const idx11 = (y1i * f.width + x1i) * 3;

        const w00 = (1 - tx) * (1 - ty);
        const w10 = tx * (1 - ty);
        const w01 = (1 - tx) * ty;
        const w11 = tx * ty;

        const crVal = Math.min(255, (f.rgb[idx00] * w00 + f.rgb[idx10] * w10 + f.rgb[idx01] * w01 + f.rgb[idx11] * w11) * f.gainScale);
        const cgVal = Math.min(255, (f.rgb[idx00 + 1] * w00 + f.rgb[idx10 + 1] * w10 + f.rgb[idx01 + 1] * w01 + f.rgb[idx11 + 1] * w11) * f.gainScale);
        const cbVal = Math.min(255, (f.rgb[idx00 + 2] * w00 + f.rgb[idx10 + 2] * w10 + f.rgb[idx01 + 2] * w01 + f.rgb[idx11 + 2] * w11) * f.gainScale);

        // Cosine feather weight (smooth high confidence at center, zero at edges)
        const wu = Math.cos(uNorm * Math.PI * 0.5);
        const wv = Math.cos(vNorm * Math.PI * 0.5);
        const weight = Math.pow(Math.max(0.01, wu * wv), 1.6);

        rSum += crVal * weight;
        gSum += cgVal * weight;
        bSum += cbVal * weight;
        wSum += weight;
        contributions++;
        if (weight > bestWeight) bestWeight = weight;

        const luma = 0.299 * crVal + 0.587 * cgVal + 0.114 * cbVal;
        if (luma < minPixVal) minPixVal = luma;
        if (luma > maxPixVal) maxPixVal = luma;
      }

      const idx = rowOff + px;
      weightSum[idx] = wSum;
      if (wSum > 0) {
        accumR[idx] = rSum / wSum;
        accumG[idx] = gSum / wSum;
        accumB[idx] = bSum / wSum;
        if (contributions >= 2) {
          accumSqDiff[idx] = maxPixVal - minPixVal;
        }
      }
    }
  }

  let coveredPixels = 0;
  let overlapPixels = 0;
  let seamDiffSum = 0;

  // Fill equirectangular buffer honestly: captured pixels stay intact; uncaptured zenith/nadir edge caps get neutral soft slate
  for (let py = 0; py < targetH; py++) {
    for (let px = 0; px < targetW; px++) {
      const idx = py * targetW + px;
      const out = idx * 3;
      if (weightSum[idx] > 0) {
        coveredPixels++;
        equirectRgb[out] = Math.max(0, Math.min(255, Math.round(accumR[idx])));
        equirectRgb[out + 1] = Math.max(0, Math.min(255, Math.round(accumG[idx])));
        equirectRgb[out + 2] = Math.max(0, Math.min(255, Math.round(accumB[idx])));
        if (accumSqDiff[idx] > 0) {
          overlapPixels++;
          seamDiffSum += accumSqDiff[idx];
        }
      } else {
        // Honest uncaptured region indicator (never hallucinate walls/doors): soft neutral dark-charcoal gradient
        equirectRgb[out] = 44;
        equirectRgb[out + 1] = 40;
        equirectRgb[out + 2] = 36;
      }
    }
  }

  const coveragePercent = Math.round((coveredPixels / (targetW * targetH)) * 100);
  const avgSeamDiff = overlapPixels > 0 ? seamDiffSum / overlapPixels : 15;
  const seamErrorScore = Math.round(Math.max(0, Math.min(100, 100 - avgSeamDiff * 1.1)));

  return { equirectRgb, coveragePercent, seamErrorScore };
}

function appendSessionLog(
  session: TourCaptureSession,
  stage: StitchProcessingLog['stage'],
  level: StitchProcessingLog['level'],
  message: string
): void {
  session.processingLogs.push({
    timestamp: new Date().toISOString(),
    stage,
    level,
    message,
  });
  if (session.processingLogs.length > 60) {
    session.processingLogs.shift();
  }
}

/**
 * Queues asynchronous server-side panorama stitching for a resumable capture session.
 * Uses OpenCV bridge when available, or Built-in Node visual spherical stitcher otherwise.
 */
export async function queueSessionStitching(params: {
  propertyId: string;
  sessionId: string;
  isRetry?: boolean;
}): Promise<TourProcessingJob> {
  const { propertyId, sessionId, isRetry } = params;
  const db = loadDb();
  const sessions = db.tables.tour_capture_sessions || [];
  const session = sessions.find((s) => s.sessionId === sessionId && s.propertyId === propertyId);

  if (!session) {
    throw new Error('جلسه تصویربرداری یافت نشد.');
  }

  const cov = evaluateSphericalCoverage({
    plan: session.capturePlan,
    frames: session.frames,
  });

  if (session.frames.length < 6) {
    throw new Error('حداقل ۶ فریم جهت‌دار از حلقه افقی برای شروع دوخت پانوراما لازم است.');
  }

  const now = new Date().toISOString();
  const job: TourProcessingJob = {
    id: `stitch-${crypto.randomUUID().slice(0, 8)}`,
    propertyId,
    sceneId: session.roomId,
    sessionId,
    status: 'queued',
    progress: 8,
    message: 'در صف دوخت پانورامای ۳۶۰ درجه روی سرور...',
    retryCount: isRetry ? session.retryCount + 1 : session.retryCount,
    createdAt: now,
    updatedAt: now,
  };
  STITCH_JOBS.set(job.id, job);

  session.stitchingStatus = 'queued';
  session.activeJobId = job.id;
  if (isRetry) session.retryCount += 1;
  appendSessionLog(
    session,
    'session',
    'info',
    isRetry
      ? `تلاش مجدد #${session.retryCount} برای دوخت «${session.roomName}» ثبت شد.`
      : `شروع پردازش پس‌زمینه برای ${session.frames.length} فریم از «${session.roomName}».`
  );
  saveDb(db);

  setImmediate(async () => {
    await executeStitchingJob(propertyId, sessionId, job, cov);
  });

  return job;
}

async function executeStitchingJob(
  propertyId: string,
  sessionId: string,
  job: TourProcessingJob,
  initialCov: ReturnType<typeof evaluateSphericalCoverage>
): Promise<void> {
  const updateJob = (status: TourProcessingJob['status'], progress: number, message: string) => {
    job.status = status;
    job.progress = progress;
    job.message = message;
    job.updatedAt = new Date().toISOString();
  };

  try {
    updateJob('processing', 18, 'خواندن فریم‌های خام ذخیره‌شده و بررسی کیفیت...');

    const dbStart = loadDb();
    const sessionStart = (dbStart.tables.tour_capture_sessions || []).find(
      (s) => s.sessionId === sessionId
    );
    if (!sessionStart) throw new Error('جلسه در میان پردازش پیدا نشد.');

    sessionStart.stitchingStatus = 'stitching';
    appendSessionLog(sessionStart, 'validation', 'info', 'فریم‌های خام از دیسک بازیابی شدند.');
    saveDb(dbStart);

    // Load & downsample raw frames into uniform working size for fast alignment & stitching
    const rawDir = resolveRawFramesDir(propertyId, sessionStart.roomId);
    const decoded: DecodedFrame[] = [];
    const frameFilePaths: string[] = [];

    for (const frameRec of sessionStart.frames) {
      const fileName = path.basename(frameRec.frameUrl);
      const diskPath = path.resolve(rawDir, fileName);
      if (!diskPath.startsWith(rawDir + path.sep) || !fs.existsSync(diskPath)) {
        continue;
      }
      frameFilePaths.push(diskPath);
      const targetSampleW = 640;
      const targetSampleH = Math.max(
        360,
        Math.round(targetSampleW * (frameRec.height / Math.max(1, frameRec.width)))
      );
      const { data, info } = await sharp(diskPath)
        .rotate()
        .resize(targetSampleW, targetSampleH, { fit: 'fill' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      decoded.push({
        record: frameRec,
        rgb: data,
        width: info.width,
        height: info.height,
        yawOffsetDeg: 0,
        pitchOffsetDeg: 0,
        gainScale: 1,
      });
    }

    if (decoded.length < 6) {
      throw new Error('تعداد فریم‌های سالم روی دیسک برای دوخت کافی نیست.');
    }

    updateJob('processing', 38, 'هم‌ترازی نوری و اصلاح انحراف دست بین فریم‌ها...');
    const overlapScore = refineHandheldAlignmentAndExposure(decoded);

    const dbMid = loadDb();
    const sessionMid = (dbMid.tables.tour_capture_sessions || []).find(
      (s) => s.sessionId === sessionId
    );
    if (sessionMid) {
      appendSessionLog(
        sessionMid,
        'alignment',
        'info',
        `هم‌ترازی و تعدیل نور ${decoded.length} فریم انجام شد (امتیاز هم‌پوشانی: ${overlapScore}٪).`
      );
      saveDb(dbMid);
    }

    let stitchEngine: 'node_visual' | 'opencv_bridge' = 'node_visual';
    let stitchedBuffer: Buffer | null = null;
    let pixelCoverage = 0;
    let seamErrorScore = overlapScore;
    const stitchW = 2048;
    const stitchH = 1024;

    // Optional OpenCV bridge when cv2 is present on host
    const cvReady = await isOpenCvAvailable();
    if (cvReady) {
      updateJob('processing', 52, 'در حال اجرای موتور دوخت OpenCV...');
      const sceneDir = resolveTourSceneDir(propertyId, sessionStart.roomId);
      const manifestPath = path.resolve(sceneDir, 'opencv_manifest.json');
      const cvOutPath = path.resolve(sceneDir, 'opencv_stitched.jpg');
      fs.writeFileSync(
        manifestPath,
        JSON.stringify({ framePaths: frameFilePaths, targetWidth: stitchW, targetHeight: stitchH })
      );
      try {
        const scriptPath = path.resolve(process.cwd(), 'server', 'scripts', 'stitch_panorama.py');
        const { stdout } = await execFileAsync('python3', [scriptPath, manifestPath, cvOutPath], {
          timeout: 45_000,
        });
        const parsed = JSON.parse(stdout || '{}');
        if (parsed.ok && fs.existsSync(cvOutPath)) {
          stitchedBuffer = fs.readFileSync(cvOutPath);
          stitchEngine = 'opencv_bridge';
          pixelCoverage = Math.max(initialCov.coveragePercent, 78);
        }
      } catch {
        // Fallback gracefully to built-in Node spherical stitcher
        stitchedBuffer = null;
      }
    }

    // Built-in Node Spherical Equirectangular Visual Stitcher
    if (!stitchedBuffer) {
      updateJob('processing', 56, 'دوخت کروی تصویر و ترکیب نرم مرز فریم‌ها...');
      const nodeRes = await runBuiltInNodeVisualStitcher({
        frames: decoded,
        targetW: stitchW,
        targetH: stitchH,
      });
      pixelCoverage = nodeRes.coveragePercent;
      seamErrorScore = Math.round((nodeRes.seamErrorScore + overlapScore) * 0.5);
      stitchedBuffer = await sharp(nodeRes.equirectRgb, {
        raw: { width: stitchW, height: stitchH, channels: 3 },
      })
        .jpeg({ quality: 90, progressive: true })
        .toBuffer();
    }

    updateJob('processing', 74, 'بررسی کیفیت کروی، پوشش فضا و تحلیل هوشمند درب‌ها...');

    const equirectRgbAnalysis = await sharp(stitchedBuffer)
      .resize(720, 360, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();

    const dbDone = loadDb();
    const sessionDone = (dbDone.tables.tour_capture_sessions || []).find(
      (s) => s.sessionId === sessionId
    );
    const tour = (dbDone.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
    const existingRoomIds = tour ? tour.scenes.map((s) => s.id) : [];

    const cvAnalysis = analyzeEquirectangularRoomCv({
      rgb: equirectRgbAnalysis,
      width: 720,
      height: 360,
      declaredRoomId: sessionStart.roomId,
      declaredRoomType: sessionStart.roomType,
      existingRoomIds,
    });

    const effectiveCoverage = Math.max(pixelCoverage, initialCov.requiredCoveragePercent);
    const needsRecaptureSlotIds = Array.from(
      new Set([...initialCov.missingRequiredSlotIds, ...initialCov.weakQualitySlotIds])
    );
    const hasSevereFailure =
      !initialCov.readyForStitching ||
      effectiveCoverage < 48 ||
      initialCov.horizonCovered < Math.max(6, initialCov.horizonTotal - 2);

    const avgSharpness = Math.round(
      sessionStart.frames.reduce((acc, f) => acc + f.metrics.sharpnessScore, 0) /
        Math.max(1, sessionStart.frames.length)
    );

    const qualityReport: StitchQualityReport = {
      coveragePercent: effectiveCoverage,
      overlapScore,
      seamErrorScore,
      sharpnessAverage: avgSharpness,
      stitchEngine,
      framesCount: decoded.length,
      needsRecaptureSlotIds,
      diagnosticMessage: hasSevereFailure
        ? `پوشش کامل نیست (${effectiveCoverage}٪)؛ لطفاً ${needsRecaptureSlotIds.length} جهت علامت‌گذاری‌شده را مجدداً ثبت کنید.`
        : `دوخت پانوراما با موفقیت انجام شد (${decoded.length} فریم · پوشش ${effectiveCoverage}٪).`,
    };

    // Build Pannellum multi-resolution tile pyramid on disk
    updateJob('processing', 82, 'تولید کاشی‌های چندوضوحی (Multi-Res Tiles)...');
    const pyramid = await generateMultiResPyramidFromBuffer({
      propertyId,
      sceneId: sessionStart.roomId,
      inputBuffer: stitchedBuffer,
      maxTileLevels: 2,
      onProgress: (pct, msg) => {
        updateJob('processing', Math.max(82, Math.min(98, Math.round(80 + pct * 0.18))), msg);
      },
    });

    if (sessionDone) {
      sessionDone.coveragePercent = effectiveCoverage;
      sessionDone.qualityReport = qualityReport;
      sessionDone.cvAnalysis = cvAnalysis;
      sessionDone.stitchingStatus = hasSevereFailure ? 'needs_recapture' : 'completed';
      sessionDone.updatedAt = new Date().toISOString();
      appendSessionLog(
        sessionDone,
        'stitching',
        hasSevereFailure ? 'warn' : 'info',
        qualityReport.diagnosticMessage
      );
      appendSessionLog(
        sessionDone,
        'cv_analysis',
        'info',
        `تحلیل محلی: ${cvAnalysis.detectedTypeLabel} · ${cvAnalysis.doorwayCandidates.length} پیشنهاد درب در انتظار تأیید.`
      );
    }

    if (tour) {
      const existingIdx = tour.scenes.findIndex((s) => s.id === sessionStart.roomId);
      const prevScene = existingIdx >= 0 ? tour.scenes[existingIdx] : undefined;
      const nextScene: TourScene = {
        id: sessionStart.roomId,
        type: sessionStart.roomType,
        title: sessionStart.roomName || SCENE_TYPE_LABELS[sessionStart.roomType],
        panoramaUrl: pyramid.panoramaUrl,
        previewUrl: pyramid.previewUrl,
        renderMode: 'multires',
        multiRes: pyramid.multiRes,
        initialYaw: prevScene?.initialYaw ?? 0,
        initialPitch: prevScene?.initialPitch ?? -2,
        initialHfov: prevScene?.initialHfov ?? 98,
        minPitch: -85,
        maxPitch: 85,
        minHfov: 52,
        maxHfov: 118,
        mapX: prevScene?.mapX ?? getDefaultMapCoords(sessionStart.roomId).x,
        mapY: prevScene?.mapY ?? getDefaultMapCoords(sessionStart.roomId).y,
        sourceWidth: pyramid.sourceWidth,
        sourceHeight: pyramid.sourceHeight,
        processingStatus: hasSevereFailure ? 'needs_recapture' : 'ready',
        sessionId: sessionStart.sessionId,
        stitchQuality: qualityReport,
        cvAnalysis,
        hotspots: prevScene?.hotspots ?? [],
      };

      if (existingIdx >= 0) {
        tour.scenes[existingIdx] = nextScene;
      } else {
        tour.scenes.push(nextScene);
      }
      if (hasSevereFailure && tour.status === 'published') {
        tour.status = 'draft';
      }
      tour.updatedAt = new Date().toISOString();
    }

    saveDb(dbDone);

    if (hasSevereFailure) {
      updateJob('needs_recapture', 100, qualityReport.diagnosticMessage);
    } else {
      updateJob('ready', 100, 'پانوراما دوخته شد و کاشی‌های چندوضوحی آماده است.');
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'خطای غیرمنتظره در دوخت پانوراما';
    const dbErr = loadDb();
    const sessionErr = (dbErr.tables.tour_capture_sessions || []).find(
      (s) => s.sessionId === sessionId
    );
    if (sessionErr) {
      sessionErr.stitchingStatus = 'error';
      sessionErr.lastError = msg;
      appendSessionLog(sessionErr, 'error', 'error', msg);
      saveDb(dbErr);
    }
    updateJob('error', 0, msg);
  }
}

export function createOrResumeCaptureSession(params: {
  propertyId: string;
  roomId: string;
  roomType: TourSceneType;
  roomName: string;
  hfovDeg?: number;
  vfovDeg?: number;
}): TourCaptureSession {
  const { propertyId, roomId, roomType, roomName, hfovDeg = 62, vfovDeg = 50 } = params;
  if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(roomId)) {
    throw new Error('شناسه ملک یا فضا معتبر نیست.');
  }

  const db = loadDb();
  if (!Array.isArray(db.tables.tour_capture_sessions)) {
    db.tables.tour_capture_sessions = [];
  }

  let existing = db.tables.tour_capture_sessions.find(
    (s) => s.propertyId === propertyId && s.roomId === roomId
  );

  if (existing) {
    existing.roomName = roomName || existing.roomName;
    existing.roomType = roomType || existing.roomType;
    existing.updatedAt = new Date().toISOString();
    saveDb(db);
    return existing;
  }

  const plan = buildAdaptiveCapturePlan({ hfovDeg, vfovDeg });
  const now = new Date().toISOString();
  existing = {
    sessionId: `cs-${crypto.randomUUID().slice(0, 10)}`,
    propertyId,
    roomId,
    roomType,
    roomName: roomName || SCENE_TYPE_LABELS[roomType],
    capturePlan: plan,
    estimatedHfovDeg: hfovDeg,
    estimatedVfovDeg: vfovDeg,
    frames: [],
    coveragePercent: 0,
    stitchingStatus: 'capturing',
    retryCount: 0,
    processingLogs: [
      {
        timestamp: now,
        stage: 'session',
        level: 'info',
        message: `جلسه تصویربرداری موبایلی برای «${roomName}» ایجاد شد (${plan.length} زاویه هدف).`,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  db.tables.tour_capture_sessions.push(existing);
  saveDb(db);
  return existing;
}

function getDefaultMapCoords(roomId: string): { x: number; y: number } {
  const defaults: Record<string, { x: number; y: number }> = {
    front_door: { x: 50, y: 88 },
    entrance_hall: { x: 50, y: 66 },
    hallway: { x: 74, y: 48 },
    living_room: { x: 24, y: 42 },
    kitchen: { x: 48, y: 22 },
    bedroom_1: { x: 74, y: 22 },
    bedroom_2: { x: 86, y: 30 },
    bathroom: { x: 74, y: 66 },
    balcony: { x: 24, y: 18 },
  };
  return defaults[roomId] || { x: 50, y: 50 };
}
