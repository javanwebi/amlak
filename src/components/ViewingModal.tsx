import { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, Clock, Phone, UserCheck, X } from 'lucide-react';
import { api } from '../api/client';
import { useApp } from '../context/AppContext';
import type { ViewingRequestType } from '../types';
import { formatPropertyPrimaryPrice } from '../utils/propertyLogic';

const TIME_SLOTS = [
  'صبح (۹ تا ۱۲)',
  'ظهر (۱۲ تا ۱۵)',
  'عصر (۱۶ تا ۱۹)',
  'عصر دیرهنگام (۱۹ تا ۲۱)',
];

const UPCOMING_DAYS = [
  'فردا',
  'پس‌فردا',
  'شنبه آینده',
  'یکشنبه آینده',
  'دوشنبه آینده',
  'سه‌شنبه آینده',
];

export function ViewingModal() {
  const { viewingModal, closeViewingModal, user, notify } = useApp();
  const [requestType, setRequestType] = useState<ViewingRequestType>('in_person');
  const [preferredDate, setPreferredDate] = useState(UPCOMING_DAYS[0]);
  const [preferredSlot, setPreferredSlot] = useState(TIME_SLOTS[2]);
  const [requesterName, setRequesterName] = useState('');
  const [requesterPhone, setRequesterPhone] = useState('');
  const [requesterNotes, setRequesterNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ trackingCode: string; message: string } | null>(null);

  useEffect(() => {
    if (viewingModal.open) {
      setRequestType(viewingModal.property ? 'in_person' : 'consultation');
      setRequesterName(user?.fullName || '');
      setRequesterPhone(user?.phone || '');
      setRequesterNotes('');
      setError(null);
      setResult(null);
    }
  }, [viewingModal.open, viewingModal.property, user]);

  useEffect(() => {
    if (!viewingModal.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeViewingModal();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [viewingModal.open, closeViewingModal]);

  if (!viewingModal.open) return null;

  const prop = viewingModal.property;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await api.submitViewing({
        propertyId: prop?.id,
        advisorId: viewingModal.advisorId || prop?.advisorId,
        requestType,
        preferredDate,
        preferredSlot,
        requesterName,
        requesterPhone,
        requesterNotes,
      });
      setResult({ trackingCode: res.request.trackingCode, message: res.message });
      notify('درخواست شما با موفقیت ثبت شد.', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت درخواست با خطا مواجه شد.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-[#241A12]/55 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="viewing-modal-title"
      onClick={closeViewingModal}
    >
      <div
        className="w-full sm:max-w-lg bg-[#FCF8F3] border border-[#E5D6C3] rounded-t-[28px] sm:rounded-[24px] max-h-[90vh] overflow-y-auto shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Handle */}
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center bg-[#2C2118]">
          <span className="w-10 h-1 rounded-full bg-white/30" />
        </div>

        {/* Header */}
        <div className="bg-gradient-to-l from-[#2C2118] via-[#3A291B] to-[#241A12] text-white px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <h2 id="viewing-modal-title" className="text-base font-extrabold">
              {prop ? 'ثبت درخواست بازدید ملک' : 'درخواست مشاوره تخصصی بام یزد'}
            </h2>
            <p className="text-xs text-[#F5C74F] mt-0.5">
              زمان انتخابی پس از هماهنگی مشاور قطعی خواهد شد.
            </p>
          </div>
          <button
            type="button"
            onClick={closeViewingModal}
            aria-label="بستن پنجره درخواست بازدید"
            className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          {result ? (
            <div className="py-6 text-center space-y-4">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#FBEBD0] border border-[#E7C67E] flex items-center justify-center">
                <CheckCircle2 className="w-7 h-7 text-[#A87314]" />
              </div>
              <h3 className="text-lg font-extrabold text-[#2C2118]">درخواست شما ثبت شد</h3>
              <p className="text-sm text-[#6E5C4C] leading-7 max-w-sm mx-auto">{result.message}</p>
              <div className="inline-flex items-center gap-3 px-4 py-2.5 rounded-full bg-white border border-[#EADBC8] text-sm">
                <span className="text-[#6E5C4C]">کد پیگیری:</span>
                <span className="font-extrabold text-[#2C2118] tabular-nums" dir="ltr">
                  {result.trackingCode}
                </span>
              </div>
              <div className="text-xs text-[#6E5C4C]">
                وضعیت: <span className="font-bold text-[#A87314]">در انتظار هماهنگی مشاور</span>
              </div>
              <div className="pt-2">
                <button type="button" onClick={closeViewingModal} className="btn-primary h-11 px-8 text-sm">
                  بستن
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {prop && (
                <div className="flex items-center gap-3 pb-4 border-b border-[#EFE2D2]">
                  {prop.images[0] && (
                    <img
                      src={prop.images[0].url}
                      alt={prop.title}
                      referrerPolicy="no-referrer"
                      className="w-16 h-12 rounded-xl object-cover shrink-0 bg-[#EFE4D6]"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-extrabold text-[#2C2118] truncate">{prop.title}</div>
                    <div className="text-xs text-[#6E5C4C] mt-0.5 tabular-nums">
                      {prop.neighborhood} · {formatPropertyPrimaryPrice(prop)}
                    </div>
                  </div>
                </div>
              )}

              <div>
                <span className="block text-xs font-bold text-[#5A493A] mb-2">نوع درخواست</span>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'in_person' as const, label: 'بازدید حضوری', icon: UserCheck },
                    { id: 'phone_call' as const, label: 'تماس تلفنی', icon: Phone },
                    { id: 'consultation' as const, label: 'مشاوره معامله', icon: Calendar },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = requestType === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRequestType(opt.id)}
                        className={`min-h-[46px] px-2 py-2.5 rounded-2xl border text-xs font-bold flex flex-col items-center gap-1 transition-all ${
                          active
                            ? 'gold-gradient-deep border-transparent text-white'
                            : 'bg-white border-[#E5D6C3] text-[#5A493A] hover:border-[#C69022]'
                        }`}
                      >
                        <Icon className={`w-4 h-4 ${active ? 'text-[#FBE29D]' : 'text-[#C69022]'}`} />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="vr-date" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    روز پیشنهادی
                  </label>
                  <select
                    id="vr-date"
                    value={preferredDate}
                    onChange={(e) => setPreferredDate(e.target.value)}
                    className="select-luxury w-full h-11 text-sm"
                  >
                    {UPCOMING_DAYS.map((day) => (
                      <option key={day} value={day}>
                        {day}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="vr-slot" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    بازه زمانی پیشنهادی
                  </label>
                  <select
                    id="vr-slot"
                    value={preferredSlot}
                    onChange={(e) => setPreferredSlot(e.target.value)}
                    className="select-luxury w-full h-11 text-sm"
                  >
                    {TIME_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-[#625F5B]">
                <Clock className="w-3.5 h-3.5 text-[#B48F46] shrink-0" />
                <span>این بازه صرفاً زمان پیشنهادی است و با تأیید مشاور نهایی می‌شود.</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="vr-name" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    نام و نام خانوادگی *
                  </label>
                  <input
                    id="vr-name"
                    type="text"
                    required
                    value={requesterName}
                    onChange={(e) => setRequesterName(e.target.value)}
                    placeholder="مثال: علی حسینی"
                    className="input-luxury h-11 px-3.5"
                  />
                </div>
                <div>
                  <label htmlFor="vr-phone" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    شماره تماس *
                  </label>
                  <input
                    id="vr-phone"
                    type="tel"
                    dir="ltr"
                    required
                    value={requesterPhone}
                    onChange={(e) => setRequesterPhone(e.target.value)}
                    placeholder="09131234567"
                    className="input-luxury h-11 px-3.5 text-left tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="vr-notes" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                  توضیحات تکمیلی (اختیاری)
                </label>
                <textarea
                  id="vr-notes"
                  rows={2}
                  value={requesterNotes}
                  onChange={(e) => setRequesterNotes(e.target.value)}
                  placeholder="سوال یا نکات مهم درباره زمان بازدید یا شرایط معامله..."
                  className="input-luxury p-3"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="text-xs text-[#9E2A2B] bg-[#FCEAEA] border border-[#F5C2C2] rounded-xl px-3.5 py-2.5"
                >
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button type="button" onClick={closeViewingModal} className="btn-secondary h-11 px-5 text-sm">
                  انصراف
                </button>
                <button type="submit" disabled={submitting} className="btn-primary h-11 px-6 text-sm">
                  {submitting ? 'در حال ثبت...' : 'ثبت درخواست'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
