import type { TourHotspot, TourScene, VirtualTourRecord } from './types';
import { MANDATORY_START_SCENE_ID } from './tourGraphLogic';

export interface PannellumViewerInstance {
  loadScene: (sceneId: string, pitch?: number | 'same', yaw?: number | 'same', hfov?: number | 'same') => void;
  getScene: () => string;
  getYaw: () => number;
  getPitch: () => number;
  getHfov: () => number;
  setYaw: (yaw: number, animated?: boolean | number) => void;
  setPitch: (pitch: number, animated?: boolean | number) => void;
  setHfov: (hfov: number, animated?: boolean | number) => void;
  lookAt: (pitch?: number, yaw?: number, hfov?: number, animated?: boolean | number) => void;
  mouseEventToCoords: (event: MouseEvent) => [number, number];
  isOrientationSupported: () => boolean;
  isOrientationActive: () => boolean;
  startOrientation: () => void;
  stopOrientation: () => void;
  on: (event: string, listener: (...args: unknown[]) => void) => void;
  off: (event: string, listener?: (...args: unknown[]) => void) => void;
  resize: () => void;
  destroy: () => void;
}

export interface PannellumApi {
  viewer: (container: HTMLElement | string, config: Record<string, unknown>) => PannellumViewerInstance;
}

declare global {
  interface Window {
    pannellum?: PannellumApi;
  }
}

let pannellumLoadPromise: Promise<PannellumApi> | null = null;

/**
 * Dynamically loads Pannellum JS + CSS ONLY when a visitor opens a 360° virtual tour
 * or an agent opens the Hotspot Editor. Never bundled into regular property listing pages.
 */
export async function loadPannellumLibrary(): Promise<PannellumApi> {
  if (typeof window === 'undefined') {
    throw new Error('Pannellum requires a browser environment.');
  }
  if (window.pannellum) {
    return window.pannellum;
  }
  if (!pannellumLoadPromise) {
    pannellumLoadPromise = Promise.all([
      import('pannellum/build/pannellum.css'),
      import('pannellum/build/pannellum.js'),
    ]).then(() => {
      if (!window.pannellum) {
        throw new Error('بارگذاری موتور نمایش ۳۶۰ درجه با خطا مواجه شد.');
      }
      return window.pannellum;
    });
  }
  return pannellumLoadPromise;
}

/**
 * Detects whether the current browser/device supports WebGL for Pannellum rendering.
 */
export function detectWebGLSupport(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch {
    return false;
  }
}

interface HotspotDomArgs {
  hotspot: TourHotspot;
  onNavigate?: (
    targetSceneId: string,
    targetYaw?: number,
    targetPitch?: number,
    doorwayYaw?: number,
    doorwayPitch?: number,
    preserveHeading?: boolean
  ) => void;
  onInfoClick?: (hotspot: TourHotspot) => void;
}

/**
 * Builds an accessible, XSS-safe DOM node for each doorway navigation ring or info hotspot
 * matching the clean glowing floor/doorway chevron aesthetic and BAM YAZD gold/cream branding.
 */
function createBamYazdHotspotDom(hotSpotDiv: HTMLElement, args: HotspotDomArgs): void {
  const { hotspot, onNavigate, onInfoClick } = args;
  hotSpotDiv.classList.add('bamyazd-hotspot-wrapper');
  hotSpotDiv.setAttribute('dir', 'rtl');

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-label', hotspot.label);
  btn.dataset.hotspotId = hotspot.id;
  if (hotspot.targetSceneId) {
    btn.dataset.targetScene = hotspot.targetSceneId;
  }

  if (hotspot.type === 'info') {
    btn.className = 'bamyazd-hotspot-info';
    const iconSpan = document.createElement('span');
    iconSpan.className = 'bamyazd-hotspot-info-icon';
    iconSpan.textContent = 'i';
    btn.appendChild(iconSpan);

    const tip = document.createElement('span');
    tip.className = 'bamyazd-hotspot-label';
    tip.textContent = hotspot.label;
    btn.appendChild(tip);

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      onInfoClick?.(hotspot);
    });
  } else {
    const isGroundStep = hotspot.kind === 'ground_step';
    btn.className =
      hotspot.type === 'enter' || hotspot.kind === 'room_entry'
        ? 'bamyazd-hotspot-ring bamyazd-hotspot-enter'
        : isGroundStep
        ? 'bamyazd-hotspot-ring bamyazd-hotspot-ground'
        : 'bamyazd-hotspot-ring';

    const ringOuter = document.createElement('span');
    ringOuter.className = 'bamyazd-hotspot-pulse';
    btn.appendChild(ringOuter);

    const ringCore = document.createElement('span');
    ringCore.className = 'bamyazd-hotspot-core';

    // Crisp upward floor/doorway chevron SVG (safe DOM SVG creation)
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.5');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'M6 14l6-6 6 6');
    svg.appendChild(path);
    ringCore.appendChild(svg);
    btn.appendChild(ringCore);

    const labelPill = document.createElement('span');
    labelPill.className = 'bamyazd-hotspot-label';
    labelPill.textContent = hotspot.label;
    btn.appendChild(labelPill);

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (hotspot.targetSceneId) {
        onNavigate?.(
          hotspot.targetSceneId,
          hotspot.targetYaw,
          hotspot.targetPitch,
          hotspot.yaw,
          hotspot.pitch,
          hotspot.preserveHeading ?? isGroundStep
        );
      }
    });
  }

  hotSpotDiv.appendChild(btn);
}

/**
 * Converts a BAM YAZD VirtualTourRecord into Pannellum's multi-scene configuration
 * using multi-resolution tile pyramids + low-res preview first + 300ms smooth crossfades.
 */
export function buildPannellumTourConfig(params: {
  tour: VirtualTourRecord;
  onNavigate: (
    targetSceneId: string,
    targetYaw?: number,
    targetPitch?: number,
    doorwayYaw?: number,
    doorwayPitch?: number,
    preserveHeading?: boolean
  ) => void;
  onInfoClick: (hotspot: TourHotspot) => void;
}): Record<string, unknown> {
  const { tour, onNavigate, onInfoClick } = params;
  const scenesConfig: Record<string, Record<string, unknown>> = {};

  for (const scene of tour.scenes) {
    scenesConfig[scene.id] = buildSingleSceneConfig(scene, onNavigate, onInfoClick);
  }

  // Enforce mandatory start at front_door when present
  const firstScene = scenesConfig[MANDATORY_START_SCENE_ID]
    ? MANDATORY_START_SCENE_ID
    : tour.scenes[0]?.id;

  return {
    default: {
      firstScene,
      sceneFadeDuration: tour.sceneFadeDurationMs || 300,
      autoLoad: true,
      showControls: false,
      compass: false,
      keyboardZoom: true,
      mouseZoom: true,
      draggable: true,
      friction: 0.14,
      disableKeyboardCtrl: false,
      strings: {
        loadButtonLabel: 'شروع بازدید ۳۶۰ درجه',
        loadingLabel: 'در حال بارگذاری فضا...',
        bylineLabel: 'املاک بام یزد',
        noPanoramaError: 'تصویر پانوراما ثبت نشده است.',
        fileAccessError: 'دسترسی به فایل تصویر ممکن نیست.',
        malformedURLError: 'مسیر تصویر پانوراما نامعتبر است.',
        iOS8WebGLError: 'مرورگر دستگاه از نمایش WebGL پشتیبانی نمی‌کند.',
        genericWebGLError: 'خطا در راه‌اندازی نمایشگر ۳۶۰ درجه.',
        textureSizeError: 'ابعاد تصویر بیش از ظرفیت پردازش این دستگاه است.',
      },
    },
    scenes: scenesConfig,
  };
}

function buildSingleSceneConfig(
  scene: TourScene,
  onNavigate: (
    targetSceneId: string,
    targetYaw?: number,
    targetPitch?: number,
    doorwayYaw?: number,
    doorwayPitch?: number,
    preserveHeading?: boolean
  ) => void,
  onInfoClick: (hotspot: TourHotspot) => void
): Record<string, unknown> {
  const hotSpots = (scene.hotspots || []).map((hs) => ({
    id: hs.id,
    pitch: hs.pitch,
    yaw: hs.yaw,
    type: 'custom',
    cssClass: 'bamyazd-hotspot-wrapper',
    createTooltipFunc: createBamYazdHotspotDom,
    createTooltipArgs: {
      hotspot: hs,
      onNavigate,
      onInfoClick,
    },
  }));

  const base: Record<string, unknown> = {
    title: scene.title,
    yaw: scene.initialYaw ?? 0,
    pitch: scene.initialPitch ?? 0,
    hfov: scene.initialHfov ?? 98,
    minPitch: scene.minPitch ?? -85,
    maxPitch: scene.maxPitch ?? 85,
    minHfov: scene.minHfov ?? 52,
    maxHfov: scene.maxHfov ?? 118,
    preview: scene.previewUrl || scene.panoramaUrl,
    hotSpots,
  };

  if (scene.minYaw !== undefined && scene.maxYaw !== undefined) {
    base.minYaw = scene.minYaw;
    base.maxYaw = scene.maxYaw;
  }

  if (scene.renderMode === 'multires' && scene.multiRes) {
    return {
      ...base,
      type: 'multires',
      multiRes: {
        basePath: scene.multiRes.basePath,
        path: scene.multiRes.path,
        fallbackPath: scene.multiRes.fallbackPath,
        extension: scene.multiRes.extension,
        tileResolution: scene.multiRes.tileResolution,
        maxLevel: scene.multiRes.maxLevel,
        cubeResolution: scene.multiRes.cubeResolution,
      },
    };
  }

  return {
    ...base,
    type: 'equirectangular',
    panorama: scene.panoramaUrl,
  };
}
