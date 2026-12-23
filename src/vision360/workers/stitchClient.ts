import type {
  CoverageReport,
  StitchDiagnostics,
  StitchProgressEvent,
  VisionFrameRecord,
} from '../types';
import type { RefinedFramePose } from '../cv/sphericalStitcher';
import type {
  StitchWorkerInputFrame,
  StitchWorkerMessage,
  StitchWorkerRequest,
} from './stitchWorker';

export interface StitchJobResult {
  panoramaBlob: Blob;
  lowResPanoramaBlob: Blob;
  thumbnailBlob: Blob;
  refinedFrames: RefinedFramePose[];
  coverage: CoverageReport;
  diagnostics: StitchDiagnostics;
}

export interface RunningStitchJob {
  promise: Promise<StitchJobResult>;
  cancel: () => void;
}

/**
 * Launches the offline Web Worker panorama stitcher with granular progress events
 * and clean worker.terminate() cancellation.
 */
export function runPanoramaStitchJob(params: {
  frames: Array<{ record: VisionFrameRecord; blob: Blob }>;
  outputWidth: number;
  outputHeight: number;
  lensK1?: number;
  lensK2?: number;
  preferWebP?: boolean;
  onProgress?: (event: StitchProgressEvent) => void;
}): RunningStitchJob {
  const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  let worker: Worker | null = null;
  let cancelled = false;

  const promise = new Promise<StitchJobResult>((resolve, reject) => {
    if (typeof Worker === 'undefined') {
      reject(new Error('مرورگر از Web Worker برای پردازش آفلاین پشتیبانی نمی‌کند.'));
      return;
    }

    worker = new Worker(new URL('./stitchWorker.ts', import.meta.url), {
      type: 'module',
    });

    const inputFrames: StitchWorkerInputFrame[] = params.frames.map(({ record, blob }) => ({
      id: record.id,
      slotId: record.slotId,
      direction: record.direction,
      ring: record.ring,
      blob,
      sensorYawDeg: record.sensorYawDeg,
      sensorPitchDeg: record.sensorPitchDeg,
      sensorRollDeg: record.sensorRollDeg,
      hfovDeg: record.hfovDeg,
      vfovDeg: record.vfovDeg,
    }));

    worker.onmessage = (e: MessageEvent<StitchWorkerMessage>) => {
      const msg = e.data;
      if (msg.jobId !== jobId || cancelled) return;
      if (msg.type === 'progress') {
        params.onProgress?.(msg.progress);
      } else if (msg.type === 'done') {
        worker?.terminate();
        worker = null;
        resolve({
          panoramaBlob: msg.panoramaBlob,
          lowResPanoramaBlob: msg.lowResPanoramaBlob,
          thumbnailBlob: msg.thumbnailBlob,
          refinedFrames: msg.refinedFrames,
          coverage: msg.coverage,
          diagnostics: msg.diagnostics,
        });
      } else if (msg.type === 'error') {
        worker?.terminate();
        worker = null;
        reject(new Error(msg.message));
      }
    };

    worker.onerror = (err) => {
      if (cancelled) return;
      worker?.terminate();
      worker = null;
      reject(new Error(err.message || 'خطا در اجرای پردازشگر Web Worker.'));
    };

    const request: StitchWorkerRequest = {
      jobId,
      outputWidth: params.outputWidth,
      outputHeight: params.outputHeight,
      lensK1: params.lensK1,
      lensK2: params.lensK2,
      preferWebP: params.preferWebP ?? true,
      frames: inputFrames,
    };
    worker.postMessage(request);
  });

  return {
    promise,
    cancel: () => {
      cancelled = true;
      if (worker) {
        worker.terminate();
        worker = null;
      }
    },
  };
}
