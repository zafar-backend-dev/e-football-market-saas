import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  AlertCircle,
  History,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useHelp } from '../contexts/HelpContext.tsx';

// Safe Markdown renderer without dangerouslySetInnerHTML
function renderInline(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(text.slice(lastIndex, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={idx++} className="font-semibold text-slate-900 dark:text-white">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={idx++}
          className="rounded bg-slate-200/80 dark:bg-slate-800 px-1 py-0.5 font-mono text-[11px] text-slate-800 dark:text-slate-200"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    tokens.push(text.slice(lastIndex));
  }
  return tokens;
}

function SafeMarkdown({ content }: { content: string }) {
  const blocks: ReactNode[] = [];
  const codeFenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let blockKey = 0;

  const pushTextSection = (segment: string) => {
    const lines = segment.split('\n');
    let listItems: string[] = [];
    const flushList = () => {
      if (listItems.length === 0) return;
      blocks.push(
        <ul key={blockKey++} className="list-disc pl-5 space-y-1">
          {listItems.map((item, i) => (
            <li key={i}>{renderInline(item)}</li>
          ))}
        </ul>,
      );
      listItems = [];
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (!line.trim()) {
        flushList();
        continue;
      }
      if (/^[-*•]\s+/.test(line.trim())) {
        listItems.push(line.trim().replace(/^[-*•]\s+/, ''));
        continue;
      }
      if (/^\d+\.\s+/.test(line.trim())) {
        listItems.push(line.trim().replace(/^\d+\.\s+/, ''));
        continue;
      }
      flushList();
      if (line.startsWith('### ')) {
        blocks.push(
          <h4 key={blockKey++} className="font-display text-xs font-semibold text-slate-900 dark:text-white pt-1">
            {renderInline(line.slice(4))}
          </h4>,
        );
      } else if (line.startsWith('## ')) {
        blocks.push(
          <h3 key={blockKey++} className="font-display text-sm font-semibold text-slate-900 dark:text-white pt-1">
            {renderInline(line.slice(3))}
          </h3>,
        );
      } else {
        blocks.push(
          <p key={blockKey++} className="leading-relaxed">
            {renderInline(line)}
          </p>,
        );
      }
    }
    flushList();
  };

  while ((m = codeFenceRegex.exec(content)) !== null) {
    if (m.index > last) pushTextSection(content.slice(last, m.index));
    blocks.push(
      <pre
        key={blockKey++}
        className="overflow-x-auto rounded-lg bg-slate-900 dark:bg-slate-950 p-3 text-[11px] font-mono text-slate-100 border border-slate-800"
      >
        <code>{m[2]?.trim()}</code>
      </pre>,
    );
    last = codeFenceRegex.lastIndex;
  }
  if (last < content.length) pushTextSection(content.slice(last));

  return <div className="space-y-2 text-[13px]">{blocks}</div>;
}

export default function AiChatDrawer() {
  const {
    open,
    activeContext,
    quickQuestions,
    aiEnabled,
    aiConfigured,
    conversationId,
    messages,
    conversations,
    loadingContext,
    sending,
    streaming,
    error,
    lastFailedPrompt,
    closeHelp,
    sendMessage,
    retryLast,
    startNewConversation,
    selectConversation,
    deleteConversation,
  } = useHelp();

  const [input, setInput] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (open) {
      setShowHistory(false);
      setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [open, activeContext?.contextKey, activeContext?.fieldKey]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, error]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeHelp();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, closeHelp]);

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!input.trim() || sending) return;
    const toSend = input.trim();
    setInput('');
    await sendMessage(toSend);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="AI Yordamchi">
      {/* Subtle backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/35 backdrop-blur-[1px] transition-opacity"
        onClick={closeHelp}
      />

      {/* Right drawer on desktop, full-height/bottom panel on mobile */}
      <aside className="relative z-10 flex h-full w-full sm:w-[420px] flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <header className="flex items-center justify-between gap-2 px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 dark:bg-indigo-600 text-white shrink-0">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                AI Yordamchi — Bu nima?
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {!aiEnabled
                  ? 'Vaqtincha o‘chirilgan'
                  : !aiConfigured
                    ? 'API kalit sozlanmagan'
                    : 'Kontekstga tayyor'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowHistory((v) => !v)}
              title="Suhbatlar tarixi"
              aria-label="Suhbatlar tarixi"
              className={`rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                showHistory ? 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white' : ''
              }`}
            >
              <History className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowHistory(false);
                startNewConversation();
              }}
              title="Yangi suhbat"
              aria-label="Yangi suhbat"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <MessageSquarePlus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={closeHelp}
              title="Yopish"
              aria-label="Yopish"
              className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Active context strip */}
        {activeContext && (
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 shrink-0">
            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">
                {activeContext.page || 'Panel'}
                {activeContext.section ? ` / ${activeContext.section}` : ''}
              </span>
              {activeContext.elementType && (
                <span className="font-mono text-[10px] text-slate-400 shrink-0">
                  {activeContext.elementType}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {activeContext.field || activeContext.page}
            </p>
          </div>
        )}

        {/* History view OR Messages */}
        {showHistory ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">
              Oldingi suhbatlar
            </h3>
            {conversations.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">Saqlangan suhbatlar hali yo‘q.</p>
            ) : (
              conversations.map((c) => (
                <div
                  key={c.id}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs transition-colors ${
                    conversationId === c.id
                      ? 'border-indigo-300 bg-indigo-50/70 dark:border-indigo-800 dark:bg-indigo-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowHistory(false);
                      void selectConversation(c.id);
                    }}
                    className="flex-1 text-left min-w-0"
                  >
                    <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {c.currentElement || c.currentPage}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">{c.currentPage}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteConversation(c.id)}
                    aria-label="Suhbatni o‘chirish"
                    className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {loadingContext ? (
              <div className="flex items-center gap-2 text-xs text-slate-500 py-6 justify-center">
                <Loader2 className="h-4 w-4 animate-spin" />
                Kontekst yuklanmoqda...
              </div>
            ) : (
              <div className="space-y-4">
                {activeContext?.description && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 space-y-1.5">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Qisqa ma’lumot
                    </p>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {activeContext.description}
                    </p>
                    {activeContext.validation && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                        <strong>Validatsiya:</strong> {activeContext.validation}
                      </p>
                    )}
                    {activeContext.example && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        <strong>Misol:</strong> <code className="font-mono">{activeContext.example}</code>
                      </p>
                    )}
                  </div>
                )}

                {!aiConfigured && aiEnabled && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                    Interaktiv AI chat uchun API kalit kiritilmagan. <strong>Super Admin → Tizim sozlamalari → AI Assistant</strong> bo‘limida kalitni saqlang — yuqoridagi qisqa tushuntirish esa hozir ham ishlaydi.
                  </div>
                )}

                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex ${m.senderType === 'USER' ? 'justify-end' : 'justify-start'}`}
                  >
                    <div
                      className={`max-w-[90%] rounded-xl px-3.5 py-2.5 ${
                        m.senderType === 'USER'
                          ? 'bg-slate-900 dark:bg-indigo-600 text-white text-[13px]'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {m.senderType === 'USER' ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{m.message}</p>
                      ) : (
                        <SafeMarkdown content={m.message} />
                      )}
                    </div>
                  </div>
                ))}

                {messages.length === 0 && quickQuestions.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Tezkor savollar (AI dan so‘rash):
                    </p>
                    <div className="flex flex-col gap-1.5">
                      {quickQuestions.map((q) => (
                        <button
                          key={q}
                          type="button"
                          disabled={sending || !aiEnabled || !aiConfigured}
                          onClick={() => void sendMessage(q)}
                          className="text-left rounded-lg border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors disabled:opacity-50"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.length > 0 && !sending && quickQuestions.length > 0 && aiEnabled && aiConfigured && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {quickQuestions.map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => void sendMessage(q)}
                        className="rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1 text-[11px] text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {sending && !streaming && (
              <div className="flex justify-start">
                <div className="inline-flex items-center gap-2 rounded-xl bg-slate-100 dark:bg-slate-800 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  AI ulanmoqda...
                </div>
              </div>
            )}
            {sending && streaming && (
              <div className="flex justify-start">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 px-1">
                  <Loader2 className="h-3 w-3 animate-spin" /> Yozmoqda...
                </span>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 p-3 text-xs text-rose-700 dark:text-rose-300 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
                {lastFailedPrompt && (
                  <button
                    type="button"
                    onClick={() => void retryLast()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 dark:border-rose-800 px-2.5 py-1 text-[11px] font-medium hover:bg-rose-100 dark:hover:bg-rose-900/40"
                  >
                    <RefreshCw className="h-3 w-3" /> Qayta urinish
                  </button>
                )}
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        )}

        {/* Composer */}
        {!showHistory && (
          <form
            onSubmit={handleSubmit}
            className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0"
          >
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                disabled={sending || !aiEnabled}
                placeholder="Savolingizni yozing..."
                className="flex-1 resize-none rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 max-h-28 disabled:opacity-60"
              />
              <button
                type="submit"
                disabled={sending || !input.trim() || !aiEnabled}
                aria-label="Yuborish"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 dark:bg-indigo-600 text-white hover:bg-slate-800 dark:hover:bg-indigo-500 disabled:opacity-50 shrink-0"
              >
                <Send className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1.5 text-[10px] text-slate-400 text-center">
              AI faqat tushuntiradi — sizning nomingizdan hech qanday amal bajarmaydi.
            </p>
          </form>
        )}
      </aside>
    </div>
  );
}
