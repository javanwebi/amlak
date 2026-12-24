import type { PropertyType } from '../../types';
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

export interface PropertySpacePlanItem {
  id: string;
  preset: VisionSpacePreset;
  name: string;
  isMandatoryStart?: boolean;
  isMandatoryWorkflow: boolean;
}

export function getPropertySpacePlan(propertyType?: PropertyType): PropertySpacePlanItem[] {
  if (propertyType === 'land') {
    return [
      { id: 'front_door', preset: 'front_door', name: 'نمای بیرونی و بر ملک', isMandatoryStart: true, isMandatoryWorkflow: true },
      { id: 'site_overview', preset: 'site_overview', name: 'مرکز زمین (دید ۳۶۰° اطراف)', isMandatoryWorkflow: true },
      { id: 'courtyard', preset: 'courtyard', name: 'ضلع انتهایی / معبر پشتی', isMandatoryWorkflow: false },
    ];
  }
  if (propertyType === 'old_house') {
    return [
      { id: 'front_door', preset: 'front_door', name: 'درب ورودی / کوچه', isMandatoryStart: true, isMandatoryWorkflow: true },
      { id: 'courtyard', preset: 'courtyard', name: 'حیاط مرکزی / عرصه', isMandatoryWorkflow: true },
      { id: 'living_room', preset: 'living_room', name: 'فضای بنا / اتاق اصلی', isMandatoryWorkflow: false },
    ];
  }
  if (propertyType === 'garden') {
    return [
      { id: 'front_door', preset: 'front_door', name: 'درب ورودی باغ', isMandatoryStart: true, isMandatoryWorkflow: true },
      { id: 'courtyard', preset: 'courtyard', name: 'محوطه و درختان باغ', isMandatoryWorkflow: true },
      { id: 'living_room', preset: 'living_room', name: 'بنا / آلاچیق و استخر', isMandatoryWorkflow: false },
    ];
  }
  if (propertyType === 'shop') {
    return [
      { id: 'front_door', preset: 'front_door', name: 'نمای بیرونی و ویترین مغازه', isMandatoryStart: true, isMandatoryWorkflow: true },
      { id: 'shop_floor', preset: 'shop_floor', name: 'فضای اصلی مغازه', isMandatoryWorkflow: true },
      { id: 'parking', preset: 'parking', name: 'انباری / بالکن تجاری', isMandatoryWorkflow: false },
    ];
  }
  if (propertyType === 'office') {
    return [
      { id: 'front_door', preset: 'front_door', name: 'درب ورودی دفتر', isMandatoryStart: true, isMandatoryWorkflow: true },
      { id: 'entrance_hall', preset: 'hallway', name: 'پذیرش و انتظار', isMandatoryWorkflow: true },
      { id: 'office_room', preset: 'office_room', name: 'اتاق کار / مدیریت', isMandatoryWorkflow: true },
      { id: 'bathroom_1', preset: 'bathroom', name: 'آبدارخانه / سرویس', isMandatoryWorkflow: false },
    ];
  }
  // Residential (apartment, house, villa, other)
  return [
    { id: 'front_door', preset: 'front_door', name: 'درب ورودی', isMandatoryStart: true, isMandatoryWorkflow: true },
    { id: 'entrance_hall', preset: 'hallway', name: 'هال ورودی (داخل درب)', isMandatoryWorkflow: true },
    { id: 'living_room', preset: 'living_room', name: 'هال و پذیرایی', isMandatoryWorkflow: true },
    { id: 'kitchen', preset: 'kitchen', name: 'آشپزخانه', isMandatoryWorkflow: false },
    { id: 'bedroom_1', preset: 'bedroom', name: 'اتاق خواب ۱', isMandatoryWorkflow: false },
    { id: 'bathroom_1', preset: 'bathroom', name: 'سرویس بهداشتی و حمام', isMandatoryWorkflow: false },
  ];
}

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

export function isNodeCompleteAndVerified(node?: VisionCaptureNode | null): boolean {
  if (!node || !node.panoramaBlobKey) return false;
  return node.status === 'ready_360' && Boolean(node.coverage?.isComplete360);
}

export function isSpaceCompleteAndVerified(space?: VisionSpace | null): boolean {
  if (!space || !space.existsInProperty) return false;
  return Boolean(space.confirmed && space.nodes.some((n) => isNodeCompleteAndVerified(n) && n.confirmed !== false));
}

/**
 * Safely upgrades any legacy v1 VisionProject (single panorama per space) into
 * the multi-node v2 model without blindly auto-confirming incomplete panoramas.
 */
export function normalizeVisionProject(raw: VisionProject): VisionProject {
  const now = new Date().toISOString();
  const spaces: VisionSpace[] = (raw.spaces || []).map((sp, idx) => {
    const hasNodes = Array.isArray(sp.nodes) && sp.nodes.length > 0;
    let nodes: VisionCaptureNode[];
    if (hasNodes) {
      nodes = sp.nodes.map((nd, nIdx) => {
        const isComplete = nd.status === 'ready_360' && Boolean(nd.coverage?.isComplete360);
        return {
          ...createDefaultCaptureNode({
            id: nd.id,
            projectId: raw.id,
            spaceId: sp.id,
            name: nd.name || `نقطه ${nIdx + 1}`,
            orderIndex: nd.orderIndex ?? nIdx,
          }),
          ...nd,
          confirmed: Boolean(nd.confirmed && isComplete),
          directions: {
            ...createDefaultDirectionsMap(),
            ...(nd.directions || {}),
          },
          supplementalFrameIds: Array.isArray(nd.supplementalFrameIds) ? nd.supplementalFrameIds : [],
        };
      });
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
        legacyNode.confirmed = sp.status === 'ready_360' && Boolean(sp.coverage?.isComplete360);
      }
      nodes = [legacyNode];
    }

    const entryNode = nodes.find((n) => Boolean(n.panoramaBlobKey)) || nodes[0];
    const existsInProperty = sp.existsInProperty !== undefined ? sp.existsInProperty : true;
    const isMandatoryWorkflow =
      sp.isMandatoryWorkflow !== undefined
        ? sp.isMandatoryWorkflow
        : sp.preset === 'front_door' || sp.preset === 'hallway' || sp.preset === 'living_room';
    const hasVerifiedCompleteNode = nodes.some((n) => isNodeCompleteAndVerified(n));

    return {
      ...sp,
      orderIndex: sp.orderIndex ?? idx,
      existsInProperty,
      isMandatoryWorkflow,
      confirmed: Boolean(sp.confirmed && hasVerifiedCompleteNode),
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
 * Returns every stitched capture node in walk order across existing spaces.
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
 * Strictly filters hotspots shown to public visitors / unedited tour previews:
 * - Must have `approvedByOwner === true`
 * - Target node/space must exist and possess a stitched panorama.
 */
export function getVisitorHotspotsForNode(project: VisionProject, nodeId: string): VisionHotspot[] {
  const readyMap = new Map<string, { space: VisionSpace; node: VisionCaptureNode }>();
  for (const item of getReadyNodesInProject(project)) {
    readyMap.set(item.node.id, item);
  }
  const current = readyMap.get(nodeId);
  if (!current) return [];

  return (project.hotspots || []).filter((h) => {
    if (!h.approvedByOwner) return false;
    const srcMatches =
      h.sourceNodeId === nodeId || (!h.sourceNodeId && h.sourceSceneId === current.space.id);
    if (!srcMatches) return false;
    if (h.kind === 'info') return true;
    const dstId = h.targetNodeId;
    if (dstId && readyMap.has(dstId)) return true;
    if (!dstId && h.targetSceneId) {
      return Array.from(readyMap.values()).some((x) => x.space.id === h.targetSceneId);
    }
    return false;
  });
}

/**
 * Builds candidate navigation suggestions WITHOUT blind auto-approval (`approvedByOwner: false`).
 * Unverified suggestions are shown to the owner/advisor for confirmation rather than published directly.
 */
export function rebuildSuggestedNavigationGraph(project: VisionProject): VisionHotspot[] {
  // Keep ONLY explicitly owner-approved or manually placed hotspots
  const approvedOrManual = project.hotspots.filter((h) => h.approvedByOwner === true || !h.suggestedByCv);
  const existingKeys = new Set(
    approvedOrManual.map((h) => `${h.sourceNodeId || h.sourceSceneId}->${h.targetNodeId || h.targetSceneId}`)
  );

  const suggestions: VisionHotspot[] = [];
  const activeSpaces = [...project.spaces]
    .filter((s) => s.existsInProperty)
    .sort((a, b) => a.orderIndex - b.orderIndex);

  // 1) Intra-space sequential nodes -> candidate 'ground_step' (unconfirmed until owner verifies)
  for (const sp of activeSpaces) {
    const readyNodes = sp.nodes
      .filter((n) => Boolean(n.panoramaBlobKey))
      .sort((a, b) => a.orderIndex - b.orderIndex);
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
          approvedByOwner: false,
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
          approvedByOwner: false,
        });
        existingKeys.add(backKey);
      }
    }
  }

  // 2) Inter-space adjacent doorway candidates (only when confirmed or front_door -> entry candidate, NEVER approved blindly)
  const readySpaces = activeSpaces.filter((sp) => sp.nodes.some((n) => Boolean(n.panoramaBlobKey)));
  const hubSpace =
    readySpaces.find((s) => s.preset === 'living_room') ||
    readySpaces.find((s) => s.preset === 'hallway') ||
    readySpaces.find((s) => s.preset === 'site_overview' || s.preset === 'courtyard' || s.preset === 'shop_floor');

  for (let idx = 0; idx < readySpaces.length - 1; idx++) {
    const srcSp = readySpaces[idx];
    const dstSp = readySpaces[idx + 1];

    const srcReadyNodes = srcSp.nodes.filter((n) => Boolean(n.panoramaBlobKey));
    const dstReadyNodes = dstSp.nodes.filter((n) => Boolean(n.panoramaBlobKey));
    if (srcReadyNodes.length === 0 || dstReadyNodes.length === 0) continue;

    const isSideRoom = (p: VisionSpacePreset) =>
      p === 'kitchen' || p === 'bedroom' || p === 'bathroom' || p === 'balcony' || p === 'office_room';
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

    const cvCandidates = exitNode.stitchDiagnostics?.doorwayCandidatesYaw || [];
    const candidateYaw =
      cvCandidates[0] ??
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

  return [...approvedOrManual, ...suggestions];
}

/**
 * Approves suggested navigation edges directly connecting confirmed spaces/nodes,
 * ONLY when both source and target nodes have completed, verified 360 scans.
 */
export function confirmVerifiedSpaceLinks(project: VisionProject): VisionHotspot[] {
  const readyVerifiedIds = new Set<string>();
  for (const sp of project.spaces) {
    if (!sp.existsInProperty) continue;
    for (const nd of sp.nodes) {
      if (isNodeCompleteAndVerified(nd) && (sp.confirmed || nd.confirmed)) {
        readyVerifiedIds.add(nd.id);
      }
    }
  }
  return project.hotspots.map((hs) => {
    if (hs.approvedByOwner) return hs;
    if (
      hs.sourceNodeId &&
      hs.targetNodeId &&
      readyVerifiedIds.has(hs.sourceNodeId) &&
      readyVerifiedIds.has(hs.targetNodeId)
    ) {
      return { ...hs, approvedByOwner: true };
    }
    return hs;
  });
}

/**
 * Computes arrival yaw when walking forward along a ground_step arrow.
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
  totalComplete360Nodes: number;
  missingWorkflowItemsFa: string[];
  recommendedStage: WorkflowStage;
}

/**
 * Strictly evaluates Step 4 linear workflow gating according to `project.propertyType`.
 * Supplemental amenities remain LOCKED until every mandatory scan space has:
 * 1) `status === 'ready_360'`
 * 2) `coverage.isComplete360 === true`
 * 3) explicit owner confirmation (`confirmed === true`).
 */
export function evaluateWorkflowReadiness(project: VisionProject): WorkflowReadinessReport {
  const existingSpaces = project.spaces.filter((s) => s.existsInProperty);
  const plan = getPropertySpacePlan(project.propertyType);
  const mandatoryPlanItems = plan.filter((p) => p.isMandatoryWorkflow);

  const hasVerifiedNode = (sp?: VisionSpace) =>
    Boolean(sp && sp.nodes.some((n) => isNodeCompleteAndVerified(n)));

  const frontDoor = existingSpaces.find((s) => s.id === 'front_door' || s.preset === 'front_door' || s.isMandatoryStart);
  const entranceReady = hasVerifiedNode(frontDoor) && Boolean(frontDoor?.confirmed);

  const entryPath = existingSpaces.find(
    (s) => s.id === 'entrance_hall' || s.id === 'entry_hall' || s.preset === 'hallway' || s.preset === 'lobby'
  );
  const livingRoom = existingSpaces.find((s) => s.preset === 'living_room');

  const isNonResidential =
    project.propertyType === 'land' ||
    project.propertyType === 'old_house' ||
    project.propertyType === 'garden' ||
    project.propertyType === 'shop';

  const entryPathReady = isNonResidential
    ? true
    : !entryPath || (hasVerifiedNode(entryPath) && Boolean(entryPath.confirmed));
  const livingRoomReady = isNonResidential
    ? true
    : Boolean(livingRoom && hasVerifiedNode(livingRoom) && Boolean(livingRoom.confirmed));

  const missingWorkflowItemsFa: string[] = [];
  for (const item of mandatoryPlanItems) {
    const matched =
      existingSpaces.find((s) => s.id === item.id) ||
      (item.id === 'entrance_hall' ? existingSpaces.find((s) => s.id === 'entry_hall') : undefined) ||
      existingSpaces.find((s) => s.preset === item.preset);
    if (!matched || !hasVerifiedNode(matched) || !matched.confirmed) {
      missingWorkflowItemsFa.push(`${item.name} (پوشش ۳۶۰° کامل و تأیید مالک)`);
    }
  }

  const canUnlockAmenities = missingWorkflowItemsFa.length === 0 && existingSpaces.some((s) => hasVerifiedNode(s));
  const totalReadyNodes = existingSpaces.reduce(
    (sum, sp) => sum + sp.nodes.filter((n) => Boolean(n.panoramaBlobKey)).length,
    0
  );
  const totalComplete360Nodes = existingSpaces.reduce(
    (sum, sp) => sum + sp.nodes.filter((n) => isNodeCompleteAndVerified(n)).length,
    0
  );
  const allExistingConfirmed = canUnlockAmenities;

  let recommendedStage: WorkflowStage = 'entrance';
  if (!entranceReady) {
    recommendedStage = 'entrance';
  } else if (!canUnlockAmenities) {
    recommendedStage = entryPath && !entryPathReady ? 'entry_path' : 'living_room';
  } else if (!project.ownerPublishApproved) {
    recommendedStage = 'preview';
  } else {
    recommendedStage = 'amenities';
  }

  return {
    entranceReady,
    entryPathReady,
    livingRoomReady,
    canUnlockAmenities,
    allExistingConfirmed,
    totalReadyNodes,
    totalComplete360Nodes,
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

export interface SpaceViewpointSuggestion {
  scaleHint: 'compact' | 'large';
  suggestedExtraPoints: number;
  reasonFa: string;
}

/**
 * Qualitatively infers whether a space likely benefits from extra interior viewpoints
 * (e.g. behind furniture or long hallways) using doorway cues & preset — NEVER fabricating metric dimensions.
 */
export function suggestExtraViewpointsForSpace(space: VisionSpace): SpaceViewpointSuggestion {
  const readyNodes = space.nodes.filter((n) => Boolean(n.panoramaBlobKey));
  const doorwayCount = readyNodes.reduce(
    (max, n) => Math.max(max, n.stitchDiagnostics?.doorwayCandidatesYaw?.length ?? 0),
    0
  );
  const isTypicallyLarge =
    space.preset === 'living_room' ||
    space.preset === 'hallway' ||
    space.preset === 'lobby' ||
    space.preset === 'shop_floor' ||
    space.preset === 'courtyard' ||
    space.preset === 'site_overview';

  if ((isTypicallyLarge || doorwayCount >= 3) && readyNodes.length < 2) {
    return {
      scaleHint: 'large',
      suggestedExtraPoints: 1,
      reasonFa:
        'برای پوشش بهتر گوشه‌ها و پشت مبلمان در این فضا، پیشنهاد می‌شود یک نقطه دیگر هم اضافه کنید.',
    };
  }
  return {
    scaleHint: isTypicallyLarge ? 'large' : 'compact',
    suggestedExtraPoints: 0,
    reasonFa: isTypicallyLarge
      ? 'پوشش چندنقطه‌ای این فضا ثبت شده است.'
      : 'برای این فضا یک نقطه مرکزی معمولاً کافی است.',
  };
}

/**
 * Links two viewpoints bidirectionally:
 * - Forward (A -> B): attaches recorded real walking transition video when available.
 * - Return (B -> A): uses directional panorama crossfade (saves quota & avoids reverse video artifacts).
 */
export function attachBidirectionalWalkEdge(params: {
  project: VisionProject;
  sourceSpaceId: string;
  sourceNodeId: string;
  targetSpaceId: string;
  targetNodeId: string;
  targetLabelFa: string;
  sourceLabelFa: string;
  forwardYawDeg: number;
  transitionVideoBlobKey?: string;
  transitionDurationSec?: number;
}): VisionProject {
  const {
    project,
    sourceSpaceId,
    sourceNodeId,
    targetSpaceId,
    targetNodeId,
    targetLabelFa,
    sourceLabelFa,
    forwardYawDeg,
    transitionVideoBlobKey,
    transitionDurationSec,
  } = params;

  const isSameSpace = sourceSpaceId === targetSpaceId;
  const kind = isSameSpace ? 'ground_step' : 'room_entry';
  const targetSpace = project.spaces.find((s) => s.id === targetSpaceId);
  const sourceSpace = project.spaces.find((s) => s.id === sourceSpaceId);
  const sourceNode = sourceSpace?.nodes.find((n) => n.id === sourceNodeId);
  const doorwayYawCandidates = sourceNode?.stitchDiagnostics?.doorwayCandidatesYaw || [];
  const nearestDoorway = doorwayYawCandidates
    .map((yaw) => ({ yaw, distance: angularDistanceSphericalDeg(yaw, 0, forwardYawDeg, 0) }))
    .sort((a, b) => a.distance - b.distance)[0];
  // Prefer a visually detected doorway near the recorded walking heading; otherwise keep the
  // measured heading so a real traversed connection is never lost because CV missed the door.
  const entryYaw = nearestDoorway && nearestDoorway.distance <= 42 ? nearestDoorway.yaw : forwardYawDeg;

  const filtered = project.hotspots.filter(
    (h) =>
      !(
        (h.sourceNodeId === sourceNodeId && h.targetNodeId === targetNodeId) ||
        (h.sourceNodeId === targetNodeId && h.targetNodeId === sourceNodeId)
      )
  );

  const forwardEdge: VisionHotspot = {
    id: `walk_${sourceNodeId}_to_${targetNodeId}`,
    projectId: project.id,
    sourceSceneId: sourceSpaceId,
    targetSceneId: targetSpaceId,
    sourceNodeId,
    targetNodeId,
    yaw: wrapDeg180(entryYaw),
    pitch: isSameSpace ? -18 : -4,
    targetYaw: wrapDeg180(entryYaw),
    targetPitch: 0,
    preserveHeading: isSameSpace,
    roomPreset: targetSpace?.preset,
    kind,
    label: isSameSpace ? `ادامه در ${targetLabelFa}` : targetLabelFa,
    suggestedByCv: false,
    approvedByOwner: true,
    transitionVideoBlobKey,
    transitionDurationSec,
    transitionType: transitionVideoBlobKey ? 'video_forward' : 'crossfade',
  };

  const returnEdge: VisionHotspot = {
    id: `walk_${targetNodeId}_to_${sourceNodeId}`,
    projectId: project.id,
    sourceSceneId: targetSpaceId,
    targetSceneId: sourceSpaceId,
    sourceNodeId: targetNodeId,
    targetNodeId: sourceNodeId,
    yaw: wrapDeg180(entryYaw + 180),
    pitch: isSameSpace ? -18 : -4,
    targetYaw: wrapDeg180(entryYaw + 180),
    targetPitch: 0,
    preserveHeading: isSameSpace,
    roomPreset: sourceSpace?.preset,
    kind,
    label: isSameSpace ? `بازگشت` : `بازگشت به ${sourceLabelFa}`,
    suggestedByCv: false,
    approvedByOwner: true,
    transitionType: 'crossfade',
  };

  return {
    ...project,
    hotspots: [...filtered, forwardEdge, returnEdge],
    updatedAt: new Date().toISOString(),
  };
}


