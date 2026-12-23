import { useEffect, useState } from 'react';
import { Calendar, Check, Clock, Copy, MessageCircle, Phone, X } from 'lucide-react';
import { useApp, type AdvisorContactTarget } from '../context/AppContext';
import { BRAND_ADVISORS_PUBLIC, normalizeDigitsToAscii, toPersianDigits } from '../utils/propertyLogic';

function formatWhatsAppUrl(phone: string, advisorName: string, propertyTitle?: string): string {
  const clean = normalizeDigitsToAscii(phone).replace(/\D/g, '');
  const intl = clean.startsWith('0') ? `98${clean.slice(1)}` : clean.startsWith('98') ? clean : `98${clean}`;
  const text = propertyTitle
    ? `سلام ${advisorName} عزیز، درباره ملک «${propertyTitle}» در املاک بام یزد پیام می‌دهم.`
    : `سلام ${advisorName} عزیز، از سامانه املاک بام یزد برای مشاوره ملک پیام می‌دهم.`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(text)}`;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0] || ''}${parts[1][0] || ''}`;
  return name.slice(0, 2);
}

export function AdvisorContactModal() {
  const {
    advisorModal,
    closeAdvisorModal,
    openAdvisorModal,
    openViewingModal,
    advisors,
    notify,
  } = useApp();

  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [advisorModal.open, advisorModal.advisor?.id]);

  useEffect(() => {
    if (!advisorModal.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAdvisorModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [advisorModal.open, closeAdvisorModal]);

  if (!advisorModal.open || !advisorModal.advisor) return null;

  const advisor = advisorModal.advisor;
  const property = advisorModal.property;
  const allAdvisors: AdvisorContactTarget[] =
    advisors.length > 0
      ? advisors
      : BRAND_ADVISORS_PUBLIC.map((a) => ({
          id: a.id,
          fullName: a.fullName,
          phone: a.phone,
          roleTitle: a.roleTitle,
        }));

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(advisor.phone);
      setCopied(true);
      notify(`شماره ${advisor.fullName} کپی شد.`, 'success');
    } catch {
      // Fallback for restricted clipboard contexts
      try {
        const input = document.createElement('input');
        input.value = advisor.phone;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        document.body.removeChild(input);
        setCopied(true);
        notify(`شماره ${advisor.fullName} کپی شد.`, 'success');
      } catch {
        notify(`شماره تماس: ${toPersianDigits(advisor.phone)}`, 'info');
      }
    }
    window.setTimeout(() => setCopied(false), 2400);
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-[#18181B]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="advisor-contact-title"
      data-testid="advisor-contact-modal"
      onClick={closeAdvisorModal}
    >
      <div
        className="w-full sm:max-w-[404px] bg-[#F7F7F5] border border-[#E4E4E0] rounded-t-[26px] sm:rounded-2xl shadow-[0_24px_60px_-20px_rgba(38,33,28,0.28)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-white">
          <span className="w-10 h-1 rounded-full bg-[#D4D4CE]" />
        </div>

        {/* Airy Porcelain & Champagne Header */}
        <div className="bg-white text-[#18181B] px-5 py-4 flex items-center justify-between gap-3 border-b border-[#ECECE9]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-[#F4F4F2] border border-[#D4D4CE] text-[#18181B] flex items-center justify-center font-bold text-sm shrink-0">
              {getInitials(advisor.fullName)}
            </div>
            <div className="min-w-0">
              <h2 id="advisor-contact-title" className="text-base font-extrabold text-[#18181B] truncate">
                {advisor.fullName}
              </h2>
              <p className="text-[11px] text-[#7D622D] font-semibold truncate mt-0.5">
                {advisor.roleTitle || 'مشاور تخصصی املاک بام یزد'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAdvisorModal}
            aria-label="بستن کارت تماس مشاور"
            className="w-9 h-9 rounded-xl bg-[#F4F4F2] hover:bg-[#E5E5E0] text-[#52525B] flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {property && (
            <div className="text-xs text-[#52525B] pb-3 border-b border-[#E5E5E0] flex items-center justify-between gap-2">
              <span className="shrink-0">فایل انتخابی:</span>
              <span className="font-bold text-[#18181B] truncate">{property.title}</span>
            </div>
          )}

          {/* Large Phone Display + Quick Copy */}
          <div className="bg-white border border-[#E5E5E0] rounded-2xl p-3.5 flex items-center justify-between gap-3 shadow-[0_2px_10px_-6px_rgba(38,33,28,0.08)]">
            <div className="min-w-0">
              <span className="block text-[11px] text-[#71717A] mb-0.5">شماره تماس مستقیم</span>
              <span
                dir="ltr"
                data-testid="advisor-phone-display"
                className="block text-lg font-extrabold tracking-wider text-[#18181B] tabular-nums select-all"
              >
                {toPersianDigits(advisor.phone)}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              aria-label={`کپی شماره تماس ${advisor.fullName}`}
              className={`h-10 px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition-colors shrink-0 ${
                copied
                  ? 'gold-gradient-bright border-transparent text-[#18181B]'
                  : 'bg-[#F7F7F5] border-[#E5E5E0] text-[#18181B] hover:border-[#9A7B3E]'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-[#7D622D]" />}
              <span>{copied ? 'کپی شد' : 'کپی شماره'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#71717A]">
            <Clock className="w-3.5 h-3.5 text-[#9A7B3E] shrink-0" />
            <span>پاسخگویی همه‌روزه از ساعت ۹ صبح تا ۲۱ شب · مشاوره رایگان</span>
          </div>

          {/* Primary Actions */}
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <a href={`tel:${advisor.phone}`} className="btn-primary h-11 px-4 text-xs sm:text-sm">
              <Phone className="w-4 h-4" />
              <span>تماس تلفنی</span>
            </a>
            <a
              href={formatWhatsAppUrl(advisor.phone, advisor.fullName, property?.title)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary h-11 px-4 text-xs sm:text-sm"
            >
              <MessageCircle className="w-4 h-4 text-[#1F9954]" />
              <span>واتساپ</span>
            </a>
          </div>

          <button
            type="button"
            onClick={() => {
              const targetAdvisorId = advisor.id;
              const targetProperty = property;
              closeAdvisorModal();
              openViewingModal({ advisorId: targetAdvisorId, property: targetProperty });
            }}
            className="btn-secondary w-full h-11 px-4 text-xs sm:text-sm"
          >
            <Calendar className="w-4 h-4 text-[#9A7B3E]" />
            <span>ثبت درخواست بازدید یا مشاوره</span>
          </button>

          {/* Quick Switch Between Agency Advisors */}
          {allAdvisors.length > 1 && (
            <div className="pt-3 border-t border-[#ECECE9] flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#71717A]">سایر مشاوران:</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {allAdvisors.map((item) => {
                  const active = item.id === advisor.id || item.phone === advisor.phone;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openAdvisorModal(item, { property })}
                      className={`h-9 px-3 rounded-full text-[11px] font-bold transition-colors ${
                        active
                          ? 'gold-gradient-bright !rounded-full text-[#171614]'
                          : 'bg-[#F4F4F2] text-[#52525B] hover:bg-[#E5E5E0] hover:text-[#18181B]'
                      }`}
                    >
                      {item.fullName}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
