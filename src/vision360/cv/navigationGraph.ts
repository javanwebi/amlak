import {
  CAPTURE_DIRECTIONS_META,
  type CaptureDirection,
  type DirectionSlotState,
  SPACE_PRESET_LABELS,
  type VisionCaptureNode,
  type VisionHotspot,
  type VisionProject,
  type VisionSpace,
  type VisionSpacePreset,
  type WorkflowStage,
} from '../types';
import { angularDistanceSphericalDeg, wrapDeg180 } from './captureMath';

export function createDefaultDirectionsMap(): Record<CaptureDirection, DirectionSlotState> {
  const result = {} as Record<CaptureDirection, DirectionSlotState>;
  for (const meta of CAPTURE_DIRECTIONS_META) {
    result[meta.direction] = {
      direction: meta.direction,
      labelFa: meta.labelFa,
      targetYawDeg: meta.targetYawDeg,
      targetPitchDeg: meta.targetPitchDeg,
      status: 'unregistered',
      supplementalFrameIds: [],
    };
  }
  return result;
}

export function createDefaultCaptureNode(params: {
  id?: string;
  projectId: string;
  spaceId: string;
  name?: string;
  orderIndex?: number;
}): VisionCaptureNode {
  const orderIndex = params.orderIndex ?? 0;
  return {
    id: params.id || `${params.spaceId}_node_${orderIndex + 1}`,
    projectId: params.projectId,
    spaceId: params.spaceId,
    name: params.name || `نقطه ${orderIndex + 1}`,
    orderIndex,
    status: 'draft',
    directions: createDefaultDirectionsMap(),
    supplementalFrameIds: [],
    initialYaw: 0,
    initialPitch: 0,
    initialHfov: 96,
    confirmed: false,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Safely upgrades any legacy v1 VisionProject (single panorama per space) into
 * the multi-node v2 model without losing panoramas, frames, coverage, or hotspots.
 */
export function normalizeVisionProject(raw: VisionProject): VisionProject {
  const now = new Date().toISOString();
  const spaces: VisionSpace[] = (raw.spaces || []).map((sp, idx) => {
    const hasNodes = Array.isArray(sp.nodes) && sp.nodes.length > 0;
    let nodes: VisionCaptureNode[];
    if (hasNodes) {
      nodes = sp.nodes.map((nd, nIdx) => ({
        ...createDefaultCaptureNode({
          id: nd.id,
          projectId: raw.id,
          spaceId: sp.id,
          name: nd.name || `نقطه ${nIdx + 1}`,
          orderIndex: nd.orderIndex ?? nIdx,
        }),
        ...nd,
        directions: {
          ...createDefaultDirectionsMap(),
          ...(nd.directions || {}),
        },
        supplementalFrameIds: Array.isArray(nd.supplementalFrameIds) ? nd.supplementalFrameIds : [],
      }));
    } else {
      const legacyNode = createDefaultCaptureNode({
        id: `${sp.id}_node_1`,
        projectId: raw.id,
        spaceId: sp.id,
        name: 'نقطه ۱ (مرکز)',
        orderIndex: 0,
      });
      if (sp.panoramaBlobKey) {
        legacyNode.panoramaBlobKey = sp.panoramaBlobKey;
        legacyNode.lowResPanoramaBlobKey = sp.lowResPanoramaBlobKey;
        legacyNode.thumbnailBlobKey = sp.thumbnailBlobKey;
        legacyNode.coverage = sp.coverage;
        legacyNode.stitchDiagnostics = sp.stitchDiagnostics;
        legacyNode.status = sp.status;
        legacyNode.confirmed = sp.status === 'ready_360' || sp.status === 'ready_partial';
      }
      nodes = [legacyNode];
    }

    const entryNode = nodes.find((n) => Boolean(n.panoramaBlobKey)) || nodes[0];
    const existsInProperty = sp.existsInProperty !== undefined ? sp.existsInProperty : true;
    const isMandatoryWorkflow =
      sp.isMandatoryWorkflow !== undefined
        ? sp.isMandatoryWorkflow
        : sp.preset === 'front_door' || sp.preset === 'hallway' || sp.preset === 'living_room';

    return {
      ...sp,
      orderIndex: sp.orderIndex ?? idx,
      existsInProperty,
      isMandatoryWorkflow,
      confirmed: sp.confirmed !== undefined ? sp.confirmed : Boolean(entryNode?.panoramaBlobKey),
      nodes,
      panoramaBlobKey: entryNode?.panoramaBlobKey ?? sp.panoramaBlobKey,
      lowResPanoramaBlobKey: entryNode?.lowResPanoramaBlobKey ?? sp.lowResPanoramaBlobKey,
      thumbnailBlobKey: entryNode?.thumbnailBlobKey ?? sp.thumbnailBlobKey,
      coverage: entryNode?.coverage ?? sp.coverage,
      stitchDiagnostics: entryNode?.stitchDiagnostics ?? sp.stitchDiagnostics,
      status: entryNode?.status ?? sp.status,
      updatedAt: sp.updatedAt || now,
    };
  });

  // Backfill sourceNodeId / targetNodeId on legacy hotspots so Street View viewer works cleanly
  const firstNodeBySpace = new Map<string, VisionCaptureNode>();
  for (const sp of spaces) {
    const nd = sp.nodes.find((n) => Boolean(n.panoramaBlobKey)) || sp.nodes[0];
    if (nd) firstNodeBySpace.set(sp.id, nd);
  }

  const hotspots: VisionHotspot[] = (raw.hotspots || []).map((hs) => {
    const srcNode = hs.sourceNodeId || firstNodeBySpace.get(hs.sourceSceneId)?.id;
    const dstNode =
      hs.targetNodeId || (hs.targetSceneId ? firstNodeBySpace.get(hs.targetSceneId)?.id : undefined);
    const kind =
      hs.kind === 'hall'
        ? 'ground_step'
        : hs.kind === 'doorway' && dstNode && srcNode
        ? hs.sourceSceneId === hs.targetSceneId
          ? 'ground_step'
          : 'room_entry'
        : hs.kind;
    return {
      ...hs,
      sourceNodeId: srcNode,
      targetNodeId: dstNode,
      kind,
      preserveHeading: hs.preserveHeading ?? kind === 'ground_step',
    };
  });

  return {
    ...raw,
    spaces,
    hotspots,
    supplementalAmenities: Array.isArray(raw.supplementalAmenities) ? raw.supplementalAmenities : [],
    ownerPublishApproved: Boolean(raw.ownerPublishApproved),
    workflowStage: raw.workflowStage || 'entrance',
  };
}

/**
 * Returns every stitched (ready) capture node in topological walk order across spaces that exist in the property.
 */
export function getReadyNodesInProject(project: VisionProject): Array<{
  space: VisionSpace;
  node: VisionCaptureNode;
}> {
  const list: Array<{ space: VisionSpace; node: VisionCaptureNode }> = [];
  const orderedSpaces = [...project.spaces].sort((a, b) => a.orderIndex - b.orderIndex);
  for (const sp of orderedSpaces) {
    if (!sp.existsInProperty) continue;
    const orderedNodes = [...(sp.nodes || [])].sort((a, b) => a.orderIndex - b.orderIndex);
    for (const nd of orderedNodes) {
      if (nd.panoramaBlobKey) {
        list.push({ space: sp, node: nd });
      }
    }
  }
  return list;
}

/**
 * Builds intelligent Street View navigation links:
 * 1) Intra-space sequential nodes -> bidirectional 'ground_step' floor arrows (pitch -28°), preserving visitor yaw.
 * 2) Adjacent spaces along property walk order -> 'room_entry' doorway badges (pitch -4°) using CV doorway candidates when available.
 * Never links distant rooms directly unless the owner already created/approved a custom edge.
 */
export function rebuildSuggestedNavigationGraph(project: VisionProject): VisionHotspot[] {
  // Keep all owner-approved or manual hotspots untouched
  const manualOrApproved = project.hotspots.filter((h) => h.approvedByOwner || !h.suggestedByCv);
  const existingKeys = new Set(
    manualOrApproved.map((h) => `${h.sourceNodeId || h.sourceSceneId}->${h.targetNodeId || h.targetSceneId}`)
  );

  const suggestions: VisionHotspot[] = [];
  const activeSpaces = [...project.spaces]
    .filter((s) => s.existsInProperty)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  // 1) Intra-space ground_step arrows between consecutive captured nodes
  for (const sp of activeSpaces) {
    const readyNodes = sp.nodes.filter((n) => Boolean(n.panoramaBlobKey)).sort((a, b) => a.orderIndex - b.orderIndex);
    for (let i = 0; i < readyNodes.length - 1; i++) {
      const curr = readyNodes[i];
      const next = readyNodes[i + 1];

      const fwdKey = `${curr.id}->${next.id}`;
      if (!existingKeys.has(fwdKey)) {
        suggestions.push({
          id: `hs-step-${curr.id}-${next.id}`,
          projectId: project.id,
          sourceSceneId: sp.id,
          targetSceneId: sp.id,
          sourceNodeId: curr.id,
          targetNodeId: next.id,
          yaw: wrapDeg180(curr.initialYaw),
          pitch: -28,
          targetYaw: next.initialYaw,
          targetPitch: 0,
          preserveHeading: true,
          arrowBearingDeg: 0,
          kind: 'ground_step',
          label: `قدم به ${next.name}`,
          suggestedByCv: true,
          approvedByOwner: true,
        });
        existingKeys.add(fwdKey);
      }

      const backKey = `${next.id}->${curr.id}`;
      if (!existingKeys.has(backKey)) {
        suggestions.push({
          id: `hs-step-${next.id}-${curr.id}`,
          projectId: project.id,
          sourceSceneId: sp.id,
          targetSceneId: sp.id,
          sourceNodeId: next.id,
          targetNodeId: curr.id,
          yaw: wrapDeg180(next.initialYaw + 180),
          pitch: -28,
          targetYaw: wrapDeg180(curr.initialYaw + 180),
          targetPitch: 0,
          preserveHeading: true,
          arrowBearingDeg: 0,
          kind: 'ground_step',
          label: `بازگشت به ${curr.name}`,
          suggestedByCv: true,
          approvedByOwner: true,
        });
        existingKeys.add(backKey);
      }
    }
  }

  // 2) Inter-space adjacent doorway badges: connect exit node of Space[k] <-> entry node of Space[k+1]
  // Plus hub-style connections from living_room / hallway to rooms that follow them
  const readySpaces = activeSpaces.filter((sp) => sp.nodes.some((n) => Boolean(n.panoramaBlobKey)));
  const hubSpace =
    readySpaces.find((s) => s.preset === 'living_room') ||
    readySpaces.find((s) => s.preset === 'hallway');

  for (let idx = 0; idx < readySpaces.length - 1; idx++) {
    const srcSp = readySpaces[idx];
    const dstSp = readySpaces[idx + 1];

    const srcReadyNodes = srcSp.nodes.filter((n) => Boolean(n.panoramaBlobKey));
    const dstReadyNodes = dstSp.nodes.filter((n) => Boolean(n.panoramaBlobKey));
    if (srcReadyNodes.length === 0 || dstReadyNodes.length === 0) continue;

    // For front_door -> entry_path -> living_room: link sequentially;
    // For additional rooms (kitchen, bedrooms, bathroom, balcony) if hub exists and srcSp is another side room, link from hub instead of bedroom-to-bedroom through walls!
    const isSideRoom = (p: VisionSpacePreset) =>
      p === 'kitchen' || p === 'bedroom' || p === 'bathroom' || p === 'balcony';
    const actualSrcSpace =
      hubSpace &&
      hubSpace.id !== dstSp.id &&
      isSideRoom(srcSp.preset) &&
      isSideRoom(dstSp.preset)
        ? hubSpace
        : srcSp;
    const actualSrcNodes = actualSrcSpace.nodes.filter((n) => Boolean(n.panoramaBlobKey));
    const exitNode = actualSrcNodes[actualSrcNodes.length - 1];
    const entryNode = dstReadyNodes[0];

    const candidateYaw =
      exitNode.stitchDiagnostics?.doorwayCandidatesYaw?.[0] ??
      wrapDeg180(exitNode.initialYaw + (actualSrcSpace.id === hubSpace?.id ? idx * 42 - 42 : 0));

    const fwdKey = `${exitNode.id}->${entryNode.id}`;
    if (!existingKeys.has(fwdKey)) {
      const kind = actualSrcSpace.preset === 'staircase' || dstSp.preset === 'staircase' ? 'stairs' : 'room_entry';
      suggestions.push({
        id: `hs-room-${exitNode.id}-${entryNode.id}`,
        projectId: project.id,
        sourceSceneId: actualSrcSpace.id,
        targetSceneId: dstSp.id,
        sourceNodeId: exitNode.id,
        targetNodeId: entryNode.id,
        yaw: candidateYaw,
        pitch: -6,
        targetYaw: entryNode.initialYaw,
        targetPitch: entryNode.initialPitch,
        roomPreset: dstSp.preset,
        preserveHeading: false,
        kind,
        label: dstSp.name || SPACE_PRESET_LABELS[dstSp.preset],
        suggestedByCv: true,
        approvedByOwner: false,
      });
      existingKeys.add(fwdKey);
    }

    // Return doorway back from entryNode to exitNode
    const revKey = `${entryNode.id}->${exitNode.id}`;
    if (!existingKeys.has(revKey)) {
      suggestions.push({
        id: `hs-room-${entryNode.id}-${exitNode.id}`,
        projectId: project.id,
        sourceSceneId: dstSp.id,
        targetSceneId: actualSrcSpace.id,
        sourceNodeId: entryNode.id,
        targetNodeId: exitNode.id,
        yaw: wrapDeg180((entryNode.initialYaw || 0) + 180),
        pitch: -6,
        targetYaw: wrapDeg180(candidateYaw + 180),
        targetPitch: 0,
        roomPreset: actualSrcSpace.preset,
        preserveHeading: false,
        kind: 'room_entry',
        label: `بازگشت به ${actualSrcSpace.name}`,
        suggestedByCv: true,
        approvedByOwner: false,
      });
      existingKeys.add(revKey);
    }
  }

  return [...manualOrApproved, ...suggestions];
}

/**
 * Computes arrival yaw when walking forward along a ground_step arrow:
 * preserves the visitor's looking heading unless explicit override is desired.
 */
export function computeTransitionArrivalView(params: {
  currentViewerYaw: number;
  hotspot: VisionHotspot;
  targetNode: VisionCaptureNode;
}): { yaw: number; pitch: number } {
  const { currentViewerYaw, hotspot, targetNode } = params;
  if (hotspot.kind === 'ground_step' && hotspot.preserveHeading !== false) {
    return {
      yaw: wrapDeg180(currentViewerYaw),
      pitch: typeof hotspot.targetPitch === 'number' ? hotspot.targetPitch : 0,
    };
  }
  return {
    yaw: typeof hotspot.targetYaw === 'number' ? hotspot.targetYaw : targetNode.initialYaw || 0,
    pitch: typeof hotspot.targetPitch === 'number' ? hotspot.targetPitch : targetNode.initialPitch || 0,
  };
}

export interface WorkflowReadinessReport {
  entranceReady: boolean;
  entryPathReady: boolean;
  livingRoomReady: boolean;
  canUnlockAmenities: boolean;
  allExistingConfirmed: boolean;
  totalReadyNodes: number;
  missingWorkflowItemsFa: string[];
  recommendedStage: WorkflowStage;
}

/**
 * Evaluates Step 4 guided linear workflow gating:
 * Supplemental home amenities & final preview approval stay locked until
 * Front Door + Entry Path (if exists) + Living Room are captured/stitched and confirmed.
 */
export function evaluateWorkflowReadiness(project: VisionProject): WorkflowReadinessReport {
  const existingSpaces = project.spaces.filter((s) => s.existsInProperty);
  const frontDoor = existingSpaces.find((s) => s.preset === 'front_door' || s.isMandatoryStart);
  const entryPath = existingSpaces.find((s) => s.preset === 'hallway' || s.preset === 'lobby');
  const livingRoom = existingSpaces.find((s) => s.preset === 'living_room');

  const hasReadyNode = (sp?: VisionSpace) =>
    Boolean(sp && sp.nodes.some((n) => Boolean(n.panoramaBlobKey)));

  const entranceReady = hasReadyNode(frontDoor) && Boolean(frontDoor?.confirmed);
  const entryPathReady = !entryPath || (hasReadyNode(entryPath) && Boolean(entryPath.confirmed));
  const livingRoomReady = hasReadyNode(livingRoom) && Boolean(livingRoom?.confirmed);

  const missingWorkflowItemsFa: string[] = [];
  if (!entranceReady) missingWorkflowItemsFa.push('درب ورودی (تصویربرداری و تایید نقطه شروع)');
  if (entryPath && !entryPathReady) missingWorkflowItemsFa.push(`${entryPath.name} (مسیر ورودی تا هال)`);
  if (!livingRoomReady) missingWorkflowItemsFa.push('هال و پذیرایی (فضای اصلی)');

  const canUnlockAmenities = entranceReady && entryPathReady && livingRoomReady;
  const totalReadyNodes = existingSpaces.reduce(
    (sum, sp) => sum + sp.nodes.filter((n) => Boolean(n.panoramaBlobKey)).length,
    0
  );
  const allExistingConfirmed = existingSpaces.every(
    (sp) => !sp.isMandatoryWorkflow || (hasReadyNode(sp) && sp.confirmed)
  );

  let recommendedStage: WorkflowStage = 'entrance';
  if (!entranceReady) recommendedStage = 'entrance';
  else if (entryPath && !entryPathReady) recommendedStage = 'entry_path';
  else if (!livingRoomReady) recommendedStage = 'living_room';
  else {
    const kitchen = existingSpaces.find((s) => s.preset === 'kitchen');
    const bedrooms = existingSpaces.filter((s) => s.preset === 'bedroom');
    const other = existingSpaces.filter(
      (s) =>
        s.preset !== 'front_door' &&
        s.preset !== 'hallway' &&
        s.preset !== 'lobby' &&
        s.preset !== 'living_room' &&
        s.preset !== 'kitchen' &&
        s.preset !== 'bedroom'
    );
    if (kitchen && !hasReadyNode(kitchen)) recommendedStage = 'kitchen';
    else if (bedrooms.some((b) => !hasReadyNode(b))) recommendedStage = 'bedrooms';
    else if (other.some((o) => !hasReadyNode(o))) recommendedStage = 'other_spaces';
    else if (!project.ownerPublishApproved) recommendedStage = 'preview';
    else recommendedStage = 'amenities';
  }

  return {
    entranceReady,
    entryPathReady,
    livingRoomReady,
    canUnlockAmenities,
    allExistingConfirmed,
    totalReadyNodes,
    missingWorkflowItemsFa,
    recommendedStage,
  };
}

/**
 * Helper to map nearest directional slot from spherical angles.
 */
export function findNearestDirectionForPose(yawDeg: number, pitchDeg: number): CaptureDirection {
  let best: CaptureDirection = 'front';
  let bestDist = Infinity;
  for (const m of CAPTURE_DIRECTIONS_META) {
    const d = angularDistanceSphericalDeg(yawDeg, pitchDeg, m.targetYawDeg, m.targetPitchDeg);
    if (d < bestDist) {
      bestDist = d;
      best = m.direction;
    }
  }
  return best;
}
