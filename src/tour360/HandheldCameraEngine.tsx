import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  SunMedium,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { toPersianDigits } from '../utils/propertyLogic';
import {
  RING_LABELS,
  clampPitch,
  estimateCameraFov,
  evaluateAlignment,
  evaluateSphericalCoverage,
  normalizeCompassYaw,
  selectNextTargetSlot,
} from './captureMath';
import { analyzeRgbaFrameQuality } from './localCvAnalyzer';
import type {
  CaptureRingType,
  CaptureSlotPlan,
  CapturedFrameMetrics,
  CapturedFrameRecord,
  TourCaptureSession,
} from './types';

interface HandheldCameraEngineProps {
  propertyId: string;
  session: TourCaptureSession;
  onSessionUpdate: (session: TourCaptureSession) => void;
  onCompleteCaptureAndStitch: (session: TourCaptureSession) => void;
  onClose: () => void;
}

const DEFAULT_METRICS: CapturedFrameMetrics = {
  sharpnessScore: 0,
  exposureScore: 0,
  meanLuma: 128,
  overexposedRatio: 0,
  underexposedRatio: 0,
  stabilityScore: 100,
  angularVelocityDegPerSec: 0,
  rollDeg: 0,
  dHash: '0000000000000000',
  passed: false,
  warnings: ['در حال ارزیابی تصویر زنده دوربین...'],
};

export function HandheldCameraEngine({
  propertyId,
  session: initialSession,
  onSessionUpdate,
  onCompleteCaptureAndStitch,
  onClose,
}: HandheldCameraEngineProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const imageCaptureRef = useRef<{ grabFrame?: () => Promise<ImageBitmap> } | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [session, setSession] = useState<TourCaptureSession>(initialSession);
  const [cameraState, setCameraState] = useState<'initializing' | 'ready' | 'error'>('initializing');
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Orientation & sensor states
  const [hasLiveOrientationSensor, setHasLiveOrientationSensor] = useState(false);
  const [needsIosPermission, setNeedsIosPermission] = useState(false);
  const [manualFallbackMode, setManualFallbackMode] = useState(false);
  const [orientation, setOrientation] = useState({ yaw: 0, pitch: 0, roll: 0 });
  const [angularVelocity, setAngularVelocity] = useState(0);
  const orientationZeroRef = useRef<number | null>(null);
  const lastOrientationSampleRef = useRef<{ yaw: number; pitch: number; ts: number } | null>(null);

  // Capture control states
  const [activeRing, setActiveRing] = useState<CaptureRingType>('horizon');
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(true);
  const [autoLockProgress, setAutoLockProgress] = useState(0);
  const [liveMetrics, setLiveMetrics] = useState<CapturedFrameMetrics>(DEFAULT_METRICS);
  const [uploadingSlotId, setUploadingSlotId] = useState<string | null>(null);
  const [forcedRecaptureSlotId, setForcedRecaptureSlotId] = useState<string | null>(null);
  const [framesDrawerOpen, setFramesDrawerOpen] = useState(false);
  const [fovEstimate, setFovEstimate] = useState({
    hfovDeg: initialSession.estimatedHfovDeg || 62,
    vfovDeg: initialSession.estimatedVfovDeg || 50,
  });
  const [flashBurst, setFlashBurst] = useState(false);

  const capturingBusyRef = useRef(false);
  const autoLockStartRef = useRef<number | null>(null);

  // Sync external session updates cleanly
  useEffect(() => {
    setSession(initialSession);
  }, [initialSession]);

  // Helper to completely release camera tracks & canvases on exit/unmount
  const releaseCameraResources = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    imageCaptureRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Initialize in-browser rear camera (smartphone) with live webcam preview fallback (desktop)
  const startCamera = useCallback(async () => {
    releaseCameraResources();
    setCameraState('initializing');
    setCameraError(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraState('error');
      setCameraError('مرورگر این دستگاه از دسترسی مستقیم به دوربین پشتیبانی نمی‌کند.');
      return;
    }

    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
      } catch {
        // Retry with generic webcam constraints (desktop/laptop)
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];

      // Initialize ImageCapture API when natively supported (Android Chrome, etc.)
      const ImgCaptureCtor = (
        window as unknown as { ImageCapture?: new (t: MediaStreamTrack) => { grabFrame?: () => Promise<ImageBitmap> } }
      ).ImageCapture;
      if (track && ImgCaptureCtor) {
        try {
          imageCaptureRef.current = new ImgCaptureCtor(track);
        } catch {
          imageCaptureRef.current = null;
        }
      }

      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
        const vw = videoRef.current.videoWidth || 1280;
        const vh = videoRef.current.videoHeight || 720;
        setFovEstimate(estimateCameraFov(vw, vh));
      }

      setCameraState('ready');
    } catch (err) {
      setCameraState('error');
      setCameraError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'دسترسی به دوربین توسط کاربر مسدود شده است. لطفاً مجوز دوربین مرورگر را فعال کنید.'
          : 'دوربین در دسترس نیست یا در حال استفاده توسط برنامه دیگری است.'
      );
    }
  }, [releaseCameraResources]);

  useEffect(() => {
    startCamera();
    return () => {
      releaseCameraResources();
    };
  }, [startCamera, releaseCameraResources]);

  // Lock body scroll & Escape handler while studio is open
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        releaseCameraResources();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose, releaseCameraResources]);

  // Sensor listeners (DeviceOrientationEvent + DeviceMotionEvent) + automatic desktop fallback detection
  useEffect(() => {
    const Orient = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (Orient && typeof Orient.requestPermission === 'function') {
      setNeedsIosPermission(true);
    }

    let sensorReceived = false;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null && e.beta === null && e.gamma === null) return;
      sensorReceived = true;
      setHasLiveOrientationSensor(true);
      setManualFallbackMode(false);

      const rawAlpha = e.alpha ?? 0;
      const rawBeta = e.beta ?? 90;
      const rawGamma = e.gamma ?? 0;

      if (orientationZeroRef.current === null) {
        orientationZeroRef.current = rawAlpha;
      }

      // Compute yaw relative to calibrated start heading (portrait upright phone = beta ~ 90°)
      const yaw = normalizeCompassYaw(-(rawAlpha - orientationZeroRef.current));
      const pitch = clampPitch(rawBeta - 90);
      const roll = Math.max(-45, Math.min(45, Math.round(rawGamma * 10) / 10));

      const now = performance.now();
      if (lastOrientationSampleRef.current) {
        const dt = Math.max(0.016, (now - lastOrientationSampleRef.current.ts) / 1000);
        const dy = Math.abs(yaw - lastOrientationSampleRef.current.yaw);
        const dp = Math.abs(pitch - lastOrientationSampleRef.current.pitch);
        const vel = Math.round(((Math.min(dy, 360 - dy) + dp) / dt) * 10) / 10;
        setAngularVelocity(vel);
      }
      lastOrientationSampleRef.current = { yaw, pitch, ts: now };
      setOrientation({ yaw, pitch, roll });
    };

    const handleMotion = (e: DeviceMotionEvent) => {
      const rr = e.rotationRate;
      if (!rr) return;
      const rate = Math.hypot(rr.alpha || 0, rr.beta || 0, rr.gamma || 0);
      if (Number.isFinite(rate) && rate > 0) {
        sensorReceived = true;
        setAngularVelocity(Math.round(rate * 10) / 10);
      }
    };

    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('devicemotion', handleMotion);

    // If no gyroscope ticks arrive within 1100ms (desktop / emulator), enable manual compass fallback gracefully
    const fallbackTimer = window.setTimeout(() => {
      if (!sensorReceived) {
        setManualFallbackMode(true);
      }
    }, 1100);

    return () => {
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('deviceorientation', handleOrientation);
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, []);

  const handleEnableIosSensors = async () => {
    try {
      const Orient = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (Orient && typeof Orient.requestPermission === 'function') {
        const res = await Orient.requestPermission();
        if (res === 'granted') {
          setNeedsIosPermission(false);
          setManualFallbackMode(false);
        } else {
          setManualFallbackMode(true);
        }
      }
    } catch {
      setManualFallbackMode(true);
    }
  };

  const capturedSlotIds = useMemo(
    () => new Set(session.frames.map((f) => f.slotId)),
    [session.frames]
  );

  const coverage = useMemo(
    () => evaluateSphericalCoverage({ plan: session.capturePlan, frames: session.frames }),
    [session.capturePlan, session.frames]
  );

  const targetSlot: CaptureSlotPlan | null = useMemo(() => {
    if (forcedRecaptureSlotId) {
      return session.capturePlan.find((s) => s.slotId === forcedRecaptureSlotId) || null;
    }
    return selectNextTargetSlot({
      plan: session.capturePlan,
      capturedSlotIds,
      currentYawDeg: orientation.yaw,
      currentPitchDeg: orientation.pitch,
      preferredRing: activeRing,
    });
  }, [forcedRecaptureSlotId, session.capturePlan, capturedSlotIds, orientation, activeRing]);

  // Keep ring pill synchronized when a ring completes automatically
  useEffect(() => {
    if (targetSlot && !forcedRecaptureSlotId && targetSlot.ring !== activeRing) {
      setActiveRing(targetSlot.ring);
    }
  }, [targetSlot, forcedRecaptureSlotId, activeRing]);

  const alignment = useMemo(() => {
    if (!targetSlot) {
      return {
        yawDeltaDeg: 0,
        pitchDeltaDeg: 0,
        yawAligned: true,
        pitchAligned: true,
        levelOk: true,
        fullyAligned: true,
        guidanceText: 'تمامی جهات ثبت شدند — آماده دوخت پانوراما',
      };
    }
    return evaluateAlignment({
      slot: targetSlot,
      currentYawDeg: orientation.yaw,
      currentPitchDeg: orientation.pitch,
      currentRollDeg: orientation.roll,
    });
  }, [targetSlot, orientation]);

  const captureAndUploadFrame = useCallback(
    async (slot: CaptureSlotPlan) => {
      if (capturingBusyRef.current) return;
      if (cameraState !== 'ready' || !videoRef.current) return;

      capturingBusyRef.current = true;
      setUploadingSlotId(slot.slotId);
      setFlashBurst(true);
      window.setTimeout(() => setFlashBurst(false), 180);

      try {
        const video = videoRef.current;
        const vw = video.videoWidth || 1280;
        const vh = video.videoHeight || 720;

        if (!captureCanvasRef.current) {
          captureCanvasRef.current = document.createElement('canvas');
        }
        const canvas = captureCanvasRef.current;
        const maxW = 1440;
        const scale = Math.min(1, maxW / Math.max(1, vw));
        canvas.width = Math.max(320, Math.round(vw * scale));
        canvas.height = Math.max(240, Math.round(vh * scale));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('عدم دسترسی به بوم تصویر دوربین');

        let bitmapUsed = false;
        if (imageCaptureRef.current?.grabFrame) {
          try {
            const bitmap = await imageCaptureRef.current.grabFrame();
            ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            bitmap.close();
            bitmapUsed = true;
          } catch {
            bitmapUsed = false;
          }
        }
        if (!bitmapUsed) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        }

        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);

        const res = await api.uploadCaptureFrame(propertyId, session.sessionId, {
          slotId: slot.slotId,
          ring: slot.ring,
          dataUrl,
          yawDeg: orientation.yaw,
          pitchDeg: orientation.pitch,
          rollDeg: orientation.roll,
          hfovDeg: fovEstimate.hfovDeg,
          vfovDeg: fovEstimate.vfovDeg,
          angularVelocityDegPerSec: angularVelocity,
          captureSource: hasLiveOrientationSensor ? 'mobile_sensor' : 'desktop_webcam_manual',
          clientMetrics: liveMetrics,
        });

        setSession(res.session);
        onSessionUpdate(res.session);
        if (forcedRecaptureSlotId === slot.slotId) {
          setForcedRecaptureSlotId(null);
        }
      } catch {
        // allow retry on next attempt cleanly
      } finally {
        capturingBusyRef.current = false;
        autoLockStartRef.current = null;
        setAutoLockProgress(0);
        setUploadingSlotId(null);
      }
    },
    [
      cameraState,
      propertyId,
      session.sessionId,
      orientation,
      fovEstimate,
      angularVelocity,
      hasLiveOrientationSensor,
      liveMetrics,
      onSessionUpdate,
      forcedRecaptureSlotId,
    ]
  );

  // Real-time local CV quality analyzer loop (~4 times/sec) + Auto-Capture Countdown
  useEffect(() => {
    if (cameraState !== 'ready') return;

    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;

      if (!analysisCanvasRef.current) {
        analysisCanvasRef.current = document.createElement('canvas');
      }
      const ac = analysisCanvasRef.current;
      ac.width = 160;
      ac.height = 120;
      const ctx = ac.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, 160, 120);
      const imgData = ctx.getImageData(0, 0, 160, 120);
      const existingHashes = session.frames.map((f) => f.metrics.dHash);
      const metrics = analyzeRgbaFrameQuality({
        rgba: imgData.data,
        width: 160,
        height: 120,
        angularVelocityDegPerSec: angularVelocity,
        rollDeg: orientation.roll,
        existingHashes,
        ignoreMovementGate: manualFallbackMode,
      });
      setLiveMetrics(metrics);

      // Auto-capture when aligned + stable + sharp + not busy
      const canAutoLock =
        autoCaptureEnabled &&
        Boolean(targetSlot) &&
        !uploadingSlotId &&
        !capturingBusyRef.current &&
        alignment.fullyAligned &&
        (metrics.passed || manualFallbackMode);

      if (canAutoLock && targetSlot) {
        if (autoLockStartRef.current === null) {
          autoLockStartRef.current = performance.now();
        }
        const elapsed = performance.now() - autoLockStartRef.current;
        const pct = Math.min(100, Math.round((elapsed / 750) * 100));
        setAutoLockProgress(pct);
        if (elapsed >= 750) {
          autoLockStartRef.current = null;
          setAutoLockProgress(0);
          void captureAndUploadFrame(targetSlot);
        }
      } else {
        autoLockStartRef.current = null;
        setAutoLockProgress(0);
      }
    }, 220);

    return () => window.clearInterval(timer);
  }, [
    cameraState,
    session.frames,
    angularVelocity,
    orientation.roll,
    manualFallbackMode,
    autoCaptureEnabled,
    targetSlot,
    uploadingSlotId,
    alignment.fullyAligned,
    captureAndUploadFrame,
  ]);

  // Snap manual compass smoothly to active target slot (helps desktop testers test full coverage quickly!)
  const handleSnapToTargetAngle = () => {
    if (!targetSlot) return;
    setOrientation({
      yaw: targetSlot.targetYawDeg,
      pitch: targetSlot.targetPitchDeg,
      roll: 0,
    });
  };

  const handleRecalibrateCompass = () => {
    orientationZeroRef.current = null;
    setOrientation({ yaw: 0, pitch: 0, roll: 0 });
  };

  const handleStartStitching = () => {
    releaseCameraResources();
    onCompleteCaptureAndStitch(session);
  };

  const activeRingSlots = useMemo(
    () => session.capturePlan.filter((s) => s.ring === activeRing),
    [session.capturePlan, activeRing]
  );

  // Compute reticle offset relative to target slot so user steers physically onto the target circle
  const targetOffsetX = Math.max(-110, Math.min(110, alignment.yawDeltaDeg * 3.2));
  const targetOffsetY = Math.max(-95, Math.min(95, -alignment.pitchDeltaDeg * 3.2));

  const studioContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`استودیوی عکاسی ۳۶۰ درجه با گوشی — ${session.roomName}`}
      data-testid="handheld-camera-studio"
      className="fixed inset-0 z-[95] bg-[#1E1A16] text-[#F7F2E9] flex flex-col select-none overflow-hidden"
    >
      {/* Full-Viewport Live Camera Stage */}
      <div className="relative flex-1 w-full h-full overflow-hidden bg-[#191511]">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          data-testid="handheld-camera-video"
          className="w-full h-full object-cover"
        />

        {/* Shutter Flash Feedback */}
        {flashBurst && (
          <div className="pointer-events-none absolute inset-0 bg-white/55 transition-opacity duration-150" />
        )}

        {/* Camera Error / Permission Fallback */}
        {cameraState === 'error' && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center p-6 bg-[#1E1A16]/95 text-center space-y-4">
            <div className="w-16 h-16 rounded-2xl bg-[#ECB122]/20 border border-[#ECB122] flex items-center justify-center">
              <AlertTriangle className="w-8 h-8 text-[#ECB122]" />
            </div>
            <h3 className="text-base font-extrabold text-[#F7F2E9]">
              دسترسی مستقیم به دوربین لازم است
            </h3>
            <p className="text-xs text-[#E5D6C3] max-w-md leading-relaxed">
              {cameraError}
              {' '}برای حفظ اصالت بازدید مجازی، آپلود از گالری یا دوربین جانبی غیرفعال است.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={startCamera}
                className="h-11 px-6 rounded-full bg-[#ECB122] text-[#2C2118] font-extrabold text-xs inline-flex items-center gap-2"
              >
                <RefreshCw className="w-4 h-4" />
                <span>تلاش مجدد اتصال دوربین</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  releaseCameraResources();
                  onClose();
                }}
                className="h-11 px-5 rounded-full bg-[#3A352F] text-[#F7F2E9] text-xs font-bold"
              >
                بازگشت به مراحل
              </button>
            </div>
          </div>
        )}

        {/* Initializing Camera Overlay */}
        {cameraState === 'initializing' && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-[#1E1A16]/85">
            <Loader2 className="w-8 h-8 text-[#ECB122] animate-spin" />
            <span className="text-xs font-bold text-[#F7F2E9]">
              در حال راه‌اندازی دوربین و حسگرهای حرکت...
            </span>
          </div>
        )}

        {/* Top Minimal HUD Header (Always above overlays so close remains reachable) */}
        <header className="pointer-events-none absolute top-0 inset-x-0 z-40 p-3 sm:p-4 flex items-start justify-between gap-2">
          <div className="pointer-events-auto flex items-center gap-2 min-w-0">
            <div className="px-3.5 py-2 rounded-2xl bg-[#2C2118]/78 border border-[#ECB122]/45 backdrop-blur-md flex items-center gap-2.5 min-w-0">
              <span className="w-2.5 h-2.5 rounded-full bg-[#ECB122] animate-pulse shrink-0" />
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-extrabold text-[#F7F2E9] truncate">
                  {session.roomName}
                </div>
                <div className="text-[10.5px] text-[#E5D6C3] tabular-nums truncate">
                  پوشش کل: {toPersianDigits(coverage.coveragePercent)}٪ · ثبت‌شده:{' '}
                  {toPersianDigits(session.frames.length)}/{toPersianDigits(session.capturePlan.length)}
                </div>
              </div>
            </div>

            {needsIosPermission && (
              <button
                type="button"
                onClick={handleEnableIosSensors}
                className="h-10 px-3 rounded-2xl bg-[#ECB122] text-[#2C2118] text-[11px] font-extrabold shadow"
              >
                فعال‌سازی ژیروسکوپ
              </button>
            )}
          </div>

          <div className="pointer-events-auto flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRecalibrateCompass}
              title="کالیبره نقطه صفر قطب‌نما"
              aria-label="کالیبره نقطه صفر قطب‌نما"
              className="h-10 w-10 rounded-2xl bg-[#2C2118]/78 hover:bg-[#2C2118] text-[#F7F2E9] border border-white/20 backdrop-blur-md flex items-center justify-center"
            >
              <Compass className="w-4 h-4 text-[#ECB122]" />
            </button>

            <button
              type="button"
              onClick={() => {
                releaseCameraResources();
                onClose();
              }}
              data-testid="handheld-close-btn"
              aria-label="خروج از دوربین"
              className="h-10 px-3.5 rounded-2xl bg-[#2C2118]/80 hover:bg-[#55534E] text-[#F7F2E9] border border-white/20 backdrop-blur-md inline-flex items-center gap-1.5 text-xs font-extrabold"
            >
              <X className="w-4 h-4" />
              <span>بستن</span>
            </button>
          </div>
        </header>

        {/* Center Intelligent Alignment Reticle & Spirit Horizon Level */}
        {cameraState === 'ready' && targetSlot && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            {/* Spirit Level Horizon Line */}
            <div
              className="absolute w-56 h-[2px] rounded-full transition-transform duration-100"
              style={{
                transform: `rotate(${-orientation.roll}deg)`,
                background: alignment.levelOk
                  ? 'linear-gradient(90deg, transparent, #ECB122, transparent)'
                  : 'linear-gradient(90deg, transparent, #EF4444, transparent)',
              }}
            />

            {/* Fixed Center Reticle Circle */}
            <div
              className={`relative w-20 h-20 rounded-full border-2 transition-colors flex items-center justify-center ${
                alignment.fullyAligned
                  ? 'border-[#ECB122] bg-[#ECB122]/15 shadow-[0_0_24px_rgba(236,177,34,0.45)]'
                  : 'border-white/75 bg-black/10'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-white" />
              {autoLockProgress > 0 && (
                <svg className="absolute inset-0 w-full h-full -rotate-90" viewBox="0 0 80 80">
                  <circle
                    cx="40"
                    cy="40"
                    r="36"
                    fill="none"
                    stroke="#ECB122"
                    strokeWidth="4"
                    strokeDasharray={`${(autoLockProgress / 100) * 226} 226`}
                  />
                </svg>
              )}
            </div>

            {/* Moving Target Dot (Guide User Toward Next Overlap Direction) */}
            <div
              className="absolute w-8 h-8 rounded-full border-2 border-[#ECB122] bg-[#ECB122]/30 flex items-center justify-center transition-all duration-100"
              style={{
                transform: `translate(${targetOffsetX}px, ${targetOffsetY}px)`,
              }}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-[#ECB122]" />
            </div>
          </div>
        )}

        {/* Top-Right Compact Circular Spherical Coverage Radar */}
        {cameraState === 'ready' && (
          <div className="pointer-events-none absolute top-16 left-3 sm:left-4 z-20 flex flex-col items-center gap-1.5">
            <div className="w-24 h-24 rounded-full bg-[#2C2118]/78 border border-[#ECB122]/45 backdrop-blur-md p-1.5 shadow-lg">
              <svg viewBox="0 0 100 100" className="w-full h-full">
                <circle cx="50" cy="50" r="42" fill="none" stroke="rgba(247,242,233,0.18)" strokeWidth="1.5" />
                <circle cx="50" cy="50" r="24" fill="none" stroke="rgba(247,242,233,0.12)" strokeWidth="1" />
                {/* Current camera gaze ray */}
                <line
                  x1="50"
                  y1="50"
                  x2={50 + Math.sin((orientation.yaw * Math.PI) / 180) * 40}
                  y2={50 - Math.cos((orientation.yaw * Math.PI) / 180) * 40}
                  stroke="#ECB122"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                {/* Ring slots */}
                {activeRingSlots.map((slot) => {
                  const captured = capturedSlotIds.has(slot.slotId);
                  const isTarget = targetSlot?.slotId === slot.slotId;
                  const r = slot.ring === 'horizon' ? 40 : slot.ring === 'zenith' || slot.ring === 'nadir' ? 10 : 26;
                  const rad = (slot.targetYawDeg * Math.PI) / 180;
                  const cx = 50 + Math.sin(rad) * r;
                  const cy = 50 - Math.cos(rad) * r;
                  return (
                    <circle
                      key={slot.slotId}
                      cx={cx}
                      cy={cy}
                      r={isTarget ? 4.8 : 3.4}
                      fill={captured ? '#ECB122' : isTarget ? '#FFFFFF' : 'rgba(247,242,233,0.32)'}
                      stroke={isTarget ? '#ECB122' : 'none'}
                      strokeWidth="1.5"
                    />
                  );
                })}
              </svg>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-[#2C2118]/80 text-[10px] font-bold text-[#F7F2E9] tabular-nums">
              {RING_LABELS[activeRing]}
            </span>
          </div>
        )}

        {/* Per-Slot Frame Review & Targeted Recapture Drawer */}
        {framesDrawerOpen && (
          <div
            data-testid="handheld-frames-drawer"
            className="absolute inset-x-3 bottom-44 sm:inset-x-auto sm:right-4 sm:w-96 z-30 rounded-3xl bg-[#2C2118]/94 border border-[#ECB122]/45 backdrop-blur-md p-4 space-y-3 shadow-2xl max-h-[48vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-[#F7F2E9]">
                فریم‌های ثبت‌شده ({toPersianDigits(session.frames.length)} از{' '}
                {toPersianDigits(session.capturePlan.length)})
              </div>
              <button
                type="button"
                onClick={() => setFramesDrawerOpen(false)}
                className="w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {session.frames.length === 0 ? (
              <p className="text-xs text-[#E5D6C3] text-center py-4">
                هنوز فریمی ثبت نشده است. دوربین را روی هدف سفید/طلایی نگه دارید.
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {session.frames.map((fr: CapturedFrameRecord) => {
                  const weak = !fr.metrics.passed || fr.metrics.sharpnessScore < 28;
                  return (
                    <div
                      key={fr.slotId}
                      className={`rounded-xl overflow-hidden border ${
                        weak ? 'border-amber-400 bg-amber-950/40' : 'border-white/20 bg-black/30'
                      }`}
                    >
                      <div className="relative h-14 bg-black/40">
                        <img
                          src={fr.frameUrl}
                          alt={fr.slotId}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/65 text-[9px] font-bold text-[#F7F2E9]">
                          {fr.slotId}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setForcedRecaptureSlotId(fr.slotId);
                          setActiveRing(fr.ring);
                          setOrientation({
                            yaw: fr.yawDeg,
                            pitch: fr.pitchDeg,
                            roll: 0,
                          });
                          setFramesDrawerOpen(false);
                        }}
                        className="w-full py-1 text-[10px] font-bold text-[#ECB122] hover:bg-white/10 flex items-center justify-center gap-1"
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        <span>عکاسی مجدد</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Bottom Thumb-Zone Intelligent Assistant & Shutter Controls */}
        <footer className="absolute bottom-0 inset-x-0 z-20 p-3 sm:p-4 bg-gradient-to-t from-[#181410] via-[#181410]/88 to-transparent space-y-2.5">
          {/* Desktop / No-Gyroscope Manual Compass Scrubber (Live webcam remains strictly in-browser) */}
          {manualFallbackMode && (
            <div
              data-testid="desktop-manual-compass-bar"
              className="max-w-2xl mx-auto rounded-2xl bg-[#2C2118]/88 border border-[#ECB122]/40 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
            >
              <span className="text-[#ECB122] font-extrabold inline-flex items-center gap-1">
                <Compass className="w-3.5 h-3.5" />
                <span>قطب‌نمای دستی (دسکتاپ):</span>
              </span>

              <label className="inline-flex items-center gap-1.5 tabular-nums">
                <span>چرخش افقی ({toPersianDigits(orientation.yaw)}°):</span>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  value={orientation.yaw}
                  onChange={(e) =>
                    setOrientation((o) => ({ ...o, yaw: normalizeCompassYaw(Number(e.target.value)) }))
                  }
                  className="w-24 sm:w-32 accent-[#ECB122]"
                />
              </label>

              <label className="inline-flex items-center gap-1.5 tabular-nums">
                <span>زاویه عمودی ({toPersianDigits(orientation.pitch)}°):</span>
                <input
                  type="range"
                  min={-80}
                  max={80}
                  value={orientation.pitch}
                  onChange={(e) =>
                    setOrientation((o) => ({ ...o, pitch: clampPitch(Number(e.target.value)) }))
                  }
                  className="w-20 sm:w-28 accent-[#ECB122]"
                />
              </label>

              {targetSlot && (
                <button
                  type="button"
                  onClick={handleSnapToTargetAngle}
                  data-testid="snap-target-angle-btn"
                  className="px-2.5 py-1 rounded-full bg-[#ECB122] text-[#2C2118] font-extrabold text-[10.5px]"
                >
                  تنظیم روی زاویه هدف
                </button>
              )}
            </div>
          )}

          {/* Ring Switcher Strip + Real-Time Direction & Stability Guidance */}
          <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {(['horizon', 'upper', 'lower', 'zenith', 'nadir'] as CaptureRingType[]).map((ring) => {
                const ringTotal = session.capturePlan.filter((s) => s.ring === ring).length;
                const ringDone = session.frames.filter((f) => f.ring === ring).length;
                const active = activeRing === ring;
                return (
                  <button
                    key={ring}
                    type="button"
                    onClick={() => {
                      setForcedRecaptureSlotId(null);
                      setActiveRing(ring);
                    }}
                    className={`h-8 px-2.5 rounded-full text-[10.5px] font-bold whitespace-nowrap border tabular-nums transition-colors ${
                      active
                        ? 'bg-[#ECB122] text-[#2C2118] border-[#FFF4D1]'
                        : ringDone >= ringTotal && ringTotal > 0
                        ? 'bg-emerald-950/65 text-emerald-200 border-emerald-500/40'
                        : 'bg-[#2C2118]/75 text-[#E5D6C3] border-white/15'
                    }`}
                  >
                    {ring === 'horizon'
                      ? 'افقی'
                      : ring === 'upper'
                      ? 'بالا'
                      : ring === 'lower'
                      ? 'پایین'
                      : ring === 'zenith'
                      ? 'سقف'
                      : 'کف'}{' '}
                    {toPersianDigits(ringDone)}/{toPersianDigits(ringTotal)}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2 text-[11px] font-bold">
              <span
                className={`px-2.5 py-1 rounded-full inline-flex items-center gap-1 ${
                  liveMetrics.passed
                    ? 'bg-emerald-950/70 text-emerald-200 border border-emerald-500/40'
                    : 'bg-amber-950/75 text-amber-200 border border-amber-500/40'
                }`}
              >
                <SunMedium className="w-3 h-3" />
                <span>
                  وضوح {toPersianDigits(liveMetrics.sharpnessScore)}٪ ·{' '}
                  {liveMetrics.warnings[0] ? liveMetrics.warnings[0] : alignment.guidanceText}
                </span>
              </span>
            </div>
          </div>

          {/* Primary Thumb Action Bar: Auto Toggle / Capture Shutter / Stitch Completion */}
          <div className="max-w-2xl mx-auto flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => setFramesDrawerOpen((v) => !v)}
              className="h-11 px-3.5 rounded-2xl bg-[#3A352F] hover:bg-[#4C463E] text-[#F7F2E9] border border-white/15 text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-4 h-4 text-[#ECB122]" />
              <span>
                فریم‌ها ({toPersianDigits(session.frames.length)})
              </span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAutoCaptureEnabled((v) => !v)}
                aria-pressed={autoCaptureEnabled}
                className={`h-10 px-3 rounded-full text-[11px] font-extrabold border transition-colors ${
                  autoCaptureEnabled
                    ? 'bg-[#ECB122]/25 text-[#ECB122] border-[#ECB122]'
                    : 'bg-white/10 text-[#E5D6C3] border-white/20'
                }`}
              >
                {autoCaptureEnabled ? 'ثبت خودکار: روشن' : 'ثبت خودکار: خاموش'}
              </button>

              {targetSlot && (
                <button
                  type="button"
                  disabled={cameraState !== 'ready' || Boolean(uploadingSlotId)}
                  onClick={() => captureAndUploadFrame(targetSlot)}
                  data-testid="handheld-manual-shutter-btn"
                  aria-label="ثبت دستی این جهت"
                  className="w-14 h-14 rounded-full bg-[#ECB122] hover:bg-[#DFA314] active:scale-95 disabled:opacity-50 text-[#2C2118] border-4 border-[#F7F2E9] shadow-xl flex items-center justify-center transition-transform"
                >
                  {uploadingSlotId ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : (
                    <Camera className="w-6 h-6" />
                  )}
                </button>
              )}
            </div>

            <button
              type="button"
              disabled={!coverage.readyForStitching && session.frames.length < 6}
              onClick={handleStartStitching}
              data-testid="handheld-finish-stitch-btn"
              className={`h-11 px-4 rounded-2xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-all ${
                coverage.readyForStitching
                  ? 'bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] shadow-lg'
                  : session.frames.length >= 6
                  ? 'bg-[#3A352F] text-[#ECB122] border border-[#ECB122]/50'
                  : 'bg-[#2C2118]/60 text-[#9A9288] border border-white/10 cursor-not-allowed'
              }`}
            >
              {coverage.readyForStitching ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>
                {coverage.readyForStitching
                  ? 'ساخت پانوراما ۳۶۰°'
                  : `حداقل ۶ فریم (${toPersianDigits(session.frames.length)})`}
              </span>
            </button>
          </div>
        </footer>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(studioContent, document.body) : studioContent;
}
