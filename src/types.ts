import type { VirtualTourRecord } from './tour360/types.ts';

export type UserRole = 'super_admin' | 'listing_manager' | 'advisor' | 'customer';

export type DealType =
  | 'sale'
  | 'rent'
  | 'full_mortgage'
  | 'presale'
  | 'exchange';

export type PropertyType =
  | 'apartment'
  | 'house'
  | 'villa'
  | 'land'
  | 'old_house'
  | 'shop'
  | 'office'
  | 'garden'
  | 'other';

export type PropertyStatus =
  | 'draft'
  | 'pending_review'
  | 'needs_revision'
  | 'approved'
  | 'published'
  | 'inactive'
  | 'archived';

export type ViewingRequestType = 'in_person' | 'phone_call' | 'consultation';

export type ViewingStatus =
  | 'pending'
  | 'confirmed'
  | 'reschedule_needed'
  | 'completed'
  | 'cancelled';

export interface UserRecord {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  phoneVerified: boolean;
  passwordHash: string;
  role: UserRole;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  phoneVerified: boolean;
  role: UserRole;
  active: boolean;
  createdAt: string;
}

export interface AdvisorRecord {
  id: string;
  userId?: string;
  fullName: string;
  phone: string;
  roleTitle: string;
  bio: string;
  avatarUrl?: string;
  active: boolean;
  createdAt: string;
}

export interface NeighborhoodRecord {
  id: string;
  name: string;
  district: string;
  lat: number;
  lng: number;
  active: boolean;
}

export interface OwnerRecord {
  id: string;
  fullName: string;
  phone: string;
  preferredContact: 'call' | 'whatsapp' | 'both';
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface PropertyImage {
  id: string;
  url: string;
  alt: string;
  isPrimary?: boolean;
}

export interface PropertyPrivateDocument {
  id: string;
  name: string;
  url: string;
  uploadedAt: string;
}

export type RoomKind =
  | 'living'
  | 'kitchen'
  | 'bedroom'
  | 'master_bedroom'
  | 'bathroom'
  | 'hallway'
  | 'courtyard'
  | 'balcony'
  | 'facade'
  | 'shop_floor'
  | 'office_room';

export interface TourRoomNode {
  id: string;
  name: string;
  kind: RoomKind;
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  wallColor: string;
  floorColor: string;
  connectedTo: string[];
  photoUrl?: string;
  photoAlt?: string;
  aiSummary?: string;
  detectedFeatures?: string[];
  cameraYaw?: number;
}

export interface PropertyTour3D {
  version: 1;
  generatedBy: 'ai' | 'standard' | 'curated_sample';
  createdAt: string;
  architecturalSummary: string;
  entryRoomId: string;
  rooms: TourRoomNode[];
}

export interface TourShotPrompt {
  id: string;
  roomName: string;
  kind: RoomKind;
  required: boolean;
  instruction: string;
  angleTip: string;
  lightingTip: string;
}

export interface ShotAnalysisResult {
  approved: boolean;
  qualityLabel: 'عالی' | 'خوب' | 'نیازمند تکرار';
  feedback: string;
  detectedFeatures: string[];
  estimatedWidthM: number;
  estimatedDepthM: number;
  dominantTone: 'warm_cream' | 'light_stone' | 'wood_warm' | 'cool_white' | 'terracotta';
}

export interface PropertyRecord {
  id: string;
  trackingCode: string;
  slug: string;
  title: string;
  dealType: DealType;
  propertyType: PropertyType;
  status: PropertyStatus;
  featured: boolean;
  featuredOrder: number;
  province: string;
  city: string;
  district: string;
  neighborhood: string;
  exactAddress: string;
  showExactAddress: boolean;
  lat: number;
  lng: number;
  priceTotal?: number;
  deposit?: number;
  monthlyRent?: number;
  swapConditions?: string;
  landArea?: number;
  buildingArea?: number;
  bedrooms?: number;
  bathrooms?: number;
  buildYear?: number;
  floor?: number;
  totalFloors?: number;
  parking?: number;
  deedType?: string;
  frontage?: number;
  landUse?: string;
  alleyWidth?: number;
  orientation?: string;
  permitStatus?: string;
  amenities: string[];
  description: string;
  images: PropertyImage[];
  tour3d?: PropertyTour3D;
  privateDocuments: PropertyPrivateDocument[];
  ownerId?: string;
  ownerName: string;
  ownerPhone: string;
  ownerPreferredContact: 'call' | 'whatsapp' | 'both';
  ownerPrivateNotes: string;
  advisorId?: string;
  revisionReason?: string;
  isSampleData: boolean;
  createdByUserId?: string;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
}

export interface PublicProperty {
  id: string;
  trackingCode: string;
  slug: string;
  title: string;
  dealType: DealType;
  propertyType: PropertyType;
  status: PropertyStatus;
  featured: boolean;
  featuredOrder: number;
  province: string;
  city: string;
  district: string;
  neighborhood: string;
  exactAddress?: string;
  showExactAddress: boolean;
  lat: number;
  lng: number;
  priceTotal?: number;
  deposit?: number;
  monthlyRent?: number;
  swapConditions?: string;
  landArea?: number;
  buildingArea?: number;
  bedrooms?: number;
  bathrooms?: number;
  buildYear?: number;
  floor?: number;
  totalFloors?: number;
  parking?: number;
  deedType?: string;
  frontage?: number;
  landUse?: string;
  alleyWidth?: number;
  orientation?: string;
  permitStatus?: string;
  amenities: string[];
  description: string;
  images: PropertyImage[];
  tour3d?: PropertyTour3D;
  hasVirtualTour?: boolean;
  virtualTourSceneCount?: number;
  hasAttachedVideos?: boolean;
  advisorId?: string;
  advisor?: AdvisorRecord;
  isSampleData: boolean;
  createdAt: string;
  updatedAt: string;
  publishedAt?: string;
}

export interface FavoriteRecord {
  id: string;
  userId: string;
  propertyId: string;
  createdAt: string;
}

export interface PropertyFilters {
  q?: string;
  dealType?: DealType | '';
  propertyType?: PropertyType | '';
  neighborhood?: string;
  minPrice?: number;
  maxPrice?: number;
  minArea?: number;
  maxArea?: number;
  bedrooms?: number;
  buildYearMin?: number;
  floor?: number;
  amenities?: string[];
  sort?: 'newest' | 'price_asc' | 'price_desc' | 'area_desc';
}

export interface SavedSearchRecord {
  id: string;
  userId: string;
  name: string;
  filters: PropertyFilters;
  createdAt: string;
}

export interface ViewingRequestRecord {
  id: string;
  trackingCode: string;
  propertyId?: string;
  propertyTitle?: string;
  requestType: ViewingRequestType;
  preferredDate: string;
  preferredSlot: string;
  requesterName: string;
  requesterPhone: string;
  requesterNotes: string;
  userId?: string;
  advisorId?: string;
  advisorName?: string;
  status: ViewingStatus;
  advisorNotes?: string;
  confirmedSlot?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContactMessageRecord {
  id: string;
  fullName: string;
  phone: string;
  subject: string;
  message: string;
  advisorId?: string;
  status: 'new' | 'reviewed' | 'resolved';
  createdAt: string;
}

export interface PropertyReportRecord {
  id: string;
  propertyId: string;
  reason: string;
  details: string;
  createdAt: string;
}

export interface HeroSlideRecord {
  id: string;
  kicker: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  ctaPath: string;
  imageUrl: string;
  active: boolean;
  order: number;
}

export interface AuditLogRecord {
  id: string;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  createdAt: string;
}

export interface UserActivityRecord {
  id: string;
  userId: string;
  title: string;
  detail: string;
  createdAt: string;
}

export interface JsonDatabaseSchema {
  meta: {
    version: number;
    adminClaimed: boolean;
    updatedAt: string;
  };
  tables: {
    users: UserRecord[];
    advisors: AdvisorRecord[];
    neighborhoods: NeighborhoodRecord[];
    owners: OwnerRecord[];
    properties: PropertyRecord[];
    favorites: FavoriteRecord[];
    saved_searches: SavedSearchRecord[];
    viewing_requests: ViewingRequestRecord[];
    contact_messages: ContactMessageRecord[];
    property_reports: PropertyReportRecord[];
    hero_slides: HeroSlideRecord[];
    audit_logs: AuditLogRecord[];
    user_activities: UserActivityRecord[];
    virtual_tours: VirtualTourRecord[];
  };
}
