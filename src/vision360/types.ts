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
  | 'staircase';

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
  { preset: 'hallway', labelFa: 'راهرو', defaultTargetSlots: 18 },
  { preset: 'living_room', labelFa: 'پذیرایی', defaultTargetSlots: 22 },
  { preset: 'kitchen', labelFa: 'آشپزخانه', defaultTargetSlots: 20 },
  { preset: 'bedroom', labelFa: 'اتاق خواب', defaultTargetSlots: 20 },
  { preset: 'bathroom', labelFa: 'سرویس بهداشتی', defaultTargetSlots: 16 },
  { preset: 'balcony', labelFa: 'بالکن', defaultTargetSlots: 16 },
  { preset: 'parking', labelFa: 'پارکینگ', defaultTargetSlots: 18 },
  { preset: 'staircase', labelFa: 'راه‌پله', defaultTargetSlots: 16 },
] as const;

export const SPACE_PRESET_LABELS: Record<VisionSpacePreset, string> = {
  building_facade: 'نمای ساختمان',
  front_door: 'درب ورودی',
  lobby: 'لابی',
  hallway: 'راهرو',
  living_room: 'پذیرایی',
  kitchen: 'آشپزخانه',
  bedroom: 'اتاق خواب',
  bathroom: 'سرویس بهداشتی',
  balcony: 'بالکن',
  parking: 'پارکینگ',
  staircase: 'راه‌پله',
};

export type CaptureRing = 'horizon' | 'upper' | 'lower' | 'zenith' | 'nadir';

export type HotspotKind = 'doorway' | 'hall' | 'stairs' | 'info';

export interface VisionHotspot {
  id: string;
  projectId: string;
  sourceSceneId: string;
  targetSceneId?: string;
  yaw: number;
  pitch: number;
  targetYaw?: number;
  targetPitch?: number;
  kind: HotspotKind;
  label: string;
  description?: string;
  suggestedByCv?: boolean;
  approvedByOwner?: boolean;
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
  passed: boolean;
  warnings: string[];
}

export interface VisionFrameRecord {
  id: string;
  projectId: string;
  spaceId: string;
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
}

export interface StitchDiagnostics {
  engine: 'vision360_worker_cv_v1';
  processedAt: string;
  durationMs: number;
  frameCount: number;
  totalKeypoints: number;
  matchedPairs: number;
  ransacInliers: number;
  meanReprojectionErrorDeg: number;
  exposureAdjusted: boolean;
  lensDistortionK1: number;
  outputWidth: number;
  outputHeight: number;
  seamErrorScore: number;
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

export interface VisionSpace {
  id: string;
  projectId: string;
  preset: VisionSpacePreset;
  name: string;
  orderIndex: number;
  isMandatoryStart: boolean;
  status: SpaceStatus;
  initialYaw: number;
  initialPitch: number;
  initialHfov: number;
  panoramaBlobKey?: string;
  thumbnailBlobKey?: string;
  coverage?: CoverageReport;
  stitchDiagnostics?: StitchDiagnostics;
  errorMessage?: string;
  updatedAt: string;
}

export interface VisionProject {
  id: string;
  propertyDraftKey?: string;
  title: string;
  neighborhood?: string;
  status: 'draft' | 'ready' | 'deferred';
  activeSpaceId?: string;
  spaces: VisionSpace[];
  hotspots: VisionHotspot[];
  createdAt: string;
  updatedAt: string;
}

export interface BlobAssetRecord {
  key: string;
  projectId: string;
  spaceId: string;
  kind: 'frame' | 'panorama' | 'thumbnail';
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
