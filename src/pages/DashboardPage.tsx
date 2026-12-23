import { useCallback, useEffect, useState } from 'react';
import {
  Bookmark,
  Building2,
  Calendar,
  ExternalLink,
  GitCompareArrows,
  Heart,
  LayoutDashboard,
  Lock,
  LogOut,
  Phone,
  Plus,
  Shield,
  Trash2,
  User,
} from 'lucide-react';
import { api, getAuthToken, type UserDashboardResponse } from '../api/client';
import { PropertyCard } from '../components/PropertyCard';
import { EmptyState } from '../components/ToastHost';
import { YazdPageHero } from '../components/YazdPageHero';
import { useApp } from '../context/AppContext';
import type { PropertyStatus, ViewingStatus } from '../types';
import {
  DEAL_TYPE_LABELS,
  PROPERTY_STATUS_LABELS,
  PROPERTY_TYPE_LABELS,
  VIEWING_STATUS_LABELS,
  formatPropertyPrimaryPrice,
  serializeFiltersToQuery,
  toPersianDigits,
} from '../utils/propertyLogic';

type DashTab =
  | 'overview'
  | 'listings'
  | 'favorites'
  | 'viewings'
  | 'searches'
  | 'profile'
  | 'security';

const PROPERTY_STATUS_DOT: Record<PropertyStatus, string> = {
  published: 'bg-[#2B6B45]',
  approved: 'bg-[#2B6B45]',
  pending_review: 'bg-[#C49B45]',
  needs_revision: 'bg-[#B45309]',
  draft: 'bg-[#71717A]',
  inactive: 'bg-[#71717A]',
  archived: 'bg-[#71717A]',
};

const VIEWING_STATUS_DOT: Record<ViewingStatus, string> = {
  pending: 'bg-[#C49B45]',
  confirmed: 'bg-[#2B6B45]',
  reschedule_needed: 'bg-[#B45309]',
  completed: 'bg-[#18181B]',
  cancelled: 'bg-[#9E2A2B]',
};

export function DashboardPage() {
  const {
    user,
    authLoading,
    advisors,
    navigate,
    logout,
    setSession,
    properties,
    notify,
    setIntendedPath,
    openAdvisorModal,
  } = useApp();

  const [tab, setTab] = useState<DashTab>('overview');
  const [data, setData] = useState<UserDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [editName, setEditName] = useState(user?.fullName || '');
  const [editPhone, setEditPhone] = useState(user?.phone || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [savingPass, setSavingPass] = useState(false);

  const loadDashboard = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await api.getMyDashboard();
      setData(res);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در دریافت اطلاعات پنل.', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify, user]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      setIntendedPath('/dashboard');
      navigate('/auth', { replace: true });
      return;
    }
    setEditName(user.fullName);
    setEditPhone(user.phone || '');
    loadDashboard();
  }, [authLoading, user, loadDashboard, navigate, setIntendedPath]);

  if (authLoading) {
    return (
      <main className="max-w-[1280px] mx-auto px-4 sm:px-6 py-10 space-y-5">
        <div className="h-24 rounded-2xl bg-[#F4F4F2] animate-pulse" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-20 rounded-xl bg-[#F4F4F2] animate-pulse" />
          ))}
        </div>
        <div className="h-52 rounded-2xl bg-[#F7F7F5] animate-pulse" />
      </main>
    );
  }

  if (!user) return null;

  const isStaff = ['super_admin', 'listing_manager', 'advisor'].includes(user.role);
  const favProperties = properties.filter((p) => (data?.favoriteIds || []).includes(p.id));
  const userInitial = (user.fullName || 'ک').trim().charAt(0);

  const handleDeactivateListing = async (id: string) => {
    try {
      await api.updateMyProperty(id, { action: 'deactivate' });
      notify('آگهی شما غیرفعال شد.', 'info');
      loadDashboard();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'عملیات ناموفق بود.', 'error');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) {
      notify('نام و نام خانوادگی نمی‌تواند خالی باشد.', 'error');
      return;
    }
    setSavingProfile(true);
    try {
      const res = await api.updateProfile({
        fullName: editName.trim(),
        phone: editPhone.trim(),
      });
      setSession(getAuthToken(), res.user);
      notify('اطلاعات پروفایل با موفقیت ذخیره شد.', 'success');
      loadDashboard();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'خطا در ذخیره پروفایل.', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPass.length < 8) {
      notify('رمز عبور جدید باید حداقل ۸ کاراکتر باشد.', 'error');
      return;
    }
    setSavingPass(true);
    try {
      await api.changePassword({ currentPassword: currPass, newPassword: newPass });
      setCurrPass('');
      setNewPass('');
      notify('رمز عبور با موفقیت تغییر یافت.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'تغییر رمز عبور ناموفق بود.', 'error');
    } finally {
      setSavingPass(false);
    }
  };

  const handleDeleteSavedSearch = async (id: string) => {
    try {
      await api.deleteSavedSearch(id);
      notify('جستجوی ذخیره‌شده حذف شد.', 'info');
      loadDashboard();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'حذف ناموفق بود.', 'error');
    }
  };

  const menu: { id: DashTab; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
    { id: 'overview', label: 'داشبورد', icon: LayoutDashboard },
    { id: 'listings', label: 'آگهی‌های من', icon: Building2, count: data?.properties.length },
    { id: 'favorites', label: 'نشان‌شده‌ها', icon: Heart, count: favProperties.length },
    { id: 'viewings', label: 'بازدیدها', icon: Calendar, count: data?.viewings.length },
    { id: 'searches', label: 'جستجوهای ذخیره', icon: Bookmark, count: data?.savedSearches.length },
    { id: 'profile', label: 'اطلاعات حساب', icon: User },
    { id: 'security', label: 'امنیت و رمز', icon: Lock },
  ];

  return (
    <main className="bg-white pb-16">
      <YazdPageHero
        mode="subpage"
        leftAction="back"
        rightAction="favorites"
        backFallback="/"
        title={user.fullName}
        subtitle="مدیریت آگهی‌ها، نشان‌شده‌ها و درخواست‌های بازدید"
        breadcrumb={[{ label: 'خانه', href: '/' }, { label: 'حساب من' }]}
      />

      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-4 sm:pt-6 space-y-5 sm:space-y-6">
        {/* Clean Editorial Account Strip */}
        <section className="card-luxury p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 rounded-2xl bg-[#F4F4F2] border border-[#E5E5E0] text-[#18181B] flex items-center justify-center text-lg font-bold shrink-0">
              {userInitial}
            </div>
            <div className="min-w-0 space-y-0.5">
              <div className="text-[11px] font-semibold text-[#7D622D]">حساب فعال بام یزد</div>
              <div className="text-base font-bold text-[#18181B] truncate">{user.fullName}</div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-[#71717A] tabular-nums">
                {user.username && <span dir="ltr">@{user.username}</span>}
                {user.phone && <span dir="ltr">{toPersianDigits(user.phone)}</span>}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
            {isStaff && (
              <button
                type="button"
                onClick={() => navigate('/admin')}
                className="btn-secondary h-11 sm:h-10 px-4 text-xs"
              >
                <Shield className="w-4 h-4 text-[#7D622D]" />
                <span>پنل مدیریت</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/submit')}
              className={`btn-primary h-11 sm:h-10 px-4 text-xs ${isStaff ? '' : 'col-span-2 sm:col-span-1'}`}
            >
              <Plus className="w-4 h-4" />
              <span>ثبت ملک جدید</span>
            </button>
          </div>
        </section>

        {/* Mobile / Tablet Sleek Underline Scroll Tabs */}
        <nav
          aria-label="بخش‌های پنل کاربری"
          className="lg:hidden flex items-center gap-1 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0 border-b border-[#ECECE9]"
        >
          {menu.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative shrink-0 min-h-[44px] px-3 inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors ${
                  active
                    ? 'text-[#18181B] font-bold after:content-[""] after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:bg-[#C49B45] after:rounded-full'
                    : 'text-[#71717A] font-medium hover:text-[#18181B]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#9A7B3E]' : 'text-[#8A8A8F]'}`} />
                <span>{item.label}</span>
                {item.count !== undefined && item.count > 0 && (
                  <span className="text-[11px] tabular-nums opacity-75">
                    {toPersianDigits(item.count)}
                  </span>
                )}
              </button>
            );
          })}
          <button
            type="button"
            onClick={logout}
            className="shrink-0 min-h-[44px] px-3 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#991B1B] whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>خروج</span>
          </button>
        </nav>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:block lg:col-span-3 card-luxury p-2.5 space-y-1 sticky top-[116px]">
            {menu.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`w-full h-11 px-3.5 rounded-xl flex items-center justify-between gap-2 text-sm transition-colors border ${
                    active
                      ? 'bg-[#F7F7F5] border-[#E5E5E0] text-[#18181B] font-bold'
                      : 'border-transparent text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B] font-medium'
                  }`}
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Icon className={`w-4 h-4 ${active ? 'text-[#9A7B3E]' : 'text-[#8A8A8F]'}`} />
                    <span>{item.label}</span>
                  </span>
                  {item.count !== undefined && item.count > 0 && (
                    <span
                      className={`text-xs tabular-nums ${
                        active ? 'text-[#18181B] font-bold' : 'text-[#71717A]'
                      }`}
                    >
                      {toPersianDigits(item.count)}
                    </span>
                  )}
                </button>
              );
            })}

            <div className="border-t border-[#ECECE9] my-2 pt-2 space-y-1">
              <button
                type="button"
                onClick={() => navigate('/compare')}
                className="w-full h-11 px-3.5 rounded-xl flex items-center gap-2.5 text-sm font-medium text-[#52525B] hover:bg-[#F7F7F5] hover:text-[#18181B] transition-colors"
              >
                <GitCompareArrows className="w-4 h-4 text-[#8A8A8F]" />
                <span>مقایسه املاک</span>
              </button>
              <button
                type="button"
                onClick={logout}
                className="w-full h-11 px-3.5 rounded-xl flex items-center gap-2.5 text-sm font-medium text-[#991B1B] hover:bg-[#FEF2F2] transition-colors"
              >
                <LogOut className="w-4 h-4" />
                <span>خروج از حساب</span>
              </button>
            </div>
          </aside>

          {/* Main Workspace */}
          <section className="lg:col-span-9 space-y-5 sm:space-y-6 min-w-0">
            {loading ? (
              <div className="card-luxury p-5 sm:p-6 space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
                  {[1, 2, 3, 4].map((n) => (
                    <div key={n} className="h-20 rounded-xl bg-[#F4F4F2] animate-pulse" />
                  ))}
                </div>
                <div className="h-44 rounded-xl bg-[#F7F7F5] animate-pulse" />
              </div>
            ) : (
              <>
                {/* OVERVIEW */}
                {tab === 'overview' && data && (
                  <div className="space-y-5 sm:space-y-6">
                    {/* Clean 2x2 Mobile / 4-col Desktop KPI Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-0 sm:card-luxury sm:overflow-hidden sm:divide-x sm:divide-x-reverse sm:divide-[#ECECE9]">
                      {[
                        { label: 'آگهی‌های فعال', value: data.stats.activeListings, target: 'listings' as DashTab },
                        { label: 'در انتظار بررسی', value: data.stats.pendingListings, target: 'listings' as DashTab },
                        { label: 'ملک‌های نشان‌شده', value: data.stats.favoritesCount, target: 'favorites' as DashTab },
                        { label: 'درخواست‌های بازدید', value: data.stats.viewingsCount, target: 'viewings' as DashTab },
                      ].map((kpi) => (
                        <button
                          key={kpi.label}
                          type="button"
                          onClick={() => setTab(kpi.target)}
                          className="p-3.5 sm:p-5 text-right rounded-2xl sm:rounded-none border border-[#ECECE9] sm:border-0 bg-white hover:bg-[#F7F7F5] transition-colors space-y-1"
                        >
                          <div className="text-[11.5px] sm:text-xs text-[#71717A]">{kpi.label}</div>
                          <div className="text-2xl sm:text-3xl font-bold text-[#18181B] tabular-nums">
                            {toPersianDigits(kpi.value)}
                          </div>
                        </button>
                      ))}
                    </div>

                    {/* Recent Activities */}
                    <div className="card-luxury p-4 sm:p-6 space-y-3 sm:space-y-4">
                      <div className="flex items-center justify-between border-b border-[#ECECE9] pb-3">
                        <h2 className="text-[15px] sm:text-base font-bold text-[#18181B]">فعالیت‌های اخیر حساب</h2>
                        <span className="text-xs text-[#71717A] tabular-nums">
                          {toPersianDigits(data.activities.length)} رویداد
                        </span>
                      </div>

                      {data.activities.length === 0 ? (
                        <p className="text-xs sm:text-[13px] text-[#71717A] py-4 leading-7">
                          هنوز رویدادی در حساب شما ثبت نشده است. می‌توانید اولین ملک خود را ثبت یا املاک یزد را بررسی کنید.
                        </p>
                      ) : (
                        <ul className="divide-y divide-[#F0F0ED]">
                          {data.activities.map((act) => (
                            <li
                              key={act.id}
                              className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs sm:text-[13px]"
                            >
                              <div className="space-y-0.5">
                                <div className="font-bold text-[#18181B]">{act.title}</div>
                                <p className="text-[#52525B] leading-6">{act.detail}</p>
                              </div>
                              <span className="text-[11px] text-[#71717A] tabular-nums shrink-0" dir="ltr">
                                {new Date(act.createdAt).toLocaleDateString('fa-IR')}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}

                {/* MY LISTINGS */}
                {tab === 'listings' && data && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-[17px] sm:text-lg font-bold text-[#18181B]">آگهی‌های ثبت‌شده من</h2>
                        <p className="text-xs text-[#71717A] mt-0.5">
                          وضعیت بررسی و انتشار فایل‌های ارسالی شما در املاک بام یزد
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate('/submit')}
                        className="btn-primary h-10 px-4 text-xs"
                      >
                        <Plus className="w-4 h-4" />
                        <span>ثبت ملک جدید</span>
                      </button>
                    </div>

                    {data.properties.length === 0 ? (
                      <EmptyState
                        title="هنوز ملکی ثبت نکرده‌اید"
                        description="با استفاده از فرم هوشمند ثبت ملک، آگهی خود را در چند گام برای بررسی مشاوران بام یزد ارسال کنید."
                        actionLabel="ثبت اولین ملک"
                        onAction={() => navigate('/submit')}
                      />
                    ) : (
                      <div className="card-luxury divide-y divide-[#ECECE9]">
                        {data.properties.map((p) => (
                          <div
                            key={p.id}
                            className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5"
                          >
                            <div className="space-y-1.5 min-w-0">
                              <div className="text-xs text-[#71717A] flex items-center gap-2 flex-wrap">
                                <span className="inline-flex items-center gap-1.5 font-semibold text-[#18181B]">
                                  <span
                                    className={`w-2 h-2 rounded-full ${PROPERTY_STATUS_DOT[p.status]}`}
                                  />
                                  {PROPERTY_STATUS_LABELS[p.status]}
                                </span>
                                <span>·</span>
                                <span>{PROPERTY_TYPE_LABELS[p.propertyType]}</span>
                                <span>·</span>
                                <span>{DEAL_TYPE_LABELS[p.dealType]}</span>
                                <span>·</span>
                                <span className="tabular-nums text-[#71717A]">{p.trackingCode}</span>
                              </div>

                              <h3 className="text-[15px] sm:text-base font-bold text-[#18181B] truncate">
                                {p.title}
                              </h3>

                              <div className="text-xs text-[#52525B] flex flex-wrap items-center gap-2">
                                <span>{p.neighborhood}</span>
                                <span>·</span>
                                <span className="font-semibold text-[#18181B] tabular-nums">
                                  {formatPropertyPrimaryPrice(p)}
                                </span>
                              </div>

                              {p.revisionReason && (
                                <div className="text-xs text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] px-3 py-2 rounded-xl mt-2">
                                  توضیح مدیریت جهت اصلاح: {p.revisionReason}
                                </div>
                              )}
                            </div>

                            <div className="grid grid-cols-2 sm:flex items-center gap-2 shrink-0">
                              {p.status === 'published' && (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/property/${p.slug || p.id}`)}
                                  className="btn-secondary h-10 px-3.5 text-xs"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  <span>مشاهده آگهی</span>
                                </button>
                              )}
                              {p.status !== 'inactive' && p.status !== 'archived' && (
                                <button
                                  type="button"
                                  onClick={() => handleDeactivateListing(p.id)}
                                  className="h-10 px-3.5 rounded-xl border border-[#FECACA] text-xs font-semibold text-[#991B1B] hover:bg-[#FEF2F2] transition-colors"
                                >
                                  غیرفعال‌سازی
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* FAVORITES */}
                {tab === 'favorites' && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-[17px] sm:text-lg font-bold text-[#18181B]">ملک‌های نشان‌شده</h2>
                      <p className="text-xs text-[#71717A] mt-0.5">
                        فایل‌هایی که برای بررسی و مقایسه بیشتر ذخیره کرده‌اید
                      </p>
                    </div>

                    {favProperties.length === 0 ? (
                      <EmptyState
                        title="ملک نشان‌شده‌ای ندارید"
                        description="آگهی‌های موردعلاقه خود را از صفحه جستجو نشان‌گذاری کنید."
                        actionLabel="جستجوی املاک"
                        onAction={() => navigate('/search')}
                      />
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                        {favProperties.map((p) => (
                          <PropertyCard key={p.id} property={p} variant="vertical" />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* VIEWINGS */}
                {tab === 'viewings' && data && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-[17px] sm:text-lg font-bold text-[#18181B]">درخواست‌های بازدید و مشاوره</h2>
                      <p className="text-xs text-[#71717A] mt-0.5">
                        پیگیری وضعیت هماهنگی زمان بازدید با مشاوران بام یزد
                      </p>
                    </div>

                    {data.viewings.length === 0 ? (
                      <EmptyState
                        title="درخواستی ثبت نشده است"
                        description="از صفحه جزئیات هر ملک می‌توانید درخواست بازدید حضوری یا تماس تلفنی ثبت کنید."
                        actionLabel="مشاهده آگهی‌ها"
                        onAction={() => navigate('/search')}
                      />
                    ) : (
                      <div className="card-luxury divide-y divide-[#ECECE9]">
                        {data.viewings.map((v) => {
                          const matchedAdvisor = advisors.find(
                            (a) => a.id === v.advisorId || a.fullName === v.advisorName
                          );
                          return (
                            <div key={v.id} className="p-4 sm:p-5 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="font-bold text-sm text-[#18181B]">
                                  {v.propertyTitle || 'درخواست مشاوره عمومی'}
                                </div>
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
                                  <span
                                    className={`w-2 h-2 rounded-full ${VIEWING_STATUS_DOT[v.status]}`}
                                  />
                                  {VIEWING_STATUS_LABELS[v.status]}
                                </span>
                              </div>

                              <div className="text-xs text-[#52525B] flex flex-wrap items-center gap-x-4 gap-y-1.5">
                                <span className="tabular-nums">کد پیگیری: {v.trackingCode}</span>
                                <span>
                                  زمان پیشنهادی: {v.preferredDate} — {v.preferredSlot}
                                </span>
                                {v.advisorName && (
                                  <button
                                    type="button"
                                    onClick={() => openAdvisorModal(matchedAdvisor || v.advisorId)}
                                    className="inline-flex items-center gap-1 font-semibold text-[#18181B] hover:text-[#7D622D] underline decoration-[#C49B45]/60 underline-offset-4"
                                  >
                                    <Phone className="w-3 h-3 text-[#9A7B3E]" />
                                    <span>مشاور: {v.advisorName}</span>
                                  </button>
                                )}
                              </div>

                              {v.confirmedSlot && (
                                <div className="text-xs font-semibold text-[#2B6B45]">
                                  زمان هماهنگ‌شده توسط مشاور: {v.confirmedSlot}
                                </div>
                              )}

                              {v.advisorNotes && (
                                <div className="text-xs text-[#3F3F46] border-r-2 border-[#C49B45] pr-3 py-0.5 leading-6">
                                  یادداشت مشاور: {v.advisorNotes}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* SAVED SEARCHES */}
                {tab === 'searches' && data && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-[17px] sm:text-lg font-bold text-[#18181B]">جستجوهای ذخیره‌شده</h2>
                      <p className="text-xs text-[#71717A] mt-0.5">
                        دسترسی سریع به فیلترهای پرتکرار شما
                      </p>
                    </div>

                    {data.savedSearches.length === 0 ? (
                      <EmptyState
                        title="جستجوی ذخیره‌شده‌ای ندارید"
                        description="پس از تنظیم فیلترها در صفحه جستجو، دکمه «ذخیره این جستجو» را بزنید تا همیشه سریع به آن دسترسی داشته باشید."
                        actionLabel="رفتن به جستجو"
                        onAction={() => navigate('/search')}
                      />
                    ) : (
                      <div className="card-luxury divide-y divide-[#ECECE9]">
                        {data.savedSearches.map((s) => (
                          <div
                            key={s.id}
                            className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div>
                              <div className="text-sm font-bold text-[#18181B]">{s.name}</div>
                              <div className="text-xs text-[#71717A] mt-0.5 tabular-nums">
                                ذخیره‌شده در {new Date(s.createdAt).toLocaleDateString('fa-IR')}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  const qs = serializeFiltersToQuery(s.filters);
                                  navigate(qs ? `/search?${qs}` : '/search');
                                }}
                                className="btn-primary h-10 px-4 text-xs flex-1 sm:flex-initial"
                              >
                                اجرای جستجو
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSavedSearch(s.id)}
                                aria-label={`حذف جستجوی ${s.name}`}
                                className="w-10 h-10 rounded-xl border border-[#E5E5E0] text-[#991B1B] hover:bg-[#FEF2F2] flex items-center justify-center transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* PROFILE */}
                {tab === 'profile' && (
                  <form
                    onSubmit={handleSaveProfile}
                    className="card-luxury p-5 sm:p-7 space-y-5 max-w-xl"
                  >
                    <div className="border-b border-[#ECECE9] pb-3.5">
                      <h2 className="text-[17px] sm:text-lg font-bold text-[#18181B]">اطلاعات حساب کاربری</h2>
                      <p className="text-xs text-[#71717A] mt-0.5">
                        به‌روزرسانی نام نمایشی و شماره موبایل هماهنگی
                      </p>
                    </div>

                    <div className="space-y-4">
                      {user.username && (
                        <div>
                          <label
                            htmlFor="prof-username"
                            className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
                          >
                            نام کاربری (شناسه ورود)
                          </label>
                          <input
                            id="prof-username"
                            type="text"
                            dir="ltr"
                            readOnly
                            value={user.username}
                            className="input-luxury h-12 sm:h-11 px-3.5 text-sm text-left bg-[#F7F7F5] text-[#52525B]"
                          />
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor="prof-name"
                          className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
                        >
                          نام و نام خانوادگی
                        </label>
                        <input
                          id="prof-name"
                          type="text"
                          required
                          autoComplete="name"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="input-luxury h-12 sm:h-11 px-3.5 text-sm"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="prof-phone"
                          className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
                        >
                          شماره موبایل ({user.phoneVerified ? 'تأییدشده' : 'ثبت‌شده جهت هماهنگی'})
                        </label>
                        <input
                          id="prof-phone"
                          type="tel"
                          dir="ltr"
                          autoComplete="tel"
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                          placeholder="0913..."
                          className="input-luxury h-12 sm:h-11 px-3.5 text-sm text-left tabular-nums"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="btn-primary h-12 sm:h-11 px-6 text-sm w-full sm:w-auto"
                    >
                      {savingProfile ? 'در حال ذخیره...' : 'ذخیره تغییرات'}
                    </button>
                  </form>
                )}

                {/* SECURITY */}
                {tab === 'security' && (
                  <form
                    onSubmit={handleChangePassword}
                    className="card-luxury p-5 sm:p-7 space-y-5 max-w-xl"
                  >
                    <div className="border-b border-[#ECECE9] pb-3.5">
                      <h2 className="text-[17px] sm:text-lg font-bold text-[#18181B]">امنیت حساب و رمز عبور</h2>
                      <p className="text-xs text-[#71717A] mt-0.5 leading-6">
                        برای امنیت بیشتر، از ترکیب حروف و اعداد با حداقل ۸ کاراکتر استفاده کنید. نشست ورود شما روی این دستگاه فعال باقی می‌ماند.
                      </p>
                    </div>

                    <div className="space-y-4">
                      <div>
                        <label
                          htmlFor="sec-curr"
                          className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
                        >
                          رمز عبور فعلی
                        </label>
                        <input
                          id="sec-curr"
                          type="password"
                          dir="ltr"
                          autoComplete="current-password"
                          required
                          value={currPass}
                          onChange={(e) => setCurrPass(e.target.value)}
                          className="input-luxury h-12 sm:h-11 px-3.5 text-sm text-left"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="sec-new"
                          className="block text-xs font-semibold text-[#3F3F46] mb-1.5"
                        >
                          رمز عبور جدید (حداقل ۸ کاراکتر)
                        </label>
                        <input
                          id="sec-new"
                          type="password"
                          dir="ltr"
                          autoComplete="new-password"
                          required
                          minLength={8}
                          value={newPass}
                          onChange={(e) => setNewPass(e.target.value)}
                          className="input-luxury h-12 sm:h-11 px-3.5 text-sm text-left"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={savingPass}
                      className="btn-primary h-12 sm:h-11 px-6 text-sm w-full sm:w-auto"
                    >
                      {savingPass ? 'در حال به‌روزرسانی...' : 'به‌روزرسانی رمز عبور'}
                    </button>
                  </form>
                )}
              </>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
