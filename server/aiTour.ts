import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  PropertyTour3D,
  PropertyType,
  ShotAnalysisResult,
  TourShotPrompt,
} from '../src/types.ts';
import {
  type CapturedRoomInput,
  type TourPlanInput,
  buildArchitecturalTourLayout,
  normalizeCapturePlan,
  normalizeTour3D,
} from '../src/utils/tour3dLogic.ts';

export class AiTourError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'AiTourError';
    this.statusCode = statusCode;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiTourError(
      'سرویس هوش مصنوعی عکاسی و مدل سه‌بعدی هنوز به کلید API متصل نشده است. پس از ثبت GEMINI_API_KEY در تنظیمات Secrets، تحلیل هوشمند فعال می‌شود؛ همچنین می‌توانید اکنون با حالت استاندارد ادامه دهید.',
      503
    );
  }

  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function classifyGeminiError(err: unknown): AiTourError {
  if (err instanceof AiTourError) return err;
  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return new AiTourError(
      'کلید هوش مصنوعی معتبر نیست یا دسترسی آن تأیید نشده است. لطفاً کلید GEMINI_API_KEY را در تنظیمات بررسی کنید.',
      401
    );
  }

  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new AiTourError(
      'سقف درخواست‌های لحظه‌ای سرویس هوش مصنوعی تکمیل شده است. لطفاً کمی بعد دوباره تلاش کنید یا از حالت استاندارد استفاده نمایید.',
      429
    );
  }

  return new AiTourError(
    'ارتباط با سرویس تحلیل هوشمند عکس با اختلال مواجه شد. می‌توانید دوباره تلاش کنید یا با حالت استاندارد ادامه دهید.',
    502
  );
}

const CAPTURE_PLAN_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    guidanceSummary: {
      type: Type.STRING,
      description: 'یک جمله راهنمای کلی فارسی و صمیمی درباره نحوه عکاسی با دوربین موبایل برای ساخت تور سه‌بعدی این ملک.',
    },
    shots: {
      type: Type.ARRAY,
      description: 'فهرست ۳ تا ۶ نقطه کلیدی برای عکاسی مرحله‌به‌مرحله با دوربین از ملک.',
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING, description: 'شناسه کوتاه انگلیسی مثل shot-living' },
          roomName: { type: Type.STRING, description: 'نام فضای فارسی مثل پذیرایی و نشیمن اصلی' },
          kind: {
            type: Type.STRING,
            description:
              'یکی از مقادیر دقیق: living, kitchen, bedroom, master_bedroom, bathroom, hallway, courtyard, balcony, facade, shop_floor, office_room',
          },
          required: { type: Type.BOOLEAN },
          instruction: {
            type: Type.STRING,
            description: 'دستورالعمل دقیق و ساده فارسی که مالک کجا بایستد و دوربین را به چه سمتی بگیرد.',
          },
          angleTip: { type: Type.STRING, description: 'نکته کوتاه زاویه و ارتفاع دوربین به فارسی.' },
          lightingTip: { type: Type.STRING, description: 'نکته کوتاه نورپردازی و پرده‌ها به فارسی.' },
        },
        required: ['id', 'roomName', 'kind', 'required', 'instruction', 'angleTip', 'lightingTip'],
      },
    },
  },
  required: ['guidanceSummary', 'shots'],
};

const SHOT_ANALYSIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    approved: {
      type: Type.BOOLEAN,
      description: 'آیا عکس ثبت‌شده برای قرارگیری در تور سه‌بعدی و نمایش به خریداران مناسب و واضح است؟',
    },
    qualityLabel: {
      type: Type.STRING,
      description: 'دقیقاً یکی از این سه مقدار: عالی | خوب | نیازمند تکرار',
    },
    feedback: {
      type: Type.STRING,
      description: 'بازخورد کوتاه و کاربردی به زبان فارسی (حداکثر ۲ جمله) درباره کادربندی، نور و ویژگی دیده‌شده در تصویر.',
    },
    detectedFeatures: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '۲ تا ۴ ویژگی کوتاه فارسی دیده‌شده در عکس (مثل نور طبیعی، کابینت روشن، کف سرامیک).',
    },
    estimatedWidthM: {
      type: Type.NUMBER,
      description: 'برآورد عرض اتاق به متر (عددی بین ۲.۲ تا ۹).',
    },
    estimatedDepthM: {
      type: Type.NUMBER,
      description: 'برآورد عمق اتاق به متر (عددی بین ۲.۰ تا ۸).',
    },
    dominantTone: {
      type: Type.STRING,
      description: 'دقیقاً یکی از مقادیر: warm_cream, light_stone, wood_warm, cool_white, terracotta',
    },
  },
  required: [
    'approved',
    'qualityLabel',
    'feedback',
    'detectedFeatures',
    'estimatedWidthM',
    'estimatedDepthM',
    'dominantTone',
  ],
};

const TOUR_SYNTHESIS_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    architecturalSummary: {
      type: Type.STRING,
      description: 'خلاصه معماری جذاب و واقعی ۱ تا ۲ جمله‌ای فارسی از پلان سه‌بعدی ساخته‌شده برای نمایش به خریداران.',
    },
    rooms: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          roomName: { type: Type.STRING },
          estimatedWidthM: { type: Type.NUMBER },
          estimatedDepthM: { type: Type.NUMBER },
          dominantTone: {
            type: Type.STRING,
            description: 'warm_cream | light_stone | wood_warm | cool_white | terracotta',
          },
          aiSummary: {
            type: Type.STRING,
            description: 'توضیح کوتاه ۱ جمله‌ای فارسی درباره این اتاق برای خریدار.',
          },
        },
        required: ['id', 'roomName', 'estimatedWidthM', 'estimatedDepthM', 'dominantTone', 'aiSummary'],
      },
    },
  },
  required: ['architecturalSummary', 'rooms'],
};

const VALID_TONES = new Set<ShotAnalysisResult['dominantTone']>([
  'warm_cream',
  'light_stone',
  'wood_warm',
  'cool_white',
  'terracotta',
]);

export async function generateTourCapturePlan(
  input: TourPlanInput
): Promise<{ shots: TourShotPrompt[]; guidanceSummary: string }> {
  const ai = getGeminiClient();

  const prompt = `شما کارشناس عکاسی معماری و ساخت تور سه‌بعدی برای سامانه «املاک بام یزد» هستید.
بر اساس مشخصات زیر، فهرست مرحله‌به‌مرحله نقاطی را که مالک باید با دوربین گوشی از ملک عکاسی کند به زبان فارسی روان و دقیق مشخص کنید:
- نوع ملک: ${input.propertyType}
- عنوان تقریبی: ${input.title || 'ملک جدید در یزد'}
- متراژ بنا: ${input.buildingArea ?? 'نامشخص'} متر
- متراژ زمین: ${input.landArea ?? 'نامشخص'} متر
- تعداد خواب: ${input.bedrooms ?? 'نامشخص'}
- تعداد سرویس: ${input.bathrooms ?? 'نامشخص'}
- امکانات ثبت‌شده: ${(input.amenities ?? []).join('، ') || 'ندارد'}

دستورالعمل هر اتاق باید دقیقاً بگوید مالک کجا بایستد و دوربین را به کدام سمت بگیرد تا مدل سه‌بعدی دقیق ساخته شود.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: CAPTURE_PLAN_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const rawText = (response.text ?? '').trim();
    const parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    const shots = normalizeCapturePlan(parsed.shots, input);
    const guidanceSummary =
      typeof parsed.guidanceSummary === 'string' && parsed.guidanceSummary.trim().length >= 8
        ? parsed.guidanceSummary.trim().slice(0, 220)
        : 'دوربین را افقی نگه دارید و به ترتیب از هر فضا یک تصویر واضح بگیرید تا مدل سه‌بعدی ملک ساخته شود.';

    return { shots, guidanceSummary };
  } catch (err) {
    throw classifyGeminiError(err);
  }
}

export async function analyzeCapturedRoomShot(params: {
  imageDataUrl: string;
  shot: TourShotPrompt;
  propertyType: PropertyType;
}): Promise<ShotAnalysisResult> {
  const ai = getGeminiClient();

  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
    params.imageDataUrl.trim()
  );
  if (!match) {
    throw new AiTourError('فرمت تصویر ارسالی معتبر نیست. لطفاً دوباره با دوربین عکاسی کنید.', 400);
  }

  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64Data = match[2];

  const prompt = `شما کارشناس تحلیل تصاویر معماری برای ساخت تور سه‌بعدی در املاک بام یزد هستید.
این تصویر توسط مالک برای فضای «${params.shot.roomName}» (نوع فضا: ${params.shot.kind}، نوع ملک: ${params.propertyType}) ثبت شده است.
لطفاً تصویر را واقعی بررسی کنید:
1. آیا نور، وضوح و کادر برای نمایش به خریداران و ساخت نمای سه‌بعدی مناسب است؟ (اگر خیلی تاریک، تار یا نامرتبط بود approved=false و qualityLabel="نیازمند تکرار" بدهید و دقیق بگویید چه تغییری لازم است).
2. ابعاد تقریبی عرض و عمق این فضا را به متر تخمین بزنید.
3. طیف رنگی غالب دیوار و کف فضا را تشخیص دهید و ۲ تا ۴ ویژگی واقعی دیده‌شده در عکس را به فارسی بنویسید.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType, data: base64Data } },
            { text: prompt },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: SHOT_ANALYSIS_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const rawText = (response.text ?? '').trim();
    const parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};

    const qualityRaw = String(parsed.qualityLabel ?? '').trim();
    const qualityLabel: ShotAnalysisResult['qualityLabel'] =
      qualityRaw === 'عالی' || qualityRaw === 'خوب' || qualityRaw === 'نیازمند تکرار'
        ? qualityRaw
        : parsed.approved === false
          ? 'نیازمند تکرار'
          : 'خوب';

    const toneRaw = String(parsed.dominantTone ?? '').trim() as ShotAnalysisResult['dominantTone'];
    const dominantTone: ShotAnalysisResult['dominantTone'] = VALID_TONES.has(toneRaw)
      ? toneRaw
      : 'warm_cream';

    const estimatedWidthM = Math.max(2.2, Math.min(9.0, Number(parsed.estimatedWidthM) || 4.2));
    const estimatedDepthM = Math.max(2.0, Math.min(8.0, Number(parsed.estimatedDepthM) || 3.6));

    return {
      approved: typeof parsed.approved === 'boolean' ? parsed.approved : qualityLabel !== 'نیازمند تکرار',
      qualityLabel,
      feedback:
        typeof parsed.feedback === 'string' && parsed.feedback.trim().length >= 5
          ? parsed.feedback.trim().slice(0, 260)
          : 'تصویر با وضوح مناسب ثبت شد و برای ساخت نمای سه‌بعدی قابل استفاده است.',
      detectedFeatures: Array.isArray(parsed.detectedFeatures)
        ? parsed.detectedFeatures
            .filter((f): f is string => typeof f === 'string' && f.trim().length > 0)
            .map((f) => f.trim().slice(0, 40))
            .slice(0, 4)
        : ['کادربندی استاندارد'],
      estimatedWidthM: Math.round(estimatedWidthM * 10) / 10,
      estimatedDepthM: Math.round(estimatedDepthM * 10) / 10,
      dominantTone,
    };
  } catch (err) {
    throw classifyGeminiError(err);
  }
}

export async function synthesizeTour3DModel(params: {
  propertyType: PropertyType;
  title?: string;
  buildingArea?: number;
  capturedRooms: CapturedRoomInput[];
}): Promise<PropertyTour3D> {
  if (!params.capturedRooms.length) {
    throw new AiTourError('حداقل دو فضای عکاسی‌شده برای ساخت مدل سه‌بعدی لازم است.', 400);
  }

  const ai = getGeminiClient();

  const roomsText = params.capturedRooms
    .map(
      (r, idx) =>
        `${idx + 1}. id=${r.id} | نام=${r.roomName} | نوع=${r.kind} | عرض تقریبی=${r.estimatedWidthM ?? 'نامشخص'}م | عمق=${r.estimatedDepthM ?? 'نامشخص'}م | ویژگی‌ها=${(r.detectedFeatures ?? []).join('، ') || 'ندارد'}`
    )
    .join('\n');

  const prompt = `شما معمار ارشد مدل‌سازی سه‌بعدی در سامانه «املاک بام یزد» هستید.
بر اساس اتاق‌های عکاسی‌شده زیر از یک «${params.propertyType}» (${params.title || 'ملک در یزد'}، متراژ بنا: ${params.buildingArea ?? 'نامشخص'} متر)، ابعاد مهندسی متناسب و توضیح کوتاه فارسی هر اتاق و خلاصه معماری کل خانه را تولید کنید:
${roomsText}

شناسه دقیق (id) هر اتاق را بدون تغییر برگردانید.`;

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: TOUR_SYNTHESIS_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const rawText = (response.text ?? '').trim();
    const parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
    const aiRoomsMap = new Map<string, Record<string, unknown>>();

    if (Array.isArray(parsed.rooms)) {
      for (const item of parsed.rooms) {
        if (item && typeof item === 'object' && typeof (item as { id?: string }).id === 'string') {
          aiRoomsMap.set((item as { id: string }).id, item as Record<string, unknown>);
        }
      }
    }

    const enriched: CapturedRoomInput[] = params.capturedRooms.map((orig) => {
      const match = aiRoomsMap.get(orig.id);
      if (!match) return orig;
      const toneCandidate = String(match.dominantTone ?? '') as ShotAnalysisResult['dominantTone'];
      return {
        ...orig,
        roomName:
          typeof match.roomName === 'string' && match.roomName.trim().length >= 2
            ? match.roomName.trim().slice(0, 48)
            : orig.roomName,
        estimatedWidthM: Number.isFinite(Number(match.estimatedWidthM))
          ? Number(match.estimatedWidthM)
          : orig.estimatedWidthM,
        estimatedDepthM: Number.isFinite(Number(match.estimatedDepthM))
          ? Number(match.estimatedDepthM)
          : orig.estimatedDepthM,
        dominantTone: VALID_TONES.has(toneCandidate) ? toneCandidate : orig.dominantTone,
        aiSummary:
          typeof match.aiSummary === 'string' && match.aiSummary.trim().length >= 6
            ? match.aiSummary.trim().slice(0, 200)
            : orig.aiSummary,
      };
    });

    const built = buildArchitecturalTourLayout({
      rooms: enriched,
      generatedBy: 'ai',
      architecturalSummary:
        typeof parsed.architecturalSummary === 'string' ? parsed.architecturalSummary : undefined,
    });

    return normalizeTour3D(built, built) ?? built;
  } catch (err) {
    throw classifyGeminiError(err);
  }
}
