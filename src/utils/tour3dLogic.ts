import type {
  PropertyRecord,
  PropertyTour3D,
  PropertyType,
  RoomKind,
  ShotAnalysisResult,
  TourRoomNode,
  TourShotPrompt,
} from '../types.ts';

export interface TourPlanInput {
  propertyType: PropertyType;
  bedrooms?: number;
  bathrooms?: number;
  buildingArea?: number;
  landArea?: number;
  amenities?: string[];
  title?: string;
}

export interface CapturedRoomInput {
  id: string;
  roomName: string;
  kind: RoomKind;
  photoUrl: string;
  photoAlt?: string;
  estimatedWidthM?: number;
  estimatedDepthM?: number;
  dominantTone?: ShotAnalysisResult['dominantTone'];
  aiSummary?: string;
  detectedFeatures?: string[];
}

export interface SharedDoorway {
  roomAId: string;
  roomBId: string;
  /** Which wall on roomA has the opening */
  wallA: 'north' | 'south' | 'east' | 'west';
  /** Which wall on roomB has the opening */
  wallB: 'north' | 'south' | 'east' | 'west';
  /** World X center of doorway */
  x: number;
  /** World Z center of doorway */
  z: number;
  /** Opening width in meters */
  width: number;
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
}

export const VALID_ROOM_KINDS: readonly RoomKind[] = [
  'living',
  'kitchen',
  'bedroom',
  'master_bedroom',
  'bathroom',
  'hallway',
  'courtyard',
  'balcony',
  'facade',
  'shop_floor',
  'office_room',
];

export const ROOM_KIND_LABELS: Record<RoomKind, string> = {
  living: 'پذیرایی و نشیمن',
  kitchen: 'آشپزخانه',
  bedroom: 'اتاق خواب',
  master_bedroom: 'اتاق خواب مستر',
  bathroom: 'سرویس و حمام',
  hallway: 'راهرو و ورودی',
  courtyard: 'حیاط و محوطه',
  balcony: 'تراس و بالکن',
  facade: 'نمای اصلی ملک',
  shop_floor: 'سالن اصلی تجاری',
  office_room: 'اتاق اداری و مدیریت',
};

const TONE_PALETTES: Record<
  ShotAnalysisResult['dominantTone'],
  { wallColor: string; floorColor: string }
> = {
  warm_cream: { wallColor: '#F3ECE1', floorColor: '#C8A984' },
  light_stone: { wallColor: '#ECEAE4', floorColor: '#D6CFC4' },
  wood_warm: { wallColor: '#F1E8DC', floorColor: '#B58D63' },
  cool_white: { wallColor: '#F4F5F6', floorColor: '#CFCAC1' },
  terracotta: { wallColor: '#EFE4D6', floorColor: '#C69572' },
};

const DEFAULT_KIND_DIMENSIONS: Record<RoomKind, { width: number; depth: number; height: number }> = {
  living: { width: 6.4, depth: 5.0, height: 2.85 },
  kitchen: { width: 4.0, depth: 3.4, height: 2.85 },
  master_bedroom: { width: 4.4, depth: 4.0, height: 2.85 },
  bedroom: { width: 3.6, depth: 3.4, height: 2.85 },
  bathroom: { width: 2.6, depth: 2.4, height: 2.75 },
  hallway: { width: 3.2, depth: 2.6, height: 2.85 },
  courtyard: { width: 6.4, depth: 4.6, height: 1.55 },
  balcony: { width: 4.2, depth: 2.0, height: 1.15 },
  facade: { width: 5.4, depth: 3.2, height: 1.4 },
  shop_floor: { width: 6.8, depth: 5.4, height: 3.2 },
  office_room: { width: 4.2, depth: 3.8, height: 2.9 },
};

const DEFAULT_KIND_COLORS: Record<RoomKind, { wallColor: string; floorColor: string }> = {
  living: { wallColor: '#F4EFE6', floorColor: '#C9AA83' },
  kitchen: { wallColor: '#EFECE6', floorColor: '#D5CEC3' },
  master_bedroom: { wallColor: '#F3ECE2', floorColor: '#BC966D' },
  bedroom: { wallColor: '#F2ECE3', floorColor: '#C5A27C' },
  bathroom: { wallColor: '#EAECEB', floorColor: '#C7CFD0' },
  hallway: { wallColor: '#F1ECE4', floorColor: '#D4C8B8' },
  courtyard: { wallColor: '#E7DAC6', floorColor: '#C9BA9F' },
  balcony: { wallColor: '#ECE4D8', floorColor: '#C8B8A2' },
  facade: { wallColor: '#EADDCB', floorColor: '#CABBA5' },
  shop_floor: { wallColor: '#F0EFEA', floorColor: '#D2CCC1' },
  office_room: { wallColor: '#F1EFEA', floorColor: '#C4A886' },
};

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function isValidHexColor(color: unknown): color is string {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color.trim());
}

export function isSafeMediaUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://')
  );
}

/**
 * Generates a tailored step-by-step Persian camera capture plan for any property type.
 * Used as the standard checklist and as fallback/normalization anchor for Gemini planning.
 */
export function buildDefaultCapturePlan(input: TourPlanInput): TourShotPrompt[] {
  const amenities = new Set(input.amenities ?? []);
  const shots: TourShotPrompt[] = [];

  if (input.propertyType === 'shop') {
    shots.push(
      {
        id: 'shot-shop-main',
        roomName: 'سالن اصلی فروشگاه',
        kind: 'shop_floor',
        required: true,
        instruction: 'در ورودی مغازه بایستید و دوربین را به‌سمت عمق سالن اصلی نگه دارید تا عرض و ارتفاع سقف کامل دیده شود.',
        angleTip: 'گوشی را افقی و هم‌تراز سینه نگه دارید تا خطوط دیوارها صاف بماند.',
        lightingTip: 'تمام چراغ‌های سقفی و ویترین را روشن کنید.',
      },
      {
        id: 'shot-shop-facade',
        roomName: 'ویترین و بر تجاری',
        kind: 'facade',
        required: true,
        instruction: 'از چند قدم بیرون مغازه، ویترین شیشه‌ای و تابلوخور بر خیابان را ثبت کنید.',
        angleTip: 'کادر را طوری تنظیم کنید که عرض کامل دهانه مغازه در تصویر باشد.',
        lightingTip: 'بهتر است از زاویه‌ای عکاسی کنید که بازتاب مستقیم آفتاب روی شیشه کم باشد.',
      },
      {
        id: 'shot-shop-office',
        roomName: 'انبار یا فضای مدیریت',
        kind: 'office_room',
        required: false,
        instruction: 'اگر مغازه بالکن، انباری یا اتاق مدیریت دارد، یک نمای واضح از آن بگیرید.',
        angleTip: 'از گوشه اتاق عکاسی کنید تا بیشترین عمق دیده شود.',
        lightingTip: 'نور داخلی را کاملاً روشن نگه دارید.',
      }
    );
    return shots;
  }

  if (input.propertyType === 'office') {
    shots.push(
      {
        id: 'shot-office-reception',
        roomName: 'فضای پذیرش و سالن اصلی',
        kind: 'living',
        required: true,
        instruction: 'از کنار درب ورودی واحد اداری، کل فضای انتظار و سالن اصلی را در یک قاب ثبت کنید.',
        angleTip: 'دوربین را افقی و بدون کج‌شدگی نگه دارید.',
        lightingTip: 'پرده‌ها را کنار بزنید و نور سقف را روشن کنید.',
      },
      {
        id: 'shot-office-room-1',
        roomName: 'اتاق مدیریت',
        kind: 'office_room',
        required: true,
        instruction: 'از کنج درب اتاق مدیریت بایستید و پنجره و فضای میز کار را کامل ثبت کنید.',
        angleTip: 'ارتفاع دوربین را کمی پایین‌تر از سطح چشم نگه دارید.',
        lightingTip: 'رو به منبع نور شدید نایستید؛ زاویه مورب بهترین کیفیت را می‌دهد.',
      },
      {
        id: 'shot-office-kitchen',
        roomName: 'آبدارخانه و سرویس',
        kind: 'kitchen',
        required: false,
        instruction: 'نمای مرتب از آبدارخانه یا فضای خدماتی واحد اداری ثبت کنید.',
        angleTip: 'یک گام عقب‌تر بایستید تا کابینت و فضا کامل جا شود.',
        lightingTip: 'نور سفید فضای کار را روشن کنید.',
      }
    );
    return shots;
  }

  if (input.propertyType === 'land') {
    shots.push(
      {
        id: 'shot-land-front',
        roomName: 'نمای بر زمین و کوچه',
        kind: 'facade',
        required: true,
        instruction: 'مقابل بر زمین بایستید و عرض زمین به همراه بافت معبر و اطراف را ثبت کنید.',
        angleTip: 'دوربین را افقی نگه دارید تا عرض بر و ساختمان‌های مجاور مشخص باشد.',
        lightingTip: 'در نور روز عکاسی کنید تا بافت زمین واضح دیده شود.',
      },
      {
        id: 'shot-land-depth',
        roomName: 'عمق و محوطه داخلی زمین',
        kind: 'courtyard',
        required: true,
        instruction: 'از گوشه ورودی زمین به‌سمت عمق قطعه عکاسی کنید تا ابعاد و چهارگوش بودن زمین دیده شود.',
        angleTip: 'افق دوربین را صاف نگه دارید.',
        lightingTip: 'پشت به خورشید بایستید تا رنگ خاک و دیوارها طبیعی باشد.',
      }
    );
    return shots;
  }

  // Residential (apartment, villa, house, garden, old_house, other)
  shots.push(
    {
      id: 'shot-living',
      roomName: 'پذیرایی و نشیمن اصلی',
      kind: 'living',
      required: true,
      instruction: 'در گوشه ورودی پذیرایی بایستید و دوربین را مورب به‌سمت پنجره‌ها و مرکز سالن بگیرید.',
      angleTip: 'گوشی را افقی و در ارتفاع سینه نگه دارید تا کف و سقف متعادل ثبت شوند.',
      lightingTip: 'پرده‌ها را کامل باز کنید و لوستر یا نور مخفی را روشن نمایید.',
    },
    {
      id: 'shot-kitchen',
      roomName: 'آشپزخانه',
      kind: 'kitchen',
      required: true,
      instruction: 'از ورودی آشپزخانه بایستید تا ردیف کابینت‌ها، جزیره یا پیشخوان و فضای کار کامل در قاب باشد.',
      angleTip: 'کمی عقب‌تر بایستید تا ارتباط آشپزخانه با پذیرایی هم حس شود.',
      lightingTip: 'چراغ‌های زیرکابینتی و سقف را روشن کنید.',
    }
  );

  const bedrooms = clamp(
    typeof input.bedrooms === 'number' ? Math.round(input.bedrooms) : 2,
    1,
    4
  );

  shots.push({
    id: 'shot-bedroom-1',
    roomName: bedrooms >= 2 ? 'اتاق خواب مستر' : 'اتاق خواب اصلی',
    kind: bedrooms >= 2 ? 'master_bedroom' : 'bedroom',
    required: true,
    instruction: 'کنار چارچوب درب اتاق بایستید و نمای کمد دیواری، پنجره و فضای تخت را در یک کادر بگیرید.',
    angleTip: 'زاویه مورب از کنج اتاق باعث می‌شود متراژ واقعی اتاق بهتر دیده شود.',
    lightingTip: 'پرده اتاق را کنار بزنید و چراغ اصلی را روشن کنید.',
  });

  if (bedrooms >= 2) {
    shots.push({
      id: 'shot-bedroom-2',
      roomName: 'اتاق خواب دوم',
      kind: 'bedroom',
      required: false,
      instruction: 'از ورودی اتاق خواب دوم یک نمای واضح از عمق فضا و نورگیر ثبت کنید.',
      angleTip: 'گوشی را صاف و موازی دیوار نگه دارید.',
      lightingTip: 'از نور طبیعی پنجره همراه با روشنایی اتاق استفاده کنید.',
    });
  }

  if (bedrooms >= 3) {
    shots.push({
      id: 'shot-bedroom-3',
      roomName: 'اتاق خواب سوم',
      kind: 'bedroom',
      required: false,
      instruction: 'از گوشه اتاق خواب سوم عکاسی کنید تا چیدمان و نور اتاق مشخص شود.',
      angleTip: 'از بالا به پایین نگیرید؛ دوربین را هم‌تراز سینه نگه دارید.',
      lightingTip: 'روشنایی اتاق را کامل روشن کنید.',
    });
  }

  shots.push({
    id: 'shot-bathroom',
    roomName: 'سرویس بهداشتی و حمام',
    kind: 'bathroom',
    required: false,
    instruction: 'از آستانه درب سرویس یا حمام عکاسی کنید تا روشویی، کاشی‌کاری و فضای دوش دیده شود.',
    angleTip: 'مراقب باشید تصویر خودتان در آینه نیفتد؛ کمی مایل بایستید.',
    lightingTip: 'نور آینه و سقف را روشن کنید.',
  });

  if (
    input.propertyType === 'villa' ||
    input.propertyType === 'house' ||
    input.propertyType === 'garden' ||
    amenities.has('garden') ||
    amenities.has('pool')
  ) {
    shots.push({
      id: 'shot-courtyard',
      roomName: amenities.has('pool') ? 'حیاط و استخر اختصاصی' : 'حیاط و محوطه',
      kind: 'courtyard',
      required: true,
      instruction: 'از ایوان یا گوشه حیاط به‌سمت نما، فضای سبز یا استخر عکاسی کنید.',
      angleTip: 'کادر باز افقی بگیرید تا ارتباط حیاط با ساختمان مشخص شود.',
      lightingTip: 'نور ملایم صبح یا عصر بهترین عمق را در فضای باز ایجاد می‌کند.',
    });
  } else if (amenities.has('balcony') || input.propertyType === 'apartment') {
    shots.push({
      id: 'shot-balcony',
      roomName: 'تراس یا نمای ساختمان',
      kind: 'balcony',
      required: false,
      instruction: 'یک نمای مرتب از تراس قابل چیدمان یا چشم‌انداز بیرونی واحد ثبت کنید.',
      angleTip: 'از ابتدای تراس به‌سمت طول آن عکاسی کنید.',
      lightingTip: 'در روشنایی روز عکاسی کنید.',
    });
  }

  return shots.slice(0, 7);
}

/**
 * Sanitizes an AI-generated capture checklist and guarantees valid structure.
 */
export function normalizeCapturePlan(raw: unknown, fallbackInput: TourPlanInput): TourShotPrompt[] {
  const fallback = buildDefaultCapturePlan(fallbackInput);
  if (!Array.isArray(raw) || raw.length === 0) return fallback;

  const normalized: TourShotPrompt[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.length && normalized.length < 7; i++) {
    const item = raw[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') continue;

    const kindRaw = typeof item.kind === 'string' ? item.kind.trim() : '';
    const kind: RoomKind = VALID_ROOM_KINDS.includes(kindRaw as RoomKind)
      ? (kindRaw as RoomKind)
      : fallback[i]?.kind ?? 'living';

    const roomName =
      typeof item.roomName === 'string' && item.roomName.trim().length >= 2
        ? item.roomName.trim().slice(0, 48)
        : ROOM_KIND_LABELS[kind];

    const instruction =
      typeof item.instruction === 'string' && item.instruction.trim().length >= 8
        ? item.instruction.trim().slice(0, 240)
        : fallback[i]?.instruction ??
          `در گوشه ورودی ${roomName} بایستید و دوربین را به‌صورت افقی به‌سمت مرکز فضا بگیرید.`;

    const angleTip =
      typeof item.angleTip === 'string' && item.angleTip.trim().length >= 5
        ? item.angleTip.trim().slice(0, 160)
        : 'دوربین را افقی و هم‌تراز سینه نگه دارید تا دیوارها صاف دیده شوند.';

    const lightingTip =
      typeof item.lightingTip === 'string' && item.lightingTip.trim().length >= 5
        ? item.lightingTip.trim().slice(0, 160)
        : 'نور محیط را کامل روشن کرده و پرده‌ها را کنار بزنید.';

    const baseId =
      typeof item.id === 'string' && /^[a-zA-Z0-9_-]{2,40}$/.test(item.id.trim())
        ? item.id.trim()
        : `shot-${kind}-${i + 1}`;
    const id = seenIds.has(baseId) ? `${baseId}-${i + 1}` : baseId;
    seenIds.add(id);

    normalized.push({
      id,
      roomName,
      kind,
      required: typeof item.required === 'boolean' ? item.required : i < 3,
      instruction,
      angleTip,
      lightingTip,
    });
  }

  return normalized.length >= 2 ? normalized : fallback;
}

interface PlacedRect {
  x: number;
  z: number;
  width: number;
  depth: number;
}

function rectsOverlap(a: PlacedRect, b: PlacedRect, eps = 0.05): boolean {
  const aLeft = a.x - a.width / 2;
  const aRight = a.x + a.width / 2;
  const aTop = a.z - a.depth / 2;
  const aBottom = a.z + a.depth / 2;

  const bLeft = b.x - b.width / 2;
  const bRight = b.x + b.width / 2;
  const bTop = b.z - b.depth / 2;
  const bBottom = b.z + b.depth / 2;

  return (
    aLeft < bRight - eps &&
    aRight > bLeft + eps &&
    aTop < bBottom - eps &&
    aBottom > bTop + eps
  );
}

/**
 * Checks whether any pair of rooms in a tour overlaps beyond a tiny tolerance.
 */
export function hasOverlappingRooms(rooms: TourRoomNode[]): boolean {
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      if (rectsOverlap(rooms[i], rooms[j], 0.08)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Deterministic architectural floor-plan assembler.
 * Places the hub room (living / shop_floor / first room) at origin and snaps every
 * subsequent room flush edge-to-edge along a preferred architectural wing without overlap,
 * automatically wiring shared doorways (`connectedTo`).
 */
export function buildArchitecturalTourLayout(params: {
  rooms: CapturedRoomInput[];
  generatedBy: PropertyTour3D['generatedBy'];
  architecturalSummary?: string;
}): PropertyTour3D {
  const safeInputs = params.rooms.length > 0
    ? params.rooms
    : [
        {
          id: 'room-living',
          roomName: 'پذیرایی و نشیمن اصلی',
          kind: 'living' as RoomKind,
          photoUrl: '',
        },
      ];

  // Prioritize hub room (living or shop_floor) first so other rooms radiate naturally around it
  const hubIndex = safeInputs.findIndex((r) => r.kind === 'living' || r.kind === 'shop_floor');
  const ordered =
    hubIndex > 0
      ? [safeInputs[hubIndex], ...safeInputs.filter((_, idx) => idx !== hubIndex)]
      : [...safeInputs];

  const placed: TourRoomNode[] = [];
  const usedIds = new Set<string>();

  const makeRoomId = (raw: string, idx: number): string => {
    const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || `room-${idx + 1}`;
    if (!usedIds.has(clean)) {
      usedIds.add(clean);
      return clean;
    }
    const unique = `${clean}-${idx + 1}`;
    usedIds.add(unique);
    return unique;
  };

  for (let i = 0; i < ordered.length; i++) {
    const item = ordered[i];
    const defaults = DEFAULT_KIND_DIMENSIONS[item.kind] ?? DEFAULT_KIND_DIMENSIONS.bedroom;
    const width = round2(clamp(item.estimatedWidthM ?? defaults.width, 2.2, 9.0));
    const depth = round2(clamp(item.estimatedDepthM ?? defaults.depth, 2.0, 8.0));
    const height = defaults.height;
    const palette = item.dominantTone
      ? TONE_PALETTES[item.dominantTone]
      : DEFAULT_KIND_COLORS[item.kind] ?? DEFAULT_KIND_COLORS.living;
    const id = makeRoomId(item.id || `room-${item.kind}-${i + 1}`, i);

    if (i === 0) {
      placed.push({
        id,
        name: item.roomName.trim() || ROOM_KIND_LABELS[item.kind],
        kind: item.kind,
        x: 0,
        z: 0,
        width,
        depth,
        height,
        wallColor: palette.wallColor,
        floorColor: palette.floorColor,
        connectedTo: [],
        photoUrl: isSafeMediaUrl(item.photoUrl) ? item.photoUrl : undefined,
        photoAlt: item.photoAlt || item.roomName,
        aiSummary: item.aiSummary,
        detectedFeatures: item.detectedFeatures ?? [],
        cameraYaw: 0,
      });
      continue;
    }

    // Choose preferred attachment side by architectural logic:
    // kitchen -> east/north, courtyard/balcony/facade -> south, bedrooms -> west/north, bathroom -> north/west
    const sidePreference: Array<'east' | 'west' | 'north' | 'south'> =
      item.kind === 'kitchen'
        ? ['east', 'north', 'west', 'south']
        : item.kind === 'courtyard' || item.kind === 'balcony' || item.kind === 'facade'
          ? ['south', 'east', 'west', 'north']
          : item.kind === 'master_bedroom' || item.kind === 'bedroom' || item.kind === 'office_room'
            ? ['west', 'north', 'east', 'south']
            : ['north', 'west', 'east', 'south'];

    let chosenCandidate: { x: number; z: number; anchorIdx: number } | null = null;

    // Try attaching to existing indoor rooms first (prefer hub room 0)
    const anchorOrder = placed
      .map((r, idx) => ({ idx, priority: idx === 0 ? 0 : r.kind === 'courtyard' || r.kind === 'balcony' ? 2 : 1 }))
      .sort((a, b) => a.priority - b.priority)
      .map((entry) => entry.idx);

    for (const anchorIdx of anchorOrder) {
      const anchor = placed[anchorIdx];
      for (const side of sidePreference) {
        // Test center alignment plus slight edge alignments along the shared wall
        const offsets =
          side === 'east' || side === 'west'
            ? [
                0,
                round2((anchor.depth - depth) / 2),
                round2(-(anchor.depth - depth) / 2),
              ]
            : [
                0,
                round2((anchor.width - width) / 2),
                round2(-(anchor.width - width) / 2),
              ];

        for (const offset of offsets) {
          let cx = anchor.x;
          let cz = anchor.z;
          if (side === 'east') {
            cx = round2(anchor.x + anchor.width / 2 + width / 2);
            cz = round2(anchor.z + offset);
          } else if (side === 'west') {
            cx = round2(anchor.x - anchor.width / 2 - width / 2);
            cz = round2(anchor.z + offset);
          } else if (side === 'north') {
            cx = round2(anchor.x + offset);
            cz = round2(anchor.z - anchor.depth / 2 - depth / 2);
          } else {
            cx = round2(anchor.x + offset);
            cz = round2(anchor.z + anchor.depth / 2 + depth / 2);
          }

          const candidate: PlacedRect = { x: cx, z: cz, width, depth };
          const overlaps = placed.some((other) => rectsOverlap(candidate, other, 0.05));
          if (!overlaps) {
            chosenCandidate = { x: cx, z: cz, anchorIdx };
            break;
          }
        }
        if (chosenCandidate) break;
      }
      if (chosenCandidate) break;
    }

    // Guaranteed fallback placement along outer perimeter if crowded
    if (!chosenCandidate) {
      const maxX = Math.max(...placed.map((r) => r.x + r.width / 2));
      chosenCandidate = {
        x: round2(maxX + width / 2),
        z: 0,
        anchorIdx: 0,
      };
    }

    const anchorRoom = placed[chosenCandidate.anchorIdx];
    const newNode: TourRoomNode = {
      id,
      name: item.roomName.trim() || ROOM_KIND_LABELS[item.kind],
      kind: item.kind,
      x: chosenCandidate.x,
      z: chosenCandidate.z,
      width,
      depth,
      height,
      wallColor: palette.wallColor,
      floorColor: palette.floorColor,
      connectedTo: [anchorRoom.id],
      photoUrl: isSafeMediaUrl(item.photoUrl) ? item.photoUrl : undefined,
      photoAlt: item.photoAlt || item.roomName,
      aiSummary: item.aiSummary,
      detectedFeatures: item.detectedFeatures ?? [],
      cameraYaw: round2(Math.atan2(anchorRoom.x - chosenCandidate.x, anchorRoom.z - chosenCandidate.z)),
    };

    if (!anchorRoom.connectedTo.includes(newNode.id)) {
      anchorRoom.connectedTo.push(newNode.id);
    }
    placed.push(newNode);
  }

  // Re-center whole floor plan around (0, 0) so the 3D dollhouse orbits symmetrically
  const minX = Math.min(...placed.map((r) => r.x - r.width / 2));
  const maxX = Math.max(...placed.map((r) => r.x + r.width / 2));
  const minZ = Math.min(...placed.map((r) => r.z - r.depth / 2));
  const maxZ = Math.max(...placed.map((r) => r.z + r.depth / 2));
  const shiftX = (minX + maxX) / 2;
  const shiftZ = (minZ + maxZ) / 2;

  for (const room of placed) {
    room.x = round2(room.x - shiftX);
    room.z = round2(room.z - shiftZ);
  }

  // Also connect any rooms that happen to share an edge cleanly
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length; j++) {
      const doorway = findSharedWallSegment(placed[i], placed[j]);
      if (doorway) {
        if (!placed[i].connectedTo.includes(placed[j].id)) placed[i].connectedTo.push(placed[j].id);
        if (!placed[j].connectedTo.includes(placed[i].id)) placed[j].connectedTo.push(placed[i].id);
      }
    }
  }

  const summary =
    params.architecturalSummary?.trim() ||
    `مدل سه‌بعدی تعاملی شامل ${placed.length} فضای مجزا با چیدمان پیوسته و امکان ورود به هر اتاق.`;

  return {
    version: 1,
    generatedBy: params.generatedBy,
    createdAt: new Date().toISOString(),
    architecturalSummary: summary,
    entryRoomId: placed[0].id,
    rooms: placed,
  };
}

function findSharedWallSegment(a: TourRoomNode, b: TourRoomNode): SharedDoorway | null {
  const tol = 0.18;
  const aMinX = a.x - a.width / 2;
  const aMaxX = a.x + a.width / 2;
  const aMinZ = a.z - a.depth / 2;
  const aMaxZ = a.z + a.depth / 2;

  const bMinX = b.x - b.width / 2;
  const bMaxX = b.x + b.width / 2;
  const bMinZ = b.z - b.depth / 2;
  const bMaxZ = b.z + b.depth / 2;

  // East of A touches West of B
  if (Math.abs(aMaxX - bMinX) <= tol) {
    const overlapStart = Math.max(aMinZ, bMinZ);
    const overlapEnd = Math.min(aMaxZ, bMaxZ);
    if (overlapEnd - overlapStart >= 1.1) {
      return {
        roomAId: a.id,
        roomBId: b.id,
        wallA: 'east',
        wallB: 'west',
        x: round2((aMaxX + bMinX) / 2),
        z: round2((overlapStart + overlapEnd) / 2),
        width: round2(clamp((overlapEnd - overlapStart) * 0.48, 0.95, 1.8)),
      };
    }
  }

  // West of A touches East of B
  if (Math.abs(aMinX - bMaxX) <= tol) {
    const overlapStart = Math.max(aMinZ, bMinZ);
    const overlapEnd = Math.min(aMaxZ, bMaxZ);
    if (overlapEnd - overlapStart >= 1.1) {
      return {
        roomAId: a.id,
        roomBId: b.id,
        wallA: 'west',
        wallB: 'east',
        x: round2((aMinX + bMaxX) / 2),
        z: round2((overlapStart + overlapEnd) / 2),
        width: round2(clamp((overlapEnd - overlapStart) * 0.48, 0.95, 1.8)),
      };
    }
  }

  // South of A touches North of B
  if (Math.abs(aMaxZ - bMinZ) <= tol) {
    const overlapStart = Math.max(aMinX, bMinX);
    const overlapEnd = Math.min(aMaxX, bMaxX);
    if (overlapEnd - overlapStart >= 1.1) {
      return {
        roomAId: a.id,
        roomBId: b.id,
        wallA: 'south',
        wallB: 'north',
        x: round2((overlapStart + overlapEnd) / 2),
        z: round2((aMaxZ + bMinZ) / 2),
        width: round2(clamp((overlapEnd - overlapStart) * 0.48, 0.95, 1.8)),
      };
    }
  }

  // North of A touches South of B
  if (Math.abs(aMinZ - bMaxZ) <= tol) {
    const overlapStart = Math.max(aMinX, bMinX);
    const overlapEnd = Math.min(aMaxX, bMaxX);
    if (overlapEnd - overlapStart >= 1.1) {
      return {
        roomAId: a.id,
        roomBId: b.id,
        wallA: 'north',
        wallB: 'south',
        x: round2((overlapStart + overlapEnd) / 2),
        z: round2((aMinZ + bMaxZ) / 2),
        width: round2(clamp((overlapEnd - overlapStart) * 0.48, 0.95, 1.8)),
      };
    }
  }

  return null;
}

/**
 * Computes real physical doorway openings along shared walls between adjacent rooms.
 */
export function computeSharedDoorways(rooms: TourRoomNode[]): SharedDoorway[] {
  const doorways: SharedDoorway[] = [];
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const seg = findSharedWallSegment(rooms[i], rooms[j]);
      if (seg) {
        doorways.push(seg);
      }
    }
  }
  return doorways;
}

/**
 * Sanitizes an arbitrary untrusted/AI PropertyTour3D payload.
 * Guarantees valid dimensions, safe media URLs, valid colors, and non-overlapping rooms.
 */
export function normalizeTour3D(
  raw: unknown,
  fallback?: PropertyTour3D
): PropertyTour3D | null {
  if (!raw || typeof raw !== 'object') return fallback ?? null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.rooms) || obj.rooms.length === 0) return fallback ?? null;

  const generatedBy: PropertyTour3D['generatedBy'] =
    obj.generatedBy === 'ai' || obj.generatedBy === 'standard' || obj.generatedBy === 'curated_sample'
      ? obj.generatedBy
      : 'standard';

  const cleanedRooms: TourRoomNode[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < obj.rooms.length && cleanedRooms.length < 10; i++) {
    const r = obj.rooms[i] as Record<string, unknown> | null;
    if (!r || typeof r !== 'object') continue;

    const kindRaw = typeof r.kind === 'string' ? r.kind.trim() : '';
    const kind: RoomKind = VALID_ROOM_KINDS.includes(kindRaw as RoomKind)
      ? (kindRaw as RoomKind)
      : 'bedroom';

    const defaults = DEFAULT_KIND_DIMENSIONS[kind];
    const defaultColors = DEFAULT_KIND_COLORS[kind];

    const rawId =
      typeof r.id === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(r.id.trim())
        ? r.id.trim()
        : `room-${kind}-${i + 1}`;
    const id = seenIds.has(rawId) ? `${rawId}-${i + 1}` : rawId;
    seenIds.add(id);

    const name =
      typeof r.name === 'string' && r.name.trim().length >= 2
        ? r.name.trim().slice(0, 48)
        : ROOM_KIND_LABELS[kind];

    const width = round2(clamp(Number(r.width ?? defaults.width), 2.2, 9.0));
    const depth = round2(clamp(Number(r.depth ?? defaults.depth), 2.0, 8.0));
    const height = round2(clamp(Number(r.height ?? defaults.height), 1.0, 3.6));
    const x = round2(clamp(Number(r.x ?? 0), -25, 25));
    const z = round2(clamp(Number(r.z ?? 0), -25, 25));

    cleanedRooms.push({
      id,
      name,
      kind,
      x,
      z,
      width,
      depth,
      height,
      wallColor: isValidHexColor(r.wallColor) ? r.wallColor : defaultColors.wallColor,
      floorColor: isValidHexColor(r.floorColor) ? r.floorColor : defaultColors.floorColor,
      connectedTo: Array.isArray(r.connectedTo)
        ? r.connectedTo.filter((c): c is string => typeof c === 'string' && c.length > 0).slice(0, 8)
        : [],
      photoUrl: isSafeMediaUrl(r.photoUrl) ? r.photoUrl : undefined,
      photoAlt: typeof r.photoAlt === 'string' ? r.photoAlt.slice(0, 140) : name,
      aiSummary: typeof r.aiSummary === 'string' ? r.aiSummary.trim().slice(0, 220) : undefined,
      detectedFeatures: Array.isArray(r.detectedFeatures)
        ? r.detectedFeatures
            .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
            .map((f) => f.trim().slice(0, 40))
            .slice(0, 6)
        : [],
      cameraYaw: Number.isFinite(Number(r.cameraYaw)) ? round2(Number(r.cameraYaw)) : 0,
    });
  }

  if (cleanedRooms.length === 0) return fallback ?? null;

  // If coordinates overlap or all collapsed at origin, run our deterministic non-overlapping layout
  if (cleanedRooms.length > 1 && hasOverlappingRooms(cleanedRooms)) {
    return buildArchitecturalTourLayout({
      rooms: cleanedRooms.map((r) => ({
        id: r.id,
        roomName: r.name,
        kind: r.kind,
        photoUrl: r.photoUrl ?? '',
        photoAlt: r.photoAlt,
        estimatedWidthM: r.width,
        estimatedDepthM: r.depth,
        aiSummary: r.aiSummary,
        detectedFeatures: r.detectedFeatures,
      })),
      generatedBy,
      architecturalSummary:
        typeof obj.architecturalSummary === 'string' ? obj.architecturalSummary.trim().slice(0, 260) : undefined,
    });
  }

  const validIds = new Set(cleanedRooms.map((r) => r.id));
  for (const room of cleanedRooms) {
    room.connectedTo = room.connectedTo.filter((cid) => cid !== room.id && validIds.has(cid));
  }

  const entryRoomId =
    typeof obj.entryRoomId === 'string' && validIds.has(obj.entryRoomId)
      ? obj.entryRoomId
      : cleanedRooms[0].id;

  return {
    version: 1,
    generatedBy,
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.length >= 10
        ? obj.createdAt
        : new Date().toISOString(),
    architecturalSummary:
      typeof obj.architecturalSummary === 'string' && obj.architecturalSummary.trim().length >= 5
        ? obj.architecturalSummary.trim().slice(0, 260)
        : `نمای سه‌بعدی تعاملی با ${cleanedRooms.length} فضای قابل بازدید.`,
    entryRoomId,
    rooms: cleanedRooms,
  };
}

/**
 * Computes the bounding architectural dollhouse overview camera position and target.
 */
export function getDollhouseCameraPreset(rooms: TourRoomNode[]): CameraPose {
  if (rooms.length === 0) {
    return { position: [9, 9.5, 11], target: [0, 0.8, 0] };
  }

  const minX = Math.min(...rooms.map((r) => r.x - r.width / 2));
  const maxX = Math.max(...rooms.map((r) => r.x + r.width / 2));
  const minZ = Math.min(...rooms.map((r) => r.z - r.depth / 2));
  const maxZ = Math.max(...rooms.map((r) => r.z + r.depth / 2));

  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const span = Math.max(maxX - minX, maxZ - minZ, 6);

  return {
    position: [
      round2(cx + span * 0.72),
      round2(Math.max(7.2, span * 0.78)),
      round2(cz + span * 0.86),
    ],
    target: [round2(cx), 0.75, round2(cz)],
  };
}

/**
 * Computes an immersive inside-room inspection camera pose so clicking a room
 * smoothly glides inside and frames the room's furniture + captured real photo wall.
 */
export function getRoomCameraPreset(room: TourRoomNode): CameraPose {
  const isOpenSpace = room.kind === 'courtyard' || room.kind === 'balcony' || room.kind === 'facade';
  const offsetX = Math.min(room.width * 0.36, 2.35);
  const offsetZ = Math.min(room.depth * 0.44, 2.55);

  return {
    position: [
      round2(room.x + offsetX),
      isOpenSpace ? 2.6 : 2.18,
      round2(room.z + offsetZ),
    ],
    target: [
      round2(room.x - room.width * 0.06),
      isOpenSpace ? 0.72 : 0.88,
      round2(room.z - room.depth * 0.2),
    ],
  };
}

/**
 * Creates rich curated 3D dollhouse tours for BAM YAZD featured sample properties
 * so visitors can explore 3D homes and click into every room immediately.
 */
export function createSamplePropertyTour3D(property: Pick<
  PropertyRecord,
  'id' | 'propertyType' | 'title' | 'bedrooms' | 'buildingArea' | 'amenities' | 'images'
>): PropertyTour3D | undefined {
  const primaryImg = property.images[0]?.url ?? '/src/assets/images/prop_apartment_bahonar_1796828164702.jpg';
  const secondaryImg = property.images[1]?.url ?? primaryImg;
  const tertiaryImg = property.images[2]?.url ?? secondaryImg;

  if (property.id === 'prop-101') {
    return buildArchitecturalTourLayout({
      generatedBy: 'curated_sample',
      architecturalSummary:
        'پلان سه‌بعدی واحد ۱۴۰ متری بلوار باهنر با پذیرایی نورگیر جنوبی، آشپزخانه جزیره‌ای، سه اتاق خواب مجزا و تراس دلباز.',
      rooms: [
        {
          id: 'room-living',
          roomName: 'پذیرایی و نشیمن جنوبی',
          kind: 'living',
          photoUrl: primaryImg,
          estimatedWidthM: 6.4,
          estimatedDepthM: 4.8,
          dominantTone: 'warm_cream',
          aiSummary: 'سالن اصلی با نورگیری جنوبی، کف سرامیک روشن و فضای مناسب چیدمان دو دست مبلمان.',
          detectedFeatures: ['نورگیری جنوبی', 'پلان بدون پرتی', 'سقف کناف‌کاری'],
        },
        {
          id: 'room-kitchen',
          roomName: 'آشپزخانه مدرن',
          kind: 'kitchen',
          photoUrl: secondaryImg,
          estimatedWidthM: 4.0,
          estimatedDepthM: 3.4,
          dominantTone: 'light_stone',
          aiSummary: 'آشپزخانه متصل به پذیرایی با پیشخوان جزیره و کابینت‌های روشن مینیمال.',
          detectedFeatures: ['جزیره مرکزی', 'تهویه مستقیم', 'کابینت مدرن'],
        },
        {
          id: 'room-master',
          roomName: 'اتاق خواب مستر',
          kind: 'master_bedroom',
          photoUrl: primaryImg,
          estimatedWidthM: 4.2,
          estimatedDepthM: 3.8,
          dominantTone: 'wood_warm',
          aiSummary: 'خواب اصلی دلباز با کمد دیواری سراسری و پنجره رو به نور جنوب.',
          detectedFeatures: ['کمد دیواری', 'ابعاد استاندارد تخت کینگ'],
        },
        {
          id: 'room-bed-2',
          roomName: 'اتاق خواب دوم',
          kind: 'bedroom',
          photoUrl: secondaryImg,
          estimatedWidthM: 3.6,
          estimatedDepthM: 3.3,
          dominantTone: 'warm_cream',
          aiSummary: 'اتاق خواب آرام با نور طبیعی و دسترسی نزدیک به سرویس مرکزی.',
          detectedFeatures: ['نور طبیعی', 'فضای میز تحریر'],
        },
        {
          id: 'room-bath',
          roomName: 'سرویس و حمام مرکزی',
          kind: 'bathroom',
          photoUrl: primaryImg,
          estimatedWidthM: 2.6,
          estimatedDepthM: 2.3,
          dominantTone: 'cool_white',
          aiSummary: 'سرویس بهداشتی با کاشی‌کاری روشن، روشویی سنگی و دوش مجزا.',
          detectedFeatures: ['شیرآلات توکار', 'تهویه مستقل'],
        },
        {
          id: 'room-balcony',
          roomName: 'تراس قابل چیدمان',
          kind: 'balcony',
          photoUrl: secondaryImg,
          estimatedWidthM: 4.2,
          estimatedDepthM: 2.0,
          dominantTone: 'terracotta',
          aiSummary: 'تراس کاربردی متصل به پذیرایی با چشم‌انداز باز محله باهنر.',
          detectedFeatures: ['قابل چیدمان', 'چشم‌انداز باز'],
        },
      ],
    });
  }

  if (property.id === 'prop-102') {
    return buildArchitecturalTourLayout({
      generatedBy: 'curated_sample',
      architecturalSummary:
        'مدل سه‌بعدی ویلای مدرن ۳۲۰ متری شهرک گلستان شامل سالن پذیرایی وسیع، آشپزخانه جزیره‌ای، دو سوئیت خواب، و حیاط با استخر چهارفصل.',
      rooms: [
        {
          id: 'room-villa-living',
          roomName: 'سالن پذیرایی اصلی',
          kind: 'living',
          photoUrl: primaryImg,
          estimatedWidthM: 7.2,
          estimatedDepthM: 5.4,
          dominantTone: 'warm_cream',
          aiSummary: 'سالن پذیرایی دلباز با پنجره‌های قدی مشرف به استخر و محوطه سبز.',
          detectedFeatures: ['پنجره قدی', 'دید مستقیم استخر', 'خانه هوشمند'],
        },
        {
          id: 'room-villa-courtyard',
          roomName: 'حیاط و استخر چهارفصل',
          kind: 'courtyard',
          photoUrl: secondaryImg,
          estimatedWidthM: 7.2,
          estimatedDepthM: 4.8,
          dominantTone: 'terracotta',
          aiSummary: 'محوطه‌سازی سنگ تراورتن، استخر اختصاصی آب‌گرم و فضای نشیمن فضای باز.',
          detectedFeatures: ['استخر چهارفصل', 'فضای سبز', 'نورپردازی شبانه'],
        },
        {
          id: 'room-villa-kitchen',
          roomName: 'آشپزخانه و مطبخ',
          kind: 'kitchen',
          photoUrl: tertiaryImg,
          estimatedWidthM: 4.6,
          estimatedDepthM: 3.8,
          dominantTone: 'light_stone',
          aiSummary: 'آشپزخانه بزرگ با جزیره سنگی و دسترسی مستقیم به فضای غذاخوری.',
          detectedFeatures: ['جزیره سنگی', 'مطبخ مجزا', 'کابینت مدرن'],
        },
        {
          id: 'room-villa-master',
          roomName: 'سوئیت مستر رویال',
          kind: 'master_bedroom',
          photoUrl: primaryImg,
          estimatedWidthM: 4.8,
          estimatedDepthM: 4.2,
          dominantTone: 'wood_warm',
          aiSummary: 'خواب مستر وسیع با کلوزت روم و نورگیری طبیعی رو به حیاط.',
          detectedFeatures: ['کلوزت روم', 'نورگیری دوطرفه'],
        },
        {
          id: 'room-villa-bed-2',
          roomName: 'اتاق خواب مهمان',
          kind: 'bedroom',
          photoUrl: tertiaryImg,
          estimatedWidthM: 3.8,
          estimatedDepthM: 3.5,
          dominantTone: 'warm_cream',
          aiSummary: 'اتاق خواب مستقل با فضای آرام و سرویس اختصاصی.',
          detectedFeatures: ['خواب مهمان', 'کمد دیواری'],
        },
        {
          id: 'room-villa-bath',
          roomName: 'حمام و سرویس لوکس',
          kind: 'bathroom',
          photoUrl: secondaryImg,
          estimatedWidthM: 3.0,
          estimatedDepthM: 2.6,
          dominantTone: 'cool_white',
          aiSummary: 'سرویس مدرن با وان و سنگ اسلب روشن.',
          detectedFeatures: ['سنگ اسلب', 'تهویه مرکزی'],
        },
      ],
    });
  }

  if (property.id === 'prop-104') {
    return buildArchitecturalTourLayout({
      generatedBy: 'curated_sample',
      architecturalSummary:
        'نمای سه‌بعدی واحد تجاری ۱۲۰ متری بلوار مدرس شامل سالن اصلی فروش با بر ۸ متری، ویترین تمام‌قد و بخش اداری/انبار.',
      rooms: [
        {
          id: 'room-shop-main',
          roomName: 'سالن اصلی تجاری',
          kind: 'shop_floor',
          photoUrl: primaryImg,
          estimatedWidthM: 7.0,
          estimatedDepthM: 5.4,
          dominantTone: 'light_stone',
          aiSummary: 'سالن یک‌تکه بدون ستون مزاحم با ارتفاع سقف استاندارد برای نمایشگاه و فروشگاه.',
          detectedFeatures: ['بدون ستون', 'نورپردازی ریلی', 'تهویه مرکزی'],
        },
        {
          id: 'room-shop-facade',
          roomName: 'ویترین و بر بلوار مدرس',
          kind: 'facade',
          photoUrl: primaryImg,
          estimatedWidthM: 7.0,
          estimatedDepthM: 2.6,
          dominantTone: 'terracotta',
          aiSummary: 'بر ۸ متری تمام‌شیشه با دید مستقیم از محور پرتردد بلوار مدرس.',
          detectedFeatures: ['بر ۸ متر', 'ویترین شیشه‌ای قدی'],
        },
        {
          id: 'room-shop-office',
          roomName: 'دفتر مدیریت و انبار',
          kind: 'office_room',
          photoUrl: primaryImg,
          estimatedWidthM: 3.8,
          estimatedDepthM: 3.2,
          dominantTone: 'warm_cream',
          aiSummary: 'بخش اداری و نگهداری کالا در انتهای سالن تجاری.',
          detectedFeatures: ['انبار مجزا', 'دوربین مداربسته'],
        },
      ],
    });
  }

  if (property.id === 'prop-105' || property.id === 'prop-107') {
    const isHouse = property.propertyType === 'house';
    return buildArchitecturalTourLayout({
      generatedBy: 'curated_sample',
      architecturalSummary: isHouse
        ? 'نمای سه‌بعدی خانه ویلایی بلوار کاشانی با سالن پذیرایی دلباز، حیاط مشجر، آشپزخانه روشن و دو اتاق خواب.'
        : 'نمای سه‌بعدی آپارتمان ۲۳۰ متری صفائیه با سالن تک‌واحدی، آشپزخانه مدرن، اتاق مستر و تراس وسیع.',
      rooms: [
        {
          id: 'room-main-living',
          roomName: 'پذیرایی و نشیمن اصلی',
          kind: 'living',
          photoUrl: primaryImg,
          estimatedWidthM: 6.8,
          estimatedDepthM: 5.0,
          dominantTone: 'warm_cream',
          aiSummary: 'فضای نشیمن روشن با ابعاد مهندسی و تفکیک عالی فضای خصوصی و عمومی.',
          detectedFeatures: ['تک‌واحدی', 'نورگیری طبیعی'],
        },
        {
          id: 'room-main-kitchen',
          roomName: 'آشپزخانه',
          kind: 'kitchen',
          photoUrl: secondaryImg,
          estimatedWidthM: 4.2,
          estimatedDepthM: 3.6,
          dominantTone: 'light_stone',
          aiSummary: 'آشپزخانه جادار با پیشخوان مدرن و نور مناسب.',
          detectedFeatures: ['فضای ناهارخوری', 'کابینت کامل'],
        },
        {
          id: 'room-main-master',
          roomName: 'اتاق خواب مستر',
          kind: 'master_bedroom',
          photoUrl: primaryImg,
          estimatedWidthM: 4.5,
          estimatedDepthM: 4.0,
          dominantTone: 'wood_warm',
          aiSummary: 'اتاق خواب اصلی آرام با نور طبیعی و کمد سراسری.',
          detectedFeatures: ['خواب مستر', 'کمد جادار'],
        },
        {
          id: 'room-main-outdoor',
          roomName: isHouse ? 'حیاط مشجر' : 'تراس وسیع',
          kind: isHouse ? 'courtyard' : 'balcony',
          photoUrl: secondaryImg,
          estimatedWidthM: isHouse ? 6.4 : 4.6,
          estimatedDepthM: isHouse ? 4.4 : 2.2,
          dominantTone: 'terracotta',
          aiSummary: isHouse
            ? 'حیاط اختصاصی با فضای سبز و نورگیری دوطرفه.'
            : 'تراس قابل چیدمان با چشم‌انداز آرام صفائیه.',
          detectedFeatures: isHouse ? ['حیاط مشجر', 'پارکینگ اختصاصی'] : ['تراس قابل چیدمان'],
        },
      ],
    });
  }

  return undefined;
}

