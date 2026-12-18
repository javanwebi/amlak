import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowLeftCircle,
  ArrowRightCircle,
  ArrowUpCircle,
  Camera,
  CheckCircle2,
  Compass,
  Grid,
  MoveRight,
  Pause,
  Play,
  PlusCircle,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  CAPTURE_DIRECTIONS_META,
  type CalibrationProfile,
  type CameraLensInfo,
  type CaptureDirection,
  type DirectionSlotState,
  type MissingCoverageSector,
  type VisionCaptureNode,
  type VisionFrameMetrics,
  type VisionFrameRecord,
  type VisionSpace,
} from '../types';
import {
  calibrateCameraFov,
  enumerateCameraLenses,
  needsSupplementalCoverageShots,
} from '../capabilities';
import {
  angularDistanceSphericalDeg,
  clamp,
  generateTargetSlots,
  wrapDeg180,
} from '../cv/captureMath';
import { type FeatureSet, analyzeFrameQuality } from '../cv/featureVision';
import { createDefaultDirectionsMap } from '../cv/navigationGraph';
import { ObjectUrlRegistry, visionDb } from '../storage/indexedDbStore';

export type NodePostCaptureAction = 'continue_same_space' | 'next_space' | 'complete_space';

export interface VisionCameraStudioProps {
  projectId: string;
  space: VisionSpace;
  node: VisionCaptureNode;
  nextSpaceName?: string;
  requiresIosPermission: boolean;
  recaptureSectors?: MissingCoverageSector[];
  onFinishAndStitch: (
    nodeId: string,
    frames: VisionFrameRecord[],
    directionsSnapshot: Record<CaptureDirection, DirectionSlotState>,
    action: NodePostCaptureAction,
    calibration?: CalibrationProfile
  ) => void;
  onClose: () => void;
}

const DEFAULT_HFOV = 68;
const DEFAULT_VFOV = 52;

function getDirectionIcon(dir: CaptureDirection) {
  switch (dir) {
    case 'front':
      return <Compass className="w-4 h-4" />;
    case 'right':
      return <ArrowRightCircle className="w-4 h-4" />;
    case 'left':
      return <ArrowLeftCircle className="w-4 h-4" />;
    case 'back':
      return <RefreshCw className="w-4 h-4" />;
    case 'ceiling':
      return <ArrowUpCircle className="w-4 h-4" />;
    case 'floor':
      return <ArrowDownCircle className="w-4 h-4" />;
  }
}

export function VisionCameraStudio({
  projectId,
  space,
  node,
  nextSpaceName,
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

  const [cameraStatus, setCameraStatus] = useState<
    'initializing' | 'active' | 'denied' | 'unavailable'
  >('initializing');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [availableLenses, setAvailableLenses] = useState<CameraLensInfo[]>([]);
  const [selectedLensId, setSelectedLensId] = useState<string>('');
  const [calibrationProfile, setCalibrationProfile] = useState<CalibrationProfile>(() =>
    calibrateCameraFov({ persist: false })
  );
  const [activeHfovDeg, setActiveHfovDeg] = useState<number>(DEFAULT_HFOV);
  const [activeVfovDeg, setActiveVfovDeg] = useState<number>(DEFAULT_VFOV);
  const [showGrid, setShowGrid] = useState(true);
  const [autoCaptureEnabled, setAutoCaptureEnabled] = useState(false);
  const [voiceGuideEnabled, setVoiceGuideEnabled] = useState(false);

  const [sensorMode, setSensorMode] = useState<'auto_sensor' | 'manual'>('auto_sensor');
  const [sensorReady, setSensorReady] = useState(false);
  const [iosPermissionNeeded, setIosPermissionNeeded] = useState(requiresIosPermission);
  const [pausedForWalk, setPausedForWalk] = useState(false);
  const [capturingNow, setCapturingNow] = useState(false);
  const [completionMenuOpen, setCompletionMenuOpen] = useState(false);
  const [supplementalMode, setSupplementalMode] = useState(false);

  const [frames, setFrames] = useState<VisionFrameRecord[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [activeDirection, setActiveDirection] = useState<CaptureDirection>(() => {
    const missing = recaptureSectors?.find((s) => s.suggestedDirection)?.suggestedDirection;
    return missing || 'front';
  });
  const [directionsState, setDirectionsState] = useState<Record<CaptureDirection, DirectionSlotState>>(
    () => {
      const base = createDefaultDirectionsMap();
      for (const meta of CAPTURE_DIRECTIONS_META) {
        const existing = node.directions?.[meta.direction];
        if (existing) base[meta.direction] = { ...existing };
      }
      if (recaptureSectors) {
        for (const sec of recaptureSectors) {
          if (sec.suggestedDirection && base[sec.suggestedDirection]) {
            base[sec.suggestedDirection] = {
              ...base[sec.suggestedDirection],
              status: 'needs_fix',
              issueReasonFa: `پوشش ناکافی در ${sec.labelFa}`,
            };
          }
        }
      }
      return base;
    }
  );

  // Live sensor pose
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

  // Recompute directions state coherently whenever frames change
  useEffect(() => {
    setDirectionsState((prev) => {
      const next = createDefaultDirectionsMap();
      for (const meta of CAPTURE_DIRECTIONS_META) {
        const dir = meta.direction;
        const prevSlot = prev[dir];
        const matchingFrames = frames.filter(
          (f) =>
            f.direction === dir ||
            angularDistanceSphericalDeg(
              f.sensorYawDeg,
              f.sensorPitchDeg,
              meta.targetYawDeg,
              meta.targetPitchDeg
            ) <= 26
        );
        const primary = matchingFrames[0];
        const supp = matchingFrames.slice(1).map((x) => x.id);
        const hasMissingWarning = recaptureSectors?.some((s) => s.suggestedDirection === dir);

        if (primary) {
          const needsFix = !primary.metrics.passed || Boolean(hasMissingWarning && supp.length === 0 && !supplementalMode);
          next[dir] = {
            ...prevSlot,
            direction: dir,
            status: needsFix ? 'needs_fix' : 'approved',
            primaryFrameId: primary.id,
            supplementalFrameIds: supp,
            thumbnailBlobKey: primary.imageBlobKey,
            issueReasonFa: !primary.metrics.passed
              ? primary.metrics.warnings[0] || 'کیفیت یا نور تصویر نیاز به اصلاح دارد.'
              : hasMissingWarning && supp.length === 0
              ? 'نیاز به ثبت زاویه تکمیلی برای پوشش کامل'
              : undefined,
          };
        } else {
          next[dir] = {
            ...prevSlot,
            direction: dir,
            status:
              dir === activeDirection
                ? 'capturing'
                : hasMissingWarning
                ? 'needs_fix'
                : 'unregistered',
            primaryFrameId: undefined,
            supplementalFrameIds: [],
            thumbnailBlobKey: undefined,
            issueReasonFa: hasMissingWarning ? 'این جهت هنوز پوشش کامل ندارد.' : undefined,
          };
        }
      }
      return next;
    });
  }, [frames, activeDirection, recaptureSectors, supplementalMode]);

  // Load saved frames for this node from IndexedDB
  useEffect(() => {
    let cancelled = false;
    const loadExisting = async () => {
      const existing = await visionDb.listFramesByNode(projectId, space.id, node.id);
      if (cancelled) return;
      setFrames(existing);
      const urls: Record<string, string> = {};
      for (const f of existing) {
        const asset = await visionDb.getBlobAsset(f.imageBlobKey);
        if (cancelled) return;
        if (asset) {
          urls[f.imageBlobKey] = thumbRegistryRef.current.createOrGet(f.imageBlobKey, asset.blob);
          urls[f.id] = urls[f.imageBlobKey];
        }
      }
      if (!cancelled) setThumbUrls(urls);
    };
    loadExisting();
    return () => {
      cancelled = true;
    };
  }, [projectId, space.id, node.id]);

  useEffect(() => {
    const reg = thumbRegistryRef.current;
    return () => {
      reg.revokeAll();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  const speakGuidance = useCallback(
    (text: string) => {
      if (!voiceGuideEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      try {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = 'fa-IR';
        utter.rate = 1.02;
        window.speechSynthesis.speak(utter);
      } catch {
        // ignore speech synthesis errors on restricted browsers
      }
    },
    [voiceGuideEnabled]
  );

  // Initialize real rear camera stream (automatically preferring genuine 0.5x ultra-wide lens when exposed)
  const startCameraStream = useCallback(async (preferredDeviceId?: string) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('unavailable');
      setCameraError('مرورگر این دستگاه دسترسی مستقیم به دوربین (MediaDevices) را ندارد.');
      return;
    }

    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    imageCaptureRef.current = null;
    setCameraStatus('initializing');

    try {
      const { lenses, preferredLens } = await enumerateCameraLenses();
      setAvailableLenses(lenses);
      const targetLens =
        lenses.find((l) => l.deviceId === preferredDeviceId) || preferredLens || null;

      let stream: MediaStream;
      if (targetLens) {
        setSelectedLensId(targetLens.deviceId);
        setActiveHfovDeg(targetLens.estimatedHfovDeg);
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              deviceId: { exact: targetLens.deviceId },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: 'environment' },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
          });
        }
      } else {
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
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        }
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }

      // Re-enumerate after permission grant to pick up newly unveiled device labels and calibrate FOV
      const afterEnum = await enumerateCameraLenses();
      const track = stream.getVideoTracks()[0];
      const settings = (track?.getSettings?.() || {}) as MediaTrackSettings & { zoom?: number };
      const matched = afterEnum.lenses.find(
        (l) => settings.deviceId && l.deviceId === settings.deviceId
      );
      if (afterEnum.lenses.length > 0) {
        setAvailableLenses(afterEnum.lenses);
        if (matched) setSelectedLensId(matched.deviceId);
      }
      const cal = calibrateCameraFov({
        lens: matched || targetLens,
        frameWidth: settings.width || 1280,
        frameHeight: settings.height || 720,
        zoomRatio: typeof settings.zoom === 'number' ? settings.zoom : 1,
        persist: true,
      });
      setCalibrationProfile(cal);
      setActiveHfovDeg(cal.hfovDeg);
      setActiveVfovDeg(cal.vfovDeg);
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
      const denied = err instanceof Error && err.name === 'NotAllowedError';
      setCameraStatus(denied ? 'denied' : 'unavailable');
      setCameraError(
        denied
          ? 'دسترسی به دوربین مسدود شده است؛ لطفاً از تنظیمات مرورگر اجازه دوربین را فعال کنید.'
          : 'دوربین فعال در دسترس نیست یا توسط برنامه دیگری اشغال شده است.'
      );
    }
  }, []);

  useEffect(() => {
    startCameraStream();
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      imageCaptureRef.current = null;
    };
  }, [startCameraStream]);

  // Sensor listeners (never fakes sensor alignment if sensors don't respond)
  useEffect(() => {
    if (sensorMode !== 'auto_sensor' || iosPermissionNeeded) return;

    let gotSample = false;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null) return;
      gotSample = true;
      setSensorReady(true);

      const rawAlpha = e.alpha;
      if (yawZeroRef.current === null) yawZeroRef.current = rawAlpha;
      const yaw = wrapDeg180(-(rawAlpha - yawZeroRef.current));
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
        setLastFeedback('حسگر جهت در این دستگاه فعال نبود؛ حالت دستی با راهنمای هم‌پوشانی فعال شد.');
      }
    }, 1600);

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
    } catch {
      // fall through
    }
    setSensorMode('manual');
    setIosPermissionNeeded(false);
  };

  const activeDirMeta = useMemo(
    () =>
      CAPTURE_DIRECTIONS_META.find((m) => m.direction === activeDirection) ||
      CAPTURE_DIRECTIONS_META[0],
    [activeDirection]
  );

  // Alignment calculation:
  // If real gyro active -> check angle distance to activeDirMeta + roll <= 6° + liveMetrics.passed
  // If sensorless manual mode -> check image quality + focus sharpness + not moving fast
  const alignmentEvaluation = useMemo(() => {
    const dyaw =
      sensorMode === 'auto_sensor' && sensorReady
        ? wrapDeg180(activeDirMeta.targetYawDeg - livePose.yaw)
        : 0;
    const dpitch =
      sensorMode === 'auto_sensor' && sensorReady
        ? activeDirMeta.targetPitchDeg - livePose.pitch
        : 0;
    const distDeg =
      sensorMode === 'auto_sensor' && sensorReady
        ? angularDistanceSphericalDeg(
            livePose.yaw,
            livePose.pitch,
            activeDirMeta.targetYawDeg,
            activeDirMeta.targetPitchDeg
          )
        : 0;
    const rollLevel =
      sensorMode !== 'auto_sensor' || !sensorReady || Math.abs(livePose.roll) <= 6;
    const angleAligned =
      sensorMode !== 'auto_sensor' || !sensorReady || distDeg <= 10;
    const readyGreen =
      cameraStatus === 'active' &&
      !pausedForWalk &&
      angleAligned &&
      rollLevel &&
      liveMetrics.passed;

    const reticleX =
      sensorMode === 'auto_sensor' && sensorReady
        ? clamp((dyaw / (activeHfovDeg * 0.5)) * 40, -42, 42)
        : 0;
    const reticleY =
      sensorMode === 'auto_sensor' && sensorReady
        ? clamp((-dpitch / (activeVfovDeg * 0.5)) * 38, -40, 40)
        : 0;

    return {
      dyaw,
      dpitch,
      distDeg: Math.round(distDeg),
      rollLevel,
      angleAligned,
      readyGreen,
      reticleX,
      reticleY,
    };
  }, [
    sensorMode,
    sensorReady,
    activeDirMeta,
    livePose,
    cameraStatus,
    pausedForWalk,
    liveMetrics.passed,
    activeHfovDeg,
    activeVfovDeg,
  ]);

  const existingHashes = useMemo(
    () =>
      frames
        .map((f) => f.metrics.dHash)
        .filter((h): h is string => typeof h === 'string' && h.length > 0),
    [frames]
  );

  const recommendedSlotTargetCount = useMemo(() => {
    const slots = generateTargetSlots(space.preset, activeHfovDeg, activeVfovDeg);
    return Math.max(6, slots.length);
  }, [space.preset, activeHfovDeg, activeVfovDeg]);

  const requiresExtraNarrowShots = useMemo(
    () => needsSupplementalCoverageShots(activeHfovDeg),
    [activeHfovDeg]
  );

  const captureFrameBlob = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      throw new Error('تصویر زنده دوربین هنوز آماده نیست.');
    }
    const vw = video.videoWidth || 1280;
    const vh = video.videoHeight || 720;
    const targetW = Math.min(1440, vw);
    const targetH = Math.round((targetW * vh) / vw);

    if (!captureCanvasRef.current) captureCanvasRef.current = document.createElement('canvas');
    const canvas = captureCanvasRef.current;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('خطا در خواندن تصویر دوربین.');
    ctx.drawImage(video, 0, 0, targetW, targetH);

    const smallW = 240;
    const smallH = Math.round((smallW * targetH) / targetW);
    if (!analysisCanvasRef.current) analysisCanvasRef.current = document.createElement('canvas');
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

  const handleCaptureClick = useCallback(async () => {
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
        prevFeaturesRef.current,
        supplementalMode ? [] : existingHashes
      );
      setLiveMetrics(analysis.metrics);

      // Determine orientation: live gyro if active, else selected 6-direction target (with subtle supplemental offset)
      const existingDirFrames = frames.filter((f) => f.direction === activeDirection);
      const suppYawOffset =
        supplementalMode || existingDirFrames.length > 0
          ? (existingDirFrames.length % 2 === 0 ? 1 : -1) * 32
          : 0;
      const suppPitchOffset =
        activeDirection === 'ceiling'
          ? -26
          : activeDirection === 'floor'
          ? 26
          : supplementalMode
          ? (existingDirFrames.length % 2 === 0 ? 28 : -28)
          : 0;

      const yawToRecord =
        sensorMode === 'auto_sensor' && sensorReady
          ? livePose.yaw
          : wrapDeg180(activeDirMeta.targetYawDeg + suppYawOffset);
      const pitchToRecord =
        sensorMode === 'auto_sensor' && sensorReady
          ? livePose.pitch
          : clamp(activeDirMeta.targetPitchDeg + suppPitchOffset, -85, 85);
      const rollToRecord = sensorMode === 'auto_sensor' && sensorReady ? livePose.roll : 0;

      const isReplacingPrimary =
        !supplementalMode && existingDirFrames.length === 1 && !existingDirFrames[0].metrics.passed;

      const frameId = `frm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const blobKey = `${projectId}:${space.id}:${node.id}:${frameId}`;
      const record: VisionFrameRecord = {
        id: frameId,
        projectId,
        spaceId: space.id,
        nodeId: node.id,
        direction: activeDirection,
        slotId: supplementalMode ? `supp_${activeDirection}_${existingDirFrames.length}` : `dir_${activeDirection}`,
        ring:
          activeDirection === 'ceiling'
            ? supplementalMode
              ? 'upper'
              : 'zenith'
            : activeDirection === 'floor'
            ? supplementalMode
              ? 'lower'
              : 'nadir'
            : supplementalMode
            ? suppPitchOffset >= 0
              ? 'upper'
              : 'lower'
            : 'horizon',
        sensorYawDeg: yawToRecord,
        sensorPitchDeg: pitchToRecord,
        sensorRollDeg: rollToRecord,
        hfovDeg: activeHfovDeg,
        vfovDeg: activeVfovDeg,
        width,
        height,
        imageBlobKey: blobKey,
        metrics: analysis.metrics,
        capturedAt: new Date().toISOString(),
      };

      // If retaking a defective direction in normal mode, delete previous defective primary shot cleanly
      if (isReplacingPrimary) {
        const old = existingDirFrames[0];
        await visionDb.deleteFrame(old.id, old.imageBlobKey);
        thumbRegistryRef.current.revokeKey(old.imageBlobKey);
      }

      await visionDb.saveFrame(record, blob);
      prevFeaturesRef.current = analysis.features;
      const thumbUrl = thumbRegistryRef.current.createOrGet(blobKey, blob);
      setThumbUrls((prev) => ({ ...prev, [blobKey]: thumbUrl, [frameId]: thumbUrl }));

      setFrames((prev) => {
        const base = isReplacingPrimary
          ? prev.filter((x) => x.id !== existingDirFrames[0].id)
          : prev;
        return [...base, record];
      });

      if (!analysis.metrics.passed) {
        const msg =
          analysis.metrics.warnings[0] ||
          `تصویر جهت «${activeDirMeta.labelFa}» نیازمند اصلاح است؛ می‌توانید دوباره بگیرید.`;
        setLastFeedback(msg);
        speakGuidance(msg);
      } else {
        setLastFeedback(`تصویر جهت «${activeDirMeta.labelFa}» با موفقیت ثبت شد.`);
        // Auto-advance selector cleanly to next unregistered direction if not in supplemental mode
        if (!supplementalMode) {
          const order = CAPTURE_DIRECTIONS_META.map((m) => m.direction);
          const curIdx = order.indexOf(activeDirection);
          let nextSelected: CaptureDirection | null = null;
          for (let offset = 1; offset <= order.length; offset++) {
            const candidate = order[(curIdx + offset) % order.length];
            if (directionsState[candidate]?.status !== 'approved' && candidate !== activeDirection) {
              nextSelected = candidate;
              setActiveDirection(candidate);
              break;
            }
          }
          if (nextSelected) {
            const nextLabel = CAPTURE_DIRECTIONS_META.find((m) => m.direction === nextSelected)?.labelFa;
            if (nextLabel) speakGuidance(`حالا دوربین را به سمت ${nextLabel} بچرخانید.`);
          } else {
            speakGuidance('تصویربرداری کامل شد. روی دکمه تکمیل نقطه بزنید.');
          }
        }
      }
      setSupplementalMode(false);
    } catch (err) {
      setLastFeedback(err instanceof Error ? err.message : 'خطا در ثبت تصویر.');
    } finally {
      setCapturingNow(false);
    }
  }, [
    capturingNow,
    pausedForWalk,
    cameraStatus,
    captureFrameBlob,
    livePose,
    frames,
    activeDirection,
    supplementalMode,
    sensorMode,
    sensorReady,
    activeDirMeta,
    projectId,
    space.id,
    node.id,
    activeHfovDeg,
    activeVfovDeg,
    directionsState,
    existingHashes,
    speakGuidance,
  ]);

  // Real-time live frame quality monitor (2.4 Hz)
  useEffect(() => {
    if (cameraStatus !== 'active' || pausedForWalk) return;
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || capturingNow) return;
      const w = 200;
      const h = Math.round((w * (video.videoHeight || 720)) / (video.videoWidth || 1280));
      if (!analysisCanvasRef.current) analysisCanvasRef.current = document.createElement('canvas');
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
        prevFeaturesRef.current,
        supplementalMode ? [] : existingHashes
      );
      setLiveMetrics(metrics);
    }, 420);
    return () => window.clearInterval(interval);
  }, [cameraStatus, pausedForWalk, capturingNow, livePose.angularVel, supplementalMode, existingHashes]);

  // Optional Auto-Capture when sensor alignment stays green for 480ms
  useEffect(() => {
    if (
      !autoCaptureEnabled ||
      !alignmentEvaluation.readyGreen ||
      sensorMode !== 'auto_sensor' ||
      !sensorReady ||
      capturingNow ||
      pausedForWalk ||
      supplementalMode ||
      directionsState[activeDirection]?.status === 'approved'
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      handleCaptureClick();
    }, 480);
    return () => window.clearTimeout(timer);
  }, [
    autoCaptureEnabled,
    alignmentEvaluation.readyGreen,
    sensorMode,
    sensorReady,
    capturingNow,
    pausedForWalk,
    supplementalMode,
    directionsState,
    activeDirection,
    handleCaptureClick,
  ]);

  const handleRetakeDirection = async (dir: CaptureDirection) => {
    const dirFrames = frames.filter((f) => f.direction === dir);
    for (const df of dirFrames) {
      await visionDb.deleteFrame(df.id, df.imageBlobKey);
      thumbRegistryRef.current.revokeKey(df.imageBlobKey);
    }
    setFrames((prev) => prev.filter((f) => f.direction !== dir));
    setActiveDirection(dir);
    setSupplementalMode(false);
    setLastFeedback(`آماده ثبت مجدد جهت «${CAPTURE_DIRECTIONS_META.find((m) => m.direction === dir)?.labelFa}».`);
  };

  const handleDeleteFrame = async (fr: VisionFrameRecord) => {
    await visionDb.deleteFrame(fr.id, fr.imageBlobKey);
    thumbRegistryRef.current.revokeKey(fr.imageBlobKey);
    setFrames((prev) => prev.filter((f) => f.id !== fr.id));
  };

  const approvedCount = CAPTURE_DIRECTIONS_META.filter(
    (m) => directionsState[m.direction]?.status === 'approved'
  ).length;
  const allSixReady = approvedCount >= 6;

  const content = (
    <div
      dir="rtl"
      data-testid="vision-camera-studio"
      data-active-direction={activeDirection}
      data-aligned-ready={alignmentEvaluation.readyGreen ? 'true' : 'false'}
      className="fixed inset-0 z-[100] bg-[#141416] text-white flex flex-col select-none"
    >
      {/* Top Studio Header + Real Rear Lens Selector */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 pt-[calc(env(safe-area-inset-top,0px)+10px)] bg-[#141416]/95 border-b border-white/10">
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
              {space.name}
            </h2>
            <p className="text-[11px] text-[#B8B8C2] truncate">
              {approvedCount}/۶ جهت · {frames.length}/{recommendedSlotTargetCount} شات ({Math.round(activeHfovDeg)}° لنز)
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Real Multi-Lens Switcher (only shown for detected physical camera devices) */}
          {availableLenses.length > 1 && (
            <div className="flex items-center gap-1 bg-[#1B1B1F] border border-white/15 rounded-xl p-1">
              {availableLenses.map((lens) => {
                const isSelected = lens.deviceId === selectedLensId;
                return (
                  <button
                    key={lens.deviceId}
                    type="button"
                    onClick={() => startCameraStream(lens.deviceId)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-extrabold transition-colors ${
                      isSelected
                        ? 'bg-[#ECB122] text-[#141416]'
                        : 'text-[#D4D4DF] hover:bg-[#24242B]'
                    }`}
                  >
                    {lens.estimatedZoomLabel} {lens.kind === 'ultra_wide' ? 'عریض' : ''}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => setAutoCaptureEnabled((a) => !a)}
            aria-label="ثبت خودکار هنگام تراز"
            aria-pressed={autoCaptureEnabled}
            className={`min-h-[40px] px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 ${
              autoCaptureEnabled ? 'bg-[#4ADE80] text-[#0E2416]' : 'bg-[#24242B] text-[#D4D4DF]'
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">ثبت خودکار</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setVoiceGuideEnabled((v) => {
                const next = !v;
                if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                  window.speechSynthesis.cancel();
                }
                return next;
              });
            }}
            aria-label="راهنمای صوتی فارسی"
            aria-pressed={voiceGuideEnabled}
            className={`w-10 h-10 rounded-xl flex items-center justify-center ${
              voiceGuideEnabled ? 'bg-[#ECB122] text-[#141416]' : 'bg-[#24242B] text-[#D4D4DF]'
            }`}
          >
            {voiceGuideEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => setShowGrid((g) => !g)}
            aria-label="خطوط راهنمای تراز"
            className={`w-10 h-10 rounded-xl flex items-center justify-center ${
              showGrid ? 'bg-[#24242B] text-[#ECB122]' : 'bg-[#1B1B1F] text-[#B8B8C2]'
            }`}
          >
            <Grid className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setPausedForWalk((p) => !p)}
            aria-label="مکث جابه‌جایی"
            className={`min-h-[40px] px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 ${
              pausedForWalk ? 'bg-[#ECB122] text-[#141416]' : 'bg-[#24242B] text-white'
            }`}
          >
            {pausedForWalk ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            <span className="hidden md:inline">{pausedForWalk ? 'ادامه' : 'مکث'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSensorMode((m) => (m === 'auto_sensor' ? 'manual' : 'auto_sensor'))}
            className="min-h-[40px] px-2.5 rounded-xl bg-[#24242B] text-white text-[11px] font-bold inline-flex items-center gap-1"
          >
            <Compass className="w-4 h-4 text-[#ECB122]" />
            <span>{sensorMode === 'manual' ? 'دستی' : 'حسگر'}</span>
          </button>
        </div>
      </header>

      {/* Main Camera Viewport + Live Alignment Overlay */}
      <div className="relative flex-1 overflow-hidden bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="w-full h-full object-cover"
        />

        {/* Alignment Grid Lines */}
        {showGrid && cameraStatus === 'active' && !pausedForWalk && (
          <div className="pointer-events-none absolute inset-0">
            <div className="absolute inset-x-0 top-1/3 h-px bg-white/15" />
            <div className="absolute inset-x-0 top-2/3 h-px bg-white/15" />
            <div className="absolute inset-y-0 left-1/3 w-px bg-white/15" />
            <div className="absolute inset-y-0 left-2/3 w-px bg-white/15" />
          </div>
        )}

        {/* Smart Camera Alignment HUD (Reticle + Horizon Tilt Bar + "آماده ثبت تصویر") */}
        {cameraStatus === 'active' && !pausedForWalk && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {/* Horizon Roll Balance Bar */}
            <div
              className={`w-44 h-0.5 rounded-full transition-colors ${
                alignmentEvaluation.readyGreen ? 'bg-[#4ADE80]' : 'bg-[#ECB122]/80'
              }`}
              style={{
                transform: `rotate(${sensorMode === 'auto_sensor' && sensorReady ? -livePose.roll : 0}deg)`,
              }}
            />

            {/* Center Optical Alignment Reticle */}
            <div
              className={`absolute w-24 h-24 rounded-full border-2 transition-colors flex flex-col items-center justify-center ${
                alignmentEvaluation.readyGreen
                  ? 'border-[#4ADE80] bg-[#4ADE80]/15 shadow-[0_0_24px_rgba(74,222,128,0.3)]'
                  : 'border-[#ECB122]/80 bg-[#141416]/25'
              }`}
            >
              <div
                className={`w-3 h-3 rounded-full ${
                  alignmentEvaluation.readyGreen ? 'bg-[#4ADE80]' : 'bg-[#ECB122]'
                }`}
              />
            </div>

            {/* Target Direction Indicator (moves when gyro is active) */}
            {sensorMode === 'auto_sensor' && sensorReady && !alignmentEvaluation.angleAligned && (
              <div
                className="absolute px-3 py-1 rounded-full border-2 border-[#ECB122] bg-[#141416]/85 text-[11px] font-extrabold text-[#ECB122] transition-transform duration-75"
                style={{
                  transform: `translate(${alignmentEvaluation.reticleX}vw, ${alignmentEvaluation.reticleY}vh)`,
                }}
              >
                {activeDirMeta.labelFa} ({alignmentEvaluation.distDeg}°)
              </div>
            )}
          </div>
        )}

        {/* Top Live Status Banner */}
        {cameraStatus === 'active' && !pausedForWalk && (
          <div className="absolute top-3 inset-x-3 z-20 flex flex-col items-center gap-2 pointer-events-none">
            <div
              className={`rounded-xl px-4 py-2 border backdrop-blur-md flex flex-wrap items-center justify-center gap-3 text-xs font-extrabold ${
                alignmentEvaluation.readyGreen
                  ? 'bg-[#163824]/90 border-[#4ADE80] text-[#4ADE80]'
                  : 'bg-[#141416]/85 border-white/15 text-white'
              }`}
            >
              {alignmentEvaluation.readyGreen ? (
                <>
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>آماده ثبت تصویر ({activeDirMeta.labelFa}) · دکمه ثبت را بزنید</span>
                </>
              ) : (
                <>
                  <Compass className="w-4 h-4 text-[#ECB122] shrink-0" />
                  <span>
                    جهت انتخاب‌شده: {activeDirMeta.labelFa} — {activeDirMeta.shortHintFa}
                  </span>
                </>
              )}
              {requiresExtraNarrowShots && allSixReady && frames.length < recommendedSlotTargetCount && (
                <span className="px-2 py-0.5 rounded bg-[#ECB122] text-[#141416] text-[10px]">
                  لنز باریک: ۲ شات گوشه برای پوشش کامل توصیه می‌شود
                </span>
              )}
            </div>

            {(liveMetrics.warnings.length > 0 || lastFeedback) && (
              <div
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-2 border ${
                  liveMetrics.warnings.length > 0
                    ? 'bg-[#9E2A2B]/90 border-[#F87171]/60 text-white'
                    : 'bg-[#1B1B1F]/90 border-[#ECB122]/45 text-white'
                }`}
              >
                {liveMetrics.warnings.length > 0 ? (
                  <AlertTriangle className="w-4 h-4 text-[#FDE047] shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-[#4ADE80] shrink-0" />
                )}
                <span>{liveMetrics.warnings[0] || lastFeedback}</span>
              </div>
            )}
          </div>
        )}

        {/* Walk Pause Overlay */}
        {pausedForWalk && (
          <div className="absolute inset-0 z-30 bg-[#141416]/90 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center space-y-4">
            <Pause className="w-10 h-10 text-[#ECB122]" />
            <h3 className="text-lg font-extrabold text-white">راهنمای ثبت موقتاً متوقف است</h3>
            <p className="text-xs sm:text-sm text-[#B8B8C2] max-w-md leading-7">
              می‌توانید به نقطه بعدی بروید. هنگام ایستادن در موقعیت جدید، «ادامه تصویربرداری» را بزنید و ۶ جهت را در همان نقطه بدون حرکت ثبت کنید.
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

        {/* iOS Sensor Permission Prompt */}
        {iosPermissionNeeded && cameraStatus === 'active' && (
          <div className="absolute top-16 inset-x-4 max-w-md mx-auto z-30 bg-[#1B1B1F]/95 border border-[#ECB122] rounded-2xl p-4 text-center space-y-3">
            <p className="text-xs text-white leading-6">
              برای تراز خودکار دوربین در آیفون، اجازه دسترسی به حسگر جهت را تایید کنید.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleRequestIosPermission}
                className="min-h-[44px] px-4 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold"
              >
                فعال‌سازی حسگر
              </button>
              <button
                type="button"
                onClick={() => {
                  setIosPermissionNeeded(false);
                  setSensorMode('manual');
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[#24242B] text-white text-xs font-bold"
              >
                ادامه دستی
              </button>
            </div>
          </div>
        )}

        {/* Camera Error Overlay */}
        {(cameraStatus === 'denied' || cameraStatus === 'unavailable') && (
          <div className="absolute inset-0 z-30 bg-[#141416]/95 flex flex-col items-center justify-center p-6 text-center space-y-4">
            <ShieldAlert className="w-11 h-11 text-[#ECB122]" />
            <h3 className="text-base font-extrabold text-white">دوربین زنده در دسترس نیست</h3>
            <p className="text-xs text-[#B8B8C2] max-w-md leading-6">{cameraError}</p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-5 rounded-xl bg-[#24242B] text-white text-xs font-bold"
            >
              بازگشت به مرحله ساخت تور
            </button>
          </div>
        )}

        {/* Node Completion 3-Choice Sheet */}
        {completionMenuOpen && (
          <div className="absolute inset-0 z-40 bg-[#141416]/92 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/45 p-5 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    پایان تصویربرداری {node.name} ({space.name})
                  </h3>
                  <p className="text-xs text-[#B8B8C2] mt-1 leading-6">
                    {approvedCount}/۶ جهت اصلی و {frames.length} تصویر آماده دوخت است. قدم بعدی شما چیست؟
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCompletionMenuOpen(false)}
                  aria-label="بازگشت به دوربین"
                  className="w-9 h-9 rounded-lg bg-[#24242B] text-white flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() =>
                    onFinishAndStitch(node.id, frames, directionsState, 'continue_same_space', calibrationProfile)
                  }
                  className="w-full min-h-[50px] px-4 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] border border-white/15 text-right flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-xs sm:text-sm font-extrabold text-white">
                      ادامه تصویربرداری در همین فضا
                    </div>
                    <div className="text-[11px] text-[#B8B8C2]">
                      ۱ تا ۲ متر جلوتر بروید و نقطه جدید برای حرکت خیابانی بسازید
                    </div>
                  </div>
                  <MoveRight className="w-5 h-5 text-[#ECB122] shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onFinishAndStitch(node.id, frames, directionsState, 'next_space', calibrationProfile)
                  }
                  className="w-full min-h-[50px] px-4 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-right flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-xs sm:text-sm font-extrabold">
                      حرکت به فضای بعدی{nextSpaceName ? ` (${nextSpaceName})` : ''}
                    </div>
                    <div className="text-[11px] text-[#2B2210] font-semibold">
                      دوخت این نقطه و شروع تصویربرداری فضای بعدی
                    </div>
                  </div>
                  <Sparkles className="w-5 h-5 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    onFinishAndStitch(node.id, frames, directionsState, 'complete_space', calibrationProfile)
                  }
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#141416] hover:bg-[#24242B] border border-[#4ADE80]/45 text-white text-right flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="text-xs sm:text-sm font-extrabold text-[#4ADE80]">
                      تکمیل این فضا
                    </div>
                    <div className="text-[11px] text-[#B8B8C2]">
                      ساخت پانورامای ۳۶۰° و بازگشت به مراحل ثبت تور
                    </div>
                  </div>
                  <CheckCircle2 className="w-5 h-5 text-[#4ADE80] shrink-0" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 6-Direction Graphic Selector + Captured Frames + Shutter Controls */}
      <footer className="relative z-20 bg-[#141416] border-t border-white/10 px-3 sm:px-4 py-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] space-y-2.5">
        {/* 6 Graphic Direction Tiles */}
        <div className="grid grid-cols-3 sm:grid-cols-6 gap-2" role="tablist" aria-label="جهت‌های تصویربرداری">
          {CAPTURE_DIRECTIONS_META.map((meta) => {
            const slot = directionsState[meta.direction];
            const isSelected = activeDirection === meta.direction;
            const thumb = slot?.thumbnailBlobKey ? thumbUrls[slot.thumbnailBlobKey] : undefined;

            const borderStyle =
              slot?.status === 'approved'
                ? 'border-[#4ADE80]'
                : slot?.status === 'needs_fix'
                ? 'border-[#F87171]'
                : isSelected
                ? 'border-[#ECB122]'
                : 'border-white/15';

            const statusBadge =
              slot?.status === 'approved'
                ? 'تأیید شده'
                : slot?.status === 'needs_fix'
                ? 'نیازمند اصلاح'
                : isSelected
                ? 'در حال تصویربرداری'
                : 'ثبت نشده';

            return (
              <div
                key={meta.direction}
                className={`relative rounded-xl border-2 overflow-hidden bg-[#1B1B1F] transition-all ${borderStyle} ${
                  isSelected ? 'ring-2 ring-[#ECB122]/40' : ''
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setActiveDirection(meta.direction);
                    setSupplementalMode(false);
                  }}
                  className="w-full min-h-[56px] p-2 flex items-center gap-2 text-right"
                >
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={meta.labelFa}
                      className="w-10 h-10 rounded-lg object-cover shrink-0 border border-white/15"
                    />
                  ) : (
                    <div
                      className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                        isSelected ? 'bg-[#ECB122] text-[#141416]' : 'bg-[#24242B] text-[#ECB122]'
                      }`}
                    >
                      {getDirectionIcon(meta.direction)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-extrabold text-white truncate">
                      {meta.labelFa}
                    </div>
                    <div
                      className={`text-[10px] truncate ${
                        slot?.status === 'approved'
                          ? 'text-[#4ADE80]'
                          : slot?.status === 'needs_fix'
                          ? 'text-[#F87171]'
                          : isSelected
                          ? 'text-[#ECB122]'
                          : 'text-[#9A9AA6]'
                      }`}
                    >
                      {statusBadge}
                    </div>
                  </div>
                </button>
                {slot?.primaryFrameId && (
                  <button
                    type="button"
                    onClick={() => handleRetakeDirection(meta.direction)}
                    aria-label={`ثبت مجدد ${meta.labelFa}`}
                    title={`ثبت مجدد ${meta.labelFa}`}
                    className="absolute top-1 left-1 w-6 h-6 rounded-md bg-black/75 hover:bg-[#9E2A2B] text-white flex items-center justify-center"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {/* Supplemental frames row if user took extra corner/ceiling/floor tiles */}
        {frames.length > 6 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {frames.slice(6).map((fr, idx) => (
              <div
                key={fr.id}
                className="relative w-12 h-9 rounded-lg overflow-hidden border border-white/15 shrink-0"
              >
                {thumbUrls[fr.id] && (
                  <img src={thumbUrls[fr.id]} alt={`تکمیلی ${idx + 1}`} className="w-full h-full object-cover" />
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteFrame(fr)}
                  aria-label={`حذف تصویر تکمیلی ${idx + 1}`}
                  className="absolute top-0.5 left-0.5 w-4 h-4 rounded bg-black/80 text-white flex items-center justify-center"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Bottom Primary Shutter & Action Bar */}
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setSupplementalMode((v) => !v)}
            className={`min-h-[46px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border ${
              supplementalMode
                ? 'bg-[#ECB122] text-[#141416] border-[#ECB122]'
                : 'bg-[#24242B] text-white border-white/10'
            }`}
          >
            <PlusCircle className="w-4 h-4" />
            <span className="hidden sm:inline">تصویر تکمیلی</span>
          </button>

          {/* Primary Manual Shutter Button (glows green when aligned & crisp) */}
          <button
            type="button"
            onClick={handleCaptureClick}
            disabled={cameraStatus !== 'active' || pausedForWalk || capturingNow}
            aria-label="ثبت تصویر"
            className={`h-14 px-6 rounded-full font-extrabold text-sm inline-flex items-center gap-2 shadow-lg transition-all disabled:opacity-40 ${
              alignmentEvaluation.readyGreen
                ? 'bg-[#4ADE80] hover:bg-[#3FCF72] text-[#0E2416] ring-4 ring-[#4ADE80]/30'
                : 'bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] ring-4 ring-white/15'
            }`}
          >
            <Camera className="w-5 h-5" />
            <span>
              {capturingNow
                ? 'در حال ثبت...'
                : alignmentEvaluation.readyGreen
                ? 'آماده ثبت'
                : 'ثبت تصویر'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setCompletionMenuOpen(true)}
            disabled={frames.length < 2}
            className={`min-h-[46px] px-4 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 disabled:opacity-40 ${
              allSixReady
                ? 'bg-[#4ADE80] text-[#0E2416]'
                : 'bg-[#ECB122] text-[#141416]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>تکمیل نقطه ({frames.length})</span>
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
