import type {
  AdvisorRecord,
  AuditLogRecord,
  ContactMessageRecord,
  HeroSlideRecord,
  NeighborhoodRecord,
  OwnerRecord,
  PropertyRecord,
  PropertyReportRecord,
  PublicProperty,
  PublicUser,
  SavedSearchRecord,
  UserActivityRecord,
  UserRole,
  ViewingRequestRecord,
} from '../types';
import type { AiConsultantResponse } from '../utils/aiConsultantLogic';
import type {
  CaptureRingType,
  CapturedFrameMetrics,
  CapturedFrameRecord,
  TourCaptureSession,
  TourProcessingJob,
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
  headers.set('X-Requested-With', 'BamYazd');
  if (authTokenInMemory) {
    headers.set('Authorization', `Bearer ${authTokenInMemory}`);
  }
  const res = await fetch(url, { ...options, headers, credentials: 'include' });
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
    request<{
      id: string;
      trackingCode: string;
      status: string;
      hasDraftTourPromoted?: boolean;
      message: string;
    }>('/api/properties', { method: 'POST', body: JSON.stringify(payload) }),

  uploadImage: (payload: { dataUrl: string; fileName: string; isPrivate?: boolean }) =>
    request<{ id: string; url: string; name: string }>('/api/uploads', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadSpatialAsset: (propertyId: string, payload: { modelBase64: string; manifestBase64: string }) =>
    request<{
      model: { id: string; url: string; size: number; mime: string };
      manifest: { id: string; url: string; size: number; mime: string };
    }>(`/api/tours/${encodeURIComponent(propertyId)}/spatial-assets`, {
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

  // Auth
  me: () => request<{ user: PublicUser | null }>('/api/auth/me'),

  register: (payload: {
    fullName: string;
    phone: string;
    username: string;
    password: string;
    email?: string;
  }) =>
    request<{ token: string; user: PublicUser }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { username: string; password: string }) =>
    request<{ token: string; user: PublicUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  requestPasswordReset: (payload: { identifier?: string; phone?: string; note?: string }) =>
    request<{ ok: boolean; message: string }>('/api/auth/forgot-password-request', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  claimAdmin: (payload: {
    fullName: string;
    username?: string;
    email?: string;
    password: string;
    phone?: string;
  }) =>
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

  adminResetUserPassword: (id: string) =>
    request<{ tempPassword: string; user: PublicUser }>(
      `/api/admin/users/${encodeURIComponent(id)}/reset-password`,
      { method: 'POST' }
    ),

  downloadAdminCsv: async () => {
    const headers = new Headers({ 'X-Requested-With': 'BamYazd' });
    if (authTokenInMemory) headers.set('Authorization', `Bearer ${authTokenInMemory}`);
    const res = await fetch('/api/admin/reports/csv', { headers, credentials: 'include' });
    if (!res.ok) throw new Error('خطا در دریافت فایل گزارش CSV');
    return res.blob();
  },

  // 360° Handheld Virtual Tour Studio & Lazy Viewer (Zero upfront bytes)
  getVirtualToursSummary: () =>
    request<{
      tours: {
        id: string;
        propertyId: string;
        agencyId: string;
        agencyName: string;
        status: 'draft' | 'published';
        engine?: 'smart_panorama' | 'spatial_3d';
        sceneCount: number;
        hasRequiredEntrance: boolean;
        validation: TourValidationResult;
        updatedAt: string;
      }[];
    }>('/api/tours'),

  getSpatial3DStatus: (propertyId: string) =>
    request<{
      engine: 'spatial_3d' | 'smart_panorama';
      available: boolean;
      endpointConfigured: boolean;
      status: string;
      jobId?: string;
      modelUrl?: string;
      manifestUrl?: string;
      previewImageUrl?: string;
      format?: 'splat' | 'ply' | 'glb';
      registeredImages?: number;
      sparsePointsCount?: number;
      note: string;
    }>(`/api/tours/${encodeURIComponent(propertyId)}/spatial-status`),

  submitSpatialJob: (
    propertyId: string,
    payload: {
      manifest: Record<string, unknown>;
      frames: Array<{ fileName: string; dataUrl: string }>;
      iterations?: number;
    }
  ) =>
    request<{
      accepted: boolean;
      jobId?: string;
      status: string;
      message: string;
      missing?: string[];
    }>(`/api/tours/${encodeURIComponent(propertyId)}/spatial-jobs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSpatialJobStatus: (propertyId: string, jobId: string) =>
    request<{
      jobId: string;
      status: 'queued' | 'processing' | 'ready' | 'error';
      progress: number;
      stage?: string;
      message: string;
      modelUrl?: string;
      manifestUrl?: string;
    }>(`/api/tours/${encodeURIComponent(propertyId)}/spatial-jobs/${encodeURIComponent(jobId)}`),

  getVirtualTour: (propertyId: string) =>
    request<{
      tour: VirtualTourRecord;
      exists: boolean;
      validation: TourValidationResult;
      sessions?: TourCaptureSession[];
    }>(`/api/tours/${encodeURIComponent(propertyId)}`),

  saveVirtualTour: (propertyId: string, payload: Partial<VirtualTourRecord>) =>
    request<{ tour: VirtualTourRecord; validation: TourValidationResult }>(
      `/api/tours/${encodeURIComponent(propertyId)}`,
      { method: 'PUT', body: JSON.stringify(payload) }
    ),

  promoteDraftTour: (propertyId: string, draftTourId: string) =>
    request<{ tour: VirtualTourRecord; validation: TourValidationResult }>(
      `/api/tours/${encodeURIComponent(propertyId)}/promote-draft`,
      { method: 'POST', body: JSON.stringify({ draftTourId }) }
    ),

  createOrResumeCaptureSession: (
    propertyId: string,
    payload: {
      roomId: string;
      roomType: TourSceneType;
      roomName: string;
      hfovDeg?: number;
      vfovDeg?: number;
    }
  ) =>
    request<{
      session: TourCaptureSession;
      coverage: {
        coveragePercent: number;
        requiredCoveragePercent: number;
        horizonCovered: number;
        horizonTotal: number;
        upperCovered: number;
        upperTotal: number;
        lowerCovered: number;
        lowerTotal: number;
        missingRequiredSlotIds: string[];
        weakQualitySlotIds: string[];
        readyForStitching: boolean;
      };
    }>(`/api/tours/${encodeURIComponent(propertyId)}/sessions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  uploadCaptureFrame: (
    propertyId: string,
    sessionId: string,
    payload: {
      slotId: string;
      ring: CaptureRingType;
      dataUrl: string;
      yawDeg: number;
      pitchDeg: number;
      rollDeg: number;
      hfovDeg: number;
      vfovDeg: number;
      angularVelocityDegPerSec?: number;
      captureSource: 'mobile_sensor' | 'desktop_webcam_manual';
      clientMetrics?: CapturedFrameMetrics;
    }
  ) =>
    request<{
      frame: CapturedFrameRecord;
      session: TourCaptureSession;
      coverage: {
        coveragePercent: number;
        requiredCoveragePercent: number;
        horizonCovered: number;
        horizonTotal: number;
        upperCovered: number;
        upperTotal: number;
        lowerCovered: number;
        lowerTotal: number;
        missingRequiredSlotIds: string[];
        weakQualitySlotIds: string[];
        readyForStitching: boolean;
      };
    }>(
      `/api/tours/${encodeURIComponent(propertyId)}/sessions/${encodeURIComponent(sessionId)}/frames`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  startSessionStitching: (propertyId: string, sessionId: string, isRetry = false) =>
    request<{ job: TourProcessingJob }>(
      `/api/tours/${encodeURIComponent(propertyId)}/sessions/${encodeURIComponent(sessionId)}/stitch`,
      {
        method: 'POST',
        body: JSON.stringify({ isRetry }),
      }
    ),

  decideCvDoorwayCandidate: (
    propertyId: string,
    sessionId: string,
    candidateId: string,
    payload: { action: 'approve' | 'reject'; targetSceneId?: string; label?: string }
  ) =>
    request<{
      session: TourCaptureSession;
      tour: VirtualTourRecord;
      validation: TourValidationResult;
    }>(
      `/api/tours/${encodeURIComponent(propertyId)}/sessions/${encodeURIComponent(sessionId)}/cv-doorways/${encodeURIComponent(candidateId)}`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  resetCaptureSession: (propertyId: string, sessionId: string) =>
    request<{ ok: boolean }>(
      `/api/tours/${encodeURIComponent(propertyId)}/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' }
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
