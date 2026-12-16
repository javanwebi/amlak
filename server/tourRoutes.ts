import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import {
  DEFAULT_AGENCY_ID,
  DEFAULT_AGENCY_NAME,
  DEFAULT_SCENE_FADE_MS,
  MANDATORY_START_SCENE_ID,
  REQUIRED_SCENE_IDS,
  SCENE_TYPE_LABELS,
  clampAngle,
  createEmptyVirtualTour,
  evaluateEquirectangularRatio,
  isSafeAssetPath,
  isValidSceneId,
  normalizeYaw,
  sanitizeHotspot,
  validateVirtualTourGraph,
} from '../src/tour360/tourGraphLogic.ts';
import type {
  NonInteractiveVideoAsset,
  TourCaptureMethod,
  TourScene,
  TourSceneType,
  VirtualTourRecord,
} from '../src/tour360/types.ts';
import type { UserRecord } from '../src/types.ts';
import { appendAuditLog, loadDb, saveDb } from './repository.ts';
import {
  TOURS_STORAGE_ROOT,
  deleteTourSceneAssets,
  getTourProcessingJob,
  isSafeStorageSegment,
  queuePanoramaUploadProcessing,
  resolveTourVideosDir,
} from './tourMediaService.ts';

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

const VALID_CAPTURE_METHODS: TourCaptureMethod[] = ['panorama_360', 'video_360', 'standard_video'];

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

function detectVideoMagic(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 16) return null;
  // MP4 / MOV ISO Base Media ('ftyp' at bytes 4..8)
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { ext: '.mp4', mime: 'video/mp4' };
  }
  // WebM / Matroska EBML header
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { ext: '.webm', mime: 'video/webm' };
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
    return { allowed: false, reason: 'برای مدیریت بازدید مجازی ابتدا وارد حساب کاربری شوید.', agencyId: DEFAULT_AGENCY_ID };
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

  // Property owner managing their own draft or submitted property tour
  if (prop && prop.createdByUserId === user.id) {
    return { allowed: true, agencyId: DEFAULT_AGENCY_ID };
  }

  // Allow authenticated user to prepare a draft tour keyed to their own draft registration ID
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

export function registerVirtualTourRoutes(app: Express): void {
  // 1. CDN-Compatible Static Delivery for Multi-Resolution Panorama Tiles & Previews
  app.get('/tours/:propertyId/:sceneId/*', (req, res) => {
    const { propertyId, sceneId } = req.params;
    const rawRest = (req.params as Record<string, string>)['0'] || '';

    if (!isSafeStorageSegment(propertyId) || !isSafeStorageSegment(sceneId)) {
      res.status(400).json({ error: 'مسیر تور نامعتبر است.' });
      return;
    }

    // Strict file confinement against path traversal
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

    // Immutable CDN & browser caching for tile pyramids; short revalidation for preview/equirect
    const isTile = rawRest.startsWith('1/') || rawRest.startsWith('2/') || rawRest.startsWith('fallback/');
    res.setHeader(
      'Cache-Control',
      isTile ? 'public, max-age=31536000, immutable' : 'public, max-age=86400'
    );
    res.sendFile(resolved);
  });

  // 2. Serve Uploaded Videos (360° video or separate non-interactive walkthrough video)
  app.get('/tours/:propertyId/videos/:filename', (req, res) => {
    const { propertyId } = req.params;
    const filename = path.basename(req.params.filename || '');
    if (!isSafeStorageSegment(propertyId) || !filename) {
      res.status(400).json({ error: 'مسیر ویدیو نامعتبر است.' });
      return;
    }
    const videosDir = resolveTourVideosDir(propertyId);
    const resolved = path.resolve(videosDir, filename);
    if (!resolved.startsWith(videosDir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'ویدیو یافت نشد.' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=604800');
    res.sendFile(resolved);
  });

  // 3. List all virtual tours (staff gets drafts + published; public gets published marketplace tours)
  app.get('/api/tours', (req: AuthedRequest, res) => {
    const db = loadDb();
    const isStaff = Boolean(
      req.authUser && ['super_admin', 'listing_manager', 'advisor'].includes(req.authUser.role)
    );
    const tours = (db.tables.virtual_tours || []).filter((t) =>
      isStaff ? true : t.status === 'published' && t.marketplaceVisible
    );
    res.json({
      tours: tours.map((t) => ({
        id: t.id,
        propertyId: t.propertyId,
        agencyId: t.agencyId,
        agencyName: t.agencyName,
        status: t.status,
        sceneCount: t.scenes.length,
        hasRequiredEntrance:
          t.scenes.some((s) => s.id === 'front_door') &&
          t.scenes.some((s) => s.id === 'entrance_hall'),
        validation: validateVirtualTourGraph(t),
        updatedAt: t.updatedAt,
      })),
    });
  });

  // 4. Get Single Property Virtual Tour (lazy-fetched ONLY when visitor opens the 360 tour or admin edits it)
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
    const isOwner = Boolean(req.authUser && prop?.createdByUserId === req.authUser.id);

    if (!tour) {
      if (isStaff || isOwner) {
        const empty = createEmptyVirtualTour({ propertyId });
        res.json({
          tour: empty,
          exists: false,
          validation: validateVirtualTourGraph(empty),
        });
        return;
      }
      res.status(404).json({ error: 'بازدید مجازی ۳۶۰ درجه برای این ملک ثبت نشده است.' });
      return;
    }

    if (tour.status !== 'published' && !isStaff && !isOwner) {
      res.status(404).json({ error: 'بازدید مجازی این ملک هنوز منتشر نشده است.' });
      return;
    }

    res.json({
      tour,
      exists: true,
      validation: validateVirtualTourGraph(tour),
    });
  });

  // 5. Upload a 360° Panoramic Scene (multipart-free JSON dataUrl up to 24MB -> stored on disk, NEVER in DB)
  app.post('/api/tours/:propertyId/scenes/upload', async (req: AuthedRequest, res) => {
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

    const { dataUrl, sceneId: rawSceneId, sceneType: rawType, title: rawTitle, mapX, mapY } = req.body ?? {};
    const sceneId = typeof rawSceneId === 'string' ? rawSceneId.trim().toLowerCase() : '';
    if (!isValidSceneId(sceneId)) {
      res.status(400).json({
        error: 'شناسه صحنه معتبر نیست (فقط حروف انگلیسی کوچک، عدد و خط زیر، مثلاً front_door یا living_room).',
      });
      return;
    }

    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'لطفاً یک تصویر معتبر پانورامای ۳۶۰ درجه (JPG، PNG یا WebP) انتخاب کنید.' });
      return;
    }

    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      res.status(400).json({ error: 'داده تصویر ارسالی ناقص است.' });
      return;
    }

    const buf = Buffer.from(dataUrl.slice(commaIdx + 1), 'base64');
    if (buf.length === 0 || buf.length > 24 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم فایل پانوراما باید کمتر از ۲۴ مگابایت باشد.' });
      return;
    }

    const magic = detectImageMagic(buf);
    if (!magic) {
      res.status(400).json({ error: 'فایل انتخاب‌شده یک تصویر معتبر JPG، PNG یا WebP نیست.' });
      return;
    }

    const sceneType: TourSceneType = VALID_SCENE_TYPES.includes(rawType) ? rawType : 'other';
    const title =
      typeof rawTitle === 'string' && rawTitle.trim()
        ? rawTitle.trim().slice(0, 64)
        : SCENE_TYPE_LABELS[sceneType];

    try {
      const { job, immediatePreviewUrl, immediatePanoramaUrl, sourceWidth, sourceHeight } =
        await queuePanoramaUploadProcessing({
          propertyId,
          sceneId,
          inputBuffer: buf,
          onComplete: (result) => {
            const freshDb = loadDb();
            const freshTour = (freshDb.tables.virtual_tours || []).find(
              (t) => t.propertyId === propertyId
            );
            const targetScene = freshTour?.scenes.find((s) => s.id === sceneId);
            if (targetScene && freshTour) {
              targetScene.panoramaUrl = result.panoramaUrl;
              targetScene.previewUrl = result.previewUrl;
              targetScene.renderMode = 'multires';
              targetScene.multiRes = result.multiRes;
              targetScene.sourceWidth = result.sourceWidth;
              targetScene.sourceHeight = result.sourceHeight;
              targetScene.processingStatus = 'ready';
              freshTour.updatedAt = new Date().toISOString();
              saveDb(freshDb);
            }
          },
          onError: () => {
            const freshDb = loadDb();
            const freshTour = (freshDb.tables.virtual_tours || []).find(
              (t) => t.propertyId === propertyId
            );
            const targetScene = freshTour?.scenes.find((s) => s.id === sceneId);
            if (targetScene && freshTour) {
              targetScene.renderMode = 'equirectangular';
              targetScene.processingStatus = 'ready';
              freshTour.updatedAt = new Date().toISOString();
              saveDb(freshDb);
            }
          },
        });

      const db = loadDb();
      const tour = getOrCreateTourInDb(propertyId, perm.agencyId);
      const existingIdx = tour.scenes.findIndex((s) => s.id === sceneId);
      const existingScene = existingIdx >= 0 ? tour.scenes[existingIdx] : undefined;

      const updatedScene: TourScene = {
        id: sceneId,
        type: sceneType,
        title,
        panoramaUrl: immediatePanoramaUrl,
        previewUrl: immediatePreviewUrl,
        renderMode: 'equirectangular',
        initialYaw: existingScene?.initialYaw ?? 0,
        initialPitch: existingScene?.initialPitch ?? 0,
        initialHfov: existingScene?.initialHfov ?? 100,
        minPitch: -85,
        maxPitch: 85,
        minHfov: 52,
        maxHfov: 118,
        mapX: Number.isFinite(Number(mapX)) ? clampAngle(Number(mapX), 8, 92) : existingScene?.mapX ?? 50,
        mapY: Number.isFinite(Number(mapY)) ? clampAngle(Number(mapY), 8, 92) : existingScene?.mapY ?? 50,
        sourceWidth,
        sourceHeight,
        processingStatus: 'processing',
        hotspots: existingScene?.hotspots ?? [],
      };

      // Helpful default entry hotspot when front_door is uploaded and entrance_hall already exists (or vice-versa)
      if (
        sceneId === 'front_door' &&
        updatedScene.hotspots.length === 0 &&
        tour.scenes.some((s) => s.id === 'entrance_hall')
      ) {
        updatedScene.hotspots.push({
          id: 'hs-front-enter',
          type: 'enter',
          label: 'ورود به خانه',
          yaw: 0,
          pitch: -10,
          targetSceneId: 'entrance_hall',
        });
      }

      if (existingIdx >= 0) {
        tour.scenes[existingIdx] = updatedScene;
      } else {
        tour.scenes.push(updatedScene);
      }

      // If entrance_hall was just added and front_door exists without an entry link, keep it draft so agent can place hotspot accurately
      tour.captureMethod = 'panorama_360';
      tour.updatedAt = new Date().toISOString();
      saveDb(db);

      const ratioCheck = evaluateEquirectangularRatio(sourceWidth, sourceHeight);

      res.status(201).json({
        scene: updatedScene,
        tour,
        job,
        ratioCheck,
        validation: validateVirtualTourGraph(tour),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'خطا در ذخیره‌سازی و پردازش پانوراما.',
      });
    }
  });

  // 6. Upload 360° Video or Separate Ordinary Non-Interactive Property Video
  app.post('/api/tours/:propertyId/videos/upload', (req: AuthedRequest, res) => {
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

    const { dataUrl, title, is360Video } = req.body ?? {};
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:video/')) {
      res.status(400).json({ error: 'فرمت ویدیو نامعتبر است. فرمت‌های MP4 و WebM پشتیبانی می‌شوند.' });
      return;
    }

    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      res.status(400).json({ error: 'داده ویدیو ناقص است.' });
      return;
    }

    const buf = Buffer.from(dataUrl.slice(commaIdx + 1), 'base64');
    if (buf.length === 0 || buf.length > 35 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم ویدیو باید کمتر از ۳۵ مگابایت باشد.' });
      return;
    }

    const magic = detectVideoMagic(buf);
    if (!magic) {
      res.status(400).json({ error: 'فایل انتخابی یک ویدیوی معتبر MP4 یا WebM نیست.' });
      return;
    }

    const videosDir = resolveTourVideosDir(propertyId);
    fs.mkdirSync(videosDir, { recursive: true });
    const safeFile = `vid-${crypto.randomUUID().slice(0, 10)}${magic.ext}`;
    const targetPath = path.resolve(videosDir, safeFile);
    if (!targetPath.startsWith(videosDir + path.sep)) {
      res.status(400).json({ error: 'مسیر ذخیره‌سازی ویدیو نامعتبر است.' });
      return;
    }
    fs.writeFileSync(targetPath, buf);

    const db = loadDb();
    const tour = getOrCreateTourInDb(propertyId, perm.agencyId);
    const asset: NonInteractiveVideoAsset = {
      id: `vasset-${crypto.randomUUID().slice(0, 8)}`,
      title:
        typeof title === 'string' && title.trim()
          ? title.trim().slice(0, 80)
          : is360Video
          ? 'ویدیوی ۳۶۰ درجه ملک'
          : 'ویدیوی معرفی ملک (غیرتعاملی)',
      url: `/tours/${propertyId}/videos/${safeFile}`,
      mimeType: magic.mime,
      sizeBytes: buf.length,
      uploadedAt: new Date().toISOString(),
      is360Video: Boolean(is360Video),
      note: is360Video
        ? 'ویدیوی ۳۶۰ درجه ذخیره شد. برای حرکت اتاق‌به‌اتاق با فلش‌های درب، استخراج فریم‌های کروی (Equirectangular) از دوربین ۳۶۰ درجه پیشنهاد می‌شود.'
        : 'ویدیوی معمولی گوشی به‌صورت مستقل از تور ۳۶۰ درجه نمایش داده می‌شود و جایگزین تور کروی تعاملی نیست.',
    };

    tour.attachedVideos = [asset, ...(tour.attachedVideos || [])].slice(0, 4);
    tour.updatedAt = new Date().toISOString();
    saveDb(db);

    res.status(201).json({ video: asset, tour });
  });

  // 7. Poll Background Multi-Resolution Tile Processing Job
  app.get('/api/tours/:propertyId/jobs/:jobId', (req: AuthedRequest, res) => {
    const job = getTourProcessingJob(req.params.jobId);
    if (!job || job.propertyId !== req.params.propertyId) {
      res.status(404).json({ error: 'وضعیت پردازش یافت نشد.' });
      return;
    }
    res.json({ job });
  });

  // 8. Save Virtual Tour Scene Graph & Hotspots (Strict Validation + Ownership Check)
  app.put('/api/tours/:propertyId', (req: AuthedRequest, res) => {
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
    const tour = getOrCreateTourInDb(propertyId, perm.agencyId);

    if (typeof body.marketplaceVisible === 'boolean') {
      tour.marketplaceVisible = body.marketplaceVisible;
    }
    if (typeof body.captureMethod === 'string' && VALID_CAPTURE_METHODS.includes(body.captureMethod as TourCaptureMethod)) {
      tour.captureMethod = body.captureMethod as TourCaptureMethod;
    }
    if (Number.isFinite(Number(body.sceneFadeDurationMs))) {
      tour.sceneFadeDurationMs = Math.max(200, Math.min(450, Math.round(Number(body.sceneFadeDurationMs))));
    } else {
      tour.sceneFadeDurationMs = DEFAULT_SCENE_FADE_MS;
    }

    // Always enforce front_door start rule
    tour.startSceneId = MANDATORY_START_SCENE_ID;
    tour.requiredScenes = [...REQUIRED_SCENE_IDS];

    if (Array.isArray(body.scenes)) {
      const existingById = new Map(tour.scenes.map((s) => [s.id, s]));
      const sanitizedScenes: TourScene[] = [];

      for (const rawScene of body.scenes.slice(0, 24)) {
        if (!rawScene || typeof rawScene !== 'object') continue;
        const id = typeof rawScene.id === 'string' ? rawScene.id.trim().toLowerCase() : '';
        if (!isValidSceneId(id)) continue;

        const existing = existingById.get(id);
        const panoramaUrl =
          typeof rawScene.panoramaUrl === 'string' && isSafeAssetPath(rawScene.panoramaUrl)
            ? rawScene.panoramaUrl
            : existing?.panoramaUrl || '';
        const previewUrl =
          typeof rawScene.previewUrl === 'string' && isSafeAssetPath(rawScene.previewUrl)
            ? rawScene.previewUrl
            : existing?.previewUrl || panoramaUrl;

        const sceneType: TourSceneType = VALID_SCENE_TYPES.includes(rawScene.type)
          ? rawScene.type
          : existing?.type || 'other';

        const hotspots = Array.isArray(rawScene.hotspots)
          ? rawScene.hotspots.slice(0, 24).map((h: Record<string, unknown>, idx: number) => sanitizeHotspot(h, idx))
          : existing?.hotspots || [];

        sanitizedScenes.push({
          id,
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
          initialPitch: clampAngle(Number(rawScene.initialPitch ?? existing?.initialPitch ?? 0), -60, 60),
          initialHfov: clampAngle(Number(rawScene.initialHfov ?? existing?.initialHfov ?? 100), 55, 120),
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
          sourceWidth: existing?.sourceWidth,
          sourceHeight: existing?.sourceHeight,
          processingStatus: existing?.processingStatus || 'ready',
          hotspots,
        });
      }
      tour.scenes = sanitizedScenes;
    }

    const validation = validateVirtualTourGraph(tour);

    // Never allow an invalid or incomplete tour to stay or become published
    if (body.status === 'published') {
      if (!validation.canPublish) {
        res.status(400).json({
          error: validation.issues[0]?.message || 'تور مجازی ناقص است و قابل انتشار نیست.',
          validation,
        });
        return;
      }
      tour.status = 'published';
      tour.publishedAt = tour.publishedAt || new Date().toISOString();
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

  // 9. Explicit Publish / Unpublish Endpoint with Mandatory Graph Verification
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
    const tour = (db.tables.virtual_tours || []).find((t) => t.propertyId === propertyId);
    if (!tour) {
      res.status(404).json({ error: 'تور مجازی برای این ملک ایجاد نشده است.' });
      return;
    }

    const desiredStatus = req.body?.status === 'draft' ? 'draft' : 'published';
    const validation = validateVirtualTourGraph(tour);

    if (desiredStatus === 'published' && !validation.canPublish) {
      res.status(400).json({
        error: validation.issues[0]?.message || 'پیش از انتشار باید درب ورودی، هال ورودی و تمام اتصالات کامل باشند.',
        validation,
      });
      return;
    }

    tour.status = desiredStatus;
    if (desiredStatus === 'published') {
      tour.publishedAt = new Date().toISOString();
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

  // 10. Delete a Scene & Clean Up Its Disk Storage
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

    deleteTourSceneAssets(propertyId, sceneId);

    const validation = validateVirtualTourGraph(tour);
    if (!validation.canPublish) {
      tour.status = 'draft';
    }
    tour.updatedAt = new Date().toISOString();
    saveDb(db);

    res.json({ tour, validation });
  });
}
