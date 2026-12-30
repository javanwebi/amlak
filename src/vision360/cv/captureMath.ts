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
 * dynamically scaled by calibrated horizontal & vertical FOV with >=35-45% overlap
 * in both portrait (narrow HFOV, tall VFOV) and landscape smartphone modes.
 */
export function generateTargetSlots(
  preset: VisionSpacePreset,
  hfovDeg = 64,
  vfovDeg = 48
): TargetCaptureSlot[] {
  const safeHfov = clamp(hfovDeg, 28, 115);
  const safeVfov = clamp(vfovDeg, 28, 105);
  // Guarantee ~38% horizontal overlap on equator
  const horizonStep = clamp(Math.round(safeHfov * 0.6), 22, 54);
  const horizonCount = Math.max(safeHfov < 75 ? 9 : 8, Math.ceil(360 / horizonStep));

  // Upper / lower elevation rings depend on VFOV so upper captures rich wall+ceiling junctions while meeting zenith/nadir cleanly
  const ringPitch = clamp(Math.round(Math.min(43, safeVfov * 0.68)), 34, 43);
  const latCos = Math.cos(degToRad(ringPitch));
  const ringCountRaw = Math.max(
    safeHfov < 75 ? 8 : 6,
    Math.ceil((360 * latCos) / Math.max(20, safeHfov * 0.64))
  );
  const upperCount = preset === 'building_facade' ? Math.min(6, ringCountRaw) : clamp(ringCountRaw, 6, 12);
  const lowerCount = preset === 'building_facade' ? Math.min(6, ringCountRaw) : clamp(ringCountRaw, 6, 12);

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
      pitchDeg: ringPitch,
      labelFa: directionLabelFa(yaw, ringPitch),
    });
  }

  for (let i = 0; i < lowerCount; i++) {
    const yaw = wrapDeg180((i * 360) / lowerCount);
    slots.push({
      id: `l_${i}`,
      ring: 'lower',
      yawDeg: yaw,
      pitchDeg: -ringPitch,
      labelFa: directionLabelFa(yaw, -ringPitch),
    });
  }

  const needsDualPole = Math.min(safeHfov, safeVfov) < 64;
  if (needsDualPole) {
    slots.push({
      id: 'zenith_0',
      ring: 'zenith',
      yawDeg: 0,
      pitchDeg: 82,
      labelFa: 'سقف (جهت اول)',
    });
    slots.push({
      id: 'zenith_1',
      ring: 'zenith',
      yawDeg: 90,
      pitchDeg: 82,
      labelFa: 'سقف (چرخش ۹۰ درجه)',
    });
    slots.push({
      id: 'nadir_0',
      ring: 'nadir',
      yawDeg: 0,
      pitchDeg: -82,
      labelFa: 'کف (جهت اول)',
    });
    slots.push({
      id: 'nadir_1',
      ring: 'nadir',
      yawDeg: 90,
      pitchDeg: -82,
      labelFa: 'کف (چرخش ۹۰ درجه)',
    });
  } else {
    slots.push({
      id: 'zenith_0',
      ring: 'zenith',
      yawDeg: 0,
      pitchDeg: 87,
      labelFa: 'سقف (مرکز بالا)',
    });

    slots.push({
      id: 'nadir_0',
      ring: 'nadir',
      yawDeg: 0,
      pitchDeg: -87,
      labelFa: 'کف (مرکز پایین)',
    });
  }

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

/**
 * Exact geodesic angular distance (in degrees, [0..180]) between two 3x3 rotation matrices on SO(3).
 */
export function rotationGeodesicAngleDeg(rA: Mat3, rB: Mat3): number {
  const tr =
    rA[0] * rB[0] + rA[1] * rB[1] + rA[2] * rB[2] +
    rA[3] * rB[3] + rA[4] * rB[4] + rA[5] * rB[5] +
    rA[6] * rB[6] + rA[7] * rB[7] + rA[8] * rB[8];
  const cosTheta = clamp((tr - 1) * 0.5, -1, 1);
  return radToDeg(Math.acos(cosTheta));
}

/**
 * Polar-like Gram-Schmidt orthonormalization of a 3x3 matrix preserving right/up/forward columns.
 */
export function orthonormalizeMat3(m: Mat3): Mat3 {
  const f = normalizeVec3([m[2], m[5], m[8]]);
  const uRaw: Vec3 = [m[1], m[4], m[7]];
  const rRaw: Vec3 = [
    uRaw[1] * f[2] - uRaw[2] * f[1],
    uRaw[2] * f[0] - uRaw[0] * f[2],
    uRaw[0] * f[1] - uRaw[1] * f[0],
  ];
  const rLen = Math.hypot(rRaw[0], rRaw[1], rRaw[2]);
  const r: Vec3 = rLen > 1e-5 ? [rRaw[0] / rLen, rRaw[1] / rLen, rRaw[2] / rLen] : [1, 0, 0];
  const u: Vec3 = [
    f[1] * r[2] - f[2] * r[1],
    f[2] * r[0] - f[0] * r[2],
    f[0] * r[1] - f[1] * r[0],
  ];
  return [
    r[0], u[0], f[0],
    r[1], u[1], f[1],
    r[2], u[2], f[2],
  ];
}

/**
 * Converts W3C DeviceOrientationEvent (alpha, beta, gamma) + screen.orientation.angle
 * into a continuous, gimbal-lock-free 3D camera orientation matrix & (yaw, pitch, roll)
 * in the BamYazd sphere coordinate system (+Y up, +Z forward, +X right).
 * Completely eliminates the beta≈90° Euler flip / 180° alpha jump when tilting up/down on phones.
 */
export function w3cOrientationToCameraPose(params: {
  alphaDeg: number;
  betaDeg: number;
  gammaDeg: number;
  screenAngleDeg?: number;
  yawZeroWorldDeg?: number;
}): {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  worldYawDeg: number;
  rotCamToWorld: Mat3;
} {
  const a = degToRad(params.alphaDeg);
  const b = degToRad(params.betaDeg);
  const g = degToRad(params.gammaDeg);

  const ca = Math.cos(a), sa = Math.sin(a);
  const cb = Math.cos(b), sb = Math.sin(b);
  const cg = Math.cos(g), sg = Math.sin(g);

  // R_dev = Rz(a) * Rx(b) * Ry(g) (W3C DeviceOrientation intrinsic Z-X'-Y'')
  const r00 = ca * cg - sa * sb * sg;
  const r01 = -sa * cb;
  const r02 = ca * sg + sa * sb * cg;

  const r10 = sa * cg + ca * sb * sg;
  const r11 = ca * cb;
  const r12 = sa * sg - ca * sb * cg;

  const r20 = -cb * sg;
  const r21 = sb;
  const r22 = cb * cg;

  return deviceMatrixToCameraPose([r00,r01,r02,r10,r11,r12,r20,r21,r22],params.screenAngleDeg,params.yawZeroWorldDeg);
}
export function quaternionOrientationToCameraPose(q:readonly number[],screenAngleDeg=0,yawZeroWorldDeg?:number){
  if(q.length!==4||!q.every(Number.isFinite))return null;
  const length=Math.hypot(...q);if(length<1e-6)return null;
  const [x,y,z,w]=q.map(v=>v/length);
  return deviceMatrixToCameraPose([
    1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w),
    2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w),
    2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)
  ],screenAngleDeg,yawZeroWorldDeg);
}
function deviceMatrixToCameraPose(matrix:Mat3,screenAngleDeg=0,yawZeroWorldDeg?:number){
  const [r00,r01,r02,r10,r11,r12,r20,r21,r22]=matrix;
  const angle=degToRad(-screenAngleDeg),cs=Math.cos(angle),ss=Math.sin(angle);
  // Apply screen orientation around device Z: M = R_dev * Rz(-screenAngle)
  const rightEnu: Vec3 = [
    r00 * cs + r01 * ss,
    r10 * cs + r11 * ss,
    r20 * cs + r21 * ss,
  ];
  const upEnu: Vec3 = [
    -r00 * ss + r01 * cs,
    -r10 * ss + r11 * cs,
    -r20 * ss + r21 * cs,
  ];
  const fwdEnu: Vec3 = [-r02, -r12, -r22]; // rear camera looks along -Z_dev

  // Map ENU [E, N, U] -> Stitcher World [E, U, N]
  const rawWorld: Mat3 = [
    rightEnu[0], upEnu[0], fwdEnu[0],
    rightEnu[2], upEnu[2], fwdEnu[2],
    rightEnu[1], upEnu[1], fwdEnu[1],
  ];

  // Continuous horizontal heading for zeroing frame 0 without touching gravity pitch/roll
  const worldYawDeg = wrapDeg180(radToDeg(Math.atan2(rawWorld[2], rawWorld[8])));
  const yawZero = yawZeroWorldDeg ?? worldYawDeg;

  const yz = degToRad(-yawZero);
  const cy = Math.cos(yz);
  const sy = Math.sin(yz);
  const rotY: Mat3 = [
    cy, 0, sy,
    0, 1, 0,
    -sy, 0, cy,
  ];
  const rotCamToWorld = orthonormalizeMat3(multiplyMat3(rotY, rawWorld));
  const euler = rotMatrixToEuler(rotCamToWorld);

  return {
    yawDeg: euler.yawDeg,
    pitchDeg: euler.pitchDeg,
    rollDeg: euler.rollDeg,
    worldYawDeg,
    rotCamToWorld,
  };
}

