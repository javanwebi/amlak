import JSZip from 'jszip';
import type { VisionFrameRecord, VisionProject, VisionSpace } from '../types';
import { visionDb } from './indexedDbStore';
import {
  buildOfflinePlayerJs,
  buildOfflineViewerIndexHtml,
  buildZipManifest,
  validateZipManifest,
} from './zipManifest';

async function fetchPublicTextAsset(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`فایل آفلاین ${url} در دسترس نیست.`);
  }
  return res.text();
}

export interface ExportZipOptions {
  rawFramesOnly?: boolean;
}

/**
 * Exports a BamYazd Vision 360 project into a self-contained offline .zip archive:
 * - manifest.json
 * - panoramas/
 * - thumbnails/
 * - source-images/
 * - viewer/ (pannellum.js, pannellum.css, player.js)
 * - index.html
 */
export async function exportVisionZipBundle(
  project: VisionProject,
  options: ExportZipOptions = {}
): Promise<Blob> {
  const zip = new JSZip();
  const panoramasDir = zip.folder('panoramas');
  const thumbsDir = zip.folder('thumbnails');
  const sourcesDir = zip.folder('source-images');
  const viewerDir = zip.folder('viewer');

  const framesBySpace: Record<string, VisionFrameRecord[]> = {};
  const panoramaPaths: Record<string, string> = {};
  const thumbnailPaths: Record<string, string> = {};
  const sourcePaths: Record<string, string> = {};

  for (const sp of project.spaces) {
    const frames = await visionDb.listFramesBySpace(project.id, sp.id);
    framesBySpace[sp.id] = frames;

    for (const f of frames) {
      const asset = await visionDb.getBlobAsset(f.imageBlobKey);
      if (asset) {
        const rel = `source-images/${sp.id}/${f.id}.jpg`;
        sourcePaths[f.id] = rel;
        sourcesDir?.file(`${sp.id}/${f.id}.jpg`, asset.blob);
      }
    }

    if (!options.rawFramesOnly) {
      if (sp.panoramaBlobKey) {
        const pAsset = await visionDb.getBlobAsset(sp.panoramaBlobKey);
        if (pAsset) {
          const rel = `panoramas/${sp.id}.jpg`;
          panoramaPaths[sp.id] = rel;
          panoramasDir?.file(`${sp.id}.jpg`, pAsset.blob);
        }
      }
      if (sp.thumbnailBlobKey) {
        const tAsset = await visionDb.getBlobAsset(sp.thumbnailBlobKey);
        if (tAsset) {
          const rel = `thumbnails/${sp.id}.jpg`;
          thumbnailPaths[sp.id] = rel;
          thumbsDir?.file(`${sp.id}.jpg`, tAsset.blob);
        }
      }
    }
  }

  const manifest = buildZipManifest({
    project,
    framesBySpace,
    panoramaPaths,
    thumbnailPaths,
    sourcePaths,
  });

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  if (!options.rawFramesOnly) {
    const [pJs, pCss] = await Promise.all([
      fetchPublicTextAsset('/vendor/pannellum/pannellum.js'),
      fetchPublicTextAsset('/vendor/pannellum/pannellum.css'),
    ]);
    viewerDir?.file('pannellum.js', pJs);
    viewerDir?.file('pannellum.css', pCss);
    viewerDir?.file('player.js', buildOfflinePlayerJs());
    zip.file('index.html', buildOfflineViewerIndexHtml(manifest));
  }

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

/**
 * Re-imports an exported BamYazd Vision 360 ZIP archive back into IndexedDB
 * so the user can edit, re-stitch, add rooms, or preview offline anytime.
 */
export async function importVisionZipBundle(
  zipFile: Blob,
  overrideDraftKey?: string
): Promise<VisionProject> {
  const zip = await JSZip.loadAsync(zipFile);
  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('فایل manifest.json در آرشیو انتخاب‌شده یافت نشد.');
  }

  const rawManifest = JSON.parse(await manifestEntry.async('text'));
  const manifest = validateZipManifest(rawManifest);

  const newProjectId = `v360-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();

  const spaces: VisionSpace[] = [];

  for (const sc of manifest.scenes) {
    let panoBlobKey: string | undefined;
    let thumbBlobKey: string | undefined;

    if (sc.panoramaPath) {
      const pFile = zip.file(sc.panoramaPath);
      if (pFile) {
        const buf = await pFile.async('blob');
        const blob = new Blob([buf], { type: 'image/jpeg' });
        panoBlobKey = `${newProjectId}:${sc.id}:panorama`;
        await visionDb.saveBlobAsset({
          key: panoBlobKey,
          projectId: newProjectId,
          spaceId: sc.id,
          kind: 'panorama',
          mimeType: 'image/jpeg',
          sizeBytes: blob.size,
          blob,
          createdAt: now,
        });
      }
    }

    if (sc.thumbnailPath) {
      const tFile = zip.file(sc.thumbnailPath);
      if (tFile) {
        const buf = await tFile.async('blob');
        const blob = new Blob([buf], { type: 'image/jpeg' });
        thumbBlobKey = `${newProjectId}:${sc.id}:thumbnail`;
        await visionDb.saveBlobAsset({
          key: thumbBlobKey,
          projectId: newProjectId,
          spaceId: sc.id,
          kind: 'thumbnail',
          mimeType: 'image/jpeg',
          sizeBytes: blob.size,
          blob,
          createdAt: now,
        });
      }
    }

    for (const sf of sc.sourceFrames || []) {
      const fEntry = zip.file(sf.path);
      if (!fEntry) continue;
      const buf = await fEntry.async('blob');
      const blob = new Blob([buf], { type: 'image/jpeg' });
      const blobKey = `${newProjectId}:${sc.id}:${sf.id}`;
      const frameRecord: VisionFrameRecord = {
        id: `${sf.id}-${newProjectId}`,
        projectId: newProjectId,
        spaceId: sc.id,
        slotId: sf.slotId,
        ring: sf.ring,
        sensorYawDeg: sf.sensorYawDeg,
        sensorPitchDeg: sf.sensorPitchDeg,
        sensorRollDeg: sf.sensorRollDeg,
        refinedYawDeg: sf.refinedYawDeg,
        refinedPitchDeg: sf.refinedPitchDeg,
        refinedRollDeg: sf.refinedRollDeg,
        hfovDeg: sf.hfovDeg,
        vfovDeg: sf.vfovDeg,
        width: sf.width,
        height: sf.height,
        imageBlobKey: blobKey,
        metrics: sf.metrics,
        capturedAt: sf.capturedAt,
      };
      await visionDb.saveFrame(frameRecord, blob);
    }

    spaces.push({
      id: sc.id,
      projectId: newProjectId,
      preset: sc.preset,
      name: sc.name,
      orderIndex: sc.orderIndex,
      isMandatoryStart: sc.isMandatoryStart,
      status: panoBlobKey ? sc.status : 'draft',
      initialYaw: sc.initialYaw,
      initialPitch: sc.initialPitch,
      initialHfov: sc.initialHfov,
      panoramaBlobKey: panoBlobKey,
      thumbnailBlobKey: thumbBlobKey,
      coverage: sc.coverage,
      stitchDiagnostics: sc.stitchDiagnostics,
      updatedAt: now,
    });
  }

  const project: VisionProject = {
    id: newProjectId,
    propertyDraftKey: overrideDraftKey ?? manifest.project.propertyDraftKey,
    title: manifest.project.title,
    neighborhood: manifest.project.neighborhood,
    status: spaces.some((s) => Boolean(s.panoramaBlobKey)) ? 'ready' : 'draft',
    activeSpaceId: manifest.entrySceneId || spaces[0]?.id,
    spaces,
    hotspots: (manifest.hotspots || []).map((h) => ({
      ...h,
      projectId: newProjectId,
    })),
    createdAt: manifest.project.createdAt || now,
    updatedAt: now,
  };

  await visionDb.saveProject(project);
  return project;
}
