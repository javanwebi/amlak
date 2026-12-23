import { useEffect, useState } from 'react';
import { Heart, Plus, Shield, User } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { toPersianDigits } from '../utils/propertyLogic';
import { BrandLogo } from './BrandLogo';

/**
 * Single-row, 3-zone pure-white sticky navigation bar (68px).
 * Mobile (< 1024px) renders the sleek native header inside each page.
 */
export function Header() {
  const { pathname, search, navigate, user, favoriteIds } = useApp();
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const navItems = [
    { label: 'صفحه اصلی', href: '/' },
    { label: 'خرید و فروش', href: '/search?deal=sale' },
    { label: 'رهن و اجاره', href: '/search?deal=rent' },
    { label: 'نقشه املاک', href: '/search?view=map' },
    { label: 'مشاوران', href: '/contact' },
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
    <header
      className={`hidden lg:block sticky top-0 z-40 transition-colors duration-200 border-b ${
        scrolled
          ? 'bg-white/95 backdrop-blur-md border-[#E5E5E2] shadow-[0_6px_20px_-16px_rgba(0,0,0,0.16)]'
          : 'bg-white border-[#ECECE9]'
      }`}
    >
      <div className="max-w-[1320px] mx-auto px-6 h-[68px] flex items-center justify-between gap-8">
        {/* Zone 1: Minimal Brand Wordmark */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate('/');
          }}
          className="focus-visible:outline-2 focus-visible:outline-[#18181B] rounded-lg shrink-0"
        >
          <BrandLogo compact variant="dark" />
        </a>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav
          aria-label="ناوبری اصلی"
          className="flex items-center gap-7 text-[13.5px] font-medium text-[#52525B]"
        >
          {navItems.map((item) => {
            const active = isActive(item.href);
            return (
              <a
                key={item.href}
                href={item.href}
                data-active={active ? 'true' : 'false'}
                onClick={(e) => {
                  e.preventDefault();
                  navigate(item.href);
                }}
                className={`nav-underline py-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  active ? 'text-[#18181B] font-semibold' : 'hover:text-[#18181B]'
                }`}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Quiet Actions + Single Solid Primary CTA */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/favorites')}
            aria-label="علاقه‌مندی‌ها"
            className="relative h-9 w-9 rounded-lg text-[#52525B] hover:text-[#18181B] hover:bg-[#F4F4F2] inline-flex items-center justify-center transition-colors"
          >
            <Heart className="w-[17px] h-[17px]" strokeWidth={1.75} />
            {favoriteIds.length > 0 && (
              <span className="absolute top-1 right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#B58D39] text-white text-[9px] leading-[14px] text-center font-bold tabular-nums">
                {toPersianDigits(favoriteIds.length)}
              </span>
            )}
          </button>

          {isStaff && (
            <button
              type="button"
              onClick={() => navigate('/admin')}
              aria-label="پنل مدیریت"
              className="h-9 px-3 rounded-lg text-[#52525B] hover:text-[#18181B] hover:bg-[#F4F4F2] text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Shield className="w-3.5 h-3.5" strokeWidth={1.8} />
              <span>مدیریت</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => navigate(user ? '/dashboard' : '/auth')}
            className="h-9 px-3 rounded-lg text-[#52525B] hover:text-[#18181B] hover:bg-[#F4F4F2] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <User className="w-4 h-4" strokeWidth={1.75} />
            <span>{user ? user.fullName.split(' ')[0] : 'ورود'}</span>
          </button>

          <button
            type="button"
            onClick={() => navigate('/submit')}
            className="btn-primary h-9 px-4 text-[13px] mr-1"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={2.2} />
            <span>ثبت ملک</span>
          </button>
        </div>
      </div>
    </header>
  );
}
