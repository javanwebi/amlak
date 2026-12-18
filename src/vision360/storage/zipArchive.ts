import JSZip from 'jszip';
import type {
  VisionCaptureNode,
  VisionFrameRecord,
  VisionProject,
  VisionSpace,
  ZipManifestV1,
  ZipManifestV2,
} from '../types';
import { createDefaultDirectionsMap, normalizeVisionProject } from '../cv/navigationGraph';
import { visionDb } from './indexedDbStore';
import {
  buildOfflinePlayerJs,
  buildOfflineViewerIndexHtml,
  buildZipManifest,
  validateZipManifest,
} from './zipManifest';

const MAX_ZIP_ARCHIVE_BYTES = 150 * 1024 * 1024;

export function assertSafeZipAssetPath(relPath: string): string {
  const cleaned = relPath.trim();
  if (
    !cleaned ||
    cleaned.startsWith('/') ||
    cleaned.includes('\\') ||
    cleaned.includes('..') ||
    cleaned.includes('\0')
  ) {
    throw new Error(`مسیر غیرمجاز در آرشیو ZIP: ${relPath}`);
  }
  return cleaned;
}

async function fetchPublicTextAsset(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`فایل آفلاین ${url} در دسترس نیست.`);
  }
  return res.text();
}

export interface ExportZipOptions {
  /** Include source raw camera frames (toggleable by owner in ZIP options) */
  includeRawFrames?: boolean;
  /** Export only raw camera frames without stitched panoramas/viewer */
  rawFramesOnly?: boolean;
}

/**
 * Exports a BamYazd Vision 360 project into a self-contained offline .zip archive:
 * - manifest.json (v2.0.0 multi-node + navigation graph)
 * - panoramas/ (full + progressive preview per node)
 * - thumbnails/
 * - source-images/ (when includeRawFrames or rawFramesOnly is enabled)
 * - viewer/ (pannellum.js, pannellum.css, player.js)
 * - index.html
 */
export async function exportVisionZipBundle(
  project: VisionProject,
  options: ExportZipOptions = {}
): Promise<Blob> {
  const includeRawFrames = Boolean(options.rawFramesOnly || options.includeRawFrames);
  const zip = new JSZip();
  const panoramasDir = zip.folder('panoramas');
  const thumbsDir = zip.folder('thumbnails');
  const sourcesDir = includeRawFrames ? zip.folder('source-images') : null;
  const viewerDir = zip.folder('viewer');

  const framesByNode: Record<string, VisionFrameRecord[]> = {};
  const panoramaPaths: Record<string, string> = {};
  const lowResPaths: Record<string, string> = {};
  const thumbnailPaths: Record<string, string> = {};
  const sourcePaths: Record<string, string> = {};

  for (const sp of project.spaces) {
    for (const nd of sp.nodes || []) {
      const frames = await visionDb.listFramesByNode(project.id, sp.id, nd.id);
      framesByNode[nd.id] = frames;

      if (includeRawFrames && sourcesDir) {
        for (const f of frames) {
          const asset = await visionDb.getBlobAsset(f.imageBlobKey);
          if (asset) {
            const rel = `source-images/${sp.id}/${nd.id}/${f.id}.jpg`;
            sourcePaths[f.id] = rel;
            sourcesDir.file(`${sp.id}/${nd.id}/${f.id}.jpg`, asset.blob);
          }
        }
      }

      if (!options.rawFramesOnly) {
        if (nd.panoramaBlobKey) {
          const pAsset = await visionDb.getBlobAsset(nd.panoramaBlobKey);
          if (pAsset) {
            const rel = `panoramas/${nd.id}.jpg`;
            panoramaPaths[nd.id] = rel;
            panoramasDir?.file(`${nd.id}.jpg`, pAsset.blob);
          }
        }
        if (nd.lowResPanoramaBlobKey) {
          const lAsset = await visionDb.getBlobAsset(nd.lowResPanoramaBlobKey);
          if (lAsset) {
            const rel = `panoramas/${nd.id}_preview.jpg`;
            lowResPaths[nd.id] = rel;
            panoramasDir?.file(`${nd.id}_preview.jpg`, lAsset.blob);
          }
        }
        if (nd.thumbnailBlobKey) {
          const tAsset = await visionDb.getBlobAsset(nd.thumbnailBlobKey);
          if (tAsset) {
            const rel = `thumbnails/${nd.id}.jpg`;
            thumbnailPaths[nd.id] = rel;
            thumbsDir?.file(`${nd.id}.jpg`, tAsset.blob);
          }
        }
      }
    }
  }

  const manifest = buildZipManifest({
    project,
    framesByNode,
    panoramaPaths,
    lowResPaths,
    thumbnailPaths,
    sourcePaths,
    includesRawFrames: includeRawFrames,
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
 * Re-imports either a v2.0.0 multi-node ZIP archive or a legacy v1.0.0 ZIP archive
 * losslessly back into IndexedDB.
 */
export async function importVisionZipBundle(
  zipFile: Blob,
  overrideDraftKey?: string
): Promise<VisionProject> {
  if (!zipFile || zipFile.size <= 0) {
    throw new Error('فایل ZIP انتخاب‌شده خالی است.');
  }
  if (zipFile.size > MAX_ZIP_ARCHIVE_BYTES) {
    throw new Error('حجم آرشیو ZIP بیش از حد مجاز (۱۵۰ مگابایت) است.');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipFile);
  } catch {
    throw new Error('فایل انتخاب‌شده یک آرشیو ZIP معتبر نیست.');
  }

  for (const entryName of Object.keys(zip.files)) {
    if (entryName.includes('..') || entryName.startsWith('/') || entryName.includes('\\')) {
      throw new Error(`فایل با مسیر غیرمجاز در آرشیو شناسایی شد: ${entryName}`);
    }
  }

  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('فایل manifest.json در آرشیو انتخاب‌شده یافت نشد.');
  }

  const rawManifest = JSON.parse(await manifestEntry.async('text'));
  const manifest = validateZipManifest(rawManifest);

  const newProjectId = `v360-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const now = new Date().toISOString();

  if (manifest.schemaVersion === '2.0.0') {
    const v2 = manifest as ZipManifestV2;
    const spaces: VisionSpace[] = [];

    for (const sp of v2.spaces) {
      const importedNodes: VisionCaptureNode[] = [];

      for (const nd of sp.nodes || []) {
        let panoKey: string | undefined;
        let lowResKey: string | undefined;
        let thumbKey: string | undefined;

        if (nd.panoramaPath) {
          const f = zip.file(assertSafeZipAssetPath(nd.panoramaPath));
          if (f) {
            const blob = new Blob([await f.async('blob')], { type: 'image/jpeg' });
            panoKey = `${newProjectId}:${sp.id}:${nd.id}:panorama`;
            await visionDb.saveBlobAsset({
              key: panoKey,
              projectId: newProjectId,
              spaceId: sp.id,
              nodeId: nd.id,
              kind: 'panorama',
              mimeType: 'image/jpeg',
              sizeBytes: blob.size,
              blob,
              createdAt: now,
            });
          }
        }
        if (nd.lowResPanoramaPath) {
          const f = zip.file(assertSafeZipAssetPath(nd.lowResPanoramaPath));
          if (f) {
            const blob = new Blob([await f.async('blob')], { type: 'image/jpeg' });
            lowResKey = `${newProjectId}:${sp.id}:${nd.id}:panorama_preview`;
            await visionDb.saveBlobAsset({
              key: lowResKey,
              projectId: newProjectId,
              spaceId: sp.id,
              nodeId: nd.id,
              kind: 'panorama_preview',
              mimeType: 'image/jpeg',
              sizeBytes: blob.size,
              blob,
              createdAt: now,
            });
          }
        }
        if (nd.thumbnailPath) {
          const f = zip.file(assertSafeZipAssetPath(nd.thumbnailPath));
          if (f) {
            const blob = new Blob([await f.async('blob')], { type: 'image/jpeg' });
            thumbKey = `${newProjectId}:${sp.id}:${nd.id}:thumbnail`;
            await visionDb.saveBlobAsset({
              key: thumbKey,
              projectId: newProjectId,
              spaceId: sp.id,
              nodeId: nd.id,
              kind: 'thumbnail',
              mimeType: 'image/jpeg',
              sizeBytes: blob.size,
              blob,
              createdAt: now,
            });
          }
        }

        for (const sf of nd.sourceFrames || []) {
          if (!sf.path) continue;
          const fEntry = zip.file(assertSafeZipAssetPath(sf.path));
          if (!fEntry) continue;
          const blob = new Blob([await fEntry.async('blob')], { type: 'image/jpeg' });
          const blobKey = `${newProjectId}:${sp.id}:${nd.id}:${sf.id}`;
          await visionDb.saveFrame(
            {
              id: `${sf.id}-${newProjectId}`,
              projectId: newProjectId,
              spaceId: sp.id,
              nodeId: nd.id,
              direction: sf.direction,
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
            },
            blob
          );
        }

        importedNodes.push({
          id: nd.id,
          projectId: newProjectId,
          spaceId: sp.id,
          name: nd.name,
          orderIndex: nd.orderIndex,
          status: panoKey ? nd.status : 'draft',
          directions: nd.directions || createDefaultDirectionsMap(),
          supplementalFrameIds: nd.supplementalFrameIds || [],
          initialYaw: nd.initialYaw,
          initialPitch: nd.initialPitch,
          initialHfov: nd.initialHfov,
          panoramaBlobKey: panoKey,
          lowResPanoramaBlobKey: lowResKey,
          thumbnailBlobKey: thumbKey,
          privacyMasked: nd.privacyMasked,
          confirmed: nd.confirmed,
          coverage: nd.coverage,
          stitchDiagnostics: nd.stitchDiagnostics,
          updatedAt: now,
        });
      }

      const entryNode = importedNodes.find((x) => Boolean(x.panoramaBlobKey)) || importedNodes[0];
      spaces.push({
        id: sp.id,
        projectId: newProjectId,
        preset: sp.preset,
        name: sp.name,
        orderIndex: sp.orderIndex,
        isMandatoryStart: sp.isMandatoryStart,
        isMandatoryWorkflow: sp.isMandatoryWorkflow,
        existsInProperty: sp.existsInProperty,
        confirmed: sp.confirmed,
        status: entryNode?.status || 'draft',
        initialYaw: entryNode?.initialYaw ?? 0,
        initialPitch: entryNode?.initialPitch ?? 0,
        initialHfov: entryNode?.initialHfov ?? 96,
        nodes: importedNodes,
        panoramaBlobKey: entryNode?.panoramaBlobKey,
        lowResPanoramaBlobKey: entryNode?.lowResPanoramaBlobKey,
        thumbnailBlobKey: entryNode?.thumbnailBlobKey,
        coverage: entryNode?.coverage,
        stitchDiagnostics: entryNode?.stitchDiagnostics,
        updatedAt: now,
      });
    }

    const project = normalizeVisionProject({
      id: newProjectId,
      propertyDraftKey: overrideDraftKey ?? v2.project.propertyDraftKey,
      title: v2.project.title,
      neighborhood: v2.project.neighborhood,
      status: spaces.some((s) => s.nodes.some((n) => Boolean(n.panoramaBlobKey))) ? 'ready' : 'draft',
      activeSpaceId: v2.entrySpaceId || spaces[0]?.id,
      activeNodeId: v2.entryNodeId,
      workflowStage: v2.project.workflowStage,
      supplementalAmenities: v2.project.supplementalAmenities,
      ownerPublishApproved: v2.project.ownerPublishApproved,
      spaces,
      hotspots: (v2.hotspots || []).map((h) => ({ ...h, projectId: newProjectId })),
      createdAt: v2.project.createdAt || now,
      updatedAt: now,
    });

    await visionDb.saveProject(project);
    return project;
  }

  // Legacy v1 import path
  const v1 = manifest as ZipManifestV1;
  const spaces: VisionSpace[] = [];

  for (const sc of v1.scenes) {
    const nodeId = `${sc.id}_node_1`;
    let panoBlobKey: string | undefined;
    let thumbBlobKey: string | undefined;

    if (sc.panoramaPath) {
      const pFile = zip.file(assertSafeZipAssetPath(sc.panoramaPath));
      if (pFile) {
        const blob = new Blob([await pFile.async('blob')], { type: 'image/jpeg' });
        panoBlobKey = `${newProjectId}:${sc.id}:${nodeId}:panorama`;
        await visionDb.saveBlobAsset({
          key: panoBlobKey,
          projectId: newProjectId,
          spaceId: sc.id,
          nodeId,
          kind: 'panorama',
          mimeType: 'image/jpeg',
          sizeBytes: blob.size,
          blob,
          createdAt: now,
        });
      }
    }

    if (sc.thumbnailPath) {
      const tFile = zip.file(assertSafeZipAssetPath(sc.thumbnailPath));
      if (tFile) {
        const blob = new Blob([await tFile.async('blob')], { type: 'image/jpeg' });
        thumbBlobKey = `${newProjectId}:${sc.id}:${nodeId}:thumbnail`;
        await visionDb.saveBlobAsset({
          key: thumbBlobKey,
          projectId: newProjectId,
          spaceId: sc.id,
          nodeId,
          kind: 'thumbnail',
          mimeType: 'image/jpeg',
          sizeBytes: blob.size,
          blob,
          createdAt: now,
        });
      }
    }

    for (const sf of sc.sourceFrames || []) {
      const fEntry = zip.file(assertSafeZipAssetPath(sf.path));
      if (!fEntry) continue;
      const blob = new Blob([await fEntry.async('blob')], { type: 'image/jpeg' });
      const blobKey = `${newProjectId}:${sc.id}:${nodeId}:${sf.id}`;
      await visionDb.saveFrame(
        {
          id: `${sf.id}-${newProjectId}`,
          projectId: newProjectId,
          spaceId: sc.id,
          nodeId,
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
        },
        blob
      );
    }

    spaces.push({
      id: sc.id,
      projectId: newProjectId,
      preset: sc.preset,
      name: sc.name,
      orderIndex: sc.orderIndex,
      isMandatoryStart: sc.isMandatoryStart,
      existsInProperty: true,
      confirmed: Boolean(panoBlobKey),
      status: panoBlobKey ? sc.status : 'draft',
      initialYaw: sc.initialYaw,
      initialPitch: sc.initialPitch,
      initialHfov: sc.initialHfov,
      nodes: [],
      panoramaBlobKey: panoBlobKey,
      thumbnailBlobKey: thumbBlobKey,
      coverage: sc.coverage,
      stitchDiagnostics: sc.stitchDiagnostics,
      updatedAt: now,
    });
  }

  const project = normalizeVisionProject({
    id: newProjectId,
    propertyDraftKey: overrideDraftKey ?? v1.project.propertyDraftKey,
    title: v1.project.title,
    neighborhood: v1.project.neighborhood,
    status: spaces.some((s) => Boolean(s.panoramaBlobKey)) ? 'ready' : 'draft',
    activeSpaceId: v1.entrySceneId || spaces[0]?.id,
    spaces,
    hotspots: (v1.hotspots || []).map((h) => ({ ...h, projectId: newProjectId })),
    createdAt: v1.project.createdAt || now,
    updatedAt: now,
  });

  await visionDb.saveProject(project);
  return project;
}
