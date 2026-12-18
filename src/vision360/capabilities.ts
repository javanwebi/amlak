import type { DeviceCapabilities } from './types';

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
 * Phase 0: Inspects real browser APIs, sensors, memory, concurrency, WebGL,
 * Web Workers, and network status so the studio configures processing safely
 * and exposes a raw-frame export fallback on constrained devices.
 */
export function detectDeviceCapabilities(): DeviceCapabilities {
  const isBrowser = typeof window !== 'undefined';
  const nav = isBrowser ? navigator : undefined;

  const isSecureContext = isBrowser ? Boolean(window.isSecureContext) : false;
  const hasMediaDevices = Boolean(nav?.mediaDevices?.getUserMedia);
  const hasImageCapture = isBrowser && typeof (window as unknown as { ImageCapture?: unknown }).ImageCapture === 'function';
  const hasDeviceOrientation = isBrowser && 'DeviceOrientationEvent' in window;
  const hasDeviceMotion = isBrowser && 'DeviceMotionEvent' in window;
  const requiresIosSensorPermission =
    isBrowser &&
    typeof (window.DeviceOrientationEvent as unknown as { requestPermission?: unknown })?.requestPermission === 'function';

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
