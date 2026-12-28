import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  DoorOpen,
  Eye,
  FileText,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Sliders,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import { useApp } from '../context/AppContext';
import { toPersianDigits } from '../utils/propertyLogic';
import { HandheldCameraEngine } from './HandheldCameraEngine';
import type { VisionProject } from '../vision360/types';
import { syncVisionProjectToCloud } from '../vision360/storage/cloudSync';
import { buildMultiRoomPointCloudGlb } from '../vision360/spatial3d/buildPointCloudGlb';
import type { LocalCloud } from '../vision360/cv/localSpatialPreview';
import {
  CAPTURE_CHECKLIST_STEPS,
  MANDATORY_INTERIOR_SCENE_ID,
  MANDATORY_START_SCENE_ID,
  SCENE_TYPE_LABELS,
  createEmptyVirtualTour,
  validateVirtualTourGraph,
} from './tourGraphLogic';
import type {
  TourCaptureSession,
  TourProcessingJob,
  TourScene,
  TourSceneType,
  VirtualTourRecord,
} from './types';

const OneTakeTourStudio = lazy(() =>
  import('../vision360/components/OneTakeTourStudio').then((m) => ({ default: m.OneTakeTourStudio }))
);
const HotspotEditorCanvas = lazy(() =>
  import('./HotspotEditorCanvas').then((m) => ({ default: m.HotspotEditorCanvas }))
);
const VirtualTourViewerModal = lazy(() =>
  import('./VirtualTourViewerModal').then((m) => ({ default: m.VirtualTourViewerModal }))
);

interface VirtualTourBuilderSectionProps {
  propertyId: string;
  propertyTitle?: string;
  agencyId?: string;
  agencyName?: string;
  compact?: boolean;
  onTourChange?: (tour: VirtualTourRecord) => void;
}

const DEFAULT_MAP_COORDS: Record<string, { x: number; y: number }> = {
  front_door: { x: 50, y: 88 },
  entrance_hall: { x: 50, y: 66 },
  hallway: { x: 26, y: 48 },
  living_room: { x: 74, y: 44 },
  kitchen: { x: 78, y: 20 },
  bedroom_1: { x: 18, y: 22 },
  bedroom_2: { x: 34, y: 18 },
  bathroom: { x: 46, y: 24 },
  balcony: { x: 60, y: 14 },
  other_space: { x: 86, y: 68 },
};

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const value = String(reader.result || '');
      const comma = value.indexOf(',');
      if (comma < 0) reject(new Error('تبدیل فایل سه‌بعدی ناموفق بود.'));
      else resolve(value.slice(comma + 1));
    };
    reader.onerror = () => reject(new Error('خواندن فایل سه‌بعدی ناموفق بود.'));
    reader.readAsDataURL(blob);
  });

const STITCH_STATUS_LABELS: Record<TourCaptureSession['stitchingStatus'], string> = {
  capturing: 'در حال تصویربرداری',
  ready_to_stitch: 'آماده دوخت پانوراما',
  queued: 'در صف پردازش',
  stitching: 'در حال دوخت سرور',
  completed: 'تکمیل‌شده',
  needs_recapture: 'نیازمند ثبت مجدد برخی زوایا',
  error: 'خطا در دوخت',
};

export function VirtualTourBuilderSection({
  propertyId,
  propertyTitle = 'ملک انتخاب‌شده',
  agencyId,
  agencyName,
  compact = false,
  onTourChange,
}: VirtualTourBuilderSectionProps) {
  const { notify } = useApp();

  const [tour, setTour] = useState<VirtualTourRecord>(() =>
    createEmptyVirtualTour({ propertyId, agencyId, agencyName })
  );
  const [sessions, setSessions] = useState<TourCaptureSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [creatingSessionForRoom, setCreatingSessionForRoom] = useState<string | null>(null);
  const [activeCameraSession, setActiveCameraSession] = useState<TourCaptureSession | null>(null);
  const [activeOneTakeStudio, setActiveOneTakeStudio] = useState(false);

  const [activeSceneId, setActiveSceneId] = useState<string>(MANDATORY_START_SCENE_ID);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [expandedLogsRoomId, setExpandedLogsRoomId] = useState<string | null>(null);

  // Custom extra room creation
  const [customTitle, setCustomTitle] = useState('');
  const [customType, setCustomType] = useState<TourSceneType>('other');

  // Active background stitching jobs keyed by roomId
  const [activeJobs, setActiveJobs] = useState<Record<string, TourProcessingJob>>({});
  const pollTimersRef = useRef<Record<string, number>>({});

  const clearPollTimer = (roomId: string) => {
    const timer = pollTimersRef.current[roomId];
    if (timer) {
      window.clearInterval(timer);
      delete pollTimersRef.current[roomId];
    }
  };

  useEffect(() => {
    return () => {
      Object.values(pollTimersRef.current).forEach((id) => window.clearInterval(id));
      pollTimersRef.current = {};
    };
  }, []);

  const loadTourState = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getVirtualTour(propertyId);
      setTour(res.tour);
      setSessions(res.sessions || []);
      const firstId =
        res.tour.scenes.find((s) => s.id === MANDATORY_START_SCENE_ID)?.id ||
        res.tour.scenes[0]?.id ||
        MANDATORY_START_SCENE_ID;
      setActiveSceneId(firstId);
    } catch {
      const empty = createEmptyVirtualTour({ propertyId, agencyId, agencyName });
      setTour(empty);
      setSessions([]);
      setActiveSceneId(MANDATORY_START_SCENE_ID);
    } finally {
      setLoading(false);
    }
  }, [propertyId, agencyId, agencyName]);

  useEffect(() => {
    loadTourState();
  }, [loadTourState]);

  const checklistItems = useMemo(
    () =>
      CAPTURE_CHECKLIST_STEPS.map((step) => ({
        step,
        captured: tour.scenes.some((s) => s.id === step.sceneId),
      })),
    [tour.scenes]
  );
  const validation = useMemo(() => validateVirtualTourGraph(tour), [tour]);
  const activeScene = tour.scenes.find((s) => s.id === activeSceneId) || tour.scenes[0];

  const sessionByRoom = useMemo(() => {
    const map = new Map<string, TourCaptureSession>();
    for (const s of sessions) {
      map.set(s.roomId, s);
    }
    return map;
  }, [sessions]);

  const activeSession = activeScene ? sessionByRoom.get(activeScene.id) : undefined;

  const persistTourGraph = async (nextTour: VirtualTourRecord, silent = false): Promise<VirtualTourRecord> => {
    setSaving(true);
    try {
      const res = await api.saveVirtualTour(propertyId, {
        marketplaceVisible: nextTour.marketplaceVisible,
        captureMethod: 'handheld_studio',
        sceneFadeDurationMs: nextTour.sceneFadeDurationMs,
        scenes: nextTour.scenes,
      });
      setTour(res.tour);
      onTourChange?.(res.tour);
      if (!silent) {
        notify('تغییرات صحنه‌ها و نقاط حرکت با موفقیت ذخیره شد.', 'success');
      }
      return res.tour;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ذخیره تور مجازی ناموفق بود.', 'error');
      throw err;
    } finally {
      setSaving(false);
    }
  };

  // All new captures enter the photo-only One-Take studio. The legacy frame uploader
  // remains available for existing sessions, but is no longer the default customer flow.
  const handleOpenHandheldCapture = async (params: {
    roomId: string;
    roomType: TourSceneType;
    roomName: string;
  }) => {
    void params;
    setActiveOneTakeStudio(true);
  };

  const handleOneTakeTourApproved = async (
    project: VisionProject,
    spatial?: {
      cloud: LocalCloud | null;
      rooms: Array<{ id: string; name: string }>;
      doors: Array<{ id: string; sourceId: string; targetId: string; x: number; y: number; yaw: number | null; pitch: number | null; arrivalTime?: number }>;
    }
  ): Promise<string> => {
    const synced = await syncVisionProjectToCloud({
      project,
      targetPropertyId: propertyId,
      publishIfValid: false,
      onProgress: (message) => notify(message, 'info'),
    });
    if (!spatial?.cloud) {
      throw new Error('تور تصویری ذخیره شد، اما بازسازی ابرنقاط سه‌بعدی کامل نشده است. تصاویر حفظ شده‌اند؛ بازسازی فضایی را دوباره اجرا کنید و سپس تأیید کنید.');
    }
    const spatialPackage = buildMultiRoomPointCloudGlb({
      cloud: spatial.cloud,
      rooms: spatial.rooms,
      doors: spatial.doors,
    });
    if (spatialPackage.model.size > 2_500_000 || spatialPackage.manifest.size > 2_500_000) {
      throw new Error('مدل فضایی از سقف ذخیره‌سازی مجاز بزرگ‌تر است؛ تعداد نقاط را کاهش دهید و دوباره بسازید.');
    }
    notify('در حال ذخیره مدل سه‌بعدی و نقشه اتاق‌ها...', 'info');
    const [modelBase64, manifestBase64] = await Promise.all([
      blobToBase64(spatialPackage.model),
      blobToBase64(spatialPackage.manifest),
    ]);
    const [modelAsset, manifestAsset] = await Promise.all([
      api.uploadSpatialAsset(propertyId, {
        fileName: 'scene.glb',
        contentType: 'model/gltf-binary',
        base64: modelBase64,
      }),
      api.uploadSpatialAsset(propertyId, {
        fileName: 'spatial_manifest.json',
        contentType: 'application/json',
        base64: manifestBase64,
      }),
    ]);
    const saved = await api.saveVirtualTour(propertyId, {
      propertyType: synced.tour.propertyType,
      engine: 'spatial_3d',
      captureMethod: 'handheld_studio',
      startSceneId: 'front_door',
      status: 'draft',
      marketplaceVisible: true,
      sceneFadeDurationMs: synced.tour.sceneFadeDurationMs,
      scenes: synced.tour.scenes,
      spatial3d: {
        enabled: true,
        status: 'ready',
        endpointConfigured: false,
        format: 'glb',
        modelUrl: modelAsset.url,
        assetUrl: modelAsset.url,
        manifestUrl: manifestAsset.url,
        registeredImages: project.spaces.reduce((sum, space) => sum + space.nodes.length, 0),
        sparsePointsCount: spatialPackage.pointCount,
        message: 'ابرنقاط چنداتاقه در مرورگر بازسازی شده است؛ مختصات و مقیاس نسبی هستند.',
      },
    });
    setTour(saved.tour);
    onTourChange?.(saved.tour);
    setActiveSceneId(saved.tour.startSceneId || MANDATORY_START_SCENE_ID);
    setActiveOneTakeStudio(false);
    return `مدل سه‌بعدی ابرنقاط با ${spatialPackage.pointCount.toLocaleString('fa-IR')} نقطه و ${synced.uploadedSceneCount} فضای تصویری ذخیره شد. مدل قابل چرخش و جابه‌جایی بین اتاق‌هاست؛ مقیاس فعلاً نسبی است. تور در حالت پیش‌نویس باقی ماند.`;
  };

  const handleTriggerStitch = async (session: TourCaptureSession, isRetry = false) => {
    clearPollTimer(session.roomId);
    try {
      const res = await api.startSessionStitching(propertyId, session.sessionId, isRetry);
      setActiveJobs((prev) => ({ ...prev, [session.roomId]: res.job }));
      notify(`دوخت پانورامای «${session.roomName}» در سرور آغاز شد.`, 'info');

      const pollTimer = window.setInterval(async () => {
        try {
          const jobRes = await api.getTourProcessingJob(propertyId, res.job.id);
          setActiveJobs((prev) => ({ ...prev, [session.roomId]: jobRes.job }));

          if (
            jobRes.job.status === 'ready' ||
            jobRes.job.status === 'needs_recapture' ||
            jobRes.job.status === 'error'
          ) {
            clearPollTimer(session.roomId);
            const refreshed = await api.getVirtualTour(propertyId);
            setTour(refreshed.tour);
            setSessions(refreshed.sessions || []);
            setActiveSceneId(session.roomId);
            onTourChange?.(refreshed.tour);

            // Auto-assign readable map coordinates for newly stitched scenes if defaulted to center
            const justBuilt = refreshed.tour.scenes.find((s) => s.id === session.roomId);
            const presetCoord = DEFAULT_MAP_COORDS[session.roomId];
            if (justBuilt && presetCoord && justBuilt.mapX === 50 && justBuilt.mapY === 50) {
              const updatedScenes = refreshed.tour.scenes.map((s) =>
                s.id === session.roomId ? { ...s, mapX: presetCoord.x, mapY: presetCoord.y } : s
              );
              await persistTourGraph({ ...refreshed.tour, scenes: updatedScenes }, true);
            }

            if (jobRes.job.status === 'ready') {
              notify(`پانورامای ۳۶۰ درجه «${session.roomName}» آماده و به تور اضافه شد.`, 'success');
            } else {
              notify(jobRes.job.message || 'دوخت پانوراما نیازمند بررسی مجدد است.', 'error');
            }
          }
        } catch {
          clearPollTimer(session.roomId);
        }
      }, 950);

      pollTimersRef.current[session.roomId] = pollTimer;
    } catch (err) {
      notify(err instanceof Error ? err.message : 'امکان شروع دوخت وجود ندارد.', 'error');
    }
  };

  const handleSessionUpdateInState = (updated: TourCaptureSession) => {
    setSessions((prev) => {
      const exists = prev.some((s) => s.sessionId === updated.sessionId);
      return exists
        ? prev.map((s) => (s.sessionId === updated.sessionId ? updated : s))
        : [updated, ...prev];
    });
    setActiveCameraSession(updated);
  };

  const handleCompleteCaptureAndStitch = async (updated: TourCaptureSession) => {
    handleSessionUpdateInState(updated);
    setActiveCameraSession(null);
    await handleTriggerStitch(updated, false);
  };

  const handleAddCustomRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = customTitle.trim();
    if (!title) return;
    const roomId = `room_${Date.now().toString(36).slice(-5)}`;
    setCustomTitle('');
    await handleOpenHandheldCapture({
      roomId,
      roomType: customType,
      roomName: title,
    });
  };

  const handleDeleteScene = async (sceneId: string) => {
    try {
      const res = await api.deleteTourScene(propertyId, sceneId);
      setTour(res.tour);
      setSessions((prev) => prev.filter((s) => s.roomId !== sceneId));
      onTourChange?.(res.tour);
      if (activeSceneId === sceneId) {
        setActiveSceneId(res.tour.scenes[0]?.id || MANDATORY_START_SCENE_ID);
      }
      notify('صحنه و جلسه تصویربرداری آن حذف شد.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در حذف صحنه.', 'error');
    }
  };

  const handleResetSession = async (session: TourCaptureSession) => {
    try {
      await api.resetCaptureSession(propertyId, session.sessionId);
      setSessions((prev) => prev.filter((s) => s.sessionId !== session.sessionId));
      const refreshed = await api.getVirtualTour(propertyId);
      setTour(refreshed.tour);
      notify(`جلسه تصویربرداری «${session.roomName}» پاکسازی شد.`, 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در پاکسازی جلسه.', 'error');
    }
  };

  const handleDecideCvCandidate = async (
    candidateId: string,
    action: 'approve' | 'reject',
    targetSceneId?: string
  ) => {
    if (!activeScene) return;
    const session = sessionByRoom.get(activeScene.id);
    if (!session) return;
    try {
      const res = await api.decideCvDoorwayCandidate(propertyId, session.sessionId, candidateId, {
        action,
        targetSceneId,
      });
      setSessions((prev) => prev.map((s) => (s.sessionId === res.session.sessionId ? res.session : s)));
      setTour(res.tour);
      onTourChange?.(res.tour);
      notify(
        action === 'approve'
          ? 'نقطه اتصال پیشنهادی درب تأیید و به صحنه اضافه شد.'
          : 'پیشنهاد درب رد شد.',
        action === 'approve' ? 'success' : 'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'به‌روزرسانی پیشنهاد درب ناموفق بود.', 'error');
    }
  };

  const handleUpdateScene = (updated: TourScene) => {
    setTour((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => (s.id === updated.id ? updated : s)),
    }));
  };

  const handlePublishToggle = async () => {
    setPublishing(true);
    try {
      await persistTourGraph(tour, true);
      const nextStatus = tour.status === 'published' ? 'draft' : 'published';
      const res = await api.publishVirtualTour(propertyId, nextStatus);
      setTour(res.tour);
      onTourChange?.(res.tour);
      notify(
        res.tour.status === 'published'
          ? 'تور مجازی ۳۶۰ درجه با شروع الزامی از درب ورودی منتشر شد.'
          : 'تور مجازی به حالت پیش‌نویس تغییر یافت.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تور هنوز آماده انتشار نیست.', 'error');
    } finally {
      setPublishing(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-3xl bg-[#FCF8F3] border border-[#E5D6C3] p-8 text-center space-y-2">
        <Loader2 className="w-6 h-6 text-[#ECB122] animate-spin mx-auto" />
        <p className="text-xs font-bold text-[#55534E]">
          در حال بارگذاری استودیوی تصویربرداری ۳۶۰ درجه بام یزد...
        </p>
      </div>
    );
  }

  return (
    <div
      data-testid="virtual-tour-builder"
      className={`space-y-6 ${compact ? '' : 'rounded-[32px] bg-[#F3F4F6] border border-[#E1E4E8] p-3 sm:p-6 shadow-[0_24px_70px_-42px_rgba(15,23,42,.35)]'}`}
    >
      {/* Header Status & Publish Toolbar */}
      <div className="relative overflow-hidden flex flex-wrap items-center justify-between gap-4 rounded-[28px] bg-[#10151D] border border-[#202A36] p-5 sm:p-7 text-white shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="w-11 h-11 rounded-2xl bg-[#E56B1E] text-white flex items-center justify-center shadow-lg shadow-[#E56B1E]/20">
              <Compass className="w-4 h-4" />
            </span>
            <h3 className="text-base sm:text-xl font-black tracking-tight text-white">
              استودیوی ثبت هدایت‌شده تور ملک — {propertyTitle}
            </h3>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                tour.status === 'published'
                  ? 'bg-[#2C2118] text-[#ECB122]'
                  : 'bg-white border border-[#DFCEB5] text-[#55534E]'
              }`}
            >
              {tour.status === 'published' ? 'منتشرشده' : 'پیش‌نویس'}
            </span>
          </div>
          <p className="max-w-2xl text-xs sm:text-sm leading-7 text-slate-300">
            با دوربین گوشی، عکس‌های واضح هر فضا به‌صورت خودکار ثبت و برای ساخت نمای قابل بازدید پردازش می‌شوند (شروع الزامی از{' '}
            <strong>درب ورودی</strong> و ورود به <strong>هال ورودی</strong>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tour.scenes.length > 0 && (
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              data-testid="tour-builder-preview-btn"
              className="h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-extrabold text-white inline-flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5 text-[#A87314]" />
              <span>پیش‌نمایش از درب ورودی</span>
            </button>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={() => persistTourGraph(tour)}
            data-testid="tour-builder-save-btn"
            className="h-10 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-extrabold text-white inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 text-[#A87314]" />}
            <span>ذخیره تغییرات</span>
          </button>

          <button
            type="button"
            disabled={publishing}
            onClick={handlePublishToggle}
            data-testid="tour-builder-publish-btn"
            className={`h-10 px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 shadow-lg transition-colors disabled:opacity-50 ${
              tour.status === 'published'
                ? 'bg-[#2C2118] text-[#F7F2E9] hover:bg-[#3B2E22]'
                : validation.canPublish
                ? 'bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118]'
                : 'bg-[#E5D6C3] text-[#6E5C4C]'
            }`}
          >
            {publishing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
            <span>{tour.status === 'published' ? 'بازگردانی به پیش‌نویس' : 'انتشار بازدید مجازی'}</span>
          </button>
        </div>
      </div>

      {/* Transition Speed & Marketplace Settings */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[24px] bg-white border border-slate-200 p-4 sm:p-5 text-xs shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="font-bold text-[#2C2118] inline-flex items-center gap-1.5">
            <Sliders className="w-4 h-4 text-[#C69022]" />
            <span>سرعت جابه‌جایی بین اتاق‌ها:</span>
          </span>
          <div className="flex items-center gap-2 tabular-nums">
            <input
              type="range"
              min={220}
              max={420}
              step={20}
              value={tour.sceneFadeDurationMs || 300}
              onChange={(e) =>
                setTour((prev) => ({ ...prev, sceneFadeDurationMs: Number(e.target.value) }))
              }
              className="w-24 accent-[#ECB122]"
            />
            <span className="font-bold text-[#55534E]">
              {toPersianDigits(tour.sceneFadeDurationMs || 300)} میلی‌ثانیه
            </span>
          </div>
        </div>

        <label className="flex items-center justify-between sm:justify-end gap-2.5 cursor-pointer">
          <input
            type="checkbox"
            checked={tour.marketplaceVisible}
            onChange={(e) =>
              setTour((prev) => ({ ...prev, marketplaceVisible: e.target.checked }))
            }
            className="accent-[#ECB122]"
          />
          <span className="font-bold text-[#2C2118]">نمایش عمومی تور ۳۶۰° در صفحه آگهی</span>
        </label>
      </div>

      {/* Validation & Mandatory Front-Door Gate Banner */}
      {!validation.canPublish ? (
        <div
          data-testid="tour-validation-issues"
          className="rounded-2xl bg-[#FFF6DF] border border-[#ECB122] p-4 space-y-2"
        >
          <div className="flex items-center gap-2 text-xs font-extrabold text-[#2C2118]">
            <ShieldAlert className="w-4 h-4 text-[#A87314] shrink-0" />
            <span>شرایط لازم پیش از انتشار تور مجازی ۳۶۰ درجه:</span>
          </div>
          <ul className="space-y-1 pr-5 list-disc text-xs text-[#55534E]">
            {validation.issues.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="rounded-2xl bg-[#EEF6EC] border border-[#B5D6AC] px-4 py-3 flex items-center gap-2 text-xs font-bold text-[#255420]">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            مسیر الزامی از «درب ورودی» تا «هال ورودی» و تمامی فضاهای دوخته‌شده معتبر و آماده انتشار است.
          </span>
        </div>
      )}

      {/* 1. Guided Smartphone-Only Capture Checklist (10 Steps, Zero File Upload) */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[24px] bg-white border border-slate-200 p-4 sm:p-5 shadow-sm">
          <div>
            <h4 className="text-base sm:text-lg font-black tracking-tight text-slate-900">
              ۱. ثبت هدایت‌شده با عکس‌برداری خودکار ({toPersianDigits(tour.scenes.length)} فضای دوخته‌شده)
            </h4>
            <p className="text-xs leading-6 text-slate-500">
              بدون تجهیزات اضافی یا انتخاب عکس از گالری — نقطه زرد را دنبال کنید؛ وقتی تصویر واضح و گوشی ثابت شد، عکس به‌صورت خودکار ثبت می‌شود.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {checklistItems.map((item) => {
            const existingScene = tour.scenes.find((s) => s.id === item.step.sceneId);
            const session = sessionByRoom.get(item.step.sceneId);
            const job = activeJobs[item.step.sceneId];
            const isStitching =
              job?.status === 'queued' ||
              job?.status === 'processing' ||
              session?.stitchingStatus === 'queued' ||
              session?.stitchingStatus === 'stitching';
            const needsRecapture = session?.stitchingStatus === 'needs_recapture';
            const framesCount = session?.frames.length || 0;
            const totalSlots = session?.capturePlan.length || 20;
            const canTriggerStitch = framesCount >= 6 && !isStitching;
            const logsExpanded = expandedLogsRoomId === item.step.sceneId;

            return (
              <div
                key={item.step.sceneId}
                data-testid={`capture-step-${item.step.sceneId}`}
                className={`rounded-[26px] border p-4 sm:p-5 space-y-3 transition-all shadow-sm hover:shadow-md ${
                  item.captured && !needsRecapture
                    ? 'bg-white border-emerald-300'
                    : needsRecapture
                    ? 'bg-rose-50 border-rose-200'
                    : item.step.required
                    ? 'bg-white border-[#E56B1E]/50 ring-1 ring-[#E56B1E]/10'
                    : 'bg-white border-slate-200'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[11px] font-black text-[#A87314] tabular-nums">
                        {toPersianDigits(item.step.order)}.
                      </span>
                      <span className="text-xs font-extrabold text-[#2C2118]">{item.step.title}</span>
                      {item.step.required ? (
                        <span className="px-2 py-0.5 rounded-full bg-[#ECB122]/25 text-[#8C5C0C] text-[10px] font-extrabold">
                          الزامی
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-full bg-[#F7F2E9] text-[#6E5C4C] text-[10px] font-bold">
                          اختیاری
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#55534E] mt-1 leading-relaxed">
                      {item.step.guidance}
                    </p>
                  </div>

                  {existingScene && !needsRecapture ? (
                    <span className="px-2 py-0.5 rounded-full bg-[#EEF6EC] text-[#255420] text-[10px] font-bold shrink-0">
                      دوخته‌شده
                    </span>
                  ) : session ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        needsRecapture
                          ? 'bg-[#FDECE7] text-[#9E2A2B]'
                          : 'bg-[#F7F2E9] text-[#8C5C0C]'
                      }`}
                    >
                      {STITCH_STATUS_LABELS[session.stitchingStatus]}
                    </span>
                  ) : null}
                </div>

                {/* Resumable Session Coverage & Quality Diagnostics */}
                {session && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-3 space-y-2 rounded-2xl">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#2C2118] tabular-nums">
                      <span>
                        فریم‌های ثبت‌شده: {toPersianDigits(framesCount)} از {toPersianDigits(totalSlots)}
                      </span>
                      <span className="text-[#8C5C0C]">
                        پوشش کروی: {toPersianDigits(session.coveragePercent)}٪
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className="h-full bg-[#E56B1E] transition-all rounded-full"
                        style={{ width: `${Math.min(100, session.coveragePercent)}%` }}
                      />
                    </div>
                    {session.qualityReport && (
                      <div className="text-[10.5px] text-[#55534E] leading-relaxed">
                        <div>{session.qualityReport.diagnosticMessage}</div>
                        <div className="text-[10px] text-[#7D6B59] tabular-nums">
                          هم‌پوشانی: {toPersianDigits(session.qualityReport.overlapScore)}٪ · یکدستی مرز:{' '}
                          {toPersianDigits(session.qualityReport.seamErrorScore)}٪ · وضوح:{' '}
                          {toPersianDigits(session.qualityReport.sharpnessAverage)}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Active Stitching Progress Bar */}
                {isStitching && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-bold text-[#9C6C0F]">
                      <span className="inline-flex items-center gap-1">
                        <Loader2 className="w-3 h-3 animate-spin" />
                        <span>{job?.message || 'در حال دوخت پانورامای ۳۶۰ درجه...'}</span>
                      </span>
                      <span className="tabular-nums">{toPersianDigits(job?.progress || 40)}٪</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#EFE4D6] overflow-hidden">
                      <div
                        className="h-full bg-[#ECB122] transition-all"
                        style={{ width: `${job?.progress || 40}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Action Row */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={creatingSessionForRoom === item.step.sceneId || isStitching}
                    onClick={() =>
                      handleOpenHandheldCapture({
                        roomId: item.step.sceneId,
                        roomType: item.step.type,
                        roomName: item.step.title,
                      })
                    }
                    data-testid={`launch-camera-${item.step.sceneId}`}
                    className="min-h-10 px-4 rounded-xl bg-[#E56B1E] hover:bg-[#CF5C17] text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-sm transition-colors disabled:opacity-50"
                  >
                    {creatingSessionForRoom === item.step.sceneId ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {framesCount > 0 ? 'ادامه عکاسی / ثبت مجدد' : 'شروع عکاسی با دوربین'}
                    </span>
                  </button>

                  {canTriggerStitch && (
                    <button
                      type="button"
                      onClick={() =>
                        handleTriggerStitch(session!, session?.stitchingStatus === 'error')
                      }
                      data-testid={`stitch-room-${item.step.sceneId}`}
                      className="h-8.5 px-3 rounded-full bg-[#2C2118] hover:bg-[#3B2E22] text-[#F7F2E9] text-[11px] font-bold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3 h-3 text-[#ECB122]" />
                      <span>
                        {session?.stitchingStatus === 'error'
                          ? 'تلاش مجدد دوخت'
                          : existingScene
                          ? 'دوخت مجدد سرور'
                          : 'دوخت کروی پانوراما'}
                      </span>
                    </button>
                  )}

                  {existingScene && (
                    <button
                      type="button"
                      onClick={() => setActiveSceneId(existingScene.id)}
                      className={`h-8.5 px-3 rounded-full text-[11px] font-bold border ${
                        activeSceneId === existingScene.id
                          ? 'bg-[#ECB122]/25 border-[#C69022] text-[#2C2118]'
                          : 'bg-[#F7F2E9] border-[#DFCEB5] text-[#55534E]'
                      }`}
                    >
                      ویرایش درب‌ها
                    </button>
                  )}

                  {session && session.processingLogs.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedLogsRoomId(logsExpanded ? null : item.step.sceneId)
                      }
                      className="h-8.5 px-2.5 rounded-full bg-[#F7F2E9] border border-[#DFCEB5] text-[10.5px] font-bold text-[#55534E] inline-flex items-center gap-1"
                    >
                      <FileText className="w-3 h-3" />
                      <span>گزارش دوخت</span>
                      {logsExpanded ? (
                        <ChevronUp className="w-3 h-3" />
                      ) : (
                        <ChevronDown className="w-3 h-3" />
                      )}
                    </button>
                  )}

                  {existingScene && (
                    <button
                      type="button"
                      onClick={() => handleDeleteScene(existingScene.id)}
                      aria-label={`حذف صحنه ${existingScene.title}`}
                      className="h-8.5 w-8.5 rounded-full bg-[#F7F2E9] hover:bg-red-100 text-[#6E5C4C] hover:text-red-700 inline-flex items-center justify-center mr-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {!existingScene && session && (
                    <button
                      type="button"
                      onClick={() => handleResetSession(session)}
                      aria-label={`پاکسازی جلسه ${session.roomName}`}
                      className="h-8.5 w-8.5 rounded-full bg-[#F7F2E9] hover:bg-red-100 text-[#6E5C4C] hover:text-red-700 inline-flex items-center justify-center mr-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Collapsible Server Processing Logs */}
                {logsExpanded && session && (
                  <div className="rounded-xl bg-[#2C2118] text-[#F7F2E9] p-2.5 text-[10.5px] space-y-1 max-h-36 overflow-y-auto">
                    {session.processingLogs.map((log, i) => (
                      <div key={i} className="flex items-start gap-2">
                        <span
                          className={`shrink-0 font-bold ${
                            log.level === 'error'
                              ? 'text-[#F28482]'
                              : log.level === 'warn'
                              ? 'text-[#ECB122]'
                              : 'text-[#A3E635]'
                          }`}
                        >
                          [{log.stage}]
                        </span>
                        <span>{log.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Add Custom Room (Launches Handheld Camera Studio Directly) */}
        <form
          onSubmit={handleAddCustomRoom}
          className="rounded-2xl bg-white border border-[#E5D6C3] p-3.5 flex flex-wrap items-center gap-2.5"
        >
          <span className="text-xs font-extrabold text-[#2C2118]">افزودن فضای اضافی با دوربین:</span>
          <input
            type="text"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="نام فضا (مثلاً: اتاق خواب سوم، حیاط، روف‌گاردن)"
            className="input-luxury h-9 px-3 text-xs flex-1 min-w-[180px]"
          />
          <select
            value={customType}
            onChange={(e) => setCustomType(e.target.value as TourSceneType)}
            className="select-luxury h-9 text-xs"
          >
            {Object.entries(SCENE_TYPE_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!customTitle.trim()}
            className="h-9 px-4 rounded-full bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] text-xs font-extrabold inline-flex items-center gap-1 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>شروع عکاسی این فضا</span>
          </button>
        </form>
      </div>

      {/* 2. Doorway Hotspot & Local CV Verification Section */}
      {tour.scenes.length > 0 && activeScene && (
        <div className="space-y-3 pt-2 border-t border-[#E5D6C3]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-extrabold text-[#2C2118]">
              ۲. اتصال واقعی درب‌ها و تأیید پیشنهادهای هوشمند ({toPersianDigits(tour.scenes.length)} فضا)
            </h4>
            <div className="flex flex-wrap gap-1.5">
              {tour.scenes.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setActiveSceneId(sc.id)}
                  className={`h-8 px-3 rounded-full text-xs font-bold border transition-colors ${
                    sc.id === activeScene.id
                      ? 'bg-[#ECB122] text-[#2C2118] border-[#A87314]'
                      : 'bg-white text-[#55534E] border-[#DFCEB5] hover:border-[#ECB122]'
                  }`}
                >
                  {sc.title}
                </button>
              ))}
            </div>
          </div>

          {activeScene.id === MANDATORY_START_SCENE_ID &&
            !activeScene.hotspots.some((h) => h.targetSceneId === MANDATORY_INTERIOR_SCENE_ID) && (
              <div className="rounded-2xl bg-[#FFF6DF] border border-[#ECB122] px-4 py-2.5 text-xs font-bold text-[#2C2118] flex items-center gap-2">
                <DoorOpen className="w-4 h-4 text-[#A87314] shrink-0" />
                <span>
                  لطفاً روی تصویر «درب ورودی»، پیشنهاد درب تشخیص‌داده‌شده را تأیید کنید یا نقطه «ورود به خانه» را به مقصد «هال ورودی» ثبت نمایید.
                </span>
              </div>
            )}

          {activeScene.hotspots.some((h) => !h.targetSceneId && h.type !== 'info') && (
            <div className="rounded-2xl bg-[#FFF5EE] border border-[#E07A5F] px-4 py-2.5 text-xs font-bold text-[#9E2A2B] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>یکی از نقاط حرکت این صحنه هنوز اتاق مقصد ندارد.</span>
            </div>
          )}

          <Suspense
            fallback={
              <div className="rounded-3xl bg-[#FCF8F3] border border-[#E5D6C3] p-8 text-center text-xs font-bold text-[#55534E]">
                در حال بارگذاری ویرایشگر ۳۶۰ درجه...
              </div>
            }
          >
            <HotspotEditorCanvas
              scene={activeScene}
              allScenes={tour.scenes}
              session={activeSession}
              onUpdateScene={handleUpdateScene}
              onSwitchScene={(sceneId) => setActiveSceneId(sceneId)}
              onDecideCvCandidate={handleDecideCvCandidate}
            />
          </Suspense>
        </div>
      )}

      {/* Active photo-only capture and local spatial reconstruction studio */}
      {activeOneTakeStudio && (
        <Suspense fallback={<div className="fixed inset-0 z-[9998] bg-[#090D12] text-white flex items-center justify-center">در حال آماده‌سازی دوربین و استودیوی ثبت هوشمند...</div>}>
          <OneTakeTourStudio
            projectId={propertyId}
            title={propertyTitle}
            onClose={() => setActiveOneTakeStudio(false)}
            onTourApproved={handleOneTakeTourApproved}
          />
        </Suspense>
      )}

      {/* Legacy session viewer retained only for resumable sessions created before this migration. */}
      {activeCameraSession && (
        <HandheldCameraEngine
          propertyId={propertyId}
          session={activeCameraSession}
          onSessionUpdate={handleSessionUpdateInState}
          onCompleteCaptureAndStitch={handleCompleteCaptureAndStitch}
          onClose={() => setActiveCameraSession(null)}
        />
      )}

      {/* Live Preview Modal Starting Strictly From front_door */}
      {previewOpen && (
        <Suspense fallback={null}>
          <VirtualTourViewerModal
            propertyId={propertyId}
            propertyTitle={propertyTitle}
            initialTour={tour}
            onClose={() => setPreviewOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
