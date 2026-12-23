import { ArrowUp, ArrowUpLeft, Heart, Home, Phone, Plus, Search, User } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { BRAND_ADVISORS_PUBLIC, toPersianDigits } from '../utils/propertyLogic';
import { BrandLogo } from './BrandLogo';

const FEATURED_NEIGHBORHOODS = [
  'صفائیه',
  'بلوار جمهوری',
  'آزادشهر',
  'ملاصدرا',
  'فهادان',
  'تیمسار فلاحی',
];

const QUICK_LINKS = [
  { label: 'صفحه اصلی', href: '/' },
  { label: 'خرید و فروش', href: '/search?deal=sale' },
  { label: 'رهن و اجاره', href: '/search?deal=rent' },
  { label: 'نقشه املاک یزد', href: '/search?view=map' },
  { label: 'ثبت ملک جدید', href: '/submit' },
  { label: 'علاقه‌مندی‌ها', href: '/favorites' },
  { label: 'درباره بام یزد', href: '/about' },
];

export function Footer() {
  const { pathname, navigate, advisors, openAdvisorModal, openViewingModal } = useApp();
  const list = advisors.length > 0 ? advisors : BRAND_ADVISORS_PUBLIC;

  if (pathname.startsWith('/submit')) return null;

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="mt-16 sm:mt-24 bg-[#F7F7F5] text-[#52525B] border-t border-[#E8E8E4] pb-24 lg:pb-14">
      <div className="max-w-[1320px] mx-auto px-4 sm:px-6">
        {/* Clean Minimal CTA Strip */}
        <div className="py-10 sm:py-14 border-b border-[#E5E5E0] flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-2 max-w-xl">
            <h2 className="text-[20px] sm:text-[26px] font-bold text-[#18181B] leading-[1.4]">
              آماده پیدا کردن ملک بعدی یا معرفی ملک خود در یزد هستید؟
            </h2>
            <p className="text-[13px] sm:text-[14px] text-[#71717A] leading-7">
              همراهی مستقیم کارشناسان محلی، اطلاعات شفاف سند و تور مجازی ۳۶۰ درجه.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/submit')}
              className="btn-primary h-11 px-5 text-[13px] flex-1 sm:flex-initial"
            >
              <Plus className="w-4 h-4" strokeWidth={2.2} />
              <span>ثبت رایگان ملک</span>
            </button>
            <button
              type="button"
              onClick={() => openViewingModal()}
              className="btn-secondary h-11 px-5 text-[13px] flex-1 sm:flex-initial"
            >
              <span>درخواست مشاوره</span>
            </button>
          </div>
        </div>

        {/* Minimal Typographic Directory — zero heavy white card boxes */}
        <div className="py-10 sm:py-12 grid grid-cols-1 lg:grid-cols-12 gap-9 lg:gap-8 items-start">
          <div className="lg:col-span-4 space-y-3">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                navigate('/');
              }}
              className="inline-block"
            >
              <BrandLogo compact variant="dark" showSubtitle />
            </a>
            <p className="text-[13px] text-[#71717A] leading-7 max-w-xs">
              مرجع تخصصی خرید، فروش، رهن و اجاره املاک در یزد با امکان بازدید مجازی ۳۶۰ درجه.
            </p>
            <p className="text-xs text-[#71717A]">
              یزد — همه‌روزه ۹:۰۰ تا ۲۱:۰۰
            </p>
          </div>

          <div className="grid grid-cols-2 gap-6 lg:contents">
            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-semibold text-[#18181B]">دسترسی سریع</h3>
              <ul className="space-y-2 text-[13px]">
                {QUICK_LINKS.map((link) => (
                  <li key={link.href}>
                    <a
                      href={link.href}
                      onClick={(e) => {
                        e.preventDefault();
                        navigate(link.href);
                      }}
                      className="text-[#52525B] hover:text-[#18181B] transition-colors"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-semibold text-[#18181B]">محله‌های شاخص</h3>
              <ul className="space-y-2 text-[13px]">
                {FEATURED_NEIGHBORHOODS.map((area) => (
                  <li key={area}>
                    <button
                      type="button"
                      onClick={() => navigate(`/search?q=${encodeURIComponent(area)}`)}
                      className="text-[#52525B] hover:text-[#18181B] transition-colors"
                    >
                      {area}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-3">
            <h3 className="text-xs font-semibold text-[#18181B]">ارتباط مستقیم با مشاوران</h3>
            <div className="divide-y divide-[#E5E5E0] border-t border-b border-[#E5E5E0]">
              {list.map((adv) => (
                <button
                  key={adv.id}
                  type="button"
                  onClick={() => openAdvisorModal(adv)}
                  className="group w-full min-h-[64px] py-3.5 flex items-center justify-between gap-3 text-right hover:opacity-80 transition-opacity"
                >
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-[#18181B] truncate">
                      {adv.fullName}
                    </div>
                    <div className="text-[12px] text-[#71717A] truncate mt-0.5">
                      {adv.roleTitle || 'مشاور تخصصی املاک بام یزد'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-[#18181B] tabular-nums"
                      dir="ltr"
                    >
                      <Phone className="w-3.5 h-3.5 text-[#9A7B3E]" />
                      {toPersianDigits(adv.phone)}
                    </span>
                    <ArrowUpLeft className="w-3.5 h-3.5 text-[#71717A] group-hover:text-[#18181B] transition-colors" />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Copyright Row */}
        <div className="py-5 border-t border-[#E5E5E0] flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#71717A]">
          <div className="flex items-center gap-2">
            <span className="text-[#18181B] font-semibold">© ۱۴۰۵ املاک بام یزد</span>
            <span aria-hidden="true">·</span>
            <span>تمامی حقوق محفوظ است</span>
          </div>

          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => navigate('/about')}
              className="hover:text-[#18181B] transition-colors"
            >
              درباره ما
            </button>
            <button
              type="button"
              onClick={() => navigate('/contact')}
              className="hover:text-[#18181B] transition-colors"
            >
              تماس با ما
            </button>
            <button
              type="button"
              onClick={scrollToTop}
              aria-label="بازگشت به بالای صفحه"
              className="inline-flex items-center gap-1 text-[#18181B] font-medium hover:opacity-70 transition-opacity"
            >
              <span>بالا</span>
              <ArrowUp className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}

/**
 * Sleek Native iOS-Style Edge-to-Edge White Tab Bar
 */
export function MobileBottomNav() {
  const { pathname, navigate, user, favoriteIds } = useApp();

  if (
    pathname.startsWith('/admin') ||
    pathname.startsWith('/property/') ||
    pathname.startsWith('/submit')
  ) {
    return null;
  }

  const isHome = pathname === '/' || pathname === '';
  const isSearch = pathname.startsWith('/search');
  const isFav = pathname.startsWith('/favorites');
  const isAccount = pathname.startsWith('/dashboard') || pathname.startsWith('/auth');

  return (
    <nav
      aria-label="ناوبری پایین موبایل"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-xl border-t border-[#E5E5E2] pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="h-[64px] px-1.5 grid grid-cols-5 items-center max-w-[520px] mx-auto">
        <button
          type="button"
          onClick={() => navigate('/')}
          className={`relative flex flex-col items-center justify-center min-h-[50px] transition-colors ${
            isHome ? 'text-[#18181B]' : 'text-[#8A8A8F]'
          }`}
        >
          {isHome && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-full bg-[#C49B45]" />
          )}
          <Home className="w-[21px] h-[21px]" strokeWidth={isHome ? 2.15 : 1.65} />
          <span className={`text-[10.5px] mt-1 leading-none ${isHome ? 'font-bold' : 'font-medium'}`}>
            خانه
          </span>
        </button>

        <button
          type="button"
          onClick={() => navigate('/search')}
          className={`relative flex flex-col items-center justify-center min-h-[50px] transition-colors ${
            isSearch ? 'text-[#18181B]' : 'text-[#8A8A8F]'
          }`}
        >
          {isSearch && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-full bg-[#C49B45]" />
          )}
          <Search className="w-[21px] h-[21px]" strokeWidth={isSearch ? 2.15 : 1.65} />
          <span className={`text-[10.5px] mt-1 leading-none ${isSearch ? 'font-bold' : 'font-medium'}`}>
            جستجو
          </span>
        </button>

        <div className="flex items-center justify-center h-full">
          <button
            type="button"
            onClick={() => navigate('/submit')}
            aria-label="ثبت ملک جدید"
            className="w-11 h-11 rounded-full gold-gradient-bright !rounded-full flex items-center justify-center active:scale-95 transition-transform"
          >
            <Plus className="w-5 h-5 text-[#171614]" strokeWidth={2.2} />
          </button>
        </div>

        <button
          type="button"
          onClick={() => navigate('/favorites')}
          className={`relative flex flex-col items-center justify-center min-h-[50px] transition-colors ${
            isFav ? 'text-[#18181B]' : 'text-[#8A8A8F]'
          }`}
        >
          {isFav && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-full bg-[#C49B45]" />
          )}
          <Heart className="w-[21px] h-[21px]" strokeWidth={isFav ? 2.15 : 1.65} />
          <span className={`text-[10.5px] mt-1 leading-none whitespace-nowrap ${isFav ? 'font-bold' : 'font-medium'}`}>
            نشان‌شده
          </span>
          {favoriteIds.length > 0 && (
            <span className="absolute top-1.5 left-4 min-w-[15px] h-[15px] px-0.5 rounded-full bg-[#B58D39] text-white text-[9.5px] leading-[15px] text-center font-semibold tabular-nums">
              {toPersianDigits(favoriteIds.length)}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => navigate(user ? '/dashboard' : '/auth')}
          className={`relative flex flex-col items-center justify-center min-h-[50px] transition-colors ${
            isAccount ? 'text-[#18181B]' : 'text-[#8A8A8F]'
          }`}
        >
          {isAccount && (
            <span aria-hidden="true" className="absolute top-0 inset-x-4 h-[2px] rounded-full bg-[#C49B45]" />
          )}
          <User className="w-[21px] h-[21px]" strokeWidth={isAccount ? 2.15 : 1.65} />
          <span className={`text-[10.5px] mt-1 leading-none whitespace-nowrap ${isAccount ? 'font-bold' : 'font-medium'}`}>
            حساب من
          </span>
        </button>
      </div>
    </nav>
  );
}
