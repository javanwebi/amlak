import type { VisionSpacePreset } from '../types';

export interface SpatialWaypointNode {
  id: string;
  imageName?: string;
  spaceId: string;
  spaceName: string;
  spacePreset: VisionSpacePreset;
  position: [number, number, number];
  forward: [number, number, number];
  lookAt: [number, number, number];
  groundY: number;
  triangulatedPoints?: number;
}

export interface SpatialNavigationEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  kind: 'ground_step' | 'room_entry';
  labelFa: string;
  roomPreset: VisionSpacePreset;
  distanceMeters?: number;
  yawDeg?: number;
  floorPosition: [number, number, number];
}

export interface SpatialManifest {
  schemaVersion: number;
  engine: string;
  floorY: number;
  startNodeId: string;
  registeredImagesCount: number;
  sparsePointsCount: number;
  meanReprojectionErrorPx?: number;
  nodes: SpatialWaypointNode[];
  edges: SpatialNavigationEdge[];
}

export interface ParsedGaussianSplatCloud {
  count: number;
  positions: Float32Array; // 3 * count
  scales: Float32Array; // 3 * count
  rotations: Float32Array; // 4 * count (w, x, y, z) normalized
  colors: Uint8Array; // 4 * count (r, g, b, a)
  boundsMin: [number, number, number];
  boundsMax: [number, number, number];
  center: [number, number, number];
}

const SPLAT_RECORD_BYTES = 32;
const SH_C0 = 0.28209479177387814;

function sigmoid(x: number): number {
  if (x >= 32) return 1;
  if (x <= -32) return 0;
  return 1 / (1 + Math.exp(-x));
}

function clampU8(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/**
 * Parses standard 32-byte-per-Gaussian `.splat` binary files (antimatter15 format).
 */
export function parseSplatBinaryBuffer(buffer: ArrayBuffer): ParsedGaussianSplatCloud {
  if (!buffer || buffer.byteLength === 0 || buffer.byteLength % SPLAT_RECORD_BYTES !== 0) {
    throw new Error(
      `فایل .splat نامعتبر است (${buffer?.byteLength ?? 0} بایت؛ مضرب ۳۲ بایت مورد نیاز است).`
    );
  }
  const count = buffer.byteLength / SPLAT_RECORD_BYTES;
  const f32 = new Float32Array(buffer);
  const u8 = new Uint8Array(buffer);

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const colors = new Uint8Array(count * 4);

  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;

  for (let i = 0; i < count; i++) {
    const fBase = i * 8;
    const bBase = i * SPLAT_RECORD_BYTES;

    const x = f32[fBase + 0];
    const y = f32[fBase + 1];
    const z = f32[fBase + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error(`مختصات نامعتبر در گاوسی شماره ${i}`);
    }

    positions[i * 3 + 0] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;

    scales[i * 3 + 0] = Math.max(1e-4, f32[fBase + 3]);
    scales[i * 3 + 1] = Math.max(1e-4, f32[fBase + 4]);
    scales[i * 3 + 2] = Math.max(1e-4, f32[fBase + 5]);

    colors[i * 4 + 0] = u8[bBase + 24];
    colors[i * 4 + 1] = u8[bBase + 25];
    colors[i * 4 + 2] = u8[bBase + 26];
    colors[i * 4 + 3] = u8[bBase + 27];

    const qw = (u8[bBase + 28] - 128) / 128;
    const qx = (u8[bBase + 29] - 128) / 128;
    const qy = (u8[bBase + 30] - 128) / 128;
    const qz = (u8[bBase + 31] - 128) / 128;
    const qLen = Math.hypot(qw, qx, qy, qz) || 1;
    rotations[i * 4 + 0] = qw / qLen;
    rotations[i * 4 + 1] = qx / qLen;
    rotations[i * 4 + 2] = qy / qLen;
    rotations[i * 4 + 3] = qz / qLen;
  }

  return {
    count,
    positions,
    scales,
    rotations,
    colors,
    boundsMin: [minX, minY, minZ],
    boundsMax: [maxX, maxY, maxZ],
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
  };
}

/**
 * Parses standard 3D Gaussian Splatting `.ply` (binary_little_endian or ascii) directly in browser.
 */
export function parseGaussianPlyBuffer(buffer: ArrayBuffer, flipColmapYz = true): ParsedGaussianSplatCloud {
  const bytes = new Uint8Array(buffer);
  let headerEnd = -1;
  let markerLen = 0;
  for (let i = 0; i < Math.min(bytes.length, 32768) - 11; i++) {
    // Match "end_header\n" or "end_header\r\n"
    if (
      bytes[i] === 101 && // e
      bytes[i + 1] === 110 && // n
      bytes[i + 2] === 100 && // d
      bytes[i + 3] === 95 && // _
      bytes[i + 4] === 104 && // h
      bytes[i + 5] === 101 && // e
      bytes[i + 6] === 97 && // a
      bytes[i + 7] === 100 && // d
      bytes[i + 8] === 101 && // e
      bytes[i + 9] === 114 // r
    ) {
      if (bytes[i + 10] === 10) {
        headerEnd = i + 11;
        markerLen = 11;
        break;
      }
      if (bytes[i + 10] === 13 && bytes[i + 11] === 10) {
        headerEnd = i + 12;
        markerLen = 12;
        break;
      }
    }
  }
  if (headerEnd < 0 || markerLen === 0) {
    throw new Error('ساختار فایل .ply نامعتبر است (end_header یافت نشد).');
  }

  const headerStr = new TextDecoder('ascii').decode(bytes.subarray(0, headerEnd));
  const lines = headerStr.split(/\r?\n/);
  let format = '';
  let count = 0;
  let inVertex = false;
  const props: Array<{ name: string; type: string; size: number }> = [];
  const typeSize: Record<string, number> = {
    float: 4,
    float32: 4,
    double: 8,
    float64: 8,
    uchar: 1,
    uint8: 1,
    char: 1,
    int8: 1,
    ushort: 2,
    uint16: 2,
    short: 2,
    int16: 2,
    int: 4,
    int32: 4,
    uint: 4,
    uint32: 4,
  };

  for (const raw of lines) {
    const parts = raw.trim().split(/\s+/);
    if (parts[0] === 'format') format = parts[1];
    else if (parts[0] === 'element') {
      inVertex = parts[1] === 'vertex';
      if (inVertex) count = Number(parts[2] || 0);
    } else if (parts[0] === 'property' && inVertex) {
      const ptype = parts[1];
      const pname = parts[2];
      const size = typeSize[ptype];
      if (!size) throw new Error(`نوع داده ناشناخته در PLY: ${ptype}`);
      props.push({ name: pname, type: ptype, size });
    }
  }
  if (count <= 0) throw new Error('فایل PLY فاقد نقطه است.');

  const idxOf = new Map<string, number>();
  const offsets: number[] = [];
  let stride = 0;
  props.forEach((p, i) => {
    idxOf.set(p.name, i);
    offsets.push(stride);
    stride += p.size;
  });

  const positions = new Float32Array(count * 3);
  const scales = new Float32Array(count * 3);
  const rotations = new Float32Array(count * 4);
  const colors = new Uint8Array(count * 4);

  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity;
  let maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;

  const dv = new DataView(buffer, headerEnd);
  const asciiRows =
    format === 'ascii'
      ? new TextDecoder('ascii').decode(bytes.subarray(headerEnd)).split(/\r?\n/)
      : null;

  const readVal = (rowIdx: number, propName: string, fallback: number): number => {
    const pIdx = idxOf.get(propName);
    if (pIdx === undefined) return fallback;
    if (asciiRows) {
      const cols = asciiRows[rowIdx]?.trim().split(/\s+/);
      return cols && cols[pIdx] !== undefined ? Number(cols[pIdx]) : fallback;
    }
    const off = rowIdx * stride + offsets[pIdx];
    const pType = props[pIdx].type;
    if (pType === 'float' || pType === 'float32') return dv.getFloat32(off, true);
    if (pType === 'double' || pType === 'float64') return dv.getFloat64(off, true);
    if (pType === 'uchar' || pType === 'uint8') return dv.getUint8(off);
    if (pType === 'int' || pType === 'int32') return dv.getInt32(off, true);
    return fallback;
  };

  for (let i = 0; i < count; i++) {
    const x = readVal(i, 'x', 0);
    let y = readVal(i, 'y', 0);
    let z = readVal(i, 'z', 0);
    if (flipColmapYz) {
      y = -y;
      z = -z;
    }

    positions[i * 3 + 0] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;

    if (idxOf.has('scale_0')) {
      scales[i * 3 + 0] = Math.exp(Math.min(5, readVal(i, 'scale_0', -3)));
      scales[i * 3 + 1] = Math.exp(Math.min(5, readVal(i, 'scale_1', -3)));
      scales[i * 3 + 2] = Math.exp(Math.min(5, readVal(i, 'scale_2', -3)));
    } else {
      scales[i * 3 + 0] = 0.025;
      scales[i * 3 + 1] = 0.025;
      scales[i * 3 + 2] = 0.025;
    }

    if (idxOf.has('f_dc_0')) {
      colors[i * 4 + 0] = clampU8((0.5 + SH_C0 * readVal(i, 'f_dc_0', 0)) * 255);
      colors[i * 4 + 1] = clampU8((0.5 + SH_C0 * readVal(i, 'f_dc_1', 0)) * 255);
      colors[i * 4 + 2] = clampU8((0.5 + SH_C0 * readVal(i, 'f_dc_2', 0)) * 255);
    } else if (idxOf.has('red')) {
      colors[i * 4 + 0] = clampU8(readVal(i, 'red', 180));
      colors[i * 4 + 1] = clampU8(readVal(i, 'green', 180));
      colors[i * 4 + 2] = clampU8(readVal(i, 'blue', 180));
    } else {
      colors[i * 4 + 0] = 180;
      colors[i * 4 + 1] = 180;
      colors[i * 4 + 2] = 180;
    }

    colors[i * 4 + 3] = idxOf.has('opacity')
      ? clampU8(sigmoid(readVal(i, 'opacity', 2)) * 255)
      : 240;

    if (idxOf.has('rot_0')) {
      const rw = readVal(i, 'rot_0', 1);
      const rx = readVal(i, 'rot_1', 0);
      let ry = readVal(i, 'rot_2', 0);
      let rz = readVal(i, 'rot_3', 0);
      if (flipColmapYz) {
        ry = -ry;
        rz = -rz;
      }
      const qLen = Math.hypot(rw, rx, ry, rz) || 1;
      rotations[i * 4 + 0] = rw / qLen;
      rotations[i * 4 + 1] = rx / qLen;
      rotations[i * 4 + 2] = ry / qLen;
      rotations[i * 4 + 3] = rz / qLen;
    } else {
      rotations[i * 4 + 0] = 1;
      rotations[i * 4 + 1] = 0;
      rotations[i * 4 + 2] = 0;
      rotations[i * 4 + 3] = 0;
    }
  }

  return {
    count,
    positions,
    scales,
    rotations,
    colors,
    boundsMin: [minX, minY, minZ],
    boundsMax: [maxX, maxY, maxZ],
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
  };
}

/**
 * Depth-sorts Gaussian splat indices back-to-front along view direction (-viewRow2).
 */
export function sortSplatIndicesBackToFront(
  positions: Float32Array,
  count: number,
  viewMatrixElements: ArrayLike<number>
): Int32Array {
  const m2 = viewMatrixElements[2];
  const m6 = viewMatrixElements[6];
  const m10 = viewMatrixElements[10];
  const m14 = viewMatrixElements[14];

  const depths = new Float32Array(count);
  const indices = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    indices[i] = i;
    const x = positions[i * 3 + 0];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    depths[i] = m2 * x + m6 * y + m10 * z + m14; // more negative = farther away in Three.js view space
  }
  indices.sort((a, b) => depths[a] - depths[b]);
  return indices;
}
