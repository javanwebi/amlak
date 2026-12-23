import { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Phone,
  Send,
} from 'lucide-react';
import { api } from '../api/client';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import { BRAND_ADVISORS_PUBLIC, toPersianDigits } from '../utils/propertyLogic';

const HERO_IMG = '/src/assets/images/hero_yazd_villa_1796828166951.jpg';

const SERVICES = [
  {
    num: '۰۱',
    title: 'خرید و فروش تخصصی ملک',
    desc: 'همراهی دقیق از جستجوی هدفمند و بازدید کارشناسی تا تنظیم قرارداد مطمئن در مناطق مختلف شهر یزد.',
  },
  {
    num: '۰۲',
    title: 'رهن و اجاره املاک',
    desc: 'معرفی واحدهای مسکونی، ویلایی و تجاری متناسب با بودجه و شرایط سکونت یا کسب‌وکار شما.',
  },
  {
    num: '۰۳',
    title: 'ثبت و معرفی حرفه‌ای ملک',
    desc: 'بررسی دقیق مشخصات، حفظ محرمانگی اطلاعات تماس مالک و ارائه شفاف ملک همراه با تور مجازی ۳۶۰ درجه.',
  },
  {
    num: '۰۴',
    title: 'مشاوره معاملات و ارزیابی',
    desc: 'گفت‌وگوی مستقیم با مشاوران بام یزد برای انتخاب هوشمندانه و قیمت‌گذاری واقع‌بینانه در بازار مسکن یزد.',
  },
];

export function AboutContactPage({ defaultFocus = 'about' }: { defaultFocus?: 'about' | 'contact' }) {
  const { advisors, openViewingModal, openAdvisorModal, notify, navigate } = useApp();
  const advisorList = advisors.length > 0 ? advisors : BRAND_ADVISORS_PUBLIC;

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [subject, setSubject] = useState('درخواست مشاوره خرید یا فروش ملک');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.submitContact({ fullName, phone, subject, message });
      setSent(true);
      setFullName('');
      setPhone('');
      setMessage('');
      notify('پیام شما با موفقیت ثبت شد.', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ثبت پیام ناموفق بود.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="pb-6">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="profile"
        backFallback="/"
        title={defaultFocus === 'contact' ? 'مشاوران و تماس با بام یزد' : 'درباره املاک بام یزد'}
        subtitle="مشاوره تخصصی خرید، فروش، رهن و اجاره املاک در قلب یزد"
        breadcrumb={[
          { label: 'خانه', href: '/' },
          { label: defaultFocus === 'contact' ? 'تماس و مشاوران' : 'درباره ما' },
        ]}
      />

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4 sm:pt-10 space-y-9 sm:space-y-20">
        {/* Editorial Intro */}
        <section className="card-luxury overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-6 p-5 sm:p-11 flex flex-col justify-center space-y-3.5 sm:space-y-5">
            <span className="editorial-eyebrow">املاک بام یزد</span>
            <h2 className="text-[20px] sm:text-[34px] font-bold text-[#18181B] leading-[1.32] sm:leading-[1.28]">
              نگاهی دقیق، شفاف و حرفه‌ای به معاملات ملک در شهر یزد
            </h2>
            <p className="text-xs sm:text-[15px] text-[#52525B] leading-6 sm:leading-8">
              مجموعه املاک بام یزد با تمرکز بر ارائه اطلاعات شفاف سند، بازدید مجازی ۳۶۰ درجه، حفظ
              محرمانگی اطلاعات مالکان و همراهی مستقیم مشاوران در تمامی مراحل خرید، فروش، رهن و
              اجاره، بستری منظم برای تصمیم‌گیری مطمئن در بازار املاک یزد فراهم کرده است.
            </p>
            <div className="pt-1 sm:pt-2 grid grid-cols-2 sm:flex sm:flex-wrap gap-2.5 sm:gap-3">
              <button type="button" onClick={() => navigate('/search')} className="btn-primary h-11 px-4 sm:px-6 text-xs sm:text-sm">
                مشاهده آگهی‌ها
              </button>
              <button type="button" onClick={() => openViewingModal()} className="btn-secondary h-11 px-4 sm:px-6 text-xs sm:text-sm">
                درخواست مشاوره
              </button>
            </div>
          </div>
          <div className="lg:col-span-6 min-h-[188px] sm:min-h-[260px] bg-[#F4F4F2]">
            <img
              src={HERO_IMG}
              alt="معماری مدرن یزد — املاک بام یزد"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </section>

        {/* Advisors Section */}
        <section aria-labelledby="about-advisors" className="space-y-6">
          <div className="pb-4 border-b border-[#E5E5E0] space-y-1.5">
            <span className="editorial-eyebrow">ارتباط مستقیم</span>
            <h2 id="about-advisors" className="text-[22px] sm:text-[30px] font-bold text-[#18181B]">
              مشاوران املاک بام یزد
            </h2>
            <p className="text-xs sm:text-sm text-[#52525B]">
              برای نمایش شماره تماس، کپی سریع یا ارتباط در واتساپ روی نام هر مشاور کلیک کنید.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
            {advisorList.map((adv) => (
              <div key={adv.id} className="card-luxury card-luxury-hover p-4 sm:p-6 space-y-3.5 sm:space-y-5">
                <button
                  type="button"
                  onClick={() => openAdvisorModal(adv)}
                  className="flex items-center gap-3.5 sm:gap-4 text-right w-full group"
                >
                  <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-xl bg-[#F4F4F2] border border-[#D4D4CE] text-[#18181B] flex items-center justify-center text-lg sm:text-xl font-bold shrink-0">
                    {adv.fullName.slice(0, 1)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-[15px] sm:text-lg font-extrabold text-[#18181B] group-hover:text-[#7D622D] transition-colors flex items-center gap-1.5">
                      <span>{adv.fullName}</span>
                      <ArrowLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-[#9A7B3E]" />
                    </h3>
                    <p className="text-[11.5px] sm:text-sm text-[#52525B] mt-0.5 line-clamp-1">{adv.roleTitle}</p>
                  </div>
                </button>

                {'bio' in adv && adv.bio && (
                  <p className="text-xs sm:text-sm text-[#3F3F46] leading-6 sm:leading-7">{adv.bio}</p>
                )}

                <div className="pt-3 sm:pt-4 border-t border-[#ECECE9] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => openAdvisorModal(adv)}
                    className="inline-flex items-center gap-2 text-sm sm:text-base font-extrabold text-[#52525B] hover:text-[#18181B] tabular-nums self-start"
                    dir="ltr"
                  >
                    <Phone className="w-4 h-4 text-[#9A7B3E]" />
                    <span>{toPersianDigits(adv.phone)}</span>
                  </button>

                  <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                    <button
                      type="button"
                      onClick={() => openAdvisorModal(adv)}
                      className="btn-primary h-11 sm:h-10 px-3 sm:px-4 text-xs"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>اطلاعات تماس</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openViewingModal({ advisorId: adv.id })}
                      className="btn-secondary h-11 sm:h-10 px-3 sm:px-4 text-xs"
                    >
                      رزرو مشاوره
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Numbered Editorial Services Grid */}
        <section aria-labelledby="services-heading" className="space-y-4 sm:space-y-6">
          <div className="pb-3 sm:pb-4 border-b border-[#E5E5E0] space-y-1">
            <span className="editorial-eyebrow">حوزه‌های فعالیت</span>
            <h2 id="services-heading" className="text-[20px] sm:text-[30px] font-bold text-[#18181B]">
              خدمات املاک بام یزد
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-7">
            {SERVICES.map((srv) => (
              <div
                key={srv.num}
                className="pt-4 sm:pt-5 border-t border-[#DCDCD8] flex items-start gap-3.5 sm:block sm:space-y-2.5"
              >
                <span className="text-xs font-bold tracking-[0.08em] text-[#7D622D] tabular-nums pt-0.5 sm:pt-0 shrink-0">
                  {srv.num}
                </span>
                <div className="space-y-1 sm:space-y-2.5">
                  <h3 className="text-[15px] sm:text-base font-extrabold text-[#18181B]">{srv.title}</h3>
                  <p className="text-xs sm:text-[13px] text-[#52525B] leading-6 sm:leading-7">{srv.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Contact Form */}
        <section
          id="contact-form-section"
          aria-labelledby="contact-heading"
          className="card-luxury overflow-hidden grid grid-cols-1 lg:grid-cols-12"
        >
          <div className="lg:col-span-5 bg-[#F4F4F2] text-[#18181B] p-5 sm:p-10 space-y-4 sm:space-y-6 relative overflow-hidden border-b lg:border-b-0 lg:border-l border-[#E5E5E0]">
            <div className="relative z-10 space-y-2 sm:space-y-3">
              <span className="editorial-eyebrow">ارسال پیام</span>
              <h2 id="contact-heading" className="text-[20px] sm:text-[28px] font-bold text-[#18181B]">
                فرم درخواست تماس و مشاوره
              </h2>
              <p className="text-xs sm:text-sm text-[#52525B] leading-6 sm:leading-7">
                پیام و شماره تماس خود را ثبت کنید تا مشاوران املاک بام یزد در کوتاه‌ترین زمان با شما تماس بگیرند.
              </p>
            </div>

            <div className="relative z-10 space-y-2 sm:space-y-2.5 pt-1 sm:pt-2">
              {advisorList.map((adv) => (
                <button
                  key={adv.id}
                  type="button"
                  onClick={() => openAdvisorModal(adv)}
                  className="w-full flex items-center justify-between p-3.5 sm:p-4 rounded-xl bg-white hover:bg-[#FFFDFA] border border-[#E5E5E0] hover:border-[#9A7B3E] transition-colors text-right shadow-[0_2px_10px_-6px_rgba(38,33,28,0.08)]"
                >
                  <span className="text-xs sm:text-sm font-bold text-[#18181B]">{adv.fullName}</span>
                  <span className="text-xs sm:text-sm font-bold text-[#18181B] tabular-nums" dir="ltr">
                    {toPersianDigits(adv.phone)}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-7 p-5 sm:p-10">
            {sent ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 rounded-xl bg-[#F4F4F2] border border-[#E5E5E0] space-y-3">
                <CheckCircle2 className="w-10 h-10 text-[#7D622D]" />
                <h3 className="text-lg font-extrabold text-[#18181B]">پیام شما ثبت شد</h3>
                <p className="text-sm text-[#52525B] max-w-sm leading-7">
                  درخواست تماس شما در سامانه ثبت شد و مشاوران بام یزد پس از بررسی با شما ارتباط می‌گیرند.
                </p>
                <button type="button" onClick={() => setSent(false)} className="btn-primary h-10 px-5 text-xs">
                  ارسال پیام جدید
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="c-name" className="block text-xs font-bold text-[#3F3F46] mb-1.5">
                      نام و نام خانوادگی *
                    </label>
                    <input
                      id="c-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="input-luxury h-11 px-3.5"
                    />
                  </div>
                  <div>
                    <label htmlFor="c-phone" className="block text-xs font-bold text-[#3F3F46] mb-1.5">
                      شماره تماس *
                    </label>
                    <input
                      id="c-phone"
                      type="tel"
                      dir="ltr"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="09131234567"
                      className="input-luxury h-11 px-3.5 text-left tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="c-subject" className="block text-xs font-bold text-[#3F3F46] mb-1.5">
                    موضوع
                  </label>
                  <input
                    id="c-subject"
                    type="text"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="input-luxury h-11 px-3.5"
                  />
                </div>

                <div>
                  <label htmlFor="c-msg" className="block text-xs font-bold text-[#3F3F46] mb-1.5">
                    پیام شما *
                  </label>
                  <textarea
                    id="c-msg"
                    rows={4}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    placeholder="توضیحات یا سوال خود را بنویسید..."
                    className="input-luxury p-3.5"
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

                <button type="submit" disabled={submitting} className="btn-primary h-12 sm:h-11 px-7 text-sm w-full sm:w-auto">
                  <Send className="w-4 h-4" />
                  <span>{submitting ? 'در حال ارسال...' : 'ارسال درخواست تماس'}</span>
                </button>
              </form>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
