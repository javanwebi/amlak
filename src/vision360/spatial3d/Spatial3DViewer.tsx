import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AlertTriangle, Box, Eye, Loader2, RotateCcw, Upload } from 'lucide-react';
import {
  fetchSpatial3DStatus,
  type Spatial3DStatusResponse,
} from './spatial3dService';
import { GaussianSplatViewer } from './GaussianSplatViewer';
import type { SpatialManifest } from './splatParser';

interface RemotePointCloudManifest {
  version: 1;
  engine: 'client-multiview-sparse-point-cloud';
  coordinateScale: 'relative';
  layout?: 'registered-relative' | 'partial-registration' | 'separate-previews';
  pointCount: number;
  rooms: Array<{ id: string; name: string; center: [number, number, number]; pointCount: number }>;
  doors: Array<{ id: string; sourceId: string; targetId: string; label: string; connected: boolean }>;
  limitations?: string[];
}

export interface Spatial3DViewerProps {
  propertyId?: string;
  propertyTitle?: string;
  onFallbackPanorama?: () => void;
}

function detectSoftwareGl(gl: WebGLRenderingContext | WebGL2RenderingContext | null): boolean {
  if (!gl) return true;
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return false;
    const renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
    return /SwiftShader|llvmpipe|Software Rasterizer/i.test(renderer);
  } catch {
    return false;
  }
}

export function Spatial3DViewer({
  propertyId,
  propertyTitle,
  onFallbackPanorama,
}: Spatial3DViewerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const splatInputRef = useRef<HTMLInputElement | null>(null);
  const manifestInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Spatial3DStatusResponse | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);
  const focusRoomRef = useRef<((roomId: string) => void) | null>(null);
  const modelCenterRef = useRef<[number, number, number]>([0, 0, 0]);
  const [remoteManifest, setRemoteManifest] = useState<RemotePointCloudManifest | null>(null);
  const [selectedRoomId, setSelectedRoomId] = useState('');
  const selectedRoomIdRef = useRef('');

  // Local inspection support for GPU-generated .splat / .ply + spatial_manifest.json outputs
  const [localModelBuffer, setLocalModelBuffer] = useState<ArrayBuffer | null>(null);
  const [localModelFormat, setLocalModelFormat] = useState<'splat' | 'ply'>('splat');
  const [localManifest, setLocalManifest] = useState<SpatialManifest | null>(null);
  const [localFileName, setLocalFileName] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setModelError(null);
    fetchSpatial3DStatus(propertyId)
      .then((res) => {
        if (!cancelled) setStatus(res);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [propertyId]);

  useEffect(() => {
    let cancelled = false;
    const url = status?.spatial3d?.manifestUrl;
    if (!url) {
      setRemoteManifest(null);
      setSelectedRoomId('');
      return;
    }
    void fetch(url, { credentials: 'include' })
      .then((response) => {
        if (!response.ok) throw new Error('Spatial manifest unavailable');
        return response.json() as Promise<RemotePointCloudManifest>;
      })
      .then((manifest) => {
        if (cancelled || manifest?.version !== 1 || manifest.engine !== 'client-multiview-sparse-point-cloud' || !Array.isArray(manifest.rooms) || !Array.isArray(manifest.doors)) return;
        setRemoteManifest(manifest);
        setSelectedRoomId(manifest.rooms[0]?.id || '');
      })
      .catch(() => {
        if (!cancelled) setRemoteManifest(null);
      });
    return () => { cancelled = true; };
  }, [status?.spatial3d?.manifestUrl]);

  const remoteFormat = status?.spatial3d?.format;
  const hasRemoteGaussian = Boolean(
    status?.available &&
      status.spatial3d?.status === 'ready' &&
      status.spatial3d?.modelUrl &&
      (remoteFormat === 'splat' ||
        remoteFormat === 'ply' ||
        status.spatial3d.modelUrl.endsWith('.splat') ||
        status.spatial3d.modelUrl.endsWith('.ply'))
  );
  const hasRemoteGltf = Boolean(
    status?.available &&
      status.spatial3d?.status === 'ready' &&
      status.spatial3d?.modelUrl &&
      remoteFormat === 'glb'
  );

  // Legacy GLB fallback path ONLY when remote format is explicitly 'glb'
  useEffect(() => {
    if (!hasRemoteGltf || localModelBuffer) return;
    const modelUrl = status?.spatial3d?.modelUrl;
    const host = hostRef.current;
    if (!modelUrl || !host) return;

    let disposed = false;
    let rafId = 0;
    let cleanupThree: (() => void) | null = null;

    const initThree = async () => {
      try {
        const [THREE, { OrbitControls }, { GLTFLoader }] = await Promise.all([
          import('three'),
          import('three/examples/jsm/controls/OrbitControls.js'),
          import('three/examples/jsm/loaders/GLTFLoader.js'),
        ]);
        if (disposed || !hostRef.current) return;

        const renderer = new THREE.WebGLRenderer({
          antialias: true,
          powerPreference: 'high-performance',
        });
        const gl = renderer.getContext();
        const isSoftwareGl = detectSoftwareGl(gl);
        renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(host.clientWidth || 640, host.clientHeight || 420);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1;
        host.innerHTML = '';
        host.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        scene.background = new THREE.Color('#141416');

        const camera = new THREE.PerspectiveCamera(
          52,
          (host.clientWidth || 640) / Math.max(1, host.clientHeight || 420),
          0.05,
          250
        );
        camera.position.set(3.2, 2.2, 3.6);

        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = !isSoftwareGl;
        controls.dampingFactor = 0.08;
        controls.target.set(0, 0.8, 0);

        scene.add(new THREE.HemisphereLight(0xfff5e4, 0x1b1b1f, 1.3));
        const dir = new THREE.DirectionalLight(0xffffff, 1.6);
        dir.position.set(5, 8, 5);
        scene.add(dir);

        let needsRender = true;
        let handleDoorClick: ((event: MouseEvent) => void) | null = null;
        const requestRender = () => {
          needsRender = true;
        };
        controls.addEventListener('change', requestRender);

        resetViewRef.current = () => {
          camera.position.set(3.2, 2.2, 3.6);
          controls.target.set(0, 0.8, 0);
          controls.update();
          requestRender();
        };

        const loader = new GLTFLoader();
        loader.load(
          modelUrl,
          (gltf) => {
            if (disposed) return;
            const root = gltf.scene;
            root.traverse((object) => {
              if (object instanceof THREE.Points) {
                const materials = Array.isArray(object.material) ? object.material : [object.material];
                for (const material of materials) {
                  if (material instanceof THREE.PointsMaterial) {
                    material.size = object.userData?.isDoorway ? 0.12 : 0.035;
                    material.sizeAttenuation = true;
                  }
                }
              }
            });
            const box = new THREE.Box3().setFromObject(root);
            const center = box.getCenter(new THREE.Vector3());
            modelCenterRef.current = [center.x, center.y, center.z];
            root.position.sub(center);
            scene.add(root);
            focusRoomRef.current = (roomId: string) => {
              const room = remoteManifest?.rooms.find((item) => item.id === roomId);
              if (!room) return;
              const target = new THREE.Vector3(
                room.center[0] - center.x,
                room.center[1] - center.y,
                room.center[2] - center.z
              );
              controls.target.copy(target);
              camera.position.set(target.x + 2.2, target.y + 1.5, target.z + 2.2);
              controls.update();
              focusRoomRef.current?.(selectedRoomIdRef.current);
            const raycaster = new THREE.Raycaster();
            raycaster.params.Points = { threshold: 0.18 };
            const pointer = new THREE.Vector2();
            handleDoorClick = (event: MouseEvent) => {
              const rect = renderer.domElement.getBoundingClientRect();
              pointer.x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
              pointer.y = -(((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
              raycaster.setFromCamera(pointer, camera);
              const doorway = raycaster.intersectObject(root, true).find((hit) => hit.object.userData?.isDoorway);
              const targetId = doorway?.object.userData?.targetId;
              if (typeof targetId === 'string') {
                setSelectedRoomId(targetId);
                focusRoomRef.current?.(targetId);
              }
            };
            renderer.domElement.addEventListener('click', handleDoorClick);
            requestRender();
            };
            requestRender();
          },
          undefined,
          () => {
            if (!disposed) {
              setModelError('فایل مدل سه‌بعدی در این آدرس قابل بارگذاری نبود.');
            }
          }
        );

        const resizeObserver = new ResizeObserver(() => {
          if (!hostRef.current) return;
          const w = Math.max(1, hostRef.current.clientWidth);
          const h = Math.max(1, hostRef.current.clientHeight);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          requestRender();
        });
        resizeObserver.observe(host);

        const tick = () => {
          if (disposed) return;
          if (controls.update() || needsRender) {
            renderer.render(scene, camera);
            needsRender = false;
          }
          rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);

        cleanupThree = () => {
          window.cancelAnimationFrame(rafId);
          resizeObserver.disconnect();
          controls.removeEventListener('change', requestRender);
          if (handleDoorClick) renderer.domElement.removeEventListener('click', handleDoorClick);
          controls.dispose();
          scene.traverse((obj) => {
            const mesh = obj as {
              geometry?: { dispose?: () => void };
              material?: { dispose?: () => void } | Array<{ dispose?: () => void }>;
            };
            mesh.geometry?.dispose?.();
            if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m?.dispose?.());
            else mesh.material?.dispose?.();
          });
          renderer.dispose();
          if (renderer.domElement.parentNode === host) host.removeChild(renderer.domElement);
          resetViewRef.current = null;
          focusRoomRef.current = null;
        };
      } catch {
        if (!disposed) setModelError('خطا در راه‌اندازی نمایشگر WebGL سه‌بعدی.');
      }
    };

    initThree();
    return () => {
      disposed = true;
      cleanupThree?.();
    };
  }, [hasRemoteGltf, localModelBuffer, status, remoteManifest]);

  const handleLocalSplatUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const fmt: 'splat' | 'ply' = file.name.toLowerCase().endsWith('.ply') ? 'ply' : 'splat';
      setLocalModelFormat(fmt);
      setLocalFileName(file.name);
      setLocalModelBuffer(buf);
      setModelError(null);
    } catch {
      setModelError('خواندن فایل سه‌بعدی انتخاب‌شده ناموفق بود.');
    }
  };

  const handleLocalManifestUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as SpatialManifest;
      if (!Array.isArray(parsed.nodes)) throw new Error('Invalid spatial_manifest.json');
      setLocalManifest(parsed);
    } catch {
      setModelError('فایل spatial_manifest.json معتبر نیست.');
    }
  };

  useEffect(() => {
    selectedRoomIdRef.current = selectedRoomId;
    if (selectedRoomId) focusRoomRef.current?.(selectedRoomId);
  }, [selectedRoomId, remoteManifest]);

  if (localModelBuffer) {
    return (
      <div className="relative w-full h-full min-h-[380px]">
        <GaussianSplatViewer
          localModelBuffer={localModelBuffer}
          localModelFormat={localModelFormat}
          localManifest={localManifest}
          propertyTitle={localFileName || propertyTitle}
          onFallbackPanorama={onFallbackPanorama}
        />
        <input
          ref={manifestInputRef}
          type="file"
          accept=".json"
          data-testid="spatial-local-manifest-input"
          className="hidden"
          onChange={handleLocalManifestUpload}
        />
        <button
          type="button"
          onClick={() => manifestInputRef.current?.click()}
          className="absolute bottom-14 left-3 sm:bottom-auto sm:top-20 sm:left-3 z-20 min-h-[36px] px-2.5 rounded-lg bg-[#1B1B1F]/92 border border-white/15 text-[11px] font-bold text-[#D4D4DF]"
        >
          {localManifest ? 'مسیر اتاق‌ها متصل است ✓' : '+ بارگذاری spatial_manifest.json'}
        </button>
      </div>
    );
  }

  if (hasRemoteGaussian && status?.spatial3d?.modelUrl) {
    return (
      <GaussianSplatViewer
        modelUrl={status.spatial3d.modelUrl}
        manifestUrl={status.spatial3d.manifestUrl}
        propertyTitle={propertyTitle}
        onFallbackPanorama={onFallbackPanorama}
      />
    );
  }

  if (loading) {
    return (
      <div
        dir="rtl"
        className="w-full h-full min-h-[340px] bg-[#141416] text-white flex flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <Loader2 className="w-7 h-7 text-[#ECB122] animate-spin" />
        <p className="text-xs sm:text-sm font-bold text-[#D4D4DF]">
          در حال بارگذاری مدل فضایی سه‌بعدی و نقشه اتاق‌ها...
        </p>
      </div>
    );
  }

  if (!hasRemoteGltf || modelError) {
    return (
      <div
        dir="rtl"
        data-testid="spatial3d-unavailable"
        className="w-full h-full min-h-[360px] bg-[#141416] text-white flex flex-col items-center justify-center gap-4 p-5 text-center overflow-y-auto"
      >
        <div className="w-14 h-14 rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/40 flex items-center justify-center shrink-0">
          <Box className="w-7 h-7 text-[#ECB122]" />
        </div>
        <div className="max-w-lg space-y-2.5">
          <h3 className="text-sm sm:text-base font-extrabold text-white">
            مدل فضایی سه‌بعدی برای «{propertyTitle || 'این ملک'}» هنوز آماده نشده است
          </h3>
          <p className="text-xs text-[#C4C4CE] leading-6">
            {modelError || status?.message}
          </p>

          <div className="rounded-xl bg-[#1B1B1F] border border-[#ECB122]/30 p-3 text-[11px] text-[#D4D4DF] text-right space-y-1.5">
            <div className="font-bold text-[#ECB122] flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>بازسازی سبک بدون GPU پولی</span>
            </div>
            <p className="leading-5 text-[#B8B8C2]">
              عکس‌های واضح با تطبیق چندنمایی در مرورگر به ابرنقاط سه‌بعدی سبک تبدیل می‌شوند؛ بدون سرور CUDA و بدون GPU پولی. مقیاس و جای‌گذاری اتاق‌ها نسبی است و خروجی فعلی مش متراکم یا اندازه‌گیری متریک نیست.
            </p>
          </div>
        </div>

        <input
          ref={splatInputRef}
          type="file"
          accept=".splat,.ply"
          data-testid="spatial-local-file-input"
          className="hidden"
          onChange={handleLocalSplatUpload}
        />

        <div className="flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => splatInputRef.current?.click()}
            className="min-h-[44px] px-4 rounded-xl bg-[#24242B] hover:bg-[#32323B] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-2"
          >
            <Upload className="w-4 h-4 text-[#ECB122]" />
            <span>باز کردن خروجی .splat / .ply از پردازشگر</span>
          </button>

          {onFallbackPanorama && (
            <button
              type="button"
              onClick={onFallbackPanorama}
              className="min-h-[44px] px-5 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs font-extrabold inline-flex items-center gap-2"
            >
              <Eye className="w-4 h-4" />
              <span>مشاهده حالت جایگزین (پانوراما ۳۶۰°)</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div dir="rtl" data-testid="spatial3d-canvas" className="relative w-full h-full min-h-[340px] bg-[#141416]">
      <div ref={hostRef} className="w-full h-full" />
      {remoteManifest && remoteManifest.rooms.length > 0 && (
        <div className="absolute bottom-3 inset-x-3 z-20 rounded-2xl bg-[#1B1B1F]/94 border border-white/15 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-white">فضاهای بازسازی‌شده</span>
            <span className="text-[10px] text-[#C4C4CE]">{remoteManifest.pointCount.toLocaleString('fa-IR')} نقطه · مقیاس نسبی</span>
          </div>
          <div className="text-[10px] text-[#F5B58D]">با یک انگشت بچرخانید و با دو انگشت جابه‌جا یا بزرگ‌نمایی کنید؛ نام فضا را برای تمرکز انتخاب کنید.</div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {remoteManifest.rooms.map((room) => (
              <button
                key={room.id}
                type="button"
                onClick={() => setSelectedRoomId(room.id)}
                className={`shrink-0 min-h-[38px] px-3 rounded-xl border text-[11px] font-bold ${selectedRoomId === room.id ? 'bg-[#E56B1E] border-[#E56B1E] text-white' : 'bg-white/5 border-white/15 text-[#E4E4E7]'}`}
              >
                {room.name}
              </button>
            ))}
          </div>
          {remoteManifest.layout!=='registered-relative'&&remoteManifest.rooms.length>1&&<p className="mt-2 text-[10px] leading-5 text-amber-200">فضاهای بدون تطبیق هندسی، مستقل نمایش داده می‌شوند؛ فاصله بین آن‌ها اندازه‌گیری نشده است.</p>}
          {remoteManifest.layout&&remoteManifest.doors.some(door=>door.connected) && (
            <div className="flex gap-2 overflow-x-auto">
              {remoteManifest.doors.filter((door) => door.connected).map((door) => (
                <button
                  key={door.id}
                  type="button"
                  onClick={() => setSelectedRoomId(door.targetId)}
                  className="shrink-0 min-h-[34px] px-3 rounded-lg bg-[#E56B1E]/15 border border-[#E56B1E]/35 text-[10px] font-bold text-[#FFD7BD]"
                >
                  ورود به {door.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
        <span className="px-3 py-1.5 rounded-xl bg-[#1B1B1F]/90 border border-[#ECB122]/40 text-xs font-bold text-white">
          تور سه‌بعدی ابرنقاط ({(status?.spatial3d?.format || 'glb').toUpperCase()})
        </span>
        <button
          type="button"
          onClick={() => resetViewRef.current?.()}
          aria-label="بازنشانی زاویه مدل سه‌بعدی"
          className="w-9 h-9 rounded-xl bg-[#1B1B1F]/90 border border-white/15 text-white flex items-center justify-center"
        >
          <RotateCcw className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
