import { decodeFeatures, reconstructPair, fuseRelativeRoomSequence, type SpatialFrame, type LocalCloud, type RoomCloud, type FrameLinkRecord } from '../cv/localSpatialPreview';
import { evaluateStationLink } from '../cv/stationLinking';

type InputFrame = { meta: SpatialFrame; blob: Blob };

function fuseRoom(roomId: string, frames: InputFrame[], decoded: Map<string, Awaited<ReturnType<typeof decodeFeatures>>>): { cloud: RoomCloud | null; frameLinks: FrameLinkRecord[] } {
  const ordered = [...frames].sort((a, b) => a.meta.timestampMs - b.meta.timestampMs);
  const pairs: Array<LocalCloud | null> = [];
  const frameLinks: FrameLinkRecord[] = [];
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = ordered[i], b = ordered[i + 1];
    if (a.meta.transition || b.meta.transition || b.meta.breakBefore || !a.meta.rotation || !b.meta.rotation) {
      pairs.push(null);
      continue;
    }
    const af = decoded.get(a.meta.key), bf = decoded.get(b.meta.key);
    if (!af || !bf) { pairs.push(null); continue; }
    const evidence = evaluateStationLink({
      previous: af.features, next: bf.features,
      previousRotation: a.meta.rotation, nextRotation: b.meta.rotation,
      previousHfovDeg: a.meta.hfov, nextHfovDeg: b.meta.hfov,
    });
    frameLinks.push({
      fromKey: a.meta.key, toKey: b.meta.key,
      fromRoomId: a.meta.roomId || 'entry', toRoomId: b.meta.roomId || 'entry', boundary: false,
      decision: evidence.decision, confidence: evidence.confidence,
      matchedFeatures: evidence.matchedFeatures, inliers: evidence.inliers,
      meanAngularErrorDeg: evidence.meanAngularErrorDeg,
      parallaxScore: evidence.parallaxScore, spatialCoverage: evidence.spatialCoverage,
      reason: evidence.reason,
    });
    // Preserve the established point-cloud fusion path until mobile calibration
    // validates thresholds for safely rejecting an adjacent frame pair.
    pairs.push(reconstructPair(a.meta, b.meta, af.features, bf.features, af.rgba));
  }
  const cloud = fuseRelativeRoomSequence(roomId, ordered.map(frame => frame.meta), pairs);
  if (cloud) cloud.frameLinks = frameLinks;
  return { cloud, frameLinks };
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
    const allLinks: FrameLinkRecord[] = [];
    let completedPairs = 0;
    const totalPairs = Array.from(groups.values()).reduce((sum, group) => sum + Math.max(0, group.length - 1), 0);
    for (const [roomId, roomFrames] of groups) {
      const result = fuseRoom(roomId, roomFrames, decoded);
      allLinks.push(...result.frameLinks);
      if (result.cloud) {
        roomClouds.push(result.cloud);
        completedPairs += result.cloud.pairCount;
      }
      self.postMessage({ type: 'progress', stage: 'fuse', done: completedPairs, total: totalPairs });
    }
    // Analyze the doorway walk itself without mixing transition frames into room panoramas.
    const orderedAll = [...input].sort((a, b) => a.meta.timestampMs - b.meta.timestampMs);
    for (let i = 0; i < orderedAll.length - 1; i++) {
      const a = orderedAll[i], b = orderedAll[i + 1];
      const fromRoomId = a.meta.roomId || 'entry';
      const toRoomId = b.meta.roomId || 'entry';
      const boundary = Boolean(a.meta.transition || b.meta.transition || fromRoomId !== toRoomId);
      if (!boundary || !a.meta.rotation || !b.meta.rotation) continue;
      const af = decoded.get(a.meta.key), bf = decoded.get(b.meta.key);
      if (!af || !bf) continue;
      const evidence = evaluateStationLink({
        previous: af.features, next: bf.features,
        previousRotation: a.meta.rotation, nextRotation: b.meta.rotation,
        previousHfovDeg: a.meta.hfov, nextHfovDeg: b.meta.hfov,
      });
      allLinks.push({
        fromKey: a.meta.key, toKey: b.meta.key, fromRoomId, toRoomId, boundary: true,
        decision: evidence.decision, confidence: evidence.confidence,
        matchedFeatures: evidence.matchedFeatures, inliers: evidence.inliers,
        meanAngularErrorDeg: evidence.meanAngularErrorDeg,
        parallaxScore: evidence.parallaxScore, spatialCoverage: evidence.spatialCoverage,
        reason: evidence.reason,
      });
    }
    roomClouds.sort((a, b) => b.points.length - a.points.length);
    const primary = roomClouds[0];
    const cloud: LocalCloud | null = primary ? {
      points: primary.points, firstKey: primary.firstKey, secondKey: primary.lastKey,
      inliers: roomClouds.reduce((sum, room) => sum + room.inliers, 0),
      scale: 'relative', roomClouds, frameLinks: allLinks,
    } : null;
    self.postMessage({ type: 'done', cloud, frameLinks: allLinks });
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'پردازش ناموفق بود' });
  }
};
