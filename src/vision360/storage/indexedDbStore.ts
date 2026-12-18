import type {
  BlobAssetRecord,
  VisionFrameRecord,
  VisionProject,
  VisionSpace,
} from '../types';
import type { VisionStorageAdapter } from './storageAdapter';

const DB_NAME = 'bamyazd_vision360_db';
const DB_VERSION = 1;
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
        frames.createIndex('by_project', 'projectId', { unique: false });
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
      return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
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
      return found ?? null;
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
      return matches.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
    } finally {
      db.close();
    }
  }

  async saveProject(project: VisionProject): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_PROJECTS, 'readwrite');
      tx.objectStore(STORE_PROJECTS).put({
        ...project,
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

  async saveFrame(frame: VisionFrameRecord, blob: Blob): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction([STORE_FRAMES, STORE_BLOBS], 'readwrite');
      tx.objectStore(STORE_FRAMES).put(frame);
      const blobRecord: BlobAssetRecord = {
        key: frame.imageBlobKey,
        projectId: frame.projectId,
        spaceId: frame.spaceId,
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

  async saveBlobAsset(record: BlobAssetRecord): Promise<void> {
    const db = await openVisionDb();
    try {
      const tx = db.transaction(STORE_BLOBS, 'readwrite');
      tx.objectStore(STORE_BLOBS).put(record);
      await waitTx(tx);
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

export function createDefaultVisionProject(params: {
  id?: string;
  propertyDraftKey?: string;
  title?: string;
  neighborhood?: string;
}): VisionProject {
  const projectId =
    params.id ||
    `v360-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now()}`;
  const now = new Date().toISOString();
  const frontDoorSpace: VisionSpace = {
    id: 'front_door',
    projectId,
    preset: 'front_door',
    name: 'درب ورودی',
    orderIndex: 0,
    isMandatoryStart: true,
    status: 'draft',
    initialYaw: 0,
    initialPitch: 0,
    initialHfov: 96,
    updatedAt: now,
  };
  return {
    id: projectId,
    propertyDraftKey: params.propertyDraftKey,
    title: params.title?.trim() || 'تور ۳۶۰ درجه بام یزد',
    neighborhood: params.neighborhood?.trim() || undefined,
    status: 'draft',
    activeSpaceId: frontDoorSpace.id,
    spaces: [frontDoorSpace],
    hotspots: [],
    createdAt: now,
    updatedAt: now,
  };
}
