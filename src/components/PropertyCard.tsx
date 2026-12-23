import { useState } from 'react';
import {
  ArrowUpLeft,
  BedDouble,
  Box,
  Building2,
  Car,
  GitCompareArrows,
  Heart,
  MapPin,
  Maximize2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { PublicProperty } from '../types';
import {
  DEAL_TYPE_LABELS,
  PROPERTY_TYPE_LABELS,
  formatNumberFa,
  formatPropertyPrimaryPrice,
  getPrimaryArea,
  toPersianDigits,
} from '../utils/propertyLogic';

interface PropertyCardProps {
  property: PublicProperty;
  variant?: 'vertical' | 'horizontal' | 'spotlight';
  highlighted?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
}

export function PropertyCard({
  property,
  variant = 'vertical',
  highlighted = false,
  onMouseEnter,
  onMouseLeave,
}: PropertyCardProps) {
  const { navigate, favoriteIds, toggleFavorite, compareIds, toggleCompare } = useApp();
  const [imgFailed, setImgFailed] = useState(false);

  const isFav = favoriteIds.includes(property.id);
  const isCompared = compareIds.includes(property.id);
  const primaryImage = property.images.find((i) => i.isPrimary) || property.images[0];
  const area = getPrimaryArea(property);
  const priceText = formatPropertyPrimaryPrice(property);
  const isNewBuild = Boolean(property.buildYear && property.buildYear >= 1401);
  const has3DTour = Boolean(property.hasVirtualTour);

  const openDetail = () => {
    navigate(`/property/${property.slug || property.id}`);
  };

  const renderLabel = () => {
    if (property.featured) {
      return (
        <span className="px-2 py-0.5 rounded-md bg-white/95 text-[#18181B] text-[10.5px] font-semibold shadow-sm backdrop-blur-sm">
          ویژه
        </span>
      );
    }
    if (isNewBuild) {
      return (
        <span className="px-2 py-0.5 rounded-md bg-white/95 text-[#18181B] text-[10.5px] font-semibold shadow-sm backdrop-blur-sm">
          نوساز
        </span>
      );
    }
    if (has3DTour) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/95 text-[#18181B] text-[10.5px] font-semibold shadow-sm backdrop-blur-sm">
          <Box className="w-3 h-3 text-[#9A7B3E]" />
          <span>۳۶۰°</span>
        </span>
      );
    }
    return null;
  };

  /* =========================================================================
     SPOTLIGHT FEATURED CARD — Sharp Architectural Hero Photography
     ========================================================================= */
  if (variant === 'spotlight') {
    return (
      <article
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        className={`group relative rounded-2xl overflow-hidden bg-[#18181B] min-h-[290px] sm:min-h-[380px] lg:min-h-full h-full flex flex-col justify-end ${
          highlighted ? 'ring-2 ring-[#18181B] ring-offset-2' : ''
        }`}
      >
        {primaryImage && !imgFailed ? (
          <img
            src={primaryImage.url}
            alt={primaryImage.alt || property.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgFailed(true)}
            onClick={openDetail}
            className="absolute inset-0 w-full h-full object-cover cursor-pointer transition-transform duration-700 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="absolute inset-0 bg-[#27272A] flex items-center justify-center">
            <Building2 className="w-12 h-12 text-white/40" />
          </div>
        )}

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent"
        />

        {/* Top Bar */}
        <div className="absolute top-3.5 inset-x-3.5 sm:top-5 sm:inset-x-5 z-10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {renderLabel()}
            <span className="text-[11px] font-medium text-white/90 drop-shadow-sm">
              {DEAL_TYPE_LABELS[property.dealType]} · {PROPERTY_TYPE_LABELS[property.propertyType]}
            </span>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(property.id);
            }}
            aria-label={
              isFav ? `حذف ${property.title} از علاقه‌مندی‌ها` : `افزودن ${property.title} به علاقه‌مندی‌ها`
            }
            className="w-8 h-8 rounded-full bg-white/92 hover:bg-white text-[#18181B] flex items-center justify-center shadow-sm transition-colors"
          >
            <Heart className={`w-4 h-4 ${isFav ? 'fill-[#9A7B3E] text-[#9A7B3E]' : ''}`} strokeWidth={1.85} />
          </button>
        </div>

        {/* Bottom Copy */}
        <div className="relative z-10 p-5 sm:p-7 space-y-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[12px] text-white/88 font-normal">
              <MapPin className="w-3.5 h-3.5 shrink-0" />
              <span>{property.neighborhood}، {property.city}</span>
              {area !== undefined && (
                <>
                  <span className="text-white/40">·</span>
                  <span className="tabular-nums">{formatNumberFa(area)} متر</span>
                </>
              )}
              {property.bedrooms !== undefined && property.bedrooms > 0 && (
                <>
                  <span className="text-white/40">·</span>
                  <span className="tabular-nums">{toPersianDigits(property.bedrooms)} خواب</span>
                </>
              )}
            </div>

            <h3 className="text-[19px] sm:text-[26px] font-bold text-white leading-[1.4] line-clamp-2 sm:line-clamp-1">
              <button
                type="button"
                onClick={openDetail}
                className="text-right hover:opacity-85 transition-opacity"
              >
                {property.title}
              </button>
            </h3>
          </div>

          <div className="pt-3 border-t border-white/20 flex items-center justify-between gap-3">
            <div className="text-[16.5px] sm:text-[21px] font-bold text-white tabular-nums truncate">
              {priceText}
            </div>

            <button
              type="button"
              onClick={openDetail}
              className="h-10 px-4 sm:px-5 rounded-xl bg-white hover:bg-[#F4F4F2] text-[#18181B] text-[12.5px] font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <span>مشاهده</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </article>
    );
  }

  /* =========================================================================
     HORIZONTAL LIST CARD — Clean Edge-to-Edge Hairline Row (Search & Mobile)
     ========================================================================= */
  if (variant === 'horizontal') {
    return (
      <article
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        className={`group py-3.5 sm:py-4 border-b border-[#ECECE9] flex flex-row items-stretch gap-3.5 sm:gap-5 transition-colors ${
          highlighted ? 'bg-[#F7F7F5] -mx-2 px-2 rounded-xl' : ''
        }`}
      >
        {/* Crisp Photo Frame */}
        <div className="relative w-[112px] h-[108px] sm:w-[228px] sm:h-auto sm:aspect-[4/3] shrink-0 rounded-2xl bg-[#F4F4F2] overflow-hidden">
          {primaryImage && !imgFailed ? (
            <img
              src={primaryImage.url}
              alt={primaryImage.alt || property.title}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setImgFailed(true)}
              onClick={openDetail}
              className="w-full h-full object-cover cursor-pointer transition-transform duration-500 ease-out group-hover:scale-[1.03]"
            />
          ) : (
            <button
              type="button"
              onClick={openDetail}
              className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-[#71717A]"
            >
              <Building2 className="w-6 h-6" />
            </button>
          )}

          <div className="absolute top-2 right-2 z-10">{renderLabel()}</div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleFavorite(property.id);
            }}
            aria-label={
              isFav
                ? `حذف ${property.title} از علاقه‌مندی‌ها`
                : `افزودن ${property.title} به علاقه‌مندی‌ها`
            }
            className="absolute bottom-2 left-2 z-10 w-8 h-8 rounded-full bg-white/94 hover:bg-white text-[#18181B] flex items-center justify-center shadow-sm transition-colors"
          >
            <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-[#B58D39] text-[#B58D39]' : ''}`} strokeWidth={1.85} />
          </button>
        </div>

        {/* Unboxed Clean Copy */}
        <div className="flex-1 min-w-0 py-0.5 flex flex-col justify-between gap-1.5">
          <div className="space-y-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] text-[#71717A] truncate">
                  {DEAL_TYPE_LABELS[property.dealType]} · {PROPERTY_TYPE_LABELS[property.propertyType]}
                </div>
                <h3 className="text-[14.5px] sm:text-[16px] font-semibold text-[#18181B] leading-[1.45] line-clamp-2 sm:line-clamp-1 mt-0.5">
                  <button
                    type="button"
                    onClick={openDetail}
                    className="text-right hover:text-[#7D622D] transition-colors"
                  >
                    {property.title}
                  </button>
                </h3>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCompare(property.id);
                }}
                aria-label={
                  isCompared ? `حذف ${property.title} از مقایسه` : `افزودن ${property.title} به مقایسه`
                }
                title="مقایسه ملک"
                className={`hidden sm:flex shrink-0 w-8 h-8 rounded-lg items-center justify-center transition-colors ${
                  isCompared
                    ? 'bg-[#18181B] text-white'
                    : 'text-[#71717A] hover:text-[#18181B] hover:bg-[#F4F4F2]'
                }`}
              >
                <GitCompareArrows className="w-4 h-4" strokeWidth={1.75} />
              </button>
            </div>

            <div className="text-[11.5px] sm:text-xs text-[#71717A] truncate">
              {property.neighborhood}، {property.city}
            </div>

            <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] sm:text-xs text-[#52525B] tabular-nums pt-0.5">
              {area !== undefined && (
                <span className="inline-flex items-center gap-1">
                  <Maximize2 className="w-3 h-3 text-[#71717A]" />
                  <span>{formatNumberFa(area)} متر</span>
                </span>
              )}
              {property.bedrooms !== undefined && property.bedrooms > 0 ? (
                <>
                  <span className="text-[#D4D4CE]" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <BedDouble className="w-3.5 h-3.5 text-[#71717A]" />
                    <span>{toPersianDigits(property.bedrooms)} خواب</span>
                  </span>
                </>
              ) : property.parking ? (
                <>
                  <span className="text-[#D4D4CE]" aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1">
                    <Car className="w-3.5 h-3.5 text-[#71717A]" />
                    <span>{toPersianDigits(property.parking)} پارکینگ</span>
                  </span>
                </>
              ) : null}
              {has3DTour && (
                <>
                  <span className="hidden sm:inline text-[#D4D4CE]" aria-hidden="true">·</span>
                  <span className="hidden sm:inline-flex items-center gap-1 text-[#7D622D] font-medium">
                    <Box className="w-3 h-3" />
                    <span>تور ۳۶۰°</span>
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={openDetail}
              className="text-right text-[14px] sm:text-[16px] font-bold text-[#18181B] tabular-nums leading-snug line-clamp-1"
            >
              {priceText}
            </button>
            <button
              type="button"
              onClick={openDetail}
              aria-label={`مشاهده جزئیات ${property.title}`}
              className="inline-flex items-center gap-0.5 text-xs font-medium text-[#71717A] group-hover:text-[#18181B] shrink-0 transition-colors"
            >
              <span className="hidden sm:inline">مشاهده</span>
              <ArrowUpLeft className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </article>
    );
  }

  /* =========================================================================
     VERTICAL GALLERY CARD — Airbnb / Sotheby's Unboxed Editorial Aesthetic
     ========================================================================= */
  return (
    <article
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`group flex flex-col h-full ${
        highlighted ? 'ring-2 ring-[#18181B] ring-offset-2 rounded-xl' : ''
      }`}
    >
      <div className="relative aspect-[16/10] sm:aspect-[4/3] rounded-2xl bg-[#F4F4F2] overflow-hidden">
        {primaryImage && !imgFailed ? (
          <img
            src={primaryImage.url}
            alt={primaryImage.alt || property.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgFailed(true)}
            onClick={openDetail}
            className="w-full h-full object-cover cursor-pointer transition-transform duration-500 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <button
            type="button"
            onClick={openDetail}
            className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#71717A]"
          >
            <Building2 className="w-7 h-7" />
          </button>
        )}

        <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1.5">
          {renderLabel()}
        </div>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFavorite(property.id);
          }}
          aria-label={
            isFav
              ? `حذف ${property.title} از علاقه‌مندی‌ها`
              : `افزودن ${property.title} به علاقه‌مندی‌ها`
          }
          className="absolute top-2.5 left-2.5 z-10 w-8 h-8 rounded-full bg-white/92 hover:bg-white text-[#18181B] flex items-center justify-center shadow-sm transition-colors"
        >
          <Heart className={`w-4 h-4 ${isFav ? 'fill-[#9A7B3E] text-[#9A7B3E]' : ''}`} strokeWidth={1.85} />
        </button>

        {has3DTour && (property.featured || isNewBuild) && (
          <span className="absolute bottom-2.5 right-2.5 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/65 text-white text-[10px] font-semibold backdrop-blur-sm">
            <Box className="w-3 h-3" />
            <span>۳۶۰°</span>
          </span>
        )}
      </div>

      {/* Unboxed Clean Typographic Copy Below Photo */}
      <div className="pt-3 flex flex-col flex-1 justify-between gap-2">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-[12px] text-[#71717A]">
            <span className="truncate">{property.neighborhood}، {property.city}</span>
            <span className="shrink-0">{PROPERTY_TYPE_LABELS[property.propertyType]}</span>
          </div>

          <h3 className="text-[15px] font-semibold text-[#18181B] leading-[1.45] line-clamp-1">
            <button
              type="button"
              onClick={openDetail}
              className="text-right hover:text-[#7D622D] transition-colors"
            >
              {property.title}
            </button>
          </h3>

          <div className="flex items-center gap-1.5 text-[12px] text-[#71717A] tabular-nums">
            {area !== undefined && <span>{formatNumberFa(area)} متر</span>}
            {property.bedrooms !== undefined && property.bedrooms > 0 && (
              <>
                <span className="text-[#D4D4CE]" aria-hidden="true">·</span>
                <span>{toPersianDigits(property.bedrooms)} خواب</span>
              </>
            )}
            {property.parking ? (
              <>
                <span className="text-[#D4D4CE]" aria-hidden="true">·</span>
                <span>{toPersianDigits(property.parking)} پارکینگ</span>
              </>
            ) : null}
          </div>
        </div>

        <button
          type="button"
          onClick={openDetail}
          className="text-right text-[15px] font-bold text-[#18181B] tabular-nums truncate pt-0.5"
        >
          {priceText}
        </button>
      </div>
    </article>
  );
}
