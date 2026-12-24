import type { PropertyType } from '../../types';
import type {
  BlobAssetRecord,
  VisionFrameRecord,
  VisionProject,
  VisionSpace,
  VisionSpacePreset,
} from '../types';
import type { VisionStorageAdapter } from './storageAdapter';
import {
  createDefaultCaptureNode,
  getPropertySpacePlan,
  normalizeVisionProject,
} from '../cv/navigationGraph';

const DB_NAME = 'bamyazd_vision360_db';
const DB_VERSION = 2;
const STORE_PROJECTS = 'projects';
const STORE_FRAMES = 'frames';
const STORE_BLOBS = 'blobs';

function openVisionDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB در این مرورگر در دسترس نیست.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const projects = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        projects.createIndex('by_draft_key', 'propertyDraftKey', { unique: false });
        projects.createIndex('by_updated', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_FRAMES)) {
        const frames = db.createObjectStore(STORE_FRAMES, { keyPath: 'id' });
        frames.createIndex('by_project_space', ['projectId', 'spaceId'], { unique: false });
        frames.createIndex('by_project_node', ['projectId', 'spaceId', 'nodeId'], { unique: false });
        frames.createIndex('by_project', 'projectId', { unique: false });
      } else {
        const framesStore = req.transaction?.objectStore(STORE_FRAMES);
        if (framesStore && !framesStore.indexNames.contains('by_project_node')) {
          framesStore.createIndex('by_project_node', ['projectId', 'spaceId', 'nodeId'], { unique: false });
        }
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        const blobs = db.createObjectStore(STORE_BLOBS, { keyPath: 'key' });
        blobs.createIndex('by_project_space', ['projectId', 'spaceId'], { unique: false });
        blobs.createIndex('by_project', 'projectId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('خطا در باز کردن پایگاه داده مرورگر.'));
  });
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('خطا در عملیات ذخیره‌سازی محلی.'));
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('تراکنش IndexedDB ناموفق بود.'));
    tx.onabort = () => reject(tx.error || new Error('تراکنش IndexedDB لغو شد.'));
  });
}

export class IndexedDbVisionStore implements VisionStorageAdapter {
  readonly driverName = 'indexeddb' as const;

  async listProjects(): Promise<VisionProject[]> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const all = await idbRequest(tx.objectStore(STORE_PROJECTS).getAll() as IDBRequest<VisionProject[]>);
      await waitTx(tx);
      return all.map(normalizeVisionProject).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    } finally {
      db.close();
    }
  }

  async getProject(projectId: string): Promise<VisionProject | null> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const found = await idbRequest(
        tx.objectStore(STORE_PROJECTS).get(projectId) as IDBRequest<VisionProject | undefined>
      );
      await waitTx(tx);
      return found ? normalizeVisionProject(found) : null;
    } finally {
      db.close();
    }
  }

  async getLatestProjectByDraftKey(draftKey: string): Promise<VisionProject | null> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readonly');
      const idx = tx.objectStore(STORE_PROJECTS).index('by_draft_key');
      const matches = await idbRequest(idx.getAll(draftKey) as IDBRequest<VisionProject[]>);
      await waitTx(tx);
      if (matches.length === 0) return null;
      const latest = matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      return normalizeVisionProject(latest);
    } finally {
      db.close();
    }
  }

  async saveProject(project: VisionProject): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).put({
        ...normalizeVisionProject(project),
        updatedAt: new Date().toISOString(),
      });
      await waitTx(tx);
    } finally {
      db.close();
    }
  }

  async deleteProject(projectId: string): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction([STORE_PROJECTS, STORE_FRAMES, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_PROJECTS).delete(projectId);

      const frameKeys = await idbRequest(
        tx.objectStore(STORE_FRAMES).index('by_project').getAllKeys(projectId)
      );
      for (const k of frameKeys) {
        tx.objectStore(STORE_FRAMES).delete(k);
      }

      const blobKeys = await idbRequest(
        tx.objectStore(STORE_BLOBS).index('by_project').getAllKeys(projectId)
      );
      for (const k of blobKeys) {
        tx.objectStore(STORE_BLOBS).delete(k);
      }

      await waitTx(tx);
    } finally {
      db.close();
    }
  }

  async listFramesBySpace(projectId: string, spaceId: string): Promise<VisionFrameRecord[]> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_FRAMES, 'readonly');
      const idx = tx.objectStore(STORE_FRAMES).index('by_project_space');
      const rows = await idbRequest(
        idx.getAll(IDBKeyRange.only([projectId, spaceId])) as IDBRequest<VisionFrameRecord[]>
      );
      await waitTx(tx);
      return rows.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
    } finally {
      db.close();
    }
  }

  async listFramesByNode(projectId: string, spaceId: string, nodeId: string): Promise<VisionFrameRecord[]> {
    const allInSpace = await this.listFramesBySpace(projectId, spaceId);
    const matching = allInSpace.filter((f) => f.nodeId === nodeId || (!f.nodeId && nodeId.endsWith('_node_1')));
    return matching.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  }

  async saveFrame(frame: VisionFrameRecord, blob: Blob): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction([STORE_FRAMES, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_FRAMES).put(frame);
      const blobRecord: BlobAssetRecord = {
        key: frame.imageBlobKey,
        projectId: frame.projectId,
        spaceId: frame.spaceId,
        nodeId: frame.nodeId,
        kind: 'frame',
        mimeType: blob.type || 'image/jpeg',
        sizeBytes: blob.size,
        blob,
        createdAt: frame.capturedAt,
      };
      tx.objectStore(STORE_BLOBS).put(blobRecord);
      await waitTx(tx);
    } finally {
      db.close();
    }
  }

  async deleteFrame(frameId: string, blobKey: string): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction([STORE_FRAMES, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_FRAMES).delete(frameId);
      tx.objectStore(STORE_BLOBS).delete(blobKey);
      await waitTx(tx);
    } finally {
      db.close();
    }
  }

  async deleteNodeAssets(projectId: string, spaceId: string, nodeId: string): Promise<void> {
    const frames = await this.listFramesByNode(projectId, spaceId, nodeId);
    const db = await openVisionDb();
    try {
      const tx = db.transaction([STORE_FRAMES, STORE_BLOBS], 'readwrite');
      for (const f of frames) {
        tx.objectStore(STORE_FRAMES).delete(f.id);
        tx.objectStore(STORE_BLOBS).delete(f.imageBlobKey);
      }
      tx.objectStore(STORE_BLOBS).delete(`${projectId}:${spaceId}:${nodeId}:panorama`);
      tx.objectStore(STORE_BLOBS).delete(`${projectId}:${spaceId}:${nodeId}:panorama_preview`);
      tx.objectStore(STORE_BLOBS).delete(`${projectId}:${spaceId}:${nodeId}:thumbnail`);
      await waitTx(tx);
    } finally {
      db.close();
    }
  }

  async deleteSpaceAssets(projectId: string, spaceId: string): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction([STORE_FRAMES, STORE_BLOBS], 'readwrite');
      const frameKeys = await idbRequest(
        tx.objectStore(STORE_FRAMES).index('by_project_space').getAllKeys(IDBKeyRange.only([projectId, spaceId]))
      );
      for (const k of frameKeys) tx.objectStore(STORE_FRAMES).delete(k);

      const blobKeys = await idbRequest(
        tx.objectStore(STORE_BLOBS).index('by_project_space').getAllKeys(IDBKeyRange.only([projectId, spaceId]))
      );
      for (const k of blobKeys) tx.objectStore(STORE_BLOBS).delete(k);

      await waitTx(tx);
    } finally {
      db.close();
    }
  }

  /** Commit media and its manifest/pointer together so a partial write never replaces a recoverable draft. */
  async saveBlobAssets(records: BlobAssetRecord[]): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_BLOBS, 'readwrite');
      const completion = waitTx(tx);
      try {
        for (const record of records) tx.objectStore(STORE_BLOBS).put(record);
      } catch (error) {
        tx.abort();
        await completion.catch(() => undefined);
        throw error;
      }
      await completion;
    } finally { db.close(); }
  }

  async saveBlobAsset(record: BlobAssetRecord): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_BLOBS, 'readwrite');
      tx.objectStore(STORE_BLOBS).put(record);
      await waitTx(tx);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'QuotaExceededError') {
        throw new Error(
          'حافظه مرورگر پر شده است. لطفاً از بخش ابزارهای اختیاری خروجی ZIP بگیرید یا تصاویر خام را پاک کنید.'
        );
      }
      throw err;
    } finally {
      db.close();
    }
  }

  async saveTransitionVideo(params: {
    projectId: string;
    spaceId: string;
    fromNodeId: string;
    toNodeId: string;
    blob: Blob;
  }): Promise<string> {
    const key = `tr:${params.projectId}:${params.fromNodeId}:${params.toNodeId}`;
    await this.saveBlobAsset({
      key,
      projectId: params.projectId,
      spaceId: params.spaceId,
      nodeId: params.fromNodeId,
      kind: 'transition_video',
      mimeType: params.blob.type || 'video/webm',
      sizeBytes: params.blob.size,
      blob: params.blob,
      createdAt: new Date().toISOString(),
    });
    return key;
  }

  async deleteRawFramesForNode(projectId: string, spaceId: string, nodeId: string): Promise<number> {
    const frames = await this.listFramesByNode(projectId, spaceId, nodeId);
    if (frames.length === 0) return 0;
    const db = await openVisionDb();
    try {
      const tx = db.transaction([STORE_FRAMES, STORE_BLOBS], 'readwrite');
      for (const f of frames) {
        tx.objectStore(STORE_FRAMES).delete(f.id);
        tx.objectStore(STORE_BLOBS).delete(f.imageBlobKey);
      }
      await waitTx(tx);
      return frames.length;
    } finally {
      db.close();
    }
  }

  async getBlobAsset(key: string): Promise<BlobAssetRecord | null> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const found = await idbRequest(
        tx.objectStore(STORE_BLOBS).get(key) as IDBRequest<BlobAssetRecord | undefined>
      );
      await waitTx(tx);
      return found ?? null;
    } finally {
      db.close();
    }
  }

  async getProjectStorageUsageBytes(projectId: string): Promise<number> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const records = await idbRequest(
        tx.objectStore(STORE_BLOBS).index('by_project').getAll(projectId) as IDBRequest<BlobAssetRecord[]>
      );
      await waitTx(tx);
      return records.reduce((acc, r) => acc + (r.sizeBytes || 0), 0);
    } finally {
      db.close();
    }
  }
}

export const visionDb = new IndexedDbVisionStore();

/**
 * Tracks Blob ObjectURLs bound to active viewer scenes or thumbnail grids and
 * guarantees deterministic URL.revokeObjectURL cleanup to keep smartphone RAM bounded.
 */
export class ObjectUrlRegistry {
  private readonly urls = new Map<string, string>();

  createOrGet(blobKey: string, blob: Blob): string {
    const existing = this.urls.get(blobKey);
    if (existing) return existing;
    const url = URL.createObjectURL(blob);
    this.urls.set(blobKey, url);
    return url;
  }

  revokeKey(blobKey: string): void {
    const url = this.urls.get(blobKey);
    if (url) {
      URL.revokeObjectURL(url);
      this.urls.delete(blobKey);
    }
  }

  revokeAll(): void {
    for (const url of this.urls.values()) {
      URL.revokeObjectURL(url);
    }
    this.urls.clear();
  }

  get activeCount(): number {
    return this.urls.size;
  }
}

export function createSpaceWithDefaultNode(params: {
  id: string;
  projectId: string;
  preset: VisionSpacePreset;
  name: string;
  orderIndex: number;
  isMandatoryStart?: boolean;
  isMandatoryWorkflow?: boolean;
  existsInProperty?: boolean;
}): VisionSpace {
  const now = new Date().toISOString();
  const node = createDefaultCaptureNode({
    id: `${params.id}_node_1`,
    projectId: params.projectId,
    spaceId: params.id,
    name: 'نقطه ۱',
    orderIndex: 0,
  });
  return {
    id: params.id,
    projectId: params.projectId,
    preset: params.preset,
    name: params.name,
    orderIndex: params.orderIndex,
    isMandatoryStart: Boolean(params.isMandatoryStart),
    isMandatoryWorkflow: Boolean(params.isMandatoryWorkflow),
    existsInProperty: params.existsInProperty ?? true,
    confirmed: false,
    status: 'draft',
    initialYaw: 0,
    initialPitch: 0,
    initialHfov: 96,
    nodes: [node],
    updatedAt: now,
  };
}

export function createDefaultVisionProject(params: {
  id?: string;
  propertyDraftKey?: string;
  propertyType?: PropertyType;
  title?: string;
  neighborhood?: string;
  minimal?: boolean;
}): VisionProject {
  const projectId =
    params.id ||
    `v360-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now()}`;
  const now = new Date().toISOString();
  const plan = getPropertySpacePlan(params.propertyType);

  const firstItem = plan[0];
  const frontDoor = createSpaceWithDefaultNode({
    id: firstItem.id,
    projectId,
    preset: firstItem.preset,
    name: firstItem.name,
    orderIndex: 0,
    isMandatoryStart: true,
    isMandatoryWorkflow: true,
    existsInProperty: true,
  });

  if (params.minimal) {
    return {
      id: projectId,
      propertyDraftKey: params.propertyDraftKey,
      propertyType: params.propertyType,
      title: params.title?.trim() || 'تور ۳۶۰ درجه بام یزد',
      neighborhood: params.neighborhood?.trim() || undefined,
      status: 'draft',
      workflowStage: 'entrance',
      activeSpaceId: frontDoor.id,
      activeNodeId: frontDoor.nodes[0].id,
      spaces: [frontDoor],
      hotspots: [],
      supplementalAmenities: [],
      ownerPublishApproved: false,
      createdAt: now,
      updatedAt: now,
    };
  }

  const spaces: VisionSpace[] = plan.map((item, idx) =>
    idx === 0
      ? frontDoor
      : createSpaceWithDefaultNode({
          id: item.id,
          projectId,
          preset: item.preset,
          name: item.name,
          orderIndex: idx,
          isMandatoryStart: Boolean(item.isMandatoryStart),
          isMandatoryWorkflow: item.isMandatoryWorkflow,
          existsInProperty: true,
        })
  );

  return {
    id: projectId,
    propertyDraftKey: params.propertyDraftKey,
    propertyType: params.propertyType,
    title: params.title?.trim() || 'تور ۳۶۰ درجه بام یزد',
    neighborhood: params.neighborhood?.trim() || undefined,
    status: 'draft',
    workflowStage: 'entrance',
    activeSpaceId: frontDoor.id,
    activeNodeId: frontDoor.nodes[0].id,
    spaces,
    hotspots: [],
    supplementalAmenities: [],
    ownerPublishApproved: false,
    createdAt: now,
    updatedAt: now,
  };
}
