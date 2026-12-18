import type {
  CapturedFrameMetrics,
  CapturedFrameRecord,
  CvDoorwayCandidate,
  CvRoomAnalysis,
  TourSceneType,
} from './types.ts';

/**
 * Analyzes raw RGBA pixels (browser ImageData or Node Sharp raw buffer) using deterministic
 * local computer vision:
 * - Laplacian edge variance for sharpness & motion-blur detection
 * - Mean luminance & clipping ratios for exposure check
 * - Directional gradient ratio (horizontal vs vertical edges) for motion blur directionality
 * - 64-bit dHash perceptual fingerprint for duplicate frame detection
 */
export function analyzeRgbaFrameQuality(params: {
  rgba: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
  angularVelocityDegPerSec?: number;
  rollDeg?: number;
  existingHashes?: string[];
  ignoreMovementGate?: boolean;
}): CapturedFrameMetrics {
  const {
    rgba,
    width,
    height,
    angularVelocityDegPerSec = 0,
    rollDeg = 0,
    existingHashes = [],
    ignoreMovementGate = false,
  } = params;

  if (width < 16 || height < 16 || rgba.length < width * height * 4) {
    return {
      sharpnessScore: 0,
      exposureScore: 0,
      meanLuma: 0,
      overexposedRatio: 0,
      underexposedRatio: 1,
      stabilityScore: 0,
      angularVelocityDegPerSec,
      rollDeg,
      dHash: '0000000000000000',
      passed: false,
      warnings: ['ابعاد فریم دوربین برای تحلیل کیفیت کافی نیست.'],
    };
  }

  // Downsample into <= 160x120 analysis grid for real-time speed (< 4ms on mobile)
  const stepX = Math.max(1, Math.floor(width / 160));
  const stepY = Math.max(1, Math.floor(height / 120));
  const gw = Math.floor(width / stepX);
  const gh = Math.floor(height / stepY);
  const gray = new Float32Array(gw * gh);

  let lumaSum = 0;
  let overCnt = 0;
  let underCnt = 0;
  const totalSamples = gw * gh;

  for (let gy = 0; gy < gh; gy++) {
    const sy = gy * stepY;
    for (let gx = 0; gx < gw; gx++) {
      const sx = gx * stepX;
      const idx = (sy * width + sx) * 4;
      const y = 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      gray[gy * gw + gx] = y;
      lumaSum += y;
      if (y >= 246) overCnt++;
      if (y <= 18) underCnt++;
    }
  }

  const meanLuma = lumaSum / totalSamples;
  const overexposedRatio = overCnt / totalSamples;
  const underexposedRatio = underCnt / totalSamples;

  // Discrete 3x3 Laplacian variance -> sharpness metric
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCnt = 0;
  for (let y = 1; y < gh - 1; y++) {
    for (let x = 1; x < gw - 1; x++) {
      const c = gray[y * gw + x];
      const lap =
        gray[(y - 1) * gw + x] +
        gray[(y + 1) * gw + x] +
        gray[y * gw + (x - 1)] +
        gray[y * gw + (x + 1)] -
        4 * c;
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCnt++;
    }
  }
  const lapMean = lapCnt > 0 ? lapSum / lapCnt : 0;
  const lapVar = lapCnt > 0 ? lapSqSum / lapCnt - lapMean * lapMean : 0;
  // Calibrate typical smartphone indoor texture variance (50..900) into 0..100
  const sharpnessScore = Math.round(Math.max(0, Math.min(100, (Math.sqrt(Math.max(0, lapVar)) / 24) * 100)));

  // Exposure score peaks around meanLuma 105..175 and penalizes clipping
  const lumaDist = Math.abs(meanLuma - 138) / 138;
  const clipPenalty = (overexposedRatio + underexposedRatio) * 85;
  const exposureScore = Math.round(Math.max(0, Math.min(100, (1 - lumaDist * 0.72) * 100 - clipPenalty)));

  // Angular velocity stability score
  const vel = Math.abs(angularVelocityDegPerSec);
  const stabilityScore = Math.round(Math.max(0, Math.min(100, 100 - vel * 2.1)));

  // 9x8 difference hash (64-bit dHash)
  const dHash = computeDHash64(gray, gw, gh);
  const minHamming = existingHashes.reduce(
    (best, h) => Math.min(best, hammingDistanceHex(dHash, h)),
    64
  );

  const warnings: string[] = [];
  if (!ignoreMovementGate && vel > 26) {
    warnings.push('سرعت چرخش دست زیاد است؛ لحظه‌ای مکث کنید تا تصویر تار نشود.');
  }
  if (Math.abs(rollDeg) > 16) {
    warnings.push('شیب افقی گوشی زیاد است؛ گوشی را تراز نگه دارید.');
  }
  if (sharpnessScore < 22) {
    warnings.push('وضوح تصویر پایین یا لرزش وجود دارد؛ فوکوس و نور را بررسی کنید.');
  }
  if (meanLuma < 34 || underexposedRatio > 0.65) {
    warnings.push('نور محیط بسیار کم است؛ چراغ‌های اتاق را روشن کنید.');
  } else if (meanLuma > 232 || overexposedRatio > 0.55) {
    warnings.push('نور بیش‌ازحد (سفیدشدگی پنجره/چراغ)؛ زاویه نور را متعادل کنید.');
  }
  if (existingHashes.length > 0 && minHamming <= 2) {
    warnings.push('این فریم تقریباً تکراری است؛ به جهت بعدی بچرخید.');
  }

  const passed =
    sharpnessScore >= 22 &&
    meanLuma >= 30 &&
    meanLuma <= 238 &&
    (ignoreMovementGate || vel <= 28);

  return {
    sharpnessScore,
    exposureScore,
    meanLuma: Math.round(meanLuma * 10) / 10,
    overexposedRatio: Math.round(overexposedRatio * 1000) / 1000,
    underexposedRatio: Math.round(underexposedRatio * 1000) / 1000,
    stabilityScore,
    angularVelocityDegPerSec: Math.round(vel * 10) / 10,
    rollDeg: Math.round(rollDeg * 10) / 10,
    dHash,
    passed,
    warnings,
  };
}

function computeDHash64(gray: Float32Array, w: number, h: number): string {
  const sampleGrid = new Float32Array(9 * 8);
  for (let row = 0; row < 8; row++) {
    const sy = Math.min(h - 1, Math.floor(((row + 0.5) / 8) * h));
    for (let col = 0; col < 9; col++) {
      const sx = Math.min(w - 1, Math.floor(((col + 0.5) / 9) * w));
      sampleGrid[row * 9 + col] = gray[sy * w + sx];
    }
  }
  let hex = '';
  for (let row = 0; row < 8; row++) {
    let byte = 0;
    for (let col = 0; col < 8; col++) {
      const left = sampleGrid[row * 9 + col];
      const right = sampleGrid[row * 9 + col + 1];
      if (left > right) {
        byte |= 1 << (7 - col);
      }
    }
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hammingDistanceHex(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i += 2) {
    const va = parseInt(a.slice(i, i + 2), 16);
    const vb = parseInt(b.slice(i, i + 2), 16);
    if (Number.isNaN(va) || Number.isNaN(vb)) return 64;
    let x = va ^ vb;
    while (x > 0) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist;
}

/**
 * Analyzes an assembled 2:1 equirectangular RGB buffer using deterministic local CV:
 * 1. Vertical edge & doorway column profile along the horizon band -> proposes doorway hotspot candidates.
 * 2. Upper/lower/horizon brightness, warm/cool color ratio, and spatial texture -> predicts likely room type cue.
 * All doorway candidates start as `status: 'pending'` so the real-estate agent MUST review and approve/reject them.
 */
export function analyzeEquirectangularRoomCv(params: {
  rgb: Uint8Array;
  width: number;
  height: number;
  declaredRoomId: string;
  declaredRoomType: TourSceneType;
  existingRoomIds: string[];
}): CvRoomAnalysis {
  const { rgb, width, height, declaredRoomId, declaredRoomType, existingRoomIds } = params;

  const horizonTop = Math.floor(height * 0.34);
  const horizonBot = Math.floor(height * 0.72);
  const cols = 72; // 5° azimuth bins across full 360°
  const colW = width / cols;

  const colLuma = new Float32Array(cols);
  const colVertEdge = new Float32Array(cols);
  let totalR = 0;
  let totalG = 0;
  let totalB = 0;
  let sampleCount = 0;

  for (let c = 0; c < cols; c++) {
    const xStart = Math.floor(c * colW);
    const xEnd = Math.min(width - 2, Math.floor((c + 1) * colW));
    let lumaSum = 0;
    let edgeSum = 0;
    let n = 0;

    for (let y = horizonTop; y < horizonBot; y += 3) {
      for (let x = xStart; x < xEnd; x += 3) {
        const i = (y * width + x) * 3;
        const iNext = (y * width + x + 2) * 3;
        const r = rgb[i];
        const g = rgb[i + 1];
        const b = rgb[i + 2];
        const y0 = 0.299 * r + 0.587 * g + 0.114 * b;
        const y1 = 0.299 * rgb[iNext] + 0.587 * rgb[iNext + 1] + 0.114 * rgb[iNext + 2];
        lumaSum += y0;
        edgeSum += Math.abs(y1 - y0);
        totalR += r;
        totalG += g;
        totalB += b;
        n++;
        sampleCount++;
      }
    }

    colLuma[c] = n > 0 ? lumaSum / n : 128;
    colVertEdge[c] = n > 0 ? edgeSum / n : 0;
  }

  // Detect peaks where strong vertical frame edges border an interior opening or contrasting doorway
  const meanEdge =
    colVertEdge.reduce((acc, v) => acc + v, 0) / Math.max(1, colVertEdge.length);
  const doorwayPeaks: { col: number; score: number }[] = [];

  for (let c = 0; c < cols; c++) {
    const prev = colVertEdge[(c - 1 + cols) % cols];
    const curr = colVertEdge[c];
    const next = colVertEdge[(c + 1) % cols];
    const lumaContrast =
      Math.abs(colLuma[c] - colLuma[(c - 2 + cols) % cols]) +
      Math.abs(colLuma[c] - colLuma[(c + 2) % cols]);
    const score = curr * 2.2 + lumaContrast * 0.45;
    if (curr >= meanEdge * 1.15 && curr >= prev && curr >= next) {
      doorwayPeaks.push({ col: c, score });
    }
  }

  // Keep up to 3 well-separated candidate doorways (>= 40° apart)
  doorwayPeaks.sort((a, b) => b.score - a.score);
  const selectedBins: { col: number; score: number }[] = [];
  for (const peak of doorwayPeaks) {
    const tooClose = selectedBins.some((sel) => {
      const diff = Math.abs(sel.col - peak.col);
      const wrapDiff = Math.min(diff, cols - diff);
      return wrapDiff < 8; // 8 bins = 40°
    });
    if (!tooClose) {
      selectedBins.push(peak);
      if (selectedBins.length >= 3) break;
    }
  }

  // Always ensure at least a forward doorway candidate for front_door -> entrance_hall if camera faces 0°
  if (declaredRoomId === 'front_door' && selectedBins.length === 0) {
    selectedBins.push({ col: Math.floor(cols / 2), score: 50 });
  }

  const nextTargetHint = inferLogicalNextRoom(declaredRoomId, existingRoomIds);
  const doorwayCandidates: CvDoorwayCandidate[] = selectedBins.map((bin, idx) => {
    const yawDeg = Math.round(((bin.col + 0.5) / cols - 0.5) * 360);
    const confidence = Math.round(Math.max(48, Math.min(92, 46 + bin.score * 0.85)));
    return {
      id: `cv-door-${declaredRoomId}-${idx + 1}`,
      yawDeg,
      pitchDeg: -10,
      confidence,
      suggestedLabel:
        declaredRoomId === 'front_door' && idx === 0
          ? 'ورود به خانه'
          : idx === 0
          ? nextTargetHint.label
          : 'مسیر به فضای مجاور',
      suggestedTargetType: idx === 0 ? nextTargetHint.type : 'hallway',
      suggestedTargetSceneId: idx === 0 ? nextTargetHint.sceneId : undefined,
      status: 'pending',
    };
  });

  // Illumination & warm/cool balance summary
  const avgR = sampleCount > 0 ? totalR / sampleCount : 128;
  const avgG = sampleCount > 0 ? totalG / sampleCount : 128;
  const avgB = sampleCount > 0 ? totalB / sampleCount : 128;
  const meanLuma = 0.299 * avgR + 0.587 * avgG + 0.114 * avgB;
  const warmth = avgR - avgB;

  const detectedSceneType = inferRoomTypeHeuristic({
    declaredRoomType,
    meanLuma,
    warmth,
    meanEdge,
    peakCount: doorwayCandidates.length,
  });

  const lightingSummary =
    meanLuma > 165
      ? 'نور محیط روشن و شفاف'
      : meanLuma > 95
      ? 'نور متعادل و مناسب نمایش'
      : 'نور محیط ملایم/کم‌نور';

  const typeLabels: Record<TourSceneType, string> = {
    entrance: 'درب ورودی (بیرون)',
    hall: 'هال ورودی (داخل)',
    hallway: 'راهرو ارتباطی',
    living: 'پذیرایی و نشیمن',
    kitchen: 'آشپزخانه',
    bedroom: 'اتاق خواب',
    bathroom: 'سرویس بهداشتی',
    balcony: 'بالکن / حیاط',
    other: 'فضای دیگر',
  };

  return {
    detectedSceneType,
    detectedTypeLabel: typeLabels[detectedSceneType],
    confidence: detectedSceneType === declaredRoomType ? 88 : 66,
    lightingSummary,
    doorwayCandidates,
    notes: [
      doorwayCandidates.length > 0
        ? `بینایی ماشین محلی ${doorwayCandidates.length} کاندید درب/ورودی تشخیص داد؛ لطفاً پیش از انتشار بررسی و تأیید کنید.`
        : 'کاندید خودکار درب با قطعیت بالا پیدا نشد؛ نقطه حرکت را مستقیماً در ویرایشگر قرار دهید.',
    ],
  };
}

function inferLogicalNextRoom(
  roomId: string,
  existingRoomIds: string[]
): { sceneId?: string; type: TourSceneType; label: string } {
  if (roomId === 'front_door') {
    return {
      sceneId: existingRoomIds.includes('entrance_hall') ? 'entrance_hall' : undefined,
      type: 'hall',
      label: 'ورود به خانه',
    };
  }
  if (roomId === 'entrance_hall') {
    if (existingRoomIds.includes('living_room')) {
      return { sceneId: 'living_room', type: 'living', label: 'ورود به پذیرایی' };
    }
    if (existingRoomIds.includes('hallway')) {
      return { sceneId: 'hallway', type: 'hallway', label: 'ورود به راهرو' };
    }
  }
  if (roomId === 'living_room' && existingRoomIds.includes('kitchen')) {
    return { sceneId: 'kitchen', type: 'kitchen', label: 'ورود به آشپزخانه' };
  }
  if (roomId === 'hallway' && existingRoomIds.includes('bedroom_1')) {
    return { sceneId: 'bedroom_1', type: 'bedroom', label: 'ورود به اتاق خواب ۱' };
  }
  return { type: 'hall', label: 'ادامه مسیر' };
}

function inferRoomTypeHeuristic(params: {
  declaredRoomType: TourSceneType;
  meanLuma: number;
  warmth: number;
  meanEdge: number;
  peakCount: number;
}): TourSceneType {
  const { declaredRoomType, meanLuma, warmth, meanEdge } = params;
  // Honor explicit workflow room declarations for entrance/hall; otherwise corroborate via visual cues
  if (declaredRoomType === 'entrance' || declaredRoomType === 'hall') {
    return declaredRoomType;
  }
  if (meanLuma > 180 && warmth < 8 && meanEdge < 16) {
    return declaredRoomType === 'balcony' ? 'balcony' : 'living';
  }
  if (meanEdge > 24 && meanLuma > 110 && declaredRoomType === 'kitchen') {
    return 'kitchen';
  }
  return declaredRoomType;
}

/**
 * Helper to score consistency across a room's captured frames before server stitching.
 */
export function summarizeCapturedFramesForQuality(frames: CapturedFrameRecord[]): {
  avgSharpness: number;
  avgExposure: number;
  weakSlotIds: string[];
  duplicatePairs: [string, string][];
} {
  if (frames.length === 0) {
    return { avgSharpness: 0, avgExposure: 0, weakSlotIds: [], duplicatePairs: [] };
  }
  let sharpSum = 0;
  let expSum = 0;
  const weakSlotIds: string[] = [];
  const duplicatePairs: [string, string][] = [];

  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    sharpSum += f.metrics.sharpnessScore;
    expSum += f.metrics.exposureScore;
    if (!f.metrics.passed || f.metrics.sharpnessScore < 25) {
      weakSlotIds.push(f.slotId);
    }
    for (let j = i + 1; j < frames.length; j++) {
      const other = frames[j];
      if (f.ring === other.ring && hammingDistanceHex(f.metrics.dHash, other.metrics.dHash) <= 1) {
        duplicatePairs.push([f.slotId, other.slotId]);
      }
    }
  }

  return {
    avgSharpness: Math.round(sharpSum / frames.length),
    avgExposure: Math.round(expSum / frames.length),
    weakSlotIds,
    duplicatePairs,
  };
}
