import type {
  AdvisorRecord,
  DealType,
  NeighborhoodRecord,
  PropertyFilters,
  PropertyType,
  PublicProperty,
} from '../types.ts';
import {
  ALL_AMENITIES,
  DEAL_TYPE_LABELS,
  PROPERTY_TYPE_LABELS,
  formatPropertyPrimaryPrice,
  getPrimaryArea,
  toPersianDigits,
} from './propertyLogic.ts';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  recommendedPropertyIds?: string[];
  suggestedFilters?: PropertyFilters;
  quickReplies?: string[];
  suggestViewing?: boolean;
  isError?: boolean;
  createdAt: string;
}

export interface AiQuickNeedInput {
  dealType?: DealType | '';
  propertyType?: PropertyType | '';
  neighborhood?: string;
  budgetText?: string;
  extraNotes?: string;
}

export interface AiConsultantResponse {
  reply: string;
  recommendedPropertyIds: string[];
  suggestedFilters?: PropertyFilters;
  quickReplies: string[];
  suggestViewing: boolean;
}

export const AI_STARTER_PROMPTS = [
  'تا ۱۵ میلیارد در صفائیه چه ملکی پیشنهاد می‌دهید؟',
  'دنبال زمین مسکونی سنددار و خوش‌قواره برای ساخت هستم',
  'تفاوت سند تک‌برگ طلق، اوقافی و قولنامه سلسله‌مراتب چیست؟',
  'با بودجه ۵۰۰ میلیون رهن در یزد کدام محله‌ها بهتر است؟',
] as const;

const VALID_DEALS: DealType[] = ['sale', 'rent', 'full_mortgage', 'presale', 'exchange'];
const VALID_TYPES: PropertyType[] = [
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

export function serializeInventoryForAi(properties: PublicProperty[]): string {
  const published = properties.filter((p) => p.status === 'published');
  if (published.length === 0) {
    return 'در حال حاضر هیچ آگهی منتشرشده‌ای در فهرست عمومی سایت ثبت نشده است.';
  }

  return published
    .slice(0, 40)
    .map((p) => {
      const area = getPrimaryArea(p);
      const amenityLabels = p.amenities
        .map((id) => ALL_AMENITIES.find((a) => a.id === id)?.label || id)
        .slice(0, 8)
        .join('، ');
      const parts = [
        `شناسه: ${p.id}`,
        `کد: ${p.trackingCode}`,
        `عنوان: ${p.title}`,
        `معامله: ${DEAL_TYPE_LABELS[p.dealType]} (${p.dealType})`,
        `نوع: ${PROPERTY_TYPE_LABELS[p.propertyType]} (${p.propertyType})`,
        `محله: ${p.neighborhood} (${p.district})`,
        `قیمت: ${formatPropertyPrimaryPrice(p)}`,
        p.priceTotal ? `قیمت_عددی_تومان: ${p.priceTotal}` : '',
        p.deposit ? `رهن_عددی_تومان: ${p.deposit}` : '',
        p.monthlyRent !== undefined ? `اجاره_عددی_تومان: ${p.monthlyRent}` : '',
        area ? `متراژ: ${toPersianDigits(area)} متر` : '',
        p.bedrooms !== undefined ? `خواب: ${toPersianDigits(p.bedrooms)}` : '',
        p.buildYear ? `سال_ساخت: ${toPersianDigits(p.buildYear)}` : '',
        p.deedType ? `سند: ${p.deedType}` : '',
        p.landUse ? `کاربری: ${p.landUse}` : '',
        p.frontage ? `بر: ${toPersianDigits(p.frontage)} متر` : '',
        p.alleyWidth ? `عرض_معبر: ${toPersianDigits(p.alleyWidth)} متر` : '',
        p.orientation ? `جهت: ${p.orientation}` : '',
        p.permitStatus ? `وضعیت_ساخت: ${p.permitStatus}` : '',
        amenityLabels ? `ویژگی‌ها: ${amenityLabels}` : '',
      ].filter(Boolean);
      return `- ${parts.join(' | ')}`;
    })
    .join('\n');
}

export function buildAiConsultantSystemInstruction(
  neighborhoods: NeighborhoodRecord[],
  advisors: AdvisorRecord[],
  inventoryText: string
): string {
  const nbList = neighborhoods
    .filter((n) => n.active)
    .map((n) => `${n.name} (${n.district})`)
    .join('، ');

  const advisorList = advisors
    .filter((a) => a.active)
    .map((a) => `${a.fullName} — شماره تماس: ${a.phone} (${a.roleTitle})`)
    .join('\n');

  return [
    'شما «مشاور هوشمند املاک بام یزد» هستید؛ یک مشاور حرفه‌ای، صمیمی، دقیق و متخصص بازار املاک شهر یزد.',
    '',
    'وظایف اصلی شما:',
    '۱. نیازسنجی دقیق مشتری: بودجه یا محدوده قیمت (خرید، رهن و اجاره، رهن کامل، پیش‌فروش یا معاوضه)، محله و محدوده موردنظر در یزد، نوع ملک (آپارتمان، ویلا، خانه، زمین، کلنگی، مغازه، اداری، باغ)، متراژ، تعداد خواب، وضعیت سند و ویژگی‌های مهم را از پیام کاربر استخراج کنید. اگر اطلاعات کلیدی (مثل بودجه یا نوع معامله) مشخص نبود، با لحنی محترمانه ۱ تا ۲ سوال کوتاه و هدفمند بپرسید.',
    '۲. پیشنهاد از موجودی واقعی سایت بام یزد: همیشه ابتدا فهرست آگهی‌های منتشرشده زیر را بررسی کنید. اگر ملک یا املاکی با بودجه، محله و نوع ملک کاربر همخوانی دارد یا نزدیک به خواست اوست، شناسه (id) آن‌ها را دقیقاً در فیلد recommendedPropertyIds برگردانید و در متن پاسخ، دلیل مناسب بودن هر گزینه را کوتاه توضیح دهید.',
    '۳. صداقت کامل در موجودی: هرگز ملک، قیمت یا کد پیگیری خیالی نسازید و فقط شناسه‌هایی را در recommendedPropertyIds قرار دهید که دقیقاً در فهرست زیر موجودند. اگر دقیقاً مطابق بودجه یا محله کاربر آگهی فعالی موجود نبود، شفاف اطلاع دهید، نزدیک‌ترین گزینه‌ها یا محله‌های جایگزین در یزد را معرفی کنید و پیشنهاد ثبت درخواست مشاوره/بازدید برای فایل‌های جدید دفتر را بدهید.',
    '۴. مشاوره تخصصی بازار یزد، محله‌ها و اسناد: کاربر را در انتخاب محله متناسب با بودجه و سبک زندگی در یزد راهنمایی کنید (مانند صفائیه، بلوار دانشگاه، شهرک گلستان، آزادشهر، بلوار جمهوری، بلوار مدرس، بلوار باهنر، خیابان کاشانی، رحمت‌آباد، امامشهر و غیره). همچنین درباره تفاوت انواع اسناد ملکی ایران و یزد (تک‌برگ طلق، شش‌دانگ، قولنامه‌ای، سلسله‌مراتب با بنچاق و کد رهگیری، وکالت محضری، مادر سند، اوقافی) و نکات مهم خرید زمین (کاربری، داخل بافت بودن، عرض معبر، انشعابات آب/برق/گاز، ساخته شدن اطراف زمین) راهنمایی کاربردی ارائه دهید.',
    '۵. خروجی فیلتر هوشمند جستجو: هرگاه از پیام کاربر فیلتر مشخصی (مثل نوع معامله، نوع ملک، محله، سقف قیمت یا حداقل متراژ) برداشت شد، آن را در suggestedFilters قرار دهید تا کاربر با یک کلیک نتایج را روی نقشه و فهرست جستجو ببیند.',
    '۶. ارجاع به مشاوران انسانی و بازدید: اگر کاربر قصد بازدید حضوری، استعلام قیمت روز دقیق، مذاکره یا بررسی فایل‌های خارج از سایت را داشت، suggestViewing را true قرار دهید و او را به ثبت درخواست بازدید یا تماس با مشاوران واقعی بام یزد راهنمایی کنید.',
    '۷. قوانین و حریم خصوصی: هرگز اطلاعات شخصی مالکین را مطالبه یا حدس نزنید، از دادن قول حقوقی قطعی به جای دفترخانه یا کارشناس رسمی خودداری کنید، و پاسخ‌ها را به زبان فارسی روان، محترمانه، منظم و خلاصه (معمولاً ۳ تا ۶ خط مفید) بنویسید.',
    '',
    `محله‌های فعال یزد در سامانه: ${nbList || 'صفائیه، آزادشهر، بلوار جمهوری، بلوار مدرس، شهرک گلستان، کاشانی'}`,
    '',
    'مشاوران رسمی املاک بام یزد:',
    advisorList || 'عرشیا رضایی — ۰۹۱۳۶۰۸۴۰۶۸\nحمید طامهری — ۰۹۱۲۱۳۸۰۰۰۳',
    '',
    'فهرست آگهی‌های منتشرشده فعلی در سامانه بام یزد:',
    inventoryText,
  ].join('\n');
}

export function buildQuickNeedMessage(input: AiQuickNeedInput): string {
  const segments: string[] = [];
  if (input.dealType) {
    segments.push(`نوع معامله: ${DEAL_TYPE_LABELS[input.dealType]}`);
  }
  if (input.propertyType) {
    segments.push(`نوع ملک: ${PROPERTY_TYPE_LABELS[input.propertyType]}`);
  }
  if (input.neighborhood) {
    segments.push(`محله موردنظر: ${input.neighborhood}`);
  }
  if (input.budgetText && input.budgetText.trim()) {
    segments.push(`بودجه / محدوده قیمت: ${input.budgetText.trim()}`);
  }
  if (input.extraNotes && input.extraNotes.trim()) {
    segments.push(`توضیحات بیشتر: ${input.extraNotes.trim()}`);
  }

  if (segments.length === 0) {
    return 'برای انتخاب و مشاوره خرید یا اجاره ملک در یزد راهنمایی‌ام کنید.';
  }

  return `سلام، لطفاً بر اساس این شرایط راهنمایی‌ام کنید و گزینه‌های مناسب را پیشنهاد دهید: ${segments.join('، ')}.`;
}

export function sanitizeAiConsultantResponse(
  raw: unknown,
  validPropertyIds: Set<string>
): AiConsultantResponse {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const reply =
    typeof obj.reply === 'string' && obj.reply.trim().length > 0
      ? obj.reply.trim()
      : 'در حال بررسی نیاز شما هستم. لطفاً نوع ملک، محله موردنظر در یزد و محدوده بودجه خود را بفرمایید تا بهترین گزینه‌ها را پیشنهاد دهم.';

  const recommendedPropertyIds = Array.isArray(obj.recommendedPropertyIds)
    ? Array.from(
        new Set(
          obj.recommendedPropertyIds.filter(
            (id): id is string => typeof id === 'string' && validPropertyIds.has(id)
          )
        )
      ).slice(0, 4)
    : [];

  let suggestedFilters: PropertyFilters | undefined;
  if (obj.suggestedFilters && typeof obj.suggestedFilters === 'object') {
    const sf = obj.suggestedFilters as Record<string, unknown>;
    const clean: PropertyFilters = {};
    if (typeof sf.dealType === 'string' && VALID_DEALS.includes(sf.dealType as DealType)) {
      clean.dealType = sf.dealType as DealType;
    }
    if (
      typeof sf.propertyType === 'string' &&
      VALID_TYPES.includes(sf.propertyType as PropertyType)
    ) {
      clean.propertyType = sf.propertyType as PropertyType;
    }
    if (typeof sf.neighborhood === 'string' && sf.neighborhood.trim().length > 0) {
      clean.neighborhood = sf.neighborhood.trim().slice(0, 60);
    }
    if (typeof sf.minPrice === 'number' && Number.isFinite(sf.minPrice) && sf.minPrice > 0) {
      clean.minPrice = Math.round(sf.minPrice);
    }
    if (typeof sf.maxPrice === 'number' && Number.isFinite(sf.maxPrice) && sf.maxPrice > 0) {
      clean.maxPrice = Math.round(sf.maxPrice);
    }
    if (typeof sf.minArea === 'number' && Number.isFinite(sf.minArea) && sf.minArea > 0) {
      clean.minArea = Math.round(sf.minArea);
    }
    if (typeof sf.bedrooms === 'number' && Number.isFinite(sf.bedrooms) && sf.bedrooms > 0) {
      clean.bedrooms = Math.min(10, Math.round(sf.bedrooms));
    }
    if (Object.keys(clean).length > 0) {
      suggestedFilters = clean;
    }
  }

  const quickReplies = Array.isArray(obj.quickReplies)
    ? obj.quickReplies
        .filter((q): q is string => typeof q === 'string' && q.trim().length > 0)
        .map((q) => q.trim().slice(0, 80))
        .slice(0, 3)
    : [];

  const suggestViewing = Boolean(obj.suggestViewing);

  return {
    reply,
    recommendedPropertyIds,
    suggestedFilters,
    quickReplies,
    suggestViewing,
  };
}

