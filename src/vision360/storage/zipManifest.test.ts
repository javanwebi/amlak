import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { createDefaultVisionProject } from './indexedDbStore';
import {
  buildOfflinePlayerJs,
  buildOfflineViewerIndexHtml,
  buildZipManifest,
  validateZipManifest,
} from './zipManifest';

test('ZIP manifest builder & validator round-trip cleanly with JSZip archive structure', async () => {
  const project = createDefaultVisionProject({
    id: 'proj-zip-1',
    propertyDraftKey: 'draft-user1',
    title: 'آپارتمان صفائیه',
    neighborhood: 'صفائیه',
  });
  project.spaces.push({
    id: 'living_room_1',
    projectId: project.id,
    preset: 'living_room',
    name: 'پذیرایی',
    orderIndex: 1,
    isMandatoryStart: false,
    status: 'ready_360',
    initialYaw: 15,
    initialPitch: 0,
    initialHfov: 96,
    panoramaBlobKey: `${project.id}:living_room_1:panorama`,
    thumbnailBlobKey: `${project.id}:living_room_1:thumbnail`,
    updatedAt: new Date().toISOString(),
  });
  project.hotspots.push({
    id: 'hs-1',
    projectId: project.id,
    sourceSceneId: 'front_door',
    targetSceneId: 'living_room_1',
    yaw: 12,
    pitch: -8,
    targetYaw: 15,
    targetPitch: 0,
    kind: 'doorway',
    label: 'ورود به پذیرایی',
    approvedByOwner: true,
  });

  const manifest = buildZipManifest({
    project,
    framesBySpace: {},
    panoramaPaths: {
      front_door: 'panoramas/front_door.jpg',
      living_room_1: 'panoramas/living_room_1.jpg',
    },
    thumbnailPaths: {
      front_door: 'thumbnails/front_door.jpg',
      living_room_1: 'thumbnails/living_room_1.jpg',
    },
    sourcePaths: {},
  });

  const zip = new JSZip();
  zip.file('manifest.json', JSON.stringify(manifest));
  zip.file('panoramas/front_door.jpg', new Uint8Array([1, 2, 3]));
  zip.file('thumbnails/front_door.jpg', new Uint8Array([4, 5]));
  zip.file('viewer/player.js', buildOfflinePlayerJs());
  zip.file('index.html', buildOfflineViewerIndexHtml(manifest));

  const buf = await zip.generateAsync({ type: 'uint8array' });
  const reloaded = await JSZip.loadAsync(buf);

  const parsed = validateZipManifest(JSON.parse(await reloaded.file('manifest.json')!.async('text')));
  assert.equal(parsed.schemaVersion, '1.0.0');
  assert.equal(parsed.app, 'BamYazd Vision 360');
  assert.equal(parsed.scenes.length, 2);
  assert.equal(parsed.hotspots.length, 1);
  assert.ok(reloaded.file('index.html'));
  assert.ok(reloaded.file('viewer/player.js'));
  assert.ok(reloaded.file('panoramas/front_door.jpg'));
});

test('validateZipManifest rejects malformed manifests cleanly', () => {
  assert.throws(() => validateZipManifest({}), /پشتیبانی نمی‌شود|معتبر نیست/);
});
