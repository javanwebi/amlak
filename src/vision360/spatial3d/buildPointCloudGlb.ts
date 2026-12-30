import type { LocalCloud, CloudPoint } from '../cv/localSpatialPreview';
import { cloudVec, transformPoint } from '../cv/stereoGeometry';

export interface PointCloudRoomInput {
  id: string;
  name: string;
}
export interface PointCloudDoorInput {
  id: string;
  sourceId: string;
  targetId: string;
  x: number;
  y: number;
  yaw: number | null;
  pitch: number | null;
  arrivalTime?: number;
}
export interface MultiRoomPointCloudManifest {
  version: 1;
  engine: 'client-multiview-sparse-point-cloud';
  coordinateScale: 'relative';
  layout: 'registered-relative' | 'partial-registration' | 'separate-previews';
  pointCount: number;
  rooms: Array<{ id: string; name: string; center: [number, number, number]; pointCount: number; pairCount: number; inliers: number }>;
  doors: Array<{ id: string; sourceId: string; targetId: string; label: string; connected: boolean }>;
  limitations: string[];
}

const MAX_POINTS_PER_ROOM = 12000;
const MAX_TOTAL_POINTS = 48000;

function colorBytes(value: string): [number, number, number] {
  const rgb=/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(value||'');
  if(rgb)return [Number(rgb[1]),Number(rgb[2]),Number(rgb[3])].map(v=>Math.max(0,Math.min(255,v))) as [number,number,number];
  const match = /^#?([0-9a-f]{6})$/i.exec(value || '');
  if (!match) return [220, 220, 220];
  const n = Number.parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function centerAndNormalize(points: readonly CloudPoint[]) {
  const mean: [number, number, number] = [0, 0, 0];
  for (const p of points) { mean[0] += p.x; mean[1] += p.y; mean[2] += p.z; }
  const count = Math.max(1, points.length);
  mean[0] /= count; mean[1] /= count; mean[2] /= count;
  let radius = 0;
  for (const p of points) radius = Math.max(radius, Math.hypot(p.x - mean[0], p.y - mean[1], p.z - mean[2]));
  const scale = radius > 0.0001 ? 1.5 / radius : 1;
  return { mean, scale };
}
function align4(n: number) { return (n + 3) & ~3; }

export function buildMultiRoomPointCloudGlb(input: {
  cloud: LocalCloud;
  rooms: PointCloudRoomInput[];
  doors: PointCloudDoorInput[];
}): { model: Blob; manifest: Blob; pointCount: number } {
  const roomClouds = input.cloud.roomClouds || [];
  const rooms = input.rooms.length ? input.rooms : [{ id: 'entry', name: 'ورودی ملک' }];
  const registration=input.cloud.registration;
  const transforms=new Map((registration?.rooms||[]).filter(t=>Number.isFinite(t.scale)&&t.scale>0&&t.translation.every(Number.isFinite)).map(t=>[t.roomId,t]));
  const reconstructed=rooms.map((room,index)=>{
    const cloud=roomClouds.find(c=>c.roomId===room.id);
    const local=(cloud?.points||(!roomClouds.length&&index===0?input.cloud.points:[])).filter(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)).slice(0,MAX_POINTS_PER_ROOM);
    const transform=transforms.get(room.id);
    const points=transform?local.map(p=>{const [x,y,z]=transformPoint(cloudVec(p),transform);return {...p,x,y,z};}):local;
    return {room,points,registered:Boolean(transform),pairCount:cloud?.pairCount||0,inliers:cloud?.inliers||(!roomClouds.length?input.cloud.inliers:0)};
  });
  const registeredPoints=reconstructed.filter(item=>item.registered).flatMap(item=>item.points);
  const global=registeredPoints.length?centerAndNormalize(registeredPoints):null;
  let separateIndex=0;
  const roomData=reconstructed.map(item=>{
    const normalized=centerAndNormalize(item.points);
    let offset:[number,number,number];
    if(item.registered&&global&&item.points.length){
      normalized.scale=global.scale;
      offset=normalized.mean.map((v,i)=>(v-global.mean[i])*global.scale) as [number,number,number];
    }else{
      // Isolated display islands only. Do not infer positions or draw links.
      offset=[(global?4.5:0)+separateIndex++*4.2,0,0];
    }
    return {...item,normalized,offset};
  });
  let remaining = MAX_TOTAL_POINTS;
  const filtered = roomData.map((item) => {
    const points = item.points.slice(0, remaining);
    remaining -= points.length;
    return { ...item, points };
  });

  const chunks: Uint8Array[] = [];
  const views: Array<Record<string, unknown>> = [];
  const accessors: Array<Record<string, unknown>> = [];
  const meshes: Array<Record<string, unknown>> = [];
  const nodes: Array<Record<string, unknown>> = [];
  let byteOffset = 0;
  let totalPoints = 0;

  const pushBuffer = (bytes: Uint8Array, target: number) => {
    const offset = align4(byteOffset);
    if (offset > byteOffset) chunks.push(new Uint8Array(offset - byteOffset));
    byteOffset = offset;
    const viewIndex = views.length;
    views.push({ buffer: 0, byteOffset, byteLength: bytes.byteLength, target });
    chunks.push(bytes);
    byteOffset += bytes.byteLength;
    return viewIndex;
  };

  filtered.forEach((item, index) => {
    if (!item.points.length) return;
    const positions = new Float32Array(item.points.length * 3);
    const colors = new Uint8Array(item.points.length * 3);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    item.points.forEach((point, i) => {
      const p = [
        (point.x - item.normalized.mean[0]) * item.normalized.scale,
        (point.y - item.normalized.mean[1]) * item.normalized.scale,
        (point.z - item.normalized.mean[2]) * item.normalized.scale,
      ];
      for (let axis = 0; axis < 3; axis++) {
        positions[i * 3 + axis] = p[axis];
        min[axis] = Math.min(min[axis], p[axis]);
        max[axis] = Math.max(max[axis], p[axis]);
      }
      const c = colorBytes(point.color);
      colors.set(c, i * 3);
    });
    const posView = pushBuffer(new Uint8Array(positions.buffer), 34962);
    const colorView = pushBuffer(colors, 34962);
    const posAccessor = accessors.length;
    accessors.push({ bufferView: posView, componentType: 5126, count: item.points.length, type: 'VEC3', min, max });
    const colorAccessor = accessors.length;
    accessors.push({ bufferView: colorView, componentType: 5121, normalized: true, count: item.points.length, type: 'VEC3' });
    meshes.push({ name: item.room.name, primitives: [{ attributes: { POSITION: posAccessor, COLOR_0: colorAccessor }, mode: 0 }] });
    nodes.push({
      name: item.room.name,
      mesh: meshes.length - 1,
      translation: item.offset,
      extras: { roomId: item.room.id, coordinateScale: 'relative', pairCount: item.pairCount, inliers: item.inliers },
    });
    totalPoints += item.points.length;
  });

  if (!totalPoints || !nodes.length) throw new Error('ابرنقاط سه‌بعدی قابل انتشار برای اتاق‌ها ساخته نشد.');

  const includedRoomIds = new Set(filtered.filter((item) => item.points.length).map((item) => item.room.id));
  // A user-confirmed doorway is a navigation link in the panorama, not proof
  // that the independent room clouds share a geometric coordinate system.
  const verifiedDoors=input.doors.filter(door=>door.arrivalTime!==undefined&&includedRoomIds.has(door.sourceId)&&includedRoomIds.has(door.targetId));
  const geometricLinks=new Set((registration?.links||[]).map(link=>link.sourceId+'→'+link.targetId));
  const connected=(door:PointCloudDoorInput)=>transforms.has(door.sourceId)&&transforms.has(door.targetId)&&geometricLinks.has(door.sourceId+'→'+door.targetId);
  const registeredCount=filtered.filter(item=>item.points.length&&item.registered).length;
  const binaryLength = align4(byteOffset);
  const binary = new Uint8Array(binaryLength);
  let cursor = 0;
  for (const chunk of chunks) { binary.set(chunk, cursor); cursor += chunk.byteLength; }
  const json = {
    asset: { version: '2.0', generator: 'BamYazd client multi-view point cloud' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes, meshes, accessors, bufferViews: views,
    buffers: [{ byteLength: binary.byteLength }],
  };
  const jsonBytesRaw = new TextEncoder().encode(JSON.stringify(json));
  const jsonBytes = new Uint8Array(align4(jsonBytesRaw.length));
  jsonBytes.fill(0x20); jsonBytes.set(jsonBytesRaw);
  const totalLength = 12 + 8 + jsonBytes.byteLength + 8 + binary.byteLength;
  const glb = new ArrayBuffer(totalLength);
  const header = new DataView(glb);
  header.setUint32(0, 0x46546c67, true);
  header.setUint32(4, 2, true);
  header.setUint32(8, totalLength, true);
  header.setUint32(12, jsonBytes.byteLength, true);
  header.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(glb, 20, jsonBytes.byteLength).set(jsonBytes);
  const binHeader = 20 + jsonBytes.byteLength;
  header.setUint32(binHeader, binary.byteLength, true);
  header.setUint32(binHeader + 4, 0x004e4942, true);
  new Uint8Array(glb, binHeader + 8, binary.byteLength).set(binary);

  const manifest: MultiRoomPointCloudManifest = {
    version: 1,
    engine: 'client-multiview-sparse-point-cloud',
    coordinateScale: 'relative',
    layout: registeredCount>1?(registeredCount===includedRoomIds.size?'registered-relative':'partial-registration'):'separate-previews',
    pointCount: totalPoints,
    rooms: filtered.filter((item) => item.points.length).map((item) => ({
      id: item.room.id,
      name: item.room.name,
      center: item.offset,
      pointCount: item.points.length,
      pairCount: item.pairCount,
      inliers: item.inliers,
    })),
    doors: verifiedDoors.map((door) => ({
      id: door.id,
      sourceId: door.sourceId,
      targetId: door.targetId,
      label: rooms.find((room) => room.id === door.targetId)?.name || 'اتاق بعدی',
      connected: connected(door),
    })),
    limitations: [
      'ابرنقاط از تطبیق چندنمایی تصاویر در مرورگر ساخته شده و مش متراکم یا اندازه‌گیری متریک نیست.',
      'فقط اتاق‌های دارای تطبیق هندسی معتبر در مختصات مشترک قرار گرفتند. فضاهای مستقل جداگانه برای مرور نمایش داده می‌شوند؛ فاصله و ابعاد واقعی ملک کالیبره نشده‌اند.',
      'برای جزئیات بیشتر، پوشش تصویری و هم‌پوشانی بهتر لازم است.',
    ],
  };
  return {
    model: new Blob([glb], { type: 'model/gltf-binary' }),
    manifest: new Blob([JSON.stringify(manifest)], { type: 'application/json' }),
    pointCount: totalPoints,
  };
}
