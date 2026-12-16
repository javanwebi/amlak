import { ArrowUpLeft, Heart, Home, Phone, Plus, Search, User } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { BRAND_ADVISORS_PUBLIC, toPersianDigits } from '../utils/propertyLogic';
import { BrandLogo } from './BrandLogo';

export function Footer() {
  const { navigate, advisors, openAdvisorModal, pathname } = useApp();
  const list = advisors.length > 0 ? advisors : BRAND_ADVISORS_PUBLIC;
  const isDetail = pathname.startsWith('/property/');

  return (
    <footer
      className={`mt-14 ${
        isDetail ? 'pb-24 lg:pb-10' : 'pb-24 lg:pb-10'
      } border-t border-[#E8D9C5] bg-[#FCF8F3]`}
    >
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-10 pb-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Brand Summary */}
          <div className="md:col-span-5 space-y-3.5">
            <BrandLogo variant="dark" />
            <p className="text-sm text-[#6E5C4C] leading-7 max-w-md">
              املاک بام یزد؛ بزرگترین مرجع تخصصی خرید، فروش، رهن و اجاره املاک مسکونی، ویلایی، زمین و
              تجاری در قلب شهر یزد با بازدید سه‌بعدی، نقشه هوشمند و مشاوره مستقیم کارشناسان.
            </p>
          </div>

          {/* Quick Links */}
          <div className="md:col-span-3 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#A87314]">
              دسترسی سریع
            </h3>
            <ul className="space-y-2 text-sm text-[#5A493A]">
              {[
                { label: 'صفحه اصلی', href: '/' },
                { label: 'جستجو و نقشه املاک یزد', href: '/search' },
                { label: 'ثبت ملک جدید', href: '/submit' },
                { label: 'ملک‌های علاقه‌مندی', href: '/favorites' },
                { label: 'درباره بام یزد و مشاوران', href: '/about' },
              ].map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(link.href);
                    }}
                    className="inline-block py-0.5 hover:text-[#A87314] transition-colors"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Clickable Direct Advisors Card */}
          <div className="md:col-span-4 space-y-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#A87314]">
              مشاوران تخصصی بام یزد
            </h3>
            <div className="divide-y divide-[#EFE2D2] border border-[#E8D9C5] rounded-2xl bg-[#F7EFE6]/65 overflow-hidden">
              {list.map((adv) => (
                <button
                  key={adv.id}
                  type="button"
                  onClick={() => openAdvisorModal(adv)}
                  className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white transition-colors text-right"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#2C2118]">{adv.fullName}</div>
                    <div className="text-[11px] text-[#8E7A68] mt-0.5">
                      نمایش شماره، کپی سریع و واتساپ
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-[#8C5C0C] tabular-nums"
                      dir="ltr"
                    >
                      <Phone className="w-3.5 h-3.5 text-[#C69022]" />
                      {toPersianDigits(adv.phone)}
                    </span>
                    <ArrowUpLeft className="w-3.5 h-3.5 text-[#958271]" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-8 pt-5 border-t border-[#EFE2D2] flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#8E7A68]">
          <span>© ۱۴۰۵ املاک بام یزد — تمامی حقوق محفوظ است.</span>
          <span>بزرگترین مرجع املاک و بازدید مجازی شهر یزد</span>
        </div>
      </div>
    </footer>
  );
}

/**
 * Mobile Bottom Tab Bar — Matches Screenshots 1 & 3 exactly:
 * Curved warm porcelain dock with raised glowing honey-gold circular "+" center button for ثبت ملک.
 * Automatically hidden on /property/* (where Screenshot 2's sticky detail bar sits) and /admin.
 */
export function MobileBottomNav() {
  const { pathname, navigate, user, favoriteIds } = useApp();

  if (pathname.startsWith('/admin') || pathname.startsWith('/property/')) return null;

  const isHome = pathname === '/' || pathname === '';
  const isSearch = pathname.startsWith('/search');
  const isSubmit = pathname.startsWith('/submit');
  const isFav = pathname.startsWith('/favorites');
  const isAccount = pathname.startsWith('/dashboard') || pathname.startsWith('/auth');

  return (
    <nav
      aria-label="ناوبری پایین موبایل"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 px-2 pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="relative mx-auto max-w-md bg-[#FCF7F0]/96 backdrop-blur-md border-t border-x border-[#EADBC8] rounded-t-[26px] shadow-[0_-8px_26px_-8px_rgba(110,74,28,0.18)] h-[66px] px-2 grid grid-cols-5 items-center">
        {/* 1. خانه */}
        <button
          type="button"
          onClick={() => navigate('/')}
          className={`flex flex-col items-center justify-center h-full transition-colors ${
            isHome ? 'text-[#C68914]' : 'text-[#5A493A]'
          }`}
        >
          <Home
            className={`w-[21px] h-[21px] ${isHome ? 'fill-[#F4C43F]/25 text-[#D89515]' : ''}`}
            strokeWidth={isHome ? 2.2 : 1.75}
          />
          <span className={`text-[10px] mt-1 ${isHome ? 'font-extrabold text-[#C68914]' : 'font-semibold'}`}>
            خانه
          </span>
        </button>

        {/* 2. جستجو */}
        <button
          type="button"
          onClick={() => navigate('/search')}
          className={`flex flex-col items-center justify-center h-full transition-colors ${
            isSearch ? 'text-[#C68914]' : 'text-[#5A493A]'
          }`}
        >
          <Search
            className={`w-[21px] h-[21px] ${isSearch ? 'text-[#D89515]' : ''}`}
            strokeWidth={isSearch ? 2.3 : 1.75}
          />
          <span className={`text-[10px] mt-1 ${isSearch ? 'font-extrabold text-[#C68914]' : 'font-semibold'}`}>
            جستجو
          </span>
        </button>

        {/* 3. Raised Center Gold "+" Button (ثبت ملک) */}
        <div className="relative flex flex-col items-center justify-end h-full pb-1.5">
          <button
            type="button"
            onClick={() => navigate('/submit')}
            aria-label="ثبت ملک جدید"
            className={`absolute -top-5 w-[52px] h-[52px] rounded-full gold-gradient-bright flex items-center justify-center border-[3px] border-[#FCF7F0] ${
              isSubmit ? 'ring-2 ring-[#C68914]/50' : ''
            }`}
          >
            <Plus className="w-6 h-6 text-[#2C1E0B]" strokeWidth={2.6} />
          </button>
          <span
            className={`text-[10px] whitespace-nowrap ${
              isSubmit ? 'font-extrabold text-[#C68914]' : 'font-bold text-[#2C2118]'
            }`}
          >
            ثبت ملک
          </span>
        </div>

        {/* 4. علاقه‌مندی‌ها */}
        <button
          type="button"
          onClick={() => navigate('/favorites')}
          className={`relative flex flex-col items-center justify-center h-full transition-colors ${
            isFav ? 'text-[#C68914]' : 'text-[#5A493A]'
          }`}
        >
          <Heart
            className={`w-[21px] h-[21px] ${isFav ? 'fill-[#F4C43F]/25 text-[#D89515]' : ''}`}
            strokeWidth={isFav ? 2.2 : 1.75}
          />
          <span className={`text-[10px] mt-1 whitespace-nowrap ${isFav ? 'font-extrabold text-[#C68914]' : 'font-semibold'}`}>
            علاقه‌مندی‌ها
          </span>
          {favoriteIds.length > 0 && (
            <span className="absolute top-2 left-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#A87314] text-white text-[9px] leading-[16px] text-center font-bold tabular-nums">
              {toPersianDigits(favoriteIds.length)}
            </span>
          )}
        </button>

        {/* 5. حساب من */}
        <button
          type="button"
          onClick={() => navigate(user ? '/dashboard' : '/auth')}
          className={`flex flex-col items-center justify-center h-full transition-colors ${
            isAccount ? 'text-[#C68914]' : 'text-[#5A493A]'
          }`}
        >
          <User
            className={`w-[21px] h-[21px] ${isAccount ? 'text-[#D89515]' : ''}`}
            strokeWidth={isAccount ? 2.2 : 1.75}
          />
          <span className={`text-[10px] mt-1 whitespace-nowrap ${isAccount ? 'font-extrabold text-[#C68914]' : 'font-semibold'}`}>
            حساب من
          </span>
        </button>
      </div>
    </nav>
  );
}
