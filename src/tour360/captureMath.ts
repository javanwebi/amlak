import type {
  CaptureRingType,
  CaptureSlotPlan,
  CapturedFrameRecord,
} from './types.ts';

export const RING_LABELS: Record<CaptureRingType, string> = {
  horizon: 'حلقه افقی ۳۶۰°',
  upper: 'حلقه بالایی و بالای دیوارها',
  zenith: 'سقف (زنیت)',
  lower: 'حلقه پایینی و زمین',
  nadir: 'کف (زیر پا)',
};

/**
 * Signed shortest angular difference (target - current) in [-180, 180].
 * Positive means rotate right (clockwise), negative means rotate left (counter-clockwise).
 */
export function shortestYawDelta(targetYawDeg: number, currentYawDeg: number): number {
  let d = ((targetYawDeg - currentYawDeg + 180) % 360 + 360) % 360 - 180;
  if (d === -180) d = 180;
  return Math.round(d * 10) / 10;
}

export function normalizeCompassYaw(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let y = ((deg + 180) % 360 + 360) % 360 - 180;
  if (y === -180) y = 180;
  return Math.round(y * 10) / 10;
}

export function clampPitch(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return Math.max(-88, Math.min(88, Math.round(deg * 10) / 10));
}

/**
 * Estimates camera horizontal and vertical FOV from frame dimensions and aspect ratio
 * when hardware focal length metadata is unavailable.
 */
export function estimateCameraFov(width: number, height: number): {
  hfovDeg: number;
  vfovDeg: number;
} {
  if (!width || !height || width <= 0 || height <= 0) {
    return { hfovDeg: 64, vfovDeg: 48 };
  }
  const aspect = width / height;
  // Standard smartphone vertical portrait capture (~54-62° horizontal) vs landscape (~68-78°)
  if (aspect < 0.85) {
    // Portrait handheld mode (e.g. 9:16 or 3:4)
    const hfovDeg = Math.round(Math.max(48, Math.min(68, 58 * (aspect / 0.75))) * 10) / 10;
    const vfovDeg =
      Math.round(
        ((2 * Math.atan(Math.tan((hfovDeg * Math.PI) / 360) / aspect) * 180) / Math.PI) * 10
      ) / 10;
    return { hfovDeg, vfovDeg };
  }
  // Landscape / desktop webcam mode
  const hfovDeg = Math.round(Math.max(60, Math.min(86, 68 * Math.min(1.25, aspect / 1.333))) * 10) / 10;
  const vfovDeg =
    Math.round(
      ((2 * Math.atan(Math.tan((hfovDeg * Math.PI) / 360) / aspect) * 180) / Math.PI) * 10
    ) / 10;
  return { hfovDeg, vfovDeg };
}

/**
 * Generates an adaptive spherical capture sequence guaranteeing ~30-40% overlap
 * horizontally and vertically across full 360° surroundings, ceiling, and floor.
 */
export function buildAdaptiveCapturePlan(params: {
  hfovDeg?: number;
  vfovDeg?: number;
  compactMode?: boolean;
}): CaptureSlotPlan[] {
  const hfov = Math.max(45, Math.min(90, params.hfovDeg ?? 62));
  const vfov = Math.max(40, Math.min(85, params.vfovDeg ?? 50));

  // Target 35% overlap between consecutive horizontal slots -> step = hfov * 0.65
  const horizonStep = hfov * 0.64;
  const horizonCount = params.compactMode
    ? Math.max(8, Math.min(10, Math.ceil(360 / horizonStep)))
    : Math.max(8, Math.min(14, Math.ceil(360 / horizonStep)));

  const upperCount = Math.max(6, Math.ceil(horizonCount * 0.65));
  const lowerCount = Math.max(6, Math.ceil(horizonCount * 0.65));

  const upperPitch = Math.min(54, Math.round(vfov * 0.72));
  const lowerPitch = -Math.min(54, Math.round(vfov * 0.72));

  const yawTol = Math.round(Math.max(8, Math.min(18, hfov * 0.22)));
  const pitchTol = Math.round(Math.max(8, Math.min(16, vfov * 0.24)));

  const slots: CaptureSlotPlan[] = [];
  let order = 0;

  // 1. Horizon ring (mandatory 360°)
  for (let i = 0; i < horizonCount; i++) {
    const yaw = normalizeCompassYaw((i * 360) / horizonCount);
    slots.push({
      slotId: `h_${i}`,
      ring: 'horizon',
      ringLabel: RING_LABELS.horizon,
      targetYawDeg: yaw,
      targetPitchDeg: 0,
      yawToleranceDeg: yawTol,
      pitchToleranceDeg: pitchTol,
      required: true,
      orderIndex: order++,
    });
  }

  // 2. Upper ring (angled upward for ceilings & tall doorways)
  for (let i = 0; i < upperCount; i++) {
    const yaw = normalizeCompassYaw(((i + 0.5) * 360) / upperCount);
    slots.push({
      slotId: `u_${i}`,
      ring: 'upper',
      ringLabel: RING_LABELS.upper,
      targetYawDeg: yaw,
      targetPitchDeg: upperPitch,
      yawToleranceDeg: yawTol + 3,
      pitchToleranceDeg: pitchTol + 2,
      required: true,
      orderIndex: order++,
    });
  }

  // 3. Lower ring (angled downward for floor/threshold transitions)
  for (let i = 0; i < lowerCount; i++) {
    const yaw = normalizeCompassYaw(((i + 0.5) * 360) / lowerCount);
    slots.push({
      slotId: `l_${i}`,
      ring: 'lower',
      ringLabel: RING_LABELS.lower,
      targetYawDeg: yaw,
      targetPitchDeg: lowerPitch,
      yawToleranceDeg: yawTol + 3,
      pitchToleranceDeg: pitchTol + 2,
      required: true,
      orderIndex: order++,
    });
  }

  // 4. Zenith (ceiling overhead) & Nadir (floor patch)
  slots.push({
    slotId: 'z_0',
    ring: 'zenith',
    ringLabel: RING_LABELS.zenith,
    targetYawDeg: 0,
    targetPitchDeg: 78,
    yawToleranceDeg: 180,
    pitchToleranceDeg: 15,
    required: false,
    orderIndex: order++,
  });

  slots.push({
    slotId: 'n_0',
    ring: 'nadir',
    ringLabel: RING_LABELS.nadir,
    targetYawDeg: 0,
    targetPitchDeg: -78,
    yawToleranceDeg: 180,
    pitchToleranceDeg: 15,
    required: false,
    orderIndex: order++,
  });

  return slots;
}

/**
 * Finds the next recommended capture slot prioritizing the active ring,
 * then nearest uncaptured slot in yaw order so rotation is continuous and ergonomic.
 */
export function selectNextTargetSlot(params: {
  plan: CaptureSlotPlan[];
  capturedSlotIds: Set<string>;
  currentYawDeg: number;
  currentPitchDeg: number;
  preferredRing?: CaptureRingType;
}): CaptureSlotPlan | null {
  const { plan, capturedSlotIds, currentYawDeg, preferredRing } = params;
  const remaining = plan.filter((s) => !capturedSlotIds.has(s.slotId));
  if (remaining.length === 0) return null;

  const ringOrder: CaptureRingType[] = preferredRing
    ? [preferredRing, 'horizon', 'upper', 'lower', 'zenith', 'nadir']
    : ['horizon', 'upper', 'lower', 'zenith', 'nadir'];

  for (const ring of ringOrder) {
    const inRing = remaining.filter((s) => s.ring === ring);
    if (inRing.length > 0) {
      // Pick the uncaptured slot with smallest positive forward clockwise distance, or nearest overall
      let best = inRing[0];
      let bestCost = Infinity;
      for (const slot of inRing) {
        const delta = shortestYawDelta(slot.targetYawDeg, currentYawDeg);
        // Slightly prefer turning right continuously when magnitudes are comparable
        const cost = delta >= -8 ? Math.abs(delta) : 360 + Math.abs(delta);
        if (cost < bestCost) {
          bestCost = cost;
          best = slot;
        }
      }
      return best;
    }
  }
  return remaining[0];
}

/**
 * Checks whether the current handheld orientation aligns within the target slot tolerance
 * and level roll threshold.
 */
export function evaluateAlignment(params: {
  slot: CaptureSlotPlan;
  currentYawDeg: number;
  currentPitchDeg: number;
  currentRollDeg: number;
}): {
  yawDeltaDeg: number;
  pitchDeltaDeg: number;
  yawAligned: boolean;
  pitchAligned: boolean;
  levelOk: boolean;
  fullyAligned: boolean;
  guidanceText: string;
} {
  const { slot, currentYawDeg, currentPitchDeg, currentRollDeg } = params;
  const yawDeltaDeg = shortestYawDelta(slot.targetYawDeg, currentYawDeg);
  const pitchDeltaDeg = Math.round((slot.targetPitchDeg - currentPitchDeg) * 10) / 10;

  const yawAligned =
    slot.yawToleranceDeg >= 179 || Math.abs(yawDeltaDeg) <= slot.yawToleranceDeg;
  const pitchAligned = Math.abs(pitchDeltaDeg) <= slot.pitchToleranceDeg;
  const levelOk = Math.abs(currentRollDeg) <= 14;
  const fullyAligned = yawAligned && pitchAligned && levelOk;

  let guidanceText = 'هم‌تراز و آماده ثبت — ثابت نگه دارید';
  if (!levelOk) {
    guidanceText = currentRollDeg > 0 ? 'گوشی را کمی به چپ تراز کنید' : 'گوشی را کمی به راست تراز کنید';
  } else if (!pitchAligned) {
    guidanceText = pitchDeltaDeg > 0 ? 'دوربین را کمی بالاتر بگیرید' : 'دوربین را کمی پایین‌تر بگیرید';
  } else if (!yawAligned) {
    guidanceText = yawDeltaDeg > 0 ? 'گوشی را آرام به راست بچرخانید' : 'گوشی را آرام به چپ بچرخانید';
  }

  return {
    yawDeltaDeg,
    pitchDeltaDeg,
    yawAligned,
    pitchAligned,
    levelOk,
    fullyAligned,
    guidanceText,
  };
}

/**
 * Computes spherical panorama coverage statistics and identifies missing or low-quality slots
 * needing targeted recapture. Never fabricates missing coverage.
 */
export function evaluateSphericalCoverage(params: {
  plan: CaptureSlotPlan[];
  frames: CapturedFrameRecord[];
}): {
  coveragePercent: number;
  requiredCoveragePercent: number;
  horizonCovered: number;
  horizonTotal: number;
  upperCovered: number;
  upperTotal: number;
  lowerCovered: number;
  lowerTotal: number;
  missingRequiredSlotIds: string[];
  weakQualitySlotIds: string[];
  readyForStitching: boolean;
} {
  const frameBySlot = new Map(params.frames.map((f) => [f.slotId, f]));

  const requiredSlots = params.plan.filter((s) => s.required);
  const horizonSlots = params.plan.filter((s) => s.ring === 'horizon');
  const upperSlots = params.plan.filter((s) => s.ring === 'upper');
  const lowerSlots = params.plan.filter((s) => s.ring === 'lower');

  const capturedCount = params.plan.filter((s) => frameBySlot.has(s.slotId)).length;
  const requiredCaptured = requiredSlots.filter((s) => frameBySlot.has(s.slotId)).length;

  const missingRequiredSlotIds = requiredSlots
    .filter((s) => !frameBySlot.has(s.slotId))
    .map((s) => s.slotId);

  const weakQualitySlotIds = params.frames
    .filter((f) => !f.metrics.passed || f.metrics.sharpnessScore < 28)
    .map((f) => f.slotId);

  const coveragePercent =
    params.plan.length > 0 ? Math.round((capturedCount / params.plan.length) * 100) : 0;
  const requiredCoveragePercent =
    requiredSlots.length > 0 ? Math.round((requiredCaptured / requiredSlots.length) * 100) : 0;

  return {
    coveragePercent,
    requiredCoveragePercent,
    horizonCovered: horizonSlots.filter((s) => frameBySlot.has(s.slotId)).length,
    horizonTotal: horizonSlots.length,
    upperCovered: upperSlots.filter((s) => frameBySlot.has(s.slotId)).length,
    upperTotal: upperSlots.length,
    lowerCovered: lowerSlots.filter((s) => frameBySlot.has(s.slotId)).length,
    lowerTotal: lowerSlots.length,
    missingRequiredSlotIds,
    weakQualitySlotIds,
    // Allow stitching once all required rings (horizon + upper + lower) are captured or ≥85% of required slots
    readyForStitching:
      missingRequiredSlotIds.length === 0 ||
      (requiredCoveragePercent >= 85 &&
        horizonSlots.filter((s) => frameBySlot.has(s.slotId)).length >= Math.max(6, horizonSlots.length - 1)),
  };
}
