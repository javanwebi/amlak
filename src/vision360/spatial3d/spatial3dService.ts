import { api } from '../../api/client';
import type { Spatial3DMeta, TourEngineKind } from '../../tour360/types';

export interface Spatial3DStatusResponse {
  available: boolean;
  configured: boolean;
  engine: TourEngineKind;
  message: string;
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
      message:
        'موتور بازسازی سه‌بعدی (Spatial 3D / Gaussian Splatting) برای این پروژه فعال نیست؛ تور هوشمند کروی فعال است.',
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
      spatial3d:
        res.modelUrl || res.previewImageUrl
          ? {
              enabled: Boolean(res.available),
              status: validStatus,
              endpointConfigured: Boolean(res.endpointConfigured),
              modelUrl: res.modelUrl,
              assetUrl: res.modelUrl,
              previewImageUrl: res.previewImageUrl,
              format: res.format,
              message: res.note,
            }
          : undefined,
    };
  } catch {
    return {
      available: false,
      configured: false,
      engine: 'smart_panorama',
      message:
        'سرویس پردازش سه‌بعدی GPU پیکربندی نشده یا در دسترس نیست؛ نمایشگر تور ۳۶۰° هوشمند به‌صورت کامل فعال است.',
    };
  }
}
