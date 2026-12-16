import { useState } from 'react';
import {
  BedDouble,
  Box,
  Building2,
  Car,
  Check,
  Crown,
  GitCompareArrows,
  Heart,
  MapPin,
  Maximize2,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { PublicProperty } from '../types';
import {
  PROPERTY_TYPE_LABELS,
  formatNumberFa,
  formatPropertyPrimaryPrice,
  getPrimaryArea,
  toPersianDigits,
} from '../utils/propertyLogic';

interface PropertyCardProps {
  property: PublicProperty;
  variant?: 'vertical' | 'horizontal';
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
  const has3DTour = Boolean(
    property.hasVirtualTour || (property.tour3d && property.tour3d.rooms.length > 0)
  );

  const openDetail = () => {
    navigate(`/property/${property.slug || property.id}`);
  };

  const renderStatusBadge = () => {
    if (property.featured) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-gradient-to-l from-[#8F2882] to-[#B743A2] text-[#FDE696] text-[11px] font-extrabold shadow-md border border-white/20">
          <Crown className="w-3 h-3 text-[#F9D66B]" />
          <span>ویژه</span>
        </span>
      );
    }
    if (isNewBuild) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#1F9954] text-white text-[11px] font-bold shadow-md border border-white/20">
          <Check className="w-3 h-3" strokeWidth={2.8} />
          <span>نوساز</span>
        </span>
      );
    }
    if (has3DTour) {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#2C2118]/85 text-[#F6CC56] text-[10px] font-bold backdrop-blur-xs border border-[#F5C74F]/40">
          <Box className="w-3 h-3" />
          <span>۳۶۰°</span>
        </span>
      );
    }
    return null;
  };

  /* =========================================================================
     HORIZONTAL SPLIT CARD — Matches Search Results Screenshot 3 side-by-side
     Photo on RIGHT (first child in RTL), Info + Full-Width Bronze Price Pill on LEFT
     ========================================================================= */
  if (variant === 'horizontal') {
    const dotCount = Math.min(property.images.length, 3);

    return (
      <article
        onMouseEnter={onMouseEnter}
        onMouseLeave={onMouseLeave}
        className={`card-luxury card-luxury-hover p-2 sm:p-2.5 flex flex-row items-stretch gap-2.5 sm:gap-4 ${
          highlighted ? 'ring-2 ring-[#DF9E18] border-[#DF9E18]' : ''
        }`}
      >
        {/* RIGHT SIDE (in RTL): Rounded Photo Frame */}
        <div className="relative w-[44%] sm:w-[232px] min-h-[138px] sm:min-h-[164px] shrink-0 rounded-[16px] bg-[#EFE4D6] overflow-hidden">
          {primaryImage && !imgFailed ? (
            <img
              src={primaryImage.url}
              alt={primaryImage.alt || property.title}
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setImgFailed(true)}
              onClick={openDetail}
              className="w-full h-full object-cover cursor-pointer transition-transform duration-300 hover:scale-[1.04]"
            />
          ) : (
            <button
              type="button"
              onClick={openDetail}
              className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-[#6E5C4C] p-3 bg-[#EFE4D6]"
            >
              <Building2 className="w-7 h-7 text-[#C69022]" />
              <span className="text-[11px] font-semibold">
                {PROPERTY_TYPE_LABELS[property.propertyType]}
              </span>
            </button>
          )}

          {/* Subtle bottom gradient for heart/dots legibility */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/45 to-transparent"
          />

          {/* Top-Right Status Badge (ویژه / نوساز) */}
          <div className="absolute top-2 right-2 z-10">{renderStatusBadge()}</div>

          {/* Bottom-Left Frosted Heart Button (Matching Screenshot 3) */}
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
            className="absolute bottom-2 left-2 z-10 w-8 h-8 rounded-full bg-[#241A12]/52 hover:bg-[#241A12]/78 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
          >
            <Heart className={`w-4 h-4 ${isFav ? 'fill-[#F5C74F] text-[#F5C74F]' : ''}`} />
          </button>

          {/* Subtle Photo Dots Indicator */}
          {dotCount > 1 && (
            <div
              aria-hidden="true"
              className="absolute bottom-2.5 inset-x-0 flex items-center justify-center gap-1 pointer-events-none"
            >
              {Array.from({ length: dotCount }).map((_, idx) => (
                <span
                  key={idx}
                  className={`rounded-full ${
                    idx === 0 ? 'w-2 h-1.5 bg-white' : 'w-1.5 h-1.5 bg-white/55'
                  }`}
                />
              ))}
            </div>
          )}
        </div>

        {/* LEFT SIDE (in RTL): Details + Burnished Bronze-Gold Price Pill */}
        <div className="flex-1 min-w-0 py-1 pl-1 flex flex-col justify-between gap-2">
          <div className="space-y-1.5">
            <div className="flex items-start justify-between gap-1.5">
              <h3 className="text-[14px] sm:text-[16px] font-extrabold text-[#2C2118] leading-snug line-clamp-1">
                <button
                  type="button"
                  onClick={openDetail}
                  className="text-right hover:text-[#A87314] transition-colors focus-visible:outline-2 focus-visible:outline-[#DF9E18] rounded"
                >
                  {property.title}
                </button>
              </h3>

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
                className={`hidden sm:flex shrink-0 w-8 h-8 rounded-full border items-center justify-center transition-colors ${
                  isCompared
                    ? 'bg-[#2C2118] border-[#2C2118] text-[#F5C74F]'
                    : 'bg-white border-[#E5D6C3] text-[#7A6958] hover:text-[#2C2118] hover:border-[#C69022]'
                }`}
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1 text-[11px] sm:text-xs text-[#6E5C4C]">
              <MapPin className="w-3.5 h-3.5 text-[#C69022] shrink-0" />
              <span className="truncate">
                {property.neighborhood}، {property.city}
              </span>
            </div>

            {/* Gold-Icon Spec Line (Area + Bedrooms/Parking + Optional 3D Badge) */}
            <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-[11px] sm:text-xs text-[#5A493A] font-medium tabular-nums pt-0.5">
              {area !== undefined && (
                <span className="inline-flex items-center gap-1">
                  <Maximize2 className="w-3.5 h-3.5 text-[#C69022]" />
                  <span>{formatNumberFa(area)} متر</span>
                </span>
              )}
              {property.bedrooms !== undefined && property.bedrooms > 0 ? (
                <span className="inline-flex items-center gap-1">
                  <BedDouble className="w-3.5 h-3.5 text-[#C69022]" />
                  <span>{toPersianDigits(property.bedrooms)} خواب</span>
                </span>
              ) : property.parking ? (
                <span className="inline-flex items-center gap-1">
                  <Car className="w-3.5 h-3.5 text-[#C69022]" />
                  <span>{toPersianDigits(property.parking)} پارکینگ</span>
                </span>
              ) : property.deedType ? (
                <span className="truncate max-w-[120px] text-[#8A6D32] font-semibold">
                  {property.deedType}
                </span>
              ) : null}
              {has3DTour && (
                <span className="hidden sm:inline-flex items-center gap-1 text-[#A87314] font-bold">
                  <Box className="w-3 h-3" />
                  <span>{property.hasVirtualTour ? 'بازدید ۳۶۰°' : 'نمای سه‌بعدی'}</span>
                </span>
              )}
            </div>
          </div>

          {/* Full-Width Burnished Bronze-Gold Price Pill (Signature Screenshot 3 Element) */}
          <button
            type="button"
            onClick={openDetail}
            className="gold-gradient-deep w-full rounded-full py-1.5 sm:py-2 px-3 text-center text-[11px] sm:text-[13px] font-extrabold text-white tabular-nums truncate"
          >
            {priceText}
          </button>
        </div>
      </article>
    );
  }

  /* =========================================================================
     VERTICAL SHOWCASE CARD — Matches Home Screenshot 1 ("پیشنهاد ویژه")
     Rounded top photo, plum ویژه crown badge, glass heart, dark gold-bordered
     price pill overlay at bottom-left, warm porcelain body below
     ========================================================================= */
  return (
    <article
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="card-luxury card-luxury-hover overflow-hidden flex flex-col h-full group"
    >
      <div className="relative aspect-[16/10] bg-[#EFE4D6] overflow-hidden">
        {primaryImage && !imgFailed ? (
          <img
            src={primaryImage.url}
            alt={primaryImage.alt || property.title}
            referrerPolicy="no-referrer"
            loading="lazy"
            onError={() => setImgFailed(true)}
            onClick={openDetail}
            className="w-full h-full object-cover cursor-pointer transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <button
            type="button"
            onClick={openDetail}
            className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#6E5C4C] bg-[#EFE4D6]"
          >
            <Building2 className="w-8 h-8 text-[#C69022]" />
            <span className="text-xs font-semibold">
              {PROPERTY_TYPE_LABELS[property.propertyType]}
            </span>
          </button>
        )}

        {/* Bottom scrim so dark gold price pill pops cleanly */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/55 via-black/20 to-transparent"
        />

        {/* Top-Right Status Badge (ویژه / نوساز / ۳۶۰°) */}
        <div className="absolute top-2.5 right-2.5 z-10">{renderStatusBadge()}</div>

        {/* Top-Left Glass Heart Button */}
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
          className="absolute top-2.5 left-2.5 z-10 w-8 h-8 rounded-full bg-[#241A12]/50 hover:bg-[#241A12]/80 text-white border border-white/25 flex items-center justify-center backdrop-blur-xs transition-colors"
        >
          <Heart className={`w-4 h-4 ${isFav ? 'fill-[#F5C74F] text-[#F5C74F]' : ''}`} />
        </button>

        {/* Bottom-Left Dark Espresso Gold-Bordered Price Pill (Matches Screenshot 1!) */}
        <button
          type="button"
          onClick={openDetail}
          className="absolute bottom-2.5 left-2.5 z-10 max-w-[85%] px-3 py-1 rounded-full bg-[#241A12]/86 hover:bg-[#241A12] border border-[#E5B84B]/85 text-[#FFF7E3] text-[11px] sm:text-xs font-extrabold tabular-nums truncate shadow-md backdrop-blur-xs"
        >
          {priceText}
        </button>
      </div>

      {/* Warm Porcelain Card Body */}
      <div className="p-3.5 flex flex-col flex-1 justify-between gap-2.5">
        <div>
          <h3 className="text-[14px] sm:text-[15px] font-extrabold text-[#2C2118] leading-snug line-clamp-1">
            <button
              type="button"
              onClick={openDetail}
              className="text-right hover:text-[#A87314] transition-colors focus-visible:outline-2 focus-visible:outline-[#DF9E18] rounded"
            >
              {property.title}
            </button>
          </h3>

          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[#6E5C4C] tabular-nums">
            <span className="inline-flex items-center gap-1 min-w-0 truncate">
              <MapPin className="w-3.5 h-3.5 text-[#C69022] shrink-0" />
              <span className="truncate">
                {property.neighborhood}، {property.city}
              </span>
            </span>

            {area !== undefined && (
              <span className="inline-flex items-center gap-1 shrink-0 font-semibold text-[#4A392C]">
                <Maximize2 className="w-3 h-3 text-[#C69022]" />
                {formatNumberFa(area)} متر
              </span>
            )}

            {property.parking ? (
              <span className="inline-flex items-center gap-1 shrink-0">
                <Car className="w-3.5 h-3.5 text-[#C69022]" />
                {toPersianDigits(property.parking)} پارکینگ
              </span>
            ) : property.bedrooms ? (
              <span className="inline-flex items-center gap-1 shrink-0">
                <BedDouble className="w-3.5 h-3.5 text-[#C69022]" />
                {toPersianDigits(property.bedrooms)} خواب
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}
