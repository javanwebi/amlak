import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Crosshair,
  Eye,
  Loader2,
  MapPin,
  Move,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toPersianDigits } from '../utils/propertyLogic';
import {
  detectWebGLSupport,
  loadPannellumLibrary,
  type PannellumViewerInstance,
} from './pannellumLoader';
import { clampAngle, normalizeYaw } from './tourGraphLogic';
import type {
  TourCaptureSession,
  TourHotspot,
  TourHotspotType,
  TourScene,
} from './types';

interface HotspotEditorCanvasProps {
  scene: TourScene;
  allScenes: TourScene[];
  session?: TourCaptureSession;
  onUpdateScene: (updated: TourScene) => void;
  onSwitchScene: (sceneId: string) => void;
  onDecideCvCandidate?: (
    candidateId: string,
    action: 'approve' | 'reject',
    targetSceneId?: string
  ) => Promise<void> | void;
}

export function HotspotEditorCanvas({
  scene,
  allScenes,
  session,
  onUpdateScene,
  onSwitchScene,
  onDecideCvCandidate,
}: HotspotEditorCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<PannellumViewerInstance | null>(null);
  const pointerDownPosRef = useRef<{ x: number; y: number } | null>(null);
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  const [loading, setLoading] = useState(true);
  const [webglSupported, setWebglSupported] = useState(true);
  const [placementMode, setPlacementMode] = useState<'none' | 'add' | 'reposition'>('none');
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(
    scene.hotspots[0]?.id ?? null
  );
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [cvTargetOverrides, setCvTargetOverrides] = useState<Record<string, string>>({});

  const otherScenes = allScenes.filter((s) => s.id !== scene.id);
  const selectedHotspot = scene.hotspots.find((h) => h.id === selectedHotspotId) || null;
  const cvAnalysis = session?.cvAnalysis || scene.cvAnalysis;
  const doorwayCandidates = cvAnalysis?.doorwayCandidates || [];

  useEffect(() => {
    setSelectedHotspotId(scene.hotspots[0]?.id ?? null);
    setPlacementMode('none');
  }, [scene.id]);

  // Mount interactive Pannellum preview for the currently edited scene
  useEffect(() => {
    if (!stageRef.current) return;
    const hasWebGL = detectWebGLSupport();
    setWebglSupported(hasWebGL);
    if (!hasWebGL) {
      setLoading(false);
      return;
    }

    let disposed = false;
    setLoading(true);

    loadPannellumLibrary()
      .then((pannellum) => {
        if (disposed || !stageRef.current) return;
        if (viewerRef.current) {
          try {
            viewerRef.current.destroy();
          } catch {
            // ignore
          }
          viewerRef.current = null;
        }

        const hotSpots = (scene.hotspots || []).map((hs) => ({
          id: hs.id,
          pitch: hs.pitch,
          yaw: hs.yaw,
          type: 'custom',
          cssClass: 'bamyazd-hotspot-wrapper',
          createTooltipFunc: (div: HTMLElement) => {
            div.classList.add('bamyazd-hotspot-wrapper');
            div.setAttribute('dir', 'rtl');
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.setAttribute('aria-label', hs.label);
            btn.className =
              hs.type === 'info'
                ? 'bamyazd-hotspot-info'
                : hs.type === 'enter'
                ? 'bamyazd-hotspot-ring bamyazd-hotspot-enter'
                : 'bamyazd-hotspot-ring';

            if (hs.id === selectedHotspotId) {
              btn.style.filter = 'drop-shadow(0 0 10px rgba(236, 177, 34, 0.95))';
            }

            if (hs.type === 'info') {
              const span = document.createElement('span');
              span.className = 'bamyazd-hotspot-info-icon';
              span.textContent = 'i';
              btn.appendChild(span);
            } else {
              const pulse = document.createElement('span');
              pulse.className = 'bamyazd-hotspot-pulse';
              btn.appendChild(pulse);

              const core = document.createElement('span');
              core.className = 'bamyazd-hotspot-core';
              core.textContent = '▲';
              btn.appendChild(core);
            }

            const label = document.createElement('span');
            label.className = 'bamyazd-hotspot-label';
            label.textContent = hs.label;
            btn.appendChild(label);

            btn.addEventListener('click', (e) => {
              e.stopPropagation();
              setSelectedHotspotId(hs.id);
              setPlacementMode('none');
            });

            div.appendChild(btn);
          },
        }));

        const sceneConfig: Record<string, unknown> =
          scene.renderMode === 'multires' && scene.multiRes
            ? {
                type: 'multires',
                multiRes: scene.multiRes,
                preview: scene.previewUrl || scene.panoramaUrl,
              }
            : {
                type: 'equirectangular',
                panorama: scene.panoramaUrl,
                preview: scene.previewUrl || scene.panoramaUrl,
              };

        const instance = pannellum.viewer(stageRef.current, {
          ...sceneConfig,
          autoLoad: true,
          showControls: false,
          yaw: scene.initialYaw ?? 0,
          pitch: scene.initialPitch ?? 0,
          hfov: scene.initialHfov ?? 98,
          minHfov: 52,
          maxHfov: 118,
          hotSpots,
        });

        viewerRef.current = instance;
        instance.on('load', () => {
          if (!disposed) setLoading(false);
        });
        instance.on('error', () => {
          if (!disposed) setLoading(false);
        });
      })
      .catch(() => {
        if (!disposed) setLoading(false);
      });

    return () => {
      disposed = true;
      if (viewerRef.current) {
        try {
          viewerRef.current.destroy();
        } catch {
          // ignore
        }
        viewerRef.current = null;
      }
    };
  }, [
    scene.id,
    scene.panoramaUrl,
    scene.renderMode,
    scene.hotspots,
    selectedHotspotId,
  ]);

  const showTempNote = (msg: string) => {
    setStatusNote(msg);
    setTimeout(() => setStatusNote(null), 2600);
  };

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleStageMouseUp = (e: React.MouseEvent<HTMLDivElement>) => {
    if (placementMode === 'none' || !viewerRef.current || !pointerDownPosRef.current) return;
    const dx = Math.abs(e.clientX - pointerDownPosRef.current.x);
    const dy = Math.abs(e.clientY - pointerDownPosRef.current.y);
    pointerDownPosRef.current = null;
    // Ignore drags—only place on deliberate clicks
    if (dx > 6 || dy > 6) return;

    const coords = viewerRef.current.mouseEventToCoords(e.nativeEvent);
    if (!Array.isArray(coords) || coords.length < 2) return;
    const pitch = clampAngle(coords[0], -85, 85);
    const yaw = normalizeYaw(coords[1]);

    if (placementMode === 'add') {
      const defaultTarget =
        scene.id === 'front_door' && otherScenes.some((s) => s.id === 'entrance_hall')
          ? 'entrance_hall'
          : otherScenes[0]?.id;
      const targetTitle = allScenes.find((s) => s.id === defaultTarget)?.title;
      const isFrontEntry = scene.id === 'front_door' && defaultTarget === 'entrance_hall';

      const created: TourHotspot = {
        id: `hs-${Date.now().toString(36)}`,
        type: isFrontEntry ? 'enter' : defaultTarget ? 'navigation' : 'info',
        label: isFrontEntry
          ? 'ورود به خانه'
          : targetTitle
          ? `ورود به ${targetTitle}`
          : 'نقطه توضیحات',
        pitch,
        yaw,
        targetSceneId: defaultTarget,
      };
      onUpdateScene({
        ...sceneRef.current,
        hotspots: [...sceneRef.current.hotspots, created],
      });
      setSelectedHotspotId(created.id);
      setPlacementMode('none');
      showTempNote(`نقطه جدید در زاویه (${toPersianDigits(yaw)}° / ${toPersianDigits(pitch)}°) ثبت شد.`);
    } else if (placementMode === 'reposition' && selectedHotspotId) {
      onUpdateScene({
        ...sceneRef.current,
        hotspots: sceneRef.current.hotspots.map((h) =>
          h.id === selectedHotspotId ? { ...h, pitch, yaw } : h
        ),
      });
      setPlacementMode('none');
      showTempNote('موقعیت نقطه حرکت روی تصویر به‌روزرسانی شد.');
    }
  };

  const handleCaptureInitialAngle = () => {
    if (!viewerRef.current) return;
    const yaw = normalizeYaw(viewerRef.current.getYaw());
    const pitch = clampAngle(viewerRef.current.getPitch(), -60, 60);
    onUpdateScene({
      ...scene,
      initialYaw: yaw,
      initialPitch: pitch,
    });
    showTempNote('زاویه دید شروع فعلی برای این فضا ذخیره شد.');
  };

  const updateSelectedHotspot = (patch: Partial<TourHotspot>) => {
    if (!selectedHotspot) return;
    onUpdateScene({
      ...scene,
      hotspots: scene.hotspots.map((h) =>
        h.id === selectedHotspot.id ? { ...h, ...patch } : h
      ),
    });
  };

  const deleteHotspot = (id: string) => {
    const next = scene.hotspots.filter((h) => h.id !== id);
    onUpdateScene({ ...scene, hotspots: next });
    if (selectedHotspotId === id) {
      setSelectedHotspotId(next[0]?.id ?? null);
    }
  };

  const handleAddQuickHotspot = () => {
    const defaultTarget =
      scene.id === 'front_door' && otherScenes.some((s) => s.id === 'entrance_hall')
        ? 'entrance_hall'
        : otherScenes[0]?.id;
    const targetTitle = allScenes.find((s) => s.id === defaultTarget)?.title;
    const isFrontEntry = scene.id === 'front_door' && defaultTarget === 'entrance_hall';
    const yaw = viewerRef.current ? normalizeYaw(viewerRef.current.getYaw()) : 0;
    const pitch = viewerRef.current ? clampAngle(viewerRef.current.getPitch(), -60, 60) : -8;

    const created: TourHotspot = {
      id: `hs-${Date.now().toString(36)}`,
      type: isFrontEntry ? 'enter' : defaultTarget ? 'navigation' : 'info',
      label: isFrontEntry
        ? 'ورود به خانه'
        : targetTitle
        ? `ورود به ${targetTitle}`
        : 'نقطه توضیحات',
      pitch,
      yaw,
      targetSceneId: defaultTarget,
    };
    onUpdateScene({ ...scene, hotspots: [...scene.hotspots, created] });
    setSelectedHotspotId(created.id);
    showTempNote('نقطه حرکت در مرکز دید فعلی اضافه شد.');
  };

  return (
    <div className="rounded-3xl bg-[#FCF8F3] border border-[#E5D6C3] p-4 space-y-4">
      {/* Editor Header & Placement Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h4 className="text-sm font-extrabold text-[#2C2118]">
            ویرایشگر نقاط حرکت (Hotspot) — {scene.title}
          </h4>
          <p className="text-[11px] text-[#55534E] mt-0.5">
            تصویر را بچرخانید، روی درب واقعی کلیک کنید و اتاق مقصد را انتخاب نمایید.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPlacementMode((m) => (m === 'add' ? 'none' : 'add'))}
            data-testid="hotspot-add-mode-btn"
            className={`h-9 px-3.5 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 border transition-colors ${
              placementMode === 'add'
                ? 'bg-[#ECB122] text-[#2C2118] border-[#B5810D]'
                : 'bg-[#F7F2E9] hover:bg-[#EFE5D5] text-[#2C2118] border-[#DFCEB5]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>{placementMode === 'add' ? 'روی درب کلیک کنید...' : 'افزودن با کلیک روی درب'}</span>
          </button>

          <button
            type="button"
            onClick={handleAddQuickHotspot}
            className="h-9 px-3.5 rounded-full bg-white hover:bg-[#F7F2E9] text-[#2C2118] border border-[#DFCEB5] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5 text-[#C69022]" />
            <span>افزودن در مرکز دید</span>
          </button>

          <button
            type="button"
            onClick={handleCaptureInitialAngle}
            className="h-9 px-3.5 rounded-full bg-white hover:bg-[#F7F2E9] text-[#55534E] border border-[#DFCEB5] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Compass className="w-3.5 h-3.5 text-[#C69022]" />
            <span>ثبت زاویه شروع</span>
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="px-3.5 py-2 rounded-2xl bg-[#ECB122]/20 border border-[#ECB122] text-xs font-bold text-[#2C2118] flex items-center gap-2">
          <Check className="w-4 h-4 text-[#9C6C0F] shrink-0" />
          <span>{statusNote}</span>
        </div>
      )}

      {/* Interactive 360 Stage + Inspector Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left/Main: Interactive Pannellum Panorama Editor */}
        <div className="lg:col-span-7 space-y-2.5">
          <div
            onMouseDown={handleStageMouseDown}
            onMouseUp={handleStageMouseUp}
            className={`relative w-full h-[320px] sm:h-[380px] rounded-2xl overflow-hidden border-2 bg-[#F7F2E9] ${
              placementMode !== 'none'
                ? 'border-[#ECB122] cursor-crosshair'
                : 'border-[#DFCEB5]'
            }`}
          >
            {webglSupported ? (
              <div
                ref={stageRef}
                data-testid="hotspot-editor-pannellum"
                className="bamyazd-pannellum-container w-full h-full"
              />
            ) : (
              <img
                src={scene.panoramaUrl || scene.previewUrl}
                alt={scene.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            )}

            {loading && (
              <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-full bg-[#F7F2E9]/95 border border-[#ECB122]/70 text-[11px] font-bold text-[#2C2118] inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 text-[#C68914] animate-spin" />
                <span>بارگذاری صحنه...</span>
              </div>
            )}

            {placementMode !== 'none' && (
              <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded-full bg-[#ECB122] text-[#2C2118] text-xs font-extrabold shadow-md">
                {placementMode === 'add'
                  ? 'روی درب یا ورودی اتاق مقصد در تصویر کلیک کنید'
                  : 'روی موقعیت جدید در تصویر کلیک کنید تا نقطه جابه‌جا شود'}
              </div>
            )}
          </div>

          {/* Room Map Pin Coordinates */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#F7F2E9] border border-[#E5D6C3] px-3.5 py-2.5 text-xs">
            <span className="font-bold text-[#55534E] inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#C69022]" />
              <span>موقعیت روی نقشه مینی‌مپ:</span>
            </span>
            <div className="flex items-center gap-3 tabular-nums">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#55534E]">
                <span>افقی:</span>
                <input
                  type="range"
                  min={8}
                  max={92}
                  value={scene.mapX ?? 50}
                  onChange={(e) => onUpdateScene({ ...scene, mapX: Number(e.target.value) })}
                  className="w-20 accent-[#ECB122]"
                />
                <span>{toPersianDigits(scene.mapX ?? 50)}%</span>
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#55534E]">
                <span>عمودی:</span>
                <input
                  type="range"
                  min={10}
                  max={90}
                  value={scene.mapY ?? 50}
                  onChange={(e) => onUpdateScene({ ...scene, mapY: Number(e.target.value) })}
                  className="w-20 accent-[#ECB122]"
                />
                <span>{toPersianDigits(scene.mapY ?? 50)}%</span>
              </label>
            </div>
          </div>
        </div>

        {/* Right: Local CV Doorway Candidates + Hotspot List + Selected Hotspot Form */}
        <div className="lg:col-span-5 space-y-3">
          {doorwayCandidates.length > 0 && onDecideCvCandidate && (
            <div
              data-testid="cv-doorways-panel"
              className="rounded-2xl bg-[#FFF8E6] border border-[#ECB122] p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#2C2118] inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#A87314]" />
                  <span>پیشنهادهای تشخیص درب (تحلیل محلی)</span>
                </span>
                {cvAnalysis?.detectedTypeLabel && (
                  <span className="text-[10px] font-bold text-[#8C5C0C]">
                    {cvAnalysis.detectedTypeLabel}
                  </span>
                )}
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto">
                {doorwayCandidates.map((cand) => {
                  const chosenTarget =
                    cvTargetOverrides[cand.id] ??
                    cand.suggestedTargetSceneId ??
                    (scene.id === 'front_door' && otherScenes.some((s) => s.id === 'entrance_hall')
                      ? 'entrance_hall'
                      : otherScenes[0]?.id || '');

                  return (
                    <div
                      key={cand.id}
                      data-testid={`cv-candidate-${cand.id}`}
                      className="rounded-xl bg-white border border-[#E5D6C3] p-2.5 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            viewerRef.current?.lookAt(cand.pitchDeg, cand.yawDeg, 84, 320)
                          }
                          className="text-right min-w-0 flex-1"
                        >
                          <div className="text-[11px] font-extrabold text-[#2C2118] truncate">
                            {cand.suggestedLabel}
                          </div>
                          <div className="text-[10px] text-[#6E5C4C] tabular-nums">
                            زاویه {toPersianDigits(cand.yawDeg)}° · اطمینان{' '}
                            {toPersianDigits(Math.round(cand.confidence * 100))}٪
                          </div>
                        </button>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[9.5px] font-extrabold shrink-0 ${
                            cand.status === 'approved'
                              ? 'bg-[#EEF6EC] text-[#255420]'
                              : cand.status === 'rejected'
                              ? 'bg-[#FDECE7] text-[#9E2A2B]'
                              : 'bg-[#FFF3D1] text-[#8C5C0C]'
                          }`}
                        >
                          {cand.status === 'approved'
                            ? 'تأییدشده'
                            : cand.status === 'rejected'
                            ? 'ردشده'
                            : 'در انتظار'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={chosenTarget}
                          onChange={(e) =>
                            setCvTargetOverrides((prev) => ({
                              ...prev,
                              [cand.id]: e.target.value,
                            }))
                          }
                          className="select-luxury h-8 text-[11px] flex-1 min-w-[120px]"
                        >
                          <option value="">-- انتخاب اتاق مقصد --</option>
                          {otherScenes.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.title}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() =>
                            onDecideCvCandidate(cand.id, 'approve', chosenTarget || undefined)
                          }
                          data-testid={`cv-approve-${cand.id}`}
                          className="h-8 px-2.5 rounded-full bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] text-[10.5px] font-extrabold"
                        >
                          تأیید نقطه
                        </button>
                        <button
                          type="button"
                          onClick={() => onDecideCvCandidate(cand.id, 'reject')}
                          className="h-8 px-2.5 rounded-full bg-[#F7F2E9] hover:bg-[#EFE5D5] text-[#55534E] text-[10.5px] font-bold"
                        >
                          رد
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-[#F7F2E9] border border-[#E5D6C3] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs font-extrabold text-[#2C2118]">
              <span>نقاط حرکت ثبت‌شده ({toPersianDigits(scene.hotspots.length)})</span>
            </div>

            {scene.hotspots.length === 0 ? (
              <p className="text-xs text-[#6E5C4C] py-3 text-center">
                هنوز نقطه حرکتی برای «{scene.title}» ثبت نشده است. روی «افزودن با کلیک روی درب» بزنید.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {scene.hotspots.map((hs) => {
                  const active = hs.id === selectedHotspotId;
                  const target = allScenes.find((s) => s.id === hs.targetSceneId);
                  return (
                    <div
                      key={hs.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border transition-colors ${
                        active
                          ? 'bg-[#ECB122]/25 border-[#C69022]'
                          : 'bg-white border-[#E5D6C3] hover:border-[#D4B47C]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedHotspotId(hs.id)}
                        className="flex-1 text-right min-w-0"
                      >
                        <div className="text-xs font-extrabold text-[#2C2118] truncate">{hs.label}</div>
                        <div className="text-[10.5px] text-[#6E5C4C] truncate">
                          {hs.type === 'info'
                            ? 'نقطه توضیحات'
                            : target
                            ? `مقصد: ${target.title}`
                            : 'مقصد انتخاب نشده!'}
                        </div>
                      </button>

                      {hs.targetSceneId && target && (
                        <button
                          type="button"
                          onClick={() => onSwitchScene(target.id)}
                          title={`پیش‌نمایش جابه‌جایی به ${target.title}`}
                          aria-label={`پیش‌نمایش جابه‌جایی به ${target.title}`}
                          className="w-7 h-7 rounded-lg bg-[#F7F2E9] hover:bg-[#ECB122] text-[#2C2118] flex items-center justify-center shrink-0"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => deleteHotspot(hs.id)}
                        aria-label={`حذف نقطه ${hs.label}`}
                        className="w-7 h-7 rounded-lg bg-[#F7F2E9] hover:bg-red-100 text-[#6E5C4C] hover:text-red-700 flex items-center justify-center shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Hotspot Property Inspector */}
          {selectedHotspot && (
            <div className="rounded-2xl bg-white border border-[#E5D6C3] p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-[#2C2118]">تنظیمات نقطه انتخاب‌شده</span>
                <button
                  type="button"
                  onClick={() =>
                    setPlacementMode((m) => (m === 'reposition' ? 'none' : 'reposition'))
                  }
                  className={`h-7 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 border ${
                    placementMode === 'reposition'
                      ? 'bg-[#ECB122] text-[#2C2118] border-[#B5810D]'
                      : 'bg-[#F7F2E9] text-[#55534E] border-[#DFCEB5]'
                  }`}
                >
                  <Move className="w-3 h-3" />
                  <span>تغییر مکان با کلیک</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-[#55534E] mb-1">نوع نقطه</label>
                  <select
                    value={selectedHotspot.type}
                    onChange={(e) =>
                      updateSelectedHotspot({ type: e.target.value as TourHotspotType })
                    }
                    className="select-luxury w-full h-9 text-xs"
                  >
                    <option value="enter">ورود اصلی (درب خانه)</option>
                    <option value="navigation">فلش جابه‌جایی به اتاق</option>
                    <option value="info">نقطه توضیحات (Info)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#55534E] mb-1">عنوان فارسی</label>
                  <input
                    type="text"
                    value={selectedHotspot.label}
                    onChange={(e) => updateSelectedHotspot({ label: e.target.value })}
                    className="input-luxury h-9 px-3 text-xs"
                    placeholder="مثلاً: ورود به پذیرایی"
                  />
                </div>
              </div>

              {selectedHotspot.type !== 'info' ? (
                <div>
                  <label className="block text-[11px] font-bold text-[#55534E] mb-1">اتاق مقصد</label>
                  <select
                    value={selectedHotspot.targetSceneId || ''}
                    onChange={(e) => {
                      const destId = e.target.value;
                      const dest = allScenes.find((s) => s.id === destId);
                      updateSelectedHotspot({
                        targetSceneId: destId || undefined,
                        label:
                          scene.id === 'front_door' && destId === 'entrance_hall'
                            ? 'ورود به خانه'
                            : dest
                            ? `ورود به ${dest.title}`
                            : selectedHotspot.label,
                      });
                    }}
                    className="select-luxury w-full h-9 text-xs"
                  >
                    <option value="">-- انتخاب فضای مقصد --</option>
                    {otherScenes.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} ({s.id})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-bold text-[#55534E] mb-1">متن توضیحات</label>
                  <textarea
                    rows={2}
                    value={selectedHotspot.infoText || ''}
                    onChange={(e) => updateSelectedHotspot({ infoText: e.target.value })}
                    className="input-luxury p-2.5 text-xs"
                    placeholder="توضیحات معماری، متریال یا امکانات این نقطه..."
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 text-[11px] tabular-nums">
                <div>
                  <label className="block text-[#55534E] font-bold mb-1">
                    زاویه افقی (Yaw): {toPersianDigits(selectedHotspot.yaw)}°
                  </label>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    value={selectedHotspot.yaw}
                    onChange={(e) =>
                      updateSelectedHotspot({ yaw: normalizeYaw(Number(e.target.value)) })
                    }
                    className="w-full accent-[#ECB122]"
                  />
                </div>
                <div>
                  <label className="block text-[#55534E] font-bold mb-1">
                    زاویه عمودی (Pitch): {toPersianDigits(selectedHotspot.pitch)}°
                  </label>
                  <input
                    type="range"
                    min={-75}
                    max={75}
                    value={selectedHotspot.pitch}
                    onChange={(e) =>
                      updateSelectedHotspot({ pitch: clampAngle(Number(e.target.value), -75, 75) })
                    }
                    className="w-full accent-[#ECB122]"
                  />
                </div>
              </div>

              {selectedHotspot.type !== 'info' && selectedHotspot.targetSceneId && (
                <button
                  type="button"
                  onClick={() => onSwitchScene(selectedHotspot.targetSceneId!)}
                  className="w-full h-9 rounded-full bg-[#F7F2E9] hover:bg-[#ECB122]/35 border border-[#DFCEB5] text-xs font-extrabold text-[#2C2118] inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Eye className="w-3.5 h-3.5 text-[#9C6C0F]" />
                  <span>پیش‌نمایش جابه‌جایی به اتاق مقصد</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
