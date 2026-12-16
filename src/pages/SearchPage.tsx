import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpDown,
  Bookmark,
  Filter,
  LayoutGrid,
  LayoutList,
  MapPin,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { PropertyCard } from '../components/PropertyCard';
import { EmptyState } from '../components/ToastHost';
import { YazdMap } from '../components/YazdMap';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import type { DealType, PropertyFilters, PropertyType } from '../types';
import {
  ALL_AMENITIES,
  DEAL_TYPE_LABELS,
  PROPERTY_TYPE_LABELS,
  filterAndSortProperties,
  formatTomanCompact,
  parseFiltersFromQuery,
  serializeFiltersToQuery,
  toPersianDigits,
} from '../utils/propertyLogic';

const PRICE_RANGES = [
  { id: 'all', label: 'قیمت', min: undefined, max: undefined },
  { id: 'u10', label: 'تا ۱۰ میلیارد', min: undefined, max: 10_000_000_000 },
  { id: '10-25', label: '۱۰ تا ۲۵ میلیارد', min: 10_000_000_000, max: 25_000_000_000 },
  { id: '25-50', label: '۲۵ تا ۵۰ میلیارد', min: 25_000_000_000, max: 50_000_000_000 },
  { id: '50p', label: 'بالای ۵۰ میلیارد', min: 50_000_000_000, max: undefined },
];

export function SearchPage() {
  const {
    search,
    navigate,
    properties,
    propertiesLoading,
    propertiesError,
    refreshProperties,
    neighborhoods,
    user,
    notify,
    openViewingModal,
  } = useApp();

  const filters = useMemo(() => parseFiltersFromQuery(search), [search]);
  const initialMapMode = useMemo(
    () => new URLSearchParams(search).get('view') === 'map',
    [search]
  );

  const [cardLayout, setCardLayout] = useState<'list' | 'grid'>('list');
  const [showMap, setShowMap] = useState<boolean>(initialMapMode);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState(filters.q || '');
  const [draftAdv, setDraftAdv] = useState<PropertyFilters>(filters);

  useEffect(() => {
    setSearchText(filters.q || '');
    setDraftAdv(filters);
  }, [filters]);

  useEffect(() => {
    if (initialMapMode) setShowMap(true);
  }, [initialMapMode]);

  const updateFilters = (patch: Partial<PropertyFilters>) => {
    const merged: PropertyFilters = { ...filters, ...patch };
    const qs = serializeFiltersToQuery(merged);
    navigate(qs ? `/search?${qs}` : '/search', { replace: true });
  };

  const resetAllFilters = () => {
    setSearchText('');
    navigate('/search', { replace: true });
  };

  const results = useMemo(
    () => filterAndSortProperties(properties, filters),
    [properties, filters]
  );

  const currentPriceRangeId = useMemo(() => {
    const found = PRICE_RANGES.find(
      (r) => r.min === filters.minPrice && r.max === filters.maxPrice
    );
    return found ? found.id : 'all';
  }, [filters.minPrice, filters.maxPrice]);

  const activeChips: { key: string; label: string; onRemove: () => void }[] = [];
  if (filters.q) {
    activeChips.push({
      key: 'q',
      label: `جستجو: ${filters.q}`,
      onRemove: () => updateFilters({ q: undefined }),
    });
  }
  if (filters.dealType) {
    activeChips.push({
      key: 'deal',
      label: DEAL_TYPE_LABELS[filters.dealType],
      onRemove: () => updateFilters({ dealType: '' }),
    });
  }
  if (filters.propertyType) {
    activeChips.push({
      key: 'type',
      label: PROPERTY_TYPE_LABELS[filters.propertyType],
      onRemove: () => updateFilters({ propertyType: '' }),
    });
  }
  if (filters.neighborhood) {
    activeChips.push({
      key: 'nb',
      label: `محله: ${filters.neighborhood}`,
      onRemove: () => updateFilters({ neighborhood: undefined }),
    });
  }
  if (filters.minPrice || filters.maxPrice) {
    const label =
      filters.minPrice && filters.maxPrice
        ? `قیمت: ${formatTomanCompact(filters.minPrice)} تا ${formatTomanCompact(filters.maxPrice)}`
        : filters.minPrice
        ? `قیمت از ${formatTomanCompact(filters.minPrice)}`
        : `قیمت تا ${formatTomanCompact(filters.maxPrice)}`;
    activeChips.push({
      key: 'price',
      label,
      onRemove: () => updateFilters({ minPrice: undefined, maxPrice: undefined }),
    });
  }
  if (filters.minArea || filters.maxArea) {
    activeChips.push({
      key: 'area',
      label: `متراژ: ${toPersianDigits(filters.minArea || 0)} تا ${
        filters.maxArea ? toPersianDigits(filters.maxArea) : 'نامحدود'
      } متر`,
      onRemove: () => updateFilters({ minArea: undefined, maxArea: undefined }),
    });
  }
  if (filters.bedrooms) {
    activeChips.push({
      key: 'beds',
      label: `حداقل ${toPersianDigits(filters.bedrooms)} خواب`,
      onRemove: () => updateFilters({ bedrooms: undefined }),
    });
  }
  if (filters.amenities && filters.amenities.length > 0) {
    filters.amenities.forEach((am) => {
      const found = ALL_AMENITIES.find((a) => a.id === am);
      activeChips.push({
        key: `am-${am}`,
        label: found?.label || am,
        onRemove: () =>
          updateFilters({
            amenities: filters.amenities?.filter((x) => x !== am),
          }),
      });
    });
  }

  const handleSaveSearch = async () => {
    if (!user) {
      notify('برای ذخیره جستجو در حساب خود، ابتدا وارد حساب کاربری شوید.', 'info');
      navigate('/auth');
      return;
    }
    const labelParts = [
      filters.propertyType ? PROPERTY_TYPE_LABELS[filters.propertyType] : 'همه املاک',
      filters.dealType ? DEAL_TYPE_LABELS[filters.dealType] : '',
      filters.neighborhood || 'یزد',
    ].filter(Boolean);
    try {
      await api.saveSearch({
        name: labelParts.join(' · '),
        filters: filters as Record<string, unknown>,
      });
      notify('جستجو در حساب کاربری شما ذخیره شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره جستجو.', 'error');
    }
  };

  return (
    <main className="pb-12">
      {/* 1. Sunlit Yazd Search Hero Header + Overlapping Pill Search (Matches Screenshot 3) */}
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="favorites"
        backFallback="/"
        overlapSlot={
          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateFilters({ q: searchText.trim() || undefined });
            }}
            className="search-pill-shell h-[52px] sm:h-[58px] max-w-2xl mx-auto px-2 flex items-center gap-2"
          >
            <button
              type="button"
              onClick={() => {
                setDraftAdv(filters);
                setDrawerOpen(true);
              }}
              aria-label="فیلترهای پیشرفته"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[#F5EBE0] hover:bg-[#ECDEC9] text-[#7D5726] flex items-center justify-center shrink-0 transition-colors"
            >
              <SlidersHorizontal className="w-[17px] h-[17px]" />
            </button>

            <input
              type="search"
              value={searchText}
              onChange={(e) => {
                setSearchText(e.target.value);
                updateFilters({ q: e.target.value || undefined });
              }}
              placeholder="جستجو در بین املاک یزد..."
              aria-label="جستجوی عنوان یا محله"
              className="flex-1 min-w-0 bg-transparent text-[#2C2118] placeholder:text-[#9C8977] text-sm font-medium px-2 focus:outline-none"
            />

            <button
              type="submit"
              aria-label="اعمال جستجو"
              className="gold-gradient-bright h-9 sm:h-10 px-4 sm:px-5 rounded-full flex items-center justify-center gap-1.5 shrink-0 font-extrabold text-sm"
            >
              <Search className="w-[17px] h-[17px] text-[#2A1D0D]" strokeWidth={2.4} />
              <span className="hidden sm:inline text-[#2A1D0D]">جستجو</span>
            </button>
          </form>
        }
      >
        <div className="text-center pb-2 space-y-1">
          <h1 className="text-[24px] sm:text-[32px] font-extrabold text-white drop-shadow-[0_2px_10px_rgba(24,14,4,0.48)]">
            نتایج جستجو
          </h1>
          <p className="text-xs sm:text-sm font-semibold text-white/90 tabular-nums drop-shadow-xs">
            <span className="text-[#F6C84C] font-extrabold ml-1">
              {toPersianDigits(results.length)}
            </span>
            ملک در یزد
            {filters.neighborhood ? ` · محدوده ${filters.neighborhood}` : ''}
          </p>
        </div>
      </YazdPageHero>

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4 sm:pt-6 space-y-4 sm:space-y-5">
        {/* 2. Horizontal Filter Chips Row (Matches Screenshot 3: فیلترها gold active, قیمت ▾, محدوده ▾, نوع ملک ▾, نقشه) */}
        <section
          aria-label="فیلترهای سریع جستجو"
          className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar py-0.5"
        >
          {/* Solid Honey-Gold Filters Pill */}
          <button
            type="button"
            onClick={() => {
              setDraftAdv(filters);
              setDrawerOpen(true);
            }}
            className="gold-gradient-bright shrink-0 h-8 sm:h-10 px-2.5 sm:px-4 rounded-full text-[11px] sm:text-sm font-extrabold inline-flex items-center gap-1 sm:gap-1.5"
          >
            <Filter className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#2A1D0D]" />
            <span>فیلترها</span>
            {activeChips.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-[#2A1D0D]/15 text-[10px] tabular-nums">
                {toPersianDigits(activeChips.length)}
              </span>
            )}
          </button>

          {/* قیمت ▾ */}
          <select
            aria-label="فیلتر قیمت"
            value={currentPriceRangeId}
            onChange={(e) => {
              const found = PRICE_RANGES.find((r) => r.id === e.target.value);
              updateFilters({ minPrice: found?.min, maxPrice: found?.max });
            }}
            className="select-luxury shrink-0 h-8 sm:h-10 !pl-6 !pr-2.5 sm:!pl-8 sm:!pr-3.5 rounded-full bg-[#FCF8F3] border-[#E7D8C5] text-[11px] sm:text-xs font-bold text-[#2C2118] shadow-[0_4px_12px_-6px_rgba(130,92,42,0.18)]"
          >
            {PRICE_RANGES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>

          {/* محدوده ▾ */}
          <select
            aria-label="انتخاب محله"
            value={filters.neighborhood || ''}
            onChange={(e) => updateFilters({ neighborhood: e.target.value || undefined })}
            className="select-luxury shrink-0 h-8 sm:h-10 !pl-6 !pr-2.5 sm:!pl-8 sm:!pr-3.5 rounded-full bg-[#FCF8F3] border-[#E7D8C5] text-[11px] sm:text-xs font-bold text-[#2C2118] shadow-[0_4px_12px_-6px_rgba(130,92,42,0.18)]"
          >
            <option value="">محدوده</option>
            {neighborhoods.map((nb) => (
              <option key={nb.id} value={nb.name}>
                {nb.name}
              </option>
            ))}
          </select>

          {/* نوع ملک ▾ */}
          <select
            aria-label="نوع ملک"
            value={filters.propertyType || ''}
            onChange={(e) => updateFilters({ propertyType: e.target.value as PropertyType | '' })}
            className="select-luxury shrink-0 h-8 sm:h-10 !pl-6 !pr-2.5 sm:!pl-8 sm:!pr-3.5 rounded-full bg-[#FCF8F3] border-[#E7D8C5] text-[11px] sm:text-xs font-bold text-[#2C2118] shadow-[0_4px_12px_-6px_rgba(130,92,42,0.18)]"
          >
            <option value="">نوع ملک</option>
            {(Object.keys(PROPERTY_TYPE_LABELS) as PropertyType[]).map((k) => (
              <option key={k} value={k}>
                {PROPERTY_TYPE_LABELS[k]}
              </option>
            ))}
          </select>

          {/* نوع معامله ▾ */}
          <select
            aria-label="نوع معامله"
            value={filters.dealType || ''}
            onChange={(e) => updateFilters({ dealType: e.target.value as DealType | '' })}
            className="hidden sm:block select-luxury shrink-0 h-10 rounded-full bg-[#FCF8F3] border-[#E7D8C5] text-xs font-bold text-[#2C2118] shadow-[0_4px_12px_-6px_rgba(130,92,42,0.18)]"
          >
            <option value="">همه معاملات</option>
            {(Object.keys(DEAL_TYPE_LABELS) as DealType[]).map((k) => (
              <option key={k} value={k}>
                {DEAL_TYPE_LABELS[k]}
              </option>
            ))}
          </select>

          {/* Gold-Bordered Map Toggle Pill (نقشه — Matches Screenshot 3!) */}
          <button
            type="button"
            onClick={() => setShowMap((v) => !v)}
            aria-pressed={showMap}
            className={`shrink-0 h-8 sm:h-10 px-2.5 sm:px-4 rounded-full text-[11px] sm:text-xs font-extrabold inline-flex items-center gap-1 sm:gap-1.5 transition-all ${
              showMap
                ? 'gold-gradient-deep text-white'
                : 'bg-[#FCF8F3] border-[1.5px] border-[#DFA322] text-[#A87314] hover:bg-[#FFF8EA]'
            }`}
          >
            <MapPin className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            <span>نقشه</span>
          </button>

          {activeChips.length > 0 && (
            <button
              type="button"
              onClick={resetAllFilters}
              aria-label="پاک کردن همه فیلترها"
              className="shrink-0 h-8 sm:h-10 px-2.5 sm:px-3 rounded-full bg-[#EFE4D6] hover:bg-[#E4D3BE] text-[#5A493A] text-[11px] sm:text-xs font-bold inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              <span className="hidden sm:inline">حذف فیلترها</span>
            </button>
          )}
        </section>

        {/* Active Removable Chips */}
        {activeChips.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {activeChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onRemove}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FCF8F3] border border-[#E5D6C3] hover:border-[#C69022] text-[11px] font-semibold text-[#4A392C] transition-colors"
              >
                <span>{chip.label}</span>
                <X className="w-3 h-3 text-[#A87314]" />
              </button>
            ))}
          </div>
        )}

        {/* 3. Results Count + List/Grid Switcher (Active Gold!) + Sort Pill (Matches Screenshot 3!) */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            {/* List / Grid View Switcher */}
            <div className="inline-flex items-center p-1 rounded-2xl bg-[#FCF8F3] border border-[#EADBC8] shadow-xs">
              <button
                type="button"
                onClick={() => {
                  setCardLayout('grid');
                  setShowMap(false);
                }}
                aria-label="نمایش شبکه‌ای"
                aria-pressed={cardLayout === 'grid'}
                className={`w-8 h-8 rounded-xl flex items-center justify-center transition-all ${
                  cardLayout === 'grid'
                    ? 'gold-gradient-bright text-[#2A1D0D]'
                    : 'text-[#6E5C4C] hover:text-[#2C2118]'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setCardLayout('list')}
                aria-label="نمایش فهرستی"
                aria-pressed={cardLayout === 'list'}
                className={`w-8 h-8 rounded-xl flex items-center justify-center transition-all ${
                  cardLayout === 'list'
                    ? 'gold-gradient-bright text-[#2A1D0D]'
                    : 'text-[#6E5C4C] hover:text-[#2C2118]'
                }`}
              >
                <LayoutList className="w-4 h-4" />
              </button>
            </div>

            <span className="text-xs sm:text-sm font-bold text-[#4A392C] tabular-nums">
              نمایش: {toPersianDigits(results.length)} ملک
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSaveSearch}
              className="hidden sm:inline-flex btn-secondary h-9 px-3.5 text-xs"
            >
              <Bookmark className="w-3.5 h-3.5 text-[#C69022]" />
              <span>ذخیره جستجو</span>
            </button>

            <div className="relative flex items-center">
              <ArrowUpDown className="w-3.5 h-3.5 text-[#C69022] absolute right-3 pointer-events-none" />
              <select
                id="sort-select"
                aria-label="مرتب‌سازی نتایج"
                value={filters.sort || 'newest'}
                onChange={(e) =>
                  updateFilters({ sort: e.target.value as PropertyFilters['sort'] })
                }
                className="select-luxury h-9 pr-8 rounded-full bg-[#FCF8F3] border-[#E7D8C5] text-xs font-bold text-[#2C2118]"
              >
                <option value="newest">جدیدترین</option>
                <option value="price_asc">ارزان‌ترین</option>
                <option value="price_desc">گران‌ترین</option>
                <option value="area_desc">بیشترین متراژ</option>
              </select>
            </div>
          </div>
        </div>

        {/* 4. Interactive Map Panel (On mobile toggled by نقشه button; on desktop split-view alongside list!) */}
        {propertiesLoading ? (
          <div className="space-y-3.5">
            {[1, 2, 3].map((n) => (
              <div key={n} className="card-luxury h-36 animate-pulse bg-[#EFE4D6]/70" />
            ))}
          </div>
        ) : propertiesError ? (
          <EmptyState
            title="خطا در دریافت اطلاعات"
            description={propertiesError}
            actionLabel="تلاش مجدد"
            onAction={refreshProperties}
          />
        ) : results.length === 0 ? (
          <EmptyState
            title="ملکی با این فیلترها پیدا نشد"
            description="بازه قیمت یا برخی فیلترهای تکمیلی را آزادتر کنید یا از مشاوران بام یزد مشاوره اختصاصی بگیرید."
            actionLabel="پاک کردن فیلترها"
            onAction={resetAllFilters}
          />
        ) : (
          <div
            className={`grid grid-cols-1 gap-5 ${
              cardLayout === 'list' ? 'lg:grid-cols-12' : ''
            }`}
          >
            {/* Mobile-only Interactive Map when نقشه is toggled ON */}
            {showMap && (
              <div className="lg:hidden">
                <div className="card-luxury p-2 overflow-hidden">
                  <YazdMap
                    properties={results}
                    selectedId={selectedId}
                    onSelectProperty={(p) => setSelectedId(p.id)}
                    onOpenProperty={(p) => navigate(`/property/${p.slug || p.id}`)}
                    heightClass="h-[340px]"
                  />
                </div>
              </div>
            )}

            {/* Property Cards Stream */}
            <div
              className={
                cardLayout === 'grid'
                  ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 sm:gap-5'
                  : 'lg:col-span-7 space-y-3.5'
              }
            >
              {results.map((prop) => (
                <PropertyCard
                  key={prop.id}
                  property={prop}
                  variant={cardLayout === 'grid' ? 'vertical' : 'horizontal'}
                  highlighted={selectedId === prop.id}
                  onMouseEnter={() => setSelectedId(prop.id)}
                />
              ))}
            </div>

            {/* Desktop Sticky Map Column (Always visible in desktop list mode, or toggled) */}
            {cardLayout === 'list' && (
              <div className="hidden lg:block lg:col-span-5">
                <div className="sticky top-[116px] card-luxury p-2.5 overflow-hidden">
                  <YazdMap
                    properties={results}
                    selectedId={selectedId}
                    onSelectProperty={(p) => setSelectedId(p.id)}
                    onOpenProperty={(p) => navigate(`/property/${p.slug || p.id}`)}
                    heightClass="h-[580px]"
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Consultation Banner */}
        <div className="rounded-[24px] bg-[#2C2118] text-white p-5 sm:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border border-[#C69022]/30">
          <div>
            <h2 className="text-base sm:text-lg font-extrabold">
              فایل دقیق مدنظرتان را پیدا نکردید؟
            </h2>
            <p className="text-xs sm:text-sm text-[#DFD0BF] mt-1">
              بودجه و محله دلخواه را ثبت کنید تا مشاوران بام یزد فایل‌های اختصاصی را معرفی کنند.
            </p>
          </div>
          <button
            type="button"
            onClick={() => openViewingModal()}
            className="btn-accent h-11 px-6 text-sm shrink-0"
          >
            درخواست مشاوره اختصاصی
          </button>
        </div>
      </div>

      {/* Advanced Filters Warm Porcelain Bottom Sheet / Modal */}
      {drawerOpen && (
        <div
          className="fixed inset-0 z-[60] bg-[#241A12]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="adv-filters-title"
          onClick={() => setDrawerOpen(false)}
        >
          <div
            className="w-full sm:max-w-xl bg-[#FCF8F3] border border-[#E5D6C3] rounded-t-[28px] sm:rounded-[24px] max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
              <span className="w-10 h-1 rounded-full bg-[#D7C3AA]" />
            </div>

            <div className="px-5 py-3.5 border-b border-[#EFE2D2] flex items-center justify-between">
              <h2 id="adv-filters-title" className="text-base font-extrabold text-[#2C2118]">
                فیلترهای پیشرفته املاک یزد
              </h2>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="بستن فیلترهای پیشرفته"
                className="w-9 h-9 rounded-full bg-[#F2E7DA] hover:bg-[#E7D6C2] flex items-center justify-center"
              >
                <X className="w-4 h-4 text-[#2C2118]" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="min-price" className="block text-xs font-bold text-[#5A493A] mb-1.5">
                    حداقل قیمت / رهن (تومان)
                  </label>
                  <input
                    id="min-price"
                    type="number"
                    min={0}
                    step={500000000}
                    value={draftAdv.minPrice || ''}
                    onChange={(e) =>
                      setDraftAdv((prev) => ({
                        ...prev,
                        minPrice: e.target.value ? Number(e.target.value) : undefined,
                      }))
                    }
                    placeholder="مثلاً 5000000000"
                    className="input-luxury h-11 px-3 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="max-price" className="block text-xs font-bold text-[#5A493A] mb-1.5">
                    حداکثر قیمت / رهن (تومان)
                  </label>
                  <input
                    id="max-price"
                    type="number"
                    min={0}
                    step={500000000}
                    value={draftAdv.maxPrice || ''}
                    onChange={(e) =>
                      setDraftAdv((prev) => ({
                        ...prev,
                        maxPrice: e.target.value ? Number(e.target.value) : undefined,
                      }))
                    }
                    placeholder="مثلاً 50000000000"
                    className="input-luxury h-11 px-3 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="min-area" className="block text-xs font-bold text-[#5A493A] mb-1.5">
                    حداقل متراژ (متر)
                  </label>
                  <input
                    id="min-area"
                    type="number"
                    min={0}
                    value={draftAdv.minArea || ''}
                    onChange={(e) =>
                      setDraftAdv((prev) => ({
                        ...prev,
                        minArea: e.target.value ? Number(e.target.value) : undefined,
                      }))
                    }
                    className="input-luxury h-11 px-3 tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="max-area" className="block text-xs font-bold text-[#5A493A] mb-1.5">
                    حداکثر متراژ (متر)
                  </label>
                  <input
                    id="max-area"
                    type="number"
                    min={0}
                    value={draftAdv.maxArea || ''}
                    onChange={(e) =>
                      setDraftAdv((prev) => ({
                        ...prev,
                        maxArea: e.target.value ? Number(e.target.value) : undefined,
                      }))
                    }
                    className="input-luxury h-11 px-3 tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="min-beds" className="block text-xs font-bold text-[#5A493A] mb-1.5">
                    حداقل تعداد خواب
                  </label>
                  <select
                    id="min-beds"
                    value={draftAdv.bedrooms || ''}
                    onChange={(e) =>
                      setDraftAdv((prev) => ({
                        ...prev,
                        bedrooms: e.target.value ? Number(e.target.value) : undefined,
                      }))
                    }
                    className="select-luxury w-full h-11 text-sm"
                  >
                    <option value="">فرقی نمی‌کند</option>
                    <option value="1">۱ خواب به بالا</option>
                    <option value="2">۲ خواب به بالا</option>
                    <option value="3">۳ خواب به بالا</option>
                    <option value="4">۴ خواب به بالا</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="year-min" className="block text-xs font-bold text-[#5A493A] mb-1.5">
                    حداقل سال ساخت
                  </label>
                  <input
                    id="year-min"
                    type="number"
                    min={1350}
                    max={1406}
                    value={draftAdv.buildYearMin || ''}
                    onChange={(e) =>
                      setDraftAdv((prev) => ({
                        ...prev,
                        buildYearMin: e.target.value ? Number(e.target.value) : undefined,
                      }))
                    }
                    placeholder="مثلاً 1400"
                    className="input-luxury h-11 px-3 tabular-nums"
                  />
                </div>
              </div>

              <div>
                <span className="block text-xs font-bold text-[#5A493A] mb-2">
                  امکانات ساختمان و ویژگی‌های زمین
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    'parking',
                    'elevator',
                    'storage',
                    'balcony',
                    'pool',
                    'garden',
                    'surrounding_built',
                    'inside_urban',
                    'walled',
                    'water_near',
                    'electricity_near',
                    'gas_near',
                    'compact_size',
                    'build_ready',
                    'installment_swap',
                  ]
                    .map((id) => ALL_AMENITIES.find((a) => a.id === id))
                    .filter((x): x is (typeof ALL_AMENITIES)[number] => Boolean(x))
                    .map((am) => {
                      const checked = (draftAdv.amenities || []).includes(am.id);
                      return (
                        <label
                          key={am.id}
                          className={`flex items-center gap-2 px-3 py-2.5 rounded-2xl border text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'gold-gradient-deep border-transparent text-white font-bold'
                              : 'bg-white border-[#E5D6C3] text-[#4A392C] hover:border-[#C69022]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const curr = draftAdv.amenities || [];
                              const next = checked
                                ? curr.filter((x) => x !== am.id)
                                : [...curr, am.id];
                              setDraftAdv((prev) => ({ ...prev, amenities: next }));
                            }}
                            className="accent-[#F4C43F] shrink-0"
                          />
                          <span className="leading-snug">{am.label}</span>
                        </label>
                      );
                    })}
                </div>
              </div>
            </div>

            <div className="p-4 border-t border-[#EFE2D2] bg-[#FCF8F3] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  setDraftAdv({});
                  resetAllFilters();
                  setDrawerOpen(false);
                }}
                className="btn-secondary h-11 px-5 text-sm"
              >
                پاک کردن
              </button>
              <button
                type="button"
                onClick={() => {
                  updateFilters(draftAdv);
                  setDrawerOpen(false);
                }}
                className="btn-primary flex-1 sm:flex-initial h-11 px-7 text-sm"
              >
                اعمال فیلترها
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
