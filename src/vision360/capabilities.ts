import type { CalibrationProfile, CameraLensInfo, DeviceCapabilities } from './types';

const CALIBRATION_STORAGE_KEY = 'bamyazd_vision360_lens_cal_v1';

function probeWebGL(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
        canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
        canvas.getContext('experimental-webgl')
    );
  } catch {
    return false;
  }
}

/**
 * Inspects real browser APIs, sensors, memory, concurrency, WebGL,
 * Web Workers, and network status so the studio configures processing safely.
 */
export function detectDeviceCapabilities(): DeviceCapabilities {
  const isBrowser = typeof window !== 'undefined';
  const nav = isBrowser ? navigator : undefined;

  const isSecureContext = isBrowser ? Boolean(window.isSecureContext) : false;
  const hasMediaDevices = Boolean(nav?.mediaDevices?.getUserMedia);
  const hasImageCapture =
    isBrowser && typeof (window as unknown as { ImageCapture?: unknown }).ImageCapture === 'function';
  const hasDeviceOrientation = isBrowser && 'DeviceOrientationEvent' in window;
  const hasDeviceMotion = isBrowser && 'DeviceMotionEvent' in window;
  const requiresIosSensorPermission =
    isBrowser &&
    typeof (window.DeviceOrientationEvent as unknown as { requestPermission?: unknown })?.requestPermission ===
      'function';

  const hasWebGL = probeWebGL();
  const hasWebWorker = typeof Worker !== 'undefined';
  const hasOffscreenCanvas = typeof OffscreenCanvas !== 'undefined';
  const hasIndexedDB = isBrowser && typeof indexedDB !== 'undefined';

  const hardwareConcurrency = nav?.hardwareConcurrency || 2;
  const rawMemory = (nav as unknown as { deviceMemory?: number })?.deviceMemory;
  const deviceMemoryGb = typeof rawMemory === 'number' && Number.isFinite(rawMemory) ? rawMemory : null;

  const conn = (nav as unknown as {
    connection?: { effectiveType?: string; saveData?: boolean };
  })?.connection;
  const connectionType = conn?.effectiveType || 'unknown';
  const saveDataMode = Boolean(conn?.saveData);

  const warnings: string[] = [];

  if (!isSecureContext) {
    warnings.push('صفحه در بستر امن HTTPS باز نشده است؛ مرورگر ممکن است اجازه دسترسی به دوربین و حسگرها را ندهد.');
  }
  if (!hasMediaDevices) {
    warnings.push('دسترسی مستقیم به دوربین (MediaDevices) در این مرورگر پشتیبانی نمی‌شود.');
  }
  if (!hasWebGL) {
    warnings.push('پشتیبانی WebGL در این دستگاه فعال نیست؛ نمایشگر به حالت سازگار منتقل می‌شود.');
  }
  if (!hasIndexedDB) {
    warnings.push('IndexedDB در این مرورگر در دسترس نیست؛ ذخیره دائمی پروژه ممکن نخواهد بود.');
  }
  if (!hasWebWorker) {
    warnings.push('Web Worker پشتیبانی نمی‌شود؛ پردازش ممکن است رابط کاربری را کند کند.');
  }

  let performanceTier: DeviceCapabilities['performanceTier'] = 'balanced';
  if ((deviceMemoryGb !== null && deviceMemoryGb <= 2) || hardwareConcurrency <= 2) {
    performanceTier = 'low';
    warnings.push(
      'توان سخت‌افزاری دستگاه محدود است؛ رزولوشن بهینه (۱۵۳۶×۷۶۸) انتخاب شد و در صورت نیاز می‌توانید خروجی تصاویر خام بگیرید.'
    );
  } else if ((deviceMemoryGb === null || deviceMemoryGb >= 6) && hardwareConcurrency >= 6) {
    performanceTier = 'high';
  }

  const recommendedOutputWidth =
    performanceTier === 'low' ? 1536 : performanceTier === 'high' ? 2560 : 2048;
  const recommendedOutputHeight = recommendedOutputWidth / 2;

  return {
    checkedAt: new Date().toISOString(),
    isSecureContext,
    hasMediaDevices,
    hasImageCapture,
    hasDeviceOrientation,
    hasDeviceMotion,
    requiresIosSensorPermission,
    hasWebGL,
    hasWebWorker,
    hasOffscreenCanvas,
    hasIndexedDB,
    hardwareConcurrency,
    deviceMemoryGb,
    connectionType,
    saveDataMode,
    performanceTier,
    recommendedOutputWidth,
    recommendedOutputHeight,
    canRunInBrowserStitch: hasWebWorker && hasIndexedDB,
    warnings,
  };
}

/**
 * Classifies a video input device label honestly into ultra-wide (0.5x), standard wide (1x),
 * telephoto, or unknown without inventing fake optical sensors when browser hides labels.
 */
export function classifyCameraLens(device: { deviceId: string; label: string }, index: number): CameraLensInfo {
  const lower = (device.label || '').toLowerCase();
  const stored = getStoredCalibrationProfile(device.deviceId);
  if (/ultra[\s_-]?wide|0\.5x|0\.6x|super[\s_-]?wide|macro|camera2\s+[23]|back\s+ultra/i.test(lower)) {
    return {
      deviceId: device.deviceId,
      label: device.label || `لنز فوق‌عریض ${index + 1}`,
      kind: 'ultra_wide',
      estimatedZoomLabel: '0.5x',
      estimatedHfovDeg: stored?.hfovDeg ?? 98,
      calibrated: Boolean(stored),
      calibratedAt: stored?.calibratedAt,
    };
  }
  if (/tele|2x|3x|5x|periscope|zoom/i.test(lower)) {
    return {
      deviceId: device.deviceId,
      label: device.label || `لنز تله‌فوتو ${index + 1}`,
      kind: 'tele',
      estimatedZoomLabel: '2x',
      estimatedHfovDeg: stored?.hfovDeg ?? 40,
      calibrated: Boolean(stored),
      calibratedAt: stored?.calibratedAt,
    };
  }
  if (/back|rear|environment|camera2\s+0|wide/i.test(lower)) {
    return {
      deviceId: device.deviceId,
      label: device.label || `دوربین اصلی ${index + 1}`,
      kind: 'wide',
      estimatedZoomLabel: '1x',
      estimatedHfovDeg: stored?.hfovDeg ?? 68,
      calibrated: Boolean(stored),
      calibratedAt: stored?.calibratedAt,
    };
  }
  return {
    deviceId: device.deviceId,
    label: device.label || `دوربین ${index + 1}`,
    kind: 'unknown',
    estimatedZoomLabel: '1x',
    estimatedHfovDeg: stored?.hfovDeg ?? 66,
    calibrated: Boolean(stored),
    calibratedAt: stored?.calibratedAt,
  };
}

/**
 * Enumerates real rear-preferred camera devices exposed by navigator.mediaDevices.enumerateDevices().
 * Never fabricates synthetic lenses; filters out obvious front/selfie lenses when rear candidates exist.
 */
export async function enumerateCameraLenses(): Promise<{
  lenses: CameraLensInfo[];
  preferredLens: CameraLensInfo | null;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { lenses: [], preferredLens: null };
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
    if (videoInputs.length === 0) return { lenses: [], preferredLens: null };

    const nonFront = videoInputs.filter(
      (d) => !/front|selfie|facetime|user/i.test(d.label || '')
    );
    const pool = nonFront.length > 0 ? nonFront : videoInputs;
    const lenses = pool.map((d, idx) => classifyCameraLens({ deviceId: d.deviceId, label: d.label }, idx));

    const ultraWide = lenses.find((l) => l.kind === 'ultra_wide');
    const wide = lenses.find((l) => l.kind === 'wide');
    const preferredLens = ultraWide || wide || lenses[0] || null;
    return { lenses, preferredLens };
  } catch {
    return { lenses: [], preferredLens: null };
  }
}

export function getStoredCalibrationProfile(deviceId: string): CalibrationProfile | null {
  if (typeof localStorage === 'undefined' || !deviceId) return null;
  try {
    const raw = localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, CalibrationProfile>;
    const found = map[deviceId];
    if (!found || !Number.isFinite(found.hfovDeg)) return null;
    return found;
  } catch {
    return null;
  }
}

export function saveCalibrationProfile(profile: CalibrationProfile): void {
  if (typeof localStorage === 'undefined' || !profile.deviceId) return;
  try {
    const raw = localStorage.getItem(CALIBRATION_STORAGE_KEY);
    const map = (raw ? JSON.parse(raw) : {}) as Record<string, CalibrationProfile>;
    map[profile.deviceId] = profile;
    localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota failure
  }
}

/**
 * Computes calibrated horizontal & vertical FOV for the active camera stream + lens.
 * Properly handles both landscape (width >= height) and portrait (height > width) smartphone streams
 * by mapping the sensor's long-axis FOV to max(width, height) and deriving the short-axis FOV cleanly.
 */
export function calibrateCameraFov(params: {
  lens?: CameraLensInfo | null;
  frameWidth?: number;
  frameHeight?: number;
  zoomRatio?: number;
  overrideHfovDeg?: number;
  persist?: boolean;
}): CalibrationProfile {
  const { lens, frameWidth = 1280, frameHeight = 960, zoomRatio = 1, overrideHfovDeg, persist = true } = params;
  const deviceId = lens?.deviceId || 'default-camera';
  const lensKind = lens?.kind || 'wide';
  const stored = getStoredCalibrationProfile(deviceId);

  const safeW = Math.max(1, frameWidth);
  const safeH = Math.max(1, frameHeight);
  const isPortrait = safeH > safeW;

  // Sensor nominal long-side FOV (landscape horizontal FOV)
  const storedLongFov = stored
    ? Math.max(stored.hfovDeg, stored.vfovDeg)
    : undefined;
  let longAxisFov = overrideHfovDeg ?? storedLongFov ?? lens?.estimatedHfovDeg ?? 68;
  if (zoomRatio > 1.05) {
    const rad = (longAxisFov * Math.PI) / 180;
    longAxisFov = (2 * Math.atan(Math.tan(rad / 2) / zoomRatio) * 180) / Math.PI;
  }
  longAxisFov = Math.max(36, Math.min(115, Math.round(longAxisFov * 10) / 10));

  let hfovDeg: number;
  let vfovDeg: number;
  if (isPortrait) {
    vfovDeg = longAxisFov;
    const hfovRad = 2 * Math.atan(Math.tan((vfovDeg * Math.PI) / 360) * (safeW / safeH));
    hfovDeg = Math.max(28, Math.min(110, Math.round(((hfovRad * 180) / Math.PI) * 10) / 10));
  } else {
    hfovDeg = longAxisFov;
    const vfovRad = 2 * Math.atan(Math.tan((hfovDeg * Math.PI) / 360) * (safeH / safeW));
    vfovDeg = Math.max(28, Math.min(100, Math.round(((vfovRad * 180) / Math.PI) * 10) / 10));
  }

  const k1 = lensKind === 'ultra_wide' ? -0.11 : lensKind === 'tele' ? -0.02 : -0.055;
  const k2 = lensKind === 'ultra_wide' ? 0.028 : lensKind === 'tele' ? 0.004 : 0.012;

  const profile: CalibrationProfile = {
    deviceId,
    lensKind,
    hfovDeg,
    vfovDeg,
    k1,
    k2,
    source: overrideHfovDeg ? 'runtime_stream' : stored ? 'stored' : 'default',
    calibratedAt: new Date().toISOString(),
  };

  if (persist && deviceId !== 'default-camera') {
    saveCalibrationProfile(profile);
  }
  return profile;
}

export function needsSupplementalCoverageShots(hfovDeg: number): boolean {
  return hfovDeg < 75;
}

