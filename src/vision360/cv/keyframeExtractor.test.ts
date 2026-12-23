import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWalkthroughManifestPayload,
  computeCalibratedIntrinsics,
  evaluateWalkthroughFrame,
  summarizeWalkthroughQuality,
  type ExtractedKeyframeRecord,
} from './keyframeExtractor';
import { extractFeaturesFromRgba } from './featureVision';

function makeRoomPatternRgba(width: number, height: number, shiftPx: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const sx = x + shiftPx;
      // Rich room-like high-contrast rectangles, frames & vertical trim so FAST/BRIEF locks reliably
      const wall = 175 + Math.round(18 * Math.sin(sx * 0.04) * Math.cos(y * 0.05));
      let v = wall;
      if ((sx > 40 && sx < 95 && y > 30 && y < 120) || (sx > 140 && sx < 195 && y > 25 && y < 110)) {
        v = ((sx + y) % 14 < 7) ? 45 : 225;
      }
      if (Math.abs(sx - 120) < 3 || Math.abs(y - 135) < 3) {
        v = 30;
      }
      rgba[idx] = v;
      rgba[idx + 1] = Math.max(0, v - 10);
      rgba[idx + 2] = Math.max(0, v - 22);
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

test('computeCalibratedIntrinsics derives valid OPENCV fx, fy, cx, cy from portrait/landscape FOV', () => {
  const portrait = computeCalibratedIntrinsics({
    width: 720,
    height: 1280,
    hfovDeg: 52,
    vfovDeg: 80,
  });
  assert.equal(portrait.model, 'OPENCV');
  assert.equal(portrait.cx, 360);
  assert.equal(portrait.cy, 640);
  assert.ok(portrait.fx > 700 && portrait.fx < 760);
  assert.ok(portrait.fy > 750 && portrait.fy < 780);
});

test('evaluateWalkthroughFrame rejects blurry frames, skips duplicates, and accepts shifted overlapping frames', () => {
  const W = 240;
  const H = 180;
  const imgA = makeRoomPatternRgba(W, H, 0);

  // 1. Initial frame accepted
  const res1 = evaluateWalkthroughFrame({
    rgba: imgA,
    width: W,
    height: H,
    timestampMs: 0,
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    hfovDeg: 68,
    vfovDeg: 54,
    angularVelocityDegPerSec: 8,
    spaceId: 'front_door',
    spaceName: 'درب ورودی',
    spacePreset: 'front_door',
    previousKeyframe: null,
  });
  assert.equal(res1.accepted, true);
  assert.equal(res1.reasonCode, 'accepted_initial');
  assert.ok(res1.features);

  const prevCtx = {
    timestampMs: 0,
    yawDeg: 0,
    pitchDeg: 0,
    estimatedPositionMeters: res1.estimatedPositionMeters,
    spaceId: 'front_door',
    dHash: res1.dHash,
    features: res1.features || extractFeaturesFromRgba(imgA, W, H, 90),
  };

  // 2. Identical stationary frame is rejected as redundant stillness
  const resStill = evaluateWalkthroughFrame({
    rgba: imgA,
    width: W,
    height: H,
    timestampMs: 400,
    yawDeg: 0.5,
    pitchDeg: 0,
    rollDeg: 0,
    hfovDeg: 68,
    vfovDeg: 54,
    angularVelocityDegPerSec: 2,
    spaceId: 'front_door',
    spaceName: 'درب ورودی',
    spacePreset: 'front_door',
    previousKeyframe: prevCtx,
  });
  assert.equal(resStill.accepted, false);
  assert.equal(resStill.reasonCode, 'rejected_redundant_stillness');

  // 3. Fast motion blur rejected
  const resFast = evaluateWalkthroughFrame({
    rgba: imgA,
    width: W,
    height: H,
    timestampMs: 700,
    yawDeg: 18,
    pitchDeg: 0,
    rollDeg: 0,
    hfovDeg: 68,
    vfovDeg: 54,
    angularVelocityDegPerSec: 85,
    spaceId: 'front_door',
    spaceName: 'درب ورودی',
    spacePreset: 'front_door',
    previousKeyframe: prevCtx,
  });
  assert.equal(resFast.accepted, false);
  assert.equal(resFast.reasonCode, 'rejected_blurry');

  // 4. Moved camera frame (~38px shift => healthy overlap ~55-75%) is accepted
  const imgShifted = makeRoomPatternRgba(W, H, 38);
  const resMoved = evaluateWalkthroughFrame({
    rgba: imgShifted,
    width: W,
    height: H,
    timestampMs: 1100,
    yawDeg: 15,
    pitchDeg: 0,
    rollDeg: 0,
    hfovDeg: 68,
    vfovDeg: 54,
    angularVelocityDegPerSec: 14,
    spaceId: 'front_door',
    spaceName: 'درب ورودی',
    spacePreset: 'front_door',
    previousKeyframe: prevCtx,
  });
  assert.equal(resMoved.accepted, true);
  assert.equal(resMoved.reasonCode, 'accepted_motion_overlap');
  assert.ok(resMoved.overlapWithPrevPct >= 30 && resMoved.overlapWithPrevPct <= 85);

  // 5. Space transition always records a doorway transition keyframe
  const resDoor = evaluateWalkthroughFrame({
    rgba: imgShifted,
    width: W,
    height: H,
    timestampMs: 1600,
    yawDeg: 18,
    pitchDeg: 0,
    rollDeg: 0,
    hfovDeg: 68,
    vfovDeg: 54,
    angularVelocityDegPerSec: 10,
    spaceId: 'entrance_hall',
    spaceName: 'هال ورودی',
    spacePreset: 'hallway',
    previousKeyframe: prevCtx,
  });
  assert.equal(resDoor.accepted, true);
  assert.equal(resDoor.reasonCode, 'accepted_space_transition');
});

test('summarizeWalkthroughQuality strictly flags sparse or zero-parallax scans', () => {
  const sparse = summarizeWalkthroughQuality([
    {
      id: 'k1',
      index: 0,
      fileName: 'kf_0001.jpg',
      timestampMs: 0,
      spaceId: 'front_door',
      spaceName: 'درب ورودی',
      spacePreset: 'front_door',
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      estimatedPositionMeters: [0, 0, 0],
      sharpnessScore: 55,
      lumaMean: 120,
      keypointCount: 40,
      overlapWithPrevPct: 100,
      parallaxNorm: 0.2,
      matchedPairsWithPrev: 25,
      dHash: '0123456789abcdef',
      width: 640,
      height: 480,
    },
  ]);
  assert.equal(sparse.readyForColmap3dgs, false);
  assert.ok(sparse.issuesFa.length > 0);

  const goodFrames: ExtractedKeyframeRecord[] = Array.from({ length: 22 }, (_, i) => ({
    id: `k${i}`,
    index: i,
    fileName: `kf_${String(i + 1).padStart(4, '0')}.jpg`,
    timestampMs: i * 500,
    spaceId: i < 8 ? 'front_door' : i < 15 ? 'entrance_hall' : 'living_room',
    spaceName: i < 8 ? 'درب ورودی' : i < 15 ? 'هال ورودی' : 'پذیرایی',
    spacePreset: i < 8 ? 'front_door' : i < 15 ? 'hallway' : 'living_room',
    yawDeg: i * 12,
    pitchDeg: 0,
    rollDeg: 0,
    estimatedPositionMeters: [i * 0.14, 0, -i * 0.18],
    sharpnessScore: 52,
    lumaMean: 128,
    keypointCount: 48,
    overlapWithPrevPct: 62,
    parallaxNorm: 0.18,
    matchedPairsWithPrev: 22,
    dHash: '0123456789abcdef',
    width: 1280,
    height: 720,
  }));
  const goodSummary = summarizeWalkthroughQuality(goodFrames);
  assert.equal(goodSummary.readyForColmap3dgs, true);
  assert.equal(goodSummary.spacesVisited, 3);
  assert.ok(goodSummary.estimatedPathMeters > 3);

  const manifest = buildWalkthroughManifestPayload({
    propertyId: 'prop_1',
    projectTitle: 'آپارتمان صفائیه',
    intrinsics: computeCalibratedIntrinsics({ width: 1280, height: 720, hfovDeg: 70, vfovDeg: 43 }),
    keyframes: goodFrames,
    quality: goodSummary,
  });
  assert.equal((manifest.frames as unknown[]).length, 22);
});
