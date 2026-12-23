import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseGaussianPlyBuffer,
  parseSplatBinaryBuffer,
  sortSplatIndicesBackToFront,
} from './splatParser';

test('parseSplatBinaryBuffer decodes standard 32-byte antimatter15 .splat records and sorts back-to-front', () => {
  const count = 3;
  const buf = new ArrayBuffer(count * 32);
  const f32 = new Float32Array(buf);
  const u8 = new Uint8Array(buf);

  const coords: Array<[number, number, number]> = [
    [0, 0, -1],
    [1, 0, -5],
    [-1, 0, -2.5],
  ];

  coords.forEach(([x, y, z], i) => {
    const fBase = i * 8;
    const bBase = i * 32;
    f32[fBase + 0] = x;
    f32[fBase + 1] = y;
    f32[fBase + 2] = z;
    f32[fBase + 3] = 0.12;
    f32[fBase + 4] = 0.08;
    f32[fBase + 5] = 0.06;
    u8[bBase + 24] = 220;
    u8[bBase + 25] = 175;
    u8[bBase + 26] = 60;
    u8[bBase + 27] = 250;
    u8[bBase + 28] = 255;
    u8[bBase + 29] = 128;
    u8[bBase + 30] = 128;
    u8[bBase + 31] = 128;
  });

  const parsed = parseSplatBinaryBuffer(buf);
  assert.equal(parsed.count, 3);
  assert.equal(parsed.boundsMin[2], -5);
  assert.equal(parsed.boundsMax[2], -1);

  // Identity view matrix: z=-5 is farthest, z=-1 is closest
  const identity = [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
  const sorted = sortSplatIndicesBackToFront(parsed.positions, parsed.count, identity);
  assert.deepEqual(Array.from(sorted), [1, 2, 0]);
});

test('parseGaussianPlyBuffer decodes ASCII Gaussian PLY cleanly', () => {
  const plyText = [
    'ply',
    'format ascii 1.0',
    'element vertex 2',
    'property float x',
    'property float y',
    'property float z',
    'property float f_dc_0',
    'property float f_dc_1',
    'property float f_dc_2',
    'property float opacity',
    'property float scale_0',
    'property float scale_1',
    'property float scale_2',
    'property float rot_0',
    'property float rot_1',
    'property float rot_2',
    'property float rot_3',
    'end_header',
    '0.5 -1.0 -2.0 1.2 0.2 -0.8 2.0 -2.5 -2.5 -2.5 1 0 0 0',
    '-0.5 -1.0 -3.0 0.0 0.5 0.5 1.0 -2.0 -2.0 -2.0 1 0 0 0',
  ].join('\n');

  const buf = new TextEncoder().encode(plyText).buffer;
  const parsed = parseGaussianPlyBuffer(buf, true);
  assert.equal(parsed.count, 2);
  assert.equal(parsed.positions[1], 1.0); // y flipped from -1.0
  assert.equal(parsed.positions[2], 2.0); // z flipped from -2.0
});
