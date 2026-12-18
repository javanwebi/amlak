import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Box,
  Camera,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  Compass,
  DoorOpen,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Footprints,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type { PropertyType } from '../../types';
import {
  getSupplementalAmenitiesForPropertyType,
  toPersianDigits,
} from '../../utils/propertyLogic';
import {
  type CalibrationProfile,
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
  confirmVerifiedSpaceLinks,
  createDefaultCaptureNode,
  evaluateWorkflowReadiness,
  getPropertySpacePlan,
  getReadyNodesInProject,
  isNodeCompleteAndVerified,
  normalizeVisionProject,
  rebuildSuggestedNavigationGraph,
} from '../cv/navigationGraph';
import { syncVisionProjectToCloud } from '../storage/cloudSync';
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
import {
  SPATIAL_3D_PIPELINE_ARCHITECTURE,
  type Spatial3DStatusResponse,
  fetchSpatial3DStatus,
} from '../spatial3d/spatial3dService';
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
  complete360Nodes?: number;
  ownerPublishApproved?: boolean;
  canUnlockAmenities?: boolean;
  hotspotsCount: number;
  cloudSyncedTourId?: string;
  cloudSyncedAt?: string;
  cloudPublished?: boolean;
}

export interface BamYazdVisionStudioProps {
  propertyDraftKey: string;
  propertyType?: PropertyType;
  propertyTitle?: string;
  neighborhood?: string;
  isAuthenticated?: boolean;
  selectedAmenities?: string[];
  onToggleAmenity?: (id: string) => void;
  onStatusChange?: (summary: VisionStudioSummary) => void;
}

export function BamYazdVisionStudio({
  propertyDraftKey,
  propertyType,
  propertyTitle,
  neighborhood,
  isAuthenticated = false,
  selectedAmenities,
  onToggleAmenity,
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

  const [selectedSpaceId, setSelectedSpaceId] = useState<string>('');
  const [cameraTarget, setCameraTarget] = useState<{
    spaceId: string;
    nodeId: string;
    recapture: boolean;
  } | null>(null);

  // Viewer & Privacy Redactor modals
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerEditable, setViewerEditable] = useState(false);
  const [viewerInitialNodeId, setViewerInitialNodeId] = useState<string | undefined>(undefined);
  const [privacyTarget, setPrivacyTarget] = useState<{
    space: VisionSpace;
    node: VisionCaptureNode;
  } | null>(null);

  // Collapsed Advanced / Admin Tools Drawer
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [addSpaceOpen, setAddSpaceOpen] = useState(false);
  const [newPreset, setNewPreset] = useState<VisionSpacePreset>('bedroom');
  const [newCustomName, setNewCustomName] = useState('');
  const [includeRawInZip, setIncludeRawInZip] = useState(false);

  // Processing & Cloud Sync states
  const [stitchingNodeId, setStitchingNodeId] = useState<string | null>(null);
  const [stitchProgress, setStitchProgress] = useState<StitchProgressEvent | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [cloudProgressMsg, setCloudProgressMsg] = useState<string | null>(null);
  const [cloudMeta, setCloudMeta] = useState<{
    tourId?: string;
    syncedAt?: string;
    published?: boolean;
  }>({});
  const [exportingZip, setExportingZip] = useState(false);
  const [spatialStatus, setSpatialStatus] = useState<Spatial3DStatusResponse | null>(null);

  const supplementalList = useMemo(
    () => getSupplementalAmenitiesForPropertyType(propertyType),
    [propertyType]
  );

  const effectiveAmenities = selectedAmenities ?? project?.supplementalAmenities ?? [];

  const emitSummary = useCallback(
    (proj: VisionProject, overrideCloud?: { tourId?: string; syncedAt?: string; published?: boolean }) => {
      const r = evaluateWorkflowReadiness(proj);
      const readyList = getReadyNodesInProject(proj);
      const readySpacesCount = proj.spaces.filter(
        (s) => s.existsInProperty && s.nodes.some((n) => Boolean(n.panoramaBlobKey))
      ).length;
      const meta = overrideCloud ?? cloudMeta;

      onStatusChange?.({
        projectId: proj.id,
        status: proj.status,
        totalSpaces: proj.spaces.filter((s) => s.existsInProperty).length,
        readySpaces: readySpacesCount,
        readyNodes: readyList.length,
        complete360Nodes: r.totalComplete360Nodes,
        ownerPublishApproved: Boolean(proj.ownerPublishApproved),
        canUnlockAmenities: r.canUnlockAmenities,
        hotspotsCount: proj.hotspots.length,
        cloudSyncedTourId: meta.tourId,
        cloudSyncedAt: meta.syncedAt,
        cloudPublished: meta.published,
      });
    },
    [cloudMeta, onStatusChange]
  );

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
      emitSummary(proj);
    },
    [emitSummary]
  );

  // Initialize or adapt project when draftKey / propertyType changes
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        let proj = await visionDb.getLatestProjectByDraftKey(propertyDraftKey);
        if (!proj) {
          proj = createDefaultVisionProject({
            propertyDraftKey,
            propertyType,
            title: propertyTitle || 'تور ۳۶۰ درجه ملک',
            neighborhood,
          });
          await visionDb.saveProject(proj);
        } else if (
          propertyType &&
          proj.propertyType !== propertyType &&
          getReadyNodesInProject(proj).length === 0
        ) {
          // Brand-new project with 0 captures: safely adapt default spaces to newly selected propertyType
          const plan = getPropertySpacePlan(propertyType);
          const adaptedSpaces = plan.map((item, idx) =>
            createSpaceWithDefaultNode({
              id: item.id,
              projectId: proj!.id,
              preset: item.preset,
              name: item.name,
              orderIndex: idx,
              isMandatoryStart: Boolean(item.isMandatoryStart),
              isMandatoryWorkflow: item.isMandatoryWorkflow,
              existsInProperty: true,
            })
          );
          proj = normalizeVisionProject({
            ...proj,
            propertyType,
            activeSpaceId: adaptedSpaces[0]?.id || 'front_door',
            activeNodeId: adaptedSpaces[0]?.nodes[0]?.id,
            spaces: adaptedSpaces,
            updatedAt: new Date().toISOString(),
          });
          await visionDb.saveProject(proj);
        } else if (propertyType && !proj.propertyType) {
          proj = normalizeVisionProject({ ...proj, propertyType });
          await visionDb.saveProject(proj);
        }

        if (cancelled) return;
        const normalized = normalizeVisionProject(proj);
        setProject(normalized);
        setSelectedSpaceId(normalized.activeSpaceId || normalized.spaces[0]?.id || 'front_door');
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
  }, [propertyDraftKey, propertyType, propertyTitle, neighborhood, refreshMetadata]);

  // Lazy load honest Spatial 3D GPU availability when Advanced drawer is opened
  useEffect(() => {
    if (!advancedOpen || spatialStatus) return;
    if (
      propertyDraftKey === 'draft-guest' ||
      (propertyDraftKey.startsWith('draft-') && !project?.cloudSyncedTourId)
    ) {
      setSpatialStatus({
        available: false,
        configured: false,
        engine: 'smart_panorama',
        message:
          'سرویس پردازش سه‌بعدی GPU برای پیش‌نویس محلی فعال نیست؛ پس از ذخیره ابری در صورت پیکربندی سرور بررسی می‌شود.',
      });
      return;
    }
    let cancelled = false;
    fetchSpatial3DStatus(project?.cloudSyncedTourId || propertyDraftKey).then((res) => {
      if (!cancelled) setSpatialStatus(res);
    });
    return () => {
      cancelled = true;
    };
  }, [advancedOpen, propertyDraftKey, project?.cloudSyncedTourId, spatialStatus]);

  useEffect(() => {
    const reg = thumbRegistryRef.current;
    return () => {
      stitchJobRef.current?.cancel();
      reg.revokeAll();
    };
  }, []);

  const persistProject = useCallback(
    async (next: VisionProject, rebuildGraph = false) => {
      const normalized = normalizeVisionProject({
        ...next,
        propertyType: next.propertyType || propertyType,
      });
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
    [propertyType, refreshMetadata]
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

  // Next guided space: prioritize incomplete 360 scans or uncaptured mandatory spaces first
  const nextActionTarget = useMemo(() => {
    if (!project) return null;
    for (const sp of existingSpaces) {
      const partialNode = sp.nodes.find(
        (n) => Boolean(n.panoramaBlobKey) && !isNodeCompleteAndVerified(n)
      );
      if (partialNode) {
        return { space: sp, node: partialNode, recapture: true };
      }
      const uncapturedNode = sp.nodes.find((n) => !n.panoramaBlobKey);
      if (uncapturedNode) {
        return { space: sp, node: uncapturedNode, recapture: false };
      }
    }
    const firstSp = existingSpaces[0];
    return firstSp && firstSp.nodes[0]
      ? { space: firstSp, node: firstSp.nodes[0], recapture: false }
      : null;
  }, [project, existingSpaces]);

  const activeSpace = useMemo(() => {
    if (!project) return null;
    return (
      project.spaces.find((s) => s.id === selectedSpaceId) ||
      nextActionTarget?.space ||
      project.spaces[0] ||
      null
    );
  }, [project, selectedSpaceId, nextActionTarget]);

  const readyNodes = useMemo(
    () => (project ? getReadyNodesInProject(project) : []),
    [project]
  );

  const openCameraForNode = useCallback(
    (spaceId: string, nodeId: string, recapture = false) => {
      setSelectedSpaceId(spaceId);
      setCameraTarget({ spaceId, nodeId, recapture });
    },
    []
  );

  const addNodeToSpace = useCallback(
    async (baseProj: VisionProject, spaceId: string, autoOpenCamera = false) => {
      const targetSp = baseProj.spaces.find((s) => s.id === spaceId);
      if (!targetSp) return;
      const nextIndex = targetSp.nodes.length;
      const newNode = createDefaultCaptureNode({
        id: `${spaceId}_node_${nextIndex + 1}_${Date.now().toString(36).slice(-3)}`,
        projectId: baseProj.id,
        spaceId,
        name: `نقطه ${toPersianDigits(nextIndex + 1)}`,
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

  const runStitchForNode = useCallback(
    async (
      spaceId: string,
      nodeId: string,
      providedFrames?: VisionFrameRecord[],
      directionsSnapshot?: Record<CaptureDirection, DirectionSlotState>,
      postAction?: NodePostCaptureAction,
      calibration?: CalibrationProfile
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
          text: 'برای دوخت پانورامای این نقطه حداقل ۲ تصویر باکیفیت لازم است.',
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
        stageLabelFa: `در حال دوخت ۳۶۰° «${targetSpace.name}»...`,
        percent: 3,
      });

      const job = runPanoramaStitchJob({
        frames: framesWithBlobs,
        outputWidth: capabilities.recommendedOutputWidth,
        outputHeight: capabilities.recommendedOutputHeight,
        lensK1: calibration?.k1,
        lensK2: calibration?.k2,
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

        const qualityStatus = result.diagnostics.qualityStatus;
        const isVerifiedComplete = result.coverage.isComplete360 && qualityStatus !== 'invalid' && qualityStatus !== 'partial';
        const nextNodeStatus = isVerifiedComplete
          ? ('ready_360' as const)
          : qualityStatus === 'invalid'
          ? ('needs_recapture' as const)
          : ('ready_partial' as const);

        const nextSpaces: VisionSpace[] = project.spaces.map((sp) => {
          if (sp.id !== spaceId) return sp;
          const nextNodes = sp.nodes.map((nd) =>
            nd.id === nodeId
              ? {
                  ...nd,
                  status: nextNodeStatus,
                  directions: directionsSnapshot || nd.directions,
                  panoramaBlobKey: panoKey,
                  lowResPanoramaBlobKey: lowResKey,
                  thumbnailBlobKey: thumbKey,
                  coverage: result.coverage,
                  stitchDiagnostics: result.diagnostics,
                  confirmed: isVerifiedComplete,
                  updatedAt: now,
                }
              : nd
          );

          // Strict gating: NEVER mark a space confirmed if the stitch is invalid or incomplete!
          const spaceHasComplete = nextNodes.some((n) => isNodeCompleteAndVerified(n));
          const shouldConfirmSpace =
            spaceHasComplete &&
            (sp.confirmed || postAction === 'complete_space' || postAction === 'next_space');

          return {
            ...sp,
            nodes: nextNodes,
            confirmed: Boolean(shouldConfirmSpace),
            updatedAt: now,
          };
        });

        const updatedProj = await persistProject(
          {
            ...project,
            calibrationProfile: calibration || project.calibrationProfile,
            status: 'ready',
            ownerPublishApproved: false,
            spaces: nextSpaces,
          },
          true
        );

        const topIssue = result.diagnostics.qualityIssuesFa?.[0];
        setNotice({
          type: isVerifiedComplete ? 'success' : qualityStatus === 'invalid' ? 'error' : 'info',
          text: isVerifiedComplete
            ? `«${targetSpace.name}» با پوشش ۳۶۰° کامل (${toPersianDigits(result.coverage.coveragePercent)}٪) دوخته و تأیید شد.`
            : qualityStatus === 'invalid'
            ? `خروجی «${targetSpace.name}» به دلیل هم‌پوشانی ناکافی تأیید نشد: ${topIssue || 'لطفاً دوباره اسکن کنید.'}`
            : `«${targetSpace.name}» با پوشش ${toPersianDigits(result.coverage.coveragePercent)}٪ ذخیره شد اما هنوز کامل نیست؛ ${topIssue || 'لطفاً زوایای خالی را تکمیل کنید.'}`,
        });

        if (postAction === 'continue_same_space') {
          await addNodeToSpace(updatedProj, spaceId, true);
        } else if (postAction === 'next_space' && isVerifiedComplete) {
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

  // Confirm verified complete nodes, verify connecting arrows, and sync to cloud
  const handleApproveAndSync = async () => {
    if (!project || syncingCloud) return;

    const completeNodesCount = readyNodes.filter((item) => isNodeCompleteAndVerified(item.node)).length;
    if (completeNodesCount === 0) {
      setNotice({
        type: 'error',
        text: 'حداقل یک فضای دارای پوشش ۳۶۰° کامل لازم است. ابتدا زوایای ناقص را تکمیل کنید.',
      });
      return;
    }

    // Confirm spaces that have verified 360 scans and verify connecting hotspots
    const updatedSpaces = project.spaces.map((sp) => {
      const hasComplete = sp.nodes.some((n) => isNodeCompleteAndVerified(n));
      return {
        ...sp,
        confirmed: hasComplete,
        nodes: sp.nodes.map((nd) => ({
          ...nd,
          confirmed: isNodeCompleteAndVerified(nd),
        })),
      };
    });

    const verifiedHotspots = confirmVerifiedSpaceLinks({
      ...project,
      spaces: updatedSpaces,
    });

    const approvedProject = await persistProject(
      {
        ...project,
        spaces: updatedSpaces,
        hotspots: verifiedHotspots,
        ownerPublishApproved: true,
        status: 'ready',
      },
      false
    );

    const nextReadiness = evaluateWorkflowReadiness(approvedProject);
    if (!nextReadiness.canUnlockAmenities) {
      setNotice({
        type: 'info',
        text: `فضاهای کامل ذخیره شدند، اما برای تأیید نهایی تور باید موارد الزامی تکمیل شوند: ${nextReadiness.missingWorkflowItemsFa[0] || ''}`,
      });
      return;
    }

    if (!isAuthenticated) {
      setNotice({
        type: 'success',
        text: 'تور شما در مرورگر ذخیره و تأیید شد. برای ذخیره ابری و انتشار روی آگهی، در حساب کاربری خود وارد شوید.',
      });
      return;
    }

    setSyncingCloud(true);
    setCloudProgressMsg('در حال آماده‌سازی تصاویر پانوراما برای ارسال ابری...');
    try {
      const result = await syncVisionProjectToCloud({
        project: approvedProject,
        targetPropertyId: propertyDraftKey,
        publishIfValid: nextReadiness.canUnlockAmenities,
        onProgress: (msg) => setCloudProgressMsg(msg),
      });

      const nextMeta = {
        tourId: result.tour.propertyId,
        syncedAt: new Date().toISOString(),
        published: result.publishedOnServer,
      };
      setCloudMeta(nextMeta);
      emitSummary(approvedProject, nextMeta);

      setNotice({
        type: 'success',
        text: result.publishedOnServer
          ? `تور ۳۶۰° با ${toPersianDigits(result.uploadedSceneCount)} صحنه تأیید و در سرور ذخیره شد (پس از ثبت ملک به آگهی متصل می‌شود).`
          : 'تور ۳۶۰° به‌صورت پیش‌نویس در سرور ذخیره شد.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error
            ? `ذخیره محلی انجام شد اما همگام‌سازی ابری ناموفق بود: ${err.message}`
            : 'خطا در همگام‌سازی ابری تور.',
      });
    } finally {
      setSyncingCloud(false);
      setCloudProgressMsg(null);
    }
  };

  const handleToggleSpaceExists = async (spaceId: string, exists: boolean) => {
    if (!project) return;
    await persistProject(
      {
        ...project,
        ownerPublishApproved: false,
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
          ownerPublishApproved: false,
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
        ownerPublishApproved: false,
        spaces: project.spaces.map((s) => (s.id === spaceId ? { ...s, nodes: remaining } : s)),
        hotspots: project.hotspots.filter(
          (h) => h.sourceNodeId !== nodeId && h.targetNodeId !== nodeId
        ),
      },
      true
    );
    setNotice({ type: 'info', text: 'نقطه تصویربرداری حذف و مسیرهای تور به‌روزرسانی شد.' });
  };

  const handleAddCustomSpace = async () => {
    if (!project) return;
    const baseLabel = SPACE_PRESET_LABELS[newPreset];
    const sameCount = project.spaces.filter((s) => s.preset === newPreset).length;
    const name =
      newCustomName.trim() ||
      (sameCount > 0 ? `${baseLabel} ${toPersianDigits(sameCount + 1)}` : baseLabel);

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

  const handleToggleAmenityClick = async (amenityId: string) => {
    if (!readiness?.canUnlockAmenities) return;
    if (onToggleAmenity) {
      onToggleAmenity(amenityId);
      return;
    }
    if (!project) return;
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
      text: 'ساخت تور به زمان دیگری موکول شد؛ اطلاعات واردشده شما کاملاً محفوظ است.',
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
        text: rawOnly ? 'آرشیو تصاویر خام (ZIP) دانلود شد.' : 'بسته آفلاین تور ۳۶۰° (ZIP) دانلود شد.',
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
        text: `پروژه «${imported.title}» با ${toPersianDigits(imported.spaces.length)} فضا وارد شد.`,
      });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'فایل ZIP انتخاب‌شده معتبر نیست.',
      });
    }
  };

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
  const hasAnyReadyNodes = readyNodes.length > 0;
  const startOrContinueLabel = !hasAnyReadyNodes
    ? 'شروع اسکن ملک'
    : nextActionTarget?.recapture
    ? `ادامه اسکن (${nextActionTarget.space.name})`
    : 'ادامه اسکن';

  return (
    <section
      dir="rtl"
      data-testid="bamyazd-vision-studio"
      data-stitching={stitchingNodeId || ''}
      data-workflow-stage={readiness.recommendedStage}
      data-amenities-unlocked={readiness.canUnlockAmenities ? 'true' : 'false'}
      className="rounded-2xl bg-[#141416] text-white border border-white/12 overflow-hidden shadow-2xl pb-[env(safe-area-inset-bottom)]"
    >
      {/* Header */}
      <header className="p-4 sm:p-5 bg-[#1B1B1F] border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#ECB122] text-[#141416] flex items-center justify-center shrink-0">
            <Compass className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-white">
                اسکن ۳۶۰ درجه ملک
              </h3>
              {project.status === 'deferred' && (
                <span className="px-2 py-0.5 rounded-lg bg-[#24242B] border border-[#ECB122]/40 text-[#ECB122] text-[11px] font-bold">
                  موکول به بعد
                </span>
              )}
              {cloudMeta.tourId && (
                <span className="px-2 py-0.5 rounded-lg bg-[#1F3A2B] border border-[#4ADE80]/40 text-[#4ADE80] text-[11px] font-bold inline-flex items-center gap-1">
                  <Cloud className="w-3 h-3" />
                  ذخیره ابری آماده
                </span>
              )}
            </div>
            <p className="text-xs text-[#C4C4CE] mt-1 leading-6">
              با دوربین گوشی از {existingSpaces[0]?.name || 'درب ورودی'} شروع کنید و به ترتیب بخش‌های ملک را اسکن کنید.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDeferTour}
          className="min-h-[44px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] border border-white/12 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
        >
          <Clock className="w-4 h-4 text-[#ECB122]" />
          <span>بعداً ثبت می‌کنم</span>
        </button>
      </header>

      <div className="p-3.5 sm:p-6 space-y-4">
        {capabilities.warnings.length > 0 && (
          <div className="rounded-xl bg-[#24242B] border border-[#ECB122]/35 p-3 flex items-start gap-2 text-xs text-[#E5E5EE]">
            <AlertTriangle className="w-4 h-4 text-[#ECB122] shrink-0 mt-0.5" />
            <span>{capabilities.warnings[0]}</span>
          </div>
        )}

        {notice && (
          <div
            className={`rounded-xl p-3 text-xs font-bold flex items-center justify-between gap-2.5 border ${
              notice.type === 'error'
                ? 'bg-[#9E2A2B]/30 border-[#F87171]/45 text-white'
                : notice.type === 'success'
                ? 'bg-[#1F3A2B] border-[#4ADE80]/45 text-white'
                : 'bg-[#24242B] border-[#ECB122]/40 text-white'
            }`}
          >
            <span className="leading-5">{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="بستن پیام"
              className="text-[#C4C4CE] hover:text-white px-2 min-h-[32px]"
            >
              ×
            </button>
          </div>
        )}

        {/* Active Web Worker Stitch or Cloud Sync Progress */}
        {stitchingNodeId && stitchProgress && (
          <div className="rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/55 p-4 space-y-2.5">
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
                className="min-h-[36px] px-3 rounded-lg bg-[#9E2A2B] text-white text-xs font-bold"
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

        {syncingCloud && cloudProgressMsg && (
          <div className="rounded-2xl bg-[#1B1B1F] border border-[#4ADE80]/45 p-3.5 flex items-center gap-2.5 text-xs font-bold text-white">
            <RefreshCw className="w-4 h-4 text-[#4ADE80] animate-spin shrink-0" />
            <span>{cloudProgressMsg}</span>
          </div>
        )}

        {/* 1. Primary Homeowner Guided Action Card (Mobile-first 4-action flow) */}
        <div className="rounded-2xl bg-gradient-to-l from-[#24242B] to-[#1B1B1F] border border-[#ECB122]/45 p-4 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-[11px] font-bold text-[#ECB122]">
                {!hasAnyReadyNodes
                  ? 'گام اول اسکن'
                  : readiness.canUnlockAmenities
                  ? 'آماده بازبینی و ذخیره نهایی'
                  : nextActionTarget?.recapture
                  ? 'تکمیل زاویه‌های جامانده'
                  : 'گام بعدی مسیر'}
              </div>
              <h4 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2">
                {nextActionTarget && <RoomPresetIcon preset={nextActionTarget.space.preset} />}
                <span>
                  {!hasAnyReadyNodes
                    ? `شروع از «${existingSpaces[0]?.name || 'درب ورودی'}»`
                    : nextActionTarget?.recapture
                    ? `تکمیل زوایای ناقص «${nextActionTarget.space.name}»`
                    : readiness.canUnlockAmenities
                    ? 'بررسی تور و تأیید نهایی مالک'
                    : `اسکن «${nextActionTarget?.space.name || 'بخش بعدی'}»`}
                </span>
              </h4>
              <p className="text-xs text-[#C4C4CE] leading-6">
                {!hasAnyReadyNodes
                  ? 'در مرکز فضا بایستید و دوربین را به آرامی به سمت دایره‌های طلایی (دور تا دور، بالا، پایین، سقف و کف) بچرخانید تا خودکار ثبت شوند.'
                  : `${toPersianDigits(readiness.totalComplete360Nodes)} از ${toPersianDigits(
                      existingSpaces.length
                    )} فضا با پوشش ۳۶۰° کامل و تأییدشده آماده است.`}
              </p>
            </div>
          </div>

          {/* The 4 Clear Primary Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {nextActionTarget && (
              <button
                type="button"
                onClick={() =>
                  openCameraForNode(
                    nextActionTarget.space.id,
                    nextActionTarget.node.id,
                    nextActionTarget.recapture
                  )
                }
                className="min-h-[48px] px-4 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>{startOrContinueLabel}</span>
              </button>
            )}

            {hasAnyReadyNodes && (
              <button
                type="button"
                onClick={() => {
                  setViewerEditable(false);
                  setViewerInitialNodeId(readyNodes[0].node.id);
                  setViewerOpen(true);
                }}
                className="min-h-[48px] px-4 rounded-xl bg-[#24242B] hover:bg-[#32323B] border border-white/15 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <Eye className="w-4 h-4 text-[#ECB122] shrink-0" />
                <span>بررسی نتیجه</span>
              </button>
            )}

            {hasAnyReadyNodes && (
              <button
                type="button"
                onClick={handleApproveAndSync}
                disabled={syncingCloud}
                className={`min-h-[48px] px-4 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 ${
                  project.ownerPublishApproved && cloudMeta.tourId
                    ? 'bg-[#4ADE80] text-[#0E2416]'
                    : 'bg-[#1F3A2B] hover:bg-[#274B37] border border-[#4ADE80]/45 text-[#4ADE80]'
                }`}
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {syncingCloud
                    ? 'در حال ذخیره...'
                    : project.ownerPublishApproved && cloudMeta.tourId
                    ? 'تأیید و ذخیره شد ✓'
                    : 'تأیید و ذخیره'}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* 2. Simple Clean Horizontal Spaces Strip + Selected Space Summary */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs sm:text-sm font-extrabold text-white">
              بخش‌های ملک ({toPersianDigits(existingSpaces.length)} بخش)
            </h4>
            <span className="text-[11px] text-[#C4C4CE]">
              برای اسکن هر بخش آن را انتخاب کنید
            </span>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar">
            {[...project.spaces]
              .sort((a, b) => a.orderIndex - b.orderIndex)
              .map((sp, idx) => {
                const isSelected = activeSpace?.id === sp.id;
                const hasComplete = sp.nodes.some((n) => isNodeCompleteAndVerified(n));
                const hasPartial = !hasComplete && sp.nodes.some((n) => Boolean(n.panoramaBlobKey));
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => setSelectedSpaceId(sp.id)}
                    className={`min-h-[44px] px-3.5 rounded-xl border text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                      !sp.existsInProperty
                        ? 'bg-[#141416] border-white/10 text-[#8B8B98] opacity-65'
                        : isSelected
                        ? 'bg-[#ECB122] border-[#ECB122] text-[#141416]'
                        : hasComplete
                        ? 'bg-[#1F3A2B]/80 border-[#4ADE80]/45 text-white'
                        : hasPartial
                        ? 'bg-[#2C2414] border-[#ECB122]/45 text-[#FBE192]'
                        : 'bg-[#1B1B1F] border-white/15 text-[#E0E0EA] hover:border-white/30'
                    }`}
                  >
                    <RoomPresetIcon preset={sp.preset} />
                    <span>
                      {toPersianDigits(idx + 1)}. {sp.name}
                    </span>
                    {sp.existsInProperty && hasComplete && (
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-[#141416]' : 'text-[#4ADE80]'
                        }`}
                      />
                    )}
                    {sp.existsInProperty && hasPartial && (
                      <AlertTriangle
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? 'text-[#141416]' : 'text-[#ECB122]'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
          </div>

          {activeSpace && (
            <div className="rounded-2xl bg-[#1B1B1F] border border-white/12 p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#24242B] text-[#ECB122] flex items-center justify-center shrink-0">
                    <RoomPresetIcon preset={activeSpace.preset} />
                  </div>
                  <div className="min-w-0">
                    <h5 className="text-sm font-extrabold text-white truncate">{activeSpace.name}</h5>
                    <p className="text-[11px] text-[#C4C4CE]">
                      {!activeSpace.existsInProperty
                        ? 'این بخش برای این ملک غیرفعال شده است'
                        : activeSpaceNodes.some((n) => isNodeCompleteAndVerified(n))
                        ? 'اسکن ۳۶۰° کامل و آماده نمایش'
                        : activeSpaceNodes.some((n) => Boolean(n.panoramaBlobKey))
                        ? 'اسکن ناقص — لطفاً زوایای خالی را تکمیل کنید'
                        : 'هنوز تصویربرداری نشده'}
                    </p>
                  </div>
                </div>

                {!activeSpace.isMandatoryStart && activeSpace.preset !== 'living_room' && (
                  <button
                    type="button"
                    onClick={() =>
                      handleToggleSpaceExists(activeSpace.id, !activeSpace.existsInProperty)
                    }
                    className="min-h-[40px] px-3 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <EyeOff className="w-3.5 h-3.5 text-[#ECB122]" />
                    <span>
                      {activeSpace.existsInProperty ? 'این فضا در ملک نیست' : 'بازگرداندن فضا'}
                    </span>
                  </button>
                )}
              </div>

              {activeSpace.existsInProperty && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {activeSpaceNodes.map((nd) => {
                    const cov = nd.coverage;
                    const complete360 = isNodeCompleteAndVerified(nd);
                    const fCount = nodeFrameCounts[nd.id] || 0;
                    return (
                      <article
                        key={nd.id}
                        className="rounded-xl bg-[#141416] border border-white/10 p-3 space-y-2.5"
                      >
                        <div className="flex items-start gap-3">
                          <div className="w-16 h-12 rounded-lg bg-[#1B1B1F] border border-white/10 overflow-hidden shrink-0 flex items-center justify-center">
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
                                {activeSpaceNodes.length > 1 ? nd.name : activeSpace.name}
                              </span>
                              {complete360 ? (
                                <span className="px-2 py-0.5 rounded bg-[#1F3A2B] text-[#4ADE80] text-[10px] font-bold shrink-0">
                                  ۳۶۰° تأییدشده
                                </span>
                              ) : nd.stitchDiagnostics?.qualityStatus === 'invalid' || nd.status === 'needs_recapture' ? (
                                <span className="px-2 py-0.5 rounded bg-[#9E2A2B]/40 text-[#FCA5A5] text-[10px] font-bold shrink-0">
                                  نامعتبر — اسکن مجدد
                                </span>
                              ) : cov ? (
                                <span className="px-2 py-0.5 rounded bg-[#2C2414] text-[#ECB122] text-[10px] font-bold shrink-0">
                                  ناقص
                                </span>
                              ) : null}
                            </div>
                            <div className="text-[11px] text-[#B8B8C2] mt-1">
                              {cov
                                ? complete360
                                  ? `پوشش کامل (${toPersianDigits(cov.coveragePercent)}٪) · هم‌ترازی ${toPersianDigits(
                                      nd.stitchDiagnostics?.alignedFramesCount ?? nd.stitchDiagnostics?.frameCount ?? 0
                                    )} فریم`
                                  : `پوشش ${toPersianDigits(cov.coveragePercent)}٪ · ${
                                      nd.stitchDiagnostics?.qualityIssuesFa?.[0] || 'نیاز به تکمیل زاویه'
                                    }`
                                : `${toPersianDigits(fCount)} تصویر ثبت‌شده`}
                            </div>
                          </div>
                        </div>

                        {!complete360 && cov && (cov.missingSectors.length > 0 || (nd.stitchDiagnostics?.qualityIssuesFa?.length ?? 0) > 0) && (
                          <div className="rounded-lg bg-[#1B1B1F] border border-[#ECB122]/35 p-2 text-[11px] flex items-center justify-between gap-2">
                            <span className="text-[#ECB122] truncate">
                              {nd.stitchDiagnostics?.qualityIssuesFa?.[0] ||
                                `جاافتاده: ${cov.missingSectors
                                  .slice(0, 2)
                                  .map((m) => m.labelFa)
                                  .join('، ')}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => openCameraForNode(activeSpace.id, nd.id, true)}
                              className="min-h-[34px] px-2.5 rounded bg-[#ECB122] text-[#141416] font-extrabold shrink-0"
                            >
                              تکمیل زوایا
                            </button>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/10">
                          <button
                            type="button"
                            onClick={() => openCameraForNode(activeSpace.id, nd.id, false)}
                            className="min-h-[42px] flex-1 px-3 rounded-lg bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>{nd.panoramaBlobKey ? 'اسکن مجدد' : 'شروع دوربین'}</span>
                          </button>

                          {fCount >= 2 && !nd.panoramaBlobKey && (
                            <button
                              type="button"
                              onClick={() => runStitchForNode(activeSpace.id, nd.id)}
                              className="min-h-[42px] px-3 rounded-lg bg-[#24242B] text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <RefreshCw className="w-3.5 h-3.5 text-[#ECB122]" />
                              <span>دوخت</span>
                            </button>
                          )}

                          {nd.panoramaBlobKey && (
                            <button
                              type="button"
                              onClick={() => setPrivacyTarget({ space: activeSpace, node: nd })}
                              aria-label={`محو اطلاعات ${nd.name}`}
                              className="min-h-[42px] px-2.5 rounded-lg bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1"
                            >
                              <Shield className="w-3.5 h-3.5 text-[#ECB122]" />
                              <span>محو چهره</span>
                            </button>
                          )}

                          {(nd.panoramaBlobKey || activeSpaceNodes.length > 1) && (
                            <button
                              type="button"
                              onClick={() => handleDeleteNode(activeSpace.id, nd.id)}
                              aria-label={`حذف ${nd.name}`}
                              className="w-10 h-10 rounded-lg bg-[#24242B] hover:bg-[#9E2A2B] text-white flex items-center justify-center shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 3. Gated Supplemental Amenities (Synced directly to Property draft.amenities) */}
        <div
          data-testid="step4-amenities-gate"
          className={`rounded-2xl border p-4 space-y-3 transition-colors ${
            readiness.canUnlockAmenities
              ? 'bg-[#1B1B1F] border-[#4ADE80]/40'
              : 'bg-[#141416] border-white/10'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {readiness.canUnlockAmenities ? (
                <Unlock className="w-4 h-4 text-[#4ADE80]" />
              ) : (
                <Lock className="w-4 h-4 text-[#ECB122]" />
              )}
              <h4 className="text-xs sm:text-sm font-extrabold text-white">
                تکمیل جزئیات فضاها (همگام با مشخصات آگهی)
              </h4>
            </div>
            <span
              className={`px-2.5 py-0.5 rounded-lg text-[11px] font-bold ${
                readiness.canUnlockAmenities
                  ? 'bg-[#1F3A2B] text-[#4ADE80]'
                  : 'bg-[#24242B] text-[#ECB122]'
              }`}
            >
              {readiness.canUnlockAmenities ? 'فعال' : 'قفل تا تکمیل مسیر اصلی'}
            </span>
          </div>

          {!readiness.canUnlockAmenities ? (
            <div className="rounded-xl bg-[#1B1B1F] border border-white/10 p-3 text-xs text-[#D4D4DF] leading-6">
              پس از تکمیل اسکن ۳۶۰° و تأیید بخش‌های الزامی زیر، این بخش باز می‌شود و مستقیماً روی صفحه آگهی ثبت می‌گردد:
              <ul className="list-disc list-inside mt-1 text-[#ECB122]">
                {readiness.missingWorkflowItemsFa.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {supplementalList.map((am) => {
                const checked = effectiveAmenities.includes(am.id);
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
                      onChange={() => handleToggleAmenityClick(am.id)}
                      className="accent-[#141416]"
                    />
                    <span>{am.label}</span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* 4. Collapsed Advanced / Admin Tools Panel (Hidden from casual homeowner flow) */}
        <div className="rounded-2xl bg-[#1B1B1F] border border-white/10 overflow-hidden">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-2 text-xs font-bold text-[#D4D4DF] hover:text-white"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#ECB122]" />
              <span>ابزارهای پیشرفته / مدیریت (فلش‌ها، نقاط بیشتر، خروجی ZIP و جزئیات فنی)</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-[#ECB122] transition-transform ${
                advancedOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {advancedOpen && (
            <div className="p-4 pt-3 border-t border-white/10 space-y-4">
              {/* Advanced Space / Node & Hotspot Controls */}
              <div className="flex flex-wrap items-center gap-2">
                {hasAnyReadyNodes && (
                  <button
                    type="button"
                    onClick={() => {
                      setViewerEditable(true);
                      setViewerInitialNodeId(readyNodes[0].node.id);
                      setViewerOpen(true);
                    }}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Edit3 className="w-4 h-4 text-[#ECB122]" />
                    <span>مدیریت نقاط و فلش‌ها ({toPersianDigits(project.hotspots.length)})</span>
                  </button>
                )}

                {activeSpace && activeSpace.existsInProperty && (
                  <button
                    type="button"
                    onClick={() => addNodeToSpace(project, activeSpace.id, true)}
                    className="min-h-[42px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-[#ECB122] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>افزودن نقطه ۱-۲ متر جلوتر در {activeSpace.name}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setAddSpaceOpen((v) => !v)}
                  className="min-h-[42px] px-3.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4 text-[#ECB122]" />
                  <span>افزودن فضای جدید</span>
                </button>
              </div>

              {addSpaceOpen && (
                <div className="rounded-xl bg-[#141416] border border-white/12 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                  <select
                    value={newPreset}
                    onChange={(e) => setNewPreset(e.target.value as VisionSpacePreset)}
                    aria-label="نوع فضای جدید"
                    className="sm:col-span-4 h-11 px-3 rounded-xl bg-[#1B1B1F] border border-white/15 text-white text-xs font-bold"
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
                    className="sm:col-span-5 h-11 px-3 rounded-xl bg-[#1B1B1F] border border-white/15 text-white text-xs"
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

              {/* Technical Diagnostics & Spatial 3D Honest Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-[#141416] border border-white/10 p-3 space-y-1.5">
                  <div className="font-bold text-[#ECB122] flex items-center gap-1.5">
                    <Footprints className="w-4 h-4" />
                    <span>جزئیات فنی و حافظه محلی</span>
                  </div>
                  <div className="text-[#C4C4CE] leading-6">
                    نقاط آماده: {toPersianDigits(readyNodes.length)} · پوشش ۳۶۰° کامل:{' '}
                    {toPersianDigits(readiness.totalComplete360Nodes)} · فضای اشغال‌شده:{' '}
                    {(storageBytes / (1024 * 1024)).toFixed(2)} MB
                  </div>
                  {project.calibrationProfile && (
                    <div className="text-[11px] text-[#9A9AA8]">
                      کالیبراسیون لنز: {project.calibrationProfile.lensKind} · HFOV{' '}
                      {toPersianDigits(project.calibrationProfile.hfovDeg)}°
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-[#141416] border border-white/10 p-3 space-y-1.5">
                  <div className="font-bold text-[#ECB122] flex items-center gap-1.5">
                    <Box className="w-4 h-4" />
                    <span>معماری سه‌بعدی واقعی (COLMAP + 3D Gaussian Splatting)</span>
                  </div>
                  <div className="text-[#C4C4CE] leading-6 text-[11px]">
                    {spatialStatus
                      ? spatialStatus.available
                        ? 'سرور GPU بازسازی سه‌بعدی متصل است.'
                        : spatialStatus.message
                      : 'در حال بررسی وضعیت موتور سه‌بعدی...'}
                  </div>
                  <div className="text-[10px] text-[#9A9AA8] leading-5 pt-1 border-t border-white/10">
                    {SPATIAL_3D_PIPELINE_ARCHITECTURE.limitations.vercelServerlessFa}
                  </div>
                </div>
              </div>

              {/* Project Switcher & Offline ZIP */}
              <div className="pt-2 border-t border-white/10 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] text-[#B8B8C2]">پروژه ذخیره‌شده:</label>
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
                          {p.title} ({toPersianDigits(getReadyNodesInProject(p).length)} نقطه)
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
                    <span>گنجاندن تصاویر خام داخل فایل ZIP</span>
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
                    <span>خروجی تصاویر خام</span>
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
          onFinishAndStitch={(
            nId,
            capturedFrames,
            directionsSnapshot,
            postAction,
            calibration
          ) => {
            const spId = cameraSpace.id;
            setCameraTarget(null);
            runStitchForNode(
              spId,
              nId,
              capturedFrames,
              directionsSnapshot,
              postAction,
              calibration
            );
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
          propertyId={cloudMeta.tourId || propertyDraftKey}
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
