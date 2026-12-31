import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  CreditCard,
  Loader2,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import HelpButton from './HelpButton.tsx';

type TenantBadgeStatus = 'UNCONFIGURED' | 'ACTIVE' | 'DISABLED' | 'ERROR';

interface TenantHamyonListItem {
  tenantId: number;
  tenantName: string;
  tenantSlug: string;
  tenantStatus: string;
  clientName: string;
  botName: string;
  botUsername: string;
  adminName: string;
  adminLogin: string;
  isEnabled: boolean;
  shopId: string;
  shopKeyConfigured: boolean;
  cardConfigured: boolean;
  cardMasked: string;
  badgeStatus: TenantBadgeStatus;
  connectionStatus: string;
  lastVerifiedAt: string | null;
}

interface TenantHamyonSettingsPayload {
  tenantId: number;
  tenantName: string;
  tenantSlug: string;
  clientName: string;
  botName: string;
  botUsername: string;
  adminName: string;
  adminLogin: string;
  isEnabled: boolean;
  baseUrl: string;
  shopId: string;
  cardNumber: string;
  cardNumberFormatted: string;
  cardHolder: string;
  prepareUrl: string;
  completeUrl: string;
  suggestedBaseUrl: string;
  shopKeyConfigured: boolean;
  shopKeyMasked: string;
  configStatus: string;
  badgeStatus: TenantBadgeStatus;
  connectionStatus: string;
  lastVerifiedAt: string | null;
  lastError: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

interface Props {
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  toast: (message: string, type?: 'success' | 'error' | 'info') => void;
  initialTenantId?: number | null;
  embedded?: boolean;
}

function formatCardInput(raw: string): string {
  const digits = raw.replace(/\D+/g, '').slice(0, 16);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

const BADGE_META: Record<
  TenantBadgeStatus,
  { label: string; className: string }
> = {
  ACTIVE: {
    label: 'Faol',
    className:
      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  },
  DISABLED: {
    label: 'Faolsiz',
    className:
      'bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-400/30',
  },
  ERROR: {
    label: 'Ulanish xatosi',
    className:
      'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  },
  UNCONFIGURED: {
    label: 'Sozlanmagan',
    className:
      'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30',
  },
};

export function HamyonSettingsTab({
  authFetch,
  toast,
  initialTenantId = null,
  embedded = false,
}: Props) {
  const [tenants, setTenants] = useState<TenantHamyonListItem[]>([]);
  const [loadingList, setLoadingList] = useState(!initialTenantId);
  const [selectedTenantId, setSelectedTenantId] = useState<number | null>(
    initialTenantId,
  );
  const [data, setData] = useState<TenantHamyonSettingsPayload | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [clearShopKey, setClearShopKey] = useState(false);

  const [form, setForm] = useState({
    isEnabled: false,
    baseUrl: '',
    shopId: '',
    shopKey: '',
    cardNumber: '',
    cardHolder: '',
  });

  const loadTenants = useCallback(async () => {
    setLoadingList(true);
    try {
      const res = await authFetch('/api/v1/super-admin/tenants/hamyon-list');
      if (!res.ok) {
        toast('Tenantlar ro‘yxatini yuklab bo‘lmadi', 'error');
        return;
      }
      const payload = (await res.json()) as { tenants?: TenantHamyonListItem[] };
      const list = payload.tenants || [];
      setTenants(list);
      setSelectedTenantId((prev) => {
        if (prev && list.some((t) => t.tenantId === prev)) return prev;
        if (initialTenantId && list.some((t) => t.tenantId === initialTenantId)) {
          return initialTenantId;
        }
        return list[0]?.tenantId ?? null;
      });
    } finally {
      setLoadingList(false);
    }
  }, [authFetch, initialTenantId, toast]);

  const loadTenantSettings = useCallback(
    async (tenantId: number) => {
      setLoadingDetail(true);
      setTestNote(null);
      setTestFeedback(null);
      setClearShopKey(false);
      try {
        const res = await authFetch(
          `/api/v1/super-admin/tenants/${tenantId}/hamyon-settings`,
        );
        const d = (await res.json()) as TenantHamyonSettingsPayload & {
          error?: string;
        };
        if (!res.ok) {
          toast(d.error || 'Tenant Hamyon sozlamalarini yuklab bo‘lmadi', 'error');
          setData(null);
          return;
        }
        setData(d);
        setForm({
          isEnabled: Boolean(d.isEnabled),
          baseUrl: d.baseUrl || '',
          shopId: d.shopId || '',
          shopKey: '',
          cardNumber: formatCardInput(d.cardNumber || ''),
          cardHolder: d.cardHolder || '',
        });
      } finally {
        setLoadingDetail(false);
      }
    },
    [authFetch, toast],
  );

  useEffect(() => {
    if (initialTenantId) {
      setSelectedTenantId(initialTenantId);
    } else {
      void loadTenants();
    }
  }, [initialTenantId, loadTenants]);

  useEffect(() => {
    if (selectedTenantId) {
      void loadTenantSettings(selectedTenantId);
    }
  }, [selectedTenantId, loadTenantSettings]);

  const copyText = async (key: string, val: string) => {
    if (!val) return;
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
    if (!selectedTenantId) return;

    const cleanCardDigits = form.cardNumber.replace(/\D+/g, '');
    if (cleanCardDigits && cleanCardDigits.length !== 16) {
      toast('Karta raqami aynan 16 ta raqamdan iborat bo‘lishi kerak.', 'error');
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        isEnabled: form.isEnabled,
        baseUrl: form.baseUrl.trim(),
        shopId: form.shopId.trim(),
        cardNumber: cleanCardDigits,
        cardHolder: form.cardHolder.trim().replace(/\s+/g, ' '),
      };
      if (form.shopKey.trim()) {
        payload['shopKey'] = form.shopKey.trim();
      } else if (clearShopKey) {
        payload['clearShopKey'] = true;
      }

      const res = await authFetch(
        `/api/v1/super-admin/tenants/${selectedTenantId}/hamyon-settings`,
        {
          method: 'PUT',
          body: JSON.stringify(payload),
        },
      );
      const d = (await res.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !d.ok) {
        toast(d.error || 'Saqlashda xatolik yuz berdi', 'error');
        return;
      }
      toast(d.message || 'Tenant Hamyon sozlamalari saqlandi', 'success');
      setForm((p) => ({ ...p, shopKey: '' }));
      setClearShopKey(false);
      await loadTenantSettings(selectedTenantId);
      if (!initialTenantId) {
        void loadTenants();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!selectedTenantId) return;
    setTesting(true);
    setTestNote(null);
    setTestFeedback(null);
    try {
      const res = await authFetch(
        `/api/v1/super-admin/tenants/${selectedTenantId}/hamyon-settings/test`,
        {
          method: 'POST',
        },
      );
      const d = (await res.json()) as {
        ok?: boolean;
        message?: string;
        note?: string;
        error?: string;
      };
      const message = d.message || d.error || 'Ulanishni tekshirib bo‘lmadi.';
      setTestFeedback({ ok: Boolean(d.ok), message });
      if (d.note) setTestNote(d.note);
      toast(message, d.ok ? 'success' : 'error');
      await loadTenantSettings(selectedTenantId);
      if (!initialTenantId) {
        void loadTenants();
      }
    } finally {
      setTesting(false);
    }
  };

  const badge = data ? BADGE_META[data.badgeStatus] : null;
  const cardDigits = form.cardNumber.replace(/\D+/g, '');

  return (
    <div className={embedded ? 'space-y-4' : 'space-y-5'}>
      {/* Global Disabled Notice Banner */}
      {!embedded && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-2.5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                Global Hamyon API faolsizlantirilgan.
              </p>
              <p className="text-xs text-amber-900/85 dark:text-amber-100/80 leading-relaxed">
                Endilikda har bir tenant uchun Hamyon API alohida sozlanadi. Tenant sozlamalarini Bot Constructor yoki Client Adminlar bo‘limi orqali boshqarishingiz mumkin.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 pl-8">
            <span className="inline-flex items-center rounded-md border border-slate-400/40 bg-white/70 dark:bg-slate-900/70 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Global sozlama: Faolsiz
            </span>
            <span className="inline-flex items-center rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              Tenant sozlamalari: Alohida boshqariladi
            </span>
          </div>
        </div>
      )}

      {/* Tenant Selector (hidden when opened inside a specific tenant modal) */}
      {!initialTenantId && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-300">
              Tenantni tanlang
              <HelpButton
                page="Tizim sozlamalari"
                section="Hamyon API"
                elementType="INPUT"
                field="Tenantni tanlang"
                fieldKey="sa_hamyon_tenant_select"
                description="Har bir tenantning Hamyon API, Shop ID, Shop Key va karta rekvizitlari butunlay mustaqil saqlanadi."
              />
            </label>
            <span className="text-[11px] text-slate-500">
              Jami: {tenants.length} ta tenant
            </span>
          </div>

          {loadingList ? (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-2">
              <Loader2 className="h-4 w-4 animate-spin" /> Tenantlar yuklanmoqda...
            </div>
          ) : tenants.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">
              Hozircha tenantlar mavjud emas. Avval Bot Constructor orqali tenant yarating.
            </p>
          ) : (
            <select
              value={selectedTenantId ?? ''}
              onChange={(e) => setSelectedTenantId(Number(e.target.value) || null)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm"
            >
              <option value="">Tenantni tanlang</option>
              {tenants.map((t) => (
                <option key={t.tenantId} value={t.tenantId}>
                  {t.tenantName}
                  {t.botUsername ? ` (@${t.botUsername})` : ''} — {BADGE_META[t.badgeStatus].label}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      {/* Selected Tenant Form */}
      {selectedTenantId && loadingDetail ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-slate-500">
          <Loader2 className="mx-auto h-5 w-5 animate-spin mb-2" />
          Tenant Hamyon API sozlamalari yuklanmoqda...
        </div>
      ) : selectedTenantId && data ? (
        <form
          onSubmit={handleSave}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5"
        >
          {/* Header with tenant identity and status badge */}
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span className="truncate">{data.tenantName}</span>
                </h3>
                {badge && (
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Bot: <span className="font-mono">{data.botUsername ? `@${data.botUsername}` : 'Biriktirilmagan'}</span>
                <span aria-hidden="true"> · </span>
                Client Admin: <span className="font-medium text-slate-700 dark:text-slate-300">{data.adminName}</span>
                {data.adminLogin && <span className="font-mono"> ({data.adminLogin})</span>}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={testing || saving}
                onClick={handleTest}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
              >
                {testing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Ulanishni tekshirish
              </button>
              <button
                type="submit"
                disabled={saving || testing}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-60 whitespace-nowrap"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Saqlash
              </button>
            </div>
          </div>

          {/* Safe Runtime Status Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg bg-slate-50 dark:bg-slate-950 p-4 text-xs tabular-nums">
            <div>
              <p className="text-slate-500">Saqlangan Shop Key</p>
              <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                {data.shopKeyConfigured ? data.shopKeyMasked || '********' : 'O‘rnatilmagan'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Oxirgi tekshiruv</p>
              <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                {data.lastVerifiedAt
                  ? new Date(data.lastVerifiedAt).toLocaleString('uz-UZ')
                  : 'Tekshirilmagan'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Karta rekviziti</p>
              <p className="mt-1 font-mono text-slate-900 dark:text-slate-100">
                {data.cardNumber ? data.cardNumberFormatted : 'Kiritilmagan'}
              </p>
            </div>
            {data.lastError && !testFeedback && (
              <p className="sm:col-span-3 text-rose-600 dark:text-rose-400">
                {data.lastError}
              </p>
            )}
            {testFeedback && (
              <p
                className={`sm:col-span-3 font-medium ${
                  testFeedback.ok
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {testFeedback.message}
              </p>
            )}
            {testNote && (
              <p className="sm:col-span-3 text-amber-700 dark:text-amber-400 leading-relaxed">
                {testNote}
              </p>
            )}
          </div>

          {/* Toggle Enabled */}
          <label className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 cursor-pointer">
            <div className="min-w-0">
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                Hamyon API yoqilgan
                <HelpButton contextKey="sa.hamyon.enabled" currentValue={form.isEnabled} />
              </p>
              <p className="text-[11px] text-slate-500">
                O‘chirilgan bo‘lsa, faqat ushbu tenantda yangi Hamyon to‘lov buyurtmasi yaratish bloklanadi.
              </p>
            </div>
            <input
              type="checkbox"
              checked={form.isEnabled}
              onChange={(e) => setForm((p) => ({ ...p, isEnabled: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300 text-emerald-600"
            />
          </label>

          {/* Form Fields */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Base URL (HTTPS)
                  <HelpButton contextKey="sa.hamyon.base_url" currentValue={form.baseUrl} />
                </label>
                {!form.baseUrl && (
                  <button
                    type="button"
                    onClick={() =>
                      setForm((p) => ({ ...p, baseUrl: data.suggestedBaseUrl }))
                    }
                    className="text-[11px] text-indigo-500 hover:underline"
                  >
                    {data.suggestedBaseUrl} qo‘yish
                  </button>
                )}
              </div>
              <input
                value={form.baseUrl}
                onChange={(e) => setForm((p) => ({ ...p, baseUrl: e.target.value }))}
                placeholder="https://hamyon-api.uz"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Shop ID
                <HelpButton
                  page="Tizim sozlamalari"
                  section="Hamyon API"
                  elementType="INPUT"
                  field="Shop ID"
                  fieldKey="hamyon_shop_id"
                  description="Faqat ushbu tenantga tegishli @HamyonAPIBot do‘kon identifikatori."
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
                Shop Key
                <HelpButton contextKey="sa.hamyon.api_key" />
              </label>
              <input
                type="password"
                autoComplete="new-password"
                disabled={clearShopKey}
                value={form.shopKey}
                onChange={(e) => {
                  setClearShopKey(false);
                  setForm((p) => ({ ...p, shopKey: e.target.value }));
                }}
                placeholder={
                  data.shopKeyConfigured
                    ? 'Bo‘sh qoldiring — eski kalit saqlanadi'
                    : 'Yangi Shop Key kiriting'
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono disabled:opacity-50"
              />
              {data.shopKeyConfigured && (
                <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-500">
                    {clearShopKey
                      ? 'Saqlanganda Shop Key o‘chiriladi.'
                      : 'AES-256-GCM bilan shifrlangan.'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setClearShopKey((v) => !v);
                      setForm((p) => ({ ...p, shopKey: '' }));
                    }}
                    className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400 hover:underline"
                  >
                    <Trash2 className="h-3 w-3" />
                    {clearShopKey ? 'Bekor qilish' : 'Kalitni o‘chirish'}
                  </button>
                </div>
              )}
            </div>

            {/* Tenant Card Requisites */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                <CreditCard className="h-3.5 w-3.5 text-emerald-500" />
                Karta raqami (16 xona)
                <HelpButton
                  page="Tizim sozlamalari"
                  section="Hamyon API"
                  elementType="INPUT"
                  field="Karta raqami"
                  fieldKey="sa_tenant_hamyon_card_number"
                  description="Faqat ushbu tenant foydalanuvchilarining PaymentExperience oynasida ko‘rinadigan haqiqiy 16 xonali karta raqami."
                />
              </label>
              <input
                inputMode="numeric"
                maxLength={19}
                value={form.cardNumber}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    cardNumber: formatCardInput(e.target.value),
                  }))
                }
                placeholder="XXXX XXXX XXXX XXXX"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tracking-wider tabular-nums"
              />
              {cardDigits.length > 0 && cardDigits.length !== 16 && (
                <p className="mt-1 text-[11px] text-rose-500">
                  {cardDigits.length}/16 ta raqam kiritildi
                </p>
              )}
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Karta egasi
                <HelpButton
                  page="Tizim sozlamalari"
                  section="Hamyon API"
                  elementType="INPUT"
                  field="Karta egasi"
                  fieldKey="sa_tenant_hamyon_card_holder"
                  description="To‘lov oynasida ko‘rsatiladigan haqiqiy karta egasining ism-familiyasi."
                />
              </label>
              <input
                value={form.cardHolder}
                onChange={(e) =>
                  setForm((p) => ({ ...p, cardHolder: e.target.value }))
                }
                placeholder="ALIYEV VALI"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm uppercase"
              />
            </div>

            {/* Read-only Official Callback URLs */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Prepare URL (faqat o‘qish)
                  <HelpButton
                    page="Tizim sozlamalari"
                    section="Hamyon API"
                    elementType="INPUT"
                    field="Prepare URL"
                    fieldKey="hamyon_prepare_url"
                    description="Hamyon kabinetiga kiritiladigan rasmiy prepare_url manzili."
                  />
                </label>
                <button
                  type="button"
                  onClick={() => copyText('prepare', data.prepareUrl)}
                  className="inline-flex items-center gap-1 text-[11px] text-indigo-500 hover:underline"
                >
                  {copiedKey === 'prepare' ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  Nusxa
                </button>
              </div>
              <input
                readOnly
                value={data.prepareUrl}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 px-3 py-2 text-xs font-mono text-slate-600 dark:text-slate-400"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                  Complete URL (faqat o‘qish)
                  <HelpButton
                    page="Tizim sozlamalari"
                    section="Hamyon API"
                    elementType="INPUT"
                    field="Complete URL"
                    fieldKey="hamyon_complete_url"
                    description="Hamyon kabinetiga kiritiladigan rasmiy complete_url manzili."
                  />
                </label>
                <button
                  type="button"
                  onClick={() => copyText('complete', data.completeUrl)}
                  className="inline-flex items-center gap-1 text-[11px] text-indigo-500 hover:underline"
                >
                  {copiedKey === 'complete' ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  Nusxa
                </button>
              </div>
              <input
                readOnly
                value={data.completeUrl}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/70 px-3 py-2 text-xs font-mono text-slate-600 dark:text-slate-400"
              />
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
            <p className="font-medium text-slate-800 dark:text-slate-200">
              Tenant izolyatsiyasi va xavfsizlik:
            </p>
            <p>
              Har bir tenant faqat o‘zining <code className="font-mono">shop_id</code>, <code className="font-mono">shop_key</code> va karta rekvizitlaridan foydalanadi. Global fallback o‘chirilgan; callback imzosi{' '}
              <code className="font-mono">md5(shop_id + payment_id + amount + shop_key)</code> bilan tekshiriladi.
            </p>
          </div>
        </form>
      ) : null}
    </div>
  );
}
