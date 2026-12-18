import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdaptiveCapturePlan,
  estimateCameraFov,
  evaluateAlignment,
  evaluateSphericalCoverage,
  selectNextTargetSlot,
  shortestYawDelta,
} from './captureMath.ts';
import {
  analyzeEquirectangularRoomCv,
  analyzeRgbaFrameQuality,
  hammingDistanceHex,
} from './localCvAnalyzer.ts';

function makeSyntheticRgba(width: number, height: number, sharpPattern: boolean, brightness = 135): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const tex = sharpPattern
        ? ((x % 8 < 4 ? 28 : -28) + (y % 8 < 4 ? 20 : -20))
        : 0;
      const val = Math.max(0, Math.min(255, brightness + tex));
      buf[i] = val;
      buf[i + 1] = val;
      buf[i + 2] = val;
      buf[i + 3] = 255;
    }
  }
  return buf;
}

test('shortestYawDelta wraps cleanly across +-180 boundary', () => {
  assert.equal(Math.abs(shortestYawDelta(10, -170)), 180);
  assert.equal(shortestYawDelta(-170, 170), 20);
  assert.equal(shortestYawDelta(170, -170), -20);
  assert.equal(shortestYawDelta(45, 45), 0);
});

test('estimateCameraFov & buildAdaptiveCapturePlan produce 30-40% overlap rings', () => {
  const portrait = estimateCameraFov(1080, 1440);
  assert.ok(portrait.hfovDeg >= 48 && portrait.hfovDeg <= 68);
  assert.ok(portrait.vfovDeg > portrait.hfovDeg);

  const plan = buildAdaptiveCapturePlan({ hfovDeg: 60, vfovDeg: 50 });
  const horizonSlots = plan.filter((s) => s.ring === 'horizon');
  const upperSlots = plan.filter((s) => s.ring === 'upper');
  const lowerSlots = plan.filter((s) => s.ring === 'lower');

  assert.ok(horizonSlots.length >= 9, 'Horizon ring needs >=9 slots for 60° FOV overlap');
  assert.ok(upperSlots.length >= 6, 'Upper ring needs >=6 slots');
  assert.ok(lowerSlots.length >= 6, 'Lower ring needs >=6 slots');
  assert.ok(plan.some((s) => s.ring === 'zenith'));
  assert.ok(plan.some((s) => s.ring === 'nadir'));
});

test('evaluateAlignment + selectNextTargetSlot guide continuously toward uncaptured slots', () => {
  const plan = buildAdaptiveCapturePlan({ hfovDeg: 60, vfovDeg: 50 });
  const captured = new Set<string>(['h_0']);
  const next = selectNextTargetSlot({
    plan,
    capturedSlotIds: captured,
    currentYawDeg: 35,
    currentPitchDeg: 0,
    preferredRing: 'horizon',
  });
  assert.ok(next);
  assert.equal(next.slotId, 'h_1');

  const aligned = evaluateAlignment({
    slot: next,
    currentYawDeg: next.targetYawDeg,
    currentPitchDeg: next.targetPitchDeg,
    currentRollDeg: 2,
  });
  assert.equal(aligned.fullyAligned, true);

  const tilted = evaluateAlignment({
    slot: next,
    currentYawDeg: next.targetYawDeg,
    currentPitchDeg: next.targetPitchDeg,
    currentRollDeg: 24,
  });
  assert.equal(tilted.levelOk, false);
  assert.equal(tilted.fullyAligned, false);
});

test('analyzeRgbaFrameQuality distinguishes sharp well-lit frames from blurry/dark/shaky ones', () => {
  const sharp = makeSyntheticRgba(160, 120, true, 140);
  const resSharp = analyzeRgbaFrameQuality({
    rgba: sharp,
    width: 160,
    height: 120,
    angularVelocityDegPerSec: 3,
    rollDeg: 2,
  });
  assert.equal(resSharp.passed, true);
  assert.ok(resSharp.sharpnessScore > 30);

  const blurry = makeSyntheticRgba(160, 120, false, 140);
  const resBlurry = analyzeRgbaFrameQuality({
    rgba: blurry,
    width: 160,
    height: 120,
    angularVelocityDegPerSec: 4,
    rollDeg: 1,
  });
  assert.equal(resBlurry.passed, false);

  const shaky = analyzeRgbaFrameQuality({
    rgba: sharp,
    width: 160,
    height: 120,
    angularVelocityDegPerSec: 42,
    rollDeg: 2,
  });
  assert.equal(shaky.passed, false);
  assert.equal(hammingDistanceHex(resSharp.dHash, resSharp.dHash), 0);
});

test('evaluateSphericalCoverage detects incomplete required rings without faking readiness', () => {
  const plan = buildAdaptiveCapturePlan({ hfovDeg: 62, vfovDeg: 50 });
  const partialFrames = plan.slice(0, 3).map((s) => ({
    slotId: s.slotId,
    ring: s.ring,
    frameUrl: `/tours/p1/front_door/raw/${s.slotId}.jpg`,
    width: 1280,
    height: 960,
    yawDeg: s.targetYawDeg,
    pitchDeg: s.targetPitchDeg,
    rollDeg: 0,
    hfovDeg: 62,
    vfovDeg: 50,
    capturedAt: new Date().toISOString(),
    captureSource: 'mobile_sensor' as const,
    metrics: {
      sharpnessScore: 70,
      exposureScore: 80,
      meanLuma: 135,
      overexposedRatio: 0,
      underexposedRatio: 0,
      stabilityScore: 95,
      angularVelocityDegPerSec: 2,
      rollDeg: 1,
      dHash: `01020304050607${s.orderIndex.toString(16).padStart(2, '0')}`,
      passed: true,
      warnings: [],
    },
  }));

  const partialCov = evaluateSphericalCoverage({ plan, frames: partialFrames });
  assert.equal(partialCov.readyForStitching, false);
  assert.ok(partialCov.missingRequiredSlotIds.length > 5);
});

test('analyzeEquirectangularRoomCv detects doorway peaks and preserves pending approval state', () => {
  const w = 360;
  const h = 180;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 3;
      const inDoor = x >= 165 && x <= 195 && y >= 55 && y <= 135;
      rgb[i] = inDoor ? 42 : 230;
      rgb[i + 1] = inDoor ? 38 : 220;
      rgb[i + 2] = inDoor ? 35 : 206;
    }
  }

  const cv = analyzeEquirectangularRoomCv({
    rgb,
    width: w,
    height: h,
    declaredRoomId: 'front_door',
    declaredRoomType: 'entrance',
    existingRoomIds: ['front_door', 'entrance_hall'],
  });
  assert.equal(cv.detectedSceneType, 'entrance');
  assert.ok(cv.doorwayCandidates.length >= 1);
  assert.equal(cv.doorwayCandidates[0].status, 'pending');
});
