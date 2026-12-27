import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Download,
  Edit3,
  Eye,
  Footprints,
  Lock,
  Loader2,
  Plus,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PropertyType } from '../../types';
import { toPersianDigits } from '../../utils/propertyLogic';
import {
  type CalibrationProfile,
  CAPTURE_DIRECTIONS_META,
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
  attachBidirectionalWalkEdge,
  confirmVerifiedSpaceLinks,
  createDefaultCaptureNode,
  evaluateWorkflowReadiness,
  getPropertySpacePlan,
  getReadyNodesInProject,
  isNodeCompleteAndVerified,
  normalizeVisionProject,
  suggestExtraViewpointsForSpace,
} from '../cv/navigationGraph';
import {
  formatStorageBytesFa,
  getMobileRuntimeProfile,
  getStorageQuotaSnapshot,
  type StorageQuotaSnapshot,
} from '../mobilePerfManager';
import { syncVisionProjectToCloud } from '../storage/cloudSync';
import {
  ObjectUrlRegistry,
  createDefaultVisionProject,
  createSpaceWithDefaultNode,
  visionDb,
} from '../storage/indexedDbStore';
import { exportVisionZipBundle, importVisionZipBundle } from '../storage/zipArchive';
import { type RunningStitchJob, runPanoramaStitchJob } from '../workers/stitchClient';
import { PrivacyRedactorModal } from './PrivacyRedactorModal';
import {
  type SmartWalkCaptureFinishMode,
  SmartWalkCameraStudio,
} from './SmartWalkCameraStudio';
import { RoomPresetIcon, VisionTourViewer } from './VisionTourViewer';
const OneTakeTourStudio = lazy(() => import('./OneTakeTourStudio').then(m=>({default:m.OneTakeTourStudio})));

export interface VisionStudioSummary {
  projectId: string;
  tourEnabled: boolean;
  mandatoryReady: boolean;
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
  localWalkthrough?: { rooms: number; frames: number; stations?: number };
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

const TOUR_ENABLED_STORAGE_PREFIX = 'bamyazd_smartwalk_enabled_';

const LINEAR_STAGES = [
  { key: 'start', label: 'شروع' },
  { key: 'entrance', label: 'ورودی' },
  { key: 'walk', label: 'ادامه خانه' },
  { key: 'confirm', label: 'تأیید فضاها' },
  { key: 'preview', label: 'پیش‌نمایش' },
] as const;

export function BamYazdVisionStudio({
  propertyDraftKey,
  propertyType,
  propertyTitle,
  neighborhood,
  isAuthenticated = false,
  onStatusChange,
}: BamYazdVisionStudioProps) {
  const capabilities = useMemo(() => detectDeviceCapabilities(), []);
  const perfProfile = useMemo(() => getMobileRuntimeProfile(), []);
  const thumbRegistryRef = useRef<ObjectUrlRegistry>(new ObjectUrlRegistry());
  const stitchJobRef = useRef<RunningStitchJob | null>(null);
  const cloudSyncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingWalkEdgeRef = useRef<{
    sourceSpaceId: string;
    sourceNodeId: string;
    sourceLabelFa: string;
    forwardYawDeg: number;
    transitionVideoBlobKey?: string;
    transitionDurationSec?: number;
  } | null>(null);

  const [tourEnabled, setTourEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(`${TOUR_ENABLED_STORAGE_PREFIX}${propertyDraftKey}`) === '1';
    } catch {
      return false;
    }
  });

  const [project, setProject] = useState<VisionProject | null>(null);
  const [storageBytes, setStorageBytes] = useState(0);
  const [quotaSnapshot, setQuotaSnapshot] = useState<StorageQuotaSnapshot | null>(null);
  const [nodeThumbUrls, setNodeThumbUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{
    type: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);

  const [cameraTarget, setCameraTarget] = useState<{
    spaceId: string;
    nodeId: string;
    focusDirections?: CaptureDirection[];
    nextDestinationLabel?: string;
  } | null>(null);

  const [oneTakeOpen,setOneTakeOpen]=useState(false);
  const [localWalkthrough,setLocalWalkthrough]=useState<{rooms:number;frames:number;stations?:number}|undefined>();
  const localWalkthroughRef=useRef<{rooms:number;frames:number;stations?:number}|undefined>(undefined);
  const [legacyOpen,setLegacyOpen]=useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerEditable, setViewerEditable] = useState(false);
  const [viewerInitialNodeId, setViewerInitialNodeId] = useState<string | undefined>(undefined);
  const [privacyTarget, setPrivacyTarget] = useState<{
    space: VisionSpace;
    node: VisionCaptureNode;
  } | null>(null);

  // Single collapsed optional tools drawer
  const [optionalOpen, setOptionalOpen] = useState(false);
  const [addSpaceOpen, setAddSpaceOpen] = useState(false);
  const [newPreset, setNewPreset] = useState<VisionSpacePreset>('bedroom');
  const [newCustomName, setNewCustomName] = useState('');
  const [includeRawInZip, setIncludeRawInZip] = useState(false);

  // Processing / Sync states
  const [stitchingNodeId, setStitchingNodeId] = useState<string | null>(null);
  const [stitchProgress, setStitchProgress] = useState<StitchProgressEvent | null>(null);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const authenticatedRef=useRef(isAuthenticated);
  authenticatedRef.current=isAuthenticated;
  const [exportingZip, setExportingZip] = useState(false);
  const [cloudMeta, setCloudMeta] = useState<{
    tourId?: string;
    syncedAt?: string;
    published?: boolean;
  }>({});
  const cloudMetaRef = useRef(cloudMeta);
  const onStatusChangeRef = useRef(onStatusChange);
  const tourEnabledRef = useRef(tourEnabled);

  useEffect(() => {
    cloudMetaRef.current = cloudMeta;
  }, [cloudMeta]);
  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);
  useEffect(() => {
    tourEnabledRef.current = tourEnabled;
  }, [tourEnabled]);

  const emitSummary = useCallback(
    (
      proj: VisionProject,
      enabled: boolean,
      overrideCloud?: { tourId?: string; syncedAt?: string; published?: boolean }
    ) => {
      const r = evaluateWorkflowReadiness(proj);
      const readyList = getReadyNodesInProject(proj);
      const readySpacesCount = proj.spaces.filter(
        (s) => s.existsInProperty && s.nodes.some((n) => Boolean(n.panoramaBlobKey))
      ).length;
      const meta = overrideCloud ?? cloudMetaRef.current;
      const entranceSpace =
        proj.spaces.find((s) => s.isMandatoryStart && s.existsInProperty) ||
        proj.spaces.find((s) => s.existsInProperty);
      const entranceReady = Boolean(entranceSpace?.nodes.some((n) => Boolean(n.panoramaBlobKey)));
      const mandatoryReady = Boolean(
        !enabled || (entranceReady && r.entranceReady && r.allExistingConfirmed && Boolean(proj.ownerPublishApproved) && (!authenticatedRef.current || Boolean(meta.published)))
      );

      onStatusChangeRef.current?.({
        projectId: proj.id,
        tourEnabled: enabled,
        mandatoryReady,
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
        localWalkthrough: localWalkthroughRef.current,
      });
    },
    []
  );

  const refreshMetadata = useCallback(
    async (proj: VisionProject, enabledOverride?: boolean) => {
      try {
        const [bytes, quota] = await Promise.all([
          visionDb.getProjectStorageUsageBytes(proj.id),
          getStorageQuotaSnapshot(),
        ]);
        setStorageBytes(bytes);
        setQuotaSnapshot(quota);
      } catch {
        // IndexedDB estimate optional
      }

      try {
        const ptr=await visionDb.getBlobAsset('one-take:'+proj.id+':latest');
        const id=ptr?(JSON.parse(await ptr.blob.text()) as {id:string}).id:null;
        const ref=id?await visionDb.getBlobAsset('one-take:'+id+':manifest'):null;
        if(ref){const m=JSON.parse(await ref.blob.text()) as {rooms?:Array<{positions?:unknown[]}>;frames?:unknown[];captureMode?:string};if(m.frames?.length){localWalkthroughRef.current={rooms:m.rooms?.length||1,frames:m.frames.length,stations:m.captureMode==='station-video'?m.rooms?.reduce((n,r)=>n+(r.positions?.length||0),0):undefined};setLocalWalkthrough(localWalkthroughRef.current);}}
      }catch{/* preserve existing tour on unavailable local draft */}
      const urls: Record<string, string> = {};
      for (const sp of proj.spaces) {
        for (const nd of sp.nodes || []) {
          if (nd.thumbnailBlobKey) {
            try {
              const asset = await visionDb.getBlobAsset(nd.thumbnailBlobKey);
              if (asset) {
                urls[nd.id] = thumbRegistryRef.current.createOrGet(nd.thumbnailBlobKey, asset.blob);
              }
            } catch {
              // ignore individual thumb failure
            }
          }
        }
      }
      setNodeThumbUrls(urls);
      emitSummary(proj, enabledOverride ?? tourEnabledRef.current);
    },
    [emitSummary]
  );

  // Load or initialize project draft ONCE per draft key
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      try {
        let proj = await visionDb.getLatestProjectByDraftKey(propertyDraftKey);
        if (!proj) {
          proj = createDefaultVisionProject({
            propertyDraftKey,
            propertyType,
            title: propertyTitle || 'تور مجازی ملک',
            neighborhood,
          });
          await visionDb.saveProject(proj);
        } else if (
          propertyType &&
          proj.propertyType !== propertyType &&
          getReadyNodesInProject(proj).length === 0
        ) {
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
          proj = {
            ...proj,
            propertyType,
            spaces: adaptedSpaces,
            activeSpaceId: adaptedSpaces[0].id,
            activeNodeId: adaptedSpaces[0].nodes[0].id,
            updatedAt: new Date().toISOString(),
          };
          await visionDb.saveProject(proj);
        }

        proj = normalizeVisionProject(proj);
        if (cancelled) return;
        setProject(proj);
        const nextMeta = {
          tourId: proj.cloudSyncedTourId,
          syncedAt: proj.cloudLastSyncedAt,
          published: Boolean(proj.ownerPublishApproved && proj.cloudSyncedTourId),
        };
        cloudMetaRef.current = nextMeta;
        setCloudMeta(nextMeta);
        await refreshMetadata(proj);
      } catch (err) {
        if (!cancelled) {
          const fallback = normalizeVisionProject(
            createDefaultVisionProject({
              propertyDraftKey,
              propertyType,
              title: propertyTitle || 'تور مجازی ملک',
              neighborhood,
            })
          );
          setProject(fallback);
          emitSummary(fallback, tourEnabledRef.current);
          setNotice({
            type: 'error',
            text: err instanceof Error ? err.message : 'خطا در بارگذاری پروژه تور مجازی.',
          });
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void init();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propertyDraftKey]);

  useEffect(() => {
    const registry = thumbRegistryRef.current;
    return () => {
      stitchJobRef.current?.cancel();
      registry.revokeAll();
    };
  }, []);

  // Re-emit whenever toggle flips
  const handleToggleTourEnabled = (next: boolean) => {
    setTourEnabled(next);
    try {
      localStorage.setItem(`${TOUR_ENABLED_STORAGE_PREFIX}${propertyDraftKey}`, next ? '1' : '0');
    } catch {
      // ignore
    }
    if (project) {
      emitSummary(project, next);
    }
  };

  const persistProject = useCallback(
    async (next: VisionProject) => {
      const normalized = normalizeVisionProject({
        ...next,
        updatedAt: new Date().toISOString(),
      });
      await visionDb.saveProject(normalized);
      setProject(normalized);
      await refreshMetadata(normalized);
      return normalized;
    },
    [refreshMetadata]
  );

  const readiness = useMemo(
    () => (project ? evaluateWorkflowReadiness(project) : null),
    [project]
  );
  const readyNodes = useMemo(
    () => (project ? getReadyNodesInProject(project) : []),
    [project]
  );

  const existingSpaces = useMemo(
    () =>
      (project?.spaces || [])
        .filter((s) => s.existsInProperty)
        .sort((a, b) => a.orderIndex - b.orderIndex),
    [project]
  );

  const activeStageIndex = useMemo(() => {
    if (!project || !readiness) return 0;
    if (readyNodes.length === 0) return 0;
    if (!readiness.entranceReady) return 1;
    if (!readiness.allExistingConfirmed) return 2;
    const allConfirmed = existingSpaces
      .filter((s) => s.nodes.some((n) => Boolean(n.panoramaBlobKey)))
      .every((s) => s.confirmed);
    if (!allConfirmed) return 3;
    return 4;
  }, [project, readiness, readyNodes.length, existingSpaces]);

  const nextActionTarget = useMemo(() => {
    if (!project) return null;
    const entrance = existingSpaces.find((s) => s.isMandatoryStart) || existingSpaces[0];
    const entryIncomplete=entrance?.nodes.find(n=>!isNodeCompleteAndVerified(n));
    if (entrance && entryIncomplete) return {space:entrance,node:entryIncomplete,isEntrance:true};
    for(const space of existingSpaces){
      const node=space.nodes.find(n=>!isNodeCompleteAndVerified(n));
      if(node)return {space,node,isEntrance:Boolean(space.isMandatoryStart)};
    }
    return null;
  }, [project, existingSpaces]);

  const runStitchForNode = useCallback(
    async (
      proj: VisionProject,
      spaceId: string,
      nodeId: string,
      walkEdgeFromPrevious?: {
        sourceSpaceId: string;
        sourceNodeId: string;
        sourceLabelFa: string;
        forwardYawDeg: number;
        transitionVideoBlobKey?: string;
        transitionDurationSec?: number;
      }
    ) => {
      const space = proj.spaces.find((s) => s.id === spaceId);
      const node = space?.nodes.find((n) => n.id === nodeId);
      if (!space || !node) return;

      const records = await visionDb.listFramesByNode(proj.id, spaceId, nodeId);
      if (records.length < 3) {
        setNotice({
          type: 'error',
          text: 'برای ساخت نمای ۳۶۰ حداقل به ۳ تصویر هم‌پوشان نیاز است. لطفاً اسکن این نقطه را کامل کنید.',
        });
        return;
      }

      const framesWithBlobs: Array<{ record: VisionFrameRecord; blob: Blob }> = [];
      for (const rec of records) {
        const asset = await visionDb.getBlobAsset(rec.imageBlobKey);
        if (asset?.blob) framesWithBlobs.push({ record: rec, blob: asset.blob });
      }
      if (framesWithBlobs.length < 3) {
        setNotice({ type: 'error', text: 'فایل تصاویر ثبت‌شده در حافظه مرورگر پیدا نشد.' });
        return;
      }

      stitchJobRef.current?.cancel();
      setStitchingNodeId(nodeId);
      setStitchProgress({
        stage: 'decoding',
        stageLabelFa: 'در حال آماده‌سازی تصاویر...',
        percent: 8,
      });

      const job = runPanoramaStitchJob({
        frames: framesWithBlobs,
        outputWidth: perfProfile.panoramaWidth,
        outputHeight: perfProfile.panoramaHeight,
        lensK1: proj.calibrationProfile?.k1 ?? 0,
        lensK2: proj.calibrationProfile?.k2 ?? 0,
        preferWebP: perfProfile.preferWebP,
        onProgress: setStitchProgress,
      });
      stitchJobRef.current = job;

      try {
        const result = await job.promise;
        const panoKey = `${proj.id}:${spaceId}:${nodeId}:panorama`;
        const lowKey = `${proj.id}:${spaceId}:${nodeId}:panorama_preview`;
        const thumbKey = `${proj.id}:${spaceId}:${nodeId}:thumbnail`;
        const now = new Date().toISOString();

        await Promise.all([
          visionDb.saveBlobAsset({
            key: panoKey,
            projectId: proj.id,
            spaceId,
            nodeId,
            kind: 'panorama',
            mimeType: result.panoramaBlob.type || 'image/webp',
            sizeBytes: result.panoramaBlob.size,
            blob: result.panoramaBlob,
            createdAt: now,
          }),
          visionDb.saveBlobAsset({
            key: lowKey,
            projectId: proj.id,
            spaceId,
            nodeId,
            kind: 'panorama_preview',
            mimeType: result.lowResPanoramaBlob.type || 'image/webp',
            sizeBytes: result.lowResPanoramaBlob.size,
            blob: result.lowResPanoramaBlob,
            createdAt: now,
          }),
          visionDb.saveBlobAsset({
            key: thumbKey,
            projectId: proj.id,
            spaceId,
            nodeId,
            kind: 'thumbnail',
            mimeType: result.thumbnailBlob.type || 'image/webp',
            sizeBytes: result.thumbnailBlob.size,
            blob: result.thumbnailBlob,
            createdAt: now,
          }),
        ]);

        let updated: VisionProject = {
          ...proj,
          spaces: proj.spaces.map((sp) => {
            if (sp.id !== spaceId) return sp;
            const nextNodes = sp.nodes.map((nd) => {
              if (nd.id !== nodeId) return nd;
              return {
                ...nd,
                panoramaBlobKey: panoKey,
                lowResPanoramaBlobKey: lowKey,
                thumbnailBlobKey: thumbKey,
                coverage: result.coverage,
                stitchDiagnostics: result.diagnostics,
                status: result.coverage.isComplete360
                  ? ('ready_360' as const)
                  : ('ready_partial' as const),
                confirmed: Boolean(result.coverage.isComplete360),
                updatedAt: now,
              };
            });
            const hasVerified = nextNodes.some((n) => isNodeCompleteAndVerified(n));
            return {
              ...sp,
              nodes: nextNodes,
              panoramaBlobKey: panoKey,
              lowResPanoramaBlobKey: lowKey,
              thumbnailBlobKey: thumbKey,
              coverage: result.coverage,
              stitchDiagnostics: result.diagnostics,
              status: result.coverage.isComplete360
                ? ('ready_360' as const)
                : ('ready_partial' as const),
              confirmed: sp.confirmed || hasVerified,
              updatedAt: now,
            };
          }),
        };

        if (walkEdgeFromPrevious) {
          updated = attachBidirectionalWalkEdge({
            project: updated,
            sourceSpaceId: walkEdgeFromPrevious.sourceSpaceId,
            sourceNodeId: walkEdgeFromPrevious.sourceNodeId,
            targetSpaceId: spaceId,
            targetNodeId: nodeId,
            sourceLabelFa: walkEdgeFromPrevious.sourceLabelFa,
            targetLabelFa: space.name,
            forwardYawDeg: walkEdgeFromPrevious.forwardYawDeg,
            transitionVideoBlobKey: walkEdgeFromPrevious.transitionVideoBlobKey,
            transitionDurationSec: walkEdgeFromPrevious.transitionDurationSec,
          });
        }

        updated = {
          ...updated,
          hotspots: confirmVerifiedSpaceLinks(updated),
        };
        const savedProject = await persistProject(updated);

        setNotice({
          type: result.coverage.isComplete360 ? 'success' : 'info',
          text: result.coverage.isComplete360
            ? `نمای ۳۶۰° «${space.name}» ساخته شد؛ در حال ذخیره امن تور...`
            : `نمای «${space.name}» ساخته شد (${toPersianDigits(result.coverage.coveragePercent)}٪). بخش‌های ناقص را از کارت فضا تکمیل کنید.`,
        });

        // Keep every completed room recoverable in the cloud without blocking the guided walk.
        // Uploads are serialized and always sync the newest local snapshot to avoid stale overwrites.
        if (result.coverage.isComplete360 && isAuthenticated) {
          cloudSyncQueueRef.current = cloudSyncQueueRef.current
            .catch(() => undefined)
            .then(async () => {
              setSyncingCloud(true);
              try {
                const latestProject = (await visionDb.getProject(savedProject.id)) || savedProject;
                const cloudResult = await syncVisionProjectToCloud({
                  project: latestProject,
                  targetPropertyId: latestProject.propertyDraftKey || `draft-${latestProject.id}`,
                  publishIfValid: false,
                });
                const nextMeta = {
                  tourId: cloudResult.tour.propertyId,
                  syncedAt: new Date().toISOString(),
                  published: cloudResult.publishedOnServer,
                };
                const cloudSavedProject = await persistProject({
                  ...latestProject,
                  cloudSyncedTourId: nextMeta.tourId,
                  cloudLastSyncedAt: nextMeta.syncedAt,
                });
                setCloudMeta(nextMeta);
                emitSummary(cloudSavedProject, tourEnabled, nextMeta);
                setNotice({
                  type: 'success',
                  text: `«${space.name}» ذخیره شد و نسخه پشتیبان تور در سرور به‌روزرسانی شد.`,
                });
              } catch (cloudError) {
                setNotice({
                  type: 'info',
                  text: cloudError instanceof Error
                    ? `تصاویر روی همین دستگاه امن ذخیره شدند؛ همگام‌سازی ابری بعداً قابل تکرار است: ${cloudError.message}`
                    : 'تصاویر روی همین دستگاه ذخیره شدند؛ همگام‌سازی ابری بعداً قابل تکرار است.',
                });
              } finally {
                setSyncingCloud(false);
              }
            });
        }
      } catch (err) {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'خطا در ترکیب تصاویر.',
        });
      } finally {
        setStitchingNodeId(null);
        setStitchProgress(null);
      }
    },
    [emitSummary, isAuthenticated, perfProfile, persistProject, tourEnabled]
  );

  const handleCompleteSpot = useCallback(
    async (params: {
      nodeId: string;
      frames: VisionFrameRecord[];
      directions: Record<CaptureDirection, DirectionSlotState>;
      calibration: CalibrationProfile;
      mode: SmartWalkCaptureFinishMode;
      transitionVideoBlob?: Blob;
      transitionDurationSec?: number;
      forwardYawDeg?: number;
    }) => {
      if (!project || !cameraTarget) return;
      const { spaceId, nodeId } = cameraTarget;
      const sourceSpace = project.spaces.find((s) => s.id === spaceId);
      setCameraTarget(null);

      // Update node calibration & directions
      const nextProj: VisionProject = {
        ...project,
        ownerPublishApproved:false,
        calibrationProfile: params.calibration,
        spaces: project.spaces.map((sp) =>
          sp.id !== spaceId
            ? sp
            : {
                ...sp,
                nodes: sp.nodes.map((nd) =>
                  nd.id !== nodeId
                    ? nd
                    : {
                        ...nd,
                        directions: params.directions,
                        updatedAt: new Date().toISOString(),
                      }
                ),
              }
        ),
      };

      const savedProj = await persistProject(nextProj);
      const pendingEdge = pendingWalkEdgeRef.current;
      pendingWalkEdgeRef.current = null;

      await runStitchForNode(savedProj, spaceId, nodeId, pendingEdge || undefined);
      const verifiedProject=await visionDb.getProject(savedProj.id) || savedProj;
      const verifiedNode=verifiedProject.spaces.find(s=>s.id===spaceId)?.nodes.find(n=>n.id===nodeId);
      if(!isNodeCompleteAndVerified(verifiedNode)){
        setNotice({type:'error',text:'این فضا هنوز کیفیت کامل ندارد؛ با دکمه ادامه اسکن، جهت‌های ناقص را تکمیل کنید.'});
        return;
      }

      if (params.mode === 'finish_tour') {
        setNotice({ type: 'success', text: 'تور کل خانه ذخیره شد؛ حالا می‌توانید نام فضاها و درگاه‌های ورود را بررسی کنید.' });
        return;
      }

      // Continue through every discovered space; append generic spaces when the initial plan is exhausted.
      if (params.mode === 'stitch_and_walk_next' && sourceSpace) {
        const nextSpace = verifiedProject.spaces.filter(s=>s.existsInProperty).find(
          s => s.id !== spaceId && s.nodes.some(n=>!isNodeCompleteAndVerified(n))
        );
        let workingProj = await visionDb.getProject(savedProj.id);
        if (!workingProj) workingProj = savedProj;
        let targetSpace = nextSpace;
        if (!targetSpace) {
          const nextRoomNumber = workingProj.spaces.filter((sp) => sp.id.startsWith('auto_room_')).length + 1;
          targetSpace = createSpaceWithDefaultNode({
            id: `auto_room_${Date.now().toString(36)}`,
            projectId: workingProj.id,
            preset: 'other_space',
            name: `فضای ${toPersianDigits(nextRoomNumber)}`,
            orderIndex: workingProj.spaces.length,
            existsInProperty: true,
          });
          workingProj = await persistProject({ ...workingProj, spaces: [...workingProj.spaces, targetSpace] });
        }
        const targetSpaceId = targetSpace.id;
        let targetNodeId = targetSpace.nodes.find(n=>!isNodeCompleteAndVerified(n))?.id;

        if (!targetNodeId) {
          const newNode = createDefaultCaptureNode({
            id: `${spaceId}_node_${Date.now().toString(36)}`,
            projectId: workingProj.id,
            spaceId,
            name: `نقطه ${toPersianDigits(sourceSpace.nodes.length + 1)}`,
            orderIndex: sourceSpace.nodes.length,
          });
          targetNodeId = newNode.id;
          workingProj = await persistProject({
            ...workingProj,
            spaces: workingProj.spaces.map((sp) =>
              sp.id === spaceId ? { ...sp, nodes: [...sp.nodes, newNode] } : sp
            ),
          });
        }

        let transitionVideoBlobKey: string | undefined;
        if (params.transitionVideoBlob && params.transitionVideoBlob.size > 0) {
          try {
            transitionVideoBlobKey = await visionDb.saveTransitionVideo({
              projectId: workingProj.id,
              spaceId,
              fromNodeId: nodeId,
              toNodeId: targetNodeId,
              blob: params.transitionVideoBlob,
            });
          } catch (err) {
            setNotice({
              type: 'info',
              text:
                err instanceof Error
                  ? err.message
                  : 'ویدیوی حرکت ذخیره نشد؛ جابه‌جایی به‌صورت فید نرم انجام می‌شود.',
            });
          }
        }

        pendingWalkEdgeRef.current = {
          sourceSpaceId: spaceId,
          sourceNodeId: nodeId,
          sourceLabelFa: sourceSpace.name,
          forwardYawDeg: params.forwardYawDeg ?? 0,
          transitionVideoBlobKey,
          transitionDurationSec: params.transitionDurationSec,
        };

        setCameraTarget({
          spaceId: targetSpaceId,
          nodeId: targetNodeId,
          nextDestinationLabel:workingProj.spaces.find(s=>s.existsInProperty&&s.id!==targetSpaceId&&s.nodes.some(n=>!isNodeCompleteAndVerified(n)))?.name,
        });
      }
    },
    [cameraTarget, existingSpaces, persistProject, project, runStitchForNode]
  );

  const handleFinishTour = async () => {
    if(!project || finalizing || stitchingNodeId || syncingCloud)return;
    const spaces=project.spaces.filter(s=>s.existsInProperty);
    if(!evaluateWorkflowReadiness(project).canUnlockAmenities || spaces.some(s=>s.nodes.some(n=>!isNodeCompleteAndVerified(n)))){
      setNotice({type:'error',text:'ابتدا همه فضاهای موجود را کامل تصویربرداری کنید.'});return;
    }
    setFinalizing(true);
    try{
      let complete=await persistProject({...project,hotspots:confirmVerifiedSpaceLinks(project),ownerPublishApproved:!isAuthenticated});
      if(isAuthenticated){
        const res=await syncVisionProjectToCloud({project:complete,targetPropertyId:complete.propertyDraftKey || propertyDraftKey,publishIfValid:true,onProgress:text=>setNotice({type:'info',text})});
        if(!res.publishedOnServer){await persistProject({...complete,ownerPublishApproved:false});throw Error('تور در سرور ذخیره شد اما هنوز شرایط انتشار کامل را ندارد.');}
        const meta={tourId:res.tour.propertyId,syncedAt:new Date().toISOString(),published:true};
        cloudMetaRef.current=meta;setCloudMeta(meta);
        complete=await persistProject({...complete,ownerPublishApproved:true,cloudSyncedTourId:meta.tourId,cloudLastSyncedAt:meta.syncedAt});
        emitSummary(complete,true,meta);
      }
      setNotice({type:'success',text:'تور کامل آماده است؛ برای مشاهده خانه روی نمایش تور بزنید.'});
    }catch(err){
      // Do not indicate final approval after interrupted cloud sync.
      const latest=await visionDb.getProject(project.id).catch(()=>null);
      if(latest)await persistProject({...latest,ownerPublishApproved:false}).catch(()=>{});
      setNotice({type:'error',text:err instanceof Error?err.message:'تکمیل تور ناموفق بود، دوباره تلاش کنید.'});
    }finally{setFinalizing(false);}
  };

  const handleOpenCamera = (
    space: VisionSpace,
    node: VisionCaptureNode,
    focusDirections?: CaptureDirection[]
  ) => {
    const nextUnscanned = existingSpaces.find(
      (s) => s.id !== space.id && s.nodes.some(n=>!isNodeCompleteAndVerified(n))
    );
    setCameraTarget({
      spaceId: space.id,
      nodeId: node.id,
      focusDirections,
      nextDestinationLabel: nextUnscanned?.name,
    });
  };

  const handleAddExtraViewpoint = async (space: VisionSpace) => {
    if (!project) return;
    const newNode = createDefaultCaptureNode({
      id: `${space.id}_node_${Date.now().toString(36)}`,
      projectId: project.id,
      spaceId: space.id,
      name: `نقطه ${toPersianDigits(space.nodes.length + 1)}`,
      orderIndex: space.nodes.length,
    });
    const next = await persistProject({
      ...project,
      spaces: project.spaces.map((sp) =>
        sp.id === space.id ? { ...sp, nodes: [...sp.nodes, newNode] } : sp
      ),
    });
    const updatedSpace = next.spaces.find((s) => s.id === space.id);
    if (updatedSpace) {
      handleOpenCamera(updatedSpace, newNode);
    }
  };

  const handleToggleSpaceConfirmed = async (spaceId: string) => {
    if (!project) return;
    await persistProject({
      ...project,
      spaces: project.spaces.map((sp) =>
        sp.id === spaceId ? { ...sp, confirmed: !sp.confirmed } : sp
      ),
    });
  };

  const handleAddCustomSpace = async () => {
    if (!project) return;
    const name = newCustomName.trim() || SPACE_PRESET_LABELS[newPreset];
    const id = `sp_${newPreset}_${Date.now().toString(36)}`;
    const sp = createSpaceWithDefaultNode({
      id,
      projectId: project.id,
      preset: newPreset,
      name,
      orderIndex: project.spaces.length,
      existsInProperty: true,
    });
    await persistProject({ ...project, spaces: [...project.spaces, sp] });
    setNewCustomName('');
    setAddSpaceOpen(false);
    setNotice({ type: 'success', text: `فضای «${name}» اضافه شد.` });
  };

  const handleDeleteNode = async (spaceId: string, nodeId: string) => {
    if (!project) return;
    await visionDb.deleteNodeAssets(project.id, spaceId, nodeId);
    const next: VisionProject = {
      ...project,
      spaces: project.spaces.map((sp) => {
        if (sp.id !== spaceId) return sp;
        const remaining = sp.nodes.filter((n) => n.id !== nodeId);
        return {
          ...sp,
          nodes:
            remaining.length > 0
              ? remaining
              : [
                  createDefaultCaptureNode({
                    id: `${spaceId}_node_1`,
                    projectId: project.id,
                    spaceId,
                    name: 'نقطه ۱',
                    orderIndex: 0,
                  }),
                ],
          confirmed: remaining.some((n) => isNodeCompleteAndVerified(n)),
        };
      }),
      hotspots: project.hotspots.filter(
        (h) => h.sourceNodeId !== nodeId && h.targetNodeId !== nodeId
      ),
    };
    await persistProject(next);
  };

  const handleCleanRawFrames = async () => {
    if (!project) return;
    let totalRemoved = 0;
    for (const sp of project.spaces) {
      for (const nd of sp.nodes) {
        if (nd.panoramaBlobKey) {
          totalRemoved += await visionDb.deleteRawFramesForNode(project.id, sp.id, nd.id);
        }
      }
    }
    await refreshMetadata(project);
    setNotice({
      type: 'success',
      text:
        totalRemoved > 0
          ? `${toPersianDigits(totalRemoved)} تصویر خام اضافی پاک شد و حافظه آزاد گردید.`
          : 'تصویر خام اضافی برای پاکسازی وجود ندارد.',
    });
  };

  const handleExportZip = async () => {
    if (!project || exportingZip) return;
    setExportingZip(true);
    try {
      const zipBlob = await exportVisionZipBundle(project, {
        includeRawFrames: includeRawInZip,
      });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bamyazd-tour-${project.id}.zip`;
      a.click();
      URL.revokeObjectURL(url);
      setNotice({ type: 'success', text: 'فایل پشتیبان ZIP ذخیره شد.' });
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
      const importedProject = await importVisionZipBundle(file, propertyDraftKey);
      const normalized = normalizeVisionProject({
        ...importedProject,
        propertyDraftKey,
      });
      await persistProject(normalized);
      setNotice({ type: 'success', text: 'پروژه تور از فایل ZIP بازیابی شد.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'خطا در ورود فایل ZIP.',
      });
    }
  };

  const handleCloudSync = async () => {
    if (!project || syncingCloud) return;
    if (!isAuthenticated) {
      setNotice({ type: 'info', text: 'برای ذخیره ابری تور ابتدا وارد حساب کاربری شوید.' });
      return;
    }
    setSyncingCloud(true);
    try {
      const res = await syncVisionProjectToCloud({
        project,
        targetPropertyId: project.propertyDraftKey || `draft-${project.id}`,
        publishIfValid: true,
      });
      const nextMeta = {
        tourId: res.tour.propertyId,
        syncedAt: new Date().toISOString(),
        published: res.publishedOnServer,
      };
      setCloudMeta(nextMeta);
      const updated = await persistProject({
        ...project,
        cloudSyncedTourId: nextMeta.tourId,
        cloudLastSyncedAt: nextMeta.syncedAt,
        ownerPublishApproved: project.ownerPublishApproved || res.publishedOnServer,
      });
      emitSummary(updated, tourEnabled, nextMeta);
      setNotice({ type: 'success', text: 'تور مجازی روی سرور ذخیره شد.' });
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'خطا در همگام‌سازی ابری تور.',
      });
    } finally {
      setSyncingCloud(false);
    }
  };

  const activeCameraSpace = cameraTarget
    ? project?.spaces.find((s) => s.id === cameraTarget.spaceId)
    : undefined;
  const activeCameraNode = cameraTarget
    ? activeCameraSpace?.nodes.find((n) => n.id === cameraTarget.nodeId)
    : undefined;

  return (
    <div dir="rtl" className="space-y-4" data-testid="smart-walk-studio">
      {/* New buyer-facing capture is always visible; old toggle belongs to optional legacy tools. */}
      {legacyOpen&&<div className="rounded-2xl border border-[#E7E3D7] bg-white p-4 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="text-sm font-extrabold text-[#141416]">
            ثبت تور مجازی برای این ملک
          </div>
          <p className="text-xs text-[#666B75] mt-0.5 leading-relaxed">
            {tourEnabled
              ? 'با یک فیلم‌برداری پیوسته، بدون انتخاب دستی اتاق‌ها، کل مسیر خانه را ثبت کنید.'
              : 'اختیاری — می‌توانید فقط با عکس‌های معمولی آگهی را ثبت کنید.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={tourEnabled}
          aria-label="فعال‌سازی ثبت تور مجازی"
          data-testid="toggle-virtual-tour"
          onClick={() => handleToggleTourEnabled(!tourEnabled)}
          className={`relative w-14 h-8 rounded-full transition-colors shrink-0 ${
            tourEnabled ? 'bg-[#ECB122]' : 'bg-[#D8D4C9]'
          }`}
        >
          <span
            className={`absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-transform ${
              tourEnabled ? 'left-1' : 'left-7'
            }`}
          />
        </button>
      </div>}

      {loading && (
        <div className="rounded-2xl border border-[#E7E3D7] bg-[#FAF8F2] p-4 text-center text-xs text-[#5B5F69]">
          در حال آماده‌سازی استودیوی اسکن...
        </div>
      )}

      {/* When Tour Is Disabled — Calm Zero-Friction State */}


      {project && (
        <section className="rounded-3xl bg-[#141416] text-white p-5 space-y-4" data-testid="one-take-tour-entry">
          <div className="flex items-center gap-3"><div className="w-12 h-12 bg-[#ECB122]/15 rounded-2xl flex items-center justify-center"><Camera className="w-6 h-6 text-[#ECB122]"/></div><div><h3 className="text-lg font-black">ثبت هوشمند تور ملک</h3><p className="text-xs text-stone-400 mt-1">ثبت ایستگاه‌به‌ایستگاه · اتصال تصویری خودکار</p></div></div>
          <div className="grid grid-cols-3 gap-2 text-xs text-center"><div className="rounded-xl bg-white/5 p-3"><Camera className="w-5 h-5 mx-auto mb-2 text-[#ECB122]"/>دنبال کردن نشانگر</div><div className="rounded-xl bg-white/5 p-3"><Footprints className="w-5 h-5 mx-auto mb-2 text-[#ECB122]"/>تکمیل ایستگاه</div><div className="rounded-xl bg-white/5 p-3"><CheckCircle2 className="w-5 h-5 mx-auto mb-2 text-[#ECB122]"/>اتصال خودکار</div></div>
          <button type="button" data-testid="one-take-start-tour" onClick={()=>setOneTakeOpen(true)} className="w-full min-h-[56px] bg-[#ECB122] text-[#141416] rounded-2xl font-black flex items-center justify-center gap-2"><Camera className="w-5 h-5"/>{localWalkthrough?'ادامه / نمایش تور ذخیره‌شده':'شروع ثبت ایستگاهی'}</button>
          {localWalkthrough&&<p className="text-xs text-stone-300 text-center">{localWalkthrough.stations!==undefined?localWalkthrough.stations+' ایستگاه':localWalkthrough.rooms+' فضا'} · {localWalkthrough.frames} تصویر روی این دستگاه؛ هنوز انتشار عمومی نشده.</p>}
          <button type="button" className="w-full text-xs text-stone-400 py-2" onClick={()=>setLegacyOpen(v=>!v)}>{legacyOpen?'بستن':'نمایش'} اسکن ۳۶۰ و تورهای قبلی</button>
        </section>
      )}
      {/* Existing panorama authoring flow is preserved as an optional fallback. */}
      {tourEnabled && project && legacyOpen && (
        <div className="rounded-2xl bg-[#141416] text-white p-4 sm:p-5 space-y-4 shadow-sm">
          {/* Header + Storage Line */}
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                <Footprints className="w-5 h-5 text-[#ECB122] shrink-0" />
                <span>اسکن هوشمند تور</span>
              </h3>
              <p className="text-xs text-[#B8B8C2] mt-1">
                BamYazd Smart Walk · حافظه:{' '}
                <span className="text-white font-bold">{formatStorageBytesFa(storageBytes)}</span>
              </p>
            </div>
            {readiness?.allExistingConfirmed && readiness.entranceReady ? (
              <span className="text-[11px] font-bold text-[#4ADE80] inline-flex items-center gap-1 shrink-0">
                <CheckCircle2 className="w-4 h-4" />
                <span>تکمیل</span>
              </span>
            ) : (
              <span className="text-[11px] font-bold text-[#ECB122] inline-flex items-center gap-1 shrink-0">
                <Lock className="w-3.5 h-3.5" />
                <span>نیازمند اسکن</span>
              </span>
            )}
          </div>

          {/* 5-Stage Linear Flow Bar */}
          <div className="grid grid-cols-5 gap-1.5" aria-label="مراحل ساخت تور">
            {LINEAR_STAGES.map((st, idx) => {
              const done = idx < activeStageIndex;
              const current = idx === activeStageIndex;
              return (
                <div key={st.key} className="space-y-1.5 text-center">
                  <div
                    className={`h-1.5 rounded-full transition-colors ${
                      done ? 'bg-[#15803D]' : current ? 'bg-[#ECB122]' : 'bg-white/15'
                    }`}
                  />
                  <span
                    className={`block text-[10px] font-bold truncate ${
                      current ? 'text-[#ECB122]' : done ? 'text-[#86EFAC]' : 'text-[#8F9099]'
                    }`}
                  >
                    {st.label}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Real Quota / Slow Network Notices */}
          {quotaSnapshot?.nearLimit && quotaSnapshot.warningFa && (
            <div className="rounded-xl bg-[#7F1D1D]/45 border border-[#F87171]/40 px-3 py-2.5 text-xs text-[#FECACA] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{quotaSnapshot.warningFa}</span>
            </div>
          )}

          {notice && (
            <div
              className={`rounded-xl px-3 py-2.5 text-xs font-bold flex items-center justify-between gap-2 ${
                notice.type === 'error'
                  ? 'bg-[#7F1D1D]/50 text-[#FECACA]'
                  : notice.type === 'success'
                  ? 'bg-[#14532D]/50 text-[#BBF7D0]'
                  : 'bg-white/10 text-white'
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-white/70 hover:text-white px-1"
              >
                ×
              </button>
            </div>
          )}

          {/* Stitching Progress */}
          {stitchingNodeId && stitchProgress && (
            <div className="rounded-xl bg-[#1C1C21] border border-[#ECB122]/40 p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-[#ECB122] inline-flex items-center gap-1.5">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>{stitchProgress.stageLabelFa}</span>
                </span>
                <span className="font-mono text-white">
                  {toPersianDigits(stitchProgress.percent)}٪
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-[#ECB122] transition-all duration-200"
                  style={{ width: `${Math.max(4, stitchProgress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {/* ONE Dominant Primary Action CTA */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            {nextActionTarget ? (
              <button
                type="button"
                disabled={Boolean(stitchingNodeId)}
                data-testid="smart-walk-primary-cta"
                onClick={async () => {
                  const requiredStartIds = new Set(['front_door', 'entrance_hall', 'living_room']);
                  const hasNonCoreCapture = project.spaces.some(
                    (sp) => !requiredStartIds.has(sp.id) && sp.nodes.some((nd) => Boolean(nd.panoramaBlobKey))
                  );
                  if (!hasNonCoreCapture) {
                    const prepared = await persistProject({
                      ...project,
                      spaces: project.spaces.map((sp) =>
                        requiredStartIds.has(sp.id) ||
                        !new Set(['kitchen', 'bedroom_1', 'bathroom_1']).has(sp.id) ||
                        sp.nodes.some((nd) => Boolean(nd.panoramaBlobKey))
                          ? sp
                          : { ...sp, existsInProperty: false, confirmed: false }
                      ),
                    });
                    const firstSpace = prepared.spaces.find(
                      (sp) => requiredStartIds.has(sp.id) && !sp.nodes.some((nd) => Boolean(nd.panoramaBlobKey))
                    );
                    const firstNode = firstSpace?.nodes[0];
                    if (firstSpace && firstNode) handleOpenCamera(firstSpace, firstNode);
                    else handleOpenCamera(nextActionTarget.space, nextActionTarget.node);
                  } else {
                    handleOpenCamera(nextActionTarget.space, nextActionTarget.node);
                  }
                }}
                className="flex-1 min-h-[52px] rounded-xl bg-[#ECB122] hover:bg-[#F5BF37] disabled:opacity-50 text-[#141416] text-sm font-black inline-flex items-center justify-center gap-2 transition-colors"
              >
                <Camera className="w-5 h-5" />
                <span>
                  {nextActionTarget.isEntrance
                    ? 'شروع تور از درب ورودی'
                    : `ادامه خودکار مسیر: ${nextActionTarget.space.name}`}
                </span>
              </button>
            ) : (
              <button
                type="button"
                data-testid="smart-walk-preview-cta"
                disabled={finalizing || Boolean(stitchingNodeId)}
                onClick={() => {
                  if(!project.ownerPublishApproved || (isAuthenticated && !cloudMeta.published)){void handleFinishTour();return;}
                  setViewerEditable(false);
                  setViewerInitialNodeId(readyNodes[0]?.node.id);
                  setViewerOpen(true);
                }}
                className="flex-1 min-h-[52px] rounded-xl bg-[#ECB122] hover:bg-[#F5BF37] disabled:opacity-50 text-[#141416] text-sm font-black inline-flex items-center justify-center gap-2 transition-colors"
              >
                {finalizing ? <Loader2 className="w-5 h-5 animate-spin"/> : <Eye className="w-5 h-5" />}
                <span>{finalizing?'در حال تکمیل خودکار تور...':project.ownerPublishApproved && (!isAuthenticated || cloudMeta.published)?'نمایش کامل تور خانه':'تأیید نهایی و ساخت تور خانه'}</span>
              </button>
            )}

            {nextActionTarget && readyNodes.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setViewerEditable(false);
                  setViewerInitialNodeId(readyNodes[0]?.node.id);
                  setViewerOpen(true);
                }}
                className="min-h-[52px] px-4 rounded-xl bg-[#24242B] hover:bg-[#303039] text-white text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <Eye className="w-4 h-4 text-[#ECB122]" />
                <span>پیش‌نمایش</span>
              </button>
            )}
          </div>

          {/* Compact Spaces List */}
          <div className="space-y-2 pt-1">
            {existingSpaces.map((sp) => {
              const readySpNodes = sp.nodes.filter((n) => Boolean(n.panoramaBlobKey));
              const primaryNode = readySpNodes[0] || sp.nodes[0];
              const thumbUrl = primaryNode ? nodeThumbUrls[primaryNode.id] : undefined;
              const sectorIssues = primaryNode?.coverage?.sectorCoverage
                ? CAPTURE_DIRECTIONS_META.filter((m) => {
                    const sc = primaryNode.coverage?.sectorCoverage?.[m.direction];
                    return sc && !sc.covered;
                  })
                : [];
              const extraHint =
                readySpNodes.length > 0 ? suggestExtraViewpointsForSpace(sp) : null;

              return (
                <div
                  key={sp.id}
                  className="rounded-xl bg-[#1C1C21] border border-white/10 p-3 space-y-2"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-14 h-10 rounded-lg bg-[#282830] overflow-hidden shrink-0 flex items-center justify-center text-[#ECB122]">
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt={sp.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <RoomPresetIcon preset={sp.preset} />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-extrabold text-white truncate">
                          {sp.name}
                        </span>
                        {sp.isMandatoryStart && (
                          <span className="text-[10px] font-bold text-[#ECB122]">(شروع)</span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#B8B8C2] mt-0.5">
                        {readySpNodes.length > 0
                          ? primaryNode?.coverage?.isComplete360
                            ? `${toPersianDigits(readySpNodes.length)} نقطه ثبت شده · کامل`
                            : `پوشش ${toPersianDigits(
                                primaryNode?.coverage?.coveragePercent ?? 0
                              )}٪`
                          : 'هنوز تصویربرداری نشده'}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {readySpNodes.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleToggleSpaceConfirmed(sp.id)}
                          aria-label={sp.confirmed ? 'لغو تأیید فضا' : 'تأیید فضا'}
                          className={`min-h-[40px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                            sp.confirmed
                              ? 'bg-[#15803D] text-white'
                              : 'bg-[#2A2A33] text-[#D4D4DF] hover:text-white'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">
                            {sp.confirmed ? 'تأیید شد' : 'تأیید'}
                          </span>
                        </button>
                      )}
                      {!sp.isMandatoryWorkflow && readySpNodes.length===0 && <button type="button" disabled={Boolean(stitchingNodeId)||finalizing} onClick={()=>void persistProject({...project,ownerPublishApproved:false,spaces:project.spaces.map(item=>item.id===sp.id?{...item,existsInProperty:false}:item)})} className="min-h-[40px] px-2 rounded-lg text-xs text-[#D4D4DF]">ندارد</button>}
                      {primaryNode && (
                        <button
                          type="button"
                          disabled={Boolean(stitchingNodeId)}
                          onClick={() => handleOpenCamera(sp, primaryNode)}
                          className="min-h-[40px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] text-white text-xs font-bold"
                        >
                          {readySpNodes.length > 0 ? 'اسکن مجدد' : 'شروع'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Missing Sector Quick Retap Chips */}
                  {sectorIssues.length > 0 && primaryNode && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/5">
                      <span className="text-[11px] text-[#FBBF24]">جهت‌های نیازمند تکمیل:</span>
                      {sectorIssues.map((m) => (
                        <button
                          key={m.direction}
                          type="button"
                          onClick={() => handleOpenCamera(sp, primaryNode, [m.direction])}
                          className="px-2 py-1 rounded-md bg-[#ECB122]/15 hover:bg-[#ECB122]/25 text-[#ECB122] text-[11px] font-bold"
                        >
                          + {m.labelFa}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Qualitative Extra Viewpoint Hint (never fabricates meters) */}
                  {extraHint && extraHint.suggestedExtraPoints > 0 && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5 text-[11px] text-[#B8B8C2]">
                      <span>{extraHint.reasonFa}</span>
                      <button
                        type="button"
                        onClick={() => handleAddExtraViewpoint(sp)}
                        className="shrink-0 px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-white font-bold"
                      >
                        + نقطه دوم
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Single Collapsed Optional Tools Drawer */}
          <div className="pt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => setOptionalOpen((v) => !v)}
              aria-expanded={optionalOpen}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#1C1C21] hover:bg-[#24242B] text-xs font-bold text-[#D4D4DF] flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#ECB122]" />
                <span>ابزارهای اختیاری (افزودن اتاق، مسیرها، محو چهره، ZIP، ذخیره ابری)</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${optionalOpen ? 'rotate-180' : ''}`}
              />
            </button>

            {optionalOpen && (
              <div className="mt-3 rounded-xl bg-[#1C1C21] border border-white/10 p-3.5 space-y-3 text-xs">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setAddSpaceOpen((v) => !v)}
                    className="min-h-[40px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] text-white font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#ECB122]" />
                    <span>افزودن فضای جدید</span>
                  </button>

                  {readyNodes.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setViewerEditable(true);
                          setViewerInitialNodeId(readyNodes[0]?.node.id);
                          setViewerOpen(true);
                        }}
                        className="min-h-[40px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] text-white font-bold inline-flex items-center gap-1.5"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-[#ECB122]" />
                        <span>ویرایش مسیرها و فلش‌ها</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const first = readyNodes[0];
                          if (first) setPrivacyTarget({ space: first.space, node: first.node });
                        }}
                        className="min-h-[40px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] text-white font-bold inline-flex items-center gap-1.5"
                      >
                        <Shield className="w-3.5 h-3.5 text-[#ECB122]" />
                        <span>محو پلاک و چهره</span>
                      </button>

                      <button
                        type="button"
                        disabled={syncingCloud}
                        onClick={handleCloudSync}
                        className="min-h-[40px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5"
                      >
                        <Cloud className="w-3.5 h-3.5 text-[#ECB122]" />
                        <span>{syncingCloud ? 'در حال ارسال...' : 'ذخیره ابری تور'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={handleCleanRawFrames}
                        className="min-h-[40px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] text-white font-bold inline-flex items-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5 text-[#F87171]" />
                        <span>آزادسازی حافظه (پاک کردن فریم‌های خام)</span>
                      </button>
                    </>
                  )}
                </div>

                {addSpaceOpen && (
                  <div className="pt-2 border-t border-white/10 flex flex-col sm:flex-row gap-2">
                    <select
                      value={newPreset}
                      onChange={(e) => setNewPreset(e.target.value as VisionSpacePreset)}
                      className="h-10 px-2.5 rounded-lg bg-[#141416] border border-white/15 text-white"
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
                      placeholder="نام دلخواه (اختیاری)"
                      className="flex-1 h-10 px-3 rounded-lg bg-[#141416] border border-white/15 text-white"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomSpace}
                      className="h-10 px-4 rounded-lg bg-[#ECB122] text-[#141416] font-extrabold"
                    >
                      افزودن
                    </button>
                  </div>
                )}

                {/* ZIP Backup / Restore */}
                <div className="pt-2 border-t border-white/10 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={exportingZip || readyNodes.length === 0}
                    onClick={handleExportZip}
                    className="min-h-[38px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] disabled:opacity-40 text-white font-bold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#ECB122]" />
                    <span>{exportingZip ? 'در حال ساخت ZIP...' : 'خروجی پشتیبان ZIP'}</span>
                  </button>



                  <label className="min-h-[38px] px-3 rounded-lg bg-[#2A2A33] hover:bg-[#383844] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5 text-[#ECB122]" />
                    <span>ورود فایل ZIP</span>
                    <input
                      type="file"
                      accept=".zip"
                      className="hidden"
                      onChange={(e) => {
                        void handleImportZip(e.target.files?.[0] || null);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-[#B8B8C2] mr-auto cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeRawInZip}
                      onChange={(e) => setIncludeRawInZip(e.target.checked)}
                      className="accent-[#ECB122]"
                    />
                    <span>شامل عکس‌های خام</span>
                  </label>
                </div>

                {/* Extra nodes cleanup */}
                {existingSpaces.some((s) => s.nodes.length > 1) && (
                  <div className="pt-2 border-t border-white/10 space-y-1.5">
                    <div className="text-[11px] text-[#B8B8C2] flex items-center gap-1">
                      <Archive className="w-3.5 h-3.5" />
                      <span>نقاط چندگانه ثبت‌شده:</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {existingSpaces.flatMap((sp) =>
                        sp.nodes.map((nd) => (
                          <span
                            key={nd.id}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#141416] text-[#D4D4DF]"
                          >
                            <span>
                              {sp.name} · {nd.name}
                            </span>
                            {sp.nodes.length > 1 && (
                              <button
                                type="button"
                                onClick={() => handleDeleteNode(sp.id, nd.id)}
                                className="text-[#F87171] hover:text-white"
                                aria-label="حذف نقطه"
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {oneTakeOpen && project && <Suspense fallback={<div className="fixed inset-0 z-[9995] bg-[#141416] flex items-center justify-center text-white">در حال آماده‌سازی دوربین...</div>}><OneTakeTourStudio
        projectId={project.id}
        title={project.title || propertyTitle || 'تور ملک'}
        propertyDraftKey={propertyDraftKey}
        propertyType={propertyType || project.propertyType}
        onClose={()=>setOneTakeOpen(false)}
        onLocalDraftSaved={info=>{if(info.frames>0){localWalkthroughRef.current=info;setLocalWalkthrough(info);emitSummary(project,tourEnabled);}}}
        onRoomViewsBuilt={async builtProject=>{
          // Keep the completed local project in the parent state even if cloud upload is unavailable.
          const localProject=await persistProject(builtProject);
          if(!isAuthenticated){
            setNotice({type:'info',text:'تور روی این دستگاه ذخیره شد؛ برای ذخیره در فضای ابری وارد حساب کاربری شوید.'});
            return;
          }
          setSyncingCloud(true);
          try{
            const cloudResult=await syncVisionProjectToCloud({
              project:localProject,
              targetPropertyId:propertyDraftKey,
              publishIfValid:false,
              onProgress:msg=>setNotice({type:'info',text:msg}),
            });
            const nextMeta={tourId:cloudResult.tour.propertyId,syncedAt:new Date().toISOString(),published:false};
            const updated=await persistProject({
              ...localProject,
              cloudSyncedTourId:nextMeta.tourId,
              cloudLastSyncedAt:nextMeta.syncedAt,
            });
            setCloudMeta(nextMeta);
            emitSummary(updated,tourEnabled,nextMeta);
            setNotice({type:'success',text:'تور و تصاویر فضاها با موفقیت در فضای ابری ذخیره شد؛ برای انتشار عمومی تأیید نهایی لازم است.'});
          }catch(err){
            setNotice({type:'error',text:err instanceof Error?err.message:'ذخیره ابری تور ناموفق بود؛ نسخه محلی محفوظ است.'});
          }finally{
            setSyncingCloud(false);
          }
        }}
      /></Suspense>}

      {/* Fullscreen Smart Walk 6-Sector Camera Portal */}
      {cameraTarget && project && activeCameraSpace && activeCameraNode && (
        <SmartWalkCameraStudio
          key={activeCameraNode.id}
          projectId={project.id}
          space={activeCameraSpace}
          node={activeCameraNode}
          requiresIosPermission={capabilities.requiresIosSensorPermission}
          focusDirections={cameraTarget.focusDirections}
          nextDestinationLabel={cameraTarget.nextDestinationLabel}
          guidedWholeHome
          onCompleteSpot={handleCompleteSpot}
          onClose={() => {
            pendingWalkEdgeRef.current = null;
            setCameraTarget(null);
          }}
        />
      )}

      {/* Fullscreen WebGL Tour Viewer Portal */}
      {viewerOpen && project && (
        <VisionTourViewer
          project={project}
          editable={viewerEditable}
          initialNodeId={viewerInitialNodeId}
          hasWebGL={capabilities.hasWebGL}
          onUpdateProject={async (next) => {
            await persistProject(next);
          }}
          onOpenPrivacyRedactor={(space, node) => {
            setViewerOpen(false);
            setPrivacyTarget({ space, node });
          }}
          onClose={() => setViewerOpen(false)}
          fullscreenPortal
        />
      )}

      {/* Privacy Redactor Modal */}
      {privacyTarget && project && (
        <PrivacyRedactorModal
          projectId={project.id}
          space={privacyTarget.space}
          node={privacyTarget.node}
          onSaved={async (redactedNodeId, newKeys) => {
            const targetSpaceId = privacyTarget.space.id;
            setPrivacyTarget(null);
            await persistProject({
              ...project,
              spaces: project.spaces.map((sp) =>
                sp.id !== targetSpaceId
                  ? sp
                  : {
                      ...sp,
                      nodes: sp.nodes.map((nd) =>
                        nd.id !== redactedNodeId
                          ? nd
                          : {
                              ...nd,
                              panoramaBlobKey: newKeys.panoramaKey,
                              lowResPanoramaBlobKey: newKeys.lowResKey,
                              thumbnailBlobKey: newKeys.thumbKey,
                              updatedAt: new Date().toISOString(),
                            }
                      ),
                    }
              ),
            });
            setNotice({ type: 'success', text: 'تغییرات محوسازی ذخیره شد.' });
          }}
          onClose={() => setPrivacyTarget(null)}
        />
      )}
    </div>
  );
}
