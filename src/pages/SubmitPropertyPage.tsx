import { lazy, Suspense, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  FileLock2,
  Home,
  ImagePlus,
  LandPlot,
  Lock,
  Phone,
  Save,
  Star,
  Store,
  Trash2,
  Trees,
} from 'lucide-react';
import { api } from '../api/client';
import { YazdMap } from '../components/YazdMap';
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
  normalizeLegacyAmenityIds,
  toPersianDigits,
  validateSubmissionStep,
} from '../utils/propertyLogic';
import type { VisionStudioSummary } from '../vision360';

const DRAFT_KEY = 'bamyazd_property_submission_draft_v1';

const BamYazdVisionStudio = lazy(() =>
  import('../vision360/components/BamYazdVisionStudio').then((m) => ({
    default: m.BamYazdVisionStudio,
  }))
);

const STEPS = [
  { num: 1, title: 'نوع ملک و معامله' },
  { num: 2, title: 'مشخصات اصلی' },
  { num: 3, title: 'قیمت و امکانات' },
  { num: 4, title: 'تور مجازی و تصاویر' },
  { num: 5, title: 'اطلاعات مالک' },
  { num: 6, title: 'تأیید و ثبت' },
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
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<SubmissionDraft>;
        return {
          ...INITIAL_DRAFT,
          ...parsed,
          amenities: normalizeLegacyAmenityIds(parsed.amenities || INITIAL_DRAFT.amenities),
        };
      }
    } catch {
      // ignore
    }
    return INITIAL_DRAFT;
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState(false);
  const [visionSummary, setVisionSummary] = useState<VisionStudioSummary | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedResult, setSubmittedResult] = useState<{
    trackingCode: string;
    message: string;
  } | null>(null);

  // Progressive disclosure toggles so every step stays light and calm
  const [showStep2Details, setShowStep2Details] = useState(false);
  const [showStep3More, setShowStep3More] = useState(false);
  const [showPrivateDocs, setShowPrivateDocs] = useState(false);
  const [showStep5More, setShowStep5More] = useState(false);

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
  const tourLocked = Boolean(
    step === 4 && visionSummary?.tourEnabled && !visionSummary.mandatoryReady && !visionSummary.localWalkthrough?.frames
  );

  const updateDraft = (patch: Partial<SubmissionDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSaveDraft = () => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      notify('پیش‌نویس ذخیره شد؛ هر زمان می‌توانید ادامه دهید.', 'success');
    } catch {
      notify('ذخیره محلی پیش‌نویس با محدودیت مرورگر مواجه شد.', 'error');
    }
  };

  const handleNext = () => {
    if (step === 4 && visionSummary?.tourEnabled && !visionSummary.mandatoryReady && !visionSummary.localWalkthrough?.frames) {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
      } catch {
        // ignore
      }
      notify(
        'برای ادامه با تور مجازی، ابتدا ورودی و فضای اصلی را اسکن و تأیید کنید یا کلید تور مجازی را خاموش نمایید.',
        'error'
      );
      return;
    }

    const stepErrors = validateSubmissionStep(step, draft);
    setErrors(stepErrors);
    if (Object.keys(stepErrors).length > 0) {
      notify('لطفاً فیلدهای ضروری را تکمیل کنید.', 'error');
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
    if (!user) {
      notify('برای بارگذاری تصویر ابتدا وارد حساب کاربری شوید.', 'error');
      navigate('/auth');
      return;
    }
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
    if (!user) {
      notify('برای ثبت ملک ابتدا وارد حساب کاربری شوید.', 'error');
      navigate('/auth');
      return;
    }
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
      const draftTourId =
        visionSummary?.cloudSyncedTourId ||
        (user && visionSummary && (visionSummary.readyNodes || 0) > 0
          ? `draft-${user.id.slice(0, 8)}`
          : undefined);
      const res = await api.submitProperty({
        ...(draft as unknown as Record<string, unknown>),
        amenities: normalizeLegacyAmenityIds(draft.amenities),
        ...(draftTourId ? { draftTourId } : {}),
      });
      localStorage.removeItem(DRAFT_KEY);
      setSubmittedResult({ trackingCode: res.trackingCode, message: res.message });
      notify(
        res.hasDraftTourPromoted
          ? 'ملک و تور ۳۶۰ درجه شما با موفقیت ثبت و متصل شدند.'
          : 'ملک شما با موفقیت ثبت شد.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ثبت نهایی ملک.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedResult) {
    return (
      <main dir="rtl" className="min-h-[70vh] bg-[#F7F7F5] px-4 py-12">
        <div className="max-w-lg mx-auto rounded-2xl bg-white border border-[#E5E5E0] p-8 text-center space-y-5 shadow-sm">
          <div className="w-14 h-14 mx-auto rounded-full bg-[#18181B] flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7 text-white" />
          </div>
          <h1 className="text-xl font-extrabold text-[#18181B]">ملک شما با موفقیت ثبت شد</h1>
          <p className="text-sm text-[#5B5F69] leading-7">{submittedResult.message}</p>
          <div className="inline-flex items-center gap-3 px-4 py-2.5 rounded-xl bg-[#F7F7F5] border border-[#E5E5E0] text-xs">
            <span className="text-[#666B75]">کد پیگیری:</span>
            <span className="font-extrabold text-[#18181B] tabular-nums" dir="ltr">
              {submittedResult.trackingCode}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => navigate(user ? '/dashboard' : '/')}
              className="btn-primary min-h-[46px] px-6 rounded-xl text-sm font-bold"
            >
              {user ? 'پیگیری در پنل' : 'بازگشت به خانه'}
            </button>
            <button
              type="button"
              onClick={() => {
                setSubmittedResult(null);
                setDraft(INITIAL_DRAFT);
                setStep(1);
              }}
              className="min-h-[46px] px-6 rounded-xl bg-[#F7F7F5] border border-[#E4E4E0] text-[#18181B] text-sm font-bold"
            >
              ثبت ملک جدید
            </button>
          </div>
        </div>
      </main>
    );
  }

  const pricePerSqm = calculatePricePerSqm(draft);
  const progressPercent = Math.round((step / STEPS.length) * 100);
  const allRelevantAmenities = fieldCfg.amenityGroups
    .flatMap((g) => g.ids)
    .filter((v, i, arr) => arr.indexOf(v) === i)
    .map((id) => ALL_AMENITIES.find((a) => a.id === id))
    .filter((x): x is (typeof ALL_AMENITIES)[number] => Boolean(x));
  const quickAmenities = allRelevantAmenities.slice(0, 6);
  const extraAmenities = allRelevantAmenities.slice(6);

  return (
    <main dir="rtl" className="min-h-screen bg-[#F7F7F5] pb-[calc(env(safe-area-inset-bottom,0px)+32px)]">
      {/* Slim Single-Row Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-[#E5E5E0]">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => (step > 1 ? setStep((s) => s - 1) : navigate('/'))}
            className="min-h-[40px] px-2 -mr-2 rounded-lg text-sm font-bold text-[#18181B] hover:bg-[#F7F7F5] inline-flex items-center gap-1"
          >
            <ArrowRight className="w-4 h-4" />
            <span>{step > 1 ? 'قبلی' : 'بازگشت'}</span>
          </button>

          <span className="text-sm font-extrabold text-[#18181B] truncate">
            ثبت ملک · گام {toPersianDigits(step)} از {toPersianDigits(STEPS.length)}
          </span>

          <button
            type="button"
            onClick={handleSaveDraft}
            className="min-h-[40px] px-2.5 rounded-lg text-xs font-bold text-[#5B5F69] hover:text-[#18181B] hover:bg-[#F7F7F5] inline-flex items-center gap-1"
          >
            <Save className="w-4 h-4 text-[#9A7B3E]" />
            <span className="hidden sm:inline">ذخیره</span>
          </button>
        </div>

        {/* Thin Gold Progress Bar */}
        <div className="h-1 bg-[#ECECE9]">
          <div
            className="h-full bg-[#C29A45] transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </header>

      {/* Single Calm Centered Form Column */}
      <div className="max-w-2xl mx-auto px-4 pt-6 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-lg sm:text-xl font-extrabold text-[#18181B]">
            {STEPS[step - 1].title}
          </h1>
          <span className="text-xs font-bold text-[#7D622D] tabular-nums">
            {toPersianDigits(progressPercent)}٪
          </span>
        </div>

        <section className="rounded-2xl bg-white border border-[#E5E5E0] p-4 sm:p-6 space-y-5 shadow-[0_1px_2px_rgba(20,20,22,0.03)]">
          {/* STEP 1: Property & Deal Type */}
          {step === 1 && (
            <div className="space-y-6">
              <div>
                <span className="block text-sm font-bold text-[#18181B] mb-3">نوع ملک</span>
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
                        className={`min-h-[52px] px-3.5 rounded-xl border flex items-center gap-2.5 text-right text-sm transition-colors ${
                          item.id === 'other' ? 'col-span-2 sm:col-span-1 justify-center sm:justify-start' : ''
                        } ${
                          selected
                            ? 'bg-[#F4F4F2] border-[#9A7B3E] text-[#18181B] font-extrabold shadow-[0_2px_8px_-4px_rgba(154,114,32,0.3)]'
                            : 'bg-white border-[#E4E4E0] text-[#27272A] hover:border-[#9A7B3E]/60'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            selected ? 'text-[#7D622D]' : 'text-[#71717A]'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 border-t border-[#ECECE9]">
                <span className="block text-sm font-bold text-[#18181B] mb-3">نوع معامله</span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(Object.keys(DEAL_TYPE_LABELS) as DealType[]).map((deal, idx, arr) => {
                    const selected = draft.dealType === deal;
                    const isOddLast = idx === arr.length - 1 && arr.length % 2 === 1;
                    return (
                      <button
                        key={deal}
                        type="button"
                        onClick={() => updateDraft({ dealType: deal })}
                        className={`min-h-[46px] px-3 rounded-xl border text-sm font-bold transition-colors ${
                          isOddLast ? 'col-span-2 sm:col-span-1' : ''
                        } ${
                          selected
                            ? 'gold-gradient-bright border-[#B58D39]/70 text-[#18181B]'
                            : 'bg-white border-[#E4E4E0] text-[#4B4F58] hover:border-[#9A7B3E]/60'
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

          {/* STEP 2: Essentials upfront, optional details collapsed */}
          {step === 2 && (
            <div className="space-y-4">
              <div>
                <label htmlFor="sub-title" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                  عنوان کوتاه آگهی *
                </label>
                <input
                  id="sub-title"
                  type="text"
                  value={draft.title}
                  onChange={(e) => updateDraft({ title: e.target.value })}
                  placeholder={`مثال: ${PROPERTY_TYPE_LABELS[draft.propertyType]} خوش‌نقشه در صفائیه`}
                  className="input-luxury !rounded-xl h-12 px-3.5 text-sm"
                />
                {errors.title && <p className="text-xs text-[#9E2A2B] mt-1">{errors.title}</p>}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="sub-nb" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                    محله در یزد *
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
                    className="select-luxury !rounded-xl w-full h-12 text-sm"
                  >
                    <option value="">انتخاب محله</option>
                    {neighborhoods.map((nb) => (
                      <option key={nb.id} value={nb.name}>
                        {nb.name}
                      </option>
                    ))}
                  </select>
                  {errors.neighborhood && (
                    <p className="text-xs text-[#9E2A2B] mt-1">{errors.neighborhood}</p>
                  )}
                </div>

                {fieldCfg.showBuildingArea ? (
                  <div>
                    <label htmlFor="sub-area" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                      متراژ بنا (متر مربع) {fieldCfg.requireBuildingArea ? '*' : ''}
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
                      placeholder="مثلاً ۱۲۰"
                      className="input-luxury !rounded-xl h-12 px-3.5 tabular-nums"
                    />
                    {errors.buildingArea && (
                      <p className="text-xs text-[#9E2A2B] mt-1">{errors.buildingArea}</p>
                    )}
                  </div>
                ) : fieldCfg.showLandArea ? (
                  <div>
                    <label htmlFor="sub-land" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                      متراژ زمین (متر مربع) {fieldCfg.requireLandArea ? '*' : ''}
                    </label>
                    <input
                      id="sub-land"
                      type="number"
                      min={1}
                      value={draft.landArea || ''}
                      onChange={(e) =>
                        updateDraft({
                          landArea: e.target.value ? Number(e.target.value) : undefined,
                        })
                      }
                      placeholder="مثلاً ۲۵۰"
                      className="input-luxury !rounded-xl h-12 px-3.5 tabular-nums"
                    />
                    {errors.landArea && (
                      <p className="text-xs text-[#9E2A2B] mt-1">{errors.landArea}</p>
                    )}
                  </div>
                ) : null}
              </div>

              {/* Collapsed Optional Details + Map */}
              <div className="pt-2 border-t border-[#ECECE9]">
                <button
                  type="button"
                  onClick={() => setShowStep2Details((v) => !v)}
                  aria-expanded={showStep2Details}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F7F7F5] hover:bg-[#F4F4F2] text-xs font-bold text-[#4B4F58] flex items-center justify-between"
                >
                  <span>جزئیات تکمیلی و نقشه (اختیاری)</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${showStep2Details ? 'rotate-180' : ''}`}
                  />
                </button>

                {showStep2Details && (
                  <div className="pt-4 space-y-4">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {fieldCfg.showLandArea && fieldCfg.showBuildingArea && (
                        <div>
                          <label htmlFor="sub-land-extra" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                            متراژ زمین (متر)
                          </label>
                          <input
                            id="sub-land-extra"
                            type="number"
                            min={1}
                            value={draft.landArea || ''}
                            onChange={(e) =>
                              updateDraft({
                                landArea: e.target.value ? Number(e.target.value) : undefined,
                              })
                            }
                            className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                          />
                        </div>
                      )}

                      <div>
                        <label htmlFor="sub-deed" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                          نوع سند
                        </label>
                        <select
                          id="sub-deed"
                          value={draft.deedType || ''}
                          onChange={(e) => updateDraft({ deedType: e.target.value })}
                          className="select-luxury !rounded-xl w-full h-11 text-xs"
                        >
                          <option value="">انتخاب سند</option>
                          {fieldCfg.deedOptions.map((deed) => (
                            <option key={deed} value={deed}>
                              {deed}
                            </option>
                          ))}
                        </select>
                      </div>

                      {fieldCfg.showBedrooms && (
                        <div>
                          <label htmlFor="sub-beds" className="block text-xs font-semibold text-[#5B5F69] mb-1">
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
                            className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                          />
                        </div>
                      )}

                      {fieldCfg.showBathrooms && (
                        <div>
                          <label htmlFor="sub-baths" className="block text-xs font-semibold text-[#5B5F69] mb-1">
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
                            className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                          />
                        </div>
                      )}

                      {fieldCfg.showBuildYear && (
                        <div>
                          <label htmlFor="sub-year" className="block text-xs font-semibold text-[#5B5F69] mb-1">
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
                            className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                          />
                        </div>
                      )}

                      {fieldCfg.showFloor && (
                        <>
                          <div>
                            <label htmlFor="sub-floor" className="block text-xs font-semibold text-[#5B5F69] mb-1">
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
                              className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                            />
                          </div>
                          <div>
                            <label htmlFor="sub-tfloors" className="block text-xs font-semibold text-[#5B5F69] mb-1">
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
                              className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                            />
                          </div>
                        </>
                      )}

                      {fieldCfg.showFrontage && (
                        <div>
                          <label htmlFor="sub-front" className="block text-xs font-semibold text-[#5B5F69] mb-1">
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
                            className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                          />
                        </div>
                      )}

                      {fieldCfg.showAlleyWidth && (
                        <div>
                          <label htmlFor="sub-alley" className="block text-xs font-semibold text-[#5B5F69] mb-1">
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
                            className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                          />
                        </div>
                      )}

                      {fieldCfg.showLandUse && (
                        <div>
                          <label htmlFor="sub-landuse" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                            کاربری
                          </label>
                          <select
                            id="sub-landuse"
                            value={draft.landUse || ''}
                            onChange={(e) => updateDraft({ landUse: e.target.value })}
                            className="select-luxury !rounded-xl w-full h-11 text-xs"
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
                          <label htmlFor="sub-orient" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                            جهت ملک
                          </label>
                          <select
                            id="sub-orient"
                            value={draft.orientation || ''}
                            onChange={(e) => updateDraft({ orientation: e.target.value })}
                            className="select-luxury !rounded-xl w-full h-11 text-xs"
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
                          <label htmlFor="sub-permit" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                            وضعیت پروانه
                          </label>
                          <select
                            id="sub-permit"
                            value={draft.permitStatus || ''}
                            onChange={(e) => updateDraft({ permitStatus: e.target.value })}
                            className="select-luxury !rounded-xl w-full h-11 text-xs"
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
                          <label htmlFor="sub-park" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                            تعداد پارکینگ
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
                            className="input-luxury !rounded-xl h-11 px-3 tabular-nums"
                          />
                        </div>
                      )}
                    </div>

                    <div>
                      <label htmlFor="sub-addr" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                        آدرس دقیق (محفوظ برای مشاور)
                      </label>
                      <input
                        id="sub-addr"
                        type="text"
                        value={draft.exactAddress}
                        onChange={(e) => updateDraft({ exactAddress: e.target.value })}
                        placeholder="خیابان، کوچه، پلاک..."
                        className="input-luxury !rounded-xl h-11 px-3.5 text-sm"
                      />
                      <label className="mt-2 inline-flex items-center gap-2 text-xs text-[#5B5F69] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={draft.showExactAddress}
                          onChange={(e) => updateDraft({ showExactAddress: e.target.checked })}
                          className="accent-[#18181B]"
                        />
                        <span>نمایش عمومی آدرس دقیق در آگهی مجاز است</span>
                      </label>
                    </div>

                    <div>
                      <span className="block text-xs font-semibold text-[#5B5F69] mb-2">
                        موقعیت تقریبی روی نقشه
                      </span>
                      <YazdMap
                        pickLocation={{
                          lat: draft.lat,
                          lng: draft.lng,
                          onChange: (lat, lng) => updateDraft({ lat, lng }),
                        }}
                        heightClass="h-[220px]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 3: Price + quick amenities upfront, rest collapsed */}
          {step === 3 && (
            <div className="space-y-5">
              {(draft.dealType === 'sale' || draft.dealType === 'presale') && (
                <div>
                  <label htmlFor="sub-price" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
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
                    className="input-luxury !rounded-xl h-12 px-4 text-base font-bold tabular-nums"
                  />
                  {draft.priceTotal ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#5B5F69] tabular-nums">
                      <span className="font-bold text-[#7D622D]">
                        {formatTomanCompact(draft.priceTotal)}
                      </span>
                      {pricePerSqm && (
                        <span>· هر متر: {formatTomanCompact(pricePerSqm)}</span>
                      )}
                    </div>
                  ) : null}
                  {errors.priceTotal && (
                    <p className="text-xs text-[#9E2A2B] mt-1">{errors.priceTotal}</p>
                  )}
                </div>
              )}

              {(draft.dealType === 'rent' || draft.dealType === 'full_mortgage') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="sub-dep" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                      مبلغ رهن / ودیعه (تومان) *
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
                      className="input-luxury !rounded-xl h-12 px-3.5 tabular-nums"
                    />
                    {draft.deposit ? (
                      <div className="text-xs text-[#7D622D] font-semibold mt-1">
                        {formatTomanCompact(draft.deposit)}
                      </div>
                    ) : null}
                    {errors.deposit && <p className="text-xs text-[#9E2A2B] mt-1">{errors.deposit}</p>}
                  </div>

                  {draft.dealType === 'rent' && (
                    <div>
                      <label htmlFor="sub-rent" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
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
                        className="input-luxury !rounded-xl h-12 px-3.5 tabular-nums"
                      />
                      {draft.monthlyRent ? (
                        <div className="text-xs text-[#7D622D] font-semibold mt-1">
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
                <div className="space-y-3.5">
                  <div>
                    <label htmlFor="sub-swap" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                      شرایط معاوضه *
                    </label>
                    <textarea
                      id="sub-swap"
                      rows={3}
                      value={draft.swapConditions || ''}
                      onChange={(e) => updateDraft({ swapConditions: e.target.value })}
                      placeholder="مثال: معاوضه با آپارتمان کوچک‌تر + مابه‌التفاوت"
                      className="input-luxury !rounded-xl p-3 text-sm"
                    />
                    {errors.swapConditions && (
                      <p className="text-xs text-[#9E2A2B] mt-1">{errors.swapConditions}</p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="sub-est" className="block text-xs font-semibold text-[#5B5F69] mb-1">
                      ارزش تقریبی (تومان — اختیاری)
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
                      className="input-luxury !rounded-xl h-11 px-3.5 tabular-nums"
                    />
                  </div>
                </div>
              )}

              {/* Quick Top 6 Amenities */}
              {quickAmenities.length > 0 && (
                <div className="pt-4 border-t border-[#ECECE9] space-y-2.5">
                  <span className="block text-xs font-bold text-[#4B4F58]">امکانات مهم</span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {quickAmenities.map((am) => {
                      const active = draft.amenities.includes(am.id);
                      return (
                        <button
                          key={am.id}
                          type="button"
                          onClick={() => {
                            const next = active
                              ? draft.amenities.filter((x) => x !== am.id)
                              : [...draft.amenities, am.id];
                            updateDraft({ amenities: next });
                          }}
                          className={`min-h-[44px] px-3 rounded-xl border text-xs font-bold transition-colors text-right ${
                            active
                              ? 'bg-[#F4F4F2] border-[#9A7B3E] text-[#18181B]'
                              : 'bg-white border-[#E4E4E0] text-[#52525B] hover:border-[#9A7B3E]/60'
                          }`}
                        >
                          {am.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Collapsed Remaining Amenities & Description */}
              <div className="pt-2 border-t border-[#ECECE9]">
                <button
                  type="button"
                  onClick={() => setShowStep3More((v) => !v)}
                  aria-expanded={showStep3More}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F7F7F5] hover:bg-[#F4F4F2] text-xs font-bold text-[#4B4F58] flex items-center justify-between"
                >
                  <span>امکانات بیشتر و توضیحات (اختیاری)</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${showStep3More ? 'rotate-180' : ''}`}
                  />
                </button>

                {showStep3More && (
                  <div className="pt-4 space-y-4">
                    {extraAmenities.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {extraAmenities.map((am) => {
                          const active = draft.amenities.includes(am.id);
                          return (
                            <label
                              key={am.id}
                              className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs cursor-pointer transition-colors ${
                                active
                                  ? 'bg-[#F4F4F2] border-[#9A7B3E] text-[#18181B] font-semibold'
                                  : 'bg-white border-[#E4E4E0] text-[#4B4F58]'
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
                                className="accent-[#18181B] shrink-0"
                              />
                              <span className="leading-snug">{am.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}

                    <div>
                      <label htmlFor="sub-desc" className="block text-xs font-semibold text-[#5B5F69] mb-1.5">
                        توضیحات ملک
                      </label>
                      <textarea
                        id="sub-desc"
                        rows={3}
                        value={draft.description}
                        onChange={(e) => updateDraft({ description: e.target.value })}
                        placeholder="نورگیری، دسترسی محلی، شرایط تحویل..."
                        className="input-luxury !rounded-xl p-3 text-sm"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 4: Streamlined Virtual Tour Toggle + Compact Photo Strip */}
          {step === 4 && (
            <div className="space-y-5">
              <Suspense
                fallback={
                  <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-5 text-center text-xs font-bold text-[#5B5F69]">
                    در حال بارگذاری بخش تور مجازی...
                  </div>
                }
              >
                <BamYazdVisionStudio
                  propertyDraftKey={`draft-${user ? user.id.slice(0, 8) : 'guest'}`}
                  propertyType={draft.propertyType}
                  propertyTitle={draft.title || 'ملک جدید'}
                  neighborhood={draft.neighborhood || undefined}
                  isAuthenticated={Boolean(user)}
                  onStatusChange={setVisionSummary}
                />
              </Suspense>

              {/* Compact Gallery Upload Strip */}
              <div className="pt-4 border-t border-[#ECECE9] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#18181B]">تصاویر ملک</span>
                  <span className="text-[11px] text-[#666B75]">
                    {toPersianDigits(draft.images.length)} تصویر
                  </span>
                </div>

                <label className="flex items-center justify-center gap-2 min-h-[56px] px-4 rounded-xl border border-dashed border-[#D4D4D8] bg-[#F7F7F5] hover:border-[#18181B] cursor-pointer text-sm font-bold text-[#18181B] transition-colors">
                  <ImagePlus className="w-5 h-5 text-[#7D622D]" />
                  <span>{uploading ? 'در حال بارگذاری...' : 'افزودن عکس از گالری یا دوربین'}</span>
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
                  <div className="grid grid-cols-3 gap-2.5">
                    {draft.images.map((img, idx) => (
                      <div
                        key={img.id}
                        className="relative rounded-xl overflow-hidden border border-[#E4E4E0] bg-white"
                      >
                        <img src={img.url} alt={img.alt} className="w-full h-24 object-cover" />
                        <div className="p-1.5 flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              updateDraft({
                                images: draft.images.map((x, i) => ({
                                  ...x,
                                  isPrimary: i === idx,
                                })),
                              })
                            }
                            className="text-[10px] font-bold inline-flex items-center gap-0.5 text-[#5B5F69]"
                          >
                            <Star
                              className={`w-3 h-3 ${
                                img.isPrimary ? 'fill-[#18181B] text-[#18181B]' : ''
                              }`}
                            />
                            <span>{img.isPrimary ? 'اصلی' : 'انتخاب'}</span>
                          </button>
                          <button
                            type="button"
                            aria-label="حذف تصویر"
                            onClick={() =>
                              updateDraft({
                                images: draft.images.filter((x) => x.id !== img.id),
                              })
                            }
                            className="text-[#9E2A2B]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Collapsed Confidential Documents Strip */}
              <div className="pt-2 border-t border-[#ECECE9]">
                <button
                  type="button"
                  onClick={() => setShowPrivateDocs((v) => !v)}
                  aria-expanded={showPrivateDocs}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F7F5] hover:bg-[#F4F4F2] text-xs font-bold text-[#4B4F58] flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <FileLock2 className="w-4 h-4 text-[#5B5F69]" />
                    <span>مدارک مالکیت محرمانه (اختیاری)</span>
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${showPrivateDocs ? 'rotate-180' : ''}`}
                  />
                </button>

                {showPrivateDocs && (
                  <div className="pt-3 space-y-2.5">
                    <p className="text-xs text-[#666B75]">
                      فقط برای بررسی دفتر استفاده می‌شود و در آگهی عمومی نمایش داده نمی‌شود.
                    </p>
                    <label className="inline-flex items-center justify-center min-h-[40px] px-4 rounded-xl bg-white border border-[#E4E4E0] text-xs font-bold text-[#18181B] cursor-pointer">
                      <span>بارگذاری تصویر مدرک</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={uploading}
                        onChange={(e) => handleFileUpload(e.target.files, true)}
                        className="sr-only"
                      />
                    </label>
                    {draft.privateDocuments.length > 0 && (
                      <ul className="space-y-1.5 text-xs">
                        {draft.privateDocuments.map((doc) => (
                          <li
                            key={doc.id}
                            className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#F7F7F5] border border-[#E5E5E0]"
                          >
                            <span>{doc.name}</span>
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft({
                                  privateDocuments: draft.privateDocuments.filter(
                                    (d) => d.id !== doc.id
                                  ),
                                })
                              }
                              className="text-[#9E2A2B] font-bold"
                            >
                              حذف
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 5: Owner Contact */}
          {step === 5 && (
            <div className="space-y-4">
              <p className="text-xs text-[#666B75] leading-6">
                شماره تماس شما محرمانه می‌ماند و فقط در اختیار مشاور بام یزد قرار می‌گیرد.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label htmlFor="sub-oname" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                    نام و نام خانوادگی *
                  </label>
                  <input
                    id="sub-oname"
                    type="text"
                    value={draft.ownerName}
                    onChange={(e) => updateDraft({ ownerName: e.target.value })}
                    placeholder="مثال: محمدرضا کریمی"
                    className="input-luxury h-12 px-3.5"
                  />
                  {errors.ownerName && (
                    <p className="text-xs text-[#9E2A2B] mt-1">{errors.ownerName}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="sub-ophone" className="block text-xs font-bold text-[#4B4F58] mb-1.5">
                    شماره تماس *
                  </label>
                  <input
                    id="sub-ophone"
                    type="tel"
                    dir="ltr"
                    value={draft.ownerPhone}
                    onChange={(e) => updateDraft({ ownerPhone: e.target.value })}
                    placeholder="09131234567"
                    className="input-luxury h-12 px-3.5 text-left tabular-nums"
                  />
                  {errors.ownerPhone && (
                    <p className="text-xs text-[#9E2A2B] mt-1">{errors.ownerPhone}</p>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-[#ECECE9]">
                <button
                  type="button"
                  onClick={() => setShowStep5More((v) => !v)}
                  aria-expanded={showStep5More}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#F7F7F5] hover:bg-[#F4F4F2] text-xs font-bold text-[#4B4F58] flex items-center justify-between"
                >
                  <span>روش تماس و یادداشت خصوصی (اختیاری)</span>
                  <ChevronDown
                    className={`w-4 h-4 transition-transform ${showStep5More ? 'rotate-180' : ''}`}
                  />
                </button>

                {showStep5More && (
                  <div className="pt-3 space-y-3.5">
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { id: 'call' as const, label: 'تلفنی' },
                        { id: 'whatsapp' as const, label: 'واتساپ' },
                        { id: 'both' as const, label: 'هر دو' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateDraft({ ownerPreferredContact: opt.id })}
                          className={`min-h-[42px] rounded-xl border text-xs font-bold transition-colors ${
                            draft.ownerPreferredContact === opt.id
                              ? 'bg-[#F4F4F2] border-[#9A7B3E] text-[#18181B]'
                              : 'bg-white border-[#E4E4E0] text-[#4B4F58]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    <textarea
                      id="sub-pnotes"
                      rows={3}
                      value={draft.ownerPrivateNotes}
                      onChange={(e) => updateDraft({ ownerPrivateNotes: e.target.value })}
                      placeholder="ساعت مناسب تماس یا نکته برای مشاور..."
                      className="input-luxury p-3 text-sm"
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 6: Clean Single Summary Sheet */}
          {step === 6 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#ECECE9]">
                <div>
                  <div className="text-xs text-[#666B75]">
                    {PROPERTY_TYPE_LABELS[draft.propertyType]} · {DEAL_TYPE_LABELS[draft.dealType]}
                  </div>
                  <h2 className="text-base sm:text-lg font-extrabold text-[#18181B] mt-0.5">
                    {draft.title}
                  </h2>
                  <div className="text-xs text-[#5B5F69] mt-0.5">یزد، {draft.neighborhood}</div>
                </div>
                <div className="text-base font-extrabold text-[#18181B] tabular-nums">
                  {formatPropertyPrimaryPrice(draft)}
                </div>
              </div>

              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3 text-xs">
                {draft.buildingArea && (
                  <div>
                    <dt className="text-[#666B75]">متراژ بنا</dt>
                    <dd className="font-bold text-[#18181B] mt-0.5">
                      {formatNumberFa(draft.buildingArea)} متر
                    </dd>
                  </div>
                )}
                {draft.landArea && (
                  <div>
                    <dt className="text-[#666B75]">متراژ زمین</dt>
                    <dd className="font-bold text-[#18181B] mt-0.5">
                      {formatNumberFa(draft.landArea)} متر
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="text-[#666B75]">تصاویر</dt>
                  <dd className="font-bold text-[#18181B] mt-0.5">
                    {toPersianDigits(draft.images.length)} عدد
                  </dd>
                </div>
                <div>
                  <dt className="text-[#666B75]">تور مجازی</dt>
                  <dd className="font-bold text-[#18181B] mt-0.5">
                    {visionSummary?.localWalkthrough?.frames
                      ? `${toPersianDigits(visionSummary.localWalkthrough.rooms)} فضا؛ پیش‌نویس روی دستگاه (منتشر نشده)`
                      : visionSummary?.tourEnabled
                      ? `${toPersianDigits(visionSummary.readySpaces)} فضا ثبت شده`
                      : 'ثبت با عکس معمولی'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#666B75]">مالک</dt>
                  <dd className="font-bold text-[#18181B] mt-0.5">{draft.ownerName}</dd>
                </div>
                <div>
                  <dt className="text-[#666B75]">تماس</dt>
                  <dd className="font-bold text-[#18181B] mt-0.5 text-right inline-block" dir="ltr">
                    {toPersianDigits(draft.ownerPhone)}
                  </dd>
                </div>
              </dl>

              <div className="pt-3 border-t border-[#ECECE9] flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => openAdvisorModal(advisorContact)}
                  className="text-[#5B5F69] hover:text-[#18181B] font-bold inline-flex items-center gap-1.5"
                >
                  <Phone className="w-3.5 h-3.5 text-[#9A7B3E]" />
                  <span>راهنمایی با مشاور</span>
                </button>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="text-[#7D622D] font-bold hover:underline"
                >
                  ویرایش اطلاعات
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Clean Thumb-Friendly Navigation Footer */}
        <div className="flex items-center justify-between gap-3">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              className="min-h-[48px] px-5 rounded-xl bg-white border border-[#E4E4E0] text-[#18181B] text-sm font-bold inline-flex items-center gap-1.5"
            >
              <ArrowRight className="w-4 h-4" />
              <span>قبلی</span>
            </button>
          ) : (
            <div />
          )}

          {step < 6 ? (
            <button
              type="button"
              data-testid="submit-next-step"
              onClick={handleNext}
              className={`min-h-[48px] px-8 rounded-xl text-sm font-extrabold inline-flex items-center gap-2 transition-colors ${
                tourLocked
                  ? 'bg-[#E2DDD4] text-[#71717A]'
                  : 'btn-primary'
              }`}
            >
              {tourLocked ? <Lock className="w-4 h-4" /> : null}
              <span>{tourLocked ? 'ابتدا تور را تکمیل کنید' : 'ادامه'}</span>
              {!tourLocked && <ArrowLeft className="w-4 h-4" />}
            </button>
          ) : (
            <button
              type="button"
              data-testid="submit-final-property"
              onClick={handleFinalSubmit}
              disabled={submitting}
              className="btn-primary min-h-[48px] px-8 rounded-xl disabled:opacity-50 text-sm font-bold"
            >
              {submitting ? 'در حال ثبت...' : 'ثبت آگهی ملک'}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
