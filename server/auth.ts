import {getCloudContext} from './cloudPersistence.ts';
import crypto from 'node:crypto';
import type { PublicUser, UserRecord, UserRole } from '../src/types.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_SEC = 60 * 60 * 24 * 365; // 1 year persistent login
const TOKEN_TTL_MS = TOKEN_TTL_SEC * 1000;
export const SESSION_COOKIE_NAME = 'bamyazd_session';

const revokedTokenIds = new Set<string>();

interface RateLimitBucket {
  attempts: number;
  resetAt: number;
}
const loginRateLimits = new Map<string, RateLimitBucket>();
const rateLimits = () => getCloudContext()?.limits ?? loginRateLimits;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const keyBuf = Buffer.from(keyHex, 'hex');
    if (derived.length !== keyBuf.length) return false;
    return crypto.timingSafeEqual(derived, keyBuf);
  } catch {
    return false;
  }
}

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const existing = rateLimits().get(key);
  if (!existing || existing.resetAt <= now) {
    return { allowed: true };
  }
  if (existing.attempts >= 8) {
    return { allowed: false, retryAfterSec: Math.ceil((existing.resetAt - now) / 1000) };
  }
  return { allowed: true };
}

export function recordFailedLogin(key: string): void {
  const now = Date.now();
  const existing = rateLimits().get(key);
  if (!existing || existing.resetAt <= now) {
    rateLimits().set(key, { attempts: 1, resetAt: now + 15 * 60 * 1000 });
  } else {
    existing.attempts += 1;
  }
}

export function clearFailedLogin(key: string): void {
  rateLimits().delete(key);
}

export interface SessionPayload {
  jti: string;
  uid: string;
  role: UserRole;
  exp: number;
}

export function createSessionToken(user: UserRecord): string {
  const payload: SessionPayload = {
    jti: crypto.randomUUID(),
    uid: user.id,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): SessionPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SessionPayload;
    if (!payload.uid || !payload.jti || !payload.exp) return null;
    if (Date.now() > payload.exp) return null;
    if (getCloudContext()?.revoked.has(payload.jti) || revokedTokenIds.has(payload.jti)) return null;
    return payload;
  } catch {
    return null;
  }
}

export function revokeSessionToken(token: string): void {
  const payload = verifySessionToken(token);
  if (payload?.jti) {
    const ctx=getCloudContext();if(ctx)ctx.revoked.set(payload.jti,payload.exp);else revokedTokenIds.add(payload.jti);
  }
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

export function buildPersistentSessionCookie(token: string): string {
  return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${TOKEN_TTL_SEC}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function buildClearSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function generateTemporaryPassword(length = 10): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    fullName: user.fullName,
    username: user.username || undefined,
    email: user.email,
    phone: user.phone,
    phoneVerified: user.phoneVerified,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
  };
}
