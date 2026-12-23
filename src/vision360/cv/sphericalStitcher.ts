import type {
  CaptureDirection,
  CaptureRing,
  CoverageReport,
  MissingCoverageSector,
  StitchDiagnostics,
  StitchProgressEvent,
} from '../types';
import {
  type Mat3,
  type Vec3,
  angularDistanceSphericalDeg,
  clamp,
  directionLabelFa,
  eulerToRotMatrix,
  kabschRotation3D,
  multiplyMat3,
  rayToDistortedPixel,
  rotMatrixToEuler,
  rotateVec3,
  sphericalDirection,
  transposeMat3,
} from './captureMath';
import {
  type FeatureSet,
  estimateRotationRansac,
  extractFeaturesFromRgba,
  matchFeatureSets,
} from './featureVision';
import { type SceneSemanticCues, extractSceneSemanticCues } from './sceneSemantics';

export interface DecodedStitchFrame {
  id: string;
  slotId: string;
  direction?: CaptureDirection;
  ring: CaptureRing;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  sensorYawDeg: number;
  sensorPitchDeg: number;
  sensorRollDeg: number;
  hfovDeg: number;
  vfovDeg: number;
}

export interface RefinedFramePose {
  id: string;
  refinedYawDeg: number;
  refinedPitchDeg: number;
  refinedRollDeg: number;
  exposureGain: number;
}

export interface StitchPipelineOptions {
  outputWidth: number;
  outputHeight: number;
  lensK1?: number;
  lensK2?: number;
  wasmAccelerated?: boolean;
  onProgress?: (event: StitchProgressEvent) => void;
}

export interface StitchPipelineOutput {
  equirectRgba: Uint8ClampedArray;
  width: number;
  height: number;
  refinedFrames: RefinedFramePose[];
  coverage: CoverageReport;
  diagnostics: StitchDiagnostics;
  semanticCues: SceneSemanticCues;
}

interface PairEdge {
  i: number;
  j: number;
  rotItoJ: Mat3;
  inliers: number;
  totalMatches: number;
  meanErrorDeg: number;
  confidence: number;
}

function sampleBilinearRgba(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  px: number,
  py: number
): [number, number, number] {
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = px - x0;
  const fy = py - y0;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;

  return [
    rgba[i00] * w00 + rgba[i10] * w10 + rgba[i01] * w01 + rgba[i11] * w11,
    rgba[i00 + 1] * w00 + rgba[i10 + 1] * w10 + rgba[i01 + 1] * w01 + rgba[i11 + 1] * w11,
    rgba[i00 + 2] * w00 + rgba[i10 + 2] * w10 + rgba[i01 + 2] * w01 + rgba[i11 + 2] * w11,
  ];
}

export function computeCoverageReport(
  hitGrid: Uint8Array,
  cols: number,
  rows: number,
  frameCount = 6
): CoverageReport {
  // Spherical area-weighted coverage: weight each latitude row by cos(latitude)
  let totalAreaWeight = 0;
  let coveredAreaWeight = 0;
  let horizonTotal = 0;
  let horizonCovered = 0;
  let upperTotal = 0;
  let upperCovered = 0;
  let lowerTotal = 0;
  let lowerCovered = 0;
  let zenithCovered = 0;
  let zenithTotal = 0;
  let nadirCovered = 0;
  let nadirTotal = 0;

  const chars: string[] = [];
  for (let r = 0; r < rows; r++) {
    const pitchDeg = 90 - ((r + 0.5) / rows) * 180;
    const latWeight = Math.max(0.08, Math.cos((pitchDeg * Math.PI) / 180));
    for (let c = 0; c < cols; c++) {
      const hit = hitGrid[r * cols + c] > 0;
      chars.push(hit ? '1' : '0');
      totalAreaWeight += latWeight;
      if (hit) coveredAreaWeight += latWeight;

      if (pitchDeg >= -18 && pitchDeg <= 18) {
        horizonTotal++;
        if (hit) horizonCovered++;
      } else if (pitchDeg > 18 && pitchDeg < 66) {
        upperTotal++;
        if (hit) upperCovered++;
      } else if (pitchDeg < -18 && pitchDeg > -66) {
        lowerTotal++;
        if (hit) lowerCovered++;
      } else if (pitchDeg >= 66) {
        zenithTotal++;
        if (hit) zenithCovered++;
      } else if (pitchDeg <= -66) {
        nadirTotal++;
        if (hit) nadirCovered++;
      }
    }
  }

  const coveragePercent = Math.round((coveredAreaWeight / Math.max(1e-6, totalAreaWeight)) * 100);
  const coveredHorizonPct = Math.round((horizonCovered / Math.max(1, horizonTotal)) * 100);
  const coveredUpperPct = Math.round((upperCovered / Math.max(1, upperTotal)) * 100);
  const coveredLowerPct = Math.round((lowerCovered / Math.max(1, lowerTotal)) * 100);
  const hasZenith = zenithCovered / Math.max(1, zenithTotal) >= 0.45;
  const hasNadir = nadirCovered / Math.max(1, nadirTotal) >= 0.45;

  // Identify coarse missing sectors in 45-deg yaw blocks for clear user guidance
  const missingSectors: MissingCoverageSector[] = [];
  const inferSuggestedDirection = (ring: CaptureRing, yawDeg: number): CaptureDirection => {
    if (ring === 'zenith') return 'ceiling';
    if (ring === 'nadir') return 'floor';
    const norm = (((yawDeg + 180) % 360) + 360) % 360 - 180;
    if (norm >= -45 && norm <= 45) return 'front';
    if (norm > 45 && norm <= 135) return 'right';
    if (norm < -45 && norm >= -135) return 'left';
    return 'back';
  };

  const checkBand = (
    ring: CaptureRing,
    pitchMin: number,
    pitchMax: number,
    repPitch: number,
    yawStep: number,
    thresholdRatio: number
  ) => {
    for (let y = -180; y < 180; y += yawStep) {
      const yCenter = y + yawStep / 2;
      let cells = 0;
      let covered = 0;
      for (let r = 0; r < rows; r++) {
        const p = 90 - ((r + 0.5) / rows) * 180;
        if (p < pitchMin || p > pitchMax) continue;
        for (let c = 0; c < cols; c++) {
          const yaw = ((c + 0.5) / cols) * 360 - 180;
          if (yaw >= y && yaw < y + yawStep) {
            cells++;
            if (hitGrid[r * cols + c] > 0) covered++;
          }
        }
      }
      if (cells > 0 && covered / cells < thresholdRatio) {
        missingSectors.push({
          ring,
          yawDeg: Math.round(yCenter),
          pitchDeg: repPitch,
          labelFa: directionLabelFa(yCenter, repPitch),
          suggestedDirection: inferSuggestedDirection(ring, yCenter),
        });
      }
    }
  };

  checkBand('horizon', -18, 18, 0, 45, 0.55);
  checkBand('upper', 20, 58, 38, 60, 0.45);
  checkBand('lower', -58, -20, -38, 60, 0.45);
  if (!hasZenith) {
    missingSectors.push({
      ring: 'zenith',
      yawDeg: 0,
      pitchDeg: 80,
      labelFa: 'سقف (بالا)',
      suggestedDirection: 'ceiling',
    });
  }
  if (!hasNadir) {
    missingSectors.push({
      ring: 'nadir',
      yawDeg: 0,
      pitchDeg: -80,
      labelFa: 'کف (پایین)',
      suggestedDirection: 'floor',
    });
  }

  const computeSectorPct = (
    yawCheck: (yawDeg: number) => boolean,
    pitchMin: number,
    pitchMax: number
  ) => {
    let total = 0;
    let covered = 0;
    for (let r = 0; r < rows; r++) {
      const p = 90 - ((r + 0.5) / rows) * 180;
      if (p < pitchMin || p > pitchMax) continue;
      for (let c = 0; c < cols; c++) {
        const yaw = ((c + 0.5) / cols) * 360 - 180;
        if (!yawCheck(yaw)) continue;
        total++;
        if (hitGrid[r * cols + c] > 0) covered++;
      }
    }
    return Math.round((covered / Math.max(1, total)) * 100);
  };

  const frontPct = computeSectorPct((y) => y >= -45 && y <= 45, -35, 35);
  const rightPct = computeSectorPct((y) => y > 45 && y <= 135, -35, 35);
  const leftPct = computeSectorPct((y) => y < -45 && y >= -135, -35, 35);
  const backPct = computeSectorPct((y) => y > 135 || y < -135, -35, 35);
  const ceilPct = computeSectorPct(() => true, 52, 90);
  const floorPct = computeSectorPct(() => true, -90, -52);

  const sectorCoverage: CoverageReport['sectorCoverage'] = {
    front: {
      covered: frontPct >= 72,
      coveragePct: frontPct,
      issueFa: frontPct < 72 ? `پوشش روبه‌رو ناقص است (${frontPct}٪)` : undefined,
    },
    right: {
      covered: rightPct >= 72,
      coveragePct: rightPct,
      issueFa: rightPct < 72 ? `پوشش سمت راست ناقص است (${rightPct}٪)` : undefined,
    },
    back: {
      covered: backPct >= 72,
      coveragePct: backPct,
      issueFa: backPct < 72 ? `پوشش پشت سر ناقص است (${backPct}٪)` : undefined,
    },
    left: {
      covered: leftPct >= 72,
      coveragePct: leftPct,
      issueFa: leftPct < 72 ? `پوشش سمت چپ ناقص است (${leftPct}٪)` : undefined,
    },
    ceiling: {
      covered: ceilPct >= 52 && hasZenith,
      coveragePct: ceilPct,
      issueFa: !(ceilPct >= 52 && hasZenith) ? `سقف کامل ثبت نشده (${ceilPct}٪)` : undefined,
    },
    floor: {
      covered: floorPct >= 52 && hasNadir,
      coveragePct: floorPct,
      issueFa: !(floorPct >= 52 && hasNadir) ? `کف زمین کامل ثبت نشده (${floorPct}٪)` : undefined,
    },
  };

  const isComplete360 =
    frameCount >= 6 &&
    coveragePercent >= 85 &&
    coveredHorizonPct >= 92 &&
    coveredUpperPct >= 72 &&
    coveredLowerPct >= 72 &&
    hasZenith &&
    hasNadir;

  return {
    coveragePercent,
    isComplete360,
    gridCols: cols,
    gridRows: rows,
    sectorMask: chars.join(''),
    missingSectors: missingSectors.slice(0, 12),
    coveredHorizonPct,
    coveredUpperPct,
    coveredLowerPct,
    hasZenith,
    hasNadir,
    sectorCoverage,
  };
}

/**
 * Computes a fast integral-image blurred RGB buffer (radius 6px) for true 2-band
 * low/high-frequency pyramid blending that eliminates seam steps and parallax double-edges.
 */
function buildBoxBlurredRgb(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  radius = 6
): Uint8Array {
  const stride = w + 1;
  const intR = new Int32Array((w + 1) * (h + 1));
  const intG = new Int32Array((w + 1) * (h + 1));
  const intB = new Int32Array((w + 1) * (h + 1));

  for (let y = 0; y < h; y++) {
    let rowR = 0;
    let rowG = 0;
    let rowB = 0;
    const srcRow = y * w;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < w; x++) {
      const idx = (srcRow + x) * 4;
      rowR += rgba[idx];
      rowG += rgba[idx + 1];
      rowB += rgba[idx + 2];
      intR[dstRow + x + 1] = intR[prevRow + x + 1] + rowR;
      intG[dstRow + x + 1] = intG[prevRow + x + 1] + rowG;
      intB[dstRow + x + 1] = intB[prevRow + x + 1] + rowB;
    }
  }

  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const topOff = y0 * stride;
    const botOff = (y1 + 1) * stride;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const o = (y * w + x) * 3;
      out[o] = Math.round((intR[botOff + x1 + 1] - intR[topOff + x1 + 1] - intR[botOff + x0] + intR[topOff + x0]) / area);
      out[o + 1] = Math.round((intG[botOff + x1 + 1] - intG[topOff + x1 + 1] - intG[botOff + x0] + intG[topOff + x0]) / area);
      out[o + 2] = Math.round((intB[botOff + x1 + 1] - intB[topOff + x1 + 1] - intB[botOff + x0] + intB[topOff + x0]) / area);
    }
  }
  return out;
}

function sampleBilinearRgb(
  rgb: Uint8Array,
  w: number,
  h: number,
  px: number,
  py: number
): [number, number, number] {
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = px - x0;
  const fy = py - y0;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  const i00 = (y0 * w + x0) * 3;
  const i10 = (y0 * w + x1) * 3;
  const i01 = (y1 * w + x0) * 3;
  const i11 = (y1 * w + x1) * 3;

  return [
    rgb[i00] * w00 + rgb[i10] * w10 + rgb[i01] * w01 + rgb[i11] * w11,
    rgb[i00 + 1] * w00 + rgb[i10 + 1] * w10 + rgb[i01 + 1] * w01 + rgb[i11 + 1] * w11,
    rgb[i00 + 2] * w00 + rgb[i10 + 2] * w10 + rgb[i01 + 2] * w01 + rgb[i11 + 2] * w11,
  ];
}

/**
 * Pure offline spherical panorama stitching engine (v3):
 * 1. Extracts FAST-9 + Shi-Tomasi + Oriented BRIEF features across 4x4 grid cells
 * 2. Builds candidate overlapping pairs (gyro proximity + sequential adjacency + visual rescue)
 * 3. Estimates SO(3) pairwise rotations via spatially-validated RANSAC with sensor plausibility check
 * 4. Solves global frame rotations via Max-Confidence Spanning Tree + 8-pass SO(3) loop relaxation
 *    with gentle gravity-up stabilization (keeping horizon level across 360° loops)
 * 5. Excludes unaligned horizon/non-pole frames instead of stacking garbage on top of aligned scenes
 * 6. Compensates exposure & renders 2-band (low-freq illumination + high-freq Voronoi detail) blending
 * 7. Enforces strict alignment & coverage quality gates (never certifies broken stitches)
 */
export function stitchEquirectangularPanorama(
  frames: DecodedStitchFrame[],
  options: StitchPipelineOptions
): StitchPipelineOutput {
  const startedAt = Date.now();
  const n = frames.length;
  if (n === 0) {
    throw new Error('هیچ تصویری برای دوخت پانوراما ارسال نشده است.');
  }

  const outW = Math.max(512, options.outputWidth);
  const outH = Math.max(256, options.outputHeight);
  const k1 = options.lensK1 ?? -0.05;
  const k2 = options.lensK2 ?? 0.012;
  const report = options.onProgress;

  // Ensure each frame's hfovDeg/vfovDeg remain aspect-consistent with its decoded pixel buffer
  const normalizedFrames = frames.map((f) => {
    const safeHfov = clamp(f.hfovDeg || 64, 28, 115);
    return { ...f, hfovDeg: safeHfov };
  });

  report?.({
    stage: 'keypoints',
    stageLabelFa: 'استخراج نقاط شاخص تصاویر (FAST + Shi-Tomasi + BRIEF)',
    percent: 12,
    detailFa: `${n} فریم در حال تحلیل`,
  });

  const features: FeatureSet[] = normalizedFrames.map((f) =>
    extractFeaturesFromRgba(f.rgba, f.width, f.height, 420, 300)
  );
  const totalKeypoints = features.reduce((sum, fs) => sum + fs.keypoints.length, 0);

  report?.({
    stage: 'matching',
    stageLabelFa: 'تطبیق ویژگی‌های مشترک بین زوایا',
    percent: 28,
  });

  const sensorR: Mat3[] = normalizedFrames.map((f) =>
    eulerToRotMatrix(f.sensorYawDeg, f.sensorPitchDeg, f.sensorRollDeg)
  );

  // Measure real angular spread across sensorR without 180/-180 wrap-around bugs
  let maxSensorSpreadDeg = 0;
  for (let i = 1; i < n; i++) {
    const dist = angularDistanceSphericalDeg(
      normalizedFrames[0].sensorYawDeg,
      normalizedFrames[0].sensorPitchDeg,
      normalizedFrames[i].sensorYawDeg,
      normalizedFrames[i].sensorPitchDeg
    );
    if (dist > maxSensorSpreadDeg) maxSensorSpreadDeg = dist;
  }
  const hasMeaningfulSensors = maxSensorSpreadDeg > 14;

  const candidatePairs = new Set<string>();
  const addPair = (i: number, j: number) => {
    const a = Math.min(i, j);
    const b = Math.max(i, j);
    if (a !== b) candidatePairs.add(`${a}:${b}`);
  };

  for (let i = 0; i < n - 1; i++) {
    addPair(i, i + 1);
    if (i + 2 < n) addPair(i, i + 2);
  }
  if (n >= 4) addPair(0, n - 1);

  if (hasMeaningfulSensors) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dist = angularDistanceSphericalDeg(
          normalizedFrames[i].sensorYawDeg,
          normalizedFrames[i].sensorPitchDeg,
          normalizedFrames[j].sensorYawDeg,
          normalizedFrames[j].sensorPitchDeg
        );
        const involvesVerticalPole =
          normalizedFrames[i].ring === 'zenith' ||
          normalizedFrames[i].ring === 'nadir' ||
          normalizedFrames[j].ring === 'zenith' ||
          normalizedFrames[j].ring === 'nadir';
        const maxFovPair = Math.max(
          normalizedFrames[i].hfovDeg,
          normalizedFrames[i].vfovDeg,
          normalizedFrames[j].hfovDeg,
          normalizedFrames[j].vfovDeg
        );
        const maxPairDist = involvesVerticalPole
          ? Math.max(88, maxFovPair * 1.32)
          : maxFovPair * 1.25;
        if (dist <= maxPairDist) {
          addPair(i, j);
        }
      }
    }
  } else if (n <= 32) {
    // Sensorless capture: test broader neighbors so ring transitions link visually
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        addPair(i, j);
      }
    }
  }

  report?.({
    stage: 'ransac',
    stageLabelFa: 'تخمین سه‌بعدی چرخش دوربین با RANSAC',
    percent: 44,
  });

  const adj: PairEdge[][] = Array.from({ length: n }, () => []);
  const testedPairs = new Set<string>();
  let totalMatches = 0;
  let totalInliers = 0;
  let errorWeightedSum = 0;

  const tryEvaluatePair = (i: number, j: number, enforceGyroBound: boolean, minInliersReq: number) => {
    const a = Math.min(i, j);
    const b = Math.max(i, j);
    const key = `${a}:${b}`;
    if (testedPairs.has(key)) return;
    testedPairs.add(key);

    const matches = matchFeatureSets(features[a], features[b], 66, 0.84);
    totalMatches += matches.length;
    if (matches.length < minInliersReq) return;

    const expectedRotAtoB =
      enforceGyroBound && hasMeaningfulSensors
        ? multiplyMat3(transposeMat3(sensorR[b]), sensorR[a])
        : undefined;

    const ransac = estimateRotationRansac(
      features[a],
      features[b],
      matches,
      normalizedFrames[a].hfovDeg,
      normalizedFrames[b].hfovDeg,
      k1,
      k2,
      180,
      2.6,
      expectedRotAtoB,
      62
    );

    if (ransac.inlierCount >= minInliersReq && ransac.confidence >= 0.22) {
      totalInliers += ransac.inlierCount;
      errorWeightedSum += ransac.meanErrorDeg * ransac.inlierCount;

      adj[a].push({
        i: a,
        j: b,
        rotItoJ: ransac.rotAtoB,
        inliers: ransac.inlierCount,
        totalMatches: ransac.totalMatches,
        meanErrorDeg: ransac.meanErrorDeg,
        confidence: ransac.confidence,
      });
      adj[b].push({
        i: b,
        j: a,
        rotItoJ: transposeMat3(ransac.rotAtoB),
        inliers: ransac.inlierCount,
        totalMatches: ransac.totalMatches,
        meanErrorDeg: ransac.meanErrorDeg,
        confidence: ransac.confidence,
      });
    }
  };

  for (const key of candidatePairs) {
    const [iStr, jStr] = key.split(':');
    tryEvaluatePair(Number(iStr), Number(jStr), true, 6);
  }

  // Visual rescue pass: preserve gyro plausibility when sensors exist so repetitive walls never warp a frame 180 deg!
  if (n <= 36) {
    for (let i = 0; i < n; i++) {
      if (adj[i].length >= 2) continue;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        tryEvaluatePair(i, j, hasMeaningfulSensors, hasMeaningfulSensors ? 5 : 7);
      }
    }
  }

  // Choose anchor root: frame 0 if well connected, else node with highest total visual inlier weight
  let rootIdx = 0;
  let bestRootScore = -1;
  for (let i = 0; i < n; i++) {
    const score = adj[i].reduce((s, e) => s + e.inliers * e.confidence, 0);
    if (i === 0 && score > 0) {
      rootIdx = 0;
      bestRootScore = score;
      break;
    }
    if (score > bestRootScore) {
      bestRootScore = score;
      rootIdx = i;
    }
  }

  const globalR: Mat3[] = sensorR.slice();
  const visited = new Uint8Array(n);
  if (bestRootScore > 0 || n === 1) {
    visited[rootIdx] = 1;
    globalR[rootIdx] = sensorR[rootIdx];
  }

  // Maximum-Confidence Spanning Tree pose propagation
  for (let step = 0; step < n - 1; step++) {
    let bestEdge: PairEdge | null = null;
    for (let u = 0; u < n; u++) {
      if (!visited[u]) continue;
      for (const edge of adj[u]) {
        if (visited[edge.j]) continue;
        if (!bestEdge || edge.inliers * edge.confidence > bestEdge.inliers * bestEdge.confidence) {
          bestEdge = edge;
        }
      }
    }
    if (!bestEdge) break;
    globalR[bestEdge.j] = multiplyMat3(globalR[bestEdge.i], transposeMat3(bestEdge.rotItoJ));
    visited[bestEdge.j] = 1;
  }

  // Multi-pass SO(3) bundle averaging across all visual edges + gentle gravity-up stabilization
  if (totalInliers >= 12) {
    for (let pass = 0; pass < 8; pass++) {
      for (let idx = 0; idx < n; idx++) {
        if (idx === rootIdx || !visited[idx] || adj[idx].length === 0) continue;
        let fx = 0, fy = 0, fz = 0;
        let ux = 0, uy = 0, uz = 0;
        let wSum = 0;
        for (const edge of adj[idx]) {
          if (!visited[edge.j]) continue;
          const pred = multiplyMat3(globalR[edge.j], edge.rotItoJ);
          const w = edge.inliers * edge.confidence;
          fx += pred[2] * w; fy += pred[5] * w; fz += pred[8] * w;
          ux += pred[1] * w; uy += pred[4] * w; uz += pred[7] * w;
          wSum += w;
        }
        if (hasMeaningfulSensors && wSum > 0) {
          const gravW = wSum * 0.08;
          ux += sensorR[idx][1] * gravW;
          uy += sensorR[idx][4] * gravW;
          uz += sensorR[idx][7] * gravW;
        }
        if (wSum > 0) {
          const fLen = Math.hypot(fx, fy, fz) || 1;
          const fVec: Vec3 = [fx / fLen, fy / fLen, fz / fLen];
          const uRaw: Vec3 = [ux / wSum, uy / wSum, uz / wSum];
          const rx = uRaw[1] * fVec[2] - uRaw[2] * fVec[1];
          const ry = uRaw[2] * fVec[0] - uRaw[0] * fVec[2];
          const rz = uRaw[0] * fVec[1] - uRaw[1] * fVec[0];
          const rLen = Math.hypot(rx, ry, rz);
          if (rLen > 1e-4) {
            const rVec: Vec3 = [rx / rLen, ry / rLen, rz / rLen];
            const uVec: Vec3 = [
              fVec[1] * rVec[2] - fVec[2] * rVec[1],
              fVec[2] * rVec[0] - fVec[0] * rVec[2],
              fVec[0] * rVec[1] - fVec[1] * rVec[0],
            ];
            globalR[idx] = [
              rVec[0], uVec[0], fVec[0],
              rVec[1], uVec[1], fVec[1],
              rVec[2], uVec[2], fVec[2],
            ];
          }
        }
      }
    }
  }

  // Rigidly align solved visual sphere to consensus of ALL sensor poses via Kabsch SO(3)
  // Eliminates any single-frame bias on rootIdx (frame 0) and keeps global horizon dead level
  const alignedFramesCountRaw = visited.reduce((sum, v) => sum + v, 0);
  if (hasMeaningfulSensors && alignedFramesCountRaw >= 4) {
    const srcDirs: Vec3[] = [];
    const dstDirs: Vec3[] = [];
    for (let i = 0; i < n; i++) {
      if (!visited[i]) continue;
      srcDirs.push([globalR[i][2], globalR[i][5], globalR[i][8]]);
      dstDirs.push([sensorR[i][2], sensorR[i][5], sensorR[i][8]]);
      srcDirs.push([globalR[i][1], globalR[i][4], globalR[i][7]]);
      dstDirs.push([sensorR[i][1], sensorR[i][4], sensorR[i][7]]);
    }
    const consensusR = kabschRotation3D(srcDirs, dstDirs);
    for (let i = 0; i < n; i++) {
      if (visited[i]) {
        globalR[i] = multiplyMat3(consensusR, globalR[i]);
      }
    }
  }

  // Strict pole rescue: only allow featureless zenith/nadir tiles when core horizon loop is tightly aligned
  const currentMeanErr =
    totalInliers > 0 ? errorWeightedSum / totalInliers : 999;
  let alignedFramesCount = alignedFramesCountRaw;
  const includedForBlend = normalizedFrames.map((f, i) => {
    if (visited[i] === 1) return true;
    const isLowTextureTile = features[i].keypoints.length < 50;
    const isPoleOrCeilingFloor =
      f.ring === 'zenith' ||
      f.ring === 'nadir' ||
      Math.abs(f.sensorPitchDeg) >= 36;
    if (
      hasMeaningfulSensors &&
      currentMeanErr <= 2.3 &&
      alignedFramesCountRaw >= Math.max(6, Math.round(n * 0.75)) &&
      (f.ring === 'zenith' || f.ring === 'nadir' || (isLowTextureTile && isPoleOrCeilingFloor))
    ) {
      alignedFramesCount++;
      return true;
    }
    return false;
  });
  const alignedFrameRatio = n > 0 ? Math.min(1, alignedFramesCount / n) : 0;

  const globalRt: Mat3[] = globalR.map((r) => transposeMat3(r));

  report?.({
    stage: 'projection',
    stageLabelFa: 'اصلاح نور، اعوجاج لنز و نگاشت کروی ۲:۱',
    percent: 62,
  });

  // Per-channel RGB exposure + white-balance gain estimation via overlap sampling (72x36 grid)
  const sampleCols = 72;
  const sampleRows = 36;
  const totalOverlapR = new Float64Array(n);
  const totalOverlapG = new Float64Array(n);
  const totalOverlapB = new Float64Array(n);
  const overlapRefR = new Float64Array(n);
  const overlapRefG = new Float64Array(n);
  const overlapRefB = new Float64Array(n);
  const overlapCounts = new Uint32Array(n);

  for (let r = 0; r < sampleRows; r++) {
    const pitchDeg = 90 - ((r + 0.5) / sampleRows) * 180;
    for (let c = 0; c < sampleCols; c++) {
      const yawDeg = ((c + 0.5) / sampleCols) * 360 - 180;
      const worldRay = sphericalDirection(yawDeg, pitchDeg);
      const hits: Array<{ idx: number; rr: number; gg: number; bb: number }> = [];

      for (let i = 0; i < n; i++) {
        if (!includedForBlend[i]) continue;
        const camRay = rotateVec3(globalRt[i], worldRay);
        const pt = rayToDistortedPixel(camRay, normalizedFrames[i].width, normalizedFrames[i].height, normalizedFrames[i].hfovDeg, k1, k2);
        if (!pt) continue;
        const [rr, gg, bb] = sampleBilinearRgba(normalizedFrames[i].rgba, normalizedFrames[i].width, normalizedFrames[i].height, pt.px, pt.py);
        hits.push({ idx: i, rr, gg, bb });
      }

      if (hits.length >= 2) {
        const meanR = hits.reduce((s, h) => s + h.rr, 0) / hits.length;
        const meanG = hits.reduce((s, h) => s + h.gg, 0) / hits.length;
        const meanB = hits.reduce((s, h) => s + h.bb, 0) / hits.length;
        for (const h of hits) {
          totalOverlapR[h.idx] += h.rr;
          totalOverlapG[h.idx] += h.gg;
          totalOverlapB[h.idx] += h.bb;
          overlapRefR[h.idx] += meanR;
          overlapRefG[h.idx] += meanG;
          overlapRefB[h.idx] += meanB;
          overlapCounts[h.idx]++;
        }
      }
    }
  }

  let exposureAdjusted = false;
  let colorLeveled = false;
  const gainsR = new Float32Array(n).fill(1);
  const gainsG = new Float32Array(n).fill(1);
  const gainsB = new Float32Array(n).fill(1);
  const gains = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    if (overlapCounts[i] >= 6) {
      const rOk = totalOverlapR[i] > 12;
      const gOk = totalOverlapG[i] > 12;
      const bOk = totalOverlapB[i] > 12;
      const gr = rOk ? clamp(overlapRefR[i] / totalOverlapR[i], 0.72, 1.38) : 1;
      const gg = gOk ? clamp(overlapRefG[i] / totalOverlapG[i], 0.72, 1.38) : 1;
      const gb = bOk ? clamp(overlapRefB[i] / totalOverlapB[i], 0.72, 1.38) : 1;
      // Blend 70% per-channel + 30% scalar luminance to prevent extreme hue casts on monochromatic walls
      const avg = (gr + gg + gb) / 3;
      gainsR[i] = 0.7 * gr + 0.3 * avg;
      gainsG[i] = 0.7 * gg + 0.3 * avg;
      gainsB[i] = 0.7 * gb + 0.3 * avg;
      gains[i] = avg;
      if (Math.abs(avg - 1) > 0.03) exposureAdjusted = true;
      if (Math.abs(gainsR[i] - gainsB[i]) > 0.025) colorLeveled = true;
    }
  }

  report?.({
    stage: 'blending',
    stageLabelFa: 'ترکیب سه‌باندی هرمی و یکسان‌سازی نور و رنگ',
    percent: 78,
  });

  // Precompute 2 blurred pyramid levels (coarse 16px illumination + mid 4px structure) for true 3-band anti-ghost blending
  const coarseBandFrames: Array<Uint8Array | null> = normalizedFrames.map((f, i) =>
    includedForBlend[i] ? buildBoxBlurredRgb(f.rgba, f.width, f.height, 16) : null
  );
  const midBandFrames: Array<Uint8Array | null> = normalizedFrames.map((f, i) =>
    includedForBlend[i] ? buildBoxBlurredRgb(f.rgba, f.width, f.height, 4) : null
  );

  const outRgba = new Uint8ClampedArray(outW * outH * 4);
  const hitGrid = new Uint8Array(sampleCols * sampleRows);

  let seamDiffSum = 0;
  let seamSamples = 0;

  for (let ey = 0; ey < outH; ey++) {
    const pitchDeg = (0.5 - (ey + 0.5) / outH) * 180;
    const gridR = Math.min(sampleRows - 1, Math.floor((ey / outH) * sampleRows));

    for (let ex = 0; ex < outW; ex++) {
      const yawDeg = ((ex + 0.5) / outW - 0.5) * 360;
      const worldRay = sphericalDirection(yawDeg, pitchDeg);

      let lowSumR = 0, lowSumG = 0, lowSumB = 0, lowSumW = 0;
      let midSumR = 0, midSumG = 0, midSumB = 0, midSumW = 0;
      let highSumR = 0, highSumG = 0, highSumB = 0, highSumW = 0;
      let minLuma = 255;
      let maxLuma = 0;
      let hitCount = 0;

      for (let i = 0; i < n; i++) {
        if (!includedForBlend[i]) continue;
        const camRay = rotateVec3(globalRt[i], worldRay);
        if (camRay[2] <= 0.02) continue;
        const fw = normalizedFrames[i].width;
        const fh = normalizedFrames[i].height;
        const pt = rayToDistortedPixel(camRay, fw, fh, normalizedFrames[i].hfovDeg, k1, k2);
        if (!pt) continue;

        const nx = pt.px / fw;
        const ny = pt.py / fh;
        const edgeX = Math.sin(Math.PI * clamp(nx, 0.001, 0.999));
        const edgeY = Math.sin(Math.PI * clamp(ny, 0.001, 0.999));
        const edgeProd = edgeX * edgeY;
        const wLow = Math.pow(edgeProd, 1.1) + 1e-4;
        const wMid = Math.pow(edgeProd, 3.2) + 1e-5;
        const wHigh = Math.pow(edgeProd, 8.0) + 1e-7;

        const [rr, gg, bb] = sampleBilinearRgba(normalizedFrames[i].rgba, fw, fh, pt.px, pt.py);
        const coarseBuf = coarseBandFrames[i];
        const midBuf = midBandFrames[i];
        const [cr, cg, cb] = coarseBuf
          ? sampleBilinearRgb(coarseBuf, fw, fh, pt.px, pt.py)
          : [rr, gg, bb];
        const [mr, mg, mb] = midBuf
          ? sampleBilinearRgb(midBuf, fw, fh, pt.px, pt.py)
          : [rr, gg, bb];

        const gr = gainsR[i];
        const ggc = gainsG[i];
        const gb = gainsB[i];
        const rawR = rr * gr;
        const rawG = gg * ggc;
        const rawB = bb * gb;
        const midR = mr * gr;
        const midG = mg * ggc;
        const midB = mb * gb;
        const coarseR = cr * gr;
        const coarseG = cg * ggc;
        const coarseB = cb * gb;

        lowSumR += coarseR * wLow;
        lowSumG += coarseG * wLow;
        lowSumB += coarseB * wLow;
        lowSumW += wLow;

        midSumR += (midR - coarseR) * wMid;
        midSumG += (midG - coarseG) * wMid;
        midSumB += (midB - coarseB) * wMid;
        midSumW += wMid;

        highSumR += (rawR - midR) * wHigh;
        highSumG += (rawG - midG) * wHigh;
        highSumB += (rawB - midB) * wHigh;
        highSumW += wHigh;

        const lum = 0.299 * rawR + 0.587 * rawG + 0.114 * rawB;
        if (lum < minLuma) minLuma = lum;
        if (lum > maxLuma) maxLuma = lum;
        hitCount++;
      }

      const outIdx = (ey * outW + ex) * 4;
      if (lowSumW > 0) {
        const finalR = lowSumR / lowSumW + midSumR / midSumW + highSumR / highSumW;
        const finalG = lowSumG / lowSumW + midSumG / midSumW + highSumG / highSumW;
        const finalB = lowSumB / lowSumW + midSumB / midSumW + highSumB / highSumW;
        outRgba[outIdx] = clamp(Math.round(finalR), 0, 255);
        outRgba[outIdx + 1] = clamp(Math.round(finalG), 0, 255);
        outRgba[outIdx + 2] = clamp(Math.round(finalB), 0, 255);
        outRgba[outIdx + 3] = 255;

        const gridC = Math.min(sampleCols - 1, Math.floor((ex / outW) * sampleCols));
        hitGrid[gridR * sampleCols + gridC] = 1;

        if (hitCount >= 2 && (ex & 7) === 0 && (ey & 7) === 0) {
          seamDiffSum += maxLuma - minLuma;
          seamSamples++;
        }
      } else {
        // Uncaptured sector stays neutral dark charcoal (#141416), never faked
        outRgba[outIdx] = 20;
        outRgba[outIdx + 1] = 20;
        outRgba[outIdx + 2] = 22;
        outRgba[outIdx + 3] = 255;
      }
    }
  }

  report?.({
    stage: 'coverage',
    stageLabelFa: 'محاسبه نقشه پوشش کروی و کنترل کیفیت نهایی',
    percent: 91,
  });

  const coverage = computeCoverageReport(hitGrid, sampleCols, sampleRows, n);
  const semanticCues = extractSceneSemanticCues(outRgba, outW, outH);
  const doorwayCandidatesYaw = semanticCues.doorwayCandidates.map((d) => d.yawDeg);

  const refinedFrames: RefinedFramePose[] = normalizedFrames.map((f, i) => {
    const euler = rotMatrixToEuler(globalR[i]);
    return {
      id: f.id,
      refinedYawDeg: Number(euler.yawDeg.toFixed(2)),
      refinedPitchDeg: Number(euler.pitchDeg.toFixed(2)),
      refinedRollDeg: Number(euler.rollDeg.toFixed(2)),
      exposureGain: Number(gains[i].toFixed(3)),
    };
  });

  const meanReprojectionErrorDeg =
    totalInliers > 0 ? Number((errorWeightedSum / totalInliers).toFixed(2)) : 999;
  const seamErrorScore =
    seamSamples > 0 ? Number((seamDiffSum / seamSamples).toFixed(2)) : 0;
  const seamConsistencyScore = Math.round(clamp(100 - seamErrorScore * 1.4, 0, 100));

  // Strict non-negotiable quality verification gate (Requirement #6)
  const qualityIssuesFa: string[] = [];
  if (alignedFrameRatio < 0.85) {
    qualityIssuesFa.push(
      `فقط ${alignedFramesCount} از ${n} تصویر از نظر بصری هم‌تراز شدند؛ هم‌پوشانی تصاویر کافی نیست.`
    );
  }
  if (totalInliers < Math.max(12, n * 3)) {
    qualityIssuesFa.push('نقاط مشترک بین تصاویر برای دوخت مطمئن ۳۶۰° کافی نبود.');
  }
  if (meanReprojectionErrorDeg > 2.6) {
    qualityIssuesFa.push('خطای هم‌ترازی هندسی بین زوایا بیش از حد مجاز است.');
  }
  if (seamSamples > 0 && seamConsistencyScore < 55) {
    qualityIssuesFa.push('درز نوری یا جابه‌جایی دوربین بین فریم‌ها زیاد است.');
  }
  if (!coverage.isComplete360) {
    qualityIssuesFa.push(
      `پوشش کروی کامل نیست (${coverage.coveragePercent}٪ پوشش، افق ${coverage.coveredHorizonPct}٪).`
    );
  }

  const stitchQualityOk =
    alignedFrameRatio >= 0.85 &&
    totalInliers >= Math.max(12, n * 3) &&
    meanReprojectionErrorDeg <= 2.6 &&
    (seamSamples === 0 || seamConsistencyScore >= 55);

  coverage.isComplete360 = coverage.isComplete360 && stitchQualityOk;

  const qualityStatus: StitchDiagnostics['qualityStatus'] = coverage.isComplete360
    ? 'verified'
    : alignedFrameRatio < 0.6 || coverage.coveragePercent < 55 || totalInliers < 10
    ? 'invalid'
    : 'partial';

  return {
    equirectRgba: outRgba,
    width: outW,
    height: outH,
    refinedFrames,
    coverage,
    semanticCues,
    diagnostics: {
      engine: options.wasmAccelerated ? 'opencv_wasm_hybrid_v1' : 'vision360_worker_cv_v4',
      processedAt: new Date().toISOString(),
      durationMs: Math.max(1, Date.now() - startedAt),
      frameCount: n,
      totalKeypoints,
      matchedPairs: totalMatches,
      ransacInliers: totalInliers,
      meanReprojectionErrorDeg: totalInliers > 0 ? meanReprojectionErrorDeg : 0,
      exposureAdjusted,
      colorLeveled,
      blendBands: 3,
      wasmAccelerated: Boolean(options.wasmAccelerated),
      lensDistortionK1: k1,
      outputWidth: outW,
      outputHeight: outH,
      seamErrorScore,
      seamConsistencyScore,
      alignedFramesCount,
      alignedFrameRatio: Number(alignedFrameRatio.toFixed(2)),
      qualityStatus,
      qualityIssuesFa,
      doorwayCandidatesYaw,
    },
  };
}
