import { useCallback, useEffect, useMemo, useState, type ComponentType, type KeyboardEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDownLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  CreditCard,
  Megaphone,
  RefreshCw,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import HelpButton from '../HelpButton.tsx';
import { formatUzs } from '../../lib/format.ts';

interface DashboardData {
  stats: Record<string, number>;
  ratio: Array<{ name: string; value: number }>;
  chart: Array<{ date: string; revenue: number; listings: number; users: number }>;
  topUsers: Array<{ id: number; firstName: string; username: string | null; listingsCount: number }>;
  recentOrders: Array<{
    id: number;
    orderCode: string;
    paymentType?: string;
    userLabel: string;
    uniqueAmountUzs: number;
    status: string;
    createdAt: string;
  }>;
}

interface TooltipPayloadItem {
  name?: string;
  dataKey?: string | number;
  value?: number | string;
  color?: string;
  payload?: Record<string, unknown>;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  valueFormatter?: (value: number, item: TooltipPayloadItem) => string;
  labelMap?: Record<string, string>;
  hideHeaderLabel?: boolean;
}

const DAY_OPTIONS = [7, 14, 30] as const;

const SERIES_COLORS = {
  emerald: '#10b981',
  sky: '#0ea5e9',
  blue: '#3b82f6',
  violet: '#8b5cf6',
  amber: '#f59e0b',
};

function formatCompactNumber(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000) {
    const num = val / 1_000_000;
    return `${Number.isInteger(num) ? num : num.toFixed(1)}M`;
  }
  if (abs >= 1_000) {
    const num = val / 1_000;
    return `${Number.isInteger(num) ? num : num.toFixed(1)}k`;
  }
  return String(Math.round(val));
}

function splitUserLabel(raw: string): { name: string; username: string | null } {
  const match = raw.match(/^(.*?)\s*\((@[^)]+)\)\s*$/);
  if (!match) return { name: raw, username: null };
  return { name: match[1].trim() || raw, username: match[2].trim() };
}

interface StatusStyle {
  label: string;
  badgeClass: string;
  icon: ComponentType<{ className?: string }>;
}

function getOrderStatusStyle(status: string): StatusStyle {
  const normalized = (status || '').toUpperCase();
  switch (normalized) {
    case 'PAID':
      return {
        label: 'Tasdiqlangan',
        badgeClass:
          'bg-emerald-500/10 text-emerald-700 border-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-400/25',
        icon: CheckCircle2,
      };
    case 'PREPARE':
    case 'PENDING':
    case 'WAITING':
    case 'CREATED':
    case 'VERIFYING':
    case 'PROCESSING':
    case 'CANCEL_REQUESTED':
      return {
        label: normalized === 'VERIFYING' ? 'Tekshirilmoqda' : 'Kutilmoqda',
        badgeClass:
          'bg-amber-500/10 text-amber-700 border-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-400/25',
        icon: Clock,
      };
    case 'REVIEW_REQUIRED':
      return {
        label: 'Tekshiruv kerak',
        badgeClass:
          'bg-amber-500/10 text-amber-700 border-amber-500/20 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-400/25',
        icon: AlertCircle,
      };
    case 'CANCELLED':
      return {
        label: 'Bekor qilingan',
        badgeClass:
          'bg-rose-500/10 text-rose-700 border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-400/25',
        icon: XCircle,
      };
    case 'FAILED':
      return {
        label: 'Xatolik',
        badgeClass:
          'bg-rose-500/10 text-rose-700 border-rose-500/20 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-400/25',
        icon: XCircle,
      };
    case 'EXPIRED':
      return {
        label: 'Muddati tugagan',
        badgeClass:
          'bg-slate-500/10 text-slate-600 border-slate-500/20 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-400/25',
        icon: Clock,
      };
    case 'REFUNDED':
      return {
        label: 'Qaytarilgan',
        badgeClass:
          'bg-sky-500/10 text-sky-700 border-sky-500/20 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-400/25',
        icon: ArrowDownLeft,
      };
    default:
      // Never default unknown status codes to PAID
      return {
        label: status || 'Noma’lum',
        badgeClass:
          'bg-slate-500/10 text-slate-700 border-slate-500/20 dark:bg-slate-700/40 dark:text-slate-300 dark:border-slate-600/50',
        icon: Clock,
      };
  }
}

// Fully theme-aware tooltip fixing the dark-mode bright white tooltip bug across all Recharts charts
function DashboardChartTooltip({
  active,
  payload,
  label,
  valueFormatter,
  labelMap,
  hideHeaderLabel = false,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="min-w-[148px] max-w-[240px] rounded-xl border border-slate-200/90 bg-white/95 px-3.5 py-2.5 shadow-xl backdrop-blur-md dark:border-slate-700/80 dark:bg-[#172033]/95">
      {!hideHeaderLabel && label !== undefined && String(label).length > 0 && (
        <p className="mb-1.5 border-b border-slate-200/70 pb-1 font-mono text-[11px] font-medium text-slate-500 dark:border-slate-700/70 dark:text-slate-400">
          {label}
        </p>
      )}
      <div className="space-y-1">
        {payload.map((item, idx) => {
          const rawKey = String(item.dataKey ?? item.name ?? idx);
          const displayLabel = labelMap?.[rawKey] || String(item.name ?? rawKey);
          const numericVal = Number(item.value ?? 0);
          const formatted = valueFormatter
            ? valueFormatter(numericVal, item)
            : numericVal.toLocaleString('uz-UZ').replace(/,/g, ' ');
          const swatchColor =
            item.color ||
            (typeof item.payload?.fill === 'string' ? item.payload.fill : undefined) ||
            SERIES_COLORS.emerald;

          return (
            <div key={`${rawKey}-${idx}`} className="flex items-center justify-between gap-4 text-xs">
              <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 truncate">
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: swatchColor }}
                />
                <span className="truncate">{displayLabel}</span>
              </span>
              <span className="font-mono font-semibold text-slate-900 dark:text-slate-50 tabular-nums whitespace-nowrap">
                {formatted}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface KpiCardProps {
  label: string;
  value: string | number;
  hint: string;
  icon: ComponentType<{ className?: string }>;
  iconContainerClass: string;
  helpKey: string;
}

function DashboardKpiCard({
  label,
  value,
  hint,
  icon: Icon,
  iconContainerClass,
  helpKey,
}: KpiCardProps) {
  return (
    <div className="ca-card ca-kpi-card p-5 sm:p-6 min-w-0 flex flex-col justify-between gap-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconContainerClass}`}
          >
            <Icon className="h-[18px] w-[18px]" />
          </div>
          <p className="text-[13px] font-medium text-slate-600 dark:text-slate-400 leading-snug">
            {label}
          </p>
        </div>
        <HelpButton contextKey={helpKey} currentValue={value} />
      </div>

      <div className="min-w-0">
        <p className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-slate-900 dark:text-slate-50 tabular-nums truncate">
          {value}
        </p>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 truncate tabular-nums">
          {hint}
        </p>
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-6 lg:space-y-8 animate-pulse" aria-busy="true" aria-label="Yuklanmoqda">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="h-4 w-72 max-w-full rounded-md bg-slate-200/80 dark:bg-slate-800/80" />
        <div className="h-9 w-52 rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 lg:gap-5">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="ca-card p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-slate-200/80 dark:bg-slate-800/80" />
                <div className="h-3.5 w-24 rounded bg-slate-200/80 dark:bg-slate-800/80" />
              </div>
              <div className="h-4 w-4 rounded-full bg-slate-200/80 dark:bg-slate-800/80" />
            </div>
            <div className="space-y-2">
              <div className="h-7 w-28 rounded bg-slate-200/80 dark:bg-slate-800/80" />
              <div className="h-3 w-36 rounded bg-slate-200/60 dark:bg-slate-800/60" />
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 lg:gap-6">
        <div className="lg:col-span-2 ca-card p-5 sm:p-6">
          <div className="h-4 w-40 rounded bg-slate-200/80 dark:bg-slate-800/80 mb-5" />
          <div className="h-64 w-full rounded-xl bg-slate-100 dark:bg-slate-800/50" />
        </div>
        <div className="ca-card p-5 sm:p-6">
          <div className="h-4 w-44 rounded bg-slate-200/80 dark:bg-slate-800/80 mb-5" />
          <div className="h-48 w-48 mx-auto rounded-full bg-slate-100 dark:bg-slate-800/50" />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 lg:gap-6">
        <div className="ca-card p-5 sm:p-6">
          <div className="h-4 w-52 rounded bg-slate-200/80 dark:bg-slate-800/80 mb-5" />
          <div className="h-60 w-full rounded-xl bg-slate-100 dark:bg-slate-800/50" />
        </div>
        <div className="ca-card p-5 sm:p-6 space-y-3">
          <div className="h-4 w-36 rounded bg-slate-200/80 dark:bg-slate-800/80 mb-4" />
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-12 w-full rounded-xl bg-slate-100 dark:bg-slate-800/50" />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function ClientAdminDashboard({
  authFetch,
  wsSeq,
}: {
  authFetch: (u: string, i?: RequestInit) => Promise<Response>;
  wsSeq: number;
}) {
  const [days, setDays] = useState<number>(14);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch(`/api/v1/admin/dashboard?days=${days}`);
      if (!res.ok) {
        let msg = 'Dashboard ma’lumotlarini yuklab bo‘lmadi.';
        try {
          const body = (await res.json()) as { error?: string };
          if (body.error) msg = body.error;
        } catch {
          // keep fallback message
        }
        setError(msg);
        return;
      }
      setData((await res.json()) as DashboardData);
    } catch {
      setError('Server bilan bog‘lanishda xatolik yuz berdi. Qayta urinib ko‘ring.');
    } finally {
      setLoading(false);
    }
  }, [authFetch, days]);

  useEffect(() => {
    void load();
  }, [load, wsSeq]);

  const handleSegmentKeyDown = (e: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const nextIdx = (currentIdx + dir + DAY_OPTIONS.length) % DAY_OPTIONS.length;
      setDays(DAY_OPTIONS[nextIdx]);
    }
  };

  const periodRevenue = useMemo(
    () => (data?.chart || []).reduce((sum, pt) => sum + (Number(pt.revenue) || 0), 0),
    [data?.chart],
  );

  const ratioTotal = useMemo(
    () => (data?.ratio || []).reduce((sum, item) => sum + (Number(item.value) || 0), 0),
    [data?.ratio],
  );

  if (loading && !data) {
    return <DashboardSkeleton />;
  }

  if (error && !data) {
    return (
      <div className="ca-card p-8 flex flex-col items-center justify-center text-center gap-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <AlertCircle className="h-5 w-5" />
        </div>
        <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
          Ma’lumotlar yuklanmadi
        </h2>
        <p className="max-w-md text-sm text-slate-500 dark:text-slate-400">{error}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-1 inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Qayta urinish
        </button>
      </div>
    );
  }

  if (!data) return null;

  const piePalette = [SERIES_COLORS.emerald, SERIES_COLORS.sky];

  return (
    <div className="space-y-6 lg:space-y-8 min-w-0">
      {/* Sub-header & Accessible Date Range Control */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Faqat sizning tenantingizga tegishli real savdo va foydalanuvchi ko‘rsatkichlari.
        </p>

        <div className="inline-flex items-center gap-2 self-start sm:self-auto">
          <div
            role="group"
            aria-label="Statistika davri"
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-slate-100/90 p-1 dark:border-slate-800 dark:bg-slate-900/90"
          >
            {DAY_OPTIONS.map((d, idx) => {
              const active = days === d;
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setDays(d)}
                  onKeyDown={(e) => handleSegmentKeyDown(e, idx)}
                  className={`min-h-[34px] sm:min-h-[30px] rounded-lg px-3 py-1 text-xs font-medium whitespace-nowrap transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/50 ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm dark:bg-[#172033] dark:text-slate-50'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  {d} kun
                </button>
              );
            })}
          </div>
          <HelpButton
            page="Dashboard"
            section="Davr filtri"
            elementType="BUTTON"
            field="Statistika davri (7/14/30 kun)"
            fieldKey="ca_dash_days"
            description="Barcha grafik va ko‘rsatkichlar qaysi kunlar oralig‘i bo‘yicha hisoblanishini tanlaydi."
          />
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/70 px-4 py-3 text-xs text-rose-700 dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-300">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            {error}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/50"
          >
            <RefreshCw className="h-3 w-3" /> Qayta urinish
          </button>
        </div>
      )}

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 lg:gap-5">
        <DashboardKpiCard
          label="Jami foydalanuvchilar"
          value={(data.stats['totalUsers'] ?? 0).toLocaleString('uz-UZ').replace(/,/g, ' ')}
          hint={`Bugun yangi: +${data.stats['todayNewUsers'] ?? 0}`}
          icon={Users}
          iconContainerClass="bg-blue-500/10 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400"
          helpKey="common.stat.overview"
        />
        <DashboardKpiCard
          label="Faol e’lonlar"
          value={(data.stats['activeListings'] ?? 0).toLocaleString('uz-UZ').replace(/,/g, ' ')}
          hint={`Moderatsiyada: ${data.stats['pendingModeration'] ?? 0}`}
          icon={Megaphone}
          iconContainerClass="bg-violet-500/10 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400"
          helpKey="common.stat.overview"
        />
        <DashboardKpiCard
          label="Oylik tushum"
          value={formatUzs(data.stats['monthlyRevenueUzs'])}
          hint={`Bugungi tushum: ${formatUzs(data.stats['todayRevenueUzs'])}`}
          icon={Wallet}
          iconContainerClass="bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400"
          helpKey="common.stat.overview"
        />
        <DashboardKpiCard
          label="Balans to‘ldirishlar"
          value={formatUzs(data.stats['totalTopupsUzs'])}
          hint={`E’lon to‘lovlari: ${formatUzs(data.stats['listingPaymentsUzs'])}`}
          icon={CreditCard}
          iconContainerClass="bg-amber-500/10 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400"
          helpKey="common.stat.overview"
        />
      </section>

      {/* Primary Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5 lg:gap-6">
        {/* Revenue Area Chart */}
        <div className="ca-card lg:col-span-2 p-5 sm:p-6 min-w-0 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Tushum dinamikasi
                </h2>
                <HelpButton
                  page="Dashboard"
                  section="Tushum dinamikasi"
                  elementType="SECTION"
                  field="Tushum dinamikasi"
                  fieldKey="ca_dash_rev_chart"
                  description="Tanlangan davr bo‘yicha tasdiqlangan e’lon va balans to‘lovlarining kunlik tushum grafigi."
                />
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                So‘nggi {days} kunlik tasdiqlangan to‘lovlar
              </p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Davr jami
              </p>
              <p className="font-mono text-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {formatUzs(periodRevenue)}
              </p>
            </div>
          </div>

          <div className="h-[260px] sm:h-[280px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.chart} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                <defs>
                  <linearGradient id="caRevenueGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={SERIES_COLORS.emerald} stopOpacity={0.28} />
                    <stop offset="85%" stopColor={SERIES_COLORS.emerald} stopOpacity={0.03} />
                    <stop offset="100%" stopColor={SERIES_COLORS.emerald} stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 4"
                  stroke="var(--ca-chart-grid)"
                />
                <XAxis
                  dataKey="date"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  tickMargin={10}
                  minTickGap={16}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  tickFormatter={formatCompactNumber}
                  width={48}
                />
                <Tooltip
                  cursor={{ stroke: 'rgba(148, 163, 184, 0.35)', strokeWidth: 1, strokeDasharray: '3 3' }}
                  content={
                    <DashboardChartTooltip
                      labelMap={{ revenue: 'Tushum' }}
                      valueFormatter={(val) => formatUzs(val)}
                    />
                  }
                />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  name="Tushum"
                  stroke={SERIES_COLORS.emerald}
                  strokeWidth={2.5}
                  fill="url(#caRevenueGradient)"
                  activeDot={{
                    r: 5,
                    fill: SERIES_COLORS.emerald,
                    stroke: 'rgba(16, 185, 129, 0.3)',
                    strokeWidth: 6,
                  }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Sell / Buy Ratio Donut Chart */}
        <div className="ca-card p-5 sm:p-6 min-w-0 flex flex-col">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Sotish va olish nisbati
                </h2>
                <HelpButton
                  page="Dashboard"
                  section="Sotish va olish nisbati"
                  elementType="SECTION"
                  field="Sotish va olish nisbati"
                  fieldKey="ca_dash_ratio"
                  description="Marketplace’dagi sotish (SELL) va sotib olish (BUY) e’lonlarining ulush taqsimoti."
                />
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Barcha e’lonlar bo‘yicha ulush
              </p>
            </div>
          </div>

          {ratioTotal === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-10 text-center">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                Hozircha e’lonlar yo‘q
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Birinchi e’lon qo‘shilgach, taqsimot shu yerda ko‘rinadi.
              </p>
            </div>
          ) : (
            <>
              <div className="relative h-[210px] w-full min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.ratio}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius="62%"
                      outerRadius="86%"
                      paddingAngle={4}
                      cornerRadius={6}
                      stroke="none"
                    >
                      {data.ratio.map((entry, idx) => (
                        <Cell
                          key={`${entry.name}-${idx}`}
                          fill={piePalette[idx % piePalette.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      content={
                        <DashboardChartTooltip
                          hideHeaderLabel
                          valueFormatter={(val) => {
                            const pct = ratioTotal > 0 ? Math.round((val / ratioTotal) * 100) : 0;
                            return `${val} (${pct}%)`;
                          }}
                        />
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>

                {/* Responsive Centered Total */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums leading-none">
                    {ratioTotal}
                  </span>
                  <span className="mt-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Jami
                  </span>
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-2 gap-3">
                {data.ratio.map((item, idx) => {
                  const pct = ratioTotal > 0 ? Math.round((item.value / ratioTotal) * 100) : 0;
                  const color = piePalette[idx % piePalette.length];
                  return (
                    <div
                      key={item.name}
                      className="rounded-xl bg-slate-50/90 px-3 py-2.5 dark:bg-slate-800/45 min-w-0"
                    >
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: color }}
                        />
                        <span className="truncate font-medium">{item.name}</span>
                      </div>
                      <div className="mt-1 flex items-baseline justify-between gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900 dark:text-slate-50 tabular-nums">
                          {item.value}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {pct}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </section>

      {/* Secondary Row: Activity Bar Chart + Recent Payments */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 lg:gap-6">
        {/* Bar Chart */}
        <div className="ca-card p-5 sm:p-6 min-w-0 flex flex-col">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  E’lonlar va yangi foydalanuvchilar
                </h2>
                <HelpButton
                  page="Dashboard"
                  section="Faollik grafigi"
                  elementType="SECTION"
                  field="E’lonlar va yangi foydalanuvchilar"
                  fieldKey="ca_dash_bar"
                  description="Kunlik qo‘shilgan yangi e’lonlar va botga qo‘shilgan foydalanuvchilar soni taqqoslanadi."
                />
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Kunlik faollik taqqoslovi
              </p>
            </div>

            <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-400 shrink-0">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: SERIES_COLORS.emerald }}
                />
                E’lonlar
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: SERIES_COLORS.blue }}
                />
                Foydalanuvchilar
              </span>
            </div>
          </div>

          <div className="h-[250px] sm:h-[264px] w-full min-w-0">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.chart}
                margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                barGap={4}
              >
                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 4"
                  stroke="var(--ca-chart-grid)"
                />
                <XAxis
                  dataKey="date"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  tickMargin={10}
                  minTickGap={16}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: '#94a3b8' }}
                  width={36}
                />
                <Tooltip
                  cursor={{ fill: 'rgba(148, 163, 184, 0.08)', radius: 6 }}
                  content={
                    <DashboardChartTooltip
                      labelMap={{
                        listings: 'E’lonlar',
                        users: 'Foydalanuvchilar',
                      }}
                    />
                  }
                />
                <Bar
                  dataKey="listings"
                  name="E’lonlar"
                  fill={SERIES_COLORS.emerald}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={20}
                />
                <Bar
                  dataKey="users"
                  name="Foydalanuvchilar"
                  fill={SERIES_COLORS.blue}
                  radius={[6, 6, 0, 0]}
                  maxBarSize={20}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Stripe-style Recent Payments List */}
        <div className="ca-card p-5 sm:p-6 min-w-0 flex flex-col">
          <div className="flex items-start justify-between gap-3 mb-4">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  So‘nggi to‘lovlar
                </h2>
                <HelpButton
                  page="Dashboard"
                  section="So‘nggi to‘lovlar"
                  elementType="SECTION"
                  field="So‘nggi to‘lovlar"
                  fieldKey="ca_dash_orders"
                  description="Oxirgi yaratilgan yoki tasdiqlangan to‘lov buyurtmalari va ularning holati."
                />
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Oxirgi yaratilgan buyurtmalar
              </p>
            </div>
            <Link
              to="/admin/payments"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-500/10 whitespace-nowrap transition-colors"
            >
              Barchasi
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          {data.recentOrders.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-6 py-12 text-center">
              <CreditCard className="h-6 w-6 text-slate-400 mb-2" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                To‘lovlar hali yo‘q
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Foydalanuvchilar balans to‘ldirganda yoki e’lon to‘lovi qilganda shu yerda ko‘rinadi.
              </p>
            </div>
          ) : (
            <div className="-mx-2 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-x-auto">
              {data.recentOrders.map((order) => {
                const isTopup =
                  order.paymentType === 'BALANCE_TOPUP' ||
                  order.orderCode.startsWith('TOP-');
                const statusMeta = getOrderStatusStyle(order.status);
                const StatusIcon = statusMeta.icon;
                const userParts = splitUserLabel(order.userLabel);

                return (
                  <div
                    key={order.id}
                    className="flex items-center justify-between gap-3 rounded-xl px-2.5 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-white/[0.03] min-w-0"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          isTopup
                            ? 'bg-sky-500/10 text-sky-600 dark:bg-sky-500/15 dark:text-sky-400'
                            : 'bg-emerald-500/10 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400'
                        }`}
                        title={isTopup ? 'Balans to‘ldirish' : 'E’lon to‘lovi'}
                      >
                        {isTopup ? (
                          <ArrowDownLeft className="h-4 w-4" />
                        ) : (
                          <Megaphone className="h-4 w-4" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {order.orderCode}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                          <span>{userParts.name}</span>
                          {userParts.username && (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500">
                                {userParts.username}
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <p className="font-mono text-xs sm:text-[13px] font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                        {formatUzs(order.uniqueAmountUzs)}
                      </p>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${statusMeta.badgeClass}`}
                      >
                        <StatusIcon className="h-3 w-3 shrink-0" />
                        {statusMeta.label}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
