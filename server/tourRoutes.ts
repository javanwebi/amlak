import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import sharp from 'sharp';
import {
  clampPitch,
  evaluateSphericalCoverage,
  normalizeCompassYaw,
} from '../src/tour360/captureMath.ts';
import { analyzeRgbaFrameQuality } from '../src/tour360/localCvAnalyzer.ts';
import {
  DEFAULT_AGENCY_ID,
  DEFAULT_AGENCY_NAME,
  DEFAULT_SCENE_FADE_MS,
  MANDATORY_START_SCENE_ID,
  REQUIRED_SCENE_IDS,
  SCENE_TYPE_LABELS,
  clampAngle,
  createEmptyVirtualTour,
  hasValidPublishedVirtualTour,
  isSafeAssetPath,
  isValidSceneId,
  normalizeYaw,
  sanitizeHotspot,
  validateVirtualTourGraph,
} from '../src/tour360/tourGraphLogic.ts';
import type {
  CaptureRingType,
  CapturedFrameRecord,
  TourCaptureMethod,
  TourHotspot,
  TourScene,
  TourSceneType,
  VirtualTourRecord,
} from '../src/tour360/types.ts';
import type { JsonDatabaseSchema, PropertyType, UserRecord } from '../src/types.ts';
import { cloudMode, ownsImages, writeSpatialAsset } from './cloudPersistence.ts';
import { appendAuditLog, loadDb, saveDb } from './repository.ts';
import {
  TOURS_STORAGE_ROOT,
  deleteTourSceneAssets,
  getTourProcessingJob,
  isSafeStorageSegment,
} from './tourMediaService.ts';
import {
  createOrResumeCaptureSession,
  getStitchJob,
  queueSessionStitching,
  resolveRawFramesDir,
} from './tourStitcherService.ts';

interface AuthedRequest extends Request {
  authUser?: UserRecord;
}

const VALID_SCENE_TYPES: TourSceneType[] = [
  'entrance',
  'hall',
  'hallway',
  'living',
  'kitchen',
  'bedroom',
  'bathroom',
  'balcony',
  'other',
];

const VALID_RINGS: CaptureRingType[] = ['horizon', 'upper', 'lower', 'zenith', 'nadir'];
const VALID_CAPTURE_METHODS: TourCaptureMethod[] = ['handheld_studio', 'panorama_360'];

function detectImageMagic(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: '.jpg', mime: 'image/jpeg' };
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: '.png', mime: 'image/png' };
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

function canManagePropertyTour(req: AuthedRequest, propertyId: string): {
  allowed: boolean;
  reason?: string;
  agencyId: string;
} {
  const user = req.authUser;
  if (!user) {
    return {
      allowed: false,
      reason: 'برای استفاده از استودیوی تصویربرداری ۳۶۰ درجه ابتدا وارد حساب کاربری شوید.',
      agencyId: DEFAULT_AGENCY_ID,
    };
  }
  const db = loadDb();
  const prop = db.tables.properties.find((p) => p.id === propertyId);
  const isStaff = ['super_admin', 'listing_manager', 'advisor'].includes(user.role);

  if (isStaff) {
    if (user.role === 'advisor' && prop) {
      const adv = db.tables.advisors.find((a) => a.userId === user.id);
      if (adv && prop.advisorId && prop.advisorId !== adv.id) {
        return {
          allowed: false,
          reason: 'این ملک به مشاور دیگری اختصاص دارد و مجوز ویرایش تور آن را ندارید.',
          agencyId: DEFAULT_AGENCY_ID,
        };
      }
    }
    return { allowed: true, agencyId: DEFAULT_AGENCY_ID };
  }

  if (prop && prop.createdByUserId === user.id) {
    return { allowed: true, agencyId: DEFAULT_AGENCY_ID };
  }

  if (!prop && propertyId.startsWith(`draft-${user.id.slice(0, 8)}`)) {
    return { allowed: true, agencyId: DEFAULT_AGENCY_ID };
  }

  return {
    allowed: false,
    reason: 'شما مجوز ویرایش بازدید مجازی این ملک را ندارید.',
    agencyId: DEFAULT_AGENCY_ID,
  };
}

function getOrCreateTourInDb(
  propertyId: string,
  agencyId = DEFAULT_AGENCY_ID,
  agencyName = DEFAULT_AGENCY_NAME
): VirtualTourRecord {
  const db = loadDb();
  if (!Array.isArray(db.tables.virtual_tours)) {
    db.tables.virtual_tours = [];
  }
  let tour = db.tables.virtual_tours.find((t) => t.propertyId === propertyId);
  if (!tour) {
    tour = createEmptyVirtualTour({ propertyId, agencyId, agencyName });
    db.tables.virtual_tours.push(tour);
  }
  return tour;
}

const VALID_PROPERTY_TYPES: PropertyType[] = [
  'apartment',
  'house',
  'villa',
  'land',
  'old_house',
  'shop',
  'office',
  'garden',
  'other',
];

const VALID_STITCH_ENGINES = new Set([
  'vision360_worker_cv_v3',
  'vision360_worker_cv_v2',
  'vision360_worker_cv',
  'sharp_equirectangular_v1',
  'single_panorama',
]);

export function promoteDraftTourToProperty(
  db: JsonDatabaseSchema,
  params: {
    draftTourId: string;
    propertyId: string;
    propertyType?: PropertyType;
    userId?: string;
  }
): { promoted: boolean; tour?: VirtualTourRecord } {
  const { draftTourId, propertyId, propertyType, userId } = params;
  if (!isSafeStorageSegment(draftTourId) || !isSafeStorageSegment(propertyId)) {
    return { promoted: false };
  }
  if (userId && !draftTourId.startsWith(`draft-${userId.slice(0, 8)}`)) {
    return { promoted: false };
  }
  if (!Array.isArray(db.tables.virtual_tours)) {
    return { promoted: false };
  }
  const idx = db.tables.virtual_tours.findIndex((t) => t.propertyId === draftTourId);
  if (idx === -1) {
    return { promoted: false };
  }
  const draftTour = db.tables.virtual_tours[idx];
  const nextTour: VirtualTourRecord = {
    ...draftTour,
    id: `vt-${propertyId}`,
    propertyId,
    propertyType: propertyType ?? draftTour.propertyType,
    updatedAt: new Date().toISOString(),
  };

  const validation = validateVirtualTourGraph(nextTour, nextTour.propertyType);
  if (nextTour.status === 'published' && !validation.canPublish) {
    nextTour.status = 'draft';
  }
  if (nextTour.status === 'published' && validation.canPublish && !nextTour.publishedSnapshot) {
    nextTour.publishedSnapshot = {
      publishedAt: nextTour.publishedAt || new Date().toISOString(),
      startSceneId: nextTour.startSceneId,
      scenes: structuredClone(nextTour.scenes),
    };
  }

  db.tables.virtual_tours = db.tables.virtual_tours.filter(
    (t) => t.propertyId !== propertyId && t.propertyId !== draftTourId
  );
  db.tables.virtual_tours.push(nextTour);
  return { promoted: true, tour: nextTour };
}

export function registerVirtualTourRoutes(app: Express): void {
  // 1. CDN-Compatible Static Delivery for Multi-Resolution Panorama Tiles & Previews
  app.get('/tours/:propertyId/:sceneId/*', (req: AuthedRequest, res) => {
    if (cloudMode) {
      res.status(404).json({ error: 'فایل محلی در محیط ابری در دسترس نیست.' });
      return;
    }
    const { propertyId, sceneId } = req.params;
    const rawRest = (req.params as Record<string, string>)['0'] || '';

    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sceneId)) {
      res.status(400).json({ error: 'مسیر تور نامعتبر است.' });
      return;
    }

    // Raw individual camera captures require authenticated tour management permission or thumbnail review
    if (rawRest.startsWith('raw/') || rawRest === 'raw') {
      const perm = canManagePropertyTour(req, propertyId);
      if (!perm.allowed) {
        res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
        return;
      }
    }

    const sceneBase = path.resolve(TOURS_STORAGE_ROOT, propertyId, sceneId);
    const resolved = path.resolve(sceneBase, rawRest);
    if (
      !sceneBase.startsWith(TOURS_STORAGE_ROOT + path.sep) ||
      !resolved.startsWith(sceneBase + path.sep) ||
      !fs.existsSync(resolved) ||
      fs.statSync(resolved).isDirectory()
    ) {
      res.status(404).json({ error: 'فایل پانوراما یافت نشد.' });
      return;
    }

    const isTile = rawRest.startsWith('1/') || rawRest.startsWith('2/') || rawRest.startsWith('fallback/');
    res.setHeader(
      'Cache-Control',
      isTile ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
    );
    res.sendFile(resolved);
  });

  // 2. List all virtual tours (staff gets drafts + published; public gets valid published marketplace tours only)
  app.get('/api/tours', (req: AuthedRequest, res) => {
    const db = loadDb();
    const propMap = new Map(db.tables.properties.map((p) => [p.id, p]));
    const isStaff = Boolean(
      req.authUser && ['super_admin', 'listing_manager', 'advisor'].includes(req.authUser.role)
    );
    const tours = (db.tables.virtual_tours || []).filter((t) => {
      const prop = propMap.get(t.propertyId);
      if (isStaff) return true;
      if (prop && prop.status !== 'published') return false;
      return hasValidPublishedVirtualTour(t, prop?.propertyType);
    });
    res.json({
      tours: tours.map((t) => {
        const prop = propMap.get(t.propertyId);
        return {
          id: t.id,
          propertyId: t.propertyId,
          agencyId: t.agencyId,
          agencyName: t.agencyName,
          status: t.status,
          engine: t.engine || 'smart_panorama',
          sceneCount: t.scenes.length,
          hasRequiredEntrance:
            t.scenes.some((s) => s.id === 'front_door') &&
            t.scenes.some((s) => s.id === 'entrance_hall' || s.id === 'entry_hall'),
          validation: validateVirtualTourGraph(t, prop?.propertyType),
          updatedAt: t.updatedAt,
        };
      }),
    });
  });

  // 3. Get Spatial 3D GPU Engine Availability Status for a Property
  app.get('/api/tours/:propertyId/spatial-status', (req: AuthedRequest, res) => {
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه ملک نامعتبر است.' });
      return;
    }
    const db = loadDb();
    const prop = db.tables.properties.find((p) => p.id === propertyId);
    const isStaff = Boolean(
      req.authUser && ['super_admin', 'listing_manager', 'advisor'].includes(req.authUser.role)
    );
    const isOwner = Boolean(
      req.authUser &&
        (prop?.createdByUserId === req.authUser.id ||
          propertyId.startsWith(`draft-${req.authUser.id.slice(0, 8)}`))
    );
    if ((propertyId.startsWith('draft-') || (prop && prop.status !== 'published')) && !isStaff && !isOwner) {
      res.status(404).json({ error: 'اطلاعات این ملک در دسترس نیست.' });
      return;
    }
    const tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
    const endpoint = process.env.SPATIAL_3D_GPU_ENDPOINT?.trim() || '';
    const hasReadyModel = Boolean(tour?.spatial3d?.status === 'ready' && tour?.spatial3d?.modelUrl);
    const available = Boolean(endpoint || hasReadyModel);
    res.json({
      engine: available ? 'spatial_3d' : 'smart_panorama',
      available,
      endpointConfigured: Boolean(endpoint),
      pipeline: 'browser_multiview_sparse_point_cloud',
      status: tour?.spatial3d?.status || (endpoint ? 'idle' : 'unavailable'),
      jobId: tour?.spatial3d?.jobId,
      modelUrl: tour?.spatial3d?.modelUrl,
      manifestUrl: tour?.spatial3d?.manifestUrl,
      previewImageUrl: tour?.spatial3d?.previewImageUrl,
      format: tour?.spatial3d?.format,
      registeredImages: tour?.spatial3d?.registeredImages,
      sparsePointsCount: tour?.spatial3d?.sparsePointsCount,
      requiresGpuWorker: false,
      note: hasReadyModel && tour?.spatial3d?.format === 'glb'
        ? 'ابرنقاط سه‌بعدی چنداتاقه با تطبیق چندنمایی در مرورگر ساخته شده است؛ حرکت بین اتاق‌ها فعال است اما مقیاس نسبی است و مش متراکم نیست.'
        : hasReadyModel
        ? 'مدل سه‌بعدی واقعی (COLMAP + 3D Gaussian Splatting) آماده بازدید است.'
        : endpoint
        ? 'سرویس پردازش سه‌بعدی GPU (COLMAP + 3D Gaussian Splatting) پیکربندی شده و آماده دریافت اسکن است.'
        : 'مدل ابرنقاط سه‌بعدی هنوز ساخته نشده است؛ برداشت عکس و بازسازی چندنمایی در مرورگر انجام می‌شود و به GPU پولی نیاز ندارد.',
    });
  });

  // 3b. Atomically store a browser-reconstructed multi-room point-cloud model without a paid GPU worker.
  app.post('/api/tours/:propertyId/spatial-assets', async (req: AuthedRequest, res) => {
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه ملک نامعتبر است.' });
      return;
    }
    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed || !req.authUser) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason || 'ورود الزامی است.' });
      return;
    }
    const modelBase64 = typeof req.body?.modelBase64 === 'string' ? req.body.modelBase64 : '';
    const manifestBase64 = typeof req.body?.manifestBase64 === 'string' ? req.body.manifestBase64 : '';
    if (!modelBase64 || modelBase64.length > 3_400_000 || !manifestBase64 || manifestBase64.length > 180_000) {
      res.status(400).json({ error: 'فایل مدل یا مانیفست معتبر نیست یا از سقف حجم مجاز بیشتر است.' });
      return;
    }
    const modelContent = Buffer.from(modelBase64, 'base64');
    const manifestContent = Buffer.from(manifestBase64, 'base64');
    if (!modelContent.length || modelContent.length > 2_500_000 ||
        modelContent.length < 20 || modelContent.toString('ascii', 0, 4) !== 'glTF' ||
        modelContent.readUInt32LE(4) !== 2 || modelContent.readUInt32LE(8) !== modelContent.length) {
      res.status(400).json({ error: 'ساختار فایل GLB معتبر نیست.' });
      return;
    }
    try {
      const manifest = JSON.parse(manifestContent.toString('utf8')) as Record<string, unknown>;
      if (manifest.version !== 1 || manifest.engine !== 'client-multiview-sparse-point-cloud' ||
          !Array.isArray(manifest.rooms) || manifest.rooms.length > 32 ||
          !Array.isArray(manifest.doors) || manifest.doors.length > 64) {
        res.status(400).json({ error: 'ساختار مانیفست فضایی معتبر نیست.' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'مانیفست فضایی JSON معتبر نیست.' });
      return;
    }

    const modelKey = `${crypto.createHash('sha256').update(`bamyazd:${propertyId}:scene.glb`).digest('hex').slice(0, 32)}.glb`;
    const manifestKey = `${crypto.createHash('sha256').update(`bamyazd:${propertyId}:spatial_manifest.json`).digest('hex').slice(0, 32)}.json`;
    const modelMime = 'model/gltf-binary';
    const manifestMime = 'application/json';
    try {
      let modelUrl: string;
      let manifestUrl: string;
      if (cloudMode) {
        await writeSpatialAsset({ id: `sp-${crypto.randomUUID()}`, key: modelKey, ownerId: req.authUser.id, mime: modelMime, content: modelContent });
        await writeSpatialAsset({ id: `sp-${crypto.randomUUID()}`, key: manifestKey, ownerId: req.authUser.id, mime: manifestMime, content: manifestContent });
        modelUrl = `/api/uploads/public/${modelKey}`;
        manifestUrl = `/api/uploads/public/${manifestKey}`;
      } else {
        const dir = path.join(TOURS_STORAGE_ROOT, propertyId, 'spatial');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'scene.glb'), modelContent);
        fs.writeFileSync(path.join(dir, 'spatial_manifest.json'), manifestContent);
        modelUrl = `/api/tours/media/${encodeURIComponent(propertyId)}/spatial/scene.glb`;
        manifestUrl = `/api/tours/media/${encodeURIComponent(propertyId)}/spatial/spatial_manifest.json`;
      }
      res.status(201).json({
        model: { id: modelKey, url: modelUrl, size: modelContent.length, mime: modelMime },
        manifest: { id: manifestKey, url: manifestUrl, size: manifestContent.length, mime: manifestMime },
      });
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : 'ذخیره فایل فضایی ناموفق بود.' });
    }
  });

  // 4. Get Single Property Virtual Tour (+ resumable sessions if staff/owner; enforces draft/published privacy)
  app.get('/api/tours/:propertyId', (req: AuthedRequest, res) => {
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه ملک نامعتبر است.' });
      return;
    }
    const db = loadDb();
    const tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
    const isStaff = Boolean(
      req.authUser && ['super_admin', 'listing_manager', 'advisor'].includes(req.authUser.role)
    );
    const prop = db.tables.properties.find((p) => p.id === propertyId);
    const isOwner = Boolean(
      req.authUser &&
        (prop?.createdByUserId === req.authUser.id ||
          propertyId.startsWith(`draft-${req.authUser.id.slice(0, 8)}`))
    );
    const canEdit = isStaff || isOwner;

    if ((propertyId.startsWith('draft-') || (prop && prop.status !== 'published')) && !canEdit) {
      res.status(404).json({ error: 'آگهی یا تور مجازی این ملک هنوز منتشر نشده است.' });
      return;
    }

    const sessions = canEdit && !cloudMode
      ? (db.tables.tour_capture_sessions || []).filter((s) => s.propertyId === propertyId)
      : [];

    if (!tour) {
      if (canEdit) {
        const empty = createEmptyVirtualTour({ propertyId });
        empty.propertyType = prop?.propertyType;
        res.json({
          tour: empty,
          exists: false,
          validation: validateVirtualTourGraph(empty, prop?.propertyType),
          sessions,
        });
        return;
      }
      res.status(404).json({ error: 'بازدید مجازی ۳۶۰ درجه برای این ملک ثبت نشده است.' });
      return;
    }

    if (!canEdit) {
      if (hasValidPublishedVirtualTour(tour, prop?.propertyType)) {
        res.json({
          tour,
          exists: true,
          validation: validateVirtualTourGraph(tour, prop?.propertyType),
          sessions: [],
        });
        return;
      }

      if (tour.publishedSnapshot && tour.marketplaceVisible !== false) {
        const snapshotTour: VirtualTourRecord = {
          ...tour,
          status: 'published',
          publishedAt: tour.publishedSnapshot.publishedAt,
          startSceneId: tour.publishedSnapshot.startSceneId,
          scenes: tour.publishedSnapshot.scenes,
        };
        if (hasValidPublishedVirtualTour(snapshotTour, prop?.propertyType)) {
          res.json({
            tour: snapshotTour,
            exists: true,
            validation: validateVirtualTourGraph(snapshotTour, prop?.propertyType),
            sessions: [],
          });
          return;
        }
      }

      res.status(404).json({ error: 'بازدید مجازی این ملک هنوز منتشر یا تکمیل نشده است.' });
      return;
    }

    res.json({
      tour,
      exists: true,
      validation: validateVirtualTourGraph(tour, prop?.propertyType || tour.propertyType),
      sessions,
    });
  });

  // 5. Create or Resume a Per-Room Handheld Capture Session (local mode; cloud uses browser worker + /api/uploads)
  app.post('/api/tours/:propertyId/sessions', (req: AuthedRequest, res) => {
    if (cloudMode) {
      res.status(501).json({
        error: 'در حالت ابری، پردازش و دوخت ۳۶۰ در مرورگر انجام و از طریق /api/uploads و /api/tours ذخیره می‌شود.',
      });
      return;
    }
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه ملک نامعتبر است.' });
      return;
    }
    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }

    const body = req.body ?? {};
    const roomId = typeof body.roomId === 'string' ? body.roomId.trim().toLowerCase() : '';
    if (!isValidSceneId(roomId)) {
      res.status(400).json({ error: 'شناسه فضای موردنظر معتبر نیست.' });
      return;
    }
    const roomType: TourSceneType = VALID_SCENE_TYPES.includes(body.roomType)
      ? body.roomType
      : 'other';
    const roomName =
      typeof body.roomName === 'string' && body.roomName.trim()
        ? body.roomName.trim().slice(0, 64)
        : SCENE_TYPE_LABELS[roomType];

    try {
      const db = loadDb();
      getOrCreateTourInDb(propertyId, perm.agencyId);
      saveDb(db);

      const session = createOrResumeCaptureSession({
        propertyId,
        roomId,
        roomType,
        roomName,
        hfovDeg: Number.isFinite(Number(body.hfovDeg)) ? Number(body.hfovDeg) : 62,
        vfovDeg: Number.isFinite(Number(body.vfovDeg)) ? Number(body.vfovDeg) : 50,
      });

      const coverage = evaluateSphericalCoverage({
        plan: session.capturePlan,
        frames: session.frames,
      });

      res.status(201).json({ session, coverage });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'ایجاد جلسه تصویربرداری ناموفق بود.',
      });
    }
  });

  // 5. Resumable Per-Frame Camera Upload into Active Room Capture Session
  app.post('/api/tours/:propertyId/sessions/:sessionId/frames', async (req: AuthedRequest, res) => {
    if (cloudMode) {
      res.status(501).json({
        error: 'در حالت ابری، دوخت پانوراما در مرورگر انجام و تصاویر نهایی از طریق /api/uploads ارسال می‌شوند.',
      });
      return;
    }
    const { propertyId, sessionId } = req.params;
    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sessionId)) {
      res.status(400).json({ error: 'شناسه جلسه یا ملک نامعتبر است.' });
      return;
    }
    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }

    const body = req.body ?? {};
    const slotId = typeof body.slotId === 'string' ? body.slotId.trim() : '';
    if (!/^[a-z0-9_]{2,20}$/.test(slotId)) {
      res.status(400).json({ error: 'شناسه اسلات کروی نامعتبر است.' });
      return;
    }
    const ring: CaptureRingType = VALID_RINGS.includes(body.ring) ? body.ring : 'horizon';
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : '';
    if (!dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'فریم دوربین ارسالی معتبر نیست.' });
      return;
    }

    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      res.status(400).json({ error: 'داده تصویر ناقص است.' });
      return;
    }
    const buf = Buffer.from(dataUrl.slice(commaIdx + 1), 'base64');
    if (buf.length === 0 || buf.length > 8 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم هر فریم دوربین باید کمتر از ۸ مگابایت باشد.' });
      return;
    }
    const magic = detectImageMagic(buf);
    if (!magic) {
      res.status(400).json({ error: 'فرمت تصویر دوربین معتبر نیست.' });
      return;
    }

    const db = loadDb();
    const session = (db.tables.tour_capture_sessions || []).find(
      (s) => s.sessionId === sessionId && s.propertyId === propertyId
    );
    if (!session) {
      res.status(404).json({ error: 'جلسه تصویربرداری یافت نشد.' });
      return;
    }

    try {
      // Save original frame on disk under raw/ (never inside JSON DB)
      const rawDir = resolveRawFramesDir(propertyId, session.roomId);
      fs.mkdirSync(rawDir, { recursive: true });
      const fileName = `${slotId}.jpg`;
      const targetPath = path.resolve(rawDir, fileName);
      if (!targetPath.startsWith(rawDir + path.sep)) {
        res.status(400).json({ error: 'مسیر ذخیره فریم نامعتبر است.' });
        return;
      }

      const processed = sharp(buf).rotate();
      const meta = await processed.metadata();
      const width = meta.width || 1280;
      const height = meta.height || 960;

      await processed.clone().jpeg({ quality: 90 }).toFile(targetPath);

      // Server-side deterministic CV verification on actual uploaded frame pixels
      const { data: rgbaSmall, info: smallInfo } = await processed
        .clone()
        .resize(160, 120, { fit: 'inside' })
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });

      const yawDeg = normalizeCompassYaw(Number(body.yawDeg ?? 0));
      const pitchDeg = clampPitch(Number(body.pitchDeg ?? 0));
      const rollDeg = clampAngle(Number(body.rollDeg ?? 0), -45, 45);
      const angularVelocity = Number.isFinite(Number(body.angularVelocityDegPerSec))
        ? Number(body.angularVelocityDegPerSec)
        : 2;

      const existingHashes = session.frames
        .filter((f) => f.slotId !== slotId)
        .map((f) => f.metrics.dHash);

      const metrics = analyzeRgbaFrameQuality({
        rgba: rgbaSmall,
        width: smallInfo.width,
        height: smallInfo.height,
        angularVelocityDegPerSec: angularVelocity,
        rollDeg,
        existingHashes,
        ignoreMovementGate: true, // Frame already captured
      });

      const frameRecord: CapturedFrameRecord = {
        slotId,
        ring,
        frameUrl: `/tours/${propertyId}/${session.roomId}/raw/${fileName}`,
        width,
        height,
        yawDeg,
        pitchDeg,
        rollDeg,
        hfovDeg: Number.isFinite(Number(body.hfovDeg))
          ? Math.max(42, Math.min(96, Number(body.hfovDeg)))
          : session.estimatedHfovDeg,
        vfovDeg: Number.isFinite(Number(body.vfovDeg))
          ? Math.max(36, Math.min(90, Number(body.vfovDeg)))
          : session.estimatedVfovDeg,
        capturedAt: new Date().toISOString(),
        captureSource:
          body.captureSource === 'desktop_webcam_manual'
            ? 'desktop_webcam_manual'
            : 'mobile_sensor',
        metrics,
      };

      const prevIdx = session.frames.findIndex((f) => f.slotId === slotId);
      if (prevIdx >= 0) {
        session.frames[prevIdx] = frameRecord;
      } else {
        session.frames.push(frameRecord);
      }

      const coverage = evaluateSphericalCoverage({
        plan: session.capturePlan,
        frames: session.frames,
      });
      session.coveragePercent = coverage.coveragePercent;
      session.stitchingStatus = coverage.readyForStitching ? 'ready_to_stitch' : 'capturing';
      session.updatedAt = new Date().toISOString();
      saveDb(db);

      res.status(201).json({ frame: frameRecord, session, coverage });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'ذخیره‌سازی فریم با خطا مواجه شد.',
      });
    }
  });

  // 6. Trigger or Retry Background Server-Side Panorama Stitching for a Room Session
  app.post('/api/tours/:propertyId/sessions/:sessionId/stitch', async (req: AuthedRequest, res) => {
    if (cloudMode) {
      res.status(501).json({
        error: 'در حالت ابری، دوخت تصاویر به‌صورت آفلاین در مرورگر انجام می‌شود.',
      });
      return;
    }
    const { propertyId, sessionId } = req.params;
    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sessionId)) {
      res.status(400).json({ error: 'شناسه نامعتبر است.' });
      return;
    }
    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }

    try {
      const isRetry = Boolean(req.body?.isRetry);
      const job = await queueSessionStitching({ propertyId, sessionId, isRetry });
      res.status(202).json({ job });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'شروع دوخت پانوراما ممکن نیست.',
      });
    }
  });

  // 7. Agent Approval or Rejection of Local CV Suggested Doorway Hotspots
  app.post(
    '/api/tours/:propertyId/sessions/:sessionId/cv-doorways/:candidateId',
    (req: AuthedRequest, res) => {
      const { propertyId, sessionId, candidateId } = req.params;
      if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sessionId)) {
        res.status(400).json({ error: 'شناسه نامعتبر است.' });
        return;
      }
      const perm = canManagePropertyTour(req, propertyId);
      if (!perm.allowed) {
        res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
        return;
      }

      const db = loadDb();
      const session = (db.tables.tour_capture_sessions || []).find(
        (s) => s.sessionId === sessionId && s.propertyId === propertyId
      );
      const tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
      if (!session || !session.cvAnalysis || !tour) {
        res.status(404).json({ error: 'تحلیل درب یا جلسه تصویربرداری یافت نشد.' });
        return;
      }

      const candidate = session.cvAnalysis.doorwayCandidates.find((c) => c.id === candidateId);
      if (!candidate) {
        res.status(404).json({ error: 'پیشنهاد درب موردنظر یافت نشد.' });
        return;
      }

      const action = req.body?.action === 'reject' ? 'rejected' : 'approved';
      candidate.status = action;

      const scene = tour.scenes.find((s) => s.id === session.roomId);
      if (scene) {
        if (action === 'approved') {
          const targetSceneId =
            typeof req.body?.targetSceneId === 'string' && req.body.targetSceneId.trim()
              ? req.body.targetSceneId.trim()
              : candidate.suggestedTargetSceneId ||
                (scene.id === 'front_door' ? 'entrance_hall' : undefined);
          const targetTitle = tour.scenes.find((s) => s.id === targetSceneId)?.title;
          const label =
            typeof req.body?.label === 'string' && req.body.label.trim()
              ? req.body.label.trim().slice(0, 64)
              : scene.id === 'front_door' && targetSceneId === 'entrance_hall'
              ? 'ورود به خانه'
              : targetTitle
              ? `ورود به ${targetTitle}`
              : candidate.suggestedLabel;

          const hsId = `hs-${candidateId}`;
          const newHotspot: TourHotspot = sanitizeHotspot(
            {
              id: hsId,
              type: scene.id === 'front_door' && targetSceneId === 'entrance_hall' ? 'enter' : 'navigation',
              label,
              yaw: candidate.yawDeg,
              pitch: candidate.pitchDeg,
              targetSceneId,
              suggestedByCv: true,
              approved: true,
            },
            scene.hotspots.length
          );

          const existingHsIdx = scene.hotspots.findIndex((h) => h.id === hsId);
          if (existingHsIdx >= 0) {
            scene.hotspots[existingHsIdx] = newHotspot;
          } else {
            scene.hotspots.push(newHotspot);
          }
        } else {
          scene.hotspots = scene.hotspots.filter((h) => h.id !== `hs-${candidateId}`);
        }
        scene.cvAnalysis = session.cvAnalysis;
      }

      tour.updatedAt = new Date().toISOString();
      session.updatedAt = new Date().toISOString();
      saveDb(db);

      res.json({ session, tour, validation: validateVirtualTourGraph(tour) });
    }
  );

  // 8. Delete / Reset a Capture Session
  app.delete('/api/tours/:propertyId/sessions/:sessionId', (req: AuthedRequest, res) => {
    const { propertyId, sessionId } = req.params;
    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sessionId)) {
      res.status(400).json({ error: 'شناسه نامعتبر است.' });
      return;
    }
    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }
    const db = loadDb();
    const list = db.tables.tour_capture_sessions || [];
    const target = list.find((s) => s.sessionId === sessionId && s.propertyId === propertyId);
    if (!target) {
      res.status(404).json({ error: 'جلسه یافت نشد.' });
      return;
    }
    db.tables.tour_capture_sessions = list.filter((s) => s.sessionId !== sessionId);
    deleteTourSceneAssets(propertyId, target.roomId);
    saveDb(db);
    res.json({ ok: true });
  });

  // 9. Poll Background Multi-Resolution Tile or Stitching Job
  app.get('/api/tours/:propertyId/jobs/:jobId', (req: AuthedRequest, res) => {
    const job = getStitchJob(req.params.jobId) || getTourProcessingJob(req.params.jobId);
    if (!job || job.propertyId !== req.params.propertyId) {
      res.status(404).json({ error: 'وضعیت پردازش یافت نشد.' });
      return;
    }
    res.json({ job });
  });

  // 10. Save Virtual Tour Scene Graph & Hotspots (Cloud + Local, Snapshot Preservation, Ownership Check)
  app.put('/api/tours/:propertyId', async (req: AuthedRequest, res) => {
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه ملک نامعتبر است.' });
      return;
    }

    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }

    const body = req.body ?? {};
    const db = loadDb();
    const prop = db.tables.properties.find((p) => p.id === propertyId);
    const tour = getOrCreateTourInDb(propertyId, perm.agencyId);

    // Preserve previous healthy published snapshot before mutating draft edits
    if (
      tour.status === 'published' &&
      hasValidPublishedVirtualTour(tour, prop?.propertyType || tour.propertyType)
    ) {
      tour.publishedSnapshot = {
        publishedAt: tour.publishedAt || new Date().toISOString(),
        startSceneId: tour.startSceneId,
        scenes: structuredClone(tour.scenes),
      };
    }

    if (typeof body.marketplaceVisible === 'boolean') {
      tour.marketplaceVisible = body.marketplaceVisible;
    }
    if (
      typeof body.propertyType === 'string' &&
      VALID_PROPERTY_TYPES.includes(body.propertyType as PropertyType)
    ) {
      tour.propertyType = body.propertyType as PropertyType;
    } else if (prop?.propertyType) {
      tour.propertyType = prop.propertyType;
    }

    if (body.engine === 'smart_panorama' || body.engine === 'spatial_3d') {
      tour.engine = body.engine;
    }

    if (body.spatial3d && typeof body.spatial3d === 'object') {
      const spatial = body.spatial3d as Record<string, unknown>;
      const modelUrl = typeof spatial.modelUrl === 'string' ? spatial.modelUrl.trim() : '';
      const manifestUrl = typeof spatial.manifestUrl === 'string' ? spatial.manifestUrl.trim() : '';
      const validCloudAsset = (url: string, suffix: string) =>
        /^\/api\/uploads\/public\/[a-f0-9-]+\.(glb|json)$/i.test(url) && url.endsWith(suffix);
      const validLocalAsset = (url: string, suffix: string) =>
        url.startsWith(`/api/tours/media/${encodeURIComponent(propertyId)}/spatial/`) && url.endsWith(suffix);
      if (spatial.status === 'ready' && spatial.format === 'glb' &&
          (validCloudAsset(modelUrl, '.glb') || validLocalAsset(modelUrl, 'scene.glb')) &&
          (validCloudAsset(manifestUrl, '.json') || validLocalAsset(manifestUrl, 'spatial_manifest.json'))) {
        if (cloudMode) {
          const owned = await ownsImages(req.authUser!.id, [modelUrl, manifestUrl], false).catch(() => false);
          if (!owned) {
            res.status(400).json({ error: 'فایل مدل سه‌بعدی باید متعلق به حساب کاربری شما باشد.' });
            return;
          }
        }
        tour.spatial3d = {
          enabled: true,
          status: 'ready',
          endpointConfigured: false,
          format: 'glb',
          modelUrl,
          assetUrl: modelUrl,
          manifestUrl,
          registeredImages: Math.max(0, Math.min(480, Math.round(Number(spatial.registeredImages) || 0))),
          sparsePointsCount: Math.max(0, Math.min(48000, Math.round(Number(spatial.sparsePointsCount) || 0))),
          message: 'ابرنقاط سه‌بعدی چنداتاقه روی دستگاه مشتری بازسازی و ذخیره شده است؛ مقیاس نسبی است.',
        };
        tour.engine = 'spatial_3d';
      }
    }

    if (
      typeof body.captureMethod === 'string' &&
      VALID_CAPTURE_METHODS.includes(body.captureMethod as TourCaptureMethod)
    ) {
      tour.captureMethod = body.captureMethod as TourCaptureMethod;
    }
    if (Number.isFinite(Number(body.sceneFadeDurationMs))) {
      tour.sceneFadeDurationMs = Math.max(
        200,
        Math.min(450, Math.round(Number(body.sceneFadeDurationMs)))
      );
    } else {
      tour.sceneFadeDurationMs = DEFAULT_SCENE_FADE_MS;
    }

    tour.startSceneId = MANDATORY_START_SCENE_ID;
    tour.requiredScenes = Array.isArray(body.requiredScenes)
      ? body.requiredScenes
          .filter((id: unknown): id is string => typeof id === 'string' && isValidSceneId(id))
          .slice(0, 12)
      : [...REQUIRED_SCENE_IDS];

    if (Array.isArray(body.scenes)) {
      const existingById = new Map(tour.scenes.map((s) => [s.id, s]));
      const existingUrls = new Set<string>();
      for (const s of tour.scenes) {
        if (s.panoramaUrl) existingUrls.add(s.panoramaUrl);
        if (s.previewUrl) existingUrls.add(s.previewUrl);
      }

      const newlyAddedPublicUrls: string[] = [];
      const sanitizedScenes: TourScene[] = [];

      for (const rawScene of body.scenes.slice(0, 32)) {
        if (!rawScene || typeof rawScene !== 'object') continue;
        const id = typeof rawScene.id === 'string' ? rawScene.id.trim().toLowerCase() : '';
        if (!isValidSceneId(id)) continue;

        const existing = existingById.get(id);
        const panoramaUrl =
          typeof rawScene.panoramaUrl === 'string' && isSafeAssetPath(rawScene.panoramaUrl)
            ? rawScene.panoramaUrl.trim()
            : existing?.panoramaUrl || '';
        const previewUrl =
          typeof rawScene.previewUrl === 'string' && isSafeAssetPath(rawScene.previewUrl)
            ? rawScene.previewUrl.trim()
            : existing?.previewUrl || panoramaUrl;

        if (panoramaUrl.startsWith('/api/uploads/public/') && !existingUrls.has(panoramaUrl)) {
          newlyAddedPublicUrls.push(panoramaUrl);
        }
        if (previewUrl.startsWith('/api/uploads/public/') && !existingUrls.has(previewUrl)) {
          newlyAddedPublicUrls.push(previewUrl);
        }

        const sceneType: TourSceneType = VALID_SCENE_TYPES.includes(rawScene.type)
          ? rawScene.type
          : existing?.type || 'other';

        const hotspots = Array.isArray(rawScene.hotspots)
          ? rawScene.hotspots
              .slice(0, 24)
              .map((h: Record<string, unknown>, idx: number) => sanitizeHotspot(h, idx))
          : existing?.hotspots || [];

        const processingStatus: TourScene['processingStatus'] =
          rawScene.processingStatus === 'ready' ||
          rawScene.processingStatus === 'processing' ||
          rawScene.processingStatus === 'needs_recapture' ||
          rawScene.processingStatus === 'error'
            ? rawScene.processingStatus
            : existing?.processingStatus || (panoramaUrl ? 'ready' : 'needs_recapture');

        const isComplete360 =
          typeof rawScene.isComplete360 === 'boolean'
            ? rawScene.isComplete360
            : existing?.isComplete360;

        const coveragePercent = Number.isFinite(Number(rawScene.coveragePercent))
          ? Math.max(0, Math.min(100, Math.round(Number(rawScene.coveragePercent))))
          : existing?.coveragePercent;

        const stitchEngine =
          typeof rawScene.stitchEngine === 'string' && VALID_STITCH_ENGINES.has(rawScene.stitchEngine)
            ? (rawScene.stitchEngine as TourScene['stitchEngine'])
            : existing?.stitchEngine;

        sanitizedScenes.push({
          id,
          spaceId:
            typeof rawScene.spaceId === 'string' && isValidSceneId(rawScene.spaceId.trim().toLowerCase())
              ? rawScene.spaceId.trim().toLowerCase()
              : existing?.spaceId,
          spaceName:
            typeof rawScene.spaceName === 'string' && rawScene.spaceName.trim()
              ? rawScene.spaceName.trim().slice(0, 64)
              : existing?.spaceName,
          nodeName:
            typeof rawScene.nodeName === 'string' && rawScene.nodeName.trim()
              ? rawScene.nodeName.trim().slice(0, 64)
              : existing?.nodeName,
          type: sceneType,
          title:
            typeof rawScene.title === 'string' && rawScene.title.trim()
              ? rawScene.title.trim().slice(0, 64)
              : existing?.title || SCENE_TYPE_LABELS[sceneType],
          panoramaUrl,
          previewUrl,
          renderMode: existing?.multiRes ? 'multires' : existing?.renderMode || 'equirectangular',
          multiRes: existing?.multiRes,
          initialYaw: normalizeYaw(Number(rawScene.initialYaw ?? existing?.initialYaw ?? 0)),
          initialPitch: clampAngle(
            Number(rawScene.initialPitch ?? existing?.initialPitch ?? 0),
            -60,
            60
          ),
          initialHfov: clampAngle(
            Number(rawScene.initialHfov ?? existing?.initialHfov ?? 100),
            55,
            120
          ),
          minPitch: clampAngle(Number(rawScene.minPitch ?? existing?.minPitch ?? -85), -90, 0),
          maxPitch: clampAngle(Number(rawScene.maxPitch ?? existing?.maxPitch ?? 85), 0, 90),
          minHfov: clampAngle(Number(rawScene.minHfov ?? existing?.minHfov ?? 52), 40, 80),
          maxHfov: clampAngle(Number(rawScene.maxHfov ?? existing?.maxHfov ?? 118), 90, 125),
          mapX: Number.isFinite(Number(rawScene.mapX))
            ? clampAngle(Number(rawScene.mapX), 8, 92)
            : existing?.mapX ?? 50,
          mapY: Number.isFinite(Number(rawScene.mapY))
            ? clampAngle(Number(rawScene.mapY), 8, 92)
            : existing?.mapY ?? 50,
          sourceWidth: Number.isFinite(Number(rawScene.sourceWidth))
            ? Math.max(512, Math.min(8192, Math.round(Number(rawScene.sourceWidth))))
            : existing?.sourceWidth,
          sourceHeight: Number.isFinite(Number(rawScene.sourceHeight))
            ? Math.max(256, Math.min(4096, Math.round(Number(rawScene.sourceHeight))))
            : existing?.sourceHeight,
          processingStatus,
          coveragePercent,
          isComplete360,
          stitchEngine,
          sessionId: existing?.sessionId,
          stitchQuality: existing?.stitchQuality,
          cvAnalysis: existing?.cvAnalysis,
          hotspots,
        });
      }

      if (cloudMode && newlyAddedPublicUrls.length > 0) {
        const isStaff = ['super_admin', 'listing_manager', 'advisor'].includes(req.authUser!.role);
        if (!isStaff) {
          try {
            const owned = await ownsImages(req.authUser!.id, newlyAddedPublicUrls, false);
            if (!owned) {
              res.status(400).json({ error: 'تصاویر پانوراما باید متعلق به حساب کاربری شما باشند.' });
              return;
            }
          } catch {
            res.status(503).json({ error: 'بررسی مالکیت تصاویر پانوراما ناموفق بود.' });
            return;
          }
        }
      }

      tour.scenes = sanitizedScenes;
    }

    const effectivePropertyType = prop?.propertyType || tour.propertyType;
    const validation = validateVirtualTourGraph(tour, effectivePropertyType);

    if (body.status === 'published') {
      if (!validation.canPublish) {
        res.status(400).json({
          error: validation.issues[0]?.message || 'تور مجازی ناقص است و قابل انتشار نیست.',
          validation,
        });
        return;
      }
      tour.status = 'published';
      tour.publishedAt = new Date().toISOString();
      tour.publishedSnapshot = {
        publishedAt: tour.publishedAt,
        startSceneId: tour.startSceneId,
        scenes: structuredClone(tour.scenes),
      };
    } else if (body.status === 'draft' || !validation.canPublish) {
      tour.status = 'draft';
    }

    tour.updatedAt = new Date().toISOString();
    appendAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.role,
      action: 'virtual_tour_saved',
      entityType: 'virtual_tour',
      entityId: tour.id,
      summary: `ذخیره تور مجازی ملک ${propertyId} (${tour.scenes.length} صحنه · وضعیت: ${tour.status})`,
    });
    saveDb(db);

    res.json({ tour, validation });
  });

  // 11. Explicit Publish / Unpublish Endpoint with Mandatory Graph Verification
  app.post('/api/tours/:propertyId/publish', (req: AuthedRequest, res) => {
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه ملک نامعتبر است.' });
      return;
    }

    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }

    const db = loadDb();
    const prop = db.tables.properties.find((p) => p.id === propertyId);
    const tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
    if (!tour) {
      res.status(404).json({ error: 'تور مجازی برای این ملک ایجاد نشده است.' });
      return;
    }

    const desiredStatus = req.body?.status === 'draft' ? 'draft' : 'published';
    const validation = validateVirtualTourGraph(tour, prop?.propertyType || tour.propertyType);

    if (desiredStatus === 'published' && !validation.canPublish) {
      res.status(400).json({
        error:
          validation.issues[0]?.message ||
          'پیش از انتشار باید نقاط الزامی، پوشش کامل ۳۶۰ و اتصالات مسیر کامل باشند.',
        validation,
      });
      return;
    }

    tour.status = desiredStatus;
    if (desiredStatus === 'published') {
      tour.publishedAt = new Date().toISOString();
      tour.publishedSnapshot = {
        publishedAt: tour.publishedAt,
        startSceneId: tour.startSceneId,
        scenes: structuredClone(tour.scenes),
      };
    } else {
      delete tour.publishedSnapshot;
    }
    tour.updatedAt = new Date().toISOString();

    appendAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.role,
      action: desiredStatus === 'published' ? 'virtual_tour_published' : 'virtual_tour_unpublished',
      entityType: 'virtual_tour',
      entityId: tour.id,
      summary: `${desiredStatus === 'published' ? 'انتشار' : 'توقف انتشار'} تور مجازی ۳۶۰ درجه ملک ${propertyId}`,
    });
    saveDb(db);

    res.json({ tour, validation });
  });

  // 12. Promote a User Draft Tour onto a Created Property Record
  app.post('/api/tours/:propertyId/promote-draft', (req: AuthedRequest, res) => {
    const propertyId = req.params.propertyId;
    const draftTourId = typeof req.body?.draftTourId === 'string' ? req.body.draftTourId.trim() : '';
    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(draftTourId)) {
      res.status(400).json({ error: 'شناسه پیش‌نویس یا ملک نامعتبر است.' });
      return;
    }

    const permDraft = canManagePropertyTour(req, draftTourId);
    const permTarget = canManagePropertyTour(req, propertyId);
    if (!permDraft.allowed || !permTarget.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: permDraft.reason || permTarget.reason });
      return;
    }

    const db = loadDb();
    const prop = db.tables.properties.find((p) => p.id === propertyId);
    const promoted = promoteDraftTourToProperty(db, {
      draftTourId,
      propertyId,
      propertyType: prop?.propertyType,
    });
    if (!promoted.promoted || !promoted.tour) {
      res.status(404).json({ error: 'تور پیش‌نویس یافت نشد.' });
      return;
    }
    saveDb(db);
    res.json({
      tour: promoted.tour,
      validation: validateVirtualTourGraph(promoted.tour, prop?.propertyType),
    });
  });

  // 13. Delete a Scene & Clean Up Its Storage & Capture Session
  app.delete('/api/tours/:propertyId/scenes/:sceneId', (req: AuthedRequest, res) => {
    const { propertyId, sceneId } = req.params;
    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sceneId)) {
      res.status(400).json({ error: 'شناسه نامعتبر است.' });
      return;
    }

    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }

    const db = loadDb();
    const prop = db.tables.properties.find((p) => p.id === propertyId);
    const tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
    if (!tour) {
      res.status(404).json({ error: 'تور مجازی یافت نشد.' });
      return;
    }

    tour.scenes = tour.scenes
      .filter((s) => s.id !== sceneId)
      .map((s) => ({
        ...s,
        hotspots: s.hotspots.filter((h) => h.targetSceneId !== sceneId),
      }));

    if (Array.isArray(db.tables.tour_capture_sessions)) {
      db.tables.tour_capture_sessions = db.tables.tour_capture_sessions.filter(
        (s) => !(s.propertyId === propertyId && s.roomId === sceneId)
      );
    }

    if (!cloudMode) {
      deleteTourSceneAssets(propertyId, sceneId);
    }

    const validation = validateVirtualTourGraph(tour, prop?.propertyType || tour.propertyType);
    if (!validation.canPublish) {
      tour.status = 'draft';
    }
    tour.updatedAt = new Date().toISOString();
    saveDb(db);

    res.json({ tour, validation });
  });

  // 14. Spatial 3D GPU Job Submission (forwards calibrated walkthrough keyframes + manifest to GPU worker)
  app.post('/api/tours/:propertyId/spatial-jobs', async (req: AuthedRequest, res) => {
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه ملک نامعتبر است.' });
      return;
    }
    const perm = canManagePropertyTour(req, propertyId);
    if (!perm.allowed) {
      res.status(req.authUser ? 403 : 401).json({ error: perm.reason });
      return;
    }

    const manifest = req.body?.manifest;
    const frames = Array.isArray(req.body?.frames) ? req.body.frames : [];
    const iterations = Math.min(30000, Math.max(1000, Number(req.body?.iterations) || 7000));
    if (!manifest || frames.length < 15) {
      res.status(400).json({
        error: 'برای بازسازی واقعی سه‌بعدی حداقل ۱۵ فریم کلیدی کالیبره‌شده به همراه مانیفست اسکن لازم است.',
      });
      return;
    }

    const endpoint = process.env.SPATIAL_3D_GPU_ENDPOINT?.trim();
    const workerKey = process.env.SPATIAL_3D_WORKER_API_KEY?.trim();
    const webhookSecret = process.env.SPATIAL_3D_WEBHOOK_SECRET?.trim();
    if (!endpoint || !workerKey || !webhookSecret) {
      res.status(503).json({
        accepted: false,
        status: 'unavailable',
        error:
          'سرور پردازشگر GPU (متغیر محیطی SPATIAL_3D_GPU_ENDPOINT) متصل نیست. بسته آفلاین ZIP را دانلود کرده و روی دستگاه دارای GPU انویدیا با spatial-processor اجرا کنید.',
        missing: [
          ...(!endpoint ? ['SPATIAL_3D_GPU_ENDPOINT'] : []),
          ...(!workerKey ? ['SPATIAL_3D_WORKER_API_KEY'] : []),
          ...(!webhookSecret ? ['SPATIAL_3D_WEBHOOK_SECRET'] : []),
          'NVIDIA CUDA GPU', 'COLMAP', '3D Gaussian Splatting',
        ],
      });
      return;
    }

    try {
      const JSZipMod = await import('jszip');
      const JSZip = JSZipMod.default;
      const zip = new JSZip();
      zip.file('walkthrough_manifest.json', JSON.stringify(manifest, null, 2));
      for (const fr of frames) {
        if (!fr || typeof fr.fileName !== 'string' || typeof fr.dataUrl !== 'string') continue;
        const base64 = fr.dataUrl.split(',')[1] || '';
        if (!base64) continue;
        zip.file(`images/${path.basename(fr.fileName)}`, Buffer.from(base64, 'base64'));
      }
      const zipBuffer = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
      const callbackBase =
        process.env.APP_URL?.trim() || `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
      const form = new FormData();
      form.append('propertyId', propertyId);
      form.append('iterations', String(iterations));
      form.append('callbackUrl', `${callbackBase}/api/tours/${encodeURIComponent(propertyId)}/spatial-webhook`);
      form.append('manifestJson', JSON.stringify(manifest));
      form.append('bundleZip', new Blob([Buffer.from(zipBuffer)], { type: 'application/zip' }), 'bundle.zip');

      const workerResp = await fetch(`${endpoint.replace(/\/$/, '')}/jobs`, {
        method: 'POST',
        headers: { 'X-Worker-Key': workerKey },
        body: form,
      });
      const workerJson = (await workerResp.json().catch(() => ({}))) as {
        jobId?: string;
        status?: string;
        detail?: { error?: string; missing?: string[] } | string;
      };
      if (!workerResp.ok || !workerJson.jobId) {
        const msg =
          typeof workerJson.detail === 'object'
            ? workerJson.detail?.error
            : workerJson.detail || 'ورکر GPU آماده پردازش نیست.';
        res.status(503).json({
          accepted: false,
          status: 'error',
          error: msg,
          missing: typeof workerJson.detail === 'object' ? workerJson.detail?.missing : undefined,
        });
        return;
      }

      const db = loadDb();
      let tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
      if (!tour) {
        tour = createEmptyVirtualTour({ propertyId });
        db.tables.virtual_tours = [...(db.tables.virtual_tours || []), tour];
      }
      tour.spatial3d = {
        ...(tour.spatial3d || { enabled: true }),
        enabled: true,
        status: 'queued',
        endpointConfigured: true,
        jobId: workerJson.jobId,
        message: 'اسکن پیوسته به صف پردازشگر COLMAP + 3D Gaussian Splatting ارسال شد.',
      };
      tour.updatedAt = new Date().toISOString();
      saveDb(db);

      res.status(202).json({
        accepted: true,
        jobId: workerJson.jobId,
        status: workerJson.status || 'queued',
        message: 'اسکن برای بازسازی واقعی سه‌بعدی ارسال شد.',
      });
    } catch (err) {
      res.status(502).json({
        accepted: false,
        status: 'error',
        error: err instanceof Error ? err.message : 'خطا در اتصال به سرور پردازشگر GPU.',
      });
    }
  });

  // 15. Poll Spatial 3D GPU Job Progress
  app.get('/api/tours/:propertyId/spatial-jobs/:jobId', async (req: AuthedRequest, res) => {
    const { propertyId, jobId } = req.params;
    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(jobId)) {
      res.status(400).json({ error: 'شناسه نامعتبر است.' });
      return;
    }
    const endpoint = process.env.SPATIAL_3D_GPU_ENDPOINT?.trim();
    const workerKey = process.env.SPATIAL_3D_WORKER_API_KEY?.trim();
    if (!endpoint || !workerKey) {
      res.status(503).json({ error: 'سرویس GPU یا کلید دسترسی پردازشگر پیکربندی نشده است.' });
      return;
    }
    try {
      const workerResp = await fetch(`${endpoint.replace(/\/$/, '')}/jobs/${encodeURIComponent(jobId)}`, { headers: { 'X-Worker-Key': workerKey } });
      if (!workerResp.ok) {
        res.status(workerResp.status).json({ error: 'وضعیت پردازش یافت نشد.' });
        return;
      }
      const data = (await workerResp.json()) as {
        status: 'queued' | 'processing' | 'ready' | 'error';
        progress?: number;
        stage?: string;
        message?: string;
      };
      const db = loadDb();
      const tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
      res.json({
        jobId,
        status: data.status,
        progress: Number(data.progress || 0),
        stage: data.stage,
        message: data.message || '',
        modelUrl: tour?.spatial3d?.modelUrl,
        manifestUrl: tour?.spatial3d?.manifestUrl,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'خطا در دریافت وضعیت GPU.' });
    }
  });

  // 16. Webhook Callback from Independent GPU Worker with Verified .splat + spatial_manifest.json
  app.post('/api/tours/:propertyId/spatial-webhook', (req: Request, res: Response) => {
    const propertyId = req.params.propertyId;
    if (!isSafeStorageSegment(propertyId)) {
      res.status(400).json({ error: 'شناسه نامعتبر است.' });
      return;
    }
    const secret = process.env.SPATIAL_3D_WEBHOOK_SECRET?.trim();
    if (!secret) {
      res.status(503).json({ error: 'کلید امن وب‌هوک پردازشگر تنظیم نشده است.' });
      return;
    }
    if (req.header('X-Spatial-Secret') !== secret) {
      res.status(401).json({ error: 'کلید احراز هویت ورکر نامعتبر است.' });
      return;
    }

    const status = String(req.body?.status || 'error');
    const db = loadDb();
    let tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
    if (!tour) {
      tour = createEmptyVirtualTour({ propertyId });
      db.tables.virtual_tours = [...(db.tables.virtual_tours || []), tour];
    }

    if (status !== 'ready') {
      tour.spatial3d = {
        ...(tour.spatial3d || { enabled: false }),
        enabled: false,
        status: 'error',
        message: String(req.body?.message || 'بازسازی سه‌بعدی با خطا متوقف شد.'),
      };
      tour.updatedAt = new Date().toISOString();
      saveDb(db);
      res.json({ ok: true, status: 'error' });
      return;
    }

    const splatBase64 = typeof req.body?.splatBase64 === 'string' ? req.body.splatBase64 : '';
    const spatialManifest = req.body?.spatialManifest;
    if (!splatBase64 || !spatialManifest) {
      res.status(400).json({ error: 'خروجی .splat یا مانیفست فضایی موجود نیست.' });
      return;
    }

    const splatBuf = Buffer.from(splatBase64, 'base64');
    if (splatBuf.length === 0 || splatBuf.length % 32 !== 0) {
      res.status(400).json({ error: 'ساختار باینری فایل .splat نامعتبر است.' });
      return;
    }

    const outDir = path.join(TOURS_STORAGE_ROOT, propertyId, 'spatial');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'scene.splat'), splatBuf);
    fs.writeFileSync(
      path.join(outDir, 'spatial_manifest.json'),
      JSON.stringify(spatialManifest, null, 2),
      'utf-8'
    );

    tour.engine = 'spatial_3d';
    tour.spatial3d = {
      enabled: true,
      status: 'ready',
      endpointConfigured: true,
      jobId: typeof req.body?.jobId === 'string' ? req.body.jobId : tour.spatial3d?.jobId,
      format: 'splat',
      modelUrl: `/api/tours/media/${encodeURIComponent(propertyId)}/spatial/scene.splat`,
      assetUrl: `/api/tours/media/${encodeURIComponent(propertyId)}/spatial/scene.splat`,
      manifestUrl: `/api/tours/media/${encodeURIComponent(propertyId)}/spatial/spatial_manifest.json`,
      registeredImages: Number(req.body?.registeredImages || 0),
      sparsePointsCount: Number(spatialManifest.sparsePointsCount || 0),
      message: 'بازسازی واقعی COLMAP + 3D Gaussian Splatting تکمیل شد.',
    };
    tour.updatedAt = new Date().toISOString();
    saveDb(db);
    res.json({ ok: true, status: 'ready', splatBytes: splatBuf.length });
  });

  // 17. Serve Stored Spatial 3D Artifacts (.splat / .ply / spatial_manifest.json)
  app.get('/api/tours/media/:propertyId/spatial/:filename', (req: AuthedRequest, res: Response) => {
    const { propertyId, filename } = req.params;
    if (
      !isSafeStorageSegment(propertyId) ||
      !['scene.splat', 'point_cloud.ply', 'spatial_manifest.json', 'scene.glb'].includes(filename)
    ) {
      res.status(400).json({ error: 'نام فایل مجاز نیست.' });
      return;
    }
    const target = path.join(TOURS_STORAGE_ROOT, propertyId, 'spatial', filename);
    if (!fs.existsSync(target)) {
      res.status(404).json({ error: 'فایل مدل سه‌بعدی یافت نشد.' });
      return;
    }
    res.setHeader(
      'Content-Type',
      filename.endsWith('.json') ? 'application/json; charset=utf-8' : filename.endsWith('.glb') ? 'model/gltf-binary' : 'application/octet-stream'
    );
    res.sendFile(target);
  });
}
