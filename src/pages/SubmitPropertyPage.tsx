import { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Box,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  Compass,
  DoorOpen,
  FileLock2,
  Home,
  ImagePlus,
  LandPlot,
  Phone,
  Save,
  Sparkles,
  Star,
  Store,
  Trash2,
  Trees,
} from 'lucide-react';
import { api } from '../api/client';
import { AiCameraTourStudio } from '../components/AiCameraTourStudio';
import { YazdMap } from '../components/YazdMap';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import type { DealType, PropertyType } from '../types';
import {
  ALL_AMENITIES,
  BRAND_ADVISORS_PUBLIC,
  DEAL_TYPE_LABELS,
  LAND_USE_OPTIONS,
  ORIENTATION_OPTIONS,
  PERMIT_STATUS_OPTIONS,
  PROPERTY_TYPE_LABELS,
  type SubmissionDraft,
  calculatePricePerSqm,
  formatNumberFa,
  formatPropertyPrimaryPrice,
  formatTomanCompact,
  getSubmissionFieldConfig,
  toPersianDigits,
  validateSubmissionStep,
} from '../utils/propertyLogic';

const DRAFT_KEY = 'bamyazd_property_submission_draft_v1';
const KEYS_IMG = '/src/assets/images/banner_owner_keys_1796828170878.jpg';

const VirtualTourBuilderSection = lazy(() =>
  import('../tour360/VirtualTourBuilderSection').then((m) => ({
    default: m.VirtualTourBuilderSection,
  }))
);

const STEPS = [
  { num: 1, title: 'نوع ملک و معامله', desc: 'انتخاب کاربری و نوع واگذاری' },
  { num: 2, title: 'موقعیت و مشخصات', desc: 'محله، نوع سند و ابعاد ملک' },
  { num: 3, title: 'قیمت و ویژگی‌ها', desc: 'ارزش‌گذاری، انشعابات و امکانات' },
  { num: 4, title: 'تور سه‌بعدی و تصاویر', desc: 'عکاسی هوشمند سه‌بعدی، گالری و مدارک' },
  { num: 5, title: 'اطلاعات مالک', desc: 'شماره تماس محفوظ برای مشاور' },
  { num: 6, title: 'بررسی و ثبت نهایی', desc: 'بازبینی نهایی و ارسال به دفتر' },
];

const INITIAL_DRAFT: SubmissionDraft = {
  propertyType: 'apartment',
  dealType: 'sale',
  title: '',
  neighborhood: '',
  exactAddress: '',
  showExactAddress: false,
  lat: 31.868,
  lng: 54.365,
  amenities: ['parking'],
  description: '',
  images: [],
  privateDocuments: [],
  ownerName: '',
  ownerPhone: '',
  ownerPreferredContact: 'call',
  ownerPrivateNotes: '',
};

export function SubmitPropertyPage() {
  const { user, neighborhoods, advisors, navigate, notify, openAdvisorModal } = useApp();
  const [step, setStep] = useState(1);
  const [draft, setDraft] = useState<SubmissionDraft>(() => {
    try {
      const saved = localStorage.getItem(DRAFT_KEY);
      if (saved) return { ...INITIAL_DRAFT, ...JSON.parse(saved) };
    } catch {
      // ignore
    }
    return INITIAL_DRAFT;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [tourStudioOpen, setTourStudioOpen] = useState(false);
  const [virtualTour360Open, setVirtualTour360Open] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{
    trackingCode: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    if (user && !draft.ownerName) {
      setDraft((prev) => ({
        ...prev,
        ownerName: prev.ownerName || user.fullName,
        ownerPhone: prev.ownerPhone || user.phone || '',
      }));
    }
  }, [user, draft.ownerName]);

  const fieldCfg = getSubmissionFieldConfig(draft.propertyType);
  const advisorContact = advisors[0] || BRAND_ADVISORS_PUBLIC[0];

  const updateDraft = (patch: Partial<SubmissionDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSaveDraft = () => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      notify('پیش‌نویس ثبت ملک ذخیره شد؛ هر زمان می‌توانید ادامه دهید.', 'success');
    } catch {
      notify('ذخیره محلی پیش‌نویس با محدودیت مرورگر مواجه شد.', 'error');
    }
  };

  const handleNext = () => {
    const stepErrors = validateSubmissionStep(step, draft);
    setErrors(stepErrors);
    if (Object.keys(stepErrors).length > 0) {
      notify('لطفاً فیلدهای مشخص‌شده را کامل کنید.', 'error');
      return;
    }
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // ignore
    }
    setStep((s) => Math.min(6, s + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFileUpload = async (files: FileList | null, isPrivate = false) => {
    if (!files || files.length === 0) return;
    if(!user){notify('برای بارگذاری تصویر ابتدا وارد حساب کاربری شوید.','error');navigate('/auth');return;}
    setUploading(true);
    try {
      for (const file of Array.from(files).slice(0, isPrivate ? 3 : 6)) {
        if (file.size > 3 * 1024 * 1024) {
          notify(`حجم فایل ${file.name} بیش از ۳ مگابایت است.`, 'error');
          continue;
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('خواندن فایل ناموفق بود.'));
          reader.readAsDataURL(file);
        });
        const uploaded = await api.uploadImage({
          dataUrl,
          fileName: file.name,
          isPrivate,
        });
        if (isPrivate) {
          setDraft((prev) => ({
            ...prev,
            privateDocuments: [
              ...prev.privateDocuments,
              {
                id: uploaded.id,
                name: uploaded.name,
                url: uploaded.url,
                uploadedAt: new Date().toISOString(),
              },
            ],
          }));
        } else {
          setDraft((prev) => ({
            ...prev,
            images: [
              ...prev.images,
              {
                id: uploaded.id,
                url: uploaded.url,
                alt: prev.title || file.name,
                isPrimary: prev.images.length === 0,
              },
            ],
          }));
        }
      }
      notify(
        isPrivate
          ? 'مدرک در بخش خصوصی و امن ذخیره شد.'
          : 'تصاویر ملک با موفقیت بارگذاری شدند.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در بارگذاری فایل.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleFinalSubmit = async () => {
    if (submitting) return;
    if(!user){notify('برای ثبت ملک ابتدا وارد حساب کاربری شوید.','error');navigate('/auth');return;}
    const allErrors = {
      ...validateSubmissionStep(1, draft),
      ...validateSubmissionStep(2, draft),
      ...validateSubmissionStep(3, draft),
      ...validateSubmissionStep(5, draft),
    };
    if (Object.keys(allErrors).length > 0) {
      setErrors(allErrors);
      notify('برخی اطلاعات الزامی ناقص هستند؛ لطفاً مراحل قبلی را بررسی کنید.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.submitProperty(draft as unknown as Record<string, unknown>);
      localStorage.removeItem(DRAFT_KEY);
      setSubmittedResult({ trackingCode: res.trackingCode, message: res.message });
      notify('ملک شما با موفقیت ثبت شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت نهایی ملک.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedResult) {
    return (
      <main className="pb-14">
        <YazdPageHero
          mode="subpage"
          leftAction="back"
          rightAction="profile"
          backFallback="/"
          title="ثبت موفق ملک"
          subtitle="آگهی شما در سامانه املاک بام یزد دریافت شد"
          breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'ثبت ملک' }]}
        />
        <div className="max-w-[720px] mx-auto px-4 sm:px-6 -mt-4 relative z-10">
          <div className="card-luxury p-8 sm:p-10 text-center space-y-5">
            <div className="w-16 h-16 mx-auto rounded-full gold-gradient-bright flex items-center justify-center shadow-md">
              <CheckCircle2 className="w-8 h-8 text-[#2C2118]" />
            </div>
            <h1 className="text-2xl font-extrabold text-[#2C2118]">ملک شما با موفقیت ثبت شد</h1>
            <p className="text-sm sm:text-base text-[#6A5A4D] leading-8 max-w-lg mx-auto">
              {submittedResult.message}
            </p>
            <div className="inline-flex flex-wrap items-center justify-center gap-4 px-5 py-3 rounded-full bg-[#FBF4EB] border border-[#E6D5BE]">
              <span className="text-xs text-[#7D6C5D]">کد پیگیری:</span>
              <span className="text-base font-extrabold text-[#2C2118] tabular-nums" dir="ltr">
                {submittedResult.trackingCode}
              </span>
              <span className="text-xs text-[#A87314] font-bold">· در انتظار بررسی دفتر</span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => navigate(user ? '/dashboard' : '/')}
                className="btn-primary h-11 px-6 text-sm"
              >
                {user ? 'پیگیری در پنل کاربری' : 'بازگشت به صفحه اصلی'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubmittedResult(null);
                  setDraft(INITIAL_DRAFT);
                  setStep(1);
                }}
                className="btn-secondary h-11 px-6 text-sm"
              >
                ثبت ملک جدید
              </button>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const pricePerSqm = calculatePricePerSqm(draft);
  const progressPercent = Math.round((step / STEPS.length) * 100);

  return (
    <main className="pb-14">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="profile"
        backFallback="/"
        title="ثبت ملک در بام یزد"
        subtitle={`گام ${toPersianDigits(step)} از ${toPersianDigits(STEPS.length)} · ${STEPS[step - 1].title}`}
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'ثبت ملک' }]}
      />

      <div className="max-w-[1320px] mx-auto px-4 sm:px-6 -mt-4 relative z-10 space-y-6">
        {/* Responsive Stepper: Golden progress on mobile, 6-col porcelain rail on desktop */}
        <div className="card-luxury p-3.5 sm:p-4">
          <div className="md:hidden space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-extrabold text-[#2C2118]">
                {toPersianDigits(step)}. {STEPS[step - 1].title}
              </span>
              <span className="font-bold text-[#A87314] tabular-nums">
                {toPersianDigits(progressPercent)}٪
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#EFE4D6] overflow-hidden">
              <div
                className="h-full gold-gradient-bright rounded-full transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          <div className="hidden md:grid md:grid-cols-6 gap-2">
            {STEPS.map((s) => {
              const active = s.num === step;
              const done = s.num < step;
              return (
                <button
                  key={s.num}
                  type="button"
                  onClick={() => {
                    if (s.num < step) setStep(s.num);
                  }}
                  disabled={s.num > step}
                  className={`flex items-center gap-2 px-2.5 py-2.5 rounded-2xl transition-all text-right ${
                    active
                      ? 'gold-gradient-deep text-white font-bold'
                      : done
                      ? 'bg-[#F7EFE6] border border-[#E5D6C3] text-[#2C2118] hover:border-[#C69022]'
                      : 'text-[#958271] cursor-default'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full flex items-center justify-center text-[11px] font-extrabold shrink-0 tabular-nums ${
                      active
                        ? 'gold-gradient-bright text-[#2A1D0D]'
                        : done
                        ? 'bg-[#2C2118] text-[#F5C74F]'
                        : 'bg-[#F2E7DA] border border-[#E5D6C3]'
                    }`}
                  >
                    {done ? <Check className="w-3.5 h-3.5" /> : toPersianDigits(s.num)}
                  </span>
                  <span className="text-xs truncate">{s.title}</span>
                </button>
              );
            })}
          </div>
        </div>

      {/* Main Form + Sticky Summary */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-8 card-luxury p-5 sm:p-7 space-y-6">
          <div className="border-b border-[#EAE2D7] pb-4">
            <h2 className="text-base sm:text-lg font-bold text-[#232428]">
              گام {toPersianDigits(step)}: {STEPS[step - 1].title}
            </h2>
            <p className="text-xs text-[#75716B] mt-0.5">{STEPS[step - 1].desc}</p>
          </div>

          {/* STEP 1 */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <span className="block text-sm font-bold text-[#232428] mb-3">
                  نوع ملک را انتخاب کنید *
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {(
                    [
                      { id: 'apartment', label: 'آپارتمان', icon: Building2 },
                      { id: 'villa', label: 'ویلا', icon: Home },
                      { id: 'house', label: 'خانه مسکونی', icon: Home },
                      { id: 'land', label: 'زمین', icon: LandPlot },
                      { id: 'old_house', label: 'کلنگی', icon: LandPlot },
                      { id: 'shop', label: 'مغازه و تجاری', icon: Store },
                      { id: 'office', label: 'دفتر و اداری', icon: Building2 },
                      { id: 'garden', label: 'باغ و باغچه', icon: Trees },
                      { id: 'other', label: 'سایر املاک', icon: Building2 },
                    ] as { id: PropertyType; label: string; icon: typeof Building2 }[]
                  ).map((item) => {
                    const Icon = item.icon;
                    const selected = draft.propertyType === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          const nextCfg = getSubmissionFieldConfig(item.id);
                          updateDraft({
                            propertyType: item.id,
                            amenities: draft.amenities.filter((a) =>
                              nextCfg.relevantAmenities.includes(a)
                            ),
                            deedType:
                              draft.deedType && nextCfg.deedOptions.includes(draft.deedType)
                                ? draft.deedType
                                : '',
                          });
                        }}
                        className={`min-h-[56px] px-3.5 py-3 rounded-xl border flex items-center gap-2.5 text-right transition-colors ${
                          selected
                            ? 'bg-[#2F3035] border-[#2F3035] text-[#FAF7F1] font-semibold'
                            : 'bg-white border-[#DDD3C7] text-[#2F3035] hover:border-[#BFB19E]'
                        }`}
                      >
                        <Icon
                          className={`w-4.5 h-4.5 shrink-0 ${
                            selected ? 'text-[#E7D09B]' : 'text-[#B48F46]'
                          }`}
                        />
                        <span className="text-xs sm:text-sm">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 border-t border-[#EAE2D7]">
                <span className="block text-sm font-bold text-[#232428] mb-3">نوع معامله *</span>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {(Object.keys(DEAL_TYPE_LABELS) as DealType[]).map((deal) => {
                    const selected = draft.dealType === deal;
                    return (
                      <button
                        key={deal}
                        type="button"
                        onClick={() => updateDraft({ dealType: deal })}
                        className={`min-h-[44px] px-3 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                          selected
                            ? 'bg-[#C29E56] border-[#B08B43] text-[#1F2024]'
                            : 'bg-white border-[#DDD3C7] text-[#54524E] hover:border-[#BFB19E]'
                        }`}
                      >
                        {DEAL_TYPE_LABELS[deal]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* STEP 2 */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <label htmlFor="sub-title" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                  عنوان کوتاه و دقیق آگهی *
                </label>
                <input
                  id="sub-title"
                  type="text"
                  value={draft.title}
                  onChange={(e) => updateDraft({ title: e.target.value })}
                  placeholder={`مثال: ${PROPERTY_TYPE_LABELS[draft.propertyType]} خوش‌نقشه در صفائیه`}
                  className="input-luxury h-11 px-3.5"
                />
                {errors.title && <p className="text-xs text-[#9E2A2B] mt-1">{errors.title}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-nb" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    محله / محدوده در یزد *
                  </label>
                  <select
                    id="sub-nb"
                    value={draft.neighborhood}
                    onChange={(e) => {
                      const nbName = e.target.value;
                      const nb = neighborhoods.find((n) => n.name === nbName);
                      updateDraft({
                        neighborhood: nbName,
                        lat: nb?.lat || draft.lat,
                        lng: nb?.lng || draft.lng,
                      });
                    }}
                    className="select-luxury w-full h-11 text-sm"
                  >
                    <option value="">انتخاب محله</option>
                    {neighborhoods.map((nb) => (
                      <option key={nb.id} value={nb.name}>
                        {nb.name} ({nb.district})
                      </option>
                    ))}
                  </select>
                  {errors.neighborhood && (
                    <p className="text-xs text-[#9E2A2B] mt-1">{errors.neighborhood}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="sub-deed" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    نوع سند و وضعیت مالکیت
                  </label>
                  <select
                    id="sub-deed"
                    value={draft.deedType || ''}
                    onChange={(e) => updateDraft({ deedType: e.target.value })}
                    className="select-luxury w-full h-11 text-sm"
                  >
                    <option value="">انتخاب نوع سند</option>
                    {fieldCfg.deedOptions.map((deed) => (
                      <option key={deed} value={deed}>
                        {deed}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label htmlFor="sub-addr" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                  آدرس دقیق ملک (محفوظ برای مشاور)
                </label>
                <input
                  id="sub-addr"
                  type="text"
                  value={draft.exactAddress}
                  onChange={(e) => updateDraft({ exactAddress: e.target.value })}
                  placeholder="خیابان، کوچه، پلاک..."
                  className="input-luxury h-11 px-3.5"
                />
                <label className="mt-2 inline-flex items-center gap-2 text-xs text-[#625F5B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.showExactAddress}
                    onChange={(e) => updateDraft({ showExactAddress: e.target.checked })}
                    className="accent-[#2F3035]"
                  />
                  <span>اجازه نمایش عمومی آدرس دقیق در صفحه آگهی را می‌دهم</span>
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 pt-3 border-t border-[#EAE2D7]">
                {fieldCfg.showLandArea && (
                  <div>
                    <label htmlFor="sub-land" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      متراژ زمین (متر) {fieldCfg.requireLandArea ? '*' : ''}
                    </label>
                    <input
                      id="sub-land"
                      type="number"
                      min={1}
                      value={draft.landArea || ''}
                      onChange={(e) =>
                        updateDraft({ landArea: e.target.value ? Number(e.target.value) : undefined })
                      }
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                    {errors.landArea && <p className="text-xs text-[#9E2A2B] mt-1">{errors.landArea}</p>}
                  </div>
                )}

                {fieldCfg.showBuildingArea && (
                  <div>
                    <label htmlFor="sub-area" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      متراژ بنا (متر) {fieldCfg.requireBuildingArea ? '*' : ''}
                    </label>
                    <input
                      id="sub-area"
                      type="number"
                      min={1}
                      value={draft.buildingArea || ''}
                      onChange={(e) =>
                        updateDraft({
                          buildingArea: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                    {errors.buildingArea && (
                      <p className="text-xs text-[#9E2A2B] mt-1">{errors.buildingArea}</p>
                    )}
                  </div>
                )}

                {fieldCfg.showBedrooms && (
                  <div>
                    <label htmlFor="sub-beds" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      تعداد خواب
                    </label>
                    <input
                      id="sub-beds"
                      type="number"
                      min={0}
                      max={12}
                      value={draft.bedrooms ?? ''}
                      onChange={(e) =>
                        updateDraft({
                          bedrooms: e.target.value !== '' ? Number(e.target.value) : undefined,
                        })
                      }
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                  </div>
                )}

                {fieldCfg.showBathrooms && (
                  <div>
                    <label htmlFor="sub-baths" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      تعداد سرویس
                    </label>
                    <input
                      id="sub-baths"
                      type="number"
                      min={0}
                      max={10}
                      value={draft.bathrooms ?? ''}
                      onChange={(e) =>
                        updateDraft({
                          bathrooms: e.target.value !== '' ? Number(e.target.value) : undefined,
                        })
                      }
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                  </div>
                )}

                {fieldCfg.showBuildYear && (
                  <div>
                    <label htmlFor="sub-year" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      سال ساخت
                    </label>
                    <input
                      id="sub-year"
                      type="number"
                      min={1340}
                      max={1406}
                      placeholder="1403"
                      value={draft.buildYear || ''}
                      onChange={(e) =>
                        updateDraft({
                          buildYear: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                  </div>
                )}

                {fieldCfg.showFloor && (
                  <>
                    <div>
                      <label htmlFor="sub-floor" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                        طبقه
                      </label>
                      <input
                        id="sub-floor"
                        type="number"
                        min={0}
                        max={30}
                        value={draft.floor ?? ''}
                        onChange={(e) =>
                          updateDraft({
                            floor: e.target.value !== '' ? Number(e.target.value) : undefined,
                          })
                        }
                        className="input-luxury h-11 px-3 tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="sub-tfloors" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                        کل طبقات
                      </label>
                      <input
                        id="sub-tfloors"
                        type="number"
                        min={1}
                        max={40}
                        value={draft.totalFloors || ''}
                        onChange={(e) =>
                          updateDraft({
                            totalFloors: e.target.value ? Number(e.target.value) : undefined,
                          })
                        }
                        className="input-luxury h-11 px-3 tabular-nums"
                      />
                    </div>
                  </>
                )}

                {fieldCfg.showFrontage && (
                  <div>
                    <label htmlFor="sub-front" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      عرض بر (متر)
                    </label>
                    <input
                      id="sub-front"
                      type="number"
                      min={1}
                      value={draft.frontage || ''}
                      onChange={(e) =>
                        updateDraft({
                          frontage: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      placeholder="مثلاً ۱۰"
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                  </div>
                )}

                {fieldCfg.showAlleyWidth && (
                  <div>
                    <label htmlFor="sub-alley" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      عرض معبر (متر)
                    </label>
                    <input
                      id="sub-alley"
                      type="number"
                      min={1}
                      max={100}
                      value={draft.alleyWidth || ''}
                      onChange={(e) =>
                        updateDraft({
                          alleyWidth: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      placeholder="مثلاً ۱۲"
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                  </div>
                )}

                {fieldCfg.showLandUse && (
                  <div>
                    <label htmlFor="sub-landuse" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      کاربری زمین
                    </label>
                    <select
                      id="sub-landuse"
                      value={draft.landUse || ''}
                      onChange={(e) => updateDraft({ landUse: e.target.value })}
                      className="select-luxury w-full h-11 text-xs sm:text-sm"
                    >
                      <option value="">انتخاب کاربری</option>
                      {LAND_USE_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {fieldCfg.showOrientation && (
                  <div>
                    <label htmlFor="sub-orient" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      جهت ملک
                    </label>
                    <select
                      id="sub-orient"
                      value={draft.orientation || ''}
                      onChange={(e) => updateDraft({ orientation: e.target.value })}
                      className="select-luxury w-full h-11 text-xs sm:text-sm"
                    >
                      <option value="">انتخاب جهت</option>
                      {ORIENTATION_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {fieldCfg.showPermitStatus && (
                  <div>
                    <label htmlFor="sub-permit" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      وضعیت پروانه
                    </label>
                    <select
                      id="sub-permit"
                      value={draft.permitStatus || ''}
                      onChange={(e) => updateDraft({ permitStatus: e.target.value })}
                      className="select-luxury w-full h-11 text-xs sm:text-sm"
                    >
                      <option value="">انتخاب وضعیت</option>
                      {PERMIT_STATUS_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {fieldCfg.showParking && (
                  <div>
                    <label htmlFor="sub-park" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      ظرفیت پارکینگ
                    </label>
                    <input
                      id="sub-park"
                      type="number"
                      min={0}
                      max={10}
                      value={draft.parking ?? ''}
                      onChange={(e) =>
                        updateDraft({
                          parking: e.target.value !== '' ? Number(e.target.value) : undefined,
                        })
                      }
                      className="input-luxury h-11 px-3 tabular-nums"
                    />
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#EAE2D7]">
                <span className="block text-xs font-semibold text-[#54524E] mb-2">
                  تعیین موقعیت تقریبی روی نقشه یزد
                </span>
                <YazdMap
                  pickLocation={{
                    lat: draft.lat,
                    lng: draft.lng,
                    onChange: (lat, lng) => updateDraft({ lat, lng }),
                  }}
                  heightClass="h-[240px]"
                />
              </div>
            </div>
          )}

          {/* STEP 3 */}
          {step === 3 && (
            <div className="space-y-6">
              {(draft.dealType === 'sale' || draft.dealType === 'presale') && (
                <div>
                  <label htmlFor="sub-price" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    قیمت کل ملک (تومان) *
                  </label>
                  <input
                    id="sub-price"
                    type="number"
                    min={0}
                    step={100000000}
                    value={draft.priceTotal || ''}
                    onChange={(e) =>
                      updateDraft({
                        priceTotal: e.target.value ? Number(e.target.value) : undefined,
                      })
                    }
                    placeholder="مثلاً 12000000000"
                    className="input-luxury h-12 px-4 text-base font-bold tabular-nums"
                  />
                  {draft.priceTotal ? (
                    <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-[#54524E] tabular-nums">
                      <span className="font-bold text-[#9A7A3A]">
                        {formatTomanCompact(draft.priceTotal)}
                      </span>
                      {pricePerSqm && (
                        <span>· هر متر مربع: {formatTomanCompact(pricePerSqm)}</span>
                      )}
                    </div>
                  ) : null}
                  {errors.priceTotal && (
                    <p className="text-xs text-[#9E2A2B] mt-1">{errors.priceTotal}</p>
                  )}
                </div>
              )}

              {(draft.dealType === 'rent' || draft.dealType === 'full_mortgage') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="sub-dep" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      مبلغ ودیعه / رهن (تومان) *
                    </label>
                    <input
                      id="sub-dep"
                      type="number"
                      min={0}
                      step={50000000}
                      value={draft.deposit || ''}
                      onChange={(e) =>
                        updateDraft({ deposit: e.target.value ? Number(e.target.value) : undefined })
                      }
                      className="input-luxury h-11 px-3.5 tabular-nums"
                    />
                    {draft.deposit ? (
                      <div className="text-xs text-[#9A7A3A] font-semibold mt-1">
                        {formatTomanCompact(draft.deposit)}
                      </div>
                    ) : null}
                    {errors.deposit && <p className="text-xs text-[#9E2A2B] mt-1">{errors.deposit}</p>}
                  </div>

                  {draft.dealType === 'rent' && (
                    <div>
                      <label htmlFor="sub-rent" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                        اجاره ماهانه (تومان) *
                      </label>
                      <input
                        id="sub-rent"
                        type="number"
                        min={0}
                        step={1000000}
                        value={draft.monthlyRent ?? ''}
                        onChange={(e) =>
                          updateDraft({
                            monthlyRent: e.target.value !== '' ? Number(e.target.value) : undefined,
                          })
                        }
                        className="input-luxury h-11 px-3.5 tabular-nums"
                      />
                      {draft.monthlyRent ? (
                        <div className="text-xs text-[#9A7A3A] font-semibold mt-1">
                          {formatTomanCompact(draft.monthlyRent)}
                        </div>
                      ) : null}
                      {errors.monthlyRent && (
                        <p className="text-xs text-[#9E2A2B] mt-1">{errors.monthlyRent}</p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {draft.dealType === 'exchange' && (
                <div className="space-y-4">
                  <div>
                    <label htmlFor="sub-swap" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      شرایط معاوضه *
                    </label>
                    <textarea
                      id="sub-swap"
                      rows={3}
                      value={draft.swapConditions || ''}
                      onChange={(e) => updateDraft({ swapConditions: e.target.value })}
                      placeholder="مثال: معاوضه با آپارتمان کوچک‌تر در صفائیه + مابه‌التفاوت"
                      className="input-luxury p-3"
                    />
                    {errors.swapConditions && (
                      <p className="text-xs text-[#9E2A2B] mt-1">{errors.swapConditions}</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="sub-est" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      ارزش تقریبی ملک (تومان — اختیاری)
                    </label>
                    <input
                      id="sub-est"
                      type="number"
                      min={0}
                      value={draft.priceTotal || ''}
                      onChange={(e) =>
                        updateDraft({
                          priceTotal: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      className="input-luxury h-11 px-3.5 tabular-nums"
                    />
                  </div>
                </div>
              )}

              {/* Categorized Amenities separated by hairline dividers (Zero cards-within-cards) */}
              <div className="space-y-5 pt-4 border-t border-[#EAE2D7]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#232428]">
                    ویژگی‌ها و انشعابات {PROPERTY_TYPE_LABELS[draft.propertyType]}
                  </span>
                  {draft.amenities.length > 0 && (
                    <span className="text-xs font-semibold text-[#9A7A3A] tabular-nums">
                      {toPersianDigits(draft.amenities.length)} مورد انتخاب‌شده
                    </span>
                  )}
                </div>

                {fieldCfg.amenityGroups.map((group) => {
                  const items = group.ids
                    .map((id) => ALL_AMENITIES.find((a) => a.id === id))
                    .filter((x): x is (typeof ALL_AMENITIES)[number] => Boolean(x));
                  if (items.length === 0) return null;
                  return (
                    <div key={group.title} className="space-y-2.5">
                      <span className="block text-xs font-semibold text-[#625F5B]">{group.title}</span>
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                        {items.map((am) => {
                          const active = draft.amenities.includes(am.id);
                          return (
                            <label
                              key={am.id}
                              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#2F3035] border-[#2F3035] text-[#FAF7F1] font-medium'
                                  : 'bg-white border-[#DDD3C7] text-[#4B4946] hover:border-[#BFB19E]'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={active}
                                onChange={() => {
                                  const next = active
                                    ? draft.amenities.filter((x) => x !== am.id)
                                    : [...draft.amenities, am.id];
                                  updateDraft({ amenities: next });
                                }}
                                className="accent-[#C29E56] shrink-0"
                              />
                              <span className="leading-snug">{am.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-[#EAE2D7]">
                <label htmlFor="sub-desc" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                  توضیحات تکمیلی ملک
                </label>
                <textarea
                  id="sub-desc"
                  rows={4}
                  value={draft.description}
                  onChange={(e) => updateDraft({ description: e.target.value })}
                  placeholder="ویژگی‌های معماری، نورگیری، دسترسی محلی، وضعیت سند و شرایط تحویل..."
                  className="input-luxury p-3.5"
                />
              </div>
            </div>
          )}

          {/* STEP 4 */}
          {step === 4 && (
            <div className="space-y-6">
              {/* BAM YAZD 360° Real Estate Virtual Walkthrough Builder ("ساخت بازدید مجازی") */}
              <div className="rounded-2xl border border-[#DFCEB5] bg-[#F7F2E9] p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#ECB122] text-[#2C2118] flex items-center justify-center shrink-0 mt-0.5">
                      <DoorOpen className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm sm:text-base font-extrabold text-[#2C2118]">
                          ساخت بازدید مجازی ۳۶۰ درجه (شروع از درب ورودی)
                        </h3>
                        <span className="text-[11px] font-bold text-[#8C5C0C]">
                          · آپلود عکس ۳۶۰°، ویدیو ۳۶۰° یا ویدیو معمولی
                        </span>
                      </div>
                      <p className="text-xs text-[#55534E] mt-1 leading-6">
                        تصاویر پانورامای واقعی از بیرون درب ورودی تا هال و اتاق‌ها را بارگذاری کرده و فلش‌های حرکت بین درب‌ها را تنظیم کنید. ویدیوهای عادی موبایل به‌صورت مجزا و غیرتعاملی ثبت می‌شوند.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!user) {
                        notify('برای ذخیره و ساخت بازدید مجازی ۳۶۰ درجه ابتدا وارد حساب خود شوید.', 'info');
                        navigate('/auth');
                        return;
                      }
                      setVirtualTour360Open((v) => !v);
                    }}
                    className="h-10 px-4 rounded-full bg-[#ECB122] hover:bg-[#DFA314] text-[#2C2118] font-extrabold text-xs inline-flex items-center justify-center gap-1.5 shrink-0"
                  >
                    <Compass className="w-4 h-4" />
                    <span>
                      {virtualTour360Open ? 'بستن ابزار بازدید مجازی' : 'باز کردن ساخت بازدید مجازی'}
                    </span>
                  </button>
                </div>

                {virtualTour360Open && user && (
                  <Suspense
                    fallback={
                      <div className="rounded-2xl bg-[#FCF8F3] p-6 text-center text-xs font-bold text-[#55534E]">
                        در حال بارگذاری ابزار ساخت بازدید مجازی...
                      </div>
                    }
                  >
                    <VirtualTourBuilderSection
                      propertyId={`draft-${user.id.slice(0, 8)}`}
                      propertyTitle={draft.title || 'پیش‌نویس ملک جدید'}
                      compact
                    />
                  </Suspense>
                )}
              </div>

              {/* Optional AI-Guided Direct Camera 3D House Tour Studio */}
              <div className="rounded-2xl border border-[#D8CBB8] bg-white p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#2F3035] flex items-center justify-center shrink-0 mt-0.5">
                      <Box className="w-5 h-5 text-[#DFC07D]" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm sm:text-base font-bold text-[#232428]">
                          ساخت تور سه‌بعدی هوشمند با دوربین
                        </h3>
                        <span className="text-[11px] font-semibold text-[#8A6D32]">
                          · اختیاری و هوشمند
                        </span>
                      </div>
                      <p className="text-xs text-[#625F5B] mt-1 leading-6">
                        هوش مصنوعی دقیقاً می‌گوید از کدام اتاق‌ها و با چه زاویه‌ای با دوربین عکاسی کنید، سپس به‌صورت خودکار نمای سه‌بعدی کل خانه را می‌سازد تا خریداران با کلیک وارد هر اتاق شوند.
                      </p>
                    </div>
                  </div>
                </div>

                {draft.tour3d && draft.tour3d.rooms.length > 0 ? (
                  <div className="rounded-xl border border-[#DFD4C2] bg-[#FAF7F1] p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-[#232428]">
                        <Sparkles className="w-4 h-4 text-[#A6843E]" />
                        <span>
                          تور سه‌بعدی با {toPersianDigits(draft.tour3d.rooms.length)} فضای قابل ورود آماده است
                        </span>
                      </div>
                      <span className="text-[11px] text-[#75716B]">
                        {draft.tour3d.generatedBy === 'ai' ? 'ساخته‌شده با تحلیل هوشمند' : 'چیدمان استاندارد سه‌بعدی'}
                      </span>
                    </div>
                    <p className="text-xs text-[#54524E] leading-relaxed">
                      {draft.tour3d.architecturalSummary}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setTourStudioOpen(true)}
                        className="btn-primary h-9 px-4 text-xs"
                      >
                        <Box className="w-3.5 h-3.5" />
                        <span>پیش‌نمایش یا ویرایش تور سه‌بعدی</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          updateDraft({ tour3d: undefined });
                          notify('تور سه‌بعدی از پیش‌نویس حذف شد.', 'info');
                        }}
                        className="btn-secondary h-9 px-3.5 text-xs text-[#9E2A2B]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف تور سه‌بعدی</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-[#EFE8DE]">
                    <span className="text-[11px] text-[#75716B]">
                      تصاویر ثبت‌شده در استودیو دوربین به‌طور خودکار به گالری آگهی نیز اضافه می‌شوند.
                    </span>
                    <button
                      type="button"
                      onClick={() => setTourStudioOpen(true)}
                      className="btn-primary h-10 px-4 text-xs"
                    >
                      <Camera className="w-4 h-4" />
                      <span>شروع عکاسی هوشمند با دوربین</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-[#EAE2D7]">
                <span className="block text-sm font-bold text-[#232428] mb-2">
                  تصاویر عمومی آگهی (اختیاری — JPG, PNG, WebP — حداکثر ۵ مگابایت)
                </span>
                <label className="flex flex-col items-center justify-center gap-2 p-7 rounded-2xl border-2 border-dashed border-[#CFC3B3] bg-white hover:border-[#C29E56] cursor-pointer transition-colors">
                  <ImagePlus className="w-7 h-7 text-[#B48F46]" />
                  <span className="text-sm font-semibold text-[#232428]">
                    {uploading ? 'در حال بارگذاری تصویر...' : 'انتخاب تصاویر از گالری یا دوربین'}
                  </span>
                  <span className="text-xs text-[#75716B]">
                    می‌توانید چند تصویر انتخاب کرده و تصویر اصلی را مشخص کنید.
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={uploading}
                    onChange={(e) => handleFileUpload(e.target.files, false)}
                    className="sr-only"
                  />
                </label>

                {draft.images.length > 0 && (
                  <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {draft.images.map((img, idx) => (
                      <div
                        key={img.id}
                        className="relative rounded-xl overflow-hidden border border-[#DDD3C7] bg-white"
                      >
                        <img src={img.url} alt={img.alt} className="w-full h-32 object-cover" />
                        <div className="p-2 flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              updateDraft({
                                images: draft.images.map((x, i) => ({
                                  ...x,
                                  isPrimary: i === idx,
                                })),
                              });
                            }}
                            className={`text-[11px] font-semibold inline-flex items-center gap-1 ${
                              img.isPrimary ? 'text-[#9A7A3A]' : 'text-[#75716B] hover:text-[#232428]'
                            }`}
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${
                                img.isPrimary ? 'fill-[#C29E56] text-[#C29E56]' : ''
                              }`}
                            />
                            <span>{img.isPrimary ? 'تصویر اصلی' : 'تنظیم اصلی'}</span>
                          </button>
                          <button
                            type="button"
                            aria-label="حذف تصویر"
                            onClick={() =>
                              updateDraft({
                                images: draft.images.filter((x) => x.id !== img.id),
                              })
                            }
                            className="text-[#9E2A2B] hover:opacity-80"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-5 border-t border-[#EAE2D7] space-y-3">
                <div className="flex items-start gap-2.5">
                  <FileLock2 className="w-5 h-5 text-[#2F3035] shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-[#232428]">
                      مدارک مالکیت (اختیاری و کاملاً محرمانه)
                    </h3>
                    <p className="text-xs text-[#625F5B] mt-0.5 leading-6">
                      مدارک این بخش هرگز در صفحه عمومی نمایش داده نمی‌شوند و صرفاً برای احراز مالکیت نزد دفتر محفوظ می‌مانند.
                    </p>
                  </div>
                </div>
                <label className="btn-secondary h-10 px-4 text-xs cursor-pointer">
                  <span>بارگذاری تصویر سند یا مدرک</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    disabled={uploading}
                    onChange={(e) => handleFileUpload(e.target.files, true)}
                    className="sr-only"
                  />
                </label>
                {draft.privateDocuments.length > 0 && (
                  <ul className="space-y-1.5 text-xs text-[#54524E]">
                    {draft.privateDocuments.map((doc) => (
                      <li
                        key={doc.id}
                        className="flex items-center justify-between bg-white border border-[#E2D9CC] px-3 py-2 rounded-xl"
                      >
                        <span>{doc.name} (محرمانه)</span>
                        <button
                          type="button"
                          onClick={() =>
                            updateDraft({
                              privateDocuments: draft.privateDocuments.filter((d) => d.id !== doc.id),
                            })
                          }
                          className="text-[#9E2A2B] font-medium"
                        >
                          حذف
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* STEP 5 */}
          {step === 5 && (
            <div className="space-y-5">
              <p className="text-xs text-[#625F5B] leading-6 pb-3 border-b border-[#EAE2D7]">
                اطلاعات تماس شما به‌صورت کاملاً محرمانه در پرونده مالکین بام یزد نگهداری می‌شود و در آگهی عمومی منتشر نخواهد شد.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="sub-oname" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    نام و نام خانوادگی مالک *
                  </label>
                  <input
                    id="sub-oname"
                    type="text"
                    value={draft.ownerName}
                    onChange={(e) => updateDraft({ ownerName: e.target.value })}
                    placeholder="مثال: محمدرضا کریمی"
                    className="input-luxury h-11 px-3.5"
                  />
                  {errors.ownerName && <p className="text-xs text-[#9E2A2B] mt-1">{errors.ownerName}</p>}
                </div>

                <div>
                  <label htmlFor="sub-ophone" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    شماره تماس مالک *
                  </label>
                  <input
                    id="sub-ophone"
                    type="tel"
                    dir="ltr"
                    value={draft.ownerPhone}
                    onChange={(e) => updateDraft({ ownerPhone: e.target.value })}
                    placeholder="09131234567"
                    className="input-luxury h-11 px-3.5 text-left tabular-nums"
                  />
                  {errors.ownerPhone && <p className="text-xs text-[#9E2A2B] mt-1">{errors.ownerPhone}</p>}
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-[#54524E] mb-2">روش تماس ترجیحی</span>
                <div className="grid grid-cols-3 gap-2.5">
                  {[
                    { id: 'call' as const, label: 'تماس تلفنی' },
                    { id: 'whatsapp' as const, label: 'واتساپ' },
                    { id: 'both' as const, label: 'هر دو روش' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateDraft({ ownerPreferredContact: opt.id })}
                      className={`h-11 rounded-xl border text-xs font-semibold transition-colors ${
                        draft.ownerPreferredContact === opt.id
                          ? 'bg-[#2F3035] border-[#2F3035] text-[#FAF7F1]'
                          : 'bg-white border-[#DDD3C7] text-[#54524E] hover:border-[#BFB19E]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="sub-pnotes" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                  یادداشت خصوصی برای مشاور (در آگهی نمایش داده نمی‌شود)
                </label>
                <textarea
                  id="sub-pnotes"
                  rows={3}
                  value={draft.ownerPrivateNotes}
                  onChange={(e) => updateDraft({ ownerPrivateNotes: e.target.value })}
                  placeholder="ساعات مناسب تماس، شرایط مذاکره یا نکات ویژه بازدید..."
                  className="input-luxury p-3"
                />
              </div>
            </div>
          )}

          {/* STEP 6 */}
          {step === 6 && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#EAE2D7]">
                <div>
                  <div className="text-xs text-[#75716B]">
                    {PROPERTY_TYPE_LABELS[draft.propertyType]} · {DEAL_TYPE_LABELS[draft.dealType]}
                  </div>
                  <h3 className="text-lg font-bold text-[#232428] mt-1">{draft.title}</h3>
                  <div className="text-xs text-[#625F5B] mt-0.5">یزد، {draft.neighborhood}</div>
                </div>
                <div className="text-base font-extrabold text-[#232428] tabular-nums">
                  {formatPropertyPrimaryPrice(draft)}
                </div>
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-3 text-xs">
                {draft.buildingArea && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">متراژ بنا</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{formatNumberFa(draft.buildingArea)} متر</dd>
                  </div>
                )}
                {draft.landArea && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">متراژ زمین</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{formatNumberFa(draft.landArea)} متر</dd>
                  </div>
                )}
                {draft.deedType && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">نوع سند</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{draft.deedType}</dd>
                  </div>
                )}
                {draft.landUse && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">کاربری</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{draft.landUse}</dd>
                  </div>
                )}
                {draft.frontage && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">عرض بر</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{toPersianDigits(draft.frontage)} متر</dd>
                  </div>
                )}
                {draft.alleyWidth && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">عرض معبر</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{toPersianDigits(draft.alleyWidth)} متر</dd>
                  </div>
                )}
                {draft.orientation && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">جهت ملک</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{draft.orientation}</dd>
                  </div>
                )}
                {draft.bedrooms !== undefined && (
                  <div className="pt-2 border-t border-[#EAE2D7]">
                    <dt className="text-[#75716B]">تعداد خواب</dt>
                    <dd className="font-bold text-[#232428] mt-0.5">{toPersianDigits(draft.bedrooms)}</dd>
                  </div>
                )}
                <div className="pt-2 border-t border-[#EAE2D7]">
                  <dt className="text-[#75716B]">تصاویر</dt>
                  <dd className="font-bold text-[#232428] mt-0.5">{toPersianDigits(draft.images.length)} عدد</dd>
                </div>
                <div className="pt-2 border-t border-[#EAE2D7]">
                  <dt className="text-[#75716B]">تور سه‌بعدی</dt>
                  <dd className="font-bold text-[#232428] mt-0.5">
                    {draft.tour3d && draft.tour3d.rooms.length > 0
                      ? `فعال (${toPersianDigits(draft.tour3d.rooms.length)} فضا)`
                      : 'ثبت نشده'}
                  </dd>
                </div>
              </dl>

              {draft.amenities.length > 0 && (
                <div className="pt-3 border-t border-[#EAE2D7] flex flex-wrap gap-1.5">
                  {draft.amenities.map((id) => {
                    const label = ALL_AMENITIES.find((a) => a.id === id)?.label || id;
                    return (
                      <span
                        key={id}
                        className="px-2.5 py-1 rounded-lg bg-[#EFE8DE] text-[11px] font-medium text-[#2F3035]"
                      >
                        {label}
                      </span>
                    );
                  })}
                </div>
              )}

              {draft.description && (
                <p className="text-xs text-[#54524E] leading-7 pt-3 border-t border-[#EAE2D7]">
                  {draft.description}
                </p>
              )}

              <div className="pt-3 border-t border-[#EAE2D7] flex flex-wrap items-center justify-between gap-2 text-xs text-[#625F5B]">
                <span>
                  مالک: <strong className="text-[#232428]">{draft.ownerName}</strong> ({toPersianDigits(draft.ownerPhone)}) — محفوظ نزد دفتر
                </span>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-[#8A6D32] font-semibold hover:underline"
                >
                  ویرایش اطلاعات
                </button>
              </div>
            </div>
          )}

          {/* Footer Navigation */}
          <div className="pt-4 border-t border-[#EAE2D7] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              {step > 1 && (
                <button
                  type="button"
                  onClick={() => setStep((s) => Math.max(1, s - 1))}
                  className="btn-secondary h-11 px-4 text-xs sm:text-sm"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>قبلی</span>
                </button>
              )}
              <button type="button" onClick={handleSaveDraft} className="btn-ghost h-11 px-3.5 text-xs">
                <Save className="w-4 h-4 text-[#B48F46]" />
                <span>ذخیره پیش‌نویس</span>
              </button>
            </div>

            {step < 6 ? (
              <button type="button" onClick={handleNext} className="btn-primary h-11 px-6 text-xs sm:text-sm">
                <span>مرحله بعد: {STEPS[step].title}</span>
                <ArrowLeft className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinalSubmit}
                disabled={submitting}
                className="btn-accent h-11 px-7 text-sm"
              >
                {submitting ? 'در حال ثبت...' : 'ثبت نهایی و ارسال برای بررسی'}
              </button>
            )}
          </div>
        </section>

        {tourStudioOpen && (
          <AiCameraTourStudio
            propertyType={draft.propertyType}
            title={draft.title}
            bedrooms={draft.bedrooms}
            bathrooms={draft.bathrooms}
            buildingArea={draft.buildingArea}
            landArea={draft.landArea}
            amenities={draft.amenities}
            existingTour={draft.tour3d}
            onClose={() => setTourStudioOpen(false)}
            onComplete={(tour, capturedImages) => {
              setDraft((prev) => {
                const existingUrls = new Set(prev.images.map((i) => i.url));
                const newlyAdded = capturedImages.filter((i) => i.url && !existingUrls.has(i.url));
                const mergedImages = [...prev.images, ...newlyAdded].map((img, idx) => ({
                  ...img,
                  isPrimary: prev.images.some((x) => x.isPrimary) ? img.isPrimary : idx === 0,
                }));
                return {
                  ...prev,
                  tour3d: tour,
                  images: mergedImages,
                };
              });
              setTourStudioOpen(false);
              notify('تور سه‌بعدی هوشمند با موفقیت روی پیش‌نویس آگهی ذخیره شد.', 'success');
            }}
          />
        )}

        {/* Sticky Sidebar Summary */}
        <aside className="lg:col-span-4 lg:sticky lg:top-24 space-y-4">
          <div className="card-luxury overflow-hidden">
            <img
              src={KEYS_IMG}
              alt="ثبت ملک در املاک بام یزد"
              referrerPolicy="no-referrer"
              className="w-full h-32 object-cover"
            />
            <div className="p-5 space-y-3">
              <h3 className="text-sm font-bold text-[#232428]">خلاصه فایل شما</h3>
              <dl className="divide-y divide-[#EFE8DE] text-xs">
                <div className="py-2 flex justify-between">
                  <dt className="text-[#75716B]">نوع ملک</dt>
                  <dd className="font-semibold text-[#232428]">
                    {PROPERTY_TYPE_LABELS[draft.propertyType]}
                  </dd>
                </div>
                <div className="py-2 flex justify-between">
                  <dt className="text-[#75716B]">نوع معامله</dt>
                  <dd className="font-semibold text-[#232428]">
                    {DEAL_TYPE_LABELS[draft.dealType]}
                  </dd>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <dt className="text-[#75716B] shrink-0">محله</dt>
                  <dd className="font-semibold text-[#232428] text-left">
                    {draft.neighborhood || 'انتخاب نشده'}
                  </dd>
                </div>
                {draft.deedType && (
                  <div className="py-2 flex justify-between gap-2">
                    <dt className="text-[#75716B] shrink-0">نوع سند</dt>
                    <dd className="font-semibold text-[#232428] text-left">{draft.deedType}</dd>
                  </div>
                )}
                {draft.landUse && (
                  <div className="py-2 flex justify-between gap-2">
                    <dt className="text-[#75716B] shrink-0">کاربری</dt>
                    <dd className="font-semibold text-[#232428] text-left">{draft.landUse}</dd>
                  </div>
                )}
                <div className="py-2 flex justify-between gap-2">
                  <dt className="text-[#75716B] shrink-0">مبلغ</dt>
                  <dd className="font-extrabold text-[#232428] tabular-nums text-left">
                    {formatPropertyPrimaryPrice(draft)}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <div className="card-luxury p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#2C2118]">نیاز به راهنمایی در قیمت‌گذاری دارید؟</h3>
            <p className="text-xs text-[#6A5A4D] leading-6">
              مشاوران بام یزد برای کارشناسی قیمت و راهنمایی ثبت آگهی پاسخگوی شما هستند.
            </p>
            <button
              type="button"
              onClick={() => openAdvisorModal(advisorContact)}
              className="btn-secondary w-full h-10 text-xs"
            >
              <Phone className="w-4 h-4 text-[#C68A18]" />
              <span>تماس با {advisorContact.fullName}</span>
            </button>
          </div>
        </aside>
        </div>
      </div>
    </main>
  );
}

