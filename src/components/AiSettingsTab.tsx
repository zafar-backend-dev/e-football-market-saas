import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Loader2, Play, Sparkles } from 'lucide-react';
import HelpButton from './HelpButton.tsx';
import { TableSkeleton } from './ui.tsx';

interface AiSettingsData {
  provider: string;
  baseUrl: string;
  apiKeySet: boolean;
  apiKeyMasked: string;
  modelName: string;
  systemPrompt: string;
  temperature: number;
  maxOutputTokens: number;
  timeoutMs: number;
  maxHistory: number;
  retentionDays: number;
  isEnabled: boolean;
  clientAdminEnabled: boolean;
  superAdminEnabled: boolean;
  connectionStatus: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
  promptVersion: number;
}

interface PromptVersionRow {
  id: number;
  version: number;
  snapshotMasked: { modelName?: string; provider?: string; systemPrompt?: string } | null;
  createdAt: string;
}

interface AiErrorLog {
  id: number;
  level: string;
  message: string;
  createdAt: string;
}

export default function AiSettingsTab({
  authFetch,
  toast,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  toast: (t: string, tone?: 'success' | 'error' | 'info') => void;
}) {
  const [settings, setSettings] = useState<AiSettingsData | null>(null);
  const [versions, setVersions] = useState<PromptVersionRow[]>([]);
  const [errors, setErrors] = useState<AiErrorLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const [form, setForm] = useState({
    provider: 'GEMINI',
    baseUrl: '',
    newApiKey: '',
    modelName: 'gemini-helium',
    systemPrompt: '',
    temperature: 0.2,
    maxOutputTokens: 700,
    timeoutMs: 15000,
    maxHistory: 6,
    retentionDays: 30,
    isEnabled: true,
    clientAdminEnabled: true,
    superAdminEnabled: true,
  });

  // Prompt playground
  const [testRole, setTestRole] = useState<'SUPER_ADMIN' | 'CLIENT_ADMIN'>('CLIENT_ADMIN');
  const [testContextKey, setTestContextKey] = useState('ca.pricing.max_amount');
  const [testPrompt, setTestPrompt] = useState('Bu maydon nima uchun kerak? Misol bilan tushuntiring.');
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [testingPrompt, setTestingPrompt] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/v1/super-admin/ai/settings');
      if (!res.ok) {
        toast('AI sozlamalarini yuklab bo‘lmadi', 'error');
        return;
      }
      const data = (await res.json()) as {
        settings: AiSettingsData;
        promptVersions: PromptVersionRow[];
        recentErrors: AiErrorLog[];
      };
      setSettings(data.settings);
      setVersions(data.promptVersions || []);
      setErrors(data.recentErrors || []);
      setForm({
        provider: data.settings.provider || 'GEMINI',
        baseUrl: data.settings.baseUrl || '',
        newApiKey: '',
        modelName: data.settings.modelName || 'gemini-helium',
        systemPrompt: data.settings.systemPrompt || '',
        temperature: data.settings.temperature,
        maxOutputTokens: data.settings.maxOutputTokens,
        timeoutMs: data.settings.timeoutMs,
        maxHistory: data.settings.maxHistory,
        retentionDays: data.settings.retentionDays,
        isEnabled: data.settings.isEnabled,
        clientAdminEnabled: data.settings.clientAdminEnabled,
        superAdminEnabled: data.settings.superAdminEnabled,
      });
    } finally {
      setLoading(false);
    }
  }, [authFetch, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/v1/super-admin/ai/settings', {
        method: 'PUT',
        body: JSON.stringify({
          provider: form.provider.trim(),
          baseUrl: form.baseUrl.trim(),
          // Blank API key NEVER wipes existing encrypted key on backend
          newApiKey: form.newApiKey.trim() || undefined,
          modelName: form.modelName.trim(),
          systemPrompt: form.systemPrompt.trim(),
          temperature: Number(form.temperature),
          maxOutputTokens: Number(form.maxOutputTokens),
          timeoutMs: Number(form.timeoutMs),
          maxHistory: Number(form.maxHistory),
          retentionDays: Number(form.retentionDays),
          isEnabled: form.isEnabled,
          clientAdminEnabled: form.clientAdminEnabled,
          superAdminEnabled: form.superAdminEnabled,
        }),
      });
      const body = (await res.json()) as { error?: string; message?: string };
      if (!res.ok) {
        toast(body.error || 'AI sozlamalarini saqlab bo‘lmadi', 'error');
        return;
      }
      toast(body.message || 'AI sozlamalari saqlandi', 'success');
      setForm((p) => ({ ...p, newApiKey: '' }));
      void load();
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    try {
      const res = await authFetch('/api/v1/super-admin/ai/test-connection', { method: 'POST' });
      const body = (await res.json()) as { ok?: boolean; message?: string };
      toast(body.message || 'Tekshiruv yakunlandi', body.ok ? 'success' : 'error');
      void load();
    } finally {
      setTesting(false);
    }
  };

  const handleTestPrompt = async (e: FormEvent) => {
    e.preventDefault();
    setTestingPrompt(true);
    setTestOutput(null);
    try {
      const res = await authFetch('/api/v1/super-admin/ai/test-prompt', {
        method: 'POST',
        body: JSON.stringify({
          prompt: testPrompt,
          contextKey: testContextKey,
          role: testRole,
        }),
      });
      const body = (await res.json()) as { ok?: boolean; response?: string; error?: string };
      if (!res.ok || !body.ok) {
        toast(body.error || 'Sinov so‘rovi muvaffaqiyatsiz', 'error');
        return;
      }
      setTestOutput(body.response || '');
    } finally {
      setTestingPrompt(false);
    }
  };

  if (loading && !settings) return <TableSkeleton rows={5} />;
  if (!settings) return null;

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSave}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
                AI Assistant konfiguratsiyasi (DB-driven)
                <HelpButton contextKey="sa.settings.tab.ai" />
              </h3>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                API kalit PostgreSQL da AES-256-GCM bilan shifrlangan. O‘zgarishlar server restartisiz kuchga kiradi.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={testing}
              onClick={handleTestConnection}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
            >
              {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
              Ulanishni tekshirish
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-indigo-500 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Saqlash
            </button>
          </div>
        </div>

        {/* Status summary */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg bg-slate-50 dark:bg-slate-950 p-4 text-xs tabular-nums">
          <div>
            <p className="text-slate-500">Ulanish holati</p>
            <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{settings.connectionStatus}</p>
          </div>
          <div>
            <p className="text-slate-500">Saqlangan API kalit</p>
            <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
              {settings.apiKeySet ? settings.apiKeyMasked : 'O‘rnatilmagan'}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Prompt versiyasi</p>
            <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">v{settings.promptVersion}</p>
          </div>
          {settings.lastError && (
            <p className="sm:col-span-3 text-rose-600 dark:text-rose-400">{settings.lastError}</p>
          )}
        </div>

        {/* Fields */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              <span>AI Provider</span>
              <HelpButton
                field="AI Provider"
                section="AI Assistant"
                page="Tizim sozlamalari"
                elementType="SELECT"
                fieldKey="ai_provider"
                description="AI yordamchi ishlatadigan provider. Hozirda Gemini (@google/genai) SSE streaming bilan qo‘llab-quvvatlanadi."
                currentValue={form.provider}
              />
            </label>
            <select
              value={form.provider}
              onChange={(e) => setForm((p) => ({ ...p, provider: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="GEMINI">Gemini (@google/genai)</option>
            </select>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Model nomi
              <HelpButton contextKey="sa.ai.model" currentValue={form.modelName} />
            </label>
            <input
              required
              list="ai-model-presets"
              value={form.modelName}
              onChange={(e) => setForm((p) => ({ ...p, modelName: e.target.value }))}
              placeholder="gemini-helium yoki gemini-3.5-flash-lite"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
            />
            <datalist id="ai-model-presets">
              <option value="gemini-3.5-flash-lite">Eng tez (minimal kechikish)</option>
              <option value="gemini-helium">Tez va sifatli (tavsiya etiladi)</option>
            </datalist>
            <p className="mt-1 text-[11px] text-slate-500">
              Eng tezkor javob uchun <code className="font-mono">gemini-3.5-flash-lite</code> yoki <code className="font-mono">gemini-helium</code> (minimal thinking) tanlang.
            </p>
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Yangi API Key {settings.apiKeySet && '(bo‘sh qoldirsangiz saqlanadi)'}
              <HelpButton contextKey="sa.ai.api_key" />
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={form.newApiKey}
              onChange={(e) => setForm((p) => ({ ...p, newApiKey: e.target.value }))}
              placeholder={settings.apiKeySet ? 'O‘zgartirish uchun yangi kalit kiriting' : 'AIza...'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              <span>API Base URL (ixtiyoriy)</span>
              <HelpButton
                field="API Base URL"
                section="AI Assistant"
                page="Tizim sozlamalari"
                elementType="INPUT"
                fieldKey="ai_base_url"
                description="Standart Google Gemini endpoint o‘rniga maxsus proxy URL ishlatish uchun. Bo‘sh qoldirsangiz eng tez rasmiy endpoint ishlatiladi."
                currentValue={form.baseUrl}
              />
            </label>
            <input
              value={form.baseUrl}
              onChange={(e) => setForm((p) => ({ ...p, baseUrl: e.target.value }))}
              placeholder="Standart Gemini endpoint"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
            />
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              <span>Temperature (0 – 2)</span>
              <HelpButton
                field="Temperature"
                section="AI Assistant"
                page="Tizim sozlamalari"
                elementType="INPUT"
                fieldKey="ai_temperature"
                description="Javobning ijodiylik darajasi. Past qiymat (0.2) aniq va barqaror javob beradi. Gemini Helium / Lite modellarida thinking_level: minimal ishlatiladi."
                currentValue={form.temperature}
              />
            </label>
            <input
              type="number"
              step="0.1"
              min={0}
              max={2}
              value={form.temperature}
              onChange={(e) => setForm((p) => ({ ...p, temperature: Number(e.target.value) }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              <span>Max Output Tokens</span>
              <HelpButton
                field="Max Output Tokens"
                section="AI Assistant"
                page="Tizim sozlamalari"
                elementType="INPUT"
                fieldKey="ai_max_output_tokens"
                description="AI javobining maksimal hajmi (500–800 token tez va yetarli javob beradi). Katta qiymat javob vaqtini oshirishi mumkin."
                currentValue={form.maxOutputTokens}
              />
            </label>
            <input
              type="number"
              min={128}
              max={8192}
              value={form.maxOutputTokens}
              onChange={(e) => setForm((p) => ({ ...p, maxOutputTokens: Number(e.target.value) }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
            />
          </div>

          <div>
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              <span>Request Timeout (ms)</span>
              <HelpButton
                field="Request Timeout (ms)"
                section="AI Assistant"
                page="Tizim sozlamalari"
                elementType="INPUT"
                fieldKey="ai_timeout_ms"
                description="AI serverdan javob kutishning maksimal vaqti (millisekund). 15000 ms (15 soniya) tavsiya etiladi — uzoq qotib qolishning oldini oladi."
                validation="3000 dan 60000 ms gacha."
                currentValue={form.timeoutMs}
              />
            </label>
            <input
              type="number"
              min={3000}
              max={60000}
              value={form.timeoutMs}
              onChange={(e) => setForm((p) => ({ ...p, timeoutMs: Number(e.target.value) }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Suhbat tarixi
                <HelpButton contextKey="sa.ai.max_history" currentValue={form.maxHistory} />
              </label>
              <input
                type="number"
                min={2}
                max={30}
                value={form.maxHistory}
                onChange={(e) => setForm((p) => ({ ...p, maxHistory: Number(e.target.value) }))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Saqlash (kun)
                <HelpButton contextKey="sa.ai.retention" currentValue={form.retentionDays} />
              </label>
              <input
                type="number"
                min={1}
                max={365}
                value={form.retentionDays}
                onChange={(e) => setForm((p) => ({ ...p, retentionDays: Number(e.target.value) }))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              System Prompt (v{settings.promptVersion})
              <HelpButton contextKey="sa.ai.system_prompt" />
            </label>
            <textarea
              rows={7}
              value={form.systemPrompt}
              onChange={(e) => setForm((p) => ({ ...p, systemPrompt: e.target.value }))}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono leading-relaxed"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-2 text-sm">
          <div className="inline-flex items-center gap-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.isEnabled}
                onChange={(e) => setForm((p) => ({ ...p, isEnabled: e.target.checked }))}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>AI Assistant yoqilgan</span>
            </label>
            <HelpButton page="Tizim sozlamalari" section="AI Assistant" elementType="CHECKBOX" field="AI Assistant yoqilgan" fieldKey="ai_enabled" description="Butun platforma bo‘ylab kontekstli AI yordamchini global yoqish yoki o‘chirish tugmasi." currentValue={form.isEnabled} />
          </div>
          <div className="inline-flex items-center gap-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.clientAdminEnabled}
                onChange={(e) => setForm((p) => ({ ...p, clientAdminEnabled: e.target.checked }))}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Client Admin AI</span>
            </label>
            <HelpButton page="Tizim sozlamalari" section="AI Assistant" elementType="CHECKBOX" field="Client Admin AI" fieldKey="ai_client_enabled" description="Client Admin panelida AI yordamchidan foydalanishga ruxsat beradi (qat’iy tenant izolyatsiyasi bilan)." currentValue={form.clientAdminEnabled} />
          </div>
          <div className="inline-flex items-center gap-1.5">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.superAdminEnabled}
                onChange={(e) => setForm((p) => ({ ...p, superAdminEnabled: e.target.checked }))}
                className="rounded border-slate-300 text-indigo-600"
              />
              <span>Super Admin AI</span>
            </label>
            <HelpButton page="Tizim sozlamalari" section="AI Assistant" elementType="CHECKBOX" field="Super Admin AI" fieldKey="ai_super_enabled" description="Super Admin panelida AI yordamchidan foydalanishga ruxsat beradi." currentValue={form.superAdminEnabled} />
          </div>
        </div>
      </form>

      {/* Prompt Test Playground */}
      <form
        onSubmit={handleTestPrompt}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-indigo-500" />
            <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              System Prompt sinov maydoni
            </h4>
            <HelpButton page="Tizim sozlamalari" section="AI Assistant" elementType="SECTION" field="System Prompt sinov maydoni" fieldKey="ai_prompt_playground" description="Yangi prompt va model sozlamalarini Client Admin yoki Super Admin rolida jonli sinab ko‘rish uchun." />
          </div>
          <button
            type="submit"
            disabled={testingPrompt}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
          >
            {testingPrompt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Sinab ko‘rish
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <select
            value={testRole}
            onChange={(e) => setTestRole(e.target.value as 'SUPER_ADMIN' | 'CLIENT_ADMIN')}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          >
            <option value="CLIENT_ADMIN">CLIENT_ADMIN kontekstida sinash</option>
            <option value="SUPER_ADMIN">SUPER_ADMIN kontekstida sinash</option>
          </select>
          <input
            value={testContextKey}
            onChange={(e) => setTestContextKey(e.target.value)}
            placeholder="ca.pricing.max_amount"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
          />
        </div>
        <textarea
          rows={2}
          value={testPrompt}
          onChange={(e) => setTestPrompt(e.target.value)}
          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
        />
        {testOutput && (
          <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 text-xs leading-relaxed whitespace-pre-wrap text-slate-800 dark:text-slate-200">
            {testOutput}
          </div>
        )}
      </form>

      {/* Prompt Versions & Recent AI Errors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1.5">
            <h4 className="font-display text-sm font-semibold">System Prompt versiyalari</h4>
            <HelpButton page="Tizim sozlamalari" section="AI Assistant" elementType="SECTION" field="System Prompt versiyalari" fieldKey="ai_prompt_versions" description="System Prompt har safar o‘zgartirilganda avtomatik yaratiladigan versiya tarixi." />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs tabular-nums">
            {versions.length === 0 ? (
              <p className="p-4 text-slate-500">Hozircha faqat boshlang‘ich v1 prompt mavjud.</p>
            ) : (
              versions.map((v) => (
                <div key={v.id} className="px-5 py-3 flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold">v{v.version}</span>
                  <span className="text-slate-500 truncate">{v.snapshotMasked?.modelName || '—'}</span>
                  <span className="font-mono text-slate-400">
                    {new Date(v.createdAt).toLocaleDateString('uz-UZ')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center gap-1.5">
            <h4 className="font-display text-sm font-semibold">So‘nggi AI hodisalari / xatolar</h4>
            <HelpButton page="Tizim sozlamalari" section="AI Assistant" elementType="SECTION" field="So‘nggi AI hodisalari" fieldKey="ai_recent_errors" description="AI so‘rovlaridagi xatolik kodlari va javob vaqti (latencyMs) loglari." />
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs tabular-nums">
            {errors.length === 0 ? (
              <p className="p-4 text-slate-500">Xatoliklar qayd etilmagan.</p>
            ) : (
              errors.map((err) => (
                <div key={err.id} className="px-5 py-3 space-y-0.5">
                  <p className="text-slate-800 dark:text-slate-200">{err.message}</p>
                  <p className="font-mono text-[11px] text-slate-400">
                    {new Date(err.createdAt).toLocaleString('uz-UZ')}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
