import {cloudMode,getCloudContext} from './cloudPersistence.ts';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AdvisorRecord,
  AuditLogRecord,
  JsonDatabaseSchema,
  NeighborhoodRecord,
  PropertyRecord,
  UserActivityRecord,
} from '../src/types.ts';
import type { VirtualTourRecord } from '../src/tour360/types.ts';
import { TOURS_STORAGE_ROOT, isSafeStorageSegment } from './tourMediaService.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'bamyazd-db.json');

const SEED_ADVISORS: AdvisorRecord[] = [
  {
    id: 'adv-arshia',
    fullName: 'عرشیا رضایی',
    phone: '09136084068',
    roleTitle: 'مشاور خرید، فروش و سرمایه‌گذاری ملک در یزد',
    bio: 'همراه شما در ارزیابی، انتخاب و انجام معاملات مطمئن املاک مسکونی و ویلایی در یزد.',
    active: true,
    createdAt: '2026-01-01T08:00:00.000Z',
  },
  {
    id: 'adv-hamid',
    fullName: 'حمید طامهری',
    phone: '09121380003',
    roleTitle: 'مشاور املاک مسکونی، تجاری و رهن و اجاره در یزد',
    bio: 'مشاوره تخصصی در انتخاب واحدهای مسکونی، تجاری و هماهنگی بازدید املاک برگزیده یزد.',
    active: true,
    createdAt: '2026-01-01T08:00:00.000Z',
  },
];

const SEED_NEIGHBORHOODS: NeighborhoodRecord[] = [
  { id: 'nb-safaeieh', name: 'صفائیه', district: 'منطقه ۱ یزد', lat: 31.8358, lng: 54.3746, active: true },
  { id: 'nb-golestan', name: 'شهرک گلستان', district: 'منطقه ۱ یزد', lat: 31.8495, lng: 54.3552, active: true },
  { id: 'nb-bahonar', name: 'بلوار باهنر', district: 'منطقه ۲ یزد', lat: 31.8781, lng: 54.3612, active: true },
  { id: 'nb-modares', name: 'بلوار مدرس', district: 'منطقه ۲ یزد', lat: 31.8692, lng: 54.3951, active: true },
  { id: 'nb-imam', name: 'بلوار امام', district: 'منطقه ۲ یزد', lat: 31.8942, lng: 54.3675, active: true },
  { id: 'nb-jomhouri', name: 'بلوار جمهوری', district: 'منطقه ۳ یزد', lat: 31.9085, lng: 54.3351, active: true },
  { id: 'nb-azadshahr', name: 'آزادشهر', district: 'منطقه ۳ یزد', lat: 31.9182, lng: 54.3118, active: true },
  { id: 'nb-kashani', name: 'بلوار کاشانی', district: 'منطقه ۲ یزد', lat: 31.8832, lng: 54.3498, active: true },
  { id: 'nb-taft', name: 'تفت و باغ‌شهر', district: 'حومه یزد', lat: 31.7478, lng: 54.2054, active: true },
];

const HERO_IMG = '/src/assets/images/hero_yazd_villa_1796828166951.jpg';
const APT_IMG = '/src/assets/images/prop_apartment_bahonar_1796828164702.jpg';
const VILLA_IMG = '/src/assets/images/prop_villa_golestan_1796828170281.jpg';
const SHOP_IMG = '/src/assets/images/prop_commercial_modares_1796828166648.jpg';
const LAND_IMG = '/src/assets/images/prop_land_safaeieh_1796828169606.jpg';

const SEED_PROPERTIES: PropertyRecord[] = [
  {
    id: 'prop-101',
    trackingCode: 'BY-1001',
    slug: 'modern-apartment-bahonar-140m',
    title: 'آپارتمان نوساز در بلوار باهنر',
    dealType: 'sale',
    propertyType: 'apartment',
    status: 'published',
    featured: true,
    featuredOrder: 1,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۲ یزد',
    neighborhood: 'بلوار باهنر',
    exactAddress: 'بلوار باهنر، کوچه نسترن (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.8781,
    lng: 54.3612,
    priceTotal: 8_700_000_000,
    buildingArea: 140,
    bedrooms: 3,
    bathrooms: 2,
    buildYear: 1403,
    floor: 3,
    totalFloors: 5,
    parking: 1,
    deedType: 'شش‌دانگ تک‌برگ',
    amenities: ['parking', 'elevator', 'storage', 'balcony', 'central_hvac'],
    description:
      'واحد ۱۴۰ متری سه‌خوابه نوساز با نمای سنگ تراورتن روشن، نورگیری جنوبی عالی، پلان بدون پرتی و دسترسی آسان به مراکز خرید و مسیرهای اصلی بلوار باهنر.',
    images: [
      { id: 'img-101-1', url: APT_IMG, alt: 'نمای بیرونی آپارتمان نوساز در بلوار باهنر یزد', isPrimary: true },
      { id: 'img-101-2', url: HERO_IMG, alt: 'نمای محوطه و نورپردازی معماری' },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-1',
    ownerName: 'مالک نمونه ۱',
    ownerPhone: '09130000001',
    ownerPreferredContact: 'call',
    ownerPrivateNotes: 'رکورد نمونه اولیه برای نمایش ساختار سامانه.',
    advisorId: 'adv-arshia',
    isSampleData: true,
    createdAt: '2026-11-10T09:00:00.000Z',
    updatedAt: '2026-11-10T09:00:00.000Z',
    publishedAt: '2026-11-10T10:00:00.000Z',
  },
  {
    id: 'prop-102',
    trackingCode: 'BY-1002',
    slug: 'luxury-villa-golestan-320m',
    title: 'ویلای مدرن در شهرک گلستان',
    dealType: 'sale',
    propertyType: 'villa',
    status: 'published',
    featured: true,
    featuredOrder: 2,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۱ یزد',
    neighborhood: 'شهرک گلستان',
    exactAddress: 'شهرک گلستان، بلوار گلستان شرقی (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.8495,
    lng: 54.3552,
    priceTotal: 45_000_000_000,
    landArea: 450,
    buildingArea: 320,
    bedrooms: 4,
    bathrooms: 4,
    buildYear: 1403,
    parking: 3,
    deedType: 'شش‌دانگ تک‌برگ',
    amenities: ['pool', 'garden', 'roof_garden', 'smart_home', 'central_hvac', 'parking', 'cctv', 'storage'],
    description:
      'این ویلای مدرن با معماری سنگ و شیشه در شهرک گلستان یزد طراحی شده است. دارای استخر اختصاصی چهارفصل، محوطه‌سازی سبز، نورگیری طبیعی گسترده و سیستم خانه هوشمند.',
    images: [
      { id: 'img-102-1', url: VILLA_IMG, alt: 'ویلای مدرن در شهرک گلستان یزد با استخر اختصاصی', isPrimary: true },
      { id: 'img-102-2', url: HERO_IMG, alt: 'نمای غروب ویلای مدرن یزد' },
      { id: 'img-102-3', url: APT_IMG, alt: 'جزئیات سنگ تراورتن و محوطه' },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-2',
    ownerName: 'مالک نمونه ۲',
    ownerPhone: '09130000002',
    ownerPreferredContact: 'whatsapp',
    ownerPrivateNotes: 'بازدید صرفاً با هماهنگی قبلی مشاور.',
    advisorId: 'adv-arshia',
    isSampleData: true,
    createdAt: '2026-11-12T09:00:00.000Z',
    updatedAt: '2026-11-12T09:00:00.000Z',
    publishedAt: '2026-11-12T10:00:00.000Z',
  },
  {
    id: 'prop-103',
    trackingCode: 'BY-1003',
    slug: 'residential-land-safaeieh-450m',
    title: 'زمین مسکونی در صفائیه',
    dealType: 'sale',
    propertyType: 'land',
    status: 'published',
    featured: true,
    featuredOrder: 3,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۱ یزد',
    neighborhood: 'صفائیه',
    exactAddress: 'صفائیه، بلوار دانشگاه (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.8358,
    lng: 54.3746,
    priceTotal: 18_000_000_000,
    landArea: 450,
    frontage: 15,
    landUse: 'مسکونی',
    alleyWidth: 12,
    orientation: 'جنوبی',
    permitStatus: 'آماده ساخت (داخل بافت)',
    deedType: 'تک‌برگ طلق',
    amenities: [
      'water_near',
      'electricity_near',
      'gas_near',
      'surrounding_built',
      'regular_shape',
      'inside_urban',
      'walled',
      'paved_alley',
      'build_ready',
    ],
    description:
      'قطعه زمین مسکونی با بر ۱۵ متری و موقعیت ممتاز در بافت نوساز صفائیه، مناسب ساخت ویلای اختصاصی یا آپارتمان کم‌تراکم با معبر عریض و دسترسی کامل به انشعابات.',
    images: [
      { id: 'img-103-1', url: LAND_IMG, alt: 'زمین مسکونی محصور شده در صفائیه یزد', isPrimary: true },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-3',
    ownerName: 'مالک نمونه ۳',
    ownerPhone: '09130000003',
    ownerPreferredContact: 'both',
    ownerPrivateNotes: 'امکان مذاکره جزئی در جلسه معامله.',
    advisorId: 'adv-hamid',
    isSampleData: true,
    createdAt: '2026-11-14T09:00:00.000Z',
    updatedAt: '2026-11-14T09:00:00.000Z',
    publishedAt: '2026-11-14T10:00:00.000Z',
  },
  {
    id: 'prop-104',
    trackingCode: 'BY-1004',
    slug: 'commercial-shop-modares-120m',
    title: 'مغازه تجاری در بلوار مدرس',
    dealType: 'sale',
    propertyType: 'shop',
    status: 'published',
    featured: true,
    featuredOrder: 4,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۲ یزد',
    neighborhood: 'بلوار مدرس',
    exactAddress: 'بلوار مدرس، نبش خیابان اصلی (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.8692,
    lng: 54.3951,
    priceTotal: 12_000_000_000,
    buildingArea: 120,
    buildYear: 1402,
    floor: 0,
    totalFloors: 4,
    frontage: 8,
    deedType: 'سرقفلی و مالکیت شش‌دانگ',
    amenities: ['commercial_front', 'central_hvac', 'cctv', 'storage'],
    description:
      'واحد تجاری ۱۲۰ متری با ویترین شیشه‌ای تمام‌قد، ارتفاع سقف استاندارد و تابلوخور عالی در محور پرتردد بلوار مدرس؛ مناسب نمایشگاه، کلینیک یا فروشگاه تخصصی.',
    images: [
      { id: 'img-104-1', url: SHOP_IMG, alt: 'مغازه تجاری مدرن در بلوار مدرس یزد', isPrimary: true },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-4',
    ownerName: 'مالک نمونه ۴',
    ownerPhone: '09130000004',
    ownerPreferredContact: 'call',
    ownerPrivateNotes: 'رکورد نمونه برای بخش تجاری.',
    advisorId: 'adv-hamid',
    isSampleData: true,
    createdAt: '2026-11-15T09:00:00.000Z',
    updatedAt: '2026-11-15T09:00:00.000Z',
    publishedAt: '2026-11-15T10:00:00.000Z',
  },
  {
    id: 'prop-105',
    trackingCode: 'BY-1005',
    slug: 'luxury-apartment-safaeieh-230m',
    title: 'آپارتمان لوکس ۲۳۰ متری در صفائیه',
    dealType: 'sale',
    propertyType: 'apartment',
    status: 'published',
    featured: false,
    featuredOrder: 10,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۱ یزد',
    neighborhood: 'صفائیه',
    exactAddress: 'صفائیه، بلوار تیمسار فلاحی (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.8394,
    lng: 54.3792,
    priceTotal: 19_500_000_000,
    buildingArea: 230,
    bedrooms: 3,
    bathrooms: 3,
    buildYear: 1404,
    floor: 5,
    totalFloors: 6,
    parking: 2,
    deedType: 'شش‌دانگ تک‌برگ',
    amenities: ['parking', 'elevator', 'storage', 'balcony', 'smart_home', 'central_hvac', 'gym'],
    description:
      'واحد تک‌واحدی ۲۳۰ متری با تراس قابل چیدمان، دو پارکینگ سندی، لابی مبله و تجهیزات مدرن در یکی از آرام‌ترین خیابان‌های صفائیه یزد.',
    images: [
      { id: 'img-105-1', url: APT_IMG, alt: 'آپارتمان ۲۳۰ متری در صفائیه یزد', isPrimary: true },
      { id: 'img-105-2', url: VILLA_IMG, alt: 'نمای تراس و فضاهای روشن' },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-1',
    ownerName: 'مالک نمونه ۱',
    ownerPhone: '09130000001',
    ownerPreferredContact: 'call',
    ownerPrivateNotes: '',
    advisorId: 'adv-arshia',
    isSampleData: true,
    createdAt: '2026-11-20T09:00:00.000Z',
    updatedAt: '2026-11-20T09:00:00.000Z',
    publishedAt: '2026-11-20T10:00:00.000Z',
  },
  {
    id: 'prop-106',
    trackingCode: 'BY-1006',
    slug: 'rent-apartment-imam-160m',
    title: 'آپارتمان نوساز رهن و اجاره در بلوار امام',
    dealType: 'rent',
    propertyType: 'apartment',
    status: 'published',
    featured: false,
    featuredOrder: 11,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۲ یزد',
    neighborhood: 'بلوار امام',
    exactAddress: 'بلوار امام، محدوده میدان ریاضی (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.8942,
    lng: 54.3675,
    deposit: 600_000_000,
    monthlyRent: 18_000_000,
    buildingArea: 160,
    bedrooms: 3,
    bathrooms: 2,
    buildYear: 1402,
    floor: 2,
    totalFloors: 5,
    parking: 1,
    deedType: 'شش‌دانگ',
    amenities: ['parking', 'elevator', 'storage', 'balcony', 'central_hvac'],
    description:
      'واحد بسیار تمیز و نورگیر با کابینت‌های مدرن، سیستم سرمایش و گرمایش مرکزی و دسترسی سریع به ایستگاه‌های شهری در محدوده بلوار امام.',
    images: [
      { id: 'img-106-1', url: APT_IMG, alt: 'آپارتمان رهن و اجاره در بلوار امام یزد', isPrimary: true },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-2',
    ownerName: 'مالک نمونه ۲',
    ownerPhone: '09130000002',
    ownerPreferredContact: 'call',
    ownerPrivateNotes: 'قابل تبدیل جزئی در مبلغ رهن.',
    advisorId: 'adv-hamid',
    isSampleData: true,
    createdAt: '2026-11-22T09:00:00.000Z',
    updatedAt: '2026-11-22T09:00:00.000Z',
    publishedAt: '2026-11-22T10:00:00.000Z',
  },
  {
    id: 'prop-107',
    trackingCode: 'BY-1007',
    slug: 'full-mortgage-villa-kashani-260m',
    title: 'خانه ویلایی رهن کامل در بلوار کاشانی',
    dealType: 'full_mortgage',
    propertyType: 'house',
    status: 'published',
    featured: false,
    featuredOrder: 12,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۲ یزد',
    neighborhood: 'بلوار کاشانی',
    exactAddress: 'بلوار کاشانی، کوچه سرو (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.8832,
    lng: 54.3498,
    deposit: 1_500_000_000,
    landArea: 300,
    buildingArea: 260,
    bedrooms: 3,
    bathrooms: 2,
    buildYear: 1400,
    parking: 2,
    deedType: 'شش‌دانگ',
    amenities: ['parking', 'garden', 'storage', 'guest_suite'],
    description:
      'خانه ویلایی دلباز با حیاط مشجر، نورگیری دوطرفه و بازسازی کامل؛ آماده تحویل فوری برای سکونت خانواده در محدوده آرام بلوار کاشانی.',
    images: [
      { id: 'img-107-1', url: HERO_IMG, alt: 'خانه ویلایی رهن کامل در بلوار کاشانی یزد', isPrimary: true },
      { id: 'img-107-2', url: VILLA_IMG, alt: 'حیاط و نمای مدرن ملک' },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-3',
    ownerName: 'مالک نمونه ۳',
    ownerPhone: '09130000003',
    ownerPreferredContact: 'whatsapp',
    ownerPrivateNotes: '',
    advisorId: 'adv-arshia',
    isSampleData: true,
    createdAt: '2026-11-25T09:00:00.000Z',
    updatedAt: '2026-11-25T09:00:00.000Z',
    publishedAt: '2026-11-25T10:00:00.000Z',
  },
  {
    id: 'prop-108',
    trackingCode: 'BY-1008',
    slug: 'garden-villa-taft-900m',
    title: 'باغ‌ویلای چهارفصل در تفت',
    dealType: 'sale',
    propertyType: 'garden',
    status: 'published',
    featured: false,
    featuredOrder: 13,
    province: 'یزد',
    city: 'یزد',
    district: 'حومه یزد',
    neighborhood: 'تفت و باغ‌شهر',
    exactAddress: 'محدوده باغ‌شهر تفت (محفوظ نزد دفتر)',
    showExactAddress: false,
    lat: 31.7478,
    lng: 54.2054,
    priceTotal: 15_500_000_000,
    landArea: 900,
    buildingArea: 180,
    bedrooms: 2,
    bathrooms: 2,
    buildYear: 1401,
    parking: 4,
    deedType: 'سند تک‌برگ مشاع با سهمیه آب',
    amenities: ['pool', 'garden', 'water_well', 'parking', 'cctv'],
    description:
      'باغ‌ویلای ۹۰۰ متری با درختان انار و پسته مثمر، بنای ۱۸۰ متری مدرن، استخر آب‌گرم و سهمیه آب قنات در منطقه خوش‌آب‌وهوای تفت.',
    images: [
      { id: 'img-108-1', url: VILLA_IMG, alt: 'باغ‌ویلای چهارفصل در تفت یزد', isPrimary: true },
      { id: 'img-108-2', url: LAND_IMG, alt: 'محوطه و درختان باغ' },
    ],
    privateDocuments: [],
    ownerId: 'own-sample-4',
    ownerName: 'مالک نمونه ۴',
    ownerPhone: '09130000004',
    ownerPreferredContact: 'both',
    ownerPrivateNotes: '',
    advisorId: 'adv-hamid',
    isSampleData: true,
    createdAt: '2026-11-28T09:00:00.000Z',
    updatedAt: '2026-11-28T09:00:00.000Z',
    publishedAt: '2026-11-28T10:00:00.000Z',
  },
];

function createDefaultDatabase(): JsonDatabaseSchema {
  const now = new Date().toISOString();
  return {
    meta: {
      version: 1,
      adminClaimed: false,
      updatedAt: now,
    },
    tables: {
      users: [],
      advisors: SEED_ADVISORS,
      neighborhoods: SEED_NEIGHBORHOODS,
      owners: [
        {
          id: 'own-sample-1',
          fullName: 'مالک نمونه ۱',
          phone: '09130000001',
          preferredContact: 'call',
          notes: 'رکورد مالک نمونه جهت نمایش ساختار پرونده مالکین.',
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'own-sample-2',
          fullName: 'مالک نمونه ۲',
          phone: '09130000002',
          preferredContact: 'whatsapp',
          notes: 'رکورد مالک نمونه.',
          createdAt: now,
          updatedAt: now,
        },
      ],
      properties: SEED_PROPERTIES,
      favorites: [],
      saved_searches: [],
      viewing_requests: [],
      contact_messages: [],
      property_reports: [],
      hero_slides: [
        {
          id: 'slide-1',
          kicker: 'مشاور املاک بام یزد',
          title: 'خرید، فروش و اجاره ملک در یزد',
          subtitle: 'انتخابی مطمئن برای سرمایه‌گذاری و یافتن خانه ایده‌آل در شهر یزد',
          ctaLabel: 'مشاهده آگهی‌ها',
          ctaPath: '/search',
          imageUrl: HERO_IMG,
          active: true,
          order: 1,
        },
        {
          id: 'slide-2',
          kicker: 'گزینش املاک شاخص',
          title: 'ویلاها و آپارتمان‌های برگزیده صفائیه و گلستان',
          subtitle: 'جستجوی دقیق روی نقشه یزد با اطلاعات شفاف و مشاوره مستقیم',
          ctaLabel: 'جستجو روی نقشه',
          ctaPath: '/search?type=villa',
          imageUrl: VILLA_IMG,
          active: true,
          order: 2,
        },
        {
          id: 'slide-3',
          kicker: 'ثبت هوشمند ملک',
          title: 'ملک خود را در چند گام ساده معرفی کنید',
          subtitle: 'بررسی تخصصی، حفظ محرمانگی اطلاعات مالک و نمایش حرفه‌ای آگهی',
          ctaLabel: 'ثبت ملک جدید',
          ctaPath: '/submit',
          imageUrl: APT_IMG,
          active: true,
          order: 3,
        },
      ],
      audit_logs: [],
      user_activities: [],
      virtual_tours: [],
      tour_capture_sessions: [],
      tour_migration_logs: [],
    },
  };
}

let cachedDb: JsonDatabaseSchema | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadDb(): JsonDatabaseSchema {
  const ctx=getCloudContext(); if(ctx) return ctx.db;
  if(cloudMode) throw new Error('database request scope required');
  if (cachedDb) return cachedDb;
  ensureDataDir();
  if (!fs.existsSync(DB_FILE)) {
    cachedDb = createDefaultDatabase();
    saveDb(cachedDb);
    return cachedDb;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as JsonDatabaseSchema;
    if (!parsed?.tables?.properties) {
      cachedDb = createDefaultDatabase();
      saveDb(cachedDb);
      return cachedDb;
    }
    let initialized = false;
    if (!Array.isArray(parsed.tables.virtual_tours)) {
      parsed.tables.virtual_tours = [];
      initialized = true;
    }
    if (!Array.isArray(parsed.tables.tour_capture_sessions)) {
      parsed.tables.tour_capture_sessions = [];
      initialized = true;
    }
    if (!Array.isArray(parsed.tables.tour_migration_logs)) {
      parsed.tables.tour_migration_logs = [];
      initialized = true;
    }
    cachedDb = parsed;
    if (initialized) {
      saveDb(cachedDb);
    }
    return cachedDb;
  } catch {
    cachedDb = createDefaultDatabase();
    saveDb(cachedDb);
    return cachedDb;
  }
}

export function saveDb(db: JsonDatabaseSchema): void {
  const ctx=getCloudContext(); if(ctx){if(!ctx.write) throw new Error('write scope required');db.meta.updatedAt=new Date().toISOString();ctx.db=db;ctx.dirty=true;return;}
  if(cloudMode) throw new Error('database request scope required');
  ensureDataDir();
  db.meta.updatedAt = new Date().toISOString();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
  cachedDb = db;
}

export function appendAuditLog(
  db: JsonDatabaseSchema,
  entry: Omit<AuditLogRecord, 'id' | 'createdAt'>
): void {
  db.tables.audit_logs.unshift({
    ...entry,
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  });
  if (db.tables.audit_logs.length > 500) {
    db.tables.audit_logs.length = 500;
  }
}

export function appendUserActivity(
  db: JsonDatabaseSchema,
  entry: Omit<UserActivityRecord, 'id' | 'createdAt'>
): void {
  db.tables.user_activities.unshift({
    ...entry,
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  });
  if (db.tables.user_activities.length > 1000) {
    db.tables.user_activities.length = 1000;
  }
}

export function generateTrackingCode(prefix: 'BY' | 'VR'): string {
  const num = Math.floor(100000 + Math.random() * 900000);
  return `${prefix}-${num}`;
}

/**
 * Idempotent startup cleanup migration:
 * Removes legacy 3D dollhouse `tour3d` blocks and sample/demo tours (`vt-prop-101`, `vt-prop-102`,
 * or any `isSampleTour: true` record + their disk folders), logging exact deleted IDs & disk paths.
 * Preserves ALL properties, advisors, users, owners, photos, videos, and descriptions.
 */
export function runLegacyTourCleanupMigration(): void {
  const db = loadDb();
  if (!Array.isArray(db.tables.virtual_tours)) db.tables.virtual_tours = [];
  if (!Array.isArray(db.tables.tour_capture_sessions)) db.tables.tour_capture_sessions = [];
  if (!Array.isArray(db.tables.tour_migration_logs)) db.tables.tour_migration_logs = [];

  const clearedPropertyTour3dIds: string[] = [];
  for (const rawProp of db.tables.properties as (PropertyRecord & { tour3d?: unknown })[]) {
    if ('tour3d' in rawProp && rawProp.tour3d !== undefined) {
      delete rawProp.tour3d;
      clearedPropertyTour3dIds.push(rawProp.id);
    }
  }

  const LEGACY_SAMPLE_IDS = new Set(['vt-prop-101', 'vt-prop-102']);
  const removedTourIds: string[] = [];
  const removedDiskPaths: string[] = [];
  const removedPropertyIds = new Set<string>();

  const keptTours = db.tables.virtual_tours.filter((tour) => {
    const legacyFlag = Boolean((tour as VirtualTourRecord & { isSampleTour?: boolean }).isSampleTour);
    const isLegacy = legacyFlag || LEGACY_SAMPLE_IDS.has(tour.id);
    if (isLegacy) {
      removedTourIds.push(tour.id);
      removedPropertyIds.add(tour.propertyId);
      return false;
    }
    return true;
  });

  if (removedTourIds.length > 0) {
    db.tables.virtual_tours = keptTours;
  }

  // Also check if orphaned sample tour directories exist on disk when tour record was already stripped or matched
  for (const samplePropId of ['prop-101', 'prop-102']) {
    const hasHandheldTour = db.tables.virtual_tours.some(
      (t) =>
        t.propertyId === samplePropId &&
        !(t as VirtualTourRecord & { isSampleTour?: boolean }).isSampleTour
    );
    if (!hasHandheldTour && isSafeStorageSegment(samplePropId)) {
      const sampleDir = path.resolve(TOURS_STORAGE_ROOT, samplePropId);
      if (sampleDir.startsWith(TOURS_STORAGE_ROOT + path.sep) && fs.existsSync(sampleDir)) {
        fs.rmSync(sampleDir, { recursive: true, force: true });
        removedDiskPaths.push(path.relative(process.cwd(), sampleDir));
        removedPropertyIds.add(samplePropId);
      }
    }
  }

  for (const propId of removedPropertyIds) {
    if (isSafeStorageSegment(propId)) {
      const dir = path.resolve(TOURS_STORAGE_ROOT, propId);
      if (dir.startsWith(TOURS_STORAGE_ROOT + path.sep) && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
        const rel = path.relative(process.cwd(), dir);
        if (!removedDiskPaths.includes(rel)) {
          removedDiskPaths.push(rel);
        }
      }
    }
  }

  if (removedPropertyIds.size > 0) {
    db.tables.tour_capture_sessions = db.tables.tour_capture_sessions.filter(
      (s) => !removedPropertyIds.has(s.propertyId)
    );
  }

  if (
    clearedPropertyTour3dIds.length > 0 ||
    removedTourIds.length > 0 ||
    removedDiskPaths.length > 0
  ) {
    const migratedAt = new Date().toISOString();
    db.tables.tour_migration_logs.unshift({
      id: `mig-${Date.now().toString(36)}`,
      migratedAt,
      deletedLegacyTourIds: removedTourIds,
      clearedPropertyTour3dIds,
      deletedDiskPaths: removedDiskPaths,
      preservedPropertyCount: db.tables.properties.length,
      preservedUserCount: db.tables.users.length,
      preservedAdvisorCount: db.tables.advisors.length,
      note: 'پاکسازی کامل تورهای نمایشی قدیمی و مدل‌های ۳بعدی قبلی بدون حذف آگهی‌ها، تصاویر و مشاوران.',
    });
    appendAuditLog(db, {
      actorUserId: 'system-migration',
      actorName: 'سیستم مهاجرت بام یزد',
      actorRole: 'super_admin',
      action: 'legacy_tours_cleaned',
      entityType: 'system',
      entityId: 'tour_migration',
      summary: `حذف ${removedTourIds.length} تور نمونه، ${clearedPropertyTour3dIds.length} tour3d و ${removedDiskPaths.length} مسیر دیسک قدیمی`,
    });
    saveDb(db);
  }
}

