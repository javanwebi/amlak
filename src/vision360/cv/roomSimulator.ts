import {
  type Mat3,
  type Vec3,
  clamp,
  degToRad,
  eulerToRotMatrix,
  multiplyMat3,
  normalizeVec3,
  rotateVec3,
  sphericalDirection,
  wrapDeg180,
} from './captureMath';
import type { DecodedStitchFrame } from './sphericalStitcher';
import type { CaptureRing } from '../types';

export interface RoomSimOptions {
  roomWidth?: number; // X: [-W/2, W/2]
  roomDepth?: number; // Z: [-D/2, D/2]
  roomHeight?: number; // Y: [-1.45, H - 1.45] relative to camera eye height 1.45m
}

function hash2d(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function smoothNoise(u: number, v: number): number {
  const ix = Math.floor(u);
  const iy = Math.floor(v);
  const fx = u - ix;
  const fy = v - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash2d(ix, iy);
  const b = hash2d(ix + 1, iy);
  const c = hash2d(ix, iy + 1);
  const d = hash2d(ix + 1, iy + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/**
 * Raycasts a 3D furnished Yazd-style living room from camera position `camPos` along world ray `dir`.
 * Produces deterministic RGB [0..255] with realistic architectural boundaries, textures, window glare,
 * doorway, wainscoting, tiled floor + Persian carpet, and ceiling molding.
 */
export function sampleVirtualRoomColor(
  dir: Vec3,
  camPos: Vec3 = [0, 0, 0],
  opts: RoomSimOptions = {}
): [number, number, number] {
  const halfW = (opts.roomWidth ?? 5.2) * 0.5;
  const halfD = (opts.roomDepth ?? 4.6) * 0.5;
  const floorY = -1.45;
  const ceilY = (opts.roomHeight ?? 3.0) - 1.45;

  const dx = dir[0];
  const dy = dir[1];
  const dz = dir[2];

  let bestT = 1e9;
  let hitKind: 'north' | 'south' | 'east' | 'west' | 'floor' | 'ceil' = 'north';

  if (dz > 1e-5) {
    const t = (halfD - camPos[2]) / dz;
    if (t > 0 && t < bestT) {
      bestT = t;
      hitKind = 'north';
    }
  } else if (dz < -1e-5) {
    const t = (-halfD - camPos[2]) / dz;
    if (t > 0 && t < bestT) {
      bestT = t;
      hitKind = 'south';
    }
  }

  if (dx > 1e-5) {
    const t = (halfW - camPos[0]) / dx;
    if (t > 0 && t < bestT) {
      bestT = t;
      hitKind = 'east';
    }
  } else if (dx < -1e-5) {
    const t = (-halfW - camPos[0]) / dx;
    if (t > 0 && t < bestT) {
      bestT = t;
      hitKind = 'west';
    }
  }

  if (dy > 1e-5) {
    const t = (ceilY - camPos[1]) / dy;
    if (t > 0 && t < bestT) {
      bestT = t;
      hitKind = 'ceil';
    }
  } else if (dy < -1e-5) {
    const t = (floorY - camPos[1]) / dy;
    if (t > 0 && t < bestT) {
      bestT = t;
      hitKind = 'floor';
    }
  }

  const hx = camPos[0] + dx * bestT;
  const hy = camPos[1] + dy * bestT;
  const hz = camPos[2] + dz * bestT;

  // Fine plaster / surface grain
  const grain = (smoothNoise(hx * 7 + hz * 5, hy * 7 + hx * 3) - 0.5) * 14;
  const fineGrain = (hash2d(Math.round(hx * 60 + hz * 40), Math.round(hy * 60 + hz * 20)) - 0.5) * 10;

  if (hitKind === 'floor') {
    // Cream ceramic tile grid + central Persian rug
    const inRug = Math.abs(hx) < 1.45 && Math.abs(hz) < 1.15;
    if (inRug) {
      const border = Math.abs(hx) > 1.24 || Math.abs(hz) > 0.96;
      const medallion = Math.hypot(hx * 0.85, hz) < 0.52;
      const motif = Math.sin(hx * 18) * Math.cos(hz * 18);
      if (border) {
        return [
          clamp(Math.round(138 + motif * 20 + fineGrain), 0, 255),
          clamp(Math.round(36 + motif * 12 + fineGrain), 0, 255),
          clamp(Math.round(34 + fineGrain), 0, 255),
        ];
      }
      if (medallion) {
        return [
          clamp(Math.round(42 + motif * 18 + fineGrain), 0, 255),
          clamp(Math.round(58 + motif * 20 + fineGrain), 0, 255),
          clamp(Math.round(92 + motif * 22 + fineGrain), 0, 255),
        ];
      }
      return [
        clamp(Math.round(176 + motif * 24 + fineGrain), 0, 255),
        clamp(Math.round(48 + motif * 14 + fineGrain), 0, 255),
        clamp(Math.round(42 + fineGrain), 0, 255),
      ];
    }
    const tx = Math.abs((hx + 10) % 0.6);
    const tz = Math.abs((hz + 10) % 0.6);
    const grout = tx < 0.02 || tz < 0.02;
    const base = grout ? 158 : 214 + ((Math.floor((hx + 10) / 0.6) + Math.floor((hz + 10) / 0.6)) & 1) * 10;
    return [
      clamp(Math.round(base + grain * 0.5), 0, 255),
      clamp(Math.round(base - 8 + grain * 0.5), 0, 255),
      clamp(Math.round(base - 20 + grain * 0.5), 0, 255),
    ];
  }

  if (hitKind === 'ceil') {
    const outerTray = Math.abs(hx) > halfW - 0.55 || Math.abs(hz) > halfD - 0.55;
    const lamp = Math.hypot(hx, hz) < 0.34;
    if (lamp) return [252, 244, 214];
    const base = outerTray ? 222 : 238;
    const coveShadow =
      Math.abs(Math.abs(hx) - (halfW - 0.55)) < 0.05 ||
      Math.abs(Math.abs(hz) - (halfD - 0.55)) < 0.05
        ? -26
        : 0;
    return [
      clamp(Math.round(base + coveShadow + grain * 0.4), 0, 255),
      clamp(Math.round(base - 3 + coveShadow + grain * 0.4), 0, 255),
      clamp(Math.round(base - 10 + coveShadow + grain * 0.4), 0, 255),
    ];
  }

  // Wall coordinate u (left-to-right along wall) & v (height from floor)
  const u =
    hitKind === 'north'
      ? hx
      : hitKind === 'south'
      ? -hx
      : hitKind === 'east'
      ? -hz
      : hz;
  const v = hy - floorY; // 0..roomHeight
  const cornerDist =
    hitKind === 'north' || hitKind === 'south'
      ? halfW - Math.abs(hx)
      : halfD - Math.abs(hz);
  const ao = clamp(0.84 + cornerDist * 0.25, 0.84, 1.0);

  // Wooden baseboard + dado trim
  if (v < 0.14) {
    return [Math.round(96 * ao), Math.round(64 * ao), Math.round(42 * ao)];
  }
  if (v > 0.92 && v < 0.98) {
    return [Math.round(166 * ao), Math.round(132 * ao), Math.round(92 * ao)];
  }

  // North wall: large framed Yazd desert painting + decorative sconce markers
  if (hitKind === 'north') {
    if (Math.abs(u) < 0.95 && v > 1.25 && v < 2.25) {
      const frame = Math.abs(u) > 0.86 || v < 1.33 || v > 2.17;
      if (frame) return [72, 48, 28];
      const horizon = v > 1.72;
      if (horizon) {
        const sun = Math.hypot(u - 0.3, v - 1.98) < 0.14;
        return sun ? [246, 212, 118] : [72, 128, 178];
      }
      const dune = 1.55 + Math.sin(u * 4.5) * 0.12;
      return v > dune ? [208, 152, 88] : [162, 108, 58];
    }
    if (Math.abs(Math.abs(u) - 1.55) < 0.12 && v > 1.45 && v < 1.85) {
      return [238, 198, 102];
    }
  }

  // East wall: sunlit double window with dark aluminum mullions + blue sky
  if (hitKind === 'east') {
    if (Math.abs(u) < 1.15 && v > 0.95 && v < 2.35) {
      const outerFrame = Math.abs(u) > 1.07 || v < 1.03 || v > 2.27;
      const mullionV = Math.abs(u) < 0.045;
      const mullionH = Math.abs(v - 1.68) < 0.04;
      if (outerFrame || mullionV || mullionH) return [42, 46, 52];
      const skyGrad = clamp((v - 0.95) / 1.4, 0, 1);
      return [
        Math.round(188 - skyGrad * 65),
        Math.round(220 - skyGrad * 35),
        Math.round(246 - skyGrad * 6),
      ];
    }
  }

  // South wall: open wooden doorway frame + recessed hallway + TV console
  if (hitKind === 'south') {
    if (u > -0.65 && u < 0.35 && v < 2.15) {
      const jamb = u < -0.56 || u > 0.26 || v > 2.06;
      if (jamb) return [84, 54, 34];
      // Hallway depth shading
      const hallPattern = Math.sin(u * 20) * Math.cos(v * 14) * 10;
      return [
        clamp(Math.round(78 + hallPattern), 0, 255),
        clamp(Math.round(72 + hallPattern), 0, 255),
        clamp(Math.round(64 + hallPattern), 0, 255),
      ];
    }
    if (u > 0.7 && u < 1.9 && v < 0.75) {
      const drawer = Math.abs(((u - 0.7) % 0.4) - 0.2) < 0.015;
      return drawer ? [56, 36, 24] : [118, 82, 54];
    }
  }

  // West wall: geometric recessed shelves + books + warm plaster arch
  if (hitKind === 'west') {
    if (Math.abs(u) < 1.2 && v > 0.45 && v < 2.35) {
      const shelfRow = Math.abs((v - 0.45) % 0.46) < 0.04;
      const sideCol = Math.abs(Math.abs(u) - 1.15) < 0.05 || Math.abs(u) < 0.04;
      if (shelfRow || sideCol) return [88, 58, 36];
      const bookSlot = Math.floor((u + 1.2) * 11) + Math.floor(v * 2.2) * 17;
      const bookH = 0.24 + (hash2d(bookSlot, 3) * 0.14);
      const localV = (v - 0.45) % 0.46;
      if (localV < bookH) {
        const huePick = bookSlot % 4;
        if (huePick === 0) return [142, 48, 42];
        if (huePick === 1) return [38, 82, 114];
        if (huePick === 2) return [186, 138, 56];
        return [58, 96, 68];
      }
      return [174, 162, 146];
    }
  }

  // Lower wall wainscoting panel pattern + upper warm Yazd plaster
  const panelEdge =
    v < 0.92 && (Math.abs(((u + 10) % 0.65) - 0.325) > 0.28 || v < 0.22 || v > 0.85);
  const baseR = v < 0.92 ? (panelEdge ? 204 : 218) : 236;
  const baseG = v < 0.92 ? (panelEdge ? 194 : 208) : 226;
  const baseB = v < 0.92 ? (panelEdge ? 176 : 190) : 206;

  return [
    clamp(Math.round(baseR * ao + grain + fineGrain * 0.4), 0, 255),
    clamp(Math.round(baseG * ao + grain + fineGrain * 0.4), 0, 255),
    clamp(Math.round(baseB * ao + grain * 0.8 + fineGrain * 0.4), 0, 255),
  ];
}

/**
 * Renders an exact ground-truth equirectangular 2:1 panorama of the virtual room
 * for quantitative PSNR / MAE comparison.
 */
export function renderGroundTruthRoomEquirectangular(
  width: number,
  height: number,
  opts: RoomSimOptions = {}
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let ey = 0; ey < height; ey++) {
    const pitchDeg = (0.5 - (ey + 0.5) / height) * 180;
    for (let ex = 0; ex < width; ex++) {
      const yawDeg = ((ex + 0.5) / width - 0.5) * 360;
      const dir = sphericalDirection(yawDeg, pitchDeg);
      const [r, g, b] = sampleVirtualRoomColor(dir, [0, 0, 0], opts);
      const idx = (ey * width + ex) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

export interface SimulatedCapturePose {
  id: string;
  slotId: string;
  ring: CaptureRing;
  trueYawDeg: number;
  truePitchDeg: number;
  trueRollDeg: number;
  sensorYawDeg: number;
  sensorPitchDeg: number;
  sensorRollDeg: number;
  exposureScale?: number;
  handOffsetMeters?: Vec3;
}

/**
 * Converts a true 3D world pose (Y-up, +Z North, +X East) into W3C DeviceOrientationEvent
 * (alpha, beta, gamma) so we can faithfully reproduce real phone sensor behavior including gimbal zones.
 */
export function poseToW3cDeviceOrientation(
  yawDeg: number,
  pitchDeg: number,
  rollDeg: number
): { alpha: number; beta: number; gamma: number } {
  const rotW = eulerToRotMatrix(yawDeg, pitchDeg, rollDeg);
  // Map our world cols [East, Up, North] -> ENU [East, North, Up], with rear cam fwd = -Z_dev
  const camRight = [rotW[0], rotW[6], rotW[3]];
  const camUp = [rotW[1], rotW[7], rotW[4]];
  const camBack = [-rotW[2], -rotW[8], -rotW[5]]; // +Z_dev = -camFwd

  // R_dev = [camRight | camUp | camBack] = Rz(alpha)*Rx(beta)*Ry(gamma)
  // Third row (row 2 = U_enu): [ -cos(b)*sin(g), sin(b), cos(b)*cos(g) ] -> indices (2,0)=camRight[2], (2,1)=camUp[2], (2,2)=camBack[2]
  const sinBeta = clamp(camUp[2], -1, 1);
  const betaRad = Math.asin(sinBeta);
  const cosBeta = Math.cos(betaRad);
  let alphaRad = 0;
  let gammaRad = 0;
  if (Math.abs(cosBeta) > 1e-4) {
    gammaRad = Math.atan2(-camRight[2], camBack[2]);
    // Col 1 (camUp) is [ -sin(a)*cos(b), cos(a)*cos(b), sin(b) ]
    alphaRad = Math.atan2(-camUp[0] / cosBeta, camUp[1] / cosBeta);
  } else {
    alphaRad = Math.atan2(camRight[1], camRight[0]);
    gammaRad = 0;
  }

  return {
    alpha: (((alphaRad * 180) / Math.PI) + 360) % 360,
    beta: (betaRad * 180) / Math.PI,
    gamma: wrapDeg180((gammaRad * 180) / Math.PI),
  };
}

/**
 * Renders a realistic smartphone camera photograph of the 3D virtual room with radial lens distortion
 * and slight handheld offset/exposure shift.
 */
export function renderSimulatedPhoneFrame(params: {
  pose: SimulatedCapturePose;
  width: number;
  height: number;
  trueHfovDeg: number;
  reportedHfovDeg?: number;
  reportedVfovDeg?: number;
  lensK1?: number;
  lensK2?: number;
  roomOpts?: RoomSimOptions;
}): DecodedStitchFrame {
  const {
    pose,
    width,
    height,
    trueHfovDeg,
    reportedHfovDeg = trueHfovDeg,
    reportedVfovDeg,
    lensK1 = -0.06,
    lensK2 = 0.014,
    roomOpts = {},
  } = params;

  const rgba = new Uint8ClampedArray(width * height * 4);
  const rotCamToWorld: Mat3 = eulerToRotMatrix(pose.trueYawDeg, pose.truePitchDeg, pose.trueRollDeg);
  const focalPx = width / (2 * Math.tan(degToRad(trueHfovDeg) / 2));
  const vfovDeg =
    reportedVfovDeg ??
    (2 * Math.atan(Math.tan(degToRad(reportedHfovDeg) / 2) * (height / width)) * 180) / Math.PI;
  const cx = width * 0.5;
  const cy = height * 0.5;
  const exp = pose.exposureScale ?? 1.0;
  const camPos = pose.handOffsetMeters ?? [0, 0, 0];

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const xd = (px - cx) / focalPx;
      const yd = (cy - py) / focalPx;
      // Forward distortion inverse (ray undistorted -> distorted pixel on sensor)
      let xu = xd;
      let yu = yd;
      if (lensK1 !== 0 || lensK2 !== 0) {
        for (let it = 0; it < 2; it++) {
          const r2 = xu * xu + yu * yu;
          const radial = 1 + lensK1 * r2 + lensK2 * r2 * r2;
          xu = xd / radial;
          yu = yd / radial;
        }
      }
      const camRay = normalizeVec3([xu, yu, 1]);
      const worldRay = rotateVec3(rotCamToWorld, camRay);
      const [r, g, b] = sampleVirtualRoomColor(worldRay, camPos, roomOpts);
      const idx = (py * width + px) * 4;
      rgba[idx] = clamp(Math.round(r * exp), 0, 255);
      rgba[idx + 1] = clamp(Math.round(g * exp), 0, 255);
      rgba[idx + 2] = clamp(Math.round(b * exp), 0, 255);
      rgba[idx + 3] = 255;
    }
  }

  return {
    id: pose.id,
    slotId: pose.slotId,
    ring: pose.ring,
    width,
    height,
    rgba,
    sensorYawDeg: pose.sensorYawDeg,
    sensorPitchDeg: pose.sensorPitchDeg,
    sensorRollDeg: pose.sensorRollDeg,
    hfovDeg: reportedHfovDeg,
    vfovDeg,
  };
}

export function evaluatePanoramaAccuracyAgainstGroundTruth(
  stitchedRgba: Uint8ClampedArray,
  groundTruthRgba: Uint8ClampedArray,
  width: number,
  height: number
): {
  mae: number;
  psnrDb: number;
  blackHolePct: number;
} {
  let absErrSum = 0;
  let sqErrSum = 0;
  let blackPixels = 0;
  const total = width * height;

  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const sr = stitchedRgba[idx];
    const sg = stitchedRgba[idx + 1];
    const sb = stitchedRgba[idx + 2];
    if (sr <= 22 && sg <= 22 && sb <= 24) {
      blackPixels++;
    }
    const gr = groundTruthRgba[idx];
    const gg = groundTruthRgba[idx + 1];
    const gb = groundTruthRgba[idx + 2];
    const dr = sr - gr;
    const dg = sg - gg;
    const db = sb - gb;
    absErrSum += (Math.abs(dr) + Math.abs(dg) + Math.abs(db)) / 3;
    sqErrSum += (dr * dr + dg * dg + db * db) / 3;
  }

  const mae = absErrSum / total;
  const mse = sqErrSum / total;
  const psnrDb = mse > 1e-6 ? 10 * Math.log10((255 * 255) / mse) : 99;
  const blackHolePct = (blackPixels / total) * 100;

  return {
    mae: Number(mae.toFixed(2)),
    psnrDb: Number(psnrDb.toFixed(2)),
    blackHolePct: Number(blackHolePct.toFixed(2)),
  };
}
