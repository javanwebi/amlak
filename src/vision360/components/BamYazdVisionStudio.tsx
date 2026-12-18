import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  Camera,
  CheckCircle2,
  Clock,
  Compass,
  DoorOpen,
  Download,
  Edit3,
  Eye,
  FolderArchive,
  Link2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  SPACE_PRESET_LABELS,
  type StitchProgressEvent,
  VISION_SPACE_PRESETS,
  type VisionFrameRecord,
  type VisionHotspot,
  type VisionProject,
  type VisionSpace,
  type VisionSpacePreset,
} from '../types';
import { detectDeviceCapabilities } from '../capabilities';
import {
  ObjectUrlRegistry,
  createDefaultVisionProject,
  visionDb,
} from '../storage/indexedDbStore';
import {
  exportVisionZipBundle,
  importVisionZipBundle,
} from '../storage/zipArchive';
import { type RunningStitchJob, runPanoramaStitchJob } from '../workers/stitchClient';
import { VisionCameraStudio } from './VisionCameraStudio';
import { VisionTourViewer } from './VisionTourViewer';

export interface VisionStudioSummary {
  projectId: string;
  status: VisionProject['status'];
  totalSpaces: number;
  readySpaces: number;
  hotspotsCount: number;
}

export interface BamYazdVisionStudioProps {
  propertyDraftKey: string;
  propertyTitle?: string;
  neighborhood?: string;
  onStatusChange?: (summary: VisionStudioSummary) => void;
}

export function BamYazdVisionStudio({
  propertyDraftKey,
  propertyTitle,
  neighborhood,
  onStatusChange,
}: BamYazdVisionStudioProps) {
  const capabilities = useMemo(() => detectDeviceCapabilities(), []);
  const thumbRegistryRef = useRef<ObjectUrlRegistry>(new ObjectUrlRegistry());
  const stitchJobRef = useRef<RunningStitchJob | null>(null);

  const [project, setProject] = useState<VisionProject | null>(null);
  const [savedProjects, setSavedProjects] = useState<VisionProject[]>([]);
  const [storageBytes, setStorageBytes] = useState(0);
  const [frameCounts, setFrameCounts] = useState<Record<string, number>>({});
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(null);

  // Add Space form
  const [newPreset, setNewPreset] = useState<VisionSpacePreset>('living_room');
  const [newCustomName, setNewCustomName] = useState('');

  // Active modals
  const [cameraSpaceId, setCameraSpaceId] = useState<string | null>(null);
  const [cameraRecaptureMode, setCameraRecaptureMode] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerEditable, setViewerEditable] = useState(true);
  const [viewerInitialSceneId, setViewerInitialSceneId] = useState<string | undefined>(undefined);

  // Stitching state
  const [stitchingSpaceId, setStitchingSpaceId] = useState<string | null>(null);
  const [stitchProgress, setStitchProgress] = useState<StitchProgressEvent | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  // Quick manual connection builder
  const [connectFromId, setConnectFromId] = useState<string>('');
  const [connectToId, setConnectToId] = useState<string>('');
  const [connectLabel, setConnectLabel] = useState('');

  const refreshMetadata = useCallback(async (proj: VisionProject) => {
    const [allProjs, bytes] = await Promise.all([
      visionDb.listProjects(),
      visionDb.getProjectStorageUsageBytes(proj.id),
    ]);
    setSavedProjects(allProjs);
    setStorageBytes(bytes);

    const counts: Record<string, number> = {};
    const urls: Record<string, string> = {};
    for (const sp of proj.spaces) {
      const frames = await visionDb.listFramesBySpace(proj.id, sp.id);
      counts[sp.id] = frames.length;
      if (sp.thumbnailBlobKey) {
        const asset = await visionDb.getBlobAsset(sp.thumbnailBlobKey);
        if (asset) {
          urls[sp.id] = thumbRegistryRef.current.createOrGet(sp.thumbnailBlobKey, asset.blob);
        }
      }
    }
    setFrameCounts(counts);
    setThumbUrls(urls);

    onStatusChange?.({
      projectId: proj.id,
      status: proj.status,
      totalSpaces: proj.spaces.length,
      readySpaces: proj.spaces.filter((s) => Boolean(s.panoramaBlobKey)).length,
      hotspotsCount: proj.hotspots.length,
    });
  }, [onStatusChange]);

  // Initial load from IndexedDB
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        let proj = await visionDb.getLatestProjectByDraftKey(propertyDraftKey);
        if (!proj) {
          proj = createDefaultVisionProject({
            propertyDraftKey,
            title: propertyTitle || 'تور ۳۶۰ درجه ملک',
            neighborhood,
          });
          await visionDb.saveProject(proj);
        }
        if (cancelled) return;
        setProject(proj);
        await refreshMetadata(proj);
      } catch (err) {
        if (!cancelled) {
          setNotice({
            type: 'error',
            text: err instanceof Error ? err.message : 'خطا در بارگذاری فضای ذخیره‌سازی محلی.',
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    init();
    return () => {
      cancelled = true;
    };
  }, [propertyDraftKey, propertyTitle, neighborhood, refreshMetadata]);

  useEffect(() => {
    const reg = thumbRegistryRef.current;
    return () => {
      stitchJobRef.current?.cancel();
      reg.revokeAll();
    };
  }, []);

  // Keep project title synced with Step 2 property title if unchanged or generic
  const persistProject = useCallback(
    async (next: VisionProject) => {
      const updated: VisionProject = {
        ...next,
        status:
          next.status === 'deferred'
            ? 'deferred'
            : next.spaces.some((s) => Boolean(s.panoramaBlobKey))
            ? 'ready'
            : 'draft',
        updatedAt: new Date().toISOString(),
      };
      setProject(updated);
      await visionDb.saveProject(updated);
      await refreshMetadata(updated);
      return updated;
    },
    [refreshMetadata]
  );

  // Run Web Worker CV spherical stitch for a space
  const runStitchForSpace = useCallback(
    async (spaceId: string, providedFrames?: VisionFrameRecord[]) => {
      if (!project) return;
      const targetSpace = project.spaces.find((s) => s.id === spaceId);
      if (!targetSpace) return;

      const frameRecords =
        providedFrames && providedFrames.length > 0
          ? providedFrames
          : await visionDb.listFramesBySpace(project.id, spaceId);

      if (frameRecords.length < 2) {
        setNotice({
          type: 'error',
          text: 'برای دوخت پانوراما حداقل ۲ فریم ثبت‌شده نیاز است.',
        });
        return;
      }

      const framesWithBlobs: Array<{ record: VisionFrameRecord; blob: Blob }> = [];
      for (const rec of frameRecords) {
        const asset = await visionDb.getBlobAsset(rec.imageBlobKey);
        if (asset) framesWithBlobs.push({ record: rec, blob: asset.blob });
      }

      if (framesWithBlobs.length < 2) {
        setNotice({
          type: 'error',
          text: 'تصاویر خام در حافظه مرورگر پیدا نشدند؛ لطفاً دوباره تصویربرداری کنید.',
        });
        return;
      }

      setStitchingSpaceId(spaceId);
      setStitchProgress({
        stage: 'decoding',
        stageLabelFa: 'آماده‌سازی پردازشگر آفلاین...',
        percent: 2,
      });

      const job = runPanoramaStitchJob({
        frames: framesWithBlobs,
        outputWidth: capabilities.recommendedOutputWidth,
        outputHeight: capabilities.recommendedOutputHeight,
        onProgress: (ev) => setStitchProgress(ev),
      });
      stitchJobRef.current = job;

      try {
        const result = await job.promise;
        const panoKey = `${project.id}:${spaceId}:panorama`;
        const thumbKey = `${project.id}:${spaceId}:thumbnail`;
        const now = new Date().toISOString();

        await Promise.all([
          visionDb.saveBlobAsset({
            key: panoKey,
            projectId: project.id,
            spaceId,
            kind: 'panorama',
            mimeType: 'image/jpeg',
            sizeBytes: result.panoramaBlob.size,
            blob: result.panoramaBlob,
            createdAt: now,
          }),
          visionDb.saveBlobAsset({
            key: thumbKey,
            projectId: project.id,
            spaceId,
            kind: 'thumbnail',
            mimeType: 'image/jpeg',
            sizeBytes: result.thumbnailBlob.size,
            blob: result.thumbnailBlob,
            createdAt: now,
          }),
        ]);

        // Update refined poses in IndexedDB frames store
        for (const rf of result.refinedFrames) {
          const orig = framesWithBlobs.find((x) => x.record.id === rf.id);
          if (orig) {
            await visionDb.saveFrame(
              {
                ...orig.record,
                refinedYawDeg: rf.refinedYawDeg,
                refinedPitchDeg: rf.refinedPitchDeg,
                refinedRollDeg: rf.refinedRollDeg,
              },
              orig.blob
            );
          }
        }

        // Generate doorway CV hotspot suggestions when multiple spaces exist
        const existingHs = project.hotspots.filter(
          (h) => !(h.sourceSceneId === spaceId && h.suggestedByCv && !h.approvedByOwner)
        );
        const otherSpaces = project.spaces.filter((s) => s.id !== spaceId);
        const suggestedHotspots: VisionHotspot[] = [];
        if (otherSpaces.length > 0 && result.diagnostics.doorwayCandidatesYaw.length > 0) {
          const nextIdx =
            (project.spaces.findIndex((s) => s.id === spaceId) + 1) % project.spaces.length;
          const suggestedTarget = project.spaces[nextIdx];
          if (suggestedTarget && suggestedTarget.id !== spaceId) {
            suggestedHotspots.push({
              id: `hs-cv-${spaceId}-${Date.now()}`,
              projectId: project.id,
              sourceSceneId: spaceId,
              targetSceneId: suggestedTarget.id,
              yaw: result.diagnostics.doorwayCandidatesYaw[0],
              pitch: -4,
              targetYaw: suggestedTarget.initialYaw,
              targetPitch: suggestedTarget.initialPitch,
              kind: 'doorway',
              label: `پیشنهاد ورود به ${suggestedTarget.name}`,
              suggestedByCv: true,
              approvedByOwner: false,
            });
          }
        }

        const nextSpaces: VisionSpace[] = project.spaces.map((sp) =>
          sp.id === spaceId
            ? {
                ...sp,
                status: result.coverage.isComplete360 ? 'ready_360' : 'ready_partial',
                panoramaBlobKey: panoKey,
                thumbnailBlobKey: thumbKey,
                coverage: result.coverage,
                stitchDiagnostics: result.diagnostics,
                errorMessage: undefined,
                updatedAt: now,
              }
            : sp
        );

        await persistProject({
          ...project,
          status: 'ready',
          spaces: nextSpaces,
          hotspots: [...existingHs, ...suggestedHotspots],
        });

        setNotice({
          type: result.coverage.isComplete360 ? 'success' : 'info',
          text: result.coverage.isComplete360
            ? `پانورامای ۳۶۰ درجه «${targetSpace.name}» با پوشش کامل ساخته شد.`
            : `پانورامای «${targetSpace.name}» دوخته شد (پوشش ${result.coverage.coveragePercent}٪). زوایای ناقص را می‌توانید تکمیل کنید.`,
        });
      } catch (err) {
        if ((err as Error).message !== 'cancelled') {
          setNotice({
            type: 'error',
            text: err instanceof Error ? err.message : 'خطا در ساخت پانوراما.',
          });
        }
      } finally {
        stitchJobRef.current = null;
        setStitchingSpaceId(null);
        setStitchProgress(null);
      }
    },
    [project, capabilities.recommendedOutputWidth, capabilities.recommendedOutputHeight, persistProject]
  );

  const handleAddSpace = async () => {
    if (!project) return;
    const baseLabel = SPACE_PRESET_LABELS[newPreset];
    const sameCount = project.spaces.filter((s) => s.preset === newPreset).length;
    const name =
      newCustomName.trim() ||
      (sameCount > 0 ? `${baseLabel} ${sameCount + 1}` : baseLabel);

    const newSpace: VisionSpace = {
      id: `${newPreset}_${Date.now().toString(36)}`,
      projectId: project.id,
      preset: newPreset,
      name,
      orderIndex: project.spaces.length,
      isMandatoryStart: false,
      status: 'draft',
      initialYaw: 0,
      initialPitch: 0,
      initialHfov: 96,
      updatedAt: new Date().toISOString(),
    };

    await persistProject({
      ...project,
      activeSpaceId: newSpace.id,
      spaces: [...project.spaces, newSpace],
    });
    setNewCustomName('');
    setNotice({ type: 'success', text: `فضای «${name}» اضافه شد.` });
  };

  const handleMoveSpace = async (index: number, delta: -1 | 1) => {
    if (!project) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= project.spaces.length) return;
    const copy = [...project.spaces];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, moved);
    const normalized = copy.map((s, idx) => ({ ...s, orderIndex: idx }));
    await persistProject({ ...project, spaces: normalized });
  };

  const handleDeleteSpace = async (spaceId: string) => {
    if (!project || project.spaces.length <= 1) return;
    await visionDb.deleteSpaceAssets(project.id, spaceId);
    const remaining = project.spaces
      .filter((s) => s.id !== spaceId)
      .map((s, idx) => ({ ...s, orderIndex: idx }));
    const cleanedHotspots = project.hotspots.filter(
      (h) => h.sourceSceneId !== spaceId && h.targetSceneId !== spaceId
    );
    await persistProject({
      ...project,
      spaces: remaining,
      hotspots: cleanedHotspots,
    });
  };

  const handleRenameSpace = async (spaceId: string, nextName: string) => {
    if (!project || !nextName.trim()) return;
    await persistProject({
      ...project,
      spaces: project.spaces.map((s) =>
        s.id === spaceId ? { ...s, name: nextName.trim() } : s
      ),
    });
  };

  const handleDeferTour = async () => {
    if (!project) return;
    await persistProject({ ...project, status: 'deferred' });
    setNotice({
      type: 'info',
      text: 'ساخت تور ۳۶۰° به زمان دیگری موکول شد؛ اطلاعات آگهی شما محفوظ است.',
    });
  };

  const handleAddManualConnection = async () => {
    if (!project || !connectFromId || !connectToId || connectFromId === connectToId) return;
    const fromSp = project.spaces.find((s) => s.id === connectFromId);
    const toSp = project.spaces.find((s) => s.id === connectToId);
    if (!fromSp || !toSp) return;

    const hs: VisionHotspot = {
      id: `hs-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      projectId: project.id,
      sourceSceneId: fromSp.id,
      targetSceneId: toSp.id,
      yaw: 0,
      pitch: -6,
      targetYaw: toSp.initialYaw,
      targetPitch: toSp.initialPitch,
      kind: 'doorway',
      label: connectLabel.trim() || `ورود به ${toSp.name}`,
      approvedByOwner: true,
      suggestedByCv: false,
    };

    await persistProject({
      ...project,
      hotspots: [...project.hotspots, hs],
    });
    setConnectLabel('');
    setNotice({
      type: 'success',
      text: `مسیر «${fromSp.name}» ⟵ «${toSp.name}» اضافه شد. در نمایشگر می‌توانید جای دقیق روی تصویر را تنظیم کنید.`,
    });
  };

  const handleExportZip = async (rawOnly = false) => {
    if (!project || exportingZip) return;
    setExportingZip(true);
    try {
      const zipBlob = await exportVisionZipBundle(project, { rawFramesOnly: rawOnly });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = (project.title || 'bamyazd-vision-360').replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '-');
      a.download = `${safeName}${rawOnly ? '-raw-frames' : '-vision360'}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setNotice({
        type: 'success',
        text: rawOnly
          ? 'آرشیو تصاویر خام (ZIP) آماده و دانلود شد.'
          : 'بسته کامل تور آفلاین (ZIP) دانلود شد.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'خطا در ساخت فایل ZIP.',
      });
    } finally {
      setExportingZip(false);
    }
  };

  const handleImportZip = async (file: File | null) => {
    if (!file) return;
    try {
      const imported = await importVisionZipBundle(file, propertyDraftKey);
      setProject(imported);
      await refreshMetadata(imported);
      setNotice({
        type: 'success',
        text: `پروژه «${imported.title}» با ${imported.spaces.length} فضا وارد استودیو شد.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'فایل ZIP واردشده معتبر نیست.',
      });
    }
  };

  const handleCreateNewProject = async () => {
    const fresh = createDefaultVisionProject({
      propertyDraftKey,
      title: propertyTitle || 'تور ۳۶۰ درجه جدید',
      neighborhood,
    });
    await visionDb.saveProject(fresh);
    setProject(fresh);
    await refreshMetadata(fresh);
    setNotice({ type: 'success', text: 'پروژه ۳۶۰ جدید با نقطه شروع «درب ورودی» ایجاد شد.' });
  };

  const readySpaces = useMemo(
    () => project?.spaces.filter((s) => Boolean(s.panoramaBlobKey)) || [],
    [project]
  );

  const cameraSpace = project?.spaces.find((s) => s.id === cameraSpaceId) || null;

  if (loading || !project) {
    return (
      <div
        dir="rtl"
        className="rounded-2xl bg-[#141416] text-white p-8 text-center text-sm font-bold border border-white/10"
      >
        در حال راه‌اندازی استودیوی BamYazd Vision 360...
      </div>
    );
  }

  return (
    <section
      dir="rtl"
      data-testid="bamyazd-vision-studio"
      data-stitching={stitchingSpaceId || ''}
      className="rounded-2xl bg-[#141416] text-white border border-white/12 overflow-hidden shadow-2xl"
    >
      {/* Top Studio Banner */}
      <header className="p-5 sm:p-6 bg-[#1B1B1F] border-b border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-[#ECB122] text-[#141416] flex items-center justify-center shrink-0">
            <Compass className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base sm:text-lg font-extrabold text-white">
                استودیوی ساخت تور ۳۶۰ درجه BamYazd Vision 360
              </h3>
              {project.status === 'deferred' && (
                <span className="px-2.5 py-0.5 rounded-lg bg-[#24242B] border border-[#ECB122]/40 text-[#ECB122] text-[11px] font-bold">
                  موکول‌شده به بعد
                </span>
              )}
            </div>
            <p className="text-xs text-[#B8B8C2] mt-1 leading-6">
              تصویربرداری مستقیم با دوربین گوشی (شروع از درب ورودی)، دوخت کروی آفلاین داخل مرورگر با Web Worker و ذخیره دائمی در IndexedDB بدون نیاز به اینترنت یا سرور خارجی.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {readySpaces.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setViewerEditable(true);
                setViewerInitialSceneId(readySpaces[0].id);
                setViewerOpen(true);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs sm:text-sm font-extrabold inline-flex items-center gap-2"
            >
              <Eye className="w-4 h-4" />
              <span>پیش‌نمایش و ویرایش تور ۳۶۰°</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDeferTour}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] border border-white/10 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Clock className="w-4 h-4 text-[#ECB122]" />
            <span>ساخت در زمان دیگر</span>
          </button>
        </div>
      </header>

      <div className="p-5 sm:p-6 space-y-6">
        {/* Phase 0 Capabilities Warning Banner (Only shown when real browser constraints exist) */}
        {capabilities.warnings.length > 0 && (
          <div className="rounded-xl bg-[#24242B] border border-[#ECB122]/35 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[#E5E5EE] leading-6">
              <AlertTriangle className="w-4 h-4 text-[#ECB122] shrink-0 mt-1" />
              <div>{capabilities.warnings[0]}</div>
            </div>
            {capabilities.performanceTier === 'low' && (
              <button
                type="button"
                onClick={() => handleExportZip(true)}
                className="min-h-[40px] px-3 rounded-lg bg-[#ECB122] text-[#141416] text-xs font-extrabold shrink-0"
              >
                خروجی تصاویر خام (ZIP)
              </button>
            )}
          </div>
        )}

        {/* Notice Banner */}
        {notice && (
          <div
            className={`rounded-xl p-3.5 text-xs font-bold flex items-center justify-between gap-3 border ${
              notice.type === 'error'
                ? 'bg-[#9E2A2B]/25 border-[#F87171]/40 text-white'
                : notice.type === 'success'
                ? 'bg-[#1F3A2B] border-[#4ADE80]/40 text-white'
                : 'bg-[#24242B] border-[#ECB122]/40 text-white'
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[#B8B8C2] hover:text-white px-2"
            >
              ×
            </button>
          </div>
        )}

        {/* Real Web Worker Stitch Progress */}
        {stitchingSpaceId && stitchProgress && (
          <div className="rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs sm:text-sm font-extrabold text-white">
                {stitchProgress.stageLabelFa}
                {stitchProgress.detailFa ? (
                  <span className="text-[#B8B8C2] font-normal mr-2">
                    ({stitchProgress.detailFa})
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => {
                  stitchJobRef.current?.cancel();
                  stitchJobRef.current = null;
                  setStitchingSpaceId(null);
                  setStitchProgress(null);
                  setNotice({ type: 'info', text: 'پردازش دوخت پانوراما متوقف شد.' });
                }}
                className="min-h-[36px] px-3 rounded-lg bg-[#9E2A2B] text-white text-xs font-bold"
              >
                لغو پردازش
              </button>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#24242B] overflow-hidden">
              <div
                className="h-full bg-[#ECB122] transition-all duration-200"
                style={{ width: `${stitchProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Project Bar + Saved IndexedDB Projects + ZIP Import/Export */}
        <div className="rounded-2xl bg-[#1B1B1F] border border-white/10 p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto">
            <div className="w-full sm:w-auto min-w-0">
              <label className="block text-[11px] text-[#B8B8C2] mb-1">پروژه ذخیره‌شده در مرورگر</label>
              <select
                value={project.id}
                onChange={async (e) => {
                  const chosen = await visionDb.getProject(e.target.value);
                  if (chosen) {
                    setProject(chosen);
                    await refreshMetadata(chosen);
                  }
                }}
                className="w-full sm:w-auto max-w-full h-11 px-3 rounded-xl bg-[#141416] border border-white/15 text-white text-xs font-bold"
              >
                {savedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.spaces.filter((s) => Boolean(s.panoramaBlobKey)).length}/{p.spaces.length} فضا)
                  </option>
                ))}
              </select>
            </div>
            <div className="text-xs text-[#B8B8C2] pt-4 tabular-nums">
              فضای اشغالی IndexedDB:{' '}
              <strong className="text-white">
                {(storageBytes / (1024 * 1024)).toFixed(2)} مگابایت
              </strong>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCreateNewProject}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4 text-[#ECB122]" />
              <span>پروژه جدید</span>
            </button>

            <button
              type="button"
              onClick={() => handleExportZip(false)}
              disabled={exportingZip}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-4 h-4 text-[#ECB122]" />
              <span>{exportingZip ? 'در حال فشرده‌سازی...' : 'خروجی بسته آفلاین (ZIP)'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleExportZip(true)}
              disabled={exportingZip}
              className="min-h-[44px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Archive className="w-4 h-4 text-[#B8B8C2]" />
              <span>خروجی خام</span>
            </button>

            <label className="min-h-[44px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-4 h-4 text-[#ECB122]" />
              <span>ورود فایل ZIP</span>
              <input
                type="file"
                accept=".zip,application/zip"
                onChange={(e) => handleImportZip(e.target.files?.[0] || null)}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {/* Add Space Bar (11 Presets + Custom Name) */}
        <div className="rounded-2xl bg-[#1B1B1F] border border-white/10 p-4 space-y-3">
          <div className="text-xs font-extrabold text-white">افزودن فضای جدید به تور ملک</div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <select
              value={newPreset}
              onChange={(e) => setNewPreset(e.target.value as VisionSpacePreset)}
              aria-label="انتخاب نوع فضا"
              className="sm:col-span-4 h-11 px-3 rounded-xl bg-[#141416] border border-white/15 text-white text-xs font-bold"
            >
              {VISION_SPACE_PRESETS.map((p) => (
                <option key={p.preset} value={p.preset}>
                  {p.labelFa}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newCustomName}
              onChange={(e) => setNewCustomName(e.target.value)}
              placeholder={`نام دلخواه (مثلاً ${SPACE_PRESET_LABELS[newPreset]} مستر)`}
              className="sm:col-span-5 h-11 px-3.5 rounded-xl bg-[#141416] border border-white/15 text-white text-xs"
            />
            <button
              type="button"
              onClick={handleAddSpace}
              className="sm:col-span-3 min-h-[44px] px-4 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>افزودن فضا</span>
            </button>
          </div>
        </div>

        {/* Spaces Capture & Coverage Cards */}
        <div className="space-y-3">
          <h4 className="text-sm font-extrabold text-white">
            فضاهای تور ({project.spaces.length} فضا · ترتیب پیمایش از درب ورودی)
          </h4>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {project.spaces.map((sp, idx) => {
              const count = frameCounts[sp.id] || 0;
              const cov = sp.coverage;
              const isIncomplete = Boolean(cov && !cov.isComplete360);

              return (
                <article
                  key={sp.id}
                  className="rounded-2xl bg-[#1B1B1F] border border-white/12 p-4 flex flex-col justify-between gap-4"
                >
                  <div className="flex items-start gap-3">
                    <div className="w-24 h-16 rounded-xl bg-[#141416] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                      {thumbUrls[sp.id] ? (
                        <img
                          src={thumbUrls[sp.id]}
                          alt={sp.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <DoorOpen className="w-6 h-6 text-[#ECB122]/80" />
                      )}
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          defaultValue={sp.name}
                          aria-label={`نام فضای ${sp.name}`}
                          onBlur={(e) => {
                            if (e.target.value !== sp.name) {
                              handleRenameSpace(sp.id, e.target.value);
                            }
                          }}
                          className="bg-transparent border-b border-transparent focus:border-[#ECB122] text-sm font-extrabold text-white outline-none w-full"
                        />
                        {sp.isMandatoryStart && (
                          <span className="px-2 py-0.5 rounded bg-[#ECB122] text-[#141416] text-[10px] font-extrabold shrink-0">
                            نقطه شروع
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-[#B8B8C2] flex flex-wrap items-center gap-2">
                        <span>{SPACE_PRESET_LABELS[sp.preset]}</span>
                        <span>· {count} شات دوربین</span>
                        {cov ? (
                          cov.isComplete360 ? (
                            <span className="text-[#4ADE80] font-bold inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              ۳۶۰° کامل ({cov.coveragePercent}٪)
                            </span>
                          ) : (
                            <span className="text-[#ECB122] font-bold">
                              ناقص ({cov.coveragePercent}٪ پوشش کروی)
                            </span>
                          )
                        ) : (
                          <span>· هنوز دوخته نشده</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Missing Angle Warnings + Targeted Recapture */}
                  {isIncomplete && cov && cov.missingSectors.length > 0 && (
                    <div className="rounded-xl bg-[#141416] border border-[#ECB122]/30 p-3 space-y-2 text-xs">
                      <div className="font-bold text-[#ECB122]">
                        زوایای ناقص نیازمند تصویربرداری مجدد:
                      </div>
                      <div className="text-[#D4D4DF] leading-6">
                        {cov.missingSectors
                          .slice(0, 4)
                          .map((m) => m.labelFa)
                          .join('، ')}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setCameraRecaptureMode(true);
                          setCameraSpaceId(sp.id);
                        }}
                        className="min-h-[40px] w-full rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                      >
                        <Camera className="w-4 h-4" />
                        <span>تکمیل زوایای ناقص با دوربین</span>
                      </button>
                    </div>
                  )}

                  {/* Space Actions Row */}
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                    <button
                      type="button"
                      onClick={() => {
                        setCameraRecaptureMode(false);
                        setCameraSpaceId(sp.id);
                      }}
                      className="min-h-[44px] flex-1 px-3 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                    >
                      <Camera className="w-4 h-4" />
                      <span>{count > 0 ? 'تصویربرداری مجدد' : 'شروع تصویربرداری'}</span>
                    </button>

                    {count >= 2 && (
                      <button
                        type="button"
                        onClick={() => runStitchForSpace(sp.id)}
                        disabled={Boolean(stitchingSpaceId)}
                        className="min-h-[44px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45"
                      >
                        <RefreshCw
                          className={`w-4 h-4 text-[#ECB122] ${
                            stitchingSpaceId === sp.id ? 'animate-spin' : ''
                          }`}
                        />
                        <span>{stitchingSpaceId === sp.id ? 'در حال دوخت...' : 'دوخت آفلاین'}</span>
                      </button>
                    )}

                    {sp.panoramaBlobKey && (
                      <button
                        type="button"
                        onClick={() => {
                          setViewerEditable(true);
                          setViewerInitialSceneId(sp.id);
                          setViewerOpen(true);
                        }}
                        aria-label={`باز کردن ۳۶۰ ${sp.name}`}
                        className="min-h-[44px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Edit3 className="w-4 h-4 text-[#ECB122]" />
                        <span>نمایش و نقاط</span>
                      </button>
                    )}

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveSpace(idx, -1)}
                        aria-label={`انتقال ${sp.name} به بالا`}
                        className="w-10 h-11 rounded-xl bg-[#24242B] text-white flex items-center justify-center disabled:opacity-30"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === project.spaces.length - 1}
                        onClick={() => handleMoveSpace(idx, 1)}
                        aria-label={`انتقال ${sp.name} به پایین`}
                        className="w-10 h-11 rounded-xl bg-[#24242B] text-white flex items-center justify-center disabled:opacity-30"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                      {project.spaces.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSpace(sp.id)}
                          aria-label={`حذف ${sp.name}`}
                          className="w-10 h-11 rounded-xl bg-[#24242B] hover:bg-[#9E2A2B] text-white flex items-center justify-center"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </div>

        {/* Multi-Room Connection Graph & Hotspot Review */}
        {project.spaces.length >= 2 && (
          <div className="rounded-2xl bg-[#1B1B1F] border border-white/10 p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-white">
                  اتصال فضاها و نقاط حرکت (درگاه‌های عبور)
                </h4>
                <p className="text-xs text-[#B8B8C2] mt-0.5">
                  مسیرهای عبور بین فضاها را متصل کنید؛ زاویه دقیق روی تصویر داخل نمایشگر قابل تنظیم و جابه‌جایی است.
                </p>
              </div>
              <FolderArchive className="w-5 h-5 text-[#ECB122] shrink-0 hidden sm:block" />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <select
                value={connectFromId}
                onChange={(e) => setConnectFromId(e.target.value)}
                aria-label="فضای مبدا"
                className="sm:col-span-3 h-11 px-3 rounded-xl bg-[#141416] border border-white/15 text-white text-xs"
              >
                <option value="">از فضای...</option>
                {project.spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={connectToId}
                onChange={(e) => setConnectToId(e.target.value)}
                aria-label="فضای مقصد"
                className="sm:col-span-3 h-11 px-3 rounded-xl bg-[#141416] border border-white/15 text-white text-xs"
              >
                <option value="">به فضای...</option>
                {project.spaces.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={connectLabel}
                onChange={(e) => setConnectLabel(e.target.value)}
                placeholder="عنوان نشانگر (مثلاً ورود به پذیرایی)"
                className="sm:col-span-4 h-11 px-3 rounded-xl bg-[#141416] border border-white/15 text-white text-xs"
              />
              <button
                type="button"
                onClick={handleAddManualConnection}
                disabled={!connectFromId || !connectToId || connectFromId === connectToId}
                className="sm:col-span-2 min-h-[44px] px-3 rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold disabled:opacity-40 inline-flex items-center justify-center gap-1"
              >
                <Link2 className="w-4 h-4" />
                <span>اتصال</span>
              </button>
            </div>

            {project.hotspots.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-white/10">
                {project.hotspots.map((hs) => {
                  const src = project.spaces.find((s) => s.id === hs.sourceSceneId);
                  const dst = project.spaces.find((s) => s.id === hs.targetSceneId);
                  return (
                    <div
                      key={hs.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#141416] border border-white/10 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-white">{hs.label}</span>
                        <span className="text-[#B8B8C2]">
                          ({src?.name || 'فضا'} ⟵ {dst?.name || 'نکته'})
                        </span>
                        {hs.suggestedByCv && !hs.approvedByOwner && (
                          <span className="px-2 py-0.5 rounded bg-[#ECB122]/20 text-[#ECB122] text-[10px] font-bold">
                            پیشنهاد خودکار درگاه
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {hs.suggestedByCv && !hs.approvedByOwner && (
                          <button
                            type="button"
                            onClick={() =>
                              persistProject({
                                ...project,
                                hotspots: project.hotspots.map((x) =>
                                  x.id === hs.id ? { ...x, approvedByOwner: true } : x
                                ),
                              })
                            }
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#ECB122] text-[#141416] text-[11px] font-extrabold"
                          >
                            تایید
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            persistProject({
                              ...project,
                              hotspots: project.hotspots.filter((x) => x.id !== hs.id),
                            })
                          }
                          aria-label={`حذف مسیر ${hs.label}`}
                          className="min-h-[34px] px-2.5 rounded-lg bg-[#24242B] hover:bg-[#9E2A2B] text-white text-[11px] font-bold"
                        >
                          حذف
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Fullscreen Camera Capture Portal */}
      {cameraSpace && (
        <VisionCameraStudio
          projectId={project.id}
          space={cameraSpace}
          requiresIosPermission={capabilities.requiresIosSensorPermission}
          recaptureSectors={
            cameraRecaptureMode ? cameraSpace.coverage?.missingSectors : undefined
          }
          onClose={() => {
            setCameraSpaceId(null);
            refreshMetadata(project);
          }}
          onFinishAndStitch={(capturedFrames) => {
            const spId = cameraSpace.id;
            setCameraSpaceId(null);
            runStitchForSpace(spId, capturedFrames);
          }}
        />
      )}

      {/* Fullscreen Upgraded Pannellum Tour Viewer Portal */}
      {viewerOpen && (
        <VisionTourViewer
          project={project}
          initialSceneId={viewerInitialSceneId}
          hasWebGL={capabilities.hasWebGL}
          editable={viewerEditable}
          onUpdateProject={async (next) => {
            await persistProject(next);
          }}
          onClose={() => setViewerOpen(false)}
          fullscreenPortal
        />
      )}
    </section>
  );
}
