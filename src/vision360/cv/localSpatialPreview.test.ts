import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSpatialPreviewFrames, type SpatialFrame } from './localSpatialPreview';
import type { Mat3 } from './captureMath';

const rotation = [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Mat3;
function frame(key: string, timestampMs: number, roomId: string, extra: Partial<SpatialFrame> = {}): SpatialFrame {
  return {
    key, timestampMs, roomId, width: 640, height: 480, hfov: 65, vfov: 50,
    rotation, pitch: 0, yaw: timestampMs % 360, sharpness: 80, ...extra,
  };
}

test('spatial preview excludes transition frames and frames without pose', () => {
  const selected = selectSpatialPreviewFrames([
    frame('a', 0, 'living'),
    frame('transition', 100, 'living', { transition: true }),
    frame('no-pose', 200, 'living', { rotation: null }),
    frame('b', 300, 'living'),
  ]);
  assert.deepEqual(selected.map((item) => item.key), ['a', 'b']);
});

test('spatial preview never samples across room boundaries as a single room sequence', () => {
  const selected = selectSpatialPreviewFrames([
    frame('living-1', 0, 'living'),
    frame('living-2', 100, 'living'),
    frame('bedroom-1', 200, 'bedroom'),
    frame('bedroom-2', 300, 'bedroom'),
  ], 10, 40);
  assert.deepEqual(selected.map((item) => item.roomId), ['living', 'living', 'bedroom', 'bedroom']);
});

test('spatial preview samples each room evenly and respects the total device budget', () => {
  const frames = Array.from({ length: 20 }, (_, i) => frame('living-' + i, i * 100, 'living'))
    .concat(Array.from({ length: 20 }, (_, i) => frame('bedroom-' + i, 3000 + i * 100, 'bedroom')));
  const selected = selectSpatialPreviewFrames(frames, 8, 12);
  assert.equal(selected.length, 12);
  assert.equal(selected.filter((item) => item.roomId === 'living').length, 6);
  assert.equal(selected.filter((item) => item.roomId === 'bedroom').length, 6);
  assert.deepEqual(selected.map((item) => item.timestampMs), [...selected.map((item) => item.timestampMs)].sort((a, b) => a - b));
});
