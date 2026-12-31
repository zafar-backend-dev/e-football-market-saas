import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, Loader2, ShieldCheck } from 'lucide-react';
import HelpButton from './HelpButton.tsx';

interface HamyonSettingsPayload {
  id: number;
  shopId: string;
  shopKeySet: boolean;
  shopKeyMasked: string;
  baseUrl: string;
  prepareUrl: string;
  completeUrl: string;
  suggestedBaseUrl: string;
  suggestedPrepareUrl: string;
  suggestedCompleteUrl: string;
  isEnabled: boolean;
  connectionStatus: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
  updatedAt: string;
}

interface Props {
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  toast: (message: string, type?: 'success' | 'error' | 'info') => void;
}

export function HamyonSettingsTab({ authFetch, toast }: Props) {
  const [data, setData] = useState<HamyonSettingsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [form, setForm] = useState({
    shopId: '',
    newShopKey: '',
    baseUrl: '',
    prepareUrl: '',
    completeUrl: '',
    isEnabled: false,
  });

  const load = async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/v1/super-admin/hamyon/settings');
      if (!res.ok) {
        toast('Hamyon sozlamalarini yuklab bo‘lmadi', 'error');
        return;
      }
      const d = (await res.json()) as HamyonSettingsPayload;
      setData(d);
      setForm({
        shopId: d.shopId || '',
        newShopKey: '',
        baseUrl: d.baseUrl || '',
        prepareUrl: d.prepareUrl || '',
        completeUrl: d.completeUrl || '',
        isEnabled: Boolean(d.isEnabled),
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const copyText = async (key: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
      toast('Nusxalandi', 'success');
    } catch {
      toast('Nusxalab bo‘lmadi', 'error');
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/v1/super-admin/hamyon/settings', {
        method: 'PUT',
        body: JSON.stringify({
          shopId: form.shopId.trim(),
          newShopKey: form.newShopKey.trim() || undefined,
          baseUrl: form.baseUrl.trim(),
          prepareUrl: form.prepareUrl.trim(),
          completeUrl: form.completeUrl.trim(),
          isEnabled: form.isEnabled,
        }),
      });
      const d = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !d.ok) {
        toast(d.error || 'Saqlashda xatolik', 'error');
        return;
      }
      toast(d.message || 'Saqlandi', 'success');
      setForm((p) => ({ ...p, newShopKey: '' }));
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestNote(null);
    try {
      const res = await authFetch('/api/v1/super-admin/hamyon/test-connection', {
        method: 'POST',
      });
      const d = (await res.json()) as { ok?: boolean; message?: string; note?: string; error?: string };
      if (d.ok) {
        toast(d.message || 'Ulanish tasdiqlandi', 'success');
        if (d.note) setTestNote(d.note);
      } else {
        toast(d.message || d.error || 'Ulanishda xatolik', 'error');
      }
      await load();
    } finally {
      setTesting(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
        <Loader2 className="mx-auto h-5 w-5 animate-spin mb-2" />
        Hamyon API sozlamalari yuklanmoqda...
      </div>
    );
  }

  return (
    <form
      onSubmit={handleSave}
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div>
          <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-500" />
            Hamyon API integratsiyasi (rasmiy REST API)
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Barcha sozlamalar PostgreSQL da saqlanadi, <code className="font-mono">shop_key</code> AES-256-GCM bilan shifrlanadi. Bo‘sh qoldirilgan kalit mavjud qiymatni o‘chirmaydi.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
          >
            {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Ulanishni tekshirish
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Saqlash
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg bg-slate-50 dark:bg-slate-950 p-4 text-xs tabular-nums">
        <div>
          <p className="text-slate-500">Integratsiya holati</p>
          <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{data.connectionStatus}</p>
        </div>
        <div>
          <p className="text-slate-500">Saqlangan Shop Key</p>
          <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
            {data.shopKeySet ? data.shopKeyMasked : 'O‘rnatilmagan'}
          </p>
        </div>
        <div>
          <p className="text-slate-500">Oxirgi tekshiruv</p>
          <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
            {data.lastVerifiedAt ? new Date(data.lastVerifiedAt).toLocaleString('uz-UZ') : '—'}
          </p>
        </div>
        {data.lastError && (
          <p className="sm:col-span-3 text-rose-600 dark:text-rose-400">{data.lastError}</p>
        )}
        {testNote && (
          <p className="sm:col-span-3 text-amber-600 dark:text-amber-400">{testNote}</p>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Shop ID
            <HelpButton
              page="Tizim sozlamalari"
              section="Hamyon API"
              elementType="INPUT"
              field="Shop ID"
              fieldKey="hamyon_shop_id"
              description="@HamyonAPIBot kabinetidan olingan do‘kon raqamli identifikatori (shop_id)."
              currentValue={form.shopId}
            />
          </label>
          <input
            value={form.shopId}
            onChange={(e) => setForm((p) => ({ ...p, shopId: e.target.value }))}
            placeholder="Masalan: 12"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
          />
        </div>

        <div>
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
            Shop Key {data.shopKeySet ? '(yangilash uchun kiriting — bo‘sh qoldirsangiz saqlanadi)' : ''}
            <HelpButton contextKey="sa.hamyon.api_key" />
          </label>
          <input
            type="password"
            autoComplete="new-password"
            value={form.newShopKey}
            onChange={(e) => setForm((p) => ({ ...p, newShopKey: e.target.value }))}
            placeholder={data.shopKeySet ? 'Replace Secret: yangi shop_key' : 'sk_...'}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
          />
        </div>

        <div className="md:col-span-2">
          <div className="flex items-center justify-between mb-1">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              API Base URL
              <HelpButton contextKey="sa.hamyon.base_url" currentValue={form.baseUrl} />
            </label>
            {!form.baseUrl && (
              <button
                type="button"
                onClick={() => setForm((p) => ({ ...p, baseUrl: data.suggestedBaseUrl }))}
                className="text-[11px] text-indigo-500 hover:underline"
              >
                Tavsiyani qo‘yish ({data.suggestedBaseUrl})
              </button>
            )}
          </div>
          <input
            value={form.baseUrl}
            onChange={(e) => setForm((p) => ({ ...p, baseUrl: e.target.value }))}
            placeholder={data.suggestedBaseUrl}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              Prepare Callback URL
              <HelpButton
                page="Tizim sozlamalari"
                section="Hamyon API"
                elementType="INPUT"
                field="Prepare Callback URL"
                fieldKey="hamyon_prepare_url"
                description="Hamyon do‘kon sozlamalariga kiritiladigan prepare_url HTTPS manzili."
                currentValue={form.prepareUrl}
              />
            </label>
            <button
              type="button"
              onClick={() => copyText('prepare', form.prepareUrl || data.suggestedPrepareUrl)}
              className="inline-flex items-center gap-1 text-[11px] text-indigo-500 hover:underline"
            >
              {copiedKey === 'prepare' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              Nusxa
            </button>
          </div>
          <input
            value={form.prepareUrl}
            onChange={(e) => setForm((p) => ({ ...p, prepareUrl: e.target.value }))}
            placeholder={data.suggestedPrepareUrl}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
          />
        </div>

        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
              Complete Callback URL
              <HelpButton
                page="Tizim sozlamalari"
                section="Hamyon API"
                elementType="INPUT"
                field="Complete Callback URL"
                fieldKey="hamyon_complete_url"
                description="Hamyon paid/cancel natijasini yuboradigan complete_url HTTPS manzili."
                currentValue={form.completeUrl}
              />
            </label>
            <button
              type="button"
              onClick={() => copyText('complete', form.completeUrl || data.suggestedCompleteUrl)}
              className="inline-flex items-center gap-1 text-[11px] text-indigo-500 hover:underline"
            >
              {copiedKey === 'complete' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              Nusxa
            </button>
          </div>
          <input
            value={form.completeUrl}
            onChange={(e) => setForm((p) => ({ ...p, completeUrl: e.target.value }))}
            placeholder={data.suggestedCompleteUrl}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
          />
        </div>
      </div>

      <label className="flex items-center gap-2.5 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
        <input
          type="checkbox"
          checked={form.isEnabled}
          onChange={(e) => setForm((p) => ({ ...p, isEnabled: e.target.checked }))}
          className="rounded border-slate-300 text-indigo-600"
        />
        <span>Hamyon API to‘lov tizimini yoqish</span>
        <HelpButton contextKey="sa.hamyon.enabled" currentValue={form.isEnabled} />
      </label>

      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
        <p className="font-medium text-slate-800 dark:text-slate-200">Rasmiy HamyonAPI callback imzosi:</p>
        <p className="font-mono text-[11px]">sign = md5(shop_id + payment_id + amount + shop_key)</p>
        <p>
          Yangi sozlamalar saqlangan zahoti server restartisiz kuchga kiradi. Hujjatda alohida auth-ping endpointi ko‘rsatilmagani uchun ulanish testi <code className="font-mono">GET /payment/status</code> orqali xavfsiz (read-only) tekshiriladi.
        </p>
      </div>
    </form>
  );
}
