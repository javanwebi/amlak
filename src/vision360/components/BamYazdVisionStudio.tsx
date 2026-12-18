import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  DoorOpen,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Footprints,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  type CaptureDirection,
  type DirectionSlotState,
  SPACE_PRESET_LABELS,
  type StitchProgressEvent,
  VISION_SPACE_PRESETS,
  type VisionCaptureNode,
  type VisionFrameRecord,
  type VisionProject,
  type VisionSpace,
  type VisionSpacePreset,
} from '../types';
import { detectDeviceCapabilities } from '../capabilities';
import {
  createDefaultCaptureNode,
  evaluateWorkflowReadiness,
  getReadyNodesInProject,
  normalizeVisionProject,
  rebuildSuggestedNavigationGraph,
} from '../cv/navigationGraph';
import {
  ObjectUrlRegistry,
  createDefaultVisionProject,
  createSpaceWithDefaultNode,
  visionDb,
} from '../storage/indexedDbStore';
import {
  exportVisionZipBundle,
  importVisionZipBundle,
} from '../storage/zipArchive';
import { type RunningStitchJob, runPanoramaStitchJob } from '../workers/stitchClient';
import { PrivacyRedactorModal } from './PrivacyRedactorModal';
import { type NodePostCaptureAction, VisionCameraStudio } from './VisionCameraStudio';
import { RoomPresetIcon, VisionTourViewer } from './VisionTourViewer';

export interface VisionStudioSummary {
  projectId: string;
  status: VisionProject['status'];
  totalSpaces: number;
  readySpaces: number;
  readyNodes?: number;
  ownerPublishApproved?: boolean;
  canUnlockAmenities?: boolean;
  hotspotsCount: number;
}

export interface BamYazdVisionStudioProps {
  propertyDraftKey: string;
  propertyTitle?: string;
  neighborhood?: string;
  onStatusChange?: (summary: VisionStudioSummary) => void;
}

const SUPPLEMENTAL_AMENITIES = [
  { id: 'smart_intercom', label: 'آیفون تصویری هوشمند' },
  { id: 'security_door', label: 'درب ورودی ضد سرقت' },
  { id: 'highglass_cabinet', label: 'کابینت مدرن / های‌گلاس' },
  { id: 'hidden_lighting', label: 'نورپردازی سقفی و هالوژن' },
  { id: 'built_in_closet', label: 'کمد دیواری جادار در اتاق‌ها' },
  { id: 'balcony_seating', label: 'بالکن قابل چیدمان و نورگیر' },
  { id: 'modern_bath', label: 'سرویس فرنگی و شیرآلات برند' },
  { id: 'courtyard_view', label: 'چشم‌انداز و دسترسی عالی به فضاها' },
] as const;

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
  const [nodeFrameCounts, setNodeFrameCounts] = useState<Record<string, number>>({});
  const [nodeThumbUrls, setNodeThumbUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: 'info' | 'error' | 'success'; text: string } | null>(null);

  // Selected space & camera state
  const [selectedSpaceId, setSelectedSpaceId] = useState<string>('');
  const [cameraTarget, setCameraTarget] = useState<{
    spaceId: string;
    nodeId: string;
    recapture: boolean;
  } | null>(null);

  // Viewer & Privacy Redactor modals
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerEditable, setViewerEditable] = useState(true);
  const [viewerInitialNodeId, setViewerInitialNodeId] = useState<string | undefined>(undefined);
  const [privacyTarget, setPrivacyTarget] = useState<{
    space: VisionSpace;
    node: VisionCaptureNode;
  } | null>(null);

  // Add extra space UI
  const [addSpaceOpen, setAddSpaceOpen] = useState(false);
  const [newPreset, setNewPreset] = useState<VisionSpacePreset>('bedroom');
  const [newCustomName, setNewCustomName] = useState('');

  // Expert ZIP / Project drawer (collapsed by default so user stays focused)
  const [expertToolsOpen, setExpertToolsOpen] = useState(false);
  const [includeRawInZip, setIncludeRawInZip] = useState(false);

  // Stitching progress
  const [stitchingNodeId, setStitchingNodeId] = useState<string | null>(null);
  const [stitchProgress, setStitchProgress] = useState<StitchProgressEvent | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  const refreshMetadata = useCallback(
    async (proj: VisionProject) => {
      const [allProjs, bytes] = await Promise.all([
        visionDb.listProjects(),
        visionDb.getProjectStorageUsageBytes(proj.id),
      ]);
      setSavedProjects(allProjs);
      setStorageBytes(bytes);

      const counts: Record<string, number> = {};
      const urls: Record<string, string> = {};
      for (const sp of proj.spaces) {
        for (const nd of sp.nodes || []) {
          const frames = await visionDb.listFramesByNode(proj.id, sp.id, nd.id);
          counts[nd.id] = frames.length;
          if (nd.thumbnailBlobKey) {
            const asset = await visionDb.getBlobAsset(nd.thumbnailBlobKey);
            if (asset) {
              urls[nd.id] = thumbRegistryRef.current.createOrGet(nd.thumbnailBlobKey, asset.blob);
            }
          }
        }
      }
      setNodeFrameCounts(counts);
      setNodeThumbUrls(urls);

      const readiness = evaluateWorkflowReadiness(proj);
      const readyNodesCount = getReadyNodesInProject(proj).length;
      const readySpacesCount = proj.spaces.filter(
        (s) => s.existsInProperty && s.nodes.some((n) => Boolean(n.panoramaBlobKey))
      ).length;

      onStatusChange?.({
        projectId: proj.id,
        status: proj.status,
        totalSpaces: proj.spaces.filter((s) => s.existsInProperty).length,
        readySpaces: readySpacesCount,
        readyNodes: readyNodesCount,
        ownerPublishApproved: Boolean(proj.ownerPublishApproved),
        canUnlockAmenities: readiness.canUnlockAmenities,
        hotspotsCount: proj.hotspots.length,
      });
    },
    [onStatusChange]
  );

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
        const normalized = normalizeVisionProject(proj);
        setProject(normalized);
        setSelectedSpaceId(
          normalized.activeSpaceId || normalized.spaces[0]?.id || 'front_door'
        );
        await refreshMetadata(normalized);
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

  const persistProject = useCallback(
    async (next: VisionProject, rebuildGraph = false) => {
      const normalized = normalizeVisionProject(next);
      const hotspots = rebuildGraph
        ? rebuildSuggestedNavigationGraph(normalized)
        : normalized.hotspots;
      const readiness = evaluateWorkflowReadiness({ ...normalized, hotspots });
      const updated: VisionProject = normalizeVisionProject({
        ...normalized,
        hotspots,
        workflowStage: readiness.recommendedStage,
        status:
          normalized.status === 'deferred'
            ? 'deferred'
            : readiness.totalReadyNodes > 0
            ? 'ready'
            : 'draft',
        updatedAt: new Date().toISOString(),
      });
      setProject(updated);
      await visionDb.saveProject(updated);
      await refreshMetadata(updated);
      return updated;
    },
    [refreshMetadata]
  );

  const readiness = useMemo(
    () => (project ? evaluateWorkflowReadiness(project) : null),
    [project]
  );

  const existingSpaces = useMemo(
    () =>
      (project?.spaces || [])
        .filter((s) => s.existsInProperty)
        .sort((a, b) => a.orderIndex - b.orderIndex),
    [project?.spaces]
  );

  const nextActionSpace = useMemo(() => {
    if (!project) return null;
    const firstUncaptured = existingSpaces.find(
      (sp) => !sp.nodes.some((n) => Boolean(n.panoramaBlobKey)) || !sp.confirmed
    );
    return firstUncaptured || existingSpaces[0] || null;
  }, [project, existingSpaces]);

  const activeSpace = useMemo(() => {
    if (!project) return null;
    return (
      project.spaces.find((s) => s.id === selectedSpaceId) ||
      nextActionSpace ||
      project.spaces[0] ||
      null
    );
  }, [project, selectedSpaceId, nextActionSpace]);

  // Helper to open camera for a specific space + node
  const openCameraForNode = useCallback(
    (spaceId: string, nodeId: string, recapture = false) => {
      setSelectedSpaceId(spaceId);
      setCameraTarget({ spaceId, nodeId, recapture });
    },
    []
  );

  // Add a new capture position (~1–2m apart) inside an existing space
  const addNodeToSpace = useCallback(
    async (baseProj: VisionProject, spaceId: string, autoOpenCamera = false) => {
      const targetSp = baseProj.spaces.find((s) => s.id === spaceId);
      if (!targetSp) return;
      const nextIndex = targetSp.nodes.length;
      const newNode = createDefaultCaptureNode({
        id: `${spaceId}_node_${nextIndex + 1}_${Date.now().toString(36).slice(-3)}`,
        projectId: baseProj.id,
        spaceId,
        name: `نقطه ${nextIndex + 1}`,
        orderIndex: nextIndex,
      });
      const updated = await persistProject({
        ...baseProj,
        activeSpaceId: spaceId,
        activeNodeId: newNode.id,
        spaces: baseProj.spaces.map((sp) =>
          sp.id === spaceId ? { ...sp, nodes: [...sp.nodes, newNode] } : sp
        ),
      });
      if (autoOpenCamera) {
        openCameraForNode(spaceId, newNode.id, false);
      }
      return { updated, newNode };
    },
    [persistProject, openCameraForNode]
  );

  // Run Web Worker spherical CV stitch for a specific node + execute post-capture user choice
  const runStitchForNode = useCallback(
    async (
      spaceId: string,
      nodeId: string,
      providedFrames?: VisionFrameRecord[],
      directionsSnapshot?: Record<CaptureDirection, DirectionSlotState>,
      postAction?: NodePostCaptureAction
    ) => {
      if (!project) return;
      const targetSpace = project.spaces.find((s) => s.id === spaceId);
      const targetNode = targetSpace?.nodes.find((n) => n.id === nodeId);
      if (!targetSpace || !targetNode) return;

      const frameRecords =
        providedFrames && providedFrames.length > 0
          ? providedFrames
          : await visionDb.listFramesByNode(project.id, spaceId, nodeId);

      if (frameRecords.length < 2) {
        setNotice({
          type: 'error',
          text: 'برای دوخت پانورامای این نقطه حداقل ۲ تصویر ثبت‌شده لازم است.',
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
          text: 'تصاویر خام این نقطه در حافظه مرورگر پیدا نشد؛ دوباره تصویربرداری کنید.',
        });
        return;
      }

      setStitchingNodeId(nodeId);
      setStitchProgress({
        stage: 'decoding',
        stageLabelFa: `در حال دوخت ۳۶۰° «${targetSpace.name} · ${targetNode.name}»...`,
        percent: 3,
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
        const panoKey = `${project.id}:${spaceId}:${nodeId}:panorama`;
        const lowResKey = `${project.id}:${spaceId}:${nodeId}:panorama_preview`;
        const thumbKey = `${project.id}:${spaceId}:${nodeId}:thumbnail`;
        const now = new Date().toISOString();

        await Promise.all([
          visionDb.saveBlobAsset({
            key: panoKey,
            projectId: project.id,
            spaceId,
            nodeId,
            kind: 'panorama',
            mimeType: 'image/jpeg',
            sizeBytes: result.panoramaBlob.size,
            blob: result.panoramaBlob,
            createdAt: now,
          }),
          visionDb.saveBlobAsset({
            key: lowResKey,
            projectId: project.id,
            spaceId,
            nodeId,
            kind: 'panorama_preview',
            mimeType: 'image/jpeg',
            sizeBytes: result.lowResPanoramaBlob.size,
            blob: result.lowResPanoramaBlob,
            createdAt: now,
          }),
          visionDb.saveBlobAsset({
            key: thumbKey,
            projectId: project.id,
            spaceId,
            nodeId,
            kind: 'thumbnail',
            mimeType: 'image/jpeg',
            sizeBytes: result.thumbnailBlob.size,
            blob: result.thumbnailBlob,
            createdAt: now,
          }),
        ]);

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

        const nextSpaces: VisionSpace[] = project.spaces.map((sp) => {
          if (sp.id !== spaceId) return sp;
          const nextNodes = sp.nodes.map((nd) =>
            nd.id === nodeId
              ? {
                  ...nd,
                  status: result.coverage.isComplete360
                    ? ('ready_360' as const)
                    : ('ready_partial' as const),
                  directions: directionsSnapshot || nd.directions,
                  panoramaBlobKey: panoKey,
                  lowResPanoramaBlobKey: lowResKey,
                  thumbnailBlobKey: thumbKey,
                  coverage: result.coverage,
                  stitchDiagnostics: result.diagnostics,
                  confirmed: true,
                  updatedAt: now,
                }
              : nd
          );
          return {
            ...sp,
            nodes: nextNodes,
            confirmed:
              postAction === 'complete_space' ||
              postAction === 'next_space' ||
              sp.confirmed ||
              true,
            updatedAt: now,
          };
        });

        const updatedProj = await persistProject(
          {
            ...project,
            status: 'ready',
            spaces: nextSpaces,
          },
          true
        );

        setNotice({
          type: result.coverage.isComplete360 ? 'success' : 'info',
          text: result.coverage.isComplete360
            ? `نقطه «${targetNode.name}» در «${targetSpace.name}» با پوشش ۳۶۰° کامل آماده شد.`
            : `«${targetSpace.name} · ${targetNode.name}» دوخته شد (پوشش ${result.coverage.coveragePercent}٪). زوایای ناقص را می‌توانید تکمیل کنید.`,
        });

        // Handle post-capture workflow navigation requested by user inside Camera Studio
        if (postAction === 'continue_same_space') {
          await addNodeToSpace(updatedProj, spaceId, true);
        } else if (postAction === 'next_space') {
          const orderedActive = updatedProj.spaces
            .filter((s) => s.existsInProperty)
            .sort((a, b) => a.orderIndex - b.orderIndex);
          const curIdx = orderedActive.findIndex((s) => s.id === spaceId);
          const nextSp = orderedActive[curIdx + 1];
          if (nextSp && nextSp.nodes[0]) {
            openCameraForNode(nextSp.id, nextSp.nodes[0].id, false);
          }
        }
      } catch (err) {
        if ((err as Error).message !== 'cancelled') {
          setNotice({
            type: 'error',
            text: err instanceof Error ? err.message : 'خطا در دوخت پانوراما.',
          });
        }
      } finally {
        stitchJobRef.current = null;
        setStitchingNodeId(null);
        setStitchProgress(null);
      }
    },
    [
      project,
      capabilities.recommendedOutputWidth,
      capabilities.recommendedOutputHeight,
      persistProject,
      addNodeToSpace,
      openCameraForNode,
    ]
  );

  const handleToggleSpaceExists = async (spaceId: string, exists: boolean) => {
    if (!project) return;
    await persistProject(
      {
        ...project,
        spaces: project.spaces.map((sp) =>
          sp.id === spaceId ? { ...sp, existsInProperty: exists } : sp
        ),
      },
      true
    );
  };

  const handleDeleteNode = async (spaceId: string, nodeId: string) => {
    if (!project) return;
    const sp = project.spaces.find((s) => s.id === spaceId);
    if (!sp || sp.nodes.length <= 1) {
      // If single node in space, reset it cleanly instead of deleting space skeleton
      await visionDb.deleteNodeAssets(project.id, spaceId, nodeId);
      const resetNode = createDefaultCaptureNode({
        id: nodeId,
        projectId: project.id,
        spaceId,
        name: 'نقطه ۱',
        orderIndex: 0,
      });
      await persistProject(
        {
          ...project,
          spaces: project.spaces.map((s) =>
            s.id === spaceId ? { ...s, nodes: [resetNode], confirmed: false } : s
          ),
          hotspots: project.hotspots.filter(
            (h) => h.sourceNodeId !== nodeId && h.targetNodeId !== nodeId
          ),
        },
        true
      );
      return;
    }

    await visionDb.deleteNodeAssets(project.id, spaceId, nodeId);
    const remaining = sp.nodes
      .filter((n) => n.id !== nodeId)
      .map((n, idx) => ({ ...n, orderIndex: idx }));
    await persistProject(
      {
        ...project,
        spaces: project.spaces.map((s) => (s.id === spaceId ? { ...s, nodes: remaining } : s)),
        hotspots: project.hotspots.filter(
          (h) => h.sourceNodeId !== nodeId && h.targetNodeId !== nodeId
        ),
      },
      true
    );
    setNotice({ type: 'info', text: 'نقطه تصویربرداری انتخاب‌شده حذف و مسیرهای پیمایش به‌روزرسانی شد.' });
  };

  const handleAddCustomSpace = async () => {
    if (!project) return;
    const baseLabel = SPACE_PRESET_LABELS[newPreset];
    const sameCount = project.spaces.filter((s) => s.preset === newPreset).length;
    const name =
      newCustomName.trim() || (sameCount > 0 ? `${baseLabel} ${sameCount + 1}` : baseLabel);

    const newSp = createSpaceWithDefaultNode({
      id: `${newPreset}_${Date.now().toString(36)}`,
      projectId: project.id,
      preset: newPreset,
      name,
      orderIndex: project.spaces.length,
      isMandatoryStart: false,
      isMandatoryWorkflow: false,
      existsInProperty: true,
    });

    await persistProject({
      ...project,
      spaces: [...project.spaces, newSp],
    });
    setSelectedSpaceId(newSp.id);
    setNewCustomName('');
    setAddSpaceOpen(false);
    setNotice({ type: 'success', text: `فضای «${name}» به مسیر ملک اضافه شد.` });
  };

  const handleToggleAmenity = async (amenityId: string) => {
    if (!project || !readiness?.canUnlockAmenities) return;
    const current = project.supplementalAmenities || [];
    const next = current.includes(amenityId)
      ? current.filter((x) => x !== amenityId)
      : [...current, amenityId];
    await persistProject({ ...project, supplementalAmenities: next });
  };

  const handleDeferTour = async () => {
    if (!project) return;
    await persistProject({ ...project, status: 'deferred' });
    setNotice({
      type: 'info',
      text: 'ثبت تور به زمان دیگری موکول شد؛ اطلاعات واردشده شما کاملاً محفوظ است.',
    });
  };

  const handleExportZip = async (rawOnly = false) => {
    if (!project || exportingZip) return;
    setExportingZip(true);
    try {
      const zipBlob = await exportVisionZipBundle(project, {
        rawFramesOnly: rawOnly,
        includeRawFrames: includeRawInZip,
      });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = (project.title || 'bamyazd-vision-360').replace(
        /[^a-zA-Z0-9\u0600-\u06FF_-]+/g,
        '-'
      );
      a.download = `${safeName}${rawOnly ? '-raw-frames' : '-vision360'}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setNotice({
        type: 'success',
        text: rawOnly
          ? 'آرشیو تصاویر خام (ZIP) آماده و دانلود شد.'
          : 'بسته کامل تور ۳۶۰° آفلاین (ZIP) دانلود شد.',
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
      setSelectedSpaceId(imported.spaces[0]?.id || '');
      await refreshMetadata(imported);
      setNotice({
        type: 'success',
        text: `پروژه «${imported.title}» با ${imported.spaces.length} فضا وارد شد.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'فایل ZIP انتخاب‌شده معتبر نیست.',
      });
    }
  };

  const readyNodes = useMemo(
    () => (project ? getReadyNodesInProject(project) : []),
    [project]
  );

  if (loading || !project || !readiness) {
    return (
      <div
        dir="rtl"
        className="rounded-2xl bg-[#141416] text-white p-8 text-center text-sm font-bold border border-white/10"
      >
        در حال آماده‌سازی استودیوی تور ۳۶۰ درجه...
      </div>
    );
  }

  const cameraSpace = cameraTarget
    ? project.spaces.find((s) => s.id === cameraTarget.spaceId) || null
    : null;
  const cameraNode =
    cameraSpace && cameraTarget
      ? cameraSpace.nodes.find((n) => n.id === cameraTarget.nodeId) || null
      : null;
  const nextSpaceAfterCamera = cameraSpace
    ? existingSpaces[existingSpaces.findIndex((s) => s.id === cameraSpace.id) + 1]
    : undefined;

  const activeSpaceNodes = activeSpace?.nodes || [];
  const activeSpaceNextNode =
    activeSpaceNodes.find((n) => !n.panoramaBlobKey) || activeSpaceNodes[0];

  return (
    <section
      dir="rtl"
      data-testid="bamyazd-vision-studio"
      data-stitching={stitchingNodeId || ''}
      data-workflow-stage={readiness.recommendedStage}
      data-amenities-unlocked={readiness.canUnlockAmenities ? 'true' : 'false'}
      className="rounded-2xl bg-[#141416] text-white border border-white/12 overflow-hidden shadow-2xl"
    >
      {/* Top Customer Banner */}
      <header className="p-4 sm:p-5 bg-[#1B1B1F] border-b border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#ECB122] text-[#141416] flex items-center justify-center shrink-0">
            <Compass className="w-6 h-6" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-extrabold text-white">
                ساخت تور مجازی قدم‌به‌قدم ملک (۳۶۰°)
              </h3>
              {project.status === 'deferred' && (
                <span className="px-2.5 py-0.5 rounded-lg bg-[#24242B] border border-[#ECB122]/40 text-[#ECB122] text-[11px] font-bold">
                  موکول‌شده به بعد
                </span>
              )}
            </div>
            <p className="text-xs text-[#B8B8C2] mt-0.5 leading-6">
              دقیقاً به ترتیب از <strong className="text-white">درب ورودی</strong> تصویربرداری را آغاز کنید تا بازدیدکننده مثل قدم زدن واقعی در خانه بین فضاها جابه‌جا شود.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {readyNodes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setViewerEditable(true);
                setViewerInitialNodeId(readyNodes[0].node.id);
                setViewerOpen(true);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs sm:text-sm font-extrabold inline-flex items-center gap-2"
            >
              <Eye className="w-4 h-4" />
              <span>پیش‌نمایش تعاملی ({readyNodes.length} نقطه)</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDeferTour}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] border border-white/10 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Clock className="w-4 h-4 text-[#ECB122]" />
            <span>ثبت در زمان دیگر</span>
          </button>
        </div>
      </header>

      <div className="p-4 sm:p-6 space-y-5">
        {capabilities.warnings.length > 0 && (
          <div className="rounded-xl bg-[#24242B] border border-[#ECB122]/35 p-3 flex items-start gap-2.5 text-xs text-[#E5E5EE]">
            <AlertTriangle className="w-4 h-4 text-[#ECB122] shrink-0 mt-0.5" />
            <span>{capabilities.warnings[0]}</span>
          </div>
        )}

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

        {/* Real Web Worker Stitching Progress */}
        {stitchingNodeId && stitchProgress && (
          <div className="rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/50 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="text-xs sm:text-sm font-extrabold text-white">
                {stitchProgress.stageLabelFa}
              </div>
              <button
                type="button"
                onClick={() => {
                  stitchJobRef.current?.cancel();
                  stitchJobRef.current = null;
                  setStitchingNodeId(null);
                  setStitchProgress(null);
                }}
                className="min-h-[34px] px-3 rounded-lg bg-[#9E2A2B] text-white text-xs font-bold"
              >
                لغو
              </button>
            </div>
            <div className="h-2 w-full rounded-full bg-[#24242B] overflow-hidden">
              <div
                className="h-full bg-[#ECB122] transition-all duration-200"
                style={{ width: `${stitchProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* 1. Single Next Action Prompt Card */}
        {nextActionSpace && (
          <div className="rounded-2xl bg-gradient-to-l from-[#24242B] to-[#1B1B1F] border border-[#ECB122]/45 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-bold text-[#ECB122]">
                {readiness.totalReadyNodes === 0 ? 'شروع از نقطه اول' : 'گام پیشنهادی بعدی'}
              </div>
              <h4 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                <RoomPresetIcon preset={nextActionSpace.preset} />
                <span>
                  {nextActionSpace.nodes.some((n) => Boolean(n.panoramaBlobKey))
                    ? `بررسی و تکمیل «${nextActionSpace.name}»`
                    : `تصویربرداری از «${nextActionSpace.name}»`}
                </span>
              </h4>
              <p className="text-xs text-[#B8B8C2] leading-6">
                {nextActionSpace.isMandatoryStart
                  ? 'در جلوی درب ورودی بایستید و ۶ جهت (جلو، راست، پشت، چپ، سقف، کف) را ثبت کنید.'
                  : 'در یک نقطه ثابت بایستید، ۶ جهت را بگیرید و برای فضاهای بزرگ‌تر چند نقطه اضافه کنید.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {nextActionSpace.nodes[0] && (
                <button
                  type="button"
                  onClick={() => {
                    const targetNd =
                      nextActionSpace.nodes.find((n) => !n.panoramaBlobKey) ||
                      nextActionSpace.nodes[0];
                    openCameraForNode(nextActionSpace.id, targetNd.id, false);
                  }}
                  className="min-h-[46px] px-5 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs sm:text-sm font-extrabold inline-flex items-center gap-2"
                >
                  <Camera className="w-4 h-4" />
                  <span>
                    {nextActionSpace.nodes.some((n) => Boolean(n.panoramaBlobKey))
                      ? 'ادامه تصویربرداری'
                      : `شروع تصویربرداری ${nextActionSpace.name}`}
                  </span>
                </button>
              )}
              {!nextActionSpace.isMandatoryStart &&
                nextActionSpace.preset !== 'living_room' && (
                  <button
                    type="button"
                    onClick={() => handleToggleSpaceExists(nextActionSpace.id, false)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-[#141416] hover:bg-[#24242B] border border-white/15 text-[#D4D4DF] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <EyeOff className="w-3.5 h-3.5" />
                    <span>این فضا در ملک نیست</span>
                  </button>
                )}
            </div>
          </div>
        )}

        {/* 2. Linear Guided Spaces Selector Tabs + Active Space Node Detail */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs sm:text-sm font-extrabold text-white">
              مسیر فضاهای ملک ({existingSpaces.length} فضای فعال)
            </h4>
            <button
              type="button"
              onClick={() => setAddSpaceOpen((v) => !v)}
              className="min-h-[38px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-[#ECB122] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>افزودن اتاق یا فضای دیگر</span>
            </button>
          </div>

          {addSpaceOpen && (
            <div className="rounded-xl bg-[#1B1B1F] border border-white/12 p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2.5">
              <select
                value={newPreset}
                onChange={(e) => setNewPreset(e.target.value as VisionSpacePreset)}
                aria-label="نوع فضای جدید"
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
                placeholder="مثلاً اتاق خواب ۲ یا بالکن شرقی"
                className="sm:col-span-5 h-11 px-3 rounded-xl bg-[#141416] border border-white/15 text-white text-xs"
              />
              <button
                type="button"
                onClick={handleAddCustomSpace}
                className="sm:col-span-3 min-h-[44px] rounded-xl bg-[#ECB122] text-[#141416] text-xs font-extrabold"
              >
                افزودن به مسیر
              </button>
            </div>
          )}

          {/* Ordered Path Pills */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {project.spaces
              .sort((a, b) => a.orderIndex - b.orderIndex)
              .map((sp, idx) => {
                const isSelected = activeSpace?.id === sp.id;
                const readyCnt = sp.nodes.filter((n) => Boolean(n.panoramaBlobKey)).length;
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setSelectedSpaceId(sp.id)}
                    className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-bold whitespace-nowrap inline-flex items-center gap-2 shrink-0 transition-colors ${
                      !sp.existsInProperty
                        ? 'bg-[#141416] border-white/10 text-[#757582] opacity-65'
                        : isSelected
                        ? 'bg-[#ECB122] border-[#ECB122] text-[#141416]'
                        : readyCnt > 0
                        ? 'bg-[#1F3A2B]/65 border-[#4ADE80]/40 text-white'
                        : 'bg-[#1B1B1F] border-white/15 text-[#D4D4DF] hover:border-white/30'
                    }`}
                  >
                    <RoomPresetIcon preset={sp.preset} />
                    <span>
                      {idx + 1}. {sp.name}
                    </span>
                    {readyCnt > 0 && sp.existsInProperty && (
                      <CheckCircle2
                        className={`w-3.5 h-3.5 ${isSelected ? 'text-[#141416]' : 'text-[#4ADE80]'}`}
                      />
                    )}
                  </button>
                );
              })}
          </div>

          {/* Selected Space Nodes List */}
          {activeSpace && (
            <div className="rounded-2xl bg-[#1B1B1F] border border-white/12 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#24242B] text-[#ECB122] flex items-center justify-center">
                    <RoomPresetIcon preset={activeSpace.preset} />
                  </div>
                  <div>
                    <h5 className="text-sm font-extrabold text-white">{activeSpace.name}</h5>
                    <p className="text-[11px] text-[#B8B8C2]">
                      {activeSpace.existsInProperty
                        ? `${activeSpaceNodes.filter((n) => Boolean(n.panoramaBlobKey)).length} از ${activeSpaceNodes.length} نقطه تصویربرداری آماده`
                        : 'این فضا در ملک موجود علامت نخورده است'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {!activeSpace.isMandatoryStart && activeSpace.preset !== 'living_room' && (
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleSpaceExists(activeSpace.id, !activeSpace.existsInProperty)
                      }
                      className="min-h-[38px] px-3 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <EyeOff className="w-3.5 h-3.5 text-[#ECB122]" />
                      <span>
                        {activeSpace.existsInProperty
                          ? 'این فضا در ملک نیست'
                          : 'بازگرداندن این فضا'}
                      </span>
                    </button>
                  )}

                  {activeSpace.existsInProperty && (
                    <button
                      type="button"
                      onClick={() => addNodeToSpace(project, activeSpace.id, true)}
                      className="min-h-[38px] px-3 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-[#ECB122] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>افزودن نقطه حرکت جدید (۱-۲ متر جلوتر)</span>
                    </button>
                  )}
                </div>
              </div>

              {activeSpace.existsInProperty && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeSpaceNodes.map((nd) => {
                    const fCount = nodeFrameCounts[nd.id] || 0;
                    const cov = nd.coverage;
                    return (
                      <article
                        key={nd.id}
                        className="rounded-xl bg-[#141416] border border-white/10 p-3.5 space-y-3"
                      >
                        <div className="flex items-start gap-3">
                          <div className="w-20 h-14 rounded-lg bg-[#1B1B1F] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
                            {nodeThumbUrls[nd.id] ? (
                              <img
                                src={nodeThumbUrls[nd.id]}
                                alt={nd.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <DoorOpen className="w-5 h-5 text-[#ECB122]/75" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs sm:text-sm font-extrabold text-white truncate">
                                {nd.name}
                              </span>
                              {nd.privacyMasked && (
                                <span className="px-2 py-0.5 rounded bg-[#24242B] text-[#4ADE80] text-[10px] font-bold">
                                  حریم خصوصی محوشده
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#B8B8C2] mt-1">
                              {fCount} شات دوربین ·{' '}
                              {cov
                                ? cov.isComplete360
                                  ? `۳۶۰° کامل (${cov.coveragePercent}٪)`
                                  : `پوشش ${cov.coveragePercent}٪ (ناقص)`
                                : 'آماده تصویربرداری ۶ جهت'}
                            </div>
                          </div>
                        </div>

                        {cov && !cov.isComplete360 && cov.missingSectors.length > 0 && (
                          <div className="rounded-lg bg-[#1B1B1F] border border-[#ECB122]/30 p-2.5 text-[11px] flex items-center justify-between gap-2">
                            <span className="text-[#ECB122] truncate">
                              ناقص: {cov.missingSectors.slice(0, 2).map((m) => m.labelFa).join('، ')}
                            </span>
                            <button
                              type="button"
                              onClick={() => openCameraForNode(activeSpace.id, nd.id, true)}
                              className="px-2.5 py-1 rounded bg-[#ECB122] text-[#141416] font-extrabold shrink-0"
                            >
                              تکمیل زوایا
                            </button>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
                          <button
                            type="button"
                            onClick={() => openCameraForNode(activeSpace.id, nd.id, false)}
                            className="min-h-[40px] flex-1 px-3 rounded-lg bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>{nd.panoramaBlobKey ? 'جایگزینی این نقطه' : 'ثبت ۶ جهت'}</span>
                          </button>

                          {fCount >= 2 && !nd.panoramaBlobKey && (
                            <button
                              type="button"
                              onClick={() => runStitchForNode(activeSpace.id, nd.id)}
                              className="min-h-[40px] px-3 rounded-lg bg-[#24242B] text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <RefreshCw className="w-3.5 h-3.5 text-[#ECB122]" />
                              <span>دوخت</span>
                            </button>
                          )}

                          {nd.panoramaBlobKey && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setViewerEditable(true);
                                  setViewerInitialNodeId(nd.id);
                                  setViewerOpen(true);
                                }}
                                aria-label={`نمایش ${nd.name}`}
                                className="min-h-[40px] px-2.5 rounded-lg bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-[#ECB122]" />
                                <span>مشاهده</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setPrivacyTarget({ space: activeSpace, node: nd })}
                                aria-label={`محو اطلاعات ${nd.name}`}
                                className="min-h-[40px] px-2.5 rounded-lg bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1"
                              >
                                <Shield className="w-3.5 h-3.5 text-[#ECB122]" />
                                <span>محو</span>
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => handleDeleteNode(activeSpace.id, nd.id)}
                            aria-label={`حذف ${nd.name}`}
                            className="w-10 h-10 rounded-lg bg-[#24242B] hover:bg-[#9E2A2B] text-white flex items-center justify-center shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}

              {activeSpaceNextNode && activeSpace.existsInProperty && readyNodes.length > 0 && (
                <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8B8C2]">
                  <span className="inline-flex items-center gap-1.5">
                    <Footprints className="w-4 h-4 text-[#ECB122]" />
                    <span>
                      {project.hotspots.length} فلش حرکت روی زمین و نشانگر درگاه اتاق متصل است
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      persistProject(
                        {
                          ...project,
                          spaces: project.spaces.map((s) =>
                            s.id === activeSpace.id ? { ...s, confirmed: true } : s
                          ),
                        },
                        true
                      )
                    }
                    className="text-[#4ADE80] font-bold hover:underline"
                  >
                    {activeSpace.confirmed ? '✓ این فضا تأیید شده است' : 'تأیید و ثبت نهایی این فضا'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. Preview & Owner Publish Gate */}
        {readyNodes.length > 0 && (
          <div className="rounded-2xl bg-[#1B1B1F] border border-white/12 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-extrabold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#ECB122]" />
                <span>بررسی نهایی پیش‌نمایش و تأیید مالک پیش از انتشار</span>
              </div>
              <p className="text-xs text-[#B8B8C2] leading-6">
                پیش از انتشار آگهی، تور را بررسی کنید، فلش‌های حرکت بین اتاق‌ها را تایید کنید و در صورت نیاز پلاک یا چهره‌ها را محو نمایید.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setViewerEditable(true);
                  setViewerInitialNodeId(readyNodes[0].node.id);
                  setViewerOpen(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Link2 className="w-4 h-4 text-[#ECB122]" />
                <span>تنظیم فلش‌ها و بازدید</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  persistProject({
                    ...project,
                    ownerPublishApproved: !project.ownerPublishApproved,
                  })
                }
                className={`min-h-[42px] px-4 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors ${
                  project.ownerPublishApproved
                    ? 'bg-[#4ADE80] text-[#0E2416]'
                    : 'bg-[#ECB122] hover:bg-[#DFA314] text-[#141416]'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {project.ownerPublishApproved
                    ? 'پیش‌نمایش تأیید شد ✓'
                    : 'تأیید نهایی پیش‌نمایش'}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* 4. Strictly Gated Supplemental Amenities Panel ("امکانات تکمیلی خانه") */}
        <div
          data-testid="step4-amenities-gate"
          className={`rounded-2xl border p-4 space-y-3 transition-colors ${
            readiness.canUnlockAmenities
              ? 'bg-[#1B1B1F] border-[#4ADE80]/40'
              : 'bg-[#141416] border-white/10 opacity-85'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {readiness.canUnlockAmenities ? (
                <Unlock className="w-4 h-4 text-[#4ADE80]" />
              ) : (
                <Lock className="w-4 h-4 text-[#ECB122]" />
              )}
              <h4 className="text-sm font-extrabold text-white">امکانات تکمیلی فضاهای خانه</h4>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                readiness.canUnlockAmenities
                  ? 'bg-[#1F3A2B] text-[#4ADE80]'
                  : 'bg-[#24242B] text-[#ECB122]'
              }`}
            >
              {readiness.canUnlockAmenities ? 'فعال و آماده ثبت' : 'قفل تا تأیید مسیر اصلی'}
            </span>
          </div>

          {!readiness.canUnlockAmenities ? (
            <div className="rounded-xl bg-[#1B1B1F] border border-white/10 p-3 text-xs text-[#D4D4DF] leading-6">
              تا زمانی که فضاهای الزامی زیر تصویربرداری و تأیید نشوند، بخش امکانات تکمیلی خانه فعال نمی‌شود:
              <ul className="list-disc list-inside mt-1 text-[#ECB122]">
                {readiness.missingWorkflowItemsFa.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {SUPPLEMENTAL_AMENITIES.map((am) => {
                const checked = (project.supplementalAmenities || []).includes(am.id);
                return (
                  <label
                    key={am.id}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs flex items-center gap-2 cursor-pointer transition-colors ${
                      checked
                        ? 'bg-[#ECB122] border-[#ECB122] text-[#141416] font-extrabold'
                        : 'bg-[#141416] border-white/15 text-[#E2E2EA] hover:border-white/30'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleAmenity(am.id)}
                      className="accent-[#141416]"
                    />
                    <span>{am.label}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* 5. Collapsible Offline ZIP & Project Management Drawer (hidden from casual flow) */}
        <div className="rounded-2xl bg-[#1B1B1F] border border-white/10 overflow-hidden">
          <button
            type="button"
            onClick={() => setExpertToolsOpen((v) => !v)}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 text-xs font-bold text-[#D4D4DF] hover:text-white"
          >
            <span>مدیریت فایل تور، خروجی و ورود آفلاین (ZIP) · {(storageBytes / (1024 * 1024)).toFixed(2)} MB</span>
            <ChevronDown
              className={`w-4 h-4 text-[#ECB122] transition-transform ${
                expertToolsOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {expertToolsOpen && (
            <div className="p-4 pt-2 border-t border-white/10 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-[11px] text-[#B8B8C2]">پروژه فعال:</label>
                  <select
                    value={project.id}
                    onChange={async (e) => {
                      const chosen = await visionDb.getProject(e.target.value);
                      if (chosen) {
                        setProject(chosen);
                        setSelectedSpaceId(chosen.spaces[0]?.id || '');
                        await refreshMetadata(chosen);
                      }
                    }}
                    className="h-10 px-3 rounded-xl bg-[#141416] border border-white/15 text-white text-xs font-bold"
                  >
                    {savedProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.title} ({getReadyNodesInProject(p).length} نقطه)
                      </option>
                    ))}
                  </select>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#E2E2EA] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeRawInZip}
                    onChange={(e) => setIncludeRawInZip(e.target.checked)}
                    className="accent-[#ECB122]"
                  />
                  <span>گنجاندن تصاویر خام دوربین داخل فایل ZIP</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleExportZip(false)}
                  disabled={exportingZip}
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Download className="w-4 h-4 text-[#ECB122]" />
                  <span>{exportingZip ? 'در حال فشرده‌سازی...' : 'خروجی بسته آفلاین (ZIP)'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExportZip(true)}
                  disabled={exportingZip}
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Archive className="w-4 h-4 text-[#B8B8C2]" />
                  <span>خروجی فقط تصاویر خام</span>
                </button>

                <label className="min-h-[42px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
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
          )}
        </div>
      </div>

      {/* Fullscreen 6-Direction Guided Camera Studio */}
      {cameraSpace && cameraNode && (
        <VisionCameraStudio
          projectId={project.id}
          space={cameraSpace}
          node={cameraNode}
          nextSpaceName={nextSpaceAfterCamera?.name}
          requiresIosPermission={capabilities.requiresIosSensorPermission}
          recaptureSectors={
            cameraTarget?.recapture ? cameraNode.coverage?.missingSectors : undefined
          }
          onClose={() => {
            setCameraTarget(null);
            refreshMetadata(project);
          }}
          onFinishAndStitch={(nId, capturedFrames, directionsSnapshot, postAction) => {
            const spId = cameraSpace.id;
            setCameraTarget(null);
            runStitchForNode(spId, nId, capturedFrames, directionsSnapshot, postAction);
          }}
        />
      )}

      {/* Fullscreen Street-View Upgraded Tour Viewer */}
      {viewerOpen && (
        <VisionTourViewer
          project={project}
          initialNodeId={viewerInitialNodeId}
          hasWebGL={capabilities.hasWebGL}
          editable={viewerEditable}
          onUpdateProject={async (next) => {
            await persistProject(next, false);
          }}
          onOpenPrivacyRedactor={(sp, nd) => {
            setViewerOpen(false);
            setPrivacyTarget({ space: sp, node: nd });
          }}
          onClose={() => setViewerOpen(false)}
          fullscreenPortal
        />
      )}

      {/* HTML5 Canvas Privacy Blur Tool */}
      {privacyTarget && (
        <PrivacyRedactorModal
          projectId={project.id}
          space={privacyTarget.space}
          node={privacyTarget.node}
          onSaved={async (nodeId, newKeys) => {
            const spId = privacyTarget.space.id;
            setPrivacyTarget(null);
            await persistProject({
              ...project,
              spaces: project.spaces.map((sp) =>
                sp.id !== spId
                  ? sp
                  : {
                      ...sp,
                      nodes: sp.nodes.map((nd) =>
                        nd.id === nodeId
                          ? {
                              ...nd,
                              panoramaBlobKey: newKeys.panoramaKey,
                              lowResPanoramaBlobKey: newKeys.lowResKey,
                              thumbnailBlobKey: newKeys.thumbKey,
                              privacyMasked: true,
                              updatedAt: new Date().toISOString(),
                            }
                          : nd
                      ),
                    }
              ),
            });
            setNotice({
              type: 'success',
              text: 'نواحی حساس با موفقیت محو و در پانورامای این نقطه ذخیره شدند.',
            });
          }}
          onClose={() => setPrivacyTarget(null)}
        />
      )}
    </section>
  );
}
