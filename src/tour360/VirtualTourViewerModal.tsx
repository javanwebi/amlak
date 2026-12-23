import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Compass,
  DoorOpen,
  Info,
  Loader2,
  Lock,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  Navigation,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../api/client';
import { toPersianDigits } from '../utils/propertyLogic';
import {
  buildPannellumTourConfig,
  detectWebGLSupport,
  loadPannellumLibrary,
  type PannellumViewerInstance,
} from './pannellumLoader';
import {
  INTERIOR_ENTRY_ALIASES,
  MANDATORY_INTERIOR_SCENE_ID,
  MANDATORY_START_SCENE_ID,
  SCENE_TYPE_LABELS,
  canNavigateToScene,
  getNextReachableScenes,
  requiresResidentialEntryHall,
} from './tourGraphLogic';
import type { TourHotspot, TourScene, VirtualTourRecord } from './types';
import type { PropertyType } from '../types';
import { fetchSpatial3DStatus, type Spatial3DStatusResponse } from '../vision360/spatial3d/spatial3dService';
import { Spatial3DViewer } from '../vision360/spatial3d/Spatial3DViewer';

interface VirtualTourViewerModalProps {
  propertyId: string;
  propertyTitle: string;
  propertyType?: PropertyType;
  /** Optional preloaded tour (e.g. previewing unsaved edits from Admin Hotspot Editor) */
  initialTour?: VirtualTourRecord;
  onClose: () => void;
}

export function VirtualTourViewerModal({
  propertyId,
  propertyTitle,
  propertyType,
  initialTour,
  onClose,
}: VirtualTourViewerModalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PannellumViewerInstance | null>(null);
  const prefetchedUrlsRef = useRef<Set<string>>(new Set());
  const hasEnteredRef = useRef(false);
  const currentSceneIdRef = useRef<string>(MANDATORY_START_SCENE_ID);
  const transitionTimerRef = useRef<number | null>(null);
  const redrawTimersRef = useRef<number[]>([]);
  const userInteractedRef = useRef(false);

  const triggerTileSettle = useCallback((delays: number[] = [100, 320, 600, 950, 1400]) => {
    for (const id of redrawTimersRef.current) window.clearTimeout(id);
    redrawTimersRef.current = delays.map((delay, idx) =>
      window.setTimeout(() => {
        if (userInteractedRef.current) return;
        const inst = viewerRef.current;
        if (!inst) return;
        try {
          const delta = idx % 2 === 0 ? 0.04 : -0.04;
          inst.setYaw(inst.getYaw() + delta, 150);
        } catch {
          // ignore
        }
      }, delay)
    );
  }, []);

  const [tour, setTour] = useState<VirtualTourRecord | null>(initialTour ?? null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [loadingTourData, setLoadingTourData] = useState(!initialTour);
  const [sceneLoading, setSceneLoading] = useState(true);
  const [webglSupported, setWebglSupported] = useState(true);

  const [currentSceneId, setCurrentSceneId] = useState<string>(MANDATORY_START_SCENE_ID);
  const [hasEnteredHouse, setHasEnteredHouse] = useState(false);
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [visitedSceneIds, setVisitedSceneIds] = useState<string[]>([MANDATORY_START_SCENE_ID]);

  const [mapOpen, setMapOpen] = useState(false);
  const [gyroActive, setGyroActive] = useState(false);
  const [gyroMessage, setGyroMessage] = useState<string | null>(null);
  const [activeInfo, setActiveInfo] = useState<TourHotspot | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [spatialStatus, setSpatialStatus] = useState<Spatial3DStatusResponse | null>(null);
  const [viewEngine, setViewEngine] = useState<'panorama' | 'spatial3d'>('panorama');

  // Non-WebGL panoramic drag offset state (used ONLY if device lacks WebGL)
  const [fallbackOffsetPct, setFallbackOffsetPct] = useState(50);
  const [failedPanorama, setFailedPanorama] = useState<{ sceneId: string; url: string; exhausted: boolean } | null>(null);
  const dragStartRef = useRef<{ x: number; startPct: number } | null>(null);

  // Lock body scroll while full-screen viewer is active
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Close on Escape key
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeInfo) {
          setActiveInfo(null);
        } else if (mapOpen) {
          setMapOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeInfo, mapOpen, onClose]);

  // Lazy-fetch tour JSON from backend ONLY when modal opens (zero bytes on listing pages)
  useEffect(() => {
    if (initialTour) {
      setTour(initialTour);
      setLoadingTourData(false);
      return;
    }
    let cancelled = false;
    setLoadingTourData(true);
    setFetchError(null);
    api
      .getVirtualTour(propertyId)
      .then((res) => {
        if (!cancelled) {
          setTour(res.tour);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setFetchError(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات بازدید مجازی.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingTourData(false);
      });
    fetchSpatial3DStatus(propertyId).then((st) => {
      if (!cancelled) {
        setSpatialStatus(st);
        if (st.available && st.spatial3d?.status === 'ready' && st.spatial3d?.modelUrl) {
          setViewEngine('spatial3d');
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [propertyId, initialTour]);

  const effectivePropertyType = propertyType ?? tour?.propertyType;
  const needInteriorHall = requiresResidentialEntryHall(effectivePropertyType);

  const currentScene: TourScene | undefined = useMemo(() => {
    if (!tour) return undefined;
    return (
      tour.scenes.find((s) => s.id === currentSceneId) ||
      tour.scenes.find((s) => s.id === MANDATORY_START_SCENE_ID) ||
      tour.scenes[0]
    );
  }, [tour, currentSceneId]);

  const primaryPanoramaUrl = currentScene?.panoramaUrl || currentScene?.previewUrl || '';
  const failedCurrentPanorama = failedPanorama?.sceneId === currentScene?.id && failedPanorama?.url === primaryPanoramaUrl;
  const alternativePanoramaUrl = currentScene?.previewUrl !== primaryPanoramaUrl ? currentScene?.previewUrl || '' : '';
  const fallbackImageUrl = failedCurrentPanorama ? alternativePanoramaUrl : primaryPanoramaUrl;
  const missingPanorama = !fallbackImageUrl || Boolean(failedCurrentPanorama && failedPanorama?.exhausted);

  const connectedDestinations = useMemo(() => {
    if (!tour || !currentScene) return [];
    const seen = new Set<string>();
    const list: { scene: TourScene; label: string; yaw?: number; pitch?: number }[] = [];
    for (const hs of currentScene.hotspots || []) {
      if ((hs.type === 'enter' || hs.type === 'navigation') && hs.targetSceneId && !seen.has(hs.targetSceneId)) {
        const target = tour.scenes.find((s) => s.id === hs.targetSceneId);
        if (target) {
          seen.add(target.id);
          list.push({
            scene: target,
            label: hs.label || target.title,
            yaw: hs.targetYaw,
            pitch: hs.targetPitch,
          });
        }
      }
    }
    return list;
  }, [tour, currentScene]);

  // Selective 1-hop preview prefetch: NEVER downloads all property panoramas upfront
  const prefetchImmediateNeighbors = useCallback(
    (sceneId: string) => {
      if (!tour) return;
      const neighbors = getNextReachableScenes(tour, sceneId);
      for (const nextScene of neighbors) {
        const url = nextScene.previewUrl;
        if (url && !prefetchedUrlsRef.current.has(url)) {
          prefetchedUrlsRef.current.add(url);
          const img = new Image();
          img.decoding = 'async';
          img.src = url;
        }
      }
    },
    [tour]
  );

  // Navigate to a target scene while strictly enforcing the front_door -> entrance_hall entry rule
  // and animating a forward step-in zoom toward the clicked doorway before crossfading scenes.
  const navigateToScene = useCallback(
    (
      targetSceneId: string,
      opts?: {
        yaw?: number;
        pitch?: number;
        doorwayYaw?: number;
        doorwayPitch?: number;
        preserveHeading?: boolean;
        pushHistory?: boolean;
      }
    ) => {
      if (!tour) return;
      const exists = tour.scenes.some((s) => s.id === targetSceneId);
      if (!exists) return;

      const allowed = canNavigateToScene({
        targetSceneId,
        hasEnteredHouse: hasEnteredRef.current,
        currentSceneId: currentSceneIdRef.current,
        allowAnyDirectNeighbor: !needInteriorHall,
      });
      if (!allowed) {
        setGyroMessage('ابتدا از درب ورودی («ورود به خانه») وارد هال ورودی شوید.');
        setTimeout(() => setGyroMessage(null), 2800);
        return;
      }

      const prevId = currentSceneIdRef.current;
      if (prevId === targetSceneId) return;

      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }

      const preservedYaw =
        opts?.preserveHeading && viewerRef.current?.getYaw
          ? viewerRef.current.getYaw()
          : undefined;

      const executeSwitch = () => {
        setActiveInfo(null);
        setSceneLoading(true);

        if (
          !needInteriorHall ||
          INTERIOR_ENTRY_ALIASES.includes(targetSceneId as (typeof INTERIOR_ENTRY_ALIASES)[number])
        ) {
          hasEnteredRef.current = true;
          setHasEnteredHouse(true);
        }

        if (opts?.pushHistory !== false && prevId) {
          setHistoryStack((prev) => [...prev.slice(-18), prevId]);
        }

        currentSceneIdRef.current = targetSceneId;
        setCurrentSceneId(targetSceneId);
        setVisitedSceneIds((prev) =>
          prev.includes(targetSceneId) ? prev : [...prev, targetSceneId]
        );

        const targetScene = tour.scenes.find((s) => s.id === targetSceneId);
        if (viewerRef.current) {
          userInteractedRef.current = false;
          viewerRef.current.loadScene(
            targetSceneId,
            opts?.pitch ?? targetScene?.initialPitch ?? 0,
            preservedYaw ?? opts?.yaw ?? targetScene?.initialYaw ?? 0,
            targetScene?.initialHfov ?? 98
          );
          triggerTileSettle([110, 340, 620, 980, 1450]);
          window.setTimeout(() => setSceneLoading(false), 650);
        } else {
          setTimeout(() => setSceneLoading(false), 180);
        }
      };

      const v = viewerRef.current;
      if (v && (opts?.doorwayYaw !== undefined || opts?.doorwayPitch !== undefined)) {
        try {
          const curHfov = v.getHfov?.() ?? 98;
          v.lookAt(
            opts.doorwayPitch ?? v.getPitch(),
            opts.doorwayYaw ?? v.getYaw(),
            Math.max(46, curHfov - 28),
            210
          );
          transitionTimerRef.current = window.setTimeout(() => {
            transitionTimerRef.current = null;
            executeSwitch();
          }, 200);
          return;
        } catch {
          // fallback to direct switch
        }
      }

      executeSwitch();
    },
    [tour, triggerTileSettle]
  );

  const handleGoBackRoom = useCallback(() => {
    if (historyStack.length === 0) return;
    const prevId = historyStack[historyStack.length - 1];
    setHistoryStack((prev) => prev.slice(0, -1));
    navigateToScene(prevId, { pushHistory: false });
  }, [historyStack, navigateToScene]);

  const handleEnterHouse = useCallback(() => {
    if (!tour) return;
    const front = tour.scenes.find((s) => s.id === MANDATORY_START_SCENE_ID) || tour.scenes[0];
    const firstConnectedHs = front?.hotspots.find(
      (h) => (h.type === 'enter' || h.type === 'navigation') && h.targetSceneId
    );
    const hallTarget =
      tour.scenes.find((s) =>
        INTERIOR_ENTRY_ALIASES.includes(s.id as (typeof INTERIOR_ENTRY_ALIASES)[number])
      )?.id ||
      firstConnectedHs?.targetSceneId ||
      MANDATORY_INTERIOR_SCENE_ID;
    const enterHs =
      front?.hotspots.find(
        (h) => (h.type === 'enter' || h.type === 'navigation') && h.targetSceneId === hallTarget
      ) || firstConnectedHs;
    navigateToScene(hallTarget, {
      yaw: enterHs?.targetYaw,
      pitch: enterHs?.targetPitch,
      doorwayYaw: enterHs?.yaw,
      doorwayPitch: enterHs?.pitch,
      preserveHeading: enterHs?.preserveHeading,
    });
  }, [tour, navigateToScene]);

  // Mount Pannellum dynamically ONLY when tour is ready; full WebGL cleanup on unmount
  useEffect(() => {
    if (!tour || tour.scenes.length === 0 || !containerRef.current) return;

    const hasWebGL = detectWebGLSupport();
    setWebglSupported(hasWebGL);
    if (!hasWebGL) {
      setSceneLoading(false);
      prefetchImmediateNeighbors(MANDATORY_START_SCENE_ID);
      return;
    }

    const startId =
      tour.scenes.find((s) => s.id === MANDATORY_START_SCENE_ID)?.id || tour.scenes[0].id;
    let disposed = false;
    setSceneLoading(true);
    currentSceneIdRef.current = startId;
    setCurrentSceneId(startId);
    hasEnteredRef.current = !needInteriorHall;
    setHasEnteredHouse(!needInteriorHall);

    loadPannellumLibrary()
      .then((pannellum) => {
        if (disposed || !containerRef.current) return;

        // Destroy any stale instance before mounting fresh viewer
        if (viewerRef.current) {
          try {
            viewerRef.current.destroy();
          } catch {
            // ignore
          }
          viewerRef.current = null;
        }

        const config = buildPannellumTourConfig({
          tour,
          onNavigate: (targetId, yaw, pitch, doorwayYaw, doorwayPitch, preserveHeading) => {
            navigateToScene(targetId, { yaw, pitch, doorwayYaw, doorwayPitch, preserveHeading });
          },
          onInfoClick: (hs) => {
            setActiveInfo(hs);
          },
        });

        const instance = pannellum.viewer(containerRef.current, config);
        viewerRef.current = instance;
        userInteractedRef.current = false;

        const clearLoadingTimer = window.setTimeout(() => {
          if (!disposed) {
            setSceneLoading(false);
            prefetchImmediateNeighbors(currentSceneIdRef.current);
          }
        }, 900);

        instance.on('mousedown', () => {
          userInteractedRef.current = true;
        });
        instance.on('touchstart', () => {
          userInteractedRef.current = true;
        });

        triggerTileSettle([140, 380, 680, 1050, 1520]);

        instance.on('load', () => {
          if (disposed) return;
          window.clearTimeout(clearLoadingTimer);
          setSceneLoading(false);
          const loadedScene = instance.getScene() || currentSceneIdRef.current;
          prefetchImmediateNeighbors(loadedScene);
          triggerTileSettle([110, 340, 620, 980, 1450]);
        });

        instance.on('scenechange', (newSceneId: unknown) => {
          if (disposed || typeof newSceneId !== 'string') return;
          userInteractedRef.current = false;
          currentSceneIdRef.current = newSceneId;
          setCurrentSceneId(newSceneId);
          if (
            !needInteriorHall ||
            INTERIOR_ENTRY_ALIASES.includes(newSceneId as (typeof INTERIOR_ENTRY_ALIASES)[number])
          ) {
            hasEnteredRef.current = true;
            setHasEnteredHouse(true);
          }
          setVisitedSceneIds((prev) => (prev.includes(newSceneId) ? prev : [...prev, newSceneId]));
          triggerTileSettle([110, 340, 620, 980, 1450]);
        });

        instance.on('error', () => {
          if (!disposed) {
            window.clearTimeout(clearLoadingTimer);
            setSceneLoading(false);
            // Legacy or missing multires tiles can still have a valid equirectangular preview.
            setWebglSupported(false);
          }
        });
      })
      .catch((err) => {
        if (!disposed) {
          setFetchError(err instanceof Error ? err.message : 'خطا در اجرای نمایشگر ۳۶۰ درجه.');
          setSceneLoading(false);
        }
      });

    return () => {
      disposed = true;
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
      for (const id of redrawTimersRef.current) window.clearTimeout(id);
      redrawTimersRef.current = [];
      if (viewerRef.current) {
        try {
          if (viewerRef.current.isOrientationActive?.()) {
            viewerRef.current.stopOrientation();
          }
          viewerRef.current.destroy();
        } catch {
          // ignore cleanup errors
        }
        viewerRef.current = null;
      }
    };
  }, [tour, navigateToScene, prefetchImmediateNeighbors, triggerTileSettle]);

  const handleZoom = (delta: number) => {
    const v = viewerRef.current;
    if (!v) return;
    const next = Math.max(52, Math.min(118, v.getHfov() + delta));
    v.setHfov(next, 220);
  };

  const handleToggleGyro = async () => {
    const v = viewerRef.current;
    if (!v) {
      setGyroMessage('حسگر ژیروسکوپ در حالت نمایش ساده فعال نیست.');
      setTimeout(() => setGyroMessage(null), 2600);
      return;
    }

    if (gyroActive) {
      try {
        v.stopOrientation();
      } catch {
        // ignore
      }
      setGyroActive(false);
      return;
    }

    // Request iOS 13+ Safari motion permission cleanly
    const DeviceOrient = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (DeviceOrient && typeof DeviceOrient.requestPermission === 'function') {
      try {
        const perm = await DeviceOrient.requestPermission();
        if (perm !== 'granted') {
          setGyroMessage('دسترسی به حسگر حرکت گوشی تأیید نشد.');
          setTimeout(() => setGyroMessage(null), 2800);
          return;
        }
      } catch {
        setGyroMessage('امکان فعال‌سازی ژیروسکوپ روی این مرورگر وجود ندارد.');
        setTimeout(() => setGyroMessage(null), 2800);
        return;
      }
    }

    if (!v.isOrientationSupported()) {
      setGyroMessage('حسگر ژیروسکوپ روی این دستگاه در دسترس نیست؛ با لمس یا ماوس بچرخانید.');
      setTimeout(() => setGyroMessage(null), 3000);
      return;
    }

    try {
      v.startOrientation();
      setGyroActive(true);
    } catch {
      setGyroMessage('فعالسازی ژیروسکوپ با خطا مواجه شد.');
      setTimeout(() => setGyroMessage(null), 2600);
    }
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
        setIsFullscreen(true);
      } else {
        await document.exitFullscreen?.();
        setIsFullscreen(false);
      }
    } catch {
      // Fullscreen may be restricted in iframe/iOS Safari
    }
  };

  const isAtFrontDoor = currentScene?.id === MANDATORY_START_SCENE_ID;

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`بازدید مجازی ۳۶۰ درجه ${propertyTitle}`}
      data-testid="virtual-tour-viewer"
      data-current-scene={currentScene?.id || ''}
      className="fixed inset-0 z-[90] bg-[#F7F2E9] text-[#55534E] flex flex-col select-none overflow-hidden"
    >
      {/* Full-Viewport Panorama Canvas Stage */}
      <div className="relative flex-1 w-full h-full bg-[#F7F2E9] overflow-hidden">
        {loadingTourData ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#F7F2E9] p-6 text-center">
            <div className="w-14 h-14 rounded-2xl bg-[#ECB122]/20 border border-[#ECB122] flex items-center justify-center">
              <Loader2 className="w-7 h-7 text-[#A87314] animate-spin" />
            </div>
            <p className="text-sm font-extrabold text-[#2C2118]">در حال آماده‌سازی بازدید مجازی از درب ورودی...</p>
            <p className="text-xs text-[#55534E]">بارگذاری تدریجی تصاویر باکیفیت برای مصرف کم اینترنت</p>
          </div>
        ) : fetchError || !tour || tour.scenes.length === 0 ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-[#F7F2E9] p-6 text-center">
            <DoorOpen className="w-10 h-10 text-[#ECB122]" />
            <p className="text-sm font-bold text-[#2C2118] max-w-md">
              {fetchError || 'صحنه‌ای برای این بازدید مجازی ثبت نشده است.'}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-6 rounded-full bg-[#ECB122] text-[#2C2118] font-extrabold text-sm shadow-sm"
            >
              بازگشت به صفحه ملک
            </button>
          </div>
        ) : viewEngine === 'spatial3d' ? (
          <Spatial3DViewer
            propertyId={propertyId}
            propertyTitle={propertyTitle}
            onFallbackPanorama={() => setViewEngine('panorama')}
          />
        ) : webglSupported ? (
          /* Primary Pannellum WebGL Multi-Resolution Container */
          <div
            ref={containerRef}
            data-testid="pannellum-stage"
            className="bamyazd-pannellum-container w-full h-full"
          />
        ) : (
          /* Graceful Non-WebGL Fallback Panoramic Drag Viewer */
          <div
            data-testid="non-webgl-fallback"
            className="relative w-full h-full overflow-hidden bg-[#F7F2E9] cursor-grab active:cursor-grabbing"
            onPointerDown={(e) => {
              dragStartRef.current = { x: e.clientX, startPct: fallbackOffsetPct };
            }}
            onPointerMove={(e) => {
              if (!dragStartRef.current) return;
              const dx = e.clientX - dragStartRef.current.x;
              const next = (dragStartRef.current.startPct - dx * 0.12 + 100) % 100;
              setFallbackOffsetPct(next);
            }}
            onPointerUp={() => {
              dragStartRef.current = null;
            }}
          >
            {currentScene && !missingPanorama ? (
              <>
                <img
                  key={`${currentScene.id}:${fallbackImageUrl}`}
                  src={fallbackImageUrl}
                  alt={currentScene.title}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  onError={() => {
                    setFailedPanorama({
                      sceneId: currentScene.id,
                      url: primaryPanoramaUrl,
                      exhausted: fallbackImageUrl === alternativePanoramaUrl || !alternativePanoramaUrl,
                    });
                    setSceneLoading(false);
                  }}
                  className="w-full h-full object-cover transition-opacity duration-300"
                  style={{ objectPosition: `${fallbackOffsetPct}% 50%` }}
                />
                <div className="absolute top-20 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-[#F7F2E9]/95 border border-[#ECB122]/60 text-[11px] font-bold text-[#55534E] shadow-sm">
                  حالت سازگار — برای حرکت تصویر را بکشید
                </div>
              </>
            ) : (
              <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center cursor-default">
                <Info className="w-10 h-10 text-[#A87314]" />
                <h2 className="text-base font-extrabold text-[#2C2118]">تصویر ۳۶۰ درجه این فضا در دسترس نیست</h2>
                <p className="max-w-sm text-sm text-[#55534E]">فایل اصلی یا پیش‌نمایش پانوراما بارگذاری نشد. می‌توانید فضای دیگری را انتخاب کنید یا به صفحه ملک برگردید.</p>
                <button type="button" onClick={onClose} className="h-11 px-6 rounded-full bg-[#ECB122] text-[#2C2118] font-extrabold text-sm">بازگشت به صفحه ملک</button>
              </div>
            )}
          </div>
        )}

        {/* Top Floating Warm-Cream Control Bar (Non-intrusive, Mobile Thumb-Friendly) */}
        <header className="pointer-events-none absolute top-0 inset-x-0 z-20 p-3 sm:p-4 flex items-start justify-between gap-2">
          {/* Right side (RTL start): Current Room Identity + Back Button */}
          <div className="pointer-events-auto flex items-center gap-2 min-w-0">
            {historyStack.length > 0 && (
              <button
                type="button"
                onClick={handleGoBackRoom}
                data-testid="tour-back-room-btn"
                aria-label="بازگشت به فضای قبلی"
                className="min-h-[44px] min-w-[44px] px-3 rounded-2xl bg-[#F7F2E9]/94 hover:bg-[#F7F2E9] text-[#2C2118] border border-[#E2D4BF] shadow-[0_6px_20px_-6px_rgba(85,83,78,0.3)] backdrop-blur-md inline-flex items-center justify-center gap-1.5 text-xs font-extrabold transition-all"
              >
                <ArrowRight className="w-4 h-4 text-[#C68914]" />
                <span className="hidden sm:inline">فضای قبل</span>
              </button>
            )}

            <div className="min-h-[44px] px-3.5 py-1.5 rounded-2xl bg-[#F7F2E9]/94 border border-[#E2D4BF] shadow-[0_6px_20px_-6px_rgba(85,83,78,0.28)] backdrop-blur-md flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-[#ECB122]/22 border border-[#ECB122]/60 flex items-center justify-center shrink-0">
                <Navigation className="w-3.5 h-3.5 text-[#9C6C0F]" />
              </span>
              <div className="min-w-0">
                <div
                  data-testid="tour-current-room-title"
                  className="text-xs sm:text-sm font-extrabold text-[#2C2118] truncate"
                >
                  {currentScene?.title || 'درب ورودی'}
                </div>
                <div className="text-[10px] text-[#55534E] truncate max-w-[160px] sm:max-w-[260px]">
                  {propertyTitle}
                  {tour ? ` · ${toPersianDigits(tour.scenes.length)} فضا` : ''}
                </div>
              </div>
            </div>
          </div>

          {/* Left side (RTL end): Spatial 3D switcher (only when configured) + Fullscreen + Exit */}
          <div className="pointer-events-auto flex items-center gap-2 shrink-0">
            {spatialStatus?.available && (
              <button
                type="button"
                onClick={() => setViewEngine((v) => (v === 'panorama' ? 'spatial3d' : 'panorama'))}
                className="min-h-[44px] px-3 rounded-2xl bg-[#F7F2E9]/94 hover:bg-[#ECB122] text-[#2C2118] border border-[#E2D4BF] shadow-sm backdrop-blur-md text-xs font-extrabold"
              >
                {viewEngine === 'panorama' ? 'نمای سه‌بعدی (3DGS)' : 'پانوراما (جایگزین)'}
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'خروج از تمام‌صفحه' : 'نمایش تمام‌صفحه'}
              className="hidden sm:inline-flex min-h-[44px] min-w-[44px] rounded-2xl bg-[#F7F2E9]/94 hover:bg-[#F7F2E9] text-[#55534E] border border-[#E2D4BF] shadow-sm backdrop-blur-md items-center justify-center"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={onClose}
              data-testid="tour-exit-btn"
              aria-label="خروج از بازدید مجازی"
              className="min-h-[44px] px-3.5 rounded-2xl bg-[#F7F2E9]/94 hover:bg-[#ECB122] text-[#2C2118] border border-[#E2D4BF] shadow-[0_6px_20px_-6px_rgba(85,83,78,0.28)] backdrop-blur-md inline-flex items-center justify-center gap-1.5 text-xs font-extrabold transition-colors"
            >
              <X className="w-4 h-4" />
              <span>خروج</span>
            </button>
          </div>
        </header>

        {/* Non-Blocking Loading Indicator Pill (Does NOT block panorama interaction) */}
        {sceneLoading && !loadingTourData && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute top-[68px] left-1/2 -translate-x-1/2 z-20 px-3.5 py-1.5 rounded-full bg-[#F7F2E9]/94 border border-[#ECB122]/70 shadow-sm backdrop-blur-md inline-flex items-center gap-2 text-[11px] font-bold text-[#2C2118]"
          >
            <Loader2 className="w-3.5 h-3.5 text-[#C68914] animate-spin" />
            <span>در حال بارگذاری جزئیات باکیفیت...</span>
          </div>
        )}

        {/* Transient Gyro / Guidance Toast Pill */}
        {gyroMessage && (
          <div
            role="status"
            className="pointer-events-none absolute top-[68px] left-1/2 -translate-x-1/2 z-30 max-w-[90vw] px-4 py-2 rounded-2xl bg-[#F7F2E9]/96 border border-[#ECB122] shadow-md text-xs font-bold text-[#2C2118] text-center"
          >
            {gyroMessage}
          </div>
        )}

        {/* Info Hotspot Detail Popover */}
        {activeInfo && (
          <div className="absolute inset-x-4 bottom-32 sm:bottom-28 sm:left-auto sm:right-6 sm:w-80 z-30 rounded-2xl bg-[#F7F2E9]/96 border border-[#ECB122]/80 shadow-xl backdrop-blur-md p-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-full bg-[#ECB122]/25 text-[#9C6C0F] flex items-center justify-center shrink-0">
                  <Info className="w-4 h-4" />
                </span>
                <h3 className="text-xs font-extrabold text-[#2C2118]">{activeInfo.label}</h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveInfo(null)}
                aria-label="بستن توضیحات"
                className="w-7 h-7 rounded-full hover:bg-[#E9DEC9] flex items-center justify-center text-[#55534E]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {activeInfo.infoText && (
              <p className="text-xs text-[#55534E] leading-relaxed">{activeInfo.infoText}</p>
            )}
          </div>
        )}

        {/* Right Side Floating Optical Controls (Zoom + / - & Gyroscope) */}
        {!loadingTourData && tour && (
          <div className="absolute left-3 sm:left-4 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => handleZoom(-14)}
              aria-label="بزرگ‌نمایی"
              className="w-11 h-11 rounded-2xl bg-[#F7F2E9]/94 hover:bg-[#ECB122] text-[#2C2118] border border-[#E2D4BF] shadow-md backdrop-blur-md flex items-center justify-center transition-colors"
            >
              <ZoomIn className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(14)}
              aria-label="کوچک‌نمایی"
              className="w-11 h-11 rounded-2xl bg-[#F7F2E9]/94 hover:bg-[#ECB122] text-[#2C2118] border border-[#E2D4BF] shadow-md backdrop-blur-md flex items-center justify-center transition-colors"
            >
              <ZoomOut className="w-4.5 h-4.5" />
            </button>
            <button
              type="button"
              onClick={handleToggleGyro}
              aria-pressed={gyroActive}
              aria-label="حسگر حرکت گوشی (ژیروسکوپ)"
              className={`w-11 h-11 rounded-2xl border shadow-md backdrop-blur-md flex items-center justify-center transition-colors ${
                gyroActive
                  ? 'bg-[#ECB122] text-[#2C2118] border-[#C98E10]'
                  : 'bg-[#F7F2E9]/94 hover:bg-[#F7F2E9] text-[#55534E] border-[#E2D4BF]'
              }`}
            >
              <Compass className="w-4.5 h-4.5" />
            </button>
          </div>
        )}

        {/* Compact Room Navigation Map Drawer (Warm Cream Surface, Interactive Floor-Graph) */}
        {mapOpen && tour && (
          <div
            data-testid="tour-room-map"
            className="absolute inset-x-3 bottom-24 sm:inset-x-auto sm:right-4 sm:w-[340px] z-30 rounded-3xl bg-[#F7F2E9]/97 border border-[#DFCEB5] shadow-[0_20px_50px_-14px_rgba(85,83,78,0.42)] backdrop-blur-md p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-xs font-extrabold text-[#2C2118]">نقشه فضاهای ملک</div>
                <div className="text-[11px] text-[#55534E]">
                  {hasEnteredHouse
                    ? 'برای جابه‌جایی سریع روی هر فضا ضربه بزنید'
                    : 'ابتدا از درب ورودی وارد خانه شوید'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMapOpen(false)}
                aria-label="بستن نقشه فضاها"
                className="w-9 h-9 rounded-full bg-[#EDE3D3] hover:bg-[#E2D4BF] flex items-center justify-center text-[#2C2118]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Interactive Connected Scene Graph Diagram */}
            <div className="relative w-full h-48 rounded-2xl bg-[#EFE7DA] border border-[#E2D4BF] overflow-hidden">
              <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
                {tour.scenes.map((scene) =>
                  (scene.hotspots || [])
                    .filter((h) => (h.type === 'enter' || h.type === 'navigation') && h.targetSceneId)
                    .map((h) => {
                      const target = tour.scenes.find((s) => s.id === h.targetSceneId);
                      if (!target) return null;
                      return (
                        <line
                          key={`${scene.id}-${h.id}`}
                          x1={scene.mapX ?? 50}
                          y1={scene.mapY ?? 50}
                          x2={target.mapX ?? 50}
                          y2={target.mapY ?? 50}
                          stroke="#C99B38"
                          strokeWidth="1.2"
                          strokeDasharray="2 1.5"
                          opacity="0.7"
                        />
                      );
                    })
                )}
              </svg>

              {tour.scenes.map((scene) => {
                const isCurrent = scene.id === currentScene?.id;
                const visited = visitedSceneIds.includes(scene.id);
                const allowed = canNavigateToScene({
                  targetSceneId: scene.id,
                  hasEnteredHouse,
                  currentSceneId: currentScene?.id || MANDATORY_START_SCENE_ID,
                });
                const safeX = Math.max(18, Math.min(78, scene.mapX ?? 50));
                const safeY = Math.max(14, Math.min(86, scene.mapY ?? 50));
                return (
                  <button
                    key={scene.id}
                    type="button"
                    disabled={!allowed}
                    onClick={() => {
                      navigateToScene(scene.id);
                      setMapOpen(false);
                    }}
                    style={{ left: `${safeX}%`, top: `${safeY}%` }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 max-w-[116px] px-2.5 py-1 rounded-full text-[10px] font-extrabold whitespace-nowrap transition-all border shadow-xs flex items-center gap-1 ${
                      isCurrent
                        ? 'bg-[#ECB122] text-[#2C2118] border-[#A87314] scale-105 z-10'
                        : allowed
                        ? visited
                          ? 'bg-[#F7F2E9] text-[#2C2118] border-[#C99B38] hover:bg-[#ECB122]/30'
                          : 'bg-white/95 text-[#55534E] border-[#D8C8B0] hover:border-[#ECB122]'
                        : 'bg-[#E7DEC9]/80 text-[#8D857A] border-[#D8C8B0] cursor-not-allowed'
                    }`}
                  >
                    {!allowed && <Lock className="w-2.5 h-2.5 shrink-0" />}
                    <span className="truncate">{scene.title}</span>
                  </button>
                );
              })}
            </div>

            {/* Room Selection List */}
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
              {tour.scenes.map((scene) => {
                const isCurrent = scene.id === currentScene?.id;
                const allowed = canNavigateToScene({
                  targetSceneId: scene.id,
                  hasEnteredHouse,
                  currentSceneId: currentScene?.id || MANDATORY_START_SCENE_ID,
                });
                return (
                  <button
                    key={scene.id}
                    type="button"
                    disabled={!allowed}
                    onClick={() => {
                      navigateToScene(scene.id);
                      setMapOpen(false);
                    }}
                    className={`h-8 px-3 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                      isCurrent
                        ? 'bg-[#ECB122] text-[#2C2118]'
                        : allowed
                        ? 'bg-white border border-[#DFCEB5] text-[#55534E] hover:border-[#ECB122]'
                        : 'bg-[#ECE4D6] text-[#9A9288] cursor-not-allowed'
                    }`}
                  >
                    {!allowed && <Lock className="w-3 h-3" />}
                    <span>{scene.title}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Bottom Thumb-Zone Navigation Dock */}
        {!loadingTourData && tour && currentScene && (
          <footer className="pointer-events-none absolute bottom-0 inset-x-0 z-20 p-3 sm:p-4 flex flex-col items-center gap-2.5">
            {/* Mandatory Front-Door Primary CTA: "ورود به خانه" */}
            {isAtFrontDoor && (
              <div className="pointer-events-auto flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleEnterHouse}
                  data-testid="enter-house-cta"
                  className="min-h-[48px] px-7 rounded-full bg-[#ECB122] hover:bg-[#DFA314] active:scale-[0.98] text-[#2C2118] font-extrabold text-sm shadow-[0_12px_30px_-6px_rgba(236,177,34,0.65)] border-2 border-[#FFF4D1] inline-flex items-center gap-2.5 transition-all"
                >
                  <DoorOpen className="w-5 h-5" />
                  <span>ورود به خانه</span>
                </button>
                <span className="px-3 py-0.5 rounded-full bg-[#F7F2E9]/90 text-[10.5px] font-bold text-[#55534E] border border-[#E2D4BF]">
                  برای دیدن اطراف صفحه را بکشید یا برای ورود روی درب بزنید
                </span>
              </div>
            )}

            {/* Compact Warm-Cream Bottom Action Strip */}
            <div className="pointer-events-auto w-full max-w-2xl rounded-2xl bg-[#F7F2E9]/94 border border-[#E2D4BF] shadow-[0_10px_28px_-10px_rgba(85,83,78,0.34)] backdrop-blur-md px-2.5 py-2 flex items-center justify-between gap-2">
              {/* Room Map Toggle */}
              <button
                type="button"
                onClick={() => setMapOpen((v) => !v)}
                data-testid="tour-map-toggle-btn"
                aria-expanded={mapOpen}
                className={`min-h-[42px] px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                  mapOpen
                    ? 'bg-[#ECB122] text-[#2C2118]'
                    : 'bg-[#EDE3D3] hover:bg-[#E4D6C0] text-[#2C2118]'
                }`}
              >
                <MapIcon className="w-4 h-4 text-[#9C6C0F]" />
                <span>نقشه فضاها</span>
              </button>

              {/* Connected Next-Doorway Quick Shortcuts */}
              <div className="flex-1 min-w-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
                {connectedDestinations.map((dest) => (
                  <button
                    key={dest.scene.id}
                    type="button"
                    data-testid={`tour-quick-nav-${dest.scene.id}`}
                    onClick={() =>
                      navigateToScene(dest.scene.id, { yaw: dest.yaw, pitch: dest.pitch })
                    }
                    className="min-h-[38px] px-3 rounded-xl bg-white hover:bg-[#ECB122]/25 border border-[#DFCEB5] text-[#2C2118] text-[11px] font-bold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <span className="w-2 h-2 rounded-full bg-[#ECB122]" />
                    <span>{dest.label}</span>
                  </button>
                ))}
              </div>

              {/* Scene Type Context Label (desktop) */}
              <span className="hidden md:inline-block text-[11px] font-semibold text-[#55534E] px-2 shrink-0">
                {SCENE_TYPE_LABELS[currentScene.type]}
              </span>
            </div>
          </footer>
        )}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
