import { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  User,
} from 'lucide-react';
import { api } from '../api/client';
import { BrandLogo } from '../components/BrandLogo';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import { normalizeDigitsToAscii } from '../utils/propertyLogic';

const HERO_IMG = '/src/assets/images/hero_yazd_villa_1796828166951.jpg';

type AuthMode = 'login' | 'register' | 'admin_setup' | 'admin_passcode';

function evaluatePasswordStrength(pw: string): { score: number; label: string; color: string } {
  if (!pw) return { score: 0, label: '', color: '' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;
  if (score <= 1) return { score: 1, label: 'ضعیف (حداقل ۸ کاراکتر)', color: 'bg-[#B95B4A]' };
  if (score === 2) return { score: 2, label: 'متوسط', color: 'bg-[#C29E56]' };
  return { score: 3, label: 'قوی و ایمن', color: 'bg-[#3D7A56]' };
}

export function AuthPage() {
  const {
    navigate,
    setSession,
    adminSetupRequired,
    adminPasscodeEnabled,
    refreshBootstrap,
    notify,
    intendedPath,
    setIntendedPath,
  } = useApp();

  const [mode, setMode] = useState<AuthMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [forgotNotice, setForgotNotice] = useState(false);

  const pwStrength = evaluatePasswordStrength(password);

  const completeAuth = async (token: string, user: Parameters<typeof setSession>[1]) => {
    setSession(token, user);
    await refreshBootstrap();
    const target =
      intendedPath ||
      (user && ['super_admin', 'listing_manager', 'advisor'].includes(user.role)
        ? '/admin'
        : '/dashboard');
    setIntendedPath(null);
    navigate(target);
  };

  const validateClient = (): boolean => {
    const next: Record<string, string> = {};
    if (mode === 'admin_passcode') {
      if (!passcode.trim()) next.passcode = 'کد دسترسی مدیریت را وارد کنید.';
    } else {
      if ((mode === 'register' || mode === 'admin_setup') && fullName.trim().length < 3) {
        next.fullName = 'نام و نام خانوادگی باید حداقل ۳ کاراکتر باشد.';
      }
      if ((mode === 'register' || mode === 'admin_setup') && phone.trim()) {
        const clean = normalizeDigitsToAscii(phone).replace(/[\s-]/g, '');
        if (!/^09\d{9}$/.test(clean)) {
          next.phone = 'شماره موبایل معتبر ایران (مانند 09131234567) وارد کنید.';
        }
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        next.email = 'نشانی ایمیل معتبر وارد کنید.';
      }
      if (mode === 'login' ? password.length < 1 : password.length < 8) {
        next.password =
          mode === 'login' ? 'رمز عبور را وارد کنید.' : 'رمز عبور باید حداقل ۸ کاراکتر باشد.';
      }
    }
    setFieldErrors(next);
    return Object.keys(next).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!validateClient()) return;

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await api.login({ email, password });
        notify(`خوش آمدید، ${res.user.fullName}`, 'success');
        await completeAuth(res.token, res.user);
      } else if (mode === 'register') {
        const res = await api.register({ fullName, email, password, phone });
        notify('حساب کاربری شما با موفقیت ایجاد شد.', 'success');
        await completeAuth(res.token, res.user);
      } else if (mode === 'admin_setup') {
        const res = await api.claimAdmin({ fullName, email, password, phone });
        notify('حساب مدیر کل سامانه با موفقیت راه‌اندازی شد.', 'success');
        await completeAuth(res.token, res.user);
      } else if (mode === 'admin_passcode') {
        const res = await api.loginAdminPasscode(passcode);
        notify('ورود مدیریت تأیید شد.', 'success');
        await completeAuth(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'عملیات احراز هویت ناموفق بود.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="pb-12">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="favorites"
        backFallback="/"
        title={mode === 'register' ? 'ایجاد حساب کاربری' : 'حساب کاربری بام یزد'}
        subtitle="مدیریت آگهی‌ها، علاقه‌مندی‌ها، بازدیدها و تورهای سه‌بعدی شما"
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'ورود و ثبت‌نام' }]}
      />

      <div className="max-w-[1060px] mx-auto px-4 sm:px-6 -mt-4 relative z-10">
        <div className="card-luxury overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[560px]">
          {/* Warm Yazd Sunset Brand Side */}
          <div className="lg:col-span-5 relative bg-[#241A12] min-h-[180px] lg:min-h-full flex flex-col justify-between p-6 sm:p-8">
            <img
              src={HERO_IMG}
              alt="معماری مدرن یزد — املاک بام یزد"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div
              className="absolute inset-0"
              style={{
                background:
                  'linear-gradient(180deg, rgba(24,35,54,0.68) 0%, rgba(44,33,24,0.82) 60%, rgba(36,26,18,0.95) 100%)',
              }}
            />

            <div className="relative z-10 inline-flex items-center gap-2 text-xs font-bold text-[#F5C74F]">
              <span className="w-5 h-[2px] bg-[#F4C43F] rounded-full" aria-hidden="true" />
              <span>سامانه اختصاصی املاک بام یزد</span>
            </div>

            <div className="relative z-10 text-white space-y-4">
              <h2 className="text-xl sm:text-2xl font-extrabold leading-snug">
                مدیریت یکپارچه فایل‌ها، علاقه‌مندی‌ها و درخواست‌های بازدید
              </h2>
              <ul className="hidden lg:space-y-2.5 lg:block text-xs text-[#EFE2D2]">
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#F4C43F] shrink-0" />
                  <span>پیگیری لحظه‌ای وضعیت تایید و انتشار آگهی‌های شما</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#F4C43F] shrink-0" />
                  <span>ذخیره جستجوهای تخصصی و مقایسه هم‌زمان تا ۳ ملک</span>
                </li>
                <li className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#F4C43F] shrink-0" />
                  <span>حفظ کامل محرمانگی شماره تماس و مدارک مالکین</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Porcelain Form Side */}
          <div className="lg:col-span-7 p-6 sm:p-9 flex flex-col justify-between bg-[#FCF8F3]">
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <BrandLogo compact variant="dark" />

                <div
                  role="tablist"
                  aria-label="حالت ورود یا ثبت‌نام"
                  className="flex items-center p-1 rounded-full bg-[#EFE4D6] border border-[#E5D6C3] text-xs font-bold"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'login'}
                    onClick={() => {
                      setMode('login');
                      setError(null);
                      setFieldErrors({});
                    }}
                    className={`h-9 px-5 rounded-full transition-all ${
                      mode === 'login'
                        ? 'gold-gradient-bright text-[#2A1D0D] font-extrabold'
                        : 'text-[#6E5C4C] hover:text-[#2C2118]'
                    }`}
                  >
                    ورود
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'register'}
                    onClick={() => {
                      setMode('register');
                      setError(null);
                      setFieldErrors({});
                    }}
                    className={`h-9 px-5 rounded-full transition-all ${
                      mode === 'register'
                        ? 'gold-gradient-bright text-[#2A1D0D] font-extrabold'
                        : 'text-[#6E5C4C] hover:text-[#2C2118]'
                    }`}
                  >
                    ثبت‌نام
                  </button>
                </div>
              </div>

            <div>
              <h2 className="text-xl font-bold text-[#232428]">
                {mode === 'login' && 'ورود به حساب کاربری'}
                {mode === 'register' && 'ایجاد حساب کاربری جدید'}
                {mode === 'admin_setup' && 'راه‌اندازی اولیه حساب مدیر کل'}
                {mode === 'admin_passcode' && 'ورود مدیریت با کد دسترسی'}
              </h2>
              <p className="text-xs text-[#625F5B] mt-1 leading-6">
                {mode === 'admin_setup'
                  ? 'هنوز مدیر کل تعریف نشده است. این فرم یک‌بارمصرف است و پس از ایجاد حساب قفل می‌شود.'
                  : mode === 'register'
                  ? 'با ایجاد حساب می‌توانید آگهی‌ها، بازدیدها و جستجوهای خود را مدیریت کنید.'
                  : 'ایمیل و رمز عبور خود را وارد نمایید.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              {mode === 'admin_passcode' ? (
                <div>
                  <label htmlFor="auth-passcode" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                    کد دسترسی مدیریت سرور *
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-[#847F79] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-passcode"
                      type="password"
                      value={passcode}
                      onChange={(e) => {
                        setPasscode(e.target.value);
                        setFieldErrors((p) => ({ ...p, passcode: '' }));
                      }}
                      className="input-luxury h-11 pr-10 pl-3.5"
                    />
                  </div>
                  {fieldErrors.passcode && (
                    <p className="text-xs text-[#9E2A2B] mt-1">{fieldErrors.passcode}</p>
                  )}
                </div>
              ) : (
                <>
                  {(mode === 'register' || mode === 'admin_setup') && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label htmlFor="auth-name" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                          نام و نام خانوادگی *
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-[#847F79] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-name"
                            type="text"
                            value={fullName}
                            onChange={(e) => {
                              setFullName(e.target.value);
                              setFieldErrors((p) => ({ ...p, fullName: '' }));
                            }}
                            placeholder="مثال: علی حسینی"
                            className="input-luxury h-11 pr-10 pl-3.5"
                          />
                        </div>
                        {fieldErrors.fullName && (
                          <p className="text-xs text-[#9E2A2B] mt-1">{fieldErrors.fullName}</p>
                        )}
                      </div>

                      <div>
                        <label htmlFor="auth-phone" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                          شماره موبایل (اختیاری)
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-[#847F79] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-phone"
                            type="tel"
                            dir="ltr"
                            value={phone}
                            onChange={(e) => {
                              setPhone(e.target.value);
                              setFieldErrors((p) => ({ ...p, phone: '' }));
                            }}
                            placeholder="09131234567"
                            className="input-luxury h-11 pr-10 pl-3.5 text-left tabular-nums"
                          />
                        </div>
                        {fieldErrors.phone && (
                          <p className="text-xs text-[#9E2A2B] mt-1">{fieldErrors.phone}</p>
                        )}
                      </div>
                    </div>
                  )}

                  <div>
                    <label htmlFor="auth-email" className="block text-xs font-semibold text-[#54524E] mb-1.5">
                      نشانی ایمیل *
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-[#847F79] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-email"
                        type="email"
                        dir="ltr"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          setFieldErrors((p) => ({ ...p, email: '' }));
                        }}
                        placeholder="name@example.com"
                        className="input-luxury h-11 pr-10 pl-3.5 text-left"
                      />
                    </div>
                    {fieldErrors.email && (
                      <p className="text-xs text-[#9E2A2B] mt-1">{fieldErrors.email}</p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="auth-pass" className="text-xs font-semibold text-[#54524E]">
                        رمز عبور * {mode !== 'login' ? '(حداقل ۸ کاراکتر)' : ''}
                      </label>
                      {mode === 'login' && (
                        <button
                          type="button"
                          onClick={() => setForgotNotice((v) => !v)}
                          className="text-xs font-medium text-[#8A6D32] hover:underline"
                        >
                          فراموشی رمز عبور؟
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#847F79] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="auth-pass"
                        type={showPass ? 'text' : 'password'}
                        dir="ltr"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setFieldErrors((p) => ({ ...p, password: '' }));
                        }}
                        placeholder="••••••••"
                        className="input-luxury h-11 pr-10 pl-11 text-left"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? 'مخفی کردن رمز عبور' : 'نمایش رمز عبور'}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-[#75716B] hover:text-[#232428] p-1"
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {fieldErrors.password && (
                      <p className="text-xs text-[#9E2A2B] mt-1">{fieldErrors.password}</p>
                    )}

                    {/* Password strength indicator on register/setup */}
                    {mode !== 'login' && password.length > 0 && (
                      <div className="mt-2 space-y-1">
                        <div className="grid grid-cols-3 gap-1.5">
                          {[1, 2, 3].map((step) => (
                            <span
                              key={step}
                              className={`h-1 rounded-full transition-colors ${
                                pwStrength.score >= step ? pwStrength.color : 'bg-[#E2D9CC]'
                              }`}
                            />
                          ))}
                        </div>
                        <span className="block text-[11px] text-[#625F5B]">
                          امنیت رمز: {pwStrength.label}
                        </span>
                      </div>
                    )}
                  </div>
                </>
              )}

              {forgotNotice && mode === 'login' && (
                <div className="text-xs text-[#54524E] bg-[#EFE8DE] border border-[#DDD3C7] rounded-xl p-3 leading-6">
                  برای بازیابی رمز عبور، لطفاً با مدیریت املاک بام یزد در بخش تماس با ما ارتباط بگیرید.
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="text-xs text-[#9E2A2B] bg-[#FCEAEA] border border-[#F5C2C2] rounded-xl px-3.5 py-2.5"
                >
                  {error}
                </div>
              )}

              <button type="submit" disabled={submitting} className="btn-primary w-full h-12 text-sm">
                {submitting
                  ? 'در حال بررسی...'
                  : mode === 'login'
                  ? 'ورود به حساب'
                  : mode === 'register'
                  ? 'ایجاد حساب و ورود'
                  : mode === 'admin_setup'
                  ? 'ایجاد حساب مدیر کل'
                  : 'ورود به پنل مدیریت'}
              </button>
            </form>
          </div>

          {/* Secure First-Run Admin Claim or Server Passcode Entry */}
          {(adminSetupRequired || adminPasscodeEnabled) && (
            <div className="mt-6 pt-4 border-t border-[#E8DED2] flex flex-wrap items-center justify-between gap-2 text-xs">
              {adminSetupRequired && mode !== 'admin_setup' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('admin_setup');
                    setError(null);
                    setFieldErrors({});
                  }}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#54524E] hover:text-[#232428]"
                >
                  <ShieldCheck className="w-4 h-4 text-[#B48F46]" />
                  <span>راه‌اندازی اولیه حساب مدیریت سامانه</span>
                </button>
              )}
              {adminPasscodeEnabled && mode !== 'admin_passcode' && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('admin_passcode');
                    setError(null);
                    setFieldErrors({});
                  }}
                  className="inline-flex items-center gap-1.5 font-semibold text-[#54524E] hover:text-[#232428]"
                >
                  <KeyRound className="w-4 h-4 text-[#B48F46]" />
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
