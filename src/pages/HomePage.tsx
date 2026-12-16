import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Box,
  Building2,
  ChevronLeft,
  Cpu,
  Home,
  Layers,
  MapPin,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Trees,
  Warehouse,
} from 'lucide-react';
import { PropertyCard } from '../components/PropertyCard';
import { EmptyState, PropertyCardsSkeleton } from '../components/ToastHost';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import type { PropertyType } from '../types';
import { BRAND_ADVISORS_PUBLIC, toPersianDigits } from '../utils/propertyLogic';

const MAP_CARD_BG = '/src/assets/images/prop_villa_golestan_1796828170281.jpg';
const OWNER_KEYS_BANNER = '/src/assets/images/banner_owner_keys_1796828170878.jpg';

type HomeCategoryId = '' | 'house' | 'apartment' | 'villa' | 'land';

const HOME_CATEGORIES: { id: HomeCategoryId; label: string; icon: typeof Home }[] = [
  { id: '', label: 'همه املاک', icon: Layers },
  { id: 'house', label: 'خانه', icon: Home },
  { id: 'apartment', label: 'آپارتمان', icon: Building2 },
  { id: 'villa', label: 'ویلا', icon: Warehouse },
  { id: 'land', label: 'زمین', icon: Trees },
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
    () => properties.find((p) => p.tour3d && p.tour3d.rooms.length > 0),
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
    return prioritized.slice(0, 8);
  }, [properties, selectedCategory]);

  const newestProperties = useMemo(() => {
    const featuredIds = new Set(featuredProperties.slice(0, 4).map((p) => p.id));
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
    <main className="pb-12">
      {/* 1. Iconic Sunlit Yazd Windcatcher Sunset Hero + Overlapping Floating Pill Search */}
      <YazdPageHero
        mode="home"
        leftAction="bell"
        rightAction="profile"
        overlapSlot={
          <form
            onSubmit={handleHeroSearch}
            className="search-pill-shell h-[54px] sm:h-[60px] max-w-2xl mx-auto px-2 flex items-center gap-2"
          >
            {/* Right side (in RTL): Filter Sliders Shortcut */}
            <button
              type="button"
              onClick={() => navigate(selectedCategory ? `/search?type=${selectedCategory}` : '/search')}
              aria-label="باز کردن فیلترهای پیشرفته جستجو"
              className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-[#F5EBE0] hover:bg-[#ECDEC9] text-[#7D5726] flex items-center justify-center shrink-0 transition-colors"
            >
              <SlidersHorizontal className="w-[18px] h-[18px]" />
            </button>

            {/* Center: Search Query Input */}
            <input
              type="search"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              placeholder="جستجو در بین هزاران ملک..."
              aria-label="جستجوی ملک در یزد"
              className="flex-1 min-w-0 bg-transparent text-[#2C2118] placeholder:text-[#9C8977] text-sm sm:text-[15px] font-medium px-2 focus:outline-none"
            />

            {/* Left side (in RTL): Bright Honey-Gold Circular Search Button (Matching Screenshot 1) */}
            <button
              type="submit"
              aria-label="جستجوی املاک"
              className="gold-gradient-bright h-10 sm:h-11 px-4 sm:px-6 rounded-full flex items-center justify-center gap-2 shrink-0 font-extrabold text-sm"
            >
              <Search className="w-[18px] h-[18px] text-[#2A1D0D]" strokeWidth={2.4} />
              <span className="hidden sm:inline text-[#2A1D0D]">جستجو</span>
            </button>
          </form>
        }
      >
        {/* Centerpiece Hero Copy (Exact Hierarchy from Screenshot 1) */}
        <div className="text-center max-w-2xl mx-auto pt-0.5 sm:pt-3 pb-1 sm:pb-2 space-y-2 sm:space-y-4">
          <div className="flex items-center justify-center gap-3 text-[11px] sm:text-xs font-semibold text-[#FCE9C0]">
            <span className="w-10 sm:w-14 h-[1px] bg-gradient-to-l from-[#F4C43F] to-transparent" />
            <span>بزرگترین مرجع املاک یزد</span>
            <span className="w-10 sm:w-14 h-[1px] bg-gradient-to-r from-[#F4C43F] to-transparent" />
          </div>

          <h1 className="text-[26px] sm:text-[42px] lg:text-[48px] font-extrabold text-white leading-[1.24] drop-shadow-[0_4px_14px_rgba(24,14,4,0.5)]">
            خانه ایده‌آل شما
            <br />
            در قلب <span className="text-[#F6C84C]">یزد</span>
          </h1>

          {/* 3-Item Feature Strip (جستجوی هوشمند | بازدید مجازی | مشاوره تخصصی) */}
          <div className="pt-1 sm:pt-3 grid grid-cols-3 items-center max-w-md sm:max-w-lg mx-auto divide-x divide-x-reverse divide-[#F4C43F]/40">
            <button
              type="button"
              onClick={openAiConsultant}
              className="group px-2 py-1 flex flex-col items-center gap-1.5 text-white/95 hover:text-[#F6C84C] transition-colors"
            >
              <Cpu className="w-5 h-5 sm:w-6 sm:h-6 text-[#FBE29D] group-hover:scale-110 transition-transform" strokeWidth={1.7} />
              <span className="text-[11px] sm:text-xs font-semibold whitespace-nowrap drop-shadow-xs">
                جستجوی هوشمند
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                navigate(
                  firstTourProperty
                    ? `/property/${firstTourProperty.slug || firstTourProperty.id}`
                    : '/search'
                )
              }
              className="group px-2 py-1 flex flex-col items-center gap-1.5 text-white/95 hover:text-[#F6C84C] transition-colors"
            >
              <span className="inline-flex items-center justify-center text-[#FBE29D] text-[13px] sm:text-[15px] font-extrabold tracking-tight group-hover:scale-110 transition-transform">
                360°
              </span>
              <span className="text-[11px] sm:text-xs font-semibold whitespace-nowrap drop-shadow-xs">
                بازدید مجازی
              </span>
            </button>

            <button
              type="button"
              onClick={() => openAdvisorModal(advisorList[0])}
              className="group px-2 py-1 flex flex-col items-center gap-1.5 text-white/95 hover:text-[#F6C84C] transition-colors"
            >
              <Box className="w-5 h-5 sm:w-6 sm:h-6 text-[#FBE29D] group-hover:scale-110 transition-transform" strokeWidth={1.7} />
              <span className="text-[11px] sm:text-xs font-semibold whitespace-nowrap drop-shadow-xs">
                مشاوره تخصصی
              </span>
            </button>
          </div>
        </div>
      </YazdPageHero>

      {/* Main Content Container */}
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-3.5 sm:pt-7 space-y-4 sm:space-y-11">
        {/* 2. 5-Tile Category Row (Exact Screenshot 1 layout: همه املاک gold active + خانه + آپارتمان + ویلا + زمین) */}
        <section aria-label="دسته‌بندی سریع املاک">
          <div className="grid grid-cols-5 gap-2 sm:gap-3.5 max-w-3xl mx-auto">
            {HOME_CATEGORIES.map((cat) => {
              const Icon = cat.icon;
              const active = selectedCategory === cat.id;
              return (
                <button
                  key={cat.label}
                  type="button"
                  onClick={() => setSelectedCategory(cat.id)}
                  aria-pressed={active}
                  className={`rounded-[16px] sm:rounded-[22px] py-2.5 sm:py-4 px-1 sm:px-3 flex flex-col items-center justify-center gap-1 sm:gap-2 transition-all ${
                    active
                      ? 'gold-gradient-bright text-[#2A1D0D]'
                      : 'porcelain-tile text-[#4A392C] hover:border-[#DFB459]'
                  }`}
                >
                  <Icon
                    className={`w-5 h-5 sm:w-7 sm:h-7 ${
                      active ? 'text-[#2A1D0D]' : 'text-[#A87314]'
                    }`}
                    strokeWidth={1.7}
                  />
                  <span
                    className={`text-[10.5px] sm:text-[13px] whitespace-nowrap ${
                      active ? 'font-extrabold text-[#2A1D0D]' : 'font-bold text-[#3B2D21]'
                    }`}
                  >
                    {cat.label}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 3. Panoramic "جستجو روی نقشه یزد" Discovery Banner Card (Matches Screenshot 1!) */}
        <section aria-label="جستجو روی نقشه یزد">
          <div className="relative rounded-[22px] sm:rounded-[24px] overflow-hidden border border-[#EADBC8] bg-[#FAF2E7] shadow-[0_10px_28px_-10px_rgba(130,92,42,0.2)] min-h-[120px] sm:min-h-[176px] flex items-center">
            {/* Left Side Cityscape Visual */}
            <div className="absolute inset-y-0 left-0 w-[58%] overflow-hidden">
              <img
                src={MAP_CARD_BG}
                alt="نمای هوایی محله‌های یزد روی نقشه"
                referrerPolicy="no-referrer"
                loading="lazy"
                className="w-full h-full object-cover object-center scale-105"
              />
              {/* Warm sunlit golden amber glow over map graphic */}
              <div
                aria-hidden="true"
                className="absolute inset-0"
                style={{
                  background:
                    'linear-gradient(90deg, rgba(160,96,24,0.28) 0%, rgba(214,148,40,0.22) 50%, rgba(250,242,231,0.97) 92%, #FAF2E7 100%)',
                }}
              />

              {/* Glowing Golden Map Pin & Concentric Rings (Exact Screenshot 1 Focal Graphic) */}
              <div
                aria-hidden="true"
                className="absolute left-[26%] sm:left-[34%] top-1/2 -translate-y-1/2 flex items-center justify-center"
              >
                <span className="absolute w-24 h-24 sm:w-28 sm:h-28 rounded-full border border-[#F8D14E]/45 bg-[#F8D14E]/12 animate-pulse" />
                <span className="absolute w-16 h-16 sm:w-18 sm:h-18 rounded-full border-2 border-[#F8D14E]/75 bg-[#F8D14E]/20" />
                <div className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-full gold-gradient-bright flex items-center justify-center shadow-[0_0_24px_rgba(248,209,78,0.85)]">
                  <MapPin className="w-5 h-5 sm:w-6 sm:h-6 text-[#2A1D0D] fill-[#FFF4CC]" strokeWidth={2.2} />
                </div>
              </div>
            </div>

            {/* Right Side Text & Burnished Bronze CTA */}
            <div className="relative z-10 w-[62%] sm:w-[52%] p-3.5 sm:p-7 space-y-1 sm:space-y-2.5">
              <h2 className="text-[16px] sm:text-2xl font-extrabold text-[#2C2118] leading-snug">
                جستجو روی نقشه یزد
              </h2>
              <p className="text-[11px] sm:text-sm text-[#6E5C4C] leading-relaxed">
                مشاهده املاک در محله‌های مختلف
                <span className="hidden sm:inline"> صفائیه، بلوار جمهوری، آزادشهر و فهادان</span>
              </p>
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => navigate('/search?view=map')}
                  className="gold-gradient-deep h-8 sm:h-11 px-4 sm:px-6 rounded-full text-[11px] sm:text-sm font-extrabold inline-flex items-center gap-1.5"
                >
                  <span>ورود به نقشه</span>
                  <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 4. "پیشنهاد ویژه" Section (Matches Screenshot 1 with horizontal swipe on mobile & 4-col grid on desktop) */}
        <section aria-labelledby="featured-heading" className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-full bg-[#FBEBD0] border border-[#E7C67E] flex items-center justify-center shrink-0">
                <Award className="w-4.5 h-4.5 text-[#C68914]" />
              </span>
              <h2 id="featured-heading" className="text-lg sm:text-2xl font-extrabold text-[#2C2118]">
                پیشنهاد ویژه
              </h2>
            </div>

            <button
              type="button"
              onClick={() =>
                navigate(selectedCategory ? `/search?type=${selectedCategory}` : '/search')
              }
              className="inline-flex items-center gap-1 text-xs sm:text-sm font-bold text-[#6E5C4C] hover:text-[#A87314] transition-colors"
            >
              <span>مشاهده همه</span>
              <ChevronLeft className="w-4 h-4 text-[#C69022]" />
            </button>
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
            <div className="flex lg:grid lg:grid-cols-4 gap-3.5 sm:gap-5 overflow-x-auto lg:overflow-visible no-scrollbar snap-x snap-mandatory pb-2 lg:pb-0 -mx-4 px-4 lg:mx-0 lg:px-0">
              {featuredProperties.map((prop) => (
                <div
                  key={prop.id}
                  className="w-[76vw] sm:w-[300px] lg:w-auto shrink-0 snap-start"
                >
                  <PropertyCard property={prop} variant="vertical" />
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 5. Newest Listings Section */}
        {!propertiesLoading && newestProperties.length > 0 && (
          <section aria-labelledby="newest-heading" className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 id="newest-heading" className="text-lg sm:text-2xl font-extrabold text-[#2C2118]">
                  جدیدترین املاک ثبت‌شده در یزد
                </h2>
                <p className="text-xs text-[#7D6B59] mt-0.5">
                  تازه‌ترین فایل‌های مسکونی، ویلایی و زمین با اطلاعات شفاف سند
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/search?sort=newest')}
                className="btn-secondary h-9 px-3.5 text-xs"
              >
                <span>مشاهده بیشتر</span>
                <ChevronLeft className="w-3.5 h-3.5 text-[#C69022]" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
              {newestProperties.map((prop) => (
                <PropertyCard key={prop.id} property={prop} variant="vertical" />
              ))}
            </div>
          </section>
        )}

        {/* 6. Owner Submission Warm Espresso & Gold Banner */}
        <section aria-label="ثبت ملک توسط مالک">
          <div className="relative rounded-[24px] overflow-hidden bg-[#2C2118] border border-[#C69022]/30 shadow-[0_12px_30px_-10px_rgba(44,33,24,0.35)] flex flex-col md:flex-row items-center justify-between">
            <div className="relative z-10 p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5 w-full md:w-2/3">
              <div className="space-y-1.5">
                <div className="text-[11px] font-bold text-[#F5C74F]">
                  ثبت رایگان + تور سه‌بعدی هوشمند
                </div>
                <h2 className="text-lg sm:text-2xl font-extrabold text-white">
                  مالک هستید؟ ملک خود را در بام یزد ثبت کنید
                </h2>
                <p className="text-xs sm:text-sm text-[#DFD0BF] leading-6 max-w-xl">
                  شماره تماس شما کاملاً محرمانه می‌ماند و می‌توانید با دوربین گوشی، نمای سه‌بعدی
                  اتاق‌های ملک را برای خریداران واقعی بسازید.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/submit')}
                className="btn-accent shrink-0 h-11 px-6 text-sm"
              >
                <Plus className="w-4 h-4" strokeWidth={2.5} />
                <span>ثبت ملک</span>
              </button>
            </div>

            <div className="relative w-full md:w-1/3 h-36 md:h-auto md:self-stretch shrink-0 overflow-hidden">
              <img
                src={OWNER_KEYS_BANNER}
                alt="کلید خانه روی سنگ تراورتن"
                referrerPolicy="no-referrer"
                loading="lazy"
                className="w-full h-full object-cover"
              />
              <div className="hidden md:block absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-[#2C2118] to-transparent" />
            </div>
          </div>
        </section>

        {/* 7. Clickable Real Brand Advisors */}
        <section aria-labelledby="advisors-heading" className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 id="advisors-heading" className="text-lg sm:text-2xl font-extrabold text-[#2C2118]">
                مشاوران تخصصی بام یزد
              </h2>
              <p className="text-xs text-[#7D6B59] mt-0.5">
                برای مشاهده شماره تماس، کپی سریع یا گفتگو در واتساپ روی نام هر مشاور کلیک کنید
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/contact')}
              className="btn-ghost h-9 px-3 text-xs sm:text-sm"
            >
              <span>درباره مجموعه</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
            {advisorList.map((adv) => (
              <div
                key={adv.id}
                className="card-luxury card-luxury-hover p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <button
                  type="button"
                  onClick={() => openAdvisorModal(adv)}
                  className="flex items-center gap-3.5 text-right min-w-0 group"
                >
                  <div className="w-12 h-12 rounded-2xl gold-gradient-deep flex items-center justify-center text-base font-extrabold shrink-0">
                    {adv.fullName.slice(0, 1)}
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-base font-extrabold text-[#2C2118] group-hover:text-[#A87314] transition-colors flex items-center gap-1.5">
                      <span>{adv.fullName}</span>
                      <ArrowLeft className="w-3.5 h-3.5 text-[#C69022] opacity-75 group-hover:-translate-x-0.5 transition-transform" />
                    </h3>
                    <p className="text-xs text-[#6E5C4C] mt-0.5 line-clamp-1">{adv.roleTitle}</p>
                    <div className="text-sm font-bold text-[#8C5C0C] mt-1 tabular-nums" dir="ltr">
                      {toPersianDigits(adv.phone)}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => openAdvisorModal(adv)}
                    className="btn-primary flex-1 sm:flex-initial h-10 px-4 text-xs"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>اطلاعات تماس</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openViewingModal({ advisorId: adv.id })}
                    className="btn-secondary flex-1 sm:flex-initial h-10 px-4 text-xs"
                  >
                    درخواست مشاوره
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}
