import type {
  BlobAssetRecord,
  VisionFrameRecord,
  VisionProject,
} from '../types';

/**
 * Storage abstraction decoupled from UI components so v1 uses local IndexedDB
 * offline persistence and future releases can plug in a Supabase Storage/DB adapter
 * without rewriting studio, camera, or viewer workflows.
 */
export interface VisionStorageAdapter {
  readonly driverName: 'indexeddb' | 'supabase_future';
  listProjects(): Promise<VisionProject[]>;
  getProject(projectId: string): Promise<VisionProject | null>;
  saveProject(project: VisionProject): Promise<void>;
  deleteProject(projectId: string): Promise<void>;
  listFramesBySpace(projectId: string, spaceId: string): Promise<VisionFrameRecord[]>;
  saveFrame(frame: VisionFrameRecord, blob: Blob): Promise<void>;
  deleteFrame(frameId: string, blobKey: string): Promise<void>;
  deleteSpaceAssets(projectId: string, spaceId: string): Promise<void>;
  saveBlobAsset(record: BlobAssetRecord): Promise<void>;
  getBlobAsset(key: string): Promise<BlobAssetRecord | null>;
  deleteBlobAsset(key: string): Promise<void>;
}
