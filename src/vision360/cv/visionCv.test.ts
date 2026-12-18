import test from 'node:test';
import assert from 'node:assert/strict';
import {
  angularDistanceSphericalDeg,
  eulerToRotMatrix,
  generateTargetSlots,
  kabschRotation3D,
  projectPixelToRay,
  rayToDistortedPixel,
  rotMatrixToEuler,
  rotateVec3,
  sphericalDirection,
  transposeMat3,
} from './captureMath';
import {
  analyzeFrameQuality,
  estimateRotationRansac,
  extractFeaturesFromRgba,
  matchFeatureSets,
} from './featureVision';
import { type DecodedStitchFrame, stitchEquirectangularPanorama } from './sphericalStitcher';
import {
  confirmVerifiedSpaceLinks,
  evaluateWorkflowReadiness,
  getPropertySpacePlan,
  getVisitorHotspotsForNode,
  normalizeVisionProject,
  rebuildSuggestedNavigationGraph,
} from './navigationGraph';
import { createDefaultVisionProject } from '../storage/indexedDbStore';

/**
 * Deterministic procedural 360 spherical interior world function (walls, doorway jambs,
 * tile checkers, warm architectural details) so perspective camera rendering tests
 * real FAST + Oriented BRIEF + RANSAC + spherical stitching without mock tricks.
 */
function sampleProceduralRoomSphere(yawDeg: number, pitchDeg: number): [number, number, number] {
  const yRad = (yawDeg * Math.PI) / 180;
  const pRad = (pitchDeg * Math.PI) / 180;
  const v = [
    Math.cos(pRad) * Math.sin(yRad),
    Math.sin(pRad),
    Math.cos(pRad) * Math.cos(yRad),
  ];

  // Texture frequency anchored cleanly to 3D ray coordinates for crisp FAST corners
  const u = Math.atan2(v[0], v[2]); // -pi..pi
  const theta = Math.asin(Math.max(-1, Math.min(1, v[1]))); // -pi/2..pi/2

  // Multi-scale non-periodic room details (wainscoting, wall panels, unique azimuth landmarks)
  const gridA = ((Math.floor(u * 11 + Math.sin(u * 3) * 1.4) + Math.floor(theta * 13)) & 1) === 0 ? 1 : 0;
  const gridB = ((Math.floor(u * 29 + theta * 7) ^ Math.floor(theta * 31 - u * 5)) & 3) === 0 ? 1 : 0;
  const wave = Math.sin(u * 5.7 + theta * 4.3) * 0.5 + 0.5;
  const uniqueFeature =
    Math.sin(u * 2.3 + 0.7) * Math.cos(theta * 3.1) * 38 +
    Math.sin(u * 17.3 - theta * 11.7) * 18;
  const wallAccent = Math.abs(Math.sin(u * 3.3 + theta * 0.5)) > 0.85 ? 45 : 0;

  let r = 82 + gridA * 72 + gridB * 44 + Math.round(wave * 30 + uniqueFeature) + wallAccent;
  let g = 74 + gridA * 62 + gridB * 38 + Math.round(wave * 26 + uniqueFeature * 0.8) + wallAccent * 0.7;
  let b = 64 + gridA * 48 + gridB * 34 + Math.round(wave * 22 - uniqueFeature * 0.4);

  // Add distinct doorway dark jamb contrast near yaw = 25deg
  if (Math.abs(yawDeg - 25) < 8 && pitchDeg > -40 && pitchDeg < 30) {
    r = Math.round(r * 0.38);
    g = Math.round(g * 0.38);
    b = Math.round(b * 0.42);
  }

  return [
    Math.max(0, Math.min(255, Math.round(r))),
    Math.max(0, Math.min(255, Math.round(g))),
    Math.max(0, Math.min(255, Math.round(b))),
  ];
}

function renderSyntheticCameraFrame(params: {
  width: number;
  height: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg?: number;
  hfovDeg?: number;
  brightnessGain?: number;
}): Uint8ClampedArray {
  const { width, height, yawDeg, pitchDeg, rollDeg = 0, hfovDeg = 68, brightnessGain = 1 } = params;
  const R = eulerToRotMatrix(yawDeg, pitchDeg, rollDeg);
  const rgba = new Uint8ClampedArray(width * height * 4);

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const camRay = projectPixelToRay(px, py, width, height, hfovDeg, -0.05, 0.012);
      const worldRay = rotateVec3(R, camRay);
      const wYaw = (Math.atan2(worldRay[0], worldRay[2]) * 180) / Math.PI;
      const wPitch = (Math.asin(Math.max(-1, Math.min(1, worldRay[1]))) * 180) / Math.PI;
      const [rr, gg, bb] = sampleProceduralRoomSphere(wYaw, wPitch);
      const idx = (py * width + px) * 4;
      rgba[idx] = Math.min(255, Math.round(rr * brightnessGain));
      rgba[idx + 1] = Math.min(255, Math.round(gg * brightnessGain));
      rgba[idx + 2] = Math.min(255, Math.round(bb * brightnessGain));
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

test('eulerToRotMatrix and rotMatrixToEuler round-trip cleanly across quadrants', () => {
  const cases = [
    { yaw: 0, pitch: 0, roll: 0 },
    { yaw: 42, pitch: 18, roll: -5 },
    { yaw: -135, pitch: -34, roll: 9 },
    { yaw: 165, pitch: 40, roll: 2 },
  ];
  for (const c of cases) {
    const m = eulerToRotMatrix(c.yaw, c.pitch, c.roll);
    const back = rotMatrixToEuler(m);
    assert.ok(Math.abs(back.yawDeg - c.yaw) < 0.05, `yaw mismatch for ${JSON.stringify(c)}`);
    assert.ok(Math.abs(back.pitchDeg - c.pitch) < 0.05, `pitch mismatch for ${JSON.stringify(c)}`);
    assert.ok(Math.abs(back.rollDeg - c.roll) < 0.05, `roll mismatch for ${JSON.stringify(c)}`);
  }
});

test('kabschRotation3D recovers exact 3D rotation between ray clouds', () => {
  const trueR = eulerToRotMatrix(24, -12, 6);
  const srcRays = [
    sphericalDirection(0, 0),
    sphericalDirection(20, 15),
    sphericalDirection(-18, 22),
    sphericalDirection(12, -25),
    sphericalDirection(-24, -14),
  ];
  const dstRays = srcRays.map((r) => rotateVec3(trueR, r));
  const estR = kabschRotation3D(srcRays, dstRays);
  for (let i = 0; i < 9; i++) {
    assert.ok(Math.abs(estR[i] - trueR[i]) < 1e-5, `matrix element ${i} mismatch`);
  }
});

test('FAST-9 + Oriented BRIEF + Hamming + RANSAC recovers camera rotation without gyro', () => {
  const w = 320;
  const h = 240;
  const hfov = 68;

  const rgbaA = renderSyntheticCameraFrame({ width: w, height: h, yawDeg: 0, pitchDeg: 0, hfovDeg: hfov });
  const rgbaB = renderSyntheticCameraFrame({ width: w, height: h, yawDeg: 22, pitchDeg: 3, hfovDeg: hfov });

  const featA = extractFeaturesFromRgba(rgbaA, w, h, 320, 220);
  const featB = extractFeaturesFromRgba(rgbaB, w, h, 320, 220);

  assert.ok(featA.keypoints.length >= 40, `Expected >=40 keypoints, got ${featA.keypoints.length}`);
  assert.ok(featB.keypoints.length >= 40, `Expected >=40 keypoints, got ${featB.keypoints.length}`);

  const matches = matchFeatureSets(featA, featB);
  assert.ok(matches.length >= 12, `Expected >=12 BRIEF matches, got ${matches.length}`);

  const ransac = estimateRotationRansac(featA, featB, matches, hfov, hfov, -0.05, 0.012);
  assert.ok(ransac.inlierCount >= 10, `Expected >=10 RANSAC inliers, got ${ransac.inlierCount}`);
  assert.ok(ransac.meanErrorDeg < 2.2, `Reprojection error too high: ${ransac.meanErrorDeg}`);

  // R_B = R_A * rotAtoB^T, and R_A = I -> R_B should recover yaw ≈ 22, pitch ≈ 3
  const estRb = transposeMat3(ransac.rotAtoB);
  const euler = rotMatrixToEuler(estRb);
  assert.ok(Math.abs(euler.yawDeg - 22) < 3.5, `Expected yaw ~22, got ${euler.yawDeg}`);
  assert.ok(Math.abs(euler.pitchDeg - 3) < 3.5, `Expected pitch ~3, got ${euler.pitchDeg}`);
});

test('analyzeFrameQuality distinguishes crisp vs blurred frames and estimates visual overlap', () => {
  const w = 240;
  const h = 180;
  const sharp = renderSyntheticCameraFrame({ width: w, height: h, yawDeg: 0, pitchDeg: 0 });
  const shifted = renderSyntheticCameraFrame({ width: w, height: h, yawDeg: 18, pitchDeg: 0 });

  const qSharp = analyzeFrameQuality(sharp, w, h, 4);
  assert.equal(qSharp.metrics.passed, true);
  assert.ok(qSharp.metrics.sharpnessScore >= 30);

  const qShifted = analyzeFrameQuality(shifted, w, h, 4, qSharp.features);
  assert.ok(qShifted.metrics.overlapEstimatePct >= 30, `Expected overlap >=30%, got ${qShifted.metrics.overlapEstimatePct}`);

  // Apply 5x5 box blur to simulate motion-blurred frame
  const blurred = new Uint8ClampedArray(sharp.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          const yy = Math.max(0, Math.min(h - 1, y + dy));
          const xx = Math.max(0, Math.min(w - 1, x + dx));
          const idx = (yy * w + xx) * 4;
          sr += sharp[idx]; sg += sharp[idx + 1]; sb += sharp[idx + 2];
          cnt++;
        }
      }
      const out = (y * w + x) * 4;
      blurred[out] = sr / cnt;
      blurred[out + 1] = sg / cnt;
      blurred[out + 2] = sb / cnt;
      blurred[out + 3] = 255;
    }
  }
  const qBlur = analyzeFrameQuality(blurred, w, h, 2);
  assert.ok(qBlur.metrics.sharpnessScore < qSharp.metrics.sharpnessScore * 0.45);
});

test('stitchEquirectangularPanorama handles sensor drift, exposure shift, and reports accurate partial coverage', () => {
  const fw = 240;
  const fh = 180;
  const hfov = 70;
  const vfov = 54;

  // Render partial 3-frame horizontal strip with intentional gyro error on frames 1 & 2 and brighter frame 2
  const trueAngles = [
    { yaw: 0, pitch: 0, sensorYaw: 0, sensorPitch: 0, gain: 1.0 },
    { yaw: 24, pitch: 0, sensorYaw: 0, sensorPitch: 0, gain: 1.0 }, // Deliberately 0 sensorYaw (sensorless simulation!)
    { yaw: 48, pitch: 0, sensorYaw: 0, sensorPitch: 0, gain: 1.24 },
  ];

  const frames: DecodedStitchFrame[] = trueAngles.map((a, idx) => ({
    id: `f_${idx}`,
    slotId: `h_${idx}`,
    ring: 'horizon',
    width: fw,
    height: fh,
    rgba: renderSyntheticCameraFrame({
      width: fw,
      height: fh,
      yawDeg: a.yaw,
      pitchDeg: a.pitch,
      hfovDeg: hfov,
      brightnessGain: a.gain,
    }),
    sensorYawDeg: a.sensorYaw,
    sensorPitchDeg: a.sensorPitch,
    sensorRollDeg: 0,
    hfovDeg: hfov,
    vfovDeg: vfov,
  }));

  const res = stitchEquirectangularPanorama(frames, {
    outputWidth: 512,
    outputHeight: 256,
  });

  assert.equal(res.width, 512);
  assert.equal(res.height, 256);
  assert.equal(res.equirectRgba.length, 512 * 256 * 4);
  assert.equal(res.coverage.isComplete360, false, '3 partial frames must NOT claim 360 completion');
  assert.ok(res.coverage.missingSectors.length >= 4, 'Missing sectors must be reported');
  assert.ok(res.diagnostics.ransacInliers >= 16, `Expected RANSAC alignment across frames, got ${res.diagnostics.ransacInliers}`);
  assert.equal(res.diagnostics.exposureAdjusted, true, 'Brighter frame should trigger exposure adjustment');

  // Verify RANSAC recovered the pan offset (~48 deg) even though sensorYaw was 0!
  const lastPose = res.refinedFrames[2];
  assert.ok(
    angularDistanceSphericalDeg(lastPose.refinedYawDeg, lastPose.refinedPitchDeg, 48, 0) < 7,
    `Expected pose near yaw 48 deg, got ${lastPose.refinedYawDeg} deg`
  );
});

test('generateTargetSlots builds adaptive multi-ring coverage plan', () => {
  const slots = generateTargetSlots('living_room', 64);
  assert.ok(slots.some((s) => s.ring === 'horizon'));
  assert.ok(slots.some((s) => s.ring === 'upper'));
  assert.ok(slots.some((s) => s.ring === 'lower'));
  assert.ok(slots.some((s) => s.ring === 'zenith'));
  assert.ok(slots.some((s) => s.ring === 'nadir'));
});

test('rayToDistortedPixel projects front ray into image center and rejects behind-camera rays', () => {
  const center = rayToDistortedPixel([0, 0, 1], 320, 240, 68);
  assert.ok(center !== null);
  assert.ok(Math.abs(center.px - 160) < 0.01);
  assert.ok(Math.abs(center.py - 120) < 0.01);
  const behind = rayToDistortedPixel([0, 0, -1], 320, 240, 68);
  assert.equal(behind, null);
});

function makeCoverageFixture(isComplete360: boolean, coveragePercent: number) {
  return {
    coveragePercent,
    isComplete360,
    gridCols: 24,
    gridRows: 12,
    sectorMask: isComplete360 ? '1'.repeat(288) : '1'.repeat(144) + '0'.repeat(144),
    missingSectors: isComplete360
      ? []
      : [
          {
            ring: 'horizon' as const,
            yawDeg: 180,
            pitchDeg: 0,
            labelFa: 'پشت سر',
          },
        ],
    coveredHorizonPct: isComplete360 ? 96 : 50,
    coveredUpperPct: isComplete360 ? 90 : 40,
    coveredLowerPct: isComplete360 ? 90 : 40,
    hasZenith: isComplete360,
    hasNadir: isComplete360,
  };
}

test('analyzeFrameQuality detects duplicate view via dHash against existingHashes', () => {
  const w = 240;
  const h = 180;
  const frameA = renderSyntheticCameraFrame({ width: w, height: h, yawDeg: 35, pitchDeg: 5 });
  const first = analyzeFrameQuality(frameA, w, h, 2);
  assert.equal(first.metrics.passed, true);
  assert.ok(first.metrics.dHash && first.metrics.dHash.length === 16);

  const duplicate = analyzeFrameQuality(frameA, w, h, 2, undefined, [first.metrics.dHash!]);
  assert.equal(duplicate.metrics.isDuplicate, true);
  assert.equal(duplicate.metrics.passed, false);
});

test('normalizeVisionProject never auto-confirms partial scans and rebuildSuggestedNavigationGraph requires owner approval', () => {
  const proj = createDefaultVisionProject({
    id: 'v-nav-1',
    propertyType: 'apartment',
    title: 'تور تست',
  });

  // Mark front_door partial and living_room complete360
  const fd = proj.spaces[0];
  fd.confirmed = true;
  fd.nodes[0].panoramaBlobKey = 'fd:pano';
  fd.nodes[0].status = 'ready_partial';
  fd.nodes[0].coverage = makeCoverageFixture(false, 52);

  const norm = normalizeVisionProject(proj);
  assert.equal(norm.spaces[0].confirmed, false, 'Partial scan must NOT remain confirmed');

  const lr = norm.spaces.find((s) => s.preset === 'living_room')!;
  lr.nodes[0].panoramaBlobKey = 'lr:pano';
  lr.nodes[0].status = 'ready_360';
  lr.nodes[0].coverage = makeCoverageFixture(true, 92);

  // Suggested hotspots are not blindly owner-approved
  const suggested = rebuildSuggestedNavigationGraph(norm);
  assert.ok(suggested.length > 0);
  assert.ok(suggested.every((h) => h.approvedByOwner === false));

  // Public visitors receive 0 unapproved hotspots
  assert.equal(getVisitorHotspotsForNode({ ...norm, hotspots: suggested }, fd.nodes[0].id).length, 0);

  // Even after complete scan on front_door, confirmVerifiedSpaceLinks ONLY approves links between confirmed complete nodes
  norm.spaces[0].nodes[0].status = 'ready_360';
  norm.spaces[0].nodes[0].coverage = makeCoverageFixture(true, 94);
  norm.spaces[0].confirmed = true;
  lr.confirmed = true;
  const approvedLinks = confirmVerifiedSpaceLinks({ ...norm, hotspots: suggested });
  assert.ok(approvedLinks.some((h) => h.approvedByOwner === true));
  assert.ok(getVisitorHotspotsForNode({ ...norm, hotspots: approvedLinks }, fd.nodes[0].id).length > 0);
});

test('getPropertySpacePlan adapts per propertyType and evaluateWorkflowReadiness locks amenities until complete', () => {
  const landPlan = getPropertySpacePlan('land');
  assert.equal(landPlan.length, 3);
  assert.equal(landPlan[1].preset, 'site_overview');

  const landProj = createDefaultVisionProject({
    id: 'land-proj-1',
    propertyType: 'land',
    title: 'زمین صفائیه',
  });
  const initialReadiness = evaluateWorkflowReadiness(landProj);
  assert.equal(initialReadiness.canUnlockAmenities, false);

  // Complete both mandatory land spaces
  landProj.spaces[0].nodes[0].panoramaBlobKey = 'land:front';
  landProj.spaces[0].nodes[0].status = 'ready_360';
  landProj.spaces[0].nodes[0].coverage = makeCoverageFixture(true, 90);
  landProj.spaces[0].confirmed = true;

  landProj.spaces[1].nodes[0].panoramaBlobKey = 'land:center';
  landProj.spaces[1].nodes[0].status = 'ready_360';
  landProj.spaces[1].nodes[0].coverage = makeCoverageFixture(true, 91);
  landProj.spaces[1].confirmed = true;

  const readyReport = evaluateWorkflowReadiness(landProj);
  assert.equal(readyReport.canUnlockAmenities, true);
});

