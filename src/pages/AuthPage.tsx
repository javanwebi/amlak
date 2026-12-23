import { useEffect, useState } from 'react';
import {
  ArrowRight,
  AtSign,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  MessageSquareText,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api } from '../api/client';
import { BrandLogo } from '../components/BrandLogo';
import { YazdPageHero } from '../components/YazdPageHero';
import { LAST_USERNAME_KEY, useApp } from '../context/AppContext';
import {
  buildPasswordResetSmsUrl,
  evaluatePasswordStrength,
  normalizeIranMobile,
  normalizeUsername,
  validateLoginInput,
  validateRegisterInput,
} from '../utils/authLogic';
import { BRAND_ADVISORS_PUBLIC, toPersianDigits } from '../utils/propertyLogic';

const HERO_IMG = '/src/assets/images/hero_yazd_villa_1796828166951.jpg';

type AuthMode = 'login' | 'register' | 'forgot' | 'admin_setup' | 'admin_passcode';

function readLastUsername(): string {
  try {
    return localStorage.getItem(LAST_USERNAME_KEY) || '';
  } catch {
    return '';
  }
}

export function AuthPage() {
  const {
    user,
    authLoading,
    navigate,
    setSession,
    advisors,
    adminSetupRequired,
    adminPasscodeEnabled,
    refreshBootstrap,
    notify,
    intendedPath,
    setIntendedPath,
  } = useApp();

  const advisorList = advisors.length > 0 ? advisors : BRAND_ADVISORS_PUBLIC;

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [username, setUsername] = useState(() => readLastUsername());
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [forgotIdentifier, setForgotIdentifier] = useState(() => readLastUsername());
  const [forgotPhone, setForgotPhone] = useState('');
  const [forgotSent, setForgotSent] = useState<string | null>(null);
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // If user is already permanently signed in, send them straight to their panel
  useEffect(() => {
    if (!authLoading && user && mode !== 'admin_setup' && mode !== 'admin_passcode') {
      const target =
        intendedPath ||
        (['super_admin', 'listing_manager', 'advisor'].includes(user.role)
          ? '/admin'
          : '/dashboard');
      setIntendedPath(null);
      navigate(target, { replace: true });
    }
  }, [authLoading, user, mode, intendedPath, setIntendedPath, navigate]);

  const pwStrength = evaluatePasswordStrength(password);

  const completeAuth = async (token: string, nextUser: Parameters<typeof setSession>[1]) => {
    setSession(token, nextUser);
    await refreshBootstrap();
    const target =
      intendedPath ||
      (nextUser && ['super_admin', 'listing_manager', 'advisor'].includes(nextUser.role)
        ? '/admin'
        : '/dashboard');
    setIntendedPath(null);
    navigate(target);
  };

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError(null);
    setFieldErrors({});
    setForgotSent(null);
    if (nextMode === 'forgot' && username.trim()) {
      setForgotIdentifier(username.trim());
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});

    if (mode === 'forgot') {
      const cleanId = forgotIdentifier.trim();
      const cleanPhone = normalizeIranMobile(forgotPhone);
      if (!cleanId && !/^09\d{9}$/.test(cleanPhone)) {
        setError('لطفاً نام کاربری یا شماره موبایل ثبت‌شده را وارد کنید.');
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.requestPasswordReset({
          identifier: cleanId || undefined,
          phone: cleanPhone || undefined,
        });
        setForgotSent(res.message);
        notify('درخواست بازیابی رمز عبور برای مشاوران ثبت شد.', 'success');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'ثبت درخواست ناموفق بود.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'admin_passcode') {
      if (!passcode.trim()) {
        setFieldErrors({ passcode: 'کد دسترسی مدیریت را وارد کنید.' });
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.loginAdminPasscode(passcode);
        notify('ورود مدیریت تأیید شد.', 'success');
        await completeAuth(res.token, res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'کد دسترسی نادرست است.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (mode === 'login') {
      const check = validateLoginInput({ identifier: username, password });
      if (Object.keys(check.errors).length > 0) {
        setFieldErrors(check.errors);
        return;
      }
      setSubmitting(true);
      try {
        const res = await api.login({ username: check.identifier, password: check.password });
        notify(`خوش آمدید، ${res.user.fullName}`, 'success');
        await completeAuth(res.token, res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'ورود ناموفق بود.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Register or Admin Setup — all 4 fields required
    const check = validateRegisterInput({ fullName, phone, username, password });
    if (Object.keys(check.errors).length > 0) {
      setFieldErrors(check.errors);
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'register') {
        const res = await api.register(check.normalized);
        notify('ثبت‌نام انجام شد و حساب شما فعال گردید.', 'success');
        await completeAuth(res.token, res.user);
      } else {
        const res = await api.claimAdmin(check.normalized);
        notify('حساب مدیر کل سامانه با موفقیت ایجاد شد.', 'success');
        await completeAuth(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'عملیات ثبت‌نام ناموفق بود.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="bg-white pb-14">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="favorites"
        backFallback="/"
        title={
          mode === 'register'
            ? 'ثبت‌نام در بام یزد'
            : mode === 'forgot'
            ? 'بازیابی رمز عبور'
            : 'ورود به حساب کاربری'
        }
        subtitle="مدیریت آگهی‌ها، نشان‌شده‌ها، بازدیدها و تورهای ۳۶۰ درجه"
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'ورود و ثبت‌نام' }]}
      />

      <div className="max-w-[1040px] mx-auto px-4 sm:px-6 pt-5 sm:pt-8">
        <div className="rounded-2xl border border-[#ECECE9] overflow-hidden grid grid-cols-1 lg:grid-cols-12 bg-white shadow-[0_14px_40px_-28px_rgba(24,24,27,0.18)]">
          {/* Desktop Editorial Visual Side */}
          <div className="hidden lg:flex lg:col-span-5 relative bg-[#18181B] min-h-[540px] flex-col justify-between p-9">
            <img
              src={HERO_IMG}
              alt="معماری مدرن یزد — املاک بام یزد"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(16,16,18,0.52) 0%, rgba(16,16,18,0.68) 55%, rgba(16,16,18,0.92) 100%)',
              }}
            />

            <div className="relative z-10">
              <BrandLogo compact variant="light" showSubtitle />
            </div>

            <div className="relative z-10 text-white space-y-5">
              <h2 className="text-[24px] font-bold leading-[1.4]">
                یک‌بار وارد شوید و همیشه به فایل‌ها و بازدیدهای خود دسترسی داشته باشید
              </h2>
              <ul className="space-y-3 text-[13px] text-white/90">
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#DFC078] shrink-0" />
                  <span>ذخیره فوری حساب بدون نیاز به تأیید اضافی</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#DFC078] shrink-0" />
                  <span>ماندگاری خودکار ورود روی دستگاه شما</span>
                </li>
                <li className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-[#DFC078] shrink-0" />
                  <span>بازیابی سریع رمز از طریق تماس یا پیامک با مشاوران</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Crisp Mobile-First Pure White Form Side */}
          <div className="lg:col-span-7 p-5 sm:p-9 flex flex-col justify-between bg-white">
            <div className="space-y-6">
              {/* Clean Segmented Tabs for Login / Register */}
              {mode !== 'forgot' ? (
                <div
                  role="tablist"
                  aria-label="انتخاب ورود یا ثبت‌نام"
                  className="grid grid-cols-2 p-1 rounded-xl bg-[#F4F4F2] border border-[#E8E8E4]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'login'}
                    onClick={() => switchMode('login')}
                    className={`h-11 rounded-lg text-[13.5px] transition-all ${
                      mode === 'login'
                        ? 'gold-gradient-bright !rounded-lg text-[#171614] font-semibold'
                        : 'text-[#52525B] hover:text-[#18181B] font-medium'
                    }`}
                  >
                    ورود
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    onClick={() => switchMode('register')}
                    className={`h-11 rounded-lg text-[13.5px] transition-all ${
                      mode === 'register'
                        ? 'gold-gradient-bright !rounded-lg text-[#171614] font-semibold'
                        : 'text-[#52525B] hover:text-[#18181B] font-medium'
                    }`}
                  >
                    ثبت‌نام
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#52525B] hover:text-[#18181B] min-h-[40px]"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>بازگشت به صفحه ورود</span>
                </button>
              )}

              {/* Heading */}
              <div className="space-y-1.5">
                <h2 className="text-[20px] sm:text-[22px] font-bold text-[#18181B]">
                  {mode === 'login' && 'خوش آمدید'}
                  {mode === 'register' && 'ایجاد حساب کاربری جدید'}
                  {mode === 'forgot' && 'فراموشی رمز عبور'}
                  {mode === 'admin_setup' && 'راه‌اندازی اولیه حساب مدیر کل'}
                  {mode === 'admin_passcode' && 'ورود مدیریت با کد دسترسی'}
                </h2>
                <p className="text-[13px] text-[#71717A] leading-7">
                  {mode === 'login' && 'نام کاربری و رمز عبور خود را وارد کنید. پس از یک‌بار ورود، حساب شما فعال می‌ماند.'}
                  {mode === 'register' && 'هر چهار مورد زیر الزامی است. پس از زدن دکمه ثبت‌نام، اطلاعات شما فوری ذخیره و وارد می‌شوید.'}
                  {mode === 'forgot' && 'برای دریافت رمز عبور موقت جدید از طریق پیامک، با یکی از مشاوران بام یزد تماس بگیرید یا درخواست ثبت کنید.'}
                  {mode === 'admin_setup' && 'هنوز مدیر کل تعریف نشده است. این فرم یک‌بارمصرف است و پس از ایجاد قفل می‌شود.'}
                  {mode === 'admin_passcode' && 'کد امنیتی مدیریت تنظیم‌شده روی سرور را وارد نمایید.'}
                </p>
              </div>

              {/* FORGOT PASSWORD — Direct Advisor Call & SMS Recovery */}
              {mode === 'forgot' ? (
                <div className="space-y-5">
                  <div className="divide-y divide-[#ECECE9] border border-[#ECECE9] rounded-2xl overflow-hidden bg-[#FAFAFA]">
                    {advisorList.map((adv) => {
                      const smsUrl = buildPasswordResetSmsUrl({
                        advisorPhone: adv.phone,
                        advisorName: adv.fullName,
                        username: forgotIdentifier,
                        userPhone: forgotPhone,
                      });
                      return (
                        <div key={adv.id} className="p-4 space-y-3">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-11 h-11 rounded-full bg-white border border-[#E4E4E0] text-[#18181B] flex items-center justify-center text-sm font-bold shrink-0">
                                {adv.fullName.slice(0, 1)}
                              </div>
                              <div className="min-w-0">
                                <div className="text-[14.5px] font-semibold text-[#18181B] truncate">
                                  {adv.fullName}
                                </div>
                                <div
                                  dir="ltr"
                                  className="text-[12.5px] text-[#71717A] tabular-nums text-right"
                                >
                                  {toPersianDigits(adv.phone)}
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2.5">
                            <a
                              href={`tel:${adv.phone}`}
                              className="btn-primary h-11 px-3 text-[13px]"
                            >
                              <Phone className="w-4 h-4 shrink-0" />
                              <span>تماس تلفنی</span>
                            </a>
                            <a
                              href={smsUrl}
                              className="btn-secondary h-11 px-3 text-[13px]"
                            >
                              <MessageSquareText className="w-4 h-4 text-[#9A7B3E] shrink-0" />
                              <span>درخواست پیامکی</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Quick Server Request Form so Advisors See It in Admin Panel */}
                  <form onSubmit={handleSubmit} className="space-y-3.5 pt-2 border-t border-[#ECECE9]">
                    <p className="text-[12.5px] font-semibold text-[#18181B]">
                      یا درخواست خود را ثبت کنید تا مشاور رمز جدید را برایتان پیامک کند:
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="forgot-user" className="block text-xs font-medium text-[#52525B] mb-1.5">
                          نام کاربری
                        </label>
                        <input
                          id="forgot-user"
                          type="text"
                          dir="ltr"
                          value={forgotIdentifier}
                          onChange={(e) => setForgotIdentifier(e.target.value)}
                          placeholder="username"
                          className="input-luxury h-12 px-3.5 text-left"
                        />
                      </div>
                      <div>
                        <label htmlFor="forgot-phone" className="block text-xs font-medium text-[#52525B] mb-1.5">
                          شماره موبایل ثبت‌شده
                        </label>
                        <input
                          id="forgot-phone"
                          type="tel"
                          dir="ltr"
                          inputMode="tel"
                          value={forgotPhone}
                          onChange={(e) => setForgotPhone(e.target.value)}
                          placeholder="09131234567"
                          className="input-luxury h-12 px-3.5 text-left tabular-nums"
                        />
                      </div>
                    </div>

                    {forgotSent && (
                      <div className="rounded-xl bg-[#F2F8F4] border border-[#CBE4D3] text-[#1E5635] px-4 py-3 text-xs leading-6 flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{forgotSent}</span>
                      </div>
                    )}

                    {error && (
                      <div
                        role="alert"
                        className="text-xs text-[#9E2A2B] bg-[#FCEAEA] border border-[#F5C2C2] rounded-xl px-4 py-3"
                      >
                        {error}
                      </div>
                    )}

                    <button type="submit" disabled={submitting} className="btn-secondary w-full h-12 text-[13.5px]">
                      {submitting ? 'در حال ثبت درخواست...' : 'ثبت درخواست ارسال رمز جدید'}
                    </button>
                  </form>
                </div>
              ) : (
                /* LOGIN / REGISTER / ADMIN FORM */
                <form
                  method="post"
                  autoComplete="on"
                  onSubmit={handleSubmit}
                  noValidate
                  className="space-y-4"
                >
                  {mode === 'admin_passcode' ? (
                    <div>
                      <label htmlFor="auth-passcode" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                        کد دسترسی مدیریت سرور <span className="text-[#B94A48]">*</span>
                      </label>
                      <div className="relative">
                        <KeyRound className="w-4 h-4 text-[#71717A] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-passcode"
                          name="passcode"
                          type="password"
                          autoComplete="current-password"
                          value={passcode}
                          onChange={(e) => {
                            setPasscode(e.target.value);
                            setFieldErrors((p) => ({ ...p, passcode: '' }));
                          }}
                          className="input-luxury h-12 pr-10 pl-3.5"
                        />
                      </div>
                      {fieldErrors.passcode && (
                        <p className="text-xs text-[#9E2A2B] mt-1.5">{fieldErrors.passcode}</p>
                      )}
                    </div>
                  ) : (
                    <>
                      {(mode === 'register' || mode === 'admin_setup') && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label htmlFor="auth-name" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                              نام و نام خانوادگی <span className="text-[#B94A48]">*</span>
                            </label>
                            <div className="relative">
                              <User className="w-4 h-4 text-[#71717A] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                id="auth-name"
                                name="name"
                                type="text"
                                required
                                autoComplete="name"
                                value={fullName}
                                onChange={(e) => {
                                  setFullName(e.target.value);
                                  setFieldErrors((p) => ({ ...p, fullName: '' }));
                                }}
                                placeholder="مثال: علی حسینی"
                                className="input-luxury h-12 pr-10 pl-3.5"
                              />
                            </div>
                            {fieldErrors.fullName && (
                              <p className="text-xs text-[#9E2A2B] mt-1.5">{fieldErrors.fullName}</p>
                            )}
                          </div>

                          <div>
                            <label htmlFor="auth-phone" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                              شماره موبایل <span className="text-[#B94A48]">*</span>
                            </label>
                            <div className="relative">
                              <Phone className="w-4 h-4 text-[#71717A] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                              <input
                                id="auth-phone"
                                name="tel"
                                type="tel"
                                dir="ltr"
                                inputMode="tel"
                                required
                                autoComplete="tel"
                                value={phone}
                                onChange={(e) => {
                                  setPhone(e.target.value);
                                  setFieldErrors((p) => ({ ...p, phone: '' }));
                                }}
                                placeholder="09131234567"
                                className="input-luxury h-12 pr-10 pl-3.5 text-left tabular-nums"
                              />
                            </div>
                            {fieldErrors.phone && (
                              <p className="text-xs text-[#9E2A2B] mt-1.5">{fieldErrors.phone}</p>
                            )}
                          </div>
                        </div>
                      )}

                      <div>
                        <label htmlFor="auth-username" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                          نام کاربری <span className="text-[#B94A48]">*</span>
                        </label>
                        <div className="relative">
                          <AtSign className="w-4 h-4 text-[#71717A] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-username"
                            name="username"
                            type="text"
                            dir="ltr"
                            required
                            autoCapitalize="none"
                            autoCorrect="off"
                            autoComplete="username"
                            value={username}
                            onChange={(e) => {
                              setUsername(e.target.value);
                              setFieldErrors((p) => ({ ...p, username: '' }));
                            }}
                            onBlur={() => {
                              if (username.trim()) setUsername(normalizeUsername(username));
                            }}
                            placeholder={mode === 'login' ? 'username' : 'ali_yazd'}
                            className="input-luxury h-12 pr-10 pl-3.5 text-left"
                          />
                        </div>
                        {mode === 'register' && !fieldErrors.username && (
                          <p className="text-[11px] text-[#71717A] mt-1">
                            حداقل ۳ کاراکتر انگلیسی، عدد، نقطه یا زیرخط (بدون فاصله)
                          </p>
                        )}
                        {fieldErrors.username && (
                          <p className="text-xs text-[#9E2A2B] mt-1.5">{fieldErrors.username}</p>
                        )}
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1.5">
                          <label htmlFor="auth-pass" className="text-xs font-semibold text-[#3F3F46]">
                            رمز عبور <span className="text-[#B94A48]">*</span>
                            {mode !== 'login' && (
                              <span className="text-[#71717A] font-normal mr-1">(حداقل ۸ کاراکتر)</span>
                            )}
                          </label>
                          {mode === 'login' && (
                            <button
                              type="button"
                              onClick={() => switchMode('forgot')}
                              className="text-xs font-semibold text-[#8C6A22] hover:underline py-1"
                            >
                              فراموشی رمز عبور؟
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <Lock className="w-4 h-4 text-[#71717A] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-pass"
                            name="password"
                            type={showPass ? 'text' : 'password'}
                            dir="ltr"
                            required
                            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                            value={password}
                            onChange={(e) => {
                              setPassword(e.target.value);
                              setFieldErrors((p) => ({ ...p, password: '' }));
                            }}
                            placeholder="••••••••"
                            className="input-luxury h-12 pr-10 pl-12 text-left"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass((v) => !v)}
                            aria-label={showPass ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                            className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center text-[#71717A] hover:text-[#18181B]"
                          >
                            {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                        {fieldErrors.password && (
                          <p className="text-xs text-[#9E2A2B] mt-1.5">{fieldErrors.password}</p>
                        )}

                        {mode !== 'login' && password.length > 0 && (
                          <div className="mt-2.5 space-y-1">
                            <div className="grid grid-cols-3 gap-1.5">
                              {[1, 2, 3].map((step) => (
                                <span
                                  key={step}
                                  className={`h-1 rounded-full transition-colors ${
                                    pwStrength.score >= step ? pwStrength.color : 'bg-[#ECECE9]'
                                  }`}
                                />
                              ))}
                            </div>
                            <span className="block text-[11px] text-[#71717A]">
                              قدرت رمز: {pwStrength.label}
                            </span>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {error && (
                    <div
                      role="alert"
                      className="text-xs text-[#9E2A2B] bg-[#FCEAEA] border border-[#F5C2C2] rounded-xl px-4 py-3 leading-6"
                    >
                      {error}
                    </div>
                  )}

                  <button type="submit" disabled={submitting} className="btn-primary w-full h-12 text-[14px]">
                    {submitting
                      ? 'در حال بررسی...'
                      : mode === 'login'
                      ? 'ورود'
                      : mode === 'register'
                      ? 'ثبت‌نام و ورود'
                      : mode === 'admin_setup'
                      ? 'ایجاد حساب مدیر کل'
                      : 'ورود به پنل مدیریت'}
                  </button>

                  {(mode === 'login' || mode === 'register') && (
                    <p className="text-[11.5px] text-[#71717A] text-center leading-6 pt-1">
                      {mode === 'login'
                        ? 'مرورگر گوشی می‌تواند نام کاربری و رمز عبور را ذخیره کند تا فقط دکمه ورود را بزنید.'
                        : 'با یک‌بار ثبت‌نام، اطلاعات شما ذخیره شده و همیشه وارد حساب خواهید ماند.'}
                    </p>
                  )}
                </form>
              )}
            </div>

            {/* Subtle First-Run Admin Claim or Server Passcode Entry */}
            {(adminSetupRequired || adminPasscodeEnabled) && mode !== 'forgot' && (
              <div className="mt-6 pt-4 border-t border-[#ECECE9] flex flex-wrap items-center justify-between gap-2 text-xs">
                {adminSetupRequired && mode !== 'admin_setup' && (
                  <button
                    type="button"
                    onClick={() => switchMode('admin_setup')}
                    className="inline-flex items-center gap-1.5 font-medium text-[#52525B] hover:text-[#18181B]"
                  >
                    <ShieldCheck className="w-4 h-4 text-[#9A7B3E]" />
                    <span>راه‌اندازی اولیه حساب مدیریت</span>
                  </button>
                )}
                {adminPasscodeEnabled && mode !== 'admin_passcode' && (
                  <button
                    type="button"
                    onClick={() => switchMode('admin_passcode')}
                    className="inline-flex items-center gap-1.5 font-medium text-[#52525B] hover:text-[#18181B]"
                  >
                    <KeyRound className="w-4 h-4 text-[#9A7B3E]" />
                    <span>ورود مدیر با کد دسترسی</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
