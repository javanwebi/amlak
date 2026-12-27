import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setAuthToken } from '../api/client';
import type {
  AdvisorRecord,
  HeroSlideRecord,
  NeighborhoodRecord,
  PublicProperty,
  PublicUser,
} from '../types';
import { BRAND_ADVISORS_PUBLIC } from '../utils/propertyLogic';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  text: string;
}

export interface AdvisorContactTarget {
  id: string;
  fullName: string;
  phone: string;
  roleTitle?: string;
  bio?: string;
}

interface ViewingModalState {
  open: boolean;
  property?: PublicProperty | null;
  advisorId?: string;
}

interface AdvisorModalState {
  open: boolean;
  advisor: AdvisorContactTarget | null;
  property?: PublicProperty | null;
}

interface AppContextValue {
  pathname: string;
  search: string;
  navigate: (to: string, opts?: { replace?: boolean }) => void;
  goBackOr: (fallback: string) => void;
  user: PublicUser | null;
  authLoading: boolean;
  adminSetupRequired: boolean;
  adminPasscodeEnabled: boolean;
  setSession: (token: string | null, user: PublicUser | null) => void;
  logout: () => Promise<void>;
  refreshBootstrap: () => Promise<void>;
  advisors: AdvisorRecord[];
  neighborhoods: NeighborhoodRecord[];
  heroSlides: HeroSlideRecord[];
  properties: PublicProperty[];
  propertiesLoading: boolean;
  propertiesError: string | null;
  refreshProperties: () => Promise<void>;
  favoriteIds: string[];
  toggleFavorite: (propertyId: string) => Promise<void>;
  compareIds: string[];
  toggleCompare: (propertyId: string) => void;
  clearCompare: () => void;
  toasts: ToastMessage[];
  notify: (text: string, type?: ToastMessage['type']) => void;
  dismissToast: (id: string) => void;
  viewingModal: ViewingModalState;
  openViewingModal: (opts?: { property?: PublicProperty | null; advisorId?: string }) => void;
  closeViewingModal: () => void;
  advisorModal: AdvisorModalState;
  openAdvisorModal: (
    advisorOrId?: AdvisorContactTarget | string | null,
    opts?: { property?: PublicProperty | null }
  ) => void;
  closeAdvisorModal: () => void;
  aiConsultantOpen: boolean;
  openAiConsultant: () => void;
  closeAiConsultant: () => void;
  intendedPath: string | null;
  setIntendedPath: (path: string | null) => void;
}

const LOCAL_FAV_KEY = 'bamyazd_local_favorites_v1';
const LOCAL_COMPARE_KEY = 'bamyazd_compare_ids_v1';
export const LAST_USERNAME_KEY = 'bamyazd_last_username_v1';

const AppContext = createContext<AppContextValue | null>(null);

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

function asStringIds(value: unknown): string[] {
  return asArray<unknown>(value).filter((item): item is string => typeof item === 'string');
}

function normalizeProperties(value: unknown): PublicProperty[] {
  return asArray<PublicProperty>(value)
    .filter((item) => item && typeof item === 'object')
    .map((item) => ({
      ...item,
      images: Array.isArray(item.images) ? item.images : [],
      amenities: Array.isArray(item.amenities) ? item.amenities : [],
    }));
}

function readLocalIds(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');
  const [search, setSearch] = useState<string>(() => window.location.search || '');
  const [user, setUser] = useState<PublicUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [adminSetupRequired, setAdminSetupRequired] = useState<boolean>(false);
  const [adminPasscodeEnabled, setAdminPasscodeEnabled] = useState<boolean>(false);

  const [advisors, setAdvisors] = useState<AdvisorRecord[]>([]);
  const [neighborhoods, setNeighborhoods] = useState<NeighborhoodRecord[]>([]);
  const [heroSlides, setHeroSlides] = useState<HeroSlideRecord[]>([]);

  const [properties, setProperties] = useState<PublicProperty[]>([]);
  const [propertiesLoading, setPropertiesLoading] = useState<boolean>(true);
  const [propertiesError, setPropertiesError] = useState<string | null>(null);

  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => readLocalIds(LOCAL_FAV_KEY));
  const [compareIds, setCompareIds] = useState<string[]>(() => readLocalIds(LOCAL_COMPARE_KEY).slice(0, 3));
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [viewingModal, setViewingModal] = useState<ViewingModalState>({ open: false });
  const [advisorModal, setAdvisorModal] = useState<AdvisorModalState>({
    open: false,
    advisor: null,
    property: null,
  });
  const [aiConsultantOpen, setAiConsultantOpen] = useState<boolean>(false);
  const [intendedPath, setIntendedPath] = useState<string | null>(null);

  const notify = useCallback((text: string, type: ToastMessage['type'] = 'info') => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    const url = new URL(to, window.location.origin);
    if (opts?.replace) {
      window.history.replaceState({}, '', url.pathname + url.search);
    } else {
      window.history.pushState({}, '', url.pathname + url.search);
    }
    setPathname(url.pathname);
    setSearch(url.search);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const goBackOr = useCallback(
    (fallback: string) => {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        navigate(fallback);
      }
    },
    [navigate]
  );

  useEffect(() => {
    const onPop = () => {
      setPathname(window.location.pathname || '/');
      setSearch(window.location.search || '');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const refreshBootstrap = useCallback(async () => {
    try {
      const data = await api.getBootstrap();
      setAdvisors(asArray<AdvisorRecord>(data?.advisors));
      setNeighborhoods(asArray<NeighborhoodRecord>(data?.neighborhoods));
      setHeroSlides(asArray<HeroSlideRecord>(data?.heroSlides));
      setAdminSetupRequired(data.adminSetupRequired);
      setAdminPasscodeEnabled(data.adminPasscodeEnabled);
    } catch {
      // Keep UI functional even if bootstrap retries
    }
  }, []);

  const refreshProperties = useCallback(async () => {
    setPropertiesLoading(true);
    setPropertiesError(null);
    try {
      const data = await api.getProperties();
      setProperties(normalizeProperties(data?.properties));
    } catch (err) {
      setPropertiesError(err instanceof Error ? err.message : 'خطا در دریافت فهرست املاک.');
    } finally {
      setPropertiesLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshBootstrap();
    refreshProperties();
    let active = true;
    api
      .me()
      .then((res) => {
        if (!active) return;
        if (res.user) {
          setUser(res.user);
          if (res.user.username) {
            try {
              localStorage.setItem(LAST_USERNAME_KEY, res.user.username);
            } catch {
              // ignore
            }
          }
          api
            .getMyDashboard()
            .then((dash) => {
              if (active) setFavoriteIds(asStringIds(dash?.favoriteIds));
            })
            .catch(() => {});
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshBootstrap, refreshProperties]);

  const setSession = useCallback(
    (token: string | null, nextUser: PublicUser | null) => {
      setAuthToken(token);
      setUser(nextUser);
      if (nextUser?.username) {
        try {
          localStorage.setItem(LAST_USERNAME_KEY, nextUser.username);
        } catch {
          // ignore
        }
      }
      if (nextUser) {
        api
          .getMyDashboard()
          .then((dash) => {
            setFavoriteIds(asStringIds(dash?.favoriteIds));
          })
          .catch(() => {});
      } else {
        setFavoriteIds(readLocalIds(LOCAL_FAV_KEY));
      }
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
    setFavoriteIds(readLocalIds(LOCAL_FAV_KEY));
    notify('از حساب کاربری خود خارج شدید.', 'info');
    if (pathname.startsWith('/dashboard') || pathname.startsWith('/admin')) {
      navigate('/');
    }
  }, [navigate, notify, pathname]);

  const toggleFavorite = useCallback(
    async (propertyId: string) => {
      if (user) {
        try {
          const res = await api.toggleFavorite(propertyId);
          setFavoriteIds((prev) =>
            res.favorited
              ? Array.from(new Set([propertyId, ...prev]))
              : prev.filter((id) => id !== propertyId)
          );
          notify(
            res.favorited ? 'ملک به فهرست نشان‌شده‌ها اضافه شد.' : 'ملک از نشان‌شده‌ها حذف شد.',
            'success'
          );
        } catch (err) {
          notify(err instanceof Error ? err.message : 'خطا در ثبت علاقه‌مندی.', 'error');
        }
        return;
      }

      setFavoriteIds((prev) => {
        const exists = prev.includes(propertyId);
        const next = exists ? prev.filter((id) => id !== propertyId) : [propertyId, ...prev];
        try {
          localStorage.setItem(LOCAL_FAV_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        notify(
          exists ? 'ملک از فهرست نشان‌شده‌ها حذف شد.' : 'ملک به‌صورت موقت نشان‌گذاری شد.',
          'success'
        );
        return next;
      });
    },
    [notify, user]
  );

  const toggleCompare = useCallback(
    (propertyId: string) => {
      setCompareIds((prev) => {
        if (prev.includes(propertyId)) {
          const next = prev.filter((id) => id !== propertyId);
          localStorage.setItem(LOCAL_COMPARE_KEY, JSON.stringify(next));
          return next;
        }
        if (prev.length >= 3) {
          notify('حداکثر سه ملک را می‌توان هم‌زمان مقایسه کرد.', 'info');
          return prev;
        }
        const next = [...prev, propertyId];
        localStorage.setItem(LOCAL_COMPARE_KEY, JSON.stringify(next));
        notify('ملک به فهرست مقایسه اضافه شد.', 'success');
        return next;
      });
    },
    [notify]
  );

  const clearCompare = useCallback(() => {
    setCompareIds([]);
    localStorage.removeItem(LOCAL_COMPARE_KEY);
  }, []);

  const openViewingModal = useCallback(
    (opts?: { property?: PublicProperty | null; advisorId?: string }) => {
      setViewingModal({
        open: true,
        property: opts?.property ?? null,
        advisorId: opts?.advisorId,
      });
    },
    []
  );

  const closeViewingModal = useCallback(() => {
    setViewingModal({ open: false, property: null, advisorId: undefined });
  }, []);

  const openAdvisorModal = useCallback(
    (
      advisorOrId?: AdvisorContactTarget | string | null,
      opts?: { property?: PublicProperty | null }
    ) => {
      const pool: AdvisorContactTarget[] =
        advisors.length > 0
          ? advisors
          : BRAND_ADVISORS_PUBLIC.map((a) => ({
              id: a.id,
              fullName: a.fullName,
              phone: a.phone,
              roleTitle: a.roleTitle,
            }));

      let resolved: AdvisorContactTarget | null = null;
      if (typeof advisorOrId === 'string') {
        resolved =
          pool.find(
            (a) =>
              a.id === advisorOrId ||
              a.fullName.includes(advisorOrId) ||
              a.phone === advisorOrId
          ) || pool[0] || null;
      } else if (advisorOrId && typeof advisorOrId === 'object') {
        resolved = advisorOrId;
      } else {
        resolved = pool[0] || null;
      }

      setAdvisorModal({
        open: true,
        advisor: resolved,
        property: opts?.property ?? null,
      });
    },
    [advisors]
  );

  const closeAdvisorModal = useCallback(() => {
    setAdvisorModal({ open: false, advisor: null, property: null });
  }, []);

  const openAiConsultant = useCallback(() => {
    setAiConsultantOpen(true);
  }, []);

  const closeAiConsultant = useCallback(() => {
    setAiConsultantOpen(false);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      pathname,
      search,
      navigate,
      goBackOr,
      user,
      authLoading,
      adminSetupRequired,
      adminPasscodeEnabled,
      setSession,
      logout,
      refreshBootstrap,
      advisors,
      neighborhoods,
      heroSlides,
      properties,
      propertiesLoading,
      propertiesError,
      refreshProperties,
      favoriteIds,
      toggleFavorite,
      compareIds,
      toggleCompare,
      clearCompare,
      toasts,
      notify,
      dismissToast,
      viewingModal,
      openViewingModal,
      closeViewingModal,
      advisorModal,
      openAdvisorModal,
      closeAdvisorModal,
      aiConsultantOpen,
      openAiConsultant,
      closeAiConsultant,
      intendedPath,
      setIntendedPath,
    }),
    [
      pathname,
      search,
      navigate,
      goBackOr,
      user,
      authLoading,
      adminSetupRequired,
      adminPasscodeEnabled,
      setSession,
      logout,
      refreshBootstrap,
      advisors,
      neighborhoods,
      heroSlides,
      properties,
      propertiesLoading,
      propertiesError,
      refreshProperties,
      favoriteIds,
      toggleFavorite,
      compareIds,
      toggleCompare,
      clearCompare,
      toasts,
      notify,
      dismissToast,
      viewingModal,
      openViewingModal,
      closeViewingModal,
      advisorModal,
      openAdvisorModal,
      closeAdvisorModal,
      aiConsultantOpen,
      openAiConsultant,
      closeAiConsultant,
      intendedPath,
    ]
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
