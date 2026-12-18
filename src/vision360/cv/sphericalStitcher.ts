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

  const isComplete360 =
    frameCount >= 6 &&
    coveragePercent >= 86 &&
    coveredHorizonPct >= 90 &&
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
  };
}

/**
 * Pure offline spherical panorama stitching engine:
 * 1. Extracts FAST-9 + Oriented BRIEF features per frame
 * 2. Finds candidate overlapping pairs (sensor proximity + sequential adjacency)
 * 3. Matches binary descriptors via Hamming distance & estimates 3D SO(3) relative rotations via RANSAC
 * 4. Solves global frame rotation matrices refining gyro priors (or purely visual pose if sensorless)
 * 5. Compensates exposure differences across overlapping regions
 * 6. Inverse-projects with radial lens distortion correction + cosine feather blending onto 2:1 equirectangular canvas
 * 7. Outputs exact spherical coverage map, missing sectors, seam score, and doorway candidate azimuths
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

  report?.({
    stage: 'keypoints',
    stageLabelFa: 'استخراج نقاط شاخص تصاویر (FAST + BRIEF)',
    percent: 12,
    detailFa: `${n} فریم در حال تحلیل`,
  });

  const features: FeatureSet[] = frames.map((f) =>
    extractFeaturesFromRgba(f.rgba, f.width, f.height, 300, 220)
  );
  const totalKeypoints = features.reduce((sum, fs) => sum + fs.keypoints.length, 0);

  report?.({
    stage: 'matching',
    stageLabelFa: 'تطبیق ویژگی‌های مشترک بین زوایا',
    percent: 28,
  });

  // Check if frames carry distinct sensor orientations or are sensorless/constant
  const uniqueYawSpread =
    Math.max(...frames.map((f) => f.sensorYawDeg)) -
    Math.min(...frames.map((f) => f.sensorYawDeg));
  const hasMeaningfulSensors = uniqueYawSpread > 8;

  const candidatePairs = new Set<string>();
  const addPair = (i: number, j: number) => {
    const a = Math.min(i, j);
    const b = Math.max(i, j);
    if (a !== b) candidatePairs.add(`${a}:${b}`);
  };

  // Always connect sequential captures (crucial for sensorless fallback & continuous pans)
  for (let i = 0; i < n - 1; i++) {
    addPair(i, i + 1);
    if (i + 2 < n) addPair(i, i + 2);
  }
  if (n >= 4) addPair(0, n - 1);

  if (hasMeaningfulSensors) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const dist = angularDistanceSphericalDeg(
          frames[i].sensorYawDeg,
          frames[i].sensorPitchDeg,
          frames[j].sensorYawDeg,
          frames[j].sensorPitchDeg
        );
        const involvesVerticalPole =
          frames[i].ring === 'zenith' ||
          frames[i].ring === 'nadir' ||
          frames[j].ring === 'zenith' ||
          frames[j].ring === 'nadir';
        const maxPairDist = involvesVerticalPole
          ? Math.max(88, Math.max(frames[i].hfovDeg, frames[j].hfovDeg) * 1.25)
          : Math.max(frames[i].hfovDeg, frames[j].hfovDeg) * 1.15;
        if (dist <= maxPairDist) {
          addPair(i, j);
        }
      }
    }
  }

  report?.({
    stage: 'ransac',
    stageLabelFa: 'تخمین سه‌بعدی چرخش دوربین با RANSAC',
    percent: 44,
  });

  const adj: PairEdge[][] = Array.from({ length: n }, () => []);
  let totalMatches = 0;
  let totalInliers = 0;
  let errorWeightedSum = 0;

  for (const key of candidatePairs) {
    const [iStr, jStr] = key.split(':');
    const i = Number(iStr);
    const j = Number(jStr);
    const matches = matchFeatureSets(features[i], features[j], 66, 0.85);
    totalMatches += matches.length;
    if (matches.length < 5) continue;

    const ransac = estimateRotationRansac(
      features[i],
      features[j],
      matches,
      frames[i].hfovDeg,
      frames[j].hfovDeg,
      k1,
      k2,
      140,
      2.8
    );

    if (ransac.inlierCount >= 6 && ransac.confidence >= 0.2) {
      totalInliers += ransac.inlierCount;
      errorWeightedSum += ransac.meanErrorDeg * ransac.inlierCount;

      adj[i].push({
        i,
        j,
        rotItoJ: ransac.rotAtoB,
        inliers: ransac.inlierCount,
        totalMatches: ransac.totalMatches,
        meanErrorDeg: ransac.meanErrorDeg,
        confidence: ransac.confidence,
      });
      adj[j].push({
        i: j,
        j: i,
        rotItoJ: transposeMat3(ransac.rotAtoB),
        inliers: ransac.inlierCount,
        totalMatches: ransac.totalMatches,
        meanErrorDeg: ransac.meanErrorDeg,
        confidence: ransac.confidence,
      });
    }
  }

  // Propagate visual poses along strongest-confidence spanning tree from frame 0
  const sensorR: Mat3[] = frames.map((f) =>
    eulerToRotMatrix(f.sensorYawDeg, f.sensorPitchDeg, f.sensorRollDeg)
  );
  const globalR: Mat3[] = sensorR.slice();
  const visited = new Uint8Array(n);
  visited[0] = 1;
  globalR[0] = sensorR[0];

  // Prim-like maximum-confidence pose propagation from frame 0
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
    // R_j = R_i * rotItoJ^T
    globalR[bestEdge.j] = multiplyMat3(globalR[bestEdge.i], transposeMat3(bestEdge.rotItoJ));
    visited[bestEdge.j] = 1;
  }

  // One Gauss-Seidel spherical relaxation pass across all RANSAC edges so closed loops distribute drift
  if (totalInliers >= 12) {
    for (let pass = 0; pass < 2; pass++) {
      for (let idx = 1; idx < n; idx++) {
        if (!visited[idx] || adj[idx].length === 0) continue;
        // Average neighbor-predicted forward/up vectors weighted by inlier count
        let fx = 0, fy = 0, fz = 0;
        let ux = 0, uy = 0, uz = 0;
        let wSum = 0;
        for (const edge of adj[idx]) {
          // R_idx predicted by neighbor edge.j: R_j * rot_j_to_idx^T
          // Note adj[idx] stores edge.rotItoJ = rot(idx -> j), so R_idx_pred = R_j * rot(idx->j)
          const pred = multiplyMat3(globalR[edge.j], edge.rotItoJ);
          const w = edge.inliers * edge.confidence;
          fx += pred[2] * w; fy += pred[5] * w; fz += pred[8] * w;
          ux += pred[1] * w; uy += pred[4] * w; uz += pred[7] * w;
          wSum += w;
        }
        if (wSum > 0) {
          const fLen = Math.hypot(fx, fy, fz) || 1;
          const fVec: Vec3 = [fx / fLen, fy / fLen, fz / fLen];
          const uRaw: Vec3 = [ux / wSum, uy / wSum, uz / wSum];
          // Orthonormalize right = normalize(u x f) and up = f x right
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

  const globalRt: Mat3[] = globalR.map((r) => transposeMat3(r));

  report?.({
    stage: 'projection',
    stageLabelFa: 'اصلاح نور، اعوجاج لنز و نگاشت کروی ۲:۱',
    percent: 62,
  });

  // Exposure gain estimation via coarse overlap sampling (72x36 grid)
  const sampleCols = 72;
  const sampleRows = 36;
  const frameLumaSums = new Float64Array(n);
  const frameCounts = new Uint32Array(n);
  const totalOverlapLuma = new Float64Array(n);
  const overlapRefLuma = new Float64Array(n);
  const overlapCounts = new Uint32Array(n);

  for (let r = 0; r < sampleRows; r++) {
    const pitchDeg = 90 - ((r + 0.5) / sampleRows) * 180;
    for (let c = 0; c < sampleCols; c++) {
      const yawDeg = ((c + 0.5) / sampleCols) * 360 - 180;
      const worldRay = sphericalDirection(yawDeg, pitchDeg);
      const hits: Array<{ idx: number; luma: number }> = [];

      for (let i = 0; i < n; i++) {
        const camRay = rotateVec3(globalRt[i], worldRay);
        const pt = rayToDistortedPixel(camRay, frames[i].width, frames[i].height, frames[i].hfovDeg, k1, k2);
        if (!pt) continue;
        const [rr, gg, bb] = sampleBilinearRgba(frames[i].rgba, frames[i].width, frames[i].height, pt.px, pt.py);
        const luma = 0.299 * rr + 0.587 * gg + 0.114 * bb;
        hits.push({ idx: i, luma });
        frameLumaSums[i] += luma;
        frameCounts[i]++;
      }

      if (hits.length >= 2) {
        const meanLuma = hits.reduce((s, h) => s + h.luma, 0) / hits.length;
        for (const h of hits) {
          totalOverlapLuma[h.idx] += h.luma;
          overlapRefLuma[h.idx] += meanLuma;
          overlapCounts[h.idx]++;
        }
      }
    }
  }

  let exposureAdjusted = false;
  const gains = new Float32Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    if (overlapCounts[i] >= 8 && totalOverlapLuma[i] > 10) {
      const ratio = clamp(overlapRefLuma[i] / totalOverlapLuma[i], 0.74, 1.35);
      gains[i] = ratio;
      if (Math.abs(ratio - 1) > 0.03) exposureAdjusted = true;
    }
  }

  report?.({
    stage: 'blending',
    stageLabelFa: 'ترکیب نرم لبه‌ها و حذف خط درز تصاویر',
    percent: 78,
  });

  // Inverse spherical projection + cosine edge feather blending into equirectangular RGBA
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

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumW = 0;
      let minLuma = 255;
      let maxLuma = 0;
      let hitCount = 0;

      for (let i = 0; i < n; i++) {
        const camRay = rotateVec3(globalRt[i], worldRay);
        if (camRay[2] <= 0.02) continue;
        const fw = frames[i].width;
        const fh = frames[i].height;
        const pt = rayToDistortedPixel(camRay, fw, fh, frames[i].hfovDeg, k1, k2);
        if (!pt) continue;

        const nx = pt.px / fw;
        const ny = pt.py / fh;
        const edgeX = Math.sin(Math.PI * clamp(nx, 0.001, 0.999));
        const edgeY = Math.sin(Math.PI * clamp(ny, 0.001, 0.999));
        const w = Math.pow(edgeX * edgeY, 1.75) + 1e-4;

        const [rr, gg, bb] = sampleBilinearRgba(frames[i].rgba, fw, fh, pt.px, pt.py);
        const gain = gains[i];
        const gr = clamp(rr * gain, 0, 255);
        const ggc = clamp(gg * gain, 0, 255);
        const gb = clamp(bb * gain, 0, 255);

        sumR += gr * w;
        sumG += ggc * w;
        sumB += gb * w;
        sumW += w;

        const lum = 0.299 * gr + 0.587 * ggc + 0.114 * gb;
        if (lum < minLuma) minLuma = lum;
        if (lum > maxLuma) maxLuma = lum;
        hitCount++;
      }

      const outIdx = (ey * outW + ex) * 4;
      if (sumW > 0) {
        outRgba[outIdx] = Math.round(sumR / sumW);
        outRgba[outIdx + 1] = Math.round(sumG / sumW);
        outRgba[outIdx + 2] = Math.round(sumB / sumW);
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
    stageLabelFa: 'محاسبه نقشه پوشش کروی و تشخیص درگاه‌ها',
    percent: 91,
  });

  const coverage = computeCoverageReport(hitGrid, sampleCols, sampleRows, n);
  const semanticCues = extractSceneSemanticCues(outRgba, outW, outH);
  const doorwayCandidatesYaw = semanticCues.doorwayCandidates.map((d) => d.yawDeg);

  const refinedFrames: RefinedFramePose[] = frames.map((f, i) => {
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
    totalInliers > 0 ? Number((errorWeightedSum / totalInliers).toFixed(2)) : 0;
  const seamErrorScore =
    seamSamples > 0 ? Number((seamDiffSum / seamSamples).toFixed(2)) : 0;

  return {
    equirectRgba: outRgba,
    width: outW,
    height: outH,
    refinedFrames,
    coverage,
    semanticCues,
    diagnostics: {
      engine: 'vision360_worker_cv_v2',
      processedAt: new Date().toISOString(),
      durationMs: Math.max(1, Date.now() - startedAt),
      frameCount: n,
      totalKeypoints,
      matchedPairs: totalMatches,
      ransacInliers: totalInliers,
      meanReprojectionErrorDeg,
      exposureAdjusted,
      lensDistortionK1: k1,
      outputWidth: outW,
      outputHeight: outH,
      seamErrorScore,
      doorwayCandidatesYaw,
    },
  };
}
