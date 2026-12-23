import { api } from '../../api/client';
import type { Spatial3DMeta, TourEngineKind } from '../../tour360/types';

export interface Spatial3DPipelineStage {
  id: 'multi_view_capture' | 'colmap_sfm' | 'gaussian_splatting' | 'webgl_delivery';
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
  engineName: 'COLMAP + 3D Gaussian Splatting (Independent GPU Engine)',
  minimumRecommendedFramesPerRoom: 45,
  minimumParallaxBaselineMeters: 0.35,
  outputFormats: ['splat', 'ply', 'glb'],
  stages: [
    {
      id: 'multi_view_capture',
      titleFa: '۱. برداشت چندزاویه‌ای با اختلاف منظر (Parallax)',
      runtimeLocation: 'browser_client',
      tools: ['MediaDevices Video Stream', 'Calibrated Intrinsics (K, k1, k2)'],
      descriptionFa:
        'ثبت حداقل ۴۵ فریم هم‌پوشان با حرکت آرام در محیط (نقطه عکاسی یک‌جا برای سه‌بعدی واقعی کافی نیست).',
    },
    {
      id: 'colmap_sfm',
      titleFa: '۲. بازسازی هندسی دوربین‌ها و ابر نقاط (COLMAP SfM)',
      runtimeLocation: 'external_gpu_worker',
      tools: ['colmap feature_extractor', 'colmap exhaustive_matcher', 'colmap mapper', 'colmap image_undistorter'],
      descriptionFa:
        'محاسبه دقیق ماتریس دوربین‌ها (Extrinsics/Intrinsics) و تولید ابر نقاط تنک سه‌بعدی با هم‌ترازی متریک.',
    },
    {
      id: 'gaussian_splatting',
      titleFa: '۳. آموزش صحنه سه‌بعدی 3D Gaussian Splatting',
      runtimeLocation: 'external_gpu_worker',
      tools: ['CUDA GPU (RTX 3090 / A10G / T4)', 'gsplat / OpenSplat', 'Splat Compressor'],
      descriptionFa:
        'بهینه‌سازی میلیون‌ها بیضی‌گون سه‌بعدی بر پایه خروجی COLMAP و فشرده‌سازی به فرمت .splat یا .glb.',
    },
    {
      id: 'webgl_delivery',
      titleFa: '۴. نمایش تعاملی ۶-درجه-آزادی در مرورگر',
      runtimeLocation: 'cdn_webgl',
      tools: ['Three.js WebGL2 / Splat Shader'],
      descriptionFa:
        'بارگذاری پیش‌رونده فایل .splat یا .glb فقط پس از تکمیل واقعی مدل روی GPU (هرگز مدل جعلی از عکس دوبعدی ساخته نمی‌شود).',
    },
  ],
  limitations: {
    vercelServerlessFa:
      'توابع Serverless روی Vercel فاقد GPU و CUDA هستند و محدودیت حافظه (~1GB) و زمان اجرا (~10 تا 60 ثانیه) دارند؛ بنابراین اجرای COLMAP و آموزش Gaussian Splatting روی Vercel ممکن نیست.',
    smartphoneCpuFa:
      'گوشی معمولی فاقد قدرت محاسباتی و حافظه VRAM کافی برای بازسازی هم‌زمان SfM + 3DGS است و اجرای آن روی گوشی مرورگر را متوقف می‌کند؛ در گوشی تور کروی ۳۶۰° واقعی با دوخت درون‌مرورگری اجرا می‌شود.',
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
        'موتور بازسازی سه‌بعدی واقعی (COLMAP + 3D Gaussian Splatting) نیازمند سرور GPU مجزا است و روی Vercel یا گوشی عادی اجرا نمی‌شود؛ تور کروی ۳۶۰° فعال است.',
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
        'سرویس GPU خارجی (COLMAP + Gaussian Splatting) پیکربندی نشده یا در دسترس نیست؛ نمایشگر کروی ۳۶۰° به‌صورت کامل فعال است.',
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

