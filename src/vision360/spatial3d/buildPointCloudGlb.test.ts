import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMultiRoomPointCloudGlb } from './buildPointCloudGlb';
import type { LocalCloud } from '../cv/localSpatialPreview';

const cloud: LocalCloud = {
  points: [{ x: 0, y: 0, z: 0, color: '#ffffff' }],
  firstKey: 'a',
  secondKey: 'b',
  inliers: 8,
  scale: 'relative',
  roomClouds: [
    { roomId: 'entry', points: [{ x: 0, y: 0, z: 0, color: '#ff0000' }, { x: 1, y: 0, z: 0, color: '#00ff00' }], firstKey: 'a', lastKey: 'b', pairCount: 2, inliers: 8, scale: 'relative' },
    { roomId: 'bedroom', points: [{ x: 0, y: 0, z: 1, color: '#0000ff' }], firstKey: 'c', lastKey: 'd', pairCount: 1, inliers: 4, scale: 'relative' },
  ],
};

test('exports a valid GLB with a separate point primitive for each room', async () => {
  const result = buildMultiRoomPointCloudGlb({
    cloud,
    rooms: [{ id: 'entry', name: 'ورودی' }, { id: 'bedroom', name: 'اتاق خواب' }],
    doors: [{ id: 'door-1', sourceId: 'entry', targetId: 'bedroom', x: 0.5, y: 0.5, yaw: 20, pitch: 0, arrivalTime: 1200 }],
  });
  const bytes = new Uint8Array(await result.model.arrayBuffer());
  assert.equal(new TextDecoder().decode(bytes.slice(0, 4)), 'glTF');
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(4, true), 2);
  assert.equal(view.getUint32(8, true), bytes.byteLength);
  const jsonLength = view.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(bytes.slice(20, 20 + jsonLength)).trim());
  assert.equal(gltf.meshes.length, 3);
  assert.equal(gltf.meshes[0].primitives[0].mode, 0);
  assert.equal(gltf.nodes.some((node: { extras?: { isDoorway?: boolean } }) => node.extras?.isDoorway), true);
  assert.equal(result.pointCount, 3);

  const manifest = JSON.parse(await result.manifest.text());
  assert.equal(manifest.engine, 'client-multiview-sparse-point-cloud');
  assert.equal(manifest.coordinateScale, 'relative');
  assert.equal(manifest.rooms.length, 2);
  assert.equal(manifest.doors[0].targetId, 'bedroom');
});
