import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Footprints,
  Pause,
  Play,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import {
  CAPTURE_DIRECTIONS_META,
  type CalibrationProfile,
  type CameraLensInfo,
  type CaptureDirection,
  type DirectionSlotState,
  type VisionCaptureNode,
  type VisionFrameRecord,
  type VisionSpace,
} from '../types';
import { calibrateCameraFov, enumerateCameraLenses } from '../capabilities';
import {
  angularDistanceSphericalDeg,
  generateTargetSlots,
  wrapDeg180,
  type TargetCaptureSlot,
  w3cOrientationToCameraPose,
} from '../cv/captureMath';
import { analyzeFrameQuality, type FeatureSet } from '../cv/featureVision';
import { createDefaultDirectionsMap, findNearestDirectionForPose } from '../cv/navigationGraph';
import { getMobileRuntimeProfile, pickSupportedTransitionMimeType } from '../mobilePerfManager';
import { visionDb } from '../storage/indexedDbStore';

export type SmartWalkCaptureFinishMode = 'stitch_only' | 'stitch_and_walk_next' | 'finish_tour';

export interface SmartWalkCameraStudioProps {
  projectId: string;
  space: VisionSpace;
  node: VisionCaptureNode;
  nextDestinationLabel?: string;
  /** Runs the entire property capture as one guided walk: auto-scan each stop and auto-detect walk completion. */
  guidedWholeHome?: boolean;
  requiresIosPermission: boolean;
  focusDirections?: CaptureDirection[];
  onCompleteSpot: (params: {
    nodeId: string;
    frames: VisionFrameRecord[];
    directions: Record<CaptureDirection, DirectionSlotState>;
    calibration: CalibrationProfile;
    mode: SmartWalkCaptureFinishMode;
    transitionVideoBlob?: Blob;
    transitionDurationSec?: number;
    forwardYawDeg?: number;
  }) => void;
  onClose: () => void;
}

function getScreenAngle(): number {
  if (typeof window === 'undefined') return 0;
  const a =
    typeof window.screen?.orientation?.angle === 'number'
      ? window.screen.orientation.angle
      : Number((window as unknown as { orientation?: number }).orientation || 0);
  return Number.isFinite(a) ? a : 0;
}

function countRequiredFramesPerSector(hfovDeg: number, vfovDeg: number): Record<CaptureDirection, number> {
  const slots = generateTargetSlots('living_room', hfovDeg, vfovDeg);
  const perSector: Record<CaptureDirection, number> = {
    front: 0,
    right: 0,
    back: 0,
    left: 0,
    ceiling: 0,
    floor: 0,
  };
  for (const s of slots) {
    if (s.ring === 'zenith') {
      perSector.ceiling++;
    } else if (s.ring === 'nadir') {
      perSector.floor++;
    } else {
      const dir = findNearestDirectionForPose(s.yawDeg, 0);
      perSector[dir]++;
    }
  }
  return {
    front: Math.max(2, Math.min(4, Math.round(perSector.front * 0.7))),
    right: Math.max(2, Math.min(4, Math.round(perSector.right * 0.7))),
    back: Math.max(2, Math.min(4, Math.round(perSector.back * 0.7))),
    left: Math.max(2, Math.min(4, Math.round(perSector.left * 0.7))),
    ceiling: Math.max(1, Math.min(3, perSector.ceiling)),
    floor: Math.max(1, Math.min(3, perSector.floor)),
  };
}

export function SmartWalkCameraStudio({
  projectId,
  space,
  node,
  nextDestinationLabel,
  guidedWholeHome = false,
  requiresIosPermission,
  focusDirections,
  onCompleteSpot,
  onClose,
}: SmartWalkCameraStudioProps) {
  const perfProfile = useMemo(() => getMobileRuntimeProfile(), []);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const walkChunksRef = useRef<Blob[]>([]);
  const walkStartMsRef = useRef<number>(0);
  const walkMotionSeenRef = useRef(false);
  const walkStillSinceRef = useRef<number | null>(null);
  const walkPreviousLumaRef = useRef<Uint8Array | null>(null);
  const walkFinishModeRef = useRef<SmartWalkCaptureFinishMode>('stitch_and_walk_next');

  const [phase, setPhase] = useState<'sector_scan' | 'walk_clip'>('sector_scan');
  const [cameraState, setCameraState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lenses, setLenses] = useState<CameraLensInfo[]>([]);
  const [activeLens, setActiveLens] = useState<CameraLensInfo | null>(null);
  const [calibration, setCalibration] = useState<CalibrationProfile>(() =>
    calibrateCameraFov({ persist: false })
  );

  const [scanning, setScanning] = useState(false);
  const [recordingWalk, setRecordingWalk] = useState(false);
  const [walkElapsedSec, setWalkElapsedSec] = useState(0);
  const [iosNeedsSensorPerm, setIosNeedsSensorPerm] = useState(requiresIosPermission);
  const [sensorActive, setSensorActive] = useState(false);
  const automaticWholeHome = guidedWholeHome && sensorActive;

  const [frames, setFrames] = useState<VisionFrameRecord[]>([]);
  const [draftReady, setDraftReady] = useState(false);
  const [processingFrame, setProcessingFrame] = useState(false);
  const captureBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const cameraRequestRef = useRef(0);
  const finishOnceRef = useRef(false);
  const autoStartedRef = useRef(false);
  const [selectedManualDir, setSelectedManualDir] = useState<CaptureDirection>(
    focusDirections?.[0] || 'front'
  );
  const [liveHintFa, setLiveHintFa] = useState(
    'شروع را بزنید و آرام در اتاق حرکت کنید؛ دوربین را نرم به چپ، راست، بالا و پایین بچرخانید. لازم نیست سر جای خود ثابت بمانید.'
  );
  const [liveIssueType, setLiveIssueType] = useState<'ok' | 'warn'>('ok');
  const [flashTick, setFlashTick] = useState(false);

  // Refs for low-latency sampling loop
  const yawZeroRef = useRef<number | null>(null);
  const poseRef = useRef<{ yaw: number; pitch: number; roll: number; angVel: number; ts: number }>({
    yaw: 0,
    pitch: 0,
    roll: 0,
    angVel: 0,
    ts: performance.now(),
  });
  const [livePoseDisplay, setLivePoseDisplay] = useState<{
    yaw: number;
    pitch: number;
    roll: number;
    direction: CaptureDirection;
  }>({ yaw: 0, pitch: 0, roll: 0, direction: 'front' });
  const prevFeaturesRef = useRef<FeatureSet | null>(null);
  const framesRef = useRef<VisionFrameRecord[]>([]);
  const lastCaptureAtRef = useRef<number>(0);
  const targetStableSinceRef = useRef<number | null>(null);
  const forwardYawRef = useRef<number>(0);

  useEffect(() => {
    framesRef.current = frames;
  }, [frames]);

  // Load any previously saved frames for this spot (supports resume / targeted recapture)
  useEffect(() => {
    let cancelled = false;
    setDraftReady(false);
    visionDb.listFramesByNode(projectId, space.id, node.id).then((rows) => {
      if (cancelled) return;
      framesRef.current = rows;
      setFrames(rows);
      setDraftReady(true);
    }).catch(() => {
      if (cancelled) return;
      setLiveIssueType('warn');
      setLiveHintFa('خواندن اسکن ذخیره‌شده ناموفق بود. برای حفظ تصاویر قبلی، دوربین را بسته و دوباره باز کنید.');
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, space.id, node.id]);

  // Lock body scroll & stop streams on unmount
  useEffect(() => {
    mountedRef.current = true;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      mountedRef.current = false;
      cameraRequestRef.current++;
      const recorder = recorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        if (recorder.state !== 'inactive') recorder.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const startCameraStream = useCallback(async (lens?: CameraLensInfo | null) => {
    const requestId = ++cameraRequestRef.current;
    setCameraState('loading');
    setCameraError(null);
    streamRef.current?.getTracks().forEach((t) => t.stop());

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraState('error');
      setCameraError('مرورگر به دوربین دسترسی ندارد. لطفاً با HTTPS و گوشی موبایل باز کنید.');
      return;
    }

    try {
      const videoConstraint: MediaTrackConstraints = lens?.deviceId
        ? {
            deviceId: { exact: lens.deviceId },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          }
        : {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            frameRate: { ideal: 30 },
          };
      const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
      if (!mountedRef.current || requestId !== cameraRequestRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      streamRef.current = stream;

      const list = await enumerateCameraLenses();
      if (!mountedRef.current || requestId !== cameraRequestRef.current) return;
      setLenses(list.lenses);
      const chosen = lens || list.preferredLens || null;
      setActiveLens(chosen);

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
        if (!mountedRef.current || requestId !== cameraRequestRef.current) return;
        const track = stream.getVideoTracks()[0];
        const s = (track?.getSettings?.() || {}) as MediaTrackSettings & { zoom?: number };
        const w = video.videoWidth || Number(s.width) || 1280;
        const h = video.videoHeight || Number(s.height) || 720;
        const cal = calibrateCameraFov({
          lens: chosen,
          frameWidth: w,
          frameHeight: h,
          zoomRatio: typeof s.zoom === 'number' ? s.zoom : 1,
          persist: true,
        });
        setCalibration(cal);
      }
      setCameraState('ready');
    } catch {
      if (!mountedRef.current || requestId !== cameraRequestRef.current) return;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      setCameraState('error');
      setCameraError('اجازه دسترسی به دوربین داده نشد یا دوربین آزاد نیست.');
    }
  }, []);

  useEffect(() => {
    void startCameraStream(null);
  }, [startCameraStream]);

  // In whole-home mode the first and every subsequent room scan starts automatically.
  // iOS still requires its one-time, user-gesture sensor permission before this can run.
  useEffect(() => {
    if (!automaticWholeHome || cameraState !== 'ready' || iosNeedsSensorPerm || scanning || !draftReady || phase !== 'sector_scan' || autoStartedRef.current) return;
    const timer = window.setTimeout(() => { autoStartedRef.current = true; setScanning(true); }, 650);
    return () => window.clearTimeout(timer);
  }, [automaticWholeHome, cameraState, iosNeedsSensorPerm, scanning, draftReady, phase]);

  // W3C SO(3) gimbal-lock-free orientation tracking
  useEffect(() => {
    const onOrientation = (ev: DeviceOrientationEvent) => {
      if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;
      const pose = w3cOrientationToCameraPose({
        alphaDeg: ev.alpha,
        betaDeg: ev.beta,
        gammaDeg: ev.gamma,
        screenAngleDeg: getScreenAngle(),
      });
      if (yawZeroRef.current === null) yawZeroRef.current = pose.yawDeg;
      const relYaw = (((pose.yawDeg - yawZeroRef.current + 180) % 360) + 360) % 360 - 180;
      const now = performance.now();
      const dt = Math.max(0.016, (now - poseRef.current.ts) / 1000);
      const dAng = angularDistanceSphericalDeg(
        poseRef.current.yaw,
        poseRef.current.pitch,
        relYaw,
        pose.pitchDeg
      );
      const angVel = dAng / dt;
      poseRef.current = {
        yaw: relYaw,
        pitch: pose.pitchDeg,
        roll: pose.rollDeg,
        angVel: poseRef.current.angVel * 0.65 + angVel * 0.35,
        ts: now,
      };
      setSensorActive(true);
      setLivePoseDisplay({
        yaw: Math.round(relYaw),
        pitch: Math.round(pose.pitchDeg),
        roll: Math.round(pose.rollDeg),
        direction: findNearestDirectionForPose(relYaw, pose.pitchDeg),
      });
    };

    window.addEventListener('deviceorientation', onOrientation, true);
    return () => window.removeEventListener('deviceorientation', onOrientation, true);
  }, []);

  const requestIosSensorPermission = async () => {
    try {
      const req = (
        window.DeviceOrientationEvent as unknown as {
          requestPermission?: () => Promise<'granted' | 'denied'>;
        }
      )?.requestPermission;
      if (typeof req === 'function') {
        await req.call(window.DeviceOrientationEvent);
        setIosNeedsSensorPerm(false);
      } else {
        setIosNeedsSensorPerm(false);
      }
    } catch {
      setIosNeedsSensorPerm(false);
    }
  };

  // Adaptive sector requirements calculated from real calibrated camera FOV
  const requiredPerSector = useMemo(
    () => countRequiredFramesPerSector(calibration.hfovDeg, calibration.vfovDeg),
    [calibration.hfovDeg, calibration.vfovDeg]
  );

  const sectorCounts = useMemo(() => {
    const map: Record<CaptureDirection, number> = {
      front: 0,
      right: 0,
      back: 0,
      left: 0,
      ceiling: 0,
      floor: 0,
    };
    for (const f of frames) {
      const dir = f.direction || findNearestDirectionForPose(f.sensorYawDeg, f.sensorPitchDeg);
      map[dir]++;
    }
    return map;
  }, [frames]);

  const targetSlots = useMemo(
    () => generateTargetSlots(space.preset, calibration.hfovDeg, calibration.vfovDeg),
    [space.preset, calibration.hfovDeg, calibration.vfovDeg]
  );
  const capturedTargetIds = useMemo(() => {
    const captured = new Set<string>();
    for (const slot of targetSlots) {
      if (frames.some((frame) => frame.slotId === slot.id || (frame.ring === slot.ring && angularDistanceSphericalDeg(
        frame.sensorYawDeg, frame.sensorPitchDeg, slot.yawDeg, slot.pitchDeg
      ) <= 9))) captured.add(slot.id);
    }
    return captured;
  }, [frames, targetSlots]);
  const nextTargetSlot = targetSlots.find((slot) => !capturedTargetIds.has(slot.id));
  const allGuidedTargetsCovered = capturedTargetIds.size === targetSlots.length;

  const sectorComplete = (direction: CaptureDirection, rows = frames) => {
    const matching = rows.filter((f) => (f.direction || findNearestDirectionForPose(f.sensorYawDeg, f.sensorPitchDeg)) === direction);
    if (matching.length < requiredPerSector[direction]) return false;
    if (direction === 'floor' || direction === 'ceiling') {
      return matching.some((f) => (direction === 'floor' ? -f.sensorPitchDeg : f.sensorPitchDeg) + f.vfovDeg / 2 >= 90);
    }
    return true;
  };
  const completedSectorsCount = CAPTURE_DIRECTIONS_META.filter((m) => sectorComplete(m.direction)).length;
  const nextMissingSector = CAPTURE_DIRECTIONS_META.find((m) => !sectorComplete(m.direction));
  const allSectorsCovered = completedSectorsCount === 6 && (!sensorActive || allGuidedTargetsCovered);

  // Capture a single validated frame into IndexedDB
  const captureValidatedFrame = useCallback(
    async (opts: { forceManual?: boolean; overrideDir?: CaptureDirection; targetSlot?: TargetCaptureSlot }) => {
      const video = videoRef.current;
      if (!draftReady || captureBusyRef.current || finishOnceRef.current || !video || video.readyState < 2 || video.videoWidth <= 0) return;
      if (!sensorActive && !opts.forceManual) return;
      captureBusyRef.current = true;
      setProcessingFrame(true);
      try {

        // Freeze one exact video frame, then analyze and encode that same image.
        const maxDim = perfProfile.tier === 'low' ? 960 : 1280;
        const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
        const cW = Math.round(video.videoWidth * scale);
        const cH = Math.round(video.videoHeight * scale);
        const cCanvas = captureCanvasRef.current || document.createElement('canvas');
        captureCanvasRef.current = cCanvas;
        cCanvas.width = cW;
        cCanvas.height = cH;
        const cCtx = cCanvas.getContext('2d');
        if (!cCtx) return;
        cCtx.drawImage(video, 0, 0, cW, cH);
        const sampleScale = Math.min(1, 320 / Math.max(cW, cH));
        const sW = Math.round(cW * sampleScale);
        const sH = Math.round(cH * sampleScale);
        const sCanvas = sampleCanvasRef.current || document.createElement('canvas');
        sampleCanvasRef.current = sCanvas;
        sCanvas.width = sW;
        sCanvas.height = sH;
        const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
        if (!sCtx) return;
        sCtx.drawImage(cCanvas, 0, 0, sW, sH);
        const rgba = sCtx.getImageData(0, 0, sW, sH).data;

        const pose = poseRef.current;
        if (opts.targetSlot) {
          const distance = angularDistanceSphericalDeg(pose.yaw, pose.pitch, opts.targetSlot.yawDeg, opts.targetSlot.pitchDeg);
          if (distance > 11) {
            targetStableSinceRef.current = null;
            setLiveIssueType('ok');
            setLiveHintFa(`هدف زرد «${opts.targetSlot.labelFa}» را دنبال کنید؛ گوشی را به‌آرامی بچرخانید.`);
            return;
          }
          if (pose.angVel > 12) {
            targetStableSinceRef.current = null;
            setLiveIssueType('warn');
            setLiveHintFa('به هدف رسیدید؛ گوشی را ثابت نگه دارید تا عکس واضح ثبت شود.');
            return;
          }
          if (targetStableSinceRef.current === null) {
            targetStableSinceRef.current = performance.now();
            setLiveHintFa('عالی است؛ همین‌جا ثابت بمانید…');
            return;
          }
          if (performance.now() - targetStableSinceRef.current < 550) return;
          targetStableSinceRef.current = null;
        }
        const activeDir = opts.overrideDir || (opts.targetSlot
          ? opts.targetSlot.ring === 'zenith' ? 'ceiling'
            : opts.targetSlot.ring === 'nadir' ? 'floor'
            : findNearestDirectionForPose(opts.targetSlot.yawDeg, opts.targetSlot.pitchDeg)
          : sensorActive ? findNearestDirectionForPose(pose.yaw, pose.pitch) : selectedManualDir);
        const meta = CAPTURE_DIRECTIONS_META.find((m) => m.direction === activeDir) || CAPTURE_DIRECTIONS_META[0];

        // Phone level check (relaxed when pointing directly up/down toward ceiling/floor)
        const isPole = activeDir === 'ceiling' || activeDir === 'floor';
        if (!opts.forceManual && !isPole && Math.abs(pose.roll) > 25 && sensorActive) {
          setLiveIssueType('warn');
          setLiveHintFa('گوشی را کمی صاف‌تر و تراز نگه دارید.');
          return;
        }

        // Rotation speed check
        if (!opts.forceManual && pose.angVel > 46 && sensorActive) {
          setLiveIssueType('warn');
          setLiveHintFa('آرام‌تر بچرخید تا تصویر تار نشود.');
          return;
        }

        const comparableHashes = framesRef.current.filter((f) => f.direction === activeDir && (!sensorActive || angularDistanceSphericalDeg(f.sensorYawDeg, f.sensorPitchDeg, pose.yaw, pose.pitch) < 14)).map((f) => f.metrics.dHash).filter((h): h is string => Boolean(h));
        const { metrics, features } = analyzeFrameQuality(
          rgba,
          sW,
          sH,
          pose.angVel,
          prevFeaturesRef.current,
          comparableHashes
        );

        {
          if (metrics.sharpnessScore < 18) {
            setLiveIssueType('warn');
            setLiveHintFa('حرکت کمی تند است؛ نرم‌تر حرکت کنید تا فریم واضح بعدی خودکار ثبت شود.');
            return;
          }
          if (metrics.overexposedRatio > 0.45 || metrics.underexposedRatio > 0.5) {
            setLiveIssueType('warn');
            setLiveHintFa('نور محیط نامتعادل است؛ مستقیم رو به پنجره نگیرید.');
            return;
          }
          if (metrics.isDuplicate) {
            setLiveIssueType('ok');
            setLiveHintFa(isPole ? 'گوشی را کمی بیشتر به سمت کف یا سقف بگیرید؛ این زاویه تکراری است.' : 'این زاویه ثبت شده — آرام به جهت بعدی بچرخید.');
            return;
          }

          // Walking translation is intentional: owners may move through the room while scanning.
          // Sharpness and perceptual duplicate checks still reject unusable or redundant frames.

          // Enforce sufficient angular/overlap spacing inside the same sector
          const currentCount = framesRef.current.filter(
            (f) => (f.direction || findNearestDirectionForPose(f.sensorYawDeg, f.sensorPitchDeg)) === activeDir
          ).length;
          const poleCovered = framesRef.current.some((f) => f.direction === activeDir && (activeDir === 'floor' ? -f.sensorPitchDeg : f.sensorPitchDeg) + f.vfovDeg / 2 >= 90);
          const reachesPole = (activeDir === 'floor' ? -pose.pitch : pose.pitch) + calibration.vfovDeg / 2 >= 90;
          if (currentCount >= requiredPerSector[activeDir] + 1 && (!isPole || poleCovered || !reachesPole)) {
            setLiveIssueType('ok');
            setLiveHintFa(`جهت «${meta.labelFa}» کامل است؛ به سمت جهت بعدی بچرخید.`);
            return;
          }

          // While walking, the viewpoint can change even when yaw/pitch stay nearly constant.
          // Perceptual duplicate detection above is a safer redundancy guard.
        }

        const blob = await new Promise<Blob | null>((resolve) =>
          cCanvas.toBlob(resolve, perfProfile.preferWebP ? 'image/webp' : 'image/jpeg', 0.85)
        );
        if (!blob) throw new Error('ذخیره تصویر ناموفق بود؛ دوباره این جهت را ثبت کنید.');

        const frameId = `frm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        const blobKey = `frame:${projectId}:${space.id}:${node.id}:${frameId}`;
        const record: VisionFrameRecord = {
          id: frameId,
          projectId,
          spaceId: space.id,
          nodeId: node.id,
          direction: activeDir,
          slotId: opts.targetSlot?.id || `${activeDir}_${Date.now().toString(36)}`,
          ring: opts.targetSlot?.ring || meta.ring,
          sensorYawDeg: sensorActive ? Math.round(pose.yaw * 10) / 10 : meta.targetYawDeg,
          sensorPitchDeg: sensorActive ? Math.round(pose.pitch * 10) / 10 : meta.targetPitchDeg,
          sensorRollDeg: sensorActive ? Math.round(pose.roll * 10) / 10 : 0,
          hfovDeg: calibration.hfovDeg,
          vfovDeg: calibration.vfovDeg,
          width: cW,
          height: cH,
          imageBlobKey: blobKey,
          metrics,
          capturedAt: new Date().toISOString(),
        };

        await visionDb.saveFrame(record, blob);
        prevFeaturesRef.current = features;
        lastCaptureAtRef.current = performance.now();

        framesRef.current = [...framesRef.current, record];
        if (!mountedRef.current) return;
        setFrames(framesRef.current);
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate?.(45);
        setFlashTick(true);
        window.setTimeout(() => setFlashTick(false), 180);
        setLiveIssueType('ok');
        setLiveHintFa(opts.targetSlot
          ? `نقطه ${capturedTargetIds.size + 1} از ${targetSlots.length} ثبت شد؛ هدف بعدی را دنبال کنید.`
          : `جهت «${meta.labelFa}» ثبت شد — آرام ادامه دهید.`);

        if (!sensorActive && opts.forceManual && framesRef.current.filter((f) => f.direction === activeDir).length >= requiredPerSector[activeDir]) {
          const nextIncomplete = CAPTURE_DIRECTIONS_META.find(
            (m) => m.direction !== activeDir && framesRef.current.filter((f) => f.direction === m.direction).length < requiredPerSector[m.direction]
          );
          if (nextIncomplete) setSelectedManualDir(nextIncomplete.direction);
        }
      } catch (error) {
        if (mountedRef.current) {
          setScanning(false);
          setLiveIssueType('warn');
          setLiveHintFa(error instanceof Error ? error.message : 'ذخیره تصویر ناموفق بود؛ تصاویر قبلی حفظ شده‌اند.');
        }
      } finally {
        captureBusyRef.current = false;
        if (mountedRef.current) setProcessingFrame(false);
      }
    },
    [
      draftReady,
      guidedWholeHome,
      calibration.hfovDeg,
      calibration.vfovDeg,
      node.id,
      perfProfile.preferWebP,
      perfProfile.tier,
      projectId,
      requiredPerSector,
      capturedTargetIds.size,
      targetSlots.length,
      selectedManualDir,
      sensorActive,
      space.id,
    ]
  );

  // Automatic real-time video frame extraction loop (~2.2 fps) while the owner slowly walks and scans the room
  useEffect(() => {
    if (!scanning || phase !== 'sector_scan' || cameraState !== 'ready' || !sensorActive || !draftReady) return;
    const id = window.setInterval(() => {
      if (performance.now() - lastCaptureAtRef.current < 420) return;
      if (nextTargetSlot) void captureValidatedFrame({ forceManual: false, targetSlot: nextTargetSlot });
    }, 450);
    return () => window.clearInterval(id);
  }, [cameraState, captureValidatedFrame, phase, scanning, sensorActive, draftReady, nextTargetSlot]);

  // Walk-to-Next-Spot timer
  useEffect(() => {
    if (!recordingWalk) return;
    const id = window.setInterval(() => {
      const sec = Math.floor((performance.now() - walkStartMsRef.current) / 1000);
      setWalkElapsedSec(sec);
      if (sec >= Math.max(automaticWholeHome ? 45 : 18, perfProfile.maxTransitionDurationSec)) {
        if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [perfProfile.maxTransitionDurationSec, recordingWalk, automaticWholeHome]);

  const buildDirectionsSnapshot = (): Record<CaptureDirection, DirectionSlotState> => {
    const map = createDefaultDirectionsMap();
    for (const meta of CAPTURE_DIRECTIONS_META) {
      const dirFrames = framesRef.current.filter(
        (f) => (f.direction || findNearestDirectionForPose(f.sensorYawDeg, f.sensorPitchDeg)) === meta.direction
      );
      const ok = sectorComplete(meta.direction, framesRef.current);
      map[meta.direction] = {
        direction: meta.direction,
        labelFa: meta.labelFa,
        targetYawDeg: meta.targetYawDeg,
        targetPitchDeg: meta.targetPitchDeg,
        status: ok ? 'approved' : dirFrames.length > 0 ? 'needs_fix' : 'unregistered',
        primaryFrameId: dirFrames[0]?.id,
        supplementalFrameIds: dirFrames.slice(1).map((f) => f.id),
      };
    }
    return map;
  };

  const finishStitchOnly = () => {
    if (captureBusyRef.current || finishOnceRef.current) return;
    finishOnceRef.current = true;
    setScanning(false);
    onCompleteSpot({
      nodeId: node.id,
      frames: framesRef.current,
      directions: buildDirectionsSnapshot(),
      calibration,
      mode: 'stitch_only',
    });
  };

  const startWalkClipRecording = () => {
    if (captureBusyRef.current || finishOnceRef.current) return;
    finishOnceRef.current = true;
    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') {
      // Fallback: transition smoothly without video clip
      onCompleteSpot({
        nodeId: node.id,
        frames: framesRef.current,
        directions: buildDirectionsSnapshot(),
        calibration,
        mode: 'stitch_and_walk_next',
        forwardYawDeg: poseRef.current.yaw,
      });
      return;
    }

    setScanning(false);
    setPhase('walk_clip');
    walkChunksRef.current = [];
    walkStartMsRef.current = performance.now();
    walkMotionSeenRef.current = false;
    walkStillSinceRef.current = null;
    walkPreviousLumaRef.current = null;
    walkFinishModeRef.current = 'stitch_and_walk_next';
    forwardYawRef.current = poseRef.current.yaw;
    setWalkElapsedSec(0);

    try {
      const mimeType = pickSupportedTransitionMimeType();
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: perfProfile.transitionVideoBitrateBps,
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) walkChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        if (!mountedRef.current) return;
        setRecordingWalk(false);
        const durSec = Math.max(1, Math.round((performance.now() - walkStartMsRef.current) / 1000));
        const blob =
          walkChunksRef.current.length > 0
            ? new Blob(walkChunksRef.current, { type: mimeType })
            : undefined;
        onCompleteSpot({
          nodeId: node.id,
          frames: framesRef.current,
          directions: buildDirectionsSnapshot(),
          calibration,
          mode: walkFinishModeRef.current,
          transitionVideoBlob: blob,
          transitionDurationSec: durSec,
          forwardYawDeg: forwardYawRef.current,
        });
      };
      recorderRef.current = recorder;
      recorder.start(300);
      setRecordingWalk(true);
      setLiveHintFa(
        automaticWholeHome
          ? `آرام از در عبور کنید و به فضای بعدی بروید؛ وقتی به مقصد رسیدید، ثبت به‌صورت خودکار متوقف می‌شود.`
          : `آرام به‌سمت ${nextDestinationLabel || 'نقطه بعدی'} قدم بزنید و سپس دکمه توقف را بزنید.`
      );
    } catch {
      onCompleteSpot({
        nodeId: node.id,
        frames: framesRef.current,
        directions: buildDirectionsSnapshot(),
        calibration,
        mode: 'stitch_and_walk_next',
        forwardYawDeg: poseRef.current.yaw,
      });
    }
  };

  // Once all six coverage sectors are genuinely captured, begin the doorway transition automatically.
  useEffect(() => {
    if (!automaticWholeHome || !scanning || !allSectorsCovered || phase !== 'sector_scan' || processingFrame) return;
    startWalkClipRecording();
  }, [allSectorsCovered, automaticWholeHome, phase, scanning, processingFrame]);

  const handleStopWalkClip = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleFinishWholeHomeTour = () => {
    walkFinishModeRef.current = 'finish_tour';
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
      return;
    }
    onCompleteSpot({
      nodeId: node.id,
      frames: framesRef.current,
      directions: buildDirectionsSnapshot(),
      calibration,
      mode: 'finish_tour',
      forwardYawDeg: poseRef.current.yaw,
    });
  };

  // Detect arrival without asking the owner to press a stop button: wait for visible movement,
  // then stop after the camera view remains still for a short interval.
  useEffect(() => {
    if (!automaticWholeHome || !recordingWalk) return;
    const canvas = document.createElement('canvas');
    canvas.width = 48;
    canvas.height = 27;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || video.readyState < 2) return;
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const luma = new Uint8Array(canvas.width * canvas.height);
      for (let i = 0, p = 0; i < pixels.length; i += 4, p++) {
        const value = Math.round(pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114);
        luma[p] = value;
      }
      const previous = walkPreviousLumaRef.current;
      walkPreviousLumaRef.current = luma;
      if (!previous) return;
      let diff = 0;
      for (let i = 0; i < luma.length; i += 3) diff += Math.abs(luma[i] - previous[i]);
      diff /= Math.ceil(luma.length / 3);
      const now = performance.now();
      if (diff >= 5.2) {
        const firstMotion = !walkMotionSeenRef.current;
        walkMotionSeenRef.current = true;
        walkStillSinceRef.current = null;
        if (firstMotion) setLiveHintFa('حرکت شما ثبت می‌شود؛ پس از رسیدن به فضای بعدی چند لحظه مکث کنید.');
      } else if (walkMotionSeenRef.current && diff <= 2.8) {
        if (walkStillSinceRef.current === null) walkStillSinceRef.current = now;
        if (now - walkStillSinceRef.current >= 1900 && recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      } else if (walkMotionSeenRef.current) {
        walkStillSinceRef.current = null;
      }
    }, 320);
    return () => window.clearInterval(timer);
  }, [automaticWholeHome, recordingWalk]);

  const handleResetCurrentSpot = async () => {
    if (!draftReady || captureBusyRef.current || phase !== 'sector_scan' || !window.confirm('تصاویر این نقطه پاک شوند؟ تصاویر سایر نقاط حفظ می‌شوند.')) return;
    setScanning(false);
    await visionDb.deleteRawFramesForNode(projectId, space.id, node.id);
    framesRef.current = [];
    prevFeaturesRef.current = null;
    targetStableSinceRef.current = null;
    setFrames([]);
    setLiveHintFa('تصاویر این نقطه پاک شد؛ از هدف اول دوباره شروع کنید.');
  };

  const hasUltraWide = lenses.some((l) => l.kind === 'ultra_wide');

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      dir="rtl"
      data-testid="smart-walk-camera-studio"
      className="fixed inset-0 z-[9990] bg-black text-white select-none overflow-hidden"
    >
      {/* Floating top controls */}
      <header className="absolute top-0 inset-x-0 z-30 px-3 pt-[max(.75rem,env(safe-area-inset-top))] pb-3 bg-gradient-to-b from-black/85 via-black/40 to-transparent flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-extrabold truncate">{space.name}</div>
          <div className="text-[11px] text-[#C4C4CE] tabular-nums">
            {phase === 'walk_clip'
              ? `در حال ضبط حرکت (${walkElapsedSec} از ${perfProfile.maxTransitionDurationSec} ثانیه)`
              : `${capturedTargetIds.size} از ${targetSlots.length} نقطه ثبت شد · ${frames.length} عکس`}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {hasUltraWide && phase === 'sector_scan' && (
            <button
              type="button"
              onClick={() => {
                const uw = lenses.find((l) => l.kind === 'ultra_wide');
                const wide = lenses.find((l) => l.kind === 'wide') || lenses[0];
                const target = activeLens?.kind === 'ultra_wide' ? wide : uw;
                if (target && !captureBusyRef.current) void startCameraStream(target);
              }}
              disabled={processingFrame || scanning || frames.length > 0}
              className="min-h-[40px] px-3 rounded-xl bg-[#24242B] text-[#ECB122] text-xs font-extrabold disabled:opacity-40"
            >
              {activeLens?.kind === 'ultra_wide' ? '۰.۵×' : '۱×'}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleResetCurrentSpot().catch(() => { setLiveIssueType('warn'); setLiveHintFa('بازنشانی ناموفق بود.'); })}
            disabled={processingFrame || phase !== 'sector_scan'}
            aria-label="شروع دوباره این نقطه"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-[#24242B] flex items-center justify-center"
          >
            <RotateCcw className="w-4 h-4 text-[#C4C4CE]" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="بستن دوربین"
            className="min-h-[40px] min-w-[40px] rounded-xl bg-[#24242B] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* True edge-to-edge camera viewport */}
      <div className="absolute inset-0 bg-black overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="absolute inset-0 w-full h-full object-cover"
        />

        {/* Subtle accept flash */}
        {flashTick && (
          <div className="pointer-events-none absolute inset-0 border-4 border-[#4ADE80]/80 transition-opacity" />
        )}

        {/* Center level guide while walking and scanning */}
        {cameraState === 'ready' && phase === 'sector_scan' && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div
              className={`w-28 h-28 rounded-full border-2 flex items-center justify-center transition-colors ${
                liveIssueType === 'warn' ? 'border-[#F59E0B]' : 'border-[#ECB122]/85'
              }`}
              style={{
                transform: sensorActive
                  ? `rotate(${Math.max(-20, Math.min(20, -livePoseDisplay.roll))}deg)`
                  : undefined,
              }}
            >
              <div className="w-2.5 h-2.5 rounded-full bg-[#ECB122]" />
            </div>
          </div>
        )}

        {/* Next target marker follows the live camera orientation. */}
        {cameraState === 'ready' && phase === 'sector_scan' && sensorActive && nextTargetSlot && (
          <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-1/2" style={{
            left: `${Math.max(8, Math.min(92, 50 + (wrapDeg180(nextTargetSlot.yawDeg - livePoseDisplay.yaw) / calibration.hfovDeg) * 100))}%`,
            top: `${Math.max(10, Math.min(90, 50 - ((nextTargetSlot.pitchDeg - livePoseDisplay.pitch) / calibration.vfovDeg) * 100))}%`,
          }}>
            <div className="w-12 h-12 rounded-full border-[3px] border-[#F5B82E] bg-[#F5B82E]/20 shadow-[0_0_22px_rgba(245,184,46,.8)] flex items-center justify-center"><div className="w-2.5 h-2.5 rounded-full bg-[#F5B82E]" /></div>
          </div>
        )}

        {/* Live Single-Line Guidance Banner */}
        {cameraState === 'ready' && (
          <div className="pointer-events-none absolute top-3 inset-x-4 flex justify-center">
            <div
              className={`px-3.5 py-2 rounded-xl text-xs font-bold text-center max-w-sm ${
                liveIssueType === 'warn'
                  ? 'bg-[#78350F]/90 text-[#FDE68A]'
                  : 'bg-[#141416]/85 text-white'
              }`}
            >
              {phase === 'sector_scan' && nextTargetSlot
                ? `هدف ${capturedTargetIds.size + 1} از ${targetSlots.length}: ${nextTargetSlot.labelFa} — نقطه زرد را به مرکز نزدیک کنید.`
                : liveHintFa}
            </div>
          </div>
        )}

        {/* iOS Orientation Permission Prompt */}
        {iosNeedsSensorPerm && cameraState === 'ready' && (
          <div className="absolute bottom-4 inset-x-4 flex justify-center z-10">
            <button
              type="button"
              onClick={requestIosSensorPermission}
              className="min-h-[44px] px-4 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold"
            >
              فعال‌سازی حسگر چرخش گوشی
            </button>
          </div>
        )}

        {cameraState === 'error' && (
          <div className="absolute inset-0 bg-[#141416] flex flex-col items-center justify-center p-6 text-center gap-3">
            <AlertTriangle className="w-10 h-10 text-[#ECB122]" />
            <p className="text-sm font-bold text-white max-w-xs leading-7">{cameraError}</p>
            <button
              type="button"
              onClick={() => void startCameraStream(null)}
              className="min-h-[48px] px-6 rounded-xl bg-[#ECB122] text-[#141416] text-sm font-extrabold"
            >
              تلاش دوباره
            </button>
          </div>
        )}
      </div>

      {/* Floating thumb-zone dock; live camera remains full-bleed behind it */}
      <footer className="absolute bottom-0 inset-x-0 z-30 px-3 pt-8 pb-[max(.85rem,env(safe-area-inset-bottom))] space-y-2.5 bg-gradient-to-t from-black via-black/90 to-transparent border-0">
        {phase === 'sector_scan' ? (
          <>
            {/* 6-Sector Dome Indicator Grid (Green when truly covered) */}
            <div className="mb-1 rounded-xl bg-black/55 backdrop-blur-xl border border-white/15 px-3 py-2 text-center text-xs text-[#FDE68A]" data-testid="guided-target-progress">
              {nextTargetSlot ? `هدف ${capturedTargetIds.size + 1} از ${targetSlots.length}: ${nextTargetSlot.labelFa}` : 'تمام هدف‌های تصویربرداری ثبت شدند؛ در حال بررسی پوشش نهایی.'}
            </div>
            <div className="grid grid-cols-6 gap-1.5" data-testid="smart-walk-6-sectors">
              {CAPTURE_DIRECTIONS_META.map((meta) => {
                const count = sectorCounts[meta.direction];
                const need = requiredPerSector[meta.direction];
                const isDone = sectorComplete(meta.direction);
                const isFocused = focusDirections?.includes(meta.direction);
                const isCurrent =
                  (sensorActive ? livePoseDisplay.direction : selectedManualDir) === meta.direction;

                return (
                  <button
                    key={meta.direction}
                    type="button"
                    onClick={() => setSelectedManualDir(meta.direction)}
                    className={`min-h-[42px] sm:min-h-[46px] rounded-lg sm:rounded-xl text-[10px] sm:text-[11px] font-bold flex flex-col items-center justify-center gap-0.5 transition-colors border backdrop-blur-md ${
                      isDone
                        ? 'bg-[#15803D] border-[#4ADE80]/70 text-white'
                        : isCurrent
                        ? 'bg-[#ECB122]/20 border-[#ECB122] text-[#ECB122]'
                        : isFocused
                        ? 'bg-[#78350F]/40 border-[#F59E0B]/70 text-[#FDE68A]'
                        : 'bg-[#1F1F24] border-white/10 text-[#C4C4CE]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-0.5 leading-none">
                      {isDone && <Check className="w-3 h-3" />}
                      {meta.labelFa}
                    </span>
                    <span className="text-[10px] opacity-80 tabular-nums">
                      {count}/{need}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Primary Thumb Actions */}
            {automaticWholeHome && !allSectorsCovered && (
              <div className="rounded-xl bg-[#24242B] border border-[#ECB122]/25 px-3 py-2 text-center text-xs text-[#E7D7A5]">
                {scanning
                  ? `ثبت خودکار فعال است؛ ${nextTargetSlot?.labelFa || nextMissingSector?.shortHintFa || 'آرام بچرخید'}.`
                  : 'برای ادامه اسکن، شروع را بزنید.'}
              </div>
            )}
            <div className="flex items-center gap-2">
              {!allSectorsCovered ? (
                <>
                  <button
                    type="button"
                    data-testid="smart-walk-start-btn"
                    onClick={() => { autoStartedRef.current = true; setScanning((s) => !s); }}
                    disabled={cameraState !== 'ready' || !draftReady || !sensorActive}
                    className={`flex-1 min-h-[52px] rounded-2xl text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-50 ${
                      scanning ? 'bg-[#2A2A32] text-white' : 'bg-[#ECB122] text-[#141416]'
                    }`}
                  >
                    {scanning ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                    <span>{scanning ? 'توقف موقت' : 'شروع تصویربرداری'}</span>
                  </button>

                  {!sensorActive && !automaticWholeHome && (
                    <button
                      type="button"
                      onClick={() => void captureValidatedFrame({ forceManual: true, overrideDir: selectedManualDir })}
                      disabled={cameraState !== 'ready' || !draftReady || processingFrame}
                      className="min-h-[52px] px-4 rounded-2xl bg-[#24242B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Camera className="w-4 h-4 text-[#ECB122]" />
                      <span>ثبت</span>
                    </button>
                  )}


                </>
              ) : automaticWholeHome ? (
                <button type="button" onClick={startWalkClipRecording} disabled={processingFrame} className="flex-1 min-h-[48px] rounded-xl bg-[#1F3A2B] text-[#BBF7D0] text-xs font-bold flex items-center justify-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>پوشش کامل شد؛ حرکت به فضای بعدی</span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={finishStitchOnly}
                    className="flex-1 min-h-[52px] rounded-2xl bg-[#ECB122] text-[#141416] text-sm font-extrabold inline-flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 className="w-5 h-5" />
                    <span>تأیید و ساخت پانوراما</span>
                  </button>

                  <button
                    type="button"
                    onClick={startWalkClipRecording}
                    className="min-h-[52px] px-3.5 rounded-2xl bg-[#1F3A2B] text-[#4ADE80] text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Footprints className="w-4 h-4" />
                    <span>حرکت به بعد</span>
                  </button>
                </>
              )}
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2.5">
            {automaticWholeHome && (
              <div className="flex-1 text-center text-xs text-[#BBF7D0] leading-5">
                آرام حرکت کنید؛ پس از مکث در فضای بعدی، ثبت خودکار ادامه پیدا می‌کند.
              </div>
            )}
            {guidedWholeHome && (
              <button type="button" onClick={handleFinishWholeHomeTour} className="min-h-[52px] px-3 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold">
                پایان تور
              </button>
            )}
            <button
              type="button"
              onClick={handleStopWalkClip}
              className="flex-1 min-h-[52px] rounded-2xl bg-[#DC2626] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2"
            >
              <Square className="w-4 h-4 fill-white" />
              <span>{automaticWholeHome ? 'ثبت مقصد (در صورت نیاز)' : `رسیدم · پایان حرکت (${walkElapsedSec}ث)`}</span>
            </button>
          </div>
        )}
      </footer>
    </div>,
    document.body
  );
}
