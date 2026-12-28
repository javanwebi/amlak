import { api } from '../../api/client';
import type { Spatial3DMeta, TourEngineKind } from '../../tour360/types';

export interface Spatial3DPipelineStage {
  id: 'multi_view_capture' | 'local_feature_matching' | 'local_point_cloud' | 'webgl_delivery';
  titleFa: string;
  runtimeLocation: 'browser_client' | 'external_gpu_worker' | 'cdn_webgl';
  tools: string[];
  descriptionFa: string;
}

export interface Spatial3DPipelineArchitecture {
  engineName: string;
  minimumRecommendedFramesPerRoom: number;
  minimumParallaxBaselineMeters: number;
  outputFormats: Array<'splat' | 'ply' | 'glb'>;
  stages: Spatial3DPipelineStage[];
  limitations: {
    vercelServerlessFa: string;
    smartphoneCpuFa: string;
  };
}

export const SPATIAL_3D_PIPELINE_ARCHITECTURE: Spatial3DPipelineArchitecture = {
  engineName: 'BamYazd Browser Multi-view Point Cloud',
  minimumRecommendedFramesPerRoom: 12,
  minimumParallaxBaselineMeters: 0.1,
  outputFormats: ['glb'],
  stages: [
    {
      id: 'multi_view_capture',
      titleFa: '۱. ثبت خودکار عکس‌های واضح با هم‌پوشانی',
      runtimeLocation: 'browser_client',
      tools: ['MediaDevices', 'DeviceOrientation', 'Sharpness + Stability CV'],
      descriptionFa: 'دوربین گوشی پس از تشخیص وضوح، ثبات و زاویه مناسب عکس را خودکار ذخیره می‌کند.',
    },
    {
      id: 'local_feature_matching',
      titleFa: '۲. تطبیق ویژگی‌ها و تخمین اختلاف منظر',
      runtimeLocation: 'browser_client',
      tools: ['Local CV Feature Matching', 'Camera Pose', 'Web Worker'],
      descriptionFa: 'ویژگی‌های مشترک تصاویر در مرورگر تطبیق داده می‌شوند؛ فریم‌های نامطمئن از بازسازی کنار گذاشته می‌شوند.',
    },
    {
      id: 'local_point_cloud',
      titleFa: '۳. ساخت ابرنقاط چنداتاقه و اتصال درگاه‌ها',
      runtimeLocation: 'browser_client',
      tools: ['Relative Triangulation', 'GLB Export', 'Doorway Graph'],
      descriptionFa: 'ابرنقاط هر اتاق به مدل GLB سبک تبدیل می‌شود و گراف درگاه‌ها برای جابه‌جایی بین اتاق‌ها ذخیره می‌شود.',
    },
    {
      id: 'webgl_delivery',
      titleFa: '۴. نمایش سه‌بعدی سبک در مرورگر',
      runtimeLocation: 'cdn_webgl',
      tools: ['Three.js GLTFLoader', 'WebGL2', 'OrbitControls'],
      descriptionFa: 'مدل GLB و مانیفست اتاق‌ها از فضای ذخیره‌سازی موجود بارگذاری می‌شوند؛ بدون سرور GPU پولی.',
    },
  ],
  limitations: {
    vercelServerlessFa: 'بازسازی ابرنقاط در خود مرورگر انجام می‌شود و برای خروجی فعلی به پردازشگر سرور یا GPU پولی وابسته نیست.',
    smartphoneCpuFa: 'خروجی فعلی ابرنقاط تنک با مختصات و مقیاس نسبی است؛ مش متراکم، اندازه‌گیری متریک و کیفیت Matterport در این موتور ارائه نمی‌شود.',
  },
};

export interface Spatial3DStatusResponse {
  available: boolean;
  configured: boolean;
  engine: TourEngineKind;
  message: string;
  architecture?: Spatial3DPipelineArchitecture;
  spatial3d?: Spatial3DMeta;
}

export async function fetchSpatial3DStatus(
  propertyId?: string
): Promise<Spatial3DStatusResponse> {
  if (!propertyId || propertyId === 'draft-guest') {
    return {
      available: false,
      configured: false,
      engine: 'smart_panorama',
      architecture: SPATIAL_3D_PIPELINE_ARCHITECTURE,
      message:
        'مدل ابرنقاط سه‌بعدی این ملک هنوز ساخته و ذخیره نشده است؛ برداشت عکس و بازسازی محلی را از استودیوی ثبت اجرا کنید.',
    };
  }
  try {
    const res = await api.getSpatial3DStatus(propertyId);
    const validStatus: Spatial3DMeta['status'] =
      res.status === 'ready' ||
      res.status === 'queued' ||
      res.status === 'processing' ||
      res.status === 'error'
        ? res.status
        : 'unavailable';
    return {
      available: Boolean(res.available),
      configured: Boolean(res.endpointConfigured),
      engine: res.engine || 'spatial_3d',
      message: res.note,
      architecture: SPATIAL_3D_PIPELINE_ARCHITECTURE,
      spatial3d:
        res.modelUrl || res.previewImageUrl || res.manifestUrl
          ? {
              enabled: Boolean(res.available || res.modelUrl),
              status: validStatus,
              endpointConfigured: Boolean(res.endpointConfigured),
              jobId: res.jobId,
              modelUrl: res.modelUrl,
              manifestUrl: res.manifestUrl,
              assetUrl: res.modelUrl,
              previewImageUrl: res.previewImageUrl,
              format: res.format,
              registeredImages: res.registeredImages,
              sparsePointsCount: res.sparsePointsCount,
              message: res.note,
            }
          : undefined,
    };
  } catch {
    return {
      available: false,
      configured: false,
      engine: 'smart_panorama',
      architecture: SPATIAL_3D_PIPELINE_ARCHITECTURE,
      message:
        'مدل فضایی سه‌بعدی هنوز در سرور ذخیره نشده است؛ تور تصویری فعلی حفظ شده و می‌توانید بازسازی محلی را دوباره اجرا کنید.',
    };
  }
}

export async function fetchSpatialManifest(manifestUrl: string): Promise<import('./splatParser').SpatialManifest | null> {
  try {
    const resp = await fetch(manifestUrl, { credentials: 'include' });
    if (!resp.ok) return null;
    const data = await resp.json();
    if (!data || !Array.isArray(data.nodes)) return null;
    return data;
  } catch {
    return null;
  }
}

