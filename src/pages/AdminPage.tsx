import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  Download,
  Eye,
  FileText,
  KeyRound,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  Shield,
  Star,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { api, type AdminOverviewResponse } from '../api/client';
import { BrandLogo } from '../components/BrandLogo';
import { EmptyState } from '../components/ToastHost';
import { useApp } from '../context/AppContext';
import type { PropertyRecord, PropertyStatus, UserRole, ViewingStatus } from '../types';
import { buildAdminTempPasswordSmsUrl } from '../utils/authLogic';
import {
  DEAL_TYPE_LABELS,
  PROPERTY_STATUS_LABELS,
  PROPERTY_TYPE_LABELS,
  VIEWING_STATUS_LABELS,
  formatPropertyPrimaryPrice,
  toPersianDigits,
} from '../utils/propertyLogic';

const VirtualTourBuilderSection = lazy(() =>
  import('../tour360/VirtualTourBuilderSection').then((m) => ({
    default: m.VirtualTourBuilderSection,
  }))
);

type AdminTab =
  | 'dashboard'
  | 'pending'
  | 'properties'
  | 'virtual_tours'
  | 'owners'
  | 'viewings'
  | 'advisors'
  | 'content'
  | 'reports'
  | 'users'
  | 'audit';

const ROLE_LABELS: Record<UserRole, string> = {
  super_admin: 'مدیر کل',
  listing_manager: 'مدیر آگهی‌ها',
  advisor: 'مشاور',
  customer: 'کاربر عادی',
};

const TAB_TITLES: Record<AdminTab, string> = {
  dashboard: 'نمای کلی مدیریت',
  pending: 'صف بررسی و تأیید آگهی‌ها',
  properties: 'مدیریت کامل املاک',
  virtual_tours: 'ساخت بازدید مجازی ۳۶۰°',
  owners: 'پرونده محرمانه مالکین',
  viewings: 'درخواست‌های بازدید و پیام‌ها',
  advisors: 'مشاوران مجموعه',
  content: 'محتوا و محله‌های یزد',
  reports: 'گزارش‌های عملیاتی و خروجی',
  users: 'کاربران و سطح دسترسی',
  audit: 'گزارش ممیزی عملیات حساس',
};

const STATUS_DOT: Record<PropertyStatus, string> = {
  published: 'bg-[#2B6B45]',
  approved: 'bg-[#2B6B45]',
  pending_review: 'bg-[#C29E56]',
  needs_revision: 'bg-[#B45309]',
  draft: 'bg-[#847F79]',
  inactive: 'bg-[#847F79]',
  archived: 'bg-[#847F79]',
};

const VIEWING_DOT: Record<ViewingStatus, string> = {
  pending: 'bg-[#C29E56]',
  confirmed: 'bg-[#2B6B45]',
  reschedule_needed: 'bg-[#B45309]',
  completed: 'bg-[#2F3035]',
  cancelled: 'bg-[#9E2A2B]',
};

export function AdminPage() {
  const {
    user,
    navigate,
    logout,
    adminSetupRequired,
    adminPasscodeEnabled,
    setSession,
    refreshBootstrap,
    refreshProperties,
    openAdvisorModal,
    notify,
  } = useApp();

  const [tab, setTab] = useState<AdminTab>('dashboard');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [data, setData] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [reviewProp, setReviewProp] = useState<PropertyRecord | null>(null);
  const [selectedTourPropId, setSelectedTourPropId] = useState<string>('');
  const [revisionNote, setRevisionNote] = useState('');

  // First-run claim form state
  const [claimName, setClaimName] = useState('');
  const [claimUsername, setClaimUsername] = useState('');
  const [claimEmail, setClaimEmail] = useState('');
  const [claimPhone, setClaimPhone] = useState('');
  const [claimPass, setClaimPass] = useState('');
  const [passcodeInput, setPasscodeInput] = useState('');
  const [gateError, setGateError] = useState<string | null>(null);
  const [gateSubmitting, setGateSubmitting] = useState(false);

  // One-time temporary password reset state (for super_admin SMS handoff)
  const [resettingUserId, setResettingUserId] = useState<string | null>(null);
  const [resetResult, setResetResult] = useState<{
    userId: string;
    fullName: string;
    username?: string;
    phone: string;
    tempPassword: string;
  } | null>(null);

  // Add neighborhood state
  const [newNbName, setNewNbName] = useState('');
  const [newNbDistrict, setNewNbDistrict] = useState('منطقه ۱ یزد');

  const isStaff = Boolean(
    user && ['super_admin', 'listing_manager', 'advisor'].includes(user.role)
  );

  const loadOverview = useCallback(async () => {
    if (!isStaff) return;
    setLoading(true);
    try {
      const res = await api.getAdminOverview();
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت داده‌های پنل مدیریت.', 'error');
    } finally {
      setLoading(false);
    }
  }, [isStaff, notify]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!reviewProp) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReviewProp(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [reviewProp]);

  // First-Run Setup or Auth Gate
  if (!isStaff) {
    const handleClaim = async (e: React.FormEvent) => {
      e.preventDefault();
      setGateError(null);
      if (claimPass.length < 8) {
        setGateError('رمز عبور مدیریت باید حداقل ۸ کاراکتر باشد.');
        return;
      }
      setGateSubmitting(true);
      try {
        const res = await api.claimAdmin({
          fullName: claimName.trim(),
          username: claimUsername.trim(),
          email: claimEmail.trim() || undefined,
          password: claimPass,
          phone: claimPhone.trim(),
        });
        setSession(res.token, res.user);
        await refreshBootstrap();
        notify('حساب مدیر کل سامانه با موفقیت ایجاد شد.', 'success');
      } catch (err) {
        setGateError(err instanceof Error ? err.message : 'خطا در راه‌اندازی مدیریت.');
      } finally {
        setGateSubmitting(false);
      }
    };

    const handlePasscodeLogin = async (e: React.FormEvent) => {
      e.preventDefault();
      setGateError(null);
      setGateSubmitting(true);
      try {
        const res = await api.loginAdminPasscode(passcodeInput);
        setSession(res.token, res.user);
        await refreshBootstrap();
        notify('ورود مدیریت تأیید شد.', 'success');
      } catch (err) {
        setGateError(err instanceof Error ? err.message : 'کد مدیریت نادرست است.');
      } finally {
        setGateSubmitting(false);
      }
    };

    return (
      <div className="min-h-screen bg-[#F7F7F5] flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-[460px] card-luxury overflow-hidden shadow-[0_20px_50px_-28px_rgba(24,24,27,0.2)]">
          <div className="bg-white text-[#18181B] px-5 sm:px-6 py-4 sm:py-5 flex items-center justify-between border-b border-[#ECECE9]">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl gold-gradient-bright flex items-center justify-center text-[#171614]">
                <Shield className="w-4.5 h-4.5" />
              </div>
              <div>
                <div className="text-sm font-bold text-[#18181B]">پنل مدیریت بام یزد</div>
                <div className="text-[11px] text-[#7D622D] font-medium">دسترسی اختصاصی مدیریت و مشاوران</div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="btn-secondary h-9 px-3.5 text-xs"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span>سایت</span>
            </button>
          </div>

          <div className="p-5 sm:p-7 space-y-5">
            {adminSetupRequired ? (
              <form onSubmit={handleClaim} className="space-y-4">
                <div>
                  <h1 className="text-lg font-bold text-[#232428]">راه‌اندازی اولیه مدیر کل</h1>
                  <p className="text-xs text-[#625F5B] mt-1 leading-6">
                    هنوز مدیر کلی برای سامانه تعریف نشده است. اطلاعات مدیر اول را ثبت کنید تا این بخش به‌صورت امن قفل شود.
                  </p>
                </div>

                <div>
                  <label htmlFor="adm-name" className="block text-xs font-semibold text-[#48494E] mb-1.5">
                    نام و نام خانوادگی *
                  </label>
                  <input
                    id="adm-name"
                    type="text"
                    required
                    value={claimName}
                    onChange={(e) => setClaimName(e.target.value)}
                    placeholder="مثال: عرشیا رضایی"
                    className="input-luxury h-11 px-3.5 text-sm"
                  />
                </div>

                <div>
                  <label htmlFor="adm-username" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                    نام کاربری مدیریت *
                  </label>
                  <input
                    id="adm-username"
                    type="text"
                    dir="ltr"
                    required
                    autoComplete="username"
                    value={claimUsername}
                    onChange={(e) => setClaimUsername(e.target.value)}
                    placeholder="admin"
                    className="input-luxury h-12 sm:h-11 px-3.5 text-sm text-left"
                  />
                </div>

                <div>
                  <label htmlFor="adm-email" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                    ایمیل مدیریت (اختیاری)
                  </label>
                  <input
                    id="adm-email"
                    type="email"
                    dir="ltr"
                    value={claimEmail}
                    onChange={(e) => setClaimEmail(e.target.value)}
                    placeholder="admin@bamyazd.ir"
                    className="input-luxury h-12 sm:h-11 px-3.5 text-sm text-left"
                  />
                </div>

                <div>
                  <label htmlFor="adm-phone" className="block text-xs font-semibold text-[#3F3F46] mb-1.5">
                    شماره موبایل (اختیاری)
                  </label>
                  <input
                    id="adm-phone"
                    type="tel"
                    dir="ltr"
                    value={claimPhone}
                    onChange={(e) => setClaimPhone(e.target.value)}
                    placeholder="0913..."
                    className="input-luxury h-11 px-3.5 text-sm text-left tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="adm-pass" className="block text-xs font-semibold text-[#48494E] mb-1.5">
                    رمز عبور مدیریت (حداقل ۸ کاراکتر) *
                  </label>
                  <input
                    id="adm-pass"
                    type="password"
                    dir="ltr"
                    required
                    minLength={8}
                    value={claimPass}
                    onChange={(e) => setClaimPass(e.target.value)}
                    className="input-luxury h-11 px-3.5 text-sm text-left"
                  />
                </div>

                {gateError && (
                  <div
                    role="alert"
                    className="text-xs text-[#9E2A2B] bg-[#FCEAEA] border border-[#F2C6C6] p-3 rounded-xl"
                  >
                    {gateError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={gateSubmitting}
                  className="btn-primary w-full h-11 text-sm"
                >
                  {gateSubmitting ? 'در حال ایجاد حساب...' : 'ایجاد حساب مدیر کل و ورود'}
                </button>
              </form>
            ) : adminPasscodeEnabled ? (
              <form onSubmit={handlePasscodeLogin} className="space-y-4">
                <div>
                  <h1 className="text-lg font-bold text-[#232428]">ورود با کد مدیریت سرور</h1>
                  <p className="text-xs text-[#625F5B] mt-1">
                    کد امنیتی مدیریت تنظیم‌شده روی سرور را وارد کنید.
                  </p>
                </div>
                <div>
                  <label htmlFor="adm-code" className="block text-xs font-semibold text-[#48494E] mb-1.5">
                    کد مدیریت
                  </label>
                  <input
                    id="adm-code"
                    type="password"
                    dir="ltr"
                    required
                    value={passcodeInput}
                    onChange={(e) => setPasscodeInput(e.target.value)}
                    className="input-luxury h-11 px-3.5 text-sm text-left"
                  />
                </div>
                {gateError && (
                  <div
                    role="alert"
                    className="text-xs text-[#9E2A2B] bg-[#FCEAEA] border border-[#F2C6C6] p-3 rounded-xl"
                  >
                    {gateError}
                  </div>
                )}
                <button
                  type="submit"
                  disabled={gateSubmitting}
                  className="btn-primary w-full h-11 text-sm"
                >
                  {gateSubmitting ? 'در حال بررسی...' : 'ورود به پنل مدیریت'}
                </button>
              </form>
            ) : (
              <div className="space-y-4 text-center py-4">
                <div className="w-12 h-12 rounded-2xl bg-[#F4F4F2] border border-[#E5E5E0] flex items-center justify-center mx-auto">
                  <Shield className="w-6 h-6 text-[#9A7B3E]" />
                </div>
                <div className="space-y-1.5">
                  <h1 className="text-lg font-bold text-[#18181B]">
                    دسترسی محدود به مدیریت و مشاوران
                  </h1>
                  <p className="text-xs text-[#71717A] leading-6">
                    برای دسترسی به پیشخوان مدیریت املاک بام یزد، با حساب کاربری دارای نقش مدیریت یا مشاور وارد شوید.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => navigate('/auth')}
                    className="btn-primary h-11 px-6 text-sm w-full sm:w-auto"
                  >
                    ورود به حساب مدیریت
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/')}
                    className="btn-secondary h-11 px-5 text-sm w-full sm:w-auto"
                  >
                    صفحه اصلی
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const updateProperty = async (id: string, payload: Record<string, unknown>, msg: string) => {
    try {
      await api.adminUpdateProperty(id, payload);
      notify(msg, 'success');
      await Promise.all([loadOverview(), refreshProperties()]);
      setReviewProp(null);
      setRevisionNote('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'به‌روزرسانی ناموفق بود.', 'error');
    }
  };

  const deleteProperty = async (id: string) => {
    try {
      await api.adminDeleteProperty(id);
      notify('ملک به‌صورت دائمی حذف شد.', 'info');
      if (reviewProp?.id === id) setReviewProp(null);
      await Promise.all([loadOverview(), refreshProperties()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'حذف ناموفق بود.', 'error');
    }
  };

  const updateViewing = async (id: string, payload: Record<string, unknown>) => {
    try {
      await api.adminUpdateViewing(id, payload);
      notify('وضعیت درخواست بازدید به‌روزرسانی شد.', 'success');
      loadOverview();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'به‌روزرسانی ناموفق بود.', 'error');
    }
  };

  const handleDownloadCsv = async () => {
    try {
      const blob = await api.downloadAdminCsv();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'bamyazd-properties.csv';
      a.click();
      URL.revokeObjectURL(url);
      notify('فایل CSV املاک آماده دانلود شد.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خروجی CSV ناموفق بود.', 'error');
    }
  };

  const handleAddNeighborhood = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNbName.trim()) return;
    try {
      await api.adminAddNeighborhood({ name: newNbName.trim(), district: newNbDistrict.trim() });
      setNewNbName('');
      notify('محله جدید اضافه شد.', 'success');
      await Promise.all([loadOverview(), refreshBootstrap()]);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'افزودن محله ناموفق بود.', 'error');
    }
  };

  const filteredProps = (data?.properties || []).filter((p) => {
    if (statusFilter && p.status !== statusFilter) return false;
    if (searchTerm.trim()) {
      const q = searchTerm.trim().toLowerCase();
      return (
        p.title.toLowerCase().includes(q) ||
        p.neighborhood.toLowerCase().includes(q) ||
        p.trackingCode.toLowerCase().includes(q) ||
        p.ownerName.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const pendingProps = (data?.properties || []).filter(
    (p) => p.status === 'pending_review' || p.status === 'needs_revision'
  );

  const navItems: { id: AdminTab; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
    { id: 'dashboard', label: 'داشبورد', icon: LayoutDashboard },
    { id: 'pending', label: 'صف بررسی', icon: Clock, count: data?.stats.pendingReview },
    { id: 'properties', label: 'مدیریت املاک', icon: Building2, count: data?.properties.length },
    { id: 'virtual_tours', label: 'ساخت بازدید مجازی', icon: Compass },
    { id: 'owners', label: 'پرونده مالکین', icon: Users },
    { id: 'viewings', label: 'درخواست بازدید', icon: CalendarCheck, count: data?.stats.newViewings },
    { id: 'advisors', label: 'مشاوران', icon: UserCheck },
    { id: 'content', label: 'محله‌ها و محتوا', icon: MapPin },
    { id: 'reports', label: 'گزارش و خروجی', icon: Download },
    ...(user?.role === 'super_admin'
      ? [{ id: 'users' as const, label: 'کاربران و نقش‌ها', icon: Shield }]
      : []),
    { id: 'audit', label: 'گزارش ممیزی', icon: FileText },
  ];

  const selectTab = (next: AdminTab) => {
    setTab(next);
    setDrawerOpen(false);
  };

  const openReviewDrawer = (prop: PropertyRecord) => {
    setReviewProp(prop);
    setRevisionNote(prop.revisionReason || '');
  };

  const renderNavList = () => (
    <nav aria-label="منوی پنل مدیریت" className="p-3 space-y-1 flex-1 overflow-y-auto">
      {navItems.map((item) => {
        const Icon = item.icon;
        const active = tab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => selectTab(item.id)}
            className={`w-full h-11 sm:h-10 px-3 rounded-xl flex items-center justify-between gap-2 text-xs sm:text-[13px] transition-colors ${
              active
                ? 'bg-[#FCF6E8] text-[#18181B] border border-[#E7D4A3] font-bold'
                : 'text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B] font-medium border border-transparent'
            }`}
          >
            <span className="inline-flex items-center gap-2.5 truncate">
              <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#9A7B3E]' : 'text-[#8A8A8F]'}`} />
              <span className="truncate">{item.label}</span>
            </span>
            {item.count !== undefined && item.count > 0 && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[11px] tabular-nums shrink-0 ${
                  active ? 'bg-[#D9B86A]/35 text-[#6B5325] font-bold' : 'bg-[#F4F4F2] text-[#52525B]'
                }`}
              >
                {toPersianDigits(item.count)}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-[#18181B] flex">
      {/* Fixed 256px Desktop Executive Sidebar */}
      <aside className="hidden lg:flex lg:w-64 shrink-0 flex-col bg-white border-l border-[#ECECE9] sticky top-0 h-screen">
        <div className="h-16 px-4 border-b border-[#ECECE9] bg-white flex items-center justify-between">
          <BrandLogo compact variant="dark" />
          <span className="text-[10px] font-bold tracking-wider text-[#6B5325] bg-[#FCF6E8] border border-[#E7D4A3] px-2 py-0.5 rounded-full">
            مدیریت
          </span>
        </div>

        {renderNavList()}

        <div className="p-3 border-t border-[#ECECE9] space-y-2">
          <div className="px-3 py-2 rounded-xl bg-[#F7F7F5] border border-[#ECECE9]">
            <div className="text-xs font-bold text-[#18181B] truncate">{user?.fullName}</div>
            <div className="text-[11px] text-[#71717A]">
              {user ? ROLE_LABELS[user.role] : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={logout}
            className="w-full h-10 px-3 rounded-xl text-xs font-semibold text-[#991B1B] hover:bg-[#FEF2F2] flex items-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>خروج از مدیریت</span>
          </button>
        </div>
      </aside>

      {/* Mobile / Tablet Slide-Over Navigation Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#18181B]/45 backdrop-blur-[2px]"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[84vw] bg-white h-full flex flex-col border-l border-[#ECECE9] shadow-2xl">
            <div className="h-14 px-4 border-b border-[#ECECE9] bg-white flex items-center justify-between">
              <BrandLogo compact variant="dark" />
              <button
                type="button"
                aria-label="بستن منوی مدیریت"
                onClick={() => setDrawerOpen(false)}
                className="w-9 h-9 rounded-full bg-[#F4F4F2] hover:bg-[#E5E5E0] flex items-center justify-center text-[#18181B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNavList()}
            <div className="p-3 border-t border-[#ECECE9]">
              <button
                type="button"
                onClick={logout}
                className="w-full h-11 px-3 rounded-xl text-xs font-semibold text-[#991B1B] hover:bg-[#FEF2F2] flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>خروج از مدیریت</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Executive Workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Crisp Minimal Top Bar */}
        <header className="h-14 sm:h-16 bg-white/95 backdrop-blur-md border-b border-[#ECECE9] sticky top-0 z-30 px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              aria-label="باز کردن منوی مدیریت"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden w-10 h-10 rounded-full border border-[#E5E5E0] bg-white flex items-center justify-center text-[#18181B] shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="hidden sm:block text-[11px] text-[#71717A]">
                پنل مدیریت املاک بام یزد
              </div>
              <h1 className="text-sm sm:text-base font-bold text-[#18181B] truncate">
                {TAB_TITLES[tab]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadOverview}
              aria-label="به‌روزرسانی داده‌ها"
              title="به‌روزرسانی داده‌ها"
              className="w-10 h-10 sm:w-9 sm:h-9 rounded-xl border border-[#E5E5E0] bg-white hover:bg-[#F7F7F5] text-[#52525B] flex items-center justify-center transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="btn-secondary h-9 px-3.5 text-xs"
            >
              <span className="hidden sm:inline">مشاهده سایت عمومی</span>
              <span className="sm:hidden">سایت</span>
            </button>
          </div>
        </header>

        <main className="p-4 sm:p-6 max-w-[1280px] w-full mx-auto space-y-6 flex-1">
          {loading && !data ? (
            <div className="card-luxury p-6 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="h-16 rounded-xl bg-[#EAE2D7] animate-pulse" />
                ))}
              </div>
              <div className="h-64 rounded-xl bg-[#EAE2D7]/70 animate-pulse" />
            </div>
          ) : data ? (
            <>
              {/* 1. DASHBOARD */}
              {tab === 'dashboard' && (
                <div className="space-y-6">
                  {/* Flat Single-Elevation 6-KPI Strip */}
                  <div className="card-luxury overflow-hidden grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-[#E2D9CC]">
                    {[
                      { label: 'املاک منتشرشده', value: data.stats.activeProperties, accent: false },
                      { label: 'در انتظار بررسی', value: data.stats.pendingReview, accent: data.stats.pendingReview > 0 },
                      { label: 'نیازمند اصلاح', value: data.stats.needsRevision, accent: false },
                      { label: 'بازدید جدید', value: data.stats.newViewings, accent: data.stats.newViewings > 0 },
                      { label: 'املاک غیرفعال', value: data.stats.inactiveProperties, accent: false },
                      { label: 'پرونده مالکین', value: data.stats.totalOwners, accent: false },
                    ].map((s) => (
                      <div key={s.label} className="p-4 sm:p-5 space-y-1.5">
                        <div className="text-xs text-[#625F5B]">{s.label}</div>
                        <div
                          className={`text-2xl font-bold tabular-nums ${
                            s.accent ? 'text-[#9A7A3A]' : 'text-[#232428]'
                          }`}
                        >
                          {toPersianDigits(s.value)}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Priority Work Queues */}
                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <section className="card-luxury p-5 space-y-3.5">
                      <div className="flex items-center justify-between border-b border-[#E2D9CC] pb-3">
                        <h2 className="text-sm sm:text-base font-bold text-[#232428]">
                          آگهی‌های نیازمند بررسی
                        </h2>
                        <button
                          type="button"
                          onClick={() => setTab('pending')}
                          className="text-xs font-semibold text-[#9A7A3A] hover:underline"
                        >
                          مشاهده صف کامل
                        </button>
                      </div>

                      {pendingProps.length === 0 ? (
                        <p className="text-xs text-[#625F5B] py-4">
                          همه آگهی‌های جدید بررسی شده‌اند.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E2D9CC]">
                          {pendingProps.slice(0, 5).map((p) => (
                            <div
                              key={p.id}
                              className="py-3 flex items-center justify-between gap-3"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="text-sm font-bold text-[#232428] truncate">
                                  {p.title}
                                </div>
                                <div className="text-xs text-[#625F5B] truncate">
                                  {p.neighborhood} · مالک: {p.ownerName} (
                                  <span dir="ltr" className="tabular-nums">
                                    {toPersianDigits(p.ownerPhone)}
                                  </span>
                                  )
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => openReviewDrawer(p)}
                                className="btn-primary h-9 px-3.5 text-xs shrink-0"
                              >
                                بررسی
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    <section className="card-luxury p-5 space-y-3.5">
                      <div className="flex items-center justify-between border-b border-[#E2D9CC] pb-3">
                        <h2 className="text-sm sm:text-base font-bold text-[#232428]">
                          درخواست‌های بازدید اخیر
                        </h2>
                        <button
                          type="button"
                          onClick={() => setTab('viewings')}
                          className="text-xs font-semibold text-[#9A7A3A] hover:underline"
                        >
                          مدیریت درخواست‌ها
                        </button>
                      </div>

                      {data.viewings.length === 0 ? (
                        <p className="text-xs text-[#625F5B] py-4">
                          درخواست بازدید جدیدی ثبت نشده است.
                        </p>
                      ) : (
                        <div className="divide-y divide-[#E2D9CC]">
                          {data.viewings.slice(0, 5).map((v) => (
                            <div
                              key={v.id}
                              className="py-3 flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="font-bold text-[#232428] truncate">
                                  {v.requesterName} —{' '}
                                  <span dir="ltr" className="tabular-nums">
                                    {toPersianDigits(v.requesterPhone)}
                                  </span>
                                </div>
                                <div className="text-[#625F5B] truncate">
                                  {v.propertyTitle || 'مشاوره عمومی'} · {v.preferredDate} (
                                  {v.preferredSlot})
                                </div>
                              </div>
                              <span className="inline-flex items-center gap-1.5 font-semibold text-[#232428] shrink-0">
                                <span
                                  className={`w-2 h-2 rounded-full ${VIEWING_DOT[v.status]}`}
                                />
                                {VIEWING_STATUS_LABELS[v.status]}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}

              {/* 2. PENDING REVIEW QUEUE */}
              {tab === 'pending' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-[#625F5B]">
                      روی هر آگهی کلیک کنید تا پرونده کامل و اطلاعات محرمانه مالک در پنل بررسی باز شود.
                    </p>
                    <span className="text-xs font-semibold text-[#232428] tabular-nums">
                      {toPersianDigits(pendingProps.length)} مورد
                    </span>
                  </div>

                  {pendingProps.length === 0 ? (
                    <EmptyState
                      title="صف بررسی خالی است"
                      description="در حال حاضر هیچ آگهی جدیدی منتظر تأیید مدیریت نیست."
                    />
                  ) : (
                    <div className="card-luxury divide-y divide-[#E2D9CC]">
                      {pendingProps.map((p) => (
                        <div
                          key={p.id}
                          className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[#F5EFE6]/70 transition-colors"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="text-xs text-[#625F5B] flex items-center gap-2 flex-wrap">
                              <span className="inline-flex items-center gap-1.5 font-semibold text-[#232428]">
                                <span className={`w-2 h-2 rounded-full ${STATUS_DOT[p.status]}`} />
                                {PROPERTY_STATUS_LABELS[p.status]}
                              </span>
                              <span>·</span>
                              <span className="tabular-nums">{p.trackingCode}</span>
                              <span>·</span>
                              <span>
                                {PROPERTY_TYPE_LABELS[p.propertyType]} / {DEAL_TYPE_LABELS[p.dealType]}
                              </span>
                            </div>
                            <div className="font-bold text-sm sm:text-base text-[#232428] truncate">
                              {p.title}
                            </div>
                            <div className="text-xs text-[#625F5B]">
                              {p.neighborhood} · {formatPropertyPrimaryPrice(p)} · مالک: {p.ownerName}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openReviewDrawer(p)}
                            className="btn-primary h-10 px-4 text-xs shrink-0"
                          >
                            <Eye className="w-4 h-4" />
                            <span>باز کردن پرونده بررسی</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* 3. ALL PROPERTIES DATA TABLE */}
              {tab === 'properties' && (
                <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="relative flex-1 max-w-md">
                      <Search className="w-4 h-4 text-[#847F79] absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        placeholder="جستجو بر اساس عنوان، کد پیگیری، محله یا مالک..."
                        className="input-luxury h-10 pr-10 pl-3.5 text-xs"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="فیلتر وضعیت املاک"
                        value={statusFilter}
                        onChange={(e) => setStatusFilter(e.target.value)}
                        className="select-luxury h-10 text-xs min-w-[160px]"
                      >
                        <option value="">همه وضعیت‌ها</option>
                        {(Object.keys(PROPERTY_STATUS_LABELS) as PropertyStatus[]).map((st) => (
                          <option key={st} value={st}>
                            {PROPERTY_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                      <span className="text-xs text-[#625F5B] tabular-nums whitespace-nowrap">
                        {toPersianDigits(filteredProps.length)} فایل
                      </span>
                    </div>
                  </div>

                  <div className="card-luxury overflow-x-auto">
                    <table className="w-full min-w-[880px] text-right text-xs border-collapse">
                      <thead>
                        <tr className="bg-[#F5EFE6] border-b border-[#E2D9CC] text-[#625F5B] font-semibold">
                          <th className="py-3 px-4">کد / عنوان</th>
                          <th className="py-3 px-3">نوع / معامله</th>
                          <th className="py-3 px-3">محله</th>
                          <th className="py-3 px-3">مبلغ</th>
                          <th className="py-3 px-3">مالک</th>
                          <th className="py-3 px-3">مشاور مسئول</th>
                          <th className="py-3 px-3">وضعیت</th>
                          <th className="py-3 px-4">عملیات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2D9CC]">
                        {filteredProps.map((p) => (
                          <tr
                            key={p.id}
                            className="hover:bg-[#F5EFE6]/50 transition-colors"
                          >
                            <td className="py-3 px-4 max-w-[230px]">
                              <div className="font-bold text-[#232428] truncate">{p.title}</div>
                              <div className="text-[11px] text-[#847F79] tabular-nums mt-0.5">
                                {p.trackingCode} · {p.isSampleData ? 'نمونه' : 'ثبت واقعی'}
                              </div>
                            </td>
                            <td className="py-3 px-3 text-[#48494E] whitespace-nowrap">
                              {PROPERTY_TYPE_LABELS[p.propertyType]} / {DEAL_TYPE_LABELS[p.dealType]}
                            </td>
                            <td className="py-3 px-3 text-[#48494E] whitespace-nowrap">
                              {p.neighborhood}
                            </td>
                            <td className="py-3 px-3 tabular-nums font-semibold text-[#232428] whitespace-nowrap">
                              {formatPropertyPrimaryPrice(p)}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <div className="font-medium text-[#232428]">{p.ownerName}</div>
                              <div className="text-[11px] text-[#847F79] tabular-nums" dir="ltr">
                                {toPersianDigits(p.ownerPhone)}
                              </div>
                            </td>
                            <td className="py-3 px-3">
                              <select
                                aria-label={`مشاور ${p.title}`}
                                value={p.advisorId || ''}
                                onChange={(e) =>
                                  updateProperty(
                                    p.id,
                                    { advisorId: e.target.value },
                                    'مشاور مسئول به‌روزرسانی شد.'
                                  )
                                }
                                className="select-luxury h-8 text-xs min-w-[130px]"
                              >
                                <option value="">تعیین نشده</option>
                                {data.advisors.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.fullName}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-3 px-3">
                              <select
                                aria-label={`وضعیت ${p.title}`}
                                value={p.status}
                                onChange={(e) =>
                                  updateProperty(
                                    p.id,
                                    { status: e.target.value },
                                    'وضعیت ملک تغییر کرد.'
                                  )
                                }
                                className="select-luxury h-8 text-xs min-w-[125px]"
                              >
                                {(Object.keys(PROPERTY_STATUS_LABELS) as PropertyStatus[]).map(
                                  (st) => (
                                    <option key={st} value={st}>
                                      {PROPERTY_STATUS_LABELS[st]}
                                    </option>
                                  )
                                )}
                              </select>
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  title="مشاهده و بررسی جزئیات"
                                  aria-label={`بررسی ${p.title}`}
                                  onClick={() => openReviewDrawer(p)}
                                  className="w-8 h-8 rounded-lg border border-[#DDD3C7] bg-white hover:bg-[#EFE8DE] text-[#232428] flex items-center justify-center transition-colors"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="ساخت و ویرایش بازدید مجازی ۳۶۰°"
                                  aria-label={`بازدید مجازی ${p.title}`}
                                  onClick={() => {
                                    setSelectedTourPropId(p.id);
                                    setTab('virtual_tours');
                                  }}
                                  className="h-8 px-2 rounded-lg border border-[#DFCEB5] bg-[#F7F2E9] hover:bg-[#ECB122] text-[#2C2118] text-[11px] font-extrabold inline-flex items-center gap-1 transition-colors"
                                >
                                  <Compass className="w-3.5 h-3.5" />
                                  <span>۳۶۰°</span>
                                </button>
                                <button
                                  type="button"
                                  title="آگهی ویژه صفحه اصلی"
                                  aria-label={`تغییر وضعیت ویژه ${p.title}`}
                                  onClick={() =>
                                    updateProperty(
                                      p.id,
                                      { featured: !p.featured },
                                      p.featured
                                        ? 'از آگهی‌های ویژه حذف شد.'
                                        : 'به آگهی‌های ویژه اضافه شد.'
                                    )
                                  }
                                  className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors ${
                                    p.featured
                                      ? 'bg-[#C29E56] border-[#B08B43] text-[#1F2024]'
                                      : 'bg-white border-[#DDD3C7] text-[#847F79] hover:text-[#232428]'
                                  }`}
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${p.featured ? 'fill-[#1F2024]' : ''}`}
                                  />
                                </button>
                                {user?.role === 'super_admin' && (
                                  <button
                                    type="button"
                                    aria-label={`حذف دائمی ${p.title}`}
                                    onClick={() => deleteProperty(p.id)}
                                    className="w-8 h-8 rounded-lg border border-[#E5B8B8] text-[#9E2A2B] flex items-center justify-center hover:bg-[#FCEAEA] transition-colors"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 3B. 360° VIRTUAL WALKTHROUGH BUILDER & HOTSPOT EDITOR */}
              {tab === 'virtual_tours' && (
                <div className="space-y-4">
                  <div className="card-luxury p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-extrabold text-[#2C2118]">
                        انتخاب ملک برای ساخت یا ویرایش بازدید مجازی ۳۶۰ درجه
                      </div>
                      <p className="text-[11px] text-[#6E5C4C] mt-0.5">
                        فایل‌های هر ملک در مسیر مجزا ذخیره می‌شوند و روی املاک دیگر بازنویسی نمی‌شوند.
                      </p>
                    </div>
                    <select
                      aria-label="انتخاب ملک برای بازدید مجازی"
                      value={selectedTourPropId || data.properties[0]?.id || ''}
                      onChange={(e) => setSelectedTourPropId(e.target.value)}
                      className="select-luxury h-10 text-xs min-w-[260px]"
                    >
                      {data.properties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title} ({p.trackingCode})
                        </option>
                      ))}
                    </select>
                  </div>

                  {(() => {
                    const activeProp =
                      data.properties.find((p) => p.id === selectedTourPropId) ||
                      data.properties[0];
                    if (!activeProp) {
                      return (
                        <EmptyState
                          title="ملکی ثبت نشده است"
                          description="ابتدا یک ملک ثبت کنید تا بازدید مجازی ۳۶۰ درجه آن را بسازید."
                        />
                      );
                    }
                    return (
                      <Suspense
                        fallback={
                          <div className="card-luxury p-8 text-center text-xs font-bold text-[#55534E]">
                            در حال بارگذاری ابزار ساخت بازدید مجازی...
                          </div>
                        }
                      >
                        <VirtualTourBuilderSection
                          propertyId={activeProp.id}
                          propertyTitle={activeProp.title}
                          onTourChange={() => {
                            refreshProperties();
                          }}
                        />
                      </Suspense>
                    );
                  })()}
                </div>
              )}

              {/* 4. OWNERS DOSSIER */}
              {tab === 'owners' && (
                <div className="card-luxury overflow-x-auto">
                  <table className="w-full min-w-[600px] text-right text-xs border-collapse">
                    <thead>
                      <tr className="bg-[#F5EFE6] border-b border-[#E2D9CC] text-[#625F5B] font-semibold">
                        <th className="py-3 px-4">نام مالک</th>
                        <th className="py-3 px-4">شماره تماس</th>
                        <th className="py-3 px-4">تعداد فایل ثبت‌شده</th>
                        <th className="py-3 px-4">یادداشت داخلی</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2D9CC]">
                      {data.owners.map((own) => {
                        const count = data.properties.filter(
                          (p) => p.ownerId === own.id || p.ownerPhone === own.phone
                        ).length;
                        return (
                          <tr key={own.id} className="hover:bg-[#F5EFE6]/50">
                            <td className="py-3.5 px-4 font-bold text-[#232428]">{own.fullName}</td>
                            <td className="py-3.5 px-4 tabular-nums font-medium" dir="ltr">
                              <a
                                href={`tel:${own.phone}`}
                                className="hover:text-[#9A7A3A] underline-offset-4 hover:underline"
                              >
                                {toPersianDigits(own.phone)}
                              </a>
                            </td>
                            <td className="py-3.5 px-4 font-semibold text-[#9A7A3A] tabular-nums">
                              {toPersianDigits(count)} ملک
                            </td>
                            <td className="py-3.5 px-4 text-[#625F5B]">
                              {own.notes || '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {/* 5. VIEWINGS & CONTACT MESSAGES */}
              {tab === 'viewings' && (
                <div className="space-y-6">
                  <div className="space-y-3">
                    <h2 className="text-sm font-bold text-[#232428]">
                      درخواست‌های بازدید و مشاوره ({toPersianDigits(data.viewings.length)})
                    </h2>
                    {data.viewings.length === 0 ? (
                      <EmptyState
                        title="درخواستی ثبت نشده است"
                        description="درخواست‌های مشتریان پس از ثبت اینجا نمایش داده می‌شوند."
                      />
                    ) : (
                      <div className="card-luxury divide-y divide-[#E2D9CC]">
                        {data.viewings.map((v) => (
                          <div
                            key={v.id}
                            className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                          >
                            <div className="space-y-1">
                              <div className="font-bold text-sm text-[#232428] flex flex-wrap items-center gap-2">
                                <span>{v.requesterName}</span>
                                <span className="text-[#847F79]">·</span>
                                <a
                                  href={`tel:${v.requesterPhone}`}
                                  dir="ltr"
                                  className="tabular-nums text-[#48494E] hover:text-[#9A7A3A]"
                                >
                                  {toPersianDigits(v.requesterPhone)}
                                </a>
                              </div>
                              <div className="text-[#625F5B]">
                                ملک: {v.propertyTitle || 'مشاوره عمومی'} · زمان پیشنهادی:{' '}
                                {v.preferredDate} ({v.preferredSlot})
                              </div>
                              {v.requesterNotes && (
                                <p className="text-[#48494E] border-r-2 border-[#C29E56] pr-2.5 mt-1">
                                  توضیح مشتری: {v.requesterNotes}
                                </p>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <select
                                aria-label="تخصیص مشاور"
                                value={v.advisorId || ''}
                                onChange={(e) =>
                                  updateViewing(v.id, { advisorId: e.target.value })
                                }
                                className="select-luxury h-9 text-xs min-w-[140px]"
                              >
                                <option value="">انتخاب مشاور</option>
                                {data.advisors.map((a) => (
                                  <option key={a.id} value={a.id}>
                                    {a.fullName}
                                  </option>
                                ))}
                              </select>
                              <select
                                aria-label="وضعیت درخواست بازدید"
                                value={v.status}
                                onChange={(e) =>
                                  updateViewing(v.id, {
                                    status: e.target.value as ViewingStatus,
                                  })
                                }
                                className="select-luxury h-9 text-xs min-w-[130px]"
                              >
                                {(Object.keys(VIEWING_STATUS_LABELS) as ViewingStatus[]).map(
                                  (st) => (
                                    <option key={st} value={st}>
                                      {VIEWING_STATUS_LABELS[st]}
                                    </option>
                                  )
                                )}
                              </select>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {data.contactMessages.length > 0 && (
                    <div className="space-y-3">
                      <h2 className="text-sm font-bold text-[#232428]">
                        پیام‌های فرم تماس با ما ({toPersianDigits(data.contactMessages.length)})
                      </h2>
                      <div className="card-luxury divide-y divide-[#E2D9CC]">
                        {data.contactMessages.map((m) => (
                          <div key={m.id} className="p-4 text-xs space-y-1">
                            <div className="font-bold text-[#232428]">
                              {m.fullName} —{' '}
                              <span dir="ltr" className="tabular-nums">
                                {toPersianDigits(m.phone)}
                              </span>{' '}
                              <span className="text-[#625F5B] font-medium">({m.subject})</span>
                            </div>
                            <p className="text-[#48494E] leading-6">{m.message}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 6. ADVISORS */}
              {tab === 'advisors' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {data.advisors.map((adv) => {
                    const propCount = data.properties.filter((p) => p.advisorId === adv.id).length;
                    const vrCount = data.viewings.filter((v) => v.advisorId === adv.id).length;
                    return (
                      <div key={adv.id} className="card-luxury p-5 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="w-11 h-11 rounded-xl bg-[#2F3035] text-[#E7D09B] flex items-center justify-center font-bold text-base shrink-0">
                              {adv.fullName.charAt(0)}
                            </div>
                            <div>
                              <div className="text-base font-bold text-[#232428]">
                                {adv.fullName}
                              </div>
                              <div className="text-xs text-[#625F5B]">{adv.roleTitle}</div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openAdvisorModal(adv)}
                            className="btn-secondary h-9 px-3 text-xs"
                          >
                            <Phone className="w-3.5 h-3.5 text-[#9A7A3A]" />
                            <span dir="ltr" className="tabular-nums">
                              {toPersianDigits(adv.phone)}
                            </span>
                          </button>
                        </div>

                        <div className="pt-3.5 border-t border-[#E2D9CC] grid grid-cols-2 gap-3 text-xs">
                          <div>
                            <div className="text-[#625F5B]">املاک اختصاص‌یافته</div>
                            <div className="text-lg font-bold text-[#232428] tabular-nums mt-0.5">
                              {toPersianDigits(propCount)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[#625F5B]">درخواست‌های بازدید</div>
                            <div className="text-lg font-bold text-[#232428] tabular-nums mt-0.5">
                              {toPersianDigits(vrCount)}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* 7. CONTENT & NEIGHBORHOODS */}
              {tab === 'content' && (
                <div className="card-luxury p-5 sm:p-6 space-y-5">
                  <div className="border-b border-[#E2D9CC] pb-3.5">
                    <h2 className="text-base font-bold text-[#232428]">مدیریت محله‌های یزد</h2>
                    <p className="text-xs text-[#625F5B] mt-0.5">
                      محله‌های فعال در فرم جستجو و ثبت ملک
                    </p>
                  </div>

                  <form
                    onSubmit={handleAddNeighborhood}
                    className="flex flex-col sm:flex-row gap-2.5"
                  >
                    <input
                      type="text"
                      value={newNbName}
                      onChange={(e) => setNewNbName(e.target.value)}
                      placeholder="نام محله جدید (مثال: کوی استادان)"
                      className="input-luxury h-10 px-3.5 text-xs flex-1"
                    />
                    <input
                      type="text"
                      value={newNbDistrict}
                      onChange={(e) => setNewNbDistrict(e.target.value)}
                      placeholder="منطقه"
                      className="input-luxury h-10 px-3.5 text-xs sm:w-44"
                    />
                    <button type="submit" className="btn-primary h-10 px-5 text-xs shrink-0">
                      افزودن محله
                    </button>
                  </form>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5 pt-1">
                    {data.neighborhoods.map((nb) => (
                      <div
                        key={nb.id}
                        className="px-3.5 py-2.5 rounded-xl bg-[#F5EFE6] border border-[#E2D9CC] text-xs"
                      >
                        <div className="font-bold text-[#232428]">{nb.name}</div>
                        <div className="text-[11px] text-[#847F79] mt-0.5">{nb.district}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 8. REPORTS & CSV */}
              {tab === 'reports' && (
                <div className="card-luxury p-6 space-y-4 max-w-2xl">
                  <h2 className="text-base font-bold text-[#232428]">
                    خروجی فایل املاک و گزارش‌های عملیاتی
                  </h2>
                  <p className="text-xs text-[#625F5B] leading-7">
                    خروجی CSV شامل تمام املاک ثبت‌شده در پایگاه داده فعلی (با تفکیک رکوردهای نمونه و واقعی) با رمزگذاری UTF-8 استاندارد جهت باز کردن مستقیم در نرم‌افزار Excel است.
                  </p>
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    className="btn-primary h-11 px-6 text-sm"
                  >
                    <Download className="w-4 h-4" />
                    <span>دریافت خروجی CSV املاک</span>
                  </button>
                </div>
              )}

              {/* 9. USERS & RBAC (Super Admin only) */}
              {tab === 'users' && user?.role === 'super_admin' && (
                <div className="space-y-4">
                  {resetResult && (
                    <div
                      role="status"
                      className="card-luxury p-4 sm:p-5 bg-[#FCF9F2] border-[#E7D4A3] space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="text-sm font-bold text-[#18181B]">
                            رمز عبور موقت برای «{resetResult.fullName}» ساخته شد
                          </div>
                          <p className="text-xs text-[#52525B] leading-6">
                            این رمز فقط همین یک‌بار نمایش داده می‌شود. می‌توانید آن را کپی کرده یا مستقیماً برای شماره موبایل کاربر پیامک کنید.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setResetResult(null)}
                          aria-label="بستن پیام رمز موقت"
                          className="w-8 h-8 rounded-full hover:bg-[#F4F4F2] text-[#71717A] flex items-center justify-center shrink-0"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <code
                          dir="ltr"
                          className="px-3.5 py-2 rounded-xl bg-white border border-[#E5E5E0] text-sm font-bold tracking-wider text-[#18181B] select-all"
                        >
                          {resetResult.tempPassword}
                        </code>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(resetResult.tempPassword);
                              notify('رمز عبور موقت کپی شد.', 'success');
                            } catch {
                              notify('کپی خودکار ناموفق بود؛ رمز را دستی انتخاب کنید.', 'info');
                            }
                          }}
                          className="btn-secondary h-10 px-3.5 text-xs"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>کپی رمز</span>
                        </button>
                        {resetResult.phone && (
                          <a
                            href={buildAdminTempPasswordSmsUrl({
                              userPhone: resetResult.phone,
                              fullName: resetResult.fullName,
                              username: resetResult.username,
                              tempPassword: resetResult.tempPassword,
                            })}
                            className="btn-primary h-10 px-4 text-xs"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>ارسال پیامک به کاربر</span>
                          </a>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Mobile stacked user cards */}
                  <div className="md:hidden space-y-3">
                    {data.users.map((u) => (
                      <div key={u.id} className="card-luxury p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold text-[#18181B] truncate">{u.fullName}</div>
                            <div className="text-xs text-[#71717A] tabular-nums mt-0.5 flex flex-wrap gap-x-2.5" dir="ltr">
                              {u.username && <span>@{u.username}</span>}
                              {u.phone && <span>{toPersianDigits(u.phone)}</span>}
                            </div>
                          </div>
                        </div>
                        <div className="grid grid-cols-1 gap-2">
                          <select
                            aria-label={`نقش ${u.fullName}`}
                            value={u.role}
                            onChange={async (e) => {
                              try {
                                await api.adminUpdateUserRole(u.id, {
                                  role: e.target.value as UserRole,
                                });
                                notify('نقش کاربر به‌روزرسانی شد.', 'success');
                                loadOverview();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'خطا', 'error');
                              }
                            }}
                            className="select-luxury h-10 text-xs w-full"
                          >
                            {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                              <option key={r} value={r}>
                                {ROLE_LABELS[r]}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={resettingUserId === u.id}
                            onClick={async () => {
                              setResettingUserId(u.id);
                              try {
                                const res = await api.adminResetUserPassword(u.id);
                                setResetResult({
                                  userId: u.id,
                                  fullName: u.fullName,
                                  username: u.username,
                                  phone: u.phone || '',
                                  tempPassword: res.tempPassword,
                                });
                                notify('رمز عبور موقت جدید ایجاد شد.', 'success');
                                loadOverview();
                              } catch (err) {
                                notify(err instanceof Error ? err.message : 'بازنشانی رمز ناموفق بود.', 'error');
                              } finally {
                                setResettingUserId(null);
                              }
                            }}
                            className="btn-secondary h-10 text-xs w-full"
                          >
                            <KeyRound className="w-3.5 h-3.5 text-[#9A7B3E]" />
                            <span>
                              {resettingUserId === u.id ? 'در حال ساخت رمز...' : 'صدور رمز موقت و پیامک'}
                            </span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden md:block card-luxury overflow-x-auto">
                    <table className="w-full min-w-[680px] text-right text-xs border-collapse">
                      <thead>
                        <tr className="bg-[#F7F7F5] border-b border-[#ECECE9] text-[#52525B] font-semibold">
                          <th className="py-3 px-4">نام و نام خانوادگی</th>
                          <th className="py-3 px-4">نام کاربری</th>
                          <th className="py-3 px-4">شماره موبایل</th>
                          <th className="py-3 px-4">نقش دسترسی</th>
                          <th className="py-3 px-4">بازیابی رمز</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ECECE9]">
                        {data.users.map((u) => (
                          <tr key={u.id} className="hover:bg-[#F7F7F5]/60">
                            <td className="py-3.5 px-4 font-bold text-[#18181B]">{u.fullName}</td>
                            <td className="py-3.5 px-4 text-[#52525B]" dir="ltr">
                              {u.username ? `@${u.username}` : u.email || '—'}
                            </td>
                            <td className="py-3.5 px-4 text-[#52525B] tabular-nums" dir="ltr">
                              {u.phone ? toPersianDigits(u.phone) : '—'}
                            </td>
                            <td className="py-3.5 px-4">
                              <select
                                aria-label={`نقش ${u.fullName}`}
                                value={u.role}
                                onChange={async (e) => {
                                  try {
                                    await api.adminUpdateUserRole(u.id, {
                                      role: e.target.value as UserRole,
                                    });
                                    notify('نقش کاربر به‌روزرسانی شد.', 'success');
                                    loadOverview();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'خطا', 'error');
                                  }
                                }}
                                className="select-luxury h-9 text-xs min-w-[140px]"
                              >
                                {(Object.keys(ROLE_LABELS) as UserRole[]).map((r) => (
                                  <option key={r} value={r}>
                                    {ROLE_LABELS[r]}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-3.5 px-4">
                              <button
                                type="button"
                                disabled={resettingUserId === u.id}
                                onClick={async () => {
                                  setResettingUserId(u.id);
                                  try {
                                    const res = await api.adminResetUserPassword(u.id);
                                    setResetResult({
                                      userId: u.id,
                                      fullName: u.fullName,
                                      username: u.username,
                                      phone: u.phone || '',
                                      tempPassword: res.tempPassword,
                                    });
                                    notify('رمز عبور موقت جدید ایجاد شد.', 'success');
                                    loadOverview();
                                  } catch (err) {
                                    notify(err instanceof Error ? err.message : 'بازنشانی رمز ناموفق بود.', 'error');
                                  } finally {
                                    setResettingUserId(null);
                                  }
                                }}
                                className="btn-secondary h-9 px-3 text-xs"
                              >
                                <KeyRound className="w-3.5 h-3.5 text-[#9A7B3E]" />
                                <span>
                                  {resettingUserId === u.id ? 'در حال ساخت...' : 'رمز موقت'}
                                </span>
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* 10. AUDIT LOGS */}
              {tab === 'audit' && (
                <>
                  {data.auditLogs.length === 0 ? (
                    <EmptyState
                      title="رویدادی ثبت نشده است"
                      description="تغییرات مهم شامل انتشار، تغییر قیمت، تخصیص مشاور و تغییر نقش اینجا ثبت می‌شوند."
                    />
                  ) : (
                    <div className="card-luxury divide-y divide-[#E2D9CC]">
                      {data.auditLogs.map((log) => (
                        <div
                          key={log.id}
                          className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div>
                            <span className="font-bold text-[#232428]">{log.actorName}</span>
                            <span className="text-[#847F79] mx-1.5">·</span>
                            <span className="text-[#48494E]">{log.summary}</span>
                          </div>
                          <span
                            className="text-[11px] text-[#847F79] tabular-nums"
                            dir="ltr"
                          >
                            {new Date(log.createdAt).toLocaleString('fa-IR')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          ) : null}
        </main>
      </div>

      {/* Executive Slide-Over Property Review Drawer */}
      {reviewProp && data && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-drawer-title"
        >
          <div
            className="fixed inset-0 bg-[#1B1C20]/45 backdrop-blur-[2px]"
            onClick={() => setReviewProp(null)}
          />
          <div className="relative z-10 w-full max-w-xl bg-[#FAF7F1] h-full flex flex-col shadow-2xl border-r border-[#E2D9CC]">
            {/* Drawer Header */}
            <div className="px-5 py-4 bg-[#2F3035] text-[#FAF7F1] flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="text-[11px] text-[#E7D09B] tabular-nums">
                  {reviewProp.trackingCode} · {PROPERTY_TYPE_LABELS[reviewProp.propertyType]} /{' '}
                  {DEAL_TYPE_LABELS[reviewProp.dealType]}
                </div>
                <h2
                  id="review-drawer-title"
                  className="text-sm sm:text-base font-bold truncate mt-0.5"
                >
                  {reviewProp.title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="بستن پنل بررسی"
                onClick={() => setReviewProp(null)}
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {/* Price & Status Summary */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E2D9CC]">
                <div>
                  <div className="text-[11px] text-[#847F79]">مبلغ اعلامی</div>
                  <div className="text-lg font-bold text-[#232428] tabular-nums">
                    {formatPropertyPrimaryPrice(reviewProp)}
                  </div>
                </div>
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#232428] bg-[#F1EBE3] px-3 py-1.5 rounded-xl border border-[#E2D9CC]">
                  <span className={`w-2 h-2 rounded-full ${STATUS_DOT[reviewProp.status]}`} />
                  <span>{PROPERTY_STATUS_LABELS[reviewProp.status]}</span>
                </div>
              </div>

              {/* Images Strip */}
              {reviewProp.images && reviewProp.images.length > 0 && (
                <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1">
                  {reviewProp.images.map((img, idx) => (
                    <img
                      key={img.id || idx}
                      src={img.url}
                      alt={img.alt || `${reviewProp.title} - تصویر ${idx + 1}`}
                      className="w-28 h-20 object-cover rounded-xl border border-[#E2D9CC] shrink-0"
                    />
                  ))}
                </div>
              )}

              {/* Confidential Owner Dossier */}
              <div className="p-4 rounded-2xl bg-[#F1EBE3] border border-[#DDD3C7] text-xs space-y-1.5">
                <div className="font-bold text-[#232428] text-sm mb-1">
                  اطلاعات محرمانه مالک (عدم نمایش در سایت عمومی)
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#625F5B]">نام مالک:</span>
                  <span className="font-semibold text-[#232428]">{reviewProp.ownerName}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#625F5B]">شماره تماس:</span>
                  <a
                    href={`tel:${reviewProp.ownerPhone}`}
                    dir="ltr"
                    className="font-bold text-[#232428] tabular-nums hover:text-[#9A7A3A]"
                  >
                    {toPersianDigits(reviewProp.ownerPhone)}
                  </a>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[#625F5B] shrink-0">آدرس دقیق:</span>
                  <span className="text-[#232428] text-left">
                    {reviewProp.exactAddress || 'ثبت نشده'}
                  </span>
                </div>
                {reviewProp.ownerPrivateNotes && (
                  <div className="pt-1.5 border-t border-[#DDD3C7] text-[#48494E]">
                    یادداشت خصوصی مالک: {reviewProp.ownerPrivateNotes}
                  </div>
                )}
              </div>

              {/* Key Property Specs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs border-y border-[#E2D9CC] py-4">
                <div>
                  <div className="text-[#847F79]">محله</div>
                  <div className="font-semibold text-[#232428] mt-0.5">{reviewProp.neighborhood}</div>
                </div>
                <div>
                  <div className="text-[#847F79]">متراژ</div>
                  <div className="font-semibold text-[#232428] tabular-nums mt-0.5">
                    {toPersianDigits(reviewProp.buildingArea || reviewProp.landArea || 0)} متر
                  </div>
                </div>
                <div>
                  <div className="text-[#847F79]">نوع سند</div>
                  <div className="font-semibold text-[#232428] mt-0.5">
                    {reviewProp.deedType || 'نامشخص'}
                  </div>
                </div>
                {reviewProp.bedrooms !== undefined && reviewProp.bedrooms > 0 && (
                  <div>
                    <div className="text-[#847F79]">تعداد خواب</div>
                    <div className="font-semibold text-[#232428] tabular-nums mt-0.5">
                      {toPersianDigits(reviewProp.bedrooms)} خواب
                    </div>
                  </div>
                )}
                {reviewProp.frontage ? (
                  <div>
                    <div className="text-[#847F79]">بر ملک</div>
                    <div className="font-semibold text-[#232428] tabular-nums mt-0.5">
                      {toPersianDigits(reviewProp.frontage)} متر
                    </div>
                  </div>
                ) : null}
                {reviewProp.alleyWidth ? (
                  <div>
                    <div className="text-[#847F79]">عرض معبر</div>
                    <div className="font-semibold text-[#232428] tabular-nums mt-0.5">
                      {toPersianDigits(reviewProp.alleyWidth)} متر
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-[#232428]">توضیحات آگهی</div>
                <p className="text-xs text-[#48494E] leading-7">
                  {reviewProp.description || 'توضیحی ثبت نشده است.'}
                </p>
              </div>

              {/* Advisor Assignment & Revision Note */}
              <div className="space-y-4 pt-2 border-t border-[#E2D9CC]">
                <div>
                  <label
                    htmlFor="drawer-assign-adv"
                    className="block text-xs font-semibold text-[#48494E] mb-1.5"
                  >
                    تخصیص مشاور مسئول
                  </label>
                  <select
                    id="drawer-assign-adv"
                    value={reviewProp.advisorId || ''}
                    onChange={(e) => {
                      const nextAdv = e.target.value;
                      setReviewProp((prev) => (prev ? { ...prev, advisorId: nextAdv } : null));
                    }}
                    className="select-luxury w-full h-10 text-xs"
                  >
                    <option value="">انتخاب مشاور</option>
                    {data.advisors.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.fullName} ({toPersianDigits(a.phone)})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="drawer-rev-note"
                    className="block text-xs font-semibold text-[#48494E] mb-1.5"
                  >
                    توضیح جهت درخواست اصلاح یا رد (اختیاری)
                  </label>
                  <input
                    id="drawer-rev-note"
                    type="text"
                    value={revisionNote}
                    onChange={(e) => setRevisionNote(e.target.value)}
                    placeholder="مثال: لطفاً تصویر واضح‌تری از سند یا نمای ملک بارگذاری شود."
                    className="input-luxury h-10 px-3.5 text-xs"
                  />
                </div>
              </div>
            </div>

            {/* Sticky Drawer Action Footer */}
            <div className="p-4 bg-[#FAF7F1] border-t border-[#E2D9CC] flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  updateProperty(
                    reviewProp.id,
                    {
                      status: 'published',
                      advisorId: reviewProp.advisorId || data.advisors[0]?.id,
                    },
                    'آگهی تأیید و در سایت عمومی منتشر شد.'
                  )
                }
                className="btn-primary h-10 px-4 text-xs flex-1"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>تأیید و انتشار عمومی</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  updateProperty(
                    reviewProp.id,
                    {
                      status: 'needs_revision',
                      revisionReason:
                        revisionNote || 'لطفاً مشخصات و تصاویر ملک را تکمیل نمایید.',
                    },
                    'درخواست اصلاح برای مالک ارسال شد.'
                  )
                }
                className="btn-secondary h-10 px-4 text-xs"
              >
                درخواست اصلاح
              </button>
              <button
                type="button"
                onClick={() =>
                  updateProperty(reviewProp.id, { status: 'inactive' }, 'آگهی غیرفعال شد.')
                }
                className="h-10 px-3.5 rounded-xl border border-[#E5B8B8] text-xs font-semibold text-[#9E2A2B] hover:bg-[#FCEAEA]/70 transition-colors"
              >
                غیرفعال
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
