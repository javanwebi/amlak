import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  DoorOpen,
  Download,
  Film,
  Footprints,
  Pause,
  Play,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import JSZip from 'jszip';
import { api } from '../../api/client';
import { toPersianDigits } from '../../utils/propertyLogic';
import { calibrateCameraFov, classifyCameraLens, detectDeviceCapabilities } from '../capabilities';
import {
  type Mat3,
  angularDistanceSphericalDeg,
  w3cOrientationToCameraPose,
} from '../cv/captureMath';
import {
  type ExtractedKeyframeRecord,
  type WalkthroughQualitySummary,
  buildWalkthroughManifestPayload,
  computeCalibratedIntrinsics,
  evaluateWalkthroughFrame,
  summarizeWalkthroughQuality,
} from '../cv/keyframeExtractor';
import type { VisionSpace } from '../types';
import { visionDb } from '../storage/indexedDbStore';

export interface ContinuousWalkthroughStudioProps {
  propertyId: string;
  projectTitle: string;
  spaces: VisionSpace[];
  onClose: () => void;
  onJobQueued?: (jobId: string, summary: WalkthroughQualitySummary) => void;
  onSwitchToPanoramaFallback?: () => void;
}

function getViewportScreenAngleDeg(): number {
  if (typeof window === 'undefined') return 0;
  const screenAngle =
    typeof window.screen?.orientation?.angle === 'number'
      ? window.screen.orientation.angle
      : Number((window as unknown as { orientation?: number }).orientation || 0);
  return Number.isFinite(screenAngle) ? screenAngle : 0;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('خواندن تصویر ناموفق بود.'));
    reader.readAsDataURL(blob);
  });
}

async function canvasToJpegBlob(canvas: HTMLCanvasElement, quality = 0.88): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('تبدیل فریم به تصویر ناموفق بود.'))),
      'image/jpeg',
      quality
    );
  });
}

export function ContinuousWalkthroughStudio({
  propertyId,
  projectTitle,
  spaces,
  onClose,
  onJobQueued,
  onSwitchToPanoramaFallback,
}: ContinuousWalkthroughStudioProps) {
  const orderedSpaces = useMemo(
    () => spaces.filter((s) => s.existsInProperty),
    [spaces]
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const importVideoInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [viewStage, setViewStage] = useState<'capture' | 'review'>('capture');
  const [activeSpaceIdx, setActiveSpaceIdx] = useState(0);

  const [keyframes, setKeyframes] = useState<ExtractedKeyframeRecord[]>([]);
  const [restoringDraft, setRestoringDraft] = useState(true);
  const [draftRestored, setDraftRestored] = useState(false);
  const keyframeIndexRef = useRef(0);
  const previewUrlsRef = useRef<string[]>([]);
  const [recordedVideoBlob, setRecordedVideoBlob] = useState<Blob | null>(null);
  const [importingVideo, setImportingVideo] = useState(false);
  const [importProgressPct, setImportProgressPct] = useState(0);
  const [liveHintFa, setLiveHintFa] = useState(
    'از درب ورودی شروع کنید؛ دکمه شروع را بزنید و هنگام راه رفتن آرام گوشی را بچرخانید.'
  );
  const [lastAcceptFlash, setLastAcceptFlash] = useState(false);

  const [submittingGpu, setSubmittingGpu] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [submitResult, setSubmitResult] = useState<{
    type: 'success' | 'blocked' | 'error';
    text: string;
    missing?: string[];
  } | null>(null);

  // Calibrated lens + IMU pose tracking refs
  const lensRef = useRef<{ hfovDeg: number; vfovDeg: number; k1: number; k2: number }>({
    hfovDeg: 68,
    vfovDeg: 52,
    k1: -0.025,
    k2: 0.008,
  });
  const basePoseRef = useRef<{ yaw: number; pitch: number } | null>(null);
  const smoothPoseRef = useRef<{ yaw: number; pitch: number; roll: number; time: number }>({
    yaw: 0,
    pitch: 0,
    roll: 0,
    time: performance.now(),
  });
  const prevKeyframeCtxRef = useRef<Parameters<typeof evaluateWalkthroughFrame>[0]['previousKeyframe']>(null);
  const angularVelRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const activeSpace = orderedSpaces[activeSpaceIdx] || orderedSpaces[0];
  const nextSpace = orderedSpaces[activeSpaceIdx + 1] || null;

  const qualitySummary = useMemo(() => summarizeWalkthroughQuality(keyframes), [keyframes]);

  const playTick = useCallback(
    (kind: 'accept' | 'space') => {
      if (!soundEnabled || typeof window === 'undefined') return;
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return;
        const ctx = audioCtxRef.current || new Ctx();
        audioCtxRef.current = ctx;
        if (ctx.state === 'suspended') void ctx.resume();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(kind === 'space' ? 920 : 680, ctx.currentTime);
        gain.gain.setValueAtTime(0.06, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.09);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.09);
      } catch {
        // ignore audio context errors
      }
    },
    [soundEnabled]
  );

  // Restore locally saved walkthrough frames after refresh/reopen.
  useEffect(() => {
    let cancelled = false;
    const restoreDraft = async () => {
      try {
        const manifestKey = `walkthrough:${propertyId}:manifest`;
        const savedManifest = await visionDb.getBlobAsset(manifestKey);
        if (!savedManifest) return;
        const parsed = JSON.parse(await savedManifest.blob.text()) as {
          schemaVersion: number;
          frames: Array<Omit<ExtractedKeyframeRecord, 'blob' | 'previewUrl'>>;
        };
        if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.frames)) return;
        const restored: ExtractedKeyframeRecord[] = [];
        for (const metadata of parsed.frames) {
          const asset = await visionDb.getBlobAsset(`walkthrough:${propertyId}:frame:${metadata.id}`);
          if (!asset) continue;
          restored.push({
            ...metadata,
            blob: asset.blob,
            previewUrl: URL.createObjectURL(asset.blob),
          });
        }
        restored.forEach((frame) => { if (frame.previewUrl) previewUrlsRef.current.push(frame.previewUrl); });
        if (cancelled || restored.length === 0) {
          restored.forEach((frame) => frame.previewUrl && URL.revokeObjectURL(frame.previewUrl));
          return;
        }
        restored.sort((a, b) => a.index - b.index);
        setKeyframes(restored);
        keyframeIndexRef.current = restored.length;
        setViewStage('review');
        setDraftRestored(true);
        const savedVideo = await visionDb.getBlobAsset(`walkthrough:${propertyId}:video`);
        if (!cancelled && savedVideo) setRecordedVideoBlob(savedVideo.blob);
        setLiveHintFa(`اسکن ذخیره‌شده بازیابی شد؛ ${restored.length} فریم آماده بررسی است.`);
      } catch {
        if (!cancelled) setLiveHintFa('بازیابی اسکن قبلی ممکن نشد؛ می‌توانید اسکن تازه‌ای شروع کنید.');
      } finally {
        if (!cancelled) setRestoringDraft(false);
      }
    };
    void restoreDraft();
    return () => { cancelled = true; };
  }, [propertyId]);

  // Stop camera & object URLs on unmount
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      recorderRef.current?.stop();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      audioCtxRef.current?.close().catch(() => {});
      previewUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewUrlsRef.current = [];
    };
  }, []);

  // Initialize continuous rear camera + calibrated FOV
  useEffect(() => {
    let cancelled = false;
    const caps = detectDeviceCapabilities();
    if (!caps.hasMediaDevices || !navigator.mediaDevices?.getUserMedia) {
      setCameraError('دسترسی به دوربین زنده در این مرورگر فعال نیست؛ می‌توانید ویدیوی ضبط‌شده با گوشی را بارگذاری کنید.');
      return;
    }

    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings?.() || {};
        const est = classifyCameraLens({ deviceId: track?.id || 'live', label: track?.label || '' }, 0);
        const w = Number(settings.width) || 1280;
        const h = Number(settings.height) || 720;
        const cal = calibrateCameraFov({
          lens: est,
          frameWidth: w,
          frameHeight: h,
          persist: true,
        });
        lensRef.current = { hfovDeg: cal.hfovDeg, vfovDeg: cal.vfovDeg, k1: cal.k1, k2: cal.k2 };

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
        setCameraReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError('اجازه استفاده از دوربین داده نشد یا دوربین آزاد نیست؛ می‌توانید ویدیوی اسکن را از گالری انتخاب کنید.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  // Track W3C SO(3) orientation cleanly
  useEffect(() => {
    const onOrient = (ev: DeviceOrientationEvent) => {
      if (ev.alpha === null || ev.beta === null || ev.gamma === null) return;
      const pose = w3cOrientationToCameraPose({
        alphaDeg: ev.alpha,
        betaDeg: ev.beta,
        gammaDeg: ev.gamma,
        screenAngleDeg: getViewportScreenAngleDeg(),
      });
      if (!basePoseRef.current) {
        basePoseRef.current = { yaw: pose.yawDeg, pitch: 0 };
      }
      const relYaw = ((pose.yawDeg - basePoseRef.current.yaw + 540) % 360) - 180;
      const now = performance.now();
      const dt = Math.max(0.016, (now - smoothPoseRef.current.time) / 1000);
      const deltaAngle = angularDistanceSphericalDeg(
        smoothPoseRef.current.yaw,
        smoothPoseRef.current.pitch,
        relYaw,
        pose.pitchDeg
      );
      angularVelRef.current = deltaAngle / dt;
      smoothPoseRef.current = {
        yaw: relYaw,
        pitch: pose.pitchDeg,
        roll: pose.rollDeg,
        time: now,
      };
    };

    window.addEventListener('deviceorientation', onOrient, true);
    return () => window.removeEventListener('deviceorientation', onOrient, true);
  }, []);

  const processCandidateCanvas = useCallback(
    async (canvas: HTMLCanvasElement, timestampMs: number, fallbackIdx: number) => {
      if (!activeSpace) return;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;

      // Downscale evaluation buffer to <= 320px wide for instant browser CV without blocking UI
      const evalW = Math.min(320, canvas.width);
      const evalH = Math.max(120, Math.round((evalW * canvas.height) / Math.max(1, canvas.width)));
      let evalCanvas = offscreenCanvasRef.current;
      if (!evalCanvas) {
        evalCanvas = document.createElement('canvas');
        offscreenCanvasRef.current = evalCanvas;
      }
      evalCanvas.width = evalW;
      evalCanvas.height = evalH;
      const eCtx = evalCanvas.getContext('2d', { willReadFrequently: true });
      if (!eCtx) return;
      eCtx.drawImage(canvas, 0, 0, evalW, evalH);
      const imgData = eCtx.getImageData(0, 0, evalW, evalH);

      const res = evaluateWalkthroughFrame({
        rgba: imgData.data,
        width: evalW,
        height: evalH,
        timestampMs,
        yawDeg: smoothPoseRef.current.yaw || fallbackIdx * 8,
        pitchDeg: smoothPoseRef.current.pitch,
        rollDeg: smoothPoseRef.current.roll,
        hfovDeg: lensRef.current.hfovDeg,
        vfovDeg: lensRef.current.vfovDeg,
        angularVelocityDegPerSec: angularVelRef.current,
        spaceId: activeSpace.id,
        spaceName: activeSpace.name,
        spacePreset: activeSpace.preset,
        previousKeyframe: prevKeyframeCtxRef.current,
      });

      setLiveHintFa(res.reasonFa);

      if (!res.accepted || !res.features) return;

      const blob = await canvasToJpegBlob(canvas, 0.88);
      const nextIdx = keyframeIndexRef.current;
      const fileName = `kf_${String(nextIdx + 1).padStart(4, '0')}.jpg`;
      const rec: ExtractedKeyframeRecord = {
        id: `kf_${Date.now()}_${nextIdx}`,
        index: nextIdx,
        fileName,
        timestampMs,
        spaceId: activeSpace.id,
        spaceName: activeSpace.name,
        spacePreset: activeSpace.preset,
        yawDeg: smoothPoseRef.current.yaw,
        pitchDeg: smoothPoseRef.current.pitch,
        rollDeg: smoothPoseRef.current.roll,
        estimatedPositionMeters: res.estimatedPositionMeters,
        sharpnessScore: res.sharpnessScore,
        lumaMean: res.lumaMean,
        keypointCount: res.keypointCount,
        overlapWithPrevPct: res.overlapWithPrevPct,
        parallaxNorm: res.parallaxNorm,
        matchedPairsWithPrev: res.matchedPairsWithPrev,
        dHash: res.dHash,
        width: canvas.width,
        height: canvas.height,
        blob,
      };
      const frameKey = `walkthrough:${propertyId}:frame:${rec.id}`;
      const metadata = { ...rec };
      delete (metadata as Partial<ExtractedKeyframeRecord>).blob;
      const previousManifest = await visionDb.getBlobAsset(`walkthrough:${propertyId}:manifest`);
      let savedFrames: Array<Omit<ExtractedKeyframeRecord, 'blob' | 'previewUrl'>> = [];
      if (previousManifest) {
        try {
          const parsed = JSON.parse(await previousManifest.blob.text()) as { frames?: typeof savedFrames };
          if (Array.isArray(parsed.frames)) savedFrames = parsed.frames;
        } catch {
          savedFrames = [];
        }
      }
      savedFrames = [...savedFrames.filter((frame) => frame.id !== rec.id), metadata];
      await visionDb.saveBlobAsset({
        key: frameKey,
        projectId: propertyId,
        spaceId: activeSpace.id,
        kind: 'walkthrough_keyframe',
        mimeType: 'image/jpeg',
        sizeBytes: blob.size,
        blob,
        createdAt: new Date().toISOString(),
      });
      const manifestBlob = new Blob(
        [JSON.stringify({ schemaVersion: 1, propertyId, projectTitle, frames: savedFrames })],
        { type: 'application/json' }
      );
      await visionDb.saveBlobAsset({
        key: `walkthrough:${propertyId}:manifest`,
        projectId: propertyId,
        spaceId: activeSpace.id,
        kind: 'walkthrough_manifest',
        mimeType: 'application/json',
        sizeBytes: manifestBlob.size,
        blob: manifestBlob,
        createdAt: new Date().toISOString(),
      });
      rec.previewUrl = URL.createObjectURL(blob);
      previewUrlsRef.current.push(rec.previewUrl);
      keyframeIndexRef.current = nextIdx + 1;
      prevKeyframeCtxRef.current = {
        timestampMs,
        yawDeg: rec.yawDeg,
        pitchDeg: rec.pitchDeg,
        estimatedPositionMeters: rec.estimatedPositionMeters,
        spaceId: rec.spaceId,
        dHash: rec.dHash,
        features: res.features!,
      };
      setKeyframes((prev) => [...prev, rec]);

      setLastAcceptFlash(true);
      window.setTimeout(() => setLastAcceptFlash(false), 180);
      playTick(res.reasonCode === 'accepted_space_transition' ? 'space' : 'accept');
    },
    [activeSpace, playTick, propertyId, projectTitle]
  );

  // Continuous 3-FPS smart keyframe extraction loop while recording
  useEffect(() => {
    if (!recording || !cameraReady || viewStage !== 'capture') return;
    let frameCounter = 0;
    let busy = false;
    const snapCanvas = document.createElement('canvas');

    const interval = window.setInterval(async () => {
      if (busy || !videoRef.current || videoRef.current.readyState < 2) return;
      busy = true;
      try {
        const vw = videoRef.current.videoWidth || 1280;
        const vh = videoRef.current.videoHeight || 720;
        const scale = Math.min(1, 1280 / Math.max(vw, vh));
        snapCanvas.width = Math.max(320, Math.round(vw * scale));
        snapCanvas.height = Math.max(240, Math.round(vh * scale));
        const sCtx = snapCanvas.getContext('2d');
        if (sCtx) {
          sCtx.drawImage(videoRef.current, 0, 0, snapCanvas.width, snapCanvas.height);
          frameCounter += 1;
          try {
            await processCandidateCanvas(snapCanvas, performance.now(), frameCounter);
          } catch (error) {
            setLiveHintFa(error instanceof Error ? error.message : 'ذخیره فریم در حافظه دستگاه ناموفق بود.');
          }
        }
      } finally {
        busy = false;
      }
    }, 340);

    return () => window.clearInterval(interval);
  }, [recording, cameraReady, viewStage, processCandidateCanvas]);

  const toggleRecording = () => {
    if (!recording) {
      if (streamRef.current && typeof MediaRecorder !== 'undefined') {
        try {
          recordedChunksRef.current = [];
          const rec = new MediaRecorder(streamRef.current);
          rec.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) recordedChunksRef.current.push(ev.data);
          };
          rec.onstop = () => {
            if (recordedChunksRef.current.length > 0) {
              const videoBlob = new Blob(recordedChunksRef.current, { type: rec.mimeType || 'video/webm' });
              setRecordedVideoBlob(videoBlob);
              void visionDb.saveBlobAsset({
                key: `walkthrough:${propertyId}:video`,
                projectId: propertyId,
                spaceId: activeSpace.id,
                kind: 'walkthrough_video',
                mimeType: videoBlob.type || 'video/webm',
                sizeBytes: videoBlob.size,
                blob: videoBlob,
                createdAt: new Date().toISOString(),
              }).catch(() => setLiveHintFa('فریم‌ها ذخیره شدند، اما ذخیره فیلم خام به‌دلیل محدودیت حافظه انجام نشد.'));
            }
          };
          rec.start(1000);
          recorderRef.current = rec;
        } catch {
          // frame capture still runs cleanly even if MediaRecorder codec unsupported
        }
      }
      setRecording(true);
      setLiveHintFa('در حال اسکن پیوسته — آرام از درب ورودی به سمت فضا حرکت کنید.');
    } else {
      recorderRef.current?.stop();
      setRecording(false);
      setLiveHintFa('اسکن موقتاً متوقف شد.');
    }
  };

  const handleStepIntoNextSpace = () => {
    if (!nextSpace) return;
    setActiveSpaceIdx((i) => Math.min(orderedSpaces.length - 1, i + 1));
    playTick('space');
    setLiveHintFa(`ورود به «${nextSpace.name}» ثبت شد — آرام فضای جدید را اسکن کنید.`);
  };

  const handleImportWalkthroughVideo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportingVideo(true);
    setImportProgressPct(0);
    setSubmitResult(null);
    const url = URL.createObjectURL(file);
    const videoEl = document.createElement('video');
    videoEl.src = url;
    videoEl.muted = true;
    videoEl.playsInline = true;

    try {
      await new Promise<void>((resolve, reject) => {
        videoEl.onloadedmetadata = () => resolve();
        videoEl.onerror = () => reject(new Error('فرمت ویدیو در این مرورگر قابل خواندن نیست.'));
      });

      const duration = Math.max(1, videoEl.duration || 1);
      const vw = videoEl.videoWidth || 1280;
      const vh = videoEl.videoHeight || 720;
      const longFov = 68;
      const halfLongTan = Math.tan((longFov * Math.PI) / 360);
      lensRef.current = {
        hfovDeg: vw >= vh ? longFov : ((2 * Math.atan(halfLongTan * (vw / vh))) * 180) / Math.PI,
        vfovDeg: vw >= vh ? ((2 * Math.atan(halfLongTan * (vh / vw))) * 180) / Math.PI : longFov,
        k1: -0.025,
        k2: 0.008,
      };

      const stepSec = Math.max(0.35, Math.min(0.6, duration / 48));
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1280 / Math.max(vw, vh));
      canvas.width = Math.max(320, Math.round(vw * scale));
      canvas.height = Math.max(240, Math.round(vh * scale));
      const ctx = canvas.getContext('2d');

      prevKeyframeCtxRef.current = null;
      keyframeIndexRef.current = 0;
      setDraftRestored(false);
      const oldManifest = await visionDb.getBlobAsset(`walkthrough:${propertyId}:manifest`);
      if (oldManifest) {
        try {
          const oldData = JSON.parse(await oldManifest.blob.text()) as { frames?: Array<{ id: string }> };
          for (const oldFrame of oldData.frames || []) {
            await visionDb.deleteBlobAsset(`walkthrough:${propertyId}:frame:${oldFrame.id}`);
          }
        } catch {
          // A malformed old manifest must not prevent importing a new recording.
        }
      }
      await visionDb.deleteBlobAsset(`walkthrough:${propertyId}:manifest`);
      await visionDb.deleteBlobAsset(`walkthrough:${propertyId}:video`);
      setKeyframes([]);
      setRecordedVideoBlob(file);

      let idx = 0;
      for (let t = 0; t < duration; t += stepSec) {
        videoEl.currentTime = t;
        await new Promise<void>((res) => {
          videoEl.onseeked = () => res();
        });
        ctx?.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        await processCandidateCanvas(canvas, Math.round(t * 1000), idx);
        idx += 1;
        setImportProgressPct(Math.min(100, Math.round(((t + stepSec) / duration) * 100)));
      }
      setViewStage('review');
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'استخراج فریم‌های ویدیو ناموفق بود.');
    } finally {
      URL.revokeObjectURL(url);
      setImportingVideo(false);
    }
  };

  const buildManifestAndIntrinsics = () => {
    const first = keyframes[0];
    const intrinsics = computeCalibratedIntrinsics({
      width: first?.width || 1280,
      height: first?.height || 720,
      hfovDeg: lensRef.current.hfovDeg,
      vfovDeg: lensRef.current.vfovDeg,
      k1: lensRef.current.k1,
      k2: lensRef.current.k2,
    });
    const manifest = buildWalkthroughManifestPayload({
      propertyId,
      projectTitle,
      intrinsics,
      keyframes,
      quality: qualitySummary,
    });
    return { intrinsics, manifest };
  };

  const handleDownloadSpatialBundle = async () => {
    if (keyframes.length === 0 || exportingZip) return;
    setExportingZip(true);
    try {
      const { manifest } = buildManifestAndIntrinsics();
      const zip = new JSZip();
      zip.file('walkthrough_manifest.json', JSON.stringify(manifest, null, 2));
      for (const kf of keyframes) {
        if (kf.blob) zip.file(`images/${kf.fileName}`, kf.blob);
      }
      if (recordedVideoBlob) {
        zip.file('walkthrough_raw.webm', recordedVideoBlob);
      }
      const outBlob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
      const dlUrl = URL.createObjectURL(outBlob);
      const a = document.createElement('a');
      a.href = dlUrl;
      a.download = `spatial-walkthrough-${propertyId.slice(0, 10)}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);
    } finally {
      setExportingZip(false);
    }
  };

  const handleSubmitToGpuProcessor = async () => {
    if (!qualitySummary.readyForColmap3dgs || submittingGpu) return;
    setSubmittingGpu(true);
    setSubmitResult(null);
    try {
      const { manifest } = buildManifestAndIntrinsics();
      const payloadFrames = await Promise.all(
        keyframes
          .filter((k) => Boolean(k.blob))
          .slice(0, 90)
          .map(async (k) => ({
            fileName: k.fileName,
            dataUrl: await blobToDataUrl(k.blob!),
          }))
      );

      const res = await api.submitSpatialJob(propertyId, {
        manifest,
        frames: payloadFrames,
        iterations: 7000,
      });

      if (res.accepted && res.jobId) {
        setSubmitResult({
          type: 'success',
          text: res.message || 'اسکن پیوسته به صف پردازشگر GPU ارسال شد.',
        });
        onJobQueued?.(res.jobId, qualitySummary);
      } else {
        setSubmitResult({
          type: 'blocked',
          text: res.message || 'پردازشگر GPU به سرور متصل نیست.',
          missing: res.missing,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'ارتباط با سرور GPU برقرار نشد.';
      setSubmitResult({
        type: 'blocked',
        text: message,
        missing: ['SPATIAL_3D_GPU_ENDPOINT (سرور CUDA + COLMAP + OpenSplat)'],
      });
    } finally {
      setSubmittingGpu(false);
    }
  };

  const content = (
    <div
      dir="rtl"
      data-testid="continuous-walkthrough-studio"
      className="fixed inset-0 z-[9990] bg-[#141416] text-white flex flex-col select-none overflow-hidden"
    >
      {/* Clean Mobile Top Bar */}
      <header className="shrink-0 z-20 bg-[#141416]/95 border-b border-white/10 px-3 pt-2.5 pb-2 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="خروج از اسکن پیوسته"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-[#24242B] text-white flex items-center justify-center border border-white/15 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-white truncate">
                {viewStage === 'review'
                  ? 'بررسی فریم‌های اسکن پیوسته'
                  : activeSpace?.name || 'اسکن پیوسته ملک'}
              </div>
              <div className="text-[11px] font-bold text-[#C4C4CE] tabular-nums">
                {toPersianDigits(keyframes.length)} فریم کلیدی
                {keyframes.length > 1
                  ? ` · هم‌پوشانی ${toPersianDigits(qualitySummary.medianOverlapPct)}٪`
                  : ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              aria-label={soundEnabled ? 'قطع صدا' : 'روشن کردن صدا'}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-[#24242B] text-white flex items-center justify-center border border-white/15"
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-[#ECB122]" /> : <VolumeX className="w-4 h-4 text-[#9A9AA6]" />}
            </button>
            {keyframes.length > 0 && viewStage === 'capture' && (
              <button
                type="button"
                onClick={() => {
                  if (recording) toggleRecording();
                  setViewStage('review');
                }}
                className="min-h-[44px] px-3.5 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold"
              >
                پایان و بررسی
              </button>
            )}
          </div>
        </div>

        {/* Continuous Spatial Readiness Progress Bar */}
        <div className="h-1.5 w-full rounded-full bg-[#24242B] overflow-hidden">
          <div
            className="h-full bg-[#ECB122] transition-all duration-300"
            style={{ width: `${Math.min(100, Math.round((keyframes.length / 24) * 100))}%` }}
          />
        </div>
      </header>

      {(restoringDraft || draftRestored) && (
        <div className="shrink-0 px-4 py-2 bg-[#24242B] border-b border-white/10 text-[11px] text-[#D4D4CE]">
          {restoringDraft
            ? 'در حال بررسی اسکن ذخیره‌شده روی همین دستگاه...'
            : 'اسکن قبلی از حافظه همین دستگاه بازیابی شد؛ فریم‌ها و بسته خروجی در دسترس هستند.'}
        </div>
      )}

      <input
        ref={importVideoInputRef}
        type="file"
        accept="video/*"
        className="hidden"
        onChange={handleImportWalkthroughVideo}
      />

      {viewStage === 'capture' ? (
        <>
          {/* Live Camera Viewport */}
          <main className="relative flex-1 bg-black overflow-hidden">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="absolute inset-0 w-full h-full object-cover"
            />

            {cameraError && (
              <div className="absolute inset-0 bg-[#141416] flex flex-col items-center justify-center gap-4 p-6 text-center">
                <div className="w-14 h-14 rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/40 flex items-center justify-center">
                  <Camera className="w-7 h-7 text-[#ECB122]" />
                </div>
                <p className="text-xs sm:text-sm text-[#D4D4DF] max-w-sm leading-6">{cameraError}</p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => importVideoInputRef.current?.click()}
                    disabled={importingVideo}
                    className="min-h-[46px] px-5 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold inline-flex items-center gap-2"
                  >
                    <Film className="w-4 h-4" />
                    <span>
                      {importingVideo
                        ? `استخراج فریم‌ها (${toPersianDigits(importProgressPct)}٪)`
                        : 'انتخاب ویدیوی اسکن از گوشی'}
                    </span>
                  </button>
                  {onSwitchToPanoramaFallback && (
                    <button
                      type="button"
                      onClick={onSwitchToPanoramaFallback}
                      className="min-h-[46px] px-4 rounded-xl bg-[#24242B] border border-white/15 text-white text-xs font-bold"
                    >
                      حالت جایگزین (پانوراما)
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Flash border on auto-accepted keyframe */}
            {lastAcceptFlash && (
              <div className="pointer-events-none absolute inset-0 border-4 border-[#4ADE80]/80 transition-opacity" />
            )}

            {/* Subtle top guidance banner */}
            {!cameraError && (
              <div className="pointer-events-none absolute top-3 inset-x-3 flex justify-center">
                <div className="px-3.5 py-2 rounded-xl bg-[#141416]/85 border border-white/15 text-xs font-bold text-white text-center max-w-sm">
                  {liveHintFa}
                </div>
              </div>
            )}
          </main>

          {/* Bottom Natural Thumb Controls */}
          <footer className="shrink-0 z-20 bg-[#1B1B1F] border-t border-white/10 px-3 pt-2.5 pb-[max(14px,env(safe-area-inset-bottom))] space-y-2.5">
            {/* Quick Space Tag Switcher (so owner simply taps space when crossing a doorway) */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {orderedSpaces.map((sp, idx) => {
                const count = keyframes.filter((k) => k.spaceId === sp.id).length;
                const isActive = idx === activeSpaceIdx;
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setActiveSpaceIdx(idx)}
                    className={`min-h-[38px] px-3 rounded-xl text-[11px] font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 border ${
                      isActive
                        ? 'bg-[#ECB122] border-[#ECB122] text-[#141416]'
                        : 'bg-[#24242B] border-white/10 text-[#D4D4DF]'
                    }`}
                  >
                    <span>{sp.name}</span>
                    {count > 0 && <span className="tabular-nums">({toPersianDigits(count)})</span>}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleRecording}
                disabled={!cameraReady || restoringDraft}
                className={`flex-1 min-h-[50px] px-4 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-45 ${
                  recording
                    ? 'bg-[#9E2A2B] text-white'
                    : 'bg-[#ECB122] text-[#141416]'
                }`}
              >
                {recording ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5" />}
                <span>{restoringDraft ? 'در حال بازیابی...' : recording ? 'توقف موقت اسکن' : 'شروع حرکت و اسکن'}</span>
              </button>

              {nextSpace && (
                <button
                  type="button"
                  onClick={handleStepIntoNextSpace}
                  className="min-h-[50px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] border border-[#ECB122]/45 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0"
                >
                  <DoorOpen className="w-4 h-4 text-[#ECB122]" />
                  <span>ورود به {nextSpace.name}</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => importVideoInputRef.current?.click()}
                disabled={importingVideo}
                aria-label="وارد کردن ویدیوی اسکن از گالری"
                className="min-h-[50px] min-w-[48px] px-3 rounded-xl bg-[#24242B] border border-white/15 text-[#D4D4DF] flex items-center justify-center shrink-0"
              >
                <Film className="w-5 h-5 text-[#ECB122]" />
              </button>
            </div>
          </footer>
        </>
      ) : (
        /* Walkthrough Keyframe Review & GPU Submission Screen */
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-3xl w-full mx-auto space-y-4">
          {/* Quality Summary Gate */}
          <div
            className={`rounded-2xl p-4 border space-y-3 ${
              qualitySummary.readyForColmap3dgs
                ? 'bg-[#1B2B22] border-[#4ADE80]/45'
                : 'bg-[#2A1D1B] border-[#F87171]/45'
            }`}
          >
            <div className="flex items-start gap-3">
              {qualitySummary.readyForColmap3dgs ? (
                <CheckCircle2 className="w-6 h-6 text-[#4ADE80] shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-6 h-6 text-[#F87171] shrink-0 mt-0.5" />
              )}
              <div className="space-y-1">
                <h4 className="text-sm font-extrabold text-white">
                  {qualitySummary.readyForColmap3dgs
                    ? 'کیفیت ورودی برای بازسازی سه‌بعدی تأیید شد'
                    : 'ورودی فعلی برای بازسازی سه‌بعدی کافی نیست'}
                </h4>
                <p className="text-xs text-[#D4D4DF] leading-6">
                  {qualitySummary.recommendedHintFa}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-xl bg-[#141416]/70 p-2.5">
                <div className="text-[11px] text-[#9A9AA6]">فریم کلیدی</div>
                <div className="font-extrabold text-white tabular-nums mt-0.5">
                  {toPersianDigits(qualitySummary.frameCount)}
                </div>
              </div>
              <div className="rounded-xl bg-[#141416]/70 p-2.5">
                <div className="text-[11px] text-[#9A9AA6]">هم‌پوشانی میانگین</div>
                <div className="font-extrabold text-white tabular-nums mt-0.5">
                  {toPersianDigits(qualitySummary.medianOverlapPct)}٪
                </div>
              </div>
              <div className="rounded-xl bg-[#141416]/70 p-2.5">
                <div className="text-[11px] text-[#9A9AA6]">فضاهای مسیر</div>
                <div className="font-extrabold text-white tabular-nums mt-0.5">
                  {toPersianDigits(qualitySummary.spacesVisited)} فضا
                </div>
              </div>
              <div className="rounded-xl bg-[#141416]/70 p-2.5">
                <div className="text-[11px] text-[#9A9AA6]">طول حرکت تخمینی</div>
                <div className="font-extrabold text-white tabular-nums mt-0.5">
                  {toPersianDigits(qualitySummary.estimatedPathMeters)} متر
                </div>
              </div>
            </div>

            {qualitySummary.issuesFa.length > 0 && (
              <ul className="space-y-1 text-xs text-[#FCA5A5] list-disc list-inside">
                {qualitySummary.issuesFa.map((iss, i) => (
                  <li key={i}>{iss}</li>
                ))}
              </ul>
            )}
          </div>

          {/* Submission Status / GPU Blocker Report */}
          {submitResult && (
            <div
              className={`rounded-2xl p-4 border space-y-2 text-xs ${
                submitResult.type === 'success'
                  ? 'bg-[#1F3A2B] border-[#4ADE80]/45 text-white'
                  : 'bg-[#24242B] border-[#ECB122]/45 text-white'
              }`}
            >
              <div className="font-extrabold">{submitResult.text}</div>
              {submitResult.missing && submitResult.missing.length > 0 && (
                <div className="text-[11px] text-[#C4C4CE] leading-5">
                  موارد مورد نیاز در سرور پردازشگر مستقل: {submitResult.missing.join(' · ')} — می‌توانید بسته ZIP اسکن را دانلود کرده و روی دستگاه دارای GPU اجرا کنید.
                </div>
              )}
            </div>
          )}

          {/* Extracted Keyframe Thumbnails Grid */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-[#C4C4CE]">
              <span className="flex items-center gap-1.5">
                <Footprints className="w-4 h-4 text-[#ECB122]" />
                <span>فریم‌های کلیدی استخراج‌شده از حرکت پیوسته</span>
              </span>
              <button
                type="button"
                onClick={() => setViewStage('capture')}
                className="text-[#ECB122] hover:underline"
              >
                + ادامه تصویربرداری
              </button>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {keyframes.map((kf) => (
                <div
                  key={kf.id}
                  className="rounded-xl overflow-hidden bg-[#1B1B1F] border border-white/10"
                >
                  {kf.previewUrl && (
                    <img
                      src={kf.previewUrl}
                      alt={kf.spaceName}
                      className="w-full h-20 object-cover"
                    />
                  )}
                  <div className="p-1.5 text-[10px] text-[#D4D4DF] truncate">
                    {kf.spaceName} · {toPersianDigits(kf.overlapWithPrevPct)}٪
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Primary Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
            <button
              type="button"
              onClick={handleSubmitToGpuProcessor}
              disabled={!qualitySummary.readyForColmap3dgs || submittingGpu}
              className="min-h-[48px] px-4 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] disabled:opacity-45 text-[#141416] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2"
            >
              <Send className="w-4 h-4" />
              <span>{submittingGpu ? 'در حال ارسال...' : 'ارسال به پردازشگر COLMAP + 3DGS'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadSpatialBundle}
              disabled={keyframes.length === 0 || exportingZip}
              className="min-h-[48px] px-4 rounded-xl bg-[#24242B] hover:bg-[#32323B] border border-white/15 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4 text-[#ECB122]" />
              <span>{exportingZip ? 'در حال ساخت بسته...' : 'دانلود بسته اسکن (ZIP) برای GPU'}</span>
            </button>
          </div>

          {onSwitchToPanoramaFallback && (
            <button
              type="button"
              onClick={onSwitchToPanoramaFallback}
              className="w-full min-h-[44px] rounded-xl bg-[#1B1B1F] border border-white/10 text-[#C4C4CE] text-xs font-bold"
            >
              یا استفاده از حالت جایگزین (اسکن کروی پانوراما ۳۶۰°)
            </button>
          )}
        </main>
      )}
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
}
