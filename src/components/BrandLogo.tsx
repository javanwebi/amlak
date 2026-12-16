interface BrandLogoProps {
  compact?: boolean;
  variant?: 'dark' | 'light';
  showSubtitle?: boolean;
}

export function BrandLogo({
  compact = false,
  variant = 'dark',
  showSubtitle = true,
}: BrandLogoProps) {
  const isLight = variant === 'light';
  const strokeMain = isLight ? '#F5C443' : '#C28B1E';
  const strokeAccent = isLight ? '#FBE18D' : '#D99E26';
  const strokeBase = isLight ? '#E7B032' : '#8C5C0C';

  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 select-none">
      {/* Golden Skyline Architectural Emblem */}
      <svg
        width={compact ? 34 : 42}
        height={compact ? 30 : 36}
        viewBox="0 0 48 40"
        fill="none"
        aria-hidden="true"
        className="shrink-0 drop-shadow-[0_2px_6px_rgba(0,0,0,0.22)]"
      >
        <path
          d="M6 34V18L16 11V34"
          stroke={strokeMain}
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M16 34V6L28 13V34"
          stroke={strokeAccent}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M28 34V16L40 22V34"
          stroke={strokeMain}
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M21 13V34M24.5 15V34M11 19V34M33.5 22.5V34"
          stroke={strokeBase}
          strokeWidth="1.65"
          strokeLinecap="round"
        />
        <path
          d="M3 34H44"
          stroke={strokeAccent}
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>

      {/* Bilingual Wordmark matching Mockup Header */}
      <span className="flex flex-col leading-none text-right">
        <span
          className={`${compact ? 'text-[17px]' : 'text-[21px]'} font-extrabold tracking-tight ${
            isLight
              ? 'text-white drop-shadow-[0_2px_6px_rgba(24,14,4,0.45)]'
              : 'text-[#2C2118]'
          }`}
        >
          بام یزد
        </span>
        {showSubtitle && (
          <span
            dir="ltr"
            className={`${compact ? 'text-[9px]' : 'text-[10px]'} font-bold tracking-[0.22em] mt-1 ${
              isLight ? 'text-[#F5C74F]' : 'text-[#A87314]'
            }`}
          >
            BAM YAZD
          </span>
        )}
      </span>
    </span>
  );
}
