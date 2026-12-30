// Pure capture-state rules shared by the camera and regression tests.
export type CaptureHold = { id: string; since: number; lastSample: number };
export function updateCaptureHold(previous: CaptureHold | null, id: string, now: number, duration: number) {
  // A suspended tab, stalled camera or missed samples cannot count as steady time.
  const continuous = previous?.id === id && now >= previous.lastSample && now - previous.lastSample <= 750;
  const hold = { id, since: continuous ? previous.since : now, lastSample: now };
  return { hold, ready: now - hold.since >= duration };
}
export function countTransitionFrames(frames: ReadonlyArray<{transition?: boolean; roomId?: string; timestampMs: number}>, door: {sourceId: string; time: number}): number {
  return frames.filter(f => f.transition && f.roomId === door.sourceId && f.timestampMs >= door.time).length;
}
export function canConfirmArrival(frames: Parameters<typeof countTransitionFrames>[0], door: Parameters<typeof countTransitionFrames>[1]): boolean {
  return countTransitionFrames(frames, door) >= 2;
}
export function targetAligned(yawDelta: number, pitchDelta: number): boolean {
  // Keep yaw tolerance even at the poles: both pole orientations are required.
  return Math.abs(yawDelta) <= 9 && Math.abs(pitchDelta) <= 9;
}
export function targetMarker(yawDelta: number, pitchDelta: number) {
  // Outside the ring until aligned, including large offsets. At alignment
  // center the dot within the reticle rather than clamping it inside always.
  if (targetAligned(yawDelta, pitchDelta)) return {x: 50 + yawDelta * 2, y: 50 - pitchDelta * 2};
  const magnitude = Math.max(Math.abs(yawDelta), Math.abs(pitchDelta), 10);
  return {x:50 + 86*yawDelta/magnitude, y:50 - 86*pitchDelta/magnitude};
}
