import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  Bath,
  BedDouble,
  Box,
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
  Star,
  Trees,
  Waves,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api/client';
import { PropertyCard } from '../components/PropertyCard';
import { PropertyTour3DViewer } from '../components/PropertyTour3DViewer';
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
  const [mediaMode, setMediaMode] = useState<'gallery' | 'tour3d'>('gallery');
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
    setMediaMode('gallery');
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
          title="جزئیات ملک"
          breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'املاک', href: '/search' }, { label: 'جزئیات ملک' }]}
          showBack
          backFallback="/search"
        />
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 -mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
            <div className="lg:col-span-8 h-[420px] rounded-[24px] bg-[#EFE4D6]" />
            <div className="lg:col-span-4 h-[340px] rounded-[24px] bg-[#EFE4D6]" />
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
  const has3DTour = Boolean(property.tour3d && property.tour3d.rooms.length > 0);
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
        leftAction="bell"
        rightAction="profile"
        showBack
        backFallback="/search"
        title="جزئیات ملک"
        breadcrumb={[
          { label: 'خانه', href: '/' },
          { label: 'املاک', href: '/search' },
          { label: 'جزئیات ملک' },
        ]}
      />

      {/* Main Content Container straddling Hero Feather */}
      <div className="relative z-10 max-w-[1320px] mx-auto px-4 sm:px-6 -mt-5 sm:-mt-6 space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT / MAIN COLUMN (8 cols on desktop) */}
          <div className="lg:col-span-8 space-y-4 sm:space-y-5">
            {/* 2. Hero Media Gallery / Interactive 3D House Tour (Matches Screenshot 2!) */}
            <section aria-label="تصاویر و تور سه‌بعدی ملک" className="space-y-3">
              {mediaMode === 'tour3d' && has3DTour && property.tour3d ? (
                <div className="card-luxury p-3 sm:p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-2 text-xs sm:text-sm font-extrabold text-[#2C2118]">
                      <Box className="w-4 h-4 text-[#C69022]" />
                      <span>
                        نمای سه‌بعدی خانه ({toPersianDigits(property.tour3d.rooms.length)} فضا)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMediaMode('gallery')}
                      className="btn-secondary h-8 px-3.5 text-xs"
                    >
                      <Images className="w-3.5 h-3.5 text-[#C69022]" />
                      <span>بازگشت به گالری عکس</span>
                    </button>
                  </div>
                  <PropertyTour3DViewer tour={property.tour3d} propertyTitle={property.title} />
                  {property.tour3d.architecturalSummary && (
                    <p className="text-xs text-[#5A493A] leading-relaxed bg-[#F7EFE6] border border-[#EADBC8] rounded-2xl px-3.5 py-2.5">
                      {property.tour3d.architecturalSummary}
                    </p>
                  )}
                </div>
              ) : (
                <div className="relative rounded-[24px] overflow-hidden bg-[#EFE4D6] aspect-[16/10] shadow-[0_14px_34px_-12px_rgba(44,33,24,0.28)] border border-white/60">
                  {activeImg ? (
                    <img
                      src={activeImg.url}
                      alt={activeImg.alt || property.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-[#6E5C4C]">
                      <Building2 className="w-12 h-12 text-[#C69022]" />
                      <span className="text-sm mt-2">تصویری برای این ملک ثبت نشده است</span>
                    </div>
                  )}

                  {/* Top-Right Amber Gold "ویژه" Crown Badge (Matches Screenshot 2!) */}
                  <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
                    {property.featured ? (
                      <span className="gold-gradient-bright inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full text-xs font-extrabold text-white drop-shadow-xs">
                        <Crown className="w-3.5 h-3.5 text-white" />
                        <span className="text-white">ویژه</span>
                      </span>
                    ) : (
                      <span className="px-3 py-1 rounded-full bg-[#241A12]/72 backdrop-blur-xs text-[#FCE9C0] text-xs font-bold border border-white/15">
                        {PROPERTY_TYPE_LABELS[property.propertyType]}
                      </span>
                    )}

                    {hasVirtualTour && (
                      <button
                        type="button"
                        onClick={() => setVirtualTourOpen(true)}
                        data-testid="open-virtual-tour-hero-btn"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] border border-[#FFF4D1] text-xs font-extrabold shadow-md transition-colors"
                      >
                        <DoorOpen className="w-3.5 h-3.5" />
                        <span>بازدید مجازی ۳۶۰°</span>
                      </button>
                    )}

                    {has3DTour && (
                      <button
                        type="button"
                        onClick={() => setMediaMode('tour3d')}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#241A12]/80 hover:bg-[#241A12] text-[#F6CC56] border border-[#F5C74F]/50 text-xs font-bold backdrop-blur-xs transition-colors"
                      >
                        <Box className="w-3.5 h-3.5" />
                        <span>نمای سه‌بعدی</span>
                      </button>
                    )}
                  </div>

                  {/* Top-Left Glass Heart & Share Circle Buttons (Matches Screenshot 2!) */}
                  <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleFavorite(property.id)}
                      aria-label={isFav ? 'حذف از علاقه‌مندی‌ها' : 'افزودن به علاقه‌مندی‌ها'}
                      className="w-9 h-9 rounded-full bg-[#241A12]/52 hover:bg-[#241A12]/80 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
                    >
                      <Heart className={`w-4 h-4 ${isFav ? 'fill-[#F5C74F] text-[#F5C74F]' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={handleShare}
                      aria-label="اشتراک‌گذاری لینک ملک"
                      className="w-9 h-9 rounded-full bg-[#241A12]/52 hover:bg-[#241A12]/80 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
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
                        className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#241A12]/42 hover:bg-[#241A12]/72 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
                      >
                        <ChevronRight className="w-5 h-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveImageIdx((i) => (i + 1) % images.length)}
                        aria-label="تصویر بعدی"
                        className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-[#241A12]/42 hover:bg-[#241A12]/72 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
                      >
                        <ChevronLeft className="w-5 h-5" />
                      </button>
                    </>
                  )}

                  {/* Bottom Counter Pill (1 / N) + Fullscreen Button */}
                  {activeImg && (
                    <div className="absolute bottom-3 right-3 z-10 flex items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#241A12]/68 text-white text-xs font-semibold tabular-nums backdrop-blur-xs border border-white/15">
                        <Images className="w-3.5 h-3.5 text-[#F6CC56]" />
                        <span>
                          {toPersianDigits(activeImageIdx + 1)} / {toPersianDigits(images.length)}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        aria-label="نمایش تمام‌صفحه گالری"
                        className="w-8 h-8 rounded-full bg-[#241A12]/68 hover:bg-[#241A12] text-white border border-white/15 flex items-center justify-center backdrop-blur-xs"
                      >
                        <Expand className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Rounded Horizontal Thumbnail Strip (Matches Screenshot 2 — includes 360° Tour tile!) */}
              {(images.length > 1 || hasVirtualTour || has3DTour) && (
                <div className="flex items-center gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
                  {(hasVirtualTour || has3DTour) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (hasVirtualTour) {
                          setVirtualTourOpen(true);
                        } else {
                          setMediaMode('tour3d');
                        }
                      }}
                      data-testid="open-virtual-tour-thumb-btn"
                      aria-label={
                        hasVirtualTour
                          ? 'ورود به بازدید مجازی ۳۶۰ درجه از درب ورودی'
                          : 'ورود به تور سه‌بعدی اتاق‌ها'
                      }
                      className={`relative shrink-0 w-[78px] h-[54px] sm:w-[96px] sm:h-[64px] rounded-[14px] overflow-hidden border-2 transition-all ${
                        mediaMode === 'tour3d'
                          ? 'border-[#DF9E18] ring-2 ring-[#F4C43F]/45'
                          : 'border-[#ECB122] hover:border-[#C69022]'
                      }`}
                    >
                      {images[0] ? (
                        <img
                          src={images[0].url}
                          alt="تور ۳۶۰ درجه خانه"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover brightness-75"
                        />
                      ) : (
                        <div className="w-full h-full bg-[#2C2118]" />
                      )}
                      <span className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-[#241A12]/48 text-white">
                        <span className="w-6 h-6 rounded-full bg-[#ECB122] text-[#2C2118] flex items-center justify-center shadow">
                          <Play className="w-3 h-3 fill-[#2C2118] text-[#2C2118] mr-0.5" />
                        </span>
                        <span className="text-[9px] font-extrabold text-[#FCE9C0] leading-none">
                          تور ۳۶۰°
                        </span>
                      </span>
                    </button>
                  )}

                  {images.map((img, idx) => (
                    <button
                      key={img.id}
                      type="button"
                      onClick={() => {
                        setMediaMode('gallery');
                        setActiveImageIdx(idx);
                      }}
                      aria-label={`انتخاب تصویر ${toPersianDigits(idx + 1)}`}
                      className={`relative shrink-0 w-[78px] h-[54px] sm:w-[96px] sm:h-[64px] rounded-[14px] overflow-hidden border-2 transition-all ${
                        mediaMode === 'gallery' && idx === activeImageIdx
                          ? 'border-[#DF9E18] ring-2 ring-[#F4C43F]/40'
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
                <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-[#FFF3D1] to-[#F3D48B] border border-[#E6BE68] flex items-center justify-center shrink-0 shadow-xs">
                  <Home className="w-5 h-5 sm:w-6 sm:h-6 text-[#A87314]" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[18px] sm:text-[24px] font-extrabold text-[#2C2118] leading-snug">
                    {property.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-[#6E5C4C] flex items-center gap-1 mt-0.5 truncate">
                    <MapPin className="w-3.5 h-3.5 text-[#C69022] shrink-0" />
                    <span className="truncate">
                      {property.neighborhood}، {property.city}
                      {property.deedType ? ` · ${property.deedType}` : ''}
                    </span>
                  </p>
                </div>
              </div>

              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full porcelain-tile text-xs font-bold text-[#4A392C] shrink-0 tabular-nums">
                <Star className="w-3.5 h-3.5 fill-[#F4C43F] text-[#DF9E18]" />
                <span>کد {property.trackingCode}</span>
              </div>
            </section>

            {/* 4. Sweeping Full-Width Gold Price Ribbon (Signature Element of Screenshot 2!) */}
            <section
              aria-label="قیمت ملک"
              className="price-ribbon-gold rounded-full p-1.5 sm:p-2 flex items-center justify-between gap-3"
            >
              <div className="pr-4 sm:pr-5 flex flex-col">
                <span className="text-xs sm:text-sm font-extrabold text-white drop-shadow-[0_1px_2px_rgba(88,52,8,0.45)]">
                  {property.dealType === 'rent' ? 'رهن و اجاره' : 'قیمت'}
                </span>
                {pricePerSqm && (
                  <span className="hidden sm:inline text-[11px] font-semibold text-[#FFF4D2] tabular-nums">
                    متری {formatTomanCompact(pricePerSqm)}
                  </span>
                )}
              </div>

              <div className="gold-gradient-deep rounded-full px-5 sm:px-7 py-2 sm:py-2.5 text-sm sm:text-lg font-extrabold text-white tabular-nums">
                {formatPropertyPrimaryPrice(property)}
              </div>
            </section>

            {/* 5. 5-Tile Architectural Key Specs Row (Matches Screenshot 2 exact porcelain tiles!) */}
            {topFiveTiles.length > 0 && (
              <section aria-label="مشخصات کلیدی ملک">
                <div className="grid grid-cols-5 gap-1.5 sm:gap-3">
                  {topFiveTiles.map((spec) => {
                    const Icon = spec.icon;
                    return (
                      <div
                        key={spec.label}
                        className="porcelain-tile rounded-[16px] sm:rounded-[20px] py-2.5 sm:py-3.5 px-1 sm:px-2 flex flex-col items-center justify-center text-center gap-1"
                      >
                        <Icon
                          className="w-4 h-4 sm:w-5 sm:h-5 text-[#B57D18] shrink-0"
                          strokeWidth={1.8}
                        />
                        <span className="text-[9.5px] sm:text-[11px] text-[#7D6B59] leading-tight line-clamp-1">
                          {spec.label}
                        </span>
                        <span className="text-[10.5px] sm:text-[13px] font-extrabold text-[#2C2118] tabular-nums leading-tight text-center break-words">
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
                          <Icon className="w-4 h-4 text-[#C69022] shrink-0" />
                          <div className="min-w-0">
                            <div className="text-[10px] text-[#8E7A68]">{spec.label}</div>
                            <div className="text-xs font-bold text-[#2C2118] truncate tabular-nums">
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
                <Layers className="w-4.5 h-4.5 text-[#C69022]" />
                <h2 className="text-sm sm:text-base font-extrabold text-[#2C2118]">ویژگی‌های ملک</h2>
              </div>

              {availableAmenities.length === 0 ? (
                <p className="text-xs text-[#7D6B59]">ویژگی تکمیلی برای این ملک ثبت نشده است.</p>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 sm:gap-2.5">
                  {availableAmenities.map((am) => {
                    const Icon = getAmenityIcon(am.id);
                    return (
                      <div
                        key={am.id}
                        className="rounded-[16px] bg-[#F7EFE6] border border-[#EDE0D0] py-3 px-2 flex flex-col items-center justify-center text-center gap-1.5"
                      >
                        <Icon className="w-5 h-5 text-[#B57D18]" strokeWidth={1.75} />
                        <span className="text-[11px] font-bold text-[#2C2118] leading-snug line-clamp-2">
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
              <h2 className="text-sm sm:text-base font-extrabold text-[#2C2118]">توضیحات کارشناسی ملک</h2>
              <p
                className={`text-sm text-[#4A392C] leading-8 whitespace-pre-line ${
                  descExpanded ? '' : 'line-clamp-5'
                }`}
              >
                {property.description || 'توضیحات تکمیلی برای این ملک ثبت نشده است.'}
              </p>
              {property.swapConditions && (
                <div className="pt-3 border-t border-[#EFE2D2] text-xs text-[#5A493A]">
                  <span className="font-extrabold text-[#2C2118]">شرایط معاوضه: </span>
                  {property.swapConditions}
                </div>
              )}
              {property.description && property.description.length > 220 && (
                <button
                  type="button"
                  onClick={() => setDescExpanded((v) => !v)}
                  className="text-xs font-extrabold text-[#A87314] hover:underline"
                >
                  {descExpanded ? 'نمایش کمتر' : 'مشاهده کامل توضیحات'}
                </button>
              )}
            </section>

            {/* 8. Approximate Map */}
            <section className="card-luxury p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-sm sm:text-base font-extrabold text-[#2C2118]">
                  موقعیت تقریبی ملک در یزد
                </h2>
                <p className="text-xs text-[#7D6B59] mt-0.5">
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
              <div className="bg-gradient-to-br from-[#2C2118] via-[#3A291B] to-[#241A12] text-white p-5 space-y-1.5">
                <div className="text-xs text-[#E7C67E] font-semibold">
                  {DEAL_TYPE_LABELS[property.dealType]} · {PROPERTY_TYPE_LABELS[property.propertyType]}
                </div>
                <div className="text-2xl font-extrabold text-white tabular-nums leading-snug">
                  {formatPropertyPrimaryPrice(property)}
                </div>
                {pricePerSqm && (
                  <div className="text-xs text-[#F6CC56] tabular-nums">
                    هر متر مربع: {formatTomanCompact(pricePerSqm)}
                  </div>
                )}
                {property.dealType === 'rent' && property.deposit && property.monthlyRent !== undefined && (
                  <div className="text-xs text-[#DFD0BF] pt-1 space-y-0.5 tabular-nums">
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
                  <Calendar className="w-4 h-4 text-[#C69022]" />
                  <span>درخواست بازدید</span>
                </button>

                {hasVirtualTour && (
                  <button
                    type="button"
                    onClick={() => setVirtualTourOpen(true)}
                    data-testid="open-virtual-tour-sidebar-btn"
                    className="w-full h-11 rounded-full bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] border border-[#C69022] font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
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
                  className="btn-accent w-full h-10 text-xs sm:text-sm"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>پرسش از مشاور هوشمند درباره این ملک</span>
                </button>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#EFE2D2]">
                  <button
                    type="button"
                    onClick={() => toggleCompare(property.id)}
                    className={`h-9 rounded-full border text-xs font-semibold flex items-center justify-center gap-1 transition-colors ${
                      isCompared
                        ? 'bg-[#2C2118] text-[#F6CC56] border-[#2C2118]'
                        : 'bg-white border-[#E5D6C3] text-[#5A493A] hover:border-[#C69022]'
                    }`}
                  >
                    <GitCompareArrows className="w-3.5 h-3.5" />
                    <span>مقایسه</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShare}
                    className="h-9 rounded-full border border-[#E5D6C3] bg-white hover:border-[#C69022] text-xs font-semibold text-[#5A493A] flex items-center justify-center gap-1"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>اشتراک</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportOpen(true)}
                    className="h-9 rounded-full border border-[#E5D6C3] bg-white hover:border-[#C69022] text-xs font-semibold text-[#5A493A] flex items-center justify-center gap-1"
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
                <span className="text-xs font-bold text-[#7D6B59]">مشاور مسئول این فایل</span>
                <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#A87314]">
                  <span>مشاهده شماره</span>
                  <ArrowLeft className="w-3.5 h-3.5 transition-transform group-hover:-translate-x-0.5" />
                </span>
              </div>
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl gold-gradient-deep flex items-center justify-center text-base font-extrabold shrink-0">
                  {advisor.fullName.slice(0, 1)}
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-[#2C2118]">{advisor.fullName}</div>
                  <div className="text-xs text-[#6E5C4C] mt-0.5 line-clamp-1">{advisor.roleTitle}</div>
                  <div className="text-xs font-bold text-[#8C5C0C] mt-1 tabular-nums" dir="ltr">
                    {toPersianDigits(advisor.phone)}
                  </div>
                </div>
              </div>
            </button>
          </aside>
        </div>

        {/* Similar Properties */}
        {similarProperties.length > 0 && (
          <section aria-labelledby="similar-heading" className="space-y-4 pt-3">
            <h2 id="similar-heading" className="text-lg sm:text-xl font-extrabold text-[#2C2118]">
              املاک مشابه در یزد
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              {similarProperties.map((p) => (
                <PropertyCard key={p.id} property={p} variant="vertical" />
              ))}
            </div>
          </section>
        )}
      </div>

      {/* =====================================================================
         MOBILE STICKY BOTTOM ACTION BAR — Matches Screenshot 2 EXACTLY!
         (Burnished gold "تماس با مشاور" + Glowing Gold Center Chat Circle + Cream "درخواست بازدید")
         ===================================================================== */}
      <div className="lg:hidden fixed bottom-0 inset-x-0 z-40 px-3 pb-[calc(env(safe-area-inset-bottom,0px)+10px)] pt-2.5 bg-[#F7EFE6]/94 backdrop-blur-md border-t border-[#EADBC8] shadow-[0_-8px_24px_-8px_rgba(110,74,28,0.16)]">
        <div className="max-w-md mx-auto flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => openAdvisorModal(advisor, { property })}
            className="gold-gradient-deep flex-1 h-12 rounded-full text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2"
          >
            <Phone className="w-4 h-4" />
            <span>تماس با مشاور</span>
          </button>

          <button
            type="button"
            onClick={openAiConsultant}
            aria-label="گفتگو با مشاور هوشمند درباره این ملک"
            className="gold-gradient-bright w-12 h-12 rounded-full flex items-center justify-center shrink-0"
          >
            <MessageSquare className="w-5 h-5 text-[#2A1D0D]" strokeWidth={2.2} />
          </button>

          <button
            type="button"
            onClick={() => openViewingModal({ property, advisorId: advisor.id })}
            className="btn-secondary flex-1 h-12 text-xs sm:text-sm font-extrabold"
          >
            <Calendar className="w-4 h-4 text-[#C69022]" />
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
          className="fixed inset-0 z-[60] bg-[#241A12]/55 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setReportOpen(false)}
        >
          <form
            onSubmit={handleReportSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-[#FCF8F3] border border-[#E5D6C3] rounded-[24px] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-[#2C2118]">گزارش آگهی</h3>
              <button type="button" onClick={() => setReportOpen(false)} aria-label="بستن">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label htmlFor="report-reason" className="block text-xs font-bold text-[#5A493A] mb-1.5">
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
              <label htmlFor="report-details" className="block text-xs font-bold text-[#5A493A] mb-1.5">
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
            <div className="fixed inset-0 z-[70] bg-[#F7F2E9] flex items-center justify-center text-sm font-extrabold text-[#2C2118]">
              در حال بارگذاری بازدید مجازی ۳۶۰ درجه...
            </div>
          }
        >
          <VirtualTourViewerModal
            propertyId={property.id}
            propertyTitle={property.title}
            onClose={() => setVirtualTourOpen(false)}
          />
        </Suspense>
      )}
    </main>
  );
}
