import { useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  FileCheck2,
  Handshake,
  KeyRound,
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
    title: 'خرید و فروش تخصصی ملک',
    desc: 'همراهی دقیق از جستجوی هدفمند و بازدید کارشناسی تا تنظیم قرارداد مطمئن در مناطق مختلف شهر یزد.',
    icon: Building2,
  },
  {
    title: 'رهن و اجاره املاک',
    desc: 'معرفی واحدهای مسکونی، ویلایی و تجاری متناسب با بودجه و شرایط سکونت یا کسب‌وکار شما.',
    icon: KeyRound,
  },
  {
    title: 'ثبت و معرفی حرفه‌ای ملک',
    desc: 'بررسی دقیق مشخصات، حفظ محرمانگی اطلاعات تماس مالک و ارائه شفاف ملک به خریداران واقعی.',
    icon: FileCheck2,
  },
  {
    title: 'مشاوره معاملات و ارزیابی',
    desc: 'گفت‌وگوی مستقیم با مشاوران بام یزد برای انتخاب هوشمندانه در بازار مسکن و زمین یزد.',
    icon: Handshake,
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
    <main className="pb-12">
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

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-4 space-y-10">
        {/* Editorial Intro */}
        <section className="card-luxury overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-6 p-6 sm:p-9 flex flex-col justify-center space-y-4">
            <div className="flex items-center gap-2.5 text-xs font-extrabold text-[#A87314]">
              <span className="w-6 h-[2px] bg-[#DF9E18] rounded-full" aria-hidden="true" />
              <span>املاک بام یزد</span>
            </div>
            <h2 className="text-xl sm:text-3xl font-extrabold text-[#2C2118] leading-snug">
              نگاهی دقیق، شفاف و حرفه‌ای به معاملات ملک در شهر یزد
            </h2>
            <p className="text-sm sm:text-base text-[#6E5C4C] leading-8">
              مجموعه املاک بام یزد با تمرکز بر ارائه اطلاعات شفاف سند، بازدید سه‌بعدی، حفظ محرمانگی
              اطلاعات مالکین و همراهی مستقیم مشاوران در تمامی مراحل خرید، فروش، رهن و اجاره، بستری
              منظم برای تصمیم‌گیری مطمئن در بازار املاک یزد فراهم کرده است.
            </p>
            <div className="pt-2 flex flex-wrap gap-3">
              <button type="button" onClick={() => navigate('/search')} className="btn-primary h-11 px-6 text-sm">
                مشاهده آگهی‌ها
              </button>
              <button type="button" onClick={() => openViewingModal()} className="btn-secondary h-11 px-6 text-sm">
                درخواست مشاوره
              </button>
            </div>
          </div>
          <div className="lg:col-span-6 min-h-[240px] bg-[#EFE4D6]">
            <img
              src={HERO_IMG}
              alt="معماری مدرن یزد — املاک بام یزد"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </section>

        {/* Advisors Section */}
        <section aria-labelledby="about-advisors" className="space-y-5">
          <div className="space-y-1">
            <h2 id="about-advisors" className="text-xl sm:text-2xl font-extrabold text-[#2C2118]">
              مشاوران املاک بام یزد
            </h2>
            <p className="text-xs sm:text-sm text-[#6E5C4C]">
              روی نام یا دکمه تماس هر مشاور کلیک کنید تا شماره، کپی سریع و واتساپ نمایش داده شود
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {advisorList.map((adv) => (
              <div key={adv.id} className="card-luxury card-luxury-hover p-5 sm:p-6 space-y-5">
                <button
                  type="button"
                  onClick={() => openAdvisorModal(adv)}
                  className="flex items-center gap-4 text-right w-full group"
                >
                  <div className="w-14 h-14 rounded-2xl gold-gradient-deep flex items-center justify-center text-xl font-extrabold shrink-0">
                    {adv.fullName.slice(0, 1)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="text-base sm:text-lg font-extrabold text-[#2C2118] group-hover:text-[#A87314] transition-colors flex items-center gap-1.5">
                      <span>{adv.fullName}</span>
                      <ArrowLeft className="w-4 h-4 text-[#C69022]" />
                    </h3>
                    <p className="text-xs sm:text-sm text-[#6E5C4C] mt-0.5">{adv.roleTitle}</p>
                  </div>
                </button>

                {'bio' in adv && adv.bio && (
                  <p className="text-sm text-[#5A493A] leading-7">{adv.bio}</p>
                )}

                <div className="pt-4 border-t border-[#EFE2D2] flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => openAdvisorModal(adv)}
                    className="inline-flex items-center gap-2 text-base font-extrabold text-[#8C5C0C] hover:text-[#2C2118] tabular-nums"
                    dir="ltr"
                  >
                    <Phone className="w-4 h-4 text-[#C69022]" />
                    <span>{toPersianDigits(adv.phone)}</span>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openAdvisorModal(adv)}
                      className="btn-primary h-10 px-4 text-xs"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>اطلاعات تماس</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openViewingModal({ advisorId: adv.id })}
                      className="btn-secondary h-10 px-4 text-xs"
                    >
                      رزرو مشاوره
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

      {/* Services */}
      <section aria-labelledby="services-heading" className="space-y-5">
        <h2 id="services-heading" className="text-xl sm:text-2xl font-bold text-[#232428]">
          خدمات املاک بام یزد
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {SERVICES.map((srv) => {
            const Icon = srv.icon;
            return (
              <div key={srv.title} className="card-luxury p-5 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-[#EFE8DE] flex items-center justify-center">
                  <Icon className="w-5 h-5 text-[#B48F46]" />
                </div>
                <h3 className="text-sm sm:text-base font-bold text-[#232428]">{srv.title}</h3>
                <p className="text-xs text-[#625F5B] leading-6">{srv.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Contact Form */}
      <section
        id="contact-form-section"
        aria-labelledby="contact-heading"
        className="card-luxury p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8"
      >
        <div className="lg:col-span-5 space-y-4">
          <h2 id="contact-heading" className="text-xl sm:text-2xl font-bold text-[#232428]">
            فرم درخواست تماس و مشاوره
          </h2>
          <p className="text-sm text-[#625F5B] leading-7">
            پیام و شماره تماس خود را ثبت کنید تا مشاوران املاک بام یزد در کوتاه‌ترین زمان با شما تماس بگیرند.
          </p>
          <div className="divide-y divide-[#EAE2D7] border border-[#E2D9CC] rounded-xl overflow-hidden bg-white">
            {advisorList.map((adv) => (
              <button
                key={adv.id}
                type="button"
                onClick={() => openAdvisorModal(adv)}
                className="w-full flex items-center justify-between p-3.5 hover:bg-[#FAF7F1] transition-colors text-right"
              >
                <span className="text-sm font-semibold text-[#232428]">{adv.fullName}</span>
                <span className="text-sm font-bold text-[#2F3035] tabular-nums" dir="ltr">
                  {toPersianDigits(adv.phone)}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="lg:col-span-7">
          {sent ? (
            <div className="h-full flex flex-col items-center justify-center text-center p-6 rounded-2xl bg-[#F1EBE3] space-y-3">
              <CheckCircle2 className="w-10 h-10 text-[#9A7A3A]" />
              <h3 className="text-lg font-bold text-[#232428]">پیام شما ثبت شد</h3>
              <p className="text-sm text-[#625F5B] max-w-sm">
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
                  <label htmlFor="c-name" className="block text-xs font-semibold text-[#54524E] mb-1.5">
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
                  <label htmlFor="c-phone" className="block text-xs font-semibold text-[#54524E] mb-1.5">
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
                <label htmlFor="c-subject" className="block text-xs font-semibold text-[#54524E] mb-1.5">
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
                <label htmlFor="c-msg" className="block text-xs font-semibold text-[#54524E] mb-1.5">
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

              <button type="submit" disabled={submitting} className="btn-primary h-11 px-7 text-sm">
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
