import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdminTempPasswordSmsUrl,
  buildPasswordResetSmsUrl,
  evaluatePasswordStrength,
  isValidIranMobile,
  isValidUsername,
  normalizeIranMobile,
  normalizeUsername,
  validateLoginInput,
  validateRegisterInput,
} from './authLogic';

test('normalizes Persian and Arabic digits in username and mobile', () => {
  assert.equal(normalizeUsername('  Ali_۰۱۲۳ '), 'ali_0123');
  assert.equal(normalizeIranMobile('۰۹۱۳ ۶۰۸-۴۰۶۸'), '09136084068');
  assert.equal(normalizeIranMobile('+989121380003'), '09121380003');
  assert.equal(normalizeIranMobile('9131234567'), '09131234567');
});

test('validates usernames and Iranian mobile numbers strictly', () => {
  assert.equal(isValidUsername('ali.yazd_99'), true);
  assert.equal(isValidUsername('ab'), false);
  assert.equal(isValidUsername('ali reza'), false);
  assert.equal(isValidUsername('علی'), false);

  assert.equal(isValidIranMobile('09136084068'), true);
  assert.equal(isValidIranMobile('۰۹۱۲۱۳۸۰۰۰۳'), true);
  assert.equal(isValidIranMobile('08136084068'), false);
  assert.equal(isValidIranMobile('0913608'), false);
});

test('validateRegisterInput requires all 4 fields', () => {
  const empty = validateRegisterInput({ fullName: '', phone: '', username: '', password: '' });
  assert.ok(empty.errors.fullName);
  assert.ok(empty.errors.phone);
  assert.ok(empty.errors.username);
  assert.ok(empty.errors.password);

  const valid = validateRegisterInput({
    fullName: 'علی حسینی',
    phone: '۰۹۱۳۱۲۳۴۵۶۷',
    username: 'Ali_Yazd',
    password: 'StrongPassword9!',
  });
  assert.deepEqual(valid.errors, {});
  assert.equal(valid.normalized.phone, '09131234567');
  assert.equal(valid.normalized.username, 'ali_yazd');
});

test('validateLoginInput checks identifier and password', () => {
  const empty = validateLoginInput({ identifier: '', password: '' });
  assert.ok(empty.errors.username);
  assert.ok(empty.errors.password);

  const ok = validateLoginInput({ identifier: 'Ali_Yazd', password: 'secret' });
  assert.deepEqual(ok.errors, {});
  assert.equal(ok.identifier, 'ali_yazd');
});

test('evaluatePasswordStrength scores consistently', () => {
  assert.equal(evaluatePasswordStrength('').score, 0);
  assert.equal(evaluatePasswordStrength('12345').score, 1);
  assert.equal(evaluatePasswordStrength('abc12345').score, 2);
  assert.equal(evaluatePasswordStrength('Abc12345!@').score, 3);
});

test('builds clean SMS URLs for password reset requests and admin temp resets', () => {
  const reqUrl = buildPasswordResetSmsUrl({
    advisorPhone: '۰۹۱۳۶۰۸۴۰۶۸',
    advisorName: 'عرشیا رضایی',
    username: 'Ali_Yazd',
    userPhone: '۰۹۱۳۱۲۳۴۵۶۷',
  });
  assert.ok(reqUrl.startsWith('sms:09136084068?body='));
  assert.ok(decodeURIComponent(reqUrl).includes('ali_yazd'));
  assert.ok(decodeURIComponent(reqUrl).includes('09131234567'));

  const tempUrl = buildAdminTempPasswordSmsUrl({
    userPhone: '09131234567',
    fullName: 'علی حسینی',
    username: 'ali_yazd',
    tempPassword: 'TmpPassword1',
  });
  assert.ok(tempUrl.startsWith('sms:09131234567?body='));
  assert.ok(decodeURIComponent(tempUrl).includes('TmpPassword1'));
});
