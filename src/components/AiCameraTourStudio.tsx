import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Box,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  Loader2,
  RefreshCw,
  RotateCcw,
  SkipForward,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  PropertyImage,
  PropertyTour3D,
  PropertyType,
  ShotAnalysisResult,
  TourShotPrompt,
} from '../types';
import {
  buildArchitecturalTourLayout,
  buildDefaultCapturePlan,
  type CapturedRoomInput,
} from '../utils/tour3dLogic';
import { toPersianDigits } from '../utils/propertyLogic';
import { PropertyTour3DViewer } from './PropertyTour3DViewer';

interface AiCameraTourStudioProps {
  propertyType: PropertyType;
  title?: string;
  bedrooms?: number;
  bathrooms?: number;
  buildingArea?: number;
  landArea?: number;
  amenities: string[];
  existingTour?: PropertyTour3D;
  onComplete: (tour: PropertyTour3D, capturedImages: PropertyImage[]) => void;
  onClose: () => void;
}

interface CapturedShotState {
  shot: TourShotPrompt;
  localPreviewUrl: string;
  uploadedUrl: string;
  analysis?: ShotAnalysisResult;
  analysisError?: string;
}

type StudioPhase = 'planning' | 'ai_unavailable' | 'capturing' | 'building' | 'preview';

function compressImageToJpegDataUrl(source: HTMLVideoElement | HTMLImageElement, maxDim = 1280): string {
  const sw = source instanceof HTMLVideoElement ? source.videoWidth : source.naturalWidth;
  const sh = source instanceof HTMLVideoElement ? source.videoHeight : source.naturalHeight;
  const scale = Math.min(1, maxDim / Math.max(sw || 1, sh || 1));
  const tw = Math.max(320, Math.round((sw || 1280) * scale));
  const th = Math.max(240, Math.round((sh || 720) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(source, 0, 0, tw, th);
  return canvas.toDataURL('image/jpeg', 0.82);
}

export const AiCameraTourStudio: React.FC<AiCameraTourStudioProps> = ({
  propertyType,
  title,
  bedrooms,
  bathrooms,
  buildingArea,
  landArea,
  amenities,
  existingTour,
  onComplete,
  onClose,
}) => {
  const [phase, setPhase] = useState<StudioPhase>(existingTour ? 'preview' : 'planning');
  const [aiMode, setAiMode] = useState<boolean>(true);
  const [planError, setPlanError] = useState<string | null>(null);
  const [guidanceSummary, setGuidanceSummary] = useState<string>('');
  const [shots, setShots] = useState<TourShotPrompt[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const [capturedMap, setCapturedMap] = useState<Record<string, CapturedShotState>>({});
  const [processingShot, setProcessingShot] = useState(false);
  const [processingMessage, setProcessingMessage] = useState('');
  const [shotError, setShotError] = useState<string | null>(null);

  // Live camera refs & state
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraStatus, setCameraStatus] = useState<'idle' | 'starting' | 'active' | 'unavailable'>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);

  // Built 3D Tour state
  const [builtTour, setBuiltTour] = useState<PropertyTour3D | null>(existingTour ?? null);
  const [buildError, setBuildError] = useState<string | null>(null);

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const loadAiPlan = useCallback(async () => {
    setPhase('planning');
    setPlanError(null);
    try {
      const res = await api.planAiTour({
        propertyType,
        bedrooms,
        bathrooms,
        buildingArea,
        landArea,
        amenities,
        title,
      });
      setAiMode(true);
      setShots(res.shots);
      setGuidanceSummary(res.guidanceSummary);
      setCurrentIdx(0);
      setPhase('capturing');
    } catch (err) {
      setPlanError(
        err instanceof Error
          ? err.message
          : 'در حال حاضر ارتباط با هوش مصنوعی راهنمای عکاسی برقرار نشد.'
      );
      setPhase('ai_unavailable');
    }
  }, [propertyType, bedrooms, bathrooms, buildingArea, landArea, amenities, title]);

  const startStandardChecklist = useCallback(() => {
    const defaultShots = buildDefaultCapturePlan({
      propertyType,
      bedrooms,
      bathrooms,
      buildingArea,
      landArea,
      amenities,
      title,
    });
    setAiMode(false);
    setPlanError(null);
    setShots(defaultShots);
    setGuidanceSummary(
      'گام‌به‌گام با دوربین از فضاهای زیر عکاسی کنید تا نقشه سه‌بعدی ملک شما به‌صورت خودکار چیده شود.'
    );
    setCurrentIdx(0);
    setPhase('capturing');
  }, [propertyType, bedrooms, bathrooms, buildingArea, landArea, amenities, title]);

  // Trigger AI capture plan on initial open (unless previewing an existing tour)
  useEffect(() => {
    if (!existingTour) {
      void loadAiPlan();
    }
    return () => {
      stopCameraStream();
    };
  }, [existingTour, loadAiPlan, stopCameraStream]);

  const currentShot = shots[currentIdx] ?? null;
  const currentCaptured = currentShot ? capturedMap[currentShot.id] ?? null : null;
  const capturedList = shots
    .map((s) => capturedMap[s.id])
    .filter((item): item is CapturedShotState => Boolean(item));

  // Start or stop live camera stream whenever we are in capturing phase and don't already have a snapshot under review
  useEffect(() => {
    if (phase !== 'capturing' || currentCaptured) {
      stopCameraStream();
      setCameraStatus('idle');
      return;
    }

    let cancelled = false;

    const openCamera = async () => {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('unavailable');
        setCameraError('مرورگر شما دسترسی مستقیم دوربین زنده را پشتیبانی نمی‌کند. می‌توانید از دکمه «باز کردن دوربین دستگاه» استفاده کنید.');
        return;
      }

      setCameraStatus('starting');
      setCameraError(null);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraStatus('active');
      } catch {
        if (cancelled) return;
        setCameraStatus('unavailable');
        setCameraError(
          'دسترسی به دوربین زنده در این دستگاه فعال نشد یا رد شد. می‌توانید از دکمه «عکاسی مستقیم با دوربین دستگاه» در زیر استفاده کنید.'
        );
      }
    };

    void openCamera();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [phase, currentCaptured, facingMode, stopCameraStream]);

  const handleCapturedDataUrl = async (dataUrl: string) => {
    if (!currentShot) return;
    setProcessingShot(true);
    setShotError(null);
    setProcessingMessage('در حال ذخیره تصویر ثبت‌شده...');

    try {
      const safeFileName = `${currentShot.id}-${Date.now()}.jpg`;
      const uploaded = await api.uploadImage({
        dataUrl,
        fileName: safeFileName,
        isPrivate: false,
      });

      let analysis: ShotAnalysisResult | undefined;
      let analysisError: string | undefined;

      if (aiMode) {
        setProcessingMessage('هوش مصنوعی در حال بررسی نور، زاویه و ابعاد این فضا است...');
        try {
          const res = await api.analyzeAiTourShot({
            imageDataUrl: dataUrl,
            shot: currentShot,
            propertyType,
          });
          analysis = res.analysis;
        } catch (err) {
          analysisError =
            err instanceof Error
              ? err.message
              : 'تحلیل هوشمند این تصویر انجام نشد؛ می‌توانید عکس را تأیید کرده یا دوباره بگیرید.';
        }
      }

      setCapturedMap((prev) => ({
        ...prev,
        [currentShot.id]: {
          shot: currentShot,
          localPreviewUrl: dataUrl,
          uploadedUrl: uploaded.url,
          analysis,
          analysisError,
        },
      }));
    } catch (err) {
      setShotError(
        err instanceof Error ? err.message : 'ثبت تصویر با خطا مواجه شد. لطفاً دوباره تلاش کنید.'
      );
    } finally {
      setProcessingShot(false);
      setProcessingMessage('');
    }
  };

  const handleSnapLiveCamera = () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      setShotError('دوربین هنوز آماده نشده است. لحظه‌ای صبر کنید.');
      return;
    }
    const dataUrl = compressImageToJpegDataUrl(video, 1280);
    void handleCapturedDataUrl(dataUrl);
  };

  const handleNativeCameraFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const rawUrl = String(reader.result || '');
      const img = new Image();
      img.onload = () => {
        const compressed = compressImageToJpegDataUrl(img, 1280);
        void handleCapturedDataUrl(compressed);
      };
      img.onerror = () => {
        setShotError('خواندن تصویر دوربین ممکن نشد. لطفاً دوباره عکاسی کنید.');
      };
      img.src = rawUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleRetakeCurrent = () => {
    if (!currentShot) return;
    setShotError(null);
    setCapturedMap((prev) => {
      const copy = { ...prev };
      delete copy[currentShot.id];
      return copy;
    });
  };

  const handleNextOrBuild = () => {
    if (currentIdx < shots.length - 1) {
      setCurrentIdx((idx) => idx + 1);
      setShotError(null);
    } else {
      void handleBuild3DModel(aiMode);
    }
  };

  const toCapturedRoomInputs = (): CapturedRoomInput[] =>
    capturedList.map((entry) => ({
      id: entry.shot.id,
      roomName: entry.shot.roomName,
      kind: entry.shot.kind,
      photoUrl: entry.uploadedUrl,
      photoAlt: `${entry.shot.roomName} — ${title || 'ملک در یزد'}`,
      estimatedWidthM: entry.analysis?.estimatedWidthM,
      estimatedDepthM: entry.analysis?.estimatedDepthM,
      dominantTone: entry.analysis?.dominantTone,
      aiSummary: entry.analysis?.feedback,
      detectedFeatures: entry.analysis?.detectedFeatures,
    }));

  const handleBuild3DModel = async (useAi: boolean) => {
    const roomInputs = toCapturedRoomInputs();
    if (roomInputs.length === 0) {
      setShotError('برای ساخت نمای سه‌بعدی، حداقل از یک فضای ملک با دوربین عکاسی کنید.');
      return;
    }

    stopCameraStream();
    setPhase('building');
    setBuildError(null);

    if (useAi) {
      try {
        const res = await api.buildAiTourModel({
          propertyType,
          title,
          buildingArea,
          capturedRooms: roomInputs,
        });
        setBuiltTour(res.tour3d);
        setPhase('preview');
        return;
      } catch (err) {
        setBuildError(
          err instanceof Error
            ? err.message
            : 'ساخت خودکار مدل توسط هوش مصنوعی با خطا مواجه شد.'
        );
        return;
      }
    }

    const standardTour = buildArchitecturalTourLayout({
      rooms: roomInputs,
      generatedBy: 'standard',
      architecturalSummary: `مدل سه‌بعدی تعاملی با ${toPersianDigits(roomInputs.length)} فضای عکاسی‌شده توسط مالک.`,
    });
    setBuiltTour(standardTour);
    setPhase('preview');
  };

  const handleSaveToListing = () => {
    if (!builtTour) return;
    const capturedImages: PropertyImage[] = capturedList.map((entry, idx) => ({
      id: `tour-img-${entry.shot.id}-${Date.now()}`,
      url: entry.uploadedUrl,
      alt: `${entry.shot.roomName}${title ? ` — ${title}` : ''}`,
      isPrimary: idx === 0,
    }));
    onComplete(builtTour, capturedImages);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="استودیو عکاسی هوشمند و ساخت تور سه‌بعدی ملک"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1D21]/80 p-2 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-4xl rounded-2xl border border-[#DDD4C6] bg-[#FAF7F1] shadow-2xl overflow-hidden my-auto max-h-[94vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-b border-[#E4DCD0] bg-[#F4EFE6]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#2F3035] flex items-center justify-center shrink-0">
              <Box className="w-4 h-4 text-[#DFC07D]" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-[#2B2D33] truncate">
                ساخت تور سه‌بعدی هوشمند با دوربین
              </h3>
              <p className="text-[11px] sm:text-xs text-[#6B6760] truncate">
                {aiMode
                  ? 'راهنمای هوشمند عکاسی مرحله‌به‌مرحله و ساخت مدل سه‌بعدی قابل ورود به اتاق‌ها'
                  : 'چک‌لیست استاندارد عکاسی مستقیم با دوربین و چیدمان خودکار سه‌بعدی'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              stopCameraStream();
              onClose();
            }}
            aria-label="بستن استودیو عکاسی سه‌بعدی"
            className="rounded-xl p-2 text-[#5E5A53] hover:bg-[#E7DFD3] transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          {/* Phase 1: Planning */}
          {phase === 'planning' && (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <Loader2 className="w-8 h-8 text-[#A6843E] animate-spin mb-4" />
              <h4 className="text-base font-semibold text-[#2B2D33]">
                در حال آماده‌سازی نقشه عکاسی هوشمند برای ملک شما...
              </h4>
              <p className="text-xs text-[#6B6760] mt-2 max-w-md leading-relaxed">
                هوش مصنوعی بر اساس نوع ملک، تعداد خواب و امکانات انتخاب‌شده، نقاط دقیق عکاسی را مشخص می‌کند.
              </p>
            </div>
          )}

          {/* Phase 1B: Transparent AI Error / Missing Key -> Explicit Opt-in Standard Mode */}
          {phase === 'ai_unavailable' && (
            <div className="py-6 max-w-xl mx-auto">
              <div className="rounded-2xl border border-[#DFC99B] bg-[#FBF6EB] p-5">
                <div className="flex items-start gap-3">
                  <AlertCircle className="w-5 h-5 text-[#9C762F] shrink-0 mt-0.5" />
                  <div className="space-y-2">
                    <h4 className="text-sm font-bold text-[#2B2D33]">
                      راهنمای هوش مصنوعی در حال حاضر متصل نیست
                    </h4>
                    <p className="text-xs text-[#554E43] leading-relaxed">{planError}</p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 mt-5 pt-4 border-t border-[#EAE0CC]">
                  <button
                    type="button"
                    onClick={startStandardChecklist}
                    className="btn-primary text-xs px-4 py-2.5"
                  >
                    <Camera className="w-4 h-4" />
                    <span>ادامه با چک‌لیست استاندارد (بدون هوش مصنوعی)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadAiPlan()}
                    className="btn-secondary text-xs px-3.5 py-2.5"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>تلاش مجدد هوش مصنوعی</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Phase 2: Step-by-Step Direct Camera Capture */}
          {phase === 'capturing' && currentShot && (
            <div className="space-y-4">
              {/* Progress Bar & Room Step Selector */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[#8C7038]">
                    گام {toPersianDigits(currentIdx + 1)} از {toPersianDigits(shots.length)}
                    {currentShot.required ? ' · ضروری' : ' · اختیاری'}
                  </p>
                  <h4 className="text-base sm:text-lg font-bold text-[#2B2D33]">
                    {currentShot.roomName}
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#5E5A53]">
                    ثبت‌شده: {toPersianDigits(capturedList.length)} از {toPersianDigits(shots.length)}
                  </span>
                  {capturedList.length >= 2 && (
                    <button
                      type="button"
                      onClick={() => void handleBuild3DModel(aiMode)}
                      className="btn-primary text-xs px-3.5 py-2"
                    >
                      <Box className="w-3.5 h-3.5" />
                      <span>ساخت مدل سه‌بعدی ({toPersianDigits(capturedList.length)} فضا)</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Step tabs */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {shots.map((shot, idx) => {
                  const done = Boolean(capturedMap[shot.id]);
                  const active = idx === currentIdx;
                  return (
                    <button
                      key={shot.id}
                      type="button"
                      onClick={() => {
                        setCurrentIdx(idx);
                        setShotError(null);
                      }}
                      className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium border transition-colors ${
                        active
                          ? 'bg-[#2F3035] text-[#FAF7F1] border-[#2F3035]'
                          : done
                            ? 'bg-[#EFE9DC] text-[#2B2D33] border-[#C29E56]'
                            : 'bg-white text-[#5E5A53] border-[#E0D8CB] hover:border-[#C29E56]'
                      }`}
                    >
                      {done && <Check className="w-3.5 h-3.5 text-[#A6843E]" />}
                      <span>{shot.roomName}</span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Camera Viewfinder / Captured Review (7 cols) */}
                <div className="lg:col-span-7 space-y-3">
                  <div className="relative rounded-2xl overflow-hidden border border-[#2F3035]/20 bg-[#18191D] aspect-[4/3] flex items-center justify-center">
                    {/* Hidden direct native camera capture input (strictly camera-first capture="environment") */}
                    <input
                      ref={nativeCameraInputRef}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleNativeCameraFile}
                      className="hidden"
                      aria-label="دوربین مستقیم دستگاه"
                    />

                    {currentCaptured ? (
                      <img
                        src={currentCaptured.localPreviewUrl}
                        alt={currentShot.roomName}
                        className="w-full h-full object-cover"
                      />
                    ) : cameraStatus === 'active' ? (
                      <>
                        <video
                          ref={videoRef}
                          playsInline
                          muted
                          autoPlay
                          className="w-full h-full object-cover"
                        />
                        {/* Architectural Alignment Grid Overlay */}
                        <div className="pointer-events-none absolute inset-0">
                          <div className="w-full h-full grid grid-cols-3 grid-rows-3">
                            {Array.from({ length: 9 }).map((_, idx) => (
                              <div key={idx} className="border border-white/15" />
                            ))}
                          </div>
                          {/* Center horizon indicator */}
                          <div className="absolute inset-x-10 top-1/2 h-px bg-[#DFC07D]/60" />
                          <div className="absolute top-3 inset-x-3 flex items-center justify-between">
                            <span className="rounded-lg bg-[#1C1D21]/85 px-2.5 py-1 text-[11px] font-medium text-[#FAF7F1]">
                              هدف فعلی: {currentShot.roomName}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                              }
                              aria-label="تغییر دوربین جلو و عقب"
                              className="pointer-events-auto rounded-lg bg-[#1C1D21]/85 px-2.5 py-1 text-[11px] text-[#FAF7F1] hover:bg-[#2F3035]"
                            >
                              تغییر لنز
                            </button>
                          </div>
                        </div>
                      </>
                    ) : cameraStatus === 'starting' ? (
                      <div className="text-center p-6 text-[#EDE6DC]">
                        <Loader2 className="w-7 h-7 animate-spin mx-auto text-[#DFC07D] mb-2.5" />
                        <p className="text-xs">در حال فعال‌سازی دوربین مستقیم...</p>
                      </div>
                    ) : (
                      <div className="text-center p-6 max-w-sm">
                        <div className="w-12 h-12 rounded-2xl bg-[#2F3035] border border-white/10 flex items-center justify-center mx-auto mb-3">
                          <Camera className="w-6 h-6 text-[#DFC07D]" />
                        </div>
                        <p className="text-sm font-semibold text-[#FAF7F1]">
                          آماده عکاسی از «{currentShot.roomName}»
                        </p>
                        <p className="text-xs text-[#C7C1B6] mt-2 leading-relaxed">
                          {cameraError || 'برای ثبت تصویر این فضا، دکمه عکاسی با دوربین دستگاه در پایین را بزنید.'}
                        </p>
                      </div>
                    )}

                    {/* Processing overlay */}
                    {processingShot && (
                      <div className="absolute inset-0 bg-[#18191D]/85 flex flex-col items-center justify-center p-6 text-center z-10">
                        <Loader2 className="w-8 h-8 text-[#DFC07D] animate-spin mb-3" />
                        <p className="text-xs sm:text-sm font-medium text-[#FAF7F1]">
                          {processingMessage || 'در حال پردازش تصویر...'}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Camera Controls Bar */}
                  {shotError && (
                    <div className="rounded-xl border border-[#D8A39D] bg-[#FCF2F1] px-3.5 py-2.5 text-xs text-[#8E2C24]">
                      {shotError}
                    </div>
                  )}

                  {!currentCaptured ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {cameraStatus === 'active' ? (
                        <button
                          type="button"
                          disabled={processingShot}
                          onClick={handleSnapLiveCamera}
                          className="btn-primary flex-1 justify-center py-3 text-sm"
                        >
                          <Camera className="w-4 h-4" />
                          <span>ثبت تصویر «{currentShot.roomName}»</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={processingShot}
                          onClick={() => nativeCameraInputRef.current?.click()}
                          className="btn-primary flex-1 justify-center py-3 text-sm"
                        >
                          <Camera className="w-4 h-4" />
                          <span>عکاسی با دوربین دستگاه</span>
                        </button>
                      )}

                      {!currentShot.required && currentIdx < shots.length - 1 && (
                        <button
                          type="button"
                          onClick={() => setCurrentIdx((i) => i + 1)}
                          className="btn-secondary text-xs px-3.5 py-3"
                        >
                          <SkipForward className="w-3.5 h-3.5" />
                          <span>رد کردن</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleNextOrBuild}
                        className="btn-primary flex-1 justify-center py-2.5 text-xs sm:text-sm"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>
                          {currentIdx < shots.length - 1
                            ? 'تأیید و رفتن به فضای بعدی'
                            : 'تأیید و ساخت مدل سه‌بعدی خانه'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={handleRetakeCurrent}
                        className="btn-secondary text-xs px-3.5 py-2.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>عکاسی مجدد</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* AI Guidance & Shot Feedback Column (5 cols) */}
                <div className="lg:col-span-5 space-y-3">
                  {/* Shooting Instructions Card */}
                  <div className="rounded-2xl border border-[#DDD4C6] bg-white p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#8C7038]">
                      <Sparkles className="w-4 h-4" />
                      <span>راهنمای عکاسی از این فضا</span>
                    </div>
                    <p className="text-xs sm:text-sm text-[#2B2D33] leading-relaxed font-medium">
                      {currentShot.instruction}
                    </p>
                    <div className="space-y-2 pt-2 border-t border-[#EFE9DF] text-xs text-[#5E5A53]">
                      <div className="flex items-start gap-2">
                        <Compass className="w-3.5 h-3.5 text-[#A6843E] shrink-0 mt-0.5" />
                        <span>
                          <strong className="text-[#2B2D33]">زاویه دوربین:</strong> {currentShot.angleTip}
                        </span>
                      </div>
                      <div className="flex items-start gap-2">
                        <Sun className="w-3.5 h-3.5 text-[#A6843E] shrink-0 mt-0.5" />
                        <span>
                          <strong className="text-[#2B2D33]">نورپردازی:</strong> {currentShot.lightingTip}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* AI Analysis Verdict (after photo capture) */}
                  {currentCaptured?.analysis && (
                    <div
                      className={`rounded-2xl border p-4 space-y-2.5 ${
                        currentCaptured.analysis.approved
                          ? 'border-[#C5D8C2] bg-[#F4F9F3]'
                          : 'border-[#E6C596] bg-[#FCF7ED]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#2B2D33]">تحلیل هوشمند تصویر</span>
                        <span className="text-xs font-bold text-[#8C7038]">
                          کیفیت: {currentCaptured.analysis.qualityLabel}
                        </span>
                      </div>
                      <p className="text-xs text-[#3C3B38] leading-relaxed">
                        {currentCaptured.analysis.feedback}
                      </p>
                      <div className="text-[11px] text-[#5E5A53] pt-1 border-t border-black/5">
                        ابعاد تخمینی فضا:{' '}
                        <strong className="text-[#2B2D33]">
                          {toPersianDigits(currentCaptured.analysis.estimatedWidthM)} ×{' '}
                          {toPersianDigits(currentCaptured.analysis.estimatedDepthM)} متر
                        </strong>
                      </div>
                      {currentCaptured.analysis.detectedFeatures.length > 0 && (
                        <p className="text-[11px] text-[#7A6331]">
                          ویژگی‌های تشخیص‌داده‌شده: {currentCaptured.analysis.detectedFeatures.join(' · ')}
                        </p>
                      )}
                    </div>
                  )}

                  {currentCaptured?.analysisError && (
                    <div className="rounded-xl border border-[#DFC99B] bg-[#FBF6EB] p-3.5 text-xs text-[#6B5325] leading-relaxed">
                      {currentCaptured.analysisError}
                    </div>
                  )}

                  {guidanceSummary && !currentCaptured && (
                    <p className="text-[11px] text-[#6B6760] leading-relaxed px-1">
                      {guidanceSummary}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Phase 3: Building 3D Model */}
          {phase === 'building' && (
            <div className="py-10 flex flex-col items-center justify-center text-center max-w-lg mx-auto">
              {!buildError ? (
                <>
                  <Loader2 className="w-9 h-9 text-[#A6843E] animate-spin mb-4" />
                  <h4 className="text-base font-bold text-[#2B2D33]">
                    در حال ساخت مدل سه‌بعدی تعاملی ملک شما...
                  </h4>
                  <p className="text-xs text-[#6B6760] mt-2 leading-relaxed">
                    اتاق‌ها، درگاه‌های ارتباطی و تصاویر واقعی ثبت‌شده در حال تبدیل به نمای سه‌بعدی هستند.
                  </p>
                </>
              ) : (
                <div className="rounded-2xl border border-[#DFC99B] bg-[#FBF6EB] p-5 text-right w-full space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="w-5 h-5 text-[#9C762F] shrink-0 mt-0.5" />
                    <p className="text-xs text-[#4C4334] leading-relaxed">{buildError}</p>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => void handleBuild3DModel(false)}
                      className="btn-primary text-xs px-4 py-2"
                    >
                      ساخت فوری با چیدمان استاندارد
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleBuild3DModel(true)}
                      className="btn-secondary text-xs px-3.5 py-2"
                    >
                      تلاش مجدد با هوش مصنوعی
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Phase 4: Interactive 3D Preview & Save */}
          {phase === 'preview' && builtTour && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-base font-bold text-[#2B2D33]">
                    پیش‌نمایش تور سه‌بعدی آماده شد
                  </h4>
                  <p className="text-xs text-[#5E5A53] mt-0.5">
                    روی هر اتاق کلیک کنید تا وارد آن شوید و تجربه خریداران را پیش از ذخیره امتحان کنید.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (shots.length === 0) {
                      void loadAiPlan();
                    } else {
                      setPhase('capturing');
                    }
                  }}
                  className="btn-secondary text-xs px-3 py-2"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>عکاسی مجدد یا افزودن اتاق</span>
                </button>
              </div>

              <PropertyTour3DViewer
                tour={builtTour}
                propertyTitle={title || 'پیش‌نمایش سه‌بعدی ملک شما'}
                compact
              />

              <p className="text-xs text-[#5E5A53] bg-[#F4EFE6] rounded-xl px-3.5 py-2.5 border border-[#E4DCD0]">
                {builtTour.architecturalSummary}
              </p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3.5 border-t border-[#E4DCD0] bg-[#F4EFE6]">
          <button
            type="button"
            onClick={() => {
              stopCameraStream();
              onClose();
            }}
            className="btn-secondary text-xs px-4 py-2.5"
          >
            انصراف و بازگشت به فرم
          </button>

          {phase === 'preview' && builtTour && (
            <button
              type="button"
              onClick={handleSaveToListing}
              className="btn-primary text-xs sm:text-sm px-5 py-2.5"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>ذخیره تور سه‌بعدی روی آگهی</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
