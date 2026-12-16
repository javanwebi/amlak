import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { AdvisorRecord, NeighborhoodRecord, PublicProperty } from '../src/types.ts';
import {
  type AiConsultantResponse,
  buildAiConsultantSystemInstruction,
  sanitizeAiConsultantResponse,
  serializeInventoryForAi,
} from '../src/utils/aiConsultantLogic.ts';

export interface ConsultantConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

export class AiConsultantError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = 'AiConsultantError';
    this.statusCode = statusCode;
  }
}

const CONSULTANT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description: 'پاسخ مشاوره‌ای دقیق، صمیمی، کوتاه و کاربردی به زبان فارسی برای مشتری املاک بام یزد.',
    },
    recommendedPropertyIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        'فهرست شناسه‌های (id) دقیق آگهی‌های موجود و منتشرشده در فهرست ارسالی که با نیاز کاربر همخوانی دارند (حداکثر ۴ مورد). هرگز شناسه ساختگی نگذارید.',
    },
    suggestedFilters: {
      type: Type.OBJECT,
      description: 'فیلتر جستجوی پیشنهادی برای انتقال کاربر به صفحه جستجو و نقشه در صورت مشخص بودن معیارها.',
      properties: {
        dealType: {
          type: Type.STRING,
          description: 'یکی از مقادیر: sale, rent, full_mortgage, presale, exchange',
        },
        propertyType: {
          type: Type.STRING,
          description: 'یکی از مقادیر: apartment, house, villa, land, old_house, shop, office, garden, other',
        },
        neighborhood: {
          type: Type.STRING,
          description: 'نام دقیق محله در یزد (مثلاً صفائیه، آزادشهر، بلوار مدرس)',
        },
        minPrice: {
          type: Type.NUMBER,
          description: 'حداقل قیمت یا ودیعه به تومان (عدد صحیح)',
        },
        maxPrice: {
          type: Type.NUMBER,
          description: 'حداکثر قیمت یا ودیعه به تومان (عدد صحیح)',
        },
        minArea: {
          type: Type.NUMBER,
          description: 'حداقل متراژ به متر مربع',
        },
        bedrooms: {
          type: Type.NUMBER,
          description: 'حداقل تعداد خواب',
        },
      },
    },
    quickReplies: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '۲ تا ۳ پیشنهاد کوتاه برای سوال یا اقدام بعدی کاربر به فارسی.',
    },
    suggestViewing: {
      type: Type.BOOLEAN,
      description: 'آیا پیشنهاد ثبت درخواست بازدید یا تماس با مشاوران انسانی بام یزد مفید است؟',
    },
  },
  required: ['reply', 'recommendedPropertyIds', 'quickReplies', 'suggestViewing'],
};

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new AiConsultantError(
      'سرویس مشاور هوشمند هنوز به کلید API متصل نشده است. پس از ثبت GEMINI_API_KEY در تنظیمات Secrets، مشاور هوشمند بلافاصله فعال خواهد شد.',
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

function classifyGeminiError(err: unknown): AiConsultantError {
  if (err instanceof AiConsultantError) return err;

  const rawMsg = err instanceof Error ? err.message : String(err);
  const lower = rawMsg.toLowerCase();

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403')
  ) {
    return new AiConsultantError(
      'کلید هوش مصنوعی معتبر نیست یا دسترسی آن تأیید نشده است. لطفاً کلید را در بخش Settings > Secrets بررسی کنید.',
      401
    );
  }

  if (lower.includes('resource_exhausted') || lower.includes('429') || lower.includes('quota')) {
    return new AiConsultantError(
      'سقف درخواست‌های لحظه‌ای سرویس هوش مصنوعی تکمیل شده است. لطفاً کمی بعد دوباره تلاش کنید.',
      429
    );
  }

  return new AiConsultantError(
    'در حال حاضر ارتباط با سرویس مشاور هوشمند با اختلال مواجه شد. لطفاً لحظه‌ای دیگر دوباره تلاش کنید یا با مشاوران بام یزد تماس بگیرید.',
    502
  );
}

export async function askRealEstateConsultant(params: {
  messages: ConsultantConversationTurn[];
  publishedProperties: PublicProperty[];
  neighborhoods: NeighborhoodRecord[];
  advisors: AdvisorRecord[];
}): Promise<AiConsultantResponse> {
  const ai = getGeminiClient();
  const inventoryText = serializeInventoryForAi(params.publishedProperties);
  const systemInstruction = buildAiConsultantSystemInstruction(
    params.neighborhoods,
    params.advisors,
    inventoryText
  );
  const validPropertyIds = new Set(params.publishedProperties.map((p) => p.id));

  const contents = params.messages.slice(-12).map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content.slice(0, 1200) }],
  }));

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: CONSULTANT_RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new AiConsultantError('پاسخی از سرویس هوش مصنوعی دریافت نشد.', 502);
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        // Fallback if model returned plain text despite JSON MIME
        parsed = { reply: rawText };
      }

      return sanitizeAiConsultantResponse(parsed, validPropertyIds);
    } catch (err) {
      lastError = err;
      const classified = classifyGeminiError(err);
      // Do not retry auth/config/quota errors
      if (classified.statusCode === 401 || classified.statusCode === 429 || classified.statusCode === 503) {
        throw classified;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
  }

  throw classifyGeminiError(lastError);
}
