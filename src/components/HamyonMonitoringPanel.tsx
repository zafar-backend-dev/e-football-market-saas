import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CreditCard,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import HelpButton, { ColLabel } from './HelpButton.tsx';

interface PaymentSummary {
  id: number;
  orderCode: string;
  paymentId: string | null;
  tenantId: number;
  tenantName: string;
  botUsername: string | null;
  userLabel: string;
  paymentType: string;
  baseAmountUzs: number;
  paymentAdjustmentUzs: number;
  uniqueAmountUzs: number;
  currency: string;
  status: string;
  providerStatus: string | null;
  lastError: string | null;
  cancelReason: string | null;
  callbacksCount: number;
  createdAt: string;
  paidAt: string | null;
  expiresAt: string;
}

interface MonitoringResponse {
  hamyonStatus: {
    configured: boolean;
    enabled: boolean;
    endpointHost: string | null;
    mode: string;
    connectionStatus: string;
    lastVerifiedAt: string | null;
    lastError: string | null;
  };
  stats: {
    totalCount: number;
    paidCount: number;
    pendingCount: number;
    cancelledCount: number;
    errorCount: number;
    totalRevenueUzs: number;
    todayRevenueUzs: number;
    lastCallbackAt: string | null;
    callbacksTotal: number;
    duplicateCallbacksCount: number;
  };
  revenueByTenant: Array<{
    tenantId: number;
    tenantName: string;
    paidCount: number;
    revenueUzs: number;
  }>;
  payments: PaymentSummary[];
}

interface PaymentDetailResponse {
  payment: PaymentSummary & {
    providerMetadata?: Record<string, unknown> | null;
    reconciliationNote?: string | null;
    cancelledAt?: string | null;
  };
  tenant: { id: number; name: string; slug: string } | null;
  bot: { id: number; botUsername: string } | null;
  user: { id: number; firstName: string; username: string | null; telegramId: string } | null;
  callbacks: Array<{
    id: number;
    callbackType: string;
    providerStatus: string;
    amountRaw: string;
    signatureValid: boolean;
    processingStatus: string;
    errorMessage: string | null;
    receivedAt: string;
  }>;
}

interface Props {
  authFetch: (url: string, init?: RequestInit) => Promise<Response>;
  toast: (message: string, type?: 'success' | 'error' | 'info') => void;
  wsSeq?: number;
}

const formatUzs = (n: number) => `${Math.round(n).toLocaleString('uz-UZ')} so‘m`;
const formatTime = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString('uz-UZ', { dateStyle: 'short', timeStyle: 'short' }) : '—';

const STATUS_BADGE: Record<string, string> = {
  PAID: 'text-emerald-600 dark:text-emerald-400',
  PENDING: 'text-amber-600 dark:text-amber-400',
  WAITING: 'text-amber-600 dark:text-amber-400',
  PREPARE: 'text-sky-600 dark:text-sky-400',
  CREATED: 'text-slate-500',
  CANCEL_REQUESTED: 'text-amber-500',
  CANCELLED: 'text-slate-500',
  EXPIRED: 'text-slate-500',
  FAILED: 'text-rose-600 dark:text-rose-400',
  RECONCILIATION_REQUIRED: 'text-rose-600 dark:text-rose-400',
};

export function HamyonMonitoringPanel({ authFetch, toast, wsSeq }: Props) {
  const [data, setData] = useState<MonitoringResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [tenantFilter, setTenantFilter] = useState('');
  const [search, setSearch] = useState('');
  const [detail, setDetail] = useState<PaymentDetailResponse | null>(null);
  const [reconcileNote, setReconcileNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (tenantFilter) qs.set('tenantId', tenantFilter);
      if (search.trim()) qs.set('search', search.trim());
      const res = await authFetch(`/api/v1/super-admin/hamyon/payments?${qs.toString()}`);
      if (!res.ok) {
        toast('Hamyon monitoring ma’lumotlarini yuklab bo‘lmadi', 'error');
        return;
      }
      setData((await res.json()) as MonitoringResponse);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [statusFilter, tenantFilter, wsSeq]);

  const openDetail = async (id: number) => {
    const res = await authFetch(`/api/v1/super-admin/hamyon/payments/${id}`);
    if (!res.ok) {
      toast('To‘lov tafsilotini yuklab bo‘lmadi', 'error');
      return;
    }
    setDetail((await res.json()) as PaymentDetailResponse);
    setReconcileNote('');
  };

  const handleCheckStatus = async (id: number) => {
    setBusy(true);
    try {
      const res = await authFetch(`/api/v1/payments/${id}/check`, { method: 'POST' });
      const d = (await res.json()) as { message?: string; verified?: boolean; error?: string };
      toast(d.message || d.error || 'Tekshirildi', d.verified ? 'success' : 'info');
      await openDetail(id);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleReconcile = async (action: 'APPROVE_PAID' | 'MARK_CANCELLED') => {
    if (!detail) return;
    if (reconcileNote.trim().length < 5) {
      toast('Kamida 5 belgili asosli izoh kiriting', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await authFetch(`/api/v1/super-admin/hamyon/payments/${detail.payment.id}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({ action, note: reconcileNote.trim() }),
      });
      const d = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || !d.ok) {
        toast(d.error || 'Amal bajarilmadi', 'error');
        return;
      }
      toast(d.message || 'Bajarildi', 'success');
      await openDetail(detail.payment.id);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-bold flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-indigo-500" />
            Hamyon API — To‘lovlar monitoringi
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Barcha tenantlar bo‘yicha to‘lovlar, callback tarixi, tushum va qo‘lda muvofiqlashtirish (shop_key hech qachon ko‘rsatilmaydi).
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Yangilash
        </button>
      </div>

      {data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500">Jami to‘lovlar</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums">{data.stats.totalCount}</p>
              <p className="text-xs text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                PAID: {data.stats.paidCount} · Kutilmoqda: {data.stats.pendingCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500">Jami tushum</p>
              <p className="mt-1 font-display text-xl font-bold tabular-nums">{formatUzs(data.stats.totalRevenueUzs)}</p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">Bugun: {formatUzs(data.stats.todayRevenueUzs)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500">Bekor / Xatolik</p>
              <p className="mt-1 font-display text-2xl font-bold tabular-nums">
                {data.stats.cancelledCount} / <span className="text-rose-500">{data.stats.errorCount}</span>
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Dublikat callback: {data.stats.duplicateCallbacksCount}
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs text-slate-500">API ulanish holati</p>
              <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold">
                {data.hamyonStatus.enabled ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-500" />
                )}
                {data.hamyonStatus.mode}
              </p>
              <p className="text-xs text-slate-500 mt-1 tabular-nums">
                Oxirgi callback: {formatTime(data.stats.lastCallbackAt)}
              </p>
            </div>
          </div>

          {data.revenueByTenant.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <p className="text-xs font-semibold text-slate-500 mb-3">Tenant bo‘yicha tushum</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                {data.revenueByTenant.map((t) => (
                  <div
                    key={t.tenantId}
                    className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-950 px-3 py-2"
                  >
                    <span className="font-medium truncate">{t.tenantName}</span>
                    <span className="font-mono tabular-nums shrink-0 ml-2">
                      {formatUzs(t.revenueUzs)} ({t.paidCount})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void load(); }}
                placeholder="Order ID, Payment ID, tenant yoki user..."
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            >
              <option value="ALL">Barcha statuslar</option>
              <option value="PAID">PAID</option>
              <option value="PENDING">PENDING</option>
              <option value="PREPARE">PREPARE</option>
              <option value="CANCEL_REQUESTED">CANCEL_REQUESTED</option>
              <option value="CANCELLED">CANCELLED</option>
              <option value="EXPIRED">EXPIRED</option>
              <option value="RECONCILIATION_REQUIRED">RECONCILIATION_REQUIRED</option>
              <option value="FAILED">FAILED</option>
            </select>
            <select
              value={tenantFilter}
              onChange={(e) => setTenantFilter(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            >
              <option value="">Barcha tenantlar</option>
              {data.revenueByTenant.map((t) => (
                <option key={t.tenantId} value={String(t.tenantId)}>
                  {t.tenantName}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="px-4 py-3"><ColLabel label="Order / Payment ID" page="Hamyon to‘lovlari" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_hy_ids" description="Ichki order_code va Hamyon API qaytargan payment_id." /></th>
                    <th className="px-4 py-3"><ColLabel label="Tenant / Bot" page="Hamyon to‘lovlari" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_hy_tenant" description="To‘lov tegishli tenant va Telegram bot." /></th>
                    <th className="px-4 py-3"><ColLabel label="User / Tur" page="Hamyon to‘lovlari" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_hy_type" description="Foydalanuvchi va to‘lov maqsadi (balans yoki e’lon)." /></th>
                    <th className="px-4 py-3 text-right"><ColLabel align="right" label="Summa" page="Hamyon to‘lovlari" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_hy_amount" description="Yakuniy to‘lov summasi va kolliziyaga qarshi farq." /></th>
                    <th className="px-4 py-3"><ColLabel label="Holat" page="Hamyon to‘lovlari" section="Jadval" elementType="TABLE_COLUMN" fieldKey="sa_hy_status" description="Ichki va provider statusi." /></th>
                    <th className="px-4 py-3 text-right">Vaqt / Amallar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.payments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-500">
                        To‘lovlar topilmadi.
                      </td>
                    </tr>
                  ) : (
                    data.payments.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-4 py-3 font-mono">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">{p.orderCode}</div>
                          <div className="text-[11px] text-slate-500">{p.paymentId || '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium">{p.tenantName}</div>
                          <div className="text-[11px] text-slate-500">@{p.botUsername || '—'}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div>{p.userLabel}</div>
                          <div className="text-[11px] text-slate-500">
                            {p.paymentType === 'BALANCE_TOPUP' ? 'Balans to‘ldirish' : 'E’lon to‘lovi'}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                          <div>{formatUzs(p.uniqueAmountUzs)}</div>
                          {p.paymentAdjustmentUzs > 0 && (
                            <div className="text-[10px] text-amber-500">+{p.paymentAdjustmentUzs} farq</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`font-semibold ${STATUS_BADGE[p.status] || 'text-slate-500'}`}>
                            {p.status}
                          </span>
                          <div className="text-[10px] text-slate-400">
                            CB: {p.callbacksCount} {p.providerStatus ? `· ${p.providerStatus}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="text-[11px] text-slate-500 mb-1 tabular-nums">{formatTime(p.createdAt)}</div>
                          <button
                            type="button"
                            onClick={() => void openDetail(p.id)}
                            className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            Batafsil
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/50">
          <div className="h-full w-full max-w-lg overflow-y-auto bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 p-6 space-y-5">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <h3 className="font-display text-base font-bold">{detail.payment.orderCode}</h3>
                <p className="font-mono text-xs text-slate-500">
                  Payment ID: {detail.payment.paymentId || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><span className="text-slate-500">Tenant:</span> <p className="font-medium">{detail.tenant?.name || '—'}</p></div>
              <div><span className="text-slate-500">Bot:</span> <p className="font-mono">@{detail.bot?.botUsername || '—'}</p></div>
              <div><span className="text-slate-500">Foydalanuvchi:</span> <p>{detail.user?.firstName || '—'} ({detail.user?.telegramId || '—'})</p></div>
              <div><span className="text-slate-500">Status:</span> <p className={`font-semibold ${STATUS_BADGE[detail.payment.status] || ''}`}>{detail.payment.status}</p></div>
              <div><span className="text-slate-500">Asosiy summa:</span> <p className="font-mono tabular-nums">{formatUzs(detail.payment.baseAmountUzs)}</p></div>
              <div><span className="text-slate-500">Yakuniy summa:</span> <p className="font-mono tabular-nums">{formatUzs(detail.payment.uniqueAmountUzs)} (+{detail.payment.paymentAdjustmentUzs})</p></div>
              <div><span className="text-slate-500">Yaratilgan:</span> <p className="font-mono tabular-nums">{formatTime(detail.payment.createdAt)}</p></div>
              <div><span className="text-slate-500">Yakunlangan:</span> <p className="font-mono tabular-nums">{formatTime(detail.payment.paidAt || detail.payment.cancelledAt)}</p></div>
            </div>

            {detail.payment.lastError && (
              <div className="rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 p-3 text-xs text-rose-700 dark:text-rose-300">
                {detail.payment.lastError}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCheckStatus(detail.payment.id)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Hamyon API dan statusni tekshirish
            </button>

            <div className="space-y-2">
              <h4 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" />
                Callback tarixi ({detail.callbacks.length})
              </h4>
              {detail.callbacks.length === 0 ? (
                <p className="text-xs text-slate-500">Hali callback kelmagan.</p>
              ) : (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {detail.callbacks.map((c) => (
                    <div key={c.id} className="rounded-lg bg-slate-50 dark:bg-slate-950 p-2.5 text-[11px] space-y-0.5">
                      <div className="flex items-center justify-between font-mono">
                        <span>{c.callbackType} · {c.providerStatus}</span>
                        <span className={c.signatureValid ? 'text-emerald-500' : 'text-rose-500'}>
                          {c.signatureValid ? 'Imzo OK' : 'Imzo XATO'}
                        </span>
                      </div>
                      <div className="text-slate-500 tabular-nums">
                        {c.amountRaw} so‘m · {c.processingStatus} · {formatTime(c.receivedAt)}
                      </div>
                      {c.errorMessage && <div className="text-rose-500">{c.errorMessage}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {detail.payment.status !== 'PAID' && (
              <div className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <span>Qo‘lda muvofiqlashtirish (Reconciliation)</span>
                  <HelpButton
                    page="Hamyon to‘lovlari"
                    section="Reconciliation"
                    elementType="STAT"
                    field="Reconciliation"
                    fieldKey="sa_hy_reconcile"
                    description="Faqat Super Admin asosli izoh bilan to‘lovni qo‘lda tasdiqlashi yoki bekor qilishi mumkin. Audit logga yoziladi."
                  />
                </div>
                <textarea
                  value={reconcileNote}
                  onChange={(e) => setReconcileNote(e.target.value)}
                  rows={2}
                  placeholder="Asoslovchi izoh (masalan: Hamyon kabinetida chek tasdiqlandi)"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReconcile('APPROVE_PAID')}
                    className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    PAID deb tasdiqlash
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleReconcile('MARK_CANCELLED')}
                    className="rounded-lg border border-rose-300 dark:border-rose-800 px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-60"
                  >
                    Bekor qilish
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
