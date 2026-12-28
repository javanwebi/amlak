import {cloudMode,cloudDatabaseMiddleware,writeImage,readImage,ownsImages} from './server/cloudPersistence.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  SESSION_COOKIE_NAME,
  buildClearSessionCookie,
  buildPersistentSessionCookie,
  checkLoginRateLimit,
  clearFailedLogin,
  createSessionToken,
  generateTemporaryPassword,
  hashPassword,
  parseCookieHeader,
  recordFailedLogin,
  revokeSessionToken,
  toPublicUser,
  verifyPassword,
  verifySessionToken,
} from './server/auth.ts';
import {
  AiConsultantError,
  askRealEstateConsultant,
  type ConsultantConversationTurn,
} from './server/aiConsultant.ts';
import {
  appendAuditLog,
  appendUserActivity,
  generateTrackingCode,
  loadDb,
  saveDb,
} from './server/repository.ts';
import {
  promoteDraftTourToProperty,
  registerVirtualTourRoutes,
} from './server/tourRoutes.ts';
import { hasValidPublishedVirtualTour } from './src/tour360/tourGraphLogic.ts';
import type {
  DealType,
  PropertyRecord,
  PropertyStatus,
  PropertyType,
  UserRecord,
  UserRole,
  ViewingStatus,
} from './src/types.ts';
import {
  normalizeDigitsToAscii,
  sanitizePublicProperty,
} from './src/utils/propertyLogic.ts';
import {
  isValidIranMobile,
  isValidUsername,
  normalizeIranMobile,
  normalizeUsername,
} from './src/utils/authLogic.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_UPLOADS_DIR = path.resolve(process.cwd(), 'uploads', 'public');
const PRIVATE_UPLOADS_DIR = path.resolve(process.cwd(), 'uploads', 'private');

if(!cloudMode){fs.mkdirSync(PUBLIC_UPLOADS_DIR, { recursive: true });fs.mkdirSync(PRIVATE_UPLOADS_DIR, { recursive: true });}

interface AuthedRequest extends Request {
  authUser?: UserRecord;
  authToken?: string;
  authViaCookie?: boolean;
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 10 ? token : null;
}

function getCookieSessionToken(req: Request): string | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME];
  return token && token.length > 10 ? token : null;
}

function isTrustedCookieMutationOrigin(req: Request): boolean {
  if (req.headers['x-requested-with']) return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const host = String(req.headers.host || '').toLowerCase();
    return Boolean(originHost && (originHost === forwardedHost || originHost === host));
  } catch {
    return false;
  }
}

function attachAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const bearer = getBearerToken(req);
  const cookieToken = bearer ? null : getCookieSessionToken(req);
  const token = bearer || cookieToken;
  if (!token) {
    next();
    return;
  }
  const payload = verifySessionToken(token);
  if (!payload) {
    next();
    return;
  }
  const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (cookieToken && isMutation && !isTrustedCookieMutationOrigin(req)) {
    res.status(403).json({ error: 'درخواست نامعتبر است.' });
    return;
  }
  const db = loadDb();
  const user = db.tables.users.find((u) => u.id === payload.uid && u.active);
  if (user) {
    req.authUser = user;
    req.authToken = token;
    req.authViaCookie = Boolean(cookieToken);
  }
  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser) {
    res.status(401).json({ error: 'برای دسترسی به این بخش ابتدا وارد حساب کاربری شوید.' });
    return;
  }
  next();
}

function requireRole(roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'احراز هویت الزامی است.' });
      return;
    }
    if (!roles.includes(req.authUser.role)) {
      res.status(403).json({ error: 'شما مجوز دسترسی به این بخش را ندارید.' });
      return;
    }
    next();
  };
}

function validateImageMagicBytes(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: '.jpg', mime: 'image/jpeg' };
  }
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { ext: '.png', mime: 'image/png' };
  }
  // WebP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', mime: 'image/webp' };
  }
  return null;
}

function safeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  const escaped = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${escaped.replace(/"/g, '""')}"`;
}

function createSlug(title: string, code: string): string {
  const clean = title
    .trim()
    .replace(/[^\u0600-\u06FFa-zA-Z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return `${clean || 'property'}-${code.toLowerCase()}`;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

const VALID_DEALS: DealType[] = ['sale', 'rent', 'full_mortgage', 'presale', 'exchange'];
const VALID_TYPES: PropertyType[] = [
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

export async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: cloudMode ? '4300kb' : '40mb' }));
  app.use(cloudDatabaseMiddleware);
  app.use(attachAuth);
  registerVirtualTourRoutes(app);

  // ---------- Public Bootstrap ----------
  app.get('/api/bootstrap', (_req, res) => {
    const db = loadDb();
    const envPasscodeConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
    const hasAdmin =
      db.meta.adminClaimed || db.tables.users.some((u) => u.role === 'super_admin' && u.active);
    res.json({
      advisors: db.tables.advisors.filter((a) => a.active),
      neighborhoods: db.tables.neighborhoods.filter((n) => n.active),
      heroSlides: db.tables.hero_slides
        .filter((s) => s.active)
        .sort((a, b) => a.order - b.order),
      adminSetupRequired: !cloudMode && !envPasscodeConfigured && !hasAdmin,
      adminPasscodeEnabled: envPasscodeConfigured,
    });
  });

  // ---------- Authentication ----------
  app.get('/api/auth/me', (req: AuthedRequest, res) => {
    if (!req.authUser) {
      res.json({ user: null });
      return;
    }
    res.json({ user: toPublicUser(req.authUser) });
  });

  app.post('/api/auth/register', (req, res) => {
    const { fullName, username, email, password, phone } = req.body ?? {};
    const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
    const cleanPhone = typeof phone === 'string' ? normalizeIranMobile(phone) : '';
    const rawUsername = typeof username === 'string' ? username : '';
    const cleanUsername = normalizeUsername(rawUsername);
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

    if (cleanName.length < 3 || cleanName.length > 80) {
      res.status(400).json({ error: 'نام و نام خانوادگی الزامی است (بین ۳ تا ۸۰ کاراکتر).' });
      return;
    }
    if (!isValidIranMobile(cleanPhone)) {
      res.status(400).json({ error: 'شماره موبایل معتبر ایران (مانند 09131234567) الزامی است.' });
      return;
    }
    if (!isValidUsername(cleanUsername)) {
      res.status(400).json({
        error: 'نام کاربری الزامی است (۳ تا ۳۲ حرف انگلیسی، عدد، نقطه یا زیرخط بدون فاصله).',
      });
      return;
    }
    if (cleanEmail && !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'نشانی ایمیل واردشده معتبر نیست.' });
      return;
    }
    if (typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'رمز عبور الزامی است و باید حداقل ۸ کاراکتر باشد.' });
      return;
    }

    const db = loadDb();
    if (
      db.tables.users.some(
        (u) => (u.username && u.username.toLowerCase() === cleanUsername) || (u.email && u.email === cleanUsername)
      )
    ) {
      res.status(409).json({ error: 'این نام کاربری پیش‌تر ثبت شده است. نام دیگری انتخاب کنید.' });
      return;
    }
    if (db.tables.users.some((u) => u.phone && normalizeIranMobile(u.phone) === cleanPhone)) {
      res.status(409).json({ error: 'این شماره موبایل پیش‌تر در سامانه ثبت شده است.' });
      return;
    }
    if (cleanEmail && db.tables.users.some((u) => u.email === cleanEmail)) {
      res.status(409).json({ error: 'این نشانی ایمیل پیش‌تر ثبت شده است.' });
      return;
    }

    const now = new Date().toISOString();
    const user: UserRecord = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      fullName: cleanName,
      username: cleanUsername,
      email: cleanEmail,
      phone: cleanPhone,
      phoneVerified: false,
      passwordHash: hashPassword(password),
      role: 'customer',
      active: true,
      createdAt: now,
      updatedAt: now,
    };

    db.tables.users.push(user);
    appendUserActivity(db, {
      userId: user.id,
      title: 'ایجاد حساب کاربری',
      detail: `حساب کاربری شما با نام کاربری «${cleanUsername}» ثبت و فعال شد.`,
    });
    saveDb(db);

    const token = createSessionToken(user);
    res.setHeader('Set-Cookie', buildPersistentSessionCookie(token));
    res.status(201).json({ token, user: toPublicUser(user) });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, email, identifier, password } = req.body ?? {};
    const rawId =
      typeof identifier === 'string' && identifier.trim()
        ? identifier
        : typeof username === 'string' && username.trim()
        ? username
        : typeof email === 'string'
        ? email
        : '';
    const cleanId = normalizeUsername(rawId);
    const cleanPhone = normalizeIranMobile(rawId);
    const ipKey = `${req.ip || 'local'}:${cleanId}`;
    const rate = checkLoginRateLimit(ipKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: `تعداد تلاش‌های ناموفق بیش از حد مجاز است. لطفاً ${Math.ceil((rate.retryAfterSec || 60) / 60)} دقیقه دیگر تلاش کنید.`,
      });
      return;
    }

    if (!cleanId || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'نام کاربری و رمز عبور الزامی هستند.' });
      return;
    }

    const db = loadDb();
    const user = db.tables.users.find(
      (u) =>
        (u.username && u.username.toLowerCase() === cleanId) ||
        (u.email && u.email.toLowerCase() === cleanId) ||
        (isValidIranMobile(cleanPhone) && u.phone && normalizeIranMobile(u.phone) === cleanPhone)
    );
    if (!user || !user.active || !verifyPassword(password, user.passwordHash)) {
      recordFailedLogin(ipKey);
      res.status(401).json({ error: 'نام کاربری یا رمز عبور نادرست است.' });
      return;
    }

    clearFailedLogin(ipKey);
    const token = createSessionToken(user);
    res.setHeader('Set-Cookie', buildPersistentSessionCookie(token));
    res.json({ token, user: toPublicUser(user) });
  });

  app.post('/api/auth/forgot-password-request', (req, res) => {
    const { identifier, phone, note } = req.body ?? {};
    const cleanId = typeof identifier === 'string' ? normalizeUsername(identifier).slice(0, 60) : '';
    const cleanPhone = typeof phone === 'string' ? normalizeIranMobile(phone) : '';
    const ipKey = `forgot:${req.ip || 'local'}`;
    const rate = checkLoginRateLimit(ipKey);
    if (!rate.allowed) {
      res.status(429).json({
        error: 'درخواست‌های شما بیش از حد مجاز است. لطفاً کمی بعد تلاش کنید.',
      });
      return;
    }
    if (!cleanId && !isValidIranMobile(cleanPhone)) {
      res.status(400).json({ error: 'لطفاً نام کاربری یا شماره موبایل ثبت‌شده را وارد کنید.' });
      return;
    }
    if (cleanPhone && !isValidIranMobile(cleanPhone)) {
      res.status(400).json({ error: 'شماره موبایل واردشده معتبر نیست.' });
      return;
    }

    recordFailedLogin(ipKey);
    const db = loadDb();
    const detailLines = [
      'درخواست ارسال رمز عبور جدید از طریق پیامک.',
      cleanId ? `نام کاربری اعلام‌شده: ${cleanId}` : '',
      cleanPhone ? `شماره موبایل: ${cleanPhone}` : '',
      typeof note === 'string' && note.trim() ? `توضیح کاربر: ${note.trim().slice(0, 300)}` : '',
    ].filter(Boolean);

    db.tables.contact_messages.unshift({
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      fullName: cleanId || 'کاربر متقاضی بازیابی رمز',
      phone: cleanPhone || 'نامشخص',
      subject: 'درخواست بازیابی رمز عبور',
      message: detailLines.join(' | '),
      status: 'new',
      createdAt: new Date().toISOString(),
    });
    saveDb(db);

    res.status(201).json({
      ok: true,
      message:
        'درخواست بازیابی رمز عبور برای مشاوران بام یزد ثبت شد. همچنین می‌توانید مستقیم با مشاور تماس گرفته یا پیامک ارسال کنید.',
    });
  });

  app.post('/api/auth/admin-setup', (req, res) => {
    if(cloudMode){res.status(403).json({error:'راه‌اندازی عمومی مدیر در محیط ابری غیرفعال است.'});return;}
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      res.status(403).json({
        error: 'رمز مدیریت از طریق تنظیمات سرور پیکربندی شده است؛ از بخش ورود مدیر استفاده کنید.',
      });
      return;
    }

    const db = loadDb();
    const hasAdmin =
      db.meta.adminClaimed || db.tables.users.some((u) => u.role === 'super_admin' && u.active);
    if (hasAdmin) {
      res.status(409).json({ error: 'حساب مدیریت پیش‌تر راه‌اندازی شده است.' });
      return;
    }

    const { fullName, username, email, password, phone } = req.body ?? {};
    const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
    const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const derivedUsername =
      typeof username === 'string' && username.trim()
        ? normalizeUsername(username)
        : cleanEmail
        ? normalizeUsername(cleanEmail.split('@')[0].replace(/[^a-z0-9._-]/g, '') || 'admin')
        : '';
    const cleanPhone = typeof phone === 'string' ? normalizeIranMobile(phone) : '';

    if (
      cleanName.length < 3 ||
      (!isValidUsername(derivedUsername) && !isValidEmail(cleanEmail)) ||
      typeof password !== 'string' ||
      password.length < 8
    ) {
      res.status(400).json({ error: 'نام کامل، نام کاربری معتبر و رمز عبور حداقل ۸ کاراکتری الزامی است.' });
      return;
    }

    if (
      db.tables.users.some(
        (u) =>
          (derivedUsername && u.username === derivedUsername) ||
          (cleanEmail && u.email === cleanEmail)
      )
    ) {
      res.status(409).json({ error: 'این نام کاربری یا ایمیل قبلاً در سیستم ثبت شده است.' });
      return;
    }

    const now = new Date().toISOString();
    const adminUser: UserRecord = {
      id: `usr-admin-${crypto.randomUUID().slice(0, 6)}`,
      fullName: cleanName,
      username: isValidUsername(derivedUsername) ? derivedUsername : 'admin',
      email: cleanEmail,
      phone: cleanPhone,
      phoneVerified: false,
      passwordHash: hashPassword(password),
      role: 'super_admin',
      active: true,
      createdAt: now,
      updatedAt: now,
    };

    db.tables.users.push(adminUser);
    db.meta.adminClaimed = true;
    appendAuditLog(db, {
      actorUserId: adminUser.id,
      actorName: adminUser.fullName,
      actorRole: adminUser.role,
      action: 'admin_claimed',
      entityType: 'system',
      entityId: adminUser.id,
      summary: 'راه‌اندازی اولیه حساب مدیر کل سامانه',
    });
    saveDb(db);

    const token = createSessionToken(adminUser);
    res.setHeader('Set-Cookie', buildPersistentSessionCookie(token));
    res.status(201).json({ token, user: toPublicUser(adminUser) });
  });

  app.post('/api/auth/admin-passcode-login', (req, res) => {
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (!envPasscode) {
      res.status(404).json({ error: 'ورود با کد مدیریت سرور پیکربندی نشده است.' });
      return;
    }
    const { passcode } = req.body ?? {};
    const ipKey = `admin-passcode:${req.ip || 'local'}`;
    const rate = checkLoginRateLimit(ipKey);
    if (!rate.allowed) {
      res.status(429).json({ error: 'تلاش‌های ناموفق بیش از حد مجاز است.' });
      return;
    }
    if (typeof passcode !== 'string') {
      res.status(400).json({ error: 'کد مدیریت الزامی است.' });
      return;
    }
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPasscode);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      recordFailedLogin(ipKey);
      res.status(401).json({ error: 'کد مدیریت نادرست است.' });
      return;
    }
    clearFailedLogin(ipKey);
    const db = loadDb();
    let admin = db.tables.users.find((u) => u.role === 'super_admin' && u.active);
    if (!admin) {
      const now = new Date().toISOString();
      admin = {
        id: 'usr-env-admin',
        fullName: 'مدیر کل بام یزد',
        username: 'admin',
        email: 'admin@bamyazd.local',
        phone: '',
        phoneVerified: false,
        passwordHash: hashPassword(crypto.randomBytes(24).toString('hex')),
        role: 'super_admin',
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      db.tables.users.push(admin);
      db.meta.adminClaimed = true;
      saveDb(db);
    }
    const token = createSessionToken(admin);
    res.setHeader('Set-Cookie', buildPersistentSessionCookie(token));
    res.json({ token, user: toPublicUser(admin) });
  });

  app.post('/api/auth/logout', (req: AuthedRequest, res) => {
    if (req.authToken) {
      revokeSessionToken(req.authToken);
    }
    res.setHeader('Set-Cookie', buildClearSessionCookie());
    res.json({ ok: true });
  });

  app.post('/api/auth/password', requireAuth, (req: AuthedRequest, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'رمز عبور فعلی و رمز جدید (حداقل ۸ کاراکتر) الزامی است.' });
      return;
    }
    const db = loadDb();
    const user = db.tables.users.find((u) => u.id === req.authUser!.id);
    if (!user || !verifyPassword(currentPassword, user.passwordHash)) {
      res.status(401).json({ error: 'رمز عبور فعلی نادرست است.' });
      return;
    }
    user.passwordHash = hashPassword(newPassword);
    user.updatedAt = new Date().toISOString();
    appendUserActivity(db, {
      userId: user.id,
      title: 'تغییر رمز عبور',
      detail: 'رمز عبور حساب کاربری با موفقیت به‌روزرسانی شد.',
    });
    saveDb(db);
    res.json({ ok: true });
  });

  // ---------- Uploads (Public property photos + Private owner documents) ----------
  app.post('/api/uploads', async (req: AuthedRequest, res) => {
    if(cloudMode&&!req.authUser){res.status(401).json({error:'برای بارگذاری تصویر وارد حساب کاربری شوید.'});return;}
    const { dataUrl, fileName, isPrivate } = req.body ?? {};
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      res.status(400).json({ error: 'فرمت تصویر نامعتبر است. فقط JPG، PNG و WebP مجاز هستند.' });
      return;
    }
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      res.status(400).json({ error: 'داده تصویر ناقص است.' });
      return;
    }
    const base64Part = dataUrl.slice(commaIdx + 1);
    const buf = Buffer.from(base64Part, 'base64');
    if (buf.length === 0 || buf.length > (cloudMode ? 3 : 5) * 1024 * 1024) {
      res.status(400).json({ error: 'حجم تصویر باید کمتر از ۵ مگابایت باشد.' });
      return;
    }
    const detected = validateImageMagicBytes(buf);
    if (!detected) {
      res.status(400).json({ error: 'فایل انتخابی یک تصویر معتبر JPG، PNG یا WebP نیست.' });
      return;
    }

    const targetDir = isPrivate ? PRIVATE_UPLOADS_DIR : PUBLIC_UPLOADS_DIR;
    const safeFile = `${crypto.randomUUID()}${detected.ext}`;
    const uploadId=`up-${crypto.randomUUID()}`;
    if(cloudMode){
      try{await writeImage({id:uploadId,key:safeFile,ownerId:req.authUser!.id,private:Boolean(isPrivate),mime:detected.mime,content:buf});}
      catch(e){res.status(503).json({error:'ذخیره تصویر ناموفق بود. حجم و تعداد فایل‌ها را بررسی کنید.'});return;}
      res.status(201).json({id:uploadId,url:`/api/uploads/${isPrivate?'private':'public'}/${safeFile}`,name:typeof fileName==='string'?fileName.slice(0,80):safeFile,mime:detected.mime,size:buf.length});return;
    }
    const targetPath = path.resolve(targetDir, safeFile);
    if (!targetPath.startsWith(targetDir + path.sep)) {
      res.status(400).json({ error: 'مسیر فایل نامعتبر است.' });
      return;
    }

    fs.writeFileSync(targetPath, buf);
    const url = isPrivate ? `/api/uploads/private/${safeFile}` : `/api/uploads/public/${safeFile}`;
    res.status(201).json({
      id: `up-${crypto.randomUUID().slice(0, 8)}`,
      url,
      name: typeof fileName === 'string' ? fileName.slice(0, 80) : safeFile,
      mime: detected.mime,
      size: buf.length,
    });
  });

  app.get('/api/uploads/public/:filename', async (req, res) => {
    const filename = path.basename(req.params.filename);
    if(cloudMode){try{const image=await readImage(filename,false);if(!image?.content){res.status(404).json({error:'تصویر یافت نشد.'});return;}res.setHeader('Cache-Control',image.mime_type==='model/gltf-binary'||image.mime_type==='application/json'?'public, max-age=0, must-revalidate':'public, max-age=86400');res.setHeader('X-Content-Type-Options','nosniff');res.type(image.mime_type).send(image.content);}catch{res.status(503).json({error:'خواندن تصویر ناموفق بود.'});}return;}
    const resolved = path.resolve(PUBLIC_UPLOADS_DIR, filename);
    if (!resolved.startsWith(PUBLIC_UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'تصویر یافت نشد.' });
      return;
    }
    res.sendFile(resolved);
  });

  app.get(
    '/api/uploads/private/:filename',
    requireRole(['super_admin', 'listing_manager', 'advisor']),
    async (req, res) => {
      const filename = path.basename(req.params.filename);
      if(cloudMode){try{const image=await readImage(filename,true);if(!image?.content){res.status(404).json({error:'مدرک یافت نشد.'});return;}res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');res.type(image.mime_type).send(image.content);}catch{res.status(503).json({error:'خواندن مدرک ناموفق بود.'});}return;}
      const resolved = path.resolve(PRIVATE_UPLOADS_DIR, filename);
      if (!resolved.startsWith(PRIVATE_UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
        res.status(404).json({ error: 'مدرک یافت نشد.' });
        return;
      }
      res.sendFile(resolved);
    }
  );

  // ---------- Public Properties ----------
  app.get('/api/properties', (_req, res) => {
    const db = loadDb();
    const advisorMap = new Map(db.tables.advisors.map((a) => [a.id, a]));
    const toursByProp = new Map(
      (db.tables.virtual_tours || []).map((t) => [t.propertyId, t])
    );
    const published = db.tables.properties
      .filter((p) => p.status === 'published')
      .map((p) => {
        const vt = toursByProp.get(p.id);
        const validLive = hasValidPublishedVirtualTour(vt, p.propertyType);
        const validSnapshot =
          !validLive && vt?.publishedSnapshot && vt.marketplaceVisible !== false
            ? hasValidPublishedVirtualTour(
                {
                  ...vt,
                  status: 'published',
                  publishedAt: vt.publishedSnapshot.publishedAt,
                  startSceneId: vt.publishedSnapshot.startSceneId,
                  scenes: vt.publishedSnapshot.scenes,
                },
                p.propertyType
              )
            : false;
        const sceneCount = validLive
          ? vt!.scenes.length
          : validSnapshot
          ? vt!.publishedSnapshot!.scenes.length
          : 0;

        return sanitizePublicProperty(
          p,
          p.advisorId ? advisorMap.get(p.advisorId) : undefined,
          validLive || validSnapshot
            ? {
                hasVirtualTour: true,
                sceneCount,
              }
            : undefined
        );
      });
    res.json({ properties: published });
  });

  app.get('/api/properties/:idOrSlug', (req: AuthedRequest, res) => {
    const db = loadDb();
    const key = req.params.idOrSlug;
    const record = db.tables.properties.find((p) => p.id === key || p.slug === key);
    if (!record) {
      res.status(404).json({ error: 'ملک موردنظر یافت نشد.' });
      return;
    }
    const isStaff =
      req.authUser &&
      ['super_admin', 'listing_manager', 'advisor'].includes(req.authUser.role);
    const isOwner = req.authUser && record.createdByUserId === req.authUser.id;
    if (record.status !== 'published' && !isStaff && !isOwner) {
      res.status(404).json({ error: 'این آگهی در حال حاضر منتشر نشده است.' });
      return;
    }
    const advisor = record.advisorId
      ? db.tables.advisors.find((a) => a.id === record.advisorId)
      : undefined;
    const vt = (db.tables.virtual_tours || []).find((t) => t.propertyId === record.id);
    const validLive = hasValidPublishedVirtualTour(vt, record.propertyType);
    const validSnapshot =
      !validLive && vt?.publishedSnapshot && vt.marketplaceVisible !== false
        ? hasValidPublishedVirtualTour(
            {
              ...vt,
              status: 'published',
              publishedAt: vt.publishedSnapshot.publishedAt,
              startSceneId: vt.publishedSnapshot.startSceneId,
              scenes: vt.publishedSnapshot.scenes,
            },
            record.propertyType
          )
        : false;
    const sceneCount = validLive
      ? vt!.scenes.length
      : validSnapshot
      ? vt!.publishedSnapshot!.scenes.length
      : 0;

    res.json({
      property: sanitizePublicProperty(
        record,
        advisor,
        validLive || validSnapshot
          ? {
              hasVirtualTour: true,
              sceneCount,
            }
          : undefined
      ),
    });
  });

  // Public / Owner Property Submission -> ALWAYS pending_review (never auto-published)
  app.post('/api/properties', async (req: AuthedRequest, res) => {
    if(cloudMode&&!req.authUser){res.status(401).json({error:'برای ثبت ملک ابتدا وارد حساب کاربری شوید.'});return;}
    const body = req.body ?? {};
    if (!VALID_DEALS.includes(body.dealType) || !VALID_TYPES.includes(body.propertyType)) {
      res.status(400).json({ error: 'نوع ملک یا نوع معامله معتبر نیست.' });
      return;
    }
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const neighborhood = typeof body.neighborhood === 'string' ? body.neighborhood.trim() : '';
    const ownerName = typeof body.ownerName === 'string' ? body.ownerName.trim() : '';
    const ownerPhone =
      typeof body.ownerPhone === 'string'
        ? normalizeDigitsToAscii(body.ownerPhone).replace(/[\s-]/g, '')
        : '';

    if (title.length < 6 || !neighborhood || ownerName.length < 3 || !/^09\d{9}$/.test(ownerPhone)) {
      res.status(400).json({ error: 'لطفاً عنوان ملک، محله، نام مالک و شماره تماس معتبر را کامل وارد کنید.' });
      return;
    }

    const db = loadDb();
    const nb = db.tables.neighborhoods.find((n) => n.name === neighborhood);
    const now = new Date().toISOString();
    const trackingCode = generateTrackingCode('BY');

    // Link or create owner dossier
    let owner = db.tables.owners.find((o) => o.phone === ownerPhone);
    if (!owner) {
      owner = {
        id: `own-${crypto.randomUUID().slice(0, 8)}`,
        fullName: ownerName,
        phone: ownerPhone,
        preferredContact:
          body.ownerPreferredContact === 'whatsapp' || body.ownerPreferredContact === 'both'
            ? body.ownerPreferredContact
            : 'call',
        notes: typeof body.ownerPrivateNotes === 'string' ? body.ownerPrivateNotes.slice(0, 500) : '',
        createdAt: now,
        updatedAt: now,
      };
      db.tables.owners.push(owner);
    }

    const safeImages = Array.isArray(body.images)
      ? body.images
          .slice(0, 12)
          .filter((img: unknown) => typeof (img as { url?: string })?.url === 'string')
          .map((img: { id?: string; url: string; alt?: string; isPrimary?: boolean }, idx: number) => ({
            id: img.id || `img-${idx}-${Date.now()}`,
            url: img.url,
            alt: typeof img.alt === 'string' && img.alt.trim() ? img.alt.trim() : title,
            isPrimary: Boolean(img.isPrimary ?? idx === 0),
          }))
      : [];

    const safeDocs = Array.isArray(body.privateDocuments)
      ? body.privateDocuments.slice(0, 5).map((d: { id?: string; name?: string; url?: string }) => ({
          id: d.id || `doc-${Date.now()}`,
          name: String(d.name || 'مدرک مالکیت').slice(0, 80),
          url: String(d.url || ''),
          uploadedAt: now,
        }))
      : [];

    if(cloudMode){try{if(!await ownsImages(req.authUser!.id,safeImages.map((i:{url:string})=>i.url),false)||!await ownsImages(req.authUser!.id,safeDocs.map((d:{url:string})=>d.url),true)){res.status(400).json({error:'تصاویر و مدارک باید متعلق به حساب شما باشند.'});return;}}catch{res.status(503).json({error:'بررسی تصاویر ناموفق بود.'});return;}}
    const parseOptNum = (v: unknown): number | undefined => {
      if (v === undefined || v === null || v === '') return undefined;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? n : undefined;
    };

    const record: PropertyRecord = {
      id: `prop-${crypto.randomUUID().slice(0, 8)}`,
      trackingCode,
      slug: createSlug(title, trackingCode),
      title: title.slice(0, 120),
      dealType: body.dealType,
      propertyType: body.propertyType,
      status: 'pending_review',
      featured: false,
      featuredOrder: 99,
      province: 'یزد',
      city: 'یزد',
      district: nb?.district || 'یزد',
      neighborhood,
      exactAddress: typeof body.exactAddress === 'string' ? body.exactAddress.trim().slice(0, 240) : '',
      showExactAddress: Boolean(body.showExactAddress),
      lat: Number.isFinite(Number(body.lat)) ? Number(body.lat) : nb?.lat || 31.8974,
      lng: Number.isFinite(Number(body.lng)) ? Number(body.lng) : nb?.lng || 54.3569,
      priceTotal: parseOptNum(body.priceTotal),
      deposit: parseOptNum(body.deposit),
      monthlyRent: parseOptNum(body.monthlyRent),
      swapConditions: typeof body.swapConditions === 'string' ? body.swapConditions.trim().slice(0, 300) : undefined,
      landArea: parseOptNum(body.landArea),
      buildingArea: parseOptNum(body.buildingArea),
      bedrooms: parseOptNum(body.bedrooms),
      bathrooms: parseOptNum(body.bathrooms),
      buildYear: parseOptNum(body.buildYear),
      floor: parseOptNum(body.floor),
      totalFloors: parseOptNum(body.totalFloors),
      parking: parseOptNum(body.parking),
      deedType: typeof body.deedType === 'string' ? body.deedType.trim().slice(0, 80) : undefined,
      frontage: parseOptNum(body.frontage),
      landUse: typeof body.landUse === 'string' ? body.landUse.trim().slice(0, 60) : undefined,
      alleyWidth: parseOptNum(body.alleyWidth),
      orientation: typeof body.orientation === 'string' ? body.orientation.trim().slice(0, 50) : undefined,
      permitStatus: typeof body.permitStatus === 'string' ? body.permitStatus.trim().slice(0, 80) : undefined,
      amenities: Array.isArray(body.amenities)
        ? body.amenities.filter((a: unknown): a is string => typeof a === 'string').slice(0, 30)
        : [],
      description: typeof body.description === 'string' ? body.description.trim().slice(0, 2000) : '',
      images: safeImages,
      privateDocuments: safeDocs,
      ownerId: owner.id,
      ownerName,
      ownerPhone,
      ownerPreferredContact: owner.preferredContact,
      ownerPrivateNotes: typeof body.ownerPrivateNotes === 'string' ? body.ownerPrivateNotes.trim().slice(0, 500) : '',
      isSampleData: false,
      createdByUserId: req.authUser?.id,
      createdAt: now,
      updatedAt: now,
    };

    db.tables.properties.unshift(record);
    let draftPromoted = false;
    if (
      req.authUser &&
      typeof body.draftTourId === 'string' &&
      body.draftTourId.trim()
    ) {
      const promo = promoteDraftTourToProperty(db, {
        draftTourId: body.draftTourId.trim(),
        propertyId: record.id,
        propertyType: record.propertyType,
        userId: req.authUser.id,
      });
      draftPromoted = promo.promoted;
    }

    if (req.authUser) {
      appendUserActivity(db, {
        userId: req.authUser.id,
        title: 'ثبت آگهی جدید',
        detail: `آگهی «${record.title}» با کد پیگیری ${record.trackingCode} در صف بررسی قرار گرفت.`,
      });
    }
    saveDb(db);

    res.status(201).json({
      id: record.id,
      trackingCode: record.trackingCode,
      status: record.status,
      hasDraftTourPromoted: draftPromoted,
      message: 'ملک شما ثبت شد و در انتظار بررسی مشاوران بام یزد است.',
    });
  });

  // ---------- Viewing Requests & Contact & Report ----------
  app.post('/api/viewings', (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const requesterName = typeof body.requesterName === 'string' ? body.requesterName.trim() : '';
    const requesterPhone =
      typeof body.requesterPhone === 'string'
        ? normalizeDigitsToAscii(body.requesterPhone).replace(/[\s-]/g, '')
        : '';
    const preferredDate = typeof body.preferredDate === 'string' ? body.preferredDate.trim() : '';
    const preferredSlot = typeof body.preferredSlot === 'string' ? body.preferredSlot.trim() : '';
    const requestType =
      body.requestType === 'phone_call' || body.requestType === 'consultation'
        ? body.requestType
        : 'in_person';

    if (requesterName.length < 3 || !/^09\d{9}$/.test(requesterPhone) || !preferredDate || !preferredSlot) {
      res.status(400).json({ error: 'نام، شماره تماس معتبر، روز و بازه زمانی پیشنهادی الزامی هستند.' });
      return;
    }

    const db = loadDb();
    const property = body.propertyId
      ? db.tables.properties.find((p) => p.id === body.propertyId && p.status === 'published')
      : undefined;
    const advisorId = body.advisorId || property?.advisorId;
    const advisor = advisorId ? db.tables.advisors.find((a) => a.id === advisorId) : undefined;

    const now = new Date().toISOString();
    const record = {
      id: `vr-${crypto.randomUUID().slice(0, 8)}`,
      trackingCode: generateTrackingCode('VR'),
      propertyId: property?.id,
      propertyTitle: property?.title,
      requestType,
      preferredDate,
      preferredSlot,
      requesterName,
      requesterPhone,
      requesterNotes: typeof body.requesterNotes === 'string' ? body.requesterNotes.trim().slice(0, 600) : '',
      userId: req.authUser?.id,
      advisorId: advisor?.id,
      advisorName: advisor?.fullName,
      status: 'pending' as ViewingStatus,
      createdAt: now,
      updatedAt: now,
    };

    db.tables.viewing_requests.unshift(record);
    if (req.authUser) {
      appendUserActivity(db, {
        userId: req.authUser.id,
        title: 'ثبت درخواست بازدید / مشاوره',
        detail: `درخواست با کد ${record.trackingCode} برای زمان پیشنهادی ${preferredDate} ثبت شد.`,
      });
    }
    saveDb(db);

    res.status(201).json({
      request: record,
      message: 'درخواست شما ثبت شد و پس از بررسی، مشاور با شما هماهنگ خواهد کرد.',
    });
  });

  app.post('/api/contact', (req, res) => {
    const { fullName, phone, subject, message, advisorId } = req.body ?? {};
    const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
    const cleanPhone =
      typeof phone === 'string' ? normalizeDigitsToAscii(phone).replace(/[\s-]/g, '') : '';
    const cleanMsg = typeof message === 'string' ? message.trim() : '';
    if (cleanName.length < 3 || !/^09\d{9}$/.test(cleanPhone) || cleanMsg.length < 5) {
      res.status(400).json({ error: 'نام، شماره تماس معتبر و متن پیام را به‌درستی وارد کنید.' });
      return;
    }

    const db = loadDb();
    const entry = {
      id: `msg-${crypto.randomUUID().slice(0, 8)}`,
      fullName: cleanName.slice(0, 80),
      phone: cleanPhone,
      subject: typeof subject === 'string' ? subject.trim().slice(0, 120) : 'درخواست تماس',
      message: cleanMsg.slice(0, 1000),
      advisorId: typeof advisorId === 'string' ? advisorId : undefined,
      status: 'new' as const,
      createdAt: new Date().toISOString(),
    };
    db.tables.contact_messages.unshift(entry);
    saveDb(db);
    res.status(201).json({ ok: true, id: entry.id });
  });

  app.post('/api/properties/:id/report', (req, res) => {
    const { reason, details } = req.body ?? {};
    if (typeof reason !== 'string' || reason.trim().length < 3) {
      res.status(400).json({ error: 'دلیل گزارش آگهی را مشخص کنید.' });
      return;
    }
    const db = loadDb();
    const exists = db.tables.properties.some((p) => p.id === req.params.id && p.status === 'published');
    if (!exists) {
      res.status(404).json({ error: 'آگهی یافت نشد.' });
      return;
    }
    db.tables.property_reports.unshift({
      id: `rep-${crypto.randomUUID().slice(0, 8)}`,
      propertyId: req.params.id,
      reason: reason.trim().slice(0, 120),
      details: typeof details === 'string' ? details.trim().slice(0, 600) : '',
      createdAt: new Date().toISOString(),
    });
    saveDb(db);
    res.status(201).json({ ok: true });
  });

  // ---------- AI Real Estate Consultant (Server-Side Gemini Proxy) ----------
  const aiRateBuckets = new Map<string, { count: number; resetAt: number }>();

  app.post('/api/ai/consultant', async (req, res) => {
    const ip = req.ip || 'unknown';
    const nowMs = Date.now();
    const bucket = aiRateBuckets.get(ip);
    if (!bucket || nowMs > bucket.resetAt) {
      aiRateBuckets.set(ip, { count: 1, resetAt: nowMs + 60_000 });
    } else {
      bucket.count += 1;
      if (bucket.count > 20) {
        res.status(429).json({
          error: 'تعداد درخواست‌های شما در یک دقیقه بیش از حد مجاز است. لطفاً کمی صبر کنید.',
        });
        return;
      }
    }

    const rawMessages = req.body?.messages;
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
      res.status(400).json({ error: 'لطفاً پیام یا سوال خود را وارد کنید.' });
      return;
    }

    const cleanMessages: ConsultantConversationTurn[] = rawMessages
      .filter(
        (m): m is { role: unknown; content: unknown } =>
          Boolean(m) && typeof m === 'object' && typeof (m as { content?: unknown }).content === 'string'
      )
      .map((m) => ({
        role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: String(m.content).trim().slice(0, 1000),
      }))
      .filter((m) => m.content.length > 0)
      .slice(-12);

    if (cleanMessages.length === 0 || cleanMessages[cleanMessages.length - 1].role !== 'user') {
      res.status(400).json({ error: 'پیام معتبری برای مشاوره ارسال نشده است.' });
      return;
    }

    try {
      const db = loadDb();
      const advisorMap = new Map(db.tables.advisors.map((a) => [a.id, a]));
      const publishedProperties = db.tables.properties
        .filter((p) => p.status === 'published')
        .map((p) => sanitizePublicProperty(p, p.advisorId ? advisorMap.get(p.advisorId) : undefined));

      const result = await askRealEstateConsultant({
        messages: cleanMessages,
        publishedProperties,
        neighborhoods: db.tables.neighborhoods,
        advisors: db.tables.advisors,
      });

      res.json(result);
    } catch (err) {
      if (err instanceof AiConsultantError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(500).json({
        error: 'خطایی در ارتباط با مشاور هوشمند رخ داد. لطفاً دوباره تلاش کنید.',
      });
    }
  });

  // ---------- Authenticated User Dashboard Routes ----------
  app.get('/api/my/dashboard', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const uid = req.authUser!.id;
    const myProperties = db.tables.properties.filter((p) => p.createdByUserId === uid);
    const myFavIds = db.tables.favorites
      .filter((f) => f.userId === uid)
      .map((f) => f.propertyId);
    const myViewings = db.tables.viewing_requests.filter((v) => v.userId === uid);
    const mySearches = db.tables.saved_searches.filter((s) => s.userId === uid);
    const myActivities = db.tables.user_activities
      .filter((a) => a.userId === uid)
      .slice(0, 20);

    res.json({
      stats: {
        activeListings: myProperties.filter((p) => p.status === 'published').length,
        pendingListings: myProperties.filter(
          (p) => p.status === 'pending_review' || p.status === 'needs_revision'
        ).length,
        favoritesCount: myFavIds.length,
        viewingsCount: myViewings.length,
      },
      properties: myProperties,
      favoriteIds: myFavIds,
      viewings: myViewings,
      savedSearches: mySearches,
      activities: myActivities,
    });
  });

  app.patch('/api/my/profile', requireAuth, (req: AuthedRequest, res) => {
    const { fullName, phone } = req.body ?? {};
    const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
    const cleanPhone =
      typeof phone === 'string' ? normalizeDigitsToAscii(phone).replace(/[\s-]/g, '') : '';
    if (cleanName.length < 3 || cleanName.length > 80) {
      res.status(400).json({ error: 'نام و نام خانوادگی معتبر وارد کنید.' });
      return;
    }
    if (cleanPhone && !/^09\d{9}$/.test(cleanPhone)) {
      res.status(400).json({ error: 'شماره تماس معتبر نیست.' });
      return;
    }
    const db = loadDb();
    const user = db.tables.users.find((u) => u.id === req.authUser!.id);
    if (!user) {
      res.status(404).json({ error: 'کاربر یافت نشد.' });
      return;
    }
    user.fullName = cleanName;
    if (cleanPhone !== user.phone) {
      user.phone = cleanPhone;
      user.phoneVerified = false;
    }
    user.updatedAt = new Date().toISOString();
    appendUserActivity(db, {
      userId: user.id,
      title: 'به‌روزرسانی اطلاعات حساب',
      detail: 'نام یا شماره تماس پروفایل به‌روزرسانی شد.',
    });
    saveDb(db);
    res.json({ user: toPublicUser(user) });
  });

  app.post('/api/my/favorites/:propertyId', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const uid = req.authUser!.id;
    const pid = req.params.propertyId;
    const existsIdx = db.tables.favorites.findIndex(
      (f) => f.userId === uid && f.propertyId === pid
    );
    if (existsIdx >= 0) {
      db.tables.favorites.splice(existsIdx, 1);
      saveDb(db);
      res.json({ favorited: false });
      return;
    }
    db.tables.favorites.unshift({
      id: `fav-${crypto.randomUUID().slice(0, 8)}`,
      userId: uid,
      propertyId: pid,
      createdAt: new Date().toISOString(),
    });
    saveDb(db);
    res.json({ favorited: true });
  });

  app.post('/api/my/saved-searches', requireAuth, (req: AuthedRequest, res) => {
    const { name, filters } = req.body ?? {};
    const cleanName = typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : 'جستجوی ذخیره‌شده';
    const db = loadDb();
    const entry = {
      id: `ss-${crypto.randomUUID().slice(0, 8)}`,
      userId: req.authUser!.id,
      name: cleanName,
      filters: filters && typeof filters === 'object' ? filters : {},
      createdAt: new Date().toISOString(),
    };
    db.tables.saved_searches.unshift(entry);
    saveDb(db);
    res.status(201).json({ savedSearch: entry });
  });

  app.delete('/api/my/saved-searches/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const idx = db.tables.saved_searches.findIndex(
      (s) => s.id === req.params.id && s.userId === req.authUser!.id
    );
    if (idx === -1) {
      res.status(404).json({ error: 'جستجو یافت نشد.' });
      return;
    }
    db.tables.saved_searches.splice(idx, 1);
    saveDb(db);
    res.json({ ok: true });
  });

  app.patch('/api/my/properties/:id', requireAuth, (req: AuthedRequest, res) => {
    const db = loadDb();
    const prop = db.tables.properties.find(
      (p) => p.id === req.params.id && p.createdByUserId === req.authUser!.id
    );
    if (!prop) {
      res.status(404).json({ error: 'آگهی متعلق به حساب شما یافت نشد.' });
      return;
    }
    const { action, title, priceTotal, description } = req.body ?? {};
    if (action === 'deactivate') {
      prop.status = 'inactive';
      prop.updatedAt = new Date().toISOString();
      appendUserActivity(db, {
        userId: req.authUser!.id,
        title: 'غیرفعال‌سازی آگهی',
        detail: `آگهی «${prop.title}» توسط شما غیرفعال شد.`,
      });
      saveDb(db);
      res.json({ property: prop });
      return;
    }
    // Editing sensitive fields sends a published listing back to review per policy
    if (typeof title === 'string' && title.trim().length >= 6) prop.title = title.trim().slice(0, 120);
    if (typeof description === 'string') prop.description = description.trim().slice(0, 2000);
    if (typeof priceTotal === 'number' && priceTotal > 0) prop.priceTotal = priceTotal;
    if (prop.status === 'published' || prop.status === 'needs_revision') {
      prop.status = 'pending_review';
      prop.revisionReason = undefined;
    }
    prop.updatedAt = new Date().toISOString();
    appendUserActivity(db, {
      userId: req.authUser!.id,
      title: 'ویرایش آگهی و ارسال برای بررسی مجدد',
      detail: `آگهی «${prop.title}» ویرایش شد و برای بررسی مدیریت ارسال گردید.`,
    });
    saveDb(db);
    res.json({ property: prop });
  });

  // ---------- Admin & Staff Management Panel Routes ----------
  const staffRoles: UserRole[] = ['super_admin', 'listing_manager', 'advisor'];
  const managerRoles: UserRole[] = ['super_admin', 'listing_manager'];

  app.get('/api/admin/overview', requireRole(staffRoles), (req: AuthedRequest, res) => {
    const db = loadDb();
    const user = req.authUser!;
    const isAdvisorOnly = user.role === 'advisor';
    const advisorRec = db.tables.advisors.find((a) => a.userId === user.id);

    const properties = isAdvisorOnly
      ? db.tables.properties.filter((p) => advisorRec && p.advisorId === advisorRec.id)
      : db.tables.properties;

    const viewings = isAdvisorOnly
      ? db.tables.viewing_requests.filter((v) => advisorRec && v.advisorId === advisorRec.id)
      : db.tables.viewing_requests;

    res.json({
      stats: {
        activeProperties: properties.filter((p) => p.status === 'published').length,
        pendingReview: properties.filter((p) => p.status === 'pending_review').length,
        needsRevision: properties.filter((p) => p.status === 'needs_revision').length,
        inactiveProperties: properties.filter(
          (p) => p.status === 'inactive' || p.status === 'archived'
        ).length,
        newViewings: viewings.filter((v) => v.status === 'pending').length,
        totalOwners: isAdvisorOnly ? 0 : db.tables.owners.length,
      },
      properties,
      owners: isAdvisorOnly ? [] : db.tables.owners,
      advisors: db.tables.advisors,
      viewings,
      contactMessages: isAdvisorOnly ? [] : db.tables.contact_messages,
      reports: isAdvisorOnly ? [] : db.tables.property_reports,
      heroSlides: db.tables.hero_slides,
      neighborhoods: db.tables.neighborhoods,
      users: user.role === 'super_admin' ? db.tables.users.map(toPublicUser) : [],
      auditLogs: isAdvisorOnly ? [] : db.tables.audit_logs.slice(0, 100),
    });
  });

  app.patch('/api/admin/properties/:id', requireRole(staffRoles), (req: AuthedRequest, res) => {
    const db = loadDb();
    const prop = db.tables.properties.find((p) => p.id === req.params.id);
    if (!prop) {
      res.status(404).json({ error: 'ملک یافت نشد.' });
      return;
    }

    const user = req.authUser!;
    if (user.role === 'advisor') {
      const advisorRec = db.tables.advisors.find((a) => a.userId === user.id);
      if (!advisorRec || prop.advisorId !== advisorRec.id) {
        res.status(403).json({ error: 'مشاور فقط به پرونده‌های اختصاص‌یافته خود دسترسی دارد.' });
        return;
      }
    }

    const {
      status,
      featured,
      featuredOrder,
      advisorId,
      revisionReason,
      title,
      priceTotal,
      deposit,
      monthlyRent,
      neighborhood,
      description,
      showExactAddress,
    } = req.body ?? {};

    const changes: string[] = [];
    const allowedStatuses: PropertyStatus[] = [
      'draft',
      'pending_review',
      'needs_revision',
      'approved',
      'published',
      'inactive',
      'archived',
    ];

    if (typeof status === 'string' && allowedStatuses.includes(status as PropertyStatus)) {
      if (user.role === 'advisor' && status === 'published') {
        res.status(403).json({ error: 'انتشار نهایی آگهی در صلاحیت مدیر آگهی‌ها یا مدیر کل است.' });
        return;
      }
      prop.status = status as PropertyStatus;
      if (status === 'published' && !prop.publishedAt) {
        prop.publishedAt = new Date().toISOString();
      }
      changes.push(`وضعیت -> ${status}`);
    }

    if (typeof featured === 'boolean' && managerRoles.includes(user.role)) {
      prop.featured = featured;
      changes.push(featured ? 'افزودن به ویژه' : 'حذف از ویژه');
    }
    if (typeof featuredOrder === 'number' && managerRoles.includes(user.role)) {
      prop.featuredOrder = featuredOrder;
    }
    if (advisorId !== undefined && managerRoles.includes(user.role)) {
      prop.advisorId = advisorId || undefined;
      changes.push(`تخصیص مشاور -> ${advisorId || 'بدون مشاور'}`);
    }
    if (typeof revisionReason === 'string') {
      prop.revisionReason = revisionReason.trim().slice(0, 400);
    }
    if (typeof title === 'string' && title.trim().length >= 4) {
      prop.title = title.trim().slice(0, 120);
    }
    if (typeof priceTotal === 'number' && priceTotal >= 0) {
      prop.priceTotal = priceTotal;
      changes.push(`تغییر قیمت -> ${priceTotal}`);
    }
    if (typeof deposit === 'number' && deposit >= 0) prop.deposit = deposit;
    if (typeof monthlyRent === 'number' && monthlyRent >= 0) prop.monthlyRent = monthlyRent;
    if (typeof neighborhood === 'string' && neighborhood.trim()) prop.neighborhood = neighborhood.trim();
    if (typeof description === 'string') prop.description = description.trim().slice(0, 2000);
    if (typeof showExactAddress === 'boolean') prop.showExactAddress = showExactAddress;

    prop.updatedAt = new Date().toISOString();

    appendAuditLog(db, {
      actorUserId: user.id,
      actorName: user.fullName,
      actorRole: user.role,
      action: 'property_updated',
      entityType: 'property',
      entityId: prop.id,
      summary: `${prop.title} (${prop.trackingCode}): ${changes.join(' | ') || 'ویرایش اطلاعات'}`,
    });

    if (prop.createdByUserId && changes.length > 0) {
      appendUserActivity(db, {
        userId: prop.createdByUserId,
        title: 'به‌روزرسانی وضعیت آگهی',
        detail: `وضعیت آگهی «${prop.title}» تغییر کرد${prop.revisionReason ? ` (${prop.revisionReason})` : ''}.`,
      });
    }

    saveDb(db);
    res.json({ property: prop });
  });

  app.delete('/api/admin/properties/:id', requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const db = loadDb();
    const idx = db.tables.properties.findIndex((p) => p.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'ملک یافت نشد.' });
      return;
    }
    const [removed] = db.tables.properties.splice(idx, 1);
    appendAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.role,
      action: 'property_deleted',
      entityType: 'property',
      entityId: removed.id,
      summary: `حذف دائمی ملک ${removed.title} (${removed.trackingCode})`,
    });
    saveDb(db);
    res.json({ ok: true });
  });

  app.patch('/api/admin/viewings/:id', requireRole(staffRoles), (req: AuthedRequest, res) => {
    const db = loadDb();
    const vr = db.tables.viewing_requests.find((v) => v.id === req.params.id);
    if (!vr) {
      res.status(404).json({ error: 'درخواست بازدید یافت نشد.' });
      return;
    }
    const { status, advisorId, advisorNotes, confirmedSlot } = req.body ?? {};
    const allowed: ViewingStatus[] = [
      'pending',
      'confirmed',
      'reschedule_needed',
      'completed',
      'cancelled',
    ];
    if (typeof status === 'string' && allowed.includes(status as ViewingStatus)) {
      vr.status = status as ViewingStatus;
    }
    if (advisorId !== undefined && managerRoles.includes(req.authUser!.role)) {
      const adv = db.tables.advisors.find((a) => a.id === advisorId);
      vr.advisorId = adv?.id;
      vr.advisorName = adv?.fullName;
    }
    if (typeof advisorNotes === 'string') vr.advisorNotes = advisorNotes.trim().slice(0, 600);
    if (typeof confirmedSlot === 'string') vr.confirmedSlot = confirmedSlot.trim().slice(0, 120);
    vr.updatedAt = new Date().toISOString();

    appendAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.role,
      action: 'viewing_updated',
      entityType: 'viewing_request',
      entityId: vr.id,
      summary: `به‌روزرسانی درخواست ${vr.trackingCode} -> ${vr.status}`,
    });
    saveDb(db);
    res.json({ viewing: vr });
  });

  app.post('/api/admin/neighborhoods', requireRole(managerRoles), (req: AuthedRequest, res) => {
    const { name, district, lat, lng } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'نام محله معتبر نیست.' });
      return;
    }
    const db = loadDb();
    const item = {
      id: `nb-${crypto.randomUUID().slice(0, 6)}`,
      name: name.trim().slice(0, 60),
      district: typeof district === 'string' && district.trim() ? district.trim() : 'یزد',
      lat: Number.isFinite(Number(lat)) ? Number(lat) : 31.8974,
      lng: Number.isFinite(Number(lng)) ? Number(lng) : 54.3569,
      active: true,
    };
    db.tables.neighborhoods.push(item);
    saveDb(db);
    res.status(201).json({ neighborhood: item });
  });

  app.patch('/api/admin/hero-slides/:id', requireRole(managerRoles), (req: AuthedRequest, res) => {
    const db = loadDb();
    const slide = db.tables.hero_slides.find((s) => s.id === req.params.id);
    if (!slide) {
      res.status(404).json({ error: 'اسلاید یافت نشد.' });
      return;
    }
    const { title, subtitle, active } = req.body ?? {};
    if (typeof title === 'string' && title.trim()) slide.title = title.trim().slice(0, 120);
    if (typeof subtitle === 'string') slide.subtitle = subtitle.trim().slice(0, 200);
    if (typeof active === 'boolean') slide.active = active;
    saveDb(db);
    res.json({ slide });
  });

  app.patch('/api/admin/users/:id/role', requireRole(['super_admin']), (req: AuthedRequest, res) => {
    const { role, active } = req.body ?? {};
    const validRoles: UserRole[] = ['super_admin', 'listing_manager', 'advisor', 'customer'];
    const db = loadDb();
    const target = db.tables.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'کاربر یافت نشد.' });
      return;
    }
    if (typeof role === 'string' && validRoles.includes(role as UserRole)) {
      target.role = role as UserRole;
    }
    if (typeof active === 'boolean') {
      target.active = active;
    }
    target.updatedAt = new Date().toISOString();
    appendAuditLog(db, {
      actorUserId: req.authUser!.id,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.role,
      action: 'user_role_updated',
      entityType: 'user',
      entityId: target.id,
      summary: `تغییر نقش کاربر ${target.username || target.email || target.fullName} به ${target.role}`,
    });
    saveDb(db);
    res.json({ user: toPublicUser(target) });
  });

  app.post(
    '/api/admin/users/:id/reset-password',
    requireRole(['super_admin']),
    (req: AuthedRequest, res) => {
      const db = loadDb();
      const target = db.tables.users.find((u) => u.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'کاربر یافت نشد.' });
        return;
      }
      const tempPassword = generateTemporaryPassword(10);
      target.passwordHash = hashPassword(tempPassword);
      target.updatedAt = new Date().toISOString();
      appendAuditLog(db, {
        actorUserId: req.authUser!.id,
        actorName: req.authUser!.fullName,
        actorRole: req.authUser!.role,
        action: 'user_password_reset',
        entityType: 'user',
        entityId: target.id,
        summary: `بازنشانی رمز عبور برای کاربر ${target.username || target.fullName}`,
      });
      saveDb(db);
      res.json({
        tempPassword,
        user: toPublicUser(target),
      });
    }
  );

  app.get('/api/admin/reports/csv', requireRole(managerRoles), (_req, res) => {
    const db = loadDb();
    const headers = [
      'کد پیگیری',
      'عنوان',
      'نوع ملک',
      'نوع معامله',
      'محله',
      'قیمت کل (تومان)',
      'رهن (تومان)',
      'اجاره (تومان)',
      'متراژ بنا',
      'وضعیت',
      'داده نمونه',
    ];
    const rows = db.tables.properties.map((p) =>
      [
        p.trackingCode,
        p.title,
        p.propertyType,
        p.dealType,
        p.neighborhood,
        p.priceTotal ?? '',
        p.deposit ?? '',
        p.monthlyRent ?? '',
        p.buildingArea ?? p.landArea ?? '',
        p.status,
        p.isSampleData ? 'بله' : 'خیر',
      ]
        .map(safeCsvCell)
        .join(',')
    );
    const bom = '\uFEFF';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="bamyazd-properties.csv"');
    res.send(bom + [headers.map(safeCsvCell).join(','), ...rows].join('\n'));
  });

  // ---------- Vite Dev Middleware / Production Static ----------
  if(cloudMode){app.use((_req,res)=>res.status(404).json({error:'مسیر API یافت نشد.'}));return app;}
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return app;
}

async function startServer(){const app=await createApp();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BAM YAZD server listening on http://localhost:${PORT}`);
  });
}

if(!cloudMode) void startServer();

