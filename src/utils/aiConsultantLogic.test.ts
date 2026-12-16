import test from 'node:test';
import assert from 'node:assert/strict';
import type { AdvisorRecord, NeighborhoodRecord, PublicProperty } from '../types';
import {
  buildAiConsultantSystemInstruction,
  buildQuickNeedMessage,
  sanitizeAiConsultantResponse,
  serializeInventoryForAi,
} from './aiConsultantLogic';

const sampleNeighborhoods: NeighborhoodRecord[] = [
  { id: 'nb-1', name: 'صفائیه', district: 'منطقه ۱ یزد', lat: 31.835, lng: 54.374, active: true },
  { id: 'nb-2', name: 'آزادشهر', district: 'منطقه ۳ یزد', lat: 31.908, lng: 54.305, active: true },
];

const sampleAdvisors: AdvisorRecord[] = [
  {
    id: 'adv-arshia',
    fullName: 'عرشیا رضایی',
    phone: '09136084068',
    roleTitle: 'مشاور تخصصی خرید و فروش',
    bio: '',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
  },
];

const sampleProperties: PublicProperty[] = [
  {
    id: 'prop-103',
    trackingCode: 'BY-1003',
    slug: 'land-safaeieh',
    title: 'زمین مسکونی در صفائیه',
    dealType: 'sale',
    propertyType: 'land',
    status: 'published',
    featured: true,
    featuredOrder: 1,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۱ یزد',
    neighborhood: 'صفائیه',
    showExactAddress: false,
    lat: 31.835,
    lng: 54.374,
    priceTotal: 18_000_000_000,
    landArea: 450,
    frontage: 15,
    alleyWidth: 12,
    landUse: 'مسکونی',
    orientation: 'جنوبی',
    deedType: 'تک‌برگ طلق',
    amenities: ['water_near', 'surrounding_built'],
    description: 'زمین خوش‌قواره در بافت ساخته‌شده',
    images: [],
    isSampleData: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'prop-hidden',
    trackingCode: 'BY-9999',
    slug: 'draft-hidden',
    title: 'پیش‌نویس محرمانه',
    dealType: 'sale',
    propertyType: 'villa',
    status: 'pending_review',
    featured: false,
    featuredOrder: 99,
    province: 'یزد',
    city: 'یزد',
    district: 'منطقه ۱',
    neighborhood: 'صفائیه',
    showExactAddress: false,
    lat: 31.83,
    lng: 54.37,
    amenities: [],
    description: '',
    images: [],
    isSampleData: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

test('serializeInventoryForAi includes only published properties with Yazd land & deed details', () => {
  const text = serializeInventoryForAi(sampleProperties);
  assert.ok(text.includes('prop-103'));
  assert.ok(text.includes('تک‌برگ طلق'));
  assert.ok(text.includes('اطراف زمین ساخته شده'));
  assert.ok(text.includes('آب نزدیک زمین'));
  assert.equal(text.includes('prop-hidden'), false);
});

test('buildAiConsultantSystemInstruction defines all core BAM YAZD consultant duties', () => {
  const inventory = serializeInventoryForAi(sampleProperties);
  const prompt = buildAiConsultantSystemInstruction(sampleNeighborhoods, sampleAdvisors, inventory);
  assert.ok(prompt.includes('مشاور هوشمند املاک بام یزد'));
  assert.ok(prompt.includes('recommendedPropertyIds'));
  assert.ok(prompt.includes('suggestedFilters'));
  assert.ok(prompt.includes('عرشیا رضایی'));
  assert.ok(prompt.includes('صفائیه'));
  assert.ok(prompt.includes('تک‌برگ طلق'));
  assert.ok(prompt.includes('اوقافی'));
});

test('buildQuickNeedMessage composes readable Persian consultation prompt', () => {
  const msg = buildQuickNeedMessage({
    dealType: 'sale',
    propertyType: 'land',
    neighborhood: 'صفائیه',
    budgetText: 'تا ۱۵ میلیارد',
  });
  assert.ok(msg.includes('خرید و فروش'));
  assert.ok(msg.includes('زمین'));
  assert.ok(msg.includes('صفائیه'));
  assert.ok(msg.includes('تا ۱۵ میلیارد'));
});

test('sanitizeAiConsultantResponse strips hallucinated property IDs and validates filters', () => {
  const validIds = new Set(['prop-103']);
  const cleaned = sanitizeAiConsultantResponse(
    {
      reply: 'زمین صفائیه با سند تک‌برگ طلق گزینه مناسبی است.',
      recommendedPropertyIds: ['prop-103', 'fake-id-999', 'prop-103'],
      suggestedFilters: {
        dealType: 'sale',
        propertyType: 'land',
        neighborhood: 'صفائیه',
        maxPrice: 20_000_000_000,
        bedrooms: -2,
      },
      quickReplies: ['جزئیات سند زمین', 'مقایسه محله‌ها', 'ثبت بازدید', 'مورد چهارم اضافی'],
      suggestViewing: true,
    },
    validIds
  );

  assert.deepEqual(cleaned.recommendedPropertyIds, ['prop-103']);
  assert.equal(cleaned.suggestedFilters?.dealType, 'sale');
  assert.equal(cleaned.suggestedFilters?.propertyType, 'land');
  assert.equal(cleaned.suggestedFilters?.neighborhood, 'صفائیه');
  assert.equal(cleaned.suggestedFilters?.maxPrice, 20_000_000_000);
  assert.equal(cleaned.suggestedFilters?.bedrooms, undefined);
  assert.equal(cleaned.quickReplies.length, 3);
  assert.equal(cleaned.suggestViewing, true);
});
