import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Compass,
  DoorOpen,
  Edit3,
  Eye,
  Footprints,
  Info,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  Move,
  Pause,
  Play,
  Plus,
  Smartphone,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { HotspotKind, VisionHotspot, VisionProject, VisionSpace } from '../types';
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
  loadScene?: (sceneId: string, pitch?: number, yaw?: number, hfov?: number) => void;
  getScene?: () => string;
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
  isOrientationSupported?: () => boolean;
  mouseEventToCoords?: (event: MouseEvent) => [number, number];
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
        .by-vision-hotspot {
          width: 44px; height: 44px; margin-left: -22px; margin-top: -22px;
          border-radius: 9999px; background: rgba(20, 20, 22, 0.88);
          border: 2px solid #ECB122; color: #FFFFFF;
          display: flex; align-items: center; justify-content: center;
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.55); cursor: pointer;
          transition: transform 0.2s ease, background 0.2s ease;
        }
        .by-vision-hotspot:hover { transform: scale(1.1); background: #ECB122; color: #141416; }
        .by-vision-hotspot-suggested { border-style: dashed; opacity: 0.92; }
        .by-vision-hotspot-editing { border-color: #38BDF8; box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.35); }
        .by-vision-hotspot-badge {
          position: absolute; bottom: 50px; left: 50%; transform: translateX(-50%);
          white-space: nowrap; background: rgba(20, 20, 22, 0.92);
          border: 1px solid rgba(236, 177, 34, 0.45); color: #FFFFFF;
          padding: 4px 10px; border-radius: 8px; font-size: 11px; font-weight: 700;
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
  doorway: 'ورودی / درگاه',
  hall: 'مسیر به فضا',
  stairs: 'پله / طبقه',
  info: 'نکته فضا',
};

export interface VisionTourViewerProps {
  project: VisionProject;
  initialSceneId?: string;
  hasWebGL?: boolean;
  editable?: boolean;
  onUpdateProject?: (nextProject: VisionProject) => Promise<void> | void;
  onClose?: () => void;
  fullscreenPortal?: boolean;
}

export function VisionTourViewer({
  project,
  initialSceneId,
  hasWebGL = true,
  editable = false,
  onUpdateProject,
  onClose,
  fullscreenPortal = true,
}: VisionTourViewerProps) {
  const readySpaces = useMemo(
    () => project.spaces.filter((s) => Boolean(s.panoramaBlobKey)),
    [project.spaces]
  );

  const [activeSceneId, setActiveSceneId] = useState<string>(
    () =>
      (initialSceneId && readySpaces.some((s) => s.id === initialSceneId)
        ? initialSceneId
        : readySpaces[0]?.id) || ''
  );

  const activeScene = useMemo(
    () => readySpaces.find((s) => s.id === activeSceneId) || readySpaces[0],
    [readySpaces, activeSceneId]
  );

  const registryRef = useRef<ObjectUrlRegistry>(new ObjectUrlRegistry());
  const stageRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PannellumViewerHandle | null>(null);

  const [viewerReady, setViewerReady] = useState(false);
  const [webglFailed, setWebglFailed] = useState(!hasWebGL);
  const [transitioning, setTransitioning] = useState(false);
  const [autoTourActive, setAutoTourActive] = useState(false);
  const [gyroActive, setGyroActive] = useState(false);
  const [spacesDrawerOpen, setSpacesDrawerOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Hotspot & Entry Angle Editor State
  const [editorMode, setEditorMode] = useState<'none' | 'add_hotspot' | 'move_hotspot'>('none');
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(null);
  const [draftHotspotTargetId, setDraftHotspotTargetId] = useState<string>(() => {
    const other = readySpaces.find((s) => s.id !== activeSceneId);
    return other?.id || '';
  });
  const [draftHotspotKind, setDraftHotspotKind] = useState<HotspotKind>('doorway');
  const [draftHotspotLabel, setDraftHotspotLabel] = useState('');
  const [fallbackPanX, setFallbackPanX] = useState(50);

  // Keep thumbnails ObjectURLs managed safely
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  // Loaded panorama ObjectURLs for active scene + 1-hop neighbors
  const [scenePanoUrls, setScenePanoUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!readySpaces.some((s) => s.id === activeSceneId) && readySpaces[0]) {
      setActiveSceneId(readySpaces[0].id);
    }
  }, [readySpaces, activeSceneId]);

  useEffect(() => {
    const other = readySpaces.find((s) => s.id !== activeSceneId);
    if (other && (!draftHotspotTargetId || draftHotspotTargetId === activeSceneId)) {
      setDraftHotspotTargetId(other.id);
    }
  }, [activeSceneId, readySpaces, draftHotspotTargetId]);

  // Revoke ALL ObjectURLs cleanly when viewer closes/unmounts
  useEffect(() => {
    const reg = registryRef.current;
    return () => {
      try {
        viewerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      viewerRef.current = null;
      reg.revokeAll();
    };
  }, []);

  // Load thumbnail ObjectURLs when spaces drawer is open
  useEffect(() => {
    let cancelled = false;
    const loadThumbs = async () => {
      const next: Record<string, string> = {};
      for (const s of readySpaces) {
        const key = s.thumbnailBlobKey || s.panoramaBlobKey;
        if (!key) continue;
        const asset = await visionDb.getBlobAsset(key);
        if (cancelled) return;
        if (asset) {
          next[s.id] = registryRef.current.createOrGet(`thumb:${key}`, asset.blob);
        }
      }
      if (!cancelled) setThumbUrls(next);
    };
    loadThumbs();
    return () => {
      cancelled = true;
    };
  }, [readySpaces]);

  // Selective 1-hop IndexedDB preloading + strict ObjectURL cleanup for distant scenes
  useEffect(() => {
    if (!activeScene) return;
    let cancelled = false;

    const preloadWindow = async () => {
      const keepSpaceIds = new Set<string>([activeScene.id]);
      for (const hs of project.hotspots) {
        if (hs.sourceSceneId === activeScene.id && hs.targetSceneId) {
          keepSpaceIds.add(hs.targetSceneId);
        }
      }
      // Also preload immediate next/prev space in sequence for smooth Auto-Tour
      const curIdx = readySpaces.findIndex((s) => s.id === activeScene.id);
      if (curIdx >= 0 && readySpaces.length > 1) {
        keepSpaceIds.add(readySpaces[(curIdx + 1) % readySpaces.length].id);
      }

      const keepBlobKeys = new Set<string>();
      const nextUrls: Record<string, string> = {};

      for (const sp of readySpaces) {
        if (!keepSpaceIds.has(sp.id) || !sp.panoramaBlobKey) continue;
        keepBlobKeys.add(`pano:${sp.panoramaBlobKey}`);
        const asset = await visionDb.getBlobAsset(sp.panoramaBlobKey);
        if (cancelled) return;
        if (asset) {
          nextUrls[sp.id] = registryRef.current.createOrGet(
            `pano:${sp.panoramaBlobKey}`,
            asset.blob
          );
        }
      }

      // Free RAM by revoking distant panorama Blob URLs
      for (const sp of readySpaces) {
        if (sp.panoramaBlobKey) {
          const mapKey = `pano:${sp.panoramaBlobKey}`;
          if (!keepBlobKeys.has(mapKey)) {
            registryRef.current.revokeKey(mapKey);
          }
        }
      }

      if (!cancelled) setScenePanoUrls(nextUrls);
    };

    preloadWindow();
    return () => {
      cancelled = true;
    };
  }, [activeScene, project.hotspots, readySpaces]);

  const navigateToScene = useCallback(
    (targetId: string, arrivalYaw?: number, arrivalPitch?: number) => {
      const targetSpace = readySpaces.find((s) => s.id === targetId);
      if (!targetSpace) return;
      setTransitioning(true);
      try {
        const curViewer = viewerRef.current;
        if (curViewer?.getHfov && curViewer?.setHfov) {
          curViewer.setHfov(Math.max(48, (curViewer.getHfov() || 95) - 18), 240);
        }
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        setActiveSceneId(targetId);
        setSelectedHotspotId(null);
        setEditorMode('none');
        if (typeof arrivalYaw === 'number' || typeof arrivalPitch === 'number') {
          window.setTimeout(() => {
            if (typeof arrivalYaw === 'number') viewerRef.current?.setYaw?.(arrivalYaw, false);
            if (typeof arrivalPitch === 'number') viewerRef.current?.setPitch?.(arrivalPitch, false);
          }, 80);
        }
        window.setTimeout(() => setTransitioning(false), 220);
      }, 220);
    },
    [readySpaces]
  );

  // Mount/update Pannellum WebGL Viewer
  const activeUrl = activeScene ? scenePanoUrls[activeScene.id] : undefined;
  const sceneHotspots = useMemo(
    () => project.hotspots.filter((h) => h.sourceSceneId === activeScene?.id),
    [project.hotspots, activeScene?.id]
  );

  useEffect(() => {
    if (!activeScene || !activeUrl || webglFailed || !stageRef.current) return;
    let cancelled = false;

    const initViewer = async () => {
      try {
        await ensurePannellumAssetsLoaded();
        const api = getPannellumApi();
        if (cancelled || !stageRef.current || !api) return;

        try {
          viewerRef.current?.destroy?.();
        } catch {
          // ignore
        }

        const pHotspots: PannellumHotspotConfig[] = sceneHotspots.map((hs) => ({
          id: hs.id,
          yaw: hs.yaw,
          pitch: hs.pitch,
          type: 'custom',
          cssClass: `by-vision-hotspot ${hs.suggestedByCv && !hs.approvedByOwner ? 'by-vision-hotspot-suggested' : ''} ${hs.id === selectedHotspotId ? 'by-vision-hotspot-editing' : ''}`,
          createTooltipFunc: (div) => {
            div.setAttribute('role', 'button');
            div.setAttribute('aria-label', hs.label);
            const badge = document.createElement('span');
            badge.className = 'by-vision-hotspot-badge';
            const targetSpace = readySpaces.find((s) => s.id === hs.targetSceneId);
            badge.textContent = targetSpace ? `${hs.label} ⟵ ${targetSpace.name}` : hs.label;
            div.appendChild(badge);

            const glyph = document.createElement('span');
            glyph.style.fontSize = '15px';
            glyph.style.fontWeight = '800';
            glyph.textContent =
              hs.kind === 'doorway'
                ? '⟶'
                : hs.kind === 'stairs'
                ? '⇅'
                : hs.kind === 'info'
                ? 'i'
                : '●';
            div.appendChild(glyph);
          },
          clickHandlerFunc: () => {
            if (editable) {
              setSelectedHotspotId(hs.id);
              if (hs.targetSceneId && editorMode === 'none') {
                navigateToScene(hs.targetSceneId, hs.targetYaw, hs.targetPitch);
              }
            } else if (hs.targetSceneId) {
              navigateToScene(hs.targetSceneId, hs.targetYaw, hs.targetPitch);
            } else if (hs.description) {
              setStatusNote(hs.description);
            }
          },
        }));

        const viewer = api.viewer(stageRef.current, {
          type: 'equirectangular',
          panorama: activeUrl,
          autoLoad: true,
          showControls: false,
          showFullscreenCtrl: false,
          showZoomCtrl: false,
          compass: true,
          yaw: activeScene.initialYaw || 0,
          pitch: activeScene.initialPitch || 0,
          hfov: activeScene.initialHfov || 96,
          minHfov: 42,
          maxHfov: 118,
          hotSpots: pHotspots,
          autoRotate: autoTourActive ? -2.2 : 0,
        });

        viewerRef.current = viewer;
        setViewerReady(true);
      } catch {
        if (!cancelled) {
          setWebglFailed(true);
        }
      }
    };

    initViewer();
    return () => {
      cancelled = true;
    };
  }, [
    activeScene?.id,
    activeUrl,
    sceneHotspots,
    selectedHotspotId,
    editable,
    editorMode,
    webglFailed,
    readySpaces,
    navigateToScene,
  ]);

  // Toggle auto-rotate & multi-room auto-tour timer
  useEffect(() => {
    const v = viewerRef.current;
    if (!v) return;
    if (autoTourActive) {
      v.startAutoRotate?.(-2.4);
    } else {
      v.stopAutoRotate?.();
    }
  }, [autoTourActive]);

  useEffect(() => {
    if (!autoTourActive || readySpaces.length <= 1) return;
    const timer = window.setInterval(() => {
      const idx = readySpaces.findIndex((s) => s.id === activeSceneId);
      const next = readySpaces[(idx + 1) % readySpaces.length];
      if (next) navigateToScene(next.id, next.initialYaw, next.initialPitch);
    }, 9500);
    return () => window.clearInterval(timer);
  }, [autoTourActive, activeSceneId, readySpaces, navigateToScene]);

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
      // ignore if disallowed inside nested iframe
    }
  };

  const handleSaveEntryAngle = async () => {
    if (!activeScene || !onUpdateProject || !viewerRef.current) return;
    const yaw = Math.round(viewerRef.current.getYaw?.() ?? activeScene.initialYaw);
    const pitch = Math.round(viewerRef.current.getPitch?.() ?? activeScene.initialPitch);
    const hfov = Math.round(viewerRef.current.getHfov?.() ?? activeScene.initialHfov);

    const nextSpaces: VisionSpace[] = project.spaces.map((s) =>
      s.id === activeScene.id
        ? { ...s, initialYaw: yaw, initialPitch: pitch, initialHfov: hfov, updatedAt: new Date().toISOString() }
        : s
    );
    await onUpdateProject({ ...project, spaces: nextSpaces });
    setStatusNote(`زاویه ورود «${activeScene.name}» روی (${yaw}° / ${pitch}°) ذخیره شد.`);
  };

  const handleStageClick = async (evt: React.MouseEvent<HTMLDivElement>) => {
    if (!editable || editorMode === 'none' || !activeScene || !onUpdateProject || !viewerRef.current) {
      return;
    }
    const coords = viewerRef.current.mouseEventToCoords?.(evt.nativeEvent);
    if (!coords) return;
    const [pitchRaw, yawRaw] = coords;
    const pitch = Number(pitchRaw.toFixed(1));
    const yaw = Number(yawRaw.toFixed(1));

    if (editorMode === 'add_hotspot') {
      const targetSpace = readySpaces.find((s) => s.id === draftHotspotTargetId);
      const label =
        draftHotspotLabel.trim() ||
        (targetSpace ? `ورود به ${targetSpace.name}` : HOTSPOT_KIND_LABELS[draftHotspotKind]);
      const newHotspot: VisionHotspot = {
        id: `hs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        projectId: project.id,
        sourceSceneId: activeScene.id,
        targetSceneId: draftHotspotKind === 'info' ? undefined : draftHotspotTargetId || undefined,
        yaw,
        pitch,
        targetYaw: targetSpace?.initialYaw ?? 0,
        targetPitch: targetSpace?.initialPitch ?? 0,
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
      setStatusNote(`نقطه اتصال «${newHotspot.label}» اضافه شد.`);
    } else if (editorMode === 'move_hotspot' && selectedHotspotId) {
      await onUpdateProject({
        ...project,
        hotspots: project.hotspots.map((h) =>
          h.id === selectedHotspotId ? { ...h, yaw, pitch, approvedByOwner: true } : h
        ),
      });
      setEditorMode('none');
      setStatusNote('مکان نشانگر روی تصویر به‌روزرسانی شد.');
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
      data-active-scene={activeScene?.id || ''}
      className={`${
        fullscreenPortal ? 'fixed inset-0 z-[95]' : 'relative w-full h-[540px] rounded-2xl overflow-hidden'
      } bg-[#141416] text-white select-none flex flex-col`}
    >
      {/* Top Bar */}
      <header className="relative z-20 flex items-center justify-between gap-3 px-4 py-3 bg-[#141416]/90 border-b border-white/10 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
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
              {activeScene ? activeScene.name : project.title}
            </h2>
            <p className="text-[11px] text-[#B8B8C2] truncate">
              {project.title}
              {activeScene?.coverage
                ? activeScene.coverage.isComplete360
                  ? ' · ۳۶۰° کامل'
                  : ` · پوشش ${activeScene.coverage.coveragePercent}٪ (ناقص)`
                : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAutoTourActive((v) => !v)}
            className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
              autoTourActive
                ? 'bg-[#ECB122] text-[#141416]'
                : 'bg-[#24242B] hover:bg-[#2F2F38] text-white'
            }`}
          >
            {autoTourActive ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>{autoTourActive ? 'توقف بازدید' : 'بازدید خودکار'}</span>
          </button>

          <button
            type="button"
            onClick={handleToggleGyro}
            aria-label="کنترل ژیروسکوپ"
            className={`min-h-[44px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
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
            className="min-h-[44px] px-3 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Layers className="w-4 h-4 text-[#ECB122]" />
            <span>فضاها ({readySpaces.length})</span>
          </button>

          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه'}
            className="w-11 h-11 rounded-xl bg-[#24242B] hover:bg-[#2F2F38] text-white flex items-center justify-center shrink-0"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Main Panorama Stage */}
      <div className="relative flex-1 overflow-hidden bg-[#141416]">
        {readySpaces.length === 0 ? (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
            <Compass className="w-10 h-10 text-[#ECB122]" />
            <p className="text-sm font-bold text-white">هنوز هیچ فضای دوخته‌شده‌ای برای نمایش وجود ندارد.</p>
          </div>
        ) : webglFailed ? (
          /* Non-WebGL Equirectangular Fallback */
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

        {/* Smooth Doorway Crossfade Overlay */}
        <div
          className={`pointer-events-none absolute inset-0 bg-[#141416] transition-opacity duration-200 ${
            transitioning ? 'opacity-70' : 'opacity-0'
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

        {/* Hotspot & Entry-Angle Editor Toolbar (when editable) */}
        {editable && activeScene && (
          <div className="absolute top-4 right-4 z-20 flex flex-col gap-2 max-w-[340px]">
            <div className="bg-[#1B1B1F]/95 border border-white/15 rounded-2xl p-3 space-y-2.5 shadow-xl backdrop-blur-md">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleSaveEntryAngle}
                  className="min-h-[40px] px-3 rounded-xl bg-[#24242B] hover:bg-[#32323B] text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Eye className="w-3.5 h-3.5 text-[#ECB122]" />
                  <span>تنظیم زاویه ورود اینجا</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setEditorMode((m) => (m === 'add_hotspot' ? 'none' : 'add_hotspot'))
                  }
                  className={`min-h-[40px] px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 ${
                    editorMode === 'add_hotspot'
                      ? 'bg-[#ECB122] text-[#141416]'
                      : 'bg-[#24242B] hover:bg-[#32323B] text-white'
                  }`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{editorMode === 'add_hotspot' ? 'لغو افزودن' : 'افزودن نقطه حرکت'}</span>
                </button>
              </div>

              {editorMode === 'add_hotspot' && (
                <div className="pt-2 border-t border-white/10 space-y-2 text-xs">
                  <p className="text-[#ECB122] font-bold">
                    مقصد را مشخص کرده و روی نقطه دلخواه داخل تصویر کلیک کنید:
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={draftHotspotKind}
                      onChange={(e) => setDraftHotspotKind(e.target.value as HotspotKind)}
                      className="h-9 px-2 rounded-lg bg-[#141416] border border-white/15 text-white text-xs"
                    >
                      <option value="doorway">ورودی / درگاه</option>
                      <option value="hall">مسیر به فضا</option>
                      <option value="stairs">پله / طبقه</option>
                      <option value="info">نکته فضا</option>
                    </select>
                    <select
                      value={draftHotspotTargetId}
                      disabled={draftHotspotKind === 'info'}
                      onChange={(e) => setDraftHotspotTargetId(e.target.value)}
                      className="h-9 px-2 rounded-lg bg-[#141416] border border-white/15 text-white text-xs disabled:opacity-40"
                    >
                      <option value="">انتخاب فضای مقصد</option>
                      {readySpaces
                        .filter((s) => s.id !== activeScene.id)
                        .map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <input
                    type="text"
                    value={draftHotspotLabel}
                    onChange={(e) => setDraftHotspotLabel(e.target.value)}
                    placeholder="برچسب (اختیاری، مثال: ورود به پذیرایی)"
                    className="w-full h-9 px-2.5 rounded-lg bg-[#141416] border border-white/15 text-white text-xs"
                  />
                </div>
              )}

              {selectedHotspot && (
                <div className="pt-2 border-t border-white/10 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-[#ECB122] truncate">
                      نشانگر: {selectedHotspot.label}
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
                    value={selectedHotspot.targetSceneId || ''}
                    onChange={(e) =>
                      handleUpdateSelectedHotspot({ targetSceneId: e.target.value || undefined })
                    }
                    className="w-full h-9 px-2 rounded-lg bg-[#141416] border border-white/15 text-white text-xs"
                  >
                    <option value="">بدون مقصد (نکته توضیحی)</option>
                    {readySpaces
                      .filter((s) => s.id !== activeScene.id)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          انتقال به: {s.name}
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

        {/* Status Toast Banner */}
        {statusNote && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 bg-[#1B1B1F]/95 border border-[#ECB122]/50 text-white text-xs font-bold px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-2">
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
          <aside className="absolute top-0 bottom-0 left-0 w-72 max-w-[85vw] z-30 bg-[#1B1B1F]/95 border-r border-white/10 backdrop-blur-md p-4 overflow-y-auto space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <span className="text-sm font-extrabold text-white">فهرست فضاهای ملک</span>
              <button
                type="button"
                onClick={() => setSpacesDrawerOpen(false)}
                aria-label="بستن فهرست فضاها"
                className="w-9 h-9 rounded-lg bg-[#24242B] text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              {readySpaces.map((sp) => {
                const isActive = sp.id === activeScene?.id;
                return (
                  <button
                    key={sp.id}
                    type="button"
                    onClick={() => {
                      navigateToScene(sp.id, sp.initialYaw, sp.initialPitch);
                      setSpacesDrawerOpen(false);
                    }}
                    className={`w-full p-2.5 rounded-xl border text-right flex items-center gap-3 transition-colors ${
                      isActive
                        ? 'bg-[#ECB122]/15 border-[#ECB122] text-white'
                        : 'bg-[#24242B] border-white/10 text-[#E2E2EA] hover:border-white/25'
                    }`}
                  >
                    <div className="w-16 h-10 rounded-lg bg-[#141416] overflow-hidden shrink-0">
                      {thumbUrls[sp.id] ? (
                        <img
                          src={thumbUrls[sp.id]}
                          alt={sp.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center">
                          <Compass className="w-4 h-4 text-[#ECB122]" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-extrabold truncate">{sp.name}</div>
                      <div className="text-[11px] text-[#B8B8C2] mt-0.5">
                        {sp.coverage?.isComplete360
                          ? '۳۶۰° کامل'
                          : `پوشش ${sp.coverage?.coveragePercent ?? 0}٪`}
                      </div>
                    </div>
                    {isActive && <ArrowRight className="w-4 h-4 text-[#ECB122] shrink-0" />}
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>

      {/* Bottom Connected Spaces Strip */}
      {readySpaces.length > 0 && (
        <footer className="relative z-20 bg-[#141416]/95 border-t border-white/10 px-4 py-2.5 flex items-center gap-2 overflow-x-auto">
          {readySpaces.map((sp, index) => {
            const isActive = sp.id === activeScene?.id;
            return (
              <button
                key={sp.id}
                type="button"
                onClick={() => navigateToScene(sp.id, sp.initialYaw, sp.initialPitch)}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                  isActive
                    ? 'bg-[#ECB122] text-[#141416]'
                    : 'bg-[#24242B] hover:bg-[#2F2F38] text-white'
                }`}
              >
                {sp.isMandatoryStart ? (
                  <DoorOpen className="w-3.5 h-3.5" />
                ) : (
                  <MapPin className="w-3.5 h-3.5" />
                )}
                <span>
                  {index + 1}. {sp.name}
                </span>
              </button>
            );
          })}
          {editable && activeScene && (
            <span className="mr-auto text-[11px] text-[#B8B8C2] inline-flex items-center gap-1 whitespace-nowrap">
              <Edit3 className="w-3.5 h-3.5 text-[#ECB122]" />
              <span>حالت ویرایش فعال است</span>
            </span>
          )}
          {!editable && sceneHotspots.some((h) => h.targetSceneId) && (
            <span className="mr-auto text-[11px] text-[#B8B8C2] inline-flex items-center gap-1 whitespace-nowrap">
              <Footprints className="w-3.5 h-3.5 text-[#ECB122]" />
              <span>برای حرکت روی نشانگرها بزنید</span>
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
