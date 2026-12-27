import { decodeFeatures, reconstructPair, fuseRelativeRoomSequence, type SpatialFrame, type LocalCloud, type RoomCloud } from '../cv/localSpatialPreview';

type InputFrame = { meta: SpatialFrame; blob: Blob };
function fuseRoom(roomId: string, frames: InputFrame[], decoded: Map<string, Awaited<ReturnType<typeof decodeFeatures>>>): RoomCloud | null {
  const ordered = [...frames].sort((a, b) => a.meta.timestampMs - b.meta.timestampMs);
  const pairs: Array<LocalCloud | null> = [];
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = ordered[i], b = ordered[i + 1];
    if (a.meta.transition || b.meta.transition || b.meta.breakBefore || !a.meta.rotation || !b.meta.rotation) {
      pairs.push(null);
      continue;
    }
    const af = decoded.get(a.meta.key), bf = decoded.get(b.meta.key);
    pairs.push(af && bf ? reconstructPair(a.meta, b.meta, af.features, bf.features, af.rgba) : null);
  }
  return fuseRelativeRoomSequence(roomId, ordered.map(frame => frame.meta), pairs);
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
