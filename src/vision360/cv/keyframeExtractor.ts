import { clamp, sphericalDirection } from './captureMath';
import {
  type FeatureSet,
  analyzeFrameQuality,
  dHashHammingDistance,
  matchFeatureSets,
} from './featureVision';
import type { VisionSpacePreset } from '../types';

export interface CalibratedCameraIntrinsics {
  model: 'OPENCV';
  width: number;
  height: number;
  hfovDeg: number;
  vfovDeg: number;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  k1: number;
  k2: number;
}

export interface WalkthroughSpaceMarker {
  spaceId: string;
  spaceName: string;
  spacePreset: VisionSpacePreset;
  enteredAtMs: number;
  fromNodeIndex: number;
}

export interface ExtractedKeyframeRecord {
  id: string;
  index: number;
  fileName: string;
  timestampMs: number;
  spaceId: string;
  spaceName: string;
  spacePreset: VisionSpacePreset;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  estimatedPositionMeters: [number, number, number];
  sharpnessScore: number;
  lumaMean: number;
  keypointCount: number;
  overlapWithPrevPct: number;
  parallaxNorm: number;
  matchedPairsWithPrev: number;
  dHash: string;
  width: number;
  height: number;
  blob?: Blob;
  previewUrl?: string;
}

export interface WalkthroughQualitySummary {
  frameCount: number;
  spacesVisited: number;
  meanSharpness: number;
  medianOverlapPct: number;
  meanMatchedPairs: number;
  estimatedPathMeters: number;
  hasSufficientParallax: boolean;
  readyForColmap3dgs: boolean;
  issuesFa: string[];
  recommendedHintFa: string;
}

export interface KeyframeEvaluationInput {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  timestampMs: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  hfovDeg: number;
  vfovDeg: number;
  angularVelocityDegPerSec?: number;
  spaceId: string;
  spaceName: string;
  spacePreset: VisionSpacePreset;
  previousKeyframe?: {
    timestampMs: number;
    yawDeg: number;
    pitchDeg: number;
    estimatedPositionMeters: [number, number, number];
    spaceId: string;
    dHash: string;
    features: FeatureSet;
  } | null;
}

export interface KeyframeEvaluationResult {
  accepted: boolean;
  reasonCode:
    | 'accepted_initial'
    | 'accepted_space_transition'
    | 'accepted_motion_overlap'
    | 'rejected_blurry'
    | 'rejected_exposure'
    | 'rejected_low_texture'
    | 'rejected_redundant_stillness'
    | 'rejected_excessive_jump';
  reasonFa: string;
  sharpnessScore: number;
  lumaMean: number;
  keypointCount: number;
  overlapWithPrevPct: number;
  parallaxNorm: number;
  matchedPairsWithPrev: number;
  dHash: string;
  features?: FeatureSet;
  estimatedPositionMeters: [number, number, number];
}

export function computeCalibratedIntrinsics(params: {
  width: number;
  height: number;
  hfovDeg: number;
  vfovDeg: number;
  k1?: number;
  k2?: number;
}): CalibratedCameraIntrinsics {
  const width = Math.max(16, Math.round(params.width));
  const height = Math.max(16, Math.round(params.height));
  const hfovDeg = clamp(params.hfovDeg, 25, 130);
  const vfovDeg = clamp(params.vfovDeg, 20, 125);
  const fx = (width * 0.5) / Math.tan((hfovDeg * Math.PI) / 360);
  const fy = (height * 0.5) / Math.tan((vfovDeg * Math.PI) / 360);
  return {
    model: 'OPENCV',
    width,
    height,
    hfovDeg: Number(hfovDeg.toFixed(2)),
    vfovDeg: Number(vfovDeg.toFixed(2)),
    fx: Number(fx.toFixed(2)),
    fy: Number(fy.toFixed(2)),
    cx: Number((width * 0.5).toFixed(2)),
    cy: Number((height * 0.5).toFixed(2)),
    k1: Number((params.k1 ?? -0.025).toFixed(5)),
    k2: Number((params.k2 ?? 0.008).toFixed(5)),
  };
}

export function estimateVisualPairMotion(
  prevFeatures: FeatureSet,
  currFeatures: FeatureSet
): {
  matchedPairs: number;
  medianShiftNorm: number;
  overlapPct: number;
  parallaxSpreadNorm: number;
} {
  const matches = matchFeatureSets(prevFeatures, currFeatures, 52);
  if (matches.length < 3) {
    // Fallback to coarse grid overlap if low-match jump occurred
    return {
      matchedPairs: matches.length,
      medianShiftNorm: 0.45,
      overlapPct: matches.length === 0 ? 15 : 32,
      parallaxSpreadNorm: 0.45,
    };
  }

  const dxs: number[] = [];
  const dys: number[] = [];
  const shifts: number[] = [];
  for (const m of matches) {
    const a = prevFeatures.keypoints[m.idxA];
    const b = currFeatures.keypoints[m.idxB];
    if (!a || !b) continue;
    const dx = (b.x - a.x) / Math.max(1, prevFeatures.width);
    const dy = (b.y - a.y) / Math.max(1, prevFeatures.height);
    dxs.push(dx);
    dys.push(dy);
    shifts.push(Math.hypot(dx, dy));
  }
  shifts.sort((a, b) => a - b);
  const medianShiftNorm = shifts[Math.floor(shifts.length / 2)] || 0;

  // Parallax spread = std/IQR around median flow (non-zero under 3D translation across depths!)
  const meanDx = dxs.reduce((s, v) => s + v, 0) / dxs.length;
  const meanDy = dys.reduce((s, v) => s + v, 0) / dys.length;
  const residuals = dxs.map((dx, i) => Math.hypot(dx - meanDx, dys[i] - meanDy));
  const parallaxSpreadNorm =
    residuals.reduce((s, v) => s + v, 0) / Math.max(1, residuals.length);

  // Overlapping fraction along dominant shift + match survival ratio
  const shiftOverlap = clamp(1 - medianShiftNorm * 1.45, 0, 1);
  const matchSurvival = clamp(
    matches.length / Math.max(10, Math.min(prevFeatures.keypoints.length, currFeatures.keypoints.length) * 0.65),
    0.2,
    1
  );
  const overlapPct = Math.round(clamp(shiftOverlap * (0.65 + 0.35 * matchSurvival) * 100, 0, 100));

  return {
    matchedPairs: matches.length,
    medianShiftNorm: Number(medianShiftNorm.toFixed(4)),
    overlapPct,
    parallaxSpreadNorm: Number(parallaxSpreadNorm.toFixed(4)),
  };
}

/**
 * Evaluates a candidate frame from continuous walkthrough video and decides whether to
 * select it as a calibrated keyframe for COLMAP + 3D Gaussian Splatting.
 */
export function evaluateWalkthroughFrame(
  input: KeyframeEvaluationInput
): KeyframeEvaluationResult {
  const { metrics: quality, features } = analyzeFrameQuality(
    input.rgba,
    input.width,
    input.height,
    input.angularVelocityDegPerSec ?? 12,
    input.previousKeyframe?.features ?? null,
    input.previousKeyframe ? [input.previousKeyframe.dHash] : []
  );

  if (quality.sharpnessScore < 18 || quality.angularVelocityDegPerSec > 52) {
    return {
      accepted: false,
      reasonCode: 'rejected_blurry',
      reasonFa: 'حرکت سریع یا تاری تصویر — کمی آرام‌تر حرکت کنید',
      sharpnessScore: quality.sharpnessScore,
      lumaMean: quality.lumaMean,
      keypointCount: quality.keypointCount,
      overlapWithPrevPct: 100,
      parallaxNorm: 0,
      matchedPairsWithPrev: 0,
      dHash: quality.dHash || '',
      estimatedPositionMeters: input.previousKeyframe?.estimatedPositionMeters || [0, 0, 0],
    };
  }

  if (quality.overexposedRatio > 0.42 || quality.underexposedRatio > 0.48) {
    return {
      accepted: false,
      reasonCode: 'rejected_exposure',
      reasonFa: 'نور نامتعادل یا سوختگی تصویر — رو به پنجره نگیرید',
      sharpnessScore: quality.sharpnessScore,
      lumaMean: quality.lumaMean,
      keypointCount: quality.keypointCount,
      overlapWithPrevPct: 100,
      parallaxNorm: 0,
      matchedPairsWithPrev: 0,
      dHash: quality.dHash || '',
      estimatedPositionMeters: input.previousKeyframe?.estimatedPositionMeters || [0, 0, 0],
    };
  }

  if (features.keypoints.length < 10 && quality.keypointCount < 10) {
    return {
      accepted: false,
      reasonCode: 'rejected_low_texture',
      reasonFa: 'دیوار کاملاً صاف بدون جزئیات — کمی به لبه‌ها یا اثاثیه بچرخید',
      sharpnessScore: quality.sharpnessScore,
      lumaMean: quality.lumaMean,
      keypointCount: features.keypoints.length,
      overlapWithPrevPct: 100,
      parallaxNorm: 0,
      matchedPairsWithPrev: 0,
      dHash: quality.dHash || '',
      features,
      estimatedPositionMeters: input.previousKeyframe?.estimatedPositionMeters || [0, 0, 0],
    };
  }

  const prev = input.previousKeyframe;
  if (!prev) {
    return {
      accepted: true,
      reasonCode: 'accepted_initial',
      reasonFa: 'نقطه شروع اسکن ثبت شد',
      sharpnessScore: quality.sharpnessScore,
      lumaMean: quality.lumaMean,
      keypointCount: features.keypoints.length,
      overlapWithPrevPct: 100,
      parallaxNorm: 0.2,
      matchedPairsWithPrev: features.keypoints.length,
      dHash: quality.dHash || '',
      features,
      estimatedPositionMeters: [0, 0, 0],
    };
  }

  // Estimate visual shift & overlap against previous accepted keyframe
  const motion = estimateVisualPairMotion(prev.features, features);
  const hashDist = dHashHammingDistance(prev.dHash, quality.dHash || prev.dHash);
  const dirA = sphericalDirection(prev.yawDeg, prev.pitchDeg);
  const dirB = sphericalDirection(input.yawDeg, input.pitchDeg);
  const dot = clamp(dirA[0] * dirB[0] + dirA[1] * dirB[1] + dirA[2] * dirB[2], -1, 1);
  const sensorAngleDeg = (Math.acos(dot) * 180) / Math.PI;
  const elapsedSec = Math.max(0.1, (input.timestampMs - prev.timestampMs) / 1000);

  // Estimate incremental camera translation along forward axis when parallax exceeds pure rotation
  const expectedRotShiftNorm = clamp(sensorAngleDeg / Math.max(30, input.hfovDeg), 0, 0.8);
  const residualTranslationParallax = Math.max(0, motion.medianShiftNorm - expectedRotShiftNorm * 0.45);
  const stepMeters = clamp(
    residualTranslationParallax * 1.35 + (hashDist > 8 && sensorAngleDeg < 8 ? 0.28 : 0),
    0,
    1.1
  );

  const yawRad = (input.yawDeg * Math.PI) / 180;
  const estPos: [number, number, number] = [
    Number((prev.estimatedPositionMeters[0] + Math.sin(yawRad) * stepMeters).toFixed(3)),
    prev.estimatedPositionMeters[1],
    Number((prev.estimatedPositionMeters[2] - Math.cos(yawRad) * stepMeters).toFixed(3)),
  ];

  const safeDHash = quality.dHash || '';
  const isSpaceChanged = input.spaceId !== prev.spaceId;
  if (isSpaceChanged) {
    return {
      accepted: true,
      reasonCode: 'accepted_space_transition',
      reasonFa: `ورود به ${input.spaceName} ثبت شد`,
      sharpnessScore: quality.sharpnessScore,
      lumaMean: quality.lumaMean,
      keypointCount: features.keypoints.length,
      overlapWithPrevPct: motion.overlapPct,
      parallaxNorm: Number((motion.medianShiftNorm + motion.parallaxSpreadNorm).toFixed(3)),
      matchedPairsWithPrev: motion.matchedPairs,
      dHash: safeDHash,
      features,
      estimatedPositionMeters: estPos,
    };
  }

  // Reject stillness redundancy (<11% shift and <11° angular change and low dHash delta)
  const hasMeaningfulShift =
    motion.medianShiftNorm >= 0.11 ||
    sensorAngleDeg >= 11 ||
    hashDist >= 9 ||
    elapsedSec >= 2.2;

  if (!hasMeaningfulShift || motion.overlapPct > 88) {
    return {
      accepted: false,
      reasonCode: 'rejected_redundant_stillness',
      reasonFa: 'حرکت یا تغییر زاویه کافی نیست — آرام جلو بروید',
      sharpnessScore: quality.sharpnessScore,
      lumaMean: quality.lumaMean,
      keypointCount: features.keypoints.length,
      overlapWithPrevPct: motion.overlapPct,
      parallaxNorm: motion.medianShiftNorm,
      matchedPairsWithPrev: motion.matchedPairs,
      dHash: safeDHash,
      features,
      estimatedPositionMeters: estPos,
    };
  }

  // Warn if huge visual jump killed overlap (<18% overlap and very few matches)
  if (motion.overlapPct < 18 && motion.matchedPairs < 4 && hashDist > 26 && sensorAngleDeg < 22) {
    return {
      accepted: false,
      reasonCode: 'rejected_excessive_jump',
      reasonFa: 'پرش زیاد بین فریم‌ها — کمی آرام‌تر برگردید تا هم‌پوشانی حفظ شود',
      sharpnessScore: quality.sharpnessScore,
      lumaMean: quality.lumaMean,
      keypointCount: features.keypoints.length,
      overlapWithPrevPct: motion.overlapPct,
      parallaxNorm: motion.medianShiftNorm,
      matchedPairsWithPrev: motion.matchedPairs,
      dHash: safeDHash,
      features,
      estimatedPositionMeters: estPos,
    };
  }

  return {
    accepted: true,
    reasonCode: 'accepted_motion_overlap',
    reasonFa: 'فریم کلیدی با هم‌پوشانی مناسب ثبت شد',
    sharpnessScore: quality.sharpnessScore,
    lumaMean: quality.lumaMean,
    keypointCount: features.keypoints.length,
    overlapWithPrevPct: motion.overlapPct,
    parallaxNorm: Number(Math.max(motion.medianShiftNorm, motion.parallaxSpreadNorm).toFixed(3)),
    matchedPairsWithPrev: motion.matchedPairs,
    dHash: safeDHash,
    features,
    estimatedPositionMeters: estPos,
  };
}

export function summarizeWalkthroughQuality(
  keyframes: ExtractedKeyframeRecord[]
): WalkthroughQualitySummary {
  const issuesFa: string[] = [];
  if (keyframes.length === 0) {
    return {
      frameCount: 0,
      spacesVisited: 0,
      meanSharpness: 0,
      medianOverlapPct: 0,
      meanMatchedPairs: 0,
      estimatedPathMeters: 0,
      hasSufficientParallax: false,
      readyForColmap3dgs: false,
      issuesFa: ['هنوز هیچ فریم کلیدی از حرکت در ملک ثبت نشده است.'],
      recommendedHintFa: 'از درب ورودی دکمه شروع را بزنید و هنگام راه رفتن آرام دوربین را بچرخانید.',
    };
  }

  const spaces = new Set(keyframes.map((k) => k.spaceId));
  const sharpMean = Math.round(
    keyframes.reduce((s, k) => s + k.sharpnessScore, 0) / keyframes.length
  );
  const overlaps = keyframes.slice(1).map((k) => k.overlapWithPrevPct).sort((a, b) => a - b);
  const medianOverlap = overlaps.length
    ? overlaps[Math.floor(overlaps.length / 2)]
    : 100;
  const meanMatched = Math.round(
    keyframes.slice(1).reduce((s, k) => s + k.matchedPairsWithPrev, 0) /
      Math.max(1, keyframes.length - 1)
  );

  let pathMeters = 0;
  for (let i = 1; i < keyframes.length; i++) {
    const a = keyframes[i - 1].estimatedPositionMeters;
    const b = keyframes[i].estimatedPositionMeters;
    pathMeters += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  pathMeters = Number(pathMeters.toFixed(2));

  const parallaxFrames = keyframes.filter((k) => k.parallaxNorm >= 0.08).length;
  const hasSufficientParallax = keyframes.length >= 18 && (pathMeters >= 0.5 || parallaxFrames >= 12);

  if (keyframes.length < 18) {
    issuesFa.push(
      `تعداد فریم‌های کلیدی کم است (${keyframes.length} فریم؛ حداقل ۱۸ فریم هم‌پوشان برای بازسازی COLMAP لازم است).`
    );
  }
  if (medianOverlap < 28) {
    issuesFa.push(
      `هم‌پوشانی میانگین فریم‌ها پایین است (${medianOverlap}٪)؛ حرکت در اتاق کمی سریع بوده است.`
    );
  }
  if (sharpMean < 24) {
    issuesFa.push(`وضوح تصویر پایین است (${sharpMean}٪)؛ در نور بیشتر و بدون لرزش حرکت کنید.`);
  }
  if (!hasSufficientParallax && keyframes.length >= 12) {
    issuesFa.push(
      'جابجایی مکانی (Parallax) دوربین کم است؛ برای مدل سه‌بعدی واقعی علاوه بر چرخش، چند قدم در فضا حرکت کنید.'
    );
  }

  const readyForColmap3dgs = issuesFa.length === 0;
  const recommendedHintFa = readyForColmap3dgs
    ? `اسکن پیوسته با ${keyframes.length} فریم کلیدی و هم‌پوشانی ${medianOverlap}٪ آماده ارسال به موتور COLMAP + 3DGS است.`
    : issuesFa[0];

  return {
    frameCount: keyframes.length,
    spacesVisited: spaces.size,
    meanSharpness: sharpMean,
    medianOverlapPct: medianOverlap,
    meanMatchedPairs: meanMatched,
    estimatedPathMeters: pathMeters,
    hasSufficientParallax,
    readyForColmap3dgs,
    issuesFa,
    recommendedHintFa,
  };
}

export function buildWalkthroughManifestPayload(params: {
  propertyId: string;
  projectTitle: string;
  intrinsics: CalibratedCameraIntrinsics;
  keyframes: ExtractedKeyframeRecord[];
  quality: WalkthroughQualitySummary;
}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    captureMode: 'continuous_walkthrough',
    propertyId: params.propertyId,
    projectTitle: params.projectTitle,
    capturedAt: new Date().toISOString(),
    intrinsics: params.intrinsics,
    quality: params.quality,
    frames: params.keyframes.map((k) => ({
      index: k.index,
      fileName: k.fileName,
      timestampMs: k.timestampMs,
      spaceId: k.spaceId,
      spaceName: k.spaceName,
      spacePreset: k.spacePreset,
      imuYawDeg: k.yawDeg,
      imuPitchDeg: k.pitchDeg,
      imuRollDeg: k.rollDeg,
      estimatedPositionMeters: k.estimatedPositionMeters,
      overlapWithPrevPct: k.overlapWithPrevPct,
      parallaxNorm: k.parallaxNorm,
      sharpnessScore: k.sharpnessScore,
    })),
  };
}
