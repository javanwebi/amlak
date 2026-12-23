import type { ReactNode } from 'react';
import { ArrowRight, Heart, Phone, User } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { BRAND_ADVISORS_PUBLIC } from '../utils/propertyLogic';
import { BrandLogo } from './BrandLogo';

const HERO_YAZD_IMAGE = '/src/assets/images/hero_yazd_villa_1796828166951.jpg';

interface YazdPageHeroProps {
  mode?: 'home' | 'subpage';
  title?: ReactNode;
  subtitle?: ReactNode;
  breadcrumb?: { label: string; href?: string }[];
  showBack?: boolean;
  backFallback?: string;
  rightAction?: 'profile' | 'favorites';
  leftAction?: 'bell' | 'back';
  children?: ReactNode;
  overlapSlot?: ReactNode;
}

/**
 * - Home mode: Full-bleed cinematic architectural photography + floating crisp-white search dock.
 * - Subpage mode: Clean, airy pure-white editorial header (zero repetitive dark banner photos).
 */
export function YazdPageHero({
  mode = 'subpage',
  title,
  subtitle,
  breadcrumb,
  showBack = false,
  backFallback = '/',
  rightAction = 'profile',
  leftAction = 'bell',
  children,
  overlapSlot,
}: YazdPageHeroProps) {
  const { navigate, goBackOr, user, advisors, openAdvisorModal, favoriteIds } = useApp();
  const primaryAdvisor = advisors[0] || BRAND_ADVISORS_PUBLIC[0];
  const isHome = mode === 'home';

  if (!isHome) {
    return (
      <section className="relative w-full bg-white border-b border-[#ECECE9]">
        {/* Mobile Minimal White Header Bar — honest 44px touch targets */}
        <div className="lg:hidden flex items-center justify-between gap-2 px-3 h-14 border-b border-[#F2F2EF]">
          {leftAction === 'back' ? (
            <button
              type="button"
              onClick={() => goBackOr(backFallback)}
              aria-label="بازگشت"
              className="w-11 h-11 rounded-full hover:bg-[#F4F4F2] text-[#18181B] inline-flex items-center justify-center transition-colors"
            >
              <ArrowRight className="w-[19px] h-[19px]" strokeWidth={1.85} />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => openAdvisorModal(primaryAdvisor)}
              aria-label="تماس سریع با مشاوران بام یزد"
              className="w-11 h-11 rounded-full hover:bg-[#F4F4F2] text-[#18181B] inline-flex items-center justify-center transition-colors"
            >
              <Phone className="w-[18px] h-[18px]" strokeWidth={1.85} />
            </button>
          )}

          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            aria-label="صفحه اصلی بام یزد"
          >
            <BrandLogo compact variant="dark" />
          </a>

          {rightAction === 'favorites' ? (
            <button
              type="button"
              onClick={() => navigate('/favorites')}
              aria-label="علاقه‌مندی‌ها"
              className="relative w-11 h-11 rounded-full hover:bg-[#F4F4F2] text-[#18181B] inline-flex items-center justify-center transition-colors"
            >
              <Heart className="w-[19px] h-[19px]" strokeWidth={1.85} />
              {favoriteIds.length > 0 && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#B58D39]" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => navigate(user ? '/dashboard' : '/auth')}
              aria-label={user ? 'حساب کاربری' : 'ورود به حساب'}
              className="w-11 h-11 rounded-full hover:bg-[#F4F4F2] text-[#18181B] inline-flex items-center justify-center transition-colors"
            >
              <User className="w-[19px] h-[19px]" strokeWidth={1.85} />
            </button>
          )}
        </div>

        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 py-4 sm:py-7">
          {(title || subtitle || breadcrumb) && (
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                {breadcrumb && breadcrumb.length > 0 && (
                  <nav
                    aria-label="مسیر صفحه"
                    className="flex items-center gap-1.5 text-[11.5px] text-[#71717A] flex-wrap"
                  >
                    {breadcrumb.map((item, idx) => (
                      <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
                        {idx > 0 && (
                          <span aria-hidden="true" className="text-[#D4D4CE]">
                            /
                          </span>
                        )}
                        {item.href ? (
                          <button
                            type="button"
                            onClick={() => navigate(item.href!)}
                            className="hover:text-[#18181B] transition-colors"
                          >
                            {item.label}
                          </button>
                        ) : (
                          <span className="text-[#18181B] font-medium truncate max-w-[200px] sm:max-w-none">
                            {item.label}
                          </span>
                        )}
                      </span>
                    ))}
                  </nav>
                )}

                {title && (
                  <h1 className="text-[22px] sm:text-[28px] font-bold text-[#18181B] leading-[1.4]">
                    {title}
                  </h1>
                )}

                {subtitle && (
                  <div className="text-[13px] sm:text-[14px] text-[#71717A] leading-relaxed max-w-2xl">
                    {subtitle}
                  </div>
                )}
              </div>

              {showBack && (
                <button
                  type="button"
                  onClick={() => goBackOr(backFallback)}
                  aria-label="بازگشت به صفحه قبل"
                  className="hidden lg:inline-flex w-9 h-9 rounded-full border border-[#E4E4E0] hover:bg-[#F4F4F2] text-[#18181B] items-center justify-center shrink-0 transition-colors"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          {children}
        </div>

        {overlapSlot && (
          <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pb-4 sm:pb-5">
            {overlapSlot}
          </div>
        )}
      </section>
    );
  }

  /* HOME MODE — One Dramatic Full-Bleed Architectural Hero Photograph */
  return (
    <section className="relative w-full overflow-x-clip">
      <div className="relative w-full overflow-hidden bg-[#18181B] pt-3 pb-14 sm:pt-16 sm:pb-28 lg:pt-20 lg:pb-32">
        <img
          src={HERO_YAZD_IMAGE}
          alt="معماری اصیل و غروب شهر یزد"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center"
        />

        {/* Crisp balanced scrim for effortless white text legibility on mobile & desktop */}
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(16,16,18,0.58) 0%, rgba(16,16,18,0.44) 45%, rgba(16,16,18,0.74) 100%)',
          }}
        />

        <div className="relative z-10 max-w-[1320px] mx-auto px-4 sm:px-6">
          {/* Mobile Home Top Overlay Bar — crisp 44px touch targets */}
          <div className="lg:hidden flex items-center justify-between gap-2 mb-6 sm:mb-6">
            <button
              type="button"
              onClick={() => openAdvisorModal(primaryAdvisor)}
              aria-label="تماس سریع با مشاوران بام یزد"
              className="hero-glass-btn w-10 h-10"
            >
              <Phone className="w-[17px] h-[17px]" strokeWidth={1.85} />
            </button>

            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
              }}
              aria-label="صفحه اصلی بام یزد"
            >
              <BrandLogo compact variant="light" />
            </a>

            <button
              type="button"
              onClick={() => navigate(user ? '/dashboard' : '/auth')}
              aria-label={user ? 'حساب کاربری' : 'ورود به حساب'}
              className="hero-glass-btn w-10 h-10"
            >
              <User className="w-[17px] h-[17px]" strokeWidth={1.85} />
            </button>
          </div>

          {children}
        </div>
      </div>

      {/* Clean Floating Search Dock straddling the hero bottom edge */}
      {overlapSlot && (
        <div className="relative z-20 max-w-[1320px] mx-auto px-4 sm:px-6 -mt-7 sm:-mt-8">
          {overlapSlot}
        </div>
      )}
    </section>
  );
}
