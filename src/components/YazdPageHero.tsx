import type { ReactNode } from 'react';
import { ArrowRight, Bell, Heart, User } from 'lucide-react';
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
 * Iconic Sunlit-Yazd Windcatcher Sunset Hero Header
 * Matches all 3 attached user mockups seamlessly on mobile and scales gracefully on desktop.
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

  return (
    <section className="relative w-full overflow-x-clip">
      {/* Main Architectural Yazd Sunset Backdrop */}
      <div
        className={`relative w-full overflow-hidden ${
          isHome
            ? 'pt-3 pb-12 sm:pt-7 sm:pb-20 lg:pt-10 lg:pb-24'
            : 'pt-3 pb-11 sm:pt-6 sm:pb-14 lg:pt-8 lg:pb-14'
        }`}
      >
        {/* Background Yazd Architectural Photography */}
        <img
          src={HERO_YAZD_IMAGE}
          alt="معماری اصیل و غروب شهر یزد"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center scale-[1.03]"
        />

        {/* Sunset Dusk-Blue to Golden-Amber Atmospheric Overlay */}
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(24,35,54,0.78) 0%, rgba(44,44,58,0.52) 34%, rgba(128,74,26,0.44) 68%, rgba(247,239,230,0.92) 94%, #F7EFE6 100%)',
          }}
        />

        {/* Subtle Architectural Yazd Badgir (Windcatcher) & Archway Silhouette Accent */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 320"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 bottom-0 w-full h-[180px] sm:h-[220px] opacity-25 mix-blend-multiply"
        >
          {/* Left traditional Badgir windcatcher tower */}
          <path
            d="M40 320V145H78V86H158V145H194V320Z M95 96V140 M112 96V140 M129 96V140 M144 96V140"
            fill="#563014"
            stroke="#3B1F0B"
            strokeWidth="2"
          />
          {/* Right Persian pointed archway & adobe roofline */}
          <path
            d="M950 320V125H1180V320H1110V220C1110 185 1085 162 1065 152C1045 162 1020 185 1020 220V320Z"
            fill="#5C3212"
          />
          {/* Horizon dome & adobe skyline */}
          <path
            d="M0 320V250H260C280 220 325 220 345 250H620V235H760V255H1200V320Z"
            fill="#6A3C19"
          />
        </svg>

        {/* Warm Sun Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 w-[420px] h-[180px] rounded-full blur-3xl opacity-35"
          style={{
            background: 'radial-gradient(circle, #F8CA4D 0%, rgba(217,138,32,0) 70%)',
          }}
        />

        {/* Bottom Seamless Feather into Sunlit Cream Canvas (#F7EFE6) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-16 sm:h-20"
          style={{
            background:
              'linear-gradient(to top, #F7EFE6 8%, rgba(247,239,230,0.82) 48%, rgba(247,239,230,0) 100%)',
          }}
        />

        {/* Foreground Content Container */}
        <div className="relative z-10 max-w-[1320px] mx-auto px-4 sm:px-6">
          {/* Mobile Native-App Top Bar (Hidden on Desktop where Header bar sits above) */}
          <div className="lg:hidden flex items-center justify-between gap-3 mb-4">
            {/* Start (Right in RTL): Profile or Favorites circular glass button */}
            {rightAction === 'favorites' ? (
              <button
                type="button"
                onClick={() => navigate('/favorites')}
                aria-label="علاقه‌مندی‌ها"
                className="hero-glass-btn relative w-10 h-10"
              >
                <Heart className="w-[18px] h-[18px]" />
                {favoriteIds.length > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#F4C43F] border border-[#241A12]" />
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => navigate(user ? '/dashboard' : '/auth')}
                aria-label={user ? 'حساب کاربری' : 'ورود به حساب'}
                className="hero-glass-btn w-10 h-10"
              >
                <User className="w-[18px] h-[18px]" />
              </button>
            )}

            {/* Center: Golden Skyline BAM YAZD Emblem */}
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
              }}
              aria-label="صفحه اصلی بام یزد"
              className="focus-visible:outline-2 focus-visible:outline-[#F4C43F] rounded-lg"
            >
              <BrandLogo compact variant="light" />
            </a>

            {/* End (Left in RTL): Back Arrow or Advisor Notification Bell */}
            {leftAction === 'back' ? (
              <button
                type="button"
                onClick={() => goBackOr(backFallback)}
                aria-label="بازگشت"
                className="hero-glass-btn w-10 h-10"
              >
                <ArrowRight className="w-[18px] h-[18px] rotate-180" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openAdvisorModal(primaryAdvisor)}
                aria-label="تماس سریع با مشاوران بام یزد"
                className="hero-glass-btn relative w-10 h-10"
              >
                <Bell className="w-[18px] h-[18px]" />
                <span className="absolute top-1.5 right-2 w-2.5 h-2.5 rounded-full bg-[#F5BE32] ring-2 ring-white/40" />
              </button>
            )}
          </div>

          {/* Subpage Title / Breadcrumb Row */}
          {!isHome && (title || subtitle || breadcrumb) && (
            <div className="flex items-start justify-between gap-3 pb-1">
              <div className="space-y-1 min-w-0">
                {title && (
                  <h1 className="text-[24px] sm:text-[30px] lg:text-[34px] font-extrabold text-white leading-tight drop-shadow-[0_2px_10px_rgba(24,14,4,0.45)]">
                    {title}
                  </h1>
                )}
                {breadcrumb && breadcrumb.length > 0 && (
                  <nav
                    aria-label="مسیر صفحه"
                    className="flex items-center gap-1.5 text-xs text-white/85 flex-wrap drop-shadow-[0_1px_4px_rgba(24,14,4,0.4)]"
                  >
                    {breadcrumb.map((item, idx) => (
                      <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
                        {idx > 0 && <span aria-hidden="true" className="text-[#F5C74F]">›</span>}
                        {item.href ? (
                          <button
                            type="button"
                            onClick={() => navigate(item.href!)}
                            className="hover:text-[#F5C74F] transition-colors"
                          >
                            {item.label}
                          </button>
                        ) : (
                          <span className="text-[#FBE29D] font-medium truncate max-w-[200px] sm:max-w-none">
                            {item.label}
                          </span>
                        )}
                      </span>
                    ))}
                  </nav>
                )}
                {subtitle && (
                  <div className="text-xs sm:text-sm text-white/90 font-medium drop-shadow-[0_1px_4px_rgba(24,14,4,0.45)]">
                    {subtitle}
                  </div>
                )}
              </div>

              {showBack && (
                <button
                  type="button"
                  onClick={() => goBackOr(backFallback)}
                  aria-label="بازگشت به صفحه قبل"
                  className="hero-glass-btn w-10 h-10 shrink-0 mt-1"
                >
                  <ArrowRight className="w-[18px] h-[18px] rotate-180" />
                </button>
              )}
            </div>
          )}

          {/* Custom Hero Inner Content (e.g. Home headline & 3-item strip) */}
          {children}
        </div>
      </div>

      {/* Overlapping Floating Slot (e.g. Pill Search Bar straddling Hero & Cream Canvas) */}
      {overlapSlot && (
        <div className="relative z-20 max-w-[1320px] mx-auto px-4 sm:px-6 -mt-8 sm:-mt-9">
          {overlapSlot}
        </div>
      )}
    </section>
  );
}
