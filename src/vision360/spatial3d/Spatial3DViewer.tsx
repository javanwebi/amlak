import { useEffect, useRef, useState } from 'react';
import { Box, Info, Loader2, RotateCcw } from 'lucide-react';
import { fetchSpatial3DStatus, type Spatial3DStatusResponse } from './spatial3dService';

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
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Spatial3DStatusResponse | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const resetViewRef = useRef<(() => void) | null>(null);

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

  // Mount Three.js WebGL scene ONLY when an external Spatial 3D reconstruction artifact is genuinely available
  useEffect(() => {
    const modelUrl = status?.spatial3d?.modelUrl;
    const host = hostRef.current;
    if (!status?.available || !modelUrl || !host) return;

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
        controls.enableDamping = true;
        controls.dampingFactor = 0.08;
        controls.target.set(0, 0.8, 0);

        const hemi = new THREE.HemisphereLight(0xfff5e4, 0x1b1b1f, 1.3);
        scene.add(hemi);
        const dir = new THREE.DirectionalLight(0xffffff, 1.6);
        dir.position.set(5, 8, 5);
        scene.add(dir);

        let needsRender = true;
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
            const box = new THREE.Box3().setFromObject(root);
            const center = box.getCenter(new THREE.Vector3());
            root.position.sub(center);
            scene.add(root);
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
          controls.dispose();
          scene.traverse((obj) => {
            const mesh = obj as {
              geometry?: { dispose?: () => void };
              material?:
                | { dispose?: () => void }
                | Array<{ dispose?: () => void }>;
            };
            mesh.geometry?.dispose?.();
            if (Array.isArray(mesh.material)) {
              mesh.material.forEach((m) => m?.dispose?.());
            } else {
              mesh.material?.dispose?.();
            }
          });
          renderer.dispose();
          if (renderer.domElement.parentNode === host) {
            host.removeChild(renderer.domElement);
          }
          resetViewRef.current = null;
        };
      } catch {
        if (!disposed) {
          setModelError('خطا در راه‌اندازی نمایشگر WebGL سه‌بعدی.');
        }
      }
    };

    initThree();
    return () => {
      disposed = true;
      cleanupThree?.();
    };
  }, [status]);

  if (loading) {
    return (
      <div
        dir="rtl"
        className="w-full h-full min-h-[320px] bg-[#141416] text-white flex flex-col items-center justify-center gap-3 p-6 text-center"
      >
        <Loader2 className="w-7 h-7 text-[#ECB122] animate-spin" />
        <p className="text-xs sm:text-sm font-bold text-[#D4D4DF]">
          در حال بررسی وضعیت موتور بازسازی سه‌بعدی (Spatial 3D)...
        </p>
      </div>
    );
  }

  if (!status?.available || !status.spatial3d?.modelUrl || modelError) {
    return (
      <div
        dir="rtl"
        data-testid="spatial3d-unavailable"
        className="w-full h-full min-h-[320px] bg-[#141416] text-white flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <div className="w-14 h-14 rounded-2xl bg-[#1B1B1F] border border-[#ECB122]/35 flex items-center justify-center">
          <Box className="w-7 h-7 text-[#ECB122]" />
        </div>
        <div className="max-w-md space-y-2">
          <h3 className="text-sm sm:text-base font-extrabold text-white">
            مدل سه‌بعدی واقعی (Spatial 3D) برای {propertyTitle || 'این ملک'} آماده نیست
          </h3>
          <p className="text-xs text-[#B8B8C2] leading-6">
            {modelError || status?.message}
          </p>
          <div className="rounded-xl bg-[#1B1B1F] border border-white/10 p-3 text-[11px] text-[#D4D4DF] inline-flex items-start gap-2 text-right">
            <Info className="w-4 h-4 text-[#ECB122] shrink-0 mt-0.5" />
            <span>
              برای حفظ دقت مهندسی، از تصاویر دو‌بعدی مدل سه‌بعدی نمایشی جعلی ساخته نمی‌شود؛ تور هوشمند کروی (Smart Panorama) بدون افت کیفیت قابل مشاهده است.
            </span>
          </div>
        </div>
        {onFallbackPanorama && (
          <button
            type="button"
            onClick={onFallbackPanorama}
            className="min-h-[44px] px-5 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] text-[#141416] text-xs font-extrabold"
          >
            بازگشت به تور کروی ۳۶۰°
          </button>
        )}
      </div>
    );
  }

  return (
    <div dir="rtl" data-testid="spatial3d-canvas" className="relative w-full h-full min-h-[340px] bg-[#141416]">
      <div ref={hostRef} className="w-full h-full" />
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
        <span className="px-3 py-1.5 rounded-xl bg-[#1B1B1F]/90 border border-[#ECB122]/40 text-xs font-bold text-white">
          Spatial 3D ({(status.spatial3d.format || 'glb').toUpperCase()})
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
