import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpLeft,
  Calendar,
  Compass,
  MapPin,
  Phone,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useApp } from '../context/AppContext';
import type { DealType, PropertyType } from '../types';
import {
  AI_STARTER_PROMPTS,
  type AiChatMessage,
  type AiQuickNeedInput,
  buildQuickNeedMessage,
} from '../utils/aiConsultantLogic';
import {
  BRAND_ADVISORS_PUBLIC,
  DEAL_TYPE_LABELS,
  PROPERTY_TYPE_LABELS,
  formatNumberFa,
  formatPropertyPrimaryPrice,
  getPrimaryArea,
  serializeFiltersToQuery,
  toPersianDigits,
} from '../utils/propertyLogic';

function createWelcomeMessage(): AiChatMessage {
  return {
    id: 'ai-welcome',
    role: 'assistant',
    content:
      'سلام! مشاور هوشمند بام یزد هستم. بودجه، محله موردنظرتان در یزد یا نوع ملک (آپارتمان، ویلا، زمین، رهن و اجاره) را بگویید تا بهترین گزینه‌های واقعی را پیشنهاد دهم.',
    quickReplies: [...AI_STARTER_PROMPTS.slice(0, 3)],
    createdAt: new Date().toISOString(),
  };
}

export function AiConsultantWidget() {
  const {
    properties,
    neighborhoods,
    advisors,
    navigate,
    openViewingModal,
    openAdvisorModal,
    aiConsultantOpen,
    openAiConsultant,
    closeAiConsultant,
    pathname,
  } = useApp();

  const [messages, setMessages] = useState<AiChatMessage[]>([createWelcomeMessage()]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [showQuickBuilder, setShowQuickBuilder] = useState(false);
  const [quickNeed, setQuickNeed] = useState<AiQuickNeedInput>({
    dealType: 'sale',
    propertyType: '',
    neighborhood: '',
    budgetText: '',
  });

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (aiConsultantOpen && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, aiConsultantOpen]);

  useEffect(() => {
    if (aiConsultantOpen) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 140);
      return () => window.clearTimeout(t);
    }
  }, [aiConsultantOpen]);

  useEffect(() => {
    if (!aiConsultantOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAiConsultant();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aiConsultantOpen, closeAiConsultant]);

  if (pathname.startsWith('/admin')) return null;

  const primaryAdvisor = advisors[0] || BRAND_ADVISORS_PUBLIC[0];
  const secondaryAdvisor = advisors[1] || BRAND_ADVISORS_PUBLIC[1];

  const sendMessage = async (textRaw: string) => {
    const text = textRaw.trim();
    if (!text || loading) return;

    const userMsg: AiChatMessage = {
      id: `usr-${Date.now()}`,
      role: 'user',
      content: text,
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setShowQuickBuilder(false);
    setLoading(true);

    try {
      const conversationPayload = nextHistory
        .filter((m) => !m.isError && m.id !== 'ai-welcome')
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await api.askAiConsultant(conversationPayload);

      const aiMsg: AiChatMessage = {
        id: `ai-${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        recommendedPropertyIds: res.recommendedPropertyIds,
        suggestedFilters: res.suggestedFilters,
        quickReplies: res.quickReplies,
        suggestViewing: res.suggestViewing,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      const errorText =
        err instanceof Error
          ? err.message
          : 'ارتباط با مشاور هوشمند برقرار نشد. لطفاً دوباره تلاش کنید.';
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: errorText,
          suggestViewing: true,
          isError: true,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleQuickSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    sendMessage(buildQuickNeedMessage(quickNeed));
  };

  const handleReset = () => {
    setMessages([createWelcomeMessage()]);
    setInput('');
    setShowQuickBuilder(false);
  };

  return (
    <>
      {/* Sleek Frosted Porcelain Launcher: visible on desktop; hidden on mobile pages with bottom bars/CTAs */}
      {!aiConsultantOpen && (
        <button
          type="button"
          onClick={openAiConsultant}
          aria-label="باز کردن مشاور هوشمند املاک بام یزد"
          data-testid="ai-consultant-trigger"
          className="hidden lg:inline-flex fixed left-6 bottom-6 z-40 h-11 px-4 rounded-xl bg-white/95 hover:bg-white backdrop-blur-xl text-[#18181B] border border-[#E5E5E0] hover:border-[#9A7B3E] shadow-[0_12px_28px_-12px_rgba(38,33,28,0.22)] items-center justify-start gap-2.5 transition-all hover:-translate-y-0.5"
        >
          <span className="w-6 h-6 rounded-lg bg-[#F4F4F2] border border-[#D4D4CE] flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-[#7D622D]" />
          </span>
          <span className="hidden sm:inline text-xs font-bold text-[#18181B] whitespace-nowrap">
            مشاور هوشمند
          </span>
        </button>
      )}

      {/* Mobile Half-Screen Backdrop Scrim */}
      {aiConsultantOpen && (
        <div
          aria-hidden="true"
          onClick={closeAiConsultant}
          className="sm:hidden fixed inset-0 z-40 bg-[#18181B]/48 backdrop-blur-[1px]"
        />
      )}

      {/* Compact Desktop Corner Card (380x480) & Ergonomic Mobile Half-Sheet (58vh) */}
      {aiConsultantOpen && (
        <section
          role="dialog"
          aria-modal="false"
          aria-label="مشاور هوشمند املاک بام یزد"
          data-testid="ai-consultant-popup"
          className="fixed z-50 inset-x-0 bottom-0 h-[58vh] min-h-[360px] max-h-[520px] rounded-t-[26px] sm:inset-x-auto sm:left-6 sm:bottom-6 sm:w-[388px] sm:h-[495px] sm:min-h-0 sm:max-h-[70vh] sm:rounded-2xl bg-[#F7F7F5] border border-[#E5E5E0] shadow-[0_24px_60px_-20px_rgba(38,33,28,0.28)] flex flex-col overflow-hidden"
        >
          {/* Mobile Sheet Handle */}
          <div className="sm:hidden pt-2 pb-0.5 flex justify-center bg-white shrink-0">
            <span className="w-9 h-1 rounded-full bg-[#D4D4CE]" />
          </div>

          {/* Airy Porcelain & Champagne Header */}
          <header className="bg-white text-[#18181B] px-4 py-3 flex items-center justify-between gap-2 shrink-0 border-b border-[#ECECE9]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#F4F4F2] border border-[#D4D4CE] flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-[#7D622D]" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[13px] font-extrabold text-[#18181B] truncate">
                  مشاور هوشمند بام یزد
                </h2>
                <p className="text-[10px] text-[#7D622D] font-medium truncate">
                  پیشنهاد ملک بر اساس بودجه و محله یزد
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setShowQuickBuilder((v) => !v)}
                title="نیازسنجی سریع"
                aria-label="نیازسنجی سریع بودجه و محله"
                className={`h-8 px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-colors border ${
                  showQuickBuilder
                    ? 'gold-gradient-bright border-transparent text-[#18181B]'
                    : 'bg-[#F4F4F2] hover:bg-[#E5E5E0] border-[#E5E5E0] text-[#27272A]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>فیلتر</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                title="شروع گفتگوی جدید"
                aria-label="شروع گفتگوی جدید"
                className="w-8 h-8 rounded-lg bg-[#F4F4F2] hover:bg-[#E5E5E0] text-[#52525B] flex items-center justify-center transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={closeAiConsultant}
                aria-label="بستن مشاور هوشمند"
                className="w-8 h-8 rounded-lg bg-[#F4F4F2] hover:bg-[#E5E5E0] text-[#52525B] flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Compact Collapsible Need Builder */}
          {showQuickBuilder && (
            <form
              onSubmit={handleQuickSubmit}
              className="p-3 bg-[#F7F7F5] border-b border-[#E5E5E0] space-y-2 shrink-0"
            >
              <div className="grid grid-cols-2 gap-2">
                <select
                  aria-label="نوع معامله در نیازسنجی"
                  value={quickNeed.dealType || ''}
                  onChange={(e) =>
                    setQuickNeed((prev) => ({ ...prev, dealType: e.target.value as DealType | '' }))
                  }
                  className="select-luxury h-9 text-xs"
                >
                  <option value="">نوع معامله</option>
                  {(Object.keys(DEAL_TYPE_LABELS) as DealType[]).map((k) => (
                    <option key={k} value={k}>
                      {DEAL_TYPE_LABELS[k]}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="نوع ملک در نیازسنجی"
                  value={quickNeed.propertyType || ''}
                  onChange={(e) =>
                    setQuickNeed((prev) => ({
                      ...prev,
                      propertyType: e.target.value as PropertyType | '',
                    }))
                  }
                  className="select-luxury h-9 text-xs"
                >
                  <option value="">نوع ملک</option>
                  {(Object.keys(PROPERTY_TYPE_LABELS) as PropertyType[]).map((k) => (
                    <option key={k} value={k}>
                      {PROPERTY_TYPE_LABELS[k]}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="محله در نیازسنجی"
                  value={quickNeed.neighborhood || ''}
                  onChange={(e) =>
                    setQuickNeed((prev) => ({ ...prev, neighborhood: e.target.value }))
                  }
                  className="select-luxury h-9 text-xs"
                >
                  <option value="">همه محله‌ها</option>
                  {neighborhoods.map((nb) => (
                    <option key={nb.id} value={nb.name}>
                      {nb.name}
                    </option>
                  ))}
                </select>

                <input
                  type="text"
                  aria-label="محدوده بودجه"
                  value={quickNeed.budgetText || ''}
                  onChange={(e) =>
                    setQuickNeed((prev) => ({ ...prev, budgetText: e.target.value }))
                  }
                  placeholder="بودجه (مثلاً ۱۰ میلیارد)"
                  className="input-luxury h-9 px-2.5 text-xs"
                />
              </div>
              <button type="submit" disabled={loading} className="btn-primary w-full h-9 text-xs">
                دریافت پیشنهاد ملک
              </button>
            </form>
          )}

          {/* Conversation Stream */}
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#F7F7F5]"
          >
            {messages.map((msg, index) => {
              const isUser = msg.role === 'user';
              const isLatest = index === messages.length - 1;
              const matchedProperties = (msg.recommendedPropertyIds || [])
                .map((id) => properties.find((p) => p.id === id))
                .filter((p): p is NonNullable<typeof p> => Boolean(p));

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col gap-2 ${isUser ? 'items-start' : 'items-end'}`}
                >
                  <div
                    className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs leading-6 whitespace-pre-line ${
                      isUser
                        ? 'bg-[#F4F4F2] border border-[#E5E5E0] text-[#18181B] font-medium rounded-tr-sm'
                        : msg.isError
                        ? 'bg-[#FFF5F5] border border-[#E5B4B4] text-[#7D2223] rounded-tl-sm'
                        : 'bg-white border border-[#E5E5E0] text-[#18181B] rounded-tl-sm shadow-[0_1px_3px_rgba(38,33,28,0.04)]'
                    }`}
                  >
                    {msg.content}
                  </div>

                  {/* Recommended Properties */}
                  {matchedProperties.length > 0 && (
                    <div className="w-[90%] space-y-1.5">
                      {matchedProperties.map((prop) => {
                        const area = getPrimaryArea(prop);
                        return (
                          <button
                            key={prop.id}
                            type="button"
                            onClick={() => {
                              navigate(`/property/${prop.slug || prop.id}`);
                              closeAiConsultant();
                            }}
                            className="w-full p-2 rounded-2xl bg-white hover:bg-[#FAFAFA] border border-[#E5E5E0] hover:border-[#9A7B3E] flex items-center gap-2.5 text-right transition-colors shadow-xs"
                          >
                            {prop.images[0] && (
                              <img
                                src={prop.images[0].url}
                                alt={prop.title}
                                referrerPolicy="no-referrer"
                                className="w-14 h-12 rounded-xl object-cover shrink-0 bg-[#F4F4F2]"
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="text-xs font-extrabold text-[#18181B] truncate">
                                {prop.title}
                              </div>
                              <div className="text-[11px] text-[#71717A] flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-[#9A7B3E] shrink-0" />
                                <span className="truncate">{prop.neighborhood}</span>
                                {area && (
                                  <span className="tabular-nums">· {formatNumberFa(area)} متر</span>
                                )}
                              </div>
                              <div className="text-xs font-extrabold text-[#7D622D] tabular-nums">
                                {formatPropertyPrimaryPrice(prop)}
                              </div>
                            </div>
                            <ArrowUpLeft className="w-4 h-4 text-[#18181B] shrink-0" />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Map Filter Handoff */}
                  {msg.suggestedFilters && Object.keys(msg.suggestedFilters).length > 0 && (
                    <div className="w-[90%]">
                      <button
                        type="button"
                        onClick={() => {
                          const qs = serializeFiltersToQuery(msg.suggestedFilters!);
                          navigate(qs ? `/search?${qs}` : '/search');
                          closeAiConsultant();
                        }}
                        className="btn-secondary w-full h-9 px-3 text-[11px]"
                      >
                        <Compass className="w-3.5 h-3.5 text-[#9A7B3E]" />
                        <span>مشاهده موارد مشابه روی نقشه</span>
                      </button>
                    </div>
                  )}

                  {/* Advisor & Viewing Handoff */}
                  {msg.suggestViewing && (
                    <div className="w-[90%] p-2.5 rounded-2xl bg-white border border-[#E5E5E0] space-y-2">
                      <button
                        type="button"
                        onClick={() => {
                          closeAiConsultant();
                          openViewingModal();
                        }}
                        className="btn-accent w-full h-9 text-xs"
                      >
                        <Calendar className="w-3.5 h-3.5" />
                        <span>ثبت درخواست بازدید</span>
                      </button>
                      <div className="grid grid-cols-2 gap-1.5">
                        {[primaryAdvisor, secondaryAdvisor].map((adv) => (
                          <button
                            key={adv.id}
                            type="button"
                            onClick={() => openAdvisorModal(adv)}
                            className="h-8 px-2 rounded-full bg-[#F7F7F5] hover:bg-[#F4F4F2] text-[11px] font-bold text-[#18181B] flex items-center justify-center gap-1 truncate transition-colors"
                          >
                            <Phone className="w-3 h-3 text-[#9A7B3E] shrink-0" />
                            <span className="truncate">{adv.fullName}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Quick Replies */}
                  {!isUser && isLatest && !loading && msg.quickReplies && msg.quickReplies.length > 0 && (
                    <div className="w-full flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 pt-0.5">
                      {msg.quickReplies.map((qr) => (
                        <button
                          key={qr}
                          type="button"
                          onClick={() => sendMessage(qr)}
                          className="shrink-0 px-3 py-1.5 rounded-full bg-white hover:bg-[#F7F7F5] border border-[#E5E5E0] hover:border-[#9A7B3E] text-[11px] font-semibold text-[#18181B] transition-colors whitespace-nowrap"
                        >
                          {qr}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {loading && (
              <div className="flex justify-end">
                <div className="px-3.5 py-2 rounded-2xl rounded-tl-sm bg-white border border-[#E5E5E0] text-xs text-[#71717A] flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#18181B] animate-pulse" />
                  <span>در حال بررسی فایل‌های یزد...</span>
                </div>
              </div>
            )}
          </div>

          {/* Slim Input Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              sendMessage(input);
            }}
            className="p-2.5 bg-[#FAFAFA] border-t border-[#E5E5E0] flex items-center gap-2 shrink-0"
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading}
              placeholder="بودجه، محله یا نوع ملک را بنویسید..."
              aria-label="پیام به مشاور هوشمند املاک"
              className="input-luxury flex-1 h-10 px-3.5 rounded-full text-xs sm:text-[13px]"
            />
            <button
              type="submit"
              disabled={loading || !input.trim()}
              aria-label="ارسال پیام"
              className="btn-primary w-10 h-10 !p-0 !rounded-full flex items-center justify-center shrink-0 disabled:opacity-45"
            >
              <Send className="w-4 h-4 text-[#18181B]" />
            </button>
          </form>

          {/* Compact Clickable Advisor Bar */}
          <div className="px-3.5 py-2 bg-[#F7F7F5] border-t border-[#E5E5E0] flex items-center justify-between gap-2 text-[11px] text-[#71717A] shrink-0">
            <span className="truncate">مشاوره مستقیم:</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openAdvisorModal(primaryAdvisor)}
                className="font-bold text-[#18181B] hover:text-[#18181B] transition-colors inline-flex items-center gap-1"
              >
                <span>{primaryAdvisor.fullName}</span>
                <span className="text-[#71717A] tabular-nums hidden sm:inline" dir="ltr">
                  ({toPersianDigits(primaryAdvisor.phone)})
                </span>
              </button>
              <span className="text-[#D4D4D8]" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => openAdvisorModal(secondaryAdvisor)}
                className="font-bold text-[#18181B] hover:text-[#18181B] transition-colors"
              >
                {secondaryAdvisor.fullName}
              </button>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
