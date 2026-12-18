import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Eraser, RotateCcw, Shield, Undo2, X } from 'lucide-react';
import type { VisionCaptureNode, VisionSpace } from '../types';
import { visionDb } from '../storage/indexedDbStore';

export interface PrivacyRedactorModalProps {
  projectId: string;
  space: VisionSpace;
  node: VisionCaptureNode;
  onSaved: (nodeId: string, newKeys: { panoramaKey: string; lowResKey: string; thumbKey: string }) => void;
  onClose: () => void;
}

interface BlurRegion {
  xNorm: number;
  yNorm: number;
  radiusNorm: number;
}

function applyHeavyPixelBlurAt(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number
) {
  const x0 = Math.max(0, Math.floor(cx - radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const x1 = Math.min(width, Math.ceil(cx + radius));
  const y1 = Math.min(height, Math.ceil(cy + radius));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w <= 2 || h <= 2) return;

  // Deterministic circular mosaic + heavy box blur (guaranteed to work across every browser/headless GPU)
  const blockSize = Math.max(10, Math.round(radius * 0.28));
  const img = ctx.getImageData(x0, y0, w, h);
  const data = img.data;

  for (let by = 0; by < h; by += blockSize) {
    for (let bx = 0; bx < w; bx += blockSize) {
      const centerBx = bx + blockSize * 0.5;
      const centerBy = by + blockSize * 0.5;
      const dx = x0 + centerBx - cx;
      const dy = y0 + centerBy - cy;
      if (dx * dx + dy * dy > radius * radius) continue;

      let sr = 0;
      let sg = 0;
      let sb = 0;
      let cnt = 0;
      const yEnd = Math.min(h, by + blockSize);
      const xEnd = Math.min(w, bx + blockSize);

      for (let py = by; py < yEnd; py++) {
        for (let px = bx; px < xEnd; px++) {
          const idx = (py * w + px) * 4;
          sr += data[idx];
          sg += data[idx + 1];
          sb += data[idx + 2];
          cnt++;
        }
      }
      if (cnt === 0) continue;
      const mr = Math.round(sr / cnt);
      const mg = Math.round(sg / cnt);
      const mb = Math.round(sb / cnt);

      for (let py = by; py < yEnd; py++) {
        for (let px = bx; px < xEnd; px++) {
          const pdx = x0 + px - cx;
          const pdy = y0 + py - cy;
          if (pdx * pdx + pdy * pdy > radius * radius) continue;
          const idx = (py * w + px) * 4;
          data[idx] = mr;
          data[idx + 1] = mg;
          data[idx + 2] = mb;
        }
      }
    }
  }
  ctx.putImageData(img, x0, y0);
}

/**
 * HTML5 Canvas privacy protection tool:
 * Allows property owners to blur/redact faces, license plates, phone numbers,
 * personal photos, or documents before publishing or exporting ZIP packages.
 */
export function PrivacyRedactorModal({
  projectId,
  space,
  node,
  onSaved,
  onClose,
}: PrivacyRedactorModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseImageRef = useRef<HTMLImageElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [brushSize, setBrushSize] = useState<number>(38);
  const [strokes, setStrokes] = useState<BlurRegion[]>([]);
  const drawingRef = useRef(false);

  const redrawCanvas = useCallback((regions: BlurRegion[]) => {
    const canvas = canvasRef.current;
    const img = baseImageRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    for (const r of regions) {
      applyHeavyPixelBlurAt(
        ctx,
        canvas.width,
        canvas.height,
        r.xNorm * canvas.width,
        r.yNorm * canvas.height,
        r.radiusNorm * canvas.width
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let objUrl = '';
    const load = async () => {
      if (!node.panoramaBlobKey) {
        setLoading(false);
        return;
      }
      const asset = await visionDb.getBlobAsset(node.panoramaBlobKey);
      if (cancelled || !asset) {
        setLoading(false);
        return;
      }
      objUrl = URL.createObjectURL(asset.blob);
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        baseImageRef.current = img;
        const canvas = canvasRef.current;
        if (canvas) {
          // Keep editing canvas capped nicely while preserving full output aspect ratio 2:1
          canvas.width = Math.min(1600, img.naturalWidth || 1280);
          canvas.height = Math.round(canvas.width / 2);
          redrawCanvas([]);
        }
        setLoading(false);
      };
      img.onerror = () => {
        if (!cancelled) setLoading(false);
      };
      img.src = objUrl;
    };
    load();
    return () => {
      cancelled = true;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [node.panoramaBlobKey, redrawCanvas]);

  const addBrushAtEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const xNorm = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const yNorm = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const radiusNorm = brushSize / Math.max(400, rect.width);

    const nextRegion: BlurRegion = { xNorm, yNorm, radiusNorm };
    setStrokes((prev) => {
      const updated = [...prev, nextRegion];
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        applyHeavyPixelBlurAt(
          ctx,
          canvas.width,
          canvas.height,
          xNorm * canvas.width,
          yNorm * canvas.height,
          radiusNorm * canvas.width
        );
      }
      return updated;
    });
  };

  const handleUndo = () => {
    setStrokes((prev) => {
      const next = prev.slice(0, Math.max(0, prev.length - 4));
      redrawCanvas(next);
      return next;
    });
  };

  const handleReset = () => {
    setStrokes([]);
    redrawCanvas([]);
  };

  const handleSave = async () => {
    const img = baseImageRef.current;
    if (!img || saving) return;
    setSaving(true);
    try {
      // Apply the exact normalized regions onto full-resolution output canvas
      const fullW = img.naturalWidth || 1536;
      const fullH = img.naturalHeight || Math.round(fullW / 2);
      const outCanvas = document.createElement('canvas');
      outCanvas.width = fullW;
      outCanvas.height = fullH;
      const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
      if (!outCtx) throw new Error('خطا در ایجاد خروجی تصویر');

      outCtx.drawImage(img, 0, 0, fullW, fullH);
      for (const r of strokes) {
        applyHeavyPixelBlurAt(
          outCtx,
          fullW,
          fullH,
          r.xNorm * fullW,
          r.yNorm * fullH,
          r.radiusNorm * fullW
        );
      }

      const toBlobScaled = (targetW: number, quality: number): Promise<Blob> => {
        const c = targetW === fullW ? outCanvas : document.createElement('canvas');
        if (targetW !== fullW) {
          c.width = targetW;
          c.height = Math.round(targetW / 2);
          c.getContext('2d')?.drawImage(outCanvas, 0, 0, c.width, c.height);
        }
        return new Promise((resolve, reject) => {
          c.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('ذخیره تصویر ناموفق بود.'))),
            'image/jpeg',
            quality
          );
        });
      };

      const [panoBlob, lowResBlob, thumbBlob] = await Promise.all([
        toBlobScaled(fullW, 0.9),
        toBlobScaled(Math.min(768, fullW), 0.68),
        toBlobScaled(Math.min(512, fullW), 0.82),
      ]);

      const now = new Date().toISOString();
      const panoramaKey = `${projectId}:${space.id}:${node.id}:panorama`;
      const lowResKey = `${projectId}:${space.id}:${node.id}:panorama_preview`;
      const thumbKey = `${projectId}:${space.id}:${node.id}:thumbnail`;

      await Promise.all([
        visionDb.saveBlobAsset({
          key: panoramaKey,
          projectId,
          spaceId: space.id,
          nodeId: node.id,
          kind: 'panorama',
          mimeType: 'image/jpeg',
          sizeBytes: panoBlob.size,
          blob: panoBlob,
          createdAt: now,
        }),
        visionDb.saveBlobAsset({
          key: lowResKey,
          projectId,
          spaceId: space.id,
          nodeId: node.id,
          kind: 'panorama_preview',
          mimeType: 'image/jpeg',
          sizeBytes: lowResBlob.size,
          blob: lowResBlob,
          createdAt: now,
        }),
        visionDb.saveBlobAsset({
          key: thumbKey,
          projectId,
          spaceId: space.id,
          nodeId: node.id,
          kind: 'thumbnail',
          mimeType: 'image/jpeg',
          sizeBytes: thumbBlob.size,
          blob: thumbBlob,
          createdAt: now,
        }),
      ]);

      onSaved(node.id, { panoramaKey, lowResKey, thumbKey });
    } finally {
      setSaving(false);
    }
  };

  const content = (
    <div
      dir="rtl"
      data-testid="privacy-redactor-modal"
      className="fixed inset-0 z-[110] bg-[#141416]/95 backdrop-blur-md text-white flex flex-col"
    >
      <header className="px-4 py-3 bg-[#1B1B1F] border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-[#ECB122] text-[#141416] flex items-center justify-center shrink-0">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-white">
              محو کردن اطلاعات شخصی — {space.name} ({node.name})
            </h3>
            <p className="text-[11px] text-[#B8B8C2]">
              روی پلاک، چهره افراد، عکس‌های خانوادگی یا شماره‌های حساس بکشید تا پیش از انتشار کاملاً محو شوند.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="بستن ابزار محو"
          className="w-10 h-10 rounded-xl bg-[#24242B] text-white flex items-center justify-center"
        >
          <X className="w-5 h-5" />
        </button>
      </header>

      <div className="flex-1 overflow-auto p-4 flex items-center justify-center">
        {loading ? (
          <div className="text-xs font-bold text-[#B8B8C2]">در حال بارگذاری پانوراما روی بوم ویرایش...</div>
        ) : (
          <canvas
            ref={canvasRef}
            onPointerDown={(e) => {
              drawingRef.current = true;
              addBrushAtEvent(e);
            }}
            onPointerMove={(e) => {
              if (drawingRef.current) addBrushAtEvent(e);
            }}
            onPointerUp={() => {
              drawingRef.current = false;
            }}
            onPointerLeave={() => {
              drawingRef.current = false;
            }}
            className="max-w-full max-h-[68vh] rounded-2xl border border-white/20 shadow-2xl cursor-crosshair touch-none bg-[#1B1B1F]"
          />
        )}
      </div>

      <footer className="px-4 py-3 bg-[#1B1B1F] border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs text-[#D4D4DF] flex items-center gap-2">
            <Eraser className="w-4 h-4 text-[#ECB122]" />
            <span>اندازه قلم محو:</span>
            <input
              type="range"
              min={18}
              max={80}
              value={brushSize}
              onChange={(e) => setBrushSize(Number(e.target.value))}
              className="accent-[#ECB122]"
            />
          </label>
          <button
            type="button"
            onClick={handleUndo}
            disabled={strokes.length === 0}
            className="min-h-[40px] px-3 rounded-xl bg-[#24242B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <Undo2 className="w-4 h-4" />
            <span>برگشت</span>
          </button>
          <button
            type="button"
            onClick={handleReset}
            disabled={strokes.length === 0}
            className="min-h-[40px] px-3 rounded-xl bg-[#24242B] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            <RotateCcw className="w-4 h-4" />
            <span>پاک کردن ویرایش‌ها</span>
          </button>
        </div>

        <button
          type="button"
          onClick={handleSave}
          disabled={saving || strokes.length === 0}
          className="min-h-[44px] px-5 rounded-xl bg-[#ECB122] hover:bg-[#DFA314] disabled:opacity-45 text-[#141416] text-xs sm:text-sm font-extrabold inline-flex items-center gap-2"
        >
          <Check className="w-4 h-4" />
          <span>{saving ? 'در حال ذخیره دائمی...' : `ذخیره تصویر محوشده (${strokes.length})`}</span>
        </button>
      </footer>
    </div>
  );

  if (typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
}
