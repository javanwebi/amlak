interface BrandLogoProps {
  compact?: boolean;
  variant?: 'dark' | 'light';
  showSubtitle?: boolean;
}

export function BrandLogo({
  compact = false,
  variant = 'dark',
  showSubtitle = false,
}: BrandLogoProps) {
  const isLight = variant === 'light';
  const strokePrimary = isLight ? 'rgba(255,255,255,0.92)' : '#18181B';
  const strokeAccent = isLight ? '#E0C896' : '#9A7B3E';

  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 select-none">
      <svg
        width={compact ? 26 : 32}
        height={compact ? 26 : 32}
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <path
          d="M6 28V16.5L13 12V28"
          stroke={strokePrimary}
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M23 28V15.5L30 19V28"
          stroke={strokePrimary}
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M13 28V7.5L23 12V28"
          stroke={strokeAccent}
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M5 28H31"
          stroke={strokePrimary}
          strokeWidth="1.5"
          strokeLinecap="round"
        />
      </svg>

      <span className="flex flex-col leading-none text-right">
        <span
          className={`${compact ? 'text-[18px]' : 'text-[22px]'} font-bold leading-none ${
            isLight ? 'text-white' : 'text-[#18181B]'
          }`}
        >
          بام یزد
        </span>
        {showSubtitle && (
          <span
            dir="ltr"
            className={`text-[8.5px] font-medium tracking-[0.26em] mt-1 uppercase ${
              isLight ? 'text-white/75' : 'text-[#71717A]'
            }`}
          >
            BAM YAZD
          </span>
        )}
      </span>
    </span>
  );
}
