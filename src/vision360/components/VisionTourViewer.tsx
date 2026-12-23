import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Bath,
  BedDouble,
  Car,
  Compass,
  DoorOpen,
  Edit3,
  Eye,
  Footprints,
  Home,
  Info,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Move,
  Pause,
  Play,
  Plus,
  Shield,
  Smartphone,
  Sofa,
  Sun,
  Trash2,
  Undo2,
  UtensilsCrossed,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  type HotspotKind,
  SPACE_PRESET_LABELS,
  type VisionCaptureNode,
  type VisionHotspot,
  type VisionProject,
  type VisionSpace,
  type VisionSpacePreset,
} from '../types';
import {
  computeTransitionArrivalView,
  getReadyNodesInProject,
  getVisitorHotspotsForNode,
} from '../cv/navigationGraph';
import { ObjectUrlRegistry, visionDb } from '../storage/indexedDbStore';

interface PannellumHotspotConfig {
  id: string;
  pitch: number;
  yaw: number;
  type: 'custom';
  cssClass?: string;
  createTooltipFunc?: (hotSpotDiv: HTMLElement, args: unknown) => void;
  createTooltipArgs?: unknown;
  clickHandlerFunc?: (evt: MouseEvent, args: unknown) => void;
  clickHandlerArgs?: unknown;
}

interface PannellumViewerHandle {
  destroy?: () => void;
  addScene?: (sceneId: string, config: Record<string, unknown>) => void;
  removeScene?: (sceneId: string) => boolean;
  loadScene?: (sceneId: string, pitch?: number | 'same', yaw?: number | 'same', hfov?: number | 'same') => void;
  getScene?: () => string;
  addHotSpot?: (hs: PannellumHotspotConfig, sceneId?: string) => void;
  removeHotSpot?: (hotspotId: string, sceneId?: string) => boolean;
  getYaw?: () => number;
  getPitch?: () => number;
  getHfov?: () => number;
  setYaw?: (yaw: number, animated?: boolean | number) => void;
  setPitch?: (pitch: number, animated?: boolean | number) => void;
  setHfov?: (hfov: number, animated?: boolean | number) => void;
  startAutoRotate?: (speed?: number, pitch?: number) => void;
  stopAutoRotate?: () => void;
  startOrientation?: () => void;
  stopOrientation?: () => void;
  mouseEventToCoords?: (event: MouseEvent) => [number, number];
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  off?: (event: string, listener?: (...args: unknown[]) => void) => void;
  resize?: () => void;
}

interface PannellumApiHandle {
  viewer: (
    container: HTMLElement | string,
    config: Record<string, unknown>
  ) => PannellumViewerHandle;
}

function getPannellumApi(): PannellumApiHandle | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { pannellum?: PannellumApiHandle }).pannellum;
}

let pannellumLoadPromise: Promise<void> | null = null;

export function ensurePannellumAssetsLoaded(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (getPannellumApi()) return Promise.resolve();
  if (pannellumLoadPromise) return pannellumLoadPromise;

  pannellumLoadPromise = new Promise<void>((resolve, reject) => {
    if (!document.getElementById('bamyazd-pannellum-css')) {
      const link = document.createElement('link');
      link.id = 'bamyazd-pannellum-css';
      link.rel = 'stylesheet';
      link.href = '/vendor/pannellum/pannellum.css';
      document.head.appendChild(link);
    }

    if (!document.getElementById('bamyazd-pannellum-overrides')) {
      const style = document.createElement('style');
      style.id = 'bamyazd-pannellum-overrides';
      style.textContent = `
        .pnlm-render-container, .pnlm-container, .pnlm-ui { position: absolute; inset: 0; }
        .pnlm-container { background: #141416 !important; font-family: 'Vazirmatn', sans-serif !important; }
        .pnlm-load-box, .pnlm-lbar, .pnlm-lmsg { display: none !important; }

        /* Street View Floor Perspective Arrow Marker */
        .by-street-arrow {
          width: 64px; height: 64px; margin-left: -32px; margin-top: -32px;
          border-radius: 9999px;
          background: radial-gradient(circle, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.12) 68%, rgba(255,255,255,0) 100%);
          border: 2px solid rgba(255, 255, 255, 0.92);
          color: #FFFFFF;
          display: flex; align-items: center; justify-content: center;
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
          cursor: pointer;
          transform: perspective(120px) rotateX(48deg);
          transition: transform 0.18s ease, background 0.18s ease, border-color 0.18s ease;
        }
        .by-street-arrow:hover {
          transform: perspective(120px) rotateX(42deg) scale(1.14);
          background: rgba(236, 177, 34, 0.42);
          border-color: #ECB122;
        }

        /* Dedicated Room Doorway Entry Badge */
        .by-room-badge {
          min-width: 48px; height: 48px; margin-left: -24px; margin-top: -24px;
          padding: 0 12px; border-radius: 14px;
          background: rgba(20, 20, 22, 0.92);
          border: 2px solid #ECB122; color: #FFFFFF;
          display: inline-flex; align-items: center; justify-content: center; gap: 6px;
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.58);
          cursor: pointer; white-space: nowrap;
          font-size: 12px; font-weight: 800;
          transition: transform 0.18s ease, background 0.18s ease;
        }
        .by-room-badge:hover {
          transform: scale(1.08);
          background: #ECB122;
          color: #141416;
        }
        .by-room-badge-suggested { border-style: dashed; opacity: 0.94; }
        .by-hotspot-editing { outline: 3px solid #38BDF8; outline-offset: 2px; }
        .by-hotspot-tooltip {
          position: absolute; bottom: 70px; left: 50%; transform: translateX(-50%);
          white-space: nowrap; background: rgba(20, 20, 22, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.28); color: #FFFFFF;
          padding: 3px 9px; border-radius: 8px; font-size: 11px; font-weight: 700;
          pointer-events: none;
        }
      `;
      document.head.appendChild(style);
    }

    const script = document.createElement('script');
    script.id = 'bamyazd-pannellum-js';
    script.src = '/vendor/pannellum/pannellum.js';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('بارگذاری موتور Pannellum انجام نشد.'));
    document.head.appendChild(script);
  });

  return pannellumLoadPromise;
}

const HOTSPOT_KIND_LABELS: Record<HotspotKind, string> = {
  ground_step: 'فلش حرکت روی زمین (استریت‌ویو)',
  room_entry: 'نشانگر ورود به اتاق/فضا',
  doorway: 'درگاه عبور',
  hall: 'مسیر راهرو',
  stairs: 'راه‌پله / طبقه',
  info: 'توضیح نقطه',
};

function renderRoomBadgeSvg(preset?: VisionSpacePreset): string {
  switch (preset) {
    case 'bedroom':
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/></svg>';
    case 'kitchen':
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m16 2-2.3 2.3a3 3 0 0 0 0 4.2l1.8 1.8a3 3 0 0 0 4.2 0L22 8"/><path d="M15 15 3.3 3.3a4.2 4.2 0 0 0 0 6l7.3 7.3c.7.7 2 .7 2.8 0L15 15Zm0 0 7 7"/><path d="m2.1 21.8 6.4-6.3"/></svg>';
    case 'bathroom':
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6 6.5 3.5a1.5 1.5 0 0 0-1-.5C4.683 3 4 3.683 4 4.5V17a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5"/><line x1="10" x2="8" y1="5" y2="7"/><line x1="2" x2="22" y1="12" y2="12"/></svg>';
    case 'balcony':
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/></svg>';
    case 'parking':
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg>';
    case 'living_room':
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 9V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v3"/><path d="M2 11v5a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-5a2 2 0 0 0-4 0v2H6v-2a2 2 0 0 0-4 0Z"/></svg>';
    case 'staircase':
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4v-4h4v-4h4V8h4"/></svg>';
    default:
      return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 4h3a2 2 0 0 1 2 2v14"/><path d="M2 20h3"/><path d="M13 20h9"/><path d="M10 12v.01"/><path d="M13 4.562v16.157a1 1 0 0 1-1.242.97L5 20V5.562a2 2 0 0 1 1.515-1.94l4-1A2 2 0 0 1 13 4.561Z"/></svg>';
  }
}

export function RoomPresetIcon({ preset }: { preset?: VisionSpacePreset }) {
  switch (preset) {
    case 'bedroom':
      return <BedDouble className="w-3.5 h-3.5" />;
    case 'kitchen':
      return <UtensilsCrossed className="w-3.5 h-3.5" />;
    case 'bathroom':
      return <Bath className="w-3.5 h-3.5" />;
    case 'balcony':
      return <Sun className="w-3.5 h-3.5" />;
    case 'parking':
      return <Car className="w-3.5 h-3.5" />;
    case 'living_room':
      return <Sofa className="w-3.5 h-3.5" />;
    case 'front_door':
      return <DoorOpen className="w-3.5 h-3.5" />;
    default:
      return <MapPin className="w-3.5 h-3.5" />;
  }
}

const MAX_OBJECT_URL_CACHE_NODES = 10;

export interface VisionTourViewerProps {
  project: VisionProject;
  propertyId?: string;
  initialSceneId?: string;
  initialNodeId?: string;
  hasWebGL?: boolean;
  editable?: boolean;
  onUpdateProject?: (nextProject: VisionProject) => Promise<void> | void;
  onOpenPrivacyRedactor?: (space: VisionSpace, node: VisionCaptureNode) => void;
  onClose?: () => void;
  fullscreenPortal?: boolean;
}

export function VisionTourViewer({
  project,
  propertyId,
  initialSceneId,
  initialNodeId,
  hasWebGL = true,
  editable = false,
  onUpdateProject,
  onOpenPrivacyRedactor,
  onClose,
  fullscreenPortal = true,
}: VisionTourViewerProps) {
  const readyNodes = useMemo(() => getReadyNodesInProject(project), [project]);

  const readySpaces = useMemo(
    () =>
      project.spaces.filter(
        (s) => s.existsInProperty && s.nodes.some((n) => Boolean(n.panoramaBlobKey))
      ),
    [project.spaces]
  );

  const frontDoorNode = useMemo(() => {
    const startEntry =
      readyNodes.find((item) => item.space.isMandatoryStart) || readyNodes[0];
    return startEntry?.node;
  }, [readyNodes]);

  const [activeNodeId, setActiveNodeId] = useState<string>(() => {
    if (initialNodeId && readyNodes.some((x) => x.node.id === initialNodeId)) {
      return initialNodeId;
    }
    if (initialSceneId) {
      const spMatch = readyNodes.find((x) => x.space.id === initialSceneId);
      if (spMatch) return spMatch.node.id;
    }
    return readyNodes[0]?.node.id || '';
  });

  const [historyStack, setHistoryStack] = useState<
    Array<{ nodeId: string; yaw: number; pitch: number }>
  >([]);
  const [activeTransitionClip, setActiveTransitionClip] = useState<{
    url: string;
    targetNodeId: string;
    targetYaw?: number;
    targetPitch?: number;
    label: string;
  } | null>(null);
  const transitionTimerRef = useRef<number | null>(null);
  const transitionUrlRef = useRef<string | null>(null);

  const activeEntry = useMemo(
    () => readyNodes.find((x) => x.node.id === activeNodeId) || readyNodes[0],
    [readyNodes, activeNodeId]
  );
  const activeSpace = activeEntry?.space;
  const activeNode = activeEntry?.node;

  const registryRef = useRef<ObjectUrlRegistry>(new ObjectUrlRegistry());
  const stageRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PannellumViewerHandle | null>(null);
  const viewerMountedSceneKeyRef = useRef<string | null>(null);
  const registeredSceneKeysRef = useRef<Set<string>>(new Set());
  const renderedHotspotsBySceneRef = useRef<Map<string, VisionHotspot[]>>(new Map());
  const hotspotDomMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const lruOrderRef = useRef<string[]>([]);

  const [viewerReady, setViewerReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(!hasWebGL);
  const [transitioning, setTransitioning] = useState(false);
  const [lastTransitionMs, setLastTransitionMs] = useState<number>(0);
  const [autoTourActive, setAutoTourActive] = useState(false);
  const [gyroActive, setGyroActive] = useState(false);
  const [spacesDrawerOpen, setSpacesDrawerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Editor state
  const [editorMode, setEditorMode] = useState<'none' | 'add_hotspot' | 'move_hotspot'>('none');
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(null);
  const [draftTargetNodeId, setDraftTargetNodeId] = useState<string>(() => {
    const other = readyNodes.find((x) => x.node.id !== activeNodeId);
    return other?.node.id || '';
  });
  const [draftHotspotKind, setDraftHotspotKind] = useState<HotspotKind>('ground_step');
  const [draftHotspotLabel, setDraftHotspotLabel] = useState('');
  const [fallbackPanX, setFallbackPanX] = useState(50);

  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [nodeFullUrls, setNodeFullUrls] = useState<Record<string, string>>({});
  const [nodeLowUrls, setNodeLowUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!readyNodes.some((x) => x.node.id === activeNodeId) && readyNodes[0]) {
      setActiveNodeId(readyNodes[0].node.id);
    }
  }, [readyNodes, activeNodeId]);

  useEffect(() => {
    const other = readyNodes.find((x) => x.node.id !== activeNodeId);
    if (other && (!draftTargetNodeId || draftTargetNodeId === activeNodeId)) {
      setDraftTargetNodeId(other.node.id);
    }
  }, [activeNodeId, readyNodes, draftTargetNodeId]);

  // Deterministic cleanup of ALL WebGL & ObjectURL resources strictly on unmount
  useEffect(() => {
    const reg = registryRef.current;
    return () => {
      try {
        viewerRef.current?.stopAutoRotate?.();
        viewerRef.current?.stopOrientation?.();
        viewerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      viewerRef.current = null;
      viewerMountedSceneKeyRef.current = null;
      registeredSceneKeysRef.current.clear();
      renderedHotspotsBySceneRef.current.clear();
      hotspotDomMapRef.current.clear();
      reg.revokeAll();
    };
  }, []);

  // Load lightweight space thumbnails
  useEffect(() => {
    let cancelled = false;
    const loadThumbs = async () => {
      const next: Record<string, string> = {};
      for (const sp of readySpaces) {
        const entryNode = sp.nodes.find((n) => Boolean(n.panoramaBlobKey));
        const key = entryNode?.thumbnailBlobKey || entryNode?.panoramaBlobKey || sp.thumbnailBlobKey;
        if (!key) continue;
        const asset = await visionDb.getBlobAsset(key);
        if (cancelled) return;
        if (asset) {
          next[sp.id] = registryRef.current.createOrGet(`thumb:${key}`, asset.blob);
        }
      }
      if (!cancelled) setThumbUrls(next);
    };
    loadThumbs();
    return () => {
      cancelled = true;
    };
  }, [readySpaces]);

  // Hotspots originating from current node: strictly verified for visitors, all edges for owner editor
  const nodeHotspots = useMemo(() => {
    if (!activeNode || !activeSpace) return [];
    if (!editable) {
      return getVisitorHotspotsForNode(project, activeNode.id);
    }
    return project.hotspots.filter((h) => {
      if (h.sourceNodeId) return h.sourceNodeId === activeNode.id;
      return h.sourceSceneId === activeSpace.id && activeNode.orderIndex === 0;
    });
  }, [project, activeNode, activeSpace, editable]);

  // Progressive 2-stage loading (lowRes preview first -> fullRes upgrade) + 1-hop Image.decode() + bounded LRU cache
  useEffect(() => {
    if (!activeNode) return;
    let cancelled = false;

    const preloadWindow = async () => {
      const hopNodeIds = new Set<string>([activeNode.id]);
      for (const hs of nodeHotspots) {
        if (hs.targetNodeId) hopNodeIds.add(hs.targetNodeId);
        else if (hs.targetSceneId) {
          const spEntry = readyNodes.find((x) => x.space.id === hs.targetSceneId);
          if (spEntry) hopNodeIds.add(spEntry.node.id);
        }
      }
      const curIdx = readyNodes.findIndex((x) => x.node.id === activeNode.id);
      if (curIdx >= 0 && readyNodes.length > 1) {
        hopNodeIds.add(readyNodes[(curIdx + 1) % readyNodes.length].node.id);
      }

      // Maintain bounded LRU order (active node + 1-hop neighbors at front, max MAX_OBJECT_URL_CACHE_NODES)
      const nextLru = [
        activeNode.id,
        ...Array.from(hopNodeIds).filter((id) => id !== activeNode.id),
        ...lruOrderRef.current.filter((id) => !hopNodeIds.has(id)),
      ].slice(0, MAX_OBJECT_URL_CACHE_NODES);
      lruOrderRef.current = nextLru;
      const keepSet = new Set(nextLru);

      const nextLow: Record<string, string> = {};
      const nextFull: Record<string, string> = {};

      // Stage 1: Immediately fetch active low-res preview so user never stares at blank screen
      if (activeNode.lowResPanoramaBlobKey) {
        const lowKey = `low:${activeNode.lowResPanoramaBlobKey}`;
        const lowAsset = await visionDb.getBlobAsset(activeNode.lowResPanoramaBlobKey);
        if (!cancelled && lowAsset) {
          const url = registryRef.current.createOrGet(lowKey, lowAsset.blob);
          nextLow[activeNode.id] = url;
          setNodeLowUrls((prev) => ({ ...prev, [activeNode.id]: url }));
        }
      }

      // Stage 2: Load full panorama for active node & decode 1-hop neighbors cleanly off main draw frame
      for (const item of readyNodes) {
        const nd = item.node;
        if (!hopNodeIds.has(nd.id)) continue;

        if (nd.lowResPanoramaBlobKey) {
          const lAsset = await visionDb.getBlobAsset(nd.lowResPanoramaBlobKey);
          if (cancelled) return;
          if (lAsset) {
            nextLow[nd.id] = registryRef.current.createOrGet(
              `low:${nd.lowResPanoramaBlobKey}`,
              lAsset.blob
            );
          }
        }

        if (nd.panoramaBlobKey) {
          const fAsset = await visionDb.getBlobAsset(nd.panoramaBlobKey);
          if (cancelled) return;
          if (fAsset) {
            const fullUrl = registryRef.current.createOrGet(
              `pano:${nd.panoramaBlobKey}`,
              fAsset.blob
            );
            nextFull[nd.id] = fullUrl;
            // Decode 1-hop panoramas gently in background so navigation feels instantaneous
            try {
              const img = new Image();
              img.decoding = 'async';
              img.src = fullUrl;
              if (typeof img.decode === 'function') {
                await img.decode().catch(() => undefined);
              }
            } catch {
              // ignore decode errors
            }
          }
        }
      }

      // Evict nodes outside bounded LRU window
      for (const item of readyNodes) {
        const nd = item.node;
        if (!keepSet.has(nd.id)) {
          if (nd.panoramaBlobKey) registryRef.current.revokeKey(`pano:${nd.panoramaBlobKey}`);
          if (nd.lowResPanoramaBlobKey) registryRef.current.revokeKey(`low:${nd.lowResPanoramaBlobKey}`);
        }
      }

      if (!cancelled) {
        setNodeLowUrls((prev) => ({ ...prev, ...nextLow }));
        setNodeFullUrls((prev) => ({ ...prev, ...nextFull }));
      }
    };

    preloadWindow();
    return () => {
      cancelled = true;
    };
  }, [activeNode, nodeHotspots, readyNodes]);

  const arrivalOverrideRef = useRef<{ yaw?: number; pitch?: number } | null>(null);

  const finishTransitionClip = useCallback(() => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    setActiveTransitionClip((prev) => {
      if (!prev) return null;
      if (transitionUrlRef.current) {
        URL.revokeObjectURL(transitionUrlRef.current);
        transitionUrlRef.current = null;
      }
      arrivalOverrideRef.current = { yaw: prev.targetYaw, pitch: prev.targetPitch };
      setActiveNodeId(prev.targetNodeId);
      setSelectedHotspotId(null);
      setEditorMode('none');
      window.setTimeout(() => setTransitioning(false), 120);
      return null;
    });
  }, []);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
      if (transitionUrlRef.current) {
        URL.revokeObjectURL(transitionUrlRef.current);
      }
    };
  }, []);

  const navigateToNode = useCallback(
    (
      targetNodeId: string,
      options?: {
        yaw?: number;
        pitch?: number;
        pushHistory?: boolean;
        transitionVideoBlobKey?: string;
        transitionType?: 'video_forward' | 'crossfade';
        transitionLabel?: string;
      }
    ) => {
      const targetEntry = readyNodes.find((x) => x.node.id === targetNodeId);
      if (!targetEntry) return;

      const t0 = performance.now();
      const curYaw = viewerRef.current?.getYaw?.() ?? activeNode?.initialYaw ?? 0;
      const curPitch = viewerRef.current?.getPitch?.() ?? activeNode?.initialPitch ?? 0;

      if (options?.pushHistory !== false && activeNode && activeNode.id !== targetNodeId) {
        setHistoryStack((prev) => [
          ...prev.slice(-19),
          { nodeId: activeNode.id, yaw: curYaw, pitch: curPitch },
        ]);
      }

      // Forward transition video playback when recorded and present in IndexedDB
      if (options?.transitionType === 'video_forward' && options.transitionVideoBlobKey) {
        const blobKey = options.transitionVideoBlobKey;
        setTransitioning(true);
        void (async () => {
          try {
            const asset = await visionDb.getBlobAsset(blobKey);
            if (asset && asset.blob && asset.blob.size > 0) {
              if (transitionUrlRef.current) {
                URL.revokeObjectURL(transitionUrlRef.current);
              }
              const clipUrl = URL.createObjectURL(asset.blob);
              transitionUrlRef.current = clipUrl;
              setActiveTransitionClip({
                url: clipUrl,
                targetNodeId,
                targetYaw: options.yaw,
                targetPitch: options.pitch,
                label: options.transitionLabel || targetEntry.space.name,
              });
              // Safety timeout in case mobile browser stalls ended event
              if (transitionTimerRef.current !== null) {
                window.clearTimeout(transitionTimerRef.current);
              }
              transitionTimerRef.current = window.setTimeout(() => {
                finishTransitionClip();
              }, 8500);
              setLastTransitionMs(Math.round(performance.now() - t0));
              return;
            }
          } catch {
            // Fall through smoothly to directional crossfade
          }
          arrivalOverrideRef.current = { yaw: options?.yaw, pitch: options?.pitch };
          setActiveNodeId(targetNodeId);
          setSelectedHotspotId(null);
          setEditorMode('none');
          window.setTimeout(() => {
            setTransitioning(false);
            setLastTransitionMs(Math.round(performance.now() - t0));
          }, 180);
        })();
        return;
      }

      arrivalOverrideRef.current = { yaw: options?.yaw, pitch: options?.pitch };
      setTransitioning(true);

      // Subtle Street-View step-forward zoom pulse without resetting viewer
      try {
        const v = viewerRef.current;
        if (v?.getHfov && v?.setHfov) {
          v.setHfov(Math.max(46, (v.getHfov() || 96) - 12), 160);
        }
      } catch {
        // ignore
      }

      window.setTimeout(() => {
        setActiveNodeId(targetNodeId);
        setSelectedHotspotId(null);
        setEditorMode('none');
        window.setTimeout(() => {
          setTransitioning(false);
          setLastTransitionMs(Math.round(performance.now() - t0));
        }, 160);
      }, 140);
    },
    [readyNodes, activeNode, finishTransitionClip]
  );

  // Refs bridging mutable React callbacks into the single persistent Pannellum viewer
  const editableRef = useRef(editable);
  const editorModeRef = useRef(editorMode);
  const selectedHotspotIdRef = useRef(selectedHotspotId);
  const readyNodesRef = useRef(readyNodes);
  const navigateToNodeRef = useRef(navigateToNode);

  useEffect(() => {
    editableRef.current = editable;
    editorModeRef.current = editorMode;
    selectedHotspotIdRef.current = selectedHotspotId;
    readyNodesRef.current = readyNodes;
    navigateToNodeRef.current = navigateToNode;
  }, [editable, editorMode, selectedHotspotId, readyNodes, navigateToNode]);

  // Update editing outline class directly on hotspot DOM elements without touching Pannellum WebGL
  useEffect(() => {
    hotspotDomMapRef.current.forEach((el, hsId) => {
      if (hsId === selectedHotspotId) {
        el.classList.add('by-hotspot-editing');
      } else {
        el.classList.remove('by-hotspot-editing');
      }
    });
  }, [selectedHotspotId]);

  const buildPannellumHotspots = useCallback((hotspots: VisionHotspot[]): PannellumHotspotConfig[] => {
    return hotspots.map((hs) => {
      const targetEntry = hs.targetNodeId
        ? readyNodesRef.current.find((x) => x.node.id === hs.targetNodeId)
        : hs.targetSceneId
        ? readyNodesRef.current.find((x) => x.space.id === hs.targetSceneId)
        : undefined;
      const isGroundArrow = hs.kind === 'ground_step' || hs.kind === 'hall';

      return {
        id: hs.id,
        yaw: hs.yaw,
        pitch: hs.pitch,
        type: 'custom',
        cssClass: `${isGroundArrow ? 'by-street-arrow' : 'by-room-badge'} ${
          !isGroundArrow && hs.suggestedByCv && !hs.approvedByOwner
            ? 'by-room-badge-suggested'
            : ''
        } ${hs.id === selectedHotspotIdRef.current ? 'by-hotspot-editing' : ''}`,
        createTooltipFunc: (div) => {
          div.setAttribute('role', 'button');
          div.setAttribute('aria-label', hs.label);
          div.setAttribute('data-hotspot-kind', hs.kind);
          hotspotDomMapRef.current.set(hs.id, div);

          if (isGroundArrow) {
            div.innerHTML =
              '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>';
            const tip = document.createElement('span');
            tip.className = 'by-hotspot-tooltip';
            tip.textContent = hs.label;
            div.appendChild(tip);
          } else {
            const preset = hs.roomPreset || targetEntry?.space.preset;
            const iconSpan = document.createElement('span');
            iconSpan.style.display = 'inline-flex';
            iconSpan.innerHTML = renderRoomBadgeSvg(preset);
            const textSpan = document.createElement('span');
            textSpan.textContent = hs.label;
            div.appendChild(iconSpan);
            div.appendChild(textSpan);
          }
        },
        clickHandlerFunc: () => {
          const liveTarget = hs.targetNodeId
            ? readyNodesRef.current.find((x) => x.node.id === hs.targetNodeId)
            : hs.targetSceneId
            ? readyNodesRef.current.find((x) => x.space.id === hs.targetSceneId)
            : undefined;

          if (editableRef.current) {
            setSelectedHotspotId(hs.id);
            if (editorModeRef.current === 'none' && liveTarget) {
              const curYaw = viewerRef.current?.getYaw?.() ?? 0;
              const arrival = computeTransitionArrivalView({
                currentViewerYaw: curYaw,
                hotspot: hs,
                targetNode: liveTarget.node,
              });
              navigateToNodeRef.current(liveTarget.node.id, {
                yaw: arrival.yaw,
                pitch: arrival.pitch,
                transitionVideoBlobKey: hs.transitionVideoBlobKey,
                transitionType: hs.transitionType,
                transitionLabel: hs.label || liveTarget.space.name,
              });
            }
          } else if (liveTarget) {
            const curYaw = viewerRef.current?.getYaw?.() ?? 0;
            const arrival = computeTransitionArrivalView({
              currentViewerYaw: curYaw,
              hotspot: hs,
              targetNode: liveTarget.node,
            });
            navigateToNodeRef.current(liveTarget.node.id, {
              yaw: arrival.yaw,
              pitch: arrival.pitch,
              transitionVideoBlobKey: hs.transitionVideoBlobKey,
              transitionType: hs.transitionType,
              transitionLabel: hs.label || liveTarget.space.name,
            });
          } else if (hs.description) {
            setStatusNote(hs.description);
          }
        },
      };
    });
  }, []);

  const handleGoBack = () => {
    if (historyStack.length === 0) return;
    const last = historyStack[historyStack.length - 1];
    setHistoryStack((prev) => prev.slice(0, -1));
    navigateToNode(last.nodeId, {
      yaw: last.yaw,
      pitch: last.pitch,
      pushHistory: false,
    });
  };

  const handleRestartFrontDoor = () => {
    if (!frontDoorNode) return;
    setHistoryStack([]);
    navigateToNode(frontDoorNode.id, {
      yaw: frontDoorNode.initialYaw,
      pitch: frontDoorNode.initialPitch,
      pushHistory: false,
    });
  };

  // Prefer full-res once decoded, otherwise low-res preview
  const isUsingFullRes = Boolean(activeNode && nodeFullUrls[activeNode.id]);
  const activeUrl = activeNode
    ? nodeFullUrls[activeNode.id] || nodeLowUrls[activeNode.id]
    : undefined;

  // Persistent Pannellum Lifecycle: mounts ONCE, switches scenes & upgrades fullRes via addScene + loadScene
  useEffect(() => {
    if (!activeNode || !activeSpace || !activeUrl || webglFailed || !stageRef.current) {
      return;
    }
    let cancelled = false;

    const syncSceneInPersistentViewer = async () => {
      try {
        await ensurePannellumAssetsLoaded();
        const api = getPannellumApi();
        if (cancelled || !stageRef.current || !api) return;

        const targetSceneKey = `${activeNode.id}::${isUsingFullRes ? 'full' : 'low'}`;
        const pHotspots = buildPannellumHotspots(nodeHotspots);

        // First-time mount: initialize ONE multi-scene Pannellum WebGL viewer
        if (!viewerRef.current) {
          const startYaw = arrivalOverrideRef.current?.yaw ?? activeNode.initialYaw ?? 0;
          const startPitch = arrivalOverrideRef.current?.pitch ?? activeNode.initialPitch ?? 0;
          const startHfov = activeNode.initialHfov || 96;
          arrivalOverrideRef.current = null;

          const viewer = api.viewer(stageRef.current, {
            default: {
              firstScene: targetSceneKey,
              sceneFadeDuration: 360,
              autoLoad: true,
              showControls: false,
              showFullscreenCtrl: false,
              showZoomCtrl: false,
              compass: true,
              minHfov: 42,
              maxHfov: 118,
              autoRotate: autoTourActive ? -2.2 : 0,
            },
            scenes: {
              [targetSceneKey]: {
                type: 'equirectangular',
                panorama: activeUrl,
                yaw: startYaw,
                pitch: startPitch,
                hfov: startHfov,
                hotSpots: pHotspots,
              },
            },
          });

          viewerRef.current = viewer;
          viewerMountedSceneKeyRef.current = targetSceneKey;
          registeredSceneKeysRef.current.add(targetSceneKey);
          renderedHotspotsBySceneRef.current.set(targetSceneKey, nodeHotspots);
          setViewerReady(true);
          return;
        }

        const viewer = viewerRef.current;

        // Switching to a different scene key (node navigation OR lowRes -> fullRes upgrade)
        if (viewerMountedSceneKeyRef.current !== targetSceneKey) {
          const prevKey = viewerMountedSceneKeyRef.current || '';
          const sameNodeResUpgrade = prevKey.startsWith(`${activeNode.id}::`);

          let nextYaw = arrivalOverrideRef.current?.yaw ?? activeNode.initialYaw ?? 0;
          let nextPitch = arrivalOverrideRef.current?.pitch ?? activeNode.initialPitch ?? 0;
          let nextHfov = activeNode.initialHfov || 96;
          arrivalOverrideRef.current = null;

          if (sameNodeResUpgrade) {
            // Keep exact camera pose when upgrading preview -> full-res without visual jump
            nextYaw = viewer.getYaw?.() ?? nextYaw;
            nextPitch = viewer.getPitch?.() ?? nextPitch;
            nextHfov = viewer.getHfov?.() ?? nextHfov;
          }

          if (!registeredSceneKeysRef.current.has(targetSceneKey)) {
            viewer.addScene?.(targetSceneKey, {
              type: 'equirectangular',
              panorama: activeUrl,
              yaw: nextYaw,
              pitch: nextPitch,
              hfov: nextHfov,
              hotSpots: pHotspots,
            });
            registeredSceneKeysRef.current.add(targetSceneKey);
          }

          viewerMountedSceneKeyRef.current = targetSceneKey;
          renderedHotspotsBySceneRef.current.set(targetSceneKey, nodeHotspots);
          viewer.loadScene?.(targetSceneKey, nextPitch, nextYaw, nextHfov);
          return;
        }

        // Same scene key: diff & hot-swap hotspots without reloading or destroying WebGL
        const prevHotspots = renderedHotspotsBySceneRef.current.get(targetSceneKey) || [];
        const changed =
          prevHotspots.length !== nodeHotspots.length ||
          prevHotspots.some(
            (p, idx) =>
              p.id !== nodeHotspots[idx]?.id ||
              p.yaw !== nodeHotspots[idx]?.yaw ||
              p.pitch !== nodeHotspots[idx]?.pitch ||
              p.label !== nodeHotspots[idx]?.label ||
              p.targetNodeId !== nodeHotspots[idx]?.targetNodeId ||
              p.approvedByOwner !== nodeHotspots[idx]?.approvedByOwner
          );

        if (changed) {
          for (const oldHs of prevHotspots) {
            try {
              viewer.removeHotSpot?.(oldHs.id, targetSceneKey);
              hotspotDomMapRef.current.delete(oldHs.id);
            } catch {
              // ignore
            }
          }
          for (const newCfg of pHotspots) {
            try {
              viewer.addHotSpot?.(newCfg, targetSceneKey);
            } catch {
              // ignore
            }
          }
          renderedHotspotsBySceneRef.current.set(targetSceneKey, nodeHotspots);
        }
      } catch {
        if (!cancelled) setWebglFailed(true);
      }
    };

    syncSceneInPersistentViewer();
    return () => {
      cancelled = true;
    };
  }, [
    activeNode,
    activeSpace,
    activeUrl,
    isUsingFullRes,
    nodeHotspots,
    webglFailed,
    autoTourActive,
    buildPannellumHotspots,
  ]);

  useEffect(() => {
    const v = viewerRef.current;
    if (!v) return;
    if (autoTourActive) v.startAutoRotate?.(-2.3);
    else v.stopAutoRotate?.();
  }, [autoTourActive]);

  useEffect(() => {
    if (!autoTourActive || readyNodes.length <= 1) return;
    const timer = window.setInterval(() => {
      const idx = readyNodes.findIndex((x) => x.node.id === activeNode?.id);
      const next = readyNodes[(idx + 1) % readyNodes.length];
      if (next) {
        navigateToNode(next.node.id, {
          yaw: next.node.initialYaw,
          pitch: next.node.initialPitch,
        });
      }
    }, 8500);
    return () => window.clearInterval(timer);
  }, [autoTourActive, activeNode?.id, readyNodes, navigateToNode]);

  const handleToggleGyro = async () => {
    const v = viewerRef.current;
    if (!v) return;
    if (gyroActive) {
      v.stopOrientation?.();
      setGyroActive(false);
      return;
    }
    try {
      const devOr = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      };
      if (typeof devOr?.requestPermission === 'function') {
        const res = await devOr.requestPermission();
        if (res !== 'granted') {
          setStatusNote('اجازه دسترسی به ژیروسکوپ داده نشد.');
          return;
        }
      }
      v.startOrientation?.();
      setGyroActive(true);
    } catch {
      setStatusNote('ژیروسکوپ در این دستگاه فعال نیست.');
    }
  };

  const handleToggleFullscreen = async () => {
    const el = rootRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // ignore
    }
  };

  const handleSaveEntryAngle = async () => {
    if (!activeSpace || !activeNode || !onUpdateProject || !viewerRef.current) return;
    const yaw = Math.round(viewerRef.current.getYaw?.() ?? activeNode.initialYaw);
    const pitch = Math.round(viewerRef.current.getPitch?.() ?? activeNode.initialPitch);
    const hfov = Math.round(viewerRef.current.getHfov?.() ?? activeNode.initialHfov);

    const nextSpaces: VisionSpace[] = project.spaces.map((sp) => {
      if (sp.id !== activeSpace.id) return sp;
      const nextNodes = sp.nodes.map((nd) =>
        nd.id === activeNode.id
          ? { ...nd, initialYaw: yaw, initialPitch: pitch, initialHfov: hfov, updatedAt: new Date().toISOString() }
          : nd
      );
      return {
        ...sp,
        nodes: nextNodes,
        initialYaw: activeNode.orderIndex === 0 ? yaw : sp.initialYaw,
        initialPitch: activeNode.orderIndex === 0 ? pitch : sp.initialPitch,
        initialHfov: activeNode.orderIndex === 0 ? hfov : sp.initialHfov,
      };
    });
    await onUpdateProject({ ...project, spaces: nextSpaces });
    setStatusNote(`زاویه دید اولیه «${activeSpace.name} · ${activeNode.name}» ذخیره شد.`);
  };

  const handleStageClick = async (evt: React.MouseEvent<HTMLDivElement>) => {
    if (!editable || editorMode === 'none' || !activeSpace || !activeNode || !onUpdateProject || !viewerRef.current) {
      return;
    }
    const coords = viewerRef.current.mouseEventToCoords?.(evt.nativeEvent);
    if (!coords) return;
    const [pitchRaw, yawRaw] = coords;
    const pitch = Number(pitchRaw.toFixed(1));
    const yaw = Number(yawRaw.toFixed(1));

    if (editorMode === 'add_hotspot') {
      const targetEntry = readyNodes.find((x) => x.node.id === draftTargetNodeId);
      const label =
        draftHotspotLabel.trim() ||
        (targetEntry
          ? draftHotspotKind === 'ground_step'
            ? `حرکت به ${targetEntry.node.name}`
            : targetEntry.space.name
          : HOTSPOT_KIND_LABELS[draftHotspotKind]);

      const newHotspot: VisionHotspot = {
        id: `hs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        projectId: project.id,
        sourceSceneId: activeSpace.id,
        targetSceneId: draftHotspotKind === 'info' ? undefined : targetEntry?.space.id,
        sourceNodeId: activeNode.id,
        targetNodeId: draftHotspotKind === 'info' ? undefined : targetEntry?.node.id,
        yaw,
        pitch: draftHotspotKind === 'ground_step' ? Math.min(-14, pitch) : pitch,
        targetYaw: targetEntry?.node.initialYaw ?? 0,
        targetPitch: targetEntry?.node.initialPitch ?? 0,
        preserveHeading: draftHotspotKind === 'ground_step',
        roomPreset: targetEntry?.space.preset,
        kind: draftHotspotKind,
        label,
        approvedByOwner: true,
        suggestedByCv: false,
      };
      await onUpdateProject({
        ...project,
        hotspots: [...project.hotspots, newHotspot],
      });
      setSelectedHotspotId(newHotspot.id);
      setDraftHotspotLabel('');
      setEditorMode('none');
      setStatusNote(`نشانگر «${newHotspot.label}» روی تصویر قرار گرفت.`);
    } else if (editorMode === 'move_hotspot' && selectedHotspotId) {
      await onUpdateProject({
        ...project,
        hotspots: project.hotspots.map((h) =>
          h.id === selectedHotspotId ? { ...h, yaw, pitch, approvedByOwner: true } : h
        ),
      });
      setEditorMode('none');
      setStatusNote('مکان نشانگر به‌روزرسانی شد.');
    }
  };

  const selectedHotspot = project.hotspots.find((h) => h.id === selectedHotspotId);

  const handleDeleteHotspot = async (hotspotId: string) => {
    if (!onUpdateProject) return;
    await onUpdateProject({
      ...project,
      hotspots: project.hotspots.filter((h) => h.id !== hotspotId),
    });
    if (selectedHotspotId === hotspotId) setSelectedHotspotId(null);
  };

  const handleUpdateSelectedHotspot = async (patch: Partial<VisionHotspot>) => {
    if (!onUpdateProject || !selectedHotspot) return;
    await onUpdateProject({
      ...project,
      hotspots: project.hotspots.map((h) =>
        h.id === selectedHotspot.id ? { ...h, ...patch, approvedByOwner: true } : h
      ),
    });
  };

  const content = (
    <div
      ref={rootRef}
      dir="rtl"
      data-testid="vision360-viewer"
      data-active-scene={activeSpace?.id || ''}
      data-active-node={activeNode?.id || ''}
      data-last-transition-ms={lastTransitionMs}
      className={`${
        fullscreenPortal ? 'fixed inset-0 z-[95]' : 'relative w-full h-[540px] rounded-2xl overflow-hidden'
      } bg-[#141416] text-white select-none flex flex-col`}
    >
      {/* Top Visitor Navigation Header */}
      <header className="relative z-20 flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 bg-[#141416]/92 border-b border-white/10 backdrop-blur-md">
        <div className="flex items-center gap-2 min-w-0">
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="بستن نمایشگر ۳۶۰"
              className="w-11 h-11 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          )}
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white truncate">
              {activeSpace ? `${activeSpace.name}${editable && activeNode ? ` — ${activeNode.name}` : ''}` : project.title}
            </h2>
            <p className="text-[11px] text-[#B8B8C2] truncate">
              {project.title}
              {editable && activeNode?.coverage
                ? activeNode.coverage.isComplete360
                  ? ' · ۳۶۰° کامل'
                  : ` · پوشش ${activeNode.coverage.coveragePercent}٪`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {historyStack.length > 0 && (
            <button
              type="button"
              onClick={handleGoBack}
              className="min-h-[42px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Undo2 className="w-4 h-4 text-[#ECB122]" />
              <span className="hidden sm:inline">بازگشت</span>
            </button>
          )}

          {frontDoorNode && activeNode?.id !== frontDoorNode.id && (
            <button
              type="button"
              onClick={handleRestartFrontDoor}
              className="min-h-[42px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Home className="w-4 h-4 text-[#ECB122]" />
              <span className="hidden md:inline">درب ورودی</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setAutoTourActive((v) => !v)}
            className={`min-h-[42px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              autoTourActive
                ? 'bg-[#ECB122] text-[#141416]'
                : 'bg-[#24242B] hover:bg-[#2F2F38] text-white'
            }`}
          >
            {autoTourActive ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span className="hidden sm:inline">{autoTourActive ? 'توقف' : 'بازدید خودکار'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleGyro}
            aria-label="کنترل ژیروسکوپ"
            className={`min-h-[42px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              gyroActive
                ? 'bg-[#ECB122] text-[#141416]'
                : 'bg-[#24242B] hover:bg-[#2F2F38] text-white'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span className="hidden sm:inline">ژیروسکوپ</span>
          </button>

          <button
            type="button"
            onClick={() => setSpacesDrawerOpen((v) => !v)}
            aria-label="فهرست فضاها"
            className="min-h-[42px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Layers className="w-4 h-4 text-[#ECB122]" />
            <span>فضاها ({readySpaces.length})</span>
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'تمام‌صفحه'}
            className="w-11 h-11 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white flex items-center justify-center shrink-0"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main WebGL Panorama & Real Video Transition Stage */}
      <div className="relative flex-1 overflow-hidden bg-[#141416]">
        {readyNodes.length === 0 ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
            <Compass className="w-10 h-10 text-[#ECB122]" />
            <p className="text-sm font-bold text-white">هنوز هیچ فضای دوخته‌شده‌ای برای نمایش وجود ندارد.</p>
          </div>
        ) : webglFailed ? (
          <div className="relative w-full h-full overflow-hidden flex items-center justify-center bg-[#141416]">
            {activeUrl ? (
              <div
                className="w-full h-full bg-cover bg-no-repeat transition-[background-position] duration-150"
                style={{
                  backgroundImage: `url(${activeUrl})`,
                  backgroundPosition: `${fallbackPanX}% 50%`,
                  backgroundSize: '200% 100%',
                }}
              />
            ) : null}
            <div className="absolute bottom-24 inset-x-4 max-w-md mx-auto bg-[#1B1B1F]/95 border border-white/15 rounded-xl p-3 flex items-center gap-3">
              <span className="text-xs text-[#B8B8C2] shrink-0">چرخش افقی (حالت سازگار):</span>
              <input
                type="range"
                min={0}
                max={100}
                value={fallbackPanX}
                onChange={(e) => setFallbackPanX(Number(e.target.value))}
                aria-label="چرخش افقی پانوراما"
                className="flex-1 accent-[#ECB122]"
              />
            </div>
          </div>
        ) : (
          <div
            ref={stageRef}
            onClick={handleStageClick}
            className={`w-full h-full ${editorMode !== 'none' ? 'cursor-crosshair' : 'cursor-grab'}`}
          />
        )}

        {/* Real Forward Walking Transition Video Overlay (A -> B) */}
        {activeTransitionClip && (
          <div
            data-testid="vision-transition-video-overlay"
            onClick={finishTransitionClip}
            className="absolute inset-0 z-30 bg-[#141416] flex items-center justify-center cursor-pointer"
          >
            <video
              src={activeTransitionClip.url}
              autoPlay
              muted
              playsInline
              onEnded={finishTransitionClip}
              onError={finishTransitionClip}
              className="w-full h-full object-cover"
            />
            <div className="absolute bottom-6 inset-x-0 flex items-center justify-center gap-2 pointer-events-none">
              <span className="px-4 py-2 rounded-xl bg-[#141416]/85 border border-white/15 text-xs font-bold text-white">
                حرکت به سمت {activeTransitionClip.label} · لمس برای رد کردن
              </span>
            </div>
          </div>
        )}

        {/* Smooth Step Crossfade without White/Black Jitter */}
        <div
          className={`pointer-events-none absolute inset-0 bg-[#141416] transition-opacity duration-200 ${
            transitioning && !activeTransitionClip ? 'opacity-45' : 'opacity-0'
          }`}
        />

        {/* Zoom Controls */}
        {!webglFailed && viewerReady && (
          <div className="absolute left-4 bottom-24 z-20 flex flex-col gap-2">
            <button
              type="button"
              aria-label="بزرگ‌نمایی"
              onClick={() => {
                const cur = viewerRef.current?.getHfov?.() ?? 95;
                viewerRef.current?.setHfov?.(Math.max(42, cur - 14), 180);
              }}
              className="w-11 h-11 rounded-xl bg-[#1B1B1F]/90 border border-white/15 hover:border-[#ECB122] text-white flex items-center justify-center"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              aria-label="کوچک‌نمایی"
              onClick={() => {
                const cur = viewerRef.current?.getHfov?.() ?? 95;
                viewerRef.current?.setHfov?.(Math.min(118, cur + 14), 180);
              }}
              className="w-11 h-11 rounded-xl bg-[#1B1B1F]/90 border border-white/15 hover:border-[#ECB122] text-white flex items-center justify-center"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Owner Editor Toolbar */}
        {editable && activeSpace && activeNode && (
          <div className="absolute top-3 right-3 z-20 flex flex-col gap-2 max-w-[355px]">
            <div className="bg-[#1B1B1F]/95 border border-white/15 rounded-2xl p-3 space-y-2.5 shadow-xl backdrop-blur-md">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSaveEntryAngle}
                  className="min-h-[38px] px-2.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5 text-[#ECB122]" />
                  <span>تنظیم دید اولیه</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditorMode((m) => (m === 'add_hotspot' ? 'none' : 'add_hotspot'))
                  }
                  className={`min-h-[38px] px-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
                    editorMode === 'add_hotspot'
                      ? 'bg-[#ECB122] text-[#141416]'
                      : 'bg-[#24242B] hover:bg-[#32323B] text-white'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{editorMode === 'add_hotspot' ? 'لغو' : 'افزودن فلش/درگاه'}</span>
                </button>
                {onOpenPrivacyRedactor && (
                  <button
                    type="button"
                    onClick={() => onOpenPrivacyRedactor(activeSpace, activeNode)}
                    className="min-h-[38px] px-2.5 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Shield className="w-3.5 h-3.5 text-[#ECB122]" />
                    <span>محو پلاک/چهره</span>
                  </button>
                )}
              </div>

              {editorMode === 'add_hotspot' && (
                <div className="pt-2 border-t border-white/10 space-y-2 text-xs">
                  <p className="text-[#ECB122] font-bold">
                    نوع نشانگر و مقصد را انتخاب کرده و روی محل دلخواه در تصویر کلیک کنید:
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={draftHotspotKind}
                      onChange={(e) => setDraftHotspotKind(e.target.value as HotspotKind)}
                      className="h-9 px-2 rounded-lg bg-[#141416] border border-white/15 text-white text-xs"
                    >
                      <option value="ground_step">فلش حرکت روی زمین</option>
                      <option value="room_entry">نشانگر ورود به اتاق</option>
                      <option value="stairs">راه‌پله / طبقه</option>
                      <option value="info">توضیح نقطه</option>
                    </select>
                    <select
                      value={draftTargetNodeId}
                      disabled={draftHotspotKind === 'info'}
                      onChange={(e) => setDraftTargetNodeId(e.target.value)}
                      className="h-9 px-2 rounded-lg bg-[#141416] border border-white/15 text-white text-xs disabled:opacity-40"
                    >
                      <option value="">انتخاب نقطه/فضای مقصد</option>
                      {readyNodes
                        .filter((x) => x.node.id !== activeNode.id)
                        .map((x) => (
                          <option key={x.node.id} value={x.node.id}>
                            {x.space.name} · {x.node.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    value={draftHotspotLabel}
                    onChange={(e) => setDraftHotspotLabel(e.target.value)}
                    placeholder="برچسب (مثال: قدم جلو یا اتاق خواب)"
                    className="w-full h-9 px-2.5 rounded-lg bg-[#141416] border border-white/15 text-white text-xs"
                  />
                </div>
              )}

              {selectedHotspot && (
                <div className="pt-2 border-t border-white/10 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#ECB122] truncate">
                      {selectedHotspot.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedHotspotId(null)}
                      className="text-[#B8B8C2] hover:text-white"
                    >
                      بستن
                    </button>
                  </div>
                  <select
                    value={selectedHotspot.targetNodeId || ''}
                    onChange={(e) => {
                      const target = readyNodes.find((x) => x.node.id === e.target.value);
                      handleUpdateSelectedHotspot({
                        targetNodeId: target?.node.id,
                        targetSceneId: target?.space.id,
                        roomPreset: target?.space.preset,
                      });
                    }}
                    className="w-full h-9 px-2 rounded-lg bg-[#141416] border border-white/15 text-white text-xs"
                  >
                    <option value="">بدون مقصد (توضیحی)</option>
                    {readyNodes
                      .filter((x) => x.node.id !== activeNode.id)
                      .map((x) => (
                        <option key={x.node.id} value={x.node.id}>
                          انتقال به: {x.space.name} · {x.node.name}
                        </option>
                      ))}
                  </select>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditorMode((m) => (m === 'move_hotspot' ? 'none' : 'move_hotspot'))
                      }
                      className={`flex-1 min-h-[36px] px-2.5 rounded-lg font-bold inline-flex items-center justify-center gap-1 ${
                        editorMode === 'move_hotspot'
                          ? 'bg-[#38BDF8] text-[#141416]'
                          : 'bg-[#24242B] text-white'
                      }`}
                    >
                      <Move className="w-3.5 h-3.5" />
                      <span>{editorMode === 'move_hotspot' ? 'روی تصویر بزنید' : 'جابه‌جایی'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteHotspot(selectedHotspot.id)}
                      className="min-h-[36px] px-2.5 rounded-lg bg-[#9E2A2B]/80 hover:bg-[#9E2A2B] text-white font-bold inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Toast Banner */}
        {statusNote && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-[#1B1B1F]/95 border border-[#ECB122]/50 text-white text-xs font-bold px-4 py-2 rounded-xl shadow-lg flex items-center gap-2">
            <Info className="w-4 h-4 text-[#ECB122]" />
            <span>{statusNote}</span>
            <button
              type="button"
              onClick={() => setStatusNote(null)}
              className="text-[#B8B8C2] hover:text-white mr-1"
            >
              ×
            </button>
          </div>
        )}

        {/* Rooms / Spaces Drawer */}
        {spacesDrawerOpen && (
          <aside className="absolute top-0 bottom-0 left-0 w-76 max-w-[85vw] z-30 bg-[#1B1B1F]/95 border-r border-white/10 backdrop-blur-md p-4 overflow-y-auto space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <span className="text-sm font-extrabold text-white">فضاهای ثبت‌شده ملک</span>
              <button
                type="button"
                onClick={() => setSpacesDrawerOpen(false)}
                aria-label="بستن فهرست فضاها"
                className="w-9 h-9 rounded-lg bg-[#24242B] text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2.5">
              {readySpaces.map((sp) => {
                const spNodes = sp.nodes.filter((n) => Boolean(n.panoramaBlobKey));
                const isActiveSp = sp.id === activeSpace?.id;
                return (
                  <div
                    key={sp.id}
                    className={`rounded-xl border p-2.5 space-y-2 ${
                      isActiveSp
                        ? 'bg-[#ECB122]/12 border-[#ECB122]'
                        : 'bg-[#24242B] border-white/10'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (spNodes[0]) {
                          navigateToNode(spNodes[0].id, {
                            yaw: spNodes[0].initialYaw,
                            pitch: spNodes[0].initialPitch,
                          });
                        }
                        setSpacesDrawerOpen(false);
                      }}
                      className="w-full flex items-center gap-3 text-right"
                    >
                      <div className="w-16 h-10 rounded-lg bg-[#141416] overflow-hidden shrink-0">
                        {thumbUrls[sp.id] ? (
                          <img src={thumbUrls[sp.id]} alt={sp.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-[#ECB122]">
                            <RoomPresetIcon preset={sp.preset} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-extrabold text-white truncate flex items-center gap-1.5">
                          <RoomPresetIcon preset={sp.preset} />
                          <span>{sp.name}</span>
                        </div>
                        <div className="text-[11px] text-[#B8B8C2] mt-0.5">
                          {spNodes.length} نقطه · {SPACE_PRESET_LABELS[sp.preset]}
                        </div>
                      </div>
                      {isActiveSp && <ArrowRight className="w-4 h-4 text-[#ECB122] shrink-0" />}
                    </button>

                    {editable && spNodes.length > 1 && (
                      <div className="flex flex-wrap gap-1 pt-1 border-t border-white/10">
                        {spNodes.map((nd) => (
                          <button
                            key={nd.id}
                            type="button"
                            onClick={() => {
                              navigateToNode(nd.id, {
                                yaw: nd.initialYaw,
                                pitch: nd.initialPitch,
                              });
                              setSpacesDrawerOpen(false);
                            }}
                            className={`px-2 py-1 rounded-md text-[10px] font-bold ${
                              nd.id === activeNode?.id
                                ? 'bg-[#ECB122] text-[#141416]'
                                : 'bg-[#141416] text-[#D4D4DF] hover:text-white'
                            }`}
                          >
                            {nd.name}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Connected Spaces Strip */}
      {readySpaces.length > 0 && (
        <footer className="relative z-20 bg-[#141416]/95 border-t border-white/10 px-4 py-2.5 flex items-center gap-2 overflow-x-auto pb-[calc(env(safe-area-inset-bottom,0px)+10px)]">
          {readySpaces.map((sp) => {
            const spEntry = sp.nodes.find((n) => Boolean(n.panoramaBlobKey));
            const isActive = sp.id === activeSpace?.id;
            return (
              <button
                key={sp.id}
                type="button"
                onClick={() => {
                  if (spEntry) {
                    navigateToNode(spEntry.id, {
                      yaw: spEntry.initialYaw,
                      pitch: spEntry.initialPitch,
                    });
                  }
                }}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                  isActive
                    ? 'bg-[#ECB122] text-[#141416]'
                    : 'bg-[#24242B] hover:bg-[#2F2F38] text-white'
                }`}
              >
                <RoomPresetIcon preset={sp.preset} />
                <span>{sp.name}</span>
              </button>
            );
          })}
          {editable && activeSpace ? (
            <span className="mr-auto text-[11px] text-[#B8B8C2] inline-flex items-center gap-1 whitespace-nowrap">
              <Edit3 className="w-3.5 h-3.5 text-[#ECB122]" />
              <span>حالت ویرایش فعال</span>
            </span>
          ) : (
            <span className="mr-auto text-[11px] text-[#B8B8C2] inline-flex items-center gap-1 whitespace-nowrap">
              <Footprints className="w-3.5 h-3.5 text-[#ECB122]" />
              <span>روی فلش‌های زمین یا نشانگر اتاق بزنید</span>
            </span>
          )}
        </footer>
      )}
    </div>
  );

  if (fullscreenPortal && typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
}
