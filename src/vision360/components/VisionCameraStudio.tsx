import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  MoveRight,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  X,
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
} from '../capabilities';
import {
  type Mat3,
  angularDistanceSphericalDeg,
  clamp,
  eulerToRotMatrix,
  generateTargetSlots,
  rotateVec3,
  sphericalDirection,
  transposeMat3,
  w3cOrientationToCameraPose,
} from '../cv/captureMath';
import { type FeatureSet, analyzeFrameQuality } from '../cv/featureVision';
import {
  createDefaultDirectionsMap,
  findNearestDirectionForPose,
} from '../cv/navigationGraph';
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

const IDENTITY_MAT3: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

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
  const activeLensRef = useRef<CameraLensInfo | null>(null);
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
  const [activeHfovDeg, setActiveHfovDeg] = useState<number>(64);
  const [activeVfovDeg, setActiveVfovDeg] = useState<number>(50);
  const [voiceGuideEnabled, setVoiceGuideEnabled] = useState(false);

  const [sensorReady, setSensorReady] = useState(false);
  const [sensorUnsupported, setSensorUnsupported] = useState(false);
  const [iosPermissionNeeded, setIosPermissionNeeded] = useState(requiresIosPermission);
  const [pausedForWalk, setPausedForWalk] = useState(false);
  const [capturingNow, setCapturingNow] = useState(false);
  const [completionMenuOpen, setCompletionMenuOpen] = useState(false);

  const [frames, setFrames] = useState<VisionFrameRecord[]>([]);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});

  // Continuous SO(3) gimbal-lock-free live phone pose
  const yawZeroWorldRef = useRef<number | null>(null);
  const lastOrientationTsRef = useRef<number>(0);
  const lastPoseVecRef = useRef<{ yaw: number; pitch: number }>({ yaw: 0, pitch: 0 });
  const [livePose, setLivePose] = useState<{
    yaw: number;
    pitch: number;
    roll: number;
    angularVel: number;
    rotCamToWorld: Mat3;
  }>({
    yaw: 0,
    pitch: 0,
    roll: 0,
    angularVel: 0,
    rotCamToWorld: IDENTITY_MAT3,
  });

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

  // Calibrate FOV strictly from live <video> pixel dimensions (handles portrait vs landscape cleanly)
  const recalibrateFromVideoElement = useCallback(() => {
    const video = videoRef.current;
    const track = streamRef.current?.getVideoTracks()[0];
    const settings = (track?.getSettings?.() || {}) as MediaTrackSettings & { zoom?: number };
    const w = video?.videoWidth || settings.width || 1280;
    const h = video?.videoHeight || settings.height || 720;
    if (w <= 0 || h <= 0) return;

    const cal = calibrateCameraFov({
      lens: activeLensRef.current,
      frameWidth: w,
      frameHeight: h,
      zoomRatio: typeof settings.zoom === 'number' ? settings.zoom : 1,
      persist: true,
    });
    setCalibrationProfile(cal);
    setActiveHfovDeg(cal.hfovDeg);
    setActiveVfovDeg(cal.vfovDeg);
  }, []);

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
        // ignore speech errors
      }
    },
    [voiceGuideEnabled]
  );

  // Initialize rear camera stream & automatically prefer widest available rear lens
  const startCameraStream = useCallback(
    async (preferredDeviceId?: string) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStatus('unavailable');
        setCameraError('مرورگر این دستگاه دسترسی مستقیم به دوربین ندارد.');
        return;
      }

      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setCameraStatus('initializing');

      try {
        const { lenses, preferredLens } = await enumerateCameraLenses();
        setAvailableLenses(lenses);
        const targetLens =
          lenses.find((l) => l.deviceId === preferredDeviceId) || preferredLens || null;
        activeLensRef.current = targetLens;

        let stream: MediaStream;
        if (targetLens) {
          setSelectedLensId(targetLens.deviceId);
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

        const afterEnum = await enumerateCameraLenses();
        const track = stream.getVideoTracks()[0];
        const settings = (track?.getSettings?.() || {}) as MediaTrackSettings & { zoom?: number };
        const matched = afterEnum.lenses.find(
          (l) => settings.deviceId && l.deviceId === settings.deviceId
        );
        if (afterEnum.lenses.length > 0) {
          setAvailableLenses(afterEnum.lenses);
          if (matched) {
            setSelectedLensId(matched.deviceId);
            activeLensRef.current = matched;
          }
        }
        recalibrateFromVideoElement();
        setCameraStatus('active');
      } catch (err) {
        const denied = err instanceof Error && err.name === 'NotAllowedError';
        setCameraStatus(denied ? 'denied' : 'unavailable');
        setCameraError(
          denied
            ? 'دسترسی به دوربین مسدود است؛ لطفاً از تنظیمات مرورگر اجازه دوربین را فعال کنید.'
            : 'دوربین فعال در دسترس نیست یا توسط برنامه دیگری اشغال شده است.'
        );
      }
    },
    [recalibrateFromVideoElement]
  );

  useEffect(() => {
    startCameraStream();
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [startCameraStream]);

  // Gimbal-lock-free W3C DeviceOrientation SO(3) sensor tracking
  useEffect(() => {
    if (iosPermissionNeeded || sensorUnsupported) return;

    let gotSample = false;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null) return;
      gotSample = true;
      setSensorReady(true);

      const screenAngle =
        typeof window.screen?.orientation?.angle === 'number'
          ? window.screen.orientation.angle
          : 0;

      const firstPose = w3cOrientationToCameraPose({
        alphaDeg: e.alpha,
        betaDeg: e.beta,
        gammaDeg: e.gamma ?? 0,
        screenAngleDeg: screenAngle,
        yawZeroWorldDeg: yawZeroWorldRef.current ?? undefined,
      });

      if (yawZeroWorldRef.current === null) {
        yawZeroWorldRef.current = firstPose.worldYawDeg;
      }

      const now = performance.now();
      const dt = Math.max(0.016, (now - (lastOrientationTsRef.current || now - 33)) / 1000);
      const dist = angularDistanceSphericalDeg(
        lastPoseVecRef.current.yaw,
        lastPoseVecRef.current.pitch,
        firstPose.yawDeg,
        firstPose.pitchDeg
      );
      const vel = Math.min(180, dist / dt);
      lastOrientationTsRef.current = now;
      lastPoseVecRef.current = { yaw: firstPose.yawDeg, pitch: firstPose.pitchDeg };

      setLivePose({
        yaw: Number(firstPose.yawDeg.toFixed(1)),
        pitch: Number(firstPose.pitchDeg.toFixed(1)),
        roll: Number(firstPose.rollDeg.toFixed(1)),
        angularVel: Math.round(vel),
        rotCamToWorld: firstPose.rotCamToWorld,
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
        setSensorUnsupported(true);
      }
    }, 1500);

    return () => {
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('deviceorientation', handleOrientation);
      window.removeEventListener('devicemotion', handleMotion);
    };
  }, [iosPermissionNeeded, sensorUnsupported]);

  const handleRequestIosPermission = async () => {
    try {
      const devOr = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof devOr?.requestPermission === 'function') {
        const res = await devOr.requestPermission();
        if (res === 'granted') {
          setIosPermissionNeeded(false);
          setSensorUnsupported(false);
          return;
        }
      }
    } catch {
      // fall through
    }
    setSensorUnsupported(true);
    setIosPermissionNeeded(false);
  };

  // Overlapping spherical scan blueprint adapted to phone aspect & calibrated FOV
  const targetSlots = useMemo(
    () => generateTargetSlots(space.preset, activeHfovDeg, activeVfovDeg),
    [space.preset, activeHfovDeg, activeVfovDeg]
  );

  // Track which overlapping target dots have already been covered cleanly
  const coveredSlotIds = useMemo(() => {
    const set = new Set<string>();
    const passFrames = frames.filter((f) => f.metrics.passed);
    for (const slot of targetSlots) {
      const hit = passFrames.some(
        (f) =>
          f.slotId === slot.id ||
          angularDistanceSphericalDeg(
            f.sensorYawDeg,
            f.sensorPitchDeg,
            slot.yawDeg,
            slot.pitchDeg
          ) <= 21
      );
      if (hit) set.add(slot.id);
    }
    return set;
  }, [frames, targetSlots]);

  const remainingSlots = useMemo(() => {
    const uncovered = targetSlots.filter((s) => !coveredSlotIds.has(s.id));
    if (!recaptureSectors || recaptureSectors.length === 0) return uncovered;
    // Prioritize recapture sectors first when repairing gaps
    const priority = uncovered.filter((s) =>
      recaptureSectors.some(
        (m) =>
          m.ring === s.ring ||
          angularDistanceSphericalDeg(m.yawDeg, m.pitchDeg, s.yawDeg, s.pitchDeg) <= 35
      )
    );
    return priority.length > 0 ? priority : uncovered;
  }, [targetSlots, coveredSlotIds, recaptureSectors]);

  // Lock onto nearest uncovered dot in current ring progression (horizon -> upper -> lower -> zenith -> nadir)
  const activeTargetSlot = useMemo(() => {
    if (remainingSlots.length === 0) return null;
    if (!sensorReady || sensorUnsupported) {
      return remainingSlots[0];
    }
    const ringOrder = ['horizon', 'upper', 'lower', 'zenith', 'nadir'] as const;
    const activeRing = ringOrder.find((r) => remainingSlots.some((s) => s.ring === r)) || remainingSlots[0].ring;
    const pool = remainingSlots.filter((s) => s.ring === activeRing);
    let best = pool[0];
    let bestDist = Infinity;
    for (const s of pool) {
      const d = angularDistanceSphericalDeg(livePose.yaw, livePose.pitch, s.yawDeg, s.pitchDeg);
      if (d < bestDist) {
        bestDist = d;
        best = s;
      }
    }
    return best;
  }, [remainingSlots, sensorReady, sensorUnsupported, livePose.yaw, livePose.pitch]);

  // Project active target sphere point into live camera frame via 3D inverse rotation
  const alignmentEvaluation = useMemo(() => {
    if (!activeTargetSlot) {
      return {
        distDeg: 0,
        rollLevel: true,
        angleAligned: true,
        readyGreen: false,
        inFrontOfCamera: true,
        targetOffsetX: 0,
        targetOffsetY: 0,
        hintFa: 'اسکن این نقطه کامل شد؛ دکمه پایان اسکن را بزنید.',
      };
    }

    if (!sensorReady || sensorUnsupported) {
      return {
        distDeg: 0,
        rollLevel: true,
        angleAligned: true,
        readyGreen: cameraStatus === 'active' && !pausedForWalk && liveMetrics.passed,
        inFrontOfCamera: true,
        targetOffsetX: 0,
        targetOffsetY: 0,
        hintFa: `گام بعدی: دوربین را به سمت ${activeTargetSlot.labelFa} بگیرید و ثبت کنید`,
      };
    }

    const worldTarget = sphericalDirection(activeTargetSlot.yawDeg, activeTargetSlot.pitchDeg);
    const camLocal = rotateVec3(transposeMat3(livePose.rotCamToWorld), worldTarget);
    const distDeg = angularDistanceSphericalDeg(
      livePose.yaw,
      livePose.pitch,
      activeTargetSlot.yawDeg,
      activeTargetSlot.pitchDeg
    );

    const tanHalfH = Math.tan(((activeHfovDeg * Math.PI) / 180) * 0.5);
    const tanHalfV = Math.tan(((activeVfovDeg * Math.PI) / 180) * 0.5);
    const zSafe = Math.max(0.25, camLocal[2]);
    const normX = clamp((camLocal[0] / zSafe) / tanHalfH, -1.1, 1.1);
    const normY = clamp((-camLocal[1] / zSafe) / tanHalfV, -1.1, 1.1);

    const rollLevel = Math.abs(livePose.roll) <= 9;
    const angleAligned = distDeg <= 9.5;
    const steady = livePose.angularVel <= 22;
    const readyGreen =
      cameraStatus === 'active' &&
      !pausedForWalk &&
      angleAligned &&
      rollLevel &&
      steady &&
      liveMetrics.passed;

    let hintFa = `نقطه طلایی را در دایره قرار دهید (${activeTargetSlot.labelFa})`;
    if (!rollLevel) {
      hintFa = 'گوشی را صاف و هم‌تراز نگه دارید';
    } else if (!steady) {
      hintFa = 'لحظه‌ای گوشی را ثابت نگه دارید';
    } else if (camLocal[2] <= 0) {
      hintFa =
        camLocal[0] >= 0
          ? 'به آرامی به راست بچرخید'
          : 'به آرامی به چپ بچرخید';
    } else if (!angleAligned) {
      if (Math.abs(camLocal[1]) > Math.abs(camLocal[0]) * 1.15) {
        hintFa = camLocal[1] > 0 ? 'گوشی را کمی بالا ببرید' : 'گوشی را کمی پایین بیاورید';
      } else {
        hintFa = camLocal[0] >= 0 ? 'کمی به راست بچرخید' : 'کمی به چپ بچرخید';
      }
    } else if (liveMetrics.passed) {
      hintFa = 'عالی! ثابت بمانید — ثبت خودکار';
    }

    return {
      distDeg: Math.round(distDeg),
      rollLevel,
      angleAligned,
      readyGreen,
      inFrontOfCamera: camLocal[2] > 0.1,
      targetOffsetX: Math.round(normX * 42),
      targetOffsetY: Math.round(normY * 36),
      hintFa,
    };
  }, [
    activeTargetSlot,
    sensorReady,
    sensorUnsupported,
    cameraStatus,
    pausedForWalk,
    liveMetrics.passed,
    livePose,
    activeHfovDeg,
    activeVfovDeg,
  ]);

  // Background 6-direction summary maintained silently for backward compatibility
  const directionsState = useMemo(() => {
    const next = createDefaultDirectionsMap();
    const mappedByDir = new Map<CaptureDirection, VisionFrameRecord[]>();
    for (const m of CAPTURE_DIRECTIONS_META) mappedByDir.set(m.direction, []);

    for (const f of frames) {
      const dir =
        f.direction || findNearestDirectionForPose(f.sensorYawDeg, f.sensorPitchDeg);
      mappedByDir.get(dir)?.push(f);
    }

    for (const meta of CAPTURE_DIRECTIONS_META) {
      const list = mappedByDir.get(meta.direction) || [];
      const primary = list[0];
      if (primary) {
        next[meta.direction] = {
          direction: meta.direction,
          labelFa: meta.labelFa,
          targetYawDeg: meta.targetYawDeg,
          targetPitchDeg: meta.targetPitchDeg,
          status: primary.metrics.passed ? 'approved' : 'needs_fix',
          primaryFrameId: primary.id,
          supplementalFrameIds: list.slice(1).map((x) => x.id),
          thumbnailBlobKey: primary.imageBlobKey,
        };
      }
    }
    return next;
  }, [frames]);

  const existingHashes = useMemo(
    () =>
      frames
        .map((f) => f.metrics.dHash)
        .filter((h): h is string => typeof h === 'string' && h.length > 0),
    [frames]
  );

  // Always capture from the live aspect-locked <video> element so dimensions & calibrated FOV stay 100% synced
  const captureFrameBlob = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      throw new Error('تصویر زنده دوربین هنوز آماده نیست.');
    }
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.min(1, 1280 / Math.max(vw, vh));
    const targetW = Math.max(64, Math.round(vw * scale));
    const targetH = Math.max(64, Math.round(vh * scale));

    if (!captureCanvasRef.current) captureCanvasRef.current = document.createElement('canvas');
    const canvas = captureCanvasRef.current;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('خطا در خواندن تصویر دوربین.');
    ctx.drawImage(video, 0, 0, targetW, targetH);

    const smallW = 240;
    const smallH = Math.max(64, Math.round((smallW * targetH) / targetW));
    if (!analysisCanvasRef.current) analysisCanvasRef.current = document.createElement('canvas');
    const aCanvas = analysisCanvasRef.current;
    aCanvas.width = smallW;
    aCanvas.height = smallH;
    const aCtx = aCanvas.getContext('2d', { willReadFrequently: true });
    aCtx?.drawImage(canvas, 0, 0, smallW, smallH);
    const rgba = aCtx
      ? aCtx.getImageData(0, 0, smallW, smallH).data
      : new Uint8ClampedArray(smallW * smallH * 4);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('تبدیل فریم به تصویر ناموفق بود.'))),
        'image/jpeg',
        0.9
      );
    });
    return { blob, width: targetW, height: targetH, rgba };
  }, []);

  const handleCaptureClick = useCallback(async () => {
    if (capturingNow || pausedForWalk || cameraStatus !== 'active') return;
    setCapturingNow(true);
    try {
      recalibrateFromVideoElement();
      const { blob, width, height, rgba } = await captureFrameBlob();
      const smallW = 240;
      const smallH = Math.max(64, Math.round((smallW * height) / width));
      const slot = activeTargetSlot || targetSlots[0];
      const yawToRecord = sensorReady && !sensorUnsupported ? livePose.yaw : slot.yawDeg;
      const pitchToRecord = sensorReady && !sensorUnsupported ? livePose.pitch : slot.pitchDeg;
      const rollToRecord = sensorReady && !sensorUnsupported ? livePose.roll : 0;

      // Prevent duplicate dHash warning when deliberately shooting mostly smooth ceiling/floor
      const checkDuplicatesAgainst =
        slot.ring === 'zenith' || slot.ring === 'nadir' ? [] : existingHashes;

      const analysis = analyzeFrameQuality(
        rgba,
        smallW,
        smallH,
        livePose.angularVel,
        prevFeaturesRef.current,
        checkDuplicatesAgainst
      );
      setLiveMetrics(analysis.metrics);

      const frameId = `frm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const blobKey = `${projectId}:${space.id}:${node.id}:${frameId}`;
      const record: VisionFrameRecord = {
        id: frameId,
        projectId,
        spaceId: space.id,
        nodeId: node.id,
        direction: findNearestDirectionForPose(yawToRecord, pitchToRecord),
        slotId: slot.id,
        ring: slot.ring,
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

      await visionDb.saveFrame(record, blob);
      prevFeaturesRef.current = analysis.features;
      const thumbUrl = thumbRegistryRef.current.createOrGet(blobKey, blob);
      setThumbUrls((prev) => ({ ...prev, [blobKey]: thumbUrl, [frameId]: thumbUrl }));
      setFrames((prev) => [...prev, record]);

      if (!analysis.metrics.passed) {
        const msg =
          analysis.metrics.warnings[0] ||
          'نور یا شفافیت تصویر مناسب نیست؛ می‌توانید دوباره این زاویه را بگیرید.';
        setLastFeedback(msg);
        speakGuidance(msg);
      } else {
        const doneCount = coveredSlotIds.size + (coveredSlotIds.has(slot.id) ? 0 : 1);
        if (doneCount >= targetSlots.length) {
          const msg = 'اسکن ۳۶۰ درجه این بخش تکمیل شد.';
          setLastFeedback(msg);
          speakGuidance(msg);
        } else {
          setLastFeedback(`زاویه ثبت شد (${doneCount} از ${targetSlots.length})`);
        }
      }
    } catch (err) {
      setLastFeedback(err instanceof Error ? err.message : 'خطا در ثبت تصویر.');
    } finally {
      setCapturingNow(false);
    }
  }, [
    capturingNow,
    pausedForWalk,
    cameraStatus,
    recalibrateFromVideoElement,
    captureFrameBlob,
    activeTargetSlot,
    targetSlots,
    sensorReady,
    sensorUnsupported,
    livePose,
    existingHashes,
    projectId,
    space.id,
    node.id,
    activeHfovDeg,
    activeVfovDeg,
    coveredSlotIds,
    speakGuidance,
  ]);

  // Real-time frame sharpness/exposure monitor (2.5 Hz)
  useEffect(() => {
    if (cameraStatus !== 'active' || pausedForWalk) return;
    const interval = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight || capturingNow) {
        return;
      }
      const w = 200;
      const h = Math.max(64, Math.round((w * video.videoHeight) / video.videoWidth));
      if (!analysisCanvasRef.current) analysisCanvasRef.current = document.createElement('canvas');
      const c = analysisCanvasRef.current;
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, w, h);
      const rgba = ctx.getImageData(0, 0, w, h).data;
      const isPole =
        activeTargetSlot?.ring === 'zenith' || activeTargetSlot?.ring === 'nadir';
      const { metrics } = analyzeFrameQuality(
        rgba,
        w,
        h,
        livePose.angularVel,
        prevFeaturesRef.current,
        isPole ? [] : existingHashes
      );
      setLiveMetrics(metrics);
    }, 400);
    return () => window.clearInterval(interval);
  }, [
    cameraStatus,
    pausedForWalk,
    capturingNow,
    livePose.angularVel,
    activeTargetSlot?.ring,
    existingHashes,
  ]);

  // Guided auto-capture as soon as gold sphere sits centered inside aiming reticle stably for 340ms
  useEffect(() => {
    if (
      !activeTargetSlot ||
      !alignmentEvaluation.readyGreen ||
      !sensorReady ||
      sensorUnsupported ||
      capturingNow ||
      pausedForWalk
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      handleCaptureClick();
    }, 340);
    return () => window.clearTimeout(timer);
  }, [
    activeTargetSlot,
    alignmentEvaluation.readyGreen,
    sensorReady,
    sensorUnsupported,
    capturingNow,
    pausedForWalk,
    handleCaptureClick,
  ]);

  const handleDeleteFrame = async (fr: VisionFrameRecord) => {
    await visionDb.deleteFrame(fr.id, fr.imageBlobKey);
    thumbRegistryRef.current.revokeKey(fr.imageBlobKey);
    setFrames((prev) => prev.filter((f) => f.id !== fr.id));
  };

  const handleResetScan = async () => {
    for (const fr of frames) {
      await visionDb.deleteFrame(fr.id, fr.imageBlobKey);
      thumbRegistryRef.current.revokeKey(fr.imageBlobKey);
    }
    setFrames([]);
    yawZeroWorldRef.current = null;
    setLastFeedback('تصاویر پاک شدند؛ آماده اسکن مجدد از زاویه اول.');
  };

  const coveredCount = coveredSlotIds.size;
  const totalSlots = targetSlots.length;
  const progressPct = totalSlots > 0 ? Math.min(100, Math.round((coveredCount / totalSlots) * 100)) : 0;
  const scanSufficientFor360 = remainingSlots.length === 0 || coveredCount >= Math.max(12, Math.round(totalSlots * 0.85));

  const ringProgress = useMemo(() => {
    const countRing = (rings: string[]) => {
      const all = targetSlots.filter((s) => rings.includes(s.ring));
      const done = all.filter((s) => coveredSlotIds.has(s.id)).length;
      return { done, total: all.length };
    };
    return {
      horizon: countRing(['horizon']),
      upper: countRing(['upper']),
      lower: countRing(['lower']),
      poles: countRing(['zenith', 'nadir']),
    };
  }, [targetSlots, coveredSlotIds]);

  const content = (
    <div
      dir="rtl"
      data-testid="vision-camera-studio"
      data-aligned-ready={alignmentEvaluation.readyGreen ? 'true' : 'false'}
      data-covered-slots={coveredCount}
      data-total-slots={totalSlots}
      className="fixed inset-0 z-[100] bg-[#141416] text-white flex flex-col select-none"
    >
      {/* Clean Homeowner Header */}
      <header className="relative z-20 px-3 sm:px-4 py-2.5 pt-[calc(env(safe-area-inset-top,0px)+10px)] bg-[#141416]/95 border-b border-white/10 space-y-2">
        <div className="flex items-center justify-between gap-2">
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
              <h2 className="text-sm font-extrabold text-white truncate">{space.name}</h2>
              <p className="text-[11px] text-[#C4C4CE] truncate">
                {coveredCount} از {totalSlots} زاویه ثبت شد ({progressPct}٪)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {availableLenses.length > 1 && (
              <div className="flex items-center gap-1 bg-[#1B1B1F] border border-white/15 rounded-xl p-1">
                {availableLenses.slice(0, 3).map((lens) => {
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
                      {lens.estimatedZoomLabel}
                    </button>
                  );
                })}
              </div>
            )}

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
              aria-label="راهنمای صوتی"
              aria-pressed={voiceGuideEnabled}
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                voiceGuideEnabled ? 'bg-[#ECB122] text-[#141416]' : 'bg-[#24242B] text-[#D4D4DF]'
              }`}
            >
              {voiceGuideEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setPausedForWalk((p) => !p)}
              aria-label="توقف موقت برای حرکت"
              className={`min-h-[40px] px-2.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 ${
                pausedForWalk ? 'bg-[#ECB122] text-[#141416]' : 'bg-[#24242B] text-white'
              }`}
            >
              {pausedForWalk ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              <span className="hidden sm:inline">{pausedForWalk ? 'ادامه' : 'مکث'}</span>
            </button>
          </div>
        </div>

        {/* Continuous Progress Bar */}
        <div className="h-1.5 w-full rounded-full bg-[#24242B] overflow-hidden">
          <div
            className={`h-full transition-all duration-300 ${
              scanSufficientFor360 ? 'bg-[#4ADE80]' : 'bg-[#ECB122]'
            }`}
            style={{ width: `${Math.max(4, progressPct)}%` }}
          />
        </div>
      </header>

      {/* Main Live Camera Viewport + Floating 3D Target Dot */}
      <div className="relative flex-1 overflow-hidden bg-black flex items-center justify-center">
        <video
          ref={videoRef}
          onLoadedMetadata={recalibrateFromVideoElement}
          onResize={recalibrateFromVideoElement}
          playsInline
          muted
          autoPlay
          className="w-full h-full object-cover"
        />

        {/* Center Reticle + Smooth Horizon Roll Bar + Floating Target Dot */}
        {cameraStatus === 'active' && !pausedForWalk && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            {/* Level indicator */}
            <div
              className={`w-44 h-0.5 rounded-full transition-colors ${
                alignmentEvaluation.readyGreen
                  ? 'bg-[#4ADE80]'
                  : !alignmentEvaluation.rollLevel
                  ? 'bg-[#F87171]'
                  : 'bg-white/60'
              }`}
              style={{
                transform: `rotate(${sensorReady && !sensorUnsupported ? -livePose.roll : 0}deg)`,
              }}
            />

            {/* Center optical circle */}
            <div
              className={`absolute w-24 h-24 rounded-full border-2 transition-all flex items-center justify-center ${
                alignmentEvaluation.readyGreen
                  ? 'border-[#4ADE80] bg-[#4ADE80]/20 scale-105 shadow-[0_0_26px_rgba(74,222,128,0.4)]'
                  : 'border-white/75 bg-[#141416]/20'
              }`}
            >
              <div
                className={`w-3.5 h-3.5 rounded-full transition-colors ${
                  alignmentEvaluation.readyGreen ? 'bg-[#4ADE80]' : 'bg-white/80'
                }`}
              />
            </div>

            {/* Active Target Gold Sphere */}
            {sensorReady && !sensorUnsupported && activeTargetSlot && (
              <div
                className={`absolute w-11 h-11 rounded-full border-[3px] flex items-center justify-center transition-transform duration-75 ${
                  alignmentEvaluation.angleAligned
                    ? 'border-[#4ADE80] bg-[#4ADE80]/30'
                    : 'border-[#ECB122] bg-[#ECB122]/30 shadow-[0_0_18px_rgba(236,177,34,0.55)]'
                }`}
                style={{
                  transform: `translate(${alignmentEvaluation.targetOffsetX}vw, ${alignmentEvaluation.targetOffsetY}vh)`,
                }}
              >
                <div
                  className={`w-3 h-3 rounded-full ${
                    alignmentEvaluation.angleAligned ? 'bg-[#4ADE80]' : 'bg-[#ECB122]'
                  }`}
                />
              </div>
            )}
          </div>
        )}

        {/* Clear Single-Line Owner Instruction Banner */}
        {cameraStatus === 'active' && !pausedForWalk && (
          <div className="absolute top-3 inset-x-3 z-20 flex flex-col items-center gap-2 pointer-events-none">
            <div
              className={`rounded-xl px-4 py-2 border backdrop-blur-md flex items-center gap-2 text-xs sm:text-sm font-extrabold text-center ${
                alignmentEvaluation.readyGreen
                  ? 'bg-[#163824]/90 border-[#4ADE80] text-[#4ADE80]'
                  : 'bg-[#141416]/85 border-white/15 text-white'
              }`}
            >
              {alignmentEvaluation.readyGreen ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <Sparkles className="w-4 h-4 text-[#ECB122] shrink-0" />
              )}
              <span>{alignmentEvaluation.hintFa}</span>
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
          <div className="absolute inset-0 z-30 bg-[#141416]/92 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center space-y-4">
            <Pause className="w-10 h-10 text-[#ECB122]" />
            <h3 className="text-lg font-extrabold text-white">ثبت موقتاً متوقف است</h3>
            <p className="text-xs sm:text-sm text-[#C4C4CE] max-w-md leading-7">
              پس از ایستادن ثابت در مرکز فضا، دکمه ادامه را بزنید و آرام دایره‌های طلایی را دنبال کنید.
            </p>
            <button
              type="button"
              onClick={() => setPausedForWalk(false)}
              className="min-h-[48px] px-6 rounded-xl bg-[#ECB122] text-[#141416] text-sm font-extrabold inline-flex items-center gap-2"
            >
              <Play className="w-4 h-4" />
              <span>ادامه اسکن</span>
            </button>
          </div>
        )}

        {/* iOS Sensor Permission Prompt */}
        {iosPermissionNeeded && cameraStatus === 'active' && (
          <div className="absolute top-16 inset-x-4 max-w-md mx-auto z-30 bg-[#1B1B1F]/95 border border-[#ECB122] rounded-2xl p-4 text-center space-y-3">
            <p className="text-xs text-white leading-6">
              برای نشان دادن خودکار نقطه‌های طلایی روی صفحه، دسترسی به حسگر حرکتی گوشی را تایید کنید.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleRequestIosPermission}
                className="min-h-[44px] px-4 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold"
              >
                فعال‌سازی راهنمای خودکار
              </button>
              <button
                type="button"
                onClick={() => {
                  setIosPermissionNeeded(false);
                  setSensorUnsupported(true);
                }}
                className="min-h-[44px] px-4 rounded-xl bg-[#24242B] text-white text-xs font-bold"
              >
                ثبت با دکمه دستی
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
              بازگشت به ساخت تور
            </button>
          </div>
        )}

        {/* Node Completion Modal */}
        {completionMenuOpen && (
          <div className="absolute inset-0 z-40 bg-[#141416]/92 backdrop-blur-md flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/45 p-5 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    پایان اسکن {space.name}
                  </h3>
                  <p className="text-xs text-[#C4C4CE] mt-1 leading-6">
                    {frames.length} تصویر ثبت شده ({coveredCount} از {totalSlots} زاویه هم‌پوشان).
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

              {!scanSufficientFor360 && (
                <div className="rounded-xl bg-[#2C2414] border border-[#ECB122]/60 p-3 text-xs text-[#FDE68A] flex items-start gap-2 leading-6">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#ECB122]" />
                  <span>
                    پوشش هنوز کامل نیست ({remainingSlots.length} زاویه باقی مانده). در صورت خروج اکنون، این فضا به عنوان کامل تأیید نمی‌شود.
                  </span>
                </div>
              )}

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
                      ثبت نقطه جدید در همین فضا
                    </div>
                    <div className="text-[11px] text-[#B8B8C2]">
                      ۲ قدم جلوتر بروید و نقطه بعدی این فضا را اسکن کنید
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
                      شروع بخش بعدی{nextSpaceName ? ` (${nextSpaceName})` : ''}
                    </div>
                    <div className="text-[11px] text-[#2B2210] font-semibold">
                      ساخت تصویر ۳۶۰° این بخش و رفتن به بخش بعد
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
                      تکمیل و ساخت تور این فضا
                    </div>
                    <div className="text-[11px] text-[#B8B8C2]">
                      دوخت دقیق کروی و بررسی کیفیت تصویر
                    </div>
                  </div>
                  <CheckCircle2 className="w-5 h-5 text-[#4ADE80] shrink-0" />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Simple 4-Zone Coverage Strip + Thumbnail Strip + Shutter Controls */}
      <footer className="relative z-20 bg-[#141416] border-t border-white/10 px-3 sm:px-4 py-3 pb-[calc(env(safe-area-inset-bottom,0px)+12px)] space-y-2.5">
        <div className="grid grid-cols-4 gap-1.5 text-center text-[11px] font-bold">
          {[
            { label: 'دور افق', val: ringProgress.horizon },
            { label: 'ردیف بالا', val: ringProgress.upper },
            { label: 'ردیف پایین', val: ringProgress.lower },
            { label: 'سقف و کف', val: ringProgress.poles },
          ].map((item) => {
            const done = item.val.total > 0 && item.val.done >= item.val.total;
            return (
              <div
                key={item.label}
                className={`rounded-xl py-1.5 px-2 border ${
                  done
                    ? 'bg-[#1F3A2B] border-[#4ADE80]/60 text-[#4ADE80]'
                    : 'bg-[#1B1B1F] border-white/12 text-[#D4D4DF]'
                }`}
              >
                <div className="truncate">{item.label}</div>
                <div className="text-[10px] opacity-90">
                  {item.val.done}/{item.val.total}
                </div>
              </div>
            );
          })}
        </div>

        {frames.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {frames.slice(-12).map((fr, idx) => (
              <div
                key={fr.id}
                className={`relative w-12 h-9 rounded-lg overflow-hidden border shrink-0 ${
                  fr.metrics.passed ? 'border-[#4ADE80]/60' : 'border-[#F87171]'
                }`}
              >
                {thumbUrls[fr.id] && (
                  <img src={thumbUrls[fr.id]} alt={`تصویر ${idx + 1}`} className="w-full h-full object-cover" />
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteFrame(fr)}
                  aria-label="حذف تصویر"
                  className="absolute top-0.5 left-0.5 w-4 h-4 rounded bg-black/80 text-white flex items-center justify-center"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleResetScan}
            disabled={frames.length === 0 || capturingNow}
            className="min-h-[46px] px-3 rounded-xl bg-[#24242B] text-white border border-white/10 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <RotateCcw className="w-4 h-4 text-[#ECB122]" />
            <span className="hidden sm:inline">اسکن از نو</span>
          </button>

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
              scanSufficientFor360
                ? 'bg-[#4ADE80] text-[#0E2416]'
                : 'bg-[#ECB122] text-[#141416]'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>ساخت ۳۶۰° ({frames.length})</span>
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
