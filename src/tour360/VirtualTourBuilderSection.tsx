import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  DoorOpen,
  Eye,
  Film,
  Globe,
  Info,
  Loader2,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { api } from '../api/client';
import { useApp } from '../context/AppContext';
import { toPersianDigits } from '../utils/propertyLogic';
import {
  CAPTURE_CHECKLIST_STEPS,
  MANDATORY_INTERIOR_SCENE_ID,
  MANDATORY_START_SCENE_ID,
  SCENE_TYPE_LABELS,
  createEmptyVirtualTour,
  evaluateCaptureChecklist,
  validateVirtualTourGraph,
} from './tourGraphLogic';
import type {
  TourCaptureMethod,
  TourProcessingJob,
  TourScene,
  TourSceneType,
  VirtualTourRecord,
} from './types';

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
  front_door: { x: 50, y: 86 },
  entrance_hall: { x: 50, y: 66 },
  hallway: { x: 26, y: 48 },
  living_room: { x: 74, y: 44 },
  kitchen: { x: 78, y: 20 },
  bedroom_1: { x: 18, y: 22 },
  bathroom: { x: 40, y: 20 },
  balcony: { x: 58, y: 14 },
  other_space: { x: 86, y: 68 },
};

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('خواندن فایل با خطا مواجه شد.'));
    reader.readAsDataURL(file);
  });
}

export function VirtualTourBuilderSection({
  propertyId,
  propertyTitle = 'ملک انتخاب‌شده',
  agencyId,
  agencyName,
  compact = false,
  onTourChange,
}: VirtualTourBuilderSectionProps) {
  const { notify } = useApp();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const [tour, setTour] = useState<VirtualTourRecord>(() =>
    createEmptyVirtualTour({ propertyId, agencyId, agencyName })
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [activeTab, setActiveTab] = useState<TourCaptureMethod>('panorama_360');

  // Upload target selection for Tab A (360° panoramic photos)
  const [selectedStepId, setSelectedStepId] = useState<string>(MANDATORY_START_SCENE_ID);
  const [customSceneId, setCustomSceneId] = useState('');
  const [sceneTitleInput, setSceneTitleInput] = useState('بیرون درب ورودی');
  const [sceneTypeInput, setSceneTypeInput] = useState<TourSceneType>('entrance');
  const [ratioFeedback, setRatioFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Active scene inside Hotspot Editor
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [activeJobs, setActiveJobs] = useState<Record<string, TourProcessingJob>>({});
  const [previewOpen, setPreviewOpen] = useState(false);
  const [videoTitleInput, setVideoTitleInput] = useState('');

  // Load existing tour for this propertyId
  useEffect(() => {
    let active = true;
    setLoading(true);
    setEditingSceneId(null);
    setRatioFeedback(null);

    api
      .getVirtualTour(propertyId)
      .then((res) => {
        if (!active) return;
        setTour(res.tour);
        setActiveTab(res.tour.captureMethod || 'panorama_360');
        if (res.tour.scenes.length > 0) {
          setEditingSceneId(res.tour.scenes[0].id);
        }
        onTourChange?.(res.tour);
      })
      .catch(() => {
        if (!active) return;
        const fresh = createEmptyVirtualTour({ propertyId, agencyId, agencyName });
        setTour(fresh);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [propertyId]);

  // Poll any active background multi-res tile processing jobs
  useEffect(() => {
    const runningJobs = Object.values(activeJobs).filter(
      (j) => j.status === 'queued' || j.status === 'processing'
    );
    if (runningJobs.length === 0) return;

    const timer = window.setInterval(async () => {
      for (const job of runningJobs) {
        try {
          const res = await api.getTourProcessingJob(propertyId, job.id);
          setActiveJobs((prev) => ({ ...prev, [job.id]: res.job }));
          if (res.job.status === 'ready') {
            const refreshed = await api.getVirtualTour(propertyId);
            setTour(refreshed.tour);
            onTourChange?.(refreshed.tour);
          }
        } catch {
          // ignore transient polling error
        }
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [activeJobs, propertyId]);

  const validation = useMemo(() => validateVirtualTourGraph(tour), [tour]);
  const checklistStatus = useMemo(() => evaluateCaptureChecklist(tour.scenes), [tour.scenes]);

  const editingScene = useMemo(
    () => tour.scenes.find((s) => s.id === editingSceneId) || null,
    [tour.scenes, editingSceneId]
  );

  const handleSelectChecklistStep = (stepId: string) => {
    setSelectedStepId(stepId);
    const step = CAPTURE_CHECKLIST_STEPS.find((s) => s.sceneId === stepId);
    if (step) {
      setSceneTitleInput(step.title);
      setSceneTypeInput(step.type);
      setCustomSceneId('');
    }
  };

  const handleUploadPanoramaFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const resolvedSceneId =
      selectedStepId === 'other_space' && customSceneId.trim()
        ? customSceneId
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9_-]/g, '_')
        : selectedStepId;

    if (!resolvedSceneId) {
      notify('شناسه فضا را مشخص کنید.', 'error');
      return;
    }

    setUploading(true);
    setRatioFeedback(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const coords = DEFAULT_MAP_COORDS[resolvedSceneId] || { x: 50, y: 50 };
      const res = await api.uploadTourScenePanorama(propertyId, {
        dataUrl,
        sceneId: resolvedSceneId,
        sceneType: sceneTypeInput,
        title: sceneTitleInput.trim() || SCENE_TYPE_LABELS[sceneTypeInput],
        mapX: coords.x,
        mapY: coords.y,
      });

      setTour(res.tour);
      setEditingSceneId(res.scene.id);
      setActiveJobs((prev) => ({ ...prev, [res.job.id]: res.job }));
      setRatioFeedback({
        ok: res.ratioCheck.isSpherical2to1,
        text: res.ratioCheck.feedback,
      });
      onTourChange?.(res.tour);
      notify(`تصویر «${res.scene.title}» ذخیره شد و کاشی‌بندی چندوضوحی آغاز شد.`, 'success');

      // Advance checklist suggestion automatically from front_door -> entrance_hall -> living_room
      if (resolvedSceneId === MANDATORY_START_SCENE_ID) {
        handleSelectChecklistStep(MANDATORY_INTERIOR_SCENE_ID);
      } else if (resolvedSceneId === MANDATORY_INTERIOR_SCENE_ID) {
        handleSelectChecklistStep('living_room');
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'آپلود تصویر ۳۶۰ درجه ناموفق بود.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleUploadVideoFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    is360Video: boolean
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.size > 28 * 1024 * 1024) {
      notify('حداکثر حجم مجاز فایل ویدیو ۲۸ مگابایت است.', 'error');
      return;
    }

    setUploading(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await api.uploadTourVideo(propertyId, {
        dataUrl,
        title:
          videoTitleInput.trim() ||
          (is360Video ? 'ویدیوی ۳۶۰ درجه ملک' : 'ویدیوی معمولی بازدید ملک'),
        is360Video,
      });
      setTour(res.tour);
      setVideoTitleInput('');
      onTourChange?.(res.tour);
      notify(
        is360Video
          ? 'ویدیوی ۳۶۰ درجه در آرشیو ملک ذخیره شد.'
          : 'ویدیوی معمولی ملک به صورت مجزا (غیرتعاملی) ثبت شد.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'آپلود ویدیو با خطا مواجه شد.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleUpdateSceneLocal = (updatedScene: TourScene) => {
    setTour((prev) => {
      const next: VirtualTourRecord = {
        ...prev,
        scenes: prev.scenes.map((s) => (s.id === updatedScene.id ? updatedScene : s)),
        updatedAt: new Date().toISOString(),
      };
      onTourChange?.(next);
      return next;
    });
  };

  const handleDeleteScene = async (sceneId: string) => {
    try {
      const res = await api.deleteTourScene(propertyId, sceneId);
      setTour(res.tour);
      if (editingSceneId === sceneId) {
        setEditingSceneId(res.tour.scenes[0]?.id ?? null);
      }
      onTourChange?.(res.tour);
      notify('صحنه از بازدید مجازی حذف شد.', 'info');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'حذف صحنه ناموفق بود.', 'error');
    }
  };

  const handleSaveDraft = async () => {
    setSaving(true);
    try {
      const res = await api.saveVirtualTour(propertyId, {
        ...tour,
        captureMethod: activeTab,
      });
      setTour(res.tour);
      onTourChange?.(res.tour);
      notify('تغییرات بازدید مجازی ذخیره شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ذخیره تغییرات با خطا مواجه شد.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePublish = async (nextStatus: 'published' | 'draft') => {
    setPublishing(true);
    try {
      // Save latest hotspot/scene changes first before publishing
      await api.saveVirtualTour(propertyId, { ...tour, captureMethod: activeTab });
      const res = await api.publishVirtualTour(propertyId, nextStatus);
      setTour(res.tour);
      onTourChange?.(res.tour);
      notify(
        nextStatus === 'published'
          ? 'بازدید مجازی ۳۶۰ درجه با شروع از درب ورودی منتشر شد!'
          : 'بازدید مجازی به حالت پیش‌نویس بازگشت.',
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'انتشار بازدید مجازی امکان‌پذیر نیست.',
        'error'
      );
    } finally {
      setPublishing(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-3xl bg-[#F7F2E9] border border-[#E5D6C3] p-8 flex items-center justify-center gap-2.5 text-xs font-bold text-[#55534E]">
        <Loader2 className="w-4 h-4 text-[#C69022] animate-spin" />
        <span>در حال بارگذاری اطلاعات ساخت بازدید مجازی...</span>
      </div>
    );
  }

  const runningJobsList = Object.values(activeJobs).filter(
    (j) => j.status === 'queued' || j.status === 'processing'
  );

  return (
    <section
      data-testid="virtual-tour-builder"
      className={`rounded-3xl bg-[#F7F2E9] border border-[#DFCEB5] ${
        compact ? 'p-4' : 'p-5 sm:p-6'
      } space-y-5`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E5D6C3]">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-9 h-9 rounded-2xl bg-[#ECB122]/25 border border-[#ECB122] flex items-center justify-center shrink-0">
              <DoorOpen className="w-5 h-5 text-[#9C6C0F]" />
            </span>
            <h3 className="text-base sm:text-lg font-extrabold text-[#2C2118]">
              ساخت بازدید مجازی ۳۶۰ درجه
            </h3>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                tour.status === 'published'
                  ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                  : 'bg-[#EDE3D3] text-[#55534E] border border-[#DFCEB5]'
              }`}
            >
              {tour.status === 'published' ? 'منتشرشده' : 'پیش‌نویس'}
            </span>
          </div>
          <p className="text-xs text-[#55534E] leading-relaxed">
            ملک: <strong className="text-[#2C2118]">{propertyTitle}</strong> · آژانس:{' '}
            <strong className="text-[#2C2118]">{tour.agencyName}</strong> — شروع هر بازدید مجازی
            الزاماً از <strong>درب ورودی (front_door)</strong> به <strong>هال ورودی</strong> است.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={tour.scenes.length === 0}
            onClick={() => setPreviewOpen(true)}
            data-testid="builder-preview-tour-btn"
            className="h-10 px-4 rounded-full bg-white hover:bg-[#FCF8F3] disabled:opacity-50 text-[#2C2118] border border-[#DFCEB5] text-xs font-extrabold inline-flex items-center gap-1.5"
          >
            <Eye className="w-4 h-4 text-[#C69022]" />
            <span>پیش‌نمایش بازدید</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={handleSaveDraft}
            className="h-10 px-4 rounded-full bg-[#EDE3D3] hover:bg-[#E4D6C0] text-[#2C2118] border border-[#DFCEB5] text-xs font-extrabold inline-flex items-center gap-1.5"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>ذخیره پیش‌نویس</span>
          </button>

          {tour.status === 'published' ? (
            <button
              type="button"
              disabled={publishing}
              onClick={() => handleTogglePublish('draft')}
              className="h-10 px-4 rounded-full bg-white hover:bg-amber-50 text-[#55534E] border border-[#DFCEB5] text-xs font-extrabold"
            >
              تبدیل به پیش‌نویس
            </button>
          ) : (
            <button
              type="button"
              disabled={publishing || !validation.canPublish}
              onClick={() => handleTogglePublish('published')}
              data-testid="builder-publish-tour-btn"
              className="h-10 px-5 rounded-full bg-[#ECB122] hover:bg-[#DFA314] disabled:opacity-45 disabled:cursor-not-allowed text-[#2C2118] border border-[#C69022] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm"
            >
              {publishing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Globe className="w-4 h-4" />
              )}
              <span>انتشار بازدید مجازی</span>
            </button>
          )}
        </div>
      </div>

      {/* 3 Capture Method Tabs */}
      <div
        role="tablist"
        aria-label="روش ثبت رسانه بازدید مجازی"
        className="grid grid-cols-1 sm:grid-cols-3 gap-2"
      >
        {[
          {
            id: 'panorama_360' as const,
            title: 'عکس‌های پانورامای ۳۶۰°',
            subtitle: 'تور تعاملی واقعی (پیشنهادی)',
            icon: Camera,
          },
          {
            id: 'video_360' as const,
            title: 'ویدیوی ۳۶۰ درجه',
            subtitle: 'دوربین Insta360 / Theta',
            icon: Film,
          },
          {
            id: 'standard_video' as const,
            title: 'ویدیوی معمولی موبایل',
            subtitle: 'نمایش جداگانه (غیرتعاملی)',
            icon: Video,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`p-3 rounded-2xl border text-right flex items-center gap-3 transition-all ${
                active
                  ? 'bg-[#FCF8F3] border-[#ECB122] ring-2 ring-[#ECB122]/30 shadow-xs'
                  : 'bg-white/70 border-[#E5D6C3] hover:bg-white'
              }`}
            >
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  active ? 'bg-[#ECB122] text-[#2C2118]' : 'bg-[#F7F2E9] text-[#55534E]'
                }`}
              >
                <Icon className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#2C2118] truncate">{tab.title}</div>
                <div className="text-[10.5px] text-[#6E5C4C] truncate">{tab.subtitle}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* TAB A: 360° PANORAMIC PHOTOS (INTERACTIVE WALKTHROUGH) */}
      {activeTab === 'panorama_360' && (
        <div className="space-y-4">
          {/* Guided 9-Position Capture Checklist */}
          <div className="rounded-2xl bg-[#FCF8F3] border border-[#E5D6C3] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-extrabold text-[#2C2118]">
                  چک‌لیست راهنمای تصویربرداری ۳۶۰ درجه (۹ موقعیت)
                </h4>
                <p className="text-[11px] text-[#55534E] mt-0.5">
                  صحنه‌های الزامی تکمیل‌شده:{' '}
                  <strong className="text-[#2C2118] tabular-nums">
                    {toPersianDigits(checklistStatus.completedRequired)} از{' '}
                    {toPersianDigits(checklistStatus.totalRequired)}
                  </strong>{' '}
                  (درب ورودی + هال ورودی)
                </p>
              </div>
              <span className="text-[11px] font-bold text-[#8C5C0C] bg-[#ECB122]/20 px-3 py-1 rounded-full">
                تصاویر ۳۶۰° واقعی با دوربین Insta360 / Ricoh Theta
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {CAPTURE_CHECKLIST_STEPS.map((step) => {
                const captured = tour.scenes.some((s) => s.id === step.sceneId);
                const selected = selectedStepId === step.sceneId;
                return (
                  <button
                    key={step.sceneId}
                    type="button"
                    onClick={() => handleSelectChecklistStep(step.sceneId)}
                    className={`p-2.5 rounded-2xl border text-right transition-all ${
                      selected
                        ? 'bg-[#ECB122]/20 border-[#C69022]'
                        : captured
                        ? 'bg-emerald-50/70 border-emerald-200 hover:border-emerald-300'
                        : 'bg-white border-[#E5D6C3] hover:border-[#D4B47C]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-xs font-extrabold text-[#2C2118] truncate">
                        {toPersianDigits(step.order)}. {step.title}
                      </span>
                      {captured ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : step.required ? (
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[10px] font-extrabold shrink-0">
                          الزامی
                        </span>
                      ) : (
                        <span className="text-[10px] text-[#8D857A] shrink-0">اختیاری</span>
                      )}
                    </div>
                    <p className="text-[10.5px] text-[#55534E] mt-1 line-clamp-2 leading-relaxed">
                      {step.guidance}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Active Upload Form */}
            <div className="pt-3 border-t border-[#E5D6C3] grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label className="block text-[11px] font-bold text-[#55534E] mb-1">
                  نام فارسی فضا
                </label>
                <input
                  type="text"
                  value={sceneTitleInput}
                  onChange={(e) => setSceneTitleInput(e.target.value)}
                  className="input-luxury h-10 px-3 text-xs"
                  placeholder="مثلاً: بیرون درب ورودی"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[11px] font-bold text-[#55534E] mb-1">نوع فضا</label>
                <select
                  value={sceneTypeInput}
                  onChange={(e) => setSceneTypeInput(e.target.value as TourSceneType)}
                  className="select-luxury w-full h-10 text-xs"
                >
                  {(Object.keys(SCENE_TYPE_LABELS) as TourSceneType[]).map((t) => (
                    <option key={t} value={t}>
                      {SCENE_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>

              {selectedStepId === 'other_space' && (
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-bold text-[#55534E] mb-1">
                    شناسه انگلیسی
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={customSceneId}
                    onChange={(e) => setCustomSceneId(e.target.value)}
                    className="input-luxury h-10 px-3 text-xs"
                    placeholder="bedroom_2"
                  />
                </div>
              )}

              <div className={selectedStepId === 'other_space' ? 'md:col-span-3' : 'md:col-span-5'}>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleUploadPanoramaFile}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-10 px-4 rounded-full bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] font-extrabold text-xs inline-flex items-center justify-center gap-2 shadow-xs"
                >
                  {uploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>
                    {uploading
                      ? 'در حال ذخیره و کاشی‌بندی...'
                      : `آپلود پانورامای ۳۶۰° برای «${sceneTitleInput || selectedStepId}»`}
                  </span>
                </button>
              </div>
            </div>

            {ratioFeedback && (
              <div
                className={`p-3 rounded-2xl text-xs font-semibold flex items-start gap-2 border ${
                  ratioFeedback.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-300 text-amber-900'
                }`}
              >
                <Info className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{ratioFeedback.text}</span>
              </div>
            )}

            {runningJobsList.length > 0 && (
              <div className="p-3 rounded-2xl bg-[#F7F2E9] border border-[#ECB122]/60 space-y-1.5">
                {runningJobsList.map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between text-xs text-[#2C2118]"
                  >
                    <span className="inline-flex items-center gap-1.5 font-bold">
                      <Loader2 className="w-3.5 h-3.5 text-[#C69022] animate-spin" />
                      <span>{job.message}</span>
                    </span>
                    <span className="tabular-nums font-extrabold">
                      {toPersianDigits(job.progress)}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Captured Scenes Strip */}
          {tour.scenes.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h4 className="text-xs sm:text-sm font-extrabold text-[#2C2118]">
                  صحنه‌های ثبت‌شده ({toPersianDigits(tour.scenes.length)}) — برای ویرایش نقاط حرکت
                  انتخاب کنید:
                </h4>
              </div>
              <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-1">
                {tour.scenes.map((sc) => {
                  const isSelected = sc.id === editingSceneId;
                  return (
                    <div
                      key={sc.id}
                      className={`shrink-0 w-44 rounded-2xl border overflow-hidden transition-all bg-white ${
                        isSelected
                          ? 'border-[#ECB122] ring-2 ring-[#ECB122]/40'
                          : 'border-[#E5D6C3]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setEditingSceneId(sc.id)}
                        className="w-full text-right"
                      >
                        <div className="relative h-20 bg-[#EFE7DA] overflow-hidden">
                          <img
                            src={sc.previewUrl || sc.panoramaUrl}
                            alt={sc.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          {sc.id === MANDATORY_START_SCENE_ID && (
                            <span className="absolute top-1.5 right-1.5 px-2 py-0.5 rounded-full bg-[#ECB122] text-[#2C2118] text-[9.5px] font-extrabold">
                              شروع اجباری
                            </span>
                          )}
                        </div>
                        <div className="p-2">
                          <div className="text-xs font-extrabold text-[#2C2118] truncate">
                            {sc.title}
                          </div>
                          <div className="text-[10px] text-[#6E5C4C] mt-0.5 flex items-center justify-between">
                            <span>{toPersianDigits(sc.hotspots.length)} فلش مسیر</span>
                            <span dir="ltr">{sc.id}</span>
                          </div>
                        </div>
                      </button>
                      <div className="px-2 pb-2 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleDeleteScene(sc.id)}
                          aria-label={`حذف صحنه ${sc.title}`}
                          className="text-[10.5px] text-red-700 hover:underline inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>حذف</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Administrative Hotspot Editor */}
          {editingScene && (
            <Suspense
              fallback={
                <div className="rounded-2xl bg-[#FCF8F3] border border-[#E5D6C3] p-8 flex items-center justify-center gap-2 text-xs font-bold text-[#55534E]">
                  <Loader2 className="w-4 h-4 text-[#C69022] animate-spin" />
                  <span>در حال بارگذاری ویرایشگر نقاط حرکت ۳۶۰ درجه...</span>
                </div>
              }
            >
              <HotspotEditorCanvas
                scene={editingScene}
                allScenes={tour.scenes}
                onUpdateScene={handleUpdateSceneLocal}
                onSwitchScene={(id) => setEditingSceneId(id)}
              />
            </Suspense>
          )}
        </div>
      )}

      {/* TAB B & C: 360° VIDEO OR ORDINARY SMARTPHONE VIDEO (STRICTLY SEPARATED) */}
      {(activeTab === 'video_360' || activeTab === 'standard_video') && (
        <div className="rounded-2xl bg-[#FCF8F3] border border-[#E5D6C3] p-4 space-y-4">
          <div className="p-3.5 rounded-2xl bg-[#F7F2E9] border border-[#ECB122]/60 flex items-start gap-2.5 text-xs text-[#2C2118] leading-relaxed">
            <Info className="w-4 h-4 text-[#9C6C0F] shrink-0 mt-0.5" />
            <div>
              {activeTab === 'video_360' ? (
                <>
                  <strong>ویدیوی ۳۶۰ درجه (Insta360 / Ricoh Theta):</strong> این فایل در بخش
                  ویدیوهای ملک نگهداری می‌شود. برای ساخت تور تعاملی با حرکت از درب به درب بین اتاق‌ها،
                  فریم‌های کروی (Equirectangular ۲:۱) را از نرم‌افزار دوربین استخراج کرده و در تب
                  «عکس‌های پانورامای ۳۶۰°» آپلود کنید.
                </>
              ) : (
                <>
                  <strong>ویدیوی معمولی موبایل (غیرتعاملی):</strong> ویدیوی عادی گوشی هوشمند به هیچ
                  وجه به جای بازدید مجازی ۳۶۰ درجه تعاملی نمایش داده نمی‌شود؛ بلکه در بخش مجزای
                  «ویدیوی بازدید ملک» قابل پخش خواهد بود.
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-7">
              <label className="block text-[11px] font-bold text-[#55534E] mb-1">عنوان ویدیو</label>
              <input
                type="text"
                value={videoTitleInput}
                onChange={(e) => setVideoTitleInput(e.target.value)}
                className="input-luxury h-10 px-3 text-xs"
                placeholder={
                  activeTab === 'video_360'
                    ? 'مثلاً: پیاده‌روی ۳۶۰ درجه ویلای صفائیه'
                    : 'مثلاً: ویدیوی معرفی فضاهای داخلی با موبایل'
                }
              />
            </div>
            <div className="sm:col-span-5">
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/webm"
                onChange={(e) => handleUploadVideoFile(e, activeTab === 'video_360')}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => videoInputRef.current?.click()}
                className="w-full h-10 px-4 rounded-full bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] font-extrabold text-xs inline-flex items-center justify-center gap-2"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                <span>آپلود فایل ویدیو (MP4 / WebM)</span>
              </button>
            </div>
          </div>

          {tour.attachedVideos.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-[#E5D6C3]">
              <h5 className="text-xs font-extrabold text-[#2C2118]">
                ویدیوهای ثبت‌شده برای این ملک ({toPersianDigits(tour.attachedVideos.length)})
              </h5>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {tour.attachedVideos.map((vid) => (
                  <div
                    key={vid.id}
                    className="rounded-2xl bg-white border border-[#E5D6C3] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-extrabold text-[#2C2118] truncate">
                        {vid.title}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F7F2E9] text-[#55534E] shrink-0">
                        {vid.is360Video ? 'ویدیو ۳۶۰°' : 'ویدیوی عادی (غیرتعاملی)'}
                      </span>
                    </div>
                    <video
                      src={vid.url}
                      controls
                      preload="metadata"
                      className="w-full h-36 rounded-xl bg-[#2C2118] object-cover"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Mandatory Validation & Multi-Agency Controls */}
      <div className="rounded-2xl bg-[#FCF8F3] border border-[#E5D6C3] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {validation.canPublish ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
            )}
            <span className="text-xs sm:text-sm font-extrabold text-[#2C2118]">
              {validation.canPublish
                ? 'تمامی قوانین الزامی مسیر ورود و اتصال اتاق‌ها برقرار و آماده انتشار است.'
                : 'پیش از انتشار، تکمیل موارد الزامی زیر ضروری است:'}
            </span>
          </div>

          <label className="inline-flex items-center gap-2 text-xs font-bold text-[#55534E] cursor-pointer">
            <input
              type="checkbox"
              checked={tour.marketplaceVisible}
              onChange={(e) =>
                setTour((prev) => ({ ...prev, marketplaceVisible: e.target.checked }))
              }
              className="w-4 h-4 accent-[#ECB122] rounded"
            />
            <span>نمایش در مارکت‌پلیس مرکزی بام یزد</span>
          </label>
        </div>

        {validation.issues.length > 0 && (
          <ul className="space-y-1.5">
            {validation.issues.map((issue, idx) => (
              <li
                key={`${issue.code}-${idx}`}
                className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{issue.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Live Preview Modal */}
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
    </section>
  );
}
