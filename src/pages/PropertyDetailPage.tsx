import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bath,
  BedDouble,
  Building2,
  Calendar,
  Car,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  Crown,
  DoorOpen,
  Droplets,
  Expand,
  FileText,
  Flag,
  Flame,
  GitCompareArrows,
  Heart,
  Home,
  Images,
  Layers,
  MapPin,
  Maximize2,
  MessageSquare,
  Package,
  Phone,
  Play,
  Ruler,
  Share2,
  ShieldCheck,
  Sparkles,
  Trees,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import { PropertyCard } from '../components/PropertyCard';
import { EmptyState } from '../components/ToastHost';
import { YazdMap } from '../components/YazdMap';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import type { PublicProperty } from '../types';
import {
  ALL_AMENITIES,
  BRAND_ADVISORS_PUBLIC,
  DEAL_TYPE_LABELS,
  PROPERTY_TYPE_LABELS,
  calculatePricePerSqm,
  formatNumberFa,
  formatPropertyPrimaryPrice,
  formatTomanCompact,
  toPersianDigits,
} from '../utils/propertyLogic';

const VirtualTourViewerModal = lazy(() =>
  import('../tour360/VirtualTourViewerModal').then((m) => ({ default: m.VirtualTourViewerModal }))
);

function getAmenityIcon(id: string) {
  switch (id) {
    case 'pool':
      return Waves;
    case 'elevator':
      return ArrowUpDown;
    case 'garden':
    case 'yard':
    case 'roof_garden':
      return Trees;
    case 'smart_home':
    case 'lobby':
      return Home;
    case 'storage':
      return Package;
    case 'parking':
      return Car;
    case 'water_near':
    case 'water_well':
      return Droplets;
    case 'electricity_near':
      return Zap;
    case 'gas_near':
      return Flame;
    case 'security':
      return ShieldCheck;
    default:
      return Check;
  }
}

export function PropertyDetailPage({ idOrSlug }: { idOrSlug: string }) {
  const {
    navigate,
    properties,
    favoriteIds,
    toggleFavorite,
    compareIds,
    toggleCompare,
    openViewingModal,
    openAdvisorModal,
    openAiConsultant,
    notify,
  } = useApp();

  const [property, setProperty] = useState<PublicProperty | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [virtualTourOpen, setVirtualTourOpen] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('اطلاعات یا قیمت نادرست');
  const [reportDetails, setReportDetails] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setActiveImageIdx(0);
    setVirtualTourOpen(false);
    setDescExpanded(false);

    api
      .getProperty(idOrSlug)
      .then((res) => {
        if (active) setProperty(res.property);
      })
      .catch((err) => {
        if (active) {
          setProperty(null);
          setError(err instanceof Error ? err.message : 'ملک موردنظر یافت نشد.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [idOrSlug]);

  useEffect(() => {
    if (!lightboxOpen || !property) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxOpen(false);
      if (e.key === 'ArrowRight' && property.images.length > 1) {
        setActiveImageIdx((i) => (i - 1 + property.images.length) % property.images.length);
      }
      if (e.key === 'ArrowLeft' && property.images.length > 1) {
        setActiveImageIdx((i) => (i + 1) % property.images.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxOpen, property]);

  const similarProperties = useMemo(() => {
    if (!property) return [];
    return properties
      .filter((p) => p.id !== property.id)
      .sort((a, b) => {
        const score = (x: PublicProperty) =>
          (x.dealType === property.dealType ? 3 : 0) +
          (x.propertyType === property.propertyType ? 2 : 0) +
          (x.neighborhood === property.neighborhood ? 2 : 0);
        return score(b) - score(a);
      })
      .slice(0, 4);
  }, [properties, property]);

  if (loading) {
    return (
      <main className="pb-16">
        <YazdPageHero
          mode="subpage"
          leftAction="back"
          rightAction="favorites"
          title="جزئیات ملک"
          breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'املاک', href: '/search' }, { label: 'جزئیات ملک' }]}
          showBack
          backFallback="/search"
        />
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 -mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
            <div className="lg:col-span-8 h-[420px] rounded-[24px] bg-[#F4F4F2]" />
            <div className="lg:col-span-4 h-[340px] rounded-[24px] bg-[#F4F4F2]" />
          </div>
        </div>
      </main>
    );
  }

  if (error || !property) {
    return (
      <main className="pb-16">
        <YazdPageHero
          mode="subpage"
          leftAction="back"
          rightAction="favorites"
          title="جزئیات ملک"
          breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'املاک', href: '/search' }]}
          showBack
          backFallback="/search"
        />
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4">
          <EmptyState
            title="آگهی در دسترس نیست"
            description={error || 'این ملک حذف شده یا هنوز منتشر نشده است.'}
            actionLabel="بازگشت به فهرست املاک"
            onAction={() => navigate('/search')}
          />
        </div>
      </main>
    );
  }

  const images = property.images;
  const activeImg = images[activeImageIdx] || images[0];
  const isFav = favoriteIds.includes(property.id);
  const isCompared = compareIds.includes(property.id);
  const pricePerSqm = calculatePricePerSqm(property);
  const advisor = property.advisor || BRAND_ADVISORS_PUBLIC[0];
  const hasVirtualTour = Boolean(property.hasVirtualTour);

  // Top 5 Architectural Spec Tiles (Matches Screenshot 2 exact 5-tile strip!)
  const primarySpecTiles = [
    property.landArea
      ? { label: 'متراژ زمین', value: `${formatNumberFa(property.landArea)} متر`, icon: Maximize2 }
      : null,
    property.buildingArea
      ? { label: 'متراژ بنا', value: `${formatNumberFa(property.buildingArea)} متر`, icon: Building2 }
      : null,
    property.bedrooms !== undefined && property.bedrooms > 0
      ? { label: 'تعداد اتاق', value: toPersianDigits(property.bedrooms), icon: BedDouble }
      : null,
    property.parking !== undefined && property.parking > 0
      ? { label: 'پارکینگ', value: toPersianDigits(property.parking), icon: Car }
      : null,
    property.buildYear
      ? { label: 'سال ساخت', value: toPersianDigits(property.buildYear), icon: Calendar }
      : null,
    property.deedType ? { label: 'نوع سند', value: property.deedType, icon: FileText } : null,
    property.frontage ? { label: 'عرض بر', value: `${toPersianDigits(property.frontage)} متر`, icon: Ruler } : null,
    property.alleyWidth
      ? { label: 'عرض معبر', value: `${toPersianDigits(property.alleyWidth)} متر`, icon: Ruler }
      : null,
    property.floor !== undefined
      ? {
          label: 'طبقه',
          value: property.totalFloors
            ? `${toPersianDigits(property.floor)} از ${toPersianDigits(property.totalFloors)}`
            : toPersianDigits(property.floor),
          icon: Layers,
        }
      : null,
    property.bathrooms ? { label: 'سرویس', value: toPersianDigits(property.bathrooms), icon: Bath } : null,
    property.landUse ? { label: 'کاربری', value: property.landUse, icon: Building2 } : null,
    property.orientation ? { label: 'جهت ملک', value: property.orientation, icon: Compass } : null,
    property.permitStatus ? { label: 'وضعیت ساخت', value: property.permitStatus, icon: FileText } : null,
  ].filter(Boolean) as { label: string; value: string; icon: typeof Maximize2 }[];

  const topFiveTiles = primarySpecTiles.slice(0, 5);
  const extraSpecs = primarySpecTiles.slice(5);
  const availableAmenities = ALL_AMENITIES.filter((a) => property.amenities.includes(a.id));

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      notify('لینک اختصاصی این ملک کپی شد.', 'success');
    } catch {
      notify('لینک آگهی آماده اشتراک‌گذاری است.', 'info');
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.reportProperty(property.id, { reason: reportReason, details: reportDetails });
      notify('گزارش شما برای بررسی تیم مدیریت بام یزد ثبت شد.', 'success');
      setReportOpen(false);
      setReportDetails('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'ثبت گزارش ناموفق بود.', 'error');
    }
  };

  return (
    <main className="pb-24 lg:pb-12">
      {/* 1. Sunlit Yazd Windcatcher Header with Breadcrumb (Matches Screenshot 2) */}
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="favorites"
        showBack
        backFallback="/search"
        title="جزئیات ملک"
        breadcrumb={[
          { label: 'خانه', href: '/' },
          { label: 'املاک', href: '/search' },
          { label: 'جزئیات ملک' },
        ]}
      />

      {/* Main Content Container */}
      <div className="relative z-10 max-w-[1320px] mx-auto px-4 sm:px-6 pt-5 sm:pt-7 space-y-5 sm:space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
          {/* LEFT / MAIN COLUMN (8 cols on desktop) */}
          <div className="lg:col-span-8 space-y-4 sm:space-y-5">
            {/* 2. Hero Media Gallery & 360° Virtual Walkthrough Trigger */}
            <section aria-label="تصاویر و بازدید مجازی ۳۶۰ درجه ملک" className="space-y-2.5 sm:space-y-3">
                <div className="relative rounded-2xl sm:rounded-[24px] overflow-hidden bg-[#F4F4F2] aspect-[16/10] shadow-[0_14px_34px_-12px_rgba(44,33,24,0.28)] border border-white/60">
                  {activeImg ? (
                    <img
                      src={activeImg.url}
                      alt={activeImg.alt || property.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-[#71717A]">
                      <Building2 className="w-12 h-12 text-[#9A7B3E]" />
                      <span className="text-sm mt-2">تصویری برای این ملک ثبت نشده است</span>
                    </div>
                  )}

                  {/* Top-Right Status Badge */}
                  <div className="absolute top-3.5 right-3.5 z-10 flex items-center gap-2">
                    {property.featured ? (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#18181B]/90 text-white text-xs font-semibold backdrop-blur-sm">
                        <Crown className="w-3.5 h-3.5 text-white" />
                        <span>ویژه</span>
                      </span>
                    ) : (
                      <span className="px-3 py-1 rounded-md bg-[#18181B]/80 backdrop-blur-sm text-white text-xs font-medium">
                        {PROPERTY_TYPE_LABELS[property.propertyType]}
                      </span>
                    )}

                    {hasVirtualTour && (
                      <button
                        type="button"
                        onClick={() => setVirtualTourOpen(true)}
                        data-testid="open-virtual-tour-hero-btn"
                        className="btn-accent h-7 px-3 text-xs rounded-md"
                      >
                        <DoorOpen className="w-3.5 h-3.5" />
                        <span>بازدید مجازی ۳۶۰°</span>
                      </button>
                    )}
                  </div>

                  {/* Top-Left Glass Heart & Share Circle Buttons (Matches Screenshot 2!) */}
                  <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleFavorite(property.id)}
                      aria-label={isFav ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}
                      className="w-9 h-9 rounded-full bg-[#18181B]/52 hover:bg-[#18181B]/80 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
                    >
                      <Heart className={`w-4 h-4 ${isFav ? 'fill-white text-white' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={handleShare}
                      aria-label="اشتراک‌گذاری لینک ملک"
                      className="w-9 h-9 rounded-full bg-[#18181B]/52 hover:bg-[#18181B]/80 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
                    >
                      <Share2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Prev / Next Gallery Arrows */}
                  {images.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setActiveImageIdx((i) => (i - 1 + images.length) % images.length)
                        }
                        aria-label="تصویر قبلی"
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#18181B]/42 hover:bg-[#18181B]/72 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveImageIdx((i) => (i + 1) % images.length)}
                        aria-label="تصویر بعدی"
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#18181B]/42 hover:bg-[#18181B]/72 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                    </>
                  )}

                  {/* Bottom Counter Pill (1 / N) + Fullscreen Button */}
                  {activeImg && (
                    <div className="absolute bottom-3 right-3 z-10 flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#18181B]/68 text-white text-xs font-semibold tabular-nums backdrop-blur-xs border border-white/15">
                        <Images className="w-3.5 h-3.5 text-[#FFFFFF]" />
                        <span>
                          {toPersianDigits(activeImageIdx + 1)} / {toPersianDigits(images.length)}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        aria-label="نمایش تمام‌صفحه گالری"
                        className="w-8 h-8 rounded-full bg-[#18181B]/68 hover:bg-[#18181B] text-white border border-white/15 flex items-center justify-center backdrop-blur-xs"
                      >
                        <Expand className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>

              {/* Rounded Horizontal Thumbnail Strip (Matches Screenshot 2 — includes 360° Tour tile!) */}
              {(images.length > 1 || hasVirtualTour) && (
                <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
                  {hasVirtualTour && (
                    <button
                      type="button"
                      onClick={() => setVirtualTourOpen(true)}
                      data-testid="open-virtual-tour-thumb-btn"
                      aria-label="ورود به بازدید مجازی ۳۶۰ درجه از درب ورودی"
                      className="relative shrink-0 w-[78px] h-[54px] sm:w-[96px] sm:h-[64px] rounded-[14px] overflow-hidden border-2 border-[#18181B] hover:border-[#9A7B3E] transition-all"
                    >
                      {images[0] ? (
                        <img
                          src={images[0].url}
                          alt="تور ۳۶۰ درجه خانه"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover brightness-75"
                        />
                      ) : (
                        <div className="w-full h-full bg-[#18181B]" />
                      )}
                      <span className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-[#18181B]/48 text-white">
                        <span className="w-6 h-6 rounded-full bg-white text-[#18181B] flex items-center justify-center shadow">
                          <Play className="w-3 h-3 fill-[#18181B] text-[#18181B] mr-0.5" />
                        </span>
                        <span className="text-[9px] font-bold text-white leading-none">
                          تور ۳۶۰°
                        </span>
                      </span>
                    </button>
                  )}

                  {images.map((img, idx) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => setActiveImageIdx(idx)}
                      aria-label={`انتخاب تصویر ${toPersianDigits(idx + 1)}`}
                      className={`relative shrink-0 w-[78px] h-[54px] sm:w-[96px] sm:h-[64px] rounded-[14px] overflow-hidden border-2 transition-all ${
                        idx === activeImageIdx
                          ? 'border-[#18181B] ring-2 ring-[#9A7B3E]/40'
                          : 'border-transparent opacity-80 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={img.url}
                        alt={img.alt}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 3. Title + Gold House Emblem + Tracking/Highlight Pill (Matches Screenshot 2!) */}
            <section className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-xl bg-[#F4F4F2] border border-[#E5E5E0] flex items-center justify-center shrink-0">
                  <Home className="w-5 h-5 sm:w-6 sm:h-6 text-[#18181B]" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[18px] sm:text-[24px] font-extrabold text-[#18181B] leading-snug">
                    {property.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#71717A] flex items-center gap-1 mt-0.5 truncate">
                    <MapPin className="w-3.5 h-3.5 text-[#71717A] shrink-0" />
                    <span className="truncate">
                      {property.neighborhood}، {property.city}
                      {property.deedType ? ` · ${property.deedType}` : ''}
                    </span>
                  </p>
                </div>
              </div>

              <div className="inline-flex items-center px-3 py-1.5 rounded-lg bg-[#F4F4F2] text-xs font-semibold text-[#52525B] shrink-0 tabular-nums">
                <span>کد {property.trackingCode}</span>
              </div>
            </section>

            {/* 4. Airy Champagne-Porcelain Price Ribbon */}
            <section
              aria-label="قیمت ملک"
              className="price-ribbon-gold rounded-2xl px-5 sm:px-6 py-4 flex items-center justify-between gap-4"
            >
              <div className="flex flex-col gap-0.5">
                <span className="text-xs font-bold text-[#7D622D]">
                  {property.dealType === 'rent' ? 'شرایط رهن و اجاره' : 'قیمت پیشنهادی'}
                </span>
                {pricePerSqm && (
                  <span className="text-[11px] font-medium text-[#71717A] tabular-nums">
                    متری {formatTomanCompact(pricePerSqm)}
                  </span>
                )}
              </div>

              <div className="text-[18px] sm:text-[24px] font-bold text-[#18181B] tabular-nums">
                {formatPropertyPrimaryPrice(property)}
              </div>
            </section>

            {/* 5. Architectural Key Specs Grid (3-col mobile so labels never crush, 5-col desktop) */}
            {topFiveTiles.length > 0 && (
              <section aria-label="مشخصات کلیدی ملک">
                <div className="grid grid-cols-6 sm:grid-cols-5 gap-2 sm:gap-3">
                  {topFiveTiles.map((spec, idx) => {
                    const Icon = spec.icon;
                    const mobileSpan = idx < 3 ? 'col-span-2' : 'col-span-3';
                    return (
                      <div
                        key={spec.label}
                        className={`${mobileSpan} sm:col-span-1 porcelain-tile rounded-2xl py-3 sm:py-3.5 px-2 flex flex-col items-center justify-center text-center gap-1`}
                      >
                        <Icon
                          className="w-4 h-4 sm:w-5 sm:h-5 text-[#9A7B3E] shrink-0"
                          strokeWidth={1.8}
                        />
                        <span className="text-[11px] text-[#71717A] leading-tight line-clamp-1">
                          {spec.label}
                        </span>
                        <span className="text-[12.5px] sm:text-[13.5px] font-semibold text-[#18181B] tabular-nums leading-tight text-center">
                          {spec.value.replace('شش‌دانگ تک‌برگ', 'شش‌دانگ')}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Extra technical specs if more than 5 (e.g. سند، عرض بر، کاربری، طبقه) */}
                {extraSpecs.length > 0 && (
                  <div className="mt-3 card-luxury p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {extraSpecs.map((spec) => {
                      const Icon = spec.icon;
                      return (
                        <div key={spec.label} className="flex items-center gap-2 min-w-0">
                          <Icon className="w-4 h-4 text-[#9A7B3E] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-[10px] text-[#71717A]">{spec.label}</div>
                            <div className="text-xs font-bold text-[#18181B] truncate tabular-nums">
                              {spec.value}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}

            {/* 6. "ویژگی‌های ملک" Porcelain Card with Rounded Icon Tiles (Matches Screenshot 2!) */}
            <section aria-label="ویژگی‌های ملک" className="card-luxury p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#9A7B3E]" />
                <h2 className="text-[15px] sm:text-[16px] font-bold text-[#18181B]">ویژگی‌های ملک</h2>
              </div>

              {availableAmenities.length === 0 ? (
                <p className="text-xs text-[#71717A]">ویژگی تکمیلی برای این ملک ثبت نشده است.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 sm:gap-2.5">
                  {availableAmenities.map((am) => {
                    const Icon = getAmenityIcon(am.id);
                    return (
                      <div
                        key={am.id}
                        className="rounded-2xl bg-[#F7F7F5] border border-[#ECECE9] py-3 px-2.5 flex flex-col items-center justify-center text-center gap-1.5"
                      >
                        <Icon className="w-5 h-5 text-[#9A7B3E]" strokeWidth={1.75} />
                        <span className="text-[12px] font-medium text-[#18181B] leading-snug line-clamp-2">
                          {am.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 7. Description & Swap Conditions */}
            <section className="card-luxury p-4 sm:p-5 space-y-3">
              <h2 className="text-[15px] sm:text-[16px] font-bold text-[#18181B]">توضیحات کارشناسی ملک</h2>
              <p
                className={`text-sm text-[#3F3F46] leading-8 whitespace-pre-line ${
                  descExpanded ? '' : 'line-clamp-5'
                }`}
              >
                {property.description || 'توضیحات تکمیلی برای این ملک ثبت نشده است.'}
              </p>
              {property.swapConditions && (
                <div className="pt-3 border-t border-[#F4F4F2] text-xs text-[#52525B]">
                  <span className="font-extrabold text-[#18181B]">شرایط معاوضه: </span>
                  {property.swapConditions}
                </div>
              )}
              {property.description && property.description.length > 220 && (
                <button
                  type="button"
                  onClick={() => setDescExpanded((v) => !v)}
                  className="text-xs font-extrabold text-[#18181B] hover:underline"
                >
                  {descExpanded ? 'نمایش کمتر' : 'مشاهده کامل توضیحات'}
                </button>
              )}
            </section>

            {/* 8. Approximate Map */}
            <section className="card-luxury p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-[#18181B]">
                  موقعیت تقریبی ملک در یزد
                </h2>
                <p className="text-xs text-[#71717A] mt-0.5">
                  محدوده {property.neighborhood} · نشانی دقیق هنگام هماهنگی بازدید توسط مشاور ارائه می‌شود.
                </p>
              </div>
              <YazdMap
                singlePin={{
                  lat: property.lat,
                  lng: property.lng,
                  label: `${property.neighborhood}، یزد`,
                }}
                heightClass="h-[260px]"
              />
            </section>
          </div>

          {/* RIGHT / STICKY SIDEBAR (Desktop 4 cols) */}
          <aside className="lg:col-span-4 lg:sticky lg:top-[116px] space-y-4">
            <div className="card-luxury overflow-hidden">
              <div className="bg-[#F7F7F5] text-[#18181B] p-5 sm:p-6 space-y-1.5 border-b border-[#E5E5E0]">
                <div className="text-xs text-[#7D622D] font-bold">
                  {DEAL_TYPE_LABELS[property.dealType]} · {PROPERTY_TYPE_LABELS[property.propertyType]}
                </div>
                <div className="text-[24px] font-bold text-[#18181B] tabular-nums leading-snug">
                  {formatPropertyPrimaryPrice(property)}
                </div>
                {pricePerSqm && (
                  <div className="text-xs text-[#52525B] font-medium tabular-nums">
                    هر متر مربع: {formatTomanCompact(pricePerSqm)}
                  </div>
                )}
                {property.dealType === 'rent' && property.deposit && property.monthlyRent !== undefined && (
                  <div className="text-xs text-[#52525B] pt-1 space-y-0.5 tabular-nums">
                    <div>ودیعه (رهن): {formatTomanCompact(property.deposit)}</div>
                    <div>اجاره ماهانه: {formatTomanCompact(property.monthlyRent)}</div>
                  </div>
                )}
              </div>

              <div className="p-4 sm:p-5 space-y-2.5">
                <button
                  type="button"
                  onClick={() => openAdvisorModal(advisor, { property })}
                  className="btn-primary w-full h-11 text-sm"
                >
                  <Phone className="w-4 h-4" />
                  <span>تماس با {advisor.fullName}</span>
                </button>

                <button
                  type="button"
                  onClick={() => openViewingModal({ property, advisorId: advisor.id })}
                  className="btn-secondary w-full h-11 text-sm"
                >
                  <Calendar className="w-4 h-4 text-[#9A7B3E]" />
                  <span>درخواست بازدید</span>
                </button>

                {hasVirtualTour && (
                  <button
                    type="button"
                    onClick={() => setVirtualTourOpen(true)}
                    data-testid="open-virtual-tour-sidebar-btn"
                    className="btn-accent w-full h-11 text-xs sm:text-sm"
                  >
                    <DoorOpen className="w-4 h-4" />
                    <span>
                      بازدید مجازی ۳۶۰°
                      {property.virtualTourSceneCount
                        ? ` (${toPersianDigits(property.virtualTourSceneCount)} فضا)`
                        : ''}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={openAiConsultant}
                  className="btn-secondary w-full h-10 text-xs sm:text-sm"
                >
                  <Sparkles className="w-4 h-4 text-[#9A7B3E]" />
                  <span>پرسش از مشاور هوشمند درباره این ملک</span>
                </button>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#F4F4F2]">
                  <button
                    type="button"
                    onClick={() => toggleCompare(property.id)}
                    className={`h-9 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
                      isCompared
                        ? 'bg-[#F4F4F2] text-[#18181B] border-[#9A7B3E] font-bold'
                        : 'bg-white border-[#E4E4E0] text-[#52525B] hover:border-[#9A7B3E]'
                    }`}
                  >
                    <GitCompareArrows className="w-3.5 h-3.5" />
                    <span>مقایسه</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShare}
                    className="h-9 rounded-full border border-[#E5E5E0] bg-white hover:border-[#9A7B3E] text-xs font-semibold text-[#52525B] flex items-center justify-center gap-1"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>اشتراک</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportOpen(true)}
                    className="h-9 rounded-full border border-[#E5E5E0] bg-white hover:border-[#9A7B3E] text-xs font-semibold text-[#52525B] flex items-center justify-center gap-1"
                  >
                    <Flag className="w-3.5 h-3.5" />
                    <span>گزارش</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Clickable Assigned Advisor Card */}
            <button
              type="button"
              onClick={() => openAdvisorModal(advisor, { property })}
              className="card-luxury card-luxury-hover w-full p-5 text-right space-y-3 group"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#71717A]">مشاور مسئول این فایل</span>
                <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#18181B]">
                  <span>مشاهده شماره</span>
                  <ArrowLeft className="w-3.5 h-3.5 transition-transform group-hover:-translate-x-0.5" />
                </span>
              </div>
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-xl bg-[#F4F4F2] border border-[#D4D4CE] text-[#18181B] flex items-center justify-center text-base font-bold shrink-0">
                  {advisor.fullName.slice(0, 1)}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-[#18181B]">{advisor.fullName}</div>
                  <div className="text-xs text-[#71717A] mt-0.5 line-clamp-1">{advisor.roleTitle}</div>
                  <div className="text-xs font-bold text-[#7D622D] mt-1 tabular-nums" dir="ltr">
                    {toPersianDigits(advisor.phone)}
                  </div>
                </div>
              </div>
            </button>
          </aside>
        </div>

        {/* Similar Properties — Peek Carousel on Mobile, Grid on Desktop */}
        {similarProperties.length > 0 && (
          <section aria-labelledby="similar-heading" className="space-y-3.5 sm:space-y-4 pt-2 sm:pt-3">
            <h2 id="similar-heading" className="text-[17px] sm:text-xl font-extrabold text-[#18181B]">
              املاک مشابه در یزد
            </h2>
            <div className="flex lg:grid gap-3 sm:gap-5 overflow-x-auto lg:overflow-visible snap-x snap-mandatory -mx-4 px-4 lg:mx-0 lg:px-0 pb-1 lg:pb-0 no-scrollbar lg:grid-cols-4">
              {similarProperties.map((p) => (
                <div key={p.id} className="w-[74vw] max-w-[300px] sm:w-[46vw] lg:w-auto lg:max-w-none shrink-0 snap-start">
                  <PropertyCard property={p} variant="vertical" />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* =====================================================================
         MOBILE FLOATING FROSTED-PORCELAIN ACTION DOCK
         ===================================================================== */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 px-3 pb-[calc(env(safe-area-inset-bottom,0px)+10px)] pt-2 pointer-events-none">
        <div className="pointer-events-auto mx-auto max-w-[420px] h-[66px] rounded-2xl bg-white/96 backdrop-blur-xl border border-[#ECECE8] shadow-[0_14px_34px_-12px_rgba(24,24,27,0.18),0_2px_6px_rgba(24,24,27,0.04)] px-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => openAdvisorModal(advisor, { property })}
            className="btn-primary flex-1 h-[46px] rounded-xl text-[13px] flex items-center justify-center gap-1.5"
          >
            <Phone className="w-4 h-4 shrink-0" />
            <span>تماس با مشاور</span>
          </button>

          <button
            type="button"
            onClick={openAiConsultant}
            aria-label="گفتگو با مشاور هوشمند درباره این ملک"
            className="w-[46px] h-[46px] rounded-xl bg-[#F7F7F5] hover:bg-[#ECECE8] border border-[#E5E5E0] text-[#9A7B3E] flex items-center justify-center shrink-0 transition-colors"
          >
            <MessageSquare className="w-4 h-4" strokeWidth={1.9} />
          </button>

          <button
            type="button"
            onClick={() => openViewingModal({ property, advisorId: advisor.id })}
            className="btn-secondary flex-1 h-[46px] rounded-xl text-[13px] flex items-center justify-center gap-1.5"
          >
            <Calendar className="w-4 h-4 text-[#9A7B3E] shrink-0" />
            <span>درخواست بازدید</span>
          </button>
        </div>
      </div>

      {/* Fullscreen Lightbox */}
      {lightboxOpen && activeImg && (
        <div
          className="fixed inset-0 z-[70] bg-[#1D1510]/95 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="گالری تمام‌صفحه ملک"
          onClick={() => setLightboxOpen(false)}
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="بستن گالری"
            className="absolute top-4 left-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={activeImg.url}
            alt={activeImg.alt}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[85vh] rounded-2xl object-contain"
          />
        </div>
      )}

      {/* Report Modal */}
      {reportOpen && (
        <div
          className="fixed inset-0 z-[60] bg-[#18181B]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setReportOpen(false)}
        >
          <form
            onSubmit={handleReportSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#FAFAFA] border border-[#E5E5E0] rounded-[24px] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#18181B]">گزارش آگهی</h3>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="بستن">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label htmlFor="report-reason" className="block text-xs font-bold text-[#52525B] mb-1.5">
                دلیل گزارش
              </label>
              <select
                id="report-reason"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="select-luxury w-full h-11 text-sm"
              >
                <option value="اطلاعات یا قیمت نادرست">اطلاعات یا قیمت نادرست</option>
                <option value="ملک واگذار یا فروخته شده است">ملک واگذار یا فروخته شده است</option>
                <option value="تصاویر نامرتبط با ملک">تصاویر نامرتبط با ملک</option>
                <option value="سایر موارد">سایر موارد</option>
              </select>
            </div>
            <div>
              <label htmlFor="report-details" className="block text-xs font-bold text-[#52525B] mb-1.5">
                توضیحات تکمیلی
              </label>
              <textarea
                id="report-details"
                rows={3}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                className="input-luxury p-3"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReportOpen(false)} className="btn-secondary h-10 px-4 text-sm">
                انصراف
              </button>
              <button type="submit" className="btn-primary h-10 px-5 text-sm">
                ثبت گزارش
              </button>
            </div>
          </form>
        </div>
      )}
      {/* On-Demand 360° Virtual Walkthrough Viewer (Zero Pannellum bytes until opened) */}
      {virtualTourOpen && property && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[90] bg-[#F7F2E9] flex items-center justify-center text-sm font-extrabold text-[#18181B]">
              در حال بارگذاری بازدید مجازی ۳۶۰ درجه...
            </div>
          }
        >
          <VirtualTourViewerModal
            propertyId={property.id}
            propertyTitle={property.title}
            propertyType={property.propertyType}
            onClose={() => setVirtualTourOpen(false)}
          />
        </Suspense>
      )}
    </main>
  );
}
