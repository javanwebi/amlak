import type {
  AdvisorRecord,
  DealType,
  PropertyFilters,
  PropertyRecord,
  PropertyStatus,
  PropertyType,
  PublicProperty,
  ViewingStatus,
} from '../types.ts';

export const BRAND_ADVISORS_PUBLIC = [
  {
    id: 'adv-arshia',
    fullName: 'عرشیا رضایی',
    phone: '09136084068',
    roleTitle: 'مشاور تخصصی خرید، فروش و سرمایه‌گذاری ملک در یزد',
  },
  {
    id: 'adv-hamid',
    fullName: 'حمید طامهری',
    phone: '09121380003',
    roleTitle: 'مشاور تخصصی املاک مسکونی، ویلایی و تجاری یزد',
  },
] as const;

export const DEAL_TYPE_LABELS: Record<DealType, string> = {
  sale: 'خرید و فروش',
  rent: 'رهن و اجاره',
  full_mortgage: 'رهن کامل',
  presale: 'پیش‌فروش',
  exchange: 'معاوضه',
};

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  apartment: 'آپارتمان',
  house: 'خانه',
  villa: 'ویلا',
  land: 'زمین',
  old_house: 'کلنگی',
  shop: 'مغازه و تجاری',
  office: 'اداری',
  garden: 'باغ و باغچه',
  other: 'سایر',
};

export const PROPERTY_STATUS_LABELS: Record<PropertyStatus, string> = {
  draft: 'پیش‌نویس',
  pending_review: 'در انتظار بررسی',
  needs_revision: 'نیازمند اصلاح',
  approved: 'تأییدشده',
  published: 'منتشرشده',
  inactive: 'غیرفعال',
  archived: 'آرشیوشده',
};

export const VIEWING_STATUS_LABELS: Record<ViewingStatus, string> = {
  pending: 'در انتظار بررسی',
  confirmed: 'تأییدشده',
  reschedule_needed: 'نیازمند تغییر زمان',
  completed: 'انجام‌شده',
  cancelled: 'لغوشده',
};

export const DEED_TYPE_OPTIONS = [
  'تک‌برگ طلق',
  'شش‌دانگ طلق',
  'شش‌دانگ منگوله‌دار',
  'قولنامه‌ای (مبایعه‌نامه)',
  'سلسله مراتب (قولنامه با بنچاق و کد رهگیری)',
  'وکالت محضری (بلاعزل)',
  'مادر سند (سهم از مادر سند / مشاع)',
  'اوقافی (اعیان شش‌دانگ / عرصه وقفی)',
  'سند تعاونی / دست اول',
  'در دست اقدام (تفکیک / پایان‌کار)',
] as const;

export const COMMERCIAL_DEED_OPTIONS = [
  'تک‌برگ طلق',
  'شش‌دانگ طلق',
  'سرقفلی و مالکیت',
  'سرقفلی',
  'قولنامه‌ای (مبایعه‌نامه)',
  'وکالت محضری (بلاعزل)',
  'مادر سند (سهم از مادر سند / مشاع)',
  'اوقافی (اعیان شش‌دانگ / عرصه وقفی)',
  'در دست اقدام (تفکیک / پایان‌کار)',
] as const;

export function getDeedOptionsForPropertyType(propertyType: PropertyType): readonly string[] {
  if (propertyType === 'shop' || propertyType === 'office') {
    return COMMERCIAL_DEED_OPTIONS;
  }
  return DEED_TYPE_OPTIONS;
}

export const LAND_USE_OPTIONS = [
  'مسکونی',
  'تجاری',
  'تجاری - مسکونی',
  'باغی / کشاورزی',
  'صنعتی / کارگاهی',
  'در محدوده طرح هادی / بافت شهری',
  'خارج از محدوده (سرمایه‌گذاری)',
] as const;

export const ORIENTATION_OPTIONS = [
  'جنوبی',
  'شمالی',
  'شرقی',
  'غربی',
  'دونبش',
  'سه‌نبش',
  'دوکله',
] as const;

export const PERMIT_STATUS_OPTIONS = [
  'دارای پروانه ساخت',
  'آماده ساخت (داخل بافت)',
  'نیاز به اخذ مجوز ساخت',
  'دارای پایان‌کار',
  'کلنگی قابل سکونت',
  'نیاز به تخریب و نوسازی',
] as const;

export const ALL_AMENITIES = [
  // انشعابات آب، برق و گاز
  { id: 'water_near', label: 'آب نزدیک زمین (سر ملک)', group: 'utilities' },
  { id: 'water_connected', label: 'انشعاب آب نصب‌شده', group: 'utilities' },
  { id: 'electricity_near', label: 'برق نزدیک زمین (سر ملک)', group: 'utilities' },
  { id: 'electricity_connected', label: 'انشعاب برق نصب‌شده', group: 'utilities' },
  { id: 'gas_near', label: 'گاز نزدیک زمین (سر ملک)', group: 'utilities' },
  { id: 'gas_connected', label: 'انشعاب گاز نصب‌شده', group: 'utilities' },
  { id: 'water_well', label: 'چاه یا سهمیه آب قنات', group: 'utilities' },

  // ویژگی‌های زمین و بافت اطراف (دفتر فایل املاک)
  { id: 'surrounding_built', label: 'اطراف زمین ساخته شده', group: 'land_site' },
  { id: 'compact_size', label: 'متراژ کوچک و خوش‌فروش (نقلی)', group: 'land_site' },
  { id: 'regular_shape', label: 'قواره خوش‌نقشه (بدون قناسی)', group: 'land_site' },
  { id: 'inside_urban', label: 'داخل بافت شهری', group: 'land_site' },
  { id: 'walled', label: 'دیوارکشی / حصارکشی شده', group: 'land_site' },
  { id: 'paved_alley', label: 'کوچه آسفالت و جدول‌کشی', group: 'land_site' },
  { id: 'corner_plot', label: 'دونبش یا دوکله', group: 'land_site' },
  { id: 'commercial_front', label: 'بر خیابان اصلی', group: 'land_site' },
  { id: 'subdividable', label: 'قابلیت تفکیک به چند قواره', group: 'land_site' },
  { id: 'build_ready', label: 'مناسب ساخت‌وساز و مشارکت', group: 'land_site' },
  { id: 'investment_grade', label: 'مناسب سرمایه‌گذاری و آینده‌دار', group: 'land_site' },
  { id: 'permit_ready', label: 'دارای پروانه ساخت آماده', group: 'land_site' },
  { id: 'near_amenities', label: 'دسترسی سریع به امکانات رفاهی', group: 'land_site' },
  { id: 'installment_swap', label: 'قابل معاوضه یا شرایطی (چکی)', group: 'land_site' },

  // امکانات ساختمان و واحد
  { id: 'parking', label: 'پارکینگ', group: 'building' },
  { id: 'elevator', label: 'آسانسور', group: 'building' },
  { id: 'storage', label: 'انباری', group: 'building' },
  { id: 'balcony', label: 'بالکن و تراس', group: 'building' },
  { id: 'pool', label: 'استخر اختصاصی', group: 'building' },
  { id: 'garden', label: 'فضای سبز و حیاط', group: 'building' },
  { id: 'roof_garden', label: 'روف‌گاردن', group: 'building' },
  { id: 'smart_home', label: 'سیستم هوشمند', group: 'building' },
  { id: 'central_hvac', label: 'تهویه مطبوع مرکزی', group: 'building' },
  { id: 'cctv', label: 'دوربین حفاظتی', group: 'building' },
  { id: 'gym', label: 'سالن ورزش', group: 'building' },
  { id: 'guest_suite', label: 'سرویس مهمان', group: 'building' },
  { id: 'single_unit', label: 'تک‌واحدی', group: 'building' },
  { id: 'brand_new', label: 'کلید نخورده', group: 'building' },
  { id: 'bright_light', label: 'نورگیری عالی', group: 'building' },
  { id: 'loan_eligible', label: 'سند آزاد و قابلیت اخذ وام', group: 'building' },

  // جزئیات تکمیلی فضا و تجهیزات داخلی (همگام با گام ۴ و صفحه آگهی)
  { id: 'smart_intercom', label: 'آیفون تصویری هوشمند', group: 'interior_detail' },
  { id: 'security_door', label: 'درب ورودی ضد سرقت', group: 'interior_detail' },
  { id: 'modern_kitchen', label: 'کابینت مدرن و های‌گلاس', group: 'interior_detail' },
  { id: 'hidden_lighting', label: 'نورپردازی سقفی و هالوژن', group: 'interior_detail' },
  { id: 'built_in_closet', label: 'کمد دیواری جادار در اتاق‌ها', group: 'interior_detail' },
  { id: 'modern_bath', label: 'سرویس فرنگی و شیرآلات برند', group: 'interior_detail' },
] as const;

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input: string | number | undefined | null): string {
  if (input === undefined || input === null) return '';
  return String(input).replace(/\d/g, (d) => PERSIAN_DIGITS[Number(d)] ?? d);
}

export function normalizeDigitsToAscii(input: string): string {
  return input
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
}

export function formatNumberFa(value?: number | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) {
    return 'اعلام نشده';
  }
  const formatted = Math.round(value).toLocaleString('en-US');
  return toPersianDigits(formatted);
}

export function formatTomanCompact(amount?: number | null): string {
  if (amount === undefined || amount === null || Number.isNaN(amount) || amount <= 0) {
    return 'تماس بگیرید';
  }
  if (amount >= 1_000_000_000) {
    const billions = amount / 1_000_000_000;
    const rounded = Number.isInteger(billions)
      ? billions.toString()
      : Number(billions.toFixed(2)).toString();
    return `${toPersianDigits(rounded)} میلیارد تومان`;
  }
  if (amount >= 1_000_000) {
    const millions = amount / 1_000_000;
    const rounded = Number.isInteger(millions)
      ? millions.toString()
      : Number(millions.toFixed(1)).toString();
    return `${toPersianDigits(rounded)} میلیون تومان`;
  }
  return `${formatNumberFa(amount)} تومان`;
}

export function formatPropertyPrimaryPrice(property: {
  dealType: DealType;
  priceTotal?: number;
  deposit?: number;
  monthlyRent?: number;
}): string {
  if (property.dealType === 'rent') {
    if (!property.deposit && !property.monthlyRent) return 'تماس بگیرید';
    const dep = property.deposit ? `رهن ${formatTomanCompact(property.deposit)}` : '';
    const rent = property.monthlyRent ? `اجاره ${formatTomanCompact(property.monthlyRent)}` : '';
    return [dep, rent].filter(Boolean).join(' · ');
  }
  if (property.dealType === 'full_mortgage') {
    return property.deposit ? `رهن کامل ${formatTomanCompact(property.deposit)}` : 'تماس بگیرید';
  }
  return formatTomanCompact(property.priceTotal);
}

export function calculatePricePerSqm(property: {
  dealType: DealType;
  priceTotal?: number;
  buildingArea?: number;
  landArea?: number;
}): number | null {
  if (property.dealType === 'rent' || property.dealType === 'full_mortgage') return null;
  if (!property.priceTotal || property.priceTotal <= 0) return null;
  const area = property.buildingArea || property.landArea;
  if (!area || area <= 0) return null;
  return Math.round(property.priceTotal / area);
}

export function getPrimaryArea(property: {
  propertyType: PropertyType;
  buildingArea?: number;
  landArea?: number;
}): number | undefined {
  if (property.propertyType === 'land' || property.propertyType === 'garden' || property.propertyType === 'old_house') {
    return property.landArea || property.buildingArea;
  }
  return property.buildingArea || property.landArea;
}

export function isRentalDeal(dealType?: DealType | ''): boolean {
  return dealType === 'rent' || dealType === 'full_mortgage';
}

export function getComparableMetricValue(property: {
  dealType: DealType;
  priceTotal?: number;
  deposit?: number;
  monthlyRent?: number;
}): number {
  if (property.dealType === 'rent') {
    return (property.deposit || 0) + (property.monthlyRent || 0) * 33;
  }
  if (property.dealType === 'full_mortgage') {
    return property.deposit || 0;
  }
  return property.priceTotal || 0;
}

export function filterAndSortProperties(
  properties: PublicProperty[],
  filters: PropertyFilters
): PublicProperty[] {
  const query = filters.q?.trim().toLowerCase() || '';

  const filtered = properties.filter((p) => {
    if (filters.dealType && p.dealType !== filters.dealType) return false;
    if (filters.propertyType && p.propertyType !== filters.propertyType) return false;
    if (filters.neighborhood && p.neighborhood !== filters.neighborhood) return false;

    if (query) {
      const haystack = `${p.title} ${p.neighborhood} ${p.district} ${p.description} ${p.trackingCode}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }

    const priceMetric =
      p.dealType === 'rent' || p.dealType === 'full_mortgage'
        ? p.deposit ?? 0
        : p.priceTotal ?? 0;

    if (filters.minPrice !== undefined && filters.minPrice > 0) {
      if (priceMetric < filters.minPrice) return false;
    }
    if (filters.maxPrice !== undefined && filters.maxPrice > 0) {
      if (priceMetric === 0 || priceMetric > filters.maxPrice) return false;
    }

    const area = getPrimaryArea(p) ?? 0;
    if (filters.minArea !== undefined && filters.minArea > 0 && area < filters.minArea) {
      return false;
    }
    if (filters.maxArea !== undefined && filters.maxArea > 0 && area > filters.maxArea) {
      return false;
    }

    if (filters.bedrooms !== undefined && filters.bedrooms > 0) {
      if ((p.bedrooms ?? 0) < filters.bedrooms) return false;
    }

    if (filters.buildYearMin !== undefined && filters.buildYearMin > 0) {
      if ((p.buildYear ?? 0) < filters.buildYearMin) return false;
    }

    if (filters.floor !== undefined && filters.floor > 0) {
      if ((p.floor ?? -1) !== filters.floor) return false;
    }

    if (filters.amenities && filters.amenities.length > 0) {
      for (const reqAmenity of filters.amenities) {
        if (!p.amenities.includes(reqAmenity)) return false;
      }
    }

    return true;
  });

  const sort = filters.sort || 'newest';
  const sorted = [...filtered];

  if (sort === 'newest') {
    sorted.sort(
      (a, b) =>
        new Date(b.publishedAt || b.createdAt).getTime() -
        new Date(a.publishedAt || a.createdAt).getTime()
    );
  } else if (sort === 'area_desc') {
    sorted.sort((a, b) => (getPrimaryArea(b) ?? 0) - (getPrimaryArea(a) ?? 0));
  } else if (sort === 'price_asc' || sort === 'price_desc') {
    // Keep sale-class and rental-class properties grouped when dealType is unfiltered
    // so sale prices are never misleadingly ranked against monthly rent.
    const dir = sort === 'price_asc' ? 1 : -1;
    sorted.sort((a, b) => {
      if (!filters.dealType) {
        const aRent = isRentalDeal(a.dealType) ? 1 : 0;
        const bRent = isRentalDeal(b.dealType) ? 1 : 0;
        if (aRent !== bRent) return aRent - bRent;
      }
      const valA = getComparableMetricValue(a);
      const valB = getComparableMetricValue(b);
      if (valA === 0 && valB === 0) return 0;
      if (valA === 0) return 1;
      if (valB === 0) return -1;
      return (valA - valB) * dir;
    });
  }

  return sorted;
}

export function serializeFiltersToQuery(filters: PropertyFilters): string {
  const params = new URLSearchParams();
  if (filters.q) params.set('q', filters.q);
  if (filters.dealType) params.set('deal', filters.dealType);
  if (filters.propertyType) params.set('type', filters.propertyType);
  if (filters.neighborhood) params.set('neighborhood', filters.neighborhood);
  if (filters.minPrice) params.set('minPrice', String(filters.minPrice));
  if (filters.maxPrice) params.set('maxPrice', String(filters.maxPrice));
  if (filters.minArea) params.set('minArea', String(filters.minArea));
  if (filters.maxArea) params.set('maxArea', String(filters.maxArea));
  if (filters.bedrooms) params.set('bedrooms', String(filters.bedrooms));
  if (filters.buildYearMin) params.set('year', String(filters.buildYearMin));
  if (filters.floor) params.set('floor', String(filters.floor));
  if (filters.amenities && filters.amenities.length > 0) {
    params.set('amenities', filters.amenities.join(','));
  }
  if (filters.sort && filters.sort !== 'newest') params.set('sort', filters.sort);
  return params.toString();
}

export function parseFiltersFromQuery(search: string): PropertyFilters {
  const params = new URLSearchParams(search);
  const parseNum = (key: string): number | undefined => {
    const raw = params.get(key);
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };

  const dealRaw = params.get('deal') || '';
  const typeRaw = params.get('type') || '';
  const sortRaw = params.get('sort') || 'newest';
  const amenitiesRaw = params.get('amenities');

  const validDeals: DealType[] = ['sale', 'rent', 'full_mortgage', 'presale', 'exchange'];
  const validTypes: PropertyType[] = [
    'apartment',
    'house',
    'villa',
    'land',
    'old_house',
    'shop',
    'office',
    'garden',
    'other',
  ];
  const validSorts = ['newest', 'price_asc', 'price_desc', 'area_desc'] as const;

  return {
    q: params.get('q') || undefined,
    dealType: validDeals.includes(dealRaw as DealType) ? (dealRaw as DealType) : '',
    propertyType: validTypes.includes(typeRaw as PropertyType) ? (typeRaw as PropertyType) : '',
    neighborhood: params.get('neighborhood') || undefined,
    minPrice: parseNum('minPrice'),
    maxPrice: parseNum('maxPrice'),
    minArea: parseNum('minArea'),
    maxArea: parseNum('maxArea'),
    bedrooms: parseNum('bedrooms'),
    buildYearMin: parseNum('year'),
    floor: parseNum('floor'),
    amenities: amenitiesRaw ? amenitiesRaw.split(',').filter(Boolean) : [],
    sort: validSorts.includes(sortRaw as (typeof validSorts)[number])
      ? (sortRaw as PropertyFilters['sort'])
      : 'newest',
  };
}

export function sanitizePublicProperty(
  record: PropertyRecord,
  advisor?: AdvisorRecord,
  virtualTourMeta?: { hasVirtualTour: boolean; sceneCount: number }
): PublicProperty {
  return {
    id: record.id,
    trackingCode: record.trackingCode,
    slug: record.slug,
    title: record.title,
    dealType: record.dealType,
    propertyType: record.propertyType,
    status: record.status,
    featured: record.featured,
    featuredOrder: record.featuredOrder,
    province: record.province,
    city: record.city,
    district: record.district,
    neighborhood: record.neighborhood,
    exactAddress: record.showExactAddress ? record.exactAddress : undefined,
    showExactAddress: record.showExactAddress,
    lat: record.lat,
    lng: record.lng,
    priceTotal: record.priceTotal,
    deposit: record.deposit,
    monthlyRent: record.monthlyRent,
    swapConditions: record.swapConditions,
    landArea: record.landArea,
    buildingArea: record.buildingArea,
    bedrooms: record.bedrooms,
    bathrooms: record.bathrooms,
    buildYear: record.buildYear,
    floor: record.floor,
    totalFloors: record.totalFloors,
    parking: record.parking,
    deedType: record.deedType,
    frontage: record.frontage,
    landUse: record.landUse,
    alleyWidth: record.alleyWidth,
    orientation: record.orientation,
    permitStatus: record.permitStatus,
    amenities: record.amenities,
    description: record.description,
    images: record.images,
    hasVirtualTour: virtualTourMeta?.hasVirtualTour ?? false,
    virtualTourSceneCount: virtualTourMeta?.sceneCount ?? 0,
    advisorId: record.advisorId,
    advisor,
    isSampleData: record.isSampleData,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    publishedAt: record.publishedAt,
  };
}

export interface AmenityGroupConfig {
  title: string;
  ids: string[];
}

export interface SubmissionFieldConfig {
  showLandArea: boolean;
  showBuildingArea: boolean;
  requireBuildingArea: boolean;
  requireLandArea: boolean;
  showBedrooms: boolean;
  showBathrooms: boolean;
  showFloor: boolean;
  showBuildYear: boolean;
  showFrontage: boolean;
  showParking: boolean;
  showLandUse: boolean;
  showAlleyWidth: boolean;
  showOrientation: boolean;
  showPermitStatus: boolean;
  deedOptions: readonly string[];
  amenityGroups: AmenityGroupConfig[];
  relevantAmenities: string[];
}

export function getSubmissionFieldConfig(propertyType: PropertyType): SubmissionFieldConfig {
  const deedOptions = getDeedOptionsForPropertyType(propertyType);

  switch (propertyType) {
    case 'land':
    case 'old_house': {
      const utilityIds = [
        'water_near',
        'water_connected',
        'electricity_near',
        'electricity_connected',
        'gas_near',
        'gas_connected',
        'water_well',
      ];
      const landSiteIds = [
        'surrounding_built',
        'compact_size',
        'regular_shape',
        'inside_urban',
        'walled',
        'paved_alley',
        'corner_plot',
        'commercial_front',
        'subdividable',
        'build_ready',
        'investment_grade',
        'permit_ready',
        'near_amenities',
        'installment_swap',
      ];
      return {
        showLandArea: true,
        showBuildingArea: propertyType === 'old_house',
        requireBuildingArea: false,
        requireLandArea: true,
        showBedrooms: false,
        showBathrooms: false,
        showFloor: false,
        showBuildYear: propertyType === 'old_house',
        showFrontage: true,
        showParking: propertyType === 'old_house',
        showLandUse: true,
        showAlleyWidth: true,
        showOrientation: true,
        showPermitStatus: true,
        deedOptions,
        amenityGroups: [
          { title: 'وضعیت انشعابات (آب، برق و گاز)', ids: utilityIds },
          { title: 'ویژگی‌های زمین و بافت اطراف', ids: landSiteIds },
        ],
        relevantAmenities: [...utilityIds, ...landSiteIds],
      };
    }
    case 'garden': {
      const utilityIds = [
        'water_connected',
        'water_near',
        'water_well',
        'electricity_connected',
        'electricity_near',
        'gas_connected',
        'gas_near',
      ];
      const siteIds = [
        'walled',
        'surrounding_built',
        'paved_alley',
        'compact_size',
        'regular_shape',
        'investment_grade',
        'installment_swap',
      ];
      const buildingIds = [
        'pool',
        'garden',
        'parking',
        'cctv',
        'modern_kitchen',
        'hidden_lighting',
        'modern_bath',
      ];
      return {
        showLandArea: true,
        showBuildingArea: true,
        requireBuildingArea: false,
        requireLandArea: true,
        showBedrooms: true,
        showBathrooms: true,
        showFloor: false,
        showBuildYear: true,
        showFrontage: true,
        showParking: true,
        showLandUse: true,
        showAlleyWidth: true,
        showOrientation: true,
        showPermitStatus: false,
        deedOptions,
        amenityGroups: [
          { title: 'وضعیت آب، برق و گاز', ids: utilityIds },
          { title: 'ویژگی‌های باغ و موقعیت', ids: siteIds },
          { title: 'امکانات رفاهی و بنا', ids: buildingIds },
        ],
        relevantAmenities: [...utilityIds, ...siteIds, ...buildingIds],
      };
    }
    case 'shop':
    case 'office': {
      const utilityIds = ['water_connected', 'electricity_connected', 'gas_connected'];
      const commercialIds = [
        'commercial_front',
        'parking',
        'elevator',
        'storage',
        'central_hvac',
        'cctv',
        'security_door',
        'hidden_lighting',
        'modern_bath',
        'near_amenities',
        'installment_swap',
      ];
      return {
        showLandArea: false,
        showBuildingArea: true,
        requireBuildingArea: true,
        requireLandArea: false,
        showBedrooms: propertyType === 'office',
        showBathrooms: true,
        showFloor: true,
        showBuildYear: true,
        showFrontage: propertyType === 'shop',
        showParking: true,
        showLandUse: false,
        showAlleyWidth: false,
        showOrientation: false,
        showPermitStatus: false,
        deedOptions,
        amenityGroups: [
          { title: 'امکانات تجاری و اداری', ids: commercialIds },
          { title: 'انشعابات مستقل', ids: utilityIds },
        ],
        relevantAmenities: [...commercialIds, ...utilityIds],
      };
    }
    case 'villa':
    case 'house': {
      const buildingIds = [
        'parking',
        'storage',
        'balcony',
        'pool',
        'garden',
        'roof_garden',
        'smart_home',
        'central_hvac',
        'cctv',
        'guest_suite',
        'brand_new',
        'bright_light',
      ];
      const interiorIds = [
        'smart_intercom',
        'security_door',
        'modern_kitchen',
        'hidden_lighting',
        'built_in_closet',
        'modern_bath',
      ];
      const siteIds = [
        'corner_plot',
        'paved_alley',
        'near_amenities',
        'loan_eligible',
        'installment_swap',
      ];
      return {
        showLandArea: true,
        showBuildingArea: true,
        requireBuildingArea: true,
        requireLandArea: true,
        showBedrooms: true,
        showBathrooms: true,
        showFloor: false,
        showBuildYear: true,
        showFrontage: true,
        showParking: true,
        showLandUse: false,
        showAlleyWidth: true,
        showOrientation: true,
        showPermitStatus: false,
        deedOptions,
        amenityGroups: [
          { title: 'امکانات ساختمان و حیاط', ids: buildingIds },
          { title: 'تجهیزات داخلی و جزئیات فضا', ids: interiorIds },
          { title: 'موقعیت و شرایط معامله', ids: siteIds },
        ],
        relevantAmenities: [...buildingIds, ...interiorIds, ...siteIds],
      };
    }
    default: {
      const buildingIds = [
        'parking',
        'elevator',
        'storage',
        'balcony',
        'single_unit',
        'brand_new',
        'bright_light',
        'roof_garden',
        'smart_home',
        'central_hvac',
        'cctv',
        'gym',
        'guest_suite',
      ];
      const interiorIds = [
        'smart_intercom',
        'security_door',
        'modern_kitchen',
        'hidden_lighting',
        'built_in_closet',
        'modern_bath',
      ];
      const extraIds = ['near_amenities', 'loan_eligible', 'installment_swap'];
      return {
        showLandArea: false,
        showBuildingArea: true,
        requireBuildingArea: true,
        requireLandArea: false,
        showBedrooms: true,
        showBathrooms: true,
        showFloor: true,
        showBuildYear: true,
        showFrontage: false,
        showParking: true,
        showLandUse: false,
        showAlleyWidth: false,
        showOrientation: true,
        showPermitStatus: false,
        deedOptions,
        amenityGroups: [
          { title: 'امکانات آپارتمان و ساختمان', ids: buildingIds },
          { title: 'تجهیزات داخلی و جزئیات فضا', ids: interiorIds },
          { title: 'مزایای موقعیت و معامله', ids: extraIds },
        ],
        relevantAmenities: [...buildingIds, ...interiorIds, ...extraIds],
      };
    }
  }
}

const LEGACY_AMENITY_MAP: Record<string, string> = {
  highglass_cabinet: 'modern_kitchen',
  balcony_seating: 'balcony',
  courtyard_view: 'garden',
};

export function normalizeLegacyAmenityIds(ids: readonly string[] | undefined): string[] {
  if (!Array.isArray(ids)) return [];
  const validIds = new Set<string>(ALL_AMENITIES.map((a) => a.id));
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    const mapped = LEGACY_AMENITY_MAP[raw] || raw;
    if (validIds.has(mapped) && !seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  return out;
}

export function getSupplementalAmenitiesForPropertyType(
  propertyType?: PropertyType
): Array<{ id: string; label: string }> {
  let ids: string[];
  switch (propertyType) {
    case 'land':
      ids = [
        'walled',
        'paved_alley',
        'corner_plot',
        'water_connected',
        'electricity_connected',
        'gas_connected',
      ];
      break;
    case 'old_house':
      ids = [
        'garden',
        'walled',
        'paved_alley',
        'water_connected',
        'electricity_connected',
        'build_ready',
      ];
      break;
    case 'garden':
      ids = [
        'garden',
        'walled',
        'pool',
        'water_well',
        'modern_kitchen',
        'hidden_lighting',
      ];
      break;
    case 'shop':
    case 'office':
      ids = [
        'security_door',
        'hidden_lighting',
        'cctv',
        'central_hvac',
        'modern_bath',
        'commercial_front',
      ];
      break;
    default:
      ids = [
        'smart_intercom',
        'security_door',
        'modern_kitchen',
        'hidden_lighting',
        'built_in_closet',
        'modern_bath',
        'balcony',
        'bright_light',
      ];
      break;
  }

  return ids
    .map((id) => ALL_AMENITIES.find((a) => a.id === id))
    .filter((x): x is (typeof ALL_AMENITIES)[number] => Boolean(x))
    .map((a) => ({ id: a.id, label: a.label }));
}

export interface SubmissionDraft {
  propertyType: PropertyType;
  dealType: DealType;
  title: string;
  neighborhood: string;
  exactAddress: string;
  showExactAddress: boolean;
  lat: number;
  lng: number;
  landArea?: number;
  buildingArea?: number;
  bedrooms?: number;
  bathrooms?: number;
  buildYear?: number;
  floor?: number;
  totalFloors?: number;
  parking?: number;
  deedType?: string;
  frontage?: number;
  landUse?: string;
  alleyWidth?: number;
  orientation?: string;
  permitStatus?: string;
  priceTotal?: number;
  deposit?: number;
  monthlyRent?: number;
  swapConditions?: string;
  amenities: string[];
  description: string;
  images: { id: string; url: string; alt: string; isPrimary?: boolean }[];
  privateDocuments: { id: string; name: string; url: string; uploadedAt: string }[];
  ownerName: string;
  ownerPhone: string;
  ownerPreferredContact: 'call' | 'whatsapp' | 'both';
  ownerPrivateNotes: string;
}

export function validateSubmissionStep(
  step: number,
  draft: SubmissionDraft
): Record<string, string> {
  const errors: Record<string, string> = {};
  const cfg = getSubmissionFieldConfig(draft.propertyType);

  if (step === 1) {
    if (!draft.propertyType) errors.propertyType = 'نوع ملک را انتخاب کنید.';
    if (!draft.dealType) errors.dealType = 'نوع معامله را انتخاب کنید.';
  }

  if (step === 2) {
    if (!draft.title || draft.title.trim().length < 6) {
      errors.title = 'عنوان کوتاه و گویا (حداقل ۶ کاراکتر) وارد کنید.';
    }
    if (!draft.neighborhood) {
      errors.neighborhood = 'محله یا محدوده ملک در یزد را انتخاب کنید.';
    }
    if (cfg.requireBuildingArea && (!draft.buildingArea || draft.buildingArea <= 0)) {
      errors.buildingArea = 'متراژ بنا را به‌صورت عدد معتبر وارد کنید.';
    }
    if (cfg.requireLandArea && (!draft.landArea || draft.landArea <= 0)) {
      errors.landArea = 'متراژ زمین را به‌صورت عدد معتبر وارد کنید.';
    }
  }

  if (step === 3) {
    if (draft.dealType === 'sale' || draft.dealType === 'presale') {
      if (!draft.priceTotal || draft.priceTotal <= 0) {
        errors.priceTotal = 'قیمت کل ملک را به تومان وارد کنید.';
      }
    } else if (draft.dealType === 'rent') {
      if (!draft.deposit || draft.deposit <= 0) {
        errors.deposit = 'مبلغ ودیعه (رهن) را وارد کنید.';
      }
      if (draft.monthlyRent === undefined || draft.monthlyRent < 0) {
        errors.monthlyRent = 'مبلغ اجاره ماهانه را وارد کنید.';
      }
    } else if (draft.dealType === 'full_mortgage') {
      if (!draft.deposit || draft.deposit <= 0) {
        errors.deposit = 'مبلغ رهن کامل را به تومان وارد کنید.';
      }
    } else if (draft.dealType === 'exchange') {
      if (!draft.swapConditions || draft.swapConditions.trim().length < 5) {
        errors.swapConditions = 'شرایط یا نوع ملک موردنظر برای معاوضه را توضیح دهید.';
      }
    }
  }

  if (step === 5) {
    if (!draft.ownerName || draft.ownerName.trim().length < 3) {
      errors.ownerName = 'نام و نام خانوادگی مالک را وارد کنید.';
    }
    const cleanPhone = normalizeDigitsToAscii(draft.ownerPhone || '').replace(/[\s-]/g, '');
    if (!/^09\d{9}$/.test(cleanPhone)) {
      errors.ownerPhone = 'شماره تماس معتبر ایران (مانند 09131234567) وارد کنید.';
    }
  }

  return errors;
}

export function canComparePricesFairly(properties: PublicProperty[]): boolean {
  if (properties.length < 2) return true;
  const firstRental = isRentalDeal(properties[0].dealType);
  return properties.every((p) => isRentalDeal(p.dealType) === firstRental);
}

