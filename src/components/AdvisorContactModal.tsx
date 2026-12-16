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
      className="fixed inset-0 z-[60] bg-[#241A12]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="advisor-contact-title"
      data-testid="advisor-contact-modal"
      onClick={closeAdvisorModal}
    >
      <div
        className="w-full sm:max-w-[400px] bg-[#FCF8F3] border border-[#E5D6C3] rounded-t-[28px] sm:rounded-[24px] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#2C2118]">
          <span className="w-10 h-1 rounded-full bg-white/30" />
        </div>

        {/* Warm Espresso & Gold Header */}
        <div className="bg-gradient-to-l from-[#2C2118] via-[#3A291B] to-[#241A12] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl gold-gradient-deep flex items-center justify-center font-extrabold text-sm shrink-0">
              {getInitials(advisor.fullName)}
            </div>
            <div className="min-w-0">
              <h2 id="advisor-contact-title" className="text-base font-extrabold text-white truncate">
                {advisor.fullName}
              </h2>
              <p className="text-[11px] text-[#F5C74F] truncate mt-0.5">
                {advisor.roleTitle || 'مشاور تخصصی املاک بام یزد'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeAdvisorModal}
            aria-label="بستن کارت تماس مشاور"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {property && (
            <div className="text-xs text-[#6E5C4C] pb-3 border-b border-[#EFE2D2] flex items-center justify-between gap-2">
              <span className="shrink-0">فایل انتخابی:</span>
              <span className="font-bold text-[#2C2118] truncate">{property.title}</span>
            </div>
          )}

          {/* Large Phone Display + Quick Copy */}
          <div className="bg-white border border-[#EADBC8] rounded-2xl p-3.5 flex items-center justify-between gap-3 shadow-xs">
            <div className="min-w-0">
              <span className="block text-[11px] text-[#8E7A68] mb-0.5">شماره تماس مستقیم</span>
              <span
                dir="ltr"
                data-testid="advisor-phone-display"
                className="block text-lg font-extrabold tracking-wider text-[#2C2118] tabular-nums select-all"
              >
                {toPersianDigits(advisor.phone)}
              </span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              aria-label={`کپی شماره تماس ${advisor.fullName}`}
              className={`h-10 px-3.5 rounded-full text-xs font-bold inline-flex items-center gap-1.5 border transition-colors shrink-0 ${
                copied
                  ? 'gold-gradient-deep border-transparent text-white'
                  : 'bg-[#F7EFE6] border-[#E5D6C3] text-[#2C2118] hover:border-[#C69022]'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 text-[#A87314]" />}
              <span>{copied ? 'کپی شد' : 'کپی شماره'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#6E5C4C]">
            <Clock className="w-3.5 h-3.5 text-[#C69022] shrink-0" />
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
            className="btn-accent w-full h-11 px-4 text-xs sm:text-sm"
          >
            <Calendar className="w-4 h-4" />
            <span>ثبت درخواست بازدید یا مشاوره</span>
          </button>

          {/* Quick Switch Between Agency Advisors */}
          {allAdvisors.length > 1 && (
            <div className="pt-3 border-t border-[#EFE2D2] flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#8E7A68]">سایر مشاوران:</span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {allAdvisors.map((item) => {
                  const active = item.id === advisor.id || item.phone === advisor.phone;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openAdvisorModal(item, { property })}
                      className={`h-8 px-3 rounded-full text-[11px] font-bold transition-colors ${
                        active
                          ? 'gold-gradient-deep text-white'
                          : 'bg-[#F2E7DA] text-[#5A493A] hover:bg-[#E7D6C2] hover:text-[#2C2118]'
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
