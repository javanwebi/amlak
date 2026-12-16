import type {
  AdvisorRecord,
  AuditLogRecord,
  ContactMessageRecord,
  HeroSlideRecord,
  NeighborhoodRecord,
  OwnerRecord,
  PropertyRecord,
  PropertyReportRecord,
  PropertyTour3D,
  PropertyType,
  PublicProperty,
  PublicUser,
  SavedSearchRecord,
  ShotAnalysisResult,
  TourShotPrompt,
  UserActivityRecord,
  UserRole,
  ViewingRequestRecord,
} from '../types';
import type { AiConsultantResponse } from '../utils/aiConsultantLogic';
import type { CapturedRoomInput } from '../utils/tour3dLogic';
import type {
  NonInteractiveVideoAsset,
  TourProcessingJob,
  TourScene,
  TourSceneType,
  TourValidationResult,
  VirtualTourRecord,
} from '../tour360/types';

// Keep Bearer token strictly in memory (never localStorage/sessionStorage)
let authTokenInMemory: string | null = null;

export function setAuthToken(token: string | null): void {
  authTokenInMemory = token;
}

export function getAuthToken(): string | null {
  return authTokenInMemory;
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (authTokenInMemory) {
    headers.set('Authorization', `Bearer ${authTokenInMemory}`);
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : 'خطایی در ارتباط با سرور رخ داد.');
  }
  return data as T;
}

export interface BootstrapResponse {
  advisors: AdvisorRecord[];
  neighborhoods: NeighborhoodRecord[];
  heroSlides: HeroSlideRecord[];
  adminSetupRequired: boolean;
  adminPasscodeEnabled: boolean;
}

export interface UserDashboardResponse {
  stats: {
    activeListings: number;
    pendingListings: number;
    favoritesCount: number;
    viewingsCount: number;
  };
  properties: PropertyRecord[];
  favoriteIds: string[];
  viewings: ViewingRequestRecord[];
  savedSearches: SavedSearchRecord[];
  activities: UserActivityRecord[];
}

export interface AdminOverviewResponse {
  stats: {
    activeProperties: number;
    pendingReview: number;
    needsRevision: number;
    inactiveProperties: number;
    newViewings: number;
    totalOwners: number;
  };
  properties: PropertyRecord[];
  owners: OwnerRecord[];
  advisors: AdvisorRecord[];
  viewings: ViewingRequestRecord[];
  contactMessages: ContactMessageRecord[];
  reports: PropertyReportRecord[];
  heroSlides: HeroSlideRecord[];
  neighborhoods: NeighborhoodRecord[];
  users: PublicUser[];
  auditLogs: AuditLogRecord[];
}

export const api = {
  getBootstrap: () => request<BootstrapResponse>('/api/bootstrap'),

  getProperties: () => request<{ properties: PublicProperty[] }>('/api/properties'),

  getProperty: (idOrSlug: string) =>
    request<{ property: PublicProperty }>(`/api/properties/${encodeURIComponent(idOrSlug)}`),

  submitProperty: (payload: Record<string, unknown>) =>
    request<{ id: string; trackingCode: string; status: string; message: string }>(
      '/api/properties',
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  uploadImage: (payload: { dataUrl: string; fileName: string; isPrivate?: boolean }) =>
    request<{ id: string; url: string; name: string }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitViewing: (payload: Record<string, unknown>) =>
    request<{ request: ViewingRequestRecord; message: string }>('/api/viewings', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  submitContact: (payload: Record<string, unknown>) =>
    request<{ ok: boolean; id: string }>('/api/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  reportProperty: (id: string, payload: { reason: string; details: string }) =>
    request<{ ok: boolean }>(`/api/properties/${encodeURIComponent(id)}/report`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  askAiConsultant: (messages: { role: 'user' | 'assistant'; content: string }[]) =>
    request<AiConsultantResponse>('/api/ai/consultant', {
      method: 'POST',
      body: JSON.stringify({ messages }),
    }),

  planAiTour: (payload: {
    propertyType: PropertyType;
    bedrooms?: number;
    bathrooms?: number;
    buildingArea?: number;
    landArea?: number;
    amenities?: string[];
    title?: string;
  }) =>
    request<{ shots: TourShotPrompt[]; guidanceSummary: string }>('/api/ai/tour/plan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  analyzeAiTourShot: (payload: {
    imageDataUrl: string;
    shot: TourShotPrompt;
    propertyType: PropertyType;
  }) =>
    request<{ analysis: ShotAnalysisResult }>('/api/ai/tour/analyze-shot', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  buildAiTourModel: (payload: {
    propertyType: PropertyType;
    title?: string;
    buildingArea?: number;
    capturedRooms: CapturedRoomInput[];
  }) =>
    request<{ tour3d: PropertyTour3D }>('/api/ai/tour/build-model', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Auth
  me: () => request<{ user: PublicUser | null }>('/api/auth/me'),

  register: (payload: { fullName: string; email: string; password: string; phone?: string }) =>
    request<{ token: string; user: PublicUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { email: string; password: string }) =>
    request<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  claimAdmin: (payload: { fullName: string; email: string; password: string; phone?: string }) =>
    request<{ token: string; user: PublicUser }>('/api/auth/admin-setup', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  loginAdminPasscode: (passcode: string) =>
    request<{ token: string; user: PublicUser }>('/api/auth/admin-passcode-login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }),

  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  changePassword: (payload: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/auth/password', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // User Dashboard
  getMyDashboard: () => request<UserDashboardResponse>('/api/my/dashboard'),

  updateProfile: (payload: { fullName: string; phone: string }) =>
    request<{ user: PublicUser }>('/api/my/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  toggleFavorite: (propertyId: string) =>
    request<{ favorited: boolean }>(`/api/my/favorites/${encodeURIComponent(propertyId)}`, {
      method: 'POST',
    }),

  saveSearch: (payload: { name: string; filters: Record<string, unknown> }) =>
    request<{ savedSearch: SavedSearchRecord }>('/api/my/saved-searches', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteSavedSearch: (id: string) =>
    request<{ ok: boolean }>(`/api/my/saved-searches/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  updateMyProperty: (id: string, payload: Record<string, unknown>) =>
    request<{ property: PropertyRecord }>(`/api/my/properties/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  // Admin
  getAdminOverview: () => request<AdminOverviewResponse>('/api/admin/overview'),

  adminUpdateProperty: (id: string, payload: Record<string, unknown>) =>
    request<{ property: PropertyRecord }>(`/api/admin/properties/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminDeleteProperty: (id: string) =>
    request<{ ok: boolean }>(`/api/admin/properties/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  adminUpdateViewing: (id: string, payload: Record<string, unknown>) =>
    request<{ viewing: ViewingRequestRecord }>(`/api/admin/viewings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminAddNeighborhood: (payload: { name: string; district: string; lat?: number; lng?: number }) =>
    request<{ neighborhood: NeighborhoodRecord }>('/api/admin/neighborhoods', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminUpdateSlide: (id: string, payload: { title?: string; subtitle?: string; active?: boolean }) =>
    request<{ slide: HeroSlideRecord }>(`/api/admin/hero-slides/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  adminUpdateUserRole: (id: string, payload: { role?: UserRole; active?: boolean }) =>
    request<{ user: PublicUser }>(`/api/admin/users/${encodeURIComponent(id)}/role`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  downloadAdminCsv: async () => {
    const headers = new Headers();
    if (authTokenInMemory) headers.set('Authorization', `Bearer ${authTokenInMemory}`);
    const res = await fetch('/api/admin/reports/csv', { headers });
    if (!res.ok) throw new Error('خطا در دریافت فایل گزارش CSV');
    return res.blob();
  },

  // 360° Virtual Walkthrough Tours (Lazy-loaded on demand only)
  getVirtualToursSummary: () =>
    request<{
      tours: {
        id: string;
        propertyId: string;
        agencyId: string;
        agencyName: string;
        status: 'draft' | 'published';
        sceneCount: number;
        hasRequiredEntrance: boolean;
        validation: TourValidationResult;
        updatedAt: string;
      }[];
    }>('/api/tours'),

  getVirtualTour: (propertyId: string) =>
    request<{
      tour: VirtualTourRecord;
      exists: boolean;
      validation: TourValidationResult;
    }>(`/api/tours/${encodeURIComponent(propertyId)}`),

  saveVirtualTour: (propertyId: string, payload: Partial<VirtualTourRecord>) =>
    request<{ tour: VirtualTourRecord; validation: TourValidationResult }>(
      `/api/tours/${encodeURIComponent(propertyId)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  uploadTourScenePanorama: (
    propertyId: string,
    payload: {
      dataUrl: string;
      sceneId: string;
      sceneType: TourSceneType;
      title: string;
      mapX?: number;
      mapY?: number;
    }
  ) =>
    request<{
      scene: TourScene;
      tour: VirtualTourRecord;
      job: TourProcessingJob;
      ratioCheck: { isSpherical2to1: boolean; ratio: number; feedback: string };
      validation: TourValidationResult;
    }>(`/api/tours/${encodeURIComponent(propertyId)}/scenes/upload`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadTourVideo: (
    propertyId: string,
    payload: { dataUrl: string; title: string; is360Video: boolean }
  ) =>
    request<{ video: NonInteractiveVideoAsset; tour: VirtualTourRecord }>(
      `/api/tours/${encodeURIComponent(propertyId)}/videos/upload`,
      { method: 'POST', body: JSON.stringify(payload) }
    ),

  getTourProcessingJob: (propertyId: string, jobId: string) =>
    request<{ job: TourProcessingJob }>(
      `/api/tours/${encodeURIComponent(propertyId)}/jobs/${encodeURIComponent(jobId)}`
    ),

  publishVirtualTour: (propertyId: string, status: 'published' | 'draft' = 'published') =>
    request<{ tour: VirtualTourRecord; validation: TourValidationResult }>(
      `/api/tours/${encodeURIComponent(propertyId)}/publish`,
      { method: 'POST', body: JSON.stringify({ status }) }
    ),

  deleteTourScene: (propertyId: string, sceneId: string) =>
    request<{ tour: VirtualTourRecord; validation: TourValidationResult }>(
      `/api/tours/${encodeURIComponent(propertyId)}/scenes/${encodeURIComponent(sceneId)}`,
      { method: 'DELETE' }
    ),
};
