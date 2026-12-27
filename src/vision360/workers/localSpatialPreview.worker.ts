import { decodeFeatures, reconstructPair, fuseRelativeRoomSequence, type SpatialFrame, type LocalCloud, type RoomCloud, type StationLinkRecord } from '../cv/localSpatialPreview';
import { evaluateStationLink } from '../cv/stationLinking';

type InputFrame = { meta: SpatialFrame; blob: Blob };
type RoomResult = { cloud: RoomCloud | null; stationLinks: StationLinkRecord[] };

function fuseRoom(roomId: string, frames: InputFrame[], decoded: Map<string, Awaited<ReturnType<typeof decodeFeatures>>>): RoomResult {
  const ordered = [...frames].sort((a, b) => a.meta.timestampMs - b.meta.timestampMs);
  const pairs: Array<LocalCloud | null> = [];
  const stationLinks: StationLinkRecord[] = [];
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = ordered[i], b = ordered[i + 1];
    if (a.meta.transition || b.meta.transition || b.meta.breakBefore || !a.meta.rotation || !b.meta.rotation) {
      pairs.push(null);
      continue;
    }
    const af = decoded.get(a.meta.key), bf = decoded.get(b.meta.key);
    if (!af || !bf) { pairs.push(null); continue; }
    const evidence = evaluateStationLink({
      previous: af.features,
      next: bf.features,
      previousRotation: a.meta.rotation,
      nextRotation: b.meta.rotation,
      previousHfovDeg: a.meta.hfov,
      nextHfovDeg: b.meta.hfov,
    });
    stationLinks.push({
      fromKey: a.meta.key,
      toKey: b.meta.key,
      decision: evidence.decision,
      confidence: evidence.confidence,
      matchedFeatures: evidence.matchedFeatures,
      inliers: evidence.inliers,
      meanAngularErrorDeg: evidence.meanAngularErrorDeg,
      parallaxScore: evidence.parallaxScore,
      spatialCoverage: evidence.spatialCoverage,
      reason: evidence.reason,
    });
    // Only visually-supported adjacent pairs may contribute to a connected cloud.
    pairs.push(evidence.decision === 'connected'
      ? reconstructPair(a.meta, b.meta, af.features, bf.features, af.rgba)
      : null);
  }
  const cloud = fuseRelativeRoomSequence(roomId, ordered.map(frame => frame.meta), pairs);
  if (cloud) cloud.stationLinks = stationLinks;
  return { cloud, stationLinks };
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
    const allLinks: StationLinkRecord[] = [];
    let completedPairs = 0;
    const totalPairs = Array.from(groups.values()).reduce((sum, group) => sum + Math.max(0, group.length - 1), 0);
    for (const [roomId, roomFrames] of groups) {
      const result = fuseRoom(roomId, roomFrames, decoded);
      allLinks.push(...result.stationLinks);
      if (result.cloud) {
        roomClouds.push(result.cloud);
        completedPairs += result.cloud.pairCount;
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
          stationLinks: allLinks,
        }
      : null;
    self.postMessage({ type: 'done', cloud, stationLinks: allLinks });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'پردازش ناموفق بود' });
  }
};
