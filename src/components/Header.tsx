import { useEffect, useState } from 'react';
import { Heart, Phone, Plus, Shield, User } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { BRAND_ADVISORS_PUBLIC, toPersianDigits } from '../utils/propertyLogic';
import { BrandLogo } from './BrandLogo';

/**
 * Desktop-only sleek warm-espresso & gold navigation bar.
 * On Mobile (< 1024px), each page renders the native YazdPageHero glass top bar
 * matching the 3 attached mobile mockups with zero duplicate header clutter.
 */
export function Header() {
  const {
    pathname,
    search,
    navigate,
    user,
    advisors,
    adminSetupRequired,
    favoriteIds,
    openAdvisorModal,
  } = useApp();
  const [scrolled, setScrolled] = useState(false);

  const contactList = advisors.length > 0 ? advisors : BRAND_ADVISORS_PUBLIC;

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const navItems = [
    { label: 'صفحه اصلی', href: '/' },
    { label: 'خرید ملک', href: '/search?deal=sale' },
    { label: 'رهن و اجاره', href: '/search?deal=rent' },
    { label: 'جستجو و نقشه', href: '/search' },
    { label: 'مشاوران و تماس', href: '/contact' },
  ];

  const isActive = (href: string) => {
    if (href === '/') return pathname === '/';
    if (href.includes('?')) {
      const [p, q] = href.split('?');
      return pathname === p && search === `?${q}`;
    }
    if (href === '/contact') return pathname === '/contact' || pathname === '/about';
    return pathname === href && !search;
  };

  const isStaff = user && ['super_admin', 'listing_manager', 'advisor'].includes(user.role);

  return (
    <div className="hidden lg:block sticky top-0 z-40">
      {/* Slim Direct Advisors Utility Strip */}
      <div className="bg-[#1D1510] text-[#EADCCB] text-xs border-b border-[#F5C74F]/15">
        <div className="max-w-[1320px] mx-auto px-6 h-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <span className="text-[#B8A592]">تماس مستقیم مشاوران بام یزد:</span>
            <div className="flex items-center gap-4">
              {contactList.slice(0, 2).map((adv) => (
                <button
                  key={adv.id}
                  type="button"
                  onClick={() => openAdvisorModal(adv)}
                  className="inline-flex items-center gap-1.5 text-[#FCF6EE] hover:text-[#F5C74F] transition-colors whitespace-nowrap"
                >
                  <Phone className="w-3 h-3 text-[#F4C43F] shrink-0" />
                  <span className="font-semibold">{adv.fullName}</span>
                  <span className="text-[#D4C3B0] tabular-nums" dir="ltr">
                    {toPersianDigits(adv.phone)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/about')}
              className="text-[#D4C3B0] hover:text-white transition-colors whitespace-nowrap"
            >
              درباره بام یزد
            </button>
            <button
              type="button"
              onClick={() => navigate('/favorites')}
              className="inline-flex items-center gap-1.5 text-[#D4C3B0] hover:text-white transition-colors whitespace-nowrap"
            >
              <Heart className="w-3.5 h-3.5 text-[#F4C43F]" />
              <span>علاقه‌مندی‌ها</span>
              {favoriteIds.length > 0 && (
                <span className="text-[#F5C74F] tabular-nums">
                  ({toPersianDigits(favoriteIds.length)})
                </span>
              )}
            </button>
            {(isStaff || adminSetupRequired) && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="inline-flex items-center gap-1.5 text-[#F5C74F] hover:text-white transition-colors whitespace-nowrap font-semibold"
              >
                <Shield className="w-3.5 h-3.5" />
                <span>{adminSetupRequired ? 'راه‌اندازی مدیریت' : 'پنل مدیریت'}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main Warm-Espresso & Gold Desktop Navigation Bar */}
      <header
        className={`transition-all duration-200 border-b ${
          scrolled
            ? 'bg-[#241A12]/96 backdrop-blur-md border-[#F4C43F]/22 shadow-[0_8px_28px_rgba(24,14,4,0.28)]'
            : 'bg-[#241A12]/92 backdrop-blur-md border-white/10'
        }`}
      >
        <div className="max-w-[1320px] mx-auto px-6 h-[68px] flex items-center justify-between gap-6">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              navigate('/');
            }}
            className="focus-visible:outline-2 focus-visible:outline-[#F4C43F] rounded-lg shrink-0"
          >
            <BrandLogo compact variant="light" />
          </a>

          <nav
            aria-label="ناوبری اصلی"
            className="flex items-center gap-7 text-sm font-medium text-[#E5D7C6]"
          >
            {navItems.map((item) => {
              const active = isActive(item.href);
              return (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    navigate(item.href);
                  }}
                  className={`relative py-2 whitespace-nowrap shrink-0 transition-colors ${
                    active ? 'text-[#F6CC56] font-bold' : 'hover:text-white'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute right-0 left-0 -bottom-[1px] h-[2.5px] rounded-full bg-gradient-to-l from-[#F7CE4C] to-[#C69022]" />
                  )}
                </a>
              );
            })}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => navigate(user ? '/dashboard' : '/auth')}
              className="h-10 px-4 rounded-full bg-white/10 hover:bg-white/18 border border-white/18 text-[#FAF4EC] text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <User className="w-4 h-4 text-[#F5C74F]" />
              <span>{user ? user.fullName.split(' ')[0] : 'ورود / حساب من'}</span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/submit')}
              className="btn-accent h-10 px-5 text-xs font-extrabold"
            >
              <Plus className="w-4 h-4" strokeWidth={2.5} />
              <span>ثبت ملک</span>
            </button>
          </div>
        </div>
      </header>
    </div>
  );
}
