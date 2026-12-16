import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MANDATORY_INTERIOR_SCENE_ID,
  MANDATORY_START_SCENE_ID,
  canNavigateToScene,
  createEmptyVirtualTour,
  evaluateCaptureChecklist,
  evaluateEquirectangularRatio,
  getNextReachableScenes,
  validateVirtualTourGraph,
} from './tourGraphLogic.ts';
import type { TourScene, VirtualTourRecord } from './types.ts';

function makeScene(overrides: Partial<TourScene> & { id: string; title: string }): TourScene {
  return {
    type: 'living',
    panoramaUrl: `/tours/prop-101/${overrides.id}/equirect.jpg`,
    previewUrl: `/tours/prop-101/${overrides.id}/preview.jpg`,
    renderMode: 'multires',
    initialYaw: 0,
    initialPitch: 0,
    initialHfov: 100,
    processingStatus: 'ready',
    hotspots: [],
    ...overrides,
  };
}

function makeValidTour(propertyId = 'prop-101'): VirtualTourRecord {
  const base = createEmptyVirtualTour({ propertyId });
  return {
    ...base,
    scenes: [
      makeScene({
        id: 'front_door',
        type: 'entrance',
        title: 'درب ورودی',
        hotspots: [
          {
            id: 'hs-enter',
            type: 'enter',
            label: 'ورود به خانه',
            yaw: 0,
            pitch: -6,
            targetSceneId: 'entrance_hall',
          },
        ],
      }),
      makeScene({
        id: 'entrance_hall',
        type: 'hall',
        title: 'هال ورودی',
        hotspots: [
          {
            id: 'hs-to-living',
            type: 'navigation',
            label: 'ورود به پذیرایی',
            yaw: -25,
            pitch: -10,
            targetSceneId: 'living_room',
          },
          {
            id: 'hs-back-door',
            type: 'navigation',
            label: 'خروج به درب ورودی',
            yaw: 180,
            pitch: -8,
            targetSceneId: 'front_door',
          },
        ],
      }),
      makeScene({
        id: 'living_room',
        type: 'living',
        title: 'پذیرایی',
        hotspots: [
          {
            id: 'hs-to-kitchen',
            type: 'navigation',
            label: 'ورود به آشپزخانه',
            yaw: 40,
            pitch: -10,
            targetSceneId: 'kitchen',
          },
          {
            id: 'hs-back-hall',
            type: 'navigation',
            label: 'بازگشت به هال ورودی',
            yaw: 165,
            pitch: -10,
            targetSceneId: 'entrance_hall',
          },
        ],
      }),
      makeScene({
        id: 'kitchen',
        type: 'kitchen',
        title: 'آشپزخانه',
        hotspots: [
          {
            id: 'hs-back-living',
            type: 'navigation',
            label: 'بازگشت به پذیرایی',
            yaw: -140,
            pitch: -10,
            targetSceneId: 'living_room',
          },
        ],
      }),
    ],
  };
}

test('valid connected tour starting at front_door -> entrance_hall passes publish validation', () => {
  const tour = makeValidTour('prop-101');
  const res = validateVirtualTourGraph(tour);
  assert.equal(res.valid, true);
  assert.equal(res.canPublish, true);
  assert.equal(res.issues.length, 0);
  assert.deepEqual(res.unreachableSceneIds, []);
  assert.equal(res.reachableSceneIds.length, 4);
});

test('tour missing front_door or entrance_hall is strictly blocked from publishing', () => {
  const noFront = makeValidTour('prop-101');
  noFront.scenes = noFront.scenes.filter((s) => s.id !== MANDATORY_START_SCENE_ID);
  const res1 = validateVirtualTourGraph(noFront);
  assert.equal(res1.canPublish, false);
  assert.ok(res1.issues.some((i) => i.code === 'MISSING_FRONT_DOOR'));

  const noHall = makeValidTour('prop-101');
  noHall.scenes = noHall.scenes.filter((s) => s.id !== MANDATORY_INTERIOR_SCENE_ID);
  const res2 = validateVirtualTourGraph(noHall);
  assert.equal(res2.canPublish, false);
  assert.ok(res2.issues.some((i) => i.code === 'MISSING_ENTRANCE_HALL'));
});

test('tour without direct front_door -> entrance_hall hotspot cannot publish', () => {
  const tour = makeValidTour('prop-101');
  tour.scenes[0].hotspots = [
    {
      id: 'hs-skip',
      type: 'navigation',
      label: 'پرش مستقیم',
      yaw: 0,
      pitch: 0,
      targetSceneId: 'living_room',
    },
  ];
  const res = validateVirtualTourGraph(tour);
  assert.equal(res.canPublish, false);
  assert.ok(res.issues.some((i) => i.code === 'MISSING_ENTRY_HOTSPOT'));
});

test('broken hotspot destination and disconnected orphan room are caught', () => {
  const tour = makeValidTour('prop-101');
  tour.scenes.push(
    makeScene({
      id: 'orphan_bedroom',
      type: 'bedroom',
      title: 'اتاق خواب جداافتاده',
      hotspots: [],
    })
  );
  tour.scenes[1].hotspots.push({
    id: 'hs-broken',
    type: 'navigation',
    label: 'مقصد ناموجود',
    yaw: 90,
    pitch: -5,
    targetSceneId: 'ghost_room',
  });

  const res = validateVirtualTourGraph(tour);
  assert.equal(res.canPublish, false);
  assert.ok(res.issues.some((i) => i.code === 'BROKEN_HOTSPOT_TARGET' && i.hotspotId === 'hs-broken'));
  assert.ok(res.issues.some((i) => i.code === 'UNREACHABLE_SCENE' && i.sceneId === 'orphan_bedroom'));
  assert.deepEqual(res.unreachableSceneIds, ['orphan_bedroom']);
});

test('visitors cannot bypass front_door to jump straight into interior rooms before entering', () => {
  assert.equal(
    canNavigateToScene({
      targetSceneId: 'living_room',
      hasEnteredHouse: false,
      currentSceneId: 'front_door',
    }),
    false
  );
  assert.equal(
    canNavigateToScene({
      targetSceneId: 'entrance_hall',
      hasEnteredHouse: false,
      currentSceneId: 'front_door',
    }),
    true
  );
  assert.equal(
    canNavigateToScene({
      targetSceneId: 'living_room',
      hasEnteredHouse: true,
      currentSceneId: 'entrance_hall',
    }),
    true
  );
});

test('getNextReachableScenes returns only immediate 1-hop neighbors for selective prefetching', () => {
  const tour = makeValidTour('prop-101');
  const fromFront = getNextReachableScenes(tour, 'front_door');
  assert.deepEqual(
    fromFront.map((s) => s.id),
    ['entrance_hall']
  );

  const fromHall = getNextReachableScenes(tour, 'entrance_hall');
  assert.deepEqual(
    fromHall.map((s) => s.id).sort(),
    ['front_door', 'living_room']
  );
});

test('evaluateEquirectangularRatio distinguishes real 2:1 360 panoramas from ordinary flat photos', () => {
  const spherical = evaluateEquirectangularRatio(4096, 2048);
  assert.equal(spherical.isSpherical2to1, true);
  assert.equal(spherical.ratio, 2);

  const flatPhone = evaluateEquirectangularRatio(1920, 1080);
  assert.equal(flatPhone.isSpherical2to1, false);
});

test('evaluateCaptureChecklist tracks required entrance scenes and optional rooms cleanly', () => {
  const tour = makeValidTour('prop-101');
  const summary = evaluateCaptureChecklist(tour.scenes);
  assert.equal(summary.completedRequired, 2);
  assert.equal(summary.totalRequired, 2);
  assert.ok(summary.missingSteps.some((s) => s.sceneId === 'bedroom_1'));
});
