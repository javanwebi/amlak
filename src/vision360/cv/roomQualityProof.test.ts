import assert from 'node:assert/strict';
import test from 'node:test';
import { calibrateCameraFov } from '../capabilities';
import {
  eulerToRotMatrix,
  generateTargetSlots,
  rotationGeodesicAngleDeg,
  w3cOrientationToCameraPose,
} from './captureMath';
import {
  type SimulatedCapturePose,
  evaluatePanoramaAccuracyAgainstGroundTruth,
  poseToW3cDeviceOrientation,
  renderGroundTruthRoomEquirectangular,
  renderSimulatedPhoneFrame,
} from './roomSimulator';
import { stitchEquirectangularPanorama } from './sphericalStitcher';

function deterministicDrift(i: number, amp: number, freq: number): number {
  return Math.sin(i * freq + 0.7) * amp;
}

test('W3C DeviceOrientation SO(3) conversion eliminates beta=90° gimbal flip & roll corruption', () => {
  const testAngles = [
    { yaw: 0, pitch: 0, roll: 0 },
    { yaw: 90, pitch: 0, roll: 4.5 },
    { yaw: -135, pitch: 44, roll: -6.2 },
    { yaw: 45, pitch: 42, roll: 5.5 },
    { yaw: -60, pitch: -44, roll: 3.1 },
    { yaw: 165, pitch: 78, roll: -4.0 },
    { yaw: -20, pitch: -82, roll: 2.5 },
  ];

  // Zero at yaw 0 horizon
  const w3cZero = poseToW3cDeviceOrientation(0, 0, 0);
  const base = w3cOrientationToCameraPose({
    alphaDeg: w3cZero.alpha,
    betaDeg: w3cZero.beta,
    gammaDeg: w3cZero.gamma,
    screenAngleDeg: 0,
  });

  for (const ang of testAngles) {
    const w3c = poseToW3cDeviceOrientation(ang.yaw, ang.pitch, ang.roll);
    const recovered = w3cOrientationToCameraPose({
      alphaDeg: w3c.alpha,
      betaDeg: w3c.beta,
      gammaDeg: w3c.gamma,
      screenAngleDeg: 0,
      yawZeroWorldDeg: base.worldYawDeg,
    });
    const trueR = eulerToRotMatrix(ang.yaw, ang.pitch, ang.roll);
    const recR = eulerToRotMatrix(recovered.yawDeg, recovered.pitchDeg, recovered.rollDeg);
    const geoErr = rotationGeodesicAngleDeg(trueR, recR);
    assert.ok(
      geoErr < 0.5,
      `Expected geodesic pose error < 0.5° at (${ang.yaw}, ${ang.pitch}, ${ang.roll}), got ${geoErr.toFixed(3)}°`
    );
  }
});

test('Landscape smartphone realistic room scan reconstructs accurate seamless 360 panorama', () => {
  const cal = calibrateCameraFov({
    frameWidth: 640,
    frameHeight: 480,
    lens: { deviceId: 'sim-land', label: 'Wide 1x', kind: 'wide', estimatedZoomLabel: '1x', estimatedHfovDeg: 68 },
    persist: false,
  });

  const slots = generateTargetSlots('living_room', cal.hfovDeg, cal.vfovDeg);
  const w3cZero = poseToW3cDeviceOrientation(0, 0, 0);
  const zeroPose = w3cOrientationToCameraPose({
    alphaDeg: w3cZero.alpha,
    betaDeg: w3cZero.beta,
    gammaDeg: w3cZero.gamma,
  });

  const frames = slots.map((slot, idx) => {
    // Simulated user hand drift + parallax + auto-exposure drift
    const yawDrift = deterministicDrift(idx, 9.5, 1.9);
    const pitchDrift = deterministicDrift(idx, 5.5, 2.3);
    const rollDrift = deterministicDrift(idx, 4.2, 2.7);
    const trueYaw = slot.yawDeg + deterministicDrift(idx, 3.0, 1.3);
    const truePitch = Math.max(-85, Math.min(85, slot.pitchDeg + deterministicDrift(idx, 2.0, 1.7)));
    const trueRoll = deterministicDrift(idx, 2.5, 2.1);

    const w3c = poseToW3cDeviceOrientation(
      trueYaw + yawDrift,
      Math.max(-88, Math.min(88, truePitch + pitchDrift)),
      trueRoll + rollDrift
    );
    const sensorPose = w3cOrientationToCameraPose({
      alphaDeg: w3c.alpha,
      betaDeg: w3c.beta,
      gammaDeg: w3c.gamma,
      yawZeroWorldDeg: zeroPose.worldYawDeg,
    });

    const pose: SimulatedCapturePose = {
      id: `land_${slot.id}`,
      slotId: slot.id,
      ring: slot.ring,
      trueYawDeg: trueYaw,
      truePitchDeg: truePitch,
      trueRollDeg: trueRoll,
      sensorYawDeg: sensorPose.yawDeg,
      sensorPitchDeg: sensorPose.pitchDeg,
      sensorRollDeg: sensorPose.rollDeg,
      exposureScale: 1 + deterministicDrift(idx, 0.14, 1.4),
      handOffsetMeters: [
        deterministicDrift(idx, 0.025, 1.1),
        deterministicDrift(idx, 0.015, 1.5),
        deterministicDrift(idx, 0.025, 1.9),
      ],
    };

    return renderSimulatedPhoneFrame({
      pose,
      width: 640,
      height: 480,
      trueHfovDeg: cal.hfovDeg,
      reportedHfovDeg: cal.hfovDeg,
      reportedVfovDeg: cal.vfovDeg,
      lensK1: cal.k1,
      lensK2: cal.k2,
    });
  });

  const outW = 768;
  const outH = 384;
  const stitched = stitchEquirectangularPanorama(frames, {
    outputWidth: outW,
    outputHeight: outH,
    lensK1: cal.k1,
    lensK2: cal.k2,
  });

  const gt = renderGroundTruthRoomEquirectangular(outW, outH);
  const acc = evaluatePanoramaAccuracyAgainstGroundTruth(stitched.equirectRgba, gt, outW, outH);

  console.log(
    '[RoomQualityProof Landscape]',
    JSON.stringify({
      slots: slots.length,
      coveragePercent: stitched.coverage.coveragePercent,
      isComplete360: stitched.coverage.isComplete360,
      alignedFramesCount: stitched.diagnostics.alignedFramesCount,
      alignedFrameRatio: stitched.diagnostics.alignedFrameRatio,
      inliers: stitched.diagnostics.ransacInliers,
      meanReprojErrDeg: stitched.diagnostics.meanReprojectionErrorDeg,
      seamConsistency: stitched.diagnostics.seamConsistencyScore,
      qualityStatus: stitched.diagnostics.qualityStatus,
      mae: acc.mae,
      psnrDb: acc.psnrDb,
      blackHolePct: acc.blackHolePct,
    })
  );

  assert.equal(stitched.coverage.isComplete360, true);
  assert.equal(stitched.diagnostics.qualityStatus, 'verified');
  assert.ok((stitched.diagnostics.alignedFrameRatio ?? 0) >= 0.95);
  assert.ok(stitched.diagnostics.meanReprojectionErrorDeg <= 1.0);
  assert.ok((stitched.diagnostics.seamConsistencyScore ?? 0) >= 75);
  assert.ok(stitched.coverage.coveragePercent >= 99);
  assert.ok(acc.psnrDb >= 18, `Expected PSNR >= 18 dB, got ${acc.psnrDb}`);
  assert.ok(acc.blackHolePct <= 0.5, `Expected black holes <= 0.5%, got ${acc.blackHolePct}%`);
});

test('Portrait smartphone realistic room scan reconstructs accurate seamless 360 panorama', () => {
  const cal = calibrateCameraFov({
    frameWidth: 450,
    frameHeight: 600,
    lens: { deviceId: 'sim-port', label: 'Wide 1x', kind: 'wide', estimatedZoomLabel: '1x', estimatedHfovDeg: 68 },
    persist: false,
  });

  const slots = generateTargetSlots('living_room', cal.hfovDeg, cal.vfovDeg);
  const w3cZero = poseToW3cDeviceOrientation(0, 0, 0);
  const zeroPose = w3cOrientationToCameraPose({
    alphaDeg: w3cZero.alpha,
    betaDeg: w3cZero.beta,
    gammaDeg: w3cZero.gamma,
  });

  const frames = slots.map((slot, idx) => {
    const yawDrift = deterministicDrift(idx, 8.0, 2.1);
    const pitchDrift = deterministicDrift(idx, 4.5, 1.7);
    const rollDrift = deterministicDrift(idx, 3.8, 2.5);
    const trueYaw = slot.yawDeg + deterministicDrift(idx, 2.5, 1.4);
    const truePitch = Math.max(-85, Math.min(85, slot.pitchDeg + deterministicDrift(idx, 1.8, 1.6)));
    const trueRoll = deterministicDrift(idx, 2.0, 2.2);

    const w3c = poseToW3cDeviceOrientation(
      trueYaw + yawDrift,
      Math.max(-88, Math.min(88, truePitch + pitchDrift)),
      trueRoll + rollDrift
    );
    const sensorPose = w3cOrientationToCameraPose({
      alphaDeg: w3c.alpha,
      betaDeg: w3c.beta,
      gammaDeg: w3c.gamma,
      yawZeroWorldDeg: zeroPose.worldYawDeg,
    });

    return renderSimulatedPhoneFrame({
      pose: {
        id: `port_${slot.id}`,
        slotId: slot.id,
        ring: slot.ring,
        trueYawDeg: trueYaw,
        truePitchDeg: truePitch,
        trueRollDeg: trueRoll,
        sensorYawDeg: sensorPose.yawDeg,
        sensorPitchDeg: sensorPose.pitchDeg,
        sensorRollDeg: sensorPose.rollDeg,
        exposureScale: 1 + deterministicDrift(idx, 0.12, 1.3),
        handOffsetMeters: [
          deterministicDrift(idx, 0.02, 1.2),
          deterministicDrift(idx, 0.015, 1.8),
          deterministicDrift(idx, 0.02, 1.6),
        ],
      },
      width: 450,
      height: 600,
      trueHfovDeg: cal.hfovDeg,
      reportedHfovDeg: cal.hfovDeg,
      reportedVfovDeg: cal.vfovDeg,
      lensK1: cal.k1,
      lensK2: cal.k2,
    });
  });

  const outW = 768;
  const outH = 384;
  const stitched = stitchEquirectangularPanorama(frames, {
    outputWidth: outW,
    outputHeight: outH,
    lensK1: cal.k1,
    lensK2: cal.k2,
  });

  const gt = renderGroundTruthRoomEquirectangular(outW, outH);
  const acc = evaluatePanoramaAccuracyAgainstGroundTruth(stitched.equirectRgba, gt, outW, outH);

  console.log(
    '[RoomQualityProof Portrait]',
    JSON.stringify({
      calHfov: cal.hfovDeg,
      calVfov: cal.vfovDeg,
      slots: slots.length,
      coveragePercent: stitched.coverage.coveragePercent,
      isComplete360: stitched.coverage.isComplete360,
      alignedFramesCount: stitched.diagnostics.alignedFramesCount,
      alignedFrameRatio: stitched.diagnostics.alignedFrameRatio,
      inliers: stitched.diagnostics.ransacInliers,
      seamConsistency: stitched.diagnostics.seamConsistencyScore,
      qualityStatus: stitched.diagnostics.qualityStatus,
      mae: acc.mae,
      psnrDb: acc.psnrDb,
      blackHolePct: acc.blackHolePct,
    })
  );

  assert.equal(stitched.coverage.isComplete360, true);
  assert.equal(stitched.diagnostics.qualityStatus, 'verified');
  assert.ok((stitched.diagnostics.alignedFrameRatio ?? 0) >= 0.88);
  assert.ok(stitched.coverage.coveragePercent >= 94);
  assert.ok(acc.psnrDb >= 18.5, `Expected Portrait PSNR >= 18.5 dB, got ${acc.psnrDb}`);
  assert.ok(acc.blackHolePct <= 3.0, `Expected black holes <= 3.0%, got ${acc.blackHolePct}%`);
});

test('Quality gate strictly rejects defective 6-shot non-overlapping or unaligned captures', () => {
  const cal = calibrateCameraFov({
    frameWidth: 450,
    frameHeight: 600,
    lens: { deviceId: 'sim-bad', label: 'Wide 1x', kind: 'wide', estimatedZoomLabel: '1x', estimatedHfovDeg: 68 },
    persist: false,
  });

  // 6 non-overlapping portrait shots (0, 90, 180, -90, +78, -78)
  const sparseDirs = [
    { id: 'front', yaw: 0, pitch: 0, ring: 'horizon' as const },
    { id: 'right', yaw: 90, pitch: 0, ring: 'horizon' as const },
    { id: 'back', yaw: 180, pitch: 0, ring: 'horizon' as const },
    { id: 'left', yaw: -90, pitch: 0, ring: 'horizon' as const },
    { id: 'ceil', yaw: 0, pitch: 78, ring: 'zenith' as const },
    { id: 'floor', yaw: 0, pitch: -78, ring: 'nadir' as const },
  ];

  const sparseFrames = sparseDirs.map((d) =>
    renderSimulatedPhoneFrame({
      pose: {
        id: d.id,
        slotId: d.id,
        ring: d.ring,
        trueYawDeg: d.yaw,
        truePitchDeg: d.pitch,
        trueRollDeg: 0,
        sensorYawDeg: d.yaw,
        sensorPitchDeg: d.pitch,
        sensorRollDeg: 0,
      },
      width: 450,
      height: 600,
      trueHfovDeg: cal.hfovDeg,
      reportedHfovDeg: cal.hfovDeg,
      reportedVfovDeg: cal.vfovDeg,
    })
  );

  const sparseResult = stitchEquirectangularPanorama(sparseFrames, {
    outputWidth: 512,
    outputHeight: 256,
  });

  assert.equal(sparseResult.coverage.isComplete360, false);
  assert.notEqual(sparseResult.diagnostics.qualityStatus, 'verified');
  assert.ok((sparseResult.diagnostics.qualityIssuesFa?.length ?? 0) > 0);
});
