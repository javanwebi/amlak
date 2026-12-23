/**
 * Real OpenCV.js WebAssembly Adapter for Hybrid Web Worker Stitching.
 *
 * Strategy:
 * - Zero paid APIs, zero GPU server, zero mandatory CDN failure modes.
 * - Lazily attempts to load a local self-hosted `/vendor/opencv/opencv.js` WASM runtime
 *   when present (e.g., on Vercel static assets), inside a Web Worker or main thread.
 * - If OpenCV WASM is unavailable or fails memory limits on low-end phones, reports
 *   honestly (`wasmLoaded: false`) and the worker seamlessly runs the upgraded native
 *   TypeScript 3-band RGB-leveled spherical stitcher.
 */

export interface OpenCvMatLike {
  rows: number;
  cols: number;
  data: Uint8Array | Uint8ClampedArray;
  delete: () => void;
}

export interface OpenCvRuntimeLike {
  CV_8UC4: number;
  CV_64F: number;
  CV_32FC1: number;
  INTER_LINEAR: number;
  BORDER_CONSTANT: number;
  RANSAC: number;
  matFromArray: (rows: number, cols: number, type: number, arr: number[]) => OpenCvMatLike;
  Mat: new (rows?: number, cols?: number, type?: number) => OpenCvMatLike;
  Size: new (w: number, h: number) => unknown;
  Scalar: new (a: number, b: number, c: number, d?: number) => unknown;
  initUndistortRectifyMap?: (
    cameraMatrix: OpenCvMatLike,
    distCoeffs: OpenCvMatLike,
    R: OpenCvMatLike,
    newCameraMatrix: OpenCvMatLike,
    size: unknown,
    m1type: number,
    map1: OpenCvMatLike,
    map2: OpenCvMatLike
  ) => void;
  remap?: (
    src: OpenCvMatLike,
    dst: OpenCvMatLike,
    map1: OpenCvMatLike,
    map2: OpenCvMatLike,
    interpolation: number,
    borderMode: number,
    borderValue: unknown
  ) => void;
  findHomography?: (
    srcPoints: OpenCvMatLike,
    dstPoints: OpenCvMatLike,
    method: number,
    ransacReprojThreshold: number
  ) => OpenCvMatLike;
  onRuntimeInitialized?: () => void;
}

export interface OpenCvStatus {
  attempted: boolean;
  wasmLoaded: boolean;
  reason?: string;
}

let cachedCv: OpenCvRuntimeLike | null = null;
let cachedStatus: OpenCvStatus = { attempted: false, wasmLoaded: false };
let loadPromise: Promise<OpenCvRuntimeLike | null> | null = null;

function readGlobalCv(): OpenCvRuntimeLike | null {
  const g = globalThis as unknown as { cv?: OpenCvRuntimeLike };
  if (g.cv && typeof g.cv.Mat === 'function') {
    return g.cv;
  }
  return null;
}

export function getOpenCvStatus(): OpenCvStatus {
  return cachedStatus;
}

/**
 * Attempts to initialize a self-hosted OpenCV.js WASM runtime without blocking or throwing.
 */
export async function tryLoadOpenCvWasm(
  scriptUrl = '/vendor/opencv/opencv.js',
  timeoutMs = 3500
): Promise<OpenCvRuntimeLike | null> {
  if (cachedCv) return cachedCv;
  const existing = readGlobalCv();
  if (existing) {
    cachedCv = existing;
    cachedStatus = { attempted: true, wasmLoaded: true };
    return existing;
  }
  if (cachedStatus.attempted && !cachedStatus.wasmLoaded) {
    return null;
  }
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      // Quick HEAD check so missing local WASM never triggers noisy console errors
      const headResp = await fetch(scriptUrl, { method: 'HEAD' }).catch(() => null);
      if (!headResp || !headResp.ok) {
        cachedStatus = {
          attempted: true,
          wasmLoaded: false,
          reason: 'local_opencv_wasm_not_bundled',
        };
        return null;
      }

      // Worker context: importScripts if available
      const g = globalThis as unknown as {
        importScripts?: (...urls: string[]) => void;
        cv?: OpenCvRuntimeLike;
      };
      if (typeof g.importScripts === 'function') {
        g.importScripts(scriptUrl);
      } else if (typeof document !== 'undefined') {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script');
          script.src = scriptUrl;
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('Failed to load opencv.js'));
          document.head.appendChild(script);
        });
      } else {
        cachedStatus = { attempted: true, wasmLoaded: false, reason: 'unsupported_env' };
        return null;
      }

      const loaded = await new Promise<OpenCvRuntimeLike | null>((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        const ready = readGlobalCv();
        if (ready) {
          clearTimeout(timer);
          resolve(ready);
          return;
        }
        if (g.cv) {
          g.cv.onRuntimeInitialized = () => {
            clearTimeout(timer);
            resolve(readGlobalCv());
          };
        } else {
          clearTimeout(timer);
          resolve(null);
        }
      });

      if (loaded) {
        cachedCv = loaded;
        cachedStatus = { attempted: true, wasmLoaded: true };
        return loaded;
      }

      cachedStatus = { attempted: true, wasmLoaded: false, reason: 'wasm_init_timeout' };
      return null;
    } catch {
      cachedStatus = { attempted: true, wasmLoaded: false, reason: 'wasm_load_error' };
      return null;
    } finally {
      loadPromise = null;
    }
  })();

  return loadPromise;
}

/**
 * Applies real OpenCV radial/tangential lens undistortion (`initUndistortRectifyMap` + `remap`)
 * to an RGBA buffer when OpenCV WASM runtime is active.
 * Always cleans up every `cv.Mat` to avoid WASM heap leaks on low-RAM smartphones.
 */
export function undistortRgbaWithOpenCv(
  cv: OpenCvRuntimeLike,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  hfovDeg: number,
  k1: number,
  k2: number
): Uint8ClampedArray | null {
  if (!cv.initUndistortRectifyMap || !cv.remap) return null;
  if (Math.abs(k1) < 1e-4 && Math.abs(k2) < 1e-4) return rgba;

  const mats: OpenCvMatLike[] = [];
  try {
    const fx = width / (2 * Math.tan((hfovDeg * Math.PI) / 360));
    const fy = fx;
    const cx = width / 2;
    const cy = height / 2;

    const src = new cv.Mat(height, width, cv.CV_8UC4);
    mats.push(src);
    src.data.set(rgba);

    const dst = new cv.Mat(height, width, cv.CV_8UC4);
    mats.push(dst);

    const cameraMatrix = cv.matFromArray(3, 3, cv.CV_64F, [
      fx, 0, cx,
      0, fy, cy,
      0, 0, 1,
    ]);
    mats.push(cameraMatrix);

    const distCoeffs = cv.matFromArray(1, 5, cv.CV_64F, [k1, k2, 0, 0, 0]);
    mats.push(distCoeffs);

    const eye = cv.matFromArray(3, 3, cv.CV_64F, [
      1, 0, 0,
      0, 1, 0,
      0, 0, 1,
    ]);
    mats.push(eye);

    const map1 = new cv.Mat();
    const map2 = new cv.Mat();
    mats.push(map1, map2);

    const size = new cv.Size(width, height);
    cv.initUndistortRectifyMap(
      cameraMatrix,
      distCoeffs,
      eye,
      cameraMatrix,
      size,
      cv.CV_32FC1,
      map1,
      map2
    );

    cv.remap(src, dst, map1, map2, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(20, 20, 22, 255));
    return new Uint8ClampedArray(dst.data);
  } catch {
    return null;
  } finally {
    for (const m of mats) {
      try {
        m.delete();
      } catch {
        // ignore delete errors
      }
    }
  }
}
