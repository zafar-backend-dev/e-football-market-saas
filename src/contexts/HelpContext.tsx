import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { useAuth } from './AuthContext.tsx';

export interface ActiveHelpContext {
  contextKey?: string;
  page?: string;
  section?: string;
  elementType?:
    | 'MENU'
    | 'PAGE'
    | 'SECTION'
    | 'STAT'
    | 'TABLE_COLUMN'
    | 'BUTTON'
    | 'INPUT'
    | 'TEXTAREA'
    | 'SELECT'
    | 'CHECKBOX'
    | 'MODAL';
  field?: string;
  fieldKey?: string;
  description?: string;
  validation?: string;
  example?: string;
  currentValue?: string | number | boolean | null;
}

export interface ChatMessageItem {
  id: number;
  senderType: 'USER' | 'ASSISTANT' | 'SYSTEM';
  message: string;
  createdAt: string;
}

export interface ConversationSummary {
  id: number;
  currentPage: string;
  currentElement: string;
  updatedAt: string;
}

interface HelpContextValue {
  open: boolean;
  activeContext: ActiveHelpContext | null;
  quickQuestions: string[];
  aiEnabled: boolean;
  aiConfigured: boolean;
  conversationId: number | null;
  messages: ChatMessageItem[];
  conversations: ConversationSummary[];
  loadingContext: boolean;
  sending: boolean;
  streaming: boolean;
  error: string | null;
  lastFailedPrompt: string | null;
  openHelp: (ctx: ActiveHelpContext) => void;
  closeHelp: () => void;
  sendMessage: (text: string) => Promise<void>;
  retryLast: () => Promise<void>;
  startNewConversation: () => void;
  loadConversations: () => Promise<void>;
  selectConversation: (id: number) => Promise<void>;
  deleteConversation: (id: number) => Promise<void>;
}

const HelpContext = createContext<HelpContextValue | null>(null);

export function HelpProvider({ children }: { children: ReactNode }) {
  const { authFetch } = useAuth();
  const [open, setOpen] = useState(false);
  const [activeContext, setActiveContext] = useState<ActiveHelpContext | null>(null);
  const [quickQuestions, setQuickQuestions] = useState<string[]>([]);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [aiConfigured, setAiConfigured] = useState(true);
  const [conversationId, setConversationId] = useState<number | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [loadingContext, setLoadingContext] = useState(false);
  const [sending, setSending] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const streamAbortRef = useRef<AbortController | null>(null);
  const activeKeyRef = useRef<string | undefined>(undefined);
  const conversationIdRef = useRef<number | null>(null);
  conversationIdRef.current = conversationId;

  const cancelActiveStream = useCallback(() => {
    if (streamAbortRef.current) {
      streamAbortRef.current.abort();
      streamAbortRef.current = null;
    }
    setSending(false);
    setStreaming(false);
  }, []);

  const loadConversations = useCallback(async () => {
    try {
      const res = await authFetch('/api/v1/ai-assistant/conversations');
      if (res.ok) {
        const data = (await res.json()) as { conversations?: ConversationSummary[] };
        setConversations(data.conversations || []);
      }
    } catch {
      // Non-blocking history fetch
    }
  }, [authFetch]);

  const streamMessageWithContext = useCallback(
    async (text: string, ctxOverride: ActiveHelpContext | null, convIdOverride: number | null) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      cancelActiveStream();
      const abort = new AbortController();
      streamAbortRef.current = abort;

      setError(null);
      setLastFailedPrompt(null);
      setSending(true);
      setStreaming(false);

      const userTempId = -Date.now();
      const assistantTempId = userTempId - 1;
      const optimisticUser: ChatMessageItem = {
        id: userTempId,
        senderType: 'USER',
        message: trimmed,
        createdAt: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, optimisticUser]);

      let assistantText = '';
      let addedAssistant = false;
      let streamFailed = false;

      try {
        const res = await authFetch('/api/v1/ai-assistant/chat/stream', {
          method: 'POST',
          body: JSON.stringify({
            conversationId: convIdOverride,
            message: trimmed,
            context: ctxOverride || {},
          }),
          signal: abort.signal,
        });

        // Pre-stream validation/policy/auth JSON error
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('text/event-stream') || !res.body) {
          let errMsg = 'AI javobini olib bo‘lmadi.';
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson.error) errMsg = errJson.error;
          } catch {
            // Keep generic Uzbek error
          }
          setError(errMsg);
          setLastFailedPrompt(trimmed);
          setMessages((prev) => prev.filter((m) => m.id !== userTempId));
          return;
        }

        setStreaming(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        const processBlock = (rawBlock: string) => {
          const lines = rawBlock.split('\n');
          let eventType = 'message';
          let dataRaw = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventType = line.slice(6).trim();
            else if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) return;
          let payload: Record<string, unknown>;
          try {
            payload = JSON.parse(dataRaw) as Record<string, unknown>;
          } catch {
            return;
          }

          if (eventType === 'meta') {
            if (typeof payload['conversationId'] === 'number') {
              setConversationId(payload['conversationId']);
              conversationIdRef.current = payload['conversationId'];
            }
            if (payload['context'] && typeof payload['context'] === 'object') {
              setActiveContext(payload['context'] as ActiveHelpContext);
            }
          } else if (eventType === 'delta') {
            const chunk = typeof payload['text'] === 'string' ? payload['text'] : '';
            if (!chunk) return;
            assistantText += chunk;
            if (!addedAssistant) {
              addedAssistant = true;
              setMessages((prev) => [
                ...prev,
                {
                  id: assistantTempId,
                  senderType: 'ASSISTANT',
                  message: assistantText,
                  createdAt: new Date().toISOString(),
                },
              ]);
            } else {
              const snapshot = assistantText;
              setMessages((prev) =>
                prev.map((m) => (m.id === assistantTempId ? { ...m, message: snapshot } : m)),
              );
            }
          } else if (eventType === 'done') {
            const finalMsg = payload['message'] as ChatMessageItem | undefined;
            if (typeof payload['conversationId'] === 'number') {
              setConversationId(payload['conversationId']);
              conversationIdRef.current = payload['conversationId'];
            }
            if (finalMsg) {
              setMessages((prev) => {
                if (prev.some((m) => m.id === assistantTempId)) {
                  return prev.map((m) => (m.id === assistantTempId ? finalMsg : m));
                }
                return [...prev, finalMsg];
              });
            }
            void loadConversations();
          } else if (eventType === 'error') {
            streamFailed = true;
            const errMsg =
              typeof payload['error'] === 'string' ? payload['error'] : 'AI javob olib bo‘lmadi.';
            setError(errMsg);
            setLastFailedPrompt(trimmed);
            if (!addedAssistant) {
              setMessages((prev) => prev.filter((m) => m.id !== userTempId));
            }
          }
        };

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n\n');
          buffer = parts.pop() || '';
          for (const part of parts) {
            if (part.trim()) processBlock(part);
          }
        }
        if (buffer.trim()) processBlock(buffer);
        if (streamFailed && addedAssistant) {
          setMessages((prev) => prev.filter((m) => m.id !== assistantTempId));
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        setError('Tarmoq xatosi. Qayta urinib ko‘ring.');
        setLastFailedPrompt(trimmed);
        if (!addedAssistant) {
          setMessages((prev) => prev.filter((m) => m.id !== userTempId));
        }
      } finally {
        if (streamAbortRef.current === abort) {
          streamAbortRef.current = null;
          setSending(false);
          setStreaming(false);
        }
      }
    },
    [authFetch, cancelActiveStream, loadConversations],
  );

  const openHelp = useCallback(
    (ctx: ActiveHelpContext) => {
      const prevKey = activeKeyRef.current;
      const nextKey = ctx.contextKey || ctx.fieldKey || ctx.field;
      const contextChanged = prevKey !== nextKey;

      cancelActiveStream();
      activeKeyRef.current = nextKey;

      setOpen(true);
      setError(null);
      setLastFailedPrompt(null);
      setActiveContext(ctx);
      if (contextChanged) {
        setConversationId(null);
        conversationIdRef.current = null;
        setMessages([]);
      }

      setLoadingContext(true);
      authFetch('/api/v1/ai-assistant/context', {
        method: 'POST',
        body: JSON.stringify(ctx),
      })
        .then(async (res) => {
          const data = (await res.json()) as {
            error?: string;
            enabled?: boolean;
            configured?: boolean;
            context?: ActiveHelpContext;
            quickQuestions?: string[];
          };
          if (activeKeyRef.current !== nextKey) return;
          if (!res.ok) {
            setError(data.error || 'Kontekstni yuklab bo‘lmadi.');
            return;
          }
          const isEnabled = data.enabled !== false;
          const isConfigured = data.configured !== false;
          setAiEnabled(isEnabled);
          setAiConfigured(isConfigured);
          const resolvedCtx = data.context || ctx;
          setActiveContext(resolvedCtx);
          setQuickQuestions(data.quickQuestions || []);
          setLoadingContext(false);

          // Automatically ask AI to explain this element immediately when AI is configured
          if (contextChanged && isEnabled && isConfigured) {
            const label = resolvedCtx.field || resolvedCtx.page || 'ushbu element';
            void streamMessageWithContext(
              `“${label}” nima va qanday vazifa bajaradi?`,
              resolvedCtx,
              null,
            );
          }
        })
        .catch(() => {
          if (activeKeyRef.current !== nextKey) return;
          setError('AI yordamchi serveri bilan bog‘lanib bo‘lmadi.');
        })
        .finally(() => {
          if (activeKeyRef.current === nextKey) {
            setLoadingContext(false);
          }
          void loadConversations();
        });
    },
    [authFetch, cancelActiveStream, loadConversations, streamMessageWithContext],
  );

  const closeHelp = useCallback(() => {
    cancelActiveStream();
    setOpen(false);
  }, [cancelActiveStream]);

  const sendMessage = useCallback(
    async (text: string) => {
      if (sending) return;
      await streamMessageWithContext(text, activeContext, conversationIdRef.current);
    },
    [activeContext, sending, streamMessageWithContext],
  );

  const retryLast = useCallback(async () => {
    if (lastFailedPrompt) {
      await streamMessageWithContext(lastFailedPrompt, activeContext, conversationIdRef.current);
    }
  }, [activeContext, lastFailedPrompt, streamMessageWithContext]);

  const startNewConversation = useCallback(() => {
    cancelActiveStream();
    setConversationId(null);
    conversationIdRef.current = null;
    setMessages([]);
    setError(null);
    setLastFailedPrompt(null);
  }, [cancelActiveStream]);

  const selectConversation = useCallback(
    async (id: number) => {
      cancelActiveStream();
      setError(null);
      setLoadingContext(true);
      try {
        const res = await authFetch(`/api/v1/ai-assistant/conversations/${id}`);
        if (!res.ok) {
          setError('Suhbatni yuklab bo‘lmadi.');
          return;
        }
        const data = (await res.json()) as {
          conversation: { id: number; currentPage: string; currentElement: string; contextMeta?: ActiveHelpContext };
          messages: ChatMessageItem[];
        };
        setConversationId(data.conversation.id);
        conversationIdRef.current = data.conversation.id;
        setMessages(data.messages || []);
        if (data.conversation.contextMeta) {
          setActiveContext(data.conversation.contextMeta);
          activeKeyRef.current = data.conversation.contextMeta.contextKey || data.conversation.contextMeta.fieldKey;
        } else {
          setActiveContext({
            page: data.conversation.currentPage,
            field: data.conversation.currentElement,
          });
        }
      } finally {
        setLoadingContext(false);
      }
    },
    [authFetch, cancelActiveStream],
  );

  const deleteConversation = useCallback(
    async (id: number) => {
      try {
        const res = await authFetch(`/api/v1/ai-assistant/conversations/${id}`, { method: 'DELETE' });
        if (res.ok) {
          setConversations((prev) => prev.filter((c) => c.id !== id));
          if (conversationIdRef.current === id) {
            setConversationId(null);
            conversationIdRef.current = null;
            setMessages([]);
          }
        }
      } catch {
        // Ignore transient failure
      }
    },
    [authFetch],
  );

  return (
    <HelpContext.Provider
      value={{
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
        openHelp,
        closeHelp,
        sendMessage,
        retryLast,
        startNewConversation,
        loadConversations,
        selectConversation,
        deleteConversation,
      }}
    >
      {children}
    </HelpContext.Provider>
  );
}

export function useHelp() {
  const ctx = useContext(HelpContext);
  if (!ctx) throw new Error('useHelp must be used inside HelpProvider');
  return ctx;
}
