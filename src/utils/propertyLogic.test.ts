import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePricePerSqm,
  canComparePricesFairly,
  filterAndSortProperties,
  formatNumberFa,
  formatPropertyPrimaryPrice,
  formatTomanCompact,
  getSubmissionFieldConfig,
  parseFiltersFromQuery,
  sanitizePublicProperty,
  serializeFiltersToQuery,
  validateSubmissionStep,
  type SubmissionDraft,
} from './propertyLogic';
import type { PropertyRecord, PublicProperty } from '../types';

test('formats Persian currency and price per square meter cleanly', () => {
  assert.equal(formatTomanCompact(45_000_000_000), '۴۵ میلیارد تومان');
  assert.equal(formatTomanCompact(8_700_000_000), '۸.۷ میلیارد تومان');
  assert.equal(formatTomanCompact(350_000_000), '۳۵۰ میلیون تومان');
  assert.equal(formatTomanCompact(undefined), 'تماس بگیرید');
  assert.equal(formatNumberFa(undefined), 'اعلام نشده');

  assert.equal(
    calculatePricePerSqm({ dealType: 'sale', priceTotal: 14_000_000_000, buildingArea: 140 }),
    100_000_000
  );
  assert.equal(
    calculatePricePerSqm({ dealType: 'rent', priceTotal: 500_000_000, buildingArea: 120 }),
    null
  );
});

test('formats rental and full mortgage deal prices accurately', () => {
  assert.equal(
    formatPropertyPrimaryPrice({ dealType: 'rent', deposit: 500_000_000, monthlyRent: 15_000_000 }),
    'رهن ۵۰۰ میلیون تومان · اجاره ۱۵ میلیون تومان'
  );
  assert.equal(
    formatPropertyPrimaryPrice({ dealType: 'full_mortgage', deposit: 1_200_000_000 }),
    'رهن کامل ۱.۲ میلیارد تومان'
  );
});

test('serializes and parses filter queries losslessly for URL sync', () => {
  const input = {
    q: 'صفائیه',
    dealType: 'sale' as const,
    propertyType: 'villa' as const,
    neighborhood: 'صفائیه',
    minPrice: 10_000_000_000,
    maxPrice: 60_000_000_000,
    bedrooms: 3,
    amenities: ['parking', 'pool'],
    sort: 'price_asc' as const,
  };
  const qs = serializeFiltersToQuery(input);
  const parsed = parseFiltersFromQuery(qs);
  assert.equal(parsed.dealType, 'sale');
  assert.equal(parsed.propertyType, 'villa');
  assert.equal(parsed.neighborhood, 'صفائیه');
  assert.equal(parsed.minPrice, 10_000_000_000);
  assert.equal(parsed.bedrooms, 3);
  assert.deepEqual(parsed.amenities, ['parking', 'pool']);
  assert.equal(parsed.sort, 'price_asc');
});

test('sanitizePublicProperty strips private owner PII and hidden address', () => {
  const full: PropertyRecord = {
    id: 'p1',
    trackingCode: 'BY-1001',
    slug: 'villa-golestan',
    title: 'ویلا در شهرک گلستان',
    dealType: 'sale',
    propertyType: 'villa',
    status: 'published',
    featured: true,
    featuredOrder: 1,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۱',
    neighborhood: 'شهرک گلستان',
    exactAddress: 'کوچه ۱۲ پلاک ۴۴',
    showExactAddress: false,
    lat: 31.85,
    lng: 54.37,
    priceTotal: 45_000_000_000,
    landArea: 450,
    buildingArea: 320,
    bedrooms: 4,
    amenities: ['pool'],
    description: 'توضیح',
    images: [],
    privateDocuments: [{ id: 'd1', name: 'sanad.jpg', url: '/private/1', uploadedAt: '2026-01-01' }],
    ownerId: 'own-1',
    ownerName: 'مالک محرمانه',
    ownerPhone: '09131112233',
    ownerPreferredContact: 'call',
    ownerPrivateNotes: 'فروش فوری محرمانه',
    isSampleData: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const pub = sanitizePublicProperty(full) as unknown as Record<string, unknown>;
  assert.equal(pub.exactAddress, undefined);
  assert.equal('ownerPhone' in pub, false);
  assert.equal('ownerName' in pub, false);
  assert.equal('ownerPrivateNotes' in pub, false);
  assert.equal('privateDocuments' in pub, false);
});

test('deal-aware sorting keeps sale and rent separated and filters amenities', () => {
  const base = (overrides: Partial<PublicProperty>): PublicProperty => ({
    id: 'x',
    trackingCode: 'BY-1',
    slug: 'x',
    title: 'ملک',
    dealType: 'sale',
    propertyType: 'apartment',
    status: 'published',
    featured: false,
    featuredOrder: 99,
    province: 'یزد',
    city: 'یزد',
    district: '۱',
    neighborhood: 'صفائیه',
    showExactAddress: false,
    lat: 31.85,
    lng: 54.37,
    amenities: ['parking'],
    description: '',
    images: [],
    isSampleData: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides,
  });

  const list = [
    base({ id: 'rent-1', dealType: 'rent', deposit: 500_000_000, monthlyRent: 12_000_000 }),
    base({ id: 'sale-high', dealType: 'sale', priceTotal: 20_000_000_000 }),
    base({ id: 'sale-low', dealType: 'sale', priceTotal: 8_000_000_000 }),
  ];

  const asc = filterAndSortProperties(list, { sort: 'price_asc' });
  assert.deepEqual(
    asc.map((p) => p.id),
    ['sale-low', 'sale-high', 'rent-1']
  );

  assert.equal(canComparePricesFairly([list[0], list[1]]), false);
  assert.equal(canComparePricesFairly([list[1], list[2]]), true);
});

test('dynamic submission validation adapts for land vs apartment and rental deals', () => {
  const landCfg = getSubmissionFieldConfig('land');
  assert.equal(landCfg.showBedrooms, false);
  assert.equal(landCfg.requireLandArea, true);
  assert.equal(landCfg.requireBuildingArea, false);

  const emptyDraft: SubmissionDraft = {
    propertyType: 'land',
    dealType: 'rent',
    title: 'زمین',
    neighborhood: '',
    exactAddress: '',
    showExactAddress: false,
    lat: 31.85,
    lng: 54.37,
    amenities: [],
    description: '',
    images: [],
    privateDocuments: [],
    ownerName: 'م',
    ownerPhone: '1234',
    ownerPreferredContact: 'call',
    ownerPrivateNotes: '',
  };

  const step2Errs = validateSubmissionStep(2, emptyDraft);
  assert.ok(step2Errs.title);
  assert.ok(step2Errs.neighborhood);
  assert.ok(step2Errs.landArea);
  assert.equal(step2Errs.buildingArea, undefined);

  const step3Errs = validateSubmissionStep(3, emptyDraft);
  assert.ok(step3Errs.deposit);

  const step5Errs = validateSubmissionStep(5, emptyDraft);
  assert.ok(step5Errs.ownerName);
  assert.ok(step5Errs.ownerPhone);
});

test('land submission includes full Iranian deed types and real-world utility/site checklists', () => {
  const landCfg = getSubmissionFieldConfig('land');
  assert.equal(landCfg.showParking, false);
  assert.equal(landCfg.showLandUse, true);
  assert.equal(landCfg.showAlleyWidth, true);
  assert.equal(landCfg.showOrientation, true);
  assert.equal(landCfg.showPermitStatus, true);

  const deedsJoined = landCfg.deedOptions.join(' | ');
  for (const requiredDeed of [
    'قولنامه‌ای',
    'سلسله مراتب',
    'وکالت محضری',
    'مادر سند',
    'اوقافی',
    'شش‌دانگ',
    'تک‌برگ طلق',
  ]) {
    assert.ok(deedsJoined.includes(requiredDeed), `Missing deed option: ${requiredDeed}`);
  }

  assert.equal(landCfg.amenityGroups.length, 2);
  for (const requiredAmenity of [
    'water_near',
    'electricity_near',
    'gas_near',
    'surrounding_built',
    'compact_size',
    'inside_urban',
    'walled',
  ]) {
    assert.ok(
      landCfg.relevantAmenities.includes(requiredAmenity),
      `Missing land amenity: ${requiredAmenity}`
    );
  }

  const sanitized = sanitizePublicProperty({
    id: 'land-1',
    trackingCode: 'BY-2001',
    slug: 'land-safaeieh',
    title: 'زمین نقلی صفائیه',
    dealType: 'sale',
    propertyType: 'land',
    status: 'published',
    featured: false,
    featuredOrder: 10,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۱',
    neighborhood: 'صفائیه',
    exactAddress: 'کوچه اختصاصی',
    showExactAddress: false,
    lat: 31.84,
    lng: 54.37,
    priceTotal: 4_500_000_000,
    landArea: 180,
    deedType: 'وکالت محضری (بلاعزل)',
    landUse: 'مسکونی',
    alleyWidth: 10,
    orientation: 'جنوبی',
    permitStatus: 'آماده ساخت (داخل بافت)',
    amenities: ['compact_size', 'surrounding_built', 'water_near', 'electricity_near', 'gas_near'],
    description: 'زمین خوش‌قواره',
    images: [],
    privateDocuments: [],
    ownerName: 'مالک مخفی',
    ownerPhone: '09131234567',
    ownerPreferredContact: 'call',
    ownerPrivateNotes: 'نکته محرمانه',
    isSampleData: false,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  });

  assert.equal(sanitized.deedType, 'وکالت محضری (بلاعزل)');
  assert.equal(sanitized.landUse, 'مسکونی');
  assert.equal(sanitized.alleyWidth, 10);
  assert.equal(sanitized.orientation, 'جنوبی');
  assert.equal(sanitized.permitStatus, 'آماده ساخت (داخل بافت)');
  assert.equal('ownerPhone' in sanitized, false);
});

