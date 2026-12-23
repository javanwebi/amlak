import type { PropertyType } from '../types';

export type VisionSpacePreset =
  | 'building_facade'
  | 'front_door'
  | 'lobby'
  | 'hallway'
  | 'living_room'
  | 'kitchen'
  | 'bedroom'
  | 'bathroom'
  | 'balcony'
  | 'parking'
  | 'staircase'
  | 'site_overview'
  | 'courtyard'
  | 'shop_floor'
  | 'office_room'
  | 'other_space';

export interface SpacePresetDefinition {
  preset: VisionSpacePreset;
  labelFa: string;
  mandatoryStart?: boolean;
  defaultTargetSlots: number;
}

export const VISION_SPACE_PRESETS: readonly SpacePresetDefinition[] = [
  { preset: 'building_facade', labelFa: 'نمای ساختمان', defaultTargetSlots: 12 },
  { preset: 'front_door', labelFa: 'درب ورودی', mandatoryStart: true, defaultTargetSlots: 18 },
  { preset: 'lobby', labelFa: 'لابی', defaultTargetSlots: 20 },
  { preset: 'hallway', labelFa: 'هال ورودی / مسیر', defaultTargetSlots: 18 },
  { preset: 'living_room', labelFa: 'هال و پذیرایی', defaultTargetSlots: 22 },
  { preset: 'kitchen', labelFa: 'آشپزخانه', defaultTargetSlots: 20 },
  { preset: 'bedroom', labelFa: 'اتاق خواب', defaultTargetSlots: 20 },
  { preset: 'bathroom', labelFa: 'سرویس بهداشتی / حمام', defaultTargetSlots: 16 },
  { preset: 'balcony', labelFa: 'بالکن / تراس', defaultTargetSlots: 16 },
  { preset: 'parking', labelFa: 'پارکینگ / انباری', defaultTargetSlots: 18 },
  { preset: 'staircase', labelFa: 'راه‌پله / خروجی', defaultTargetSlots: 16 },
  { preset: 'site_overview', labelFa: 'مرکز زمین / محوطه', defaultTargetSlots: 18 },
  { preset: 'courtyard', labelFa: 'حیاط / باغچه', defaultTargetSlots: 18 },
  { preset: 'shop_floor', labelFa: 'فضای اصلی مغازه', defaultTargetSlots: 18 },
  { preset: 'office_room', labelFa: 'اتاق اداری / مدیریت', defaultTargetSlots: 18 },
  { preset: 'other_space', labelFa: 'فضای دیگر', defaultTargetSlots: 18 },
] as const;

export const SPACE_PRESET_LABELS: Record<VisionSpacePreset, string> = {
  building_facade: 'نمای ساختمان',
  front_door: 'درب ورودی',
  lobby: 'لابی',
  hallway: 'هال ورودی / مسیر',
  living_room: 'پذیرایی',
  kitchen: 'آشپزخانه',
  bedroom: 'اتاق خواب',
  bathroom: 'سرویس بهداشتی',
  balcony: 'بالکن',
  parking: 'پارکینگ',
  staircase: 'راه‌پله',
  site_overview: 'مرکز محوطه',
  courtyard: 'حیاط / باغچه',
  shop_floor: 'فضای اصلی مغازه',
  office_room: 'اتاق کار',
  other_space: 'فضای دیگر',
};

export type CaptureDirection = 'front' | 'right' | 'back' | 'left' | 'ceiling' | 'floor';

export type DirectionStatus = 'unregistered' | 'capturing' | 'needs_fix' | 'approved';

export const CAPTURE_DIRECTIONS_META: ReadonlyArray<{
  direction: CaptureDirection;
  labelFa: string;
  shortHintFa: string;
  targetYawDeg: number;
  targetPitchDeg: number;
  ring: CaptureRing;
}> = [
  {
    direction: 'front',
    labelFa: 'جلو',
    shortHintFa: 'مستقیم روبه‌رو در سطح چشم',
    targetYawDeg: 0,
    targetPitchDeg: 0,
    ring: 'horizon',
  },
  {
    direction: 'right',
    labelFa: 'راست',
    shortHintFa: '۹۰ درجه چرخش به راست در همان نقطه',
    targetYawDeg: 90,
    targetPitchDeg: 0,
    ring: 'horizon',
  },
  {
    direction: 'back',
    labelFa: 'پشت',
    shortHintFa: '۱۸۰ درجه پشت سر در همان نقطه',
    targetYawDeg: 180,
    targetPitchDeg: 0,
    ring: 'horizon',
  },
  {
    direction: 'left',
    labelFa: 'چپ',
    shortHintFa: '۹۰ درجه به چپ در همان نقطه',
    targetYawDeg: -90,
    targetPitchDeg: 0,
    ring: 'horizon',
  },
  {
    direction: 'ceiling',
    labelFa: 'سقف',
    shortHintFa: 'گوشی را در جای خود به سمت بالا بگیرید',
    targetYawDeg: 0,
    targetPitchDeg: 78,
    ring: 'zenith',
  },
  {
    direction: 'floor',
    labelFa: 'کف',
    shortHintFa: 'گوشی را در جای خود به سمت زمین بگیرید',
    targetYawDeg: 0,
    targetPitchDeg: -78,
    ring: 'nadir',
  },
];

export interface DirectionSlotState {
  direction: CaptureDirection;
  labelFa: string;
  targetYawDeg: number;
  targetPitchDeg: number;
  status: DirectionStatus;
  primaryFrameId?: string;
  supplementalFrameIds: string[];
  issueReasonFa?: string;
  thumbnailBlobKey?: string;
}

export interface CameraLensInfo {
  deviceId: string;
  label: string;
  kind: 'ultra_wide' | 'wide' | 'tele' | 'unknown';
  estimatedZoomLabel: string;
  estimatedHfovDeg: number;
  calibrated?: boolean;
  calibratedAt?: string;
}

export interface CalibrationProfile {
  deviceId: string;
  lensKind: CameraLensInfo['kind'];
  hfovDeg: number;
  vfovDeg: number;
  k1: number;
  k2: number;
  source: 'runtime_stream' | 'stored' | 'default';
  calibratedAt: string;
}

export type CaptureRing = 'horizon' | 'upper' | 'lower' | 'zenith' | 'nadir';

export type HotspotKind =
  | 'ground_step'
  | 'room_entry'
  | 'doorway'
  | 'hall'
  | 'stairs'
  | 'info';

export interface VisionHotspot {
  id: string;
  projectId: string;
  /** Space id containing this hotspot (legacy & space lookup) */
  sourceSceneId: string;
  /** Target space id (legacy & space lookup) */
  targetSceneId?: string;
  /** Specific node id where this hotspot appears */
  sourceNodeId?: string;
  /** Target capture node id when clicked */
  targetNodeId?: string;
  yaw: number;
  pitch: number;
  targetYaw?: number;
  targetPitch?: number;
  /** True for Street View forward ground arrows: keep visitor viewing azimuth */
  preserveHeading?: boolean;
  /** Room type badge icon preset when kind is room_entry */
  roomPreset?: VisionSpacePreset;
  /** Arrow icon bearing offset in degrees (0 = forward/up) */
  arrowBearingDeg?: number;
  kind: HotspotKind;
  label: string;
  description?: string;
  suggestedByCv?: boolean;
  approvedByOwner?: boolean;
  /** Short forward walking clip recorded when owner moved between these spots */
  transitionVideoBlobKey?: string;
  transitionDurationSec?: number;
  transitionType?: 'video_forward' | 'crossfade';
}

export interface VisionFrameMetrics {
  sharpnessScore: number;
  lumaMean: number;
  overexposedRatio: number;
  underexposedRatio: number;
  stabilityScore: number;
  angularVelocityDegPerSec: number;
  keypointCount: number;
  overlapEstimatePct: number;
  dHash?: string;
  isDuplicate?: boolean;
  blankWallRisk?: boolean;
  glareRisk?: boolean;
  passed: boolean;
  warnings: string[];
}

export interface VisionFrameRecord {
  id: string;
  projectId: string;
  spaceId: string;
  /** Multi-node id inside the space */
  nodeId?: string;
  /** Explicit 6-direction tile key if captured in guided 6-direction mode */
  direction?: CaptureDirection;
  slotId: string;
  ring: CaptureRing;
  sensorYawDeg: number;
  sensorPitchDeg: number;
  sensorRollDeg: number;
  refinedYawDeg?: number;
  refinedPitchDeg?: number;
  refinedRollDeg?: number;
  hfovDeg: number;
  vfovDeg: number;
  width: number;
  height: number;
  imageBlobKey: string;
  metrics: VisionFrameMetrics;
  capturedAt: string;
}

export interface MissingCoverageSector {
  ring: CaptureRing;
  yawDeg: number;
  pitchDeg: number;
  labelFa: string;
  suggestedDirection?: CaptureDirection;
}

export interface CoverageReport {
  coveragePercent: number;
  isComplete360: boolean;
  gridCols: number;
  gridRows: number;
  /** Row-major 0/1 coverage mask encoded as string ('0' or '1') */
  sectorMask: string;
  missingSectors: MissingCoverageSector[];
  coveredHorizonPct: number;
  coveredUpperPct: number;
  coveredLowerPct: number;
  hasZenith: boolean;
  hasNadir: boolean;
  /** Per-direction coverage across the 6 conceptual standing sectors */
  sectorCoverage?: Record<
    CaptureDirection,
    {
      covered: boolean;
      coveragePct: number;
      issueFa?: string;
    }
  >;
}

export interface StitchDiagnostics {
  engine:
    | 'vision360_worker_cv_v1'
    | 'vision360_worker_cv_v2'
    | 'vision360_worker_cv_v3'
    | 'vision360_worker_cv_v4'
    | 'opencv_wasm_hybrid_v1';
  processedAt: string;
  durationMs: number;
  frameCount: number;
  totalKeypoints: number;
  matchedPairs: number;
  ransacInliers: number;
  meanReprojectionErrorDeg: number;
  exposureAdjusted: boolean;
  colorLeveled?: boolean;
  blendBands?: number;
  wasmAccelerated?: boolean;
  lensDistortionK1: number;
  outputWidth: number;
  outputHeight: number;
  seamErrorScore: number;
  seamConsistencyScore?: number;
  alignedFramesCount?: number;
  alignedFrameRatio?: number;
  qualityStatus?: 'verified' | 'partial' | 'invalid';
  qualityIssuesFa?: string[];
  doorwayCandidatesYaw: number[];
}

export type SpaceStatus =
  | 'draft'
  | 'capturing'
  | 'needs_recapture'
  | 'processing'
  | 'ready_partial'
  | 'ready_360'
  | 'error';

export interface VisionCaptureNode {
  id: string;
  projectId: string;
  spaceId: string;
  name: string;
  orderIndex: number;
  status: SpaceStatus;
  directions: Record<CaptureDirection, DirectionSlotState>;
  supplementalFrameIds: string[];
  initialYaw: number;
  initialPitch: number;
  initialHfov: number;
  /** Full resolution 2:1 equirectangular JPEG blob key */
  panoramaBlobKey?: string;
  /** Lightweight progressive preview JPEG blob key (loaded instantaneously first) */
  lowResPanoramaBlobKey?: string;
  thumbnailBlobKey?: string;
  coverage?: CoverageReport;
  stitchDiagnostics?: StitchDiagnostics;
  privacyMasked?: boolean;
  confirmed?: boolean;
  errorMessage?: string;
  updatedAt: string;
}

export interface VisionSpace {
  id: string;
  projectId: string;
  preset: VisionSpacePreset;
  name: string;
  orderIndex: number;
  isMandatoryStart: boolean;
  /** Mandatory in linear property workflow (front door, entry path, living room) */
  isMandatoryWorkflow?: boolean;
  /** Can be marked false if this room does not exist in the property */
  existsInProperty: boolean;
  /** Owner checked/confirmed this space */
  confirmed: boolean;
  status: SpaceStatus;
  initialYaw: number;
  initialPitch: number;
  initialHfov: number;
  /** Ordered multi-point capture positions inside this space */
  nodes: VisionCaptureNode[];
  /** Synced with entry node for quick space summary & v1 compatibility */
  panoramaBlobKey?: string;
  lowResPanoramaBlobKey?: string;
  thumbnailBlobKey?: string;
  coverage?: CoverageReport;
  stitchDiagnostics?: StitchDiagnostics;
  /** Qualitative space-size hint inferred from visual overlap/viewpoint spread (never fabricated meters) */
  scaleHint?: 'compact' | 'large';
  suggestedExtraPoints?: number;
  errorMessage?: string;
  updatedAt: string;
}

export type WorkflowStage =
  | 'entrance'
  | 'entry_path'
  | 'living_room'
  | 'kitchen'
  | 'bedrooms'
  | 'other_spaces'
  | 'coverage_review'
  | 'preview'
  | 'amenities'
  | 'complete';

export interface VisionProject {
  id: string;
  propertyDraftKey?: string;
  propertyType?: PropertyType;
  cloudSyncedTourId?: string;
  cloudLastSyncedAt?: string;
  calibrationProfile?: CalibrationProfile;
  title: string;
  neighborhood?: string;
  status: 'draft' | 'ready' | 'deferred';
  activeSpaceId?: string;
  activeNodeId?: string;
  workflowStage?: WorkflowStage;
  supplementalAmenities?: string[];
  ownerPublishApproved?: boolean;
  spaces: VisionSpace[];
  hotspots: VisionHotspot[];
  createdAt: string;
  updatedAt: string;
}

export interface BlobAssetRecord {
  key: string;
  projectId: string;
  spaceId: string;
  nodeId?: string;
  kind: 'frame' | 'panorama' | 'panorama_preview' | 'thumbnail' | 'transition_video' | 'walkthrough_keyframe' | 'walkthrough_manifest' | 'walkthrough_video';
  mimeType: string;
  sizeBytes: number;
  blob: Blob;
  createdAt: string;
}

export interface DeviceCapabilities {
  checkedAt: string;
  isSecureContext: boolean;
  hasMediaDevices: boolean;
  hasImageCapture: boolean;
  hasDeviceOrientation: boolean;
  hasDeviceMotion: boolean;
  requiresIosSensorPermission: boolean;
  hasWebGL: boolean;
  hasWebWorker: boolean;
  hasOffscreenCanvas: boolean;
  hasIndexedDB: boolean;
  hardwareConcurrency: number;
  deviceMemoryGb: number | null;
  connectionType: string;
  saveDataMode: boolean;
  performanceTier: 'high' | 'balanced' | 'low';
  recommendedOutputWidth: number;
  recommendedOutputHeight: number;
  canRunInBrowserStitch: boolean;
  warnings: string[];
}

export interface StitchProgressEvent {
  stage:
    | 'decoding'
    | 'keypoints'
    | 'matching'
    | 'ransac'
    | 'projection'
    | 'blending'
    | 'coverage'
    | 'encoding';
  stageLabelFa: string;
  percent: number;
  detailFa?: string;
}

export interface ZipManifestV1 {
  schemaVersion: '1.0.0';
  app: 'BamYazd Vision 360';
  exportedAt: string;
  project: {
    id: string;
    title: string;
    neighborhood?: string;
    propertyDraftKey?: string;
    createdAt: string;
    updatedAt: string;
  };
  entrySceneId: string;
  scenes: Array<{
    id: string;
    preset: VisionSpacePreset;
    name: string;
    orderIndex: number;
    isMandatoryStart: boolean;
    status: SpaceStatus;
    initialYaw: number;
    initialPitch: number;
    initialHfov: number;
    panoramaPath?: string;
    thumbnailPath?: string;
    sourceFrames: Array<{
      id: string;
      slotId: string;
      ring: CaptureRing;
      path: string;
      sensorYawDeg: number;
      sensorPitchDeg: number;
      sensorRollDeg: number;
      refinedYawDeg?: number;
      refinedPitchDeg?: number;
      refinedRollDeg?: number;
      hfovDeg: number;
      vfovDeg: number;
      width: number;
      height: number;
      metrics: VisionFrameMetrics;
      capturedAt: string;
    }>;
    coverage?: CoverageReport;
    stitchDiagnostics?: StitchDiagnostics;
  }>;
  hotspots: VisionHotspot[];
}

export interface ZipManifestV2 {
  schemaVersion: '2.0.0';
  app: 'BamYazd Vision 360';
  exportedAt: string;
  includesRawFrames: boolean;
  project: {
    id: string;
    title: string;
    neighborhood?: string;
    propertyDraftKey?: string;
    workflowStage?: WorkflowStage;
    supplementalAmenities?: string[];
    ownerPublishApproved?: boolean;
    createdAt: string;
    updatedAt: string;
  };
  entrySpaceId: string;
  entryNodeId: string;
  spaces: Array<{
    id: string;
    preset: VisionSpacePreset;
    name: string;
    orderIndex: number;
    isMandatoryStart: boolean;
    isMandatoryWorkflow?: boolean;
    existsInProperty: boolean;
    confirmed: boolean;
    nodes: Array<{
      id: string;
      name: string;
      orderIndex: number;
      status: SpaceStatus;
      initialYaw: number;
      initialPitch: number;
      initialHfov: number;
      panoramaPath?: string;
      lowResPanoramaPath?: string;
      thumbnailPath?: string;
      privacyMasked?: boolean;
      confirmed?: boolean;
      directions: Record<CaptureDirection, DirectionSlotState>;
      supplementalFrameIds: string[];
      sourceFrames: Array<{
        id: string;
        nodeId: string;
        direction?: CaptureDirection;
        slotId: string;
        ring: CaptureRing;
        path?: string;
        sensorYawDeg: number;
        sensorPitchDeg: number;
        sensorRollDeg: number;
        refinedYawDeg?: number;
        refinedPitchDeg?: number;
        refinedRollDeg?: number;
        hfovDeg: number;
        vfovDeg: number;
        width: number;
        height: number;
        metrics: VisionFrameMetrics;
        capturedAt: string;
      }>;
      coverage?: CoverageReport;
      stitchDiagnostics?: StitchDiagnostics;
    }>;
  }>;
  hotspots: VisionHotspot[];
}
