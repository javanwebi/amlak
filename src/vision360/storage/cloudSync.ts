import { api } from '../../api/client';
import type {
  TourHotspot,
  TourScene,
  TourSceneType,
  VirtualTourRecord,
} from '../../tour360/types';
import { validateVirtualTourGraph } from '../../tour360/tourGraphLogic';
import {
  getReadyNodesInProject,
  getVisitorHotspotsForNode,
  isNodeCompleteAndVerified,
} from '../cv/navigationGraph';
import type { VisionProject, VisionSpacePreset } from '../types';
import { visionDb } from './indexedDbStore';

const MAX_CLOUD_IMAGE_BYTES = 2_400_000; // Stay comfortably under Supabase 3MB + Vercel ~4.2MB JSON payload limits
const UPLOAD_CACHE_KEY = 'bamyazd_vision360_cloud_url_cache_v1';

function readUrlCache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(UPLOAD_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function writeUrlCache(cache: Record<string, string>): void {
  try {
    localStorage.setItem(UPLOAD_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore storage quota errors
  }
}

function presetToTourSceneType(preset: VisionSpacePreset): TourSceneType {
  switch (preset) {
    case 'front_door':
    case 'building_facade':
      return 'entrance';
    case 'lobby':
      return 'hall';
    case 'hallway':
      return 'hallway';
    case 'living_room':
    case 'shop_floor':
    case 'office_room':
      return 'living';
    case 'kitchen':
      return 'kitchen';
    case 'bedroom':
      return 'bedroom';
    case 'bathroom':
      return 'bathroom';
    case 'balcony':
    case 'courtyard':
    case 'site_overview':
      return 'balcony';
    default:
      return 'other';
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('خواندن تصویر پانوراما ناموفق بود.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Downscales / re-encodes an image Blob strictly under 2.4MB JPEG so both
 * Vercel JSON payloads (<4.3MB) and Supabase upload_records (<3MB) succeed cleanly.
 */
export async function compressImageBlobForCloud(
  blob: Blob,
  maxBytes = MAX_CLOUD_IMAGE_BYTES
): Promise<string> {
  if (blob.size <= maxBytes && (blob.type === 'image/jpeg' || blob.type === 'image/webp')) {
    return blobToDataUrl(blob);
  }
  const bmp = await createImageBitmap(blob);
  try {
    let w = bmp.width;
    let h = bmp.height;
    const widths = [Math.min(w, 2560), Math.min(w, 2048), Math.min(w, 1536), Math.min(w, 1024)];
    const qualities = [0.84, 0.74, 0.64];

    for (const targetW of widths) {
      const ratio = targetW / w;
      const targetH = Math.max(128, Math.round(h * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;
      ctx.drawImage(bmp, 0, 0, targetW, targetH);

      for (const q of qualities) {
        const outBlob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, 'image/jpeg', q)
        );
        if (outBlob && outBlob.size <= maxBytes) {
          return await blobToDataUrl(outBlob);
        }
      }
    }

    const fallbackCanvas = document.createElement('canvas');
    fallbackCanvas.width = 1024;
    fallbackCanvas.height = 512;
    const ctx = fallbackCanvas.getContext('2d');
    ctx?.drawImage(bmp, 0, 0, 1024, 512);
    const lastBlob = await new Promise<Blob | null>((resolve) =>
      fallbackCanvas.toBlob(resolve, 'image/jpeg', 0.62)
    );
    if (!lastBlob) {
      throw new Error('فشرده‌سازی تصویر پانوراما ناموفق بود.');
    }
    return blobToDataUrl(lastBlob);
  } finally {
    bmp.close();
  }
}

async function uploadCachedBlobAsset(blobKey: string, fileName: string): Promise<string> {
  const asset = await visionDb.getBlobAsset(blobKey);
  if (!asset) {
    throw new Error(`فایل تصویر محلی (${blobKey}) یافت نشد.`);
  }
  const cache = readUrlCache();
  const signature = `${blobKey}:${asset.sizeBytes}`;
  if (cache[signature] && cache[signature].startsWith('/api/uploads/public/')) {
    return cache[signature];
  }
  const dataUrl = await compressImageBlobForCloud(asset.blob);
  const uploaded = await api.uploadImage({
    dataUrl,
    fileName,
    isPrivate: false,
  });
  cache[signature] = uploaded.url;
  writeUrlCache(cache);
  return uploaded.url;
}

export interface CloudSyncResult {
  tour: VirtualTourRecord;
  canPublish: boolean;
  publishedOnServer: boolean;
  uploadedSceneCount: number;
}

/**
 * Syncs a client-side BamYazd Vision 360 project into the cloud-compatible `/api/uploads` + `/api/tours/:propertyId` flow.
 * Note on scene ID mapping:
 * - Entry node of each space uses the space ID itself (e.g. `front_door`, `entrance_hall`, `living_room`)
 *   so server tour graph validation (`front_door` -> `entrance_hall` / `entry_hall` or site spaces) passes cleanly!
 * - Additional walkthrough nodes inside the same space use their unique `node.id` (e.g. `living_room_node_2`).
 */
export async function syncVisionProjectToCloud(params: {
  project: VisionProject;
  targetPropertyId: string;
  publishIfValid: boolean;
  onProgress?: (msgFa: string) => void;
}): Promise<CloudSyncResult> {
  const { project, targetPropertyId, publishIfValid, onProgress } = params;
  const readyItems = getReadyNodesInProject(project);
  if (readyItems.length === 0) {
    throw new Error('هنوز هیچ صحنه دوخته‌شده‌ای برای همگام‌سازی وجود ندارد.');
  }

  // Assign canonical tour scene ID per ready node
  const nodeToSceneId = new Map<string, string>();
  const usedSceneIds = new Set<string>();
  const primaryNodeIdBySpace = new Map<string, string>();

  for (const item of readyItems) {
    const sp = item.space;
    const nd = item.node;
    let canonicalId: string;
    if (!primaryNodeIdBySpace.has(sp.id) && !usedSceneIds.has(sp.id)) {
      canonicalId = sp.id;
      primaryNodeIdBySpace.set(sp.id, nd.id);
    } else {
      canonicalId = nd.id;
    }
    usedSceneIds.add(canonicalId);
    nodeToSceneId.set(nd.id, canonicalId);
  }

  const scenes: TourScene[] = [];
  let idx = 0;

  for (const item of readyItems) {
    idx++;
    const sp = item.space;
    const nd = item.node;
    onProgress?.(`در حال بارگذاری تصویر صحنه ${idx} از ${readyItems.length} (${sp.name})...`);

    const panoramaUrl = await uploadCachedBlobAsset(
      nd.panoramaBlobKey!,
      `${sp.id}-${nd.id}-360.jpg`
    );
    const previewUrl = nd.lowResPanoramaBlobKey
      ? await uploadCachedBlobAsset(nd.lowResPanoramaBlobKey, `${sp.id}-${nd.id}-preview.jpg`)
      : panoramaUrl;

    const sceneId = nodeToSceneId.get(nd.id)!;
    const approvedHotspots = getVisitorHotspotsForNode(project, nd.id);
    const mappedHotspots: TourHotspot[] = approvedHotspots
      .map((hs, hsIdx): TourHotspot | null => {
        if (hs.kind === 'info') {
          return {
            id: hs.id,
            type: 'info',
            kind: 'info',
            yaw: hs.yaw,
            pitch: hs.pitch,
            label: hs.label,
            infoText: hs.description,
            approved: true,
          };
        }
        const targetNodeId =
          hs.targetNodeId ||
          (hs.targetSceneId ? primaryNodeIdBySpace.get(hs.targetSceneId) : undefined);
        const targetSceneId = targetNodeId
          ? nodeToSceneId.get(targetNodeId)
          : hs.targetSceneId;
        if (!targetSceneId || !usedSceneIds.has(targetSceneId)) return null;

        const isEntry =
          sceneId === 'front_door' &&
          (targetSceneId === 'entrance_hall' ||
            targetSceneId === 'entry_hall' ||
            hs.kind === 'room_entry');

        return {
          id: `${hs.id}-${hsIdx}`,
          type: isEntry ? 'enter' : 'navigation',
          kind:
            hs.kind === 'ground_step' || hs.kind === 'room_entry' || hs.kind === 'stairs'
              ? hs.kind
              : hs.kind === 'hall'
              ? 'ground_step'
              : 'room_entry',
          label: hs.label,
          yaw: hs.yaw,
          pitch: hs.pitch,
          targetSceneId,
          sourceNodeId: nd.id,
          targetNodeId,
          targetYaw: hs.targetYaw,
          targetPitch: hs.targetPitch,
          preserveHeading: hs.preserveHeading,
          suggestedByCv: hs.suggestedByCv,
          approved: Boolean(hs.approvedByOwner),
        };
      })
      .filter((h): h is TourHotspot => Boolean(h));

    const complete360 = isNodeCompleteAndVerified(nd);
    scenes.push({
      id: sceneId,
      spaceId: sp.id,
      spaceName: sp.name,
      nodeName: nd.name,
      type: presetToTourSceneType(sp.preset),
      title: sp.nodes.length > 1 ? `${sp.name} — ${nd.name}` : sp.name,
      panoramaUrl,
      previewUrl,
      renderMode: 'equirectangular',
      initialYaw: nd.initialYaw,
      initialPitch: nd.initialPitch,
      initialHfov: nd.initialHfov || 96,
      minPitch: -85,
      maxPitch: 85,
      minHfov: 52,
      maxHfov: 118,
      mapX: Math.min(88, 16 + idx * 14),
      mapY: Math.min(84, 24 + (idx % 3) * 22),
      sourceWidth: nd.stitchDiagnostics?.outputWidth,
      sourceHeight: nd.stitchDiagnostics?.outputHeight,
      processingStatus: complete360 ? 'ready' : 'needs_recapture',
      coveragePercent: nd.coverage?.coveragePercent,
      isComplete360: complete360,
      stitchEngine: nd.stitchDiagnostics?.engine || 'vision360_worker_cv_v3',
      hotspots: mappedHotspots,
    });
  }

  onProgress?.('در حال ذخیره نقشه تور در سرور...');
  const localCheck = validateVirtualTourGraph(
    { startSceneId: 'front_door', scenes, propertyType: project.propertyType },
    project.propertyType
  );

  const desiredStatus: 'draft' | 'published' =
    publishIfValid && localCheck.canPublish ? 'published' : 'draft';

  const saved = await api.saveVirtualTour(targetPropertyId, {
    propertyType: project.propertyType,
    engine: 'smart_panorama',
    captureMethod: 'handheld_studio',
    startSceneId: 'front_door',
    status: desiredStatus,
    marketplaceVisible: true,
    scenes,
  });

  return {
    tour: saved.tour,
    canPublish: saved.validation.canPublish,
    publishedOnServer: saved.tour.status === 'published',
    uploadedSceneCount: scenes.length,
  };
}
