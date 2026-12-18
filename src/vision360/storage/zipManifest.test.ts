import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import type { ZipManifestV2 } from '../types';
import { createDefaultVisionProject } from './indexedDbStore';
import { assertSafeZipAssetPath } from './zipArchive';
import {
  buildOfflinePlayerJs,
  buildOfflineViewerIndexHtml,
  buildZipManifest,
  validateZipManifest,
} from './zipManifest';

test('ZIP manifest v2 builder & validator round-trip cleanly with JSZip archive structure', async () => {
  const project = createDefaultVisionProject({
    id: 'proj-zip-2',
    propertyDraftKey: 'draft-user1',
    propertyType: 'apartment',
    title: 'آپارتمان صفائیه',
    neighborhood: 'صفائیه',
  });

  const frontDoorNode = project.spaces[0].nodes[0];
  frontDoorNode.status = 'ready_360';
  frontDoorNode.panoramaBlobKey = `${project.id}:front_door:${frontDoorNode.id}:panorama`;
  frontDoorNode.thumbnailBlobKey = `${project.id}:front_door:${frontDoorNode.id}:thumbnail`;

  const livingSpace = project.spaces.find((s) => s.preset === 'living_room')!;
  const livingNode = livingSpace.nodes[0];
  livingNode.status = 'ready_360';
  livingNode.panoramaBlobKey = `${project.id}:${livingSpace.id}:${livingNode.id}:panorama`;

  project.hotspots.push({
    id: 'hs-1',
    projectId: project.id,
    sourceSceneId: 'front_door',
    targetSceneId: livingSpace.id,
    sourceNodeId: frontDoorNode.id,
    targetNodeId: livingNode.id,
    yaw: 12,
    pitch: -8,
    targetYaw: 15,
    targetPitch: 0,
    kind: 'room_entry',
    label: 'ورود به پذیرایی',
    approvedByOwner: true,
  });

  const manifest = buildZipManifest({
    project,
    framesByNode: {},
    panoramaPaths: {
      [frontDoorNode.id]: `panoramas/${frontDoorNode.id}.jpg`,
      [livingNode.id]: `panoramas/${livingNode.id}.jpg`,
    },
    lowResPaths: {},
    thumbnailPaths: {
      [frontDoorNode.id]: `thumbnails/${frontDoorNode.id}.jpg`,
    },
    sourcePaths: {},
    includesRawFrames: false,
  });

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest));
  zip.file(`panoramas/${frontDoorNode.id}.jpg`, new Uint8Array([1, 2, 3]));
  zip.file(`thumbnails/${frontDoorNode.id}.jpg`, new Uint8Array([4, 5]));
  zip.file('viewer/player.js', buildOfflinePlayerJs());
  zip.file('index.html', buildOfflineViewerIndexHtml(manifest));

  const buf = await zip.generateAsync({ type: 'uint8array' });
  const reloaded = await JSZip.loadAsync(buf);

  const parsed = validateZipManifest(
    JSON.parse(await reloaded.file('manifest.json')!.async('text'))
  ) as ZipManifestV2;
  assert.equal(parsed.schemaVersion, '2.0.0');
  assert.equal(parsed.app, 'BamYazd Vision 360');
  assert.equal(parsed.spaces.length, project.spaces.length);
  assert.equal(parsed.hotspots.length, 1);
  assert.ok(reloaded.file('index.html'));
  assert.ok(reloaded.file('viewer/player.js'));
  assert.ok(reloaded.file(`panoramas/${frontDoorNode.id}.jpg`));
});

test('validateZipManifest supports backwards-compatible v1.0.0 and rejects invalid manifests', () => {
  const v1Parsed = validateZipManifest({
    schemaVersion: '1.0.0',
    app: 'BamYazd Vision 360',
    exportedAt: new Date().toISOString(),
    project: { id: 'p1', title: 'تور قدیمی', createdAt: '', updatedAt: '' },
    entrySceneId: 'front_door',
    scenes: [{ id: 'front_door', preset: 'front_door', name: 'ورودی', orderIndex: 0 }],
    hotspots: [],
  });
  assert.equal(v1Parsed.schemaVersion, '1.0.0');

  assert.throws(() => validateZipManifest({}), /پشتیبانی نمی‌شود|معتبر نیست/);
  assert.throws(
    () =>
      validateZipManifest({
        schemaVersion: '2.0.0',
        app: 'BamYazd Vision 360',
        project: { id: 'p', title: 't' },
      }),
    /ناقص است/
  );
});

test('assertSafeZipAssetPath blocks path traversal and absolute paths cleanly', () => {
  assert.equal(assertSafeZipAssetPath('panoramas/node_1.jpg'), 'panoramas/node_1.jpg');
  assert.throws(() => assertSafeZipAssetPath('../secret.txt'), /مسیر غیرمجاز/);
  assert.throws(() => assertSafeZipAssetPath('/etc/passwd'), /مسیر غیرمجاز/);
  assert.throws(() => assertSafeZipAssetPath('panoramas\\bad.jpg'), /مسیر غیرمجاز/);
});
