/**
 * Mobile Performance & Storage Quota Manager for BamYazd Smart Walk.
 * Zero fake telemetry: reads real browser APIs (`deviceMemory`, `hardwareConcurrency`,
 * `navigator.connection`, `navigator.storage.estimate()`) and measures real RAF FPS only when sampled.
 */

import { detectDeviceCapabilities } from './capabilities';

export interface MobileRuntimeProfile {
  tier: 'low' | 'balanced' | 'high';
  panoramaWidth: number;
  panoramaHeight: number;
  previewWidth: number;
  preferWebP: boolean;
  transitionVideoBitrateBps: number;
  maxTransitionDurationSec: number;
  prefetchNeighborsLimit: number;
  isSlowNetwork: boolean;
  saveDataMode: boolean;
  recommendationFa?: string;
}

export interface StorageQuotaSnapshot {
  supported: boolean;
  usageBytes: number;
  quotaBytes: number;
  usagePercent: number;
  nearLimit: boolean;
  warningFa?: string;
}

export function getMobileRuntimeProfile(): MobileRuntimeProfile {
  const caps = detectDeviceCapabilities();
  const isSlowNetwork =
    caps.saveDataMode ||
    caps.connectionType === 'slow-2g' ||
    caps.connectionType === '2g' ||
    caps.connectionType === '3g';

  if (caps.performanceTier === 'low' || isSlowNetwork) {
    return {
      tier: 'low',
      panoramaWidth: 1536,
      panoramaHeight: 768,
      previewWidth: 640,
      preferWebP: true,
      transitionVideoBitrateBps: 900_000,
      maxTransitionDurationSec: 6,
      prefetchNeighborsLimit: 1,
      isSlowNetwork,
      saveDataMode: caps.saveDataMode,
      recommendationFa: isSlowNetwork
        ? 'به دلیل اینترنت ضعیف، کیفیت تصویر به‌طور خودکار سبک تنظیم شد تا تور سریع باز شود.'
        : 'به دلیل حافظه محدود دستگاه، پردازش با حالت سبک و سریع انجام می‌شود.',
    };
  }

  if (caps.performanceTier === 'high') {
    return {
      tier: 'high',
      panoramaWidth: 2560,
      panoramaHeight: 1280,
      previewWidth: 896,
      preferWebP: true,
      transitionVideoBitrateBps: 1_800_000,
      maxTransitionDurationSec: 8,
      prefetchNeighborsLimit: 2,
      isSlowNetwork: false,
      saveDataMode: false,
    };
  }

  return {
    tier: 'balanced',
    panoramaWidth: 2048,
    panoramaHeight: 1024,
    previewWidth: 768,
    preferWebP: true,
    transitionVideoBitrateBps: 1_300_000,
    maxTransitionDurationSec: 7,
    prefetchNeighborsLimit: 1,
    isSlowNetwork: false,
    saveDataMode: false,
  };
}

export async function getStorageQuotaSnapshot(): Promise<StorageQuotaSnapshot> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      nearLimit: false,
    };
  }
  try {
    const est = await navigator.storage.estimate();
    const usage = est.usage ?? 0;
    const quota = est.quota ?? 0;
    const usagePercent = quota > 0 ? Math.min(100, Math.round((usage / quota) * 100)) : 0;
    const nearLimit = usagePercent >= 80 || (quota > 0 && quota - usage < 40 * 1024 * 1024);
    return {
      supported: true,
      usageBytes: usage,
      quotaBytes: quota,
      usagePercent,
      nearLimit,
      warningFa: nearLimit
        ? 'فضای ذخیره‌سازی مرورگر رو به اتمام است. پیشنهاد می‌شود خروجی ZIP بگیرید یا نقاط اضافی را پاک کنید.'
        : undefined,
    };
  } catch {
    return {
      supported: false,
      usageBytes: 0,
      quotaBytes: 0,
      usagePercent: 0,
      nearLimit: false,
    };
  }
}

export function formatStorageBytesFa(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '۰ مگابایت';
  const mb = bytes / (1024 * 1024);
  if (mb < 1) {
    return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('fa-IR')} کیلوبایت`;
  }
  return `${mb.toFixed(1).replace('.', '/')} مگابایت`.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);
}

/**
 * Picks the lightest supported browser MediaRecorder MIME type for short forward transition clips.
 */
export function pickSupportedTransitionMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return 'video/webm';
  }
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/mp4',
    'video/webm',
  ];
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c)) return c;
    } catch {
      // continue
    }
  }
  return 'video/webm';
}

/**
 * Lightweight real frame-rate sampler for viewer diagnostics (never fabricates FPS).
 */
export function createRealFpsSampler(onSample: (fps: number) => void): {
  start: () => void;
  stop: () => void;
} {
  let rafId = 0;
  let running = false;
  let frames = 0;
  let lastReportTs = 0;

  const tick = (now: number) => {
    if (!running) return;
    frames++;
    if (lastReportTs === 0) {
      lastReportTs = now;
    } else if (now - lastReportTs >= 1000) {
      const fps = Math.round((frames * 1000) / (now - lastReportTs));
      onSample(fps);
      frames = 0;
      lastReportTs = now;
    }
    rafId = window.requestAnimationFrame(tick);
  };

  return {
    start() {
      if (running || typeof window === 'undefined') return;
      running = true;
      frames = 0;
      lastReportTs = 0;
      rafId = window.requestAnimationFrame(tick);
    },
    stop() {
      running = false;
      if (rafId && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      rafId = 0;
    },
  };
}
