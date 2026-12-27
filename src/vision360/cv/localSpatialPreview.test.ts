import test from 'node:test';
import assert from 'node:assert/strict';
import { selectSpatialPreviewFrames, type SpatialFrame } from './localSpatialPreview';
import type { Mat3 } from './captureMath';

const rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1] as Mat3;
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


import { fuseRelativeRoomSequence, type LocalCloud } from './localSpatialPreview';

function pair(firstKey: string, secondKey: string, x: number): LocalCloud {
  return {
    points: Array.from({ length: 12 }, (_, i) => ({ x: x + i * 0.001, y: 0, z: 1, color: 'rgb(1,2,3)' })),
    firstKey, secondKey, inliers: 12, scale: 'relative', translationDirection: [1, 0, 0],
  };
}

test('multi-frame fusion accumulates consecutive camera baselines in one room', () => {
  const frames = [frame('a', 0, 'living'), frame('b', 100, 'living'), frame('c', 200, 'living')];
  const cloud = fuseRelativeRoomSequence('living', frames, [pair('a', 'b', 0), pair('b', 'c', 0)]);
  assert.ok(cloud);
  assert.equal(cloud.pairCount, 2);
  assert.equal(cloud.points.length, 24);
  assert.equal(cloud.firstKey, 'a');
  assert.equal(cloud.lastKey, 'c');
  assert.ok(cloud.points[12].x >= 1);
  assert.equal(cloud.scale, 'relative');
});

test('multi-frame fusion breaks at failed pairs and keeps the longest connected segment', () => {
  const frames = [
    frame('a', 0, 'living'), frame('b', 100, 'living'), frame('c', 200, 'living'),
    frame('d', 300, 'living'), frame('e', 400, 'living'),
  ];
  const cloud = fuseRelativeRoomSequence('living', frames, [
    pair('a', 'b', 0), null, pair('c', 'd', 0), pair('d', 'e', 0),
  ]);
  assert.ok(cloud);
  assert.equal(cloud.pairCount, 2);
  assert.equal(cloud.firstKey, 'c');
  assert.equal(cloud.lastKey, 'e');
});

test('multi-frame fusion rejects room changes and doorway transition frames', () => {
  const frames = [
    frame('a', 0, 'living'), frame('b', 100, 'living'),
    frame('door', 200, 'living', { transition: true }), frame('c', 300, 'bedroom'),
  ];
  const cloud = fuseRelativeRoomSequence('living', frames, [
    pair('a', 'b', 0), pair('b', 'door', 0), null,
  ]);
  assert.ok(cloud);
  assert.equal(cloud.pairCount, 1);
  assert.equal(cloud.firstKey, 'a');
  assert.equal(cloud.lastKey, 'b');
});


test('frame sampling carries doorway transition boundaries without decoding transition footage', () => {
  const selected = selectSpatialPreviewFrames([
    frame('a', 0, 'living'),
    frame('door-transition', 150, 'living', { transition: true }),
    frame('b', 300, 'living'),
  ]);
  assert.deepEqual(selected.map(item => item.key), ['a', 'b']);
  assert.equal(selected[1].breakBefore, true);
});

test('fusion starts a new segment after a sampled doorway boundary', () => {
  const frames = [
    frame('a', 0, 'living'),
    frame('b', 100, 'living', { breakBefore: true }),
    frame('c', 200, 'living'),
  ];
  const cloud = fuseRelativeRoomSequence('living', frames, [pair('a', 'b', 0), pair('b', 'c', 0)]);
  assert.ok(cloud);
  assert.equal(cloud.pairCount, 1);
  assert.equal(cloud.firstKey, 'b');
  assert.equal(cloud.lastKey, 'c');
});


test('spatial preview keeps contiguous parallax windows instead of distant uniform samples', () => {
  const frames = Array.from({ length: 72 }, (_, i) => frame('f' + i, i * 480, 'living'));
  const selected = selectSpatialPreviewFrames(frames, 24, 96);
  assert.equal(selected.length, 24);
  const gaps = selected.slice(1).map((item, index) => item.timestampMs - selected[index].timestampMs);
  assert.equal(gaps.filter(gap => gap === 480).length, 21);
  assert.ok(gaps.some(gap => gap > 1600));
  assert.equal(selected.filter(item => item.breakBefore).length, 2);
});

test('spatial preview starts a new clip after long capture gaps and room transitions', () => {
  const selected = selectSpatialPreviewFrames([
    frame('a', 0, 'living'),
    frame('b', 480, 'living'),
    frame('c', 6000, 'living'),
    frame('d', 6480, 'living'),
    frame('door', 7000, 'living', { transition: true }),
    frame('e', 7200, 'living'),
  ], 24, 96);
  assert.deepEqual(selected.map(item => item.key), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(selected[2].breakBefore, true);
  assert.equal(selected[4].breakBefore, true);
});
