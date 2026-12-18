import type { PropertyType } from '../types.ts';
import type {
  CaptureChecklistStep,
  TourHotspot,
  TourHotspotKind,
  TourScene,
  TourSceneType,
  TourValidationIssue,
  TourValidationResult,
  VirtualTourRecord,
} from './types.ts';

export const MANDATORY_START_SCENE_ID = 'front_door' as const;
export const MANDATORY_INTERIOR_SCENE_ID = 'entrance_hall' as const;
export const INTERIOR_ENTRY_ALIASES = ['entrance_hall', 'entry_hall'] as const;
export const REQUIRED_SCENE_IDS: ['front_door', 'entrance_hall'] = [
  MANDATORY_START_SCENE_ID,
  MANDATORY_INTERIOR_SCENE_ID,
];

const OPEN_OR_NON_RESIDENTIAL_TYPES = new Set<PropertyType>([
  'land',
  'old_house',
  'garden',
  'shop',
  'office',
]);

export function requiresResidentialEntryHall(propertyType?: PropertyType): boolean {
  return !propertyType || !OPEN_OR_NON_RESIDENTIAL_TYPES.has(propertyType);
}

export const DEFAULT_SCENE_FADE_MS = 300;
export const DEFAULT_AGENCY_ID = 'agency-bamyazd';
export const DEFAULT_AGENCY_NAME = 'املاک بام یزد';

export const SCENE_TYPE_LABELS: Record<TourSceneType, string> = {
  entrance: 'درب ورودی (بیرون)',
  hall: 'هال ورودی (داخل)',
  hallway: 'راهرو و فضای ارتباطی',
  living: 'پذیرایی و نشیمن',
  kitchen: 'آشپزخانه',
  bedroom: 'اتاق خواب',
  bathroom: 'سرویس بهداشتی و حمام',
  balcony: 'بالکن / تراس / حیاط',
  other: 'سایر فضاها',
};

/**
 * Guided smartphone handheld capture route for real-estate agents building a 360° tour.
 * Strictly handheld—no tripod, no monopod, no external camera, no gallery upload.
 */
export const CAPTURE_CHECKLIST_STEPS: CaptureChecklistStep[] = [
  {
    sceneId: 'front_door',
    type: 'entrance',
    title: 'درب ورودی (بیرون خانه)',
    required: true,
    order: 1,
    guidance: 'با گوشی در دست، ۱.۵ تا ۲.۵ متر بیرون درب ورودی بایستید و روبه‌روی درب اصلی قرار بگیرید.',
    cameraHeightTip: 'گوشی را در ارتفاع سینه/چشم با دو دست ثابت نگه دارید و دور یک نقطه ثابت بچرخید',
  },
  {
    sceneId: 'entrance_hall',
    type: 'hall',
    title: 'ورودی داخل خانه (هال ورودی)',
    required: true,
    order: 2,
    guidance: 'بلافاصله پشت درب ورودی در مرکز هال بایستید تا درب ورود، راهرو و سالن پذیرایی دیده شوند.',
    cameraHeightTip: 'بدون جابه‌جایی قدم‌ها، گوشی را روی محور بدن به آرامی ۳۶۰ درجه بچرخانید',
  },
  {
    sceneId: 'hallway',
    type: 'hallway',
    title: 'راهرو و فضای ارتباطی',
    required: false,
    order: 3,
    guidance: 'در مرکز راهروی ارتباطی بایستید و با چراغ‌های روشن، تمام درب‌های متصل را ثبت کنید.',
    cameraHeightTip: 'درها نیمه‌باز باشند تا جهت اتصال به اتاق‌ها واضح بماند',
  },
  {
    sceneId: 'living_room',
    type: 'living',
    title: 'پذیرایی و نشیمن',
    required: false,
    order: 4,
    guidance: 'از مرکز پذیرایی با دید به پنجره‌ها، ورودی آشپزخانه و هال، حلقه کامل افقی، بالا و پایین را ثبت کنید.',
    cameraHeightTip: 'پرده‌ها را کنار بزنید تا نور متعادل و بدون سایه شدید داشته باشید',
  },
  {
    sceneId: 'kitchen',
    type: 'kitchen',
    title: 'آشپزخانه',
    required: false,
    order: 5,
    guidance: 'در مرکز آشپزخانه بایستید تا کابینت‌ها، جزیره و مسیر بازگشت به پذیرایی به‌طور کامل ثبت شوند.',
    cameraHeightTip: 'در فضاهای کوچک دست‌ها را نزدیک‌تر به بدن نگه دارید تا خطای پارالاکس کم شود',
  },
  {
    sceneId: 'bedroom_1',
    type: 'bedroom',
    title: 'اتاق خواب اول / مستر',
    required: false,
    order: 6,
    guidance: 'از مرکز اتاق خواب با دید به درب ورود، پنجره و کمدها تصویربرداری کروی کامل انجام دهید.',
    cameraHeightTip: 'درب اتاق را نیمه‌باز بگذارید تا نقطه حرکت بازگشت دقیق قرار گیرد',
  },
  {
    sceneId: 'bedroom_2',
    type: 'bedroom',
    title: 'اتاق خواب دوم',
    required: false,
    order: 7,
    guidance: 'در مرکز اتاق خواب دوم بایستید و بدون قدم زدن، چرخش کامل دست را با راهنمای قطب‌نما تکمیل کنید.',
    cameraHeightTip: 'نور اصلی اتاق روشن و حرکت دست آرام و یکنواخت باشد',
  },
  {
    sceneId: 'bathroom',
    type: 'bathroom',
    title: 'سرویس بهداشتی و حمام',
    required: false,
    order: 8,
    guidance: 'در مرکز سرویس بهداشتی یا حمام با نور کامل و چرخش آرام گوشی تصویربرداری کنید.',
    cameraHeightTip: 'طوری بایستید که گوشی روبه‌روی آینه در کمترین زاویه مزاحم باشد',
  },
  {
    sceneId: 'balcony',
    type: 'balcony',
    title: 'بالکن، تراس یا حیاط',
    required: false,
    order: 9,
    guidance: 'روی بالکن یا حیاط بایستید تا نمای بیرونی و درب بازگشت به خانه در یک نقطه ثبت شوند.',
    cameraHeightTip: 'مراقب نور مستقیم خورشید باشید تا آسمان و دیوار نسوزد',
  },
  {
    sceneId: 'other_space',
    type: 'other',
    title: 'سایر فضاها (اتاق بیشتر، پارکینگ، روف‌گاردن)',
    required: false,
    order: 10,
    guidance: 'فضاهای اضافه مانند اتاق خواب سوم، پارکینگ یا استخر را با نام اختصاصی ثبت کنید.',
    cameraHeightTip: 'مسیر اتصال واقعی این فضا به راهرو یا ورودی را در ویرایشگر وصل کنید',
  },
];

export function isValidSceneId(id: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{1,48}$/.test(id);
}

export function isSafeAssetPath(url: string): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (trimmed.includes('..') || trimmed.includes('\\')) return false;
  return (
    trimmed.startsWith('/tours/') ||
    trimmed.startsWith('/api/uploads/public/') ||
    trimmed.startsWith('/src/assets/')
  );
}

export function clampAngle(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, Math.round(val * 10) / 10));
}

export function normalizeYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) return 0;
  let y = ((yaw + 180) % 360 + 360) % 360 - 180;
  if (y === -180) y = 180;
  return Math.round(y * 10) / 10;
}

/**
 * Creates a clean empty draft virtual tour bound strictly to one property & one agency.
 */
export function createEmptyVirtualTour(params: {
  propertyId: string;
  agencyId?: string;
  agencyName?: string;
}): VirtualTourRecord {
  const now = new Date().toISOString();
  return {
    id: `vt-${params.propertyId}`,
    propertyId: params.propertyId,
    agencyId: params.agencyId || DEFAULT_AGENCY_ID,
    agencyName: params.agencyName || DEFAULT_AGENCY_NAME,
    marketplaceVisible: true,
    status: 'draft',
    captureMethod: 'handheld_studio',
    startSceneId: MANDATORY_START_SCENE_ID,
    requiredScenes: [...REQUIRED_SCENE_IDS],
    sceneFadeDurationMs: DEFAULT_SCENE_FADE_MS,
    scenes: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Validates the entire virtual tour scene graph against BAM YAZD's mandatory navigation rules:
 * 1. startSceneId MUST be 'front_door'.
 * 2. Both 'front_door' and 'entrance_hall' MUST exist.
 * 3. 'front_door' MUST have an active enter/navigation hotspot directly targeting 'entrance_hall'.
 * 4. Every navigation/enter hotspot MUST point to a real existing scene (no missing destinations).
 * 5. Every scene MUST be reachable from 'front_door' via 'entrance_hall' (BFS connectivity check).
 * 6. Every scene MUST have valid panorama media and finish processing before publishing.
 */
export function validateVirtualTourGraph(
  tour: Pick<VirtualTourRecord, 'startSceneId' | 'scenes'> & {
    propertyType?: PropertyType;
    requiredScenes?: string[];
  },
  propertyTypeOverride?: PropertyType
): TourValidationResult {
  const issues: TourValidationIssue[] = [];
  const scenes = Array.isArray(tour.scenes) ? tour.scenes : [];
  const effectivePropertyType = propertyTypeOverride ?? tour.propertyType;
  const needInteriorHall = requiresResidentialEntryHall(effectivePropertyType);

  if (tour.startSceneId !== MANDATORY_START_SCENE_ID) {
    issues.push({
      code: 'INVALID_START_SCENE',
      severity: 'error',
      message: 'نقطه شروع هر تور مجازی باید دقیقاً درب ورودی (front_door) باشد.',
    });
  }

  const sceneMap = new Map<string, TourScene>();
  for (const scene of scenes) {
    if (sceneMap.has(scene.id)) {
      issues.push({
        code: 'DUPLICATE_SCENE_ID',
        severity: 'error',
        sceneId: scene.id,
        message: `شناسه صحنه «${scene.id}» تکراری است.`,
      });
    } else {
      sceneMap.set(scene.id, scene);
    }

    if (!scene.panoramaUrl || !isSafeAssetPath(scene.panoramaUrl)) {
      issues.push({
        code: 'MISSING_PANORAMA_MEDIA',
        severity: 'error',
        sceneId: scene.id,
        message: `تصویر پانورامای ۳۶۰ درجه برای «${scene.title || scene.id}» ثبت نشده است.`,
      });
    }

    if (scene.processingStatus === 'processing') {
      issues.push({
        code: 'SCENE_STILL_PROCESSING',
        severity: 'error',
        sceneId: scene.id,
        message: `پردازش و دوخت پانورامای «${scene.title}» هنوز در حال انجام است.`,
      });
    }

    if (scene.processingStatus === 'needs_recapture' || scene.processingStatus === 'error') {
      issues.push({
        code: 'SCENE_NEEDS_RECAPTURE',
        severity: 'error',
        sceneId: scene.id,
        message: `صحنه «${scene.title}» پوشش کامل یا کیفیت دوخت مناسب ندارد و نیازمند عکاسی مجدد جهت‌های ناقص است.`,
      });
    }

    if (scene.isComplete360 === false) {
      issues.push({
        code: 'SCENE_INCOMPLETE_360',
        severity: 'error',
        sceneId: scene.id,
        message: `پانورامای «${scene.title || scene.id}» پوشش کروی کامل ۳۶۰ درجه ندارد و به‌عنوان تور کامل قابل انتشار نیست.`,
      });
    }
  }

  const missingRequiredSceneIds: string[] = [];
  const frontDoor = sceneMap.get(MANDATORY_START_SCENE_ID);
  const entranceHall = sceneMap.get('entrance_hall') || sceneMap.get('entry_hall');

  if (!frontDoor) {
    missingRequiredSceneIds.push(MANDATORY_START_SCENE_ID);
    issues.push({
      code: 'MISSING_FRONT_DOOR',
      severity: 'error',
      sceneId: MANDATORY_START_SCENE_ID,
      message: needInteriorHall
        ? 'صحنه الزامی «درب ورودی (بیرون خانه)» ثبت نشده است. انتشار بدون درب ورودی ممکن نیست.'
        : 'صحنه شروع «نمای بیرونی / ورودی اصلی» ثبت نشده است.',
    });
  }

  if (needInteriorHall) {
    if (!entranceHall) {
      missingRequiredSceneIds.push(MANDATORY_INTERIOR_SCENE_ID);
      issues.push({
        code: 'MISSING_ENTRANCE_HALL',
        severity: 'error',
        sceneId: MANDATORY_INTERIOR_SCENE_ID,
        message: 'صحنه الزامی «هال ورودی (داخل درب)» ثبت نشده است. اولین فضای داخلی باید هال ورودی باشد.',
      });
    }
  } else if (scenes.length < 2) {
    issues.push({
      code: 'MISSING_CONNECTED_SCENE',
      severity: 'error',
      message: 'برای انتشار تور مجازی، علاوه بر ورودی باید حداقل یک فضای اصلی دیگر نیز اسکن و متصل شود.',
    });
  }

  // Validate hotspot targets across every scene
  for (const scene of scenes) {
    const hotspots = Array.isArray(scene.hotspots) ? scene.hotspots : [];
    for (const hs of hotspots) {
      if (hs.type === 'enter' || hs.type === 'navigation') {
        if (!hs.targetSceneId || !sceneMap.has(hs.targetSceneId)) {
          issues.push({
            code: 'BROKEN_HOTSPOT_TARGET',
            severity: 'error',
            sceneId: scene.id,
            hotspotId: hs.id,
            message: `نقطه حرکت «${hs.label || hs.id}» در «${scene.title}» به مقصد نامعتبر (${hs.targetSceneId || 'خالی'}) اشاره می‌کند.`,
          });
        }
      }
    }
  }

  // Validate front_door -> interior entry direct link when required or present
  if (frontDoor && entranceHall) {
    const hasEntryToHall = (frontDoor.hotspots || []).some(
      (hs) =>
        (hs.type === 'enter' || hs.type === 'navigation') &&
        hs.targetSceneId === entranceHall.id
    );
    if (!hasEntryToHall) {
      issues.push({
        code: 'MISSING_ENTRY_HOTSPOT',
        severity: 'error',
        sceneId: MANDATORY_START_SCENE_ID,
        message: 'در صحنه درب ورودی باید یک نقطه ورود («ورود به خانه») متصل به هال ورودی وجود داشته باشد.',
      });
    }
  }

  // BFS reachability starting strictly from front_door
  const reachable = new Set<string>();
  if (frontDoor) {
    reachable.add(frontDoor.id);
    const queue: string[] = [];

    for (const hs of frontDoor.hotspots || []) {
      if (
        (hs.type === 'enter' || hs.type === 'navigation') &&
        hs.targetSceneId &&
        sceneMap.has(hs.targetSceneId)
      ) {
        if (!reachable.has(hs.targetSceneId)) {
          reachable.add(hs.targetSceneId);
          queue.push(hs.targetSceneId);
        }
      }
    }

    while (queue.length > 0) {
      const currentId = queue.shift()!;
      const node = sceneMap.get(currentId);
      if (!node) continue;
      for (const hs of node.hotspots || []) {
        if (
          (hs.type === 'enter' || hs.type === 'navigation') &&
          hs.targetSceneId &&
          sceneMap.has(hs.targetSceneId) &&
          !reachable.has(hs.targetSceneId)
        ) {
          reachable.add(hs.targetSceneId);
          queue.push(hs.targetSceneId);
        }
      }
    }
  }

  const unreachableSceneIds: string[] = [];
  for (const scene of scenes) {
    if (!reachable.has(scene.id)) {
      unreachableSceneIds.push(scene.id);
      issues.push({
        code: 'UNREACHABLE_SCENE',
        severity: 'error',
        sceneId: scene.id,
        message: `فضای «${scene.title}» از مسیر ورودی قابل دسترسی نیست. لطفاً یک مسیر حرکت تأییدشده به آن متصل کنید.`,
      });
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  return {
    valid: !hasErrors,
    canPublish: !hasErrors && scenes.length >= 2,
    reachableSceneIds: Array.from(reachable),
    unreachableSceneIds,
    missingRequiredSceneIds,
    issues,
  };
}

export function hasValidPublishedVirtualTour(
  tour: VirtualTourRecord | undefined | null,
  propertyTypeOverride?: PropertyType
): boolean {
  if (!tour || tour.status !== 'published' || tour.marketplaceVisible === false) {
    return false;
  }
  if (!Array.isArray(tour.scenes) || tour.scenes.length < 2) {
    return false;
  }
  for (const s of tour.scenes) {
    if (!s.panoramaUrl || !isSafeAssetPath(s.panoramaUrl)) return false;
    if (s.processingStatus && s.processingStatus !== 'ready') return false;
    if (s.isComplete360 === false) return false;
  }
  return validateVirtualTourGraph(tour, propertyTypeOverride).canPublish;
}

/**
 * Returns the immediate next reachable scene IDs from a given scene (used for smart preview prefetching).
 * Never returns the entire tour—only 1-hop neighbors.
 */
export function getNextReachableScenes(tour: VirtualTourRecord, currentSceneId: string): TourScene[] {
  const current = tour.scenes.find((s) => s.id === currentSceneId);
  if (!current) return [];
  const nextIds = new Set<string>();
  for (const hs of current.hotspots || []) {
    if ((hs.type === 'enter' || hs.type === 'navigation') && hs.targetSceneId && hs.targetSceneId !== currentSceneId) {
      nextIds.add(hs.targetSceneId);
    }
  }
  return tour.scenes.filter((s) => nextIds.has(s.id));
}

/**
 * Checks if a visitor is allowed to jump to a scene given whether they have already entered the property
 * via the front entrance door. Enforces the mandatory rule:
 * "Do not allow the visitor to bypass the front entrance when starting a new tour."
 */
export function canNavigateToScene(params: {
  targetSceneId: string;
  hasEnteredHouse: boolean;
  currentSceneId: string;
  allowAnyDirectNeighbor?: boolean;
}): boolean {
  const { targetSceneId, hasEnteredHouse, currentSceneId, allowAnyDirectNeighbor } = params;
  if (targetSceneId === MANDATORY_START_SCENE_ID) return true;
  if (hasEnteredHouse || allowAnyDirectNeighbor) return true;
  return (
    currentSceneId === MANDATORY_START_SCENE_ID &&
    (targetSceneId === MANDATORY_INTERIOR_SCENE_ID || targetSceneId === 'entry_hall')
  );
}

/**
 * Checks whether an uploaded image aspect ratio matches 2:1 equirectangular 360° standards.
 */
export function evaluateEquirectangularRatio(width: number, height: number): {
  isSpherical2to1: boolean;
  ratio: number;
  feedback: string;
} {
  if (!width || !height || width <= 0 || height <= 0) {
    return {
      isSpherical2to1: false,
      ratio: 0,
      feedback: 'ابعاد تصویر قابل تشخیص نیست.',
    };
  }
  const ratio = Math.round((width / height) * 100) / 100;
  const isSpherical2to1 = ratio >= 1.85 && ratio <= 2.15;
  if (isSpherical2to1) {
    return {
      isSpherical2to1: true,
      ratio,
      feedback: `نسبت تصویر ${ratio}:۱ استاندارد پانورامای کروی ۳۶۰ درجه (Equirectangular) است.`,
    };
  }
  return {
    isSpherical2to1: false,
    ratio,
    feedback: `نسبت این تصویر ${ratio}:۱ است. تصاویر ۳۶۰ درجه استاندارد باید نسبت ۲:۱ (مثلاً ۴۰۹۶×۲۰۴۸) داشته باشند؛ برای تجربه واقعی از دوربین ۳۶۰ درجه استفاده کنید.`,
  };
}

/**
 * Computes checklist completion status for the agent capture workflow.
 */
export function evaluateCaptureChecklist(scenes: TourScene[]): {
  completedRequired: number;
  totalRequired: number;
  missingSteps: CaptureChecklistStep[];
  completedSceneIds: string[];
} {
  const presentIds = new Set(scenes.map((s) => s.id));
  const presentTypes = new Set(scenes.map((s) => s.type));
  const requiredSteps = CAPTURE_CHECKLIST_STEPS.filter((s) => s.required);

  const missingSteps = CAPTURE_CHECKLIST_STEPS.filter((step) => {
    if (step.required) return !presentIds.has(step.sceneId);
    return !presentIds.has(step.sceneId) && !presentTypes.has(step.type);
  });

  const completedRequired = requiredSteps.filter((s) => presentIds.has(s.sceneId)).length;

  return {
    completedRequired,
    totalRequired: requiredSteps.length,
    missingSteps,
    completedSceneIds: Array.from(presentIds),
  };
}

/**
 * Sanitizes a hotspot object safely before saving to DB.
 */
export function sanitizeHotspot(raw: Partial<TourHotspot>, fallbackIndex: number): TourHotspot {
  const type =
    raw.type === 'enter' || raw.type === 'navigation' || raw.type === 'info'
      ? raw.type
      : 'navigation';
  const validKinds: TourHotspotKind[] = ['ground_step', 'room_entry', 'stairs', 'info'];
  const kind = validKinds.includes(raw.kind as TourHotspotKind)
    ? (raw.kind as TourHotspotKind)
    : undefined;
  return {
    id:
      typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{2,48}$/.test(raw.id)
        ? raw.id
        : `hs-${Date.now()}-${fallbackIndex}`,
    type,
    kind,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 64) : 'ادامه مسیر',
    pitch: clampAngle(Number(raw.pitch ?? -8), -85, 85),
    yaw: normalizeYaw(Number(raw.yaw ?? 0)),
    targetSceneId:
      type === 'info'
        ? undefined
        : typeof raw.targetSceneId === 'string'
        ? raw.targetSceneId.trim().slice(0, 48)
        : undefined,
    sourceNodeId: typeof raw.sourceNodeId === 'string' ? raw.sourceNodeId.trim().slice(0, 64) : undefined,
    targetNodeId: typeof raw.targetNodeId === 'string' ? raw.targetNodeId.trim().slice(0, 64) : undefined,
    targetYaw: Number.isFinite(Number(raw.targetYaw)) ? normalizeYaw(Number(raw.targetYaw)) : undefined,
    targetPitch: Number.isFinite(Number(raw.targetPitch))
      ? clampAngle(Number(raw.targetPitch), -45, 45)
      : undefined,
    preserveHeading: typeof raw.preserveHeading === 'boolean' ? raw.preserveHeading : undefined,
    infoText: typeof raw.infoText === 'string' ? raw.infoText.trim().slice(0, 280) : undefined,
    suggestedByCv: typeof raw.suggestedByCv === 'boolean' ? raw.suggestedByCv : undefined,
    approved: typeof raw.approved === 'boolean' ? raw.approved : undefined,
  };
}
