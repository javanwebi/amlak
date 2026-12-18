import type {
  VisionFrameRecord,
  VisionProject,
  ZipManifestV1,
} from '../types';

export function buildZipManifest(params: {
  project: VisionProject;
  framesBySpace: Record<string, VisionFrameRecord[]>;
  panoramaPaths: Record<string, string>;
  thumbnailPaths: Record<string, string>;
  sourcePaths: Record<string, string>;
}): ZipManifestV1 {
  const { project, framesBySpace, panoramaPaths, thumbnailPaths, sourcePaths } = params;
  const entryScene =
    project.spaces.find((s) => s.isMandatoryStart && s.panoramaBlobKey) ||
    project.spaces.find((s) => Boolean(s.panoramaBlobKey)) ||
    project.spaces[0];

  return {
    schemaVersion: '1.0.0',
    app: 'BamYazd Vision 360',
    exportedAt: new Date().toISOString(),
    project: {
      id: project.id,
      title: project.title,
      neighborhood: project.neighborhood,
      propertyDraftKey: project.propertyDraftKey,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    },
    entrySceneId: entryScene?.id || '',
    scenes: project.spaces.map((sp) => {
      const frames = framesBySpace[sp.id] || [];
      return {
        id: sp.id,
        preset: sp.preset,
        name: sp.name,
        orderIndex: sp.orderIndex,
        isMandatoryStart: sp.isMandatoryStart,
        status: sp.status,
        initialYaw: sp.initialYaw,
        initialPitch: sp.initialPitch,
        initialHfov: sp.initialHfov,
        panoramaPath: panoramaPaths[sp.id],
        thumbnailPath: thumbnailPaths[sp.id],
        sourceFrames: frames.map((f) => ({
          id: f.id,
          slotId: f.slotId,
          ring: f.ring,
          path: sourcePaths[f.id] || `source-images/${sp.id}/${f.id}.jpg`,
          sensorYawDeg: f.sensorYawDeg,
          sensorPitchDeg: f.sensorPitchDeg,
          sensorRollDeg: f.sensorRollDeg,
          refinedYawDeg: f.refinedYawDeg,
          refinedPitchDeg: f.refinedPitchDeg,
          refinedRollDeg: f.refinedRollDeg,
          hfovDeg: f.hfovDeg,
          vfovDeg: f.vfovDeg,
          width: f.width,
          height: f.height,
          metrics: f.metrics,
          capturedAt: f.capturedAt,
        })),
        coverage: sp.coverage,
        stitchDiagnostics: sp.stitchDiagnostics,
      };
    }),
    hotspots: project.hotspots,
  };
}

export function validateZipManifest(raw: unknown): ZipManifestV1 {
  if (!raw || typeof raw !== 'object') {
    throw new Error('فایل manifest.json در آرشیو معتبر نیست.');
  }
  const m = raw as Partial<ZipManifestV1>;
  if (m.schemaVersion !== '1.0.0' || m.app !== 'BamYazd Vision 360') {
    throw new Error('نسخه یا ساختار فایل پروژه BamYazd Vision 360 پشتیبانی نمی‌شود.');
  }
  if (!m.project?.id || !m.project?.title || !Array.isArray(m.scenes)) {
    throw new Error('اطلاعات پروژه یا صحنه‌ها در فایل manifest.json ناقص است.');
  }
  return m as ZipManifestV1;
}

export function buildOfflineViewerIndexHtml(manifest: ZipManifestV1): string {
  const safeTitle = manifest.project.title.replace(/[<>&"']/g, '');
  const escapedJson = JSON.stringify(manifest).replace(/<\/script/gi, '<\\/script');

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — BamYazd Vision 360</title>
  <link rel="stylesheet" href="viewer/pannellum.css" />
  <style>
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; background: #141416; color: #ffffff; font-family: Tahoma, Arial, sans-serif; overflow: hidden; }
    .topbar { position: fixed; top: 0; inset-inline: 0; z-index: 20; height: 56px; padding: 0 16px; background: rgba(20,20,22,0.92); border-bottom: 1px solid rgba(255,255,255,0.12); display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .title { font-size: 14px; font-weight: 700; margin: 0; }
    .sub { font-size: 11px; color: #b8b8c2; }
    .actions { display: flex; align-items: center; gap: 8px; }
    .btn { min-height: 38px; padding: 0 12px; border-radius: 10px; border: 1px solid rgba(255,255,255,0.16); background: #24242b; color: #fff; font-size: 12px; font-weight: 700; cursor: pointer; }
    .btn-gold { background: #ecb122; color: #141416; border-color: #ecb122; }
    #panorama { position: fixed; top: 56px; bottom: 64px; inset-inline: 0; background: #141416; }
    .pnlm-render-container, .pnlm-container, .pnlm-ui { position: absolute; inset: 0; }
    .pnlm-load-box, .pnlm-lbar, .pnlm-lmsg { display: none !important; }
    .scene-bar { position: fixed; bottom: 0; inset-inline: 0; z-index: 20; height: 64px; padding: 0 16px; background: rgba(20,20,22,0.94); border-top: 1px solid rgba(255,255,255,0.12); display: flex; align-items: center; gap: 8px; overflow-x: auto; }
    .by-hotspot { width: 42px; height: 42px; margin-left: -21px; margin-top: -21px; border-radius: 9999px; background: rgba(20,20,22,0.9); border: 2px solid #ecb122; color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; font-weight: 700; }
    .by-hotspot-label { position: absolute; bottom: 48px; left: 50%; transform: translateX(-50%); white-space: nowrap; background: rgba(20,20,22,0.94); border: 1px solid rgba(236,177,34,0.5); padding: 4px 10px; border-radius: 8px; font-size: 11px; }
    .notice { position: fixed; top: 72px; inset-inline: 16px; max-width: 520px; margin: 0 auto; z-index: 30; background: #1b1b1f; border: 1px solid #ecb122; border-radius: 12px; padding: 14px; font-size: 12px; line-height: 1.7; display: none; }
  </style>
</head>
<body>
  <header class="topbar">
    <div>
      <h1 class="title" id="scene-title">${safeTitle}</h1>
      <div class="sub" id="scene-sub">تور ۳۶۰ درجه آفلاین · BamYazd Vision 360</div>
    </div>
    <div class="actions">
      <button type="button" class="btn" id="auto-tour-btn">بازدید خودکار</button>
      <button type="button" class="btn" id="fullscreen-btn">تمام‌صفحه</button>
    </div>
  </header>
  <div id="panorama"></div>
  <div class="notice" id="file-notice"></div>
  <footer class="scene-bar" id="scene-bar"></footer>
  <script id="vision360-embedded-manifest" type="application/json">${escapedJson}</script>
  <script src="viewer/pannellum.js"></script>
  <script src="viewer/player.js"></script>
</body>
</html>`;
}

export function buildOfflinePlayerJs(): string {
  return `(function () {
  var embeddedEl = document.getElementById('vision360-embedded-manifest');
  var noticeEl = document.getElementById('file-notice');
  var titleEl = document.getElementById('scene-title');
  var subEl = document.getElementById('scene-sub');
  var sceneBar = document.getElementById('scene-bar');
  var autoBtn = document.getElementById('auto-tour-btn');
  var fsBtn = document.getElementById('fullscreen-btn');
  var panoEl = document.getElementById('panorama');

  var viewer = null;
  var manifest = null;
  var currentSceneId = '';
  var autoTour = false;
  var autoTimer = null;

  function loadManifest() {
    if (window.location.protocol === 'file:' && embeddedEl) {
      try { return Promise.resolve(JSON.parse(embeddedEl.textContent || '{}')); } catch (e) {}
    }
    return fetch('manifest.json')
      .then(function (res) {
        if (!res.ok) throw new Error('manifest fetch failed');
        return res.json();
      })
      .catch(function () {
        if (embeddedEl) return JSON.parse(embeddedEl.textContent || '{}');
        throw new Error('Cannot load manifest.json');
      });
  }

  function renderScene(sceneId, yawOverride, pitchOverride) {
    var readyScenes = (manifest.scenes || []).filter(function (s) { return Boolean(s.panoramaPath); });
    var scene = readyScenes.find(function (s) { return s.id === sceneId; }) || readyScenes[0];
    if (!scene) {
      if (noticeEl) {
        noticeEl.style.display = 'block';
        noticeEl.textContent = 'در این بسته هنوز پانورامای دوخته‌شده‌ای موجود نیست.';
      }
      return;
    }

    currentSceneId = scene.id;
    if (titleEl) titleEl.textContent = scene.name + ' — ' + manifest.project.title;
    if (subEl) {
      var cov = scene.coverage;
      subEl.textContent = cov && cov.isComplete360 ? '۳۶۰ درجه کامل' : (cov ? 'پوشش کروی: ' + cov.coveragePercent + '٪' : 'BamYazd Vision 360');
    }

    var hotSpots = (manifest.hotspots || [])
      .filter(function (h) { return h.sourceSceneId === scene.id; })
      .map(function (h) {
        return {
          pitch: h.pitch,
          yaw: h.yaw,
          type: 'custom',
          cssClass: 'by-hotspot',
          createTooltipFunc: function (div) {
            var span = document.createElement('span');
            span.className = 'by-hotspot-label';
            span.textContent = h.label;
            div.appendChild(span);
            var arrow = document.createElement('span');
            arrow.textContent = h.kind === 'doorway' ? '⟶' : '●';
            div.appendChild(arrow);
          },
          clickHandlerFunc: function () {
            if (h.targetSceneId) renderScene(h.targetSceneId, h.targetYaw, h.targetPitch);
          }
        };
      });

    if (viewer && viewer.destroy) {
      try { viewer.destroy(); } catch (e) {}
    }

    try {
      viewer = window.pannellum.viewer(panoEl, {
        type: 'equirectangular',
        panorama: scene.panoramaPath,
        autoLoad: true,
        showControls: false,
        yaw: typeof yawOverride === 'number' ? yawOverride : scene.initialYaw || 0,
        pitch: typeof pitchOverride === 'number' ? pitchOverride : scene.initialPitch || 0,
        hfov: scene.initialHfov || 96,
        hotSpots: hotSpots,
        autoRotate: autoTour ? -2.2 : 0
      });
    } catch (err) {
      if (noticeEl) {
        noticeEl.style.display = 'block';
        noticeEl.textContent = 'برای اجرای روان فایل‌های محلی بدون خطای CORS مرورگر، پوشه استخراج‌شده را با یک سرور محلی (مانند python3 -m http.server یا npx serve) باز کنید.';
      }
    }

    if (sceneBar) {
      sceneBar.innerHTML = '';
      readyScenes.forEach(function (s, idx) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn ' + (s.id === scene.id ? 'btn-gold' : '');
        b.textContent = (idx + 1) + '. ' + s.name;
        b.onclick = function () { renderScene(s.id); };
        sceneBar.appendChild(b);
      });
    }
  }

  if (autoBtn) {
    autoBtn.onclick = function () {
      autoTour = !autoTour;
      autoBtn.className = 'btn ' + (autoTour ? 'btn-gold' : '');
      autoBtn.textContent = autoTour ? 'توقف بازدید' : 'بازدید خودکار';
      if (viewer) {
        if (autoTour && viewer.startAutoRotate) viewer.startAutoRotate(-2.2);
        else if (!autoTour && viewer.stopAutoRotate) viewer.stopAutoRotate();
      }
      if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
      if (autoTour && manifest) {
        autoTimer = setInterval(function () {
          var ready = (manifest.scenes || []).filter(function (s) { return Boolean(s.panoramaPath); });
          if (ready.length <= 1) return;
          var idx = ready.findIndex(function (s) { return s.id === currentSceneId; });
          var next = ready[(idx + 1) % ready.length];
          if (next) renderScene(next.id);
        }, 9000);
      }
    };
  }

  if (fsBtn) {
    fsBtn.onclick = function () {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
      else document.exitFullscreen && document.exitFullscreen();
    };
  }

  loadManifest().then(function (data) {
    manifest = data;
    if (window.location.protocol === 'file:' && noticeEl) {
      noticeEl.style.display = 'block';
      noticeEl.textContent = 'توجه: مرورگرها دسترسی به تصاویر کنار فایل HTML در حالت file:// را محدود می‌کنند. برای مشاهده بدون اینترنت، پوشه را با یک سرور محلی باز کنید (یا فایل ZIP را دوباره وارد استودیو نمایید).';
    }
    renderScene(manifest.entrySceneId || (manifest.scenes && manifest.scenes[0] && manifest.scenes[0].id));
  });
})();`;
}
