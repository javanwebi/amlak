import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { validateVirtualTourGraph } from '../src/tour360/tourGraphLogic.ts';
import type { VirtualTourRecord } from '../src/tour360/types.ts';

function buildCompleteScenes() {
  return [
    {
      id: 'front_door',
      type: 'entrance' as const,
      title: 'درب ورودی',
      panoramaUrl: '/src/assets/images/tour_entrance_1796828200001.jpg',
      previewUrl: '/src/assets/images/tour_entrance_1796828200001.jpg',
      renderMode: 'equirectangular' as const,
      initialYaw: 0,
      initialPitch: 0,
      initialHfov: 96,
      mapX: 20,
      mapY: 50,
      processingStatus: 'ready' as const,
      isComplete360: true,
      coveragePercent: 92,
      hotspots: [
        {
          id: 'hs-1',
          type: 'enter' as const,
          kind: 'room_entry' as const,
          label: 'ورود به هال',
          yaw: 0,
          pitch: -5,
          targetSceneId: 'entrance_hall',
          approved: true,
        },
      ],
    },
    {
      id: 'entrance_hall',
      type: 'hall' as const,
      title: 'هال ورودی',
      panoramaUrl: '/src/assets/images/tour_living_1796828200002.jpg',
      previewUrl: '/src/assets/images/tour_living_1796828200002.jpg',
      renderMode: 'equirectangular' as const,
      initialYaw: 0,
      initialPitch: 0,
      initialHfov: 96,
      mapX: 50,
      mapY: 50,
      processingStatus: 'ready' as const,
      isComplete360: true,
      coveragePercent: 90,
      hotspots: [
        {
          id: 'hs-2',
          type: 'navigation' as const,
          kind: 'room_entry' as const,
          label: 'ورود به پذیرایی',
          yaw: 15,
          pitch: -4,
          targetSceneId: 'living_room',
          approved: true,
        },
      ],
    },
    {
      id: 'living_room',
      type: 'living' as const,
      title: 'هال و پذیرایی',
      panoramaUrl: '/src/assets/images/tour_living_1796828200002.jpg',
      previewUrl: '/src/assets/images/tour_living_1796828200002.jpg',
      renderMode: 'equirectangular' as const,
      initialYaw: 0,
      initialPitch: 0,
      initialHfov: 96,
      mapX: 80,
      mapY: 50,
      processingStatus: 'ready' as const,
      isComplete360: true,
      coveragePercent: 94,
      hotspots: [],
    },
  ];
}

test('Virtual tour APIs enforce privacy, graph validation, snapshot preservation, draft promotion, and honest Spatial 3D status', async () => {
  const origCwd = process.cwd();
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bamyazd-tour-test-'));
  fs.mkdirSync(path.join(tempDir, 'data'), { recursive: true });
  process.chdir(tempDir);

  let server: http.Server | null = null;
  try {
    const [{ createSessionToken, verifySessionToken }, { loadDb, saveDb }, { promoteDraftTourToProperty, registerVirtualTourRoutes }] =
      await Promise.all([
        import('./auth.ts'),
        import('./repository.ts'),
        import('./tourRoutes.ts'),
      ]);

    const app = express();
    app.use(express.json({ limit: '4mb' }));
    app.use((req: express.Request & { authUser?: unknown }, _res, next) => {
      const auth = req.headers.authorization;
      if (auth?.startsWith('Bearer ')) {
        const payload = verifySessionToken(auth.slice(7).trim());
        if (payload) {
          const db = loadDb();
          req.authUser = db.tables.users.find((u) => u.id === payload.uid && u.active);
        }
      }
      next();
    });
    registerVirtualTourRoutes(app);

    // Seed owner and other customer in isolated temp DB
    const db = loadDb();
    const ownerUser = {
      id: 'usr-owner-1234',
      fullName: 'مالک تست',
      email: 'owner@test.local',
      phone: '09131111111',
      phoneVerified: true,
      passwordHash: 'hash',
      role: 'customer' as const,
      active: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const otherUser = {
      ...ownerUser,
      id: 'usr-other-9999',
      email: 'other@test.local',
    };
    db.tables.users.push(ownerUser, otherUser);
    saveDb(db);

    const ownerToken = createSessionToken(ownerUser);
    const otherToken = createSessionToken(otherUser);

    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const draftTourId = `draft-${ownerUser.id.slice(0, 8)}`;

    // 1. Spatial 3D status must honestly report unavailable when GPU env var is unset
    delete process.env.SPATIAL_3D_GPU_ENDPOINT;
    const spatialRes = await fetch(`${baseUrl}/api/tours/prop-101/spatial-status`);
    assert.equal(spatialRes.status, 200);
    const spatialBody = (await spatialRes.json()) as { available: boolean; endpointConfigured: boolean };
    assert.equal(spatialBody.available, false);
    assert.equal(spatialBody.endpointConfigured, false);

    // 2. Partial/incomplete scan must be rejected if trying to publish
    const partialScenes = buildCompleteScenes();
    partialScenes[0].isComplete360 = false;
    partialScenes[0].coveragePercent = 48;
    const badPublishRes = await fetch(`${baseUrl}/api/tours/${draftTourId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        propertyType: 'apartment',
        status: 'published',
        scenes: partialScenes,
      }),
    });
    assert.equal(badPublishRes.status, 400);

    // 3. Valid draft save as published for owner's draftTourId succeeds, yet stays invisible (404) to public & non-owners
    const goodSaveRes = await fetch(`${baseUrl}/api/tours/${draftTourId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ownerToken}`,
      },
      body: JSON.stringify({
        propertyType: 'apartment',
        status: 'published',
        scenes: buildCompleteScenes(),
      }),
    });
    assert.equal(goodSaveRes.status, 200);

    const publicDraftRes = await fetch(`${baseUrl}/api/tours/${draftTourId}`);
    assert.equal(publicDraftRes.status, 404, 'Draft tour must NOT leak to public visitors');

    const otherUserDraftRes = await fetch(`${baseUrl}/api/tours/${draftTourId}`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(otherUserDraftRes.status, 404, 'Draft tour must NOT leak to other customers');

    const ownerDraftRes = await fetch(`${baseUrl}/api/tours/${draftTourId}`, {
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(ownerDraftRes.status, 200);

    // 4. Snapshot preservation when editing published tour into a draft
    const dbAfterSave = loadDb();
    dbAfterSave.tables.properties.push({
      id: 'prop-pub-snapshot',
      trackingCode: 'BY-9901',
      slug: 'test-snapshot-prop',
      title: 'ملک تست اسنپ‌شات',
      dealType: 'sale',
      propertyType: 'apartment',
      status: 'published',
      featured: false,
      featuredOrder: 99,
      isSampleData: false,
      province: 'یزد',
      city: 'یزد',
      district: 'منطقه ۱',
      neighborhood: 'صفائیه',
      exactAddress: 'تست',
      showExactAddress: false,
      lat: 31.83,
      lng: 54.37,
      amenities: [],
      description: 'تست',
      images: [],
      privateDocuments: [],
      ownerId: 'o1',
      ownerName: 'مالک',
      ownerPhone: '09131111111',
      ownerPreferredContact: 'call',
      ownerPrivateNotes: '',
      createdByUserId: ownerUser.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    saveDb(dbAfterSave);

    await fetch(`${baseUrl}/api/tours/prop-pub-snapshot`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ propertyType: 'apartment', status: 'published', scenes: buildCompleteScenes() }),
    });
    await fetch(`${baseUrl}/api/tours/prop-pub-snapshot`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerToken}` },
      body: JSON.stringify({ propertyType: 'apartment', status: 'draft', scenes: [partialScenes[0]] }),
    });

    const pubView = await fetch(`${baseUrl}/api/tours/prop-pub-snapshot`);
    assert.equal(pubView.status, 200);
    const pubJson = (await pubView.json()) as { tour: VirtualTourRecord };
    assert.equal(pubJson.tour.scenes.length, 3, 'Public visitor must see preserved healthy publishedSnapshot');

    // 5. Draft tour promotion on property submit
    const dbPrePromo = loadDb();
    const promo = promoteDraftTourToProperty(dbPrePromo, {
      draftTourId,
      propertyId: 'prop-promoted-1',
      propertyType: 'apartment',
      userId: ownerUser.id,
    });
    assert.equal(promo.promoted, true);
    assert.equal(promo.tour?.propertyId, 'prop-promoted-1');
    assert.equal(promo.tour?.status, 'published');
    saveDb(dbPrePromo);

    // Non-residential tour graph validation allows land without residential entrance_hall
    const landScenes = buildCompleteScenes();
    const landFront = {
      ...landScenes[0],
      hotspots: [
        {
          id: 'hs-land',
          type: 'navigation' as const,
          kind: 'ground_step' as const,
          label: 'مرکز زمین',
          yaw: 0,
          pitch: -5,
          targetSceneId: 'site_overview',
          approved: true,
        },
      ],
    };
    const landSite = {
      ...landScenes[2],
      id: 'site_overview',
      title: 'مرکز زمین',
      hotspots: [],
    };
    const landCheck = validateVirtualTourGraph(
      {
        startSceneId: 'front_door',
        scenes: [landFront, landSite],
      },
      'land'
    );
    assert.equal(landCheck.canPublish, true);
  } finally {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    process.chdir(origCwd);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
