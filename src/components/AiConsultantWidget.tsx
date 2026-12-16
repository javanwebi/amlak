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

  const isPropertyDetail = pathname.startsWith('/property/');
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
      {/* Sleek Launcher: Always visible on desktop; hidden on mobile Home/Search/Detail so cards stay spotless */}
      {!aiConsultantOpen && (
        <button
          type="button"
          onClick={openAiConsultant}
          aria-label="باز کردن مشاور هوشمند املاک بام یزد"
          data-testid="ai-consultant-trigger"
          className={`${
            isPropertyDetail || pathname === '/' || pathname === '/search'
              ? 'hidden lg:inline-flex'
              : 'inline-flex'
          } fixed left-3.5 sm:left-6 bottom-[82px] lg:bottom-6 z-40 h-11 w-11 sm:w-auto sm:h-12 sm:px-4 rounded-full bg-[#2C2118] hover:bg-[#1E1610] text-[#FCF8F3] border border-[#F4C43F]/55 shadow-[0_10px_28px_rgba(44,33,24,0.3)] items-center justify-center sm:justify-start gap-2.5 transition-all hover:-translate-y-0.5`}
        >
          <span className="w-7 h-7 rounded-full gold-gradient-bright flex items-center justify-center shrink-0">
            <Sparkles className="w-3.5 h-3.5 text-[#2A1D0D]" />
          </span>
          <span className="hidden sm:inline text-xs font-extrabold text-[#FCF8F3] whitespace-nowrap">
            مشاور هوشمند
          </span>
        </button>
      )}

      {/* Mobile Half-Screen Backdrop Scrim */}
      {aiConsultantOpen && (
        <div
          aria-hidden="true"
          onClick={closeAiConsultant}
          className="sm:hidden fixed inset-0 z-40 bg-[#241A12]/48 backdrop-blur-[1px]"
        />
      )}

      {/* Compact Desktop Corner Card (380x480) & Ergonomic Mobile Half-Sheet (58vh) */}
      {aiConsultantOpen && (
        <section
          role="dialog"
          aria-modal="false"
          aria-label="مشاور هوشمند املاک بام یزد"
          data-testid="ai-consultant-popup"
          className="fixed z-50 inset-x-0 bottom-0 h-[58vh] min-h-[360px] max-h-[520px] rounded-t-[28px] sm:inset-x-auto sm:left-6 sm:bottom-6 sm:w-[385px] sm:h-[490px] sm:min-h-0 sm:max-h-[70vh] sm:rounded-[24px] bg-[#FCF8F3] border border-[#E5D6C3] shadow-[0_24px_54px_rgba(44,33,24,0.28)] flex flex-col overflow-hidden"
        >
          {/* Mobile Sheet Handle */}
          <div className="sm:hidden pt-2 pb-0.5 flex justify-center bg-[#2C2118] shrink-0">
            <span className="w-9 h-1 rounded-full bg-white/30" />
          </div>

          {/* Warm Espresso & Gold Header */}
          <header className="bg-gradient-to-l from-[#2C2118] via-[#3A291B] to-[#241A12] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full gold-gradient-bright flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4 text-[#2A1D0D]" />
              </div>
              <div className="min-w-0">
                <h2 className="text-[13px] font-extrabold text-white truncate">
                  مشاور هوشمند بام یزد
                </h2>
                <p className="text-[10px] text-[#F5C74F] truncate">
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
                className={`h-8 px-2.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                  showQuickBuilder
                    ? 'gold-gradient-bright text-[#2A1D0D]'
                    : 'bg-white/10 hover:bg-white/18 text-white'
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
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/18 text-white flex items-center justify-center transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={closeAiConsultant}
                aria-label="بستن مشاور هوشمند"
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/18 text-white flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </header>

          {/* Compact Collapsible Need Builder */}
          {showQuickBuilder && (
            <form
              onSubmit={handleQuickSubmit}
              className="p-3 bg-[#F7EFE6] border-b border-[#EADBC8] space-y-2 shrink-0"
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
            className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#F7EFE6]"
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
                        ? 'gold-gradient-deep text-white rounded-tr-sm'
                        : msg.isError
                        ? 'bg-[#FFF5F5] border border-[#E5B4B4] text-[#7D2223] rounded-tl-sm'
                        : 'bg-white border border-[#EADBC8] text-[#2C2118] rounded-tl-sm shadow-xs'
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
                            className="w-full p-2 rounded-2xl bg-white hover:bg-[#FCF8F3] border border-[#EADBC8] hover:border-[#C69022] flex items-center gap-2.5 text-right transition-colors shadow-xs"
                          >
                            {prop.images[0] && (
                              <img
                                src={prop.images[0].url}
                                alt={prop.title}
                                referrerPolicy="no-referrer"
                                className="w-14 h-12 rounded-xl object-cover shrink-0 bg-[#EFE4D6]"
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-0.5">
                              <div className="text-xs font-extrabold text-[#2C2118] truncate">
                                {prop.title}
                              </div>
                              <div className="text-[11px] text-[#6E5C4C] flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-[#C69022] shrink-0" />
                                <span className="truncate">{prop.neighborhood}</span>
                                {area && (
                                  <span className="tabular-nums">· {formatNumberFa(area)} متر</span>
                                )}
                              </div>
                              <div className="text-xs font-extrabold text-[#8C5C0C] tabular-nums">
                                {formatPropertyPrimaryPrice(prop)}
                              </div>
                            </div>
                            <ArrowUpLeft className="w-4 h-4 text-[#A87314] shrink-0" />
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
                        <Compass className="w-3.5 h-3.5 text-[#C69022]" />
                        <span>مشاهده موارد مشابه روی نقشه</span>
                      </button>
                    </div>
                  )}

                  {/* Advisor & Viewing Handoff */}
                  {msg.suggestViewing && (
                    <div className="w-[90%] p-2.5 rounded-2xl bg-white border border-[#EADBC8] space-y-2">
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
                            className="h-8 px-2 rounded-full bg-[#F7EFE6] hover:bg-[#EFE4D6] text-[11px] font-bold text-[#2C2118] flex items-center justify-center gap-1 truncate transition-colors"
                          >
                            <Phone className="w-3 h-3 text-[#C69022] shrink-0" />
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
                          className="shrink-0 px-3 py-1.5 rounded-full bg-white hover:bg-[#FFF8EA] border border-[#E5D6C3] hover:border-[#C69022] text-[11px] font-semibold text-[#2C2118] transition-colors whitespace-nowrap"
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
                <div className="px-3.5 py-2 rounded-2xl rounded-tl-sm bg-white border border-[#EADBC8] text-xs text-[#6E5C4C] flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#DF9E18] animate-pulse" />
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
            className="p-2.5 bg-[#FCF8F3] border-t border-[#EADBC8] flex items-center gap-2 shrink-0"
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
              className="gold-gradient-bright w-10 h-10 rounded-full flex items-center justify-center shrink-0 disabled:opacity-50"
            >
              <Send className="w-4 h-4 text-[#2A1D0D]" />
            </button>
          </form>

          {/* Compact Clickable Advisor Bar */}
          <div className="px-3.5 py-2 bg-[#F7EFE6] border-t border-[#EADBC8] flex items-center justify-between gap-2 text-[11px] text-[#6E5C4C] shrink-0">
            <span className="truncate">مشاوره مستقیم:</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openAdvisorModal(primaryAdvisor)}
                className="font-bold text-[#2C2118] hover:text-[#A87314] transition-colors inline-flex items-center gap-1"
              >
                <span>{primaryAdvisor.fullName}</span>
                <span className="text-[#8E7A68] tabular-nums hidden sm:inline" dir="ltr">
                  ({toPersianDigits(primaryAdvisor.phone)})
                </span>
              </button>
              <span className="text-[#D7C3AA]" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => openAdvisorModal(secondaryAdvisor)}
                className="font-bold text-[#2C2118] hover:text-[#A87314] transition-colors"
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
