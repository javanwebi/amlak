import type { CaptureRing, VisionSpacePreset } from '../types';

export interface TargetCaptureSlot {
  id: string;
  ring: CaptureRing;
  yawDeg: number;
  pitchDeg: number;
  labelFa: string;
}

export type Mat3 = [
  number, number, number,
  number, number, number,
  number, number, number
];

export type Vec3 = [number, number, number];

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function wrapDeg180(deg: number): number {
  let a = ((deg + 180) % 360 + 360) % 360 - 180;
  if (a === -180) a = 180;
  return a;
}

export function wrapDeg360(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function sphericalDirection(yawDeg: number, pitchDeg: number): Vec3 {
  const y = degToRad(yawDeg);
  const p = degToRad(pitchDeg);
  const cosP = Math.cos(p);
  return [
    cosP * Math.sin(y),
    Math.sin(p),
    cosP * Math.cos(y),
  ];
}

export function angularDistanceSphericalDeg(
  yaw1Deg: number,
  pitch1Deg: number,
  yaw2Deg: number,
  pitch2Deg: number
): number {
  const v1 = sphericalDirection(yaw1Deg, pitch1Deg);
  const v2 = sphericalDirection(yaw2Deg, pitch2Deg);
  const dot = clamp(v1[0] * v2[0] + v1[1] * v2[1] + v1[2] * v2[2], -1, 1);
  return radToDeg(Math.acos(dot));
}

export function directionLabelFa(yawDeg: number, pitchDeg: number): string {
  if (pitchDeg >= 60) return 'سقف (بالا)';
  if (pitchDeg <= -60) return 'کف (پایین)';
  const y = wrapDeg360(yawDeg);
  const sector =
    y < 22.5 || y >= 337.5
      ? 'روبه‌رو'
      : y < 67.5
      ? 'جلو راست'
      : y < 112.5
      ? 'راست'
      : y < 157.5
      ? 'عقب راست'
      : y < 202.5
      ? 'پشت سر'
      : y < 247.5
      ? 'عقب چپ'
      : y < 292.5
      ? 'چپ'
      : 'جلو چپ';
  if (pitchDeg > 20) return `${sector} · زاویه بالا`;
  if (pitchDeg < -20) return `${sector} · زاویه پایین`;
  return `${sector} · سطح افق`;
}

/**
 * Generates adaptive spherical guide targets (horizon, upper, lower, zenith, nadir)
 * dynamically scaled by calibrated horizontal & vertical FOV with ~35-45% overlap.
 */
export function generateTargetSlots(
  preset: VisionSpacePreset,
  hfovDeg = 64,
  vfovDeg = 48
): TargetCaptureSlot[] {
  const safeHfov = clamp(hfovDeg, 36, 115);
  const safeVfov = clamp(vfovDeg, 28, 100);
  const horizonStep = clamp(Math.round(safeHfov * 0.62), 28, 56);
  const horizonCount = Math.max(safeHfov < 75 ? 9 : 8, Math.round(360 / horizonStep));
  const needsExtraVertical = safeHfov < 75 || safeVfov < 56;
  const upperCount = preset === 'building_facade' ? 4 : needsExtraVertical ? 8 : 6;
  const lowerCount = preset === 'building_facade' ? 4 : needsExtraVertical ? 8 : 6;

  const slots: TargetCaptureSlot[] = [];

  for (let i = 0; i < horizonCount; i++) {
    const yaw = wrapDeg180((i * 360) / horizonCount);
    slots.push({
      id: `h_${i}`,
      ring: 'horizon',
      yawDeg: yaw,
      pitchDeg: 0,
      labelFa: directionLabelFa(yaw, 0),
    });
  }

  for (let i = 0; i < upperCount; i++) {
    const yaw = wrapDeg180((i * 360) / upperCount + 180 / upperCount);
    slots.push({
      id: `u_${i}`,
      ring: 'upper',
      yawDeg: yaw,
      pitchDeg: 40,
      labelFa: directionLabelFa(yaw, 40),
    });
  }

  for (let i = 0; i < lowerCount; i++) {
    const yaw = wrapDeg180((i * 360) / lowerCount);
    slots.push({
      id: `l_${i}`,
      ring: 'lower',
      yawDeg: yaw,
      pitchDeg: -40,
      labelFa: directionLabelFa(yaw, -40),
    });
  }

  slots.push({
    id: 'zenith_0',
    ring: 'zenith',
    yawDeg: 0,
    pitchDeg: 80,
    labelFa: 'سقف (مرکز بالا)',
  });

  slots.push({
    id: 'nadir_0',
    ring: 'nadir',
    yawDeg: 0,
    pitchDeg: -80,
    labelFa: 'کف (مرکز پایین)',
  });

  return slots;
}

/**
 * Right-handed world-to-camera / camera-to-world rotation matrix:
 * Camera local axes: +X right, +Y up, +Z forward.
 * At yaw=0, pitch=0, roll=0 -> camera looks along +Z world.
 */
export function eulerToRotMatrix(yawDeg: number, pitchDeg: number, rollDeg: number): Mat3 {
  const y = degToRad(yawDeg);
  const p = degToRad(pitchDeg);
  const r = degToRad(rollDeg);

  const cy = Math.cos(y);
  const sy = Math.sin(y);
  const cp = Math.cos(p);
  const sp = Math.sin(p);
  const cr = Math.cos(r);
  const sr = Math.sin(r);

  // R = Ry(yaw) * Rx(-pitch) * Rz(roll)
  // First A = Rx(-pitch) * Rz(roll), with cos(-p)=cp, sin(-p)=-sp
  const a00 = cr;
  const a01 = -sr;
  const a02 = 0;

  const a10 = cp * sr;
  const a11 = cp * cr;
  const a12 = sp;

  const a20 = -sp * sr;
  const a21 = -sp * cr;
  const a22 = cp;

  // Ry(y) = [cy 0 sy; 0 1 0; -sy 0 cy]
  return [
    cy * a00 + sy * a20,
    cy * a01 + sy * a21,
    cy * a02 + sy * a22,
    a10,
    a11,
    a12,
    -sy * a00 + cy * a20,
    -sy * a01 + cy * a21,
    -sy * a02 + cy * a22,
  ];
}

export function rotMatrixToEuler(m: Mat3): { yawDeg: number; pitchDeg: number; rollDeg: number } {
  // Forward vector is column 2 = [m[2], m[5], m[8]] = [cosP*sinY, sinP, cosP*cosY]
  const sinP = clamp(m[5], -1, 1);
  const pitchRad = Math.asin(sinP);
  const yawRad = Math.atan2(m[2], m[8]);

  // Remove yaw & pitch to isolate roll
  const cp = Math.cos(pitchRad);
  let rollRad = 0;
  if (Math.abs(cp) > 1e-4) {
    // Up vector in no-roll frame along camera Y is [-sinY*sinP, cosP, -cosY*sinP]
    // Right vector in no-roll frame along camera X is [cosY, 0, -sinY]
    const sy = Math.sin(yawRad);
    const cy = Math.cos(yawRad);
    const camX: Vec3 = [m[0], m[3], m[6]];
    const noRollX: Vec3 = [cy, 0, -sy];
    const noRollY: Vec3 = [-sy * sinP, cp, -cy * sinP];
    const dotX = camX[0] * noRollX[0] + camX[1] * noRollX[1] + camX[2] * noRollX[2];
    const dotY = camX[0] * noRollY[0] + camX[1] * noRollY[1] + camX[2] * noRollY[2];
    rollRad = Math.atan2(dotY, dotX);
  }

  return {
    yawDeg: wrapDeg180(radToDeg(yawRad)),
    pitchDeg: clamp(radToDeg(pitchRad), -89.9, 89.9),
    rollDeg: wrapDeg180(radToDeg(rollRad)),
  };
}

export function multiplyMat3(a: Mat3, b: Mat3): Mat3 {
  return [
    a[0] * b[0] + a[1] * b[3] + a[2] * b[6],
    a[0] * b[1] + a[1] * b[4] + a[2] * b[7],
    a[0] * b[2] + a[1] * b[5] + a[2] * b[8],

    a[3] * b[0] + a[4] * b[3] + a[5] * b[6],
    a[3] * b[1] + a[4] * b[4] + a[5] * b[7],
    a[3] * b[2] + a[4] * b[5] + a[5] * b[8],

    a[6] * b[0] + a[7] * b[3] + a[8] * b[6],
    a[6] * b[1] + a[7] * b[4] + a[8] * b[7],
    a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
  ];
}

export function transposeMat3(m: Mat3): Mat3 {
  return [
    m[0], m[3], m[6],
    m[1], m[4], m[7],
    m[2], m[5], m[8],
  ];
}

export function rotateVec3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

/**
 * Undistorts normalized image coordinates using Brown-Conrady radial terms (k1, k2)
 * via 2 Newton-style fixed-point iterations and projects to unit 3D camera ray.
 */
export function projectPixelToRay(
  px: number,
  py: number,
  width: number,
  height: number,
  hfovDeg: number,
  k1 = -0.06,
  k2 = 0.015
): Vec3 {
  const focalPx = width / (2 * Math.tan(degToRad(hfovDeg) / 2));
  const cx = width * 0.5;
  const cy = height * 0.5;

  const xd = (px - cx) / focalPx;
  const yd = (cy - py) / focalPx; // +Y up

  let xu = xd;
  let yu = yd;
  if (k1 !== 0 || k2 !== 0) {
    for (let it = 0; it < 2; it++) {
      const r2 = xu * xu + yu * yu;
      const radial = 1 + k1 * r2 + k2 * r2 * r2;
      xu = xd / radial;
      yu = yd / radial;
    }
  }

  return normalizeVec3([xu, yu, 1]);
}

/**
 * Projects a 3D camera-local ray [x, y, z] (with +Z forward, +Y up, +X right)
 * back into distorted source pixel coordinates (px, py). Returns null if behind camera.
 */
export function rayToDistortedPixel(
  ray: Vec3,
  width: number,
  height: number,
  hfovDeg: number,
  k1 = -0.06,
  k2 = 0.015
): { px: number; py: number } | null {
  if (ray[2] <= 0.02) return null;
  const focalPx = width / (2 * Math.tan(degToRad(hfovDeg) / 2));
  const xu = ray[0] / ray[2];
  const yu = ray[1] / ray[2];

  const r2 = xu * xu + yu * yu;
  const radial = 1 + k1 * r2 + k2 * r2 * r2;
  const xd = xu * radial;
  const yd = yu * radial;

  const px = width * 0.5 + xd * focalPx;
  const py = height * 0.5 - yd * focalPx;

  if (px < 0 || px >= width - 1 || py < 0 || py >= height - 1) return null;
  return { px, py };
}

/**
 * Solves Wahba / Kabsch 3D rotation R maximizing sum(dot(q_i, R * p_i))
 * via Horn's unit quaternion (largest eigenvector of 4x4 Davenport K matrix
 * computed by Jacobi cyclic rotations). Pure deterministic math, zero external libs.
 */
export function kabschRotation3D(srcRays: Vec3[], dstRays: Vec3[]): Mat3 {
  const n = Math.min(srcRays.length, dstRays.length);
  if (n < 2) {
    return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  }

  // Cross-covariance S = sum(p_i * q_i^T) matching Horn (1987) convention for dst = R * src
  let sxx = 0, sxy = 0, sxz = 0;
  let syx = 0, syy = 0, syz = 0;
  let szx = 0, szy = 0, szz = 0;
  for (let i = 0; i < n; i++) {
    const p = srcRays[i];
    const q = dstRays[i];
    sxx += p[0] * q[0]; sxy += p[0] * q[1]; sxz += p[0] * q[2];
    syx += p[1] * q[0]; syy += p[1] * q[1]; syz += p[1] * q[2];
    szx += p[2] * q[0]; szy += p[2] * q[1]; szz += p[2] * q[2];
  }

  // Davenport symmetric 4x4 N matrix (w, x, y, z)
  const M = [
    [sxx + syy + szz, syz - szy, szx - sxz, sxy - syx],
    [syz - szy, sxx - syy - szz, sxy + syx, szx + sxz],
    [szx - sxz, sxy + syx, -sxx + syy - szz, syz + szy],
    [sxy - syx, szx + sxz, syz + szy, -sxx - syy + szz],
  ];

  // Identity eigenvector matrix V
  const V = [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1],
  ];

  // Jacobi eigenvalue iterations for 4x4 symmetric matrix
  for (let sweep = 0; sweep < 18; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < 4; p++) {
      for (let q = p + 1; q < 4; q++) {
        maxOff = Math.max(maxOff, Math.abs(M[p][q]));
      }
    }
    if (maxOff < 1e-10) break;

    for (let p = 0; p < 4; p++) {
      for (let q = p + 1; q < 4; q++) {
        const mpq = M[p][q];
        if (Math.abs(mpq) < 1e-12) continue;
        const tau = (M[q][q] - M[p][p]) / (2 * mpq);
        const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        const mpp = M[p][p];
        const mqq = M[q][q];
        M[p][p] = mpp - t * mpq;
        M[q][q] = mqq + t * mpq;
        M[p][q] = 0;
        M[q][p] = 0;

        for (let r = 0; r < 4; r++) {
          if (r !== p && r !== q) {
            const mrp = M[r][p];
            const mrq = M[r][q];
            M[r][p] = c * mrp - s * mrq;
            M[p][r] = M[r][p];
            M[r][q] = s * mrp + c * mrq;
            M[q][r] = M[r][q];
          }
          const vrp = V[r][p];
          const vrq = V[r][q];
          V[r][p] = c * vrp - s * vrq;
          V[r][q] = s * vrp + c * vrq;
        }
      }
    }
  }

  let bestCol = 0;
  let bestVal = M[0][0];
  for (let c = 1; c < 4; c++) {
    if (M[c][c] > bestVal) {
      bestVal = M[c][c];
      bestCol = c;
    }
  }

  const w = V[0][bestCol];
  const x = V[1][bestCol];
  const y = V[2][bestCol];
  const z = V[3][bestCol];
  const norm = Math.hypot(w, x, y, z) || 1;
  const qw = w / norm;
  const qx = x / norm;
  const qy = y / norm;
  const qz = z / norm;

  return [
    1 - 2 * (qy * qy + qz * qz), 2 * (qx * qy - qz * qw),     2 * (qx * qz + qy * qw),
    2 * (qx * qy + qz * qw),     1 - 2 * (qx * qx + qz * qz), 2 * (qy * qz - qx * qw),
    2 * (qx * qz - qy * qw),     2 * (qy * qz + qx * qw),     1 - 2 * (qx * qx + qy * qy),
  ];
}
