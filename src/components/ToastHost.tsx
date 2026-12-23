import { AlertCircle, CheckCircle2, GitCompareArrows, Info, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { toPersianDigits } from '../utils/propertyLogic';

export function ToastHost() {
  const { toasts, dismissToast } = useApp();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-16 lg:top-20 left-4 z-[70] flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)]"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-center gap-2.5 px-4 py-3 rounded-xl border bg-white/97 backdrop-blur-md shadow-[0_12px_28px_-14px_rgba(0,0,0,0.2)] text-sm ${
            t.type === 'error'
              ? 'border-[#FECACA] text-[#991B1B]'
              : 'border-[#E5E5E0] text-[#18181B]'
          }`}
        >
          {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-[#18181B] shrink-0" />}
          {t.type === 'error' && <AlertCircle className="w-4 h-4 text-[#B91C1C] shrink-0" />}
          {t.type === 'info' && <Info className="w-4 h-4 text-[#9A7B3E] shrink-0" />}
          <span className="flex-1 text-xs sm:text-sm leading-6">{t.text}</span>
          <button
            type="button"
            onClick={() => dismissToast(t.id)}
            aria-label="بستن اعلان"
            className="text-[#71717A] hover:text-[#18181B]"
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
    <div className="fixed bottom-[74px] lg:bottom-6 right-3 sm:right-6 z-40 bg-white/95 backdrop-blur-md text-[#18181B] border border-[#E5E5E0] rounded-full pl-2 pr-4 py-2 shadow-[0_14px_34px_-12px_rgba(24,24,27,0.2)] flex items-center gap-2.5 max-w-[calc(100vw-1.5rem)]">
      <GitCompareArrows className="w-4 h-4 text-[#9A7B3E] shrink-0" />
      <span className="text-xs font-semibold whitespace-nowrap tabular-nums">
        {toPersianDigits(selected.length)} ملک برای مقایسه
      </span>
      <button
        type="button"
        onClick={() => navigate('/compare')}
        className="btn-primary h-8 px-3.5 !rounded-full text-xs shrink-0"
      >
        مشاهده
      </button>
      <button
        type="button"
        onClick={clearCompare}
        aria-label="پاک کردن فهرست مقایسه"
        className="w-8 h-8 rounded-full hover:bg-[#F4F4F2] text-[#71717A] hover:text-[#18181B] flex items-center justify-center shrink-0 transition-colors"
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
    <div className="py-14 px-6 text-center space-y-3 border border-[#ECECE9] rounded-2xl bg-[#FAFAFA]">
      <h3 className="text-base font-bold text-[#18181B]">{title}</h3>
      <p className="text-sm text-[#71717A] max-w-md mx-auto leading-7">{description}</p>
      {actionLabel && onAction && (
        <div className="pt-2">
          <button type="button" onClick={onAction} className="btn-primary h-10 px-5 text-xs sm:text-sm">
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

export function PropertyCardsSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-3 animate-pulse">
          <div className="aspect-[4/3] rounded-xl bg-[#F0F0ED]" />
          <div className="h-3.5 bg-[#F0F0ED] rounded w-1/3" />
          <div className="h-4 bg-[#F0F0ED] rounded w-3/4" />
          <div className="h-3.5 bg-[#F0F0ED] rounded w-1/2" />
        </div>
      ))}
    </div>
  );
}
