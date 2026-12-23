import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpLeft,
  Calendar,
  GitCompareArrows,
  Heart,
  Phone,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { PropertyCard } from '../components/PropertyCard';
import { EmptyState } from '../components/ToastHost';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import {
  ALL_AMENITIES,
  BRAND_ADVISORS_PUBLIC,
  DEAL_TYPE_LABELS,
  PROPERTY_STATUS_LABELS,
  PROPERTY_TYPE_LABELS,
  calculatePricePerSqm,
  canComparePricesFairly,
  formatNumberFa,
  formatPropertyPrimaryPrice,
  formatTomanCompact,
  getPrimaryArea,
  toPersianDigits,
} from '../utils/propertyLogic';

export function FavoritesPage() {
  const { properties, favoriteIds, navigate, compareIds } = useApp();
  const [sortBy, setSortBy] = useState<'saved' | 'price_asc' | 'price_desc'>('saved');

  const favProperties = useMemo(() => {
    const matched = favoriteIds
      .map((id) => properties.find((p) => p.id === id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (sortBy === 'saved') return matched;
    const dir = sortBy === 'price_asc' ? 1 : -1;
    return [...matched].sort((a, b) => {
      const va = a.priceTotal || a.deposit || 0;
      const vb = b.priceTotal || b.deposit || 0;
      return (va - vb) * dir;
    });
  }, [favoriteIds, properties, sortBy]);

  return (
    <main className="bg-white pb-12">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="profile"
        backFallback="/"
        title="علاقه‌مندی‌های من"
        subtitle={`${toPersianDigits(favProperties.length)} ملک نشان‌شده`}
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'علاقه‌مندی‌ها' }]}
      />

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-5 sm:pt-7 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#ECECE9]">
          <span className="text-xs sm:text-sm font-semibold text-[#52525B] tabular-nums">
            {toPersianDigits(favProperties.length)} ملک
          </span>

          <div className="grid grid-cols-2 sm:flex items-center gap-2">
            <select
              aria-label="مرتب‌سازی علاقه‌مندی‌ها"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="select-luxury h-10 sm:h-9 text-xs font-semibold w-full sm:w-auto"
            >
              <option value="saved">ترتیب ذخیره</option>
              <option value="price_asc">کمترین مبلغ</option>
              <option value="price_desc">بیشترین مبلغ</option>
            </select>

            <button
              type="button"
              onClick={() => navigate('/compare')}
              className="btn-primary h-10 sm:h-9 px-4 text-xs w-full sm:w-auto"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              <span>مقایسه ({toPersianDigits(compareIds.length)})</span>
            </button>
          </div>
        </div>

        {favProperties.length === 0 ? (
          <EmptyState
            title="هنوز ملکی را نشان‌گذاری نکرده‌اید"
            description="با زدن آیکون قلب روی هر آگهی می‌توانید املاک موردعلاقه خود را اینجا نگهداری و مقایسه کنید."
            actionLabel="مشاهده آگهی‌های یزد"
            onAction={() => navigate('/search')}
          />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-7">
            {favProperties.map((prop) => (
              <PropertyCard key={prop.id} property={prop} variant="vertical" />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

interface CompareRowDef {
  label: string;
  values: string[];
  differs: boolean;
  isPrice?: boolean;
  group: 'pricing' | 'specs' | 'legal';
}

export function ComparePage() {
  const {
    properties,
    compareIds,
    toggleCompare,
    clearCompare,
    navigate,
    openViewingModal,
    openAdvisorModal,
  } = useApp();

  const [onlyDifferences, setOnlyDifferences] = useState(false);

  const selected = useMemo(
    () =>
      compareIds
        .map((id) => properties.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .slice(0, 3),
    [compareIds, properties]
  );

  const fairPriceComparison = canComparePricesFairly(selected);

  const rows: CompareRowDef[] = useMemo(() => {
    if (selected.length === 0) return [];
    const build = (
      group: CompareRowDef['group'],
      label: string,
      fn: (p: (typeof selected)[0]) => string,
      isPrice = false
    ): CompareRowDef => {
      const values = selected.map(fn);
      const unique = new Set(values);
      return {
        group,
        label,
        values,
        differs: selected.length > 1 && unique.size > 1,
        isPrice,
      };
    };

    return [
      build('pricing', 'قیمت / شرایط', (p) => formatPropertyPrimaryPrice(p), true),
      build('pricing', 'قیمت هر متر', (p) => {
        const psm = calculatePricePerSqm(p);
        return psm ? formatTomanCompact(psm) : '—';
      }),
      build('pricing', 'نوع معامله', (p) => DEAL_TYPE_LABELS[p.dealType]),
      build('specs', 'نوع ملک', (p) => PROPERTY_TYPE_LABELS[p.propertyType]),
      build('specs', 'محله', (p) => p.neighborhood || '—'),
      build('specs', 'متراژ', (p) => {
        const a = getPrimaryArea(p);
        return a ? `${formatNumberFa(a)} متر` : '—';
      }),
      build('specs', 'متراژ زمین', (p) =>
        p.landArea ? `${formatNumberFa(p.landArea)} متر` : '—'
      ),
      build('specs', 'سال ساخت', (p) => (p.buildYear ? toPersianDigits(p.buildYear) : '—')),
      build('specs', 'اتاق خواب', (p) =>
        p.bedrooms !== undefined ? `${toPersianDigits(p.bedrooms)} خواب` : '—'
      ),
      build('specs', 'پارکینگ', (p) =>
        p.parking !== undefined ? `${toPersianDigits(p.parking)} خودرو` : '—'
      ),
      build('legal', 'نوع سند', (p) => p.deedType || '—'),
      ...(selected.some((p) => p.landUse)
        ? [build('legal', 'کاربری زمین', (p) => p.landUse || '—')]
        : []),
      ...(selected.some((p) => p.frontage || p.alleyWidth)
        ? [
            build('legal', 'بر / معبر', (p) => {
              const parts = [
                p.frontage ? `بر ${toPersianDigits(p.frontage)} م` : '',
                p.alleyWidth ? `معبر ${toPersianDigits(p.alleyWidth)} م` : '',
              ].filter(Boolean);
              return parts.length > 0 ? parts.join(' · ') : '—';
            }),
          ]
        : []),
      ...(selected.some((p) => p.orientation)
        ? [build('legal', 'جهت ملک', (p) => p.orientation || '—')]
        : []),
      build('legal', 'امکانات', (p) =>
        p.amenities.length > 0
          ? p.amenities
              .map((id) => ALL_AMENITIES.find((a) => a.id === id)?.label || id)
              .join('، ')
          : '—'
      ),
      build('legal', 'وضعیت', (p) => PROPERTY_STATUS_LABELS[p.status]),
    ];
  }, [selected]);

  const visibleRows = onlyDifferences && selected.length > 1 ? rows.filter((r) => r.differs) : rows;

  const groupedSections: { id: CompareRowDef['group']; title: string }[] = [
    { id: 'pricing', title: 'قیمت و شرایط معامله' },
    { id: 'specs', title: 'مشخصات فضا و موقعیت' },
    { id: 'legal', title: 'سند و امکانات' },
  ];

  const mobileColsClass =
    selected.length === 1
      ? 'grid-cols-1'
      : selected.length === 2
      ? 'grid-cols-2'
      : 'grid-cols-3';

  return (
    <main className="bg-white pb-12">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="favorites"
        backFallback="/search"
        title="مقایسه املاک"
        subtitle="بررسی کنار هم تا سه ملک برای تصمیم‌گیری دقیق"
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'مقایسه املاک' }]}
      />

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-5 sm:pt-7 space-y-6">
        {selected.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#ECECE9]">
            <div className="flex items-center justify-between sm:justify-start gap-3">
              <span className="text-xs sm:text-sm font-semibold text-[#18181B] tabular-nums">
                {toPersianDigits(selected.length)} از ۳ ملک
              </span>
              {selected.length > 1 && (
                <button
                  type="button"
                  onClick={() => setOnlyDifferences((v) => !v)}
                  aria-pressed={onlyDifferences}
                  className={`h-9 px-3.5 rounded-full text-xs font-semibold transition-colors ${
                    onlyDifferences
                      ? 'bg-[#FCF6E8] text-[#6B5325] border border-[#D9B86A]'
                      : 'bg-[#F4F4F2] text-[#52525B] border border-transparent hover:text-[#18181B]'
                  }`}
                >
                  {onlyDifferences ? 'فقط تفاوت‌ها' : 'نمایش تفاوت‌ها'}
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate('/search')}
                className="btn-secondary h-10 sm:h-9 px-4 text-xs flex-1 sm:flex-initial"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>افزودن ملک</span>
              </button>
              <button
                type="button"
                onClick={clearCompare}
                className="h-10 sm:h-9 px-3.5 rounded-xl text-xs font-medium text-[#71717A] hover:text-[#991B1B] hover:bg-[#FEF2F2] inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>پاک کردن</span>
              </button>
            </div>
          </div>
        )}

        {!fairPriceComparison && (
          <div className="rounded-xl bg-[#FBF8F3] border border-[#E5E5E0] px-4 py-3 flex items-start sm:items-center gap-2.5 text-xs text-[#52525B] leading-6">
            <AlertTriangle className="w-4 h-4 text-[#9A7B3E] shrink-0 mt-0.5 sm:mt-0" />
            <span>
              املاک انتخاب‌شده نوع معامله متفاوت (فروش در برابر رهن و اجاره) دارند؛ بنابراین مقایسه مستقیم قیمت انجام نمی‌شود.
            </span>
          </div>
        )}

        {selected.length === 0 ? (
          <EmptyState
            title="ملکی برای مقایسه انتخاب نشده است"
            description="در صفحه جستجو یا جزئیات هر ملک روی دکمه مقایسه بزنید تا حداکثر سه ملک را کنار هم بسنجید."
            actionLabel="جستجوی املاک"
            onAction={() => navigate('/search')}
          />
        ) : (
          <>
            {/* =================================================================
                MOBILE: Ultra-Clean Unboxed Hairline Side-by-Side Comparison
                ================================================================= */}
            <div className="md:hidden space-y-6">
              {/* Unboxed Property Photo Header Strip */}
              <div className={`grid ${mobileColsClass} gap-2.5`}>
                {selected.map((prop) => (
                  <div key={prop.id} className="space-y-1.5 min-w-0">
                    <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#F4F4F2]">
                      {prop.images[0] && (
                        <img
                          src={prop.images[0].url}
                          alt={prop.title}
                          referrerPolicy="no-referrer"
                          onClick={() => navigate(`/property/${prop.slug || prop.id}`)}
                          className="w-full h-full object-cover"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => toggleCompare(prop.id)}
                        aria-label={`حذف ${prop.title} از مقایسه`}
                        className="absolute top-1.5 left-1.5 w-6 h-6 rounded-full bg-white/95 text-[#18181B] flex items-center justify-center shadow-sm"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/property/${prop.slug || prop.id}`)}
                      className="text-right block w-full text-[11.5px] font-bold text-[#18181B] leading-snug line-clamp-2"
                    >
                      {prop.title}
                    </button>
                    <div className="text-[10.5px] text-[#71717A] truncate">
                      {prop.neighborhood}
                    </div>
                  </div>
                ))}
              </div>

              {/* Clean Hairline Spec Rows Directly on Pure White (zero nested boxes!) */}
              <div className="space-y-6">
                {groupedSections.map((section) => {
                  const sectionRows = visibleRows.filter((r) => r.group === section.id);
                  if (sectionRows.length === 0) return null;
                  return (
                    <section key={section.id} className="space-y-1">
                      <h2 className="text-xs font-bold text-[#18181B] pb-2 border-b border-[#18181B]/15">
                        {section.title}
                      </h2>
                      <div className="divide-y divide-[#F0F0ED]">
                        {sectionRows.map((row) => (
                          <div
                            key={row.label}
                            className={`py-3 space-y-1.5 ${
                              row.differs ? 'bg-[#FAF9F6] -mx-4 px-4' : ''
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-medium text-[#71717A]">
                                {row.label}
                              </span>
                              {row.differs && (
                                <span className="text-[10px] font-semibold text-[#9A7B3E]">
                                  متفاوت
                                </span>
                              )}
                            </div>
                            <div className={`grid ${mobileColsClass} gap-2 items-start`}>
                              {row.values.map((val, idx) => (
                                <div
                                  key={`${row.label}-${idx}`}
                                  className={`text-right tabular-nums leading-snug break-words ${
                                    row.isPrice
                                      ? 'text-[12px] font-extrabold text-[#18181B]'
                                      : val === '—'
                                      ? 'text-[11.5px] text-[#A1A1AA]'
                                      : 'text-[11.5px] font-semibold text-[#18181B]'
                                  }`}
                                >
                                  {val}
                                </div>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>

              {/* Clean Mobile Action Links */}
              <section className="pt-2 border-t border-[#ECECE9] space-y-2">
                <h2 className="text-xs font-bold text-[#18181B]">تماس و بازدید</h2>
                <div className="divide-y divide-[#F0F0ED]">
                  {selected.map((prop) => {
                    const adv = prop.advisor || BRAND_ADVISORS_PUBLIC[0];
                    return (
                      <div key={prop.id} className="py-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#18181B] truncate">
                            {prop.title}
                          </span>
                          <button
                            type="button"
                            onClick={() => navigate(`/property/${prop.slug || prop.id}`)}
                            className="shrink-0 text-[11px] font-semibold text-[#71717A] inline-flex items-center gap-0.5"
                          >
                            <span>مشاهده</span>
                            <ArrowUpLeft className="w-3 h-3" />
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => openAdvisorModal(adv, { property: prop })}
                            className="btn-secondary h-10 text-xs"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            <span>تماس</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openViewingModal({ property: prop })}
                            className="btn-primary h-10 text-xs"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                            <span>بازدید</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* =================================================================
                DESKTOP: Open Gallery-Style Comparison Table
                ================================================================= */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[720px] border-collapse text-right">
                <thead>
                  <tr className="border-b border-[#E5E5E0]">
                    <th className="sticky right-0 z-10 bg-white w-44 pb-5 pl-4 text-xs font-semibold text-[#71717A] align-bottom">
                      ویژگی
                    </th>
                    {selected.map((prop) => (
                      <th key={prop.id} className="pb-5 px-4 align-top min-w-[230px]">
                        <div className="space-y-2.5">
                          <div className="relative aspect-[4/3] rounded-xl overflow-hidden bg-[#F4F4F2]">
                            {prop.images[0] && (
                              <img
                                src={prop.images[0].url}
                                alt={prop.title}
                                referrerPolicy="no-referrer"
                                onClick={() => navigate(`/property/${prop.slug || prop.id}`)}
                                className="w-full h-full object-cover cursor-pointer hover:scale-[1.02] transition-transform duration-500"
                              />
                            )}
                            <button
                              type="button"
                              onClick={() => toggleCompare(prop.id)}
                              aria-label={`حذف ${prop.title} از مقایسه`}
                              className="absolute top-2.5 left-2.5 w-7 h-7 rounded-full bg-white/95 text-[#18181B] flex items-center justify-center shadow-sm hover:bg-white transition-colors"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`/property/${prop.slug || prop.id}`)}
                            className="text-[15px] font-bold text-[#18181B] hover:text-[#7D622D] text-right block transition-colors"
                          >
                            {prop.title}
                          </button>
                          <div className="text-xs font-normal text-[#71717A]">
                            {prop.neighborhood}، {prop.city}
                          </div>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row) => (
                    <tr
                      key={row.label}
                      className={`border-b border-[#F0F0ED] text-sm ${
                        row.differs && !row.isPrice ? 'bg-[#FAF9F6]' : 'bg-white'
                      }`}
                    >
                      <td
                        className={`sticky right-0 z-10 py-3.5 pl-4 text-[13px] font-medium text-[#71717A] ${
                          row.differs && !row.isPrice ? 'bg-[#FAF9F6]' : 'bg-white'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <span>{row.label}</span>
                          {row.differs && !row.isPrice && (
                            <span className="text-[10.5px] font-semibold text-[#9A7B3E]">
                              متفاوت
                            </span>
                          )}
                        </span>
                      </td>
                      {row.values.map((val, idx) => (
                        <td
                          key={idx}
                          className={`py-3.5 px-4 tabular-nums ${
                            row.isPrice
                              ? 'text-[15px] font-extrabold text-[#18181B]'
                              : val === '—'
                              ? 'text-[#A1A1AA]'
                              : 'text-[#18181B] font-medium'
                          }`}
                        >
                          {val}
                        </td>
                      ))}
                    </tr>
                  ))}
                  <tr>
                    <td className="sticky right-0 z-10 bg-white pt-5 pl-4 text-xs font-medium text-[#71717A]" />
                    {selected.map((prop) => {
                      const adv = prop.advisor || BRAND_ADVISORS_PUBLIC[0];
                      return (
                        <td key={prop.id} className="pt-5 px-4">
                          <div className="flex flex-col gap-2">
                            <button
                              type="button"
                              onClick={() => navigate(`/property/${prop.slug || prop.id}`)}
                              className="btn-primary h-10 text-xs"
                            >
                              مشاهده جزئیات
                            </button>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => openAdvisorModal(adv, { property: prop })}
                                className="btn-secondary flex-1 h-9 text-xs"
                              >
                                <Phone className="w-3.5 h-3.5" />
                                <span>تماس</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openViewingModal({ property: prop })}
                                className="btn-secondary flex-1 h-9 text-xs"
                              >
                                بازدید
                              </button>
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          </>
        )}

        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={() => navigate('/favorites')}
            className="btn-ghost h-9 px-3 text-xs"
          >
            <Heart className="w-3.5 h-3.5" />
            <span>مشاهده ملک‌های نشان‌شده</span>
          </button>
        </div>
      </div>
    </main>
  );
}
