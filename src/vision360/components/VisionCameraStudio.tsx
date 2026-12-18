import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Compass,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  MissingCoverageSector,
  VisionFrameMetrics,
  VisionFrameRecord,
  VisionSpace,
} from '../types';
import {
  type TargetCaptureSlot,
  angularDistanceSphericalDeg,
  clamp,
  directionLabelFa,
  generateTargetSlots,
  wrapDeg180,
} from '../cv/captureMath';
import { type FeatureSet, analyzeFrameQuality } from '../cv/featureVision';
import { ObjectUrlRegistry, visionDb } from '../storage/indexedDbStore';

export interface VisionCameraStudioProps {
  projectId: string;
  space: VisionSpace;
  requiresIosPermission: boolean;
  /** When set, guides user ONLY through missing angles to complete an incomplete panorama */
  recaptureSectors?: MissingCoverageSector[];
  onFinishAndStitch: (frames: VisionFrameRecord[]) => void;
  onClose: () => void;
}

const DEFAULT_HFOV = 66;
const DEFAULT_VFOV = 50;

export function VisionCameraStudio({
  projectId,
  space,
  requiresIosPermission,
  recaptureSectors,
  onFinishAndStitch,
  onClose,
}: VisionCameraStudioProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const imageCaptureRef = useRef<{ takePhoto?: () => Promise<Blob> } | null>(null);
  const analysisCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevFeaturesRef = useRef<FeatureSet | null>(null);
  const thumbRegistryRef = useRef<ObjectUrlRegistry>(new ObjectUrlRegistry());

  const [cameraStatus, setCameraStatus] = useState<'initializing' | 'active' | 'denied' | 'unavailable'>('initializing');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [sensorMode, setSensorMode] = useState<'auto_sensor' | 'manual'>('auto_sensor');
  const [sensorReady, setSensorReady] = useState(false);
  const [iosPermissionNeeded, setIosPermissionNeeded] = useState(requiresIosPermission);
  const [pausedForWalk, setPausedForWalk] = useState(false);
  const [capturingNow, setCapturingNow] = useState(false);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(true);

  const [frames, setFrames] = useState<VisionFrameRecord[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  // Live sensor pose relative to zeroed starting yaw
  const yawZeroRef = useRef<number | null>(null);
  const lastOrientationTsRef = useRef<number>(0);
  const lastPoseRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 });
  const [livePose, setLivePose] = useState<{
    yaw: number;
    pitch: number;
    roll: number;
    angularVel: number;
  }>({ yaw: 0, pitch: 0, roll: 0, angularVel: 0 });

  const [liveMetrics, setLiveMetrics] = useState<VisionFrameMetrics>({
    sharpnessScore: 70,
    lumaMean: 120,
    overexposedRatio: 0,
    underexposedRatio: 0,
    stabilityScore: 100,
    angularVelocityDegPerSec: 0,
    keypointCount: 0,
    overlapEstimatePct: 0,
    passed: true,
    warnings: [],
  });
  const [lastFeedback, setLastFeedback] = useState<string | null>(null);

  // Build target slots (either targeted missing angles or full multi-ring plan)
  const targetSlots: TargetCaptureSlot[] = useMemo(() => {
    if (recaptureSectors && recaptureSectors.length > 0) {
      return recaptureSectors.map((sec, idx) => ({
        id: `recap_${idx}`,
        ring: sec.ring,
        yawDeg: sec.yawDeg,
        pitchDeg: sec.pitchDeg,
        labelFa: sec.labelFa,
      }));
    }
    return generateTargetSlots(space.preset, DEFAULT_HFOV);
  }, [recaptureSectors, space.preset]);

  // Load any previously saved frames from IndexedDB for this space
  useEffect(() => {
    let cancelled = false;
    const loadExisting = async () => {
      const existing = await visionDb.listFramesBySpace(projectId, space.id);
      if (cancelled) return;
      setFrames(existing);
      const urls: Record<string, string> = {};
      for (const f of existing) {
        const asset = await visionDb.getBlobAsset(f.imageBlobKey);
        if (cancelled) return;
        if (asset) {
          urls[f.id] = thumbRegistryRef.current.createOrGet(f.imageBlobKey, asset.blob);
        }
      }
      if (!cancelled) setThumbUrls(urls);
    };
    loadExisting();
    return () => {
      cancelled = true;
    };
  }, [projectId, space.id]);

  // Revoke thumbnail ObjectURLs cleanly on unmount
  useEffect(() => {
    const reg = thumbRegistryRef.current;
    return () => {
      reg.revokeAll();
    };
  }, []);

  // Initialize live camera stream (rear smartphone camera preferred, webcam fallback on desktop)
  useEffect(() => {
    let cancelled = false;
    const startCamera = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStatus('unavailable');
        setCameraError('مرورگر این دستگاه دسترسی مستقیم به دوربین (MediaDevices) را ندارد.');
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          });
        } catch {
          // Fallback to any available webcam (desktop/laptop)
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: true,
          });
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        const track = stream.getVideoTracks()[0];
        const ImageCap = (window as unknown as {
          ImageCapture?: new (t: MediaStreamTrack) => { takePhoto?: () => Promise<Blob> };
        }).ImageCapture;
        if (track && ImageCap) {
          try {
            imageCaptureRef.current = new ImageCap(track);
          } catch {
            imageCaptureRef.current = null;
          }
        }
        setCameraStatus('active');
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'دسترسی به دوربین توسط کاربر مسدود شده است؛ از تنظیمات مرورگر اجازه دهید.'
            : 'دوربین فعال در دسترس نیست یا توسط برنامه دیگری اشغال شده است.';
        setCameraStatus(err instanceof Error && err.name === 'NotAllowedError' ? 'denied' : 'unavailable');
        setCameraError(msg);
      }
    };

    startCamera();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      imageCaptureRef.current = null;
    };
  }, []);

  // Attach DeviceOrientation + DeviceMotion listeners with automatic sensorless detection
  useEffect(() => {
    if (sensorMode !== 'auto_sensor' || iosPermissionNeeded) return;

    let gotSample = false;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null) return;
      gotSample = true;
      setSensorReady(true);

      const rawAlpha = e.alpha;
      if (yawZeroRef.current === null) {
        yawZeroRef.current = rawAlpha;
      }
      // Browser alpha increases counter-clockwise around Z; clockwise pan right = -delta
      const yaw = wrapDeg180(-(rawAlpha - yawZeroRef.current));
      // Smartphone upright portrait: beta ≈ 90 is horizon (pitch 0)
      const pitch = clamp((e.beta || 90) - 90, -88, 88);
      const roll = clamp(e.gamma || 0, -45, 45);

      const now = performance.now();
      const dt = Math.max(0.016, (now - (lastOrientationTsRef.current || now - 33)) / 1000);
      const dist = angularDistanceSphericalDeg(
        lastPoseRef.current.yaw,
        lastPoseRef.current.pitch,
        yaw,
        pitch
      );
      const vel = Math.min(180, dist / dt);
      lastOrientationTsRef.current = now;
      lastPoseRef.current = { yaw, pitch };

      setLivePose({
        yaw: Number(yaw.toFixed(1)),
        pitch: Number(pitch.toFixed(1)),
        roll: Number(roll.toFixed(1)),
        angularVel: Math.round(vel),
      });
    };

    const handleMotion = (e: DeviceMotionEvent) => {
      const rr = e.rotationRate;
      if (!rr) return;
      const mag = Math.hypot(rr.alpha || 0, rr.beta || 0, rr.gamma || 0);
      if (mag > 0.5) {
        setLivePose((prev) => ({ ...prev, angularVel: Math.round(mag) }));
      }
    };

    window.addEventListener('deviceorientation', handleOrientation);
    window.addEventListener('devicemotion', handleMotion);

    const fallbackTimer = window.setTimeout(() => {
      if (!gotSample) {
        setSensorMode('manual');
        setLastFeedback('حسگر جهت در این دستگاه فعال نبود؛ حالت تصویربرداری دستی با کنترل هم‌پوشانی فعال شد.');
      }
    }, 1800);

    return () => {
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('deviceorientation', handleOrientation);
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, [sensorMode, iosPermissionNeeded]);

  const handleRequestIosPermission = async () => {
    try {
      const devOr = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof devOr?.requestPermission === 'function') {
        const res = await devOr.requestPermission();
        if (res === 'granted') {
          setIosPermissionNeeded(false);
          setSensorMode('auto_sensor');
          return;
        }
      }
      setSensorMode('manual');
      setIosPermissionNeeded(false);
    } catch {
      setSensorMode('manual');
      setIosPermissionNeeded(false);
    }
  };

  // Determine remaining uncovered slots & nearest target slot
  const remainingSlots = useMemo(() => {
    return targetSlots.filter((slot) => {
      return !frames.some(
        (f) =>
          angularDistanceSphericalDeg(
            f.sensorYawDeg,
            f.sensorPitchDeg,
            slot.yawDeg,
            slot.pitchDeg
          ) <= 22
      );
    });
  }, [targetSlots, frames]);

  const nearestSlot = useMemo(() => {
    if (remainingSlots.length === 0) return null;
    if (sensorMode === 'manual') return remainingSlots[0];
    let best = remainingSlots[0];
    let bestDist = Infinity;
    for (const s of remainingSlots) {
      const d = angularDistanceSphericalDeg(livePose.yaw, livePose.pitch, s.yawDeg, s.pitchDeg);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }, [remainingSlots, sensorMode, livePose.yaw, livePose.pitch]);

  const nearestDistanceDeg = useMemo(() => {
    if (!nearestSlot || sensorMode === 'manual') return 0;
    return Math.round(
      angularDistanceSphericalDeg(livePose.yaw, livePose.pitch, nearestSlot.yawDeg, nearestSlot.pitchDeg)
    );
  }, [nearestSlot, sensorMode, livePose.yaw, livePose.pitch]);

  const captureFrameBlob = useCallback(async (): Promise<{
    blob: Blob;
    width: number;
    height: number;
    rgba: Uint8ClampedArray;
  }> => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      throw new Error('تصویر زنده دوربین هنوز آماده نیست.');
    }

    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const targetW = Math.min(1440, vw);
    const targetH = Math.round((targetW * vh) / vw);

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }
    const canvas = captureCanvasRef.current;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('خطا در خواندن فریم دوربین.');
    ctx.drawImage(video, 0, 0, targetW, targetH);

    // Sample downscaled RGBA for quality check
    const smallW = 240;
    const smallH = Math.round((smallW * targetH) / targetW);
    if (!analysisCanvasRef.current) {
      analysisCanvasRef.current = document.createElement('canvas');
    }
    const aCanvas = analysisCanvasRef.current;
    aCanvas.width = smallW;
    aCanvas.height = smallH;
    const aCtx = aCanvas.getContext('2d', { willReadFrequently: true });
    aCtx?.drawImage(canvas, 0, 0, smallW, smallH);
    const rgba = aCtx
      ? aCtx.getImageData(0, 0, smallW, smallH).data
      : new Uint8ClampedArray(smallW * smallH * 4);

    let blob: Blob | null = null;
    if (imageCaptureRef.current?.takePhoto) {
      try {
        blob = await imageCaptureRef.current.takePhoto();
      } catch {
        blob = null;
      }
    }
    if (!blob) {
      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('تبدیل فریم به تصویر ناموفق بود.'))),
          'image/jpeg',
          0.9
        );
      });
    }

    return { blob, width: targetW, height: targetH, rgba };
  }, []);

  const performCapture = useCallback(
    async (isAuto: boolean) => {
      if (capturingNow || pausedForWalk || cameraStatus !== 'active') return;
      setCapturingNow(true);

      try {
        const { blob, width, height, rgba } = await captureFrameBlob();
        const smallW = 240;
        const smallH = Math.round((smallW * height) / width);
        const analysis = analyzeFrameQuality(
          rgba,
          smallW,
          smallH,
          livePose.angularVel,
          prevFeaturesRef.current
        );
        setLiveMetrics(analysis.metrics);

        if (isAuto && !analysis.metrics.passed) {
          setLastFeedback(analysis.metrics.warnings[0] || 'کیفیت فریم برای ثبت خودکار مناسب نبود.');
          return;
        }

        // In manual sensorless mode, assign estimated step yaw from nearest target slot while preserving 0 sensor drift flag if needed
        const targetSlot = nearestSlot;
        const yawToRecord =
          sensorMode === 'auto_sensor' && sensorReady
            ? livePose.yaw
            : targetSlot?.yawDeg ?? wrapDeg180(frames.length * 40);
        const pitchToRecord =
          sensorMode === 'auto_sensor' && sensorReady
            ? livePose.pitch
            : targetSlot?.pitchDeg ?? 0;
        const rollToRecord = sensorMode === 'auto_sensor' && sensorReady ? livePose.roll : 0;

        // Prevent accidental duplicate angle shots when sensors are active
        if (sensorMode === 'auto_sensor' && sensorReady) {
          const isDuplicate = frames.some(
            (f) =>
              angularDistanceSphericalDeg(
                f.sensorYawDeg,
                f.sensorPitchDeg,
                yawToRecord,
                pitchToRecord
              ) < 15
          );
          if (isDuplicate && isAuto) {
            setLastFeedback('این زاویه قبلاً ثبت شده است؛ به نقطه راهنمای بعدی بچرخید.');
            return;
          }
        }

        // In manual mode, warn if visual overlap with previous shot is too low (< 12%) after first shot
        if (
          sensorMode === 'manual' &&
          frames.length > 0 &&
          analysis.metrics.overlapEstimatePct < 10 &&
          isAuto
        ) {
          setLastFeedback('هم‌پوشانی تصویر با شات قبلی بسیار کم است؛ گوشی را کمی برگردانید.');
          return;
        }

        const frameId = `frm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const blobKey = `${projectId}:${space.id}:${frameId}`;
        const record: VisionFrameRecord = {
          id: frameId,
          projectId,
          spaceId: space.id,
          slotId: targetSlot?.id || `free_${frames.length}`,
          ring: targetSlot?.ring || 'horizon',
          sensorYawDeg: yawToRecord,
          sensorPitchDeg: pitchToRecord,
          sensorRollDeg: rollToRecord,
          hfovDeg: DEFAULT_HFOV,
          vfovDeg: DEFAULT_VFOV,
          width,
          height,
          imageBlobKey: blobKey,
          metrics: analysis.metrics,
          capturedAt: new Date().toISOString(),
        };

        await visionDb.saveFrame(record, blob);
        prevFeaturesRef.current = analysis.features;
        const thumbUrl = thumbRegistryRef.current.createOrGet(blobKey, blob);
        setThumbUrls((prev) => ({ ...prev, [frameId]: thumbUrl }));
        setFrames((prev) => [...prev, record]);
        setLastFeedback(
          analysis.metrics.warnings[0] ||
            `تصویر زاویه ${directionLabelFa(yawToRecord, pitchToRecord)} ذخیره شد.`
        );
      } catch (err) {
        setLastFeedback(err instanceof Error ? err.message : 'خطا در ثبت فریم.');
      } finally {
        setCapturingNow(false);
      }
    },
    [
      capturingNow,
      pausedForWalk,
      cameraStatus,
      captureFrameBlob,
      livePose.angularVel,
      livePose.yaw,
      livePose.pitch,
      livePose.roll,
      nearestSlot,
      sensorMode,
      sensorReady,
      frames,
      projectId,
      space.id,
    ]
  );

  // Live quality telemetry loop (~2.5 Hz) + Auto-Capture trigger when locked onto guide target
  useEffect(() => {
    if (cameraStatus !== 'active' || pausedForWalk) return;

    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || capturingNow) return;

      const w = 200;
      const h = Math.round((w * (video.videoHeight || 720)) / (video.videoWidth || 1280));
      if (!analysisCanvasRef.current) {
        analysisCanvasRef.current = document.createElement('canvas');
      }
      const c = analysisCanvasRef.current;
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, w, h);
      const rgba = ctx.getImageData(0, 0, w, h).data;

      const { metrics } = analyzeFrameQuality(
        rgba,
        w,
        h,
        livePose.angularVel,
        prevFeaturesRef.current
      );
      setLiveMetrics(metrics);

      // Auto-capture when sensors are ready, aligned within 8deg of a remaining guide target, steady & sharp
      if (
        autoCaptureEnabled &&
        sensorMode === 'auto_sensor' &&
        sensorReady &&
        nearestSlot &&
        nearestDistanceDeg <= 8 &&
        metrics.passed &&
        livePose.angularVel <= 14
      ) {
        performCapture(true);
      }
    }, 420);

    return () => window.clearInterval(interval);
  }, [
    cameraStatus,
    pausedForWalk,
    capturingNow,
    livePose.angularVel,
    autoCaptureEnabled,
    sensorMode,
    sensorReady,
    nearestSlot,
    nearestDistanceDeg,
    performCapture,
  ]);

  const handleDeleteFrame = async (frame: VisionFrameRecord) => {
    await visionDb.deleteFrame(frame.id, frame.imageBlobKey);
    thumbRegistryRef.current.revokeKey(frame.imageBlobKey);
    setFrames((prev) => prev.filter((f) => f.id !== frame.id));
    setThumbUrls((prev) => {
      const copy = { ...prev };
      delete copy[frame.id];
      return copy;
    });
  };

  const progressPct = Math.min(
    100,
    Math.round(((targetSlots.length - remainingSlots.length) / Math.max(1, targetSlots.length)) * 100)
  );

  // Compute screen reticle offset relative to live sensor orientation
  const reticleOffset = useMemo(() => {
    if (!nearestSlot || sensorMode === 'manual') return { x: 0, y: 0, locked: false };
    const dyaw = wrapDeg180(nearestSlot.yawDeg - livePose.yaw);
    const dpitch = nearestSlot.pitchDeg - livePose.pitch;
    const x = clamp((dyaw / (DEFAULT_HFOV * 0.5)) * 42, -44, 44);
    const y = clamp((-dpitch / (DEFAULT_VFOV * 0.5)) * 40, -42, 42);
    return { x, y, locked: Math.hypot(dyaw, dpitch) <= 8 };
  }, [nearestSlot, sensorMode, livePose.yaw, livePose.pitch]);

  const content = (
    <div
      dir="rtl"
      data-testid="vision-camera-studio"
      className="fixed inset-0 z-[100] bg-[#141416] text-white flex flex-col select-none"
    >
      {/* Top Studio Header */}
      <header className="relative z-20 flex items-center justify-between gap-2 px-4 py-3 bg-[#141416]/90 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="خروج از دوربین"
            className="w-11 h-11 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white flex items-center justify-center shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-white truncate">
              تصویربرداری: {space.name}
            </h2>
            <p className="text-[11px] text-[#B8B8C2] truncate">
              {recaptureSectors && recaptureSectors.length > 0
                ? `تکمیل زوایای ناقص (${frames.length} شات)`
                : space.isMandatoryStart
                ? 'نقطه شروع تور (درب ورودی) · در جای خود بچرخید'
                : 'در یک نقطه ثابت حول مرکز گوشی بچرخید'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPausedForWalk((p) => !p)}
            className={`min-h-[44px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
              pausedForWalk
                ? 'bg-[#ECB122] text-[#141416]'
                : 'bg-[#24242B] hover:bg-[#32323B] text-white'
            }`}
          >
            {pausedForWalk ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            <span className="hidden sm:inline">{pausedForWalk ? 'ادامه ثبت' : 'مکث جابه‌جایی'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              setSensorMode((m) => (m === 'auto_sensor' ? 'manual' : 'auto_sensor'))
            }
            className="min-h-[44px] px-3 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Compass className="w-4 h-4 text-[#ECB122]" />
            <span>{sensorMode === 'manual' ? 'حالت دستی' : 'حالت حسگر'}</span>
          </button>
        </div>
      </header>

      {/* Camera Viewport Stage */}
      <div className="relative flex-1 overflow-hidden bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="w-full h-full object-cover"
        />

        {/* Paused Overlay for Walking Between Points */}
        {pausedForWalk && (
          <div className="absolute inset-0 z-30 bg-[#141416]/90 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center space-y-4">
            <Pause className="w-10 h-10 text-[#ECB122]" />
            <h3 className="text-lg font-extrabold text-white">راهنمای ثبت موقتاً متوقف است</h3>
            <p className="text-xs sm:text-sm text-[#B8B8C2] max-w-md leading-7">
              می‌توانید به مرکز نقطه بعدی بروید. پس از ایستادن در موقعیت جدید، «ادامه ثبت» را بزنید و گوشی را در همان نقطه بچرخانید.
            </p>
            <button
              type="button"
              onClick={() => setPausedForWalk(false)}
              className="min-h-[48px] px-6 rounded-xl bg-[#ECB122] text-[#141416] text-sm font-extrabold inline-flex items-center gap-2"
            >
              <Play className="w-4 h-4" />
              <span>ادامه تصویربرداری</span>
            </button>
          </div>
        )}

        {/* Camera Denied / Unavailable Overlay */}
        {(cameraStatus === 'denied' || cameraStatus === 'unavailable') && (
          <div className="absolute inset-0 z-30 bg-[#141416]/95 flex flex-col items-center justify-center p-6 text-center space-y-4">
            <ShieldAlert className="w-11 h-11 text-[#ECB122]" />
            <h3 className="text-base font-extrabold text-white">دوربین زنده در دسترس نیست</h3>
            <p className="text-xs text-[#B8B8C2] max-w-md leading-6">{cameraError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 rounded-xl bg-[#24242B] text-white text-xs font-bold"
              >
                بازگشت به استودیو
              </button>
            </div>
          </div>
        )}

        {/* iOS Motion/Orientation Permission Banner */}
        {iosPermissionNeeded && cameraStatus === 'active' && (
          <div className="absolute top-4 inset-x-4 max-w-md mx-auto z-30 bg-[#1B1B1F]/95 border border-[#ECB122] rounded-2xl p-4 text-center space-y-3">
            <p className="text-xs text-white leading-6">
              برای راهنمای هوشمند چرخش در آیفون، اجازه دسترسی به حسگرهای حرکتی را تایید کنید.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleRequestIosPermission}
                className="min-h-[44px] px-4 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold"
              >
                فعال‌سازی حسگر گوشی
              </button>
              <button
                type="button"
                onClick={() => {
                  setIosPermissionNeeded(false);
                  setSensorMode('manual');
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[#24242B] text-white text-xs font-bold"
              >
                ادامه با حالت دستی
              </button>
            </div>
          </div>
        )}

        {/* Live Reticle & Target Sphere Guide */}
        {cameraStatus === 'active' && !pausedForWalk && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {/* Fixed Center Optical Reticle */}
            <div
              className={`w-20 h-20 rounded-full border-2 transition-colors flex items-center justify-center ${
                reticleOffset.locked || (sensorMode === 'manual' && liveMetrics.passed)
                  ? 'border-[#ECB122] bg-[#ECB122]/15'
                  : 'border-white/60'
              }`}
            >
              <div className="w-2.5 h-2.5 rounded-full bg-[#ECB122]" />
            </div>

            {/* Moving Target Dot */}
            {sensorMode === 'auto_sensor' && sensorReady && nearestSlot && (
              <div
                className="absolute w-11 h-11 rounded-full border-2 border-[#ECB122] bg-[#141416]/70 flex items-center justify-center transition-transform duration-75"
                style={{
                  transform: `translate(${reticleOffset.x}vw, ${reticleOffset.y}vh)`,
                }}
              >
                <span className="text-[10px] font-extrabold text-[#ECB122]">هدف</span>
              </div>
            )}
          </div>
        )}

        {/* Live Alerts & Coverage Status Pill */}
        {cameraStatus === 'active' && !pausedForWalk && (
          <div className="absolute top-4 inset-x-4 z-20 flex flex-col items-center gap-2 pointer-events-none">
            <div className="bg-[#141416]/85 border border-white/15 backdrop-blur-md rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-center gap-3 text-xs">
              <span className="font-extrabold text-[#ECB122] tabular-nums">
                {frames.length} شات ثبت‌شده · {progressPct}٪ نقاط راهنما
              </span>
              {nearestSlot && (
                <span className="text-white font-semibold">
                  هدف بعدی: {nearestSlot.labelFa}
                </span>
              )}
              {sensorMode === 'manual' && frames.length > 0 && (
                <span className="text-[#B8B8C2] tabular-nums">
                  هم‌پوشانی: {liveMetrics.overlapEstimatePct}٪
                </span>
              )}
            </div>

            {(liveMetrics.warnings.length > 0 || lastFeedback) && (
              <div
                className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                  liveMetrics.warnings.length > 0
                    ? 'bg-[#9E2A2B]/90 border-[#F87171]/50 text-white'
                    : 'bg-[#1B1B1F]/90 border-[#ECB122]/40 text-white'
                }`}
              >
                {liveMetrics.warnings.length > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-[#FDE047] shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#ECB122] shrink-0" />
                )}
                <span>{liveMetrics.warnings[0] || lastFeedback}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Captured Thumbnails Strip + Capture Controls Footer */}
      <footer className="relative z-20 bg-[#141416] border-t border-white/10 px-4 py-3 space-y-3">
        {frames.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {frames.map((fr, idx) => (
              <div
                key={fr.id}
                className="relative w-16 h-11 rounded-lg overflow-hidden border border-white/15 bg-[#1B1B1F] shrink-0"
              >
                {thumbUrls[fr.id] ? (
                  <img
                    src={thumbUrls[fr.id]}
                    alt={`فریم ${idx + 1}`}
                    className="w-full h-full object-cover"
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => handleDeleteFrame(fr)}
                  aria-label={`حذف فریم ${idx + 1}`}
                  className="absolute top-0.5 left-0.5 w-5 h-5 rounded bg-black/75 text-white flex items-center justify-center"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-3">
          {/* Auto-capture toggle (only relevant in sensor mode) */}
          <button
            type="button"
            onClick={() => setAutoCaptureEnabled((v) => !v)}
            disabled={sensorMode === 'manual'}
            className="min-h-[48px] px-3.5 rounded-xl bg-[#24242B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
          >
            <RotateCcw className="w-4 h-4 text-[#ECB122]" />
            <span className="hidden sm:inline">
              {autoCaptureEnabled ? 'ثبت خودکار روشن' : 'ثبت خودکار خاموش'}
            </span>
          </button>

          {/* Primary Shutter Button (explicit manual shot OR fallback trigger) */}
          <button
            type="button"
            onClick={() => performCapture(false)}
            disabled={cameraStatus !== 'active' || pausedForWalk || capturingNow}
            aria-label="ثبت عکس"
            className="w-16 h-16 rounded-full bg-[#ECB122] hover:bg-[#DFA314] disabled:opacity-40 text-[#141416] flex items-center justify-center shadow-lg border-4 border-white/20 shrink-0"
          >
            <Camera className="w-7 h-7" />
          </button>

          {/* Finish & Stitch CTA */}
          <button
            type="button"
            onClick={() => onFinishAndStitch(frames)}
            disabled={frames.length < 2}
            className="min-h-[48px] px-4 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] disabled:opacity-40 text-[#141416] text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5"
          >
            <Sparkles className="w-4 h-4" />
            <span>ساخت پانوراما ({frames.length})</span>
          </button>
        </div>
      </footer>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
}
