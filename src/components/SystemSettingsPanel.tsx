import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bot,
  Briefcase,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  Globe,
  History,
  KeyRound,
  Loader2,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { Modal, StatCard, TableSkeleton } from './ui.tsx';
import HelpButton from './HelpButton.tsx';
import AiSettingsTab from './AiSettingsTab.tsx';
import { HamyonSettingsTab } from './HamyonSettingsTab.tsx';

type SettingsTab = 'platform' | 'bots' | 'hamyon' | 'ai' | 'security' | 'business' | 'audit';

interface SettingItem {
  key: string;
  category: string;
  valueType: string;
  isSensitive: boolean;
  description: string;
  value: string;
  isSet: boolean;
  configured?: boolean;
  updatedAt: string;
}

interface SettingDefinition {
  key: string;
  category: string;
  valueType: string;
  isSensitive: boolean;
  defaultValue: string;
  description: string;
  minNumber?: number;
  maxNumber?: number;
  allowedValues?: string[];
}

interface BotConfigRow {
  id: number;
  tenantId: number;
  tenantName: string;
  tenantSlug?: string;
  tenantStatus: string;
  telegramBotId: string;
  botUsername: string;
  botName: string;
  tokenHint: string;
  status: string;
  webhookUrl: string;
  webhookActive: boolean;
  isVerifiedLive: boolean;
  webappUrl: string;
  menuButtonType: string;
  menuButtonText: string;
  menuButtonStatus: 'NOT_CONFIGURED' | 'CONFIGURED' | 'OUTDATED' | 'ERROR';
  menuButtonActive: boolean;
  menuButtonConfigVersion: number;
  menuButtonSyncedAt: string | null;
  menuButtonError: string | null;
  lastWebhookAt: string | null;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

interface IntegrationRow {
  id: number;
  integrationType: string;
  baseUrl: string;
  apiKeyMasked: string;
  apiKeySet: boolean;
  apiSecretMasked: string;
  apiSecretSet: boolean;
  isConfigured: boolean;
  merchantId: string;
  callbackUrl: string;
  verifyPath: string;
  isEnabled: boolean;
  connectionStatus: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
}

interface ConfigAuditRow {
  id: number;
  actorId: number | null;
  settingKey: string;
  scopeType: string;
  scopeId: string | null;
  action: string;
  oldValueMasked: string;
  newValueMasked: string;
  ipAddress: string | null;
  createdAt: string;
}

interface ConfigVersionRow {
  id: number;
  scopeType: string;
  scopeId: string;
  version: number;
  changedBy: number | null;
  snapshotMasked: Record<string, unknown> | null;
  createdAt: string;
}

interface SettingsPayload {
  settings: SettingItem[];
  definitions: SettingDefinition[];
  bots: BotConfigRow[];
  integrations: IntegrationRow[];
  auditLogs: ConfigAuditRow[];
  versions: ConfigVersionRow[];
  hamyonStatus: {
    configured: boolean;
    enabled: boolean;
    mode: string;
    endpointHost: string | null;
    connectionStatus: string;
  };
  publicBaseUrl: string;
  telegramApiBase: string;
  runtimeVersion: number;
  bootstrapStatus: string;
  sslStatus: string;
}

const TABS: Array<{ id: SettingsTab; label: string; icon: typeof Globe; helpKey: string }> = [
  { id: 'platform', label: 'Platforma', icon: Globe, helpKey: 'sa.settings.tab.platform' },
  { id: 'bots', label: 'Telegram botlar', icon: Bot, helpKey: 'sa.settings.tab.bots' },
  { id: 'hamyon', label: 'Hamyon API', icon: CreditCard, helpKey: 'sa.settings.tab.hamyon' },
  { id: 'ai', label: 'AI Assistant', icon: Sparkles, helpKey: 'sa.settings.tab.ai' },
  { id: 'security', label: 'Xavfsizlik', icon: Shield, helpKey: 'sa.settings.tab.security' },
  { id: 'business', label: 'Biznes', icon: Briefcase, helpKey: 'sa.settings.tab.business' },
  { id: 'audit', label: 'Tarix va versiyalar', icon: History, helpKey: 'sa.settings.tab.audit' },
];

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  try {
    return new Date(value).toLocaleString('uz-UZ', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export default function SystemSettingsPanel({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [tab, setTab] = useState<SettingsTab>('platform');
  const [data, setData] = useState<SettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [savingCategory, setSavingCategory] = useState<string | null>(null);
  const [testingTarget, setTestingTarget] = useState<string | null>(null);
  const [showStorageBotToken, setShowStorageBotToken] = useState(false);
  const [confirmClearStorageToken, setConfirmClearStorageToken] = useState(false);
  const [clearingStorageToken, setClearingStorageToken] = useState(false);

  // Bot modals/states
  const [tokenTarget, setTokenTarget] = useState<BotConfigRow | null>(null);
  const [newBotToken, setNewBotToken] = useState('');
  const [webhookEdits, setWebhookEdits] = useState<Record<number, string>>({});
  const [webappEdits, setWebappEdits] = useState<Record<number, string>>({});
  const [menuTextEdits, setMenuTextEdits] = useState<Record<number, string>>({});
  const [botBusyId, setBotBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/v1/super-admin/settings');
      if (!res.ok) {
        toast('Sozlamalarni yuklab bo‘lmadi', 'error');
        return;
      }
      const payload = (await res.json()) as SettingsPayload;
      setData(payload);

      const nextDraft: Record<string, string> = {};
      for (const def of payload.definitions) {
        const found = payload.settings.find((s) => s.key === def.key);
        // Never pre-populate sensitive secret fields (keeps UI blank; blank save never wipes existing secret)
        nextDraft[def.key] = def.isSensitive ? '' : found ? found.value : def.defaultValue;
      }
      setDraft(nextDraft);
      setShowStorageBotToken(false);
      setConfirmClearStorageToken(false);

      const nextWh: Record<number, string> = {};
      const nextWa: Record<number, string> = {};
      const nextMt: Record<number, string> = {};
      for (const b of payload.bots) {
        nextWh[b.id] = b.webhookUrl || '';
        nextWa[b.id] = b.webappUrl || '';
        nextMt[b.id] = b.menuButtonText || 'Ilovani ochish';
      }
      setWebhookEdits(nextWh);
      setWebappEdits(nextWa);
      setMenuTextEdits(nextMt);
    } finally {
      setLoading(false);
    }
  }, [authFetch, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveCategorySettings = async (category: 'PLATFORM' | 'TELEGRAM' | 'SECURITY' | 'BUSINESS') => {
    if (!data) return;
    const defs = data.definitions.filter((d) => d.category === category);
    const items = defs
      .filter((d) => !(d.isSensitive && !(draft[d.key] ?? '').trim()))
      .map((d) => ({
        key: d.key,
        value: draft[d.key] ?? '',
      }));
    if (items.length === 0) {
      toast('O‘zgarishlar aniqlanmadi', 'info');
      return;
    }
    setSavingCategory(category);
    try {
      const res = await authFetch('/api/v1/super-admin/settings', {
        method: 'PUT',
        body: JSON.stringify({ settings: items }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        toast(body.error || 'Saqlashda xatolik yuz berdi', 'error');
        return;
      }
      toast(body.message || 'Sozlamalar saqlandi', 'success');
      // Clear any typed secret value from state immediately after successful save
      setDraft((prev) => {
        const next = { ...prev };
        for (const d of defs) {
          if (d.isSensitive) next[d.key] = '';
        }
        return next;
      });
      setShowStorageBotToken(false);
      void load();
    } finally {
      setSavingCategory(null);
    }
  };

  const handleClearStorageBotToken = async () => {
    setClearingStorageToken(true);
    try {
      const res = await authFetch('/api/v1/super-admin/settings/platform.media_storage_bot_token', {
        method: 'DELETE',
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        toast(body.error || 'Tokenni o‘chirib bo‘lmadi', 'error');
        return;
      }
      toast(body.message || 'Media saqlash bot tokeni o‘chirildi', 'success');
      setConfirmClearStorageToken(false);
      setDraft((prev) => ({ ...prev, 'platform.media_storage_bot_token': '' }));
      setShowStorageBotToken(false);
      void load();
    } finally {
      setClearingStorageToken(false);
    }
  };

  const handleTestConnection = async (target: 'database' | 'telegram' | 'hamyon') => {
    setTestingTarget(target);
    try {
      const res = await authFetch('/api/v1/super-admin/settings/test-connection', {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      const body = (await res.json()) as { ok?: boolean; message?: string };
      toast(body.message || (body.ok ? 'Ulanish muvaffaqiyatli' : 'Ulanish xatosi'), body.ok ? 'success' : 'error');
    } finally {
      setTestingTarget(null);
    }
  };

  const handleVerifyBot = async (bot: BotConfigRow) => {
    setBotBusyId(bot.id);
    try {
      const res = await authFetch(`/api/v1/super-admin/bots/${bot.id}/verify-token`, { method: 'POST' });
      const body = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      toast(body.message || body.error || 'Tekshiruv yakunlandi', body.ok ? 'success' : 'error');
      void load();
    } finally {
      setBotBusyId(null);
    }
  };

  const handleReplaceBotToken = async (e: FormEvent) => {
    e.preventDefault();
    if (!tokenTarget) return;
    setBotBusyId(tokenTarget.id);
    try {
      const res = await authFetch(`/api/v1/super-admin/bots/${tokenTarget.id}/token`, {
        method: 'PUT',
        body: JSON.stringify({ token: newBotToken.trim() }),
      });
      const body = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok) {
        toast(body.error || 'Tokenni almashtirib bo‘lmadi', 'error');
        return;
      }
      toast(body.message || 'Bot tokeni yangilandi', 'success');
      setTokenTarget(null);
      setNewBotToken('');
      void load();
    } finally {
      setBotBusyId(null);
    }
  };

  const handleWebhookAction = async (bot: BotConfigRow, action: 'set' | 'delete' | 'verify') => {
    setBotBusyId(bot.id);
    try {
      const res =
        action === 'verify'
          ? await authFetch(`/api/v1/super-admin/bots/${bot.id}/webhook/verify`, { method: 'POST' })
          : await authFetch(`/api/v1/super-admin/bots/${bot.id}/webhook`, {
              method: 'PUT',
              body: JSON.stringify({ action, webhookUrl: webhookEdits[bot.id] ?? bot.webhookUrl }),
            });
      const body = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      toast(body.message || body.error || 'Amal bajarildi', body.ok ? 'success' : 'error');
      void load();
    } finally {
      setBotBusyId(null);
    }
  };

  const handleMenuButtonAction = async (bot: BotConfigRow, action: 'set' | 'verify') => {
    setBotBusyId(bot.id);
    try {
      const res =
        action === 'verify'
          ? await authFetch(`/api/v1/super-admin/bots/${bot.id}/menu-button/verify`, { method: 'POST' })
          : await authFetch(`/api/v1/super-admin/bots/${bot.id}/menu-button`, {
              method: 'PUT',
              body: JSON.stringify({
                webappUrl: (webappEdits[bot.id] ?? bot.webappUrl).trim(),
                text: (menuTextEdits[bot.id] ?? bot.menuButtonText ?? 'Ilovani ochish').trim(),
              }),
            });
      const body = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      toast(body.message || body.error || 'Menu Button holati yangilandi', body.ok ? 'success' : 'error');
      void load();
    } finally {
      setBotBusyId(null);
    }
  };

  const handleBotStatus = async (bot: BotConfigRow, nextStatus: 'ACTIVE' | 'SUSPENDED' | 'BLOCKED') => {
    setBotBusyId(bot.id);
    try {
      const res = await authFetch(`/api/v1/super-admin/bots/${bot.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (res.ok) {
        toast(`@${bot.botUsername} holati: ${nextStatus}`, 'success');
        void load();
      } else {
        toast('Bot holatini o‘zgartirib bo‘lmadi', 'error');
      }
    } finally {
      setBotBusyId(null);
    }
  };

  const renderSettingForm = (category: 'PLATFORM' | 'TELEGRAM' | 'SECURITY' | 'BUSINESS', title: string, desc: string) => {
    if (!data) return null;
    const defs = data.definitions.filter((d) => d.category === category);
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void saveCategorySettings(category);
        }}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{desc}</p>
          </div>
          <button
            type="submit"
            disabled={savingCategory === category}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-indigo-500 disabled:opacity-60"
          >
            {savingCategory === category && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Saqlash (restartisiz)
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {defs.map((def) => {
            const val = draft[def.key] ?? '';
            const settingMeta = data.settings.find((s) => s.key === def.key);
            const isConfigured = Boolean(settingMeta?.configured ?? settingMeta?.isSet);
            const isStorageBotToken = def.key === 'platform.media_storage_bot_token';
            return (
              <div key={def.key} className="space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <span>{def.description}</span>
                    <HelpButton
                      page="Tizim sozlamalari"
                      section={title}
                      elementType={def.valueType === 'boolean' ? 'CHECKBOX' : def.allowedValues ? 'SELECT' : 'INPUT'}
                      field={def.description}
                      fieldKey={def.key}
                      description={`PostgreSQL da saqlanuvchi ${def.category} sozlamasi (${def.key}).`}
                      currentValue={def.isSensitive ? (isConfigured ? 'Sozlangan [YASHIRILGAN]' : 'Sozlanmagan') : val}
                    />
                  </label>
                  {isStorageBotToken && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        isConfigured
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                      }`}
                    >
                      {isConfigured && <CheckCircle2 className="h-3 w-3" />}
                      {isConfigured ? 'Sozlangan' : 'Sozlanmagan'}
                    </span>
                  )}
                </div>
                {def.valueType === 'boolean' ? (
                  <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={val === 'true'}
                      onChange={(e) => setDraft((prev) => ({ ...prev, [def.key]: e.target.checked ? 'true' : 'false' }))}
                      className="rounded border-slate-300 text-indigo-600"
                    />
                    <span>{val === 'true' ? 'Yoqilgan' : 'O‘chirilgan'}</span>
                  </label>
                ) : def.allowedValues ? (
                  <select
                    value={val}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [def.key]: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100"
                  >
                    {def.allowedValues.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : isStorageBotToken ? (
                  <div className="space-y-2">
                    <div className="relative">
                      <input
                        type={showStorageBotToken ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={val}
                        onChange={(e) => setDraft((prev) => ({ ...prev, [def.key]: e.target.value }))}
                        placeholder={
                          isConfigured
                            ? 'O‘zgartirish uchun yangi token kiriting (bo‘sh qoldirilsa saqlanib qoladi)'
                            : '123456789:AAH...'
                        }
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-3 pr-10 py-2 text-sm text-slate-900 dark:text-slate-100 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => setShowStorageBotToken((prev) => !prev)}
                        aria-label={showStorageBotToken ? 'Tokenni yashirish' : 'Tokenni ko‘rsatish'}
                        aria-pressed={showStorageBotToken}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                      >
                        {showStorageBotToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                    {isConfigured && (
                      <div className="flex flex-wrap items-center gap-2">
                        {!confirmClearStorageToken ? (
                          <button
                            type="button"
                            onClick={() => setConfirmClearStorageToken(true)}
                            className="inline-flex items-center gap-1 rounded-md border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 px-2.5 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/50"
                          >
                            <Trash2 className="h-3 w-3" />
                            Tokenni o‘chirish
                          </button>
                        ) : (
                          <>
                            <span className="text-[11px] text-rose-600 dark:text-rose-300">
                              Haqiqatan o‘chirmoqchimisiz?
                            </span>
                            <button
                              type="button"
                              disabled={clearingStorageToken}
                              onClick={() => void handleClearStorageBotToken()}
                              className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 disabled:opacity-60"
                            >
                              {clearingStorageToken && <Loader2 className="h-3 w-3 animate-spin" />}
                              Ha, o‘chirish
                            </button>
                            <button
                              type="button"
                              disabled={clearingStorageToken}
                              onClick={() => setConfirmClearStorageToken(false)}
                              className="rounded-md border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Bekor
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <input
                    type={def.valueType === 'number' ? 'number' : def.isSensitive ? 'password' : 'text'}
                    min={def.minNumber}
                    max={def.maxNumber}
                    value={val}
                    onChange={(e) => setDraft((prev) => ({ ...prev, [def.key]: e.target.value }))}
                    placeholder={
                      def.key === 'platform.media_storage_channel_id'
                        ? '-1001234567890'
                        : def.defaultValue || def.key
                    }
                    className={`w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 ${
                      def.valueType === 'url' ||
                      def.valueType === 'number' ||
                      def.key === 'platform.media_storage_channel_id'
                        ? 'font-mono tabular-nums'
                        : ''
                    }`}
                  />
                )}
                {def.key === 'platform.media_storage_channel_id' && (
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    WebApp&apos;dan yuklangan rasmlar avval shu private kanalga yuboriladi, file_id olinadi va Telegram API orqali yuklab olinib bazaga saqlanadi. Bot shu kanalga admin qilingan bo&apos;lishi kerak.
                  </p>
                )}
                {isStorageBotToken && (
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    Barcha tenantlarning WebApp rasmlari shu bitta bot orqali yuqoridagi kanal/guruhga yuboriladi va file_id orqali bazaga yuklab olinadi. Shu botni kanal/guruhga Admin qilib qo‘shing.
                  </p>
                )}
                <p className="font-mono text-[11px] text-slate-400">{def.key}</p>
              </div>
            );
          })}
        </div>
      </form>
    );
  };

  if (loading && !data) return <TableSkeleton rows={6} />;
  if (!data) return null;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <StatCard
          label="Konfiguratsiya versiyasi"
          value={`v${data.runtimeVersion}`}
          hint={`Bootstrap: ${data.bootstrapStatus} · DB-driven`}
        />
        <StatCard
          label="Hamyon API Engine"
          value={
            data.hamyonStatus.enabled
              ? 'Jonli'
              : data.hamyonStatus.configured
                ? 'O‘chirilgan'
                : 'Sozlanmagan'
          }
          hint={data.hamyonStatus.endpointHost || 'DB orqali sozlang'}
        />
        <StatCard
          label="Telegram Bot API"
          value={`${data.bots.length} ta bot`}
          hint={data.telegramApiBase}
        />
      </div>

      {/* Category tabs */}
      <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800 pb-px">
        {TABS.map(({ id, label, icon: Icon, helpKey }) => {
          const active = tab === id;
          return (
            <div
              key={id}
              className={`inline-flex items-center gap-1 shrink-0 border-b-2 pr-1.5 transition-colors ${
                active
                  ? 'border-slate-900 dark:border-indigo-400'
                  : 'border-transparent'
              }`}
            >
              <button
                type="button"
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 pl-3 pr-1 py-2.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'text-slate-900 dark:text-white'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
              <HelpButton contextKey={helpKey} />
            </div>
          );
        })}
      </div>

      {/* A. Platforma */}
      {tab === 'platform' && (
        <div className="space-y-5">
          {renderSettingForm(
            'PLATFORM',
            'Platforma sozlamalari',
            'Asosiy domenlar, public URLlar, vaqt zonasi va platforma holati PostgreSQL bazasidan dinamik yuklanadi.',
          )}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Ulanishlarni tezkor tekshirish
              </h4>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                PostgreSQL, Telegram API va Hamyon API aloqasini jonli sinovdan o‘tkazing.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {(['database', 'telegram', 'hamyon'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  disabled={testingTarget !== null}
                  onClick={() => handleTestConnection(t)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
                >
                  {testingTarget === t ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  {t === 'database' ? 'PostgreSQL' : t === 'telegram' ? 'Telegram API' : 'Hamyon API'}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* B. Telegram botlar */}
      {tab === 'bots' && (
        <div className="space-y-5">
          {renderSettingForm(
            'TELEGRAM',
            'Global Telegram Bot API sozlamasi',
            'Har bir tenant boti shu bazaviy endpoint orqali ishlaydi. Tokenlar telegram_bots jadvalida AES-256-GCM bilan shifrlangan.',
          )}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Ulangan tenant botlari
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ochiq tokenlar hech qachon qaytarilmaydi — faqat maskalangan ko‘rinish va alohida almashtirish oynasi.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void load()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Yangilash
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.bots.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">Hozircha birorta bot ulanmagan.</p>
              ) : (
                data.bots.map((bot) => (
                  <div key={bot.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                            @{bot.botUsername}
                          </span>
                          <span className="font-mono text-xs text-slate-500">({bot.tenantName})</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          <span>ID: <code className="font-mono">{bot.telegramBotId}</code></span>
                          <span>Token: <code className="font-mono text-slate-700 dark:text-slate-300">{bot.tokenHint}</code></span>
                          <span>Holat: <strong className={bot.status === 'ACTIVE' ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>{bot.status}</strong></span>
                          <span>Webhook: {bot.webhookActive ? 'Faol' : 'Nofaol'}</span>
                          <span>Tekshiruv: {formatDateTime(bot.lastVerifiedAt)}</span>
                        </div>
                        {bot.lastError && (
                          <p className="text-xs text-rose-600 dark:text-rose-400">{bot.lastError}</p>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={botBusyId === bot.id}
                          onClick={() => handleVerifyBot(bot)}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          Tokenni tekshirish
                        </button>
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setTokenTarget(bot);
                              setNewBotToken('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-indigo-500"
                          >
                            <KeyRound className="h-3.5 w-3.5" /> Tokenni almashtirish
                          </button>
                          <HelpButton contextKey="sa.bots.replace_token" />
                        </div>
                        <div className="inline-flex items-center gap-1">
                          <select
                            value={bot.status}
                            disabled={botBusyId === bot.id}
                            onChange={(e) => handleBotStatus(bot, e.target.value as 'ACTIVE' | 'SUSPENDED' | 'BLOCKED')}
                            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                          >
                            <option value="ACTIVE">ACTIVE</option>
                            <option value="SUSPENDED">SUSPENDED</option>
                            <option value="BLOCKED">BLOCKED</option>
                          </select>
                          <HelpButton contextKey="sa.bots.status_select" currentValue={bot.status} />
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <div className="flex-1 flex items-center gap-1.5">
                        <input
                          value={webhookEdits[bot.id] ?? ''}
                          onChange={(e) => setWebhookEdits((prev) => ({ ...prev, [bot.id]: e.target.value }))}
                          placeholder="https://api.example.uz/api/v1/webhooks/telegram/..."
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
                        />
                        <HelpButton contextKey="sa.bots.webhook_url" currentValue={webhookEdits[bot.id] ?? ''} />
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={botBusyId === bot.id}
                          onClick={() => handleWebhookAction(bot, 'set')}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          Webhook o‘rnatish
                        </button>
                        <button
                          type="button"
                          disabled={botBusyId === bot.id}
                          onClick={() => handleWebhookAction(bot, 'verify')}
                          className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                        >
                          Tekshirish
                        </button>
                        <button
                          type="button"
                          disabled={botBusyId === bot.id}
                          onClick={() => handleWebhookAction(bot, 'delete')}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900/60 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                          title="Webhookni o‘chirish"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Telegram Menu Button ("Ilovani ochish") → User WebApp */}
                    <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Menu Button («{bot.menuButtonText || 'Ilovani ochish'}»)
                          </span>
                          <HelpButton
                            page="Tizim sozlamalari"
                            section="Telegram botlar"
                            elementType="SECTION"
                            field="Telegram Menu Button"
                            fieldKey={`bot.menu_button.${bot.id}`}
                            description="Telegram chat pastki chap burchagidagi Ilovani ochish WebApp tugmasi (setChatMenuButton). Faqat HTTPS va admin panelga olib bormaydigan User WebApp URL ruxsat etiladi."
                            currentValue={bot.menuButtonActive ? 'Faol' : 'Nofaol'}
                          />
                          <span
                            className={`text-[11px] font-medium font-mono ${
                              bot.menuButtonStatus === 'CONFIGURED'
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : bot.menuButtonStatus === 'ERROR'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {bot.menuButtonStatus} · v{bot.menuButtonConfigVersion}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          Oxirgi sinxronlash: {formatDateTime(bot.menuButtonSyncedAt)}
                        </span>
                      </div>
                      {bot.menuButtonError && (
                        <p className="text-[11px] text-rose-600 dark:text-rose-400">{bot.menuButtonError}</p>
                      )}
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          value={menuTextEdits[bot.id] ?? bot.menuButtonText ?? 'Ilovani ochish'}
                          onChange={(e) => setMenuTextEdits((prev) => ({ ...prev, [bot.id]: e.target.value }))}
                          placeholder="Ilovani ochish"
                          className="sm:w-40 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
                        />
                        <input
                          value={webappEdits[bot.id] ?? bot.webappUrl ?? ''}
                          onChange={(e) => setWebappEdits((prev) => ({ ...prev, [bot.id]: e.target.value }))}
                          placeholder={bot.tenantSlug ? `https://domain.uz/webapp/${bot.tenantSlug}` : 'https://domain.uz/webapp/slug'}
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono"
                        />
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={botBusyId === bot.id}
                            onClick={() => handleMenuButtonAction(bot, 'set')}
                            className="rounded-lg bg-slate-900 dark:bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 dark:hover:bg-indigo-500 disabled:opacity-50"
                          >
                            Menu Button saqlash
                          </button>
                          <button
                            type="button"
                            disabled={botBusyId === bot.id}
                            onClick={() => handleMenuButtonAction(bot, 'verify')}
                            className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            Holatni tekshirish
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* C. Hamyon API (official DB-driven REST integration) */}
      {tab === 'hamyon' && <HamyonSettingsTab authFetch={authFetch} toast={toast} />}

      {/* AI Assistant settings tab */}
      {tab === 'ai' && <AiSettingsTab authFetch={authFetch} toast={toast} />}

      {/* D. Xavfsizlik */}
      {tab === 'security' &&
        renderSettingForm(
          'SECURITY',
          'Xavfsizlik siyosati',
          'JWT muddati, refresh token davomiyligi, brute-force qulflash va parol qoidalari real vaqt rejimida qo‘llaniladi.',
        )}

      {/* E. Biznes */}
      {tab === 'business' &&
        renderSettingForm(
          'BUSINESS',
          'Umumiy biznes sozlamalari',
          'Standart e’lon tariflari, moderatsiya siyosati, to‘lov muddati va kunlik limitlar.',
        )}

      {/* F. Audit va versiyalar */}
      {tab === 'audit' && (
        <div className="space-y-5">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Konfiguratsiya audit loglari (maskalangan)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Ochiq parollar, bot tokenlari va API kalitlar audit jurnaliga hech qachon yozilmaydi.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Vaqt</th>
                    <th className="px-4 py-2.5 font-medium">Amal</th>
                    <th className="px-4 py-2.5 font-medium">Kalit</th>
                    <th className="px-4 py-2.5 font-medium">Eski qiymat</th>
                    <th className="px-4 py-2.5 font-medium">Yangi qiymat</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 tabular-nums">
                  {data.auditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-slate-500 text-center">
                        Audit yozuvlari hali mavjud emas.
                      </td>
                    </tr>
                  ) : (
                    data.auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-2.5 font-mono text-slate-500 whitespace-nowrap">
                          {formatDateTime(log.createdAt)}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-800 dark:text-slate-200">
                          {log.action}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-600 dark:text-slate-300">
                          {log.settingKey}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-400">
                          {log.oldValueMasked || '—'}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-200">
                          {log.newValueMasked || '—'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Konfiguratsiya versiyalari
              </h3>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs tabular-nums">
              {data.versions.length === 0 ? (
                <p className="p-5 text-slate-500">Versiyalar tarixi hali mavjud emas.</p>
              ) : (
                data.versions.map((v) => (
                  <div key={v.id} className="px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                        v{v.version}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {v.scopeType} ({v.scopeId})
                      </span>
                    </div>
                    <span className="font-mono text-slate-400">{formatDateTime(v.createdAt)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Replace Bot Token Modal */}
      <Modal
        open={Boolean(tokenTarget)}
        onClose={() => setTokenTarget(null)}
        title={`Tokenni almashtirish: @${tokenTarget?.botUsername || ''}`}
      >
        <form onSubmit={handleReplaceBotToken} className="space-y-4">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Yangi token Telegram <code className="font-mono">getMe</code> orqali tekshiriladi va AES-256-GCM bilan shifrlab saqlanadi. Eski token: <code className="font-mono">{tokenTarget?.tokenHint}</code>
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Yangi Telegram Bot Token
            </label>
            <input
              required
              type="password"
              autoComplete="new-password"
              value={newBotToken}
              onChange={(e) => setNewBotToken(e.target.value)}
              placeholder="123456789:AAH..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setTokenTarget(null)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium"
            >
              Bekor qilish
            </button>
            <button
              type="submit"
              disabled={tokenTarget ? botBusyId === tokenTarget.id : false}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-indigo-500 disabled:opacity-60"
            >
              {tokenTarget && botBusyId === tokenTarget.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Tekshirish va saqlash
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
