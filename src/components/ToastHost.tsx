import { AlertCircle, CheckCircle2, GitCompareArrows, Info, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { toPersianDigits } from '../utils/propertyLogic';

export function ToastHost() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-4 lg:top-24 left-4 z-[70] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)]"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl border shadow-xl text-sm ${
            t.type === 'error'
              ? 'bg-[#FCF8F3] border-[#E0A3A3] text-[#7D2223]'
              : t.type === 'success'
              ? 'bg-[#2C2118] border-[#F4C43F]/45 text-white'
              : 'bg-[#FCF8F3] border-[#E5D6C3] text-[#2C2118]'
          }`}
        >
          {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-[#F5C74F] shrink-0" />}
          {t.type === 'error' && <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />}
          {t.type === 'info' && <Info className="w-4 h-4 text-[#C69022] shrink-0" />}
          <span className="flex-1 text-xs sm:text-sm leading-6">{t.text}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="بستن اعلان"
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function CompareFloatingBar() {
  const { compareIds, properties, navigate, clearCompare, pathname } = useApp();
  if (compareIds.length === 0 || pathname === '/compare' || pathname.startsWith('/admin')) {
    return null;
  }

  const selected = properties.filter((p) => compareIds.includes(p.id));
  if (selected.length === 0) return null;

  return (
    <div className="fixed bottom-[82px] lg:bottom-6 right-3.5 sm:right-6 z-40 bg-[#2C2118] text-white border border-[#F4C43F]/35 rounded-full px-4 py-2 shadow-xl flex items-center gap-3 max-w-[calc(100vw-5.5rem)] sm:max-w-md">
      <GitCompareArrows className="w-4.5 h-4.5 text-[#F5C74F] shrink-0" />
      <div className="text-xs leading-5 min-w-0">
        <div className="font-bold whitespace-nowrap">
          {toPersianDigits(selected.length)} ملک برای مقایسه
        </div>
        <div className="text-[#DFD0BF] truncate max-w-[140px] sm:max-w-[180px]">
          {selected.map((p) => p.title).join('، ')}
        </div>
      </div>
      <button
        type="button"
        onClick={() => navigate('/compare')}
        className="btn-accent h-8 px-3.5 text-xs shrink-0"
      >
        مقایسه
      </button>
      <button
        type="button"
        onClick={clearCompare}
        aria-label="پاک کردن فهرست مقایسه"
        className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="card-luxury p-8 sm:p-10 text-center space-y-3">
      <h3 className="text-base font-extrabold text-[#2C2118]">{title}</h3>
      <p className="text-sm text-[#6E5C4C] max-w-md mx-auto leading-7">{description}</p>
      {actionLabel && onAction && (
        <div className="pt-2">
          <button type="button" onClick={onAction} className="btn-primary h-11 px-6 text-sm">
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function PropertyCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="card-luxury overflow-hidden animate-pulse">
          <div className="aspect-[16/10] bg-[#EFE4D6]" />
          <div className="p-4 space-y-3">
            <div className="h-4 bg-[#EFE4D6] rounded-full w-3/4" />
            <div className="h-3 bg-[#EFE4D6] rounded-full w-1/2" />
          </div>
        </div>
      ))}
    </div>
  );
}
