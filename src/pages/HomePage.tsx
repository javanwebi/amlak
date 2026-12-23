import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpLeft,
  Box,
  ChevronLeft,
  Compass,
  MapPin,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { PropertyCard } from '../components/PropertyCard';
import { EmptyState, PropertyCardsSkeleton } from '../components/ToastHost';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import type { PropertyType } from '../types';
import { BRAND_ADVISORS_PUBLIC, toPersianDigits } from '../utils/propertyLogic';

const MAP_CARD_BG = '/src/assets/images/prop_land_safaeieh_1796828169606.jpg';
const OWNER_KEYS_BANNER = '/src/assets/images/banner_owner_keys_1796828170878.jpg';

const NEIGHBORHOOD_SHOWCASE = [
  {
    name: 'صفائیه',
    caption: 'آپارتمان‌های مدرن و ویلایی',
    image: '/src/assets/images/prop_apartment_bahonar_1796828164702.jpg',
  },
  {
    name: 'بلوار جمهوری',
    caption: 'موقعیت تجاری و مسکونی',
    image: '/src/assets/images/prop_commercial_modares_1796828166648.jpg',
  },
  {
    name: 'آزادشهر',
    caption: 'زمین و ساخت‌وساز نوساز',
    image: '/src/assets/images/prop_villa_golestan_1796828170281.jpg',
  },
  {
    name: 'فهادان',
    caption: 'بافت تاریخی و سرمایه‌گذاری',
    image: '/src/assets/images/prop_land_safaeieh_1796828169606.jpg',
  },
];

const VALUE_PILLARS = [
  {
    num: '۰۱',
    title: 'شفافیت کامل سند و قیمت',
    desc: 'مشخصات فنی، کاربری و وضعیت سند پیش از انتشار بررسی می‌شود تا مقایسه و تصمیم‌گیری بدون ابهام باشد.',
  },
  {
    num: '۰۲',
    title: 'بازدید مجازی ۳۶۰ درجه',
    desc: 'مالکان با گوشی معمولی فضای ملک را ثبت می‌کنند تا خریداران پیش از مراجعه حضوری، درون ملک قدم بزنند.',
  },
  {
    num: '۰۳',
    title: 'همراهی مستقیم مشاوران',
    desc: 'ارتباط بی‌واسطه با کارشناسان محلی یزد برای کارشناسی قیمت، هماهنگی بازدید و تنظیم قرارداد.',
  },
];

type HomeCategoryId = '' | 'house' | 'apartment' | 'villa' | 'land' | 'commercial';

const HOME_CATEGORIES: { id: HomeCategoryId; label: string; shortLabel: string }[] = [
  { id: '', label: 'همه', shortLabel: 'همه' },
  { id: 'apartment', label: 'آپارتمان', shortLabel: 'آپارتمان' },
  { id: 'villa', label: 'ویلایی', shortLabel: 'ویلایی' },
  { id: 'house', label: 'خانه', shortLabel: 'خانه' },
  { id: 'land', label: 'زمین', shortLabel: 'زمین' },
  { id: 'commercial', label: 'تجاری', shortLabel: 'تجاری' },
];

export function HomePage() {
  const {
    navigate,
    properties,
    propertiesLoading,
    propertiesError,
    refreshProperties,
    advisors,
    openViewingModal,
    openAdvisorModal,
    openAiConsultant,
  } = useApp();

  const [queryText, setQueryText] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<HomeCategoryId>('');

  const advisorList = advisors.length > 0 ? advisors : BRAND_ADVISORS_PUBLIC;

  const firstTourProperty = useMemo(
    () => properties.find((p) => p.hasVirtualTour),
    [properties]
  );

  const featuredProperties = useMemo(() => {
    const filtered = selectedCategory
      ? properties.filter((p) => p.propertyType === (selectedCategory as PropertyType))
      : properties;
    const prioritized = [...filtered].sort((a, b) => {
      if (a.featured !== b.featured) return a.featured ? -1 : 1;
      return a.featuredOrder - b.featuredOrder;
    });
    return prioritized.slice(0, 7);
  }, [properties, selectedCategory]);

  const spotlightProperty = featuredProperties[0] || null;
  const supportingFeatured = featuredProperties.slice(1, 5);

  const newestProperties = useMemo(() => {
    const featuredIds = new Set(featuredProperties.slice(0, 5).map((p) => p.id));
    return properties
      .filter((p) => !featuredIds.has(p.id))
      .sort(
        (a, b) =>
          new Date(b.publishedAt || b.createdAt).getTime() -
          new Date(a.publishedAt || a.createdAt).getTime()
      )
      .slice(0, 4);
  }, [properties, featuredProperties]);

  const handleHeroSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (queryText.trim()) params.set('q', queryText.trim());
    if (selectedCategory) params.set('type', selectedCategory);
    const qs = params.toString();
    navigate(qs ? `/search?${qs}` : '/search');
  };

  return (
    <main className="bg-white pb-6">
      {/* 1. Single Dramatic Architectural Hero + Crisp White Floating Search */}
      <YazdPageHero
        mode="home"
        leftAction="bell"
        rightAction="profile"
        overlapSlot={
          <form
            onSubmit={handleHeroSearch}
            className="search-pill-shell h-[52px] sm:h-[60px] max-w-3xl mx-auto px-2 sm:px-2.5 flex items-center gap-2"
          >
            <button
              type="button"
              onClick={() => navigate(selectedCategory ? `/search?type=${selectedCategory}` : '/search')}
              aria-label="باز کردن فیلترهای پیشرفته جستجو"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-[#F5F5F3] hover:bg-[#EAEAE6] text-[#18181B] flex items-center justify-center shrink-0 transition-colors"
            >
              <SlidersHorizontal className="w-[16px] h-[16px]" strokeWidth={1.85} />
            </button>

            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="محله، پروژه یا نوع ملک در یزد..."
              aria-label="جستجوی ملک در یزد"
              className="flex-1 min-w-0 bg-transparent text-[#18181B] placeholder:text-[#71717A] text-[14px] sm:text-[15px] font-normal px-1.5 focus:outline-none"
            />

            <button
              type="button"
              onClick={() => navigate('/search?view=map')}
              className="hidden sm:inline-flex h-10 px-4 rounded-xl bg-[#F5F5F3] hover:bg-[#EAEAE6] text-[#18181B] text-[13px] font-medium items-center gap-1.5 shrink-0 transition-colors"
            >
              <MapPin className="w-3.5 h-3.5 text-[#9A7B3E]" />
              <span>نقشه</span>
            </button>

            <button
              type="submit"
              aria-label="جستجوی املاک"
              className="btn-primary w-9 h-9 sm:w-auto sm:h-10 !p-0 sm:!px-5 !rounded-xl text-[13px] shrink-0"
            >
              <Search className="w-[16px] h-[16px]" strokeWidth={2.1} />
              <span className="hidden sm:inline">جستجو</span>
            </button>
          </form>
        }
      >
        <div className="text-center max-w-2xl mx-auto pt-1 sm:pt-4 pb-2 space-y-2.5 sm:space-y-4">
          <h1 className="text-[26px] sm:text-[42px] lg:text-[50px] font-bold text-white leading-[1.35] drop-shadow-[0_2px_14px_rgba(0,0,0,0.34)]">
            خانه ایده‌آل خود را در یزد پیدا کنید
          </h1>

          <p className="text-[13.5px] sm:text-[16px] text-white/90 max-w-2xl mx-auto leading-[1.8] font-normal">
            مجموعه‌ای گزیده از املاک یزد با شفافیت سند، نقشه دقیق و بازدید مجازی ۳۶۰ درجه.
          </p>

          {/* Quiet Desktop Quick Links */}
          <div className="hidden sm:flex pt-2 items-center justify-center gap-6 text-[13px] font-medium text-white/90">
            <button
              type="button"
              onClick={() =>
                navigate(
                  firstTourProperty
                    ? `/property/${firstTourProperty.slug || firstTourProperty.id}`
                    : '/search'
                )
              }
              className="inline-flex items-center gap-1.5 hover:text-white transition-opacity hover:opacity-80"
            >
              <Box className="w-4 h-4" strokeWidth={1.75} />
              <span>تور مجازی ۳۶۰°</span>
            </button>
            <span className="text-white/30" aria-hidden="true">|</span>
            <button
              type="button"
              onClick={openAiConsultant}
              className="inline-flex items-center gap-1.5 hover:text-white transition-opacity hover:opacity-80"
            >
              <Compass className="w-4 h-4" strokeWidth={1.75} />
              <span>مشاور هوشمند</span>
            </button>
            <span className="text-white/30" aria-hidden="true">|</span>
            <button
              type="button"
              onClick={() => openAdvisorModal(advisorList[0])}
              className="inline-flex items-center gap-1.5 hover:text-white transition-opacity hover:opacity-80"
            >
              <Phone className="w-4 h-4" strokeWidth={1.75} />
              <span>تماس مستقیم</span>
            </button>
          </div>
        </div>
      </YazdPageHero>

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-5 sm:pt-14 space-y-11 sm:space-y-20">
        {/* Mobile Minimal Quick Actions — Airy Editorial Icon Row (Apple / Airbnb inspired) */}
        <nav aria-label="دسترسی سریع" className="grid grid-cols-3 gap-2 pb-4 border-b border-[#F0F0EC] sm:hidden">
          <button
            type="button"
            onClick={() =>
              navigate(
                firstTourProperty
                  ? `/property/${firstTourProperty.slug || firstTourProperty.id}`
                  : '/search'
              )
            }
            className="flex flex-col items-center justify-center gap-1.5 py-1.5 rounded-xl active:bg-[#F7F7F5] transition-colors"
          >
            <span className="w-11 h-11 rounded-2xl bg-[#F7F7F5] border border-[#ECECE8] flex items-center justify-center text-[#18181B]">
              <Box className="w-[18px] h-[18px] text-[#9A7B3E]" strokeWidth={1.85} />
            </span>
            <span className="text-[12px] font-medium text-[#27272A]">تور ۳۶۰°</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/search?view=map')}
            className="flex flex-col items-center justify-center gap-1.5 py-1.5 rounded-xl active:bg-[#F7F7F5] transition-colors"
          >
            <span className="w-11 h-11 rounded-2xl bg-[#F7F7F5] border border-[#ECECE8] flex items-center justify-center text-[#18181B]">
              <MapPin className="w-[18px] h-[18px] text-[#9A7B3E]" strokeWidth={1.85} />
            </span>
            <span className="text-[12px] font-medium text-[#27272A]">نقشه املاک</span>
          </button>
          <button
            type="button"
            onClick={openAiConsultant}
            className="flex flex-col items-center justify-center gap-1.5 py-1.5 rounded-xl active:opacity-85 transition-opacity"
          >
            <span className="w-11 h-11 rounded-2xl gold-gradient-bright flex items-center justify-center text-[#171614]">
              <Compass className="w-[18px] h-[18px]" strokeWidth={1.9} />
            </span>
            <span className="text-[12px] font-semibold text-[#18181B]">مشاور هوشمند</span>
          </button>
        </nav>

        {/* 2. Featured Listings — Clean Gallery Header & Unboxed Cards */}
        <section aria-labelledby="featured-heading" className="space-y-5 sm:space-y-7">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 sm:gap-5 border-b border-[#ECECE9] pb-3.5">
            <div className="flex items-end justify-between gap-3">
              <div>
                <h2
                  id="featured-heading"
                  className="text-[20px] sm:text-[26px] font-bold text-[#18181B] leading-[1.35]"
                >
                  پیشنهادهای ویژه
                </h2>
              </div>
              <button
                type="button"
                onClick={() =>
                  navigate(selectedCategory ? `/search?type=${selectedCategory}` : '/search')
                }
                className="sm:hidden inline-flex items-center gap-0.5 text-[12.5px] font-medium text-[#52525B]"
              >
                <span>همه</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            {/* Clean Segmented Underline Tabs */}
            <div className="flex items-center gap-1 sm:gap-4 overflow-x-auto no-scrollbar -mx-1 px-1">
              {HOME_CATEGORIES.map((cat) => {
                const active = selectedCategory === cat.id;
                return (
                  <button
                    key={cat.label}
                    type="button"
                    onClick={() => setSelectedCategory(cat.id)}
                    aria-pressed={active}
                    className={`relative h-10 sm:h-9 px-2.5 sm:px-1 text-[13px] sm:text-[13.5px] whitespace-nowrap transition-colors shrink-0 ${
                      active
                        ? 'text-[#18181B] font-bold after:content-[""] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[#C29A45] after:rounded-full'
                        : 'text-[#71717A] hover:text-[#18181B] font-medium'
                    }`}
                  >
                    <span className="sm:hidden">{cat.shortLabel}</span>
                    <span className="hidden sm:inline">{cat.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {propertiesLoading ? (
            <PropertyCardsSkeleton count={4} />
          ) : propertiesError ? (
            <EmptyState
              title="خطا در بارگذاری آگهی‌ها"
              description={propertiesError}
              actionLabel="تلاش مجدد"
              onAction={refreshProperties}
            />
          ) : featuredProperties.length === 0 ? (
            <EmptyState
              title="ملکی در این دسته‌بندی ثبت نشده است"
              description="سایر دسته‌بندی‌ها یا فهرست کامل املاک یزد را بررسی کنید."
              actionLabel="نمایش همه املاک"
              onAction={() => setSelectedCategory('')}
            />
          ) : (
            <div className="space-y-5">
              {/* Mobile: Spotlight + Clean Horizontal Peek Carousel */}
              <div className="lg:hidden space-y-5">
                {spotlightProperty && (
                  <PropertyCard property={spotlightProperty} variant="spotlight" />
                )}

                {supportingFeatured.length > 0 && (
                  <div className="grid grid-cols-1 gap-6">
                    {supportingFeatured.slice(0, 3).map((prop) => (
                      <PropertyCard key={prop.id} property={prop} variant="vertical" />
                    ))}
                  </div>
                )}
              </div>

              {/* Desktop Balanced Asymmetric Gallery */}
              <div className="hidden lg:grid lg:grid-cols-12 gap-6 items-stretch">
                {spotlightProperty && (
                  <div className="lg:col-span-6">
                    <PropertyCard property={spotlightProperty} variant="spotlight" />
                  </div>
                )}

                {supportingFeatured.length > 0 && (
                  <div className="lg:col-span-6 grid grid-cols-2 gap-x-5 gap-y-6">
                    {supportingFeatured.map((prop) => (
                      <PropertyCard key={prop.id} property={prop} variant="vertical" />
                    ))}
                  </div>
                )}
              </div>

              <div className="hidden sm:flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() =>
                    navigate(selectedCategory ? `/search?type=${selectedCategory}` : '/search')
                  }
                  className="btn-secondary h-10 px-5 text-xs sm:text-sm"
                >
                  <span>مشاهده همه فایل‌ها</span>
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 3. Yazd Neighborhoods — Pure Photography Cards */}
        <section aria-labelledby="neighborhoods-heading" className="space-y-5 sm:space-y-7">
          <div className="flex items-end justify-between gap-3 border-b border-[#ECECE9] pb-3.5">
            <h2
              id="neighborhoods-heading"
              className="text-[20px] sm:text-[26px] font-bold text-[#18181B]"
            >
              محله‌های شاخص یزد
            </h2>

            <button
              type="button"
              onClick={() => navigate('/search?view=map')}
              className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-[#52525B] hover:text-[#18181B] transition-colors shrink-0"
            >
              <span className="sm:hidden">نقشه</span>
              <span className="hidden sm:inline">مشاهده روی نقشه</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-5">
            {NEIGHBORHOOD_SHOWCASE.map((nb, idx) => (
              <button
                key={nb.name}
                type="button"
                onClick={() => navigate(`/search?q=${encodeURIComponent(nb.name)}`)}
                className="group relative rounded-xl overflow-hidden aspect-[4/3] sm:aspect-[4/5] bg-[#18181B] text-right flex flex-col justify-end p-3.5 sm:p-5"
              >
                <img
                  src={nb.image}
                  alt={`املاک محله ${nb.name} یزد`}
                  referrerPolicy="no-referrer"
                  loading="lazy"
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.04]"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/78 via-black/15 to-transparent"
                />
                <span className="absolute top-3 right-3.5 text-[10px] font-medium text-white/75 tabular-nums">
                  {toPersianDigits(`0${idx + 1}`)}
                </span>
                <div className="relative z-10 space-y-0.5">
                  <h3 className="text-[15px] sm:text-lg font-bold text-white flex items-center justify-between gap-1.5">
                    <span>{nb.name}</span>
                    <ArrowUpLeft className="w-3.5 h-3.5 opacity-80 shrink-0 transition-transform group-hover:-translate-x-0.5 group-hover:-translate-y-0.5" />
                  </h3>
                  <p className="text-[11px] text-white/75 line-clamp-1">{nb.caption}</p>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* 4. Newest Listings Gallery */}
        {!propertiesLoading && newestProperties.length > 0 && (
          <section aria-labelledby="newest-heading" className="space-y-5 sm:space-y-7">
            <div className="flex items-end justify-between gap-3 border-b border-[#ECECE9] pb-3.5">
              <h2
                id="newest-heading"
                className="text-[20px] sm:text-[26px] font-bold text-[#18181B]"
              >
                جدیدترین آگهی‌ها
              </h2>
              <button
                type="button"
                onClick={() => navigate('/search?sort=newest')}
                className="inline-flex items-center gap-0.5 text-[12.5px] sm:text-sm font-medium text-[#52525B] hover:text-[#18181B] shrink-0"
              >
                <span>مشاهده همه</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            <div
              className={`grid grid-cols-1 sm:grid-cols-2 gap-6 sm:gap-5 ${
                newestProperties.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'
              }`}
            >
              {newestProperties.map((prop) => (
                <PropertyCard key={prop.id} property={prop} variant="vertical" />
              ))}
            </div>
          </section>
        )}

        {/* 5. Minimal Architectural Split Feature — Owner + 360° Smart Walk */}
        <section aria-label="ثبت ملک توسط مالک">
          <div className="rounded-2xl overflow-hidden bg-[#F7F7F5] grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <div className="lg:col-span-7 p-6 sm:p-12 flex flex-col justify-center space-y-4">
              <span className="editorial-eyebrow">ثبت رایگان با تور مجازی ۳۶۰ درجه</span>
              <h2 className="text-[20px] sm:text-[30px] font-bold text-[#18181B] leading-[1.4]">
                مالک هستید؟ ملک خود را حرفه‌ای معرفی کنید
              </h2>
              <p className="text-[13.5px] sm:text-[14.5px] text-[#52525B] leading-[1.85] max-w-lg">
                شماره تماس شما محرمانه می‌ماند. مشخصات ملک را در چند دقیقه ثبت کنید و در صورت تمایل
                با دوربین گوشی خود تور مجازی ۳۶۰ درجه بسازید.
              </p>
              <div className="pt-1 flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => navigate('/submit')}
                  className="btn-primary h-11 px-5 text-[13px] flex-1 sm:flex-initial"
                >
                  <Plus className="w-4 h-4" strokeWidth={2.2} />
                  <span>شروع ثبت ملک</span>
                </button>
                <button
                  type="button"
                  onClick={() => openViewingModal()}
                  className="btn-secondary h-11 px-5 text-[13px] flex-1 sm:flex-initial"
                >
                  درخواست کارشناسی
                </button>
              </div>
            </div>

            <div className="relative lg:col-span-5 min-h-[180px] lg:min-h-[260px] overflow-hidden bg-[#EAEAE6]">
              <img
                src={OWNER_KEYS_BANNER}
                alt="کلید خانه روی سنگ تراورتن"
                referrerPolicy="no-referrer"
                loading="lazy"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </section>

        {/* 6. Clean Hairline Value Pillars */}
        <section aria-label="چرا املاک بام یزد" className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-10">
          {VALUE_PILLARS.map((item) => (
            <div key={item.num} className="pt-5 border-t border-[#E5E5E0] space-y-2">
              <span className="text-xs font-semibold text-[#9A7B3E] tabular-nums">{item.num}</span>
              <h3 className="text-[16px] font-bold text-[#18181B]">{item.title}</h3>
              <p className="text-[13px] text-[#52525B] leading-7">{item.desc}</p>
            </div>
          ))}
        </section>

        {/* 7. Clean Map Discovery & Advisors Row */}
        <section aria-labelledby="advisors-heading" className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start pt-2">
          {/* Map Callout */}
          <button
            type="button"
            onClick={() => navigate('/search?view=map')}
            className="group lg:col-span-5 relative rounded-2xl overflow-hidden aspect-[16/9] lg:aspect-[16/10] bg-[#18181B] text-right flex flex-col justify-end p-5"
          >
            <img
              src={MAP_CARD_BG}
              alt="نمای معماری یزد روی نقشه"
              referrerPolicy="no-referrer"
              loading="lazy"
              className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent"
            />
            <div className="relative z-10 flex items-end justify-between gap-3">
              <div className="space-y-0.5">
                <div className="text-[11px] text-white/80 font-medium">مکان‌یابی روی نقشه</div>
                <div className="text-[17px] sm:text-xl font-bold text-white">جستجوی جغرافیایی در یزد</div>
              </div>
              <span className="w-9 h-9 rounded-full bg-white text-[#18181B] flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </span>
            </div>
          </button>

          {/* Direct Advisors — Minimal Hairline Directory */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-end justify-between gap-3 pb-3 border-b border-[#ECECE9]">
              <h2 id="advisors-heading" className="text-[20px] sm:text-[24px] font-bold text-[#18181B]">
                مشاوران تخصصی بام یزد
              </h2>
              <button
                type="button"
                onClick={() => navigate('/contact')}
                className="text-[12.5px] font-medium text-[#52525B] hover:text-[#18181B] inline-flex items-center gap-0.5"
              >
                <span>درباره ما</span>
                <ChevronLeft className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-[#ECECE9]">
              {advisorList.map((adv) => (
                <div
                  key={adv.id}
                  className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
                >
                  <button
                    type="button"
                    onClick={() => openAdvisorModal(adv)}
                    className="flex items-center gap-3.5 text-right min-w-0 group"
                  >
                    <div className="w-12 h-12 rounded-full bg-[#F4F4F2] text-[#18181B] flex items-center justify-center text-sm font-semibold shrink-0">
                      {adv.fullName.slice(0, 1)}
                    </div>
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold text-[#18181B] group-hover:text-[#7D622D] transition-colors flex items-center gap-1">
                        <span>{adv.fullName}</span>
                        <ArrowLeft className="w-3.5 h-3.5 opacity-60" />
                      </div>
                      <div className="text-[12px] text-[#71717A] line-clamp-1">{adv.roleTitle}</div>
                      <div className="text-[12.5px] font-semibold text-[#18181B] mt-0.5 tabular-nums" dir="ltr">
                        {toPersianDigits(adv.phone)}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openAdvisorModal(adv)}
                      className="btn-primary h-10 px-4 text-[13px] flex-1 sm:flex-initial"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>تماس</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openViewingModal({ advisorId: adv.id })}
                      className="btn-secondary h-10 px-4 text-[13px] flex-1 sm:flex-initial"
                    >
                      مشاوره
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
