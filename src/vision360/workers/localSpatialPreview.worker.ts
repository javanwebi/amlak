import { decodeFeatures, reconstructPair, type SpatialFrame, type LocalCloud, type RoomCloud, type CloudPoint } from '../cv/localSpatialPreview';
import type { Vec3 } from '../cv/captureMath';

type InputFrame = { meta: SpatialFrame; blob: Blob };
type Segment = { points: CloudPoint[]; firstKey: string; lastKey: string; pairCount: number; inliers: number; origin: Vec3 };

function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function fuseRoom(roomId: string, frames: InputFrame[], decoded: Map<string, Awaited<ReturnType<typeof decodeFeatures>>>): RoomCloud | null {
  let current: Segment | null = null;
  const completed: Segment[] = [];

  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i];
    const b = frames[i + 1];
    if (a.meta.transition || b.meta.transition || !a.meta.rotation || !b.meta.rotation) {
      if (current) completed.push(current);
      current = null;
      continue;
    }

    const af = decoded.get(a.meta.key);
    const bf = decoded.get(b.meta.key);
    if (!af || !bf) continue;
    const pair = reconstructPair(a.meta, b.meta, af.features, bf.features, af.rgba);
    if (!pair?.translationDirection) {
      if (current) completed.push(current);
      current = null;
      continue;
    }

    if (!current) {
      current = {
        points: [],
        firstKey: a.meta.key,
        lastKey: b.meta.key,
        pairCount: 0,
        inliers: 0,
        origin: [0, 0, 0],
      };
    }

    for (const point of pair.points) {
      current.points.push({
        x: point.x + current.origin[0],
        y: point.y + current.origin[1],
        z: point.z + current.origin[2],
        color: point.color,
      });
    }
    current.lastKey = b.meta.key;
    current.pairCount += 1;
    current.inliers += pair.inliers;
    // Two-view geometry estimates a direction but not a metric baseline.
    // Unit steps keep the fused trajectory explicitly relative, never metric.
    current.origin = add(current.origin, pair.translationDirection);
  }

  if (current) completed.push(current);
  const best = completed.sort((a, b) => b.pairCount - a.pairCount || b.points.length - a.points.length)[0];
  if (!best || best.pairCount < 1 || best.points.length < 12) return null;
  return {
    roomId,
    points: best.points,
    firstKey: best.firstKey,
    lastKey: best.lastKey,
    pairCount: best.pairCount,
    inliers: best.inliers,
    scale: 'relative',
  };
}

self.onmessage = async (e: MessageEvent<{ frames: InputFrame[] }>) => {
  try {
    const input = e.data.frames;
    const groups = new Map<string, InputFrame[]>();
    for (const frame of input) {
      if (frame.meta.transition || !frame.meta.rotation) continue;
      const roomId = frame.meta.roomId || 'entry';
      const group = groups.get(roomId) || [];
      group.push(frame);
      groups.set(roomId, group);
    }

    const decoded = new Map<string, Awaited<ReturnType<typeof decodeFeatures>>>();
    let decodedCount = 0;
    for (const frame of input) {
      if (!groups.has(frame.meta.roomId || 'entry') || decoded.has(frame.meta.key)) continue;
      decoded.set(frame.meta.key, await decodeFeatures(frame.blob));
      decodedCount++;
      self.postMessage({ type: 'progress', stage: 'decode', done: decodedCount, total: input.length });
    }

    const roomClouds: RoomCloud[] = [];
    let completedPairs = 0;
    const totalPairs = Array.from(groups.values()).reduce((sum, group) => sum + Math.max(0, group.length - 1), 0);
    for (const [roomId, roomFrames] of groups) {
      const ordered = [...roomFrames].sort((a, b) => a.meta.timestampMs - b.meta.timestampMs);
      const cloud = fuseRoom(roomId, ordered, decoded);
      if (cloud) {
        roomClouds.push(cloud);
        completedPairs += cloud.pairCount;
      }
      self.postMessage({ type: 'progress', stage: 'fuse', done: completedPairs, total: totalPairs });
    }

    roomClouds.sort((a, b) => b.points.length - a.points.length);
    const primary = roomClouds[0];
    const cloud: LocalCloud | null = primary
      ? {
          points: primary.points,
          firstKey: primary.firstKey,
          secondKey: primary.lastKey,
          inliers: roomClouds.reduce((sum, room) => sum + room.inliers, 0),
          scale: 'relative',
          roomClouds,
        }
      : null;
    self.postMessage({ type: 'done', cloud });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'پردازش ناموفق بود' });
  }
};
