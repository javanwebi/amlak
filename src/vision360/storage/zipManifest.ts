import type {
  VisionFrameRecord,
  VisionProject,
  ZipManifestV1,
  ZipManifestV2,
} from '../types';
import { getReadyNodesInProject } from '../cv/navigationGraph';

export function buildZipManifest(params: {
  project: VisionProject;
  framesByNode: Record<string, VisionFrameRecord[]>;
  panoramaPaths: Record<string, string>;
  lowResPaths: Record<string, string>;
  thumbnailPaths: Record<string, string>;
  sourcePaths: Record<string, string>;
  includesRawFrames: boolean;
}): ZipManifestV2 {
  const {
    project,
    framesByNode,
    panoramaPaths,
    lowResPaths,
    thumbnailPaths,
    sourcePaths,
    includesRawFrames,
  } = params;

  const readyNodes = getReadyNodesInProject(project);
  const entry =
    readyNodes.find((x) => x.space.isMandatoryStart) ||
    readyNodes[0];

  return {
    schemaVersion: '2.0.0',
    app: 'BamYazd Vision 360',
    exportedAt: new Date().toISOString(),
    includesRawFrames,
    project: {
      id: project.id,
      title: project.title,
      neighborhood: project.neighborhood,
      propertyDraftKey: project.propertyDraftKey,
      workflowStage: project.workflowStage,
      supplementalAmenities: project.supplementalAmenities,
      ownerPublishApproved: project.ownerPublishApproved,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    },
    entrySpaceId: entry?.space.id || project.spaces[0]?.id || '',
    entryNodeId: entry?.node.id || project.spaces[0]?.nodes?.[0]?.id || '',
    spaces: project.spaces.map((sp) => ({
      id: sp.id,
      preset: sp.preset,
      name: sp.name,
      orderIndex: sp.orderIndex,
      isMandatoryStart: sp.isMandatoryStart,
      isMandatoryWorkflow: sp.isMandatoryWorkflow,
      existsInProperty: sp.existsInProperty,
      confirmed: sp.confirmed,
      nodes: (sp.nodes || []).map((nd) => {
        const frames = framesByNode[nd.id] || [];
        return {
          id: nd.id,
          name: nd.name,
          orderIndex: nd.orderIndex,
          status: nd.status,
          initialYaw: nd.initialYaw,
          initialPitch: nd.initialPitch,
          initialHfov: nd.initialHfov,
          panoramaPath: panoramaPaths[nd.id],
          lowResPanoramaPath: lowResPaths[nd.id],
          thumbnailPath: thumbnailPaths[nd.id],
          privacyMasked: nd.privacyMasked,
          confirmed: nd.confirmed,
          directions: nd.directions,
          supplementalFrameIds: nd.supplementalFrameIds || [],
          sourceFrames: frames.map((f) => ({
            id: f.id,
            nodeId: f.nodeId || nd.id,
            direction: f.direction,
            slotId: f.slotId,
            ring: f.ring,
            path: includesRawFrames ? sourcePaths[f.id] : undefined,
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
          coverage: nd.coverage,
          stitchDiagnostics: nd.stitchDiagnostics,
        };
      }),
    })),
    hotspots: project.hotspots,
  };
}

export function validateZipManifest(raw: unknown): ZipManifestV2 | ZipManifestV1 {
  if (!raw || typeof raw !== 'object') {
    throw new Error('فایل manifest.json در آرشیو معتبر نیست.');
  }
  const candidate = raw as { schemaVersion?: string; app?: string };
  if (candidate.app !== 'BamYazd Vision 360') {
    throw new Error('نسخه یا ساختار فایل پروژه BamYazd Vision 360 پشتیبانی نمی‌شود.');
  }
  if (candidate.schemaVersion === '2.0.0') {
    const v2 = raw as Partial<ZipManifestV2>;
    if (!v2.project?.id || !v2.project?.title || !Array.isArray(v2.spaces)) {
      throw new Error('اطلاعات پروژه یا فضاها در manifest.json نسخه ۲ ناقص است.');
    }
    return v2 as ZipManifestV2;
  }
  if (candidate.schemaVersion === '1.0.0') {
    const v1 = raw as Partial<ZipManifestV1>;
    if (!v1.project?.id || !v1.project?.title || !Array.isArray(v1.scenes)) {
      throw new Error('اطلاعات پروژه یا صحنه‌ها در فایل manifest.json ناقص است.');
    }
    return v1 as ZipManifestV1;
  }
  throw new Error('نسخه یا ساختار فایل پروژه BamYazd Vision 360 پشتیبانی نمی‌شود.');
}

export function buildOfflineViewerIndexHtml(manifest: ZipManifestV2 | ZipManifestV1): string {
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
    .topbar { position: fixed; top: 0; inset-inline: 0; z-index: 20; height: 56px; padding: 0 14px; background: rgba(20,20,22,0.92); border-bottom: 1px solid rgba(255,255,255,0.12); display: flex; align-items: center; justify-content: space-between; gap: 10px; }
    .title { font-size: 13px; font-weight: 700; margin: 0; }
    .sub { font-size: 11px; color: #b8b8c2; }
    .actions { display: flex; align-items: center; gap: 6px; }
    .btn { min-height: 36px; padding: 0 10px; border-radius: 9px; border: 1px solid rgba(255,255,255,0.16); background: #24242b; color: #fff; font-size: 11px; font-weight: 700; cursor: pointer; }
    .btn-gold { background: #ecb122; color: #141416; border-color: #ecb122; }
    #panorama { position: fixed; top: 56px; bottom: 62px; inset-inline: 0; background: #141416; }
    .pnlm-render-container, .pnlm-container, .pnlm-ui { position: absolute; inset: 0; }
    .pnlm-load-box, .pnlm-lbar, .pnlm-lmsg { display: none !important; }
    .scene-bar { position: fixed; bottom: 0; inset-inline: 0; z-index: 20; height: 62px; padding: 0 14px; background: rgba(20,20,22,0.94); border-top: 1px solid rgba(255,255,255,0.12); display: flex; align-items: center; gap: 8px; overflow-x: auto; }
    .by-street-arrow { width: 58px; height: 58px; margin-left: -29px; margin-top: -29px; border-radius: 9999px; background: radial-gradient(circle, rgba(255,255,255,0.36) 0%, rgba(255,255,255,0.12) 70%, rgba(255,255,255,0) 100%); border: 2px solid rgba(255,255,255,0.92); color: #fff; display: flex; align-items: center; justify-content: center; cursor: pointer; transform: perspective(120px) rotateX(48deg); font-size: 20px; font-weight: 700; }
    .by-room-badge { min-width: 48px; height: 42px; margin-left: -24px; margin-top: -21px; padding: 0 12px; border-radius: 12px; background: rgba(20,20,22,0.92); border: 2px solid #ecb122; color: #fff; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; font-size: 12px; font-weight: 700; white-space: nowrap; }
    .by-hotspot-tip { position: absolute; bottom: 64px; left: 50%; transform: translateX(-50%); white-space: nowrap; background: rgba(20,20,22,0.94); border: 1px solid rgba(255,255,255,0.3); padding: 3px 8px; border-radius: 7px; font-size: 11px; }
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
      <button type="button" class="btn" id="back-btn" style="display:none">بازگشت به فضای قبلی</button>
      <button type="button" class="btn" id="restart-btn">درب ورودی</button>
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
  var backBtn = document.getElementById('back-btn');
  var restartBtn = document.getElementById('restart-btn');
  var autoBtn = document.getElementById('auto-tour-btn');
  var fsBtn = document.getElementById('fullscreen-btn');
  var panoEl = document.getElementById('panorama');

  var viewer = null;
  var manifest = null;
  var readyNodes = [];
  var currentNodeId = '';
  var historyStack = [];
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

  function extractNodes(m) {
    var list = [];
    if (Array.isArray(m.spaces)) {
      m.spaces.forEach(function (sp) {
        if (sp.existsInProperty === false) return;
        (sp.nodes || []).forEach(function (nd) {
          if (nd.panoramaPath) {
            list.push({
              nodeId: nd.id,
              spaceId: sp.id,
              spaceName: sp.name,
              nodeName: nd.name,
              panoramaPath: nd.panoramaPath,
              initialYaw: nd.initialYaw || 0,
              initialPitch: nd.initialPitch || 0,
              initialHfov: nd.initialHfov || 96,
              coverage: nd.coverage
            });
          }
        });
      });
    } else if (Array.isArray(m.scenes)) {
      m.scenes.forEach(function (sc) {
        if (sc.panoramaPath) {
          list.push({
            nodeId: sc.id,
            spaceId: sc.id,
            spaceName: sc.name,
            nodeName: 'نقطه ۱',
            panoramaPath: sc.panoramaPath,
            initialYaw: sc.initialYaw || 0,
            initialPitch: sc.initialPitch || 0,
            initialHfov: sc.initialHfov || 96,
            coverage: sc.coverage
          });
        }
      });
    }
    return list;
  }

  function renderNode(nodeId, yawOverride, pitchOverride, pushHistory) {
    var item = readyNodes.find(function (n) { return n.nodeId === nodeId; }) || readyNodes[0];
    if (!item) {
      if (noticeEl) {
        noticeEl.style.display = 'block';
        noticeEl.textContent = 'در این بسته هنوز پانورامای دوخته‌شده‌ای موجود نیست.';
      }
      return;
    }

    if (pushHistory && currentNodeId && currentNodeId !== item.nodeId) {
      var prevYaw = viewer && viewer.getYaw ? viewer.getYaw() : item.initialYaw;
      var prevPitch = viewer && viewer.getPitch ? viewer.getPitch() : item.initialPitch;
      historyStack.push({ nodeId: currentNodeId, yaw: prevYaw, pitch: prevPitch });
    }
    if (backBtn) backBtn.style.display = historyStack.length > 0 ? 'inline-block' : 'none';

    currentNodeId = item.nodeId;
    if (titleEl) titleEl.textContent = item.spaceName + ' — ' + item.nodeName;
    if (subEl) {
      var cov = item.coverage;
      subEl.textContent = cov && cov.isComplete360 ? '۳۶۰° کامل · ' + manifest.project.title : manifest.project.title;
    }

    var hotSpots = (manifest.hotspots || [])
      .filter(function (h) {
        return (h.sourceNodeId && h.sourceNodeId === item.nodeId) || (!h.sourceNodeId && h.sourceSceneId === item.spaceId);
      })
      .map(function (h) {
        var isGround = h.kind === 'ground_step' || h.kind === 'hall';
        return {
          pitch: h.pitch,
          yaw: h.yaw,
          type: 'custom',
          cssClass: isGround ? 'by-street-arrow' : 'by-room-badge',
          createTooltipFunc: function (div) {
            if (isGround) {
              div.textContent = '▲';
              var tip = document.createElement('span');
              tip.className = 'by-hotspot-tip';
              tip.textContent = h.label;
              div.appendChild(tip);
            } else {
              div.textContent = h.label;
            }
          },
          clickHandlerFunc: function () {
            var targetId = h.targetNodeId || (readyNodes.find(function (n) { return n.spaceId === h.targetSceneId; }) || {}).nodeId;
            if (!targetId) return;
            var curYaw = viewer && viewer.getYaw ? viewer.getYaw() : item.initialYaw;
            var nextYaw = isGround && h.preserveHeading !== false ? curYaw : h.targetYaw;
            renderNode(targetId, nextYaw, h.targetPitch, true);
          }
        };
      });

    if (viewer && viewer.destroy) { try { viewer.destroy(); } catch (e) {} }

    try {
      viewer = window.pannellum.viewer(panoEl, {
        type: 'equirectangular',
        panorama: item.panoramaPath,
        autoLoad: true,
        showControls: false,
        yaw: typeof yawOverride === 'number' ? yawOverride : item.initialYaw,
        pitch: typeof pitchOverride === 'number' ? pitchOverride : item.initialPitch,
        hfov: item.initialHfov || 96,
        hotSpots: hotSpots,
        autoRotate: autoTour ? -2.2 : 0
      });
    } catch (err) {
      if (noticeEl) {
        noticeEl.style.display = 'block';
        noticeEl.textContent = 'برای مشاهده آفلاین بدون محدودیت CORS مرورگر، پوشه استخراج‌شده را با سرور محلی باز کنید یا فایل ZIP را مجدداً وارد استودیو کنید.';
      }
    }

    if (sceneBar) {
      sceneBar.innerHTML = '';
      readyNodes.forEach(function (n, idx) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn ' + (n.nodeId === item.nodeId ? 'btn-gold' : '');
        b.textContent = (idx + 1) + '. ' + n.spaceName + ' (' + n.nodeName + ')';
        b.onclick = function () { renderNode(n.nodeId, n.initialYaw, n.initialPitch, true); };
        sceneBar.appendChild(b);
      });
    }
  }

  if (backBtn) {
    backBtn.onclick = function () {
      if (historyStack.length === 0) return;
      var last = historyStack.pop();
      renderNode(last.nodeId, last.yaw, last.pitch, false);
    };
  }

  if (restartBtn) {
    restartBtn.onclick = function () {
      if (!readyNodes[0]) return;
      historyStack = [];
      var entryId = manifest.entryNodeId || manifest.entrySceneId || readyNodes[0].nodeId;
      renderNode(entryId, undefined, undefined, false);
    };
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
      if (autoTour && readyNodes.length > 1) {
        autoTimer = setInterval(function () {
          var idx = readyNodes.findIndex(function (n) { return n.nodeId === currentNodeId; });
          var next = readyNodes[(idx + 1) % readyNodes.length];
          if (next) renderNode(next.nodeId, next.initialYaw, next.initialPitch, false);
        }, 8500);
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
    readyNodes = extractNodes(data);
    if (window.location.protocol === 'file:' && noticeEl) {
      noticeEl.style.display = 'block';
      noticeEl.textContent = 'توجه: مرورگرها دسترسی به تصاویر کنار HTML را در حالت file:// محدود می‌کنند. برای اجرای آفلاین، پوشه را با یک سرور محلی باز کنید یا فایل ZIP را مجدداً وارد استودیو کنید.';
    }
    var entryId = manifest.entryNodeId || manifest.entrySceneId || (readyNodes[0] && readyNodes[0].nodeId);
    renderNode(entryId, undefined, undefined, false);
  });
})();`;
}
