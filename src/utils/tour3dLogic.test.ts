import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArchitecturalTourLayout,
  buildDefaultCapturePlan,
  computeSharedDoorways,
  createSamplePropertyTour3D,
  getDollhouseCameraPreset,
  getRoomCameraPreset,
  hasOverlappingRooms,
  normalizeCapturePlan,
  normalizeTour3D,
} from './tour3dLogic';

test('buildDefaultCapturePlan adapts room checklist to property type and bedrooms', () => {
  const aptPlan = buildDefaultCapturePlan({
    propertyType: 'apartment',
    bedrooms: 3,
    amenities: ['balcony'],
  });
  assert.ok(aptPlan.some((s) => s.kind === 'living'));
  assert.ok(aptPlan.some((s) => s.kind === 'kitchen'));
  assert.ok(aptPlan.some((s) => s.kind === 'master_bedroom'));
  assert.ok(aptPlan.some((s) => s.kind === 'balcony'));

  const shopPlan = buildDefaultCapturePlan({ propertyType: 'shop' });
  assert.equal(shopPlan[0].kind, 'shop_floor');
  assert.ok(shopPlan.some((s) => s.kind === 'facade'));

  const villaPlan = buildDefaultCapturePlan({
    propertyType: 'villa',
    bedrooms: 2,
    amenities: ['pool', 'garden'],
  });
  assert.ok(villaPlan.some((s) => s.kind === 'courtyard'));
});

test('normalizeCapturePlan sanitizes invalid AI checklists safely', () => {
  const plan = normalizeCapturePlan(
    [
      { id: 'bad id with spaces', roomName: 'سالن اصلی', kind: 'living', required: true, instruction: 'در کنج سالن بایستید و افقی عکس بگیرید.' },
      { id: 'r2', roomName: 'فضای نامعتبر', kind: 'unknown_kind', instruction: 'نمای واضح از کل فضا ثبت کنید.' },
    ],
    { propertyType: 'apartment', bedrooms: 2 }
  );

  assert.equal(plan.length, 2);
  assert.equal(plan[0].kind, 'living');
  assert.match(plan[0].id, /^[a-zA-Z0-9_-]+$/);
  assert.equal(plan[1].kind, 'kitchen'); // falls back to corresponding default kind
});

test('buildArchitecturalTourLayout creates non-overlapping connected rooms with doorways', () => {
  const tour = buildArchitecturalTourLayout({
    generatedBy: 'ai',
    rooms: [
      { id: 'liv', roomName: 'پذیرایی', kind: 'living', photoUrl: '/uploads/a.jpg' },
      { id: 'kit', roomName: 'آشپزخانه', kind: 'kitchen', photoUrl: '/uploads/b.jpg' },
      { id: 'bed1', roomName: 'خواب مستر', kind: 'master_bedroom', photoUrl: '/uploads/c.jpg' },
      { id: 'bed2', roomName: 'خواب دوم', kind: 'bedroom', photoUrl: '/uploads/d.jpg' },
      { id: 'bath', roomName: 'سرویس', kind: 'bathroom', photoUrl: '/uploads/e.jpg' },
      { id: 'yard', roomName: 'حیاط', kind: 'courtyard', photoUrl: '/uploads/f.jpg' },
    ],
  });

  assert.equal(tour.rooms.length, 6);
  assert.equal(hasOverlappingRooms(tour.rooms), false);
  assert.equal(tour.entryRoomId, 'liv');

  const doorways = computeSharedDoorways(tour.rooms);
  assert.ok(doorways.length >= 4, `Expected at least 4 shared doorways, got ${doorways.length}`);
  for (const room of tour.rooms) {
    assert.ok(room.connectedTo.length >= 1, `Room ${room.id} should be connected`);
  }
});

test('normalizeTour3D fixes overlapping coordinates and strips unsafe URLs', () => {
  const sanitized = normalizeTour3D({
    generatedBy: 'ai',
    rooms: [
      {
        id: 'a',
        name: 'پذیرایی',
        kind: 'living',
        x: 0,
        z: 0,
        width: 5,
        depth: 4,
        photoUrl: 'javascript:alert(1)',
      },
      {
        id: 'b',
        name: 'آشپزخانه',
        kind: 'kitchen',
        x: 0.2,
        z: 0.1,
        width: 4,
        depth: 3,
        photoUrl: '/uploads/kitchen.jpg',
      },
    ],
  });

  assert.ok(sanitized);
  assert.equal(hasOverlappingRooms(sanitized.rooms), false);
  const living = sanitized.rooms.find((r) => r.id === 'a');
  const kitchen = sanitized.rooms.find((r) => r.id === 'b');
  assert.equal(living?.photoUrl, undefined);
  assert.equal(kitchen?.photoUrl, '/uploads/kitchen.jpg');
});

test('camera presets produce valid elevated dollhouse and inside-room coordinates', () => {
  const sampleTour = createSamplePropertyTour3D({
    id: 'prop-102',
    propertyType: 'villa',
    title: 'ویلای گلستان',
    bedrooms: 4,
    buildingArea: 320,
    amenities: ['pool', 'garden'],
    images: [{ id: '1', url: '/src/assets/images/prop_villa_golestan_1796828170281.jpg', alt: 'villa' }],
  });

  assert.ok(sampleTour);
  assert.equal(hasOverlappingRooms(sampleTour.rooms), false);

  const overview = getDollhouseCameraPreset(sampleTour.rooms);
  assert.ok(overview.position[1] >= 7, 'Dollhouse camera should be elevated');

  const firstRoom = sampleTour.rooms[0];
  const inside = getRoomCameraPreset(firstRoom);
  assert.ok(inside.position[1] > 1.4 && inside.position[1] < 2.5, 'Inside camera should be at eye height');
});
