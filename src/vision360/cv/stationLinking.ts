import { estimateRotationRansac, matchFeatureSets, type FeatureSet } from './featureVision';
import { multiplyMat3, projectPixelToRay, radToDeg, rotateVec3, transposeMat3, type Mat3 } from './captureMath';

export type StationLinkDecision = 'connected' | 'uncertain' | 'disconnected';
export interface StationLinkEvidence {
  decision: StationLinkDecision;
  matchedFeatures: number;
  inliers: number;
  inlierRatio: number;
  meanAngularErrorDeg: number;
  parallaxScore: number;
  spatialCoverage: number;
  confidence: number;
  reason: string;
}
export interface StationLinkInput {
  previous: FeatureSet;
  next: FeatureSet;
  previousRotation: Mat3;
  nextRotation: Mat3;
  previousHfovDeg: number;
  nextHfovDeg: number;
}

/** Conservative gate: IMU rotation alone can never confirm a station connection. */
export function classifyStationLinkEvidence(input: {
  matchedFeatures: number;
  inliers: number;
  meanAngularErrorDeg: number;
  parallaxScore: number;
  spatialCoverage: number;
}): StationLinkEvidence {
  const inlierRatio = input.matchedFeatures > 0 ? input.inliers / input.matchedFeatures : 0;
  const enoughFeatures = input.matchedFeatures >= 18 && input.inliers >= 12;
  const distributed = input.spatialCoverage >= 0.18;
  const reliableGeometry = input.meanAngularErrorDeg <= 2.6 && inlierRatio >= 0.38;
  const parallax = input.parallaxScore >= 0.12;
  let decision: StationLinkDecision = 'uncertain';
  let reason = 'هم‌پوشانی تصویری برای تأیید اتصال ایستگاه کافی نیست.';
  if (enoughFeatures && distributed && reliableGeometry && parallax) {
    decision = 'connected';
    reason = 'ویژگی‌های مشترکِ پخش‌شده و اختلاف منظر، اتصال فضایی را پشتیبانی می‌کنند.';
  } else if (input.matchedFeatures >= 18 && input.inliers < 6) {
    decision = 'disconnected';
    reason = 'تطبیق تصویری پایدار بین دو ایستگاه پیدا نشد.';
  }
  const confidence = Math.max(0, Math.min(1,
    inlierRatio * 0.35 +
    Math.min(1, input.inliers / 30) * 0.25 +
    Math.min(1, input.spatialCoverage / 0.5) * 0.2 +
    Math.min(1, input.parallaxScore / 0.35) * 0.2
  ));
  return { decision, matchedFeatures: input.matchedFeatures, inliers: input.inliers,
    inlierRatio, meanAngularErrorDeg: input.meanAngularErrorDeg,
    parallaxScore: input.parallaxScore, spatialCoverage: input.spatialCoverage,
    confidence, reason };
}

function spatialCoverage(features: FeatureSet, indices: number[]): number {
  const columns = 4, rows = 3, occupied = new Set<number>();
  for (const index of indices) {
    const point = features.keypoints[index];
    if (!point) continue;
    const x = Math.max(0, Math.min(columns - 1, Math.floor(point.x / features.width * columns)));
    const y = Math.max(0, Math.min(rows - 1, Math.floor(point.y / features.height * rows)));
    occupied.add(y * columns + x);
  }
  return occupied.size / (columns * rows);
}

/**
 * Compares two views at a station boundary. IMU orientation is compensated,
 * then residual feature displacement estimates parallax. It deliberately
 * returns qualitative evidence: monocular phone footage cannot provide
 * trustworthy metric distance without additional scale information.
 */
export function evaluateStationLink(input: StationLinkInput): StationLinkEvidence {
  const matches = matchFeatureSets(input.previous, input.next, 62, 0.82);
  if (matches.length < 5) return classifyStationLinkEvidence({
    matchedFeatures: matches.length, inliers: 0, meanAngularErrorDeg: 999,
    parallaxScore: 0, spatialCoverage: 0,
  });
  const expectedRotation = multiplyMat3(transposeMat3(input.nextRotation), input.previousRotation);
  const geometry = estimateRotationRansac(
    input.previous, input.next, matches, input.previousHfovDeg, input.nextHfovDeg,
    -0.06, 0.015, 180, 2.6, expectedRotation, 45
  );
  if (geometry.inliers.length < 5) return classifyStationLinkEvidence({
    matchedFeatures: matches.length, inliers: geometry.inliers.length,
    meanAngularErrorDeg: 999, parallaxScore: 0, spatialCoverage: 0,
  });
  const errors: number[] = [];
  for (const match of geometry.inliers) {
    const a = input.previous.keypoints[match.idxA], b = input.next.keypoints[match.idxB];
    const rayA = projectPixelToRay(a.x, a.y, input.previous.width, input.previous.height, input.previousHfovDeg);
    const rayB = projectPixelToRay(b.x, b.y, input.next.width, input.next.height, input.nextHfovDeg);
    const predicted = rotateVec3(geometry.rotAtoB, rayA);
    const dot = Math.max(-1, Math.min(1, predicted[0] * rayB[0] + predicted[1] * rayB[1] + predicted[2] * rayB[2]));
    errors.push(radToDeg(Math.acos(dot)));
  }
  errors.sort((a, b) => a - b);
  const medianError = errors[Math.floor(errors.length / 2)] ?? 999;
  const coverage = spatialCoverage(input.previous, geometry.inliers.map(match => match.idxA));
  return classifyStationLinkEvidence({
    matchedFeatures: matches.length, inliers: geometry.inliers.length,
    meanAngularErrorDeg: geometry.meanErrorDeg,
    parallaxScore: Math.max(0, Math.min(1, medianError / 2.6)),
    spatialCoverage: coverage,
  });
}
