import { useMemo, useState } from 'react';
import { AlertTriangle, GitCompareArrows, Heart, Phone, Trash2 } from 'lucide-react';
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
    <main className="pb-12">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="profile"
        backFallback="/"
        title="علاقه‌مندی‌های من"
        subtitle={`${toPersianDigits(favProperties.length)} ملک در فهرست نشان‌شده‌های شما ذخیره شده است`}
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'علاقه‌مندی‌ها' }]}
      />

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs sm:text-sm font-bold text-[#4A392C] tabular-nums">
            نمایش: {toPersianDigits(favProperties.length)} ملک نشان‌شده
          </span>

          <div className="flex items-center gap-2.5">
            <select
              aria-label="مرتب‌سازی علاقه‌مندی‌ها"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              className="select-luxury h-10 rounded-full bg-[#FCF8F3] text-xs font-bold"
            >
              <option value="saved">ترتیب زمان ذخیره</option>
              <option value="price_asc">کمترین مبلغ</option>
              <option value="price_desc">بیشترین مبلغ</option>
            </select>

            <button type="button" onClick={() => navigate('/compare')} className="btn-primary h-10 px-4 text-xs">
              <GitCompareArrows className="w-4 h-4" />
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
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
            {favProperties.map((prop) => (
              <PropertyCard key={prop.id} property={prop} variant="vertical" />
            ))}
          </div>
        )}
      </div>
    </main>
  );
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

  const selected = useMemo(
    () =>
      compareIds
        .map((id) => properties.find((p) => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p))
        .slice(0, 3),
    [compareIds, properties]
  );

  const fairPriceComparison = canComparePricesFairly(selected);

  const rows: {
    label: string;
    values: string[];
    differs: boolean;
  }[] = useMemo(() => {
    if (selected.length === 0) return [];
    const build = (label: string, fn: (p: (typeof selected)[0]) => string) => {
      const values = selected.map(fn);
      const unique = new Set(values);
      return { label, values, differs: selected.length > 1 && unique.size > 1 };
    };

    return [
      build('نوع معامله', (p) => DEAL_TYPE_LABELS[p.dealType]),
      build('نوع ملک', (p) => PROPERTY_TYPE_LABELS[p.propertyType]),
      build('قیمت / شرایط', (p) => formatPropertyPrimaryPrice(p)),
      build('قیمت هر متر مربع', (p) => {
        const psm = calculatePricePerSqm(p);
        return psm ? formatTomanCompact(psm) : 'اعلام نشده';
      }),
      build('محله', (p) => p.neighborhood || 'اعلام نشده'),
      build('متراژ اصلی', (p) => {
        const a = getPrimaryArea(p);
        return a ? `${formatNumberFa(a)} متر مربع` : 'اعلام نشده';
      }),
      build('متراژ زمین', (p) => (p.landArea ? `${formatNumberFa(p.landArea)} متر مربع` : 'اعلام نشده')),
      build('سال ساخت', (p) => (p.buildYear ? toPersianDigits(p.buildYear) : 'اعلام نشده')),
      build('تعداد خواب', (p) => (p.bedrooms !== undefined ? `${toPersianDigits(p.bedrooms)} خواب` : 'اعلام نشده')),
      build('پارکینگ', (p) => (p.parking !== undefined ? `${toPersianDigits(p.parking)} خودرو` : 'اعلام نشده')),
      build('نوع سند', (p) => p.deedType || 'اعلام نشده'),
      ...(selected.some((p) => p.landUse)
        ? [build('کاربری زمین', (p) => p.landUse || 'اعلام نشده')]
        : []),
      ...(selected.some((p) => p.frontage || p.alleyWidth)
        ? [
            build('بر / عرض معبر', (p) => {
              const parts = [
                p.frontage ? `بر ${toPersianDigits(p.frontage)} متر` : '',
                p.alleyWidth ? `معبر ${toPersianDigits(p.alleyWidth)} متر` : '',
              ].filter(Boolean);
              return parts.length > 0 ? parts.join(' · ') : 'اعلام نشده';
            }),
          ]
        : []),
      ...(selected.some((p) => p.orientation)
        ? [build('جهت ملک', (p) => p.orientation || 'اعلام نشده')]
        : []),
      build('امکانات', (p) =>
        p.amenities.length > 0
          ? p.amenities
              .map((id) => ALL_AMENITIES.find((a) => a.id === id)?.label || id)
              .join('، ')
          : 'اعلام نشده'
      ),
      build('وضعیت آگهی', (p) => PROPERTY_STATUS_LABELS[p.status]),
    ];
  }, [selected]);

  return (
    <main className="pb-12">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="favorites"
        backFallback="/search"
        title="مقایسه املاک انتخابی"
        subtitle="بررسی هم‌زمان تا سه ملک کنار هم برای تصمیم‌گیری دقیق‌تر"
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'مقایسه املاک' }]}
      />

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4 space-y-6">
        {selected.length > 0 && (
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => navigate('/search')} className="btn-secondary h-10 px-4 text-xs">
              افزودن ملک دیگر
            </button>
            <button
              type="button"
              onClick={clearCompare}
              className="btn-ghost h-10 px-3 text-xs hover:text-[#9E2A2B]"
            >
              پاک کردن همه
            </button>
          </div>
        )}

        {!fairPriceComparison && (
          <div className="rounded-2xl bg-[#FCF8F3] border border-[#DF9E18] px-4 py-3 flex items-center gap-2.5 text-xs text-[#5A493A]">
            <AlertTriangle className="w-4 h-4 text-[#C69022] shrink-0" />
            <span>
              توجه: املاک انتخاب‌شده دارای نوع معامله متفاوت (فروش در برابر رهن و اجاره) هستند؛ بنابراین رتبه‌بندی قیمتی مستقیم بین آن‌ها انجام نمی‌شود.
            </span>
          </div>
        )}

      {selected.length === 0 ? (
        <EmptyState
          title="ملکی برای مقایسه انتخاب نشده است"
          description="در صفحه جستجو یا جزئیات هر ملک روی دکمه مقایسه کلیک کنید تا حداکثر سه ملک را کنار هم بسنجید."
          actionLabel="جستجوی املاک"
          onAction={() => navigate('/search')}
        />
      ) : (
        <div className="card-luxury overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-right">
            <thead>
              <tr className="border-b border-[#E2D9CC]">
                <th className="sticky right-0 z-10 bg-[#FAF7F1] w-40 p-4 text-xs font-bold text-[#75716B] align-bottom">
                  ویژگی مقایسه
                </th>
                {selected.map((prop) => (
                  <th key={prop.id} className="p-4 align-top min-w-[220px]">
                    <div className="space-y-2.5">
                      <div className="relative aspect-[16/10] rounded-xl overflow-hidden bg-[#E8DED2]">
                        {prop.images[0] && (
                          <img
                            src={prop.images[0].url}
                            alt={prop.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        )}
                        <button
                          type="button"
                          onClick={() => toggleCompare(prop.id)}
                          aria-label={`حذف ${prop.title} از مقایسه`}
                          className="absolute top-2 left-2 w-8 h-8 rounded-lg bg-[#232428]/75 text-white flex items-center justify-center hover:bg-[#9E2A2B]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/property/${prop.slug || prop.id}`)}
                        className="text-sm font-bold text-[#232428] hover:text-[#9A7A3A] text-right block"
                      >
                        {prop.title}
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr
                  key={row.label}
                  className={`border-b border-[#EAE2D7] text-xs sm:text-sm ${
                    row.differs ? 'bg-[#F4EFE8]/75' : ''
                  }`}
                >
                  <td className="sticky right-0 z-10 bg-[#FAF7F1] p-3.5 font-semibold text-[#54524E] border-l border-[#EAE2D7]">
                    {row.label}
                  </td>
                  {row.values.map((val, idx) => (
                    <td
                      key={idx}
                      className={`p-3.5 tabular-nums ${
                        val === 'اعلام نشده' ? 'text-[#938D85]' : 'text-[#232428] font-medium'
                      }`}
                    >
                      {val}
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td className="sticky right-0 z-10 bg-[#FAF7F1] p-4 font-semibold text-xs text-[#75716B] border-l border-[#EAE2D7]">
                  اقدامات
                </td>
                {selected.map((prop) => {
                  const adv = prop.advisor || BRAND_ADVISORS_PUBLIC[0];
                  return (
                    <td key={prop.id} className="p-4">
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
                            <Phone className="w-3.5 h-3.5 text-[#B48F46]" />
                            <span>تماس</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openViewingModal({ property: prop })}
                            className="btn-accent flex-1 h-9 text-xs"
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
      )}

      <div className="flex justify-end">
        <button type="button" onClick={() => navigate('/favorites')} className="btn-ghost h-9 px-3 text-xs">
          <Heart className="w-3.5 h-3.5 text-[#C69022]" />
          <span>مشاهده ملک‌های نشان‌شده</span>
        </button>
      </div>
      </div>
    </main>
  );
}
