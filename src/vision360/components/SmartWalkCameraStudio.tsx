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
  w3cOrientationToCameraPose,
} from '../cv/captureMath';
import { analyzeFrameQuality, extractFeaturesFromRgba, matchFeatureSets } from '../cv/featureVision';
import { createDefaultDirectionsMap, findNearestDirectionForPose } from '../cv/navigationGraph';
import { getMobileRuntimeProfile, pickSupportedTransitionMimeType } from '../mobilePerfManager';
import { visionDb } from '../storage/indexedDbStore';

export type SmartWalkCaptureFinishMode = 'stitch_only' | 'stitch_and_walk_next';

export interface SmartWalkCameraStudioProps {
  projectId: string;
  space: VisionSpace;
  node: VisionCaptureNode;
  nextDestinationLabel?: string;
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

  const [frames, setFrames] = useState<VisionFrameRecord[]>([]);
  const [selectedManualDir, setSelectedManualDir] = useState<CaptureDirection>(
    focusDirections?.[0] || 'front'
  );
  const [liveHintFa, setLiveHintFa] = useState(
    'روی «شروع تصویربرداری» بزنید و آرام در جای خود بچرخید.'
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
  const prevFeaturesRef = useRef<ReturnType<typeof extractFeaturesFromRgba> | null>(null);
  const existingHashesRef = useRef<string[]>([]);
  const framesRef = useRef<VisionFrameRecord[]>([]);
  const lastCaptureAtRef = useRef<number>(0);
  const captureBusyRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(()=>{mountedRef.current=true;return()=>{mountedRef.current=false;};},[]);
  const forwardYawRef = useRef<number>(0);

  useEffect(() => {
    framesRef.current = frames;
  }, [frames]);

  // Load any previously saved frames for this spot (supports resume / targeted recapture)
  useEffect(() => {
    let cancelled = false;
    visionDb.listFramesByNode(projectId, space.id, node.id).then((rows) => {
      if (cancelled) return;
      setFrames(rows);
      existingHashesRef.current = rows
        .map((r) => r.metrics.dHash)
        .filter((h): h is string => Boolean(h));
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, space.id, node.id]);

  // Lock body scroll & stop streams on unmount
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const startCameraStream = useCallback(async (lens?: CameraLensInfo | null) => {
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
      streamRef.current = stream;

      const list = await enumerateCameraLenses();
      setLenses(list.lenses);
      const chosen = lens || list.preferredLens || null;
      setActiveLens(chosen);

      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => {});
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
      setCameraState('error');
      setCameraError('اجازه دسترسی به دوربین داده نشد یا دوربین آزاد نیست.');
    }
  }, []);

  useEffect(() => {
    void startCameraStream(null);
  }, [startCameraStream]);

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
        const res = await req();
        if (res === 'granted') setIosNeedsSensorPerm(false);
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

  const completedSectorsCount = CAPTURE_DIRECTIONS_META.filter(
    (m) => sectorCounts[m.direction] >= requiredPerSector[m.direction]
  ).length;
  const allSectorsCovered = completedSectorsCount === 6;
  const nextDirection = CAPTURE_DIRECTIONS_META.find(m=>sectorCounts[m.direction]<requiredPerSector[m.direction]);
  const nextDirectionHint = !nextDirection ? 'تمام جهت‌ها ثبت شد' : nextDirection.direction==='ceiling' ? 'گوشی را به‌آرامی بالا بگیرید؛ سقف را ثبت کنید' : nextDirection.direction==='floor' ? 'گوشی را به‌آرامی رو به کف بگیرید' : `آرام به سمت ${nextDirection.labelFa} بچرخید و در جای خود بمانید`;
  useEffect(()=>{if(allSectorsCovered)setScanning(false);},[allSectorsCovered]);

  // Capture a single validated frame into IndexedDB
  const captureValidatedFrame = useCallback(
    async (opts: { forceManual?: boolean; overrideDir?: CaptureDirection }) => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || video.videoWidth <= 0) return;

      const sW = 320;
      const sH = Math.max(180, Math.round((sW * video.videoHeight) / video.videoWidth));
      const sCanvas = sampleCanvasRef.current || document.createElement('canvas');
      sampleCanvasRef.current = sCanvas;
      sCanvas.width = sW;
      sCanvas.height = sH;
      const sCtx = sCanvas.getContext('2d', { willReadFrequently: true });
      if (!sCtx) return;
      sCtx.drawImage(video, 0, 0, sW, sH);
      const rgba = sCtx.getImageData(0, 0, sW, sH).data;

      const pose = poseRef.current;
      const activeDir = opts.overrideDir || (sensorActive ? findNearestDirectionForPose(pose.yaw, pose.pitch) : selectedManualDir);
      const meta = CAPTURE_DIRECTIONS_META.find((m) => m.direction === activeDir) || CAPTURE_DIRECTIONS_META[0];

      // Phone level check (relaxed when pointing directly up/down toward ceiling/floor)
      const isPole = activeDir === 'ceiling' || activeDir === 'floor';
      if (!opts.forceManual && !isPole && Math.abs(pose.roll) > 18 && sensorActive) {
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

      const { metrics } = analyzeFrameQuality(
        rgba,
        sW,
        sH,
        pose.angVel,
        prevFeaturesRef.current,
        opts.forceManual ? [] : existingHashesRef.current
      );

      if (!opts.forceManual) {
        if (metrics.sharpnessScore < 20) {
          setLiveIssueType('warn');
          setLiveHintFa('تصویر کمی تار است — یک لحظه دست را ثابت نگه دارید.');
          return;
        }
        if (metrics.overexposedRatio > 0.45 || metrics.underexposedRatio > 0.5) {
          setLiveIssueType('warn');
          setLiveHintFa('نور محیط نامتعادل است؛ مستقیم رو به پنجره نگیرید.');
          return;
        }
        if (metrics.isDuplicate) {
          setLiveIssueType('ok');
          setLiveHintFa('این زاویه ثبت شده — آرام به جهت بعدی بچرخید.');
          return;
        }

        // Detect unintended walking translation drift while standing in one spot
        if (prevFeaturesRef.current && pose.angVel < 8 && sensorActive) {
          const curFeat = extractFeaturesFromRgba(rgba, sW, sH, 110, 80);
          const matches = matchFeatureSets(prevFeaturesRef.current, curFeat, 68, 0.85);
          if (matches.length >= 8) {
            const shifts = matches.map((m) => {
              const a = prevFeaturesRef.current!.keypoints[m.idxA];
              const b = curFeat.keypoints[m.idxB];
              return Math.hypot((b.x - a.x) / sW, (b.y - a.y) / sH);
            });
            shifts.sort((x, y) => x - y);
            const med = shifts[Math.floor(shifts.length / 2)];
            if (med > 0.24) {
              setLiveIssueType('warn');
              setLiveHintFa('در همان نقطه ثابت بایستید و فقط بچرخید (راه نروید).');
              return;
            }
          }
        }

        // Enforce sufficient angular/overlap spacing inside the same sector
        const currentCount = framesRef.current.filter(
          (f) => (f.direction || findNearestDirectionForPose(f.sensorYawDeg, f.sensorPitchDeg)) === activeDir
        ).length;
        if (currentCount >= requiredPerSector[activeDir] + 1) {
          setLiveIssueType('ok');
          setLiveHintFa(`جهت «${meta.labelFa}» کامل است؛ به سمت جهت بعدی بچرخید.`);
          return;
        }

        const tooClose = framesRef.current.some(
          (f) =>
            angularDistanceSphericalDeg(
              f.sensorYawDeg,
              f.sensorPitchDeg,
              sensorActive ? pose.yaw : meta.targetYawDeg,
              sensorActive ? pose.pitch : meta.targetPitchDeg
            ) < Math.max(18, calibration.hfovDeg * 0.34)
        );
        if (tooClose && sensorActive) {
          setLiveIssueType('ok');
          setLiveHintFa('آرام‌تر به سمت بخش سفید بچرخید.');
          return;
        }
      }

      // Encode high-quality JPEG/WebP frame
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

      const blob = await new Promise<Blob | null>((resolve) =>
        cCanvas.toBlob(resolve, perfProfile.preferWebP ? 'image/webp' : 'image/jpeg', 0.85)
      );
      if (!blob) return;

      const frameId = `frm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const blobKey = `frame:${projectId}:${space.id}:${node.id}:${frameId}`;
      const record: VisionFrameRecord = {
        id: frameId,
        projectId,
        spaceId: space.id,
        nodeId: node.id,
        direction: activeDir,
        slotId: `${activeDir}_${Date.now().toString(36)}`,
        ring: meta.ring,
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
      if (!mountedRef.current) return;
      if (metrics.dHash) existingHashesRef.current.push(metrics.dHash);
      prevFeaturesRef.current = extractFeaturesFromRgba(rgba, sW, sH, 110, 80);
      lastCaptureAtRef.current = performance.now();

      framesRef.current = [...framesRef.current, record];
      setFrames(framesRef.current);
      setFlashTick(true);
      window.setTimeout(() => setFlashTick(false), 180);
      setLiveIssueType('ok');
      setLiveHintFa(`جهت «${meta.labelFa}» ثبت شد — آرام ادامه دهید.`);

      if (!sensorActive && opts.forceManual) {
        const nextIncomplete = CAPTURE_DIRECTIONS_META.find(
          (m) => m.direction !== activeDir && (sectorCounts[m.direction] || 0) < requiredPerSector[m.direction]
        );
        if (nextIncomplete) setSelectedManualDir(nextIncomplete.direction);
      }
    },
    [
      calibration.hfovDeg,
      calibration.vfovDeg,
      node.id,
      perfProfile.preferWebP,
      perfProfile.tier,
      projectId,
      requiredPerSector,
      sectorCounts,
      selectedManualDir,
      sensorActive,
      space.id,
    ]
  );

  // Automatic real-time video frame extraction loop (~2.4 fps) during fixed-spot scan
  useEffect(() => {
    if (!scanning || !sensorActive || allSectorsCovered || phase !== 'sector_scan' || cameraState !== 'ready') return;
    const id = window.setInterval(() => {
      if (captureBusyRef.current || performance.now() - lastCaptureAtRef.current < 420) return;
      captureBusyRef.current=true;
      void captureValidatedFrame({ forceManual: false }).catch(()=>{setLiveIssueType('warn');setLiveHintFa('ثبت تصویر ناموفق بود، دوباره تلاش کنید.');}).finally(()=>{captureBusyRef.current=false;});
    }, 450);
    return () => window.clearInterval(id);
  }, [cameraState, captureValidatedFrame, phase, scanning, sensorActive, allSectorsCovered]);

  // Walk-to-Next-Spot timer
  useEffect(() => {
    if (!recordingWalk) return;
    const id = window.setInterval(() => {
      const sec = Math.floor((performance.now() - walkStartMsRef.current) / 1000);
      setWalkElapsedSec(sec);
      if (sec >= perfProfile.maxTransitionDurationSec) {
        recorderRef.current?.stop();
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [perfProfile.maxTransitionDurationSec, recordingWalk]);

  const buildDirectionsSnapshot = (): Record<CaptureDirection, DirectionSlotState> => {
    const map = createDefaultDirectionsMap();
    for (const meta of CAPTURE_DIRECTIONS_META) {
      const dirFrames = framesRef.current.filter(
        (f) => (f.direction || findNearestDirectionForPose(f.sensorYawDeg, f.sensorPitchDeg)) === meta.direction
      );
      const ok = dirFrames.length >= requiredPerSector[meta.direction];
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
          mode: 'stitch_and_walk_next',
          transitionVideoBlob: blob,
          transitionDurationSec: durSec,
          forwardYawDeg: forwardYawRef.current,
        });
      };
      recorderRef.current = recorder;
      recorder.start(300);
      setRecordingWalk(true);
      setLiveHintFa(
        `آرام به‌سمت ${nextDestinationLabel || 'نقطه بعدی'} قدم بزنید و سپس دکمه توقف را بزنید.`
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

  const handleStopWalkClip = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleResetCurrentSpot = async () => {
    if (!window.confirm('تصاویر ثبت‌شده همین نقطه پاک شوند و دوباره تصویربرداری کنید؟')) return;
    setScanning(false);
    await visionDb.deleteRawFramesForNode(projectId, space.id, node.id);
    existingHashesRef.current = [];
    prevFeaturesRef.current = null;
    framesRef.current=[];
    setFrames([]);
    setLiveHintFa('تصاویر این نقطه پاک شد؛ از جلو دوباره شروع کنید.');
  };

  const hasUltraWide = lenses.some((l) => l.kind === 'ultra_wide');

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      dir="rtl"
      data-testid="smart-walk-camera-studio"
      className="fixed inset-0 z-[9990] bg-[#141416] text-white flex flex-col select-none overflow-hidden"
    >
      {/* Slim Top Bar */}
      <header className="shrink-0 z-20 px-3 py-2.5 bg-[#141416]/90 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-sm font-extrabold truncate">{space.name}</div>
          <div className="text-[11px] text-[#C4C4CE] tabular-nums">
            {phase === 'walk_clip'
              ? `در حال ضبط حرکت (${walkElapsedSec} از ${perfProfile.maxTransitionDurationSec} ثانیه)`
              : `${completedSectorsCount} از ۶ جهت تکمیل · ${frames.length} فریم`}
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
                if (target) void startCameraStream(target);
              }}
              className="min-h-[40px] px-3 rounded-xl bg-[#24242B] text-[#ECB122] text-xs font-extrabold"
            >
              {activeLens?.kind === 'ultra_wide' ? '۰.۵×' : '۱×'}
            </button>
          )}
          <button
            type="button"
            onClick={handleResetCurrentSpot}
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

      {/* Fullscreen Live Camera Viewport */}
      <div className="relative flex-1 min-h-0 bg-black flex items-center justify-center overflow-hidden">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="w-full h-full object-cover"
        />

        {/* Subtle accept flash */}
        {flashTick && (
          <div className="pointer-events-none absolute inset-0 border-4 border-[#4ADE80]/80 transition-opacity" />
        )}

        {/* Center Level Horizon Guide during fixed-spot scan */}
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
              <div>{liveHintFa}</div>
              {phase==='sector_scan' && <div className="mt-2 text-[#ECB122] text-sm font-black">{nextDirectionHint}</div>}
              {phase==='sector_scan' && !sensorActive && <div className="mt-1 text-[11px] text-white">برای ثبت دستی ابتدا جهت درست را انتخاب کنید؛ حسگر جهت در دسترس نیست.</div>}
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

      {/* Bottom Thumb-Zone Control Dock */}
      <footer className="shrink-0 bg-[#141416] px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-3 border-t border-white/10">
        {phase === 'sector_scan' ? (
          <>
            {/* 6-Sector Dome Indicator Grid (Green when truly covered) */}
            <div className="grid grid-cols-6 gap-1.5" data-testid="smart-walk-6-sectors">
              {CAPTURE_DIRECTIONS_META.map((meta) => {
                const count = sectorCounts[meta.direction];
                const need = requiredPerSector[meta.direction];
                const isDone = count >= need;
                const isFocused = focusDirections?.includes(meta.direction);
                const isCurrent =
                  (sensorActive ? livePoseDisplay.direction : selectedManualDir) === meta.direction;

                return (
                  <button
                    key={meta.direction}
                    type="button"
                    onClick={() => setSelectedManualDir(meta.direction)}
                    className={`min-h-[46px] rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-0.5 transition-colors border ${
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
            <div className="flex items-center gap-2">
              {!allSectorsCovered ? (
                <>
                  <button
                    type="button"
                    data-testid="smart-walk-start-btn"
                    onClick={() => setScanning((s) => !s)}
                    disabled={cameraState !== 'ready' || !sensorActive}
                    className={`flex-1 min-h-[52px] rounded-2xl text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-50 ${
                      scanning ? 'bg-[#2A2A32] text-white' : 'bg-[#ECB122] text-[#141416]'
                    }`}
                  >
                    {scanning ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                    <span>{scanning ? 'توقف موقت' : 'شروع تصویربرداری'}</span>
                  </button>

                  {!sensorActive && (
                    <button
                      type="button"
                      onClick={() => void captureValidatedFrame({ forceManual: true, overrideDir: selectedManualDir })}
                      disabled={cameraState !== 'ready'}
                      className="min-h-[52px] px-4 rounded-2xl bg-[#24242B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Camera className="w-4 h-4 text-[#ECB122]" />
                      <span>ثبت</span>
                    </button>
                  )}


                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={nextDestinationLabel ? startWalkClipRecording : finishStitchOnly}
                    className="flex-1 min-h-[52px] rounded-2xl bg-[#ECB122] text-[#141416] text-sm font-extrabold inline-flex items-center justify-center gap-2"
                  >
                    <CheckCircle2 className="w-5 h-5" />
                    <span>{nextDestinationLabel ? 'تأیید فضا و رفتن به '+nextDestinationLabel : 'تأیید آخرین فضا و تکمیل تور'}</span>
                  </button>
                  {nextDestinationLabel && <button type="button" onClick={finishStitchOnly} className="min-h-[52px] px-3 rounded-xl bg-[#24242B] text-white text-xs font-bold">توقف و ذخیره</button>}
                </>
              )}
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleStopWalkClip}
              className="flex-1 min-h-[52px] rounded-2xl bg-[#DC2626] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2"
            >
              <Square className="w-4 h-4 fill-white" />
              <span>رسیدم · پایان حرکت ({walkElapsedSec}ث)</span>
            </button>
          </div>
        )}
      </footer>
    </div>,
    document.body
  );
}
