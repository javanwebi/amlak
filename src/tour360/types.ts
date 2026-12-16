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

export type TourCaptureMethod = 'panorama_360' | 'video_360' | 'standard_video';

export type TourPublishStatus = 'draft' | 'published';

export type PanoramaRenderMode = 'multires' | 'equirectangular';

export interface TourHotspot {
  id: string;
  type: TourHotspotType;
  label: string;
  pitch: number; // -90 to 90 degrees
  yaw: number; // -180 to 180 degrees
  targetSceneId?: string; // required for 'enter' and 'navigation'
  targetYaw?: number;
  targetPitch?: number;
  infoText?: string; // optional for 'info' hotspots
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
  id: string; // e.g. 'front_door', 'entrance_hall', 'living_room', ...
  type: TourSceneType;
  title: string; // Persian room name
  panoramaUrl: string; // equirectangular image path (e.g. /tours/{propertyId}/{sceneId}/equirect.jpg)
  previewUrl: string; // low-res fast preview path (e.g. /tours/{propertyId}/{sceneId}/preview.jpg)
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
  /** Optional 2D floor-graph placement (0..100%) for the mobile mini navigation map */
  mapX?: number;
  mapY?: number;
  /** Source capture metadata */
  sourceWidth?: number;
  sourceHeight?: number;
  processingStatus?: 'processing' | 'ready' | 'error';
  hotspots: TourHotspot[];
}

export interface NonInteractiveVideoAsset {
  id: string;
  title: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  is360Video: boolean;
  note?: string;
}

export interface VirtualTourRecord {
  id: string;
  propertyId: string;
  agencyId: string;
  agencyName: string;
  marketplaceVisible: boolean;
  status: TourPublishStatus;
  captureMethod: TourCaptureMethod;
  startSceneId: 'front_door';
  requiredScenes: ['front_door', 'entrance_hall'];
  sceneFadeDurationMs: number;
  scenes: TourScene[];
  /** Non-interactive regular videos or 360° video uploads kept strictly separate from interactive 360 scenes */
  attachedVideos: NonInteractiveVideoAsset[];
  isSampleTour?: boolean;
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
    | 'SCENE_STILL_PROCESSING';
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
  status: 'queued' | 'processing' | 'ready' | 'error';
  progress: number;
  message: string;
  createdAt: string;
  updatedAt: string;
}
