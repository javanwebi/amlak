import type { PropertyType } from '../types';

export type TourSceneType =
  | 'entrance'
  | 'hall'
  | 'hallway'
  | 'living'
  | 'kitchen'
  | 'bedroom'
  | 'bathroom'
  | 'balcony'
  | 'other';

export type TourHotspotType = 'enter' | 'navigation' | 'info';

export type TourHotspotKind = 'ground_step' | 'room_entry' | 'stairs' | 'info';

export type TourCaptureMethod = 'handheld_studio' | 'panorama_360';

export type TourPublishStatus = 'draft' | 'published';

export type PanoramaRenderMode = 'multires' | 'equirectangular';

export type TourEngineKind = 'smart_panorama' | 'spatial_3d';

export type CaptureRingType = 'horizon' | 'upper' | 'lower' | 'zenith' | 'nadir';

export interface Spatial3DMeta {
  enabled: boolean;
  status: 'unavailable' | 'queued' | 'processing' | 'ready' | 'error';
  endpointConfigured?: boolean;
  jobId?: string;
  assetUrl?: string;
  modelUrl?: string;
  manifestUrl?: string;
  previewImageUrl?: string;
  format?: 'glb' | 'splat' | 'ply' | 'points';
  registeredImages?: number;
  sparsePointsCount?: number;
  message?: string;
}

export interface CaptureSlotPlan {
  slotId: string;
  ring: CaptureRingType;
  ringLabel: string;
  targetYawDeg: number; // -180..180
  targetPitchDeg: number; // -90..90
  yawToleranceDeg: number;
  pitchToleranceDeg: number;
  required: boolean;
  orderIndex: number;
}

export interface CapturedFrameMetrics {
  sharpnessScore: number; // 0..100
  exposureScore: number; // 0..100
  meanLuma: number; // 0..255
  overexposedRatio: number; // 0..1
  underexposedRatio: number; // 0..1
  stabilityScore: number; // 0..100
  angularVelocityDegPerSec: number;
  rollDeg: number;
  dHash: string; // 16-char hex perceptual hash
  passed: boolean;
  warnings: string[];
}

export interface CapturedFrameRecord {
  slotId: string;
  ring: CaptureRingType;
  frameUrl: string;
  width: number;
  height: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  hfovDeg: number;
  vfovDeg: number;
  capturedAt: string;
  captureSource: 'mobile_sensor' | 'desktop_webcam_manual';
  metrics: CapturedFrameMetrics;
}

export interface CvDoorwayCandidate {
  id: string;
  yawDeg: number;
  pitchDeg: number;
  confidence: number; // 0..100
  suggestedLabel: string;
  suggestedTargetType: TourSceneType;
  suggestedTargetSceneId?: string;
  status: 'pending' | 'approved' | 'rejected';
}

export interface CvRoomAnalysis {
  detectedSceneType: TourSceneType;
  detectedTypeLabel: string;
  confidence: number;
  lightingSummary: string;
  doorwayCandidates: CvDoorwayCandidate[];
  notes: string[];
}

export interface StitchProcessingLog {
  timestamp: string;
  stage: 'session' | 'validation' | 'alignment' | 'stitching' | 'tiling' | 'cv_analysis' | 'error';
  level: 'info' | 'warn' | 'error';
  message: string;
}

export type CaptureSessionStatus =
  | 'capturing'
  | 'ready_to_stitch'
  | 'queued'
  | 'stitching'
  | 'completed'
  | 'needs_recapture'
  | 'error';

export interface StitchQualityReport {
  coveragePercent: number;
  overlapScore: number;
  seamErrorScore: number;
  sharpnessAverage: number;
  stitchEngine: 'node_visual' | 'opencv_bridge' | 'vision360_worker_cv_v2';
  framesCount: number;
  needsRecaptureSlotIds: string[];
  diagnosticMessage: string;
}

export interface TourCaptureSession {
  sessionId: string;
  propertyId: string;
  roomId: string;
  roomType: TourSceneType;
  roomName: string;
  capturePlan: CaptureSlotPlan[];
  estimatedHfovDeg: number;
  estimatedVfovDeg: number;
  frames: CapturedFrameRecord[];
  coveragePercent: number;
  stitchingStatus: CaptureSessionStatus;
  retryCount: number;
  lastError?: string;
  qualityReport?: StitchQualityReport;
  cvAnalysis?: CvRoomAnalysis;
  processingLogs: StitchProcessingLog[];
  activeJobId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TourHotspot {
  id: string;
  type: TourHotspotType;
  kind?: TourHotspotKind;
  label: string;
  pitch: number; // -90 to 90 degrees
  yaw: number; // -180 to 180 degrees
  targetSceneId?: string; // required for 'enter' and 'navigation'
  sourceNodeId?: string;
  targetNodeId?: string;
  targetYaw?: number;
  targetPitch?: number;
  preserveHeading?: boolean;
  infoText?: string; // optional for 'info' hotspots
  suggestedByCv?: boolean;
  approved?: boolean;
}

export interface TourMultiResConfig {
  basePath: string; // e.g. /tours/{propertyId}/{sceneId}
  path: string; // e.g. /%l/%s%y_%x
  fallbackPath: string; // e.g. /fallback/%s
  extension: 'jpg' | 'webp';
  tileResolution: number; // e.g. 512
  maxLevel: number; // e.g. 2
  cubeResolution: number; // e.g. 1024
}

export interface TourScene {
  id: string; // e.g. 'front_door', 'entrance_hall', 'living_room', or node id
  type: TourSceneType;
  title: string; // Persian room/space name
  spaceId?: string;
  spaceName?: string;
  nodeName?: string;
  panoramaUrl: string; // equirectangular image path
  previewUrl: string; // low-res fast preview path
  renderMode: PanoramaRenderMode;
  multiRes?: TourMultiResConfig;
  initialYaw: number;
  initialPitch: number;
  initialHfov: number;
  minYaw?: number;
  maxYaw?: number;
  minPitch?: number;
  maxPitch?: number;
  minHfov?: number;
  maxHfov?: number;
  mapX?: number;
  mapY?: number;
  sourceWidth?: number;
  sourceHeight?: number;
  coveragePercent?: number;
  isComplete360?: boolean;
  processingStatus?: 'processing' | 'ready' | 'needs_recapture' | 'error';
  stitchEngine?: string;
  sessionId?: string;
  stitchQuality?: StitchQualityReport;
  cvAnalysis?: CvRoomAnalysis;
  hotspots: TourHotspot[];
}

export interface PublishedTourSnapshot {
  propertyType?: PropertyType;
  engine?: TourEngineKind;
  startSceneId: 'front_door';
  sceneFadeDurationMs?: number;
  scenes: TourScene[];
  publishedAt: string;
}

export interface VirtualTourRecord {
  id: string;
  propertyId: string;
  agencyId: string;
  agencyName: string;
  marketplaceVisible: boolean;
  status: TourPublishStatus;
  captureMethod: TourCaptureMethod;
  engine?: TourEngineKind;
  propertyType?: PropertyType;
  spatial3d?: Spatial3DMeta;
  startSceneId: 'front_door';
  requiredScenes: string[];
  sceneFadeDurationMs: number;
  scenes: TourScene[];
  /** Preserves the last verified published tour if the owner starts editing a draft replacement */
  publishedSnapshot?: PublishedTourSnapshot;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
}

export interface TourValidationIssue {
  code:
    | 'MISSING_FRONT_DOOR'
    | 'MISSING_ENTRANCE_HALL'
    | 'INVALID_START_SCENE'
    | 'MISSING_ENTRY_HOTSPOT'
    | 'BROKEN_HOTSPOT_TARGET'
    | 'UNREACHABLE_SCENE'
    | 'MISSING_PANORAMA_MEDIA'
    | 'DUPLICATE_SCENE_ID'
    | 'SCENE_STILL_PROCESSING'
    | 'SCENE_NEEDS_RECAPTURE'
    | 'SCENE_INCOMPLETE_360'
    | 'MISSING_CONNECTED_SCENE';
  severity: 'error' | 'warning';
  sceneId?: string;
  hotspotId?: string;
  message: string;
}

export interface TourValidationResult {
  valid: boolean;
  canPublish: boolean;
  reachableSceneIds: string[];
  unreachableSceneIds: string[];
  missingRequiredSceneIds: string[];
  issues: TourValidationIssue[];
}

export interface CaptureChecklistStep {
  sceneId: string;
  type: TourSceneType;
  title: string;
  required: boolean;
  order: number;
  guidance: string;
  cameraHeightTip: string;
}

export interface TourProcessingJob {
  id: string;
  propertyId: string;
  sceneId: string;
  sessionId?: string;
  status: 'queued' | 'processing' | 'ready' | 'needs_recapture' | 'error';
  progress: number;
  message: string;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface LegacyMigrationAuditRecord {
  id: string;
  migratedAt: string;
  deletedLegacyTourIds: string[];
  clearedPropertyTour3dIds: string[];
  deletedDiskPaths: string[];
  preservedPropertyCount: number;
  preservedUserCount: number;
  preservedAdvisorCount: number;
  note: string;
}
