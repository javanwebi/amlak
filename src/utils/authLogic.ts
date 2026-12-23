import { normalizeDigitsToAscii } from './propertyLogic.ts';

export interface RegisterInput {
  fullName: string;
  phone: string;
  username: string;
  password: string;
}

export interface NormalizedRegisterInput {
  fullName: string;
  phone: string;
  username: string;
  password: string;
}

export function normalizeUsername(raw: string): string {
  return normalizeDigitsToAscii(raw).trim().toLowerCase();
}

export function isValidUsername(raw: string): boolean {
  const clean = normalizeUsername(raw);
  return /^[a-z0-9._-]{3,32}$/.test(clean);
}

export function normalizeIranMobile(raw: string): string {
  let clean = normalizeDigitsToAscii(raw).replace(/[\s\-()]/g, '');
  if (clean.startsWith('+98')) clean = `0${clean.slice(3)}`;
  else if (clean.startsWith('0098')) clean = `0${clean.slice(4)}`;
  else if (clean.startsWith('98') && clean.length === 12) clean = `0${clean.slice(2)}`;
  else if (clean.startsWith('9') && clean.length === 10) clean = `0${clean}`;
  return clean;
}

export function isValidIranMobile(raw: string): boolean {
  return /^09\d{9}$/.test(normalizeIranMobile(raw));
}

export function evaluatePasswordStrength(pw: string): {
  score: number;
  label: string;
  color: string;
} {
  if (!pw) return { score: 0, label: '', color: '' };
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;
  if (score <= 1) return { score: 1, label: 'ضعیف (حداقل ۸ کاراکتر)', color: 'bg-[#B94A48]' };
  if (score === 2) return { score: 2, label: 'متوسط', color: 'bg-[#B58D39]' };
  return { score: 3, label: 'قوی و ایمن', color: 'bg-[#2E7D52]' };
}

export function validateRegisterInput(input: RegisterInput): {
  errors: Record<string, string>;
  normalized: NormalizedRegisterInput;
} {
  const fullName = String(input.fullName ?? '').trim();
  const phone = normalizeIranMobile(String(input.phone ?? ''));
  const username = normalizeUsername(String(input.username ?? ''));
  const password = String(input.password ?? '');

  const errors: Record<string, string> = {};

  if (fullName.length < 3 || fullName.length > 80) {
    errors.fullName = 'نام و نام خانوادگی الزامی است (حداقل ۳ کاراکتر).';
  }
  if (!isValidIranMobile(phone)) {
    errors.phone = 'شماره موبایل معتبر ایران (مانند 09131234567) الزامی است.';
  }
  if (!isValidUsername(username)) {
    errors.username =
      'نام کاربری الزامی است (۳ تا ۳۲ حرف انگلیسی، عدد، نقطه یا زیرخط بدون فاصله).';
  }
  if (password.length < 8) {
    errors.password = 'رمز عبور الزامی است و باید حداقل ۸ کاراکتر باشد.';
  }

  return {
    errors,
    normalized: { fullName, phone, username, password },
  };
}

export function validateLoginInput(input: { identifier: string; password: string }): {
  errors: Record<string, string>;
  identifier: string;
  password: string;
} {
  const identifier = normalizeUsername(String(input.identifier ?? ''));
  const password = String(input.password ?? '');
  const errors: Record<string, string> = {};

  if (!identifier || identifier.length < 3) {
    errors.username = 'نام کاربری خود را وارد کنید.';
  }
  if (!password) {
    errors.password = 'رمز عبور خود را وارد کنید.';
  }

  return { errors, identifier, password };
}

export function buildPasswordResetSmsUrl(params: {
  advisorPhone: string;
  advisorName: string;
  username?: string;
  userPhone?: string;
}): string {
  const cleanAdvisor = normalizeIranMobile(params.advisorPhone).replace(/\D/g, '');
  const parts = [`سلام ${params.advisorName} عزیز، رمز عبور حساب بام یزد من فراموش شده است.`];
  if (params.username?.trim()) {
    parts.push(`نام کاربری: ${normalizeUsername(params.username)}`);
  }
  if (params.userPhone?.trim()) {
    parts.push(`شماره موبایل: ${normalizeIranMobile(params.userPhone)}`);
  }
  parts.push('لطفاً رمز عبور موقت جدید را برای من پیامک کنید.');
  return `sms:${cleanAdvisor}?body=${encodeURIComponent(parts.join('\n'))}`;
}

export function buildAdminTempPasswordSmsUrl(params: {
  userPhone: string;
  fullName: string;
  username?: string;
  tempPassword: string;
}): string {
  const cleanPhone = normalizeIranMobile(params.userPhone).replace(/\D/g, '');
  const lines = [
    `سلام ${params.fullName} عزیز،`,
    'رمز عبور موقت جدید حساب کاربری شما در املاک بام یزد:',
    params.username ? `نام کاربری: ${params.username}` : '',
    `رمز عبور جدید: ${params.tempPassword}`,
    'لطفاً پس از ورود، از بخش امنیت حساب رمز خود را تغییر دهید.',
  ].filter(Boolean);
  return `sms:${cleanPhone}?body=${encodeURIComponent(lines.join('\n'))}`;
}
