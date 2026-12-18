import { clamp } from './captureMath';
import { detectDoorwayCandidates } from './featureVision';

export interface SemanticSuggestion {
  id: string;
  kind: 'doorway' | 'window_glare';
  yawDeg: number;
  pitchDeg: number;
  confidence: number;
  confirmed: false;
  labelFa: string;
}

export interface SceneSemanticCues {
  analyzedAt: string;
  doorwayCandidates: SemanticSuggestion[];
  glareZones: SemanticSuggestion[];
  floorClearanceScore: number;
}

/**
 * Pure semantic cue analyzer separated strictly from geometric projection/bundle adjustment.
 * Every suggestion starts unconfirmed (`confirmed: false`) and never alters camera poses or auto-links rooms.
 */
export function extractSceneSemanticCues(
  equiRgba: Uint8ClampedArray,
  width: number,
  height: number
): SceneSemanticCues {
  const doorwayYaws = detectDoorwayCandidates(equiRgba, width, height);
  const doorwayCandidates: SemanticSuggestion[] = doorwayYaws.map((yawDeg, idx) => ({
    id: `sem-door-${idx}-${Math.round(yawDeg)}`,
    kind: 'doorway',
    yawDeg,
    pitchDeg: -5,
    confidence: Number((0.72 - idx * 0.1).toFixed(2)),
    confirmed: false,
    labelFa: 'احتمال درگاه / خروجی',
  }));

  // Detect strong overexposed window/glare zones along mid-band (18 bins = 20° each)
  const glareBins = 18;
  const glareZones: SemanticSuggestion[] = [];
  const yTop = Math.floor(height * 0.25);
  const yBot = Math.floor(height * 0.65);

  for (let b = 0; b < glareBins; b++) {
    const xStart = Math.floor((b / glareBins) * width);
    const xEnd = Math.floor(((b + 1) / glareBins) * width);
    let brightPixels = 0;
    let total = 0;
    for (let y = yTop; y < yBot; y += 3) {
      for (let x = xStart; x < xEnd; x += 3) {
        const i = (y * width + x) * 4;
        const lum = 0.299 * equiRgba[i] + 0.587 * equiRgba[i + 1] + 0.114 * equiRgba[i + 2];
        if (lum >= 242) brightPixels++;
        total++;
      }
    }
    const ratio = total > 0 ? brightPixels / total : 0;
    if (ratio >= 0.42) {
      const yawDeg = Math.round(((b + 0.5) / glareBins) * 360 - 180);
      glareZones.push({
        id: `sem-glare-${b}`,
        kind: 'window_glare',
        yawDeg,
        pitchDeg: 4,
        confidence: Number(clamp(ratio, 0.4, 0.99).toFixed(2)),
        confirmed: false,
        labelFa: 'بازتاب نور / پنجره شدید',
      });
    }
  }

  // Estimate lower floor visual smoothness / openness
  const floorStart = Math.floor(height * 0.62);
  const floorEnd = Math.floor(height * 0.88);
  let floorLumaSum = 0;
  let floorCount = 0;
  for (let y = floorStart; y < floorEnd; y += 4) {
    for (let x = 0; x < width; x += 6) {
      const i = (y * width + x) * 4;
      const lum = 0.299 * equiRgba[i] + 0.587 * equiRgba[i + 1] + 0.114 * equiRgba[i + 2];
      if (lum > 24) {
        floorLumaSum += lum;
        floorCount++;
      }
    }
  }
  const floorMean = floorCount > 0 ? floorLumaSum / floorCount : 0;
  const floorClearanceScore = Math.round(clamp((floorMean / 150) * 100, 10, 100));

  return {
    analyzedAt: new Date().toISOString(),
    doorwayCandidates,
    glareZones: glareZones.slice(0, 3),
    floorClearanceScore,
  };
}
