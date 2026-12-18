import type { VisionFrameMetrics } from '../types';
import {
  type Mat3,
  type Vec3,
  clamp,
  kabschRotation3D,
  projectPixelToRay,
  radToDeg,
  rotateVec3,
  rotationGeodesicAngleDeg,
} from './captureMath';

export interface Keypoint {
  x: number;
  y: number;
  score: number;
  angle: number;
}

export interface FeatureSet {
  width: number;
  height: number;
  keypoints: Keypoint[];
  /** 8 uint32 words (256 bits) per keypoint */
  descriptors: Uint32Array;
}

export interface FeatureMatch {
  idxA: number;
  idxB: number;
  distance: number;
}

export interface RansacRotationResult {
  rotAtoB: Mat3;
  inliers: FeatureMatch[];
  totalMatches: number;
  inlierCount: number;
  meanErrorDeg: number;
  confidence: number;
}

// 16-pixel Bresenham circle offsets (radius 3)
const FAST_DX = [0, 1, 2, 3, 3, 3, 2, 1, 0, -1, -2, -3, -3, -3, -2, -1];
const FAST_DY = [-3, -3, -2, -1, 0, 1, 2, 3, 3, 3, 2, 1, 0, -1, -2, -3];

// Deterministic seeded 256-bit BRIEF offset pairs within [-12..12]
const BRIEF_PAIRS: Int8Array = (() => {
  const arr = new Int8Array(256 * 4);
  let seed = 0x5f3759df;
  const nextRand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 256; i++) {
    // Gaussian-like central bias inside patch radius 11
    const ax = Math.round(((nextRand() + nextRand() - 1) * 11));
    const ay = Math.round(((nextRand() + nextRand() - 1) * 11));
    const bx = Math.round(((nextRand() + nextRand() - 1) * 11));
    const by = Math.round(((nextRand() + nextRand() - 1) * 11));
    arr[i * 4] = clamp(ax, -11, 11);
    arr[i * 4 + 1] = clamp(ay, -11, 11);
    arr[i * 4 + 2] = clamp(bx, -11, 11);
    arr[i * 4 + 3] = clamp(by, -11, 11);
  }
  return arr;
})();

const POPCOUNT_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let c = 0;
  let v = i;
  while (v) {
    c += v & 1;
    v >>>= 1;
  }
  POPCOUNT_TABLE[i] = c;
}

export function hammingDistance256(
  descA: Uint32Array,
  idxA: number,
  descB: Uint32Array,
  idxB: number
): number {
  const offA = idxA * 8;
  const offB = idxB * 8;
  let dist = 0;
  for (let w = 0; w < 8; w++) {
    const x = (descA[offA + w] ^ descB[offB + w]) >>> 0;
    dist +=
      POPCOUNT_TABLE[x & 0xff] +
      POPCOUNT_TABLE[(x >>> 8) & 0xff] +
      POPCOUNT_TABLE[(x >>> 16) & 0xff] +
      POPCOUNT_TABLE[(x >>> 24) & 0xff];
  }
  return dist;
}

export function rgbaToGrayscaleDownsampled(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  targetMaxDim = 320
): { gray: Uint8Array; width: number; height: number; scale: number } {
  const scale = Math.min(1, targetMaxDim / Math.max(srcW, srcH));
  const width = Math.max(16, Math.round(srcW * scale));
  const height = Math.max(16, Math.round(srcH * scale));
  const gray = new Uint8Array(width * height);

  const stepX = srcW / width;
  const stepY = srcH / height;

  for (let y = 0; y < height; y++) {
    const sy0 = Math.floor(y * stepY);
    const sy1 = Math.min(srcH, Math.max(sy0 + 1, Math.floor((y + 1) * stepY)));
    for (let x = 0; x < width; x++) {
      const sx0 = Math.floor(x * stepX);
      const sx1 = Math.min(srcW, Math.max(sx0 + 1, Math.floor((x + 1) * stepX)));
      let sum = 0;
      let cnt = 0;
      const yStride = Math.max(1, Math.floor((sy1 - sy0) / 2));
      const xStride = Math.max(1, Math.floor((sx1 - sx0) / 2));
      for (let sy = sy0; sy < sy1; sy += yStride) {
        const rowOff = sy * srcW;
        for (let sx = sx0; sx < sx1; sx += xStride) {
          const idx = (rowOff + sx) * 4;
          sum += (77 * rgba[idx] + 150 * rgba[idx + 1] + 29 * rgba[idx + 2]) >> 8;
          cnt++;
        }
      }
      gray[y * width + x] = cnt > 0 ? Math.round(sum / cnt) : 0;
    }
  }

  return { gray, width, height, scale };
}

function applySpatialGridBucketing(
  points: Keypoint[],
  width: number,
  height: number,
  maxPoints: number,
  gridCols = 4,
  gridRows = 4
): Keypoint[] {
  if (points.length <= maxPoints) return points;
  const buckets: Keypoint[][] = Array.from({ length: gridCols * gridRows }, () => []);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const gx = Math.min(gridCols - 1, Math.floor((p.x / Math.max(1, width)) * gridCols));
    const gy = Math.min(gridRows - 1, Math.floor((p.y / Math.max(1, height)) * gridRows));
    buckets[gy * gridCols + gx].push(p);
  }
  const perCellBase = Math.max(2, Math.floor(maxPoints / buckets.length));
  const selected: Keypoint[] = [];
  const leftovers: Keypoint[] = [];
  for (const cell of buckets) {
    cell.sort((a, b) => b.score - a.score);
    for (let i = 0; i < cell.length; i++) {
      if (i < perCellBase) selected.push(cell[i]);
      else leftovers.push(cell[i]);
    }
  }
  if (selected.length < maxPoints && leftovers.length > 0) {
    leftovers.sort((a, b) => b.score - a.score);
    const need = maxPoints - selected.length;
    for (let i = 0; i < Math.min(need, leftovers.length); i++) {
      selected.push(leftovers[i]);
    }
  }
  selected.sort((a, b) => b.score - a.score);
  return selected.slice(0, maxPoints);
}

/**
 * FAST-9 corner detector with mathematically valid 2-of-4 cardinal rejector,
 * 9-contiguous arc test, 3x3 NMS, and 4x4 spatial grid bucketing.
 */
export function detectFast9Keypoints(
  gray: Uint8Array,
  width: number,
  height: number,
  threshold = 18,
  maxPoints = 320
): Keypoint[] {
  const margin = 13; // leave room for Oriented BRIEF patch radius 12
  if (width <= margin * 2 + 2 || height <= margin * 2 + 2) return [];

  const scoreMap = new Float32Array(width * height);
  const candidates: Array<{ x: number; y: number; score: number }> = [];

  for (let y = margin; y < height - margin; y++) {
    const row = y * width;
    for (let x = margin; x < width - margin; x++) {
      const c = gray[row + x];
      const hi = c + threshold;
      const lo = c - threshold;

      // Mathematically valid FAST-9 pre-check: 9 contiguous bits out of 16 MUST hit >= 2 of 4 cardinals
      const p0 = gray[(y - 3) * width + x];
      const p8 = gray[(y + 3) * width + x];
      const p4 = gray[row + x + 3];
      const p12 = gray[row + x - 3];

      let brightCount4 = 0;
      let darkCount4 = 0;
      if (p0 > hi) brightCount4++; else if (p0 < lo) darkCount4++;
      if (p4 > hi) brightCount4++; else if (p4 < lo) darkCount4++;
      if (p8 > hi) brightCount4++; else if (p8 < lo) darkCount4++;
      if (p12 > hi) brightCount4++; else if (p12 < lo) darkCount4++;

      if (brightCount4 < 2 && darkCount4 < 2) continue;

      let runBright = 0;
      let maxBright = 0;
      let runDark = 0;
      let maxDark = 0;
      let sadSum = 0;

      for (let k = 0; k < 25; k++) {
        const idx16 = k & 15;
        const val = gray[(y + FAST_DY[idx16]) * width + (x + FAST_DX[idx16])];
        if (k < 16) sadSum += Math.abs(val - c);
        if (val > hi) {
          runBright++;
          if (runBright > maxBright) maxBright = runBright;
          runDark = 0;
        } else if (val < lo) {
          runDark++;
          if (runDark > maxDark) maxDark = runDark;
          runBright = 0;
        } else {
          runBright = 0;
          runDark = 0;
        }
      }

      if (maxBright >= 9 || maxDark >= 9) {
        scoreMap[row + x] = sadSum;
        candidates.push({ x, y, score: sadSum });
      }
    }
  }

  // 3x3 Non-Maximum Suppression
  const suppressed: Keypoint[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const pt = candidates[i];
    const s = pt.score;
    const idx = pt.y * width + pt.x;
    if (
      s >= scoreMap[idx - width - 1] &&
      s >= scoreMap[idx - width] &&
      s >= scoreMap[idx - width + 1] &&
      s >= scoreMap[idx - 1] &&
      s > scoreMap[idx + 1] &&
      s >= scoreMap[idx + width - 1] &&
      s >= scoreMap[idx + width] &&
      s >= scoreMap[idx + width + 1]
    ) {
      suppressed.push({
        x: pt.x,
        y: pt.y,
        score: s,
        angle: computePatchOrientation(gray, width, pt.x, pt.y),
      });
    }
  }

  return applySpatialGridBucketing(suppressed, width, height, maxPoints);
}

/**
 * Shi-Tomasi (min-eigenvalue of 3x3 structure tensor) architectural corner detector.
 * Captures subtle indoor junctions (paintings, wainscoting, window mullions, tile crossings)
 * even when FAST-9 misses low-contrast or slightly smoothed corners.
 */
export function detectShiTomasiCorners(
  gray: Uint8Array,
  width: number,
  height: number,
  maxPoints = 220,
  minEigenThreshold = 260
): Keypoint[] {
  const margin = 13;
  if (width <= margin * 2 + 4 || height <= margin * 2 + 4) return [];

  const ix = new Float32Array(width * height);
  const iy = new Float32Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    for (let x = 1; x < width - 1; x++) {
      ix[r1 + x] =
        (gray[r0 + x + 1] + 2 * gray[r1 + x + 1] + gray[r2 + x + 1]) -
        (gray[r0 + x - 1] + 2 * gray[r1 + x - 1] + gray[r2 + x - 1]);
      iy[r1 + x] =
        (gray[r2 + x - 1] + 2 * gray[r2 + x] + gray[r2 + x + 1]) -
        (gray[r0 + x - 1] + 2 * gray[r0 + x] + gray[r0 + x + 1]);
    }
  }

  const scoreMap = new Float32Array(width * height);
  const candidates: Array<{ x: number; y: number; score: number }> = [];

  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) {
      let sxx = 0, syy = 0, sxy = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const gx = ix[row + x + dx] * 0.25;
          const gy = iy[row + x + dx] * 0.25;
          sxx += gx * gx;
          syy += gy * gy;
          sxy += gx * gy;
        }
      }
      const trace = sxx + syy;
      const disc = Math.sqrt(Math.max(0, (sxx - syy) * (sxx - syy) + 4 * sxy * sxy));
      const lambdaMin = 0.5 * (trace - disc);
      if (lambdaMin >= minEigenThreshold) {
        scoreMap[y * width + x] = lambdaMin;
        candidates.push({ x, y, score: lambdaMin });
      }
    }
  }

  const suppressed: Keypoint[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const pt = candidates[i];
    const s = pt.score;
    const idx = pt.y * width + pt.x;
    if (
      s >= scoreMap[idx - width - 1] &&
      s >= scoreMap[idx - width] &&
      s >= scoreMap[idx - width + 1] &&
      s >= scoreMap[idx - 1] &&
      s > scoreMap[idx + 1] &&
      s >= scoreMap[idx + width - 1] &&
      s >= scoreMap[idx + width] &&
      s >= scoreMap[idx + width + 1]
    ) {
      suppressed.push({
        x: pt.x,
        y: pt.y,
        score: s,
        angle: computePatchOrientation(gray, width, pt.x, pt.y),
      });
    }
  }

  return applySpatialGridBucketing(suppressed, width, height, maxPoints);
}

/**
 * Intensity centroid orientation (ORB style) within radius 7.
 */
function computePatchOrientation(
  gray: Uint8Array,
  width: number,
  cx: number,
  cy: number
): number {
  let m10 = 0;
  let m01 = 0;
  for (let dy = -6; dy <= 6; dy++) {
    const row = (cy + dy) * width;
    for (let dx = -6; dx <= 6; dx++) {
      if (dx * dx + dy * dy <= 40) {
        const val = gray[row + cx + dx];
        m10 += dx * val;
        m01 += dy * val;
      }
    }
  }
  return Math.atan2(m01, m10);
}

/**
 * Oriented BRIEF (256-bit) descriptor extraction with light 3x3 smoothing
 * around each sampled offset for rotation & noise robustness.
 */
export function extractOrientedBriefDescriptors(
  gray: Uint8Array,
  width: number,
  height: number,
  keypoints: Keypoint[]
): FeatureSet {
  const descriptors = new Uint32Array(keypoints.length * 8);

  const smoothAt = (px: number, py: number): number => {
    const ix = clamp(Math.round(px), 1, width - 2);
    const iy = clamp(Math.round(py), 1, height - 2);
    const r0 = (iy - 1) * width;
    const r1 = iy * width;
    const r2 = (iy + 1) * width;
    return (
      gray[r0 + ix - 1] + gray[r0 + ix] + gray[r0 + ix + 1] +
      gray[r1 + ix - 1] + gray[r1 + ix] * 2 + gray[r1 + ix + 1] +
      gray[r2 + ix - 1] + gray[r2 + ix] + gray[r2 + ix + 1]
    );
  };

  for (let k = 0; k < keypoints.length; k++) {
    const kp = keypoints[k];
    const cosA = Math.cos(kp.angle);
    const sinA = Math.sin(kp.angle);
    const baseWord = k * 8;

    for (let bit = 0; bit < 256; bit++) {
      const pIdx = bit * 4;
      const ax = BRIEF_PAIRS[pIdx];
      const ay = BRIEF_PAIRS[pIdx + 1];
      const bx = BRIEF_PAIRS[pIdx + 2];
      const by = BRIEF_PAIRS[pIdx + 3];

      const rax = ax * cosA - ay * sinA;
      const ray = ax * sinA + ay * cosA;
      const rbx = bx * cosA - by * sinA;
      const rby = bx * sinA + by * cosA;

      const va = smoothAt(kp.x + rax, kp.y + ray);
      const vb = smoothAt(kp.x + rbx, kp.y + rby);
      if (va < vb) {
        descriptors[baseWord + (bit >>> 5)] |= 1 << (bit & 31);
      }
    }
  }

  return { width, height, keypoints, descriptors };
}

export function extractFeaturesFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  targetMaxDim = 420,
  maxPoints = 300
): FeatureSet {
  const { gray, width: gw, height: gh, scale } = rgbaToGrayscaleDownsampled(
    rgba,
    width,
    height,
    targetMaxDim
  );
  let keypoints = detectFast9Keypoints(gray, gw, gh, 11, maxPoints);
  if (keypoints.length < Math.round(maxPoints * 0.45)) {
    keypoints = detectFast9Keypoints(gray, gw, gh, 5, maxPoints);
  }
  if (keypoints.length < Math.round(maxPoints * 0.75)) {
    const stCorners = detectShiTomasiCorners(gray, gw, gh, maxPoints, 85);
    const merged = [...keypoints];
    for (const c of stCorners) {
      const tooClose = merged.some((k) => Math.abs(k.x - c.x) <= 4 && Math.abs(k.y - c.y) <= 4);
      if (!tooClose) {
        merged.push(c);
        if (merged.length >= maxPoints) break;
      }
    }
    keypoints = merged;
  }
  const set = extractOrientedBriefDescriptors(gray, gw, gh, keypoints);
  // Rescale keypoints back to original frame pixel coordinates
  const invScale = 1 / scale;
  return {
    width,
    height,
    keypoints: set.keypoints.map((kp) => ({
      ...kp,
      x: kp.x * invScale,
      y: kp.y * invScale,
    })),
    descriptors: set.descriptors,
  };
}

/**
 * Matches descriptors using Hamming distance + Lowe ratio test + mutual cross-check.
 */
export function matchFeatureSets(
  a: FeatureSet,
  b: FeatureSet,
  maxHammingDist = 66,
  ratioThreshold = 0.84
): FeatureMatch[] {
  const na = a.keypoints.length;
  const nb = b.keypoints.length;
  if (na < 4 || nb < 4) return [];

  const forwardBest = new Int32Array(na).fill(-1);
  const forwardDist = new Int32Array(na);

  for (let i = 0; i < na; i++) {
    let bestJ = -1;
    let bestD = 257;
    let secondD = 257;
    for (let j = 0; j < nb; j++) {
      const d = hammingDistance256(a.descriptors, i, b.descriptors, j);
      if (d < bestD) {
        secondD = bestD;
        bestD = d;
        bestJ = j;
      } else if (d < secondD) {
        secondD = d;
      }
    }
    if (bestJ >= 0 && bestD <= maxHammingDist && bestD <= secondD * ratioThreshold) {
      forwardBest[i] = bestJ;
      forwardDist[i] = bestD;
    }
  }

  // Mutual cross-check from B -> A
  const matches: FeatureMatch[] = [];
  for (let i = 0; i < na; i++) {
    const j = forwardBest[i];
    if (j < 0) continue;
    let revBestI = -1;
    let revBestD = 257;
    for (let ii = 0; ii < na; ii++) {
      const d = hammingDistance256(a.descriptors, ii, b.descriptors, j);
      if (d < revBestD) {
        revBestD = d;
        revBestI = ii;
      }
    }
    if (revBestI === i) {
      matches.push({ idxA: i, idxB: j, distance: forwardDist[i] });
    }
  }

  matches.sort((x, y) => x.distance - y.distance);
  return matches;
}

/**
 * RANSAC 3D rotation estimator on SO(3):
 * Given matched keypoints in two overlapping camera frames, projects them to unit 3D rays,
 * samples 2 non-collinear pairs per iteration, computes exact 3D rotation via Horn/Kabsch,
 * evaluates angular reprojection error across all matches, and refines R over all inliers.
 */
export function estimateRotationRansac(
  featA: FeatureSet,
  featB: FeatureSet,
  matches: FeatureMatch[],
  hfovA = 64,
  hfovB = 64,
  k1 = -0.06,
  k2 = 0.015,
  iterations = 180,
  inlierThresholdDeg = 2.6,
  expectedRotAtoB?: Mat3,
  maxSensorDeviationDeg = 60
): RansacRotationResult {
  const identity: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  if (matches.length < 5) {
    return {
      rotAtoB: identity,
      inliers: [],
      totalMatches: matches.length,
      inlierCount: 0,
      meanErrorDeg: 999,
      confidence: 0,
    };
  }

  const raysA: Vec3[] = matches.map((m) => {
    const kp = featA.keypoints[m.idxA];
    return projectPixelToRay(kp.x, kp.y, featA.width, featA.height, hfovA, k1, k2);
  });
  const raysB: Vec3[] = matches.map((m) => {
    const kp = featB.keypoints[m.idxB];
    return projectPixelToRay(kp.x, kp.y, featB.width, featB.height, hfovB, k1, k2);
  });

  const cosThresh = Math.cos((inlierThresholdDeg * Math.PI) / 180);
  let bestInliersIdx: number[] = [];
  let bestRot = identity;

  // Deterministic PRNG for repeatable RANSAC
  let rng = 0x13579bdf ^ matches.length;
  const nextInt = (limit: number) => {
    rng = (Math.imul(1664525, rng) + 1013904223) >>> 0;
    return rng % limit;
  };

  for (let it = 0; it < iterations; it++) {
    const i1 = nextInt(matches.length);
    let i2 = nextInt(matches.length);
    if (i2 === i1) i2 = (i1 + 1) % matches.length;

    const a1 = raysA[i1];
    const a2 = raysA[i2];
    // Require >= 11.5 deg angular baseline between sampled rays to avoid roll instability
    const dotA = a1[0] * a2[0] + a1[1] * a2[1] + a1[2] * a2[2];
    if (Math.abs(dotA) > 0.98) continue;

    const candidateR = kabschRotation3D([a1, a2], [raysB[i1], raysB[i2]]);
    if (
      expectedRotAtoB &&
      rotationGeodesicAngleDeg(candidateR, expectedRotAtoB) > maxSensorDeviationDeg
    ) {
      continue;
    }

    const inliersIdx: number[] = [];
    for (let m = 0; m < matches.length; m++) {
      const pred = rotateVec3(candidateR, raysA[m]);
      const target = raysB[m];
      const dot = pred[0] * target[0] + pred[1] * target[1] + pred[2] * target[2];
      if (dot >= cosThresh) {
        inliersIdx.push(m);
      }
    }

    if (inliersIdx.length > bestInliersIdx.length) {
      bestInliersIdx = inliersIdx;
      bestRot = candidateR;
      if (bestInliersIdx.length > matches.length * 0.88 && bestInliersIdx.length >= 18) {
        break;
      }
    }
  }

  if (bestInliersIdx.length >= 5) {
    const inlierSrc = bestInliersIdx.map((idx) => raysA[idx]);
    const inlierDst = bestInliersIdx.map((idx) => raysB[idx]);
    bestRot = kabschRotation3D(inlierSrc, inlierDst);

    // Second pass tighten with refined rotation
    const refinedIdx: number[] = [];
    let errSum = 0;
    for (let m = 0; m < matches.length; m++) {
      const pred = rotateVec3(bestRot, raysA[m]);
      const target = raysB[m];
      const dot = clamp(pred[0] * target[0] + pred[1] * target[1] + pred[2] * target[2], -1, 1);
      if (dot >= cosThresh) {
        refinedIdx.push(m);
        errSum += radToDeg(Math.acos(dot));
      }
    }
    if (refinedIdx.length >= 5) {
      // Check angular spread of inliers so small repetitive texture clusters cannot forge wild rotations
      let minDotSpread = 1;
      const sampleCount = Math.min(refinedIdx.length, 16);
      for (let s1 = 0; s1 < sampleCount; s1++) {
        const r1 = raysA[refinedIdx[s1]];
        for (let s2 = s1 + 1; s2 < sampleCount; s2++) {
          const r2 = raysA[refinedIdx[s2]];
          const d = r1[0] * r2[0] + r1[1] * r2[1] + r1[2] * r2[2];
          if (d < minDotSpread) minDotSpread = d;
        }
      }
      const spreadDeg = radToDeg(Math.acos(clamp(minDotSpread, -1, 1)));
      if (spreadDeg < 7.5 && refinedIdx.length < 10) {
        return {
          rotAtoB: identity,
          inliers: [],
          totalMatches: matches.length,
          inlierCount: 0,
          meanErrorDeg: 999,
          confidence: 0,
        };
      }

      bestRot = kabschRotation3D(
        refinedIdx.map((i) => raysA[i]),
        refinedIdx.map((i) => raysB[i])
      );
      if (
        expectedRotAtoB &&
        rotationGeodesicAngleDeg(bestRot, expectedRotAtoB) > maxSensorDeviationDeg
      ) {
        return {
          rotAtoB: identity,
          inliers: [],
          totalMatches: matches.length,
          inlierCount: 0,
          meanErrorDeg: 999,
          confidence: 0,
        };
      }

      const inliers = refinedIdx.map((i) => matches[i]);
      const meanErrorDeg = errSum / refinedIdx.length;
      const confidence = clamp(
        (inliers.length / Math.max(10, matches.length * 0.55)) *
          clamp(1 - meanErrorDeg / (inlierThresholdDeg * 1.4), 0.15, 1),
        0,
        1
      );
      return {
        rotAtoB: bestRot,
        inliers,
        totalMatches: matches.length,
        inlierCount: inliers.length,
        meanErrorDeg,
        confidence,
      };
    }
  }

  return {
    rotAtoB: identity,
    inliers: [],
    totalMatches: matches.length,
    inlierCount: 0,
    meanErrorDeg: 999,
    confidence: 0,
  };
}

export function computePerceptualDHash(
  gray: Uint8Array,
  width: number,
  height: number
): string {
  const cols = 9;
  const rows = 8;
  const sampled = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    const sy = Math.min(height - 1, Math.floor(((r + 0.5) / rows) * height));
    for (let c = 0; c < cols; c++) {
      const sx = Math.min(width - 1, Math.floor(((c + 0.5) / cols) * width));
      sampled[r * cols + c] = gray[sy * width + sx];
    }
  }

  let hex = '';
  let nibble = 0;
  let bitInNibble = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < rows; c++) {
      const bit = sampled[r * cols + c] < sampled[r * cols + c + 1] ? 1 : 0;
      nibble = (nibble << 1) | bit;
      bitInNibble++;
      if (bitInNibble === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bitInNibble = 0;
      }
    }
  }
  return hex;
}

export function dHashHammingDistance(hashA: string, hashB: string): number {
  if (!hashA || !hashB || hashA.length !== hashB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hashA.length; i++) {
    const x = parseInt(hashA[i], 16) ^ parseInt(hashB[i], 16);
    dist += POPCOUNT_TABLE[x & 0xf];
  }
  return dist;
}

/**
 * Live frame quality & overlap analyzer for the camera studio:
 * - Laplacian variance sharpness
 * - Luminance & clipping exposure metrics
 * - FAST-9 feature richness & low-texture blank wall guard
 * - 64-bit dHash duplicate frame guard
 * - True visual overlap estimate vs previous captured FeatureSet
 */
export function analyzeFrameQuality(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  angularVelocityDegPerSec = 0,
  prevFeatures?: FeatureSet | null,
  existingHashes: string[] = []
): { metrics: VisionFrameMetrics; features: FeatureSet } {
  const { gray, width: gw, height: gh } = rgbaToGrayscaleDownsampled(rgba, width, height, 240);

  let lumaSum = 0;
  let overexposed = 0;
  let underexposed = 0;
  const totalPixels = gw * gh;

  for (let i = 0; i < totalPixels; i++) {
    const v = gray[i];
    lumaSum += v;
    if (v >= 246) overexposed++;
    else if (v <= 14) underexposed++;
  }

  const lumaMean = lumaSum / totalPixels;
  const overexposedRatio = overexposed / totalPixels;
  const underexposedRatio = underexposed / totalPixels;

  // Laplacian variance (blur metric)
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < gh - 1; y++) {
    const r = y * gw;
    for (let x = 1; x < gw - 1; x++) {
      const lap =
        gray[r - gw + x] +
        gray[r + gw + x] +
        gray[r + x - 1] +
        gray[r + x + 1] -
        4 * gray[r + x];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount++;
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const lapVariance = lapCount > 0 ? lapSqSum / lapCount - lapMean * lapMean : 0;
  const sharpnessScore = Math.round(clamp((lapVariance / 420) * 100, 0, 100));

  const features = extractFeaturesFromRgba(rgba, width, height, 240, 160);
  const dHash = computePerceptualDHash(gray, gw, gh);
  const isDuplicate =
    existingHashes.length > 0 &&
    existingHashes.some((h) => dHashHammingDistance(dHash, h) <= 4);

  const blankWallRisk = features.keypoints.length < 12 && sharpnessScore < 28;
  const glareRisk = overexposedRatio > 0.36 || lumaMean > 224;

  let overlapEstimatePct = 0;
  if (prevFeatures && prevFeatures.keypoints.length >= 6 && features.keypoints.length >= 6) {
    const matches = matchFeatureSets(prevFeatures, features, 68, 0.85);
    if (matches.length >= 4) {
      let dxSum = 0;
      for (const m of matches) {
        const ka = prevFeatures.keypoints[m.idxA];
        const kb = features.keypoints[m.idxB];
        dxSum += Math.abs(ka.x / prevFeatures.width - kb.x / features.width);
      }
      const meanShift = dxSum / matches.length;
      const rawOverlap = clamp((1 - meanShift * 1.15) * 100, 0, 100);
      const matchConfidence = clamp(matches.length / 18, 0.25, 1);
      overlapEstimatePct = Math.round(rawOverlap * matchConfidence);
    }
  }

  const stabilityScore = Math.round(clamp(100 - angularVelocityDegPerSec * 1.4, 0, 100));
  const warnings: string[] = [];

  if (isDuplicate) {
    warnings.push('این زاویه تکراری است؛ دوربین را به سمت بخش بعدی بچرخانید.');
  }
  if (sharpnessScore < 18) {
    warnings.push('تصویر تار است؛ گوشی را لحظه‌ای ثابت نگه دارید.');
  }
  if (lumaMean < 42 || underexposedRatio > 0.45) {
    warnings.push('نور محیط بسیار کم است؛ روشنایی فضا را افزایش دهید.');
  }
  if (glareRisk) {
    warnings.push('بخش‌هایی از تصویر بیش‌ازحد روشن است؛ مستقیم رو به پنجره نگیرید.');
  }
  if (blankWallRisk) {
    warnings.push('جزئیات تصویر کم است (دیوار صاف)؛ گوشه‌ها یا چارچوب را هم در کادر بگیرید.');
  }
  if (angularVelocityDegPerSec > 48) {
    warnings.push('سرعت چرخش زیاد است؛ گوشی را آرام‌تر بچرخانید.');
  }

  const passed =
    !isDuplicate &&
    sharpnessScore >= 18 &&
    angularVelocityDegPerSec <= 52 &&
    lumaMean >= 32 &&
    lumaMean <= 232;

  return {
    metrics: {
      sharpnessScore,
      lumaMean: Math.round(lumaMean),
      overexposedRatio: Number(overexposedRatio.toFixed(3)),
      underexposedRatio: Number(underexposedRatio.toFixed(3)),
      stabilityScore,
      angularVelocityDegPerSec: Math.round(angularVelocityDegPerSec),
      keypointCount: features.keypoints.length,
      overlapEstimatePct,
      dHash,
      isDuplicate,
      blankWallRisk,
      glareRisk,
      passed,
      warnings,
    },
    features,
  };
}

/**
 * Analyzes an equirectangular panorama RGBA buffer for vertical architectural jambs
 * and open lower corridor clearance to propose candidate doorway yaw angles.
 */
export function detectDoorwayCandidates(
  equiRgba: Uint8ClampedArray,
  width: number,
  height: number
): number[] {
  const bins = 36; // 10-deg horizontal bins
  const scores = new Float32Array(bins);
  const yStart = Math.floor(height * 0.28);
  const yEnd = Math.floor(height * 0.72);
  const yFloorStart = Math.floor(height * 0.58);

  for (let b = 0; b < bins; b++) {
    const xCenter = Math.floor(((b + 0.5) / bins) * width);
    let verticalEdgeEnergy = 0;
    let floorOpenness = 0;

    for (let dx = -3; dx <= 3; dx++) {
      const x = (xCenter + dx + width) % width;
      const xPrev = (x - 2 + width) % width;
      const xNext = (x + 2) % width;
      for (let y = yStart; y < yEnd; y += 2) {
        const i1 = (y * width + xPrev) * 4;
        const i2 = (y * width + xNext) * 4;
        const l1 = 0.299 * equiRgba[i1] + 0.587 * equiRgba[i1 + 1] + 0.114 * equiRgba[i1 + 2];
        const l2 = 0.299 * equiRgba[i2] + 0.587 * equiRgba[i2 + 1] + 0.114 * equiRgba[i2 + 2];
        verticalEdgeEnergy += Math.abs(l2 - l1);
        if (y >= yFloorStart) {
          floorOpenness += 255 - Math.abs(l2 - l1);
        }
      }
    }
    scores[b] = verticalEdgeEnergy * 0.7 + floorOpenness * 0.3;
  }

  // Pick up to 3 well-separated peaks (>= 45 deg apart)
  const indexed = Array.from({ length: bins }, (_, b) => ({
    bin: b,
    yawDeg: ((b + 0.5) / bins) * 360 - 180,
    score: scores[b],
  })).sort((a, b) => b.score - a.score);

  const picked: number[] = [];
  for (const item of indexed) {
    if (item.score <= 0) continue;
    const tooClose = picked.some((y) => {
      const diff = Math.abs((((item.yawDeg - y) % 360) + 540) % 360 - 180);
      return diff < 48;
    });
    if (!tooClose) {
      picked.push(Math.round(item.yawDeg));
      if (picked.length >= 3) break;
    }
  }
  return picked;
}
